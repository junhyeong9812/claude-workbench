// @ts-check
// phys/verlet — points joined by sticks: ropes, cables, cloth, nets and soft blobs that swing, tear, lie round corners
// and pull at a body. Also a polar pendulum for a body on a straight line, a pull bond, and the seeded wind field.
//
//   const rope = makeRope({ x: 100, y: 40 }, { x: 160, y: 40 }, 12, { slack: 0.2 });
//   rope.step(dt, { wind: wind.sample, tilemap });                              // each fixed tick
//   for (let i = rope.first; i <= rope.last; i++) dot(Math.floor(rope.sim.x[i]), Math.floor(rope.sim.y[i]));
//
// Positions are floats in px, y down: floor them to draw. step() allocates nothing and uses no random numbers: the same
// calls give the same bytes. Default lengths and gravity are for a 640 x 360 frame and follow the frame's unit.
//
// WHAT TO BUILD
//   makeRope(a, b, segments, o)  slack 0 (share added to |ab|) or length px, pinA true, pinB false, collide true, wrap false,
//                                tear 0, mass 1, tipMass, iterations 8. reel(), attachEnd(), pinStart(), freeEnd(), reset() ...
//   makeCloth(cols, rows, o)     x 0, y 0, spacing 3 px, pinTop true, pinCorners, shear false, tear 0, collide false, wrap
//                                false, damping 0.97, iterations 3, windResponse 4. thread(c, r, down), whole(c, r): for a drawer
//   makeBlob(x, y, shape, n, o)  a skin that keeps its area. shape: a radius, or any outline as a list of [x, y] from (x, y),
//                                either way round, which it goes back to. n points spread evenly on it: 16 for a radius, for a
//                                list its own. pressure 1, stiffness 0.25 (0.05 runs like a puddle, 0.8 is firm), spokes false,
//                                iterations 10. push(vx, vy), moveTo(), touching, area, x, y
//   drawBlob(batch, blob, ramp, style)   one lit dome. blob: a blob, or any ring of a sim: keep one { sim, first, count }
//   createVerlet(o)              the sim under them (.sim; pass `sim` to share one). By hand: addPoint, addStick, and addRing(first,
//                                count, pressure 1, hold 0 a pass: how much it keeps the outline it has now)
//   sim options: gravity 600 px/s2, gravityX 0, damping 0.985 (speed kept a tick), iterations 4 (more = stiffer),
//                windResponse 2 per s (0 = none), friction 0.5
//   step(dt, env): env.wind a WindFn · env.tilemap a Tilemap or a Collider · env.bodies ctx.dist of a live kit: the boxes
//                of the actors put points out of themselves (one-way: nothing here moves an actor)
//
// TEAR AND CUT. A stick made with `tear: 1.5` breaks when its load or a blow has it at more than 1.5 x its length; one at a
// fixed point holds, so a stump stays there. What hangs is stretched by its own weight already (a rope to 1.06, a cloth
// pinned by its top to 1.2, by two corners to 1.6, less with more iterations): choose above that. sim.cut(x0, y0, x1, y1)
// breaks every stick a line crosses, sim.snap(j) one, sim.mend() makes all whole again.
// After each step sim.torn[0 .. sim.tornCount - 1] are the sticks that went since the one before (64 at most): a sound, a
// spark. A drawer skips sticks whose sim.stickMode is STICK_DEAD and fills no cell that has one: cloth.whole(c, r).
//
// WRAP. `collide` keeps the points out of the solids, `wrap` the px between them too: a line lies round a corner, a net over
// a crate, and both come to rest. Give it a point every 6 to 10 px. Solids that move are met where they are each tick.
//
// PULL. sim.couple(i, body) hangs a body ({ x, y, vx, vy }, floats) on point i. Each tick:
//     body.vy += 600 * dt;                                 // its own forces
//     line.step(dt, { tilemap });
//     line.sim.reaction(line.last, d);                     // what the line did to it, px/s; true while it pulls
//     body.vx += d[0]; body.vy += d[1];                    // then move it by its velocity, through its mover:
//     actor.moveX(body.vx * dt); body.x = actor.x + actor.rx;      // …with the remainder: whole px cost the swing energy
//   The line holds it at its full length along whole sticks to the nearest fixed points (4 at most), round the corners of
//   env.tilemap (16 at most), and never stretches. A swing keeps its height (0.1 % of its energy in 10 s, 1 % when it winds
//   round a corner); reel() pulls it in. Points of the line do not weigh on it unless couple() gets a `mass`. A line that is
//   caught tight stops the body's outward speed: it does not bounce. createPendulum is the cheaper choice for a line that
//   never meets a corner, constrainDistance for a leash.
//
// PENDULUM. pendulumAttach(p, ax, ay, bx, by, vx, vy), pendulumStep(p, dt, gravity, push, damping), pendulumReel(p, d, min,
// max), then pendulumX / Y / Vx / Vy(p): a swing in polar form, for a body that its mover carries.
//
// WIND. createWindField({ x 0, y 0, gust 30, all px/s, scale 120 px, speed 0.35 per s, seed 7, shelter }) blows a steady wind
// with gusts that drift along it: update(dt) each tick, sample is the WindFn, at(x, y) its strength in about -1 .. 1,
// puff(x, y, radius, vx, vy, life 0.4 s) one local gust (8 at a time). Scenes use createWind (live/core.js), which can loop.
//
// LOOPS. A sim is a kit of createStitch (core/stitch.js): stateBytes, save, load, drawBytes, saveDrawn, blendDrawn. Make
// all points, sticks, anchors and couples before its bake(). What hangs in a looping wind repeats by itself; a blob that hops
// lands elsewhere each time, so give it its place, blob.moveTo(x(u), blob.y), and leave its shape to the simulation.
//
// LIMITS. Points of one sim do not meet each other. A tight line needs one point more than it has corners, and a solid that
// moves against it bends it only when it is slow (20 px/s): a faster one can slip through. drawBlob needs an outline that is
// seen whole from its middle: a heart or a star, not a crescent. Up to 65535 points.

import { unitOf } from '../core/scale.js';
import { often, takes } from '../core/options.js';
import { makeStyle } from '../gfx/batch.js';

// (the wind field's value noise is rng.js valueNoise written out in place: see createWindField's evalAt)

/** Stick modes. */
export const STICK_BOTH = 0;   // rigid: corrects both stretch and compression
export const STICK_PULL = 1;   // rope-like: only resists stretching beyond its length
export const STICK_PUSH = 2;   // spacer: only resists compression below its length
export const STICK_DEAD = 3;   // torn or cut: no loop and no drawer sees it any more

const MODES = { both: STICK_BOTH, pull: STICK_PULL, push: STICK_PUSH };

// point flags: meets tiles · met one in the last step · carries a coupled body · end of a stick that meets tiles ·
// (inside a step) moved since the sticks at it were looked at, in the round before or in this one ·
// its px, py says how fast it is, not where it was
const P_TILES = 1, P_TOUCH = 2, P_BODY = 4, P_LINE = 8, P_MOVED = 16, P_NEXT = 32, P_LOOSE = 64;
/** entries of sim.torn */
const TORN = 64;
/** fixed points that may hold one coupled body, and corners the line to one of them may lie round */
const LINES = 4, CORNERS = 16;
/** the end of a tight line is followed in steps of this many px: a block smaller than that can slip through */
const PACE = 4;
/** Line.how: tight, and followed from step to step · slack · a solid came between · and laying it along its points did not
 *  help. All but the first are laid along their points when the step is over */
const TIGHT = 0, SLACK = 1, LOST = 2, STUCK = 3;
/** px a step by which a line takes back the length it was given for a corner (or 2 % of it) */
const GIVE = 0.03;
/** px a step under which a thing that lies on a solid stays put, at friction 1 */
const STILL = 0.8;
/** a line with more slack than this, px (+ 1 % of its length), hangs as its points hang; with less it lies straight */
const LOOSE = 1.5;
/** floats of one line in a saved state */
const LINE_FLOATS = 8 + CORNERS * 3;

/**
 * A wind field: writes the wind VELOCITY (px/s) at a world position into out[0], out[1].
 * @typedef {(x: number, y: number, out: Float32Array | number[]) => void} WindFn
 *
 * @typedef {{ solidAt: (x: number, y: number) => boolean }} Solids   a Tilemap or a Collider (fxkit/collide.js)
 *
 * @typedef {Object} VerletEnv
 * @property {WindFn | null} [wind]
 * @property {Solids | null} [tilemap]   the solids: points and colliding sticks stay out of them
 * @property {{ n: number, data: Float32Array } | null} [bodies]   boxes that put points out of themselves: ctx.dist of a
 *           live kit (rows of 8: x, y, w, h, vx, vy, strength, kind; only kind 0, the actors, counts). One-way
 *
 * @typedef {Object} VerletOptions
 * @property {number} [gravity]        px/s² downward (default 600 — lighter than actors so cloth and vines float a little)
 * @property {number} [gravityX]       px/s² sideways
 * @property {number} [damping]        velocity kept per 1/60 s step (default 0.985)
 * @property {number} [iterations]     constraint passes per step (default 4; more = stiffer)
 * @property {number} [windResponse]   how hard wind drags points, 1/s (default 2; 0 = ignores wind)
 * @property {number} [friction]       tangential velocity lost on tile contact, 0..1 (default 0.5)
 * @property {number} [capacity]       initial point capacity (grows automatically)
 *
 * @typedef {{ x: number, y: number, vx: number, vy: number }} Body   px and px/s, not rounded; a sim only reads it
 *
 * @typedef {{ first: number, count: number, area: number, pressure: number, hold: number, shape: Float32Array }} Ring
 *   a closed outline of `count` points in a row that keeps an area of `area` × `pressure` px² and goes back by `hold` a pass
 *   to the outline it was made with (shape: x, y pairs from its middle; none without hold)
 *
 * One way from a fixed point to a coupled one. pts, sticks: in order from the fixed point; chain: nothing else hangs on
 * it; at (x, y pairs), side: the corners the tight line lies round and which way it turns there; np: how many
 * (-1: not laid yet); how: TIGHT … STUCK; ends: where its two ends were; path: its length now.
 * @typedef {{ pts: Int32Array, sticks: Int32Array, chain: boolean, at: Float32Array, side: Float32Array, np: number,
 *   how: number, ends: Float32Array, path: Float32Array }} Line   path[1]: length given to it for its corners (they stand half a px off
 *   the solid, so laying the line round one would tug at the body)
 * @typedef {{ i: number, body: Body, ox: number, oy: number, w: number, tiles: number, out: Float64Array, lines: Line[] }} Couple
 */

// ---- solids -----------------------------------------------------------------------------------
// Floats go to these helpers and come back through typed scratch: as an argument or a result of a call that is not
// inlined each one would be a heap number.

/** sees: the line x0, y0, x1, y1 · leave: a point, and where it was last */
const Q = new Float64Array(4);
/** leave: the step it found */
const OUT = new Float64Array(2);
/** sees: the solid px the line ran into */
const HIT = new Int32Array(2);
/** wrap: the other end of the line, then the end that moves: from, to */
const W = new Float64Array(6);
const DX = Int8Array.of(0, 0, -1, 1, -1, 1, -1, 1), DY = Int8Array.of(-1, 1, 0, 0, -1, -1, 1, 1);
/** how far inside a free px a thing is put down, px */
const SKIN = 1 / 128;

/** Is the line in Q free of solids? What it starts in, and the last px before its end, do not count: a hook sits in its wall. @param {Solids} tm */
function sees(tm) {
  const x0 = Q[0], y0 = Q[1], dx = Q[2] - x0, dy = Q[3] - y0, n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)));
  let open = false;
  for (let k = 0; k <= n - 2; k++) {
    const X = Math.floor(x0 + (dx * k) / n) | 0, Y = Math.floor(y0 + (dy * k) / n) | 0;
    if (!tm.solidAt(X, Y)) open = true;
    else if (open || k > 8) { HIT[0] = X; HIT[1] = Y; return false; }
  }
  return true;
}

/**
 * Out of the solid px at (Q[0], Q[1]), for something that was at (Q[2], Q[3]): back up the axis it came in by, so that it
 * may go on along the other; out of a nook, or when it was put there, by the nearest way. @param {Solids} tm
 */
function leave(tm) {
  const x = Q[0], y = Q[1], ox = Q[2], oy = Q[3], ix = Math.floor(x) | 0, iy = Math.floor(y) | 0, jx = Math.floor(ox) | 0, jy = Math.floor(oy) | 0;
  OUT[0] = OUT[1] = 0;
  if (!tm.solidAt(ix, jy)) {
    const way = jy < iy ? -1 : 1;
    let c = iy + way;
    while (tm.solidAt(ix, c)) c += way;
    OUT[1] = (way < 0 ? c + 1 - SKIN : c + SKIN) - y;
    return;
  }
  if (!tm.solidAt(jx, iy)) {
    const way = jx < ix ? -1 : 1;
    let c = ix + way;
    while (tm.solidAt(c, iy)) c += way;
    OUT[0] = (way < 0 ? c + 1 - SKIN : c + SKIN) - x;
    return;
  }
  let best = Infinity;
  OUT[0] = ox - x; OUT[1] = oy - y;                           // nothing free around it: back to where it was
  for (let r = 1; r < 6 && best === Infinity; r++) for (let k = 0; k < 8; k++) {
    const dx = DX[k] * r, dy = DY[k] * r;
    if (tm.solidAt(ix + dx, iy + dy)) continue;
    const ex = dx > 0 ? ix + dx + SKIN - x : dx < 0 ? ix + dx + 1 - SKIN - x : 0, ey = dy > 0 ? iy + dy + SKIN - y : dy < 0 ? iy + dy + 1 - SKIN - y : 0;
    const bx = x + ex - ox, by = y + ey - oy, c = Math.sqrt(ex * ex + ey * ey) + 0.5 * Math.sqrt(bx * bx + by * by);
    if (c < best) { best = c; OUT[0] = ex; OUT[1] = ey; }
  }
}

/**
 * One end of a tight line moved: let go of the corners it swung back from and lay it round the ones it ran into.
 * W = the line's other end, where this end was, where it is. False when that end cannot be followed: something is in its way.
 * @param {Line} L @param {Solids | null} tm @param {boolean} body the body's end (else the fixed one)
 */
function wrap(L, tm, body) {
  const x0 = W[2], y0 = W[3], dx = W[4] - x0, dy = W[5] - y0, n = tm ? Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / PACE)) : 1;
  let free = true;
  for (let k = 1; k <= n; k++) { W[2] = x0 + (dx * (k - 1)) / n; W[3] = y0 + (dy * (k - 1)) / n; W[4] = x0 + (dx * k) / n; W[5] = y0 + (dy * k) / n; free = turn(L, tm, body); }
  return free;
}
/** wrap() for a short way @param {Line} L @param {Solids | null} tm @param {boolean} body */
function turn(L, tm, body) {
  const V = L.at, way = body ? 1 : -1, x1 = W[4], y1 = W[5];
  let x0 = W[2], y0 = W[3];
  while (L.np > 0) {
    const k = body ? L.np - 1 : 0, u = body ? k - 1 : 1, has = u >= 0 && u < L.np, ux = has ? V[u * 2] : W[0], uy = has ? V[u * 2 + 1] : W[1];
    const vx = V[k * 2], vy = V[k * 2 + 1];
    if (((vx - ux) * (y1 - vy) - (vy - uy) * (x1 - vx)) * L.side[k] * way >= 0) break;
    if (!body) { V.copyWithin(0, 2); L.side.copyWithin(0, 1); }
    L.np--;
  }
  for (let go = 0; tm; go++) {
    const k = body ? L.np - 1 : 0, vx = L.np ? V[k * 2] : W[0], vy = L.np ? V[k * 2 + 1] : W[1];
    Q[0] = vx; Q[1] = vy; Q[2] = x1; Q[3] = y1;
    if (sees(tm)) return true;
    let cx = HIT[0], cy = HIT[1], lo = 0, hi = 1;
    Q[2] = x0; Q[3] = y0;
    if (go > 3 || L.np === CORNERS || !sees(tm)) return false;      // (there was something between them already: no telling which way round)
    for (let q = 0; q < 14; q++) {                            // the first place on its way where it touches
      const m = (lo + hi) / 2;
      Q[2] = x0 + (x1 - x0) * m; Q[3] = y0 + (y1 - y0) * m;
      if (sees(tm)) lo = m; else { hi = m; cx = HIT[0]; cy = HIT[1]; }
    }
    const side = Math.sign((x0 - vx) * (y1 - vy) - (y0 - vy) * (x1 - vx)), lx = x0 + (x1 - x0) * hi - vx, ly = y0 + (y1 - y0) * hi - vy, l = Math.sqrt(lx * lx + ly * ly);
    if (side === 0 || l < 1e-6) return false;
    const nx = (side * ly) / l, ny = (-side * lx) / l;        // across the line, to the side it came from
    // the px it hit may be one beside the corner: on to the one that stands out farthest that way. It is near, and before the
    // end, or there is no corner: the end itself ran into a wall, and that is for the mover of whatever is on it
    let out = 0;
    for (let on = true; on;) {
      let far = 1e-3, sx = 0, sy = 0;
      for (let d = 0; d < 8; d++) { const p = DX[d] * nx + DY[d] * ny; if (p > far && tm.solidAt(cx + DX[d], cy + DY[d])) { far = p; sx = DX[d]; sy = DY[d]; } }
      on = sx !== 0 || sy !== 0;
      if (on) { cx += sx; cy += sy; out += far; }
      if (out > 1.6) return false;
    }
    const e = Math.sqrt((x1 - vx) * (x1 - vx) + (y1 - vy) * (y1 - vy));
    if ((cx + 0.5 - vx) * (x1 - vx) + (cy + 0.5 - vy) * (y1 - vy) > (e - 0.5) * e) return false;
    // the free px beside the corner on that side. A true corner has three; the one across is meant
    let best = 0, bx = 0, by = 0;
    for (let d = 0; d < 8; d++) {
      const dx = DX[d], dy = DY[d];
      if (tm.solidAt(cx + dx, cy + dy)) continue;
      let s = (dx * nx + dy * ny) / (dx && dy ? Math.SQRT2 : 1);
      if (s <= 0.05) continue;
      if (dx && dy && !tm.solidAt(cx + dx, cy) && !tm.solidAt(cx, cy + dy)) s += 1;
      if (s > best) { best = s; bx = dx; by = dy; }
    }
    if (best === 0) return false;
    const at = body ? L.np : 0;
    if (!body) { V.copyWithin(2, 0); L.side.copyWithin(1, 0); }
    V[at * 2] = cx + bx + 0.5; V[at * 2 + 1] = cy + by + 0.5; L.side[at] = side * way; L.np++;
    const px = V[at * 2] - vx, py = V[at * 2 + 1] - vy;
    L.path[1] += Math.sqrt(px * px + py * py) + Math.sqrt((lx - px) * (lx - px) + (ly - py) * (ly - py)) - l;
    x0 += (x1 - x0) * lo; y0 += (y1 - y0) * lo;
  }
  return true;
}

/**
 * Is px k of the n + 1 a thin line from px (X0, Y0) to (X1, Y1) covers a solid one? Left in HIT. (On a tie of two px the drawn
 * line may take either: both count.) Whole numbers only. @param {Solids} tm
 */
function pxSolid(tm, /** @type {number} */ X0, /** @type {number} */ Y0, /** @type {number} */ X1, /** @type {number} */ Y1, /** @type {number} */ k, /** @type {number} */ n) {
  const u = (X1 - X0) * k * 2 + n, v = (Y1 - Y0) * k * 2 + n;   // (rounded division by n, in whole numbers)
  const X = (X0 + Math.floor(u / (2 * n))) | 0, Y = (Y0 + Math.floor(v / (2 * n))) | 0;
  HIT[0] = X; HIT[1] = Y;
  if (tm.solidAt(X, Y)) return true;
  if (u % (2 * n) === 0 && tm.solidAt(X - 1, Y)) { HIT[0] = X - 1; return true; }
  if (v % (2 * n) === 0 && tm.solidAt(X, Y - 1)) { HIT[1] = Y - 1; return true; }
  return false;
}

/** Is a line free of solids where it was left? @param {Line} L @param {Solids} tm */
function open(L, tm) {
  let x = L.ends[0], y = L.ends[1];
  for (let k = 0; k <= L.np; k++) {
    const from = k < L.np ? L.at : L.ends, o = k < L.np ? k * 2 : 2;
    Q[0] = x; Q[1] = y; Q[2] = x = from[o]; Q[3] = y = from[o + 1];
    if (!sees(tm)) return false;
  }
  return true;
}

/** The length of a line from its fixed end (ax, ay) to its last corner, which it leaves in W[0], W[1]. @param {Line} L @param {number} ax @param {number} ay */
function along(L, ax, ay) {
  let d = 0;
  for (let k = 0; k < L.np; k++) { const x = L.at[k * 2], y = L.at[k * 2 + 1]; d += Math.sqrt((x - ax) * (x - ax) + (y - ay) * (y - ay)); ax = x; ay = y; }
  W[0] = ax; W[1] = ay;
  return d;
}

/**
 * How many points a skin has rolled on between two drawn states: the shift of A's points that lays them nearest to B's.
 * (x at i, y at i + the offset.) @param {Ring} r @param {Float32Array} A @param {number} ao @param {Float32Array} Bx @param {Float32Array} By @param {number} bo
 */
function rolled(r, A, ao, Bx, By, bo) {
  let best = Infinity, at = 0;
  for (let k = 0; k < r.count; k++) {
    let s = 0;
    for (let i = 0; i < r.count && s < best; i++) { const a = r.first + (i + k) % r.count, b = r.first + i, dx = A[a] - Bx[b], dy = A[ao + a] - By[bo + b]; s += dx * dx + dy * dy; }
    if (s < best) { best = s; at = k; }
  }
  return at;
}

/** which of two drawn states stick j is taken from while they mix: 0..1, evenly spread @param {number} j */
const pick = (j) => { const v = (j + 0.5) * 0.6180339887; return v - Math.floor(v); };

/**
 * @typedef {ReturnType<typeof createVerlet>} VerletSim
 */

const VERLET_OPTIONS = takes('createVerlet', 'gravity gravityX damping iterations windResponse friction capacity');
const COUPLE_OPTIONS = takes('verlet.couple', 'ox oy mass');
const STICK_OPTIONS = often(takes('verlet.addStick', 'length stiffness mode:both|pull|push tear collide'));
const POINT_OPTIONS = often(takes('verlet.addPoint', 'pinned mass collide'));

/** @param {VerletOptions} [opts] */
export function createVerlet(opts = {}) {
  VERLET_OPTIONS(opts);
  let cap = opts.capacity ?? 32;
  let stickCap = cap * 2;
  let x = new Float32Array(cap), y = new Float32Array(cap);
  let px = new Float32Array(cap), py = new Float32Array(cap);
  let invMass = new Float32Array(cap);
  let flags = new Uint8Array(cap);          // P_* bits
  let stickA = new Uint16Array(stickCap), stickB = new Uint16Array(stickCap);
  let stickLen = new Float32Array(stickCap), stickStiff = new Float32Array(stickCap);
  let stickMode = new Uint8Array(stickCap), stickTear = new Float32Array(stickCap);
  let stickMade = new Uint8Array(stickCap); // bit0 = meets tiles, above it the mode it was made with (mend)
  /** @type {Array<{ i: number, target: { x: number, y: number }, ox: number, oy: number }>} */
  const anchors = [];
  /** @type {Couple[]} */
  const couples = [];
  /** @type {Ring[]} */
  const rings = [];
  const windOut = new Float32Array(2);
  let lineSticks = 0;                       // sticks that meet tiles
  let tears = false;                        // some stick can break by itself
  let stale = true;                         // the lines of the couples must be looked up again
  let told = 0;                             // entries of sim.torn that the last step has shown
  // while `mixed`, x, y and stickMode hold a mix of two states for drawing, and the live ones wait in these
  let mixed = false, liveX = new Float32Array(0), liveY = liveX, liveMode = new Uint8Array(0);
  let turned = new Float32Array(0);         // scratch for a skin that rolled
  /** scratch a state is packed in, floats and then bytes: the full one, and what is drawn */
  const full = { F: new Float32Array(0), U: new Uint8Array(0) }, seen = { F: full.F, U: full.U };

  /** @template {Float32Array | Uint16Array | Uint8Array} A @param {A} a @param {number} n @returns {A} */
  const grow = (a, n) => {
    const b = /** @type {A} */ (new (/** @type {any} */ (a.constructor))(n));
    b.set(a);
    return b;
  };

  /** the live state back in x, y and stickMode */
  const unmix = () => {
    for (let i = 0; i < sim.count; i++) { x[i] = liveX[i]; y[i] = liveY[i]; }
    for (let j = 0; j < sim.stickCount; j++) stickMode[j] = liveMode[j];
    mixed = false;
  };

  // ---- sticks against solids ----
  /** The free ends of a stick back on their way, to the share f of it. @param {number} a @param {number} b @param {number} wa @param {number} wb @param {number} f */
  const goBack = (a, b, wa, wb, f) => {
    if (wa > 0) { x[a] = px[a] + (x[a] - px[a]) * f; y[a] = py[a] + (y[a] - py[a]) * f; flags[a] |= P_TOUCH | P_NEXT; }
    if (wb > 0) { x[b] = px[b] + (x[b] - px[b]) * f; y[b] = py[b] + (y[b] - py[b]) * f; flags[b] |= P_TOUCH | P_NEXT; }
    return true;
  };
  /** Put stick j back out of the solids. True when it had to move. @param {number} j @param {Solids} tm @param {boolean} walk look along its way too */
  const clear = (j, tm, walk) => {
    const a = stickA[j], b = stickB[j], wa = flags[a] & P_BODY ? 0 : invMass[a], wb = flags[b] & P_BODY ? 0 : invMass[b];
    if (!(stickMade[j] & 1) || stickMode[j] === STICK_DEAD || wa + wb === 0) return false;
    const X0 = Math.floor(x[a]) | 0, Y0 = Math.floor(y[a]) | 0, X1 = Math.floor(x[b]) | 0, Y1 = Math.floor(y[b]) | 0, n = Math.max(1, Math.abs(X1 - X0), Math.abs(Y1 - Y0));
    let k0 = 0, k1 = n, s0 = -1, s1 = -1;
    // a fixed end may sit in the wall it is fixed to
    if (wa === 0) while (k0 < n && k0 < 8 && pxSolid(tm, X0, Y0, X1, Y1, k0, n)) k0++;
    if (wb === 0) while (k1 > k0 && n - k1 < 8 && pxSolid(tm, X0, Y0, X1, Y1, k1, n)) k1--;
    for (let k = k0; k <= k1; k++) {
      if (pxSolid(tm, X0, Y0, X1, Y1, k, n)) { if (s0 < 0) s0 = k; s1 = k; } else if (s0 >= 0) break;
    }
    const far = Math.max(wa && Math.abs(x[a] - px[a]), wa && Math.abs(y[a] - py[a]), wb && Math.abs(x[b] - px[b]), wb && Math.abs(y[b] - py[b]));
    const known = !((flags[a] | flags[b]) & P_LOOSE);          // px, py is where it was, and that was free
    if (s0 >= 0 && known && far > 0 && far < sim.friction * STILL) return goBack(a, b, wa, wb, 0);      // it hardly moved: friction holds it
    if (s0 < 0) {
      // free where it is. It may have jumped over something: walk it there in steps of 2 px
      if (!walk || far <= 2) return false;
      for (let q = 1, steps = Math.ceil(far / 2); q < steps; q++) {
        const t = q / steps, qx = px[a] + (x[a] - px[a]) * t, qy = py[a] + (y[a] - py[a]) * t, ex = px[b] + (x[b] - px[b]) * t - qx, ey = py[b] + (y[b] - py[b]) * t - qy;
        for (let k = k0; k <= k1; k++) {
          if (!tm.solidAt(Math.floor(qx + (ex * k) / n) | 0, Math.floor(qy + (ey * k) / n) | 0)) continue;
          return goBack(a, b, wa, wb, (q - 1) / steps);
        }
      }
      return false;
    }
    const endB = s1 === k1;
    let k = endB ? s1 : s0;
    if (endB !== (s0 === k0)) {                               // one end is inside: out the way it came
      Q[0] = endB ? x[b] : x[a]; Q[1] = endB ? y[b] : y[a]; Q[2] = endB ? px[b] : px[a]; Q[3] = endB ? py[b] : py[a];
      leave(tm);
    } else {                                                  // the middle is, or all of it: across the line, as far as its deepest px needs
      const steep = Math.abs(Y1 - Y0) > Math.abs(X1 - X0), mid = (s0 + s1) / (2 * n);
      const old = !known ? 0 : steep ? px[a] + (px[b] - px[a]) * mid - x[a] - (x[b] - x[a]) * mid : py[a] + (py[b] - py[a]) * mid - y[a] - (y[b] - y[a]) * mid;
      const most = Math.max(6, Math.ceil(Math.abs(old)) + 2);
      let best = Infinity;
      for (let way = -1; way <= 1; way += 2) {
        const far = old * way < -0.5;                         // out at the far side of what it came into? By a hair, when there is no other way
        let need = 0, at = s0;
        for (let q = s0; q <= s1; q++) {
          pxSolid(tm, X0, Y0, X1, Y1, q, n);
          const X = HIT[0], Y = HIT[1], u = q / n, here = steep ? x[a] + (x[b] - x[a]) * u : y[a] + (y[b] - y[a]) * u, cell = steep ? X : Y;
          let c = 1;
          while (c <= most && tm.solidAt(steep ? X + c * way : X, steep ? Y : Y + c * way)) c++;
          const d = c > most ? Infinity : Math.abs((way > 0 ? cell + c + SKIN : cell - c + 1 - SKIN) - (Math.floor(here) === cell ? here : cell + 0.5));
          if (d > need) { need = d; at = q; }
        }
        if (far) need = need > 1.5 ? Infinity : need + 100;
        if (need < best) { best = need; k = at; const by = (far ? need - 100 : need) * way; OUT[0] = steep ? by : 0; OUT[1] = steep ? 0 : by; }
      }
      if (best === Infinity) return goBack(a, b, wa, wb, 0);
    }
    const ub = k / n, ua = 1 - ub, s = wa * ua * ua + wb * ub * ub;
    if (s === 0) return false;
    const fa = Math.min(3, (wa * ua) / s), fb = Math.min(3, (wb * ub) / s);
    x[a] += OUT[0] * fa; y[a] += OUT[1] * fa; x[b] += OUT[0] * fb; y[b] += OUT[1] * fb;
    flags[a] |= fa > 0.3 ? P_TOUCH | P_NEXT : P_NEXT;
    flags[b] |= fb > 0.3 ? P_TOUCH | P_NEXT : P_NEXT;
    return true;
  };

  /**
   * Put all of them out. A stick that moves may push its neighbour in, so a few rounds, after the first one only for the
   * sticks at a point that moved. @param {Solids} tm @param {boolean} all false: start with those
   */
  const clearAll = (tm, all) => {
    const m = sim.stickCount, n = sim.count;
    for (let go = 0, hit = true; hit && go < 6; go++) {
      hit = false;
      for (let j = 0; j < m; j++) if ((all && go === 0) || (flags[stickA[j]] | flags[stickB[j]]) & (P_MOVED | P_NEXT)) if (clear(j, tm, all && go === 0)) hit = true;
      for (let i = 0; i < n; i++) flags[i] = flags[i] & P_NEXT ? (flags[i] & ~P_NEXT) | P_MOVED : flags[i] & ~P_MOVED;
    }
    for (let i = 0; i < n; i++) flags[i] &= ~P_MOVED;
  };

  // ---- coupled bodies ----
  // A coupled body hangs on lines: ways along whole sticks to the nearest fixed points. A tight line is as long as its
  // sticks and runs straight from corner to corner of the solids between. That length holds the body, not the places of
  // the light points on it, so a swing keeps its height however few iterations the rope gets.

  /** Look up the lines of c. @param {Couple} c */
  const findLines = (c) => {
    const n = sim.count, m = sim.stickCount, far = new Float64Array(n).fill(Infinity), by = new Int32Array(n).fill(-1), deg = new Uint16Array(n);
    far[c.i] = 0;
    for (let j = 0; j < m; j++) if (stickMode[j] !== STICK_DEAD) { deg[stickA[j]]++; deg[stickB[j]]++; }
    for (let go = true; go;) {
      go = false;
      for (let j = 0; j < m; j++) {
        if (stickMode[j] >= STICK_PUSH) continue;             // neither a spacer nor a torn stick holds anything
        const a = stickA[j], b = stickB[j], l = stickLen[j];
        if (far[a] + l < far[b] - 1e-6) { far[b] = far[a] + l; by[b] = j; go = true; }
        if (far[b] + l < far[a] - 1e-6) { far[a] = far[b] + l; by[a] = j; go = true; }
      }
    }
    const pins = [];
    for (let i = 0; i < n; i++) if (invMass[i] === 0 && !(flags[i] & P_BODY) && far[i] < Infinity) pins.push(i);
    pins.sort((p, q) => far[p] - far[q] || p - q);
    c.lines = [];
    for (let k = 0; k < pins.length && c.lines.length < LINES; k++) {
      const pts = [pins[k]], sticks = [];
      let i = pins[k], chain = true;
      do {
        const j = by[i];
        i = stickA[j] === i ? stickB[j] : stickA[j];
        sticks.push(j); pts.push(i);
        if (i !== c.i && deg[i] !== 2) chain = false;
      } while (i !== c.i && invMass[i] !== 0);                // (behind a nearer fixed point: that one holds)
      if (i === c.i) c.lines.push({ pts: Int32Array.from(pts), sticks: Int32Array.from(sticks), chain, at: new Float32Array(CORNERS * 2), side: new Float32Array(CORNERS), np: -1, how: SLACK, ends: new Float32Array(4), path: new Float32Array(2) });
    }
  };

  /** Where point i will be when its mover has stopped it at a solid: on its way as far as that is free. Left in Q[0], Q[1]. @param {number} i @param {Solids | null} tm */
  const stop = (i, tm) => {
    Q[0] = x[i]; Q[1] = y[i];
    for (let k = 0; tm && k < 6 && tm.solidAt(Math.floor(Q[0]) | 0, Math.floor(Q[1]) | 0); k++) { Q[0] = k < 5 ? (Q[0] + px[i]) / 2 : px[i]; Q[1] = k < 5 ? (Q[1] + py[i]) / 2 : py[i]; }
  };

  /** @param {Line} L */
  const restOf = (L) => { let l = 0; for (let k = 0; k < L.sticks.length; k++) l += stickLen[L.sticks[k]]; return l; };

  /** Pull a line taut along its points, which lie at X, Y: along the px drawn, which are free. @param {Line} L @param {Solids | null} tm @param {Float32Array} X @param {Float32Array} Y */
  const lay = (L, tm, X, Y) => {
    const E = L.ends;
    let a = L.pts[0], free = true;
    L.np = 0; W[0] = W[4] = E[0] = X[a]; W[1] = W[5] = E[1] = Y[a];
    for (let k = 1; k < L.pts.length; k++) {
      const b = L.pts[k], X0 = Math.floor(X[a]), Y0 = Math.floor(Y[a]), dx = Math.floor(X[b]) - X0, dy = Math.floor(Y[b]) - Y0, n = tm ? Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / PACE) : 0;
      for (let q = 1; q < n; q++) { W[2] = W[4]; W[3] = W[5]; W[4] = Math.round(X0 + (dx * q) / n) + 0.5; W[5] = Math.round(Y0 + (dy * q) / n) + 0.5; turn(L, tm, true); }
      W[2] = W[4]; W[3] = W[5]; W[4] = X[b]; W[5] = Y[b];
      free = turn(L, tm, true);
      a = b;
    }
    E[2] = X[a]; E[3] = Y[a];
    const over = along(L, E[0], E[1]) + Math.sqrt((E[2] - W[0]) * (E[2] - W[0]) + (E[3] - W[1]) * (E[3] - W[1])) - restOf(L);
    if (free || L.how !== STUCK) L.path[1] = Math.max(0, over);      // too short for that: it draws in slowly
    L.how = free ? TIGHT : STUCK;
  };

  /** Keep a coupled point within reach of its fixed points. @param {Couple} c @param {Solids | null} tm */
  const hold = (c, tm) => {
    const i = c.i, all = c.lines.length;
    for (let round = all > 1 ? 4 : 1; round > 0; round--) for (let q = 0; q < all; q++) {
      const L = c.lines[q], V = L.at, E = L.ends, ax = x[L.pts[0]], ay = y[L.pts[0]];
      if (L.np < 0) lay(L, tm, px, py);
      if (tm) for (let k = L.np - 1; k >= 0; k--) {           // a corner that is gone (a block that broke) holds nothing
        const cx = Math.floor(V[k * 2]) | 0, cy = Math.floor(V[k * 2 + 1]) | 0;
        let solid = false;
        for (let d = 0; d < 8 && !solid; d++) solid = tm.solidAt(cx + DX[d], cy + DY[d]);
        if (!solid) { V.copyWithin(k * 2, k * 2 + 2); L.side.copyWithin(k, k + 1); L.np--; }
      }
      let free = !tm || open(L, tm);                          // (a solid that moves may have come between)
      if (ax !== E[0] || ay !== E[1]) {                       // the fixed end rides something
        W[0] = E[2]; W[1] = E[3]; W[2] = E[0]; W[3] = E[1]; W[4] = E[0] = ax; W[5] = E[1] = ay;
        free = wrap(L, tm, false) && free;
      }
      W[0] = ax; W[1] = ay; W[2] = E[2]; W[3] = E[3]; W[4] = px[i]; W[5] = py[i];
      if (Math.abs(W[4] - W[2]) + Math.abs(W[5] - W[3]) > 0.01) free = wrap(L, tm, true) && free;      // where its owner put the body
      const corners = L.np;
      stop(i, tm);                                            // (the line must not lie round the wall that stops the body)
      E[2] = Q[0]; E[3] = Q[1]; W[2] = px[i]; W[3] = py[i]; W[4] = E[2]; W[5] = E[3];
      free = wrap(L, tm, true) && free;
      if (!free && L.how !== STUCK) L.how = LOST; else if (free) L.how = TIGHT;
      L.path[1] = Math.max(0, L.path[1] - Math.max(GIVE, L.path[1] * 0.02));
      const rest = restOf(L) + L.path[1];
      const used = along(L, ax, ay), vx = W[0], vy = W[1], R = Math.max(1, rest - used), qx = x[i] - vx, qy = y[i] - vy, d2 = qx * qx + qy * qy;
      if (d2 <= R * R) { L.path[0] = used + Math.sqrt(d2); if (free && rest - L.path[0] > LOOSE + rest * 0.01) L.how = SLACK; continue; }
      // pulled along the line as it lay at the start of the tick: such a pull does no work, so a swing keeps its height
      const ox = px[i] - vx, oy = py[i] - vy, ol = Math.sqrt(ox * ox + oy * oy), p = ol > 1e-6 ? (qx * ox + qy * oy) / ol : 0, disc = p * p - d2 + R * R;
      const gx = x[i] - px[i], gy = y[i] - py[i];
      if (p > 0 && disc > 0) { const mu = (p - Math.sqrt(disc)) / ol; x[i] -= ox * mu; y[i] -= oy * mu; }
      else { const k = R / Math.sqrt(d2); x[i] = vx + qx * k; y[i] = vy + qy * k; }
      if (L.np > corners) {                                   // caught on a corner in mid-step: that gives it no speed
        const hx = x[i] - px[i], hy = y[i] - py[i], k = Math.sqrt((gx * gx + gy * gy) / (hx * hx + hy * hy));
        if (k < 1) { x[i] = px[i] + hx * k; y[i] = py[i] + hy * k; }
      }
      L.path[0] = used + R;
    }
  };

  /** The points of a line that is all but tight lie where a tight one lies. @param {Couple} c */
  const straighten = (c) => {
    for (let q = 0; q < c.lines.length; q++) {
      const L = c.lines[q], V = L.at, n = L.sticks.length;
      if (!L.chain || n < 2 || L.how >= LOST) continue;
      const rest = restOf(L), loose = Math.max(0, (rest - L.path[0]) / (LOOSE + rest * 0.01));
      if (loose >= 1) continue;
      let m0 = 0, sx = x[L.pts[0]], sy = y[L.pts[0]], arc = 0;
      for (let k = 0; k <= L.np; k++) {
        const end = k === L.np, tx = end ? x[c.i] : V[k * 2], ty = end ? y[c.i] : V[k * 2 + 1];
        arc += Math.sqrt((tx - sx) * (tx - sx) + (ty - sy) * (ty - sy));
        const m1 = end ? n : Math.min(n - L.np + k, Math.max(m0 + 1, Math.round((arc / L.path[0]) * n)));      // the point that sits on this corner
        if (m1 <= m0) continue;
        for (let m = m0 + 1; m <= m1 && m < n; m++) {
          const u = (m - m0) / (m1 - m0), i = L.pts[m], mx = (sx + (tx - sx) * u - x[i]) * (1 - loose), my = (sy + (ty - sy) * u - y[i]) * (1 - loose);
          x[i] += mx; y[i] += my;
          if (Math.abs(mx) + Math.abs(my) > 4) { px[i] = x[i]; py[i] = y[i]; flags[i] |= P_LOOSE; }      // put there, not thrown there
        }
        m0 = m1; sx = tx; sy = ty;
      }
    }
  };

  // ---- skins ----
  /** Pull a skin towards its outline, moved and turned to where it lies now (the best fit), as large as its pressure makes it. That turns nothing by itself, and no dent can snap through and stay. @param {Ring} r */
  const recall = (r) => {
    const n = r.count, f = r.first, O = r.shape;
    let mx = 0, my = 0, c = 0, s = 0;
    for (let i = 0; i < n; i++) { mx += x[f + i]; my += y[f + i]; }
    mx /= n; my /= n;
    for (let i = 0; i < n; i++) {
      const ox = O[i * 2], oy = O[i * 2 + 1], qx = x[f + i] - mx, qy = y[f + i] - my;
      c += ox * qx + oy * qy; s += ox * qy - oy * qx;
    }
    const l = Math.sqrt(c * c + s * s);
    if (l < 1e-6) return;
    const k = Math.sqrt(Math.max(0, r.pressure)) / l;
    c *= k; s *= k;
    for (let i = 0; i < n; i++) {
      if (invMass[f + i] === 0) continue;
      const ox = O[i * 2], oy = O[i * 2 + 1];
      x[f + i] += (mx + ox * c - oy * s - x[f + i]) * r.hold; y[f + i] += (my + ox * s + oy * c - y[f + i]) * r.hold;
    }
  };

  // ---- the saved state ----
  /** Show the state Q[0] of the way from the drawn one in `tail` to the live one. @param {Uint8Array} tail */
  const mix = (tail) => {
    const n = sim.count, m = sim.stickCount, level = Q[0];
    if (liveX.length !== n) { liveX = new Float32Array(n); liveY = new Float32Array(n); }
    if (liveMode.length !== m) liveMode = new Uint8Array(m);
    scratch(seen, n * 2, m);
    const F = seen.F, U = seen.U;
    for (let k = 0; k < U.length; k++) U[k] = tail[k];
    for (let q = 0; q < rings.length; q++) {                    // a skin that rolled: point for point it would shrink on the way
      const r = rings[q], k = rolled(r, F, n, x, y, 0);
      for (let g = 0; k && g < 2; g++) {
        for (let i = 0; i < r.count; i++) turned[i] = F[g * n + r.first + (i + k) % r.count];
        for (let i = 0; i < r.count; i++) F[g * n + r.first + i] = turned[i];
      }
    }
    for (let i = 0; i < n; i++) {
      liveX[i] = x[i]; liveY[i] = y[i];
      x[i] = F[i] + (x[i] - F[i]) * level; y[i] = F[n + i] + (y[i] - F[n + i]) * level;
    }
    for (let j = 0; j < m; j++) { liveMode[j] = stickMode[j]; if (pick(j) >= level) stickMode[j] = U[n * 8 + j]; }
    mixed = true;
  };
  const stateFloats = () => sim.count * 5 + sim.stickCount + rings.length + couples.length * LINES * LINE_FLOATS;
  /** room for nf floats and nb bytes in one of the two @param {typeof full} p @param {number} nf @param {number} nb */
  const scratch = (p, nf, nb) => {
    if (p.F.length === nf && p.U.length === nf * 4 + nb) return;
    const buf = new ArrayBuffer((nf * 4 + nb + 3) & ~3);
    p.F = new Float32Array(buf, 0, nf); p.U = new Uint8Array(buf, 0, nf * 4 + nb);
  };
  /** n floats of a, to or from place k of the scratch. Returns the place after them. @param {Float32Array} a @param {number} n @param {number} k @param {boolean} out */
  const run = (a, n, k, out) => {
    const F = full.F;
    if (out) for (let i = 0; i < n; i++) a[i] = F[k + i]; else for (let i = 0; i < n; i++) F[k + i] = a[i];
    return k + n;
  };
  /** Walk the full state: into the scratch, or out of it. @param {boolean} out */
  const walk = (out) => {
    const n = sim.count, m = sim.stickCount, F = full.F, U = full.U;
    let k = 0, b = stateFloats() * 4;
    k = run(x, n, k, out); k = run(y, n, k, out); k = run(px, n, k, out); k = run(py, n, k, out);
    if (out) for (let i = 0; i < n; i++) if ((invMass[i] === 0) !== (F[k + i] === 0)) stale = true;
    k = run(invMass, n, k, out); k = run(stickLen, m, k, out);
    for (let q = 0; q < rings.length; q++, k++) if (out) rings[q].pressure = F[k]; else F[k] = rings[q].pressure;
    for (let i = 0; i < n; i++, b++) if (out) flags[i] = U[b]; else U[b] = flags[i];
    if (out) sim.dead = 0;
    for (let j = 0; j < m; j++, b++) {
      if (!out) { U[b] = stickMode[j]; continue; }
      if (stickMode[j] !== U[b]) stale = true;
      stickMode[j] = U[b];
      if (stickMode[j] === STICK_DEAD) sim.dead++;
    }
    if (out && stale) for (let q = 0; q < couples.length; q++) findLines(couples[q]);
    for (let q = 0; q < couples.length * LINES; q++) {
      const L = couples[Math.floor(q / LINES)].lines[q % LINES];
      if (!L) { k += LINE_FLOATS; continue; }
      if (out) { L.np = F[k]; L.how = F[k + 1]; } else { F[k] = stale ? -1 : L.np; F[k + 1] = L.how; }
      k = run(L.ends, 4, k + 2, out); k = run(L.path, 2, k, out); k = run(L.at, CORNERS * 2, k, out); k = run(L.side, CORNERS, k, out);
    }
    if (out) stale = false;
  };

  const sim = {
    /** number of points / sticks in use */
    count: 0,
    stickCount: 0,
    gravity: opts.gravity ?? 600 * unitOf(),            // px/s² at 640 × 360; follows the frame (core/scale.js)
    gravityX: opts.gravityX ?? 0,
    damping: opts.damping ?? 0.985,
    iterations: opts.iterations ?? 4,
    windResponse: opts.windResponse ?? 2,
    friction: opts.friction ?? 0.5,
    /** current positions (valid for indices < count). Re-read these properties after addPoint: growth replaces the arrays. */
    x, y,
    /** previous positions (velocity = (x - px) / dt) */
    px, py,
    invMass,
    stickA, stickB, stickLen,
    /** STICK_* per stick; STICK_DEAD = torn or cut (what a drawer asks) */
    stickMode,
    /** sticks that are torn or cut now (0 = whole) */
    dead: 0,
    /** the sticks that went since the step before the last one, and how many: read them after each step for a sound or a spark (64 at most) */
    torn: new Int32Array(TORN),
    tornCount: 0,

    /**
     * @param {number} X @param {number} Y
     * @param {{ pinned?: boolean, mass?: number, collide?: boolean }} [o]
     * @returns {number} point index
     */
    addPoint(X, Y, o = {}) {
      POINT_OPTIONS(o);
      if (sim.count === cap) {
        cap *= 2;
        sim.x = x = grow(x, cap); sim.y = y = grow(y, cap);
        sim.px = px = grow(px, cap); sim.py = py = grow(py, cap);
        sim.invMass = invMass = grow(invMass, cap);
        flags = grow(flags, cap);
      }
      const i = sim.count++;
      x[i] = px[i] = X;
      y[i] = py[i] = Y;
      invMass[i] = o.pinned ? 0 : 1 / (o.mass ?? 1);
      flags[i] = o.collide === false ? 0 : P_TILES;
      return i;
    },

    /**
     * Join two points. Length defaults to their current distance. `tear`: it breaks when it is stretched past
     * tear × its length (0 = never). `collide`: the whole stick stays out of env.tilemap, not only its ends.
     * @param {number} a @param {number} b
     * @param {{ length?: number, stiffness?: number, mode?: 'both' | 'pull' | 'push', tear?: number, collide?: boolean }} [o]
     * @returns {number} stick index
     */
    addStick(a, b, o = {}) {
      STICK_OPTIONS(o);
      if (sim.stickCount === stickCap) {
        stickCap *= 2;
        sim.stickA = stickA = grow(stickA, stickCap); sim.stickB = stickB = grow(stickB, stickCap);
        sim.stickLen = stickLen = grow(stickLen, stickCap); stickStiff = grow(stickStiff, stickCap);
        sim.stickMode = stickMode = grow(stickMode, stickCap); stickTear = grow(stickTear, stickCap); stickMade = grow(stickMade, stickCap);
      }
      const j = sim.stickCount++;
      stickA[j] = a; stickB[j] = b;
      stickLen[j] = o.length ?? Math.hypot(x[b] - x[a], y[b] - y[a]);
      stickStiff[j] = o.stiffness ?? 1;
      stickMode[j] = MODES[o.mode ?? 'both'];
      stickTear[j] = o.tear ?? 0;
      if (stickTear[j] > 0) tears = true;
      stickMade[j] = (stickMode[j] << 1) | (o.collide ? 1 : 0);
      if (o.collide) { lineSticks++; flags[a] |= P_LINE; flags[b] |= P_LINE; }
      stale = true;
      return j;
    },

    /** @param {number} j @param {number} len */
    setStickLength(j, len) { stickLen[j] = len; },

    /** Break stick j. False when it was gone already. @param {number} j */
    snap(j) {
      if (mixed) unmix();
      if (stickMode[j] === STICK_DEAD) return false;
      stickMode[j] = STICK_DEAD;
      sim.dead++;
      if (sim.tornCount < TORN) sim.torn[sim.tornCount++] = j;
      stale = true;
      return true;
    },

    /** Break every stick that crosses the line (x0, y0) to (x1, y1): a blade, an arrow, a claw. Returns how many. @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 */
    cut(x0, y0, x1, y1) {
      if (mixed) unmix();
      const ex = x1 - x0, ey = y1 - y0;
      let n = 0;
      for (let j = 0; j < sim.stickCount; j++) {
        if (stickMode[j] === STICK_DEAD) continue;
        const ax = x[stickA[j]], ay = y[stickA[j]], bx = x[stickB[j]], by = y[stickB[j]];
        if (ex * (ay - y0) - ey * (ax - x0) > 0 === ex * (by - y0) - ey * (bx - x0) > 0) continue;                      // both ends on one side
        if ((bx - ax) * (y0 - ay) - (by - ay) * (x0 - ax) > 0 === (bx - ax) * (y1 - ay) - (by - ay) * (x1 - ax) > 0) continue;
        sim.snap(j); n++;
      }
      return n;
    },

    /** Make every torn stick whole again (the points stay where they are). */
    mend() {
      if (mixed) unmix();
      for (let j = 0; j < sim.stickCount; j++) stickMode[j] = stickMade[j] >> 1;
      sim.dead = sim.tornCount = told = 0;
      stale = true;
    },

    /** Fix a point in place (optionally move it there first). */
    pin(i, X = x[i], Y = y[i]) {
      if (mixed) unmix();
      if (invMass[i] !== 0) stale = true;
      invMass[i] = 0;
      x[i] = px[i] = X;
      y[i] = py[i] = Y;
    },

    /** Release a pinned, attached or coupled point (mass 1 unless given). */
    unpin(i, mass = 1) {
      if (mixed) unmix();
      invMass[i] = 1 / mass;
      for (let k = anchors.length - 1; k >= 0; k--) if (anchors[k].i === i) anchors.splice(k, 1);
      for (let k = couples.length - 1; k >= 0; k--) if (couples[k].i === i) { flags[i] = (flags[i] & ~P_BODY) | couples[k].tiles; couples.splice(k, 1); }
      stale = true;
    },

    /**
     * Glue a point to a moving object: every step it is placed at target.x + ox, target.y + oy.
     * @param {number} i @param {{ x: number, y: number }} target @param {number} [ox] @param {number} [oy]
     */
    attach(i, target, ox = 0, oy = 0) {
      sim.unpin(i);
      invMass[i] = 0;
      anchors.push({ i, target, ox, oy });
      x[i] = px[i] = target.x + ox;
      y[i] = py[i] = target.y + oy;
    },

    /**
     * Hang a body on point i, and let it feel the pull: attach() with an answer. Each tick: add the body's own forces to
     * its velocity, step(), reaction(i, out), add `out` to its velocity, and move it by that velocity through its mover
     * (which keeps it out of the walls). `mass`: how heavy it is beside the points (1 each). Default Infinity: the line
     * is light, the body feels only its length. A number: the weight, wind and inertia of the points pull it too (a
     * kite, a parachute, a heavy chain); that costs energy, and needs iterations of about `mass`.
     * @param {number} i @param {Body} body @param {{ ox?: number, oy?: number, mass?: number }} [o] ox, oy: from the body's x, y to the point
     */
    couple(i, body, o = {}) {
      COUPLE_OPTIONS(o);
      if (!Number.isFinite(body.x + body.y + body.vx + body.vy)) throw new Error('couple(i, body): the body needs numbers in x, y, vx and vy');
      sim.unpin(i);
      const w = 1 / (o.mass ?? Infinity), c = { i, body, ox: o.ox ?? 0, oy: o.oy ?? 0, w, tiles: flags[i] & P_TILES, out: new Float64Array(2), lines: [] };
      invMass[i] = w;
      flags[i] = (flags[i] & ~P_TILES) | P_BODY;               // (its mover keeps it out of the tiles)
      couples.push(c);
      x[i] = px[i] = body.x + c.ox;
      y[i] = py[i] = body.y + c.oy;
    },

    /** What the last step did to the velocity of the body on point i, px/s. True while a line pulls. @param {number} i @param {Float32Array | Float64Array | number[]} out */
    reaction(i, out) {
      for (let k = 0; k < couples.length; k++) {
        const c = couples[k];
        if (c.i !== i) continue;
        out[0] = c.out[0]; out[1] = c.out[1];
        return out[0] !== 0 || out[1] !== 0;
      }
      out[0] = out[1] = 0;
      return false;
    },

    /**
     * Close `count` points in a row (joined by sticks of their own) into a skin that keeps the area it has now, times
     * `pressure`, which may be written every tick. `hold`: the share of the way back to the outline it has now that each
     * pass takes, whatever that outline is (0 = only the area counts).
     * @param {number} first @param {number} count @param {number} [pressure] @param {number} [hold] @returns {Ring}
     */
    addRing(first, count, pressure = 1, hold = 0) {
      const shape = new Float32Array(hold > 0 ? count * 2 : 0);
      if (hold > 0) {
        let mx = 0, my = 0;
        for (let i = 0; i < count; i++) { mx += x[first + i] / count; my += y[first + i] / count; }
        for (let i = 0; i < count; i++) { shape[i * 2] = x[first + i] - mx; shape[i * 2 + 1] = y[first + i] - my; }
      }
      const r = { first, count, area: sim.areaOf(first, count), pressure, hold, shape };
      rings.push(r);
      if (turned.length < count) turned = new Float32Array(count);
      return r;
    },

    /** Area inside `count` points in a row, px² (clockwise on screen: positive). @param {number} first @param {number} count */
    areaOf(first, count) {
      let a = 0;
      for (let i = first, j = first + count - 1; i < first + count; j = i++) a += x[j] * y[i] - x[i] * y[j];
      return a / 2;
    },

    /** Add velocity (px/s) to a free point. @param {number} i @param {number} vx @param {number} vy @param {number} [dt] */
    impulse(i, vx, vy, dt = 1 / 60) {
      if (invMass[i] === 0) return;
      px[i] -= vx * dt;
      py[i] -= vy * dt;
    },

    /**
     * Shove every free point within `radius` of (X, Y) by a velocity (px/s) scaled by proximity —
     * the player brushing through vines, an explosion, a gust.
     */
    disturb(X, Y, radius, vx, vy, dt = 1 / 60) {
      const r2 = radius * radius;
      for (let i = 0; i < sim.count; i++) {
        if (invMass[i] === 0) continue;
        const dx = x[i] - X, dy = y[i] - Y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const k = (1 - d2 / r2) * dt;
        px[i] -= vx * k;
        py[i] -= vy * k;
      }
    },

    /** Velocity of a point in px/s. @param {number} i @param {Float32Array | number[]} out @param {number} [dt] */
    velocity(i, out, dt = 1 / 60) {
      out[0] = (x[i] - px[i]) / dt;
      out[1] = (y[i] - py[i]) / dt;
    },

    /** Did point i, or a colliding stick at it, meet a solid in the last step? @param {number} i */
    touching(i) { return (flags[i] & P_TOUCH) !== 0; },

    /**
     * Advance one step.
     * @param {number} dt @param {VerletEnv} [env]
     */
    step(dt, env) {
      if (mixed) unmix();
      if (told > 0) { sim.torn.copyWithin(0, told, sim.tornCount); sim.tornCount -= told; }
      const n = sim.count;
      const wind = env && env.wind ? env.wind : null;
      const tm = env && env.tilemap ? env.tilemap : null;
      const bodies = env && env.bodies ? env.bodies : null;
      const lines = tm && lineSticks > 0 ? tm : null;          // solids that whole sticks meet
      const damp = Math.pow(sim.damping, dt * 60);
      const dt2 = dt * dt;
      const gx = sim.gravityX * dt2, gy = sim.gravity * dt2;
      const wr = sim.windResponse * dt;      // fraction of the relative wind picked up per step

      for (let k = 0; k < anchors.length; k++) {
        const a = anchors[k];
        x[a.i] = px[a.i] = a.target.x + a.ox;
        y[a.i] = py[a.i] = a.target.y + a.oy;
      }

      for (let i = 0; i < n; i++) {
        flags[i] &= ~(P_TOUCH | P_LOOSE);
        if (invMass[i] === 0) continue;
        let vx = (x[i] - px[i]) * damp, vy = (y[i] - py[i]) * damp;
        if (wind && wr > 0) {
          wind(x[i], y[i], windOut);
          vx += (windOut[0] * dt - vx) * wr;
          vy += (windOut[1] * dt - vy) * wr;
        }
        px[i] = x[i];
        py[i] = y[i];
        x[i] += vx + gx;
        y[i] += vy + gy;
      }

      for (let k = 0; k < couples.length; k++) {
        const c = couples[k], i = c.i, b = c.body;
        px[i] = b.x + c.ox; py[i] = b.y + c.oy;                // where the body is, and where it is going
        x[i] = b.x + c.ox + b.vx * dt; y[i] = b.y + c.oy + b.vy * dt;
        c.out[0] = x[i]; c.out[1] = y[i];
      }
      if (couples.length > 0) {
        if (stale) for (let k = 0; k < couples.length; k++) findLines(couples[k]);
        stale = false;
        for (let k = 0; k < couples.length; k++) hold(couples[k], tm);
      }

      const m = sim.stickCount;
      // what is stretched too far now, by its load or by a blow, goes. A stick at a fixed point holds: a stump stays there
      if (tears) for (let j = 0; j < m; j++) {
        const a = stickA[j], b = stickB[j], dx = x[b] - x[a], dy = y[b] - y[a], most = stickLen[j] * stickTear[j];
        if (most > 0 && dx * dx + dy * dy > most * most && invMass[a] !== 0 && invMass[b] !== 0) sim.snap(j);
      }
      for (let it = 0; it < sim.iterations; it++) {
        // (with a body on it a line is solved from both ends in turn: the far one hears of the body in the same step)
        const back = couples.length > 0 && (it & 1) === 0;
        for (let q = 0; q < m; q++) {
          const j = back ? m - 1 - q : q, mode = stickMode[j];
          if (mode === STICK_DEAD) continue;
          const a = stickA[j], b = stickB[j];
          const wa = invMass[a], wb = invMass[b];
          const wsum = wa + wb;
          if (wsum === 0) continue;
          const dx = x[b] - x[a], dy = y[b] - y[a];
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < 1e-6) continue;
          const len = stickLen[j];
          if (mode === STICK_PULL && d <= len) continue;
          if (mode === STICK_PUSH && d >= len) continue;
          const k = stickStiff[j] * (d - len) / (d * wsum);
          x[a] += dx * k * wa; y[a] += dy * k * wa;
          x[b] -= dx * k * wb; y[b] -= dy * k * wb;
        }
        for (let q = 0; q < rings.length; q++) {
          const r = rings[q], i0 = r.first, i1 = i0 + r.count;
          if (r.hold > 0) recall(r);
          let area = 0, s = 0;
          for (let i = i0, h = i1 - 1; i < i1; h = i++) {
            const g = i + 1 < i1 ? i + 1 : i0, nx = y[g] - y[h], ny = x[h] - x[g];
            area += x[h] * y[i] - x[i] * y[h]; s += invMass[i] * (nx * nx + ny * ny);
          }
          if (s < 1e-6) continue;
          const k = (r.area * r.pressure * 2 - area) / s, fx = x[i0], fy = y[i0];
          let hx = x[i1 - 1], hy = y[i1 - 1];                  // the neighbour before, as it was
          for (let i = i0; i < i1; i++) {
            const gx1 = i + 1 < i1 ? x[i + 1] : fx, gy1 = i + 1 < i1 ? y[i + 1] : fy, cx = x[i], cy = y[i], f = k * invMass[i];
            x[i] += (gy1 - hy) * f; y[i] += (hx - gx1) * f;
            hx = cx; hy = cy;
          }
        }
        if (lines && (it & 1)) for (let j = 0; j < m; j++) clear(j, lines, false);
      }

      for (let k = 0; k < couples.length; k++) {
        const c = couples[k], i = c.i;
        if (c.w > 0) hold(c, tm);
        c.out[0] = (x[i] - c.out[0]) / dt; c.out[1] = (y[i] - c.out[1]) / dt;
        stop(i, tm); x[i] = Q[0]; y[i] = Q[1];                 // (what is drawn: next step it is where the body is)
        straighten(c);
      }

      if (bodies) {
        const d = bodies.data;
        for (let q = 0; q < bodies.n * 8; q += 8) {
          if (d[q + 7] !== 0) continue;
          const x0 = d[q], y0 = d[q + 1], x1 = x0 + d[q + 2], y1 = y0 + d[q + 3];
          for (let i = 0; i < n; i++) {
            if (x[i] <= x0 || x[i] >= x1 || y[i] <= y0 || y[i] >= y1 || invMass[i] === 0 || flags[i] & P_BODY) continue;
            const l = x[i] - x0, r = x1 - x[i], u = y[i] - y0, v = y1 - y[i], min = Math.min(l, r, u, v), by = Math.min(min, 4);
            // out by the nearest side, 4 px a step at most, and on with the body's speed that way (no kick)
            if (min === l || min === r) { x[i] += min === l ? -by : by; px[i] = x[i] - d[q + 4] * dt; }
            else { y[i] += min === u ? -by : by; py[i] = y[i] - d[q + 5] * dt; }
          }
        }
      }

      if (tm) {
        const keep = 1 - sim.friction;
        for (let i = 0; i < n; i++) {
          if (flags[i] & P_LINE) continue;
          if (invMass[i] === 0 || !(flags[i] & P_TILES)) continue;
          if (!tm.solidAt(x[i], y[i])) continue;
          flags[i] |= P_TOUCH;
          if (!tm.solidAt(x[i], py[i])) {            // came in vertically: rest on the surface, rub sideways
            y[i] = py[i];
            px[i] = x[i] - (x[i] - px[i]) * keep;
          } else if (!tm.solidAt(px[i], y[i])) {     // came in horizontally
            x[i] = px[i];
            py[i] = y[i] - (y[i] - py[i]) * keep;
          } else {
            x[i] = px[i];
            y[i] = py[i];
          }
        }
        if (lines) {
          clearAll(lines, true);
          // friction: what lies on a solid and hardly moved did not move, the rest of it is slowed
          const still = sim.friction * STILL;
          for (let i = 0; i < n; i++) {
            if ((flags[i] & (P_LINE | P_TOUCH)) !== (P_LINE | P_TOUCH) || invMass[i] === 0) continue;
            const vx = x[i] - px[i], vy = y[i] - py[i];
            if (vx === 0 && vy === 0) continue;
            if (vx * vx + vy * vy < still * still) { x[i] = px[i]; y[i] = py[i]; flags[i] |= P_MOVED; } else { px[i] = x[i] - vx * keep; py[i] = y[i] - vy * keep; flags[i] |= P_LOOSE; }
          }
          clearAll(lines, false);
        }
      }

      for (let k = 0; k < couples.length; k++) { const c = couples[k]; for (let q = 0; q < c.lines.length; q++) if (c.lines[q].how !== TIGHT) lay(c.lines[q], tm, x, y); }
      told = sim.tornCount;
    },

    // ---- the kit methods of a stitched loop (core/stitch.js) ----
    /** bytes of the full state and of what is drawn; add no points or sticks once these have been read */
    get stateBytes() { return stateFloats() * 4 + sim.count + sim.stickCount; },
    get drawBytes() { return sim.count * 8 + sim.stickCount; },
    /** The full state: points, stick lengths, what is torn, pressures, the way each line lies. Anchors and couples are not in it. @param {Uint8Array} u8 stateBytes long */
    save(u8) {
      if (mixed) unmix();
      scratch(full, stateFloats(), sim.count + sim.stickCount); walk(false);
      u8.set(full.U);
    },
    /** @param {Uint8Array} u8 what save() wrote */
    load(u8) {
      mixed = false;
      scratch(full, stateFloats(), sim.count + sim.stickCount);
      for (let k = 0; k < full.U.length; k++) full.U[k] = u8[k];
      walk(true);
      sim.tornCount = told = 0;
    },
    /** What is drawn: the places of the points and which sticks are whole. @param {Uint8Array} u8 drawBytes long */
    saveDrawn(u8) {
      const n = sim.count, m = sim.stickCount;
      scratch(seen, n * 2, m);
      for (let i = 0; i < n; i++) { seen.F[i] = x[i]; seen.F[n + i] = y[i]; }
      for (let j = 0; j < m; j++) seen.U[n * 8 + j] = stickMode[j];
      u8.set(seen.U);
    },
    /**
     * Until the next step() x, y and stickMode show a mix: each point `level` (0..1) of the way from its place in `tail`
     * (saveDrawn) to its live one, each stick from the one or the other. level >= 1: the live state, `tail` is not read.
     * @param {Uint8Array | null} tail @param {number} level
     */
    blendDrawn(tail, level) {                                   // (small, so that it is inlined and `level` is not boxed)
      if (mixed) unmix();
      if (level < 1 && tail) { Q[0] = level; mix(tail); }
    },
    /**
     * For the report of a stitch: out[0] += points and sticks drawn, out[1] += those that differ enough between two drawn
     * states to be seen (a point by more than 3 px, a stick that is torn in one of them), out[2] += 0 (none come or go).
     * @param {Uint8Array} a @param {Uint8Array} b @param {Float64Array | number[]} out
     */
    diffDrawn(a, b, out) {
      const n = sim.count, m = sim.stickCount, A = new Float32Array(a.slice(0, n * 8).buffer), B = new Float32Array(b.slice(0, n * 8).buffer), far = 3 * unitOf();
      const of = Int32Array.from({ length: n }, (_, i) => i);    // the point of a that becomes point i of b
      for (const r of rings) { const k = rolled(r, A, n, B, B, n); for (let i = 0; i < r.count; i++) of[r.first + i] = r.first + (i + k) % r.count; }
      out[0] += n + m;
      for (let i = 0; i < n; i++) if (Math.abs(A[of[i]] - B[i]) > far || Math.abs(A[n + of[i]] - B[n + i]) > far) out[1]++;
      for (let j = 0; j < m; j++) if (a[n * 8 + j] !== b[n * 8 + j]) out[1]++;
    },
  };
  return sim;
}

/**
 * @typedef {Object} RopeOptions
 * @property {VerletSim} [sim]          add into an existing sim (default: the rope owns a new one)
 * @property {number} [slack]           extra rest length as a fraction of |ab| (0.2 = hangs in a shallow curve)
 * @property {number} [length]          total rest length in px (overrides slack)
 * @property {boolean} [pinA]           pin the first point (default true)
 * @property {boolean} [pinB]           pin the last point (default false)
 * @property {number} [stiffness]
 * @property {boolean} [collide]        points collide with tiles when a tilemap is passed to step (default true)
 * @property {boolean} [wrap]           the whole line stays out of them: it lies round a corner instead of cutting it (default false)
 * @property {number} [tear]            it breaks where it is stretched past tear × its length (default 0 = never)
 * @property {number} [mass]            mass of each free point (default 1)
 * @property {number} [tipMass]         mass of the last point (a hook or weight on the end)
 * @property {number} [gravity] @property {number} [damping] @property {number} [iterations] @property {number} [windResponse] @property {number} [friction]
 *
 * @typedef {ReturnType<typeof makeRope>} Rope
 */

const MAKE_ROPE_OPTIONS = takes('makeRope', 'sim slack length pinA pinB stiffness collide wrap tear mass tipMass gravity damping iterations windResponse friction');

/**
 * A chain of `segments` sticks from a to b.
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 * @param {number} segments
 * @param {RopeOptions} [opts]
 */
export function makeRope(a, b, segments, opts = {}) {
  MAKE_ROPE_OPTIONS(opts);
  const sim = opts.sim ?? createVerlet({
    gravity: opts.gravity, damping: opts.damping, iterations: opts.iterations ?? 8,
    windResponse: opts.windResponse, friction: opts.friction, capacity: segments + 1,
  });
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  let total = opts.length ?? span * (1 + (opts.slack ?? 0));
  const seg = total / segments;
  const first = sim.count;
  const firstStick = sim.stickCount;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    sim.addPoint(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, {
      pinned: (i === 0 && opts.pinA !== false) || (i === segments && !!opts.pinB),
      mass: i === segments && opts.tipMass !== undefined ? opts.tipMass : opts.mass,
      collide: opts.collide,
    });
    if (i > 0) sim.addStick(first + i - 1, first + i, { length: seg, stiffness: opts.stiffness, mode: 'both', tear: opts.tear, collide: opts.wrap });
  }
  /** the rest length: the one asked for, or what the sticks add up to once something else has set them (load) */
  const rest = () => {
    const each = Math.fround(total / segments), len = sim.stickLen;
    let sum = 0, same = true;
    for (let j = firstStick; j < firstStick + segments; j++) { sum += len[j]; if (len[j] !== each) same = false; }
    if (!same) total = sum;
    return total;
  };
  const rope = {
    sim,
    /** index of the first point in sim.x / sim.y */
    first,
    /** number of points (segments + 1) */
    count: segments + 1,
    segments,
    /** index of the last point */
    last: first + segments,
    /** index of its first stick: stick firstStick + i joins points first + i and first + i + 1 */
    firstStick,
    /** total rest length, px */
    get length() { return rest(); },

    /** Set the total rest length (all segments share it equally). */
    setLength(len) {
      total = len < 0.001 ? 0.001 : len;
      const s = total / segments;
      for (let j = 0; j < segments; j++) sim.setStickLength(firstStick + j, s);
    },

    /**
     * Reel in (negative) or pay out (positive) by `delta` px, clamped to [min, max].
     * @param {number} delta @param {number} [min] @param {number} [max]
     * @returns {number} the new length
     */
    reel(delta, min = 4, max = Infinity) {
      const len = rest() + delta;
      rope.setLength(len < min ? min : len > max ? max : len);
      return total;
    },

    pinStart(X, Y) { sim.pin(first, X, Y); },
    pinEnd(X, Y) { sim.pin(first + segments, X, Y); },
    /** @param {{ x: number, y: number }} target */
    attachStart(target, ox = 0, oy = 0) { sim.attach(first, target, ox, oy); },
    /** @param {{ x: number, y: number }} target */
    attachEnd(target, ox = 0, oy = 0) { sim.attach(first + segments, target, ox, oy); },
    freeStart() { sim.unpin(first); },
    freeEnd() { sim.unpin(first + segments); },

    /** Lay the rope out straight between two points with zero velocity (teleports, re-attachment). */
    reset(ax, ay, bx, by) {
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const k = first + i;
        sim.x[k] = sim.px[k] = ax + (bx - ax) * t;
        sim.y[k] = sim.py[k] = ay + (by - ay) * t;
      }
    },

    /** Current polyline length (≥ rest length when stretched). */
    measure() {
      let d = 0;
      for (let i = 1; i <= segments; i++) {
        d += Math.hypot(sim.x[first + i] - sim.x[first + i - 1], sim.y[first + i] - sim.y[first + i - 1]);
      }
      return d;
    },

    /** Step the owning sim (only call this when the rope owns its sim). @param {number} dt @param {VerletEnv} [env] */
    step(dt, env) { sim.step(dt, env); },
  };
  return rope;
}

/**
 * @typedef {Object} ClothOptions
 * @property {VerletSim} [sim]
 * @property {number} [x]             top-left of the grid, px
 * @property {number} [y]
 * @property {number} [spacing]       rest distance between neighbours (default 3 px)
 * @property {boolean} [pinTop]       pin the whole top row (default true)
 * @property {boolean} [pinCorners]   pin only the two top corners
 * @property {boolean} [shear]        add diagonal sticks (stiffer, keeps its shape; default false)
 * @property {number} [stiffness]
 * @property {number} [tear]          it rips where a stick is stretched past tear × its length (default 0 = never)
 * @property {boolean} [collide]      default false (cloth is usually cosmetic)
 * @property {boolean} [wrap]         the threads between the points stay out of the tiles too (a net over a crate; default false)
 * @property {number} [gravity] @property {number} [damping] @property {number} [iterations] @property {number} [windResponse]
 *
 * @typedef {ReturnType<typeof makeCloth>} Cloth
 */

const MAKE_CLOTH_OPTIONS = takes('makeCloth', 'sim x y spacing pinTop pinCorners shear stiffness tear collide wrap gravity damping iterations windResponse');

/**
 * A w × h grid of points (banners, cloaks, nets, hanging moss sheets).
 * @param {number} w  columns of points
 * @param {number} h  rows of points
 * @param {ClothOptions} [opts]
 */
export function makeCloth(w, h, opts = {}) {
  MAKE_CLOTH_OPTIONS(opts);
  const sim = opts.sim ?? createVerlet({
    gravity: opts.gravity, damping: opts.damping ?? 0.97, iterations: opts.iterations ?? 3,
    windResponse: opts.windResponse ?? 4, capacity: w * h,
  });
  const sp = opts.spacing ?? Math.max(1, 3 * unitOf());   // px between points at 640 × 360; follows the frame
  const ox = opts.x ?? 0, oy = opts.y ?? 0;
  const first = sim.count;
  const pinTop = opts.pinTop !== false && !opts.pinCorners;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const pinned = r === 0 && (pinTop || (!!opts.pinCorners && (c === 0 || c === w - 1)));
      sim.addPoint(ox + c * sp, oy + r * sp, { pinned, collide: opts.collide === true || opts.wrap === true });
    }
  }
  const st = { stiffness: opts.stiffness, mode: /** @type {'both'} */ ('both'), tear: opts.tear, collide: opts.wrap };
  /** sticks of point (c, r), four a point: to the right, down, down-right, down-left; -1 = none */
  const from = new Int32Array(w * h * 4).fill(-1);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const i = first + r * w + c, k = (r * w + c) * 4;
      if (c + 1 < w) from[k] = sim.addStick(i, i + 1, st);
      if (r + 1 < h) from[k + 1] = sim.addStick(i, i + w, st);
      if (opts.shear && c + 1 < w && r + 1 < h) {
        from[k + 2] = sim.addStick(i, i + w + 1, st);
        from[k + 3] = sim.addStick(i + 1, i + w, st);
      }
    }
  }
  const cloth = {
    sim, first, cols: w, rows: h, spacing: sp,
    /** point index of column c, row r */
    index: (/** @type {number} */ c, /** @type {number} */ r) => first + r * w + c,
    /** Is the thread from (c, r) to its right neighbour (down = false) or to the one below it still there? @param {number} c @param {number} r @param {boolean} down */
    thread(c, r, down) { const j = from[(r * w + c) * 4 + (down ? 1 : 0)]; return j >= 0 && sim.stickMode[j] !== STICK_DEAD; },
    /** May the cell with its top left at (c, r) be filled: are all its edges and diagonals whole? @param {number} c @param {number} r */
    whole(c, r) {
      const k = (r * w + c) * 4;
      return cloth.thread(c, r, false) && cloth.thread(c, r, true) && cloth.thread(c, r + 1, false) && cloth.thread(c + 1, r, true)
        && (from[k + 2] < 0 || (sim.stickMode[from[k + 2]] !== STICK_DEAD && sim.stickMode[from[k + 3]] !== STICK_DEAD));
    },
    /**
     * Hang the top row from a moving object: column c sits at target + (ox + c * spacing, oy).
     * @param {{ x: number, y: number }} target
     */
    attachTop(target, offX = 0, offY = 0) {
      for (let c = 0; c < w; c++) sim.attach(first + c, target, offX + c * sp, offY);
    },
    /** @param {number} dt @param {VerletEnv} [env] */
    step(dt, env) { sim.step(dt, env); },
  };
  return cloth;
}

/**
 * @typedef {Object} BlobOptions
 * @property {VerletSim} [sim]          add into an existing sim (default: the blob owns a new one)
 * @property {number} [pressure]        its area as a share of the round one's (default 1); blob.pressure may be written every tick
 * @property {number} [stiffness]       how fast the skin pulls itself back into its shape, 0..1 a step: 0.05 runs like a puddle, 0.25 is soft (default), 0.8 firm
 * @property {boolean} [spokes]         a point at (cx, cy) that holds every point of the skin at its distance (default false)
 * @property {boolean} [collide]        stay out of env.tilemap, skin and all (default true)
 * @property {number} [mass]            of each point (default 1)
 * @property {number} [gravity] @property {number} [damping] @property {number} [iterations] default 10 @property {number} [windResponse] default 0 @property {number} [friction]
 *
 * @typedef {ReturnType<typeof makeBlob>} Blob
 */

/** n points spread evenly along a closed outline @param {ReadonlyArray<readonly [number, number]>} P @param {number} n @returns {Array<[number, number]>} */
function spread(P, n) {
  const way = [0], out = /** @type {Array<[number, number]>} */ ([]);
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; way.push(way[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  for (let k = 0, i = 0; k < n; k++) {
    const d = (k / n) * way[P.length];
    while (way[i + 1] <= d) i++;
    const a = P[i], b = P[(i + 1) % P.length], u = (d - way[i]) / (way[i + 1] - way[i]);
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
  }
  return out;
}

const MAKE_BLOB_OPTIONS = takes('makeBlob', 'sim pressure stiffness spokes collide mass gravity damping iterations windResponse friction');

/**
 * A soft body: a skin of points round (cx, cy) that keeps its area and goes back into its shape.
 * @param {number} cx @param {number} cy
 * @param {number | ReadonlyArray<readonly [number, number]>} shape a radius, px, or an outline of any kind: [x, y] pairs from
 *        (cx, cy), in order, either way round. Skin point i (sim point blob.first + i) is pair i
 * @param {number} [n] points of the skin, 8 or more, spread evenly on the shape: 16 for a radius (enough up to 24 px); for a
 *        list its own points, or with a number that many (one every 4 to 8 px)
 * @param {BlobOptions} [opts]
 */
export function makeBlob(cx, cy, shape, n, opts = {}) {
  MAKE_BLOB_OPTIONS(opts);
  const r = typeof shape === 'number' ? shape : 0, list = typeof shape === 'number' ? null : n ? spread(shape, n) : shape;
  if (list && list.length < 3) throw new Error('makeBlob(x, y, shape): an outline has 3 points or more');
  const count = list ? list.length : n ?? 16;
  const iterations = opts.sim ? opts.sim.iterations : opts.iterations ?? 10;
  const sim = opts.sim ?? createVerlet({
    gravity: opts.gravity, damping: opts.damping, iterations, windResponse: opts.windResponse ?? 0, friction: opts.friction, capacity: count + 1,
  });
  // the share of the error one pass takes, so that a step takes `stiffness` of it whatever the number of passes
  const stiffness = opts.stiffness ?? 0.25, pass = (/** @type {number} */ share) => 1 - Math.pow(1 - Math.min(0.999, share), 1 / iterations);
  const skin = pass(stiffness), collide = opts.collide !== false, first = sim.count;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2, p = list && list[i];
    sim.addPoint(p ? cx + p[0] : cx + Math.cos(a) * r, p ? cy + p[1] : cy + Math.sin(a) * r, { mass: opts.mass, collide });
  }
  for (let i = 0; i < count; i++) sim.addStick(first + i, first + (i + 1) % count, { stiffness: skin, collide });
  // Round: sticks to the points after next bend it back. They know how sharp a bend is and not which way it goes, which would
  // turn the hollows of any other outline inside out for good: that is held whole, by addRing
  if (!list) for (let i = 0; i < count; i++) sim.addStick(first + i, first + (i + 2) % count, { stiffness: skin });
  if (opts.spokes) {
    const hub = sim.addPoint(cx, cy, { mass: opts.mass, collide: false });
    for (let i = 0; i < count; i++) sim.addStick(hub, first + i, { stiffness: skin });
  }
  // (held whole it gives less than it does point by point: this share makes it about as soft as a round one at 0.25)
  const ring = sim.addRing(first, count, opts.pressure ?? 1, list ? pass((stiffness * stiffness) / 2) : 0), end = sim.count;
  const blob = {
    sim, first, count,
    /** made from a radius */
    round: !list,
    /** what drawBlob hands to the batch: it makes this the first time */
    pts: /** @type {Float32Array | null} */ (null),
    get pressure() { return ring.pressure; },
    set pressure(v) { ring.pressure = v; },
    /** the middle of the skin, px */
    get x() { let s = 0; for (let i = first; i < first + count; i++) s += sim.x[i]; return s / count; },
    get y() { let s = 0; for (let i = first; i < first + count; i++) s += sim.y[i]; return s / count; },
    /** area now and at pressure 1, px² */
    get area() { return Math.abs(sim.areaOf(first, count)); },
    get restArea() { return Math.abs(ring.area); },
    /** skin points that met a solid in the last step (0 = in the air) */
    get touching() { let k = 0; for (let i = first; i < first + count; i++) if (sim.touching(i)) k++; return k; },
    /** Add a velocity, px/s: a hop, a hit. @param {number} vx @param {number} vy */
    push(vx, vy) { for (let i = first; i < end; i++) sim.impulse(i, vx, vy); },
    /** Put it round (X, Y) without changing its shape or speed. @param {number} X @param {number} Y */
    moveTo(X, Y) {
      const dx = X - blob.x, dy = Y - blob.y;
      for (let i = first; i < end; i++) { sim.x[i] += dx; sim.px[i] += dx; sim.y[i] += dy; sim.py[i] += dy; }
    },
    /** Step the owning sim (only when the blob owns it). @param {number} dt @param {VerletEnv} [env] */
    step(dt, env) { sim.step(dt, env); },
  };
  return blob;
}

const DOME = makeStyle({ shade: 'round' }), FLAT = makeStyle({ shade: 'flat' });

/** places of the drawn outline per skin point */
const FINE = 4;

/**
 * @typedef {{ sim: VerletSim, first: number, count: number, round?: boolean, pts?: Float32Array | null }} Outline
 *   a blob, or any `count` points in a row of a sim; pts is the drawer's: keep the object from frame to frame
 */

/**
 * Place k of the drawn outline into slot s of P: a quadratic B-spline through the skin, in eighths of a px.
 * It stays inside the skin, so nothing sinks into the floor. @param {Outline} blob @param {Float32Array} P @param {number} k @param {number} s
 */
function outline(blob, P, k, s) {
  const n = blob.count, f = blob.first, X = blob.sim.x, Y = blob.sim.y, i = Math.floor(k / FINE) % n, a = f + (i + n - 1) % n, c = f + i, d = f + (i + 1) % n;
  const t = (k % FINE) / FINE, e = (1 - t) * (1 - t) / 2, g = t * t / 2, m = 1 - e - g;
  P[s * 2] = Math.round((X[a] * e + X[c] * m + X[d] * g) * 8) / 8;
  P[s * 2 + 1] = Math.round((Y[a] * e + Y[c] * m + Y[d] * g) * 8) / 8;
}

/**
 * Draw a blob into the lit G-buffer as one dome in one colour of its ramp; the engine's lights do the shading. All of its
 * outline must be seen from its middle (the mean of its points).
 * @param {any} b r.batch (or a live kit's batch) @param {Outline} blob
 * @param {number[] | number} ramp 0xRRGGBB, dark to light (the middle step is used), or one colour
 * @param {any} [style] makeStyle({ z, occ, outline, mat, emis }); its shade is not used
 */
export function drawBlob(b, blob, ramp, style) {
  const m = blob.count * FINE, P = blob.pts ??= new Float32Array((m + 6) * 2), round = blob.round === true;
  const back = blob.sim.areaOf(blob.first, blob.count) < 0;   // it runs the other way round
  let y0 = Infinity, y1 = -Infinity, cx = 0, my = 0, top = 0, near = Infinity, thin = Infinity;
  for (let k = 0; k < m; k++) { outline(blob, P, k, 0); cx += P[0] / m; my += P[1] / m; if (P[1] < y0) y0 = P[1]; if (P[1] > y1) y1 = P[1]; }
  // A round one is as good as symmetrical or lies flat: halfway up, so that its top and its flat base fade out where they
  // meet. The middle of any other outline turns with it
  const cy = Math.round(round ? (y0 + y1) * 4 : my * 8) / 8;
  for (let k = 0; k < m; k++) {                               // the place straight above the middle, and how near the edge comes
    outline(blob, P, k, 0);
    const dx = P[0] - cx, dy = P[1] - cy, d2 = dx * dx + dy * dy;
    if (P[1] < cy && Math.abs(dx) < near) { near = Math.abs(dx); top = k; }
    if (d2 < thin) thin = d2;
  }
  // batch.poly() draws a fan from its FIRST point and shades each piece by the outer edges alone, so with the middle as
  // that point the pieces join in one dome. The path runs from two places before `top` a little over a full turn: the
  // piece at its start, whose edge to the middle counts as an outer one, is drawn over by the last. It ends on `top`
  // with the middle exactly below, between two columns of px, so the closing piece covers none.
  const e = (m + 3) * 2;
  for (let s = 1; s <= m + 3; s++) outline(blob, P, back ? top + m + 3 - s : top + m - 3 + s, s);
  P[0] = P[e]; P[1] = cy;
  // The dome is as deep as area x 2 / length of that path. It must be no deeper than half the blob is thin, or two sides
  // would meet in a crease: a spike up and down that same line makes the path longer and covers nothing.
  const deep = round ? (y1 - y0) * 0.48 : Math.max(1, Math.sqrt(thin) * 0.96);
  let a2 = 0, len = 0;
  for (let i = 0, j = e; i <= e; j = i, i += 2) { const dx = P[i] - P[j], dy = P[i + 1] - P[j + 1]; a2 += P[j] * P[i + 1] - P[i] * P[j + 1]; len += Math.sqrt(dx * dx + dy * dy); }
  P[e + 2] = P[e + 4] = P[e]; P[e + 3] = P[e + 1] - Math.max(0, a2 / deep - len) / 2; P[e + 5] = P[e + 1];
  if (style) b.style(style);
  b.style(DOME);
  b.poly(P, typeof ramp === 'number' ? ramp : ramp[ramp.length >> 1]);
  b.style(FLAT);
}

// ---- pendulum (body on a line) ---------------------------------------------------------------------
// A kinematic body (the player's AABB) cannot be a verlet point: it must move through the mover
// so it never enters geometry. The swing is therefore integrated in polar form around the anchor
// (velocity-Verlet, energy error O(dt²)) and the controller moves the body to the resulting
// position each tick.

/**
 * @typedef {Object} Pendulum
 * @property {number} ax      anchor, world px
 * @property {number} ay
 * @property {number} len     rope length, px
 * @property {number} theta   angle from straight down, + toward +x (radians)
 * @property {number} omega   angular velocity, rad/s
 */

/** @returns {Pendulum} */
export function createPendulum() {
  return { ax: 0, ay: 0, len: 1, theta: 0, omega: 0 };
}

/**
 * Hang a body at (bx, by) moving at (vx, vy) from anchor (ax, ay). The rope length becomes the
 * current distance; only the tangential part of the velocity survives.
 * @param {Pendulum} p
 */
export function pendulumAttach(p, ax, ay, bx, by, vx, vy) {
  const dx = bx - ax, dy = by - ay;
  p.ax = ax; p.ay = ay;
  p.len = Math.max(1, Math.hypot(dx, dy));
  p.theta = Math.atan2(dx, dy);
  p.omega = (vx * Math.cos(p.theta) - vy * Math.sin(p.theta)) / p.len;
  return p;
}

/**
 * Advance the swing.
 * @param {Pendulum} p @param {number} dt
 * @param {number} gravity      px/s²
 * @param {number} [tangential] extra tangential acceleration, px/s² (+ = toward +theta; player pumping)
 * @param {number} [damping]    fraction of angular velocity lost per second
 */
export function pendulumStep(p, dt, gravity, tangential = 0, damping = 0) {
  const a0 = (-gravity * Math.sin(p.theta) + tangential) / p.len;
  const half = p.omega + a0 * dt * 0.5;
  p.theta += half * dt;
  const a1 = (-gravity * Math.sin(p.theta) + tangential) / p.len;
  p.omega = half + a1 * dt * 0.5;
  if (damping > 0) p.omega *= Math.max(0, 1 - damping * dt);
}

/**
 * Change the rope length by `delta` px (negative reels in), conserving angular momentum so
 * reeling in speeds the swing up. Returns the new length.
 * @param {Pendulum} p @param {number} delta @param {number} min @param {number} max
 */
export function pendulumReel(p, delta, min, max) {
  const next = Math.min(max, Math.max(min, p.len + delta));
  if (next !== p.len) {
    const r = p.len / next;
    p.omega *= r * r;
    p.len = next;
  }
  return p.len;
}

/** Body position / velocity implied by the pendulum state. */
export const pendulumX = (/** @type {Pendulum} */ p) => p.ax + p.len * Math.sin(p.theta);
export const pendulumY = (/** @type {Pendulum} */ p) => p.ay + p.len * Math.cos(p.theta);
export const pendulumVx = (/** @type {Pendulum} */ p) => p.len * p.omega * Math.cos(p.theta);
export const pendulumVy = (/** @type {Pendulum} */ p) => -p.len * p.omega * Math.sin(p.theta);

/**
 * Mechanical energy per unit mass (kinetic + potential, potential zero at the anchor's height).
 * @param {Pendulum} p @param {number} gravity
 */
export function pendulumEnergy(p, gravity) {
  const v = p.len * p.omega;
  return 0.5 * v * v - gravity * p.len * Math.cos(p.theta);
}

/**
 * Rope constraint for a free body with explicit velocity ({x, y, vx, vy}): if it is further than
 * maxLen from the anchor, pull it back onto the circle and remove the outward velocity (the
 * classic "pull bond", correcting position AND velocity). Returns true when the rope is taut.
 * @param {{ x: number, y: number, vx: number, vy: number }} body
 * @param {number} ax @param {number} ay @param {number} maxLen
 */
export function constrainDistance(body, ax, ay, maxLen) {
  const dx = body.x - ax, dy = body.y - ay;
  const d = Math.hypot(dx, dy);
  if (d <= maxLen || d < 1e-6) return false;
  const nx = dx / d, ny = dy / d;
  body.x = ax + nx * maxLen;
  body.y = ay + ny * maxLen;
  const vr = body.vx * nx + body.vy * ny;
  if (vr > 0) { body.vx -= nx * vr; body.vy -= ny * vr; }
  return true;
}

// ---- wind -----------------------------------------------------------------------------------

/**
 * @typedef {Object} WindField
 * @property {WindFn} sample            pass this as env.wind
 * @property {(x: number, y: number) => number} at   the x wind over the field's own strength (|baseX| + |gust|),
 *           about -1..1 (to ±1.5 inside a puff)
 * @property {(dt: number) => void} update
 * @property {number} time
 * @property {number} baseX             steady wind, px/s
 * @property {number} baseY
 * @property {number} gust              gust amplitude, px/s
 * @property {(x: number, y: number, radius: number, vx: number, vy: number, life?: number) => void} puff
 *           add a short local gust (dash wake, explosion, wing beat)
 */

const WIND_FIELD_OPTIONS = takes('createWindField', 'x y gust scale speed seed shelter');

/**
 * Smooth drifting wind: a steady base plus value-noise gusts that travel downwind, plus a few
 * transient local puffs. Deterministic for a given seed and update sequence.
 * @param {{ x?: number, y?: number, gust?: number, scale?: number, speed?: number, seed?: number,
 *          shelter?: { level: (x: number, y: number) => number } | null }} [o]
 *        x, y = steady wind px/s · gust = amplitude px/s · scale = gust size px · speed = gust evolution 1/s
 *        shelter = where the wind (not a puff) is weaker: level 0 (open) … 4 (none left), see live/shelter.js
 * @returns {WindField}
 */
export function createWindField(o = {}) {
  WIND_FIELD_OPTIONS(o);
  const scale = o.scale ?? 120 * unitOf();   // the gust size follows the frame (core/scale.js)
  const speed = o.speed ?? 0.35;
  const seed = o.seed ?? 7;
  const shelter = o.shelter ?? null;   // { level(x, y) }: whole numbers 0 (open) … 4 (fully sheltered)
  const MAX_PUFFS = 8;
  const puffs = new Float32Array(MAX_PUFFS * 7);   // x, y, r, vx, vy, life, maxLife
  // x, y in, wind x, y out. sample() and at() are two small shells round evalAt(): a caller inlines a shell, and the
  // floats cross into the big body through this array. As arguments or as a result of a call that is NOT inlined
  // every float would be a heap number (40 samples a tick: a scavenge every 14 s).
  const io = new Float64Array(4);
  function evalAt() {
    const x = io[0], y = io[1];
    const t = field.time;
    const drift = t * (field.baseX || 20) / scale;
    // Two taps of rng.js valueNoise, written out in place with the SAME arithmetic (bit-identical to
    // valueNoise). A call that is not inlined boxes its two float arguments and its float result,
    // about 1 KB per tick for a scene full of ropes, cloth and particles that sample the wind.
    let n = 0, m = 0;
    for (let k = 0; k < 2; k++) {
      const nx = k === 0 ? x / scale - drift : x / (scale * 0.37) - drift * 2;
      const ny = k === 0 ? y / (scale * 2) + t * speed : t * speed * 2.3;
      const xi = Math.floor(nx), yi = Math.floor(ny);
      let xf = nx - xi, yf = ny - yi;
      xf = xf * xf * (3 - 2 * xf); yf = yf * yf * (3 - 2 * yf);
      const hs = Math.imul((k === 0 ? seed : seed + 31) | 0, 0x9E3779B1);
      const hx0 = Math.imul(xi | 0, 0x27D4EB2D), hx1 = Math.imul((xi + 1) | 0, 0x27D4EB2D);
      const hy0 = Math.imul(yi | 0, 0x165667B1), hy1 = Math.imul((yi + 1) | 0, 0x165667B1);
      let h = (hx0 ^ hy0 ^ hs) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D) >>> 0; h = Math.imul(h ^ (h >>> 12), 0x297A2D39) >>> 0;
      const a = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
      h = (hx1 ^ hy0 ^ hs) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D) >>> 0; h = Math.imul(h ^ (h >>> 12), 0x297A2D39) >>> 0;
      const b = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
      h = (hx0 ^ hy1 ^ hs) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D) >>> 0; h = Math.imul(h ^ (h >>> 12), 0x297A2D39) >>> 0;
      const c = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
      h = (hx1 ^ hy1 ^ hs) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D) >>> 0; h = Math.imul(h ^ (h >>> 12), 0x297A2D39) >>> 0;
      const d = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
      const v = (a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf) * 2 - 1;
      if (k === 0) n = v; else m = v;
    }
    let wx = field.baseX + field.gust * (n * 0.75 + m * 0.25);
    let wy = field.baseY + field.gust * 0.25 * m;
    if (shelter) { const k = 1 - shelter.level(Math.floor(x) | 0, Math.floor(y) | 0) * 0.25; wx *= k; wy *= k; }   // (puffs blow in a lee too)
    for (let i = 0; i < MAX_PUFFS; i++) {
      const k = i * 7;
      const life = puffs[k + 5];
      if (life <= 0) continue;
      const dx = x - puffs[k], dy = y - puffs[k + 1], r = puffs[k + 2];
      const d2 = dx * dx + dy * dy;
      if (d2 >= r * r) continue;
      const f = (1 - d2 / (r * r)) * (life / puffs[k + 6]);
      wx += puffs[k + 3] * f;
      wy += puffs[k + 4] * f;
    }
    io[2] = wx;
    io[3] = wy;
  }
  /** @type {WindField} */
  const field = {
    time: 0,
    baseX: o.x ?? 0,
    baseY: o.y ?? 0,
    gust: o.gust ?? 30 * unitOf(),                      // px/s at 640 × 360; follows the frame
    update(dt) {
      field.time += dt;
      for (let i = 0; i < MAX_PUFFS; i++) if (puffs[i * 7 + 5] > 0) puffs[i * 7 + 5] -= dt;
    },
    sample(x, y, out) { io[0] = x; io[1] = y; evalAt(); out[0] = io[2]; out[1] = io[3]; },
    at(x, y) {
      io[0] = x; io[1] = y; evalAt();
      const n = Math.abs(field.baseX) + Math.abs(field.gust);
      return n > 0 ? Math.min(1.5, Math.max(-1.5, Math.fround(io[2]) / n)) : 0;   // (fround: the value sample() hands a Float32Array)
    },
    puff(x, y, radius, vx, vy, life = 0.4) {
      let slot = 0, least = Infinity;
      for (let i = 0; i < MAX_PUFFS; i++) {
        if (puffs[i * 7 + 5] < least) { least = puffs[i * 7 + 5]; slot = i; }
      }
      const k = slot * 7;
      puffs[k] = x; puffs[k + 1] = y; puffs[k + 2] = radius;
      puffs[k + 3] = vx; puffs[k + 4] = vy; puffs[k + 5] = life; puffs[k + 6] = life;
    },
  };
  return field;
}
