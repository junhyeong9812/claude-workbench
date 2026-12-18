/**
 * The six ways a file used to open the screen-covering viewer now ask the dock
 * of the requesting surface for a viewer tab (T06 — spec §2 "덮개 제거 후 동작
 * 보존"): tree click, tree ↑/↓ follow, search result, archive, OS drop, commit
 * file. Each is checked by what it puts in the surface's `viewerRequest` slot —
 * the slot MainArea turns into a tab (`openViewer`, tested in viewerPanels).
 * Focus is part of the contract: browsing keeps it where it is; Enter / Ctrl+→
 * ask the tab to take it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));

import { FolderTree } from "./FolderTree";
import { ArchivePanel } from "./ArchivePanel";
import { CommitFilesSidebar } from "./CommitFilesSidebar";
import { SurfaceProvider, type SurfaceId } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import { registerDevDock, registerSurface, unregisterDevDock, unregisterSurface } from "../state/surfaceRegistry";
import {
  droppedFile,
  droppedViewerRequest,
  fileViewerRequest,
  surfaceOfDrop,
} from "../state/viewerPanels";
import type { DockviewApi } from "dockview-react";
import type { DirEntry } from "../types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no CSS.escape (the tree scrolls the moved row into view with it).
const g = globalThis as unknown as { CSS?: { escape?: (s: string) => string } };
g.CSS ??= {};
g.CSS.escape ??= (s: string) => s;
// …nor scrollIntoView.
Element.prototype.scrollIntoView ??= function () {};

const P = "/p";
const entry = (name: string, is_dir = false): DirEntry => ({
  name,
  path: `${P}/${name}`,
  is_dir,
  project_types: [],
});
const ENTRIES = [entry("a.ts"), entry("b.md"), entry("c.ts")];
/** What `read_dir` answers for the project root (the tree re-reads it on mount). */
let rootEntries: DirEntry[] = ENTRIES;
const C = "c".repeat(40);

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  rootEntries = ENTRIES;
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "read_dir") return rootEntries;
    if (cmd === "archive_list") return [{ project: P, index_path: "/k/INDEX.md", sessions: [] }];
    if (cmd === "git_commit_files")
      return [
        { path: "x.ts", status: "M" },
        { path: "y.ts", status: "A" },
      ];
    return null;
  });
  useAppStore.setState({
    projects: [{ path: P, name: "p", project_types: [], tree_state: { expanded: [] } }],
    activeProject: P,
    activeSurfaceId: "primary",
    projectModes: {},
    childrenCache: { [P]: ENTRIES },
    treeCursor: null,
    viewerRequest: { primary: null, secondary: null },
    editorOpenRequest: { primary: null, secondary: null },
    previewPath: { primary: null, secondary: null },
    gitHistory: null,
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function mount(el: React.ReactNode, surfaceId: SurfaceId = "primary") {
  await act(async () =>
    root.render(
      <SurfaceProvider surfaceId={surfaceId} project={P}>
        {el}
      </SurfaceProvider>,
    ),
  );
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}
const slot = (s: SurfaceId = "primary") => useAppStore.getState().viewerRequest[s];
const row = (name: string) => host.querySelector<HTMLElement>(`[data-tree-path="${P}/${name}"]`)!;
const key = async (el: HTMLElement, init: KeyboardEventInit) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
  });

/** A registered dock whose only tab is a viewer preview, on screen in its group
 * (or behind a terminal) — what `previewFollowing` / `closePreview` read. */
function previewDock(surfaceId: SurfaceId, path: string, onScreen = true) {
  const close = vi.fn();
  const preview = {
    id: "viewer-m-1",
    params: { kind: "viewer", source: { kind: "file", path }, preview: true },
    group: {} as { activePanel?: unknown },
    api: { close },
  };
  preview.group.activePanel = onScreen ? preview : { params: { kind: "terminal" } };
  const api = { panels: [preview], getPanel: () => undefined } as unknown as DockviewApi;
  registerSurface(surfaceId, api);
  return { close, done: () => unregisterSurface(surfaceId, api) };
}

describe("① tree click", () => {
  it("asks this surface's dock for the file's preview tab — focus stays on the tree", async () => {
    await mount(<FolderTree />);
    await act(async () => row("a.ts").click());
    expect(slot()).toEqual({ sources: [{ kind: "file", path: `${P}/a.ts` }] });
    expect(document.activeElement?.id).toBe("folder-tree");
  });

  it("from the secondary surface the request goes to the secondary dock", async () => {
    await mount(<FolderTree />, "secondary");
    await act(async () => row("b.md").click());
    expect(slot("secondary")).toEqual({ sources: [{ kind: "file", path: `${P}/b.md` }] });
    expect(slot("primary")).toBeNull();
  });

  it("a folder click opens nothing", async () => {
    rootEntries = [entry("src", true)];
    useAppStore.setState({ childrenCache: { [P]: rootEntries, [`${P}/src`]: [] } });
    await mount(<FolderTree />);
    await act(async () => row("src").click());
    expect(slot()).toBeNull();
  });
});

describe("② tree ↑/↓ follows the preview — focus stays on the tree", () => {
  it("with the preview on screen, each move asks for the next file and the tree keeps focus", async () => {
    const dock = previewDock("primary", `${P}/a.ts`);
    try {
      await mount(<FolderTree />);
      const tree = document.getElementById("folder-tree")!;
      tree.focus();
      useAppStore.setState({ treeCursor: `${P}/a.ts` });
      await key(tree, { key: "ArrowDown" });
      expect(slot()).toEqual({ sources: [{ kind: "file", path: `${P}/b.md` }] });
      await key(tree, { key: "ArrowDown" });
      expect(slot()).toEqual({ sources: [{ kind: "file", path: `${P}/c.ts` }] });
      expect(document.activeElement).toBe(tree);
    } finally {
      dock.done();
    }
  });

  it("without a preview (or with another tab in front) ↑/↓ only moves the cursor", async () => {
    await mount(<FolderTree />);
    const tree = document.getElementById("folder-tree")!;
    useAppStore.setState({ treeCursor: `${P}/a.ts` });
    await key(tree, { key: "ArrowDown" });
    expect(slot()).toBeNull();
    const dock = previewDock("primary", `${P}/a.ts`, false);
    try {
      await key(tree, { key: "ArrowDown" });
      expect(slot()).toBeNull();
      expect(useAppStore.getState().treeCursor).toBe(`${P}/c.ts`);
    } finally {
      dock.done();
    }
  });

  it("in dev mode ↑/↓ follow the dev layer's preview (where viewer tabs open then), not the integrated dock's", async () => {
    const integrated = previewDock("primary", `${P}/a.ts`);
    const devClose = vi.fn();
    const devPreview = {
      id: "viewer-d-1",
      params: { kind: "viewer", source: { kind: "file", path: `${P}/a.ts` }, preview: true },
      group: {} as { activePanel?: unknown },
      api: { close: devClose },
    };
    devPreview.group.activePanel = devPreview;
    const dev = { panels: [devPreview], getPanel: () => undefined } as unknown as DockviewApi;
    try {
      useAppStore.setState({ projectModes: { [P]: "dev" } });
      await mount(<FolderTree />);
      const tree = document.getElementById("folder-tree")!;
      useAppStore.setState({ treeCursor: `${P}/a.ts` });
      await key(tree, { key: "ArrowDown" }); // the dev layer has no preview yet
      expect(slot()).toBeNull();
      registerDevDock(dev);
      await key(tree, { key: "ArrowDown" });
      expect(slot()).toEqual({ sources: [{ kind: "file", path: `${P}/c.ts` }] });
      await key(tree, { key: "Escape" });
      expect(devClose).toHaveBeenCalledTimes(1);
      expect(integrated.close).not.toHaveBeenCalled();
    } finally {
      unregisterDevDock(dev);
      integrated.done();
    }
  });

  it("the row the on-screen preview shows is highlighted", async () => {
    await mount(<FolderTree />);
    await act(async () => useAppStore.getState().setPreviewPath(`${P}/b.md`, "primary"));
    expect(row("b.md").classList.contains("tree-row-peeked")).toBe(true);
    expect(row("a.ts").classList.contains("tree-row-peeked")).toBe(false);
  });
});

describe("tree keys around the viewer", () => {
  it("Enter and Ctrl+→ open the file and ask the tab to take focus", async () => {
    await mount(<FolderTree />);
    const tree = document.getElementById("folder-tree")!;
    useAppStore.setState({ treeCursor: `${P}/a.ts` });
    await key(tree, { key: "Enter" });
    expect(slot()).toEqual({ sources: [{ kind: "file", path: `${P}/a.ts` }], focus: true });
    useAppStore.setState({ viewerRequest: { primary: null, secondary: null } });
    await key(tree, { key: "ArrowRight", ctrlKey: true });
    expect(slot()).toEqual({ sources: [{ kind: "file", path: `${P}/a.ts` }], focus: true });
  });

  it("Esc closes this surface's preview tab", async () => {
    const dock = previewDock("primary", `${P}/a.ts`);
    try {
      await mount(<FolderTree />);
      await key(document.getElementById("folder-tree")!, { key: "Escape" });
      expect(dock.close).toHaveBeenCalledTimes(1);
    } finally {
      dock.done();
    }
  });

  it("a commit file in the preview tab is not the tree's: Esc leaves it and ↑/↓ do not replace it", async () => {
    const close = vi.fn();
    const preview = {
      id: "viewer-m-1",
      params: { kind: "viewer", source: { kind: "commit", root: "/r", commit: C, path: "x.ts" }, preview: true },
      group: {} as { activePanel?: unknown },
      api: { close },
    };
    preview.group.activePanel = preview;
    const api = { panels: [preview], getPanel: () => undefined } as unknown as DockviewApi;
    registerSurface("primary", api);
    try {
      await mount(<FolderTree />);
      const tree = document.getElementById("folder-tree")!;
      useAppStore.setState({ treeCursor: `${P}/a.ts` });
      await key(tree, { key: "Escape" });
      expect(close).not.toHaveBeenCalled();
      await key(tree, { key: "ArrowDown" });
      expect(useAppStore.getState().treeCursor).toBe(`${P}/b.md`);
      expect(slot()).toBeNull();
    } finally {
      unregisterSurface("primary", api);
    }
  });

  it("Ctrl+E opens the editor and closes a preview of the same file (not of another)", async () => {
    const dock = previewDock("primary", `${P}/a.ts`);
    try {
      await mount(<FolderTree />);
      const tree = document.getElementById("folder-tree")!;
      useAppStore.setState({ treeCursor: `${P}/c.ts` });
      await key(tree, { key: "e", ctrlKey: true });
      expect(useAppStore.getState().editorOpenRequest.primary).toEqual({ path: `${P}/c.ts` });
      expect(dock.close).not.toHaveBeenCalled();
      useAppStore.setState({ treeCursor: `${P}/a.ts` });
      await key(tree, { key: "e", ctrlKey: true });
      expect(dock.close).toHaveBeenCalledTimes(1);
    } finally {
      dock.done();
    }
  });
});

describe("③ search result · ⑤ OS drop (the requests App.tsx sends)", () => {
  it("a search hit asks for the file at its line; a name hit without one", () => {
    expect(fileViewerRequest("/p/a.ts", { line: 12 })).toEqual({
      sources: [{ kind: "file", path: "/p/a.ts", line: 12 }],
    });
    expect(fileViewerRequest("/p/a.ts", { line: undefined })).toEqual({
      sources: [{ kind: "file", path: "/p/a.ts" }],
    });
  });

  it("N dropped files → one pinned tab request with N sources, content kept out of the request", () => {
    const req = droppedViewerRequest([
      { name: "a.md", text: "# a" },
      { name: "b.png", imageUrl: "blob:b" },
    ]);
    expect(req.pin).toBe(true);
    expect(req.sources.map((s) => s.kind)).toEqual(["dropped", "dropped"]);
    expect(JSON.stringify(req)).not.toContain("# a");
    const first = req.sources[0];
    expect(first.kind === "dropped" && droppedFile(first.key)?.text).toBe("# a");
  });

  it("a drop inside the secondary surface's frame goes to that surface", () => {
    const frame = document.createElement("div");
    frame.className = "dual-secondary";
    const inner = document.createElement("span");
    frame.appendChild(inner);
    expect(surfaceOfDrop(inner)).toBe("secondary");
    expect(surfaceOfDrop(document.createElement("span"))).toBe("primary");
    expect(surfaceOfDrop(null)).toBe("primary");
  });
});

describe("④ archive", () => {
  it("지식 opens the index in this surface's preview tab", async () => {
    await mount(<ArchivePanel />, "secondary");
    const btn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "지식")!;
    await act(async () => btn.click());
    expect(slot("secondary")).toEqual({ sources: [{ kind: "file", path: "/k/INDEX.md" }] });
  });
});

describe("⑥ commit file (commit-files sidebar)", () => {
  const commitSource = (path: string) => ({ kind: "commit", root: "/r", commit: C, path });

  it("opens the top file in the preview of the history's surface; ↑/↓ browse it with focus on the list", async () => {
    const secondary = { panels: [], getPanel: () => undefined } as unknown as DockviewApi;
    registerSurface("secondary", secondary);
    useAppStore.setState({ gitHistory: { root: "/r", commit: C, surfaceId: "secondary", rootIsRepo: true } });
    try {
      await mount(<CommitFilesSidebar />);
      expect(slot("secondary")).toEqual({ sources: [commitSource("x.ts")] });
      const list = host.querySelector<HTMLElement>(".commit-files")!;
      expect(document.activeElement).toBe(list);
      await key(list, { key: "ArrowDown" });
      expect(slot("secondary")).toEqual({ sources: [commitSource("y.ts")] });
      expect(document.activeElement).toBe(list);
      expect(host.querySelector(".commit-file-row.sel")?.getAttribute("title")).toBe("y.ts");
      await key(list, { key: "ArrowRight", ctrlKey: true });
      expect(slot("secondary")).toEqual({ sources: [commitSource("y.ts")], focus: true });
    } finally {
      unregisterSurface("secondary", secondary);
    }
  });

  it("opening another commit closes the previous commit's preview — even when the new one has no files or its list fails; a pinned tab stays", async () => {
    const OLD = "0".repeat(40);
    for (const answer of [async () => [], async () => Promise.reject("git failed")]) {
      const closePreview = vi.fn();
      const closePinned = vi.fn();
      const old = (preview: boolean, close: () => void) => ({
        id: preview ? "v-prev" : "v-pin",
        params: { kind: "viewer", source: { kind: "commit", root: "/r", commit: OLD, path: "x.ts" }, ...(preview ? { preview: true } : {}) },
        api: { close },
      });
      const api = { panels: [old(false, closePinned), old(true, closePreview)], getPanel: () => undefined } as unknown as DockviewApi;
      registerSurface("primary", api);
      invoke.mockImplementation(async (cmd: string) => (cmd === "git_commit_files" ? answer() : null));
      try {
        useAppStore.setState({ gitHistory: { root: "/r", commit: C, surfaceId: "primary", rootIsRepo: true } });
        await mount(<CommitFilesSidebar />);
        expect(closePreview).toHaveBeenCalledTimes(1);
        expect(closePinned).not.toHaveBeenCalled();
        expect(slot()).toBeNull();
      } finally {
        unregisterSurface("primary", api);
        await act(async () => root.render(<div />));
      }
    }
  });

  it("the commit previews of the hidden layer's dock are cleaned up too — opening another commit and closing the history reach both layers", async () => {
    const OLD = "0".repeat(40);
    const dockWith = (commit: string) => {
      const close = vi.fn();
      const preview = {
        id: `v-${commit}`,
        params: { kind: "viewer", source: { kind: "commit", root: "/r", commit, path: "x.ts" }, preview: true },
        api: { close },
      };
      return { close, api: { panels: [preview], getPanel: () => undefined } as unknown as DockviewApi };
    };
    for (const mode of ["dev", "integrated"] as const) {
      // the old commit's preview in both layers' docks (opened before a mode switch)
      const integrated = dockWith(OLD);
      const dev = dockWith(OLD);
      registerSurface("primary", integrated.api);
      registerDevDock(dev.api);
      try {
        useAppStore.setState({
          projectModes: mode === "dev" ? { [P]: "dev" } : {},
          gitHistory: { root: "/r", commit: C, surfaceId: "primary", rootIsRepo: true },
        });
        invoke.mockImplementation(async (cmd: string) => (cmd === "git_commit_files" ? [] : null));
        await mount(<CommitFilesSidebar />);
        expect([integrated.close.mock.calls.length, dev.close.mock.calls.length]).toEqual([1, 1]);

        // closing the history closes this commit's preview in both docks
        const integratedNow = dockWith(C);
        const devNow = dockWith(C);
        registerSurface("primary", integratedNow.api);
        registerDevDock(devNow.api);
        await key(host.querySelector<HTMLElement>(".commit-files")!, { key: "Escape" });
        expect([integratedNow.close.mock.calls.length, devNow.close.mock.calls.length]).toEqual([1, 1]);
        unregisterSurface("primary", integratedNow.api);
        unregisterDevDock(devNow.api);
      } finally {
        unregisterSurface("primary", integrated.api);
        unregisterDevDock(dev.api);
        await act(async () => root.render(<div />));
      }
    }
  });

  it("Esc closes the history and the preview of its file", async () => {
    const close = vi.fn();
    const preview = {
      id: "v",
      params: { kind: "viewer", source: commitSource("x.ts"), preview: true },
      api: { close },
    };
    const api = { panels: [preview], getPanel: () => undefined } as unknown as DockviewApi;
    registerSurface("primary", api);
    try {
      useAppStore.setState({ gitHistory: { root: "/r", commit: C, surfaceId: "primary", rootIsRepo: true } });
      await mount(<CommitFilesSidebar />);
      await key(host.querySelector<HTMLElement>(".commit-files")!, { key: "Escape" });
      expect(useAppStore.getState().gitHistory).toBeNull();
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      unregisterSurface("primary", api);
    }
  });
});
