import { describe, expect, it } from "vitest";
import type { RunningSession, Subagent } from "../state/runningSessions";
import { createGuests } from "./guests";
import { type Spot, TABLES, toScreen, VIEW } from "./layout";
import { checkedBy, createPets, type Pet } from "./pets";

const session = (id: string, status: string, subagents: Subagent[]): RunningSession => ({
  pid: 1,
  session_id: id,
  name: id,
  status,
  last_prompt: null,
  cwd: `/work/${id}`,
  repo: `/work/${id}`,
  remote: false,
  subagents,
});

const agent = (id: string, state: Subagent["state"], description = id): Subagent => ({
  agent_id: id,
  agent_type: "general-purpose",
  description,
  state,
  active_at: 0,
});

/** 나갔다가 주인에게 걸어 돌아오기에 넉넉한 시간(초). */
const TRIP = 60;

const isShown = ({ a, b }: Spot) => {
  const { x, y } = toScreen(a, b);
  return x > VIEW.x && x < VIEW.x + VIEW.w && y > VIEW.y && y < VIEW.y + VIEW.h;
};

const openTavern = () => {
  const guests = createGuests();
  const pets = createPets(guests);
  return {
    guests,
    pets,
    /** 목록을 한 번 읽고, 화면처럼 1/60초씩 시간을 보내며 프레임마다 본다. */
    read(sessions: RunningSession[], seconds: number, look: (pet: Pet) => void = () => {}) {
      guests.follow(sessions);
      pets.follow(sessions);
      for (let i = 0; i < seconds * 60; i += 1) {
        guests.update(1 / 60);
        pets.update(1 / 60);
        pets.list().forEach(look);
      }
    },
  };
};

describe("주점의 펫", () => {
  it("서브에이전트는 그것을 부른 세션의 펫으로 나온다", () => {
    const { guests, pets, read } = openTavern();
    // 두 주인은 서로 다른 테이블에 앉아 있다
    const sessions = (state: Subagent["state"]) => [
      session("shop", "idle", [agent("shop-1", state)]),
      session("diary", "idle", [agent("diary-1", state), agent("diary-2", state, "2차 리뷰")]),
    ];
    const callers = { "shop-1": "shop", "diary-1": "diary", "diary-2": "diary" };
    const owners = () => Object.fromEntries(pets.list().map((p) => [p.id, p.owner]));

    read(sessions("running"), TRIP);
    expect(owners()).toEqual(callers);
    // 목도리는 주인의 망토와 같은 색이고, 역할은 맡은 일로 가른다
    const cloaks = Object.fromEntries(guests.list().map((g) => [g.id, g.cloak]));
    expect(cloaks.shop).not.toBe(cloaks.diary);
    for (const p of pets.list()) expect(p.cloak).toBe(cloaks[p.owner]);
    expect(Object.fromEntries(pets.list().map((p) => [p.id, p.role]))).toEqual({ "shop-1": "build", "diary-1": "build", "diary-2": "review" });
    // 목록의 순서가 바뀌어도 주인은 그대로다
    read(sessions("running").reverse(), TRIP);
    expect(owners()).toEqual(callers);

    // 점검은 부른 세션의 곁에서 받는다
    const nearest: Record<string, string> = {};
    const checking: Record<string, number> = {};
    read(sessions("finished"), TRIP, ({ id, stage, at }) => {
      if (stage !== "check") return;
      checking[id] = (checking[id] ?? 0) + 1 / 60;
      const far = (g: { at: typeof at }) => Math.hypot(g.at.a - at.a, g.at.b - at.b);
      nearest[id] = guests.list().reduce((p, q) => (far(q) < far(p) ? q : p)).id;
    });
    expect(nearest).toEqual(callers);
    for (const id of Object.keys(callers)) expect(checking[id]).toBeGreaterThan(3);
  });

  it("끝나지 않은 서브에이전트의 펫은 돌아오지 않는다", () => {
    const { pets, read } = openTavern();
    const returned = new Set<string>();
    const look = ({ id, stage }: Pet) => {
      if (stage === "back" || stage === "check") returned.add(id);
    };
    const started = ["done", "running", "stopped", "missing"].map((id) => agent(id, "running"));
    read([session("s", "busy", started)], TRIP, look);
    // 주인이 쉬고 있어도 맡긴 일은 끝난 것이 아니다
    read([session("s", "idle", started)], TRIP, look);
    expect([...returned]).toEqual([]);

    // 하나는 끝났고, 하나는 아직 돌고, 하나는 멈췄고, 하나는 목록에서 빠져 끝났는지 모른다
    const later = [agent("done", "finished"), agent("running", "running"), agent("stopped", "stopped")];
    const left: boolean[] = [];
    for (let i = 0; i < 3; i += 1) {
      read([session("s", "idle", later)], TRIP, look);
      left.push(pets.list().some((p) => p.id === "missing"));
    }
    // 기록이 쓰이는 순간에 읽으면 한 번은 빠질 수 있다
    expect(left).toEqual([true, false, false]);
    expect([...returned]).toEqual(["done"]);
  });

  it("화면을 열기 전에 끝난 서브에이전트는 펫으로 나오지 않는다", () => {
    const { read } = openTavern();
    const seen = new Set<string>();
    const agents = [agent("old", "finished"), agent("now", "running")];
    for (let i = 0; i < 2; i += 1) read([session("s", "busy", agents)], TRIP, ({ id }) => seen.add(id));
    expect([...seen]).toEqual(["now"]);
  });

  it("멈춘 서브에이전트의 펫은 꾸러미 없이 사라진다", () => {
    const { pets, read } = openTavern();
    const agents = (state: Subagent["state"]) => [agent("cut", state), agent("other", "running")];
    const ids = () => pets.list().map((p) => p.id).sort();
    read([session("s", "busy", agents("running"))], TRIP);
    expect(ids()).toEqual(["cut", "other"]);

    const stages = new Set<Pet["stage"]>();
    read([session("s", "busy", agents("stopped"))], TRIP, ({ id, stage }) => {
      if (id === "cut") stages.add(stage);
    });
    expect(ids()).toEqual(["other"]);
    // 꾸러미는 돌아올 때와 점검받을 때 들고 있다
    expect([...stages]).not.toContain("back");
    expect([...stages]).not.toContain("check");
  });

  it("끝난 뒤 다시 불린 서브에이전트의 펫은 다시 나간다", () => {
    // 점검까지 마친 뒤와, 아직 돌아오는 길일 때
    for (const rest of [TRIP, 1]) {
      const { pets, read } = openTavern();
      const as = (state: Subagent["state"]) => [session("s", "idle", [agent("again", state)])];
      const stages = () => pets.list().map((p) => p.stage);
      read(as("running"), TRIP);
      read(as("finished"), rest);

      read(as("running"), TRIP);
      expect({ rest, stages: stages() }).toEqual({ rest, stages: ["work"] });
      // 두 번째 결과도 가져온다
      const seen = new Set<Pet["stage"]>();
      read(as("finished"), TRIP, ({ stage }) => seen.add(stage));
      expect([...seen]).toContain("check");
    }
  });

  it("주인이 걷고 있거나 의자가 없어도 결과를 가져와 점검받는다", () => {
    // 걷는 주인은 끝나는 때마다 길의 다른 곳에 있다. 한 바퀴는 33초쯤이다
    for (const [status, later] of [["busy", 0], ["busy", 8], ["busy", 16], ["busy", 24], ["idle", 0]] as const) {
      const { guests, pets, read } = openTavern();
      // 의자 여덟이 먼저 온 세션으로 차 있다
      const before = Array.from({ length: 8 }, (_, i) => ({ ...session(`g${i}`, "idle", []), repo: "/work/s" }));
      const as = (state: Subagent["state"]) => [...before, session("s", status, [agent("job", state)])];
      read(as("running"), TRIP + later);
      expect(guests.list().some((g) => g.id === "s")).toBe(status === "busy");
      const seen = new Set<Pet["stage"]>();
      read(as("finished"), TRIP * 2, ({ stage, at }) => {
        // 주인의 곁이고, 주인이 보이지 않으면 그 프로젝트의 테이블 곁이다
        const by = guests.list().find((g) => g.id === "s")?.at ?? TABLES[0];
        if (Math.hypot(at.a - by.a, at.b - by.b) < 10) seen.add(stage);
        if (stage === "check") expect(isShown(at)).toBe(true);
      });
      expect({ status, checked: seen.has("check"), left: pets.list().length }).toEqual({ status, checked: true, left: 0 });
    }
  });

  it("주인이 떠나면 펫도 떠난다", () => {
    const { pets, read } = openTavern();
    read([session("s", "busy", [agent("job", "running")])], TRIP);
    // 한 번 빠진 것은 읽다 놓친 것일 수 있다
    read([], 1);
    expect(pets.list()).toHaveLength(1);
    read([], 1);
    expect(pets.list()).toEqual([]);
  });

  it("일하는 펫은 길에 서지 않고, 보이는 자리를 세션끼리 나눠 쓴다", () => {
    const { pets, read } = openTavern();
    const owners = ["s", "t", "u"];
    const done = new Set<string>();
    const all = () => owners.map((o) => session(o, "busy", Array.from({ length: 10 }, (_, i) => `${o}${i}`).map((id) => agent(id, done.has(id) ? "finished" : "running"))));
    // 처음과, 보이던 여덟이 끝나 화면 밖의 펫이 마당으로 옮긴 뒤
    for (const left of [30, 22]) {
      // 걸어 들어오는 동안에도 일하는 중이고, 길을 밟지 않는다
      const seen = new Set<Pet["stage"]>();
      // 떠난 펫의 자리는 그다음에 읽을 때 준다. 화면처럼 2초마다 읽는다
      for (let i = 0; i < TRIP; i += 1)
        read(all(), 2, ({ id, stage, at }) => {
          if (left === 22 && !done.has(id)) seen.add(stage);
          if (stage === "work") expect(at.a).toBeLessThan(36);
        });
      expect([...seen]).toEqual(left === 22 ? ["work"] : []);
      expect(pets.list().map((p) => p.stage)).toEqual(Array(left).fill("work"));
      const shown = pets.list().filter(({ at }) => isShown(at));
      expect(new Set(shown.map((p) => p.owner))).toEqual(new Set(owners));
      expect(shown).toHaveLength(8);
      expect(new Set(shown.map(({ at }) => `${at.a} ${at.b}`)).size).toBe(8);
      for (const p of shown) done.add(p.id);
    }
  });

  it("가려졌다 돌아오면 도는 펫은 이미 일하고 있고, 그사이 끝난 펫은 몰려오지 않는다", () => {
    const { guests, pets, read } = openTavern();
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const first = ids.map((id) => agent(id, "running"));
    read([session("s", "idle", first)], TRIP);
    // 하나는 막 두루마리를 받는 중에 가려진다
    read([session("s", "idle", [...first, agent("known", "running")])], 1);
    const now = [session("s", "idle", [...ids.map((id) => agent(id, "finished")), agent("known", "running"), agent("new", "running")])];
    guests.catchUp(now);
    pets.catchUp(now);
    expect(pets.list().filter((p) => p.agent.state === "running").map((p) => [p.id, p.stage])).toEqual([["known", "work"], ["new", "work"]]);
    const back = new Set<string>();
    read(now, TRIP, ({ id, stage }) => {
      if (stage === "back") back.add(id);
    });
    expect(back.size).toBe(3);
    expect(pets.list().map((p) => p.id)).toEqual(["known", "new"]);
  });

  it("주인은 곁에 있는 펫만 살핀다", () => {
    const { guests, pets, read } = openTavern();
    const as = (status: string, state: Subagent["state"]) => [session("s", status, [agent("job", state)])];
    const checked = () => checkedBy(guests.list()[0], pets.list())?.id;
    const untilCheck = (status: string) => {
      read(as(status, "running"), TRIP);
      for (let i = 0; i < 600 && pets.list()[0].stage !== "check"; i += 1) read(as(status, "finished"), 0.2);
      expect(checked()).toBe("job");
    };
    untilCheck("idle");
    // 점검 중에 일어나 떠난다
    read(as("busy", "finished"), 1);
    expect([pets.list()[0].stage, checked()]).toEqual(["check", undefined]);

    // 길에서 따라 걷다가 화면이 가려진 사이 주인이 돌아가 앉았다
    untilCheck("busy");
    guests.catchUp(as("idle", "finished"));
    pets.catchUp(as("idle", "finished"));
    expect(pets.list()).toEqual([]);
  });

  it("여럿이 한꺼번에 받으러 와도 서로와 앉은 손님을 덮지 않는다", () => {
    const { guests, pets, read } = openTavern();
    const as = (jobs: number) => ["a", "b", "c", "d"].map((id) => ({ ...session(id, "idle", Array.from({ length: jobs }, (_, i) => agent(`${id}${i}`, "running"))), repo: "/work/one" }));
    read(as(0), TRIP);
    // 두루마리를 받는 동안은 곁에 서 있다
    read(as(2), 1, ({ stage, walking }) => expect({ stage, walking }).toEqual({ stage: "out", walking: false }));
    const spots = [...pets.list(), ...guests.list()].map(({ at }) => toScreen(at.a, at.b));
    expect(spots).toHaveLength(12);
    // 손님끼리는 의자의 간격이다
    const gaps = spots.slice(0, 8).flatMap((p, i) => spots.slice(i + 1).map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
    expect(Math.min(...gaps)).toBeGreaterThan(28);
  });
});
