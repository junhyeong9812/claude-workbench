import { describe, expect, it } from "vitest";
import { needsGtkImeWorkaround } from "./imeWorkaround";

describe("needsGtkImeWorkaround", () => {
  it("keeps the workaround on Linux WebKitGTK", () => {
    const ua =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
    expect(needsGtkImeWorkaround(ua)).toBe(true);
  });

  it("turns it off on macOS WKWebView, whose onData is already correct", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
    expect(needsGtkImeWorkaround(ua)).toBe(false);
  });
});

import { replacementToPty } from "./imeWorkaround";

describe("replacementToPty (macOS app IME replacement edits)", () => {
  it("grows a syllable: one DEL, then the new syllable", () => {
    expect(replacementToPty("ㅇ", "아")).toBe("\x7f아");
    expect(replacementToPty("안녀", "안녕")).toBe("\x7f녕");
  });

  it("is empty when the IME replaces a character with itself", () => {
    expect(replacementToPty("아", "아")).toBe("");
  });

  it("only touches the changed span, not earlier text", () => {
    expect(replacementToPty("abc 하", "abc 핫")).toBe("\x7f핫");
  });

  it("replays the measured 안녕하세요 sequence into the right text", () => {
    // insertText goes through xterm's onData; replacements go through here.
    const steps: Array<["text" | "repl", string, string]> = [
      ["text", "", "ㅇ"],
      ["repl", "ㅇ", "아"],
      ["repl", "아", "안"],
      ["text", "안", "안ㄴ"],
      ["repl", "안ㄴ", "안녀"],
      ["repl", "안녀", "안녕"],
      ["text", "안녕", "안녕ㅎ"],
      ["repl", "안녕ㅎ", "안녕하"],
      ["repl", "안녕하", "안녕핫"],
      ["repl", "안녕핫", "안녕하"],
      ["text", "안녕하", "안녕하세"],
      ["repl", "안녕하세", "안녕하셍"],
      ["repl", "안녕하셍", "안녕하세"],
      ["text", "안녕하세", "안녕하세요"],
    ];
    let pty = "";
    for (const [kind, before, after] of steps) {
      pty += kind === "text" ? after.slice(before.length) : replacementToPty(before, after);
    }
    // Apply DEL as the line editor would.
    const line: string[] = [];
    for (const ch of pty) ch === "\x7f" ? line.pop() : line.push(ch);
    expect(line.join("")).toBe("안녕하세요");
  });
});

import { hasNonAscii } from "./imeWorkaround";

describe("hasNonAscii", () => {
  it("is false for keyboard ASCII and control/escape sequences", () => {
    expect(hasNonAscii("abc ~\r\x7f\x1b[A")).toBe(false);
  });
  it("is true for Hangul jamo and syllables", () => {
    expect(hasNonAscii("ㅇ")).toBe(true);
    expect(hasNonAscii("요")).toBe(true);
  });
});
