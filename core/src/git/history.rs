use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::{resolve_commit, run_git, run_git_bytes};

/// One commit for the history graph.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Commit {
    pub hash: String,
    pub short: String,
    /// Parent full hashes (>1 = merge).
    pub parents: Vec<String>,
    pub author: String,
    pub date: String,
    /// Ref decoration (`HEAD -> main, origin/main, tag: v1`), as git prints it.
    pub refs: String,
    pub subject: String,
}

/// Parse `git log` records (one per `\x1e`, fields per `\x1f`). Pure — tested.
fn parse_log(out: &str) -> Vec<Commit> {
    let mut commits = Vec::new();
    for rec in out.split('\u{1e}') {
        let rec = rec.trim_matches('\n');
        if rec.is_empty() {
            continue;
        }
        let f: Vec<&str> = rec.split('\u{1f}').collect();
        if f.len() < 7 {
            continue;
        }
        commits.push(Commit {
            hash: f[0].to_string(),
            short: f[1].to_string(),
            parents: f[2].split_whitespace().map(|s| s.to_string()).collect(),
            author: f[3].to_string(),
            date: f[4].to_string(),
            refs: f[5].to_string(),
            subject: f[6].to_string(),
        });
    }
    commits
}

/// Recent commits across all refs for the history graph. `order`: "topo"
/// (topological — keeps branches contiguous), "author" (author-date), else
/// "date" (commit-date, default).
pub fn log(cwd: &str, limit: u32, order: &str, gitref: Option<&str>) -> Result<Vec<Commit>, String> {
    let order_flag = match order {
        "topo" => "--topo-order",
        "author" => "--author-date-order",
        _ => "--date-order",
    };
    let fmt = "--pretty=format:%H%x1f%h%x1f%P%x1f%an%x1f%ad%x1f%D%x1f%s%x1e";
    let limit_arg = format!("-{limit}");
    // A specific branch (e.g. "main") scopes the log to that ref; otherwise `--all`
    // shows every branch. Reject a ref that would parse as a git option (leading `-`).
    let ref_arg = match gitref {
        Some(r) if !r.is_empty() && !r.starts_with('-') => r,
        _ => "--all",
    };
    let out = run_git(
        cwd,
        &[
            "log",
            &limit_arg,
            // Keep auto-created reset backups out of the graph (they'd pile up as
            // decorations/nodes under `--all`). Harmless when ref_arg is a branch.
            "--exclude=refs/backup/*",
            ref_arg,
            order_flag,
            "--date=format:%Y-%m-%d %H:%M",
            fmt,
        ],
    )?;
    Ok(parse_log(&out))
}

/// The HEAD commit's full message (`%B`) — prefills the reword editor.
pub fn head_message(cwd: &str) -> Result<String, String> {
    run_git(cwd, &["log", "-1", "--format=%B", "HEAD"])
}

/// A specific commit's full message (`%B`) — prefills the past-commit reword editor.
/// `hash` is resolved to a single commit (rejects ranges / leading-dash).
pub fn commit_message(cwd: &str, hash: &str) -> Result<String, String> {
    let c = resolve_commit(cwd, hash)?;
    run_git(cwd, &["log", "-1", "--format=%B", &c])
}

// ---- diff viewer ----

/// Unified diff for one path — staged (`--cached`) or working-tree.
pub fn diff(cwd: &str, path: &str, staged: bool) -> Result<String, String> {
    if staged {
        run_git(cwd, &["diff", "--cached", "--", path])
    } else {
        run_git(cwd, &["diff", "--", path])
    }
}

/// A commit's full diff (`git show`). `hash` comes from our log; guard a leading
/// `-` defensively so it can't be parsed as an option.
pub fn show(cwd: &str, hash: &str) -> Result<String, String> {
    if hash.starts_with('-') || hash.is_empty() {
        return Err("잘못된 커밋 해시입니다".to_string());
    }
    run_git(cwd, &["show", hash])
}

/// One file changed by a commit, for the history viewer's file list.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CommitFile {
    pub path: String,
    /// `git show --name-status` status: M/A/D/R…/C… (rename/copy keep just the
    /// first letter; the new path is used).
    pub status: String,
}

/// Parse `git show --name-status -z --format=` output into the history viewer's
/// list (new path only) — see [`parse_compare_status`] for the format.
fn parse_name_status(out: &str) -> Vec<CommitFile> {
    parse_compare_status(out)
        .into_iter()
        .map(|f| CommitFile {
            path: f.path,
            status: f.status,
        })
        .collect()
}

/// Parse `--name-status -z` output (`git show`/`diff`/`diff-tree`). With `-z`,
/// every field is NUL-terminated (no tabs/newlines), so paths with odd characters
/// parse correctly: a normal entry is `STATUS\0path\0`; a rename/copy is
/// `R<score>\0old\0new\0` (path = new, old_path = old).
fn parse_compare_status(out: &str) -> Vec<CompareFile> {
    let mut res = Vec::new();
    let mut it = out.split('\0').filter(|s| !s.is_empty());
    while let Some(code) = it.next() {
        let status = code.chars().next().map(|c| c.to_string()).unwrap_or_default();
        // Rename/copy carry two path fields (old, new); other statuses carry one.
        let (old_path, path) = if code.starts_with('R') || code.starts_with('C') {
            (it.next(), it.next())
        } else {
            (None, it.next())
        };
        if let Some(p) = path {
            if !p.is_empty() {
                res.push(CompareFile {
                    path: p.to_string(),
                    old_path: old_path.map(str::to_string),
                    status,
                });
            }
        }
    }
    res
}

/// Files a commit changed (path + status), for the history viewer's file list.
/// `--format=` drops the commit-message header so only the file list remains; `-z`
/// makes the field separators NUL so unusual filenames aren't misparsed.
pub fn commit_files(cwd: &str, hash: &str) -> Result<Vec<CommitFile>, String> {
    if hash.starts_with('-') || hash.is_empty() {
        return Err("잘못된 커밋 해시입니다".to_string());
    }
    let out = run_git(cwd, &["show", "--name-status", "-z", "--format=", "--no-color", hash])?;
    Ok(parse_name_status(&out))
}

/// Unified diff for one file in one commit (`git show <hash> -- <path>`) — the
/// history viewer's per-file diff (DETAIL mode). `--` so a path can't be parsed as
/// an option.
pub fn commit_file_diff(cwd: &str, hash: &str, path: &str) -> Result<String, String> {
    if hash.starts_with('-') || hash.is_empty() {
        return Err("잘못된 커밋 해시입니다".to_string());
    }
    run_git(cwd, &["show", "--format=", "--no-color", hash, "--", path])
}

/// A file's full content AT a commit (`git show <hash>:<path>`) — the history
/// viewer's "원본 보기" toggle (the file as it was in that commit, for md→html /
/// raw rendering). Errors if the path didn't exist at that commit (e.g. a delete).
pub fn commit_file_content(cwd: &str, hash: &str, path: &str) -> Result<String, String> {
    if hash.starts_with('-') || hash.is_empty() {
        return Err("잘못된 커밋 해시입니다".to_string());
    }
    // `<hash>:<path>` is a rev:path spec, not an option, but guard the path anyway.
    let spec = format!("{hash}:{path}");
    run_git(cwd, &["show", "--no-color", &spec])
}

// ---- side-by-side compare (review diff viewer) ----
//
// Two calls: `compare_files` lists what changed in a scope and pins both sides to
// concrete revisions; `compare_file` loads one file's two sides at those pinned
// revisions (the UI fetches only the file it shows). Every git call here is a
// read (`rev-parse`/`symbolic-ref -q`/`merge-base`/`rev-list`/`diff`/`diff-tree`/
// `ls-files`/`ls-tree`/`cat-file`) — nothing touches the work tree, index or refs.

/// Largest side loaded for a comparison — the file viewer's ceiling
/// (`acp_read_file` VIEW_MAX, 5MB). A bigger side is not loaded at all and comes
/// back as [`FileSide::TooLarge`] — never as empty or cut text.
pub const COMPARE_MAX_BYTES: u64 = 5 * 1024 * 1024;

/// Leading bytes scanned for a NUL to call content binary — git's own heuristic
/// (`buffer_is_binary` looks at the first 8000 bytes).
const BINARY_SNIFF: usize = 8000;

/// What to compare (input of [`compare_files`]).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CompareTarget {
    /// Uncommitted work: HEAD vs the working tree (staged + unstaged + untracked).
    Worktree,
    /// One commit vs its first parent (nothing, for a root commit).
    Commit { hash: String },
    /// The current branch: merge-base(base branch, HEAD) vs HEAD.
    Branch,
}

/// One side of a comparison, pinned. [`compare_files`] returns these and
/// [`compare_file`] takes them back unchanged.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CompareRev {
    /// Nothing on this side (before a root commit / an unborn HEAD).
    Absent,
    /// The tree of this commit (full hash).
    Commit { hash: String },
    /// The files on disk.
    Worktree,
    /// The staged content (stage 0 of the index). A path in a merge conflict has
    /// no single staged content (stages 1/2/3) and is an error, not a guess.
    Index,
}

/// The ref a branch comparison was measured against, as actually used.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BaseRef {
    /// `origin/main` (from `origin/HEAD`) or `main`.
    pub name: String,
    /// That ref's tip (full hash) — the merge-base itself is `CompareList.left`.
    pub hash: String,
}

/// One changed file in a comparison.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CompareFile {
    /// Path on the right side, relative to the repository root.
    pub path: String,
    /// Path on the left side when it differs (rename/copy), else `None`.
    pub old_path: Option<String>,
    /// git's status letter: `A` added · `D` deleted · `M` modified · `R` renamed ·
    /// `C` copied · `T` type changed · `U` unmerged (same letters as `CommitFile`).
    pub status: String,
}

/// The changed files of a scope plus the two pinned sides to read them from.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CompareList {
    pub left: CompareRev,
    pub right: CompareRev,
    /// Branch scope only: the base ref the merge-base was taken with.
    pub base_ref: Option<BaseRef>,
    /// Sorted by `path`.
    pub files: Vec<CompareFile>,
}

/// One side of one file. `Absent` (no file) and `Text { text: "" }` (empty file)
/// are different answers; binary and over-limit sides carry no text and say so.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FileSide {
    /// The file does not exist on this side.
    Absent,
    /// UTF-8 text, byte-exact (trailing newline kept).
    Text { text: String },
    /// A NUL in the first 8000 bytes, or not valid UTF-8. Not loaded as text.
    Binary { size: u64 },
    /// Bigger than `limit` bytes — not loaded at all (not truncated). `size` is
    /// exact for a raw blob; in working-tree form (and a file that grew while
    /// read) reading stops at `limit + 1`, so `size` may be only a lower bound.
    TooLarge { size: u64, limit: u64 },
}

/// The two sides of one file.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ComparePair {
    pub left: FileSide,
    pub right: FileSide,
}

/// The repository root containing `cwd` — every compare path is relative to it,
/// and every compare git call runs there.
fn repo_root(cwd: &str) -> Result<String, String> {
    run_git(cwd, &["rev-parse", "--show-toplevel"])
        .map_err(|_| "git 저장소가 아닙니다".to_string())
}

/// HEAD's commit hash, or `None` only when HEAD is unborn (its branch ref does
/// not exist yet). A ref that exists but does not reach a commit (corrupt / a
/// missing object) is an error — not "no commits", which would list every file
/// as added.
fn head_commit(root: &str) -> Result<Option<String>, String> {
    // Unpeeled `--verify HEAD` succeeds whenever the ref exists, even if its
    // object is missing; it fails only when the ref itself is absent.
    let unborn = run_git(root, &["symbolic-ref", "-q", "HEAD"]).is_ok()
        && run_git(root, &["rev-parse", "--verify", "-q", "HEAD"]).is_err();
    if unborn {
        return Ok(None);
    }
    run_git(root, &["rev-parse", "--verify", "-q", "HEAD^{commit}"])
        .map(Some)
        .map_err(|_| "HEAD 가 커밋을 가리키지 않습니다 (손상된 ref)".to_string())
}

/// HEAD as a comparison side: its commit, or [`CompareRev::Absent`] when HEAD is
/// unborn (no commit yet). A HEAD that does not reach a commit is an error. Lets
/// one file's staged diff pin HEAD without listing every change in the work tree.
pub fn compare_head(cwd: &str) -> Result<CompareRev, String> {
    let root = repo_root(cwd)?;
    Ok(match head_commit(&root)? {
        Some(hash) => CompareRev::Commit { hash },
        None => CompareRev::Absent,
    })
}

/// The branch comparison's base: `origin/HEAD`'s target, else local `main`, else
/// an error (an empty list would pass for "no changes").
fn branch_base(root: &str) -> Result<BaseRef, String> {
    if let Ok(full) = run_git(root, &["symbolic-ref", "-q", "refs/remotes/origin/HEAD"]) {
        let tip = run_git(root, &["rev-parse", "--verify", "-q", &format!("{full}^{{commit}}")]);
        if let Ok(hash) = tip {
            let name = full.strip_prefix("refs/remotes/").unwrap_or(&full).to_string();
            return Ok(BaseRef { name, hash });
        }
    }
    if let Ok(hash) = run_git(root, &["rev-parse", "--verify", "-q", "refs/heads/main^{commit}"]) {
        return Ok(BaseRef {
            name: "main".to_string(),
            hash,
        });
    }
    Err("비교 기준 브랜치가 없습니다 — origin/HEAD 도 main 도 찾지 못했습니다".to_string())
}

/// Every path as `A` (status letter for files with nothing on the left).
fn all_added(out: &str) -> Vec<CompareFile> {
    out.split('\0')
        .filter(|s| !s.is_empty())
        .map(|p| CompareFile {
            path: p.to_string(),
            old_path: None,
            status: "A".to_string(),
        })
        .collect()
}

/// `diff-tree` between two commits (or a root commit vs nothing when `left` is
/// `None`), renames detected.
fn tree_changes(root: &str, left: Option<&str>, right: &str) -> Result<Vec<CompareFile>, String> {
    let base = ["diff-tree", "-r", "-z", "-M", "--name-status", "--no-commit-id"];
    let out = match left {
        Some(l) => run_git(root, &[&base[..], &[l, right]].concat())?,
        None => run_git(root, &[&base[..], &["--root", right]].concat())?,
    };
    Ok(parse_compare_status(&out))
}

/// Changed files in `target`, with both sides pinned to concrete revisions (so a
/// later [`compare_file`] reads the same snapshot even if HEAD moves). Paths are
/// relative to the repository root, whatever subdirectory `cwd` is.
pub fn compare_files(cwd: &str, target: &CompareTarget) -> Result<CompareList, String> {
    let root = repo_root(cwd)?;
    let root = root.as_str();
    let mut list = match target {
        CompareTarget::Worktree => {
            let untracked = ["ls-files", "-z", "--others", "--exclude-standard"];
            match head_commit(root)? {
                Some(head) => {
                    // Porcelain `diff` (not `diff-index`): it refreshes stat info in
                    // memory, so a touched-but-unchanged file is not listed as M.
                    let tracked = run_git(
                        root,
                        &["diff", "-z", "-M", "--name-status", "--no-color", "--no-ext-diff", &head, "--"],
                    )?;
                    let mut files = parse_compare_status(&tracked);
                    let at: std::collections::HashMap<String, usize> =
                        files.iter().enumerate().map(|(i, f)| (f.path.clone(), i)).collect();
                    for u in all_added(&run_git(root, &untracked)?) {
                        match at.get(&u.path) {
                            // In HEAD, dropped from the index (`git rm --cached`), still on
                            // disk: `diff` says D and `ls-files` says untracked. The sides
                            // are HEAD and the disk, so it is one modified entry.
                            Some(&i) => files[i].status = "M".to_string(),
                            None => files.push(u),
                        }
                    }
                    CompareList {
                        left: CompareRev::Commit { hash: head },
                        right: CompareRev::Worktree,
                        base_ref: None,
                        files,
                    }
                }
                // Unborn HEAD: everything indexed or untracked is new.
                None => CompareList {
                    left: CompareRev::Absent,
                    right: CompareRev::Worktree,
                    base_ref: None,
                    files: all_added(&run_git(root, &[&untracked[..], &["--cached"]].concat())?),
                },
            }
        }
        CompareTarget::Commit { hash } => {
            let c = resolve_commit(root, hash)?;
            let parents = run_git(root, &["rev-list", "--parents", "-n", "1", &c])?;
            let parent = parents.split_whitespace().nth(1).map(str::to_string);
            CompareList {
                files: tree_changes(root, parent.as_deref(), &c)?,
                left: match parent {
                    Some(hash) => CompareRev::Commit { hash },
                    None => CompareRev::Absent,
                },
                right: CompareRev::Commit { hash: c },
                base_ref: None,
            }
        }
        CompareTarget::Branch => {
            let base = branch_base(root)?;
            let head = head_commit(root)?.ok_or_else(|| "HEAD 에 커밋이 없습니다".to_string())?;
            let mb = run_git(root, &["merge-base", &base.hash, &head])
                .map_err(|_| format!("{} 와 HEAD 의 공통 조상이 없습니다", base.name))?;
            CompareList {
                files: tree_changes(root, Some(&mb), &head)?,
                left: CompareRev::Commit { hash: mb },
                right: CompareRev::Commit { hash: head },
                base_ref: Some(base),
            }
        }
    };
    list.files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(list)
}

/// A repo-relative path from the UI: non-empty, relative, no `..`.
fn check_rel_path(p: &str) -> Result<(), String> {
    let path = Path::new(p);
    if p.is_empty()
        || path.is_absolute()
        || path.components().any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(format!("잘못된 경로입니다: {p}"));
    }
    Ok(())
}

/// Output of [`run_git_capped`].
#[derive(Debug, PartialEq)]
enum Capped {
    /// The whole output (at most `limit` bytes), git exited 0.
    Within(Vec<u8>),
    /// More than `limit` bytes: reading stopped after `read` (= limit + 1) bytes
    /// and git was killed.
    Over { read: u64 },
}

/// Most stderr kept for an error message; the rest is drained and dropped so a
/// chatty git/filter can never block on a full pipe.
const STDERR_CAP: u64 = 64 * 1024;

/// `git <args>` reading at most `limit + 1` bytes of stdout — memory stays bounded
/// whatever the output size (e.g. a smudge filter inflating a tiny blob). Over
/// the limit, git is killed and reaped without looking at its exit status (that
/// kill is not a failure). Within it, a non-zero exit is `Err(stderr)`.
fn run_git_capped(cwd: &str, args: &[&str], limit: u64) -> Result<Capped, String> {
    use std::process::{Command, Stdio};
    let mut child = Command::new("git")
        .arg("--literal-pathspecs")
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("git 실행 실패: {e}"))?;
    let mut stderr = child.stderr.take().ok_or("stderr 파이프 실패")?;
    let err_reader = std::thread::spawn(move || {
        let mut kept = Vec::new();
        let _ = (&mut stderr).take(STDERR_CAP).read_to_end(&mut kept);
        let _ = std::io::copy(&mut stderr, &mut std::io::sink());
        kept
    });
    let mut out = Vec::new();
    let read = child
        .stdout
        .take()
        .ok_or("stdout 파이프 실패")?
        .take(limit + 1)
        .read_to_end(&mut out);
    if out.len() as u64 > limit {
        // Over: stop here. The stderr thread is left to end when the pipe closes
        // (a filter grandchild may hold it a moment longer — never wait on it).
        let _ = child.kill();
        let _ = child.wait();
        return Ok(Capped::Over { read: out.len() as u64 });
    }
    let status = child.wait().map_err(|e| format!("git 대기 실패: {e}"))?;
    let err = err_reader.join().unwrap_or_default();
    read.map_err(|e| format!("출력을 읽지 못했습니다: {e}"))?;
    if !status.success() {
        let err = String::from_utf8_lossy(&err).trim().to_string();
        return Err(if err.is_empty() { "git 명령이 실패했습니다".to_string() } else { err });
    }
    Ok(Capped::Within(out))
}

/// Bytes → side: binary on a NUL in the sniff window or invalid UTF-8 (a lossy
/// conversion would silently alter the text), else the exact text.
fn classify(bytes: Vec<u8>) -> FileSide {
    let size = bytes.len() as u64;
    if bytes.iter().take(BINARY_SNIFF).any(|&b| b == 0) {
        return FileSide::Binary { size };
    }
    match String::from_utf8(bytes) {
        Ok(text) => FileSide::Text { text },
        Err(_) => FileSide::Binary { size },
    }
}

/// `path` as stored in commit `hash`. `ls-tree -l` gives type and size first, so
/// an over-limit raw blob is never read.
///
/// `worktree_form`: the other side is the disk, so convert the blob the way a
/// checkout would (`cat-file --filters`: smudge filters, eol) — otherwise a
/// CRLF checkout shows every line changed. The limit and the binary test then
/// apply to the converted bytes (conversion can change the size either way). A
/// failing filter is an error, never a silent fall back to the raw blob.
fn read_blob(
    root: &str,
    hash: &str,
    path: &str,
    limit: u64,
    worktree_form: bool,
) -> Result<FileSide, String> {
    let c = resolve_commit(root, hash)?;
    let out = run_git(root, &["ls-tree", "-l", "-z", &c, "--", path])?;
    // `<mode> <type> <oid> <size>\t<path>\0` — pick the entry naming exactly `path`.
    let entry = out
        .split('\0')
        .filter_map(|rec| rec.split_once('\t'))
        .find(|(_, name)| *name == path);
    let Some((meta, _)) = entry else {
        return Ok(FileSide::Absent);
    };
    let f: Vec<&str> = meta.split_whitespace().collect();
    match f.as_slice() {
        [mode, "blob", oid, size] => {
            let size: u64 = size.parse().map_err(|_| format!("크기를 읽지 못했습니다: {path}"))?;
            read_object(root, path, mode, oid, size, limit, worktree_form)
        }
        [_, "commit", oid, ..] => Ok(submodule_line(oid)),
        _ => Err(format!("파일이 아닙니다: {path}")),
    }
}

/// A submodule (gitlink) side as `git diff` prints it: the commit it points at.
fn submodule_line(oid: &str) -> FileSide {
    FileSide::Text {
        text: format!("Subproject commit {oid}\n"),
    }
}

/// Blob `oid` (stored at `path` with `mode`, `size` raw bytes) as one side — raw,
/// or in working-tree form (see [`read_blob`]).
fn read_object(
    root: &str,
    path: &str,
    mode: &str,
    oid: &str,
    size: u64,
    limit: u64,
    worktree_form: bool,
) -> Result<FileSide, String> {
    // Symlinks are checked out as links, unfiltered — keep their raw blob.
    if worktree_form && mode != "120000" {
        let path_arg = format!("--path={path}");
        return match run_git_capped(root, &["cat-file", "--filters", &path_arg, oid], limit)
            .map_err(|e| format!("작업트리 형태로 변환하지 못했습니다: {path} ({e})"))?
        {
            Capped::Within(bytes) => Ok(classify(bytes)),
            // Reading stopped at limit + 1: the true size is unknown, at least this.
            Capped::Over { read } => Ok(FileSide::TooLarge { size: read, limit }),
        };
    }
    if size > limit {
        return Ok(FileSide::TooLarge { size, limit });
    }
    Ok(classify(run_git_bytes(root, &["cat-file", "blob", oid])?))
}

/// `path` as staged in the index. Read with `ls-files -s` (never `git add`/
/// `update-index` — the index is not refreshed or written).
fn read_index(root: &str, path: &str, limit: u64, worktree_form: bool) -> Result<FileSide, String> {
    let out = run_git(root, &["ls-files", "-s", "-z", "--", path])?;
    // `<mode> <oid> <stage>\t<path>\0` — a pathspec also matches files under a
    // directory of that name, so keep only entries naming exactly `path`.
    let entries: Vec<Vec<&str>> = out
        .split('\0')
        .filter_map(|rec| rec.split_once('\t'))
        .filter(|(_, name)| *name == path)
        .map(|(meta, _)| meta.split_whitespace().collect())
        .collect();
    let Some(first) = entries.first() else {
        return Ok(FileSide::Absent);
    };
    // Unmerged: base/ours/theirs live in stages 1/2/3 and none of them is "the
    // staged content" — picking one would show a diff the index does not hold.
    if entries.len() > 1 || first.get(2) != Some(&"0") {
        return Err(format!(
            "병합 충돌 중인 파일이라 인덱스에 하나로 정해진 내용이 없습니다: {path}"
        ));
    }
    match first.as_slice() {
        ["160000", oid, _] => Ok(submodule_line(oid)),
        [mode, oid, _] => {
            let size = run_git(root, &["cat-file", "-s", oid])?;
            let size: u64 = size.parse().map_err(|_| format!("크기를 읽지 못했습니다: {path}"))?;
            read_object(root, path, mode, oid, size, limit, worktree_form)
        }
        _ => Err(format!("인덱스 항목을 읽지 못했습니다: {path}")),
    }
}

/// `path` on disk under `root`. A symlink is read as its link text (what git
/// stores for it) and never followed; a parent directory that resolves outside
/// the repository is refused.
fn read_disk(root: &str, path: &str, limit: u64) -> Result<FileSide, String> {
    let full = Path::new(root).join(path);
    let meta = match std::fs::symlink_metadata(&full) {
        Ok(m) => m,
        Err(e)
            if matches!(
                e.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ) =>
        {
            return Ok(FileSide::Absent)
        }
        Err(e) => return Err(format!("파일을 읽지 못했습니다: {path} ({e})")),
    };
    // `symlink_metadata` follows symlinks in the PARENT components — check where
    // the parent really is before touching the leaf.
    let parent = full.parent().and_then(Path::to_str).unwrap_or(root);
    crate::pathguard::contained_existing(Path::new(root), parent)
        .map_err(|_| format!("저장소 밖 경로는 읽지 않습니다: {path}"))?;
    if meta.file_type().is_symlink() {
        let target = std::fs::read_link(&full).map_err(|e| format!("링크를 읽지 못했습니다: {path} ({e})"))?;
        return Ok(classify(target.into_os_string().into_encoded_bytes()));
    }
    if meta.is_dir() {
        return read_submodule_head(&full, path);
    }
    if !meta.is_file() {
        return Err(format!("파일이 아닙니다: {path}"));
    }
    if meta.len() > limit {
        return Ok(FileSide::TooLarge {
            size: meta.len(),
            limit,
        });
    }
    // Bounded read: the file may have grown since `metadata`.
    let mut bytes = Vec::new();
    std::fs::File::open(&full)
        .and_then(|f| f.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("파일을 읽지 못했습니다: {path} ({e})"))?;
    if bytes.len() as u64 > limit {
        return Ok(FileSide::TooLarge {
            size: bytes.len() as u64,
            limit,
        });
    }
    Ok(classify(bytes))
}

/// A directory on disk as a submodule side: the HEAD of the repository checked
/// out there. Only when that directory is itself a repository's top level — git
/// run in an uninitialized submodule (or a plain directory) would find the outer
/// repository and answer with ITS HEAD, so that is an error instead.
fn read_submodule_head(dir: &Path, path: &str) -> Result<FileSide, String> {
    let not_checked_out = || format!("파일이 아니고, 체크아웃된 서브모듈도 아닙니다: {path}");
    let d = dir.to_str().ok_or_else(not_checked_out)?;
    let top = run_git(d, &["rev-parse", "--show-toplevel"]).map_err(|_| not_checked_out())?;
    let same = match (std::fs::canonicalize(&top), std::fs::canonicalize(dir)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    if !same {
        return Err(not_checked_out());
    }
    let head = run_git(d, &["rev-parse", "--verify", "-q", "HEAD^{commit}"])
        .map_err(|_| format!("서브모듈의 HEAD 를 읽지 못했습니다: {path}"))?;
    Ok(submodule_line(&head))
}

fn read_side(
    root: &str,
    rev: &CompareRev,
    path: &str,
    limit: u64,
    worktree_form: bool,
) -> Result<FileSide, String> {
    match rev {
        CompareRev::Absent => Ok(FileSide::Absent),
        CompareRev::Commit { hash } => read_blob(root, hash, path, limit, worktree_form),
        CompareRev::Worktree => read_disk(root, path, limit),
        CompareRev::Index => read_index(root, path, limit, worktree_form),
    }
}

/// One file's two sides: the left at `old_path` (renames) or `path`, the right at
/// `path`, each read from the pinned revision [`compare_files`] returned. A file
/// missing on one side is [`FileSide::Absent`], not an error; missing on both
/// sides is an error (no listed change can look like that).
///
/// In the worktree scope (`right` is the disk) both sides are in working-tree
/// form: the left blob (a commit's or the index's) is converted as a checkout
/// would write it (eol, smudge filters). Commit-to-commit and commit-to-index
/// sides are raw blobs (both already the same form).
pub fn compare_file(
    cwd: &str,
    left: &CompareRev,
    right: &CompareRev,
    path: &str,
    old_path: Option<&str>,
) -> Result<ComparePair, String> {
    compare_file_limited(cwd, left, right, path, old_path, COMPARE_MAX_BYTES)
}

fn compare_file_limited(
    cwd: &str,
    left: &CompareRev,
    right: &CompareRev,
    path: &str,
    old_path: Option<&str>,
    limit: u64,
) -> Result<ComparePair, String> {
    check_rel_path(path)?;
    if let Some(o) = old_path {
        check_rel_path(o)?;
    }
    let root = repo_root(cwd)?;
    // Worktree scope: both sides in working-tree form (see `read_blob`).
    let worktree_form = *right == CompareRev::Worktree;
    let pair = ComparePair {
        left: read_side(&root, left, old_path.unwrap_or(path), limit, worktree_form)?,
        right: read_side(&root, right, path, limit, worktree_form)?,
    };
    // A listed change always exists on at least one side. Nothing on both means
    // the path was not found (stale list, a name mangled by lossy UTF-8, a UI
    // bug) — an empty diff would hide that.
    if pair.left == FileSide::Absent && pair.right == FileSide::Absent {
        return Err(format!("양쪽 어디에서도 파일을 찾지 못했습니다: {path}"));
    }
    Ok(pair)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_log_records() {
        let out = "h1\u{1f}abc\u{1f}p1 p2\u{1f}Jun\u{1f}2026-06-20\u{1f}HEAD -> main\u{1f}merge\u{1e}h2\u{1f}def\u{1f}p3\u{1f}Jun\u{1f}2026-06-19\u{1f}\u{1f}init\u{1e}";
        let commits = parse_log(out);
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].short, "abc");
        assert_eq!(commits[0].parents, vec!["p1", "p2"]); // merge
        assert_eq!(commits[0].refs, "HEAD -> main");
        assert_eq!(commits[1].subject, "init");
    }

    #[test]
    fn parse_name_status_z() {
        // -z output: normal `STATUS\0path\0`, rename `R<score>\0old\0new\0`.
        let out = "M\0src/a.rs\0A\0b\tc.rs\0R100\0old.rs\0new.rs\0D\0gone.rs\0";
        let fs = parse_name_status(out);
        assert_eq!(fs.len(), 4);
        assert_eq!((fs[0].status.as_str(), fs[0].path.as_str()), ("M", "src/a.rs"));
        assert_eq!((fs[1].status.as_str(), fs[1].path.as_str()), ("A", "b\tc.rs")); // tab in name
        assert_eq!((fs[2].status.as_str(), fs[2].path.as_str()), ("R", "new.rs")); // rename → new
        assert_eq!((fs[3].status.as_str(), fs[3].path.as_str()), ("D", "gone.rs"));
    }

    #[test]
    fn compare_status_keeps_the_old_path_of_a_rename() {
        let fs = parse_compare_status("R087\0old.rs\0new.rs\0M\0a.rs\0");
        assert_eq!(fs[0].path, "new.rs");
        assert_eq!(fs[0].old_path.as_deref(), Some("old.rs"));
        assert_eq!(fs[0].status, "R");
        assert_eq!(fs[1].old_path, None);
    }

    // ---- compare: integration tests against throwaway repositories ----

    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn init_repo(tag: &str) -> PathBuf {
        static N: AtomicUsize = AtomicUsize::new(0);
        let p = std::env::temp_dir().join(format!(
            "mt_cmp_{tag}_{}_{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        let cwd = p.to_str().unwrap();
        run_git(cwd, &["init", "-q", "-b", "main"]).unwrap();
        run_git(cwd, &["config", "user.name", "T"]).unwrap();
        run_git(cwd, &["config", "user.email", "t@example.com"]).unwrap();
        run_git(cwd, &["config", "commit.gpgsign", "false"]).unwrap();
        p
    }

    fn write(dir: &Path, rel: &str, bytes: &[u8]) {
        let f = dir.join(rel);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, bytes).unwrap();
    }

    /// `git add -A` + commit; returns the new HEAD hash.
    fn commit_all(cwd: &str, msg: &str) -> String {
        run_git(cwd, &["add", "-A"]).unwrap();
        run_git(cwd, &["commit", "-q", "-m", msg]).unwrap();
        run_git(cwd, &["rev-parse", "HEAD"]).unwrap()
    }

    fn files_of(list: &CompareList) -> Vec<(String, String, Option<String>)> {
        list.files
            .iter()
            .map(|f| (f.status.clone(), f.path.clone(), f.old_path.clone()))
            .collect()
    }

    fn e(status: &str, path: &str, old: Option<&str>) -> (String, String, Option<String>) {
        (status.to_string(), path.to_string(), old.map(str::to_string))
    }

    fn text(s: &str) -> FileSide {
        FileSide::Text { text: s.to_string() }
    }

    #[test]
    fn worktree_scope_lists_staged_unstaged_deleted_renamed_and_untracked_against_head() {
        let d = init_repo("wt");
        let cwd = d.to_str().unwrap();
        for f in ["a.txt", "b.txt", "c.txt"] {
            write(&d, f, format!("{f}\n").as_bytes());
        }
        write(&d, "old.txt", b"same content long enough to be a rename\n");
        let head = commit_all(cwd, "init");

        write(&d, "a.txt", b"a changed\n"); // unstaged
        write(&d, "b.txt", b"b changed\n");
        run_git(cwd, &["add", "b.txt"]).unwrap(); // staged
        std::fs::remove_file(d.join("c.txt")).unwrap();
        run_git(cwd, &["mv", "old.txt", "new.txt"]).unwrap();
        write(&d, "u.txt", b"untracked\n");

        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        assert_eq!(list.left, CompareRev::Commit { hash: head });
        assert_eq!(list.right, CompareRev::Worktree);
        assert_eq!(list.base_ref, None);
        assert_eq!(
            files_of(&list),
            vec![
                e("M", "a.txt", None),
                e("M", "b.txt", None),
                e("D", "c.txt", None),
                e("R", "new.txt", Some("old.txt")),
                e("A", "u.txt", None),
            ]
        );

        // Content follows the pinned sides: left from HEAD, right from disk.
        let p = compare_file(cwd, &list.left, &list.right, "a.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: text("a.txt\n"), right: text("a changed\n") });
        let p = compare_file(cwd, &list.left, &list.right, "c.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: text("c.txt\n"), right: FileSide::Absent });
        let p = compare_file(cwd, &list.left, &list.right, "u.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: FileSide::Absent, right: text("untracked\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_renamed_file_reads_its_left_side_from_the_old_path() {
        let d = init_repo("ren");
        let cwd = d.to_str().unwrap();
        write(&d, "old.txt", b"one\ntwo\nthree\nfour\n");
        commit_all(cwd, "init");
        run_git(cwd, &["mv", "old.txt", "new.txt"]).unwrap();
        write(&d, "new.txt", b"one\ntwo\nthree\nFOUR\n");
        let c = commit_all(cwd, "rename");

        let list = compare_files(cwd, &CompareTarget::Commit { hash: c }).unwrap();
        assert_eq!(files_of(&list), vec![e("R", "new.txt", Some("old.txt"))]);
        let p = compare_file(cwd, &list.left, &list.right, "new.txt", Some("old.txt")).unwrap();
        assert_eq!(p.left, text("one\ntwo\nthree\nfour\n"));
        assert_eq!(p.right, text("one\ntwo\nthree\nFOUR\n"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn added_file_has_nothing_on_the_left_and_deleted_file_has_nothing_on_the_right() {
        let d = init_repo("adddel");
        let cwd = d.to_str().unwrap();
        write(&d, "gone.txt", b"bye\n");
        let parent = commit_all(cwd, "init");
        std::fs::remove_file(d.join("gone.txt")).unwrap();
        write(&d, "born.txt", b"hi\n");
        let c = commit_all(cwd, "swap");

        let list = compare_files(cwd, &CompareTarget::Commit { hash: c.clone() }).unwrap();
        assert_eq!(list.left, CompareRev::Commit { hash: parent });
        assert_eq!(list.right, CompareRev::Commit { hash: c });
        assert_eq!(files_of(&list), vec![e("A", "born.txt", None), e("D", "gone.txt", None)]);
        let born = compare_file(cwd, &list.left, &list.right, "born.txt", None).unwrap();
        assert_eq!(born, ComparePair { left: FileSide::Absent, right: text("hi\n") });
        let gone = compare_file(cwd, &list.left, &list.right, "gone.txt", None).unwrap();
        assert_eq!(gone, ComparePair { left: text("bye\n"), right: FileSide::Absent });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_missing_side_is_absent_and_an_empty_file_is_empty_text() {
        let d = init_repo("empty");
        let cwd = d.to_str().unwrap();
        write(&d, "x.txt", b"x\n");
        commit_all(cwd, "init");
        write(&d, "empty.txt", b"");
        let c = commit_all(cwd, "add empty");

        let list = compare_files(cwd, &CompareTarget::Commit { hash: c }).unwrap();
        let p = compare_file(cwd, &list.left, &list.right, "empty.txt", None).unwrap();
        assert_eq!(p.left, FileSide::Absent);
        assert_eq!(p.right, text(""));
        // Same on the disk side.
        let w = compare_file(cwd, &CompareRev::Absent, &CompareRev::Worktree, "empty.txt", None).unwrap();
        assert_eq!(w.right, text(""));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_root_commit_compares_against_nothing() {
        let d = init_repo("root");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        write(&d, "dir/b.txt", b"b\n");
        let c = commit_all(cwd, "root");

        let list = compare_files(cwd, &CompareTarget::Commit { hash: c }).unwrap();
        assert_eq!(list.left, CompareRev::Absent);
        assert_eq!(files_of(&list), vec![e("A", "a.txt", None), e("A", "dir/b.txt", None)]);
        let p = compare_file(cwd, &list.left, &list.right, "dir/b.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: FileSide::Absent, right: text("b\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_unborn_repository_lists_every_indexed_and_untracked_file_as_added() {
        let d = init_repo("unborn");
        let cwd = d.to_str().unwrap();
        write(&d, "staged.txt", b"s\n");
        run_git(cwd, &["add", "staged.txt"]).unwrap();
        write(&d, "loose.txt", b"l\n");

        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        assert_eq!(list.left, CompareRev::Absent);
        assert_eq!(files_of(&list), vec![e("A", "loose.txt", None), e("A", "staged.txt", None)]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn binary_content_is_reported_as_binary_not_as_text() {
        let d = init_repo("bin");
        let cwd = d.to_str().unwrap();
        write(&d, "img.bin", b"\x89PNG\r\n\x1a\n\0\0\0data");
        write(&d, "nul.dat", b"abc\0def"); // valid UTF-8, but a NUL
        write(&d, "latin1.txt", b"caf\xe9\n"); // no NUL, but not UTF-8
        let c = commit_all(cwd, "bin");
        let list = compare_files(cwd, &CompareTarget::Commit { hash: c }).unwrap();

        let p = compare_file(cwd, &list.left, &list.right, "img.bin", None).unwrap();
        assert_eq!(p.right, FileSide::Binary { size: 15 });
        let p = compare_file(cwd, &list.left, &list.right, "nul.dat", None).unwrap();
        assert_eq!(p.right, FileSide::Binary { size: 7 });
        let p = compare_file(cwd, &list.left, &list.right, "latin1.txt", None).unwrap();
        assert_eq!(p.right, FileSide::Binary { size: 5 });
        // Disk side uses the same rule.
        let w = compare_file(cwd, &CompareRev::Absent, &CompareRev::Worktree, "img.bin", None).unwrap();
        assert_eq!(w.right, FileSide::Binary { size: 15 });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn content_is_byte_exact_including_the_trailing_newline() {
        let d = init_repo("exact");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"line\n\n\n");
        write(&d, "b.txt", b"no newline");
        let c = commit_all(cwd, "exact");
        let rev = CompareRev::Commit { hash: c };
        let p = compare_file(cwd, &rev, &CompareRev::Worktree, "a.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: text("line\n\n\n"), right: text("line\n\n\n") });
        let p = compare_file(cwd, &rev, &CompareRev::Worktree, "b.txt", None).unwrap();
        assert_eq!(p.left, text("no newline"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_side_over_the_size_limit_says_too_large_instead_of_carrying_text() {
        let d = init_repo("big");
        let cwd = d.to_str().unwrap();
        write(&d, "at.txt", b"0123456789"); // exactly 10
        write(&d, "over.txt", b"0123456789A"); // 11
        let c = commit_all(cwd, "sizes");
        let rev = CompareRev::Commit { hash: c };
        for side in [&rev, &CompareRev::Worktree] {
            let at = compare_file_limited(cwd, &CompareRev::Absent, side, "at.txt", None, 10).unwrap();
            assert_eq!(at.right, text("0123456789"), "at the limit is loaded ({side:?})");
            let over = compare_file_limited(cwd, &CompareRev::Absent, side, "over.txt", None, 10).unwrap();
            assert_eq!(
                over.right,
                FileSide::TooLarge { size: 11, limit: 10 },
                "one byte over is not loaded ({side:?})"
            );
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_public_compare_uses_the_viewer_size_limit() {
        let d = init_repo("bigreal");
        let cwd = d.to_str().unwrap();
        let n = COMPARE_MAX_BYTES as usize + 1;
        write(&d, "huge.txt", &vec![b'a'; n]);
        let c = commit_all(cwd, "huge");
        let list = compare_files(cwd, &CompareTarget::Commit { hash: c }).unwrap();
        let tl = FileSide::TooLarge { size: n as u64, limit: COMPARE_MAX_BYTES };
        // Compare without dumping 5MB of text into the failure message.
        let short = |s: &FileSide| match s {
            FileSide::Text { text } => format!("Text({} bytes)", text.len()),
            o => format!("{o:?}"),
        };
        let p = compare_file(cwd, &list.left, &list.right, "huge.txt", None).unwrap();
        assert!(p.right == tl, "commit side: {}", short(&p.right));
        let w = compare_file(cwd, &CompareRev::Absent, &CompareRev::Worktree, "huge.txt", None).unwrap();
        assert!(w.right == tl, "disk side: {}", short(&w.right));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// main: m1 ─ m2(main moves on)   feature: m1 ─ f1 ─ f2
    fn branched_repo(tag: &str) -> (PathBuf, String, String) {
        let d = init_repo(tag);
        let cwd = d.to_str().unwrap();
        write(&d, "shared.txt", b"base\n");
        let m1 = commit_all(cwd, "m1");
        run_git(cwd, &["checkout", "-q", "-b", "feature"]).unwrap();
        write(&d, "feat.txt", b"f1\n");
        commit_all(cwd, "f1");
        write(&d, "shared.txt", b"base\nfeature\n");
        let f2 = commit_all(cwd, "f2");
        run_git(cwd, &["checkout", "-q", "main"]).unwrap();
        write(&d, "main_only.txt", b"m2\n");
        commit_all(cwd, "m2");
        run_git(cwd, &["checkout", "-q", "feature"]).unwrap();
        (d, m1, f2)
    }

    #[test]
    fn branch_scope_without_origin_head_compares_against_the_merge_base_with_main() {
        let (d, m1, f2) = branched_repo("brmain");
        let cwd = d.to_str().unwrap();
        let main_tip = run_git(cwd, &["rev-parse", "main"]).unwrap();
        let list = compare_files(cwd, &CompareTarget::Branch).unwrap();
        assert_eq!(list.base_ref, Some(BaseRef { name: "main".into(), hash: main_tip }));
        assert_eq!(list.left, CompareRev::Commit { hash: m1 });
        assert_eq!(list.right, CompareRev::Commit { hash: f2 });
        // main's own later commit (main_only.txt) is not in the branch's changes.
        assert_eq!(files_of(&list), vec![e("A", "feat.txt", None), e("M", "shared.txt", None)]);
        let p = compare_file(cwd, &list.left, &list.right, "shared.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: text("base\n"), right: text("base\nfeature\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn branch_scope_prefers_the_branch_origin_head_points_at() {
        let (d, m1, _) = branched_repo("brorigin");
        let cwd = d.to_str().unwrap();
        // origin/trunk = m1; local main has moved on — origin/HEAD must win.
        run_git(cwd, &["update-ref", "refs/remotes/origin/trunk", &m1]).unwrap();
        run_git(cwd, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]).unwrap();
        let list = compare_files(cwd, &CompareTarget::Branch).unwrap();
        assert_eq!(list.base_ref, Some(BaseRef { name: "origin/trunk".into(), hash: m1.clone() }));
        assert_eq!(list.left, CompareRev::Commit { hash: m1 });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn branch_scope_without_origin_head_or_main_is_an_error_not_an_empty_list() {
        let d = init_repo("brnone");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        commit_all(cwd, "init");
        run_git(cwd, &["branch", "-m", "main", "trunk"]).unwrap();
        let err = compare_files(cwd, &CompareTarget::Branch).unwrap_err();
        assert!(err.contains("origin/HEAD") && err.contains("main"), "{err}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn paths_are_relative_to_the_repository_root_from_any_subdirectory() {
        let d = init_repo("subdir");
        let cwd = d.to_str().unwrap();
        write(&d, "top.txt", b"t\n");
        write(&d, "sub/inner.txt", b"i\n");
        commit_all(cwd, "init");
        write(&d, "top.txt", b"t2\n");
        let sub = d.join("sub");
        let sub = sub.to_str().unwrap();
        let list = compare_files(sub, &CompareTarget::Worktree).unwrap();
        assert_eq!(files_of(&list), vec![e("M", "top.txt", None)]);
        let p = compare_file(sub, &list.left, &list.right, "top.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: text("t\n"), right: text("t2\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn the_disk_side_never_reads_outside_the_repository() {
        let d = init_repo("escape");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        commit_all(cwd, "init");
        let outside = std::env::temp_dir().join(format!("mt_cmp_outside_{}", std::process::id()));
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "secret").unwrap();
        std::os::unix::fs::symlink(&outside, d.join("link")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), d.join("leaf")).unwrap();

        // Through a symlinked directory: refused.
        let err = compare_file(cwd, &CompareRev::Absent, &CompareRev::Worktree, "link/secret.txt", None)
            .unwrap_err();
        assert!(err.contains("저장소 밖"), "{err}");
        // A symlink leaf is its link text (what git stores), not the target's content.
        let p = compare_file(cwd, &CompareRev::Absent, &CompareRev::Worktree, "leaf", None).unwrap();
        assert_eq!(p.right, text(outside.join("secret.txt").to_str().unwrap()));
        // `..` and absolute paths are rejected before any read.
        for bad in ["../x", "/etc/passwd", ""] {
            assert!(compare_file(cwd, &CompareRev::Absent, &CompareRev::Worktree, bad, None).is_err(), "{bad}");
        }
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn a_hash_that_looks_like_an_option_is_rejected() {
        let d = init_repo("dash");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        commit_all(cwd, "init");
        assert!(compare_files(cwd, &CompareTarget::Commit { hash: "--all".into() }).is_err());
        let bad = CompareRev::Commit { hash: "-p".into() };
        assert!(compare_file(cwd, &bad, &CompareRev::Worktree, "a.txt", None).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn comparing_changes_nothing_in_the_work_tree_index_or_refs() {
        let (d, _, _) = branched_repo("ro");
        let cwd = d.to_str().unwrap();
        write(&d, "shared.txt", b"dirty\n");
        write(&d, "new.txt", b"n\n");
        let git_dir = d.join(".git");
        let snapshot = || {
            (
                std::fs::read(git_dir.join("index")).unwrap(),
                run_git(cwd, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap(),
                run_git(cwd, &["status", "--porcelain=v1", "-z"]).unwrap(),
                std::fs::read(git_dir.join("HEAD")).unwrap(),
            )
        };
        let before = snapshot();
        for t in [
            CompareTarget::Worktree,
            CompareTarget::Branch,
            CompareTarget::Commit { hash: "HEAD".into() },
        ] {
            let list = compare_files(cwd, &t).unwrap();
            for f in &list.files {
                compare_file(cwd, &list.left, &list.right, &f.path, f.old_path.as_deref()).unwrap();
            }
        }
        assert_eq!(snapshot(), before);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_submodule_side_is_its_commit_line_as_git_diff_shows_it() {
        let d = init_repo("subline");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        commit_all(cwd, "init");
        // A nested repository added as a gitlink (what a submodule records).
        let sub = d.join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        let scwd = sub.to_str().unwrap();
        run_git(scwd, &["init", "-q", "-b", "main"]).unwrap();
        run_git(scwd, &["config", "user.name", "T"]).unwrap();
        run_git(scwd, &["config", "user.email", "t@example.com"]).unwrap();
        run_git(scwd, &["config", "commit.gpgsign", "false"]).unwrap();
        write(&sub, "s.txt", b"1\n");
        let s1 = commit_all(scwd, "s1");
        run_git(cwd, &["add", "sub"]).unwrap();
        run_git(cwd, &["commit", "-q", "-m", "add sub"]).unwrap();
        let head = CompareRev::Commit { hash: run_git(cwd, &["rev-parse", "HEAD"]).unwrap() };
        write(&sub, "s.txt", b"2\n");
        let s2 = commit_all(scwd, "s2"); // the submodule moved on; not staged yet

        let line = |h: &str| text(&format!("Subproject commit {h}\n"));
        let staged = compare_file(cwd, &head, &CompareRev::Index, "sub", None).unwrap();
        assert_eq!(staged, ComparePair { left: line(&s1), right: line(&s1) });
        let unstaged = compare_file(cwd, &CompareRev::Index, &CompareRev::Worktree, "sub", None).unwrap();
        assert_eq!(unstaged, ComparePair { left: line(&s1), right: line(&s2) });

        // A submodule directory that is not checked out must not answer with the
        // superproject's HEAD (git run inside it would find the outer repo).
        std::fs::remove_dir_all(&sub).unwrap();
        std::fs::create_dir_all(&sub).unwrap();
        let r = compare_file(cwd, &CompareRev::Index, &CompareRev::Worktree, "sub", None);
        assert!(r.as_ref().is_err_and(|e| e.contains("서브모듈")), "{r:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_submodule_entry_in_a_commit_reads_as_its_commit_line() {
        let d = init_repo("submod");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        let c = commit_all(cwd, "init");
        // A gitlink entry without a real submodule checkout — enough for ls-tree.
        run_git(cwd, &["update-index", "--add", "--cacheinfo", &format!("160000,{c},sub")]).unwrap();
        run_git(cwd, &["commit", "-q", "-m", "gitlink"]).unwrap();
        let head = run_git(cwd, &["rev-parse", "HEAD"]).unwrap();
        let p = compare_file(cwd, &CompareRev::Absent, &CompareRev::Commit { hash: head }, "sub", None).unwrap();
        assert_eq!(p.right, text(&format!("Subproject commit {c}\n")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_head_ref_that_does_not_reach_a_commit_is_an_error_not_an_unborn_repository() {
        let d = init_repo("brokenhead");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        commit_all(cwd, "init");
        let br = run_git(cwd, &["symbolic-ref", "HEAD"]).unwrap();
        std::fs::write(d.join(".git").join(&br), "0000000000000000000000000000000000000001\n").unwrap();
        let r = compare_files(cwd, &CompareTarget::Worktree);
        assert!(r.is_err(), "broken HEAD answered as a list: {:?}", r.map(|l| l.files));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_path_found_on_neither_side_is_an_error_not_an_empty_diff() {
        use std::os::unix::ffi::OsStrExt;
        let d = init_repo("neither");
        let cwd = d.to_str().unwrap();
        let name = std::ffi::OsStr::from_bytes(b"caf\xe9.txt");
        std::fs::write(d.join(name), "a\n").unwrap();
        commit_all(cwd, "init");
        std::fs::write(d.join(name), "b\n").unwrap();
        // The listed name went through lossy UTF-8, so it names nothing on disk or in the tree.
        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        let f = &list.files[0];
        let r = compare_file(cwd, &list.left, &list.right, &f.path, f.old_path.as_deref());
        assert!(r.as_ref().is_err_and(|e| e.contains(&f.path)), "path {:?} answered {:?}", f.path, r);
        // A stale entry (path that never existed) is the same error.
        let r = compare_file(cwd, &list.left, &list.right, "never.txt", None);
        assert!(r.is_err(), "{r:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_path_is_listed_once_even_when_untracked_but_still_in_head() {
        let d = init_repo("once");
        let cwd = d.to_str().unwrap();
        write(&d, "f.txt", b"a\n");
        write(&d, "g.txt", b"g\n");
        commit_all(cwd, "init");
        run_git(cwd, &["rm", "-q", "--cached", "f.txt", "g.txt"]).unwrap();
        write(&d, "g.txt", b"g2\n");
        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        // In HEAD and on disk = modified against HEAD (content may be identical).
        assert_eq!(files_of(&list), vec![e("M", "f.txt", None), e("M", "g.txt", None)]);
        let p = compare_file(cwd, &list.left, &list.right, "g.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: text("g\n"), right: text("g2\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn worktree_scope_reads_the_left_side_in_working_tree_form() {
        let d = init_repo("eol");
        let cwd = d.to_str().unwrap();
        write(&d, ".gitattributes", b"a.txt text eol=crlf\n");
        write(&d, "a.txt", b"x\ny\n");
        let c = commit_all(cwd, "init");
        std::fs::remove_file(d.join("a.txt")).unwrap();
        run_git(cwd, &["checkout", "--", "a.txt"]).unwrap();
        assert_eq!(std::fs::read(d.join("a.txt")).unwrap(), b"x\r\ny\r\n");
        write(&d, "a.txt", b"x\r\nz\r\n");
        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        let p = compare_file(cwd, &list.left, &list.right, "a.txt", None).unwrap();
        // Only the second line differs.
        assert_eq!(p, ComparePair { left: text("x\r\ny\r\n"), right: text("x\r\nz\r\n") });
        // Commit-to-commit stays raw (the stored, normalized blob).
        let raw = compare_file(cwd, &CompareRev::Absent, &CompareRev::Commit { hash: c }, "a.txt", None).unwrap();
        assert_eq!(raw.right, text("x\ny\n"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn worktree_form_applies_the_size_limit_after_conversion() {
        let d = init_repo("eolsize");
        let cwd = d.to_str().unwrap();
        write(&d, ".gitattributes", b"a.txt text eol=crlf\n");
        write(&d, "a.txt", b"1\n2\n3\n4\n5\n"); // 10 bytes stored, 15 checked out
        commit_all(cwd, "init");
        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        let p = compare_file_limited(cwd, &list.left, &CompareRev::Worktree, "a.txt", None, 14).unwrap();
        assert_eq!(p.left, FileSide::TooLarge { size: 15, limit: 14 });
        let p = compare_file_limited(cwd, &list.left, &CompareRev::Worktree, "a.txt", None, 15).unwrap();
        assert_eq!(p.left, text("1\r\n2\r\n3\r\n4\r\n5\r\n"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_failing_checkout_filter_is_an_error_not_the_raw_blob() {
        let d = init_repo("filter");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"a\n");
        commit_all(cwd, "init");
        write(&d, ".gitattributes", b"a.txt filter=broken\n");
        run_git(cwd, &["config", "filter.broken.clean", "cat"]).unwrap(); // `diff` needs clean
        run_git(cwd, &["config", "filter.broken.smudge", "false"]).unwrap();
        run_git(cwd, &["config", "filter.broken.required", "true"]).unwrap();
        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        let r = compare_file(cwd, &list.left, &list.right, "a.txt", None);
        assert!(r.as_ref().is_err_and(|e| e.contains("a.txt")), "{r:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A smudge filter that blows a 2-byte blob up to ~3MB.
    fn inflating_repo(tag: &str) -> PathBuf {
        let d = init_repo(tag);
        let cwd = d.to_str().unwrap();
        write(&d, ".gitattributes", b"a.txt filter=big\n");
        run_git(cwd, &["config", "filter.big.clean", "cat"]).unwrap();
        run_git(cwd, &["config", "filter.big.smudge", "cat >/dev/null; yes a | head -c 3000000"]).unwrap();
        run_git(cwd, &["config", "filter.big.required", "true"]).unwrap();
        write(&d, "a.txt", b"a\n");
        commit_all(cwd, "init");
        d
    }

    #[test]
    fn worktree_form_stops_reading_the_conversion_at_the_limit() {
        let d = inflating_repo("inflate");
        let cwd = d.to_str().unwrap();
        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        let p = compare_file_limited(cwd, &list.left, &list.right, "a.txt", None, 1000).unwrap();
        // Only limit + 1 bytes were read, so that is all the size can say.
        assert_eq!(p.left, FileSide::TooLarge { size: 1001, limit: 1000 });
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- the index as a side (Git panel staged / unstaged diffs) ----

    #[test]
    fn the_index_side_splits_staged_from_unstaged_changes() {
        let d = init_repo("idx");
        let cwd = d.to_str().unwrap();
        write(&d, "a.txt", b"one\n");
        let head = commit_all(cwd, "init");
        write(&d, "a.txt", b"two\n");
        run_git(cwd, &["add", "a.txt"]).unwrap();
        write(&d, "a.txt", b"three\n");
        let head = CompareRev::Commit { hash: head };

        let staged = compare_file(cwd, &head, &CompareRev::Index, "a.txt", None).unwrap();
        assert_eq!(staged, ComparePair { left: text("one\n"), right: text("two\n") });
        let unstaged = compare_file(cwd, &CompareRev::Index, &CompareRev::Worktree, "a.txt", None).unwrap();
        assert_eq!(unstaged, ComparePair { left: text("two\n"), right: text("three\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_path_not_in_the_index_is_absent_on_the_index_side() {
        let d = init_repo("idxabs");
        let cwd = d.to_str().unwrap();
        write(&d, "kept.txt", b"k\n");
        write(&d, "removed.txt", b"r\n");
        let head = CompareRev::Commit { hash: commit_all(cwd, "init") };
        run_git(cwd, &["rm", "-q", "removed.txt"]).unwrap(); // staged deletion
        write(&d, "loose.txt", b"l\n"); // untracked
        write(&d, "dir/inner.txt", b"i\n");
        run_git(cwd, &["add", "dir/inner.txt"]).unwrap();

        let gone = compare_file(cwd, &head, &CompareRev::Index, "removed.txt", None).unwrap();
        assert_eq!(gone, ComparePair { left: text("r\n"), right: FileSide::Absent });
        let new = compare_file(cwd, &CompareRev::Index, &CompareRev::Worktree, "loose.txt", None).unwrap();
        assert_eq!(new, ComparePair { left: FileSide::Absent, right: text("l\n") });
        // A directory name matches files under it as a pathspec — not a file itself.
        let r = compare_file(cwd, &CompareRev::Absent, &CompareRev::Index, "dir", None);
        assert!(r.is_err(), "{r:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_unborn_head_stages_against_nothing() {
        let d = init_repo("idxunborn");
        let cwd = d.to_str().unwrap();
        write(&d, "s.txt", b"s\n");
        run_git(cwd, &["add", "s.txt"]).unwrap();
        let list = compare_files(cwd, &CompareTarget::Worktree).unwrap();
        assert_eq!(list.left, CompareRev::Absent);
        let p = compare_file(cwd, &list.left, &CompareRev::Index, "s.txt", None).unwrap();
        assert_eq!(p, ComparePair { left: FileSide::Absent, right: text("s\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_index_is_in_working_tree_form_only_against_the_disk() {
        let d = init_repo("idxeol");
        let cwd = d.to_str().unwrap();
        write(&d, ".gitattributes", b"a.txt text eol=crlf\n");
        write(&d, "a.txt", b"x\ny\n");
        let head = CompareRev::Commit { hash: commit_all(cwd, "init") };
        std::fs::remove_file(d.join("a.txt")).unwrap();
        run_git(cwd, &["checkout", "--", "a.txt"]).unwrap();
        write(&d, "a.txt", b"x\r\nz\r\n");

        let unstaged = compare_file(cwd, &CompareRev::Index, &CompareRev::Worktree, "a.txt", None).unwrap();
        assert_eq!(unstaged, ComparePair { left: text("x\r\ny\r\n"), right: text("x\r\nz\r\n") });
        let staged = compare_file(cwd, &head, &CompareRev::Index, "a.txt", None).unwrap();
        assert_eq!(staged, ComparePair { left: text("x\ny\n"), right: text("x\ny\n") });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_index_side_applies_the_size_limit_and_the_binary_rule() {
        let d = init_repo("idxsize");
        let cwd = d.to_str().unwrap();
        write(&d, "over.txt", b"0123456789A");
        write(&d, "b.bin", b"a\0b");
        run_git(cwd, &["add", "over.txt", "b.bin"]).unwrap();
        let p = compare_file_limited(cwd, &CompareRev::Absent, &CompareRev::Index, "over.txt", None, 10).unwrap();
        assert_eq!(p.right, FileSide::TooLarge { size: 11, limit: 10 });
        let p = compare_file(cwd, &CompareRev::Absent, &CompareRev::Index, "b.bin", None).unwrap();
        assert_eq!(p.right, FileSide::Binary { size: 3 });
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_conflicted_path_has_no_index_side_and_says_so() {
        let (d, _, _) = branched_repo("idxconflict");
        let cwd = d.to_str().unwrap();
        // feature changed shared.txt; make main change it differently, then merge.
        run_git(cwd, &["checkout", "-q", "main"]).unwrap();
        write(&d, "shared.txt", b"base\nmain\n");
        commit_all(cwd, "main edit");
        assert!(run_git(cwd, &["merge", "-q", "feature"]).is_err(), "merge should conflict");
        let index_before = std::fs::read(d.join(".git").join("index")).unwrap();

        let r = compare_file(cwd, &CompareRev::Index, &CompareRev::Worktree, "shared.txt", None);
        assert!(r.as_ref().is_err_and(|e| e.contains("충돌") && e.contains("shared.txt")), "{r:?}");
        let head = CompareRev::Commit { hash: run_git(cwd, &["rev-parse", "HEAD"]).unwrap() };
        assert!(compare_file(cwd, &head, &CompareRev::Index, "shared.txt", None).is_err());
        // HEAD against the disk (conflict markers) still reads.
        let p = compare_file(cwd, &head, &CompareRev::Worktree, "shared.txt", None).unwrap();
        assert!(matches!(&p.right, FileSide::Text { text } if text.contains("<<<<<<<")), "{p:?}");
        // Reading the index never wrote it.
        assert_eq!(std::fs::read(d.join(".git").join("index")).unwrap(), index_before);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn head_as_a_side_is_its_commit_absent_when_unborn_and_an_error_when_broken() {
        let d = init_repo("head");
        let cwd = d.to_str().unwrap();
        assert_eq!(compare_head(cwd).unwrap(), CompareRev::Absent);
        write(&d, "a.txt", b"a\n");
        let c = commit_all(cwd, "init");
        assert_eq!(compare_head(cwd).unwrap(), CompareRev::Commit { hash: c });
        let sub = d.join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        assert!(matches!(compare_head(sub.to_str().unwrap()), Ok(CompareRev::Commit { .. })));
        let br = run_git(cwd, &["symbolic-ref", "HEAD"]).unwrap();
        std::fs::write(d.join(".git").join(&br), "0000000000000000000000000000000000000001\n").unwrap();
        assert!(compare_head(cwd).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_index_side_is_spelled_kind_index_on_the_wire() {
        let rev: CompareRev = serde_json::from_str(r#"{"kind":"index"}"#).unwrap();
        assert_eq!(rev, CompareRev::Index);
        assert_eq!(serde_json::to_string(&CompareRev::Index).unwrap(), r#"{"kind":"index"}"#);
        // Existing spellings are unchanged.
        let w: CompareRev = serde_json::from_str(r#"{"kind":"worktree"}"#).unwrap();
        assert_eq!(w, CompareRev::Worktree);
    }

    #[test]
    fn the_capped_reader_reads_no_more_than_limit_plus_one_bytes() {
        let d = inflating_repo("capped");
        let cwd = d.to_str().unwrap();
        let oid = run_git(cwd, &["rev-parse", "HEAD:a.txt"]).unwrap();
        let args = ["cat-file", "--filters", "--path=a.txt", oid.as_str()];
        assert_eq!(run_git_capped(cwd, &args, 1000).unwrap(), Capped::Over { read: 1001 });
        // At or under the limit the whole output comes back.
        let small = ["cat-file", "blob", oid.as_str()];
        assert_eq!(run_git_capped(cwd, &small, 2).unwrap(), Capped::Within(b"a\n".to_vec()));
        // A failing command within the limit is an error, not empty output.
        assert!(run_git_capped(cwd, &["cat-file", "blob", "0000000000000000000000000000000000000001"], 10).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
}
