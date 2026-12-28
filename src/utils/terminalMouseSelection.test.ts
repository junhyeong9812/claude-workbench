/**
 * 마우스 모드의 Option+드래그 선택 규칙. 진짜 xterm Terminal에 마우스 이벤트를 보내고,
 * 선택된 글과 세션으로 나간 바이트로 판정한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// xterm은 불러올 때 한 번 Mac인지 정하고, Node에서는 늘 아니라고 본다. 불러오는 동안만
// Mac의 브라우저로 보이게 한다.
const restorePlatform = vi.hoisted(() => {
  const { process } = globalThis as unknown as { process: object };
  const title = Object.getOwnPropertyDescriptor(process, "title")!;
  Reflect.deleteProperty(process, "title");
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
  return () => {
    Object.defineProperty(process, "title", title);
    Reflect.deleteProperty(navigator, "platform");
  };
});
import { Terminal } from "@xterm/xterm";
import { attachMouseSelection } from "./terminalMouseSelection";
restorePlatform();

const CELL = { width: 10, height: 20 };
/** Claude CLI가 시작할 때 켜는 마우스 모드. */
const MOUSE_ON = "\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h";

let term: Terminal;
let detach: () => void;
/** 세션으로 나간 글 전부. */
let sent: string[];

beforeEach(async () => {
  // jsdom에는 matchMedia와 배치가 없다 — 글자 한 칸의 크기를 정해 준다.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(CELL.width * 32);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(CELL.height);
  const style = document.createElement("style");
  style.textContent = "* { padding: 0px; }";
  const host = document.createElement("div");
  document.body.append(style, host);
  term = new Terminal();
  term.open(host);
  detach = attachMouseSelection(host, term);
  sent = [];
  term.onData((d) => sent.push(d));
  await print("abcdef\r\nghijkl\r\n");
});

afterEach(() => {
  detach();
  term.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function print(data: string): Promise<void> {
  return new Promise((done) => term.write(data, done));
}

/** (col, row) 칸의 왼쪽 끝에서 난 마우스 이벤트. */
function mouse(type: string, col: number, row: number, init: MouseEventInit = {}) {
  term.element!.querySelector(".xterm-screen")!.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: col * CELL.width + 1,
      clientY: row * CELL.height + 1,
      ...init,
    }),
  );
}

function optionDrag(from: [number, number], to: [number, number]) {
  mouse("mousedown", ...from, { altKey: true, buttons: 1 });
  // 이동은 여러 번 온다 — 두 번째부터는 이미 선택이 있는 상태다.
  mouse("mousemove", from[0] + 1, from[1], { altKey: true, buttons: 1 });
  mouse("mousemove", ...to, { altKey: true, buttons: 1 });
  mouse("mouseup", ...to, { altKey: true });
}

function optionClick(col: number, row: number) {
  mouse("mousedown", col, row, { altKey: true, buttons: 1 });
  mouse("mouseup", col, row, { altKey: true });
}

describe("마우스 모드", () => {
  beforeEach(() => print(MOUSE_ON));

  it("Option+드래그한 글자는 마우스가 다른 칸으로 움직이고 Cmd+C를 눌러도 선택되어 있다", () => {
    optionDrag([1, 0], [4, 0]);
    expect(term.getSelection()).toBe("bcd");

    mouse("mousemove", 8, 3);
    for (const [key, keyCode] of [["Meta", 91], ["c", 67]] as const) {
      term.textarea!.dispatchEvent(
        new KeyboardEvent("keydown", { key, keyCode, metaKey: true, bubbles: true }),
      );
    }

    expect(term.getSelection()).toBe("bcd");
    expect(sent).toEqual([]);
  });

  it("선택이 없으면 마우스 이동은 프로그램에 전달된다", () => {
    mouse("mousemove", 8, 3);

    expect(sent).toEqual(["\x1b[<35;9;4M"]);
  });

  it("드래그 없이 Option+클릭해도 화살표 키가 나가지 않는다", () => {
    optionClick(3, 0);

    expect(sent).toEqual([]);
  });
});

describe("마우스 모드가 꺼진 셸", () => {
  // 프로그램이 마우스 모드를 켜고 쓴 뒤 끝나 셸로 돌아온 상태.
  beforeEach(async () => {
    await print(MOUSE_ON);
    optionClick(3, 0);
    await print("\x1b[?1003l\x1b[?1002l\x1b[?1000l");
    sent.length = 0;
  });

  it("Option+드래그는 사각형으로 선택한다", () => {
    optionDrag([1, 0], [4, 1]);

    expect(term.getSelection()).toBe("bcd\nhij");
  });

  it("Option+클릭은 커서를 그 칸으로 옮긴다", async () => {
    await print("prompt");

    optionClick(2, 2);

    expect(sent).toEqual(["\x1b[D".repeat(4)]);
  });
});
