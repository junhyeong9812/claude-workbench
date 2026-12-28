/**
 * TerminalPanel이 OSC 52(프로그램이 보내는 복사 신호)를 어느 터미널에 허락하는가.
 * 진짜 패널과 진짜 xterm을 마운트하고 `invoke`/`listen`만 가짜로 바꾼다.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { IDockviewPanelProps } from "dockview-react";
import type { SnapshotResult, TerminalOutputEvent } from "../types";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

type Handler = (e: { payload: unknown }) => void;
const handlers = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, h: Handler) => {
    handlers.set(name, h);
    return () => handlers.delete(name);
  }),
}));

import { TerminalPanel, type TerminalParams } from "./TerminalPanel";
import { ptyEventName } from "./pty";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSION = 7;
let host: HTMLDivElement;
let root: Root;
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // jsdom에 없는 것들 — xterm의 open()과 패널이 부른다.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  handlers.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) =>
    cmd === "terminal_snapshot" ? ({ data: "", last_seq: 0 } satisfies SnapshotResult) : undefined,
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "clipboard");
});

/** 이 종류의 터미널을 열고, 안의 프로그램이 "copied"를 복사하라는 신호와 화면 글을 낸다. */
async function openAndCopy(kind: TerminalParams["kind"]) {
  const props = {
    params: { kind, sessionId: SESSION },
    api: { id: "p1", isActive: true, onDidActiveChange: () => ({ dispose() {} }) },
  } as unknown as IDockviewPanelProps<TerminalParams>;
  await act(async () => root.render(<TerminalPanel {...props} />));
  const payload: TerminalOutputEvent = {
    session_id: SESSION,
    seq: 1,
    data: btoa(`\x1b]52;c;${btoa("copied")}\x07printed`),
  };
  handlers.get(ptyEventName(SESSION))!({ payload });
  // 화면에 뒤의 글이 나왔으면 앞의 신호도 해석된 것이다.
  await vi.waitFor(() => expect(host.querySelector(".xterm-rows")?.textContent).toContain("printed"));
}

it("로컬 터미널의 복사 신호는 클립보드에 쓰고 SSH 터미널의 것은 쓰지 않는다", async () => {
  await openAndCopy("ssh");
  expect(writeText).not.toHaveBeenCalled();

  act(() => root.unmount());
  root = createRoot(host);
  await openAndCopy("terminal");
  expect(writeText.mock.calls).toEqual([["copied"]]);
});
