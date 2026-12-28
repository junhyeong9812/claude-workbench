import { describe, expect, it } from "vitest";
import type { RunningSession } from "../state/runningSessions";
import { createGuests, type Guest, type Guests } from "./guests";
import { ROAD, type Spot, TABLES, tableSet } from "./layout";

const session = (id: string, status: string | null, repo = "/work/shop"): RunningSession => ({
  pid: 1,
  session_id: id,
  name: id,
  status,
  last_prompt: null,
  cwd: repo,
  repo,
  remote: false,
});

const guest = (guests: Guests, id: string): Guest => {
  const found = guests.list().find((g) => g.id === id);
  if (!found) throw new Error(`${id} 세션의 모험가가 없다`);
  return found;
};

/** 화면처럼 1/60초씩 시간을 보낸다. */
const pass = (guests: Guests, seconds: number) => {
  for (let i = 0; i < seconds * 60; i += 1) guests.update(1 / 60);
};
/** 자리와 길 사이를 걸어서 오가기에 넉넉한 시간(초). */
const TRIP = 60;

/** 1초 간격으로 본 모습. */
const watch = (guests: Guests, id: string, seconds: number): Guest[] =>
  Array.from({ length: seconds }, () => {
    pass(guests, 1);
    const { at, ...rest } = guest(guests, id);
    return { ...rest, at: { ...at } };
  });

const distance = (p: Spot, q: Spot) => Math.hypot(p.a - q.a, p.b - q.b);
const onRoad = ({ at }: Guest) => at.a >= ROAD.a0 && at.a <= ROAD.a1 && at.b >= ROAD.b0 && at.b <= ROAD.b1;

/** 앉은 의자: 몇 번째 테이블의 몇 번째 의자인가. 의자에 앉지 않았으면 null. 한 테이블에 넷까지일 때만 쓴다. */
const chairOf = ({ act, at }: Guest) => {
  if (act !== "sit") return null;
  for (const [table, center] of TABLES.entries()) {
    const chair = tableSet(center, 4).seats.findIndex((seat) => distance(seat, at) < 0.5);
    if (chair >= 0) return { table, chair };
  }
  return null;
};

describe("주점의 모험가", () => {
  it("busy 세션은 길을 걷는다", () => {
    const guests = createGuests();
    guests.follow([session("s", "idle")]);
    pass(guests, TRIP);
    guests.follow([session("s", "busy")]);
    pass(guests, TRIP);

    const seen = watch(guests, "s", 10);
    expect(seen.map((g) => g.act)).toEqual(seen.map(() => "walk"));
    expect(seen.filter((g) => !onRoad(g))).toEqual([]);
    const strides = seen.slice(1).map((g, i) => distance(g.at, seen[i].at));
    expect(Math.min(...strides)).toBeGreaterThan(0);
  });

  it("waiting 세션은 길에서 멈추고 느낌표를 띄운다", () => {
    const guests = createGuests();
    guests.follow([session("was-busy", "busy"), session("was-idle", "idle")]);
    pass(guests, TRIP);
    expect(guest(guests, "was-busy").mark).toBeUndefined();
    guests.follow([session("was-busy", "waiting"), session("was-idle", "waiting")]);
    pass(guests, TRIP);

    for (const id of ["was-busy", "was-idle"]) {
      const [first, ...later] = watch(guests, id, 10);
      expect(first).toMatchObject({ act: "stand", mark: "!" });
      expect(onRoad(first)).toBe(true);
      expect(later).toEqual(later.map(() => first));
    }
  });

  it("대기 세션은 자기 테이블의 의자에 앉는다", () => {
    const guests = createGuests();
    const quiet = [session("shop-1", "idle"), session("diary", "idle", "/work/diary")];
    guests.follow([...quiet, session("shop-2", "busy")]);
    pass(guests, TRIP);
    guests.follow([...quiet, session("shop-2", "shell")]);
    pass(guests, TRIP);

    const [shop1, shop2, diary] = ["shop-1", "shop-2", "diary"].map((id) => chairOf(guest(guests, id)));
    expect([shop1, shop2, diary]).not.toContain(null);
    expect(shop2?.table).toBe(shop1?.table);
    expect(shop2?.chair).not.toBe(shop1?.chair);
    expect(diary?.table).not.toBe(shop1?.table);
  });

  it("모르는 상태값은 앉은 채 물음표로 나온다", () => {
    const guests = createGuests();
    guests.follow([session("new-word", "idle"), session("no-word", null), session("known", "idle")]);
    pass(guests, TRIP);
    guests.follow([session("new-word", "compacting"), session("no-word", null), session("known", "idle")]);

    for (const id of ["new-word", "no-word"]) {
      const seen = watch(guests, id, 10);
      expect(seen.map((g) => g.mark)).toEqual(seen.map(() => "?"));
      expect(seen.map(chairOf)).not.toContain(null);
    }
    expect(guest(guests, "known").mark).toBeUndefined();
  });
});
