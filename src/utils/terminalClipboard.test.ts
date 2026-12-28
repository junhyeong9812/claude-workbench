/**
 * Claude 터미널의 붙여넣기와 OSC 52 복사 규칙. 진짜 xterm Terminal에 걸고 본다 —
 * 붙여넣기는 xterm의 기본 처리(`onData`)로도 나갈 수 있어서, 우리가 보낸 것(`send`)과
 * xterm이 내보낸 것을 한 목록에 모아 "세션에 간 것 전부"로 판정한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { attachOsc52, attachPaste, writeSystemClipboard } from "./terminalClipboard";

let term: Terminal;
/** 세션으로 간 글 전부 — `send`와 xterm `onData`를 온 차례대로. */
let delivered: string[];
/** 클립보드에 쓴 글 전부. */
let clipboard: string[];

beforeEach(() => {
  // jsdom에는 matchMedia가 없고 xterm의 open()이 이것을 부른다.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  const host = document.createElement("div");
  document.body.append(host);
  term = new Terminal();
  term.open(host);
  delivered = [];
  clipboard = [];
  term.onData((d) => delivered.push(d));
});

afterEach(() => {
  term.dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  // jsdom에는 navigator.clipboard가 없다 — 가짜를 둔 테스트가 있으면 지워 되돌린다.
  Reflect.deleteProperty(navigator, "clipboard");
});

/** 사용자가 터미널에 붙여넣는다. jsdom에는 ClipboardEvent가 없어 모양만 맞춘다. */
function paste(text: string): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  term.textarea!.dispatchEvent(event);
  return event;
}

/** 터미널 안의 프로그램이 OSC 52를 출력한다. */
function printOsc52(payload: string): Promise<void> {
  return new Promise((done) => term.write(`\x1b]52;${payload}\x07`, done));
}

function base64Utf8(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

describe("붙여넣기", () => {
  const send = (d: string) => void delivered.push(d);

  it("한글이 든 글을 붙여넣으면 전체가 한 번만 전달된다", () => {
    attachPaste(term.textarea!, { canWrite: () => true, send });

    const event = paste("안녕 hello 세계");

    expect(delivered).toEqual(["\x1b[200~안녕 hello 세계\x1b[201~"]);
    // 막지 않으면 웹뷰가 같은 글을 숨은 textarea에도 넣는다.
    expect(event.defaultPrevented).toBe(true);
  });

  it("여러 줄을 붙여넣어도 Enter가 전달되지 않는다", () => {
    attachPaste(term.textarea!, { canWrite: () => true, send });

    // 영문만 — xterm의 기본 처리에 맡기면 줄바꿈이 CR로 나간다.
    paste("one\r\ntwo\rthree\n");

    // Enter는 CR이다. 줄바꿈은 LF로 남고, 감싼 끝 뒤에는 아무것도 없다.
    expect(delivered.join("")).toBe("\x1b[200~one\ntwo\nthree\n\x1b[201~");
  });

  it("조종 중이 아닌 창에서는 붙여넣기가 전달되지 않는다", () => {
    let driving = true;
    attachPaste(term.textarea!, { canWrite: () => driving, send });

    driving = false; // 창을 연 뒤에 조종이 다른 창으로 넘어간다
    paste("hello");

    expect(delivered).toEqual([]);
  });

  it("입력 중이던 글이 남아 있어도 붙여넣기는 지우기(DEL)를 보내지 않는다", async () => {
    attachPaste(term.textarea!, { canWrite: () => true, send });
    term.textarea!.value = "abc";

    // 한글 입력기의 키(229) — xterm은 이 턴이 끝난 뒤 textarea가 줄었으면 DEL을 보낸다.
    term.textarea!.dispatchEvent(new KeyboardEvent("keydown", { keyCode: 229, bubbles: true }));
    paste("hello");
    await new Promise((done) => setTimeout(done, 0));

    expect(delivered).toEqual(["\x1b[200~hello\x1b[201~"]);
  });

  it("우클릭이 textarea에 넣어 둔 글은 붙여넣은 뒤의 글자로 덮이지 않는다", () => {
    attachPaste(term.textarea!, { canWrite: () => true, send });
    term.textarea!.value = "선택한 글";
    term.textarea!.select();

    paste("hello");

    // 덮이면 textarea가 줄어 xterm이 DEL을 보낸다. 고른 범위가 없으면 뒤에 붙는다.
    const { selectionStart, selectionEnd, value } = term.textarea!;
    expect([selectionStart, selectionEnd]).toEqual([value.length, value.length]);
  });
});

describe("OSC 52", () => {
  const writeClipboard = (text: string) => void clipboard.push(text);

  it("로컬 터미널의 OSC 52 쓰기는 클립보드에 들어간다", async () => {
    attachOsc52(term, { allowWrite: true, writeClipboard });

    await printOsc52(`c;${base64Utf8("복사한 글 copied")}`);

    expect(clipboard).toEqual(["복사한 글 copied"]);
  });

  it("SSH 터미널의 OSC 52 쓰기는 무시된다", async () => {
    attachOsc52(term, { allowWrite: false, writeClipboard });

    await printOsc52(`c;${base64Utf8("복사한 글 copied")}`);

    expect(clipboard).toEqual([]);
  });

  it("OSC 52 읽기 요청에는 답하지 않는다", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: () => Promise.resolve("비밀 secret") },
    });
    attachOsc52(term, { allowWrite: true, writeClipboard });

    await printOsc52("c;?");
    // 클립보드 읽기는 비동기라, 늦게 오는 답까지 기다린 뒤 판정한다.
    await new Promise((done) => setTimeout(done, 0));

    expect(delivered).toEqual([]);
    expect(clipboard).toEqual([]);
  });

  it("깨진 OSC 52는 무시하고 화면은 계속 나온다", async () => {
    attachOsc52(term, { allowWrite: true, writeClipboard });

    // 기다리지 않는다 — 처리기가 던지면 xterm의 출력이 멈춰 이 쓰기는 끝나지 않는다.
    void printOsc52("c;%%%broken");
    term.write("next output");

    await vi.waitFor(
      () => expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("next output"),
      { timeout: 200, interval: 10 },
    );
    expect(clipboard).toEqual([]);
  });

  it("거는 것보다 먼저 쓴 출력의 OSC 52는 무시된다", async () => {
    // 기다리지 않는다 — 재생한 출력은 처리기를 거는 순간 아직 해석되지 않았을 수 있다.
    void printOsc52(`c;${base64Utf8("지난 복사 old")}`);
    attachOsc52(term, { allowWrite: true, writeClipboard });

    await printOsc52(`c;${base64Utf8("새 복사 new")}`);

    expect(clipboard).toEqual(["새 복사 new"]);
  });

  it("UTF-8이 아닌 OSC 52는 무시된다", async () => {
    attachOsc52(term, { allowWrite: true, writeClipboard });

    await printOsc52(`c;${btoa("\xff\xfe")}`);

    expect(clipboard).toEqual([]);
  });

  it("클립보드에 쓰지 못하면 던지지 않고 경고를 남긴다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const denied = new Error("NotAllowedError");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(denied) },
    });

    await writeSystemClipboard("복사한 글");

    expect(warn).toHaveBeenCalledWith(expect.any(String), denied);
    warn.mockRestore();
  });
});
