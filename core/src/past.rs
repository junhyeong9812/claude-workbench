//! **Past sessions** — the Claude sessions of one project that can be continued, and
//! the check that nothing else has the session open at the moment of opening it.

use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::live::LiveProbe;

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

/// The folders in which a `claude` can open each other's sessions, as one path: the
/// main working tree of the repository `dir` is in, or `dir` itself outside one.
pub fn scope(dir: &Path) -> PathBuf {
    todo!()
}

/// The sessions whose table is `repo` ([`crate::session_registry::RegisteredSession::repo`]).
///
/// `probe` gets the transcripts to look for. The folders in its answer must have
/// gone through [`scope`].
pub fn list_past(
    projects_root: &Path,
    snapshot_base: &Path,
    repo: &str,
    probe: impl FnOnce(&HashSet<PathBuf>) -> LiveProbe,
) -> io::Result<Vec<PastSession>> {
    todo!()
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
    todo!()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live_mac::tests::{claude, STARTED};
    use crate::live_mac::{scan_from, MacProc};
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
}
