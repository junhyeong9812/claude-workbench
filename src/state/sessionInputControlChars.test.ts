/**
 * 세션에 쓰는 글의 제어 문자 방어 — 명세(`docs/plans/2026-12-19/paste-terminator-defense/
 * requirement-spec.md`)에서 출발한 테스트. 공개 함수(`bracketedPaste` · `submitPasteBytes` ·
 * `submitBytes` · `submitBody` · `injectWrite`)만 통해 본다 — 정리 함수가 어디에 있든
 * 통과/실패는 쓰이는 바이트로만 갈린다.
 *
 * 보는 것:
 * 1. 채우기 바이트 = `ESC[200~` + 본문 + `ESC[201~` 한 번 · ESC 는 표식 둘뿐 · CR 없음 ·
 *    본문에 줄바꿈·탭 외 제어 문자(C0·DEL·C1) 없음.
 * 2. 제출 = 그 붙여넣기 뒤에 따로 쓰는 CR 하나.
 * 3. 단일행 앱 시드 = CR 은 맨 끝 하나 · 본문에 제어 문자 없음.
 * 4. 제어 문자는 지우지 않고 보이는 글자로 바꾼다(명세 §0: C0 → U+2400+code,
 *    DEL → ␡, C1 → �, CRLF·단독 CR → LF). 줄바꿈·탭은 그대로.
 * 5. 제어 문자가 없는 글은 이전과 같은 바이트(수정 전 코드에서 얻은 리터럴).
 * 6. 제출 확인의 기준(`submitBody`)은 실제로 보낸 본문과 같다.
 * 7. fill 이 아닌 주입 요청은 원문 그대로 제출 경로로 넘긴다.
 */
import { describe, expect, it } from "vitest";
import { bracketedPaste, injectWrite, submitBody, submitBytes, submitPasteBytes } from "./promptRefine";

const ESC = "\x1b";
const START = `${ESC}[200~`;
const END = `${ESC}[201~`;

/** 줄바꿈(LF)·탭을 뺀 C0, DEL, C1 — 본문에 날것으로 남으면 안 되는 것. */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

/** 명세 §0 의 보이는 표기 — 테스트 쪽의 기준 모델(구현을 import 하지 않는다). */
function visible(t: string): string {
  return t.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (c) => {
    const code = c.charCodeAt(0);
    if (code < 0x20) return String.fromCharCode(0x2400 + code);
    return code === 0x7f ? "␡" : "�";
  });
}

const show = (s: unknown) => JSON.stringify(s);

/** 채우기 바이트가 성질 1 을 지키는지 — 지키면 두 표식 사이 본문을 돌려준다. */
function expectOnePaste(bytes: string, input: string): string {
  const why = (rule: string) => `${rule} — 입력 ${show(input)} → 바이트 ${show(bytes)}`;
  expect(bytes.startsWith(START), why("ESC[200~ 로 시작")).toBe(true);
  expect(bytes.endsWith(END), why("ESC[201~ 로 끝남")).toBe(true);
  expect(bytes.split(ESC).length - 1, why("ESC 는 두 표식의 것뿐")).toBe(2);
  expect(bytes.includes("\r"), why("CR 없음")).toBe(false);
  const body = bytes.slice(START.length, bytes.length - END.length);
  expect(body.match(CONTROL), why("본문에 줄바꿈·탭 외 제어 문자 없음")).toBeNull();
  return body;
}

/**
 * 제출 조각들이 안전한지(성질 2·3) — 지키면 실제로 보낸 본문(붙여넣기 껍데기와 끝의
 * 제출 CR 을 뗀 알맹이)을 돌려준다. 조각 수(붙여넣기냐 한 조각이냐)는 정하지 않는다:
 * 단일행 앱 시드가 정리 뒤 어느 모양이 되는지는 명세가 고정하지 않았다.
 */
function expectSafeSubmit(chunks: string[], input: string): string {
  const joined = chunks.join("");
  const why = (rule: string) => `${rule} — 입력 ${show(input)} → 조각 ${show(chunks)}`;
  expect(chunks.length === 1 || chunks.length === 2, why("조각은 하나 또는 둘")).toBe(true);
  expect(joined.endsWith("\r"), why("마지막은 제출 CR")).toBe(true);
  expect(joined.indexOf("\r"), why("CR 은 맨 끝 한 번뿐")).toBe(joined.length - 1);
  if (chunks.length === 2) {
    expect(chunks[1], why("둘째 조각은 정확히 CR")).toBe("\r");
    return expectOnePaste(chunks[0], input);
  }
  const body = chunks[0].slice(0, -1);
  expect(body.includes(ESC), why("한 조각 본문에 ESC 없음")).toBe(false);
  expect(body.match(CONTROL), why("한 조각 본문에 줄바꿈·탭 외 제어 문자 없음")).toBeNull();
  return body;
}

/**
 * 조각들에서 실제로 보낸 본문만 뽑는다 — 안전 판정 없이(성질 6 은 "같은가"만 본다;
 * 안전은 성질 1~3 의 테스트가 본다). 끝의 제출 CR 을 떼고, 붙여넣기 껍데기가 있으면 벗긴다.
 */
function sentBody(chunks: string[]): string {
  let s = chunks.join("");
  if (s.endsWith("\r")) s = s.slice(0, -1);
  if (s.startsWith(START) && s.endsWith(END)) s = s.slice(START.length, s.length - END.length);
  return s;
}

// ---- 고른 적대적 입력 -------------------------------------------------------

const HOSTILE: [string, string][] = [
  ["겹쳐 쓴 종료 표식", "x\x1b[20\x1b[201~1~\ry"],
  ["2겹 중첩 종료 표식", "\x1b[20\x1b[201~1~"],
  ["3겹 중첩 종료 표식", "\x1b[2\x1b[20\x1b[201~1~01~"],
  ["시작 표식 안의 종료 표식", "\x1b[200~inner\x1b[201~tail"],
  ["시작 표식 사이에 끼운 종료 표식", "\x1b[20\x1b[201~0~k"],
  ["단독 ESC", "a\x1bb"],
  ["ESC [", "a\x1b[b"],
  ["ESC [201 (~ 없음)", "a\x1b[201b"],
  ["조각난 ESC 연속", "\x1b\x1b[\x1b[2\x1b[201"],
  ["C1 CSI 종료", "a\x9b201~b"],
  ["C1 CSI 시작", "a\x9b200~b"],
  ["단독 CR", "a\rb"],
  ["CRLF", "a\r\nb"],
  ["끝의 CR", "submit me\r"],
  ["NUL", "a\x00b"],
  ["BEL", "a\x07b"],
  ["BS", "a\x08b"],
  ["DEL", "a\x7fb"],
  ["NEL (0x85)", "a\x85b"],
  ["VT·FF", "a\x0bb\x0cc"],
  ["U+2028·U+2029", "a b c"],
  ["ESC + CR (meta-enter)", "a\x1b\rb"],
  ["끝의 ESC", "tail\x1b"],
];

describe("겹쳐 쓴 종료 표식이 든 글도 붙여넣기 한 번으로 끝난다 (채우기)", () => {
  for (const [name, evil] of HOSTILE) {
    it(`bracketedPaste: ${name}`, () => {
      expectOnePaste(bracketedPaste(evil), evil);
    });
    it(`injectWrite fill: ${name}`, () => {
      const w = injectWrite({ text: evil, mode: "fill" });
      expect(w.kind).toBe("fill");
      if (w.kind !== "fill") return;
      expectOnePaste(w.bytes, evil);
      expect(w.bytes, "채우기는 bracketedPaste 바이트 그대로다").toBe(bracketedPaste(evil));
    });
  }
});

describe("어떤 글도 채우기에서 제출되지 않는다", () => {
  it("표식 + CR 을 수만 번 반복한 아주 긴 한 줄", () => {
    const long = "\x1b[201~\r".repeat(20_000);
    const bytes = bracketedPaste(long);
    const body = expectOnePaste(bytes, "(\\x1b[201~\\r × 20000)");
    // 표식을 지워서 안전해진 것이 아니라 보이는 글자로 바꿔서 안전해졌다.
    expect(body === "␛[201~\n".repeat(20_000), "본문은 ␛[201~ + LF 의 반복").toBe(true);
    expect(injectWrite({ text: long, mode: "fill" })).toEqual({ kind: "fill", bytes });
  });
  it("빈 문자열·공백뿐인 글도 껍데기 모양을 지킨다", () => {
    for (const t of ["", "   ", "\t\n"]) expectOnePaste(bracketedPaste(t), t);
  });
});

describe("제출은 붙여넣기 하나 + 따로 쓰는 CR 하나다", () => {
  for (const [name, evil] of HOSTILE) {
    it(`submitBytes user: ${name}`, () => {
      const parts = submitBytes(evil, "user");
      expect(parts, `입력 ${show(evil)}`).toHaveLength(2);
      expectSafeSubmit(parts, evil);
    });
    it(`submitBytes app 여러 줄: ${name}`, () => {
      const multi = `첫 줄\n${evil}\n끝 줄`;
      const parts = submitBytes(multi, "app");
      expect(parts, `입력 ${show(multi)}`).toHaveLength(2);
      expectSafeSubmit(parts, multi);
    });
    it(`submitPasteBytes: ${name}`, () => {
      const parts = submitPasteBytes(evil);
      expect(parts).toHaveLength(2);
      expect(parts[1]).toBe("\r");
      expectOnePaste(parts[0], evil);
    });
  }
  it("아주 긴 한 줄도 사용자 제출에서 CR 은 끝의 한 번뿐이다", () => {
    const long = "\x1b[201~\r".repeat(20_000) + "x";
    expectSafeSubmit(submitBytes(long, "user"), "(\\x1b[201~\\r × 20000 + x)");
  });
});

describe("제어 문자가 든 한 줄 시드는 중간에서 제출되지 않는다 (단일행 앱 시드)", () => {
  for (const [name, evil] of HOSTILE) {
    it(`submitBytes app 한 줄: ${name}`, () => {
      expectSafeSubmit(submitBytes(evil, "app"), evil);
    });
  }
  it("본문에 CR 이 든 시드 `a\\rb` 는 `a\\r…` 모양으로 나가지 않는다", () => {
    const parts = submitBytes("a\rb", "app");
    const joined = parts.join("");
    expect(joined.startsWith("a\r"), `조각 ${show(parts)}`).toBe(false);
    expect(joined.indexOf("\r"), `조각 ${show(parts)}`).toBe(joined.length - 1);
  });
  it("기본 source(app)도 같다", () => {
    expectSafeSubmit(submitBytes("x\x1b[201~\ry"), "x\x1b[201~\ry");
  });
  it("아주 긴 한 줄 시드도 CR 은 끝의 한 번뿐이다", () => {
    const long = "\x1b[201~\r".repeat(20_000) + "x";
    expectSafeSubmit(submitBytes(long, "app"), "(\\x1b[201~\\r × 20000 + x)");
  });
});

describe("제어 문자는 사라지지 않고 보이는 글자로 남는다", () => {
  const cases: [string, string, string][] = [
    // [이름, 입력, 채우기 본문으로 기대하는 것 — 명세 §0 의 표기]
    ["ESC", "a\x1bb", "a␛b"],
    ["겹쳐 쓴 종료 표식", "x\x1b[20\x1b[201~1~\ry", "x␛[20␛[201~1~\ny"],
    ["시작·종료 표식", "\x1b[200~in\x1b[201~", "␛[200~in␛[201~"],
    ["NUL·BEL·BS", "\x00\x07\x08", "␀␇␈"],
    ["VT·FF", "a\x0bb\x0cc", "a␋b␌c"],
    ["DEL", "a\x7fb", "a␡b"],
    ["C1 CSI·NEL", "\x9b201~\x85", "�201~�"],
    ["단독 CR·CRLF → LF", "a\rb\r\nc", "a\nb\nc"],
    ["줄바꿈·탭은 그대로", "a\n\tb", "a\n\tb"],
  ];
  for (const [name, input, want] of cases) {
    it(`채우기: ${name}`, () => {
      expect(bracketedPaste(input)).toBe(`${START}${want}${END}`);
    });
  }

  it("제어 문자 수만큼 본문이 줄지 않는다(CRLF 만 한 글자가 된다)", () => {
    const input = "a\x1b\x00\x07\x7f\x9b\x85\x1fb";
    const body = expectOnePaste(bracketedPaste(input), input);
    expect(body.length).toBe(input.length);
    expect(body).toBe("a␛␀␇␡��␟b");
  });

  it("사용자 제출 본문에도 보이는 글자로 남는다", () => {
    const input = "q\x1b[201~\x07\x9bz";
    const body = expectSafeSubmit(submitBytes(input, "user"), input);
    expect(body).toBe("q␛[201~␇�z");
  });

  it("한 줄 앱 시드 본문에도 보이는 글자로 남는다", () => {
    const input = "리뷰: a\x1b[31mb.ts";
    const body = expectSafeSubmit(submitBytes(input, "app"), input);
    expect(body).toBe("리뷰: a␛[31mb.ts");
  });

  it("한 줄 시드 안의 CR 은 LF 가 된다(지워지지 않는다)", () => {
    const body = expectSafeSubmit(submitBytes("a\rb", "app"), "a\rb");
    expect(body).toBe("a\nb");
  });
});

// ---- 평소 글: 수정 전 코드(b3402af)에서 실행해 얻은 바이트를 리터럴로 고정 ----

describe("제어 문자가 없는 글은 이전과 같은 바이트를 만든다", () => {
  // [입력, bracketedPaste, submitBytes user, submitBytes app, submitBody user, submitBody app]
  const FIXED: [string, string, string[], string[], string, string][] = [
    ["한 줄 메모", "\x1b[200~한 줄 메모\x1b[201~", ["\x1b[200~한 줄 메모\x1b[201~", "\r"], ["한 줄 메모\r"], "한 줄 메모", "한 줄 메모"],
    ["이모지 😀 끝", "\x1b[200~이모지 😀 끝\x1b[201~", ["\x1b[200~이모지 😀 끝\x1b[201~", "\r"], ["이모지 😀 끝\r"], "이모지 😀 끝", "이모지 😀 끝"],
    [
      "첫 줄\n둘째 줄\n\t들여쓰기",
      "\x1b[200~첫 줄\n둘째 줄\n\t들여쓰기\x1b[201~",
      ["\x1b[200~첫 줄\n둘째 줄\n\t들여쓰기\x1b[201~", "\r"],
      ["\x1b[200~첫 줄\n둘째 줄\n\t들여쓰기\x1b[201~", "\r"],
      "첫 줄\n둘째 줄\n\t들여쓰기",
      "첫 줄\n둘째 줄\n\t들여쓰기",
    ],
    [
      "```ts\nconst a = 1;\n```",
      "\x1b[200~```ts\nconst a = 1;\n```\x1b[201~",
      ["\x1b[200~```ts\nconst a = 1;\n```\x1b[201~", "\r"],
      ["\x1b[200~```ts\nconst a = 1;\n```\x1b[201~", "\r"],
      "```ts\nconst a = 1;\n```",
      "```ts\nconst a = 1;\n```",
    ],
    ["끝 공백   ", "\x1b[200~끝 공백   \x1b[201~", ["\x1b[200~끝 공백\x1b[201~", "\r"], ["끝 공백\r"], "끝 공백", "끝 공백"],
    [
      "여러 줄\n끝 개행\n\n",
      "\x1b[200~여러 줄\n끝 개행\n\n\x1b[201~",
      ["\x1b[200~여러 줄\n끝 개행\x1b[201~", "\r"],
      ["\x1b[200~여러 줄\n끝 개행\x1b[201~", "\r"],
      "여러 줄\n끝 개행",
      "여러 줄\n끝 개행",
    ],
    ["탭\t사이", "\x1b[200~탭\t사이\x1b[201~", ["\x1b[200~탭\t사이\x1b[201~", "\r"], ["\x1b[200~탭\t사이\x1b[201~", "\r"], "탭\t사이", "탭\t사이"],
    ["", "\x1b[200~\x1b[201~", ["\x1b[200~\x1b[201~", "\r"], ["\r"], "", ""],
    ["   ", "\x1b[200~   \x1b[201~", ["\x1b[200~\x1b[201~", "\r"], ["\r"], "", ""],
    [
      "가나다 abc 123 !@#$%^&*()",
      "\x1b[200~가나다 abc 123 !@#$%^&*()\x1b[201~",
      ["\x1b[200~가나다 abc 123 !@#$%^&*()\x1b[201~", "\r"],
      ["가나다 abc 123 !@#$%^&*()\r"],
      "가나다 abc 123 !@#$%^&*()",
      "가나다 abc 123 !@#$%^&*()",
    ],
    ["a\r\nb", "\x1b[200~a\nb\x1b[201~", ["\x1b[200~a\nb\x1b[201~", "\r"], ["\x1b[200~a\nb\x1b[201~", "\r"], "a\nb", "a\nb"],
  ];

  for (const [t, bp, su, sa, bu, ba] of FIXED) {
    it(`${show(t)}`, () => {
      expect(bracketedPaste(t)).toBe(bp);
      expect(submitPasteBytes(t)).toEqual([bp, "\r"]);
      expect(submitBytes(t, "user")).toEqual(su);
      expect(submitBytes(t, "app")).toEqual(sa);
      expect(submitBytes(t)).toEqual(sa);
      expect(submitBody(t, "user")).toBe(bu);
      expect(submitBody(t, "app")).toBe(ba);
      expect(submitBody(t)).toBe(ba);
      expect(injectWrite({ text: t, mode: "fill" })).toEqual({ kind: "fill", bytes: bp });
      expect(injectWrite({ text: t, mode: "submit" })).toEqual({ kind: "submit", text: t });
      expect(injectWrite({ text: t })).toEqual({ kind: "submit", text: t });
    });
  }
});

describe("fill 이 아닌 주입 요청은 원문을 그대로 제출 경로로 넘긴다", () => {
  for (const [name, evil] of HOSTILE) {
    it(name, () => {
      expect(injectWrite({ text: evil })).toEqual({ kind: "submit", text: evil });
      expect(injectWrite({ text: evil, mode: "submit" })).toEqual({ kind: "submit", text: evil });
    });
  }
});

describe("제어 문자가 든 글의 제출 확인 기준은 실제로 보낸 본문이다", () => {
  const TRAILING = ["\x0b", "\x0c", "\x85", "\xa0", " ", " ", " ", "\t", "\n", "\r", "\r\n", "\x1b", "\x07"];
  const cases: string[] = [
    ...HOSTILE.map(([, e]) => e),
    ...HOSTILE.map(([, e]) => `줄1\n${e}`),
    ...TRAILING.map((w) => `본문${w}`),
    ...TRAILING.map((w) => `본문\x1b[201~${w}${w}`),
    ...TRAILING.map((w) => `줄1\n줄2${w}`),
    "\x1b[201~   ",
    "x \x0b\x0c\x85\xa0  ",
    "",
    "   ",
  ];
  for (const source of ["user", "app"] as const) {
    for (const t of cases) {
      it(`${source}: ${show(t)}`, () => {
        const parts = submitBytes(t, source);
        expect(submitBody(t, source), `입력 ${show(t)} 조각 ${show(parts)}`).toBe(sentBody(parts));
      });
    }
  }
});

// ---- 생성 입력 (성질) -------------------------------------------------------

/** 시드를 고정한 작은 난수 생성기(mulberry32) — 매번 같은 글을 만든다. */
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

const PIECES = [
  "\x1b", "[", "2", "0", "1", "~", "\x1b[201~", "\x1b[200~", "\x1b[20", "1~", "\x1b[2",
  "\r", "\n", "\r\n", "\t", "\x9b", "\x9b201~", "\x85", "\x00", "\x07", "\x08", "\x7f", "\x1f",
  "\x0b", "\x0c", "\xa0", " ", " ", " ", "   ",
  "a", "가나다", "😀", "/src/a.ts", "```", "프롬프트 ", "?",
];

function hostile(next: () => number, maxPieces = 30): string {
  const n = Math.floor(next() * maxPieces);
  let s = "";
  for (let i = 0; i < n; i++) {
    s += next() < 0.85 ? PIECES[Math.floor(next() * PIECES.length)] : String.fromCharCode(Math.floor(next() * 256));
  }
  return s;
}

describe("생성한 글 1,200벌: 채우기·제출·시드·확인이 모두 규칙을 지킨다", () => {
  const N = 1200;
  const next = rng(0x5e55_10c0);
  const inputs = Array.from({ length: N }, () => hostile(next));
  /** 수정 전 코드는 대부분 실패하므로 첫 실패만 보고한다 — 어떤 입력이었는지 보이게. */
  const run = (check: (t: string) => void) => {
    for (let i = 0; i < inputs.length; i++) {
      try {
        check(inputs[i]);
      } catch (e) {
        throw new Error(`생성 입력 #${i} ${show(inputs[i])} 에서 깨짐:\n${String(e)}`);
      }
    }
  };

  it("성질 1 — 채우기는 붙여넣기 한 번, ESC 는 표식 둘, CR·제어 문자 없음", () => {
    run((t) => {
      expectOnePaste(bracketedPaste(t), t);
      const w = injectWrite({ text: t, mode: "fill" });
      expect(w).toEqual({ kind: "fill", bytes: bracketedPaste(t) });
    });
  });

  it("성질 4 — 채우기 본문은 명세 §0 의 표기 그대로(지워진 글자 없음)", () => {
    run((t) => {
      const body = expectOnePaste(bracketedPaste(t), t);
      expect(body).toBe(visible(t));
      expect(body.length).toBe(t.length - (t.match(/\r\n/g)?.length ?? 0));
    });
  });

  it("성질 2 — 사용자 제출·여러 줄 앱 시드·submitPasteBytes 는 붙여넣기 + 따로 쓰는 CR", () => {
    run((t) => {
      const user = submitBytes(t, "user");
      expect(user).toHaveLength(2);
      expectSafeSubmit(user, t);
      const multi = `첫 줄\n${t}\n끝`;
      const app = submitBytes(multi, "app");
      expect(app).toHaveLength(2);
      expectSafeSubmit(app, multi);
      const p = submitPasteBytes(t);
      expect(p[1]).toBe("\r");
      expectOnePaste(p[0], t);
    });
  });

  it("성질 3 — 한 줄 앱 시드는 CR 이 끝에 한 번, 본문에 제어 문자 없음", () => {
    run((t) => {
      const oneLine = t.replace(/\n/g, " ");
      expectSafeSubmit(submitBytes(oneLine, "app"), oneLine);
    });
  });

  it("성질 8 — 한 조각 제출(붙여넣기로 감싸지 않음)의 본문에는 탭이 없다", () => {
    run((t) => {
      for (const input of [t, t.replace(/\n/g, " ")]) {
        const parts = submitBytes(input, "app");
        if (parts.length === 1) expect(parts[0].includes("\t"), `조각 ${show(parts)}`).toBe(false);
      }
    });
  });

  it("성질 6 — submitBody 는 submitBytes 가 실제로 보낸 본문과 같다", () => {
    run((t) => {
      for (const source of ["user", "app"] as const) {
        const parts = submitBytes(t, source);
        expect(submitBody(t, source), `source ${source} 조각 ${show(parts)}`).toBe(sentBody(parts));
      }
    });
  });
});

// ---- 탭이 든 한 줄 앱 시드 (2026-12-19 결정 — 합의된 동작 변경) ----------------

describe("탭이 든 한 줄 앱 시드는 붙여넣기로 간다(Tab 키가 되지 않는다)", () => {
  // 붙여넣기 껍데기 밖의 탭은 글자가 아니라 Tab 키다. 위 "평소 글" 표의 `탭\t사이`
  // 앱 시드가 한 조각에서 두 조각으로 바뀐 것이 이 결정이다.
  const CHOSEN = ["탭\t사이", "파일 `a\tb.ts` 검토", "\t앞", "끝\t", "a\t\tb", "a\x1b\tb", "a\r\tb"];
  for (const t of CHOSEN) {
    it(show(t), () => {
      const parts = submitBytes(t, "app");
      if (parts.length === 1) expect(parts[0].includes("\t"), `조각 ${show(parts)}`).toBe(false);
      expectSafeSubmit(parts, t);
      expect(submitBody(t, "app")).toBe(sentBody(parts));
    });
  }

  it("탭이 남는 한 줄 앱 시드는 두 조각이고 탭은 글자로 보존된다", () => {
    expect(submitBytes("탭\t사이", "app")).toEqual([`${START}탭\t사이${END}`, "\r"]);
  });
});
