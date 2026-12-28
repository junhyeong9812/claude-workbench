import { describe, expect, it } from "vitest";
import type { RunningSession, Subagent } from "../state/runningSessions";
import { createGuests } from "./guests";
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
  parent_agent_id: null,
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
});
