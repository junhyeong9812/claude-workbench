/**
 * The viewer's JSON 뷰모드 — the file's JSON re-indented for reading (the file
 * itself is never changed). `v` switches back to the original text.
 */

/** A `.json` file (case ignored). `.jsonc` / `.json5` / `.jsonl` / `.ndjson` are
 * not JSON (comments, trailing commas, one value per line) and stay raw-only. */
export const isJsonPath = (path: string): boolean => /\.json$/i.test(path);

/**
 * Most lines the re-indented text may have — the same line budget as the diff
 * view (`DIFF_MAX_LINES`). Indenting multiplies lines (a one-line 5 MB file can
 * become hundreds of thousands), so the cap is on the result, not on the input.
 */
export const JSON_VIEW_MAX_LINES = 30_000;

export type JsonView =
  /** `exact` — every token reads the same as in the original (only whitespace
   * moved). False when re-serializing changed how something is written. */
  | { ok: true; text: string; exact: boolean }
  /** One line saying why the original is shown instead. */
  | { ok: false; reason: string };

/**
 * The original text with the whitespace outside strings removed — what
 * `JSON.stringify` of the parsed value equals when re-serializing changed
 * nothing but layout. Only called on text that already parsed as JSON.
 */
function stripLayout(src: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inString) {
      out += c;
      if (c === "\\") out += src[++i];
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c !== " " && c !== "\t" && c !== "\n" && c !== "\r") {
      out += c;
    }
  }
  return out;
}

/**
 * JSON text → 2-space indented text, or why not. Re-serializing goes through
 * JavaScript values, which can write a value differently from the file: an
 * integer past 2^53 loses digits, `1.0` / `1e3` become `1` / `1000`, a `\u`
 * escape becomes the character, a duplicate key keeps only its last value, and
 * integer-like keys move to the front. `exact` is false whenever any of that
 * happened (the compact re-serialization differs from the original minus its
 * whitespace), so the view can say the original is the one to trust.
 */
export function formatJson(src: string, maxLines = JSON_VIEW_MAX_LINES): JsonView {
  let value: unknown;
  try {
    value = JSON.parse(src);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim();
    return { ok: false, reason: `JSON 으로 읽을 수 없어 원문을 보입니다 — ${msg}` };
  }
  const text = JSON.stringify(value, null, 2);
  let lines = 1;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lines++;
  if (lines > maxLines)
    return {
      ok: false,
      reason:
        `들여쓰면 ${lines.toLocaleString()}줄 — 상한 ${maxLines.toLocaleString()}줄을 넘어 ` +
        `원문을 보입니다`,
    };
  return { ok: true, text, exact: JSON.stringify(value) === stripLayout(src) };
}
