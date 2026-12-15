/**
 * Opening a diff request in a dock (T03): a review tab is a right split of the
 * active group, carries only its scope's address, and is one tab per change —
 * a second request activates the open one. Plus the cross-cutting rules a new
 * panel kind must meet: it is not ephemeral (survives restore) and it moves
 * between windows as itself.
 */
import { describe, expect, it, vi } from "vitest";
import { openDiffPanel } from "./diffPanels";
import { reviewPanelId } from "./reviewScope";
import { closeEphemeralPanels, closeIfEphemeralPanel, isEphemeralParams } from "./ephemeralPanels";
import { panelSpecOf } from "./windowTransfer";
import type { IDockviewPanel } from "dockview-react";

function fakeDock(opts: { activeGroup?: object | null; panels?: string[] } = {}) {
  const setActive = vi.fn();
  const ids = new Set(opts.panels ?? []);
  const dock = {
    activeGroup: opts.activeGroup === undefined ? { id: "g1" } : opts.activeGroup,
    getPanel: (id: string) => (ids.has(id) ? { id, api: { setActive } } : undefined),
    addPanel: vi.fn((o: { id: string }) => {
      ids.add(o.id);
      return { id: o.id };
    }),
  };
  return { dock: dock as unknown as Parameters<typeof openDiffPanel>[0], raw: dock, setActive };
}

describe("openDiffPanel — review tab", () => {
  it("opens as a right split of the active group, params = the scope's address only", () => {
    const { dock, raw } = fakeDock();
    openDiffPanel(dock, { title: "커밋 abc", cwd: "/r", scope: { kind: "commit", hash: "abc" } });
    expect(raw.addPanel).toHaveBeenCalledTimes(1);
    expect(raw.addPanel.mock.calls[0][0]).toEqual({
      id: "review:commit:/r:abc",
      component: "review",
      title: "커밋 abc",
      params: { kind: "review", cwd: "/r", scope: { kind: "commit", hash: "abc" } },
      position: { referenceGroup: raw.activeGroup, direction: "right" },
    });
  });

  it("the same change again activates the open tab instead of a second one", () => {
    const { dock, raw, setActive } = fakeDock({ panels: [reviewPanelId("/r", { kind: "worktree" })] });
    openDiffPanel(dock, { title: "변경 리뷰", cwd: "/r", scope: { kind: "worktree" } });
    expect(raw.addPanel).not.toHaveBeenCalled();
    expect(setActive).toHaveBeenCalledTimes(1);
  });

  it("asking twice in a row leaves one tab", () => {
    const { dock, raw, setActive } = fakeDock();
    const spec = { title: "브랜치 리뷰", cwd: "/r", scope: { kind: "branch" as const } };
    openDiffPanel(dock, spec);
    openDiffPanel(dock, spec);
    expect(raw.addPanel).toHaveBeenCalledTimes(1);
    expect(setActive).toHaveBeenCalledTimes(1);
  });

  it("with no active group (an empty dock) it opens where dockview puts it", () => {
    const { dock, raw } = fakeDock({ activeGroup: null });
    openDiffPanel(dock, { title: "변경 리뷰", cwd: "/r", scope: { kind: "worktree" } });
    expect(raw.addPanel.mock.calls[0][0]).not.toHaveProperty("position");
  });

  it("a file diff still opens as a diff panel with its own id", () => {
    const { dock, raw } = fakeDock();
    openDiffPanel(dock, { title: "a.ts", cwd: "/r", path: "a.ts", staged: true });
    expect(raw.addPanel.mock.calls[0][0]).toEqual({
      id: "diff:/r:a.ts:1",
      component: "diff",
      title: "a.ts",
      params: { kind: "diff", title: "a.ts", cwd: "/r", path: "a.ts", staged: true },
    });
  });
});

describe("a review tab meets the rules every dock panel kind shares", () => {
  const params = { kind: "review", cwd: "/r", scope: { kind: "worktree" } };

  it("is not ephemeral: a restored layout keeps it, a transfer is not blocked", () => {
    expect(isEphemeralParams(params)).toBe(false);
    const close = vi.fn();
    expect(closeEphemeralPanels({ panels: [{ params, api: { close } }] })).toBe(0);
    expect(close).not.toHaveBeenCalled();
    expect(closeIfEphemeralPanel({ params, api: { close } })).toBe(false);
  });

  it("moves to another window as a review panel with the same id and params", () => {
    const panel = { id: "review:worktree:/r", title: "변경 리뷰", params } as unknown as IDockviewPanel;
    const { spec } = panelSpecOf(panel);
    expect(spec).toEqual({ id: "review:worktree:/r", component: "review", title: "변경 리뷰", params });
  });
});
