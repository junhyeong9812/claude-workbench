import { describe, expect, it } from "vitest";
import { roleOf } from "./roles";

describe("펫의 역할", () => {
  it("탐색하는 종류가 먼저고, 고치거나 만드는 낱말은 리뷰의 낱말보다 앞선다", () => {
    const roles = [
      ["explorer", "리뷰할 곳 찾기", "scout"],
      ["general-purpose", "2차 리뷰", "review"],
      ["general-purpose", "리뷰 지적 반영", "build"],
      ["general-purpose", "수정분 검증", "review"],
      ["general-purpose", "", "build"],
    ];
    expect(roles.map(([agent_type, description]) => roleOf({ agent_type, description }))).toEqual(roles.map((r) => r[2]));
  });
});
