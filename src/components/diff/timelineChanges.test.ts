/**
 * A timeline review's rows (T04): the edit fragments a session recorded, one row
 * per fragment in time order — a Write has no prior text, a file edited twice is
 * two rows, a call without fragments is no row. And the record is read by
 * address, its "not found" said in words.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { changePair, loadChangeItems, timelineChanges, type ChangeItem } from "./timelineChanges";

const SID = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const item = (id: string, seq: number, diffs: ChangeItem["diffs"]): ChangeItem => ({
  tool_call_id: id,
  turn: 1,
  seq,
  title: id,
  diffs,
});

// The shapes the mapper records (core/src/jsonl/map/extract.rs), in the order
// the backend answers (time order, subagent edits after their spawning call).
const ITEMS: ChangeItem[] = [
  item("t-edit", 10, [{ path: "/w/a.ts", old_text: "let a = 1;\n", new_text: "let a = 2;\nlet b = 0;\n" }]),
  item("t-read", 15, []),
  item("t-write", 20, [{ path: "/w/new.md", old_text: null, new_text: "# new\nbody\n" }]),
  item("t-edit2", 30, [{ path: "/w/a.ts", old_text: "let a = 2;\n", new_text: "let a = 3;\n" }]),
  item("t-multi", 40, [
    { path: "/w/b.ts", old_text: "x", new_text: "y" },
    { path: "/w/b.ts", old_text: "p\nq\n", new_text: "" },
  ]),
];

describe("timelineChanges — rows of a timeline review", () => {
  const rows = timelineChanges(SID, ITEMS);

  it("one row per fragment, calls in the record's order, a call without fragments left out", () => {
    expect(rows.map((r) => r.key)).toEqual(["t-edit#0", "t-write#0", "t-edit2#0", "t-multi#0", "t-multi#1"]);
    expect(rows.map((r) => r.order)).toEqual([1, 2, 3, 4, 4]);
    expect(rows.find((r) => r.toolCallId === "t-read")).toBeUndefined();
  });

  it("a file edited twice stays two rows (each its own change, not merged)", () => {
    const a = rows.filter((r) => r.path === "/w/a.ts");
    expect(a.map((r) => [r.oldText, r.newText])).toEqual([
      ["let a = 1;\n", "let a = 2;\nlet b = 0;\n"],
      ["let a = 2;\n", "let a = 3;\n"],
    ]);
  });

  it("a Write has no prior text; its tool is said", () => {
    const w = rows.find((r) => r.toolCallId === "t-write")!;
    expect(w.oldText).toBeNull();
    expect(w.tool).toBe("Write");
    expect(rows.find((r) => r.toolCallId === "t-edit")!.tool).toBe("Edit");
    expect(rows.filter((r) => r.toolCallId === "t-multi").map((r) => [r.tool, r.fragment, r.fragments])).toEqual([
      ["MultiEdit", 1, 2],
      ["MultiEdit", 2, 2],
    ]);
  });

  it("each row carries its call's change id — the same for every fragment of a call", () => {
    expect(rows[0].changeId).toBe(`${SID}:t-edit`);
    expect(rows[3].changeId).toBe(rows[4].changeId);
    expect(rows[3].changeId).toBe(`${SID}:t-multi`);
  });

  it("counts the lines a fragment adds and removes", () => {
    expect(rows[0].stat).toEqual({ added: 2, removed: 1 });
    expect(rows[1].stat).toEqual({ added: 2, removed: 0 }); // Write: all its lines
    expect(rows[4].stat).toEqual({ added: 0, removed: 2 });
  });

  it("subagent items make the same rows, say whose they are, and keep the record's order", () => {
    // A subagent's records carry the parent session's id (measured 2026-12-15),
    // so its change id names the parent session too. Its seq counts its own
    // transcript (here 3 < the main call's 10) — the backend's order stands.
    const sub = timelineChanges(SID, [
      ITEMS[0],
      { ...item("t-sub", 3, [{ path: "/w/c.ts", old_text: "o", new_text: "n" }]), agent: "a9", agent_label: "구현" },
    ]);
    expect(sub.map((r) => [r.changeId, r.order, r.agent, r.agentLabel])).toEqual([
      [`${SID}:t-edit`, 1, null, null],
      [`${SID}:t-sub`, 2, "a9", "구현"],
    ]);
  });

  it("no edits → no rows", () => {
    expect(timelineChanges(SID, [item("r", 1, [])])).toEqual([]);
  });
});

describe("changePair — what the diff view compares", () => {
  it("an Edit's two strings; a Write against an absent side", () => {
    const [edit, write] = timelineChanges(SID, ITEMS);
    expect(changePair(edit)).toEqual({
      left: { kind: "text", text: "let a = 1;\n" },
      right: { kind: "text", text: "let a = 2;\nlet b = 0;\n" },
    });
    expect(changePair(write)).toEqual({ left: { kind: "absent" }, right: { kind: "text", text: "# new\nbody\n" } });
  });
});

/** Tauri rejects with the error's message string. */
const reject = (msg: string) =>
  invoke.mockImplementation(async () => {
    throw msg;
  });

describe("loadChangeItems — read by address", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("an item asks for its tool call (and the subagent's transcript when it has one)", async () => {
    invoke.mockResolvedValue({ items: [], unattributed_agents: 0 });
    await loadChangeItems("/w", { kind: "item", session: SID, toolCallId: "t1" });
    await loadChangeItems("/w", { kind: "item", session: SID, toolCallId: "t2", agent: "a9" });
    expect(invoke.mock.calls).toEqual([
      ["claude_change_items", { project: "/w", uuid: SID, agentId: null, toolCallId: "t1", turn: null }],
      ["claude_change_items", { project: "/w", uuid: SID, agentId: "a9", toolCallId: "t2", turn: null }],
    ]);
  });

  it("a turn asks for the turn number", async () => {
    invoke.mockResolvedValue({ items: [], unattributed_agents: 0 });
    await loadChangeItems("/w", { kind: "turn", session: SID, turn: 5 });
    expect(invoke.mock.calls[0]).toEqual([
      "claude_change_items",
      { project: "/w", uuid: SID, agentId: null, toolCallId: null, turn: 5 },
    ]);
  });

  it("a session record that is gone is said in words", async () => {
    reject("Session transcript not found");
    await expect(loadChangeItems("/w", { kind: "turn", session: SID, turn: 5 })).rejects.toThrow(
      "세션 기록을 찾을 수 없습니다",
    );
  });

  it("an item missing from the record is said in words", async () => {
    reject("Timeline item not found in the transcript");
    await expect(loadChangeItems("/w", { kind: "item", session: SID, toolCallId: "t" })).rejects.toThrow(
      "이 수정 항목을 세션 기록에서 찾지 못했습니다",
    );
  });

  it("subagent records that could not be read are said, with the reason", async () => {
    reject("Read subagent records: permission denied");
    await expect(loadChangeItems("/w", { kind: "turn", session: SID, turn: 5 })).rejects.toThrow(
      "서브에이전트 기록을 읽지 못했습니다 — permission denied",
    );
  });

  it("any other failure keeps its own message", async () => {
    reject("disk on fire");
    await expect(loadChangeItems("/w", { kind: "item", session: SID, toolCallId: "t" })).rejects.toThrow(
      "disk on fire",
    );
  });
});

// ---- T04 test worker ----

describe("timelineChanges — a row's change id is its address only", () => {
  it("the same call keeps its id whatever its texts, position, fragment count or agent are", () => {
    const a = timelineChanges(SID, [item("t-x", 1, [{ path: "/w/a.ts", old_text: "1", new_text: "2" }])]);
    const b = timelineChanges(SID, [
      ITEMS[0],
      ITEMS[2],
      {
        ...item("t-x", 99, [
          { path: "/w/z.ts", old_text: null, new_text: "other" },
          { path: "/w/z.ts", old_text: "p", new_text: "q" },
        ]),
        title: "renamed",
        agent: "a9",
        agent_label: "누군가",
      },
    ]);
    const idsOf = (rows: ReturnType<typeof timelineChanges>) =>
      rows.filter((r) => r.toolCallId === "t-x").map((r) => r.changeId);
    expect(idsOf(a)).toEqual([`${SID}:t-x`]);
    expect(idsOf(b)).toEqual([`${SID}:t-x`, `${SID}:t-x`]);
  });

  it("row keys are unique for distinct calls (a list key per fragment)", () => {
    const keys = timelineChanges(SID, ITEMS).map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("loadChangeItems — the other lookup failures in words", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("a turn missing from the record is said", async () => {
    reject("Turn not found in the transcript");
    await expect(loadChangeItems("/w", { kind: "turn", session: SID, turn: 2 })).rejects.toThrow(
      "이 턴을 세션 기록에서 찾지 못했습니다",
    );
  });

  it("a subagent's record that is gone is said", async () => {
    reject("Subagent transcript not found");
    await expect(loadChangeItems("/w", { kind: "item", session: SID, toolCallId: "t", agent: "a9" })).rejects.toThrow(
      "서브에이전트 기록을 찾을 수 없습니다",
    );
  });
});
