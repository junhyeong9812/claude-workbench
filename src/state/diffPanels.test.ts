/**
 * Opening a diff request in a dock (T03): a review tab is a right split of the
 * active group, carries only its scope's address, and is one tab per change —
 * a second request activates the open one. Plus the cross-cutting rules a new
 * panel kind must meet: it is not ephemeral (survives restore) and it moves
 * between windows as itself.
 */
import { describe, expect, it, vi } from "vitest";
import { diffTabId, openDiffPanel } from "./diffPanels";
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

describe("openDiffPanel — distinct changes are distinct tabs", () => {
  it("two commits of one repo open two review tabs, each with its own scope", () => {
    const { dock, raw } = fakeDock();
    openDiffPanel(dock, { title: "커밋 a", cwd: "/r", scope: { kind: "commit", hash: "a".repeat(40) } });
    openDiffPanel(dock, { title: "커밋 b", cwd: "/r", scope: { kind: "commit", hash: "b".repeat(40) } });
    expect(raw.addPanel).toHaveBeenCalledTimes(2);
    const added = raw.addPanel.mock.calls.map((c) => c[0] as unknown as { id: string; params: { scope: unknown } });
    expect(added[0].id).not.toBe(added[1].id);
    expect(added.map((a) => a.params.scope)).toEqual([
      { kind: "commit", hash: "a".repeat(40) },
      { kind: "commit", hash: "b".repeat(40) },
    ]);
  });

  it("the same commit asked with another title still activates the open tab (title is not the address)", () => {
    const { dock, raw, setActive } = fakeDock();
    openDiffPanel(dock, { title: "커밋 aaaaaaaa", cwd: "/r", scope: { kind: "commit", hash: "a".repeat(40) } });
    openDiffPanel(dock, { title: "다른 제목", cwd: "/r", scope: { kind: "commit", hash: "a".repeat(40) } });
    expect(raw.addPanel).toHaveBeenCalledTimes(1);
    expect(setActive).toHaveBeenCalledTimes(1);
  });

  it("the same commit in two repos opens two tabs", () => {
    const { dock, raw } = fakeDock();
    openDiffPanel(dock, { title: "c", cwd: "/a", scope: { kind: "commit", hash: "c".repeat(40) } });
    openDiffPanel(dock, { title: "c", cwd: "/b", scope: { kind: "commit", hash: "c".repeat(40) } });
    expect(raw.addPanel).toHaveBeenCalledTimes(2);
  });

  it("a right split is anchored to the group active at the time of the request", () => {
    const g2 = { id: "g2" };
    const { dock, raw } = fakeDock({ activeGroup: g2 });
    openDiffPanel(dock, { title: "변경 리뷰", cwd: "/r", scope: { kind: "worktree" } });
    expect((raw.addPanel.mock.calls[0][0] as unknown as { position: unknown }).position).toEqual({
      referenceGroup: g2,
      direction: "right",
    });
  });
});

describe("a review tab moves between windows with its params untouched", () => {
  it("a branch and a commit review keep their exact scope (no fields added or dropped)", () => {
    for (const scope of [{ kind: "branch" }, { kind: "commit", hash: "d".repeat(40) }]) {
      const params = { kind: "review", cwd: "/r", scope };
      const panel = { id: "x", title: "t", params } as unknown as IDockviewPanel;
      const { spec } = panelSpecOf(panel);
      expect(spec.component).toBe("review");
      expect(spec.params).toEqual({ kind: "review", cwd: "/r", scope });
    }
  });
});

describe("N1 — an old layout's commit-diff tab is the same change as the commit review", () => {
  const H = "e".repeat(40);
  const legacy = `diff:/r:${H}`;

  it("a commit review activates the restored old tab instead of opening a second one", () => {
    const { dock, raw, setActive } = fakeDock({ panels: [legacy] });
    openDiffPanel(dock, { title: "커밋", cwd: "/r", scope: { kind: "commit", hash: H } });
    expect(raw.addPanel).not.toHaveBeenCalled();
    expect(setActive).toHaveBeenCalledTimes(1);
  });

  it("the id a request lands on is the old tab's id while it is open, the new id otherwise", () => {
    const spec = { title: "커밋", cwd: "/r", scope: { kind: "commit" as const, hash: H } };
    expect(diffTabId(fakeDock({ panels: [legacy] }).dock, spec)).toBe(legacy);
    expect(diffTabId(fakeDock().dock, spec)).toBe(reviewPanelId("/r", spec.scope));
    expect(diffTabId(null, spec)).toBe(reviewPanelId("/r", spec.scope));
  });

  it("an open new review tab wins over an old one (both open)", () => {
    const id = reviewPanelId("/r", { kind: "commit", hash: H });
    const spec = { title: "커밋", cwd: "/r", scope: { kind: "commit" as const, hash: H } };
    expect(diffTabId(fakeDock({ panels: [legacy, id] }).dock, spec)).toBe(id);
  });

  it("the old id is only for commits — a worktree review never activates an old diff tab", () => {
    const { dock, raw } = fakeDock({ panels: ["diff:/r:worktree"] });
    openDiffPanel(dock, { title: "변경", cwd: "/r", scope: { kind: "worktree" } });
    expect(raw.addPanel).toHaveBeenCalledTimes(1);
  });
});
