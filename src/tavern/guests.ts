import type { RunningSession } from "../state/runningSessions";
import type { SeatCount, Spot } from "./layout";

export type Job = "mage" | "knight" | "archer" | "dwarf" | "bard" | "cleric";

/** 주점의 모험가 하나 — Claude 세션 하나. */
export interface Guest {
  /** 세션의 `session_id`. */
  id: string;
  /** 서 있거나 앉은 바닥 칸. */
  at: Spot;
  act: "walk" | "stand" | "sit";
  /** 머리 위 표시. `!`는 입력을 기다린다, `?`는 상태를 모른다. */
  mark?: "!" | "?";
  job: Job;
}

/** 프로젝트가 쓰는 테이블 하나. */
export interface Table {
  /** 프로젝트 — 세션의 `repo`. */
  repo: string;
  seats: SeatCount;
  /** 자리 수를 넘은 세션의 수. */
  extra: number;
}

export interface Guests {
  /** 새로 읽은 세션 목록을 따른다. */
  follow(sessions: RunningSession[]): void;
  /** 시간을 dt초 보낸다. */
  update(dt: number): void;
  /** 지금의 모험가 전부. 화면 밖을 걷는 이도 들어 있다. 의자가 없어 앉지 못한 이는 없다. */
  list(): Guest[];
  /** `TABLES`와 같은 차례의 테이블 넷. 아무도 쓰지 않으면 null. */
  tables(): (Table | null)[];
}

/** 세션마다 자리·자세·머리 위 표시를 정한다. 그리지 않고, 시계도 읽지 않는다. */
export function createGuests(): Guests {
  // 아직 구현하지 않았다.
  return { follow() {}, update() {}, list: () => [], tables: () => [] };
}
