import { useCallback } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { DiffView } from "./diff/DiffView";
import { compareFile, compareHead, useComparePair } from "./diff/compare";
import { ReviewView } from "./diff/ReviewPanel";

export interface DiffParams {
  kind?: "diff";
  title?: string;
  cwd?: string;
  /** File diff: path (+ staged). */
  path?: string;
  staged?: boolean;
  /** File diff of a path in a merge conflict (no single staged content). */
  conflict?: boolean;
  /** Only in a layout saved before the review tab: a whole commit's diff tab
   * (`diff:<cwd>:<hash>`). It now shows that commit's review. */
  hash?: string;
}

/**
 * Diff viewer panel, opened from the Git panel: one changed file in the line
 * diff view ({@link FileDiffPanel}). A whole commit is a review tab now
 * (`diff/ReviewPanel`); a commit-diff tab restored from an older saved layout
 * shows that commit's review in place, so the restore never breaks and the tab
 * still shows what it was opened for.
 */
export function DiffPanel(props: IDockviewPanelProps<DiffParams>) {
  const { cwd, path, hash } = props.params;
  if (cwd != null && hash != null) return <ReviewView cwd={cwd} scope={{ kind: "commit", hash }} />;
  if (cwd != null && path != null) return <FileDiffPanel {...props.params} cwd={cwd} path={path} />;
  // A saved tab without the fields it needs — say so instead of a blank panel.
  return <div className="diff-review-msg diff-review-err">이 diff 탭을 다시 열 정보가 없습니다 — 탭을 닫고 Git 패널에서 다시 여세요.</div>;
}
/**
 * One changed file of the Git panel, keeping its staged / unstaged split:
 * staged = HEAD ↔ index, unstaged = index ↔ working tree. A conflicted path has
 * no single staged content, so it compares HEAD ↔ working tree (the file with
 * its conflict markers). HEAD comes from `git_compare_head` alone ("no commit
 * yet" = an absent left side) — not from listing every change in the work tree.
 */
function FileDiffPanel(p: DiffParams & { cwd: string; path: string }) {
  const { cwd, path, staged, conflict } = p;
  const load = useCallback(async () => {
    if (!staged && !conflict) return compareFile(cwd, { kind: "index" }, { kind: "worktree" }, path);
    const head = await compareHead(cwd);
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
