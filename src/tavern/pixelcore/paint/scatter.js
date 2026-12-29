// @ts-check
// paint/scatter — SOWING: where many of one thing go, and how large each is (stones, tufts, pads, flakes, lamps, windows, trees, stars).
// Nothing in nature stands at equal distances in one size. So everything here sows by itself in CLUMPS with EMPTY PLACES between them, at
// unequal gaps, and where sizes come along in THREE of them: one large, some of the middle size, many small. One can point at the
// large one, at the clump and at the empty place. `even: true` is the regular field, for what somebody has laid, planted or drilled.
//
//   const rows = sow({ x: 0, y: 200, w: 640, h: 120, minDist: 40, seed });        // rows of five: x, y, k (the size), u, v
//   stampSet(layer, stone, rows, { seed });                                       // far to near, each at its size (compose-recipe.js)
//   const pts = scatter({ x: 0, y: 0, w: 640, h: 40, minDist: 12, seed });        // places alone: Float32Array [x0, y0, x1, y1, …]
//   const onTops = scatterRuns(ctx.surface.tops, { minDist: 20, seed });          // along walkable tops
//   const trees = varySet(7, { h: [60, 150], w: [26, 46], lean: [-9, 7] }, { seed });   // sets of numbers for things you draw yourself
//
// THE KNOBS, the same in all of them
//   minDist  px between two of the middle size (a large one keeps 1.6 times as far off, a small one .6). It is never undercut
//   clump    px across a clump (3.6 × minDist); clumps gather in patches a quarter of the ground wide
//   empty    0 … .9 the share of the ground that stays clear (.5), measured on the ground there is: a short ledge gets its gap too
//   density  0 … 1 how packed a clump is (1) · mask(x, y) → 0 … 1: your own ground on top, where nothing may lie, where less
//   quiet    the buffer's quiet field (`pb.quiet`, paint/quiet.js): fewer things where the picture rests
//   sizes    rows [times the middle size, share of the things], large first (SIZES); 1: all alike
//   even     true: neither clumps nor empty places nor sizes: a planted row, cobbles, rivets, a texture
// The same input gives the same places. Everything allocates its result once per call: at the bake, not per frame.
// Along a surface that recedes: scatterSurface here, fieldOn (compose-field.js) with a recipe on it.

import { seedOf } from '../core/style.js';
import { hash2, valueNoise } from '../core/rng.js';
import { takes } from '../core/options.js';
import { keepShare } from './quiet.js';

/** THE THREE SIZES things stand in: [times the middle size, share of the things], the large ones first. */
export const SIZES = Object.freeze([Object.freeze([1.6, 0.12]), Object.freeze([1, 0.33]), Object.freeze([0.6, 0.55])]);

/** @typedef {import('./quiet.js').QuietField | null} Quiet */
/** The caller's mask with the quiet of the buffer in it. @param {((x: number, y: number) => number) | undefined} mask @param {Quiet | undefined} quiet @returns {((x: number, y: number) => number) | undefined} */
const hushed = (mask, quiet) => (quiet ? (x, y) => (mask ? mask(x, y) : 1) * keepShare(quiet.at(x, y)) : mask);

/**
 * Where clumps are on a ground w × h: (x, y) → 0..1. Patches a quarter of the ground wide, clumps c px across in them, a ragged edge on those.
 * @param {number} d minDist @param {number | undefined} c @param {number} w @param {number} h @param {number} seed
 */
function clumpsOn(d, c, w, h, seed) {
  const a = c ?? d * 3.6, b = Math.max(a, Math.min(d * 14, Math.max(w, h) / 4)), e = a * 0.47;
  return (/** @type {number} */ x, /** @type {number} */ y) => valueNoise(x / b + 2.7, y / b + 8.3, seed + 403) * 0.42 + valueNoise(x / a, y / a, seed + 401) * 0.4 + valueNoise(x / e + 5.1, y / e + 1.7, seed + 402) * 0.18;
}

/**
 * The clumps of a ground, from its own places: `at(c)` → the share 0..1 of the places with clump value c that are taken. `empty` of the
 * ground stays clear whatever its size, a clump thins toward its edge, and a few strays lie just off it.
 * @param {ArrayLike<number>} values the clump value of every place there is @param {number} empty
 * @param {ArrayLike<number>} [area] how much of the picture each stands for (all alike)
 */
function clumps(values, empty, area) {
  const n = values.length, order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b] || a - b), up = new Float64Array(n + 1);
  order.forEach((i, r) => { up[r + 1] = up[r] + (area ? area[i] : 1); });
  const q = (/** @type {number} */ f) => { let r = 0; while (r < n - 1 && up[r + 1] <= f * up[n]) r++; return n ? values[order[r]] : 0; };
  const thr = q(empty), off = q(empty * 0.7), full = q(empty + (1 - empty) * 0.35);
  return (/** @type {number} */ c) => (empty <= 0 ? 1 : c >= full ? 1 : c >= thr ? 0.55 + (0.45 * (c - thr)) / Math.max(1e-9, full - thr) : c >= off ? 0.07 : 0);
}
const share = (/** @type {number | undefined} */ e) => Math.min(0.9, Math.max(0, e ?? 0.5));

/**
 * As many places as a spacing allows in a rect (0, 0, W, H): jittered grid candidates, each taken when none before it is nearer than d.
 * @param {number} W @param {number} H @param {number} d @param {number} tries @param {number} seed
 * @returns {{ at: number[], h: number[] }} x, y pairs in scan order, and a hash per place
 */
function pack(W, H, d, tries, seed) {
  const cs = d / Math.SQRT2, gw = Math.max(1, Math.ceil(W / cs)), gh = Math.max(1, Math.ceil(H / cs)), d2 = d * d;
  // (a strip lower or narrower than a cell: the candidates fall on it, not beside it)
  const cw = Math.min(cs, W), ch = Math.min(cs, H);
  const grid = new Int32Array(gw * gh).fill(-1);
  /** @type {number[]} */ const at = [], h = [];
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) for (let t = 0; t < tries; t++) {
    const px = (gx + hash2(gx * 3 + t, gy, seed + 11)) * cw, py = (gy + hash2(gx, gy * 3 + t, seed + 13)) * ch;
    if (px >= W || py >= H) continue;
    const cx = (px / cs) | 0, cy = (py / cs) | 0;
    let ok = grid[cy * gw + cx] < 0;
    for (let j = Math.max(0, cy - 2); ok && j <= Math.min(gh - 1, cy + 2); j++) for (let i = Math.max(0, cx - 2); i <= Math.min(gw - 1, cx + 2); i++) {
      const q = grid[j * gw + i];
      if (q < 0) continue;
      const ddx = at[q] - px, ddy = at[q + 1] - py;
      if (ddx * ddx + ddy * ddy < d2) { ok = false; break; }
    }
    if (!ok) continue;
    grid[cy * gw + cx] = at.length;
    at.push(px, py); h.push(hash2(gx + t * 7919, gy, seed + 17));
  }
  return { at, h };
}

const SCATTER_OPTIONS = takes('scatter', 'x y w h minDist density empty even seed clump mask max tries quiet');

/**
 * PLACES in a rect, never nearer to each other than `minDist`: in clumps, with empty places between them (the head of this file).
 * Same inputs → same points.
 * @param {{ x?: number, y?: number, w: number, h: number, minDist: number, density?: number, empty?: number, even?: boolean, seed?: number,
 *           clump?: number, mask?: (x: number, y: number) => number, max?: number, tries?: number, quiet?: Quiet }} o
 *   density 0..1 (1 = as packed as the spacing allows; the count scales with it) · empty: the share left clear (.5) · even: true = the
 *   regular field, no clumps · mask → 0..1 per place · max = cap on the count: the middles of the clumps stay · tries = candidates per
 *   grid cell (2)
 * @returns {Float32Array} x, y pairs (in scan order of the candidates)
 */
export function scatter(o) {
  SCATTER_OPTIONS(o);
  return alike(o);
}
/** what scatter() does; `area` as in sow() @param {any} o @param {(x: number, y: number) => number} [area] */
function alike(o, area) {
  const x0 = o.x ?? 0, y0 = o.y ?? 0, d = Math.max(1, o.minDist), seed = seedOf(o.seed, 0), dens = o.density ?? 1, mask = hushed(o.mask, o.quiet), max = Math.max(0, o.max ?? Infinity), clumpAt = clumpsOn(d, o.clump, o.w, o.h, seed);
  const P = pack(o.w, o.h, d, o.tries ?? 2, seed), n = P.h.length;
  /** @type {number[]} */ const out = [];
  if (o.even) {
    for (let i = 0; i < n && out.length / 2 < max; i++) {
      const wx = x0 + P.at[i * 2], wy = y0 + P.at[i * 2 + 1], p = dens * (mask ? mask(wx, wy) : 1);
      if (p > 0 && P.h[i] < p) out.push(wx, wy);
    }
    return Float32Array.from(out);
  }
  const m = new Float64Array(n), c = new Float64Array(n);
  /** @type {number[]} */ const there = [], size = [];
  for (let i = 0; i < n; i++) {
    const wx = x0 + P.at[i * 2], wy = y0 + P.at[i * 2 + 1];
    m[i] = dens * (mask ? mask(wx, wy) : 1); c[i] = clumpAt(wx, wy);
    if (m[i] > 0) { there.push(c[i]); if (area) size.push(area(wx, wy)); }
  }
  const at = clumps(there, share(o.empty), area && size);
  /** @type {number[]} */ let kept = [];
  for (let i = 0; i < n; i++) if (m[i] > 0 && P.h[i] < m[i] * at(c[i])) kept.push(i);
  if (kept.length > max) kept = kept.sort((a, b) => c[b] - c[a] || a - b).slice(0, max).sort((a, b) => a - b);
  for (const i of kept) out.push(x0 + P.at[i * 2], y0 + P.at[i * 2 + 1]);
  return Float32Array.from(out);
}

const SOW_OPTIONS = takes('sow', 'x y w h minDist density empty even seed sizes mask area max clump quiet tries');

/**
 * SOWING: places in a rect AND the size of the thing on each. The large ones stand in the middle of their clumps and far from each other,
 * the small ones crowd round them and stray. Things of sizes a and b keep (a + b) / 2 × minDist apart, 28 % less when they differ: the small ones lean on the large ones.
 * @param {{ x?: number, y?: number, w: number, h: number, minDist: number, density?: number, empty?: number, even?: boolean, seed?: number,
 *   sizes?: ArrayLike<ArrayLike<number>> | 1, mask?: (x: number, y: number) => number, area?: (x: number, y: number) => number, max?: number, clump?: number, quiet?: Quiet, tries?: number }} o
 *   the head of this file; tries: as scatter; max: things at most (the large ones stay) · area(x, y): how much of the picture a place there takes, for a ground
 *   that recedes (1): `empty` is counted on the picture
 * @returns {Float32Array} rows of five, far (top) → near: x, y, k = the size, u, v = the place in the rect; what stampSet takes
 */
export function sow(o) {
  SOW_OPTIONS(o);
  const x0 = o.x ?? 0, y0 = o.y ?? 0, d = Math.max(1, o.minDist), seed = seedOf(o.seed, 0), max = Math.max(0, o.max ?? Infinity), clumpAt = clumpsOn(d, o.clump, o.w, o.h, seed);
  /** @type {number[]} */ const rows = [];
  if (o.even || o.sizes === 1) {
    const p = alike(o, o.area);
    for (let i = 0; i < p.length; i += 2) rows.push(p[i], p[i + 1], 1, p[i] - x0, p[i + 1] - y0);
    return byRow(rows);
  }
  const sizes = Array.from(/** @type {any} */ (o.sizes ?? SIZES), (r) => [Math.max(0.05, r[0]), r[1]]).sort((a, b) => b[0] - a[0]);
  const least = sizes[sizes.length - 1][0], most = sizes[0][0], sum = sizes.reduce((s, r) => s + r[1], 0) || 1, mask = hushed(o.mask, o.quiet), dens = o.density ?? 1;
  // how many: what the middle size would give there, clumps and density counted in
  const seen = (/** @type {{ at: number[], h: number[] }} */ P) => P.h.map((h, i) => { const x = P.at[i * 2], y = P.at[i * 2 + 1]; return { x, y, h, c: clumpAt(x0 + x, y0 + y), m: dens * (mask ? mask(x0 + x, y0 + y) : 1) }; }).filter((q) => q.m > 0);
  const tries = o.tries ?? 2, mid = seen(pack(o.w, o.h, d, tries, seed)), area = o.area, at = clumps(mid.map((q) => q.c), share(o.empty), area && mid.map((q) => area(x0 + q.x, y0 + q.y)));
  const total = Math.min(max, Math.round(mid.reduce((s, q) => s + q.m * at(q.c), 0) * 1.25));
  if (total < 1) return new Float32Array(0);
  const all = seen(pack(o.w, o.h, d * least * 0.8, tries, seed + 7));
  // what is taken so far, in cells as wide as the farthest two may reach
  const reach = most * d, gw = Math.max(1, Math.ceil(o.w / reach)), gh = Math.max(1, Math.ceil(o.h / reach));
  /** @type {number[][]} */ const cells = Array.from({ length: gw * gh }, () => []);
  const free = (/** @type {any} */ q, /** @type {number} */ k) => {
    const cx = Math.min(gw - 1, (q.x / reach) | 0), cy = Math.min(gh - 1, (q.y / reach) | 0);
    for (let j = Math.max(0, cy - 1); j <= Math.min(gh - 1, cy + 1); j++) for (let i = Math.max(0, cx - 1); i <= Math.min(gw - 1, cx + 1); i++) for (const e of cells[j * gw + i]) {
      const r = rows[e + 2], far = ((k + r) / 2) * d * (Math.abs(r - k) < 1e-6 ? 1 : 0.72), a = rows[e + 3] - q.x, b = rows[e + 4] - q.y;
      if (a * a + b * b < far * far) return false;
    }
    return true;
  };
  let left = total;
  sizes.forEach(([k, part], s) => {
    const last = s === sizes.length - 1, want = last ? left : Math.min(left, Math.max(s === 0 ? 1 : 0, Math.round((total * part) / sum)));
    // the larger, the nearer to the middle of a clump; the smallest anywhere in it, and a few of them just off it
    const pull = last ? 0 : k > 1 ? 0.75 : 0.35, list = all.map((q, i) => ({ q, i, v: pull * q.c + (1 - pull) * hash2(i, s * 7 + 3, seed + 19) }));
    list.sort((a, b) => b.v - a.v || a.i - b.i);
    let n = 0;
    for (const { q } of list) {
      if (n >= want) break;
      const p = q.m * at(q.c);
      if (!(q.h < p) || (!last && p < 0.5 * q.m) || !free(q, k)) continue;
      cells[Math.min(gh - 1, (q.y / reach) | 0) * gw + Math.min(gw - 1, (q.x / reach) | 0)].push(rows.length);
      rows.push(x0 + q.x, y0 + q.y, k, q.x, q.y); n++;
    }
    left -= n;
  });
  return byRow(rows);
}
/** rows of five, top to bottom @param {number[]} rows */
function byRow(rows) {
  const n = rows.length / 5, order = Array.from({ length: n }, (_, i) => i).sort((a, b) => rows[a * 5 + 1] - rows[b * 5 + 1] || rows[a * 5] - rows[b * 5]), out = new Float32Array(rows.length);
  order.forEach((r, i) => { for (let c = 0; c < 5; c++) out[i * 5 + c] = rows[r * 5 + c]; });
  return out;
}

const CLUSTER_MASK_OPTIONS = takes('clusterMask', 'scale share');

/**
 * Cluster mask in 0..1: a slow field thresholded so about `share` of the area is populated, with soft edges.
 * Feed scatter's `mask` with it to get groups and empty stretches. @param {number} x @param {number} y @param {number} seed
 * @param {{ scale?: number, share?: number }} [o] scale = frequency per px (0.012: groups ~80 px), share (0.45)
 */
export function clusterMask(x, y, seed, o = {}) {
  CLUSTER_MASK_OPTIONS(o);
  const n = valueNoise(x * (o.scale ?? 0.012), y * (o.scale ?? 0.012) * 0.7, seed + 401);
  const thr = 1 - (o.share ?? 0.45);
  return n <= thr - 0.08 ? 0 : n >= thr + 0.08 ? 1 : (n - thr + 0.08) / 0.16;
}

const SCATTER_RUNS_OPTIONS = takes('scatterRuns', 'minDist density empty even seed margin clump mask quiet');

/**
 * Points along surface runs (tops / undersides / walls of ctx.surface, or any [{ x, y, len }]): never nearer than `minDist` along a run, in
 * clumps with empty stretches between (the head of this file), `margin` px kept clear at the run ends. For walls (`side` present) the
 * run goes DOWN from (x, y); otherwise along x.
 * @param {Array<{ x: number, y: number, len: number, side?: number }>} runs
 * @param {{ minDist: number, density?: number, empty?: number, even?: boolean, seed?: number, margin?: number, clump?: number, mask?: (x: number, y: number) => number, quiet?: Quiet }} o
 * @returns {Float32Array} x, y pairs (y = the run's edge row)
 */
export function scatterRuns(runs, o) {
  SCATTER_RUNS_OPTIONS(o);
  const d = Math.max(1, o.minDist), dens = o.density ?? 1, seed = seedOf(o.seed, 0), m = o.margin ?? 2, clumpAt = clumpsOn(d, o.clump, Math.max(0, ...runs.map((r) => r.len)), 0, seed);
  /** @type {number[]} */ const out = [], c = [];
  for (const r of runs) {
    const vertical = r.side !== undefined;
    let next = m;
    for (let s = m; s < r.len - m; s++) {
      if (s < next) continue;
      const x = vertical ? r.x : r.x + s, y = vertical ? r.y + s : r.y;
      const p = dens * (o.mask ? o.mask(x, y) : 1);
      // a candidate every px once the spacing is clear; accepted spacing jitters to 1–1.6 × minDist (no ruled cadence)
      if (hash2(x, y, seed + 23) < p * 0.35) { out.push(x, y); c.push(clumpAt(x, y)); next = s + d * (1 + 0.6 * hash2(y, x, seed + 29)); }
    }
  }
  const at = o.even ? () => 1 : clumps(c, share(o.empty)), quiet = o.quiet;
  return Float32Array.from(out.filter((_, i) => { const x = out[i & ~1], y = out[i | 1]; return hash2(x, y, seed + 31) < at(c[i >> 1]) * (quiet ? keepShare(quiet.at(x, y)) : 1); }));
}

const VARY_SET_OPTIONS = takes('varySet', 'seed tries window even sizes');

/**
 * VARIATION for many things built from ONE recipe (trees, rocks, houses, lamps, crates): `n` parameter sets drawn from `spec`, each
 * chosen (best of `tries` seeded candidates) to differ as much as possible from the `window` instances before it, so neighbours never
 * share a silhouette and no two read as clones. They come in THREE SIZES (one large in seven, two of the middle, the rest small; the
 * large ones stand apart and not at the ends): `size` says which. A numeric knob [min, max] (or [min, max, 'int']) that lies above zero
 * is a measure and follows the size, all of them together: a large tree is high, wide and has more tiers. One that starts at zero or
 * crosses it (a lean, a wear) is free. A list of options (['young', 'old', 'dead']) never repeats three times in a row.
 * Vary SILHOUETTE knobs first (height, lean, crown width, tier count, gaps, a dead limb), colour last. Same inputs → same sets.
 * Bake-time (allocates its result).
 * @param {number} n
 * @param {Record<string, any[]>} spec knob name → [min, max] | [min, max, 'int'] | [option, option, …]
 * @param {{ seed?: number, tries?: number, window?: number, even?: boolean, sizes?: string[] }} [o] tries (10) · window: how many previous instances it
 *   must differ from (3) · sizes: the names of the knobs that follow the size, when it is not all that lie above zero ([]: none) · even: true =
 *   every knob free over its whole range, no sizes
 * @returns {Array<Record<string, any>>} one object per instance (`i`: its index, `size` 'large' | 'middle' | 'small', plus every knob)
 */
export function varySet(n, spec, o = {}) {
  VARY_SET_OPTIONS(o);
  const seed = seedOf(o.seed, 0), tries = Math.max(1, o.tries ?? 10), win = Math.max(1, o.window ?? 3);
  const keys = Object.keys(spec);
  const isNum = keys.map((k) => typeof spec[k][0] === 'number' && typeof spec[k][1] === 'number' && (spec[k].length === 2 || spec[k][2] === 'int'));
  const sized = keys.map((k, i) => !o.even && n > 1 && isNum[i] && (o.sizes ? o.sizes.includes(k) : Math.min(spec[k][0], spec[k][1]) > 0)), rank = o.even || n < 2 ? null : ranks(n, seed);
  /** @type {number[][]} */ const norm = [];
  /** @type {Array<Record<string, any>>} */ const out = [];
  for (let i = 0; i < n; i++) {
    let best = -1, bestU = /** @type {number[]} */ ([]);
    for (let c = 0; c < tries; c++) {
      const u = keys.map((_, k) => { const h = hash2(i * 131 + c, k * 17 + 3, seed); return rank && sized[k] ? SPAN[rank[i]][0] + SPAN[rank[i]][1] * h : h; });
      // options: no three equal in a row
      let ok = true;
      keys.forEach((key, k) => {
        if (isNum[k] || i < 2) return;
        const m = spec[key].length, pick = Math.min(m - 1, Math.floor(u[k] * m));
        if (pick === Math.min(m - 1, Math.floor(norm[i - 1][k] * m)) && pick === Math.min(m - 1, Math.floor(norm[i - 2][k] * m))) ok = false;
      });
      let dmin = 1e9;
      for (let j = Math.max(0, i - win); j < i; j++) {
        let d = 0;
        for (let k = 0; k < keys.length; k++) {
          const a = isNum[k] ? u[k] : Math.floor(u[k] * spec[keys[k]].length), b = isNum[k] ? norm[j][k] : Math.floor(norm[j][k] * spec[keys[k]].length);
          d += isNum[k] ? (a - b) * (a - b) : a === b ? 0 : 0.25;
        }
        dmin = Math.min(dmin, d);
      }
      const score = (ok ? 1 : 0) * 10 + Math.min(dmin, 9);
      if (score > best) { best = score; bestU = u; }
    }
    norm.push(bestU);
    /** @type {Record<string, any>} */ const r = rank ? { i, size: RANKS[rank[i]] } : { i };
    keys.forEach((key, k) => {
      const s = spec[key], u = bestU[k];
      if (isNum[k]) { const v = s[0] + (s[1] - s[0]) * u; r[key] = s[2] === 'int' ? Math.min(s[1], Math.floor(s[0] + (s[1] - s[0] + 1) * u)) : v; }
      else r[key] = s[Math.min(s.length - 1, Math.floor(u * s.length))];
    });
    out.push(r);
  }
  return out;
}
/** the part of a measure's range each size takes, [from, over] */
const RANKS = ['large', 'middle', 'small'], SPAN = [[0.84, 0.16], [0.4, 0.2], [0, 0.22]];
/** which of the three sizes each of n in a row has: the large ones never side by side, nor at an end while there is another place @param {number} n @param {number} seed */
function ranks(n, seed) {
  const r = new Uint8Array(n).fill(2), order = Array.from({ length: n }, (_, i) => i).sort((a, b) => hash2(a, 5, seed + 37) - hash2(b, 5, seed + 37) || a - b);
  let large = Math.max(1, Math.round(n / 7)), middle = n < 3 ? 0 : Math.max(1, Math.round(n * 0.3));
  for (const i of order) if (large > 0 && (n < 3 || (i > 0 && i < n - 1)) && r[i - 1] !== 0 && r[i + 1] !== 0) { r[i] = 0; large--; }
  for (const i of order) if (middle > 0 && r[i] === 2) { r[i] = 1; middle--; }
  return r;
}

const SS_F = { u: 0, v: 0, du: 1, dv: 1, nx: 0, ny: 0, dz: 0, k: 1, ux: 1, uy: 0, vx: 0, vy: 1 };
const SS_OUT = new Float32Array(3);

const SCATTER_SURFACE_OPTIONS = takes('scatterSurface', 'minDist density empty even sizes seed max minK mask quiet');

/**
 * Places ON A SURFACE THAT RECEDES, with their sizes: sown (the head of this file) in the surface's OWN coordinates (the form's u, v), then
 * carried to the picture by the form, so on a plane that runs to a horizon they crowd and shrink with distance, and on a round
 * form they crowd toward the limb. Each comes with `k`, how large to draw it there: the drawn size of a unit (1 at the form's origin
 * … 0 at a horizon) times its own size. Rows are ordered FAR → NEAR, so painting them in order overlaps correctly. Deterministic.
 * @param {{ at: (x: number, y: number, F: any) => boolean, to?: (u: number, v: number, out: Float32Array) => boolean }} form
 *   a Form with `to` (form-frame.js)
 * @param {{ x: number, y: number, w: number, h: number, m: Uint8Array }} shape where points may land (form-shape.js)
 * @param {{ minDist: number, density?: number, empty?: number, even?: boolean, sizes?: ArrayLike<ArrayLike<number>> | 1, seed?: number, max?: number,
 *   minK?: number, mask?: (u: number, v: number) => number, quiet?: Quiet }} o minDist in SURFACE px · density 0..1 (1) · empty, even, sizes: as sow · max points ·
 *   minK: drop places where a unit is drawn smaller than this (0.05) · mask(u, v) → 0..1 chance
 * @returns {Float32Array} rows of five: x, y, k, u, v
 */
export function scatterSurface(form, shape, o) {
  SCATTER_SURFACE_OPTIONS(o);
  if (!form.to) throw new Error('scatterSurface: the form has no `to` (surface point → px); use a flat, plane or round form');
  // the surface box the shape covers: sample the shape's px through the form
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  const step = Math.max(1, Math.floor(Math.min(shape.w, shape.h) / 48));
  for (let j = 0; j < shape.h; j += step) for (let i = 0; i < shape.w; i += step) {
    if (!shape.m[j * shape.w + i] || !form.at(shape.x + i, shape.y + j, SS_F)) continue;
    if (SS_F.u < u0) u0 = SS_F.u; if (SS_F.u > u1) u1 = SS_F.u; if (SS_F.v < v0) v0 = SS_F.v; if (SS_F.v > v1) v1 = SS_F.v;
  }
  if (!(u1 > u0) || !(v1 > v0)) return new Float32Array(0);
  const d = Math.max(1, o.minDist), minK = o.minK ?? 0.05, even = !!o.even;
  /** on the picture: is the place (u, v) in the shape and near enough? its px and drawn size are then in SS_OUT */
  const seen = (/** @type {number} */ u, /** @type {number} */ v) => {
    if (!form.to(u, v, SS_OUT)) return false;
    const a = Math.floor(SS_OUT[0]) - shape.x, b = Math.floor(SS_OUT[1]) - shape.y;
    return SS_OUT[2] >= minK && a >= 0 && b >= 0 && a < shape.w && b < shape.h && !!shape.m[b * shape.w + a];
  };
  // a surface that runs far into the depth is huge in its own px: cap the candidate grid, keeping the spacing
  const CAP = 1 << (even || o.sizes === 1 ? 20 : 18), cs = d / Math.SQRT2;
  let w = u1 - u0 + d, h = v1 - v0 + d;
  if ((w / cs) * (h / cs) > CAP) { const f = Math.sqrt(CAP / ((w / cs) * (h / cs))); if (h > w) { v0 = v1 - h * f; h *= f; } else w *= f; }
  const box = { x: u0 - d / 2, y: v0 - d / 2, w, h, minDist: d, density: o.density ?? 1, seed: seedOf(o.seed, 0) };
  // (sown, a place that is not in the picture is none: the clumps and the share left empty are counted on what one sees)
  // (the quiet of the buffer lies in its own px: asked where the place is seen)
  const quiet = o.quiet, mask = !quiet ? o.mask : (/** @type {number} */ u, /** @type {number} */ v) => (seen(u, v) ? keepShare(quiet.at(SS_OUT[0], SS_OUT[1])) * (o.mask ? o.mask(u, v) : 1) : 0);
  const pts = even ? sow({ ...box, even, mask }) : sow({ ...box, empty: o.empty, sizes: o.sizes, mask: (u, v) => (seen(u, v) ? (mask ? mask(u, v) : 1) : 0), area: (u, v) => (form.to(u, v, SS_OUT) ? SS_OUT[2] * SS_OUT[2] : 0) });
  /** @type {number[]} */ const rows = [], own = [];
  for (let i = 0; i < pts.length; i += 5) {
    if (!seen(pts[i], pts[i + 1])) continue;
    rows.push(Math.floor(SS_OUT[0]), Math.floor(SS_OUT[1]), SS_OUT[2], pts[i], pts[i + 1]); own.push(pts[i + 2]);
  }
  const n = rows.length / 5, order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((p, q) => rows[p * 5 + 2] - rows[q * 5 + 2] || rows[p * 5 + 1] - rows[q * 5 + 1] || rows[p * 5] - rows[q * 5]);
  const max = Math.min(n, o.max ?? Infinity), out = new Float32Array(max * 5);
  // with a cap, keep the NEAREST points (the ones that read), still far → near
  for (let i = 0; i < max; i++) { const s = order[n - max + i]; for (let c = 0; c < 5; c++) out[i * 5 + c] = rows[s * 5 + c]; out[i * 5 + 2] *= own[s]; }
  return out;
}
