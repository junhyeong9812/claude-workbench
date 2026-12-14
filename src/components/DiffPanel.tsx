import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errText } from "../utils/error";
import type { IDockviewPanelProps } from "dockview-react";
import { invoke } from "@tauri-apps/api/core";
import { DiffView } from "./diff/DiffView";
import { compareFile, compareFiles, useComparePair } from "./diff/compare";

/** Fixed line metrics for diff virtualization (must match .diff-line CSS). */
const LINE_H = 18;
const OVERSCAN = 24;

export interface DiffParams {
  kind?: "diff";
  title?: string;
  cwd?: string;
  /** File diff: path (+ staged). */
  path?: string;
  staged?: boolean;
  /** File diff of a path in a merge conflict (no single staged content). */
  conflict?: boolean;
  /** Commit diff: hash. */
  hash?: string;
}


/** Class for a unified-diff line (color: + green, − red, hunk cyan, meta dim). */
function lineClass(l: string): string {
  if (l.startsWith("@@")) return "diff-hunk";
  if (
    l.startsWith("+++") ||
    l.startsWith("---") ||
    l.startsWith("diff ") ||
    l.startsWith("index ") ||
    l.startsWith("new file") ||
    l.startsWith("deleted file") ||
    l.startsWith("rename ") ||
    l.startsWith("similarity ") ||
    l.startsWith("commit ") ||
    l.startsWith("Author:") ||
    l.startsWith("Date:")
  )
    return "diff-meta";
  if (l.startsWith("+")) return "diff-add";
  if (l.startsWith("-")) return "diff-del";
  return "diff-ctx";
}

/**
 * Diff viewer panel, opened from the Git panel. A changed file opens in the
 * line diff view ({@link FileDiffPanel}); a whole commit (`hash`) still renders
 * `git show` as colored unified text ({@link CommitDiffPanel}).
 */
export function DiffPanel(props: IDockviewPanelProps<DiffParams>) {
  const { cwd, path, hash } = props.params;
  if (hash == null && cwd != null && path != null)
    return <FileDiffPanel {...props.params} cwd={cwd} path={path} />;
  return <CommitDiffPanel {...props} />;
}

/** The uncommitted-work scope — its pinned left side is HEAD (or nothing yet). */
const WORKTREE_SCOPE = { kind: "worktree" } as const;

/**
 * One changed file of the Git panel, keeping its staged / unstaged split:
 * staged = HEAD ↔ index, unstaged = index ↔ working tree. A conflicted path has
 * no single staged content, so it compares HEAD ↔ working tree (the file with
 * its conflict markers). HEAD is pinned through `git_compare_files` (worktree
 * scope), which answers "no commit yet" as an absent left side.
 */
function FileDiffPanel(p: DiffParams & { cwd: string; path: string }) {
  const { cwd, path, staged, conflict } = p;
  const load = useCallback(async () => {
    if (!staged && !conflict) return compareFile(cwd, { kind: "index" }, { kind: "worktree" }, path);
    const head = (await compareFiles(cwd, WORKTREE_SCOPE)).left;
    return compareFile(cwd, head, conflict ? { kind: "worktree" } : { kind: "index" }, path);
  }, [cwd, path, staged, conflict]);
  const { pair, error, reload } = useComparePair(load);
  const sides = conflict ? "충돌 · HEAD ↔ 작업트리" : staged ? "staged · HEAD ↔ 인덱스" : "인덱스 ↔ 작업트리";
  return (
    <div className="diff-panel">
      <DiffView
        path={path}
        pair={pair}
        error={error}
        onRefresh={reload}
        title={
          <>
            {p.title ?? path} <span className="diff-view-sides">{sides}</span>
          </>
        }
      />
    </div>
  );
}

/** A whole commit (`git show`) as colored unified text. */
function CommitDiffPanel(props: IDockviewPanelProps<DiffParams>) {
  const { cwd, path, staged, hash } = props.params;
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(800);
  const lines = useMemo(() => (text ? text.split("\n") : []), [text]);

  // Measure the scroll viewport + reset scroll on new content (so a deep scroll
  // into a previous diff can't leave a shorter diff blank — codex TF-1).
  useEffect(() => {
    setScrollTop(0);
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = 0;
    setViewH(el.clientHeight);
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  // Each load() bumps a generation; only the latest applies. Guards the manual
  // ↻ button (whose return value is discarded) and prop-change reloads against a
  // slow earlier request resolving last and overwriting the current diff (codex).
  const loadGen = useRef(0);
  const load = useCallback(() => {
    setText(null);
    setErr(null);
    const gen = ++loadGen.current;
    const p = hash
      ? invoke<string>("git_show", { cwd, hash })
      : invoke<string>("git_diff", { cwd, path, staged: !!staged });
    p.then((t) => {
      if (gen === loadGen.current) setText(t);
    }).catch((e) => {
      if (gen === loadGen.current) setErr(errText(e, "diff 실패"));
    });
  }, [cwd, path, staged, hash]);

  useEffect(() => {
    load();
    // Invalidate any in-flight request on unmount / dep change.
    return () => {
      loadGen.current++;
    };
  }, [load]);

  const end = Math.min(lines.length, Math.ceil((scrollTop + viewH) / LINE_H) + OVERSCAN);
  const start = Math.max(0, Math.min(Math.floor(scrollTop / LINE_H) - OVERSCAN, end));

  return (
    <div className="diff-panel">
      <div className="diff-head">
        <span className="diff-title">{props.params.title ?? "diff"}</span>
        <button className="git-btn" title="새로고침" onClick={() => load()}>
          ↻
        </button>
      </div>
      {err ? (
        <div className="diff-empty">{err}</div>
      ) : text === null ? (
        <div className="diff-empty">불러오는 중…</div>
      ) : text.trim() === "" ? (
        <div className="diff-empty">변경 내용이 없습니다.</div>
      ) : (
        <div
          className="diff-body"
          ref={bodyRef}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        >
          {/* spacer = total height; only the visible window is rendered */}
          <div style={{ height: lines.length * LINE_H, position: "relative" }}>
            <div style={{ position: "absolute", top: start * LINE_H, left: 0, right: 0 }}>
              {lines.slice(start, end).map((l, i) => (
                <div key={start + i} className={`diff-line ${lineClass(l)}`}>
                  {l || " "}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
