// @ts-check
// lobes/rise — a way of lobes.js: IT LEAVES A PLACE, GOES ONE WAY, WIDENS, THINS OUT AND IS GONE, and more of it follows. A chimney, a kettle, a horse's breath, a
// geyser, powder off a roof, cold air down a stair, ink in water; with a look of its own a fire or the spray of a hose.
//
//   life.add(createLobes({ moves: rise({ from: [420, 130], len: 70 }), row: WOODSMOKE, colors: [LIT, BODY, SHADE] }));                    // opaque, from a point
//   life.add(createLobes({ moves: rise({ from: [478, 262], w: 40, len: 90 }), look: veil({ ramp: 'MIST' }), colors: MIST.slice(3, 6) }));  // seen through, off a pot
//   life.add(createLobes({ moves: rise({ from: [300, 200], len: 46, speed: 19, beats: 8, size: [5, 24], drift: [-190, 0] }), colors: STEAM }));     // an engine that runs
//   life.add(createLobes({ moves: rise({ from: [300, 240], w: 34, len: 40 }), look: tongues(), colors: EMBER }));                         // it burns
//   kit.level = 0;                                            // what is in the air goes on and is gone; nothing new follows
//
// LOOKS: solid (when none is named), veil, or one that brings a body of its own: tongues (lobes/tongues.js), points (lobes/points.js).
//
// rise({ ... })   px of your frame; what is left out follows it
//   from     [x, y]: the middle of its source, the row it leaves from; or what moves: a path (t, out), a mover, a part
//   dir −90  where it goes, degrees: −90 up, 90 down, 0 right (a wide one: the nearest of the four) · len   px until it is gone (from a point 54, wide 90)
//   to       in place of dir and len: [x, y], or [[x, y], …], the line its middle goes along, curved through the points: smoke that lies over in the
//            wind, breath that curls, fog down a stair (no bend tighter than its width)
//   w 0      px, width of its source. 0: from a point, lumps one behind the other. Over 0: A WIDE COLUMN, whose lumps move through it
//   speed    px/s (from a point 17, wide 15)
//   size     px radius of a lump: from a point the list it grows through ([2, 3, 5, 6]) over the share `grow` of its way (.62); wide one number, a cell (12)
//   spread   how much wider a wide one gets (.5); from a point: px a lump strays aside per px of its way (0)
//   sway     px it winds by itself (3; wide 4) · bend [x, y]   px its far end is off its way in still air: breath that curls up, spray that falls back
//   drift    [x, y] px/s of all that is in the air: from a point, for a source that runs away from it at one speed. Or a number: of a wide one or a flame whose
//            source moves, a ship's funnel, a torch in a running hand, how much of that way it stays behind (1, flames .8; 0: it goes along stiffly)
//   beats 0  n lumps a second, each a heap of seven that it keeps for life, swelling from the first `size` to the last: an engine, a pump, breath,
//            a signal. A joined column from a point is good for some ten times its largest radius; past that it reads as a cone: give it beats
//   level 1  how much comes: 0 none … 1.5 swollen; a function of the second: what was born then keeps it, (t) => pulse(t, 8, 3) a vent on a clock,
//            bursts([{ at: 5 }]) more of it for a while; or what has a level (a lamp). A number you may write at any time: kit.level
//   along    (u, t) => 0 … 1 the share of it at each place of a wide source, u 0 … 1 from the left (the top)
//   dens 1   a wide one: how thick; from a point: more lumps than keep it whole (48 at most)
// Of what every way takes: wind 1   in a full wind its end goes aside by four tenths of its way, later farther out (0 none) · edge 'opens', inside 'calm' ·
//   foot     'none': a straight edge, right on a pot · 'free': it comes to be out of single clots, where spray hangs in the air · 'skirt', 'spray': along
//            the row it leaves from · sun ([.6, .8]) which side of it is lit
//
// HANDS OUT  at(u, out) the middle of it at share u of its way · covers(x, y) 0 clear … 1 dense · vel(x, y, out) px/s it blows with there (`blow` of its look) ·
//   moveTo(x, y) · level.
// HOW. Held steps, `hz` a second (the look's), whole px a step, so its outline never boils. In a LOOP everything closes, and a jump to t shows what playing
// there does. A burst climbs at `speed`: a quick push through a slow column wants a kit of its own.
// LIMITS. A wide one (`w` over 0) whose level opens and shuts is cut off level, at its head and at its foot. A puff, a gust, one push: from points, or `beats`.
// One 3 or 4 px thick with a `sun` gets patches of light that jump: `inside: 'flat'`.
// COST. From a point .1 to .3 ms a picture, a plume of 460 × 110 px 3; a wide one of 100 × 100 px .5. Between two of them only runs are drawn.

import { takes } from '../core/options.js';
import { makeRng } from '../core/rng.js';
import { snapPeriod, stepRate } from '../core/period.js';
import { instSeed, onPlane, CDT, CT, CLOOP } from '../live/core.js';
import { createSoftFinish, createSoftLobes, evenOut, settleTones } from '../paint/soft-traits.js';
import { TAU, airOf, amount, axisOf, bare, clamp, handOut, heldBy, memoryOf, meterOf, runsOf, smooth, toRuns, toward, traitsOf, wakeOf } from './shared.js';
import { solid } from './solid.js';

/** @typedef {import('../live/core.js').LiveCtx} LiveCtx @typedef {import('./shared.js').Common} Common @typedef {import('./shared.js').Lay} Lay */

const OPTIONS = takes('rise', 'from to dir len w speed size grow spread sway bend drift beats level along dens');
/** what its end goes aside in a full wind, a share of its way */
const LEAN = 0.4;
const TRAITS = { edge: 'opens', inside: 'calm', foot: 'none' };

/**
 * It leaves a place and goes one way: a way of createLobes (the header).
 * @param {{ from: any, to?: ArrayLike<number> | ReadonlyArray<ArrayLike<number>>, dir?: number, len?: number, w?: number, speed?: number, size?: number | ArrayLike<number>, grow?: number,
 *   spread?: number, sway?: number, bend?: ArrayLike<number>, drift?: number | ArrayLike<number>, beats?: number, level?: any, along?: (u: number, t: number) => number, dens?: number }} o
 */
export const rise = (o) => ({ ...o, make });
/** the lengths of a row: px, px/s and lists of them (a number as `drift` is a share) @param {Record<string, any>} row */
make.lengths = (row) => ['len', 'w', 'speed', 'size', 'sway', 'bend', ...(typeof row.drift === 'number' ? [] : ['drift'])];

/** @param {any} h @param {Common} q */
function make(h, q) {
  OPTIONS(h);
  const look = q.look ?? {}, own = bare(look);
  if (look.rises) return look.rises(h, own, q);
  const lay = (look.lays ?? solid().lays)(own, q);
  if (h.along && !(h.w > 0)) throw new Error('rise: along is the share at each place of a wide source: it needs w');
  if (typeof h.drift === 'number' && !(h.w > 0)) throw new Error('rise: a number as drift is for a wide source and for flames; from a point say drift: [x, y] px/s');
  return (h.w > 0 ? column : string)(h, lay, q, own.blow ?? 0);
}

/**
 * More of it for a while: a level for rise. Each climbs with what was born in it. @param {ReadonlyArray<{ at: number, more?: number, long?: number }>} list at: its second · more .6 · long .8 s
 * @returns {(t: number, T?: number) => number} T: the loop
 */
export const bursts = (list) => (t, T = 0) => {
  let k = 1;
  for (const b of list) {
    let a = t - b.at; if (T > 0) a -= Math.floor(a / T + 0.5) * T;
    const long = b.long ?? 0.8; k += (b.more ?? 0.6) * smooth(a / 0.9 + 0.5) * (1 - smooth((a - long) / 1.1 + 0.5));
  }
  return k;
};

/** the way its middle goes, as points @param {any} h @param {number[]} at0 */
const wayTo = (h, at0) => (h.to ? axisOf([at0, ...(typeof h.to[0] === 'number' ? [h.to] : Array.from(h.to))]) : null);

// ---- from a point: lumps one behind the other ------------------------------------------------------------------------------------------------------------

// A CONNECTED COLUMN: neighbouring lumps overlap by half when the px between their centres stay under the smaller radius (an even stem, no beads). FAST is the
// fastest a lump moves, in lengths per life (its path is u (1.2 − 0.2 u)).
const FAST = 1.2, LOBES = 7, LOOKS = 61;

/** @param {any} h @param {Lay} lay @param {Common} q @param {number} blow */
function string(h, lay, q, blow) {
  const S = q.S, UK = S.k, held = heldBy(h.from, 'rise'), way = wayTo(h, held.at0), x = Math.round(held.at0[0]), y = Math.round(held.at0[1]), len = way ? way.length : h.len ?? 54 * UK, life0 = Math.max(0.2, len / (h.speed ?? 17 * UK));
  const a = ((h.dir ?? -90) * Math.PI) / 180, dx = way ? 0 : Math.cos(a), dy = way ? 0 : Math.sin(a), lean = (q.wind ?? 1) * LEAN * len, wob = h.sway ?? Math.max(1, 3 * UK), grow = clamp(h.grow ?? 0.62, 0.05, 0.95), spread = h.spread ?? 0;
  const list = h.size === undefined ? [2, 3, 5, 6].map((v) => S.px(v)) : typeof h.size === 'number' ? [h.size] : h.size, sz = Int8Array.from(list, (v) => clamp(Math.round(v), 1, 48)), ns = sz.length;
  const heaped = h.beats > 0, vx = h.drift ? h.drift[0] : 0, vy = h.drift ? h.drift[1] : 0, ux = h.bend ? h.bend[0] : 0, uy = h.bend ? h.bend[1] : 0, comes = amount(h.level), sun = toward(q.sun, [-0.6, -0.8]), traits = traitsOf(q, TRAITS), free = traits.foot.free ? S.len(traits.foot.high) / len : 0;
  // lumps alive: as many as keep each one overlapping the next along the way, and on one too long for 48 of them the least radius that still does
  const rmin = Math.min(sz[0], sz[ns - 1]), need = Math.max(3, Math.ceil((FAST * len) / Math.max(1, rmin))), asked = heaped ? h.beats * life0 : need * Math.max(1, h.dens ?? 1);
  const n = Math.max(1, Math.min(48, heaped ? Math.ceil(asked) + 1 : Math.round(asked)));
  const rLink = heaped ? 0 : Math.max(1, Math.ceil((FAST * len) / Math.max(1, n))), rmax = Math.max(sz[ns - 1], rLink);
  const PH = new Float32Array(n), WP = new Float32Array(n), stat = new Float32Array(2), rng = makeRng(instSeed(x, y, (q.seed ?? 0) + 0x9f1));
  for (let i = 0; i < n; i++) PH[i] = rng() * TAU;
  // the side wobble is ONE wave along the column: its phase runs a whole number of times round the ring of lumps,
  // so a lump and the next are never thrown to opposite sides (PH stays each one's own layout)
  const wp0 = rng() * TAU, wm = Math.max(1, Math.round(n / 16));
  for (let i = 0; i < n; i++) WP[i] = wp0 + (TAU * wm * i) / n;
  /** life for the loop it was snapped for, that loop, the wind this tick (−1 … 1); of the picture shown: its wind, its second, how much came (kept in a list: nothing is boxed on the way from function to function) */ const V = new Float64Array([life0, -1, 0, 0, 0, -1]);
  const mem = memoryOf(comes);
  // a heap's lobes, in shares of its radius: [right, down, radius], a middle one and six round it, the upper ones the larger
  const HL = heaped ? new Float32Array(LOOKS * LOBES * 3) : null;
  if (HL) for (let i = 0, k = 0; i < LOOKS; i++) for (let j = 0; j < LOBES; j++) {
    const at = j ? (TAU * (j - 1 + 0.7 * rng())) / 6 : 0, d = j ? 0.5 + 0.22 * rng() : 0, s = Math.sin(at);
    HL[k++] = Math.cos(at) * d * 1.12; HL[k++] = s * d * 0.86; HL[k++] = j ? (0.4 + 0.16 * rng()) * (s < 0 ? 1.12 : 0.9) : 0.62;
  }
  const pad = rmax * (heaped ? 1.35 : 1) + wob + 6 * UK + spread * len, xs = way ? way.map((p) => p[0] - x) : [0, dx * len], ys = way ? way.map((p) => p[1] - y) : [0, dy * len], gx = vx * life0 + ux, gy = vy * life0 + uy;
  const ex0 = Math.min(...xs), ex1 = Math.max(...xs), ey0 = Math.min(...ys), ey1 = Math.max(...ys);
  const bx = x + ex0 + Math.min(0, gx) - pad - Math.abs(lean), by = y + ey0 + Math.min(0, gy) - pad, bw = ex1 - ex0 + Math.abs(gx) + 2 * pad + 2 * Math.abs(lean), bh = ey1 - ey0 + Math.abs(gy) + 2 * pad;
  // ONE SOFT MASS (paint/soft-traits.js), worked out anew at every held step; between two of them what drifts goes on by whole px
  const FX = Math.floor(bx) - 1, FY = Math.floor(by) - 1, FW = Math.ceil(bw) + 3, FH = Math.ceil(bh) + 3;
  /** @type {ReturnType<typeof createSoftLobes> | null} */ let mass = null;
  let shown = -1, HZ = 0, massLoop = -1, alive = 0;
  const HEART = new Float32Array(n * 2 + 2), GONE = new Float32Array(n + 1), runs = runsOf(lay.keepOff.map((k) => [k[0] - FX, k[1] - FY, k[2], k[3]])), beats = heaped ? h.beats : 0, at = [0, 0], WO = [0, 0];
  const ground = traits.foot.free || !(traits.foot.high > 0) ? undefined : () => y - 1 - FY;
  /** the mass for this loop; its shares are measured on a picture of it in full, in still air @param {number} T */
  const build = (T) => {
    massLoop = T; shown = -1; HZ = stepRate(lay.hz ?? Math.min(30, Math.max(12, Math.hypot(vx, vy) / 6)), T);
    mass = createSoftLobes(FW, FH, { edge: traits.edge, inside: traits.inside, foot: traits.foot, toward: sun, even: Math.max(2, rmax * 0.3), wind: [vx + (dx * len) / V[0], vy + (way ? -len / V[0] : (dy * len) / V[0])], every: T > 0 ? T : 8, seed: instSeed(x, y, (q.seed ?? 0) + 5), unit: q.unit, bodies: n + 1 });
    V[4] = T > 0 ? T : 8; V[3] = 0; picture(true);
  };
  /** how much came at second tb @param {number} tb */ const came = (tb) => mem.at(tb, V[1], kit.level);
  /** the lobes of a picture, six numbers each (createSoftLobes balls), put in at one go */ const A = new Float64Array((n + 1) * LOBES * 6);
  /** a place on its way, px from the source: into P @param {number} e share of the way */
  const P = [0, 0, 0, 0], go = (/** @type {number} */ e) => { if (way) { const p = way[Math.min(way.length - 1, Math.max(0, Math.floor(e * (way.length - 1))))]; P[0] = p[0] - x; P[1] = p[1] - y; P[2] = p[2]; P[3] = p[3]; } else { P[0] = dx * len * e; P[1] = dy * len * e; P[2] = -dy; P[3] = dx; } };
  /** the picture of second V[4] in the wind V[3] @param {boolean} full as if all of it had always come */
  const picture = (full) => {
    const M = /** @type {NonNullable<typeof mass>} */ (mass), t0 = V[4], w = V[3], T = V[1], t = T > 0 ? t0 - Math.floor(t0 / T) * T : t0, life = V[0];
    let m = 0, o = 0;
    M.clear();
    if (HL) {
      // heap number `born` left the source on that beat; a loop holds a whole number of them, and each looks the same every time round
      const per = T > 0 ? Math.max(1, Math.round(beats * T)) : 0, rate = per ? per / T : beats, now = Math.floor(t * rate + 1e-6);
      for (let k = n - 1; k >= 0; k--) {
        const born = now - k, age = t - born / rate, u = age / life0, num = per ? ((born % per) + per) % per : born, i = ((num % LOOKS) + LOOKS) % LOOKS;
        if (u >= 1 || u < 0) continue;
        const lv = full ? 1 : came(t0 - age); if (!(lv > 0.02)) continue;
        m++; go(u * (FAST - (FAST - 1) * u));
        const sw = (Math.sin(i * 2.4 + u * 5) * wob + (HL[(i * LOBES + 1) * 3] > 0 ? 1 : -1) * spread * len * 0.5) * u, R = (sz[0] + (sz[ns - 1] - sz[0]) * Math.sqrt(u)) * (lv === 1 ? 1 : 0.55 + 0.45 * lv), gone = u > 0.74 ? (u - 0.74) / 0.26 : 0, old = u < 0.38 ? 0 : (u - 0.38) / 0.62;
        // (all heaps take the same whole px of the drift at a time, or the seams between two of them open and close as they run)
        const px = Math.round(x + P[0] + P[2] * sw + w * lean * u * u + ux * u * u) + Math.round(vx * t) - Math.round((vx * born) / rate) - FX, py = Math.round(y + P[1] + P[3] * sw + uy * u * u) + Math.round(vy * t) - Math.round((vy * born) / rate) - FY;
        M.body(k, px, py, R * 1.25); HEART[k * 2] = px; HEART[k * 2 + 1] = py; GONE[k] = u;
        for (let j = 0, c = i * LOBES * 3; j < LOBES; j++, c += 3, o += 6) { A[o] = px + HL[c] * R; A[o + 1] = py + HL[c + 1] * R; A[o + 2] = HL[c + 2] * R * (1 - 0.6 * gone) + 0.5; A[o + 3] = -k * 1.5 - (j ? HL[c + 1] * R * 0.3 : 0); A[o + 4] = k; A[o + 5] = old; }
      }
    } else {
      for (let i = 0; i < n; i++) {
        const f = t / life + i / n, u = f - Math.floor(f), lv = full ? 1 : came(t0 - u * life);
        if (!(lv > 0.02)) continue;
        m++; go(u * (FAST - (FAST - 1) * u));
        const sw = (Math.sin(WP[i] + u * 5) * wob + Math.cos(PH[i]) * spread * len) * u, old = u < 0.76 ? 0 : (u - 0.76) / 0.24;          // (it comes apart over the last quarter of its way, and nowhere below)
        const px = Math.round(x + P[0] + P[2] * sw + w * lean * u * u + ux * u * u + vx * u * life) - FX, py = Math.round(y + P[1] + P[3] * sw + uy * u * u + vy * u * life) - FY;
        // it grows through the sizes, then thins from the last of them
        const grown = Math.min(1, u / grow) * (ns - 1), g = Math.min(ns - 2 < 0 ? 0 : ns - 2, grown | 0), r0 = sz[g] + ((sz[Math.min(ns - 1, g + 1)] - sz[g]) * (grown - g)), born = free > 0 ? smooth(u / free) : 1;
        const r = Math.max(r0 * (1 - 0.55 * old * old), rLink) * (lv === 1 ? 1 : 0.55 + 0.45 * lv) * (0.3 + 0.7 * born), side = Math.cos(PH[i] * 3) * r * 0.45;
        M.body(i, px, py, r * 1.35); HEART[i * 2] = px; HEART[i * 2 + 1] = py; GONE[i] = u;
        for (let j = 0, m3 = r > 2.5 ? 3 : 1; j < m3; j++, o += 6) {                      // its middle, and two lobes on it
          A[o] = j === 0 ? px : j === 1 ? px + side : px - side; A[o + 1] = j === 0 ? py : j === 1 ? py + Math.sin(PH[i] * 3) * r * 0.45 : py - r * 0.4; A[o + 2] = j === 0 ? r + 0.3 : j === 1 ? r * 0.7 : r * 0.55;
          A[o + 3] = j === 0 ? 0 : j === 1 ? r * 0.35 : r * 0.2; A[o + 4] = i; A[o + 5] = j ? old : Math.max(old, 1 - born);
        }
      }
      // a joined column keeps a lump on its source, or its foot flips as each new one leaves
      if (!free && (full || (comes.at ? came(t0) : kit.level) > 0.02)) { const r = Math.max(sz[0], rLink); M.body(n, x - FX, y - FY, r * 1.35); HEART[n * 2] = x - FX; HEART[n * 2 + 1] = y - FY; GONE[n] = 0; A[o] = x - FX; A[o + 1] = y - FY; A[o + 2] = r + 0.3; A[o + 3] = 1; A[o + 4] = n; A[o + 5] = 0; o += 6; }
    }
    M.balls(A, o / 6); runs.clear(); alive = m;
    if (M.finish(T > 0 ? t / T : t / 8, ground)) toRuns(M, runs, lay, GONE);
  };
  /** the wind at the source, −1 … 1 of a full one, into V[slot]; held: at second V[4] of a loop (a picture held for some ticks is the one of its first) @param {LiveCtx} ctx @param {number} slot @param {boolean} held */
  const feels = (ctx, slot, held) => {
    const w = q.push ? air : ctx.wind; if (!w) { V[slot] = 0; return; }
    const now = w.time, back = held && now !== undefined; if (back) w.time = V[4];
    if (q.push) { air.sample(x, y, WO); V[slot] = WO[0] / air.full; } else V[slot] = w.at(x, y);
    if (back) w.time = now;
  };
  const X = [0, 0];
  /** the picture of this moment, and where it stands @param {LiveCtx} ctx */
  const show = (ctx) => {
    const T = ctx.v[CLOOP], t0 = ctx.v[CT], t = T > 0 ? t0 - Math.floor(t0 / T) * T : t0;
    if (mass === null || massLoop !== T) build(T);
    const k = Math.floor(t0 * HZ + 1e-6), when = k / HZ;
    if (k !== shown || V[5] !== kit.level) { shown = k; V[5] = kit.level; V[4] = when; if (T > 0) feels(ctx, 3, true); else V[3] = V[2]; picture(false); }
    const was = T > 0 ? when - Math.floor(when / T + 1e-9) * T : when;
    X[0] = FX + at[0] + Math.round(vx * t) - Math.round(vx * was); X[1] = FY + at[1] + Math.round(vy * t) - Math.round(vy * was);
  };
  /** @type {any} */ let air = null;
  /** @type {any} */
  const kit = {
    kind: 'rise', bounds: new Float32Array([bx, by, bw, bh]), count: n, reactive: false, stat,
    /** lumps in the air */ get alive() { return alive; },
    at(/** @type {number} */ u, /** @type {any} */ out) { go(u * (FAST - (FAST - 1) * u)); out[0] = x + at[0] + P[0] + V[2] * lean * u * u + ux * u * u + vx * u * V[0]; out[1] = y + at[1] + P[1] + uy * u * u + vy * u * V[0]; },
    covers(/** @type {number} */ px, /** @type {number} */ py) { const c = Math.floor(px) - X[0], r = Math.floor(py) - X[1]; return mass === null || c < 0 || r < 0 || c >= FW || r >= FH || mass.tone[r * FW + c] < 0 ? 0 : 1 - 0.7 * mass.thin[r * FW + c]; },
    /** @param {number} dt @param {LiveCtx} ctx */
    update(dt, ctx) {
      const T = ctx.v[CLOOP], t = ctx.v[CT], was = kit.now;
      if (V[1] !== T) { V[1] = T; V[0] = T > 0 ? snapPeriod(life0, T) : life0; }
      if (comes.now) kit.level = comes.now(t);
      mem.note(t, kit.level); kit.now = came(t);
      if (q.push && !air) air = airOf(q.push, null, false, UK);
      feels(ctx, 2, false);
      if (held.path) kit.follow(t);
      kit.stirs(ctx, was);
      stat[0] = kit.now > 0 ? (len / V[0]) * dt : 0;
    },
    reset() { mem.clear(); V[2] = 0; kit.level = comes.start; kit.now = 0; alive = 0; stat[0] = stat[1] = 0; },
  };
  meterOf(kit, comes.start);
  if (lay.draw) kit.draw = (/** @type {any} */ b, /** @type {LiveCtx} */ ctx, /** @type {0 | 1} */ pass = 0) => { show(ctx); /** @type {NonNullable<Lay['draw']>} */ (lay.draw)(b, pass, runs, X[0], X[1], HEART); };
  if (lay.drawFx) kit.drawFx = (/** @type {any} */ fx, /** @type {LiveCtx} */ ctx) => { show(ctx); /** @type {NonNullable<Lay['drawFx']>} */ (lay.drawFx)(fx, runs, X[0], X[1]); };
  handOut(kit, held, at, blow, rmax + wob + spread * len, len);
  return onPlane(kit, q.plane, x, y);
}

// ---- a wide column, whose lumps move through it ---------------------------------------------------------------------------------------------------------

/** the four ways it goes, by quarter turns from the right: px per row outward (x, y) · steps it remembers of the wind and of how much came */
const WAYS = [[1, 0], [0, 1], [-1, 0], [0, -1]], PAST = 64;
/** round lumps, one to a cell, in a grid that repeats in both directions @param {number} ni @param {number} nj @param {() => number} rng @param {number} r0 @param {number} r1 radius, cells */
function lattice(ni, nj, rng, r0, r1) {
  const n = ni * nj, L = { ni, nj, x: new Float32Array(n), y: new Float32Array(n), r: new Float32Array(n) };
  for (let k = 0; k < n; k++) { L.x[k] = 0.12 + 0.76 * rng(); L.y[k] = 0.12 + 0.76 * rng(); L.r[k] = r0 + (r1 - r0) * rng(); }
  return L;
}

/** @param {any} h @param {Lay} lay @param {Common} q @param {number} blow */
function column(h, lay, q, blow) {
  const S = q.S, held_ = heldBy(h.from, 'rise'), AX = wayTo(h, held_.at0), X0 = Math.round(held_.at0[0]), Y0 = Math.round(held_.at0[1]), w = Math.max(4, h.w), tall = Math.max(8, AX ? AX.length : Math.round(h.len ?? S.len(90))), spread = h.spread ?? 0.5, dens = h.dens ?? 1;
  const cell = Math.max(3, (typeof h.size === 'number' ? h.size : h.size?.[0]) ?? S.len(12)), speed = Math.max(1, h.speed ?? S.len(15)), hz0 = lay.hz ?? 7.5, lean = (q.wind ?? 1) * LEAN * tall, sway = h.sway ?? S.len(4), seed = instSeed(X0, Y0, q.seed ?? 0), comes = amount(h.level);
  /** outside of a loop each column takes its steps at its own moment, 0..1 of one: ten of them do not draw all their pictures in the same tick. In a loop 0 */
  const LATE = new Float64Array(1);
  /** how far the source has come since what is in each row left it */
  const stays = typeof h.drift === 'number', drag = AX ? 0 : clamp(stays ? h.drift : 1, 0, 1), wake = wakeOf(held_.path, S.px(40)), COME = new Float32Array(tall);
  // where it goes, and the px beside the source its first row stands on; ACROSS: its rows are columns of the screen
  const [WX, WY] = WAYS[AX ? 3 : (((Math.round((h.dir ?? -90) / 90) % 4) + 4) % 4)], ACROSS = WY === 0, bend = h.bend ? h.bend[ACROSS ? 1 : 0] : 0, blown = h.drift && !stays ? h.drift[ACROSS ? 1 : 0] : 0, row0 = ACROSS ? (WX > 0 ? X0 : X0 - 1) : WY > 0 ? Y0 : Y0 - 1, axis = ACROSS ? Y0 : X0;
  // the grid, in the column's own px: columns out from its axis, rows outward from the source
  const half = Math.ceil((w / 2) * (1 + spread) * 1.6) + 2, gw = half * 2 + 1, gh = tall, N0 = gw * gh, big = new Float32Array(N0), fine = new Float32Array(N0), G = new Uint8Array(N0);
  const traits = traitsOf(q, TRAITS), foot = traits.foot.free ? S.len(traits.foot.high) : 0, shaded = traits.inside.shade > 0, worn = shaded || traits.torn, levels = lay.levels ?? 3, bands = lay.bands ?? [{ to: 1e9 }];
  const src = new Float32Array(gw).fill(1), SH = new Int16Array(gh), stat = new Float32Array(2), runs = runsOf(ACROSS && !AX ? lay.keepOff.map((k) => [k[1], k[0], k[3], k[2]]) : lay.keepOff), at = [0, 0], HEART = new Float32Array((Math.ceil(gh / cell) + 1) * 2);
  // which way the light lies in each row of it: across, outward
  const [LX, LY] = toward(q.sun, [-0.6, -0.8]).map((v) => v / Math.hypot(1, 0.55)), LZ = 0.55 / Math.hypot(1, 0.55), GX = new Float32Array(gh), GY = new Float32Array(gh);
  for (let r = 0; r < gh; r++) { const a = AX ? AX[Math.min(AX.length - 1, r)] : ACROSS ? [0, 0, 0, 1] : [0, 0, 1, 0], ox = AX ? a[3] : WX, oy = AX ? -a[2] : WY; GX[r] = LX * a[2] + LY * a[3]; GY[r] = LX * ox + LY * oy; }
  /** the fields of a picture that wears the traits */ const E = worn ? { own: new Float32Array(N0), sub: new Float32Array(N0), mask: new Uint8Array(N0), dens: new Float32Array(N0), way: new Float32Array(N0), light: new Float32Array(N0), calm: new Float32Array(N0), thin: new Float32Array(N0), tmp: new Float32Array(N0), tone: new Int8Array(N0), next: new Int8Array(N0), votes: new Uint32Array(8) } : null;
  /** @type {ReturnType<typeof createSoftFinish> | null} */ let finish = null;
  // what a step was made with: how much came and the wind, the last PAST steps (a loop: of the whole loop)
  let WIND = new Float32Array(PAST), FEED = new Float32Array(PAST).fill(1), [L1, L2, air] = /** @type {any[]} */ ([null, null, null]);
  let N = 0, climb = 1, cv1 = cell, cv2 = cell / 2, held = -1, loopT = -1, first = true, wave = 1, pulse = 0, whole = false;
  const PUFF = new Float32Array(6), HZ = new Float64Array([hz0]), WO = new Float32Array(2), far = !!q.plane;

  /** the lattices for this loop length: they climb a whole number of px a step and a whole number of times through themselves a loop @param {LiveCtx} ctx */
  function build(ctx) {
    const rng = makeRng(seed), t = ctx.v[CLOOP];
    loopT = t > 0 ? t : 0; air = airOf(q.push, ctx.wind, far, S.k); held = -1; first = true;
    HZ[0] = stepRate(hz0, loopT); N = t > 0 ? Math.max(2, Math.round(t * HZ[0])) : 0; if (N) HZ[0] = N / t; climb = Math.max(1, Math.round(speed / HZ[0]));
    const way = N ? climb * N : cell * 16, m1 = Math.max(3, Math.round(way / cell)), m2 = Math.max(3, Math.round((way * 1.5) / (cell / 2))), across = Math.ceil(gw / cell) + 3;
    cv1 = way / m1; cv2 = (way * 1.5) / m2; wave = N ? Math.max(1, Math.round(t / 5)) : 0; pulse = h.beats > 0 ? (N ? Math.max(1, Math.round(h.beats * t)) / t : h.beats) : 0;
    L1 = lattice(across, m1, rng, 0.62, 0.98); L2 = lattice(across * 2, m2, rng, 0.55, 0.95);
    for (let k = 0; k < 6; k++) PUFF[k] = 0.72 + 0.5 * rng();
    const len = N || PAST;
    if (WIND.length !== len) { WIND = new Float32Array(len); FEED = new Float32Array(len); }
    FEED.fill(N ? 1 : comes.start); LATE[0] = N ? 0 : (seed % 1024) / 1024;
    if (worn) finish = createSoftFinish(gw, gh, { edge: traits.edge, inside: traits.inside, foot: traits.foot, wind: [0, speed], every: loopT || 8, seed: seed + 5, unit: q.unit });
    if (N && air) {
      // the column answers the wind with some lag of its own: the same wind, smoothed over half a second, round the loop until it repeats
      const was = air.time, raw = Float32Array.from({ length: N }, (_, k) => { air.time = (k / N) * t; return blowing(); });
      air.time = was; let v = 0;
      for (let k = 0; k < N * 4; k++) { v += (raw[k % N] - v) * give(); WIND[k % N] = v; }
    } else WIND.fill(air ? blowing() : 0);
    if (finish) { whole = true; cast(0); whole = false; }                  // (its shares are measured on this picture, in full, whenever it is first shown)
  }
  /** the sideways wind at the source, -1..1 of its strength */
  const blowing = () => { if (AX) air.sample(AX[AX.length >> 1][0], AX[AX.length >> 1][1], WO); else air.sample(X0 + WX * (tall >> 1), Y0 + WY * (tall >> 1), WO); const v = WO[0] / air.full; return v > 1.3 ? 1.3 : v < -1.3 ? -1.3 : v; };
  /** the share of a change of wind the column takes in one step */
  const give = () => 1 - Math.exp(-1 / (HZ[0] * 0.5));

  /** the cones of the lumps of L over the grid, the highest one at each px, scrolled up by `up` px; own: how far that one faces the light there
   *  @param {any} L @param {Float32Array} out @param {number} cx px of a cell @param {number} cy @param {number} up @param {Float32Array | null} own */
  const splat = (L, out, cx, cy, up, own) => {
    out.fill(0); if (own) own.fill(0);
    const { ni, nj } = L, j0 = Math.floor(-up / cy) - 1, j1 = Math.ceil((gh - up) / cy) + 1;
    for (let j = j0; j <= j1; j++) for (let i = -1; i <= Math.ceil(gw / cx); i++) {
      const k = (((j % nj) + nj) % nj) * ni + (((i % ni) + ni) % ni), r = L.r[k] * cx, x = (i + L.x[k]) * cx, y = (j + L.y[k]) * cy + up, inv = 1 / r;
      const ya = Math.max(0, Math.ceil(y - r)), yb = Math.min(gh - 1, Math.floor(y + r)), xa = Math.max(0, Math.ceil(x - r)), xb = Math.min(gw - 1, Math.floor(x + r));
      for (let b = ya; b <= yb; b++) { const dy = (b - y) * inv, o0 = b * gw; for (let a = xa; a <= xb; a++) { const dx = (a - x) * inv, d = 1 - Math.sqrt(dx * dx + dy * dy); if (d > out[o0 + a]) { out[o0 + a] = d; if (own) own[o0 + a] = dx * GX[b] + dy * GY[b]; } } }
    }
  };
  /** how much was given at step k − back, and what the caller says of the second it was @param {number} k @param {number} r */
  const FE = new Float64Array(1), fed = (k, r) => {
    if (whole) { FE[0] = 1; return; }
    const m = FEED.length, bf = Math.min(m - 2, r / climb), jf = Math.floor(bf), tb = (k - LATE[0]) / HZ[0] - r / (climb * HZ[0]);
    let feed = FEED[(((k - jf) % m) + m) % m] * (1 - bf + jf) + FEED[(((k - jf - 1) % m) + m) % m] * (bf - jf);
    if (comes.at) feed *= comes.at(N ? tb - Math.floor(tb / loopT) * loopT : tb, loopT);
    if (N) feed *= kit.level;
    if (pulse > 0) { const c = 0.5 + 0.5 * Math.cos(TAU * tb * pulse); feed *= 0.25 + 1.5 * c * c; }
    FE[0] = feed;
  };

  /** nothing is in the air, and that has been drawn */
  let clear = false;
  /** the whole column at held step k: tones into G, then runs @param {number} k */
  function cast(k) {
    // a source that is shut, once the last of it has gone: no picture to work out
    let some = whole; for (let r = 0; r < gh && !some; r++) { fed(k, r); some = FE[0] > 0.01; }
    if (!some) { if (!clear) { G.fill(0); if (E) E.mask.fill(0); if (MAP) MAP.grid.fill(0); runs.clear(); clear = true; } return; }
    clear = false;
    const up = k * climb, lagW = (1.1 * HZ[0]) / tall;
    splat(L1, big, cell, cv1, N ? up % (climb * N) : up % (cv1 * L1.nj), E && E.own); splat(L2, fine, cell / 2, cv2, (up * 1.5) % (cv2 * L2.nj), E && E.sub);
    const period = N ? climb * N : 180, turn = N ? (k / N) * wave * TAU : (k / HZ[0]) * 1.2;
    wake.Q[2] = 1 / (climb * HZ[0]); wake.Q[3] = (k - LATE[0]) / HZ[0]; wake.Q[4] = loopT;
    const moved = drag > 0 && !whole && wake.rows(COME, gh, ACROSS ? 1 : 0);
    G.fill(0); if (E) E.mask.fill(0);
    for (let r = 0; r < gh; r++) {
      // the wind of r x lagW steps ago and what the source gave when this row left it, straight between steps: no row differs from the next by a jump
      const hh = r / tall, m = WIND.length, bw = Math.min(m - 2, r * lagW), iw = Math.floor(bw);
      const g = WIND[(((k - iw) % m) + m) % m] * (1 - bw + iw) + WIND[(((k - iw - 1) % m) + m) % m] * (bw - iw), gp = Math.abs(g) > 0.45 ? (Math.abs(g) - 0.45) / 0.55 : 0, o0 = r * gw;
      SH[r] = Math.round((ACROSS ? 0 : lean * Math.pow(hh, 1.3) * g * (AX && r < AX.length ? AX[r][2] : 1)) + bend * Math.pow(hh, 1.6) + (blown * r) / (climb * HZ[0]) + sway * (0.35 + 0.65 * hh) * 0.75 * (Math.sin(turn - hh * 2.4) + 0.3 * Math.sin(2 * turn - hh * 4.1 + 1.3)));
      // (no flatter than two px aside for one up, or a mass of rows would come apart; what leans is as thick as what stands, so its rows are longer)
      let thick = 1;
      if (moved) { const lies = r ? drag * Math.abs(clamp(COME[r], -2 * r, 2 * r) - clamp(COME[r - 1], 2 - 2 * r, 2 * r - 2)) : 0; thick = Math.min(1.6, Math.sqrt(1 + lies * lies)); SH[r] -= Math.round(drag * clamp(COME[r], -2 * r, 2 * r)); }
      fed(k, r); const feed = FE[0];
      if (feed <= 0.01) continue;
      if (h.along && (r === 0 || h.along.length > 1)) { const tb = (k - LATE[0]) / HZ[0] - r / (climb * HZ[0]); for (let c = 0; c < gw; c++) { const u = (c - half + w / 2) / w; src[c] = Math.max(0, h.along(u < 0 ? 0 : u > 1 ? 1 : u, N ? tb - Math.floor(tb / loopT) * loopT : tb)); } }
      const p = ((((up - r) % period) + period) % period) / period * 6, pi = Math.floor(p) % 6, puff = PUFF[pi] + (PUFF[(pi + 1) % 6] - PUFF[pi]) * smooth(p - Math.floor(p));
      const born = foot > 0 ? smooth((r + 0.5) / foot) : 1, wide = (w / 2) * thick * (1 + spread * smooth(hh * 1.5)) * (0.9 + 0.1 * feed) * (0.55 + 0.45 * born), down = g >= 0 ? 1 : -1;
      const s = dens * (1.25 - 0.85 * hh) * smooth((1 - hh) / 0.14) * smooth((r + 2) / 6) * feed * (1 - 0.45 * gp * smooth((hh - 0.3) / 0.5)) * puff * born;
      const iR = 1 / (wide * (1 + (down > 0 ? 0.5 : -0.28) * gp * hh)), iL = 1 / (wide * (1 + (down < 0 ? 0.5 : -0.28) * gp * hh));
      for (let c = 0; c < gw; c++) {
        const dx = c - half, e0 = dx < 0 ? 1 + dx * iL : 1 - dx * iR;
        if (e0 <= 0) continue;
        const from = Math.round(half + (dx * (w / 2)) / wide), given = hh < 0.5 ? src[from < 0 ? 0 : from >= gw ? gw - 1 : from] * (1 - hh * 2) + hh * 2 : 1;     // (what the source gives, evened out on the way up)
        const i = o0 + c, b = 0.84 * big[i] + 0.16 * fine[i], f = (e0 > 0.6 ? 1 : e0 / 0.6) * s * given - (0.34 + 0.42 * (1 - e0)) * (1 - b);
        if (f <= 0.02) continue;
        const hb = hh - (0.17 * (b - 0.5) * 90) / tall;
        if (E === null) { let bi = 0; if (lay.thins) while (hb >= bands[bi].to) bi++; G[i] = 1 + stepOf(f > 0.46 ? 3 : f > 0.22 ? 2 : 1, bi, 2); continue; }
        // the light of the whole body, and with the lumps on it; how near it is to being gone
        const side = clamp(dx / wide, -1, 1), form = side * GX[r] + Math.sqrt(1 - side * side) * LZ;
        E.mask[i] = 1; E.dens[i] = f; E.way[i] = hb; E.thin[i] = clamp(((0.6 - f) / 0.6) * Math.min(1, hh * 1.6));
        E.calm[i] = 0.42 + 0.5 * form + 0.3 * E.own[i] + 0.12 * (hh - 0.5); E.light[i] = 0.4 + 0.26 * form + 0.3 * E.own[i] + 0.12 * E.sub[i] - 0.3 * (1 - b) + 0.1 * (hh - 0.5);
      }
    }
    if (E !== null) wear(k);
    runs.clear();
    for (let i = 0; i * 2 < HEART.length; i++) { const r = Math.min(gh - 1, Math.round((i + 0.5) * cell)), a = AX ? AX[Math.min(AX.length - 1, r)] : null; HEART[i * 2] = a ? a[0] + a[2] * SH[r] : ACROSS ? row0 + WX * r : axis + SH[r]; HEART[i * 2 + 1] = a ? a[1] + a[3] * SH[r] : ACROSS ? axis + SH[r] : row0 + WY * r; }
    if (MAP) {
      // on a way of its own: every px of the box takes the tone of its place in the column
      const { px, row, col, bx, by, bw, bh, grid, of } = MAP;
      grid.fill(0);
      for (let i = 0; i < px.length; i++) { const r = row[i], c = col[i] - SH[r] + half; if (c >= 0 && c < gw) { grid[px[i]] = G[r * gw + c]; of[px[i]] = Math.floor(r / cell); } }
      tidy(grid, bw, bh);
      for (let r = 0; r < bh; r++) for (let c = 0, i = r * bw; c < bw;) { const id = grid[i + c], o = lay.thins ? 0 : of[i + c]; let e = c + 1; while (e < bw && grid[i + e] === id && (lay.thins || of[i + e] === o)) e++; if (id) runs.add(bx + c, by + r, e - c, id - 1, o); c = e; }
      return;
    }
    tidy(G, gw, gh);
    for (let r = 0; r < gh; r++) {
      const y = row0 + (WX + WY) * r, x0 = axis - half + SH[r], o0 = r * gw, o = lay.thins ? 0 : Math.floor(r / cell);
      for (let c = 0; c < gw;) {
        const id = G[o0 + c]; let e = c + 1;
        while (e < gw && G[o0 + e] === id) e++;
        if (id) runs.add(x0 + c, y, e - c, id - 1, ACROSS ? -1 - o : o);
        c = e;
      }
    }
  }
  /** what a px is drawn as: by its thickness 1 … 3, less what its shade takes (tone 0 deep, 1 shade, 2 and more lit), in band bi of its way @param {number} thick @param {number} bi @param {number} tone */
  const stepOf = (thick, bi, tone) => {
    const lv = thick > levels ? levels : thick;
    if (!lay.thins) return shaded ? tone : lv;
    const d = lv - (tone > 1 ? 0 : tone === 1 ? 1 : 2); return bi * 3 + (d < 1 ? 1 : d) - 1;
  };
  /** the traits, on the fields of this step @param {number} k */
  function wear(k) {
    const { mask, dens: D, way, light, calm, thin, tmp, tone, next, votes } = /** @type {NonNullable<typeof E>} */ (E), F = /** @type {NonNullable<typeof finish>} */ (finish), u = N ? k / N : k / (HZ[0] * 8);
    if (shaded) { evenOut(calm, next_, mask, gw, gh, Math.max(1, Math.round(cell * 0.4)), tmp); calm.set(next_); }
    F.edge(mask, u, CARRY, thin);
    if (shaded) { F.inside(mask, light, calm, tone); settleTones(tone, next, gw, gh, F.tones, votes); settleTones(tone, next, gw, gh, F.tones, votes); }
    if (traits.stands && !foot && !AX && WY < 0) {                     // along the row it leaves from: there the grid stands on its head
      const M = Uint8Array.from(mask, (_, i) => mask[(gh - 1 - Math.floor(i / gw)) * gw + (i % gw)]), T = new Int8Array(N0).fill(-2); F.foot(M, T, () => gh - 1, u);
      for (let i = 0; i < N0; i++) if (T[i] !== -2) { const j = (gh - 1 - Math.floor(i / gw)) * gw + (i % gw); if (!mask[j]) { D[j] = 0.5; way[j] = 0; } mask[j] = 1; tone[j] = T[i]; }
    }
    for (let i = 0; i < N0; i++) if (mask[i]) { let bi = 0; if (lay.thins) while (way[i] >= bands[bi].to) bi++; G[i] = 1 + stepOf(D[i] > 0.46 ? 3 : D[i] > 0.22 ? 2 : 1, bi, shaded ? tone[i] : 2); }
  }
  const next_ = new Float32Array(E ? N0 : 0), CARRY = E ? [E.light, E.calm, E.dens, E.way, E.thin] : [];
  /** no px stands alone: one between two others along a row, or over and under its own tone, takes a neighbour's @param {Uint8Array} A @param {number} gx its size @param {number} gy */
  const tidy = (A, gx, gy) => {
    for (let r = 0; r < gy; r++) for (let i = r * gx + 1, e = r * gx + gx - 1; i < e; i++) { const a = A[i - 1], b = A[i + 1]; if (A[i] !== a && A[i] !== b) A[i] = a < b ? a : b; }
    for (let r = 1; r + 1 < gy; r++) for (let i = r * gx + 1, e = r * gx + gx - 1; i < e; i++) {
      const a = A[i - gx], b = A[i + gx], v = A[i];
      if (v !== a && v !== b && A[i - 1] !== v && A[i + 1] !== v) A[i] = a < b ? a : b;
    }
  };
  const thick = (/** @type {number} */ v) => (v ? (lay.thins ? (((v - 1) % 3) + 1) / levels : 1) : 0);

  /** @type {any} */
  const kit = {
    kind: 'rise', bounds: new Float32Array(4), count: 1, reactive: false, stat,
    at(/** @type {number} */ u, /** @type {any} */ out) { const r = clamp(Math.round(u * (gh - 1)), 0, gh - 1), a = AX ? AX[Math.min(AX.length - 1, r)] : null; out[0] = at[0] + (a ? a[0] + a[2] * SH[r] : ACROSS ? row0 + WX * r : axis + SH[r]); out[1] = at[1] + (a ? a[1] + a[3] * SH[r] : ACROSS ? axis + SH[r] : row0 + WY * r); },
    covers(/** @type {number} */ x, /** @type {number} */ y) {
      x = Math.floor(x) - at[0]; y = Math.floor(y) - at[1];
      if (MAP) { const c = x - MAP.bx, r = y - MAP.by; return c < 0 || r < 0 || c >= MAP.bw || r >= MAP.bh ? 0 : thick(MAP.grid[r * MAP.bw + c]); }
      const r = ((ACROSS ? x : y) - row0) * (WX + WY); if (r < 0 || r >= gh) return 0;
      const c = (ACROSS ? y : x) - axis + half - SH[r]; return c < 0 || c >= gw ? 0 : thick(G[r * gw + c]);
    },
    /** @param {LiveCtx} ctx */
    attach(ctx) { build(ctx); kit.update(0, ctx); },
    /** @param {number} dt @param {LiveCtx} ctx */
    update(dt, ctx) {
      if (Math.max(0, ctx.v[CLOOP]) !== loopT || (q.push ?? ctx.wind) !== (air ? air.src : ctx.wind)) build(ctx);
      const t = ctx.v[CT], u = N ? t - Math.floor(t / loopT) * loopT : t, k = N ? Math.min(N - 1, Math.floor(u * HZ[0] + 1e-6)) : Math.floor(u * HZ[0] + LATE[0] + 1e-6), was = kit.now;
      if (comes.now) kit.level = comes.now(t);
      kit.now = comes.at ? (kit.level > 0 ? comes.at(u, loopT) : 0) : kit.level;
      if (held_.path) kit.follow(t);
      wake.Q[0] = at[0]; wake.Q[1] = at[1]; wake.put();
      kit.stirs(ctx, was);
      if (k === held) { stat[0] = 0; return; }
      if (!N) {
        // a game: the steps gone by since the last one take what the source gives now
        const from = first || k < held || k - held > PAST ? k - PAST + 1 : held + 1, g = air ? blowing() : 0, s = Math.max(0, kit.level);
        for (let j = from; j <= k; j++) { const i = ((j % PAST) + PAST) % PAST; WIND[i] = first ? g : WIND[(i + PAST - 1) % PAST] + (g - WIND[(i + PAST - 1) % PAST]) * give(); FEED[i] = s; }
        first = false;
      }
      held = k; cast(k); stat[0] = climb;
    },
    reset() { held = -1; first = true; wake.reset(); kit.level = comes.start; kit.now = 0; runs.clear(); stat[0] = stat[1] = 0; if (!N) FEED.fill(comes.start); },
  };
  meterOf(kit, comes.start);
  if (lay.draw) kit.draw = (/** @type {any} */ b, /** @type {LiveCtx} */ _ctx, /** @type {0 | 1} */ pass = 0) => { if (runs.n && !(N && !(kit.level > 0))) /** @type {NonNullable<Lay['draw']>} */ (lay.draw)(b, pass, runs, at[0], at[1], HEART); };
  if (lay.drawFx) kit.drawFx = (/** @type {any} */ fx) => { if (runs.n && !(N && !(kit.level > 0))) /** @type {NonNullable<Lay['drawFx']>} */ (lay.drawFx)(fx, runs, at[0], at[1]); };
  // on a way of its own: which row and column of the grid each px of its box asks, looked up once
  const MAP = AX ? (() => {
    const m = half + Math.ceil(Math.abs(lean) * 1.5 + sway * 1.3 + Math.abs(bend)), xs = AX.map((p) => p[0]), ys = AX.map((p) => p[1]);
    const bx = Math.floor(Math.min(...xs)) - m, by = Math.floor(Math.min(...ys)) - m, bw = Math.ceil(Math.max(...xs)) + m - bx, bh = Math.ceil(Math.max(...ys)) + m - by;
    /** @type {number[]} */ const px = [], row = [], col = [];
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const u = bx + x + 0.5, v = by + y + 0.5; let best = (m + 1) * (m + 1), k = -1;
      for (let i = 0; i < AX.length; i++) { const d = (u - AX[i][0]) ** 2 + (v - AX[i][1]) ** 2; if (d < best) { best = d; k = i; } }
      if (k < 0) continue;
      const [ax, ay, nx, ny] = AX[k], out = (u - ax) * ny - (v - ay) * nx;                       // px on along the line from there: past an end is no part of it
      if ((k === 0 && out < -0.75) || (k === AX.length - 1 && out > 0.75)) continue;
      px.push(y * bw + x); row.push(k); col.push(Math.floor((u - ax) * nx + (v - ay) * ny + 1e-6));
    }
    return { px: Int32Array.from(px), row: Int16Array.from(row), col: Int16Array.from(col), bx, by, bw, bh, grid: new Uint8Array(bw * bh), of: new Uint8Array(bw * bh) };
  })() : null;
  // the box it stays in: its widest, as far aside as the wind, its own swing, its bend and its drift take it
  const off = half + (ACROSS ? 0 : Math.abs(lean) * 1.5) + sway * 1.3 + Math.abs(bend) + Math.abs(blown) * (tall / speed), a0 = axis - off, r0 = WX + WY > 0 ? row0 : row0 - tall + 1;
  kit.bounds.set(MAP ? [MAP.bx, MAP.by, MAP.bw, MAP.bh] : ACROSS ? [r0, a0, tall + 1, off * 2] : [a0, r0, off * 2, tall + 1]);
  handOut(kit, held_, at, blow, (w / 2) * (1 + spread), tall);
  return onPlane(kit, q.plane, X0, Y0);
}
