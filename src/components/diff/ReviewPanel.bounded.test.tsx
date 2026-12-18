/**
 * Review tab — the fetches stay bounded and an answer never lands on the wrong
 * thing (spec §9 T03 "선택한 파일만 내용을 가져온다", §2 "변경 식별의 안정성" ·
 * "무음 유실 금지"; `state/autoFetch` contract 1: the auto-fetch lock is the
 * attempt, keyed by the address).
 *
 * These checks move the axes that really move in the app: the params/scope
 * object is rebuilt on every render (an old layout's commit tab builds it
 * inline), answers arrive out of order, the list can come back empty / failed /
 * identical, and the panel's scope can change under a mounted view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { IDockviewPanelProps } from "dockview-react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { ReviewPanel } from "./ReviewPanel";
import { DiffPanel, type DiffParams } from "../DiffPanel";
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
const A = "a".repeat(40);
const B = "b".repeat(40);
const text = (t: string) => ({ kind: "text" as const, text: t });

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

const flush = (n = 20) =>
  act(async () => {
    for (let i = 0; i < n; i++) await Promise.resolve();
  });

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);
const rows = () => [...host.querySelectorAll<HTMLElement>(".diff-review-file")];
const rowNames = () => rows().map((r) => r.querySelector(".diff-review-file-name")?.textContent);
const reviewMsg = () => host.querySelector(".diff-review-msg")?.textContent ?? "";
const viewMsg = () => host.querySelector(".diff-view-msg")?.textContent ?? "";
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
  )!;

/** A fresh props object each call — the scope object is NOT the same reference. */
const props = (scope: ReviewScope, cwd = "/r") =>
  ({ params: { kind: "review", cwd, scope: { ...scope } }, api: {} }) as unknown as IDockviewPanelProps<ReviewParams>;

async function show(scope: ReviewScope, cwd = "/r") {
  await act(async () => root.render(<ReviewPanel {...props(scope, cwd)} />));
  await flush();
}

const files = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ path: `f${String(i).padStart(3, "0")}.ts`, old_path: null, status: "M" }));
const list = (fs: ReturnType<typeof files>) => ({ left: HEAD, right: { kind: "worktree" }, base_ref: null, files: fs });

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("lazy reading is bounded — only the shown file's sides are read", () => {
  it("a list of 200 files reads one file's sides on open, and one more per file picked", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") return list(files(200));
      if (cmd === "git_compare_file") return { left: text("a\n"), right: text("b\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await show({ kind: "worktree" });
    expect(rows()).toHaveLength(200);
    expect(calls("git_compare_file").map((c) => c.path)).toEqual(["f000.ts"]);
    await act(async () => rows()[150].click());
    await flush();
    expect(calls("git_compare_file").map((c) => c.path)).toEqual(["f000.ts", "f150.ts"]);
    expect(calls("git_compare_files")).toHaveLength(1);
  });

  it("re-rendering with a rebuilt scope object reads neither the list nor the file again", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") return list(files(3));
      if (cmd === "git_compare_file") return { left: text("a\n"), right: text("b\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await show({ kind: "worktree" });
    for (let i = 0; i < 5; i++) await show({ kind: "worktree" });
    expect(calls("git_compare_files")).toHaveLength(1);
    expect(calls("git_compare_file")).toHaveLength(1);
  });

  it("an old layout's commit-diff tab, re-rendered (scope built inline each time), lists once", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") return { left: PARENT, right: { kind: "commit", hash: A }, base_ref: null, files: files(2) };
      if (cmd === "git_commit_message") return "subject";
      if (cmd === "git_compare_file") return { left: text("a\n"), right: text("b\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    const old = () =>
      ({ params: { kind: "diff", cwd: "/r", hash: A, title: "diff" }, api: {} }) as unknown as IDockviewPanelProps<DiffParams>;
    for (let i = 0; i < 4; i++) {
      await act(async () => root.render(<DiffPanel {...old()} />));
      await flush();
    }
    expect(calls("git_compare_files")).toHaveLength(1);
    expect(calls("git_commit_message")).toHaveLength(1);
    expect(calls("git_compare_file")).toHaveLength(1);
  });
});

describe("the list is read again only on a button — empty / failed / identical answers do not refire", () => {
  for (const [label, answerList] of [
    ["an empty answer", () => list([])],
    ["a failed answer", () => Promise.reject("boom")],
  ] as const) {
    it(`${label}: re-renders and time do not list again`, async () => {
      invoke.mockImplementation(async (cmd: string) => {
        if (cmd === "git_compare_files") return answerList();
        throw new Error(`unexpected ${cmd}`);
      });
      await show({ kind: "worktree" });
      for (let i = 0; i < 3; i++) await show({ kind: "worktree" });
      await flush(50);
      expect(calls("git_compare_files")).toHaveLength(1);
    });
  }

  it("↻ with the same list again: exactly one more list, then nothing on its own", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") return list(files(3));
      if (cmd === "git_compare_file") return { left: text("a\n"), right: text("b\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await show({ kind: "worktree" });
    await act(async () => button("목록 새로고침").click());
    await flush(50);
    for (let i = 0; i < 3; i++) await show({ kind: "worktree" });
    expect(calls("git_compare_files")).toHaveLength(2);
    expect(rows()).toHaveLength(3);
  });

  it("다시 시도 issues a real list request on every press, until one succeeds", async () => {
    let n = 0;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") {
        n += 1;
        if (n === 1) throw "첫 실패";
        if (n === 2) throw "두 번째 실패";
        return list(files(1));
      }
      if (cmd === "git_compare_file") return { left: text("a\n"), right: text("b\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await show({ kind: "worktree" });
    expect(host.querySelector("[role=alert]")?.textContent).toContain("첫 실패");
    await act(async () => button("다시 시도").click());
    await flush();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("두 번째 실패");
    await act(async () => button("다시 시도").click());
    await flush();
    expect(calls("git_compare_files")).toHaveLength(3);
    expect(rowNames()).toEqual(["f000.ts"]);
    expect(host.querySelector("[role=alert]")).toBeNull();
  });
});

describe("a late answer never paints over what is shown now", () => {
  it("walking files fast: the earlier file's late sides do not replace the current file's", async () => {
    const pending = new Map<string, ReturnType<typeof deferred<unknown>>>();
    invoke.mockImplementation((cmd: string, args: { path: string }) => {
      if (cmd === "git_compare_files") return Promise.resolve(list(files(3)));
      if (cmd === "git_compare_file") {
        const d = deferred<unknown>();
        pending.set(args.path, d);
        return d.promise;
      }
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    await show({ kind: "worktree" });
    await act(async () => rows()[1].click());
    await act(async () => rows()[2].click());
    await flush();
    expect(rowNames()[2]).toBe("f002.ts");
    // The earlier file answers first while the current one is still loading —
    // the view keeps saying it is loading, it does not show the earlier file.
    await act(async () => pending.get("f001.ts")!.resolve({ left: text("x"), right: { kind: "binary", size: 10 } }));
    await flush();
    expect(viewMsg()).toBe("불러오는 중…");
    // The current file answers.
    await act(async () => pending.get("f002.ts")!.resolve({ left: { kind: "absent" }, right: text("") }));
    await flush();
    expect(viewMsg()).toBe("새 파일 — 내용이 비어 있습니다");
    // The very first file answers last — still the current file's message.
    await act(async () => pending.get("f000.ts")!.resolve({ left: text("x"), right: { kind: "binary", size: 10 } }));
    await flush();
    expect(viewMsg()).toBe("새 파일 — 내용이 비어 있습니다");
  });

  it("a late failure of an earlier file is not shown on the current file", async () => {
    const pending = new Map<string, ReturnType<typeof deferred<unknown>>>();
    invoke.mockImplementation((cmd: string, args: { path: string }) => {
      if (cmd === "git_compare_files") return Promise.resolve(list(files(2)));
      if (cmd === "git_compare_file") {
        const d = deferred<unknown>();
        pending.set(args.path, d);
        return d.promise;
      }
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    await show({ kind: "worktree" });
    await act(async () => rows()[1].click());
    await act(async () => pending.get("f001.ts")!.resolve({ left: { kind: "absent" }, right: text("") }));
    await act(async () => pending.get("f000.ts")!.reject("앞 파일 실패"));
    await flush();
    expect(host.querySelector(".diff-view [role=alert]")).toBeNull();
    expect(viewMsg()).toBe("새 파일 — 내용이 비어 있습니다");
  });

  it("the scope changes under the view: the old scope's late list does not show in the new one", async () => {
    const lists = new Map<string, ReturnType<typeof deferred<unknown>>>();
    invoke.mockImplementation((cmd: string, args: { target: { hash?: string } }) => {
      if (cmd === "git_compare_files") {
        const d = deferred<unknown>();
        lists.set(args.target.hash!, d);
        return d.promise;
      }
      if (cmd === "git_commit_message") return Promise.resolve("s");
      if (cmd === "git_compare_file") return Promise.resolve({ left: text("a\n"), right: text("b\n") });
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    await show({ kind: "commit", hash: A });
    await show({ kind: "commit", hash: B });
    expect(calls("git_compare_files").map((c) => c.target)).toEqual([
      { kind: "commit", hash: A },
      { kind: "commit", hash: B },
    ]);
    const commitList = (hash: string, names: string[]) => ({
      left: PARENT,
      right: { kind: "commit", hash },
      base_ref: null,
      files: names.map((path) => ({ path, old_path: null, status: "M" })),
    });
    await act(async () => lists.get(B)!.resolve(commitList(B, ["b-only.ts"])));
    await flush();
    await act(async () => lists.get(A)!.resolve(commitList(A, ["a-only.ts", "a2.ts"])));
    await flush();
    expect(rowNames()).toEqual(["b-only.ts"]);
    expect(host.querySelector(".diff-review-title")?.textContent).toContain(B.slice(0, 8));
    // The file read is pinned to the new scope's sides.
    const last = calls("git_compare_file").slice(-1)[0];
    expect(last).toMatchObject({ path: "b-only.ts", right: { kind: "commit", hash: B } });
    expect(calls("git_compare_file").some((c) => c.path === "a-only.ts")).toBe(false);
  });

  it("the old scope's late failure does not put an error on the new scope", async () => {
    const lists = new Map<string, ReturnType<typeof deferred<unknown>>>();
    invoke.mockImplementation((cmd: string, args: { target: { hash?: string } }) => {
      if (cmd === "git_compare_files") {
        const d = deferred<unknown>();
        lists.set(args.target.hash!, d);
        return d.promise;
      }
      if (cmd === "git_commit_message") return Promise.resolve("s");
      if (cmd === "git_compare_file") return Promise.resolve({ left: text("a\n"), right: text("b\n") });
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    await show({ kind: "commit", hash: A });
    await show({ kind: "commit", hash: B });
    await act(async () =>
      lists.get(B)!.resolve({ left: PARENT, right: { kind: "commit", hash: B }, base_ref: null, files: files(1) }),
    );
    await act(async () => lists.get(A)!.reject("A 는 없습니다"));
    await flush();
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(rowNames()).toEqual(["f000.ts"]);
  });
});

describe("every scope says its own 'nothing changed' sentence", () => {
  it("an empty commit says the commit changed no file", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") return { left: PARENT, right: { kind: "commit", hash: A }, base_ref: null, files: [] };
      if (cmd === "git_commit_message") return "empty";
      throw new Error(`unexpected ${cmd}`);
    });
    await show({ kind: "commit", hash: A });
    expect(reviewMsg()).toBe("변경 없음 — 이 커밋이 바꾼 파일이 없습니다");
    expect(calls("git_compare_file")).toHaveLength(0);
  });

  it("an empty branch range with no base named in the answer still says it is empty", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") return { left: HEAD, right: HEAD, base_ref: null, files: [] };
      throw new Error(`unexpected ${cmd}`);
    });
    await show({ kind: "branch" });
    expect(reviewMsg()).toBe("변경 없음 — 기준 브랜치 대비 바뀐 파일이 없습니다");
  });
});
