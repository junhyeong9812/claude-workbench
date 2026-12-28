// @ts-check
// Grade + palette snap pass and the debug views → `final` (RGBA8, BUF size).
// final.rgb = sRGB bytes for the screen; final.a = scroll class index / 255 (present.js).
// Shader maths: shaders/lut.glsl.js. LUT construction: palette.js.

import { createProgram, createTarget, createTexture, FULLSCREEN_VS } from '../gl.js';
import { GRADE_FS, DEBUG_FS, DEBUG_VIEWS, LIGHT_VIEW_STOPS, LIGHT_VIEW_TOP } from '../shaders/lut.glsl.js';
import { HEADER, BAYER, ORDERED8, defined, hdrFlags } from '../shaders/common.glsl.js';
import { getPaletteLUT, hexToOklab, LUT_SIZE, RAMP_MAX, RAMP_STEPS } from '../palette.js';
import { CYCLE_MAX, HELD_MAX, heldTexels, MATERIAL_RAMPS, MATERIAL_TABLE, MAT_MAX, MAT_STRIDE, materialCount, materialVersion } from '../material.js';
import { envPeriod } from '../lightenv.js';

/** levels of the ordered spread's pattern (an 8 × 8 order of cells) */
export const SPREAD_LEVELS = 64;

// ORDERED SPREAD (renderer.setEnvironmentSpread): `u_prev` holds the finished frame under the PREVIOUS environment;
// the bound target holds the finished frame under the current one. This pass writes the previous px back wherever
// the px has not crossed yet. A px has crossed when its own fixed threshold is under the level of its scroll plane:
//   lp = buffer px + the plane's integer scroll (the px's place in its own layer, so the pattern scrolls with the art)
//   q  = floor(lp / cell)                     cells of `cell` × `cell` px cross together
//   i  = the 8 × 8 ordered index of q (0 … 63; common.glsl.js ORDERED8), turned by the plane's phase
//   crossed  ⇔  (i + 0.5) / 64 < clamp((level − window start) / window length, 0, 1)
// Both frames are already graded and snapped, so the result is a choice per px between two finished colours.
const SPREAD_FS = /* glsl */`${HEADER}
${BAYER}
${ORDERED8}
uniform sampler2D u_prev;
uniform ivec2 u_scroll[8];
uniform vec4 u_plane[8];     // x = turn of the order (0 … 63), y = window start, z = 1 / window length
uniform vec2 u_lc;           // level 0 … 1, cell size in px
out vec4 o;
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(u_prev, px, 0);
  int cls = min(int(a.a * 255.0 + 0.5), 7);
  ivec2 q = ivec2(floor((vec2(px + u_scroll[cls]) + 0.5) / u_lc.y));
  int i = (ordered8(q) + int(u_plane[cls].x)) & 63;
  float lv = clamp((u_lc.x - u_plane[cls].y) * u_plane[cls].z, 0.0, 1.0);
  if ((float(i) + 0.5) / 64.0 < lv) discard;              // crossed: the current environment's px stays
  o = a;
}`;

/**
 * The ordered spread's threshold of one px, on the CPU (the shader's rule; for tests and tools). With its defaults
 * it is the renderer's default pattern for the first plane (setEnvironmentSpread: cell 2, turn = plane index × 23).
 * @param {number} lx @param {number} ly  the px in its own layer (buffer px + the plane's integer scroll)
 * @param {number} [cell] cell size in px (default 2, the renderer's) @param {number} [turn] turn of the order, 0 … 63
 * @returns {number} (i + 0.5) / 64: the px has crossed when this is under the plane's level
 */
export function spreadThreshold(lx, ly, cell = 2, turn = 0) {
  const qx = Math.floor((lx + 0.5) / cell), qy = Math.floor((ly + 0.5) / cell);
  const i = SPREAD_BAYER4[(qy & 3) * 4 + (qx & 3)] * 4 + SPREAD_B2[((qy >> 2) & 1) * 2 + ((qx >> 2) & 1)];
  return (((i + (turn | 0)) & 63) + 0.5) / 64;
}
const SPREAD_BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], SPREAD_B2 = [0, 2, 3, 1];

// env.cycles (gfx/material.js): the rings of colours, turned once per period, as a table the grade looks entries up in.

/** true when a material in use names a ring: the grade then looks the material of every px up */
function materialsTurn() {
  for (let i = 1; i < materialCount(); i++) if (MATERIAL_TABLE[i * MAT_STRIDE + 5] > 0) return true;
  return false;
}

/**
 * The step a ring of n colours stands at, 0 … n − 1, at t seconds. @param {number} n @param {number} period seconds a turn
 * (in a loop: envPeriod() of it) @param {number} t
 */
export function ringStep(n, period, t) {
  const k = Math.floor((t / period) * n + 1e-6) % n;      // (a tick that lands on a step must not fall short of it)
  return k < 0 ? k + n : k;
}

const RING = new Uint32Array(32), RING_AT = new Uint8Array(32), AT = new Float64Array(1);
/**
 * The step ring q stands at, 0 … n − 1: its own `step` when it has one, else where the clock has turned it.
 * @param {any} env @param {any} q an entry of env.cycles @param {number} n @param {ArrayLike<number>} time [seconds]
 */
const ringNow = (env, q, n, time) => {
  if (typeof q.step === 'number') { const k = Math.floor(q.step) % n; return k < 0 ? k + n : k || 0; }
  const p = q.period === undefined ? 1 : +q.period;
  return ringStep(n, envPeriod(env, p > 0 ? p : 1), time[0]);
};
/** @param {Uint8Array} pal RGBA bytes @param {number} rgb @returns {number} the first used entry of that colour, or −1 */
function entryOf(pal, rgb) {
  for (let i = 0; i < 256; i++) if (pal[i * 4 + 3] && ((pal[i * 4] << 16) | (pal[i * 4 + 1] << 8) | pal[i * 4 + 2]) === rgb) return i;
  return -1;
}

/**
 * One number for what env.cycles shows now: the table is built again when it changes. Allocates nothing.
 * @param {any} env @param {ArrayLike<number>} time [seconds] @param {ArrayLike<number>} kept colours in each ring as
 *   ringTable() last counted them
 */
export function ringKey(env, time, kept) {
  const C = env.cycles;
  let h = 7;
  for (let c = 0; c < CYCLE_MAX; c++) {
    const q = C && C[c], cols = q && q.colors;
    h = Math.imul(h ^ (c + 1), 0x01000193);
    if (!cols) continue;
    for (let k = 0; k < cols.length && k < RING.length; k++) h = Math.imul(h ^ cols[k], 0x01000193);
    h = Math.imul(h ^ (q.dir < 0 ? 64 : 0) ^ (kept[c] > 1 ? ringNow(env, q, kept[c], time) : 0), 0x01000193);
  }
  return h;
}

/**
 * out[c * 256 + i] = the palette entry that entry i shows at t seconds under env.cycles[c] (itself, when it is not in that
 * ring): a px painted colors[k] shows colors[k − steps], or colors[k + steps] with dir −1.
 * @param {Uint8Array} out CYCLE_MAX × 256 @param {any} env @param {number} t seconds
 * @param {Uint8Array} pal the palette, RGBA bytes, alpha 0 = no entry (palette.js PaletteLUT.palette)
 * @param {(cycle: number, rgb: number, why: string) => void} [left] told about a colour that is left out
 * @param {Uint8Array} [kept] CYCLE_MAX: how many colours each ring keeps
 * @returns {Uint8Array}
 */
export function ringTable(out, env, t, pal, left, kept) {
  const C = env.cycles;
  AT[0] = t;
  for (let c = 0; c < CYCLE_MAX; c++) {
    const o = c * 256, q = C && C[c], cols = q && q.colors;
    for (let i = 0; i < 256; i++) out[o + i] = i;
    if (kept) kept[c] = 0;
    if (!cols) continue;
    let n = 0;
    for (let k = 0; k < cols.length && n < RING.length; k++) {
      const rgb = cols[k] >>> 0, at = entryOf(pal, rgb);
      let twice = false;
      for (let j = 0; j < n; j++) if (RING[j] === rgb) twice = true;
      if (at < 0 || twice) { if (left) left(c + 1, rgb, twice ? 'is in the ring twice' : 'is not in env.palette'); continue; }
      RING[n] = rgb; RING_AT[n++] = at;
    }
    if (kept) kept[c] = n;
    if (n < 2) continue;
    const s = ringNow(env, q, n, AT), d = q.dir < 0 ? n - s : s;
    for (let i = 0; i < 256; i++) {
      if (!pal[i * 4 + 3]) continue;
      const rgb = (pal[i * 4] << 16) | (pal[i * 4 + 1] << 8) | pal[i * 4 + 2];
      for (let k = 0; k < n; k++) if (RING[k] === rgb) { out[o + i] = RING_AT[(k + n - d) % n]; break; }
    }
  }
  return out;
}

/**
 * What every palette entry becomes on a scan line (env.screen.scan, present.js), as RGBA bytes: `dim` of its light, as the
 * nearest entry. A colour of a ramp given to r.registerRamps steps down that ramp instead (never up), so a mark held to it
 * stays on it there too; an entry the LUT cannot tell from such a colour goes with it. A ramp with a step the palette lacks (one
 * of another scene) says nothing: every colour here is an entry.
 * @param {Uint8Array} out 256 × 4 @param {Uint8Array} pal RGBA bytes, alpha 0 = no entry @param {number} dim 0..1
 * @param {{ size: number, texels: Float32Array } | null} [ramps] palette.js RampSet
 * @param {{ size: number, texels: Float32Array } | null} [own] the ramps the surfaces of the frame keep to (material.js heldTexels), asked first @returns {Uint8Array}
 */
export function scanEntries(out, pal, dim, ramps = null, own = null) {
  /** @type {(number[] | null)[]} */ const lab = [];
  const rgb = (/** @type {number} */ i, k = 1) => (Math.round(pal[i * 4] * k) << 16) | (Math.round(pal[i * 4 + 1] * k) << 8) | Math.round(pal[i * 4 + 2] * k);
  for (let i = 0; i < 256; i++) lab.push(pal[i * 4 + 3] ? hexToOklab(rgb(i)) : null);
  const W = (RAMP_STEPS + 1) * 4, cell = (/** @type {number} */ v) => Math.min(LUT_SIZE - 1, Math.floor(v * LUT_SIZE));
  /** the ramps to ask: where each begins in its texels @type {{ X: Float32Array, at: number, n: number }[]} */ const sets = [];
  for (const s of [own, ramps]) if (s) for (let r = 1; r <= s.size; r++) {
    const X = s.texels, n = X[r * W];
    let k = 1;
    while (k <= n && entryOf(pal, (Math.round(X[r * W + k * 4] * 255) << 16) | (Math.round(X[r * W + k * 4 + 1] * 255) << 8) | Math.round(X[r * W + k * 4 + 2] * 255)) >= 0) k++;
    if (n > 0 && k > n) sets.push({ X, at: r * W, n });
  }
  out.set(pal);
  for (let i = 0; i < 256; i++) {
    if (!lab[i]) continue;
    const to = hexToOklab(rgb(i, dim));
    let at = -1, step = 0, T = /** @type {Float32Array|null} */ (null);   // the ramp step entry i is (its texel in T), or shares a LUT cell with
    for (let pass = 0; pass < 2 && at < 0; pass++) for (let s = 0; s < sets.length && at < 0; s++) {
      const { X, at: from, n } = sets[s];
      for (let k = n; k >= 1 && at < 0; k--) {
        const q = from + k * 4;
        let hit = true;
        for (let c = 0; c < 3; c++) { const v = pal[i * 4 + c] / 255; if (pass ? cell(v) !== cell(X[q + c]) : Math.abs(v - X[q + c]) > 1e-3) hit = false; }
        if (hit) { at = from; step = k; T = X; }
      }
    }
    let best = Infinity;
    if (T && at >= 0) {
      for (let k = step; k >= 1; k--) {
        const q = at + k * 4, d = Math.abs(T[q + 3] - to[0]);
        if (d < best) { best = d; for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(T[q + c] * 255); }
      }
    } else for (let j = 0; j < 256; j++) {
      const l = lab[j];
      if (!l) continue;
      const d = (l[0] - to[0]) ** 2 + (l[1] - to[1]) ** 2 + (l[2] - to[2]) ** 2;
      if (d < best) { best = d; for (let c = 0; c < 3; c++) out[i * 4 + c] = pal[j * 4 + c]; }
    }
  }
  return out;
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('../gl.js').GLCaps} caps
 * @param {{ width: number, height: number }} size   BUF size
 */
export function createGradePass(gl, caps, size) {
  const W = size.width, H = size.height;
  // LINEAR so the present pass can do sharp-bilinear at non-integer scales; every exact read
  // uses texelFetch, which ignores the filter.
  const target = createTarget(gl, { width: W, height: H, attachments: [{ filter: gl.LINEAR }] });
  /** second target for capture(view) of a view that is not the one on screen */
  const scratch = createTarget(gl, { width: W, height: H, attachments: [{ filter: gl.LINEAR }] });

  /** the grade; its second build for frames with fx marks held to a ramp (lut.glsl.js RAMPS); the third for surfaces that keep to theirs (SURF) @param {boolean} ramps @param {boolean} [surf] */
  const build = (ramps, surf = false) => {
    const fs = surf ? defined(defined(GRADE_FS, 'RAMPS'), 'SURF') : ramps ? defined(GRADE_FS, 'RAMPS') : GRADE_FS;
    const p = createProgram(gl, FULLSCREEN_VS, hdrFlags(fs, caps), surf ? 'grade surfaces' : ramps ? 'grade ramps' : 'grade'), L = p.loc;
    gl.useProgram(p.program);
    gl.uniform1i(L.u_hdr, 0);
    gl.uniform1i(L.u_bloom, 1);
    gl.uniform1i(L.u_aux, 2);
    gl.uniform1i(L.u_palA, 3);
    gl.uniform1i(L.u_palB, 4);
    gl.uniform1i(L.u_lutA, 5);
    gl.uniform1i(L.u_lutB, 6);
    gl.uniform1i(L.u_albedo, 7);
    gl.uniform2f(L.u_invBuf, 1 / W, 1 / H);
    gl.uniform1i(L.u_mat, 10);
    gl.uniform1i(L.u_matTab, 11);
    gl.uniform1i(L.u_cycle, 12);
    if (ramps) { gl.uniform1i(L.u_tag, 8); gl.uniform1i(L.u_ramps, 9); }
    if (surf) { gl.uniform1i(L.u_held, 13); gl.uniform1i(L.u_own, 14); }
    return p;
  };
  const prog = build(false);
  // ramps (renderer.registerRamps): program and table are made when the first ramp is registered
  /** @type {ReturnType<typeof build>|null} */ let rampProg = null;
  /** @type {WebGLTexture|null} */ let rampTex = null;
  let rampVersion = -1;
  /** the second program and the table of `set` on the GPU, up to date @param {import('../palette.js').RampSet} set */
  function setRamps(set) {
    if (!rampProg) rampProg = build(true);
    if (rampVersion === set.version) return;
    if (rampTex) gl.deleteTexture(rampTex);
    rampTex = createTexture(gl, { width: RAMP_STEPS + 1, height: RAMP_MAX + 1, internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, data: set.texels });
    gl.bindTexture(gl.TEXTURE_2D, null);
    rampVersion = set.version;
  }
  // surfaces that keep to a ramp (gfx/material.js `ramp`): program and tables are made in the first frame that shows one
  /** @type {ReturnType<typeof build>|null} */ let surfProg = null;
  /** which ramps a material has; the ramps @type {WebGLTexture|null} */ let heldTex = null, /** @type {WebGLTexture|null} */ ownTex = null;
  /** gMat of the frame, null = no surface keeps to a ramp @type {WebGLTexture|null} */ let surfMat = null;
  let heldVersion = -1;

  const dbg = createProgram(gl, FULLSCREEN_VS, DEBUG_FS, 'debugview');
  const D = dbg.loc;
  gl.useProgram(dbg.program);
  gl.uniform1i(D.u_albedo, 0);
  gl.uniform1i(D.u_aux, 1);
  gl.uniform1i(D.u_tex, 2);
  gl.uniform2f(D.u_invBuf, 1 / W, 1 / H);

  // placeholders so no sampler is ever left without a texture
  const dummyLut = createTexture(gl, { width: 1, height: 1, depth: 1, data: new Uint8Array([0, 0, 0, 255]) });
  const dummyPal = createTexture(gl, { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) });

  // ordered spread (renderer.setEnvironmentSpread): the held frame and its program are made on first use, so a
  // renderer that never spreads allocates and compiles nothing for it
  /** @type {import('../gl.js').Target|null} */ let hold = null;
  /** @type {any} */ let keepProg = null;
  const lc = new Float32Array(2);

  const opts = new Float32Array(4), gain1 = new Float32Array(1), post = new Float32Array(4), land = new Float32Array(4), lview = new Float32Array(4);
  const vig = new Float32Array(4);
  const cycleSaid = new Set();
  const cycleLeft = (/** @type {number} */ c, /** @type {number} */ rgb, /** @type {string} */ why) => {
    const text = `[lut] env.cycles[${c - 1}]: #${rgb.toString(16).padStart(6, '0')} ${why}, so it does not turn`;
    if (!cycleSaid.has(text)) { cycleSaid.add(text); console.warn(text); }
  };

  // env.cycles: the ring table, made when the first material names a cycle
  /** @type {{ tex: WebGLTexture, bytes: Uint8Array, kept: Uint8Array, key: number, pal: any, mat: WebGLTexture|null, tab: WebGLTexture|null }|null} */
  let cyc = null;
  // env.screen.scan: what the entries of the palette in use become on a scan line, made when scan lines are first asked for
  // (a few: a figure that keeps to a ramp comes and goes)
  /** @type {{ tex: WebGLTexture, pal: any, dim: number, version: number, a: number, b: number, used: number }[]} */
  const dimTabs = [];
  let dimClock = 0;

  /** @typedef {{ lut: WebGLTexture, pal: WebGLTexture, bytes: Uint8Array, size: number, buildMs: number }} GpuPalette */
  /** @type {Map<any, GpuPalette|null>} */
  const cache = new Map();
  const warned = new Set();

  /**
   * GPU palette for a registered name or a colour array (built + uploaded once, then cached).
   * @param {string|ArrayLike<number>|null|undefined} palette
   * @returns {GpuPalette|null}
   */
  function resolve(palette) {
    if (palette === null || palette === undefined) return null;
    const hit = cache.get(palette);
    if (hit !== undefined) return hit;
    const built = getPaletteLUT(palette);
    if (!built) {
      // unknown name: not cached, so a palette registered later is picked up
      if (!warned.has(palette)) { warned.add(palette); console.warn(`[lut] palette "${String(palette)}" is not registered — passing colours through`); }
      return null;
    }
    const N = built.size;
    const gp = {
      lut: createTexture(gl, { width: N, height: N, depth: N, data: built.data }),
      pal: createTexture(gl, { width: 256, height: 1, data: built.palette }),
      bytes: built.palette,
      size: N, buildMs: built.buildMs,
    };
    cache.set(palette, gp);
    gl.bindTexture(gl.TEXTURE_3D, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return gp;
  }

  function setClasses(loc, cls) {
    gl.uniform1fv(loc.u_clsZ, cls.z);
    gl.uniform1i(loc.u_clsWorld, cls.world);
    gl.uniform1i(loc.u_clsSky, cls.sky);
    gl.uniform1i(loc.u_clsCount, cls.count);
  }

  return {
    target, scratch,
    get texture() { return target.tex[0]; },
    resolve, setRamps,
    /** The frame's surfaces keep to the ramps of their materials, for the render() calls that follow. @param {WebGLTexture|null} mat gMat, null: none does */
    setSurfaces(mat) {
      surfMat = mat;
      if (!mat) return;
      if (!surfProg) surfProg = build(true, true);
      if (heldVersion === materialVersion()) return;
      heldVersion = materialVersion();
      if (heldTex) { gl.deleteTexture(heldTex); gl.deleteTexture(ownTex); }
      heldTex = createTexture(gl, { width: MAT_MAX, height: 1, data: MATERIAL_RAMPS });
      ownTex = createTexture(gl, { width: RAMP_STEPS + 1, height: HELD_MAX + 1, internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, data: heldTexels() });
      gl.bindTexture(gl.TEXTURE_2D, null);
    },
    /**
     * The scan-line table of a palette (scanEntries) as a 256 × 1 texture; worked out again when one of the four changes.
     * @param {GpuPalette} gp @param {number} dim @param {import('../palette.js').RampSet} ramps
     * @param {ArrayLike<number>} mats the materials of the frame that keep to a ramp, 32 ids to a word
     */
    scanTable(gp, dim, ramps, mats) {
      dimClock++;
      let old = 0;
      for (let i = 0; i < dimTabs.length; i++) {
        const t = dimTabs[i];
        if (t.pal === gp && t.dim === dim && t.version === ramps.version && t.a === mats[0] && t.b === mats[1]) { t.used = dimClock; return t.tex; }
        if (t.used < dimTabs[old].used) old = i;
      }
      if (dimTabs.length < 4) old = dimTabs.push({ tex: createTexture(gl, { width: 256, height: 1 }), pal: null, dim: 0, version: -1, a: 0, b: 0, used: 0 }) - 1;
      const t = dimTabs[old];
      t.pal = gp; t.dim = dim; t.version = ramps.version; t.a = mats[0]; t.b = mats[1]; t.used = dimClock;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, scanEntries(new Uint8Array(1024), gp.bytes, dim, ramps, t.a | t.b ? { size: HELD_MAX, texels: heldTexels(mats) } : null));
      return t.tex;
    },
    /**
     * env.cycles as they stand now, for the render() calls that follow. Off (nothing bound, nothing computed) without
     * env.cycles, without a material that names one, or without a palette.
     * @param {any} env what holds `cycles` and the loop in use (the resolved environment) @param {ArrayLike<number>} time [seconds], in double precision @param {any} palette env.palette
     * @param {WebGLTexture|null} mat gMat @param {WebGLTexture|null} tab the material table (null: no materials this frame)
     */
    setCycles(env, time, palette, mat, tab) {
      const C = env.cycles, gp = C && C.length && mat && tab && materialsTurn() ? resolve(palette) : null;
      if (!gp) { if (cyc) cyc.mat = null; return; }
      if (!cyc) cyc = { tex: createTexture(gl, { width: 256, height: CYCLE_MAX, internalFormat: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE }), bytes: new Uint8Array(256 * CYCLE_MAX), kept: new Uint8Array(CYCLE_MAX), key: 0, pal: null, mat: null, tab: null };
      cyc.mat = mat; cyc.tab = tab;
      if (cyc.pal === gp && cyc.key === ringKey(env, time, cyc.kept)) return;
      ringTable(cyc.bytes, env, time[0], gp.bytes, cycleLeft, cyc.kept);
      cyc.pal = gp; cyc.key = ringKey(env, time, cyc.kept);
      gl.activeTexture(gl.TEXTURE12);
      gl.bindTexture(gl.TEXTURE_2D, cyc.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, CYCLE_MAX, gl.RED, gl.UNSIGNED_BYTE, cyc.bytes);
      gl.activeTexture(gl.TEXTURE0);
    },
    /**
     * @param {WebGLTexture} hdr @param {WebGLTexture} bloom @param {WebGLTexture} gAux
     * @param {any} E resolved environment
     * @param {any} cls scroll classes (gbuffer.js)
     * @param {boolean} snap false → 'prelut' (grade only)
     * @param {import('../gl.js').Target} [out]
     * @param {WebGLTexture|null} [gAlbedo] material colours, for the share of the bloom that lands on surfaces
     *   (env.bloom.land; without it the bloom is a plain add everywhere)
     * @param {WebGLTexture|null} [tag] the fx pass's ramp tag (fx.tagTex; null: no mark is held to a ramp). Call setRamps()
     *   with the ramps it names first
     */
    render(hdr, bloom, gAux, E, cls, snap, out = target, gAlbedo = null, tag = null) {
      const pa = snap ? resolve(E.palette) : null;
      const pb = pa && E.opts[1] > 0 ? resolve(E.paletteB) : null;
      // (a frame with such surfaces takes their build for 'prelut' too: it reads what the composite handed on in hdr.a)
      const surf = surfMat ? surfProg : null, held = surf || (snap && tag && rampProg ? rampProg : null), L = (held || prog).loc;
      out.bind();
      gl.disable(gl.BLEND);
      gl.useProgram((held || prog).program);
      if (held) {
        gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, tag || dummyPal);
        gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, rampTex || dummyPal);
      }
      if (surf) {
        gl.uniform1i(L.u_tagged, !snap ? -1 : tag ? 1 : 0);
        gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, heldTex);
        gl.activeTexture(gl.TEXTURE14); gl.bindTexture(gl.TEXTURE_2D, ownTex);
      }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hdr);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bloom);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, gAux);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, pa ? pa.pal : dummyPal);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, pb ? pb.pal : dummyPal);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_3D, pa ? pa.lut : dummyLut);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_3D, pb ? pb.lut : dummyLut);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, gAlbedo || dummyPal);
      const turn = snap && cyc !== null && cyc.mat !== null ? cyc : null;
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, turn ? turn.mat : surf ? surfMat : dummyPal);
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, turn ? turn.tab : dummyPal);
      gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, turn ? turn.tex : dummyPal);
      gl.uniform1i(L.u_cycles, turn ? 1 : 0);
      gl.uniform1i(L.u_lensN, E.lensCount | 0);
      if (E.lensCount > 0) gl.uniform4fv(L.u_lens, E.lenses);
      gl.uniform4fv(L.u_screen, E.screen);
      gl.uniform4fv(L.u_window, E.window);
      // the vignette: its own centre and radius, or the middle and half the size of what the screen shows
      const va = E.vig, vw = E.window;
      vig[0] = va[0] === va[0] ? va[0] : vw[0]; vig[1] = va[1] === va[1] ? va[1] : vw[1];
      vig[2] = va[2] > 0 ? 1 / va[2] : vw[2]; vig[3] = va[3] > 0 ? 1 / va[3] : vw[3];
      gl.uniform4fv(L.u_vig, vig);
      gl.uniform4fv(L.u_vigCol, E.vigCol);
      gl.uniform4fv(L.u_flash, E.flash);
      land[0] = gAlbedo && E.land ? E.land[0] : 0; land[1] = E.land ? E.land[1] : 0; land[2] = E.land ? E.land[2] : 0;
      gl.uniform4fv(L.u_land, land);
      gl.uniform4fv(L.u_grade, E.grade);
      gl.uniform3fv(L.u_tint, E.tint);
      if (L.u_skyGain) gl.uniform1fv(L.u_skyGain, E.light, 3, 1);
      opts[0] = E.opts[0]; opts[1] = E.opts[1]; opts[2] = pa ? (pb ? 2 : 1) : 0; opts[3] = E.opts[3];
      gl.uniform4fv(L.u_opts, opts);
      // bloom quantum, dither behind the play plane, flat framing band (renderer.js resolveEnv)
      const ep = E.post;
      post[0] = ep ? ep[0] : 0; post[1] = ep ? ep[1] : E.grade[3]; post[2] = E.frame ? E.frame[3] : 0;   // the framing band's z (0 = none)
      if (E.ctx && E.ctx.bloomQuantized) post[0] = 0;   // the bloom pass already resolved its levels (with hysteresis)
      post[3] = E.ptQ ? 1 : 0;     // hdr.a = point-lit flag (composite.glsl.js): no dither there
      gl.uniform4fv(L.u_post, post);
      gl.uniform2iv(L.u_clsAnchor, cls.anchor);
      setClasses(L, cls);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (held) { gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, null); }   // the fx pass writes the tag next frame
      if (turn || surf) { gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, null); }  // … and the G-buffer pass the materials
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_3D, null);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_3D, null);
      return out.tex[0];
    },
    /**
     * Draw a debug view into `out`.
     * @param {keyof typeof DEBUG_VIEWS} view
     * @param {WebGLTexture} gAlbedo @param {WebGLTexture} gAux
     * @param {WebGLTexture} tex the inspected texture (ignored by the G-buffer views)
     * @param {any} cls scroll classes
     * @param {number} [gain]
     * @param {import('../gl.js').Target} [out]
     */
    renderDebug(view, gAlbedo, gAux, tex, cls, gain = 1, out = target) {
      out.bind();
      gl.disable(gl.BLEND);
      gl.useProgram(dbg.program);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gAlbedo);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gAux);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(D.u_view, DEBUG_VIEWS[view] || DEBUG_VIEWS.linear);
      gain1[0] = gain;
      gl.uniform1fv(D.u_gain, gain1);
      lview[0] = 1; lview[1] = LIGHT_VIEW_STOPS; lview[2] = LIGHT_VIEW_TOP;
      gl.uniform4fv(D.u_lview, lview);
      setClasses(D, cls);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return out.tex[0];
    },
    /** true once the ordered spread's target and program exist */
    get spreadReady() { return !!hold; },
    /** Ordered spread, step 1: copy the frame in the grade target into the hold (the previous environment's finished frame). */
    spreadHold() {
      if (!hold) {
        hold = createTarget(gl, { width: W, height: H, attachments: [{ filter: gl.NEAREST }] });
        keepProg = createProgram(gl, FULLSCREEN_VS, SPREAD_FS, 'spread');
        gl.useProgram(keepProg.program);
        gl.uniform1i(keepProg.loc.u_prev, 0);
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, hold.fbo);
      gl.disable(gl.SCISSOR_TEST);
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    },
    /**
     * Ordered spread, step 2: write the held px back into the grade target where the px has not crossed.
     * @param {number} level 0 … 1 @param {number} cell px
     * @param {Int32Array} scroll per-class integer scroll (gbuffer classes.scroll)
     * @param {Float32Array} plane per class: turn of the order (0 … 63), window start, 1 / window length, unused
     */
    spreadKeep(level, cell, scroll, plane) {
      if (!hold) return;
      target.bind();
      gl.disable(gl.BLEND);
      gl.useProgram(keepProg.program);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hold.tex[0]);
      gl.uniform2iv(keepProg.loc.u_scroll, scroll);
      gl.uniform4fv(keepProg.loc.u_plane, plane);
      lc[0] = level; lc[1] = cell;
      gl.uniform2fv(keepProg.loc.u_lc, lc);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      target.dispose();
      scratch.dispose();
      if (hold) { hold.dispose(); gl.deleteProgram(keepProg.program); hold = null; keepProg = null; }
      gl.deleteProgram(prog.program);
      if (rampProg) gl.deleteProgram(rampProg.program);
      if (surfProg) gl.deleteProgram(surfProg.program);
      if (heldTex) { gl.deleteTexture(heldTex); gl.deleteTexture(ownTex); }
      if (cyc) gl.deleteTexture(cyc.tex);
      for (const t of dimTabs) gl.deleteTexture(t.tex);
      if (rampTex) gl.deleteTexture(rampTex);
      gl.deleteProgram(dbg.program);
      gl.deleteTexture(dummyLut);
      gl.deleteTexture(dummyPal);
      for (const gp of cache.values()) if (gp) { gl.deleteTexture(gp.lut); gl.deleteTexture(gp.pal); }
      cache.clear();
    },
  };
}
