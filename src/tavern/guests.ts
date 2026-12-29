import type { RunningSession } from "../state/runningSessions";
import { type Facing, type Job, JOBS } from "./cast/adventurer";
import { HAIRS } from "./cast/inks";
import { besideSeat, type Floor, floorWith, steps, wayThrough, wayTo } from "./cast/walker";
import { type Cloak, TABLE_CLOAKS } from "./colors";
import { CELL, DOOR, LANES, ROAD_END, ROAD_TURN, ROOM, type Seat, type SeatCount, type Spot, STOOLS, TABLES, tableSet } from "./layout";
import { lookOf } from "./looks";

/** 주점의 모험가 하나 — Claude 세션 하나. */
export interface Guest {
  /** 세션의 `session_id`. */
  id: string;
  /** 마지막으로 읽은 세션. 떠나는 이에게는 상태와 원격 연결이 없다. */
  session: RunningSession;
  /** 서 있거나 앉은 바닥 칸. */
  at: Spot;
  /** 바닥에서 뜬 높이(px). */
  lift: number;
  facing: Facing;
  /** rise는 앉고 일어서는 사이의 구부린 자세. */
  act: "walk" | "stand" | "sit" | "rise";
  /** 걸은 px. 발의 자리를 정한다. */
  step: number;
  /** 머리 위 표시. `!`는 입력을 기다린다, `?`는 상태를 모른다. */
  mark?: "!" | "?";
  /** 프로젝트에서 고른 캐릭터. 고르지 않았으면 세션마다 정해진다. */
  job: Job;
  /** 머리색 — cast/inks.ts의 HAIRS의 차례. */
  hair: number;
  /** 프로젝트의 색. */
  cloak: Cloak;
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
  /**
   * 화면을 열었을 때와 가려졌다 돌아왔을 때 `follow` 대신 쓴다. 걷는 모습 없이 모두 지금 상태의 자리로 옮긴다.
   * 알던 세션이 목록에 없으면 아무것도 바꾸지 않고 false를 돌려준다. 바로 다시 읽어서 앞의 목록을 `before`로 함께 넘기면,
   * 두 번 다 없는 이만 떠난다.
   */
  catchUp(sessions: RunningSession[], before?: RunningSession[]): boolean;
  /** 시간을 dt초 보낸다. */
  update(dt: number): void;
  /** 지금의 모험가 전부. 문루 안과 화면 밖을 걷는 이도 들어 있다. 의자가 없어 앉지 못한 이는 없다. */
  list(): Guest[];
  /** 아직 떠나지 않은 세션 전부. 의자가 없는 이와 한 번 빠진 이도 들어 있다. */
  sessions(): RunningSession[];
  /** 세션의 프로젝트의 색. 의자가 없는 이와 걸어 나가는 이의 색도 있고, 사라진 이의 색은 없다. */
  cloakOf(id: string): Cloak | undefined;
  /** `TABLES`와 같은 차례의 테이블 넷. 아무도 쓰지 않으면 null. */
  tables(): (Table | null)[];
  /** 카운터를 함께 쓰는 프로젝트들과, 카운터 의자 수를 넘은 세션의 수. */
  counter(): { repos: string[]; extra: number };
}

/** 걷는 빠르기(1초에 px). */
const SPEED = 24;
/** 앞사람과 이만큼(px)보다 가까우면 천천히 걸어 벌린다. */
const GAP = 26;
/** 연달아 이만큼 목록에서 빠지면 떠난다. 세션 파일이 쓰이는 순간에 읽으면 한 번은 빠질 수 있다. */
const MISSES = 2;

/** 일하는 이가 도는 길 한 바퀴. 이쪽 끝은 문루 안에서, 저쪽 끝은 이정표 앞에서 돌아선다. */
const LOOP = wayThrough([
  { a: LANES.away, b: ROAD_TURN },
  { a: LANES.away, b: ROAD_END },
  { a: LANES.back, b: ROAD_END },
  { a: LANES.back, b: ROAD_TURN },
  { a: LANES.away, b: ROAD_TURN },
]);
const LOOP_SPOTS = Array.from({ length: LOOP.length }, (_, px) => LOOP.at(px).at);
/** 화면을 열 때 첫 사람이 있는 곳: 문에서 조금 올라간 길. */
const LOOP_START = (ROAD_TURN - 12) * CELL;

/** 나타나고 사라지는 곳. */
const ENTRY: Spot = { a: LANES.back, b: ROAD_END };
const EXIT: Spot = { a: LANES.away, b: ROAD_END };
/**
 * 기다리는 이가 서는 곳. 모두 화면 안이고 문 앞은 비워 둔다. 앞의 여덟은 서로 겹치지 않고, 뒤의 여섯은 그 사이다.
 * 단순화: 열네 명까지만 자리가 따로 있고 넘으면 겹쳐 선다 — 한꺼번에 그만큼 기다리는 일이 생기면 줄을 하나 더 둔다.
 */
const [WAITS, WAITS_BETWEEN] = [[12, 8, 4, 0, -4, 21, 25, 29], [10, 6, 2, -2, 23, 27]].map((bs) => bs.map((b): Spot => ({ a: LANES.wait, b })));
/** 문을 나와 길에 닿는 곳. */
const DOORSTEP: Spot = { a: LANES.wait, b: DOOR.b };

/** 자리를 가진 곳: 테이블 넷(0–3)과 카운터. */
const COUNTER = TABLES.length;

type Stance = Pick<Guest, "at" | "lift" | "facing" | "act" | "step">;
/** 이어서 하는 동작 하나. `free`면 도중에 다른 일로 바꿀 수 있다. */
type Move = { seconds: number; free: boolean; loop?: boolean; pose(t: number): Stance };

type Goal = "seat" | "road" | "wait" | "gone";
interface Walker extends Guest {
  missed: number;
  place: number;
  /** 의자의 차례. 의자가 모자라면 null. */
  chair: number | null;
  wait: Spot | null;
  goal: Goal;
  /** 가려는 곳. 바뀌면 길을 다시 정한다. */
  aim: string;
  stale: boolean;
  /** 문루 안으로 나가 돌아올 일이 없다. */
  out: boolean;
  moves: Move[];
  t: number;
}

/** 세션 id에서 늘 같은 수가 나온다. 이어서 열어도 같은 모습이 된다. */
function numberOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

const toward = (a: number, b: number): Facing => (Math.abs(a) > Math.abs(b) ? (a > 0 ? "a+" : "a-") : b > 0 ? "b+" : "b-");
const facingOf = (s: Seat) => toward(s.face.a, s.face.b);
/** 의자가 테이블 의자보다 높은 만큼 올라앉는다. */
const seatLift = (s: Seat) => (s.h > 8 ? 3 : 0);

function goalOf(w: Walker): Goal {
  if (w.missed >= MISSES) return "gone";
  if (w.session.status === "busy") return "road";
  if (w.session.status === "waiting") return "wait";
  return w.chair === null ? "gone" : "seat";
}
export function markOf(status: string | null): Guest["mark"] {
  if (status === "waiting") return "!";
  return status === "busy" || status === "idle" || status === "shell" ? undefined : "?";
}

/** 세션마다 자리·자세·머리 위 표시를 정한다. 그리지 않고, 시계도 읽지 않는다. */
export function createGuests(): Guests {
  const walkers = new Map<string, Walker>();
  const tables: ({ repo: string; seats: SeatCount } | null)[] = TABLES.map(() => null);
  let floor: Floor = floorWith(TABLES.map(() => 4));

  const present = () => [...walkers.values()].filter((w) => w.missed < MISSES);
  const seatsAt = (place: number) => (place === COUNTER ? STOOLS : tableSet(TABLES[place], tables[place]?.seats ?? 4).seats);
  const seatOf = (w: Walker) => (w.chair === null ? null : seatsAt(w.place)[w.chair]);

  /** 프로젝트의 자리: 쓰던 곳, 없으면 빈 테이블, 그것도 없으면 카운터. */
  function placeFor(repo: string): number {
    const used = tables.findIndex((t) => t?.repo === repo);
    if (used >= 0) return used;
    // 카운터에 앉은 프로젝트는 테이블이 비어도 옮기지 않는다
    const empty = present().some((w) => w.place === COUNTER && w.session.repo === repo) ? -1 : tables.indexOf(null);
    if (empty < 0) return COUNTER;
    tables[empty] = { repo, seats: 4 };
    return empty;
  }

  /** 자리 수를 세션 수에 맞춰 늘린다. 앉던 이는 새 배치에서 가장 가까운 의자로 옮긴다. */
  function grow(place: number, group: Walker[]) {
    const table = tables[place];
    if (!table) return;
    const seats: SeatCount = group.length > 6 ? 8 : group.length > 4 ? 6 : 4;
    if (seats <= table.seats) return;
    const before = seatsAt(place);
    table.seats = seats;
    const after = seatsAt(place);
    const taken = new Set<number>();
    for (const w of group) {
      if (w.chair === null) continue;
      const old = before[w.chair];
      const near = after.map((s, i) => ({ i, far: Math.hypot(s.a - old.a, s.b - old.b) })).filter(({ i }) => !taken.has(i));
      w.chair = near.reduce((p, q) => (q.far < p.far ? q : p)).i;
      taken.add(w.chair);
    }
  }

  function giveChairs(place: number) {
    const group = present().filter((w) => w.place === place);
    grow(place, group);
    const seats = seatsAt(place);
    const taken = new Set(group.map((w) => w.chair));
    // 얼굴이 보이는 안쪽 의자부터 앉는다
    const free = seats.map((_, i) => i).filter((i) => !taken.has(i)).sort((i, j) => seats[i].a + seats[i].b - seats[j].a - seats[j].b);
    for (const w of group) if (w.chair === null) w.chair = free.shift() ?? null;
  }

  /** 기다릴 곳 가운데 비어 있고 `from`에서 가장 가까운 곳. */
  function waitNear(from: Spot): Spot {
    const taken = new Set([...walkers.values()].map((o) => o.wait));
    const open = [WAITS, WAITS_BETWEEN].map((spots) => spots.filter((s) => !taken.has(s))).find((spots) => spots.length);
    return (open ?? WAITS).reduce((p, q) => (steps(from, q) < steps(from, p) ? q : p));
  }

  function aimAt(w: Walker) {
    w.goal = goalOf(w);
    if (w.goal !== "wait") w.wait = null;
    else w.wait ??= waitNear(w.at.a < ROOM.a ? DOORSTEP : w.at);
    const target = w.goal === "seat" ? seatOf(w) : w.wait;
    const aim = `${w.goal} ${target?.a} ${target?.b}`;
    if (aim !== w.aim) w.stale = true;
    w.aim = aim;
  }

  function resting(w: Walker): Move {
    const seat = w.goal === "seat" ? seatOf(w) : null;
    const pose: Stance = seat
      ? { at: { a: seat.a, b: seat.b }, lift: seatLift(seat), facing: facingOf(seat), act: "sit", step: 0 }
      : { at: w.wait ?? w.at, lift: 0, facing: w.goal === "wait" ? "b+" : w.facing, act: "stand", step: 0 };
    return { seconds: Infinity, free: true, pose: () => pose };
  }
  const walking = (way: ReturnType<typeof wayThrough>): Move => ({ seconds: way.length / SPEED, free: true, pose: (t) => ({ ...way.at(t * SPEED), lift: 0, act: "walk" }) });
  const looping = (from: number): Move => ({ seconds: Infinity, free: true, loop: true, pose: (t) => ({ ...LOOP.at((from + t * SPEED) % LOOP.length), lift: 0, act: "walk" }) });
  /** 도는 길의 어디쯤인가(px). 그 위에 있지 않으면 -1. */
  const onLoop = (p: Spot) => LOOP_SPOTS.findIndex((s) => s.a === p.a && s.b === p.b);

  /** 앉은 자리에서 옆이나 다른 의자로, 또는 그 반대로 뛰어 옮긴다. */
  function hop(from: Spot, to: Spot, start: { facing: Facing; lift: number }, end: { facing: Facing; lift: number }): Move[] {
    const facing = toward(to.a - from.a, to.b - from.b);
    const bend = (at: Spot, { facing, lift }: { facing: Facing; lift: number }): Move => ({ seconds: 0.22, free: false, pose: () => ({ at, facing, lift, act: "rise", step: 0 }) });
    const leap: Move = {
      seconds: 0.3,
      free: false,
      pose: (t) => {
        const n = t / 0.3;
        const at = { a: from.a + (to.a - from.a) * n, b: from.b + (to.b - from.b) * n };
        return { at, facing, lift: 2 + Math.round(start.lift + (end.lift - start.lift) * n + Math.sin(n * Math.PI) * 4), act: "stand", step: 0 };
      },
    };
    return [bend(from, start), leap, bend(to, end)];
  }

  /** 지금 자세에서 `aim`까지의 동작을 새로 짠다. */
  function plan(w: Walker): Move[] {
    const seat = w.goal === "seat" ? seatOf(w) : null;
    const seated = w.act === "sit";
    const sitting = seat && { facing: facingOf(seat), lift: seatLift(seat) + 2 };
    if (seat && seated && Math.hypot(seat.a - w.at.a, seat.b - w.at.b) < 0.01) return [resting(w)];
    // 테이블이 커지면 앉은 채 바로 곁의 의자로 옮긴다
    if (seat && seated && steps(seat, w.at) < 3.5) return [...hop(w.at, seat, { facing: w.facing, lift: w.lift + 2 }, sitting!), resting(w)];

    const moves: Move[] = [];
    let from = w.at;
    if (seated) {
      const face = { "a+": { a: 1, b: 0 }, "a-": { a: -1, b: 0 }, "b+": { a: 0, b: 1 }, "b-": { a: 0, b: -1 } }[w.facing];
      from = besideSeat({ ...w.at, face }, floor);
      moves.push(...hop(w.at, from, { facing: w.facing, lift: w.lift + 2 }, { facing: toward(from.a - w.at.a, from.b - w.at.b), lift: 0 }));
    }
    const walk = (to: Spot) => {
      const way = wayTo(from, to, floor);
      if (way) moves.push(walking(way));
    };
    if (seat) {
      const side = besideSeat(seat, floor);
      walk(side);
      moves.push(...hop(side, seat, { facing: toward(seat.a - side.a, seat.b - side.b), lift: 0 }, sitting!), resting(w));
    } else if (w.goal === "road") {
      if (onLoop(from) < 0) {
        const join = { a: LANES.away, b: from.a < LANES.wait ? DOOR.b : Math.round(from.b) };
        walk(join);
        from = join;
      }
      moves.push(looping(onLoop(from)));
    } else {
      walk(w.wait ?? EXIT);
      moves.push(resting(w));
    }
    return moves;
  }

  function start(w: Walker, moves: Move[]) {
    w.moves = moves;
    w.t = 0;
    w.stale = false;
    Object.assign(w, moves[0].pose(0));
  }

  function advance(w: Walker, dt: number) {
    if (w.stale && w.moves[0].free) start(w, plan(w));
    w.t += dt;
    while (w.t >= w.moves[0].seconds) {
      const done = w.moves.shift()!;
      Object.assign(w, done.pose(done.seconds));
      w.t -= done.seconds;
      if (w.stale && w.moves[0].free) {
        // 방금 앉았으면 앉은 데서, 내려섰으면 선 데서 이어 간다
        Object.assign(w, w.moves[0].pose(0));
        start(w, plan(w));
      }
    }
    Object.assign(w, w.moves[0].pose(w.t));
    if (w.goal === "gone" && !w.stale && w.moves.length === 1) leave(w);
  }
  function leave(w: Walker) {
    w.out = true;
    if (w.missed >= MISSES) walkers.delete(w.id);
  }

  function follow(sessions: RunningSession[]) {
    const rows = new Map(sessions.map((s) => [s.session_id, s]));
    for (const w of walkers.values()) {
      if (rows.has(w.id) || w.missed >= MISSES || ++w.missed < MISSES) continue;
      w.chair = null;
      w.mark = undefined;
      w.session = { ...w.session, status: null, remote: false };
      if (w.out) walkers.delete(w.id);
    }
    // 떠난 이의 테이블을 먼저 비우고 새로 온 이를 앉힌다
    for (let place = 0; place < COUNTER; place++) if (!present().some((w) => w.place === place)) tables[place] = null;
    for (const [id, session] of rows) {
      const seed = numberOf(id);
      const known = walkers.get(id);
      const w: Walker = known ?? {
        id, session, at: ENTRY, lift: 0, facing: "b+", act: "stand", step: 0,
        job: JOBS[seed % JOBS.length], hair: (seed >>> 8) % HAIRS.length, cloak: "red",
        missed: MISSES, place: COUNTER, chair: null, wait: null, goal: "gone", aim: "", stale: true, out: true, moves: [], t: 0,
      };
      // 처음 왔거나, 떠나는 길에 다시 왔거나, 다른 저장소의 일을 시작했다
      if (w.missed >= MISSES || w.session.repo !== session.repo) {
        const old = w.place;
        w.missed = MISSES;
        if (known && !present().some((o) => o.place === old) && old !== COUNTER) tables[old] = null;
        w.place = placeFor(session.repo);
        w.chair = null;
      }
      w.missed = 0;
      w.session = session;
      w.cloak = TABLE_CLOAKS[w.place] ?? "red";
      w.mark = markOf(session.status);
      walkers.set(id, w);
    }
    for (let place = 0; place <= COUNTER; place++) giveChairs(place);
    const laid = floorWith(tables.map((t) => t?.seats ?? 4));
    const moved = laid.some((free, i) => free !== floor[i]);
    floor = laid;
    for (const w of walkers.values()) {
      aimAt(w);
      // 테이블이 커지거나 줄면 가던 길을 다시 정한다. 앉아 있거나 길을 도는 이는 남은 동작이 하나다
      if (moved && w.moves.length > 1) w.stale = true;
      if (w.goal !== "gone" && w.out) {
        w.out = false;
        Object.assign(w, { at: ENTRY, lift: 0, facing: "b+", act: "stand", step: 0 });
      }
      if (!w.moves.length) w.moves = [resting(w)];
    }
  }
  /** 걷는 중인 이까지 모두 지금 상태의 자리로 바로 옮긴다. */
  function settle() {
    const all = [...walkers.values()];
    // 아직 걸어오던 이는 문 가까이의 빈 곳에 선다
    const coming = all.filter((w) => w.wait && steps(w.at, w.wait) > 0);
    for (const w of coming) w.wait = null;
    for (const w of coming) {
      w.wait = waitNear(DOORSTEP);
      aimAt(w);
    }
    const busy = all.filter((w) => w.goal === "road");
    for (const w of all) {
      if (w.goal === "gone") leave(w);
      else start(w, [w.goal === "road" ? looping((LOOP_START + (busy.indexOf(w) * LOOP.length) / busy.length) % LOOP.length) : resting(w)]);
    }
  }

  return {
    follow,
    catchUp(sessions, before) {
      const missing = present().filter((w) => !sessions.some((s) => s.session_id === w.id));
      if (missing.length && !before) return false;
      // 새로 온 이를 앉히기 전에 지워야 그 자리에 앉을 수 있다
      for (const w of missing) {
        if (before?.some((s) => s.session_id === w.id)) w.missed = 0; // 이번이 처음 빠진 것이다
        else walkers.delete(w.id);
      }
      follow(sessions);
      settle();
      return true;
    },
    update(dt) {
      const spots = [...walkers.values()].filter((w) => !w.stale && w.moves[0].loop).map((w) => ({ w, px: onLoop(w.at) }));
      const slow = new Set(spots.filter(({ px }, i) => spots.some((o, j) => {
        const ahead = (o.px - px + LOOP.length) % LOOP.length;
        return i !== j && ahead < GAP && (ahead > 0 || j < i);
      })).map(({ w }) => w));
      for (const w of [...walkers.values()]) if (!w.out) advance(w, slow.has(w) ? dt * 0.75 : dt);
    },
    list: () => [...walkers.values()].filter((w) => !w.out).map(({ id, session, at, lift, facing, act, step, mark, job, hair, cloak }) => ({ id, session, at, lift, facing, act, step, mark, job: lookOf(session.repo).job ?? job, hair, cloak })),
    sessions: () => present().map((w) => w.session),
    cloakOf: (id) => walkers.get(id)?.cloak,
    tables: () => tables.map((t, place) => t && { ...t, extra: Math.max(0, present().filter((w) => w.place === place).length - t.seats) }),
    counter() {
      const group = present().filter((w) => w.place === COUNTER);
      return { repos: [...new Set(group.map((w) => w.session.repo))], extra: Math.max(0, group.length - STOOLS.length) };
    },
  };
}
