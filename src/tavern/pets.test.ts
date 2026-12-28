import { describe, expect, it } from "vitest";
import type { RunningSession, Subagent } from "../state/runningSessions";
import { createGuests } from "./guests";
import { TABLES, toScreen } from "./layout";
import { createPets, type Pet } from "./pets";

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

const agent = (id: string, state: Subagent["state"]): Subagent => ({
  agent_id: id,
  agent_type: "general-purpose",
  description: id,
  state,
});

/** 나갔다가 주인에게 걸어 돌아오기에 넉넉한 시간(초). */
const TRIP = 60;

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
      session("diary", "idle", [agent("diary-1", state), agent("diary-2", state)]),
    ];
    const callers = { "shop-1": "shop", "diary-1": "diary", "diary-2": "diary" };
    const owners = () => Object.fromEntries(pets.list().map((p) => [p.id, p.owner]));

    read(sessions("running"), TRIP);
    expect(owners()).toEqual(callers);
    // 목록의 순서가 바뀌어도 주인은 그대로다
    read(sessions("running").reverse(), TRIP);
    expect(owners()).toEqual(callers);

    // 점검은 부른 세션의 곁에서 받는다
    const checkedBy: Record<string, string> = {};
    read(sessions("finished"), TRIP, ({ id, stage, at }) => {
      if (stage !== "check") return;
      const far = (g: { at: typeof at }) => Math.hypot(g.at.a - at.a, g.at.b - at.b);
      checkedBy[id] = guests.list().reduce((p, q) => (far(q) < far(p) ? q : p)).id;
    });
    expect(checkedBy).toEqual(callers);
  });

  it("끝나지 않은 서브에이전트의 펫은 돌아오지 않는다", () => {
    const { read } = openTavern();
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
    for (let i = 0; i < 3; i += 1) read([session("s", "idle", later)], TRIP, look);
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
    for (const status of ["busy", "idle"]) {
      const { guests, pets, read } = openTavern();
      // 의자 여덟이 먼저 온 세션으로 차 있다
      const before = Array.from({ length: 8 }, (_, i) => ({ ...session(`g${i}`, "idle", []), repo: "/work/s" }));
      const as = (state: Subagent["state"]) => [...before, session("s", status, [agent("job", state)])];
      read(as("running"), TRIP);
      expect(guests.list().some((g) => g.id === "s")).toBe(status === "busy");
      const seen = new Set<Pet["stage"]>();
      read(as("finished"), TRIP * 2, ({ stage, at }) => {
        // 주인의 곁이고, 주인이 보이지 않으면 그 프로젝트의 테이블 곁이다
        const by = guests.list().find((g) => g.id === "s")?.at ?? TABLES[0];
        if (Math.hypot(at.a - by.a, at.b - by.b) < 10) seen.add(stage);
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
    read(owners.map((o) => session(o, "busy", Array.from({ length: 10 }, (_, i) => agent(`${o}${i}`, "running")))), TRIP * 2);
    expect(pets.list().map((p) => p.stage)).toEqual(Array(30).fill("work"));
    const shown = pets.list().filter(({ at }) => toScreen(at.a, at.b).x > 0);
    expect(new Set(shown.map((p) => p.owner))).toEqual(new Set(owners));
    const seen = shown.map((p) => p.at);
    expect(seen).toHaveLength(8);
    expect(new Set(seen.map(({ a, b }) => `${a} ${b}`)).size).toBe(8);
    expect(seen.filter(({ a }) => a > 36)).toEqual([]);
  });

  it("가려졌다 돌아오면 도는 펫은 이미 일하고 있고, 그사이 끝난 펫은 몰려오지 않는다", () => {
    const { guests, pets, read } = openTavern();
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    read([session("s", "idle", ids.map((id) => agent(id, "running")))], TRIP);
    const now = [session("s", "idle", [...ids.map((id) => agent(id, "finished")), agent("new", "running")])];
    guests.catchUp(now);
    pets.catchUp(now);
    expect(pets.list().find((p) => p.id === "new")?.stage).toBe("work");
    const back = new Set<string>();
    read(now, TRIP, ({ id, stage }) => {
      if (stage === "back") back.add(id);
    });
    expect(back.size).toBe(3);
    expect(pets.list().map((p) => p.id)).toEqual(["new"]);
  });
});
