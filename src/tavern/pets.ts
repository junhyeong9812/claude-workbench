import type { RunningSession, Subagent } from "../state/runningSessions";
import type { Guests } from "./guests";
import type { Spot } from "./layout";

/** 주점의 펫 하나 — 서브에이전트 하나. */
export interface Pet {
  /** 서브에이전트의 `agent_id`. */
  id: string;
  /** 주인인 세션의 `session_id`. */
  owner: string;
  /** 마지막으로 읽은 서브에이전트. */
  agent: Subagent;
  /** 서 있는 바닥 칸. */
  at: Spot;
  /** 두루마리를 받아 나간다 → 일한다 → 결과 꾸러미를 주인에게 가져온다 → 주인 곁에서 점검받는다. */
  stage: "out" | "work" | "back" | "check";
}

export interface Pets {
  /** 새로 읽은 세션 목록을 따른다. 같은 목록으로 `Guests.follow`를 먼저 부른다. */
  follow(sessions: RunningSession[]): void;
  /** 시간을 dt초 보낸다. `Guests.update`를 먼저 부른다. */
  update(dt: number): void;
  /** 지금의 펫 전부. 화면 밖에서 일하는 펫도 들어 있다. */
  list(): Pet[];
}

/** 서브에이전트마다 자리와 하는 일을 정한다. 주인이 있는 곳은 `guests`에서 읽는다. */
export function createPets(_guests: Pick<Guests, "list">): Pets {
  return { follow() {}, update() {}, list: () => [] };
}
