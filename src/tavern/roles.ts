import type { Subagent } from "../state/runningSessions";
import type { Species } from "./cast/pet";

/** 펫의 역할: 탐색, 리뷰와 검증, 구현과 그 밖. */
export type Role = "scout" | "review" | "build";
export const ROLES: Role[] = ["scout", "review", "build"];
export const ROLE_NAMES: Record<Role, string> = { scout: "탐색", review: "리뷰와 검증", build: "구현과 그 밖" };

const SPECIES: Record<Role, Species> = { scout: "fox", review: "penguin", build: "dragon" };
/** 프로젝트에서 고르지 않았을 때 역할마다 나오는 동물. */
export const speciesOf = (role: Role): Species => SPECIES[role];

const SCOUTS = ["explorer", "explore", "web-fetch", "claude-code-guide"];
/** 고치거나 만드는 일. "리뷰 지적 반영"처럼 리뷰 낱말과 함께 나오면 이쪽이 앞선다. "수정분 재점검"의 수정분은 볼 대상이라 뺀다. */
const BUILDS = /반영|수정(?!분)|고치|고침|구현|작성|쓰기|만들|보강|\b(fix|implement|write|apply)/i;
const REVIEWS = /리뷰|검토|검증|점검|확인|대조|검사|렌즈|review|verif|audit|\b(re)?check\b|\blens\b/i;

/** 거의 모든 서브에이전트가 `general-purpose`라, 종류로 가르지 못하면 설명의 낱말로 가른다. */
export function roleOf({ agent_type, description }: Pick<Subagent, "agent_type" | "description">): Role {
  if (SCOUTS.includes(agent_type.toLowerCase())) return "scout";
  return REVIEWS.test(description) && !BUILDS.test(description) ? "review" : "build";
}
