/**
 * Leaving a viewer tab with Esc, on a REAL dockview (dockview-react in jsdom).
 * Closing the preview tab makes dockview activate the neighbouring tab, and that
 * tab (terminal · Claude · editor) focuses itself as it becomes active — so the
 * focus the viewer hands back (tree / commit list) must be given after the close,
 * or the next ↑ / Enter lands in the shell. The overlay this tab replaced never
 * re-activated the dock under it, so this did not come up before (spec §2 "덮개
 * 제거 후 동작 보존" — Esc 의 포커스 복귀).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DockviewReact, type DockviewApi, type IDockviewPanelProps } from "dockview-react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));

import { ViewerPanel } from "./ViewerPanel";
import { FolderTree } from "./FolderTree";
import { CommitFilesSidebar } from "./CommitFilesSidebar";
import { SurfaceProvider } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import { registerSurface, unregisterSurface } from "../state/surfaceRegistry";
import { openViewer, type ViewerSource } from "../state/viewerPanels";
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

/** A terminal-like tab: like TerminalPanel / ClaudeTermPanel / EditorPanel it takes
 * focus when it mounts and again whenever it becomes the active tab. */
function GrabsFocus({ api }: IDockviewPanelProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const d = api.onDidActiveChange(() => {
      if (api.isActive) ref.current?.focus();
    });
    return () => d.dispose();
  }, [api]);
  return <textarea className="stub-term" ref={ref} />;
}

const P = "/p";
const ENTRIES: DirEntry[] = [
  { name: "a.md", path: `${P}/a.md`, is_dir: false, project_types: [] },
  { name: "b.md", path: `${P}/b.md`, is_dir: false, project_types: [] },
];

let host: HTMLDivElement;
let root: Root;
let api: DockviewApi;
let seq = 0;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "acp_read_file") return "# t\n\nbody\n";
    if (cmd === "read_dir") return ENTRIES;
    return null;
  });
  useAppStore.setState({
    projects: [{ path: P, name: "p", project_types: [], tree_state: { expanded: [] } }],
    activeProject: P,
    activeSurfaceId: "primary",
    projectModes: {},
    childrenCache: { [P]: ENTRIES },
    treeCursor: `${P}/a.md`,
    viewerRequest: { primary: null, secondary: null },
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

const frames = (n: number) =>
  act(async () => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
  });
const press = (el: Element, init: KeyboardEventInit) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
  });

/** The tree beside a dock holding a terminal-like tab, with the preview of `source` in front. */
async function mount(source: ViewerSource, extra?: React.ReactNode) {
  await act(async () =>
    root.render(
      <SurfaceProvider surfaceId="primary" project={P}>
        <FolderTree />
        {extra}
        <DockviewReact
          components={{ stub: GrabsFocus, viewer: ViewerPanel }}
          onReady={(e) => {
            api = e.api;
          }}
        />
      </SurfaceProvider>,
    ),
  );
  registerSurface("primary", api);
  await act(async () => {
    api.addPanel({ id: "term", component: "stub", params: { kind: "terminal" } });
  });
  await act(async () => {
    openViewer(api, { sources: [source] }, () => `viewer-m-${++seq}`);
  });
  await frames(2);
}

describe("Esc out of a preview tab — the neighbour tab coming to front does not keep the focus", () => {
  it("Esc in the viewer: the preview closes, the terminal tab comes to front, focus stays on the tree", async () => {
    await mount({ kind: "file", path: `${P}/a.md` });
    try {
      const viewer = host.querySelector<HTMLElement>(".peek-viewer")!;
      viewer.focus();
      await press(viewer, { key: "Escape" });
      await frames(4);
      expect(api.panels.map((p) => p.id)).toEqual(["term"]);
      expect(host.querySelector(".stub-term")).not.toBeNull();
      expect(document.activeElement?.id).toBe("folder-tree");
    } finally {
      unregisterSurface("primary", api);
    }
  });

  it("Esc in the tree: the preview closes and the tree keeps the focus", async () => {
    await mount({ kind: "file", path: `${P}/a.md` });
    try {
      const tree = document.getElementById("folder-tree")!;
      tree.focus();
      await press(tree, { key: "Escape" });
      await frames(4);
      expect(api.panels.map((p) => p.id)).toEqual(["term"]);
      expect(document.activeElement).toBe(tree);
    } finally {
      unregisterSurface("primary", api);
    }
  });

  it("Esc in a commit file preview: focus goes back to the commit list", async () => {
    invoke.mockImplementation(async () => new Promise(() => {})); // the diff stays loading
    await mount(
      { kind: "commit", root: "/r", commit: "c".repeat(40), path: "x.ts" },
      <div className="commit-files" tabIndex={0} />,
    );
    try {
      const view = host.querySelector<HTMLElement>(".commit-file-view")!;
      view.focus();
      await press(view, { key: "Escape" });
      await frames(4);
      expect(api.panels.map((p) => p.id)).toEqual(["term"]);
      expect(document.activeElement?.className).toBe("commit-files");
    } finally {
      unregisterSurface("primary", api);
    }
  });
});

describe("opening another commit closes the old commit's preview — the tab that comes to front does not keep the focus", () => {
  it("a commit with no files (or a failed list): the old preview closes, the terminal comes to front, focus is on the commit list", async () => {
    const OLD = "0".repeat(40);
    for (const answer of [async () => [], async () => Promise.reject("git failed")]) {
      invoke.mockImplementation(async (cmd: string) => (cmd === "git_commit_files" ? answer() : new Promise(() => {})));
      useAppStore.setState({ gitHistory: { root: "/r", commit: OLD, surfaceId: "primary", rootIsRepo: true } });
      await mount({ kind: "commit", root: "/r", commit: OLD, path: "x.ts" }, <CommitFilesSidebar />);
      try {
        // the user picks another commit in the Git panel (focus is in the Git side)
        const gitPanel = document.createElement("div");
        gitPanel.tabIndex = 0;
        document.body.appendChild(gitPanel);
        gitPanel.focus();
        await act(async () =>
          useAppStore.getState().openGitHistory("/r", "1".repeat(40), "primary", true),
        );
        await frames(4);
        expect(api.panels.map((p) => p.id)).toEqual(["term"]);
        // the sidebar takes the focus for the new commit (so ↑/↓ work at once) — after the close
        expect(document.activeElement?.className).toBe("commit-files");
        gitPanel.remove();
      } finally {
        unregisterSurface("primary", api);
        await act(async () => root.render(<div />));
      }
    }
  });
});
