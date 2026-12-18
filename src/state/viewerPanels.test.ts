/**
 * Viewer tabs (T06): the preview tab is one per dock and is reused while
 * browsing, a pinned tab is never reused by a preview, the same address opens
 * the same tab, and a viewer tab meets the rules every dock panel kind shares
 * (restore keeps only pinned tabs, a transfer moves it as itself).
 */
import { describe, expect, it, vi } from "vitest";
import type { IDockviewPanel } from "dockview-react";
import {
  closePreview,
  droppedPresent,
  findPreview,
  forgetDropped,
  keepDropped,
  openViewer,
  pinViewer,
  previewFollowing,
  viewerAddress,
  type ViewerDock,
  type ViewerParams,
  type ViewerSource,
} from "./viewerPanels";
import { closeEphemeralPanels, closeIfEphemeralPanel } from "./ephemeralPanels";
import { panelSpecOf } from "./windowTransfer";

interface FakePanel {
  id: string;
  title: string;
  params: ViewerParams | Record<string, unknown>;
  group: FakeGroup;
  api: {
    setActive: () => void;
    close: () => void;
    setTitle: (t: string) => void;
    updateParameters: (p: Record<string, unknown>) => void;
  };
}
interface FakeGroup {
  id: string;
  activePanel?: FakePanel;
}

/** A dock that behaves like dockview where it matters here: params merge (an
 * undefined value deletes the key), a new tab lands in the active group (or in
 * the reference panel's group) and becomes its active tab. */
function fakeDock() {
  const panels: FakePanel[] = [];
  const groups: FakeGroup[] = [{ id: "g1" }];
  let activeGroup = groups[0];
  const add = vi.fn(
    (o: {
      id: string;
      title: string;
      params: ViewerParams;
      position?: { referencePanel: string; direction: "within" };
    }) => {
      const ref = o.position ? panels.find((p) => p.id === o.position!.referencePanel) : undefined;
      const group = ref ? ref.group : activeGroup;
      const panel: FakePanel = {
        id: o.id,
        title: o.title,
        params: { ...o.params },
        group,
        api: {
          setActive: () => {
            panel.group.activePanel = panel;
            activeGroup = panel.group;
          },
          close: () => {
            panels.splice(panels.indexOf(panel), 1);
            if (panel.group.activePanel === panel) panel.group.activePanel = undefined;
          },
          setTitle: (t) => {
            panel.title = t;
          },
          updateParameters: (p) => {
            const next: Record<string, unknown> = { ...panel.params, ...p };
            for (const k of Object.keys(p)) if (p[k] === undefined) delete next[k];
            panel.params = next;
          },
        },
      };
      panels.push(panel);
      group.activePanel = panel;
      return panel;
    },
  );
  const dock = {
    get panels() {
      return panels;
    },
    addPanel: add,
  };
  return {
    dock: dock as unknown as ViewerDock,
    panels,
    add,
    /** A non-viewer tab (a terminal) made active in group g1. */
    addTerminal() {
      const t = { id: "term", title: "t", params: { kind: "terminal" }, group: groups[0] } as unknown as FakePanel;
      panels.push(t);
      groups[0].activePanel = t;
    },
    newGroup() {
      const g = { id: `g${groups.length + 1}` };
      groups.push(g);
      activeGroup = g;
      return g;
    },
  };
}

let n = 0;
const newId = () => `viewer-m-${++n}`;
const file = (path: string, line?: number): ViewerSource => ({ kind: "file", path, ...(line ? { line } : {}) });
const open = (dock: ViewerDock, ...sources: ViewerSource[]) => openViewer(dock, { sources }, newId);
const params = (p: FakePanel) => p.params as ViewerParams;

describe("the preview tab is reused while browsing", () => {
  it("opening file after file leaves one tab, showing the last file, titled by it", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    open(f.dock, file("/p/b.ts"));
    open(f.dock, file("/p/c.md"));
    expect(f.add).toHaveBeenCalledTimes(1);
    expect(f.panels).toHaveLength(1);
    expect(params(f.panels[0])).toEqual({ kind: "viewer", source: file("/p/c.md"), preview: true });
    expect(f.panels[0].title).toBe("c.md");
  });

  it("a pinned tab is never reused: the next preview opens a new preview tab beside it", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    pinViewer(f.panels[0].api);
    open(f.dock, file("/p/b.ts"));
    expect(f.panels).toHaveLength(2);
    expect(params(f.panels[0])).toEqual({ kind: "viewer", source: file("/p/a.ts") });
    expect(params(f.panels[1])).toMatchObject({ source: file("/p/b.ts"), preview: true });
  });

  it("choosing a file already open in a pinned tab activates that tab — no duplicate", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    pinViewer(f.panels[0].api);
    open(f.dock, file("/p/b.ts")); // preview now on b, active
    open(f.dock, file("/p/a.ts"));
    expect(f.panels).toHaveLength(2);
    expect(f.panels[0].group.activePanel).toBe(f.panels[0]);
    // The preview still shows b (it was not dragged onto a).
    expect(params(f.panels[1]).source).toEqual(file("/p/b.ts"));
  });

  it("a search hit on a pinned file moves that tab to the hit's line", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    pinViewer(f.panels[0].api);
    open(f.dock, file("/p/a.ts", 42));
    expect(f.panels).toHaveLength(1);
    expect(params(f.panels[0]).source).toEqual(file("/p/a.ts", 42));
  });

  it("the preview tab stays where it is: after the user moved it to another group, the next file opens there", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    const g2 = f.newGroup(); // the user split the dock; focus is now elsewhere
    f.panels[0].group = g2;
    open(f.dock, file("/p/b.ts"));
    expect(f.panels).toHaveLength(1);
    expect(f.panels[0].group).toBe(g2);
  });

  it("with no preview tab the first one opens as a tab of the active group (no split)", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    expect(f.add.mock.calls[0][0]).not.toHaveProperty("position");
  });
});

describe("the same address is the same tab", () => {
  const commit = (c: string, path: string): ViewerSource => ({ kind: "commit", root: "/r", commit: c, path });

  it("a commit file's address is root + commit + path; a line is not part of a file's address", () => {
    expect(viewerAddress(commit("abc", "a.ts"))).toBe("commit:/r:abc:a.ts");
    expect(viewerAddress(file("/p/a.ts", 3))).toBe(viewerAddress(file("/p/a.ts")));
    expect(viewerAddress(commit("abc", "a.ts"))).not.toBe(viewerAddress(commit("abd", "a.ts")));
  });

  it("commit files browse in the preview tab; a pinned commit file is activated, not reopened", () => {
    const f = fakeDock();
    open(f.dock, commit("abc", "a.ts"));
    open(f.dock, commit("abc", "b.ts"));
    expect(f.panels).toHaveLength(1);
    expect(f.panels[0].title).toBe("b.ts @abc");
    pinViewer(f.panels[0].api);
    open(f.dock, commit("abc", "a.ts"));
    open(f.dock, commit("abc", "b.ts"));
    expect(f.panels).toHaveLength(2);
    expect(f.panels[0].group.activePanel).toBe(f.panels[0]);
  });
});

describe("dropped files open as pinned tabs, one per file", () => {
  it("N dropped files → N pinned tabs; their content stays out of the params", () => {
    const f = fakeDock();
    const sources = [keepDropped({ name: "x.md", text: "# x" }), keepDropped({ name: "y.txt", text: "y" })];
    openViewer(f.dock, { sources, pin: true }, newId);
    expect(f.panels).toHaveLength(2);
    for (const p of f.panels) {
      expect(params(p).preview).toBeUndefined();
      expect(JSON.stringify(p.params)).not.toContain("# x");
    }
    expect(f.panels.map((p) => p.title)).toEqual(["x.md", "y.txt"]);
  });

  it("a closed drop tab lets go of its content (and its image URL)", () => {
    // jsdom has no object URLs — stand one in for the call this checks.
    const revoke = vi.fn();
    const saved = URL.revokeObjectURL;
    URL.revokeObjectURL = revoke;
    const src = keepDropped({ name: "i.png", imageUrl: "blob:abc" });
    const p = { kind: "viewer", source: src };
    expect(droppedPresent(p)).toBe(true);
    forgetDropped(p);
    expect(droppedPresent(p)).toBe(false);
    expect(revoke).toHaveBeenCalledWith("blob:abc");
    URL.revokeObjectURL = saved;
  });
});

describe("tree ↑/↓ follows the preview only while a viewer is on screen in its group", () => {
  it("no preview → no follow; preview in front → follow; another tab in front → no follow", () => {
    const f = fakeDock();
    expect(previewFollowing(f.dock)).toBe(false);
    open(f.dock, file("/p/a.ts"));
    expect(previewFollowing(f.dock)).toBe(true);
    f.addTerminal();
    expect(previewFollowing(f.dock)).toBe(false);
    expect(previewFollowing(null)).toBe(false);
  });

  it("passing a pinned file (now in front of the preview) keeps following", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    pinViewer(f.panels[0].api);
    open(f.dock, file("/p/b.ts"));
    open(f.dock, file("/p/a.ts")); // ↑ onto the pinned file — it comes to the front
    expect(previewFollowing(f.dock)).toBe(true);
  });

  it("closePreview with a match closes only when the preview shows that", () => {
    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    closePreview(f.dock, (s) => s.kind === "file" && s.path === "/p/b.ts");
    expect(findPreview(f.dock)).toBeDefined();
    closePreview(f.dock, (s) => s.kind === "file" && s.path === "/p/a.ts");
    expect(findPreview(f.dock)).toBeUndefined();
  });
});

describe("a viewer tab meets the rules every dock panel kind shares", () => {
  const panel = (p: Record<string, unknown>) => ({ params: p, api: { close: vi.fn() } });

  it("restore closes preview tabs and keeps pinned ones", () => {
    const preview = panel({ kind: "viewer", source: file("/p/a.ts"), preview: true });
    const pinned = panel({ kind: "viewer", source: file("/p/b.ts") });
    expect(closeEphemeralPanels({ panels: [preview, pinned] }, () => {})).toBe(1);
    expect(preview.api.close).toHaveBeenCalled();
    expect(pinned.api.close).not.toHaveBeenCalled();
  });

  it("restore keeps a drop tab whose content is still in memory (project round trip), closes one that is gone (restart)", () => {
    const live = panel({ kind: "viewer", source: keepDropped({ name: "a", text: "a" }) });
    const gone = panel({ kind: "viewer", source: { kind: "dropped", key: "nope", name: "b" } });
    closeEphemeralPanels({ panels: [live, gone] }, () => {});
    expect(live.api.close).not.toHaveBeenCalled();
    expect(gone.api.close).toHaveBeenCalled();
  });

  it("a transfer moves a pinned tab as itself and pins a preview tab first; a drop tab stays put", () => {
    const pinned = panel({ kind: "viewer", source: file("/p/b.ts") });
    expect(closeIfEphemeralPanel(pinned)).toBe(false);

    const f = fakeDock();
    open(f.dock, file("/p/a.ts"));
    const preview = f.panels[0];
    expect(closeIfEphemeralPanel(preview)).toBe(false);
    expect(params(preview).preview).toBeUndefined();
    const spec = panelSpecOf(preview as unknown as IDockviewPanel).spec;
    expect(spec.component).toBe("viewer");
    expect(spec.params).toEqual({ kind: "viewer", source: file("/p/a.ts") });

    const drop = panel({ kind: "viewer", source: keepDropped({ name: "d", text: "d" }) });
    expect(closeIfEphemeralPanel(drop)).toBe(true);
    expect(drop.api.close).not.toHaveBeenCalled();
  });
});
