import { describe, expect, it } from "vitest";
import { diffPanelId } from "./store";

describe("diffPanelId — one dock panel per distinct diff", () => {
  it("keeps the existing formats (the 🤖리뷰 button refers to the commit one)", () => {
    expect(diffPanelId({ title: "t", cwd: "/r", hash: "abc" })).toBe("diff:/r:abc");
    expect(diffPanelId({ title: "t", cwd: "/r", path: "a.ts", staged: true })).toBe("diff:/r:a.ts:1");
    expect(diffPanelId({ title: "t", cwd: "/r", path: "a.ts", staged: false })).toBe("diff:/r:a.ts:0");
    expect(diffPanelId({ title: "t", cwd: "/r", path: "a.ts" })).toBe("diff:/r:a.ts:0");
  });

  it("a conflicted file's diff is a different panel from the same path's unstaged diff", () => {
    const conflict = diffPanelId({ title: "t", cwd: "/r", path: "a.ts", staged: false, conflict: true });
    expect(conflict).not.toBe(diffPanelId({ title: "t", cwd: "/r", path: "a.ts", staged: false }));
    expect(conflict).toBe("diff:/r:a.ts:conflict");
  });
});
