/**
 * The viewer tab (T06): what Esc / Ctrl+← / Ctrl+E / v do inside it now that it
 * is a tab instead of a cover, what a restored tab says when its file is gone,
 * and the preview tab's italic title + double-click pin.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));

import { ViewerPanel, ViewerTab } from "./ViewerPanel";
import { SurfaceProvider, type SurfaceId } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import type { ViewerParams, ViewerSource } from "../state/viewerPanels";
import type { IDockviewPanelHeaderProps, IDockviewPanelProps } from "dockview-react";

// jsdom has no layout — CodeMirror's measure step asks a Range for its rects.
const emptyRects = Object.assign([] as unknown as DOMRectList, { item: () => null });
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let tree: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: { path: string }) => {
    if (cmd === "acp_read_file") {
      // the message `acp_read_file` gives for a missing file (commands.rs io_message)
      if (args.path.endsWith("gone.ts")) throw "Cannot read file: path not found";
      return args.path.endsWith(".md") ? "# Title\n\nbody\n" : "const a = 1;\n";
    }
    return null;
  });
  useAppStore.setState({
    editorOpenRequest: { primary: null, secondary: null },
    previewPath: { primary: null, secondary: null },
  });
  tree = document.createElement("div");
  tree.id = "folder-tree";
  tree.tabIndex = 0;
  document.body.appendChild(tree);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  tree.remove();
});

function fakeApi(id = "viewer-m-1") {
  return { id, close: vi.fn(), updateParameters: vi.fn() };
}

async function mount(source: ViewerSource, opts: { preview?: boolean; surfaceId?: SurfaceId } = {}) {
  const api = fakeApi();
  const params: ViewerParams = { kind: "viewer", source, ...(opts.preview ? { preview: true as const } : {}) };
  const props = { params, api } as unknown as IDockviewPanelProps<ViewerParams>;
  await act(async () =>
    root.render(
      <SurfaceProvider surfaceId={opts.surfaceId ?? "primary"} project="/p">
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

describe("Esc / Ctrl+← — leaving the viewer", () => {
  it("Esc on the preview tab closes it and returns focus to the tree", async () => {
    const api = await mount({ kind: "file", path: "/p/a.ts" }, { preview: true });
    viewer().focus();
    await key({ key: "Escape" });
    expect(api.close).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(tree);
  });

  it("Esc on a pinned tab keeps it open and only returns focus", async () => {
    const api = await mount({ kind: "file", path: "/p/a.ts" });
    viewer().focus();
    await key({ key: "Escape" });
    expect(api.close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(tree);
  });

  it("Ctrl+← returns focus without closing (preview too)", async () => {
    const api = await mount({ kind: "file", path: "/p/a.ts" }, { preview: true });
    viewer().focus();
    await key({ key: "ArrowLeft", ctrlKey: true });
    expect(api.close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(tree);
  });

  it("on the secondary surface focus returns to that surface's tree", async () => {
    const second = document.createElement("div");
    second.id = "folder-tree-secondary";
    second.tabIndex = 0;
    document.body.appendChild(second);
    try {
      await mount({ kind: "file", path: "/p/a.ts" }, { preview: true, surfaceId: "secondary" });
      viewer().focus();
      await key({ key: "Escape" });
      expect(document.activeElement).toBe(second);
    } finally {
      second.remove();
    }
  });
});

describe("Ctrl+E and v keep working", () => {
  it("Ctrl+E asks this surface for an editor tab of the file and closes the viewer tab", async () => {
    const api = await mount({ kind: "file", path: "/p/a.ts" }, { surfaceId: "secondary" });
    await key({ key: "e", ctrlKey: true });
    expect(useAppStore.getState().editorOpenRequest.secondary).toEqual({ path: "/p/a.ts" });
    expect(api.close).toHaveBeenCalledTimes(1);
  });

  it("v toggles a markdown file between 뷰모드 and the raw source", async () => {
    await mount({ kind: "file", path: "/p/r.md" }, { preview: true });
    expect(host.querySelector(".peek-md")).not.toBeNull();
    await key({ key: "v" });
    expect(host.querySelector(".peek-md")).toBeNull();
    expect(host.querySelector(".cm-editor")).not.toBeNull();
  });
});

describe("a tab whose file is gone says so", () => {
  it("a restored pinned tab of a deleted file names the file and why", async () => {
    await mount({ kind: "file", path: "/p/gone.ts" });
    const err = host.querySelector(".peek-err")?.textContent ?? "";
    expect(err).toContain("옮겨졌거나 지워졌을 수 있습니다");
    expect(err).toContain("/p/gone.ts");
    expect(err).toContain("path not found");
  });

  it("a drop tab whose content is gone (restart) says to drop it again", async () => {
    await mount({ kind: "dropped", key: "gone", name: "x.md" });
    expect(host.textContent).toContain("다시 끌어다 놓으세요");
  });
});

describe("the preview tab tells the tree which file it shows", () => {
  it("while mounted it records its file for its surface; unmounting clears it", async () => {
    await mount({ kind: "file", path: "/p/a.ts" }, { preview: true });
    expect(useAppStore.getState().previewPath.primary).toBe("/p/a.ts");
    await act(async () => root.render(<div />));
    expect(useAppStore.getState().previewPath.primary).toBeNull();
  });

  it("a pinned tab does not", async () => {
    await mount({ kind: "file", path: "/p/a.ts" });
    expect(useAppStore.getState().previewPath.primary).toBeNull();
  });
});

describe("the viewer tab head", () => {
  const renderTab = async (params: ViewerParams) => {
    const api = { ...fakeApi(), title: "a.ts", onDidTitleChange: () => ({ dispose() {} }) };
    const props = { params, api, containerApi: {} } as unknown as IDockviewPanelHeaderProps;
    await act(async () => root.render(<ViewerTab {...props} />));
    return api;
  };

  it("a preview tab is marked (italic title) and a double-click pins it", async () => {
    const api = await renderTab({ kind: "viewer", source: { kind: "file", path: "/p/a.ts" }, preview: true });
    const tab = host.querySelector<HTMLElement>(".dv-default-tab")!;
    expect(tab.hasAttribute("data-viewer-preview")).toBe(true);
    await act(async () => tab.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(api.updateParameters).toHaveBeenCalledWith({ preview: undefined });
  });

  it("a pinned tab is not marked and a double-click does nothing", async () => {
    const api = await renderTab({ kind: "viewer", source: { kind: "file", path: "/p/a.ts" } });
    const tab = host.querySelector<HTMLElement>(".dv-default-tab")!;
    expect(tab.hasAttribute("data-viewer-preview")).toBe(false);
    await act(async () => tab.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(api.updateParameters).not.toHaveBeenCalled();
  });
});
