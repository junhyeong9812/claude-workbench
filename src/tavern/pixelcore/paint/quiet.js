// @ts-check
// paint/quiet — QUIET: where a picture rests, so that its hero is heard. A quiet field says how much a place gives up, 0 to 3
// steps, and every painter that lays a pattern, a mark or a thing takes that much away WHILE it paints. Nothing is
// filtered afterwards: the bytes are baked, a function of the layer's own px, and rigid like the rest of the layer.
//
//   step 1   the pattern stands in patches (about half of it) with rest between them, where whole blocks lie together in
//            broad clusters of one tone; small marks and wear go first
//   step 2   a few patches are left (a fifth), tones keep within a step of the body, and a surface that lies wholly out
//            here sits a step nearer the middle of its ramp
//   step 3   no pattern: the body and its broad clusters, two steps nearer the middle
//   Between two steps the share of blocks that keep their pattern falls evenly, block by block: no ring round the hero.
//
//   bakeScene({ ..., quiet: { round: [x, y, w, h] } })              every layer: as painted at the hero (world px), quieter away from it
//   bakeScene({ ..., quiet: { mid: 2, play: { round: HERO } } })    layer by layer: a whole plane, a field of its own
//   ctx.layers.play.quiet = quietField({ shape: pane, level: 2 });  one stage: all that is painted next, inside that shape
//   ctx.layers.play.quiet = null;                                   and loud again
//
// WHAT READS IT: paintSurface (and all that paints through it: patternOf's kinds, wear, buildWall, buildRoof, recipes),
// stampSet and fieldOn (fewer, a little larger, less contrast) take the field of the buffer they paint on. What has no
// buffer is handed it: createMasonry({ quiet }), createPlanks, createPanels, scatter({ quiet }), scatterRuns,
// scatterSurface. A pattern of your own finds the step in its material: (F, M) => M.quiet.
//
// WITHOUT BEING ASKED a pattern on a round form (formRound) lets go in the darkest of its bands and in its lit cap, and
// stands in the half light between; quiet: false on the material keeps it whole. A field with a `key` does the
// same on every other form that turns (sweeps, relief, ridges, facets), one with `lamps` on flat walls round a lamp: quiet
// at the lamp, whole in its half light, quiet again beyond its reach.
//
// It takes away pattern, marks and tones, not light: a lit window stays loud. For that, less light on it, or a darker one.
// Whether it was enough: preview.mjs --squint.

import { hash2, valueNoise } from '../core/rng.js';
import { scaleOf } from '../core/scale.js';
import { takes } from '../core/options.js';

/**
 * @typedef {{ at: (x: number, y: number) => number, key: number[] | null }} QuietField   at: 0 (as painted) … 3 (no pattern) at a px of
 *   the buffer · key: the direction toward the light in the picture, for the forms that turn (null: only what a form says itself)
 * @typedef {{ round?: ArrayLike<number> | ArrayLike<number>[], near?: number, far?: number, most?: number,
 *   box?: ArrayLike<number>, shape?: import('./form-shape.js').Shape, level?: number,
 *   lamps?: { x: number, y: number, radius: number }[], key?: ArrayLike<number> | { azimuth: number } }} QuietSpec
 * @typedef {number | QuietSpec | QuietField | ((x: number, y: number) => number) | (number | QuietSpec | ((x: number, y: number) => number))[] | null | false} Quiet
 */

/** share of blocks that keep their pattern at 0, ½, 1, 1½, 2, 2½ steps, as limits on the noise that gathers them in patches; none at 3 */
const LIMIT = [-1, 0.331, 0.474, 0.579, 0.667, 0.76, 1.01];

const lerp = (/** @type {number} */ q) => { const i = Math.min(5, Math.floor(q * 2)), f = q * 2 - i; return LIMIT[i] + (LIMIT[i + 1] - LIMIT[i]) * f; };

/**
 * Does a block keep its pattern under q steps of quiet? Asked with the block's middle, so a block is drawn whole or not at
 * all; the blocks that keep it stand together in patches four or five of them wide. @param {number} cx @param {number} cy the middle, in the
 * pattern's own px @param {number} w @param {number} h px of a block @param {number} seed @param {number} q 0..3
 */
export function keepsPattern(cx, cy, w, h, seed, q) {
  if (!(q > 0)) return true;
  if (q >= 3) return false;
  return 0.8 * valueNoise(cx / (w * 4.5), cy / (h * 4.5), seed + 611) + 0.2 * hash2(Math.floor(cx), Math.floor(cy), seed + 613) > lerp(q);
}

/** The share of scattered things that stay under q steps of quiet: 1, .7, .4, .1. @param {number} q */
export const keepShare = (q) => (q > 0 ? 1 - 0.3 * Math.min(3, q) : 1);

/**
 * The extra steps of quiet a px takes from the light on it: `d` is how squarely its normal faces the light (−1 … 1). Two in
 * deep shade, one in the lit cap, none in the half light between. @param {number} d
 */
export const lightQuiet = (d) => (d < -0.45 ? 2 : d < -0.2 ? ((-0.2 - d) / 0.25) * 2 : d > 0.75 ? 1 : 0);

const dirOf = (/** @type {any} */ k) => {
  if (!k) return null;
  const v = typeof k.azimuth === 'number' ? [Math.cos((k.azimuth * Math.PI) / 180), -Math.sin((k.azimuth * Math.PI) / 180)] : [k[0], k[1]], l = Math.hypot(v[0], v[1]);
  if (!(l > 0)) throw new Error('quiet: key is the direction toward the light, [dx, dy] in the picture (y down) or { azimuth } as keyLight takes it');
  return [v[0] / l, v[1] / l];
};

const NAMES = ['round', 'near', 'far', 'most', 'box', 'shape', 'level', 'lamps', 'key', 'at'];

const OPTIONS = takes('quietField', 'unit toX toY');

/**
 * A quiet field from its description.
 *   a number 0..3                 the whole buffer: a plane behind the play plane
 *   { round, near, far, most }    everything away from the hero: `round` its box [x, y, w, h] (or several, or [x, y, r] for a circle),
 *                                 0 steps as far as `near` px from it, then evenly up to `most` at `far`
 *   { shape, level }, { box, level }   a shape or a box that is to be quiet, whatever stands round it
 *   { lamps: [{ x, y, radius }] } walls lit by lamps: 1 step at the lamp, none in its half light, 2 beyond its reach
 *   { key }                       the light's direction ([dx, dy] toward it, y down, or { azimuth }): patterns let go in the deep
 *                                 shade and in the lit cap of every form that turns
 *   (x, y) => 0..3                your own · a list: the quietest of several
 * One description may hold several of these; the quietest counts.
 * @param {Quiet | undefined} spec
 * @param {{ unit?: any, toX?: (x: number) => number, toY?: (y: number) => number }} [o] toX, toY: where a place given in world px
 *   lies in this buffer (bakeScene passes the layer's own; a shape, a box's and a circle's size stay px) ·
 *   near 24, far 150 px as at 640 × 360, most 2, level 2
 * @returns {QuietField | null} null when nothing is quiet
 */
export function quietField(spec, o = {}) {
  OPTIONS(o);
  if (spec === null || spec === undefined || spec === false || spec === 0) return null;
  const S = scaleOf(o.unit), toX = o.toX ?? ((/** @type {number} */ x) => x), toY = o.toY ?? ((/** @type {number} */ y) => y);
  /** @type {((x: number, y: number) => number)[]} */ const parts = [];
  /** @type {number[] | null} */ let key = null;
  /** a box of the world where it lies in this buffer: its middle moves with the layer, its size stays @param {ArrayLike<number>} b @returns {number[]} */
  const placed = (b) => (b.length === 3 ? [toX(b[0]), toY(b[1]), b[2]] : [toX(b[0] + b[2] / 2) - b[2] / 2, toY(b[1] + b[3] / 2) - b[3] / 2, b[2], b[3]]);
  for (const s of /** @type {any[]} */ (Array.isArray(spec) ? spec : [spec])) {
    if (typeof s === 'number') { if (s > 0) parts.push(() => s); continue; }
    if (typeof s === 'function') { parts.push(s); continue; }
    if (!s) continue;
    if (typeof s.at === 'function') { parts.push(s.at); key = s.key ?? key; continue; }
    const odd = Object.keys(s).filter((k) => !NAMES.includes(k));
    if (odd.length) throw new Error(`quiet: no option "${odd.join('", "')}" (${NAMES.slice(0, -1).join(', ')}; by layer: the layer's name)`);
    if (s.key) key = dirOf(s.key);
    if (s.round) {
      const boxes = (typeof s.round[0] === 'number' ? [s.round] : Array.from(s.round)).map(placed), near = s.near ?? S.px(24), far = Math.max(near + 1, s.far ?? S.px(150)), most = Math.min(3, s.most ?? 2);
      parts.push((x, y) => {
        let d = Infinity;
        for (const b of boxes) {
          const dx = b.length === 3 ? 0 : x < b[0] ? b[0] - x : x > b[0] + b[2] ? x - b[0] - b[2] : 0, dy = b.length === 3 ? 0 : y < b[1] ? b[1] - y : y > b[1] + b[3] ? y - b[1] - b[3] : 0;
          const e = b.length === 3 ? Math.hypot(x - b[0], y - b[1]) - b[2] : Math.sqrt(dx * dx + dy * dy);
          if (e < d) d = e;
        }
        return d <= near ? 0 : d >= far ? most : (most * (d - near)) / (far - near);
      });
    }
    const level = Math.min(3, s.level ?? 2);
    if (s.shape) { const { x: x0, y: y0, w, h, m } = s.shape; parts.push((x, y) => { const i = Math.floor(x) - x0, j = Math.floor(y) - y0; return i >= 0 && j >= 0 && i < w && j < h && m[j * w + i] ? level : 0; }); }
    if (s.box) { const b = placed(s.box); parts.push((x, y) => (x >= b[0] && y >= b[1] && x < b[0] + b[2] && y < b[1] + b[3] ? level : 0)); }
    if (s.lamps && s.lamps.length) {
      const lamps = s.lamps.map((/** @type {any} */ l) => [toX(l.x), toY(l.y), l.radius]);
      parts.push((x, y) => { let t = Infinity; for (const l of lamps) { const e = Math.hypot(x - l[0], y - l[1]) / l[2]; if (e < t) t = e; } return t < 0.12 ? 1 : t < 0.25 ? (0.25 - t) / 0.13 : t < 0.7 ? 0 : t < 1.1 ? (t - 0.7) / 0.2 : 2; });
    }
    if (s.level !== undefined && !s.shape && !s.box) parts.push(() => level);
  }
  if (!parts.length) return key ? { at: () => 0, key } : null;
  const at = parts.length === 1 ? parts[0] : (/** @type {number} */ x, /** @type {number} */ y) => { let q = 0; for (let i = 0; i < parts.length; i++) { const v = parts[i](x, y); if (v > q) q = v; } return q; };
  return { at, key };
}

/** Is this description one per layer ({ mid: 2, play: { round } })? @param {any} spec @param {string[]} layers their names */
export const quietByLayer = (spec, layers) => !!spec && typeof spec === 'object' && !Array.isArray(spec) && typeof spec.at !== 'function' && Object.keys(spec).some((k) => layers.includes(k));
