// 걷는 길. 바닥의 두 축으로만 걷고 1px(1/8칸)씩 나아가서, 디딘 발이 화면에서 움직이지 않는다.
import { CELL, DOOR, GATE, LANES, PET_AFAR, PILLARS, ROAD_END, ROAD_TURN, ROOM, type SeatCount, type Spot, STOOLS, TABLES, tableSet } from "../layout";
import type { Facing } from "./adventurer";

export type Way = { length: number; at(px: number): { at: Spot; facing: Facing; step: number } };

/** 이어진 경유점을 길 하나로. 이웃한 두 점은 a나 b 가운데 하나가 같아야 한다. */
export function wayThrough(points: Spot[]): Way {
  const spots = points.map((p) => ({ a: Math.round(p.a * CELL), b: Math.round(p.b * CELL) }));
  const legs = spots.slice(1).map((to, i) => {
    const from = spots[i];
    const [da, db] = [to.a - from.a, to.b - from.b];
    if (da && db) throw new Error(`길의 ${i}번째 토막이 바닥의 축을 벗어납니다`);
    const facing: Facing = da ? (da > 0 ? "a+" : "a-") : db > 0 ? "b+" : "b-";
    return { from, long: Math.abs(da + db), da: Math.sign(da), db: Math.sign(db), facing };
  }).filter((l) => l.long);
  const length = legs.reduce((n, l) => n + l.long, 0);
  // 화면의 줄은 (a + b)의 반이라, 걸음의 홀짝을 자리의 홀짝에 맞춰야 발의 줄이 맞는다
  const odd = Math.abs(spots[0].a + spots[0].b) % 2;
  return {
    length,
    at(px) {
      const whole = Math.max(0, Math.min(length, Math.floor(px)));
      let left = whole;
      let leg = legs[0];
      for (const l of legs) {
        leg = l;
        if (left <= l.long) break;
        left -= l.long;
      }
      return {
        at: { a: (leg.from.a + leg.da * left) / CELL, b: (leg.from.b + leg.db * left) / CELL },
        facing: leg.facing,
        step: whole + odd,
      };
    },
  };
}

/** 길을 찾는 눈금의 간격(칸). */
const GRID = 0.5;
const COLS = (LANES.back - PET_AFAR.a) / GRID + 1;
const ROWS = (ROAD_TURN - ROAD_END) / GRID + 1;
export const spotOf = (i: number): Spot => ({ a: (i % COLS) * GRID + PET_AFAR.a, b: Math.floor(i / COLS) * GRID + ROAD_END });

const apart = (p: Spot, q: Spot) => Math.hypot(p.a - q.a, p.b - q.b);
export const steps = (p: Spot, q: Spot) => Math.abs(p.a - q.a) + Math.abs(p.b - q.b);

const indexOf = (p: Spot) => Math.round((p.a - PET_AFAR.a) / GRID) + Math.round((p.b - ROAD_END) / GRID) * COLS;
/** 눈금 i에서 d만큼 옆의 눈금. 줄의 끝을 넘으면 -1. */
const beside = (i: number, d: number) => (Math.abs(d) === 1 && Math.floor((i + d) / COLS) !== Math.floor(i / COLS) ? -1 : i + d);
const SIDES = [1, -1, COLS, -COLS];

/** 눈금마다 `goal`까지 남은 걸음 수. 닿지 않으면 -1. */
function distances(goal: number, floor: Floor): Int32Array {
  const far = new Int32Array(floor.length).fill(-1);
  far[goal] = 0;
  const queue = [goal];
  for (const i of queue)
    for (const d of SIDES) {
      const n = beside(i, d);
      if (floor[n] && far[n] < 0) {
        far[n] = far[i] + 1;
        queue.push(n);
      }
    }
  return far;
}

/** 길에서 걸어 닿을 수 있는 눈금. 테이블마다의 자리 수에 따라 막히는 곳이 다르다. `also`는 주점과 길 밖에서 더 걸을 수 있는 곳이다. */
export type Floor = boolean[];
export function floorWith(seats: SeatCount[], also: (p: Spot) => boolean = () => false): Floor {
  const sets = TABLES.map((t, i) => ({ center: t, ...tableSet(t, seats[i]) }));
  const chairs = [...STOOLS, ...sets.flatMap((s) => s.seats)];
  const free = (p: Spot) => {
    if (also(p)) return true;
    // 문루의 기둥 사이로만 드나든다
    if (p.b < GATE.b1 + 1) return p.a >= LANES.away;
    if (p.a >= ROOM.a - 2) return p.a >= LANES.wait || (Math.abs(p.b - DOOR.b) <= DOOR.w / 2 - 0.5 && p.a <= LANES.wait);
    // 벽난로와 구석의 술통, 카운터는 이 네모 밖에 있다
    if (p.a < 4.5 || p.b < 5 || p.b > ROOM.b - 1) return false;
    return !chairs.some((c) => apart(c, p) < 1) && !sets.some((s) => apart(s.center, p) < s.radius + 0.7) && !PILLARS.some((c) => apart(c, p) < 1.1);
  };
  const floor = Array.from({ length: COLS * ROWS }, (_, i) => free(spotOf(i)));
  // 테이블과 의자 사이의 갇힌 틈은 뺀다
  return Array.from(distances(indexOf({ a: LANES.away, b: ROAD_END }), floor), (n) => n >= 0);
}

/** 의자에서 내려서는 자리: 가까운 빈 바닥. 등받이를 넘는 뒤쪽보다 옆을 고른다. */
export function besideSeat(seat: Spot & { face: Spot }, floor: Floor): Spot {
  let best = { cost: Infinity, at: { a: seat.a, b: seat.b } };
  floor.forEach((free, i) => {
    if (!free) return;
    const at = spotOf(i);
    const behind = (seat.a - at.a) * seat.face.a + (seat.b - at.b) * seat.face.b;
    const cost = apart(seat, at) + Math.max(0, behind) * 0.7;
    if (cost < best.cost) best = { cost, at };
  });
  return best.at;
}

/** `from`에서 눈금 위의 `to`까지 막힌 곳을 돌아 가장 짧고 덜 꺾이는 길. 이미 거기면 null. */
export function wayTo(from: Spot, to: Spot, floor: Floor): Way | null {
  // 목적지까지 남은 거리가 줄어드는 쪽으로 곧장 걷는다
  const goal = indexOf(to);
  const far = distances(goal, floor);
  let [here, least] = [goal, Infinity];
  far.forEach((n, i) => {
    if (n < 0) return;
    // 걷다가 눈금 사이에서 돌아설 수 있다. 가장 가까운 눈금에서 잇고, 둘이 같으면 덜 걷는 쪽이다
    const cost = steps(from, spotOf(i)) * 1000 + n;
    if (cost < least) [here, least] = [i, cost];
  });
  const first = spotOf(here);
  const points = [from, { a: first.a, b: from.b }, first];
  let ahead = 0;
  while (here !== goal) {
    const closer = (d: number) => {
      const n = beside(here, d);
      return n >= 0 && far[n] >= 0 && far[n] < far[here];
    };
    if (!closer(ahead)) ahead = SIDES.find(closer)!;
    here += ahead;
    points.push(spotOf(here));
  }
  const way = wayThrough(points);
  return way.length ? way : null;
}
