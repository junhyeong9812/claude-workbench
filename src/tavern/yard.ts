import { hash2 } from "./pixelcore/core/rng.js";
import { patternOf } from "./pixelcore/paint/form-material.js";
import { shapeEdge } from "./pixelcore/paint/form-shape.js";
import { growPaint, growPlant } from "./pixelcore/paint/grow.js";
import { arcPoints, type SlantRow } from "./pixelcore/paint/slant.js";
import { DIRT, CLOTH, GOLD, GRASS, IRON, LEAF, lightOf, PLASTER, STONE, YARD_WOOD } from "./colors";
import { CELL, DOOR, ROAD, ROOM, VIEW } from "./layout";
import { type Builder, grain, material, SEED, slant, solid, sprite, stand } from "./paint";
import { lanternCase } from "./room";

/** 나무: 밑동의 자리와 줄기·잎의 크기. */
const TREES = [
  { a: -58, b: 92, r: 27, tall: 62 },
  { a: -40, b: 190, r: 25, tall: 58 },
  { a: 74, b: -62, r: 26, tall: 56 },
  { a: 178, b: -56, r: 24, tall: 58 },
  { a: 262, b: -56, r: 26, tall: 64 },
  { a: 112, b: 316, r: 22, tall: 48 },
];
/** 길가 등불(유리의 가운데). */
export const YARD_LANTERNS = [
  { a: 294, b: 100, h: 33 },
  { a: 294, b: 196, h: 33 },
  { a: 375, b: 40, h: 33 },
];
/** 밤의 바깥을 비추는 빛: 길가 등불, 문과 앞쪽으로 새어 나오는 빛. power는 한밤의 세기, sway는 흔들림. */
export const YARD_LIGHTS = [
  ...YARD_LANTERNS.map((l) => ({ ...l, radius: 85, power: 0.42, sway: 0.03 })),
  { a: DOOR.a * CELL + 16, b: DOOR.b * CELL, h: 20, radius: 85, power: 0.34, sway: 0 },
  { a: (ROOM.a * CELL) / 2, b: ROOM.b * CELL + 12, h: 20, radius: 100, power: 0.26, sway: 0 },
];
const FENCES = [
  { line: [290, -90, 290, 92] },
  { line: [368, 50, 368, 170] },
  { line: [368, -80, 368, 30] },
  { line: [290, 204, 290, 300] },
];
const POST_GAP = 26;

/** 바깥에 그림자를 드리우는 것. 상자는 [a0, b0, a1, b1, h0, h1], 둥근 것은 가운데와 반지름. */
export const CASTERS = {
  boxes: [
    [ROOM.a * CELL, 0, ROOM.a * CELL + 6, (DOOR.b - DOOR.w / 2) * CELL, 0, 7],
    [ROOM.a * CELL, (DOOR.b + DOOR.w / 2) * CELL, ROOM.a * CELL + 6, ROOM.b * CELL + 6, 0, 7],
    [-7, ROOM.b * CELL, ROOM.a * CELL + 6, ROOM.b * CELL + 6, 0, 7],
    [-7, -7, 0, ROOM.b * CELL, 0, 62],
    [-7, -7, ROOM.a * CELL, 0, 0, 62],
    [ROOM.a * CELL + 7, (DOOR.b - DOOR.w / 2) * CELL - 6, ROOM.a * CELL + 35, (DOOR.b - DOOR.w / 2) * CELL - 3, 0, 38],
    ...FENCES.flatMap(({ line: [a, b0, , b1] }) => [
      [a - 1, b0, a + 1, b1, 11, 14],
      [a - 1, b0, a + 1, b1, 5, 8],
      ...Array.from({ length: Math.floor((b1 - b0) / POST_GAP) + 1 }, (_, i) => [a - 2, b0 + i * POST_GAP - 2, a + 2, b0 + i * POST_GAP + 2, 0, 17]),
    ]),
    ...YARD_LANTERNS.map(({ a, b }) => [a - 9, b - 2, a - 5, b + 2, 0, 42]),
    ...TREES.map(({ a, b, tall }) => [a - 2.5, b - 2.5, a + 2.5, b + 2.5, 0, tall * 0.6]),
  ],
  balls: TREES.map(({ a, b, r, tall }) => ({ a, b, h: tall, r: r * 0.95, rh: r * 0.9 })),
};

export function paintYard(s: Builder) {
  ground(s);
  for (const f of FENCES) fence(s, f.line);
  for (const l of YARD_LANTERNS) lampPost(s, l);
  signpost(s, 286, 76);
  woodpile(s, 150, 262);
  well(s, 214, 274);
  TREES.forEach((t, i) => tree(s, t, i));
  tufts(s);
}

function ground(s: Builder) {
  s.flat(-420, -420, 700, 700, material(GRASS, 4, { pattern: patternOf("streaks", { cell: [26, 9], seed: SEED, amount: 0.25 }), wear: 0.3 }));
  const earth = material(DIRT, 5, { pattern: patternOf("streaks", { cell: [30, 5], seed: SEED, along: "v", amount: 0.15 }), wear: 0.3 });
  const verge = material(DIRT, 3, { pattern: patternOf("grain", { cell: 9, seed: SEED, align: "none" }) });
  const ragged = (amp: number, seed: number) => (shape: object) => shapeEdge(shape as never, { kind: "wobble", amp, cell: 13, seed });
  const [a0, a1, b0, b1] = [ROAD.a0, ROAD.a1, ROAD.b0, ROAD.b1].map((v) => v * CELL);
  const [d0, d1] = [(DOOR.b - DOOR.w / 2) * CELL, (DOOR.b + DOOR.w / 2) * CELL];
  s.flat(a0 - 5, b0, a1 + 5, b1, verge, ragged(5, SEED));
  s.flat(ROOM.a * CELL + 2, d0 - 6, a0 + 8, d1 + 6, verge, ragged(4, SEED + 1));
  s.flat(a0, b0, a1, b1, earth, ragged(3, SEED + 2));
  s.flat(ROOM.a * CELL + 2, d0, a0 + 12, d1, earth, ragged(2, SEED + 3));
  // 수레바퀴 자국과 박힌 돌
  for (const a of [a0 + 20, a1 - 20]) s.flat(a - 2, b0, a + 2, b1, material(DIRT, 4), ragged(2, a));
  for (let i = 0; i < 46; i++) {
    const a = a0 + 3 + hash2(i, 1, SEED) * (a1 - a0 - 6);
    const b = b0 + hash2(i, 2, SEED) * (b1 - b0);
    const n = 1.5 + hash2(i, 3, SEED) * 2.5;
    s.flat(a - n, b - n, a + n, b + n, material(DIRT, i % 3 ? 6 : 3));
  }
}

function fence(s: Builder, [a, b0, , b1]: number[]) {
  const rows: SlantRow[] = [
    { kind: "box", at: [a - 1, b0, a + 1, b1], h: [11, 14], ...solid(YARD_WOOD, 4, { pattern: grain(24) }) },
    { kind: "box", at: [a - 1, b0, a + 1, b1], h: [5, 8], ...solid(YARD_WOOD, 4, { pattern: grain(24) }) },
  ];
  for (let b = b0; b <= b1; b += POST_GAP) rows.push({ kind: "box", at: [a - 2, b - 2, a + 2, b + 2], h: 17, ...solid(YARD_WOOD, 5) });
  s.build(rows);
}

function lampPost(s: Builder, l: { a: number; b: number; h: number }) {
  const a = l.a - 7;
  s.build([
    { kind: "box", at: [a - 4, l.b - 4, a + 4, l.b + 4], h: 3, ...solid(STONE, 5) },
    { kind: "box", at: [a - 1.5, l.b - 1.5, a + 1.5, l.b + 1.5], h: [3, 43], ...solid(YARD_WOOD, 4) },
    { kind: "bar", from: [a, l.b, 41], to: [l.a, l.b, 41], w: 2, material: material(YARD_WOOD, 5) },
  ], { lampsPass: true });
  lanternCase(s.pb, l);
}

function signpost(s: Builder, a: number, b: number) {
  s.build([{ kind: "box", at: [a - 1.5, b - 1.5, a + 1.5, b + 1.5], h: 36, ...solid(YARD_WOOD, 4) }]);
  const wood: Record<string, [number[], number]> = { w: [YARD_WOOD, 6], d: [YARD_WOOD, 2], l: [YARD_WOOD, 7] };
  sprite(s.pb, a + 5, b, 26, ["lllllllllllllll..", "wwwwwwwwwwwwwwww.", "wwddwdddwddwddwww", "wwwwwwwwwwwwwwww.", "ddddddddddddddd.."], wood);
  sprite(s.pb, a - 1, b + 5, 18, ["..lllllllllllll", ".wwwwwwwwwwwwww", "wwwddwddwdddwww", ".wwwwwwwwwwwwww", "..ddddddddddddd"], wood);
}

function woodpile(s: Builder, a: number, b: number) {
  const rows: SlantRow[] = [];
  for (let level = 0; level < 3; level++)
    for (let k = 0; k < 6 - level; k++) {
      const at = a + level * 3 + k * 6;
      rows.push({
        kind: "prism",
        along: "b",
        from: b,
        to: b + 17,
        profile: arcPoints(at, 3 + level * 5, 3, 3, 0, 360, 8),
        material: material(YARD_WOOD, 3 + ((k + level) % 2)),
        faces: { end: material(YARD_WOOD, 6) },
        edge: 0,
      });
    }
  s.build(rows);
}

function well(s: Builder, a: number, b: number) {
  const stone = patternOf("courses", { cell: [8, 5], seed: SEED, relief: 0 });
  s.build([
    { kind: "post", at: [a, b], h: 12, w: 30, material: material(STONE, 5, { pattern: stone }), faces: { top: material(STONE, 7) } },
    { kind: "post", at: [a, b], h: [12, 12.2], w: 20, material: material(STONE, 1) },
    { kind: "box", at: [a - 12, b - 1.5, a - 9, b + 1.5], h: 34, ...solid(YARD_WOOD, 4) },
    { kind: "box", at: [a + 9, b - 1.5, a + 12, b + 1.5], h: 34, ...solid(YARD_WOOD, 4) },
    { kind: "bar", from: [a - 10, b, 26], to: [a + 10, b, 26], w: 3, material: material(YARD_WOOD, 5) },
    { kind: "prism", along: "a", from: a - 16, to: a + 16, profile: [[b - 13, 32], [b, 43], [b + 13, 32]], ...solid(YARD_WOOD, 4, { pattern: patternOf("scales", { cell: 6, seed: SEED, relief: 0 }), top: { pattern: patternOf("scales", { cell: 6, seed: SEED, relief: 0 }) } }) },
  ]);
  sprite(s.pb, a + 2, b + 4, 13, [".iii.", "i...i", "wwwww", "wWwww", ".www."], { i: [IRON, 4], w: [YARD_WOOD, 4], W: [YARD_WOOD, 6] });
}

function tree(s: Builder, { a, b, r, tall }: (typeof TREES)[number], i: number) {
  const [x, y] = slant.pt(a, b).map(Math.round);
  const plant = growPlant({ root: [x, y], envelope: { ellipse: [x, y - tall, r + 3, r] }, seed: SEED + i });
  stand(s.pb, y, (pb) =>
    growPaint(pb, plant, { ramp: YARD_WOOD, leafRamp: LEAF, mat: lightOf(YARD_WOOD), leafMat: lightOf(LEAF) }),
  );
}

/** 풀포기와 들꽃, 돌. 길과 건물 위에는 나지 않는다. */
function tufts(s: Builder) {
  const inside = (a: number, b: number) => a > -14 && a < ROOM.a * CELL + 12 && b > -14 && b < ROOM.b * CELL + 12;
  const road = (a: number, b: number) =>
    (a > ROAD.a0 * CELL - 7 && a < ROAD.a1 * CELL + 7) ||
    (a > ROOM.a * CELL && a < ROAD.a0 * CELL && Math.abs(b - DOOR.b * CELL) < DOOR.w * CELL * 0.5 + 8);
  for (let i = 0; i < 620; i++) {
    const x = hash2(i, 5, SEED) * VIEW.w;
    const y = hash2(i, 6, SEED) * VIEW.h;
    const [a, b] = slant.plan(x, y);
    if (inside(a, b) || road(a, b)) continue;
    const kind = hash2(i, 7, SEED);
    if (kind < 0.72) sprite(s.pb, a, b, 0, i % 2 ? ["..l..", "l.g.l", "g.g.g", ".ggg."] : [".l..", ".gl.", "gg.g"], { l: [GRASS, 7], g: [GRASS, 5] });
    else if (kind < 0.93) {
      sprite(s.pb, a, b, 0, [".f.", "fff", ".g.", ".g."], { f: [[GOLD, PLASTER, CLOTH][i % 3], 8], g: [GRASS, 3] });
    } else sprite(s.pb, a, b, 0, [".hhh..", "hsssd.", "ssssdd"], { h: [STONE, 7], s: [STONE, 5], d: [STONE, 3] });
  }
}
