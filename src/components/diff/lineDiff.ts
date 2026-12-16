import { Change, diff } from "@codemirror/merge";

/**
 * Most lines a side may have for the diff view to draw it. Line diffing encodes
 * every distinct line as one UTF-16 code unit (see {@link lineDiff}); two sides
 * of this many lines have at most 2 × 30,000 = 60,000 distinct lines, under the
 * 63,488 non-surrogate code units — so every drawable pair is encodable.
 */
export const DIFF_MAX_LINES = 30_000;

/** Lines with their terminator kept: `"a\nb"` → `["a\n", "b"]`. */
export function splitLines(s: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (;;) {
    const i = s.indexOf("\n", start);
    if (i < 0) break;
    out.push(s.slice(start, i + 1));
    start = i + 1;
  }
  if (start < s.length) out.push(s.slice(start));
  return out;
}

/** Line count as the diff view counts it (a trailing newline ends a line). */
export function lineCount(s: string): number {
  return splitLines(s).length;
}

/** Distinct line #k → one code unit, skipping the surrogate range. */
const codeFor = (k: number): string => String.fromCharCode(k < 0xd800 ? k : k + 0x800);
const MAX_DISTINCT = 0x10000 - 0x800;

/** Both sides' lines, each distinct line as one code unit — null past the encodable range. */
function encodeLines(la: string[], lb: string[]): [string, string] | null {
  const ids = new Map<string, string>();
  const encode = (lines: string[]): string | null => {
    let out = "";
    for (const l of lines) {
      let c = ids.get(l);
      if (c === undefined) {
        if (ids.size >= MAX_DISTINCT) return null;
        c = codeFor(ids.size);
        ids.set(l, c);
      }
      out += c;
    }
    return out;
  };
  const ea = encode(la);
  const eb = ea === null ? null : encode(lb);
  return ea === null || eb === null ? null : [ea, eb];
}

/**
 * How many lines `b` adds and removes against `a`, by the same line diff the
 * view draws — or null when a side is over {@link DIFF_MAX_LINES} (the view does
 * not draw it either). A line that changed counts once each way.
 */
export function lineStat(a: string, b: string): { added: number; removed: number } | null {
  const hunks = lineHunks(a, b);
  if (hunks === null) return null;
  let added = 0;
  let removed = 0;
  for (const h of hunks) {
    removed += h.toA - h.fromA;
    added += h.toB - h.fromB;
  }
  return { added, removed };
}

/** One changed stretch, in line indices of {@link splitLines} (from 0, end exclusive). */
export interface LineHunk {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/**
 * Where `b` changes `a`, line by line — the same line diff the view draws and
 * {@link lineStat} counts — or null when a side is over {@link DIFF_MAX_LINES}.
 * A stretch with an empty side is a pure insertion (`fromA === toA`) or deletion.
 */
export function lineHunks(a: string, b: string): LineHunk[] | null {
  const la = splitLines(a);
  const lb = splitLines(b);
  if (la.length > DIFF_MAX_LINES || lb.length > DIFF_MAX_LINES) return null;
  const enc = encodeLines(la, lb);
  if (enc === null) return null;
  return diff(enc[0], enc[1], { timeout: LINE_DIFF_TIMEOUT_MS }).map((c) => ({
    fromA: c.fromA,
    toA: c.toA,
    fromB: c.fromB,
    toB: c.toB,
  }));
}

/** Detailed diffing of one changed region gives up past this depth (CM default). */
const REFINE_SCAN_LIMIT = 500;
/** Whole-file line diffing falls back to a coarser match after this long. */
const LINE_DIFF_TIMEOUT_MS = 1000;

/**
 * A line-first diff for `@codemirror/merge` (`diffConfig.override`).
 *
 * Why: the package's own diff works on characters and, with its default
 * `scanLimit` (500), gives up on any changed stretch longer than 32,000
 * characters — then the WHOLE stretch is one change. Measured: a 400-line file
 * with six scattered one-word edits came out as a single 334-line chunk. A
 * review view must not paint unchanged lines as changed.
 *
 * How: diff the sequences of lines first (each distinct line → one code unit,
 * fed to the package's exact diff), then refine each changed region by
 * characters so the in-line highlights stay.
 *
 * 단순화: past {@link LINE_DIFF_TIMEOUT_MS} the line diff falls back to the
 * package's coarser match (still correct, possibly not minimal — more lines may
 * show as changed). Sides over {@link DIFF_MAX_LINES} are not drawn at all
 * (the view says so); if both are drawable but somehow exceed the encodable
 * range, the package's own diff is used.
 */
export function lineDiff(a: string, b: string): readonly Change[] {
  const la = splitLines(a);
  const lb = splitLines(b);
  const enc = encodeLines(la, lb);
  if (enc === null) return diff(a, b, { scanLimit: REFINE_SCAN_LIMIT });
  const [ea, eb] = enc;

  // Character offset where line i starts (offsets[n] = text length).
  const offsets = (lines: string[]): number[] => {
    const o = [0];
    for (const l of lines) o.push(o[o.length - 1] + l.length);
    return o;
  };
  const oa = offsets(la);
  const ob = offsets(lb);

  const out: Change[] = [];
  for (const c of diff(ea, eb, { timeout: LINE_DIFF_TIMEOUT_MS })) {
    const fromA = oa[c.fromA];
    const toA = oa[c.toA];
    const fromB = ob[c.fromB];
    const toB = ob[c.toB];
    if (fromA === toA || fromB === toB) {
      out.push(new Change(fromA, toA, fromB, toB));
      continue;
    }
    for (const r of diff(a.slice(fromA, toA), b.slice(fromB, toB), { scanLimit: REFINE_SCAN_LIMIT })) {
      out.push(new Change(r.fromA + fromA, r.toA + fromA, r.fromB + fromB, r.toB + fromB));
    }
  }
  return out;
}
