/**
 * Claude 터미널의 Shift+Enter 규칙. 진짜 xterm Terminal에 키 이벤트를 보내고,
 * 세션으로 나간 바이트로 판정한다.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { handleShiftEnter } from "./terminalShiftEnter";

let term: Terminal;
/** 세션으로 나간 글 전부. */
let sent: string[];

beforeEach(() => {
  // jsdom에는 matchMedia가 없고 xterm의 open()이 이것을 부른다.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  const host = document.createElement("div");
  document.body.append(host);
  term = new Terminal();
  term.open(host);
  term.attachCustomKeyEventHandler((e) => !handleShiftEnter(term, e));
  sent = [];
  term.onData((d) => sent.push(d));
});

afterEach(() => {
  term.dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function key(type: string, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent(type, {
    key: "Enter",
    keyCode: 13,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  term.textarea!.dispatchEvent(event);
  return event;
}

it("Shift+Enter는 줄바꿈 신호만 한 번 보내고 전송하지 않는다", () => {
  const down = key("keydown", { shiftKey: true });
  // keydown을 막아도 keypress가 오는 경우까지 본다 — xterm은 keypress로도 CR을 보낸다.
  const press = key("keypress", { shiftKey: true, charCode: 13 });
  key("keyup", { shiftKey: true });

  expect(sent).toEqual(["\x1b\r"]);
  // 막지 않으면 웹뷰가 숨은 textarea에 줄바꿈을 넣는다.
  expect([down.defaultPrevented, press.defaultPrevented]).toEqual([true, true]);
});

it("Shift 없는 Enter는 전과 같이 전송한다", () => {
  const down = key("keydown", {});
  // 브라우저는 keydown이 막히면 keypress를 보내지 않는다.
  if (!down.defaultPrevented) key("keypress", { charCode: 13 });
  key("keyup", {});

  expect(sent).toEqual(["\r"]);
});

it("입력기가 가져간 Shift+Enter(229)는 줄을 바꾸지 않는다", async () => {
  key("keydown", { shiftKey: true, keyCode: 229 });
  // xterm은 229 뒤의 textarea 변화를 다음 턴에 보낸다.
  await new Promise((done) => setTimeout(done, 0));

  expect(sent).toEqual([]);
});
