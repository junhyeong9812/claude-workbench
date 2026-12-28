// @ts-check
// Composite / shade pass → hdr (RGBA16F, or RGBA8 without float targets).
// The maths lives in shaders/composite.glsl.js (documented there, including how sky pixels, the framing band and the
// analytic point lights are treated).
//
// Inputs beyond the textures: the resolved environment E (renderer.js resolveEnv). The point-light term reads the
// frame's light list and the scene texture through E.ctx (the PassContext; set by resolveEnv when the renderer passes
// it) — without it the term is simply off.
//
//   * DARKNESS MAP: E.darkMap = { on, cols, rows, data, x, y, tile, version } is filled by renderer.setDarkMap(). The
//     R8 texture (LINEAR, clamped) lives HERE and is uploaded when `version` changed — so a context restore or a new
//     pass instance needs no call from outside. While it is on the pass uploads the UN-dimmed play-plane colours
//     (E.ambNear0 / ambFar0 / sunColor0) and the shader dims per pixel.
//   * breath: the analytic term of a 'point' light swells by ± env.lights.breath (a few per cent) over
//     env.lights.breathPeriod seconds, stepped at 10 Hz, phase from the light's world position. Only the composite sees
//     it: the GI scene and the bloom source stay steady (a flickering light that feeds the GI makes the surroundings
//     boil once palette-snapped).
//   * arrival: a 'point' light new to the view (just switched on) reaches full strength over env.lights.arrive ticks.
//     'spot' and 'tube' lights breathe, arrive and rank like 'point' lights.
//   * LIGHT SHAPE: what a light carries besides its place, colour and strength (renderer.addLight fills it, one record
//     per slot, setLightShape): the depth range `on`, a spot's axis, cone and cookie, a tube's half segment. The pass
//     packs it into u_ptExt.zw and u_ptShape:
//       all kinds   ext.z = on: near byte × 256 + far byte (0 = every depth), as the fx pass packs its `on`, + 65536 × the
//                   byte of the lamp's own depth z (0 = none)
//                   ext.y = scatter + 2 × front, or −1 − that for a soft light
//       spot (a 2)  ext.x = px from its glass back to the tip of the cone; ext.w = cookie kind | count << 3 | seed << 9 | edge × 2 << 17;
//                   shape = axis x, y, cos(half angle), cookie width × 255 × 4096 + phase × 4096
//       tube (a 3)  shape = half segment x, y (px), 1 / tubeSpan
//     A cookie the caller drew (cookie.rows) is kind 6 with its band of u_masks in place of the seed (maskBand).
//   * FLOOR (env.lights.floor): the scene is a floor seen from above at a slant and a px's depth byte its height over it.
//     Lights are packed at their foot, y + lift, with the lift in ext.w (not a spot's or a tube's); what throws the
//     shadows is the scene's caster mask (sun.js casterMap) besides the frame's own occluders.
//   * LAMPS ON THE LAYERS BEHIND (env.lamps, syncLamps): the same shader code run once per lamp in the px of its layer,
//     into a map the composite reads at the px's own place there. Nothing of it is done again while they stand still.

import { AIR_LAST, AIR_STEPS, airPower, airStrength, airTones } from '../air.js';
import { createProgram, createTarget, createTexture, hdrFormat, FULLSCREEN_VS } from '../gl.js';
import { COMPOSITE_FS, LAMP_MAP_FS, MASK_MAX, MAX_POINTS, MAX_AREAS, PANE_CRISP, PANE_FULL, PANE_HALF, PANE_TAP, TUBE_TAPS } from '../shaders/composite.glsl.js';
import { hdrFlags } from '../shaders/common.glsl.js';
import { MAX_CLS } from './gbuffer.js';
import { MAT_MAX, materialBytes, materialVersion } from '../material.js';
import { DEPTH, depthRange, zToByte } from '../depth.js';
import { discRadius, ownBounce, softRadius } from './extract.js';

export const COMPOSITE_MODE = Object.freeze({ normal: 0, fog: 1, light: 2, haze: 3 });

/** Analytic lights shown in FULL per view; the ones after them fade over POINT_FADE px of key (see gatherPoints). */
export const POINT_BUDGET = 12;
const POINT_FADE = 96, POINT_EDGE = 48, MAX_CAND = 64;
/** A 'point' light that is new to the view (just switched on) reaches its full strength over this many ticks (3–12
 *  reads as a light coming on, 0 is a pop); env.lights.arrive overrides it, 0 = at once. */
const POINT_ARRIVE = 9, MAX_TRACK = 48;
/** lamps a scene can have on its background layers (env.lamps) */
export const MAX_LAMPS = 32;

const srgbToLin = (/** @type {number} */ c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linToSrgb = (/** @type {number} */ c) => (c <= 0 ? 0 : c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** light kinds as the renderer stores them (renderer.addLight) */
export const LIGHT_KIND = Object.freeze({ plain: 0, point: 1, spark: 2, glow: 3, spot: 4, tube: 5, pane: 6 });
/** the name of each stored kind */
export const LIGHT_NAMES = Object.freeze(['plain', 'point', 'spark', 'glow', 'spot', 'tube', 'pane']);
/** The lamps: kinds that arrive over env.lights.arrive ticks and rank by distance alone. They breathe too, but for a pane's light, which comes from afar. @param {number} k */
const isLamp = (k) => k === 1 || k === 4 || k === 5 || k === 6;

/** spot cookies: kind → packed id, cells across the beam (`count`) and lit share of a cell (`width`) by default */
const COOKIES = /** @type {Readonly<Record<string, readonly [number, number, number]>>} */ (Object.freeze({
  bars: [1, 6, 0.5], grid: [2, 4, 0.8], rings: [3, 6, 0.5], leaves: [4, 7, 0.6], slots: [5, 7, 0.4],
}));
/** a cookie the caller drew: its id, one picture across the beam (its lit share is counted) */
const OWN = /** @type {const} */ ([6, 1, 1]);
/** different bitmaps in view at once (a spot past them shines without its own) */
const MASK_BANDS = 16;
/** a tube shorter than this (px) is a point light */
export const TUBE_MIN = 1;
const TURN = 2 * Math.PI, DIR_STEPS = 65536;
/** degrees in half a turn: the widest half angle of a spot */
export const HALF_TURN = 2 * 90;
const finite = (/** @type {any} */ v, /** @type {number} */ d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => (v < lo ? lo : v > hi ? hi : v);
/** v as a share of a whole turn, 0 ≤ share < 1, held to `n` steps: 0, 1 and 2 are the same value, bit for bit */
const wrap = (/** @type {number} */ v, /** @type {number} */ n) => { const s = Math.round((v - Math.floor(v)) * n); return (s >= n ? 0 : s) / n; };

/** falloff lengths from the strongest lamp to where the last step of its light in the air ends */
const AIR_END = Math.log(AIR_STEPS.power / AIR_LAST[1]);
/**
 * px a lamp reaches: its radius × lights.cutoff, which is made for the light on surfaces and dark there. What it shows in the air may go
 * further: to the end of its last step; smooth (lights.scatter.levels 0), with no last tone to end in, until it is too faint to see (e^−5.5).
 * @param {any} E @param {number} rad @param {number} scatter @param {boolean} keep keepsReach: the cut-off holds for its beam too
 */
export function lampReach(E, rad, scatter, keep) {
  const cut = rad * E.pt[2];
  if (keep || !(scatter > 0) || E.scat[1] > 0.5) return cut;
  const f = Math.max(1, rad * E.pt[1]);
  return Math.exp(-cut / f) <= (E.ptQ[0] < -0.5 ? E.ptT[2] : E.ptT[2] * E.ptQ[1]) ? Math.max(cut, E.scat[1] < 0 ? AIR_END * f + 2 * E.airK[3] + E.scat[2] : 5.5 * f) : cut;
}
/** how much of a light the air shows: what the light says, else (a point, a spot, a tube) what the air of the scene holds @param {any} E @param {any} l @param {any} sh its shape */
const airShare = (E, l, sh) => (!sh || l.kind === 6 ? 0 : sh.scatter >= 0 ? sh.scatter : isLamp(l.kind) && !l.soft ? E.airShow : 0);
/** (a soft light and a tube end by rules of their own; rings and a picture are laid out in reaches) @param {any} l @param {number} kind @param {any} sh */
const keepsReach = (l, kind, sh) => !!l.soft || kind === 5 || (kind === 4 && !!sh && ((sh.cookie & 7) === 3 || (sh.cookie & 7) === 6));

/** px from the glass of a wide spot back to the tip of its cone (a half angle past 80° has none). @param {number} width px across at the source @param {number} ca cosine of the half angle */
export const spotBack = (width, ca) => (width > 0 && ca > 0.17 ? 0.5 * Math.min(512, width) * ca / Math.sqrt(1 - ca * ca) : 0);

/** What a light record carries besides place, colour and strength; the renderer makes one per slot (allocated once). */
export const createLightShape = () => ({ on: 0, z: 0, land: true, scatter: 0, front: 0, back: 0, lift: 0, dx: 0, dy: 1, share: 0, ca: 1, cookie: 0, detail: 0, hx: 0, hy: 0, mx: 0, my: 0,
  mask: /** @type {CookieMask | null} */ (null), lit: 1, from: 0, to: 0, far: 0, ux: 0, uy: 0, vx: 0, vy: 0, b0: 0, bu: 0, bv: 0, side: 0, row: 0 });

/** a caller's cookie bitmap: w × h chars, two bytes each (what it lets through, the most of its column), lit = the share it lets through
 * @typedef {{ w: number, h: number, data: Uint8Array, lit: number, id: number }} CookieMask */
/** the bitmaps read so far, by the caller's own array (null: not a bitmap) @type {WeakMap<object, CookieMask | null>} */
const masks = new WeakMap();
/**
 * The bitmap of a cookie's `rows`, read once per array. @param {any} rows @returns {CookieMask | null}
 */
function maskOf(rows) {
  if (!Array.isArray(rows)) { warnRows(); return null; }
  let m = masks.get(rows);
  if (m !== undefined) return m;
  const h = rows.length, w = rows.reduce((a, s) => Math.max(a, typeof s === 'string' ? s.length : MASK_MAX + 1), 0);
  if (h < 1 || h > MASK_MAX || w < 1 || w > MASK_MAX) { warnRows(); masks.set(rows, null); return null; }
  const data = new Uint8Array(w * h * 2);
  let lit = 0;
  for (let x = 0; x < w; x++) {
    let top = 0;
    for (let y = 0; y < h; y++) { const v = rows[y][x] === '#' ? 255 : rows[y][x] === '+' ? 128 : 0; data[(y * w + x) * 2] = v; if (v > top) top = v; lit += v; }
    for (let y = 0; y < h; y++) data[(y * w + x) * 2 + 1] = top;
  }
  m = { w, h, data, lit: lit / (w * h * 255), id: ++maskCount };
  masks.set(rows, m);
  return m;
}
let rowsSaid = false, maskCount = 0;
function warnRows() {
  if (rowsSaid) return;
  rowsSaid = true;
  console.warn(`[renderer] addLight: a cookie's rows are 1 … ${MASK_MAX} strings of 1 … ${MASK_MAX} chars ('#' lit, '+' half, else dark): the spot shines without one.`);
}

/**
 * Read the shape options of an addLight call into a slot's record (numbers only, so nothing is allocated).
 *   on      [z0, z1] in either order → near byte × 256 + far byte (0 = every depth)
 *   z       the depth the lamp stands at → its byte (0 = none given; not on a floor)
 *   land    false (or 0): it lights no surface and nothing by its bounce, only the air (scatter)
 *   lift    px the lamp hangs over the floor (env.lights.floor only)
 *   scatter 0 … 1: how much of it the air shows (0 = none; −1, left out: what the air of the scene holds, airShare)
 *   front   px round it that are its own housing, 0 … 255 (not on a floor)
 *   spot    dir (radians, 0 right, π / 2 down; held to 1 / 65536 turn, so dir and dir + 2π are the same light) → axis
 *           dx, dy; angle (half angle in degrees, 1 … 180) → share of the round it lights, ca = its cosine; edge (px of
 *           the half-lit rim, 0 … 31), cookie (rows: mask, its lit share lit, from … to = the px its rows span, far =
 *           the middle of a span, where its GI comes from; 0 = by the radius, extract.js SPOT_AHEAD)
 *   tube    x0, y0, x1, y1 (an end left out is x, y) → half segment hx, hy and middle mx, my
 *   pane    x, y (the corner its picture's lower left falls on), across, up (px from there to the lower right and to the upper left
 *           corner) → ux, uy, vx, vy and the middle mx, my, share and hx, hy (how much of it lands, and its middle from there); rows → mask, lit; blur (px: at the corner, more of it at the end of
 *           across, of up) → b0, bu, bv; below / above (a row of the picture: it lies on that side of it only) → side ±1, row (from
 *           the middle); dir (the way the light travels, as a spot's) → dx, dy
 * An unknown cookie kind gives no cookie and is named once on the console.
 * @param {ReturnType<typeof createLightShape>} sh @param {any} l @param {number} kind LIGHT_KIND
 */
export function setLightShape(sh, l, kind) {
  sh.on = depthRange(l.on); sh.z = l.z > 0 ? zToByte(l.z) : 0; sh.land = l.land !== false && l.land !== 0;
  sh.lift = Math.max(0, finite(l.lift, 0));
  sh.scatter = l.scatter === undefined || l.scatter === null ? -1 : clamp(finite(l.scatter, 0), 0, 1);
  sh.front = Math.round(clamp(finite(l.front, 0), 0, 255)); sh.back = 0;
  sh.dx = 0; sh.dy = 1; sh.share = 0; sh.ca = 1; sh.cookie = 0; sh.detail = 0; sh.hx = 0; sh.hy = 0;
  sh.mask = null; sh.lit = 1; sh.from = 0; sh.to = 0; sh.far = 0;
  if (kind === 4) {
    const t = wrap(finite(l.dir, Math.PI / 2) / TURN, DIR_STEPS) * TURN;
    sh.dx = Math.cos(t); sh.dy = Math.sin(t);
    sh.share = clamp(finite(l.angle, 25), 1, HALF_TURN) / HALF_TURN; sh.ca = Math.cos(sh.share * Math.PI);
    sh.back = spotBack(finite(l.width, 0), sh.ca);
    const edge = Math.round(clamp(finite(l.edge, 2), 0, 31) * 2), c = l.cookie;
    let pk = 0;
    if (c) {
      const m = c.rows ? maskOf(c.rows) : null, def = m ? OWN : !c.rows && Object.hasOwn(COOKIES, c.kind) ? COOKIES[c.kind] : null;
      if (def) {
        const n = Math.round(clamp(finite(c.count, def[1]), 1, 63)), seed = m ? 0 : Math.abs(Math.round(finite(c.seed, 1))) & 255;
        pk = def[0] | (n << 3) | (seed << 9);
        sh.detail = Math.round(clamp(m ? m.lit : finite(c.width, def[2]), 0, 1) * 255) * 4096 + Math.round(wrap(finite(c.phase, 0), 4096) * 4096);
      } else if (!c.rows) warnCookie(c.kind);
      if (m) {
        const s = c.span;
        let a = 0, b = 0;
        if (s) { a = +s[0]; b = Math.min(+s[1], 8191); a = a > 0 ? a : 0; }   // (NaN and an empty span: all of the beam)
        sh.mask = m; sh.lit = m.lit;
        if (b > a) { sh.from = a; sh.to = b; sh.far = (a + b) * 0.5; }
      }
    }
    sh.cookie = pk + edge * 131072;
  } else if (kind === 5) {
    // (x, y as plain numbers first: a light without them would box every coordinate)
    const x = finite(l.x, 0), y = finite(l.y, 0);
    const x0 = finite(l.x0, x), y0 = finite(l.y0, y), x1 = finite(l.x1, x), y1 = finite(l.y1, y);
    sh.hx = (x1 - x0) * 0.5; sh.hy = (y1 - y0) * 0.5; sh.mx = (x0 + x1) * 0.5; sh.my = (y0 + y1) * 0.5;
  } else if (kind === 6) {
    const u = l.across ?? NONE, v = l.up ?? NONE, b = l.blur ?? NONE, m = l.rows ? maskOf(l.rows) : null, t = wrap(finite(l.dir, Math.PI / 2) / TURN, 256) * TURN;
    sh.ux = finite(+u[0], 0); sh.uy = finite(+u[1], 0); sh.vx = finite(+v[0], 0); sh.vy = finite(+v[1], 0);
    sh.mx = finite(l.x, 0) + (sh.ux + sh.vx) * 0.5; sh.my = finite(l.y, 0) + (sh.uy + sh.vy) * 0.5;
    sh.b0 = finite(+b[0], 0); sh.bu = finite(+b[1], 0); sh.bv = finite(+b[2], 0);
    sh.side = l.below > -1e9 ? 1 : l.above > -1e9 ? -1 : 0; sh.row = sh.side > 0 ? l.below - sh.my : sh.side < 0 ? l.above - sh.my : 0;
    sh.dx = Math.cos(t); sh.dy = Math.sin(t); sh.share = 1;
    if (m) { sh.mask = m; sh.lit = m.lit; }
    if (sh.side !== 0) {
      // the part on its side of that row: how much of it, and where its middle is (hx, hy from the pane's), for its bounce
      let n = 0, x0 = 0, y0 = 0;
      for (let k = 0; k < 36; k++) { const p = ((k % 6) - 2.5) / 6, q = (Math.floor(k / 6) - 2.5) / 6, y1 = p * sh.uy + q * sh.vy; if ((y1 >= sh.row) === (sh.side > 0)) { n++; x0 += p * sh.ux + q * sh.vx; y0 += y1; } }
      sh.share = n / 36; if (n > 0) { sh.hx = x0 / n; sh.hy = y0 / n; }
    }
  }
}
const NONE = Object.freeze([0, 0, 0]);
/** px a pane's edges are soft at most @param {ReturnType<typeof createLightShape>} sh */
const paneBlur = (sh) => Math.max(sh.b0, sh.b0 + sh.bu, sh.b0 + sh.bv, sh.b0 + sh.bu + sh.bv, 0);
/** px² a pane's light covers, 0 = its two sides lie along each other @param {ReturnType<typeof createLightShape>} sh */
export const paneArea = (sh) => { const a = Math.abs(sh.ux * sh.vy - sh.uy * sh.vx); return a > 1e-6 ? a : 0; };
/** how far a pane's light reaches from its middle, half its long way across @param {ReturnType<typeof createLightShape>} sh */
export const paneRadius = (sh) => 0.5 * Math.max(Math.hypot(sh.ux + sh.vx, sh.uy + sh.vy), Math.hypot(sh.ux - sh.vx, sh.uy - sh.vy));
/**
 * What of a pane's light lies on a px: 1, 0.5 or 0, as the shader has it (composite.glsl.js paneLevel).
 * @param {ReturnType<typeof createLightShape>} sh a pane's shape @param {number} dx @param {number} dy px from its middle to the px (its centre)
 */
export function paneShare(sh, dx, dy) {
  const det = sh.ux * sh.vy - sh.uy * sh.vx;
  if (!(Math.abs(det) > 1e-6) || (sh.side > 0 && dy < sh.row) || (sh.side < 0 && dy >= sh.row)) return 0;
  const p = (dx * sh.vy - dy * sh.vx) / det + 0.5, q = (dy * sh.ux - dx * sh.uy) / det + 0.5, s = sh.b0 + sh.bu * p + sh.bv * q, m = sh.mask, D = Math.abs(det);
  const w = PANE_TAP * (s >= PANE_CRISP ? s : (Math.abs(sh.vx) + Math.abs(sh.vy)) / D * (m ? m.w : 1) > 1 || (Math.abs(sh.ux) + Math.abs(sh.uy)) / D * (m ? m.h : 1) > 1 ? 0.5 : 0) / det;
  let sum = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const a = p + w * (i * sh.vy - j * sh.vx), b = q + w * (j * sh.ux - i * sh.uy);
    if (a < 0 || b < 0 || a >= 1 || b >= 1) continue;
    sum += m ? m.data[(Math.min(m.h - 1, Math.floor((1 - b) * m.h)) * m.w + Math.floor(a * m.w)) * 2] / 255 : 1;
  }
  return sum > 9 * PANE_FULL ? 1 : sum > 9 * PANE_HALF ? 0.5 : 0;
}
/** @type {Set<string>} */ const badCookies = new Set();
/** @param {any} kind */
function warnCookie(kind) {
  const k = String(kind);
  if (badCookies.has(k)) return;
  badCookies.add(k);
  console.warn(`[renderer] addLight: no spot cookie "${k}" (${Object.keys(COOKIES).join(', ')}; your own: rows: ['.##.', '####']): the spot shines without one.`);
}

/**
 * How many px of a point light's core a tube's middle adds up to: ∫ value(e^(−|s| / falloff)) ds over the part of the
 * segment in reach, ÷ the core value, by the shader's own rule (TUBE_TAPS midpoint taps). The shader divides by it, so a
 * tube is as bright beside its middle as a point light of the same intensity at its core, whatever its length: a tube
 * that grows does not dim, and one as short as a point is that point.
 * @param {number} h half length (px) @param {number} f falloff length (px) @param {number} cut reach (px)
 * @param {ArrayLike<number>} T thresholds on u @param {ArrayLike<number>} V values at them @param {number} uMin the least u that lights
 */
export function tubeSpan(h, f, cut, T, V, uMin) {
  const q = Math.min(h, cut, f * Math.log(1 / uMin)), ds = (2 * q) / TUBE_TAPS;
  let s = 0;
  for (let k = 0; k < TUBE_TAPS; k++) {
    const u = Math.exp(-Math.abs((k + 0.5) * ds - q) / f);
    s += u >= T[0] ? V[0] : u >= T[1] ? V[1] + (V[0] - V[1]) * (u - T[1]) / (T[0] - T[1])
      : u >= T[2] ? V[2] + (V[1] - V[2]) * (u - T[2]) / (T[1] - T[2]) : V[2] * clamp((u - uMin) / Math.max(T[2] - uMin, 1e-4), 0, 1);
  }
  return (s * ds) / V[0];
}
/** A light the budget shows at less than this share is counted as dropped (stats.lightBudget) and named on the console. */
const DROP_W = 0.25;
/** Key offset of a light marked `important`: it sorts ahead of every other light, so the budget never fades it. */
const IMPORTANT_KEY = -8192;

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('../gl.js').GLCaps} caps
 * @param {{ width: number, height: number }} size   BUF size
 */
export function createCompositePass(gl, caps, size) {
  const W = size.width, H = size.height;
  const fmt = { ...hdrFormat(gl, caps), filter: gl.NEAREST };
  const target = createTarget(gl, { width: W, height: H, attachments: [fmt] });
  /** second HDR target for debug views, so the frame's hdr stays intact for capture() */
  const scratch = createTarget(gl, { width: W, height: H, attachments: [fmt] });
  const prog = createProgram(gl, FULLSCREEN_VS, hdrFlags(COMPOSITE_FS, caps), 'composite');
  const L = prog.loc;
  gl.useProgram(prog.program);
  gl.uniform1i(L.u_albedo, 0);
  gl.uniform1i(L.u_aux, 1);
  gl.uniform1i(L.u_sunTex, 2);
  gl.uniform1i(L.u_giTex, 3);
  gl.uniform1i(L.u_shaftsTex, 4);
  gl.uniform1i(L.u_giDir, 5);
  gl.uniform1i(L.u_scene, 6);
  gl.uniform1i(L.u_darkMap, 7);
  gl.uniform1i(L.u_mat, 8);
  gl.uniform1i(L.u_matTab, 9);
  gl.uniform1i(L.u_plan, 10);
  gl.uniform1i(L.u_masks, 11);
  gl.uniform1i(L.u_lampTex, 12);
  gl.uniform1i(L.u_still, 13);
  // the material table (gfx/material.js) as a MAT_MAX × 4 texture, re-uploaded when a row is added
  const matBytes = new Uint8Array(MAT_MAX * 16), matK = new Float32Array(4), unlitU = new Float32Array(4);
  const matTab = createTexture(gl, { width: MAT_MAX, height: 4, data: materialBytes(matBytes) });
  let matVer = materialVersion();
  const syncMaterials = () => {
    const v = materialVersion();
    if (v === matVer) return;
    matVer = v;
    gl.bindTexture(gl.TEXTURE_2D, matTab);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAT_MAX, 4, gl.RGBA, gl.UNSIGNED_BYTE, materialBytes(matBytes));
  };
  gl.uniform2f(L.u_invBuf, 1 / W, 1 / H);
  const gi4 = new Float32Array(4), fog2 = new Float32Array(4), frame = new Float32Array(4);
  const ptAir = new Float32Array(MAX_POINTS * 4), ptAir2 = new Float32Array(MAX_POINTS * 4);      // (packAir)
  const ptPos = new Float32Array(MAX_POINTS * 4), ptCol = new Float32Array(MAX_POINTS * 4), ptExt = new Float32Array(MAX_POINTS * 4), ptShape = new Float32Array(MAX_POINTS * 4), ptKey = new Float32Array(MAX_POINTS);
  // candidates of the frame before the soft budget (gatherPoints)
  const cKey = new Float32Array(MAX_CAND), cClaim = new Float32Array(MAX_CAND), cPos = new Float32Array(MAX_CAND * 4), cCol = new Float32Array(MAX_CAND * 4), cExt = new Float32Array(MAX_CAND * 4), cShape = new Float32Array(MAX_CAND * 4);
  // ARRIVAL of a 'point' light: lights the pass has seen, by world position, and how far each has come in (0..1).
  // Not reset by settle(): tools settle on every tick while they time a light coming on. A new env object (a new
  // scene, a tool's env patch) starts afresh: the lights of the first frame after it are simply there.
  const trX = new Float32Array(MAX_TRACK), trY = new Float32Array(MAX_TRACK), trV = new Float32Array(MAX_TRACK), trSeen = new Int32Array(MAX_TRACK).fill(-1e9);
  let trFrame = 0, trTime = NaN, /** @type {any} */ trEnv = null, trFresh = true;
  /**
   * How far the light at world (wx, wy) has come in. A light that stands still keeps its entry (within 2 px); one that
   * moves (a carried or swinging light) takes the nearest entry no other light has claimed this frame, within 24 px; a
   * light the pass has not seen starts at 0. exactOnly: the first of two passes over the lights — the lights that stand
   * claim their own entries before a new neighbour could take one.
   * @param {number} wx @param {number} wy @param {number} step share of the ramp this frame
   * @param {boolean} exactOnly @returns {number} 0..1, or −1 (exactOnly: no entry at this place)
   */
  function arrive(wx, wy, step, exactOnly) {
    let free = -1, old = 0, best = -1, bd = 576;
    for (let i = 0; i < MAX_TRACK; i++) {
      if (trFrame - trSeen[i] > 30) { if (free < 0) free = i; continue; }          // forgotten: off or long out of reach
      const dx = trX[i] - wx, dy = trY[i] - wy, d2 = dx * dx + dy * dy;
      if (d2 < 4) {
        if (trSeen[i] !== trFrame) { trV[i] = Math.min(1, trV[i] + step); trSeen[i] = trFrame; trX[i] = wx; trY[i] = wy; }
        return trV[i];
      }
      if (trSeen[i] !== trFrame && d2 < bd) { bd = d2; best = i; }
      if (trSeen[i] < trSeen[old]) old = i;
    }
    if (exactOnly) return -1;
    if (best >= 0) { trV[best] = Math.min(1, trV[best] + step); trSeen[best] = trFrame; trX[best] = wx; trY[best] = wy; return trV[best]; }
    // every entry is held by a light of THIS frame (more 'point' lights than MAX_TRACK): this one is simply there
    // (evicting the oldest entry would take it from another light of this frame, which would then never come on)
    if (free < 0 && trSeen[old] === trFrame) return 1;
    const k = free >= 0 ? free : old;
    trX[k] = wx; trY[k] = wy; trV[k] = trFresh || step >= 1 ? 1 : Math.min(1, step); trSeen[k] = trFrame;
    return trV[k];
  }
  /** analytic lights of the last frame: candidates in reach of the view, slots uploaded; `dropped` = lights shown at less
   *  than a quarter of their strength because the budget was full (their ctx.lights indices in droppedIdx[0 … dropped−1]), `overCap` =
   *  candidates past MAX_CAND that were not even considered */
  const pointStats = { candidates: 0, used: 0, budget: POINT_BUDGET, slots: MAX_POINTS, dropped: 0, droppedIdx: new Int16Array(MAX_CAND), overCap: 0, beams: 0 };
  const scatU = new Float32Array(4);
  const cIdx = new Int16Array(MAX_CAND), cEdge = new Float32Array(MAX_CAND);
  /** light keys already named on the console (a light is named once) */
  const warnedLights = new Set();
  const droppedW = new Float32Array(MAX_CAND);
  let dropSig = 0;
  /** @param {any} l */
  const lightKey = (l) => l.name || `${LIGHT_NAMES[l.kind] || 'plain'} at view ${Math.round(l.x - 1)},${Math.round(l.y - 1)}`;
  /** ONE console line for the lights the budget faded out this frame that were not named before. Allocates only when
   *  it writes. @param {any[]} lights @param {number} dropped @param {number} nc @param {number} budget */
  function warnDropped(lights, dropped, nc, budget) {
    if (warnedLights.size > 96) return;
    const names = [];
    let fresh = 0;
    // named lights first (the ones the scene's author cares about), then the rest
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < dropped; k++) {
      const l = lights[pointStats.droppedIdx[k]];
      if (!l.name !== (pass === 1)) continue;
      const key = lightKey(l);
      if (warnedLights.has(key)) continue;
      warnedLights.add(key); fresh++;
      if (names.length < 4) names.push(`"${key}" ${Math.round(droppedW[k] * 100)} %`);
    }
    if (fresh === 0) return;
    console.warn(`[renderer] light budget: ${nc} analytic lights reach the view and ${budget} are shown in full (env.lights.budget; ` +
      `important lights first, then nearest the view centre). Faded out: ${names.join(', ')}${fresh > names.length ? `, +${fresh - names.length} more` : ''}. ` +
      `Mark the light that must stay { important: true }, merge small lights (a string of lamps = a few lights), drop fills, ` +
      `or raise env.lights.budget (max ${MAX_POINTS}). stats.lightBudget lists them.`);
  }
  const ptV = new Float32Array(3), frz = new Float32Array(4), clsScroll0 = new Int32Array(MAX_CLS * 2), floorU = new Float32Array(4);
  const D_CLSZ = new Float32Array(MAX_CLS).fill(-10), D_CLSPAR = new Float32Array(MAX_CLS * 2).fill(1);
  const D_ZERO2 = new Float32Array(2), D_ONE2 = new Float32Array([1, 1]);
  // darkness map: R8, one texel per tile; `noDark` stands in while no map is set
  const R8 = { internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR };
  const noDark = createTexture(gl, { width: 1, height: 1, data: new Uint8Array([255]), ...R8 }), noSolid = createTexture(gl, { width: 1, height: 1, data: new Uint8Array(4) });
  /** @type {WebGLTexture|null} */ let darkTex = null;
  let darkW = 0, darkH = 0, darkVer = -1;
  const darkU = new Float32Array(4), darkRect = new Float32Array(4);
  /** @type {{ tex: WebGLTexture, u: Float32Array, rect: Float32Array }} */
  const darkOut = { tex: noDark, u: darkU, rect: darkRect };
  /** Upload E.darkMap when it changed; true while a map is usable. @param {any} E */
  function syncDarkMap(E) {
    const m = E.darkMap;
    if (!m || !m.on || !m.data || !(m.cols > 0 && m.rows > 0) || m.data.length < m.cols * m.rows) return false;
    if (m.version === darkVer && darkTex) return true;
    gl.activeTexture(gl.TEXTURE7);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (!darkTex || m.cols !== darkW || m.rows !== darkH) {
      if (darkTex) gl.deleteTexture(darkTex);
      darkTex = createTexture(gl, { width: m.cols, height: m.rows, data: m.data, ...R8 });
      darkW = m.cols; darkH = m.rows;
    } else {
      gl.bindTexture(gl.TEXTURE_2D, darkTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, darkW, darkH, gl.RED, gl.UNSIGNED_BYTE, m.data);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    darkVer = m.version;
    return true;
  }
  // the cookies callers drew, a band each, made when the first light with one comes into view: until then no texture and
  // no upload. A band keeps its bitmap until a new one needs the room (the one unused longest goes first)
  /** @type {WebGLTexture|null} */ let maskTex = null;
  const bandHead = new Uint8Array(6);
  const bands = Array.from({ length: MASK_BANDS }, () => ({ mask: /** @type {CookieMask | null} */ (null), from: 0, to: 0, used: -1 }));
  /** The band that holds a light's bitmap, −1 when this frame's lights hold them all. @param {ReturnType<typeof createLightShape>} sh */
  function maskBand(sh) {
    let old = 0;
    for (let i = 0; i < MASK_BANDS; i++) {
      const b = bands[i];
      if (b.mask === sh.mask && b.from === sh.from && b.to === sh.to) { b.used = trFrame; return i; }
      if (b.used < bands[old].used) old = i;
    }
    const b = bands[old], m = /** @type {CookieMask} */ (sh.mask), rg = { internalFormat: gl.RG8, format: gl.RG };
    if (b.used === trFrame) return -1;
    b.mask = m; b.from = sh.from; b.to = sh.to; b.used = trFrame;
    const from = Math.round(sh.from * 8), to = Math.round(sh.to * 8);
    bandHead[0] = m.w; bandHead[1] = m.h; bandHead[2] = from & 255; bandHead[3] = from >> 8; bandHead[4] = to & 255; bandHead[5] = to >> 8;
    gl.activeTexture(gl.TEXTURE11);
    if (maskTex) gl.bindTexture(gl.TEXTURE_2D, maskTex);
    else maskTex = createTexture(gl, { width: MASK_MAX, height: (MASK_MAX + 1) * MASK_BANDS, ...rg });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, old * (MASK_MAX + 1), 3, 1, rg.format, gl.UNSIGNED_BYTE, bandHead);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, old * (MASK_MAX + 1) + 1, m.w, m.h, rg.format, gl.UNSIGNED_BYTE, m.data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    return old;
  }
  const skyA = new Float32Array(4), skyB = new Float32Array(4), skyG = new Float32Array(4), skyP = new Float32Array(4), skyQ = new Float32Array(4);
  const beamBuf = new Float32Array(12), beamU = beamBuf;
  const beamA = beamBuf.subarray(0, 4), beamB = beamBuf.subarray(4, 8), beamC = beamBuf.subarray(8, 12);

  /** the numbers of the light pack() is given (an array: a fractional argument would be a heap number per call): x, y,
   *  strength now, radius now, the shader's kind marker, its share of light in the air */
  const pk = new Float64Array(6);
  /**
   * One analytic light (pk) into the four candidate arrays at offset o, as the shader reads them (u_ptPos … u_ptShape).
   * @param {number} o @param {any} E @param {any} l the light: aspect and soft are read here @param {number} kind LIGHT_KIND
   * @param {ReturnType<typeof createLightShape>|undefined} sh its shape record @param {ArrayLike<number>} lc its colour
   */
  function pack(o, E, l, kind, sh, lc) {
    const tint = E.ptTint, gain = pk[2], f = Math.max(1, pk[3] * E.pt[1]), asp = l.aspect, reach = lampReach(E, pk[3], pk[5], keepsReach(l, kind, sh));
    const air = Math.min(1.999, pk[5]) + (sh && E.floor[0] < 0.5 ? 2 * sh.front : 0);
    cPos[o] = pk[0]; cPos[o + 1] = pk[1]; cPos[o + 2] = f; cPos[o + 3] = reach;
    // shape: aspect (height / width of the pool) and soft (a flat-topped bell, no core)
    cExt[o] = asp > 0 ? asp : 1; cExt[o + 1] = l.soft ? -1 - air : air; cExt[o + 2] = sh ? sh.on + (E.floor[0] < 0.5 ? 65536 * sh.z : 0) : 0; cExt[o + 3] = 0;
    if (sh && !sh.land) cExt[o + 2] = -1 - cExt[o + 2];
    cShape[o] = 0; cShape[o + 1] = 0; cShape[o + 2] = 0; cShape[o + 3] = 0;
    if (sh && kind === 4) {
      cExt[o] = sh.back; cExt[o + 3] = sh.cookie;
      cShape[o] = sh.dx; cShape[o + 1] = sh.dy; cShape[o + 2] = sh.ca; cShape[o + 3] = sh.detail;
      if (sh.mask) { const b = maskBand(sh); cExt[o + 3] = b < 0 ? (sh.cookie >> 17) * 131072 : sh.cookie + b * 512; }
    } else if (sh && kind === 6) {
      // (a px → its place in the picture: the inverse of [across, up]; the row it ends at as ±(row + 8192), 0 = none)
      const det = sh.ux * sh.vy - sh.uy * sh.vx, k = Math.abs(det) > 1e-6 ? 1 / det : 0, turn = Math.round(Math.atan2(-sh.dy, -sh.dx) / TURN * 256) & 255;
      cPos[o] = pk[0] - (sh.ux + sh.vx) * 0.5; cPos[o + 1] = pk[1] - (sh.uy + sh.vy) * 0.5; cPos[o + 2] = sh.b0; cPos[o + 3] = sh.bu;
      cExt[o] = sh.bv; cExt[o + 1] = sh.side * (Math.round(pk[1] + sh.row) + 8192); cExt[o + 2] = sh.on + 65536 * turn; cExt[o + 3] = sh.mask ? maskBand(sh) : -1;
      cShape[o] = sh.vy * k; cShape[o + 1] = -sh.vx * k; cShape[o + 2] = -sh.uy * k; cShape[o + 3] = sh.ux * k;
    } else if (sh && kind === 5) {
      cExt[o] = 1; cExt[o + 1] = air;
      cShape[o] = sh.hx; cShape[o + 1] = sh.hy; cShape[o + 2] = 1 / tubeSpan(Math.sqrt(sh.hx * sh.hx + sh.hy * sh.hy), f, reach, E.ptT, E.ptV, E.ptQ[0] < -0.5 ? E.ptT[2] : E.ptT[2] * E.ptQ[1]);
    }
    cCol[o] = lc[0] * gain * tint[0]; cCol[o + 1] = lc[1] * gain * tint[1]; cCol[o + 2] = lc[2] * gain * tint[2]; cCol[o + 3] = pk[4];
  }

  /** the tones a colour has in the air, by the colour: held to 64 values a channel, even to the eye, so a flame's flicker finds them made @type {Map<number, Float64Array>} */
  const toneOf = new Map();
  /**
   * The tones of every lamp in use and how strong the air shows it (gfx/air.js), from what gatherPoints packed.
   * @param {number} n slots in use @param {number} gain lights.scatter.gain
   */
  function packAir(n, gain) {
    for (let i = 0; i < n; i++) {
      const o = i * 4, v = ptExt[o + 1], sf = v < -0.5 ? -1 - v : v, sc = sf - 2 * Math.floor(sf / 2), r = ptCol[o], g = ptCol[o + 1], b = ptCol[o + 2], top = Math.max(r, g, b);
      if (!(sc > 0 && top > 0) || ptCol[o + 3] > 3.5) { ptAir2[o + 2] = ptAir2[o + 3] = 0; continue; }
      const qr = Math.round(63 * Math.sqrt(r / top)), qg = Math.round(63 * Math.sqrt(g / top)), qb = Math.round(63 * Math.sqrt(b / top)), key = (qr << 12) | (qg << 6) | qb;
      let t = toneOf.get(key);
      if (!t) toneOf.set(key, (t = airTones((qr / 63) ** 2, (qg / 63) ** 2, (qb / 63) ** 2)));
      for (let c = 0; c < 4; c++) ptAir[o + c] = t[c];
      ptAir2[o] = t[4]; ptAir2[o + 1] = t[5]; ptAir2[o + 2] = airStrength((0.2126 * r + 0.7152 * g + 0.0722 * b) * sc * gain); ptAir2[o + 3] = airPower(ptAir2[o + 2]);
    }
  }

  /**
   * The frame's analytic lights ('point', 'spot' and 'tube' lights, sparks, 'glow' lights, pools of plain lights in the
   * dark) → the uniform arrays. Returns the slots in use.
   *
   * A SOFT budget instead of a hard cut. Every candidate has a key (px from the view centre − its radius; sparks before
   * 'point' lights before 'glow' lights before pools). POINT_BUDGET lights are shown in full; a light further down the
   * order is weighted  w = clamp(POINT_BUDGET − (soft count of the lights ahead of it), 0, 1), where a light counts as
   * "ahead" over a POINT_FADE px ramp of the key difference and a light that is entering the view claims its place over
   * the first half of its reach inside the cull border (at least POINT_EDGE px; it lights next to nothing there yet)
   * and with its own rising intensity. So no slot ever changes hands at full strength: the last pool fades out over
   * about 96 px of camera travel while the next one fades in. A light added with `important: true` sorts ahead of all of
   * them (it is never faded by the budget). A light the budget shows at under a quarter of its strength is counted in
   * pointStats.dropped and named once on the console.
   * @param {any} E @returns {number} slots in use
   */
  function gatherPoints(E) {
    const ctx = E.ctx, lights = ctx && ctx.lights, pt = E.pt;
    if (!lights || !ctx.scene || pt[0] <= 0) return 0;
    // breath of the 'point' lights: amplitude and the stepped clock (radians per world px of phase below)
    const bAmp = E.ptBreath[0], bT = E.ptBreath[1];
    const camX = E.camI[0], camY = E.camI[1];
    const pool = E.pool, onFloor = E.floor[0] > 0.5;
    const budget = pt[3] >= 1 ? Math.min(MAX_POINTS, pt[3]) : POINT_BUDGET;   // env.lights.budget
    // arrival clock: TICKS (1/60 s) since the last rendered frame — not frames: a tool that steps 150 ticks and renders
    // once must find the light fully there (0 for a second render of the same tick; time running backwards = afresh)
    const tNow = E.time[0], dtk = tNow > trTime ? (tNow - trTime) * 60 : tNow === trTime ? 0 : 1e6;
    const arriveN = E.ptArrive >= 0 ? E.ptArrive : POINT_ARRIVE, aStep = arriveN > 0 ? dtk / arriveN : 1;
    if (ctx.env !== trEnv) { trEnv = ctx.env; trFresh = true; trSeen.fill(-1e9); }
    trFrame++; trTime = tNow;
    for (let i = 0; i < lights.length; i++) { const l = lights[i]; if (isLamp(l.kind) && l.intensity > 0 && l.radius > 0) arrive(l.x + camX, l.y + camY, aStep, true); }
    ctx.pointRampFrame = ctx.frame;                          // l.ramp of this frame's lamps is valid (bloom.js)
    let nc = 0, over = 0, beams = 0;
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      if (!(l.intensity > 0) || !(l.radius > 0)) continue;
      if (l.kind === 0 && !(pool[0] > 0 && l.intensity >= pool[2] && l.radius >= 24)) continue;
      // shader kind marker in ptCol.a: 1 point, 1e-3 glow, 2 spot, 3 tube, 4 pane, < 0 spark, 0 pool
      let gain = l.intensity, rad = l.radius, mark = l.kind > 3 ? l.kind - 2 : 1, swell = 1;
      if (isLamp(l.kind)) {
        // a light that has just come on reaches full strength over POINT_ARRIVE ticks (smoothstep); bloom reads l.ramp
        const a = arrive(l.x + camX, l.y + camY, aStep, false), ar = a * a * (3 - 2 * a);
        /** @type {any} */ (l).ramp = ar; gain *= ar;
        if (bAmp > 0 && l.kind !== 6) { swell = 1 + bAmp * Math.sin(bT + (l.x + camX) * 0.731 + (l.y + camY) * 0.377); gain *= swell; }
      }
      if (l.kind === 2) {
        // a spark: the caller sets its intensity (a trace in a lit scene, about 1 in full darkness, more in a flash);
        // env.lights.spark.lit is the least share a lit scene keeps of it
        const sp = E.spark;
        gain = sp[0] * Math.min(1.6, Math.max(l.intensity, sp[2] * Math.min(1, l.intensity * 10)));
        if (!(gain > 0.004)) continue;
        rad = l.radius * sp[1]; mark = -1;
      } else if (l.kind === 3) {
        // 'glow': the point term in the light's own colour, whatever the scene's darkness (a glowing patch that must
        // light its ground); smooth, dithered falloff like a point light
        gain = l.intensity * E.glowL[0]; rad = l.radius * E.glowL[1]; mark = 1e-3;
        if (!(gain > 0.004)) continue;
      } else if (l.kind === 0) {
        // a plain light in a dark scene: a pool on the surfaces round it (pool[0] = k × darkness, resolveEnv)
        gain = pool[0] * Math.min(1.5, l.intensity); rad = l.radius * pool[1]; mark = 0;
        if (!(gain > 0.004)) continue;
      }
      const tube = l.kind === 5, pane = l.kind === 6, sh = /** @type {any} */ (l).shape, show = airShare(E, l, sh), reach = pane ? paneBlur(sh) + 1 : lampReach(E, rad, show, keepsReach(l, l.kind, sh));
      // (a tube reaches from its whole length, a pane covers what its picture does: ex, ey = its half extent; a tall pool reaches farther up and down)
      const ex = tube ? Math.abs(sh.hx) : pane ? (Math.abs(sh.ux) + Math.abs(sh.vx)) * 0.5 : 0, ey = tube ? Math.abs(sh.hy) : pane ? (Math.abs(sh.uy) + Math.abs(sh.vy)) * 0.5 : l.kind < 4 && l.aspect > 1 ? reach * (l.aspect - 1) : 0;
      if (l.x + ex < -reach || l.y + ey < -reach || l.x - ex > W + reach || l.y - ey > H + reach) continue;
      if (nc >= MAX_CAND) { over++; continue; }
      let dxc = l.x - W * 0.5, dyc = l.y - H * 0.5;
      if (tube) { const t = clamp(-(dxc * sh.hx + dyc * sh.hy) / (sh.hx * sh.hx + sh.hy * sh.hy), -1, 1); dxc += sh.hx * t; dyc += sh.hy * t; }
      // order: important lights first, then sparks, then the lamps (point, spot, tube), then 'glow' lights, pools last
      cKey[nc] = Math.sqrt(dxc * dxc + dyc * dyc) - rad + (l.kind === 2 ? -4096 : l.kind === 3 ? 2048 : l.kind === 0 ? 4096 : 0) + (l.important ? IMPORTANT_KEY : 0);
      cIdx[nc] = i;
      // how much of a place this light claims: 0 on the cull border (it lights no pixel of the view there), 1 from
      // half its reach inside it; a light that is coming on claims with its rising intensity. (A spot claims as a point
      // light does, wherever it points: a beam that sweeps past the view must not make the other lamps swell and fade)
      const inX = Math.min(l.x + ex + reach, W + reach - (l.x - ex)), inY = Math.min(l.y + ey + reach, H + reach - (l.y - ey));
      cEdge[nc] = Math.min(1, Math.min(inX, inY) / Math.max(POINT_EDGE, reach * 0.5));
      cClaim[nc] = cEdge[nc] * (isLamp(l.kind) ? Math.min(1, l.intensity * 2) : 1);
      // colour: env.lights.color when the scene fixes one, else the light's own
      // (a POOL keeps its light's own colour unless env.lights.pool.own is false)
      const lc = E.ptColor[3] > 0.5 && (isLamp(l.kind) || l.kind === 2 || (l.kind === 0 && !(pool[3] > 0.5))) ? E.ptColor : l.color;
      // (the light in the air does not breathe with the lamp: its flat tones would all turn at once)
      pk[0] = l.x; pk[1] = l.y; pk[2] = gain; pk[3] = rad; pk[4] = mark; pk[5] = show / swell;
      if (pk[5] > 0) beams++;
      pack(nc * 4, E, l, l.kind, sh, lc);
      if (onFloor && sh && !pane) {
        cPos[nc * 4 + 1] += sh.lift;
        if (l.kind < 4) {
          // (gain holds a spark's or a glow's own strength factor, which the bounce never had)
          cExt[nc * 4 + 3] = sh.lift;
          cShape[nc * 4] = ownBounce(E, l) ? (l.gi ?? 1) * E.lampGain * l.radius / Math.PI * (l.kind === 1 ? 1 : l.intensity / gain) : 0;
          cShape[nc * 4 + 1] = l.soft ? softRadius(l.radius) : discRadius(l.radius);
        }
      }
      nc++;
    }
    const soft = nc > budget;
    let n = 0, dropped = 0;
    for (let i = 0; i < nc; i++) {
      let w = 1;
      const key = cKey[i];
      if (soft) {
        let ahead = 0;
        for (let k = 0; k < nc; k++) {
          if (k === i) continue;
          const s = (key - cKey[k]) * (1 / POINT_FADE) + 0.5;
          if (s > 0) ahead += cClaim[k] * (s < 1 ? s : 1);
        }
        w = budget - ahead;
        // a light in the middle of the view that the budget fades: counted, named once (a light at the cull border
        // that only fades in or out of the view is the budget working, not a loss)
        if (w < DROP_W && cEdge[i] >= 1) { droppedW[dropped] = Math.max(0, w); pointStats.droppedIdx[dropped++] = cIdx[i]; }
        if (!(w > 0.004)) continue;
        if (w > 1) w = 1;
      }
      let j = n < MAX_POINTS ? n : MAX_POINTS - 1;
      if (n >= MAX_POINTS && key >= ptKey[j]) {
        if (!(soft && w < DROP_W)) { droppedW[dropped] = 0; pointStats.droppedIdx[dropped++] = cIdx[i]; }
        continue;
      }
      while (j > 0 && ptKey[j - 1] > key) {                // insertion sort, nearest first
        ptKey[j] = ptKey[j - 1];
        for (let c = 0; c < 4; c++) { ptPos[j * 4 + c] = ptPos[(j - 1) * 4 + c]; ptCol[j * 4 + c] = ptCol[(j - 1) * 4 + c]; ptExt[j * 4 + c] = ptExt[(j - 1) * 4 + c]; ptShape[j * 4 + c] = ptShape[(j - 1) * 4 + c]; }
        j--;
      }
      ptKey[j] = key;
      const o = j * 4, s = i * 4;
      ptPos[o] = cPos[s]; ptPos[o + 1] = cPos[s + 1]; ptPos[o + 2] = cPos[s + 2]; ptPos[o + 3] = cPos[s + 3];
      ptCol[o] = cCol[s] * w; ptCol[o + 1] = cCol[s + 1] * w; ptCol[o + 2] = cCol[s + 2] * w; ptCol[o + 3] = cCol[s + 3];
      ptExt[o] = cExt[s]; ptExt[o + 1] = cExt[s + 1]; ptExt[o + 2] = cExt[s + 2]; ptExt[o + 3] = cExt[s + 3];
      ptShape[o] = cShape[s]; ptShape[o + 1] = cShape[s + 1]; ptShape[o + 2] = cShape[s + 2]; ptShape[o + 3] = cShape[s + 3];
      if (n < MAX_POINTS) n++;
    }
    trFresh = false;
    pointStats.candidates = nc; pointStats.used = n; pointStats.dropped = dropped; pointStats.overCap = over; pointStats.beams = beams;
    // names only when the set of faded lights changed (no strings built per frame while it holds)
    let h = 0;
    for (let k = 0; k < dropped; k++) { const l = lights[pointStats.droppedIdx[k]]; h = Math.imul(h ^ (pointStats.droppedIdx[k] + 1), 16777619); h = Math.imul(h ^ Math.round(l.x), 16777619); h = Math.imul(h ^ Math.round(l.y), 16777619); }
    if (dropped > 0 && h !== dropSig) warnDropped(lights, dropped, nc, budget);
    dropSig = h;
    if (over > 0 && !warnedLights.has('#over')) {
      warnedLights.add('#over');
      console.warn(`[renderer] light budget: more than ${MAX_CAND} analytic lights reach the view; ${over} were ignored this frame. Merge small lights (a string of lamps = a few lights, not one each).`);
    }
    return n;
  }

  /** env.lights as the lamps' shader code reads it (composite.glsl.js LAMPS). @param {Record<string, WebGLUniformLocation>} P @param {any} E */
  function lampSettings(P, E) {
    const lv = E.ptV, k = E.pt[0];                       // step values × k
    ptV[0] = lv[0] * k; ptV[1] = lv[1] * k; ptV[2] = lv[2] * k;
    gl.uniform3fv(P.u_ptT, E.ptT); gl.uniform3fv(P.u_ptV, ptV); gl.uniform4fv(P.u_ptOpt, E.ptOpt); gl.uniform4fv(P.u_ptQ, E.ptQ);
    gl.uniform3fv(P.u_ptNear, E.ptNear); gl.uniform2fv(P.u_ptN, E.ptN); gl.uniform4fv(P.u_ptDith, E.ptDith); gl.uniform4fv(P.u_ptW, E.ptW);
  }

  // ---- env.lamps: lamps that stand on a BACKGROUND LAYER ------------------------------------------------------------
  // What such a lamp gives a px depends on the layer's own px and on nothing else, neither camera nor clock, so it is
  // worked out once, in the layer's px, by the shader code of the lamps on the play plane (LAMP_MAP_FS), and the composite
  // looks it up: the light lies on the layer like paint. One HDR map with a band per lit layer. It is made again when a
  // lamp, a setting of env.lights or the px of a lit layer change.
  /** two maps, for the two environments of a spread. used: when it was last looked up @type {Array<{ sig: number, used: number, on: boolean, target: import('../gl.js').Target|null, band: Float32Array }>} */
  const lampMaps = [0, 1].map(() => ({ sig: 0, used: 0, on: false, target: null, band: new Float32Array(MAX_CLS * 4) }));
  /** the map of the frame being drawn */ let lampMap = /** @type {typeof lampMaps[0]|null} */ (null);
  let lampClock = 0;
  /** what the RGBA8 fallback holds of the light (it stops at 1) */
  const lampScale = fmt.internalFormat === gl.RGBA8 ? 0.25 : 1;
  /** @type {import('../gl.js').Program|null} */ let lampProg = null;
  const lampShape = createLightShape(), lampClear = new Float32Array(4), sigF = new Float32Array(1), sigI = new Int32Array(sigF.buffer);
  /** the bitmap of the lamp packLamp() read last @type {CookieMask | null} */ let lampMask = null;
  const packed = [cPos, cCol, cExt, cShape].map((a) => new Int32Array(a.buffer, 0, 4));
  const WHITE3 = new Float32Array([1, 1, 1]);
  /** the resolved settings the map is made with (what pack() reads is in the packed lamps) */
  const LAMP_SET = ['pt', 'ptT', 'ptV', 'ptOpt', 'ptN', 'ptQ', 'ptNear', 'ptDith', 'ptW'];
  /** lamps in the maps, and how often one was worked out: count, bakes, ms the last one took to submit */
  const lampStats = { count: 0, bakes: 0, ms: 0 };
  const lampSaid = new Set();
  /** @param {string} text */
  const lampSay = (text) => { if (lampSaid.size < 24 && !lampSaid.has(text)) { lampSaid.add(text); console.warn(`[renderer] env.lamps: ${text}`); } };

  /** Lamp l of env.lamps into slot 0 of the candidate arrays. draw: a bitmap of its own gets its band (maskBand)
   *  @param {any} E @param {any} l @param {boolean} [draw] @returns {boolean} false: it gives no light */
  function packLamp(E, l, draw = false) {
    const kind = l.kind === 'spot' ? 4 : l.kind === 'tube' ? 5 : 1;
    setLightShape(lampShape, l, kind);
    pk[0] = kind === 5 ? lampShape.mx : finite(l.x, 0); pk[1] = kind === 5 ? lampShape.my : finite(l.y, 0);
    pk[2] = finite(l.intensity, 1); pk[3] = finite(l.radius, 64); pk[5] = 0;
    if (!(pk[2] > 0 && pk[3] > 0)) return false;
    const dot = kind === 5 && lampShape.hx * lampShape.hx + lampShape.hy * lampShape.hy < 0.25 * TUBE_MIN * TUBE_MIN;
    pk[4] = kind === 4 ? 2 : kind === 5 && !dot ? 3 : 1;
    lampMask = lampShape.mask;
    if (!draw) lampShape.mask = null;
    pack(0, E, l, dot ? 1 : kind, lampShape, E.ptColor[3] > 0.5 ? E.ptColor : l.color ?? WHITE3);
    return true;
  }

  /** px the lamp in slot 0 reaches up and down: a tube from its whole length, a point as far as its pool is tall */
  const lampTall = () => (cCol[3] > 2.5 ? cPos[3] + Math.abs(cShape[1]) : cCol[3] > 1.5 ? cPos[3] : cPos[3] * Math.max(1, cExt[0]));

  /**
   * Find or make the map of this frame's env.lamps. Call before render().
   * @param {any} E resolved environment @param {any[]|null|undefined} lamps @param {ReturnType<typeof import('./gbuffer.js').createGBufferPass>} gb
   */
  function syncLamps(E, lamps, gb) {
    lampMap = null;
    if (!lamps || !lamps.length || !(E.pt[0] > 0)) return;
    const n = Math.min(lamps.length, MAX_LAMPS);
    let h = Math.imul(0x811c9dc5 ^ gb.classes.epoch, 16777619);
    for (let i = 0; i < LAMP_SET.length; i++) { const v = E[LAMP_SET[i]]; for (let k = 0; k < v.length; k++) { sigF[0] = v[k]; h = Math.imul(h ^ sigI[0], 16777619); } }
    sigF[0] = E.misc[1]; h = Math.imul(h ^ sigI[0], 16777619); h = Math.imul(h ^ (E.far2[0] > 0.5 ? 2 : 1), 16777619);
    for (let i = 0; i < n; i++) {
      const p = gb.planeOf(lamps[i].plane);
      if (!p || !packLamp(E, lamps[i])) { h = Math.imul(h ^ 3, 16777619); continue; }
      h = Math.imul(h ^ p.rev, 16777619);
      for (let a = 0; a < 4; a++) for (let k = 0; k < 4; k++) h = Math.imul(h ^ packed[a][k], 16777619);
      if (lampMask) { h = Math.imul(h ^ lampMask.id, 16777619); sigF[0] = lampShape.from; h = Math.imul(h ^ sigI[0], 16777619); sigF[0] = lampShape.to; h = Math.imul(h ^ sigI[0], 16777619); }
    }
    h = (h & 0x3fffffff) | 1;
    lampClock++;
    const a = lampMaps[0], b = lampMaps[1], m = a.sig === h ? a : b.sig === h ? b : a.used <= b.used ? a : b;
    if (m.sig !== h) { bakeLamps(E, lamps, n, gb, m); m.sig = h; }
    m.used = lampClock;
    if (m.on) lampMap = m;
  }

  /** @param {any} E @param {any[]} lamps @param {number} n @param {ReturnType<typeof import('./gbuffer.js').createGBufferPass>} gb @param {typeof lampMaps[0]} m */
  function bakeLamps(E, lamps, n, gb, m) {
    const t0 = performance.now(), max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    /** the lit layers: the texels of each its lamps can reach, and those lamps
     *  @type {Array<{ p: import('./gbuffer.js').GpuLayer, ci: number, x0: number, y0: number, x1: number, y1: number, row: number, list: number[] }>} */
    const planes = [];
    if (lamps.length > n) lampSay(`${lamps.length} lamps, and a scene can have ${n}: the others are left out.`);
    for (let i = 0; i < n; i++) {
      const l = lamps[i], p = gb.planeOf(l.plane);
      if (!p) { lampSay(`no layer is called "${l.plane}" (${gb.layerNames().join(', ')}): lamp ${l.name || i} is left out.`); continue; }
      if (!(p.z > DEPTH.behind) || p.z >= DEPTH.skyZ) { lampSay(`"${p.name}" ${p.z >= DEPTH.skyZ ? 'is the sky, which takes no light' : 'is not behind the play plane, where renderer.addLight() puts the lamps'}: lamp ${l.name || i} is left out.`); continue; }
      if (!packLamp(E, l)) continue;
      const x = cPos[0] - p.x, y = cPos[1] - p.y, rx = cPos[3] + (cCol[3] > 2.5 ? Math.abs(cShape[0]) : 0), ry = lampTall();
      const x0 = Math.max(0, Math.floor(x - rx)), y0 = Math.max(0, Math.floor(y - ry)), x1 = Math.min(p.w, Math.ceil(x + rx)), y1 = Math.min(p.h, Math.ceil(y + ry));
      if (x1 <= x0 || y1 <= y0) continue;
      const q = planes.find((v) => v.p === p), ci = gb.classOf(p);
      if (q) { q.x0 = Math.min(q.x0, x0); q.y0 = Math.min(q.y0, y0); q.x1 = Math.max(q.x1, x1); q.y1 = Math.max(q.y1, y1); q.list.push(i); continue; }
      if (ci === gb.classes.world && (p.px !== 1 || p.py !== 1)) { lampSay(`more parallax layers than the engine keeps apart: no lamp on "${p.name}".`); continue; }
      const twin = planes.find((v) => v.ci === ci);
      if (twin) { lampSay(`"${p.name}" and "${twin.p.name}" scroll as one: only "${twin.p.name}" has lamps. Give one of them a parallax or a z of its own.`); continue; }
      planes.push({ p, ci, x0, y0, x1, y1, row: 0, list: [i] });
    }
    m.band.fill(0); m.on = false; lampStats.count = 0;
    let w = 0, h = 0, rows = 0;
    for (const q of planes) {
      if (q.x1 - q.x0 > max || h + q.y1 - q.y0 > max) { lampSay(`the lamps of "${q.p.name}" reach over more px than one texture holds (${max}): some of it stays dark.`); q.x1 = Math.min(q.x1, q.x0 + max); q.y1 = Math.min(q.y1, q.y0 + max - h); }
      q.row = h; h += q.y1 - q.y0;
      w = Math.max(w, q.x1 - q.x0); rows = Math.max(rows, q.y1 - q.y0);
    }
    if (!(w > 0 && rows > 0)) return;
    if (!m.target || m.target.width !== w || m.target.height !== h) { if (m.target) m.target.dispose(); m.target = createTarget(gl, { width: w, height: h, attachments: [fmt] }); }
    if (!lampProg) {
      lampProg = createProgram(gl, FULLSCREEN_VS, LAMP_MAP_FS, 'lamps');
      gl.useProgram(lampProg.program);
      gl.uniform1i(lampProg.loc.u_aux, 1); gl.uniform1i(lampProg.loc.u_scene, 6); gl.uniform1i(lampProg.loc.u_plan, 10); gl.uniform1i(lampProg.loc.u_masks, 11);
      gl.uniform1i(lampProg.loc.u_ptCount, 1); gl.uniform1f(lampProg.loc.u_scale, lampScale);
    }
    const P = lampProg.loc, src = createTarget(gl, { width: w, height: rows, attachments: [{}, {}] });
    gl.useProgram(lampProg.program); lampSettings(P, E); gl.uniform4fv(P.u_misc, E.misc);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, noDark);
    for (const q of planes) {
      if (q.y1 <= q.y0) continue;
      gb.drawPlane(q.p, q.x0, q.y0, src);
      m.target.bind();
      gl.enable(gl.SCISSOR_TEST); gl.scissor(0, q.row, w, q.y1 - q.y0);
      lampClear[3] = q.p.z; gl.clearBufferfv(gl.COLOR, 0, lampClear);         // a: the depth this light is for
      gl.useProgram(lampProg.program);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, src.tex[1]);
      // (with sun.farShadow the occluder byte of a background px is baked shade: nothing on that layer stops a lamp)
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, E.far2[0] > 0.5 ? noSolid : src.tex[0]);
      gl.uniform4i(P.u_at, 0, q.row, q.x0, q.y0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (const i of q.list) {
        packLamp(E, lamps[i], true);
        gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, maskTex || noDark);
        cPos[0] -= q.p.x + q.x0; cPos[1] -= q.p.y + q.y0;
        const rx = cPos[3] + (cCol[3] > 2.5 ? Math.abs(cShape[0]) : 0), ry = lampTall();
        const x0 = Math.max(0, Math.floor(cPos[0] - rx)), y0 = Math.max(0, Math.floor(cPos[1] - ry)), x1 = Math.min(q.x1 - q.x0, Math.ceil(cPos[0] + rx)), y1 = Math.min(q.y1 - q.y0, Math.ceil(cPos[1] + ry));
        if (x1 <= x0 || y1 <= y0) continue;
        gl.scissor(x0, q.row + y0, x1 - x0, y1 - y0);
        gl.uniform4fv(P.u_ptPos, cPos, 0, 4); gl.uniform4fv(P.u_ptCol, cCol, 0, 4); gl.uniform4fv(P.u_ptExt, cExt, 0, 4); gl.uniform4fv(P.u_ptShape, cShape, 0, 4);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        lampStats.count++;
      }
      gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
      // (the px of a layer that scrolls as the play plane does are counted from the world's origin, not from the layer's)
      const o = q.ci * 4, world = q.ci === gb.classes.world;
      m.band[o] = q.x0 + (world ? q.p.x : 0); m.band[o + 1] = q.y0 + (world ? q.p.y : 0); m.band[o + 2] = q.row; m.band[o + 3] = q.y1 - q.y0;
    }
    src.dispose();
    m.on = true; lampStats.bakes++; lampStats.ms = performance.now() - t0;
  }

  return {
    target, scratch, pointStats, lampStats, syncLamps,
    get texture() { return target.tex[0]; },
    /** The darkness map as the last render() bound it (for the fx pass's lit primitives): texture + u_dark / u_darkRect. */
    get dark() { darkOut.tex = darkU[3] > 0.5 && darkTex ? darkTex : noDark; return darkOut; },
    /** the material table texture (MAT_MAX × 4), in step with gfx/material.js (the fx pass reads `reflect` from it) */
    get materials() { gl.activeTexture(gl.TEXTURE9); syncMaterials(); gl.activeTexture(gl.TEXTURE0); return matTab; },
    /**
     * @param {{ gAlbedo: WebGLTexture, gAux: WebGLTexture, sun: WebGLTexture, gi: WebGLTexture,
     *           giDir: WebGLTexture|null, shafts: WebGLTexture }} t   input textures
     * @param {any} E resolved environment (camera and time included)
     * @param {number} [mode] COMPOSITE_MODE
     * @param {import('../gl.js').Target} [out] defaults to the hdr target
     */
    render(t, E, mode = 0, out = target) {
      out.bind();
      gl.disable(gl.BLEND);
      gl.useProgram(prog.program);
      const nPts = gatherPoints(E);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.gAlbedo);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, t.gAux);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, t.sun);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, t.gi);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, t.shafts);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, t.giDir || t.gi);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, nPts > 0 ? E.ctx.scene : t.gAlbedo);
      // darkness map: on → the shader dims the play plane per pixel from the un-dimmed colours
      const mapOn = E.darkU[3] > 0.5 && syncDarkMap(E);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, mapOn && darkTex ? darkTex : noDark);
      // materials: gMat + the table. Off (x = 0) while no layer or style names a material or an ao byte
      const gm = /** @type {any} */ (t).gMat;
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, gm || noDark);
      gl.activeTexture(gl.TEXTURE9); syncMaterials(); gl.bindTexture(gl.TEXTURE_2D, matTab);
      const mk = E.matK;
      matK[0] = gm && /** @type {any} */ (t).matOn ? 1 : 0; matK[1] = mk ? mk[1] : 0.6; matK[2] = mk ? mk[2] : 0.3; matK[3] = mk ? mk[3] : 0;
      gl.uniform4fv(L.u_matK, matK);
      {
        // an unlit px keeps its albedo as the final tone: undo the grade the LUT pass will apply (as env.frame does)
        const g = E.grade, tint = E.tint, ex = Math.max(1e-3, g[0]);
        unlitU[0] = 1 / Math.max(1e-3, g[1]);
        unlitU[1] = 1 / (ex * Math.max(1e-3, tint[0])); unlitU[2] = 1 / (ex * Math.max(1e-3, tint[1])); unlitU[3] = 1 / (ex * Math.max(1e-3, tint[2]));
        gl.uniform4fv(L.u_unlit, unlitU);
      }
      if (mapOn) {
        const m = E.darkMap, tile = m.tile > 0 ? m.tile : 8;
        darkU[0] = E.darkU[0]; darkU[1] = E.darkU[1]; darkU[2] = E.darkU[2]; darkU[3] = 1;
        darkRect[0] = m.x; darkRect[1] = m.y; darkRect[2] = 1 / (m.cols * tile); darkRect[3] = 1 / (m.rows * tile);
        gl.uniform4fv(L.u_darkRect, darkRect);
        gl.uniform3fv(L.u_giSky, E.giSkyL);
      } else { darkU[0] = 0; darkU[1] = 0; darkU[2] = 1; darkU[3] = 0; }
      gl.uniform4fv(L.u_dark, darkU);
      // a floor seen from above: its depth byte, its slant, and the scene's footprints (world px) under the buffer's px
      const cast = E.floor[0] > 0.5 && nPts > 0 ? E.ctx.casters : null;
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, cast ? cast.tex : noDark);
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, maskTex || noDark);
      floorU[0] = E.floor[0]; floorU[1] = E.floor[1]; floorU[2] = cast ? E.camI[0] - 1 - cast.x : 0; floorU[3] = cast ? E.camI[1] - 1 - cast.y : 0;
      gl.uniform4fv(L.u_floor, floorU);
      gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, lampMap && lampMap.target ? lampMap.target.tex[0] : noDark);
      gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, /** @type {any} */ (t).gStill || t.gAux);
      gl.uniform1f(L.u_lampK, lampMap ? 1 / lampScale : 0);
      if (lampMap) gl.uniform4fv(L.u_lampBand, lampMap.band);
      gl.uniform4fv(L.u_toe2, E.toe2);
      gl.uniform4fv(L.u_ambL, E.ambL);
      gl.uniform4fv(L.u_warm, E.warm);
      // the well of the sky in flat levels: the sky pass's numbers (gbuffer.js), view = buffer − pad
      const sl = E.skyLv;
      if (sl[0] > 0.5) {
        const vw = W - 2, vh = H - 2, ry = (sl[2] > 0 ? sl[2] : E.skyGlow[2]) * vh;
        skyA[0] = E.skyTop[0]; skyA[1] = E.skyTop[1]; skyA[2] = E.skyTop[2]; skyA[3] = sl[0];
        skyB[0] = E.skyBottom[0]; skyB[1] = E.skyBottom[1]; skyB[2] = E.skyBottom[2]; skyB[3] = sl[1];
        skyG[0] = E.skyGlowColor[0]; skyG[1] = E.skyGlowColor[1]; skyG[2] = E.skyGlowColor[2]; skyG[3] = sl[3];
        skyP[0] = E.skyGlow[0] * vw; skyP[1] = E.skyGlow[1] * vh; skyP[2] = 1 / Math.max(1, E.skyGlow[2] * vh); skyP[3] = 1 / Math.max(1, ry);
        skyQ[0] = E.skyGlowPar || 0; skyQ[1] = E.skyGlowParY || 0; skyQ[2] = vh; skyQ[3] = 0;
        gl.uniform4fv(L.u_skyB, skyB); gl.uniform4fv(L.u_skyG, skyG); gl.uniform4fv(L.u_skyP, skyP); gl.uniform4fv(L.u_skyQ, skyQ);
        if (sl[3] > 0.5) gl.uniform3fv(L.u_skyRamp, E.skyRamp);
      } else skyA[3] = 0;
      gl.uniform4fv(L.u_skyA, skyA);
      gl.uniform2f(L.u_camera, E.camI[0], E.camI[1]);
      // rigid background: scroll classes (gbuffer.js) — every term behind the play plane is evaluated in the
      // pixel's own layer space / at its home view; absent → one world class, nothing frozen
      const cls = E.cls;
      if (cls) {
        gl.uniform1fv(L.u_clsZ, cls.z); gl.uniform1i(L.u_clsWorld, cls.world); gl.uniform1i(L.u_clsSky, cls.sky);
        gl.uniform1i(L.u_clsCount, cls.count); gl.uniform2iv(L.u_clsScroll, cls.scroll); gl.uniform2fv(L.u_clsPar, cls.par);
        gl.uniform2fv(L.u_camRange, cls.camRange); gl.uniform2fv(L.u_farPar, cls.farPar);
      } else {
        gl.uniform1fv(L.u_clsZ, D_CLSZ); gl.uniform1i(L.u_clsWorld, 0); gl.uniform1i(L.u_clsSky, -1); gl.uniform1i(L.u_clsCount, 1);
        clsScroll0[0] = E.camI[0] - 1; clsScroll0[1] = E.camI[1] - 1;
        gl.uniform2iv(L.u_clsScroll, clsScroll0); gl.uniform2fv(L.u_clsPar, D_CLSPAR);
        gl.uniform2fv(L.u_camRange, D_ZERO2); gl.uniform2fv(L.u_farPar, D_ONE2);
      }
      const frozen = !!(/** @type {any} */ (t).frozen) && !!cls && E.frz[2] > 0.5;
      frz[0] = frozen ? E.frz[0] : 0; frz[1] = frozen ? E.frz[1] : 0; frz[2] = frozen ? 1 : 0; frz[3] = 0;
      gl.uniform4fv(L.u_frz, frz);
      if (frozen) gl.uniform4fv(L.u_frzBand, E.frzBand);
      gl.uniform1i(L.u_frzCls, frozen && E.frzOverlay && cls.far >= 0 ? cls.far : -1);
      gl.uniform4fv(L.u_giFar, E.giFar);
      gl.uniform3fv(L.u_ambNear, mapOn ? E.ambNear0 : E.ambNear);
      gl.uniform3fv(L.u_ambFar, mapOn ? E.ambFar0 : E.ambFar);
      gl.uniform3fv(L.u_sunColor, mapOn ? E.sunColor0 : E.sunColor);
      // the same three for pixels behind the play plane: dimmed by the scene's constant darkness, not by env.dark
      gl.uniform3fv(L.u_ambNearF, E.farAmbNear);
      gl.uniform3fv(L.u_ambFarF, E.farAmbFar);
      gl.uniform3fv(L.u_sunColorF, E.farSun);
      gl.uniform4fv(L.u_sun, E.sun); gl.uniform4fv(L.u_sunAt, E.sunAt);
      // the GI normal term uses the pass's direction texture when there is one, else the fluence gradient
      gi4[0] = E.gi[0]; gi4[1] = E.gi[1]; gi4[2] = E.gi[2]; gi4[3] = t.giDir ? E.gi[3] : 0;
      gl.uniform4fv(L.u_gi, gi4);
      gl.uniform4fv(L.u_light, E.light);
      gl.uniform3fv(L.u_fogNear, E.fogNear);
      gl.uniform3fv(L.u_fogFar, E.fogFar);
      gl.uniform4fv(L.u_fog, E.fog);
      // height fog: world-anchored when env.fog.baseY is given, else anchored to the view bottom
      fog2[0] = E.fog2[0] === E.fog2[0] ? E.fog2[0] : E.camI[1] + (H - 2);
      fog2[1] = E.fog2[1]; fog2[2] = E.fog2[2];
      gl.uniform4fv(L.u_fog2, fog2);
      gl.uniform3fv(L.u_shaft, E.shaft);
      gl.uniform4fv(L.u_shaftCol, E.shaftCol);
      gl.uniform4fv(L.u_shaftQ, E.shaftQ);
      if (E.barA[0] > 0.5) { gl.uniform4fv(L.u_barB, E.barB); gl.uniform4fv(L.u_barC, E.barC); gl.uniform4fv(L.u_barD, E.barD); }
      gl.uniform4fv(L.u_barA, E.barA);
      gl.uniform4fv(L.u_far, E.far);
      gl.uniform4fv(L.u_far2, E.far2);
      gl.uniform4fv(L.u_misc, E.misc);
      // beam pattern of this frame, published by the shafts pass (ctx.shaftBeam); absent → threshold its output
      const sb = frozen ? E.frzBeam : E.ctx && E.ctx.shaftBeam;
      if (sb && sb[0] > 0.5) {
        beamU[0] = sb[1]; beamU[1] = sb[2]; beamU[2] = sb[3]; beamU[3] = sb[4];
        beamU[4] = sb[5]; beamU[5] = sb[6]; beamU[6] = sb[7]; beamU[7] = sb[8];
        beamU[8] = sb[9]; beamU[9] = sb[10]; beamU[10] = sb[11]; beamU[11] = sb[12];
      } else beamU[0] = 0;
      gl.uniform4fv(L.u_beamA, beamA);
      gl.uniform4fv(L.u_beamB, beamB);
      gl.uniform4fv(L.u_beamC, beamC);
      // framing band (env.frame): the final tone is fixed, so undo the grade the LUT pass will apply
      // (exposure × tint → sRGB → contrast about 0.5; the shoulder is the identity this far down)
      const fr = E.frame;
      if (fr[3] > 0) {
        const g = E.grade, tint = E.tint, con = Math.max(1e-3, g[1]), exp = Math.max(1e-3, g[0]);
        for (let c = 0; c < 3; c++) {
          const s = (linToSrgb(fr[c]) - 0.5) / con + 0.5;
          frame[c] = srgbToLin(Math.min(1, Math.max(0, s))) / (exp * Math.max(1e-3, tint[c]));
        }
        frame[3] = fr[3];                                  // the band's z (env.frame z, default Z_FRAME .18)
      } else frame[3] = 0;
      gl.uniform4fv(L.u_frame, frame);
      gl.uniform1i(L.u_ptCount, nPts);
      gl.uniform4fv(L.u_actor, E.actor);
      gl.uniform4fv(L.u_toe, E.toe);
      const nAreas = Math.min(MAX_AREAS, E.areaCount | 0);
      gl.uniform1i(L.u_areaCount, nAreas);
      if (nAreas > 0) { gl.uniform4fv(L.u_area, E.area); gl.uniform4fv(L.u_areaCol, E.areaCol); gl.uniform4fv(L.u_areaK, E.areaK); gl.uniform3fv(L.u_areaLv, E.areaLv); gl.uniform1i(L.u_areaNl, E.areaNl); gl.uniform1f(L.u_areaSky, E.areaSky); }
      // env.rim (light from behind on silhouette edges) and env.fog.layers (a background band's own fog): off = zeros
      gl.uniform4fv(L.u_rimCol, E.rimCol);
      if (E.rimCol[3] > 0.5) {
        gl.uniform4fv(L.u_rim, E.rim); gl.uniform4fv(L.u_rimK, E.rimK); gl.uniform4fv(L.u_rimP, E.rimP);
        // the play layers' extent (world px) in buffer px: buffer px (1, 1) is world px camI
        const pe = E.playExt;
        gl.uniform4i(L.u_rimExt, pe[0] - E.camI[0] + 1, pe[1] - E.camI[1] + 1, pe[2] - E.camI[0] + 1, pe[3] - E.camI[1] + 1);
      }
      gl.uniform4fv(L.u_fogL, E.fogL);
      gl.uniform4fv(L.u_fogLK, E.fogLK);
      if (nPts > 0) {
        gl.uniform4fv(L.u_ptPos, ptPos);
        gl.uniform4fv(L.u_ptCol, ptCol);
        gl.uniform4fv(L.u_ptExt, ptExt);
        gl.uniform4fv(L.u_ptShape, ptShape);
        lampSettings(L, E);
        gl.uniform4fv(L.u_poolQ, E.poolQ);
        // (no lamp with scatter in reach, or the air switched off (fx.skipAir): no px behind the play plane asks for beams)
        scatU.set(E.scat);
        if (pointStats.beams === 0 || E.noAir) scatU[0] = 0;
        gl.uniform4fv(L.u_scat, scatU);
        if (scatU[0] > 0) packAir(nPts, scatU[0]);
        gl.uniform4fv(L.u_ptAir, ptAir); gl.uniform4fv(L.u_ptAir2, ptAir2); gl.uniform4fv(L.u_airK, E.airK); gl.uniform4fv(L.u_airH, E.airH);
      }
      gl.uniform1f(L.u_giRange, /** @type {any} */ (t).giRange | 0);   // GI pass RGBA8 fallback (sqrt-encoded)
      gl.uniform1i(L.u_mode, mode);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      return out.tex[0];
    },
    dispose() {
      target.dispose();
      scratch.dispose();
      if (darkTex) gl.deleteTexture(darkTex);
      for (const m of lampMaps) if (m.target) m.target.dispose();
      if (lampProg) gl.deleteProgram(lampProg.program);
      gl.deleteTexture(noSolid);
      if (maskTex) gl.deleteTexture(maskTex);
      gl.deleteTexture(noDark);
      gl.deleteTexture(matTab);
      gl.deleteProgram(prog.program);
    },
  };
}
