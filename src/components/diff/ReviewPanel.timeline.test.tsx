/**
 * Review tab over a timeline scope (T04): one edit item, or one turn's edits,
 * read by address from the session's record. Checked here: the list is change
 * (fragment) rows with order · file · ±, the diff view gets the call's two
 * strings, the screen says it is a fragment comparison (and what a Write's side
 * is), a record that cannot be read is said, a fixed change is not re-read by
 * being shown, and a restored / transferred tab reopens from its params alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { IDockviewPanelProps } from "dockview-react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { ReviewPanel, FRAGMENT_NOTE, WRITE_NOTE, deferredView } from "./ReviewPanel";
import { REVIEW_KIND, reviewPanelId, type ReviewParams, type ReviewScope } from "../../state/reviewScope";
import { openDiffPanel } from "../../state/diffPanels";
import { isEphemeralParams } from "../../state/ephemeralPanels";
import { useAppStore } from "../../state/store";
import type { ChangeItem } from "./timelineChanges";

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const emptyRects = Object.assign([] as unknown as DOMRectList, { item: () => null });
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const ITEM: ReviewScope = { kind: "item", session: SID, toolCallId: "t-edit" };
const TURN: ReviewScope = { kind: "turn", session: SID, turn: 3 };

const edit = (id: string, seq: number, path: string, old: string | null, neu: string): ChangeItem => ({
  tool_call_id: id,
  turn: 3,
  seq,
  title: id,
  diffs: [{ path, old_text: old, new_text: neu }],
});
const TURN_ITEMS: ChangeItem[] = [
  edit("t-edit", 1, "/w/src/a.ts", "let a = 1;\n", "let a = 2;\n"),
  edit("t-write", 2, "/w/new.md", null, "# new\nbody\n"),
  edit("t-edit2", 3, "/w/src/a.ts", "let a = 2;\n", "let a = 3;\nlet b = 4;\n"),
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = NoopResizeObserver;
  invoke.mockReset();
  localStorage.clear();
  useAppStore.setState({ diffLayout: "split" });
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

/** claude_change_items answers with `v` (an Error rejects with its message, as Tauri does). */
function answer(v: ChangeItem[] | Error | (() => ChangeItem[] | Error), unattributed = 0) {
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd !== "claude_change_items") throw new Error(`unexpected ${cmd}`);
    const got = typeof v === "function" ? v() : v;
    if (got instanceof Error) throw got.message;
    return { items: got, unattributed_agents: unattributed };
  });
}
const lookups = () => invoke.mock.calls.filter((c) => c[0] === "claude_change_items").map((c) => c[1]);

type Listener = (e: { isVisible: boolean }) => void;
function fakeApi() {
  const visibility = new Set<Listener>();
  return {
    onDidVisibilityChange: (cb: Listener) => {
      visibility.add(cb);
      return { dispose: () => visibility.delete(cb) };
    },
    show: () => visibility.forEach((cb) => cb({ isVisible: true })),
  };
}

async function mount(scope: ReviewScope, api: object = {}) {
  const params: ReviewParams = { kind: REVIEW_KIND, cwd: "/w", scope };
  const props = { params, api } as unknown as IDockviewPanelProps<ReviewParams>;
  await act(async () => root.render(<ReviewPanel {...props} />));
  await flush();
}

const head = () => host.querySelector(".diff-review-title")?.textContent ?? "";
const note = () => host.querySelector(".diff-review-note")?.textContent ?? "";
const rows = () => [...host.querySelectorAll<HTMLElement>(".diff-review-file")];
const sides = () => [...host.querySelectorAll(".diff-view-body .cm-content")].map((e) => e.textContent);
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
  )!;

describe("an edit item", () => {
  it("asks the record for that tool call and shows its two strings side by side", async () => {
    answer([TURN_ITEMS[0]]);
    await mount(ITEM);
    expect(lookups()).toEqual([{ project: "/w", uuid: SID, agentId: null, toolCallId: "t-edit", turn: null }]);
    expect(head()).toBe("Edit /w/src/a.ts");
    expect(rows()).toHaveLength(1);
    expect(sides()).toEqual(["let a = 1;", "let a = 2;"]);
    // What T05 reads: the change being shown, by its id.
    expect(host.querySelector(".diff-review-view")?.getAttribute("data-change-id")).toBe(`${SID}:t-edit`);
  });

  it("says it is a fragment comparison, not the file", async () => {
    answer([TURN_ITEMS[0]]);
    await mount(ITEM);
    expect(note()).toContain(FRAGMENT_NOTE);
    expect(note()).toContain("줄 번호는 파일의 줄이 아닙니다");
    expect(note()).not.toContain(WRITE_NOTE);
  });

  it("a Write compares against an absent side and says it is the call's whole content", async () => {
    answer([TURN_ITEMS[1]]);
    await mount({ kind: "item", session: SID, toolCallId: "t-write" });
    expect(head()).toBe("Write /w/new.md");
    expect(note()).toContain(WRITE_NOTE);
    expect(sides()).toEqual(["", "# newbody"]);
  });

  it("a Write is not called a new file — the file may have existed; its prior text is just not recorded", async () => {
    answer([TURN_ITEMS[1]]);
    await mount({ kind: "item", session: SID, toolCallId: "t-write" });
    expect(host.querySelector(".diff-view-note")?.textContent).toBe("이전 내용 기록 없음");
    expect(host.textContent).not.toContain("새 파일");
  });

  it("an empty Write says its prior text is not recorded, not that a new file is empty", async () => {
    answer([edit("t-empty", 1, "/w/e.txt", null, "")]);
    await mount({ kind: "item", session: SID, toolCallId: "t-empty" });
    expect(host.querySelector(".diff-view-msg")?.textContent).toBe("이전 내용 기록 없음 — 내용이 비어 있습니다");
  });

  it("a subagent's item is read from that agent's transcript", async () => {
    answer([TURN_ITEMS[0]]);
    await mount({ ...ITEM, agent: "a0b1c2" } as ReviewScope);
    expect(lookups()[0]).toMatchObject({ agentId: "a0b1c2", toolCallId: "t-edit" });
  });

  it("an item with no fragment says so", async () => {
    answer([{ ...TURN_ITEMS[0], diffs: [] }]);
    await mount(ITEM);
    expect(host.querySelector(".diff-review-msg")?.textContent).toBe(
      "수정 조각 없음 — 이 항목은 파일을 고친 기록이 없습니다",
    );
  });
});

describe("a turn", () => {
  it("lists its edits in time order — the same file twice is two rows — with order · file · ±", async () => {
    answer(TURN_ITEMS);
    await mount(TURN);
    expect(lookups()).toEqual([{ project: "/w", uuid: SID, agentId: null, toolCallId: null, turn: 3 }]);
    expect(head()).toBe("턴 3 · 수정 3건");
    expect(host.querySelector(".diff-review-count")?.textContent).toBe("3개 조각");
    const r = rows();
    expect(r.map((e) => e.querySelector(".diff-review-order")?.textContent)).toEqual(["1", "2", "3"]);
    expect(r.map((e) => e.querySelector(".diff-review-file-name")?.textContent)).toEqual(["a.ts", "new.md", "a.ts"]);
    expect(r.map((e) => e.querySelector(".diff-review-stat")?.textContent)).toEqual(["+1−1", "+2−0", "+2−1"]);
  });

  it("moving to the next edit shows that edit's strings and its change id", async () => {
    answer(TURN_ITEMS);
    await mount(TURN);
    await act(async () => button("다음 수정").click());
    await act(async () => button("다음 수정").click());
    await flush();
    expect(sides()).toEqual(["let a = 2;", "let a = 3;let b = 4;"]);
    expect(host.querySelector(".diff-review-view")?.getAttribute("data-change-id")).toBe(`${SID}:t-edit2`);
    expect(button("다음 수정").disabled).toBe(true);
    // The rows carry their texts — moving reads nothing more.
    expect(lookups()).toHaveLength(1);
  });

  it("a subagent's edit is in the list and says whose it is", async () => {
    answer([
      TURN_ITEMS[0],
      { ...edit("a-edit", 1, "/w/src/b.ts", "x\n", "y\n"), agent: "a0b1c2d3e4", agent_label: "구현 워커" },
    ]);
    await mount(TURN);
    expect(head()).toBe("턴 3 · 수정 2건");
    const r = rows();
    expect(r.map((e) => e.querySelector(".diff-review-agent")?.textContent ?? null)).toEqual([null, "⤷ 구현 워커"]);
    expect(r[1].getAttribute("title")).toContain("서브에이전트 a0b1c2d3e4");
  });

  it("says how many subagent records it had to leave out — and nothing when none", async () => {
    answer(TURN_ITEMS, 2);
    await mount(TURN);
    // The count is session-wide and its reasons vary (no meta, a broken chain, a
    // spawning call not in this transcript) — the sentence says that, no reason.
    expect(note()).toContain("어느 턴의 것인지 알 수 없는 서브에이전트 기록 2개는 빠졌습니다");
    expect(note()).toContain("이 세션 전체에서 센 수입니다");
    expect(note()).not.toContain("meta 없음");
    answer(TURN_ITEMS, 0);
    await act(async () => button("목록 새로고침").click());
    await flush();
    expect(note()).not.toContain("빠졌습니다");
  });

  it("a turn without edits says so", async () => {
    answer([]);
    await mount(TURN);
    expect(host.querySelector(".diff-review-msg")?.textContent).toBe(
      "변경 없음 — 이 턴에는 (서브에이전트를 포함해) 파일을 고친 항목이 없습니다",
    );
  });
});

describe("nothing is lost silently", () => {
  it("a record that cannot be read is said, with retry — never an empty list", async () => {
    let gone = true;
    answer(() => (gone ? new Error("Session transcript not found") : [TURN_ITEMS[0]]));
    await mount(ITEM);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("세션 기록을 찾을 수 없습니다");
    expect(rows()).toHaveLength(0);
    await flush();
    expect(lookups()).toHaveLength(1); // a failure does not refire by itself
    gone = false;
    await act(async () => button("다시 시도").click());
    await flush();
    expect(rows()).toHaveLength(1);
  });

  it("an item no longer in the record is said", async () => {
    answer(new Error("Timeline item not found in the transcript"));
    await mount(ITEM);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("이 수정 항목을 세션 기록에서 찾지 못했습니다");
  });
});

describe("re-reading, restore and moving windows", () => {
  it("a fixed item is not re-read by being shown again", async () => {
    answer([TURN_ITEMS[0]]);
    const api = fakeApi();
    await mount(ITEM, api);
    await act(async () => api.show());
    await flush();
    expect(lookups()).toHaveLength(1);
  });

  it("a restored or transferred tab reopens from its params alone (address → record)", async () => {
    // Restore / transfer re-create the panel from the saved params; nothing
    // window-local (no numeric session id) is needed to read the record again.
    answer([TURN_ITEMS[0]]);
    const params = JSON.parse(JSON.stringify({ kind: REVIEW_KIND, cwd: "/w", scope: ITEM }));
    await mount(params.scope);
    expect(lookups()).toEqual([{ project: "/w", uuid: SID, agentId: null, toolCallId: "t-edit", turn: null }]);
    expect(rows()).toHaveLength(1);
  });

  it("is a lasting tab, not a one-shot one (layout restore keeps it, a window move carries it)", () => {
    expect(isEphemeralParams({ kind: REVIEW_KIND, cwd: "/w", scope: ITEM })).toBe(false);
    expect(isEphemeralParams({ kind: REVIEW_KIND, cwd: "/w", scope: TURN })).toBe(false);
  });
});

// ---- T04 test worker: what re-reads a timeline review, counted by backend calls ----


/** A panel api whose visibility can be fired by hand, plus the dock that holds it. */
function dockedApi(scope: ReviewScope) {
  const listeners = new Set<Listener>();
  const api = {
    setActive: vi.fn(),
    onDidVisibilityChange: (cb: Listener) => {
      listeners.add(cb);
      return { dispose: () => listeners.delete(cb) };
    },
  };
  const id = reviewPanelId("/w", scope);
  const dock = {
    activeGroup: null,
    getPanel: (q: string) => (q === id ? { id, api } : undefined),
    addPanel: vi.fn(),
  } as unknown as Parameters<typeof openDiffPanel>[0];
  return {
    api,
    visible: (isVisible: boolean) => act(async () => listeners.forEach((cb) => cb({ isVisible }))),
    askAgain: () => act(async () => openDiffPanel(dock, { title: "diff", cwd: "/w", scope })),
  };
}

describe("re-reading — a turn only when asked for again, an item never", () => {
  it("a turn tab is not re-read by being hidden and shown again", async () => {
    answer(TURN_ITEMS);
    const p = dockedApi(TURN);
    await mount(TURN, p.api);
    await p.visible(false);
    await p.visible(true);
    await flush();
    expect(lookups()).toHaveLength(1);
  });

  it("a turn tab asked for again (the turn in progress grows) reads the record again and shows the new edit", async () => {
    let items = TURN_ITEMS.slice(0, 1);
    answer(() => items);
    const p = dockedApi(TURN);
    await mount(TURN, p.api);
    expect(rows()).toHaveLength(1);
    items = TURN_ITEMS;
    await p.askAgain();
    await flush();
    expect(p.api.setActive).toHaveBeenCalledTimes(1);
    expect(lookups()).toHaveLength(2);
    expect(rows()).toHaveLength(3);
  });

  it("an item tab is read once — asked for again or shown again, no new read", async () => {
    answer([TURN_ITEMS[0]]);
    const p = dockedApi(ITEM);
    await mount(ITEM, p.api);
    await p.askAgain();
    await p.visible(false);
    await p.visible(true);
    await flush();
    expect(p.api.setActive).toHaveBeenCalledTimes(1);
    expect(lookups()).toHaveLength(1);
  });
});

describe("a turn's failures and left-out records are said", () => {
  it("a turn no longer in the record is said, with retry", async () => {
    answer(new Error("Turn not found in the transcript"));
    await mount(TURN);
    const alert = host.querySelector("[role=alert]");
    expect(alert?.textContent).toContain("이 턴을 세션 기록에서 찾지 못했습니다");
    expect(alert?.querySelector("button")?.textContent).toBe("다시 시도");
    expect(rows()).toHaveLength(0);
  });

  it("the left-out count shows even when the turn has no edit of its own to list", async () => {
    // An empty turn must not read as "nothing changed" alone when records were left out.
    answer([], 1);
    await mount(TURN);
    expect(note()).toContain("서브에이전트 기록 1개");
    expect(host.querySelector(".diff-review-msg")?.textContent).toContain("변경 없음");
  });
});

// ---- K2: a turn's answer holds bodies only up to a budget ----

describe("big edits past the turn's body budget", () => {
  const BIG: ChangeItem = {
    tool_call_id: "t-big",
    turn: 3,
    seq: 9,
    title: "Write /w/big.json",
    diffs: [],
    agent: "a0b1c2d3",
    deferred: true,
    paths: ["/w/big.json"],
    body_bytes: 6 * 1024 * 1024,
  };
  const BIG2: ChangeItem = { ...BIG, tool_call_id: "t-big2", agent: undefined, paths: ["/w/big2.json"] };
  const BIG_BODY = edit("t-big", 9, "/w/big.json", null, "{\"big\": true}\n");
  const BIG2_BODY = edit("t-big2", 10, "/w/big2.json", "a\n", "b\n");
  const BUDGET = 5 * 1024 * 1024;

  /** Turn → [edit, BIG, BIG2]; item → that call's body (or `item(id)`). */
  function answerBudget(item: (id: string) => ChangeItem[] | Error = (id) => [id === "t-big" ? BIG_BODY : BIG2_BODY]) {
    invoke.mockImplementation(async (cmd: string, args: { turn: number | null; toolCallId: string | null }) => {
      if (cmd !== "claude_change_items") throw new Error(`unexpected ${cmd}`);
      const items = args.turn != null ? [TURN_ITEMS[0], BIG, BIG2] : item(args.toolCallId!);
      if (items instanceof Error) throw items.message;
      return { items, unattributed_agents: 0, body_budget: BUDGET };
    });
  }
  const itemLookups = () => lookups().filter((a) => a.turn == null);
  const pick = (i: number) => act(async () => rows()[i].click());

  it("a deferred call is a row that says it loads when chosen — no ±, no read until then", async () => {
    answerBudget();
    await mount(TURN);
    const r = rows();
    expect(r).toHaveLength(3);
    expect(r[1].textContent).toContain("큰 수정 — 고르면 불러옵니다");
    expect(r[1].querySelector(".diff-review-stat")).toBeNull();
    expect(r[1].querySelector(".diff-review-file-name")?.textContent).toBe("big.json");
    expect(itemLookups()).toHaveLength(0);
  });

  it("choosing it reads that call by address (with its agent) once, and shows it", async () => {
    answerBudget();
    await mount(TURN);
    await pick(1);
    await flush();
    expect(itemLookups()).toEqual([{ project: "/w", uuid: SID, agentId: "a0b1c2d3", toolCallId: "t-big", turn: null }]);
    expect(sides()).toEqual(["", '{"big": true}']);
    await flush();
    expect(itemLookups()).toHaveLength(1);
  });

  it("only the chosen call's body is kept — choosing another drops it, coming back reads again", async () => {
    answerBudget();
    await mount(TURN);
    await pick(1);
    await flush();
    await pick(2);
    await flush();
    expect(sides()).toEqual(["a", "b"]);
    await pick(1);
    await flush();
    expect(itemLookups().map((a) => a.toolCallId)).toEqual(["t-big", "t-big2", "t-big"]);
  });

  it("a failed read is said with retry and is not retried by itself", async () => {
    answerBudget(() => new Error("disk on fire"));
    await mount(TURN);
    await pick(1);
    await flush();
    await flush();
    expect(itemLookups()).toHaveLength(1);
    expect(host.querySelector(".diff-review-view [role=alert]")?.textContent).toContain("disk on fire");
  });

  it("a call too big even alone says its size and the limit, and is not read again", async () => {
    answerBudget(() => [BIG]); // the item answer is still deferred
    await mount(TURN);
    await pick(1);
    await flush();
    expect(host.querySelector(".diff-review-view")?.textContent).toContain("본문이 너무 커서 불러오지 않습니다 — 6.0MB (상한 5.0MB)");
    expect(itemLookups()).toHaveLength(1);
  });

  it("an item tab over the budget says so without reading again", async () => {
    answerBudget(() => [BIG]);
    await mount({ kind: "item", session: SID, toolCallId: "t-big", agent: "a0b1c2d3" });
    expect(host.querySelector(".diff-review-view")?.textContent).toContain("본문이 너무 커서 불러오지 않습니다");
    expect(lookups()).toHaveLength(1);
  });
});

describe("a deferred row while its body is being read", () => {
  it("says it is loading — not that it is too big — until the read answers", async () => {
    const BIG: ChangeItem = {
      tool_call_id: "t-big",
      turn: 3,
      seq: 9,
      title: "Write /w/big.json",
      diffs: [],
      deferred: true,
      paths: ["/w/big.json"],
      body_bytes: 6 * 1024 * 1024,
    };
    let release: (v: unknown) => void = () => {};
    invoke.mockImplementation(async (_cmd: string, args: { turn: number | null }) => {
      if (args.turn != null) return { items: [BIG], unattributed_agents: 0, body_budget: 5 * 1024 * 1024 };
      return new Promise((r) => (release = r)); // the item read is still out
    });
    await mount(TURN);
    const view = () => host.querySelector(".diff-review-view")?.textContent ?? "";
    expect(view()).not.toContain("너무 커서");
    expect(view()).toContain("불러오는 중");
    await act(async () =>
      release({
        items: [edit("t-big", 9, "/w/big.json", null, "{}\n")],
        unattributed_agents: 0,
        body_budget: 5 * 1024 * 1024,
      }),
    );
    await flush();
    expect(view()).not.toContain("너무 커서");
    expect(sides()).toEqual(["", "{}"]);
  });
});

describe("deferredView — what a deferred row shows (pure)", () => {
  const row = { deferred: true, fragment: 1, bodyBytes: 9 } as const;
  const idle = { value: null, sig: null, error: null, loading: false, attempted: false, at: null };
  const done = (deferred: boolean) => ({ ...idle, attempted: true, value: [{ deferred, bodyBytes: 9 }] });
  it("a scope that reads bodies: not read yet or reading → loading, whatever the entry", () => {
    expect(deferredView(row, null, true).kind).toBe("loading");
    expect(deferredView(row, idle, true).kind).toBe("loading");
    expect(deferredView(row, { ...idle, loading: true, attempted: true }, true).kind).toBe("loading");
  });
  it("failed → failed; read → ready; read but still over the budget → too big", () => {
    expect(deferredView(row, { ...idle, attempted: true, error: "x" }, true).kind).toBe("failed");
    expect(deferredView(row, done(false), true).kind).toBe("ready");
    expect(deferredView(row, done(true), true)).toEqual({ kind: "tooBig", bytes: 9 });
  });
  it("a scope that does not read bodies (an item tab): a deferred row is too big", () => {
    expect(deferredView(row, null, false)).toEqual({ kind: "tooBig", bytes: 9 });
  });
});
