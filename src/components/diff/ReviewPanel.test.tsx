/**
 * Review tab (T03): one scope's changed files in a list, the selected file's
 * line diff beside it. Checked here: what each scope asks the backend for, that
 * a file's sides are read only when that file is shown, moving between files,
 * and that a failed / empty list is said — never a blank panel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { IDockviewPanelProps } from "dockview-react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { ReviewPanel } from "./ReviewPanel";
import type { ReviewParams, ReviewScope } from "../../state/reviewScope";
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

const HEAD = { kind: "commit", hash: "h".repeat(40) };
const PARENT = { kind: "commit", hash: "p".repeat(40) };
const C = "c".repeat(40);
const text = (t: string) => ({ kind: "text" as const, text: t });

const FILES = [
  { path: "a.ts", old_path: null, status: "M" },
  { path: "src/new.ts", old_path: "src/old.ts", status: "R" },
  { path: "z.md", old_path: null, status: "A" },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = NoopResizeObserver;
  invoke.mockReset();
  localStorage.clear();
  useAppStore.setState({ diffLayout: "unified" });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

/** invoke() answers by command name; an Error value rejects with its message (as Tauri does). */
function answer(map: Record<string, unknown>) {
  invoke.mockImplementation(async (cmd: string) => {
    if (!(cmd in map)) throw new Error(`unexpected ${cmd}`);
    const v = typeof map[cmd] === "function" ? (map[cmd] as () => unknown)() : map[cmd];
    if (v instanceof Error) throw v.message;
    return v;
  });
}
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);

async function mount(scope: ReviewScope, cwd = "/r") {
  const props = { params: { kind: "review", cwd, scope }, api: {} } as unknown as IDockviewPanelProps<ReviewParams>;
  await act(async () => root.render(<ReviewPanel {...props} />));
  await flush();
}

const head = () => host.querySelector(".diff-review-title")?.textContent ?? "";
const msg = () => host.querySelector(".diff-review-msg")?.textContent ?? "";
const rows = () => [...host.querySelectorAll<HTMLElement>(".diff-review-file")];
const selectedRow = () => host.querySelector(".diff-review-file.sel")?.textContent ?? "";
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
  )!;

const worktreeList = (files = FILES) => ({ left: HEAD, right: { kind: "worktree" }, base_ref: null, files });

describe("each scope asks for its own list, and only the shown file's sides", () => {
  it("uncommitted work: lists HEAD ↔ work tree once and reads only the first file", async () => {
    answer({ git_compare_files: worktreeList(), git_compare_file: { left: text("a\n"), right: text("b\n") } });
    await mount({ kind: "worktree" });
    expect(calls("git_compare_files")).toEqual([{ cwd: "/r", target: { kind: "worktree" } }]);
    expect(head()).toBe("미커밋 변경");
    expect(host.querySelector(".diff-review-count")?.textContent).toBe("3개 파일");
    expect(calls("git_compare_file")).toEqual([
      { cwd: "/r", left: HEAD, right: { kind: "worktree" }, path: "a.ts", oldPath: null },
    ]);
  });

  it("a commit: lists parent ↔ commit and says the short hash and subject", async () => {
    answer({
      git_compare_files: { left: PARENT, right: { kind: "commit", hash: C }, base_ref: null, files: FILES },
      git_commit_message: "fix: 제목 줄\n\n본문",
      git_compare_file: { left: text("a\n"), right: text("b\n") },
    });
    await mount({ kind: "commit", hash: C });
    expect(calls("git_compare_files")).toEqual([{ cwd: "/r", target: { kind: "commit", hash: C } }]);
    expect(head()).toBe(`커밋 ${C.slice(0, 8)} fix: 제목 줄`);
    expect(calls("git_compare_file")[0]).toEqual({
      cwd: "/r",
      left: PARENT,
      right: { kind: "commit", hash: C },
      path: "a.ts",
      oldPath: null,
    });
  });

  it("a commit whose subject cannot be read still shows its files (header keeps the hash)", async () => {
    answer({
      git_compare_files: { left: PARENT, right: { kind: "commit", hash: C }, base_ref: null, files: FILES },
      git_commit_message: new Error("boom"),
      git_compare_file: { left: text("a\n"), right: text("b\n") },
    });
    await mount({ kind: "commit", hash: C });
    expect(head()).toBe(`커밋 ${C.slice(0, 8)}`);
    expect(rows()).toHaveLength(3);
  });

  it("the branch: says the base ref the backend actually used", async () => {
    answer({
      git_compare_files: {
        left: PARENT,
        right: HEAD,
        base_ref: { name: "origin/develop", hash: "b".repeat(40) },
        files: FILES,
      },
      git_compare_file: { left: text("a\n"), right: text("b\n") },
    });
    await mount({ kind: "branch" });
    expect(calls("git_compare_files")).toEqual([{ cwd: "/r", target: { kind: "branch" } }]);
    // git_branches is not answered here → the header names HEAD by its short hash.
    expect(head()).toBe(`브랜치 ${"h".repeat(8)} — origin/develop 대비 · ${"p".repeat(8)}..${"h".repeat(8)}`);
  });

  it("the list shows status letters, and a rename shows where it came from", async () => {
    answer({ git_compare_files: worktreeList(), git_compare_file: { left: text("a\n"), right: text("b\n") } });
    await mount({ kind: "worktree" });
    const r = rows();
    expect(r.map((e) => e.querySelector(".diff-review-status")?.textContent)).toEqual(["M", "R", "A"]);
    expect(r[1].querySelector(".diff-review-file-old")?.textContent).toBe("← src/old.ts");
    expect(r[1].getAttribute("title")).toBe("src/old.ts → src/new.ts");
  });
});

describe("moving between files", () => {
  beforeEach(() =>
    answer({ git_compare_files: worktreeList(), git_compare_file: { left: text("a\n"), right: text("b\n") } }),
  );

  it("clicking a row reads that file (with a rename's old path) and nothing else", async () => {
    await mount({ kind: "worktree" });
    await act(async () => rows()[1].click());
    await flush();
    expect(calls("git_compare_file").map((c) => [c.path, c.oldPath])).toEqual([
      ["a.ts", null],
      ["src/new.ts", "src/old.ts"],
    ]);
    expect(selectedRow()).toContain("new.ts");
  });

  it("next / previous file buttons walk the list and stop at the ends", async () => {
    await mount({ kind: "worktree" });
    expect(button("이전 파일").disabled).toBe(true);
    await act(async () => button("다음 파일").click());
    await act(async () => button("다음 파일").click());
    await flush();
    expect(selectedRow()).toContain("z.md");
    expect(host.querySelector(".diff-review-pos")?.textContent).toBe("3/3");
    expect(button("다음 파일").disabled).toBe(true);
    await act(async () => button("이전 파일").click());
    await flush();
    expect(selectedRow()).toContain("new.ts");
    expect(calls("git_compare_file").map((c) => c.path)).toEqual(["a.ts", "src/new.ts", "z.md", "src/new.ts"]);
  });

  it("↓ / ↑ on the focused list move the selection", async () => {
    await mount({ kind: "worktree" });
    const list = host.querySelector<HTMLElement>(".diff-review-files")!;
    const key = (k: string) =>
      act(async () => {
        list.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      });
    await key("ArrowDown");
    await flush();
    expect(selectedRow()).toContain("new.ts");
    await key("ArrowUp");
    await flush();
    expect(selectedRow()).toContain("a.ts");
  });
});

describe("nothing is lost silently", () => {
  it("an empty list says there is no change (and reads no file)", async () => {
    answer({ git_compare_files: worktreeList([]) });
    await mount({ kind: "worktree" });
    expect(msg()).toBe("변경 없음 — 커밋하지 않은 변경이 없습니다");
    expect(calls("git_compare_file")).toHaveLength(0);
    // An empty answer does not make the list fetch again on its own.
    await flush();
    expect(calls("git_compare_files")).toHaveLength(1);
  });

  it("an empty branch range names the base it compared against", async () => {
    answer({
      git_compare_files: { left: HEAD, right: HEAD, base_ref: { name: "main", hash: "m".repeat(40) }, files: [] },
    });
    await mount({ kind: "branch" });
    expect(msg()).toBe("변경 없음 — main 대비 바뀐 파일이 없습니다");
  });

  it("a failed list is an error with retry; retry lists again and shows the files", async () => {
    let fail = true;
    answer({
      git_compare_files: () => (fail ? new Error("git 저장소가 아닙니다") : worktreeList()),
      git_compare_file: { left: text("a\n"), right: text("b\n") },
    });
    await mount({ kind: "worktree" }, "/gone");
    const alert = host.querySelector("[role=alert]");
    expect(alert?.textContent).toContain("git 저장소가 아닙니다");
    expect(rows()).toHaveLength(0);
    // A failure does not refire by itself.
    await flush();
    expect(calls("git_compare_files")).toHaveLength(1);
    fail = false;
    await act(async () => button("다시 시도").click());
    await flush();
    expect(calls("git_compare_files")).toHaveLength(2);
    expect(rows()).toHaveLength(3);
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("a branch with no base says the backend's reason word for word", async () => {
    const reason = "비교 기준 브랜치가 없습니다 — origin/HEAD 도 main 도 찾지 못했습니다";
    answer({ git_compare_files: new Error(reason) });
    await mount({ kind: "branch" });
    expect(host.querySelector("[role=alert]")?.textContent).toContain(reason);
    expect(head()).toBe("브랜치 — 기준 브랜치 대비");
  });

  it("a file whose sides cannot be read says so (the list stays)", async () => {
    answer({ git_compare_files: worktreeList(), git_compare_file: new Error("파일을 읽지 못했습니다") });
    await mount({ kind: "worktree" });
    expect(host.querySelector(".diff-view [role=alert]")?.textContent).toContain("파일을 읽지 못했습니다");
    expect(rows()).toHaveLength(3);
  });

  it("↻ re-lists; a failed refresh keeps the list it had and says why", async () => {
    let fail = false;
    answer({
      git_compare_files: () => (fail ? new Error("잠시 실패") : worktreeList()),
      git_compare_file: { left: text("a\n"), right: text("b\n") },
    });
    await mount({ kind: "worktree" });
    fail = true;
    await act(async () => button("목록 새로고침").click());
    await flush();
    expect(calls("git_compare_files")).toHaveLength(2);
    expect(rows()).toHaveLength(3);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("잠시 실패");
  });
});
