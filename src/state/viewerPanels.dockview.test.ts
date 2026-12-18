/**
 * Viewer tabs against a REAL dockview (dockview-core 6.6.1, headless in jsdom) —
 * the unit tests in `viewerPanels.test.ts` drive `openViewer` through a
 * hand-written fake dock whose `updateParameters` / `addPanel` / `setActive` decide
 * the answers. Here the same rules are checked where dockview itself merges the
 * params, places the new tab, activates it and serializes the layout, so a fake
 * that drifted from dockview cannot make them pass (T06 — spec §2 표면별 소유 ·
 * 가로지르는 계약, §9 T06 검증).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createDockview, type DockviewApi, type IDockviewPanel } from "dockview-core";
import {
  forgetDropped,
  droppedFile,
  droppedViewerRequest,
  fileViewerRequest,
  droppedPresent,
  focusViewer,
  keepDropped,
  openViewer,
  pinViewer,
  previewFollowing,
  viewerAddress,
  type ViewerDock,
  type ViewerParams,
  type ViewerRequest,
  type ViewerSource,
} from "./viewerPanels";
import { closeEphemeralPanels, closeIfEphemeralPanel } from "./ephemeralPanels";
import { panelSpecOf } from "./windowTransfer";
import { useAppStore } from "./store";
import { addSurface, emptyTree } from "./surfaceTree";

beforeAll(() => {
  // jsdom has no ResizeObserver; dockview only uses it to follow its host's size.
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

/** A real dockview; every component renders an empty element. */
function realDock(): DockviewApi {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return createDockview(el, {
    createComponent: () => ({ element: document.createElement("div"), init() {} }),
  });
}

let seq = 0;
const newId = () => `viewer-t-${++seq}`;
const asDock = (api: DockviewApi) => api as unknown as ViewerDock;
const open = (api: DockviewApi, req: ViewerRequest) => openViewer(asDock(api), req, newId);
const file = (path: string, line?: number): ViewerSource => ({ kind: "file", path, ...(line ? { line } : {}) });
const commit = (root: string, hash: string, path: string): ViewerSource => ({ kind: "commit", root, commit: hash, path });
const params = (p: IDockviewPanel) => p.params as unknown as ViewerParams;
const viewers = (api: DockviewApi) => api.panels.filter((p) => (p.params as { kind?: string })?.kind === "viewer");
const previews = (api: DockviewApi) => viewers(api).filter((p) => params(p).preview === true);

describe("the preview tab, on a real dock", () => {
  it("browsing file after file keeps one preview tab, showing (and titled by) the last file", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts")] });
    open(api, { sources: [file("/p/b.ts")] });
    open(api, { sources: [file("/p/c.md")] });
    expect(api.panels).toHaveLength(1);
    expect(params(api.panels[0])).toEqual({ kind: "viewer", source: file("/p/c.md"), preview: true });
    expect(api.panels[0].title).toBe("c.md");
    expect(api.activePanel?.id).toBe(api.panels[0].id);
  });

  it("two surfaces (two docks) each keep their own preview tab", () => {
    const primary = realDock();
    const secondary = realDock();
    open(primary, { sources: [file("/p/a.ts")] });
    open(secondary, { sources: [file("/q/x.ts")] });
    open(primary, { sources: [file("/p/b.ts")] });
    expect(previews(primary).map((p) => params(p).source)).toEqual([file("/p/b.ts")]);
    expect(previews(secondary).map((p) => params(p).source)).toEqual([file("/q/x.ts")]);
  });

  it("double-click pin really drops the preview flag (dockview deletes an undefined key) and the next file gets a new preview tab", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts")] });
    pinViewer(api.panels[0].api);
    expect(api.panels[0].params).toEqual({ kind: "viewer", source: file("/p/a.ts") });
    expect("preview" in (api.panels[0].params ?? {})).toBe(false);
    open(api, { sources: [file("/p/b.ts")] });
    expect(viewers(api)).toHaveLength(2);
    expect(previews(api).map((p) => params(p).source)).toEqual([file("/p/b.ts")]);
    // the new preview is a tab beside the pinned one (same group, no split)
    expect(api.groups).toHaveLength(1);
  });

  it("choosing a file already pinned activates that tab and does not drag the preview onto it", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts")] });
    const pinned = api.panels[0];
    pinViewer(pinned.api);
    open(api, { sources: [file("/p/b.ts")] });
    const id = open(api, { sources: [file("/p/a.ts")] });
    expect(id).toBe(pinned.id);
    expect(api.activePanel?.id).toBe(pinned.id);
    expect(viewers(api)).toHaveLength(2);
    expect(previews(api).map((p) => params(p).source)).toEqual([file("/p/b.ts")]);
  });

  it("a search hit on a pinned file moves that tab to the hit's line; on the preview, to its line", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts")] });
    pinViewer(api.panels[0].api);
    open(api, { sources: [file("/p/a.ts", 42)] });
    expect(viewers(api)).toHaveLength(1);
    expect(params(api.panels[0]).source).toEqual(file("/p/a.ts", 42));

    open(api, { sources: [file("/p/b.ts", 3)] });
    open(api, { sources: [file("/p/b.ts", 9)] });
    expect(previews(api).map((p) => params(p).source)).toEqual([file("/p/b.ts", 9)]);
  });

  it("after the user closes the preview tab, the next file opens a fresh preview tab", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts")] });
    api.panels[0].api.close();
    expect(api.panels).toHaveLength(0);
    open(api, { sources: [file("/p/b.ts")] });
    expect(previews(api).map((p) => params(p).source)).toEqual([file("/p/b.ts")]);
  });

  it("after the user drags the preview into another split, the next preview (and a pinned open) lands there", () => {
    const api = realDock();
    api.addPanel({ id: "term", component: "terminal", params: { kind: "terminal" } });
    open(api, { sources: [file("/p/a.ts")] });
    const preview = previews(api)[0];
    const home = preview.group;
    preview.api.moveTo({ group: home, position: "right" }); // the user's drag into a split
    expect(api.groups).toHaveLength(2);
    const split = preview.group;
    expect(split).not.toBe(home);
    api.getPanel("term")!.api.setActive(); // the user goes back to the terminal
    expect(api.activeGroup).toBe(home);

    open(api, { sources: [file("/p/b.ts")] });
    expect(previews(api)).toHaveLength(1);
    expect(previews(api)[0].group).toBe(split);

    api.getPanel("term")!.api.setActive(); // focus is back in the first group
    open(api, { sources: [keepDropped({ name: "d.txt", text: "d" })], pin: true });
    const drop = viewers(api).find((p) => params(p).source.kind === "dropped")!;
    expect(drop.group).toBe(split);
    expect(api.getPanel("term")!.group).toBe(home);
  });

  it("activating a tab does not move DOM focus (browsing keeps focus in the tree)", () => {
    const api = realDock();
    const tree = document.createElement("div");
    tree.tabIndex = 0;
    document.body.appendChild(tree);
    tree.focus();
    open(api, { sources: [file("/p/a.ts")] });
    pinViewer(api.panels[0].api);
    open(api, { sources: [file("/p/b.ts")] });
    open(api, { sources: [file("/p/a.ts")] }); // setActive on the pinned tab
    open(api, { sources: [file("/p/c.ts")] }); // setActive on the preview
    expect(document.activeElement).toBe(tree);
    tree.remove();
  });

  it("↑/↓ follow: the preview in front follows; a terminal in front of it stops it", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts")] });
    expect(previewFollowing(asDock(api))).toBe(true);
    api.addPanel({ id: "term", component: "terminal", params: { kind: "terminal" } });
    expect(previewFollowing(asDock(api))).toBe(false);
  });
});

describe("commit file tabs — the address", () => {
  const H1 = "1".repeat(40);
  const H2 = "2".repeat(40);

  it("the same commit + file is the same tab; another commit's same file is another tab", () => {
    const api = realDock();
    open(api, { sources: [commit("/r", H1, "a.ts")] });
    pinViewer(api.panels[0].api);
    open(api, { sources: [commit("/r", H1, "a.ts")] });
    expect(viewers(api)).toHaveLength(1);
    open(api, { sources: [commit("/r", H2, "a.ts")] });
    expect(viewers(api)).toHaveLength(2);
    expect(api.panels.map((p) => p.title)).toEqual(["a.ts @1111111", "a.ts @2222222"]);
  });

  it("a working-tree file and a commit file never share an address (even with ':' in the paths)", () => {
    const pairs: [ViewerSource, ViewerSource][] = [
      [file("/r/a.ts"), commit("/r", H1, "a.ts")],
      [file(`commit:/r:${H1}:a.ts`), commit("/r", H1, "a.ts")],
      [file("/r:x/a.ts"), commit("/r:x", H1, "a.ts")],
      [file("drop:1"), { kind: "dropped", key: "1", name: "x" }],
    ];
    for (const [a, b] of pairs) expect(viewerAddress(a)).not.toBe(viewerAddress(b));
    // a pinned working-tree file is not activated for a commit file of the same path
    const api = realDock();
    open(api, { sources: [file("/r/a.ts")] });
    pinViewer(api.panels[0].api);
    open(api, { sources: [commit("/r", H1, "a.ts")] });
    expect(viewers(api)).toHaveLength(2);
  });

  it("commit files with ':' in the root or the path keep distinct addresses", () => {
    expect(viewerAddress(commit("/r:a", H1, "b.ts"))).not.toBe(viewerAddress(commit("/r", H1, "a:b.ts")));
    expect(viewerAddress(commit("/r", H1, "x:y.ts"))).not.toBe(viewerAddress(commit("/r", H1, "x_y.ts")));
  });
});

describe("restore / transfer of viewer tabs through a real layout", () => {
  /** Serialize a dock and restore it into a fresh one, as a project switch does. */
  function roundTrip(api: DockviewApi): DockviewApi {
    const json = JSON.parse(JSON.stringify(api.toJSON()));
    const next = realDock();
    next.fromJSON(json);
    closeEphemeralPanels(next);
    return next;
  }

  it("the preview tab is not restored, a pinned tab is (with its line)", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts", 7)] });
    pinViewer(api.panels[0].api);
    open(api, { sources: [file("/p/b.ts")] });
    const back = roundTrip(api);
    expect(viewers(back).map((p) => params(p))).toEqual([{ kind: "viewer", source: file("/p/a.ts", 7) }]);
  });

  it("a drop tab is restored while its content is in memory, closed once it is gone; its body is never in the layout", () => {
    const api = realDock();
    open(api, {
      sources: [keepDropped({ name: "keep.md", text: "SECRET-BODY" }), keepDropped({ name: "gone.md", text: "x" })],
      pin: true,
    });
    const [keep, gone] = viewers(api);
    expect(JSON.stringify(api.toJSON())).not.toContain("SECRET-BODY");
    forgetDropped(gone.params); // e.g. a restart emptied this one
    const back = roundTrip(api);
    expect(viewers(back).map((p) => p.title)).toEqual(["keep.md"]);
    expect(droppedPresent(keep.params)).toBe(true);
  });

  it("an old layout from before viewer tabs (only other kinds) restores untouched", () => {
    const api = realDock();
    api.addPanel({ id: "term", component: "terminal", params: { kind: "terminal", sessionId: 1 } });
    api.addPanel({ id: "diff:/r:abc", component: "diff", params: { kind: "diff", cwd: "/r", hash: "abc" } });
    const back = roundTrip(api);
    expect(back.panels.map((p) => p.id).sort()).toEqual(["diff:/r:abc", "term"]);
    // and a viewer opens in it as usual
    open(back, { sources: [file("/p/a.ts")] });
    expect(previews(back)).toHaveLength(1);
  });

  it("moving a preview tab to another window sends it pinned (real params) — a drop tab is refused and stays", () => {
    const api = realDock();
    open(api, { sources: [file("/p/a.ts")] });
    const preview = api.panels[0];
    expect(closeIfEphemeralPanel(preview)).toBe(false);
    expect(panelSpecOf(preview).spec).toMatchObject({
      component: "viewer",
      params: { kind: "viewer", source: file("/p/a.ts") },
    });
    expect("preview" in (panelSpecOf(preview).spec.params as object)).toBe(false);

    open(api, { sources: [keepDropped({ name: "d", text: "d" })], pin: true });
    const drop = viewers(api).find((p) => params(p).source.kind === "dropped")!;
    expect(closeIfEphemeralPanel(drop)).toBe(true);
    expect(api.getPanel(drop.id)).toBeDefined();
  });
});

describe("dropped files on a real dock", () => {
  it("N dropped files → N pinned tabs; two files with the same name keep their own content", () => {
    const api = realDock();
    open(api, {
      sources: [keepDropped({ name: "same.txt", text: "first" }), keepDropped({ name: "same.txt", text: "second" })],
      pin: true,
    });
    expect(viewers(api)).toHaveLength(2);
    const bodies = viewers(api).map((p) => {
      const s = params(p).source;
      return s.kind === "dropped" ? droppedFile(s.key)?.text : null;
    });
    expect(bodies).toEqual(["first", "second"]);
    expect(previews(api)).toHaveLength(0);
  });

  it("dropping the same file again opens another tab (each drop is its own address)", () => {
    const api = realDock();
    open(api, { sources: [keepDropped({ name: "a.txt", text: "a" })], pin: true });
    open(api, { sources: [keepDropped({ name: "a.txt", text: "a" })], pin: true });
    expect(viewers(api)).toHaveLength(2);
  });

  it("dockview reports a removed panel only for a real close — not when the user drags the tab into a split (the drop body must survive a move)", () => {
    const api = realDock();
    const removed = vi.fn((p: IDockviewPanel) => forgetDropped(p.params));
    api.onDidRemovePanel(removed); // what MainArea wires
    api.addPanel({ id: "term", component: "terminal", params: { kind: "terminal" } });
    open(api, { sources: [keepDropped({ name: "a.txt", text: "a" })], pin: true });
    const drop = viewers(api)[0];
    drop.api.moveTo({ group: drop.group, position: "right" });
    expect(api.groups).toHaveLength(2);
    expect(removed).not.toHaveBeenCalled();
    expect(droppedPresent(drop.params)).toBe(true);
    drop.api.close();
    expect(removed).toHaveBeenCalledTimes(1);
    expect(droppedPresent(drop.params)).toBe(false);
  });
});

describe("focus — Enter / Ctrl+→ hand focus to the opened tab", () => {
  it("focusViewer focuses the tab's viewer body once the tab has rendered", async () => {
    const root = document.createElement("div");
    root.dataset.viewerId = "viewer-f-1";
    const body = document.createElement("div");
    body.tabIndex = 0;
    root.appendChild(body);
    const other = document.createElement("div");
    other.dataset.viewerId = "viewer-f-2";
    const otherBody = document.createElement("div");
    otherBody.tabIndex = 0;
    other.appendChild(otherBody);
    focusViewer("viewer-f-1");
    // the tab renders a couple of frames later
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    document.body.append(other, root);
    for (let i = 0; i < 4 && document.activeElement !== body; i++) {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    }
    expect(document.activeElement).toBe(body);
    root.remove();
    other.remove();
  });
});

describe("a dropped file is not pushed out of its request slot before it opens", () => {
  const dropOf = (name: string) => droppedViewerRequest([{ name, text: `body of ${name}` }]);
  const bodyOf = (p: IDockviewPanel) => {
    const src = params(p).source;
    return src.kind === "dropped" ? droppedFile(src.key)?.text : undefined;
  };

  it("a tree click that lands before the drop is opened: both open — the drop as a pinned tab, the file in the preview", () => {
    useAppStore.setState({ viewerRequest: { primary: null, secondary: null } });
    useAppStore.getState().requestViewer(dropOf("d.txt"), "primary");
    useAppStore.getState().requestViewer(fileViewerRequest("/p/a.ts", { focus: true }), "primary");
    const req = useAppStore.getState().viewerRequest.primary!;
    expect(req.focus).toBe(true); // the newer request's own options stay
    const api = realDock();
    open(api, req);
    const drop = viewers(api).find((p) => params(p).source.kind === "dropped")!;
    expect(params(drop).preview).toBeUndefined();
    expect(bodyOf(drop)).toBe("body of d.txt");
    expect(previews(api).map((p) => params(p).source)).toEqual([file("/p/a.ts")]);
  });

  it("two drops before either opens: both stay", () => {
    useAppStore.setState({ viewerRequest: { primary: null, secondary: null } });
    useAppStore.getState().requestViewer(dropOf("1.txt"), "secondary");
    useAppStore.getState().requestViewer(dropOf("2.txt"), "secondary");
    const api = realDock();
    open(api, useAppStore.getState().viewerRequest.secondary!);
    expect(viewers(api).map(bodyOf)).toEqual(["body of 1.txt", "body of 2.txt"]);
  });

  it("taking the request (null) is not pushing it out — nothing is carried after it", () => {
    useAppStore.setState({ viewerRequest: { primary: null, secondary: null } });
    useAppStore.getState().requestViewer(dropOf("d.txt"), "primary");
    useAppStore.getState().requestViewer(null, "primary");
    useAppStore.getState().requestViewer(fileViewerRequest("/p/a.ts"), "primary");
    expect(useAppStore.getState().viewerRequest.primary).toEqual(fileViewerRequest("/p/a.ts"));
  });

  it("the secondary surface closing before its drop opened hands the drop to the primary surface", () => {
    useAppStore.setState({
      surfaceTree: addSurface(emptyTree(), "/q"),
      dualProject: "/q",
      viewerRequest: { primary: null, secondary: null },
    });
    useAppStore.getState().requestViewer(dropOf("d.txt"), "secondary");
    useAppStore.getState().setDualProject(null);
    const { primary, secondary } = useAppStore.getState().viewerRequest;
    expect(secondary).toBeNull();
    const api = realDock();
    open(api, primary!);
    expect(viewers(api).map(bodyOf)).toEqual(["body of d.txt"]);
  });
});
