// @ts-check
// lobes/shared — what the ways and the painters of lobes.js have in common: where the light comes from, the three traits, the tones a mass is cut
// into, runs of one tone, a line one goes along. A page does not import it; a way of your own does.

import { levelOf, pathOf, pushOf } from '../core/plugs.js';
import { makeStyle } from '../gfx/batch.js';
import { PLAY_Z_MAX, Z } from '../gfx/depth.js';
import { D_BODY, DSTRIDE } from '../live/core.js';
import { bandTilt } from '../paint/surface.js';
import { softRow, SOFT_EDGES, SOFT_FEET, SOFT_INSIDES } from '../paint/soft-traits.js';

/** @typedef {import('../paint/soft-traits.js').SoftEdge} SoftEdge @typedef {import('../paint/soft-traits.js').SoftInside} SoftInside @typedef {import('../paint/soft-traits.js').SoftFoot} SoftFoot
 * What createLobes hands to a way: the options common to all of them.
 * @typedef {{ S: import('../core/scale.js').Scale, look: any, colors: ArrayLike<number>, edge?: any, inside?: any, foot?: any, sun?: any, wind?: number, push?: any,
 *   z?: number, front?: number, plane?: any, seed?: number, unit?: any }} Common
 * … and what paintLobes hands to a form.
 * @typedef {{ S: import('../core/scale.js').Scale, box: ArrayLike<number>, colors: ArrayLike<number>, sun?: any, edge?: any, inside?: any, foot?: any, seed?: number, unit?: any,
 *   depth?: import('../gfx/depth.js').DepthModel }} Painted */

export const TAU = Math.PI * 2;
export const clamp = (/** @type {number} */ v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (/** @type {number} */ v) => { const u = v <= 0 ? 0 : v >= 1 ? 1 : v; return u * u * (3 - 2 * u); };

/** The unit way toward the light, from env.sun or the direction the light travels. @param {any} sun @param {ArrayLike<number>} usual toward it when there is none @returns {[number, number]} */
export function toward(sun, usual) {
  const d = sun ? sun.dir ?? (sun.length >= 2 ? sun : null) : null, x = d ? -d[0] : usual[0], y = d ? -d[1] : usual[1], l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

const same = (/** @type {any} */ a, /** @type {any} */ b) => Object.keys(b).every((k) => (typeof b[k] === 'object' ? Array.from(b[k]).every((v, i) => a[k]?.[i] === v) : a[k] === b[k]));
/**
 * The three traits of a mass, each a row of paint/soft-traits.js, by its name or in numbers; what the caller leaves out is the way's own.
 * @param {{ edge?: any, inside?: any, foot?: any }} q @param {{ edge?: any, inside?: any, foot?: any }} [usual] of the way (round, whole, none)
 * @returns {{ edge: SoftEdge, inside: SoftInside, foot: SoftFoot, torn: boolean, shared: boolean, stands: boolean }}
 *   torn: the edge does something · shared: the inside is cut by shares (`whole` leaves it to the way) · stands: it has a foot
 */
export function traitsOf(q, usual = {}) {
  const edge = softRow(SOFT_EDGES, q.edge ?? usual.edge ?? 'round', 'edge'), inside = softRow(SOFT_INSIDES, q.inside ?? usual.inside ?? 'whole', 'inside'), foot = softRow(SOFT_FEET, q.foot ?? usual.foot ?? 'none', 'foot');
  return { edge, inside, foot, torn: edge.tear > 0 || (edge.open ?? 0) > 0, shared: !same(inside, SOFT_INSIDES.whole), stands: foot.high > 0 };
}

/**
 * The tones a mass is painted in, deep shade → crown: colour, key-shade byte, normal along the light (`along`) and up (`up`). Behind the play plane its shade
 * is the key-shade byte and a normal that looks up; in the play band that byte blocks light, so there it is in the colour and a normal turned away.
 * @param {{ colors: ArrayLike<number>, inside: SoftInside, z?: number }} o @returns {{ hex: number, occ: number, along: number, up: number }[]}
 */
export function tonesOf(o) {
  const tilt = bandTilt(5), ramp = Array.from(o.colors), last = ramp.length - 1, out = (o.z ?? 1) > PLAY_Z_MAX
    ? [{ hex: ramp[last], occ: 255, along: 0, up: tilt[3] }, { hex: ramp[Math.min(1, last)], occ: 255, along: 0, up: tilt[1] }]
    : [{ hex: ramp[last], occ: 0, along: -0.88, up: 0 }, { hex: ramp[Math.min(1, last)], occ: 0, along: tilt[4], up: 0 }];
  // the lit ones, from the band that just takes the key to its crown
  const steps = o.inside.steps > 3 ? [3, 2, 1, 0] : o.inside.steps > 2 ? [3, 2, 0] : [2, 0];
  for (let k = 0; k < steps.length; k++) out.push({ hex: ramp[k === 0 && o.inside.steps > 3 ? Math.min(1, last) : 0], occ: 0, along: tilt[steps[k]], up: 0 });
  return out;
}

/** Refuse what every way takes but this one has no use for: an option that does nothing is told, as a misspelt one is. @param {string} who @param {any} q @param {string} names */
export function noUse(who, q, names) {
  for (const k of names.split(' ')) if (q[k] !== undefined) throw new Error(`createLobes: ${who}() has no use for \`${k}\``);
}

/** Refuse `front` where the px have a depth and no pass. @param {any} q @param {string} [what] */
export function noFront(q, what = 'what one looks through') {
  if (q.front !== undefined) throw new Error(`createLobes: ${what} takes no \`front\`: say its depth, z (0: over everything)`);
}

// ---- runs of one tone ------------------------------------------------------------------------------------------------------------------------------

/** numbers of a run: x, y, px, tone, the lump it takes its light from (below 0: the run goes down, x and y have changed places, and it is lump −1 − n) */
export const RUN = 5;
/**
 * @typedef {{ data: Int16Array, n: number, clear: () => void, add: (x: number, y: number, len: number, tone: number, of: number) => void }} Runs
 * How a look draws the runs a way hands it. thins: its tones say how thick the mass is (1 thin … `levels` dense, by band of the way), else how lit.
 * @typedef {{ hz?: number, keepOff: ReadonlyArray<ArrayLike<number>>, thins: boolean, levels?: number, bands?: ReadonlyArray<{ to: number }>, pass0?: number,
 *   draw?: (b: any, pass: 0 | 1, runs: Runs, X: number, Y: number, heart: ArrayLike<number>) => void, drawFx?: (fx: any, runs: Runs, X: number, Y: number) => void }} Lay */

/** The colours of a lit mass by tone: 0 its deep shade, 1 the calm rest, then the lit part, from the tone of the rest up. @param {ArrayLike<number>} colors thin → dense @returns {Int32Array} */
export const litTones = (colors) => {
  const n = colors.length;
  return Int32Array.from({ length: 8 }, (_, k) => colors[k === 0 ? n - 1 : k === 1 ? Math.min(n - 1, Math.max(1, n - 2)) : Math.max(0, n - k - (n > 3 ? 1 : 0))]);
};

/**
 * @typedef {{ x: number, y: number, w: number, h: number, tone: number, color: number, lump: number, cx: number, cy: number }} Patch   px of one tone in a row (or in a column): tone 0 deep
 *   shade, 1 the calm rest, 2 … the lit part · color that tone's of `colors` · lump the number of the lump they belong to, cx, cy its middle
 * A look that is a drawing of the caller's: draw(b, m) for every patch, in place of solid(). m is one record, used again.
 * @param {(b: any, m: Patch) => void} draw
 */
export const drawnBy = (draw) => ({
  name: 'yours',
  lays(/** @type {any} */ _own, /** @type {Common} */ q) {
    const tones = litTones(q.colors), ST = makeStyle({ z: q.z || Z.PROP - 0.02, occ: 0, emis: 0 }), pass0 = (q.front ?? 0) >= 0.5 ? 1 : 0, M = /** @type {Patch} */ ({ x: 0, y: 0, w: 1, h: 1, tone: 0, color: 0, lump: 0, cx: 0, cy: 0 });
    return /** @type {Lay} */ ({
      keepOff: [], thins: false,
      draw(b, pass, runs, X, Y, heart) {
        if (pass !== pass0) return;
        b.style(ST);
        const a = runs.data;
        for (let r = 0, s = 0; r < runs.n; r++, s += RUN) {
          const down = a[s + 4] < 0, i = down ? -a[s + 4] - 1 : a[s + 4];
          M.x = X + a[s + (down ? 1 : 0)]; M.y = Y + a[s + (down ? 0 : 1)]; M.w = down ? 1 : a[s + 2]; M.h = down ? a[s + 2] : 1;
          M.tone = a[s + 3]; M.color = tones[M.tone]; M.lump = i; M.cx = X + heart[i * 2]; M.cy = Y + heart[i * 2 + 1];
          draw(b, M);
        }
      },
    });
  },
});

/** A list of runs that grows to its size once. A run that crosses a place of `keep` is cut there. @param {ReadonlyArray<ArrayLike<number>>} [keep] [x, y, w, h] @returns {Runs} */
export function runsOf(keep = []) {
  const push = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ len, /** @type {number} */ tone, /** @type {number} */ of, /** @type {number} */ from) => {
    for (let k = from; k < keep.length; k++) {
      const q = keep[k];
      if (y < q[1] || y >= q[1] + q[3] || x + len <= q[0] || x >= q[0] + q[2]) continue;
      if (x < q[0]) push(x, y, q[0] - x, tone, of, k + 1);
      if (x + len > q[0] + q[2]) push(q[0] + q[2], y, x + len - q[0] - q[2], tone, of, k + 1);
      return;
    }
    if ((R.n + 1) * RUN > R.data.length) { const g = new Int16Array(R.data.length * 2); g.set(R.data); R.data = g; }
    const s = R.n++ * RUN, a = R.data; a[s] = x; a[s + 1] = y; a[s + 2] = len; a[s + 3] = tone; a[s + 4] = of;
  };
  /** @type {Runs} */
  const R = { data: new Int16Array(1024 * RUN), n: 0, clear() { R.n = 0; }, add(x, y, len, tone, of) { push(x, y, len, tone, of, 0); } };
  return R;
}

// ---- where it is, and the air it feels ----------------------------------------------------------------------------------------------------------------

/** a curve through points, one place a px of its length, half a px from its start: x, y and the unit way to its side (up: to the right) @param {ArrayLike<ArrayLike<number>>} pts @returns {number[][]} */
export function axisOf(pts) {
  const at = (/** @type {number} */ i, /** @type {0 | 1} */ a) => pts[i < 0 ? 0 : i >= pts.length ? pts.length - 1 : i][a], out = [], q = [at(0, 0), at(0, 1)];
  let left = 0.5;
  for (let i = 0; i + 1 < pts.length; i++) for (let k = 1; k <= 64; k++) {
    const s = k / 64, [x, y] = [0, 1].map((a) => { const A = at(i - 1, /** @type {0 | 1} */ (a)), B = at(i, /** @type {0 | 1} */ (a)), C = at(i + 1, /** @type {0 | 1} */ (a)), D = at(i + 2, /** @type {0 | 1} */ (a)); return B + 0.5 * s * (C - A + s * (2 * A - 5 * B + 4 * C - D + s * (3 * B - A - 3 * C + D))); });
    const dx = x - q[0], dy = y - q[1], d = Math.hypot(dx, dy); if (d < 1e-6) continue;
    for (; left <= d; left++) out.push([q[0] + (dx * left) / d, q[1] + (dy * left) / d, -dy / d, dx / d]);
    left -= d; q[0] = x; q[1] = y;
  }
  return out;
}

/** What a source is held by: a place that stays, or one that is asked again at every step (`path`); at0: where it is at the start. @param {any} src @param {string} who @returns {{ at0: number[], path: import('../core/plugs.js').Path | null }} */
export function heldBy(src, who) {
  if (src && typeof src !== 'function' && typeof src.length === 'number') { if (!(Number.isFinite(src[0]) && Number.isFinite(src[1]))) throw new Error(`${who}: from is a place [x, y], or what moves: a path, a mover`); return { at0: [src[0], src[1]], path: null }; }
  if (!src) throw new Error(`${who}: needs from: [x, y], or what moves: a path, a mover`);
  const path = pathOf(src), at0 = [0, 0];
  path(0, at0);
  return { at0, path };
}

/** ticks of its way that are kept of a source that moves: ten seconds */
const WAY = 600;
/**
 * The way a source has come: what has left it stays where it was. A path that is a function of the second is asked for those seconds, so a loop closes and a jump to t shows
 * what playing shows. Of what moves by itself, or by moveTo, the last ten seconds are kept, in a game; in a loop such a one takes along what it gave.
 * @param {import('../core/plugs.js').Path | null} path @param {number} leap px in one tick that are no way it went: it was put somewhere else
 */
export function wakeOf(path, leap) {
  const own = path && !(/** @type {any} */ (path).now) ? path : null, K = [new Float32Array(WAY), new Float32Array(WAY)], P = new Float64Array(2), Q = new Float64Array(5);
  let tick = -1;
  return {
    /** what the calls below read, in slots (a float handed to a call is a heap number): x, y now · seconds a row · second t of a loop of T s (0: a game) */ Q,
    /** it is at Q[0], Q[1] now: every tick */
    put() {
      if (own) return;
      const x = Q[0], y = Q[1];
      if (tick < 0) { K[0].fill(x); K[1].fill(y); tick = 0; return; }
      const i = tick % WAY, dx = x - K[0][i], dy = y - K[1][i], j = ++tick % WAY;
      if (dx * dx + dy * dy > leap * leap) for (let k = 0; k < WAY; k++) { K[0][k] += dx; K[1][k] += dy; }
      K[0][j] = x; K[1][j] = y;
    },
    /**
     * px it has come along the axis (0 across, 1 down) since what is in row r now left it, Q[2] s a row, at second Q[3] of a loop of Q[4] s → out[0 … n − 1].
     * @param {Float32Array} out @param {number} n @param {0 | 1} axis @returns {boolean} false: it has not moved
     */
    rows(out, n, axis) {
      const per = Q[2], T = Q[4];
      let moved = false;
      if (own) {
        // (every fourth row, and straight between them)
        own(Q[3], P); const now = P[axis]; let last = 0;
        for (let r = 0; r < n; r += 4) {
          let s = Q[3] - Math.min(r + 4, n) * per; if (T > 0) s -= Math.floor(s / T) * T; else if (s < 0) s = 0;
          own(s, P); const d = now - P[axis]; if (d > 0.5 || d < -0.5) moved = true;
          for (let j = 0; j < 4 && r + j < n; j++) out[r + j] = last + ((d - last) * j) / 4;
          last = d;
        }
      } else if (T <= 0 && tick >= 0) {
        const was = K[axis], now = was[tick % WAY];
        for (let r = 0; r < n; r++) {
          const b = Math.min(WAY - 2, r * per * 60), i = Math.floor(b), a = was[(((tick - i) % WAY) + WAY) % WAY], c = was[(((tick - i - 1) % WAY) + WAY) % WAY], d = now - (a + (c - a) * (b - i));
          out[r] = d; if (d > 0.5 || d < -0.5) moved = true;
        }
      }
      return moved;
    },
    reset() { tick = -1; },
  };
}

/** The air a mass answers: the caller's push, or the scene's wind. `full` px/s of it are a full wind. @param {any} push @param {any} wind of the scene @param {boolean} far on a plane of its own @param {number} k of the frame */
export function airOf(push, wind, far, k) {
  const w = push && !(push.length >= 2) && typeof push !== 'function' && push.sample ? push : push ? null : wind;
  if (!w && !push) return null;
  const s = w ? (far ? w.open ?? w : w) : null, vel = s ? null : pushOf(push).vel;
  return { src: push ?? wind, get full() { const f = s ? Math.abs(s.baseX || 0) + Math.abs(s.gust || 0) : 0; return f > 0 ? f : 30 * k; }, sample: (/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ out) => (s ? s.sample(x, y, out) : /** @type {any} */ (vel)(x, y, out)), set time(/** @type {number} */ t) { if (s) s.time = t; }, get time() { return s ? s.time : 0; } };
}

/** How much comes, over time: a number starts `kit.level`, which the caller may write; a function of the second is asked for the moment a lump was born (`at`); what has a
 *  level of its own (a lamp) is read at every step (`now`). @param {any} src @returns {{ start: number, at: ((t: number, T?: number) => number) | null, now: ((t: number) => number) | null }} */
export function amount(src) {
  if (src === undefined || typeof src === 'number') return { start: src ?? 1, at: null, now: null };
  if (typeof src === 'function') return { start: 1, at: src, now: null };
  return typeof src.value === 'function' ? { start: 1, at: levelOf(src), now: null } : { start: 1, at: null, now: levelOf(src) };
}

/** the numbers of a look or a way, without the code it carries @param {any} o */
export const bare = ({ name, lays, rises, check, make, ...own }) => own;

/**
 * What a fused mass (createSoftLobes) shows, as runs. A look that is thinner where the mass is takes a step for its thickness, less what its shade takes.
 * @param {{ w: number, h: number, tone: Int8Array, who: Uint8Array, thin: Float32Array }} M @param {Runs} runs @param {Lay} lay @param {ArrayLike<number> | null} gone share of the way of every lump, for `bands`
 */
export function toRuns(M, runs, lay, gone) {
  const { tone, who, thin, w, h } = M, { thins, bands } = lay, most = lay.levels ?? 3;
  const step = (/** @type {number} */ j) => { if (tone[j] < 0) return -1; let b = 0; while (bands && gone && gone[who[j]] >= bands[b].to) b++; const s = Math.min(most, thin[j] < 0.34 ? 3 : thin[j] < 0.72 ? 2 : 1) - (tone[j] === 0 ? 2 : tone[j] === 1 ? 1 : 0); return b * 3 + (s < 1 ? 1 : s) - 1; };
  for (let r = 0, i = 0; r < h; r++) for (let c = 0; c < w;) {
    const id = thins ? step(i + c) : tone[i + c], of = who[i + c]; let e = c + 1;
    while (e < w && (thins ? step(i + e) === id : tone[i + e] === id && (id < 0 || who[i + e] === of))) e++;
    if (id >= 0) runs.add(c, r, e - c, id, of);
    c = e; if (c >= w) i += w;
  }
}

/**
 * How much comes, as every kit hands it out: `level`, which the caller may write, and `now`. (A float in a field of an object costs 16 B each time it is written, in a
 * list it costs nothing.) @param {any} kit @param {number} start
 */
export function meterOf(kit, start) {
  const V = new Float64Array([start, 0]);
  Object.defineProperties(kit, { level: { get: () => V[0], set: (v) => { V[0] = v; }, enumerable: true }, now: { get: () => V[1], set: (v) => { V[1] = v; }, enumerable: true } });
}

/** steps of a second for which it is remembered how much came, and how many of them */
const TICKS = 60, KEPT = 1024;
/** What came when, for lumps whose place is a function of their age: noted once a tick, asked for the second a lump was born. @param {ReturnType<typeof amount>} comes */
export function memoryOf(comes) {
  const came = new Float32Array(KEPT).fill(comes.start); let last = -1;
  return {
    note(/** @type {number} */ t, /** @type {number} */ level) { const i = Math.floor(t * TICKS + 1e-6); for (let j = i > last && i - last < 9 ? last + 1 : i; j <= i; j++) came[((j % KEPT) + KEPT) % KEPT] = level; last = i; },
    /** @param {number} tb @param {number} T the loop: in one there is no before, so what comes now always came @param {number} level what it is now */
    at(tb, T, level) {
      if (comes.at) { const k = comes.at(T > 0 ? tb - Math.floor(tb / T) * T : tb, T); return level > 0 ? k : 0; }
      if (T > 0) return level;
      const i = Math.floor(tb * TICKS + 1e-6); return came[((i % KEPT) + KEPT) % KEPT];
    },
    clear() { came.fill(comes.start); last = -1; },
  };
}

/** What everything that leaves a place hands out: the place, which may move, and what it blows with @param {any} kit @param {ReturnType<typeof heldBy>} held @param {number[]} at where it is now @param {number | ArrayLike<number>} blows px/s, or that and the seconds of its push on the scene's wind @param {number} wide @param {number} len */
export function handOut(kit, held, at, blows, wide, len) {
  const [blow, long] = typeof blows === 'number' ? [blows, 1] : [blows[0], blows[1] ?? 1], P = [0, 0], A = [0, 0], B = [0, 0], b0 = Float32Array.from(kit.bounds);
  kit.always = !!held.path;
  kit.moveTo = (/** @type {number} */ x, /** @type {number} */ y) => { at[0] = Math.round(x - held.at0[0]); at[1] = Math.round(y - held.at0[1]); kit.bounds[0] = b0[0] + at[0]; kit.bounds[1] = b0[1] + at[1]; };
  kit.follow = (/** @type {number} */ t) => { if (held.path) { held.path(t, P); kit.moveTo(P[0], P[1]); } };
  kit.vel = (/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ out) => {
    out[0] = out[1] = 0;
    if (!(blow > 0) || !(kit.now > 0.5)) return;
    for (let i = 0; i < 8; i++) {                                     // the piece of its way that is nearest
      kit.at(i / 8, A); kit.at((i + 1) / 8, B);
      const dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1, s = ((x - A[0]) * dx + (y - A[1]) * dy) / l, side = Math.abs((x - A[0]) * dy - (y - A[1]) * dx) / l;
      if (s < 0 || s > l || side > wide * (0.4 + 0.6 * ((i + s / l) / 8))) continue;
      out[0] = (dx / l) * blow; out[1] = (dy / l) * blow; return;
    }
  };
  let met = 0; kit.reactive = blow > 0;
  /** what it blows on: the scene's wind takes a push when it begins; bodies that come into it are counted @param {any} ctx @param {number} was */
  kit.stirs = (ctx, was) => {
    if (!(blow > 0) || kit.plane) return;
    const d = ctx.dist.data, b = kit.bounds, bx = b[0], by = b[1], bw = b[2], bh = b[3]; let k = 0;             // (taken apart as a list it costs 250 B a tick)
    if (kit.now > 0.5) for (let i = 0, q = 0; i < ctx.dist.n; i++, q += DSTRIDE) if (d[q + 7] === D_BODY && d[q] < bx + bw && d[q] + d[q + 2] > bx && d[q + 1] < by + bh && d[q + 1] + d[q + 3] > by) k++;
    if (k > met) kit.stat[1]++;
    met = k;
    if (kit.now > 0.5 && !(was > 0.5)) { kit.at(0.5, A); kit.at(0, P); kit.at(1, B); const l = Math.hypot(B[0] - P[0], B[1] - P[1]) || 1; ctx.wind.puff(A[0], A[1], len * 0.7, ((B[0] - P[0]) / l) * blow, ((B[1] - P[1]) / l) * blow, long); }
  };
}

