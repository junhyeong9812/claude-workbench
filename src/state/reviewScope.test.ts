import { describe, expect, it } from "vitest";
import {
  changeId,
  isTimelineScope,
  itemReview,
  relistOn,
  reviewPanelId,
  timelineReview,
  turnReview,
  turnReviewSession,
  type ReviewScope,
} from "./reviewScope";

describe("changeId — made from the address only", () => {
  it("writes the three scopes in the agreed form", () => {
    expect(changeId("/r", { kind: "worktree" })).toBe("worktree:/r");
    expect(changeId("/r", { kind: "commit", hash: "abc123" })).toBe("commit:/r:abc123");
    expect(changeId("/r", { kind: "branch" })).toBe("range:/r:@{base}..HEAD");
  });

  it("the same change keeps its id whatever else the scope object carries", () => {
    // A scope that came back from a layout or a transfer may carry extra keys;
    // only the address decides the id.
    const withExtra = { kind: "commit", hash: "abc", files: 3, at: Date.now() } as unknown as ReviewScope;
    expect(changeId("/r", withExtra)).toBe(changeId("/r", { kind: "commit", hash: "abc" }));
  });

  it("two repositories never share an id (root is part of it)", () => {
    expect(changeId("/a", { kind: "worktree" })).not.toBe(changeId("/b", { kind: "worktree" }));
    expect(changeId("/a", { kind: "commit", hash: "h" })).not.toBe(changeId("/b", { kind: "commit", hash: "h" }));
  });

  it("the branch placeholder cannot be a real ref name (git forbids '@{' in ref names)", () => {
    expect(changeId("/r", { kind: "branch" })).toContain("@{");
  });
});

describe("reviewPanelId — one review tab per change", () => {
  it("is the change id with the panel kind in front", () => {
    expect(reviewPanelId("/r", { kind: "worktree" })).toBe("review:worktree:/r");
    expect(reviewPanelId("/r", { kind: "commit", hash: "abc" })).toBe("review:commit:/r:abc");
    expect(reviewPanelId("/r", { kind: "branch" })).toBe("review:range:/r:@{base}..HEAD");
  });

  it("different scopes of one repo are different tabs", () => {
    const ids = [
      reviewPanelId("/r", { kind: "worktree" }),
      reviewPanelId("/r", { kind: "commit", hash: "a" }),
      reviewPanelId("/r", { kind: "commit", hash: "b" }),
      reviewPanelId("/r", { kind: "branch" }),
    ];
    expect(new Set(ids).size).toBe(4);
  });
});

describe("changeId — a ':' in the repository path does not make two changes share an id", () => {
  // Real commit hashes are 40 hex digits (no ':'), so the hash is always the last
  // ':'-separated part and the root is everything between the kind and it.
  const H1 = "1".repeat(40);
  const H2 = "2".repeat(40);
  const roots = ["/r", "/r:a", "/r:a:b", `/r:${H1}`, "/r:@{base}..HEAD", "worktree:/r", "/r/"];
  const scopes: ReviewScope[] = [
    { kind: "worktree" },
    { kind: "commit", hash: H1 },
    { kind: "commit", hash: H2 },
    { kind: "branch" },
  ];

  it("every (root, scope) pair gets its own id", () => {
    const seen = new Map<string, string>();
    for (const r of roots) {
      for (const s of scopes) {
        const id = changeId(r, s);
        const who = `${r} ${JSON.stringify(s)}`;
        expect(seen.get(id), `${who} collides with ${seen.get(id)}`).toBeUndefined();
        seen.set(id, who);
      }
    }
    expect(seen.size).toBe(roots.length * scopes.length);
  });

  it("the same address asked again — even rebuilt — is the same id", () => {
    for (const r of roots) {
      for (const s of scopes) expect(changeId(r, JSON.parse(JSON.stringify(s)))).toBe(changeId(r, s));
    }
  });
});

// ---- T04: timeline scopes (an edit item, a turn) ----

const SID = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

describe("changeId — a timeline change is named by its session and tool call (or turn) only", () => {
  it("writes the item and turn ids in the agreed form", () => {
    expect(changeId("/p", { kind: "item", session: SID, toolCallId: "toolu_1" })).toBe(`${SID}:toolu_1`);
    expect(changeId("/p", { kind: "turn", session: SID, turn: 7 })).toBe(`turn:${SID}:7`);
  });

  it("the same item keeps its id whatever its content, size, title or order is", () => {
    // What a timeline item carries besides its address changes (a growing turn,
    // a retitled row, another fragment count); none of it may reach the id.
    const extra = {
      kind: "item",
      session: SID,
      toolCallId: "toolu_1",
      diffs: 3,
      title: "Edit a.ts",
      seq: 42,
      text: "let a = 1;",
    } as unknown as ReviewScope;
    expect(changeId("/p", extra)).toBe(changeId("/p", { kind: "item", session: SID, toolCallId: "toolu_1" }));
    const turnExtra = { kind: "turn", session: SID, turn: 7, edits: 12 } as unknown as ReviewScope;
    expect(changeId("/p", turnExtra)).toBe(`turn:${SID}:7`);
  });

  it("where the record lives (project, subagent) is not part of the name", () => {
    const main = { kind: "item", session: SID, toolCallId: "toolu_1" } as const;
    expect(changeId("/a", main)).toBe(changeId("/b", main));
    expect(changeId("/a", { ...main, agent: "a0b1c2" })).toBe(changeId("/a", main));
  });

  it("never collides with a git scope's id or with another session's", () => {
    const ids = [
      changeId("/p", { kind: "item", session: SID, toolCallId: "t" }),
      changeId("/p", { kind: "item", session: "other", toolCallId: "t" }),
      changeId("/p", { kind: "turn", session: SID, turn: 1 }),
      changeId("/p", { kind: "turn", session: SID, turn: 2 }),
      changeId("/p", { kind: "worktree" }),
      changeId("/p", { kind: "commit", hash: "t" }),
      changeId("/p", { kind: "branch" }),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("the review tab id is the change id with the panel kind in front", () => {
    expect(reviewPanelId("/p", { kind: "turn", session: SID, turn: 3 })).toBe(`review:turn:${SID}:3`);
  });
});

describe("relistOn — timeline changes are not re-read by being shown", () => {
  it("an item is a fixed change: never re-read", () => {
    const item: ReviewScope = { kind: "item", session: SID, toolCallId: "t" };
    expect(relistOn(item, { type: "rerequest" })).toBe(false);
    expect(relistOn(item, { type: "visibility", isVisible: true })).toBe(false);
  });

  it("a turn is re-read only when asked for again (the turn in progress grows)", () => {
    const turn: ReviewScope = { kind: "turn", session: SID, turn: 2 };
    expect(relistOn(turn, { type: "rerequest" })).toBe(true);
    expect(relistOn(turn, { type: "visibility", isVisible: true })).toBe(false);
  });

  it("the git scopes keep their rules", () => {
    expect(relistOn({ kind: "worktree" }, { type: "visibility", isVisible: true })).toBe(true);
    expect(relistOn({ kind: "commit", hash: "h" }, { type: "rerequest" })).toBe(false);
  });
});

describe("timeline review requests", () => {
  const item = { session_id: SID, tool_call_id: "toolu_9", diffs: [{ path: "/w/src/a.ts" }] };

  it("an item asks for its address in the session's project, titled by its file", () => {
    expect(itemReview("/w", item)).toEqual({
      title: "diff · a.ts",
      cwd: "/w",
      scope: { kind: "item", session: SID, toolCallId: "toolu_9" },
    });
  });

  it("a subagent's item says which transcript holds it", () => {
    expect(itemReview("/w", item, "a0b1").scope).toEqual({
      kind: "item",
      session: SID,
      toolCallId: "toolu_9",
      agent: "a0b1",
    });
  });

  it("a turn asks for the session and the turn number", () => {
    expect(turnReview("/w", SID, 4)).toEqual({
      title: "diff · 턴 4",
      cwd: "/w",
      scope: { kind: "turn", session: SID, turn: 4 },
    });
    expect(timelineReview("/w", { kind: "turn", session: SID, turn: 4 })).toEqual(turnReview("/w", SID, 4));
    expect(timelineReview("/w", { kind: "item", item, agent: "x" })).toEqual(itemReview("/w", item, "x"));
  });

  it("only the timeline scopes are timeline scopes", () => {
    expect(isTimelineScope({ kind: "item", session: SID, toolCallId: "t" })).toBe(true);
    expect(isTimelineScope({ kind: "turn", session: SID, turn: 1 })).toBe(true);
    expect(isTimelineScope({ kind: "worktree" })).toBe(false);
  });

  it("a turn has an entry point only when one of its items edited a file", () => {
    const read = { session_id: SID, diffs: [] };
    const edit = { session_id: SID, diffs: [{}] };
    expect(turnReviewSession([])).toBeNull();
    expect(turnReviewSession([read, read])).toBeNull();
    expect(turnReviewSession([read, edit])).toBe(SID);
  });

  it("a turn that spawned a subagent has an entry point even without its own edit", () => {
    // A finished subagent's items are not in the payload — whether it edited is
    // learned by opening the review.
    const agentCall = { session_id: SID, diffs: [] };
    expect(turnReviewSession([agentCall], true)).toBe(SID);
    expect(turnReviewSession([agentCall], false)).toBeNull();
    expect(turnReviewSession([], true)).toBeNull(); // no item → no session to name
  });
});
