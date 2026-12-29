import { expect, it } from "vitest";
import { openArgs } from "../state/claudeTermParams";
import { openPast, type PastSession } from "./openPast";

// 저장소 /repo의 worktree에서 시작한 세션.
const session: PastSession = {
  uuid: "aaaaaaaa-1111-2222-3333-444444444444",
  title: "시킨 일",
  cwd: "/elsewhere/feature",
  modified: 1_798_447_511,
  blocked: null,
};

it("이어서 열면 그 세션이 시작된 폴더에서 열린다", () => {
  const step = openPast(session, { kind: "free" });
  expect(step).toMatchObject({ kind: "resume", uuid: session.uuid, project: "/elsewhere/feature" });
  // 탭이 claude를 띄우는 폴더.
  if (step.kind === "resume") expect(openArgs(step, step.project).cwd).toBe("/elsewhere/feature");
});

it("앱이 지금 열어 둔 세션이면 그 탭으로 간다", () => {
  // 탭의 프로젝트는 시작한 폴더와 다를 수 있다.
  const step = openPast(session, { kind: "open_in_app", project: "/repo" });
  expect(step).toEqual({ kind: "focus", uuid: session.uuid, project: "/repo" });
});
