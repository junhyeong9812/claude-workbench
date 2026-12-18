/**
 * Commit-files sidebar → review tab (T03). 커밋 리뷰 opens the commit's review
 * tab; 🤖 리뷰 opens the same tab and places the review session beside it — the
 * session's `referencePanelId` must be the id the dock gives that tab, or the
 * session lands somewhere else (spec §2 cross-cutting contract).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { CommitFilesSidebar } from "./CommitFilesSidebar";
import { useAppStore } from "../state/store";
import { openDiffPanel } from "../state/diffPanels";
import { reviewPanelId } from "../state/reviewScope";
import { registerSurface, unregisterSurface } from "../state/surfaceRegistry";
import type { DockviewApi } from "dockview-react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const C = "c".repeat(40);
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "git_commit_files") return [{ path: "a.ts", status: "M" }];
    throw new Error(`unexpected ${cmd}`);
  });
  useAppStore.setState({
    gitHistory: { root: "/r", commit: C, surfaceId: "primary", rootIsRepo: true },
    activeProject: "/r",
    diffRequest: { primary: null, secondary: null },
    claudeOpenRequest: { primary: null, secondary: null },
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function mount() {
  await act(async () => root.render(<CommitFilesSidebar />));
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;

describe("commit sidebar → review tab (history opened from the primary surface)", () => {
  it("커밋 리뷰 asks for this commit's review tab and closes the history view", async () => {
    await mount();
    await act(async () => button("커밋 리뷰").click());
    const s = useAppStore.getState();
    expect(s.diffRequest.primary).toEqual({
      title: `커밋 ${C.slice(0, 8)}`,
      cwd: "/r",
      scope: { kind: "commit", hash: C },
    });
    expect(s.claudeOpenRequest.primary).toBeNull();
    expect(s.gitHistory).toBeNull();
  });

  it("🤖 리뷰 opens the review tab and the session refers to exactly that tab's id", async () => {
    await mount();
    await act(async () => button("🤖 리뷰").click());
    const s = useAppStore.getState();
    const review = s.diffRequest.primary!;
    expect(review).toMatchObject({ cwd: "/r", scope: { kind: "commit", hash: C } });
    // What the dock actually names the tab, from the very request it consumes.
    const added: string[] = [];
    openDiffPanel(
      {
        activeGroup: undefined,
        getPanel: () => undefined,
        addPanel: (o: { id: string }) => {
          added.push(o.id);
          return {} as never;
        },
      } as unknown as Parameters<typeof openDiffPanel>[0],
      review,
    );
    expect(added).toEqual([reviewPanelId("/r", { kind: "commit", hash: C })]);
    expect(s.claudeOpenRequest.primary?.referencePanelId).toBe(added[0]);
    expect(s.claudeOpenRequest.primary?.project).toBe("/r");
  });
});

describe("N1 — 🤖 리뷰 beside a restored old commit-diff tab", () => {
  it("refers to the old tab's id when that is the tab the dock activates", async () => {
    const legacy = `diff:/r:${C}`;
    const api = { panels: [], getPanel: (id: string) => (id === legacy ? { id } : undefined) } as unknown as DockviewApi;
    registerSurface("primary", api);
    try {
      await mount();
      await act(async () => button("🤖 리뷰").click());
      expect(useAppStore.getState().claudeOpenRequest.primary?.referencePanelId).toBe(legacy);
    } finally {
      unregisterSurface("primary", api);
    }
  });
});

describe("N3 — the sidebar sends its requests to the surface the history was opened from", () => {
  it("opened from the secondary surface: 커밋 리뷰 goes to the secondary slot", async () => {
    const secondary = { panels: [], getPanel: () => undefined } as unknown as DockviewApi;
    registerSurface("secondary", secondary);
    try {
      useAppStore.setState({ gitHistory: { root: "/r", commit: C, surfaceId: "secondary", rootIsRepo: true } });
      await mount();
      await act(async () => button("커밋 리뷰").click());
      const s = useAppStore.getState();
      expect(s.diffRequest.secondary).toMatchObject({ cwd: "/r", scope: { kind: "commit", hash: C } });
      expect(s.diffRequest.primary).toBeNull();
    } finally {
      unregisterSurface("secondary", secondary);
    }
  });

  it("W5 — after the secondary surface that opened it has closed, its requests go to the primary", async () => {
    // No secondary dock registered: the surface is gone (its slots were cleared).
    useAppStore.setState({
      gitHistory: { root: "/r", commit: C, surfaceId: "secondary", rootIsRepo: true },
      viewerRequest: { primary: null, secondary: null },
    });
    await mount();
    // The top file still opens — in the primary dock.
    expect(useAppStore.getState().viewerRequest.primary?.sources[0]).toMatchObject({ kind: "commit", path: "a.ts" });
    expect(useAppStore.getState().viewerRequest.secondary).toBeNull();
    await act(async () => button("커밋 리뷰").click());
    const s = useAppStore.getState();
    expect(s.diffRequest.primary).toMatchObject({ cwd: "/r", scope: { kind: "commit", hash: C } });
    expect(s.diffRequest.secondary).toBeNull();
  });

  it("opened from the secondary surface: 🤖 리뷰 opens tab and session there, beside that dock's tab", async () => {
    const legacy = `diff:/r:${C}`;
    const secondary = { panels: [], getPanel: (id: string) => (id === legacy ? { id } : undefined) } as unknown as DockviewApi;
    const primary = { panels: [], getPanel: () => undefined } as unknown as DockviewApi;
    registerSurface("secondary", secondary);
    registerSurface("primary", primary);
    try {
      useAppStore.setState({ gitHistory: { root: "/r", commit: C, surfaceId: "secondary", rootIsRepo: true } });
      await mount();
      await act(async () => button("🤖 리뷰").click());
      const s = useAppStore.getState();
      expect(s.diffRequest.secondary).toMatchObject({ scope: { kind: "commit", hash: C } });
      expect(s.claudeOpenRequest.secondary?.referencePanelId).toBe(legacy);
      expect(s.diffRequest.primary).toBeNull();
      expect(s.claudeOpenRequest.primary).toBeNull();
    } finally {
      unregisterSurface("secondary", secondary);
      unregisterSurface("primary", primary);
    }
  });

  it("the store keeps the origin surface given to openGitHistory, primary when none is given", () => {
    useAppStore.getState().openGitHistory("/r", C, "secondary");
    expect(useAppStore.getState().gitHistory).toEqual({ root: "/r", commit: C, surfaceId: "secondary", rootIsRepo: true });
    useAppStore.getState().openGitHistory("/r", C);
    expect(useAppStore.getState().gitHistory).toEqual({ root: "/r", commit: C, surfaceId: "primary", rootIsRepo: true });
  });
});

describe("N4 — a history opened before the repository root was known cannot start a review", () => {
  it("both review buttons are disabled, so no review opens under a folder id", async () => {
    useAppStore.setState({ gitHistory: { root: "/r/sub", commit: C, surfaceId: "primary", rootIsRepo: false } });
    await mount();
    expect(button("커밋 리뷰").disabled).toBe(true);
    expect(button("🤖 리뷰").disabled).toBe(true);
    for (const b of [button("커밋 리뷰"), button("🤖 리뷰")]) {
      expect(b.title).toMatch(/저장소 루트/);
      expect(b.title).toMatch(/모르/);
    }
  });
});

describe("🤖 리뷰's session opens in the project of the surface that opened the history (the folder sessions open in)", () => {
  const P_SUB = "/repo/sub";
  const Q = "/repo/q";
  const projects = [P_SUB, Q].map((path) => ({ path, name: path, project_types: [], tree_state: { expanded: [] } }));

  it("a project in a repository's subfolder: the session's project is that project — the review tab's id stays the repository root's", async () => {
    useAppStore.setState({
      activeProject: P_SUB,
      projects,
      gitHistory: { root: "/repo", commit: C, surfaceId: "primary", rootIsRepo: true },
    });
    await mount();
    await act(async () => button("🤖 리뷰").click());
    const s = useAppStore.getState();
    expect(s.diffRequest.primary).toMatchObject({ cwd: "/repo", scope: { kind: "commit", hash: C } });
    expect(s.claudeOpenRequest.primary?.project).toBe(P_SUB);
    expect(s.claudeOpenRequest.primary?.referencePanelId).toBe(reviewPanelId("/repo", { kind: "commit", hash: C }));
    expect(s.claudeOpenRequest.primary?.seed).toContain(C.slice(0, 8));
  });

  it("opened from the secondary surface: that surface's project", async () => {
    const secondary = { panels: [], getPanel: () => undefined } as unknown as DockviewApi;
    registerSurface("secondary", secondary);
    try {
      useAppStore.setState({
        activeProject: P_SUB,
        projects,
        dualProject: Q,
        gitHistory: { root: "/repo", commit: C, surfaceId: "secondary", rootIsRepo: true },
      });
      await mount();
      await act(async () => button("🤖 리뷰").click());
      expect(useAppStore.getState().claudeOpenRequest.secondary?.project).toBe(Q);
    } finally {
      unregisterSurface("secondary", secondary);
      useAppStore.setState({ dualProject: null });
    }
  });
});
