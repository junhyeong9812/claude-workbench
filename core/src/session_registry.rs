//! **Session registry** — every Claude session running on this machine, read from
//! the CLI's own `~/.claude/sessions/<pid>.json` files. Read-only.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::claude_cli::is_scratch_dir;
use crate::codex_rollout::parse_rfc3339_ms;
use crate::jsonl::{
    agent_transcripts, find_session_jsonl, locations_from_input, map_tool_kind, Content, RawRecord,
};
use crate::timeline::ItemKind;

/// Transcripts are read from the end in pieces of this size.
const CHUNK: u64 = 256 * 1024;

/// One running Claude session.
#[derive(Debug, Clone, Serialize)]
pub struct RegisteredSession {
    pub pid: u32,
    pub session_id: String,
    /// The CLI's display name. `None` until it has written one.
    pub name: Option<String>,
    /// The CLI's `status`, verbatim (`idle`·`busy`·`waiting`·`shell` seen so far).
    /// `None` right after start, before the CLI has written one.
    pub status: Option<String>,
    /// What the user last typed into it (the transcript's last `lastPrompt`),
    /// verbatim. It may span several lines; the screen shortens it to one. `None`
    /// when there is none.
    pub last_prompt: Option<String>,
    /// The directory the session was started in.
    pub cwd: String,
    /// The main working tree of the repository the session last edited a file in —
    /// the table it sits at. When it has edited nothing, the one `cwd` is in, or
    /// `cwd` itself outside a repository.
    pub repo: String,
    /// Connected through Remote Control (`bridgeSessionId` present).
    pub remote: bool,
    /// The subagents started in it, at any depth.
    pub subagents: Vec<Subagent>,
    /// Why `subagents` could not be read. Without it, an empty list means that the
    /// session started none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subagents_error: Option<String>,
}

/// One subagent of a session.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Subagent {
    pub agent_id: String,
    /// Its kind, verbatim (`general-purpose`·`explorer`·…).
    pub agent_type: String,
    /// The one-line description given with the call.
    pub description: String,
    pub state: SubagentState,
    /// When it last did something: its transcript's mtime, in epoch ms.
    pub active_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SubagentState {
    Running,
    /// Done with its work. It runs again when it is called again.
    Finished,
    /// Ended without finishing: interrupted, failed, or cut off with its session.
    Stopped,
}

/// The fields we use of `<pid>.json`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionFile {
    pub(crate) pid: u32,
    pub(crate) session_id: String,
    cwd: String,
    pub(crate) proc_start: Option<String>,
    /// The kind of machine `pid` is a process of (`darwin`). Another one means a
    /// container that shares the folder.
    pub(crate) pid_domain: Option<String>,
    name: Option<String>,
    status: Option<String>,
    bridge_session_id: Option<String>,
}

/// Is `pid` still the process that started at `proc_start` (the session file's
/// `procStart`, UTC)? A pid is reused after its process ends, so a running pid
/// alone does not mean the session is. Reads the process table; sends no signal.
/// An error means the process table could not be read, not that the process ended.
pub fn is_session_process(pid: u32, proc_start: Option<&str>) -> io::Result<bool> {
    Ok(match proc_start {
        // `ps` pads a one-digit day with a second space.
        Some(start) => ps(pid, "lstart=")?
            .is_some_and(|now| now.split_whitespace().eq(start.split_whitespace())),
        None => ps(pid, "comm=")?
            .is_some_and(|comm| Path::new(comm.trim()).file_name().is_some_and(|n| n == "claude")),
    })
}

/// One `ps` column of `pid`; `None` when there is no such process. One call per
/// pid: `ps` rejects its whole list over a single pid that is out of range.
fn ps(pid: u32, column: &str) -> io::Result<Option<String>> {
    let out = Command::new("ps")
        .args(["-o", column, "-p", &pid.to_string()])
        .env("LC_ALL", "C")
        .env("TZ", "UTC")
        .output()?;
    if out.status.success() {
        return Ok(Some(String::from_utf8_lossy(&out.stdout).into_owned()));
    }
    // `ps` exits with 1 for a pid it does not find (silently) and for one no process
    // can have; anything else it complains about is a failure to look.
    let complaint = String::from_utf8_lossy(&out.stderr);
    if out.status.code() == Some(1)
        && (complaint.trim().is_empty() || complaint.contains("process id too large"))
    {
        return Ok(None);
    }
    Err(io::Error::other(format!("ps: {} {}", out.status, complaint.trim())))
}

/// The sessions in `sessions_dir` whose process is still running. The ones this app
/// starts for itself, in its scratch folders, are not the user's and are left out.
///
/// `is_alive` gets the file's `pid` and `procStart` — [`is_session_process`] in
/// production; it is a parameter so tests need no real process.
///
/// An error when the folder or a process could not be checked: an empty list
/// means that no session is running.
pub fn list_sessions(
    sessions_dir: &Path,
    projects_root: &Path,
    is_alive: impl Fn(u32, Option<&str>) -> io::Result<bool>,
) -> io::Result<Vec<RegisteredSession>> {
    let entries = match std::fs::read_dir(sessions_dir) {
        Ok(entries) => entries,
        // Absent until the CLI runs for the first time.
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut running = Vec::new();
    for entry in entries {
        let path = entry?.path();
        // The folder also holds each session's `.key`, which is never opened.
        if path.extension().is_none_or(|x| x != "json") {
            continue;
        }
        // A file caught half-written is whole again on the next call.
        let Some(s) = std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<SessionFile>(&bytes).ok())
        else {
            continue;
        };
        if is_scratch_dir(Path::new(&s.cwd)) {
            continue;
        }
        if is_alive(s.pid, s.proc_start.as_deref())? {
            running.push(s);
        }
    }

    let mut remembered = REMEMBERED.lock().unwrap_or_else(|e| e.into_inner());
    let mut reader = remembered.reader();
    let sessions = running
        .into_iter()
        .map(|s| {
            let (work, subagents) = read_records(projects_root, &s, &mut reader);
            let (subagents, subagents_error) = match subagents {
                Ok(subagents) => (subagents, None),
                Err(e) => (Vec::new(), Some(e.to_string())),
            };
            RegisteredSession {
                pid: s.pid,
                session_id: s.session_id,
                name: s.name,
                status: s.status,
                last_prompt: work.prompt,
                repo: work
                    .edit
                    .map(|e| e.repo)
                    .or_else(|| reader.repos.main_tree(Path::new(&s.cwd)))
                    .unwrap_or_else(|| s.cwd.clone()),
                cwd: s.cwd,
                remote: s.bridge_session_id.is_some(),
                subagents,
                subagents_error,
            }
        })
        .collect();
    remembered.keep(reader, projects_root);
    Ok(sessions)
}

/// The tables ([`RegisteredSession::repo`]) of `sessions`, running or not, each given
/// as its transcript and the directory it was started in — and the table of a session
/// started in `dir` that has edited nothing.
///
/// What it reads is remembered apart from [`list_sessions`], which would forget every
/// session that is not running, and must not wait for a history to be read.
pub(crate) fn tables_of(
    projects_root: &Path,
    sessions: &[(&Path, &str)],
    dir: &Path,
) -> (Vec<String>, String) {
    static READ: LazyLock<Mutex<Remembered>> = LazyLock::new(Mutex::default);
    let shared = || REMEMBERED.lock().unwrap_or_else(|e| e.into_inner());
    let mut remembered = READ.lock().unwrap_or_else(|e| e.into_inner());
    // A worktree that is gone by now may have been seen by the other.
    remembered.main_trees.extend(shared().main_trees.clone());
    let mut reader = remembered.reader();
    let tables = sessions
        .iter()
        .map(|(transcript, cwd)| {
            let dir = Path::new(cwd);
            let mut work = reader.work(transcript, false, dir);
            match agents_of(transcript) {
                Ok(agents) => reader.later_edit(&mut work, agents, dir),
                Err(e) => eprintln!(
                    "session_registry: 서브에이전트 기록을 찾지 못했습니다: {} ({e})",
                    transcript.display()
                ),
            }
            work.edit.map(|e| e.repo).or_else(|| reader.repos.main_tree(dir)).unwrap_or_else(|| cwd.to_string())
        })
        .collect();
    let table = reader.repos.main_tree(dir).unwrap_or_else(|| dir.to_string_lossy().into_owned());
    remembered.keep(reader, projects_root);
    shared().main_trees.extend(remembered.main_trees.clone());
    (tables, table)
}

/// Transcript → its size and mtime when it was read, and what was found in it.
type Transcripts = HashMap<PathBuf, (u64, SystemTime, Work)>;

/// Subagent's meta file → its size and mtime when it was read, and what it said.
type Metas = HashMap<PathBuf, (u64, SystemTime, AgentMeta)>;

/// The fields we use of `agent-<id>.meta.json`. The CLI writes it anew, without
/// `finished`, when the subagent is called again.
#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct AgentMeta {
    agent_type: String,
    description: String,
    finished: bool,
}

/// What is kept between calls, until the app ends.
#[derive(Default)]
struct Remembered {
    /// What the last call read, so that an unchanged transcript is not read again.
    /// Only the files the last call for each projects root needed, so it does not
    /// grow with the history.
    transcripts: Transcripts,
    /// The same for the meta files: a session may have had over a thousand subagents.
    metas: Metas,
    main_trees: HashMap<PathBuf, String>,
}

impl Remembered {
    fn reader(&mut self) -> Reader {
        let Remembered { transcripts, metas, main_trees } = std::mem::take(self);
        Reader {
            before: transcripts,
            now: Transcripts::new(),
            metas_before: metas,
            metas: Metas::new(),
            repos: Repos { main_trees, ..Repos::default() },
        }
    }

    fn keep(&mut self, reader: Reader, projects_root: &Path) {
        let (mut transcripts, mut metas) = (reader.now, reader.metas);
        // What was read under another root is not this call's to forget.
        transcripts.extend(reader.before.into_iter().filter(|(path, _)| !path.starts_with(projects_root)));
        metas.extend(reader.metas_before.into_iter().filter(|(path, _)| !path.starts_with(projects_root)));
        *self = Remembered { transcripts, metas, main_trees: reader.repos.main_trees };
    }
}

static REMEMBERED: LazyLock<Mutex<Remembered>> = LazyLock::new(Mutex::default);

/// The state of one [`list_sessions`] or [`tables_of`] call.
struct Reader {
    before: Transcripts,
    now: Transcripts,
    metas_before: Metas,
    metas: Metas,
    repos: Repos,
}

/// An edit of a file in a repository that is still there.
#[derive(Clone)]
struct Edit {
    at_ms: i64,
    /// The folder of the edited file.
    dir: PathBuf,
    /// The repository's main working tree.
    repo: String,
}

/// The last of each thing we look for in a transcript.
#[derive(Clone, Default)]
struct Work {
    prompt: Option<String>,
    edit: Option<Edit>,
}

/// The session's last prompt, the last edit by it or any of its subagents, and those
/// subagents — an error when their folder, or the session's own, could not be read.
///
/// 단순화: 바뀌지 않은 기록은 기억한 결과를 쓰고, 바뀐 기록은 끝에서부터 마지막
/// 수정까지 다시 읽는다. 저장소의 파일을 고친 적이 없는 세션은 계속 커지는 기록을 부를
/// 때마다 전부 읽는다 — 그 때문에 한 번 부르는 데 200ms를 넘으면 늘어난 부분만 읽는다.
fn read_records(
    projects_root: &Path,
    s: &SessionFile,
    reader: &mut Reader,
) -> (Work, io::Result<Vec<Subagent>>) {
    let none = || (Work::default(), Ok(Vec::new()));
    if !crate::snapshot::is_safe_uuid(&s.session_id) {
        return none();
    }
    let main = match find_session_jsonl(projects_root, &s.session_id) {
        Ok(Some(main)) => main,
        // The transcript appears only after the first turn.
        Ok(None) => return none(),
        Err(e) => {
            eprintln!("session_registry: 기록을 찾지 못했습니다: {} ({e})", s.session_id);
            return (Work::default(), Err(e));
        }
    };
    let cwd = Path::new(&s.cwd);
    let mut work = reader.work(&main, true, cwd);

    let agents = match agents_of(&main) {
        Ok(agents) => agents,
        Err(e) => {
            eprintln!("session_registry: 서브에이전트 기록을 찾지 못했습니다: {} ({e})", s.session_id);
            return (work, Err(e));
        }
    };
    let started = s.proc_start.as_deref().and_then(proc_start_ms);
    let subagents = agents
        .iter()
        .filter_map(|(modified, id, path)| {
            // Without a meta file that can be read, nothing says what it is. One caught
            // half-written is whole again on the next call.
            let meta = reader.meta(&path.with_file_name(format!("agent-{id}.meta.json")))?;
            let state = if meta.finished {
                SubagentState::Finished
            } else if started.is_some_and(|at| *modified < at) || ended_early(path) {
                SubagentState::Stopped
            } else {
                SubagentState::Running
            };
            Some(Subagent {
                agent_id: id.clone(),
                agent_type: meta.agent_type,
                description: meta.description,
                state,
                active_at: *modified,
            })
        })
        .collect();
    reader.later_edit(&mut work, agents, cwd);
    (work, Ok(subagents))
}

/// A subagent: when its transcript was last written, its id, and the transcript.
type Agent = (i64, String, PathBuf);

/// The subagents of the session whose transcript is `main`, last written first.
fn agents_of(main: &Path) -> io::Result<Vec<Agent>> {
    let mut agents: Vec<Agent> = agent_transcripts(&main.with_extension("").join("subagents"))?
        .into_iter()
        .filter_map(|(id, path)| Some((modified_ms(&path)?, id, path)))
        .collect();
    agents.sort_by_key(|(modified, ..)| std::cmp::Reverse(*modified));
    Ok(agents)
}

/// The session file's `procStart` (`Mon Dec 28 08:45:11 2026`, UTC).
pub(crate) fn proc_start_ms(start: &str) -> Option<i64> {
    const MONTHS: [&str; 12] =
        ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let [_, month, day, time, year] = start.split_whitespace().collect::<Vec<_>>()[..] else {
        return None;
    };
    let month = MONTHS.iter().position(|m| *m == month)? + 1;
    parse_rfc3339_ms(&format!("{year}-{month:02}-{day:0>2}T{time}Z"))
}

/// Does the transcript of a subagent that is not finished end with it being
/// interrupted, or failing? A subagent that is only silent is still running: it
/// writes nothing while its command runs.
fn ended_early(path: &Path) -> bool {
    let mut ended = false;
    let read = File::open(path).and_then(|mut file| {
        lines_from_end(&mut file, |line| {
            let last: serde_json::Value = serde_json::from_str(line).unwrap_or_default();
            let text = last["message"]["content"][0]["text"].as_str().unwrap_or_default();
            ended = last["isApiErrorMessage"] == true
                || (last["type"] == "user" && text.starts_with("[Request interrupted"));
            ControlFlow::Break(())
        })
    });
    if let Err(e) = read {
        eprintln!("session_registry: 서브에이전트 기록을 읽지 못했습니다: {} ({e})", path.display());
    }
    ended
}

fn modified_ms(path: &Path) -> Option<i64> {
    let since = path.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(since.as_millis()).ok()
}

impl Reader {
    /// `None` when there is no such file, or it cannot be read.
    fn meta(&mut self, path: &Path) -> Option<AgentMeta> {
        let stat = path.metadata().ok()?;
        let (len, at) = (stat.len(), stat.modified().ok()?);
        let known = self.metas_before.remove(path).filter(|(l, a, _)| (*l, *a) == (len, at));
        let meta = match known {
            Some((.., meta)) => meta,
            None => serde_json::from_slice(&std::fs::read(path).ok()?).ok()?,
        };
        self.metas.insert(path.to_path_buf(), (len, at, meta.clone()));
        Some(meta)
    }

    /// Put the last edit by any of `agents` in `work`, if it is later than the one there.
    fn later_edit(&mut self, work: &mut Work, agents: Vec<Agent>, cwd: &Path) {
        for (modified, _, path) in agents {
            let last = work.edit.as_ref().map(|e| e.at_ms);
            // Nothing in this file, or in the older ones after it, can be later.
            if last.is_some_and(|at| modified < at) {
                break;
            }
            let edit = self.work(&path, false, cwd).edit;
            if edit.as_ref().map(|e| e.at_ms) > last {
                work.edit = edit;
            }
        }
    }

    /// The last edit in the transcript at `path` — and its last prompt, if
    /// `want_prompt`.
    fn work(&mut self, path: &Path, want_prompt: bool, cwd: &Path) -> Work {
        let read = path.metadata().and_then(|m| Ok((m.len(), m.modified()?))).and_then(|(len, at)| {
            let known = self.before.remove(path).filter(|(l, a, _)| (*l, *a) == (len, at));
            // The file is the same, but the repository may not be: ask again.
            let known = known.and_then(|(_, _, mut work)| {
                if let Some(edit) = &mut work.edit {
                    edit.repo = self.repos.main_tree(&edit.dir)?;
                }
                Some(work)
            });
            self.repos.failed = false;
            let work = match known {
                Some(work) => work,
                None => read_work(path, want_prompt, cwd, &mut self.repos)?,
            };
            // An edit passed over because git failed may count on the next call.
            if !self.repos.failed {
                self.now.insert(path.to_path_buf(), (len, at, work.clone()));
            }
            Ok(work)
        });
        read.unwrap_or_else(|e: io::Error| {
            eprintln!("session_registry: 기록을 읽지 못했습니다: {} ({e})", path.display());
            Work::default()
        })
    }
}

/// Read `path` backwards until its last edit — and its last prompt, if
/// `want_prompt` — is found.
fn read_work(path: &Path, want_prompt: bool, cwd: &Path, repos: &mut Repos) -> io::Result<Work> {
    let mut work = Work::default();
    // The tool calls that succeeded. A call's result is written after it, so it is
    // met first here.
    let mut succeeded = HashSet::new();
    lines_from_end(&mut File::open(path)?, |line| {
        if want_prompt && work.prompt.is_none() {
            work.prompt = prompt_in(line);
        }
        if work.edit.is_none() {
            succeeded.extend(successes_in(line));
            work.edit = edit_in(line, &succeeded, cwd, repos);
        }
        if work.edit.is_some() && (work.prompt.is_some() || !want_prompt) {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    })?;
    Ok(work)
}

/// The ids of the tool calls that one transcript line reports as done without an
/// error.
fn successes_in(line: &str) -> Vec<String> {
    // Only what is needed is kept: results are most of a transcript's bytes.
    #[derive(Deserialize)]
    struct Record {
        message: Message,
    }
    #[derive(Deserialize)]
    struct Message {
        content: Vec<Block>,
    }
    #[derive(Deserialize)]
    struct Block {
        tool_use_id: Option<String>,
        is_error: Option<bool>,
    }
    if !line.contains("\"tool_result\"") {
        return Vec::new();
    }
    let Ok(rec) = serde_json::from_str::<Record>(line) else { return Vec::new() };
    rec.message
        .content
        .into_iter()
        .filter(|b| b.is_error != Some(true))
        .filter_map(|b| b.tool_use_id)
        .collect()
}

fn prompt_in(line: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct LastPrompt {
        #[serde(rename = "lastPrompt")]
        last_prompt: Option<String>,
    }
    // Most lines are neither this nor an edit; the substring check spares parsing them.
    if !line.contains("\"lastPrompt\"") {
        return None;
    }
    serde_json::from_str::<LastPrompt>(line).ok()?.last_prompt
}

/// The last edit in one transcript line that succeeded and whose file is in a
/// repository. A rejected or failed edit, or one still waiting for approval,
/// changed nothing.
fn edit_in(
    line: &str,
    succeeded: &HashSet<String>,
    cwd: &Path,
    repos: &mut Repos,
) -> Option<Edit> {
    if !line.contains("\"tool_use\"") {
        return None;
    }
    let rec = RawRecord::parse_line(line)?;
    // `api-request-blob` records repeat the same blocks.
    if rec.kind.as_deref() != Some("assistant") {
        return None;
    }
    let at_ms = parse_rfc3339_ms(rec.timestamp.as_deref()?)?;
    let Some(Content::Blocks(blocks)) = rec.message?.content else { return None };
    blocks.iter().rev().find_map(|block| {
        if block.get("type")?.as_str()? != "tool_use"
            || map_tool_kind(block.get("name")?.as_str()?) != ItemKind::Edit
            || !succeeded.contains(block.get("id")?.as_str()?)
        {
            return None;
        }
        let file = locations_from_input(block.get("input")?).pop()?;
        let dir = cwd.join(file).parent()?.to_path_buf();
        Some(Edit { at_ms, repo: repos.main_tree(&dir)?, dir })
    })
}

/// Call `f` on each non-empty line of `file`, last line first, until it breaks.
fn lines_from_end(
    file: &mut File,
    mut f: impl FnMut(&str) -> ControlFlow<()>,
) -> io::Result<()> {
    let mut pos = file.metadata()?.len();
    // The part of a line whose beginning is not read yet.
    let mut rest: Vec<u8> = Vec::new();
    while pos > 0 {
        let n = pos.min(CHUNK);
        pos -= n;
        file.seek(SeekFrom::Start(pos))?;
        let mut buf = vec![0; n as usize];
        file.read_exact(&mut buf)?;
        buf.append(&mut rest);
        let whole = match buf.iter().position(|&b| b == b'\n') {
            _ if pos == 0 => 0,
            Some(newline) => newline + 1,
            None => {
                rest = buf;
                continue;
            }
        };
        for line in buf[whole..].rsplit(|&b| b == b'\n').filter(|l| !l.is_empty()) {
            if f(&String::from_utf8_lossy(line)).is_break() {
                return Ok(());
            }
        }
        buf.truncate(whole.saturating_sub(1));
        rest = buf;
    }
    Ok(())
}

/// Directory → the main working tree of its repository.
#[derive(Default)]
struct Repos {
    /// Working tree → its main working tree, for every one git has confirmed since
    /// the app started. A removed worktree leaves nothing on disk that says which
    /// repository it belonged to.
    main_trees: HashMap<PathBuf, String>,
    /// What git answered in this call, asked once per working tree; `None` when it
    /// failed.
    asked: HashMap<PathBuf, Option<String>>,
    /// Set when an answer was missing because git failed.
    failed: bool,
}

impl Repos {
    /// `None` when `dir` is in no repository. `dir` itself may be gone already.
    fn main_tree(&mut self, dir: &Path) -> Option<String> {
        // Nearest first, so that a repository around a removed worktree does not
        // take its place.
        for root in dir.ancestors() {
            if root.join(".git").exists() {
                return self.ask(root);
            }
            if let Some(main) = self.main_trees.get(root) {
                return Path::new(main).exists().then(|| main.clone());
            }
        }
        None
    }

    fn ask(&mut self, root: &Path) -> Option<String> {
        if !self.asked.contains_key(root) {
            let main = main_tree_from_git(root);
            if let Some(main) = &main {
                self.main_trees.insert(root.to_path_buf(), main.clone());
            }
            self.asked.insert(root.to_path_buf(), main);
        }
        let main = self.asked[root].clone();
        self.failed |= main.is_none();
        main
    }
}

fn main_tree_from_git(root: &Path) -> Option<String> {
    let main = crate::git::worktrees(&root.to_string_lossy())
        .inspect_err(|e| {
            eprintln!("session_registry: 저장소를 확인하지 못했습니다: {} ({e})", root.display())
        })
        .ok()?
        .into_iter()
        .next()?
        .path;
    // A submodule's first entry is its git directory, inside the parent's `.git`;
    // ask that directory for the working tree it belongs to.
    if Path::new(&main).components().any(|c| c.as_os_str() == ".git") {
        return crate::git::worktree_root(&main);
    }
    Some(main)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::atomic::{AtomicU64, Ordering};

    const A: &str = "aaaaaaaa-1111-2222-3333-444444444444";
    const B: &str = "bbbbbbbb-1111-2222-3333-444444444444";

    /// Canonical, because git reports canonical paths and macOS's temp dir is a
    /// symlink.
    pub(crate) fn temp(tag: &str) -> PathBuf {
        static N: AtomicU64 = AtomicU64::new(0);
        let d = std::env::temp_dir().join(format!(
            "mt-registry-{}-{}-{tag}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        for sub in ["sessions", "projects", "started-here"] {
            std::fs::create_dir_all(d.join(sub)).unwrap();
        }
        d.canonicalize().unwrap()
    }

    /// Write `<pid>.json` the way the CLI does, started in `<base>/started-here`.
    pub(crate) fn session_file(base: &Path, pid: u32, id: &str, bridge: Option<&str>) {
        let mut v = serde_json::json!({
            "pid": pid,
            "sessionId": id,
            "cwd": base.join("started-here"),
            "procStart": "Mon Dec 28 08:45:11 2026",
            "kind": "interactive",
            "pidDomain": "darwin",
            "name": "some work",
            "nameSource": "auto",
            "status": "idle",
            "statusUpdatedAt": 1_798_447_511_000u64,
        });
        if let Some(b) = bridge {
            v["bridgeSessionId"] = b.into();
        }
        std::fs::write(base.join("sessions").join(format!("{pid}.json")), v.to_string()).unwrap();
    }

    /// The record of tool call `call` having ended, in the CLI's shape: `is_error`
    /// is there only when it failed or was rejected.
    pub(crate) fn result(call: &str, failed: bool) -> String {
        let mut block = serde_json::json!({ "type": "tool_result", "tool_use_id": call, "content": "ok" });
        if failed {
            block["is_error"] = true.into();
        }
        let rec = serde_json::json!({
            "type": "user", "message": { "role": "user", "content": [block] },
        });
        format!("{rec}\n")
    }

    /// The record of the user having typed `text`.
    fn prompt(text: &str) -> String {
        format!("{}\n", serde_json::json!({ "type": "last-prompt", "lastPrompt": text }))
    }

    fn append(path: &Path, records: &str) {
        use std::io::Write;
        File::options().append(true).open(path).unwrap().write_all(records.as_bytes()).unwrap();
    }

    /// A transcript in which the session used `tool` on `file` once.
    fn transcript(base: &Path, id: &str, tool: &str, file: &Path) {
        let dir = base.join("projects/-started-here");
        std::fs::create_dir_all(&dir).unwrap();
        let rec = serde_json::json!({
            "type": "assistant",
            "sessionId": id,
            "cwd": base.join("started-here"),
            "timestamp": "2026-12-28T08:46:00Z",
            "message": { "role": "assistant", "content": [
                { "type": "tool_use", "id": "t1", "name": tool, "input": { "file_path": file } }
            ] },
        });
        std::fs::write(dir.join(format!("{id}.jsonl")), format!("{rec}\n{}", result("t1", false))).unwrap();
    }

    /// A transcript at `path` that edited each file at 09:`minute` UTC, in order.
    /// Its mtime is the last edit's time, so record timestamps and file times agree.
    fn edits(path: &Path, id: &str, agent: Option<&str>, files: &[(u64, &Path)]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut body = String::new();
        for (minute, file) in files {
            let mut rec = serde_json::json!({
                "type": "assistant",
                "sessionId": id,
                "isSidechain": agent.is_some(),
                "timestamp": format!("2026-12-28T09:{minute:02}:00.000Z"),
                "message": { "role": "assistant", "content": [
                    { "type": "tool_use", "id": format!("t{minute}"), "name": "Edit",
                      "input": { "file_path": file } }
                ] },
            });
            if let Some(a) = agent {
                rec["agentId"] = a.into();
            }
            body.push_str(&format!("{rec}\n{}", result(&format!("t{minute}"), false)));
        }
        std::fs::write(path, body).unwrap();
        last_written(path, files.last().unwrap().0);
    }

    /// Set the file's mtime to 09:`minute` UTC.
    fn last_written(path: &Path, minute: u64) {
        let at = UNIX_EPOCH + std::time::Duration::from_secs(1_798_448_400 + 60 * minute);
        File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
    }

    /// A subagent of session `id` that edited `file` at 09:`minute` UTC. It went on
    /// writing its report until 09:30, so its file is newer than its edit.
    fn subagent(base: &Path, id: &str, agent: &str, minute: u64, file: &Path) {
        let stem = base.join(format!("projects/-started-here/{id}/subagents/agent-{agent}"));
        edits(&stem.with_extension("jsonl"), id, Some(agent), &[(minute, file)]);
        last_written(&stem.with_extension("jsonl"), 30);
        let meta = serde_json::json!({
            "agentType": "general-purpose", "description": "some work",
            "toolUseId": "toolu_1", "spawnDepth": 1, "finished": true,
        });
        std::fs::write(stem.with_extension("meta.json"), meta.to_string()).unwrap();
    }

    fn set_proc_start(base: &Path, pid: u32, start: &str) {
        let path = base.join("sessions").join(format!("{pid}.json"));
        let mut v: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        v["procStart"] = start.into();
        std::fs::write(path, v.to_string()).unwrap();
    }

    pub(crate) fn git(dir: &Path, args: &[&str]) {
        let out = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    pub(crate) fn repo(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        git(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.rs"), "x").unwrap();
        git(dir, &["add", "."]);
        git(dir, &["commit", "-q", "-m", "init"]);
    }

    fn list(base: &Path, is_alive: impl Fn(u32, Option<&str>) -> bool) -> Vec<RegisteredSession> {
        let mut l = list_sessions(&base.join("sessions"), &base.join("projects"), |pid, start| {
            Ok(is_alive(pid, start))
        })
        .unwrap();
        l.sort_by_key(|s| s.pid);
        l
    }

    fn pids(l: &[RegisteredSession]) -> Vec<u32> {
        l.iter().map(|s| s.pid).collect()
    }

    /// 프로세스가 끝난 세션 파일은 목록에 나오지 않는다
    #[test]
    fn a_session_file_whose_process_has_ended_is_not_listed() {
        let base = temp("ended");
        session_file(&base, 101, A, None);
        session_file(&base, 102, B, None);

        assert_eq!(pids(&list(&base, |pid, _| pid == 102)), [102]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 깨진 세션 파일 하나가 있어도 나머지 세션은 나온다
    #[test]
    fn one_broken_session_file_does_not_hide_the_others() {
        let base = temp("broken");
        session_file(&base, 101, A, None);
        // Caught half-written.
        std::fs::write(base.join("sessions/102.json"), r#"{"pid":102,"sessionId":"cccc"#).unwrap();
        session_file(&base, 103, B, None);

        assert_eq!(pids(&list(&base, |_, _| true)), [101, 103]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// worktree에서 고친 세션은 원래 저장소의 테이블에 앉는다
    #[test]
    fn a_session_that_edited_in_a_worktree_sits_at_the_original_repository() {
        let base = temp("worktree");
        let original = base.join("original");
        let worktree = base.join("elsewhere/feature");
        repo(&original);
        git(&original, &["worktree", "add", "-q", "-b", "feature", worktree.to_str().unwrap()]);
        session_file(&base, 101, A, None);
        transcript(&base, A, "Edit", &worktree.join("a.rs"));

        let l = list(&base, |_, _| true);
        assert_eq!(pids(&l), [101]);
        assert_eq!(l[0].repo, original.to_string_lossy());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 파일을 고친 적 없는 세션은 실행 폴더의 테이블에 앉는다
    #[test]
    fn a_session_that_never_edited_a_file_sits_at_its_start_directory() {
        let base = temp("no-edit");
        let other = base.join("other");
        repo(&other);
        session_file(&base, 101, A, None);
        // Reading a file in a repository is not editing it.
        transcript(&base, A, "Read", &other.join("a.rs"));

        let l = list(&base, |_, _| true);
        assert_eq!(pids(&l), [101]);
        assert_eq!(l[0].repo, base.join("started-here").to_string_lossy());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// bridgeSessionId가 있는 세션은 원격 연결로 표시된다
    #[test]
    fn a_session_with_a_bridge_session_id_is_marked_remote() {
        let base = temp("bridge");
        session_file(&base, 101, A, None);
        session_file(&base, 102, B, Some("bridge-1"));

        let l = list(&base, |_, _| true);
        assert_eq!(l.iter().map(|s| (s.pid, s.remote)).collect::<Vec<_>>(), [(101, false), (102, true)]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 여러 저장소를 고친 세션은 마지막으로 고친 저장소의 테이블에 앉는다
    #[test]
    fn a_session_that_edited_several_repositories_sits_at_the_last_one() {
        let base = temp("several");
        let (first, last) = (base.join("first"), base.join("last"));
        repo(&first);
        repo(&last);
        session_file(&base, 101, A, None);
        let main = base.join(format!("projects/-started-here/{A}.jsonl"));
        edits(&main, A, None, &[(10, &first.join("a.rs")), (20, &last.join("a.rs"))]);

        let l = list(&base, |_, _| true);
        assert_eq!(pids(&l), [101]);
        assert_eq!(l[0].repo, last.to_string_lossy());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 서브에이전트가 더 나중에 고쳤으면 그 저장소의 테이블에 앉는다
    #[test]
    fn a_session_whose_subagent_edited_later_sits_at_the_subagents_repository() {
        let base = temp("subagent");
        let (own, delegated) = (base.join("own"), base.join("delegated"));
        repo(&own);
        repo(&delegated);
        // A: the subagent edited last. B: the session itself did.
        for (pid, id, own_at, sub_at) in [(101, A, 10, 20), (102, B, 20, 10)] {
            session_file(&base, pid, id, None);
            let main = base.join(format!("projects/-started-here/{id}.jsonl"));
            edits(&main, id, None, &[(own_at, &own.join("a.rs"))]);
            subagent(&base, id, &format!("a{pid}"), sub_at, &delegated.join("a.rs"));
        }

        let l = list(&base, |_, _| true);
        assert_eq!(
            l.iter().map(|s| (s.pid, Path::new(&s.repo))).collect::<Vec<_>>(),
            [(101, delegated.as_path()), (102, own.as_path())]
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 프로세스 번호를 다른 프로그램이 이어받은 세션은 목록에 나오지 않는다
    #[test]
    fn a_session_whose_pid_was_taken_over_by_another_program_is_not_listed() {
        let base = temp("reused");
        let me = std::process::id();
        session_file(&base, me, A, None);

        // This very process, with its real start time: still the session's.
        let out = Command::new("ps")
            .args(["-o", "lstart=", "-p", &me.to_string()])
            .env("LC_ALL", "C")
            .env("TZ", "UTC")
            .output()
            .unwrap();
        set_proc_start(&base, me, String::from_utf8(out.stdout).unwrap().trim());
        assert_eq!(pids(&list(&base, |pid, start| is_session_process(pid, start).unwrap())), [me]);

        // The pid is running, but the session's process started at another time.
        set_proc_start(&base, me, "Thu Dec 24 06:26:39 2020");
        assert_eq!(pids(&list(&base, |pid, start| is_session_process(pid, start).unwrap())), [] as [u32; 0]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 워크플로가 띄운 서브에이전트가 더 나중에 고쳤으면 그 저장소의 테이블에 앉는다
    #[test]
    fn a_session_whose_workflow_subagent_edited_later_sits_at_that_repository() {
        let base = temp("workflow");
        let (own, delegated) = (base.join("own"), base.join("delegated"));
        repo(&own);
        repo(&delegated);
        session_file(&base, 101, A, None);
        let main = base.join(format!("projects/-started-here/{A}.jsonl"));
        edits(&main, A, None, &[(10, &own.join("a.rs"))]);
        subagent(&base, A, "a1", 20, &delegated.join("a.rs"));
        let agents = main.with_extension("").join("subagents");
        std::fs::create_dir_all(agents.join("workflows/wf_1")).unwrap();
        std::fs::rename(agents.join("agent-a1.jsonl"), agents.join("workflows/wf_1/agent-a1.jsonl")).unwrap();

        assert_eq!(list(&base, |_, _| true)[0].repo, delegated.to_string_lossy());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 확인하지 못한 것은 오류이고, 세션이 없는 것과 다르다
    #[test]
    fn failing_to_check_is_an_error_not_an_empty_list() {
        let base = temp("unchecked");
        session_file(&base, 101, A, None);
        let sessions = base.join("sessions");
        let at = |dir: &Path| list_sessions(dir, &base.join("projects"), |_, _| Ok(true));

        assert!(at(&sessions.join("101.json")).is_err(), "a folder that cannot be read");
        assert!(at(&base.join("absent")).unwrap().is_empty(), "the CLI has never run");
        let unchecked = list_sessions(&sessions, &base, |_, _| Err(io::Error::other("no ps")));
        assert!(unchecked.is_err(), "a process that cannot be checked");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 거부되었거나 아직 끝나지 않은 수정은 고친 것으로 치지 않는다
    #[test]
    fn an_edit_that_was_rejected_or_is_still_waiting_does_not_count() {
        let base = temp("rejected");
        let (done, tried) = (base.join("done"), base.join("tried"));
        repo(&done);
        repo(&tried);
        for (pid, id, answer) in [(101, A, result("t20", true)), (102, B, String::new())] {
            session_file(&base, pid, id, None);
            let main = base.join(format!("projects/-started-here/{id}.jsonl"));
            edits(&main, id, None, &[(10, &done.join("a.rs")), (20, &tried.join("a.rs"))]);
            let body = std::fs::read_to_string(&main).unwrap();
            std::fs::write(&main, body.replace(&result("t20", false), &answer)).unwrap();
        }

        let l = list(&base, |_, _| true);
        assert_eq!(l.iter().map(|s| Path::new(&s.repo)).collect::<Vec<_>>(), [&done, &done]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// worktree의 폴더를 지워도 그 세션은 원래 저장소의 테이블에 남는다
    #[test]
    fn a_session_in_a_removed_worktree_stays_at_the_original_repository() {
        let base = temp("removed");
        let (earlier, original, outer) = (base.join("earlier"), base.join("original"), base.join("outer"));
        let worktree = outer.join("feature");
        for dir in [&earlier, &original, &outer] {
            repo(dir);
        }
        git(&original, &["worktree", "add", "-q", "-b", "feature", worktree.to_str().unwrap()]);
        // A edited in the worktree last. B was started in it and edited nothing.
        session_file(&base, 101, A, None);
        let main = base.join(format!("projects/-started-here/{A}.jsonl"));
        edits(&main, A, None, &[(10, &earlier.join("a.rs")), (20, &worktree.join("a.rs"))]);
        session_file(&base, 102, B, None);
        let b = base.join("sessions/102.json");
        let started = std::fs::read_to_string(&b).unwrap().replace("started-here", "outer/feature");
        std::fs::write(&b, started).unwrap();
        let tables = || list(&base, |_, _| true).into_iter().map(|s| PathBuf::from(s.repo)).collect::<Vec<_>>();
        assert_eq!(tables(), [original.clone(), original.clone()]);

        std::fs::remove_dir_all(&worktree).unwrap();
        assert_eq!(tables(), [original.clone(), original.clone()]);
        append(&main, &result("later", false));
        assert_eq!(tables(), [original.clone(), original.clone()], "read again after it grew");

        // Another repository in the same place is what is there now.
        repo(&worktree);
        assert_eq!(tables(), [worktree.clone(), worktree.clone()]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 지난 세션의 테이블도 서브에이전트가 더 나중에 고친 저장소다
    #[test]
    fn the_table_of_a_past_session_counts_what_its_subagents_edited() {
        let base = temp("tables-subagent");
        let (own, delegated) = (base.join("own"), base.join("delegated"));
        repo(&own);
        repo(&delegated);
        let main = base.join(format!("projects/-started-here/{A}.jsonl"));
        edits(&main, A, None, &[(10, &own.join("a.rs"))]);
        subagent(&base, A, "a1", 20, &delegated.join("a.rs"));

        let started = base.join("started-here");
        let (tables, _) = tables_of(&base.join("projects"), &[(&main, started.to_str().unwrap())], &own);
        assert_eq!(tables, [delegated.to_string_lossy()]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 지워진 worktree가 어느 저장소의 것이었는지는 도는 세션과 지난 세션의 목록이 서로에게서 안다
    #[test]
    fn a_removed_worktree_seen_by_one_list_is_known_to_the_other() {
        for past_first in [true, false] {
            let base = temp("tables-shared");
            let (original, outer) = (base.join("original"), base.join("outer"));
            let worktree = outer.join("feature");
            repo(&original);
            repo(&outer);
            git(&original, &["worktree", "add", "-q", "-b", "feature", worktree.to_str().unwrap()]);
            session_file(&base, 101, A, None);
            let main = base.join(format!("projects/-started-here/{A}.jsonl"));
            edits(&main, A, None, &[(10, &worktree.join("a.rs"))]);

            let started = base.join("started-here");
            let past = || tables_of(&base.join("projects"), &[(&main, started.to_str().unwrap())], &started).0.remove(0);
            let running = || list(&base, |_, _| true).remove(0).repo;
            let (first, second): (&dyn Fn() -> String, &dyn Fn() -> String) =
                if past_first { (&past, &running) } else { (&running, &past) };
            assert_eq!(first(), original.to_string_lossy());
            std::fs::remove_dir_all(&worktree).unwrap();
            assert_eq!(second(), original.to_string_lossy(), "past first: {past_first}");
            let _ = std::fs::remove_dir_all(&base);
        }
    }

    /// 작업 요약은 그 세션에 마지막으로 입력한 글이다
    #[test]
    fn the_work_summary_is_what_was_last_typed_into_the_session() {
        let base = temp("prompt");
        session_file(&base, 101, A, None);
        let main = base.join(format!("projects/-started-here/{A}.jsonl"));
        edits(&main, A, None, &[(10, &base.join("a.rs"))]);
        append(&main, &(prompt("처음 글") + &prompt("다음 글")));
        assert_eq!(list(&base, |_, _| true)[0].last_prompt.as_deref(), Some("다음 글"));

        append(&main, &prompt("새 글"));
        assert_eq!(list(&base, |_, _| true)[0].last_prompt.as_deref(), Some("새 글"));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 마지막 수정 뒤에 긴 기록이 쌓여도 그 저장소의 테이블에 앉는다
    #[test]
    fn a_session_sits_at_its_last_edit_however_much_was_written_after_it() {
        let base = temp("long");
        let edited = base.join("edited");
        repo(&edited);
        session_file(&base, 101, A, None);
        let main = base.join(format!("projects/-started-here/{A}.jsonl"));
        edits(&main, A, None, &[(10, &edited.join("a.rs"))]);
        // One line over several pieces, whose three-byte letters do not line up with
        // the pieces, then short lines over several more.
        let long = "가나다 ".repeat(CHUNK as usize / 4);
        append(&main, &(prompt(&long) + &result("later", false).repeat(CHUNK as usize / 32)));

        let l = list(&base, |_, _| true);
        assert_eq!(l[0].repo, edited.to_string_lossy());
        assert!(l[0].last_prompt.as_ref() == Some(&long), "the long line is read whole");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 앱이 문서 정리용으로 띄운 세션은 목록에 나오지 않는다
    #[test]
    fn a_session_the_app_started_in_its_own_scratch_folder_is_not_listed() {
        use crate::claude_cli::{create_run_scratch_dir, ensure_refine_workdir, extraction_workdir};
        let base = temp("scratch");
        let run = create_run_scratch_dir().unwrap();
        let scratch = [extraction_workdir(), ensure_refine_workdir().unwrap(), run.clone()];
        for (pid, dir) in (101..).zip(&scratch) {
            session_file(&base, pid, A, None);
            // The CLI records the folder with its symlinks resolved (macOS's `/tmp` is one).
            let path = base.join(format!("sessions/{pid}.json"));
            let mut v: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            v["cwd"] = dir.canonicalize().unwrap().to_str().unwrap().into();
            std::fs::write(path, v.to_string()).unwrap();
        }
        // An ordinary folder, though it is under the temp dir too.
        session_file(&base, 104, B, None);

        let listed = pids(&list(&base, |_, _| true));
        let _ = std::fs::remove_dir_all(&run);
        let _ = std::fs::remove_dir_all(&base);
        assert_eq!(listed, [104]);
    }

    /// 08:`minute` UTC. [`session_file`]'s process started at 08:45:11.
    pub(crate) fn at_eight(minute: u64) -> SystemTime {
        UNIX_EPOCH + std::time::Duration::from_secs(1_798_444_800 + 60 * minute)
    }

    /// A line of a subagent's transcript, in the CLI's shape.
    fn agent_line(kind: &str, block: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "type": kind, "isSidechain": true, "message": { "role": kind, "content": [block] },
        })
    }
    fn calls_a_tool() -> serde_json::Value {
        agent_line("assistant", serde_json::json!({ "type": "tool_use", "id": "t1", "name": "Bash", "input": {} }))
    }
    fn interrupted(text: &str) -> serde_json::Value {
        agent_line("user", serde_json::json!({ "type": "text", "text": text }))
    }

    /// Subagent `agent` of session A, called by `parent`. It last wrote at
    /// 08:`minute` UTC, `lines` being the end of what it wrote. The CLI adds
    /// `finished` to the meta file when the subagent is done.
    fn agent(base: &Path, agent: &str, parent: Option<&str>, finished: bool, minute: u64, lines: &[serde_json::Value]) {
        let dir = base.join(format!("projects/-started-here/{A}/subagents"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(base.join(format!("projects/-started-here/{A}.jsonl")), prompt("시킨 일")).unwrap();
        let mut meta = serde_json::json!({
            "agentType": "general-purpose", "description": "some work",
            "toolUseId": format!("toolu_{agent}"), "spawnDepth": 1 + u32::from(parent.is_some()),
        });
        if let Some(p) = parent {
            meta["parentAgentId"] = p.into();
        }
        if finished {
            meta["finished"] = true.into();
        }
        let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
        for (ext, text) in [("jsonl", body), ("meta.json", meta.to_string())] {
            let path = dir.join(format!("agent-{agent}.{ext}"));
            std::fs::write(&path, text).unwrap();
            File::options().write(true).open(path).unwrap().set_modified(at_eight(minute)).unwrap();
        }
    }

    /// Every subagent of the only session, by id.
    fn states(base: &Path) -> Vec<(String, SubagentState)> {
        let l = list(base, |_, _| true);
        assert_eq!(pids(&l), [101]);
        let mut states: Vec<_> = l[0].subagents.iter().map(|a| (a.agent_id.clone(), a.state)).collect();
        states.sort_by(|a, b| a.0.cmp(&b.0));
        states
    }
    fn expected(states: &[(&str, SubagentState)]) -> Vec<(String, SubagentState)> {
        states.iter().map(|(id, state)| (id.to_string(), *state)).collect()
    }

    /// 끝났다는 표시가 없는 서브에이전트는 끝난 것으로 나오지 않는다
    #[test]
    fn a_subagent_without_the_finished_mark_is_not_listed_as_finished() {
        use SubagentState::{Finished, Running};
        let base = temp("agent-finished");
        session_file(&base, 101, A, None);
        // Both wrote last long ago: a subagent is silent while its command runs.
        agent(&base, "done", None, true, 50, &[calls_a_tool()]);
        agent(&base, "works", None, false, 50, &[calls_a_tool()]);
        // Called by a subagent, which is a subagent of the session all the same.
        agent(&base, "works-below", Some("works"), false, 50, &[calls_a_tool()]);
        assert_eq!(states(&base), expected(&[("done", Finished), ("works", Running), ("works-below", Running)]));

        // Called again: the CLI writes the meta file anew, without the mark.
        agent(&base, "done", None, false, 55, &[calls_a_tool(), calls_a_tool()]);
        assert_eq!(states(&base), expected(&[("done", Running), ("works", Running), ("works-below", Running)]));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션이 다시 열리기 전에 끊긴 서브에이전트는 도는 것으로 나오지 않는다
    #[test]
    fn a_subagent_cut_off_before_the_session_was_reopened_is_not_listed_as_running() {
        use SubagentState::{Finished, Running, Stopped};
        let base = temp("agent-cut");
        session_file(&base, 101, A, None);
        // Cut off with the process before this one, it left no line saying so.
        agent(&base, "cut", None, false, 40, &[calls_a_tool()]);
        agent(&base, "done-before", None, true, 40, &[calls_a_tool()]);
        agent(&base, "works", None, false, 50, &[calls_a_tool()]);

        assert_eq!(states(&base), expected(&[("cut", Stopped), ("done-before", Finished), ("works", Running)]));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 중단된 서브에이전트는 도는 것으로 나오지 않는다
    #[test]
    fn an_interrupted_subagent_is_not_listed_as_running() {
        use SubagentState::{Running, Stopped};
        let base = temp("agent-interrupted");
        session_file(&base, 101, A, None);
        let stop = interrupted("[Request interrupted by user]");
        agent(&base, "stopped", None, false, 50, &[calls_a_tool(), stop.clone()]);
        let in_a_tool = interrupted("[Request interrupted by user for tool use]");
        agent(&base, "stopped-in-a-tool", None, false, 50, &[calls_a_tool(), in_a_tool]);
        // This wording is in the CLI's binary; no transcript here has ended with it yet.
        let with_session = interrupted("[Request interrupted: the session ended before this agent finished. Nobody asked it to stop.]");
        agent(&base, "stopped-with-session", None, false, 50, &[calls_a_tool(), with_session]);
        // The usage limit ends a subagent too.
        let mut limit = agent_line("assistant", serde_json::json!({ "type": "text", "text": "limit reached" }));
        limit["isApiErrorMessage"] = true.into();
        limit["error"] = "rate_limit".into();
        agent(&base, "stopped-by-limit", None, false, 50, &[calls_a_tool(), limit]);
        // Interrupted once, then called again.
        agent(&base, "works-again", None, false, 50, &[stop, calls_a_tool()]);

        assert_eq!(
            states(&base),
            expected(&[
                ("stopped", Stopped),
                ("stopped-by-limit", Stopped),
                ("stopped-in-a-tool", Stopped),
                ("stopped-with-session", Stopped),
                ("works-again", Running),
            ])
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 서브에이전트의 마지막으로 움직인 시각은 그 기록이 마지막으로 쓰인 시각이다
    #[test]
    fn a_subagent_was_last_active_when_its_transcript_was_last_written() {
        let base = temp("agent-active");
        session_file(&base, 101, A, None);
        // The CLI writes the meta file at other times: when it is called and when it is done.
        for (id, finished, minute) in [("done", true, 47), ("works", false, 50)] {
            agent(&base, id, None, finished, minute, &[calls_a_tool()]);
            let meta = base.join(format!("projects/-started-here/{A}/subagents/agent-{id}.meta.json"));
            File::options().write(true).open(meta).unwrap().set_modified(at_eight(55)).unwrap();
        }
        let active = || {
            let subagents = list(&base, |_, _| true).remove(0).subagents;
            subagents.into_iter().map(|a| (a.agent_id, a.active_at)).collect::<HashMap<_, _>>()
        };
        let ms = |minute: i64| 1_798_444_800_000 + 60_000 * minute;
        assert_eq!(active(), HashMap::from([("done".into(), ms(47)), ("works".into(), ms(50))]));

        agent(&base, "works", None, false, 52, &[calls_a_tool(), calls_a_tool()]);
        assert_eq!(active()["works"], ms(52));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 서브에이전트 폴더를 읽지 못한 세션은 그렇다고 알린다
    #[test]
    fn a_session_whose_subagent_folder_cannot_be_read_says_so() {
        let base = temp("agent-unreadable");
        let main = |id: &str| base.join(format!("projects/-started-here/{id}.jsonl"));
        std::fs::create_dir_all(main(A).parent().unwrap()).unwrap();
        for (pid, id) in [(101, A), (102, B)] {
            session_file(&base, pid, id, None);
            std::fs::write(main(id), prompt("시킨 일")).unwrap();
        }
        // Not a folder, so it cannot be listed. B has none: it started no subagent.
        std::fs::create_dir(main(A).with_extension("")).unwrap();
        std::fs::write(main(A).with_extension("").join("subagents"), "").unwrap();

        let l = list(&base, |_, _| true);
        assert_eq!(l.iter().map(|s| (s.pid, s.subagents_error.is_some())).collect::<Vec<_>>(), [(101, true), (102, false)]);
        assert_eq!(l[0].last_prompt.as_deref(), Some("시킨 일"), "the rest of the session is still read");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션의 기록을 찾다가 실패한 세션은 맡긴 일이 없는 것이 아니라 읽지 못했다고 알린다
    #[test]
    fn a_session_whose_transcript_could_not_be_looked_for_says_so() {
        let base = temp("agent-lookup-failed");
        session_file(&base, 101, A, None);
        // Not a folder, so it cannot be searched.
        std::fs::remove_dir(base.join("projects")).unwrap();
        std::fs::write(base.join("projects"), "").unwrap();
        let l = list(&base, |_, _| true);
        assert_eq!(l.iter().map(|s| (s.pid, s.subagents_error.is_some())).collect::<Vec<_>>(), [(101, true)]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 설명 파일이 없거나 깨진 서브에이전트 하나가 나머지를 가리지 않는다
    #[test]
    fn a_broken_subagent_meta_does_not_hide_the_others() {
        use SubagentState::Running;
        let base = temp("agent-broken-meta");
        session_file(&base, 101, A, None);
        for id in ["broken", "gone", "works"] {
            agent(&base, id, None, false, 50, &[calls_a_tool()]);
        }
        let meta = |id: &str| base.join(format!("projects/-started-here/{A}/subagents/agent-{id}.meta.json"));
        std::fs::write(meta("broken"), "{\"agentType\":").unwrap();
        std::fs::remove_file(meta("gone")).unwrap();
        assert_eq!(states(&base), expected(&[("works", Running)]));

        // Whole again on the next call.
        agent(&base, "broken", None, false, 50, &[calls_a_tool()]);
        assert_eq!(states(&base), expected(&[("broken", Running), ("works", Running)]));
        let _ = std::fs::remove_dir_all(&base);
    }
}
