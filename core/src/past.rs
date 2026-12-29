//! **Past sessions** — the Claude sessions of one project that can be continued, and
//! the check that nothing else has the session open at the moment of opening it.

use std::collections::{HashMap, HashSet};
use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::claude_cli::is_scratch_dir;
use crate::external::same_dir;
use crate::live::{is_uuid_shaped, BlockReason, LiveProbe};
use crate::live_mac::ELSEWHERE;
use crate::scan::{probe_cwd, probe_head, scan_transcripts, ScanOpts, Transcript, HEAD_BYTES, HEAD_RECORDS};
use crate::session_registry::tables_of;

/// Longest title in the list (characters).
const TITLE_CHARS: usize = 60;

/// Why a past session cannot be opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    /// Something else has it open.
    OpenElsewhere,
    /// Something is running that may have it open.
    Undecidable,
    /// It was written after a `claude` that may have it open started.
    WrittenSinceStart,
    /// The folder it was started in is gone, and it continues only from there.
    FolderGone,
    /// It has no transcript that was started in that folder.
    NoTranscript,
}

/// One session in a project's list.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PastSession {
    pub uuid: String,
    pub title: String,
    /// The folder it was started in, the only one it continues from.
    pub cwd: String,
    /// When its transcript was last written, in unix seconds.
    pub modified: u64,
    /// `None` when it can be opened.
    pub blocked: Option<Refusal>,
}

/// The answer to "may this session be opened now?"
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OpenCheck {
    Free,
    /// This app has it open, in a tab of `project`: go there instead.
    OpenInApp { project: String },
    Blocked { reason: Refusal },
}

/// Why no new session can be started in a folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NoStart {
    FolderGone,
    /// It holds a repository without a working tree.
    Bare,
}

/// `None` when a new session can be started in `dir`.
pub fn no_start(dir: &str) -> Option<NoStart> {
    if !Path::new(dir).is_dir() {
        return Some(NoStart::FolderGone);
    }
    crate::git::is_inside_git_dir(dir).then_some(NoStart::Bare)
}

/// The folders in which a `claude` can open each other's sessions, as one path: the
/// main working tree of the repository `dir` is in, or `dir` itself outside one. A
/// repository that is not kept in its main working tree is named by its own folder.
pub fn scope(dir: &Path) -> PathBuf {
    let dir = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    let Some(root) = dir.ancestors().find(|d| d.join(".git").exists()) else { return dir };
    // Read from the files: were git asked, a failure would put two worktrees apart.
    let Some((_, common)) = crate::git::git_dirs(root) else { return root.to_path_buf() };
    let common = common.canonicalize().unwrap_or(common);
    match common.parent() {
        Some(main) if common.ends_with(".git") => main.to_path_buf(),
        _ => common,
    }
}

/// What runs on this machine now, for [`list_past`] and [`check_past`].
pub fn probe(sessions_dir: &Path, transcripts: &HashSet<PathBuf>) -> LiveProbe {
    #[cfg(target_os = "macos")]
    {
        // Who has a file open is not asked: the CLI closes it after every write.
        let _ = transcripts;
        let scan = crate::live_mac::scan_from(crate::live_mac::processes(), sessions_dir, scope);
        LiveProbe { scan, holders: HashSet::new() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = sessions_dir;
        let mut probe = LiveProbe::gather(Path::new("/proc"), transcripts, std::process::id());
        for p in probe.scan.procs.iter_mut().filter(|p| p.is_claude()) {
            p.cwd = p.cwd.take().map(|dir| scope(&dir));
        }
        probe
    }
}

/// Why the session of transcript `t`, started in `cwd`, cannot be opened.
fn refusal(t: &Transcript, cwd: &str, probe: &LiveProbe) -> Option<Refusal> {
    if !Path::new(cwd).is_dir() {
        return Some(Refusal::FolderGone);
    }
    // Asked after the programs were read: it may have been written since.
    let modified = || seconds(t.path.metadata().ok()?.modified().ok()?);
    let path = real(&t.path);
    Some(match probe.classify(&t.uuid, &path, &scope(Path::new(cwd)), modified).reason? {
        BlockReason::ThisSession => {
            let mut naming = probe.scan.procs.iter().filter(|p| p.session_ids().contains(&t.uuid.as_str())).peekable();
            if naming.peek().is_some() && naming.all(|p| p.pid == ELSEWHERE) {
                Refusal::Undecidable
            } else {
                Refusal::OpenElsewhere
            }
        }
        BlockReason::Undecidable => Refusal::Undecidable,
        BlockReason::WrittenSinceStart => Refusal::WrittenSinceStart,
    })
}

fn seconds(at: std::time::SystemTime) -> Option<u64> {
    Some(at.duration_since(UNIX_EPOCH).ok()?.as_secs())
}

fn real(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

/// Every session's transcript. A session copied to another folder has more than one.
fn transcripts(projects_root: &Path) -> io::Result<impl Iterator<Item = Transcript>> {
    let all = match scan_transcripts(projects_root, &ScanOpts { skip_tmp_slugs: true, modified_since: None }) {
        Ok(all) => all,
        // Absent until the CLI runs for the first time.
        Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e),
    };
    Ok(all.into_iter().filter(|t| is_uuid_shaped(&t.uuid)))
}

/// `None` when it cannot be read, or says nothing of what was asked.
fn readable<T>(t: &Transcript, read: io::Result<Option<T>>) -> Option<T> {
    read.unwrap_or_else(|e| {
        eprintln!("past: 기록을 읽지 못했습니다: {} ({e})", t.path.display());
        None
    })
}

/// The folder it was started in.
fn cwd_of(t: &Transcript) -> Option<String> {
    readable(t, probe_cwd(&t.path))
}

/// The sessions whose table is `repo` ([`crate::session_registry::RegisteredSession::repo`]),
/// last written first. For a folder inside a repository, the ones of that repository.
///
/// Left out are the sessions this app runs for itself and the ones the user deleted.
///
/// `probe` gets the transcripts to look for. The folders in its answer must have
/// gone through [`scope`].
pub fn list_past(
    projects_root: &Path,
    snapshot_base: &Path,
    repo: &str,
    probe: impl FnOnce(&HashSet<PathBuf>) -> LiveProbe,
) -> io::Result<Vec<PastSession>> {
    let mut newest: HashMap<String, Transcript> = HashMap::new();
    for t in transcripts(projects_root)? {
        if newest.get(&t.uuid).is_none_or(|other| other.mtime < t.mtime) {
            newest.insert(t.uuid.clone(), t);
        }
    }
    let all: Vec<(Transcript, String)> = newest
        .into_values()
        .filter_map(|t| cwd_of(&t).map(|cwd| (t, cwd)))
        .filter(|(_, cwd)| !is_scratch_dir(Path::new(cwd)))
        .collect();
    let places: Vec<(&Path, &str)> = all.iter().map(|(t, cwd)| (t.path.as_path(), cwd.as_str())).collect();
    let (tables, table) = tables_of(projects_root, &places, &real(Path::new(repo)));

    let mut found = Vec::new();
    for ((t, cwd), at) in all.into_iter().zip(tables) {
        if at != table && at != repo {
            continue;
        }
        let Some(head) = readable(&t, probe_head(&t.path, HEAD_RECORDS, HEAD_BYTES).map(Some)) else { continue };
        if head.is_extraction || crate::hidden::load(snapshot_base, &cwd).contains(&t.uuid) {
            continue;
        }
        let title = crate::snapshot::read_name(snapshot_base, &cwd, &t.uuid).or_else(|| head.title(TITLE_CHARS));
        found.push((t, cwd, title.unwrap_or_default()));
    }

    let probe = probe(&found.iter().map(|(t, ..)| real(&t.path)).collect());
    let mut sessions: Vec<PastSession> = found
        .into_iter()
        .map(|(t, cwd, title)| PastSession {
            blocked: refusal(&t, &cwd, &probe),
            modified: seconds(t.mtime).unwrap_or(0),
            uuid: t.uuid,
            title,
            cwd,
        })
        .collect();
    sessions.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.uuid.cmp(&b.uuid)));
    Ok(sessions)
}

/// May session `uuid`, started in `cwd`, be opened now? Asked again right before it
/// is: the list may be minutes old.
///
/// `open_in_app` is the project of the tab this app has it open in.
pub fn check_past(
    projects_root: &Path,
    uuid: &str,
    cwd: &str,
    open_in_app: Option<&str>,
    probe: impl FnOnce(&HashSet<PathBuf>) -> LiveProbe,
) -> OpenCheck {
    if let Some(project) = open_in_app {
        return OpenCheck::OpenInApp { project: project.to_string() };
    }
    let blocked = |reason| OpenCheck::Blocked { reason };
    let Ok(all) = transcripts(projects_root) else { return blocked(Refusal::Undecidable) };
    let from_here = |t: &Transcript| t.uuid == uuid && cwd_of(t).is_some_and(|from| same_dir(&from, cwd));
    // The last written one, as in the list.
    let Some(t) = all.filter(from_here).max_by_key(|t| t.mtime) else {
        return blocked(Refusal::NoTranscript);
    };
    let probe = probe(&HashSet::from([real(&t.path)]));
    refusal(&t, cwd, &probe).map_or(OpenCheck::Free, blocked)
}

/// The sessions that a program on this machine is known to have open, this app's own
/// included.
pub fn open_now(probe: &LiveProbe) -> HashSet<String> {
    let here = probe.scan.procs.iter().filter(|p| p.pid != ELSEWHERE);
    here.flat_map(|p| p.session_ids()).map(str::to_string).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live_mac::tests::{claude, STARTED};
    use crate::live_mac::{scan_at, scan_from, MacProc};
    use crate::session_registry::tests::{at_eight, git, repo, result, session_file, temp};

    const A: &str = "aaaaaaaa-1111-2222-3333-444444444444";
    const B: &str = "bbbbbbbb-1111-2222-3333-444444444444";
    const C: &str = "cccccccc-1111-2222-3333-444444444444";
    const D: &str = "dddddddd-1111-2222-3333-444444444444";
    const E: &str = "eeeeeeee-1111-2222-3333-444444444444";

    /// A session started in `cwd` that last edited `edited`, and last wrote at
    /// 08:`minute` UTC. The programs in these tests started at 08:45:11.
    fn session(base: &Path, id: &str, cwd: &Path, edited: Option<&Path>, minute: u64) {
        // Not the CLI's own name for it: on Linux that begins with `-tmp-`, which is
        // the app's scratch sessions.
        let slug = format!("-home{}", cwd.to_string_lossy().replace(['/', '.'], "-"));
        let dir = base.join("projects").join(slug);
        std::fs::create_dir_all(&dir).unwrap();
        let mut body = format!("{}\n", serde_json::json!({
            "type": "user", "sessionId": id, "cwd": cwd, "timestamp": "2026-12-28T08:30:00Z",
            "message": { "role": "user", "content": "시킨 일" },
        }));
        if let Some(file) = edited {
            let edit = serde_json::json!({
                "type": "assistant", "sessionId": id, "cwd": cwd, "timestamp": "2026-12-28T08:31:00Z",
                "message": { "role": "assistant", "content": [
                    { "type": "tool_use", "id": "t1", "name": "Edit", "input": { "file_path": file } }
                ] },
            });
            body.push_str(&format!("{edit}\n{}", result("t1", false)));
        }
        let path = dir.join(format!("{id}.jsonl"));
        std::fs::write(&path, body).unwrap();
        std::fs::File::options().write(true).open(path).unwrap().set_modified(at_eight(minute)).unwrap();
    }

    /// `running` are the running programs; `None` when they could not be read.
    fn probe<'a>(
        base: &'a Path,
        running: Option<&'a [MacProc]>,
    ) -> impl FnOnce(&HashSet<PathBuf>) -> LiveProbe + 'a {
        move |_| {
            let procs = running.map(<[MacProc]>::to_vec).ok_or_else(|| io::Error::other("no process list"));
            LiveProbe { scan: scan_from(procs, &base.join("sessions"), scope), holders: HashSet::new() }
        }
    }

    fn list(base: &Path, table: &Path, running: Option<&[MacProc]>) -> Vec<PastSession> {
        let (projects, app) = (base.join("projects"), base.join("app-data"));
        list_past(&projects, &app, table.to_str().unwrap(), probe(base, running)).unwrap()
    }

    fn check(base: &Path, id: &str, cwd: &Path, running: Option<&[MacProc]>) -> OpenCheck {
        check_past(&base.join("projects"), id, cwd.to_str().unwrap(), None, probe(base, running))
    }

    /// Why session `id` of `table` cannot be continued. The list and the check at the
    /// moment of opening must say the same.
    fn blocked(base: &Path, table: &Path, id: &str, running: Option<&[MacProc]>) -> Option<Refusal> {
        let row = list(base, table, running).into_iter().find(|s| s.uuid == id).expect("not in the list");
        let now = check(base, id, Path::new(&row.cwd), running);
        let same = row.blocked.map_or(OpenCheck::Free, |reason| OpenCheck::Blocked { reason });
        assert_eq!(now, same, "the check and the list differ on {id}");
        row.blocked
    }

    /// Mac에서 다른 곳에 열려 있는 세션은 이어서 열 수 없다
    #[test]
    fn a_session_open_elsewhere_cannot_be_continued() {
        let base = temp("past-live");
        let here = base.join("started-here");
        for id in [A, B] {
            session(&base, id, &here, None, 50);
        }
        // Started with A, then switched to B with `/resume`: only its file says B, and
        // its command line still says A.
        session_file(&base, 101, B, None);
        let running = [claude(101, &here, &["--resume", A])];

        assert_eq!(blocked(&base, &here, B, Some(&running)), Some(Refusal::OpenElsewhere), "by its file");
        assert_eq!(blocked(&base, &here, A, Some(&running)), Some(Refusal::OpenElsewhere), "by its command line");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Mac에서 열려 있는지 알 수 없는 세션은 이어서 열 수 없다
    #[test]
    fn a_session_that_may_be_open_cannot_be_continued() {
        let base = temp("past-unknown");
        let here = base.join("started-here");
        session(&base, A, &here, None, 50);

        // Somewhere, but where cannot be read.
        let lost = MacProc { cwd: None, ..claude(101, &here, &[]) };
        assert_eq!(blocked(&base, &here, A, Some(&[lost.clone()])), Some(Refusal::Undecidable), "its folder");
        // Another user's: only the file it runs can be read.
        let others = MacProc { argv: None, ..lost };
        assert_eq!(blocked(&base, &here, A, Some(&[others])), Some(Refusal::Undecidable), "another user's");
        // Its session file is caught half-written.
        std::fs::write(base.join("sessions/101.json"), r#"{"pid":101,"sessionId":"bbbb"#).unwrap();
        let here_too = [claude(101, &here, &[])];
        assert_eq!(blocked(&base, &here, A, Some(&here_too)), Some(Refusal::Undecidable), "its session file");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Mac에서 아무도 열고 있지 않은 세션은 이어서 열 수 있다
    #[test]
    fn a_session_nobody_has_open_can_be_continued() {
        let base = temp("past-free");
        let here = base.join("started-here");
        session(&base, A, &here, None, 50);
        assert_eq!(blocked(&base, &here, A, Some(&[])), None, "nothing runs");

        // Its own process was killed and left the file behind; another session is open in
        // the same folder; a claude without a session file runs in another folder; and
        // another user's program can be read only by the file it runs.
        session_file(&base, 100, A, None);
        session_file(&base, 101, B, None);
        let other = base.join("other");
        std::fs::create_dir_all(&other).unwrap();
        let system = MacProc {
            pid: 103,
            exe: Some("/usr/sbin/syslogd".into()),
            argv: None,
            cwd: None,
            started: Some(STARTED),
        };
        let running = [claude(101, &here, &[]), claude(102, &other, &[]), system];
        assert_eq!(blocked(&base, &here, A, Some(&running)), None, "nothing that runs has it");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 목록을 본 뒤에 다른 곳에서 열린 세션은 여는 순간에 막는다
    #[test]
    fn a_session_opened_elsewhere_after_the_list_is_refused_when_opening() {
        let base = temp("past-later");
        let here = base.join("started-here");
        session(&base, A, &here, None, 50);
        assert_eq!(list(&base, &here, Some(&[]))[0].blocked, None);

        session_file(&base, 101, A, None);
        let now = check(&base, A, &here, Some(&[claude(101, &here, &[])]));
        assert_eq!(now, OpenCheck::Blocked { reason: Refusal::OpenElsewhere });
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션 파일이 없는 Claude가 그 폴더에서 돌면 그 세션일 수 있는 지난 세션은 이어서 열 수 없다
    #[test]
    fn a_claude_without_a_session_file_blocks_the_sessions_of_its_folder() {
        let base = temp("past-no-file");
        let here = base.join("started-here");
        session(&base, A, &here, None, 50);
        let running = [claude(101, &here, &[])];
        assert_eq!(blocked(&base, &here, A, Some(&running)), Some(Refusal::Undecidable));

        // The file under its number was left by an earlier process.
        session_file(&base, 101, B, None);
        let later = [MacProc { started: Some(STARTED + 60), ..claude(101, &here, &[]) }];
        assert_eq!(blocked(&base, &here, A, Some(&later)), Some(Refusal::Undecidable), "an old file");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 지난 세션 목록에는 그 프로젝트의 세션만 나온다(worktree에서 시작한 것 포함)
    #[test]
    fn the_list_has_only_the_sessions_of_that_project() {
        let base = temp("past-project");
        let (here, mine, other) = (base.join("started-here"), base.join("mine"), base.join("other"));
        let worktree = base.join("elsewhere/feature");
        repo(&mine);
        repo(&other);
        git(&mine, &["worktree", "add", "-q", "-b", "feature", worktree.to_str().unwrap()]);
        session(&base, A, &mine, None, 10);
        session(&base, B, &worktree, None, 20);
        // Started outside, and last edited in the worktree.
        session(&base, C, &here, Some(&worktree.join("a.rs")), 30);
        // Started here, and last edited in the other repository.
        session(&base, D, &mine, Some(&other.join("a.rs")), 40);
        // In no repository at all.
        session(&base, E, &here, None, 50);

        let rows = |table: &Path| {
            let mut rows: Vec<_> =
                list(&base, table, Some(&[])).into_iter().map(|s| (s.uuid, PathBuf::from(s.cwd))).collect();
            rows.sort();
            rows
        };
        let row = |id: &str, cwd: &Path| (id.to_string(), cwd.to_path_buf());
        assert_eq!(rows(&mine), [row(A, &mine), row(B, &worktree), row(C, &here)]);
        assert_eq!(rows(&other), [row(D, &mine)]);
        assert_eq!(rows(&here), [row(E, &here)]);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션 파일이 없는 Claude가 돌면 그것이 시작되기 전에 끝난 세션도 이어서 열 수 없다
    #[test]
    fn a_claude_without_a_session_file_blocks_sessions_that_ended_before_it_started() {
        let base = temp("past-older");
        let here = base.join("started-here");
        session(&base, A, &here, None, 0);

        let running = [claude(101, &here, &["-c"])];
        assert_eq!(blocked(&base, &here, A, Some(&running)), Some(Refusal::Undecidable));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 같은 저장소의 다른 worktree에서 세션 파일이 없는 Claude가 돌아도 이어서 열 수 없다
    #[test]
    fn a_claude_without_a_session_file_blocks_the_other_worktrees_too() {
        let base = temp("past-worktrees");
        let main = base.join("main");
        let (one, two) = (base.join("elsewhere/one"), base.join("elsewhere/two"));
        repo(&main);
        for (tree, branch) in [(&one, "one"), (&two, "two")] {
            git(&main, &["worktree", "add", "-q", "-b", branch, tree.to_str().unwrap()]);
        }
        session(&base, A, &main, None, 50);
        session(&base, B, &one, None, 50);

        let in_two = [claude(101, &two, &[])];
        assert_eq!(blocked(&base, &main, A, Some(&in_two)), Some(Refusal::Undecidable), "started in the main tree");
        assert_eq!(blocked(&base, &main, B, Some(&in_two)), Some(Refusal::Undecidable), "started in a worktree");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 앱이 전에 열었던 세션도 여는 순간에 확인하고, 앱이 지금 열어 둔 세션이면 그 탭으로 간다
    /// (탭으로 가는 쪽은 `src/tavern/openPast.test.ts`)
    #[test]
    fn a_session_the_app_opened_before_is_checked_like_any_other() {
        let base = temp("past-app");
        let here = base.join("started-here");
        session(&base, A, &here, None, 50);
        // What the app keeps of every session it has opened.
        let kept = serde_json::from_value(serde_json::json!({
            "uuid": A, "name": "Claude 1", "date": "2026-12-28",
            "items": [], "turns": [], "answers": [], "dates": [],
        }))
        .unwrap();
        crate::snapshot::save(&base.join("app-data"), here.to_str().unwrap(), &kept).unwrap();
        assert_eq!(blocked(&base, &here, A, Some(&[])), None, "closed");

        let running = [claude(101, &here, &["--resume", A])];
        assert_eq!(blocked(&base, &here, A, Some(&running)), Some(Refusal::OpenElsewhere), "open in a terminal");

        // The program that has it open is this app's own.
        let project = here.to_str().unwrap();
        let now = check_past(&base.join("projects"), A, project, Some(project), probe(&base, Some(&running)));
        assert_eq!(now, OpenCheck::OpenInApp { project: project.to_string() });
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 도는 프로그램 목록을 읽지 못하면 모두 이어서 열 수 없다
    #[test]
    fn nothing_can_be_continued_when_the_running_programs_cannot_be_read() {
        let base = temp("past-blind");
        let here = base.join("started-here");
        for (id, minute) in [(A, 0), (B, 50)] {
            session(&base, id, &here, None, minute);
        }

        for id in [A, B] {
            assert_eq!(blocked(&base, &here, id, None), Some(Refusal::Undecidable), "{id}");
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 이어서 열기는 전사가 있고, 시작한 폴더가 그대로 있고, 그 폴더에서 열 때만 된다
    #[test]
    fn a_session_is_continued_only_from_the_folder_it_was_started_in() {
        let base = temp("past-where");
        let (here, other, gone) = (base.join("started-here"), base.join("other"), base.join("gone"));
        std::fs::create_dir_all(&other).unwrap();
        session(&base, A, &here, None, 50);
        session(&base, B, &gone, None, 50);
        let refused = |reason| OpenCheck::Blocked { reason };

        assert_eq!(check(&base, A, &here, Some(&[])), OpenCheck::Free);
        assert_eq!(check(&base, A, &other, Some(&[])), refused(Refusal::NoTranscript), "another folder");
        assert_eq!(check(&base, C, &here, Some(&[])), refused(Refusal::NoTranscript), "no transcript");
        assert_eq!(blocked(&base, &gone, B, Some(&[])), Some(Refusal::FolderGone), "the folder is gone");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 앱이 스스로 띄운 세션과 사용자가 지운 세션은 목록에 나오지 않고, 저장소 안의 폴더로 물어도 그 저장소의 목록이다
    #[test]
    fn the_list_leaves_out_what_is_not_the_users_to_continue() {
        let base = temp("past-left-out");
        let main = base.join("main");
        repo(&main);
        for id in [A, B, C, "agent-a1"] {
            session(&base, id, &main, None, 50);
        }
        crate::hidden::hide(&base.join("app-data"), main.to_str().unwrap(), B, None).unwrap();
        let slug = std::fs::read_dir(base.join("projects")).unwrap().next().unwrap().unwrap().path();
        let extraction = serde_json::json!({
            "type": "user", "cwd": main,
            "message": { "role": "user", "content": format!("{} 할 일", crate::knowledge::EXTRACTION_MARKER) },
        });
        std::fs::write(slug.join(format!("{C}.jsonl")), format!("{extraction}\n")).unwrap();

        let ids = |table: &Path| list(&base, table, Some(&[])).into_iter().map(|s| s.uuid).collect::<Vec<_>>();
        assert_eq!(ids(&main), [A]);
        std::fs::create_dir(main.join("src")).unwrap();
        assert_eq!(ids(&main.join("src")), [A], "asked for a folder in it");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// bare 저장소의 worktree끼리도 서로의 세션을 막고, 서브모듈은 바깥 저장소와 다른 곳이다
    #[test]
    fn worktrees_share_a_scope_wherever_their_repository_is_kept() {
        let base = temp("past-scope");
        let (main, bare) = (base.join("main"), base.join("kept.git"));
        repo(&main);
        git(&main, &["clone", "-q", "--bare", ".", bare.to_str().unwrap()]);
        let (one, two) = (base.join("one"), base.join("two"));
        for tree in [&one, &two] {
            let branch = tree.file_name().unwrap().to_str().unwrap();
            git(&bare, &["worktree", "add", "-q", "-b", branch, tree.to_str().unwrap()]);
        }
        assert_eq!(scope(&one), scope(&two.join("not/there/yet")));
        assert_eq!(scope(&one), bare, "not the folder that holds other repositories too");

        git(&main, &["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", bare.to_str().unwrap(), "sub"]);
        assert_eq!(scope(&main.join("sub/..")), main);
        assert_ne!(scope(&main.join("sub")), main);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 폴더가 없거나 코드가 없는 bare 저장소이면 새로 열 수 없다
    #[test]
    fn a_new_session_needs_a_folder_with_a_working_tree() {
        let base = temp("past-new");
        let (main, bare) = (base.join("main"), base.join("kept.git"));
        repo(&main);
        git(&main, &["clone", "-q", "--bare", ".", bare.to_str().unwrap()]);
        let why = |dir: &Path| no_start(dir.to_str().unwrap());
        assert_eq!(why(&main), None);
        assert_eq!(why(&base.join("started-here")), None, "in no repository");
        assert_eq!(why(&bare), Some(NoStart::Bare));
        assert_eq!(why(&base.join("gone")), Some(NoStart::FolderGone));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 다른 컴퓨터(컨테이너)의 것이라고 적힌 세션 파일은 그 세션만 알 수 없게 한다
    #[test]
    fn a_session_file_of_another_machine_blocks_only_its_session() {
        let base = temp("past-container");
        let here = base.join("started-here");
        for id in [A, B] {
            session(&base, id, &here, None, 50);
        }
        session_file(&base, 101, A, None);
        let path = base.join("sessions/101.json");
        std::fs::write(&path, std::fs::read_to_string(&path).unwrap().replace("darwin", "linux")).unwrap();

        assert_eq!(blocked(&base, &here, A, Some(&[])), Some(Refusal::Undecidable));
        assert_eq!(blocked(&base, &here, B, Some(&[])), None);
        // Its number is not the one of a process here.
        let running = [claude(101, &here, &[])];
        assert_eq!(blocked(&base, &here, B, Some(&running)), Some(Refusal::Undecidable));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션 파일을 읽지 못한 Claude는 명령줄에 적힌 세션이 있어도 다른 세션으로 옮겨 갔을 수 있다
    #[test]
    fn a_claude_that_may_have_switched_blocks_the_other_sessions_of_its_folder() {
        let base = temp("past-switched");
        let here = base.join("started-here");
        for id in [A, B] {
            session(&base, id, &here, None, 50);
        }
        std::fs::write(base.join("sessions/101.json"), r#"{"pid":101,"sessionId":"bbbb"#).unwrap();
        let running = [claude(101, &here, &["--resume", A])];
        assert_eq!(blocked(&base, &here, A, Some(&running)), Some(Refusal::OpenElsewhere));
        assert_eq!(blocked(&base, &here, B, Some(&running)), Some(Refusal::Undecidable));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 지워진 폴더에서 도는 Claude는 어느 저장소의 것인지 몰라 모두 막는다
    #[test]
    fn a_claude_in_a_removed_folder_blocks_every_session() {
        let base = temp("past-removed");
        let here = base.join("started-here");
        session(&base, A, &here, None, 50);
        let running = [claude(101, &base.join("removed-worktree"), &[])];
        assert_eq!(blocked(&base, &here, A, Some(&running)), Some(Refusal::Undecidable));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션 파일이 가리키는 프로그램은 이름이 무엇이든, 명령줄을 읽지 못해도 그 세션을 연 것이다
    #[test]
    fn a_program_that_has_a_session_file_has_that_session_open_whatever_its_name() {
        let base = temp("past-renamed");
        let here = base.join("started-here");
        for id in [A, B] {
            session(&base, id, &here, None, 50);
        }
        session_file(&base, 101, A, None);
        for (exe, argv) in [
            ("/usr/local/bin/node", Some(vec!["node", "cli.js"])),
            ("/opt/claude-2.1.358", Some(vec!["claude-2.1.358"])),
            ("/bin/zsh", Some(vec!["-zsh"])),
            ("/usr/local/bin/node", None),
        ] {
            let argv = argv.map(|a| a.into_iter().map(str::to_string).collect());
            let what = format!("{exe} {argv:?}");
            let p = MacProc { exe: Some(exe.into()), argv, ..claude(101, &here, &[]) };
            assert_eq!(blocked(&base, &here, A, Some(&[p.clone()])), Some(Refusal::OpenElsewhere), "{what}");
            assert_eq!(blocked(&base, &here, B, Some(&[p.clone()])), None, "{what}: the others stay free");
            // The number was taken over by another program.
            let later = MacProc { started: Some(STARTED + 60), ..p };
            assert_eq!(blocked(&base, &here, A, Some(&[later])), None, "{what}: another start");
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 시작 시각이 어느 쪽에도 없으면 그 세션 파일은 그 프로그램의 것인지 알 수 없다
    #[test]
    fn a_session_file_and_a_program_without_a_start_are_not_the_same() {
        let base = temp("past-no-start");
        let here = base.join("started-here");
        for id in [A, B] {
            session(&base, id, &here, None, 50);
        }
        session_file(&base, 101, A, None);
        let path = base.join("sessions/101.json");
        std::fs::write(&path, std::fs::read_to_string(&path).unwrap().replace("procStart", "other")).unwrap();
        let running = [MacProc { started: None, ..claude(101, &here, &[]) }];
        assert_eq!(blocked(&base, &here, B, Some(&running)), Some(Refusal::Undecidable));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션을 말하지 않고 잇는 Claude는, 세션 파일의 id에 전사가 생길 때까지 그 폴더의 어느 세션이든 열 수 있다.
    /// `-c`는 켜진 뒤 몇 분만 그렇게 본다
    #[test]
    fn a_claude_that_is_still_reading_the_session_it_continues_blocks_its_folder() {
        let base = temp("past-continuing");
        let (here, other) = (base.join("started-here"), base.join("other"));
        std::fs::create_dir_all(&other).unwrap();
        for (id, cwd) in [(A, &here), (B, &here), (D, &other)] {
            session(&base, id, cwd, None, 50);
        }
        let why = |id: &str, cwd: &Path, args: &[&str], after: u64| {
            let procs = Ok(vec![claude(101, &here, args)]);
            let scan = scan_at(STARTED + after, procs, &base.join("sessions"), scope);
            let probe = |_: &HashSet<PathBuf>| LiveProbe { scan, holders: HashSet::new() };
            match check_past(&base.join("projects"), id, cwd.to_str().unwrap(), None, probe) {
                OpenCheck::Blocked { reason } => Some(reason),
                _ => None,
            }
        };
        const HOUR: u64 = 60 * 60;

        // C is the new id it starts with.
        session_file(&base, 101, C, None);
        for args in [&["-c"][..], &["--resume"], &["-pr"], &["--resume", "word"]] {
            assert_eq!(why(A, &here, args, 1), Some(Refusal::Undecidable), "{args:?}");
            assert_eq!(why(D, &other, args, 1), None, "{args:?}: another folder");
        }
        assert_eq!(why(A, &here, &["-c"], HOUR), None, "cleared since");
        assert_eq!(why(A, &here, &["--resume"], HOUR), Some(Refusal::Undecidable), "the user is still picking");
        // These say which one, or start a new one.
        assert_eq!(why(A, &here, &[], 1), None, "a new session");
        assert_eq!(why(A, &here, &["--resume", B], 1), None, "names another");

        // It has read B: only B is open.
        session_file(&base, 101, B, None);
        for args in ["-c", "--resume"] {
            assert_eq!(why(B, &here, &[args], 1), Some(Refusal::OpenElsewhere), "{args}");
            assert_eq!(why(A, &here, &[args], 1), None, "{args}: the others are free again");
        }

        // Whether it has a transcript cannot be found out.
        let (projects, sessions) = (base.join("elsewhere/projects"), base.join("elsewhere/sessions"));
        std::fs::create_dir_all(projects.parent().unwrap()).unwrap();
        std::fs::write(&projects, "").unwrap();
        std::fs::rename(base.join("sessions"), &sessions).unwrap();
        let scan = scan_at(STARTED, Ok(vec![claude(101, &here, &["-c"])]), &sessions, scope);
        assert!(scan.procs.iter().any(|p| !p.names_a_session()));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 본체의 `.git`이 링크여도 worktree와 서로의 세션을 막는다
    #[test]
    fn worktrees_share_a_scope_when_the_git_folder_is_linked() {
        let base = temp("past-linked");
        let (main, kept, tree) = (base.join("main"), base.join("store.git"), base.join("tree"));
        repo(&main);
        std::fs::rename(main.join(".git"), &kept).unwrap();
        std::os::unix::fs::symlink(&kept, main.join(".git")).unwrap();
        git(&main, &["worktree", "add", "-q", "-b", "feature", tree.to_str().unwrap()]);
        assert_eq!(scope(&main), scope(&tree));

        session(&base, A, &tree, None, 50);
        let now = check(&base, A, &tree, Some(&[claude(101, &main, &[])]));
        assert_eq!(now, OpenCheck::Blocked { reason: Refusal::Undecidable });
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 같은 세션의 전사가 둘이면 확인도 목록처럼 마지막에 쓴 것을 본다
    #[test]
    fn the_check_goes_by_the_last_written_of_two_transcripts() {
        let base = temp("past-two");
        let here = base.join("started-here");
        session(&base, A, &here, None, 50);
        let projects = base.join("projects");
        let newest = std::fs::read_dir(&projects).unwrap().next().unwrap().unwrap().path().join(format!("{A}.jsonl"));
        // The folder is read in no given order: with several older ones, one comes first.
        for n in 0..8 {
            let copy = projects.join(format!("-home-{n}"));
            std::fs::create_dir(&copy).unwrap();
            let old = copy.join(format!("{A}.jsonl"));
            std::fs::copy(&newest, &old).unwrap();
            std::fs::File::options().write(true).open(old).unwrap().set_modified(at_eight(n)).unwrap();
        }
        let mut asked = HashSet::new();
        let probe = |paths: &HashSet<PathBuf>| {
            asked = paths.clone();
            probe(&base, Some(&[]))(paths)
        };
        assert_eq!(check_past(&projects, A, here.to_str().unwrap(), None, probe), OpenCheck::Free);
        assert_eq!(asked, HashSet::from([newest]));
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 세션 파일의 폴더를 읽지 못하거나, 아무것도 읽을 수 없는 프로그램이 있으면 모두 막는다
    #[test]
    fn what_cannot_be_read_blocks_every_session() {
        let base = temp("past-unreadable");
        let here = base.join("started-here");
        session(&base, A, &here, None, 0);
        let nothing = MacProc { pid: 103, exe: None, argv: None, cwd: None, started: None };
        assert_eq!(blocked(&base, &here, A, Some(&[nothing])), Some(Refusal::Undecidable), "a program");

        std::fs::remove_dir(base.join("sessions")).unwrap();
        assert_eq!(blocked(&base, &here, A, Some(&[])), None, "no folder yet");
        std::fs::write(base.join("sessions"), "").unwrap();
        assert_eq!(blocked(&base, &here, A, Some(&[])), Some(Refusal::Undecidable), "the folder");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 확실히 열려 있는 세션은 이 컴퓨터의 프로그램이 명령줄이나 세션 파일로 말한 것이다
    #[test]
    fn the_sessions_open_now_are_the_ones_a_program_here_names() {
        let base = temp("past-open-now");
        let here = base.join("started-here");
        session_file(&base, 101, B, None);
        session_file(&base, 102, C, None);
        let path = base.join("sessions/102.json");
        std::fs::write(&path, std::fs::read_to_string(&path).unwrap().replace("darwin", "linux")).unwrap();
        let running = [claude(101, &here, &["--resume", A]), claude(103, &here, &[])];
        let open = open_now(&probe(&base, Some(&running))(&HashSet::new()));
        assert_eq!(open, HashSet::from([A.to_string(), B.to_string()]));
        let _ = std::fs::remove_dir_all(&base);
    }
}
