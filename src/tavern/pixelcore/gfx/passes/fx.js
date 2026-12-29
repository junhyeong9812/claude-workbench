// @ts-check
// r.fx: blended primitives in WORLD px, drawn over the lit picture before the bloom and the palette snap: glows, sparks,
// smoke, beams, rain, tints. One draw call, in submission order, nothing allocated per frame. Colours c are 0xRRGGBB,
// a = alpha (1). Each call's own knobs and limits are in its JSDoc below.
//
//   point(x, y, size, c, a) · pixel(x, y, c, a) · rect(x, y, w, h, c, a) · circle(x, y, r, c, a) · ellipse(x, y, rx, ry, c, a)
//   line(x0, y0, x1, y1, width, c, a) · band(x0, y0, x1, y1, w0, w1, c, a) · ring(x, y, r, width, c, a, squash)
//   tri · quad · poly(pts, c, a) · star(x, y, r, c, a, core)              crisp shapes; star = a four-point glint
//   points(buf, n) · lines(buf, n, start = 0)     many marks from one typed array: FX_POINT_STRIDE (x, y, size, colour,
//                     alpha, kind 0 point / 1 circle) or FX_LINE_STRIDE (x0, y0, x1, y1, size, colour, alpha) floats each
//   glow(x, y, radius, c, a, falloff)             soft disc of light (style blend 'add')
//   veil · veilRect · plume · veilPath(pts, n)    soft VOLUMES in a few flat levels: mist, smoke, sheets (veilStyle)
//   part(x, y, rx, ry, k)                         a place this frame's veils give way: someone wades through the mist
//   streak(x, y, len, halfW, c, a, seed, phase)   a broken reflection hanging from a light               (streakStyle)
//   caustic(x, y, w, h, c, a, phase)              the net of light under a moving surface                (causticStyle)
// These read the frame as it was BEFORE this pass (one copy a frame, only when asked for): they move the scene, not other fx.
// (r.lens, renderer.js, bends the finished picture with the fx in it: shockwaves, portals, glass.)
//   shimmer(x, y, w, h, amp, phase)               rows shifted by whole px: hot air                      (shimmerStyle)
//   mirror(x, y, w, h, srcY, tint, a, phase)      what stands above a line, flipped and broken           (mirrorStyle)
//   refract(x, y, w, h, dx, dy)                   the rect shows the frame shifted by whole px, PLAY PLANE ONLY: stones under
//                                                 clear water. One call per run of columns with the same shift
//
// style({ ... }) is sticky and reset every frame; a field left out keeps its value. Hoist the object.
//   blend    'alpha' | 'add' (light on top) | 'mix' (an alpha that keeps its hue over a far hue, paint/air.js mixAir)
//   gain     1: colour multiplier; > 1 feeds the bloom
//   z        0: on top of everything; > 0: hidden behind px nearer than z (gfx/depth.js Z). A z behind the play plane also
//            puts the mark on the layer at that depth (its light, its scroll)
//   on       null, or [z0, z1]: only on px whose depth lies in the band (a shadow or a splash that must stay on the floor)
//   onMat    false; true: only on px whose material reflects (gfx/material.js), alpha × reflect
//   absorb   1: share of what is behind that the colour replaces (blend 'alpha'); < 1 = air that scatters light
//   air      false; true: weather and drifting volumes, dropped while fx.skipAir is true (scripts/rigid.mjs)
//   lit      false; true: × the scene's light at the px (ambient, key × shadow, GI, darkness map). With a z behind the play
//            plane: × the constant light of that depth (ambient.bg1 … bg3 or the near → far ramp, key, gi.far), so nothing
//            there changes when the camera moves
//   ramp     null, or a name given to r.registerRamps({ MIST: [dark … light] }): the finished px is always a step of that
//            ramp. The px's lightness picks the step, with the grade's own dither (dither, ditherFar) in px of the mark's
//            layer, so what shows through a mark shows as light and dark, never as a hue from outside the ramp. A later mark
//            with a ramp takes the px over; one without takes it back where it covers half or more, and light added on top
//            brightens it along the ramp. Under alpha 1/64 a mark leaves the px alone: give a wide glow no ramp
//   thin     0: share of the marks dropped, 0..1, instead of fading them by alpha. Points, lines, streaks, stars and shapes of
//            up to 24 px go one by one, by a hash of the mark's number; a larger shape loses px in an ordered pattern in px of
//            its layer. Marks are numbered in the order drawn, per style object, so draw them in a fixed order every frame
//            (alpha 0 skips one and keeps the numbers); mark: n sets the next number
//   parallax null: the scroll of the marks' own layer, for the patterns of ramp and thin, taken from z (the layer at that
//            depth; 1 in the play band and at z 0; veils, shimmer and caustic use their own parallax knob). A sheet that
//            moves at a rate of its own says so: a number or [x, y]
//
// Ramps: at most 32 of 16 steps; a step the palette (or env.paletteB) lacks throws. A frame with a ramp or a thinned area runs
// a second build of the shader and writes a tag beside the colour (RG8, view size); a frame without costs nothing for it.
// Whole-px marks: pass whole positions, or floor them yourself; triangles that share an edge never cover a px twice.

import { often, takes } from '../../core/options.js';
import { createProgram, createTarget, createTexture } from '../gl.js';
import { depthRange, zToByte } from '../depth.js';
import { createRampSet } from '../palette.js';
import { defined } from '../shaders/common.glsl.js';
import { LENS_MAX, LENS_STRIDE } from '../shaders/lut.glsl.js';
import { PART_MAX, TONE_SETS, TONES } from '../shaders/fx.glsl.js';
import {
  FX_VS, FX_FS, FX_GLOW, FX_RECT, FX_LINE, FX_DISC, FX_TRI, FX_RING, FX_VEIL, FX_VEIL_RECT, FX_STREAK, FX_PLUME, FX_SHIMMER,
  FX_CAUSTIC, FX_MIRROR, FX_REFRACT, FX_VEIL_PATH,
} from '../shaders/fx.glsl.js';

/** floats per record of FxBatch.points(buf, n): x, y, size, colour (0xRRGGBB), alpha, kind (0 point, 1 circle) */
export const FX_POINT_STRIDE = 6;
/** floats per record of FxBatch.lines(buf, n, start): x0, y0, x1, y1, size (width px), colour (0xRRGGBB), alpha */
export const FX_LINE_STRIDE = 7;
/** floats per point of FxBatch.veilPath(pts, n): x, y, reach (px), along (px), strength */
export const FX_PATH_STRIDE = 5;
/** r.lens(): the kinds, in the order shaders/lut.glsl.js numbers them */
export const LENS_KINDS = Object.freeze(['ring', 'disc', 'wave', 'swirl', 'heat']);
/** a swirl's turn (radians) for the largest shift `amp` px: the shift is radius × turn × fade, largest at 1 − e/2 or so */
const swirlTurn = (/** @type {number} */ amp, /** @type {number} */ r, /** @type {number} */ e) => amp / (r * (1 - 1.1 * e + 0.36 * e * e));
/**
 * The options of one r.lens(): z, parallax, cell, edge, squash, up, seed; NaN is one that was not given. A page hands over option objects of several shapes: a
 * read that finds a float in one of them and nothing in the next makes a heap number of the float, so each is asked for first ('z' in o) and read into a slot.
 */
const GIVEN = new Float64Array(7);
// record: g0 (4 f32) · g1 (4 f32) · colour (u32) · flags (u32) · g2 (4 f32) · g3 (4 f32) · g4 (4 f32) ·
//         g5 (4 f32: receiver band packed as zNear·256 + zFar bytes (0 = off), veil core, 1 − absorb, noise turn)
const WORDS = 26;
/** 32-bit words per queued record (for code that reads the record buffer) */
export const FX_RECORD_WORDS = WORDS;
const STRIDE = WORDS * 4;

const packColor = (c, a) => {
  const ab = a <= 0 ? 0 : a >= 1 ? 255 : (a * 255 + 0.5) | 0;
  return (((c >> 16) & 255) | (c & 0xff00) | ((c & 255) << 16) | (ab << 24)) >>> 0;
};

/** style({ thin }): a shape that covers up to this many px is one mark, dropped whole; a larger one loses px */
const MARK_PX = 24;
/** style({ thin }): 0..1 of mark number n; the mark goes when it is under the thin share. core/rng.js hash2(n, 0x71f1), copied
 *  bit for bit (gfx/ imports nothing outside itself but core/scale.js) @param {number} n */
const markHash = (n) => {
  let h = (Math.imul(n | 0, 0x27D4EB2D) ^ Math.imul(0x71f1, 0x165667B1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2C1B3C6D) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297A2D39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
/** covers(): a shape that is an area at any size */
const AREA = 1 << 24;
/** about how many px a shape covers (0 = one mark at any length) @param {number} type */
const covers = (type, /** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c, /** @type {number} */ d) => {
  if (type === FX_RECT) return (c - a) * (d - b);
  if (type === FX_LINE || type === FX_STREAK) return 0;
  return type === FX_GLOW || type === FX_DISC || type === FX_RING ? Math.PI * c * c : AREA;
};
/** values for the tag attachment's clear */
const NO_TAG = new Float32Array(4);

/**
 * What the renderer tells the batch about the view, for the layer a held mark belongs to.
 * @typedef {{ camF: ArrayLike<number>, classes: () => any, behind: number, tol: number, parallaxOf: (z: number) => number }} FxView
 */

// (all of these are set while a frame is drawn; the last list of a style: what makeStyle() compiled for r.batch)
const STYLE = often(takes('r.fx.style', 'z blend:add|alpha|mix lit gain air on absorb onMat ramp thin mark parallax', '_m _zb _occ _emis _shade _outline _egi _mat _n'));
const MIRROR = often(takes('fx.mirrorStyle', 'row jitter gap stretch src seed axis:x|y dx fade smear depth run from roll')), SHIMMER = often(takes('fx.shimmerStyle', 'row cell edge parallax seed'));
const CAUSTIC = often(takes('fx.causticStyle', 'cell width grain edge fade parallax seed')), STREAK = often(takes('fx.streakStyle', 'gap from jitter taper row dir:left|down|up|right roll'));
const VEIL = often(takes('fx.veilStyle', 'levels cell grain edge dither shade light parallax wrap seed streaks core turn:axis hem soft part low ground:floor tones'));

/** The batch behind r.fx: every call listed in the header is a method of it, with its knobs and limits in the method's comment. */
export class FxBatch {
  /** @param {number} [capacity] */
  constructor(capacity = 2048) {
    this._cap = capacity;
    this._buf = new ArrayBuffer(capacity * STRIDE);
    this._f = new Float32Array(this._buf);
    this._u = new Uint32Array(this._buf);
    this.count = 0;
    this.lastCount = 0;
    this._gain = 1; this._flags = 0; this._air = false;
    /** the light of the frame it draws into (null: a batch on its own) @type {any} */ this.env = null;
    /** the depth byte of the nearest baked px of the play plane at a world place, 0 where there is none @type {((x: number, y: number) => number) | null} */ this.groundAt = null;
    /** receiver band packed zNear·256 + zFar (bytes); 0 = off */ this._on = 0;
    /** 1 − absorb */ this._clear = 0;
    /** true: primitives drawn under style({ air: true }) are dropped (rigid checks, A/B of the air) */
    this.skipAir = false;
    this._vs = new Float32Array(24);     // veil style: cellX, cellY, levels, grain, edge, parallax, shade, dither, angle, wrap, seed, core, turn (NaN = 'axis'), hem (packed), part, streaks, low, ground: kind, a, b, tone set, rise left, right, soft
    this._bends = new Float64Array(64);   // veilPath: x of every turn of the line and the px its sheet fades over there
    this._cuts = new Float64Array(256);  // ... and the pieces it is drawn in: point, from, to (0..1 of the way to the next point), fade
    this._ss = new Float32Array(8);      // streak style: gap, jitter, taper, row, dir (0 down, 1 right, 2 up, 3 left), from, roll: steps, phase
    this._hs = new Float32Array(5);      // shimmer style: row, cell, edge, parallax, seed
    this._cs = new Float32Array(10);     // caustic style: cellX, cellY, width, grain, edge, fadeTop, fadeBottom, parallax, seed, -
    this._ms = new Float32Array(16);     // mirror style: row, jitter, gap, stretch, src zNear byte, src zFar byte, seed, axis, dx, fade, smear, depth, run, from, roll: steps, phase
    /** true when a queued record reads the frame (blend 'mix', shimmer, mirror, refract): flush() copies the frame first */
    this._readsScene = false;
    // ---- style({ ramp, thin, parallax }): marks HELD to a ramp, thinned marks
    /** the ramps style({ ramp }) can name; the renderer sets its own @type {import('../palette.js').RampSet|null} */ this.ramps = null;
    /** camera, scroll classes and depth model, for the layer of a mark (null: a batch on its own) @type {FxView|null} */ this.view = null;
    /** mask (bit id − 1) of the ramps the last flush() drew marks of; 0 = it wrote no tag */ this.tagged = 0;
    this._thin = 0; /** mask bit of the style's ramp */ this._rampBit = 0;
    /** a ramp or a thin share is set: every record goes through _hold() */ this._extra = false;
    /** the style's parallax x, y (NaN: from the depth) */ this._par = new Float64Array(2).fill(NaN);
    /** the last parallax and z byte _place() resolved, and its answer */ this._placeKey = new Float64Array(3).fill(-1); this._placeCode = 0;
    /** mask of the ramps queued this frame */ this._used = 0;
    /** a queued record carries held bits: flush() takes the second program */ this._held = false;
    /** a surface of the frame keeps to a ramp (gfx/material.js; the renderer says so before flush()): the second program too, and the tag says which px a mark covers */ this.cover = false;
    /** the last flush() wrote the tag for that */ this._covered = false;
    // mark numbers of style({ thin }), one count per style object and frame
    /** @type {WeakMap<object, { frame: number, n: number }>} */ this._runs = new WeakMap();
    this._run0 = { frame: 0, n: 0 }; this._run = this._run0; this._frame = 0;
    /** @type {any} */ this._heldProg = null;
    /** the tag texture and the framebuffer that holds it beside the colour @type {WebGLTexture|null} */ this._tag = null;
    /** @type {WebGLFramebuffer|null} */ this._tagFbo = null; /** the colour texture in that framebuffer @type {WebGLTexture|null} */ this._tagOf = null;
    /** what r.lens() asked for this frame (LENS_STRIDE floats each; the grade reads it) */ this.lenses = new Float32Array(LENS_MAX * LENS_STRIDE);
    this.lensCount = 0; this._lensSaid = false;
    /** what part() asked for this frame: centre (world px) and 1 / radii, and how far each is open */
    this._parts = new Float32Array(PART_MAX * 4); this._partK = new Float32Array(PART_MAX); this._partU = new Float32Array(PART_MAX * 4); this.partCount = 0;
    /** the sets of veilStyle({ tones }) used this frame: packed colours, and what the shader reads (sRGB, a = tones in the set) */
    this._toneKeys = new Int32Array(TONE_SETS * TONES); this._toneU = new Float32Array(TONE_SETS * TONES * 4); this._toneN = 0; this._toneSaid = false;
    /** @type {import('../gl.js').Target|null} */ this._sceneCopy = null;
    /** @type {WebGLTexture|null} */ this._dummy = null;
    this._resetVeil();
    /** @type {WebGL2RenderingContext|null} */ this._gl = null;
    this._prog = null; this._vao = null; this._vbo = null;
    this._bufW = 0; this._bufH = 0;
  }

  /** Every style field and knob back to its default (the renderer calls it at begin(), createLife() after every kit). */
  resetStyle() {
    this._gain = 1; this._flags = 0; this._air = false; this._on = 0; this._clear = 0; this._resetVeil();
    this._thin = 0; this._rampBit = 0; this._extra = false; this._par[0] = this._par[1] = NaN;
    this._placeKey[2] = -1;                     // the camera may have moved: the anchors are worked out again
    this._run = this._run0;
    return this;
  }

  _resetVeil() {
    const v = this._vs;
    v[0] = 24; v[1] = 24; v[2] = 3; v[3] = 0.6; v[4] = 0.5; v[5] = 1; v[6] = 0; v[7] = 0.25;
    v[8] = Math.atan2(-1, -1); v.fill(0, 9);
    const s = this._ss;
    s[0] = 0.6; s[1] = 1; s[2] = 0.6; s[3] = 1; s[4] = 0; s[5] = 0; s[6] = 0;
    const h = this._hs;
    h[0] = 1; h[1] = 32; h[2] = 0.3; h[3] = 1; h[4] = 0;
    const c = this._cs;
    c[0] = 22; c[1] = 22; c[2] = 1; c[3] = 0.3; c[4] = 0.25; c[5] = 1; c[6] = 1; c[7] = 1; c[8] = 0; c[9] = 0;
    const m = this._ms;
    m[0] = 1; m[1] = 1; m[2] = 0.35; m[3] = 1; m[4] = 0; m[5] = 0; m[6] = 0; m[7] = 0; m[8] = 0; m[9] = 0; m[10] = 0; m[11] = 0; m[12] = 0; m[13] = 0; m[14] = 0;
  }

  /**
   * Sticky knobs of mirror(); omitted fields keep their value; reset every frame.
   * @param {{ row?: number, jitter?: number, gap?: number, stretch?: number, src?: ArrayLike<number> | null, seed?: number,
   *           axis?: 'x' | 'y', dx?: number, fade?: number, smear?: number, depth?: number, run?: number, from?: number,
   *           roll?: ArrayLike<number> | null }} s
   *   row px per row (1) · jitter px (1) · gap 0..1 share of rows dropped at the bottom (0.35) · stretch source rows per
   *   reflected row (1; > 1 COMPRESSES the image toward the line: more of the scene in fewer rows. Each record mirrors
   *   about its own `line`, so a line moved by 1 px slides the image by 1 + stretch rows: createReflection lifts a
   *   line with that taken out; a caller that moves the line itself keeps stretch at 1 or the line still) · src [z0, z1] depth band of the px it copies (null: any) · seed ·
   *   axis 'y' (the line is a row; default) or 'x' (a column) · dx whole px shift along the line (0) · fade 0..1 share
   *   of the alpha lost at the far edge (0) · smear px held along the line at the far edge (0) · depth px across the
   *   line that count as the whole reflection (0 = the rect's own; set it when one surface is drawn as several rects) ·
   *   run px: the breaks and slips come in runs about this long along the line, each row with lengths of its own (0 = whole
   *   rows; on a surface as wide as the frame those read as scan lines: 10 to 24, or what mirrorRun(length) of
   *   gfx/reflect.js says), at most 255 · from the world px the runs are counted from (0; a plane that scrolls gives its
   *   own offset) · roll [phase, steps]: each break is thrown anew at a moment of its own as the phase runs from 0 to steps and
   *   round again, so the surface moves a little on every frame (the clock of gfx/reflect.js rollBreaks; the phase of mirror()
   *   is not read then); null (default): all breaks at once, with each new whole phase
   */
  mirrorStyle(s) {
    MIRROR(s);
    const m = this._ms;
    if (s.row !== undefined) m[0] = Math.max(1, Math.round(s.row));
    if (s.jitter !== undefined) m[1] = Math.max(0, s.jitter);
    if (s.gap !== undefined) m[2] = Math.max(0, Math.min(1, s.gap));
    if (s.stretch !== undefined) m[3] = Math.max(0.05, s.stretch);
    if (s.src !== undefined) {
      const o = s.src;
      if (o && o.length >= 2) { m[4] = Math.max(1, zToByte(Math.min(o[0], o[1]))); m[5] = Math.max(1, zToByte(Math.max(o[0], o[1]))); }
      else { m[4] = 0; m[5] = 0; }
    }
    if (s.seed !== undefined) m[6] = s.seed | 0;
    if (s.axis !== undefined) m[7] = s.axis === 'x' ? 1 : 0;
    if (s.dx !== undefined) m[8] = Math.round(s.dx);
    if (s.fade !== undefined) m[9] = Math.max(0, Math.min(1, s.fade));
    if (s.smear !== undefined) m[10] = Math.max(0, Math.round(s.smear));
    if (s.depth !== undefined) m[11] = Math.max(0, s.depth);
    if (s.run !== undefined) m[12] = Math.max(0, Math.min(255, Math.round(s.run)));
    if (s.from !== undefined) m[13] = Math.round(s.from) & 4095;
    if (s.roll !== undefined) { m[14] = s.roll ? s.roll[1] : 0; m[15] = s.roll ? s.roll[0] : 0; }
    return this;
  }

  /**
   * A REFLECTION of what is drawn this frame: inside the rect (world px; usually y = srcY) a px d rows under the waterline
   * `srcY` shows the frame row srcY − 1 − floor(d · stretch) — actors, a bobbing raft, lamps and their glow, the layers
   * behind — as the composite left it (reads the frame before this pass). Rows (`row` px) shift sideways by up to `jitter`
   * px and a share of them drops out (growing to `gap` at the bottom), so it breaks like a rippled surface; a new whole
   * `phase` re-rolls the rows (step it a few times a second). The copy is multiplied by `tint` × gain and blended by alpha.
   * Style on / z limit where it lands (the water px), mirrorStyle({ src }) what it copies (the play band: the things that
   * stand on THIS waterline; far layers keep their own baked reflections). The rect lies under the line (a floor, a liquid)
   * or over it (a polished ceiling); axis 'x' = the COLUMN srcY, the rect right or left of it (a pane, a polished wall).
   * @param {number} x @param {number} y @param {number} w @param {number} h
   * @param {number} srcY world row of the waterline @param {number} [tint] 0xRRGGBB multiplier (0xffffff = as is; a darker
   *   water colour = a darker, tinted reflection) @param {number} [alpha] @param {number} [phase] a new whole number re-rolls all rows
   *   at once (mirrorStyle({ roll }): each in its turn)
   */
  mirror(x, y, w, h, srcY, tint = 0xffffff, alpha = 1, phase = 0) {
    if (!(w > 0) || !(h > 0) || !(alpha > 0)) return this;
    const m = this._ms, i = this._put(FX_MIRROR, x, y, x + w, y + h, srcY, tint, alpha, Math.floor(phase), m[6]);
    if (i < 0) return this;
    const f = this._f;
    if (m[14] > 0) { f[i + 6] = m[15]; f[i + 25] = m[14]; }
    f[i + 10] = m[0]; f[i + 11] = m[1]; f[i + 12] = m[2]; f[i + 13] = m[3]; f[i + 14] = m[4]; f[i + 15] = m[5];
    f[i + 16] = m[7]; f[i + 17] = m[8]; f[i + 18] = m[9]; f[i + 19] = m[10]; f[i + 20] = m[11]; f[i + 21] = m[12] > 0 ? m[12] + m[13] / 4096 : 0;
    this._readsScene = true;
    return this;
  }

  /**
   * Sticky knobs of shimmer(); omitted fields keep their value; reset every frame. row px per moving row (1) · cell px along
   * x after which the shift changes (32; 0 = whole rows) · edge share of the smaller half size over which the shift fades
   * (0.3) · parallax the layer the rows are anchored to (1) · seed another pattern (0)
   * @param {{ row?: number, cell?: number, edge?: number, parallax?: number, seed?: number }} s
   */
  shimmerStyle(s) {
    SHIMMER(s);
    const h = this._hs;
    if (s.row !== undefined) h[0] = Math.max(1, Math.round(s.row));
    if (s.cell !== undefined) h[1] = Math.max(0, s.cell);
    if (s.edge !== undefined) h[2] = Math.max(0, s.edge);
    if (s.parallax !== undefined) h[3] = s.parallax;
    if (s.seed !== undefined) h[4] = s.seed | 0;
    return this;
  }

  /**
   * Sticky knobs of caustic(); omitted fields keep their value; reset every frame. cell px of the net, one number or [x, y]
   * (22; squashed for a floor seen at a slant) · width of a line, px (1; 1–2) · grain share of the lines broken (0.3) ·
   * edge rim fade share (0.25) · fade [top, bottom] density of the rect ([1, 1]) · parallax the layer it is anchored to (1)
   * · seed another net (0)
   * @param {{ cell?: number | ArrayLike<number>, width?: number, grain?: number, edge?: number, fade?: ArrayLike<number>,
   *           parallax?: number, seed?: number }} s
   */
  causticStyle(s) {
    CAUSTIC(s);
    const c = this._cs;
    if (s.cell !== undefined) {
      if (typeof s.cell === 'number') { c[0] = s.cell; c[1] = s.cell; } else { c[0] = s.cell[0]; c[1] = s.cell[1]; }
    }
    if (s.width !== undefined) c[2] = Math.max(0.5, s.width);
    if (s.grain !== undefined) c[3] = s.grain;
    if (s.edge !== undefined) c[4] = s.edge;
    if (s.fade !== undefined) { c[5] = s.fade[0]; c[6] = s.fade[1]; }
    if (s.parallax !== undefined) c[7] = s.parallax;
    if (s.seed !== undefined) c[8] = s.seed | 0;
    return this;
  }

  /**
   * MOVING AIR: shift rows of the frame inside the rect (world px) sideways by up to `amp` whole px (heat over hot ground or
   * a flame, the air over water, a wobbly pane, a mirage band). The shift fades to 0 at the rect's rim; `phase` (time ×
   * speed, or k · t / T in a loop, whole k) moves it, period 1. Whole-px shifts keep every colour a palette colour. Always AIR
   * (dropped by skipAir). With style z > 0 only px farther than z move, and nothing nearer is pulled into them. Knobs:
   * shimmerStyle().
   * @param {number} x @param {number} y @param {number} w @param {number} h @param {number} [amp] @param {number} [phase]
   */
  shimmer(x, y, w, h, amp = 1, phase = 0) {
    if (!(w > 0) || !(h > 0) || !(amp >= 0.5) || this.skipAir) return this;
    const i = this._put(FX_SHIMMER, x, y, x + w, y + h, amp, 0, 1, phase, this._hs[4]);
    if (i < 0) return this;
    const f = this._f, hs = this._hs;
    f[i + 10] = hs[0]; f[i + 11] = hs[1]; f[i + 12] = hs[2]; f[i + 13] = hs[3];
    this._readsScene = true;
    return this;
  }

  /**
   * REFRACTION: inside the rect (world px, floored) the frame as it was before fx, shifted by whole px: a px shows what
   * stood at (x − dx, y − dy). What a clear body of water does to the stones under its surface; the caller works out the
   * shift (from the slope of the surface, a few times a second) and gives one call per run of columns with the same one.
   * PLAY PLANE ONLY: a px moves when it and what it would show both lie in the play band (depth.js playMin … behind), so a
   * background layer seen through the water stays rigid and foreground stays in front. style z > 0: nothing nearer than z
   * moves or is pulled in (the hero wading in front); style on [z0, z1]: both px must lie in the band. Rows are held inside
   * the rect, so nothing above the waterline or under the floor comes in; columns may come from the run beside it. A shift
   * of (0, 0) draws nothing, unless a ramp is set: then the whole rect takes the ramp, a water that tints what lies under it.
   * @param {number} x @param {number} y @param {number} w @param {number} h @param {number} dx px right @param {number} dy px down
   */
  refract(x, y, w, h, dx, dy) {
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.floor(x + w), y1 = Math.floor(y + h), sx = Math.round(dx), sy = Math.round(dy);
    if (!(x1 > x0) || !(y1 > y0) || (sx === 0 && sy === 0 && this._rampBit === 0)) return this;
    if (this._put(FX_REFRACT, x0, y0, x1, y1, sx, 0xffffff, 1, sy) >= 0) this._readsScene = true;
    return this;
  }

  /**
   * The bright NET light throws through a moving surface, in the rect (world px): thin borders of a cellular field whose
   * points circle (period 1 in phase), brighter knots where borders meet, broken in places. It thins out by `fade` (top →
   * bottom) and at the rim as SPARSER lines (whole stretches drop out), never as dimmer ones, so it stays two flat levels
   * (lines = alpha · 0.55, knots = alpha). Light: use blend 'add'. Anchored to its layer: rigid when the camera moves.
   * Knobs: causticStyle(). @param {number} x @param {number} y @param {number} w @param {number} h @param {number} color
   * @param {number} [alpha] @param {number} [phase] period 1
   */
  caustic(x, y, w, h, color, alpha = 1, phase = 0) {
    if (!(w > 0) || !(h > 0) || !(alpha > 0)) return this;
    const c = this._cs, i = this._put(FX_CAUSTIC, x, y, x + w, y + h, c[2], color, alpha, phase, c[8]);
    if (i < 0) return this;
    const f = this._f;
    f[i + 10] = c[0]; f[i + 11] = c[1]; f[i + 12] = c[3]; f[i + 13] = c[4];
    f[i + 14] = c[5]; f[i + 15] = c[6]; f[i + 16] = c[7];
    return this;
  }

  /**
   * Sticky knobs of veil() / veilRect() / plume() / veilPath(); omitted fields keep their value; reset every frame. Hoist the object (a
   * literal built every frame allocates).
   *   levels   (3) flat density steps: 2–4 read as pixel art, 1 = a hard silhouette
   *   cell     (24) noise cell px, one number or [x, y]: round puffs [20, 20], sheets and streamers [48, 10], curtains [3, 40]
   *   grain    (0.6) 0 = the shape alone, 1 = noise carves holes and a broken rim
   *   streaks  (0) 0..1, mostly .5–.8: the noise also DIMS the body without holing it (at 1 the darkest stripe nearly goes out):
   *            with a tall cell, soft stripes of light (a cloth, a shaft, a sheet in the sky) where grain makes spikes and gaps (flames)
   *   edge     (0.5) share of the radius that fades: 0.2 = a hard bank, 1 = a soft ball; veilRect: share of the SMALLER half
   *            size, the same rim on all four sides; veilPath: share of its reach in which it comes up from the line (0 = sharp)
   *   dither   (0.25) width of the seam between two levels, in levels: 0 = hard steps; wider reads as a checker over a slow
   *            gradient
   *   shade    (0) lit side: the edge that faces `light` gets × (1 + shade), the far edge × (1 − shade); 0.25–0.5
   *   light    ([-1, -1]) direction TOWARD the light (world: +y down)
   *   parallax (1) the layer the noise and the dither are anchored to: the veil's own layer, 1 on the play plane, the layer's
   *            parallax behind it (draw it at liveFromLayer() of the layer point, world/camera.js)
   *   wrap     (0) > 0: the noise repeats every `wrap` cells in x, so a drift ox of wrap · cell[0] px is seamless (loops)
   *   seed     (0) another noise pattern
   *   core     (0) 0..1, a SOLID body: inside the rim (past `edge`) the density never drops below `core`, the border of that
   *            body wobbling with the noise; the rim stays carved. core 1 + alpha 1 = the densest part hides what is behind
   *            it completely (a dust wall in front of clouds, smoke over a sign), with any blend
   *   turn     (0) radians the noise cells are turned by (0 = along x / y); 'axis' on a plume: the cell's y follows the
   *            plume's axis, so a tall, narrow cell ([3–5, 30–50]) makes streaks ALONG a slanted beam or jet. wrap is
   *            seamless only with turn 0
   *   hem      (0) a CURTAIN of light (a force field, a far wall of fire, an aurora): the lower edge is sharp, waves by up to
   *            `hem` px (1 … 255) and shines, and the light falls off upward from it in rays. [px, shine] sets how much the
   *            edge shines (0.6; 0 … 3). Below 0 the bright edge is the upper one: a curtain that hangs from it, or one
   *            mirrored below. For veilRect and a level plume, blend 'add', with a tall cell ([3–5, 30–50]) and grain 0.6–1 (it
   *            also opens gaps in the sheet; 0 = a closed one); the folds travel with ox and close with wrap (16 or more cells).
   *            Along a line that bends: veilPath(), whose edge is always at its line; there [0, 0.6] shines and does not wave
   *   soft     (0) px, veilPath only: the sheet runs out sideways over so many px at the ends of its line and wherever the line turns
   *            back, so a fold is no ruled edge. A shallow fold takes half its own width at most: one that is born or dies fades with it
   *   part     (0) 0..1: how far veil() and veilRect() give way where part() opens them (1 = all the way)
   *   tones    (null) 1 … 4 colours, thin → dense, in place of the call's `color`: each flat level has its own, so the veil's
   *            tone comes from its own thickness and is the same over a dark rock and a bright river; its alpha still
   *            lets both through. Leave style({ ramp }) out: that picks a step by the lightness of what is behind. At
   *            most 16 different sets a frame. Palette: veilTones(behind, tones[i], [alpha · level / levels])
   *   low      (0) px, > 0: veil() and veilRect() LIE ON THE GROUND and thin with height. Over a px that stands h px over its
   *            ground, 1 / e^(h / low) of the veil is left: a tall thing is veiled at its foot and clear at its top, whatever
   *            it is and wherever it stands, and the veil's upper edge is soft. Its shape, its noise and part() are then places
   *            on the ground. Draw it over everything (style z 0)
   *   ground   ('floor') where the ground of a px is. 'floor': env.lights.floor, a floor seen from above, one px up for every
   *            depth byte nearer · { z }: the same over a floor at that depth · { rows: [[row, z], [row, z]] }: seen from
   *            above, depth says the row a thing stands on: two such rows and their depths · { line: [left, right], rise:
   *            [left, right] }, veilRect only: seen from the side, the ground is a line: its rows at both ends of the rect,
   *            whose own y and h then do nothing; no px under it is touched. rise (0, 0): px the mist's own level lies over it
   * @param {{ levels?: number, cell?: number | ArrayLike<number>, grain?: number, edge?: number, dither?: number,
   *           shade?: number, light?: ArrayLike<number>, parallax?: number, wrap?: number, seed?: number,
   *           streaks?: number, core?: number, turn?: number | 'axis', hem?: number | ArrayLike<number>, soft?: number, part?: number,
   *           low?: number, ground?: 'floor' | { z?: number, rows?: ArrayLike<ArrayLike<number>>, line?: ArrayLike<number>, rise?: ArrayLike<number> }, tones?: ArrayLike<number> | null }} s
   */
  veilStyle(s) {
    VEIL(s);
    const v = this._vs;
    if (s.cell !== undefined) {
      if (typeof s.cell === 'number') { v[0] = s.cell; v[1] = s.cell; } else { v[0] = s.cell[0]; v[1] = s.cell[1]; }
    }
    if (s.levels !== undefined) v[2] = Math.max(1, Math.min(15, Math.round(s.levels)));
    if (s.grain !== undefined) v[3] = s.grain;
    if (s.edge !== undefined) v[4] = s.edge;
    if (s.parallax !== undefined) v[5] = s.parallax;
    if (s.shade !== undefined) v[6] = s.shade;
    if (s.dither !== undefined) v[7] = s.dither;
    if (s.light !== undefined) v[8] = Math.atan2(s.light[1], s.light[0]);
    if (s.wrap !== undefined) v[9] = Math.max(0, Math.min(1023, Math.round(s.wrap)));
    if (s.seed !== undefined) v[10] = s.seed | 0;
    if (s.core !== undefined) v[11] = Math.max(0, Math.min(1, s.core));
    if (s.turn !== undefined) v[12] = s.turn === 'axis' ? NaN : +s.turn || 0;
    if (s.part !== undefined) v[14] = Math.max(0, Math.min(1, s.part));
    if (s.soft !== undefined) v[23] = Math.max(0, +s.soft || 0);
    if (s.streaks !== undefined) v[15] = Math.round(Math.max(0, Math.min(1, s.streaks)) * 63);
    const h = s.hem;
    if (h !== undefined) {
      const px = typeof h === 'number' ? h : h[0], k = typeof h === 'number' ? 0.6 : h[1], n = Math.min(255, Math.round(Math.abs(px)));
      v[13] = n > 0 || typeof h !== 'number' ? (px < 0 ? -2 : 2) * (n + 256 * Math.round(Math.max(0, Math.min(3, k)) * 16)) : 0;
    }
    if (s.tones !== undefined) v[20] = s.tones && s.tones.length ? this._toneSet(s.tones) : 0;
    if (s.low !== undefined) v[16] = Math.max(0, Math.min(1000, s.low));
    if (s.ground !== undefined) {
      const g = /** @type {any} */ (s.ground), R = g.rows, L = g.line, up = g.rise;
      v[17] = L ? 2 : R ? 1 : 0;
      if (L) { v[18] = L[0]; v[19] = L[1]; v[21] = up ? up[0] : 0; v[22] = up ? up[1] : 0; }
      else if (R) { v[19] = (R[1][0] - R[0][0]) / (255 * (R[0][1] - R[1][1])); v[18] = R[0][0] + v[19] * 255 * R[0][1]; }      // foot row = a − b · depth byte
      else v[18] = g.z === undefined ? 0 : zToByte(g.z);                                       // 0: the environment's floor
    }
    return this;
  }

  /**
   * Sticky knobs of streak(); omitted fields keep their value; reset every frame. gap 0..1 share of rows missing at the tip
   * (0.6) · from: the same at the root (0: it starts whole, as under a lamp at the water's edge; .4–.6 for a light mirrored
   * far out, which is loose dashes from its first row) · jitter px of sideways wobble (1) · taper 0..1 narrowing at the tip (0.6) · row px per row (1 = fine ripples, 2 =
   * coarse) · dir: the way the streak runs from its root: 'down' (default: under a floor line), 'up' (a ceiling), 'right' /
   * 'left' (across a pane or a wall) · roll [phase, steps]: each row changes at a moment of its own (as mirrorStyle; null: all at
   * once with each new whole phase).
   * @param {{ gap?: number, from?: number, jitter?: number, taper?: number, row?: number, dir?: 'down'|'up'|'left'|'right',
   *           roll?: ArrayLike<number> | null }} s
   */
  streakStyle(s) {
    STREAK(s);
    const v = this._ss;
    if (s.gap !== undefined) v[0] = s.gap;
    if (s.from !== undefined) v[5] = Math.max(0, Math.min(1, s.from));
    if (s.jitter !== undefined) v[1] = s.jitter;
    if (s.taper !== undefined) v[2] = s.taper;
    if (s.row !== undefined) v[3] = Math.max(1, Math.round(s.row));
    if (s.dir !== undefined) v[4] = s.dir === 'right' ? 1 : s.dir === 'up' ? 2 : s.dir === 'left' ? 3 : 0;
    if (s.roll !== undefined) { v[6] = s.roll ? s.roll[1] : 0; v[7] = s.roll ? s.roll[0] : 0; }
    return this;
  }

  /**
   * Sticky style; omitted fields keep their value; reset every frame. The fields and their defaults are in the header; more on:
   *   on      e.g. [Z.FRONT - 0.05, Z.WALL + 0.02] = the play band: a ground shadow, a scorch, caustics that must never spill
   *           onto the background above the floor. Empty px (no layer) never match.
   *   absorb  with lit: true and .3–.5 a steam or dust glows where the light is and stays clear where it is not, instead of
   *           laying a grey film over dark areas: it adds its colour but dims the scene only by alpha · absorb.
   *           Its tones ahead of time: paint/air.js veilTones(behind, color, amounts, 'scatter', absorb).
   *   blend 'mix'  lightness mixes by alpha; a veil far in hue from what it covers (ochre haze over a blue sky) keeps its own
   *           hue instead of passing through a grey-violet, close hues mix as 'alpha' does. Writes opaque px over the frame as
   *           it was before fx. Its tones: veilTones(behind, color, amounts, 'mix').
   *   ramp    throws when no ramp of that name is registered (r.registerRamps). null or '' = off.
   *   mark    number of the next mark for `thin` (0 at the first use of a style object in a frame): a caller that sets the
   *           style for every mark passes its index.
   * @param {{ blend?: 'alpha'|'add'|'mix', lit?: boolean, gain?: number, z?: number, air?: boolean,
   *           on?: ArrayLike<number> | null, absorb?: number, onMat?: boolean, ramp?: string | null, thin?: number,
   *           mark?: number, parallax?: number | ArrayLike<number> | null }} s
   */
  style(s) {
    STYLE(s);
    if (s.air !== undefined) this._air = !!s.air;
    if (s.on !== undefined) this._on = depthRange(s.on);
    if (s.absorb !== undefined) this._clear = 1 - Math.max(0, Math.min(1, s.absorb));
    let f = this._flags;
    if (s.blend !== undefined) f = (f & ~0x300) | (s.blend === 'add' ? 0x100 : s.blend === 'mix' ? 0x200 : 0);
    if (s.lit !== undefined) f = (f & ~0x10000) | (s.lit ? 0x10000 : 0);
    if (s.onMat !== undefined) f = (f & ~0x20000) | (s.onMat ? 0x20000 : 0);
    const z = s.z;
    if (z !== undefined) f = (f & 0xffffff) | ((z > 0 ? zToByte(z) : 0) << 24);
    if (s.gain !== undefined) this._gain = s.gain;
    this._flags = f >>> 0;
    if (s.ramp !== undefined || s.thin !== undefined || s.parallax !== undefined || s.mark !== undefined) this._styleHeld(s);
    return this;
  }

  /** The style fields ramp, thin, parallax and mark (a function of its own: style() stays short enough to inline). @param {any} s */
  _styleHeld(s) {
    const p = s.parallax, thin = s.thin;        // (each read once: a call site that sees many style shapes boxes every read)
    if (p !== undefined) {
      if (p === null || typeof p === 'number') this._par[0] = this._par[1] = p ?? NaN;
      else { this._par[0] = p[0]; this._par[1] = p[1]; }
    }
    if (s.ramp !== undefined) {
      const id = s.ramp ? (this.ramps || (this.ramps = createRampSet())).id(s.ramp) : 0;
      this._flags = ((this._flags & ~0xfc00) | (id << 10)) >>> 0;
      this._rampBit = id > 0 ? 1 << (id - 1) : 0;
    }
    if (thin !== undefined) this._thin = thin > 0 ? Math.min(1, thin) : 0;
    this._extra = this._rampBit !== 0 || this._thin > 0;
    if (this._thin > 0 && (thin !== undefined || s.mark !== undefined)) {       // the style object's own count of marks
      let run = this._runs.get(s);
      if (!run) this._runs.set(s, run = { frame: -1, n: 0 });
      if (run.frame !== this._frame) { run.frame = this._frame; run.n = 0; }
      if (s.mark !== undefined) run.n = s.mark | 0;
      this._run = run;
    }
  }

  /** Empty the queue: a new frame (the renderer calls it at begin()). The marks of style({ thin }) are numbered from 0 again. */
  clear() {
    this.count = 0; this._readsScene = false; this._used = 0; this._held = false; this.lensCount = 0; this.partCount = 0; this._toneN = 0;
    this._run0.frame = ++this._frame; this._run0.n = 0;
    return this;
  }

  /**
   * One record of r.lens() (renderer.js documents it). Kept here because it lives and dies with the fx of the frame:
   * clear() empties it, skipAir drops it. The grade pass bends the picture by it (lut.glsl.js LENS).
   * @param {string} kind @param {number} x @param {number} y @param {number} a @param {number} b @param {number} amp
   * @param {number} [phase] @param {{ z?: number, parallax?: number, seed?: number, edge?: number, cell?: number, squash?: number, up?: number } | null} [o]
   */
  _addLens(kind, x, y, a, b, amp, phase = 0, o = null) {
    const k = LENS_KINDS.indexOf(kind);
    if (k < 0) throw new Error(`r.lens: no kind "${kind}" (${LENS_KINDS.join(', ')})`);
    const H = GIVEN;
    if (o) {
      H[0] = 'z' in o ? /** @type {any} */ (o.z) : NaN; H[1] = 'parallax' in o ? /** @type {any} */ (o.parallax) : NaN; H[2] = 'cell' in o ? /** @type {any} */ (o.cell) : NaN;
      H[3] = 'edge' in o ? /** @type {any} */ (o.edge) : NaN; H[4] = 'squash' in o ? /** @type {any} */ (o.squash) : NaN; H[5] = 'up' in o ? /** @type {any} */ (o.up) : NaN; H[6] = o.seed ? o.seed : 0;
    } else H.fill(NaN);
    const up = k !== 4 ? 0 : H[5] === H[5] ? Math.max(0, Math.min(31, H[5])) : 1;
    if (this.skipAir || !(a > 0) || !(b > 0) || !(amp >= 0.5 || amp <= -0.5 || up >= 0.5)) return;
    if (this.lensCount >= LENS_MAX) {
      if (!this._lensSaid) { this._lensSaid = true; console.warn(`[fx] r.lens: more than ${LENS_MAX} in one frame; the ones past that are left out`); }
      return;
    }
    const L = this.lenses, i = this.lensCount++ * LENS_STRIDE, cam = this.view ? this.view.camF : null, cx = cam ? cam[0] : 0, cy = cam ? cam[1] : 0;
    const z = H[0], par = H[1], cell = H[2], edge = H[3] === H[3] ? Math.max(0, Math.min(1, H[3])) : k === 3 ? 1 : 0.3;
    L[i] = Math.floor(x) - Math.floor(cx) + 1; L[i + 1] = Math.floor(y) - Math.floor(cy) + 1; L[i + 2] = a; L[i + 3] = b;
    L[i + 4] = k + up / 32; L[i + 5] = k === 3 ? swirlTurn(amp, Math.min(a, b), edge) : k === 0 ? Math.max(-b / 4, Math.min(b / 4, amp)) : amp; L[i + 6] = phase - Math.floor(phase); L[i + 7] = edge;
    L[i + 8] = z > 0 ? Math.max(1, Math.min(255, Math.round(z * 255))) : 0; L[i + 9] = Math.floor(cx * (par === par ? par : 1)) - 1;      // (zToByte, written out)
    L[i + 10] = k === 0 ? (H[4] > 0 ? Math.max(0.05, Math.min(20, H[4])) : 1) : cell === cell ? Math.max(2, cell) : 32; L[i + 11] = H[6] | 0;
  }

  _next() {
    if (this.count === this._cap) {
      const cap = this._cap * 2, buf = new ArrayBuffer(cap * STRIDE);
      new Uint32Array(buf).set(this._u);
      this._buf = buf; this._f = new Float32Array(buf); this._u = new Uint32Array(buf); this._cap = cap;
    }
    return (this.count++) * WORDS;
  }

  /**
   * What style({ thin }) does to the next shape, which covers about `px` px: −1 = this mark goes, 0 = it is drawn whole,
   * 1 … 63 = an area that loses px at that level of the 8 × 8 order. A shape that can be a mark counts, whatever its size now
   * (one that grows past MARK_PX must not renumber the marks after it).
   * @param {number} px a whole number (so no call boxes a float)
   */
  _thinned(px) {
    const n = px === AREA ? 0 : this._run.n++;
    if (px <= MARK_PX) return markHash(n) < this._thin ? -1 : 0;
    const level = Math.round(this._thin * 64);
    return level > 63 ? -1 : level;
  }

  /** a shape that draws nothing (alpha 0, no size): it keeps its number */
  _miss() { if (this._thin > 0) this._run.n++; return this; }

  /**
   * The layer a held mark of this type belongs to, as (anchor x & 7) | (anchor y & 7) << 3 | class nibble << 6: its px plus the
   * anchor are px of that layer (mod 8), the nibble is 8 | scroll class, or 0 when no class scrolls like it. The layer: the
   * style's parallax, else the shape's own knob (veils, shimmer, caustic), else the layer at the style's z behind the play
   * plane (with none there, the depth model's rate), else the world.
   * @param {number} type
   */
  _place(type) {
    let px = this._par[0], py = this._par[1];
    if (px !== px) {
      if (type === FX_VEIL || type === FX_VEIL_RECT || type === FX_PLUME || type === FX_VEIL_PATH) px = py = this._vs[5];
      else if (type === FX_SHIMMER) px = py = this._hs[3];
      else if (type === FX_CAUSTIC) px = py = this._cs[7];
    }
    const zb = this._flags >>> 24, k = this._placeKey;
    if (zb === k[2] && (px === k[0] ? py === k[1] : px !== px && k[0] !== k[0])) return this._placeCode;
    k[0] = px; k[1] = py; k[2] = zb;
    const v = this.view;
    if (!v) return (this._placeCode = 0);
    const cls = v.classes(), z = zb / 255;
    let i = -1;
    if (px === px) {
      for (let c = 0; c < cls.count && i < 0; c++) if (cls.kind[c] !== 2 && cls.px[c] === px && cls.py[c] === py) i = c;
    } else if (z > v.behind) {
      let bd = v.tol;
      if (zb === 255 && cls.sky >= 0) i = cls.sky;
      else for (let c = 0; c < cls.count; c++) if (cls.kind[c] === 1 && Math.abs(z - cls.z[c]) < bd) { bd = Math.abs(z - cls.z[c]); i = c; }
      if (i >= 0) { px = cls.px[i]; py = cls.py[i]; } else px = py = v.parallaxOf(z);
    } else { px = py = 1; if (zb > 0) i = cls.world; }              // (z 0 = on top of anything: shown with the px behind it)
    // the px of the layer under buffer px 0 (gbuffer.js classes.scroll)
    const ax = Math.floor(v.camF[0] * px) - (i >= 0 ? cls.lx[i] : 0) - 1, ay = Math.floor(v.camF[1] * py) - (i >= 0 ? cls.ly[i] : 0) - 1;
    return (this._placeCode = (ax & 7) | ((ay & 7) << 3) | (i >= 0 ? (8 | i) << 6 : 0));
  }

  _put(type, a, b, c, d, lineR, color, alpha, e = 0, g = 0) {
    if (this._air && this.skipAir) return -1;
    const i = this._next(), f = this._f, u = this._u;   // _next() may reallocate: read the views after it
    f[i] = a; f[i + 1] = b; f[i + 2] = c; f[i + 3] = d;
    f[i + 4] = lineR; f[i + 5] = this._gain; f[i + 6] = e; f[i + 7] = g;
    u[i + 8] = packColor(color, alpha);
    u[i + 9] = (this._flags | type) >>> 0;
    for (let k = 10; k < WORDS; k++) f[i + k] = 0;
    f[i + 22] = this._on; f[i + 24] = this._clear;
    if ((this._flags & 0x300) === 0x200) this._readsScene = true;
    return this._extra ? this._hold(i, type) : i;
  }

  /**
   * style({ ramp, thin }) for the record just written, the last of the queue: take it back when thinning drops the mark, else
   * put what the second program reads (fx.glsl.js FX_HELD) in the spare bits of its flags (word 9) and receiver band (word 22).
   * It works on the record, not on arguments, so nothing is boxed and the plain path stays short enough to inline.
   * @param {number} i @param {number} type @returns {number} i, −1 when the mark is gone
   */
  _hold(i, type) {
    const f = this._f, u = this._u;
    let level = 0;
    if (this._thin > 0) {
      level = this._thinned(Math.round(covers(type, f[i], f[i + 1], f[i + 2], f[i + 3])));
      if (level < 0) { this.count--; return -1; }
      if (level === 0 && this._rampBit === 0) return i;          // a whole mark, no ramp: an ordinary record
    }
    const code = this._place(type);
    u[i + 9] = (u[i + 9] | ((code >> 6) << 4) | (level << 18)) >>> 0;
    f[i + 22] += (code & 63) * 65536;
    this._used |= this._rampBit; this._held = true;
    return i;
  }

  /**
   * Soft volume, elliptical: centre (x, y) world px, radii rx / ry. ox / oy shift the noise (layer px): drift it by
   * time in a game; in a loop drift by whole `wrap` periods, or move it round a circle (ox = R·cos, oy = R·sin).
   * Knobs: veilStyle(). Colour through the palette snap: see references/scenes.md §8.18.
   */
  veil(x, y, rx, ry, color, alpha = 1, ox = 0, oy = 0) {
    return this._veil(FX_VEIL, x, y, rx, ry, color, alpha, ox, oy);
  }

  /**
   * MIST GIVES WAY: inside the ellipse round (x, y) (world px, radii rx / ry) every veil() and veilRect() of this frame whose
   * style has `part` thins out, all the way in the middle, its new rim broken by the veil's own noise. Where several overlap
   * they add up. For a wake that closes behind someone, keep the last places he stood and let `k` fall to 0 with their age.
   * At most 24 a frame (one line on the console past that). Before or after the veils, in any order.
   * @param {number} x @param {number} y @param {number} rx @param {number} [ry] @param {number} [k] 0..1: how far it is open
   */
  part(x, y, rx, ry = rx, k = 1) {
    if (!(rx > 0) || !(ry > 0) || !(k > 0)) return this;
    if (this.partCount >= PART_MAX) {
      if (!this._partSaid) { this._partSaid = true; console.warn(`[fx] part: more than ${PART_MAX} in one frame; the ones past that are left out`); }
      return this;
    }
    const n = this.partCount++, o = n * 4, p = this._parts;
    p[o] = x; p[o + 1] = y; p[o + 2] = 1 / rx; p[o + 3] = 1 / ry; this._partK[n] = k < 1 ? k : 1;
    return this;
  }

  /** Soft volume, box falloff: top-left (x, y), size w × h. Same knobs as veil(). */
  veilRect(x, y, w, h, color, alpha = 1, ox = 0, oy = 0) {
    return this._veil(FX_VEIL_RECT, x + w / 2, y + h / 2, w / 2, h / 2, color, alpha, ox, oy);
  }

  /**
   * Soft volume along a bent, tapered axis: from its base (x0, y0), radius r0, to its top (x1, y1), radius r1; the
   * axis curves sideways by `bend` px at the top (quadratic: straight at the base); `fade` 0..1 thins the density
   * toward the top. A smoke column, a steam jet, spray, a dust trail, a ribbon of light across the sky (a horizontal
   * axis). Same knobs as veil().
   */
  plume(x0, y0, x1, y1, r0, r1, color, alpha = 1, bend = 0, fade = 0, ox = 0, oy = 0) {
    if (!(alpha > 0) || !(r0 > 0 || r1 > 0)) return this;
    const i = this._veilRec(FX_PLUME, x0, y0, x1, y1, color, alpha, ox, oy);
    if (i >= 0) {
      const f = this._f;
      f[i + 18] = r0; f[i + 19] = r1; f[i + 20] = bend; f[i + 21] = fade;
      if (f[i + 25] !== f[i + 25]) f[i + 25] = Math.atan2(x1 - x0, y1 - y0);   // turn 'axis': cell y along the axis
    }
    return this;
  }

  /**
   * A SHEET THAT STANDS ON A LINE: light, fire, dust or spray along a path that bends, climbs and turns back on itself: a
   * curtain in the sky, a burning hedge, the dust behind riders on a track, mist off a winding stream; with a negative reach
   * it hangs: spray under a curved lip, the same curtain mirrored in water. veilRect() with a hem is the level, straight one.
   * `pts` holds n points of FX_PATH_STRIDE (5) floats, in order along the line:
   *   x, y     the line, world px: the sharp (bright) edge of the sheet
   *   reach    how far it rises from there, px, straight up the screen; < 0 hangs down
   *   along    px ON THE SHEET from its start: where the noise is read. Let it grow by the true length of the line, faster than
   *            x where the sheet runs toward or away from the viewer: its streaks bunch up there, and stay on the cloth when
   *            the points move. Never back
   *   strength 0..1 (more is allowed): the density there. 0 at both ends lets the sheet die out; raise it where the sheet is
   *            seen edge on (along runs faster than x): there one looks through more of it
   * Where the line turns back, the sheets lie over each other and add up (blend 'add'). Each px column belongs to one piece of
   * a run, so splitting a line into more points changes nothing. A piece less than a column wide draws nothing.
   * Knobs: veilStyle(), with cell [width of a streak, their length], edge, grain, streaks, levels, hem [wave, shine], soft (how the
   * sheet ends where the line does or turns back), core; `shade`,
   * `turn` and `part` do nothing here. ox drifts the noise along the sheet (wrap · cell[0] px a loop), oy up it. One record a
   * piece: 100 points for a line across the frame is plenty. Move the points in a closed form and it loops.
   * @param {ArrayLike<number>} pts @param {number} n points @param {number} color @param {number} [alpha] @param {number} [ox] @param {number} [oy]
   */
  veilPath(pts, n, color, alpha = 1, ox = 0, oy = 0) {
    if (!(alpha > 0)) return this;
    const m = this._pieces(pts, n), C = this._cuts;
    for (let q = 0; q < m; q += 4) {
      const a = C[q], b = a + FX_PATH_STRIDE, k = C[q + 1], l = C[q + 2];
      const i = this._veilRec(FX_VEIL_PATH, pts[a] | 0, pts[a + 1] | 0, pts[b] | 0, pts[b + 1] | 0, color, alpha, ox, oy);      // whole px (thinning asks for them): a double handed on is boxed
      if (i < 0) continue;
      const f = this._f, dx = pts[b] - pts[a], dy = pts[b + 1] - pts[a + 1], dh = pts[b + 2] - pts[a + 2], du = pts[b + 3] - pts[a + 3], ds = pts[b + 4] - pts[a + 4];
      f[i] = pts[a] + dx * k; f[i + 1] = pts[a + 1] + dy * k; f[i + 2] = pts[a] + dx * l; f[i + 3] = pts[a + 1] + dy * l;
      f[i + 4] = pts[a + 4] + ds * k; f[i + 16] = pts[a + 4] + ds * l;
      f[i + 18] = pts[a + 2] + dh * k; f[i + 19] = pts[a + 2] + dh * l; f[i + 20] = pts[a + 3] + du * k; f[i + 21] = pts[a + 3] + du * l;
      f[i + 25] = C[q + 3];
    }
    return this;
  }

  /**
   * The pieces a line is drawn in, into _cuts; returns how many numbers of it are used. With a soft end the points are cut
   * where the fade of a run's two ends begins and stops: between the cuts it is straight, however finely the line was split.
   * @param {ArrayLike<number>} pts @param {number} n @returns {number}
   */
  _pieces(pts, n) {
    const S = FX_PATH_STRIDE, soft = this._vs[23];
    if (this._cuts.length < 12 * n) this._cuts = new Float64Array(24 * n);
    if (this._bends.length < 2 * n + 2) this._bends = new Float64Array(4 * n + 2);
    const C = this._cuts, R = this._bends;
    let m = 0, r = 2, way = 0;
    if (soft > 0) {
      R[0] = pts[0];
      for (let k = 0, a = 0; k + 1 < n; k++, a += S) {
        const dx = pts[a + S] - pts[a]; if (Math.abs(dx) < 1e-3) continue;
        const w = dx > 0 ? 1 : -1; if (way !== 0 && w !== way) { R[r] = pts[a]; r += 2; } way = w;
      }
      R[r] = pts[(n - 1) * S]; r += 2;
      for (let i = 0; i < r; i += 2) R[i + 1] = Math.max(1e-6, Math.min(soft, 0.5 * Math.min(i ? Math.abs(R[i] - R[i - 2]) : 1e12, i + 2 < r ? Math.abs(R[i + 2] - R[i]) : 1e12)));
      r = 0; way = 0;
    }
    for (let k = 0, a = 0; k + 1 < n; k++, a += S) {
      const x = pts[a], dx = pts[a + S] - x; if (Math.abs(dx) < 1e-3) continue;
      const w = dx > 0 ? 1 : -1; if (way !== 0 && w !== way) r += 2; way = w;
      if (!(pts[a + 4] > 0 || pts[a + S + 4] > 0) || (pts[a + 2] === 0 && pts[a + S + 2] === 0)) continue;
      if (!(soft > 0)) { C[m] = a; C[m + 1] = 0; C[m + 2] = 1; C[m + 3] = 0; m += 4; continue; }
      const xa = R[r], wa = R[r + 1], xb = R[r + 2], wb = R[r + 3], c0 = (xa + w * wa - x) / dx, c1 = (xb - w * wb - x) / dx;
      for (let f = 0, g = 1; f < 1; f = g) {
        g = 1; if (c0 > f + 1e-6 && c0 < g) g = c0; if (c1 > f + 1e-6 && c1 < g) g = c1;
        const p = x + dx * f, q = x + dx * g;
        const u = Math.round(4095 * Math.max(0, Math.min(1, (p - xa) * w / wa, (xb - p) * w / wb))), v = Math.round(4095 * Math.max(0, Math.min(1, (q - xa) * w / wa, (xb - q) * w / wb)));
        if (u > 0 || v > 0) { C[m] = a; C[m + 1] = f; C[m + 2] = g; C[m + 3] = 0; if (u < 4095 || v < 4095) C[m + 3] = u + 4096 * v; m += 4; }
      }
    }
    return m;
  }

  /** The number (from 1) of a set of tones in this frame's table. @param {ArrayLike<number>} t @returns {number} */
  _toneSet(t) {
    const n = Math.min(TONES, t.length), K = this._toneKeys, U = this._toneU;
    for (let s = 0; s < this._toneN; s++) {
      let k = U[s * TONES * 4 + 3] === n ? 0 : TONES + 1;
      while (k < n && K[s * TONES + k] === t[k]) k++;
      if (k === n) return s + 1;
    }
    if (this._toneN === TONE_SETS) {
      if (!this._toneSaid) { this._toneSaid = true; console.warn(`[fx] veilStyle tones: more than ${TONE_SETS} different sets in one frame; the ones past that take the last`); }
      return TONE_SETS;
    }
    const s = this._toneN++;
    for (let k = 0; k < n; k++) {
      const c = K[s * TONES + k] = t[k], o = (s * TONES + k) * 4;
      U[o] = ((c >> 16) & 255) / 255; U[o + 1] = ((c >> 8) & 255) / 255; U[o + 2] = (c & 255) / 255; U[o + 3] = n;
    }
    return s + 1;
  }

  _veilRec(type, a, b, c, d, color, alpha, ox, oy) {
    const v = this._vs, i = this._put(type, a, b, c, d, 0, color, alpha, ox, oy);
    if (i < 0) return i;
    const f = this._f;
    f[i + 4] = v[8]; f[i + 7] = oy + v[10] * 997;
    f[i + 10] = v[0]; f[i + 11] = v[1]; f[i + 12] = v[2] + 16 * (v[9] + 1024 * v[20]); f[i + 13] = v[15] > 0 ? Math.min(3.99, Math.max(0, v[3])) + 4 * v[15] : v[3];
    f[i + 14] = v[4]; f[i + 15] = v[5]; f[i + 16] = v[6]; f[i + 17] = v[7];
    f[i + 23] = v[13] < 0 ? v[13] - v[11] : v[13] + v[11]; f[i + 25] = v[12] !== v[12] && type !== FX_PLUME ? 0 : v[12];
    return i;
  }

  _veil(type, x, y, rx, ry, color, alpha, ox, oy) {
    if (!(alpha > 0) || !(rx > 0) || !(ry > 0)) return this;
    const i = this._veilRec(type, x, y, rx, ry, color, alpha, ox, oy), f = this._f, v = this._vs;
    if (i < 0) return this;
    f[i + 18] = v[14];
    if (v[16] > 0 && (v[17] < 2 || type === FX_VEIL_RECT)) {
      f[i + 19] = v[18]; f[i + 20] = v[19]; f[i + 21] = v[16] + 1024 * v[17];
      if (v[17] === 2) { f[i + 1] = v[18]; f[i + 3] = v[19]; f[i + 19] -= v[21]; f[i + 20] -= v[22]; }      // the line itself in place of the rect's rows
    }
    return this;
  }

  /**
   * Broken streak running from (x, y) (world px), `len` px long, `halfW` px half width at the root: the reflection
   * of a light or a lit edge in a surface. It hangs DOWN by default; streakStyle({ dir }) runs it up or sideways. seed picks the pattern, a new whole `phase` re-rolls
   * the breaks (step it a few times per second for a shimmer; cycle(t, T, n) based in a loop). Knobs: streakStyle().
   */
  streak(x, y, len, halfW, color, alpha = 1, seed = 0, phase = 0) {
    if (!(alpha > 0) || !(len > 0) || !(halfW > 0)) return this._miss();
    const i = this._put(FX_STREAK, x, y, len, halfW, this._ss[4], color, alpha, seed | 0, Math.floor(phase));
    if (i < 0) return this;
    const f = this._f, s = this._ss;
    f[i + 10] = s[0]; f[i + 11] = s[1]; f[i + 12] = s[2]; f[i + 13] = s[3] + 0.99 * s[5];
    if (s[6] > 0) { f[i + 7] = s[7]; f[i + 25] = s[6]; }
    return this;
  }

  /** Crisp filled triangle (world px). */
  tri(ax, ay, bx, by, cx, cy, color, alpha = 1) {
    if (alpha > 0) this._put(FX_TRI, ax, ay, bx, by, 0, color, alpha, cx, cy);
    return this;
  }

  /** Crisp convex quad, corners in order (either winding). */
  quad(x0, y0, x1, y1, x2, y2, x3, y3, color, alpha = 1) {
    if (alpha <= 0) return this;
    this._put(FX_TRI, x0, y0, x1, y1, 0, color, alpha, x2, y2);
    this._put(FX_TRI, x0, y0, x2, y2, 0, color, alpha, x3, y3);
    return this;
  }

  /**
   * Crisp polygon from flat points [x0, y0, x1, y1, …] as a fan around the first point: exact for convex polygons
   * (and any polygon star-shaped around its first point). No allocation.
   * @param {ArrayLike<number>} pts @param {number} color @param {number} [alpha] @param {number} [n] point count
   */
  poly(pts, color, alpha = 1, n = pts.length >> 1) {
    if (alpha <= 0 || n < 3) return this;
    const x0 = pts[0], y0 = pts[1];
    for (let k = 1; k + 1 < n; k++) this._put(FX_TRI, x0, y0, pts[k * 2], pts[k * 2 + 1], 0, color, alpha, pts[k * 2 + 2], pts[k * 2 + 3]);
    return this;
  }

  /** Tapered band from (x0, y0) width w0 to (x1, y1) width w1, both ends cut square to the axis. */
  band(x0, y0, x1, y1, w0, w1, color, alpha = 1) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.sqrt(dx * dx + dy * dy);
    if (alpha <= 0 || len < 1e-6) return this;
    const nx = -dy / len, ny = dx / len, h0 = w0 * 0.5, h1 = w1 * 0.5;
    return this.quad(x0 + nx * h0, y0 + ny * h0, x1 + nx * h1, y1 + ny * h1, x1 - nx * h1, y1 - ny * h1, x0 - nx * h0, y0 - ny * h0, color, alpha);
  }

  /** Crisp ring: outer x radius r, `width` px wide; squash = ry / rx (1 = circle). width ≥ r fills the ellipse. */
  ring(x, y, r, width, color, alpha = 1, squash = 1) {
    if (!(alpha > 0 && r > 0 && width > 0)) return this._miss();
    this._put(FX_RING, x, y, r, width, 0, color, alpha, squash > 0 ? squash : 1, 0);
    return this;
  }

  /**
   * A 4-point glint at the px (x, y): a `core` × `core` square (1 or 2 px) and four arms as wide, r px long, the
   * inner half at alpha and the outer half at alpha / 2 (two flat levels: reads at 1×, survives the snap). Use blend
   * 'add' with gain > 1 so it blooms. r < 1 draws the core only.
   * @param {number} x @param {number} y @param {number} r @param {number} color @param {number} [alpha] @param {number} [core]
   */
  star(x, y, r, color, alpha = 1, core = 1) {
    if (!(alpha > 0)) return this._miss();
    const thin = this._thin, extra = this._extra;
    if (thin > 0) {                                     // one mark: its nine parts stay or go together
      if (this._thinned(0) < 0) return this;
      this._thin = 0; this._extra = this._rampBit !== 0;
    }
    const cx = Math.floor(x), cy = Math.floor(y), c = core >= 2 ? 2 : 1, R = Math.max(0, Math.round(r));
    this.rect(cx, cy, c, c, color, alpha);
    if (R >= 1) {
      const a = Math.ceil(R / 2), b = R - a;
      this.rect(cx - a, cy, a, c, color, alpha).rect(cx + c, cy, a, c, color, alpha);
      this.rect(cx, cy - a, c, a, color, alpha).rect(cx, cy + c, c, a, color, alpha);
      if (b > 0) {
        const h = alpha * 0.5;
        this.rect(cx - R, cy, b, c, color, h).rect(cx + c + a, cy, b, c, color, h);
        this.rect(cx, cy - R, c, b, color, h).rect(cx, cy + c + a, c, b, color, h);
      }
    }
    this._thin = thin; this._extra = extra;
    return this;
  }

  /** Crisp filled ellipse. */
  ellipse(x, y, rx, ry, color, alpha = 1) {
    return rx > 0 && ry > 0 ? this.ring(x, y, rx, rx, color, alpha, ry / rx) : this._miss();
  }

  /** Soft radial glow: alpha · (1 - d/radius)^falloff. Use style({ blend: 'add' }) for light. */
  glow(x, y, radius, color, alpha = 1, falloff = 2) {
    if (!(radius > 0 && alpha > 0)) return this._miss();
    this._put(FX_GLOW, x, y, radius, falloff, 0, color, alpha);
    return this;
  }

  /** Crisp rectangle (a negative w or h runs the other way). */
  rect(x, y, w, h, color, alpha = 1) {
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    if (!(w > 0 && h > 0 && alpha > 0)) return this._miss();
    this._put(FX_RECT, x, y, x + w, y + h, 0, color, alpha);
    return this;
  }

  /** A line: width under 1.5 px is one px thin and unbroken (one px per step along its longer axis), wider has round ends. */
  line(x0, y0, x1, y1, width, color, alpha = 1) {
    if (alpha <= 0) return this._miss();
    if (width < 1.5) {
      const dx = x1 - x0, dy = y1 - y0;
      if ((Math.abs(dx) >= Math.abs(dy)) ? dx < 0 : dy < 0) { let t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; }
      this._put(FX_LINE, x0, y0, x1, y1, 0, color, alpha);
    } else {
      this._put(FX_LINE, x0, y0, x1, y1, width * 0.5, color, alpha);
    }
    return this;
  }

  /** Crisp disc; a radius under 0.75 px is one px. */
  circle(x, y, r, color, alpha = 1) {
    if (alpha <= 0) return this._miss();
    if (r < 0.75) return this.point(x, y, 1, color, alpha);
    this._put(FX_DISC, x, y, r, 0, 0, color, alpha);
    return this;
  }

  /** Pixel-snapped square of `size` px centred on (x, y) (size 1 = the pixel containing the point). */
  point(x, y, size, color, alpha = 1) {
    if (alpha <= 0) return this._miss();
    const s = size < 1 ? 1 : Math.round(size);
    const x0 = Math.floor(x - (s - 1) * 0.5), y0 = Math.floor(y - (s - 1) * 0.5);
    this._put(FX_RECT, x0, y0, x0 + s, y0 + s, 0, color, alpha);
    return this;
  }

  pixel(x, y, color, alpha = 1) { return this.point(x, y, 1, color, alpha); }

  /**
   * Many points in one call, from a typed array (a float handed to point() / circle() is a heap number
   * per argument at the call site — four per particle; reading them out of a Float32Array allocates nothing).
   * Records of FX_POINT_STRIDE (6) floats: x, y, size, colour (0xRRGGBB), alpha, kind — kind 0 = point(x, y, size),
   * kind 1 = circle(x, y, size / 2). The current style applies to all of them. Same pixels as the single calls.
   * @param {ArrayLike<number>} buf @param {number} n records
   */
  points(buf, n) {
    if (this._air && this.skipAir) return this;
    const flags = this._flags, gain = this._gain, extra = this._extra, run = this._run, first = run.n;
    for (let k = 0, o = 0; k < n; k++, o += FX_POINT_STRIDE) {
      const al = buf[o + 4];
      if (!(al > 0)) continue;
      const i = this._next(), f = this._f, u = this._u, sz = buf[o + 2];
      let type = FX_RECT;
      if (buf[o + 5] >= 0.5 && sz * 0.5 >= 0.75) {
        type = FX_DISC; f[i] = buf[o]; f[i + 1] = buf[o + 1]; f[i + 2] = sz * 0.5; f[i + 3] = 0;
      } else {
        const sq = buf[o + 5] >= 0.5 || sz < 1 ? 1 : Math.round(sz), h = (sq - 1) * 0.5;
        const x0 = Math.floor(buf[o] - h), y0 = Math.floor(buf[o + 1] - h);
        f[i] = x0; f[i + 1] = y0; f[i + 2] = x0 + sq; f[i + 3] = y0 + sq;
      }
      f[i + 4] = 0; f[i + 5] = gain; f[i + 6] = 0; f[i + 7] = 0;
      u[i + 8] = packColor(buf[o + 3] | 0, al);
      u[i + 9] = (flags | type) >>> 0;
      for (let k = 10; k < WORDS; k++) f[i + k] = 0;
      f[i + 22] = this._on; f[i + 24] = this._clear;
      if ((flags & 0x300) === 0x200) this._readsScene = true;
      if (extra) { run.n = first + k; this._hold(i, type); }       // (a record with alpha 0 keeps its number)
    }
    if (extra) run.n = first + n;
    return this;
  }

  /**
   * Many lines in one call, from a typed array: records of FX_LINE_STRIDE (7) floats: x0, y0, x1, y1, size (width, as
   * line()'s), colour (0xRRGGBB), alpha. The current style applies to all; with style({ thin }) each record is one mark.
   * Same px as the single calls, and like points() it allocates nothing.
   * @param {ArrayLike<number>} buf @param {number} n records @param {number} [start] index of the first record
   */
  lines(buf, n, start = 0) {
    if (this._air && this.skipAir) return this;
    const flags = this._flags, gain = this._gain, extra = this._extra, run = this._run, first = run.n;
    for (let k = 0, o = start * FX_LINE_STRIDE; k < n; k++, o += FX_LINE_STRIDE) {
      const al = buf[o + 6];
      if (!(al > 0)) continue;
      const w = buf[o + 4];
      let x0 = buf[o], y0 = buf[o + 1], x1 = buf[o + 2], y1 = buf[o + 3];
      if (w < 1.5) {                                    // as line(): the same px whichever end comes first
        const dx = x1 - x0, dy = y1 - y0;
        if ((Math.abs(dx) >= Math.abs(dy)) ? dx < 0 : dy < 0) { let t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; }
      }
      const i = this._next(), f = this._f, u = this._u;
      f[i] = x0; f[i + 1] = y0; f[i + 2] = x1; f[i + 3] = y1;
      f[i + 4] = w < 1.5 ? 0 : w * 0.5; f[i + 5] = gain; f[i + 6] = 0; f[i + 7] = 0;
      u[i + 8] = packColor(buf[o + 5] | 0, al);
      u[i + 9] = (flags | FX_LINE) >>> 0;
      for (let k = 10; k < WORDS; k++) f[i + k] = 0;
      f[i + 22] = this._on; f[i + 24] = this._clear;
      if ((flags & 0x300) === 0x200) this._readsScene = true;
      if (extra) { run.n = first + k; this._hold(i, FX_LINE); }
    }
    if (extra) run.n = first + n;
    return this;
  }

  /**
   * @param {WebGL2RenderingContext} gl
   * @param {{ width: number, height: number }} size BUF size
   */
  init(gl, size) {
    this._gl = gl; this._bufW = size.width; this._bufH = size.height;
    // (after a context restore these belong to the lost context: made again on first use)
    this._sceneCopy = null; this._heldProg = null; this._tag = null; this._tagFbo = null; this._tagOf = null; this.tagged = 0;
    this._prog = this._build(gl, false);
    this._dummy = createTexture(gl, { width: 1, height: 1, data: new Uint8Array(4) });
    this._vao = gl.createVertexArray();
    this._vbo = gl.createBuffer();
    gl.bindVertexArray(this._vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, STRIDE, 0); gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRIDE, 16); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, STRIDE, 32); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_BYTE, STRIDE, 36); gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, STRIDE, 40); gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, STRIDE, 56); gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, STRIDE, 72); gl.vertexAttribDivisor(6, 1);
    gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 4, gl.FLOAT, false, STRIDE, 88); gl.vertexAttribDivisor(7, 1);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  /** The program, or its second build for frames with held marks (fx.glsl.js FX_HELD). @param {WebGL2RenderingContext} gl @param {boolean} held */
  _build(gl, held) {
    const prog = held ? createProgram(gl, defined(FX_VS, 'FX_HELD'), defined(FX_FS, 'FX_HELD'), 'fx held') : createProgram(gl, FX_VS, FX_FS, 'fx');
    gl.useProgram(prog.program);
    gl.uniform1i(prog.loc.u_aux, 0);
    gl.uniform1i(prog.loc.u_sun, 1);
    gl.uniform1i(prog.loc.u_giTex, 2);
    gl.uniform1i(prog.loc.u_darkMap, 3);
    gl.uniform1i(prog.loc.u_scene, 4);
    gl.uniform1i(prog.loc.u_mat, 5);
    gl.uniform1i(prog.loc.u_matTab, 6);
    gl.uniform2f(prog.loc.u_bufSize, this._bufW, this._bufH);
    gl.uniform2f(prog.loc.u_invBuf, 1 / this._bufW, 1 / this._bufH);
    return prog;
  }

  /** Compile the second program now (r.registerRamps calls it), so the first frame with a held mark has no hitch. */
  prepare() { if (this._gl && !this._heldProg) this._heldProg = this._build(this._gl, true); }

  /** The ramp tag the last flush() wrote (RG8, the size of its target; fx.glsl.js says what is in it), null when it wrote none. */
  get tagTex() { return this.tagged !== 0 || this._covered ? this._tag : null; }

  /**
   * Bind `target`'s colour with the tag beside it (a framebuffer of this pass, made on first use) and clear the tag.
   * @param {WebGL2RenderingContext} gl @param {import('../gl.js').Target} target
   */
  _bindTagged(gl, target) {
    if (this._tagOf !== target.tex[0]) {
      this._freeTag(gl);
      this._tag = createTexture(gl, { width: target.width, height: target.height, internalFormat: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE });
      this._tagFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this._tagFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex[0], 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this._tag, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('[fx] tag framebuffer incomplete: 0x' + status.toString(16));
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      this._tagOf = target.tex[0];
    } else gl.bindFramebuffer(gl.FRAMEBUFFER, this._tagFbo);
    gl.viewport(0, 0, target.width, target.height);
    gl.clearBufferfv(gl.COLOR, 1, NO_TAG);
  }

  /** @param {WebGL2RenderingContext} gl */
  _freeTag(gl) {
    if (this._tagFbo) gl.deleteFramebuffer(this._tagFbo);
    if (this._tag) gl.deleteTexture(this._tag);
    this._tagFbo = null; this._tag = null; this._tagOf = null;
  }

  /**
   * Draw everything queued into `target` (the hdr buffer) with premultiplied blending.
   * @param {import('../gl.js').Target} target
   * @param {{ gAux: WebGLTexture, sun: WebGLTexture, gi: WebGLTexture, dark?: { tex: WebGLTexture, u: Float32Array, rect: Float32Array } }} t
   * @param {any} E resolved environment (E.camI = integer camera)
   * @returns {number} instances drawn
   */
  flush(target, t, E) {
    const gl = this._gl, n = this.count, held = this._held || this.cover;
    this.lastCount = n; this.tagged = 0; this._covered = false;
    if (!gl || !this._prog || n === 0) return 0;
    if (held) this.prepare();
    const prog = held ? this._heldProg : this._prog;
    const scene = this._readsScene ? this._copyScene(gl, target) : null;
    if (held) { this._bindTagged(gl, target); this.tagged = this._used; this._covered = this.cover; } else target.bind();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.colorMask(true, true, true, false);
    gl.useProgram(prog.program);
    if (held) gl.uniform1i(prog.loc.u_cover, this.cover ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.gAux);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, t.sun);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, t.gi);
    gl.uniform2f(prog.loc.u_origin, E.camI[0] - 1, E.camI[1] - 1);
    gl.uniform2f(prog.loc.u_camF, E.camF[0], E.camF[1]);
    gl.uniform1f(prog.loc.u_floorZ, E.floor[0]);
    if (this._toneN > 0) gl.uniform4fv(prog.loc.u_tones, this._toneU);
    gl.uniform1i(prog.loc.u_partN, this.partCount);
    if (this.partCount > 0) {
      const a = this._parts, b = this._partU;
      for (let k = 0; k < this.partCount * 4; k += 4) { b[k] = a[k] - E.camI[0] + 1; b[k + 1] = a[k + 1] - E.camI[1] + 1; b[k + 2] = a[k + 2]; b[k + 3] = a[k + 3]; }
      gl.uniform4fv(prog.loc.u_part, b); gl.uniform1fv(prog.loc.u_partK, this._partK);
    }
    gl.uniform3fv(prog.loc.u_ambient, E.ambNear);
    gl.uniform3fv(prog.loc.u_sunColor, E.sunColor);
    // the constant light behind the play plane (composite.glsl.js: what a flat px there gets in the open)
    const face = E.sun[3], sun = E.farSun, gf = E.giFar;
    gl.uniform3fv(prog.loc.u_farNear, E.farAmbNear);
    gl.uniform3fv(prog.loc.u_farFar, E.farAmbFar);
    gl.uniform4fv(prog.loc.u_farBand, E.ambL);
    gl.uniform3f(prog.loc.u_farKey, sun[0] * face, sun[1] * face, sun[2] * face);
    gl.uniform4f(prog.loc.u_farGi, gf[0], gf[1], gf[2], E.gi[1] * 3);
    gl.uniform4fv(prog.loc.u_gi, E.gi);
    gl.uniform1f(prog.loc.u_giRange, /** @type {any} */ (t).giRange | 0);
    const dk = /** @type {any} */ (t).dark;
    if (dk && dk.tex) {
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, dk.tex);
      gl.uniform4fv(prog.loc.u_dark, dk.u);
      gl.uniform4fv(prog.loc.u_darkRect, dk.rect);
    } else gl.uniform4f(prog.loc.u_dark, 0, 0, 1, 0);
    // the frame copy (blend 'mix', shimmer, mirror, refract); otherwise a 1×1 stand-in so the unit never holds a texture this draw writes
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, scene || this._dummy);
    // materials (style onMat): gMat + the table; stand-ins (id 0: nothing reflects) when the renderer has none
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, /** @type {any} */ (t).gMat || this._dummy);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, /** @type {any} */ (t).matTab || this._dummy);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this._vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this._cap * STRIDE, gl.STREAM_DRAW);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._u, 0, n * WORDS);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.bindVertexArray(null);
    gl.colorMask(true, true, true, true);
    gl.disable(gl.BLEND);
    return n;
  }

  /**
   * Copy the frame (the hdr target before fx) into a texture of the same size and format: one blit per frame, only
   * when a queued record reads it. The copy target is made on first use.
   * @param {WebGL2RenderingContext} gl @param {import('../gl.js').Target} target
   * @returns {WebGLTexture}
   */
  _copyScene(gl, target) {
    let cp = this._sceneCopy;
    if (!cp || cp.width !== target.width || cp.height !== target.height) {
      if (cp) cp.dispose();
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      const type = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE);
      const bits = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_RED_SIZE);
      const fmt = type === gl.FLOAT
        ? (bits > 16 ? { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT } : { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT })
        : { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
      cp = this._sceneCopy = createTarget(gl, { width: target.width, height: target.height, attachments: [fmt] });
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, cp.fbo);
    gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return cp.tex[0];
  }

  dispose() {
    const gl = this._gl;
    if (!gl) return;
    if (this._sceneCopy) { this._sceneCopy.dispose(); this._sceneCopy = null; }
    if (this._dummy) { gl.deleteTexture(this._dummy); this._dummy = null; }
    this._freeTag(gl); this.tagged = 0;
    if (this._heldProg) { gl.deleteProgram(this._heldProg.program); this._heldProg = null; }
    if (this._prog) gl.deleteProgram(this._prog.program);
    if (this._vao) gl.deleteVertexArray(this._vao);
    if (this._vbo) gl.deleteBuffer(this._vbo);
    this._prog = null; this._vao = null; this._vbo = null; this._gl = null;
  }
}
