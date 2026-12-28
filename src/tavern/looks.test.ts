import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunningSession, Subagent } from "../state/runningSessions";
import { type Job, JOBS } from "./cast/adventurer";
import type { Species } from "./cast/pet";
import type { Look } from "./looks";
import type { Role } from "./roles";

const SHOP = "/work/shop";
/** 폴더 이름이 SHOP과 같은 다른 프로젝트. */
const OLD_SHOP = "/old/shop";
const DIARY = "/work/diary";

/** 역할마다 하나씩 맡긴 일. */
const ERRANDS: Record<Role, Pick<Subagent, "agent_type" | "description">> = {
  scout: { agent_type: "explorer", description: "호출처 찾기" },
  review: { agent_type: "general-purpose", description: "2차 리뷰" },
  build: { agent_type: "general-purpose", description: "화면 구현" },
};
const ROLES = Object.keys(ERRANDS) as Role[];
/** 고르지 않았을 때 역할마다 나오는 동물. */
const USUAL: Record<Role, Species> = { scout: "fox", review: "penguin", build: "dragon" };

/** 프로젝트마다 세션 여덟. 첫 세션이 역할마다 펫을 하나씩 데리고 있다. */
const sessionsOf = (repo: string): RunningSession[] =>
  Array.from({ length: 8 }, (_, i) => ({
    pid: 1,
    session_id: `${repo}#${i}`,
    name: null,
    status: "idle",
    last_prompt: null,
    cwd: repo,
    repo,
    remote: false,
    subagents: i ? [] : ROLES.map((role) => ({ ...ERRANDS[role], agent_id: `${repo} ${role}`, state: "running" as const })),
  }));

/** 앱을 켜고 주점을 연다. 다시 부르면 앱을 껐다 켠 것이라, 이 PC에 저장된 것만 남는다. */
async function startApp() {
  vi.resetModules();
  const { chooseLook, lookOf, unsavedWhy } = await import("./looks");
  const { createGuests } = await import("./guests");
  const { createPets } = await import("./pets");
  const guests = createGuests();
  const pets = createPets(guests);
  const sessions = [SHOP, OLD_SHOP, DIARY].flatMap(sessionsOf);
  guests.follow(sessions);
  pets.follow(sessions);
  const jobs = (repo: string) => guests.list().filter((g) => g.session.repo === repo).map((g) => g.job);
  const animals = (repo: string) => Object.fromEntries(pets.list().filter((p) => p.owner === `${repo}#0`).map((p) => [p.role, p.species]));
  return {
    chooseLook,
    lookOf,
    unsavedWhy,
    /** 지금 화면에 선 모험가의 직업과 펫의 동물. 세션 목록을 새로 읽지 않으므로, 고른 것이 이미 나온 이들에게 바로 보여야 한다. */
    seen: (repo: string) => ({ jobs: jobs(repo), animals: animals(repo) }),
  };
}
const all = (job: Job) => Array.from({ length: 8 }, () => job);

/** 저장된 값의 한 곳을 `odd`로 바꾼 것 전부: 전체, 가지, 잎을 하나씩. */
function broken(value: unknown, odd: unknown): unknown[] {
  if (typeof value !== "object" || value === null) return [odd];
  const inside = Object.entries(value).flatMap(([key, child]) =>
    broken(child, odd).map((c) => (Array.isArray(value) ? value.map((v, i) => (String(i) === key ? c : v)) : { ...value, [key]: c })),
  );
  return [odd, ...inside];
}

describe("겉모습을 저장하기", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("다른 창에서 고른 것을 지우지 않고, 알게 되면 바로 보여 준다", async () => {
    const [here, there] = [await startApp(), await startApp()];
    here.chooseLook(SHOP, { job: "knight" });
    there.chooseLook(DIARY, { job: "bard" });
    window.dispatchEvent(new StorageEvent("storage", { key: localStorage.key(0) }));
    expect([here.lookOf(DIARY), there.lookOf(SHOP)]).toEqual([{ job: "bard" }, { job: "knight" }]);
    expect((await startApp()).lookOf(SHOP)).toEqual({ job: "knight" });
  });

  it("저장하지 못하면 고른 것을 화면에 남기고 까닭을 알리며, 다음에 고를 때 함께 저장한다", async () => {
    const { chooseLook, lookOf, unsavedWhy } = await startApp();
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("자리가 없음");
    });
    chooseLook(SHOP, { job: "knight" });
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect([lookOf(SHOP), unsavedWhy(SHOP), unsavedWhy(DIARY)]).toEqual([{ job: "knight" }, "자리가 없음", null]);

    full.mockRestore();
    chooseLook(DIARY, { job: "bard" });
    expect(unsavedWhy(SHOP)).toBeNull();
    expect((await startApp()).lookOf(SHOP)).toEqual({ job: "knight" });
  });
});

describe("겉모습 고르기", () => {
  beforeEach(() => localStorage.clear());

  it("캐릭터를 고르지 않은 프로젝트는 세션마다 직업이 정해진다", async () => {
    const { chooseLook, lookOf, seen } = await startApp();
    const usual = seen(SHOP);
    expect(new Set(usual.jobs).size).toBeGreaterThan(1);
    expect(lookOf(SHOP).job).toBeUndefined();

    // 펫만 고른 것은 캐릭터를 고른 것이 아니다
    chooseLook(SHOP, { scout: "dragon" });
    expect(seen(SHOP)).toEqual({ jobs: usual.jobs, animals: { ...USUAL, scout: "dragon" } });

    // 골랐다가 기본으로 되돌리면 세션마다의 직업이 그대로 돌아온다
    chooseLook(SHOP, { job: "knight", scout: "dragon" });
    expect(seen(SHOP).jobs).toEqual(all("knight"));
    chooseLook(SHOP, {});
    expect(seen(SHOP)).toEqual(usual);
    expect(lookOf(SHOP)).toEqual({});
  });

  it("캐릭터를 고르면 그 프로젝트의 세션이 모두 그 캐릭터가 된다", async () => {
    const { chooseLook, lookOf, seen } = await startApp();
    for (const job of JOBS) {
      chooseLook(SHOP, { job });
      expect(seen(SHOP)).toEqual({ jobs: all(job), animals: USUAL });
      expect(lookOf(SHOP)).toEqual({ job });
    }
  });

  it("한 프로젝트에서 고른 것은 다른 프로젝트를 바꾸지 않는다", async () => {
    const { chooseLook, seen } = await startApp();
    const [oldShop, diary] = [seen(OLD_SHOP), seen(DIARY)];
    chooseLook(SHOP, { job: "knight", build: "fox" });
    expect(seen(SHOP)).toEqual({ jobs: all("knight"), animals: { ...USUAL, build: "fox" } });
    expect([seen(OLD_SHOP), seen(DIARY)]).toEqual([oldShop, diary]);

    // 다른 프로젝트에서 고르거나 되돌려도 앞에서 고른 것은 그대로다
    const shop = seen(SHOP);
    chooseLook(DIARY, { job: "bard", scout: "penguin" });
    expect([seen(SHOP), seen(OLD_SHOP)]).toEqual([shop, oldShop]);
    expect(seen(DIARY)).toEqual({ jobs: all("bard"), animals: { ...USUAL, scout: "penguin" } });
    chooseLook(DIARY, {});
    expect([seen(SHOP), seen(OLD_SHOP), seen(DIARY)]).toEqual([shop, oldShop, diary]);
  });

  it("역할마다 고른 동물은 그 역할의 펫에만 나온다", async () => {
    const { chooseLook, seen } = await startApp();
    const { jobs } = seen(SHOP);
    const picks: Record<Role, Species> = { scout: "dragon", review: "fox", build: "penguin" };
    for (const role of ROLES) {
      chooseLook(SHOP, { [role]: picks[role] });
      expect(seen(SHOP)).toEqual({ jobs, animals: { ...USUAL, [role]: picks[role] } });
    }
    chooseLook(SHOP, picks);
    expect(seen(SHOP)).toEqual({ jobs, animals: picks });
  });

  it("앱을 다시 켜도 고른 것이 남는다", async () => {
    const first = await startApp();
    const usual = first.seen(OLD_SHOP);
    first.chooseLook(SHOP, { job: "cleric", scout: "dragon", review: "fox", build: "penguin" });
    first.chooseLook(OLD_SHOP, { job: "dwarf" });
    first.chooseLook(DIARY, { build: "fox" });
    const chosen = [first.seen(SHOP), first.seen(DIARY)];
    expect(chosen[0]).toEqual({ jobs: all("cleric"), animals: { scout: "dragon", review: "fox", build: "penguin" } });
    first.chooseLook(OLD_SHOP, {});

    const second = await startApp();
    expect([second.seen(SHOP), second.seen(DIARY)]).toEqual(chosen);
    // 되돌린 것도 되돌린 채 남는다
    expect(second.seen(OLD_SHOP)).toEqual(usual);

    // 다시 켠 뒤 한 프로젝트를 바꿔도 앞서 저장한 다른 프로젝트의 것은 남는다
    second.chooseLook(DIARY, { job: "mage" });
    const third = await startApp();
    expect(third.seen(SHOP)).toEqual(chosen[0]);
    expect(third.seen(DIARY)).toEqual({ jobs: all("mage"), animals: USUAL });
  });

  it("저장된 값이 깨졌거나 없는 동물이면 기본 모습으로 나온다", async () => {
    const first = await startApp();
    const [usual, usualDiary] = [first.seen(SHOP), first.seen(DIARY)];
    const look: Required<Look> = { job: "knight", scout: "penguin", review: "dragon", build: "fox" };
    first.chooseLook(SHOP, look);
    first.chooseLook(DIARY, { job: "bard" });
    const [chosen, diary] = [first.seen(SHOP), first.seen(DIARY)];
    expect(chosen).toEqual({ jobs: all("knight"), animals: { scout: "penguin", review: "dragon", build: "fox" } });
    const saved = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((key) => [key, localStorage.getItem(key)!]);
    expect(saved).not.toEqual([]);
    /** 저장된 글을 모두 바꾼 채 앱을 켠다. 저장하는 열쇠와 꼴은 보지 않는다. */
    const reopen = (change: (text: string) => string) => {
      localStorage.clear();
      for (const [key, text] of saved) localStorage.setItem(key, change(text));
      return startApp();
    };

    // JSON이 깨졌다. 다시 고르면 그때부터 저장된다
    const torn = await reopen((text) => text.slice(0, -1));
    expect(torn.seen(SHOP)).toEqual(usual);
    torn.chooseLook(SHOP, look);
    expect((await startApp()).seen(SHOP)).toEqual(chosen);

    // 한 칸이 모르는 값이면 그 칸만 기본이고 나머지는 고른 대로다. constructor는 모든 객체에 있는 이름이다
    for (const unknown of ["unicorn", "constructor", 7]) {
      const lose = async (value: string) => {
        const { seen } = await reopen((text) => text.replace(JSON.stringify(value), JSON.stringify(unknown)));
        expect(seen(DIARY)).toEqual(diary);
        return seen(SHOP);
      };
      expect(await lose(look.job)).toEqual({ ...chosen, jobs: usual.jobs });
      for (const role of ROLES) expect(await lose(look[role])).toEqual({ ...chosen, animals: { ...chosen.animals, [role]: USUAL[role] } });
    }

    // 어느 한 곳이 다른 형이어도 화면이 나오고 칸마다 고른 것이거나 기본이다
    for (const odd of [null, 7, "", [], {}, [null]]) {
      const places = Math.max(...saved.map(([, text]) => broken(JSON.parse(text), odd).length));
      for (let i = 0; i < places; i += 1) {
        const { seen } = await reopen((text) => {
          const each = broken(JSON.parse(text), odd);
          return JSON.stringify(each[Math.min(i, each.length - 1)]);
        });
        const { jobs, animals } = seen(SHOP);
        expect([usual.jobs, chosen.jobs]).toContainEqual(jobs);
        for (const role of ROLES) expect([USUAL[role], look[role]]).toContain(animals[role]);
        expect([usualDiary, diary]).toContainEqual(seen(DIARY));
      }
    }
  });
});
