// @ts-check
// MATERIAL LIGHT PROPS — how a px answers light, as a row of a small table. Runs in the browser and in Node.
//
// A px of the G-buffer carries two more bytes (PixelBuf.mat, the gMat attachment): [id, ao].
//   id  0..63  a row of MATERIAL_TABLE, the props below. Row 0 is plain shading: a scene that never names a material is
//              unaffected.
//   ao  0..255 baked contact / crevice occlusion (paint/rimbake.js bakeOcclusion): dims the fill and, less, the key.
//
// The light operators never ask WHAT a px is, only what its row says (passes/composite, sun, shafts, fx):
//   ramp     [0x…] THE PX KEEPS TO ITS OWN TONES: these colours, dark to light, 1 to 16 of them. Without it a lit px is
//                  albedo × light, then the nearest colour of the WHOLE palette: a green under an orange lamp ends in some
//                  brown. With it the light only picks the step: your tones, your contrast, clean edges. See materialId
//   contrast 1/16..7.9  (1) how far the light moves a px along its ramp: 2 = twice as far, 0.5 = half
//   receive  0..2  share of the key, the bounce and the lamps the px takes on top of the fill: L = fill + receive ×
//                  (key + GI + lamps). < 1 = a surface that shows a coloured lamp less as a tint of its albedo and more as
//                  gloss and as a reflection (a liquid, glass, lacquer)
//   key      0..1  (1) share of the key alone, with its gloss and what shines through. 0 = the sun never gets there, lamps
//                  do: the inside of a room, a wall painted with its own daylight
//   lamps    0..2  (1) share of the lamps alone (addLight, env.lamps), gloss included. 0 = a lamp's own housing, a figure
//                  that keeps its tones beside a fire; the key and the bounce stay
//   rim      bool  (true) false: no env.rim on the px
//   cast     bool  (true) false: no shadow of the key from the px, on what stands behind it or along the play plane. A
//                  solid px (occ >= 128) still stops lamps
//   shafts   bool  (true) false: the px does not stop env.shafts: a lip, a wire, a veil before the opening
//   gloss    0..1  adds the LIGHT'S OWN colour in at most two flat levels where the px's normal faces the mirror
//                  direction of the key or of a lamp; held under the bloom threshold
//   transl   0..1  light THROUGH the px: albedo × transl × (the key the front does not get: a px facing away from it, or
//                  a key that stands behind the scene) + the area glow at the px's own layer position + what a lamp sheds on
//                  its far side: a leaf, a wing, a paper shade beside a lamp or before it (addLight z)
//   reflect  0..1  the px shows a reflection: fx.style({ onMat: true }) lands only where reflect > 0, alpha × reflect
//                  (gfx/reflect.js createReflection); a baked reflection reads it as its own strength
//   unlit    bool  the px outputs its albedo as the final tone: no key, fill, GI, lamps, toe, cap, bloom or dither.
//                  Haze and fx still apply. Framing ink, a title card, a silhouette that light must not wash, a painted
//                  sky (z 1): there env.sky.gain moves the tone, and that of a ramp along it (at 1 it is as painted), and
//                  the glow of a lamp or a sun lies over it as over any sky
//   cycle    1..4  COLOUR CYCLING: the px takes part in env.cycles[cycle - 1] (0 = none)
//
// env.cycles = [{ colors: [0xRRGGBB, ...], period, dir, step }], at most 4: a ring of palette colours that turns, for what
// flows, blinks or fills: lava, a belt, a sign, a gauge. A px painted colors[k] shows colors[k - 1] one step later, colors[k - 2] after two:
// the picture moves along the ring without a new px drawn. Paint the bands in the order of the ring, one step per px or two.
//   colors  2 to 32 entries of env.palette, each once (one that is not there, or twice in the ring, is left out with a line
//           on the console)
//   period  (1) seconds for a full turn. With env.loop set it is held to a whole number of turns, so t = 0 and t = T match
//   dir     (1) 1: colours travel from the first entry toward the last; -1: back
//   step    (none) the step the ring stands at, a number of either sign (floored), in place of the clock; period is then not
//           read. A sign that moves on the beat, a belt that changes speed (add its steps up), a gauge: cells painted in the
//           dark half of [dark a, dark b, lit a, lit b], dir -1, step = cells lit. In a loop: a function of t mod T
// It works on FINISHED colours, after light and the palette snap: a px whose finished colour is not in the ring stays. So
// give the material unlit: true (the tone is the painted one), or make it emissive and list the ramp its px end in. Light,
// bloom and shadows never see it: a lit px that turns from a dark entry to a light one seems to blink. For light that
// moves, move a lamp (r.addLight). With env.paletteB mixed in, the B colours stand still. Marks held to a ramp do not turn.
// (gfx/passes/lut.js turns the rings: ringStep, ringTable.)
//
//   pb.brush({ mat: { reflect: 0.6, receive: 0.4, gloss: 0.5 } }).rect(...)      // any painter, any plane
//   pb.brush({ mat: { ramp: BARK, contrast: 2 } }).put(x, y, BARK[3])            // keeps to its own seven tones
//   paintSurface(pb, shape, form, { ramp: BARK, light: { ramp: true } })         // … which the painter knows already
//   batch.style({ mat: materialId({ unlit: true }) })                            // dynamic primitives
//
// Values are held in 1/16 steps, so the same props always give the same id. 64 rows per page; past that materialId
// throws (merge materials that differ by less than a step).

import { often, takes } from '../core/options.js';
import { hexToLinear, hexToOklab, oklabToHex, RAMP_STEPS, rampSteps, rampTexels } from './palette.js';

/** @typedef {{ receive?: number, gloss?: number, transl?: number, reflect?: number, unlit?: boolean, cycle?: number, lamps?: number, key?: number,
 *   rim?: boolean, cast?: boolean, shafts?: boolean, ramp?: ArrayLike<number> | ArrayLike<number>[] | null, contrast?: number }} LightProps */

export const MAT_MAX = 64;
/** ramps one material can keep to (the light's colour picks among them) */
export const MAT_RAMPS = 3;
/** distinct ramps all materials of a page have between them */
export const HELD_MAX = 127;
/** env.cycles a material can name */
export const CYCLE_MAX = 4;
/** floats per row: receive, gloss, transl, reflect, unlit, cycle, lamps, key, rim, cast, shafts */
export const MAT_STRIDE = 11;
/** a shader multiplies the table texture's receive and lamps channels by this (bytes hold the share × 112) */
export const MAT_RECEIVE_SCALE = 255 / 112;
/** what a switch that is off adds to the table's last byte, whose upper five bits hold key × 16 */
export const MAT_OFF = Object.freeze({ rim: 1, cast: 2, shafts: 4 });
const PLAIN = [1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1];
/** rows of MAT_STRIDE floats; row 0 = plain shading, and so are the rows not in use */
export const MATERIAL_TABLE = new Float32Array(MAT_MAX * MAT_STRIDE).map((_, i) => PLAIN[i % MAT_STRIDE]);

const Q = 16;
/** a row as one number: every field a digit of its own (sixteenths; cy 0..4, off a sum of MAT_OFF), 45 bits */
const rowKey = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ t, /** @type {number} */ f, /** @type {number} */ u, /** @type {number} */ cy, /** @type {number} */ l, /** @type {number} */ k, /** @type {number} */ off) =>
  r + 64 * (g + 32 * (t + 32 * (f + 32 * (u + 2 * (cy + 8 * (l + 64 * (k + 32 * off)))))));
const PLAIN_KEY = rowKey(Q, 0, 0, 0, 0, 0, Q, Q, 0);
/** @type {Map<number, number>} row key → id */
const IDS = new Map([[PLAIN_KEY, 0]]);
let count = 1, version = 1;
/** the ids whose px throw no shadow of the key (cast) and cut no shaft (shafts), 32 bits a word: what the passes test a px's id against */
const OFF_CAST = new Int32Array(MAT_MAX / 32), OFF_SHAFTS = new Int32Array(MAT_MAX / 32);

// ramps: what materials keep to. A row of the table has the ids of its ramps and its contrast beside it (MATERIAL_RAMPS)
/** the ramps by id, 1 …: dark to light @type {number[][]} */
const HELD = [[]];
/** its colours as text → id @type {Map<string, number>} */
const HELD_IDS = new Map();
/** an array given before → its id. Its colours are compared all the same: it may have been written to since @type {WeakMap<object, number>} */
let heldOf = new WeakMap();
/** ramps and contrast as one number → (row key → id) @type {Map<number, Map<number, number>>} */
const HELD_ROWS = new Map();
/** 4 bytes a row: up to MAT_RAMPS ramp ids (0 = none), contrast × 16 */
export const MATERIAL_RAMPS = new Uint8Array(MAT_MAX * 4);
/** the ids that keep to a ramp, 32 to a word */
const HELD_BITS = new Int32Array(MAT_MAX / 32);

/** @param {ArrayLike<number>} colors @param {string} name */
function heldId(colors, name) {
  const seen = colors && typeof colors === 'object' ? heldOf.get(colors) : undefined, S = seen === undefined ? null : HELD[seen];
  if (S && S.length === colors.length) {
    let i = 0;
    while (i < S.length && S[i] === colors[i]) i++;
    if (i === S.length) return /** @type {number} */ (seen);
  }
  const steps = rampSteps(name, colors, 'materialId'), text = steps.join();
  let id = HELD_IDS.get(text);
  if (id === undefined) {
    if (HELD.length > HELD_MAX) throw new RangeError(`materialId: more than ${HELD_MAX} distinct ramps in the materials of one page`);
    id = HELD.length; HELD.push(steps); HELD_IDS.set(text, id);
  }
  heldOf.set(colors, id);
  return id;
}

/** The ramps and the contrast of a set of props as one number, 7 bits each; 0 = it keeps to no ramp. @param {LightProps} props */
function heldKey(props) {
  const q = /** @type {any} */ (props).ramp, c = props.contrast;
  if (q === true) throw new TypeError('materialId: ramp: true is for a painter that knows its ramp (paintSurface); here give the colours, dark to light');
  if (q === undefined || q === null || q === false) {
    if (c !== undefined && c !== null && c !== 1) throw new RangeError('materialId: contrast is how far the light moves a px along its ramp: give `ramp` with it');
    return 0;
  }
  if (props.unlit) throw new TypeError('materialId: a px of an unlit material shows the tone it is painted with, no light picks its step: leave out `unlit` or `ramp`');
  const n = c === undefined || c === null ? Q : Math.round(+c * Q);
  if (!(n >= 1 && n <= 127)) throw new RangeError(`materialId: contrast ${c} is outside 1/${Q} … 7.9 (1 = as the light falls, 2 = twice as far along the ramp)`);
  if (typeof q !== 'object' || typeof q[0] !== 'object') return (heldId(q, 'ramp') << 7) | n;
  if (q.length > MAT_RAMPS) throw new RangeError(`materialId: ramp: ${q.length} ramps, at most ${MAT_RAMPS} (one for each colour of light)`);
  let key = 0;
  for (let i = q.length - 1; i >= 0; i--) key = key * 128 + heldId(q[i], q.length > 1 ? `ramp ${i + 1}` : 'ramp');
  return key * 128 + n;
}

const q01 = (/** @type {any} */ v, /** @type {number} */ d, /** @type {number} */ hi) => {
  const n = v === undefined || v === null ? d : +v;
  return Math.max(0, Math.min(hi * Q, Math.round((n === n ? n : d) * Q)));
};

const OPTIONS = often(takes('materialId', 'receive gloss transl reflect unlit cycle lamps key rim cast shafts ramp contrast'));

/**
 * The table row of a set of light props (made on first use). The same props, held to 1/16, give the same id; `{}`,
 * null and undefined give 0 (plain shading). A number is taken as an id and returned.
 *
 * ramp: a surface that keeps to its own tones. Paint its tones and marks, mid-ramp, and give the form its normals: the key and
 * the lamps carry a px up its ramp, shade and cast shadow carry it down. Light 1 shows the px as painted. All tones of the material
 * move alike, as far as the light carries the middle of the ramp: marks stay apart in deep shade, until the ramp ends. So it has
 * to start as dark as the scene gets. Such a px has no glow of its own from being bright: only `emis` blooms.
 *   contrast  light seldom doubles a tone, so a plain ramp moves a step or two; more contrast uses more of the ramp
 *   ramp: [DAY, LAMP]   up to three ramps: the light's STRENGTH picks the step, its COLOUR the ramp. The first is the stuff in
 *             white light, the others are the same stuff under a coloured one, by hand or by lampRamp(DAY, colour) (gfx/palette.js).
 *             What light a ramp is for is read from the ramps themselves: the one that turns the first into it
 *   dither    env.grade.dither, as everywhere: 0 = hard steps. A px lit by a lamp near it is not dithered
 *   in front  smoke, a veil, a glass that covers half of a px or more takes it over (palette snap); less of it, a glow, haze and
 *             bloom only move the step. So a far plane in thick haze is better without, or with the haze in its ramp
 *   palette   every step has to be an entry of env.palette (buildPalette({ ramps })), of env.paletteB too while it is set.
 *             Such a surface needs no mixed tones there (mixRamps)
 * Marks (r.fx) have style({ ramp }) for the same thing.
 * @param {LightProps | number | null | undefined} props @returns {number} 0..63
 */
export function materialId(props) {
  OPTIONS(props);
  if (typeof props === 'number') {
    if (!(props >= 0 && props < MAT_MAX)) throw new RangeError(`materialId: id ${props} is outside 0..${MAT_MAX - 1}`);
    return props | 0;
  }
  if (!props) return 0;
  const r = q01(props.receive, 1, 2), g = q01(props.gloss, 0, 1), t = q01(props.transl, 0, 1), f = q01(props.reflect, 0, 1);
  const l = q01(props.lamps, 1, 2), k = q01(props.key, 1, 1), off = (props.rim === false ? MAT_OFF.rim : 0) + (props.cast === false ? MAT_OFF.cast : 0) + (props.shafts === false ? MAT_OFF.shafts : 0);
  const cy = props.cycle || 0;
  if (!(Number.isInteger(cy) && cy >= 0 && cy <= CYCLE_MAX)) throw new RangeError(`materialId: cycle ${props.cycle} is not 1..${CYCLE_MAX} (the place in env.cycles, counted from 1; 0 = none)`);
  const key = rowKey(r, g, t, f, props.unlit ? 1 : 0, cy, l, k, off), own = props.ramp === undefined && props.contrast === undefined ? 0 : heldKey(props);
  let rows = own ? HELD_ROWS.get(own) : IDS;
  if (!rows) HELD_ROWS.set(own, rows = new Map());
  const have = rows.get(key);
  if (have !== undefined) return have;
  if (count >= MAT_MAX) throw new RangeError(`materialId: more than ${MAT_MAX} distinct materials (light props are held in 1/16 steps: merge the ones that differ by less; each different ramp is one: give the whole ramp, not slices of it)`);
  const id = count++, o = id * MAT_STRIDE;
  MATERIAL_TABLE[o] = r / Q; MATERIAL_TABLE[o + 1] = g / Q; MATERIAL_TABLE[o + 2] = t / Q; MATERIAL_TABLE[o + 3] = f / Q;
  MATERIAL_TABLE[o + 4] = props.unlit ? 1 : 0; MATERIAL_TABLE[o + 5] = cy;
  MATERIAL_TABLE[o + 6] = l / Q; MATERIAL_TABLE[o + 7] = k / Q;
  MATERIAL_TABLE[o + 8] = off & MAT_OFF.rim ? 0 : 1; MATERIAL_TABLE[o + 9] = off & MAT_OFF.cast ? 0 : 1; MATERIAL_TABLE[o + 10] = off & MAT_OFF.shafts ? 0 : 1;
  if (off & MAT_OFF.cast) OFF_CAST[id >> 5] |= 1 << (id & 31);
  if (off & MAT_OFF.shafts) OFF_SHAFTS[id >> 5] |= 1 << (id & 31);
  if (own) {
    let v = Math.floor(own / 128);
    for (let i = 0; i < MAT_RAMPS; i++) { MATERIAL_RAMPS[id * 4 + i] = v % 128; v = Math.floor(v / 128); }
    MATERIAL_RAMPS[id * 4 + 3] = own % 128;
    HELD_BITS[id >> 5] |= 1 << (id & 31);
  }
  rows.set(key, id);
  version++;
  return id;
}

/** The props of a row (ramp: null, the one ramp, or the list of them). @param {number} id @returns {Required<LightProps>} */
export function materialProps(id) {
  const row = id >= 0 && id < count ? id | 0 : 0, o = row * MAT_STRIDE, T = MATERIAL_TABLE, ramps = materialRamps(row);
  return { receive: T[o], gloss: T[o + 1], transl: T[o + 2], reflect: T[o + 3], unlit: T[o + 4] > 0.5, cycle: T[o + 5],
    lamps: T[o + 6], key: T[o + 7], rim: T[o + 8] > 0.5, cast: T[o + 9] > 0.5, shafts: T[o + 10] > 0.5,
    ramp: ramps.length > 1 ? ramps : ramps[0] || null, contrast: ramps.length ? MATERIAL_RAMPS[row * 4 + 3] / Q : 1 };
}

/** The ramps a row keeps to, [] = none. @param {number} id @returns {number[][]} */
export function materialRamps(id) {
  /** @type {number[][]} */ const out = [];
  for (let i = 0; i < MAT_RAMPS; i++) { const h = MATERIAL_RAMPS[id * 4 + i]; if (h) out.push(HELD[h].slice()); }
  return out;
}

/** The ids that keep to a ramp, 32 to a word, kept up to date in place; all 0 while no material does. @returns {Int32Array} */
export const materialsHeld = () => HELD_BITS;

/**
 * Which of the ids `of` (32 to a word) the px of a rectangle have, added to `out`; it stops when it has met them all. A px that is not
 * there (z byte 0) has none. @param {Int32Array} out @param {ArrayLike<number>} of
 * @param {Uint8Array} mat a layer's material bytes @param {ArrayLike<number>} aux its aux bytes @param {number} w its width
 * @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1
 */
export function idsIn(out, of, mat, aux, w, x0, y0, x1, y1) {
  let a = 0, b = 0, last = -1;                              // last: an id that has nothing more to say, so a run of it costs one look a px
  for (let y = y0; y < y1; y++) for (let i = (y * w + x0) * 2, e = (y * w + x1) * 2; i < e; i += 2) {
    const id = mat[i];
    if (id === last) continue;
    const bit = 1 << (id & 31), low = id < 32;
    if (((low ? of[0] & ~a : of[1] & ~b) & bit) === 0) { last = id; continue; }
    if (aux[i * 2] === 0) continue;
    if (low) a |= bit; else b |= bit;
    last = id;
    if ((of[0] & ~a) === 0 && (of[1] & ~b) === 0) { out[0] |= a; out[1] |= b; return; }
  }
  out[0] |= a; out[1] |= b;
}

/**
 * The materials a list names (ids, light props), or the ones in a layer's material bytes (a Uint8Array: id, ao, id, ao …), 32 ids to a word.
 * @param {ArrayLike<LightProps | number | null | undefined>} mats @returns {Int32Array}
 */
export function idsOf(mats) {
  const out = new Int32Array(MAT_MAX / 32), bytes = mats instanceof Uint8Array;
  for (let i = 0; i < mats.length; i += bytes ? 2 : 1) { const id = materialId(mats[i]); out[id >> 5] |= 1 << (id & 31); }
  return out;
}

/**
 * The light that turns ramp A into ramp B: what each step of B is beside the colour of A at the same lightness, on average, as
 * [log(r / g), log(b / g)] of linear rgb ([0, 0] = white, [1.2, −1.8] a deep orange).
 * @param {number[]} A @param {number[]} B @returns {[number, number]}
 */
export function lightBetween(A, B) {
  const lab = A.map((c) => hexToOklab(c)), E = 0.002;
  let x = 0, y = 0, w = 0;
  for (const c of B) {
    const L = hexToOklab(c)[0];
    let i = 0;
    while (i < A.length - 1 && lab[i + 1][0] <= L) i++;
    const p = lab[i], q = lab[Math.min(i + 1, A.length - 1)], t = q[0] > p[0] ? Math.max(0, Math.min(1, (L - p[0]) / (q[0] - p[0]))) : 0;
    const a = hexToLinear(oklabToHex(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t)), b = hexToLinear(c);
    const l = [0, 1, 2].map((k) => Math.log((b[k] + E) / (a[k] + E)));
    x += L * (l[0] - l[1]); y += L * (l[2] - l[1]); w += L;
  }
  return w > 0 ? [x / w, y / w] : [0, 0];
}

/** The colour in the middle of a ramp: what the light does to it, it does to every step. @param {number[]} steps @returns {number} 0xRRGGBB */
export function rampMiddle(steps) {
  const a = hexToOklab(steps[(steps.length - 1) >> 1]), b = hexToOklab(steps[steps.length >> 1]);
  return oklabToHex((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

/**
 * Every ramp of the materials for the shader: (RAMP_STEPS + 1) × (HELD_MAX + 1) RGBA32F, row = its id in MATERIAL_RAMPS (palette.js
 * rampTexels). `of` (32 ids to a word): only those of these materials, the other rows empty. @param {ArrayLike<number> | null} [of] @returns {Float32Array}
 */
export function heldTexels(of = null) {
  const out = new Float32Array((RAMP_STEPS + 1) * 4 * (HELD_MAX + 1));
  if (!of) for (let i = 1; i < HELD.length; i++) rampTexels(out, i, HELD[i]);
  else for (let id = 1; id < count; id++) if ((of[id >> 5] >> (id & 31)) & 1) for (let k = 0; k < MAT_RAMPS; k++) { const h = MATERIAL_RAMPS[id * 4 + k]; if (h) rampTexels(out, h, HELD[h]); }
  return out;
}

/** One field of a row without an object (per-px code). @param {number} id @param {number} field 0 receive … 4 unlit, 5 cycle, 6 lamps, 7 key, 8 rim, 9 cast, 10 shafts */
export const materialField = (id, field) => MATERIAL_TABLE[(id < count ? id : 0) * MAT_STRIDE + field];

/** Rows in use (1 = only plain shading) and a counter that grows with every new row (the GPU table re-uploads on it). */
export const materialCount = () => count;
export const materialVersion = () => version;

/**
 * The ids a switch is off for, 32 to a word (bit id & 31 of word id >> 5), kept up to date in place: a uniform for the pass that asks it of
 * every px it looks at. All 0 while no material in use turns it off.
 * @param {'cast' | 'shafts'} what @returns {Int32Array}
 */
export const materialsOff = (what) => (what === 'cast' ? OFF_CAST : OFF_SHAFTS);

/** GLSL: `materialOff(mask, id)`, true when bit `id` of such a list is set */
export const MATERIAL_OFF_GLSL = 'bool materialOff(ivec2 mask, int id) { return (((id < 32 ? mask.x : mask.y) >> (id & 31)) & 1) == 1; }\n';

/** true when any row in use is unlit (the renderer's "a setting defeats the unlit tone" warning asks) */
export function materialsUnlit() {
  for (let i = 1; i < count; i++) if (MATERIAL_TABLE[i * MAT_STRIDE + 4] > 0.5) return true;
  return false;
}

/**
 * The table as bytes for a MAT_MAX × 4 RGBA8 texture: row 0 = receive × 112 / 255 (MAT_RECEIVE_SCALE: 1/16 steps are whole bytes), gloss,
 * transl, reflect; row 1 = unlit (255; 64 = it keeps to a ramp), cycle, lamps × 112 / 255, key × 16 in the upper five bits over the switches that are off (MAT_OFF);
 * row 2 = the light its second and its third ramp are for (lightBetween: two numbers each, 128 + 32 × the number; 0 = it has none);
 * row 3 = the middle of its first ramp (rampMiddle), contrast × 16.
 * @param {Uint8Array} [out] MAT_MAX × 4 × 4 bytes @returns {Uint8Array}
 */
export function materialBytes(out = new Uint8Array(MAT_MAX * 16)) {
  for (let i = 0; i < MAT_MAX; i++) {
    const o = i * MAT_STRIDE, T = MATERIAL_TABLE;
    out[i * 4] = Math.round(T[o] * 112); out[i * 4 + 1] = Math.round(T[o + 1] * 255);
    out[i * 4 + 2] = Math.round(T[o + 2] * 255); out[i * 4 + 3] = Math.round(T[o + 3] * 255);
    const u = (MAT_MAX + i) * 4;
    out[u] = T[o + 4] > 0.5 ? 255 : MATERIAL_RAMPS[i * 4] ? 64 : 0; out[u + 1] = T[o + 5]; out[u + 2] = Math.round(T[o + 6] * 112);
    out[u + 3] = Math.round(T[o + 7] * Q) * 8 + (T[o + 8] ? 0 : MAT_OFF.rim) + (T[o + 9] ? 0 : MAT_OFF.cast) + (T[o + 10] ? 0 : MAT_OFF.shafts);
    for (let k = 1; k < MAT_RAMPS; k++) {
      const id = MATERIAL_RAMPS[i * 4 + k], v = id ? lightBetween(HELD[MATERIAL_RAMPS[i * 4]], HELD[id]) : null, h = (MAT_MAX * 2 + i) * 4 + (k - 1) * 2;
      for (let c = 0; c < 2; c++) out[h + c] = v ? Math.max(1, Math.min(255, Math.round(128 + 32 * v[c]))) : 0;
    }
    const own = MATERIAL_RAMPS[i * 4], mid = own ? rampMiddle(HELD[own]) : 0, w = (MAT_MAX * 3 + i) * 4;
    out[w] = mid >> 16; out[w + 1] = (mid >> 8) & 255; out[w + 2] = mid & 255; out[w + 3] = own ? MATERIAL_RAMPS[i * 4 + 3] : 0;
  }
  return out;
}

/** Forget every row but 0 (tests; a tool that builds many unrelated scenes in one process). Ids baked into buffers
 *  that are still alive lose their meaning. */
export function resetMaterials() {
  for (let i = 0; i < MATERIAL_TABLE.length; i++) MATERIAL_TABLE[i] = PLAIN[i % MAT_STRIDE];
  IDS.clear(); IDS.set(PLAIN_KEY, 0); OFF_CAST.fill(0); OFF_SHAFTS.fill(0);
  HELD.length = 1; HELD_IDS.clear(); HELD_ROWS.clear(); heldOf = new WeakMap(); MATERIAL_RAMPS.fill(0); HELD_BITS.fill(0);
  count = 1; version++;
}
