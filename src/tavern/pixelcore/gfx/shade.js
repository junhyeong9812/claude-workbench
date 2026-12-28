// @ts-check
// THE COMPOSITE'S LIGHT ON THE CPU, IN BOTH DIRECTIONS (Node or the browser; build time and tools, never per frame).
// Forward: what an albedo SHOWS on a plane under the scene's light. Backward: which albedo to PAINT so that a colour
// read off a lit picture shows. One per-px function (shadePx) serves both, on the struct the shader receives
// (renderer.js resolveEnv); keep it in step with shaders/composite.glsl.js.
//
//   const m = lightModel(ENV, { layers: baked.layers, depth: STACK.depth });
//   albedoFor(0x9c6a48, m, { layer: 'far', facing: 'key' })     // { hex, reach, shown, miss, err, snap }
//   shownHex(STONE[8], m, { layer: 'mid', facing: 'top' })      // 0xRRGGBB before the palette snap
//   rampShown(STONE, m, { layer: 'far' })                       // [{ step, albedo, shown, snap }]
//   rampFor(STONE, m, { layer: 'far', body: 0.55 })             // back: [{ hex, facing, reach … }] whose steps the LIGHT makes
//   shownRange(m, { layer: 'far' })                             // { dark, light }: nothing painted there shows darker or lighter
//
// lightModel(env, o)   env = the LightEnv handed to setEnvironment, whole. o:
//   depth          the renderer's depth model or its bands (the default model)
//   layers         [{ name, z }]: a bake's layers or __px.layers(), so that `where` can name them (none: band names only)
//   width, height  view px (the ambient frame): env defaults given in px scale with it
//   gi             linear [r, g, b]: bounce light on the play plane. Default gi.sky × gi.far, the constant the planes behind
//                  take. Read the real one off a page: giFromView(px of the 'gi' view)
// where   the place of the px. Every field is optional:
//   layer | z      a layer name, a band name ('BG2', any case) or a depth 0..1 (SURFACE)
//   facing         'front' (default) · 'top' · 'down' · 'key' (tilted to the key) · 'away' (from it) · [nx, ny] −1..1
//   body           instead of facing (albedoFor, rampFor): 0..1, how light the PAINT is to be; the facing that needs such a paint is found
//   sun            0..1 share of the key that arrives (1): a cast shadow, a cloud, sun.farWell
//   shade          0..1 depth in baked key shade behind the play plane (0; needs sun.farShadow)
//   ao, emis       0..1 baked occlusion, emissive byte / 255 (0)
//   dark           0..1 share of env.dark: the byte of r.setDarkMap's map there / 255 (1)
//   mat            a materialId or its props; receive, gloss, transl, unlit, key, lamps alone work too (plain)
//   gi             linear [r, g, b] for this px (the model's)
//   lamp           linear [r, g, b] the lamps add: lampLight(m, light, dx, dy) (none; on a far layer the lamps of env.lamps)
//   air            linear [r, g, b] of shafts and area glow over the px, as the 'haze' view shows them (none)
//   beam           the lit air in front of the px, whatever its layer: linear [r, g, b] that is added, or what addLamp gathered (none)
//   rim            0..1 share of env.rim on the px (0)
//   y              world y at the px's home camera, for fog.heightFalloff (none: at the fog's base, full strength)
//   x, y           its place in the view: under env.sun.at the key comes from there to it (none: along sun.dir)
// albedoFor(target, m, where) returns
//   hex     the albedo to paint (where a clamp holds the px, many albedos show the same: the darkest of them)
//   reach   'ok'       shows within 1 sRGB step of the target
//           'ceiling'  no albedo is that light there (dim light, litClamp, the shoulder). hex = the lightest of its hue
//           'floor'    no albedo is that dark, or that pure, there (haze, air, toe). hex = the nearest
//           'near'     in range, but one albedo step is more than two shown steps (a px close to a lamp)
//   shown   what hex shows · miss  its largest channel distance to the target, sRGB steps
//   err     how far off the albedo may be, in sRGB steps, because a target is only known to half a step: under 1 on the
//           play plane, 2 to 8 under heavy haze, most near black. Detail read off a far plane is no finer than this
//   snap    { index, hex, next, margin }: the palette entry `shown` lands on, the runner-up, and how much nearer (Oklab)
//           the entry is: under 0.01 a small change of light flips it. null without env.palette
//   facing  [nx, ny] the normal it reckoned with: give the px this one, or the light makes another colour of it
//
// lampLight(m, light, dx, dy, normal)   linear [r, g, b] an addLight() record adds dx, dy px away from it: the shader's
//   falloff without occluders, wobble and dither; a spot is a plain cone, a tube its nearest point
// shadeBuffer(pb, env, { scale, x, y, w, h, bg, lamps, depth, model })   an sRGB picture of ONE baked buffer (its own px,
//   PNG with scripts/lib/png.mjs encodePNG). Whole frames, movers too: scripts/preview.mjs. Colours from the shell: scripts/tone.mjs
//
// IN THE MODEL: fill (near to far, bg1..bg3, form, ao), key (face, wrap, farShadow), bounce, bands, actorLight, receive,
// litClamp, warmCap, toe, emission, transl, gloss, unlit, env.frame, fog (layers, hue, form, keepShade, height), air, grade.
// GIVEN BY `where`, never computed: cast shadows, cookie, shafts, area glow, lamps, which px are rim edges.
// NOT HERE: bloom, dof, fx, dither, gi.normal, mist noise (its mean). env.dark counts whole where `dark` is not given.

import { addAirStep, airStrength, createLitAir, airTones, layLitAir } from './air.js';
import { DEPTH, SKY_SNAP_Z, createDepthModel } from './depth.js';
import { lightBetween, MATERIAL_RAMPS, MATERIAL_TABLE, MAT_MAX, MAT_STRIDE, materialId, materialProps, materialVersion, rampMiddle } from './material.js';
import { peekFrame } from '../core/scale.js';
import { often, takes } from '../core/options.js';
import { getPalette, gradeColor, hexToLinear, hexToOklab } from './palette.js';
import { createResolvedEnv, resolveEnv } from './renderer.js';
import { createLightShape, lampReach, paneShare, setLightShape, spotBack } from './passes/composite.js';

const S2L = new Float64Array(256);
for (let i = 0; i < 256; i++) S2L[i] = toLin(i / 255);
/** @param {number} c */
function toLin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
/** @param {number} c */
function toSrgb(c) { return c <= 0 ? 0 : c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; }
const clamp01 = (/** @type {number} */ v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const luma = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const DARK3 = Object.freeze([0, 0, 0]);

/**
 * The gloss of a light on a px: 1 where the normal faces the mirror direction of the light squarely, 0.5 in a band
 * round it, else 0 (the shader's glossLevel). @param {number} nx @param {number} ny the px's 2D normal
 * @param {number} lx @param {number} ly @param {number} lz the direction TOWARD the light (z out of the picture)
 * @returns {0 | 0.5 | 1}
 */
export function glossLevel(nx, ny, lx, ly, lz) {
  const ll = Math.hypot(lx, ly, lz) || 1, hx = lx / ll, hy = ly / ll, hz = lz / ll + 1, hl = Math.hypot(hx, hy, hz) || 1;
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), sp = (nx * hx + ny * hy + nz * hz) / hl;
  return sp >= 0.985 ? 1 : sp >= 0.94 ? 0.5 : 0;
}

// ---- the model ---------------------------------------------------------------------------------------------------

/**
 * @typedef {Object} LightModel
 * @property {any} E        the resolved environment (renderer.js createResolvedEnv)
 * @property {import('./depth.js').DepthModel} D
 * @property {number} width @property {number} height
 * @property {Map<string, number>} layers  z by layer name
 * @property {ArrayLike<number>} gi        bounce light on the play plane, linear
 * @property {boolean} giGiven             false: `gi` is the assumed constant
 * @property {ArrayLike<number> | null} palette
 * @property {{ exposure: number, contrast: number, saturation: number, tint: ArrayLike<number>, shoulder: number }} grade
 * @property {{ exposure: number, contrast: number, saturation: number, tint: ArrayLike<number>, shoulder: number }} fixed  the grade a fixed tone gets (env.frame, unlit): no shoulder
 * @property {Float64Array} frame          env.frame's tone with the grade undone @property {Float64Array} unlit  1 / contrast, 1 / (exposure × tint)
 */

const LIGHT_MODEL_OPTIONS = takes('lightModel', 'depth layers width height gi');

/**
 * The light of one environment, resolved the way the renderer resolves it (options: the header).
 * @param {any} env a LightEnv
 * @param {{ depth?: any, layers?: ReadonlyArray<{ name: string, z: number }> | { layers: ReadonlyArray<any> }, width?: number, height?: number, gi?: ArrayLike<number> }} [o]
 * @returns {LightModel}
 */
export function lightModel(env, o = {}) {
  LIGHT_MODEL_OPTIONS(o);
  const F = peekFrame(), W = o.width ?? F.w, H = o.height ?? F.h;
  const D = !o.depth ? DEPTH : typeof o.depth.glsl === 'string' && o.depth.Z ? o.depth : createDepthModel(o.depth);
  const E = createResolvedEnv();
  E.cls = { far: 0 };                 // resolveEnv asks only whether a background plane exists: then giFar and the sky's levels hold
  E.frameZ0 = D.frameZ; E.airZ = (D.Z.SURFACE + D.Z.WALL) / 2;
  resolveEnv(env || {}, E, null, W, H);
  const g = E.grade, ex = Math.max(1e-3, g[0]), ct = Math.max(1e-3, g[1]);
  const frame = new Float64Array(3), unlit = new Float64Array([1 / ct, 0, 0, 0]);
  for (let c = 0; c < 3; c++) {
    unlit[c + 1] = 1 / (ex * Math.max(1e-3, E.tint[c]));
    frame[c] = toLin(clamp01((toSrgb(E.frame[c]) - 0.5) / ct + 0.5)) * unlit[c + 1];
  }
  const list = o.layers ? (Array.isArray(o.layers) ? o.layers : /** @type {any} */ (o.layers).layers) : [];
  return {
    E, D, width: W, height: H, layers: new Map(Array.from(list, (/** @type {any} */ l) => [String(l.name), +l.z])),
    // (giFar is already × gi.intensity; the px term multiplies by it again, as the shader does for its texture)
    gi: o.gi ?? Array.from(E.giFar.subarray(0, 3), (/** @type {number} */ v) => v / Math.max(E.gi[0], 1e-4)), giGiven: !!o.gi,
    palette: typeof E.palette === 'string' ? getPalette(E.palette) ?? null : E.palette,
    grade: { exposure: g[0], contrast: g[1], saturation: g[2], tint: E.tint, shoulder: E.opts[0] },
    fixed: { exposure: g[0], contrast: g[1], saturation: g[2], tint: E.tint, shoulder: 1 }, frame, unlit,
  };
}

/** The bounce light under a px of the 'gi' debug view (capture('gi')): undoes its tone curve. @param {number} hex 0xRRGGBB @returns {number[]} linear */
export const giFromView = (hex) => hexToLinear(hex).map((v) => v / Math.max(1 - v, 1 / 512) / 2);

// ---- one px ------------------------------------------------------------------------------------------------------

/**
 * One px before its albedo: its bytes, and what reaches it from outside the model (the fields of `where`).
 * @typedef {{ zb: number, occ: number, emis: number, nx: number, ny: number, ao: number, receive: number, gloss: number, transl: number,
 *   unlit: boolean, key: number, lamps: number, rimmed: boolean, sun: number, rim: number, y: number, hx: number, hy: number, thr: number, gi: ArrayLike<number>, lamp: ArrayLike<number>, spec: ArrayLike<number>,
 *   air: ArrayLike<number>, beam: ArrayLike<number>, own: Own | null }} Px  occ, emis, ao: 0..1 · hx, hy: its place in the view at its home camera, for env.sun.at (none: sun.dir) ·
 *   thr: the px's ordered threshold for grade.bands · own: the ramps its material keeps to
 */
/** @param {LightModel} m @returns {Px} plain play-plane px, reusable */
export const createPx = (m) => ({ zb: m.E.floor[0] > 0.5 ? m.E.floor[0] : m.D.zToByte(m.D.Z.SURFACE), occ: 0, emis: 0, nx: 0, ny: 0, ao: 0, receive: 1, gloss: 0, transl: 0, unlit: false, key: 1, lamps: 1, rimmed: true,
  sun: 1, rim: 0, dark: 1, y: NaN, hx: NaN, hy: NaN, thr: 0.5, gi: m.gi, lamp: DARK3, spec: DARK3, air: DARK3, beam: DARK3, own: null });

const EMPTY = 0, SKY = 1, FIXED = 2, UNLIT = 3, LIT = 4;
/** Everything the light does to a px that does not depend on its albedo (written by lightPx, read by surfacePx). warm: warmCap's share, held by
 *  the inverse (−1: from the px's own red / green). own: the ramps the px keeps to. */
const createLit = () => ({ kind: EMPTY, flag: 0, emis: 0, fog: 0, hue: 0, warm: -1, own: /** @type {Own | null} */ (null), L: new Float64Array(3), thr: new Float64Array(3), spec: new Float64Array(3), glint: false,
  rim: new Float64Array(3), rimOn: false, fogCol: new Float64Array(3), form: new Float64Array(3), air: new Float64Array(3), beam: createLitAir() });
/** @typedef {ReturnType<typeof createLit>} Lit */

/** Toward the key at a px, and its share there: `env.sun.at` gives every px behind the play plane its own (a px without a place takes sun.dir). */
const KEY = new Float64Array(3);
/** @param {any} E @param {boolean} behind @param {number} x @param {number} y */
function keyAt(E, behind, x, y) {
  KEY[0] = E.sun[0]; KEY[1] = E.sun[1]; KEY[2] = 1;
  if (!behind || E.sunAt[2] < 0.5 || x !== x || y !== y) return;
  const dx = E.sunAt[0] - x - 0.5, dy = E.sunAt[1] - y - 0.5, d2 = dx * dx + dy * dy, k = 1 / Math.sqrt(Math.max(d2, 1));
  KEY[0] = dx * k; KEY[1] = dy * k; KEY[2] = 1 / (1 + d2 * E.sunAt[3]);
}

/** @param {LightModel} m @param {Px} p @param {Lit} K */
function lightPx(m, p, K) {
  const E = m.E, D = m.D, zb = p.zb, z = zb / 255;
  K.flag = 0; K.fog = 0; K.rimOn = false; K.own = p.own;
  for (let c = 0; c < 3; c++) K.air[c] = p.air[c];
  for (let c = 0; c < K.beam.length; c++) K.beam[c] = p.beam[c] ?? 0;
  if (zb > 254.5) { K.kind = SKY; K.L.fill(E.light[3]); if (p.unlit) K.flag = 2; return; }
  if (zb < 0.5) { K.kind = EMPTY; return; }
  const behind = z > D.behind;
  if (p.rim > 0 && p.rimmed && E.rimCol[3] > 0.5 && !behind && !p.unlit) { K.rimOn = true; for (let c = 0; c < 3; c++) K.rim[c] = E.rimCol[c] * p.rim; }
  if (K.rimOn && E.rimK[2] > 0.5) K.flag = 1;
  if (E.frame[3] > 0 && z < E.frame[3] && !p.unlit) { K.kind = FIXED; K.flag = 2; return; }
  K.kind = p.unlit ? UNLIT : LIT;
  const nx = p.nx, ny = p.ny, nl = nx * nx + ny * ny;
  const li = z < D.bgSplit1 ? 0 : z < D.bgSplit2 ? 1 : 2, band = behind && z > D.bgStart;
  const fgW = E.light[0] + (1 - E.light[0]) * smooth(D.frameZ, D.fullFg, z);
  // fill
  // (a place that is less dark than env.dark says, by the darkness map: the light before env.dark, dimmed by its own share)
  const map = !behind && p.dark < 1, dk = map ? E.darkU[0] * p.dark : 0;
  const near = behind ? E.farAmbNear : map ? E.ambNear0 : E.ambNear, far = behind ? E.farAmbFar : map ? E.ambFar0 : E.ambFar, t = clamp01((z - D.Z.FRONT) / (D.far - D.Z.FRONT)), own = band && E.ambL[li * 4 + 3] > 0.5;
  const fillK = (E.far2[2] > 0 && nl > 0.001 ? Math.max(1 - E.far2[2] * ny, 0) : 1) * (1 - p.ao * E.matK[1]) * (1 - E.darkU[1] * dk), aoKey = 1 - p.ao * E.matK[2];
  // key
  const farShade = behind && E.far2[0] > 0.5, shade = farShade && p.emis <= 0 ? p.occ : 0, faceK = E.sun[3];
  keyAt(E, behind, p.hx, p.hy);
  const kx = KEY[0], ky = KEY[1], vis = p.sun * KEY[2] * (farShade ? 1 + (E.far2[1] - 1) * p.occ : 1);
  const face = faceK < 0.999 ? (1 + (Math.sqrt(Math.max(1 - nl, 0)) - 1) * (1 - faceK)) * faceK : 1;
  const sunN = Math.min(2, Math.max(0, face + E.sun[2] * (nx * kx + ny * ky)));
  const sunC = behind ? E.farSun : map ? E.sunColor0 : E.sunColor, sunK = vis * fgW * aoKey * (1 - dk) * p.key;
  // bounce: the constant behind the play plane, the given light on it
  const giD = z <= D.Z.WALL ? 1 : Math.exp(-(z - D.Z.WALL) * E.gi[1] * 3), giK = (behind ? 1 : E.gi[0]) * giD * fgW, G = behind ? E.giFar : p.gi;
  const L = K.L;
  for (let c = 0; c < 3; c++) L[c] = (own ? E.ambL[li * 4 + c] : near[c] + (far[c] - near[c]) * t) * fillK + sunC[c] * sunK * sunN + G[c] * giK;
  if (E.light[2] > 0.5) {               // grade.bands
    const n = E.light[2], l = Math.max(L[0], L[1], L[2]);
    if (l > 1e-5) { const q = Math.max(Math.floor(Math.sqrt(l) * n + 0.5 + (p.thr - 0.5) * 0.6), 0) / n, k = (q * q) / l; L[0] *= k; L[1] *= k; L[2] *= k; }
  }
  if (E.actor[3] > 0.5 && zb >= D.zToByte(D.Z.HERO) - 1 && zb <= D.zToByte(D.Z.ACTOR) + 1) for (let c = 0; c < 3; c++) L[c] = Math.max(L[c], E.actor[c]);
  let lampMax = 0;
  for (let c = 0; c < 3; c++) {
    const fill = (own ? E.ambL[li * 4 + c] : near[c] + (far[c] - near[c]) * t) * fillK, pt = p.lamp[c] * fgW * aoKey * p.lamps * p.receive;
    L[c] = fill + (L[c] - fill) * p.receive + pt;
    if (pt > lampMax) lampMax = pt;
  }
  if (lampMax > 0.02) K.flag = 1;
  K.emis = p.emis * 4 * E.light[1];
  // light through the px, and the gloss of the key and the lamps
  const back = Math.min(1, Math.max(0, 1 - sunN)) * sunK * p.transl, gk = p.gloss > 0 ? glossLevel(nx, ny, kx, ky, 1) * sunK : 0;
  K.glint = false;
  for (let c = 0; c < 3; c++) {
    K.thr[c] = sunC[c] * back;
    K.spec[c] = p.gloss > 0 ? ((behind ? 0 : p.spec[c] * fgW * aoKey * p.lamps) + sunC[c] * gk) * p.gloss : 0;
    if (K.spec[c] > 0) K.glint = true;
  }
  if (K.kind === UNLIT) K.flag = 2;
  if (!behind) return;
  // haze
  const d = clamp01((z - E.fog[1]) / Math.max(1 - E.fog[1], 1e-3)), lk = band ? E.fogLK[li * 4] : 0;
  let f = lk > 1.5 ? E.fogLK[li * 4 + 1] : 1 - Math.exp(-2 * (lk > 0.5 ? E.fogLK[li * 4 + 1] : E.fog[0]) * d * d);
  if (E.fog[2] !== 0 && p.y === p.y) f *= Math.exp(-E.fog[2] * Math.max(((E.fog2[0] === E.fog2[0] ? E.fog2[0] : m.height) - p.y) * E.fog2[1], 0));
  if (E.toe2[2] > 0) f *= 1 - clamp01(p.emis * 4 * E.toe2[2]);
  if (shade > 0) {
    f *= 1 - E.misc[3] * shade;
    const a = 1 + (E.misc[2] - 1) * shade;
    for (let c = 0; c < 3; c++) K.air[c] = p.air[c] * a;     // (a beam stands in front of the layer, shade and all)
  }
  K.fog = f; K.hue = E.far2[3];
  const ownFog = band && E.fogL[li * 4 + 3] > 0.5;
  for (let c = 0; c < 3; c++) {
    K.fogCol[c] = ownFog ? E.fogL[li * 4 + c] : E.fogNear[c] + (E.fogFar[c] - E.fogNear[c]) * d;
    K.form[c] = K.kind === LIT ? sunC[c] * sunK * (sunN - faceK) * f * E.far[3] : 0;
  }
}

/** The rim on its receiver, under the bloom threshold. @param {LightModel} m @param {Lit} K @param {number} r @param {number} g @param {number} b @param {Float64Array} out */
function rimPx(m, K, r, g, b, out) {
  const s = Math.max(m.E.rimK[2] - 1, 0), cap = m.E.rimK[3], l0 = luma(out[0], out[1], out[2]);
  out[0] += K.rim[0] * (r + (1 - r) * s); out[1] += K.rim[1] * (g + (1 - g) * s); out[2] += K.rim[2] * (b + (1 - b) * s);
  if (cap > 0) { const c = Math.max(cap, l0), l = luma(out[0], out[1], out[2]); if (l > c) { out[0] *= c / l; out[1] *= c / l; out[2] *= c / l; } }
}

/** Oklab L of a linear colour @param {number} r @param {number} g @param {number} b */
const linL = (r, g, b) => 0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) + 0.7936177850 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) - 0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

/** An unlit px of the linear colour (r, g, b): the grade undone. @param {LightModel} m @param {number} r @param {number} g @param {number} b @param {Float64Array} out */
function unlitPx(m, r, g, b, out) {
  const u = m.unlit;
  out[0] = toLin(clamp01((toSrgb(r) - 0.5) * u[0] + 0.5)) * u[1]; out[1] = toLin(clamp01((toSrgb(g) - 0.5) * u[0] + 0.5)) * u[2]; out[2] = toLin(clamp01((toSrgb(b) - 0.5) * u[0] + 0.5)) * u[3];
}
/** A px that keeps to a ramp: its tone moves by as much as the light L moves the ramp's middle. @param {Own} o @param {ArrayLike<number>} L @param {number} r @param {number} g @param {number} b @param {Float64Array} out */
function rampPx(o, L, r, g, b, out) {
  const M = o.mid;
  out[0] = r * L[0] + M[0] * 0.002; out[1] = g * L[1] + M[1] * 0.002; out[2] = b * L[2] + M[2] * 0.002;
  const to = clamp01(linL(r, g, b) + (linL(M[0] * L[0], M[1] * L[1], M[2] * L[2]) - linL(M[0], M[1], M[2])) * o.contrast) / Math.max(linL(out[0], out[1], out[2]), 1e-4), k = to * to * to;
  out[0] *= k; out[1] *= k; out[2] *= k;
}

/** An albedo (linear) under the light of a px → the linear colour the grade receives. @param {LightModel} m @param {Lit} K @param {number} r @param {number} g @param {number} b @param {Float64Array} out */
function surfacePx(m, K, r, g, b, out) {
  const E = m.E, kind = K.kind;
  if (kind === EMPTY) { out[0] = out[1] = out[2] = 0; return; }
  if (kind === SKY) {
    const k = E.light[3];
    if (K.flag === 2) unlitPx(m, Math.min(r * k, 1), Math.min(g * k, 1), Math.min(b * k, 1), out);
    else if (K.own) rampPx(K.own, K.L, r, g, b, out);
    else { out[0] = r * k; out[1] = g * k; out[2] = b * k; }
    out[0] += K.air[0]; out[1] += K.air[1]; out[2] += K.air[2]; beamOver(m, K, out); return;
  }
  if (kind === FIXED) { out[0] = m.frame[0]; out[1] = m.frame[1]; out[2] = m.frame[2]; if (K.rimOn) rimPx(m, K, r, g, b, out); return; }
  let l0, l1, l2;
  if (kind === UNLIT) { unlitPx(m, r, g, b, out); l0 = out[0]; l1 = out[1]; l2 = out[2]; } else {
    if (K.own) { rampPx(K.own, K.L, r, g, b, out); l0 = out[0]; l1 = out[1]; l2 = out[2]; } else {     // (a ramp has no cap and no toe)
      l0 = r * K.L[0]; l1 = g * K.L[1]; l2 = b * K.L[2];
      // litClamp, warmCap
      let mx = Math.max(l0, l1, l2);
      const W = E.warm, warm = K.warm >= 0 ? K.warm : W[2] < W[3] ? smooth(W[2], W[3], l0 / Math.max(l1, 1e-4)) : 0;
      const cap = E.far[1] + (Math.min(E.far[1], W[0]) - E.far[1]) * warm, knee = cap * (1 + (W[1] - 1) * warm);
      if (mx > knee) { const k = (cap - knee > 1e-4 ? knee + (cap - knee) * (1 - Math.exp(-(mx - knee) / (cap - knee))) : cap) / mx; l0 *= k; l1 *= k; l2 *= k; mx *= k; }
      if (E.toe[3] > 0.5) {
        const T = E.toe, tl = Math.max(T[0], T[1], T[2]), tk = E.toe2[0] > 0 ? 1 + E.toe2[0] * Math.min(1, Math.max(E.toe2[3], luma(r, g, b) * E.toe2[1] - 1)) : 1;
        const k = tk * (T[3] > 1.5 ? Math.exp(-mx / ((T[3] - 1) * Math.max(tl, 1e-5))) : (Math.sqrt(mx * mx + tl * tl) - mx) / Math.max(tl, 1e-5));
        l0 += T[0] * k; l1 += T[1] * k; l2 += T[2] * k;
      }
    }
    l0 += r * (K.emis + K.thr[0]); l1 += g * (K.emis + K.thr[1]); l2 += b * (K.emis + K.thr[2]);
    if (K.glint) {
      const y0 = luma(l0, l1, l2), gc = E.matK[3];
      l0 += K.spec[0]; l1 += K.spec[1]; l2 += K.spec[2];
      if (gc > 0) { const c = Math.max(gc, y0), y = luma(l0, l1, l2); if (y > c) { l0 *= c / y; l1 *= c / y; l2 *= c / y; } }
    }
    if (K.rimOn) { out[0] = l0; out[1] = l1; out[2] = l2; rimPx(m, K, r, g, b, out); l0 = out[0]; l1 = out[1]; l2 = out[2]; }
  }
  const f = K.fog;
  if (f > 0) {
    let f0 = K.fogCol[0], f1 = K.fogCol[1], f2 = K.fogCol[2];
    if (K.hue > 0) {
      const q = 1 / Math.max(luma(r, g, b), 1e-3);
      f0 *= 1 + (Math.min(2.5, r * q) - 1) * K.hue; f1 *= 1 + (Math.min(2.5, g * q) - 1) * K.hue; f2 *= 1 + (Math.min(2.5, b * q) - 1) * K.hue;
    }
    l0 += (f0 - l0) * f; l1 += (f1 - l1) * f; l2 += (f2 - l2) * f;
    if (E.far[3] > 0 && kind === LIT) { l0 = Math.max(l0 + r * K.form[0], 0); l1 = Math.max(l1 + g * K.form[1], 0); l2 = Math.max(l2 + b * K.form[2], 0); }
  }
  out[0] = l0 + K.air[0]; out[1] = l1 + K.air[1]; out[2] = l2 + K.air[2];
  beamOver(m, K, out);
}

/** The lit air over a finished px (composite.glsl.js airOver): in steps, or added, where it is faint in the px's own hue. @param {LightModel} m @param {Lit} K @param {Float64Array} out */
function beamOver(m, K, out) {
  const B = K.beam, a = luma(B[0], B[1], B[2]);
  if (B[3] > 0) { TINT[0] = m.E.airH[2]; TINT[1] = m.E.airH[3]; layLitAir(out, B, TINT); return; }
  if (!(a > 0)) return;
  const b = luma(out[0], out[1], out[2]), w = b > 0 ? (m.E.ptDith[3] * b) / (a + b) : 0, k = b > 0 ? a / b : 0;
  for (let c = 0; c < 3; c++) out[c] += B[c] + (out[c] * k - B[c]) * w;
}

const LK = createLit(), OUT = new Float64Array(3);
/** The grade of the px K was lit for. @param {LightModel} m @param {Lit} K */
const gradeOf = (m, K) => (K.flag === 2 || (K.own && (K.kind === LIT || K.kind === SKY)) ? m.fixed : m.grade);

/**
 * One px, the composite's way: its bytes and its light → the linear colour the grade receives.
 * @param {LightModel} m @param {Px} p @param {number} r @param {number} g @param {number} b linear albedo @param {Float64Array} out 3 numbers
 * @returns {number} how the grade treats it: 0 · 1 no dither (lamp-lit, a rim line) · 2 no shoulder (unlit, env.frame, a px that keeps to a ramp): m.fixed, not m.grade
 */
export function shadePx(m, p, r, g, b, out) {
  lightPx(m, p, LK);
  surfacePx(m, LK, r, g, b, out);
  return gradeOf(m, LK) === m.fixed ? 2 : LK.flag;
}

// ---- a place, forward --------------------------------------------------------------------------------------------

const TILT = 0.8;                       // the normal of a facet that faces a direction, as the forms write it (a box top is [0, −0.8])

/**
 * @typedef {{ layer?: string, z?: number, facing?: 'front' | 'top' | 'down' | 'key' | 'away' | ArrayLike<number>, sun?: number, shade?: number, ao?: number,
 *   emis?: number, mat?: number | import('./material.js').LightProps, receive?: number, gloss?: number, transl?: number, unlit?: boolean,
 *   key?: number, lamps?: number, gi?: ArrayLike<number>, lamp?: ArrayLike<number>, air?: ArrayLike<number>, rim?: number, x?: number, y?: number, body?: number }} Where  (the header)
 */

const WHERE_OPTIONS = often(takes('where', 'layer z facing sun shade ao emis mat receive gloss transl unlit key lamps gi lamp air beam dark rim x y'));

/** The px record of a place. @param {LightModel} m @param {Where} where @returns {Px} */
export function pxAt(m, where) {
  WHERE_OPTIONS(where);
  const p = createPx(m), D = m.D;
  let z = where.z ?? D.Z.SURFACE;
  if (where.layer !== undefined) {
    const own = m.layers.get(where.layer) ?? D.Z[where.layer.toUpperCase()];
    if (own === undefined) throw new Error(`no layer or depth band "${where.layer}" (layers: ${[...m.layers.keys()].join(' ') || 'none given to lightModel'}; bands: ${Object.keys(D.Z).join(' ')})`);
    z = own;
  }
  if (!(z > 0 && z <= 1)) throw new Error(`where.z is ${z}: a depth lies in (0, 1]`);
  p.zb = z >= SKY_SNAP_Z ? 255 : D.zToByte(z);
  p.y = where.y ?? NaN; p.hx = where.x ?? NaN; p.hy = p.y;
  keyAt(m.E, p.zb / 255 > D.behind, p.hx, p.hy);
  const s = KEY, face = where.facing ?? 'front';
  const n = typeof face !== 'string' ? face : face === 'front' ? DARK3 : face === 'top' ? [0, -TILT] : face === 'down' ? [0, TILT] : face === 'key' ? [s[0] * TILT, s[1] * TILT] : face === 'away' ? [-s[0] * TILT, -s[1] * TILT] : null;
  if (!n) throw new Error(`facing "${face}" is none of front, top, down, key, away or [nx, ny]`);
  p.nx = n[0]; p.ny = n[1];
  if (where.mat !== undefined) materialPx(p, materialId(where.mat));
  p.receive = where.receive ?? p.receive; p.gloss = where.gloss ?? p.gloss; p.transl = where.transl ?? p.transl; p.unlit = where.unlit ?? p.unlit; p.key = where.key ?? p.key; p.lamps = where.lamps ?? p.lamps;
  p.ao = where.ao ?? 0; p.emis = where.emis ?? 0; p.sun = where.sun ?? 1; p.occ = where.shade ?? 0; p.rim = where.rim ?? 0;
  p.gi = where.gi ?? m.gi; p.lamp = where.lamp ?? DARK3; p.air = where.air ?? DARK3; p.beam = where.beam ?? DARK3; p.dark = where.dark ?? 1;
  return p;
}

/** Set a px's light props from its material row. @param {Px} p @param {number} id */
export function materialPx(p, id) {
  const o = (id < MAT_MAX ? id : 0) * MAT_STRIDE, T = MATERIAL_TABLE;
  p.receive = T[o]; p.gloss = T[o + 1]; p.transl = T[o + 2]; p.unlit = T[o + 4] > 0.5; p.lamps = T[o + 6]; p.key = T[o + 7]; p.rimmed = T[o + 8] > 0.5;
  p.own = id < MAT_MAX && MATERIAL_RAMPS[id * 4] ? ownRow(id) : null;
}

/**
 * The ramps a material keeps to (material.js `ramp`), ready to look a step up in.
 * @typedef {{ contrast: number, mid: number[], ramps: { steps: number[], L: number[], hue: [number, number] }[] }} Own  mid: the middle of the
 *   first, linear · hue: the light the ramp is for
 */
/** @param {{ ramp?: any, contrast?: number }} props a row as materialProps(id) tells it @returns {Own | null} */
export function ownOf(props) {
  if (!props.ramp) return null;
  /** @type {number[][]} */ const list = Array.isArray(props.ramp[0]) ? props.ramp : [props.ramp];
  return { contrast: props.contrast ?? 1, mid: hexToLinear(rampMiddle(list[0])), ramps: list.map((steps, i) => ({ steps, L: steps.map((c) => hexToOklab(c)[0]), hue: i ? lightBetween(list[0], steps) : [0, 0] })) };
}
/** @type {(Own | null)[]} by material id */ const OWN = [];
let ownVersion = -1;
/** @param {number} id @returns {Own | null} */
function ownRow(id) {
  if (ownVersion !== materialVersion()) { ownVersion = materialVersion(); OWN.length = 0; }
  return OWN[id] === undefined ? (OWN[id] = ownOf(materialProps(id))) : OWN[id];
}

/** The Oklab L of a linear colour through a grade without a shoulder; over 1 for what is lighter than white. @param {LightModel['fixed']} g @param {ArrayLike<number>} c */
function gradedL(g, c) {
  const s = [0, 1, 2].map((k) => (toSrgb(Math.max(0, c[k] * g.exposure * g.tint[k])) - 0.5) * g.contrast + 0.5), y = luma(s[0], s[1], s[2]), l = s.map((v) => toLin(Math.max(0, y + (v - y) * g.saturation)));
  return linL(l[0], l[1], l[2]);
}

/**
 * The step a px shows whose material keeps to a ramp: what lut.glsl.js SURF picks, without its dither. Told right after shadePx lit
 * that px. @param {LightModel} m @param {Px} p as it was lit @param {ArrayLike<number>} out what shadePx gave
 * @returns {Snap | null} index: the step · next: the one a little more or less light shows · margin: how much (Oklab L). null: it keeps to no ramp
 */
export function ownStep(m, p, out) {
  const own = p.own;
  if (!own || LK.flag === 2 || (LK.kind !== LIT && LK.kind !== SKY)) return null;
  const q = LK.L, g = Math.log(Math.max(q[1], 1e-4)), x = Math.log(Math.max(q[0], 1e-4)) - g, y = Math.log(Math.max(q[2], 1e-4)) - g, L = gradedL(m.fixed, out);
  let R = own.ramps[0], best = Infinity, i = 0;
  for (const k of own.ramps) { const d = Math.hypot(x - k.hue[0], y - k.hue[1]); if (d < best) { best = d; R = k; } }
  while (i < R.L.length - 1 && L > (R.L[i] + R.L[i + 1]) / 2) i++;
  const down = i > 0 ? L - (R.L[i - 1] + R.L[i]) / 2 : Infinity, up = i < R.L.length - 1 ? (R.L[i] + R.L[i + 1]) / 2 - L : Infinity;
  return { index: i, hex: R.steps[i], next: R.steps[down < up ? i - 1 : up < Infinity ? i + 1 : i], margin: Math.min(down, up, 1) };
}

/**
 * The linear colour an albedo has at a place, before the grade. @param {number} albedo 0xRRGGBB @param {LightModel} m @param {Where} [where]
 * @param {Float64Array} [out] @returns {Float64Array} linear [r, g, b]
 */
export function shown(albedo, m, where = {}, out = new Float64Array(3)) {
  shadePx(m, pxAt(m, where), S2L[(albedo >> 16) & 255], S2L[(albedo >> 8) & 255], S2L[albedo & 255], out);
  return out;
}

/** The colour an albedo shows at a place, graded, before the palette snap. @param {number} albedo 0xRRGGBB @param {LightModel} m @param {Where} [where] @returns {number} 0xRRGGBB */
export const shownHex = (albedo, m, where = {}) => gradeColor(shown(albedo, m, where, OUT), gradeOf(m, LK));

/**
 * What every step of a ramp shows at a place, and the palette entry it lands on (where.mat keeps to a ramp: its step there, `index` counted in that ramp).
 * @param {ArrayLike<number>} ramp 0xRRGGBB @param {LightModel} m @param {Where} [where]
 * @returns {Array<{ step: number, albedo: number, shown: number, snap: Snap | null }>}
 */
export function rampShown(ramp, m, where = {}) {
  const p = pxAt(m, where);
  return Array.from(ramp, (albedo, step) => { const hex = shownAs(albedo, m, p); return { step, albedo, shown: hex, snap: ownStep(m, p, OUT) ?? (m.palette && snapEntry(hex, m.palette)) }; });
}
/** The graded colour of an albedo on a px, its linear one in OUT. @param {number} albedo @param {LightModel} m @param {Px} p */
function shownAs(albedo, m, p) {
  shadePx(m, p, S2L[(albedo >> 16) & 255], S2L[(albedo >> 8) & 255], S2L[albedo & 255], OUT);
  return gradeColor(OUT, gradeOf(m, LK));
}

/**
 * The darkest and the lightest colour a place can show, whatever is painted there and whichever way it faces (or as `facing` says). Through
 * haze, air and a grade neither is black nor white: choose the colours of a plane between the two.
 * @param {LightModel} m @param {Where} [where] @returns {{ dark: number, light: number }} 0xRRGGBB
 */
export function shownRange(m, where = {}) {
  let dark = 0xffffff, light = 0;
  // (under fog.form a pale thing turned from the key shows darker than black does)
  for (const paint of [0, 0xffffff]) for (const facing of where.facing !== undefined ? [where.facing] : ['away', 'down', 'front', 'top', 'key']) {
    const c = shownHex(paint, m, { ...where, facing: /** @type {any} */ (facing) });
    if (lightness(c) < lightness(dark)) dark = c;
    if (lightness(c) > lightness(light)) light = c;
  }
  return { dark, light };
}

/** @typedef {{ index: number, hex: number, next: number, margin: number }} Snap */
/** @type {WeakMap<object, Float64Array>} */
const LABS = new WeakMap();

/**
 * The palette entry a graded colour snaps to, by the LUT's own rule (palette.js: 64 cells a channel, the cell's middle to
 * the nearest entry in Oklab, a cell that holds an entry goes to it) without building the LUT.
 * @param {number} hex 0xRRGGBB @param {ArrayLike<number>} palette @returns {Snap} next: the runner-up (0xRRGGBB) · margin: Oklab
 */
export function snapEntry(hex, palette) {
  let lab = LABS.get(/** @type {any} */ (palette));
  if (!lab || lab.length !== palette.length * 3) { lab = new Float64Array(Array.from(palette, hexToOklab).flat()); LABS.set(/** @type {any} */ (palette), lab); }
  const cell = (/** @type {number} */ v) => Math.min(63, (v * 64 / 255) | 0), cr = cell((hex >> 16) & 255), cg = cell((hex >> 8) & 255), cb = cell(hex & 255);
  const [L, A, B] = hexToOklabF((cr + 0.5) / 64, (cg + 0.5) / 64, (cb + 0.5) / 64);
  let i1 = -1, i2 = -1, d1 = Infinity, d2 = Infinity, pin = -1;
  for (let i = 0; i < palette.length; i++) {
    const c = palette[i], x = lab[i * 3] - L, y = lab[i * 3 + 1] - A, z = lab[i * 3 + 2] - B, d = Math.sqrt(x * x + y * y + z * z);
    if (cell((c >> 16) & 255) === cr && cell((c >> 8) & 255) === cg && cell(c & 255) === cb) pin = i;
    if (d < d1) { d2 = d1; i2 = i1; d1 = d; i1 = i; } else if (d < d2) { d2 = d; i2 = i; }
  }
  if (pin >= 0 && pin !== i1) { i2 = i1; i1 = pin; d2 = d1; d1 = 0; }
  return { index: i1, hex: palette[i1], next: i2 < 0 ? palette[i1] : palette[i2], margin: i2 < 0 ? 1 : d2 - d1 };
}
/** sRGB 0..1 → Oklab @param {number} r @param {number} g @param {number} b */
function hexToOklabF(r, g, b) {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), k = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.7936177850 * k - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * k + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * k - 0.8086757660 * s];
}

// ---- backward ----------------------------------------------------------------------------------------------------

/** The grade undone: sRGB 0..1 as shown → the linear colour that shows it. @param {LightModel['grade']} g @param {ArrayLike<number>} s @param {Float64Array} out */
function ungrade(g, s, out) {
  const y = luma(s[0], s[1], s[2]), sh = g.shoulder;
  for (let c = 0; c < 3; c++) {
    let v = toLin(clamp01((y + (s[c] - y) / Math.max(g.saturation, 1e-3) - 0.5) / Math.max(g.contrast, 1e-3) + 0.5));
    if (sh < 0.999 && v > sh) v = sh - (1 - sh) * Math.log(Math.max(1 - (v - sh) / (1 - sh), 1e-4));
    out[c] = v / Math.max(g.exposure * g.tint[c], 1e-3);
  }
}

const TRY = new Float64Array(3), GOAL = new Float64Array(3), GOAL2 = new Float64Array(3), ALB = new Float64Array(3), ALB2 = new Float64Array(3), WANT = new Float64Array(3), WANT2 = new Float64Array(3);

/**
 * The linear albedo whose surfacePx is `goal`: every channel rises with its own albedo and leans only a little on the
 * others (caps, toe, fog.hue), so each is solved inside 0..1 in turn until none moves.
 * @param {LightModel} m @param {Lit} K @param {Float64Array} goal @param {Float64Array} a out @returns {boolean} true: a channel needs more than 1
 */
function solve(m, K, goal, a) {
  const W = m.E.warm;
  if (!(W[2] < W[3])) return solveHeld(m, K, goal, a);
  // warmCap's share follows the lit colour's red / green, which the cap itself keeps: solve without it, read the share, solve with it
  let over = false, share = 0, was = -1;
  for (let i = 0; i < 12 && !over && Math.abs(share - was) > 1e-6; i++) {
    K.warm = was = share;
    over = solveHeld(m, K, goal, a);
    share = smooth(W[2], W[3], (a[0] * K.L[0]) / Math.max(a[1] * K.L[1], 1e-4));
  }
  K.warm = -1;
  return over;
}

/** solve() with warmCap's share held. @param {LightModel} m @param {Lit} K @param {Float64Array} goal @param {Float64Array} a */
function solveHeld(m, K, goal, a) {
  a[0] = a[1] = a[2] = 0;
  surfacePx(m, K, 0, 0, 0, OUT);
  const b0 = OUT[0], b1 = OUT[1], b2 = OUT[2];
  surfacePx(m, K, 0.05, 0.05, 0.05, OUT);
  a[0] = clamp01((goal[0] - b0) / Math.max(OUT[0] - b0, 1e-9) * 0.05); a[1] = clamp01((goal[1] - b1) / Math.max(OUT[1] - b1, 1e-9) * 0.05); a[2] = clamp01((goal[2] - b2) / Math.max(OUT[2] - b2, 1e-9) * 0.05);
  let over = false;
  for (let sweep = 0; sweep < 40; sweep++) {
    let moved = 0;
    over = false;
    for (let c = 0; c < 3; c++) {
      const was = a[c], v = solveChannel(m, K, goal[c], a, c);
      if (v > 1) over = true;
      a[c] = Math.min(1, v);
      moved = Math.max(moved, Math.abs(a[c] - was));
    }
    if (moved < 1e-7) break;
  }
  return over;
}

/** One channel's albedo with the others held; 2 when 1 is not enough. @param {LightModel} m @param {Lit} K @param {number} goal @param {Float64Array} a @param {number} c */
function solveChannel(m, K, goal, a, c) {
  const T = TRY;
  const f = (/** @type {number} */ v) => { surfacePx(m, K, c === 0 ? v : a[0], c === 1 ? v : a[1], c === 2 ? v : a[2], T); return T[c] - goal; };
  let v = a[c], e = f(v);
  if (Math.abs(e) < 1e-9) return v;
  let lo = 0, hi = 1, flo, fhi;
  if (e > 0) { hi = v; fhi = e; flo = f(0); if (flo >= 0) return 0; } else { lo = v; flo = e; fhi = f(1); if (fhi < -1e-7) return 2; if (fhi <= 0) return 1; }
  for (let i = 0; i < 60 && hi - lo > 1e-9; i++) {                         // regula falsi (Illinois), halved when it stalls
    v = i % 8 === 7 ? (lo + hi) / 2 : (lo * fhi - hi * flo) / (fhi - flo);
    e = f(v);
    if (Math.abs(e) < 1e-10) break;
    if (e > 0) { hi = v; fhi = e; flo /= 2; } else { lo = v; flo = e; fhi /= 2; }
  }
  return v;
}

/** The largest channel distance of two colours, sRGB steps; want: sRGB 0..1 @param {number} hex @param {ArrayLike<number>} want */
const missOf = (hex, want) => Math.max(Math.abs(((hex >> 16) & 255) - want[0] * 255), Math.abs(((hex >> 8) & 255) - want[1] * 255), Math.abs((hex & 255) - want[2] * 255));

/** The squared distance (≤ 3 exactly when no channel is off by more than one step). @param {number} hex @param {ArrayLike<number>} want */
const missSq = (hex, want) => (((hex >> 16) & 255) - want[0] * 255) ** 2 + (((hex >> 8) & 255) - want[1] * 255) ** 2 + ((hex & 255) - want[2] * 255) ** 2;

/** How light a paint is, 0..1 (sRGB luma). @param {number} hex */
const lightness = (hex) => (0.299 * (hex >> 16) + 0.587 * ((hex >> 8) & 255) + 0.114 * (hex & 255)) / 255;
/** albedoFor with `body`: the lean toward the key, whole normal bytes of it, at which the paint is that light @param {number} target @param {LightModel} m @param {any} where */
function leaned(target, m, where) {
  const { body, ...at } = where;
  if (!(body > 0 && body < 1)) throw new Error(`albedoFor: where.body is the lightness of the paint, between 0 and 1 (got ${body})`);
  pxAt(m, at);
  const kx = KEY[0], ky = KEY[1], lean = (/** @type {number} */ s) => albedoFor(target, m, { ...at, facing: [Math.round(kx * s) / 127, Math.round(ky * s) / 127] });
  let lo = -127, hi = 127;                                                 // the more it leans to the key, the darker the paint that shows the target
  while (hi - lo > 1) { const s = (lo + hi) >> 1; if (lightness(lean(s).hex) > body) lo = s; else hi = s; }
  const a = lean(lo), b = lean(hi);
  return Math.abs(lightness(a.hex) - body) < Math.abs(lightness(b.hex) - body) ? a : b;
}

/**
 * The albedo to PAINT so that `target` SHOWS at a place (fields of the answer: the header). Under 0.1 ms, with where.body 1 ms.
 * where.body, a lightness 0..1, instead of where.facing: the form makes the tone. A stone whose lit side shows 0xb08a5c and whose shaded side
 * 0x4a3c38 is ONE stone: ask for both with body 0.5, and paint each px with the answer's `hex` AND its `facing` (brush nx, ny). A target
 * the light cannot make with that paint gets the lightest or darkest facing and as much paint as it still needs.
 * @param {number} target 0xRRGGBB, a colour off a lit picture @param {LightModel} m @param {Where} [where]
 * @returns {{ hex: number, facing: number[], reach: 'ok' | 'ceiling' | 'floor' | 'near', shown: number, miss: number, err: number, snap: Snap | null }}
 */
export function albedoFor(target, m, where = {}) {
  if (!(target >= 0 && target <= 0xffffff)) throw new Error(`albedoFor: the target is a 0xRRGGBB number (got ${target})`);
  if (where.body !== undefined) return leaned(target, m, where);
  const K = createLit(), want = WANT, w2 = WANT2, p = pxAt(m, where);
  lightPx(m, p, K);
  for (let c = 0; c < 3; c++) want[c] = w2[c] = ((target >> (16 - 8 * c)) & 255) / 255;
  ungrade(gradeOf(m, K), want, GOAL);
  const over = solve(m, K, GOAL, ALB);
  if (over) {                                                              // too light: the target darkened, its hue kept, to the lightest that can be had
    let lo = 0, hi = 1;
    for (let i = 0; i < 14; i++) {
      const s = (lo + hi) / 2;
      for (let c = 0; c < 3; c++) w2[c] = want[c] * s;
      ungrade(gradeOf(m, K), w2, GOAL);
      if (solve(m, K, GOAL, ALB2)) hi = s; else { lo = s; ALB.set(ALB2); }
    }
    for (let c = 0; c < 3; c++) w2[c] = want[c] * lo;
  }
  // the 8-bit albedo that shows nearest: from the solution, step to the best neighbour until none is better (one or two
  // looks; more where warmCap or fog.hue tie the channels together)
  const show = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => { surfacePx(m, K, S2L[r], S2L[g], S2L[b], OUT); return gradeColor(OUT, gradeOf(m, K)); };
  const byte = (/** @type {number} */ c) => Math.min(255, Math.max(0, Math.round(toSrgb(ALB[c]) * 255)));
  let r = byte(0), g = byte(1), b = byte(2), bestHex = show(r, g, b), d = missSq(bestHex, w2);
  for (let turn = 0, moved = true; moved && d > 0.75 && turn < 64; turn++) {
    const r0 = r, g0 = g, b0 = b;
    moved = false;
    for (let i = 0; i < 27; i++) {
      const x = r0 + (i % 3) - 1, y = g0 + (((i / 3) | 0) % 3) - 1, z = b0 + ((i / 9) | 0) - 1;
      if (x < 0 || y < 0 || z < 0 || x > 255 || y > 255 || z > 255) continue;
      const h = show(x, y, z), e = missSq(h, w2);
      if (e < d - 1e-9) { d = e; r = x; g = y; b = z; bestHex = h; moved = true; }
    }
  }
  const miss = Math.round(missOf(bestHex, want)), hex = (r << 16) | (g << 8) | b;
  // how far the albedo moves when the target moves half a step, every channel its own way
  let e0 = 0, e1 = 0, e2 = 0;
  for (let c = 0; c < 3; c++) {
    GOAL2.set(w2);
    GOAL2[c] += (w2[c] > 0.5 ? -0.5 : 0.5) / 255;
    ungrade(gradeOf(m, K), GOAL2, GOAL);
    solve(m, K, GOAL, ALB2);
    e0 += Math.abs(toSrgb(ALB2[0]) - toSrgb(ALB[0])); e1 += Math.abs(toSrgb(ALB2[1]) - toSrgb(ALB[1])); e2 += Math.abs(toSrgb(ALB2[2]) - toSrgb(ALB[2]));
  }
  const err = Math.max(e0, e1, e2) * 255;
  /** @type {'ok' | 'ceiling' | 'floor' | 'near'} */ let reach = 'ok';
  if (miss > 1) {
    // the channel that misses most: can one albedo step carry it past the target (a coarse grid), or does it stop short?
    const off = (/** @type {number} */ h, /** @type {number} */ c) => ((h >> (16 - 8 * c)) & 255) - want[c] * 255;
    const c = [0, 1, 2].reduce((w, k) => (Math.abs(off(bestHex, k)) > Math.abs(off(bestHex, w)) ? k : w), 0), low = off(bestHex, c) < 0, step = low ? 1 : -1;
    const n = [r, g, b].map((v, k) => Math.min(255, Math.max(0, v + (k === c ? step : 0))));
    reach = !over && off(show(n[0], n[1], n[2]), c) < 0 !== low ? 'near' : low ? 'ceiling' : 'floor';
  }
  if (p.own) shownAs(hex, m, p);
  return { hex, facing: [p.nx, p.ny], reach, shown: bestHex, miss, err: Math.round(err * 10) / 10, snap: ownStep(m, p, OUT) ?? (m.palette && snapEntry(bestHex, m.palette)) };
}

/**
 * The way back from rampShown: a ramp written as it must SHOW → for every step what to paint, and which way its px face. With where.body all
 * steps are about one paint and the light makes the difference: what looks modelled, and what the `light` view shows as form.
 * @param {ArrayLike<number>} ramp 0xRRGGBB, as shown @param {LightModel} m @param {Where} [where]
 */
export const rampFor = (ramp, m, where = {}) => Array.from(ramp, (want, step) => ({ step, want, ...albedoFor(want, m, where) }));

// ---- lamps, and one buffer ---------------------------------------------------------------------------------------

const FOOT = { x: 0, y: 0, rise: 0, flat: 1, tall: 0 };
/**
 * Where the lamps ask from (the composite's pointLight): the px itself or, on a floor seen from above (env.lights.floor), the place on the
 * floor its foot stands on, a little before a face. x, y = px from the px to it; rise = px it stands over the floor; flat = the slant;
 * tall = px along the floor that a px of height counts for (0: no floor). One record, filled again by every call.
 * @param {LightModel} m @param {Px} p its zb, nx, ny
 */
export function footOf(m, p) {
  const F = m.E.floor, on = F[0] > 0.5;
  FOOT.rise = on ? Math.max(F[0] - p.zb, 0) : 0; FOOT.flat = F[1]; FOOT.tall = on ? 1 / Math.sqrt(Math.max(1 - F[1] * F[1], 0.04)) : 0;
  FOOT.x = on ? p.nx * 2.5 : 0; FOOT.y = on ? FOOT.rise + p.ny * F[1] * 2.5 : 0;
  return FOOT;
}
const NO_FLOOR = Object.freeze({ x: 0, y: 0, rise: 0, flat: 1, tall: 0 });
/**
 * How high over the floor the light of a lamp runs, `t` = 0..1 of the way from a px to it (the composite's g_ray): a footprint whose occ byte
 * is 128 + h stands h px high and stops only what runs lower. -1 where every footprint stops it: no floor, a spot, a tube, a lamp no higher
 * than a px that looks up, a face turned from the lamp (its own body is in the way).
 * @param {LightModel} m @param {Px} p its zb, nx, ny @param {any} l an addLight() record @param {number} dx @param {number} dy px from the
 *   place footOf gives to the lamp's foot @param {number} t
 */
export function rayHeight(m, p, l, dx, dy, t) {
  if (!(m.E.floor[0] > 0.5) || l.kind === 'spot' || l.kind === 'tube') return -1;
  const f = footOf(m, p), lift = Math.max(0, l.lift ?? 0), sky = Math.sqrt(Math.max(1 - p.nx * p.nx - p.ny * p.ny, 0));
  return p.nx * dx + (p.ny * dy) / f.flat + sky * (lift - f.rise) * f.tall > 0 ? f.rise + (lift - f.rise) * t : -1;
}

const RAY = [0, 0], LEAVE = [0, 0];
/**
 * A wide spot (addLight width): v, from a px to the lamp, becomes from the px to the place on the glass where its light leaves it, on
 * the ray from the tip of the cone. Returns how many times farther that tip is (1: a plain spot), 0 behind the glass.
 * @param {any} l @param {number[]} v
 */
function fromGlass(l, v) {
  const b = spotBack(l.width ?? 0, Math.cos((l.angle ?? 25) * DEG));
  if (!(b > 0)) return 1;
  const dir = l.dir ?? Math.PI / 2, c = Math.cos(dir), s = Math.sin(dir), al = -v[0] * c - v[1] * s, k = al / (al + b);
  if (!(al > 0)) return 0;
  v[0] = (v[0] - c * b) * k; v[1] = (v[1] - s * b) * k;
  return 1 / k;
}
/**
 * Where the march from a px to a lamp ends, for addLamp's `vis`: [dx, dy] from the px (one array, used again by the next call). dx, dy
 * lead to the lamp; the light of a wide spot leaves its glass beside that, and a lamp's own housing (addLight front) stops
 * nothing, so the march ends before it. null: the px lies in that housing and nothing stands in between.
 * @param {any} m lightModel() @param {any} l @param {number} dx @param {number} dy @returns {number[]|null}
 */
export function lampRay(m, l, dx, dy) {
  RAY[0] = dx; RAY[1] = dy;
  if (l.kind === 'spot' && l.width > 0) fromGlass(l, RAY);
  const front = m.E.floor[0] > 0.5 ? 0 : Math.round(l.front ?? 0);
  if (!(front > 0)) return RAY;
  if (l.kind === 'tube') { const hx = ((l.x1 ?? l.x) - (l.x0 ?? l.x)) / 2 || 0, hy = ((l.y1 ?? l.y) - (l.y0 ?? l.y)) / 2 || 0, t = Math.min(1, Math.max(-1, -(dx * hx + dy * hy) / Math.max(hx * hx + hy * hy, 1e-6))); RAY[0] += hx * t; RAY[1] += hy * t; }
  const d = Math.hypot(RAY[0], RAY[1]);
  if (d <= front) return null;
  RAY[0] *= (d - front) / d; RAY[1] *= (d - front) / d;
  return RAY;
}

const PANE = createLightShape();
/** what a pane gives a px @param {ReturnType<typeof createResolvedEnv>} E @param {Px} p @param {any} l @param {number} dx @param {number} dy px from the px to its corner x, y */
function panePx(E, p, l, dx, dy) {
  setLightShape(PANE, l, 6);
  const lv = paneShare(PANE, l.x - dx - PANE.mx, l.y - dy - PANE.my), flat = p.nx * p.nx + p.ny * p.ny > 0.001 ? Math.min(1.5, Math.max(0.5, 1 - E.ptN[0] * (p.nx * PANE.dx + p.ny * PANE.dy))) : 1;
  for (let c = 0; c < 3; c++) p.lamp[c] += (E.ptColor[3] > 0.5 ? E.ptColor[c] : (l.color ?? WHITE3)[c]) * E.ptTint[c] * (l.intensity ?? 1) * E.pt[0] * E.ptV[0] * lv * flat;
}

/**
 * Add what one analytic light gives a px to p.lamp (on a glossy px to p.spec, and what the air shows of it to p.beam, where the caller
 * gave it a record of its own, createLitAir(); a px behind the play plane, sky included, takes that alone): the composite's pointLight for one
 * light. A spot is a plain cone and a tube its nearest
 * point; cookies, soft cone edges, breath and dither are left out. A lamp with a `plane` (env.lamps) lights px behind the play plane, and
 * only those; which layer the px is of is the caller's to know. On a floor seen from above (env.lights.floor) the light runs along the
 * floor, from the px's foot (footOf) to the lamp's, `lift` px under it.
 * @param {LightModel} m @param {Px} p its nx, ny, gloss, zb, occ, thr; lamp, spec and beam are written @param {any} l an addLight() record, or a lamp of env.lamps
 * @param {number} dx @param {number} dy px from the px TO the light (a tube: to its middle)
 * @param {number} [vis] 0..1 share the solids between let through @param {number} [wob] the px's falloff noise, about −0.5..0.5
 */
export function addLamp(m, p, l, dx, dy, vis = 1, wob = 0) {
  const far = !!l.plane, E = m.E, kind = l.kind ?? (far ? 'point' : ''), k = E.pt[0], T = E.ptT, V = E.ptV, int = l.intensity ?? 1, pool = !LAMPS.has(kind);
  let gain = int, rad = l.radius ?? (far ? 64 : kind === 'pane' ? 1 : 0);
  const show = l.scatter === undefined || l.scatter === null ? (kind === 'point' || kind === 'spot' || kind === 'tube') && !l.soft ? E.airShow : 0 : Math.min(1, l.scatter);
  const back = p.zb / 255 > m.D.behind, beam = show > 0 && E.scat[0] > 0 && !far && p.beam !== DARK3 && ((p.zb > E.scat[3] && (back || p.occ < 0.5) && !(l.z > 0 && !(E.floor[0] > 0.5) && p.zb < m.D.zToByte(l.z) + 2)) || (l.front > 0 && !lampRay(m, l, dx, dy)));
  const lands = back === far && l.land !== false && l.land !== 0, tones = E.scat[1];
  if (!(k > 0 && int > 0 && rad > 0) || (!lands && !beam)) return;
  if (l.on && (p.zb < m.D.zToByte(Math.min(l.on[0], l.on[1])) || p.zb > m.D.zToByte(Math.max(l.on[0], l.on[1])))) return;
  if (kind === 'pane') { if (lands) panePx(E, p, l, dx, dy); return; }
  if (kind === 'spark') { gain = E.spark[0] * Math.min(1.6, Math.max(int, E.spark[2] * Math.min(1, int * 10))); rad *= E.spark[1]; }
  else if (kind === 'glow') { gain = int * E.glowL[0]; rad *= E.glowL[1]; }
  else if (pool) { if (!(E.pool[0] > 0 && int >= E.pool[2] && rad >= 24)) return; gain = E.pool[0] * Math.min(1.5, int); rad *= E.pool[1]; }
  if (!(gain > 0.004)) return;
  const foot = far ? NO_FLOOR : footOf(m, p), lift = foot.tall > 0 ? Math.max(0, l.lift ?? 0) : 0, up = kind === 'spot' || kind === 'tube' ? 0 : (lift - foot.rise) * foot.tall;
  dx -= foot.x; dy += lift - foot.y;
  if (kind === 'tube') { const hx = ((l.x1 ?? l.x) - (l.x0 ?? l.x)) / 2 || 0, hy = ((l.y1 ?? l.y) - (l.y0 ?? l.y)) / 2 || 0, t = Math.min(1, Math.max(-1, -(dx * hx + dy * hy) / Math.max(hx * hx + hy * hy, 1e-6))); dx += hx * t; dy += hy * t; }
  // smooth air (scatter.levels 0) has a smooth rim, `edge` px wide; the surface light is cut at the middle of it. In steps the side of a
  // beam is broken by what floats there (wob: the px's noise), near the lamp by less than its own width
  let rim = 1, past = false, side = 0;
  if (kind === 'spot') {
    LEAVE[0] = dx; LEAVE[1] = dy;
    const tip = l.width > 0 ? fromGlass(l, LEAVE) : 1;
    if (!tip) return;
    dx = LEAVE[0]; dy = LEAVE[1];
    const dir = l.dir ?? Math.PI / 2, half = (l.angle ?? 25) * DEG, c = Math.cos(dir), s = Math.sin(dir), sa = Math.sin(half), e = tip * (-sa * (dx * c + dy * s) - Math.cos(half) * Math.abs(dy * c - dx * s));
    past = e < 0;
    const wide = tip * Math.hypot(dx, dy) * sa;
    side = Math.min(1, Math.max(0, 1 - e / Math.max(wide, 1)));
    if (beam && tones < 0) { rim = e + Math.min(2 * E.airK[3], 0.6 * wide) * wob + (p.thr - 0.5) * Math.min(E.scat[2], 0.5 * wide) >= 0 ? 1 : 0; if (past && !rim) return; }
    else if (beam && tones === 0) { const hw = Math.min((l.edge ?? 2) / 2, half < Math.PI / 2 ? 0.25 * wide : Infinity); rim = hw > 0 ? smooth(-hw, hw, e) : past ? 0 : 1; if (!(rim > 0)) return; }
    else if (past) return;
  }
  // (a tube is not slanted, as in the shader)
  const dist = Math.hypot(dx, dy), deep = kind === 'tube' ? dy : dy / foot.flat, de = kind === 'tube' ? dist : Math.hypot(dx, deep / (l.aspect > 0 ? l.aspect : 1), up), fall = Math.max(1, rad * E.pt[1]);
  const reach = lampReach(E, rad, show, !!l.soft || kind === 'tube' || (kind === 'spot' && !!l.cookie && (!!l.cookie.rows || l.cookie.kind === 'rings')));
  if (de >= reach) return;
  const own = E.ptColor[3] > 0.5 && kind !== 'glow' && !(pool && E.pool[3] > 0.5) ? E.ptColor : l.color ?? WHITE3;
  // the beam: what the air in front of the px scatters of the light, whatever way the px faces: the steps of gfx/air.js, else tones that are added
  if (beam) {
    const n = tones, r = kind === 'spot' ? 1 : E.airH[0], f = fall / r, z = n === 0 ? Math.exp(-reach / fall) : 0, a = ((Math.exp(-de / fall) - z) / (1 - z)) * rim * vis, air = /** @type {number[]} */ (p.beam);
    if (n < 0) {
      const at = a ** r, y = luma(own[0] * E.ptTint[0], own[1] * E.ptTint[1], own[2] * E.ptTint[2]) * gain * show * E.scat[0];
      const push = 1 + (2 * wob * Math.min(E.airK[3], 0.5 * f) + (p.thr - 0.5) * Math.min(E.scat[2], f)) / f;
      addAirStep(air, airTones(own[0] * E.ptTint[0], own[1] * E.ptTint[1], own[2] * E.ptTint[2], TONES), airStrength(y), at, kind === 'spot', side, push);
    } else {
      const lit = n === 0 ? a * (1 + wob * E.ptW[0]) : Math.min(n, Math.max(0, Math.floor(a * n + 0.5 + (p.thr - 0.5) * Math.min(1, (n * a * E.scat[2]) / fall)))) / n;
      for (let c = 0; c < 3; c++) air[c] += own[c] * gain * E.ptTint[c] * lit * show * E.scat[0];
    }
    if (past || !lands) return;
  }
  let u = Math.exp(-de / fall);
  if (l.soft) { const s = de / (-Math.log(T[2]) * fall), h2 = 1 / (Math.pow(T[2] / T[1], -2 / 3) - 1); u = T[1] * Math.pow(1 + (s * s) / h2, -1.5); }
  const nk = pool && E.ptW[2] >= 0 ? E.ptW[2] : E.ptN[0], nr = Math.max(0.5, Math.min(nk, 0.75));
  const before = l.z > 0 && !(E.floor[0] > 0.5) && p.zb < m.D.zToByte(l.z);     // it stands between the lamp and the viewer: lit from behind
  if (p.transl > 0 && !far) {
    // a thin px: what falls on its far side comes through (composite.glsl.js g_thin)
    const f = (p.nx * dx + p.ny * dy) / Math.max(dist, 1), own = before ? 1.5 * smooth(0.2, 0.75, f) : p.nx * p.nx + p.ny * p.ny > 0.001 && dist > 1 ? Math.min(1 + nr, Math.max(1 - nr, 1 + nk * f)) : 1;
    u *= Math.max(own, p.transl * (before ? 1.5 : dist > 1 ? 1 + nk * Math.abs(f) : 1));
  } else if (before) u *= 1.5 * smooth(0.2, 0.75, (p.nx * dx + p.ny * dy) / Math.max(dist, 1));
  else if (p.nx * p.nx + p.ny * p.ny > 0.001 && dist > 1) {
    const low = Math.min(up, 0), sky = Math.sqrt(Math.max(1 - p.nx * p.nx - p.ny * p.ny, 0)), facing = (p.nx * dx + p.ny * deep + sky * low) / Math.hypot(dx, deep, low);
    u *= Math.min(1 + nr, Math.max(1 - nr, 1 + nk * facing));
    if (low < 0) u *= 1 + (smooth(0, 0.6, facing) - 1) * sky;                 // (a pitched roof over a lantern)
  }
  u *= vis;
  // u → value: the falloff's steps, then flat levels (lights.levels; a spark's and a pool's own)
  const lv = E.ptQ[0], end = T[2] * E.ptQ[1], flat = kind === 'spark' ? E.ptDith[1] : pool ? E.poolQ[0] : 0;
  let v = lv < -0.5 ? (u >= T[0] ? V[0] : u >= T[1] ? V[1] : u >= T[2] ? V[2] : 0)
    : u >= T[0] ? V[0] : u >= T[1] ? V[1] + ((V[0] - V[1]) * (u - T[1])) / (T[0] - T[1]) : u >= T[2] ? V[2] + ((V[1] - V[2]) * (u - T[2])) / (T[1] - T[2]) : V[2] * clamp01((u - end) / Math.max(T[2] - end, 1e-4));
  if (lv > 0.5) v = Math.floor((v / V[0]) * lv + 0.5) * (V[0] / lv);
  v *= 1 + wob * (kind === 'spark' ? E.ptW[1] : pool ? E.poolQ[2] : E.ptW[0]);
  if (flat > 0.5) v = Math.floor((v / V[0]) * flat + 0.5) * (V[0] / flat);
  const hot = smooth(0.5 * (T[1] + T[0]), T[0], u), gl = p.gloss > 0 && !far && !before ? glossLevel(p.nx, p.ny, dx, dy, Math.max(fall, 1)) * vis : 0;
  const lamp = /** @type {number[]} */ (p.lamp), spec = /** @type {number[]} */ (p.spec);
  for (let c = 0; c < 3; c++) {
    const col = own[c] * gain * E.ptTint[c];
    lamp[c] += col * (1 + (E.ptNear[c] - 1) * hot) * v * k;
    if (gl > 0) spec[c] += col * gl;
  }
}
const TONES = new Float64Array(6), TINT = new Float64Array(2), LAMPS = new Set(['point', 'spark', 'glow', 'spot', 'tube', 'pane']), WHITE3 = Object.freeze([1, 1, 1]), DEG = Math.PI / (2 * 90);

/**
 * The light an addLight() record adds to a play-plane px dx, dy px away from it, or a lamp of env.lamps to a px of its layer, nothing
 * between them (for `where.lamp`).
 * @param {LightModel} m @param {{ plane?: string, kind?: string, color?: ArrayLike<number>, radius: number, intensity?: number, soft?: boolean, aspect?: number }} light
 * @param {number} dx @param {number} dy @param {ArrayLike<number>} [normal] the px's [nx, ny] (flat) @returns {number[]} linear [r, g, b]
 */
export function lampLight(m, light, dx, dy, normal = DARK3) {
  const lamp = [0, 0, 0], p = { ...createPx(m), nx: normal[0], ny: normal[1], lamp };
  if (light.plane) p.zb = Math.ceil(m.D.behind * 255);
  addLamp(m, p, light, -dx, -dy);
  return lamp;
}

/** Read a px's bytes from a baked buffer. @param {Px} p @param {{ albedo: Uint8Array, aux: Uint8Array, mat?: Uint8Array | null }} pb @param {number} q the px's index */
export function readPx(p, pb, q) {
  const u = pb.aux, i = q * 4;
  p.zb = u[i]; p.occ = pb.albedo[i + 3] / 255; p.emis = u[i + 1] / 255; p.nx = (u[i + 2] - 128) / 127; p.ny = (u[i + 3] - 128) / 127;
  if (pb.mat) { materialPx(p, pb.mat[q * 2]); p.ao = pb.mat[q * 2 + 1] / 255; } else { p.ao = 0; materialPx(p, 0); }
}

const SHADE_BUFFER_OPTIONS = takes('shadeBuffer', 'scale x y w h bg model depth lamps');

/**
 * An sRGB picture of ONE baked buffer under an environment: every px in its own light, graded, not snapped (px whose material keeps to a ramp: on its steps).
 * @param {{ w: number, h: number, albedo: Uint8Array, aux: Uint8Array, mat?: Uint8Array | null }} pb a PixelBuf
 * @param {any} [env] a LightEnv (every field optional)
 * @param {{ scale?: number, x?: number, y?: number, w?: number, h?: number, bg?: number, model?: LightModel, depth?: any,
 *   lamps?: ReadonlyArray<{ x: number, y: number, color: ArrayLike<number>, radius: number, kind?: string, intensity?: number }> }} [o]
 *   scale: whole upscale (1) · x, y, w, h: a crop · bg: 0xRRGGBB of empty px (0x202428) · lamps: addLight() records in px of the
 *   buffer (kind 'point'), or with a `plane` where the buffer is a background layer · depth: the depth model · model: a
 *   lightModel to use instead of env and depth
 * @returns {{ width: number, height: number, data: Uint8Array }} row 0 on top
 */
export function shadeBuffer(pb, env = {}, o = {}) {
  SHADE_BUFFER_OPTIONS(o);
  const m = o.model ?? lightModel(env, { depth: o.depth }), sc = Math.max(1, Math.round(o.scale ?? 1)), bg = o.bg ?? 0x202428;
  const x0 = Math.max(0, Math.round(o.x ?? 0)), y0 = Math.max(0, Math.round(o.y ?? 0));
  const W = Math.max(0, Math.min(pb.w - x0, Math.round(o.w ?? pb.w - x0))), H = Math.max(0, Math.min(pb.h - y0, Math.round(o.h ?? pb.h - y0)));
  const out = new Uint8Array(W * sc * H * sc * 4), a = pb.albedo, p = createPx(m), lamp = new Float64Array(3), spec = new Float64Array(3), beam = createLitAir(), c = new Float64Array(3);
  const lamps = (o.lamps ?? []).map((l) => ({ kind: 'point', ...l }));
  p.lamp = lamp; p.spec = spec; p.beam = beam;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = x + x0, py = y + y0, q = py * pb.w + px, i = q * 4;
    let hex = bg;
    if (pb.aux[i]) {
      readPx(p, pb, q);
      p.hx = px; p.hy = py;
      lamp.fill(0); spec.fill(0); beam.fill(0);
      for (const l of lamps) addLamp(m, p, l, l.x - (px + 0.5), l.y - (py + 0.5));
      shadePx(m, p, S2L[a[i]], S2L[a[i + 1]], S2L[a[i + 2]], c);
      hex = ownStep(m, p, c)?.hex ?? gradeColor(c, gradeOf(m, LK));
    }
    for (let j = 0; j < sc; j++) for (let k = 0; k < sc; k++) {
      const w4 = ((y * sc + j) * W * sc + x * sc + k) * 4;
      out[w4] = hex >> 16; out[w4 + 1] = (hex >> 8) & 255; out[w4 + 2] = hex & 255; out[w4 + 3] = 255;
    }
  }
  return { width: W * sc, height: H * sc, data: out };
}
