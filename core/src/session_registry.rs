//! **Session registry** — every Claude session running on this machine, read from
//! the CLI's own `~/.claude/sessions/<pid>.json` files. Read-only.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::codex_rollout::parse_rfc3339_ms;
use crate::jsonl::{find_session_jsonl, locations_from_input, map_tool_kind, Content, RawRecord};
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
    /// What the user last typed into it (the transcript's last `lastPrompt`) — the
    /// one-line summary of the work. `None` when there is none.
    pub last_prompt: Option<String>,
    /// The directory the session was started in.
    pub cwd: String,
    /// The main working tree of the repository the session last edited a file in —
    /// the table it sits at. When it has edited nothing, the one `cwd` is in, or
    /// `cwd` itself outside a repository.
    pub repo: String,
    /// Connected through Remote Control (`bridgeSessionId` present).
    pub remote: bool,
}

/// The fields we use of `<pid>.json`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionFile {
    pid: u32,
    session_id: String,
    cwd: String,
    proc_start: Option<String>,
    name: Option<String>,
    status: Option<String>,
    bridge_session_id: Option<String>,
}

/// Is `pid` still the process that started at `proc_start` (the session file's
/// `procStart`, UTC)? A pid is reused after its process ends, so a running pid
/// alone does not mean the session is. Reads the process table; sends no signal.
pub fn is_session_process(pid: u32, proc_start: Option<&str>) -> bool {
    match proc_start {
        // `ps` pads a one-digit day with a second space.
        Some(start) => ps(pid, "lstart=")
            .is_some_and(|now| now.split_whitespace().eq(start.split_whitespace())),
        None => ps(pid, "comm=")
            .is_some_and(|comm| Path::new(comm.trim()).file_name().is_some_and(|n| n == "claude")),
    }
}

/// One `ps` column of `pid`; `None` when there is no such process. One call per
/// pid: `ps` rejects its whole list over a single pid that is out of range.
fn ps(pid: u32, column: &str) -> Option<String> {
    let out = Command::new("ps")
        .args(["-o", column, "-p", &pid.to_string()])
        .env("LC_ALL", "C")
        .env("TZ", "UTC")
        .output()
        .inspect_err(|e| eprintln!("session_registry: ps 실행 실패 — 세션을 확인할 수 없습니다 ({e})"))
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The sessions in `sessions_dir` whose process is still running.
///
/// `is_alive` gets the file's `pid` and `procStart` — [`is_session_process`] in
/// production; it is a parameter so tests need no real process.
pub fn list_sessions(
    sessions_dir: &Path,
    projects_root: &Path,
    is_alive: impl Fn(u32, Option<&str>) -> bool,
) -> Vec<RegisteredSession> {
    let entries = match std::fs::read_dir(sessions_dir) {
        Ok(entries) => entries,
        Err(e) => {
            // Absent until the CLI runs for the first time.
            if e.kind() != io::ErrorKind::NotFound {
                eprintln!("session_registry: 세션 폴더를 읽지 못했습니다 ({e})");
            }
            return Vec::new();
        }
    };
    let mut repos = Repos::default();
    entries
        .flatten()
        .map(|entry| entry.path())
        // The folder also holds each session's `.key`, which is never opened.
        .filter(|path| path.extension().is_some_and(|x| x == "json"))
        // A file caught half-written is whole again on the next call.
        .filter_map(|path| serde_json::from_slice::<SessionFile>(&std::fs::read(path).ok()?).ok())
        .filter(|s| is_alive(s.pid, s.proc_start.as_deref()))
        .map(|s| {
            let work = last_work(projects_root, &s, &mut repos);
            RegisteredSession {
                pid: s.pid,
                session_id: s.session_id,
                name: s.name,
                status: s.status,
                last_prompt: work.prompt,
                repo: work
                    .edit
                    .map(|e| e.repo)
                    .or_else(|| repos.main_tree(Path::new(&s.cwd)))
                    .unwrap_or_else(|| s.cwd.clone()),
                cwd: s.cwd,
                remote: s.bridge_session_id.is_some(),
            }
        })
        .collect()
}

/// An edit of a file in a repository that is still there.
#[derive(Clone)]
struct Edit {
    at_ms: i64,
    /// The repository's main working tree.
    repo: String,
}

/// The last of each thing we look for in a transcript.
#[derive(Clone, Default)]
struct Work {
    prompt: Option<String>,
    edit: Option<Edit>,
}

/// The session's last prompt, and the last edit by it or any of its subagents.
///
/// 단순화: 결과를 기억하지 않고 부를 때마다 다시 읽는다. 저장소의 파일을 고친 적이
/// 없는 세션은 기록 전체를 읽게 된다 — 한 번 부르는 데 200ms를 넘으면 파일의 크기와
/// 수정 시각으로 결과를 기억한다.
fn last_work(projects_root: &Path, s: &SessionFile, repos: &mut Repos) -> Work {
    if !crate::snapshot::is_safe_uuid(&s.session_id) {
        return Work::default();
    }
    // The transcript appears only after the first turn.
    let Ok(Some(main)) = find_session_jsonl(projects_root, &s.session_id) else {
        return Work::default();
    };
    let cwd = Path::new(&s.cwd);
    let mut work = read_work(&main, true, cwd, repos);

    let mut agents: Vec<(i64, PathBuf)> = std::fs::read_dir(main.with_extension("").join("subagents"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|path| Some((modified_ms(&path)?, path)))
        .collect();
    agents.sort_by(|a, b| b.0.cmp(&a.0));
    for (modified, path) in agents {
        let last = work.edit.as_ref().map(|e| e.at_ms);
        // Nothing in this file, or in the older ones after it, can be later.
        if last.is_some_and(|at| modified < at) {
            break;
        }
        let edit = read_work(&path, false, cwd, repos).edit;
        if edit.as_ref().map(|e| e.at_ms) > last {
            work.edit = edit;
        }
    }
    work
}

fn modified_ms(path: &Path) -> Option<i64> {
    let since = path.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(since.as_millis()).ok()
}

/// Read `path` backwards until its last edit — and its last prompt, if
/// `want_prompt` — is found.
fn read_work(path: &Path, want_prompt: bool, cwd: &Path, repos: &mut Repos) -> Work {
    let mut work = Work::default();
    let read = File::open(path).and_then(|mut file| {
        lines_from_end(&mut file, |line| {
            if want_prompt && work.prompt.is_none() {
                work.prompt = prompt_in(line);
            }
            if work.edit.is_none() {
                work.edit = edit_in(line, cwd, repos);
            }
            if work.edit.is_some() && (work.prompt.is_some() || !want_prompt) {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        })
    });
    if let Err(e) = read {
        eprintln!("session_registry: 기록을 끝까지 읽지 못했습니다: {} ({e})", path.display());
    }
    work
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

/// The last edit in one transcript line whose file is in a repository.
fn edit_in(line: &str, cwd: &Path, repos: &mut Repos) -> Option<Edit> {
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
        {
            return None;
        }
        let file = locations_from_input(block.get("input")?).pop()?;
        Some(Edit { at_ms, repo: repos.main_tree(cwd.join(file).parent()?)? })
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

/// Directory → the main working tree of its repository, asking git once per
/// repository.
#[derive(Default)]
struct Repos(HashMap<PathBuf, Option<String>>);

impl Repos {
    /// `None` when `dir` is in no repository. `dir` itself may be gone already.
    fn main_tree(&mut self, dir: &Path) -> Option<String> {
        let root = dir.ancestors().find(|d| d.join(".git").exists())?;
        if let Some(known) = self.0.get(root) {
            return known.clone();
        }
        let main = crate::git::worktrees(&root.to_string_lossy())
            .ok()
            .and_then(|trees| Some(trees.into_iter().next()?.path))
            // A submodule's first entry is its git directory, inside the parent's
            // `.git`; ask that directory for the working tree it belongs to.
            .and_then(|main| match Path::new(&main).components().any(|c| c.as_os_str() == ".git") {
                true => crate::git::worktree_root(&main),
                false => Some(main),
            });
        self.0.insert(root.to_path_buf(), main.clone());
        main
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::atomic::{AtomicU64, Ordering};

    const A: &str = "aaaaaaaa-1111-2222-3333-444444444444";
    const B: &str = "bbbbbbbb-1111-2222-3333-444444444444";

    /// Canonical, because git reports canonical paths and macOS's temp dir is a
    /// symlink.
    fn temp(tag: &str) -> PathBuf {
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
    fn session_file(base: &Path, pid: u32, id: &str, bridge: Option<&str>) {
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
        std::fs::write(dir.join(format!("{id}.jsonl")), format!("{rec}\n")).unwrap();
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
            body.push_str(&format!("{rec}\n"));
        }
        std::fs::write(path, body).unwrap();
        let nine = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_798_448_400);
        let last = std::time::Duration::from_secs(60 * files.last().unwrap().0);
        std::fs::File::options().write(true).open(path).unwrap().set_modified(nine + last).unwrap();
    }

    /// A subagent of session `id` that edited `file` at 09:`minute` UTC.
    fn subagent(base: &Path, id: &str, agent: &str, minute: u64, file: &Path) {
        let stem = base.join(format!("projects/-started-here/{id}/subagents/agent-{agent}"));
        edits(&stem.with_extension("jsonl"), id, Some(agent), &[(minute, file)]);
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

    fn git(dir: &Path, args: &[&str]) {
        let out = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn repo(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        git(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.rs"), "x").unwrap();
        git(dir, &["add", "."]);
        git(dir, &["commit", "-q", "-m", "init"]);
    }

    fn list(base: &Path, is_alive: impl Fn(u32, Option<&str>) -> bool) -> Vec<RegisteredSession> {
        let mut l = list_sessions(&base.join("sessions"), &base.join("projects"), is_alive);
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
        assert_eq!(pids(&list(&base, is_session_process)), [me]);

        // The pid is running, but the session's process started at another time.
        set_proc_start(&base, me, "Thu Dec 24 06:26:39 2020");
        assert_eq!(pids(&list(&base, is_session_process)), [] as [u32; 0]);
        let _ = std::fs::remove_dir_all(&base);
    }
}
