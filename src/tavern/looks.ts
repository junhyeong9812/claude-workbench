import type { Job } from "./cast/adventurer";
import type { Species } from "./cast/pet";
import type { Role } from "./roles";

/** 프로젝트 하나에서 고른 겉모습: 캐릭터와, 역할마다의 동물. 고르지 않은 칸은 없고, 그 칸은 기본 모습이다. */
export type Look = { job?: Job } & Partial<Record<Role, Species>>;

/** 프로젝트(세션의 `repo`)에서 고른 겉모습. 저장된 값 가운데 쓸 수 없는 칸은 고르지 않은 것으로 본다. */
export function lookOf(_repo: string): Look {
  return {}; // 아직 만들지 않았다(T06)
}

/** 그 프로젝트의 겉모습을 통째로 바꾸고 이 PC에 저장한다. `{}`이면 기본으로 되돌린다. */
export function chooseLook(_repo: string, _look: Look): void {
  // 아직 만들지 않았다(T06)
}
