import { describe, expect, it } from "vitest";
import { formatJson, isJsonPath, JSON_VIEW_MAX_LINES } from "./jsonView";

describe("isJsonPath", () => {
  it("takes .json in any case", () => {
    for (const p of ["/p/a.json", "/p/A.JSON", "/p/tsconfig.Json"]) expect(isJsonPath(p)).toBe(true);
  });
  it("leaves out the JSON-like formats that are not JSON", () => {
    for (const p of ["/p/a.jsonc", "/p/a.json5", "/p/a.jsonl", "/p/a.ndjson", "/p/a.json.bak", "/p/json", "/p/a.js"])
      expect(isJsonPath(p)).toBe(false);
  });
});

const ok = (src: string) => {
  const r = formatJson(src);
  if (!r.ok) throw new Error(`expected ok, got: ${r.reason}`);
  return r;
};
const fail = (src: string, maxLines?: number) => {
  const r = formatJson(src, maxLines);
  if (r.ok) throw new Error(`expected failure, got: ${r.text}`);
  return r.reason;
};

describe("formatJson — indents", () => {
  it("a one-line object with nesting", () => {
    const r = ok('{"a":1,"b":{"c":[1,2,{"d":null}]},"e":"x y"}');
    expect(r.text).toBe(
      [
        "{",
        '  "a": 1,',
        '  "b": {',
        '    "c": [',
        "      1,",
        "      2,",
        "      {",
        '        "d": null',
        "      }",
        "    ]",
        "  },",
        '  "e": "x y"',
        "}",
      ].join("\n"),
    );
    expect(r.exact).toBe(true);
  });

  it("already indented text (4 spaces, CRLF) comes out 2-space and exact", () => {
    const r = ok('{\r\n    "a": [\r\n        true\r\n    ]\r\n}\r\n');
    expect(r.text).toBe('{\n  "a": [\n    true\n  ]\n}');
    expect(r.exact).toBe(true);
  });

  it("a top-level array and scalars", () => {
    expect(ok("[1,[2]]").text).toBe("[\n  1,\n  [\n    2\n  ]\n]");
    expect(ok(" 42 ").text).toBe("42");
    expect(ok('"s"').text).toBe('"s"');
    expect(ok("null").text).toBe("null");
  });

  it("empty object / array", () => {
    expect(ok("{}").text).toBe("{}");
    expect(ok("[ ]").text).toBe("[]");
    expect(ok('{"a":{},"b":[]}').text).toBe('{\n  "a": {},\n  "b": []\n}');
  });

  it("whitespace inside strings is kept (only layout outside strings moves)", () => {
    const r = ok('{"k e y" : "a\\tb \\" c"}');
    expect(r.text).toBe('{\n  "k e y": "a\\tb \\" c"\n}');
    expect(r.exact).toBe(true);
  });
});

describe("formatJson — says when a value is written differently from the file", () => {
  it.each([
    ["an integer past 2^53", '{"id": 12345678901234567890}'],
    ["1.0", "[1.0]"],
    ["1e3", "[1e3]"],
    ["-0", "[-0]"],
    ["a duplicate key", '{"a": 1, "a": 2}'],
    ["a \\u escape", '["\\u0041"]'],
    ["an escaped slash", '["a\\/b"]'],
    ["an integer-like key moved to the front", '{"b": 1, "2": 0}'],
  ])("%s → exact false", (_, src) => {
    expect(ok(src).exact).toBe(false);
  });

  it("the plain cases stay exact", () => {
    expect(ok('{"n": 9007199254740991, "f": 1.5, "s": "한글 \\n"}').exact).toBe(true);
  });
});

describe("formatJson — failures say why in one line", () => {
  it.each([
    ["a comment", '{\n  // note\n  "a": 1\n}'],
    ["a trailing comma", '{"a": 1,}'],
    ["a cut-off file", '{"a": [1, 2'],
    ["an empty file", ""],
    ["only whitespace", " \n "],
  ])("%s", (_, src) => {
    const reason = fail(src);
    expect(reason).toMatch(/^JSON 으로 읽을 수 없어 원문을 보입니다 — \S/);
    expect(reason).not.toMatch(/\n/);
  });
});

describe("formatJson — line cap", () => {
  // [n numbers] indents to n + 2 lines.
  const arr = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => i));

  it("exactly the cap is shown; one more is not, and says so", () => {
    expect(ok(arr(JSON_VIEW_MAX_LINES - 2)).text.split("\n")).toHaveLength(JSON_VIEW_MAX_LINES);
    expect(fail(arr(JSON_VIEW_MAX_LINES - 1))).toBe(
      `들여쓰면 ${(30_001).toLocaleString()}줄 — 상한 ${(30_000).toLocaleString()}줄을 넘어 원문을 보입니다`,
    );
  });

  it("the cap counts the indented result, not the (one-line) input", () => {
    expect(formatJson("[1,2,3]", 5).ok).toBe(true);
    expect(formatJson("[1,2,3,4]", 5).ok).toBe(false);
  });
});
