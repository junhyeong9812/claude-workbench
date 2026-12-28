// @ts-check
// Palettes and the palette-snap LUT.
//
// A palette is an array of 0xRRGGBB colours (≤ 256). buildPaletteLUT() turns it into
//   lut      N³ RGBA8 volume indexed by the sRGB-encoded colour (x = r, y = g, z = b), each cell:
//              r = index of the nearest palette colour (Oklab)
//              g = index of its dither partner (the palette colour whose segment from the
//                  nearest passes closest to the target; never farther than maxDitherDist)
//              b = t·510, t ∈ [0, 0.5] = position of the target along nearest → partner
//   palette  256×1 RGBA8 row of the palette colours (exact sRGB bytes)
// The grade shader (shaders/lut.glsl.js) picks `partner` where a world-anchored Bayer threshold
// is below a function of t, so gradients become an ordered dither between the TWO nearest
// entries and exact palette colours pass through untouched (dead zone + pinning).
//
// Pure data: runs in the browser and in Node. LUTs are cached per palette.
//
// MAKING A PALETTE: the engine ships none. Build one from ramps in your own code —
//   const pal = buildPalette({ ramps: [rampFrom([0x1a1c2c, 0x5d8a6e, 0xd8e6b0], 6), rampFrom([0x2b1a14, 0xc86a3a], 5)], grey: 8 });
//   registerPalette('scene', pal);  env.palette = 'scene';   (or env.palette = pal — a STABLE array)
// — or extract one from a reference image (scripts: refkit palette). A palette covers each material's hue band with
// a 4–6 step ramp, ΔL ≈ 0.10–0.15 per step (MAX_DITHER_DIST must exceed the step or neighbours stop dithering), and
// holds the in-between tones light and glow need (a step above the darkest tone, a light step under the hottest).
// env.palette null / absent = no snap (colours pass through the grade unquantised).

import { often, takes } from '../core/options.js';
import { AIR_KINDS, airRow, hazeOver, stepsOver } from './air.js';

/** 0..255 sRGB byte → linear 0..1 */
const srgbToLinear = (/** @type {number} */ c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };

export const LUT_SIZE = 64;
/** Max distance between dither partners, measured as sqrt(ΔL² + (CHROMA_WEIGHT·Δab)²) in Oklab.
 *  It must exceed the palette's ramp step (ΔL ≈ 0.10–0.15), otherwise ramp neighbours silently
 *  stop dithering; the chroma weight keeps partners inside one ramp — without it greys dither
 *  into unrelated hues (a grey haze speckled with saturated accent colours). */
export const MAX_DITHER_DIST = 0.25;
export const DITHER_CHROMA_WEIGHT = 4;
const DEAD_ZONE = 0.08;

/** @type {Map<string, number[]>} */
const registry = new Map();
/** @type {Map<string, PaletteLUT>} */
const lutByName = new Map();
/** @type {WeakMap<object, PaletteLUT>} */
const lutByArray = new WeakMap();

/**
 * @typedef {Object} PaletteLUT
 * @property {number} size            N
 * @property {Uint8Array} data        N³·4 bytes (nearest, partner, t·510, 255)
 * @property {Uint8Array} palette     256·4 bytes, sRGB rgba
 * @property {number} count           number of palette colours
 * @property {number} buildMs
 */

/** Register a named palette (e.g. a scene or mood name). Replacing a name drops its cached LUT.
 * @param {string} name @param {number[]} colors 0xRRGGBB, at most 256 */
export function registerPalette(name, colors) {
  registry.set(name, colors);
  lutByName.delete(name);
  building.delete(name);          // a background build of the old colours is abandoned
}
/** @returns {number[]|undefined} */
export const getPalette = (name) => registry.get(name);
export const paletteNames = () => [...registry.keys()];

/** 0xRRGGBB → linear-light [r,g,b] in 0..1 (LightEnv colours are linear). */
export function hexToLinear(hex) {
  return [srgbToLinear((hex >> 16) & 255), srgbToLinear((hex >> 8) & 255), srgbToLinear(hex & 255)];
}

const lab = new Float64Array(3);
// Oklab: the matrices in this file (oklab(), the LUT loop, oklabToHex) are Björn Ottosson's Oklab (published as
// public domain / MIT).
/** linear rgb → Oklab, written into `lab` */
function oklab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  lab[0] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  lab[1] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  lab[2] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
}

const PALETTE_LUTBUILDER_OPTIONS = takes('createPaletteLUTBuilder', 'size maxDitherDist chromaWeight deadZone');

/**
 * Incremental builder of the snap LUT: `step(budgetMs)` works for about that long (whole blue
 * slices of the volume, at least one) and returns true once `lut` is complete. The result is
 * byte-identical to a single-pass build. The total work is the same (about 35 ms for 72
 * colours once the JIT is warm, about twice that on a cold first call: nearly all of it is the
 * nearest-colour search of cells far from every palette colour) — slicing only stops it from
 * blocking one frame.
 * @param {ArrayLike<number>} colors   0xRRGGBB values (1..256)
 * @param {{ size?: number, maxDitherDist?: number, chromaWeight?: number, deadZone?: number }} [opts]
 * @returns {{ step: (budgetMs?: number) => boolean, readonly done: boolean, readonly progress: number, lut: PaletteLUT }}
 */
export function createPaletteLUTBuilder(colors, opts = {}) {
  PALETTE_LUTBUILDER_OPTIONS(opts);
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => 0;
  const N = opts.size ?? LUT_SIZE;
  const maxD = opts.maxDitherDist ?? MAX_DITHER_DIST;
  const dead = opts.deadZone ?? DEAD_ZONE;
  const cwt = opts.chromaWeight ?? DITHER_CHROMA_WEIGHT;
  const P = Math.min(256, colors.length);
  if (P < 1) throw new Error('[palette] empty palette');

  const t0 = now();
  const palette = new Uint8Array(256 * 4);
  const pl = new Float64Array(P * 3);
  for (let i = 0; i < P; i++) {
    const c = colors[i], r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    palette[i * 4] = r; palette[i * 4 + 1] = g; palette[i * 4 + 2] = b; palette[i * 4 + 3] = 255;
    oklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
    pl[i * 3] = lab[0]; pl[i * 3 + 1] = lab[1]; pl[i * 3 + 2] = lab[2];
  }
  // palette sorted by L (with its a, b and index alongside): the nearest search only visits
  // colours whose ΔL can still win
  const order = Array.from({ length: P }, (_, i) => i).sort((a, b) => pl[a * 3] - pl[b * 3]);
  const sL = new Float64Array(P), sA = new Float64Array(P), sB = new Float64Array(P), sI = new Int32Array(P);
  for (let i = 0; i < P; i++) { const k = order[i]; sL[i] = pl[k * 3]; sA[i] = pl[k * 3 + 1]; sB[i] = pl[k * 3 + 2]; sI[i] = k; }
  // dither partners: for each colour, the colours within maxDitherDist (chroma-weighted), stored
  // as one flat table of segments: partner index, e = partner - colour, |e|²
  const first = new Int32Array(P + 1);
  /** @type {number[]} */ const pj = [], pe = [];
  for (let i = 0; i < P; i++) {
    first[i] = pj.length;
    for (let j = 0; j < P; j++) {
      if (j === i) continue;
      const x = pl[i * 3] - pl[j * 3], y = (pl[i * 3 + 1] - pl[j * 3 + 1]) * cwt, z = (pl[i * 3 + 2] - pl[j * 3 + 2]) * cwt;
      const d2 = x * x + y * y + z * z;
      if (d2 > 1e-10 && d2 <= maxD * maxD) {
        const ex = pl[j * 3] - pl[i * 3], ey = pl[j * 3 + 1] - pl[i * 3 + 1], ez = pl[j * 3 + 2] - pl[i * 3 + 2];
        pj.push(j); pe.push(ex, ey, ez, ex * ex + ey * ey + ez * ez);
      }
    }
  }
  first[P] = pj.length;
  const segJ = Int32Array.from(pj), segE = Float64Array.from(pe);

  const lin = new Float64Array(N);
  for (let i = 0; i < N; i++) { const v = (i + 0.5) / N; lin[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  const data = new Uint8Array(N * N * N * 4);
  /** @type {PaletteLUT} */
  const lut = { size: N, data, palette, count: P, buildMs: 0 };
  let slice = 0, done = false, spent = now() - t0;

  /** one blue slice of the volume */
  function buildSlice(b) {
    let o = b * N * N * 4;
    const lb = lin[b];
    for (let g = 0; g < N; g++) {
      const lg = lin[g];
      let prev = -1;
      for (let r = 0; r < N; r++, o += 4) {
        // Oklab of the cell centre (same expression order as oklab(): the result must not move by an ulp)
        const lr = lin[r];
        const l_ = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
        const m_ = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
        const s_ = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
        const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
        const A = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
        const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
        // nearest: start at the L position, expand outward while ΔL² can still beat the best.
        // The previous cell's answer bounds the search from the start (a hair above its distance,
        // so every colour that a cold search would pick is still visited, in the same order).
        let lo = 0, hi = P;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (sL[mid] < L) lo = mid + 1; else hi = mid; }
        let up = lo, dn = lo - 1, i1 = 0, d1 = Infinity;
        if (prev >= 0) {
          const x = pl[prev * 3] - L, y = A - pl[prev * 3 + 1], z = B - pl[prev * 3 + 2];
          d1 = (x * x + y * y + z * z) * (1 + 1e-12) + 1e-300;
        }
        for (;;) {
          let moved = false;
          if (up < P) {
            const dl = sL[up] - L;
            if (dl * dl < d1) {
              const y = A - sA[up], z = B - sB[up], d = dl * dl + y * y + z * z;
              if (d < d1) { d1 = d; i1 = sI[up]; }
              up++; moved = true;
            } else up = P;
          }
          if (dn >= 0) {
            const dl = sL[dn] - L;
            if (dl * dl < d1) {
              const y = A - sA[dn], z = B - sB[dn], d = dl * dl + y * y + z * z;
              if (d < d1) { d1 = d; i1 = sI[dn]; }
              dn--; moved = true;
            } else dn = -1;
          }
          if (!moved) break;
        }
        prev = i1;
        // partner: the segment i1 → i that passes closest to the target. A partner behind the
        // target (projection <= 0) can only tie with i1 itself, so it is skipped after the dot product.
        let i2 = i1, t2 = 0, best = d1;
        const bx = pl[i1 * 3], by = pl[i1 * 3 + 1], bz = pl[i1 * 3 + 2];
        const qx = L - bx, qy = A - by, qz = B - bz;
        for (let c = first[i1], ce = first[i1 + 1]; c < ce; c++) {
          const e = c * 4, ex = segE[e], ey = segE[e + 1], ez = segE[e + 2];
          const dot = qx * ex + qy * ey + qz * ez;
          if (dot <= 0) continue;
          let t = dot / segE[e + 3];
          if (t > 0.5) t = 0.5;
          const x = bx + ex * t - L, y = by + ey * t - A, z = bz + ez * t - B, d = x * x + y * y + z * z;
          if (d < best - 1e-9) { best = d; i2 = segJ[c]; t2 = t; }
        }
        if (t2 < dead) t2 = 0;      // exact palette colours and their surroundings stay speckle-free
        data[o] = i1; data[o + 1] = i2; data[o + 2] = Math.round(t2 * 510); data[o + 3] = 255;
      }
    }
  }

  /** pin: the cells around an exact palette colour never dither, and the colour's own cell maps
   *  to it, so exact palette colours pass through the snap unchanged */
  function pin() {
    const cell = (v) => Math.min(N - 1, (v * N / 255) | 0);     // same indexing as the shader
    for (let i = 0; i < P; i++) {
      const cr = cell(palette[i * 4]), cg = cell(palette[i * 4 + 1]), cb = cell(palette[i * 4 + 2]);
      for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const r = cr + x, g = cg + y, b = cb + z;
        if (r < 0 || g < 0 || b < 0 || r >= N || g >= N || b >= N) continue;
        const k = (r + N * (g + N * b)) * 4;
        if (data[k] === i) data[k + 2] = 0;
      }
      const k = (cr + N * (cg + N * cb)) * 4;
      data[k] = i; data[k + 1] = i; data[k + 2] = 0;
    }
  }

  return {
    lut,
    get done() { return done; },
    /** 0..1 */ get progress() { return done ? 1 : slice / (N + 1); },
    step(budgetMs = Infinity) {
      if (done) return true;
      const t = now();
      do { buildSlice(slice++); } while (slice < N && now() - t < budgetMs);
      if (slice >= N) { pin(); done = true; }
      spent += now() - t;
      lut.buildMs = spent;        // CPU time actually spent building (not the wall time between slices)
      return done;
    },
  };
}

/**
 * Build the snap LUT for a palette (in one go; see createPaletteLUTBuilder for slices).
 * @param {ArrayLike<number>} colors   0xRRGGBB values (1..256)
 * @param {{ size?: number, maxDitherDist?: number, chromaWeight?: number, deadZone?: number }} [opts]
 * @returns {PaletteLUT}
 */
export function buildPaletteLUT(colors, opts = {}) {
  const b = createPaletteLUTBuilder(colors, opts);
  b.step(Infinity);
  return b.lut;
}

/** background builds in progress, by registered name / by colour array */
/** @type {Map<any, { builder: ReturnType<typeof createPaletteLUTBuilder>, promise: Promise<PaletteLUT|null> }>} */
const building = new Map();

/** yield to the event loop without the 4 ms clamp of nested timers */
const nextTask = () => new Promise((ok) => {
  if (typeof MessageChannel !== 'undefined') { const ch = new MessageChannel(); ch.port1.onmessage = () => { ch.port1.close(); ok(undefined); }; ch.port2.postMessage(0); }
  else setTimeout(ok, 0);
});

const PREBUILD_PALETTE_LUT_OPTIONS = takes('prebuildPaletteLUT', 'sliceMs');

/**
 * Build a palette's LUT in the background: slices of `sliceMs` with the event loop running in
 * between, so nothing else is blocked for the 20–70 ms a whole build takes. Safe to
 * call any number of times; getPaletteLUT() on the same palette before the end simply finishes
 * the remaining slices on the spot (the result is the same either way).
 * @param {string|ArrayLike<number>} palette registered name or colour array
 * @param {{ sliceMs?: number }} [o]
 * @returns {Promise<PaletteLUT|null>} null when a name is not registered
 */
export function prebuildPaletteLUT(palette, o = {}) {
  PREBUILD_PALETTE_LUT_OPTIONS(o);
  const have = typeof palette === 'string' ? lutByName.get(palette) : lutByArray.get(/** @type {any} */ (palette));
  if (have) return Promise.resolve(have);
  const run = building.get(palette);
  if (run) return run.promise;
  const colors = typeof palette === 'string' ? registry.get(palette) : palette;
  if (!colors) return Promise.resolve(null);
  const builder = createPaletteLUTBuilder(colors);
  const sliceMs = o.sliceMs ?? 4;
  const promise = (async () => {
    while (!builder.done) {
      await nextTask();
      // a palette re-registered under this name meanwhile: this build is stale, drop it
      if (building.get(palette) !== entry) return typeof palette === 'string' ? getPaletteLUT(palette) : builder.lut;
      builder.step(sliceMs);
    }
    finish(palette, builder.lut);
    return builder.lut;
  })();
  const entry = { builder, promise };
  building.set(palette, entry);
  return promise;
}

function finish(/** @type {any} */ palette, /** @type {PaletteLUT} */ lut) {
  building.delete(palette);
  if (typeof palette === 'string') lutByName.set(palette, lut); else lutByArray.set(palette, lut);
}

/**
 * Cached LUT for a palette given by registered name or by array (cached per array identity).
 * @param {string|ArrayLike<number>} palette
 * @returns {PaletteLUT|null} null when a name is not registered
 */
export function getPaletteLUT(palette) {
  const run = building.get(palette);
  if (run) {                      // a background build is under way: finish it now
    run.builder.step(Infinity);
    finish(palette, run.builder.lut);
    return run.builder.lut;
  }
  if (typeof palette === 'string') {
    let lut = lutByName.get(palette);
    if (!lut) {
      const colors = registry.get(palette);
      if (!colors) return null;
      lut = buildPaletteLUT(colors);
      lutByName.set(palette, lut);
    }
    return lut;
  }
  let lut = lutByArray.get(/** @type {any} */ (palette));
  if (!lut) {
    lut = buildPaletteLUT(palette);
    lutByArray.set(/** @type {any} */ (palette), lut);
  }
  return lut;
}

/**
 * CPU reference of the snap (no dither): nearest palette colour of an sRGB colour, in Oklab.
 * @param {ArrayLike<number>} colors @param {number} hex @returns {number} 0xRRGGBB
 */
export function nearestPaletteColor(colors, hex) {
  oklab(srgbToLinear((hex >> 16) & 255), srgbToLinear((hex >> 8) & 255), srgbToLinear(hex & 255));
  const L = lab[0], A = lab[1], B = lab[2];
  let best = colors[0], bd = Infinity;
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    oklab(srgbToLinear((c >> 16) & 255), srgbToLinear((c >> 8) & 255), srgbToLinear(c & 255));
    const x = lab[0] - L, y = lab[1] - A, z = lab[2] - B, d = x * x + y * y + z * z;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

// ---- ramps effects are held to ------------------------------------------------------------------------------

/** limits of a ramp set (r.registerRamps): ramps in it, steps in one ramp */
export const RAMP_MAX = 32, RAMP_STEPS = 16;

/** '#rrggbb' @param {number} c */
const hexText = (c) => '#' + c.toString(16).padStart(6, '0');

/**
 * One ramp as given → its checked copy: 1 … RAMP_STEPS colours 0xRRGGBB, no step darker (Oklab L) than the one before.
 * @param {string} name @param {ArrayLike<number>} colors @param {string} [who] whose option it is, for the error's words @returns {number[]}
 */
export function rampSteps(name, colors, who = 'registerRamps') {
  const n = colors && typeof colors === 'object' ? colors.length : 0;
  if (!(n >= 1 && n <= RAMP_STEPS)) throw new Error(`${who}: ${name}: give an array of 1 to ${RAMP_STEPS} colours 0xRRGGBB (got ${Array.isArray(colors) ? n : typeof colors})`);
  const out = [];
  let last = -1;
  for (let i = 0; i < n; i++) {
    const c = colors[i];
    if (!Number.isInteger(c) || c < 0 || c > 0xffffff) throw new Error(`${who}: ${name}: step ${i} is ${c}, not a colour 0xRRGGBB`);
    const L = hexToOklab(c)[0];
    if (L < last - 5e-4) throw new Error(`${who}: ${name}: step ${i} (${hexText(c)}) is darker than step ${i - 1} (${hexText(out[i - 1])}); give the steps dark to light`);
    last = L; out.push(c);
  }
  return out;
}

/** first step of a ramp that `palette` does not hold, −1 = it holds them all @param {number[]} ramp @param {ArrayLike<number>} palette */
function missingStep(ramp, palette) {
  for (let i = 0; i < ramp.length; i++) {
    let k = 0;
    while (k < palette.length && palette[k] !== ramp[i]) k++;
    if (k === palette.length) return i;
  }
  return -1;
}

/** The ramps as texels of a RGBA32F table, a row each of RAMP_STEPS + 1: [steps, 0, 0, 0], then [r, g, b as sRGB 0..1, Oklab L] a step. @param {Float32Array} out @param {number} row @param {number[]} steps */
export function rampTexels(out, row, steps) {
  const W = (RAMP_STEPS + 1) * 4;
  out.fill(0, row * W, (row + 1) * W);
  out[row * W] = steps.length;
  steps.forEach((c, i) => {
    const o = row * W + (i + 1) * 4;
    out[o] = ((c >> 16) & 255) / 255; out[o + 1] = ((c >> 8) & 255) / 255; out[o + 2] = (c & 255) / 255;
    out[o + 3] = hexToOklab(c)[0];
  });
}

/** the colours of env[field], null when it is unset or names no registered palette @param {any} env @param {string} field palette or paletteB */
const paletteOf = (env, field) => {
  const p = env ? env[field] : null, colors = typeof p === 'string' ? registry.get(p) : p;
  return colors && colors.length ? colors : null;
};

/**
 * What keeps a ramp from being shown as it is under `env`: "step 3 (#8fb0c8) is not in the palette "dusk" (env.palette)"; '' = nothing.
 * @param {number[]} steps @param {any} env @returns {string}
 */
export function rampLacks(steps, env) {
  for (const field of ['palette', 'paletteB']) {
    const colors = paletteOf(env, field), i = colors ? missingStep(steps, colors) : -1;
    if (i >= 0) return `step ${i} (${hexText(steps[i])}) is not in ${typeof env[field] === 'string' ? `the palette "${env[field]}" (env.${field})` : `env.${field}`}`;
  }
  return '';
}

/**
 * @typedef {Object} RampSet
 * @property {number} size            ramps in it
 * @property {number} version         counts changes (a reader of `texels` compares it)
 * @property {Float32Array} texels    RGBA32F, (RAMP_STEPS + 1) × (RAMP_MAX + 1): row = ramp id (1 …), texel 0 = [steps, 0, 0, 0],
 *                                    texel k = step k: [r, g, b as sRGB 0..1, Oklab L]
 * @property {(map: Record<string, ArrayLike<number>>, env?: any) => void} add
 *   Add or replace ramps by name. Throws, and then changes nothing, on a ramp that is no ramp (rampSteps), past RAMP_MAX
 *   names, and on a step that env.palette, or env.paletteB while it is set, does not hold (a palette name that is not
 *   registered yet is checked when a frame draws with it).
 * @property {(name: string) => number} id   ramp id 1 … RAMP_MAX of a name; throws on a name that is not registered
 * @property {boolean} loose   true: a step no palette holds is let pass. Such a px shows the entry next to it: for a tool that reads the frame
 *   before the snap, to make the palette that is missing (?looseramps=1, tone.mjs fit)
 * @property {(used: number, env: any) => void} check
 *   Throw when a ramp of the id mask `used` (bit id − 1) has a step that env.palette or env.paletteB does not hold: the
 *   environment may have changed since the ramps were registered. Remembered per palette, so a frame costs two lookups.
 */

/**
 * The RAMPS effects are held to (renderer.registerRamps, passes/fx.js style({ ramp })): a name → 1 … RAMP_STEPS colours,
 * dark to light. The finished px of a mark held to a ramp is one of those colours as they are, so every step has to be
 * an entry of the palette the picture is snapped to (and of the second one while env.paletteB is set).
 * @returns {RampSet}
 */
export function createRampSet() {
  /** @type {Map<string, number>} */ const ids = new Map();
  /** @type {number[][]} by id */ const ramps = [[]];
  const W = (RAMP_STEPS + 1) * 4, texels = new Float32Array(W * (RAMP_MAX + 1));
  /** per palette array: mask of the ramp ids known to lie in it @type {WeakMap<object, number>} */ let held = new WeakMap();
  const need = (/** @type {string} */ ramp, /** @type {number[]} */ steps, /** @type {ArrayLike<number>} */ colors, /** @type {any} */ env, /** @type {string} */ field) => {
    const i = missingStep(steps, colors);
    if (i < 0 || set.loose) return;
    const p = env[field];
    throw new Error(`ramp "${ramp}": step ${i} (${hexText(steps[i])}) is not in ${typeof p === 'string' ? `the palette "${p}" (env.${field})` : `env.${field}`}. A px held to a ramp is written as it is, so every step must be a palette entry: add it to that palette or take the ramp from it (scripts/tone.mjs fit takes it in by itself).`);
  };
  const checkOne = (/** @type {number} */ used, /** @type {any} */ env, /** @type {string} */ field) => {
    const colors = paletteOf(env, field);
    if (!colors) return;
    let ok = held.get(colors) || 0;
    if ((used & ~ok) === 0) return;
    for (const [ramp, id] of ids) {
      const bit = 1 << (id - 1);
      if ((used & bit) === 0 || (ok & bit) !== 0) continue;
      need(ramp, ramps[id], colors, env, field);
      ok |= bit;
    }
    held.set(colors, ok);
  };
  const set = {
    size: 0, version: 0, texels, loose: false,
    add(/** @type {Record<string, ArrayLike<number>>} */ map, /** @type {any} */ env = null) {
      const names = Object.keys(map || {});
      const next = names.map((name) => rampSteps(name, map[name]));      // everything is checked before anything is kept
      let size = ids.size;
      for (const name of names) if (!ids.has(name)) size++;
      if (size > RAMP_MAX) throw new Error(`registerRamps: ${size} ramps in all, at most ${RAMP_MAX}`);
      for (const field of ['palette', 'paletteB']) {
        const colors = paletteOf(env, field);
        if (colors) names.forEach((name, k) => need(name, next[k], colors, env, field));
      }
      let changed = false;
      names.forEach((name, k) => {
        const steps = next[k], id = ids.get(name) ?? ids.size + 1, old = ramps[id];
        if (old && old.length === steps.length && old.every((c, i) => c === steps[i])) return;
        ids.set(name, id); ramps[id] = steps; changed = true;
        rampTexels(texels, id, steps);
      });
      if (changed) { set.size = ids.size; set.version++; held = new WeakMap(); }
    },
    id(/** @type {string} */ name) {
      const id = ids.get(name);
      if (id === undefined) throw new Error(`fx.style: no ramp "${name}" is registered (have: ${[...ids.keys()].join(', ') || 'none'}); call r.registerRamps({ ${name}: [0x…, …] }) first`);
      return id;
    },
    check(/** @type {number} */ used, /** @type {any} */ env) {
      checkOne(used, env, 'palette');
      checkOne(used, env, 'paletteB');
    },
  };
  return set;
}

// ---- building palettes (Oklab) ------------------------------------------------------------------------------

/** 0xRRGGBB → Oklab [L, a, b] @param {number} hex @returns {[number, number, number]} */
export function hexToOklab(hex) {
  oklab(srgbToLinear((hex >> 16) & 255), srgbToLinear((hex >> 8) & 255), srgbToLinear(hex & 255));
  return [lab[0], lab[1], lab[2]];
}

/** Oklab → 0xRRGGBB (gamut-clipped per channel) @param {number} L @param {number} A @param {number} B */
export function oklabToHex(L, A, B) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
  const enc = (/** @type {number} */ v) => {
    const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(c * 255)));
  };
  return (enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) << 16)
    | (enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) << 8)
    | enc(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}

const RAMP_FROM_OPTIONS = often(takes('rampFrom', 'spread'));

/**
 * A ramp of `steps` colours through `anchors` (0xRRGGBB, dark → light by convention), interpolated in Oklab at
 * equal parameter steps along the anchor polyline (so 2 anchors = a straight Oklab gradient, 3+ = a bent one: hue
 * shift across the ramp, e.g. cool shadows → warm lights). With ONE anchor the ramp spreads ±`spread` in L around it
 * (default 0.3), chroma tapering toward both ends.
 * @param {number[]} anchors 0xRRGGBB, at least 1
 * @param {number} steps colours to produce (≥ 2 for a ramp; 1 = the first anchor)
 * @param {{ spread?: number }} [o]
 * @returns {number[]}
 */
export function rampFrom(anchors, steps, o = {}) {
  RAMP_FROM_OPTIONS(o);
  if (!anchors || !anchors.length) throw new Error('rampFrom: at least one anchor');
  const n = Math.max(1, steps | 0);
  const pts = anchors.map(hexToOklab);
  if (pts.length === 1) {
    const [L, A, B] = pts[0], sp = o.spread ?? 0.3;
    const lo = Math.max(0.04, L - sp), hi = Math.min(0.98, L + sp);
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1), l = lo + (hi - lo) * t;
      const k = 1 - Math.min(1, Math.abs(l - L) / Math.max(1e-3, sp)) * 0.6;
      out.push(oklabToHex(l, A * k, B * k));
    }
    return out;
  }
  const out = [];
  const segs = pts.length - 1;
  for (let i = 0; i < n; i++) {
    const u = n === 1 ? 0 : (i / (n - 1)) * segs;
    const k = Math.min(segs - 1, Math.floor(u)), t = u - k, a = pts[k], b = pts[k + 1];
    out.push(oklabToHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t));
  }
  return out;
}

/**
 * A ramp whose brightness changes while it lives, for whatever fades or pulses: a firefly, a lantern, a coal, a jellyfish. (The
 * colours' counterpart of liveStyle(), whose `emis` does the same for the glow.) `colors` stays one array, so hand it out once and
 * set the brightness every tick: every change of it is a new colour, no step is large enough to see, nothing is allocated.
 *
 *   const L = liveRamp(FIRE);      L.set(0.6 + 0.4 * wave(t, T, 3));      b.rect(x, y, 2, 2, L.colors[4]);
 * @param {ArrayLike<number>} ramp   the colours at brightness 1 (from 1 up they are exactly these)
 * @param {number | ArrayLike<number>} [dark]   the colours at 0: what it fades into, one for all or one for each (the ramp's first)
 * @returns {{ colors: Int32Array, bright: number, set(k: number): Int32Array }}
 */
export function liveRamp(ramp, dark = ramp[0]) {
  const n = ramp.length, lit = Int32Array.from(ramp), dim = typeof dark === 'number' ? new Int32Array(n).fill(dark) : Int32Array.from(lit, (_, i) => dark[Math.min(i, dark.length - 1)]);
  const A = new Float64Array(3 * n), D = new Float64Array(3 * n), colors = Int32Array.from(lit);
  for (let i = 0; i < n; i++) { const a = hexToOklab(lit[i]), d = hexToOklab(dim[i]); for (let c = 0; c < 3; c++) { D[3 * i + c] = d[c]; A[3 * i + c] = a[c] - d[c]; } }
  return {
    colors, bright: 1,
    set(k) {
      if (k === this.bright) return colors;
      this.bright = k;
      if (k >= 1 || !(k > 0)) { colors.set(k >= 1 ? lit : dim); return colors; }
      for (let i = 0, c = 0; i < n; i++, c += 3) colors[i] = oklabToHex(D[c] + A[c] * k, D[c + 1] + A[c + 1] * k, D[c + 2] + A[c + 2] * k);
      return colors;
    },
  };
}

/**
 * A neutral grey ramp of `n` steps, even in Oklab L from `lo` to `hi` (default 16 steps, L 0.15 … 0.96).
 * @param {number} [n] @param {number} [lo] @param {number} [hi] @returns {number[]}
 */
export function greyRamp(n = 16, lo = 0.15, hi = 0.96) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(oklabToHex(lo + (hi - lo) * (n === 1 ? 0 : i / (n - 1)), 0, 0));
  return out;
}

const BUILD_PALETTE_OPTIONS = takes('buildPalette', 'ramps colors grey exact merge', 'names');          // (paletteBudget's: both take one spec)

/**
 * Flatten ramps (and loose colours) into one palette: duplicates removed, order kept, at most 256 colours.
 * Many materials, each lit by several lamps, list far more tones than an eye tells apart: `merge` leaves the near-twins out.
 *
 *   buildPalette({ exact: [MIST], ramps: [STONE, WOOD, litRamp(STONE, LAMP), litRamp(WOOD, LAMP)], merge: 0.013 })
 *
 * @param {{ ramps?: Array<number[] | { anchors: number[], steps: number, spread?: number }>, colors?: number[], grey?: number,
 *   exact?: Array<number[] | { anchors: number[], steps: number, spread?: number }>, merge?: number }} spec
 *   ramps: colour arrays or rampFrom() specs · colors: single entries (accents, the darkest tone…) · grey: add a
 *   neutral ramp of that many steps · merge: a colour nearer than this (Oklab) to one that is in already is left out
 *   (0 = only equal ones; 0.012 is invisible after the snap) · exact: ramps that go in first and whole, whatever `merge`
 *   says: the ones effects are held to (r.registerRamps needs each of their steps)
 * @returns {number[]}
 */
export function buildPalette(spec) {
  BUILD_PALETTE_OPTIONS(spec);
  const b = paletteBudget(spec);
  if (b.count > 256) throw new Error(b.message);
  return b.colors;
}

const PALETTE_BUDGET_OPTIONS = takes('paletteBudget', 'near twin');
const BUDGET_SPEC_OPTIONS = takes('paletteBudget: spec', 'ramps colors grey exact merge names');

/**
 * COUNT A PALETTE BEFORE THE PAGE RUNS (buildPalette's own count, without the throw): how many colours the spec
 * makes, what each ramp ADDS after the duplicates, how many near-twins could merge, and a plain message with what to
 * cut when it is over or near the 256 cap. Runs in Node too:
 *
 *   node -e "import('./engine/gfx/palette.js').then(async (p) => { const { SPEC } = await import('./palette-spec.js');
 *     console.log(p.paletteBudget(SPEC).message); })"
 *
 * Keep the spec in a module of its own (no DOM) so this one-liner and the page share it.
 * @param {{ ramps?: Array<number[] | { anchors: number[], steps: number, spread?: number }>, colors?: number[], grey?: number,
 *   exact?: Array<number[] | { anchors: number[], steps: number, spread?: number }>, merge?: number,
 *   names?: string[] }} spec  buildPalette's spec; `names` labels the ramps in the report (default "ramp <i>")
 * @param {{ near?: number, twin?: number }} [o] near = count at which the message warns (224) · twin = Oklab distance
 *   under which two colours count as near-twins (0.012 ≈ invisible after the snap)
 * @returns {{ count: number, left: number, colors: number[], ramps: Array<{ name: string, size: number, adds: number }>,
 *   twins: number, ok: boolean, message: string }}
 */
export function paletteBudget(spec, o = {}) {
  BUDGET_SPEC_OPTIONS(spec);
  PALETTE_BUDGET_OPTIONS(o);
  /** @type {number[]} */ const out = [];
  const seen = new Set();
  /** @type {Array<{ name: string, size: number, adds: number }>} */ const ramps = [];
  const merge = Math.max(0, (spec && spec.merge) || 0);
  /** @type {ArrayLike<number>[]} Oklab of every colour that is in, kept only while merging */ const labs = [];
  const add = (/** @type {number} */ c, whole = false) => {
    c = c & 0xffffff;
    if (seen.has(c)) return 0;
    if (merge > 0) {
      const q = hexToOklab(c);
      if (!whole && labs.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < merge)) return 0;
      labs.push(q);
    }
    seen.add(c); out.push(c); return 1;
  };
  const names = (spec && spec.names) || [];
  const addRamp = (/** @type {number[] | { anchors: number[], steps: number, spread?: number }} */ r, /** @type {string} */ name, /** @type {boolean} */ whole) => {
    const cols = Array.isArray(r) ? r : rampFrom(r.anchors, r.steps, { spread: r.spread });
    let a = 0;
    for (const c of cols) a += add(c, whole);
    ramps.push({ name, size: cols.length, adds: a });
  };
  ((spec && spec.exact) || []).forEach((r, i) => addRamp(r, `exact ${i}`, true));
  ((spec && spec.ramps) || []).forEach((r, i) => addRamp(r, names[i] ?? `ramp ${i}`, false));
  let a = 0;
  for (const c of (spec && spec.colors) || []) a += add(c);
  if (a) ramps.push({ name: 'colors', size: ((spec && spec.colors) || []).length, adds: a });
  if (spec && spec.grey) { a = 0; for (const c of greyRamp(spec.grey)) a += add(c); ramps.push({ name: 'grey', size: spec.grey, adds: a }); }
  // near-twins: colours closer than `twin` in Oklab (merging them changes nothing you can see)
  const tw = o.twin ?? 0.012, lab = out.map(hexToOklab);
  let twins = 0;
  for (let i = 0; i < lab.length; i++) {
    for (let j = 0; j < i; j++) {
      const d = Math.hypot(lab[i][0] - lab[j][0], lab[i][1] - lab[j][1], lab[i][2] - lab[j][2]);
      if (d < tw) { twins++; break; }
    }
  }
  const count = out.length, near = o.near ?? 224, ok = count <= 256;
  const top = [...ramps].sort((p, q) => q.adds - p.adds).slice(0, 5).map((r) => `${r.name} +${r.adds}`).join(', ');
  let message = `palette: ${count} colours of 256 (${256 - count} left)`;
  if (count > near) {
    message = (ok ? `palette: ${count} colours (near the cap: at most 256, ${256 - count} left).` : `buildPalette: ${count} colours (at most 256: ${count - 256} over).`) +
      ` Biggest additions: ${top}. ${twins} colours are near-twins of another (Oklab < ${tw}). What to cut:` +
      (twins && !merge ? ` \`merge: ${tw}\` in the spec leaves the near-twins out;` : '') +
      ' fewer steps in mix / lit ramps (4–5 instead of 6–9);' +
      ' slice each ramp to the steps a plane really paints (body ± 2) before mixRamps / litRamp;' +
      ' mix ramps only for materials a light covers in BIG areas (props snap fine to their own ramps);' +
      ' one ramp per far plane, not per object; drop `grey` when the materials already hold neutrals.';
  }
  return { count, left: 256 - count, colors: out, ramps, twins, ok, message };
}

const TRANSITION_PALETTES_OPTIONS = takes('transitionPalettes', 'keep twin maxTwin max names');

/**
 * PALETTES FOR A SCENE WHOSE LIGHT CHANGES: the palette of each state (the two ends of a transition, or more), made
 * together so that the same colour is the same entry everywhere.
 *
 *   const t = transitionPalettes([DAY, DUSK]);            // each: a colour list, or a buildPalette spec
 *   const [day, dusk] = t.palettes;                       // ≤ 256 each; env.palette takes them as they are
 *   console.log(t.message);                               // what was merged, and how far
 *
 *   1. A colour two states both hold is ONE value, an entry of both palettes: a px that wears it does not change when
 *      the palette does.
 *   2. Near-twins ACROSS states (closer than `twin` in Oklab, and no state lists both) become one value in every
 *      state, so a material whose tone barely moves keeps its entry instead of flipping to a look-alike.
 *   3. A state still over `max` is thinned on purpose: its closest pair is merged, then the next, the distance rising
 *      as little as it must and never past `maxTwin`. A merge is the same in every state (rule 1 holds after it).
 *      Which of a pair survives: a `keep` colour, else the one listed first (the first state, then the order within
 *      it). No colour is ever replaced by one farther than `maxTwin`.
 *   4. Every merge is reported. If a state cannot fit without going past `maxTwin`, it throws and says what to cut.
 *
 * The palettes of two stops can be on screen together during a spread (renderer.setEnvironmentSpread), each px
 * wearing one or the other, so each end only has to fit 256 on its own; `both` is their union when that fits too
 * (one palette for a blendEnv drift between the ends). Pure data: the same in Node and in a page.
 * @param {Array<ArrayLike<number> | { ramps?: any[], colors?: number[], grey?: number }>} states  two or more states
 * @param {{ keep?: ArrayLike<number>, twin?: number, maxTwin?: number, max?: number, names?: string[] }} [o]
 *   keep: colours that survive as they are (never merged INTO another) · twin: the distance under which colours of
 *   DIFFERENT states are one colour (0.012 ≈ invisible after the snap; 0 = exact matches only) · maxTwin: the
 *   farthest a colour may move to fit (0.03) · max: entries per palette (256; a number, cut to 2 … 256) · names: of
 *   the states, for the report. `null` or nothing: the defaults.
 * @throws {Error} states no array, or more than 32; a state that is neither a colour list nor a spec object (null, a
 *   number, a function: a misspelt variable), or a list entry that is no 0xRRGGBB number; o no object; max, twin or
 *   maxTwin not a number (NaN, a string, a function); keep no list; a state that cannot fit (rule 4)
 * @returns {{ palettes: number[][], both: number[] | null, shared: number[], union: number,
 *   merged: Array<{ from: number, to: number, d: number, why: 'across' | 'fit', states: string[] }>, twin: number,
 *   counts: Array<{ name: string, given: number, kept: number }>, map: (hex: number) => number, message: string }}
 *   palettes: one per state, in the order given, colours in the order first listed · shared: entries every state
 *   holds · union: distinct entries over all states · merged: from → to (0xRRGGBB), the Oklab distance d, why, and
 *   the states that listed `from` · twin: the largest d merged (0 = none) · map: the entry a listed colour became
 */
export function transitionPalettes(states, o = {}) {
  TRANSITION_PALETTES_OPTIONS(o);
  if (!Array.isArray(states) || states.length < 1) throw new Error('transitionPalettes: give an array of states (colour lists or buildPalette specs), e.g. transitionPalettes([DAY, DUSK])');
  if (o === null || o === undefined) o = {};
  // what was given, for a message (a value that is silently no number made palettes of any size: NaN compares false)
  const got = (/** @type {any} */ v) => (typeof v === 'function' ? 'a function' : typeof v === 'string' ? `the string '${v}'` : Array.isArray(v) ? 'an array' : String(v));
  if (typeof o !== 'object' || Array.isArray(o)) throw new Error(`transitionPalettes: the options must be an object, e.g. { keep: [LAMP], max: 256 } (got ${got(o)})`);
  for (const key of ['max', 'twin', 'maxTwin']) {
    const v = /** @type {any} */ (o)[key];
    if (v !== undefined && v !== null && !(typeof v === 'number' && v === v)) throw new Error(`transitionPalettes: ${key} must be a number${key === 'max' ? ' (entries per palette, 2 to 256)' : ' (an Oklab distance, 0 or more)'} (got ${got(v)})`);
  }
  const keepList = /** @type {any} */ (o.keep);
  if (keepList !== undefined && keepList !== null && !(typeof keepList === 'object' && typeof keepList.length === 'number')) throw new Error(`transitionPalettes: keep must be a list of 0xRRGGBB colours (got ${got(keepList)}); one colour is [${typeof keepList === 'number' ? '0x' + (keepList & 0xffffff).toString(16).padStart(6, '0') : 'colour'}]`);
  const max = Math.max(2, Math.min(256, Math.floor(o.max ?? 256))), maxTwin = Math.max(0, o.maxTwin ?? 0.03), twin = Math.min(maxTwin, Math.max(0, o.twin ?? 0.012));
  const names = states.map((_, i) => (o.names && o.names[i]) ?? (states.length === 2 ? 'ab'[i] : `state ${i}`));
  // a state is a list of colours or a spec object; anything else (null, a number, a function: a misspelt variable) made an empty palette
  states.forEach((st, i) => {
    const list = Array.isArray(st) || ArrayBuffer.isView(st), which = `state ${i}${o.names && o.names[i] != null ? ` ('${o.names[i]}')` : ''}`;
    if (!list && (st === null || typeof st !== 'object')) throw new Error(`transitionPalettes: ${which} is ${got(st)}: a state is a list of 0xRRGGBB colours or a buildPalette spec ({ ramps, colors, grey })`);
    if (Array.isArray(st)) for (let k = 0; k < st.length; k++) if (!(typeof st[k] === 'number' && st[k] === st[k])) throw new Error(`transitionPalettes: ${which}, entry ${k} is ${got(st[k])}: a colour is a 0xRRGGBB number`);
  });
  // every distinct colour, in the order first listed: that order is the priority
  /** @type {number[]} */ const cols = [];
  /** @type {Map<number, number>} */ const idx = new Map();
  const lists = states.map((st) => {
    const list = Array.isArray(st) || ArrayBuffer.isView(st) ? Array.from(/** @type {ArrayLike<number>} */ (st), (c) => c & 0xffffff) : paletteBudget(/** @type {any} */ (st)).colors;
    const ids = [], seen = new Set();
    for (const c of list) {
      let i = idx.get(c);
      if (i === undefined) { i = cols.length; idx.set(c, i); cols.push(c); }
      if (!seen.has(i)) { seen.add(i); ids.push(i); }
    }
    return ids;
  });
  const n = cols.length, lab = cols.map(hexToOklab);
  const dist = (/** @type {number} */ i, /** @type {number} */ j) => Math.hypot(lab[i][0] - lab[j][0], lab[i][1] - lab[j][1], lab[i][2] - lab[j][2]);
  const kept = new Uint8Array(n);
  for (const c of Array.from(o.keep ?? [])) { const i = idx.get(c & 0xffffff); if (i !== undefined) kept[i] = 1; }
  // which states list colour i (bit s), and the group each colour belongs to (rep[i] = the entry it became)
  const inState = new Uint32Array(n), rep = new Int32Array(n), why = new Uint8Array(n);
  if (states.length > 32) throw new Error('transitionPalettes: at most 32 states');
  lists.forEach((ids, s) => { for (const i of ids) inState[i] |= 1 << s; });
  /** @type {number[][]} */ const members = [];
  for (let i = 0; i < n; i++) { rep[i] = i; members.push([i]); }
  const size = lists.map((ids) => ids.length), has = lists.map((ids) => { const m = new Uint8Array(n); for (const i of ids) m[i] = 1; return m; });
  // candidate pairs: every two colours within maxTwin, nearest first (ties: the earlier listed)
  /** @type {Array<[number, number, number]>} */ const pairs = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) { const d = dist(i, j); if (d <= maxTwin) pairs.push([d, j, i]); }
  pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
  /** group `from` becomes entry `to` everywhere */
  const merge = (/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ w) => {
    for (const m of members[from]) { rep[m] = to; members[to].push(m); if (!why[m]) why[m] = w; }
    members[from] = [];
    for (let s = 0; s < has.length; s++) if (has[s][from]) { has[s][from] = 0; if (has[s][to]) size[s]--; else has[s][to] = 1; }
  };
  /** the pair as (absorbed, survivor), or null when it may not merge under the distance `lim` */
  const order = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ lim) => {
    if (kept[a] && kept[b]) return null;
    const to = kept[a] ? a : kept[b] ? b : Math.min(a, b), from = to === a ? b : a;
    for (const m of members[from]) if (kept[m] || dist(m, to) > lim) return null;
    return [from, to];
  };
  // rule 2: near-twins across states
  if (twin > 0) {
    for (const [d, j, i] of pairs) {
      if (d >= twin) break;
      const a = rep[j], b = rep[i];
      if (a === b) continue;
      let sa = 0, sb = 0;
      for (const m of members[a]) sa |= inState[m];
      for (const m of members[b]) sb |= inState[m];
      if ((sa & sb) !== 0) continue;                           // a state lists both: its own two tones, left alone unless it is over
      const p = order(a, b, twin);
      if (p) merge(p[0], p[1], 1);
    }
  }
  // rule 3: thin a state that is over, nearest pair first
  for (;;) {
    let over = -1;
    for (let s = 0; s < size.length; s++) if (size[s] > max) { over = s; break; }
    if (over < 0) break;
    let done = false;
    for (const [, j, i] of pairs) {
      const a = rep[j], b = rep[i];
      if (a === b) continue;
      let helps = false;
      for (let s = 0; s < size.length && !helps; s++) helps = size[s] > max && has[s][a] === 1 && has[s][b] === 1;
      if (!helps) continue;
      const p = order(a, b, maxTwin);
      if (!p) continue;
      merge(p[0], p[1], 2); done = true;
      break;
    }
    if (!done) {
      let nk = 0;
      for (let i = 0; i < n; i++) if (kept[i] && has[over][i]) nk++;
      throw new Error(`transitionPalettes: ${names[over]} still has ${size[over]} colours (at most ${max}: ${size[over] - max} over) after merging every pair closer than Oklab ${maxTwin}` +
        ` (it listed ${lists[over].length}; ${nk} are kept by \`keep\`). What to cut: fewer steps in its mix / lit ramps (4–5 instead of 6–9);` +
        ' slice each ramp to the steps a plane really paints; one ramp per far plane, not per object; or raise maxTwin and look at the result (0.03 is already a visible step on a flat area).');
    }
  }
  /** @type {Array<{ from: number, to: number, d: number, why: 'across' | 'fit', states: string[] }>} */ const merged = [];
  let worst = 0, across = 0;
  for (let i = 0; i < n; i++) {
    if (rep[i] === i) continue;
    const d = dist(i, rep[i]);
    if (d > worst) worst = d;
    if (why[i] === 1) across++;
    merged.push({ from: cols[i], to: cols[rep[i]], d, why: why[i] === 1 ? 'across' : 'fit', states: names.filter((_, s) => (inState[i] >> s) & 1) });
  }
  const palettes = lists.map((ids) => { const out = [], seen = new Set(); for (const i of ids) { const r = rep[i]; if (!seen.has(r)) { seen.add(r); out.push(cols[r]); } } return out; });
  /** @type {number[]} */ const shared = [], all = [];
  for (let i = 0; i < n; i++) {
    if (rep[i] !== i) continue;
    let c = 0;
    for (let s = 0; s < has.length; s++) c += has[s][i];
    if (c) all.push(cols[i]);
    if (c === has.length) shared.push(cols[i]);
  }
  const counts = lists.map((ids, s) => ({ name: names[s], given: ids.length, kept: palettes[s].length }));
  const message = `transition palettes: ${counts.map((c) => `${c.name} ${c.given} → ${c.kept}`).join(', ')} of ${max}; ${shared.length} entries shared by all, ${all.length} in all` +
    (merged.length ? `; ${merged.length} colours merged (${across} twins across states under Oklab ${twin}, ${merged.length - across} to fit), the farthest by ${worst.toFixed(4)}` : '; nothing merged') +
    (all.length <= max ? '' : `; no single palette holds all of them (${all.length - max} over): cross the change with a spread, not a blend`);
  return {
    palettes, both: all.length <= max ? all : null, shared, union: all.length, merged, twin: worst, counts, message,
    map: (hex) => { const i = idx.get(hex & 0xffffff); return i === undefined ? hex & 0xffffff : cols[rep[i]]; },
  };
}

const AIR_RAMPS_OPTIONS = takes('airRamps', 'levels fogAt lamps add sky');

/**
 * THE COLOURS THE ENGINE'S AIR MAKES over what it covers — god rays / haze (`env.shafts`, ADDED), depth fog
 * (`env.fog`, MIXED toward the fog colour at a plane's depth) and anything else additive you name — computed like the
 * composite and graded like the renderer (gradeColor with env.grade), so a beam of cool haze over a deep warm sky or
 * a fogged far plane snaps to its own in-between colours instead of jumping to an unrelated hue (lilac, grey, mauve).
 * Add the result to the palette with the ramps it covers.
 *
 *   const SKY = rampFrom([0x10162e, 0x2a3a6a, 0x6a7aa8], 8);          // the painted sky layer's colours
 *   registerPalette('scene', buildPalette({ ramps: [SKY, STONE, ...airRamps(SKY, env, { fogAt: [Z.BG2, Z.BG3] })] }));
 *
 * Volumes drawn with fx veils have their own helper (paint/air.js veilTones).
 * @param {ArrayLike<number>} behind 0xRRGGBB as they appear BEFORE the air: sky px exactly (unlit: their colour ×
 *   sky.gain), a lit plane ≈ the colours of its lit ramp
 * @param {any} env the LightEnv (shafts, fog, grade, sky.gain are read)
 * @param {{ levels?: number, fogAt?: ArrayLike<number>, lamps?: ReadonlyArray<{ color: ArrayLike<number>, intensity?: number, scatter?: number }>,
 *   add?: ReadonlyArray<{ color: ArrayLike<number>, amounts: ArrayLike<number>, hue?: number }>, sky?: boolean }} [o] levels of the
 *   shaft haze (env.shafts.levels or 3) · fogAt = z of each far plane to fog (none) · lamps = the lamps that show in the air, as you add
 *   them (addLight): the four tones of each, in the air env.air names (dust without one) · add = light of your own [{ color: linear rgb at
 *   full strength, amounts: [..], hue: env.lights.scatter.hue, 0 for light that is only added }], the tones of a beam with
 *   lights.scatter.levels · sky (true): `behind` are sky px (× sky.gain)
 * @returns {number[][]} one ramp per air term × level, ordered like `behind`
 */
export function airRamps(behind, env, o = {}) {
  AIR_RAMPS_OPTIONS(o);
  const g = (env && env.grade) || {}, gain = o.sky === false ? 1 : (env && env.sky && env.sky.gain) ?? 1;
  const base = Array.from(behind, (c) => hexToLinear(c).map((v) => v * gain));
  /** @type {number[][]} */ const out = [];
  /** @param {(b: number[]) => number[]} f */
  const ramp = (f) => { const r = []; for (const b of base) { const h = gradeColor(f(b), g); if (r[r.length - 1] !== h) r.push(h); } out.push(r); };
  const sh = env && env.shafts;
  if (sh && sh.enabled !== false) {
    // haze: levels up to levelTop, × (1 + beam contrast); bars (env.shafts.bars) have no beam term
    const col = sh.color ?? [1, 1, 1], k = (sh.intensity ?? 0.75) * 0.4 * (sh.gain ?? 1) * (sh.levelTop ?? 0.9) * (sh.bars ? 1 : 1 + ((sh.streak && sh.streak.contrast) ?? 0.26));
    const L = Math.max(1, o.levels ?? sh.levels ?? 3);
    for (let l = 1; l <= L; l++) ramp((b) => hazeOver(b, [0, 1, 2].map((i) => col[i] * k * (l / L))));
  }
  const fog = env && env.fog;
  if (fog && o.fogAt) {
    const start = fog.start ?? 0.46, dens = fog.density ?? 0.825, near = fog.near ?? [0.21, 0.21, 0.21], far = fog.far ?? [0.52, 0.52, 0.52];
    for (const z of Array.from(o.fogAt)) {
      const d = Math.max(0, Math.min(1, (z - start) / Math.max(1e-3, 1 - start))), f = 1 - Math.exp(-2 * dens * d * d);
      const fc = near.map((v, i) => v + (far[i] - v) * d);
      ramp((b) => b.map((v, i) => v + (fc[i] - v) * f));
    }
  }
  // lamps in the air: their tones over what stands behind them
  const held = airRow(env?.air) ?? AIR_KINDS.dust, tint = env?.lights?.tint ?? [1, 1, 1];
  for (const l of o.lamps ?? []) {
    const k = (l.intensity ?? 1) * (l.scatter ?? held.show ?? AIR_KINDS.dust.show) * (env?.lights?.scatter?.gain ?? 0.35);
    const shows = [0, 1, 2].map((i) => l.color[i] * tint[i] * k);
    for (const step of stepsOver(base, shows, held.hue)) { let i = 0; ramp(() => step[i++]); }
  }
  // light that is added (lights.scatter.levels), as shaders/composite.glsl.js airOver adds it
  const luma = (/** @type {ArrayLike<number>} */ c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (const a of o.add ?? []) for (const amt of Array.from(a.amounts)) {
    const la = luma(a.color) * amt, hue = a.hue ?? env?.lights?.scatter?.hue ?? 1;
    ramp((b) => { const lb = luma(b), w = la > 0 && lb > 0 ? (hue * lb) / (la + lb) : 0; return b.map((v, i) => { const own = a.color[i] * amt; return v + own + (w > 0 ? ((v * la) / lb - own) * w : 0); }); });
  }
  return out;
}

// ---- mix ramps: the colours light makes on a material -------------------------------------------------------------

const GRADE_OPTIONS = often(takes('gradeColor', 'exposure tint shoulder contrast saturation', 'dither ditherFar bands'));   // (env.grade whole: those three are the snap's and the light's)

/**
 * What the grade does to a LINEAR lit colour before the palette snap (the CPU twin of shaders/lut.glsl.js, without
 * bloom and dither): × exposure × tint → soft shoulder → sRGB → contrast about 0.5 → saturation. Use it to predict the
 * colour a lit pixel will ask the palette for.
 * @param {ArrayLike<number>} rgb linear [r, g, b]
 * @param {{ exposure?: number, tint?: ArrayLike<number>, shoulder?: number, contrast?: number, saturation?: number }} [g]
 *   env.grade (defaults 1 / [1,1,1] / 0.6 / 1 / 1)
 * @returns {number} 0xRRGGBB
 */
export function gradeColor(rgb, g = {}) {
  GRADE_OPTIONS(g);
  const ex = g.exposure ?? 1, tn = g.tint ?? [1, 1, 1], sh = g.shoulder ?? 0.6, ct = g.contrast ?? 1, sa = g.saturation ?? 1;
  const s = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    let c = Math.max(0, rgb[k] * ex * tn[k]);
    if (sh < 0.999 && c > sh) c = sh + (1 - sh) * (1 - Math.exp(-(c - sh) / (1 - sh)));
    c = Math.min(1, c);
    s[k] = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    s[k] = (s[k] - 0.5) * ct + 0.5;
  }
  const y = 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
  let out = 0;
  for (let k = 0; k < 3; k++) out = (out << 8) | Math.max(0, Math.min(255, Math.round((y + (s[k] - y) * sa) * 255)));
  return out;
}

const LIT_RAMP_OPTIONS = takes('litRamp', 'fill steps levels from to litClamp fog fogAmount grade', '', { grade: 'exposure tint shoulder contrast saturation dither ditherFar bands' });

/**
 * A LIT RAMP: the colours one material ramp takes under one light, from the shade (fill alone) to the hottest lit
 * value, graded like the renderer and reduced to `steps` colours even in Oklab L. Add it to the palette so a lit area
 * climbs its OWN hue family instead of snapping to the nearest unrelated ramp (warm light on cool stone → khaki or
 * rust; coloured light on a pale wall → a saturated pool with hue-jumping rings).
 * Light at a surface = fill + light × u for u in 0 … 1 (`light` = the colour × the strongest value it reaches there,
 * e.g. sun colour × intensity × (1 + wrap × .75), or a lamp's colour × its intensity × lights.k near the flame); every
 * non-emissive value is capped at `litClamp` like the composite.
 * @param {ArrayLike<number>} ramp the material's albedo ramp (0xRRGGBB, the colours you paint with)
 * @param {ArrayLike<number>} light linear [r, g, b] at full strength
 * A far plane: pass `fog` (env.fog colour, linear) and `fogAmount` (its share at that depth: ≈ .24 / .48 / .70 at
 * BG1 / BG2 / BG3 with the default fog) and the ramp is what that plane shows after the depth fog.
 * @param {{ fill?: ArrayLike<number>, steps?: number, levels?: number, from?: number, to?: number, litClamp?: number,
 *   fog?: ArrayLike<number>, fogAmount?: number, grade?: Parameters<typeof gradeColor>[1] }} [o]
 *   fill linear ambient under it ([0.1, 0.1, 0.1]; your env.ambient.near) · steps colours out (6) · levels samples of u
 *   (12) · from / to slice of the ramp used (0.15 / 0.85: the body tones you actually paint) · litClamp (0.7) ·
 *   fog / fogAmount (none) · grade env.grade
 * @returns {number[]} dark → light
 */
export function litRamp(ramp, light, o = {}) {
  LIT_RAMP_OPTIONS(o);
  const fill = o.fill ?? [0.1, 0.1, 0.1], steps = Math.max(2, o.steps ?? 6), lv = Math.max(2, o.levels ?? 12);
  const cap = o.litClamp ?? 0.7, n = ramp.length;
  const i0 = Math.round((o.from ?? 0.15) * (n - 1)), i1 = Math.round((o.to ?? 0.85) * (n - 1));
  /** @type {Array<[number, number]>} [L, colour] */ const pts = [];
  for (let i = Math.min(i0, i1); i <= Math.max(i0, i1); i++) {
    const a = hexToLinear(ramp[i]);
    for (let j = 0; j < lv; j++) {
      const u = j / (lv - 1), c = [0, 0, 0];
      for (let k = 0; k < 3; k++) c[k] = a[k] * (fill[k] + light[k] * u);
      const m = Math.max(c[0], c[1], c[2]);
      if (m > cap) for (let k = 0; k < 3; k++) c[k] *= cap / m;
      if (o.fog && o.fogAmount) for (let k = 0; k < 3; k++) c[k] += (o.fog[k] - c[k]) * o.fogAmount;
      const hex = gradeColor(c, o.grade);
      pts.push([hexToOklab(hex)[0], hex]);
    }
  }
  pts.sort((p, q) => p[0] - q[0]);
  // `steps` colours: the mean Oklab of each equal-L slice of the cloud (a ramp of what the light really makes)
  const lo = pts[0][0], hi = pts[pts.length - 1][0];
  /** @type {number[]} */ const out = [];
  for (let s = 0; s < steps; s++) {
    const a = lo + ((hi - lo) * s) / steps, b = lo + ((hi - lo) * (s + 1)) / steps;
    let L = 0, A = 0, B = 0, c = 0;
    for (const [l, hex] of pts) {
      if (l < a || (s < steps - 1 ? l >= b : l > hi)) continue;
      const q = hexToOklab(hex); L += q[0]; A += q[1]; B += q[2]; c++;
    }
    if (c) { const h = oklabToHex(L / c, A / c, B / c); if (out[out.length - 1] !== h) out.push(h); }
  }
  return out;
}

/**
 * THE SAME RAMP UNDER A COLOURED LIGHT: every step keeps its lightness and takes the hue the light gives it. It is the second
 * ramp of a material that keeps to its own tones, `mat: { ramp: [DAY, lampRamp(DAY, 0xff9640)] }` (gfx/material.js): where the
 * light is mostly the lamp's, a px climbs this ramp, as far up as it would have climbed its own. (litRamp says what light really
 * makes of a colour, capped at litClamp and so darker than the ramp: that is for px that snap to the whole palette.)
 * @param {ArrayLike<number>} ramp dark → light @param {ArrayLike<number> | number} light linear [r, g, b] or 0xRRGGBB, its strength does not count
 * @param {number} [share] how far the hue goes, 0 … 1 (0.75: the stuff is still known for what it is) @returns {number[]} as many steps, dark → light
 */
export function lampRamp(ramp, light, share = 0.75) {
  const l = typeof light === 'number' ? hexToLinear(light) : light;
  return Array.from(ramp, (c) => {
    const a = hexToLinear(c), o = hexToOklab(c);
    oklab(a[0] * l[0], a[1] * l[1], a[2] * l[2]);
    const k = lab[0] > 1e-4 ? o[0] / lab[0] : 0, A = o[1] + (lab[1] * k - o[1]) * share, B = o[2] + (lab[2] * k - o[2]) * share;
    // (a tone that light cannot be that light at that chroma: it gives chroma until it can)
    for (let s = 1; s > 0; s -= 0.05) { const h = oklabToHex(o[0], A * s, B * s); if (Math.abs(hexToOklab(h)[0] - o[0]) < 0.006) return h; }
    return oklabToHex(o[0], 0, 0);
  });
}

/**
 * MIX RAMPS for a palette: litRamp for every material ramp × every light colour that covers big areas (the key, each
 * lamp colour, a coloured sign or screen…). Flatten them into the palette with your own ramps:
 *
 *   const lit = mixRamps([STONE, WOOD], [sunAt, lampAt], { fill: env.ambient.near, grade: env.grade });
 *   registerPalette('scene', buildPalette({ ramps: [STONE, WOOD, ...lit] }));
 *
 * Budget: materials × lights × steps colours (2 × 3 × 6 = 36). Give it only the materials that the light covers in big
 * areas; small props snap fine to their own ramps.
 * @param {ReadonlyArray<ArrayLike<number>>} ramps @param {ReadonlyArray<ArrayLike<number>>} lights linear, full strength
 * @param {Parameters<typeof litRamp>[2]} [o]
 * @returns {number[][]}
 */
export function mixRamps(ramps, lights, o = {}) {
  /** @type {number[][]} */ const out = [];
  for (const r of ramps) for (const l of lights) out.push(litRamp(r, l, o));
  return out;
}
