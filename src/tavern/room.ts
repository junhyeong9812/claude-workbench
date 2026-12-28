import type { PixelBuf } from "./pixelcore/gfx/pixelbuf.js";
import { patternOf } from "./pixelcore/paint/form-material.js";
import { arcPoints, type SlantRow } from "./pixelcore/paint/slant.js";
import { BOTTLES, CLOTH, FLOOR, GOLD, IRON, LEAF, PLASTER, STONE, TEAL, TIMBER, UNLIT, WOOD } from "./colors";
import { CELL, DOOR, ROOM, TABLES, WALL_H } from "./layout";
import { type Builder, grain, material, SEED, solid, sprite } from "./paint";

const A = ROOM.a * CELL;
const B = ROOM.b * CELL;
const DOOR_B = DOOR.b * CELL;
const DOOR_HALF = (DOOR.w * CELL) / 2;
const KERB_H = 7;

/** 뒷벽의 창. along은 그 벽을 따라 구석에서 잰 거리, 높이는 바닥에서 잰 것(단위는 slant와 같다). */
export const WINDOWS = {
  left: [
    { from: 30, to: 62 },
    { from: 182, to: 214 },
  ],
  right: [
    { from: 26, to: 58 },
    { from: 196, to: 228 },
  ],
};
export const WINDOW_H = { sill: 22, top: 48 };

/** 벽난로의 가운데(왼쪽 뒷벽). 불은 tavern.ts가 여기에 피운다. */
export const HEARTH = { a: 8, b: DOOR_B, half: 15 };
/** 두 기둥에 건 등과 벽등(유리의 가운데), 카운터의 촛불. */
const PILLARS = [
  { a: 16 * CELL, b: 11.4 * CELL },
  { a: 16 * CELL, b: 22.8 * CELL },
];
export const LANTERNS = [
  ...PILLARS.map((p) => ({ a: p.a + 6, b: p.b + 1, h: 30 })),
  { a: 6, b: 86, h: 40 },
  { a: 78, b: 6, h: 42 },
  { a: 184, b: 6, h: 42 },
];
export const COUNTER_CANDLE = { a: 166, b: 27, h: 18 };

export function paintRoom(s: Builder) {
  s.flat(0, 0, A, B, material(FLOOR, 5, { pattern: patternOf("boards", { cell: [58, 9], seed: SEED, relief: 0 }), wear: 0.1 }));
  rug(s, 26, DOOR_B - 14, A - 14, DOOR_B + 14);
  for (const t of TABLES) {
    s.disc(t.a * CELL, t.b * CELL, 35, material(TEAL, 2));
    s.disc(t.a * CELL, t.b * CELL, 33, material(GOLD, 2));
    s.disc(t.a * CELL, t.b * CELL, 31.5, material(TEAL, 3, { pattern: patternOf("weave", { cell: 4, seed: SEED, relief: 0 }) }));
  }
  walls(s);
  hearth(s);
  bar(s);
  clutter(s);
  front(s);
}

function rug(s: Builder, a0: number, b0: number, a1: number, b1: number) {
  s.flat(a0, b0, a1, b1, material(CLOTH, 3));
  s.flat(a0 + 3, b0 + 3, a1 - 3, b1 - 3, material(GOLD, 2));
  s.flat(a0 + 4, b0 + 4, a1 - 4, b1 - 4, material(CLOTH, 4, { pattern: patternOf("weave", { cell: 4, seed: SEED, relief: 0 }) }));
  const mid = (b0 + b1) / 2;
  for (let a = a0 + 16; a < a1 - 10; a += 22) {
    s.flat(a - 4, mid - 4, a + 4, mid + 4, material(GOLD, 3));
    s.flat(a - 2, mid - 2, a + 2, mid + 2, material(CLOTH, 2));
  }
  for (let b = b0 + 1; b < b1; b += 3) {
    s.flat(a0 - 2, b, a0, b + 1, material(GOLD, 3));
    s.flat(a1, b, a1 + 2, b + 1, material(GOLD, 3));
  }
}

/** 한쪽 뒷벽의 안쪽 면: 돌 밑단, 회벽, 나무 뼈대, 창. */
function wallFace(face: "a+" | "b+", length: number, windows: { from: number; to: number }[], shade: number): SlantRow[] {
  const patch = (u0: number, h0: number, u1: number, h1: number, m: object) =>
    ({ kind: "patch", face, at: [u0, h0, u1, h1], material: m }) as SlantRow;
  const beam = material(TIMBER, 4 - shade, { pattern: grain(20) });
  const post = material(TIMBER, 5 - shade);
  const rows = [
    patch(0, 0, length, 15, material(WOOD, 4 - shade)),
    patch(0, 15, length, 18, post),
    patch(0, 55, length, WALL_H, beam),
  ];
  // 밑단의 널판
  for (let u = 3; u + 11 < length; u += 14) rows.push(patch(u, 3, u + 11, 13, material(WOOD, 5 - shade, { pattern: grain(8) })));
  const posts = [0, length - 6];
  for (const w of windows) posts.push(w.from - 14, w.to + 9);
  for (const u of posts) rows.push(patch(u, 18, u + 5, 55, post));
  for (const w of windows) {
    rows.push(patch(w.from - 3, WINDOW_H.sill - 3, w.to + 3, WINDOW_H.top + 3, material(WOOD, 5 - shade)));
    rows.push({
      kind: "opening",
      face,
      at: [w.from, WINDOW_H.sill, w.to, WINDOW_H.top],
      deep: 4,
      material: material(WOOD, 3),
      back: { ramp: [GLASS, GLASS], body: 0, light: UNLIT },
    });
  }
  return rows;
}
/** 유리에 칠해 두는 자리 색. tavern.ts가 시각에 맞는 하늘색으로 바꾼다. */
export const GLASS = 0x010203;

function walls(s: Builder) {
  const plaster = (body: number) => material(PLASTER, body, { pattern: grain(18, 3), wear: 0.06 });
  const top = material(TIMBER, 6, { pattern: grain(24) });
  const shift = (windows: { from: number; to: number }[]) => windows.map((w) => ({ from: w.from + 7, to: w.to + 7 }));
  s.build([
    { kind: "box", at: [-7, -7, 0, B], h: WALL_H, material: plaster(5), faces: { top, "b+": material(TIMBER, 4) } },
    // 두 벽의 면은 구석보다 7 앞에서 시작한다
    ...wallFace("a+", B + 7, shift(WINDOWS.left), 1),
    { kind: "box", at: [-7, -7, A, 0], h: WALL_H, material: plaster(6), faces: { top, "a+": material(TIMBER, 3) } },
    ...wallFace("b+", A + 7, shift(WINDOWS.right), 0),
  ], { lampsPass: true });
  s.stopLamps([
    { kind: "box", at: [-7, -7, -3, B], h: WALL_H, material: top },
    { kind: "box", at: [-7, -7, A, -3], h: WALL_H, material: top },
  ]);
  const rail = solid(WOOD, 6);
  const mullions: SlantRow[] = [];
  const midH = (WINDOW_H.sill + WINDOW_H.top) / 2 + 3;
  for (const w of WINDOWS.left) {
    const m = (w.from + w.to) / 2;
    mullions.push({ kind: "box", at: [-1, m - 1, 0.5, m + 1], h: [WINDOW_H.sill, WINDOW_H.top], ...rail });
    mullions.push({ kind: "box", at: [-1, w.from, 0.5, w.to], h: [midH, midH + 1.5], ...rail });
    mullions.push({ kind: "box", at: [0, w.from - 5, 4, w.to + 5], h: [WINDOW_H.sill - 3, WINDOW_H.sill - 1], ...rail });
  }
  for (const w of WINDOWS.right) {
    const m = (w.from + w.to) / 2;
    mullions.push({ kind: "box", at: [m - 1, -1, m + 1, 0.5], h: [WINDOW_H.sill, WINDOW_H.top], ...rail });
    mullions.push({ kind: "box", at: [w.from, -1, w.to, 0.5], h: [midH, midH + 1.5], ...rail });
    mullions.push({ kind: "box", at: [w.from - 5, 0, w.to + 5, 4], h: [WINDOW_H.sill - 3, WINDOW_H.sill - 1], ...rail });
  }
  s.build(mullions, { lampsPass: true });
}

function hearth(s: Builder) {
  const b = HEARTH.b;
  const stone = patternOf("courses", { cell: [11, 6], seed: SEED + 3, bond: "rubble", relief: 0 });
  s.build([
    { kind: "box", at: [0, b - 20, 11, b + 20], h: [34, WALL_H + 10], ...solid(STONE, 5, { pattern: stone, top: {} }) },
    { kind: "box", at: [0, b - 28, 16, b + 28], h: 33, ...solid(STONE, 6, { pattern: stone, top: {} }) },
    {
      kind: "opening",
      face: "a+",
      outline: [[13, 0], [43, 0], [43, 16], [38, 22], [28, 25], [18, 22], [13, 16]],
      deep: 13,
      material: material(STONE, 2),
      back: material(STONE, 1, { pattern: stone }),
    },
    { kind: "box", at: [0, b - 31, 19, b + 31], h: [33, 36], ...solid(WOOD, 5, { pattern: grain(16) }) },
    { kind: "box", at: [16, b - 24, 27, b + 24], h: 1.5, ...solid(STONE, 4, { top: { pattern: patternOf("tiles", { cell: [11, 8], seed: SEED, relief: 0 }) } }) },
    { kind: "bar", from: [10, b - 11, 3], to: [10, b + 11, 3], w: 3, material: material(WOOD, 2) },
    { kind: "bar", from: [6, b - 9, 5], to: [12, b + 8, 5], w: 3, material: material(WOOD, 3) },
  ]);
  // 선반 위의 물건과 벽에 걸린 방패
  sprite(s.pb, 14, b - 20, 36, [".cc.", "cccc", "dccd", ".dd."], { c: [GOLD, 4], d: [GOLD, 2] });
  sprite(s.pb, 14, b + 4, 36, ["sss", "sSs", "sss", "ddd"], { s: [IRON, 4], S: [IRON, 5], d: [IRON, 2] });
  sprite(s.pb, 14, b + 20, 36, ["..g..", ".ggG.", "gGggg", ".www.", ".www."], { g: [CLOTH, 5], G: [CLOTH, 7], w: [WOOD, 5] });
  sprite(s.pb, 12, b, 48, [".rrrgggg.", ".rrrgggg.", ".rrrgGgg.", ".gggrrrr.", ".gggrrrr.", "..ggrrr..", "...grr...", "....r...."], {
    r: [CLOTH, 4], g: [GOLD, 3], G: [GOLD, 5],
  });
  // 장작 더미
  const log = (at: number, h: number, cut = 6) =>
    ({ kind: "prism", along: "a", from: 5, to: 21, profile: arcPoints(at, h, 2.6, 2.6, 0, 360, 8), material: material(WOOD, 4), faces: { end: material(WOOD, cut) }, edge: 0 }) as SlantRow;
  s.build([log(b + 36, 3), log(b + 41, 3, 5), log(b + 46, 3), log(b + 38.5, 7, 7), log(b + 43.5, 7, 5), log(b + 41, 11)]);
}

function bar(s: Builder) {
  const board = solid(WOOD, 6);
  const shelf = (h: number) => ({ kind: "box", at: [88, 0, 172, 7], h: [h, h + 2], ...board }) as SlantRow;
  s.build([
    { kind: "box", at: [84, 0, 88, 7], h: [18, 54], ...solid(WOOD, 4) },
    { kind: "box", at: [172, 0, 176, 7], h: [18, 54], ...solid(WOOD, 4) },
    shelf(18), shelf(31), shelf(44),
  ], { lampsPass: true });
  const shapes = [
    [".n.", ".n.", "bBb", "bBb", "bbb", "bbb"],
    [".n.", "bBb", "bBb", "bbb", "bbb"],
    [".n.", ".n.", ".n.", "bBb", "bbb", "bbb"],
    ["mmm.", "mMmm", "mMmm", "mmm."],
  ];
  [18, 31, 44].forEach((h, row) => {
    for (let k = 0; k < 13; k++) {
      const pick = (k * 7 + row * 5) % 11;
      if (pick === 4) continue;
      const g = BOTTLES[(k + row * 2) % BOTTLES.length];
      const mug = pick === 7 || pick === 9;
      sprite(s.pb, 92 + k * 6.2, 4, h + 2, shapes[mug ? 3 : pick % 3], mug
        ? { m: [WOOD, 5], M: [WOOD, 7] }
        : { n: [GOLD, 3], b: [g, 2], B: [g, 3] });
    }
  });
  const panel = (u: number) => [
    { kind: "patch", face: "b+", at: [u, 3, u + 20, 12], material: material(WOOD, 3) },
    { kind: "patch", face: "b+", at: [u + 1.5, 4, u + 18.5, 11], material: material(WOOD, 5, { pattern: grain(12) }) },
  ] as SlantRow[];
  s.build([
    { kind: "box", at: [84, 23, 172, 33], h: 15, ...solid(WOOD, 5, { pattern: grain(14) }) },
    ...[4, 27, 50, 65.5].flatMap(panel),
    { kind: "box", at: [81, 20, 175, 36], h: [15, 18], ...solid(WOOD, 7, { top: { pattern: grain(26, 3) } }) },
  ]);
  // 카운터 위
  const mug = { w: [WOOD, 6], W: [WOOD, 8], f: [PLASTER, 9] } as Record<string, [number[], number]>;
  sprite(s.pb, 96, 26, 18, ["fff.", "wWww", "wWww", "www."], mug);
  sprite(s.pb, 104, 28, 18, ["fff.", "wWww", "wWww", "www."], mug);
  sprite(s.pb, 142, 26, 18, [".bBBb.", "bbBbbb", "pppppp"], { b: [GOLD, 3], B: [GOLD, 5], p: [IRON, 4] });
  keg(s, 122, 27, 18, 11, 12);
}

/** 세워 둔 술통. */
function keg(s: Builder, a: number, b: number, h: number, w: number, tall: number) {
  const staves = patternOf("boards", { cell: [30, 4], along: "v", seed: SEED, relief: 0 });
  const hoop = (at: number) => ({ kind: "post", at: [a, b], h: [h + at, h + at + 1.6], w: w + 1, material: material(IRON, 3) }) as SlantRow;
  s.build([
    { kind: "post", at: [a, b], h: [h, h + tall], w, material: material(WOOD, 5, { pattern: staves }), faces: { top: material(WOOD, 7, { pattern: grain(8) }) } },
    hoop(tall * 0.15),
    hoop(tall * 0.72),
  ]);
}

function crate(s: Builder, a: number, b: number, h: number, w: number) {
  const slats = patternOf("boards", { cell: [30, 4], seed: SEED, relief: 0 });
  s.build([{ kind: "box", at: [a - w / 2, b - w / 2, a + w / 2, b + w / 2], h: [h, h + w * 0.8], ...solid(WOOD, 5, { pattern: slats, top: { pattern: slats } }) }]);
}

/** 앉는 자리와 통로가 아닌 곳을 채우는 살림. */
function clutter(s: Builder) {
  // 카운터 옆의 술통
  keg(s, 192, 12, 0, 17, 21);
  keg(s, 210, 12, 0, 17, 21);
  keg(s, 201, 27, 0, 16, 19);
  crate(s, 229, 13, 0, 15);
  crate(s, 229, 13, 12, 11);
  // 뒤쪽 구석
  keg(s, 13, 13, 0, 17, 21);
  crate(s, 33, 11, 0, 14);
  // 왼쪽 구석
  keg(s, 13, 219, 0, 17, 21);
  keg(s, 31, 221, 0, 15, 18);
  crate(s, 14, 201, 0, 14);
  // 앞쪽 양 끝의 화분
  for (const [a, b] of [[230, 222], [230, 58]]) {
    s.build([{ kind: "post", at: [a, b], h: [0, 9], w: [8, 11], material: material(CLOTH, 4) }]);
    sprite(s.pb, a, b, 9, ["....g...g..", "..g.Gg.gG..", ".gGgGgGgGg.", "gGg.gGgGgGg", ".g.gGgGg.g.", "....gGg...."], { g: [LEAF, 3], G: [LEAF, 5] });
  }
  for (const p of PILLARS) {
    s.build([
      { kind: "box", at: [p.a - 5, p.b - 5, p.a + 5, p.b + 5], h: 4, ...solid(STONE, 5) },
      { kind: "box", at: [p.a - 3, p.b - 3, p.a + 3, p.b + 3], h: [4, 46], ...solid(TIMBER, 5) },
      { kind: "box", at: [p.a - 5, p.b - 5, p.a + 5, p.b + 5], h: [46, 49], ...solid(TIMBER, 5) },
    ]);
  }
  for (const l of LANTERNS) lanternCase(s.pb, l);
}

/** 등의 쇠틀. 유리의 불빛은 매 프레임 그린다. */
export function lanternCase(pb: PixelBuf, l: { a: number; b: number; h: number }) {
  sprite(pb, l.a, l.b, l.h - 4, ["..i..", ".iii.", "i...i", "i...i", "i...i", "i...i", "iiiii"], { i: [IRON, 3] });
}

/** 앞쪽 두 면: 잘라 낸 낮은 벽과 문틀. */
function front(s: Builder) {
  const stone = patternOf("courses", { cell: [13, 5], seed: SEED + 1, relief: 0 });
  const kerb = (at: number[]) => ({ kind: "box", at, h: KERB_H, ...solid(STONE, 5, { pattern: stone, top: { pattern: grain(12, 3) } }) }) as SlantRow;
  s.build([
    kerb([-7, B, A + 6, B + 6]),
    kerb([A, 0, A + 6, DOOR_B - DOOR_HALF]),
    kerb([A, DOOR_B + DOOR_HALF, A + 6, B + 6]),
  ]);
  s.flat(A, DOOR_B - DOOR_HALF, A + 8, DOOR_B + DOOR_HALF, material(STONE, 5, { pattern: patternOf("tiles", { cell: [8, 11], seed: SEED, relief: 0 }) }));
  const post = (b: number) => ({ kind: "box", at: [A, b - 2.5, A + 6, b + 2.5], h: 42, ...solid(TIMBER, 5) }) as SlantRow;
  s.build([
    post(DOOR_B - DOOR_HALF - 2.5),
    post(DOOR_B + DOOR_HALF + 2.5),
    { kind: "box", at: [A - 1, DOOR_B - DOOR_HALF - 8, A + 7, DOOR_B + DOOR_HALF + 8], h: [42, 46], ...solid(TIMBER, 5, { pattern: grain(16) }) },
  ]);
  // 바깥으로 활짝 열린 문짝
  const leaf = patternOf("boards", { cell: [50, 6], along: "v", seed: SEED, relief: 0 });
  const hinge = DOOR_B - DOOR_HALF - 4;
  s.build([
    { kind: "box", at: [A + 7, hinge - 1.5, A + 35, hinge + 1.5], h: [1, 38], ...solid(WOOD, 6, { pattern: leaf, top: {} }) },
    { kind: "patch", face: "b+", at: [0, 7, 28, 9.5], material: material(IRON, 3) },
    { kind: "patch", face: "b+", at: [0, 28, 28, 30.5], material: material(IRON, 3) },
    { kind: "patch", face: "b+", at: [23, 17, 25, 20], material: material(GOLD, 4) },
  ]);
  const mark = (at: number[], ramp: number[], step: number) => ({ kind: "patch", face: "a+", at, material: material(ramp, step) }) as SlantRow;
  // 문간 마당의 간판: 거품 넘치는 잔
  s.build([
    { kind: "box", at: [A + 19, 190, A + 22, 193], h: 50, ...solid(TIMBER, 5) },
    { kind: "box", at: [A + 19, 190, A + 22, 222], h: [45, 48], ...solid(TIMBER, 5) },
    { kind: "box", at: [A + 19, 195, A + 22, 221], h: [23, 43], ...solid(WOOD, 7) },
    mark([1.5, 1.5, 24.5, 18.5], TIMBER, 1),
    mark([8, 3, 17, 13], GOLD, 3),
    mark([10, 4, 11.5, 12], GOLD, 4),
    mark([4, 5, 8, 11], GOLD, 2),
    mark([5.5, 6.5, 8, 9.5], TIMBER, 1),
    mark([7, 12, 18, 16], PLASTER, 8),
  ]);
}
