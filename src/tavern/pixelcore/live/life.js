// @ts-check
// live/life — the manager of a scene's living kits (live/*, fxkit/*): one wind, one table of disturbers, one clock.
//
//   const life = createLife({ wind, particles: ps, events: app.events, collider, view: [640, 360], seed: 7 });
//   const reeds = life.add(createThreads({ ... }));         // add(kit) returns the kit
//   // tick:   life.actor(hero.box, hero.vx, hero.vy); life.update(dt, camera); ps.update(dt, collider, wind.sample);
//   // frame:  life.draw(r.batch, 0, r.camera); drawHero(r.batch); life.draw(r.batch, 1); life.drawFx(r.fx); life.lights(r); life.areas(env);
//   life.cue({ at: 3, x: 420, y: 96, kind: 'call' });        // something happens there, and the kits answer it (live/cue.js)
//   window.__px.life = () => life.stats;                     // round.mjs reads it (the `life` row; the object works too)
//
// A kit is a LiveKit (live/core.js). `bounds` = [x, y, w, h] in world px (top-left and size, as a Disturbers row);
// a bound that is not finite (Infinity) means "always": weather, a whole-view ambience.
// Budgets: a kit is UPDATED within `updateMargin` (40 px) of the view, DRAWN within `drawMargin` (96 px), and may
// light within `lightMargin` (160 px). How many lamps show is the renderer's choice (env.lights.budget: it fades and
// names what it leaves out). `maxLights` sets a cap of your own: that many LIT kits, the nearest to the view
// centre, `important` ones first. A kit with `lit === false`, or one that cannot cast (on a plane behind the play
// plane, or `casts === false`), takes no slot, yet its lights() is still called (it submits nothing and steps what it
// switches); kit.sync(r, ctx), where a kit has one, runs for EVERY kit, in or out
// of range (a lamp steps its baked emitter rects there, so they reach level 0 wherever the camera is).
// A culled kit keeps its state, with two exceptions that keep the scene a function of time and events and never of
// the camera: a kit that carries spill `areas` or sets `always` still gets its cheap state step every tick
// (kit.tick(dt, ctx) when it has one, else update), and a kit that LEAVES the update range gets kit.sleep(ctx)
// once (emitters off; update wakes it). add() calls kit.attach(ctx) (a lamp subscribes to its events there).
// Disturbers live ONE tick: actor() and impact() fill the table before update(), update() hands it to the kits
// (kit.bump for every body or impact that overlaps its bounds) and clears it.
// Loop: createLife({ loop: T }) (with createWind({ loop: T })) sets ctx.v[CLOOP]; time then repeats exactly every T
// (counted in ticks), the wind's clock follows it, and every kit runs closed-form (no simulated state at the seam).
// A loop whose CAMERA TRAVELS: createLife({ pan }) with the world/camera.js loopPan the camera runs on. The land comes round again
// after pan.dx px (a plane's after its own share), so smoke, a swarm, a lamp is drawn wherever a copy of it is in view, lit there,
// and nothing jumps when the camera goes back; weather stays in the air of the land by itself. What goes WITH the view (the smoke
// of a train the camera follows, flies before the lens) is attached to it: life.attach(kit, life.camera), its px those of the screen.
// Kits that change px of a layer (painted parts, warps) and spill `areas` have one place: add another at x + pan.dx.
// Rigid rule: areas() hands the renderer FIXED world anchors; only a spill's level changes, in 8 steps, and which
// spills are written never depends on the camera. Nothing in here draws or moves anything behind the play plane per
// frame. drawFx() leaves the fx style fully reset after every kit. No allocation in update / draw / lights / areas.
// Planes: a kit with `plane` (every factory's `plane` option, or life.add(kit, { plane })) lives in that plane's own
// layer px. It is culled against the view AS THAT LAYER SEES IT (the layer px on screen this frame), updated with a
// context that has no disturbers, collider or particles (those are world px), never bumped, and drawn through an
// offset batch (and its drawFx through an offset fx): whole-px step plane.off, the plane's depth byte, plane.scale (live/core.js). It scrolls with its
// layer to the pixel and takes that layer's light, so scripts/rigid.mjs passes with it on screen. Hand the manager
// the camera the renderer draws with (update(dt, camera); or draw(batch, 0, r.camera) when they differ).
// Carrying: life.attach(child, parent, dx, dy) makes ANY kit ride ANY kit that has a place (a part's tip, a mover's
// pos, a painted body, anything with x, y): a kit with moveTo() is put at the parent's place + (dx, dy) every tick; any
// other kit (creatures, threads, an emitter kit) stays built where it is and is drawn, culled and bumped moved
// by how far the parent has travelled since it was attached, + (dx, dy): its lights (r.addLight) and what it emits
// (ctx.particles burst / emitter) are moved by the same whole-px offset, so a carried glow lights where it is drawn
// and a carried emitter emits from where it is drawn. Add the parent first.

import { boxOverlap } from '../world/entity.js';
import { pathOf, placeOf } from '../core/plugs.js';
import { frameScale, scaleOf } from '../core/scale.js';
import { takes } from '../core/options.js';
import { Z, zToByte } from '../gfx/depth.js';
import { CT, CDT, CCAMX, CCAMY, CVW, CVH, CLOOP, CSIZE, DSTRIDE, D_BODY, D_IMPACT, D_GUST, blown, createWind, createDisturbers, planeAt, onPlane, createOffsetBatch, createOffsetFx, planeMismatch } from './core.js';
import { Q_NOW, createCue } from './cue.js';

/** @typedef {import('./core.js').LiveKit} LiveKit @typedef {import('./core.js').LiveCtx} LiveCtx
 * @typedef {import('./core.js').LifeStats} LifeStats @typedef {import('./core.js').Wind} Wind */

const F_UPDATE = 1, F_DRAW = 2, F_LIGHT = 4, F_SEEN = 8, F_ALL = 15;
/** impact speed (px/s) that pushes like a body: impact(x, y, r, v) has strength clamp(v / IMPACT_REF, .25, 2) */
export const IMPACT_REF = 80;
/** steps of a spill level (areas()): a level only ever changes in eighths */
const LEVEL_STEPS = 8;
/** every sticky field of the fx style at its default (drawFx, for an fx without resetStyle()) */
const FX_RESET = Object.freeze({ blend: 'alpha', lit: false, gain: 1, z: 0, air: false, on: null, absorb: 1 });
/** numbers a kit keeps of its copies in a pan (repsOf) */
const RS = 6;

const OPTIONS = takes('createLife', 'wind particles events collider emit view seed loop updateMargin drawMargin lightMargin maxLights maxAreas disturbers layers floor pan unit');
const ADD_OPTIONS = takes('life.add', 'plane x y foot');

/**
 * @param {{ wind?: Wind, particles?: any, events?: any, collider?: import('./core.js').Collider | null,
 *   emit?: Record<string, number>, view?: [number, number], seed?: number, loop?: number, updateMargin?: number,
 *   drawMargin?: number, lightMargin?: number, maxLights?: number, maxAreas?: number, disturbers?: number,
 *   layers?: ArrayLike<{ name?: string, z: number, parallax?: number | ArrayLike<number> }> | { layers: any }, floor?: number,
 *   pan?: ReturnType<typeof import('../world/camera.js').loopPan> | null }} [o]
 *   emit: particle type ids by name (particles.types); loop: seconds of a SEAMLESS loop (0 = a game or a film);
 *   pan: the loopPan of a loop whose camera travels (its T is the loop): kits are drawn at every copy of the land in view;
 *   layers: the scene's LayerDefs (or a layerStack): add() then warns once per plane whose parallax is not that of
 *   the layer its depth falls in (live/core.js planeMismatch; the text is also kept in life.warnings);
 *   floor: the depth (z) of a floor seen from above (env.lights.floor), for kits added with `foot` (Z.WALL)
 */
export function createLife(o = {}) {
  OPTIONS(o);
  const windT = o.wind ? o.wind.loopT || 0 : 0, pan = o.pan ?? null;
  const loop = (o.loop ?? 0) > 0 ? +(/** @type {number} */ (o.loop)) : pan ? pan.T : windT;
  if (pan && !(typeof pan.period === 'function' && pan.T === loop)) throw new Error(`createLife({ pan }) needs the loopPan of the camera, as long as the loop: its T is ${pan.T}, the loop ${loop} s`);
  if (o.wind && windT !== loop) throw new Error(`createLife({ loop: ${loop} }) needs a wind with the same loop: createWind({ loop: ${loop} }) (this wind has loop ${windT})`);
  const wind = o.wind ?? createWind({ seed: o.seed ?? 7, loop: loop || undefined });
  const dist = createDisturbers(o.disturbers ?? 16), floorZ = zToByte(o.floor ?? Z.WALL);
  const v = new Float64Array(CSIZE);
  v[CVW] = o.view ? o.view[0] : frameScale().w; v[CVH] = o.view ? o.view[1] : frameScale().h; v[CLOOP] = loop;
  /** @type {LiveCtx} */
  const ctx = { v, wind, dist, events: o.events ?? null, particles: o.particles ?? null, collider: o.collider ?? null, emit: o.emit ?? {}, pan, cues: /** @type {any[]} */ ([]) };
  /** what happens in the scene (cue), and what the view was knocked by last */
  const CUES = ctx.cues ?? [], SHOVE = new Float64Array(2), KNOCK = new Int32Array(3), far = wind.open ?? wind;
  /** what a kit on a plane gets: the same clock, wind (without its shelter) and events; nothing that is in world px @type {LiveCtx} */
  const pctx = { v, wind: far, dist: createDisturbers(1), get events() { return ctx.events; }, particles: null, collider: null, get emit() { return ctx.emit; }, pan, cues: CUES };
  const ob = createOffsetBatch(), of = createOffsetFx();
  // carrying (attach): a second offset in front of the plane's, and the disturbers as a carried kit sees them
  const ab = createOffsetBatch(), af = createOffsetFx(), adist = createDisturbers(o.disturbers ?? 16), PO = new Float32Array(2);
  /** @type {LiveCtx} */
  const actx = { v, wind, dist: adist, get events() { return ctx.events; }, get particles() { return cur && ctx.particles ? rideParticles(cur) : ctx.particles; }, get collider() { return ctx.collider; }, get emit() { return ctx.emit; }, pan, cues: CUES };
  /** one record per kit (null = it rides nothing): { parent, dx, dy, bx, by, ox, oy, off, view, ps, psOf, ems }; view: it goes with the camera @type {any[]} */
  const rideOf = [];
  // the camera as given; what a kit that goes with it, or a copy of one in a pan, is moved by on top of all else, world px (stand)
  const CAM = new Float64Array(2), SH = new Int32Array(2), sb = createOffsetBatch(), sf = createOffsetFx();
  /** the ride whose kit is being called now (actx.particles answers for it) @type {any} */
  let cur = null;
  /**
   * What a carried kit without moveTo() emits must leave from where the kit is DRAWN: the particle system as that
   * kit sees it. burst() and emitter() take the kit's own built coordinates and add the ride's offset; everything
   * else (define, clone, count, touches) is the real system's. One per ride, so `ps === ctx.particles` holds for the kit.
   */
  const rideParticles = (/** @type {any} */ rd) => {
    const real = ctx.particles;
    if (rd.psOf === real) return rd.ps;
    rd.psOf = real; rd.ems.length = 0;
    const ps = rd.ps = Object.create(real);
    ps.burst = (/** @type {number} */ type, /** @type {number} */ px, /** @type {number} */ py, /** @type {any} */ count, /** @type {any} */ angle, /** @type {any} */ bvx, /** @type {any} */ bvy, /** @type {any} */ spread) =>
      real.burst(type, px + rd.ox + SH[0], py + rd.oy + SH[1], count, angle, bvx, bvy, spread);
    ps.emitter = (/** @type {number} */ type, /** @type {any} */ px, /** @type {number} */ py) => {
      if (typeof px !== 'number') {               // on a path of the kit's own px: the real one follows it, moved
        const at = pathOf(px), way = /** @type {import('../core/plugs.js').Path} */ ((t, out) => { at(t, out); out[0] += rd.ox + SH[0]; out[1] += rd.oy + SH[1]; });
        way.now = at.now;
        return real.emitter(type, way);
      }
      const re = real.emitter(type, px + rd.ox + SH[0], py + rd.oy + SH[1]);
      // the kit holds this one and writes it in its own coordinates; syncEmitters copies it to the real one, moved
      const pe = { type, x: px, y: py, vx: 0, vy: 0, active: true, rate: re.rate, angle: NaN, real: re, dead: false, remove() { pe.dead = true; re.remove(); } };
      rd.ems.push(pe);
      return pe;
    };
    return ps;
  };
  /** the emitters a carried kit holds, written through to the real ones at the ride's offset (stores only on a change) */
  const syncEmitters = (/** @type {any} */ rd) => {
    const es = rd.ems;
    for (let j = es.length - 1; j >= 0; j--) {
      const pe = es[j], re = pe.real;
      if (pe.dead) { es.splice(j, 1); continue; }
      const x = pe.x + rd.ox + SH[0], y = pe.y + rd.oy + SH[1];
      if (re.x !== x) re.x = x;
      if (re.y !== y) re.y = y;
      if (re.vx !== pe.vx) re.vx = pe.vx;
      if (re.vy !== pe.vy) re.vy = pe.vy;
      if (re.active !== pe.active) re.active = pe.active;
      if (re.rate !== pe.rate) re.rate = pe.rate;
      if (re.angle !== pe.angle && (re.angle === re.angle || pe.angle === pe.angle)) re.angle = pe.angle;
    }
  };
  // a carried kit's lights: a renderer whose addLight moves the light by the ride's offset (one per renderer, kept)
  /** @type {any} */ let lightR = null, lightOf = null;
  const LO = new Int32Array(2);
  const movedLights = (/** @type {any} */ r, /** @type {number} */ ox, /** @type {number} */ oy) => {
    if (lightOf !== r) {
      lightOf = r; lightR = Object.create(r);
      lightR.addLight = (/** @type {any} */ l) => {
        const dx = LO[0], dy = LO[1];
        if (l.kind === 'tube' || l.kind === 5) {        // a tube is placed by its two ends
          const x0 = l.x0, y0 = l.y0, x1 = l.x1, y1 = l.y1;
          l.x0 = x0 + dx; l.y0 = y0 + dy; l.x1 = x1 + dx; l.y1 = y1 + dy;
          r.addLight(l);
          l.x0 = x0; l.y0 = y0; l.x1 = x1; l.y1 = y1;
          return;
        }
        const x = l.x, y = l.y;
        l.x = x + dx; l.y = y + dy; r.addLight(l); l.x = x; l.y = y;
      };
    }
    LO[0] = ox; LO[1] = oy;
    return lightR;
  };
  /** put a carried kit where its carrier is now (moveTo), or note how far to move its drawing */
  const place = (/** @type {any} */ k, /** @type {any} */ rd) => {
    const p = rd.parent;
    if (p === life.camera) return;                                    // (moved by the camera itself: stand)
    if ((k.plane || null) !== (p.plane || null)) k.plane = p.plane || null;
    placeOf(p, PO);
    if (rd.off) { rd.ox = Math.round(PO[0] - rd.bx + rd.dx); rd.oy = Math.round(PO[1] - rd.by + rd.dy); return; }
    if (k.setFace && typeof p.face === 'number' && p.face !== rd.face) { rd.face = p.face; k.setFace(p.face); }
    k.moveTo(PO[0] + rd.dx * (rd.face < 0 ? -1 : 1), PO[1] + rd.dy);
  };
  /** the disturbers moved into the built coordinates of a kit that is drawn (ox, oy) from there */
  const shiftDist = (/** @type {number} */ ox, /** @type {number} */ oy) => {
    const s = dist.data, d = adist.data, m = dist.n * DSTRIDE;
    for (let q = 0; q < m; q += DSTRIDE) { d[q] = s[q] - ox; d[q + 1] = s[q + 1] - oy; d[q + 2] = s[q + 2]; d[q + 3] = s[q + 3]; d[q + 4] = s[q + 4]; d[q + 5] = s[q + 5]; d[q + 6] = s[q + 6]; d[q + 7] = s[q + 7]; }
    adist.n = dist.n;
  };
  const UK = scaleOf(/** @type {any} */ (o).unit ?? o.view).k;   // the margins follow the frame (core/scale.js)
  const mU = o.updateMargin ?? 40 * UK, mD = o.drawMargin ?? 96 * UK, mL = o.lightMargin ?? 160 * UK;
  const maxLights = o.maxLights ?? Infinity, maxAreas = o.maxAreas ?? 8;
  let toldLights = false, asked = false, drawn = 0;       // asked: lights(r) has run; drawn: frames, until the check below
  /** @type {LiveKit[]} */
  const kits = [];
  const layerTable = o.layers ? (Array.isArray(/** @type {any} */ (o.layers).layers) ? /** @type {any} */ (o.layers).layers : o.layers) : null;
  /** @type {string[]} */ const warnings = [];
  /** @type {any[]} */ const checked = [];
  let flags = new Uint8Array(32), touched = new Uint8Array(32), pick = new Uint8Array(32), key = new Float64Array(32);
  let awake = new Uint8Array(32);   // 1 while a kit is in the update range (sleep() is called when it leaves)
  let lastX = new Float64Array(32), lastY = new Float64Array(32);   // where a kit's bounds stood at its last update
  /** @type {LifeStats} */
  const stats = { kits: 0, active: 0, reactive: 0, lights: 0, particles: 0, moved: 0, reacted: 0 };
  // (stats.cues is there once something happens. A value, so that `stats` stays the plain record each tick writes into; what a cue reached
  // is worked out when it is read)
  const tellCues = () => {
    /** @type {any} */ (stats).cues = CUES.map((q) => ({ kind: q.name, at: q.at, x: q.x, y: q.y,
      get heard() { return q.answers().map((/** @type {any} */ r) => ({ kind: r.kind, at: r.at, box: [r.box[0] - Math.floor(CAM[0]), r.box[1] - Math.floor(CAM[1]), r.box[2], r.box[3]] })); } }));
  };
  /** @type {any} */ let cam = null;
  let started = false, n = 0, loopN = 0, warned = false;
  // the clock's floats in a typed array (a float written to a closure variable is a heap number on every write):
  // the time the tick count started from, the dt it counts in, the time of the last tick
  const CK = new Float64Array([0, -1, 0]), BASE = 0, LDT = 1, LT = 2;
  const KA = { x: 0, y: 0, w: 0, h: 0 }, KB = { x: 0, y: 0, w: 0, h: 0 };
  const own = {};   // tags the env.areas entries this manager wrote
  /** the gusts of the cues, for the kits on planes @type {any[]} */
  const blew = [];
  const blowFar = () => { if (far !== wind) pctx.wind = blew.length ? Object.assign(Object.create(far), blown(wind, far, blew), { fields: blew }) : far; };
  /** @type {any[]} */
  const pool = [];
  for (let i = 0; i < maxAreas; i++) pool.push({ x: 0, y: 0, w: 0, h: 0, color: null, gain: 1, shape: 'pool', falloff: undefined, onMaterial: undefined, on: undefined, owner: own });

  // A PAN draws copies. A copy (k, m) is the kit seen by a camera k·dx back, moved k·dx on: a whole period in the px of any plane.
  /** copies in reach of a kit: first and last along x, along y, then the nearest one; none without a pan @type {Int32Array} */
  let reps = new Int32Array(32 * RS);
  const mM = Math.max(mU, mD, mL), hx = pan ? pan.x0 : 0, hy = pan ? pan.y0 : 0;
  /** stand kit i where its copy (k, m) is: SH, the camera it sees, its plane */
  function stand(/** @type {number} */ i, /** @type {number} */ k, /** @type {number} */ m) {
    const rd = rideOf[i], pl = kits[i].plane;
    if (pan) ctx.pan = pctx.pan = actx.pan = rd !== null && rd.view ? null : pan;      // (what goes with the camera sees none that travels)
    if (rd !== null && rd.view) { SH[0] = Math.floor(CAM[0]); SH[1] = Math.floor(CAM[1]); v[CCAMX] = 0; v[CCAMY] = 0; }
    else { SH[0] = pan ? k * pan.dx : 0; SH[1] = pan ? m * pan.dy : 0; v[CCAMX] = CAM[0] - SH[0]; v[CCAMY] = CAM[1] - SH[1]; }
    if (pl) planeAt(pl, v[CCAMX], v[CCAMY]);
  }
  /** back to the camera as it is, for everything that is not a kit */
  function leave() { SH[0] = SH[1] = 0; v[CCAMX] = CAM[0]; v[CCAMY] = CAM[1]; }
  /** px between the view and kit i as it stands (0: some of it is in view) */
  function gapOf(/** @type {number} */ i) {
    const b = kits[i].bounds, pl = kits[i].plane, rd = rideOf[i], vw = v[CVW], vh = v[CVH];
    let kx = v[CCAMX], ky = v[CCAMY];
    if (pl) { kx -= pl.off[0]; ky -= pl.off[1]; }                      // the view's top-left in that plane's layer px
    if (rd && rd.off) { kx -= rd.ox; ky -= rd.oy; }                    // a carried kit: seen where it is drawn
    if (!Number.isFinite(b[0] + b[1] + b[2] + b[3])) return 0;
    const gx = Math.max(kx - b[0] - b[2], b[0] - kx - vw, 0), gy = Math.max(ky - b[1] - b[3], b[1] - ky - vh, 0);
    return gx > gy ? gx : gy;
  }
  /** the copies of kit i along one axis that could be in reach → reps[at], reps[at + 1]; the nearest → reps[near] */
  function repsOf(/** @type {number} */ i, /** @type {number} */ a, /** @type {number} */ at, /** @type {number} */ near) {
    const kit = /** @type {any} */ (kits[i]), pl = kit.plane, rd = rideOf[i], d = a ? pan.dy : pan.dx, P = pl ? pan.period(a ? pl.py : pl.px, a ? 'y' : 'x') : d;
    reps[at] = reps[at + 1] = reps[near] = 0;
    if (P === 0 || kit.pans || (rd && rd.view)) return;
    const b0 = kit.bounds[a], bw = kit.bounds[a + 2], vw = v[CVW + a], c = CAM[a];
    if (!Number.isFinite(b0 + bw)) {                                   // no bounds: built in the first period, reaching a view over its ends at most
      const u = c - (a ? hy : hx);
      reps[at] = Math.floor((u - vw) / d); reps[at + 1] = Math.max(reps[at], Math.ceil((u + 2 * vw) / d) - 1); reps[near] = Math.min(reps[at + 1], Math.max(reps[at], Math.floor((u + vw / 2) / d)));
      return;
    }
    const e = c - (pl ? pl.off[a] : 0) - (rd && rd.off ? (a ? rd.oy : rd.ox) : 0);
    reps[at] = Math.ceil((e - mM - b0 - bw) / P); reps[at + 1] = Math.floor((e + vw + mM - b0) / P); reps[near] = Math.round((e + (vw - bw) / 2 - b0) / P);
  }

  /** flags of every kit from its bounds and the view (the camera is read again: a paused page may have moved it) */
  function cull() {
    if (cam) { CAM[0] = cam.x; CAM[1] = cam.y; }
    for (let i = 0; i < kits.length; i++) {
      const q = i * RS;
      if (pan) { stand(i, 0, 0); repsOf(i, 0, q, q + 4); repsOf(i, 1, q + 2, q + 5); }
      stand(i, reps[q + 4], reps[q + 5]);
      const g = gapOf(i);
      flags[i] = (g <= mU ? F_UPDATE : 0) | (g <= mD ? F_DRAW : 0) | (g <= mL ? F_LIGHT : 0) | (g <= 0 ? F_SEEN : 0);
    }
    leave();
  }

  /** kit.bump for every body / impact row over the kit's bounds; a kit that says it reacted counts once per contact */
  function bump(/** @type {LiveKit} */ k, /** @type {number} */ i, /** @type {import('./core.js').Disturbers} */ dist) {
    const b = k.bounds, d = dist.data;
    let hit = false;
    KA.x = b[0]; KA.y = b[1]; KA.w = b[2]; KA.h = b[3];
    for (let r = 0, q = 0; r < dist.n; r++, q += DSTRIDE) {
      if (d[q + 7] === D_GUST) continue;
      KB.x = d[q]; KB.y = d[q + 1]; KB.w = d[q + 2]; KB.h = d[q + 3];
      if (!boxOverlap(KA, KB)) continue;
      const was = k.stat[1];
      if (/** @type {any} */ (k).bump(d[q] + d[q + 2] * 0.5, d[q + 1] + d[q + 3] * 0.5, d[q + 4], d[q + 5])) {
        if (!touched[i] && !hit && k.stat[1] === was) k.stat[1] = was + 1;
        hit = true;
      }
    }
    touched[i] = hit ? 1 : 0;
  }

  const life = {
    ctx, kits, stats, wind,
    /**
     * The view as something to ride: life.attach(kit, life.camera) makes a kit go with the camera, whatever that does (a pan
     * included). Its coordinates are then px of the screen, its lights and particles too; so are those of what rides it.
     */
    camera: Object.freeze({ x: 0, y: 0 }),
    /** what add() found wrong with a kit's plane (createLife({ layers })) */
    warnings,

    /**
     * Add a kit (any LiveKit); returns it. `at.plane` puts it on a plane (live/core.js createPlane: the kit's
     * coordinates are then that plane's layer px), sized about `at.x, at.y` when the plane has a scale. `at.foot`: the
     * row it stands on, on a floor seen from above: its px lie one depth byte nearer per px over that row (batch.pinZ),
     * so walls and walkers in front hide it whatever its own `z` is.
     * @template {LiveKit} K @param {K} kit @param {{ plane?: any, x?: number, y?: number, foot?: number }} [at] @returns {K}
     */
    add(kit, at) {
      ADD_OPTIONS(at);
      if (!kit || typeof kit.update !== 'function' || !kit.bounds || kit.bounds.length < 4 || !kit.stat || kit.stat.length < 2) {
        throw new Error('life.add: not a LiveKit (needs update(dt, ctx), bounds [x, y, w, h] and stat [moved, reactions])');
      }
      if (at && at.plane) onPlane(kit, at.plane, at.x, at.y);
      if (at && at.foot !== undefined) /** @type {any} */ (kit).foot = at.foot;
      if (kits.includes(kit)) return kit;
      for (const pl of kit.plane ? [kit.plane] : /** @type {any} */ (kit).planes ?? []) {   // planes: a kit that draws on several (walking() with a list)
        if (!layerTable || checked.includes(pl)) continue;
        checked.push(pl);
        const why = planeMismatch(pl, layerTable);
        if (why) { warnings.push(why); console.warn(`[pixelcore] life.add: ${why}`); }
      }
      if (kits.length >= flags.length) {
        const grow = (/** @type {any} */ a) => { const g = new a.constructor(a.length * 2); g.set(a); return g; };
        flags = grow(flags); reps = grow(reps); touched = grow(touched); pick = grow(pick); key = grow(key); awake = grow(awake); lastX = grow(lastX); lastY = grow(lastY);
      }
      flags[kits.length] = F_ALL; touched[kits.length] = 0; awake[kits.length] = 0; lastX[kits.length] = kit.bounds[0]; lastY[kits.length] = kit.bounds[1];
      kits.push(kit); rideOf.push(null);
      stats.kits = kits.length;
      if (typeof (/** @type {any} */ (kit)).attach === 'function') /** @type {any} */ (kit).attach(kit.plane ? pctx : ctx);
      if (typeof (/** @type {any} */ (kit)).hear === 'function') for (const c of CUES) /** @type {any} */ (kit).hear(c);
      return kit;
    },

    /**
     * Something happens: a thing lands, a bell is struck, a gust comes up. Every kit that can answers it, also one that is added
     * later: the kinds, what a row may say and who answers are in live/cue.js.
     *   life.cue({ at: 3, x: 420, y: 96, kind: 'call' })     a loop or a film: at second 3
     *   const slam = life.cue({ kind: 'thud' }); slam.fire(x, y)     a game
     * Make it before the first tick. @param {Parameters<typeof createCue>[0]} [o] @returns {ReturnType<typeof createCue>}
     */
    cue(o = {}) {
      const c = createCue({ ...o, loop, view: o.view ?? [v[CVW], v[CVH]] }), w = /** @type {any} */ (wind);
      c.wind = wind; c.kits = kits;
      c.fired = (/** @type {number} */ r) => {                          // (a game's camera has springs of its own)
        if (r >= c.set) for (const k of kits) if (typeof (/** @type {any} */ (k)).heard === 'function') /** @type {any} */ (k).heard(c, r);
        if (c.row.nudge && cam && typeof cam.kick === 'function') cam.kick(c.row.nudge[0] * c.R[r + 3], c.row.nudge[1] * c.R[r + 3]);
      };
      if (c.fields.length) {
        if (typeof w.join !== 'function') console.warn('[pixelcore] life.cue: this wind takes no gusts (it was not made by createWind), so nothing feels the air of it');
        else for (const f of c.fields) w.join(f);
        // (a kit on a plane reads the open wind, which knows neither shelter nor the scene's own fields: these it feels)
        blew.push(...c.fields); blowFar();
      }
      CUES.push(c); c.clock(v[CT]);
      // what happens and who hears it, for state() and record.mjs --check: boxes in px of the view
      tellCues();
      life.add(c);
      for (const k of kits) if (typeof (/** @type {any} */ (k)).hear === 'function') /** @type {any} */ (k).hear(c);
      return c;
    },

    /** Remove a kit (emitters off, it hears no events); true when it was there. What it painted into a layer stays until its own remove(). @param {LiveKit} kit */
    remove(kit) {
      const i = kits.indexOf(kit);
      if (i < 0) return false;
      if (kit.sleep) kit.sleep(kit.plane ? pctx : ctx);
      if (/** @type {any} */ (kit).detach) /** @type {any} */ (kit).detach();
      kits.splice(i, 1); rideOf.splice(i, 1);
      const cue = /** @type {any} */ (kit), ci = CUES.indexOf(cue);
      if (ci >= 0) {
        CUES.splice(ci, 1);
        for (const f of cue.fields) { if (typeof (/** @type {any} */ (wind)).leave === 'function') /** @type {any} */ (wind).leave(f); blew.splice(blew.indexOf(f), 1); }
        if (cue.fields.length) blowFar();
        tellCues();
      }
      for (let j = 0; j < rideOf.length; j++) if (rideOf[j] && rideOf[j].parent === kit) rideOf[j] = null;   // what rode it stays where it is
      flags.copyWithin(i, i + 1); touched.copyWithin(i, i + 1); awake.copyWithin(i, i + 1); lastX.copyWithin(i, i + 1); lastY.copyWithin(i, i + 1); reps.copyWithin(i * RS, (i + 1) * RS);
      stats.kits = kits.length;
      return true;
    },

    /**
     * Make `child` ride `parent` (both are added if they are not): any kit on any kit that has a place — a part's
     * tip(), a mover's or a painted body's `pos`, anything with x and y, else the middle of its bounds. A child with
     * moveTo() is put at the parent's place + (dx, dy) every tick (and turned with its face); any other child keeps
     * the coordinates it was built with and is drawn, culled and bumped moved by the parent's travel since this call,
     * + (dx, dy): build it standing where it should stand NOW, then attach. The child takes the parent's plane.
     * A child without moveTo() has its lights and its particles moved with its drawing (see the head of this file).
     * attach(child, null) lets go (the child stays where it is drawn only if it has moveTo(); another returns to
     * where it was built). life.camera is a parent too: the child goes with the view, its own px are those of the screen.
     * @template {LiveKit} K @param {K} child @param {any} parent @param {number} [dx] @param {number} [dy] @returns {K}
     */
    attach(child, parent, dx = 0, dy = 0) {
      const view = parent === life.camera || (!!parent && !!rideOf[kits.indexOf(parent)]?.view);         // (what rides a kit that goes with the camera does so too)
      if (parent && !kits.includes(parent) && typeof parent.update === 'function') life.add(parent);     // (else a place: { x, y })
      life.add(child);
      const i = kits.indexOf(child);
      if (!parent) { rideOf[i] = null; return child; }
      if (parent === child) throw new Error('life.attach: a kit cannot ride itself');
      placeOf(parent, PO);
      const lens = parent === life.camera, off = lens || typeof (/** @type {any} */ (child)).moveTo !== 'function';
      const rd = rideOf[i] = { parent, dx: Math.round(dx), dy: Math.round(dy), bx: PO[0], by: PO[1], ox: lens ? Math.round(dx) : 0, oy: lens ? Math.round(dy) : 0, off, view, face: 1, ps: null, psOf: null, ems: [] };
      for (let j = 0; j < kits.length; j++) if (rideOf[j] && rideOf[j].parent === child) rideOf[j].view = view;
      if (lens) return child;
      if (typeof (/** @type {any} */ (child)).carried === 'function') /** @type {any} */ (child).carried(parent);
      place(child, rd);
      if (!off && typeof (/** @type {any} */ (child)).compose === 'function') /** @type {any} */ (child).compose();
      return child;
    },
    /** the carrier of a kit (life.attach), or null @param {LiveKit} kit */
    carrierOf(kit) { const i = kits.indexOf(kit); return i >= 0 && rideOf[i] ? rideOf[i].parent : null; },
    /** px a carried kit is drawn, and lights, away from where it was built → out [dx, dy] (0, 0 for any other); in a pan, its copy nearest the view @param {LiveKit} kit @param {any} out */
    offsetOf(kit, out) {
      const i = kits.indexOf(kit), rd = rideOf[i], off = rd && rd.off;
      out[0] = off ? rd.ox : 0; out[1] = off ? rd.oy : 0;
      if (i >= 0 && (pan || (rd && rd.view))) { stand(i, reps[i * RS + 4], reps[i * RS + 5]); out[0] += SH[0]; out[1] += SH[1]; leave(); }
      return out;
    },

    /** A body that parts and bumps things this tick. @param {{ x: number, y: number, w: number, h: number }} box world px @param {number} [vx] px/s @param {number} [vy] */
    actor(box, vx = 0, vy = 0) { dist.add(box.x, box.y, box.w, box.h, vx, vy, 1, D_BODY); },

    /** An impact this tick (a landing, a blast): pushes away from (x, y) within r. @param {number} x @param {number} y @param {number} r px @param {number} [v] speed px/s (IMPACT_REF = a body's push) */
    impact(x, y, r, v = IMPACT_REF) {
      dist.add(x - r, y - r, r * 2, r * 2, 0, v, Math.min(2, Math.max(0.25, Math.abs(v) / IMPACT_REF)), D_IMPACT);
    },

    /**
     * One fixed tick: clock, wind, the kits near the view (and the state step of the ones that carry areas or set
     * `always`), then the disturbers are cleared. Call actor() / impact() before it, and do NOT also call wind.update.
     * @param {number} dt seconds @param {{ x: number, y: number } | null} [camera] the view's top-left (default: the last one, else 0, 0)
     */
    update(dt, camera) {
      if (camera) cam = camera;
      if (dt !== CK[LDT] || v[CT] !== CK[LT]) {
        CK[BASE] = v[CT]; n = 0; CK[LDT] = dt;
        const p = loop > 0 && dt > 0 ? Math.round(loop / dt) : 0;
        loopN = p > 0 && Math.abs(p * dt - loop) < 1e-6 ? p : 0;
      }
      n++;
      if (loopN && n >= loopN) n -= loopN;                 // t = T is t = 0, to the bit
      CK[LT] = v[CT] = CK[BASE] + n * dt; v[CDT] = dt;
      if (loop > 0) wind.time = v[CT]; else wind.update(dt);
      for (let i = 0; i < CUES.length; i++) CUES[i].C[Q_NOW] = v[CT];
      started = true;
      cull();
      let active = 0, reactive = 0, moved = 0, reacted = 0;
      for (let i = 0; i < kits.length; i++) {
        const k = kits[i], f = flags[i], rd = rideOf[i];
        let c = k.plane ? pctx : ctx;
        cur = null;
        if (rd) place(k, rd);
        stand(i, reps[i * RS + 4], reps[i * RS + 5]);
        if (c === ctx && ((rd && rd.off) || SH[0] !== 0 || SH[1] !== 0)) { cur = rd && rd.off ? rd : null; shiftDist(SH[0] + (cur ? cur.ox : 0), SH[1] + (cur ? cur.oy : 0)); c = actx; }
        if (f & F_UPDATE) {
          awake[i] = 1; lastX[i] = k.bounds[0]; lastY[i] = k.bounds[1];
          if (k.bump && dist.n && c !== pctx) bump(k, i, c.dist); else touched[i] = 0;
          k.update(dt, c);
          moved += k.stat[0];
        } else {
          if (awake[i]) { awake[i] = 0; if (k.sleep) k.sleep(c); }
          // light on the layers behind is a function of scene time and events, never of where the camera is
          if ((f & F_DRAW) && (k.bounds[0] !== lastX[i] || k.bounds[1] !== lastY[i])) {
            // drawn, not updated, and carried here since: it would be drawn at its old place
            lastX[i] = k.bounds[0]; lastY[i] = k.bounds[1]; k.update(dt, c); if (k.sleep) k.sleep(c);
          } else if (k.areas || k.always) { if (k.tick) k.tick(dt, c); else k.update(dt, c); }
        }
        if (cur && cur.ems.length) syncEmitters(cur);
        if (f & F_SEEN) { active++; if (k.reactive && c !== pctx) reactive++; }
        reacted += k.stat[1];
      }
      cur = null; leave();
      dist.clear();
      if (cam && CUES.length && typeof cam.kick !== 'function') {        // the view is knocked: whole px, on a camera that is a place
        let kx = 0, ky = 0;
        for (let i = 0; i < CUES.length; i++) { SHOVE[0] = v[CCAMX] + v[CVW] / 2; SHOVE[1] = v[CCAMY] + v[CVH] / 2; CUES[i].shove(SHOVE); kx += SHOVE[0]; ky += SHOVE[1]; }
        if (KNOCK[2] || kx !== 0 || ky !== 0) { KNOCK[2] = 1; cam.shakeX = KNOCK[0] = kx; cam.shakeY = KNOCK[1] = ky; }
      }
      stats.active = active; stats.reactive = reactive; stats.moved = Math.round(moved * 100) / 100; stats.reacted = reacted;
      stats.particles = ctx.particles ? ctx.particles.count | 0 : 0;
    },

    /**
     * Draw the kits near the view: pass 0 behind the actors, 1 in front, in the order they were added, each from the
     * batch's default style (what one leaves set never reaches the next, nor what you draw afterwards). A kit on a
     * plane is drawn in both passes at its plane's depth, moved to its layer px. `camera`: the frame's camera when it
     * is not the object given to update() (r.camera).
     * @param {any} batch @param {0|1} [pass] @param {{ x: number, y: number } | null} [camera]
     */
    draw(batch, pass = 0, camera) {
      if (camera) cam = camera;
      if (pass === 0 && (started || camera)) cull();
      // painted art that moves is uploaded in lights(r) (kit.sync): without that call it stands still, or is not there at all
      if (pass === 0 && drawn < 2 && ++drawn === 2 && !asked) {
        const n = kits.filter((k) => /** @type {any} */ (k).sync).length;
        if (n) console.warn(`[life] the page draws its kits but never calls life.lights(r): ${n} of them wait for it (moved paintings are uploaded there, lamps are lit there). Call it once a frame, with or without lamps.`);
      }
      for (let i = 0; i < kits.length; i++) {
        const k = kits[i];
        if (!(flags[i] & F_DRAW) || !k.draw) continue;
        const rd = rideOf[i], foot = /** @type {any} */ (k).foot, q = i * RS;
        cur = rd && rd.off && !k.plane ? rd : null;
        for (let m = reps[q + 2]; m <= reps[q + 3]; m++) for (let n = reps[q]; n <= reps[q + 1]; n++) {      // (once, without a pan)
          stand(i, n, m);
          if (pan && gapOf(i) > mD) continue;
          /** @type {any} */ let tb = SH[0] !== 0 || SH[1] !== 0 ? sb.bind(batch, SH[0], SH[1]) : batch;
          if (k.plane) tb = ob.plane(tb, k.plane, k.origin, k.bounds);
          if (rd && rd.off) tb = ab.bind(tb, rd.ox, rd.oy);
          if (batch?.resetStyle) batch.resetStyle();              // a style is sticky: none is handed from kit to kit
          if (foot !== undefined) batch.pinZ(floorZ, foot + SH[1] + (cur ? cur.oy : 0));
          k.draw(tb, k.plane ? pctx : cur ? actx : ctx, pass);
          if (foot !== undefined) batch.pinZ(0);
        }
      }
      if (batch?.resetStyle) batch.resetStyle();
      cur = null; leave();
    },

    /**
     * The kits' fx marks (air, mirrors, veils); the fx style is fully reset before the first kit and after each. A kit on a plane draws
     * through an offset fx (live/core.js createOffsetFx): its marks are in its plane's layer px, moved by plane.off
     * and depth-tested at the plane's z; one that sets `fxSpace: 'world'` gets the fx itself.
     * @param {any} fx
     */
    drawFx(fx) {
      if (fx.resetStyle) fx.resetStyle(); else fx.style(FX_RESET);      // (what the page drew before is not handed to the first kit)
      for (let i = 0; i < kits.length; i++) {
        const k = kits[i];
        if (!(flags[i] & F_DRAW) || !k.drawFx) continue;
        const rd = rideOf[i], q = i * RS;
        cur = rd && rd.off && !k.plane ? rd : null;
        for (let m = reps[q + 2]; m <= reps[q + 3]; m++) for (let n = reps[q]; n <= reps[q + 1]; n++) {
          stand(i, n, m);
          if (pan && gapOf(i) > mD) continue;
          /** @type {any} */ let tf = SH[0] !== 0 || SH[1] !== 0 ? sf.bind(fx, SH[0], SH[1]) : fx;
          if (k.plane && k.fxSpace !== 'world') tf = of.plane(tf, k.plane);
          if (rd && rd.off) tf = af.bind(tf, rd.ox, rd.oy);
          k.drawFx(tf, k.plane ? pctx : cur ? actx : ctx);
          if (fx.resetStyle) fx.resetStyle(); else fx.style(FX_RESET);
        }
      }
      cur = null; leave();
    },

    /**
     * Submit the kits' lights (r.addLight inside each kit), with `maxLights` only that many LIT kits, nearest first; an unlit kit
     * in range is called too (no slot: it adds nothing and steps what it switches), and kit.sync(r, ctx) runs for
     * every kit that has one. What a kit on the play plane fills the air with (kit.air: weather, mist) is told to the
     * renderer here (r.fillAir): the lamps show in it. Returns the count of lights.
     * @param {any} r
     */
    lights(r) {
      let c = 0, want = 1;
      asked = true;
      for (let i = 0; i < kits.length; i++) {
        const k = /** @type {any} */ (kits[i]);
        if (k.sync) k.sync(r, k.plane ? pctx : ctx);
        if (k.air && r.fillAir && !(k.plane && k.plane.behind)) r.fillAir(k.air, k.airAmount ?? 1);
        // a kit that cannot cast (behind the play plane: a lantern there is its glass; or `casts === false`) takes no
        // slot, so which play-plane lamps light never depends on how many far lanterns the camera has in range
        pick[i] = (flags[i] & F_LIGHT) && k.lights ? (k.lit !== false && k.casts !== false && !(k.plane && k.plane.behind) ? 1 : 3) : 0;
        if (pick[i] === 1) c++;
      }
      if (c > maxLights) {
        if (!toldLights) {
          toldLights = true;
          console.warn(`[life] ${c} kits with a lamp are near the view and maxLights is ${maxLights}: the ones farthest from its middle light nothing. Leave maxLights out and the renderer chooses, fades and names what it leaves out (env.lights.budget).`);
        }
        const mx = v[CCAMX] + v[CVW] * 0.5, my = v[CCAMY] + v[CVH] * 0.5;
        for (let i = 0; i < kits.length; i++) {
          if (!pick[i]) continue;
          const b = kits[i].bounds, pl = kits[i].plane, rd = rideOf[i], ro = rd && rd.off;
          stand(i, reps[i * RS + 4], reps[i * RS + 5]);
          const dx = b[0] + b[2] * 0.5 + (pl ? pl.off[0] : 0) + (ro ? rd.ox : 0) + SH[0] - mx, dy = b[1] + b[3] * 0.5 + (pl ? pl.off[1] : 0) + (ro ? rd.oy : 0) + SH[1] - my;
          key[i] = (Number.isFinite(dx + dy) ? dx * dx + dy * dy : 0) - (/** @type {any} */ (kits[i]).important ? 1e12 : 0);
        }
        for (let s = 0; s < maxLights; s++) {
          let best = -1;
          for (let i = 0; i < kits.length; i++) if (pick[i] === 1 && (best < 0 || key[i] < key[best])) best = i;
          pick[best] = 2;
        }
        want = 2;
      }
      let nl = 0;
      for (let i = 0; i < kits.length; i++) {
        if (pick[i] !== want && pick[i] !== 3) continue;
        // a carried kit that is drawn moved lights from where it is drawn
        const rd = rideOf[i], ro = rd && rd.off, q = i * RS;
        cur = ro && !kits[i].plane ? rd : null;
        for (let m = reps[q + 2]; m <= reps[q + 3]; m++) for (let n = reps[q]; n <= reps[q + 1]; n++) {
          stand(i, n, m);
          if (pan && gapOf(i) > mL) continue;
          const lx = SH[0] + (ro ? rd.ox : 0), ly = SH[1] + (ro ? rd.oy : 0);
          const got = /** @type {any} */ (kits[i]).lights(ro || lx !== 0 || ly !== 0 ? movedLights(r, lx, ly) : r, kits[i].plane ? pctx : cur ? actx : ctx);
          nl += typeof got === 'number' ? got : pick[i] === 3 ? 0 : 1;
        }
      }
      cur = null; leave();
      stats.lights = nl;
      return nl;
    },

    /**
     * Write the kits' spill areas into env.areas (kept; at most maxAreas with the scene's own, which stay first).
     * Entries: { x, y, w, h, color, gain: gain * level, shape }; level is held in eighths, x / y are the kit's fixed
     * anchor. Areas are NOT culled by the view (a far layer shows them long after the anchor left the screen), and
     * over the cap the choice is camera-free too: the lit spills in the order their kits were added (one console
     * warning the first time some are left out). Returns the number written.
     * @param {any} env the LightEnv
     */
    areas(env) {
      /** @type {any[]} */
      let list = env.areas;
      if (!Array.isArray(list)) list = env.areas = [];
      let w = 0;
      for (let i = 0; i < list.length; i++) { const q = list[i]; if (q && q.owner !== own) list[w++] = q; }
      const free = Math.min(pool.length, maxAreas - w);
      let j = 0, over = 0;
      for (let i = 0; i < kits.length; i++) {
        const as = kits[i].areas;
        if (!as) continue;
        for (let a = 0; a < as.length; a++) {
          const s = as[a];
          if (!(s.level * LEVEL_STEPS >= 0.5) || !(s.gain > 0)) continue;   // below the first step: dark
          if (j >= free) { over++; continue; }
          const p = pool[j++];
          p.x = s.x; p.y = s.y; p.w = s.w; p.h = s.h; p.color = s.color; p.shape = s.shape;
          p.gain = s.gain * Math.round(Math.min(1, s.level) * LEVEL_STEPS) / LEVEL_STEPS;
          p.falloff = s.falloff; p.onMaterial = s.onMaterial; p.on = s.on;
          list[w + j - 1] = p;
        }
      }
      if (list.length !== w + j) list.length = w + j;
      if (over > 0 && !warned) {
        warned = true;
        console.warn(`[pixelcore] life.areas: ${over + j} spills are lit but only ${Math.max(0, free)} fit (maxAreas ${maxAreas}, the scene's own first); the last added are left out`);
      }
      return j;
    },

    /** Back to t = 0: every kit's reset(), the disturbers and the wind clock. */
    reset() {
      for (let i = 0; i < kits.length; i++) { const k = kits[i]; if (k.sleep) k.sleep(k.plane ? pctx : ctx); if (k.reset) k.reset(); flags[i] = F_ALL; touched[i] = 0; awake[i] = 0; lastX[i] = lastY[i] = NaN; }
      dist.clear();
      for (let i = 0; i < CUES.length; i++) CUES[i].clock(0);
      if (cam && KNOCK[2]) { cam.shakeX = cam.shakeY = 0; KNOCK.fill(0); }
      v[CT] = 0; CK[BASE] = 0; n = 0; CK[LT] = 0; CK[LDT] = -1; wind.time = 0; started = false;
      stats.active = stats.reactive = stats.lights = stats.particles = stats.moved = stats.reacted = 0;
    },
  };
  // what blows with the wind is stepped before whatever reads it (a push, core/plugs.js, has nothing to step)
  for (const f of wind.fields ?? []) if (f.update && f.bounds && f.stat) life.add(f);
  (/** @type {any} */ (globalThis).__PX_LIVES ??= []).push(new WeakRef(life));   // the managers of a page, for shot.mjs --perf: which kits cost what
  return life;
}
