import type { RunningSession, Subagent } from "../state/runningSessions";
import type { Facing } from "./cast/adventurer";
import type { Species } from "./cast/pet";
import { type Floor, floorWith, spotOf, type Way, wayTo } from "./cast/walker";
import { type Cloak, TABLE_CLOAKS } from "./colors";
import type { Guest, Guests } from "./guests";
import { CELL, isPetLane, LANES, PET_AFAR, PET_SPOTS, PET_WAITS, type SeatCount, type Spot, STOOLS, TABLES, toScreen } from "./layout";
import { lookOf } from "./looks";
import { type Role, roleOf, speciesOf } from "./roles";

/** 주점의 펫 하나 — 서브에이전트 하나. */
export interface Pet {
  /** 서브에이전트의 `agent_id`. */
  id: string;
  /** 주인인 세션의 `session_id`. 서브에이전트가 부른 서브에이전트도 맨 처음 세션의 펫이다. */
  owner: string;
  /** 마지막으로 읽은 서브에이전트. */
  agent: Subagent;
  /** 서 있는 바닥 칸. */
  at: Spot;
  /** 두루마리를 받아 나간다 → 일한다(화면 밖에서 하다가 마당으로 옮기기도 한다) → 결과 꾸러미를 주인에게 가져온다 → 주인 곁에서 점검받는다. 일을 마치지 못하면 어디서든 사라진다. */
  stage: "out" | "work" | "back" | "check" | "gone";
  /** 이 단계가 된 지 몇 초인가. */
  since: number;
  facing: Facing;
  walking: boolean;
  /** 걸은 px. 발의 자리를 정한다. */
  step: number;
  role: Role;
  /** 그림으로 나오는 동물. */
  species: Species;
  /** 주인의 망토와 같은 색. */
  cloak: Cloak;
}

export interface Pets {
  /** 새로 읽은 세션 목록을 따른다. 같은 목록으로 `Guests.follow`를 먼저 부른다. */
  follow(sessions: RunningSession[]): void;
  /**
   * 화면을 열었을 때와 가려졌다 돌아왔을 때 `follow` 대신 쓴다. 같은 목록으로 `Guests.catchUp`을 먼저 부른다.
   * 도는 펫은 나가는 모습 없이 일하는 곳에 있고, 그사이 끝난 펫은 몇만 차례로 돌아오고 나머지와 점검받던 펫은 조용히 사라진다.
   */
  catchUp(sessions: RunningSession[]): void;
  /** 시간을 dt초 보낸다. `Guests.update`를 먼저 부른다. */
  update(dt: number): void;
  /** 지금의 펫 전부. 화면 밖에서 일하는 펫도 들어 있다. */
  list(): Pet[];
}

/** 걷는 빠르기(1초에 px). 주인보다 빨라서 걷는 주인을 따라잡는다. */
const SPEED = 30;
const CHASE = 44;
/** 두루마리를 받는 시간, 점검받는 시간, 사라지는 연기의 시간(초). */
export const TAKE = 1.2;
const CHECK = 3.5;
export const PUFF = 0.4;
/** 한꺼번에 나가거나 돌아올 때 앞뒤의 간격(초). */
const APART = 1.1;
/** 가려졌던 사이에 끝난 펫은 이만큼만 돌아온다. */
const LATE = 3;
/** 연달아 이만큼 목록에서 빠지면 떠난다. 기록이 쓰이는 순간에 읽으면 한 번은 빠질 수 있다. */
const MISSES = 2;
/** 걷는 주인의 뒤에 서는 간격(칸)과, 한 번에 따라 걷는 수. */
const TRAIL = 3;
const TRAIN = 3;

interface Walker extends Omit<Pet, "species"> {
  missed: number;
  /** 일하는 곳. 일하러 가지 않으면 null. */
  spot: Spot | null;
  /** 걷는 길과 지금까지 걸은 px. */
  way: Way | null;
  gone: number;
  /** 가려는 곳. 주인이 움직여 바뀌면 길을 다시 정한다. */
  aim: string;
  /** 주인 곁이나 문 앞에서 차지한 자리. */
  stand: Spot | null;
  /** 떠나거나 마당으로 옮기기 전에 기다리는 시간(초). */
  wait: number;
  /** 걷는 주인의 몇 번째 뒤를 따르는가. 따라 걷지 않으면 null. */
  trail: number | null;
}

const DIRS: Record<Facing, Spot> = { "a+": { a: 1, b: 0 }, "a-": { a: -1, b: 0 }, "b+": { a: 0, b: 1 }, "b-": { a: 0, b: -1 } };
/** 화면에서 `from`부터 `to`까지의 px. */
const apart = (from: Spot, to: Spot): [number, number] => {
  const [a, b] = [toScreen(from.a, from.b), toScreen(to.a, to.b)];
  return [b.x - a.x, b.y - a.y];
};
const isStill = (g: Guest) => g.act === "sit" || (g.act === "stand" && g.mark === "!" && g.lift === 0);
/** 문 밖의 길 위에 있다. 따라 걷기는 가구와 벽을 보지 않아서 길에서만 한다. */
const isOnRoad = (g: Guest) => g.at.a >= LANES.wait;
/** 주인이 돋보기로 살피는 펫. 주인이 일어나 떠났거나 멀리 있으면 살피지 않는다. */
export const checkedBy = (g: Guest, pets: Pet[]): Pet | undefined =>
  pets.find((p) => p.owner === g.id && p.stage === "check" && (isStill(g) || p.walking) && Math.hypot(...apart(g.at, p.at)) < 90);
/** 문 앞에 다가오는 중이라, 지금 따라 걸으면 점검이 끝날 때까지 둘 다 화면 안에 있다. */
const isComing = ({ at, act }: Guest, to: Spot) =>
  act === "walk" && Math.abs(at.b - to.b) <= 12 && ((at.a === LANES.away && at.b > 18 && at.b < 24) || (at.a === LANES.back && at.b > 2 && at.b < 6));

/** 서브에이전트마다 자리와 하는 일을 정한다. 주인이 있는 곳은 `guests`에서 읽는다. */
export function createPets(guests: Pick<Guests, "list" | "sessions" | "tables">): Pets {
  const pets = new Map<string, Walker>();
  /** 이번에 본 모험가들. */
  let around = new Map<string, Guest>();
  let floor: Floor = [];
  let laid = "";

  const all = () => [...pets.values()];
  const look = () => (around = new Map(guests.list().map((g) => [g.id, g])));
  const ownerOf = (p: Walker) => around.get(p.owner);
  const repoOf = (owner: string) => guests.sessions().find((s) => s.session_id === owner)?.repo;
  const placeOf = (owner: string) => {
    const repo = repoOf(owner);
    return guests.tables().findIndex((t) => t?.repo === repo);
  };

  function become(p: Walker, stage: Pet["stage"]) {
    Object.assign(p, { stage, since: 0, way: null, gone: 0, aim: "", stand: null, wait: 0, trail: null, walking: false });
    if (stage !== "out" && stage !== "work") p.spot = null;
  }
  /** 마당의 빈 자리를 도는 펫에게 준다. 마당에 펫이 적은 세션부터 하나씩 얻고, 다 차면 화면 밖에서 일하다가 자리가 나면 옮긴다. */
  function giveSpots() {
    const seekers = all().filter((p) => p.agent.state === "running" && (p.stage === "out" || p.stage === "work") && (!p.spot || p.spot === PET_AFAR));
    const inYard = (owner: string) => all().filter((p) => p.owner === owner && p.spot && p.spot !== PET_AFAR).length;
    let moved = 0;
    for (const spot of PET_SPOTS.filter((s) => !all().some((p) => p.spot === s))) {
      if (!seekers.length) return;
      const next = seekers.reduce((p, q) => (inYard(q.owner) < inYard(p.owner) ? q : p));
      seekers.splice(seekers.indexOf(next), 1);
      next.spot = spot;
      if (next.stage === "work") next.wait = APART * moved++;
    }
    for (const p of seekers) p.spot = PET_AFAR;
  }

  /**
   * 주인과 도구가 겹치지 않게 옆으로 떨어져 설 곳. 두루마리와 꾸러미가 주인 쪽을 보도록 화면의 왼쪽이나 오른쪽에 서고, 주인보다 조금 앞이다.
   */
  function standBy(at: Spot, p: Walker): Spot {
    const others = all().flatMap((o) => (o === p ? [] : [o.stand, o.spot]));
    const taken = [...others, ...[...around.values()].filter(isStill).map((g) => g.at)].filter((s) => s !== null);
    let best = { cost: Infinity, at };
    floor.forEach((free, i) => {
      if (!free) return;
      const s = spotOf(i);
      const [x, y] = apart(at, s);
      const off = Math.abs(Math.abs(x) - 38) + Math.abs(y - 6) * 1.5;
      if (off >= best.cost) return;
      const cost = taken.reduce((n, t) => n + Math.max(0, 34 - Math.hypot(...apart(t, s))) * 5, off);
      if (cost < best.cost) best = { cost, at: s };
    });
    return best.at;
  }
  /** 주인이 화면의 어느 쪽에 있는지에 맞춘 앞모습. */
  const facingTo = (from: Spot, to: Spot): Facing => (to.a - to.b > from.a - from.b ? "a+" : "b+");

  /** 의자가 없어 보이지 않는 주인의 펫은 그 프로젝트의 테이블(없으면 카운터) 곁으로 온다. */
  const homeOf = (p: Walker): Spot => TABLES[placeOf(p.owner)] ?? STOOLS[1];

  /** `to`까지 걷는다. 다 왔으면 true. */
  function walk(p: Walker, to: Spot, aim: string, dt: number): boolean {
    if (p.aim !== aim) {
      p.aim = aim;
      p.way = wayTo(p.at, to, floor);
      p.gone = 0;
    }
    if (!p.way) return true;
    p.gone += dt * SPEED;
    const { at, facing, step } = p.way.at(p.gone);
    Object.assign(p, { at, facing, step, walking: p.gone < p.way.length });
    if (!p.walking) p.way = null;
    return !p.walking;
  }

  /** 걷는 주인의 뒤를 따른다. 제자리에 닿아 있으면 true. */
  function trail(p: Walker, g: Guest, dt: number): boolean {
    const back = TRAIL * (p.trail! + 1);
    const [da, db] = [g.at.a - DIRS[g.facing].a * back - p.at.a, g.at.b - DIRS[g.facing].b * back - p.at.b];
    const reach = (CHASE * dt) / CELL;
    if (Math.abs(da) + Math.abs(db) <= reach) {
      Object.assign(p, { at: { a: p.at.a + da, b: p.at.b + db }, facing: g.facing, step: g.step, walking: g.act === "walk" });
      return true;
    }
    const along = Math.abs(da) > 0.01 ? "a" : "b";
    const far = along === "a" ? da : db;
    const move = Math.sign(far) * Math.min(reach, Math.abs(far));
    Object.assign(p, { at: { ...p.at, [along]: p.at[along] + move }, facing: `${along}${far > 0 ? "+" : "-"}`, step: p.step + Math.abs(move) * CELL, walking: true });
    return false;
  }
  /** 따라 걷던 펫은 주인이 길에 있는 동안만 따르고, 주점으로 들어가면 그 자리에 선다. */
  function follow(p: Walker, dt: number) {
    const g = ownerOf(p);
    if (p.trail === null || !g) return;
    if (isOnRoad(g)) trail(p, g, dt);
    else p.walking = false;
  }
  /** 같은 주인을 따르는 펫 가운데 비어 있는 가장 앞의 차례. */
  function nextTrail(p: Walker): number {
    const used = new Set(all().filter((o) => o.owner === p.owner).map((o) => o.trail));
    let n = 0;
    while (used.has(n)) n++;
    return n;
  }

  /** 주인 곁에 나타나 두루마리를 받는다. */
  function send(p: Walker) {
    become(p, "out");
    p.wait = TAKE + APART * all().filter((o) => o !== p && o.owner === p.owner && o.stage === "out" && o.wait > 0).length;
    const g = ownerOf(p);
    if (g && !isStill(g) && isOnRoad(g)) {
      p.trail = nextTrail(p);
      const back = TRAIL * (p.trail + 1);
      p.at = { a: g.at.a - DIRS[g.facing].a * back, b: g.at.b - DIRS[g.facing].b * back };
      p.facing = g.facing;
      return;
    }
    const by = g?.at ?? homeOf(p);
    p.at = p.stand = standBy(by, p);
    p.facing = facingTo(p.at, by);
  }
  function goOut(p: Walker, dt: number) {
    if (p.wait > 0) {
      p.wait -= dt;
      follow(p, dt);
      return;
    }
    p.stand = null;
    p.trail = null;
    if (goToSpot(p, dt)) settle(p);
  }
  const goToSpot = (p: Walker, dt: number) => walk(p, p.spot!, `work ${p.spot!.a} ${p.spot!.b}`, dt);
  /** 일하는 곳에 바로 놓는다. */
  function settle(p: Walker) {
    become(p, "work");
    Object.assign(p, { at: p.spot!, facing: "a+", step: 0 });
  }
  function work(p: Walker, dt: number) {
    const done = p.agent.state === "finished";
    if (!done && p.at === p.spot) return;
    p.wait -= dt;
    // 옮기는 중에 끝나면 나가던 펫처럼 바로 돌아선다
    if (p.wait > 0 && !(done && p.walking)) return;
    if (done) become(p, "back");
    // 마당에 자리가 나서 화면 밖에서 걸어 들어온다. 짐은 들지 않아 두루마리를 들고 나가는 펫과 다르다
    else if (goToSpot(p, dt)) settle(p);
  }

  function comeBack(p: Walker, dt: number) {
    const g = ownerOf(p);
    if (g && !isStill(g)) return meet(p, g, dt);
    p.trail = null;
    const by = g?.at ?? homeOf(p);
    const aim = `by ${by.a} ${by.b}`;
    if (p.aim !== aim) p.stand = standBy(by, p);
    if (!walk(p, p.stand!, aim, dt)) return;
    p.facing = facingTo(p.at, by);
    check(p);
  }
  /** 걷는 주인은 멈추지 않는다. 문 앞에서 기다렸다가 지나갈 때 따라 걸으며 점검받는다. */
  function meet(p: Walker, g: Guest, dt: number) {
    if (p.trail !== null && isOnRoad(g)) {
      if (trail(p, g, dt)) check(p);
      return;
    }
    p.trail = null;
    // 단순화: 네 마리까지만 자리가 따로 있고 넘으면 겹쳐 선다 — 한꺼번에 그만큼 기다리는 일이 잦으면 자리를 더 둔다
    if (p.aim !== "meet") p.stand = PET_WAITS.find((s) => s === p.stand) ?? PET_WAITS.find((s) => !all().some((o) => o.stand === s)) ?? PET_WAITS[0];
    if (!walk(p, p.stand!, "meet", dt)) return;
    p.facing = "a+";
    if (!isComing(g, p.at)) return;
    const next = nextTrail(p);
    if (next < TRAIN) Object.assign(p, { trail: next, stand: null, aim: "" });
  }
  function check(p: Walker) {
    const { trail, stand, walking } = p;
    become(p, "check");
    Object.assign(p, { trail, stand, walking });
  }

  function read(sessions: RunningSession[], late: boolean) {
    look();
    const seats = guests.tables().map((t): SeatCount => t?.seats ?? 4);
    if (seats.join() !== laid) {
      laid = seats.join();
      floor = floorWith(seats, isPetLane);
      for (const p of all()) p.aim = "";
    }
    const here = new Set(guests.sessions().map((s) => s.session_id));
    const rows = new Map(sessions.map((s) => [s.session_id, new Map(s.subagents.map((a) => [a.agent_id, a]))]));
    const vanish = (p: Walker) => {
      if (late || (p.stage === "work" && p.spot === PET_AFAR)) pets.delete(p.id);
      else if (p.stage !== "gone") become(p, "gone");
    };

    let done = 0;
    for (const p of all()) {
      const agent = rows.get(p.owner)?.get(p.id);
      if (!here.has(p.owner)) vanish(p);
      else if (!agent) {
        // 세션이 통째로 한 번 빠진 것은 주인과 함께 기다린다
        if (rows.has(p.owner) && ++p.missed >= MISSES && p.stage !== "back" && p.stage !== "check") vanish(p);
      } else {
        const was = p.agent.state;
        p.agent = agent;
        p.missed = 0;
        const atWork = p.stage === "out" || p.stage === "work";
        if (agent.state === "stopped" || (late && p.stage === "check")) vanish(p);
        else if (agent.state === "finished" && was !== "finished") {
          if (late && (!atWork || done >= LATE)) vanish(p);
          else {
            if (late) settle(p);
            else if (p.stage === "out") become(p, "back");
            p.wait = APART * done++;
          }
        }
      }
    }
    // 처음 볼 때 이미 끝난 것은 지나간 일이다
    const running = [...rows].flatMap(([owner, agents]) => [...agents.values()].filter((a) => a.state === "running").map((agent) => ({ owner, agent })));
    for (const { owner, agent } of running) {
      const known = pets.get(agent.agent_id);
      if (known && (known.owner !== owner || known.stage === "out" || known.stage === "work")) continue;
      const p: Walker = known ?? {
        id: agent.agent_id, owner, agent, at: PET_AFAR, stage: "out", since: 0, facing: "a+", walking: false, step: 0, role: roleOf(agent), cloak: "red",
        missed: 0, spot: null, way: null, gone: 0, aim: "", stand: null, wait: 0, trail: null,
      };
      pets.set(p.id, p);
      p.role = roleOf(agent);
      // 다시 맡았으면 있던 곳에서 돌아선다
      if (late || p.stage === "back" || p.stage === "check") become(p, "out");
      else send(p);
    }
    giveSpots();
    if (late) for (const p of all()) if (p.agent.state === "running" && (p.stage === "out" || p.stage === "work")) settle(p);
    for (const p of all()) p.cloak = TABLE_CLOAKS[placeOf(p.owner)] ?? "red";
  }

  return {
    follow: (sessions) => read(sessions, false),
    catchUp: (sessions) => read(sessions, true),
    update(dt) {
      if (pets.size) look();
      for (const p of all()) {
        p.since += dt;
        if (p.stage === "out") goOut(p, dt);
        else if (p.stage === "work") work(p, dt);
        else if (p.stage === "back") comeBack(p, dt);
        else if (p.stage === "check") {
          follow(p, dt);
          if (p.since >= CHECK) become(p, "gone");
        } else if (p.since >= PUFF) pets.delete(p.id);
      }
    },
    list: () => all().map(({ id, owner, agent, at, stage, since, facing, walking, step, role, cloak }) => ({ id, owner, agent, at, stage, since, facing, walking, step, role, species: lookOf(repoOf(owner) ?? "")[role] ?? speciesOf(role), cloak })),
  };
}
