// @ts-check
// gfx/lightcells — WHICH PX BLOCK OR GIVE LIGHT, so that the light of a scene rests while everything else moves.
//
// The global light (passes/gi.js) is worked out from the light scene (shaders/extract.glsl.js): the px that block it, an occluder on the play plane, and
// those that give it, an emissive px or a lamp's disc. It is the dearest pass of a frame, and it returns its finished picture for nothing as long as that
// scene stays as it is. A figure that walks, a leaf that falls, a painted part that turns are drawn anew in every frame, but most of them neither block nor
// give light: QUIET px. What they do to the light scene is to cover what lies behind them, and that counts only where something there is not quiet.
//
//   createLightCells(w, h, range)   one a baked layer (passes/gbuffer.js): per cell of LIGHT_CELL px a number made of its px that are not quiet, 0 for none, and
//                                   which px they are. Read from the layer's arrays when first asked for, again where the layer is painted anew. A quiet
//                                   px that comes, goes or changes its depth counts where another layer has one that is not (`moved`)
//   Batch.lightHash(seen, x, y)     (batch.js) a number for what the light scene sees of the primitives of a frame
// The renderer folds both into what it compares with the last frame. A mistake may only go one way: to work the light out once too often.

/** px of a cell, across and down (16: a row of px is one Uint16) */
export const LIGHT_CELL = 16;
const L = LIGHT_CELL;

/**
 * @typedef {{ lo: number, hi: number, block: number }} LightRange   depth bytes: px outside lo … hi are never in the light scene, an occluder counts up to `block`
 * @typedef {{ cols: number, rows: number, at(c: number, r: number, aux: Uint32Array | null, rgba: Uint32Array | null): number,
 *   covers(x0: number, y0: number, x1: number, y1: number, aux: Uint32Array | null, rgba: Uint32Array | null): boolean,
 *   touch(x0: number, y0: number, x1: number, y1: number, aux: Uint32Array | null, rgba: Uint32Array | null): boolean, readonly moved: boolean }} LightCells
 */

/** Is a px (or a primitive) of this occluder byte and emissive byte quiet, wherever it lies? 1 … 15: a glow with a light level of its own, 1 gives none (batch.js emisGI). */
export const isQuiet = (/** @type {number} */ occ, /** @type {number} */ emis) => occ < 16 && (emis === 0 || occ === 1);

/**
 * The cells of one layer of w × h px. `aux` and `rgba` are the layer's bytes as little-endian words (depth, emissive, … · colour, occluder); null when their owner
 * has let them go: then every cell counts.
 * @param {number} w @param {number} h @param {LightRange} range @returns {LightCells}
 */
export function createLightCells(w, h, range) {
  const cols = Math.ceil(w / L), rows = Math.ceil(h / L), { lo, hi, block } = range;
  /** a number made of the px of a cell that are not quiet (0: none) · −1: not read yet */
  const sum = new Int32Array(cols * rows).fill(-1);
  /** … and which they are: a word a row of px, bit x of it the x-th */
  const px = new Uint16Array(cols * rows * L);
  /** a number made of the depths of ALL px of a cell: what its quiet px may cover */
  const deep = new Int32Array(cols * rows);
  let moved = false;
  /** of a cell that was edited, what its px were when they were last sent, as sign() has them; UNKNOWN: painted before, and not sent yet perhaps */
  const sent = /** @type {(Uint32Array | undefined)[]} */ ([]), UNKNOWN = 0xffffffff;
  /** what the light scene can tell of a px: its depth while it is quiet (under 256), else a number of its depth, light, colour and occluder */
  const sign = (/** @type {number} */ v, /** @type {number} */ c) => {
    const z = v & 255, occ = c >>> 24, emis = (v >>> 8) & 255;
    if (z < lo || z > hi || isQuiet(occ, emis) || (emis === 0 && z > block)) return z;
    const s = Math.imul(c ^ Math.imul(v & 0xffff, 0x9e3779b1), 0x5bd1e995);
    return ((s ^ (s >>> 15)) >>> 1) + 256;
  };

  /** @param {number} k @param {Uint32Array | null} aux @param {Uint32Array | null} rgba @returns {number} */
  function read(k, aux, rgba) {
    const cx = (k % cols) * L, cy = Math.floor(k / cols) * L;
    if (!aux || !rgba) { px.fill(0xffff, k * L, k * L + L); return sum[k] = 1; }
    const x1 = Math.min(L, w - cx), y1 = Math.min(L, h - cy);
    let s = 0x2545f491, d = 0x2545f491, any = 0;
    for (let y = 0; y < y1; y++) {
      let row = 0;
      for (let x = 0, i = (cy + y) * w + cx; x < x1; x++, i++) {
        const v = aux[i], z = v & 255;
        d = Math.imul(d ^ z, 0x5bd1e995); d ^= d >>> 15;
        if (z < lo || z > hi) continue;
        const c = rgba[i], occ = c >>> 24, emis = (v >>> 8) & 255;
        if (isQuiet(occ, emis) || (emis === 0 && z > block)) continue;
        row |= 1 << x;
        s = Math.imul(s ^ c, 0x5bd1e995); s ^= s >>> 15;
        s = Math.imul(s ^ (v & 0xffff) ^ (y << 20) ^ (x << 24), 0x5bd1e995); s ^= s >>> 13;
      }
      px[k * L + y] = row; any |= row;
    }
    deep[k] = d;
    return sum[k] = any === 0 ? 0 : (s & 0x3fffffff) || 1;
  }

  return {
    cols, rows,
    /** The number of cell (c, r). */
    at(c, r, aux, rgba) { const k = r * cols + c; return sum[k] < 0 ? read(k, aux, rgba) : sum[k]; },
    /** Is a px of the rectangle x0 … x1, y0 … y1 (layer px, the last ones left out) not quiet? */
    covers(x0, y0, x1, y1, aux, rgba) {
      x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w, x1); y1 = Math.min(h, y1);
      if (x1 <= x0 || y1 <= y0) return false;
      for (let r = y0 >> 4; r <= (y1 - 1) >> 4; r++) for (let c = x0 >> 4; c <= (x1 - 1) >> 4; c++) {
        const k = r * cols + c;
        if ((sum[k] < 0 ? read(k, aux, rgba) : sum[k]) === 0) continue;
        const a = Math.max(0, x0 - c * L), b = Math.min(L, x1 - c * L), span = ((1 << b) - 1) & ~((1 << a) - 1);
        for (let y = Math.max(y0, r * L); y < Math.min(y1, r * L + L); y++) if ((px[k * L + (y & 15)] & span) !== 0) return true;
      }
      return false;
    },
    /** The rectangle was painted anew: does the light scene see a difference? (A cell nobody has asked about yet has nothing to differ from.) */
    touch(x0, y0, x1, y1, aux, rgba) {
      let differs = false;
      moved = false;
      for (let r = Math.max(0, y0 >> 4); r <= Math.min(rows - 1, (y1 - 1) >> 4); r++) for (let c = Math.max(0, x0 >> 4); c <= Math.min(cols - 1, (x1 - 1) >> 4); c++) {
        const k = r * cols + c, was = sum[k], far = deep[k];
        if (was < 0) continue;
        const now = read(k, aux, rgba);
        if (!aux || !rgba) { differs = true; continue; }                      // (bytes that cannot be read as words: it may be anything)
        let S = sent[k];
        if (!S) {
          if (now === was && deep[k] === far) continue;
          S = sent[k] = new Uint32Array(L * L).fill(UNKNOWN);                 // (the change may lie beside the rectangle and be sent later)
          if (now !== was) differs = true; else moved = true;
        }
        for (let y = Math.max(y0, r * L), ye = Math.min(y1, h, r * L + L); y < ye; y++) for (let x = Math.max(x0, c * L), xe = Math.min(x1, w, c * L + L); x < xe; x++) {
          const i = y * w + x, o = (y & 15) * L + (x & 15), a = S[o], b = sign(aux[i], rgba[i]);
          if (a === b) continue;
          S[o] = b;
          if (b > 255 || (a > 255 && a !== UNKNOWN)) differs = true; else moved = true;
        }
      }
      return differs;
    },
    /** Did px of the last rectangle come, go or change their depth? Then it may cover, or bare, what another layer has there. */
    get moved() { return moved; },
  };
}
