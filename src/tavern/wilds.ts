// 마당 바깥의 풍경 — 창이 넓을 때만 보인다. 자리는 장면의 좌표로만 정해져서 창의 크기가 바뀌어도 그대로다.
import { hash2, valueNoise } from "./pixelcore/core/rng.js";
import { PixelBuf } from "./pixelcore/gfx/pixelbuf.js";
import { patternOf } from "./pixelcore/paint/form-material.js";
import { growPaint, growPlant } from "./pixelcore/paint/grow.js";
import { arcPoints, type SlantRow } from "./pixelcore/paint/slant.js";
import { BOTTLES, DIRT, GOLD, GRASS, LEAF, lightOf, STONE, YARD_WOOD } from "./colors";
import { CELL, DARK, GATE, ROAD, ROAD_TURN, SHED, VIEW, type View } from "./layout";
import { type Builder, type Cutout, material, SEED, slant, solid, sprite, stand } from "./paint";

/** 나무: 밑동의 자리(바닥 단위)와 줄기·잎의 크기. seed는 가지의 모양, leaf는 잎의 색이다. */
export type Tree = { a: number; b: number; r: number; tall: number; seed: number; leaf: number[] };

const plan = ({ a0, a1, b0, b1 }: typeof GATE) => [a0, b0, a1, b1].map((v) => v * CELL);
const GATE_AT = plan(GATE);
const SHED_AT = plan(SHED);
const [GATE_H, SHED_H] = [58, 46];
/** 밭. 길 건너와 왼쪽 아래에 있고, 이랑은 b 방향이다. */
const FIELDS = [
  { at: [424, -176, 552, -24], crop: GOLD },
  { at: [-150, 330, -40, 440], crop: LEAF },
  { at: [420, 380, 560, 520], crop: LEAF },
];
/** 웅덩이: 둥근 것 둘을 겹친다. */
const PONDS = [
  [{ a: 128, b: 470, r: 44 }, { a: 168, b: 492, r: 34 }],
  [{ a: 640, b: 60, r: 40 }, { a: 664, b: 24, r: 30 }],
];
export const WILD_CASTERS = [[...GATE_AT, 0, GATE_H + 10], [...SHED_AT, 0, SHED_H + 8]];

/** 풀이 나지 않는 곳. */
export const isBuilt = (a: number, b: number) =>
  [GATE_AT, SHED_AT, ...FIELDS.map((f) => f.at)].some(([a0, b0, a1, b1]) => a > a0 - 6 && a < a1 + 8 && b > b0 - 6 && b < b1 + 8) ||
  PONDS.flat().some((p) => Math.hypot(a - p.a, b - p.b) < p.r + 6);

/** 숲을 이루는 나무의 간격(바닥 단위). */
const STEP = 42;
/** 들의 나무. 늘 보이는 네모와 걷는 길, 헛간의 앞을 덮지 않는다. */
export function wildTrees(view: View): Tree[] {
  const corners = [0, view.w].flatMap((x) => [0, view.h + 110].map((y) => slant.plan(view.x + x, view.y + y)));
  const [from, to] = [Math.min, Math.max].map((pick) => [0, 1].map((k) => Math.floor(pick(...corners.map((c) => c[k])) / STEP)));
  const trees: Tree[] = [];
  for (let i = from[0]; i <= to[0]; i++)
    for (let j = from[1]; j <= to[1]; j++) {
      const roll = (n: number) => hash2(i * 8 + n, j, SEED + 40);
      const [a, b] = [(i + 0.15 + roll(0) * 0.7) * STEP, (j + 0.15 + roll(1) * 0.7) * STEP];
      // 숲과 빈 들이 번갈아 나온다. 주점 뒤쪽은 숲이다
      const wood = valueNoise(a / 230, b / 230, SEED + 41) + (a + b < 0 ? 0.2 : 0);
      if (roll(2) > (wood > 0.56 ? 0.85 : 0.1)) continue;
      // 스무 가지 모양이고, 끝의 다섯은 줄기가 낮은 덤불이다
      const kind = Math.floor(roll(3) * 20);
      const r = 21 + ((kind * 5) % 9);
      const tall = kind < 15 ? 44 + ((kind * 7) % 19) : r + 3;
      const [x, y] = slant.pt(a, b);
      const covers = (x0: number, y0: number, x1: number, y1: number) => x + r + 6 > x0 && x - r - 6 < x1 && y > y0 && y - tall - r < y1;
      // 이 나무의 자리에서 길의 한가운데가 지나는 높이
      const road = slant.row(0, 0) + (2 * 41 * CELL - (x - slant.pt(0, 0)[0])) / 2;
      const walked = road < slant.row(41 * CELL, (ROAD_TURN + 6) * CELL) && road > slant.row(41 * CELL, GATE.b0 * CELL);
      if (x + r < view.x || x - r > view.x + view.w || y - tall - r > view.y + view.h || y < view.y) continue;
      if (covers(VIEW.x, VIEW.y, VIEW.x + VIEW.w, VIEW.y + VIEW.h) || covers(-150, 140, 0, 260)) continue;
      if ((a > ROAD.a0 * CELL - 16 && a < ROAD.a1 * CELL + 16 && b > GATE.b0 * CELL) || (walked && y > road - 50 && y - tall - r < road + 24)) continue;
      if (isBuilt(a, b) || isBuilt(a - 20, b - 20)) continue;
      trees.push({ a, b, r, tall, seed: SEED + 20 + kind, leaf: kind % 4 === 3 ? GRASS : LEAF });
    }
  return trees;
}

/** 단순화: 나무 그림은 앱을 끌 때까지 버리지 않는다. 들의 스무 가지와 마당의 여섯뿐이다. */
const cuts = new Map<number, Cutout>();
export function tree(s: Builder, { a, b, r, tall, seed, leaf }: Tree) {
  let cut = cuts.get(seed);
  if (!cut) {
    const [x, y] = [r + 16, tall + r + 16];
    cut = { pb: new PixelBuf(x * 2, y + 6), x, y };
    const plant = growPlant({ root: [x, y], envelope: { ellipse: [x, y - tall, r + 3, r] }, seed });
    growPaint(cut.pb, plant, { ramp: YARD_WOOD, leafRamp: leaf, mat: lightOf(YARD_WOOD), leafMat: lightOf(leaf) });
    cuts.set(seed, cut);
  }
  stand(s, a, b, cut);
}

export function paintWilds(s: Builder) {
  for (const pond of PONDS) paintPond(s, pond);
  for (const f of FIELDS) paintField(s, f);
  gate(s);
  shed(s);
  milestone(s, (ROAD.a1 + 1.5) * CELL, (ROAD_TURN + 1.5) * CELL);
}

function paintPond(s: Builder, pond: (typeof PONDS)[number]) {
  for (const { a, b, r } of pond) s.disc(a, b, r + 5, material(DIRT, 3));
  for (const { a, b, r } of pond) s.disc(a, b, r, material(BOTTLES[3], 1));
  for (const { a, b, r } of pond) s.disc(a + 4, b + 4, r - 9, material(BOTTLES[3], 2, { pattern: patternOf("streaks", { cell: [22, 4], seed: SEED, amount: 0.3 }) }));
  pond.forEach(({ a, b, r }, k) => {
    for (let i = 0; i < 9; i++) {
      const turn = (i + hash2(i, k, SEED + 60)) * 0.7;
      const [p, q] = [a + Math.cos(turn) * (r + 3), b + Math.sin(turn) * (r + 3)];
      if (pond.some((o) => Math.hypot(p - o.a, q - o.b) < o.r)) continue;
      sprite(s, p, q, 0, ["..d..", "d.d.d", "d.g.d", "g.g.g", "ggggg", ".ggg."], { d: [DIRT, 3], g: [GRASS, 4] });
    }
  });
}

function paintField(s: Builder, { at: [a0, b0, a1, b1], crop }: (typeof FIELDS)[number]) {
  s.flat(a0, b0, a1, b1, material(DIRT, 3));
  for (let a = a0 + 6; a < a1 - 4; a += 13) {
    s.flat(a - 3, b0 + 3, a + 3, b1 - 3, material(DIRT, 4));
    for (let b = b0 + 6; b < b1 - 4; b += 8) {
      const roll = hash2(a, b, SEED + 61);
      if (roll < 0.12) continue;
      if (crop === GOLD) sprite(s, a, b, 0, roll < 0.55 ? [".h..h.", "hwh.hw", "wdwhwd", ".wdwd.", "..dd.."] : ["h..h..", "wh.whh", "dwhwdw", ".dwdw.", "..dd.."], { h: [GOLD, 3], w: [GOLD, 2], d: [GOLD, 1] });
      else sprite(s, a, b, 0, [".l.ll.", "llgllg", "glggl.", ".gggg."], { l: [LEAF, roll < 0.6 ? 5 : 4], g: [LEAF, 3] });
    }
  }
}

/** 테를 두른 문. `DARK`만큼 들어간 곳부터 캄캄하다. 테가 밝아야 밤에도 벽과 문이 구별된다. */
const mouth = (face: string, trim: number[][], outline: number[][], ramp: number[]): SlantRow[] => [
  { kind: "patch", face, outline: trim, material: material(ramp, 6) },
  { kind: "opening", face, outline, deep: DARK * CELL, material: material(ramp, 1), back: material(ramp, 0) },
];

/** 길 위에 선 돌 문루. */
function gate(s: Builder) {
  const [a0, b0, a1, b1] = GATE_AT;
  const stone = patternOf("courses", { cell: [12, 6], seed: SEED + 2, bond: "rubble", relief: 0 });
  const tiles = patternOf("scales", { cell: 6, seed: SEED, relief: 0 });
  s.build([
    { kind: "box", at: [a0, b0, a1, b1], h: GATE_H, ...solid(STONE, 5, { pattern: stone }) },
    ...mouth("b+", [[13, 0], [83, 0], [83, 40], [75, 51], [61, 56], [35, 56], [21, 51], [13, 40]], [[18, 0], [78, 0], [78, 38], [72, 47], [60, 51], [36, 51], [24, 47], [18, 38]], STONE),
    { kind: "prism", along: "b", from: b0 - 4, to: b1 + 4, profile: [[a0 - 6, GATE_H - 2], [(a0 + a1) / 2, GATE_H + 24], [a1 + 6, GATE_H - 2]], ...solid(YARD_WOOD, 2, { pattern: tiles, top: { pattern: tiles } }) },
  ]);
}

/** 펫들의 헛간. */
function shed(s: Builder) {
  const [a0, b0, a1, b1] = SHED_AT;
  const boards = patternOf("boards", { cell: [50, 6], along: "v", seed: SEED, relief: 0 });
  const tiles = patternOf("scales", { cell: 6, seed: SEED, relief: 0 });
  s.build([
    { kind: "box", at: [a0, b0, a1, b1], h: SHED_H, ...solid(YARD_WOOD, 4, { pattern: boards }) },
    ...mouth("a+", [[4, 0], [46, 0], [46, 44], [4, 44]], [[7, 0], [43, 0], [43, 41], [7, 41]], YARD_WOOD),
    { kind: "prism", along: "a", from: a0 - 4, to: a1 + 4, profile: [[b0 - 4, SHED_H - 2], [(b0 + b1) / 2, SHED_H + 18], [b1 + 4, SHED_H - 2]], ...solid(YARD_WOOD, 2, { pattern: tiles, top: { pattern: tiles } }) },
  ]);
}

/** 걷는 이가 되돌아서는 곳의 돌 이정표. */
function milestone(s: Builder, a: number, b: number) {
  s.build([
    { kind: "prism", plan: arcPoints(a, b, 9, 9, 0, 360, 12), h: 3, ...solid(STONE, 4) },
    { kind: "box", at: [a - 4, b - 4, a + 4, b + 4], h: [3, 24], ...solid(STONE, 5) },
    { kind: "patch", face: "b+", at: [1.5, 9, 6.5, 17], material: material(STONE, 2) },
  ]);
}
