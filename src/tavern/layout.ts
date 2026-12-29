// 주점의 자리 — 2:1 아이소메트릭. 바닥은 칸(a, b)으로 센다: a는 화면 오른쪽 아래로, b는 왼쪽 아래로 는다.
// 칸 (0, 0)은 두 뒷벽이 만나는 구석이다. 그림과 캐릭터가 같은 값을 쓴다.
//
// 창이 어떤 크기여도 늘 보이는 네모(장면 px): 방과 의자, 문, 걷고 기다리는 길, 펫이 일하는 마당. 1200×800 창에서
// 프로젝트 탭과 툴바(75px)를 뺀 1200×725에 2배로 들어간다.
export const VIEW = { x: -3, y: 12, w: 600, h: 340 };

/** 장면에서 그리는 네모(장면 px)와, 장면 1px의 크기(기기 px). */
export type View = { x: number; y: number; w: number; h: number; scale: number };
/** 그리는 네모의 가로세로는 이 수의 배수다. 창이 조금 바뀔 때는 장면을 다시 짓지 않는다. */
const BLOCK = 64;

/** 캔버스(기기 px)를 빈틈없이 덮는 네모. `VIEW`가 다 들어가는 가장 큰 정수 배율이고, 1배도 들어가지 않으면 딱 맞게 줄인다. */
export function viewFor(width: number, height: number): View {
  const fit = Math.min(width / VIEW.w, height / VIEW.h);
  const scale = fit < 1 ? fit : Math.floor(fit);
  // 엔진은 1배보다 작으면 네모 전체를 캔버스 안에 넣는다. 네모가 캔버스보다 크면 그만큼 더 줄어 가장자리가 빈다
  const cover = (long: number, least: number) => (fit < 1 ? Math.max(least, Math.floor(long / scale)) : Math.ceil(long / scale / BLOCK) * BLOCK);
  const [w, h] = [cover(width, VIEW.w), cover(height, VIEW.h)];
  // 엔진이 네모의 가운데를 캔버스의 가운데에 놓는다
  return { x: VIEW.x + Math.floor((VIEW.w - w) / 2), y: VIEW.y + Math.floor((VIEW.h - h) / 2), w, h, scale };
}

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

/** 마당 너머의 길. b0의 문루에서 b 방향으로 뻗는다. b1을 지나면 걷는 이가 없다. */
export const ROAD = { a0: 37, a1: 45, b0: -14, b1: 40 };

/** 문루와 헛간은 문에서 이만큼(칸) 들어가면 캄캄해서, 그 너머에 있는 이는 보이지 않는다. */
export const DARK = 3;
/** 길의 이쪽 끝을 덮은 문루. b1의 문으로 드나든다. */
export const GATE = { a0: 36.5, a1: 47, b0: -18, b1: -8.5 };
/** 주점 왼쪽의 헛간. 마당의 자리가 찬 펫이 a1의 문으로 드나들며 안에서 일한다. */
export const SHED = { a0: -11, a1: -2, b0: 29.9, b1: 36.5 };
/** 문루나 헛간의 어둠 속이라, 화면이 아무리 넓어도 보이지 않는다. */
export const isHidden = ({ a, b }: Spot) => a < SHED.a1 - DARK || b < GATE.b1 - DARK;

/** 길의 세 줄(a). 기다리는 이는 가장 안쪽에 서서 머리 위 표시가 걷는 이를 덮지 않는다. */
export const LANES = { wait: 38, away: 41, back: 44 };
/** 길의 이쪽 끝(b). 문루의 어둠 속이라 여기서 나타나고 사라진다. */
export const ROAD_END = -13.5;
/** 걷는 이가 이정표 앞에서 되돌아서는 저쪽 끝(b). */
export const ROAD_TURN = 33;

/**
 * 펫이 일하는 곳: 길과 주점 사이의 마당과 주점 앞. 문에서 가까운 차례다. 도구를 편 펫은 폭이 50px쯤이라 이웃한 자리가 가로 40px씩
 * 떨어져 있고, 길에는 두지 않아 걷는 이를 막지 않는다.
 */
export const PET_SPOTS: Spot[] = [
  { a: 33.5, b: 5 },
  { a: 33.5, b: 26.5 },
  { a: 33.5, b: 0 },
  { a: 33.5, b: 31.5 },
  { a: 33.5, b: -4.5 },
  { a: 16, b: 33 },
  { a: 11, b: 33 },
  // 등의 기둥에 조금 가려서 마지막이다
  { a: 33.5, b: 11 },
];
/** 마당의 자리가 차면 가는 곳. 헛간의 어둠 속이고, 몇이든 간다. */
export const PET_AFAR: Spot = { a: -8.5, b: 33 };
/** 앞쪽 벽을 따라 걷던 펫이 헛간으로 꺾는 곳(a). */
const SHED_TURN = 0;
/** 길을 걷는 주인이 문 앞을 지나기를 기다리는 곳. */
export const PET_WAITS: Spot[] = [
  { a: 36, b: 20.5 },
  { a: 36, b: 14 },
  { a: 33.5, b: 20.5 },
  { a: 36, b: 23 },
];
/** 마당에서 펫이 걷는 줄: 주점의 오른쪽 벽을 따라, 그리고 앞쪽 벽을 따라. 일하는 자리와 기다리는 자리로 갈라진다. */
export const isPetLane = ({ a, b }: Spot) =>
  (a >= 31.5 && a <= 32 && b >= -4.5 && b <= 31.5) ||
  (b >= 31 && b <= 31.5 && a >= SHED_TURN && a <= 32) ||
  (a === SHED_TURN && b >= 31 && b <= PET_AFAR.b) ||
  (b === PET_AFAR.b && a >= PET_AFAR.a && a <= SHED_TURN) ||
  [...PET_SPOTS, ...PET_WAITS].some((s) => (s.a > 32 ? b === s.b && a >= 31.5 && a <= s.a : a === s.a && b >= 31 && b <= s.b));
