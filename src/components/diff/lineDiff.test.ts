import { describe, expect, it } from "vitest";
import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";
import { DIFF_MAX_LINES, lineCount, lineDiff, lineStat } from "./lineDiff";

/** Deterministic distinct lines. */
function lines(n: number, seed = 1): string[] {
  const out: string[] = [];
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out.push(`line ${i} value ${x % 1000} lorem ipsum dolor sit amet ${x}`);
  }
  return out;
}

/** Changed line ranges (1-based, A side) as the merge view would chunk them. */
function chunkLines(a: string, b: string) {
  const A = Text.of(a.split("\n"));
  const B = Text.of(b.split("\n"));
  return Chunk.build(A, B, { override: lineDiff }).map((c) => [
    A.lineAt(c.fromA).number,
    A.lineAt(c.endA).number,
  ]);
}

/** Apply changes to `a` and check the result is `b` — the diff is a real diff. */
function applies(a: string, b: string) {
  let out = "";
  let pos = 0;
  for (const c of lineDiff(a, b)) {
    out += a.slice(pos, c.fromA) + b.slice(c.fromB, c.toB);
    pos = c.toA;
  }
  return out + a.slice(pos);
}

describe("lineDiff", () => {
  it("scattered edits in a long file stay separate chunks (the package default lumps them)", () => {
    const a = lines(400);
    const b = a.slice();
    for (let j = 0; j < 6; j++) b[Math.floor((j + 0.5) * (400 / 6))] += " x";
    const got = chunkLines(a.join("\n"), b.join("\n"));
    expect(got).toHaveLength(6);
    for (const [from, to] of got) expect(to).toBe(from);
    // Without the override, the package's default diff gives one big chunk here.
    const A = Text.of(a);
    const lumped = Chunk.build(A, Text.of(b), { scanLimit: 500 });
    expect(lumped.length).toBeLessThan(6);
  });

  it("is a correct diff: applying it to the left gives the right", () => {
    const a = lines(50).join("\n") + "\n";
    const bl = lines(50);
    bl.splice(3, 2, "inserted one", "inserted two", "inserted three");
    bl.splice(40, 1);
    const b = bl.join("\n"); // also drops the trailing newline
    expect(applies(a, b)).toBe(b);
    expect(applies("", "x\n")).toBe("x\n");
    expect(applies("x\n", "")).toBe("");
    expect(applies("same\n", "same\n")).toBe("same\n");
  });

  it("identical texts have no changes", () => {
    const t = lines(100).join("\n");
    expect(lineDiff(t, t)).toHaveLength(0);
  });

  it("keeps in-line detail inside a changed line", () => {
    const ch = lineDiff("const a = 1;\n", "const a = 2;\n");
    // Refined to the characters that differ, not the whole line.
    expect(ch.every((c) => c.toA - c.fromA < "const a = 1;\n".length)).toBe(true);
  });

  it("a drawable pair is always encodable (cap × 2 < distinct code units)", () => {
    expect(DIFF_MAX_LINES * 2).toBeLessThan(0x10000 - 0x800);
    expect(lineCount("a\nb\n")).toBe(2);
    expect(lineCount("a\nb")).toBe(2);
    expect(lineCount("")).toBe(0);
  });

  it("two all-different sides at the cap finish in bounded time", () => {
    const a = lines(DIFF_MAX_LINES, 1).join("\n");
    const b = lines(DIFF_MAX_LINES, 7).join("\n");
    const t = Date.now();
    lineDiff(a, b);
    expect(Date.now() - t).toBeLessThan(8000);
  });
});

describe("lineStat — lines added / removed, by the same line diff", () => {
  it("counts a changed line once each way and keeps unchanged lines out", () => {
    expect(lineStat("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual({ added: 2, removed: 1 });
    expect(lineStat("", "x\ny\n")).toEqual({ added: 2, removed: 0 });
    expect(lineStat("x\ny\n", "")).toEqual({ added: 0, removed: 2 });
    expect(lineStat("same\n", "same\n")).toEqual({ added: 0, removed: 0 });
  });

  it("gives no count past the drawable size (the view does not draw it either)", () => {
    expect(lineStat("x\n".repeat(DIFF_MAX_LINES + 1), "")).toBeNull();
  });
});
