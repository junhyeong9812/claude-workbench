// @ts-check
// GI pass — 2D global illumination on the play plane with Radiance Cascades.
// Light-pass contract (renderer.js LIGHT PASSES).   Shaders: ./gi-glsl.js.
//
//   const gi = createGIPass(gl, caps, { width: BUF_W, height: BUF_H });
//   const fluenceTex = gi.render(ctx);   // ctx.scene: rgb = linear emitted radiance, a = occluder
//   gi.directionTex                      // RG16F: mean direction TOWARDS the light (or null)
//   gi.setQuality('high' | 'med' | 'low');  gi.dispose();
//
// INPUT SEMANTICS (ctx.scene, BUF-sized, read with texelFetch)
//   a >= 0.5                solid: blocks light; its rgb is emitted from the surface, plus one
//                           bounce of last frame's light (albedo from ctx.gAlbedo, env.gi.bounce)
//   a <  0.5, rgb > emitMin emitter you can walk through (a glowing cap, a flame, a light disc, a sign):
//                           a medium that EMITS like a surface of opacity clamp(max(rgb)/opaqueAt,
//                           0, 1) per px (a ray through bright pixels sees exactly their radiance,
//                           dim haze is translucent) but ABSORBS the light from behind it only
//                           with the fraction env.gi.emitterOpacity (default 0.1). Emitters of
//                           1-3 px should be of this kind: they are prefiltered and never alias.
//   a <  0 (-1)             the same, on a BACKGROUND layer (extract.js): emits, absorbs nothing
//                           (env.gi.bgOpacity, default 0) - a sign on a background layer does not shadow the play plane.
// CADENCE  (env.gi.cadence, default 2; 1 = everything every frame) A cascade is traced every per[c]-th frame of
//          the schedule (tier definition: `per`, phase `ph`; 'high' and the half-resolution 'med' = [1, 1, 2, 4, 4],
//          staggered so no two slow cascades fall on one frame; env.gi.cadenceFrom = k forces period 2 from
//          cascade k up). A cascade that is not traced keeps its texture; the cascade below reads it through
//          the world-anchored probe index (u_upShift), so a scrolling camera does not disturb it.
//          THE SCHEDULE IS GATED ON CAMERA TRAVEL: what a stale far cascade costs is light that lags the camera, so
//          the slow schedule is for a camera at rest or drifting. A frame whose camera moved `moveAt` px (3) or more
//          since the last one — and the MOVE_HOLD frames after it — uses the tier's `perMove` / `phMove` instead
//          ([1, 1, 1, 2, 2]: cascades 3 and 4 on alternate frames).
//          THE SCHEDULE FOLLOWS ctx.time, not the number of renders: its index advances on a frame whose time
//          advanced and restarts after a leap (time going back, or forward by more than TIME_JUMP = 0.25 s — a
//          stepped tool, a teleport). The frame after a leap retraces every cascade and rebuilds the bounce
//          (JUMP_ITERS runs of the pipeline from an empty history), so it depends on its own content only:
//          `step(120); capture()` gives the same bytes whatever was rendered before. Re-renders at one time (pause,
//          bench, a panning tool) alternate on a sub-index and never move the main one.
// SKY MAP  ctx.skyMap = { tex, x, y, w, h, rev } (renderer, passes/gi-sky.js): the scene's sky light in world space.
//          When it is given the cascades trace with a BLACK sky and the final stage adds env.gi.sky x ctx.skyScale x
//          map at each pixel's world position — a camera move does not change what sky light a play-plane pixel
//          receives (rays that leave the buffer would otherwise return the sky, so walls scrolling out of view would
//          let light in). pass.bakeSky(ctx) is what the map is made from: this pipeline on the static scene the
//          caller rendered (no emitters), sky = 1, no bounce, every cascade, into a target of its own — the live
//          history (output, bounce, schedule) is not touched, only the cascade textures are (the next frame retraces
//          them). 'low' has no map: its crude openness is already a local term.
// TIERS    'high' reads the guard-band scene. 'med' is the same pipeline on 2 px cells, no guard band: HALF_DOWN
//          halves the scene (a block with a solid pixel is solid; the emissive medium is kept exactly through a
//          coverage value), a second instance of this pass (a quarter of the pixels, `cellPx: 2`) runs on it and
//          HALF_UP stretches the result — bilinear fix, so no thin-wall leaks. 'low' evaluates
//          ctx.lights analytically and adds a GLOW POOL for emissive pixels: the scene's emission at half
//          resolution, blurred over 4 / 8 / 16 / 32 px blocks with weights ∝ block size (≈ the 1/d light of a
//          2-3 px emitter; unshadowed; env.gi.lowPool scales it, 0 = off). The renderer keeps the light discs
//          out of the scene on 'low' (pass.lowPool()).
// debug    pass.debug.defineTier(name, def) replaces a tier's definition for an A/B inside one page ·
//          useLegacy(true) = 'high' on the every-other-frame cadence whatever the camera does · taps(): texture taps
//          per cascade of the last traced frame.
//
// MEASURED (Apple M-series laptop GPU, ANGLE/Metal, 642x362)
//   tier  merge     cascades (probe px · rays)                    taps/frame  ms/frame *
//   high  bilinear  5: 1·4, 2·16, 4·64, 8·256, 16·1024             47-57 M    1.6-2.0
//   med   vis       5: 2·4, 4·16, 8·64, 16·256, 32·1024            32 M       0.8-0.9
//   low   analytic  -                                              ~5 M est.  0.15-0.25
//   * back-to-back throughput, every cascade every frame; 6 'high' / 16 'med' passes per frame still hold 60 fps.
//   The staggered schedule traces about 0.65x the taps of tracing every cascade on alternate frames, with an
//   identical settled picture.
//   leaks through a full-height wall, 25 positions: high 0/25 at 1, 2, 3 and 8 px; med 0/25 at
//   8 px, up to 3 % at grazing angles through 1-3 px walls. Error vs the 1/d law around one
//   emitter (ring means, d >= 6 px): high 1.5-2.8 % mean / 5-10 % max for 1-5 px emitters and
//   solid ones; med 1-3 % for 1-3 px emitters, 6 % (5 px) and 17 % (small SOLID emitters).

import { createProgram, createTarget, createTexture, drawFullscreen, FULLSCREEN_VS, hdrFormat } from '../gl.js';
import { unitOf } from '../../core/scale.js';
import { takes } from '../../core/options.js';
import { hexToLinear } from '../palette.js';
import * as G from './gi-glsl.js';
import { SPOT_AHEAD, ownBounce, softRadius } from './extract.js';

const UNITS = {
  u_scene: 0, u_albedo: 1, u_prev: 2, u_surf: 3, u_vol: 4, u_seeds: 5, u_field: 6,
  u_upper: 7, u_link: 8, u_c0: 9, u_c0dir: 10, u_fieldL: 11, u_upperDir: 12, u_emit: 13, u_skyMap: 14, u_emitDir: 15,
};

/**
 * Cascade tier definitions (override per tier with createGIPass(..., { tiers: { high: {...} } })).
 * s0 = probe spacing of cascade 0 (px) · L0 = cascade-0 interval (px) · n = cascade count (the
 * last one runs to the scene edge) · wide = second emitter prefilter pass · fix = 'bilinear' |
 * 'vis' | 'bilinear:k' (bilinear fix from cascade k up, windows below) | 'bilinear<k' (bilinear
 * fix below cascade k, windows from k up) · overlap = 'vis' interval extension in parent
 * spacings · maxSteps / minStep = per-cascade sphere-trace limits · altFrom = first cascade that
 * is traced only every second frame (see CADENCE in the header; >= n turns it off).
 * sp = probe spacing per cascade in px (default s0·2^c; an upper cascade may be sparser)
 * · per = trace period per cascade in frames (default: 1 below altFrom, 2 from it) · ph = phase
 * of each period (default c & 1) · guard = false: this tier reads the buffer-sized scene even
 * when a guard band exists · reach = 31, 15: jump flood with one or two passes less (distances saturate there).
 * perMove / phMove = period and phase per cascade while the camera travels moveAt px (cells) per frame
 * or more (default: per / ph, i.e. no gating) · legacy = true: the schedule counts rendered frames, not time
 * (A/B only).
 */
export const GI_TIERS = {
  // bilinear fix everywhere, classic spacing — so leak probes stay at 0 — on a staggered schedule: of
  // every 4 frames cascade 2 (light from 5-21 px) is traced on two, cascade 3 (21-85 px) on one and cascade 4 (beyond
  // 85 px) on one, never two of them in one frame. The far cascades are the dear ones (ms per FULL trace, fast laptop
  // GPU: c0 0.12, c1 0.22, c2 0.56, c3 1.58, c4 1.05).
  // Not used, and why: cascade 4 every 8th frame (too many play frames differ from every-frame tracing by more
  // than 1 % of pixels), windows for cascade 3 (`fix: 'bilinear<3'`: 1-1.6 % of the light in front of a 1-3 px wall
  // leaks through it) and a sparse top cascade (`sp: [1,2,4,8,32]`: 0.2-0.9 % of the settled picture changes).
  // The 1·1·2·4·4 schedule lags a MOVING camera, so it is the schedule of a camera at rest (`per` / `ph`); at
  // `moveAt` px of camera travel per frame or more the tier is on `perMove` / `phMove` — cascades 3 and 4 on
  // alternate frames (see CADENCE in the header).
  high: { s0: 1, L0: 1, n: 5, wide: false, fix: 'bilinear', overlap: 1.5, per: [1, 1, 2, 4, 4], ph: [0, 0, 1, 0, 2], perMove: [1, 1, 1, 2, 2], phMove: [0, 0, 0, 0, 1], moveAt: 3, maxSteps: [5, 10, 16, 20, 28], minStep: [1, 1, 1.25, 1.5, 1.75] },
  // the middle tier: the SAME pipeline as 'high' run on 2 px cells — the light scene is halved
  // (HALF_DOWN: solid if any pixel is, the emissive medium kept exactly), a second pass instance of a quarter of
  // the pixels runs every stage on it (bilinear fix: no thin-wall leaks), and the result is stretched back. No guard band.
  // Everything costs a quarter, not just the cascades (a 'med' that kept the full-resolution prefilter, flood and
  // final pass would be as dear as 'high').
  // `sub` = the definition the half-resolution instance uses as its 'high'.
  // (its cells are 2 px, so `moveAt: 2` cells is 4 px of camera travel per frame)
  med: { half: true, guard: false, sub: { s0: 1, L0: 1, n: 5, wide: false, fix: 'bilinear', overlap: 1.5, per: [1, 1, 2, 4, 4], ph: [0, 0, 1, 0, 2], perMove: [1, 1, 1, 2, 2], phMove: [0, 0, 0, 0, 1], moveAt: 2, maxSteps: [5, 10, 16, 20, 28], minStep: [1, 1, 1.25, 1.5, 1.75] } },
};
const PAD = 32;   // cascade 0 is padded by 32 px so 5 levels of its mip chain stay aligned to the world
const JFA_STEPS = [1, 32, 16, 8, 4, 2, 1];
const JFA_STEPS_31 = [1, 16, 8, 4, 2, 1];
const JFA_STEPS_LOW = [1, 8, 4, 2, 1];
/** full frames rendered after ctx.sceneStatic turns true before the output is frozen (bounce converges) */
export const STATIC_SETTLE = 12;
/**
 * … and after ctx.lightStill turns true: things move, but the light scene is the last frame's (gfx/lightcells.js). These frames are worked out on the ordinary
 * schedule, as if nobody had noticed; by the end of them the bounce has run through it some thirty times and one more changes no byte, so the rest are not
 * worked out at all. The schedule goes on counting, so that the first frame that wakes traces the cascades it would have traced anyway.
 */
export const QUIET_SETTLE = 120;
/** a step of ctx.time larger than this (seconds; a fixed-step app loop advances a few ticks per frame at most), or a
 *  step backwards, is a leap: the cached cascades and the bounce history describe another moment and are dropped */
const TIME_JUMP = 0.25;
/** full runs of the pipeline on the frame after a leap in time (direct light + JUMP_ITERS − 1 bounces) */
const JUMP_ITERS = 3;
/** low tier: gain of the glow pool around emissive pixels (env.gi.lowPool overrides; 0 = off) */
const LOW_POOL = 1;
/** px of the guard band, from the scene edge inward, over which emission fades in (env.gi.edgeFade overrides) */
const EDGE_FADE = 0;
/** frames the motion schedule (tier `perMove`) is kept after the camera last travelled `moveAt` px in one frame */
const MOVE_HOLD = 6;
/** render() calls after which the targets of a tier that is not in use are released (5 s at 60 fps) */
const FREE_AFTER = 300;
const EMPTY = Object.freeze({});
const ZERO4 = new Float32Array(4);
const mod = (a, n) => ((a % n) + n) % n;

// ---- LIGHT OF EFFECTS (ctx.emit: what renderer.emit / emitPoints collected this frame) -------------------------------
// A spark is no part of the light scene. In it, every ray that passes a spark would spend steps on it (behind 300 of
// them a fifth of the far light goes missing), the bounce of its wandering light would make the far walls boil, and the
// cascades could never rest. Its light is a sum on top of the scene's instead:
//   * a second instance of this pass (as 'med' has one) on 2 px cells, whose scene holds the walls and the marks and
//     nothing else: no bounce, no sky, no history, every cascade every frame. So it is a function of the frame's marks
//     and walls alone (a loop closes), it takes nothing from any other light, and the scene's own GI goes on resting;
//   * it ends EMIT_REACH px from a mark (at 360 px of height; it scales with the frame, 160 at most), fading from 0.3 of
//     that on (EMIT_TIER.fade): a px farther away keeps its bytes whatever the marks do. What fills a room is a lamp;
//   * only the part of the frame the marks can reach is worked on. GPU time a frame at 640 × 360, M-series laptop, on
//     top of the scene's (0.9 when it does not rest): a fire 0.5 ms, 40 fireflies all over the view 0.8, 512 marks there
//     2.0; 'low' about 0.1 for any of them;
//   * 'low' blurs the marks as it blurs emissive px: a glow of about 80 px that no wall stops.
// Needs float render targets (without them the marks give no light). Its targets (14 MB) exist while marks are in use.
/** marks one frame can hold; past it a mark hands its light to one in the same 16 px square of the world, or next to it, and is lost where there is none */
export const EMIT_MAX = 512;
/** the light a crowd of marks (what lies within some 40 px) may give together, in marks of power 1 and size 1: above it
 *  they dim alike, so a dense fire burns no hole into the picture, and one fire does not dim another */
export const EMIT_POWER = 48;
/** a mark of power 1, size 1 lights as a point light of intensity 1 and this radius (px) does through the GI */
export const EMIT_GAIN = 5;
export const EMIT_REACH = 128;
/** px round the buffer in which a mark still counts; over the outer 16 it fades in */
const EMIT_MARGIN = 48;
/** its cells sit on world px that are multiples of this: the largest block of the low tier's glow pool */
const EMIT_BLOCK = 64;
/** the least unit of a mark's spline in cells: from 1.5 on no ray spacing of the cascades makes a drifting mark blink */
const EMIT_SPLINE = 1.5;
/** 'low': gain that makes the glow pool of a mark as bright as its traced light */
const EMIT_POOL = 6;
const EMIT_TIER = { n: 4, per: [1, 1, 1, 1], ph: [0, 0, 0, 0], perMove: null, moveAt: 0, reach: 15, maxSteps: [6, 10, 24, 72], minStep: [1, 1, 1, 1], fade: 0.3 };
/** floats of a mark in createEmitted().data: x, y (world px), size, linear r, g, b (× power × size) */
const MARK_F = 6;
const MARK_CELL = 16;
/** a mark dimmer than this (power × size) is not worth a place */
const MARK_MIN = 0.004;

/**
 * The marks of one frame: filled by the renderer (emit, emitPoints), read by this pass as ctx.emit. Allocates only here.
 * begin(x, y, w, h) empties it (the view, world px; a mark more than 48 px outside is skipped) · add(x, y, color, power,
 * size) one mark (color 0xRRGGBB, or linear rgb) · addPoints(buf, n, gain) records of the fx pass (FX_POINT_STRIDE: x, y,
 * size, colour, power, unused) · finish() closes the frame: n = marks kept, power = their light in marks of power 1 and
 * size 1, scale[i] ≤ 1 = what holds the crowd round mark i under EMIT_POWER, sig = a hash of all of it, lost = marks past
 * EMIT_MAX with no neighbour to take their light · asked = add or addPoints was called at all, with or without a mark
 * that shines: the pass then makes what the marks need (12 shader programs, about 0.1 s), so that the first ember does
 * not hold a frame up.
 */
export function createEmitted() {
  const data = new Float32Array(EMIT_MAX * MARK_F), bits = new Uint32Array(data.buffer);
  const LIN = new Float32Array(256).map((_, i) => hexToLinear(i)[2]);
  // (numbers kept in typed arrays: a float in a variable that a closure captures is a heap number per assignment)
  const IN = new Float64Array(7), BOX = new Float64Array(4), SUM = new Float64Array(1);
  const power = new Float32Array(EMIT_MAX), scale = new Float32Array(EMIT_MAX).fill(1), dim = new Uint32Array(scale.buffer);
  /** power per 16 px square, before and after each half of the blur (limit) */
  let dens = new Float32Array(0), dens2 = dens, dimmed = false;
  /** first mark of every 16 px square, + 1; made when a frame goes past EMIT_MAX */
  let first = new Int16Array(0), cols = 0, rows = 0, cx0 = 0, cy0 = 0, sorted = false;
  const M = {
    data, scale, n: 0, power: 0, sig: 0, lost: 0, asked: false,
    /** @param {number} x @param {number} y @param {number} w @param {number} h the view, world px */
    begin(x, y, w, h) {
      M.n = 0; M.lost = 0; M.asked = false; SUM[0] = 0; sorted = false;
      BOX[0] = x - EMIT_MARGIN; BOX[1] = y - EMIT_MARGIN; BOX[2] = x + w + EMIT_MARGIN; BOX[3] = y + h + EMIT_MARGIN;
    },
    /** @param {number} x @param {number} y @param {number|ArrayLike<number>} color @param {number} power @param {number} [size] */
    add(x, y, color, power, size = 1) {
      M.asked = true;
      IN[0] = x; IN[1] = y; IN[2] = size; IN[6] = power;
      if (typeof color === 'number') { IN[3] = LIN[(color >> 16) & 255]; IN[4] = LIN[(color >> 8) & 255]; IN[5] = LIN[color & 255]; }
      else { IN[3] = color[0]; IN[4] = color[1]; IN[5] = color[2]; }
      take();
    },
    /** @param {ArrayLike<number>} buf @param {number} n @param {number} [gain] */
    addPoints(buf, n, gain = 1) {
      M.asked = true;
      for (let i = 0, o = 0; i < n; i++, o += 6) {
        const c = buf[o + 3];
        IN[0] = buf[o]; IN[1] = buf[o + 1]; IN[2] = buf[o + 2]; IN[6] = buf[o + 4] * gain;
        IN[3] = LIN[(c >> 16) & 255]; IN[4] = LIN[(c >> 8) & 255]; IN[5] = LIN[c & 255];
        take();
      }
    },
    finish() {
      const n = M.n * MARK_F;
      M.power = SUM[0];
      if (SUM[0] > EMIT_POWER) limit(); else if (dimmed) { scale.fill(1); dimmed = false; }
      let h = Math.imul(0x811c9dc5 ^ n, 16777619);
      for (let i = 0; i < n; i++) h = Math.imul(h ^ bits[i], 16777619);
      if (dimmed) for (let i = 0; i < M.n; i++) h = Math.imul(h ^ dim[i], 16777619);     // (a mark's record is its light, not its power)
      M.sig = h & 0x3fffffff;
    },
  };
  /** scale[i] = EMIT_POWER / the power round mark i, 1 at most. Round it = all of it up to 24 px away in x and in y, 0.6
   *  at 32, 0.15 at 48, from squares fixed to the world: no step when a mark moves, or the camera */
  function limit() {
    const x0 = Math.floor(BOX[0] / MARK_CELL) - 4, y0 = Math.floor(BOX[1] / MARK_CELL) - 4, w = Math.floor(BOX[2] / MARK_CELL) - x0 + 6, h = Math.floor(BOX[3] / MARK_CELL) - y0 + 6, N = w * h;
    if (dens.length < N) { dens = new Float32Array(N + 2 * (w + h)); dens2 = new Float32Array(dens.length); } else dens.fill(0);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < M.n; i++) {
        const u = data[i * MARK_F] / MARK_CELL - 0.5 - x0, v = data[i * MARK_F + 1] / MARK_CELL - 0.5 - y0, c = Math.floor(u), r = Math.floor(v), fx = u - c, fy = v - r, k = r * w + c;
        if (pass === 0) {
          const p = power[i];
          dens[k] += p * (1 - fx) * (1 - fy); dens[k + 1] += p * fx * (1 - fy); dens[k + w] += p * (1 - fx) * fy; dens[k + w + 1] += p * fx * fy;
        } else {
          const d = (dens[k] * (1 - fx) + dens[k + 1] * fx) * (1 - fy) + (dens[k + w] * (1 - fx) + dens[k + w + 1] * fx) * fy;
          scale[i] = d > EMIT_POWER ? EMIT_POWER / d : 1;
        }
      }
      if (pass > 0) break;
      for (let a = 0; a < 2; a++) {
        const s = a === 0 ? 1 : w, from = a === 0 ? dens : dens2, to = a === 0 ? dens2 : dens;
        to.fill(0);
        for (let k = 3 * s; k < N - 3 * s; k++) to[k] = from[k - s] + from[k] + from[k + s] + 0.6 * (from[k - 2 * s] + from[k + 2 * s]) + 0.15 * (from[k - 3 * s] + from[k + 3 * s]);
      }
    }
    dimmed = true;
  }
  /** the mark in IN joins the list (a mark is drawn 1 px large at least, and shines like that). Place and size are held
   *  to 1/16 px and the light to 1/1024: a loop whose particles come back with another last bit still closes */
  function take() {
    const x = Math.round(IN[0] * 16) / 16, y = Math.round(IN[1] * 16) / 16, s = Math.round(Math.min(32, Math.max(1, IN[2])) * 16) / 16, k = Math.round(IN[6] * s * 1024) / 1024;
    if (!(k > MARK_MIN && x > BOX[0] && y > BOX[1] && x < BOX[2] && y < BOX[3])) return;       // (NaN is out too)
    let i = M.n;
    if (i >= EMIT_MAX) {
      if (!sorted) sort();
      i = neighbour(Math.floor(x / MARK_CELL) - cx0, Math.floor(y / MARK_CELL) - cy0) - 1;
      if (i < 0) { M.lost++; return; }
      const o = i * MARK_F;
      power[i] += k;
      data[o + 2] = Math.max(data[o + 2], s); data[o + 3] += IN[3] * k; data[o + 4] += IN[4] * k; data[o + 5] += IN[5] * k;
    } else {
      const o = i * MARK_F;
      power[i] = k;
      data[o] = x; data[o + 1] = y; data[o + 2] = s; data[o + 3] = IN[3] * k; data[o + 4] = IN[4] * k; data[o + 5] = IN[5] * k;
      M.n++;
    }
    SUM[0] += k;
  }
  const square = (/** @type {number} */ x, /** @type {number} */ y) => (Math.floor(y / MARK_CELL) - cy0) * cols + Math.floor(x / MARK_CELL) - cx0;
  /** a kept mark of square (c, r) or of one of the 8 round it, + 1; 0 = there is none */
  function neighbour(/** @type {number} */ c, /** @type {number} */ r) {
    let k = first[r * cols + c];
    for (let j = Math.max(0, r - 1); k === 0 && j <= Math.min(rows - 1, r + 1); j++) for (let i = Math.max(0, c - 1); k === 0 && i <= Math.min(cols - 1, c + 1); i++) k = first[j * cols + i];
    return k;
  }
  function sort() {
    sorted = true;
    cx0 = Math.floor(BOX[0] / MARK_CELL); cy0 = Math.floor(BOX[1] / MARK_CELL);
    cols = Math.floor(BOX[2] / MARK_CELL) - cx0 + 1; rows = Math.floor(BOX[3] / MARK_CELL) - cy0 + 1;
    if (first.length < cols * rows) first = new Int16Array((cols + 1) * (rows + 1)); else first.fill(0);
    for (let i = EMIT_MAX - 1; i >= 0; i--) first[square(data[i * MARK_F], data[i * MARK_F + 1])] = i + 1;
  }
  return M;
}

/**
 * @typedef {Object} GIPass
 * @property {(ctx: any) => WebGLTexture} render   returns the fluence texture (see file header)
 * @property {(q: 'high'|'med'|'low') => void} setQuality
 * @property {(q: string) => boolean} wantsGuard   whether that tier reads ctx.sceneWide (the guard-band scene)
 * @property {() => void} resetHistory   forget the bounce history and every cached cascade (scene change, capture)
 * @property {() => void} dispose
 * @property {WebGLTexture|null} directionTex   RG16F: luminance-weighted mean direction towards the
 *   light in buffer space (+x = +fragCoord.x, +y = +fragCoord.y), length = anisotropy 0..1; null
 *   without float targets
 * @property {{ type: 'linear'|'sqrt', range: number }} encoding   how to decode the returned rgb
 * @property {boolean} profile   when true, per-stage ctx.timer queries are issued (benchmarks only)
 * @property {any} debug         internal targets for tools and A/B tests
 */

const OPTIONS = takes('createGIPass', 'tiers quality:high|med|low cellPx marks');

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('../gl.js').GLCaps} caps
 * @param {{ width: number, height: number }} size   buffer size (BUF_W × BUF_H)
 * @param {{ tiers?: Record<string, any>, quality?: 'high'|'med'|'low' }} [opts]
 * @returns {GIPass}
 */
export function createGIPass(gl, caps, size, opts = {}) {
  OPTIONS(opts);
  const W = Math.max(16, size.width | 0), H = Math.max(16, size.height | 0);
  const isFloat = !!caps.floatTargets;
  const HDR = { ...hdrFormat(gl, caps), filter: gl.LINEAR };
  // (RGBA8UI: the flood stores offsets of at most ±63 px, gi-glsl.js JFA_FS — half of RGBA16UI)
  const SEED = { internalFormat: gl.RGBA8UI, format: gl.RGBA_INTEGER, type: gl.UNSIGNED_BYTE };
  const head = G.header(isFloat);
  const DIRDEF = isFloat ? '#define DIR\n' : '';
  /** px per scene cell: 2 for the half-resolution instance of the 'med' tier (per-px quantities are scaled) */
  const CELL_PX = /** @type {any} */ (opts).cellPx === 2 ? 2 : 1;
  /** this is the instance that traces the marks (LIGHT OF EFFECTS): traceMarks() is its render() */
  const MARKS = /** @type {any} */ (opts).marks === true;
  const COVDEF = CELL_PX === 2 ? '#define COV\n' : '';

  // scene space: the buffer plus a guard band of GB px on every side (ctx.guard)
  let GB = 0, SW = W, SH = H, sizeEpoch = 1;

  /** @type {Record<string, any>} */
  const programs = {};
  /**
   * @param {string} key @param {string} fs @param {string} [defs]
   * @param {'scene'|'buf'} [space]  what u_size / u_invSize mean for this shader
   * @param {string} [vs] drawn with fill(), or with fillTiles() when it is TILES_VS
   */
  function program(key, fs, defs = '', space = 'scene', vs = FULLSCREEN_VS) {
    let p = programs[key];
    if (p) return p;
    p = createProgram(gl, vs, head + defs + fs, 'gi.' + key);
    p.use();
    for (const k in UNITS) if (p.loc[k] != null) gl.uniform1i(p.loc[k], UNITS[/** @type {keyof typeof UNITS} */ (k)]);
    // u_size is ivec2 in the prep-type shaders and vec2 in the probe shaders
    p.sizeInt = /uniform ivec2 u_size/.test(fs);
    p.space = space;
    p.sizeEpoch = 0;
    programs[key] = p;
    return p;
  }
  /** useProgram + (after a guard change) its size uniforms. @param {any} p */
  function use(p) {
    p.use();
    if (p.sizeEpoch === sizeEpoch) return;
    p.sizeEpoch = sizeEpoch;
    const w = p.space === 'buf' ? W : SW, h = p.space === 'buf' ? H : SH;
    if (p.loc.u_size != null) { if (p.sizeInt) gl.uniform2i(p.loc.u_size, w, h); else gl.uniform2f(p.loc.u_size, w, h); }
    if (p.loc.u_invSize != null) gl.uniform2f(p.loc.u_invSize, 1 / w, 1 / h);
  }
  /** @param {number} unit @param {WebGLTexture|null} tex */
  function bind(unit, tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); }
  /** what the marks can light, in cells: x0, y0, x1, y1 (traceMarks). Only the marks' instance draws less than its
   *  targets whole */
  const RECT = new Int32Array(4), F4 = new Float32Array(4);
  /** Draw the bound program over the bound target, whose texels are `s` cells wide. @param {number} s */
  function fill(s) {
    if (!MARKS) { drawFullscreen(gl); return; }
    const x0 = Math.max(0, Math.floor(RECT[0] / s) - 1), y0 = Math.max(0, Math.floor(RECT[1] / s) - 1);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, y0, Math.ceil(RECT[2] / s) + 2 - x0, Math.ceil(RECT[3] / s) + 2 - y0);
    drawFullscreen(gl);
    gl.disable(gl.SCISSOR_TEST);
  }
  /** (the marks' instance) The same for a cascade: that part of each of its direction tiles. @param {any} p @param {any} k */
  function fillTiles(p, k) {
    F4[0] = Math.max(0, Math.floor(RECT[0] / k.s) - 1); F4[1] = Math.max(0, Math.floor(RECT[1] / k.s) - 1);
    F4[2] = Math.min(k.nx, Math.ceil(RECT[2] / k.s) + 2); F4[3] = Math.min(k.ny, Math.ceil(RECT[3] / k.s) + 2);
    gl.uniform4fv(p.loc.u_rect, F4);
    gl.bindVertexArray(null);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, k.T * k.T);
  }

  // ---- targets -------------------------------------------------------------------------------
  // (the direction is two channels: RG16F — half the bytes of an RGBA16F)
  const DIR2 = { internalFormat: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT, filter: gl.LINEAR };
  const outT = createTarget(gl, { width: W, height: H, attachments: isFloat ? [HDR, DIR2] : [HDR] });
  const grey = createTexture(gl, { width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) });
  const LW = Math.ceil(W / 2) + 1, LH = Math.ceil(H / 2) + 1;
  /** scene-sized targets of the cascade tiers (built lazily, rebuilt when the guard changes)
   *  @type {null | { prep: import('../gl.js').Target, vol2: import('../gl.js').Target, jfa: import('../gl.js').Target[], field: import('../gl.js').Target }} */
  let shared = null;
  /** @type {null | { jfa: import('../gl.js').Target[], field: import('../gl.js').Target, light: import('../gl.js').Target, emit: import('../gl.js').Target }} */
  let low = null;
  /** output of bakeSky() (fluence + direction, buffer size): exists only while a sky map is being built
   *  @type {import('../gl.js').Target|null} */
  let bakeT = null;

  const pPrep = program('prep', G.PREP_FS, COVDEF);
  const pSeed = program('seed', G.SEED_FS);
  const pJfa = program('jfa', G.JFA_FS);
  const pDist = program('dist', G.DIST_FS);

  function ensureShared() {
    if (shared) return shared;
    shared = {
      prep: createTarget(gl, { width: SW, height: SH, attachments: [HDR, HDR] }),      // surf, vol
      vol2: /** @type {any} */ (null),          // the wide prefilter's target: made by the first tier that needs it
      jfa: [createTarget(gl, { width: SW, height: SH, attachments: [SEED] }), createTarget(gl, { width: SW, height: SH, attachments: [SEED] })],
      field: createTarget(gl, { width: SW, height: SH, attachments: [{ filter: gl.LINEAR }] }),
    };
    fieldEpoch++; fieldTier = '';
    if (!stats.live.includes('shared')) stats.live.push('shared');
    return shared;
  }
  function freeShared() {
    if (!shared) return;
    shared.prep.dispose(); if (shared.vol2) shared.vol2.dispose(); shared.jfa[0].dispose(); shared.jfa[1].dispose(); shared.field.dispose();
    shared = null; fieldTier = '';
  }

  // ---- cascade tiers (built lazily, released FREE_AFTER frames after the last use) -----------
  /** @type {Record<string, any>} */
  const tiers = {};
  /** debug: tier definitions that replace the table (pass.debug.defineTier) @type {Record<string, any>} */
  const defOver = {};
  /** the definition a tier is built from (cached: asked every frame by wantsGuard) @type {Record<string, any>} */
  const defCache = {};
  /** @param {string} name */
  function tierDef(name) {
    return defCache[name] || (defCache[name] = defOver[name] || { .../** @type {any} */ (GI_TIERS)[name], ...(opts.tiers && opts.tiers[name]) });
  }
  /** @param {'high'|'med'} name */
  function ensureTier(name) {
    // (two functions on purpose: buildTier() has locals that its helpers capture, so V8 allocates a context for them
    //  on ENTRY, 64 B a call: the cached lookup lives here, so the per-frame path allocates nothing)
    return tiers[name] || buildTier(name);
  }
  /** @param {'high'|'med'} name */
  function buildTier(name) {
    const def = tierDef(name);
    const spOf = (/** @type {number} */ c) => (def.sp && def.sp[c] > 0 ? def.sp[c] | 0 : def.s0 * (1 << c));
    const altFrom0 = def.altFrom != null ? Math.max(1, def.altFrom | 0) : 99;
    // fix: 'vis' | 'bilinear' | 'bilinear:k' (cascades >= k) | 'bilinear<k' (cascades < k)
    const fx = String(def.fix);
    const fixFrom = fx === 'bilinear' ? 0 : /^bilinear:\d+$/.test(fx) ? +fx.slice(9) : 99;
    const fixBelow = /^bilinear<\d+$/.test(fx) ? +fx.slice(9) : 0;
    const isB = (/** @type {number} */ c) => c >= fixFrom || c < fixBelow;
    const B = (/** @type {number} */ c) => def.L0 * (Math.pow(4, c + 1) - 1) / 3;
    const ovOf = (/** @type {number} */ c) => def.overlap * spOf(c + 1);
    const casc = [];
    for (let c = 0; c < def.n; c++) {
      const s = spOf(c), T = 1 << c, top = c === def.n - 1;
      const nx = s === 1 ? W : Math.ceil(W / s) + 1, ny = s === 1 ? H : Math.ceil(H / s) + 1;
      // direction output: cascade 0 (the result) and cascade 1 (its 16 ray directions give
      // cascade 0 a far better first moment than its own 4 diagonals)
      const dir = c <= 1 && isFloat;
      const udir = c === 0 && isFloat && def.n > 1;
      const bfix = isB(c) && !top;          // this cascade merges with one trace per parent
      const lowerB = c > 0 && isB(c - 1);   // the cascade below hands over at exactly B(c-1)
      const key = 'casc' + (top ? 'T' : '') + (dir ? 'D' : '') + (udir ? 'U' : '') + (bfix ? 'B' : '');
      casc.push({
        c, s, T, nx, ny, top, tw: nx * T, th: ny * T,
        shift: s === 1 ? 0 : -0.5,
        maxReloc: s === 1 ? 0 : 0.75 * s,
        t0: c === 0 ? 0 : B(c - 1),
        tB: B(c),
        t1: top ? def.end || 1e9 : B(c) + ovOf(c),
        bfix,
        winA: c === 0 || lowerB ? [-1e6, 1] : [B(c - 1), 1 / ovOf(c - 1)],
        winB: top || bfix ? [1e9, 1] : [B(c), 1 / ovOf(c)],
        angStep: Math.PI * 2 / Math.pow(4, c + 1),
        rays: Math.pow(4, c + 1),
        minStep: def.minStep[Math.min(c, def.minStep.length - 1)],
        maxSteps: def.maxSteps[Math.min(c, def.maxSteps.length - 1)],
        prog: program(key + (c === 0 ? '0' : ''), G.CASCADE_FS, (top ? '#define TOP\n' : '') + (c === 0 ? '#define C0\n' : '') + (dir ? '#define DIR\n' : '') + (udir ? '#define UDIR\n' : '') + (bfix ? '#define BFIX\n' : '') + (MARKS ? '#define EMIT\n' : ''), 'scene', MARKS ? G.TILES_VS : FULLSCREEN_VS),
        pad: c === 0 ? PAD / s : 0,
        // (cascade 1's direction attachment is read as .rg only: RG16F, half the bytes — 0.9 MB at 'high'.
        //  Cascade 0's keeps four channels: its .b is the tap counter debug.taps() reads back.)
        target: createTarget(gl, { width: nx * T + (c === 0 ? PAD / s : 0), height: ny * T + (c === 0 ? PAD / s : 0), attachments: dir ? [HDR, c === 0 ? HDR : DIR2] : [HDR] }),
        link: top ? null : createTarget(gl, { width: nx, height: ny, attachments: [{}] }),
        // cadence state: lattice base (world probe index of probe 0) of the texture's content,
        // whether it holds a traced frame, and the field the link texture was built from
        lx: 0, ly: 0, valid: false, linkEpoch: 0,
        per: Math.max(1, (def.per && def.per[c]) | 0 || (c >= altFrom0 ? 2 : 1)),
        ph: def.ph && def.ph[c] != null ? def.ph[c] | 0 : c & 1,
        // the schedule of a travelling camera (0 = same as at rest)
        perM: def.perMove ? Math.max(1, def.perMove[c] | 0) : 0,
        phM: def.phMove && def.phMove[c] != null ? def.phMove[c] | 0 : c & 1,
        // the cascade's constant float uniforms in one typed array (uploaded with uniform*fv(loc, U, offset, n):
        // a non-integer number handed to gl.uniform1f / 2f is boxed on every call — 0.4 KB per frame here)
        U: /** @type {any} */ (null),
      });
    }
    for (let c = 0; c < def.n; c++) {
      const k = casc[c], u = c + 1 < def.n ? casc[c + 1] : null;
      k.U = new Float32Array([k.t0, k.t1, k.winA[0], k.winA[1], k.winB[0], k.winB[1], k.angStep, k.minStep, 0.5 + 0.25 * k.minStep, k.tB,
        u ? 1 / u.tw : 0, u ? 1 / u.th : 0, k.maxReloc, k.s]);
    }
    // cascade 0 gets a short mip chain every frame (up to 32 px blocks): the final pass fills
    // solid pixels from it
    for (const tex of casc[0].target.tex) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.round(Math.log2(PAD / casc[0].s)));
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const half = casc[0].s !== 1;
    const t = {
      name, def, casc,
      altFrom: altFrom0,
      /** camera travel per frame (px of this instance: cells) from which the motion schedule applies; 0 = never */
      moveAt: def.perMove ? Math.max(0, +def.moveAt || 0) : 0,
      // jump flood: the full reach (63 px) or, with def.reach 31 or 15, less (distances saturate at 31.75 or 15 px)
      jfa: def.reach === 31 ? JFA_STEPS_31 : def.reach === 15 ? JFA_STEPS_LOW : JFA_STEPS,
      reach: def.reach === 31 ? 31.75 : def.reach === 15 ? 15 : G.DMAX,
      visTest: def.visTest != null ? !!def.visTest : true,
      pLink: program('link', G.LINK_FS),
      pWide: def.wide ? program('volwide', G.VOLWIDE_FS) : null,
      pFinal: program('final' + (half ? 'H' : ''), G.FINAL_FS, DIRDEF + (half ? '#define HALF\n' : '')),
      lastUsed: callNo,
    };
    tiers[name] = t;
    if (!stats.live.includes(name)) stats.live.push(name);
    return t;
  }
  /** @param {string} name */
  function freeTier(name) {
    const t = tiers[name];
    if (!t) return;
    for (const k of t.casc) { k.target.dispose(); if (k.link) k.link.dispose(); }
    delete tiers[name];
    if (fieldTier === name) fieldTier = '';
  }

  // ---- 'med': the pipeline at half resolution (see GI_TIERS.med) ------------------------------------------------
  /** @type {null | { down: import('../gl.js').Target, pass: GIPass, ctx: any }} */
  let half = null;
  let halfUsed = 0;
  function ensureHalf() {
    if (half) return half;
    const down = createTarget(gl, { width: LW, height: LH, attachments: [{ ...hdrFormat(gl, caps), filter: gl.NEAREST }, {}] });
    const sub = createGIPass(gl, caps, { width: LW, height: LH }, /** @type {any} */ ({ cellPx: 2, quality: 'high', tiers: { high: tierDef('med').sub || {} } }));
    program('halfDown', G.HALF_DOWN_FS, '', 'buf');
    program('halfUp', G.HALF_UP_FS, DIRDEF, 'buf');
    half = {
      down, pass: sub,
      ctx: { gl, caps, scene: null, gAlbedo: null, env: null, time: 0, camera: { x: 0, y: 0 }, quality: 'high', timer: null, lights: null,
        fieldStatic: false, sceneStatic: false, lightStill: false, sceneEmpty: false, giFull: false, skyScale: 1, guard: 0, sceneWide: null, gAlbedoWide: null },
    };
    if (!stats.live.includes('half')) stats.live.push('half');
    return half;
  }
  function freeHalf() {
    if (!half) return;
    half.down.dispose(); half.pass.dispose();
    half = null;
  }
  /** @param {string} q  true when that tier is the half-resolution pipeline */
  const isHalf = (q) => q === 'med' && tierDef('med').half === true;
  /**
   * @param {any} ctx @param {WebGLTexture} scene @param {any} env @param {number} ox @param {number} oy
   * @param {boolean} bake  the sky-only trace of bakeSky(): the instance's bakeSky() into bakeT instead of the output
   * @param {boolean} quiet  the light scene, the place and the environment are those of the last frame: what is made of nothing else is kept
   * @returns {string} 'none', or how the instance rested and with it this output
   */
  function renderHalf(ctx, scene, env, ox, oy, bake, quiet) {
    const h = ensureHalf();
    halfUsed = callNo;
    const px = mod(ox, 2), py = mod(oy, 2);
    if (!quiet) {
      const pd = programs.halfDown;
      h.down.bind();
      use(pd);
      bind(UNITS.u_scene, scene);
      bind(UNITS.u_albedo, ctx.gAlbedo || grey);
      gl.uniform2i(pd.loc.u_par, px, py);
      gl.uniform1f(pd.loc.u_sceneScale, env.sceneScale != null ? +env.sceneScale : 1);
      gl.uniform1f(pd.loc.u_emitMin, env.emitMin != null ? +env.emitMin : 0.02);
      gl.uniform1f(pd.loc.u_opq, 1 / Math.max(1e-3, env.opaqueAt != null ? +env.opaqueAt : 0.5));
      drawFullscreen(gl);
    }
    const c = h.ctx;
    c.scene = h.down.tex[0]; c.gAlbedo = h.down.tex[1]; c.env = ctx.env; c.time = ctx.time;
    c.camera.x = Math.floor(ox / 2) + 1; c.camera.y = Math.floor(oy / 2) + 1;       // its origin = this one in cells
    c.fieldStatic = ctx.fieldStatic === true; c.sceneStatic = ctx.sceneStatic === true; c.lightStill = quiet; c.giFull = ctx.giFull === true;
    c.skyScale = typeof ctx.skyScale === 'number' ? ctx.skyScale : 1;
    // the sky map is added HERE, at full resolution (HALF_UP); the instance then traces with a black sky
    const map = !bake && skyMapOf(ctx);
    c.skyOff = !!map;
    /** @type {any} */ let tex, dir;
    if (bake) { const b = /** @type {any} */ (h.pass).bakeSky(c); tex = b ? b.tex : null; dir = b ? b.dir : null; }
    else { tex = h.pass.render(c); dir = h.pass.directionTex; }
    const st = /** @type {any} */ (h.pass).debug.stats;
    if (!bake && quiet && st.skipped === 'quiet') return 'quiet';
    const pu = programs.halfUp;
    gl.disable(gl.BLEND);
    (bake ? /** @type {any} */ (bakeT) : outT).bind();
    use(pu);
    bind(UNITS.u_c0, tex);
    if (isFloat) bind(UNITS.u_c0dir, dir);
    gl.uniform2f(pu.loc.u_par, px, py);
    gl.uniform2f(pu.loc.u_c0Inv, 1 / LW, 1 / LH);
    setSky(pu, map, ctx, env, ox, oy);
    drawFullscreen(gl);
    if (bake) return 'none';
    stats.traced = st.traced; stats.fieldSkipped = st.fieldSkipped; stats.jumped = st.jumped;
    fieldTier = '';
    return 'none';
  }

  // ---- LIGHT OF EFFECTS: the marks' own scene, its trace, and the sum (see the constants above) ------------------------
  /** the program that draws marks: in a scene with walls (the traced tiers) or without ('low') @param {boolean} walls */
  function markProgram(walls) {
    const key = walls ? 'emitMark' : 'emitMarkPool', defs = walls ? '#define WALLS\n' : '';
    let p = programs[key];
    if (p) return p;
    p = createProgram(gl, G.EMIT_MARK_VS.replace('\n', '\n' + defs), head + defs + G.EMIT_MARK_FS, 'gi.' + key);
    p.use();
    if (p.loc.u_scene != null) gl.uniform1i(p.loc.u_scene, UNITS.u_scene);
    programs[key] = p;
    return p;
  }
  /** Add `n` marks of the instance buffer `vao` to the bound target of w × h cells. @param {any} p markProgram() */
  function drawMarks(p, vao, n, w, h) {
    F2[0] = 1 / w; F2[1] = 1 / h;
    gl.uniform2fv(p.loc.u_emitInv, F2);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
  const MARK_CTX = { gAlbedo: null, gAlbedoWide: null, fieldStatic: false, skyOff: true, skyMap: null, skyScale: 1 };
  /** the seeds where there are none, and the field there: both distances at their most, no offset */
  const NO_SEED = new Uint32Array(4), FAR = new Float32Array([1, 1, 128 / 255, 128 / 255]);
  /**
   * (the instance made with `marks`) The light of `n` marks among the walls of `scene`, a light scene at full
   * resolution whose texel (px, py) is the corner of cell (0, 0). Result: this instance's output target. Only the cells
   * the marks can light are worked on (fill); every target is cleared as it is bound, so nothing of an earlier frame is
   * left beside them.
   * @param {WebGLTexture} scene @param {number} px @param {number} py @param {any} env env.gi
   * @param {number} ox @param {number} oy world cell of cell (0, 0) @param {WebGLVertexArrayObject} vao @param {number} n
   * @param {ArrayLike<number>} box what holds every mark, in cells: x0, y0, x1, y1
   */
  function traceMarks(scene, px, py, env, ox, oy, vao, n, box) {
    const tier = ensureTier('high'), S = ensureShared(), pw = program('emitWalls', G.EMIT_WALLS_FS), pm = markProgram(true), far = tier.def.end + 1;
    RECT[0] = Math.max(0, Math.floor(box[0] - far)); RECT[1] = Math.max(0, Math.floor(box[1] - far));
    RECT[2] = Math.min(W, Math.ceil(box[2] + far)); RECT[3] = Math.min(H, Math.ceil(box[3] + far));
    S.prep.bind(); gl.clearBufferfv(gl.COLOR, 0, ZERO4); gl.clearBufferfv(gl.COLOR, 1, ZERO4);
    use(pw);
    bind(UNITS.u_scene, scene);
    gl.uniform2i(pw.loc.u_emitPx, px, py);
    fill(1);
    pm.use();
    gl.uniform2i(pm.loc.u_emitPx, px, py);
    drawMarks(pm, vao, n, W, H);
    renderCascades(MARK_CTX, scene, env, tier, null, ox, oy, true, false, false);
  }

  /** what the marks need: exists while they are in use
   *  @type {null | { w: number, h: number, vao: WebGLVertexArrayObject, vbo: WebGLBuffer, data: Float32Array, box: Float32Array, sum: import('../gl.js').Target, traced: any, pool: import('../gl.js').Target|null }} */
  let marks = null;
  // the frame the sum was made of: signature of the marks, corner of the cells, tier, revision of the scene's own light
  let marksUsed = 0, marksOk = false, markSig = 0, markX = 0, markY = 0, markQ = '', markRev = -1, outRev = 0;
  const MARK_ENV = 0, MS = new Float64Array(1);
  function ensureMarks() {
    if (marks) return marks;
    const up = (/** @type {number} */ px) => Math.ceil((px + 2 * EMIT_MARGIN + EMIT_BLOCK - 1) / EMIT_BLOCK) * (EMIT_BLOCK / 2);
    const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray()), vbo = /** @type {WebGLBuffer} */ (gl.createBuffer());
    const data = new Float32Array(EMIT_MAX * MARK_F);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STREAM_DRAW);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, MARK_F * 4, i * 12);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    marks = { w: up(W), h: up(H), vao, vbo, data, box: new Float32Array(4), sum: createTarget(gl, { width: W, height: H, attachments: [HDR, DIR2] }), traced: null, pool: null };
    marksOk = false;
    refreshLive();
    return marks;
  }
  function freeMarks() {
    if (!marks) return;
    gl.deleteVertexArray(marks.vao); gl.deleteBuffer(marks.vbo);
    marks.sum.dispose(); if (marks.traced) marks.traced.dispose(); if (marks.pool) marks.pool.dispose();
    marks = null; marksOk = false;
  }
  function tracedMarks(/** @type {NonNullable<typeof marks>} */ K) {
    if (K.traced) return K.traced;
    const reach = Math.min(160, EMIT_REACH * unitOf(/** @type {any} */ (size).viewWidth || W - 2, /** @type {any} */ (size).viewHeight || H - 2));
    K.traced = createGIPass(gl, caps, { width: K.w, height: K.h }, /** @type {any} */ ({ cellPx: 2, marks: true, tiers: { high: { ...EMIT_TIER, end: reach / 2 } } }));
    return K.traced;
  }
  function poolOfMarks(/** @type {NonNullable<typeof marks>} */ K) {
    if (K.pool) return K.pool;
    K.pool = createTarget(gl, { width: K.w, height: K.h, attachments: [HDR] });
    gl.bindTexture(gl.TEXTURE_2D, K.pool.tex[0]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 5);
    gl.generateMipmap(gl.TEXTURE_2D);
    return K.pool;
  }
  /**
   * The scene's light (outT) plus that of the frame's marks, in marks.sum. Drawn again only when one of them changed.
   * @param {any} ctx @param {any} e ctx.emit (createEmitted) @param {any} env env.gi @param {number} ox @param {number} oy
   * @returns {boolean} false: no mark gives light here, outT is the answer
   */
  function addMarks(ctx, e, env, ox, oy) {
    const pool = quality === 'low', poolK = env.lowPool != null ? Math.max(0, +env.lowPool || 0) : LOW_POOL;
    if (pool && !(poolK > 0)) return false;
    const wx = Math.floor((ox - EMIT_MARGIN) / EMIT_BLOCK) * EMIT_BLOCK, wy = Math.floor((oy - EMIT_MARGIN) / EMIT_BLOCK) * EMIT_BLOCK;
    marksUsed = callNo;
    const same = marksOk && ctx.fieldStatic === true && ctx.giFull !== true && markSig === e.sig && markX === wx && markY === wy
      && prevMarkOx === ox && prevMarkOy === oy && markQ === quality && MS[MARK_ENV] === GS[ENV_SIG];
    if (same && markRev === outRev) return true;
    const K = ensureMarks();
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE); gl.disable(gl.DITHER); gl.colorMask(true, true, true, true);
    if (!same) {
      marksOk = false;
      const n = placeMarks(K.data, K.box, e, env, ox, oy, wx, wy, pool ? EMIT_POOL * poolK : 1);
      stats.marks = n;
      if (n === 0) return false;
      gl.bindBuffer(gl.ARRAY_BUFFER, K.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, K.data, 0, n * MARK_F);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      if (pool) {
        const T = poolOfMarks(K), pm = markProgram(false);
        T.bind();
        gl.clearBufferfv(gl.COLOR, 0, ZERO4);
        pm.use();
        drawMarks(pm, K.vao, n, K.w, K.h);
        bind(UNITS.u_emit, T.tex[0]);
        gl.generateMipmap(gl.TEXTURE_2D);
      } else {
        const wide = GB > 0;
        tracedMarks(K).traceMarks(wide ? ctx.sceneWide : ctx.scene, wx - ox + (wide ? GB : 0), wy - oy + (wide ? GB : 0), env, wx / 2, wy / 2, K.vao, n, K.box);
      }
      marksOk = true; markSig = e.sig; markX = wx; markY = wy; prevMarkOx = ox; prevMarkOy = oy; markQ = quality; MS[MARK_ENV] = GS[ENV_SIG];
    }
    // the sum
    const p = pool ? program('emitAddPool', G.EMIT_ADD_FS, '#define POOL\n', 'buf') : program('emitAdd', G.EMIT_ADD_FS, '', 'buf');
    K.sum.bind();
    use(p);
    bind(UNITS.u_c0, outT.tex[0]);
    bind(UNITS.u_c0dir, outT.tex[1]);
    const from = pool ? /** @type {any} */ (K.pool) : K.traced.debug.out;
    bind(UNITS.u_emit, from.tex[0]);
    if (!pool) bind(UNITS.u_emitDir, from.tex[1]);
    gl.uniform2f(p.loc.u_emitOff, ox - wx, oy - wy);
    F2[0] = 1 / K.w; F2[1] = 1 / K.h;
    gl.uniform2fv(p.loc.u_emitInv, F2);
    drawFullscreen(gl);
    gl.activeTexture(gl.TEXTURE0);
    markRev = outRev;
    return true;
  }
  let prevMarkOx = 0, prevMarkOy = 0;
  const WARM = { n: 1, sig: -1, data: new Float32Array(MARK_F), scale: new Float32Array(1) };
  /** Nothing glows yet, but the frame asked for marks: run their passes once with a black one, so that every program is
   *  built and every target there. @param {any} ctx @param {any} env @param {number} ox @param {number} oy */
  function warmMarks(ctx, env, ox, oy) {
    marksUsed = callNo;
    if (marks && (quality === 'low' ? marks.pool : marks.traced)) return;
    WARM.data[0] = ox + W / 2; WARM.data[1] = oy + H / 2; WARM.data[2] = 1;
    addMarks(ctx, WARM, env, ox, oy);
  }
  /**
   * The marks as instances: place in cells from world px (wx, wy), spline unit, light; and the box that holds them, in
   * cells. They fade in over the outer 16 px of the margin round the buffer. @returns {number} instances
   */
  function placeMarks(/** @type {Float32Array} */ A, /** @type {Float32Array} */ box, /** @type {any} */ e, /** @type {any} */ env, /** @type {number} */ ox, /** @type {number} */ oy, /** @type {number} */ wx, /** @type {number} */ wy, /** @type {number} */ k) {
    const D = e.data, G = (env.lightGain != null ? +env.lightGain || 0 : 0.35) * EMIT_GAIN * k;
    const x0 = ox - EMIT_MARGIN, y0 = oy - EMIT_MARGIN, x1 = ox + W + EMIT_MARGIN, y1 = oy + H + EMIT_MARGIN;
    let n = 0;
    box[0] = box[1] = 1e6; box[2] = box[3] = -1e6;
    for (let i = 0, s = 0; i < e.n; i++, s += MARK_F) {
      const x = D[s], y = D[s + 1], edge = Math.min(x - x0, x1 - x, y - y0, y1 - y) / 16;
      if (!(edge > 0)) continue;
      const o = n++ * MARK_F, f = Math.min(1, edge) * e.scale[i] * G;
      A[o] = (x - wx) * 0.5; A[o + 1] = (y - wy) * 0.5; A[o + 2] = Math.max(EMIT_SPLINE, D[s + 2] * 0.25);
      A[o + 3] = D[s + 3] * f; A[o + 4] = D[s + 4] * f; A[o + 5] = D[s + 5] * f;
      const r = 2 * A[o + 2];
      box[0] = Math.min(box[0], A[o] - r); box[1] = Math.min(box[1], A[o + 1] - r);
      box[2] = Math.max(box[2], A[o] + r); box[3] = Math.max(box[3], A[o + 1] + r);
    }
    return n;
  }

  /** The scene's sky map when this frame may use it (float targets, a texture, a size), else null. @param {any} ctx */
  function skyMapOf(ctx) {
    const m = ctx.skyMap;
    return isFloat && m && m.tex && m.w > 0 && m.h > 0 ? m : null;
  }
  const SKC = new Float32Array(4);
  /** Sky-map uniforms of a final-stage program (FINAL / HALF_UP). @param {any} p @param {any} map null = off */
  function setSky(p, map, ctx, env, ox, oy) {
    if (p.loc.u_skyCol == null) return;
    const s = env.sky, sk = typeof ctx.skyScale === 'number' ? ctx.skyScale : 1;
    SKC[0] = map && s ? (+s[0] || 0) * sk : 0; SKC[1] = map && s ? (+s[1] || 0) * sk : 0; SKC[2] = map && s ? (+s[2] || 0) * sk : 0;
    SKC[3] = map ? 1 : 0;
    gl.uniform4fv(p.loc.u_skyCol, SKC);
    bind(UNITS.u_skyMap, map ? map.tex : grey);
    // buffer px b is world px (ox + b): map texel = world − the map's origin
    gl.uniform2i(p.loc.u_skyOff, map ? ox - (map.x | 0) : 0, map ? oy - (map.y | 0) : 0);
  }

  function ensureLow() {
    if (low) return low;
    low = {
      jfa: [createTarget(gl, { width: LW, height: LH, attachments: [SEED] }), createTarget(gl, { width: LW, height: LH, attachments: [SEED] })],
      field: createTarget(gl, { width: LW, height: LH, attachments: [{ filter: gl.LINEAR }] }),
      light: createTarget(gl, { width: LW + PAD / 2, height: LH + PAD / 2, attachments: isFloat ? [HDR, HDR] : [HDR] }),
      emit: createTarget(gl, { width: LW + PAD / 2, height: LH + PAD / 2, attachments: [HDR] }),   // emission, mips = glow pool
    };
    for (const tex of [...low.light.tex, low.emit.tex[0]]) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.round(Math.log2(PAD / 2)));
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    program('lowSeed', G.LOW_SEED_FS, '', 'buf');
    program('lowEmit', G.LOW_EMIT_FS, '', 'buf');
    program('lowLight', G.LOW_LIGHT_FS, DIRDEF, 'buf');
    program('lowFinal', G.LOW_FINAL_FS, DIRDEF, 'buf');
    if (!stats.live.includes('low')) stats.live.push('low');
    return low;
  }
  function freeLow() {
    if (!low) return;
    low.jfa[0].dispose(); low.jfa[1].dispose(); low.field.dispose(); low.light.dispose(); low.emit.dispose();
    low = null;
  }

  // ---- per-frame state -----------------------------------------------------------------------
  /** @type {'high'|'med'|'low'} */
  let quality = opts.quality === 'med' || opts.quality === 'low' ? opts.quality : 'high';
  let frameNo = 0;                                // frames rendered by this pass
  // CADENCE schedule (see the header): seqT counts the rendered frames whose TIME advanced since the last
  // discontinuity, seqSub the re-renders at one time; lastTime = ctx.time of the last rendered frame
  let seqT = 0, seqSub = 0, jumped = false;
  // lastTime and staticSig are floats written every frame: in a typed array (a float assigned to a variable that a
  // closure captures is a heap number per assignment — 24 B per frame here)
  const GS = new Float64Array(3), LAST_TIME = 0, STATIC_SIG = 1, ENV_SIG = 2;
  GS[LAST_TIME] = NaN; GS[STATIC_SIG] = NaN;
  let moveHold = 0;                               // frames the motion schedule still applies (camera travel)
  let forceMove = false;                          // debug.useLegacy(true): the motion schedule whatever the camera does
  let callNo = 0;                                 // render() calls, skipped ones included (idle timers)
  let hasPrev = false, prevOx = 0, prevOy = 0;    // outT holds a frame rendered at this origin
  let fieldTier = '', fieldOx = 0, fieldOy = 0;   // tier + camera the field was built for
  let fieldEpoch = 0;                             // bumped whenever the field is rebuilt
  let staticCount = 0, staticQ = '';              // frames rendered since ctx.sceneStatic turned true
  let quietCount = 0;                             // … and since ctx.lightStill did
  let lowUsed = 0, sharedUsed = 0;
  let outBlack = false;                           // outT was cleared by the "nothing emits" path
  /** scratch for float uniforms (never a JS number into uniform1f / 2f: it is boxed), and slots of a cascade's U */
  const F2 = new Float32Array(2), FE = new Float32Array(4), FP = new Float32Array(8), FF = new Float32Array(2);
  const U_RELOC = 12, U_S = 13;
  const lpos = new Float32Array(G.LOW_MAX_LIGHTS * 4);
  const lcol = new Float32Array(G.LOW_MAX_LIGHTS * 3);
  const lext = new Float32Array(G.LOW_MAX_LIGHTS * 4);
  const sky = new Float32Array(3);
  const due = new Uint8Array(16);
  const stats = {
    fieldSkipped: false, lights: 0, /** the last frame followed a leap in time (everything retraced) */ jumped: false,
    /** 'none' | 'static', 'quiet' (nothing moved, nothing that touches the light did: the finished output returned) | 'empty' (no emitter: cleared) */ skipped: 'none',
    /** bit c = cascade c was traced in the last rendered frame */ traced: 0,
    /** tiers / target groups currently holding GPU memory */ live: /** @type {string[]} */ ([]),
    /** the last frame used the motion schedule (camera travel) */ moving: false,
    /** the last frame took its sky light from the scene's sky map (ctx.skyMap) */ skyMap: false,
    /** marks drawn the last time their light was made (LIGHT OF EFFECTS) */ marks: 0,
  };
  const skip = { prep: false, field: false, link: false, casc: false, final: false, mask: 0 };   // benchmarks only

  /** Everything in env.gi that changes the output, folded into one number (static detection) — left in GS[ENV_SIG]
   *  (a float RETURNED by a function that is not inlined is a heap number). */
  function envSig(/** @type {any} */ env) {
    const s = env.sky;
    GS[ENV_SIG] = (env.bounce != null ? +env.bounce : 1) * 1.37 + (env.sceneScale != null ? +env.sceneScale : 1) * 2.11
      + (env.emitMin != null ? +env.emitMin : 0.02) * 31.7 + (env.opaqueAt != null ? +env.opaqueAt : 0.5) * 5.3
      + (env.skyBelow != null ? +env.skyBelow : 1) * 7.9 + (env.absorption != null ? +env.absorption : 0.008) * 113.1
      + (env.solidDepth != null ? +env.solidDepth : 4) * 0.61 + (env.emitterOpacity != null ? +env.emitterOpacity : 0.1) * 17.3
      + (env.bgOpacity != null ? +env.bgOpacity : 0) * 23.9 + (env.lightGain != null ? +env.lightGain : 0.35) * 3.3
      + (env.edgeFade != null ? +env.edgeFade * 0.0731 : 0) + (env.lowPool != null ? +env.lowPool * 0.0519 : 0) + (env.lowShadows === false ? 0.77 : 0) + (env.cadence != null ? +env.cadence : 2) * 0.013 + (env.cadenceFrom != null ? +env.cadenceFrom : 0) * 0.0171
      + (s ? (+s[0] || 0) * 41.3 + (+s[1] || 0) * 57.1 + (+s[2] || 0) * 71.9 : 0);
  }

  function refreshLive() {
    stats.live.length = 0;
    for (const name in tiers) stats.live.push(name);
    if (half) stats.live.push('half');
    if (low) stats.live.push('low');
    if (shared) stats.live.push('shared');
    if (marks) stats.live.push('marks');
  }

  /** Release the targets of everything that has not rendered for FREE_AFTER frames. */
  function freeIdle() {
    for (const name in tiers) if ((name !== quality || isHalf(quality)) && callNo - tiers[name].lastUsed > FREE_AFTER) freeTier(name);
    if (low && quality !== 'low' && callNo - lowUsed > FREE_AFTER) freeLow();
    if (half && !isHalf(quality) && callNo - halfUsed > FREE_AFTER) freeHalf();
    if (shared && (quality === 'low' || isHalf(quality)) && callNo - sharedUsed > FREE_AFTER) freeShared();
    if (marks && callNo - marksUsed > FREE_AFTER) freeMarks();
    refreshLive();
  }

  /** @param {number} g guard band in px */
  function setGuard(g) {
    if (g === GB) return;
    GB = g; SW = W + 2 * g; SH = H + 2 * g; sizeEpoch++;
    freeShared();
    resetHistory();
  }

  function resetHistory() {
    hasPrev = false; staticCount = 0; quietCount = 0; GS[STATIC_SIG] = NaN; fieldTier = '';
    seqT = 0; seqSub = 0; GS[LAST_TIME] = NaN; moveHold = 0; marksOk = false;
    for (const name in tiers) for (const k of tiers[name].casc) k.valid = false;
    if (half) half.pass.resetHistory();
  }

  /** @param {import('../gl.js').Target[]} pp @param {number} w @param {number} h @param {number[]} steps @returns {WebGLTexture} */
  function flood(pp, w, h, steps) {
    pJfa.use();
    gl.uniform2i(pJfa.loc.u_fsize, w, h);
    let src = 0;
    for (let i = 0; i < steps.length; i++) {
      pp[1 - src].bind();
      if (MARKS && i === 0) gl.clearBufferuiv(gl.COLOR, 0, NO_SEED);
      bind(UNITS.u_seeds, pp[src].tex[0]);
      gl.uniform1i(pJfa.loc.u_step, steps[i]);
      fill(1);
      src = 1 - src;
    }
    return pp[src].tex[0];
  }

  /** @param {any} p @param {any} k  common per-cascade probe uniforms (lattice in scene space) */
  function setProbe(p, k, ox, oy) {
    gl.uniform2i(p.loc.u_N, k.nx, k.ny);
    gl.uniform1fv(p.loc.u_s, k.U, U_S, 1);
    F2[0] = k.shift - mod(ox, k.s) + GB; F2[1] = k.shift - mod(oy, k.s) + GB;
    gl.uniform2fv(p.loc.u_poff, F2);
    gl.uniform1fv(p.loc.u_maxReloc, k.U, U_RELOC, 1);
  }
  /** lattice offset + spacing + relocation reach of the UPPER cascade u (link and cascade shaders) */
  function setUpper(/** @type {any} */ p, /** @type {any} */ u, /** @type {number} */ ox, /** @type {number} */ oy) {
    gl.uniform1fv(p.loc.u_sU, u.U, U_S, 1);
    F2[0] = u.shift - mod(ox, u.s) + GB; F2[1] = u.shift - mod(oy, u.s) + GB;
    gl.uniform2fv(p.loc.u_poffU, F2);
    gl.uniform1fv(p.loc.u_maxRelocU, u.U, U_RELOC, 1);
  }

  /**
   * @param {any} ctx @param {WebGLTexture} scene @param {any} env @param {any} tier @param {any} tm
   * @param {number} ox @param {number} oy @param {boolean} full  trace every cascade this frame
   * @param {boolean} again  a second run on the same scene in this call: the field and the links are kept
   * @param {boolean} bake  bakeSky(): sky = 1, no bounce, every cascade, output into bakeT (see SKY MAP in the header)
   */
  function renderCascades(ctx, scene, env, tier, tm, ox, oy, full, again, bake) {
    const casc = tier.casc, n = casc.length;
    const S = ensureShared();
    // (made here, before anything is bound: creating a texture binds it to the active unit)
    if (tier.pWide && !S.vol2) S.vol2 = createTarget(gl, { width: SW, height: SH, attachments: [HDR] });
    const bounce = hasPrev && !bake ? Math.max(0, env.bounce != null ? +env.bounce : 1) : 0;
    // the scene's sky map carries the sky light: the cascades then trace with a black sky (also the half-resolution
    // instance of 'med', whose parent adds the map: ctx.skyOff)
    const map = bake ? null : skyMapOf(ctx);
    const skyOff = !bake && (!!map || ctx.skyOff === true);
    stats.skyMap = !!map;
    tier.lastUsed = callNo; sharedUsed = callNo;

    // 1 prep ------------------------------------------------------------------------------
    if (tm) tm.begin('gi.prep');
    if (!skip.prep && !MARKS) {                       // (traceMarks has drawn the marks' own)
      S.prep.bind();
      use(pPrep);
      bind(UNITS.u_scene, scene);
      const wideAlb = GB > 0 && ctx.gAlbedoWide ? ctx.gAlbedoWide : null;
      bind(UNITS.u_albedo, wideAlb || ctx.gAlbedo || grey);
      bind(UNITS.u_prev, outT.tex[0]);
      gl.uniform2i(pPrep.loc.u_prevShift, ox - prevOx - GB, oy - prevOy - GB);
      gl.uniform2i(pPrep.loc.u_prevSize, W, H);
      gl.uniform2i(pPrep.loc.u_albOff, wideAlb ? 0 : -GB, wideAlb ? 0 : -GB);
      // (floats travel in a typed array: a non-integer number handed to gl.uniform1f is a heap number per call)
      // emitters fade in over the outer part of the guard band (never inside the buffer itself)
      const ef = tier.def.legacy ? 0 : Math.min(GB, env.edgeFade != null ? Math.max(0, +env.edgeFade) : EDGE_FADE);
      FP[0] = bounce; FP[1] = env.sceneScale != null ? +env.sceneScale : 1; FP[2] = env.emitMin != null ? +env.emitMin : 0.02;
      FP[3] = 1 / Math.max(1e-3, env.opaqueAt != null ? +env.opaqueAt : 0.5); FP[4] = ef > 0 ? 1 / ef : 0;
      gl.uniform1fv(pPrep.loc.u_bounce, FP, 0, 1);
      gl.uniform1fv(pPrep.loc.u_sceneScale, FP, 1, 1);
      gl.uniform1fv(pPrep.loc.u_emitMin, FP, 2, 1);
      gl.uniform1fv(pPrep.loc.u_opq, FP, 3, 1);
      gl.uniform1fv(pPrep.loc.u_edgeFade, FP, 4, 1);
      drawFullscreen(gl);
    }
    let volTex = S.prep.tex[1];
    bind(UNITS.u_surf, S.prep.tex[0]);
    bind(UNITS.u_vol, volTex);
    if (tier.pWide) {
      if (!skip.prep) {
        S.vol2.bind();
        use(tier.pWide);
        drawFullscreen(gl);
      }
      volTex = S.vol2.tex[0];
      bind(UNITS.u_vol, volTex);
    }
    if (tm) tm.end();

    // 2 field (skippable when the renderer promises nothing moved) ----------------------------
    const stat = !bake && (again || ctx.fieldStatic === true) && fieldTier === tier.name && fieldOx === ox && fieldOy === oy;
    stats.fieldSkipped = stat;
    if (!stat && !skip.field) {
      if (tm) tm.begin('gi.field');
      S.jfa[0].bind();
      if (MARKS) gl.clearBufferuiv(gl.COLOR, 0, NO_SEED);
      pSeed.use();
      fill(1);
      const seeds = flood(S.jfa, SW, SH, tier.jfa);
      S.field.bind();
      if (MARKS) gl.clearBufferfv(gl.COLOR, 0, FAR);
      pDist.use();
      bind(UNITS.u_seeds, seeds);
      FP[5] = tier.reach;
      gl.uniform1fv(pDist.loc.u_reach, FP, 5, 1);
      fill(1);
      if (tm) tm.end();
      fieldTier = tier.name; fieldOx = ox; fieldOy = oy; fieldEpoch++;
    }
    bind(UNITS.u_field, S.field.tex[0]);

    // which cascades are traced this frame (CADENCE): the lower ones always, cascades >= altFrom
    // on alternate frames, everything when a full update is due or a texture holds nothing yet
    const cadence = env.cadence != null ? env.cadence | 0 : 2;
    const altFrom = env.cadenceFrom != null ? Math.max(1, env.cadenceFrom | 0) : -1;
    const idx = tier.def.legacy ? frameNo : seqT + seqSub;
    // the schedule of a travelling camera while it moves tier.moveAt px per frame or more (render() keeps moveHold)
    const moving = !bake && (forceMove || moveHold > 0) && tier.moveAt > 0;
    stats.moving = moving;
    let traced = 0;
    for (let c = 0; c < n; c++) {
      const k = casc[c];
      // env.gi.cadenceFrom (tuning): period 2 from that cascade up, whatever the tier says
      const per = altFrom >= 0 ? (c >= altFrom ? 2 : 1) : moving && k.perM > 0 ? k.perM : k.per;
      const ph = moving && k.perM > 0 ? k.phM : k.ph;
      due[c] = bake || full || cadence < 2 || !k.valid || per < 2 || (idx + ph) % per === 0 ? 1 : 0;
      if (due[c] && !(skip.casc || (skip.mask & (1 << c)))) traced |= 1 << c;
    }
    if (!bake) stats.traced = traced;

    // 3 links of the cascades that are traced, when the field they were built from is gone ------
    if (!skip.link) {
      if (tm) tm.begin('gi.link');
      const p = tier.pLink;
      let used = false;
      for (let c = 0; c < n - 1; c++) {
        const k = casc[c], u = casc[c + 1];
        if (!due[c] || k.linkEpoch === fieldEpoch) continue;
        if (!used) { use(p); used = true; }
        k.link.bind();
        gl.uniform1f(p.loc.u_visTest, tier.visTest || !k.bfix ? 1 : 0);   // (an integer: not boxed)
        setProbe(p, k, ox, oy);
        gl.uniform2i(p.loc.u_NUi, u.nx, u.ny);
        setUpper(p, u, ox, oy);
        fill(k.s);
        k.linkEpoch = fieldEpoch;
      }
      if (tm) tm.end();
    }

    // 4 cascades, top-down -----------------------------------------------------------------
    if (tm) tm.begin('gi.casc');
    const s = env.sky, sk = typeof ctx.skyScale === 'number' ? ctx.skyScale : 1;   // skyScale: env.dark (renderer)
    sky[0] = s ? (+s[0] || 0) * sk : 0; sky[1] = s ? (+s[1] || 0) * sk : 0; sky[2] = s ? (+s[2] || 0) * sk : 0;
    if (bake) { sky[0] = 1; sky[1] = 1; sky[2] = 1; }           // the map stores the light of a sky of radiance 1
    else if (skyOff) { sky[0] = 0; sky[1] = 0; sky[2] = 0; }     // the map carries the sky
    const skyBelow = env.skyBelow != null ? +env.skyBelow : 1;
    const sigma = (env.absorption != null ? Math.max(0, +env.absorption || 0) : 0.008) * CELL_PX;
    const absPlay = env.emitterOpacity != null ? Math.min(1, Math.max(0, +env.emitterOpacity || 0)) : 0.1;
    const absBg = env.bgOpacity != null ? Math.min(1, Math.max(0, +env.bgOpacity || 0)) : 0;
    FE[0] = skyBelow; FE[1] = sigma; FE[2] = absPlay; FE[3] = absBg;
    if (MARKS) { FF[0] = tier.def.end * tier.def.fade; FF[1] = 1 / (tier.def.end * (1 - tier.def.fade)); }
    for (let c = n - 1; c >= 0; c--) {
      if (!(traced & (1 << c))) continue;
      const k = casc[c], p = k.prog;
      k.target.bind();
      use(p);
      setProbe(p, k, ox, oy);
      if (c === 0) {
        // world-aligned placement inside the padded texture; the rest must read as "no probe"
        const fx = mod(Math.floor(ox / k.s), k.pad), fy = mod(Math.floor(oy / k.s), k.pad);
        gl.clearBufferfv(gl.COLOR, 0, ZERO4);
        if (isFloat) gl.clearBufferfv(gl.COLOR, 1, ZERO4);
        gl.viewport(fx, fy, k.nx, k.ny);
        gl.uniform2i(p.loc.u_fcOff, fx, fy);
      } else {
        if (MARKS) { gl.clearBufferfv(gl.COLOR, 0, ZERO4); if (c === 1) gl.clearBufferfv(gl.COLOR, 1, ZERO4); }
        gl.uniform2i(p.loc.u_fcOff, 0, 0);
      }
      gl.uniform1i(p.loc.u_T, k.T);
      gl.uniform1fv(p.loc.u_t0, k.U, 0, 1);
      gl.uniform1fv(p.loc.u_t1, k.U, 1, 1);
      gl.uniform2fv(p.loc.u_winA, k.U, 2, 2);
      gl.uniform2fv(p.loc.u_winB, k.U, 4, 2);
      gl.uniform1fv(p.loc.u_angStep, k.U, 6, 1);
      gl.uniform1fv(p.loc.u_minStep, k.U, 7, 1);
      gl.uniform1fv(p.loc.u_hit, k.U, 8, 1);
      gl.uniform1i(p.loc.u_maxSteps, k.maxSteps);
      gl.uniform3fv(p.loc.u_sky, sky);
      gl.uniform1fv(p.loc.u_skyBelow, FE, 0, 1);
      gl.uniform1fv(p.loc.u_sigma, FE, 1, 1);
      if (MARKS) gl.uniform2fv(p.loc.u_emitFade, FF); else gl.uniform2fv(p.loc.u_absorb, FE, 2, 2);
      if (!k.top) {
        const u = casc[c + 1];
        bind(UNITS.u_upper, u.target.tex[0]);
        if (c === 0 && isFloat) bind(UNITS.u_upperDir, u.target.tex[1]);
        bind(UNITS.u_link, k.link.tex[0]);
        gl.uniform2f(p.loc.u_NU, u.nx, u.ny);
        gl.uniform1i(p.loc.u_TU, u.T);
        gl.uniform2fv(p.loc.u_invTexU, k.U, 10, 2);
        setUpper(p, u, ox, oy);
        gl.uniform1fv(p.loc.u_tB, k.U, 9, 1);
        // the upper texture may be older than this frame: probe i of the current lattice is
        // probe i + (base now - base then) of the texture (same world probe)
        gl.uniform2f(p.loc.u_upShift, u.valid ? Math.floor(ox / u.s) - u.lx : 0, u.valid ? Math.floor(oy / u.s) - u.ly : 0);
      }
      if (MARKS) fillTiles(p, k); else drawFullscreen(gl);
      k.lx = Math.floor(ox / k.s); k.ly = Math.floor(oy / k.s); k.valid = true;
    }
    if (tm) tm.end();

    // 5 final --------------------------------------------------------------------------------
    if (tm) tm.begin('gi.final');
    const k0 = casc[0], pf = tier.pFinal;
    (bake ? /** @type {any} */ (bakeT) : outT).bind();
    if (MARKS) { gl.clearBufferfv(gl.COLOR, 0, ZERO4); gl.clearBufferfv(gl.COLOR, 1, ZERO4); }
    use(pf);
    bind(UNITS.u_c0, k0.target.tex[0]);
    if (!skip.final) gl.generateMipmap(gl.TEXTURE_2D);
    if (isFloat) {
      bind(UNITS.u_c0dir, k0.target.tex[1]);
      if (!skip.final) gl.generateMipmap(gl.TEXTURE_2D);
    }
    setProbe(pf, k0, ox, oy);
    gl.uniform2i(pf.loc.u_c0Off, mod(Math.floor(ox / k0.s), k0.pad), mod(Math.floor(oy / k0.s), k0.pad));
    F2[0] = 1 / (k0.nx + k0.pad); F2[1] = 1 / (k0.ny + k0.pad);
    gl.uniform2fv(pf.loc.u_c0Inv, F2);
    gl.uniform2f(pf.loc.u_guard, GB, GB);
    FP[6] = Math.max(0.05, (env.solidDepth != null ? +env.solidDepth : 4) / CELL_PX);
    gl.uniform1fv(pf.loc.u_solidDepth, FP, 6, 1);
    setSky(pf, map, ctx, env, ox, oy);
    if (!skip.final) fill(1);
    if (tm) tm.end();
    if (bake) {
      // the cascade textures and the field now hold the bake's camera: the next frame retraces them
      for (let c = 0; c < n; c++) casc[c].valid = false;
      fieldTier = '';
    }
  }

  /** @param {any} ctx @param {WebGLTexture} scene @param {any} env @param {any} tm */
  function renderLow(ctx, scene, env, tm, ox, oy) {
    const L = ensureLow();
    lowUsed = callNo;
    const px = mod(ox, 2), py = mod(oy, 2);
    if (tm) tm.begin('gi.field');
    const ps = programs.lowSeed;
    L.jfa[0].bind();
    use(ps);
    bind(UNITS.u_scene, scene);
    gl.uniform2i(ps.loc.u_par, px, py);
    gl.uniform2i(ps.loc.u_guard, GB, GB);
    drawFullscreen(gl);
    const seeds = flood(L.jfa, LW, LH, JFA_STEPS_LOW);
    L.field.bind();
    pDist.use();
    bind(UNITS.u_seeds, seeds);
    gl.uniform1f(pDist.loc.u_reach, 15);
    drawFullscreen(gl);
    if (tm) tm.end();

    if (tm) tm.begin('gi.final');
    const lights = ctx.lights;
    const count = lights ? Math.min(typeof ctx.lightCount === 'number' ? ctx.lightCount : lights.length, lights.length) : 0;
    const gain = env.lightGain != null ? +env.lightGain : 0.35;
    let m = 0;
    for (let i = 0; i < count && m < G.LOW_MAX_LIGHTS; i++) {
      const l = lights[i];
      if (!l || !(l.intensity > 0) || !(l.radius > 0)) continue;
      const gs = /** @type {any} */ (l).gi ?? 1;               // the light's own GI share (addLight `gi`; 0 = none)
      if (!(gs > 0) || ownBounce(ctx, l)) continue;
      const col = l.color, sh = /** @type {any} */ (l).shape, spot = l.kind === 4, tube = l.kind === 5;
      lpos[m * 4] = l.x; lpos[m * 4 + 1] = l.y; lpos[m * 4 + 2] = l.radius; lpos[m * 4 + 3] = l.intensity * gain * gs;
      lext[m * 4] = 0; lext[m * 4 + 1] = 0; lext[m * 4 + 2] = 0; lext[m * 4 + 3] = 0;
      if (spot) {                                              // the soft disc down the beam, as extract.js puts it
        if (sh.far > 0) { lpos[m * 4] += sh.dx * sh.far; lpos[m * 4 + 1] += sh.dy * sh.far; }
        else { lpos[m * 4] += sh.dx * SPOT_AHEAD * l.radius; lpos[m * 4 + 1] += sh.dy * SPOT_AHEAD * l.radius; }
        lpos[m * 4 + 3] *= sh.share * sh.lit; lext[m * 4 + 2] = softRadius(l.radius);
      } else if (tube) { lext[m * 4] = sh.hx; lext[m * 4 + 1] = sh.hy; lext[m * 4 + 3] = 1; }
      else if (l.kind === 6) { const a = softRadius(l.radius); lpos[m * 4] += sh.hx - sh.dx * a; lpos[m * 4 + 1] += sh.hy - sh.dy * a; lpos[m * 4 + 3] *= sh.lit * sh.share; lext[m * 4 + 2] = a; }
      lcol[m * 3] = col ? col[0] : 1; lcol[m * 3 + 1] = col ? col[1] : 1; lcol[m * 3 + 2] = col ? col[2] : 1;
      m++;
    }
    stats.lights = m;
    const p = programs.lowLight;
    const fx = mod(Math.floor(ox / 2), PAD / 2), fy = mod(Math.floor(oy / 2), PAD / 2);
    // emissive glow pool: half-res emission + its world-aligned mip chain
    const pool = env.lowPool != null ? Math.max(0, +env.lowPool || 0) : LOW_POOL;
    if (pool > 0) {
      const pe = programs.lowEmit;
      L.emit.bind();
      gl.clearBufferfv(gl.COLOR, 0, ZERO4);
      gl.viewport(fx, fy, LW, LH);
      use(pe);
      bind(UNITS.u_scene, scene);
      gl.uniform2i(pe.loc.u_par, px, py);
      gl.uniform2i(pe.loc.u_guard, GB, GB);
      gl.uniform2f(pe.loc.u_fcOff, fx, fy);
      gl.uniform1f(pe.loc.u_sceneScale, env.sceneScale != null ? +env.sceneScale : 1);
      gl.uniform1f(pe.loc.u_emitMin, env.emitMin != null ? +env.emitMin : 0.02);
      drawFullscreen(gl);
      bind(UNITS.u_emit, L.emit.tex[0]);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else bind(UNITS.u_emit, L.emit.tex[0]);
    L.light.bind();
    gl.clearBufferfv(gl.COLOR, 0, ZERO4);
    if (isFloat) gl.clearBufferfv(gl.COLOR, 1, ZERO4);
    gl.viewport(fx, fy, LW, LH);
    use(p);
    gl.uniform2f(p.loc.u_fcOff, fx, fy);
    bind(UNITS.u_fieldL, L.field.tex[0]);
    gl.uniform2f(p.loc.u_par, px, py);
    gl.uniform2f(p.loc.u_invLow, 1 / LW, 1 / LH);
    gl.uniform1i(p.loc.u_n, m);
    gl.uniform4fv(p.loc.u_lpos, lpos);
    gl.uniform3fv(p.loc.u_lcol, lcol);
    gl.uniform4fv(p.loc.u_lext, lext);
    const s = env.sky, sk = typeof ctx.skyScale === 'number' ? ctx.skyScale : 1;
    sky[0] = s ? (+s[0] || 0) * sk : 0; sky[1] = s ? (+s[1] || 0) * sk : 0; sky[2] = s ? (+s[2] || 0) * sk : 0;
    gl.uniform3fv(p.loc.u_sky, sky);
    gl.uniform1f(p.loc.u_sigma, env.absorption != null ? Math.max(0, +env.absorption || 0) : 0.008);
    gl.uniform1f(p.loc.u_shadows, env.lowShadows === false ? 0 : 1);
    gl.uniform2f(p.loc.u_emitInv, 1 / (LW + PAD / 2), 1 / (LH + PAD / 2));
    gl.uniform1f(p.loc.u_pool, pool);
    drawFullscreen(gl);

    const pf = programs.lowFinal;
    outT.bind();
    use(pf);
    bind(UNITS.u_scene, scene);
    bind(UNITS.u_c0, L.light.tex[0]);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (isFloat) { bind(UNITS.u_c0dir, L.light.tex[1]); gl.generateMipmap(gl.TEXTURE_2D); }
    gl.uniform2f(pf.loc.u_par, px, py);
    gl.uniform2f(pf.loc.u_c0Off, fx, fy);
    gl.uniform2f(pf.loc.u_c0Inv, 1 / (LW + PAD / 2), 1 / (LH + PAD / 2));
    gl.uniform2i(pf.loc.u_guard, GB, GB);
    gl.uniform1f(pf.loc.u_solidDepth, Math.max(0.05, env.solidDepth != null ? +env.solidDepth : 4));
    drawFullscreen(gl);
    if (tm) tm.end();
    fieldTier = '';
    stats.traced = 0; stats.fieldSkipped = false;
  }

  /** @type {GIPass} */
  const pass = {
    directionTex: isFloat ? outT.tex[1] : null,
    encoding: isFloat ? { type: 'linear', range: 1 } : { type: 'sqrt', range: G.OUT_RANGE8 },
    profile: false,
    render(ctx) {
      const tex = pass.renderScene(ctx), e = ctx && ctx.scene && isFloat ? ctx.emit : null;
      if (e && e.asked) {
        const env = (ctx.env && ctx.env.gi) || EMPTY, cam = ctx.camera;
        const ox = (cam ? Math.floor(+cam.x || 0) : 0) - 1, oy = (cam ? Math.floor(+cam.y || 0) : 0) - 1;
        if (e.n > 0 && addMarks(ctx, e, env, ox, oy)) {
          const K = /** @type {NonNullable<typeof marks>} */ (marks);
          pass.directionTex = K.sum.tex[1];
          return K.sum.tex[0];
        }
        if (e.n === 0) { warmMarks(ctx, env, ox, oy); marksOk = false; stats.marks = 0; }
      } else { marksOk = false; stats.marks = 0; }
      if (isFloat) pass.directionTex = outT.tex[1];
      return tex;
    },
    traceMarks,
    /** The light of the scene alone (no marks), into outT. */
    renderScene(/** @type {any} */ ctx) {
      if (!ctx || !ctx.scene) return outT.tex[0];
      const q = ctx.quality;
      if (q !== quality && (q === 'high' || q === 'med' || q === 'low')) quality = q;
      const env = (ctx.env && ctx.env.gi) || EMPTY;
      const cam = ctx.camera;
      const ox = (cam ? Math.floor(+cam.x || 0) : 0) - 1, oy = (cam ? Math.floor(+cam.y || 0) : 0) - 1;
      const tm = pass.profile && ctx.timer ? ctx.timer : null;
      const g = ctx.sceneWide && ctx.guard > 0 && pass.wantsGuard(quality) ? ctx.guard | 0 : 0;
      if (g !== GB) setGuard(g);
      // idle targets are released on a call count, so a paused (skipped) scene releases them too;
      // whatever the current quality uses is marked here, also on the frames that skip the work
      callNo++;
      if (quality === 'low') lowUsed = callNo;
      else if (isHalf(quality)) halfUsed = callNo;
      else { sharedUsed = callNo; if (tiers[quality]) tiers[quality].lastUsed = callNo; }
      if ((callNo & 63) === 0) freeIdle();
      const scene = g > 0 ? ctx.sceneWide : ctx.scene;
      const skyK = typeof ctx.skyScale === 'number' ? ctx.skyScale : 1;
      const sm = quality === 'low' ? null : skyMapOf(ctx);
      envSig(env);
      const sig = GS[ENV_SIG] + skyK * 0.917 + (sm ? 0.0613 + ((sm.rev | 0) % 4096) * 0.00037 : 0) + (ctx.skyOff === true ? 0.0291 : 0);

      // nothing in the buffer can emit and the sky is black: the answer is black
      const es = env.sky;
      if (ctx.sceneEmpty === true && !(skyK > 0 && es && (es[0] > 0 || es[1] > 0 || es[2] > 0))) {
        if (!outBlack) {
          outT.bind();
          gl.colorMask(true, true, true, true);
          gl.clearBufferfv(gl.COLOR, 0, ZERO4);
          if (isFloat) gl.clearBufferfv(gl.COLOR, 1, ZERO4);
          outBlack = true; outRev++;
        }
        for (const name in tiers) for (const k of tiers[name].casc) k.valid = false;
        hasPrev = true; prevOx = ox; prevOy = oy; staticCount = 0; quietCount = 0; fieldTier = '';
        stats.skipped = 'empty'; stats.traced = 0; stats.fieldSkipped = true;
        return outT.tex[0];
      }
      outBlack = false;

      // CADENCE schedule: where this frame sits in time relative to the last one (see the header)
      const tNow = typeof ctx.time === 'number' ? ctx.time : NaN;
      const dtm = tNow - GS[LAST_TIME];               // NaN: no clock, or the first frame after a reset
      jumped = hasPrev && (dtm < 0 || dtm > TIME_JUMP);
      GS[LAST_TIME] = tNow;
      if (jumped) { hasPrev = false; seqT = 0; seqSub = 0; for (const name in tiers) for (const k of tiers[name].casc) k.valid = false; }

      // nothing changed since the last frame: converge, then hand out the finished texture
      const same = hasPrev && ox === prevOx && oy === prevOy && sig === GS[STATIC_SIG] && quality === staticQ, still = ctx.sceneStatic === true && same;
      if (still && ctx.giFull !== true) {
        if (staticCount >= STATIC_SETTLE) { stats.skipped = 'static'; return outT.tex[0]; }
        staticCount++;
      } else staticCount = 0;
      GS[STATIC_SIG] = sig; staticQ = quality;
      if (jumped) { /* schedule restarted above */ } else if (dtm === 0) seqSub++; else { seqT++; seqSub = 0; }
      // camera travel since the last rendered frame picks the schedule (renderCascades); the motion schedule
      // is held MOVE_HOLD frames so a camera that eases to a stop does not flip between the two
      const mvAt = quality === 'low' || isHalf(quality) ? 0 : ensureTier(quality).moveAt;
      if (mvAt > 0 && hasPrev && !jumped && Math.max(Math.abs(ox - prevOx), Math.abs(oy - prevOy)) >= mvAt) moveHold = MOVE_HOLD;
      else if (moveHold > 0) moveHold--;
      // … things move and none of them touches the light: once that has lasted long enough this frame's light is the last one's, byte for byte
      const quiet = same && ctx.lightStill === true && ctx.giFull !== true;
      if (!quiet) quietCount = 0; else if (quietCount < QUIET_SETTLE) quietCount++; else if (!isHalf(quality)) { stats.skipped = 'quiet'; return outT.tex[0]; }

      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DITHER);
      gl.colorMask(true, true, true, true);

      frameNo++;
      stats.skipped = 'none';
      if (quality === 'low') renderLow(ctx, scene, env, tm, ox, oy);
      else if (isHalf(quality)) stats.skipped = renderHalf(ctx, scene, env, ox, oy, false, quiet);      // (the instance keeps its own schedule and history, and rests by itself)
      else {
        const tier = ensureTier(quality);
        renderCascades(ctx, scene, env, tier, tm, ox, oy, still || ctx.giFull === true || jumped, false, false);
        // after a leap in time nothing of the old light is kept: the bounce is rebuilt here, so the frame depends
        // on its own content only (a stepped capture is the same whatever was rendered before it)
        if (jumped && !tier.def.legacy) {
          for (let i = 1; i < JUMP_ITERS; i++) { hasPrev = true; prevOx = ox; prevOy = oy; renderCascades(ctx, scene, env, tier, tm, ox, oy, true, true, false); }
        }
      }
      stats.jumped = jumped;
      if (stats.skipped === 'none') outRev++;

      hasPrev = true; prevOx = ox; prevOy = oy;
      gl.activeTexture(gl.TEXTURE0);
      return outT.tex[0];
    },
    /**
     * The sky-only trace a sky map is built from (SKY MAP in the header). `ctx` as for render(): scene / sceneWide /
     * guard / gAlbedo / camera / quality of a frame the caller rendered WITHOUT emitters and lights. Returns the
     * buffer-sized result — tex: rgb = the fluence a sky of radiance 1 gives (solid fill included), dir: rg =
     * direction towards it — valid until the next call; null on the 'low' tier or without float targets.
     * bakeSky(null) releases the target. The live output, bounce history and schedule are left alone.
     * @param {any} ctx @returns {{ tex: WebGLTexture, dir: WebGLTexture } | null}
     */
    bakeSky(ctx) {
      if (!ctx) { if (bakeT) { bakeT.dispose(); bakeT = null; } if (half) /** @type {any} */ (half.pass).bakeSky(null); return null; }
      const q = ctx.quality === 'med' || ctx.quality === 'low' || ctx.quality === 'high' ? ctx.quality : quality;
      if (!isFloat || !ctx.scene || q === 'low') return null;
      const env = (ctx.env && ctx.env.gi) || EMPTY;
      const cam = ctx.camera;
      const ox = (cam ? Math.floor(+cam.x || 0) : 0) - 1, oy = (cam ? Math.floor(+cam.y || 0) : 0) - 1;
      const g = ctx.sceneWide && ctx.guard > 0 && pass.wantsGuard(q) ? ctx.guard | 0 : 0;
      if (g !== GB) setGuard(g);                     // (the caller bakes with the live frame's guard: no change)
      if (!bakeT) bakeT = createTarget(gl, { width: W, height: H, attachments: [HDR, DIR2] });
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE); gl.disable(gl.DITHER); gl.colorMask(true, true, true, true);
      if (isHalf(q)) renderHalf(ctx, g > 0 ? ctx.sceneWide : ctx.scene, env, ox, oy, true, false);
      else renderCascades(ctx, g > 0 ? ctx.sceneWide : ctx.scene, env, ensureTier(q), null, ox, oy, true, false, true);
      gl.activeTexture(gl.TEXTURE0);
      return { tex: bakeT.tex[0], dir: bakeT.tex[1] };
    },
    /** Does the low tier pool the scene's emission (then the renderer keeps the light discs out of ctx.scene)? */
    lowPool() { return LOW_POOL > 0; },
    /** Does this tier read the guard-band scene (ctx.sceneWide)? The renderer only builds it when it does. */
    wantsGuard(/** @type {string} */ q) {
      return (q === 'high' || q === 'med') && tierDef(q).guard !== false;
    },
    setQuality(q) {
      if (q !== 'high' && q !== 'med' && q !== 'low') return;
      quality = q;
      if (q === 'low') { ensureLow(); lowUsed = callNo; }
      else if (isHalf(q)) { ensureHalf(); halfUsed = callNo; }
      else { ensureTier(q).lastUsed = callNo; ensureShared(); sharedUsed = callNo; }
      refreshLive();
    },
    resetHistory,
    dispose() {
      for (const k in programs) gl.deleteProgram(programs[k].program);
      for (const name in tiers) freeTier(name);
      freeLow();
      freeHalf();
      freeShared();
      freeMarks();
      outT.dispose();
      if (bakeT) { bakeT.dispose(); bakeT = null; }
      gl.deleteTexture(grey);
    },
    debug: {
      width: W, height: H, isFloat, stats, skip,
      get quality() { return quality; },
      get guard() { return GB; },
      get frame() { return frameNo; },
      get tier() { return quality === 'low' ? null : isHalf(quality) ? /** @type {any} */ (ensureHalf().pass).debug.tier : ensureTier(quality); },
      /** the half-resolution instance of the 'med' tier (null while it does not exist) */
      get half() { return half ? half.pass : null; },
      get low() { return low; },
      /** what the light of effects runs on (null while no mark is in use): .traced = its instance of this pass */
      get marks() { return marks; },
      /** the output target (rgb fluence + direction) — also what benchmarks read back to sync */ out: outT,
      get targets() { const S = ensureShared(); return { prep: S.prep, vol2: S.vol2, jfa: S.jfa, field: S.field, out: outT }; },
      /** release idle targets now (the pass does it by itself every 64 frames) */ freeIdle,
      /** force the idle timers to expire (debug) */ expire() { for (const name in tiers) tiers[name].lastUsed = -1e9; lowUsed = -1e9; sharedUsed = -1e9; halfUsed = -1e9; freeIdle(); },
      jfaSteps: JFA_STEPS,
      /** A/B inside one page: true = the motion schedule for 'high' (cascades 3 and 4 on alternate frames)
       *  whatever the camera does. Other tier definitions: defineTier. */
      useLegacy(/** @type {boolean} */ on) { if (forceMove === !!on) return; forceMove = !!on; resetHistory(); },
      get legacy() { return forceMove; },
      /** the camera-travel schedule is active (frames left of MOVE_HOLD) */
      get moveHold() { return moveHold; },
      /** replace a tier's definition (null = back to the table); the tier is rebuilt on its next use */
      defineTier(/** @type {string} */ name, /** @type {any} */ def) {
        if (def) defOver[name] = { .../** @type {any} */ (GI_TIERS)[name], ...def }; else delete defOver[name];
        delete defCache[name]; freeTier(name); if (name === 'med') freeHalf(); resetHistory();
      },
      /**
       * Texture taps the cascade passes spent on the frame they were last traced (read back from the
       * tap counters the shaders keep: synchronous, tools only). @returns {number[]} per cascade
       */
      taps() {
        if (isHalf(quality)) return half ? /** @type {any} */ (half.pass).debug.taps() : [];
        const t = quality === 'low' ? null : tiers[quality];
        if (!t || !isFloat) return [];
        const fb = gl.createFramebuffer(), out = [];
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        for (const k of t.casc) {
          const w = k.target.width, h = k.target.height, d = new Float32Array(w * h * 4);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, k.target.tex[k.c === 0 ? 1 : 0], 0);
          gl.readBuffer(gl.COLOR_ATTACHMENT0);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, d);
          let sum = 0;
          for (let i = k.c === 0 ? 2 : 3; i < d.length; i += 4) sum += d[i];
          out.push(Math.round(sum));
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fb);
        return out;
      },
    },
  };
  return pass;
}
