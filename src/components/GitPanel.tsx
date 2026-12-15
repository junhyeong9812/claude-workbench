import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buildPathTree, type PathNode } from "../utils/pathTree";
import { errText } from "../utils/error";
import { invoke } from "@tauri-apps/api/core";
import { useAppStore } from "../state/store";
import { useSurfaceProject, useSurfaceId } from "../state/surfaceContext";
import { computeGraph, GitGraphRow } from "./GitGraph";

/** Mirrors core_lib::git serialized types. */
interface FileChange {
  path: string;
  code: string;
  staged: boolean;
  conflicted: boolean;
}
interface GitStatus {
  is_repo: boolean;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  has_remote: boolean;
  merging: boolean;
  reverting: boolean;
  changes: FileChange[];
}
interface Branches {
  current: string;
  local: string[];
  remote: string[];
}
/** A git root under the project (enclosing repo + nested .git repos), with the
 * branch it's on — for the multi-root selector tree. */
interface GitRoot {
  path: string;
  branch: string;
}
interface Commit {
  hash: string;
  short: string;
  parents: string[];
  author: string;
  date: string;
  refs: string;
  subject: string;
}


const localOf = (remote: string): string => remote.split("/").slice(1).join("/") || remote;

/** Map a porcelain status code (e.g. "??", " M", "A ") to a readable single
 * letter + a color class + a tooltip. "??" = untracked (a new, unstaged file). */
function statusInfo(code: string): { ch: string; cls: string; title: string } {
  if (code.includes("?")) return { ch: "U", cls: "git-c-new", title: "untracked — git에 없는 새 파일" };
  const c = code.replace(/\s/g, "")[0] ?? "M";
  switch (c) {
    case "A":
      return { ch: "A", cls: "git-c-add", title: "added — 새로 추가됨" };
    case "M":
      return { ch: "M", cls: "git-c-mod", title: "modified — 수정됨" };
    case "D":
      return { ch: "D", cls: "git-c-del", title: "deleted — 삭제됨" };
    case "R":
      return { ch: "R", cls: "git-c-ren", title: "renamed — 이름 변경" };
    case "C":
      return { ch: "C", cls: "git-c-ren", title: "copied — 복사됨" };
    default:
      return { ch: c, cls: "git-c-mod", title: code };
  }
}

type Ref = { kind: "head" | "local" | "remote" | "tag"; label: string };
function parseRefs(refs: string): Ref[] {
  if (!refs.trim()) return [];
  return refs
    .split(", ")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r): Ref => {
      if (r.startsWith("HEAD -> ")) return { kind: "head", label: r.slice("HEAD -> ".length) };
      if (r === "HEAD") return { kind: "head", label: "HEAD" };
      if (r.startsWith("tag: ")) return { kind: "tag", label: r.slice("tag: ".length) };
      if (r.includes("/")) return { kind: "remote", label: r };
      return { kind: "local", label: r };
    });
}

/** A node in the folder-tree view of changed files (leaf = the FileChange).
 * trie 조립은 utils/pathTree 단일 출처 (P4 — rootTree와 동일 알고리즘). */
type TreeNode = PathNode<FileChange>;
const buildTree = (changes: FileChange[]): TreeNode => buildPathTree(changes, (c) => c.path);

/**
 * Git panel (G1) — built into the left sidebar (Git tab). Top half: branch +
 * staging/changes (flat or folder-tree, toggleable) + commit. Bottom half:
 * commit history with ref badges. Runs against `activeProject`'s cwd.
 */
export function GitPanel() {
  // 표면-로컬 프로젝트 (P1) — 현재는 활성 표면(primary)이 activeProject를 반사하므로
  // 값·동작 동일. 변수명 activeProject를 유지해 아래 cwd·git_roots 파생이 무변경.
  const activeProject = useSurfaceProject();
  const surfaceId = useSurfaceId(); // P5: diff/편집을 이 표면 dock에 연다
  const requestDiff = useAppStore((s) => s.requestDiff);
  const requestEditorOpen = useAppStore((s) => s.requestEditorOpen);
  const openGitHistory = useAppStore((s) => s.openGitHistory);
  const theme = useAppStore((s) => s.theme);
  // Multi-root: git roots under the project (enclosing repo + nested .git repos).
  // `selectedRoot` overrides the project root for every git command below; null =
  // the project's own cwd (default — identical to single-repo behavior). Keeping
  // the effective root named `cwd` leaves all downstream invokes untouched.
  const [roots, setRoots] = useState<GitRoot[]>([]);
  const [selectedRoot, setSelectedRoot] = useState<string | null>(null);
  const cwd = selectedRoot ?? activeProject;
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [branches, setBranches] = useState<Branches | null>(null);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [view, setView] = useState<"tree" | "flat">("tree");
  const [sort, setSort] = useState<"date" | "topo" | "author">("date");
  // Which branch the commit graph is scoped to. null = all branches (--all).
  const [logRef, setLogRef] = useState<string | null>(null);
  // Right-click context menu on a commit row (amend HEAD / revert), or null.
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; commit: Commit } | null>(null);
  // Reword editor modal for the HEAD commit (full multi-line message), or null.
  const [rewordModal, setRewordModal] = useState<{
    hash: string;
    message: string;
    /// true = a non-HEAD past commit (history rewrite via git_reword_past);
    /// false/undefined = HEAD reword (git_reword).
    past?: boolean;
  } | null>(null);
  const reqRef = useRef(0);

  const reload = useCallback(async () => {
    if (!cwd) {
      setStatus(null);
      setBranches(null);
      setCommits([]);
      return;
    }
    const myReq = ++reqRef.current;
    const target = cwd;
    try {
      const st = await invoke<GitStatus>("git_status", { cwd: target });
      if (reqRef.current !== myReq) return;
      setStatus(st);
      if (st.is_repo) {
        const [br, lg] = await Promise.all([
          invoke<Branches>("git_branches", { cwd: target }).catch(() => null),
          invoke<Commit[]>("git_log", {
            cwd: target,
            limit: 200,
            order: sort,
            gitRef: logRef,
          }).catch(() => [] as Commit[]),
        ]);
        if (reqRef.current !== myReq) return;
        setBranches(br);
        setCommits(lg ?? []);
      } else {
        setBranches(null);
        setCommits([]);
      }
    } catch (e) {
      if (reqRef.current === myReq) setNote(errText(e));
    }
  }, [cwd, sort, logRef]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Reset the branch filter to "all" when the repo (cwd) changes — a branch from
  // the previous repo may not exist here (git_log would just error → empty graph).
  useEffect(() => {
    setLogRef(null);
  }, [cwd]);

  // Scan for git roots whenever the project changes; reset the selection to the
  // default (project cwd) so switching tabs never leaves a stale nested root.
  useEffect(() => {
    setSelectedRoot(null);
    if (!activeProject) {
      setRoots([]);
      return;
    }
    let cancelled = false;
    invoke<GitRoot[]>("git_roots", { cwd: activeProject })
      .then((r) => {
        if (cancelled) return;
        setRoots(r);
        // Drop a selection that the fresh scan no longer contains (e.g. the nested
        // repo was deleted) so git commands never target a stale root (codex P2).
        setSelectedRoot((cur) => (cur && r.some((x) => x.path === cur) ? cur : null));
      })
      .catch(() => {
        if (!cancelled) setRoots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject]);

  const act = async (fn: () => Promise<unknown>, okNote = ""): Promise<boolean> => {
    setBusy(true);
    setNote("");
    let ok = false;
    try {
      await fn();
      ok = true;
      if (okNote) setNote(okNote);
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy(false);
      await reload();
    }
    return ok;
  };

  // Root selector — built before the early returns so it's reachable even when the
  // project root itself isn't a repo but has nested ones (codex P1).
  // Nested repos strictly under the project (the enclosing root is the "현재" row).
  const nestedRoots = roots.filter((r) => !!activeProject && r.path.startsWith(activeProject + "/"));
  // ---- P0 F4 메모들: 모든 조기 return(!cwd 포함) **이전**에 — 훅 수가 렌더마다
  // 달라지면 "Rendered fewer hooks" 크래시(리뷰 반증 확인). staged/unstaged를
  // 먼저 고정하고 트리 deps를 그 배열로 잡는다(넓은 [status] 대신).
  const conflicted = useMemo(() => status?.changes.filter((c) => c.conflicted) ?? [], [status]);
  const staged = useMemo(
    () => status?.changes.filter((c) => c.staged && !c.conflicted) ?? [],
    [status],
  );
  const unstaged = useMemo(
    () => status?.changes.filter((c) => !c.staged && !c.conflicted) ?? [],
    [status],
  );
  // 커밋 그래프 레인 계산은 commits 변경 시에만 — 결과 불변.
  const graphMemo = useMemo(() => {
    const rows = computeGraph(commits);
    const maxLanes = rows.reduce((m, r) => Math.max(m, r.before.length, r.after.length), 1);
    return { rows, maxLanes };
  }, [commits]);
  // 트리는 tree 뷰에서만 계산(리뷰: flat 뷰 eager 계산 제거). buildTree는
  // 모듈 스코프 순수 함수라 deps는 입력 배열이면 충분.
  const stagedTree = useMemo(
    () => (view === "tree" ? buildTree(staged) : null),
    [staged, view],
  );
  const unstagedTree = useMemo(
    () => (view === "tree" ? buildTree(unstaged) : null),
    [unstaged, view],
  );


  const showRootSelect = nestedRoots.length > 0;
  const projBase = (activeProject ?? "").split("/").pop() || (activeProject ?? "");
  // The enclosing repo of the project — `activeProject` itself when it's a repo
  // root, else the nearest ancestor root (subdir project). Its scanned branch
  // labels the "현재" row. When the project is the *active* root (no nested root
  // selected), `status.branch` is live and preferred so a checkout updates the
  // badge; for the other rows the scanned branch is fine since they aren't active.
  const enclosingRoot =
    roots.find((r) => r.path === activeProject) ??
    roots
      .filter((r) => !!activeProject && (activeProject + "/").startsWith(r.path + "/"))
      .sort((a, b) => b.path.length - a.path.length)[0];
  const curBranch =
    selectedRoot === null ? (status?.branch ?? enclosingRoot?.branch ?? "") : (enclosingRoot?.branch ?? "");
  // The repository root for review ids (spec §0 `worktree:<root>`): a project in
  // a repo's subfolder must not name the same change by its folder. Unknown until
  // the root scan answers (or if it failed) — then the review buttons stay off
  // rather than open a tab under a different id.
  const repoRoot = selectedRoot ?? enclosingRoot?.path ?? null;
  const noRootTitle = "저장소 루트를 아직 모릅니다(git 루트 확인 중이거나 실패) — 잠시 뒤 다시 시도하세요";

  // Build a folder tree from the nested roots' relative paths: intermediate path
  // segments become structural folder nodes, the final segment a selectable repo
  // (leaf = GitRoot). trie 조립은 utils/pathTree 단일 출처 (P4).
  type RootNode = PathNode<GitRoot>;
  const rootTree: RootNode = buildPathTree(nestedRoots, (r) =>
    r.path.slice((activeProject ?? "").length + 1),
  );
  const renderRootNodes = (node: RootNode, depth: number): ReactNode[] => {
    const out: ReactNode[] = [];
    const entries = [...node.children.values()].sort((a, b) => {
      const af = a.leaf === undefined; // folders first (leaf = repo)
      const bf = b.leaf === undefined;
      if (af !== bf) return af ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const child of entries) {
      if (child.leaf !== undefined) {
        const full = child.leaf.path;
        const sel = selectedRoot === full;
        // The selected root is the one `status` reflects, so show its live branch
        // (updates on checkout); other rows show the scanned branch.
        const branch = sel ? (status?.branch ?? child.leaf.branch) : child.leaf.branch;
        out.push(
          <div
            key={`r:${full}`}
            className={`git-root-row${sel ? " git-root-sel" : ""}`}
            style={{ paddingLeft: 6 + depth * 12 }}
            title={full}
            onClick={() => setSelectedRoot(full)}
          >
            <span className="git-root-dot">{sel ? "●" : "○"}</span>
            <span className="git-root-name">{child.name}</span>
            {branch && <span className="git-root-branch">⎇ {branch}</span>}
          </div>,
        );
        if (child.children.size > 0) out.push(...renderRootNodes(child, depth + 1));
      } else {
        out.push(
          <div key={`d:${child.path}`} className="git-root-dir" style={{ paddingLeft: 6 + depth * 12 }}>
            {child.name}/
          </div>,
        );
        out.push(...renderRootNodes(child, depth + 1));
      }
    }
    return out;
  };
  const rootSelect = showRootSelect ? (
    <div className="git-roots" title="git 루트 — 클릭해 전환">
      <div
        className={`git-root-row git-root-cur${selectedRoot === null ? " git-root-sel" : ""}`}
        title={activeProject ?? ""}
        onClick={() => setSelectedRoot(null)}
      >
        <span className="git-root-dot">{selectedRoot === null ? "●" : "○"}</span>
        <span className="git-root-name">{projBase}</span>
        <span className="git-root-cur-tag">현재</span>
        {curBranch && <span className="git-root-branch">⎇ {curBranch}</span>}
      </div>
      {renderRootNodes(rootTree, 1)}
    </div>
  ) : null;

  if (!cwd) return <div className="git-empty">프로젝트를 먼저 여세요.</div>;
  // Non-repo root: still surface the selector so a nested repo can be picked.
  if (status && !status.is_repo)
    return (
      <div className="git-panel">
        {rootSelect}
        <div className="git-empty">
          {showRootSelect ? "git 저장소가 아닙니다 — 위에서 하위 저장소를 선택하세요." : "git 저장소가 아닙니다."}
        </div>
      </div>
    );
  const merging = status?.merging ?? false;
  const reverting = status?.reverting ?? false;
  // During a merge, conclude via the banner's '계속'(merge --continue) instead of
  // a normal commit, so the prepared merge message is used (codex TF-2).
  const canCommit = staged.length > 0 && message.trim().length > 0 && !busy && !merging;

  const fileRow = (c: FileChange, label: string, depth: number, kind: "staged" | "unstaged"): ReactNode => (
    <div key={c.path} className="git-file" style={{ paddingLeft: 8 + depth * 12 }}>
      {(() => {
        const si = statusInfo(c.code);
        return (
          <span className={`git-code ${si.cls}`} title={si.title}>
            {si.ch}
          </span>
        );
      })()}
      <span
        className="git-path git-clickable"
        title={`${c.path}\n(클릭: diff 보기)`}
        onClick={() =>
          requestDiff({
            title: c.path.split("/").pop() ?? c.path,
            cwd: cwd as string,
            path: c.path,
            staged: kind === "staged",
          }, surfaceId)
        }
      >
        {label}
      </span>
      {kind === "unstaged" && (
        <button
          className="git-mini"
          disabled={busy}
          title="변경 취소(restore)"
          onClick={() => {
            if (window.confirm(`${c.path}의 변경을 취소할까요?`))
              act(() => invoke("git_discard", { cwd, path: c.path }));
          }}
        >
          ↩
        </button>
      )}
      <button
        className="git-mini"
        disabled={busy}
        onClick={() =>
          act(() => invoke(kind === "staged" ? "git_unstage" : "git_stage", { cwd, path: c.path }))
        }
      >
        {kind === "staged" ? "−" : "+"}
      </button>
    </div>
  );

  const renderNode = (node: TreeNode, depth: number, kind: "staged" | "unstaged"): ReactNode[] => {
    const out: ReactNode[] = [];
    const entries = [...node.children.values()].sort((a, b) => {
      const ad = a.children.size > 0;
      const bd = b.children.size > 0;
      if (ad !== bd) return ad ? -1 : 1; // directories first
      return a.name.localeCompare(b.name);
    });
    for (const child of entries) {
      if (child.leaf !== undefined && child.children.size === 0) {
        out.push(fileRow(child.leaf!, child.name, depth, kind));
      } else {
        out.push(
          <div key={`d:${child.path}`} className="git-dir" style={{ paddingLeft: 8 + depth * 12 }}>
            {child.name}/
          </div>,
        );
        out.push(...renderNode(child, depth + 1, kind));
      }
    }
    return out;
  };

  // 트리는 값으로 받는다(리뷰: kind로 조회하면 list 인자가 tree 경로에서
  // 죽은 파라미터가 되어 향후 호출부(예: conflicted)에서 다른 목록을 그리는
  // 함정). tree 미제공 목록은 즉석 계산 폴백 — 동작 보존.
  const renderGroup = (
    list: FileChange[],
    tree: TreeNode | null,
    kind: "staged" | "unstaged",
  ): ReactNode =>
    view === "flat"
      ? list.map((c) => fileRow(c, c.path, 0, kind))
      : renderNode(tree ?? buildTree(list), 0, kind);

  // Root selector: only meaningful when nested repos exist under the project.
  return (
    <div className="git-panel">
      {/* Top half: branch, changes, commit */}
      <div className="git-top">
        {rootSelect}
        {/* 헤더 = 4+1 그룹(.git-group 구분선): [브랜치] │ [추적] │ [원격] │
            [stash·태그] │ [뷰·히스토리·새로고침]. 그룹이 flex 아이템이라 좁아지면
            그룹 단위로 wrap한다. 기능·핸들러는 재배치 전과 동일(리스타일 B-2). */}
        <div className="git-head">
          {/* ① 브랜치 — 전환 select + 생성·삭제·이름변경(아이콘)·머지 */}
          <div className="git-group">
            <span className="git-branch" title="브랜치 전환">
              ⎇{" "}
              <select
                value={status?.branch ?? ""}
                disabled={busy}
                onChange={(e) => act(() => invoke("git_checkout", { cwd, branch: e.target.value }))}
              >
                {!branches?.local.includes(status?.branch ?? "") && status?.branch && (
                  <option value={status.branch}>{status.branch}</option>
                )}
                <optgroup label="로컬">
                  {branches?.local.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </optgroup>
                {branches && branches.remote.length > 0 && (
                  <optgroup label="원격">
                    {branches.remote.map((r) => (
                      <option key={r} value={localOf(r)}>
                        {r}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </span>
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="새 브랜치 생성"
              aria-label="새 브랜치 생성"
              onClick={() => {
                const name = window.prompt("새 브랜치 이름");
                if (name && name.trim()) act(() => invoke("git_create_branch", { cwd, name: name.trim() }));
              }}
            >
              +
            </button>
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="브랜치 삭제"
              aria-label="브랜치 삭제"
              onClick={() => {
                const name = window.prompt("삭제할 브랜치 이름");
                if (!name || !name.trim()) return;
                if (!window.confirm(`'${name.trim()}' 브랜치를 삭제할까요?`)) return; // cancel = abort
                const force = window.confirm("머지 안 됐어도 강제 삭제(-D)? (확인=강제 / 취소=안전 삭제 -d)");
                act(() => invoke("git_delete_branch", { cwd, name: name.trim(), force }));
              }}
            >
              −
            </button>
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="브랜치 이름 변경"
              aria-label="브랜치 이름 변경"
              onClick={() => {
                const cur = status?.branch ?? "";
                const oldName = window.prompt("이름을 바꿀 브랜치", cur);
                if (!oldName || !oldName.trim()) return;
                const newName = window.prompt(`'${oldName.trim()}' → 새 이름`, oldName.trim());
                if (!newName || !newName.trim() || newName.trim() === oldName.trim()) return;
                act(() => invoke("git_rename_branch", { cwd, old: oldName.trim(), new: newName.trim() }), "브랜치 이름 변경 완료");
              }}
            >
              ✎
            </button>
            <button
              className="git-btn"
              disabled={busy}
              title="브랜치 머지(현재 브랜치로)"
              onClick={() => {
                const b = window.prompt("현재 브랜치에 머지할 브랜치");
                if (b && b.trim()) act(() => invoke("git_merge", { cwd, branch: b.trim() }), "머지 완료");
              }}
            >
              merge
            </button>
            <button
              className="git-btn"
              title={
                repoRoot
                  ? "기준 브랜치 대비 리뷰 — 원격 기본 브랜치(없으면 main)와의 공통 조상 ↔ HEAD 의 바뀐 파일을 한 탭에서"
                  : noRootTitle
              }
              aria-label="기준 브랜치 대비 리뷰"
              disabled={!repoRoot}
              onClick={() => repoRoot && requestDiff({ title: "브랜치 리뷰", cwd: repoRoot, scope: { kind: "branch" } }, surfaceId)}
            >
              기준 대비 리뷰
            </button>
          </div>

          {/* ② 추적 상태 — 남는 폭을 먹어 오른쪽 그룹들을 끝으로 미는 스페이서 겸용 */}
          <div className="git-group git-group-grow">
            <span className="git-track">
              {status ? `↑${status.ahead} ↓${status.behind}` : ""}
              {status && !status.has_remote ? " (원격없음)" : ""}
            </span>
          </div>

          {/* ③ 원격 — 의미가 짧고 명확해 텍스트 유지 */}
          <div className="git-group">
            <button
              className="git-btn"
              disabled={busy || !status?.has_remote}
              title="fetch --all --prune"
              onClick={() => act(() => invoke("git_fetch", { cwd }), "fetch 완료")}
            >
              fetch
            </button>
            <button
              className="git-btn"
              disabled={busy || !status?.has_remote}
              title="pull"
              onClick={() => act(() => invoke("git_pull", { cwd }), "pull 완료")}
            >
              pull
            </button>
            <button
              className="git-btn"
              disabled={busy || !status?.has_remote}
              title="현재 브랜치 push"
              onClick={() => act(() => invoke("git_push", { cwd }), "push 완료")}
            >
              push
            </button>
          </div>

          {/* ④ 보관 — stash 저장(⇩)/적용(⇧) · 태그 생성(⚑)/삭제(⚑−) */}
          <div className="git-group">
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="변경을 stash에 저장"
              aria-label="변경을 stash에 저장"
              onClick={() => {
                const m = window.prompt("stash 메시지(선택)") ?? "";
                act(() => invoke("git_stash_save", { cwd, message: m }), "stash 저장");
              }}
            >
              ⇩
            </button>
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="최근 stash 적용(pop)"
              aria-label="최근 stash 적용(pop)"
              onClick={() => {
                if (window.confirm("최근 stash를 적용(pop)할까요? (적용 후 stash에서 제거됩니다)"))
                  act(() => invoke("git_stash_pop", { cwd }), "stash pop");
              }}
            >
              ⇧
            </button>
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="HEAD에 태그 생성"
              aria-label="HEAD에 태그 생성"
              onClick={() => {
                const name = window.prompt("태그 이름");
                if (!name || !name.trim()) return;
                const message = window.prompt("주석 메시지 (비우면 lightweight)") ?? "";
                act(() => invoke("git_create_tag", { cwd, name: name.trim(), message }), "태그 생성");
              }}
            >
              ⚑
            </button>
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="태그 삭제"
              aria-label="태그 삭제"
              onClick={() => {
                const name = window.prompt("삭제할 태그 이름");
                if (!name || !name.trim()) return;
                if (!window.confirm(`태그 '${name.trim()}'를 삭제할까요?`)) return;
                act(() => invoke("git_delete_tag", { cwd, name: name.trim() }), "태그 삭제");
              }}
            >
              ⚑−
            </button>
          </div>

          {/* ⑤ 보기 — 변경 리뷰 · 목록 형태(seg 2택) · 최신 커밋 · 새로고침 */}
          <div className="git-group">
            <button
              className="git-btn"
              title={
                repoRoot ? "변경 전체 리뷰 — 커밋하지 않은 변경(HEAD ↔ 작업트리)의 바뀐 파일을 한 탭에서" : noRootTitle
              }
              aria-label="변경 전체 리뷰"
              disabled={!repoRoot}
              onClick={() => repoRoot && requestDiff({ title: "변경 리뷰", cwd: repoRoot, scope: { kind: "worktree" } }, surfaceId)}
            >
              변경 리뷰
            </button>
            {/* aria-pressed 토글 묶음(.seg idiom) — tablist가 아니다(사이드바 seg와 동일 근거). */}
            <div className="seg git-seg" role="group" aria-label="변경 목록 보기 형태">
              <button
                className={`seg-item git-seg-item${view === "tree" ? " seg-on" : ""}`}
                disabled={busy}
                aria-pressed={view === "tree"}
                aria-label="폴더형"
                title="폴더형으로"
                onClick={() => setView("tree")}
              >
                <span aria-hidden="true">▤</span>
              </button>
              <button
                className={`seg-item git-seg-item${view === "flat" ? " seg-on" : ""}`}
                disabled={busy}
                aria-pressed={view === "flat"}
                aria-label="목록형"
                title="목록형으로"
                onClick={() => setView("flat")}
              >
                <span aria-hidden="true">▥</span>
              </button>
            </div>
            <button
              className="git-btn git-ico"
              disabled={!commits[0]}
              title="최신 커밋의 변경 파일 보기"
              aria-label="최신 커밋의 변경 파일 보기"
              onClick={() => cwd && commits[0] && openGitHistory(repoRoot ?? cwd, commits[0].hash, surfaceId, repoRoot != null)}
            >
              📜
            </button>
            <button
              className="git-btn git-ico"
              disabled={busy}
              title="새로고침"
              aria-label="새로고침"
              onClick={() => void reload()}
            >
              ↻
            </button>
          </div>
        </div>

        <div className="git-body">
          {merging && (
            <div className="git-merge-banner">
              <span>머지 진행 중 — 충돌 {conflicted.length}개</span>
              <button
                className="git-mini"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("머지를 중단(abort)할까요? 변경이 머지 전 상태로 돌아갑니다."))
                    act(() => invoke("git_merge_abort", { cwd }), "머지 중단");
                }}
              >
                중단
              </button>
              <button
                className="git-mini"
                disabled={busy || conflicted.length > 0}
                title={conflicted.length > 0 ? "충돌을 모두 해결(stage)한 뒤 가능" : "머지 커밋"}
                onClick={() => act(() => invoke("git_merge_continue", { cwd }), "머지 완료")}
              >
                계속
              </button>
            </div>
          )}
          {reverting && (
            <div className="git-merge-banner">
              <span>되돌리기(revert) 진행 중 — 충돌 {conflicted.length}개</span>
              <button
                className="git-mini"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("되돌리기를 중단(abort)할까요? revert 전 상태로 돌아갑니다."))
                    act(() => invoke("git_revert_abort", { cwd }), "revert 중단");
                }}
              >
                중단
              </button>
              <button
                className="git-mini"
                disabled={busy || conflicted.length > 0}
                title={conflicted.length > 0 ? "충돌을 모두 해결(stage)한 뒤 가능" : "revert 커밋"}
                onClick={() => act(() => invoke("git_revert_continue", { cwd }), "revert 완료")}
              >
                계속
              </button>
            </div>
          )}
          {conflicted.length > 0 && (
            <>
              <div className="git-section-head git-conflict-head">충돌 ({conflicted.length})</div>
              {conflicted.map((c) => (
                <div key={c.path} className="git-file">
                  <span className="git-code git-conflict">{c.code || "U"}</span>
                  <span
                    className="git-path git-clickable"
                    title={`${c.path}\n(클릭: diff 보기)`}
                    onClick={() =>
                      requestDiff({
                        title: c.path.split("/").pop() ?? c.path,
                        cwd: cwd as string,
                        path: c.path,
                        staged: false,
                        conflict: true,
                      }, surfaceId)
                    }
                  >
                    {c.path}
                  </span>
                  <button
                    className="git-mini"
                    disabled={busy}
                    title="에디터로 충돌 마커 직접 편집"
                    onClick={() => requestEditorOpen(`${cwd}/${c.path}`, surfaceId)}
                  >
                    편집
                  </button>
                  <button
                    className="git-mini"
                    disabled={busy}
                    title="내 쪽(현재 브랜치)으로 해결 — 이 파일을 덮어쓰고 stage"
                    onClick={() => {
                      if (window.confirm(`${c.path}을(를) 내 쪽으로 덮어쓰고 해결할까요? (수동 편집 사라짐)`))
                        act(() => invoke("git_resolve_ours", { cwd, path: c.path }));
                    }}
                  >
                    내것
                  </button>
                  <button
                    className="git-mini"
                    disabled={busy}
                    title="상대 쪽(머지 대상)으로 해결 — 이 파일을 덮어쓰고 stage"
                    onClick={() => {
                      if (window.confirm(`${c.path}을(를) 상대 쪽으로 덮어쓰고 해결할까요? (수동 편집 사라짐)`))
                        act(() => invoke("git_resolve_theirs", { cwd, path: c.path }));
                    }}
                  >
                    상대
                  </button>
                  <button
                    className="git-mini"
                    disabled={busy}
                    title="편집 후 해결됨으로 표시(stage)"
                    onClick={() => act(() => invoke("git_stage", { cwd, path: c.path }))}
                  >
                    해결
                  </button>
                </div>
              ))}
            </>
          )}
          <div className="git-section-head">
            스테이지됨 ({staged.length})
            {staged.length > 0 && (
              <button
                className="git-mini"
                disabled={busy}
                onClick={() =>
                  act(() => Promise.all(staged.map((c) => invoke("git_unstage", { cwd, path: c.path }))))
                }
              >
                전체 해제
              </button>
            )}
          </div>
          {renderGroup(staged, stagedTree, "staged")}

          <div className="git-section-head">
            변경됨 ({unstaged.length})
            {unstaged.length > 0 && (
              <button className="git-mini" disabled={busy} onClick={() => act(() => invoke("git_stage_all", { cwd }))}>
                모두 스테이지
              </button>
            )}
          </div>
          {renderGroup(unstaged, unstagedTree, "unstaged")}
          {status?.changes.length === 0 && <div className="git-clean">변경 사항 없음 (clean)</div>}
        </div>

        <div className="git-commit">
          <textarea
            className="git-msg"
            placeholder="커밋 메시지"
            value={message}
            disabled={busy}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="git-commit-row">
            <button
              className="git-btn git-commit-btn"
              disabled={!canCommit}
              onClick={async () => {
                const ok = await act(() => invoke("git_commit", { cwd, message: message.trim() }), "커밋 완료");
                if (ok) setMessage("");
              }}
            >
              커밋 ({staged.length})
            </button>
            {note && <span className="git-note">{note}</span>}
          </div>
        </div>
      </div>

      {/* Bottom half: commit history graph */}
      <div className="git-graph-pane">
        <div className="git-section-head">
          히스토리
          <select
            className="git-sort"
            value={logRef ?? ""}
            disabled={busy}
            title="브랜치 필터 (그래프에 표시할 브랜치)"
            onChange={(e) => setLogRef(e.target.value || null)}
          >
            <option value="">전체 브랜치</option>
            {branches && branches.local.length > 0 && (
              <optgroup label="로컬">
                {branches.local.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </optgroup>
            )}
            {branches && branches.remote.length > 0 && (
              <optgroup label="원격">
                {branches.remote.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <select
            className="git-sort"
            value={sort}
            disabled={busy}
            title="그래프 정렬"
            onChange={(e) => setSort(e.target.value as "date" | "topo" | "author")}
          >
            <option value="date">커밋 날짜순</option>
            <option value="topo">토폴로지순</option>
            <option value="author">작성 날짜순</option>
          </select>
        </div>
        <div className="git-graph">
          {(() => {
            const { rows, maxLanes } = graphMemo;
            return rows.map((row) => {
              const c = row.commit;
              const refs = parseRefs(c.refs);
              return (
                <div
                  key={c.hash}
                  className="git-commit-row-g git-clickable"
                  title={`${c.short} · ${c.author} · ${c.date}\n(클릭: 변경 파일 · 우클릭: 제어)`}
                  onClick={() => cwd && openGitHistory(repoRoot ?? cwd, c.hash, surfaceId, repoRoot != null)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    // Clamp so the menu can't open off-screen (codex).
                    const x = Math.max(0, Math.min(e.clientX, window.innerWidth - 240));
                    const y = Math.max(0, Math.min(e.clientY, window.innerHeight - 120));
                    setCtxMenu({ x, y, commit: c });
                  }}
                >
                  <GitGraphRow row={row} maxLanes={maxLanes} theme={theme} />
                  <span className="git-chash">{c.short}</span>
                  {refs.map((r, i) => (
                    <span key={i} className={`git-ref git-ref-${r.kind}`}>
                      {r.label}
                    </span>
                  ))}
                  <span className="git-subject" title={c.subject}>
                    {c.subject}
                  </span>
                  <span className="git-cmeta">{c.date}</span>
                </div>
              );
            });
          })()}
          {commits.length === 0 && <div className="git-clean">커밋 없음</div>}
        </div>
      </div>
      {ctxMenu && (
        <>
          {/* full-screen backdrop: any click (or right-click) dismisses the menu */}
          <div
            className="git-ctx-backdrop"
            onClick={() => setCtxMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setCtxMenu(null);
            }}
          />
          <div
            className="git-ctx-menu"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            role="menu"
            tabIndex={-1}
            ref={(el) => el?.focus()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setCtxMenu(null);
              }
            }}
          >
            <div className="git-ctx-title" title={ctxMenu.commit.subject}>
              {ctxMenu.commit.short} {ctxMenu.commit.subject}
            </div>
            <button
              className="git-ctx-item"
              role="menuitem"
              disabled={!repoRoot}
              title={repoRoot ? undefined : noRootTitle}
              onClick={() => {
                const c = ctxMenu.commit;
                setCtxMenu(null);
                if (!repoRoot) return;
                requestDiff(
                  { title: `커밋 ${c.hash.slice(0, 8)}`, cwd: repoRoot, scope: { kind: "commit", hash: c.hash } },
                  surfaceId,
                );
              }}
            >
              커밋 리뷰
            </button>
            <div className="git-ctx-sep" />
            {ctxMenu.commit.refs
              .split(", ")
              .some((r) => r === "HEAD" || r.startsWith("HEAD -> ")) && (
              <>
                <button
                  className="git-ctx-item"
                  role="menuitem"
                  onClick={() => {
                    const c = ctxMenu.commit;
                    setCtxMenu(null);
                    // Load the full message (subject + body) into the editor modal.
                    invoke<string>("git_head_message", { cwd })
                      .then((m) => setRewordModal({ hash: c.hash, message: m }))
                      .catch((e) => setNote(errText(e)));
                  }}
                >
                  메시지 수정…
                </button>
                <button
                  className="git-ctx-item"
                  role="menuitem"
                  onClick={() => {
                    const c = ctxMenu.commit;
                    setCtxMenu(null);
                    if (
                      window.confirm(
                        "마지막 커밋을 취소할까요? 변경 내용은 staged 상태로 남습니다 (reset --soft). reflog로 복구 가능.",
                      )
                    )
                      act(() => invoke("git_uncommit", { cwd, hash: c.hash }), "마지막 커밋 취소됨 (변경 유지)");
                  }}
                >
                  마지막 커밋 취소 (변경 유지)
                </button>
              </>
            )}
            {/* Past (non-HEAD) commit reword — history rewrite via commit-tree replay.
                Shown for any non-HEAD, non-merge commit; the BACKEND is the source of
                truth and rejects non-ancestors / detached HEAD / in-progress ops with a
                clear error (the UI can't cheaply know branch-ancestry here). */}
            {!ctxMenu.commit.refs
              .split(", ")
              .some((r) => r === "HEAD" || r.startsWith("HEAD -> ")) &&
              ctxMenu.commit.parents.length <= 1 && (
                <button
                  className="git-ctx-item"
                  role="menuitem"
                  onClick={() => {
                    const c = ctxMenu.commit;
                    setCtxMenu(null);
                    // Load the full message (subject + body) of THIS commit.
                    invoke<string>("git_commit_message", { cwd, hash: c.hash })
                      .then((m) => setRewordModal({ hash: c.hash, message: m, past: true }))
                      .catch((e) => setNote(errText(e)));
                  }}
                >
                  메시지 수정… (과거 커밋)
                </button>
              )}
            <button
              className="git-ctx-item"
              role="menuitem"
              onClick={() => {
                const c = ctxMenu.commit;
                setCtxMenu(null);
                if (window.confirm(`${c.short} '${c.subject}' 를 되돌리는 새 커밋을 만들까요? (revert)`))
                  act(() => invoke("git_revert", { cwd, hash: c.hash }), "revert 완료");
              }}
            >
              되돌리기 (revert)
            </button>
            <div className="git-ctx-sep" />
            <div className="git-ctx-label">이 커밋으로 리셋 (백업 ref 자동 생성)</div>
            {(["soft", "mixed", "hard"] as const).map((mode) => (
              <button
                key={mode}
                className={`git-ctx-item${mode === "hard" ? " danger" : ""}`}
                role="menuitem"
                onClick={() => {
                  const c = ctxMenu.commit;
                  setCtxMenu(null);
                  const warn =
                    mode === "hard"
                      ? `${c.short} 로 HARD 리셋 — 이후 커밋과 추적 파일의 변경이 작업 트리에서 사라집니다.\n(커밋은 백업 ref로, 미커밋 변경은 자동 stash로 보존돼 복구 가능합니다.)\n\n계속할까요?`
                      : `${c.short} 로 ${mode} 리셋할까요? (백업 ref 자동 생성)`;
                  if (!window.confirm(warn)) return;
                  act(async () => {
                    const r = await invoke<{ backup_ref: string; stashed: boolean; output: string }>(
                      "git_reset_to",
                      { cwd, hash: c.hash, mode },
                    );
                    // Show the recovery point, not a prescriptive command — for
                    // soft/mixed, blindly `reset --hard <ref>` would discard the
                    // changes the user kept (dual-review Med).
                    const stashMsg = r.stashed ? " · 미커밋 변경은 자동 stash됨(git stash list)" : "";
                    setNote(`${mode} 리셋 완료 — reset 전 HEAD: ${r.backup_ref}${stashMsg}`);
                  });
                }}
              >
                {mode}
                {mode === "soft" && " (변경 유지·staged)"}
                {mode === "mixed" && " (변경 유지·unstaged)"}
                {mode === "hard" && " (변경·커밋 폐기 ⚠)"}
              </button>
            ))}
          </div>
        </>
      )}
      {rewordModal && (
        <div className="git-modal-backdrop" onClick={() => !busy && setRewordModal(null)}>
          <div className="git-modal" onClick={(e) => e.stopPropagation()}>
            <div className="git-modal-title">
              커밋 메시지 수정 {rewordModal.past ? "(과거 커밋)" : "(HEAD)"}
            </div>
            <textarea
              className="git-modal-textarea"
              autoFocus
              spellCheck={false}
              value={rewordModal.message}
              onChange={(e) => setRewordModal({ ...rewordModal, message: e.target.value })}
              onKeyDown={(e) => {
                // Don't discard the edited message while a save is in flight (codex).
                if (e.key === "Escape" && !busy) setRewordModal(null);
              }}
            />
            <div className="git-modal-hint">
              {rewordModal.past
                ? "이 커밋과 이후 모든 커밋이 새로 작성됩니다 (백업 ref 자동 생성·작업 트리는 그대로). 이미 push했다면 히스토리가 분기됩니다."
                : "HEAD 커밋을 재작성합니다 (reflog 복구 가능). 이미 push했다면 히스토리가 분기됩니다."}
            </div>
            <div className="git-modal-actions">
              <button className="git-btn" disabled={busy} onClick={() => setRewordModal(null)}>
                취소
              </button>
              <button
                className="git-btn active"
                disabled={busy || !rewordModal.message.trim()}
                onClick={async () => {
                  const { hash, message, past } = rewordModal;
                  let ok: boolean;
                  if (past) {
                    ok = await act(async () => {
                      const r = await invoke<{
                        backup_ref: string;
                        stashed: boolean;
                        output: string;
                      }>("git_reword_past", { cwd, hash, message });
                      // Show the recovery point (not a prescriptive command).
                      setNote(`과거 커밋 메시지 수정 완료 — reword 전 HEAD: ${r.backup_ref}`);
                    });
                  } else {
                    ok = await act(
                      () => invoke("git_reword", { cwd, hash, message }),
                      "메시지 수정 완료",
                    );
                  }
                  if (ok) setRewordModal(null);
                }}
              >
                저장
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
