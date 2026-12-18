/**
 * N2 — a live review (uncommitted work, the current branch) is read again on an
 * EVENT: the tab is asked for again, or it becomes visible again. Never on what
 * the answer was (empty, failed, same) — the auto-fetch loop this project hit
 * three times. A commit review is a fixed change and is not read again.
 * Counted by backend calls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { IDockviewPanelProps } from "dockview-react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { ReviewPanel } from "./ReviewPanel";
import { relistOn, reviewPanelId, type ReviewParams, type ReviewScope } from "../../state/reviewScope";
import { openDiffPanel } from "../../state/diffPanels";
import { useAppStore } from "../../state/store";

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const emptyRects = Object.assign([] as unknown as DOMRectList, { item: () => null });
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HEAD = { kind: "commit", hash: "1".repeat(40) };
const MB = { kind: "commit", hash: "2".repeat(40) };
const C = "c".repeat(40);
const text = (t: string) => ({ kind: "text" as const, text: t });
const FILES = [{ path: "a.ts", old_path: null, status: "M" }];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = NoopResizeObserver;
  invoke.mockReset();
  useAppStore.setState({ diffLayout: "unified" });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = (n = 20) =>
  act(async () => {
    for (let i = 0; i < n; i++) await Promise.resolve();
  });
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

/** A dockview panel api stand-in: the visibility event can be fired by hand. */
function fakePanelApi() {
  const listeners = new Set<(e: { isVisible: boolean }) => void>();
  return {
    api: {
      setActive: vi.fn(),
      onDidVisibilityChange: (cb: (e: { isVisible: boolean }) => void) => {
        listeners.add(cb);
        return { dispose: () => listeners.delete(cb) };
      },
    },
    visible: (isVisible: boolean) => act(async () => listeners.forEach((cb) => cb({ isVisible }))),
    listeners,
  };
}

function answerList(list: () => unknown) {
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "git_compare_files") {
      const v = list();
      if (v instanceof Error) throw v.message;
      return v;
    }
    if (cmd === "git_compare_file") return { left: text("a\n"), right: text("b\n") };
    if (cmd === "git_commit_message") return "s";
    if (cmd === "git_branches") return { current: "feature/x", local: [], remote: [] };
    throw new Error(`unexpected ${cmd}`);
  });
}
const worktree = () => ({ left: HEAD, right: { kind: "worktree" }, base_ref: null, files: FILES });

async function mount(scope: ReviewScope, api: object) {
  const props = { params: { kind: "review", cwd: "/r", scope }, api } as unknown as IDockviewPanelProps<ReviewParams>;
  await act(async () => root.render(<ReviewPanel {...props} />));
  await flush();
}

/** A dock holding the mounted panel under its real id, as MainArea's would. */
function dockWith(scope: ReviewScope, api: object) {
  const id = reviewPanelId("/r", scope);
  return {
    activeGroup: null,
    getPanel: (q: string) => (q === id ? { id, api } : undefined),
    addPanel: vi.fn(),
  } as unknown as Parameters<typeof openDiffPanel>[0];
}

describe("relistOn — the trigger is an event, decided by the scope alone", () => {
  it("asked again or shown again: a live scope reads again", () => {
    for (const scope of [{ kind: "worktree" }, { kind: "branch" }] as ReviewScope[]) {
      expect(relistOn(scope, { type: "rerequest" })).toBe(true);
      expect(relistOn(scope, { type: "visibility", isVisible: true })).toBe(true);
    }
  });

  it("hidden is not a trigger; a commit (a fixed change) never reads again", () => {
    expect(relistOn({ kind: "worktree" }, { type: "visibility", isVisible: false })).toBe(false);
    expect(relistOn({ kind: "commit", hash: C }, { type: "rerequest" })).toBe(false);
    expect(relistOn({ kind: "commit", hash: C }, { type: "visibility", isVisible: true })).toBe(false);
  });
});

describe("a live review reads again on the events, and only on them", () => {
  it("asking for the open uncommitted-work tab again activates it AND lists again", async () => {
    answerList(worktree);
    const p = fakePanelApi();
    await mount({ kind: "worktree" }, p.api);
    expect(calls("git_compare_files")).toHaveLength(1);
    await act(async () =>
      openDiffPanel(dockWith({ kind: "worktree" }, p.api), { title: "변경 리뷰", cwd: "/r", scope: { kind: "worktree" } }),
    );
    await flush();
    expect(p.api.setActive).toHaveBeenCalledTimes(1);
    expect(calls("git_compare_files")).toHaveLength(2);
  });

  it("the branch tab follows the branch: asked again → listed again", async () => {
    answerList(() => ({ left: MB, right: HEAD, base_ref: { name: "origin/main", hash: "9".repeat(40) }, files: FILES }));
    const p = fakePanelApi();
    await mount({ kind: "branch" }, p.api);
    await act(async () =>
      openDiffPanel(dockWith({ kind: "branch" }, p.api), { title: "브랜치 리뷰", cwd: "/r", scope: { kind: "branch" } }),
    );
    await flush();
    expect(calls("git_compare_files")).toHaveLength(2);
  });

  it("shown again after being hidden lists again; being hidden does not", async () => {
    answerList(worktree);
    const p = fakePanelApi();
    await mount({ kind: "worktree" }, p.api);
    await p.visible(false);
    await flush();
    expect(calls("git_compare_files")).toHaveLength(1);
    await p.visible(true);
    await flush();
    expect(calls("git_compare_files")).toHaveLength(2);
  });

  it("while the tab stays visible, re-renders and time add no list call", async () => {
    answerList(worktree);
    const p = fakePanelApi();
    await mount({ kind: "worktree" }, p.api);
    for (let i = 0; i < 5; i++) await mount({ kind: "worktree" }, p.api);
    await flush(60);
    expect(calls("git_compare_files")).toHaveLength(1);
  });

  for (const [label, answer] of [
    ["an empty answer", () => ({ ...worktree(), files: [] })],
    ["a failed answer", () => new Error("boom")],
  ] as const) {
    it(`${label} does not read again by itself — only the next event does`, async () => {
      answerList(answer);
      const p = fakePanelApi();
      await mount({ kind: "worktree" }, p.api);
      for (let i = 0; i < 3; i++) await mount({ kind: "worktree" }, p.api);
      await flush(60);
      expect(calls("git_compare_files")).toHaveLength(1);
      await p.visible(true);
      await flush(60);
      expect(calls("git_compare_files")).toHaveLength(2);
    });
  }

  it("a commit review is not read again on either event", async () => {
    answerList(() => ({ left: MB, right: { kind: "commit", hash: C }, base_ref: null, files: FILES }));
    const p = fakePanelApi();
    await mount({ kind: "commit", hash: C }, p.api);
    await act(async () =>
      openDiffPanel(dockWith({ kind: "commit", hash: C }, p.api), {
        title: "커밋",
        cwd: "/r",
        scope: { kind: "commit", hash: C },
      }),
    );
    await p.visible(false);
    await p.visible(true);
    await flush();
    expect(calls("git_compare_files")).toHaveLength(1);
  });

  it("an unmounted tab stops listening (no leaked subscription)", async () => {
    answerList(worktree);
    const p = fakePanelApi();
    await mount({ kind: "worktree" }, p.api);
    expect(p.listeners.size).toBe(1);
    act(() => root.render(<></>));
    expect(p.listeners.size).toBe(0);
  });
});

describe("the branch tab says what it compares now", () => {
  it("current branch, base, and both short hashes", async () => {
    answerList(() => ({ left: MB, right: HEAD, base_ref: { name: "origin/main", hash: "9".repeat(40) }, files: FILES }));
    await mount({ kind: "branch" }, fakePanelApi().api);
    expect(host.querySelector(".diff-review-title")?.textContent).toBe(
      `브랜치 feature/x — origin/main 대비 · ${"2".repeat(8)}..${"1".repeat(8)}`,
    );
  });

  it("detached HEAD (no current branch) names HEAD by its short hash", async () => {
    answerList(() => ({ left: MB, right: HEAD, base_ref: { name: "main", hash: "9".repeat(40) }, files: FILES }));
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") return { left: MB, right: HEAD, base_ref: { name: "main", hash: "9".repeat(40) }, files: FILES };
      if (cmd === "git_branches") return { current: "", local: [], remote: [] };
      if (cmd === "git_compare_file") return { left: text("a\n"), right: text("b\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await mount({ kind: "branch" }, fakePanelApi().api);
    expect(host.querySelector(".diff-review-title")?.textContent).toBe(
      `브랜치 ${"1".repeat(8)} — main 대비 · ${"2".repeat(8)}..${"1".repeat(8)}`,
    );
  });
});
