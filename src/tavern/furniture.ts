import type { PixelBuf } from "./pixelcore/gfx/pixelbuf.js";
import type { SlantRow } from "./pixelcore/paint/slant.js";
import { arcPoints } from "./pixelcore/paint/slant.js";
import { CLOTH, GOLD, IRON, PLASTER, WOOD } from "./colors";
import { CELL, type Seat, type SeatCount, STOOLS, TABLE_H, TABLES, tableSet } from "./layout";
import { type Builder, grain, material, sprite } from "./paint";

/** 테이블 촛불의 심지. 자리 수가 바뀌어도 가운데에 있다. */
export const TABLE_CANDLES = TABLES.map((t) => ({ a: t.a * CELL, b: t.b * CELL, h: TABLE_H + 7 }));

/** 자리 수에 따라 달라지는 것들: 테이블마다의 원탁과 의자, 카운터 앞 의자. */
export function paintFurniture(s: Builder, seats: SeatCount[]) {
  for (const stool of STOOLS) paintStool(s, stool);
  TABLES.forEach((t, i) => {
    const set = tableSet(t, seats[i]);
    for (const seat of set.seats) paintChair(s, seat);
    paintTable(s, t.a * CELL, t.b * CELL, set.radius * CELL, i);
  });
}

function legs(a: number, b: number, out: number, h: number, turn: number): SlantRow[] {
  return [0, 1, 2, 3].map((k) => {
    const t = turn + Math.PI / 4 + (k * Math.PI) / 2;
    const [x, y] = [a + Math.cos(t) * out, b + Math.sin(t) * out];
    return { kind: "bar", from: [x, y, 0], to: [x, y, h], w: 2, material: material(WOOD, 3) };
  });
}

function paintStool(s: Builder, { a, b, h }: Seat) {
  s.build([
    ...legs(a * CELL, b * CELL, 3.6, h - 2, 0),
    { kind: "post", at: [a * CELL, b * CELL], h: [h - 2.5, h], w: 12, material: material(WOOD, 4), faces: { top: material(CLOTH, 5) } },
  ]);
}

function paintChair(s: Builder, { a, b, face, h }: Seat) {
  const [x, y] = [a * CELL, b * CELL];
  const turn = Math.atan2(face.b, face.a);
  // 등받이는 테이블 반대쪽을 살짝 감싼다
  const back = arcPoints(x, y, 6, 6, (turn * 180) / Math.PI + 128, (turn * 180) / Math.PI + 232, 3);
  const rows: SlantRow[] = [
    ...legs(x, y, 4.2, h - 2, turn),
    { kind: "post", at: [x, y], h: [h - 2, h], w: 13, material: material(WOOD, 4), faces: { top: material(CLOTH, 5) } },
  ];
  back.forEach(([p, q], i) => {
    rows.push({ kind: "bar", from: [p, q, h], to: [p, q, h + 11], w: 1, material: material(WOOD, 4) });
    if (!i) return;
    const [p0, q0] = back[i - 1];
    rows.push({ kind: "bar", from: [p0, q0, h + 11], to: [p, q, h + 11], w: 3, material: material(WOOD, 7) });
    rows.push({ kind: "bar", from: [p0, q0, h + 6], to: [p, q, h + 6], w: 1, material: material(WOOD, 5) });
  });
  s.build(rows);
}

function paintTable(s: Builder, a: number, b: number, r: number, index: number) {
  // 바닥 단위의 원은 화면에서 반지름 √2·r의 2:1 타원이다
  const w = r * 2 * Math.SQRT2;
  s.build([
    { kind: "post", at: [a, b], h: [0, 2], w: 16, material: material(WOOD, 3) },
    { kind: "post", at: [a, b], h: [2, TABLE_H - 2], w: 7, material: material(WOOD, 4) },
    { kind: "post", at: [a, b], h: [TABLE_H - 3, TABLE_H], w, material: material(WOOD, 5), faces: { top: material(WOOD, 7, { pattern: grain(22, 4) }) } },
  ]);
  setTable(s.pb, a, b, r, index);
}

const MUG = ["fff.", "wWww", "wWww", "www."];
const PLATE = [".pppp.", "pbBBbp", ".pppp."];
const BOWL = [".sss.", "bsssb", ".bbb."];
const COLORS: Record<string, [number[], number]> = {
  w: [WOOD, 5], W: [WOOD, 8], f: [PLASTER, 9], p: [IRON, 4], b: [GOLD, 2], B: [GOLD, 4], s: [CLOTH, 5], c: [PLASTER, 8], i: [IRON, 3],
};

/** 상판의 식기와 촛대. */
function setTable(pb: PixelBuf, a: number, b: number, r: number, index: number) {
  const things = [MUG, PLATE, BOWL, MUG, PLATE];
  const n = r > 20 ? 5 : r > 16 ? 4 : 3;
  for (let k = 0; k < n; k++) {
    const t = index * 1.3 + 0.5 + (k * 2 * Math.PI) / n;
    sprite(pb, a + Math.cos(t) * r * 0.62, b + Math.sin(t) * r * 0.62, TABLE_H, things[(k + index) % things.length], COLORS);
  }
  sprite(pb, a, b, TABLE_H, [".cc.", ".cc.", ".cc.", ".cc.", "iiii", ".ii."], COLORS);
}
