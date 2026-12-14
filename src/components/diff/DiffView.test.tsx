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

import { DiffView, diffContent } from "./DiffView";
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
  const list = (left: unknown) => ({ left, right: { kind: "worktree" }, base_ref: null, files: [] });

  it("unstaged = index ↔ working tree", async () => {
    answer({ git_compare_file: { left: text("a\n"), right: text("b\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "src/a.ts", staged: false, title: "a.ts" })} />);
    expect(calls("git_compare_files")).toHaveLength(0);
    expect(calls("git_compare_file")).toEqual([
      { cwd: "/r", left: { kind: "index" }, right: { kind: "worktree" }, path: "src/a.ts", oldPath: null },
    ]);
    expect(host.querySelector(".cm-editor")).not.toBeNull();
  });

  it("staged = HEAD (pinned) ↔ index", async () => {
    answer({ git_compare_files: list(HEAD), git_compare_file: { left: text("a\n"), right: text("b\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "a.ts", staged: true })} />);
    expect(calls("git_compare_files")).toEqual([{ cwd: "/r", target: { kind: "worktree" } }]);
    expect(calls("git_compare_file")).toEqual([
      { cwd: "/r", left: HEAD, right: { kind: "index" }, path: "a.ts", oldPath: null },
    ]);
  });

  it("staged with no commit yet compares nothing ↔ index (a new file)", async () => {
    answer({ git_compare_files: list(ABSENT), git_compare_file: { left: ABSENT, right: text("s\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "s.txt", staged: true })} />);
    expect(calls("git_compare_file")[0]).toMatchObject({ left: ABSENT, right: { kind: "index" } });
    expect(host.querySelector(".diff-view-note")?.textContent).toBe("새 파일");
  });

  it("a conflicted file = HEAD ↔ working tree (the index has no single content)", async () => {
    answer({ git_compare_files: list(HEAD), git_compare_file: { left: text("a\n"), right: text("<<<<<<<\n") } });
    await render(<DiffPanel {...panel({ cwd: "/r", path: "c.ts", staged: false, conflict: true })} />);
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

  it("a whole commit (hash) still renders git show", async () => {
    answer({ git_show: "commit abc\n+added\n" });
    await render(<DiffPanel {...panel({ cwd: "/r", hash: "abc", title: "diff abc" })} />);
    expect(calls("git_show")).toEqual([{ cwd: "/r", hash: "abc" }]);
    expect(host.querySelector(".diff-add")?.textContent).toBe("+added");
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
