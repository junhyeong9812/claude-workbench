import { describe, expect, it } from "vitest";
import { changeId, reviewPanelId, type ReviewScope } from "./reviewScope";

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
