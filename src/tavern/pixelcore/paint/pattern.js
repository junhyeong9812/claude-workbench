// @ts-check
// paint/pattern — parametric CONSTRUCTION patterns in world px: masonry, planks/boards, panels/plates, tiles. Each
// factory returns a sampler `at(x, y)` that fills its own result slot (`.cell`) and returns it — no allocation per px,
// a memo of the last block makes neighbouring px cheap. The pattern only says WHERE things are (joint? which block?
// where inside it?); you choose tones from your ramps, so the same pattern makes brick, stone, ice, hull plates,
// floorboards, bathroom tiles, circuit boards…
//
// What makes them read as built rather than ruled (the style's measured lessons):
//   * irregular sizes (jittered joint lattice), a per-course shift, some blocks spanning two courses;
//   * 1 px chamfered corners: joints read as rounded stones, not a grid;
//   * tone drifts by PATCHES along the courses (block centre → slow stretched noise), not per block and never a round
//     blob of blocks; ~30 % one step up, ~10 % one down (patchStep, or textureStep with { block: cell });
//   * cracks as staircases of 2 px runs (never a bare diagonal of lone px).
//
//   const wall = createMasonry({ bond: 'flemish', tones: 'repaired', seed });     // neither: another wall for every seed
//   const c = wall.at(x, y);
//   const col = c.joint ? rampAt(R, 0) : rampAt(R, 2 + c.tone);
//   pb.zb = zb + (c.joint ? 3 : 0);                          // mortar sits deeper: the light gives it form
//
// SIZES. Every px default (course heights, block and board sizes, the drift's patch size) is written as at 640 × 360
// and scales with the frame (core/scale.js; `unit` pins it); joints, seams and bevels are line weights and stay whole
// px. A size you pass is px of your own buffer.

import { hash2, valueNoise } from '../core/rng.js';
import { scaleOf, unitOf } from '../core/scale.js';
import { keepsPattern } from './quiet.js';
import { rowOf, seedOf } from '../core/style.js';
import { often, takenBy, takes } from '../core/options.js';

/**
 * @typedef {Object} PatternCell
 * @property {number} joint   1 on joint / mortar / seam px (incl. chamfered corners), else 0
 * @property {number} corner  1 on the chamfer px only
 * @property {number} id      0..1 hash of the block / board / panel (pick its tone with it)
 * @property {number} lx      px inside the block from its left joint (0 = the joint)
 * @property {number} ly      px inside the block from its top joint
 * @property {number} w       block width incl. its joint
 * @property {number} h       block height incl. its joint
 * @property {number} cx      world px of the block centre (feed slow tone fields with it)
 * @property {number} cy
 * @property {number} row     course / row index
 * @property {number} tall    1 if the block spans two courses
 * @property {number} rest    1 where the sampler's `quiet` field lets this block go: no joint, nail or bevel is reported on it
 * @property {number} tone    whole ramp steps this block (or this px of it) stands off the wall's body: the wall's `tones`
 */

/** @typedef {import('./quiet.js').QuietField | null} Quiet */
/** @returns {PatternCell} */
const newCell = () => ({ joint: 0, corner: 0, id: 0, lx: 0, ly: 0, w: 0, h: 0, cx: 0, cy: 0, row: 0, tall: 0, tone: 0, rest: 0 });

const freeze = (/** @type {Record<string, Record<string, any>>} */ t) => { for (const r of Object.values(t)) { for (const v of Object.values(r)) if (typeof v === 'object') Object.freeze(v); Object.freeze(r); } return Object.freeze(t); };
/**
 * HOW A WALL IS LAID, by a word: rows for `bond`, px as at 640 × 360.
 *   courses  heights, repeating · joint: length of a block · jitter ± px of each joint · tall: share of blocks two courses high · shift: how far every other
 *   course is moved, in periods (left out: every course by chance) · short: length of every other block, a share of the long one, `by` 'block' or
 *   'course' · chamfer false: sharp corners, as bricks have · loose 1: no courses at all, stones of any outline fitted together (joint, courses[0]: their mean size)
 * @type {Readonly<Record<string, Readonly<Record<string, any>>>>}
 */
export const BONDS = freeze({
  ashlar: { courses: [8, 7, 9, 8, 7, 9], joint: 18, jitter: 5, tall: 0.27 },
  coursed: { courses: [8, 9, 8], joint: 21, jitter: 6, tall: 0 },
  running: { courses: [5], joint: 12, jitter: 0, tall: 0, shift: 0.5, chamfer: false },
  english: { courses: [5], joint: 12, jitter: 0, tall: 0, shift: 0.25, short: 0.5, by: 'course', chamfer: false },
  flemish: { courses: [5], joint: 12, jitter: 0, tall: 0, shift: 0.5, short: 0.5, by: 'block', chamfer: false },
  slabs: { courses: [14, 11, 13], joint: 38, jitter: 11, tall: 0.06 },
  drystone: { courses: [4, 3, 5, 3, 6], joint: 15, jitter: 6, tall: 0.1 },
  rubble: { courses: [9], joint: 13, loose: 1 },
  cyclops: { courses: [19], joint: 27, loose: 1 },
  stack: { courses: [8], joint: 16, jitter: 0, tall: 0, shift: 0, chamfer: false },
});
/**
 * WHICH TONES ITS STONES HAVE, by a word: rows for `tones`. One step up or down in all of them.
 *   patch 0 … 1: share of the wall in areas of another tone, `size` blocks across · each: share of single stones that differ · course: every n-th course is
 *   lighter · stain 0 … 1: dark runs down the wall, over joints and stones
 * @type {Readonly<Record<string, Readonly<Record<string, any>>>>}
 */
export const STONE_TONES = freeze({
  plain: { each: 0.05 }, drift: { patch: 0.4, size: 3 }, mixed: { each: 0.5 }, banded: { course: 4, each: 0.05 }, repaired: { patch: 0.12, size: 6, each: 0.08 }, stained: { stain: 0.29, each: 0.06 },
});
const LEVEL = Object.freeze(['ashlar', 'coursed', 'running', 'english', 'flemish', 'slabs', 'drystone']);
const BOND_OF_OPTIONS = takes('bondOf', 'bond tones courses joint jitter tall');

/**
 * The bond and the tones of a wall that is only half described: what the caller gives stays; a bond by its name, or by the seed when neither it nor a
 * measure of it is given. With a `cell` [length, height] of the caller the bond keeps that size and brings its way of laying alone.
 * @param {{ bond?: any, tones?: any, courses?: ArrayLike<number>, joint?: number, jitter?: number, tall?: number }} o @param {number} seed @param {any} S the Scale @param {ArrayLike<number> | null} [cell] @returns {any}
 */
export function bondOf(o, seed, S, cell) {
  BOND_OF_OPTIONS(o);
  const said = o.courses !== undefined || o.joint !== undefined || o.jitter !== undefined || o.tall !== undefined;
  const B = said && !o.bond ? BONDS.ashlar : rowOf(o.bond, BONDS, seed, 'the bond', LEVEL), mean = B.courses.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0) / B.courses.length;
  const kx = cell ? cell[0] / B.joint : S.k, ky = cell ? cell[1] / mean : S.k;
  return { courses: B.courses.map((/** @type {number} */ c) => Math.max(3, Math.round(c * ky))), joint: Math.max(6, Math.round(B.joint * kx)), jitter: Math.round((B.jitter ?? 0) * kx), tall: B.tall ?? 0, shift: B.shift, short: B.short, by: B.by, loose: B.loose ?? 0, chamfer: B.chamfer ?? true,
    tones: rowOf(o.tones, STONE_TONES, seed, 'the tones', undefined, 1) };
}

const MASONRY_OPTIONS = takes('createMasonry', 'bond tones courses joint jitter tall shift short by:block|course loose chamfer seed mortar quiet unit');

/**
 * Masonry / stonework / brick: blocks in courses, or stones of any outline, laid after a `bond`, with the `tones` of its stones. Give neither and
 * no measure, and every seed is another wall. 1 px chamfered corners.
 * @param {{ bond?: string | Record<string, any>, tones?: string | Record<string, any>, courses?: number[], joint?: number, jitter?: number, tall?: number, shift?: number,
 *   short?: number, by?: 'block' | 'course', loose?: number, chamfer?: boolean, seed?: number, mortar?: number, quiet?: Quiet, unit?: any }} [o]
 *   bond: a name of BONDS (ashlar, coursed, running, english, flemish, slabs, drystone, rubble, cyclops, stack) or a row like those · tones: a name of
 *   STONE_TONES (plain, drift, mixed, banded, repaired, stained) or a row: cell.tone · any field of a bond's row beside it wins; courses, joint, jitter or tall
 *   without a bond: the ashlar of old ([8, 7, 9, 8, 7, 9], 18, 5, .27) · chamfer (true) · mortar: joint width px (1) · seed (the work's, core/style.js)
 *   quiet: the buffer's quiet field (`pb.quiet`, paint/quiet.js): blocks let go of their joints in patches as it rises
 * @returns {{ at: (x: number, y: number) => PatternCell, cell: PatternCell, period: number }}
 */
export function createMasonry(o = {}) {
  MASONRY_OPTIONS(o);
  const S = scaleOf(o.unit), seed = seedOf(o.seed, 0), given = o.courses && o.courses.length ? o.courses.slice() : null;
  const R = bondOf(takenBy('bondOf', o), seed, S);
  const courses = given ?? R.courses, loose = o.loose ?? R.loose, short = o.short ?? R.short ?? 1, byCourse = (o.by ?? R.by) === 'course', shift = o.shift ?? R.shift;
  const nC = courses.length, rowY = new Int32Array(nC + 1);
  for (let i = 0; i < nC; i++) rowY[i + 1] = rowY[i] + courses[i];
  const period = rowY[nC], BP = Math.max(4, o.joint ?? R.joint), BJ = Math.max(0, Math.min(BP / 2 - 1, o.jitter ?? R.jitter));
  const TALL = o.tall ?? R.tall, cham = (o.chamfer ?? R.chamfer) !== false, mw = Math.max(1, o.mortar ?? 1), tones = R.tones;
  const cell = newCell(), Q = o.quiet ?? null, toneOf = toneRule(tones, BP, period / nC, seed);
  if (loose) return { at: fitted(BP, period / nC, mw, seed, cell, toneOf, Q), cell, period };
  let bCol = 0, bX0 = 0, bX1 = 0;
  let mX0 = 1, mX1 = 0, mY0 = 1, mY1 = 0, mId = 0, mRow = 0, mTall = 0, mBX = 0, mBY = 0, mBW = 0, mBH = 0, mTone = 0, mRest = 0;
  // long and short blocks: by turns in one course, or a course of each
  const pair = short !== 1 && !byCourse, lenOf = (/** @type {number} */ row) => (short !== 1 && byCourse && (row & 1) ? Math.max(4, Math.round(BP * short)) : BP), PP = pair ? BP + Math.max(4, Math.round(BP * short)) : 0;
  const jointX = (/** @type {number} */ col, /** @type {number} */ row) => (pair ? Math.floor(col / 2) * PP + (col & 1 ? BP : 0) : col * lenOf(row)) + (BJ ? Math.round((hash2(col, row, seed + 1) - 0.5) * 2 * BJ) : 0);
  const rowShift = (/** @type {number} */ row) => (shift === undefined ? (hash2(row, 17, seed) * BP) | 0 : (row & 1 ? Math.round(shift * (pair ? PP : BP)) : 0));
  const blockAt = (/** @type {number} */ x, /** @type {number} */ row) => {
    const sh = rowShift(row), xx = x + sh;
    let col = pair ? Math.floor(xx / PP) * 2 : Math.floor(xx / lenOf(row)), b0 = jointX(col, row), b1 = jointX(col + 1, row);
    while (xx < b0) { col--; b1 = b0; b0 = jointX(col, row); }
    while (xx >= b1) { col++; b0 = b1; b1 = jointX(col + 1, row); }
    bCol = col; bX0 = b0 - sh; bX1 = b1 - sh;
  };
  const isTall = (/** @type {number} */ col, /** @type {number} */ row) => TALL > 0 && hash2(col, row, seed + 3) < TALL;
  /** @param {number} x @param {number} y */
  function at(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < mX0 || x >= mX1 || y < mY0 || y >= mY1) {
      const band = Math.floor(y / period), ry = y - band * period;
      let k = nC - 1;
      while (ry < rowY[k]) k--;
      const row = band * nC + k, top = band * period + rowY[k];
      let x0, x1, y0 = top, h = courses[k], idc, idr = row, tall = 0;
      if ((row & 1) === 0) {
        blockAt(x, row);
        x0 = bX0; x1 = bX1; idc = bCol;
        if (isTall(bCol, row)) { tall = 1; h += courses[(k + 1) % nC]; }
      } else {
        blockAt(x, row - 1);
        const uc = bCol, ux0 = bX0, ux1 = bX1;
        if (isTall(uc, row - 1)) {
          tall = 1; x0 = ux0; x1 = ux1; idc = uc; idr = row - 1; const hp = courses[(k - 1 + nC) % nC]; y0 = top - hp; h += hp;
        } else {
          blockAt(x, row);
          x0 = bX0; x1 = bX1; idc = bCol;
          const sh = rowShift(row - 1);
          let c = uc, e = ux0;
          while (e > x0) { c--; if (isTall(c, row - 1)) { x0 = e; break; } e = jointX(c, row - 1) - sh; }
          c = uc; e = ux1;
          while (e < x1) { c++; if (isTall(c, row - 1)) { x1 = e; break; } e = jointX(c + 1, row - 1) - sh; }
        }
      }
      mX0 = x0; mX1 = x1; mY0 = y0; mY1 = y0 + h; mBX = x0; mBY = y0; mBW = x1 - x0; mBH = h;
      mId = hash2(idc, idr, seed + 2); mRow = idr; mTall = tall; mTone = toneOf(x0 + (x1 - x0) / 2, y0 + h / 2, idr, mId);
      mRest = Q && !keepsPattern(mBX + mBW / 2, mBY + mBH / 2, BP, period / nC, seed, Q.at(mBX + mBW / 2, mBY + mBH / 2)) ? 1 : 0;
    }
    const lx = x - mBX, ly = y - mBY, w = mBW, h = mBH;
    let joint = lx < mw || ly < mw || w < 4 ? 1 : 0, corner = 0;
    if (!joint && cham && w >= 6 && (lx === mw || lx === w - 1) && (ly === mw || ly === h - 1)) { joint = 1; corner = 1; }
    if (mRest) { joint = 0; corner = 0; }
    cell.rest = mRest; cell.joint = joint; cell.corner = corner; cell.id = mId; cell.lx = lx; cell.ly = ly; cell.w = w; cell.h = h;
    cell.cx = mBX + w / 2; cell.cy = mBY + h / 2; cell.row = mRow; cell.tall = mTall; cell.tone = mTone + stainAt(tones, x, y, BP, seed);
    return cell;
  }
  return { at, cell, period };
}

/** the tone of a whole stone after a row of STONE_TONES @param {any} T @param {number} bw @param {number} bh @param {number} seed */
function toneRule(T, bw, bh, seed) {
  const patch = T.patch ?? 0, size = (T.size ?? 3) * Math.max(bw, bh * 2), each = T.each ?? 0, nth = T.course ?? 0;
  return (/** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ row, /** @type {number} */ id) => {
    if (each > 0 && id < each) return id < each * 0.62 ? 1 : -1;
    if (nth > 0 && ((row % nth) + nth) % nth === 0) return 1;
    if (patch > 0) { const n = valueNoise(cx / size + 0.7, cy / (size * 0.55), seed + 43); if (n > 1 - 0.27 - patch * 0.45) return 1; if (n < 0.2 + patch * 0.25) return -1; }
    return 0;
  };
}
/** a stain runs down over stones and joints alike @param {any} T @param {number} x @param {number} y @param {number} bw @param {number} seed */
const stainAt = (T, x, y, bw, seed) => (T.stain && valueNoise(x / (bw * 0.42), y / (bw * 5), seed + 44) * 0.8 + 0.2 * valueNoise(x / 2.1, y / (bw * 2), seed + 45) > 1 - T.stain ? -1 : 0);

/** Stones of any outline, fitted together: the nearest of jittered middles, by a measure that keeps them blocky.
 * @param {number} bw @param {number} bh @param {number} mw @param {number} seed @param {PatternCell} cell @param {ReturnType<typeof toneRule>} toneOf @param {Quiet} Q */
function fitted(bw, bh, mw, seed, cell, toneOf, Q) {
  const mid = (/** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ q) => (q ? (j + 0.14 + 0.72 * hash2(i, j, seed + 47)) * bh : (i + (j & 1 ? 0.5 : 0) + 0.12 + 0.76 * hash2(i, j, seed + 46)) * bw);
  /** @param {number} x @param {number} y */
  return (x, y) => {
    x = Math.floor(x); y = Math.floor(y);
    const j0 = Math.floor(y / bh), i0 = Math.floor(x / bw);
    let d1 = 1e9, d2 = 1e9, I = 0, J = 0;
    for (let j = j0 - 2; j <= j0 + 2; j++) for (let i = i0 - 2; i <= i0 + 2; i++) {
      const s = 0.8 + 0.5 * hash2(i, j, seed + 48), a = Math.abs(x + 0.5 - mid(i, j, 0)) / (bw * s), b = Math.abs(y + 0.5 - mid(i, j, 1)) / (bh * s), d = Math.cbrt(a * a * a + b * b * b);
      if (d < d1) { d2 = d1; d1 = d; I = i; J = j; } else if (d < d2) d2 = d;
    }
    const id = hash2(I, J, seed + 2), cx = mid(I, J, 0), cy = mid(I, J, 1);
    cell.joint = (d2 - d1) * Math.min(bw, bh) < mw * 0.95 ? 1 : 0; cell.corner = 0; cell.id = id; cell.w = bw; cell.h = bh; cell.lx = Math.max(0, Math.round(x - cx + bw / 2)); cell.ly = Math.max(0, Math.round(y - cy + bh / 2));
    cell.cx = cx; cell.cy = cy; cell.row = J; cell.tall = 0; cell.tone = toneOf(cx, cy, J, id);
    cell.rest = Q && !keepsPattern(cx, cy, bw, bh, seed, Q.at(cx, cy)) ? 1 : 0; if (cell.rest) cell.joint = 0;
    return cell;
  };
}

const PLANKS_OPTIONS = takes('createPlanks', 'width length jitter gap nails seed quiet unit');

/**
 * Boards / planks / slats laid along x (rotate your coordinates for vertical boards): rows `width` px apart, boards
 * of jittered length ending at butt joints staggered per row, an optional gap row between boards, nail marks.
 * cell.joint = the seam between rows or a butt end; cell.nail = 1 on nail px (2 px pair, never a lone px).
 * @param {{ width?: number, length?: number, jitter?: number, gap?: number, nails?: boolean, seed?: number, quiet?: Quiet, unit?: any }} [o]
 *   width: board width px (5) · length: mean board length (34) · jitter: 0..0.9 length variation (0.45) · gap: 1 =
 *   seam px between rows (1) · nails (true) · quiet: as createMasonry
 * @returns {{ at: (x: number, y: number) => PatternCell & { nail: number }, cell: PatternCell & { nail: number } }}
 */
export function createPlanks(o = {}) {
  PLANKS_OPTIONS(o);
  const S = scaleOf(o.unit), bw = Math.max(2, o.width ?? S.px(5)), L = Math.max(6, o.length ?? S.px(34)), jit = o.jitter ?? 0.45, gap = o.gap ?? 1, seed = o.seed ?? 0;
  const nails = o.nails !== false, Q = o.quiet ?? null;
  const cell = /** @type {PatternCell & { nail: number }} */ ({ ...newCell(), nail: 0 });
  let mRow = 1e9, mX0 = 1, mX1 = 0, mId = 0, mRest = 0;
  const endAt = (/** @type {number} */ row, /** @type {number} */ k) => Math.round(k * L + (hash2(k, row, seed + 5) - 0.5) * L * jit) + ((hash2(row, 9, seed) * L) | 0);
  /** @param {number} x @param {number} y */
  function at(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    const row = Math.floor(y / bw), ly = y - row * bw;
    if (row !== mRow || x < mX0 || x >= mX1) {
      let k = Math.floor((x - ((hash2(row, 9, seed) * L) | 0)) / L);
      let a = endAt(row, k), b = endAt(row, k + 1);
      while (x < a) { k--; b = a; a = endAt(row, k); }
      while (x >= b) { k++; a = b; b = endAt(row, k + 1); }
      mRow = row; mX0 = a; mX1 = b; mId = hash2(k, row, seed + 7);
      mRest = Q && !keepsPattern((a + b) / 2, (row + 0.5) * bw, L, bw * 2, seed, Q.at((a + b) / 2, (row + 0.5) * bw)) ? 1 : 0;
    }
    const lx = x - mX0, w = mX1 - mX0;
    cell.joint = (gap > 0 && ly < gap) || lx === 0 ? 1 : 0; cell.corner = 0;
    cell.nail = nails && !cell.joint && bw >= 4 && (lx === 2 || lx === w - 3) && ly === ((bw + gap) >> 1) ? 1 : 0;
    if (cell.nail && hash2(mRow, mX0, seed + 8) < 0.4) cell.nail = 0;
    if (mRest) { cell.joint = 0; cell.nail = 0; }
    cell.rest = mRest;
    cell.id = mId; cell.lx = lx; cell.ly = ly; cell.w = w; cell.h = bw; cell.cx = mX0 + w / 2; cell.cy = row * bw + bw / 2;
    cell.row = row; cell.tall = 0;
    return cell;
  }
  return { at, cell };
}

const PANELS_OPTIONS = takes('createPanels', 'w h offset jitter seam bevel rivet seed quiet unit');

/**
 * Panels / plates / tiles on a grid: cells of `w` × `h` px, alternate rows offset by `offset` (0.5 = running bond),
 * an optional size jitter of the seams, `seam` px wide joints, `bevel` px on each panel's upper/left (+1 step) and
 * lower/right (−1 step) edge reported in cell.edge, and rivet px (2 px pairs) `rivet` px inside each corner.
 * cell.edge: +1 lit-side bevel, −1 far-side bevel, 0 face. (Material bevels, 1 step: the engine still lights it.)
 * @param {{ w?: number, h?: number, offset?: number, jitter?: number, seam?: number, bevel?: number, rivet?: number, seed?: number, quiet?: Quiet, unit?: any }} [o]
 *   w × h px (24 × 16 at 640 × 360, scaled) · quiet: as createMasonry · the rest as above
 * @returns {{ at: (x: number, y: number) => PatternCell & { edge: number, rivet: number }, cell: PatternCell & { edge: number, rivet: number } }}
 */
export function createPanels(o = {}) {
  PANELS_OPTIONS(o);
  const S = scaleOf(o.unit), PW = Math.max(3, o.w ?? S.px(24)), PH = Math.max(3, o.h ?? S.px(16)), off = o.offset ?? 0, jit = o.jitter ?? 0, seam = o.seam ?? 1;
  const bev = o.bevel ?? 0, riv = o.rivet ?? 0, seed = o.seed ?? 0, Q = o.quiet ?? null;
  const cell = /** @type {PatternCell & { edge: number, rivet: number }} */ ({ ...newCell(), edge: 0, rivet: 0 });
  const seamX = (/** @type {number} */ c, /** @type {number} */ r) => c * PW + Math.round((r & 1) * off * PW) + (jit > 0 ? Math.round((hash2(c, r, seed + 1) - 0.5) * jit * PW) : 0);
  /** @param {number} x @param {number} y */
  function at(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    const r = Math.floor(y / PH), ly = y - r * PH;
    let c = Math.floor((x - Math.round((r & 1) * off * PW)) / PW), a = seamX(c, r), b = seamX(c + 1, r);
    while (x < a) { c--; b = a; a = seamX(c, r); }
    while (x >= b) { c++; a = b; b = seamX(c + 1, r); }
    const lx = x - a, w = b - a;
    cell.joint = lx < seam || ly < seam ? 1 : 0; cell.corner = 0;
    cell.edge = 0;
    if (!cell.joint && bev > 0) {
      if (lx < seam + bev || ly < seam + bev) cell.edge = 1;
      else if (lx >= w - bev || ly >= PH - bev) cell.edge = -1;
    }
    cell.rivet = 0;
    if (!cell.joint && riv > 0 && w > 2 * riv + 4 && PH > 2 * riv + 2) {
      const rx = lx === seam + riv || lx === seam + riv + 1 || lx === w - riv - 1 || lx === w - riv - 2;
      const ry = ly === seam + riv || ly === PH - riv - 1;
      if (rx && ry) cell.rivet = 1;
    }
    cell.id = hash2(c, r, seed + 2); cell.lx = lx; cell.ly = ly; cell.w = w; cell.h = PH;
    cell.cx = a + w / 2; cell.cy = r * PH + PH / 2; cell.row = r; cell.tall = 0;
    cell.rest = Q && !keepsPattern(cell.cx, cell.cy, PW, PH, seed, Q.at(cell.cx, cell.cy)) ? 1 : 0;
    if (cell.rest) { cell.joint = 0; cell.edge = 0; cell.rivet = 0; }
    return cell;
  }
  return { at, cell };
}

/**
 * A hairline crack through the current block as a staircase of 2 px runs (start on the top joint, run down-left or
 * down-right): true on crack px. Works with any PatternCell of the masonry / panel samplers.
 * @param {PatternCell} c @param {number} amount 0..1 share of blocks that carry a crack
 */
export function blockCrack(c, amount) {
  const id = c.id;
  if (id >= amount || c.w < 9 || c.h < 7) return false;
  const k = id / amount;
  const sx = 3 + Math.floor(k * 977) % Math.max(1, c.w - 6), dir = k < 0.5 ? 1 : -1;
  const cx = sx + dir * (c.ly >> 1) * 2 + ((c.ly & 1) ? dir : 0);
  if (c.ly < 1 || c.ly > c.h * (0.55 + k * 0.45)) return false;
  return c.lx === cx || c.lx === cx + dir;
}

const PATCH_STEP_OPTIONS = often(takes('patchStep', 'up down freq aspect'));

/**
 * Tone drift by PATCHES: a whole-step offset for a block from a slow field read at its centre — about `up` of the
 * blocks one step lighter and `down` one step darker, in clusters, not per block (per-block tone reads as a
 * checkerboard). The field is stretched along the courses (`aspect` 2.5): a patch is a run of blocks along a course,
 * one or two courses tall — weathering that follows the structure, not a round blob of blocks.
 * @param {number} cx @param {number} cy block centre @param {number} seed
 * @param {{ up?: number, down?: number, freq?: number, aspect?: number }} [o] defaults 0.3 / 0.1 / 0.022 / 2.5
 *   (aspect 1 = round clusters; < 1 = columns, for vertical boards). freq is per px: the default is 0.022 at
 *   640 × 360 and falls as the frame grows, so a patch covers the same share of the picture
 * @returns {-1 | 0 | 1}
 */
export function patchStep(cx, cy, seed, o = {}) {
  PATCH_STEP_OPTIONS(o);
  const f = o.freq ?? 0.022 / unitOf(), a = Math.max(0.1, o.aspect ?? 2.5), k = Math.sqrt(a);
  const n = valueNoise((cx * f) / k, cy * f * k, seed + 61);
  if (n > 1 - (o.up ?? 0.3)) return 1;
  if (n < (o.down ?? 0.1)) return -1;
  return 0;
}

/** Result slot of blockNormal(): the normal (−1..1, y down) to brush on the px. */
export const BLOCK_N = { nx: 0, ny: 0 };

const BLOCK_NORMAL_OPTIONS = often(takes('blockNormal', 'tilt bevel axis:x|y|xy swap'));

/**
 * A BLOCK'S OWN NORMAL: every block / board / panel a little out of plane (a whole-block tilt of −`tilt`, 0 or +`tilt`
 * picked by its hash) plus `bevel` px on its edges facing out. Brush it on the block's px (pb.brush({ nx, ny })).
 * Why: a lamp's falloff is smooth and the palette snap cuts it into contour arcs that run straight across a wall of
 * same-tone boards (rings, or camouflage blotches once wobbled). With each board tilted its own way the light's value
 * jumps at every seam (lights.normal × tilt: ±15 % at tilt 0.5, normal 0.3), so the bands step board by board —
 * the way a painter ends each band at a different height on each board — and the bevels catch the light on every
 * joint. Use with lights.normal 0.4–0.6 (light.md §13). Writes BLOCK_N; allocation-free.
 *
 *   const c = planks.at(y, x);                                   // vertical boards: swap the axes
 *   blockNormal(c, seed, { tilt: 0.5, swap: true });
 *   L.brush({ nx: BLOCK_N.nx, ny: BLOCK_N.ny }); L.put(x, y, …);
 *
 * @param {PatternCell} c the cell of createMasonry / createPlanks / createPanels at this px
 * @param {number} seed
 * @param {{ tilt?: number, bevel?: number, axis?: 'x' | 'y' | 'xy', swap?: boolean }} [o] tilt (0.4) · bevel px (1; 0 =
 *   none) · axis of the tilt ('x': left / right, for boards and bricks; 'y': up / down; 'xy' both) · swap: the cell
 *   came from swapped axes (vertical boards: at(y, x)), so its lx / ly are the layer's y / x
 * @returns {{ nx: number, ny: number }}
 */
export function blockNormal(c, seed, o = {}) {
  BLOCK_NORMAL_OPTIONS(o);
  const t = o.tilt ?? 0.4, bv = o.bevel ?? 1, ax = o.axis ?? 'x', sw = !!o.swap;
  const h = hash2(Math.floor(c.cx), Math.floor(c.cy), seed + 91), h2 = hash2(Math.floor(c.cy), Math.floor(c.cx), seed + 92);
  let nx = ax !== 'y' ? t * (Math.floor(h * 3) - 1) : 0, ny = ax !== 'x' ? t * (Math.floor(h2 * 3) - 1) : 0;
  if (bv > 0) {
    // the cell's own axes: lx along its row, ly across; the joint px are lx < 1 / ly < 1
    const a = c.lx, b = c.ly, w = c.w, hh = c.h;
    const e1 = a <= bv ? -1 : a >= w - bv ? 1 : 0, e2 = b <= bv ? -1 : b >= hh - bv ? 1 : 0;
    const ex = sw ? e2 : e1, ey = sw ? e1 : e2;
    if (ex) nx = 0.75 * ex;
    if (ey) ny = 0.75 * ey;
  }
  BLOCK_N.nx = nx; BLOCK_N.ny = ny;
  return BLOCK_N;
}
