import { describe, expect, it } from "vitest";
import type { RunningSession } from "../state/runningSessions";
import { createGuests, type Guest, type Guests } from "./guests";
import { ROAD, type SeatCount, type Spot, STOOLS, TABLES, tableSet, toScreen, VIEW } from "./layout";

const session = (id: string, status: string | null, repo = "/work/shop"): RunningSession => ({
  pid: 1,
  session_id: id,
  name: id,
  status,
  last_prompt: null,
  cwd: repo,
  repo,
  remote: false,
  subagents: [],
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

/** 앉은 의자: 몇 번째 테이블의 몇 번째 의자인가. 의자에 앉지 않았으면 null. seats는 테이블의 자리 수다. */
const chairAt = ({ act, at }: Guest, seats: SeatCount) => {
  if (act !== "sit") return null;
  for (const [table, center] of TABLES.entries()) {
    const chair = tableSet(center, seats).seats.findIndex((seat) => distance(seat, at) < 0.5);
    if (chair >= 0) return { table, chair };
  }
  return null;
};
/** 한 테이블에 넷까지일 때의 의자. */
const chairOf = (g: Guest) => chairAt(g, 4);
const chairsOf = (guests: Guests, ids: string[]) => ids.map((id) => chairOf(guest(guests, id)));

/** 한 프로젝트의 대기 세션 n개: s1, s2, … */
const idlers = (n: number) => Array.from({ length: n }, (_, i) => session(`s${i + 1}`, "idle"));
const tableFor = (guests: Guests, repo: string) => guests.tables().find((t) => t?.repo === repo);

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

  it("다른 세션이 끝나도 남은 세션의 테이블과 의자는 바뀌지 않는다", () => {
    const guests = createGuests();
    const [shop1, shop2] = [session("shop-1", "idle"), session("shop-2", "idle")];
    const [diary1, diary2] = [session("diary-1", "idle", "/work/diary"), session("diary-2", "idle", "/work/diary")];
    const album = session("album", "idle", "/work/album");
    guests.follow([shop1, shop2, diary1, diary2, album]);
    pass(guests, TRIP);
    const stayed = ["shop-2", "diary-1", "diary-2", "album"];
    const before = chairsOf(guests, stayed);
    expect(before).not.toContain(null);
    /** 세션이 떠나도록 같은 목록을 두 번 읽는다. */
    const readTwice = (sessions: RunningSession[]) => {
      for (let i = 0; i < 2; i += 1) {
        guests.follow(sessions);
        pass(guests, TRIP);
      }
    };

    // 같은 테이블의 앞사람이 떠나고, 목록의 순서도 바뀐다
    readTwice([album, diary2, diary1, shop2]);
    expect(chairsOf(guests, stayed)).toEqual(before);
    // 앞 테이블의 프로젝트가 통째로 떠난다
    readTwice([album, diary2, diary1]);
    expect(chairsOf(guests, stayed.slice(1))).toEqual(before.slice(1));
  });

  it("목록에서 한 번 빠진 세션은 남아 있고 연달아 두 번 빠지면 떠난다", () => {
    const guests = createGuests();
    const [leaver, other] = idlers(2);
    const read = (...sessions: RunningSession[]) => {
      guests.follow(sessions);
      pass(guests, TRIP);
      return guests.list().map((g) => g.id).sort();
    };

    expect(read(leaver, other)).toEqual(["s1", "s2"]);
    expect(read(other)).toEqual(["s1", "s2"]);
    // 돌아오면 다시 처음부터 센다
    expect(read(leaver, other)).toEqual(["s1", "s2"]);
    expect(read(other)).toEqual(["s1", "s2"]);
    expect(read(other)).toEqual(["s2"]);
  });

  it("한 프로젝트의 세션이 4명을 넘으면 6석, 6명을 넘으면 8석이 된다", () => {
    const guests = createGuests();
    for (const [count, seats] of [[4, 4], [5, 6], [6, 6], [7, 8]] as const) {
      guests.follow(idlers(count));
      pass(guests, TRIP);

      expect(tableFor(guests, "/work/shop")?.seats).toBe(seats);
      const chairs = idlers(count).map((s) => chairAt(guest(guests, s.session_id), seats));
      expect(chairs).not.toContain(null);
      expect(new Set(chairs.map((c) => c?.table)).size).toBe(1);
      expect(new Set(chairs.map((c) => c?.chair)).size).toBe(count);
    }
    // 일하러 나간 세션의 자리도 센다
    guests.follow(idlers(7).map((s) => ({ ...s, status: "busy" })));
    pass(guests, TRIP);
    expect(tableFor(guests, "/work/shop")?.seats).toBe(8);
  });

  it("한 프로젝트의 세션이 8명을 넘으면 넘은 수를 알린다", () => {
    const guests = createGuests();
    const seated = idlers(8).map((s) => s.session_id);
    for (const [count, extra] of [[8, 0], [9, 1], [10, 2]]) {
      guests.follow(idlers(count));
      pass(guests, TRIP);

      expect(tableFor(guests, "/work/shop")).toMatchObject({ seats: 8, extra });
      // 의자가 없는 이는 수로만 알린다
      expect(guests.list().map((g) => g.id).sort()).toEqual(seated);
      expect(seated.map((id) => chairAt(guest(guests, id), 8))).not.toContain(null);
    }

    guests.follow([...idlers(8), session("s9", "busy")]);
    pass(guests, TRIP);
    const ninth = guest(guests, "s9");
    expect(ninth.act).toBe("walk");
    expect(onRoad(ninth)).toBe(true);
  });

  it("다섯째 프로젝트의 세션은 카운터 의자에 앉는다", () => {
    const guests = createGuests();
    const early = ["p1", "p2", "p3", "p4"];
    const late = ["p5-a", "p5-b"];
    guests.follow([
      ...early.map((id) => session(id, "idle", `/work/${id}`)),
      ...late.map((id) => session(id, "idle", "/work/p5")),
    ]);
    pass(guests, TRIP);

    expect(chairsOf(guests, early).map((c) => c?.table).sort()).toEqual([0, 1, 2, 3]);
    const stools = late.map((id) => {
      const { act, at } = guest(guests, id);
      return act === "sit" ? STOOLS.findIndex((stool) => distance(stool, at) < 0.5) : -1;
    });
    expect(stools).not.toContain(-1);
    expect(new Set(stools).size).toBe(2);
  });

  it("이어서 열어도 같은 직업이다", () => {
    const ids = [
      "0f6b1c52-8e0d-4b7a-9a43-5d1f2c7e9b10",
      "3a94d7e8-21c5-4f06-b8de-70a1c94b6f3d",
      "5c20e9ab-f713-4d98-8152-e36b0d84a7c9",
      "7be1530d-4a6f-4c21-a0f7-19c8d2e5b643",
      "92d8f4c6-0b3e-4e75-93ca-b4076e1fd258",
      "b7450a19-dc82-4193-8e6b-2f9da35c0e71",
      "d163be70-592a-4a8c-bf14-86e07b3dc9f5",
      "e8fa2743-c60b-4f5d-9d20-c175f8a94be6",
    ];
    const jobs = (sessions: RunningSession[]) => {
      const guests = createGuests();
      guests.follow(sessions);
      pass(guests, TRIP);
      return ids.map((id) => guest(guests, id).job);
    };
    const first = jobs(ids.map((id, i) => session(id, "idle", i < 4 ? "/work/shop" : "/work/album")));
    const reopened = ids.map((id, i) => ({ ...session(id, "busy", "/work/diary"), pid: 900 - i, name: `다시 연 세션 ${i}` }));

    expect(jobs(reopened.reverse())).toEqual(first);
    expect(new Set(first).size).toBeGreaterThan(1);
  });

  it("기다리는 세션은 화면 안에서 멈춘다", () => {
    // 길을 한 바퀴 도는 동안의 여러 시점에 기다리기 시작한다
    for (let walked = 0; walked < 36; walked += 3) {
      const guests = createGuests();
      guests.follow([session("s", "busy")]);
      pass(guests, TRIP + walked);
      guests.follow([session("s", "waiting")]);
      pass(guests, TRIP);

      const { act, at } = guest(guests, "s");
      const { x, y } = toScreen(at.a, at.b);
      expect({ walked, act, inView: x >= VIEW.x && x <= VIEW.x + VIEW.w && y >= VIEW.y && y <= VIEW.y + VIEW.h }).toEqual({ walked, act: "stand", inView: true });
    }
  });

  it("다시 열면 두 번 읽어 모두 없는 세션만 떠나고 새 프로젝트가 그 테이블에 앉는다", () => {
    const guests = createGuests();
    const [gone, blinked, late, still, fresh] = ["gone", "blinked", "late", "still", "fresh"].map((id) => session(id, "idle", `/work/${id}`));
    expect(guests.catchUp([gone, blinked, late, still])).toBe(true);
    const freed = chairOf(guest(guests, "gone"))?.table;
    const stayed = ["blinked", "late", "still"];
    const before = chairsOf(guests, stayed);
    expect([freed, ...before]).not.toContain(null);

    // 첫 목록에서 빠진 이가 있으면 다시 읽을 때까지 그대로다
    const first = [late, still, fresh];
    expect(guests.catchUp(first)).toBe(false);
    expect(guests.list().map((g) => g.id)).toEqual(["gone", ...stayed]);
    expect(guests.catchUp([blinked, still, fresh], first)).toBe(true);

    expect(guests.list().map((g) => g.id)).toEqual([...stayed, "fresh"]);
    expect(chairOf(guest(guests, "fresh"))?.table).toBe(freed);
    expect(chairsOf(guests, stayed)).toEqual(before);

    // 또 다시 열 때도 처음부터 두 번 읽는다
    const next = session("next", "idle", "/work/next");
    const again = [late, still, fresh, next];
    expect(guests.catchUp(again)).toBe(false);
    expect(guests.catchUp(again, again)).toBe(true);
    expect(chairOf(guest(guests, "next"))?.table).toBe(before[0]?.table);
  });

  it("아직 떠나지 않은 세션은 의자가 없거나 한 번 빠졌어도 읽어 줄 목록에 있다", () => {
    const guests = createGuests();
    const ids = () => guests.sessions().map((s) => s.session_id);
    const all = idlers(9);
    guests.follow(all);
    expect(ids()).toEqual(all.map((s) => s.session_id));
    guests.follow(all.slice(1));
    expect(ids()).toContain("s1");
    guests.follow(all.slice(1));
    // 걸어 나가는 모습은 아직 있다
    expect(guest(guests, "s1").act).not.toBe("sit");
    expect(ids()).toEqual(all.slice(1).map((s) => s.session_id));
  });

  it("다른 저장소를 고치기 시작한 세션은 그 프로젝트의 자리로 옮겨 앉는다", () => {
    const guests = createGuests();
    const others = [session("shop", "idle"), session("diary", "idle", "/work/diary")];
    guests.follow([...others, session("s", "idle")]);
    pass(guests, TRIP);
    const [shop, diary, before] = chairsOf(guests, ["shop", "diary", "s"]);
    expect(before?.table).toBe(shop?.table);

    guests.follow([...others, session("s", "idle", "/work/diary")]);
    pass(guests, TRIP);
    const [after] = chairsOf(guests, ["s"]);
    expect(after?.table).toBe(diary?.table);
    expect(after?.chair).not.toBe(diary?.chair);
    expect(guest(guests, "s").cloak).toBe(guest(guests, "diary").cloak);
  });

  it("카운터 의자 수를 넘은 세션은 카운터의 수로 알린다", () => {
    const guests = createGuests();
    const early = ["p1", "p2", "p3", "p4"].map((id) => session(id, "idle", `/work/${id}`));
    const late = Array.from({ length: STOOLS.length + 2 }, (_, i) => session(`late-${i}`, "idle", `/work/${i % 2 ? "p5" : "p6"}`));
    guests.follow([...early, ...late.slice(0, STOOLS.length)]);
    expect(guests.counter().extra).toBe(0);
    guests.follow([...early, ...late]);
    expect(guests.counter().extra).toBe(2);
    expect([...guests.counter().repos].sort()).toEqual(["/work/p5", "/work/p6"]);
  });

  it("떠나는 세션에는 머리 위 표시가 없다", () => {
    const guests = createGuests();
    const leavers = [session("asks", "waiting"), session("odd", "compacting"), { ...session("shell", "shell"), remote: true }];
    guests.follow(leavers);
    pass(guests, TRIP);
    expect(leavers.map((s) => guest(guests, s.session_id).mark)).toEqual(["!", "?", undefined]);

    guests.follow([]);
    guests.follow([]);
    for (const { session_id } of leavers) {
      const { mark, session: shown } = guest(guests, session_id);
      // 명령 창과 안테나는 세션의 상태와 원격 연결을 보고 붙는다
      expect({ mark, status: shown.status, remote: shown.remote }).toEqual({ mark: undefined, status: null, remote: false });
    }
  });

  it("앉는 도중에 일을 받으면 의자에서 내려온 뒤 걷는다", () => {
    const chair = (g: Guest) => tableSet(TABLES[0], 4).seats.some((seat) => distance(seat, g.at) < 0.5);
    /** 앉기 시작한 뒤 frames번째 프레임에 일을 받은 이가 처음 걷는 때의 모습. */
    const walkAfter = (frames: number) => {
      const guests = createGuests();
      guests.follow([session("s", "idle")]);
      while (guest(guests, "s").act !== "rise") guests.update(1 / 60);
      for (let i = 0; i < frames; i += 1) guests.update(1 / 60);
      const { act } = guest(guests, "s");
      guests.follow([session("s", "busy")]);
      do guests.update(1 / 60);
      while (guest(guests, "s").act !== "walk");
      return { act, onChair: chair(guest(guests, "s")) };
    };
    const seen = Array.from({ length: 50 }, (_, i) => walkAfter(i));
    // 구부리고, 뛰어오르고, 다시 구부리고, 앉은 때를 모두 본다
    expect(new Set(seen.map((s) => s.act))).toEqual(new Set(["rise", "stand", "sit"]));
    expect(seen.filter((s) => s.onChair)).toEqual([]);
  });
});
