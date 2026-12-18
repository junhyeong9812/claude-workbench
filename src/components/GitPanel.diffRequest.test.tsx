/**
 * Git panel → diff panel wiring (T02): clicking a changed file asks the dock for
 * a diff panel that keeps staged / unstaged / conflicted apart. The diff panel
 * reads `staged` / `conflict` from this request to pick the two sides it
 * compares (`DiffPanel.tsx`), so the request is the contract checked here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { GitPanel } from "./GitPanel";
import { SurfaceProvider } from "../state/surfaceContext";
import { useAppStore } from "../state/store";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What `git_roots` answers (the scan the panel finds the repository root from). */
let ROOTS: unknown = [{ path: "/r", branch: "main" }];
let host: HTMLDivElement;
let root: Root;

const STATUS = {
  is_repo: true,
  branch: "main",
  upstream: null,
  ahead: 0,
  behind: 0,
  has_remote: false,
  merging: true,
  reverting: false,
  changes: [
    { path: "s.ts", code: "M ", staged: true, conflicted: false },
    { path: "u.ts", code: " M", staged: false, conflicted: false },
    { path: "c.ts", code: "UU", staged: false, conflicted: true },
  ],
};

const LOG_ROW = {
  hash: "a".repeat(40),
  short: "aaaaaaa",
  parents: ["b".repeat(40)],
  author: "me",
  date: "2026-12-15",
  refs: "",
  subject: "첫 커밋",
};

beforeEach(() => {
  ROOTS = [{ path: "/r", branch: "main" }];
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    switch (cmd) {
      case "git_roots":
        if (ROOTS instanceof Error) throw ROOTS.message;
        return ROOTS;
      case "git_status":
        return STATUS;
      case "git_branches":
        return { current: "main", local: ["main"], remote: [] };
      case "git_log":
        return [LOG_ROW];
      default:
        return null;
    }
  });
  useAppStore.setState({ diffRequest: { primary: null, secondary: null } });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function mount(project = "/r") {
  await act(async () =>
    root.render(
      <SurfaceProvider surfaceId="secondary" project={project}>
        <GitPanel />
      </SurfaceProvider>,
    ),
  );
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

const row = (name: string) =>
  [...host.querySelectorAll<HTMLElement>(".git-file .git-path")].find((e) => e.textContent?.trim() === name)!;

describe("Git panel file click → diff request keeps staged / unstaged / conflicted apart", () => {
  it("a staged file asks for staged=true, on this panel's surface", async () => {
    await mount();
    await act(async () => row("s.ts").click());
    const req = useAppStore.getState().diffRequest;
    expect(req.secondary).toEqual({ title: "s.ts", cwd: "/r", path: "s.ts", staged: true });
    expect(req.primary).toBeNull();
  });

  it("an unstaged file asks for staged=false and no conflict", async () => {
    await mount();
    await act(async () => row("u.ts").click());
    expect(useAppStore.getState().diffRequest.secondary).toEqual({
      title: "u.ts",
      cwd: "/r",
      path: "u.ts",
      staged: false,
    });
  });

  it("a conflicted file asks for conflict=true (HEAD ↔ working tree)", async () => {
    await mount();
    await act(async () => row("c.ts").click());
    expect(useAppStore.getState().diffRequest.secondary).toEqual({
      title: "c.ts",
      cwd: "/r",
      path: "c.ts",
      staged: false,
      conflict: true,
    });
  });
});

describe("Git panel review entry points → a review request on this panel's surface", () => {
  const byLabel = (label: string) =>
    [...host.querySelectorAll<HTMLElement>("button")].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    )!;

  it("변경 전체 리뷰 asks for the uncommitted-work scope", async () => {
    await mount();
    await act(async () => byLabel("변경 전체 리뷰").click());
    const req = useAppStore.getState().diffRequest;
    expect(req.secondary).toEqual({ title: "변경 리뷰", cwd: "/r", scope: { kind: "worktree" } });
    expect(req.primary).toBeNull();
  });

  it("기준 브랜치 대비 리뷰 asks for the branch scope (the base is the backend's choice)", async () => {
    await mount();
    await act(async () => byLabel("기준 브랜치 대비 리뷰").click());
    expect(useAppStore.getState().diffRequest.secondary).toEqual({
      title: "브랜치 리뷰",
      cwd: "/r",
      scope: { kind: "branch" },
    });
  });

  it("a commit's right-click 커밋 리뷰 asks for that commit's scope", async () => {
    await mount();
    const row = host.querySelector<HTMLElement>(".git-commit-row-g")!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));
    });
    await act(async () => byLabel("커밋 리뷰").click());
    expect(useAppStore.getState().diffRequest.secondary).toEqual({
      title: "커밋 aaaaaaaa",
      cwd: "/r",
      scope: { kind: "commit", hash: "a".repeat(40) },
    });
    expect(host.querySelector(".git-ctx-menu")).toBeNull();
  });
});

describe("N3 — the commit history remembers which surface opened it", () => {
  it("clicking a commit row in the secondary surface's Git panel records 'secondary'", async () => {
    await mount();
    await act(async () => host.querySelector<HTMLElement>(".git-commit-row-g")!.click());
    expect(useAppStore.getState().gitHistory).toMatchObject({ commit: "a".repeat(40), surfaceId: "secondary" });
  });
});

describe("N4 — review ids carry the repository root, not the project folder", () => {
  const byLabel = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    )!;

  it("a project in a subfolder of a repo asks for reviews of the repo root", async () => {
    await mount("/r/sub");
    await act(async () => byLabel("변경 전체 리뷰").click());
    expect(useAppStore.getState().diffRequest.secondary).toMatchObject({ cwd: "/r", scope: { kind: "worktree" } });
    await act(async () => byLabel("기준 브랜치 대비 리뷰").click());
    expect(useAppStore.getState().diffRequest.secondary).toMatchObject({ cwd: "/r", scope: { kind: "branch" } });
    const row = host.querySelector<HTMLElement>(".git-commit-row-g")!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));
    });
    await act(async () => byLabel("커밋 리뷰").click());
    expect(useAppStore.getState().diffRequest.secondary).toMatchObject({ cwd: "/r", scope: { kind: "commit" } });
    await act(async () => row.click());
    expect(useAppStore.getState().gitHistory).toMatchObject({ root: "/r", rootIsRepo: true });
  });

  it("while the root is unknown (scan failed) the review buttons are disabled — no request under another id", async () => {
    ROOTS = new Error("scan failed");
    await mount("/r/sub");
    useAppStore.setState({ diffRequest: { primary: null, secondary: null } });
    expect(byLabel("변경 전체 리뷰").disabled).toBe(true);
    expect(byLabel("기준 브랜치 대비 리뷰").disabled).toBe(true);
    for (const label of ["변경 전체 리뷰", "기준 브랜치 대비 리뷰"]) {
      expect(byLabel(label).title).toMatch(/저장소 루트/);
      expect(byLabel(label).title).toMatch(/모르|모릅/);
    }
    await act(async () => byLabel("변경 전체 리뷰").click());
    expect(useAppStore.getState().diffRequest.secondary).toBeNull();
    const row = host.querySelector<HTMLElement>(".git-commit-row-g")!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));
    });
    expect(byLabel("커밋 리뷰").disabled).toBe(true);
    expect(byLabel("커밋 리뷰").title).toMatch(/저장소 루트/);
    // The history itself still opens (it reads by the folder), marked as not at the repo root.
    await act(async () => row.click());
    expect(useAppStore.getState().gitHistory).toMatchObject({ root: "/r/sub", rootIsRepo: false });
  });
});
