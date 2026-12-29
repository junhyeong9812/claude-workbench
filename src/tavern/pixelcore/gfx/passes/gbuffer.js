// @ts-check
// G-buffer pass: clear → sky → baked layers → dynamic Batch.
//
// Target: BUF ((W+2)×(H+2)), gAlbedo + gAux + gMat (RGBA8, NEAREST; gMat: material id, ao; gfx/material.js) + DEPTH24. Texture row 0 is the TOP of
// the view. Buffer px (1,1) is world px floor(camera); a baked layer with parallax p draws its
// layer coordinate L at view px `L - floor(camera * p)` (L = layer.x + texel index), so every
// layer stays on the pixel grid.
//
// The pass also owns the "scroll class" table (shaders/common.glsl.js SCROLL_CLASS): one class
// for the world plane, one per parallax layer, one for the screen-anchored sky, sorted near→far.
// lut.js uses it to anchor the dither to each layer's own pixels and present.js to give each
// layer its own sub-pixel scroll remainder.
//
// RIGID BACKGROUND. The table also carries what the composite needs to evaluate every
// lighting / atmosphere term of a background pixel in that pixel's OWN layer space:
//   cls.scroll  per class: layer px = buffer px + scroll (the integer scroll the layer is drawn with)
//   cls.par     per class: parallax
//   cls.far     index of the farthest background layer's class (-1 = none), cls.farPar its parallax,
//               cls.camRange the camera travel of the scene (from the far layer's size)
// and THE SKY BELONGS TO THE FAR LAYER GROUP: with a background layer present, sky pixels take the
// far layer's class (cls.sky = cls.far: same integer scroll, dither anchor and sub-pixel remainder)
// and the sky's gradient / glow are drawn at the pixel's HOME VIEW position (shaders/common.glsl.js
// HOME_VIEW): the view position the far pixel has when it crosses the centre of the screen — so the
// sky is one rigid picture that scrolls with the far layer and still looks as it did at rest.
//
// Baked layers on the GPU
//   * Every layer is scanned once in CELL×CELL (128 px) cells: empty cells are neither uploaded
//     nor drawn. A layer that is mostly full is one texture; a sparse one (a framing
//     foreground) becomes a few rectangles of merged cells.
//   * setLayers() re-uses the textures of the previous set whenever a rectangle of the same size
//     is needed again (texSubImage2D refill instead of delete + create).
//   * updateLayerRect(name, x, y, w, h) re-uploads one rectangle from the layer's CPU arrays.
//   * The CPU arrays are only REFERENCED (never copied). They are needed again for
//     updateLayerRect and a context restore; setLayers(list, { keep: [...] }) drops the
//     references of every other layer once it is uploaded.
//   * renderWide(): the same layers + Batch into a second target with a guard band of g px on
//     every side — the light scene of the GI pass (lights and walls just outside the view).
//
// LIVE LAYERS (renderer.addLiveLayer): a rectangle of px its OWNER draws on the GPU each time it changes: smoke,
// flying chunks, a material simulation. Its px go through the G-buffer like baked art, so key, lamps, global light,
// shadows, fog and the palette snap treat them the same. What draw(gl, t) writes for every px it covers:
//   location 0  t.albedo  RGBA8  rgb = sRGB colour, a step of a ramp · a = occluder byte / 255: 0 lets light through,
//                                176 (OCC_CAST) a solid that keeps its own light, 255 a slab, 1 … 15 a glow's own level
//   location 1  t.aux     RGBA8  r = z byte / 255, 0 = no px here · g = emissive · ba = (normal * 127 + 128) / 255
//   location 2  t.mat     RG8    r = material id / 255 · g = baked occlusion (dims fill, key AND lamps)
//                                `shade: true` makes it RGBA8, b = share of the KEY alone this px does not get: the
//                                shade a mass throws on itself. Lamps and fill do not see it (sun.js)
//   * t = { fbo, albedo, aux, mat, w, h, fresh }. The targets are bound, the viewport is set, blending and tests are
//     off, and they are cleared to "no px" unless `keep: true`. `fresh` is true when the targets are new: at the first
//     draw and after a lost context. Make programs, buffers and textures then. `depth: true` adds a depth buffer, for
//     things that overlap inside the layer: enable DEPTH_TEST and depthMask in draw().
//   * draw runs only after touch(), once, before the next frame's G-buffer, however often it was touched.
//   * Order: after the baked layers under the same depth test (at equal z the live px wins), before the Batch.
//   * What is built once per scene (frozen shaft light, sky map) is built without them.
//   * Solids (occluder >= 128 in the play band, parallax 1) are stamped into the sun's world-space caster map: they
//     shade on screen and off it, as baked solids do. `casts: false` = there are none; saves the update per touch().
//   * glows() is asked each frame: can a px of the layer emit? Absent = yes. false lets a dark scene skip the GI.
//   * A parallax other than 1 scrolls and is lit as a layer of that plane: give it that layer's z and parallax.
//   * `mats` names the materials draw() writes, so that the steps of a ramp one of them keeps to are asked of the palette.
//   * A draw() that throws switches its layer off, with one console line.

import { createProgram, createTarget, createTexture, FULLSCREEN_VS } from '../gl.js';
import { SKY_FS, LAYER_VS, LAYER_FS } from '../shaders/gbuffer.glsl.js';
import { DEPTH } from '../depth.js';
import { LIGHT_CELL, createLightCells } from '../lightcells.js';
import { idsIn, materialsHeld } from '../material.js';

export const MAX_CLS = 8;
export const CELL = 128;
const PAD = 1;
const CLEAR_ALBEDO = new Float32Array([0, 0, 0, 0]);
const CLEAR_AUX = new Float32Array([0, 0, 128 / 255, 128 / 255]);
const CLEAR_DEPTH = new Float32Array([1]);
const CLEAR_MAT = new Float32Array([0, 0, 0, 0]);
const mod4 = (v) => ((v % 4) + 4) % 4;
/** a layer whose non-empty cells cover at least this share is uploaded whole */
const DENSE = 0.8;
/** z bytes up to this can emit into the light scene (extract.glsl.js: PLAY_Z_MIN .. below the sky) */
const EMIT_ZB_MAX = 254;

/**
 * @typedef {{ tex: WebGLTexture|null, aux: WebGLTexture|null, mat?: WebGLTexture|null, cx: number, cy: number, cw: number, ch: number }} Chunk
 * @typedef {{ name: string, z: number, px: number, py: number, x: number, y: number, w: number, h: number,
 *             chunks: Chunk[], src: import('../pixelbuf.js').BakedLayer|null, cols: number, rows: number,
 *             cells: Uint8Array, rev: number, light: import('../lightcells.js').LightCells, aux32: Uint32Array|null, rgba32: Uint32Array|null,
 *             of: any, ox: number, oy: number, mats: Int32Array }} GpuLayer   cells: bit 0 = not empty, bit 2 = covered by a chunk,
 *             bit 3 = bit 1 is known, bit 1 = holds a pixel that can emit into the light scene · rev: stamp of its last upload · light: its px that block or
 *             give light · aux32, rgba32: src.aux and src.albedo as words, made of the arrays `of` · ox, oy: its texel (0, 0) in what lightSeen() last looked at ·
 *             mats: per cell the materials of its px that keep to a ramp, two words (idsIn)
 * @typedef {{ fbo: WebGLFramebuffer, albedo: WebGLTexture, aux: WebGLTexture, mat: WebGLTexture, w: number, h: number,
 *             fresh: boolean }} LiveTargets   what a live layer's draw() is given (LIVE LAYERS above)
 * @typedef {{ name: string, z: number, px: number, py: number, x: number, y: number, w: number, h: number,
 *             draw: (gl: WebGL2RenderingContext, t: LiveTargets) => void, glows: (() => boolean) | null, casts: boolean,
 *             shade: boolean, keep: boolean, depth: boolean, mats: Int32Array|null, target: import('../gl.js').Target|null, t: LiveTargets|null, dirty: boolean,
 *             shown: boolean, failed: boolean, epoch: number, castEpoch: number, bx: number, by: number,
 *             seen: boolean }} LiveLayer   mats: the materials it says it writes, 32 to a word (null: it does not say) · epoch: stamp of its last draw · castEpoch: the one the sun's map holds ·
 *             bx, by: buffer px of its texel (0,0) in the last render(), seen = some of it was in the buffer
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('../gl.js').GLCaps} caps
 * @param {{ width: number, height: number, depth?: import('../depth.js').DepthModel }} size   BUF size (+ depth model)
 */
export function createGBufferPass(gl, caps, size) {
  const W = size.width, H = size.height;
  const D = size.depth || DEPTH;
  /** parallax layers behind this depth are background (between WALL and the first background band) */
  const FAR_Z = D.bgStart;
  /** z bytes from this one can emit into the light scene */
  const EMIT_ZB_MIN = Math.round(D.playMin * 255);
  /** … and up to this one they block it (extract.glsl.js; a byte to the safe side) @type {import('../lightcells.js').LightRange} */
  const LIGHT_RANGE = { lo: EMIT_ZB_MIN, hi: EMIT_ZB_MAX, block: Math.ceil((D.playMax + 0.02) * 255) };
  const RG8 = { internalFormat: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE };
  // (the third holds the shade of a live layer's own mass in b, for the sun pass)
  const target = createTarget(gl, { width: W, height: H, depth: true, attachments: [{}, {}, {}] });
  /** stand-in for u_mat while a layer has no material bytes (the unit must never hold a texture of the wrong kind) */
  const noMat = createTexture(gl, { width: 1, height: 1, ...RG8, data: new Uint8Array(2) });
  /** gAux of the baked layers alone, copied before what moves is drawn: made for env.rim.plane, the only reader @type {WebGLTexture|null} */
  let stillTex = null, stillNow = false;
  function keepStill() {
    gl.activeTexture(gl.TEXTURE0);
    if (stillTex) gl.bindTexture(gl.TEXTURE_2D, stillTex); else stillTex = createTexture(gl, { width: W, height: H });
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, W, H);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
  }
  const sky = createProgram(gl, FULLSCREEN_VS, SKY_FS, 'sky');
  const layerProg = createProgram(gl, LAYER_VS, LAYER_FS, 'layer');
  gl.useProgram(layerProg.program);
  gl.uniform1i(layerProg.loc.u_albedo, 0);
  gl.uniform1i(layerProg.loc.u_aux, 1);
  gl.uniform1i(layerProg.loc.u_mat, 2);
  gl.uniform1i(layerProg.loc.u_hasMat, 0);
  gl.uniform2f(layerProg.loc.u_bufSize, W, H);

  /** @type {GpuLayer[]} */
  let layers = [];
  /** names whose CPU source is kept after upload (null = all) */
  /** @type {Set<string>|null} */
  let keepSet = null;
  /** @type {import('../gl.js').Target|null} */ let wide = null;
  let wideGuard = 0;
  /** true once a chunk of the current layer set carries material bytes */
  let anyMat = false;
  /** the material ids that keep to a ramp and lie in the px uploaded for the current layer set, 32 to a word */
  const heldIn = new Int32Array(2);
  const found = new Int32Array(2), lost = new Int32Array(2);
  /**
   * The px of this rectangle are new: note such materials in its cells. A cell that had one the rectangle has not is read until it
   * is met again. Nothing is read while no material keeps to a ramp. @returns {boolean} a cell has other ones than before
   */
  function noteHeld(/** @type {GpuLayer} */ l, /** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1) {
    const all = materialsHeld(), s = /** @type {any} */ (l.src);
    if ((all[0] | all[1]) === 0) return false;
    let other = false;
    for (let r = Math.floor(y0 / CELL); r <= Math.floor((y1 - 1) / CELL); r++) for (let c = Math.floor(x0 / CELL); c <= Math.floor((x1 - 1) / CELL); c++) {
      const k = (r * l.cols + c) * 2, cx = c * CELL, cy = r * CELL, ex = Math.min(l.w, cx + CELL), ey = Math.min(l.h, cy + CELL), a = l.mats[k], b = l.mats[k + 1];
      found[0] = found[1] = 0;
      idsIn(found, all, s.mat, s.aux, l.w, Math.max(x0, cx), Math.max(y0, cy), Math.min(x1, ex), Math.min(y1, ey));
      lost[0] = a & ~found[0]; lost[1] = b & ~found[1];
      if ((lost[0] | lost[1]) !== 0) idsIn(found, lost, s.mat, s.aux, l.w, cx, cy, ex, ey);
      if (found[0] === a && found[1] === b) continue;
      l.mats[k] = found[0]; l.mats[k + 1] = found[1]; other = true;
    }
    return other;
  }
  /** heldIn from the cells of all layers */
  function sumHeld() {
    heldIn.fill(0);
    for (const l of layers) for (let k = 0; k < l.mats.length; k += 2) { heldIn[0] |= l.mats[k]; heldIn[1] |= l.mats[k + 1]; }
  }
  const warned = new Set();
  /** live layers, far → near: the renderer's own list (setLive), which outlives this pass @type {LiveLayer[]} */
  let live = [];
  let liveStamp = 0, bakedStamp = 0;
  /** the camera of the last render() */
  const camLast = new Float64Array(2);
  /** where quiet baked px came, went or changed their depth since the last frame (buffer px); past MOVED_MAX the last one grows */
  const MOVED_MAX = 16, movedAt = new Int32Array(MOVED_MAX * 4), movedIn = new Int32Array(MOVED_MAX * 4), movedSize = { cols: 0, rows: 0 };
  let movedN = 0;
  function noteMoved(/** @type {GpuLayer} */ l, /** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1) {
    const ox = l.x - Math.floor(camLast[0] * l.px) + PAD, oy = l.y - Math.floor(camLast[1] * l.py) + PAD, full = movedN === MOVED_MAX, o = (full ? movedN - 1 : movedN++) * 4;
    movedAt[o] = full ? Math.min(movedAt[o], x0 + ox) : x0 + ox; movedAt[o + 1] = full ? Math.min(movedAt[o + 1], y0 + oy) : y0 + oy;
    movedAt[o + 2] = full ? Math.max(movedAt[o + 2], x1 + ox) : x1 + ox; movedAt[o + 3] = full ? Math.max(movedAt[o + 3], y1 + oy) : y1 + oy;
  }
  /** Before lightStamp is read: did those px cover or bare a primitive of the frame that blocks or gives light? @param {import('../batch.js').Batch} batch @param {Float64Array} camF @param {number} g guard band px */
  function askBatch(batch, camF, g) {
    if (movedN === 0) return;
    for (let i = 0; i < movedN * 4; i++) movedIn[i] = movedAt[i] + g;
    movedSize.cols = Math.ceil((W + 2 * g) / LIGHT_CELL); movedSize.rows = Math.ceil((H + 2 * g) / LIGHT_CELL);
    if (batch.loudIn(movedIn, movedN, Math.floor(camF[0]) - PAD - g, Math.floor(camF[1]) - PAD - g, movedSize)) lightStamp++;
    movedN = 0;
  }
  /** goes up when px of a baked layer that block or give light change: an edit of any other px leaves the light scene as it is */
  let lightStamp = 0;
  /** what buildClasses() needs of the baked set, without its pixel arrays (they may be released)
   *  @type {Array<{ z: number, px: number, py: number, x: number, y: number, w: number, h: number }>} */
  let clsSrc = [];

  // scroll classes (see header)
  const cls = {
    count: 1, world: 0, sky: -1,
    epoch: 0,                                 // counts buildClasses(): a reader that caches per-class data compares it
    far: -1,                                  // class of the farthest background layer (-1 = none)
    farPar: new Float32Array(2),              // its parallax
    camRange: new Float32Array(2),            // camera travel of the scene in px (0 = the scene is one screen on that axis)
    scroll: new Int32Array(MAX_CLS * 2),      // per-class integer scroll: layer px = buffer px + scroll
    par: new Float32Array(MAX_CLS * 2),       // per-class parallax
    z: new Float32Array(MAX_CLS).fill(-10),
    // per-class sub-pixel remainder (present). Float64 and snapped to 1/4096 px: present.js rounds remainder × scale
    // to whole device px, and without the snap a camera resting a hair under a whole px (k − 1e-8) puts that product
    // on an exact .5 tie that float32 noise breaks differently from frame to frame (a layer presented 2-0-2 device
    // px instead of 1-1-1).
    frac: new Float64Array(MAX_CLS * 2),
    anchor: new Int32Array(MAX_CLS * 2),      // per-class dither anchor, mod 4 (lut)
    // per-class source data
    kind: new Uint8Array(MAX_CLS),            // 0 world, 1 parallax layer, 2 screen
    px: new Float64Array(MAX_CLS), py: new Float64Array(MAX_CLS),
    lx: new Float64Array(MAX_CLS), ly: new Float64Array(MAX_CLS),
  };
  let warnedClasses = false;
  const glowPx = new Float32Array(3), skyU = new Float32Array(6);
  const stats = { layers: 0, chunks: 0, bytes: 0, fullBytes: 0, reused: 0, created: 0, uploads: 0, rectUploads: 0 };

  function freeLayers() {
    for (const l of layers) for (const c of l.chunks) { if (c.tex) gl.deleteTexture(c.tex); if (c.aux) gl.deleteTexture(c.aux); if (c.mat) gl.deleteTexture(c.mat); }
    layers = [];
  }

  /** The scroll classes of the baked set (clsSrc) and of the live layers that are not on the play plane. */
  function buildClasses() {
    /** @type {Array<{ kind: number, z: number, px: number, py: number, lx: number, ly: number }>} */
    const cs = [{ kind: 0, z: D.Z.SURFACE, px: 1, py: 1, lx: 0, ly: 0 }];
    let skyLayer = false, farLayer = null;
    for (const l of clsSrc) {
      if (l.px === 1 && l.py === 1) continue;
      if (l.z >= D.skyZ) skyLayer = true;
      if (l.z > FAR_Z && (!farLayer || l.z > farLayer.z)) farLayer = l;
      cs.push({ kind: 1, z: l.z, px: l.px, py: l.py, lx: l.x, ly: l.y });
    }
    // a live layer on another plane shares the class of the layer it stands on; only one with no such layer adds a class
    for (const l of live) {
      if ((l.px === 1 && l.py === 1) || cs.some((c) => c.kind === 1 && c.px === l.px && c.py === l.py && Math.abs(c.z - l.z) < D.tol)) continue;
      cs.push({ kind: 1, z: l.z, px: l.px, py: l.py, lx: 0, ly: 0 });
    }
    // sky pixels join the farthest background layer's class; a screen-anchored sky class only without one
    if (!skyLayer && !farLayer) cs.push({ kind: 2, z: 1.0, px: 0, py: 0, lx: 0, ly: 0 });
    cs.sort((a, b) => a.z - b.z);
    if (cs.length > MAX_CLS) {
      if (!warnedClasses) { warnedClasses = true; console.warn(`[gbuffer] more than ${MAX_CLS - 2} parallax layers: the farthest share the world scroll class`); }
      // keep world, sky and the nearest layers
      while (cs.length > MAX_CLS) {
        let k = cs.length - 1;
        while (k >= 0 && cs[k].kind !== 1) k--;
        cs.splice(k, 1);
      }
    }
    cls.count = cs.length; cls.sky = -1; cls.far = -1; cls.epoch++;
    cls.z.fill(-10);
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      cls.kind[i] = c.kind; cls.px[i] = c.px; cls.py[i] = c.py; cls.lx[i] = c.lx; cls.ly[i] = c.ly;
      cls.par[i * 2] = c.px; cls.par[i * 2 + 1] = c.py;
      if (c.kind === 0) cls.world = i;
      else if (c.kind === 2) cls.sky = i;
      if (c.kind === 1) { cls.z[i] = c.z; if (farLayer && c.z === farLayer.z) cls.far = i; }
    }
    if (cls.far >= 0 && !skyLayer) cls.sky = cls.far;
    // camera travel of the scene, from the far layer's size (a layer is view + travel · parallax wide)
    cls.farPar[0] = cls.far >= 0 ? cls.px[cls.far] : 1; cls.farPar[1] = cls.far >= 0 ? cls.py[cls.far] : 1;
    cls.camRange[0] = farLayer && cls.farPar[0] > 0 ? Math.max(0, Math.round((farLayer.w - (W - 2 * PAD)) / cls.farPar[0])) : 0;
    cls.camRange[1] = farLayer && cls.farPar[1] > 0 ? Math.max(0, Math.round((farLayer.h - (H - 2 * PAD)) / cls.farPar[1])) : 0;
  }

  /**
   * Is any pixel of a cell not empty (z byte != 0)? Stops at the first one, so only empty cells
   * are read in full. (aux as little-endian u32: byte 0 = z, byte 1 = emissive.)
   * @param {Uint32Array} u @param {number} w @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1
   * @returns {number} 1 or 0
   */
  function cellFilled(u, w, x0, y0, x1, y1) {
    for (let y = y0; y < y1; y++) {
      const o = y * w;
      for (let x = x0; x < x1; x++) if ((u[o + x] & 255) !== 0) return 1;
    }
    return 0;
  }

  /** Does a cell hold a pixel that can emit into the light scene? (Read lazily: emissiveInView.) */
  function cellEmissive(u, w, x0, y0, x1, y1) {
    for (let y = y0; y < y1; y++) {
      const o = y * w;
      for (let x = x0; x < x1; x++) {
        const v = u[o + x];
        if ((v & 0xff00) !== 0) { const zb = v & 255; if (zb >= EMIT_ZB_MIN && zb <= EMIT_ZB_MAX) return true; }
      }
    }
    return false;
  }

  /** u32 view of a layer's aux bytes (or null when the array is not 4-byte aligned) */
  function auxWords(/** @type {Uint8Array|Uint8ClampedArray} */ aux, /** @type {number} */ n) {
    return (aux.byteOffset & 3) === 0 ? new Uint32Array(aux.buffer, aux.byteOffset, n) : null;
  }

  /** A layer's bytes as words in l.aux32 and l.rgba32, made once an array (null: its owner let them go). */
  function words(/** @type {GpuLayer} */ l) {
    const s = l.src;
    if (!s) l.aux32 = l.rgba32 = l.of = null;
    else if (l.of !== s.aux || !l.rgba32 || l.rgba32.buffer !== s.albedo.buffer) { l.of = s.aux; l.aux32 = auxWords(s.aux, l.w * l.h); l.rgba32 = auxWords(s.albedo, l.w * l.h); }
  }

  /**
   * Rectangles (in cells) covering the non-empty cells: horizontal runs, merged downward while
   * the run repeats, split at the maximum texture size.
   * @param {Uint8Array} cells @param {number} cols @param {number} rows @param {number} maxCells
   * @returns {Array<[number, number, number, number]>} [col, row, ncols, nrows]
   */
  function mergeCells(cells, cols, rows, maxCells) {
    /** @type {Array<[number, number, number, number]>} */ const out = [];
    /** @type {Map<number, [number, number, number, number]>} */ let open = new Map();
    for (let r = 0; r < rows; r++) {
      /** @type {Map<number, [number, number, number, number]>} */ const next = new Map();
      let c = 0;
      while (c < cols) {
        if (!(cells[r * cols + c] & 1)) { c++; continue; }
        let e = c;
        while (e < cols && (cells[r * cols + e] & 1) && e - c < maxCells) e++;
        const key = c * 4096 + e;
        const up = open.get(key);
        if (up && up[3] < maxCells) { up[3]++; next.set(key, up); }
        else { /** @type {[number, number, number, number]} */ const rect = [c, r, e - c, 1]; out.push(rect); next.set(key, rect); }
        c = e;
      }
      open = next;
    }
    return out;
  }

  /** Fill one chunk's textures from the layer's CPU arrays (creating them if needed). */
  function uploadChunk(/** @type {GpuLayer} */ l, /** @type {Chunk} */ c, /** @type {Map<number, Array<[WebGLTexture, WebGLTexture]>>|null} */ pool) {
    const s = l.src;
    if (!s) return;
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, l.w);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, c.cx);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, c.cy);
    const spare = pool ? pool.get(c.cw * 8192 + c.ch) : null;
    if (spare && spare.length) {
      const pair = /** @type {[WebGLTexture, WebGLTexture]} */ (spare.pop());
      c.tex = pair[0]; c.aux = pair[1];
      gl.bindTexture(gl.TEXTURE_2D, c.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, c.cw, c.ch, gl.RGBA, gl.UNSIGNED_BYTE, s.albedo);
      gl.bindTexture(gl.TEXTURE_2D, c.aux);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, c.cw, c.ch, gl.RGBA, gl.UNSIGNED_BYTE, s.aux);
      stats.reused++;
    } else {
      c.tex = createTexture(gl, { width: c.cw, height: c.ch, data: s.albedo });
      c.aux = createTexture(gl, { width: c.cw, height: c.ch, data: s.aux });
      stats.created++;
    }
    // material bytes (RG8), only for a layer that has them; always a texture of its own (never pooled)
    const sm = /** @type {any} */ (s).mat;
    if (sm && sm.length >= l.w * l.h * 2) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (c.mat) {
        gl.bindTexture(gl.TEXTURE_2D, c.mat);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, c.cw, c.ch, gl.RG, gl.UNSIGNED_BYTE, sm);
      } else c.mat = createTexture(gl, { width: c.cw, height: c.ch, ...RG8, data: sm });
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      anyMat = true;
      noteHeld(l, c.cx, c.cy, c.cx + c.cw, c.cy + c.ch);
    }
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    stats.uploads++;
  }

  /** Drop the CPU reference of a fully uploaded layer that is not in the keep list. */
  function maybeRelease(/** @type {GpuLayer} */ l) {
    if (!keepSet || keepSet.has(l.name) || !l.src) return;
    for (const c of l.chunks) if (!c.tex) return;
    l.src = l.aux32 = l.rgba32 = l.of = null;
  }

  /**
   * Upload the baked layers of a scene (replaces the previous set).
   * @param {import('../pixelbuf.js').BakedLayer[]} list
   * @param {{ keep?: string[]|null, restore?: boolean }} [opts]
   *   keep: names of the layers whose CPU arrays stay referenced (default: all);
   *   restore: the list is the one sent before a context loss — a layer whose arrays its owner released (both
   *   null) is skipped without a warning: the owner re-bakes and sends the scene again
   */
  function setLayers(list, opts) {
    // textures of the old set, by size, for re-use
    /** @type {Map<number, Array<[WebGLTexture, WebGLTexture]>>} */
    const pool = new Map();
    for (const l of layers) for (const c of l.chunks) {
      if (c.mat) { gl.deleteTexture(c.mat); c.mat = null; }
      if (!c.tex || !c.aux) continue;
      const k = c.cw * 8192 + c.ch;
      let a = pool.get(k);
      if (!a) pool.set(k, a = []);
      a.push([c.tex, c.aux]);
    }
    layers = [];
    anyMat = false;
    keepSet = opts && opts.keep ? new Set(opts.keep) : null;
    const max = Math.min(caps.maxTextureSize, 4096);
    const maxCells = Math.max(1, Math.floor(max / CELL));
    stats.reused = 0; stats.created = 0; stats.uploads = 0; stats.bytes = 0; stats.fullBytes = 0; stats.chunks = 0;
    for (const l of list || []) {
      const w = l && l.width | 0, h = l && l.height | 0;
      if (!(w > 0 && h > 0) || !l.albedo || !l.aux || l.albedo.length < w * h * 4 || l.aux.length < w * h * 4) {
        if (!(opts && opts.restore && l && l.albedo == null && l.aux == null)) console.warn(`[gbuffer] skipping malformed layer "${l && l.name}"`);
        continue;
      }
      const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL);
      const cells = new Uint8Array(cols * rows);
      const u = auxWords(l.aux, w * h);
      let filled = 0;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const f = u ? cellFilled(u, w, c * CELL, r * CELL, Math.min(w, c * CELL + CELL), Math.min(h, r * CELL + CELL)) : 1;
        cells[r * cols + c] = f;
        if (f & 1) filled++;
      }
      /** @type {Chunk[]} */
      const chunks = [];
      if (filled >= DENSE * cols * rows) {
        for (let cy = 0; cy < h; cy += max) for (let cx = 0; cx < w; cx += max) chunks.push({ tex: null, aux: null, cx, cy, cw: Math.min(max, w - cx), ch: Math.min(max, h - cy) });
        for (let i = 0; i < cells.length; i++) cells[i] |= 4;
      } else {
        for (const [c0, r0, nc, nr] of mergeCells(cells, cols, rows, maxCells)) {
          const cx = c0 * CELL, cy = r0 * CELL;
          chunks.push({ tex: null, aux: null, cx, cy, cw: Math.min(w, cx + nc * CELL) - cx, ch: Math.min(h, cy + nr * CELL) - cy });
          for (let r = r0; r < r0 + nr; r++) for (let c = c0; c < c0 + nc; c++) cells[r * cols + c] |= 4;
        }
      }
      /** @type {GpuLayer} */
      const gl_ = {
        name: l.name, z: l.z, px: l.parallax ? l.parallax[0] : 1, py: l.parallax ? l.parallax[1] : 1,
        x: l.x || 0, y: l.y || 0, w, h, chunks, src: l, cols, rows, cells, rev: ++bakedStamp,
        light: createLightCells(w, h, LIGHT_RANGE), aux32: null, rgba32: null, of: null, ox: 0, oy: 0, mats: new Int32Array(cols * rows * 2),
      };
      for (const c of chunks) {
        stats.bytes += c.cw * c.ch * 8;
        uploadChunk(gl_, c, pool);
      }
      stats.fullBytes += w * h * 8; stats.chunks += chunks.length;
      layers.push(gl_);
    }
    for (const a of pool.values()) for (const p of a) { gl.deleteTexture(p[0]); gl.deleteTexture(p[1]); }
    // (what its px do to the light is read now: an edit is compared with what was uploaded, not with what is painted and not yet sent)
    for (const l of layers) { words(l); for (let r = 0; r < l.light.rows; r++) for (let c = 0; c < l.light.cols; c++) l.light.at(c, r, l.aux32, l.rgba32); }
    movedN = 0;
    for (const l of layers) maybeRelease(l);
    sumHeld();
    stats.layers = layers.length;
    // far → near, so that equal depths resolve to the nearer layer (LEQUAL)
    layers.sort((a, b) => b.z - a.z);
    clsSrc = (list || []).map((l) => ({ z: l.z, px: l.parallax ? l.parallax[0] : 1, py: l.parallax ? l.parallax[1] : 1, x: l.x || 0, y: l.y || 0, w: l.width | 0, h: l.height | 0 }));
    buildClasses();
    lightStamp++;
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // ---- live layers (LIVE LAYERS in the header) --------------------------------------------------------------

  /**
   * The live layers in use, far → near. The list belongs to the renderer and is read in place from then on; call again
   * when a layer was added or taken out. @param {LiveLayer[]} list
   * @returns {boolean} true when the table of scroll classes changed with it
   */
  function setLive(list) {
    const key = () => { let s = ''; for (let i = 0; i < cls.count; i++) s += `${cls.kind[i]},${cls.z[i]},${cls.px[i]},${cls.py[i]};`; return s; };
    live = list;
    const was = key();
    buildClasses();
    return key() !== was;
  }

  /** Release the GPU side of a live layer (it was removed). @param {LiveLayer} l */
  function freeLive(l) {
    if (l.target) l.target.dispose();
    l.target = null; l.t = null; l.shown = false;
  }

  /**
   * Let the owner of every live layer that was touched since the last call draw it. Call before render().
   * @param {() => void} resetState puts the GL state every pass starts from; called before each draw
   * @returns {number} layers drawn; whatever their draws left set, one that threw too, is put back
   */
  function refreshLive(resetState) {
    let n = 0, ran = false;
    for (let i = 0; i < live.length; i++) {
      const l = live[i];
      if (!l.dirty || l.failed) continue;
      l.dirty = false; ran = true;
      try {
        if (!l.target || !l.t) {
          const tg = l.target = createTarget(gl, { width: l.w, height: l.h, depth: l.depth, attachments: [{}, {}, l.shade ? {} : RG8] });
          l.t = { fbo: tg.fbo, albedo: tg.tex[0], aux: tg.tex[1], mat: tg.tex[2], w: l.w, h: l.h, fresh: true };
        }
        resetState();
        l.target.bind();
        if (l.t.fresh || !l.keep) {
          for (let k = 0; k < 3; k++) gl.clearBufferfv(gl.COLOR, k, CLEAR_MAT);
          if (l.depth) { gl.depthMask(true); gl.clearBufferfv(gl.DEPTH, 0, CLEAR_DEPTH); gl.depthMask(false); }
        }
        l.draw(gl, l.t);
        l.t.fresh = false; l.shown = true; l.epoch = ++liveStamp;
        n++;
      } catch (e) {
        l.failed = true; l.shown = false;
        console.warn(`[gbuffer] live layer "${l.name}": draw() threw, the layer is switched off.`, e);
      }
      // (what an upload in a draw() may leave set and every upload of the engine expects at 0)
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
    if (ran) resetState();
    return n;
  }

  /** Is some of a live layer inside the buffer grown by `margin` px? @param {LiveLayer} l @param {Float64Array} camF @param {number} margin */
  function liveInView(l, camF, margin) {
    const x0 = l.x - Math.floor(camF[0] * l.px) + PAD, y0 = l.y - Math.floor(camF[1] * l.py) + PAD;
    return x0 < W + margin && y0 < H + margin && x0 + l.w > -margin && y0 + l.h > -margin;
  }

  /**
   * Hash of what the live layers in the buffer (grown by `margin` px) hold and where they stand: it changes when one of
   * them is drawn again, comes into reach or leaves it. @param {Float64Array} camF @param {number} margin @returns {number} 30 bits
   */
  function liveHash(camF, margin) {
    let h = 0x811c9dc5;
    for (let i = 0; i < live.length; i++) {
      const l = live[i];
      if (!l.shown || !liveInView(l, camF, margin)) continue;
      h = Math.imul(h ^ l.epoch, 16777619);
      h = Math.imul(h ^ Math.floor(camF[0] * l.px), 16777619);
      h = Math.imul(h ^ Math.floor(camF[1] * l.py), 16777619);
    }
    return h & 0x3fffffff;
  }
  /**
   * Does another layer hold a px that blocks or gives light in this rectangle of `l`, where the last camera had them? (From another
   * camera the light is worked out anew in any case.) @param {GpuLayer} l
   */
  function overLight(l, /** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1) {
    const ox = l.x - Math.floor(camLast[0] * l.px), oy = l.y - Math.floor(camLast[1] * l.py);
    for (const q of layers) {
      if (q === l) continue;
      const dx = ox - q.x + Math.floor(camLast[0] * q.px), dy = oy - q.y + Math.floor(camLast[1] * q.py);
      words(q);
      if (q.light.covers(x0 + dx, y0 + dy, x1 + dx, y1 + dy, q.aux32, q.rgba32)) return true;
    }
    for (const q of live) {
      const dx = ox - q.x + Math.floor(camLast[0] * q.px), dy = oy - q.y + Math.floor(camLast[1] * q.py);
      if (q.shown && x0 + dx < q.w && y0 + dy < q.h && x1 + dx > 0 && y1 + dy > 0) return true;
    }
    return false;
  }

  /**
   * Re-upload one rectangle of a layer from its CPU arrays (the ones given to setLayers, already
   * modified by the caller). Coordinates are layer texels.
   * @param {string} name @param {number} x @param {number} y @param {number} w @param {number} h
   * @returns {boolean} false when the layer is unknown or its CPU arrays were released
   */
  function updateLayerRect(name, x, y, w, h) {
    const l = planeOf(name);
    if (!l) {
      // a name that is not in the set: said once. The usual cause is a layer with no pixels at bake time, which
      // bakeScene leaves out of its result unless it is asked to keep it.
      const k = 'unknown ' + name;
      if (!warned.has(k)) { warned.add(k); console.warn(`[gbuffer] updateLayerRect("${name}"): no such layer in the set given to setLayers (${layers.length ? layers.map((q) => q.name).join(', ') : 'none'}) — nothing was drawn. A layer that is empty when the scene is baked is left out: bake with the layer's \`keep: true\` (or bakeScene's \`keepEmpty: true\`) to paint it later.`); }
      return false;
    }
    const s = l.src;
    if (!s) {
      if (!warned.has(name)) { warned.add(name); console.warn(`[gbuffer] updateLayerRect("${name}"): the layer's CPU arrays were released (setLayers keep list)`); }
      return false;
    }
    let x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(l.w, Math.ceil(x + w)), y1 = Math.min(l.h, Math.ceil(y + h));
    if (x1 <= x0 || y1 <= y0) return true;
    l.rev = ++bakedStamp;
    words(l);
    if (l.light.touch(x0, y0, x1, y1, l.aux32, l.rgba32) || (l.light.moved && overLight(l, x0, y0, x1, y1))) lightStamp++;
    else if (l.light.moved) noteMoved(l, x0, y0, x1, y1);
    let other = false;
    // refresh the flags of the touched cells; a cell that was empty and is not any more gets its own chunk
    const u = auxWords(s.aux, l.w * l.h);
    for (let r = Math.floor(y0 / CELL); r <= Math.floor((y1 - 1) / CELL); r++) {
      for (let c = Math.floor(x0 / CELL); c <= Math.floor((x1 - 1) / CELL); c++) {
        const i = r * l.cols + c, had = l.cells[i] & 4;
        const cx = c * CELL, cy = r * CELL, cw = Math.min(l.w, cx + CELL) - cx, ch = Math.min(l.h, cy + CELL) - cy;
        const f = u ? cellFilled(u, l.w, cx, cy, cx + cw, cy + ch) : 1;
        l.cells[i] = f | had;                               // (the emissive flag is read again when needed)
        if (!had && (f & 1)) {
          /** @type {Chunk} */ const chunk = { tex: null, aux: null, cx, cy, cw, ch };
          uploadChunk(l, chunk, null); other = true;
          l.chunks.push(chunk);
          l.cells[i] |= 4;
          stats.chunks++; stats.bytes += cw * ch * 8;
        }
      }
    }
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, l.w);
    for (let j = 0; j < l.chunks.length; j++) {
      const c = l.chunks[j];
      if (!c.tex || !c.aux) continue;
      const ax = Math.max(x0, c.cx), ay = Math.max(y0, c.cy), bx = Math.min(x1, c.cx + c.cw), by = Math.min(y1, c.cy + c.ch);
      if (bx <= ax || by <= ay) continue;
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, ax);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, ay);
      gl.bindTexture(gl.TEXTURE_2D, c.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, ax - c.cx, ay - c.cy, bx - ax, by - ay, gl.RGBA, gl.UNSIGNED_BYTE, s.albedo);
      gl.bindTexture(gl.TEXTURE_2D, c.aux);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, ax - c.cx, ay - c.cy, bx - ax, by - ay, gl.RGBA, gl.UNSIGNED_BYTE, s.aux);
      const sm = /** @type {any} */ (s).mat;
      if (sm && sm.length >= l.w * l.h * 2) {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        if (c.mat) {
          gl.bindTexture(gl.TEXTURE_2D, c.mat);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, ax - c.cx, ay - c.cy, bx - ax, by - ay, gl.RG, gl.UNSIGNED_BYTE, sm);
        } else {
          // the layer got its material bytes after the upload (a kit that named one later): the whole chunk
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, c.cx);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, c.cy);
          c.mat = createTexture(gl, { width: c.cw, height: c.ch, ...RG8, data: sm });
          anyMat = true;
          noteHeld(l, c.cx, c.cy, c.cx + c.cw, c.cy + c.ch); other = true;
        }
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        if (noteHeld(l, ax, ay, bx, by)) other = true;
      }
    }
    if (other) sumHeld();
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    stats.rectUploads++;
    return true;
  }

  /**
   * Does any baked pixel that can emit into the light scene lie inside the buffer (plus `margin`
   * px)? Conservative (128 px cells); a cell's pixels are read the first time it is asked about.
   * @param {Float64Array} camF @param {number} [margin]
   */
  function emissiveInView(camF, margin = 0) {
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      // layer texel L is drawn at buffer px  l.x - floor(cam·p) + PAD + L
      const ox = l.x - Math.floor(camF[0] * l.px) + PAD, oy = l.y - Math.floor(camF[1] * l.py) + PAD;
      const c0 = Math.max(0, Math.floor((-margin - ox) / CELL)), c1 = Math.min(l.cols - 1, Math.floor((W + margin - 1 - ox) / CELL));
      const r0 = Math.max(0, Math.floor((-margin - oy) / CELL)), r1 = Math.min(l.rows - 1, Math.floor((H + margin - 1 - oy) / CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const k = r * l.cols + c;
        let f = l.cells[k];
        if (!(f & 1)) continue;
        if (!(f & 8)) {
          // first look at this cell: read its pixels once (a layer whose CPU arrays are gone
          // counts as emissive — the safe answer)
          const s = l.src, u = s ? auxWords(s.aux, l.w * l.h) : null;
          const em = u ? cellEmissive(u, l.w, c * CELL, r * CELL, Math.min(l.w, c * CELL + CELL), Math.min(l.h, r * CELL + CELL)) : true;
          f = l.cells[k] = f | 8 | (em ? 2 : 0);
        }
        if (f & 2) return true;
      }
    }
    for (let i = 0; i < live.length; i++) {
      const l = live[i];
      if (l.shown && liveInView(l, camF, margin) && (!l.glows || l.glows())) return true;
    }
    return false;
  }

  /**
   * Integer hash of where every layer sits for a float camera (floor(cam · parallax) per layer):
   * two cameras with the same hash put every baked pixel on the same buffer pixel.
   * @param {Float64Array} camF @returns {number}
   */
  function scrollHash(camF) {
    let h = 0x811c9dc5;
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      h = Math.imul(h ^ Math.floor(camF[0] * l.px), 16777619);
      h = Math.imul(h ^ Math.floor(camF[1] * l.py), 16777619);
    }
    return h & 0x3fffffff;                 // (30 bits: never a heap number when it is returned)
  }

  // ---- what blocks or gives light behind the things that move (lightcells.js, Batch.lightHash) ----
  /**
   * The buffer grown by its guard band, in cells of LIGHT_CELL px: 1 where a px of a layer blocks or gives light (all of a live layer may).
   * covers(): is there such a px in this rectangle of it?
   */
  const seen = {
    data: new Uint8Array(0), cols: 0, rows: 0,
    covers(/** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1) {
      for (let i = 0; i < layers.length; i++) { const l = layers[i]; if (l.light.covers(x0 - l.ox, y0 - l.oy, x1 - l.ox, y1 - l.oy, l.aux32, l.rgba32)) return true; }
      for (let i = 0; i < live.length; i++) {
        const l = live[i], x = l.bx + seenAt[3], y = l.by + seenAt[3];
        if (l.shown && x0 < x + l.w && y0 < y + l.h && x1 > x && y1 > y) return true;
      }
      return false;
    },
  };
  /** what it was made for: scroll, light stamp, live layers, guard band */
  const seenAt = new Int32Array(4).fill(-1);
  /** @param {Float64Array} camF @param {number} g guard band px @returns {typeof seen} */
  function lightSeen(camF, g) {
    const at = scrollHash(camF), lv = live.length ? liveHash(camF, g) : 0;
    for (let i = 0; i < layers.length; i++) words(layers[i]);
    if (seenAt[0] !== at || seenAt[1] !== lightStamp || seenAt[2] !== lv || seenAt[3] !== g) {
      seenAt[0] = at; seenAt[1] = lightStamp; seenAt[2] = lv; seenAt[3] = g;
      lookAgain(camF, g);
    }
    return seen;
  }
  function lookAgain(/** @type {Float64Array} */ camF, /** @type {number} */ g) {
    const bw = W + 2 * g, bh = H + 2 * g, cols = Math.ceil(bw / LIGHT_CELL), rows = Math.ceil(bh / LIGHT_CELL);
    if (seen.data.length !== cols * rows) seen.data = new Uint8Array(cols * rows); else seen.data.fill(0);
    seen.cols = cols; seen.rows = rows;
    const data = seen.data;
    const mark = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => {
      for (let r = Math.max(0, y >> 4); r <= Math.min(rows - 1, (y + h - 1) >> 4); r++) for (let c = Math.max(0, x >> 4); c <= Math.min(cols - 1, (x + w - 1) >> 4); c++) data[r * cols + c] = 1;
    };
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i], K = l.light, ox = l.ox = l.x - Math.floor(camF[0] * l.px) + PAD + g, oy = l.oy = l.y - Math.floor(camF[1] * l.py) + PAD + g;
      const c0 = Math.max(0, Math.floor(-ox / LIGHT_CELL)), c1 = Math.min(K.cols - 1, Math.floor((bw - 1 - ox) / LIGHT_CELL));
      const r0 = Math.max(0, Math.floor(-oy / LIGHT_CELL)), r1 = Math.min(K.rows - 1, Math.floor((bh - 1 - oy) / LIGHT_CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (K.at(c, r, l.aux32, l.rgba32) !== 0) mark(ox + c * LIGHT_CELL, oy + r * LIGHT_CELL, LIGHT_CELL, LIGHT_CELL);
    }
    for (let i = 0; i < live.length; i++) if (live[i].shown) mark(live[i].bx + g, live[i].by + g, live[i].w, live[i].h);
  }

  /** Per-frame scroll-class remainders/anchors for a float camera ([x, y] typed array). */
  function updateClasses(camF) {
    const camX = camF[0], camY = camF[1];
    for (let i = 0; i < cls.count; i++) {
      const k = cls.kind[i];
      if (k === 2) {
        cls.frac[i * 2] = 0; cls.frac[i * 2 + 1] = 0; cls.anchor[i * 2] = 0; cls.anchor[i * 2 + 1] = 0;
        cls.scroll[i * 2] = -PAD; cls.scroll[i * 2 + 1] = -PAD;
        continue;
      }
      const fx = camX * cls.px[i], fy = camY * cls.py[i];
      const ix = Math.floor(fx), iy = Math.floor(fy);
      cls.frac[i * 2] = Math.round((fx - ix) * 4096) / 4096; cls.frac[i * 2 + 1] = Math.round((fy - iy) * 4096) / 4096;
      cls.scroll[i * 2] = ix - cls.lx[i] - PAD; cls.scroll[i * 2 + 1] = iy - cls.ly[i] - PAD;
      cls.anchor[i * 2] = mod4(cls.scroll[i * 2]); cls.anchor[i * 2 + 1] = mod4(cls.scroll[i * 2 + 1]);
    }
  }

  /** The live layers, far → near, into the target drawLayers() describes. @returns {number} draw calls */
  function drawLive(camX, camY, bw, bh, g) {
    let draws = 0;
    for (let i = 0; i < live.length; i++) {
      const l = live[i], t = l.t;
      const x0 = l.x - Math.floor(camX * l.px) + PAD + g, y0 = l.y - Math.floor(camY * l.py) + PAD + g;
      const on = l.shown && !!t && x0 < bw && y0 < bh && x0 + l.w > 0 && y0 + l.h > 0;
      if (g === 0) { l.bx = x0; l.by = y0; l.seen = on; }
      if (!on || !t) continue;
      if (draws === 0) { gl.useProgram(layerProg.program); gl.uniform2f(layerProg.loc.u_bufSize, bw, bh); gl.uniform1i(layerProg.loc.u_hasMat, 1); }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.albedo);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, t.aux);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, t.mat);
      gl.uniform4f(layerProg.loc.u_rect, x0, y0, x0 + l.w, y0 + l.h);
      gl.uniform2i(layerProg.loc.u_off, x0, y0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      draws++;
    }
    return draws;
  }

  /** One baked layer into the bound target of size bw × bh, its texel (0, 0) at (ox, oy). @param {GpuLayer} l @returns {number} draw calls */
  function drawChunks(l, ox, oy, bw, bh) {
    let draws = 0;
    for (let j = 0; j < l.chunks.length; j++) {
      const c = l.chunks[j];
      if (!c.tex) continue;
      const x0 = ox + c.cx, y0 = oy + c.cy;
      if (x0 >= bw || y0 >= bh || x0 + c.cw <= 0 || y0 + c.ch <= 0) continue;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, c.tex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, c.aux);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, c.mat || noMat);
      gl.uniform1i(layerProg.loc.u_hasMat, c.mat ? 1 : 0);
      gl.uniform4f(layerProg.loc.u_rect, x0, y0, x0 + c.cw, y0 + c.ch);
      gl.uniform2i(layerProg.loc.u_off, x0, y0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      draws++;
    }
    return draws;
  }

  /**
   * Draw the baked layers, far → near, into the bound target of size bw × bh whose pixel (g, g)
   * is buffer pixel (0, 0). @returns {number} draw calls
   */
  function drawLayers(camX, camY, bw, bh, g) {
    if (!layers.length) return 0;
    let draws = 0;
    gl.useProgram(layerProg.program);
    gl.uniform2f(layerProg.loc.u_bufSize, bw, bh);
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      draws += drawChunks(l, l.x - Math.floor(camX * l.px) + PAD + g, l.y - Math.floor(camY * l.py) + PAD + g, bw, bh);
    }
    return draws;
  }

  /**
   * One baked layer by itself, its texels from (x, y) on, into a target with albedo and aux (what composite.js works
   * out the lamps of a background layer on). @param {GpuLayer} l @param {number} x @param {number} y @param {import('../gl.js').Target} t
   */
  function drawPlane(l, x, y, t) {
    t.bind();
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    gl.clearBufferfv(gl.COLOR, 0, CLEAR_ALBEDO);
    gl.clearBufferfv(gl.COLOR, 1, CLEAR_AUX);
    gl.bindVertexArray(null);
    gl.useProgram(layerProg.program);
    gl.uniform2f(layerProg.loc.u_bufSize, t.width, t.height);
    drawChunks(l, -x, -y, t.width, t.height);
  }

  /** The baked layer called `name`, or null. @param {string} name @returns {GpuLayer|null} */
  function planeOf(name) {
    for (let i = 0; i < layers.length; i++) if (layers[i].name === name) return layers[i];
    return null;
  }

  /** The scroll class of a baked layer: its own; the world's when it scrolls as the play plane does. @param {GpuLayer} l @returns {number} */
  function classOf(l) {
    // (cls.z is a Float32Array: the layer's z is compared as the float it was stored as)
    if (l.px !== 1 || l.py !== 1) for (let i = 0; i < cls.count; i++) if (cls.kind[i] === 1 && cls.z[i] === Math.fround(l.z) && cls.px[i] === l.px && cls.py[i] === l.py) return i;
    return cls.world;
  }

  /**
   * @param {any} E resolved environment (renderer.js resolveEnv); E.camF = float camera
   * @param {import('../batch.js').Batch|null} batch null = baked layers only
   * @returns {number} draw calls issued
   */
  function render(E, batch) {
    const camX = camLast[0] = E.camF[0], camY = camLast[1] = E.camF[1];
    let draws = 0;
    updateClasses(E.camF);
    target.bind();
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, CLEAR_ALBEDO);
    gl.clearBufferfv(gl.COLOR, 1, CLEAR_AUX);
    gl.clearBufferfv(gl.COLOR, 2, CLEAR_MAT);
    gl.clearBufferfv(gl.DEPTH, 0, CLEAR_DEPTH);

    // sky
    gl.useProgram(sky.program);
    gl.uniform2f(sky.loc.u_view, W - 2 * PAD, H - 2 * PAD);
    gl.uniform3fv(sky.loc.u_top, E.skyTop);
    gl.uniform3fv(sky.loc.u_bottom, E.skyBottom);
    gl.uniform3fv(sky.loc.u_glowColor, E.skyGlowColor);
    // E.skyGlow is the glow's place in the view at camera 0; with env.well it scrolls at E.skyGlowPar (resolveEnv)
    glowPx[0] = E.skyGlow[0] * (W - 2 * PAD); glowPx[1] = E.skyGlow[1] * (H - 2 * PAD); glowPx[2] = E.skyGlow[2] * (H - 2 * PAD);
    gl.uniform3fv(sky.loc.u_glow, glowPx);
    const sc = cls.sky >= 0 ? cls.sky : cls.world;            // the class sky pixels belong to
    gl.uniform2i(sky.loc.u_scroll, cls.scroll[sc * 2], cls.scroll[sc * 2 + 1]);
    // (fractional uniforms from a typed array: a non-integer number handed to gl.uniform2f is a heap number per call)
    const scr = cls.kind[sc] === 2;
    skyU[0] = scr ? 1 : cls.px[sc]; skyU[1] = scr ? 1 : cls.py[sc];
    skyU[2] = scr ? 0 : cls.camRange[0]; skyU[3] = scr ? 0 : cls.camRange[1];
    skyU[4] = E.skyGlowPar || 0; skyU[5] = E.skyGlowParY || 0;
    gl.uniform2fv(sky.loc.u_par, skyU, 0, 2);
    gl.uniform2fv(sky.loc.u_camRange, skyU, 2, 2);
    gl.uniform2fv(sky.loc.u_glowPar, skyU, 4, 2);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    draws++;

    // baked layers, far → near; then the live ones (batch = null: the static scene, which they are no part of)
    draws += drawLayers(camX, camY, W, H, 0);
    stillNow = !!batch && E.rimCol[3] > 0.5 && E.rimP[2] > 0.5;
    if (stillNow) keepStill();
    if (batch && live.length) draws += drawLive(camX, camY, W, H, 0);

    // dynamic primitives (world space, parallax 1); batch = null: the static scene only (light freeze)
    if (batch && batch.flush(Math.floor(camX) - PAD, Math.floor(camY) - PAD, W, H) > 0) draws++;

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    return draws;
  }

  /**
   * The light scene's G-buffer: layers + the Batch uploaded by render() again, into a target with
   * a guard band of g px on every side (no sky: it never emits or occludes). Call after render().
   * @param {any} E @param {import('../batch.js').Batch|null} batch null = baked layers only (sky bake)
   * @param {number} g guard band (px)
   * @returns {number} draw calls issued
   */
  function renderWide(E, batch, g) {
    if (!wide || wideGuard !== g) {
      if (wide) wide.dispose();
      wide = createTarget(gl, { width: W + 2 * g, height: H + 2 * g, depth: true, attachments: [{}, {}] });
      wideGuard = g;
    }
    const camX = E.camF[0], camY = E.camF[1], bw = W + 2 * g, bh = H + 2 * g;
    wide.bind();
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, CLEAR_ALBEDO);
    gl.clearBufferfv(gl.COLOR, 1, CLEAR_AUX);
    gl.clearBufferfv(gl.DEPTH, 0, CLEAR_DEPTH);
    gl.bindVertexArray(null);
    let draws = drawLayers(camX, camY, bw, bh, g);
    if (batch && live.length) draws += drawLive(camX, camY, bw, bh, g);
    if (batch && batch.redraw(Math.floor(camX) - PAD - g, Math.floor(camY) - PAD - g, bw, bh) > 0) draws++;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    return draws;
  }

  return {
    target,
    /** gAlbedo */ get albedo() { return target.tex[0]; },
    /** gAux */ get aux() { return target.tex[1]; },
    /** gMat: r = material id, g = ao, b = share of the key a live layer's own mass takes */ get mat() { return target.tex[2]; },
    /** true when an uploaded layer carries material bytes (a live layer always does) */
    get hasMat() { return anyMat || live.length > 0; },
    /**
     * The materials of the baked and the live layers on screen, 32 to a word, as far as they keep to a ramp (gfx/material.js).
     * @param {Int32Array} out @returns {boolean} true: there is also a live layer that does not say what it writes
     */
    heldNow(out) {
      let unsaid = false;
      out[0] = heldIn[0]; out[1] = heldIn[1];
      for (let i = 0; i < live.length; i++) { const l = live[i]; if (!l.shown) continue; if (l.mats) { out[0] |= l.mats[0]; out[1] |= l.mats[1]; } else unsaid = true; }
      return unsaid;
    },
    /** gAux without what moves, or gAux itself in a frame that had no use for it (no env.rim.plane) */ get still() { return stillNow && stillTex ? stillTex : target.tex[1]; },
    /** guard-band G-buffer of the last renderWide() (or null) */
    get wideTarget() { return wide; },
    classes: cls,
    setLayers,
    /** layer chunks not on the GPU yet (uploads are synchronous: always 0; kept for readers) */ get pending() { return 0; },
    updateLayerRect,
    setLive, freeLive, refreshLive, liveHash,
    emissiveInView, lightSeen, askBatch,
    /** goes up when baked px that block or give light change */ get lightStamp() { return lightStamp; },
    scrollHash,
    render,
    renderWide,
    planeOf, classOf, drawPlane,
    /** release the guard-band target (guard switched off) */
    freeWide() { if (wide) { wide.dispose(); wide = null; wideGuard = 0; } },
    /** numbers of the last setLayers(): layers, chunks, bytes (GPU) vs fullBytes, textures reused / created */
    stats,
    /** names of the uploaded layers, far → near, then the live ones (debug) */
    layerNames: () => layers.map((l) => l.name).concat(live.map((l) => l.name)),
    /**
     * The scroll classes as a list for tools (renderer.scrollClasses): one entry per uploaded layer, far → near —
     * { name, z, px, py (parallax), x, y, w, h (layer rectangle in its own px), cls (class index: what final.a
     * holds × 255), kind: 'world' | 'layer' } — and, when the sky has a class of its own, { name: 'sky', kind: 'sky' }.
     * A live layer's entry has `live: true`. Allocates; not for the frame loop.
     */
    scrollClasses() {
      /** @type {any[]} */ const out = [];
      for (const l of layers) out.push({ name: l.name, z: l.z, px: l.px, py: l.py, x: l.x, y: l.y, w: l.w, h: l.h, cls: classOf(l), kind: l.px === 1 && l.py === 1 ? 'world' : 'layer' });
      for (const l of live) {
        const world = l.px === 1 && l.py === 1;
        let ci = cls.world, bd = D.tol;
        if (!world) for (let i = 0; i < cls.count; i++) if (cls.kind[i] === 1 && cls.px[i] === l.px && cls.py[i] === l.py && Math.abs(cls.z[i] - l.z) < bd) { bd = Math.abs(cls.z[i] - l.z); ci = i; }
        out.push({ name: l.name, z: l.z, px: l.px, py: l.py, x: l.x, y: l.y, w: l.w, h: l.h, cls: ci, kind: world ? 'world' : 'layer', live: true });
      }
      if (cls.sky >= 0) out.push({ name: 'sky', z: 1, px: cls.kind[cls.sky] === 2 ? 0 : cls.px[cls.sky], py: cls.kind[cls.sky] === 2 ? 0 : cls.py[cls.sky], x: 0, y: 0, w: 0, h: 0, cls: cls.sky, kind: 'sky' });
      return out;
    },
    /** per layer: name, size, chunk rectangles, whether its CPU arrays are still referenced (debug) */
    describe: () => layers.map((l) => ({ name: l.name, w: l.w, h: l.h, kept: !!l.src, chunks: l.chunks.map((c) => [c.cx, c.cy, c.cw, c.ch, c.tex ? 1 : 0]) })),
    dispose() {
      freeLayers();
      for (const l of live) freeLive(l);
      if (wide) wide.dispose();
      target.dispose();
      gl.deleteTexture(noMat);
      if (stillTex) gl.deleteTexture(stillTex);
      gl.deleteProgram(sky.program);
      gl.deleteProgram(layerProg.program);
    },
  };
}
