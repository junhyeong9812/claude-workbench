import { expect, it, vi } from "vitest";
import { boxOf } from "./cast/stage";
import { createGuests } from "./guests";
import { createPets } from "./pets";
import { STOOLS, TABLES, tableSet, toScreen } from "./layout";
import { counterProjects, createTags, type Plate } from "./tags";

it("테이블의 이름표를 누르면 그 프로젝트를, 카운터는 이름이 다 적히지 않은 것까지 모두 넘긴다", () => {
  const repos = Array.from({ length: 8 }, (_, i) => `/work/p${i}`);
  const guests = createGuests();
  guests.follow(
    repos.map((repo) => ({ pid: 1, session_id: repo, name: null, status: "idle", last_prompt: null, cwd: repo, repo, remote: false, subagents: [] })),
  );
  const pressed: Plate[] = [];
  const layer = document.createElement("div");
  createTags(layer, (plate) => pressed.push(plate)).follow(guests, createPets(guests), { x: 0, y: 0, scale: 1 }, null);
  for (const button of layer.querySelectorAll("button")) button.click();
  expect(pressed.map((p) => p.projects.map((q) => q.repo))).toEqual([...repos.slice(0, 4).map((r) => [r]), repos.slice(4)]);
  expect(pressed[4].projects[3].name).toBe("p7");
  // 카운터만 여럿이 함께 쓰고, 창이 열린 동안의 목록은 여기서 다시 읽는다
  expect(pressed.map((p) => p.shared)).toEqual([false, false, false, false, true]);
  expect(counterProjects(guests)).toEqual(pressed[4].projects);
});

it("이름표에 마우스를 올리면 밑에 있는 이의 설명과 이은 줄이 나오지 않는다", () => {
  // 이름표가 장면을 모두 덮거나 보이지 않을 만큼 작은 두 경우를 견준다
  const [width, height] = [vi.spyOn(HTMLElement.prototype, "offsetWidth", "get"), vi.spyOn(HTMLElement.prototype, "offsetHeight", "get")];
  const shown = (size: number) => {
    width.mockReturnValue(size);
    height.mockReturnValue(size);
    const repo = "/work/shop";
    const agent = { agent_id: "a", agent_type: "explorer", description: "호출처 찾기", state: "running" as const, active_at: 0 };
    const sessions = [{ pid: 1, session_id: "s", name: "하루", status: "idle", last_prompt: null, cwd: repo, repo, remote: false, subagents: [agent] }];
    const guests = createGuests();
    guests.catchUp(sessions, sessions);
    const pets = createPets(guests);
    pets.catchUp(sessions);
    const { x, y, w, h } = boxOf(guests.list()[0]);
    const layer = document.createElement("div");
    const pairs = createTags(layer, () => {}).follow(guests, pets, { x: 0, y: 0, scale: 1 }, { x: x + w / 2, y: y + h / 2 });
    return { tip: !layer.querySelector<HTMLElement>(".tavern-tip")!.hidden, pairs: pairs.length };
  };
  expect(shown(1)).toEqual({ tip: true, pairs: 1 });
  expect(shown(2000)).toEqual({ tip: false, pairs: 0 });
  vi.restoreAllMocks();
});

it("이름표는 프로젝트의 이름으로 읽히고, 누르면 무엇을 하는지는 한 번만 읽힌다", () => {
  const repo = "/work/shop";
  const guests = createGuests();
  guests.follow([{ pid: 1, session_id: "s", name: null, status: "idle", last_prompt: null, cwd: repo, repo, remote: false, subagents: [] }]);
  const layer = document.createElement("div");
  createTags(layer, () => {}).follow(guests, createPets(guests), { x: 0, y: 0, scale: 1 }, null);
  const plate = layer.querySelector("button")!;
  expect([plate.getAttribute("aria-label"), plate.title]).toEqual(["shop", "겉모습 고르기"]);
});

it("의자는 이름표와, 떠나는 이까지 누구도 그 앞에 없을 때만 누를 수 있다", () => {
  const [width, height] = [vi.spyOn(HTMLElement.prototype, "offsetWidth", "get"), vi.spyOn(HTMLElement.prototype, "offsetHeight", "get")];
  const repo = "/work/shop";
  const agent = { agent_id: "a", agent_type: "explorer", description: "호출처 찾기", state: "running" as const, active_at: 0 };
  const sessions = [{ pid: 1, session_id: "s", name: "하루", status: "idle", last_prompt: null, cwd: repo, repo, remote: false, subagents: [agent] }];
  const guests = createGuests();
  guests.catchUp(sessions, sessions);
  const pets = createPets(guests);
  pets.catchUp(sessions);
  const [chair] = tableSet(TABLES[1], 4).seats;
  const placeAt = ({ a, b, h }: typeof chair, crowd: Partial<{ plate: number; guests: typeof guests; pets: typeof pets }> = {}) => {
    for (const side of [width, height]) side.mockReturnValue(crowd.plate ?? 1);
    const tags = createTags(document.createElement("div"), () => {});
    tags.follow(crowd.guests ?? guests, crowd.pets ?? pets, { x: 0, y: 0, scale: 1 }, null);
    return tags.chairAt(toScreen(a, b, h));
  };
  expect([placeAt(chair), placeAt(STOOLS[0])]).toEqual([1, TABLES.length]);
  expect(placeAt(chair, { plate: 2000 })).toBeUndefined();
  const [g, p] = [guests.list()[0], pets.list()[0]];
  expect(placeAt(chair, { guests: { ...guests, list: () => [{ ...g, at: chair, act: "walk" }] } })).toBeUndefined();
  expect(placeAt(chair, { pets: { ...pets, list: () => [{ ...p, at: chair, stage: "gone" }] } })).toBeUndefined();
  vi.restoreAllMocks();
});
