/**
 * Whether the Claude terminal needs the WebKitGTK Hangul/CJK IME workaround
 * (send `compositionend.data` ourselves, drop every non-ASCII `onData`).
 *
 * Measured on WebKitGTK (Linux): xterm's `onData` emits duplicate/cumulative
 * chunks for composed text ("로", "로젝", "로젝트"), so the workaround is needed.
 *
 * On macOS the IME events differ (see `replacementToPty` and the macOS path in
 * ClaudeTermPanel): a jamo can arrive as `insertText` with no `compositionend`,
 * so the GTK rule would drop it.
 */
export function needsGtkImeWorkaround(userAgent: string): boolean {
  return !/Macintosh|Mac OS X/.test(userAgent);
}

/**
 * Turn one IME *replacement* edit of xterm's hidden textarea into the bytes the
 * PTY needs: a DEL per removed character, then the inserted text.
 *
 * Measured in the macOS app (Tauri WKWebView, 2-Set Korean): unlike Safari the
 * IME fires **no composition events**. The first jamo arrives as `insertText`
 * (xterm forwards it via `onData`), and every later key that grows the syllable
 * arrives as `insertReplacementText` that swaps the last character
 * (`ㅇ` → `아`, `녀` → `녕`, `핫` → `하` + `세`). xterm ignores
 * `insertReplacementText`, so only the first jamo of each syllable reached the
 * PTY. `before`/`after` are the textarea value around that one edit; the
 * changed span is what lies between their common prefix and common suffix.
 * Returns `""` when nothing changed (the IME also "replaces" a character with
 * itself when it commits a syllable).
 */
export function replacementToPty(before: string, after: string): string {
  const a = Array.from(before);
  const b = Array.from(after);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const removed = a.length - p - s;
  const inserted = b.slice(p, b.length - s).join("");
  return "\x7f".repeat(removed) + inserted;
}

/** Whether `s` contains any character outside 7-bit ASCII. */
export function hasNonAscii(s: string): boolean {
  for (const ch of s) if ((ch.codePointAt(0) ?? 0) > 0x7f) return true;
  return false;
}
