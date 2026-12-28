// @ts-check
// live/field — ONE displacement field that many things read, so a scene moves as one body of air or liquid.
//
// A Field answers "how far is a point pushed, now": px of dx, dy at any (x, y). It is not a thing; it is what things
// read. A sign, a drape, a row of stalks, a reflection and 2,000 motes that read the SAME field move together, and a
// new thing is animated by handing it a field, not by finding a kit named after it.
//
//   const air = life.add(createField('wind', { amp: 3 }));       // life.add steps it; fieldSum(air, shock) is a Field too
//   field.at(x, y, OUT)               OUT[0] dx, OUT[1] dy, px, now. A mark: stand it at its place + at(its place)
//   field.vel(x, y, OUT)              px/s of the air or water passing (x, y), for whatever is simulated
//   field.rows(y0, n, x, ROWS)        Int16: the whole-px sideways shift of n rows from y0, at column x  (held)
//   field.cols(x0, n, step, y, COLS)  Float32: the lift, px, + = up, of n columns `step` px apart        (held)
//   fieldWind(field)                  its vel as a WindFn: ropes, chains, particles
//   sumWind(wind, field, ...)         winds and fields added into one WindFn · fieldOf(fn, { hz }) your own (x, y, t, out)
//
// KINDS and their options. Lengths are px of your frame; defaults are for 640 x 360 and scale with it. Times in s, dir
// in degrees (0 = +x, 90 = down). Every kind: hz 7.5 (steps a second of rows / cols, held evenly: core/period.js stepRate), unit (core/scale.js), seed 0.
//   'wind'     amp 3 (px at full wind), lift .25 (the share that moves y), wind (default: the manager's)
//   'wave'     a travelling sine: amp 2, length 48, speed 16 px/s, dir 0, axis (the way it pushes: 'x' | 'y' | 'xy' small
//              circles; default across its travel), ragged .3 (0..1, uneven crests)
//   'ripple'   springs in a row along y (a liquid line, a deck): x 0, w the frame, y 0, cell 4, amp 5 (most), swell 0 px,
//              tension 18, damping 2.4, spread 26 · splash(x, v), press(x0, x1, v, dt), heightAt(x)
//   'noise'    drifting value noise: amp 1.5, cell 16, speed .5 cells/s, dir 0
//   'pulse'    a ring that runs out from x, y: speed 90, width 14, decay 1.5 /s, amp 3, every 0 (s; 0: only fire(x, y)),
//              t0 0 (the second a ring starts at). One a loop, at second 3: every T, t0 3
//   'disturb'  the manager's bodies and impacts this tick: reach 14, gain 1. Read it through a spring; vel is 0
//   'vortex'   a whirl round x, y (the frame's middle) out to r 90, nothing beyond: period 1.2 (one turn at the middle;
//              negative: anticlockwise), core r / 4 (where the turning has halved)
//   'orbit'    everything round x, y together, period 4, r Infinity · depthAt(x, y): 1 in front, -1 behind
//   'home'     things leave their places for x, y and start again: every 2.4 s, r 110 (farther out they stay), swirl .4
//              turns on the way, ease 2 (1 steady, more: falls in), spread 1 (0: all at once), out false (true: they come
//              out of x, y to their places) · ageAt(x, y): 0..1 of the trip; hide a mark at both ends, it jumps there
//   'curl'     eddies: amp 6 (most), cell 44 (an eddy; keep amp under a quarter of it or marks bunch), period 5
//   'front'    gusts in a line across the scene: every 4 s (0: only fire()), speed 220, rise .4 and fall 1.3 s, amp 4, gust
//              70 px/s, ragged .3, dir (default downwind), x, y the line at t0 0 (default the upwind edge). One a loop, at
//              second 3: every T, t0 3. Hand it to createWind({ fields: [front] }) and every kit feels it · gustAt(x, y) 0..1,
//              drift(x, t, y?) and mean() as the wind's (live/core.js) · from [x, y]: no line but a ring that runs out from there,
//              weaker on the way and gone at `reach` px (0: never); fire(x, y) starts it elsewhere
//   vortex, orbit, home are seen flattened by squash 1 (height / width) and leaned by tilt 0 degrees.
//
// vel() is steady where the air is: vortex, orbit and home give the speed of what passes there, wind the wind itself,
// front its gust (never backwards), the others d/dt of at().
//
// Rules a field keeps. HELD STEPS: rows() and cols() answer for the last 1 / hz of time, so what they move never boils
// (6 … 12 reads best). CLOSED FORM: with ctx.v[CLOOP] > 0 every kind is a function of loop time alone: periods snap to the
// loop, each ring of a vortex makes 1, 2, 3 … whole turns, a 'ripple' is its swell. RIGID: a field has no camera in it.
// Read it with the px of the plane the reader lives on; behind the play plane read the wind through a field of its own,
// createField('wind', { wind: wind.open }): a shelter is in world px. No allocation in at / vel / rows / cols / update.
//
// Limits. A mark goes round or home from ITS PLACE, so strong turning smears a streak drawn between two places. vortex and
// home suit marks, not a warp: neighbours part. fire() in a loop breaks the loop. A field that was not added (life.add),
// updated or handed to createWind({ fields }) stands at t 0. To see one: app/debug.js debugField(r.fx, field, x, y, w, h);
// its wind: debugField(r.fx, { at: field.vel }, ...).

import { hash2 } from '../core/rng.js';
import { scaleOf } from '../core/scale.js';
import { snapPeriod, stepRate } from '../core/period.js';
import { takes } from '../core/options.js';
import { CT, CLOOP } from './core.js';

/** @typedef {import('./core.js').LiveCtx} LiveCtx
 * @typedef {{ kind: string, at: (x: number, y: number, out: Float32Array) => void,
 *   vel: (x: number, y: number, out: Float32Array | number[]) => void,
 *   rows: (y0: number, n: number, x: number, out: Int16Array) => void,
 *   cols: (x0: number, n: number, step: number, y: number, out: Float32Array) => void,
 *   update: (dt: number, ctx?: LiveCtx) => void, hz: number, loopT: number, time: number, now: Float64Array, held: Float64Array,
 *   bounds: Float32Array, count: number, reactive: boolean, stat: Float32Array, always: boolean, attach: (ctx: LiveCtx) => void,
 *   reset: () => void }} Field   a Field is also a LiveKit (bounds: everywhere), so life.add(field) steps it before the
 *   kits added after it; at and vel do not use `this` */

const TAU = Math.PI * 2;
const NT = 32;                         // lattice of the noise table (wraps)
/** the kinds createField takes */
export const FIELD_KINDS = Object.freeze(['wind', 'wave', 'ripple', 'noise', 'pulse', 'disturb', 'vortex', 'curl', 'orbit', 'home', 'front']);

// The point asked for and the answer cross the calls in here through slots: a float handed to a call that is not
// inlined is a heap number (2,000 marks reading a field made 125 KB of them a frame), a slot is not. Every sampler
// reads IN before it calls anything and writes OV last, so a field may read other fields.
const IN = new Float64Array(2), OV = new Float32Array(2);
/** half the step, s, the velocity of a kind with no formula for it is differenced over */
const DH = 1 / 120;

/**
 * The shell every kind shares: the clock (scene time from ctx, else summed dt), the held step, rows / cols by sampling.
 * `sample(tt)` answers for the point in IN at time tt[0]: dx, dy into OV. `speed(tt)` does the same for vel(), px/s
 * (none: d/dt of the sample at that point, by difference). `step(V, ctx, dt)` advances simulated state once a tick
 * (V[4] = dt, V[5] = the loop length).
 * @param {string} kind @param {number} hz0 @param {(tt: Float64Array) => void} sample
 * @param {((tt: Float64Array) => void) | null} [speed]
 * @param {((V: Float64Array, ctx: LiveCtx | undefined, dt: number) => void) | null} [step] @param {(() => void) | null} [clear]
 * @returns {Field}
 */
function shell(kind, hz0, sample, speed = null, step = null, clear = null) {
  // t now, the held t, the tick stamp of the last update, the hz in use, dt, loop length · NOW / HELD: one-slot views
  const V = new Float64Array([0, 0, -1, stepRate(hz0), 0, 0]), NOW = V.subarray(0, 1), HELD = V.subarray(1, 2);
  const hold = () => { V[1] = V[3] > 0 ? Math.floor(V[0] * V[3] + 1e-6) / V[3] : V[0]; };
  const TS = new Float64Array(1), wrap = (/** @type {number} */ t) => { TS[0] = V[5] > 0 ? t - Math.floor(t / V[5]) * V[5] : t; };
  const flow = speed ?? ((/** @type {Float64Array} */ tt) => {
    const x = IN[0], y = IN[1], t = tt[0];
    wrap(t + DH); sample(TS);
    const ax = OV[0], ay = OV[1];
    IN[0] = x; IN[1] = y; wrap(t - DH); sample(TS);
    OV[0] = (ax - OV[0]) / (2 * DH); OV[1] = (ay - OV[1]) / (2 * DH);
  });
  const F = {
    kind, bounds: new Float32Array([-Infinity, -Infinity, Infinity, Infinity]), count: 0, reactive: false,
    stat: new Float32Array(2), always: true, loopT: 0,
    /** steps a second of rows() / cols() (snapped so a loop holds a whole number of them) */
    get hz() { return V[3]; },
    /** the field's time, seconds (scene time when it is updated with a ctx) */
    get time() { return V[0]; },
    set time(t) { V[0] = t; hold(); },
    /** the time at() answers for, and the held time rows() / cols() answer for (one-slot views) */
    now: NOW, held: HELD,
    /** @param {number} x @param {number} y @param {Float32Array} out */
    at(x, y, out) { IN[0] = x; IN[1] = y; sample(NOW); out[0] = OV[0]; out[1] = OV[1]; },
    /** @param {number} x @param {number} y @param {Float32Array | number[]} out */
    vel(x, y, out) { IN[0] = x; IN[1] = y; flow(NOW); out[0] = OV[0]; out[1] = OV[1]; },
    /** @param {number} y0 @param {number} n @param {number} x @param {Int16Array} out */
    rows(y0, n, x, out) { for (let i = 0; i < n; i++) { IN[0] = x; IN[1] = y0 + i; sample(HELD); out[i] = Math.round(OV[0]); } },
    /** @param {number} x0 @param {number} n @param {number} st @param {number} y @param {Float32Array} out */
    cols(x0, n, st, y, out) { for (let i = 0; i < n; i++) { IN[0] = x0 + i * st; IN[1] = y; sample(HELD); out[i] = -OV[1]; } },
    /** @param {number} dt @param {LiveCtx} [ctx] */
    update(dt, ctx) {
      let T = 0;
      if (ctx) { if (ctx.v[CT] === V[2]) return; V[2] = ctx.v[CT]; V[0] = ctx.v[CT]; T = ctx.v[CLOOP]; } else V[0] += dt;
      if (T !== F.loopT) { F.loopT = T; V[3] = stepRate(hz0, T); }
      if (T > 0) V[0] -= Math.floor(V[0] / T) * T;
      V[4] = dt; V[5] = T;
      if (step) step(V, ctx, dt);
      hold();
    },
    /** life.add: the loop length and the wind are known before the first tick, so a frame drawn at once is frame 0 @param {LiveCtx} ctx */
    attach(ctx) { F.update(0, ctx); },
    reset() { V[0] = V[1] = 0; V[2] = -1; if (clear) clear(); },
  };
  return F;
}

/**
 * Make a field HOLD what rows() and cols() answer, itself: a kind whose sample has no time argument (the scene's wind
 * steps its own state every tick) would otherwise answer differently on every call inside one held step, and every
 * reader would have to do the holding. The field remembers the answer it gave each reader (the same y0 / n / x, or x0
 * / n / step / y) and gives it again until its held step changes. Up to `slots` readers are remembered (the oldest
 * is forgotten past that: it is then answered live, not held). The buffers are made on a reader's first call only.
 * @param {any} F a shell @param {number} [slots]
 */
function holdAnswers(F, slots = 32) {
  const K = new Float64Array(slots * 6).fill(NaN);   // kind (1 rows, 2 cols), a, b, c, d, the held time it was answered for
  /** @type {Array<Int16Array | Float32Array | null>} */ const bufs = new Array(slots).fill(null);
  const rows0 = F.rows, cols0 = F.cols;
  let next = 0;
  const slot = (/** @type {number} */ kind, /** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c, /** @type {number} */ d, /** @type {number} */ n) => {
    for (let i = 0; i < slots; i++) { const k = i * 6; if (K[k] === kind && K[k + 1] === a && K[k + 2] === b && K[k + 3] === c && K[k + 4] === d) return i; }
    const i = next, k = i * 6; next = (next + 1) % slots;
    K[k] = kind; K[k + 1] = a; K[k + 2] = b; K[k + 3] = c; K[k + 4] = d; K[k + 5] = NaN;
    const q = bufs[i];
    if (!q || q.length < n || (kind === 1) !== (q instanceof Int16Array)) bufs[i] = kind === 1 ? new Int16Array(n) : new Float32Array(n);
    return i;
  };
  F.rows = (/** @type {number} */ y0, /** @type {number} */ n, /** @type {number} */ x, /** @type {Int16Array} */ out) => {
    const i = slot(1, y0, n, x, 0, n), b = /** @type {Int16Array} */ (bufs[i]);
    if (K[i * 6 + 5] !== F.held[0]) { rows0(y0, n, x, b); K[i * 6 + 5] = F.held[0]; }
    for (let j = 0; j < n; j++) out[j] = b[j];
  };
  F.cols = (/** @type {number} */ x0, /** @type {number} */ n, /** @type {number} */ st, /** @type {number} */ y, /** @type {Float32Array} */ out) => {
    const i = slot(2, x0, n, st, y, n), b = /** @type {Float32Array} */ (bufs[i]);
    if (K[i * 6 + 5] !== F.held[0]) { cols0(x0, n, st, y, b); K[i * 6 + 5] = F.held[0]; }
    for (let j = 0; j < n; j++) out[j] = b[j];
  };
  const reset0 = F.reset;
  F.reset = () => { K.fill(NaN); next = 0; reset0(); };
  return F;
}

/** where a kind that turns round a place sits, and how its circle is seen: x, y, cos and sin of the tilt, the squash @param {any} o @param {any} S */
function seat(o, S) {
  const a = ((o.tilt ?? 0) * Math.PI) / 180;
  return new Float64Array([o.x ?? S.w / 2, o.y ?? S.h / 2, Math.cos(a), Math.sin(a), Math.max(0.05, o.squash ?? 1)]);
}
const PL = new Float64Array(2);
/** the point in IN as px from the seat, on the plane of its circle, into PL @param {Float64Array} C */
const flat = (C) => { const x = IN[0] - C[0], y = IN[1] - C[1]; PL[0] = x * C[2] + y * C[3]; PL[1] = (y * C[2] - x * C[3]) / C[4]; };
/** the vector in PL as it is seen, into OV @param {Float64Array} C */
const seen = (C) => { const u = PL[0], w = PL[1] * C[4]; OV[0] = u * C[2] - w * C[3]; OV[1] = u * C[3] + w * C[2]; };

/** what each kind takes, and every one of them: hz, seed, unit @type {Record<string, (o: any) => void>} */
const KIND_OPTIONS = Object.fromEntries(Object.entries({
  wind: 'amp lift wind', wave: 'amp length speed dir axis:x|y|xy ragged', ripple: 'x w y cell amp swell tension damping spread', noise: 'amp cell speed dir',
  pulse: 'x y speed width decay amp every t0', disturb: 'reach gain', vortex: 'x y r period core squash tilt', orbit: 'x y r period squash tilt',
  home: 'x y every r swirl ease spread out squash tilt', curl: 'amp cell period', front: 'every speed rise fall amp gust ragged dir x y t0 from reach wind',
}).map(([kind, own]) => [kind, takes(`createField('${kind}')`, `${own} hz seed unit`)]));

/**
 * A displacement field of one KIND; the kinds and their options are at the head of this file.
 * @param {'wind'|'wave'|'ripple'|'noise'|'pulse'|'disturb'|'vortex'|'curl'|'orbit'|'home'|'front'} kind @param {any} [o]
 * @returns {Field & Record<string, any>}
 */
export function createField(kind, o = {}) {
  KIND_OPTIONS[kind]?.(o);
  const S = scaleOf(o.unit), hz = o.hz ?? 7.5;
  if (kind === 'wind') {
    const amp = o.amp ?? S.len(3), lift = o.lift ?? 0.25;
    /** @type {any} */ let wind = o.wind ?? null;
    // (the wind steps its own state every tick and takes no time: the field itself holds what rows / cols answered)
    return holdAnswers(shell(kind, hz, () => {
      if (!wind) { OV[0] = OV[1] = 0; return; }
      // the lift is the same gust read at another place: in the open there (no lee, no field of that place), with this
      // place's lee put on it
      const x = IN[0], y = IN[1], a = wind.at(x, y) * amp, sh = wind.shelter;
      const b = lift === 0 ? 0 : (wind.open ?? wind).at(x + 211, y + 97) * amp * lift;
      OV[0] = a; OV[1] = sh ? b * (1 - sh.level(Math.floor(x) | 0, Math.floor(y) | 0) * 0.25) : b;
    }, () => { if (wind) wind.sample(IN[0], IN[1], OV); else OV[0] = OV[1] = 0; }, (_V, ctx) => { if (!o.wind && ctx) wind = ctx.wind; }));
  }
  if (kind === 'wave') {
    const amp = o.amp ?? S.len(2), len = Math.max(1, o.length ?? S.len(48)), speed = o.speed ?? S.len(16), rag = o.ragged ?? 0.3;
    const d = ((o.dir ?? 0) * Math.PI) / 180, cx = Math.cos(d), cy = Math.sin(d);
    const axis = o.axis ?? (Math.abs(cx) >= Math.abs(cy) ? 'y' : 'x'), ax = axis !== 'y' ? 1 : 0, ay = axis !== 'x' ? 1 : 0;
    // W: rate rad/s of the main and of the ragged wave, as they stand for the loop they were last snapped to
    const W = new Float64Array([(TAU * speed) / len, (TAU * speed * 1.31) / (len * 0.37), 0]);
    return shell(kind, hz, (tt) => {
      const t = tt[0], p = ((IN[0] * cx + IN[1] * cy) * TAU) / len, a = p - W[0] * t, b = p / 0.37 - W[1] * t + 1.7;
      const s = amp * ((1 - rag * 0.5) * Math.sin(a) + rag * 0.5 * Math.sin(b));
      OV[0] = ax ? (ay ? amp * Math.cos(a) : s) : 0; OV[1] = ay ? s : 0;
    }, (tt) => {
      const t = tt[0], p = ((IN[0] * cx + IN[1] * cy) * TAU) / len, a = p - W[0] * t, b = p / 0.37 - W[1] * t + 1.7;
      const s = -amp * ((1 - rag * 0.5) * W[0] * Math.cos(a) + rag * 0.5 * W[1] * Math.cos(b));
      OV[0] = ax ? (ay ? amp * W[0] * Math.sin(a) : s) : 0; OV[1] = ay ? s : 0;
    }, (V) => {
      const T = V[5];
      if (T === W[2]) return;
      W[2] = T;
      const p0 = len / Math.max(1e-6, Math.abs(speed)), p1 = (len * 0.37) / Math.max(1e-6, Math.abs(speed) * 1.31), sg = speed < 0 ? -1 : 1;
      W[0] = (sg * TAU) / snapPeriod(p0, T); W[1] = (sg * TAU) / snapPeriod(p1, T);
    });
  }
  if (kind === 'ripple') {
    const x0 = Math.round(o.x ?? 0), w = Math.max(4, Math.round(o.w ?? S.w)), cell = Math.max(1, o.cell ?? S.px(4));
    const n = Math.max(2, Math.round(w / cell)), cw = w / n, y0 = o.y ?? 0;
    const tension = o.tension ?? 18, damping = o.damping ?? 2.4, spread = o.spread ?? 26, amp = o.amp ?? Math.max(1, S.len(5)), swell = o.swell ?? 0;
    const h = new Float32Array(n), v = new Float32Array(n), seed = hash2(x0, Math.round(y0), o.seed ?? 0);
    const SW = new Float64Array([TAU / 3.1, TAU / 1.9, 0]);
    const cl = (/** @type {number} */ i) => (i < 0 ? 0 : i >= n ? n - 1 : i);
    const HQ = new Float64Array(1), O2 = new Float32Array(2);      // the answer of hAt (a typed slot: no float crosses a call)
    const hAt = (/** @type {Float64Array} */ tt) => {
      const c = cl(Math.floor((IN[0] - x0) / cw)), t = tt[0];
      HQ[0] = h[c] + (swell !== 0 ? swell * (0.6 * Math.sin(c * (TAU / 23) + SW[0] * t + seed * TAU) + 0.4 * Math.sin(c * (TAU / 9) - SW[1] * t + seed * 40)) : 0);
    };
    const F = /** @type {any} */ (shell(kind, hz, (tt) => { hAt(tt); OV[0] = 0; OV[1] = -HQ[0]; }, (tt) => {
      const c = cl(Math.floor((IN[0] - x0) / cw)), t = tt[0];
      OV[0] = 0; OV[1] = -v[c] - (swell !== 0 ? swell * (0.6 * SW[0] * Math.cos(c * (TAU / 23) + SW[0] * t + seed * TAU) - 0.4 * SW[1] * Math.cos(c * (TAU / 9) - SW[1] * t + seed * 40)) : 0);
    }, (V) => {
      const dt = V[4], T = V[5];
      if (T !== SW[2]) { SW[2] = T; SW[0] = TAU / snapPeriod(3.1, T); SW[1] = TAU / snapPeriod(1.9, T); }
      if (T > 0) { h.fill(0); v.fill(0); return; }               // a loop: the swell alone
      const s2 = spread * spread, d = dt > 0.034 ? 0.034 : dt;
      let m = 0;
      for (let i = 0; i < n; i++) v[i] += (s2 * (h[cl(i - 1)] + h[cl(i + 1)] - 2 * h[i]) - tension * h[i] - damping * v[i]) * d;
      for (let i = 0; i < n; i++) { let q = h[i] + v[i] * d; if (q > amp) { q = amp; v[i] = 0; } else if (q < -amp) { q = -amp; v[i] = 0; } m += Math.abs(q - h[i]); h[i] = q; }
      F.stat[0] = m;
    }, () => { h.fill(0); v.fill(0); }));
    F.x = x0; F.y = y0; F.w = w; F.cols_n = n; F.colW = cw; F.h = h; F.v = v;
    /** the lift, px (+ = up), at x @param {number} x */
    F.heightAt = (/** @type {number} */ x) => { F.at(x, y0, O2); return -O2[1]; };
    /** something hits the line at x moving DOWN at vDown px/s: that column dips, its neighbours rise (zero-sum) */
    F.splash = (/** @type {number} */ x, /** @type {number} */ vDown) => {
      const c = Math.floor((x - x0) / cw);
      if (c < 0 || c >= n) return false;
      const s = Math.max(-600, Math.min(600, vDown));
      v[c] -= s; v[cl(c - 1)] += s * 0.3; v[cl(c + 1)] += s * 0.3; v[cl(c - 2)] += s * 0.2; v[cl(c + 2)] += s * 0.2;
      return true;
    };
    /** a wide thing lying on it from xa to xb moves down at vDown px/s for dt: the span sinks, both ends rise */
    F.press = (/** @type {number} */ xa, /** @type {number} */ xb, /** @type {number} */ vDown, dt = 1 / 60) => {
      if (xb <= x0 || xa >= x0 + w) return false;
      const c0 = cl(Math.floor((xa - x0) / cw)), c1 = cl(Math.floor((xb - 1 - x0) / cw)), m = c1 - c0 + 1;
      const s = (Math.max(-400, Math.min(400, vDown)) * 0.3 * dt * 60) / m;
      for (let c = c0; c <= c1; c++) v[c] -= s;
      v[cl(c0 - 1)] += s * m * 0.5; v[cl(c1 + 1)] += s * m * 0.5;
      return true;
    };
    // a ripple seen in what mirrors the line: the heights outward from x, one column per row
    F.rows = (/** @type {number} */ _y0, /** @type {number} */ nr, /** @type {number} */ x, /** @type {Int16Array} */ out) => {
      for (let i = 0; i < nr; i++) { IN[0] = x + (i + 1) * cw; hAt(F.held); out[i] = Math.round(HQ[0]); }
    };
    return F;
  }
  if (kind === 'noise') {
    const amp = o.amp ?? S.len(1.5), cell = Math.max(1, o.cell ?? S.len(16)), speed = o.speed ?? 0.5, seed = o.seed ?? 0;
    const d = ((o.dir ?? 0) * Math.PI) / 180, vx = Math.cos(d) * speed, vy = Math.sin(d) * speed;
    const A = new Float32Array(NT * NT), B = new Float32Array(NT * NT), TT = new Float64Array(1);
    for (let j = 0; j < NT; j++) for (let i = 0; i < NT; i++) { A[j * NT + i] = hash2(i, j, seed) * 2 - 1; B[j * NT + i] = hash2(i, j, seed + 0x9e37) * 2 - 1; }
    const LT = new Float64Array(3);                               // where in the lattice, the value there (typed slots)
    const lat = (/** @type {Float32Array} */ M) => {
      const u = LT[0], w = LT[1], i = Math.floor(u), j = Math.floor(w), fu = u - i, fw = w - j, su = fu * fu * (3 - 2 * fu), sw = fw * fw * (3 - 2 * fw);
      const i0 = i & (NT - 1), i1 = (i + 1) & (NT - 1), j0 = (j & (NT - 1)) * NT, j1 = ((j + 1) & (NT - 1)) * NT;
      const a = M[j0 + i0] + (M[j0 + i1] - M[j0 + i0]) * su, b = M[j1 + i0] + (M[j1 + i1] - M[j1 + i0]) * su;
      LT[2] = a + (b - a) * sw;
    };
    return shell(kind, hz, (tt) => {
      const t = tt[0], u = IN[0] / cell, w = IN[1] / cell, T = TT[0];
      LT[0] = u - vx * t; LT[1] = w - vy * t;
      lat(A); let a = LT[2];
      lat(B); let b = LT[2];
      if (T > 0) {                                             // seamless: cross-fade with the same noise one loop earlier
        const k = t / T, t2 = t - T;
        LT[0] = u - vx * t2; LT[1] = w - vy * t2;
        lat(A); a += (LT[2] - a) * k;
        lat(B); b += (LT[2] - b) * k;
      }
      OV[0] = a * amp; OV[1] = b * amp;
    }, null, (V) => { TT[0] = V[5]; });
  }
  if (kind === 'pulse') {
    const speed = o.speed ?? S.len(90), width = Math.max(1, o.width ?? S.len(14)), decay = o.decay ?? 1.5, amp = o.amp ?? S.len(3);
    const NP = 4, P = new Float64Array(NP * 3).fill(-1e9), E = new Float64Array([o.every ?? 0, 0]);
    const px = o.x ?? 0, py = o.y ?? 0, t0 = o.t0 ?? 0, life = Math.min(12, 5 / Math.max(0.05, decay));
    let next = 0;
    const RG = new Float64Array(3);                               // the ring being added: its age, its centre (typed slots)
    const ring = () => {
      const age = RG[0];
      if (!(age >= 0) || age > life) return;
      const dx = IN[0] - RG[1], dy = IN[1] - RG[2], d = Math.sqrt(dx * dx + dy * dy), e = 1 - Math.abs(d - speed * age) / width;
      if (e <= 0) return;
      const m = (amp * e * e * (3 - 2 * e) * Math.exp(-decay * age)) / (d > 1e-3 ? d : 1);
      OV[0] += d > 1e-3 ? dx * m : 0; OV[1] += d > 1e-3 ? dy * m : -m;
    };
    const F = /** @type {any} */ (shell(kind, hz, (tt) => {
      const t = tt[0];
      OV[0] = OV[1] = 0;
      for (let i = 0; i < NP * 3; i += 3) { RG[0] = t - P[i + 2]; RG[1] = P[i]; RG[2] = P[i + 1]; ring(); }
      const ev = E[1];
      if (ev > 0) { RG[1] = px; RG[2] = py; RG[0] = t - t0 - Math.floor((t - t0) / ev) * ev; ring(); RG[0] += ev; ring(); }
    }, null, (V) => { E[1] = E[0] > 0 ? snapPeriod(E[0], V[5]) : 0; }, () => { P.fill(-1e9); next = 0; }));
    /** start a ring at (x, y) (default: the field's own centre) now */
    F.fire = (x = px, y = py) => { const q = next * 3; next = (next + 1) % NP; P[q] = x; P[q + 1] = y; P[q + 2] = F.time; };
    return F;
  }
  if (kind === 'disturb') {
    const reach = o.reach ?? S.len(14), gain = o.gain ?? 1;
    /** @type {any} */ let dist = null;
    return shell(kind, hz, () => { OV[0] = dist ? dist.push(IN[0], IN[1], reach) * gain : 0; OV[1] = 0; }, () => { OV[0] = OV[1] = 0; }, (_V, ctx) => { dist = ctx ? ctx.dist : null; });
  }
  if (kind === 'vortex' || kind === 'orbit') {
    const orbit = kind === 'orbit', C = seat(o, S), r = o.r ?? (orbit ? Infinity : S.len(90)), period = o.period ?? (orbit ? 4 : 1.2);
    const dir = period < 0 ? -1 : 1, per = Math.max(0.05, Math.abs(period)), core = Math.max(1, o.core ?? r / 4);
    const ring = Math.max(1, S.k), n = orbit ? 1 : Math.min(4096, Math.ceil(r / ring) + 1);   // (past the last ring: as the last)
    // turns a second at a distance: the core turns as one piece, farther out ever slower
    const law = (/** @type {number} */ d2) => 1 / (per * (1 + d2 / (core * core)));
    const W = new Float64Array(n);                                // rad/s of each ring, as the loop has it
    const rates = (/** @type {number} */ T) => {
      for (let i = 0; i < n; i++) {
        const f = orbit ? 1 / per : law((i + 0.5) * (i + 0.5) * ring * ring), g = (i + 1) * 0.618034;
        // whole turns a loop, one at least; a ring between two counts takes either, evenly mixed (no edge shows)
        W[i] = dir * TAU * (T > 0 ? Math.max(1, orbit ? Math.round(f * T) : Math.floor(f * T + g - Math.floor(g))) / T : f);
      }
    };
    rates(0);
    let loop = 0;
    const F = /** @type {any} */ (shell(kind, hz, (tt) => {
      flat(C);
      const u = PL[0], w = PL[1], d2 = u * u + w * w;
      if (!(d2 < r * r)) { OV[0] = OV[1] = 0; return; }
      const a = W[Math.min(n - 1, Math.floor(Math.sqrt(d2) / ring))] * tt[0], c = Math.cos(a), q = Math.sin(a);
      PL[0] = u * c - w * q - u; PL[1] = u * q + w * c - w;
      seen(C);
    }, () => {
      flat(C);
      const u = PL[0], w = PL[1], d2 = u * u + w * w;
      if (!(d2 < r * r)) { OV[0] = OV[1] = 0; return; }
      // the way gone round in one tick, not the tangent: what is moved by it 60 times a second stays on its circle
      const a = (orbit ? W[0] : dir * TAU * law(d2) * Math.min(1, 3 * (1 - d2 / (r * r)))) / 60, c = (Math.cos(a) - 1) * 60, q = Math.sin(a) * 60;
      PL[0] = u * c - w * q; PL[1] = u * q + w * c;
      seen(C);
    }, (V) => { if (V[5] !== loop) rates(loop = V[5]); }));
    /** how near the thing whose place is (x, y) is now on its circle: 1 in front (below the centre), -1 behind */
    F.depthAt = (/** @type {number} */ x, /** @type {number} */ y) => {
      IN[0] = x; IN[1] = y; flat(C);
      const u = PL[0], w = PL[1], d = Math.sqrt(u * u + w * w);
      if (d < 1e-6 || !(d < r)) return 0;
      const a = W[Math.min(n - 1, Math.floor(d / ring))] * F.now[0];
      return (u * Math.sin(a) + w * Math.cos(a)) / d;
    };
    return F;
  }
  if (kind === 'curl') {
    const amp = o.amp ?? S.len(6), cell = Math.max(2, o.cell ?? S.len(44)), period = Math.max(0.1, o.period ?? 5), seed = o.seed ?? 0;
    // NW plane waves, each pushing ACROSS its own travel: the sum has no divergence anywhere, so nothing it carries
    // bunches. Rows of 7: wave vector x, y, phase, rate rad/s, push x, y, the period it asked for (its sign: the way it runs)
    const NW = 7, M = new Float64Array(NW * 7);
    for (let i = 0; i < NW; i++) {
      const q = i * 7, a = ((i + 0.8 * hash2(i, 1, seed)) / NW) * Math.PI, k = (Math.PI / cell) * (0.65 + 0.8 * hash2(i, 2, seed));
      M[q] = Math.cos(a) * k; M[q + 1] = Math.sin(a) * k; M[q + 2] = TAU * hash2(i, 3, seed);
      M[q + 4] = (-Math.sin(a) * amp) / 4.4; M[q + 5] = (Math.cos(a) * amp) / 4.4;   // (4.4: seven waves in step push amp)
      M[q + 6] = period * (0.7 + 0.7 * hash2(i, 4, seed)) * (i & 1 ? -1 : 1);
      M[q + 3] = TAU / M[q + 6];
    }
    let loop = 0;
    return shell(kind, hz, (tt) => {
      const x = IN[0], y = IN[1], t = tt[0];
      let dx = 0, dy = 0;
      for (let q = 0; q < NW * 7; q += 7) { const c = Math.cos(x * M[q] + y * M[q + 1] + M[q + 2] + M[q + 3] * t); dx += M[q + 4] * c; dy += M[q + 5] * c; }
      OV[0] = dx; OV[1] = dy;
    }, (tt) => {
      const x = IN[0], y = IN[1], t = tt[0];
      let dx = 0, dy = 0;
      for (let q = 0; q < NW * 7; q += 7) { const c = -M[q + 3] * Math.sin(x * M[q] + y * M[q + 1] + M[q + 2] + M[q + 3] * t); dx += M[q + 4] * c; dy += M[q + 5] * c; }
      OV[0] = dx; OV[1] = dy;
    }, (V) => {
      if (V[5] === loop) return;
      loop = V[5];
      for (let q = 0; q < NW * 7; q += 7) M[q + 3] = (TAU / snapPeriod(Math.abs(M[q + 6]), loop)) * (M[q + 6] < 0 ? -1 : 1);
    });
  }
  if (kind === 'home') {
    const C = seat(o, S), r = o.r ?? S.len(110), every = Math.max(0.05, o.every ?? 2.4), ease = Math.max(0.2, o.ease ?? 2), swirl = TAU * (o.swirl ?? 0.4), out = !!o.out;
    // when each thing sets out: a share of the trip by its place (a table: no hash while it runs)
    const PH = new Float32Array(1024), G = new Float64Array([1 / every, 0]);   // trips a second as the loop has it, the age asked for
    for (let i = 0; i < 1024; i++) PH[i] = hash2(i, 0x40e, o.seed ?? 0) * Math.min(1, Math.max(0, o.spread ?? 1));
    const age = (/** @type {Float64Array} */ tt) => {
      const h = Math.imul(Math.floor(IN[0]), 0x27D4EB2D) ^ Math.imul(Math.floor(IN[1]), 0x165667B1);   // (mixed as hash2 mixes: neighbours differ)
      const a = tt[0] * G[0] + PH[Math.imul(h ^ (h >>> 15), 0x2C1B3C6D) >>> 22];
      G[1] = a - Math.floor(a);
    };
    const F = /** @type {any} */ (shell(kind, hz, (tt) => {
      flat(C);
      const u = PL[0], w = PL[1];
      if (!(u * u + w * w < r * r)) { OV[0] = OV[1] = 0; return; }
      age(tt);
      const e = Math.pow(out ? 1 - G[1] : G[1], ease), c = Math.cos(swirl * e) * (1 - e), q = Math.sin(swirl * e) * (1 - e);
      PL[0] = u * c - w * q - u; PL[1] = u * q + w * c - w;
      seen(C);
    }, () => {
      // what passes here set out from r: at distance d it has done e = 1 - d / r of its way. Its step to where it is a
      // tick later (as the vortex: the step, not the tangent)
      flat(C);
      const u = PL[0], w = PL[1], d = Math.sqrt(u * u + w * w), e = 1 - d / r;
      if (d < 0.5 || e <= 0) { OV[0] = OV[1] = 0; return; }
      const e1 = Math.pow(Math.min(1, Math.max(0, Math.pow(e, 1 / ease) + (out ? -G[0] : G[0]) / 60)), ease), k = (1 - e1) / (1 - e);
      const c = Math.cos(swirl * (e1 - e)) * k, q = Math.sin(swirl * (e1 - e)) * k;
      PL[0] = (u * c - w * q - u) * 60; PL[1] = (u * q + w * c - w) * 60;
      seen(C);
    }, (V) => { G[0] = 1 / snapPeriod(every, V[5]); }));
    /** how far the thing whose place is (x, y) is on its trip now, 0..1: fade or thin it out at both ends */
    F.ageAt = (/** @type {number} */ x, /** @type {number} */ y) => { IN[0] = x; IN[1] = y; age(F.now); return G[1]; };
    return F;
  }
  if (kind === 'front') {
    const speed = Math.max(1, Math.abs(o.speed ?? S.len(220))), rise = Math.max(1e-3, o.rise ?? 0.4), fall = Math.max(1e-3, o.fall ?? 1.3), len = rise + fall;
    const amp = o.amp ?? S.len(4), gust = o.gust ?? S.len(70), every = o.every ?? 4, t0 = o.t0 ?? 0, bend = (o.ragged ?? 0.3) * speed * rise, kq = TAU / S.len(170);
    // the way it travels (cos, sin), where along that it stands at t0, s between fronts (0: only fire()), [4] the answer
    // of blow() and carry(), [5] the s it comes late to the place in IN, [6]... room for carry()
    const D = new Float64Array(12), FT = new Float64Array(4).fill(-1e9), FP = new Float64Array(4).fill(1);
    /** @type {any} */ let wind = o.wind ?? null;
    let side = 1, next = 0, aimed = false, n = 0;
    const space = (/** @type {number} */ T) => { D[3] = every > 0 ? snapPeriod(every, T) : 0; n = every > 0 ? Math.ceil(len / D[3]) : 0; };
    const aim = (/** @type {number} */ deg) => {
      const a = (deg * Math.PI) / 180, c = Math.cos(a), q = Math.sin(a);
      D[0] = c; D[1] = q; side = c < 0 ? -1 : 1;
      D[2] = (o.x ?? (c < 0 ? S.w : 0)) * c + (o.y ?? (q < 0 ? S.h : 0)) * q;     // (default: the upwind corner of the frame)
    };
    aim(o.dir ?? 0);
    const reach = () => {
      const x = IN[0], y = IN[1], q = (y * D[0] - x * D[1]) * kq;
      D[5] = (x * D[0] + y * D[1] - D[2] + bend * (0.6 * Math.sin(q + 1.1) + 0.4 * Math.sin(q * 2.3 + 4))) / speed;
    };
    /** D[4] as much weaker as the lee is at the place in IN */
    const lee = () => { if (wind && wind.shelter) D[4] *= 1 - wind.shelter.level(Math.floor(IN[0]) | 0, Math.floor(IN[1]) | 0, side) * 0.25; };
    // m s after it came to a place a gust has the strength of k * k * (3 - 2 k), k going 0 to 1 over `rise` and back to 0
    // over `fall`; `under` it is the area up to then. (No branch and no float carried round a loop: either is boxed
    // by the middle compiler tier. n: how many fronts of the train blow on one place at once, at most)
    const blow = (/** @type {Float64Array} */ tt) => {
      reach();
      const t = tt[0], ev = D[3], d = t - t0 - D[5], q = ev > 0 ? Math.floor(d / ev) : 0, m0 = ev > 0 ? d - q * ev : 0, on = F.onset && q + 1 < n ? q + 1 : n;
      D[4] = 0;
      for (let i = 0; i < on; i++) { const m = m0 + i * ev, k = Math.max(0, Math.min(m / rise, 1 - (m - rise) / fall)); D[4] += k * k * (3 - 2 * k); }
      for (let i = 0; i < 4; i++) { const m = t - FT[i] - D[5], k = Math.max(0, Math.min(m / rise, 1 - (m - rise) / fall)); D[4] += FP[i] * k * k * (3 - 2 * k); }
      if (D[4] > 0) lee();
    };
    const under = (/** @type {number} */ i) => {              // D[i], s, becomes the area up to there, s
      const m = D[i], a = Math.max(0, Math.min(1, m / rise)), b = Math.max(0, Math.min(1, 1 - (m - rise) / fall));
      D[i] = rise * a * a * a * (1 - a * 0.5) + fall * (0.5 - b * b * b * (1 - b * 0.5));
    };
    /** the area under the whole train of fronts up to D[i], from a fixed start */
    const train = (/** @type {number} */ i) => {
      const ev = D[3], q = Math.floor(D[i] / ev), m = D[i] - q * ev;
      D[i] = q * len * 0.5;
      for (let j = 0; j < n; j++) { D[8] = m + j * ev; under(8); D[i] += D[8]; D[8] = j * ev; under(8); D[i] -= D[8]; }
    };
    /** px sideways its gusts have carried what stands at the place in IN from 0 to CT0[0], less their mean, into D[4] */
    const carry = () => {
      const T = F.loopT, t = T > 0 ? CT0[0] - Math.floor(CT0[0] / T) * T : CT0[0];
      D[4] = 0;
      if (!(D[3] > 0)) return;
      reach();
      D[6] = t - t0 - D[5]; train(6);
      D[7] = -t0 - D[5]; train(7);
      D[4] = gust * D[0] * (D[6] - D[7] - (len * 0.5 * t) / D[3]);
    };
    const CT0 = new Float64Array(1);
    // a RING (`from`): the way it goes, how late it comes and what is left of it are those of the place. FC: where the train
    // starts, then the four fired ones; D[9] what is left of it there, D[10], D[11] the sum of its pushes
    const ring = !!o.from, FC = new Float64Array(10), far = Math.max(0, o.reach ?? 0);
    if (ring) for (let i = 0; i < 10; i += 2) { FC[i] = o.from[0]; FC[i + 1] = o.from[1]; }
    const reachRing = (/** @type {number} */ c) => {
      const dx = IN[0] - FC[c], dy = IN[1] - FC[c + 1], d = Math.sqrt(dx * dx + dy * dy), a = Math.atan2(dy, dx), q = far > 0 ? d / far : 0;
      D[0] = d > 1 ? dx / d : 0; D[1] = d > 1 ? dy / d : 0; D[9] = q < 1 ? 1 - q * q : 0; side = dx < 0 ? -1 : 1;
      D[5] = (d + Math.min(bend, d * 0.3) * (0.5 + 0.3 * Math.sin(a * 3 + 1.1) + 0.2 * Math.sin(a * 7 + 4))) / speed;
    };
    const blowRing = (/** @type {Float64Array} */ tt) => {
      const t = tt[0], ev = D[3];
      D[10] = D[11] = 0; let all = 0;
      for (let c = 0; c < 10; c += 2) {
        if (c === 0 ? !(ev > 0) : FT[(c >> 1) - 1] < -1e8) continue;
        reachRing(c); D[4] = 0;
        if (c === 0) { const d = t - t0 - D[5], q = Math.floor(d / ev), m0 = d - q * ev, on = F.onset && q + 1 < n ? q + 1 : n; for (let i = 0; i < on; i++) { const m = m0 + i * ev, k = Math.max(0, Math.min(m / rise, 1 - (m - rise) / fall)); D[4] += k * k * (3 - 2 * k); } }
        else { const m = t - FT[(c >> 1) - 1] - D[5], k = Math.max(0, Math.min(m / rise, 1 - (m - rise) / fall)); D[4] = FP[(c >> 1) - 1] * k * k * (3 - 2 * k); }
        if (!(D[4] > 0)) continue;
        D[4] *= D[9]; lee(); all += D[4]; D[10] += D[4] * D[0]; D[11] += D[4] * D[1];
      }
      D[4] = all;
    };
    const carryRing = () => {
      const T = F.loopT, t = T > 0 ? CT0[0] - Math.floor(CT0[0] / T) * T : CT0[0];
      D[4] = 0;
      if (!(D[3] > 0)) return;
      reachRing(0);
      D[6] = t - t0 - D[5]; train(6);
      D[7] = -t0 - D[5]; train(7);
      D[4] = gust * D[0] * D[9] * (D[6] - D[7] - (len * 0.5 * t) / D[3]);
    };
    const F = /** @type {any} */ (shell(kind, hz, ring ? (tt) => { blowRing(tt); OV[0] = D[10] * amp; OV[1] = D[11] * amp; } : (tt) => { blow(tt); OV[0] = D[4] * amp * D[0]; OV[1] = D[4] * amp * D[1]; },
      ring ? (tt) => { blowRing(tt); OV[0] = D[10] * gust; OV[1] = D[11] * gust; } : (tt) => { blow(tt); OV[0] = D[4] * gust * D[0]; OV[1] = D[4] * gust * D[1]; }, (V, ctx) => {
        if (!o.wind && ctx) wind = ctx.wind;
        if (!ring && !aimed && wind) { aimed = true; if (o.dir === undefined && wind.baseX < 0) aim(180); }
        space(V[5]);
      }, () => { FT.fill(-1e9); next = 0; }));
    space(0);
    /** true: no front of the train before the one at t0 (a cue in a film) */
    F.onset = false;
    /** a front sets out from its line now; a ring from (x, y), else from its own place; `power` times as strong @param {number} [x] @param {number} [y] @param {number} [power] */
    F.fire = (x = FC[0], y = FC[1], power = 1) => { FT[next] = F.time; FP[next] = power; FC[next * 2 + 2] = x; FC[next * 2 + 3] = y; next = (next + 1) & 3; };
    /** how hard it blows at (x, y) now, 0..1 (more where two overlap) */
    F.gustAt = (/** @type {number} */ x, /** @type {number} */ y) => { IN[0] = x; IN[1] = y; if (ring) blowRing(F.now); else blow(F.now); return D[4]; };
    /** px its gusts have carried what stands at x sideways since t = 0, less their mean: 0 at t = 0 and t = T (as wind.drift; with y in its lee) */
    F.drift = (/** @type {number} */ x, /** @type {number} */ t, /** @type {number | undefined} */ y) => {
      IN[0] = x; IN[1] = y === undefined ? (ring ? FC[1] : 0) : y; CT0[0] = t; if (ring) carryRing(); else carry();
      if (y !== undefined) lee();
      return D[4];
    };
    /** the mean of its sideways wind, px/s (a ring's: none, it pushes as much one way as the other) */
    F.mean = () => (D[3] > 0 && !ring ? (gust * D[0] * len * 0.5) / D[3] : 0);
    return F;
  }
  throw new Error(`createField: no kind "${kind}" (have: ${FIELD_KINDS.join(', ')})`);
}

/**
 * The sum of fields, as a Field: at / rows / cols add up, update steps each (once a tick), hz is the fastest.
 * @param {...Field} fields @returns {Field}
 */
export function fieldSum(...fields) {
  const n = fields.length, A = new Float32Array(2);
  let R = new Int16Array(64), C = new Float32Array(64);
  const F = shell('sum', 0, () => {
    const x = IN[0], y = IN[1];
    let dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { fields[i].at(x, y, A); dx += A[0]; dy += A[1]; }
    OV[0] = dx; OV[1] = dy;
  }, () => {
    const x = IN[0], y = IN[1];
    let dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { fields[i].vel(x, y, A); dx += A[0]; dy += A[1]; }
    OV[0] = dx; OV[1] = dy;
  }, (_V, ctx, dt) => { for (let i = 0; i < n; i++) fields[i].update(dt, ctx); }, () => { for (let i = 0; i < n; i++) fields[i].reset(); });
  Object.defineProperty(F, 'hz', { get() { let h = 0; for (let i = 0; i < n; i++) if (fields[i].hz > h) h = fields[i].hz; return h; } });
  F.rows = (y0, nr, x, out) => {
    if (R.length < nr) R = new Int16Array(nr * 2);
    for (let j = 0; j < nr; j++) out[j] = 0;
    for (let i = 0; i < n; i++) { fields[i].rows(y0, nr, x, R); for (let j = 0; j < nr; j++) out[j] += R[j]; }
  };
  F.cols = (x0, nc, st, y, out) => {
    if (C.length < nc) C = new Float32Array(nc * 2);
    for (let j = 0; j < nc; j++) out[j] = 0;
    for (let i = 0; i < n; i++) { fields[i].cols(x0, nc, st, y, C); for (let j = 0; j < nc; j++) out[j] += C[j]; }
  };
  return F;
}

const FIELD_OF_OPTIONS = takes('fieldOf', 'hz');

/**
 * A Field over a function of your own: `fn(x, y, t, out)` writes dx, dy px at scene time t (keep it closed-form and
 * it loops when t does). For a force no kind names: a draught under a door, a tide, a crowd's sway.
 * @param {(x: number, y: number, t: number, out: Float32Array) => void} fn @param {{ hz?: number }} [o] @returns {Field}
 */
export function fieldOf(fn, o = {}) {
  FIELD_OF_OPTIONS(o);
  const A = new Float32Array(2);       // (its own: fn may read other fields)
  return shell('fn', o.hz ?? 7.5, (tt) => { fn(IN[0], IN[1], tt[0], A); OV[0] = A[0]; OV[1] = A[1]; });
}

/**
 * A field as a WindFn (x, y, out), px/s: its vel(), for whatever is blown about and simulated: rope.step(dt, { wind }),
 * chainVerletStep(chain, wind), particles.update(dt, collider, wind). The same function every time.
 * @param {Field} field @returns {import('./core.js').WindFn}
 */
export function fieldWind(field) {
  if (!field || typeof field.vel !== 'function') throw new Error('fieldWind: needs a Field with vel(x, y, out) (createField, fieldSum, fieldOf)');
  return field.vel;
}

/**
 * Winds added up into one WindFn: `sumWind(wind, vortex, fluid.wind)`. Each is a WindFn, a Wind (its sample) or a
 * Field (its vel). They are asked for the whole px that holds the point (an integer is not boxed at a call).
 * @param {...any} winds @returns {import('./core.js').WindFn}
 */
export function sumWind(...winds) {
  const f = winds.map((w, i) => {
    const g = typeof w === 'function' ? w : w && (w.sample ?? w.vel);
    if (typeof g !== 'function') throw new Error(`sumWind: argument ${i + 1} is no WindFn (x, y, out), Wind or Field`);
    return g;
  });
  const n = f.length, A = new Float32Array(2);
  return (x, y, out) => {
    const ix = Math.floor(x) | 0, iy = Math.floor(y) | 0;
    let wx = 0, wy = 0;
    for (let i = 0; i < n; i++) { f[i](ix, iy, A); wx += A[0]; wy += A[1]; }
    out[0] = wx; out[1] = wy;
  };
}

const DRIVER_OPTIONS = takes('createDriver', 'motion to hz channels');

/**
 * A motion (anim/motion.js motionOf, or anything with at(t, out)) run on the scene clock: every tick `to(values, t)`
 * gets the channel values at scene time, so the motion loops when the scene does and stops when it is paused.
 *   life.add(createDriver({ motion: SWAY, to: (v) => { arm.turnTo(v[0]); hand.turnTo(v[1]); } }));
 * `hz` > 0 holds the values in steps (animation "on twos": 12; 0 = every tick). Add it BEFORE the kits it drives.
 * @param {{ motion: { at: (t: number, out: Float32Array) => any, channels?: number }, to: (v: Float32Array, t: number) => void, hz?: number, channels?: number }} o
 * @returns {import('./core.js').LiveKit & { values: Float32Array }}
 */
export function createDriver(o) {
  DRIVER_OPTIONS(o);
  const values = new Float32Array(Math.max(1, o.channels ?? o.motion.channels ?? 8)), hz = o.hz ?? 0;
  let rate = stepRate(hz), rateOf = 0;
  return {
    kind: 'driver', bounds: new Float32Array([-Infinity, -Infinity, Infinity, Infinity]), count: 1, reactive: false,
    stat: new Float32Array(2), always: true, values,
    update(_dt, ctx) {
      let t = ctx.v[CT];
      const T = ctx.v[CLOOP];
      if (T > 0) t -= Math.floor(t / T) * T;
      if (T !== rateOf) { rateOf = T; rate = stepRate(hz, T); }
      if (rate > 0) t = Math.floor(t * rate + 1e-6) / rate;
      o.motion.at(t, values); o.to(values, t);
    },
  };
}
