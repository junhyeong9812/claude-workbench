/// <reference types="vite/client" />
/**
 * T03 removed the backend registration of `git_show` · `git_diff` ·
 * `git_commit_file_diff` (the whole-commit diff is the review tab now). A
 * frontend call left behind would fail only at run time, in the user's hands —
 * so no source file may still invoke them. Comments are stripped first: the
 * names may be mentioned in prose, they may not be called.
 */
import { describe, expect, it } from "vitest";

const sources = import.meta.glob(["./**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const REMOVED = ["git_show", "git_diff", "git_commit_file_diff"];

/** Drop block and line comments (good enough for this check: it keeps strings). */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

describe("removed backend commands are not invoked anywhere in the frontend", () => {
  it("the scan sees the frontend (guards against an empty glob passing)", () => {
    const names = Object.keys(sources);
    expect(names.length).toBeGreaterThan(50);
    expect(names).toContain("./components/diff/ReviewPanel.tsx");
    // A command the frontend does call is found by the same pattern.
    const hits = Object.values(sources).filter((s) => /["'`]git_compare_files["'`]/.test(code(s)));
    expect(hits.length).toBeGreaterThan(0);
  });

  for (const name of REMOVED) {
    it(`no source calls "${name}"`, () => {
      const pattern = new RegExp(`["'\`]${name}["'\`]`);
      const offenders = Object.entries(sources)
        .filter(([, src]) => pattern.test(code(src)))
        .map(([file]) => file);
      expect(offenders).toEqual([]);
    });
  }
});
