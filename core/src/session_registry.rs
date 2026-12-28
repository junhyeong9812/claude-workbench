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
    /// What the user last typed into it (the transcript's last `lastPrompt`) — the
    /// one-line summary of the work. `None` when there is none.
    pub last_prompt: Option<String>,
    /// The directory the session was started in.
    pub cwd: String,
    /// The main working tree of the repository the session last edited a file in —
    /// the table it sits at. `cwd` when it has edited nothing.
    pub repo: String,
    /// Connected through Remote Control (`bridgeSessionId` present).
    pub remote: bool,
}

/// Is `pid` still the process that started at `proc_start` (the session file's
/// `procStart`, UTC)? A pid is reused after its process ends, so a running pid
/// alone does not mean the session is. Reads the process table; sends no signal.
pub fn is_session_process(_pid: u32, _proc_start: Option<&str>) -> bool {
    todo!("session process check")
}

/// The sessions in `sessions_dir` whose process is still running.
///
/// `is_alive` gets the file's `pid` and `procStart` — [`is_session_process`] in
/// production; it is a parameter so tests need no real process.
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
