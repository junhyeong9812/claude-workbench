import { describe, expect, it } from "vitest";
import { CLOAKS, PALETTE } from "../colors";
import { toScreen } from "../layout";
import type { Pet } from "../pets";
import type { Batch, Fx } from "../pixelcore/gfx/renderer.js";
import type { Facing } from "./adventurer";
import { BIRDS } from "./animals/birds";
import { BUGS } from "./animals/bugs";
import { FARM } from "./animals/farm";
import { FOREST } from "./animals/forest";
import { FOWL } from "./animals/fowl";
import { MYTH } from "./animals/myth";
import { REPTILES } from "./animals/reptiles";
import { SAVANNA } from "./animals/savanna";
import { SEA } from "./animals/sea";
import { WILD } from "./animals/wild";
import { Dots, type Run } from "./dots";
import { LETTERS } from "./inks";
import { ANIMALS, type Cargo, PET_NAMES, type PetPose, SPECIES, type Species } from "./pet";
import { drawPet, petBoxOf, pictureOfPet, WORK } from "./stage";
import { wayThrough } from "./walker";

// 걷기는 4번째 장을 본다. 발이 모이거나 날개가 같은 자리에 온 장은 서 있는 그림과 같을 수 있다
const POSES: PetPose[] = [
  ...(["stand", "sniff", "inspect", "take"] as const).map((act) => ({ act, step: 2 })),
  ...([undefined, "scroll", "parcel", "planks"] as (Cargo | undefined)[]).map((cargo) => ({ act: "walk" as const, step: 4, cargo })),
];
const FACINGS: Facing[] = ["a+", "b+", "b-", "a-"];
/** 날거나 떠다니거나 기어서, 디디는 발이 없는 동물. */
const FOOTLESS = new Set<Species>(["dragon", "owl", "parrot", "eagle", "hummingbird", "puffin", "gull", "bee", "butterfly", "dragonfly", "bat", "phoenix", "jellyfish", "whale", "snake", "snail"]);
/** 두 발을 모아 뛰어서 한 바퀴에 한 번만 딛는 동물. */
const HOPPERS = new Set<Species>(["fennec", "sparrow", "toucan", "seal", "squirrel", "weasel", "rabbit", "goat", "kangaroo", "frog"]);
/** 꽁지나 앞발, 배가 발보다 아래에 있는 동물. 두더지의 먼 발은 앞발에 가린다. */
const LOW_BODIED = new Set<Species>(["toucan", "mole", "seal"]);

const runsOf = (species: Species, facing: Facing, pose: PetPose) => pictureOfPet({ species, cloak: "blue", facing }, pose).runs;
const topOf = (runs: Run[]) => -Math.min(...runs.map((r) => r.y));
const isScarf = (r: Run) => CLOAKS.blue.includes(r.color);
const petOf = (more: Partial<Pet>) => ({ cloak: "blue", facing: "a+", stage: "work", role: "scout", walking: false, step: 0, since: 9, at: { a: 20, b: 20 }, ...more }) as Pet;
/** 장면에 그려진 펫의 토막들과 그림자의 가운데. 펫의 발 밑에서 잰다. */
function sceneOf(p: Pet) {
  const at = toScreen(p.at.a, p.at.b);
  const [x, y] = [Math.round(at.x), Math.floor(at.y)];
  const rects: string[] = [];
  let shadow = NaN;
  const batch = { pinZ() {}, style() {}, rect: (rx: number, ry: number, w: number, h: number, color: number) => void rects.push([rx - x, ry - y, w, h, color].join()) };
  const fx = { style() {}, ellipse: (cx: number) => void (shadow = cx - x - 0.5) };
  drawPet(batch as unknown as Batch, fx as unknown as Fx, p, 0, true);
  return { rects, shadow };
}

/** 몸 아래로 드러난 끝의 토막들(발바닥, 배, 꼬리). 화면의 자리로 적는다. */
function solesOf(runs: Run[], x: number, y: number) {
  const ends = new Map<number, number>();
  for (const r of runs) for (let i = r.x; i < r.x + r.w; i++) ends.set(i, Math.max(ends.get(i) ?? -99, r.y + r.h));
  const lowest = Math.max(...ends.values());
  const soles = new Map<string, boolean>();
  for (const [i, end] of ends) {
    if (ends.get(i - 1) === end) continue;
    let w = 1;
    while (ends.get(i + w) === end) w++;
    soles.set([x + i, w, y + end].join(), end === lowest);
  }
  return soles;
}

describe("펫의 동물", () => {
  it("모든 동물이 모든 방향과 동작에서 서로 다른 그림으로 나오고, 있는 물감만 쓰고, 종이 밖으로 잘리지 않는다", () => {
    const colors = new Set(PALETTE);
    const seen = new Map<string, string>();
    const wrong = new Set<string>();
    const [paper] = new Dots().rect(-99, -99, 198, 198, "K").picture().runs;
    let name = "";
    const { put, over } = Dots.prototype;
    const cut = (x: number, y: number) => x < paper.x || y < paper.y || x >= paper.x + paper.w || y >= paper.y + paper.h;
    const inked = new WeakMap<Dots, [x: number, y: number][]>();
    Dots.prototype.put = function (x, y, ch) {
      // 1–4는 망토의 물감이다
      if (!LETTERS[ch] && !"1234".includes(ch)) wrong.add(`${name}: 없는 물감 ${ch}`);
      if (!inked.has(this)) inked.set(this, []);
      inked.get(this)!.push([x, y]);
      put.call(this, x, y, ch);
    };
    Dots.prototype.over = function (under, how = {}) {
      const { flip, dx = 0, dy = 0 } = how;
      // 뒷모습의 돋보기는 테 끝이 2px 잘리지만, 일하는 펫은 늘 앞모습이라 장면에 나오지 않는다
      if (!name.startsWith("b- inspect") && inked.get(this)?.some(([x, y]) => cut(x, y) || cut(flip ? -x - dx : x + dx, y + dy))) wrong.add(`${name}: 종이 밖으로 잘림`);
      return over.call(this, under, how);
    };
    try {
      for (const species of SPECIES)
        for (const facing of FACINGS)
          // 왼쪽은 오른쪽을 뒤집은 것이라 한 동작만 본다
          for (const pose of facing === "a+" || facing === "b-" ? POSES : POSES.slice(0, 1)) {
            name = `${facing} ${pose.act} ${pose.cargo ?? ""} ${species}`;
            const runs = runsOf(species, facing, pose);
            const look = runs.map((r) => [r.x, r.y, r.w, r.h, r.color].join()).join(";");
            if (seen.has(look)) wrong.add(`${name} = ${seen.get(look)}`);
            if (runs.some((r) => !colors.has(r.color))) wrong.add(`${name}: 장면에 없는 색`);
            seen.set(look, name);
          }
    } finally {
      Object.assign(Dots.prototype, { put, over });
    }
    expect([...wrong]).toEqual([]);
  });

  it("묶음 사이에 같은 키가 없고, 이름이 모두 다르다", () => {
    const keys = ["fox", "penguin", "dragon", ...[FOREST, FARM, SAVANNA, WILD, BIRDS, FOWL, SEA, REPTILES, BUGS, MYTH].flatMap((pack) => Object.keys(pack))];
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    const names = Object.values(PET_NAMES);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  it("그려진 걸음에서 디딘 발은 몸이 나아가는 동안 화면의 같은 자리에 남고, 반 바퀴마다 새 발이 디딘다", () => {
    const wrong: string[] = [];
    for (const species of SPECIES.filter((s) => !FOOTLESS.has(s)))
      for (const [facing, to] of [["a+", { a: 32, b: 20 }], ["b-", { a: 20, b: 8 }]] as const) {
        const { stride } = ANIMALS[species];
        const way = wayThrough([{ a: 20, b: 20 }, to]);
        const frames = Array.from({ length: stride }, (_, px) => {
          const { at, step } = way.at(px);
          const body = toScreen(at.a, at.b);
          return solesOf(runsOf(species, facing, { act: "walk", step }), Math.round(body.x), Math.floor(body.y));
        });
        // 네 장 넘게 그 자리에 있으면 디딘 발이다. 몸은 한 장에 1px씩 나아가서 남지 않는다
        const landed = frames.flatMap((soles, q) =>
          [...soles].filter(([spot]) => !frames[q - 1]?.has(spot) && [1, 2, 3].every((n) => frames[q + n]?.has(spot))).map(([, lowest]) => ({ q, lowest })),
        );
        // 뒷모습의 발은 몸에 가려 딛는 때가 다 보이지 않는다
        const beats = facing === "b-" ? [] : HOPPERS.has(species) || species === "mole" ? [0] : [0, stride / 2];
        const missed = beats.filter((q) => !landed.some((l) => l.q === q));
        if (!landed.length || missed.length) wrong.push(`${species} ${facing}: ${missed.join()}번째 px에 딛는 발이 없다`);
        if (facing === "a+" && !LOW_BODIED.has(species) && !landed.some((l) => l.lowest && l.q === 0)) wrong.push(`${species}: 가장 앞의 발이 미끄러진다`);
      }
    expect(wrong).toEqual([]);
  });

  it("일하는 동안 목도리가 여우만큼은 보인다", () => {
    // 여우가 가장 적게 보이는 장면(고개를 깊이 숙인 장)이 13px이다
    const hidden = SPECIES.flatMap((species) =>
      Object.values(WORK).flatMap((work) =>
        [0, 1, 2, 3].flatMap((step) => {
          const seen = runsOf(species, "a+", { ...work, step }).filter(isScarf).reduce((sum, r) => sum + r.w * r.h, 0);
          return seen < 13 ? [`${species} ${work.act} ${step}: ${seen}px`] : [];
        }),
      ),
    );
    expect(hidden).toEqual([]);
  });

  it("살피거나 종이를 보느라 몸을 기울여도 디딘 발은 움직이지 않는다", () => {
    const moved = (["hamster", "chick", "spider"] as const).flatMap((species) => {
      const { aside } = ANIMALS[species];
      // 가장 앞에 디딘 발의 왼쪽 끝과 바닥 줄. 오른쪽 절반은 종이와 발자국이 있고, 기운 몸에 가린다
      const footOf = (act: PetPose["act"], step: number) => {
        const lowest = [...solesOf(runsOf(species, "a+", { act, step }).filter((r) => r.x < 0), act === "inspect" ? -aside : 0, 0)].filter(([, low]) => low).map(([spot]) => spot.split(",").map(Number));
        return `${Math.min(...lowest.map(([x]) => x))},${lowest[0][2]}`;
      };
      const still = footOf("stand", 0);
      return (["sniff", "inspect"] as const).flatMap((act) => [0, 1, 2, 3].filter((step) => footOf(act, step) !== still).map((step) => `${species} ${act} ${step}: ${footOf(act, step)} (서면 ${still})`));
    });
    expect(moved).toEqual([]);
  });

  it("떠 있는 몸이 살피러 나아가거나 종이에서 비켜서면 그림자도 함께 간다", () => {
    const apart = (["bee", "butterfly", "dragonfly", "whale", "jellyfish", "hummingbird"] as const).flatMap((species) =>
      (["a+", "b+"] as const).flatMap((facing) =>
        (["scout", "review"] as const).flatMap((role) => {
          const scarfAt = (act: PetPose["act"]) => Math.min(...runsOf(species, facing, { act, step: 0 }).filter(isScarf).map((r) => r.x));
          const [body, { shadow }] = [scarfAt(WORK[role].act) - scarfAt("stand"), sceneOf(petOf({ species, facing, role }))];
          return body && body === shadow ? [] : [`${species} ${facing} ${role}: 몸 ${body}px, 그림자 ${shadow}px`];
        }),
      ),
    );
    expect(apart).toEqual([]);
  });

  it("몸의 자리는 서 있는 키와 맞고, 걷거나 나는 동안에도 머리 끝까지 닿는다", () => {
    const wrong = SPECIES.flatMap((species) => {
      const { tall, leap, stride } = ANIMALS[species];
      const still = topOf(runsOf(species, "a+", { act: "stand", step: 0 }));
      const highest = Math.max(...(["a+", "b-"] as const).flatMap((facing) => Array.from({ length: stride }, (_, step) => topOf(runsOf(species, facing, { act: "walk", step, cargo: "scroll" })))));
      const p = petOf({ species, stage: "out", walking: true });
      const box = Math.floor(toScreen(p.at.a, p.at.b).y) - petBoxOf(p).y;
      return [
        ...(Math.abs(still - tall) > 1 ? [`${species}: 키 ${tall}, 그림 ${still}`] : []),
        // 머리의 테두리와 숨 쉬는 1px은 벗어나도 된다
        ...(highest - box > 2 || (leap && box > highest) ? [`${species}: 걷는 자리 ${box}, 그림 ${highest}`] : []),
      ];
    });
    expect(wrong).toEqual([]);
  });

  it("장면에서 걷는 펫은 그 동물의 보폭마다 같은 걸음을 되풀이한다", () => {
    const step = 3;
    const wrong = SPECIES.filter((species) => {
      const { rects } = sceneOf(petOf({ species, stage: "out", walking: true, step: ANIMALS[species].stride + step }));
      return rects.join(";") !== runsOf(species, "a+", { act: "walk", step, cargo: "scroll" }).map((r) => [r.x, r.y, r.w, r.h, r.color].join()).join(";");
    });
    expect(wrong).toEqual([]);
  });
});
