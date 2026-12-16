/**
 * The line diff view and its two callers (Git panel file diff, commit file view).
 *
 * jsdom has no layout, so CodeMirror's drawing is not what is checked here —
 * the checks are OUR code's branches: what the view says instead of drawing
 * (missing / binary / too large / failed / unchanged), the layout toggle and its
 * memory, and exactly which sides each caller asks the backend for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { IDockviewPanelProps } from "dockview-react";
import { EditorView } from "@codemirror/view";
import { getChunks } from "@codemirror/merge";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { DiffView, diffContent, selectionOf } from "./DiffView";
import { EditorState } from "@codemirror/state";
import type { DiffSelection } from "./changeReference";
import type { ComparePair } from "./compare";
import { DIFF_MAX_LINES } from "./lineDiff";
import { DiffPanel, type DiffParams } from "../DiffPanel";
import { CommitFileView } from "../CommitFileView";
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

const text = (t: string) => ({ kind: "text" as const, text: t });
const ABSENT = { kind: "absent" as const };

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

const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
});

async function render(node: React.ReactNode) {
  await act(async () => root.render(node));
  await flush();
}

const msg = () => host.querySelector(".diff-view-msg")?.textContent ?? "";
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
  )!;

// ---- what the view shows instead of a diff ----

describe("diffContent — never an empty diff in place of something it could not compare", () => {
  it("a missing left side is a new file compared against nothing", () => {
    expect(diffContent({ left: ABSENT, right: text("a\n") })).toEqual({
      kind: "draw",
      left: "",
      right: "a\n",
      note: "새 파일",
    });
  });

  it("a missing right side is a deleted file", () => {
    const c = diffContent({ left: text("a\n"), right: ABSENT });
    expect(c).toMatchObject({ kind: "draw", left: "a\n", right: "", note: "삭제된 파일" });
  });

  it("a binary side says binary, with its size", () => {
    const c = diffContent({ left: text("a"), right: { kind: "binary", size: 2048 } });
    expect(c.kind).toBe("message");
    expect(c.kind === "message" && c.text).toMatch(/이진 파일.*이진 2\.0KB/);
  });

  it("a side over the limit says so, with size and limit — 'at least' when the size is a lower bound", () => {
    const exact = diffContent({ left: ABSENT, right: { kind: "too_large", size: 6_000_000, limit: 5_242_880 } });
    expect(exact.kind === "message" && exact.text).toMatch(/너무 커서 불러오지 않았습니다.*5\.7MB \(상한 5\.0MB\)/);
    expect(exact.kind === "message" && exact.text).not.toContain("이상");
    const lower = diffContent({ left: ABSENT, right: { kind: "too_large", size: 5_242_881, limit: 5_242_880 } });
    expect(lower.kind === "message" && lower.text).toContain("5.0MB 이상");
  });

  it("equal sides say 'no change' instead of an empty diff", () => {
    expect(diffContent({ left: text("x\n"), right: text("x\n") })).toEqual({
      kind: "message",
      text: "변경 없음 — 두 쪽 내용이 같습니다",
    });
  });

  it("sides that differ only in line endings say so (the editor would draw no change)", () => {
    const c = diffContent({ left: text("a\r\nb\r\n"), right: text("a\nb\n") });
    expect(c).toEqual({ kind: "message", text: "줄 끝(CRLF/LF)만 다릅니다 — 내용은 같습니다" });
    const back = diffContent({ left: text("a\nb"), right: text("a\r\nb") });
    expect(back.kind === "message" && back.text).toContain("줄 끝(CRLF/LF)만 다릅니다");
  });

  it("a content change together with a line-ending change is drawn, noting the endings", () => {
    const c = diffContent({ left: text("a\r\nb\r\n"), right: text("a\nB\n") });
    expect(c).toMatchObject({ kind: "draw", note: "줄 끝(CRLF/LF)도 바뀌었습니다" });
    // Same endings on both sides: no such note.
    expect(diffContent({ left: text("a\r\nb\r\n"), right: text("a\r\nB\r\n") })).toMatchObject({ note: null });
  });

  it("an empty new file says it is empty", () => {
    const c = diffContent({ left: ABSENT, right: text("") });
    expect(c).toEqual({ kind: "message", text: "새 파일 — 내용이 비어 있습니다" });
  });

  it("over the drawing cap it says it does not draw, with line counts", () => {
    const big = "x\n".repeat(DIFF_MAX_LINES + 1);
    const c = diffContent({ left: text("x\n"), right: text(big) });
    expect(c.kind === "message" && c.text).toMatch(/너무 커서 비교를 그리지 않습니다.*30,001줄.*상한 30,000줄/);
  });
});

// ---- the view ----

describe("DiffView", () => {
  const pair: ComparePair = {
    left: text("a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n"),
    right: text("a\nB\nc\nd\ne\nf\ng\nh\nI\nj\n"),
  };

  it("draws one column by default and remembers a switch to two sides", async () => {
    await render(<DiffView path="x.ts" pair={pair} error={null} onRefresh={() => {}} />);
    const body = host.querySelector(".diff-view-body")!;
    expect(body.getAttribute("data-layout")).toBe("unified");
    expect(body.querySelector(".cm-mergeView")).toBeNull();
    expect(body.querySelector(".cm-editor")).not.toBeNull();

    await act(async () => button("좌우").click());
    expect(host.querySelector(".diff-view-body")!.getAttribute("data-layout")).toBe("split");
    expect(host.querySelector(".cm-mergeView")).not.toBeNull();
    expect(useAppStore.getState().diffLayout).toBe("split");
    expect(localStorage.getItem("diffLayout")).toBe("split");

    // A new view (another file / a reopened tab) starts in the remembered layout.
    act(() => root.unmount());
    root = createRoot(host);
    await render(<DiffView path="y.ts" pair={pair} error={null} onRefresh={() => {}} />);
    expect(host.querySelector(".cm-mergeView")).not.toBeNull();

    await act(async () => button("한 줄").click());
    expect(host.querySelector(".cm-mergeView")).toBeNull();
    expect(localStorage.getItem("diffLayout")).toBe("unified");
  });

  it("next / previous change move to the changed lines", async () => {
    await render(<DiffView path="x.txt" pair={pair} error={null} onRefresh={() => {}} />);
    const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!;
    const line = () => view.state.doc.lineAt(view.state.selection.main.head).number;
    await act(async () => button("다음 변경").click());
    expect(line()).toBe(2);
    await act(async () => button("다음 변경").click());
    expect(line()).toBe(9);
    await act(async () => button("이전 변경").click());
    expect(line()).toBe(2);
  });

  it("scattered edits in a long file are separate changes in both layouts (line diff wired in)", async () => {
    // Same lines as lineDiff.test — the package's own diff lumps these into one chunk.
    let x = 1;
    const a = Array.from({ length: 400 }, (_, i) => {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      return `line ${i} value ${x % 1000} lorem ipsum dolor sit amet ${x}`;
    });
    const b = a.slice();
    for (let j = 0; j < 6; j++) b[Math.floor((j + 0.5) * (400 / 6))] += " x";
    const p = { left: text(a.join("\n")), right: text(b.join("\n")) };
    await render(<DiffView path="x.txt" pair={p} error={null} onRefresh={() => {}} />);
    const first = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!;
    expect(getChunks(first.state)?.chunks).toHaveLength(6);
    await act(async () => button("좌우").click());
    const editors = host.querySelectorAll(".cm-mergeView .cm-editor");
    const right = EditorView.findFromDOM(editors[1] as HTMLElement)!;
    expect(getChunks(right.state)?.chunks).toHaveLength(6);
  });

  it("shows a new file's note and draws it", async () => {
    await render(<DiffView path="n.ts" pair={{ left: ABSENT, right: text("n\n") }} error={null} onRefresh={() => {}} />);
    expect(host.querySelector(".diff-view-note")?.textContent).toBe("새 파일");
    expect(host.querySelector(".cm-editor")).not.toBeNull();
  });

  it("a failed fetch shows the error and a retry, not an empty diff", async () => {
    const onRefresh = vi.fn();
    await render(<DiffView path="x.ts" pair={null} error="git 저장소가 아닙니다" onRefresh={onRefresh} />);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("git 저장소가 아닙니다");
    expect(host.querySelector(".cm-editor")).toBeNull();
    await act(async () => button("다시 시도").click());
    await act(async () => button("새로고침").click());
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it("binary / too large / unchanged are sentences, with no editor", async () => {
    for (const p of [
      { left: text("a"), right: { kind: "binary" as const, size: 10 } },
      { left: ABSENT, right: { kind: "too_large" as const, size: 9, limit: 8 } },
      { left: text("same"), right: text("same") },
    ]) {
      await render(<DiffView path="x" pair={p} error={null} onRefresh={() => {}} />);
      expect(msg()).not.toBe("");
      expect(host.querySelector(".cm-editor")).toBeNull();
    }
  });

  it("says it is loading while there is no answer yet", async () => {
    await render(<DiffView path="x" pair={null} error={null} onRefresh={() => {}} />);
    expect(msg()).toBe("불러오는 중…");
  });
});

// ---- what each caller asks the backend for ----

const HEAD = { kind: "commit", hash: "h".repeat(40) };

function panel(params: DiffParams) {
  return { params, api: {} } as unknown as IDockviewPanelProps<DiffParams>;
}

/** invoke() answers by command name. */
function answer(map: Record<string, unknown>) {
  invoke.mockImplementation(async (cmd: string) => {
    if (!(cmd in map)) throw new Error(`unexpected ${cmd}`);
    const v = map[cmd];
    if (v instanceof Error) throw v.message;
    return v;
  });
}
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);

describe("Git panel file diff — keeps staged / unstaged apart", () => {

  it("unstaged = index ↔ working tree", async () => {
    answer({ git_compare_file: { left: text("a\n"), right: text("b\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "src/a.ts", staged: false, title: "a.ts" })} />);
    expect(calls("git_compare_files")).toHaveLength(0);
    expect(calls("git_compare_file")).toEqual([
      { cwd: "/r", left: { kind: "index" }, right: { kind: "worktree" }, path: "src/a.ts", oldPath: null },
    ]);
    expect(host.querySelector(".cm-editor")).not.toBeNull();
  });

  it("staged = HEAD ↔ index, with HEAD read alone (not the whole change list)", async () => {
    answer({ git_compare_head: HEAD, git_compare_file: { left: text("a\n"), right: text("b\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "a.ts", staged: true })} />);
    expect(calls("git_compare_files")).toHaveLength(0);
    expect(calls("git_compare_head")).toEqual([{ cwd: "/r" }]);
    expect(calls("git_compare_file")).toEqual([
      { cwd: "/r", left: HEAD, right: { kind: "index" }, path: "a.ts", oldPath: null },
    ]);
  });

  it("staged with no commit yet compares nothing ↔ index (a new file)", async () => {
    answer({ git_compare_head: ABSENT, git_compare_file: { left: ABSENT, right: text("s\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "s.txt", staged: true })} />);
    expect(calls("git_compare_file")[0]).toMatchObject({ left: ABSENT, right: { kind: "index" } });
    expect(host.querySelector(".diff-view-note")?.textContent).toBe("새 파일");
  });

  it("a conflicted file = HEAD ↔ working tree (the index has no single content)", async () => {
    answer({ git_compare_head: HEAD, git_compare_file: { left: text("a\n"), right: text("<<<<<<<\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "c.ts", staged: false, conflict: true })} />);
    expect(calls("git_compare_files")).toHaveLength(0);
    expect(calls("git_compare_file")).toEqual([
      { cwd: "/r", left: HEAD, right: { kind: "worktree" }, path: "c.ts", oldPath: null },
    ]);
  });

  it("a failed comparison is shown, and ↻ asks again", async () => {
    answer({ git_compare_file: new Error("병합 충돌 중인 파일이라 인덱스에 하나로 정해진 내용이 없습니다: c.ts") });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "c.ts", staged: false })} />);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("병합 충돌");
    await act(async () => button("새로고침").click());
    await flush();
    expect(calls("git_compare_file")).toHaveLength(2);
  });

  it("an old saved layout's commit-diff tab (hash) reopens as that commit's review", async () => {
    answer({
      git_compare_files: { left: ABSENT, right: HEAD, base_ref: null, files: [{ path: "a.ts", old_path: null, status: "A" }] },
      git_commit_message: "첫 커밋",
      git_compare_file: { left: ABSENT, right: text("a\n") },
    });
    await render(<DiffPanel {...panel({ kind: "diff", cwd: "/r", hash: "abc", title: "diff abc" })} />);
    expect(calls("git_compare_files")).toEqual([{ cwd: "/r", target: { kind: "commit", hash: "abc" } }]);
    expect(host.querySelector(".diff-review-title")?.textContent).toBe("커밋 abc 첫 커밋");
    expect(calls("git_compare_file")).toHaveLength(1);
  });

  it("an old commit-diff tab whose commit is gone says why, with retry", async () => {
    answer({ git_compare_files: new Error("커밋을 찾을 수 없습니다: abc") });
    await render(<DiffPanel {...panel({ kind: "diff", cwd: "/r", hash: "abc" })} />);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("커밋을 찾을 수 없습니다");
    expect(button("다시 시도")).toBeTruthy();
  });

  it("a tab with neither a file nor a commit says it cannot reopen (no blank panel)", async () => {
    answer({});
    await render(<DiffPanel {...panel({ kind: "diff", title: "x" })} />);
    expect(host.textContent).toContain("다시 열 정보가 없습니다");
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("commit file view — parent ↔ commit", () => {
  const C = "c".repeat(40);
  const P = { kind: "commit", hash: "p".repeat(40) };
  const list = {
    left: P,
    right: { kind: "commit", hash: C },
    base_ref: null,
    files: [
      { path: "new.ts", old_path: "old.ts", status: "R" },
      { path: "b.ts", old_path: null, status: "M" },
    ],
  };

  it("pins the sides from the commit's list, passes a rename's old path, and lists once per commit", async () => {
    answer({ git_compare_files: list, git_compare_file: { left: text("1\n"), right: text("2\n") } });
    await render(<CommitFileView root="/r" commit={C} path="new.ts" onClose={() => {}} />);
    expect(calls("git_compare_files")).toEqual([{ cwd: "/r", target: { kind: "commit", hash: C } }]);
    expect(calls("git_compare_file")).toEqual([
      { cwd: "/r", left: P, right: { kind: "commit", hash: C }, path: "new.ts", oldPath: "old.ts" },
    ]);
    // ↑/↓ in the sidebar: another file of the same commit — no second list call.
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={() => {}} />);
    expect(calls("git_compare_files")).toHaveLength(1);
    expect(calls("git_compare_file")[1]).toMatchObject({ path: "b.ts", oldPath: null });
    expect(host.querySelector(".cm-editor")).not.toBeNull();
  });

  it("a root commit's file is new (nothing on the left)", async () => {
    answer({
      git_compare_files: { ...list, left: ABSENT, files: [{ path: "a.ts", old_path: null, status: "A" }] },
      git_compare_file: { left: ABSENT, right: text("a\n") },
    });
    await render(<CommitFileView root="/r" commit={C} path="a.ts" onClose={() => {}} />);
    expect(calls("git_compare_file")[0]).toMatchObject({ left: ABSENT });
    expect(host.querySelector(".diff-view-note")?.textContent).toBe("새 파일");
  });

  it("keeps the 원본 toggle and Esc", async () => {
    answer({
      git_compare_files: list,
      git_compare_file: { left: text("1\n"), right: text("2\n") },
      git_commit_file_content: "full text",
    });
    const onClose = vi.fn();
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={onClose} />);
    await act(async () => button("원본").click());
    await flush();
    expect(calls("git_commit_file_content")).toEqual([{ cwd: "/r", hash: C, path: "b.ts" }]);
    expect(host.querySelector(".commit-file-raw")?.textContent).toBe("full text");
    const view = host.querySelector(".commit-file-view") as HTMLElement;
    await act(async () => {
      view.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// ---- added by the T02 test worker (from the spec, not the implementation) ----

/** The doc of the (unified) editor — the right side of the drawn pair. */
const shownDoc = () => {
  const el = host.querySelector(".cm-editor") as HTMLElement | null;
  return el ? EditorView.findFromDOM(el)!.state.doc.toString() : null;
};

/** A promise whose resolution the test controls. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("drawing cap — the boundary itself", () => {
  it("exactly at the cap on both sides is drawn", () => {
    const left = "x\n".repeat(DIFF_MAX_LINES);
    const right = "x\n".repeat(DIFF_MAX_LINES - 1) + "y\n"; // same line count, last line differs
    expect(diffContent({ left: text(left), right: text(right) })).toMatchObject({ kind: "draw", note: null });
  });

  it("one line over the cap on the LEFT side is not drawn either", () => {
    const over = "x\n".repeat(DIFF_MAX_LINES + 1);
    const c = diffContent({ left: text(over), right: text("x\n") });
    expect(c.kind === "message" && c.text).toMatch(/너무 커서 비교를 그리지 않습니다.*왼쪽 30,001줄/);
  });

  it("a last line without a newline counts as a line at the cap", () => {
    const over = "x\n".repeat(DIFF_MAX_LINES) + "tail";
    expect(diffContent({ left: text("x\n"), right: text(over) }).kind).toBe("message");
  });
});

describe("layout memory — a fresh app start reads the saved choice", () => {
  it("the store starts from the saved layout, and anything else is one column", async () => {
    localStorage.setItem("diffLayout", "split");
    vi.resetModules();
    const fresh = await import("../../state/store");
    expect(fresh.useAppStore.getState().diffLayout).toBe("split");

    localStorage.setItem("diffLayout", "garbage");
    vi.resetModules();
    const again = await import("../../state/store");
    expect(again.useAppStore.getState().diffLayout).toBe("unified");

    localStorage.removeItem("diffLayout");
    vi.resetModules();
    const none = await import("../../state/store");
    expect(none.useAppStore.getState().diffLayout).toBe("unified");
  });
});

describe("late answers never paint over the current file", () => {
  const C = "c".repeat(40);
  const list = {
    left: { kind: "commit", hash: "p".repeat(40) },
    right: { kind: "commit", hash: C },
    base_ref: null,
    files: [
      { path: "a.ts", old_path: null, status: "M" },
      { path: "b.ts", old_path: null, status: "M" },
    ],
  };

  it("commit file view: A's slow answer arriving after switching to B is dropped", async () => {
    const slowA = deferred<unknown>();
    invoke.mockImplementation(async (cmd: string, args: { path?: string }) => {
      if (cmd === "git_compare_files") return list;
      if (cmd === "git_compare_file" && args.path === "a.ts") return slowA.promise;
      if (cmd === "git_compare_file" && args.path === "b.ts") return { left: text("b0\n"), right: text("B-NEW\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await render(<CommitFileView root="/r" commit={C} path="a.ts" onClose={() => {}} />);
    expect(msg()).toBe("불러오는 중…");
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={() => {}} />);
    expect(shownDoc()).toBe("B-NEW\n");
    await act(async () => slowA.resolve({ left: text("a0\n"), right: text("A-OLD\n") }));
    await flush();
    expect(shownDoc()).toBe("B-NEW\n");
  });

  it("commit file view: A's slow FAILURE after switching to B does not show an error on B", async () => {
    const slowA = deferred<unknown>();
    invoke.mockImplementation(async (cmd: string, args: { path?: string }) => {
      if (cmd === "git_compare_files") return list;
      if (cmd === "git_compare_file" && args.path === "a.ts") return slowA.promise;
      if (cmd === "git_compare_file") return { left: text("b0\n"), right: text("B-NEW\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await render(<CommitFileView root="/r" commit={C} path="a.ts" onClose={() => {}} />);
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={() => {}} />);
    await act(async () => slowA.reject("A 실패"));
    await flush();
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(shownDoc()).toBe("B-NEW\n");
  });

  it("git panel diff: switching file while the first answer is pending shows only the second", async () => {
    const slowA = deferred<unknown>();
    invoke.mockImplementation(async (cmd: string, args: { path?: string }) => {
      if (cmd === "git_compare_file" && args.path === "a.ts") return slowA.promise;
      if (cmd === "git_compare_file") return { left: text("b0\n"), right: text("B-NEW\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "a.ts", staged: false })} />);
    await render(<DiffPanel {...panel({ cwd: "/r", path: "b.ts", staged: false })} />);
    expect(shownDoc()).toBe("B-NEW\n");
    await act(async () => slowA.resolve({ left: text("a0\n"), right: text("A-OLD\n") }));
    await flush();
    expect(shownDoc()).toBe("B-NEW\n");
  });

  it("git panel diff: an answer started before ↻ that arrives after it is dropped", async () => {
    const first = deferred<unknown>();
    let n = 0;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd !== "git_compare_file") throw new Error(`unexpected ${cmd}`);
      n++;
      return n === 1 ? first.promise : { left: text("0\n"), right: text("FRESH\n") };
    });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "a.ts", staged: false })} />);
    await act(async () => button("새로고침").click());
    await flush();
    expect(shownDoc()).toBe("FRESH\n");
    await act(async () => first.resolve({ left: text("0\n"), right: text("STALE\n") }));
    await flush();
    expect(shownDoc()).toBe("FRESH\n");
  });
});

describe("commit file view — a failure is shown and retry really asks again", () => {
  const C = "c".repeat(40);
  const list = {
    left: { kind: "commit", hash: "p".repeat(40) },
    right: { kind: "commit", hash: C },
    base_ref: null,
    files: [{ path: "b.ts", old_path: null, status: "M" }],
  };

  it("a failed list fetch is an error with retry (not an empty diff); retry lists again and draws", async () => {
    let listCalls = 0;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "git_compare_files") {
        listCalls++;
        if (listCalls === 1) throw "커밋을 찾을 수 없습니다";
        return list;
      }
      if (cmd === "git_compare_file") return { left: text("1\n"), right: text("RETRIED\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={() => {}} />);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("커밋을 찾을 수 없습니다");
    expect(host.querySelector(".cm-editor")).toBeNull();
    await act(async () => button("다시 시도").click());
    await flush();
    expect(listCalls).toBe(2);
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(shownDoc()).toBe("RETRIED\n");
  });

  it("git panel diff: 다시 시도 (not only ↻) asks the backend again", async () => {
    let n = 0;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd !== "git_compare_file") throw new Error(`unexpected ${cmd}`);
      n++;
      if (n === 1) throw "읽기 실패";
      return { left: text("1\n"), right: text("OK\n") };
    });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "a.ts", staged: false })} />);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("읽기 실패");
    await act(async () => button("다시 시도").click());
    await flush();
    expect(n).toBe(2);
    expect(shownDoc()).toBe("OK\n");
  });
});

describe("commit file view — behaviour kept from before (spec §2)", () => {
  const C = "c".repeat(40);
  const list = {
    left: { kind: "commit", hash: "p".repeat(40) },
    right: { kind: "commit", hash: C },
    base_ref: null,
    files: [{ path: "b.ts", old_path: null, status: "M" }],
  };
  const keydown = async (el: Element, init: KeyboardEventInit) =>
    act(async () => {
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    });

  it("Ctrl+← hands focus back to the commit-files sidebar and does not close", async () => {
    answer({ git_compare_files: list, git_compare_file: { left: text("1\n"), right: text("2\n") } });
    const sidebar = document.createElement("div");
    sidebar.className = "commit-files";
    sidebar.tabIndex = 0;
    document.body.appendChild(sidebar);
    try {
      const onClose = vi.fn();
      await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={onClose} />);
      const view = host.querySelector(".commit-file-view") as HTMLElement;
      view.focus();
      await keydown(view, { key: "ArrowLeft", ctrlKey: true });
      expect(document.activeElement).toBe(sidebar);
      expect(onClose).not.toHaveBeenCalled();
      // A plain ← is not the hand-back.
      view.focus();
      await keydown(view, { key: "ArrowLeft" });
      expect(document.activeElement).toBe(view);
    } finally {
      sidebar.remove();
    }
  });

  it("Esc closes from the diff mode too, and the ✕ closes", async () => {
    answer({ git_compare_files: list, git_compare_file: { left: text("1\n"), right: text("2\n") } });
    const onClose = vi.fn();
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={onClose} />);
    await keydown(host.querySelector(".commit-file-view")!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => (host.querySelector(".commit-file-view-x") as HTMLElement).click());
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("starts in diff mode; 원본 → diff goes back to the line diff", async () => {
    answer({
      git_compare_files: list,
      git_compare_file: { left: text("1\n"), right: text("DIFF-RIGHT\n") },
      git_commit_file_content: "full text",
    });
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={() => {}} />);
    expect(calls("git_commit_file_content")).toHaveLength(0); // the diff, not the content, first
    expect(shownDoc()).toBe("DIFF-RIGHT\n");
    await act(async () => button("원본").click());
    await flush();
    expect(host.querySelector(".cm-editor")).toBeNull();
    await act(async () => button("diff").click());
    await flush();
    expect(host.querySelector(".commit-file-raw")).toBeNull();
    expect(shownDoc()).toBe("DIFF-RIGHT\n");
  });

  it("a failed 원본 fetch says why instead of a blank body", async () => {
    answer({
      git_compare_files: list,
      git_compare_file: { left: text("1\n"), right: text("2\n") },
      git_commit_file_content: new Error("경로가 이 커밋에 없습니다"),
    });
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={() => {}} />);
    await act(async () => button("원본").click());
    await flush();
    expect(host.querySelector(".commit-file-view-body")?.textContent).toContain("경로가 이 커밋에 없습니다");
  });

  it("a markdown file's 원본 renders as HTML and toggles to raw text", async () => {
    answer({
      git_compare_files: { ...list, files: [{ path: "r.md", old_path: null, status: "M" }] },
      git_compare_file: { left: text("1\n"), right: text("2\n") },
      git_commit_file_content: "# Title\n",
    });
    await render(<CommitFileView root="/r" commit={C} path="r.md" onClose={() => {}} />);
    await act(async () => button("원본").click());
    await flush();
    expect(host.querySelector(".commit-file-md h1")?.textContent).toBe("Title");
    await act(async () => button("txt").click());
    expect(host.querySelector(".commit-file-raw")?.textContent).toBe("# Title\n");
  });

  it("a different commit lists again (the list is cached per commit, not forever)", async () => {
    const D = "d".repeat(40);
    invoke.mockImplementation(async (cmd: string, args: { target?: { hash: string } }) => {
      if (cmd === "git_compare_files")
        return { ...list, right: { kind: "commit", hash: args.target!.hash } };
      if (cmd === "git_compare_file") return { left: text("1\n"), right: text("2\n") };
      throw new Error(`unexpected ${cmd}`);
    });
    await render(<CommitFileView root="/r" commit={C} path="b.ts" onClose={() => {}} />);
    await render(<CommitFileView root="/r" commit={D} path="b.ts" onClose={() => {}} />);
    expect(calls("git_compare_files")).toEqual([
      { cwd: "/r", target: { kind: "commit", hash: C } },
      { cwd: "/r", target: { kind: "commit", hash: D } },
    ]);
    expect(calls("git_compare_file")[1]).toMatchObject({ right: { kind: "commit", hash: D } });
  });
});

describe("a caller may name an absent left side (T04 — a timeline Write)", () => {
  it("the caller's words replace \"새 파일\" in the note and in the empty message; git callers keep it", () => {
    const pair: ComparePair = { left: { kind: "absent" }, right: { kind: "text", text: "x\n" } };
    expect(diffContent(pair, "이전 내용 기록 없음")).toMatchObject({ kind: "draw", note: "이전 내용 기록 없음" });
    expect(diffContent({ ...pair, right: { kind: "text", text: "" } }, "이전 내용 기록 없음")).toEqual({
      kind: "message",
      text: "이전 내용 기록 없음 — 내용이 비어 있습니다",
    });
    expect(diffContent(pair)).toMatchObject({ note: "새 파일" });
  });
});

describe("the view tells its caller what the user selected (T05)", () => {
  const pair: ComparePair = { left: text("a\nb\nc\n"), right: text("a\nB\nc\nd\n") };

  it("selectionOf: none for a bare cursor; whole lines, a trailing line start not counted", () => {
    const st = (anchor: number, head?: number) =>
      EditorState.create({ doc: "one\ntwo\nthree\n", selection: { anchor, head } });
    expect(selectionOf(st(5), "right")).toBeNull();
    expect(selectionOf(st(4, 8), "right")).toEqual({ side: "right", fromLine: 2, toLine: 2, text: "two\n" });
    expect(selectionOf(st(5, 10), "left")).toEqual({ side: "left", fromLine: 2, toLine: 3, text: "wo\nth" });
  });

  it("one column: reports the after side's lines, then null when the selection collapses", async () => {
    const seen: (DiffSelection | null)[] = [];
    await render(<DiffView path="x.txt" pair={pair} error={null} onRefresh={() => {}} onSelection={(s) => seen.push(s)} />);
    const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!;
    await act(async () => view.dispatch({ selection: { anchor: 2, head: 7 } }));
    expect(seen[seen.length - 1]).toEqual({ side: "right", fromLine: 2, toLine: 4, text: "B\nc\nd" });
    await act(async () => view.dispatch({ selection: { anchor: 1 } }));
    expect(seen[seen.length - 1]).toBeNull();
  });

  it("two sides: each editor reports its own side; switching layout drops the selection", async () => {
    useAppStore.setState({ diffLayout: "split" });
    const seen: (DiffSelection | null)[] = [];
    await render(<DiffView path="x.txt" pair={pair} error={null} onRefresh={() => {}} onSelection={(s) => seen.push(s)} />);
    const [a, b] = [...host.querySelectorAll(".cm-mergeView .cm-editor")].map(
      (e) => EditorView.findFromDOM(e as HTMLElement)!,
    );
    await act(async () => a.dispatch({ selection: { anchor: 0, head: 3 } }));
    expect(seen[seen.length - 1]).toEqual({ side: "left", fromLine: 1, toLine: 2, text: "a\nb" });
    await act(async () => b.dispatch({ selection: { anchor: 2, head: 3 } }));
    expect(seen[seen.length - 1]).toEqual({ side: "right", fromLine: 2, toLine: 2, text: "B" });
    await act(async () => button("한 줄").click());
    expect(seen[seen.length - 1]).toBeNull();
  });
});
