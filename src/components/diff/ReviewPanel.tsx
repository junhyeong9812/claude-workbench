import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { IDockviewPanelProps } from "dockview-react";
import { DiffView } from "./DiffView";
import { compareFile, compareFiles, useComparePair, type CompareFile, type CompareList } from "./compare";
import { shouldAutoFetch, useAutoFetch } from "../../state/autoFetch";
import { onRerequest } from "../../state/diffPanels";
import { changeId, relistOn, type RelistEvent, type ReviewParams, type ReviewScope } from "../../state/reviewScope";

/** One answer for a scope: its changed files (both sides pinned) + a commit's subject. */
interface ReviewList {
  list: CompareList;
  /** Commit scope only: the first line of the message. */
  subject: string | null;
  /** Branch scope only: the checked-out branch ("" when HEAD is detached). */
  branch: string | null;
}

/** The changed files of `scope` — the three scopes are the backend's `CompareTarget`. */
async function loadReview(cwd: string, scope: ReviewScope): Promise<ReviewList> {
  const list = await compareFiles(cwd, scope);
  // The subject only labels the header; a failure to read it leaves the short
  // hash alone there (the file list — what is reviewed — is unaffected).
  const subject =
    scope.kind === "commit"
      ? await invoke<string>("git_commit_message", { cwd, hash: scope.hash }).then(
          (m) => m.split("\n")[0] ?? "",
          () => null,
        )
      : null;
  // Like the subject, the branch name only labels the header (a failure or a
  // detached HEAD shows HEAD's short hash instead).
  const branch =
    scope.kind === "branch"
      ? await invoke<{ current: string }>("git_branches", { cwd }).then(
          (b) => b.current,
          () => null,
        )
      : null;
  return { list, subject, branch };
}

/** A pinned side's short hash, or null when it is not a commit. */
const shortRev = (r: CompareList["left"] | undefined): string | null =>
  r?.kind === "commit" ? r.hash.slice(0, 8) : null;

/** git's status letters in words (tooltips). */
const STATUS_TITLE: Record<string, string> = {
  A: "추가",
  D: "삭제",
  M: "수정",
  R: "이름변경",
  C: "복사",
  T: "타입변경",
  U: "충돌",
};

/** What the review is of, in one line (the panel header). */
function heading(scope: ReviewScope, got: ReviewList | null): string {
  switch (scope.kind) {
    case "worktree":
      return "미커밋 변경";
    case "commit":
      return `커밋 ${scope.hash.slice(0, 8)}${got?.subject ? ` ${got.subject}` : ""}`;
    case "branch": {
      // What it compares now, all from the answer — never a guess: the branch
      // (or HEAD's short hash), the base actually used, merge-base..HEAD.
      const base = got?.list.base_ref?.name;
      if (!got || !base) return "브랜치 — 기준 브랜치 대비";
      const head = shortRev(got.list.right);
      const mb = shortRev(got.list.left);
      return `브랜치 ${got.branch || head} — ${base} 대비 · ${mb}..${head}`;
    }
  }
}

/** The "nothing changed" sentence for a scope — an empty list is said, not left blank. */
function emptyText(scope: ReviewScope, got: ReviewList): string {
  switch (scope.kind) {
    case "worktree":
      return "변경 없음 — 커밋하지 않은 변경이 없습니다";
    case "commit":
      return "변경 없음 — 이 커밋이 바꾼 파일이 없습니다";
    case "branch":
      return `변경 없음 — ${got.list.base_ref?.name ?? "기준 브랜치"} 대비 바뀐 파일이 없습니다`;
  }
}

/**
 * Review tab (dock panel kind `review`): every changed file of one scope —
 * uncommitted work, one commit, or the current branch against its base — in a
 * list on the left, the selected file's line diff on the right. Params are the
 * scope's address only, so a restored or transferred tab reopens from them.
 */
export function ReviewPanel(props: IDockviewPanelProps<ReviewParams>) {
  const { cwd, scope } = props.params;
  return <ReviewView cwd={cwd} scope={scope} panelApi={props.api} />;
}

/** The parts of a dockview panel api the review listens to (absent in an old tab / tests). */
interface ReviewPanelApi {
  onDidVisibilityChange?: (cb: (e: { isVisible: boolean }) => void) => { dispose(): void };
}

/**
 * The review itself, for a panel (or an old layout's commit-diff tab).
 *
 * Fetching: the list once per scope, through the auto-fetch primitive
 * (`state/autoFetch`) keyed by the change id — an address, never the list's
 * length or contents — so mounting reads it once, an empty or failed answer does
 * not refire. Re-reads: ↻ / 다시 시도, and — for a live scope — the tab being
 * asked for again or shown again (see the effect below). A file's two sides are
 * read only when that file is shown ({@link ReviewFileDiff}).
 */
export function ReviewView({
  cwd,
  scope,
  panelApi,
}: {
  cwd: string;
  scope: ReviewScope;
  /** The tab's panel api — its events re-read a live scope ({@link relistOn}). */
  panelApi?: object;
}) {
  const key = changeId(cwd, scope);
  const lists = useAutoFetch<ReviewList>();
  // The scope object may be rebuilt on each render (an old layout's tab builds
  // it inline); the call reads the latest one, the key decides when to call.
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const fetchList = useCallback(
    () =>
      lists.run({
        key,
        fallback: "바뀐 파일 목록을 가져오지 못했습니다",
        call: () => loadReview(cwd, scopeRef.current),
      }),
    [lists, key, cwd],
  );
  useEffect(() => {
    if (shouldAutoFetch(lists.get(key))) fetchList();
  }, [lists, key, fetchList]);
  // Re-reads come from EVENTS only — the tab asked for again, or shown again —
  // and only for a live scope (relistOn). What the list said (empty, failed,
  // unchanged) never triggers one; a failure waits for the next event or a button.
  useEffect(() => {
    if (!panelApi) return;
    const on = (e: RelistEvent) => {
      if (relistOn(scopeRef.current, e)) fetchList();
    };
    const off = onRerequest(panelApi, () => on({ type: "rerequest" }));
    const sub = (panelApi as ReviewPanelApi).onDidVisibilityChange?.((e) =>
      on({ type: "visibility", isVisible: e.isVisible }),
    );
    return () => {
      off();
      sub?.dispose();
    };
  }, [panelApi, fetchList]);

  const got = lists.get(key);
  const value = got.value;
  const files = value?.list.files ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  // The selection is a path; a list refresh keeps it while the file is still
  // there, else falls back to the first file.
  const found = files.findIndex((f) => f.path === selected);
  const idx = found === -1 ? 0 : found;
  const current = files[idx] ?? null;

  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // jsdom has no scrollIntoView — the guard keeps tests honest, not the app.
    listRef.current?.querySelector<HTMLElement>(".diff-review-file.sel")?.scrollIntoView?.({ block: "nearest" });
  }, [current?.path]);

  const move = (delta: number) => {
    if (files.length === 0) return;
    const next = Math.min(Math.max(idx + delta, 0), files.length - 1);
    setSelected(files[next].path);
  };
  const onListKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    move(e.key === "ArrowDown" ? 1 : -1);
  };

  let body;
  if (!value) {
    body = got.error ? (
      <div className="diff-review-msg diff-review-err" role="alert">
        {got.error}
        <button className="git-btn" onClick={fetchList}>
          다시 시도
        </button>
      </div>
    ) : (
      <div className="diff-review-msg">불러오는 중…</div>
    );
  } else if (files.length === 0) {
    body = <div className="diff-review-msg">{emptyText(scope, value)}</div>;
  } else {
    body = (
      <div className="diff-review-row">
        {/* 단순화: every row is rendered (no virtualization) — like the commit
            sidebar's list, a few thousand plain rows stay responsive. Window the
            list if a review of tens of thousands of files shows up. */}
        <div
          className="diff-review-files"
          role="listbox"
          aria-label="바뀐 파일"
          tabIndex={0}
          ref={listRef}
          onKeyDown={onListKey}
        >
          {files.map((f) => (
            <FileRow
              key={f.path}
              file={f}
              selected={f === current}
              onSelect={() => {
                setSelected(f.path);
                listRef.current?.focus();
              }}
            />
          ))}
        </div>
        <div className="diff-review-view">
          {current && <ReviewFileDiff cwd={cwd} list={value.list} file={current} />}
        </div>
      </div>
    );
  }

  return (
    <div className="diff-review">
      <div className="diff-review-head">
        <span className="diff-review-title" title={scope.kind === "commit" ? scope.hash : cwd}>
          {heading(scope, value)}
        </span>
        {value && <span className="diff-review-count">{files.length}개 파일</span>}
        <span className="diff-review-spacer" />
        {files.length > 0 && (
          <>
            <button
              className="git-btn"
              title="이전 파일"
              aria-label="이전 파일"
              disabled={idx <= 0}
              onClick={() => move(-1)}
            >
              ◂
            </button>
            <span className="diff-review-pos">
              {idx + 1}/{files.length}
            </span>
            <button
              className="git-btn"
              title="다음 파일"
              aria-label="다음 파일"
              disabled={idx >= files.length - 1}
              onClick={() => move(1)}
            >
              ▸
            </button>
          </>
        )}
        <button
          className="git-btn"
          title="목록 새로고침"
          aria-label="목록 새로고침"
          disabled={got.loading}
          onClick={fetchList}
        >
          ↻
        </button>
      </div>
      {/* A refresh that failed keeps the list it had and says why. */}
      {value && got.error && (
        <div className="diff-review-msg diff-review-err" role="alert">
          {got.error}
          <button className="git-btn" onClick={fetchList}>
            다시 시도
          </button>
        </div>
      )}
      {body}
    </div>
  );
}

function FileRow({ file, selected, onSelect }: { file: CompareFile; selected: boolean; onSelect: () => void }) {
  const slash = file.path.lastIndexOf("/");
  const name = file.path.slice(slash + 1);
  const dir = slash === -1 ? "" : file.path.slice(0, slash);
  return (
    <div
      className={`diff-review-file${selected ? " sel" : ""}`}
      role="option"
      aria-selected={selected}
      title={file.old_path ? `${file.old_path} → ${file.path}` : file.path}
      onClick={onSelect}
    >
      <span className={`diff-review-status cfs-${file.status}`} title={STATUS_TITLE[file.status] ?? file.status}>
        {file.status}
      </span>
      <span className="diff-review-file-name">{name}</span>
      {dir && <span className="diff-review-file-dir">{dir}</span>}
      {file.old_path && <span className="diff-review-file-old">← {file.old_path}</span>}
    </div>
  );
}

/**
 * The shown file's two sides at the list's pinned revisions. Its load changes
 * only with the address (pinned sides, path, old path), and `useComparePair`
 * keeps just the newest answer — fast ↑/↓ never paints an earlier file.
 */
function ReviewFileDiff({ cwd, list, file }: { cwd: string; list: CompareList; file: CompareFile }) {
  const { path, old_path } = file;
  const load = useCallback(
    () => compareFile(cwd, list.left, list.right, path, old_path),
    [cwd, list, path, old_path],
  );
  const { pair, error, reload } = useComparePair(load);
  return (
    <DiffView
      path={path}
      pair={pair}
      error={error}
      onRefresh={reload}
      title={
        <>
          <span className={`cfs-${file.status}`}>{file.status}</span> {old_path ? `${old_path} → ${path}` : path}
        </>
      }
    />
  );
}
