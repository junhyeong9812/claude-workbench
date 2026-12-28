import { expect, it } from "vitest";
import { createGuests } from "./guests";
import { createPets } from "./pets";
import { createTags, type Plate } from "./tags";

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
});
