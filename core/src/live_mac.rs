//! What [`crate::live`] needs to know about the running programs, on a Mac, where
//! there is no `/proc` to read it from.

use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::jsonl::find_session_jsonl;
use crate::live::{is_uuid_shaped, ProcInfo, ProcScan};
use crate::session_registry::{proc_start_ms, SessionFile};

/// The `pid` in a scan of what a session file says is running on another machine (a
/// container that shares the folder). Whether it still is cannot be seen from here.
pub const ELSEWHERE: u32 = 0;

/// The search tools that the CLI's own file runs as, by their `argv[0]`.
const TOOLS: [&str; 3] = ["ugrep", "bfs", "rg"];

/// How long after its start a `claude -c` may still be reading the session it continues,
/// in seconds. Without an end, one that was cleared since would count as that until the
/// user types into it.
const READING: u64 = 5 * 60;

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
    let mut args = vec![0u8; mac::args_max()?];
    let mut procs = Vec::new();
    for pid in mac::pids()? {
        let exe = mac::exe(pid);
        let argv = mac::argv(pid, &mut args);
        let cwd = mac::cwd(pid);
        // Asked last: whatever could not be read of a program that has ended by now
        // is not a program we know nothing about.
        let started = match mac::started(pid) {
            Ok(at) => Some(at),
            Err(e) if e.raw_os_error() == Some(libc::ESRCH) => continue,
            Err(_) => None,
        };
        procs.push(MacProc { pid: pid as u32, exe, argv, cwd, started });
    }
    Ok(procs)
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{c_int, c_void, OsStr};
    use std::io;
    use std::mem::{size_of, zeroed};
    use std::os::unix::ffi::OsStrExt;
    use std::path::PathBuf;
    use std::ptr::null_mut;

    /// Every process id except the kernel's own.
    pub fn pids() -> io::Result<Vec<c_int>> {
        // The kernel fills what fits and does not say that there was more, so only a
        // list that leaves room is whole.
        for _ in 0..5 {
            let running = unsafe { libc::proc_listallpids(null_mut(), 0) };
            if running <= 0 {
                return Err(io::Error::last_os_error());
            }
            let mut pids = vec![0 as c_int; running as usize + 256];
            let bytes = (pids.len() * size_of::<c_int>()) as c_int;
            let n = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), bytes) };
            if n <= 0 {
                return Err(io::Error::last_os_error());
            }
            if (n as usize) < pids.len() {
                pids.truncate(n as usize);
                pids.retain(|&pid| pid > 0);
                return Ok(pids);
            }
        }
        Err(io::Error::other("the process list keeps growing"))
    }

    fn sysctl(name: &mut [c_int], out: *mut c_void, mut len: usize) -> io::Result<usize> {
        let done = unsafe { libc::sysctl(name.as_mut_ptr(), name.len() as u32, out, &mut len, null_mut(), 0) };
        if done == 0 { Ok(len) } else { Err(io::Error::last_os_error()) }
    }

    /// The most bytes that a program's arguments take.
    pub fn args_max() -> io::Result<usize> {
        let mut max: c_int = 0;
        sysctl(&mut [libc::CTL_KERN, libc::KERN_ARGMAX], (&raw mut max).cast(), size_of::<c_int>())?;
        Ok(max as usize)
    }

    pub fn argv(pid: c_int, buf: &mut [u8]) -> Option<Vec<String>> {
        let len = sysctl(&mut [libc::CTL_KERN, libc::KERN_PROCARGS2, pid], buf.as_mut_ptr().cast(), buf.len()).ok()?;
        // The number of arguments, the file, zeros up to a word's end, the arguments,
        // and then the environment.
        let (count, rest) = buf[..len].split_first_chunk()?;
        let count = usize::try_from(c_int::from_ne_bytes(*count)).ok()?;
        let rest = &rest[rest.iter().position(|&b| b == 0)?..];
        let args = &rest[rest.iter().position(|&b| b != 0)?..];
        Some(args.split(|&b| b == 0).take(count).map(|a| String::from_utf8_lossy(a).into_owned()).collect())
    }

    pub fn exe(pid: c_int) -> Option<PathBuf> {
        let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        let len = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
        (len > 0).then(|| PathBuf::from(OsStr::from_bytes(&path[..len as usize])))
    }

    /// `T` must be the struct that `flavor` fills.
    unsafe fn info<T>(pid: c_int, flavor: c_int) -> io::Result<T> {
        let mut info: T = zeroed();
        let size = size_of::<T>() as c_int;
        if libc::proc_pidinfo(pid, flavor, 0, (&raw mut info).cast(), size) == size {
            Ok(info)
        } else {
            Err(io::Error::last_os_error())
        }
    }

    pub fn cwd(pid: c_int) -> Option<PathBuf> {
        let info: libc::proc_vnodepathinfo = unsafe { info(pid, libc::PROC_PIDVNODEPATHINFO) }.ok()?;
        let path: Vec<u8> =
            info.pvi_cdir.vip_path.as_flattened().iter().map(|&c| c as u8).take_while(|&b| b != 0).collect();
        (!path.is_empty()).then(|| PathBuf::from(OsStr::from_bytes(&path)))
    }

    /// In unix seconds. `ESRCH` when the program has ended, also while its parent has
    /// not noticed; another error for another user's program.
    pub fn started(pid: c_int) -> io::Result<u64> {
        let info: libc::proc_bsdinfo = unsafe { info(pid, libc::PROC_PIDTBSDINFO) }?;
        Ok(info.pbi_start_tvsec)
    }
}

/// The input of [`crate::live::LiveProbe::classify`], from the running programs and
/// the CLI's own `<pid>.json` files in `sessions_dir`. The transcripts are in the
/// folder `projects` next to it.
///
/// Every `cwd` in the result went through `scope`, so the `cwd` given to `classify`
/// must have gone through it too. No `claude` in it has a start time: one that has
/// not said which session it is on may still open one that ended before it started,
/// so it blocks every session of its scope.
pub fn scan_from(
    procs: io::Result<Vec<MacProc>>,
    sessions_dir: &Path,
    scope: impl Fn(&Path) -> PathBuf,
) -> ProcScan {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    scan_at(now, procs, sessions_dir, scope)
}

/// [`scan_from`] at `now`, in unix seconds.
pub(crate) fn scan_at(
    now: u64,
    procs: io::Result<Vec<MacProc>>,
    sessions_dir: &Path,
    scope: impl Fn(&Path) -> PathBuf,
) -> ProcScan {
    // The files are read after the programs: a program that has ended by now blocks
    // too much, one that was not seen would block nothing.
    let (Ok(procs), Ok(files)) = (procs, session_files(sessions_dir)) else {
        return ProcScan::default();
    };
    let mut scan = ProcScan { procs: Vec::new(), ok: true };
    let mut add = |pid, cwd, argv: Option<Vec<String>>| {
        let opaque = argv.is_none();
        scan.procs.push(ProcInfo { pid, cwd, argv: argv.unwrap_or_default(), opaque, started: None });
    };
    for file in files.iter().filter(|f| !is_here(f)) {
        add(ELSEWHERE, None, Some(vec!["--session-id".into(), file.session_id.clone()]));
    }
    let projects = sessions_dir.with_file_name("projects");
    for p in procs {
        // What the CLI wrote a file for is a `claude`, whatever name it goes by.
        let file = files.iter().find(|f| {
            let start = || f.proc_start.as_deref().and_then(proc_start_ms);
            is_here(f) && f.pid == p.pid && p.started.is_some() && start().map(|ms| ms as u64 / 1000) == p.started
        });
        let claude = file.is_some() || is_claude(&p);
        // What a command line that cannot be read says is not known either.
        let continues = p.argv.as_ref().map_or(Some(Continues::Picked), |argv| continues(argv));
        let mut argv = match p.argv {
            Some(argv) => argv,
            None if file.is_some() => Vec::new(),
            None => {
                // Another user's program: the file it runs tells that it is no `claude`.
                if claude || p.exe.is_none() {
                    add(p.pid, None, None);
                }
                continue;
            }
        };
        if !claude {
            add(p.pid, p.cwd, Some(argv));
            continue;
        }
        // `ProcInfo::is_claude` goes by this name alone.
        argv.splice(..argv.len().min(1), ["claude".to_string()]);
        // A folder that is gone does not say any more which repository it was in.
        let cwd = p.cwd.filter(|dir| dir.is_dir()).map(|dir| scope(&dir));
        let said = file.map(|f| f.session_id.as_str()).filter(|id| is_uuid_shaped(id));
        // Until it has read the session it continues, its file has a new id, under which
        // nothing is written.
        let may_be_reading = match continues {
            None => false,
            Some(Continues::Last) => p.started.is_none_or(|at| now.saturating_sub(at) < READING),
            Some(Continues::Picked) => true,
        };
        let settled =
            said.is_some_and(|id| !may_be_reading || matches!(find_session_jsonl(&projects, id), Ok(Some(_))));
        if !settled {
            // It may be on another one than its command line and its file say.
            add(p.pid, cwd.clone(), Some(vec!["claude".into()]));
        }
        // The command line keeps the session it was started with, also after a switch.
        argv.extend(said.into_iter().flat_map(|id| ["--session-id".to_string(), id.to_string()]));
        add(p.pid, cwd, Some(argv));
    }
    scan
}

/// The CLI's file runs under other names too: by the path of its version, or as one of
/// the search tools, which open no session. Installed with npm, `node` is the file and
/// `claude` the name.
fn is_claude(p: &MacProc) -> bool {
    let name = p.argv.as_ref().and_then(|a| a.first()).map(Path::new);
    let is = |f: &Path, n: &str| f.file_name().is_some_and(|f| f == n);
    if name.is_some_and(|name| TOOLS.iter().any(|t| is(name, t))) {
        return false;
    }
    [name, p.exe.as_deref()]
        .into_iter()
        .flatten()
        .any(|f| is(f, "claude") || f.parent().is_some_and(|d| d.ends_with("claude/versions")))
}

/// How a command line continues a session without saying its id.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Continues {
    /// The folder's last one (`-c`).
    Last,
    /// The one the user picks, or that a name, a file or a pull request stands for
    /// (`--resume`, `--from-pr`).
    Picked,
}

fn continues(argv: &[String]) -> Option<Continues> {
    let mut found = None;
    let mut args = argv.iter().skip(1).map(String::as_str).take_while(|a| *a != "--").peekable();
    while let Some(arg) = args.next() {
        let value = if let Some(long) = arg.strip_prefix("--") {
            if long == "continue" {
                found = Some(Continues::Last);
            }
            if long == "from-pr" || long.starts_with("from-pr=") {
                return Some(Continues::Picked);
            }
            long.strip_prefix("resume").filter(|v| v.is_empty() || v.starts_with('='))
        } else if let Some(short) = arg.strip_prefix('-') {
            // Short ones can be joined: `-pc` is `-p -c`, and `-r<id>` is `-r <id>`. What
            // follows any other one may be its value.
            let rest = short.trim_start_matches(['p', 'c']);
            if short[..short.len() - rest.len()].contains('c') {
                found = Some(Continues::Last);
            }
            rest.strip_prefix('r')
        } else {
            None
        };
        let Some(value) = value.map(|v| v.trim_start_matches('=')) else { continue };
        let id = if value.is_empty() { args.peek().copied().unwrap_or_default() } else { value };
        if !is_uuid_shaped(id) {
            return Some(Continues::Picked);
        }
    }
    found
}

/// Is the file's `pid` one of this machine's? An older CLI does not say.
fn is_here(file: &SessionFile) -> bool {
    file.pid_domain.as_deref().is_none_or(|d| d == "darwin")
}

/// The session files that can be read. One caught half-written is left out, and its
/// `claude` is then one that has not said which session it is on.
fn session_files(sessions_dir: &Path) -> io::Result<Vec<SessionFile>> {
    let entries = match std::fs::read_dir(sessions_dir) {
        Ok(entries) => entries,
        // Absent until the CLI runs for the first time.
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut files = Vec::new();
    for entry in entries {
        let path = entry?.path();
        // The folder also holds each session's `.key`, which is never opened.
        if path.extension().is_some_and(|x| x == "json") {
            files.extend(std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice::<SessionFile>(&bytes).ok()));
        }
    }
    Ok(files)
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

    /// 이름이 claude가 아니어도 `claude/versions`의 파일이면 Claude다
    #[test]
    fn a_program_run_from_the_folder_of_the_versions_is_a_claude() {
        let versioned = MacProc {
            exe: Some("/Users/u/.local/share/claude/versions/2.1.358".into()),
            argv: Some(vec!["2.1.358".into()]),
            ..claude(101, Path::new("/"), &[])
        };
        assert!(is_claude(&versioned));
        assert!(!is_claude(&MacProc { exe: Some("/opt/node/versions/2.1.358".into()), ..versioned }));
    }

    /// 어느 세션을 이을지 말하지 않는 명령줄을, 붙여 쓴 짧은 옵션과 id가 있는 것과 가려낸다
    #[test]
    fn a_command_line_that_continues_a_session_without_its_id() {
        const ID: &str = "aaaaaaaa-1111-2222-3333-444444444444";
        let how = |args: &str| {
            let argv: Vec<String> = format!("claude {args}").split(' ').map(|a| a.replace("ID", ID)).collect();
            continues(&argv)
        };
        for args in ["-c", "--continue", "-pc", "-cp", "--model opus -c", "-c --fork-session"] {
            assert_eq!(how(args), Some(Continues::Last), "{args}");
        }
        for args in [
            "-r", "--resume", "-pr", "-cr", "-r -c", "-c -r", "--resume --model opus", "-r word", "--resume=word",
            "-rword", "--resume /a/ID.jsonl", "--from-pr", "--from-pr 12", "--from-pr=12", "-c --from-pr",
        ] {
            assert_eq!(how(args), Some(Continues::Picked), "{args}");
        }
        for args in [
            "", "-p", "--resume ID", "--resume=ID", "-r ID", "-rID", "-r=ID", "-pr ID", "--session-id ID", "-dc",
            "--model opus", "-p -- -c", "word", "--resume-later",
            "--from-pr-later", "--from", "from-pr",
        ] {
            assert_eq!(how(args), None, "{args}");
        }
    }

    /// 도는 프로그램에서 실행 파일, 명령줄, 폴더, 시작 시각을 읽고, 끝난 프로그램은 넣지 않는다
    #[cfg(target_os = "macos")]
    #[test]
    fn the_running_programs_are_read_with_what_they_run_and_where() {
        let base = temp("processes");
        let sleep = |secs: &str| {
            std::process::Command::new("/bin/sleep").arg(secs).current_dir(&base).spawn().unwrap()
        };
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        // Ended, but not waited for: its number is still in the list.
        let (mut running, mut ended) = (sleep("30"), sleep("0"));
        std::thread::sleep(std::time::Duration::from_millis(300));
        let all = processes().unwrap();
        let _ = running.kill();
        let _ = (running.wait(), ended.wait());

        let p = all.iter().find(|p| p.pid == running.id()).expect("a running program is missing");
        assert_eq!(p.exe.as_deref(), Some(Path::new("/bin/sleep")));
        assert_eq!(p.argv.as_deref(), Some(&["/bin/sleep".to_string(), "30".to_string()][..]));
        assert_eq!(p.cwd.as_deref(), Some(base.as_path()));
        assert!(p.started.is_some_and(|at| at.abs_diff(now) <= 2), "{:?}", p.started);
        assert!(!all.iter().any(|p| p.pid == ended.id()), "an ended program is in the list");
        assert!(all.iter().any(|p| p.pid == 1 && p.exe.is_some() && p.argv.is_none()), "another user's");
        let _ = std::fs::remove_dir_all(&base);
    }
}
