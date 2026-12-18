import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errText } from "../../utils/error";

// Wire types of the backend compare commands (`core/src/git/history.rs`:
// `CompareRev`, `FileSide`, `ComparePair`, `CompareFile`, `CompareList`).

/** One side of a comparison, pinned. */
export type CompareRev =
  | { kind: "absent" }
  | { kind: "commit"; hash: string }
  | { kind: "worktree" }
  /** The staged content (a conflicted path is an error, not a guess). */
  | { kind: "index" };

/** One side of one file. `absent` (no file) ≠ `text` with "" (empty file). */
export type FileSide =
  | { kind: "absent" }
  | { kind: "text"; text: string }
  | { kind: "binary"; size: number }
  /** Not loaded. `size` may be only a lower bound (reading stopped at limit + 1). */
  | { kind: "too_large"; size: number; limit: number };

export interface ComparePair {
  left: FileSide;
  right: FileSide;
}

export interface CompareFile {
  path: string;
  old_path: string | null;
  status: string;
}

export interface CompareList {
  left: CompareRev;
  right: CompareRev;
  base_ref: { name: string; hash: string } | null;
  files: CompareFile[];
}

/** `git_compare_file` — one file's two sides at pinned revisions. */
export const compareFile = (
  cwd: string,
  left: CompareRev,
  right: CompareRev,
  path: string,
  oldPath: string | null = null,
) => invoke<ComparePair>("git_compare_file", { cwd, left, right, path, oldPath });

/** `git_compare_head` — HEAD as a side (`absent` before the first commit). */
export const compareHead = (cwd: string) => invoke<CompareRev>("git_compare_head", { cwd });

/** `git_compare_files` — the changed files of a scope, both sides pinned. */
export const compareFiles = (
  cwd: string,
  target: { kind: "worktree" } | { kind: "commit"; hash: string } | { kind: "branch" },
) => invoke<CompareList>("git_compare_files", { cwd, target });

/**
 * Run `load` (memoize it — a new function reloads) and keep its latest answer:
 * `pair` on success, `error` on failure, both null while loading. Only the
 * newest load applies, so a slow earlier request (or one started before ↻) can
 * never overwrite the current diff.
 */
export function useComparePair(load: () => Promise<ComparePair>) {
  const [pair, setPair] = useState<ComparePair | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gen = useRef(0);
  const reload = useCallback(() => {
    const g = ++gen.current;
    setPair(null);
    setError(null);
    load().then(
      (p) => g === gen.current && setPair(p),
      (e) => g === gen.current && setError(errText(e, "비교할 내용을 가져오지 못했습니다")),
    );
  }, [load]);
  useEffect(() => {
    reload();
    return () => {
      gen.current++;
    };
  }, [reload]);
  return { pair, error, reload };
}
