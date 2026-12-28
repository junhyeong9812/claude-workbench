// @ts-check
// core/plugs — SEVEN PLUGS: the forms in which one mechanism hands something to the next. One name and one form each, so any output fits any input.
//
//   path     (t, out)                       x, y and turn (radians) at second t
//   places   [[x, y, size, turn], …]        many of one thing: where, how large (1), which way (0)
//   push     { at(x, y, out), vel(x, y, out) }   px a light thing is moved by there · px/s it is blown with
//   ground   { solidAt(x, y), surfaceY(x, y) }   is it solid · the row of the first ground at or below y
//   level    (t)                            0 … 1
//   look     { draw(b, m), … }              how one of them is drawn; m: x, y, turn, size, face, frame, age, level, i
//   touches  { touches, touchedBy, touched }     what came down on it in THIS tick: rows of four, x, y (world px), px/s against it, px wide ·
//                                           of each row, which of its own (-1: nothing to say) · how many rows. What takes one: touch(x, y, v, w)
//
// A helper for each makes it out of what a kit hands out today, or out of plain numbers:
//
//   const hook = pathOf(rope, { u: 0.5 });                 // the middle of a thread · { i: 12 }: that one of many · also: a part's tip, a mover, a motion, [x, y], a function
//   createThreads({ held: strung({ from: [80, 60], to: pathOf(boat, { dy: -9 }) }) });       // a line that follows a boat
//   createMembers({ go: homing({ spots: placesOf(rope, { n: 6 }) }), … });                   // six birds along it
//   const air = pushOf(wind, vortex);   air.vel(x, y, OUT);                                   // two winds, one push
//   const land = groundOf((x) => 300 - 20 * Math.sin(x / 60));   land.surfaceY(x, 0);         // also: a collider, rows, one number
//   const glow = levelOf(lamp);   buf.rect(x, y, 9, 5, GLASS[Math.round(glow(t) * 3)]);       // also: a motion, a spring; { from, to }: a range
//   const moth = lookOf((b, m) => b.rect(m.x, m.y, 2, 1, TONE[m.frame & 1]));                 // createDrifter({ draw: moth.mover }), … (below)
//   for (let r = 0; r < A.touched; r++) B.touch(A.touches[r * 4], A.touches[r * 4 + 1], A.touches[r * 4 + 2], A.touches[r * 4 + 3]);
//   const TO = createTouches();   TO.on(kit);   update() { TO.clear(); …; TO.add(x, y, v, w); }      // a kit of your own hands them out
//
// They read their source again at every call and allocate nothing then. placesOf() is for load time.

import { takes } from './options.js';

/** @typedef {((t: number, out: Float32Array | Float64Array | number[]) => void) & { now?: boolean }} Path   now: it knows only where the thing is now, whatever t is
 * @typedef {[number, number, number, number][]} Places
 * @typedef {{ at: (x: number, y: number, out: any) => void, vel: (x: number, y: number, out: any) => void, steady?: ArrayLike<number>, blows?: boolean, from?: any[] }} Push
 *   steady: the part of it that is a constant [vx, vy], which at() leaves out · blows: a part of it only knows its px/s of this moment, so nobody can say how far it has moved a thing ·
 *   from: what it was made of
 * @typedef {{ solidAt: (x: number, y: number) => boolean, surfaceY: (x: number, y: number) => number }} Ground
 * @typedef {(t: number) => number} Level
 * @typedef {{ readonly touches: Float32Array, readonly touchedBy: Int16Array, readonly touched: number }} Touched   what a kit has that hands out touches
 * @typedef {{ x: number, y: number, turn: number, size: number, face: number, frame: number, age: number, level: number, i: number, colors?: any, from: any }} Member
 *   turn radians · size 1, or px where the kit gives px · face 1 or -1 · frame of its beat · age 0 … 1 of its life · level a share it carries ·
 *   i its number · colors: its own ones, where a kit has some for each · from: what the kit handed over (its pose, its event), for what no field says
 * @typedef {(b: any, m: Member) => void} DrawMember
 * @typedef {{ i: number, n: number, x: Float32Array, y: Float32Array, torn: Uint8Array, front: boolean, colors: ArrayLike<number> }} Strand   a thread as it is now: n points,
 *   px, from where it is held · torn[k] 1: it is torn between k and k + 1 · front: it passes before the actors · i its number
 * @typedef {(b: any, t: Strand) => void} DrawStrand
 */

const NONE = (/** @type {string} */ who, /** @type {any} */ src, /** @type {string} */ want) => new Error(`${who}: ${src === null ? 'null' : typeof src} is no ${want}`);
const num = (/** @type {any} */ v) => typeof v === 'number';
/** @type {(v: any) => boolean} */ const list = (v) => Array.isArray(v) || ArrayBuffer.isView(v);
/** is it a push, whose at(x, y, out) says how far a thing is moved there? That of a thread, a crowd, a plume is at(u, out, i = 0), a place on it @type {(v: any) => boolean} */
const moves = (v) => !!v && typeof v === 'object' && typeof v.at === 'function' && typeof v.vel === 'function' && v.at.length !== 2;

/**
 * The place of a thing, as life.attach() takes it: its tip, its pos, its x and y, else the middle of its bounds.
 * @param {any} k @param {any} out x, y
 */
export function placeOf(k, out) {
  if (typeof k.tip === 'function') k.tip(out);
  else if (list(k.tip)) { out[0] = k.tip[0]; out[1] = k.tip[1]; }
  else if (k.pos && k.pos.length >= 2) { out[0] = k.pos[0]; out[1] = k.pos[1]; }
  else if (num(k.x) && num(k.y)) { out[0] = k.x; out[1] = k.y; }
  else { out[0] = k.bounds[0] + k.bounds[2] * 0.5; out[1] = k.bounds[1] + k.bounds[3] * 0.5; }
}

const PATH_OF_OPTIONS = takes('pathOf', 'u i dx dy');

/**
 * A path out of anything that has a place: a function (t, out) or one that returns [x, y] or { x, y }; a motion (its first two channels); [x, y];
 * a kit, a part, a body (placeOf). With `u` or `i` a point of what has at(u, out, i): that share of a thread, that one of many (members.js).
 * Of a thing that moves by itself it tells where it is NOW, whatever t is asked (path.now is true): who wants to know where it was keeps its places
 * (marks/trailing.js).
 * @param {any} src @param {{ u?: number, i?: number, dx?: number, dy?: number }} [o] dx, dy: beside it @returns {Path}
 */
export function pathOf(src, o = {}) {
  PATH_OF_OPTIONS(o);
  const { u, i, dx = 0, dy = 0 } = o;
  const P = new Float64Array(8), at = src && typeof src.at === 'function' && !moves(src);
  /** @type {(t: number) => void} */ let read;
  let now = false;
  if (typeof src === 'function') read = (t) => { const r = src(t, P); if (r && r !== P && typeof r === 'object') { P[0] = r.x ?? r[0]; P[1] = r.y ?? r[1]; P[2] = list(r) ? r[2] ?? 0 : 0; } };
  else if (list(src) && src.length >= 2) read = () => { P[0] = src[0]; P[1] = src[1]; P[2] = src[2] ?? 0; };
  else if (at && (u !== undefined || i !== undefined)) { read = () => src.at(u ?? 1, P, i); now = true; }
  else if (src && typeof src === 'object' && (src.tip || src.pos || src.bounds || num(src.x))) { read = () => placeOf(src, P); now = true; }
  else if (at) read = (t) => { src.at(t, P); P[2] = 0; };
  else throw NONE('pathOf', src, 'place: a function of t, [x, y], a motion, or a kit');
  const path = /** @type {Path} */ ((t, out) => { read(t); out[0] = P[0] + dx; out[1] = P[1] + dy; if (out.length > 2) out[2] = P[2]; });
  if (now || (typeof src === 'function' && src.now)) path.now = true;
  return path;
}

const PLACES_OF_OPTIONS = takes('placesOf', 'n i stride');

/**
 * Places out of rows ([x, y, size, turn], { x, y, … }, or numbers in a row: `stride` 4, 5 for what sow() gives), of the points a kit keeps (xs, ys),
 * or, of a thread and all that has at(u, out, i), `n` along it, the way it runs there as their turn. Of a kit of many (members.js) all as they are now.
 * With `n` that many of any of them, spread evenly.
 * @param {any} src @param {{ n?: number, i?: number, stride?: number }} [o] @returns {Places}
 */
export function placesOf(src, o = {}) {
  PLACES_OF_OPTIONS(o);
  const { n = 0, i = 0, stride = 4 } = o;
  if (src && typeof src.places === 'function') return src.places(n || undefined);
  const some = (/** @type {Places} */ all) => (n > 0 && n < all.length ? Array.from({ length: n }, (_, k) => all[Math.floor(((k + 0.5) * all.length) / n)]) : all);
  if (list(src)) {
    if (!num(src[0])) return some(Array.from(src, (/** @type {any} */ r) => (list(r) ? [r[0], r[1], r[2] ?? 1, r[3] ?? 0] : [r.x, r.y, r.size ?? 1, r.turn ?? 0])));
    if (!(stride >= 2) || src.length % stride) throw new Error(`placesOf: ${src.length} numbers are no rows of ${stride}. stride: how many a place has: 2 (x, y), 3 (and its size), 4 (and its turn)`);
    return some(Array.from({ length: src.length / stride }, (_, k) => [src[k * stride], src[k * stride + 1], stride > 2 ? src[k * stride + 2] : 1, stride === 4 ? src[k * 4 + 3] : 0]));
  }
  if (n > 0 && src && typeof src.at === 'function' && !moves(src)) {
    const A = [0, 0], B = [0, 0];
    return Array.from({ length: n }, (_, k) => {
      const u = n > 1 ? (k + 0.5) / n : 0.5;
      src.at(Math.max(0, u - 0.02), A, i); src.at(Math.min(1, u + 0.02), B, i);
      return [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, 1, Math.atan2(B[1] - A[1], B[0] - A[0])];
    });
  }
  if (src && list(src.xs) && list(src.ys)) return some(Array.from(src.xs, (/** @type {number} */ x, /** @type {number} */ k) => [x, src.ys[k], 1, 0]));
  throw NONE('placesOf', src, 'list of places');
}

/**
 * One push out of one or more: a wind, a field, a function (x, y, out) of px/s, anything with a `wind` of its own (a fluid), a steady [vx, vy].
 * They add up. What only blows moves nothing by itself: its at() is 0. A steady one keeps its promise for as long as a mark lives (marks.js).
 * @param {...any} src @returns {Push}
 */
export function pushOf(...src) {
  if (src.length === 1 && moves(src[0])) return src[0];
  const A = new Float64Array(2), steady = [0, 0];
  for (const s of src) { const q = list(s) ? s : (moves(s) && s.steady) || steady; if (q !== steady) { steady[0] += q[0]; steady[1] += q[1]; } }
  const vel = src.map((s) => {
    if (list(s) && s.length >= 2) return (/** @type {number} */ _x, /** @type {number} */ _y, /** @type {any} */ out) => { out[0] = s[0]; out[1] = s[1]; };
    const f = typeof s === 'function' ? s : s && (s.sample ?? s.vel ?? s.wind);
    if (typeof f !== 'function') throw NONE('pushOf', s, 'push: a wind, a field, (x, y, out) => px/s, or [vx, vy]');
    return f;
  }), at = src.filter(moves).map((s) => s.at);
  const sum = (/** @type {any[]} */ fs) => (/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ out) => {
    let a = 0, b = 0;
    for (let k = 0; k < fs.length; k++) { fs[k](x, y, A); a += A[0]; b += A[1]; }
    out[0] = a; out[1] = b;
  };
  return { at: sum(at), vel: sum(vel), steady, from: src, blows: src.some((s) => !list(s) && (!moves(s) || s.blows)) };
}

const GROUND_OF_OPTIONS = takes('groundOf', 'x0 reach');

/**
 * Ground out of what has solidAt and surfaceY (a collider, a tilemap, a heightfield), out of a line (one number, a function of x, rows from column
 * `x0` on), or out of solidAt alone, which is then looked down for `reach` px. Where a line ends there is none: surfaceY gives Infinity.
 * @param {any} src @param {{ x0?: number, reach?: number }} [o] @returns {Ground}
 */
export function groundOf(src, o = {}) {
  GROUND_OF_OPTIONS(o);
  const { x0 = 0, reach = 256 } = o;
  if (src && typeof src.solidAt === 'function') {
    if (typeof src.surfaceY === 'function') return src;
    return { solidAt: (x, y) => src.solidAt(x, y), surfaceY(x, y) { for (let k = 0; k <= reach; k++) if (src.solidAt(x, y + k)) return y + k; return Infinity; } };
  }
  const line = num(src) ? () => src : typeof src === 'function' ? src : list(src) ? (/** @type {number} */ x) => src[Math.floor(x) - x0] ?? Infinity : null;
  if (!line) throw NONE('groundOf', src, 'ground: a collider, a number, rows, or a function of x');
  return { solidAt: (x, y) => y >= line(x), surfaceY: (x, y) => Math.max(y, line(x)) };
}

const LEVEL_OF_OPTIONS = takes('levelOf', 'from to i');

/**
 * A level out of a number, a function of t, a motion or a beat (value(t, i)), a lamp or anything with `level`, a spring (`x`). `from`, `to`: the
 * values that are 0 and 1, either way round.
 * @param {any} src @param {{ from?: number, to?: number, i?: number }} [o] @returns {Level}
 */
export function levelOf(src, o = {}) {
  LEVEL_OF_OPTIONS(o);
  const { from = 0, to = 1, i = 0 } = o;
  const read = num(src) ? () => src : typeof src === 'function' ? src : src && typeof src.value === 'function' ? (/** @type {number} */ t) => src.value(t, i) : src && num(src.level) ? () => src.level : src && num(src.x) ? () => src.x : null;
  if (!read) throw NONE('levelOf', src, 'level: a number, a function of t, a motion, a lamp or a spring');
  return (t) => { const v = (read(t) - from) / (to - from); return v > 0 ? (v < 1 ? v : 1) : 0; };
}

/**
 * What came down on something in this tick: for dust, for sound, for whoever answers. A kit clears them at the start of each update, adds every
 * contact as it finds it and hands them out with on(kit). When all rows are taken the weakest (v times w) gives way, so the same scene always
 * keeps the same ones. In a stitched loop they are those of that second of the loop. Nothing is allocated after it is made.
 * @param {number} [n] rows at most
 */
export function createTouches(n = 32) {
  const touches = new Float32Array(n * 4), touchedBy = new Int16Array(n);
  const T = {
    touches, touchedBy,
    /** rows written since clear() */ touched: 0,
    clear() { T.touched = 0; },
    /** @param {number} x @param {number} y world px @param {number} v px/s against the surface, its sign does not count @param {number} [w] px wide @param {number} [by] which of its own */
    add(x, y, v, w = 1, by = -1) {
      let k = T.touched;
      if (k < n) T.touched = k + 1;
      else {
        let least = Math.abs(v) * w;
        k = -1;
        for (let i = 0; i < n; i++) { const p = touches[i * 4 + 2] * touches[i * 4 + 3]; if (p < least) { least = p; k = i; } }
        if (k < 0) return;
      }
      const q = k * 4;
      touches[q] = x; touches[q + 1] = y; touches[q + 2] = Math.abs(v); touches[q + 3] = w; touchedBy[k] = by;
    },
    /**
     * Hand them out on a kit that is complete: kit.touches, kit.touchedBy, kit.touched. Asleep out of view it has none.
     * @template {object} K @param {K} kit @returns {K & Touched}
     */
    on(kit) {
      const q = /** @type {any} */ (kit), sleep = q.sleep;
      q.sleep = (/** @type {any} */ ctx) => { T.touched = 0; if (sleep) sleep.call(q, ctx); };
      return Object.defineProperties(q, { touches: { value: touches, enumerable: true }, touchedBy: { value: touchedBy, enumerable: true }, touched: { get: () => T.touched, enumerable: true } });
    },
  };
  return T;
}

const LOOK_OF_OPTIONS = takes('lookOf', 'px');

/**
 * How one of many is drawn, once, for every kit that draws many: `draw(b, m)`, or a ramp, dark to light (a px in the tone of its level; `px` of them
 * with size). What today's kits take, made from it:
 *   mover    draw of createDrifter, createBobber, createFloater, createVehicle · load   draw of what hangs on a swung thread
 *   strike   draw of a strike's row. (createMembers takes draw(b, m) itself: look)
 * @param {DrawMember | ArrayLike<number>} src @param {{ px?: number }} [o]
 */
export function lookOf(src, o = {}) {
  LOOK_OF_OPTIONS(o);
  const { px = 1 } = o;
  const ramp = list(src) ? /** @type {ArrayLike<number>} */ (src) : null;
  if (!ramp && typeof src !== 'function') throw NONE('lookOf', src, 'look: draw(b, m) or a ramp');
  const draw = /** @type {DrawMember} */ (ramp ? (b, m) => { const s = Math.max(1, Math.round(px * m.size)); b.rect(Math.round(m.x) - (s >> 1), Math.round(m.y) - (s >> 1), s, s, ramp[Math.min(ramp.length - 1, Math.max(0, Math.round(m.level * (ramp.length - 1))))]); } : src);
  /** @type {Member} */ const M = { x: 0, y: 0, turn: 0, size: 1, face: 1, frame: 0, age: 0, level: 1, i: 0, from: null };
  const put = (/** @type {any} */ b, /** @type {number} */ x, /** @type {number} */ y, turn = 0, size = 1, face = 1, frame = 0, age = 0, level = 1, i = 0, /** @type {any} */ from = null) => {
    M.x = x; M.y = y; M.turn = turn; M.size = size; M.face = face; M.frame = frame; M.age = age; M.level = level; M.i = i; M.from = from;
    draw(b, M);
  };
  return {
    draw,
    mover: (/** @type {any} */ b, /** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ kit) => put(b, x, y, 0, 1, kit?.face ?? 1, 0, 0, 1, 0, kit),
    load: (/** @type {any} */ b, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ angle) => put(b, x, y, angle),
    strike: (/** @type {any} */ b, /** @type {any} */ e) => put(b, e.x, e.y, 0, e.k, e.face < 0 ? -1 : 1, 0, e.u, 1, e.seed, e),
  };
}
