/**
 * Who opens a viewer request — mounted for real: the integrated layer (MainArea)
 * and the dev layer (DevView) over REAL dockviews, both mounted as the app keeps
 * them (the back layer stays mounted). A request for the primary surface is opened
 * by exactly one of them — the front one — and the dev layer opens it in its own
 * dock instead of switching the project to integrated (사용자 결정 2026-12-17). The
 * secondary surface's MainArea takes its own slot whatever the primary's mode.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DockviewApi, IDockviewPanelProps } from "dockview-react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: "main",
    listen: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    onFocusChanged: vi.fn(async () => () => {}),
    isFocused: vi.fn(async () => false),
  }),
  getAllWindows: vi.fn(async () => []),
  cursorPosition: vi.fn(async () => ({ x: 0, y: 0 })),
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ WebviewWindow: class {} }));
// The dev session tab: like the real one it takes focus when it becomes active.
vi.mock("./ClaudeTermPanel", () => ({
  ClaudeTermPanel: function ClaudeTermPanel({ api }: IDockviewPanelProps) {
    const ref = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
      ref.current?.focus();
      const d = api.onDidActiveChange(() => {
        if (api.isActive) ref.current?.focus();
      });
      return () => d.dispose();
    }, [api]);
    return <textarea className="stub-claude" ref={ref} />;
  },
}));

import { MainArea } from "./MainArea";
import { DevView } from "./DevView";
import { FolderTree } from "./FolderTree";
import { SurfaceProvider } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import { surfaceDock, viewerDock } from "../state/surfaceRegistry";
import { fileViewerRequest, type ViewerParams } from "../state/viewerPanels";
import type { DirEntry } from "../types";

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const emptyRects = Object.assign([] as unknown as DOMRectList, { item: () => null });
  Range.prototype.getClientRects = () => emptyRects;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  const g = globalThis as unknown as { CSS?: { escape?: (s: string) => string } };
  g.CSS ??= {};
  g.CSS.escape ??= (s: string) => s;
  Element.prototype.scrollIntoView ??= function () {};
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const P = "/p";
const Q = "/q";
const ENTRIES: DirEntry[] = ["a.md", "b.md", "c.md"].map((name) => ({
  name,
  path: `${P}/${name}`,
  is_dir: false,
  project_types: [],
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "acp_read_file") return "# t\n\nbody\n";
    if (cmd === "read_dir") return ENTRIES;
    return null;
  });
  useAppStore.setState({
    projects: [
      { path: P, name: "p", project_types: [], tree_state: { expanded: [] } },
      { path: Q, name: "q", project_types: [], tree_state: { expanded: [] } },
    ],
    activeProject: P,
    activeSurfaceId: "primary",
    projectModes: {},
    childrenCache: { [P]: ENTRIES },
    treeCursor: null,
    viewerRequest: { primary: null, secondary: null },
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

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  });

/** The app's main column: the integrated layer (primary + secondary surfaces), the
 * dev layer (mounted while the project is or was in dev mode) and the tree. */
async function mountLayers(opts: { secondary?: boolean } = {}) {
  await act(async () =>
    root.render(
      <>
        <SurfaceProvider surfaceId="primary" project={P}>
          <FolderTree />
          <MainArea />
        </SurfaceProvider>
        {opts.secondary && (
          <SurfaceProvider surfaceId="secondary" project={Q}>
            <MainArea secondary />
          </SurfaceProvider>
        )}
        <DevView project={P} />
      </>,
    ),
  );
  await settle();
}

const viewerTabs = (api: DockviewApi | null) =>
  (api?.panels ?? []).filter((p) => (p.params as { kind?: string })?.kind === "viewer");
const sourceOf = (p: { params?: unknown }) => (p.params as ViewerParams).source;
const devDock = () => {
  useAppStore.setState({ projectModes: { [P]: "dev" } });
  const d = viewerDock("primary");
  useAppStore.setState({ projectModes: {} });
  return d;
};
const ask = (path: string, surfaceId: "primary" | "secondary" = "primary", focus = false) =>
  act(async () => {
    useAppStore.getState().requestViewer(fileViewerRequest(path, { focus }), surfaceId);
  });

describe("a primary viewer request is opened by the front layer only", () => {
  it("integrated mode: the integrated dock opens it, the dev dock does not", async () => {
    await mountLayers();
    await ask(`${P}/a.md`);
    await settle();
    expect(viewerTabs(surfaceDock("primary")).map(sourceOf)).toEqual([{ kind: "file", path: `${P}/a.md` }]);
    expect(viewerTabs(devDock())).toHaveLength(0);
    expect(useAppStore.getState().viewerRequest.primary).toBeNull();
  });

  it("dev mode: the dev dock opens it, the integrated dock does not, and the project stays in dev mode", async () => {
    useAppStore.setState({ projectModes: { [P]: "dev" } });
    await mountLayers();
    await ask(`${P}/a.md`);
    await settle();
    const dev = viewerDock("primary");
    expect(dev).not.toBe(surfaceDock("primary"));
    expect(viewerTabs(dev).map(sourceOf)).toEqual([{ kind: "file", path: `${P}/a.md` }]);
    expect(viewerTabs(surfaceDock("primary"))).toHaveLength(0);
    expect(useAppStore.getState().viewerRequest.primary).toBeNull();
    expect(useAppStore.getState().projectModes[P]).toBe("dev");
    // the preview is reused in the dev dock too, beside the dev session
    await ask(`${P}/b.md`);
    await settle();
    expect(viewerTabs(dev).map(sourceOf)).toEqual([{ kind: "file", path: `${P}/b.md` }]);
    expect(dev!.panels.map((p) => p.id)).toContain("dev-claude");
  });

  it("switching back to integrated leaves the dev dock's viewer tab where it is and opens new ones in the integrated dock", async () => {
    useAppStore.setState({ projectModes: { [P]: "dev" } });
    await mountLayers();
    await ask(`${P}/a.md`);
    await settle();
    const dev = viewerDock("primary");
    await act(async () => useAppStore.getState().setProjectMode(P, "integrated"));
    await ask(`${P}/b.md`);
    await settle();
    expect(viewerTabs(dev).map(sourceOf)).toEqual([{ kind: "file", path: `${P}/a.md` }]);
    expect(viewerTabs(surfaceDock("primary")).map(sourceOf)).toEqual([{ kind: "file", path: `${P}/b.md` }]);
  });

  it("the secondary surface opens its own request even while the primary project is in dev mode", async () => {
    useAppStore.setState({ projectModes: { [P]: "dev" } });
    await mountLayers({ secondary: true });
    await ask(`${Q}/x.md`, "secondary");
    await settle();
    expect(viewerTabs(surfaceDock("secondary")).map(sourceOf)).toEqual([{ kind: "file", path: `${Q}/x.md` }]);
    expect(viewerTabs(viewerDock("primary"))).toHaveLength(0);
    expect(useAppStore.getState().viewerRequest.secondary).toBeNull();
  });
});

describe("dev mode keeps the overlay's keys, in the dev dock", () => {
  const tree = () => document.getElementById("folder-tree")!;
  const press = (el: Element, init: KeyboardEventInit) =>
    act(async () => {
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    });

  it("tree click → preview (focus stays on the tree) · ↑↓ follow it · Esc closes it and the tree keeps the focus", async () => {
    useAppStore.setState({ projectModes: { [P]: "dev" } });
    await mountLayers();
    const dev = viewerDock("primary")!;
    const row = host.querySelector<HTMLElement>(`[data-tree-path="${P}/a.md"]`)!;
    await act(async () => row.click());
    await settle();
    expect(viewerTabs(dev).map(sourceOf)).toEqual([{ kind: "file", path: `${P}/a.md` }]);
    expect(document.activeElement).toBe(tree());
    await press(tree(), { key: "ArrowDown" });
    await settle();
    expect(viewerTabs(dev).map(sourceOf)).toEqual([{ kind: "file", path: `${P}/b.md` }]);
    expect(document.activeElement).toBe(tree());
    await press(tree(), { key: "Escape" });
    await settle();
    expect(viewerTabs(dev)).toHaveLength(0);
    expect(document.activeElement).toBe(tree());
  });

  it("Enter hands focus to the viewer; Esc in it closes the preview and goes back to the tree", async () => {
    useAppStore.setState({ projectModes: { [P]: "dev" }, treeCursor: `${P}/a.md` });
    await mountLayers();
    tree().focus();
    await press(tree(), { key: "Enter" });
    await settle();
    await settle();
    const viewer = host.querySelector<HTMLElement>(".dev-session-dock .peek-viewer")!;
    expect(document.activeElement).toBe(viewer);
    await press(viewer, { key: "Escape" });
    await settle();
    expect(viewerTabs(viewerDock("primary"))).toHaveLength(0);
    expect(document.activeElement).toBe(tree());
  });

  it("Ctrl+E in the dev dock's viewer opens the dev layer's edit tab and closes the viewer tab", async () => {
    useAppStore.setState({ projectModes: { [P]: "dev" } });
    await mountLayers();
    await ask(`${P}/a.md`);
    await settle();
    const viewer = host.querySelector<HTMLElement>(".dev-session-dock .peek-viewer")!;
    await press(viewer, { key: "e", ctrlKey: true });
    await settle();
    expect(viewerTabs(viewerDock("primary"))).toHaveLength(0);
    expect([...host.querySelectorAll(".dev-tab-name")].map((e) => e.textContent)).toEqual(["a.md"]);
    expect(useAppStore.getState().editorOpenRequest.primary).toBeNull();
    expect(useAppStore.getState().projectModes[P]).toBe("dev");
  });
});

describe("the preview tab's title is italic in both layers' docks", () => {
  // The rule in App.css that sets the preview tab's italic title, read as written
  // (from disk: the test runner turns imported CSS into an empty string).
  let selector = "";
  beforeAll(async () => {
    const fsModule = "node:fs"; // the app has no Node types — read through an untyped import
    const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
      readFileSync: (p: string, enc: "utf8") => string;
    };
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // the repo (vitest's root)
    const css = readFileSync(`${cwd}/src/App.css`, "utf8");
    const rule = /([^{}]*\[data-viewer-preview\][^{}]*)\{[^}]*font-style:\s*italic/.exec(css);
    selector = rule![1].replace(/\/\*[\s\S]*?\*\//g, "").trim();
  });
  const previewTitle = (dockClass: string) =>
    host.querySelector(`.${dockClass} .dv-default-tab[data-viewer-preview] .dv-default-tab-content`);

  it("integrated dock", async () => {
    await mountLayers();
    await ask(`${P}/a.md`);
    await settle();
    // MainArea's dock sits inside .main-area
    const el = host.querySelector(".main-area .dv-default-tab[data-viewer-preview] .dv-default-tab-content");
    expect(el).not.toBeNull();
    expect(el!.matches(selector)).toBe(true);
  });

  it("dev dock", async () => {
    useAppStore.setState({ projectModes: { [P]: "dev" } });
    await mountLayers();
    await ask(`${P}/a.md`);
    await settle();
    const el = previewTitle("dev-session-dock");
    expect(el).not.toBeNull();
    expect(el!.matches(selector)).toBe(true);
  });
});
