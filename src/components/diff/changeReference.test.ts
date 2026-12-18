/**
 * The reference "이 변경에 대해 묻기" fills into a session's input (T05): it
 * names the change (its id — a branch's from the real ends, with its base),
 * the place (`file:lines`, or fragment lines for a timeline edit), and an
 * excerpt capped in size that says when it was cut. It carries no question, and
 * whatever bytes the excerpt holds, the paste it becomes cannot end early or
 * submit.
 */
import { describe, expect, it } from "vitest";
import {
  EXCERPT_MAX_BYTES,
  EXCERPT_MAX_LINES,
  capExcerpt,
  changeReference,
  terminalSafe,
  type ReferenceSource,
  type ReferencedEdit,
} from "./changeReference";
import { bracketedPaste } from "../../state/promptRefine";
import type { CompareList } from "./compare";

const S = "11111111-2222-3333-4444-555555555555";
const H = "a".repeat(40);
const P = "b".repeat(40);
const text = (t: string) => ({ kind: "text" as const, text: t });

const edit = (over: Partial<ReferencedEdit> = {}): ReferencedEdit => ({
  changeId: `${S}:toolu_1`,
  tool: "Edit",
  path: "src/a.ts",
  order: 2,
  fragment: 1,
  fragments: 1,
  agent: null,
  agentLabel: null,
  ...over,
});

const item = (body: Extract<ReferenceSource, { kind: "timeline" }>["body"], e = edit()): ReferenceSource => ({
  kind: "timeline",
  scope: { kind: "item", session: S, toolCallId: "toolu_1" },
  edit: e,
  body,
});

const worktreeList: CompareList = {
  left: { kind: "commit", hash: H },
  right: { kind: "worktree" },
  base_ref: null,
  files: [],
};

const git = (over: Partial<Extract<ReferenceSource, { kind: "git" }>> = {}): ReferenceSource => ({
  kind: "git",
  root: "/r",
  scope: { kind: "worktree" },
  list: worktreeList,
  file: { path: "src/a.ts", old_path: null, status: "M" },
  branch: null,
  pair: { left: text("one\ntwo\nthree\n"), right: text("one\nTWO\nthree\nfour\n") },
  ...over,
});

describe("each scope names its change", () => {
  it("a timeline item: its <session>:<tool_call_id>, the file, and that lines are the fragment's", () => {
    const r = changeReference(item({ oldText: "x = 1\n", newText: "x = 2\n" }), null);
    expect(r).toBe(
      [
        "[변경 참조]",
        `변경 id: ${S}:toolu_1`,
        "범위: 타임라인 수정 항목 — Edit",
        "파일: src/a.ts",
        "줄 번호: 이 수정 조각 안의 줄입니다 — 파일의 줄 번호가 아닙니다",
        "```diff",
        "@@ 이전 1 → 이후 1 @@",
        "-x = 1",
        "+x = 2",
        "```",
        "",
        "",
      ].join("\n"),
    );
    // Never a file:line for a fragment.
    expect(r).not.toMatch(/src\/a\.ts:\d/);
  });

  it("a turn's edit: its own id, its place in the turn, the turn id, and the subagent that made it", () => {
    const r = changeReference(
      {
        kind: "timeline",
        scope: { kind: "turn", session: S, turn: 7 },
        edit: edit({ agent: "agent-9", agentLabel: "리팩터", fragments: 3, fragment: 2, tool: "MultiEdit" }),
        body: { oldText: "a\n", newText: "b\n" },
      },
      null,
    );
    expect(r).toContain(`변경 id: ${S}:toolu_1\n`);
    expect(r).toContain(`범위: 턴 7 의 수정 2번째 (턴 id turn:${S}:7) — MultiEdit\n`);
    expect(r).toContain("서브에이전트 리팩터 (agent-9) 가 한 수정\n");
    expect(r).toContain("파일: src/a.ts (이 호출의 조각 2/3)\n");
  });

  it("a Write: says there is no prior text, every line is an addition", () => {
    const r = changeReference(item({ oldText: null, newText: "l1\nl2\n" }, edit({ tool: "Write" })), null);
    expect(r).toContain("이전 내용: 기록에 없음");
    expect(r).toContain("@@ 이전 없음 → 이후 1–2 @@\n+l1\n+l2\n");
  });

  it("uncommitted work: worktree id, HEAD's short hash, file:lines of the after side", () => {
    const r = changeReference(git(), null);
    expect(r).toBe(
      [
        "[변경 참조]",
        "변경 id: worktree:/r",
        `범위: 미커밋 변경 (HEAD ${H.slice(0, 8)} ↔ 작업트리) · 저장소 /r`,
        "위치: src/a.ts:2–4 (이후 = 작업트리 의 줄 · 바뀐 곳 2군데)",
        "```diff",
        "@@ 이전 2 → 이후 2 @@",
        "-two",
        "+TWO",
        "@@ 이전 없음 → 이후 4 @@",
        "+four",
        "```",
        "",
        "",
      ].join("\n"),
    );
  });

  it("a commit: its id and short hash, the parent's short hash", () => {
    const r = changeReference(
      git({
        scope: { kind: "commit", hash: H },
        list: { left: { kind: "commit", hash: P }, right: { kind: "commit", hash: H }, base_ref: null, files: [] },
      }),
      null,
    );
    expect(r).toContain(`변경 id: commit:/r:${H}\n`);
    expect(r).toContain(`범위: 커밋 ${H.slice(0, 8)} (부모 ${P.slice(0, 8)} ↔ ${H.slice(0, 8)}) · 저장소 /r\n`);
    expect(r).toContain(`위치: src/a.ts:2–4 (이후 = ${H.slice(0, 8)} 의 줄`);
  });

  it("a branch: its id is range:<root>:<merge-base>..<HEAD> with the answer's full hashes, plus the real base and both short hashes — never @{base}", () => {
    const r = changeReference(
      git({
        scope: { kind: "branch" },
        branch: "feature/x",
        list: {
          left: { kind: "commit", hash: P },
          right: { kind: "commit", hash: H },
          base_ref: { name: "origin/main", hash: "c".repeat(40) },
          files: [],
        },
      }),
      null,
    );
    expect(r).toContain(
      `범위: 브랜치 feature/x — origin/main 대비 · merge-base ${P.slice(0, 8)}..HEAD ${H.slice(0, 8)} · 저장소 /r\n`,
    );
    expect(r).toContain(`변경 id: range:/r:${P}..${H}\n`);
    expect(r).not.toContain("@{base}");
  });

  it("a branch whose end is not a commit (no merge-base / no HEAD) has no id, and says why — never a made-up range", () => {
    for (const [left, right] of [
      [{ kind: "absent" as const }, { kind: "commit" as const, hash: H }],
      [{ kind: "commit" as const, hash: P }, { kind: "absent" as const }],
    ]) {
      const r = changeReference(
        git({ scope: { kind: "branch" }, branch: "feature/x", list: { left, right, base_ref: null, files: [] } }),
        null,
      );
      expect(r).toContain("변경 id: 없음 — 범위의 한쪽 끝(merge-base 또는 HEAD)이 커밋이 아니라 범위 id 를 만들 수 없습니다\n");
      expect(r).not.toContain("range:");
      expect(r).not.toContain("@{base}");
    }
  });

  it("a deleted file points at the before side's lines, a renamed file names both paths", () => {
    const del = changeReference(git({ pair: { left: text("x\ny\n"), right: { kind: "absent" } } }), null);
    expect(del).toContain(`위치: src/a.ts:1–2 (이전 = ${H.slice(0, 8)} 의 줄`);
    const ren = changeReference(git({ file: { path: "src/b.ts", old_path: "src/a.ts", status: "R" } }), null);
    expect(ren).toContain("이름 변경: src/a.ts → src/b.ts\n");
    expect(ren).toContain("위치: src/b.ts:2–4");
  });
});

describe("a selection narrows the reference to those lines", () => {
  it("git: the selected side's file:lines and the selected text", () => {
    const r = changeReference(git(), { side: "right", fromLine: 2, toLine: 3, text: "TWO\nthree" });
    expect(r).toContain("위치: src/a.ts:2–3 (선택 · 이후 = 작업트리 의 줄)\n```\nTWO\nthree\n```\n");
    expect(r).not.toContain("바뀐 곳");
  });

  it("git: a selection on the before side of a rename names the old path", () => {
    const r = changeReference(git({ file: { path: "src/b.ts", old_path: "src/a.ts", status: "R" } }), {
      side: "left",
      fromLine: 1,
      toLine: 1,
      text: "one",
    });
    expect(r).toContain(`위치: src/a.ts:1 (선택 · 이전 = ${H.slice(0, 8)} 의 줄)`);
  });

  it("timeline: fragment lines, not file lines", () => {
    const r = changeReference(item({ oldText: "a\n", newText: "b\nc\n" }), {
      side: "right",
      fromLine: 1,
      toLine: 2,
      text: "b\nc\n",
    });
    expect(r).toContain("선택: 이후 쪽 조각 안의 1–2줄\n```\nb\nc\n```\n");
    expect(r).not.toMatch(/src\/a\.ts:\d/);
  });
});

describe("no excerpt is never silent", () => {
  it("a deferred (big) edit not read yet: the address only, and says why", () => {
    const r = changeReference(item({ missing: "큰 수정이라 본문을 아직 읽지 않았습니다" }), null);
    expect(r).toContain(`변경 id: ${S}:toolu_1\n`);
    expect(r).toContain("발췌 없음 — 큰 수정이라 본문을 아직 읽지 않았습니다\n");
    expect(r).not.toContain("```");
  });

  it("git sides not loaded / binary / too large / identical each say so", () => {
    expect(changeReference(git({ pair: null }), null)).toContain("발췌 없음 — 내용을 아직 불러오지 못했습니다");
    expect(
      changeReference(git({ pair: { left: { kind: "binary", size: 3 }, right: text("x") } }), null),
    ).toContain("발췌 없음 — 이진 파일입니다");
    expect(
      changeReference(git({ pair: { left: { kind: "too_large", size: 9, limit: 8 }, right: text("x") } }), null),
    ).toContain("발췌 없음 — 파일이 너무 커서");
    expect(changeReference(git({ pair: { left: text("s\n"), right: text("s\n") } }), null)).toContain(
      "발췌 없음 — 두 쪽 내용이 같습니다",
    );
  });
});

describe("the excerpt is capped and says it was cut", () => {
  it(`more than ${EXCERPT_MAX_LINES} lines: keeps the first ones and says how many were left out`, () => {
    const many = Array.from({ length: 100 }, (_, i) => `line ${i}`);
    const out = capExcerpt(many);
    expect(out).toHaveLength(EXCERPT_MAX_LINES + 1);
    expect(out[EXCERPT_MAX_LINES]).toBe(`… (이하 ${100 - EXCERPT_MAX_LINES}줄 생략 — 파일을 직접 읽어 주세요)`);
  });

  it(`more than ${EXCERPT_MAX_BYTES} bytes: stops before the budget and says so`, () => {
    const wide = Array.from({ length: 10 }, () => "가".repeat(300)); // 900 bytes each
    const out = capExcerpt(wide);
    expect(out.slice(0, -1).join("\n").length).toBeLessThan(wide.join("\n").length);
    const kept = out.slice(0, -1);
    expect(new TextEncoder().encode(kept.join("\n")).length).toBeLessThanOrEqual(EXCERPT_MAX_BYTES);
    expect(out[out.length - 1]).toBe(`… (이하 ${10 - kept.length}줄 생략 — 파일을 직접 읽어 주세요)`);
  });

  it("one line over the whole budget is cut and says so", () => {
    const out = capExcerpt(["x".repeat(EXCERPT_MAX_BYTES * 2), "next"]);
    expect(out[0].endsWith(" … (긴 줄이라 잘랐습니다)")).toBe(true);
    expect(new TextEncoder().encode(`${out[0]}\n`).length).toBeLessThanOrEqual(EXCERPT_MAX_BYTES);
    expect(out[0].length).toBeGreaterThan(EXCERPT_MAX_BYTES / 2); // as much as fits, not a quarter
    expect(out[1]).toBe("… (이하 1줄 생략 — 파일을 직접 읽어 주세요)");
  });

  it("a changed line over the whole budget, after the @@ header, keeps its start within the budget and says it was cut", () => {
    for (const ch of ["y", "가", "😀"]) {
      const long = ch.repeat(EXCERPT_MAX_BYTES * 2);
      const r = changeReference(git({ pair: { left: text("old\n"), right: text(`${long}\n`) } }), null);
      const body = r.slice(r.indexOf("```diff\n") + 8, r.lastIndexOf("\n```"));
      const lines = body.split("\n");
      expect(lines[0]).toMatch(/^@@ /);
      expect(lines).toContain("-old");
      const cut = lines.find((l) => l.startsWith("+"))!;
      expect(cut, `${ch}: the changed line is there`).toMatch(new RegExp(`^\\+(${ch})+ … \\(긴 줄이라 잘랐습니다\\)$`, "u"));
      expect(cut.length).toBeGreaterThan(100); // its start, not a stub
      // Whole characters only (no lone surrogate, no replacement char), and the excerpt stays in the budget.
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|\uFFFD/.test(cut)).toBe(false);
      expect(new TextEncoder().encode(`${lines.join("\n")}\n`).length).toBeLessThanOrEqual(EXCERPT_MAX_BYTES);
    }
  });

  it("a timeline fragment whose one changed line is over the budget keeps its start too", () => {
    const r = changeReference(item({ oldText: "a\n", newText: `${"z".repeat(EXCERPT_MAX_BYTES * 3)}\n` }), null);
    expect(r).toMatch(/\n\+z+ … \(긴 줄이라 잘랐습니다\)\n/);
  });

  it("a big change in the reference is cut (end to end)", () => {
    const after = Array.from({ length: 500 }, (_, i) => `n${i}`).join("\n");
    const r = changeReference(git({ pair: { left: text(""), right: text(after) } }), null);
    expect(r).toMatch(/… \(이하 \d+줄 생략/);
    expect(r.split("\n").length).toBeLessThan(EXCERPT_MAX_LINES + 12);
  });

  it("a backtick fence inside the excerpt cannot close the reference's fence", () => {
    const r = changeReference(item({ oldText: "a\n", newText: "```\nb\n" }), null);
    expect(r).toContain("````diff\n");
    expect(r).toContain("+```\n");
    expect(r.trimEnd().endsWith("````")).toBe(true);
  });
});

describe("no question, and nothing in it can submit or break the paste", () => {
  it("carries no question of its own and ends on an empty line for the user's", () => {
    const r = changeReference(git(), null);
    expect(r.endsWith("```\n\n")).toBe(true);
    expect(r).not.toMatch(/설명해|알려줘|리뷰해|\?/);
  });

  it("control bytes in the file (ESC, paste end, CR, BEL, DEL, C1) become visible stand-ins", () => {
    const evil = "a\x1b[201~\rrm -rf\x07\x7f\x9b2J\x1b\x1b[201~[201~\r\n";
    const r = changeReference(item({ oldText: "", newText: evil }), null);
    expect(r).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
    expect(r).toContain("+a␛[201~");
    expect(terminalSafe("\x1b\r\x00\x7f\x85")).toBe("␛\n␀␡�");
  });

  it("through the fill path's bracketedPaste: one paste start, one paste end at the very end, no CR", () => {
    // A nested end sequence survives a single-pass strip ("\x1b[20" + "\x1b[201~" + "1~"
    // → "\x1b[201~") — the reference must not rely on it.
    const nested = "x\x1b[20\x1b[201~1~\ry";
    for (const body of [nested, "\x1b[201~\r\n", "plain"]) {
      const bytes = bracketedPaste(
        changeReference(git({ pair: { left: text(""), right: text(body) } }), {
          side: "right",
          fromLine: 1,
          toLine: 1,
          text: body,
        }),
      );
      expect(bytes.includes("\r")).toBe(false);
      expect(bytes.startsWith("\x1b[200~")).toBe(true);
      expect(bytes.endsWith("\x1b[201~")).toBe(true);
      expect(bytes.split("\x1b").length - 1).toBe(2); // the two paste markers, nothing else
    }
  });
});
