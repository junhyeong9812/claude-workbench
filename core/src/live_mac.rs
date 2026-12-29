//! What [`crate::live`] needs to know about the running programs, on a Mac, where
//! there is no `/proc` to read it from.

use std::io;
use std::path::{Path, PathBuf};

use crate::live::ProcScan;

/// One running program. `None` is what could not be read, not what is absent.
#[derive(Debug, Clone)]
pub struct MacProc {
    pub pid: u32,
    /// The file it runs.
    pub exe: Option<PathBuf>,
    /// `None` for another user's program.
    pub argv: Option<Vec<String>>,
    pub cwd: Option<PathBuf>,
    /// When it started, in unix seconds.
    pub started: Option<u64>,
}

/// Every running program. An error when the list could not be read whole.
#[cfg(target_os = "macos")]
pub fn processes() -> io::Result<Vec<MacProc>> {
    todo!()
}

/// The input of [`crate::live::LiveProbe::classify`], from the running programs and
/// the CLI's own `<pid>.json` files in `sessions_dir`.
///
/// Every `cwd` in the result went through `scope`, so the `cwd` given to `classify`
/// must have gone through it too.
pub fn scan_from(
    procs: io::Result<Vec<MacProc>>,
    sessions_dir: &Path,
    scope: impl Fn(&Path) -> PathBuf,
) -> ProcScan {
    todo!()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::live::{LiveProbe, Liveness};
    use crate::session_registry::tests::temp;
    use std::collections::HashSet;

    /// The start time that `session_registry`'s test session files carry
    /// (`Mon Dec 28 08:45:11 2026` UTC).
    pub(crate) const STARTED: u64 = 1_798_447_511;

    /// A `claude` started in `cwd`, as an installed CLI looks.
    pub(crate) fn claude(pid: u32, cwd: &Path, args: &[&str]) -> MacProc {
        MacProc {
            pid,
            exe: Some("/Users/u/.local/share/claude/versions/bundles/2.1.358/claude.app/Contents/MacOS/claude".into()),
            argv: Some(std::iter::once(&"claude").chain(args).map(|a| a.to_string()).collect()),
            cwd: Some(cwd.to_path_buf()),
            started: Some(STARTED),
        }
    }

    /// Claude가 부른 검색 도구는 세션으로 치지 않고, 이름이 다른 Claude는 놓치지 않는다
    #[test]
    fn a_search_tool_run_by_claude_is_not_a_session_and_a_claude_by_another_name_is() {
        let base = temp("names");
        let here = base.join("started-here");
        let with = |change: &dyn Fn(&mut MacProc)| {
            let mut p = claude(101, &here, &[]);
            change(&mut p);
            let scan = scan_from(Ok(vec![p]), &base.join("sessions"), Path::to_path_buf);
            LiveProbe { scan, holders: HashSet::new() }
                .classify("aaaaaaaa-1111-2222-3333-444444444444", Path::new("a.jsonl"), &here, || Some(STARTED + 60))
                .live
        };

        // The CLI's own file runs as the search tools it brings along.
        for tool in ["ugrep", "bfs", "rg"] {
            let live = with(&|p| p.argv = Some(vec![tool.into(), "-r".into(), "claude".into(), ".".into()]));
            assert_eq!(live, Liveness::Free, "{tool}");
        }
        // Started by the path of its version.
        let versioned = "/Users/u/.local/share/claude/versions/2.1.358";
        assert_eq!(with(&|p| p.argv = Some(vec![versioned.into()])), Liveness::Unknown, "by its version");
        // An update removed the file it runs.
        assert_eq!(with(&|p| p.exe = None), Liveness::Unknown, "its file is gone");
        // Installed with npm: node runs it.
        assert_eq!(with(&|p| p.exe = Some("/usr/local/bin/node".into())), Liveness::Unknown, "run by node");
        let _ = std::fs::remove_dir_all(&base);
    }
}
