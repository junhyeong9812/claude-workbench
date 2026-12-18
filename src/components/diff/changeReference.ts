import type { GitScope, TimelineScope } from "../../state/reviewScope";
import type { CompareFile, CompareList, CompareRev, ComparePair } from "./compare";
import { lineHunks, splitLines, type LineHunk } from "./lineDiff";

/**
 * The reference a review tab's "이 변경에 대해 묻기" puts into a session's input
 * (T05): which change (its id — a branch's from the real ends — and its range),
 * where (`file:lines`), and an excerpt of what changed. Not a question — the
 * user types one after it and sends it themselves. Pure.
 */

/** Most excerpt lines (headers included). The agent can read the file itself;
 * the excerpt only has to say which place is meant. */
export const EXCERPT_MAX_LINES = 40;
/** Most excerpt bytes (UTF-8) — about a screen, so the reference never buries the prompt. */
export const EXCERPT_MAX_BYTES = 4 * 1024;

/** Lines the user selected in a diff view: which side, which lines (from 1), and the selected text. */
export interface DiffSelection {
  side: "left" | "right";
  fromLine: number;
  toLine: number;
  text: string;
}

/** The fields of a timeline row the reference names (`TimelineChange` has them). */
export interface ReferencedEdit {
  changeId: string;
  tool: string;
  path: string;
  order: number;
  fragment: number;
  fragments: number;
  agent: string | null;
  agentLabel: string | null;
}

/** What is referred to. */
export type ReferenceSource =
  | {
      kind: "timeline";
      scope: TimelineScope;
      edit: ReferencedEdit;
      /** The fragment's two strings, or why there are none (a big edit not read yet, …). */
      body: { oldText: string | null; newText: string } | { missing: string };
    }
  | {
      kind: "git";
      root: string;
      scope: GitScope;
      list: CompareList;
      file: CompareFile;
      /** Branch scope: the checked-out branch ("" = detached, null = unknown). */
      branch: string | null;
      /** The file's two sides; null = not loaded (loading or failed). */
      pair: ComparePair | null;
    };

/**
 * A one-line field (a path, a name, a label, a hash) with its line breaks and
 * tabs shown as visible stand-ins (␊ ␍ ␉) — else a file named `a\n변경 id: x`
 * would put a line of its own into the reference. {@link terminalSafe} keeps LF
 * and TAB (an excerpt is many lines); a one-line field must not.
 */
const one = (s: string): string => s.replace(/[\t\n\r]/g, (c) => String.fromCharCode(0x2400 + c.charCodeAt(0)));

const short = (h: string): string => one(h.slice(0, 8));

/** A pinned side in words. */
function revText(r: CompareRev): string {
  switch (r.kind) {
    case "commit":
      return short(r.hash);
    case "worktree":
      return "작업트리";
    case "index":
      return "인덱스";
    case "absent":
      return "없음";
  }
}

/** Lines i..j (from 0, end exclusive) as `3`, `3–5`, or `없음`. */
function span(from: number, to: number): string {
  if (to <= from) return "없음";
  return to - from === 1 ? `${from + 1}` : `${from + 1}–${to}`;
}

/** A line without its terminator. */
const bare = (l: string): string => l.replace(/\r?\n$/, "");

/** The changed lines of `a` → `b`, hunk by hunk (`-` before, `+` after), or null past the diff limit. */
function hunkLines(a: string, b: string): { lines: string[]; hunks: LineHunk[] } | null {
  const hunks = lineHunks(a, b);
  if (hunks === null) return null;
  const la = splitLines(a);
  const lb = splitLines(b);
  const lines: string[] = [];
  for (const h of hunks) {
    lines.push(`@@ 이전 ${span(h.fromA, h.toA)} → 이후 ${span(h.fromB, h.toB)} @@`);
    for (let i = h.fromA; i < h.toA; i++) lines.push(`-${bare(la[i])}`);
    for (let i = h.fromB; i < h.toB; i++) lines.push(`+${bare(lb[i])}`);
  }
  return { lines, hunks };
}

const utf8 = (s: string): number => new TextEncoder().encode(s).length;

const CUT_NOTE = " … (긴 줄이라 잘랐습니다)";

/** The longest start of `l` (whole characters — `for…of` walks code points, so
 * UTF-8 sequences and surrogate pairs stay whole) of at most `max` UTF-8 bytes. */
function utf8Prefix(l: string, max: number): string {
  let out = "";
  let bytes = 0;
  for (const ch of l) {
    const b = utf8(ch);
    if (bytes + b > max) break;
    out += ch;
    bytes += b;
  }
  return out;
}

/**
 * At most {@link EXCERPT_MAX_LINES} lines and {@link EXCERPT_MAX_BYTES} bytes of
 * `lines`, and — when that is not all of them — a line saying how many were left
 * out. A line longer than the whole budget (it could never fit) is not dropped —
 * a diff's one long changed line would vanish behind its `@@` header — but cut
 * to what is left of the budget, and says so.
 */
export function capExcerpt(lines: readonly string[]): string[] {
  const out: string[] = [];
  let bytes = 0;
  for (const l of lines) {
    if (out.length >= EXCERPT_MAX_LINES) break;
    const b = utf8(l) + 1;
    if (bytes + b > EXCERPT_MAX_BYTES) {
      if (b > EXCERPT_MAX_BYTES) {
        const cut = utf8Prefix(l, EXCERPT_MAX_BYTES - bytes - 1 - utf8(CUT_NOTE));
        if (cut) out.push(`${cut}${CUT_NOTE}`);
      }
      break;
    }
    out.push(l);
    bytes += b;
  }
  const dropped = lines.length - out.length;
  if (dropped > 0) out.push(`… (이하 ${dropped}줄 생략 — 파일을 직접 읽어 주세요)`);
  return out;
}

/** A code fence longer than any backtick run in `body`, so the excerpt cannot close it. */
function fence(body: string): string {
  let longest = 0;
  for (const m of body.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

/** The excerpt block: capped lines in a fence (`lang` on the opening fence). */
function excerptBlock(lines: readonly string[], lang = ""): string[] {
  const capped = capExcerpt(lines);
  const f = fence(capped.join("\n"));
  return [`${f}${lang}`, ...capped, f];
}

/**
 * Make `text` safe to put inside a bracketed paste: every control character
 * except newline and tab becomes a visible stand-in (C0 → its Control Pictures
 * glyph ␛ ␍ …, DEL → ␡, C1 → �), CRLF and lone CR become a newline. File
 * contents are untrusted bytes — an ESC could end the paste (`ESC[201~`) or start
 * a key sequence, and a CR is the submit key; after this none is left, so no
 * sequence can form from what remains.
 */
export function terminalSafe(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (c) => {
    const code = c.charCodeAt(0);
    if (code < 0x20) return String.fromCharCode(0x2400 + code);
    return code === 0x7f ? "␡" : "�";
  });
}

/** The selected lines as excerpt lines (the selection's text, its terminator dropped). */
const selectionLines = (sel: DiffSelection): string[] => splitLines(sel.text).map(bare);

/** The reference text for `src` (and the user's selection in its diff, if any). Pure. */
export function changeReference(src: ReferenceSource, selection: DiffSelection | null): string {
  const out = src.kind === "timeline" ? timelineLines(src, selection) : gitLines(src, selection);
  // Ends with an empty line: the cursor waits for the user's question.
  return terminalSafe(`[변경 참조]\n${out.join("\n")}\n\n`);
}

function timelineLines(
  src: Extract<ReferenceSource, { kind: "timeline" }>,
  selection: DiffSelection | null,
): string[] {
  const { scope, edit, body } = src;
  const lines = [`변경 id: ${one(edit.changeId)}`];
  lines.push(
    scope.kind === "turn"
      ? `범위: 턴 ${scope.turn} 의 수정 ${edit.order}번째 (턴 id turn:${one(scope.session)}:${scope.turn}) — ${one(edit.tool)}`
      : `범위: 타임라인 수정 항목 — ${one(edit.tool)}`,
  );
  if (edit.agent) lines.push(`서브에이전트 ${one(edit.agentLabel ?? edit.agent)} (${one(edit.agent)}) 가 한 수정`);
  lines.push(`파일: ${one(edit.path)}${edit.fragments > 1 ? ` (이 호출의 조각 ${edit.fragment}/${edit.fragments})` : ""}`);
  lines.push("줄 번호: 이 수정 조각 안의 줄입니다 — 파일의 줄 번호가 아닙니다");
  if ("missing" in body) {
    lines.push(`발췌 없음 — ${one(body.missing)}`);
    return lines;
  }
  if (selection) {
    const side = selection.side === "left" ? "이전" : "이후";
    lines.push(`선택: ${side} 쪽 조각 안의 ${span(selection.fromLine - 1, selection.toLine)}줄`);
    lines.push(...excerptBlock(selectionLines(selection)));
    return lines;
  }
  const got = hunkLines(body.oldText ?? "", body.newText);
  if (!got) {
    lines.push("발췌 없음 — 조각이 너무 커서 바뀐 줄을 세지 않았습니다");
    return lines;
  }
  if (body.oldText == null) lines.push("이전 내용: 기록에 없음 (Write 가 쓴 전체 내용과 빈 쪽을 견줍니다)");
  lines.push(...excerptBlock(got.lines, "diff"));
  return lines;
}

function gitLines(src: Extract<ReferenceSource, { kind: "git" }>, selection: DiffSelection | null): string[] {
  const { scope, list, pair } = src;
  const root = one(src.root);
  const file = { path: one(src.file.path), old_path: src.file.old_path == null ? null : one(src.file.old_path) };
  const lines: string[] = [];
  const left = revText(list.left);
  const right = revText(list.right);
  switch (scope.kind) {
    case "worktree":
      lines.push(`변경 id: worktree:${root}`);
      lines.push(`범위: 미커밋 변경 (HEAD ${left} ↔ 작업트리) · 저장소 ${root}`);
      break;
    case "commit":
      lines.push(`변경 id: commit:${root}:${one(scope.hash)}`);
      lines.push(`범위: 커밋 ${short(scope.hash)} (부모 ${left} ↔ ${right}) · 저장소 ${root}`);
      break;
    case "branch": {
      // Not the tab id's `@{base}` — a placeholder git does not know. The range
      // id is built from the answer's full hashes (spec §0 `range:<root>:<base>..<head>`);
      // with an end that is not a commit there is no id to give.
      lines.push(
        list.left.kind === "commit" && list.right.kind === "commit"
          ? `변경 id: range:${root}:${one(list.left.hash)}..${one(list.right.hash)}`
          : "변경 id: 없음 — 범위의 한쪽 끝(merge-base 또는 HEAD)이 커밋이 아니라 범위 id 를 만들 수 없습니다",
      );
      const base = list.base_ref ? one(list.base_ref.name) : "기준 브랜치(알 수 없음)";
      const branch = src.branch ? `브랜치 ${one(src.branch)}` : "현재 HEAD";
      lines.push(`범위: ${branch} — ${base} 대비 · merge-base ${left}..HEAD ${right} · 저장소 ${root}`);
      break;
    }
  }
  if (file.old_path) lines.push(`이름 변경: ${file.old_path} → ${file.path}`);
  const sideLabel = (side: "left" | "right") => (side === "left" ? `이전 = ${left}` : `이후 = ${right}`);
  if (selection) {
    const path = selection.side === "left" ? (file.old_path ?? file.path) : file.path;
    lines.push(
      `위치: ${path}:${span(selection.fromLine - 1, selection.toLine)} (선택 · ${sideLabel(selection.side)} 의 줄)`,
    );
    lines.push(...excerptBlock(selectionLines(selection)));
    return lines;
  }
  const noExcerpt = (why: string) => {
    lines.push(`파일: ${file.path}`);
    lines.push(`발췌 없음 — ${why}`);
    return lines;
  };
  if (!pair) return noExcerpt("내용을 아직 불러오지 못했습니다(불러오는 중이거나 실패)");
  if (pair.left.kind === "binary" || pair.right.kind === "binary") return noExcerpt("이진 파일입니다");
  if (pair.left.kind === "too_large" || pair.right.kind === "too_large")
    return noExcerpt("파일이 너무 커서 불러오지 않았습니다");
  const a = pair.left.kind === "text" ? pair.left.text : "";
  const b = pair.right.kind === "text" ? pair.right.text : "";
  const got = hunkLines(a, b);
  if (!got) return noExcerpt("파일이 너무 커서 바뀐 줄을 세지 않았습니다");
  if (got.hunks.length === 0) return noExcerpt("두 쪽 내용이 같습니다(바뀐 줄 없음)");
  // The span of the change, on the after side — or the before side when the
  // file is gone after. A pure deletion marks the line it follows.
  const onLeft = pair.right.kind === "absent";
  let from = Infinity;
  let to = 0;
  for (const h of got.hunks) {
    const [f, t] = onLeft ? [h.fromA, h.toA] : [h.fromB, h.toB];
    from = Math.min(from, t > f ? f : Math.max(f - 1, 0));
    to = Math.max(to, t > f ? t : Math.max(f, 1));
  }
  const path = onLeft ? (file.old_path ?? file.path) : file.path;
  lines.push(
    `위치: ${path}:${span(from, to)} (${sideLabel(onLeft ? "left" : "right")} 의 줄 · 바뀐 곳 ${got.hunks.length}군데)`,
  );
  lines.push(...excerptBlock(got.lines, "diff"));
  return lines;
}
