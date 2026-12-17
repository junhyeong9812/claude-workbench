/**
 * The viewer's JSON 뷰모드 (T07): a `.json` file opens re-indented in the same
 * read-only CodeMirror (fold gutter on), `v` / the toggle switch to the original,
 * a file that cannot be indented shows the original with the reason, a search
 * hit's line is the original's, and Ctrl+E opens the file on disk (never the
 * indented text). Mounted through `ViewerPanel`, as the tree opens it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { foldCode, foldedRanges } from "@codemirror/language";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));

import { ViewerPanel } from "./ViewerPanel";
import { SurfaceProvider } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import type { ViewerParams, ViewerSource } from "../state/viewerPanels";
import type { IDockviewPanelProps } from "dockview-react";

// jsdom has no layout — CodeMirror's measure step asks a Range for its rects.
const emptyRects = Object.assign([] as unknown as DOMRectList, { item: () => null });
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ONE_LINE = '{"a":1,"b":{"c":[true,null]},"d":"x"}';
const PRETTY = '{\n  "a": 1,\n  "b": {\n    "c": [\n      true,\n      null\n    ]\n  },\n  "d": "x"\n}';
const FILES: Record<string, string> = {
  "/p/a.json": ONE_LINE,
  "/p/B.JSON": "[1,2]",
  "/p/comment.json": '{\n  // note\n  "a": 1\n}',
  "/p/big.json": JSON.stringify(Array.from({ length: 30_000 }, (_, i) => i)),
  "/p/bigint.json": '{"id": 12345678901234567890}',
  "/p/lines.json": '{\n"k1": 1,\n"k2": 2,\n"k3": 3\n}',
  "/p/a.jsonl": '{"a":1}\n{"b":2}',
  "/p/a.ts": "const a = 1;\n",
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: { path: string }) => {
    if (cmd === "acp_read_file") return FILES[args.path] ?? "";
    return null;
  });
  useAppStore.setState({
    editorOpenRequest: { primary: null, secondary: null },
    previewPath: { primary: null, secondary: null },
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function fakeApi() {
  return { id: "viewer-m-1", close: vi.fn(), updateParameters: vi.fn() };
}
/** Render a viewer tab; again with the same `api` = the preview tab reused. */
async function render(source: ViewerSource, api = fakeApi()) {
  const params: ViewerParams = { kind: "viewer", source, preview: true };
  const props = { params, api } as unknown as IDockviewPanelProps<ViewerParams>;
  await act(async () =>
    root.render(
      <SurfaceProvider surfaceId="primary" project="/p">
        <ViewerPanel {...props} />
      </SurfaceProvider>,
    ),
  );
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
  return api;
}
const viewer = () => host.querySelector<HTMLElement>(".peek-viewer")!;
const key = async (init: KeyboardEventInit) =>
  act(async () => {
    viewer().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
  });
const cm = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
const shown = () => cm().state.doc.toString();
const toggle = () => host.querySelector<HTMLButtonElement>(".claudeterm-viewmode-btn");
const note = () => host.querySelector(".peek-note")?.textContent ?? null;

describe("뷰모드 is the JSON indented, in the read-only CodeMirror", () => {
  it("a one-line .json opens indented, with the toggle offering the original", async () => {
    await render({ kind: "file", path: "/p/a.json" });
    expect(shown()).toBe(PRETTY);
    expect(toggle()?.textContent).toBe("원본 보기");
    expect(toggle()?.disabled).toBe(false);
    expect(cm().state.readOnly).toBe(true);
    expect(note()).toBeNull();
  });

  it(".JSON in capitals too", async () => {
    await render({ kind: "file", path: "/p/B.JSON" });
    expect(shown()).toBe("[\n  1,\n  2\n]");
  });

  it("objects and arrays fold (fold gutter on, the folded range is the object's inside)", async () => {
    await render({ kind: "file", path: "/p/a.json" });
    expect(host.querySelector(".cm-foldGutter")).not.toBeNull();
    const view = cm();
    // cursor on line 3 (`  "b": {`) and fold it
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.line(3).to } });
      foldCode(view);
    });
    const folded: [number, number][] = [];
    foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
      folded.push([from, to]);
    });
    expect(folded).toHaveLength(1);
    const [from, to] = folded[0];
    expect(view.state.doc.lineAt(from).number).toBe(3);
    expect(view.state.doc.lineAt(to).number).toBe(8); // the closing `  }`
  });

  it("v and the toggle switch to the original and back", async () => {
    await render({ kind: "file", path: "/p/a.json" });
    await key({ key: "v" });
    expect(shown()).toBe(ONE_LINE);
    expect(toggle()?.textContent).toBe("뷰모드 보기");
    await act(async () => toggle()!.click());
    expect(shown()).toBe(PRETTY);
  });

  it("other files have no toggle and v does nothing — .jsonl included", async () => {
    for (const path of ["/p/a.ts", "/p/a.jsonl"]) {
      await render({ kind: "file", path });
      expect(toggle()).toBeNull();
      await key({ key: "v" });
      expect(shown()).toBe(FILES[path]);
    }
  });

  it("a new file in the same preview tab starts in 뷰모드 again", async () => {
    const api = await render({ kind: "file", path: "/p/a.json" });
    await key({ key: "v" });
    expect(shown()).toBe(ONE_LINE);
    await render({ kind: "file", path: "/p/B.JSON" }, api);
    expect(shown()).toBe("[\n  1,\n  2\n]");
  });
});

describe("when the JSON cannot be indented, the original shows with the reason", () => {
  it("a comment: original text, one-line reason, toggle says raw and is off, v does nothing", async () => {
    await render({ kind: "file", path: "/p/comment.json" });
    expect(shown()).toBe(FILES["/p/comment.json"]);
    expect(note()).toMatch(/^JSON 으로 읽을 수 없어 원문을 보입니다 — \S/);
    expect(toggle()?.textContent).toBe("뷰모드 보기");
    expect(toggle()?.disabled).toBe(true);
    await key({ key: "v" });
    expect(shown()).toBe(FILES["/p/comment.json"]);
    expect(note()).not.toBeNull();
  });

  it("over the line cap: original text and the cap named", async () => {
    await render({ kind: "file", path: "/p/big.json" });
    expect(shown()).toBe(FILES["/p/big.json"]);
    expect(note()).toBe(
      `들여쓰면 ${(30_002).toLocaleString()}줄 — 상한 ${(30_000).toLocaleString()}줄을 넘어 원문을 보입니다`,
    );
  });

  it("a value written differently once re-serialized (big integer) says so; the original has no note", async () => {
    await render({ kind: "file", path: "/p/bigint.json" });
    expect(note()).toContain("표기가 원문과 다른 곳이 있습니다");
    await key({ key: "v" });
    expect(shown()).toBe(FILES["/p/bigint.json"]);
    expect(note()).toBeNull();
  });
});

describe("a search hit's line is the original's", () => {
  it("a .json hit with a line opens the original with that line selected", async () => {
    await render({ kind: "file", path: "/p/lines.json", line: 3 });
    expect(shown()).toBe(FILES["/p/lines.json"]);
    const sel = cm().state.selection.main;
    expect(cm().state.sliceDoc(sel.from, sel.to)).toBe('"k2": 2,');
  });

  it("switching to 뷰모드 there does not select the original's line number in the indented text", async () => {
    await render({ kind: "file", path: "/p/lines.json", line: 3 });
    await key({ key: "v" });
    expect(shown()).toBe('{\n  "k1": 1,\n  "k2": 2,\n  "k3": 3\n}');
    expect(cm().state.selection.main.empty).toBe(true);
  });
});

describe("the file is not changed", () => {
  it("Ctrl+E in 뷰모드 asks for an editor of the file path — no text goes with it", async () => {
    await render({ kind: "file", path: "/p/a.json" });
    expect(shown()).toBe(PRETTY);
    await key({ key: "e", ctrlKey: true });
    expect(useAppStore.getState().editorOpenRequest.primary).toEqual({ path: "/p/a.json" });
    // the only backend call the viewer made is the read
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["acp_read_file"]);
  });
});
