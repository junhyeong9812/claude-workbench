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

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    switch (cmd) {
      case "git_roots":
        return [{ path: "/r", branch: "main" }];
      case "git_status":
        return STATUS;
      case "git_branches":
        return { current: "main", local: ["main"], remote: [] };
      case "git_log":
        return [];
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

async function mount() {
  await act(async () =>
    root.render(
      <SurfaceProvider surfaceId="secondary" project="/r">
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
