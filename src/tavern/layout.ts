// 주점의 자리 — 2:1 아이소메트릭. 바닥은 칸(a, b)으로 센다: a는 화면 오른쪽 아래로, b는 왼쪽 아래로 는다.
// 칸 (0, 0)은 두 뒷벽이 만나는 구석이다. 그림과 캐릭터가 같은 값을 쓴다.
//
// 내부 해상도 600×360: 1200×800 창에서 프로젝트 탭과 툴바(75px)를 뺀 자리가 1200×725라
// 정확히 2배(1200×720)로 찬다. 600×400은 2배가 800px이라 이 자리에 들어가지 않는다.
export const VIEW = { w: 600, h: 360 };

/** 한 칸은 가로 16px, 세로 8px의 마름모다. */
export const CELL = 8;
const ORIGIN = { x: 236, y: 82 };

/** 바닥 칸 → 화면 px. h는 바닥에서 뜬 높이(px). 돌려주는 y가 클수록 앞에 있다(h = 0일 때). */
export const toScreen = (a: number, b: number, h = 0) => ({
  x: ORIGIN.x + (a - b) * CELL,
  y: ORIGIN.y + ((a + b) * CELL) / 2 - h,
});

export type Spot = { a: number; b: number };
/** 앉는 자리. face는 앉은 이가 보는 방향(칸 단위 벡터, 길이 1), h는 앉는 면의 높이(px). */
export type Seat = Spot & { face: Spot; h: number };

/** 주점 안의 바닥은 0 ≤ a ≤ ROOM.a, 0 ≤ b ≤ ROOM.b. */
export const ROOM = { a: 30, b: 29 };
export const WALL_H = 62;

/** 프로젝트마다 하나씩 쓰는 테이블의 가운데. 네 곳 모두 8석이어도 겹치지 않는다. */
export const TABLES: Spot[] = [
  { a: 8.6, b: 11.4 },
  { a: 21.6, b: 11.4 },
  { a: 8.6, b: 22.8 },
  { a: 21.6, b: 22.8 },
];
/** 천장을 받치는 두 기둥. */
export const PILLARS: Spot[] = [
  { a: 16, b: 11.4 },
  { a: 16, b: 22.8 },
];
export type SeatCount = 4 | 6 | 8;
export const TABLE_H = 13;
const TABLE_RADIUS = { 4: 1.75, 6: 2.25, 8: 2.75 };

/** 원탁 하나: 가운데와 자리 수로 상판 반지름(칸)과 의자 자리를 정한다. 의자는 둘레에 고르고 모두 가운데를 본다. */
export function tableSet(center: Spot, seats: SeatCount): { radius: number; seats: Seat[] } {
  const radius = TABLE_RADIUS[seats];
  return {
    radius,
    seats: Array.from({ length: seats }, (_, i) => {
      // 화면 오른쪽(-45°)부터 센다. 4석은 조금 돌려서 앞사람이 뒷사람을 가리지 않는다
      const angle = Math.PI * (-0.25 + (seats === 4 ? 0.125 : 0) + (2 * i) / seats);
      const face = { a: -Math.cos(angle), b: -Math.sin(angle) };
      const reach = radius + 1.05;
      return { a: center.a - face.a * reach, b: center.b - face.b * reach, face, h: 8 };
    }),
  };
}

/** 카운터 앞의 등받이 없는 의자. 테이블이 없는 프로젝트의 세션이 앉는다. */
export const STOOLS: Seat[] = [11.6, 14.2, 16.8, 19.4].map((a) => ({ a, b: 5.5, face: { a: 0, b: -1 }, h: 11 }));

/** 문(앞쪽 오른편)의 가운데와 너비. 안팎의 바닥 높이가 같다. */
export const DOOR = { a: ROOM.a, b: 17, w: 4 };

/** 마당 너머의 길. b 방향으로 화면을 가로지르고 양 끝은 화면 밖이다. */
export const ROAD = { a0: 37, a1: 45, b0: -14, b1: 40 };

/** 길의 세 줄(a). 기다리는 이는 가장 안쪽에 서서 머리 위 표시가 걷는 이를 덮지 않는다. */
export const LANES = { wait: 38, away: 41, back: 44 };
/** 길의 이쪽 끝(b). 오른쪽 위의 화면 밖이라 여기서 나타나고 사라진다. */
export const ROAD_END = -9;
/** 걷는 이가 되돌아서는 저쪽 끝(b). */
export const ROAD_TURN = 33;
