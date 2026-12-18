/**
 * The window's OS file drop (`installWorkareaDrop`, wired once by App): a file
 * dropped on the work area opens as a pinned viewer tab of the surface it was
 * dropped on — the secondary surface's frame sends it there — and a drop outside
 * the work area opens nothing (T06 — spec §2 "표면별 소유", 진입점 ⑤ OS 드롭).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));

import { installWorkareaDrop } from "./workareaDrop";
import { useAppStore } from "../state/store";
import { droppedFile, type ViewerRequest } from "../state/viewerPanels";

// jsdom's Blob has no arrayBuffer() — read it the way jsdom can.
Blob.prototype.arrayBuffer ??= function (this: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(this);
  });
};
const alert = vi.spyOn(window, "alert").mockImplementation(() => {});

let uninstall: () => void;
let pane: HTMLDivElement;
let inPrimary: HTMLSpanElement;
let inSecondary: HTMLSpanElement;
let outside: HTMLSpanElement;

beforeEach(() => {
  useAppStore.setState({ viewerRequest: { primary: null, secondary: null } });
  alert.mockClear();
  pane = document.createElement("div");
  pane.className = "pane-main";
  inPrimary = document.createElement("span");
  const frame = document.createElement("div");
  frame.className = "dual-secondary";
  inSecondary = document.createElement("span");
  frame.appendChild(inSecondary);
  pane.append(inPrimary, frame);
  outside = document.createElement("span");
  document.body.append(pane, outside);
  uninstall = installWorkareaDrop();
});

afterEach(() => {
  uninstall();
  pane.remove();
  outside.remove();
});

function drop(target: Element, files: File[]) {
  const ev = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "dataTransfer", { value: { types: ["Files"], files } });
  target.dispatchEvent(ev);
}
const bodies = (req: ViewerRequest | null) =>
  (req?.sources ?? []).map((s) => (s.kind === "dropped" ? droppedFile(s.key)?.text : s.kind));

describe("a file dropped on the work area opens in the surface it was dropped on", () => {
  it("on the primary surface → the primary slot, as a pinned tab with its content", async () => {
    drop(inPrimary, [new File(["hello"], "a.txt")]);
    await vi.waitFor(() => expect(useAppStore.getState().viewerRequest.primary).not.toBeNull());
    const req = useAppStore.getState().viewerRequest.primary;
    expect(req?.pin).toBe(true);
    expect(bodies(req)).toEqual(["hello"]);
    expect(useAppStore.getState().viewerRequest.secondary).toBeNull();
    expect(alert).not.toHaveBeenCalled();
  });

  it("inside the secondary surface's frame → the secondary slot", async () => {
    drop(inSecondary, [new File(["one"], "1.md"), new File(["two"], "2.md")]);
    await vi.waitFor(() => expect(useAppStore.getState().viewerRequest.secondary).not.toBeNull());
    expect(bodies(useAppStore.getState().viewerRequest.secondary)).toEqual(["one", "two"]);
    expect(useAppStore.getState().viewerRequest.primary).toBeNull();
  });

  it("outside the work area → nothing opens", async () => {
    drop(outside, [new File(["x"], "x.txt")]);
    await new Promise((r) => setTimeout(r, 20));
    expect(useAppStore.getState().viewerRequest).toEqual({ primary: null, secondary: null });
  });
});
