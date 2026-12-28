import type { RunningSession } from "../state/runningSessions";
import type { Spot } from "./layout";

/** 주점의 모험가 하나 — Claude 세션 하나. */
export interface Guest {
  /** 세션의 `session_id`. */
  id: string;
  /** 서 있거나 앉은 바닥 칸. */
  at: Spot;
  act: "walk" | "stand" | "sit";
  /** 머리 위 표시. `!`는 입력을 기다린다, `?`는 상태를 모른다. */
  mark?: "!" | "?";
}

export interface Guests {
  /** 새로 읽은 세션 목록을 따른다. */
  follow(sessions: RunningSession[]): void;
  /** 시간을 dt초 보낸다. */
  update(dt: number): void;
  /** 지금의 모험가 전부. 화면 밖을 걷는 이도 들어 있다. */
  list(): Guest[];
}

/** 세션마다 자리·자세·머리 위 표시를 정한다. 그리지 않고, 시계도 읽지 않는다. */
export function createGuests(): Guests {
  // 아직 구현하지 않았다.
  return { follow() {}, update() {}, list: () => [] };
}
