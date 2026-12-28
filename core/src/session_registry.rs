//! **Session registry** — every Claude session running on this machine, read from
//! the CLI's own `~/.claude/sessions/<pid>.json` files. Read-only.

use std::path::Path;

use serde::Serialize;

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
    /// The directory the session was started in.
    pub cwd: String,
    /// The main working tree of the repository the session last edited a file in —
    /// the table it sits at. `cwd` when it has edited nothing.
    pub repo: String,
    /// Connected through Remote Control (`bridgeSessionId` present).
    pub remote: bool,
}

/// The sessions in `sessions_dir` whose process is still running.
///
/// `is_alive` gets the file's `pid` and `procStart`; it is a parameter so tests
/// need no real process.
pub fn list_sessions(
    _sessions_dir: &Path,
    _projects_root: &Path,
    _is_alive: impl Fn(u32, Option<&str>) -> bool,
) -> Vec<RegisteredSession> {
    todo!("session registry")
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
}
