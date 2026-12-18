/**
 * What the screen-covering viewer did, checked again now that it is a dock tab
 * (T06 — spec §2 "덮개 제거 후 동작 보존", 무음 유실 금지). The list comes from
 * the pre-T06 code (`FilePeekViewer` / `CommitFileView` / `FolderTree` /
 * `CommitFilesSidebar` / `ArchivePanel` at 09f8d70): a search hit shows the raw
 * source at its line, `v` starts over on a new file, a commit file's Esc / Ctrl+←
 * go back to the commit list, a dropped file has no Ctrl+E, a file that cannot be
 * read says why, the archive's 요약 opens in the viewer. `ViewerPanel.test.tsx`
 * covers the tree-file Esc / Ctrl+← / Ctrl+E / v keys and the tab head.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));

import { ViewerPanel } from "./ViewerPanel";
import { ArchivePanel } from "./ArchivePanel";
import { SurfaceProvider, type SurfaceId } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import { keepDropped, type ViewerParams, type ViewerSource } from "../state/viewerPanels";
import type { IDockviewPanelProps } from "dockview-react";

// jsdom has no layout — CodeMirror's measure step asks a Range for its rects.
const emptyRects = Object.assign([] as unknown as DOMRectList, { item: () => null });
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINES = Array.from({ length: 12 }, (_, i) => `line-${i + 1}`).join("\n");

let host: HTMLDivElement;
let root: Root;
let tree: HTMLDivElement;
let commitList: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: { path?: string }) => {
    if (cmd === "acp_read_file") {
      const p = args.path ?? "";
      if (p.endsWith("big.log")) throw "파일이 너무 큽니다 (5120KB 초과)";
      if (p.endsWith(".bin")) throw "Cannot read file: I/O error"; // what read_to_string's InvalidData becomes (io_message)
      if (p.endsWith(".md")) return `# Title ${p}\n\n${LINES}\n`;
      return `${LINES}\n`;
    }
    // the commit file's diff / content — never answered here (stays loading)
    return new Promise(() => {});
  });
  useAppStore.setState({
    editorOpenRequest: { primary: null, secondary: null },
    previewPath: { primary: null, secondary: null },
    viewerRequest: { primary: null, secondary: null },
  });
  tree = document.createElement("div");
  tree.id = "folder-tree";
  tree.tabIndex = 0;
  commitList = document.createElement("div");
  commitList.className = "commit-files";
  commitList.tabIndex = 0;
  document.body.append(tree, commitList);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  tree.remove();
  commitList.remove();
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });

/** Render a viewer tab; calling it again with the same `api` is dockview's
 * `updateParameters` on the same panel (the preview tab reused). */
async function render(
  source: ViewerSource,
  opts: { preview?: boolean; surfaceId?: SurfaceId | null; api?: ReturnType<typeof fakeApi> } = {},
) {
  const api = opts.api ?? fakeApi();
  const params: ViewerParams = { kind: "viewer", source, ...(opts.preview ? { preview: true as const } : {}) };
  const props = { params, api } as unknown as IDockviewPanelProps<ViewerParams>;
  const panel = <ViewerPanel {...props} />;
  await act(async () =>
    root.render(
      opts.surfaceId === null ? (
        panel
      ) : (
        <SurfaceProvider surfaceId={opts.surfaceId ?? "primary"} project="/p">
          {panel}
        </SurfaceProvider>
      ),
    ),
  );
  await settle();
  return api;
}
function fakeApi(id = "viewer-m-1") {
  return { id, close: vi.fn(), updateParameters: vi.fn() };
}
const press = async (el: Element, init: KeyboardEventInit) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
  });
const peek = () => host.querySelector<HTMLElement>(".peek-viewer")!;

describe("a search hit opens the raw source at its line", () => {
  it("a markdown hit with a line shows the raw source (not 뷰모드) with that line selected", async () => {
    await render({ kind: "file", path: "/p/r.md", line: 6 }, { preview: true });
    expect(host.querySelector(".peek-md")).toBeNull();
    expect(host.querySelector(".cm-editor")).not.toBeNull();
    // the selection is the hit's line (doc line 6 = "line-4": "# Title", "", line-1…)
    expect(host.querySelector(".cm-activeLine")?.textContent).toBe("line-4");
  });

  it("the preview reused for another hit in the same file moves to the new line", async () => {
    const api = await render({ kind: "file", path: "/p/a.ts", line: 2 }, { preview: true });
    expect(host.querySelector(".cm-activeLine")?.textContent).toBe("line-2");
    await render({ kind: "file", path: "/p/a.ts", line: 9 }, { preview: true, api });
    expect(host.querySelector(".cm-activeLine")?.textContent).toBe("line-9");
  });
});

describe("v (뷰모드) starts over on a new file in the same preview tab", () => {
  it("raw on a.md, then b.md is shown in 뷰모드 again", async () => {
    const api = await render({ kind: "file", path: "/p/a.md" }, { preview: true });
    await press(peek(), { key: "v" });
    expect(host.querySelector(".peek-md")).toBeNull();
    await render({ kind: "file", path: "/p/b.md" }, { preview: true, api });
    expect(host.querySelector(".peek-md")).not.toBeNull();
    expect(host.querySelector(".peek-md")!.textContent).toContain("Title /p/b.md");
  });

  it("v does nothing on a non-markdown file (always raw)", async () => {
    await render({ kind: "file", path: "/p/a.ts" }, { preview: true });
    await press(peek(), { key: "v" });
    expect(host.querySelector(".cm-editor")).not.toBeNull();
    expect(host.querySelector(".peek-md")).toBeNull();
  });
});

describe("the preview tab tells the tree which file it shows — also while reused", () => {
  it("a.ts → b.ts in the same preview tab moves the highlighted row to b.ts", async () => {
    const api = await render({ kind: "file", path: "/p/a.ts" }, { preview: true, surfaceId: "secondary" });
    expect(useAppStore.getState().previewPath.secondary).toBe("/p/a.ts");
    await render({ kind: "file", path: "/p/b.ts" }, { preview: true, surfaceId: "secondary", api });
    expect(useAppStore.getState().previewPath.secondary).toBe("/p/b.ts");
    expect(useAppStore.getState().previewPath.primary).toBeNull();
  });
});

describe("a commit file tab goes back to the commit list", () => {
  const C = "c".repeat(40);
  const commitFile: ViewerSource = { kind: "commit", root: "/r", commit: C, path: "x.ts" };
  const view = () => host.querySelector<HTMLElement>(".commit-file-view")!;

  it("Esc on the preview closes it and focuses the commit list", async () => {
    const api = await render(commitFile, { preview: true });
    view().focus();
    await press(view(), { key: "Escape" });
    expect(api.close).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(commitList);
  });

  it("Esc on a pinned commit file keeps it and focuses the commit list", async () => {
    const api = await render(commitFile);
    view().focus();
    await press(view(), { key: "Escape" });
    expect(api.close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(commitList);
  });

  it("Ctrl+← focuses the commit list without closing", async () => {
    const api = await render(commitFile, { preview: true });
    view().focus();
    await press(view(), { key: "ArrowLeft", ctrlKey: true });
    expect(api.close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(commitList);
  });

  it("the commit file view is focusable — Ctrl+→ from the list has a target", async () => {
    await render(commitFile, { preview: true });
    const first = host.querySelector<HTMLElement>("[data-viewer-id] [tabindex]");
    expect(first).toBe(view());
  });
});

describe("a dropped file tab", () => {
  it("has no Ctrl+E (no disk path) and says so in its hint; Esc keeps the tab and focuses the tree", async () => {
    const source = keepDropped({ name: "notes.md", text: "# dropped" });
    const api = await render(source);
    expect(peek().textContent).not.toContain("Ctrl+E");
    expect(host.querySelector(".peek-md")?.textContent).toContain("dropped");
    peek().focus();
    await press(peek(), { key: "e", ctrlKey: true });
    expect(useAppStore.getState().editorOpenRequest.primary).toBeNull();
    expect(api.close).not.toHaveBeenCalled();
    await press(peek(), { key: "Escape" });
    expect(api.close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(tree);
  });

  it("a dropped image shows the image", async () => {
    const source = keepDropped({ name: "pic.png", imageUrl: "blob:pic" });
    await render(source);
    expect(host.querySelector<HTMLImageElement>("img.peek-img")?.getAttribute("src")).toBe("blob:pic");
  });
});

describe("a file that cannot be shown says why (무음 유실 금지)", () => {
  it("too large: the tab names the file and the size limit", async () => {
    await render({ kind: "file", path: "/p/big.log" }, { preview: true });
    const err = host.querySelector(".peek-err")?.textContent ?? "";
    expect(err).toContain("/p/big.log");
    expect(err).toContain("너무 큽니다");
    expect(host.querySelector(".cm-editor")).toBeNull();
  });

  it("a file that is there but cannot be shown (too large · binary) is not said to be moved or deleted", async () => {
    for (const path of ["/p/big.log", "/p/x.bin"]) {
      await render({ kind: "file", path }, { preview: true });
      const err = host.querySelector(".peek-err")?.textContent ?? "";
      expect(err).toContain(path);
      expect(err).not.toContain("지워졌");
      expect(err).not.toContain("옮겨졌");
    }
  });

  it("binary (not UTF-8): the tab names the file and the read error", async () => {
    await render({ kind: "file", path: "/p/x.bin" }, { preview: true });
    const err = host.querySelector(".peek-err")?.textContent ?? "";
    expect(err).toContain("/p/x.bin");
    expect(err).toContain("I/O error");
  });
});

describe("a pinned tab moved out to another window (no surface)", () => {
  it("Esc keeps it and does not throw", async () => {
    const api = await render({ kind: "file", path: "/p/a.ts" }, { surfaceId: null });
    peek().focus();
    await press(peek(), { key: "Escape" });
    expect(api.close).not.toHaveBeenCalled();
  });

  it("has no Ctrl+E — no editor in that window takes the request — and its hint does not offer it", async () => {
    const api = await render({ kind: "file", path: "/p/a.ts" }, { surfaceId: null });
    expect(host.querySelector(".peek-hint")?.textContent).not.toContain("Ctrl+E");
    await press(peek(), { key: "e", ctrlKey: true });
    expect(useAppStore.getState().editorOpenRequest).toEqual({ primary: null, secondary: null });
    expect(api.close).not.toHaveBeenCalled();
  });
});

describe("④ archive — 요약 opens the session summary in this surface's viewer", () => {
  it("요약 asks this surface for a preview tab of the summary", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "archive_list")
        return [
          {
            project: "/p",
            index_path: null,
            sessions: [
              {
                dir: "/a/s1",
                book_path: "/a/s1/book.html",
                summary_path: "/a/s1/summary.md",
                uuid: "u1",
                title: "t",
                date: "2026-12-16",
                turns: 1,
                history: [],
              },
            ],
          },
        ];
      return null;
    });
    await act(async () =>
      root.render(
        <SurfaceProvider surfaceId="secondary" project="/p">
          <ArchivePanel />
        </SurfaceProvider>,
      ),
    );
    await settle();
    const btn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "요약");
    expect(btn).toBeDefined();
    await act(async () => btn!.click());
    expect(useAppStore.getState().viewerRequest.secondary).toEqual({
      sources: [{ kind: "file", path: "/a/s1/summary.md" }],
    });
    expect(useAppStore.getState().viewerRequest.primary).toBeNull();
  });
});
