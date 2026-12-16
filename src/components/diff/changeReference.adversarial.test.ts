/**
 * The reference "이 변경에 대해 묻기" fills is built from untrusted bytes — file
 * contents, but also paths, session and agent names, branch names. Whatever they
 * hold, the bytes the fill path writes (`bracketedPaste(changeReference(…))`)
 * must be one paste that cannot end early and cannot submit: no CR, ESC only in
 * the two paste markers, the end marker once and last. Checked here with chosen
 * hostile inputs, field by field, and with generated ones. Also the excerpt's
 * cap at its exact edge, and the parts of the reference the spec names for each
 * scope.
 */
import { describe, expect, it } from "vitest";
import {
  EXCERPT_MAX_BYTES,
  EXCERPT_MAX_LINES,
  capExcerpt,
  changeReference,
  type DiffSelection,
  type ReferenceSource,
  type ReferencedEdit,
} from "./changeReference";
import { bracketedPaste } from "../../state/promptRefine";
import type { CompareList } from "./compare";

const ESC = "\x1b";
const START = `${ESC}[200~`;
const END = `${ESC}[201~`;
const S = "11111111-2222-3333-4444-555555555555";
const H = "a".repeat(40);
const P = "b".repeat(40);
const text = (t: string) => ({ kind: "text" as const, text: t });

/** C0 (but LF and TAB), DEL, C1 — what must not reach the paste body raw. */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

/** The paste the session receives is safe: asserts every property, says which broke. */
function expectSafePaste(reference: string) {
  const bytes = bracketedPaste(reference);
  expect(bytes.includes("\r"), "no CR anywhere").toBe(false);
  expect(bytes.startsWith(START), "starts with the paste start").toBe(true);
  expect(bytes.endsWith(END), "ends with the paste end").toBe(true);
  expect(bytes.indexOf(END), "the paste end appears once, at the very end").toBe(bytes.length - END.length);
  expect(bytes.split(ESC).length - 1, "ESC only in the two markers").toBe(2);
  const body = bytes.slice(START.length, -END.length);
  expect(CONTROL.test(body), `no control byte in the body: ${JSON.stringify(body.match(CONTROL))}`).toBe(false);
  // The reference itself carries no control byte either (the fill path must not be what saves it).
  expect(CONTROL.test(reference)).toBe(false);
  expect(reference.includes(ESC)).toBe(false);
  return bytes;
}

const edit = (over: Partial<ReferencedEdit> = {}): ReferencedEdit => ({
  changeId: `${S}:toolu_1`,
  tool: "Edit",
  path: "src/a.ts",
  order: 1,
  fragment: 1,
  fragments: 1,
  agent: null,
  agentLabel: null,
  ...over,
});

const worktreeList: CompareList = { left: { kind: "commit", hash: H }, right: { kind: "worktree" }, base_ref: null, files: [] };

const git = (over: Partial<Extract<ReferenceSource, { kind: "git" }>> = {}): ReferenceSource => ({
  kind: "git",
  root: "/r",
  scope: { kind: "worktree" },
  list: worktreeList,
  file: { path: "src/a.ts", old_path: null, status: "M" },
  branch: null,
  pair: { left: text("one\n"), right: text("ONE\n") },
  ...over,
});

const HOSTILE: [string, string][] = [
  ["nested paste end", "x\x1b[20\x1b[201~1~y"],
  ["doubly nested paste end", "\x1b[2\x1b[20\x1b[201~1~01~"],
  ["paste start inside", "\x1b[200~inner\x1b[201~"],
  ["broken-up ESC", "\x1b\x1b[\x1b[2\x1b[201"],
  ["lone CR", "a\rb"],
  ["CRLF", "a\r\nb\r\n"],
  ["CR at the very end", "submit me\r"],
  ["C1 CSI (0x9b) end", "\x9b201~\r"],
  ["C1 NEL / ST / OSC", "\x85\x9c\x9d0;title\x07"],
  ["NUL BEL BS DEL", "\x00\x07\x08\x7f"],
  ["line/paragraph separators", "a b c"],
  ["ESC + CR (meta-enter)", "\x1b\r"],
  ["backtick fence", "```\n````\nend"],
];

describe("each hostile byte string, through the whole fill path, stays one unsendable paste", () => {
  for (const [name, evil] of HOSTILE) {
    it(`file content: ${name}`, () => {
      expectSafePaste(changeReference(git({ pair: { left: text(evil), right: text(`${evil}\n+`) } }), null));
      expectSafePaste(changeReference({ kind: "timeline", scope: { kind: "item", session: S, toolCallId: "t" }, edit: edit(), body: { oldText: evil, newText: `${evil}!` } }, null));
    });
    it(`selected text: ${name}`, () => {
      const sel: DiffSelection = { side: "right", fromLine: 1, toLine: 2, text: evil };
      expectSafePaste(changeReference(git(), sel));
    });
  }

  it("a very long single line (no newline at all) is cut and still safe", () => {
    const long = "\x1b[201~\r".repeat(20_000);
    const r = changeReference(git({ pair: { left: text(""), right: text(long) } }), null);
    expectSafePaste(r);
    // In a diff the hunk header comes first; the long line after it is still cut, not left out.
    expect(r).toContain("(긴 줄이라 잘랐습니다)");
    expect(r).toMatch(/\n\+␛\[201~/);
    expect(new TextEncoder().encode(r).length).toBeLessThan(EXCERPT_MAX_BYTES * 2);
    // Selected, it is the first line: cut, and said.
    const s = changeReference(git(), { side: "right", fromLine: 1, toLine: 1, text: long });
    expectSafePaste(s);
    expect(s).toContain("(긴 줄이라 잘랐습니다)");
    expect(new TextEncoder().encode(s).length).toBeLessThan(EXCERPT_MAX_BYTES * 2);
  });
});

describe("every field of the reference — not just the excerpt — goes through the same cleaning", () => {
  const EVIL = "Z\x1b[201~\r\x9b\x07Z";
  const SHOWN = "Z␛[201~\n�␇Z"; // what each field must read as in the reference

  const timeline = (over: Partial<ReferencedEdit>, session = S, turn = false): ReferenceSource => ({
    kind: "timeline",
    scope: turn ? { kind: "turn", session, turn: 4 } : { kind: "item", session, toolCallId: "t" },
    edit: edit(over),
    body: { oldText: "a\n", newText: "b\n" },
  });

  const cases: [string, string][] = [
    ["timeline change id", changeReference(timeline({ changeId: EVIL }), null)],
    ["timeline tool", changeReference(timeline({ tool: EVIL }), null)],
    ["timeline path", changeReference(timeline({ path: EVIL }), null)],
    ["subagent id", changeReference(timeline({ agent: EVIL }), null)],
    ["subagent description (agent_label)", changeReference(timeline({ agent: "a1", agentLabel: EVIL }), null)],
    ["turn scope session", changeReference(timeline({}, EVIL, true), null)],
    [
      "missing-body reason",
      changeReference({ ...(timeline({}) as Extract<ReferenceSource, { kind: "timeline" }>), body: { missing: EVIL } }, null),
    ],
    ["git root", changeReference(git({ root: EVIL }), null)],
    ["git file path", changeReference(git({ file: { path: EVIL, old_path: null, status: "M" } }), null)],
    ["git old path (rename)", changeReference(git({ file: { path: "b", old_path: EVIL, status: "R" } }), null)],
    [
      "branch name",
      changeReference(
        git({ scope: { kind: "branch" }, branch: EVIL, list: { left: { kind: "commit", hash: P }, right: { kind: "commit", hash: H }, base_ref: null, files: [] } }),
        null,
      ),
    ],
    [
      "base branch name",
      changeReference(
        git({
          scope: { kind: "branch" },
          branch: "f",
          list: { left: { kind: "commit", hash: P }, right: { kind: "commit", hash: H }, base_ref: { name: EVIL, hash: P }, files: [] },
        }),
        null,
      ),
    ],
    ["commit hash in the id", changeReference(git({ scope: { kind: "commit", hash: EVIL } }), null)],
    ["selected text", changeReference(git(), { side: "left", fromLine: 1, toLine: 1, text: EVIL })],
  ];

  for (const [field, r] of cases) {
    it(`${field}: reaches the reference only as visible stand-ins`, () => {
      expectSafePaste(r);
      // The field is there (not dropped), in its visible form.
      expect(r.includes(SHOWN) || r.includes("Z␛[201~"), `field shown: ${JSON.stringify(r)}`).toBe(true);
    });
  }
});

describe("a one-line field (path, name, label, hash) cannot make a line of its own", () => {
  // A file named like this would otherwise put a fake `변경 id:` line in the reference.
  const FAKE = "x.ts\n변경 id: fake\r\n파일: other\rY\tZ";
  const SHOWN = "x.ts␊변경 id: fake␍␊파일: other␍Y␉Z";
  const timeline = (over: Partial<ReferencedEdit>, session = S, turn = false): ReferenceSource => ({
    kind: "timeline",
    scope: turn ? { kind: "turn", session, turn: 4 } : { kind: "item", session, toolCallId: "t" },
    edit: edit(over),
    body: { oldText: "a\n", newText: "b\n" },
  });
  const branch = (b: string | null, base: string) =>
    git({ scope: { kind: "branch" }, branch: b, list: { left: { kind: "commit", hash: P }, right: { kind: "commit", hash: H }, base_ref: { name: base, hash: P }, files: [] } });
  const cases: [string, string][] = [
    ["timeline change id", changeReference(timeline({ changeId: FAKE }), null)],
    ["timeline tool", changeReference(timeline({ tool: FAKE }), null)],
    ["timeline path", changeReference(timeline({ path: FAKE }), null)],
    ["subagent id", changeReference(timeline({ agent: FAKE }), null)],
    ["subagent label", changeReference(timeline({ agent: "a1", agentLabel: FAKE }), null)],
    ["turn scope session", changeReference(timeline({}, FAKE, true), null)],
    ["missing-body reason", changeReference({ ...(timeline({}) as Extract<ReferenceSource, { kind: "timeline" }>), body: { missing: FAKE } }, null)],
    ["git root", changeReference(git({ root: FAKE }), null)],
    ["git file path", changeReference(git({ file: { path: FAKE, old_path: null, status: "M" } }), null)],
    ["git file path (selection)", changeReference(git({ file: { path: FAKE, old_path: null, status: "M" } }), { side: "right", fromLine: 1, toLine: 1, text: "ONE" })],
    ["git file path (no excerpt)", changeReference(git({ file: { path: FAKE, old_path: null, status: "M" }, pair: null }), null)],
    ["git old path", changeReference(git({ file: { path: "b", old_path: FAKE, status: "R" } }), null)],
    ["branch name", changeReference(branch(FAKE, "main"), null)],
    ["base branch name", changeReference(branch("f", FAKE), null)],
    ["commit hash", changeReference(git({ scope: { kind: "commit", hash: FAKE } }), null)],
    ["range end hash", changeReference(git({ scope: { kind: "branch" }, branch: "f", list: { left: { kind: "commit", hash: FAKE }, right: { kind: "commit", hash: H }, base_ref: null, files: [] } }), null)],
  ];
  for (const [field, r] of cases) {
    it(`${field}: its CR/LF/TAB are shown, and the reference keeps exactly one id line`, () => {
      expectSafePaste(r);
      const lines = r.split("\n");
      expect(lines.filter((l) => l.startsWith("변경 id:")), r).toHaveLength(1);
      expect(lines.some((l) => l.startsWith("파일: other")), r).toBe(false);
      expect(r.includes("\t"), "no raw TAB from a one-line field").toBe(false);
      // Shown in full where it fits, else at least its start (a short hash, a cut).
      expect(r.includes(SHOWN) || r.includes("x.ts␊"), r).toBe(true);
    });
  }

  it("the excerpt and the selected text keep their line breaks and tabs", () => {
    const r = changeReference(git({ pair: { left: text("a\n"), right: text("a\n\tb\n") } }), null);
    expect(r).toContain("+\tb\n");
    const s = changeReference(git(), { side: "right", fromLine: 1, toLine: 2, text: "one\n\ttwo" });
    expect(s).toContain("```\none\n\ttwo\n```");
  });
});

/** A small seeded generator (mulberry32) — the same strings every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pieces weighted toward what can form a sequence or a key. */
const PIECES = [
  "\x1b", "[", "2", "0", "1", "~", "\x1b[201~", "\x1b[200~", "\x1b[20", "1~",
  "\r", "\n", "\r\n", "\t", "\x9b", "\x85", "\x00", "\x07", "\x08", "\x7f", "\x1f",
  " ", " ", "`", "```", "a", "가", "😀", " ", "/", ":", "?",
];

function hostile(next: () => number, maxPieces = 40): string {
  const n = Math.floor(next() * maxPieces);
  let s = "";
  for (let i = 0; i < n; i++) {
    // Mostly pieces, sometimes any code unit 0..0xff.
    s += next() < 0.85 ? PIECES[Math.floor(next() * PIECES.length)] : String.fromCharCode(Math.floor(next() * 256));
  }
  return s;
}

describe("generated hostile inputs (property): the paste is always one, unsendable", () => {
  it("1500 references over every scope, field and selection", () => {
    const next = rng(0x7e5705);
    for (let i = 0; i < 1500; i++) {
      const h = () => hostile(next);
      const pick = Math.floor(next() * 6);
      const sel: DiffSelection | null =
        next() < 0.4 ? { side: next() < 0.5 ? "left" : "right", fromLine: 1, toLine: 1 + Math.floor(next() * 5), text: h() } : null;
      let src: ReferenceSource;
      if (pick <= 1) {
        src = {
          kind: "timeline",
          scope: pick === 0 ? { kind: "item", session: h(), toolCallId: h() } : { kind: "turn", session: h(), turn: i },
          edit: edit({ changeId: h(), tool: h(), path: h(), agent: next() < 0.5 ? h() : null, agentLabel: next() < 0.5 ? h() : null, fragments: 1 + (i % 3) }),
          body: next() < 0.1 ? { missing: h() } : { oldText: next() < 0.3 ? null : h(), newText: h() },
        };
      } else {
        const scope = pick === 2 ? { kind: "worktree" as const } : pick === 3 ? { kind: "commit" as const, hash: h() } : { kind: "branch" as const };
        src = git({
          root: h(),
          scope,
          branch: next() < 0.5 ? h() : null,
          list: { left: { kind: "commit", hash: h() }, right: { kind: "commit", hash: h() }, base_ref: next() < 0.5 ? { name: h(), hash: h() } : null, files: [] },
          file: { path: h(), old_path: next() < 0.3 ? h() : null, status: "M" },
          pair: next() < 0.1 ? null : { left: next() < 0.2 ? { kind: "absent" } : text(h()), right: text(h()) },
        });
      }
      const r = changeReference(src, sel);
      try {
        expectSafePaste(r);
        expect(r.endsWith("\n\n")).toBe(true); // the user's question goes after it
      } catch (e) {
        throw new Error(`case ${i} broke: ${JSON.stringify(r)}\n${String(e)}`);
      }
    }
  });
});

describe("the excerpt cap at its exact edge", () => {
  const OMIT = /… \(이하 \d+줄 생략/;

  it(`exactly ${EXCERPT_MAX_LINES} lines are all kept with no "생략"; one more is cut and says 1`, () => {
    const at = Array.from({ length: EXCERPT_MAX_LINES }, (_, i) => `l${i}`);
    expect(capExcerpt(at)).toEqual(at);
    const over = [...at, "extra"];
    const out = capExcerpt(over);
    expect(out.slice(0, EXCERPT_MAX_LINES)).toEqual(at);
    expect(out[EXCERPT_MAX_LINES]).toBe("… (이하 1줄 생략 — 파일을 직접 읽어 주세요)");
    expect(out).toHaveLength(EXCERPT_MAX_LINES + 1);
  });

  it(`exactly ${EXCERPT_MAX_BYTES} bytes (each line + its newline) are all kept; one byte more drops a line and says so`, () => {
    const per = EXCERPT_MAX_BYTES / 4; // 4 lines, each `per` bytes with its newline
    const at = Array.from({ length: 4 }, () => "x".repeat(per - 1));
    expect(capExcerpt(at)).toEqual(at);
    const over = [...at.slice(0, 3), "x".repeat(per)];
    const out = capExcerpt(over);
    expect(out.slice(0, 3)).toEqual(over.slice(0, 3));
    expect(out[3]).toBe("… (이하 1줄 생략 — 파일을 직접 읽어 주세요)");
  });

  it("end to end: a diff whose excerpt (header + added lines) is exactly at the line cap is not cut; one more line is", () => {
    const adds = (n: number) => Array.from({ length: n }, (_, i) => `n${i}\n`).join("");
    const at = changeReference(git({ pair: { left: text(""), right: text(adds(EXCERPT_MAX_LINES - 1)) } }), null);
    expect(at).not.toMatch(OMIT);
    expect(at).toContain(`+n${EXCERPT_MAX_LINES - 2}\n`);
    const over = changeReference(git({ pair: { left: text(""), right: text(adds(EXCERPT_MAX_LINES)) } }), null);
    expect(over).toContain("… (이하 1줄 생략 — 파일을 직접 읽어 주세요)\n");
    expect(over).not.toContain(`+n${EXCERPT_MAX_LINES - 1}\n`);
  });

  it("a cut selection says so too", () => {
    const sel = Array.from({ length: EXCERPT_MAX_LINES + 5 }, (_, i) => `s${i}`).join("\n");
    const r = changeReference(git(), { side: "right", fromLine: 1, toLine: EXCERPT_MAX_LINES + 5, text: sel });
    expect(r).toContain("… (이하 5줄 생략");
  });
});

describe("what each scope's reference must say (spec §9 T05)", () => {
  it("a turn's edit: lines are the fragment's, and it names the change id and the turn", () => {
    const r = changeReference(
      { kind: "timeline", scope: { kind: "turn", session: S, turn: 2 }, edit: edit({ changeId: `${S}:toolu_9`, path: "/w/x.ts" }), body: { oldText: "a\nb\n", newText: "a\nB\n" } },
      null,
    );
    expect(r).toContain(`변경 id: ${S}:toolu_9\n`);
    expect(r).toContain(`턴 id turn:${S}:2`);
    expect(r).toContain("파일: /w/x.ts\n");
    expect(r).toContain("줄 번호: 이 수정 조각 안의 줄입니다 — 파일의 줄 번호가 아닙니다\n");
    expect(r).toContain("-b\n+B\n");
    expect(r).not.toMatch(/x\.ts:\d/);
  });

  it("a timeline selection names the fragment side and lines, never a file:line", () => {
    const r = changeReference(
      { kind: "timeline", scope: { kind: "turn", session: S, turn: 2 }, edit: edit({ path: "/w/x.ts" }), body: { oldText: "a\nb\n", newText: "c\n" } },
      { side: "left", fromLine: 2, toLine: 2, text: "b\n" },
    );
    expect(r).toContain("선택: 이전 쪽 조각 안의 2줄\n```\nb\n```\n");
    expect(r).not.toMatch(/x\.ts:\d/);
  });

  it("each git scope has its id (a branch: range with the real ends) and a file:lines; a branch never @{base}", () => {
    const wt = changeReference(git(), null);
    expect(wt).toContain("변경 id: worktree:/r\n");
    expect(wt).toContain("위치: src/a.ts:1 ");
    expect(wt).toContain("-one\n+ONE\n");

    const commit = changeReference(git({ scope: { kind: "commit", hash: H }, list: { left: { kind: "commit", hash: P }, right: { kind: "commit", hash: H }, base_ref: null, files: [] } }), null);
    expect(commit).toContain(`변경 id: commit:/r:${H}\n`);
    expect(commit).toContain("위치: src/a.ts:1 ");

    const branchList: CompareList = { left: { kind: "commit", hash: P }, right: { kind: "commit", hash: H }, base_ref: { name: "main", hash: P }, files: [] };
    const branch = changeReference(git({ scope: { kind: "branch" }, branch: "feat", list: branchList }), null);
    expect(branch).toContain(`브랜치 feat — main 대비 · merge-base ${P.slice(0, 8)}..HEAD ${H.slice(0, 8)}`);
    expect(branch).toContain("위치: src/a.ts:1 ");
    expect(branch).toContain(`변경 id: range:/r:${P}..${H}\n`);
    expect(branch).not.toContain("@{base}");
  });

  it("a branch with no known base and a detached HEAD says so rather than invent one", () => {
    const r = changeReference(
      git({ scope: { kind: "branch" }, branch: "", list: { left: { kind: "commit", hash: P }, right: { kind: "commit", hash: H }, base_ref: null, files: [] } }),
      null,
    );
    expect(r).toContain("범위: 현재 HEAD — 기준 브랜치(알 수 없음) 대비");
    expect(r).not.toContain("@{base}");
  });

  it("no scope carries a question: every reference ends on an empty line and asks nothing", () => {
    const refs = [
      changeReference(git(), null),
      changeReference(git(), { side: "right", fromLine: 1, toLine: 1, text: "ONE" }),
      changeReference({ kind: "timeline", scope: { kind: "item", session: S, toolCallId: "t" }, edit: edit(), body: { oldText: "a", newText: "b" } }, null),
      changeReference({ kind: "timeline", scope: { kind: "turn", session: S, turn: 1 }, edit: edit(), body: { missing: "아직" } }, null),
    ];
    for (const r of refs) {
      expect(r.endsWith("\n\n")).toBe(true);
      expect(r).not.toMatch(/\?|설명해|알려|리뷰해|고쳐/);
    }
  });
});
