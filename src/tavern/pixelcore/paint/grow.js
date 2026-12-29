// @ts-check
// paint/grow — PLANTS THAT GROW. The plant is made once, as px that each have a time of birth; any moment of its
// growth is then a picture that can be looked up. Growing only adds px: nothing drawn ever crawls. The look is yours: ramps, leaf shapes, petals.
//
//   const G = growPlant({ root: [212, 300], cling: collider, seed: 3 });              // a vine up a wall
//   growPaint(L, G, { ramp: BARK, leafRamp: LEAF, upTo: 0.6 });                       // painted into a layer, 60 % grown
//   growPlant({ root: [300, 330], envelope: { ellipse: [300, 210, 60, 55] } })        // a tree: a closed crown on its trunk
//   life.add(createGrowth(G, { ramp: BARK, leafRamp: LEAF, layer: play, renderer })); // live/growth.js: it grows
//
// growPlant(o) -> G. WHERE IT GROWS, one of five ways:
//   cling       a Collider, or (x, y) => solid: the plant CLIMBS. Its stems run through the air px within `reach` (5) px
//               of a solid, round corners and over ledges, `length` (240) px at most; `strands` (3) stems cross each
//               other; sprays hang up to `spray` (8, 0 = none) px further out. An envelope limits the region.
//   kind 'colonise' (without cling)  stems reach for points spread over an `envelope`: { ellipse: [cx, cy, rx, ry] },
//               { rect: [x, y, w, h] } or { mask, box: [x, y, w, h] } (a function (x, y), or bytes of the box's size;
//               stems never leave a mask: a wall with its windows cut out). `attractors` (by area), `ragged` 0..1 (0.35:
//               how thin it gets far from the root), `step` 2, `kill` 4 (px between stems), `influence` 18 px: how far a
//               point pulls. If over a quarter stay out of reach, the console says so once, and what gets there.
//               AN ELLIPSE OR A RECT OF 40 PX OR MORE BOTH WAYS IS A BODY (a crown, a bush, a hedge) unless you set `every`
//               or `pair`: leaves of 5 to 7 px in pairs every 2 px (larger past 200 px), bare 'trunk', twice the points,
//               ragged 0.1, wander 0.5, maxWidth by its size
//   kind 'lsys' an L-system: `axiom`, `rules` { F: 'F[+F]F' | [several] }, `iterations` 4, `angle` 25 degrees, `len` 2 px
//               per F, `jitter` 0.15. F draws, + - turn, [ ] branch. Without rules: the preset 'sprig'
//   stems       lines you GIVE, [[[x, y], [x, y], ...], ...]: a route, a crack, a signature. One that starts on an earlier
//               line leaves it when the growth gets there, any other starts with the first; `inTurn` true: one after
//               another, as a pen writes. `root`: the first point if you give none. `girth` 100 = one width all along
//   period      px: a runner along +x that repeats after `period` px, with side stems in the envelope; `along` (x) => y
//               is its line (it must repeat too). For createGrowth({ loop: 'conveyor' })
// `preset`: a name in GROW_PRESETS ('fern', 'sprig', 'weed') or a row like those: any options of growPlant, under your
//   own; the `len` of a row scales with the frame.
// For all of them: `root` [x, y] · `dir` [0, -1], where it wants to go, `pull` 0..1 how much (0.25) · `wander` 0..1
//   (0.25) · `density` (x, y) => 0..1 how thick it grows there (1): low = stems far apart and few leaves, 0 none ·
//   `girth` how soon a stem widens (0.067: 2 px with 34 px of plant above it, 3 px with 93) up to `maxWidth` (3;
//   colonise 5, lsys 2) · `maxNodes` 4096 steps of stem at most · `seed` · `unit` (core/scale.js)
//   leaf    false, or { every 5 px of stem, size [4, 6] px, shape 'heart', spread 62 degrees off the stem, droop 0..1
//           (0.25), pair false, bare 0..1: the share of the growth, from the root, whose stems carry none (0), or
//           [from, to]: it rises as the plant grows, and leaves it overtakes fold and go; 'trunk': up to the envelope,
//           taper 8 px before a stem's end leaves get smaller (0: never), lag 5, open 14: px of growth
//           until it buds and until it is open }
//           shape: a name in LEAF_SHAPES (oval, heart, lobed, lance, round, blade) or a row like those: a needle, a coin
//   flower  null, or { share of the stem ends that carry one (0.5), every px along the stems (0 = ends only), size 5
//           px, petals 5, lag 24, open 18 }
// G: `n` stem px in order of birth: x, y (whole px), parent, r (half width, full grown), birth 0..1; `span`: birth 1 in
//   px of growth; `box`; `leaf` and `flower` (n, at = their stem px, birth ...); `missed`: the
//   share 0..1 of an envelope's points that it never reached.
//
// growPaint(pb, G, look): pb = a PixelBuf or a baked layer. Returns the px written.
//   ramp stem, leafRamp leaves, petals flowers: 0xRRGGBB, dark to light · mass: THE LEAVES LIT AS ONE MASS, light toward
//   the key, dark inside, in clumps. By itself where they are deep enough (a crown, a hedge, thick ivy; not a vine);
//   { light [-0.5, -1], clump ... }, true or false: by hand (paint/mass-light.js) ·
//   core colour of a flower's middle · dry a ramp the leaves turn to (none) and dried 0..1 how many have · shed { petals,
//   leaves } 0..1 how many flowers have dropped their petals (a green head stays), how many leaves have fallen · emis
//   0..255 of flower cores, petalEmis, leafEmis, stemEmis (0) · gi 0..255 the light that glow feeds the scene (0: young
//   parts swing, and the walls would boil; raise it for a plant that stands still. Over a solid what glows feeds it by its
//   emis, whatever gi says) · round 1: a wide stem is lit as a round bar, 0 flat (a road, water), -1 sunk (a crack; on a
//   wall add lift 0.01, or it drops a shadow) · marks 0.2: how much of a wide stem is ringed darker, as bark is (0 = plain)
//   · mat stem, leafMat, petalMat: light props (gfx/material.js; { transl: 0.4 } = the light behind a leaf shows) · upTo
//   0..1 (1) · z depth (default: the solid the root touches, else `lift` 0.03 nearer than the art under the root)
//
// WHAT IT NEVER CHANGES: light and shadow. A px over a solid takes that solid's depth and occluder, any other blocks
// nothing. Leaves lie a hair nearer than the stems and those than the wall: the key draws thin shadows between them.
// Limits: 32 767 stem px; `cling` looks 512 px round the root (an envelope: further). Defaults in px scale with the frame.

import { hash2, valueNoise, makeRng } from '../core/rng.js';
import { scaleOf } from '../core/scale.js';
import { takes } from '../core/options.js';
import { zToByte, Z } from '../gfx/depth.js';
import { materialId } from '../gfx/material.js';
import { greyRamp } from '../gfx/palette.js';
import { EGI_STEPS } from '../gfx/batch.js';
import { quantNormal, SHAPE_N } from './surface.js';
import { massLight, massDepth, BODY } from './mass-light.js';

const TAU = Math.PI * 2, D16 = TAU / 16;
/** widths change, and ripe parts are written into a layer, at whole multiples of this many px of growth */
export const BEAT = 2;
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => (v < lo ? lo : v > hi ? hi : v);
/** a table of rows nobody can change by mistake @template {Record<string, any>} T @param {T} o @returns {T} */
const frozen = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') frozen(v); return Object.freeze(o); };

/**
 * @typedef {{ x: number[], y: number[], p: number[], s: number[], b: number[] }} Skeleton  nodes, parents first: place,
 *   parent (-1 = a root), birth of the px that leaves the parent and of the node itself, in px of growth
 * @typedef {{ box: number[], inside: (x: number, y: number) => boolean, hard: boolean }} Envelope
 * @typedef {{ n: number, at: Int16Array, birth: Float32Array, ripe: Float32Array, end: Float32Array | null, keep: number, dir: Uint8Array, side: Int8Array, size: Uint8Array }} Organs
 *   at: stem px · birth, ripe: 0..1 · end: when it is gone again (null: they all stay); the first `keep` stay · dir: 16ths of a turn, 0 = right, 4 = down · side: -1, 0 (an end), 1 · size px
 * @typedef {{ n: number, x: Int16Array, y: Int16Array, parent: Int16Array, birth: Float32Array, r: Float32Array, span: number,
 *   box: number[], seed: number, branch: Int16Array, flex: Float32Array, facet: Uint8Array, wo: Int32Array, wt: Float32Array,
 *   leaf: Organs & { shape: string | LeafRow, open: number }, flower: Organs & { petals: number, open: number }, period: number, lap: number,
 *   limp: number, settle: number, held: boolean, missed: number, root: number[] }} Plant
 *   branch: 0 = the main stem · flex: 0..1, how far up a thin stem the px is · facet: the stem's direction, 16ths of a turn ·
 *   wt[wo[i] .. wo[i + 1]]: when px i is 1, 2, 3 ... px wide, in px of growth · period px, lap: the growth that covers it ·
 *   limp: px of growth over which a young stem stiffens (it may sway until then) · settle: how long a leaf goes on moving after it is open ·
 *   held: it lies on a wall (a climber, a mask, a runner) and does not sway as a whole
 */

/** @typedef {{ hw: (s: number) => number, ratio?: number, min?: number, fold?: number, rib?: number, lobes?: boolean }} LeafRow   see `leaf.shape` */

/** @param {any} e @returns {Envelope} */
function envelopeOf(e) {
  if (e.ellipse) {
    const [cx, cy, rx, ry] = e.ellipse;
    return { box: [Math.floor(cx - rx), Math.floor(cy - ry), Math.ceil(rx * 2) + 1, Math.ceil(ry * 2) + 1], hard: false,
      inside: (x, y) => ((x - cx) / rx) * ((x - cx) / rx) + ((y - cy) / ry) * ((y - cy) / ry) <= 1 };
  }
  const B = e.rect ?? e.box;
  if (!B || B.length < 4) throw new Error('growPlant: envelope is { ellipse: [cx, cy, rx, ry] }, { rect: [x, y, w, h] } or { mask, box: [x, y, w, h] }');
  const inBox = (/** @type {number} */ x, /** @type {number} */ y) => x >= B[0] && y >= B[1] && x < B[0] + B[2] && y < B[1] + B[3];
  const m = e.mask;
  if (!m) return { box: B, hard: false, inside: inBox };
  const at = typeof m === 'function' ? m : (/** @type {number} */ x, /** @type {number} */ y) => m[(y - B[1]) * B[2] + x - B[0]] !== 0;
  return { box: B, hard: true, inside: (x, y) => inBox(x, y) && !!at(Math.floor(x), Math.floor(y)) };
}

const node = (/** @type {Skeleton} */ S, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ p, /** @type {number} */ b, s = p < 0 ? b : S.b[p]) => {
  S.x.push(x); S.y.push(y); S.p.push(p); S.b.push(b); S.s.push(s);
  return S.x.length - 1;
};

/** The px of a line that leaves px (x0, y0) for px (x1, y1), in order; stops, and says so, when `to` answers false. */
function walk(/** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1, /** @type {(x: number, y: number, u: number) => any} */ to) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), ux = Math.sign(x1 - x0), uy = Math.sign(y1 - y0), m = Math.max(dx, dy);
  for (let k = 1, e = dx - dy, x = x0, y = y0; k <= m; k++) {
    const e2 = 2 * e;
    if (e2 > -dy) { e -= dy; x += ux; }
    if (e2 < dx) { e += dx; y += uy; }
    if (to(x, y, k / m) === false) return false;
  }
  return true;
}

// ---- a vine on a wall ----------------------------------------------------------------------------------------------

/**
 * Stems through the band of air px within `reach` of a solid: each is the cheapest way (Dijkstra) from its start to
 * the px that gets furthest along `dir`, where a step costs more against `dir`, away from the stem's own lane (a slow
 * noise of its distance to the wall) and on px an earlier stem has taken. So it cannot leave the wall or cut a corner.
 */
function climb(/** @type {Skeleton} */ S, /** @type {any} */ o, /** @type {number[]} */ root, /** @type {number[]} */ dir, /** @type {number} */ seed, /** @type {any} */ K) {
  const solid = typeof o.cling === 'function' ? o.cling : (/** @type {number} */ x, /** @type {number} */ y) => o.cling.solidAt(x, y);
  const reach = Math.max(1, o.reach ?? K.px(5)), length = Math.max(8, o.length ?? K.px(240)), spray = Math.max(0, o.spray ?? K.px(8));
  const E = o.envelope ? envelopeOf(o.envelope) : null, R = Math.min(512, Math.ceil(length));
  const bx = E ? Math.floor(E.box[0]) : root[0] - R, by = E ? Math.floor(E.box[1]) : root[1] - R;
  const bw = E ? Math.ceil(E.box[2]) : 2 * R + 1, bh = E ? Math.ceil(E.box[3]) : 2 * R + 1, cells = bw * bh;
  const sol = new Int8Array(cells).fill(-1), D = new Float32Array(cells).fill(-1);
  const isSolid = (/** @type {number} */ x, /** @type {number} */ y) => {
    if (x < 0 || y < 0 || x >= bw || y >= bh) return !!solid(bx + x, by + y);
    const i = y * bw + x;
    if (sol[i] < 0) sol[i] = solid(bx + x, by + y) ? 1 : 0;
    return sol[i] === 1;
  };
  /** @type {number[][]} */ const near = [];
  for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) { const d = Math.sqrt(i * i + j * j); if (d > 0 && d <= reach) near.push([i, j, d]); }
  near.sort((a, b) => a[2] - b[2]);
  /** distance to the wall: 0 in it, 99 when it is out of reach */
  const wallAt = (/** @type {number} */ x, /** @type {number} */ y) => {
    if (x < 0 || y < 0 || x >= bw || y >= bh) return 99;
    const i = y * bw + x;
    if (D[i] >= 0) return D[i];
    let d = 99;
    if (isSolid(x, y)) d = 0;
    else if (!E || E.inside(bx + x, by + y)) for (const q of near) if (isSolid(x + q[0], y + q[1])) { d = q[2]; break; }
    return (D[i] = d);
  };
  const free = (/** @type {number} */ x, /** @type {number} */ y) => { const d = wallAt(x, y); return d > 0 && d < 99; };
  // the root: the nearest px of the band
  let at = -1, best = 1e9;
  for (let j = -24; j <= 24; j++) for (let i = -24; i <= 24; i++) {
    const x = root[0] - bx + i, y = root[1] - by + j, d = i * i + j * j;
    if (d < best && free(x, y)) { best = d; at = y * bw + x; }
  }
  if (at < 0) throw new Error(`growPlant: nothing to cling to within 24 px of the root (${root[0]}, ${root[1]}): put it in the air beside a solid`);
  const cost = new Float32Array(cells), far = new Float32Array(cells), prev = new Int32Array(cells), used = new Uint8Array(cells);
  let hk = new Float64Array(1024), hv = new Int32Array(1024), hn = 0;             // a binary heap: key, cell
  const push = (/** @type {number} */ k, /** @type {number} */ v) => {
    if (hn === hv.length) { const a = new Float64Array(hn * 2), b = new Int32Array(hn * 2); a.set(hk); b.set(hv); hk = a; hv = b; }
    let i = hn++;
    while (i > 0) { const q = (i - 1) >> 1; if (hk[q] <= k) break; hk[i] = hk[q]; hv[i] = hv[q]; i = q; }
    hk[i] = k; hv[i] = v;
  };
  const pop = () => {
    const v = hv[0], k = hk[--hn], w = hv[hn];
    let i = 0;
    for (;;) { let c = i * 2 + 1; if (c >= hn) break; if (c + 1 < hn && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; }
    hk[i] = k; hv[i] = w;
    return v;
  };
  const strands = clamp(Math.round(o.strands ?? 3), 1, 8), lane = Math.min(reach, 4) - 1, f = 1 / (18 * K.k), pull = 1 + 2 * (o.pull ?? 0.25);
  /** @type {number[][]} */ const chains = [];
  for (let j = 0; j < strands; j++) {
    // the first stem starts at the root, the others leave it further up and a little later
    const from = j === 0 ? null : chains[0], k0 = from ? Math.floor(from.length * (j === 1 ? 0.04 : 0.45 * hash2(j, 1, seed))) : 0;
    const start = from ? from[k0] : -1, cell = from ? Math.floor(S.y[start] - by) * bw + Math.floor(S.x[start] - bx) : at;
    const most = j === 0 ? length : (length - k0) * (0.55 + 0.45 * hash2(j, 2, seed));
    cost.fill(Infinity); hn = 0;
    cost[cell] = 0; far[cell] = 0; prev[cell] = -1; push(0, cell);
    let goal = cell, top = -1e9;
    while (hn) {
      const key = hk[0], c = pop();
      if (key > cost[c]) continue;
      const x = c % bw, y = (c - x) / bw, score = (bx + x - root[0]) * dir[0] + (by + y - root[1]) * dir[1] + 0.25 * far[c];
      if (score > top) { top = score; goal = c; }
      for (let q = 0; q < 9; q++) {
        const dx = (q % 3) - 1, dy = Math.floor(q / 3) - 1;
        if ((!dx && !dy) || !free(x + dx, y + dy) || (dx && dy && isSolid(x + dx, y) && isSolid(x, y + dy))) continue;
        const l = dx && dy ? Math.SQRT2 : 1, m = c + dy * bw + dx, g = far[c] + l;
        if (g > most) continue;
        const mine = 1 + valueNoise((bx + x + dx) * f, (by + y + dy) * f, seed + 77 + j * 131) * lane * (j === 0 ? 0.7 : 1);
        const w = Math.fround(cost[c] + l * (1 + pull * 0.5 * (1 - (dx * dir[0] + dy * dir[1]) / l) + 0.4 * Math.abs(D[m] - mine) + (used[m] ? 0.9 : 0)));
        if (w < cost[m]) { cost[m] = w; far[m] = g; prev[m] = c; push(w, m); }
      }
    }
    /** @type {number[]} */ const way = [];
    for (let c = goal; c >= 0; c = prev[c]) way.push(c);
    way.reverse();
    /** @type {number[]} */ const chain = [];
    let p = start, b = from ? S.b[start] + (6 + 30 * hash2(j, 3, seed)) * K.k : 1;
    for (let q = from ? 1 : 0; q < way.length; q++) {
      const x = way[q] % bw, y = (way[q] - x) / bw, d = q ? far[way[q]] - far[way[q - 1]] : 0;
      p = node(S, bx + x + 0.5, by + y + 0.5, p, b + d, b); b += d;
      chain.push(p); used[way[q]] = 1;
    }
    if (j > 0 && chain.length < 6) continue;
    chains.push(chain);
  }
  // sprays: short stems that leave the wall and hang
  if (spray > 0) for (let j = 0; j < chains.length; j++) {
    const chain = chains[j];
    for (let q = Math.round((4 + 12 * hash2(j, 5, seed)) * K.k), k = 0; q < chain.length; q += Math.round((9 + 14 * hash2(j, k, seed + 6)) * K.k), k++) {
      const s = chain[q], x0 = Math.floor(S.x[s]), y0 = Math.floor(S.y[s]);
      let nx = 0, ny = 0;
      for (const w of near) if (isSolid(x0 - bx + w[0], y0 - by + w[1])) { nx -= w[0] / (w[2] * w[2]); ny -= w[1] / (w[2] * w[2]); }
      const l = Math.sqrt(nx * nx + ny * ny) || 1, up = 0.3 + 0.9 * hash2(j, k, seed + 7);
      let a = Math.atan2(ny / l + dir[1] * up, nx / l + dir[0] * up), x = S.x[s], y = S.y[s], p = s, b = S.b[s] + (8 + 22 * hash2(j, k, seed + 8)) * K.k;
      const len = spray * (0.6 + 0.8 * hash2(j, k, seed + 9)), bend = (0.09 + 0.1 * hash2(j, k, seed + 10)) / K.k;
      for (let i = 0; i < len; i++) {
        a += Math.sin(Math.PI / 2 - a) * bend;                                     // its tip turns to the ground
        x += Math.cos(a); y += Math.sin(a);
        const ix = Math.floor(x), iy = Math.floor(y);
        if (solid(ix, iy) || (E && !E.inside(ix, iy))) break;
        p = node(S, x, y, p, b + 1, b); b++;
      }
    }
  }
}

/** how thick a plant may grow at a place, 0..1 @param {any} o @param {number} x @param {number} y */
const thickAt = (o, x, y) => (o.density ? clamp(o.density(x, y), 0, 1) : 1);

// ---- stems that reach for points in an envelope (space colonisation) -----------------------------------------------

/**
 * Every free point pulls the stem node nearest to it; a pulled node grows one step a beat toward the mean of its
 * pulls; a point is gone when a node comes within `kill`. All tips move at one speed, so a node's beat is its birth.
 * `pre`: nodes of S that are there already (a runner). A point pulls only once the runner has passed it, so that side
 * stems leave the runner sideways instead of racing it.
 * Returns the share of the points that were never reached; when that is much, also how far a point would have to pull
 * for the stems to get to (nearly) all of them.
 * @returns {{ missed: number, need: number, infl: number, cell: number, full: boolean }}
 */
function colonise(/** @type {Skeleton} */ S, /** @type {any} */ o, /** @type {Envelope} */ E, /** @type {number[]} */ dir, /** @type {number} */ seed, /** @type {any} */ K, /** @type {number} */ pre, /** @type {number} */ period, /** @type {number} */ maxN) {
  const step = Math.max(1, o.step ?? 2), infl = Math.max(step * 2, o.influence ?? K.px(18)), kill = Math.max(step, o.kill ?? K.px(4));
  const pull = o.pull ?? 0.25, wander = o.wander ?? 0.25, ragged = clamp(o.ragged ?? 0.35, 0, 1), rng = makeRng(seed ^ 0x9e37), B = E.box;
  const want = Math.min(4000, Math.max(8, o.attractors ?? (B[2] * B[3]) / (kill * kill * 1.5))), cell = Math.sqrt((B[2] * B[3]) / want);
  /** @type {number[]} */ const ax = [];
  /** @type {number[]} */ const ay = [];
  /** @type {number[]} */ const rk = [];                                           // each point's own `kill`, squared: thin growth leaves room round its stems
  const reachR = Math.sqrt(B[2] * B[2] + B[3] * B[3]);
  for (let y = B[1]; y < B[1] + B[3]; y += cell) for (let x = B[0]; x < B[0] + B[2]; x += cell) {
    const px = x + rng() * cell, py = y + rng() * cell;
    if (!E.inside(px, py)) continue;
    const d = Math.sqrt((px - S.x[0]) * (px - S.x[0]) + (py - S.y[0]) * (py - S.y[0])) / reachR;
    if (valueNoise(px / (16 * K.k), py / (16 * K.k), seed + 3) < ragged * (0.35 + 0.8 * (period ? 0.5 : d))) continue;
    const thick = thickAt(o, px, py);
    if (!(thick > 0)) continue;
    ax.push(px); ay.push(py); rk.push(Math.min((kill * kill) / thick, Math.max(kill * kill, infl * infl * 0.5)));
  }
  const total = ax.length;
  if (!total) return { missed: 0, need: 0, infl, cell, full: false };
  const near = new Int32Array(ax.length).fill(-1), nd = new Float32Array(ax.length).fill(1e9), delay = 9 * K.k;
  const wake = Float32Array.from(ax, (x) => (period ? S.b[(((Math.floor(x) - Math.floor(S.x[0])) % period) + period) % period] + delay : 0));
  const wrap = (/** @type {number} */ d) => (period ? d - Math.round(d / period) * period : d);
  // may a stem run from node a to (x, y)? (a mask: every px of the way must be in it)
  const fl = Math.floor, clear = (/** @type {number} */ a, /** @type {number} */ x, /** @type {number} */ y) => !E.hard || walk(fl(S.x[a]), fl(S.y[a]), fl(x), fl(y), (i, j) => E.inside(i, j));
  let alive = total, lost = 0;
  const drop = (/** @type {number} */ a) => { alive--; ax[a] = ax[alive]; ay[a] = ay[alive]; rk[a] = rk[alive]; near[a] = near[alive]; nd[a] = nd[alive]; wake[a] = wake[alive]; };
  const join = (/** @type {number} */ k) => {
    for (let a = alive - 1; a >= 0; a--) {
      const dx = wrap(ax[a] - S.x[k]), dy = ay[a] - S.y[k], d = dx * dx + dy * dy;
      if (d < rk[a]) drop(a); else if (d < nd[a]) { nd[a] = d; near[a] = k; }
    }
  };
  let time = S.b[0], ready = 0;
  if (!pre) {
    // a trunk as far as the first point that can pull
    join(0);
    for (let k = 0; S.x.length < maxN;) {
      let a = 0;
      for (let i = 1; i < alive; i++) if (nd[i] < nd[a]) a = i;
      if (!alive || nd[a] <= infl * infl) break;
      const d = Math.sqrt(nd[a]), turn = (valueNoise(k * 0.09, 0.5, seed + 5) - 0.5) * 2 * wander;
      const h = Math.atan2((ay[a] - S.y[k]) / d + dir[1] * 1.2, (ax[a] - S.x[k]) / d + dir[0] * 1.2) + turn;
      k = node(S, S.x[k] + Math.cos(h) * step, S.y[k] + Math.sin(h) * step, k, S.b[k] + step);
      join(k); time = S.b[k];
    }
    ready = S.x.length; pre = ready;
  }
  const sx = new Float32Array(maxN + 1), sy = new Float32Array(maxN + 1), kids = new Uint8Array(maxN + 1);
  /** @type {number[]} */ const hit = [];
  for (let idle = 0; alive > 0 && idle < 2;) {
    while (ready < pre && S.b[ready] + delay <= time) join(ready++);
    hit.length = 0;
    for (let a = 0; a < alive; a++) {
      const k = near[a];
      if (k < 0 || wake[a] > time || nd[a] > infl * infl) continue;
      const l = Math.sqrt(nd[a]) || 1;
      if (sx[k] === 0 && sy[k] === 0) hit.push(k);
      sx[k] += wrap(ax[a] - S.x[k]) / l; sy[k] += (ay[a] - S.y[k]) / l + 1e-7;
    }
    const had = S.x.length;
    for (const k of hit) {
      const l = Math.sqrt(sx[k] * sx[k] + sy[k] * sy[k]) || 1;
      const h = Math.atan2(sy[k] / l + dir[1] * pull, sx[k] / l + dir[0] * pull) + (valueNoise(S.x[k] * 0.07, S.y[k] * 0.07, seed + 9) - 0.5) * 2 * wander;
      sx[k] = 0; sy[k] = 0;
      let grown = false;
      for (let q = 0; q < (E.hard ? 7 : 1) && !grown && kids[k] < 4 && S.x.length < maxN; q++) {
        const g = h + (q & 1 ? 1 : -1) * Math.ceil(q / 2) * 0.55, x = S.x[k] + Math.cos(g) * step, y = S.y[k] + Math.sin(g) * step;
        if (!clear(k, x, y)) continue;
        let twin = false;
        for (let c = had - 1; c > k && (!period || c >= pre) && !twin; c--) twin = S.p[c] === k && Math.abs(S.x[c] - x) + Math.abs(S.y[c] - y) < step * 0.5;
        if (twin) break;
        node(S, x, y, k, time + step, time); kids[k]++; grown = true;
      }
      if (!grown) for (let a = alive - 1; a >= 0; a--) if (near[a] === k && wake[a] <= time && nd[a] <= infl * infl) { if (nd[a] > 4 * kill * kill) lost++; drop(a); }   // points it cannot reach (one beside a stem is not missed)
    }
    for (let k = had; k < S.x.length; k++) join(k);
    time += step;
    idle = S.x.length > had || ready < pre ? 0 : idle + 1;
    if (S.x.length >= maxN) break;
  }
  const missed = (alive + lost) / total;
  let need = 0;
  if (missed > MISSED) for (; alive > total * 0.05;) {                            // from point to point, always the nearest: the widest gap on the way
    let a = 0;
    for (let i = 1; i < alive; i++) if (nd[i] < nd[a]) a = i;
    const x = ax[a], y = ay[a];
    need = Math.max(need, Math.sqrt(nd[a]));
    drop(a);
    for (let i = 0; i < alive; i++) { const dx = wrap(ax[i] - x), dy = ay[i] - y; nd[i] = Math.min(nd[i], dx * dx + dy * dy); }
  }
  // stems without a fork are drawn straighter
  const deg = new Uint8Array(S.x.length), only = new Int32Array(S.x.length);
  for (let i = 0; i < S.x.length; i++) if (S.p[i] >= 0) { deg[S.p[i]]++; only[S.p[i]] = i; }
  for (let pass = 0; pass < 2; pass++) for (let i = Math.max(1, period ? pre : 1); i < S.x.length; i++) {
    if (deg[i] !== 1 || S.p[i] < 0) continue;
    const x = (S.x[S.p[i]] + 2 * S.x[i] + S.x[only[i]]) / 4, y = (S.y[S.p[i]] + 2 * S.y[i] + S.y[only[i]]) / 4;
    if (clear(S.p[i], x, y) && (!E.hard || (E.inside(fl(x), fl(y)) && walk(fl(x), fl(y), fl(S.x[only[i]]), fl(S.y[only[i]]), (a, b) => E.inside(a, b))))) { S.x[i] = x; S.y[i] = y; }
  }
  return { missed, need: need + kill, infl, cell, full: S.x.length >= maxN };
}
/** the share of its points a plant may miss without a word, and the settings that had their word */
const MISSED = 0.25, SAID = new Set();
/**
 * colonise(), and one line in the console when much of the envelope stayed out of reach: a stem that ends too early looks
 * like slow growth. What the line advises has been tried first. @type {(...a: Parameters<typeof colonise>) => number} the share missed
 */
function colonised(S, o, E, dir, seed, K, pre, period, maxN) {
  const at = { x: S.x.slice(), y: S.y.slice(), p: S.p.slice(), s: S.s.slice(), b: S.b.slice() }, R = colonise(S, o, E, dir, seed, K, pre, period, maxN);
  const key = [R.infl, R.cell, E.box[2], E.box[3], o.ragged, o.kill, maxN].join();
  if (R.missed <= MISSED || SAID.has(key) || typeof console === 'undefined') return R.missed;
  SAID.add(key);
  let why = `They ran out of steps: raise \`maxNodes\` (${maxN}).`;
  if (!R.full && E.hard && !S.x.some((x, i) => E.inside(Math.floor(x), Math.floor(S.y[i])))) why = 'The root lies outside the mask, and no stem may cross what is outside it: start it inside.';
  else if (!R.full) {
    const helps = (/** @type {any} */ more) => colonise({ x: at.x.slice(), y: at.y.slice(), p: at.p.slice(), s: at.s.slice(), b: at.b.slice() }, { ...o, ...more }, E, dir, seed, K, pre, period, maxN).missed <= MISSED;
    let influence = Math.ceil(Math.max(R.need, R.infl + 1)), far = helps({ influence });
    for (let n = 0; n < 3 && !far; n++) { influence = Math.ceil(influence * 1.5); far = helps({ influence }); }
    const area = E.box[2] * E.box[3], attractors = Math.min(4000, Math.ceil((area * 9) / (R.infl * R.infl)));
    const more = attractors * R.cell * R.cell > area * 1.1 && helps({ attractors }) ? [`\`attractors: ${attractors}\``] : [];
    if (far) more.unshift(`\`influence: ${influence}\``);
    why = more.length ? `The gaps between those are wider than \`influence\` (${R.infl} px): ${more.join(' or ')} gets there.`
      : `They find no way there, not even with \`influence: ${influence}\`: is the mask in pieces, or thinner than a \`step\`?`;
  }
  console.warn(`[pixelcore] growPlant (root ${Math.floor(at.x[0])}, ${Math.floor(at.y[0])}): its stems never reached ${Math.round(R.missed * 100)} % of the points of its envelope. ${why}`);
  return R.missed;
}

// ---- L-systems -----------------------------------------------------------------------------------------------------

/** Plants as rows of growPlant options, for `preset`: use one by its name, or copy it and change it. @type {Readonly<Record<string, any>>} */
export const GROW_PRESETS = frozen({
  fern: { kind: 'lsys', axiom: '[A][+A][-A][++A][--A][+++B][---B]', rules: { A: ['FFFFFFFFFFFFFFF', 'FFFFFFFFFFFFFFFFFF', 'FFFFFFFFFFFFF'], B: ['FFFFFFFFFFF', 'FFFFFFFFF'] }, angle: 19, iterations: 1, len: 2.2,
    pull: -0.055, maxWidth: 1, leaf: { every: 2, size: [3, 5], shape: 'blade', spread: 58, droop: 0, pair: true, taper: 18, lag: 2, open: 8 } },
  sprig: { kind: 'lsys', axiom: 'X', rules: { X: ['F[+X][-X]FX', 'F[+X]F[-X]X'], F: 'FF' }, angle: 27, iterations: 4, len: 2.2, leaf: { size: [3, 4], every: 4 } },
  weed: { kind: 'lsys', axiom: 'F', rules: { F: ['F[+F]F[-F]F', 'F[+F]F', 'F[-F]F'] }, angle: 25, iterations: 3, len: 3, leaf: { shape: 'lance', size: [3, 5], every: 5 } },
});
/**
 * An ellipse or a rect as wide and as high as a crown or a bush is meant as a BODY, unless the caller says how far apart
 * the leaves are: a pair of them every 2 px, stems so close that these meet, a trunk in proportion that sheds its own
 * leaves. Past 200 px across the leaves get larger, not ever more. What the caller gives wins. @param {any} o @param {any} K
 */
function asBody(o, K) {
  const lf = o.leaf, [, , w, h] = envelopeOf(o.envelope).box;
  if (o.envelope.mask || lf === false || lf === null || lf?.every !== undefined || lf?.pair !== undefined || Math.min(w, h) < K.px(40)) return o;
  const across = Math.sqrt(w * h), f = Math.max(1, across / K.px(200)), kill = o.kill ?? K.px(4) * f;
  return { ragged: 0.1, wander: 0.5, influence: K.px(18) * f, attractors: (w * h) / (kill * kill * 0.75), maxNodes: 12000, maxWidth: Math.max(K.px(5), across / 22), ...o, kill,
    leaf: { every: K.px(2) * f, pair: true, size: [K.px(5, 2) * f, K.px(7, 2) * f], bare: 'trunk', ...lf } };
}
/** px of growth, up to the next beat */
const beat = (/** @type {number} */ t) => Math.ceil(t / BEAT) * BEAT;
/** the options with those of their preset under them @param {any} o @param {number} k the frame unit */
function withPreset(o, k) {
  const p = o.preset ?? (o.kind === 'lsys' && !o.rules ? 'sprig' : null);
  if (p === null) return o;
  const row = typeof p === 'string' ? GROW_PRESETS[p] : p;
  if (!row || typeof row !== 'object') throw new Error(`growPlant: no preset '${p}' (${Object.keys(GROW_PRESETS).join(', ')}, or a row of growPlant options)`);
  const over = (/** @type {any} */ a, /** @type {any} */ b) => (b === undefined ? a : a && b && typeof a === 'object' ? { ...a, ...b } : b);
  return { ...row, ...(row.len === undefined ? null : { len: row.len * k }), ...o, leaf: over(row.leaf, o.leaf), flower: over(row.flower, o.flower) };
}
function lsystem(/** @type {Skeleton} */ S, /** @type {any} */ p, /** @type {number[]} */ dir, /** @type {number} */ seed, /** @type {any} */ K, /** @type {number} */ maxN) {
  const rng = makeRng(seed ^ 0x15a5), turn = ((p.angle ?? 25) * Math.PI) / 180, jitter = p.jitter ?? 0.15, len = p.len ?? 2 * K.k, pull = p.pull ?? 0.05, rules = p.rules ?? {}, times = p.iterations ?? 4;
  let s = String(p.axiom ?? 'F');
  for (let k = 0; k < times && s.length < 200000; k++) {
    let t = '';
    for (const c of s) { const r = rules[c]; t += r === undefined ? c : typeof r === 'string' ? r : r[Math.floor(rng() * r.length)]; }
    s = t;
  }
  let at = 0, a = Math.atan2(dir[1], dir[0]);
  const back = a;
  /** @type {number[]} */ const stack = [];
  for (const c of s) {
    if (c === 'F') {
      if (S.x.length >= maxN) break;
      a += Math.sin(back - a) * pull;
      const l = len * (1 + jitter * (rng() * 2 - 1));
      at = node(S, S.x[at] + Math.cos(a) * l, S.y[at] + Math.sin(a) * l, at, S.b[at] + l);
    } else if (c === '+' || c === '-') a += (c === '+' ? turn : -turn) * (1 + jitter * (rng() * 2 - 1));
    else if (c === '[') stack.push(at, a);
    else if (c === ']') { a = stack.pop() ?? back; at = stack.pop() ?? 0; }
  }
}

// ---- stems that are given ------------------------------------------------------------------------------------------

/** where a line may join an earlier one: on a px of it, beside one, at the corner of one */
const JOIN = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
/** Lines of points, one node per px (`stems`, see the head of this file). @param {Skeleton} S @param {any} o @param {number[]} root */
function trace(S, o, root) {
  const had = new Map(), key = (/** @type {number} */ x, /** @type {number} */ y) => (y + 32768) * 65536 + x + 32768, fl = Math.floor;
  let end = 0;
  for (let k = 0; k < o.stems.length; k++) {
    const way = k ? o.stems[k] : [root, ...o.stems[0]];
    let x = fl(way[0][0]), y = fl(way[0][1]), p = -1;
    for (const q of JOIN) if (p < 0) p = had.get(key(x + q[0], y + q[1])) ?? -1;
    let b = p < 0 ? 1 : S.b[p];
    if (o.inTurn) b = Math.max(b, p < 0 ? end + 1 : end);
    const put = (/** @type {number} */ i, /** @type {number} */ j) => { p = node(S, i + 0.5, j + 0.5, p, b); if (!had.has(key(i, j))) had.set(key(i, j), p); x = i; y = j; };
    if (p < 0) put(x, y); else { x = fl(S.x[p]); y = fl(S.y[p]); }
    for (const q of way) walk(x, y, fl(q[0]), fl(q[1]), (i, j) => { b += i !== x && j !== y ? Math.SQRT2 : 1; put(i, j); });
    end = Math.max(end, b);
    if (S.x.length > 32767) throw new Error(`growPlant: more than 32767 px of stems (${S.x.length} after line ${k + 1} of ${o.stems.length})`);
  }
}

// ---- from nodes to px ----------------------------------------------------------------------------------------------

const OPTIONS = takes('growPlant', 'unit preset kind rules leaf flower stems period root seed dir cling envelope kill maxNodes inTurn reach length spray strands pull wander '
  + 'along step influence ragged attractors density angle jitter len iterations axiom maxWidth girth');

/**
 * Grow a plant (see the head of this file for every option).
 * @param {any} o @returns {Plant}
 */
export function growPlant(o) {
  OPTIONS(o);
  const K = scaleOf(o.unit);
  o = withPreset(o, K.k);
  if (o.stems) {
    if (!o.stems.length || !Array.from(o.stems).every((l) => l && l.length && l[0].length >= 2)) throw new Error('growPlant: stems is a list of lines, each a list of points: [[[x, y], [x, y], ...], ...]');
    if (o.period) throw new Error('growPlant: `stems` and `period` do not go together: the line of a plant that repeats is `along`');
  }
  const start = o.root ?? o.stems?.[0][0], seed = (o.seed ?? 0) | 0, root = [Math.floor(start[0]), Math.floor(start[1])];
  const dl = o.dir ? Math.hypot(o.dir[0], o.dir[1]) || 1 : 1, dir = o.dir ? [o.dir[0] / dl, o.dir[1] / dl] : [0, -1];
  const kind = o.stems ? 'given' : o.cling ? 'climb' : o.kind ?? 'colonise', period = Math.max(0, Math.round(o.period ?? 0));
  if (kind === 'colonise' && !period) o = asBody({ ...o, envelope: o.envelope ?? { ellipse: [root[0], root[1] - K.px(70), K.px(42), K.px(40)] } }, K);
  const maxN = clamp(o.maxNodes ?? 4096, 16, 32767), into = kind === 'colonise' && o.envelope ? envelopeOf(o.envelope) : null;
  /** @type {Skeleton} */ const S = { x: [], y: [], p: [], s: [], b: [] };
  let lap = 0, missed = 0;
  if (kind === 'given') trace(S, o, root);
  else if (kind === 'climb') climb(S, o, root, dir, seed, K);
  else if (period) {
    // the runner: whole px along x, back at its own height after `period` px
    const amp = (o.wander ?? 0.25) * 12 * K.k, p1 = hash2(1, 1, seed) * TAU, p2 = hash2(2, 1, seed) * TAU;
    const wave = (/** @type {number} */ x) => amp * (0.7 * (Math.sin((x / period) * TAU * 2 + p1) - Math.sin(p1)) + 0.3 * (Math.sin((x / period) * TAU * 5 + p2) - Math.sin(p2)));
    for (let i = 0, p = -1; i <= period; i++) {
      const y = o.along ? Math.floor(o.along(root[0] + i)) + 0.5 : Math.floor(root[1] + wave(i)) + 0.5;
      p = node(S, root[0] + i + 0.5, y, p, p < 0 ? 1 : S.b[p] + Math.max(1, Math.abs(y - S.y[p])));
    }
    if (Math.abs(S.y[0] - S.y[period]) > 0.01) throw new Error(`growPlant: along(x) is ${S.y[0] - 0.5} at the root and ${S.y[period] - 0.5} one period on: it must repeat after ${period} px`);
    lap = S.b[period] - S.b[0];
    // side stems: in the envelope given, else in a band that follows the runner
    let y0 = 1e9, y1 = -1e9;
    for (let i = 0; i <= period; i++) { y0 = Math.min(y0, S.y[i]); y1 = Math.max(y1, S.y[i]); }
    const up = K.px(13), down = K.px(9), line = (/** @type {number} */ x) => S.y[(((Math.floor(x) - root[0]) % period) + period) % period];
    const E = o.envelope ? envelopeOf(o.envelope) : { box: [root[0], y0 - up, period, y1 - y0 + up + down], hard: false, inside: (/** @type {number} */ x, /** @type {number} */ y) => y > line(x) - up && y < line(x) + down };
    missed = colonised(S, o, E, dir, seed, K, period + 1, period, Math.max(maxN, period + 2));
  } else {
    node(S, root[0] + 0.5, root[1] + 0.5, -1, 1);
    if (kind === 'lsys') lsystem(S, o, dir, seed, K, maxN);
    else if (kind === 'colonise') missed = colonised(S, o, /** @type {Envelope} */ (into), dir, seed, K, 0, 0, maxN);
    else throw new Error(`growPlant: kind '${kind}' ('colonise', 'lsys', or pass cling or stems)`);
  }

  // nodes -> a tree of px, each touching its parent
  /** @type {number[]} */ const X = [];
  /** @type {number[]} */ const Y = [];
  /** @type {number[]} */ const P = [];
  /** @type {number[]} */ const T = [];
  const pxOf = new Int32Array(S.x.length), kid = new Map();
  let runner = 0;                                                                 // px of the runner: the first ones
  for (let i = 0; i < S.x.length; i++) {
    if (period && i === period + 1) runner = X.length;
    const x1 = Math.floor(S.x[i]), y1 = Math.floor(S.y[i]);
    if (S.p[i] < 0) { X.push(x1); Y.push(y1); P.push(-1); T.push(S.b[i]); pxOf[i] = X.length - 1; continue; }
    let q = pxOf[S.p[i]];
    walk(X[q], Y[q], x1, y1, (x, y, u) => {
      const t = S.s[i] + (S.b[i] - S.s[i]) * u, key = q * 9 + (x - X[q] + 1) * 3 + y - Y[q] + 1, had = kid.get(key);   // two stems that start alike share px
      if (had !== undefined) { T[had] = Math.min(T[had], t); q = had; return; }
      kid.set(key, X.length); X.push(x); Y.push(y); P.push(q); T.push(t); q = X.length - 1;
    });
    pxOf[i] = q;
  }
  const total = X.length, count = new Int32Array(total), only = new Int32Array(total), dead = new Uint8Array(total);
  for (let i = 0; i < total; i++) if (P[i] >= 0) { count[P[i]]++; only[P[i]] = i; }
  if (period) { const q = pxOf[period]; if (!count[q]) dead[q] = 1; }                    // px `period` is px 0 of the next lap
  // an elbow, a px whose neighbours on the line touch at a corner, goes: a 1 px stem stays 1 px wide
  for (let i = 0; i < total; i++) {
    /** @type {number} */ const a = P[i], c = only[i];
    if (a < 0 || dead[i] || count[i] !== 1 || dead[c] || Math.abs(X[a] - X[c]) !== 1 || Math.abs(Y[a] - Y[c]) !== 1) continue;
    dead[i] = 1; P[c] = a;
    if (only[a] === i) only[a] = c;
  }
  for (let i = 0; i < total; i++) if (P[i] >= 0) T[i] = Math.max(T[i], T[P[i]] + 0.01);
  const order = [];
  for (let i = 0; i < total; i++) if (!dead[i]) order.push(i);
  order.sort((a, b) => T[a] - T[b] || a - b);
  const n = Math.min(order.length, 32767), to = new Int32Array(total).fill(-1);
  for (let k = 0; k < n; k++) to[order[k]] = k;
  const x = new Int16Array(n), y = new Int16Array(n), parent = new Int16Array(n), t0 = new Float32Array(n);
  for (let k = 0; k < n; k++) { const i = order[k]; x[k] = X[i]; y[k] = Y[i]; parent[k] = P[i] < 0 ? -1 : to[P[i]]; t0[k] = T[i]; }

  // stems: the child with the longest way ahead carries its parent's stem on, the others start one (a runner is one stem, without an end)
  const ahead = new Int32Array(n), heir = new Int32Array(n).fill(-1), branch = new Int16Array(n), along = new Int32Array(n), above = new Int32Array(n), deep = new Int32Array(n);
  if (period && !runner) runner = X.length;
  for (let i = n - 1; i >= 0; i--) {
    const p = parent[i], run = order[i] < runner;
    if (run) ahead[i] = 9999;
    if (p >= 0 && (run || heir[p] < 0 || (ahead[i] + 1 >= ahead[p] && order[heir[p]] >= runner))) { ahead[p] = ahead[i] + 1; heir[p] = i; }
  }
  let stems = 0;
  for (let i = 0; i < n; i++) { const p = parent[i]; if (p >= 0 && heir[p] === i) { branch[i] = branch[p]; along[i] = along[p] + 1; } else branch[i] = Math.min(32767, stems++); deep[i] = p < 0 ? 0 : deep[p] + 1; }
  const facet = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let a = i, b = i;
    for (let k = 0; k < 3; k++) { if (parent[a] >= 0) a = parent[a]; if (heir[b] >= 0) b = heir[b]; }
    const dx = x[b] - x[a], dy = y[b] - y[a];
    facet[i] = (dx || dy ? Math.round(Math.atan2(dy, dx) / D16) : 12) & 15;
  }

  // widths: a stem is as wide as what it carries asks for, and the widening runs down it from where the plant grew
  const maxW = clamp(Math.round(o.maxWidth ?? K.px(kind === 'colonise' && !period ? 5 : kind === 'lsys' ? 2 : 3)), 1, 24), girth = Math.max(1e-6, o.girth ?? 0.067) / K.k;
  const load = new Int32Array(n);
  /** @type {number[][]} */ const W = Array.from({ length: n }, (_, i) => [t0[i]]);
  for (let i = 0; i < n; i++) for (let a = parent[i], d = 1; a >= 0; a = parent[a], d++) {
    const w = W[a], k = w.length + 1;
    if (period && branch[a] === 0) continue;
    if (k > maxW || ++load[a] * girth < (k - 0.5) * (k - 0.5)) continue;
    w.push(beat(Math.max(t0[i] + d * 0.25 + hash2(a, k, seed + 21) * 8, w[w.length - 1] + 1)));
  }
  // (a runner has no end to count from: it widens with its age, the same on every lap)
  if (period) for (let i = 0; i < n; i++) if (branch[i] === 0) for (let k = 2; k <= maxW; k++) W[i].push(beat(t0[i] + ((k - 0.5) * (k - 0.5)) / girth + hash2(i, k, seed + 21) * 10));
  const wo = new Int32Array(n + 1), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { wo[i + 1] = wo[i] + W[i].length; r[i] = W[i].length / 2; }
  const wt = new Float32Array(wo[n]);
  for (let i = 0; i < n; i++) wt.set(W[i], wo[i]);
  let deepest = 1;
  for (let i = 0; i < n; i++) deepest = Math.max(deepest, deep[i]);
  const flex = new Float32Array(n);
  for (let i = 0; i < n; i++) { const u = deep[i] / deepest; flex[i] = u * u * Math.max(0, 1 - (r[i] - 0.5) / 2); }

  // leaves and flowers
  /** @type {{ at: number, b: number, e: number, dir: number, side: number, size: number, end?: number }[]} */ let leaves = [];
  /** @type {typeof leaves} */ const blooms = [];
  const lf = o.leaf === false || o.leaf === null ? null : { every: K.px(5, 2), size: [K.px(4, 2), K.px(6, 2)], shape: 'heart', spread: 62, droop: 0.25, pair: false, bare: 0, lag: K.len(5), open: K.len(14), taper: K.px(8), ...o.leaf };
  if (lf) leafRow(lf.shape);
  let below = Infinity;                                                           // the birth at which the first stem gets into the envelope
  if (lf && lf.bare === 'trunk' && into) for (let i = 0; i < n; i++) if (t0[i] < below && into.inside(x[i], y[i])) below = t0[i];
  const [bare, bareTo] = !lf ? [0, 0] : lf.bare === 'trunk' ? [0, below < Infinity ? below / t0[n - 1] : 0] : typeof lf.bare === 'number' ? [lf.bare, lf.bare] : lf.bare;   // at first, and when it is grown
  if (!(bareTo >= bare)) throw new Error(`growPlant: leaf.bare [${bare}, ${bareTo}]: a share, or [from, to] with the larger one last`);
  const fl = o.flower ? { share: 0.5, every: 0, size: K.px(5, 3), petals: 5, lag: K.len(24), open: K.len(18), ...(o.flower === true ? {} : o.flower) } : null;
  const wall = typeof o.cling === 'function' ? o.cling : o.cling ? (/** @type {number} */ a, /** @type {number} */ b) => o.cling.solidAt(a, b) : null;
  const next = new Float32Array(stems), nextF = new Float32Array(stems), side = new Int8Array(stems), last = t0[n - 1], limp = K.len(16), settle = K.len(8);
  for (let k = 0; k < stems; k++) { next[k] = 1 + (lf ? lf.every : 0) * hash2(k, 31, seed); nextF[k] = fl ? fl.every * (0.4 + hash2(k, 32, seed)) : 0; side[k] = hash2(k, 33, seed) < 0.5 ? -1 : 1; }
  const aim = (/** @type {number} */ i, /** @type {number} */ s, /** @type {number} */ spread, /** @type {number} */ droop) => {
    const a = facet[i] * D16 + s * ((spread * Math.PI) / 180);
    return Math.round(Math.atan2(Math.sin(a) * (1 - droop) + droop, Math.cos(a) * (1 - droop)) / D16) & 15;
  };
  /** @type {number[]} */ const mids = [];
  const put = (/** @type {number} */ i, /** @type {number} */ s, /** @type {number} */ q) => {
    if (!lf) return;
    const h = hash2(i, q, seed + 41), small = lf.taper > 0 ? 0.5 + 0.5 * Math.min(1, ahead[i] / Math.max(1, lf.taper)) : 1, size = clamp(Math.round((lf.size[0] + (lf.size[1] - lf.size[0]) * h) * small), 2, 24);
    let d = aim(i, s, lf.spread * (0.6 + 0.8 * hash2(i, q, seed + 42)), lf.droop);
    if (wall && s && hash2(i, q, seed + 45) < 0.6) {                              // most leaves turn from the wall to the air, the rest lie on its face
      const tip = (/** @type {number} */ e) => wall(Math.floor(x[i] + 0.5 + Math.cos(e * D16) * size), Math.floor(y[i] + 0.5 + Math.sin(e * D16) * size));
      if (tip(d)) { const e = aim(i, -s, lf.spread, lf.droop); if (!tip(e)) { d = e; s = -s; } }
    }
    if (!lf.pair) {                                                               // room for each leaf: none starts on top of another
      const mx = x[i] + Math.cos(d * D16) * size * 0.55, my = y[i] + Math.sin(d * D16) * size * 0.55, gap = size * 0.52;
      for (let c = mids.length - 2; c >= 0; c -= 2) if ((mids[c] - mx) * (mids[c] - mx) + (mids[c + 1] - my) * (mids[c + 1] - my) < gap * gap) return;
      mids.push(mx, my);
    }
    const b = t0[i] + lf.lag * (0.7 + 0.6 * hash2(i, q, seed + 43)), open = lf.open * (0.75 + 0.5 * hash2(i, q, seed + 44));
    leaves.push({ at: i, b, e: Math.max(b + open + settle, t0[i] + limp), dir: d, side: s, size });
  };
  for (let i = 0; i < n; i++) {
    const k = branch[i], end = ahead[i] === 0 && !(period && k === 0);
    let bloom = false;
    if (fl && ((end && along[i] >= 3 && hash2(i, 51, seed) < fl.share) || (fl.every > 0 && !end && along[i] >= nextF[k]))) {
      if (!end) nextF[k] = along[i] + fl.every * (0.7 + 0.6 * hash2(i, 52, seed));
      const b = t0[i] + fl.lag * (0.7 + 0.8 * hash2(i, 53, seed)), s = end ? 0 : hash2(i, 54, seed) < 0.5 ? -1 : 1;
      blooms.push({ at: i, b, e: Math.max(b + fl.open + settle, t0[i] + limp), dir: aim(i, s, 80, 0.1), side: s, size: clamp(Math.round(fl.size), 3, 24) });
      bloom = true;
    }
    if (!lf || t0[i] < bare * last) { next[k] = along[i] + 1; continue; }
    if (end) { if (!bloom) put(i, 0, 1); continue; }
    if (along[i] < next[k]) continue;
    const thick = thickAt(o, x[i], y[i]);
    if (!(thick > 0.02)) { next[k] = along[i] + 1; continue; }
    next[k] = along[i] + Math.max(1, (lf.every * (0.7 + 0.6 * hash2(i, 34, seed))) / thick);
    if (bloom) continue;
    side[k] = -side[k];
    put(i, side[k], 0);
    if (lf.pair) put(i, -side[k], 2);
  }
  let span = 0, big = 2;
  for (let i = 0; i < n; i++) span = Math.max(span, t0[i] + limp, wt[wo[i + 1] - 1]);
  for (const L of [leaves, blooms]) for (const q of L) { span = Math.max(span, q.e); big = Math.max(big, q.size + 1); }
  span = beat(span);
  // leaves the bare part overtakes on its way up; one that it meets still in the bud never comes
  if (lf && bareTo > bare) {
    for (const q of leaves) q.end = (t0[q.at] / last - bare) / (bareTo - bare);
    leaves = leaves.filter((q) => /** @type {number} */ (q.end) * span > q.b + lf.open / 2);
  }
  const goes = (/** @type {typeof leaves[0]} */ q) => (q.end !== undefined && q.end < 1 ? 1 : 0);
  const organs = (/** @type {typeof leaves} */ L) => {
    L.sort((a, b) => goes(a) - goes(b) || a.e - b.e || a.at - b.at || a.side - b.side);   // in the order they are ripe, those that stay first
    const keep = L.length - L.reduce((n, q) => n + goes(q), 0);
    return { n: L.length, keep, end: keep < L.length ? Float32Array.from(L, (q) => (goes(q) ? /** @type {number} */ (q.end) : 9)) : null, at: Int16Array.from(L, (q) => q.at), birth: Float32Array.from(L, (q) => q.b / span), ripe: Float32Array.from(L, (q) => q.e / span),
      dir: Uint8Array.from(L, (q) => q.dir), side: Int8Array.from(L, (q) => q.side), size: Uint8Array.from(L, (q) => q.size) };
  };
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < n; i++) { const m = big + Math.ceil(r[i]); x0 = Math.min(x0, x[i] - m); y0 = Math.min(y0, y[i] - m); x1 = Math.max(x1, x[i] + m); y1 = Math.max(y1, y[i] + m); }
  return { n, x, y, parent, birth: Float32Array.from(t0, (t) => t / span), r, span, box: [x0, y0, x1 - x0 + 1, y1 - y0 + 1], seed, branch, flex, facet, wo, wt,
    leaf: { ...organs(leaves), shape: lf ? lf.shape : 'oval', open: lf ? lf.open : 1 }, flower: { ...organs(blooms), petals: fl ? fl.petals : 5, open: fl ? fl.open : 1 },
    period, lap, limp, settle, held: !!o.cling || period > 0 || !!(o.envelope && o.envelope.mask), missed, root: [x[0], y[0]] };
}

// ---- how a plant looks: stamps and colours -------------------------------------------------------------------------

/**
 * Leaf shapes as rows, for `leaf.shape`: use one by its name, or copy it and change it, so that a leaf may be a needle, a
 * coin, a flag. hw: (s) => half its width 0..1, from the stalk (s 0) to the tip (s 1) · ratio width / length (0.6) · min px
 * wide at least (1.8) · fold how far its two halves tilt apart (0.5; 0 = flat) · rib how far a light midrib runs (0.75; 0 =
 * plain) · lobes two more points at its sides (false) @type {Readonly<Record<string, LeafRow>>}
 */
export const LEAF_SHAPES = frozen({
  oval: { ratio: 0.62, hw: (s) => Math.sqrt(Math.max(0, 1 - (2 * Math.pow(s, 0.85) - 1) ** 2)) },
  heart: { ratio: 0.95, hw: (s) => (s < 0.2 ? 0.7 + 1.5 * s : Math.pow(Math.max(0, 1 - (s - 0.2) / 0.8), 0.75)) },
  lobed: { ratio: 0.5, hw: (s) => Math.sin(Math.PI * Math.pow(s, 0.6)), lobes: true },
  lance: { ratio: 0.36, hw: (s) => Math.sin(Math.PI * Math.pow(s, 0.7)) },
  round: { ratio: 0.95, hw: (s) => Math.sqrt(Math.max(0, 1 - (2 * s - 1) ** 2)) },
  blade: { ratio: 0.05, min: 1, hw: () => 1 },
});
/** what a row may leave out */
const LEAF_ROW = { ratio: 0.6, min: 1.8, fold: 0.5, rib: 0.75, lobes: false };
/** the row of a `leaf.shape`, whole @param {string | LeafRow} shape @returns {Required<LeafRow>} */
function leafRow(shape) {
  const row = typeof shape === 'string' ? LEAF_SHAPES[shape] : shape;
  if (!row || typeof row.hw !== 'function') throw new Error(`growPlant: leaf.shape ${typeof shape === 'string' ? `'${shape}'` : 'has no hw(s)'} (${Object.keys(LEAF_SHAPES).join(', ')}, or a row { hw: (s) => 0..1, ratio })`);
  return { ...LEAF_ROW, ...row };
}
const packN = (/** @type {number} */ nx, /** @type {number} */ ny) => (Math.round(nx * 127) + 128) | ((Math.round(ny * 127) + 128) << 8);
/** the packed normal of a px that faces the viewer */
export const FLAT = packN(0, 0);
const LEAF_TILT = Object.freeze([0.42, 0.74]);
/** poses of a leaf or a flower from bud to open; a stamp set holds them, then the open pose turned a 16th either way */
export const POSES = 4;
const GROWN = [0.34, 0.55, 0.8, 1], SLIM = [0.5, 0.55, 0.8, 1], FOLD = [3, 2, 1, 0];
/** px kinds of a stamp: leaf, petal, core, and the green of a bud */
const C_LEAF = 0, C_PETAL = 1, C_CORE = 2;

/** px [dx, dy, kind, tone, normal] of one pose -> runs of equal px, [dx, dy, w, kind, tone, normal] each */
function runsOf(/** @type {number[][]} */ px, /** @type {number[]} */ out) {
  px.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  let k = 0;
  for (let i = 0; i < px.length;) {
    let j = i + 1;
    while (j < px.length && px[j][1] === px[i][1] && px[j][0] === px[j - 1][0] + 1 && px[j][2] === px[i][2] && px[j][3] === px[i][3] && px[j][4] === px[i][4]) j++;
    out.push(px[i][0], px[i][1], j - i, px[i][2], px[i][3], px[i][4]); k++;
    i = j;
  }
  return k;
}

function leafPx(/** @type {Required<LeafRow>} */ Q, /** @type {number} */ size, /** @type {number} */ dir, /** @type {number} */ pose, /** @type {number} */ roll) {
  const L = Math.max(1, size * GROWN[pose]), a = dir * D16, cx = Math.cos(a), cy = Math.sin(a);
  const W = Math.max(L < 2 ? 1 : Q.min, L * Q.ratio * SLIM[pose]), R = Math.ceil(size) + 1;
  /** @type {Map<number, number[]>} */ const px = new Map();
  const lean = a + roll * 0.7, fold = W >= 2.6 ? Q.fold : 0;
  const add = (/** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ s, /** @type {number} */ v) => {
    // a leaf looks up and away from its stalk; its two halves fold along the rib
    const nx = Math.cos(lean) * 0.4 + (fold ? -cy * Math.sign(v) * fold : 0), ny = Math.sin(lean) * 0.4 - 0.4 + (fold ? cx * Math.sign(v) * fold : 0);
    quantNormal(nx, ny, 8, LEAF_TILT);
    const rib = size >= 5 && pose === 3 && Math.abs(v) < 0.5 && s < Q.rib ? 1 : 0;
    px.set((j + 64) * 128 + i + 64, [i, j, C_LEAF, (pose < 2 ? 1 : 0) + (rib || (s < 0.12 && size >= 4 && Q.rib > 0 ? -1 : 0)), packN(SHAPE_N.nx, SHAPE_N.ny)]);
  };
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    if (!i && !j) continue;                                                       // the stem's own px
    const u = i * cx + j * cy, v = -i * cy + j * cx, s = (u - 0.4) / L;
    let inside = s >= 0 && s <= 1.02 && Math.abs(v) <= (Q.hw(clamp(s, 0, 1)) * W) / 2 + 0.12;
    if (!inside && Q.lobes && L >= 4 && s >= 0) for (let e = -1; e <= 1 && !inside; e += 2) {
      const c = Math.cos(0.95 * e), d = Math.sin(0.95 * e), uu = (u - L * 0.12) * c + v * d, vv = -(u - L * 0.12) * d + v * c, q = uu / (L * 0.68);
      inside = q >= 0 && q <= 1.02 && Math.abs(vv) <= (Q.hw(clamp(q, 0, 1)) * W * 0.85) / 2 + 0.1;
    }
    if (inside) add(i, j, s, v);
  }
  // the rib, so that a thin pose is one piece from the stem to its tip
  for (let k = 1; k <= Math.round(L); k++) { const i = Math.round(cx * k), j = Math.round(cy * k); if (!px.has((j + 64) * 128 + i + 64)) add(i, j, k / L, 0); }
  return [...px.values()];
}

function flowerPx(/** @type {number} */ size, /** @type {number} */ petals, /** @type {number} */ dir, /** @type {number} */ pose, /** @type {number} */ side, /** @type {number} */ turn) {
  const R = size / 2, off = side ? 1.5 + R * 0.6 : 1, ox = Math.round(Math.cos(dir * D16) * off), oy = Math.round(Math.sin(dir * D16) * off);
  /** @type {number[][]} */ const px = [];
  if (pose === 0) { px.push([ox, oy, C_LEAF, 1, FLAT]); if (size > 3) px.push([ox + Math.round(Math.cos(dir * D16)), oy + Math.round(Math.sin(dir * D16)), C_LEAF, 1, FLAT]); return px; }
  const c = size & 1 ? 0 : 0.5, rad = R * [0, 0.45, 0.75, 1][pose], N = Math.ceil(R) + 1;
  // where a petal has 4 px of the rim or more it can be told from the next: broad, round at its tip, with a gap beside it
  // that is counted in px (a curve alone leaves four petals a square) and reaches in as far as the petal has room
  const arc = (TAU * rad) / petals, told = petals >= 3 && pose >= 2 && rad >= 2 && arc >= 4, low = 0.3 + 0.045 * Math.min(8, petals), from = arc < 5.2 ? 0.6 : 0.4, gap = Math.max(size & 1 ? 0.55 : 0.75, R * 0.1);
  for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
    const dx = i + c, dy = j + c, d = Math.sqrt(dx * dx + dy * dy), a = Math.atan2(dy, dx);
    const t = (a * petals + turn) / TAU, beside = 0.5 - Math.abs(t - Math.round(t));   // 0 between two petals, 0.5 in the middle of one
    const wave = 0.5 + 0.5 * Math.cos(a * petals + turn), rim = Math.max(0.75, rad * (told ? low + (1 - low) * Math.pow(wave, 0.45) : size >= 5 && pose === 3 ? 0.74 + 0.3 * wave : size < 4 ? 0.7 : 0.92));
    if (d > rim + 0.1 || (told && d * Math.sin((beside * TAU) / petals) < gap * clamp((d / rad - from) / (0.75 - from), 0, 1))) continue;
    const core = pose >= 2 && d <= Math.max(0.4, R * 0.3);
    if (core) { px.push([ox + i, oy + j, C_CORE, 0, FLAT]); continue; }
    quantNormal(dx / Math.max(1, rad) * 0.8, dy / Math.max(1, rad) * 0.8 - 0.15, 8, LEAF_TILT);
    // material: the throat a step darker, and the seams between the petals of a flower large enough to show them
    px.push([ox + i, oy + j, C_PETAL, pose === 1 ? -1 : d < R * 0.55 || (size >= 7 && wave < 0.3 && (!told || d < R * 0.7)) ? -1 : 0, packN(SHAPE_N.nx, SHAPE_N.ny)]);
  }
  return px;
}

/**
 * A plant with its look, compiled: what growPaint and createGrowth (live/growth.js) both draw from, so that a px is
 * the same byte for byte whichever of them puts it there. @param {Plant} G @param {any} look
 */
export function plantArt(G, look = {}) {
  const ramp = look.ramp ?? greyRamp(4, 0.29, 0.65), leafRamp = look.leafRamp ?? ramp, petals = look.petals ?? leafRamp, dry = look.dry ?? null;
  /** @type {number[]} */ const runs = [], from = [0];
  const cache = new Map();
  const stamp = (/** @type {string} */ key, /** @type {() => number[][][]} */ make) => {
    let id = cache.get(key);
    if (id !== undefined) return id;
    id = from.length - 1;
    for (const px of make()) from.push(from[from.length - 1] + runsOf(px, runs));
    cache.set(key, id);
    return id;
  };
  const L = G.leaf, F = G.flower, Q = leafRow(L.shape), round = clamp(look.round ?? 1, -1, 1), leafSet = new Int32Array(L.n), flowerSet = new Int32Array(F.n), leafTone = new Int8Array(L.n);
  for (let k = 0; k < L.n; k++) {
    const h = hash2(k, 61, G.seed), roll = Math.floor(hash2(k, 62, G.seed) * 3) - 1, d = L.dir[k], s = L.side[k], z = L.size[k];
    leafTone[k] = h < 0.26 ? -1 : h > 0.84 ? 1 : 0;
    // a bud lies along its stem and swings out as it opens
    leafSet[k] = stamp(`l${z},${d},${s},${roll}`, () => [...[0, 1, 2, 3].map((p) => leafPx(Q, z, (d - s * FOLD[p]) & 15, p, roll)), leafPx(Q, z, (d - 1) & 15, 3, roll), leafPx(Q, z, (d + 1) & 15, 3, roll)]);
  }
  for (let k = 0; k < F.n; k++) {
    // a quarter turn bends the few px of a small flower into hooks when its petals are even in number: those stand straight
    const d = F.dir[k], s = F.side[k] ? 1 : 0, z = F.size[k], turn = Math.floor(hash2(k, 63, G.seed) * 4) & (F.petals & 1 || z >= 12 ? 3 : 2);
    flowerSet[k] = stamp(`f${z},${d},${s},${turn}`, () => [0, 1, 2, 3].map((p) => flowerPx(z, F.petals, d, p, s, (turn * TAU) / 4)));
  }
  // the cross-section of a stem by width and direction: runs [offset, px, normal] across it
  let maxW = 1;
  for (let i = 0; i < G.n; i++) maxW = Math.max(maxW, G.wo[i + 1] - G.wo[i]);
  /** @type {number[]} */ const cross = [], cf = [0];
  for (let w = 0; w <= maxW; w++) for (let d = 0; d < 16; d++) {
    const a = d * D16, across = Math.abs(Math.cos(a)) > Math.abs(Math.sin(a)) + 1e-6 ? 1 : 0, nx = Math.abs(Math.sin(a)), ny = Math.abs(Math.cos(a)), sg = Math.sin(a) * Math.cos(a) > 1e-6 ? -1 : 1;
    const lo = -((w - 1) >> 1), c = lo + (w - 1) / 2;
    let was = -1;
    for (let q = 0; q < w; q++) {
      const u = w === 1 ? 0 : ((lo + q - c) / (w / 2)) * 1.05 * round;
      quantNormal(across ? u * nx * sg : u * nx, across ? u * ny : u * ny * sg, 16, LEAF_TILT);
      const nb = packN(SHAPE_N.nx, SHAPE_N.ny);
      if (q && nb === was) cross[cross.length - 2]++; else cross.push(lo + q, 1, nb);
      was = nb;
    }
    cf.push(cross.length / 3);
  }
  const step = (/** @type {number[]} */ a, /** @type {number} */ t) => Math.round(t * (a.length - 1));
  const relief = look.relief ?? 4, leaf0 = step(leafRamp, 0.5), mass = look.mass !== false && L.n ? asMass(G, look, leaf0, leafRamp.length, leafSet, leafTone, runs, from) : null;
  return {
    G, run: Int32Array.from(runs), from: Int32Array.from(from), leafSet, flowerSet, leafTone, mass, cross: Int32Array.from(cross), cf: Int32Array.from(cf),
    ramp: Int32Array.from(ramp), leafRamp: Int32Array.from(leafRamp), petals: Int32Array.from(petals), dry: dry ? Int32Array.from(dry) : null,
    stem0: step(ramp, 0.45), leaf0, petal0: step(petals, 0.75), dry0: dry ? step(dry, 0.5) : 0, core: look.core ?? petals[petals.length - 1],
    emis: clamp(look.emis ?? 0, 0, 255) | 0, petalEmis: clamp(look.petalEmis ?? 0, 0, 255) | 0, leafEmis: clamp(look.leafEmis ?? 0, 0, 255) | 0, stemEmis: clamp(look.stemEmis ?? 0, 0, 255) | 0, gi: clamp(look.gi ?? 0, 0, 255) | 0,
    mat: materialId(look.mat), leafMat: materialId(look.leafMat), petalMat: materialId(look.petalMat), relief, marks: look.marks ?? 0.2,
  };
}
/**
 * `mass`: the leaves lit as one (paint/mass-light.js), by itself if they make a body: null if they do not. Sets each leaf's tone, and turns the normals of its px with the mass:
 * the last number of a run becomes a column of `turned`, whose rows are the ways the mass can face (row 0: as it was).
 * @param {Plant} G @param {any} look @param {number} leaf0 @param {number} steps @param {Int32Array} leafSet @param {Int8Array} leafTone @param {number[]} runs @param {number[]} from
 */
function asMass(G, look, leaf0, steps, leafSet, leafTone, runs, from) {
  const L = G.leaf, n = L.n, x = new Float32Array(n), y = new Float32Array(n), area = new Float32Array(n), at = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let a = 0, sx = 0, sy = 0;
    for (let r = from[leafSet[k] + POSES - 1] * 6; r < from[leafSet[k] + POSES] * 6; r += 6) { const w = runs[r + 2]; a += w; sx += (runs[r] + (w - 1) / 2) * w; sy += runs[r + 1] * w; }
    area[k] = a; x[k] = G.x[L.at[k]] + sx / a; y[k] = G.y[L.at[k]] + sy / a; at[k] = L.birth[k] * G.span + L.open * 0.35;
  }
  if (!look.mass && massDepth({ x, y, area, period: G.period }, { unit: look.unit }) < BODY) return null;
  const M = massLight({ x, y, area, at, late: L.open * 0.35 + G.settle, period: G.period, lap: G.lap }, { lit: Math.min(2, steps - 1 - leaf0), dark: Math.min(3, leaf0), seed: G.seed, unit: look.unit, ...(typeof look.mass === 'object' ? look.mass : {}) });
  leafTone.set(M.tone);
  /** @type {number[]} */ const ways = [], turned = [];
  /** @type {number[]} */ const packs = [];
  const place = (/** @type {number[]} */ list, /** @type {number} */ v) => { const i = list.indexOf(v); return i < 0 ? list.push(v) - 1 : i; };
  for (let r = 5; r < runs.length; r += 6) runs[r] = place(packs, runs[r]);
  const face = new Int32Array(n), front = new Uint8Array(n);
  for (let k = 0; k < n; k++) { quantNormal(M.nx[k], M.ny[k], 8, LEAF_TILT); face[k] = (1 + place(ways, packN(SHAPE_N.nx, SHAPE_N.ny))) * packs.length; front[k] = M.rank[k] * 2 >= n ? 1 : 0; }
  const un = (/** @type {number} */ b) => (b - 128) / 127;
  turned.push(...packs);
  for (const w of ways) for (const p of packs) { quantNormal(un(p & 255) * 0.5 + un(w & 255) * 0.6, un(p >> 8) * 0.5 + un(w >> 8) * 0.6, 8, LEAF_TILT); turned.push(packN(SHAPE_N.nx, SHAPE_N.ny)); }
  // a stem is as dark as the leaf nearest along it, up to 12 px away
  const beside = new Int32Array(G.n).fill(-1), far = new Uint8Array(G.n), most = scaleOf(look.unit).px(12);
  for (let k = L.keep - 1; k >= 0; k--) beside[L.at[k]] = k;                      // (not one that will go: a bare trunk stands in the light)
  const pass = (/** @type {number} */ to, /** @type {number} */ by) => { if (by >= 0 && to >= 0 && beside[to] < 0 && beside[by] >= 0 && far[by] < most) { beside[to] = beside[by]; far[to] = far[by] + 1; } };
  for (let i = 0; i < G.n; i++) pass(i, G.parent[i]);
  for (let i = G.n - 1; i >= 0; i--) pass(G.parent[i], i);
  return { dim: M.dim.map((v) => (v < 1e8 ? beat(v) : v)), steps: M.steps, order: M.order, rank: M.rank, front, face, turned: Int32Array.from(turned), beside };
}
/** ramp steps leaf k lies from the middle tone when the plant has grown to g px @param {Art} A @param {number} k @param {number} g */
export function leafToneAt(A, k, g) {
  const M = A.mass;
  let t = A.leafTone[k];
  if (M !== null) for (let e = k * M.steps, to = e + M.steps; e < to && M.dim[e] <= g; e++) t--;
  return t;
}
/** ... and how much darker the stem beside it is */
const dusk = (/** @type {number} */ t) => (t < -1 ? 2 : t < 0 ? 1 : 0);
/**
 * `mass`: the moments at which the mass closes over a part and it is drawn a step darker: px of growth, and the part (a
 * stem px, or G.n + a leaf), in order. @param {Art} A
 */
export function dimsOf(A) {
  const M = A.mass, n = A.G.n;
  /** @type {number[][]} */ const out = [];
  if (M) {
    for (let k = 0; k < A.G.leaf.n; k++) for (let e = k * M.steps; e < (k + 1) * M.steps && M.dim[e] < 1e8; e++) out.push([M.dim[e], n + k]);
    for (let i = 0; i < n; i++) if (M.beside[i] >= 0) for (let e = M.beside[i] * M.steps, t = A.leafTone[M.beside[i]], to = e + M.steps; e < to && M.dim[e] < 1e8; e++, t--) if (dusk(t) !== dusk(t - 1)) out.push([M.dim[e], i]);
    out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
  return { at: Float32Array.from(out, (d) => d[0]), part: Int32Array.from(out, (d) => d[1]) };
}
/** @typedef {ReturnType<typeof plantArt>} Art
 * @typedef {{ put: (x: number, y: number, w: number, h: number, color: number, normal: number, emis: number, dz: number, mat: number, key: number) => void }} Sink
 *   a block of equal px · dz: depth bytes nearer than the stems · key: at one depth the higher key is on top */

/** the moment stemAt() and organAt() show: growth in px, 0..1 of the leaves turned dry, 0..1 of the flowers that dropped
 *  their petals, 0..1 of the leaves that fell, and the most it has ever grown, in px: a leaf that the bare part has
 *  overtaken does not come back when the plant shrinks (set once a frame: as arguments they would be boxed at every call) */
export const PLANT_AT = new Float64Array(5);
/** when leaf k falls (flower k drops its petals), 0..1 of the way through a shed @param {Plant} G @param {boolean} bloom @param {number} k */
export const shedAt = (G, bloom, k) => hash2(k, bloom ? 66 : 67, G.seed);

/** ramp step i, held at the ends @param {Int32Array} a @param {number} i */
export const tone = (a, i) => a[i < 0 ? 0 : i >= a.length ? a.length - 1 : i];

/** Stem px i at growth PLANT_AT[0], moved by (ox, oy). @param {Art} A @param {number} i @param {number} ox @param {number} oy @param {Sink} sink */
export function stemAt(A, i, ox, oy, sink) {
  const G = A.G, g = PLANT_AT[0], o0 = G.wo[i], o1 = G.wo[i + 1], wt = G.wt;
  let w = 0;
  while (o0 + w < o1 && wt[o0 + w] <= g) w++;
  if (!w) return;
  const d = G.facet[i], x = G.x[i] + ox, y = G.y[i] + oy, q = w * 16 + d, across = (d & 7) < 2 || (d & 7) === 7;   // a stem that runs along x widens in y
  const mark = w > 1 && hash2(G.x[i] >> 1, G.y[i] >> 1, G.seed) < A.marks ? 1 : 0;
  const c = g - wt[o0] < G.limp * 0.45 ? tone(A.leafRamp, A.leaf0 + 1) : tone(A.ramp, A.stem0 + (w === 1 ? 1 : 0) - mark - (A.mass !== null && A.mass.beside[i] >= 0 ? dusk(leafToneAt(A, A.mass.beside[i], g)) : 0));
  for (let k = A.cf[q]; k < A.cf[q + 1]; k++) {
    const e = A.cross[k * 3], l = A.cross[k * 3 + 1], nb = A.cross[k * 3 + 2];
    if (across) sink.put(x, y + e, 1, l, c, nb, A.stemEmis, 0, A.mat, i); else sink.put(x + e, y, l, 1, c, nb, A.stemEmis, 0, A.mat, i);
  }
}

/** pose 0 .. POSES - 1 of an organ that is `age` px of growth old (-1: not there) @param {number} age @param {number} open */
export const poseAt = (age, open) => (age < 0 ? -1 : age >= open ? POSES - 1 : Math.floor((age / open) * (POSES - 1)));

/**
 * Leaf k (or flower k) at PLANT_AT, on a stem px moved by (ox, oy). turn: -1, 0, 1 the open leaf turned a 16th.
 * @param {Art} A @param {boolean} bloom @param {number} k @param {number} ox @param {number} oy @param {number} turn @param {Sink} sink
 */
export function organAt(A, bloom, k, ox, oy, turn, sink) {
  const G = A.G, g = PLANT_AT[0], dried = PLANT_AT[1], O = bloom ? G.flower : G.leaf, b = O.birth[k] * G.span, age = g - b;
  if (age < 0) return;
  const i = O.at[k], x = G.x[i] + ox, y = G.y[i] + oy;
  let pose = poseAt(age, Math.max(0.01, O.ripe[k] * G.span - G.settle - b)), dying = false;
  const fell = pose === POSES - 1 && PLANT_AT[bloom ? 2 : 3] > 0 && shedAt(G, bloom, k) < PLANT_AT[bloom ? 2 : 3], bald = bloom && fell;   // only what is open falls
  if (fell && !bloom) return;
  if (O.end !== null && O.end[k] < 1) {                                           // the bare part is on its way: it turns, folds and goes
    const left = O.end[k] * G.span - PLANT_AT[4], fold = G.leaf.open / 2;
    if (left <= 0) return;
    if (left < fold) { dying = true; pose = Math.min(pose, Math.floor((left / fold) * POSES)); }
  }
  const set = bloom ? A.flowerSet[k] : A.leafSet[k], q = set + (bald ? 1 : turn && !bloom && pose === POSES - 1 ? (turn < 0 ? POSES : POSES + 1) : pose);
  const gone = A.dry !== null && (dying || (dried > 0 && hash2(k, bloom ? 65 : 64, G.seed) < dried)), lr = gone ? /** @type {Int32Array} */ (A.dry) : A.leafRamp;
  const M = A.mass, own = bloom ? 0 : leafToneAt(A, k, g), base = (gone ? A.dry0 : A.leaf0) + own, key = G.n + (bloom ? G.leaf.n + k : M !== null ? M.rank[k] : k);
  const dz = bloom ? A.relief * 2 + 1 : A.relief * (1 + (M !== null ? M.front[k] : k & 1)), R = A.run, dim = M !== null && own < 0, face = M !== null && !bloom ? M.face[k] : 0;
  for (let r = A.from[q] * 6, e = A.from[q + 1] * 6; r < e; r += 6) {
    const kind = R[r + 3], nb = M !== null ? M.turned[face + R[r + 5]] : R[r + 5];
    const c = kind === C_LEAF ? tone(lr, base + (dim && R[r + 4] > 0 ? 0 : R[r + 4])) : kind === C_CORE ? A.core : gone || bald ? tone(lr, base + 1 + R[r + 4]) : tone(A.petals, A.petal0 + R[r + 4]);
    sink.put(x + R[r], y + R[r + 1], R[r + 2], 1, c, nb, gone ? 0 : bald || kind === C_LEAF ? A.leafEmis : kind === C_CORE ? A.emis : A.petalEmis, dz, kind === C_LEAF || bald ? A.leafMat : A.petalMat, key);
  }
}

// ---- what a plant px becomes over the art that is there ------------------------------------------------------------

/** depth bytes a solid px may be nearer than the plant and still carry it (the relief of its own face) */
const FACE = 8;
/** Result of rest(): the depth byte (-1: hidden) and the occluder byte. */
export const REST = new Int32Array(2);
/**
 * The bytes of a plant px of depth `z` over a layer px that holds depth zu, occluder ou, emissive eu. On a solid (ou >=
 * 128) it lies on the face: that px's depth and occluder. On anything else: its own depth, and what the px blocked
 * before (a glow's own-light mark, bytes 1..15 with emis, blocks nothing). `flat`: one depth for all (a kit on a plane).
 * @param {number} z @param {number} zu @param {number} ou @param {number} eu @param {boolean} flat
 */
export function rest(z, zu, ou, eu, flat) {
  if (zu === 0) { REST[0] = z; REST[1] = 0; return; }
  const face = ou >= 128 && !flat;
  REST[0] = face ? (zu < z - FACE ? -1 : zu) : zu < z ? -1 : z;
  REST[1] = eu > 0 && ou < 16 ? 0 : ou;
}
/** the occluder byte of a glowing plant px: its own light level where it blocks nothing (gfx/batch.js emisGI) @param {number} occ @param {number} emis @param {number} gi */
export const glowOcc = (occ, emis, gi) => (emis > 0 && occ === 0 ? 1 + Math.round((gi * EGI_STEPS) / 255) : occ);

/** the size and place of a PixelBuf or a BakedLayer @param {any} pb */
export const frameOf = (pb) => ({ w: pb.w ?? pb.width, h: pb.h ?? pb.height, x: pb.width ? pb.x || 0 : 0, y: pb.width ? pb.y || 0 : 0 });

/**
 * The depth byte of a plant's stems over a layer: `z`, else that of a solid beside the root, else `lift` nearer than the
 * art under the root, else just behind the props. @param {any} pb @param {Plant} G @param {any} look
 */
export function depthOf(pb, G, look) {
  if (look.z !== undefined) return zToByte(look.z);
  if (pb) {
    const L = frameOf(pb), rx = G.root[0] - L.x, ry = G.root[1] - L.y;
    let art = 0;
    for (let d = 0; d <= 6; d++) for (let j = -d; j <= d; j++) for (let i = -d; i <= d; i++) {
      const x = rx + i, y = ry + j;
      if (Math.max(Math.abs(i), Math.abs(j)) !== d || x < 0 || y < 0 || x >= L.w || y >= L.h) continue;
      const p = (y * L.w + x) * 4, z = pb.aux[p];
      if (z && pb.albedo[p + 3] >= 128) return z;
      if (z && !art) art = z;
    }
    if (art && art < 248) return Math.max(1, art - Math.round((look.lift ?? 0.03) * 255));
  }
  return zToByte(Z.PROP - 0.01);
}

/**
 * Paint a plant into a buffer as it stands at `look.upTo` (see the head of this file).
 * @param {any} pb PixelBuf or BakedLayer @param {Plant} G @param {any} [look] @returns {number} px written
 */
export function growPaint(pb, G, look = {}) {
  const A = plantArt(G, look), L = frameOf(pb), g = clamp(look.upTo ?? 1, 0, 1) * G.span, dried = look.dried ?? 0, z0 = depthOf(pb, G, look);
  if ((A.mat || A.leafMat || A.petalMat) && !pb.mat) pb.mat = new Uint8Array(L.w * L.h * 2);
  let n = 0;
  const sink = { put(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ c, /** @type {number} */ nb, /** @type {number} */ emis, /** @type {number} */ dz, /** @type {number} */ mat) {
    for (let j = y - L.y; j < y - L.y + h; j++) for (let i = x - L.x; i < x - L.x + w; i++) if (i >= 0 && j >= 0 && i < L.w && j < L.h && writePx(pb, j * L.w + i, c, nb, emis, Math.max(1, z0 - dz), mat, A.gi, false)) n++;
  } };
  PLANT_AT[0] = PLANT_AT[4] = g; PLANT_AT[1] = dried; PLANT_AT[2] = look.shed?.petals ?? 0; PLANT_AT[3] = look.shed?.leaves ?? 0;
  for (let i = 0; i < G.n && G.wt[G.wo[i]] <= g; i++) stemAt(A, i, 0, 0, sink);
  for (let k = 0; k < G.leaf.n; k++) organAt(A, false, A.mass ? A.mass.order[k] : k, 0, 0, 0, sink);
  for (let k = 0; k < G.flower.n; k++) organAt(A, true, k, 0, 0, 0, sink);
  return n;
}

/** Write one plant px over px p of a buffer (rest() decides its depth and occluder); false when the art hides it.
 * @param {any} pb @param {number} p @param {number} c @param {number} nb @param {number} emis @param {number} z @param {number} mat @param {number} gi @param {boolean} flat */
export function writePx(pb, p, c, nb, emis, z, mat, gi, flat) {
  const a = pb.albedo, u = pb.aux, o = p * 4;
  rest(z, u[o], a[o + 3], u[o + 1], flat);
  if (REST[0] < 0) return false;
  a[o] = (c >> 16) & 255; a[o + 1] = (c >> 8) & 255; a[o + 2] = c & 255; a[o + 3] = glowOcc(REST[1], emis, gi);
  u[o] = REST[0]; u[o + 1] = emis; u[o + 2] = nb & 255; u[o + 3] = nb >> 8;
  if (pb.mat) { pb.mat[p * 2] = mat; pb.mat[p * 2 + 1] = 0; }
  return true;
}
