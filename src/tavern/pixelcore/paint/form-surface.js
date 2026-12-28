// @ts-check
// paint/form-surface — paintSurface: SHAPE × FORM × MATERIAL → the bytes of a PixelBuf, on any plane.
//
//   const shape = shapeEdge(shapePoly([...]), { kind: 'chip', seed });                  // which px
//   const form  = formRidged(formPlane({ origin, pitch: 40, roll: -18 }), { period });   // which way they face, their u, v
//   const mat   = { ramp, body: 3, pattern: patternOf('scales', { cell: [10, 8] }), wear: 0.4, occ: OCC_CAST };
//   paintSurface(layer, shape, form, mat, { z: 0.62 });
//
// Per px of the shape: the form gives the frame (u, v, du, dv, normal, dz); the material's pattern gives a whole ramp
// step in u, v; wear adds its marks; the px is written with the form's normal, the material's occluder, emission and
// light props, and a depth byte = the base + the form's dz + the pattern's dz (kept within ± 6 bytes: lips nearer,
// joints and recesses farther, which the light reads as relief; what is painted later at the base's own z lies on it: PixelBuf).
// paintSurface paints MATERIAL, never light: the
// engine's key, lamps and shadows model the form from the normals and depth it wrote. `light: { ramp: true }` in the material:
// they only pick the step of its ramp, so your own tones hold under any light (a flat, cel or inked look; gfx/material.js). The one
// exception is a surface that is unlit by its material (light.unlit): `o.shade` then adds whole band steps from the form's
// normal, because nothing else will.
//
// QUIET (paint/quiet.js). Where the buffer has a quiet field (`pb.quiet`; bakeScene({ quiet })) the pattern, the wear and
// the ends of the ramp give way by its steps; a pattern on a round form lets go in its deep shade and lit cap by itself.
//
// A subject is a list of { shape, form, material }: paintSurfaces(pb, list) paints one. Nothing here knows what the
// thing is, how big the frame is or which plane it is on.

import { takes } from '../core/options.js';
import { zToByte, SKY_SNAP_Z } from '../gfx/depth.js';
import { outlineShape } from './prop.js';
import { rampAt } from './tone.js';
import { FRAME, formAnchor } from './form-frame.js';
import { PAT, wearStep } from './form-material.js';
import { shapeHas } from './form-shape.js';
import { keepsPattern, lightQuiet } from './quiet.js';

/** @typedef {import('./form-shape.js').Shape} Shape */
/** @typedef {import('./form-frame.js').Form} Form */
/** @typedef {import('./form-material.js').Material} Material */

/** the most a form + a pattern may move a px's depth byte off the surface's base */
export const RELIEF_BYTES = 6;

const BR = { mat: /** @type {any} */ (0), ao: 0 };

const MATERIAL_OPTIONS = takes('paintSurface: the material', 'ramp body pattern wear vary emis occ light detail seed unit quiet', '', { wear: 'amount step run cluster' });
const ROW_OPTIONS = takes('paintSurfaces: a surface', 'shape form material z clip part shade', 'of face');          // (whose px they are: createSlantView's)
const PAINT_SURFACE_OPTIONS = takes('paintSurface', 'z clip part ztest origin shade line', '', { shade: 'light steps' });

/**
 * Paint one surface. Leaves the buffer's brush as it found it (z, occluder, emission, normal); the brush's light
 * props end at plain matte.
 * @param {import('../gfx/pixelbuf.js').PixelBuf} pb
 * @param {Shape} shape @param {Form} form @param {Material} material
 * @param {{ z?: number | ((F: typeof FRAME) => number) | ((x: number, y: number) => number), clip?: Shape | null, part?: number, ztest?: boolean,
 *   origin?: ArrayLike<number> | null, shade?: { light?: ArrayLike<number>, steps?: number } | null, line?: boolean | number | null }} [o]
 *   line: this surface is a THING of its own (a prop, a letter): the work's one rule for outlines draws its line (core/style.js setStyle); a colour, or
 *   null for none, whatever the rule. Letters (createLetters) are things by themselves; a wall, a hill, a ground are not
 *   z 0..1: the surface's base depth (default: the brush's), or a function of the px's frame (u, v, x, y) for a surface
 *   that rises toward the viewer (a wall on a floor seen from above). A function of TWO arguments gets the px's place in the
 *   buffer, (x, y) => depth, and its depth is kept to the byte: form and pattern then show in the normals only, so on a floor
 *   painted in perspective no raised stone hides the feet that stand on it. A row needs a byte (1 / 255) of its own to sort
 *   from the next: 64 rows lie between Z.WALL and Z.FRONT; for more give a px its height over its foot row (batch.pinZ) · clip: only px inside this shape too · part: only px of
 *   this part id of the shape · ztest: override the brush's · shade { light: direction toward the light [-0.5, -1],
 *   steps: band steps each way (1) }: only for an unlit material · origin [x, y] whole px: where the surface's INSIDE
 *   is counted from — the u, v of a free form (formFlat with no origin, formRelief, formBevel) and the px lattice of
 *   the wear marks — so the same thing painted at another place has the same pattern, facets and marks
 * @returns {number} px written
 */
export function paintSurface(pb, shape, form, material, o = {}) {
  PAINT_SURFACE_OPTIONS(o); MATERIAL_OPTIONS(material);
  const M = material, ramp = /** @type {number[]} */ (M.ramp), body = M.body ?? (ramp.length >> 1), pat = M.pattern ?? null;
  const emis = M.emis ?? 0, clip = o.clip ?? null, part = o.part ?? 0, hasWear = !!M.wear;
  const zb0 = pb.zb, occ0 = pb.occ, emis0 = pb.emis, nx0 = pb.nx, ny0 = pb.ny, zt0 = pb.ztest, mat0 = pb.matId, ao0 = pb.ao;
  const zOf = /** @type {any} */ (typeof o.z === 'function' ? o.z : null), place = zOf !== null && zOf.length > 1, z0 = zOf ? undefined : /** @type {number | undefined} */ (o.z);
  const sky = z0 !== undefined && z0 >= SKY_SNAP_Z, base = z0 !== undefined ? (sky ? 255 : zToByte(z0)) : pb.zb;
  const unlit = !!(M.light && M.light.unlit), sh = unlit && o.shade ? o.shade : null;
  let slx = 0, sly = 0, sst = 0;
  if (sh) { const l = sh.light ?? SHADE_L, ll = Math.hypot(l[0], l[1]) || 1; slx = l[0] / ll; sly = l[1] / ll; sst = sh.steps ?? 1; }
  // light: { ramp: true }: its px keep to this ramp (gfx/material.js)
  BR.mat = M.light && M.light.ramp === true ? { ...M.light, ramp } : M.light ?? 0; BR.ao = 0;
  pb.brush(/** @type {any} */ (BR));
  pb.occ = (M.occ ?? 0) & 255;
  if (o.ztest !== undefined) pb.ztest = o.ztest;
  const F = FRAME, W = shape.w, m = shape.m, before = pb.rejected;
  const aox = o.origin ? Math.round(o.origin[0]) : 0, aoy = o.origin ? Math.round(o.origin[1]) : 0;
  formAnchor.x = aox; formAnchor.y = aoy;
  // quiet: how much of the pattern goes at a px, by the buffer's field and by the light the form knows of
  const field = M.quiet === false ? null : pb.quiet, shades = M.quiet !== false && form.shades === true, key = field !== null && !shades && form.kind !== 'flat' && form.kind !== 'plane' ? field.key : null;
  const Q = field !== null || (shades && (pat !== null || hasWear)) ? { ...M, quiet: 0 } : M, mid = (ramp.length - 1) / 2;
  let q = 0, still = 0;
  // a surface that lies wholly in the quiet sits nearer the middle of its ramp: one shift for all of it, never a contour across it
  if (field !== null) { const s = leastQuiet(field, shape); still = s < 1 || body === mid ? 0 : Math.sign(mid - body) * Math.min(Math.floor(Math.abs(mid - body)), s >= 2.5 ? 2 : 1); }
  let n = 0;
  for (let j = 0; j < shape.h; j++) {
    const y = shape.y + j;
    if (y < 0 || y >= pb.h) continue;
    for (let i = 0; i < W; i++) {
      const id = m[j * W + i];
      if (!id || (part && id !== part)) continue;
      const x = shape.x + i;
      if (x < 0 || x >= pb.w) continue;
      if (clip && !shapeHas(clip, x, y)) continue;
      if (!form.at(x, y, F)) continue;
      F.x = x - aox; F.y = y - aoy;
      PAT.dz = 0; PAT.nx = 0; PAT.ny = 0; PAT.emis = -1;
      if (Q !== M) {
        q = field !== null ? field.at(x, y) : 0;
        if (shades) q += F.q; else if (key !== null) q += lightQuiet(F.nx * key[0] + F.ny * key[1]);
        Q.quiet = q = q > 3 ? 3 : q;
      }
      let off = pat ? pat(F, Q) : 0;
      if (hasWear && (q === 0 || keepsPattern(F.u, F.v, 9, 5, 7, q * 1.5))) off += wearStep(F, M);
      if (q >= 1.5) off = off > 1 ? 1 : off < -1 ? -1 : off;
      let step = body + still + off;
      // the pattern's tilt is in the surface's axes: carried to the picture by the form's projection
      let nx = F.nx, ny = F.ny;
      if (PAT.nx !== 0 || PAT.ny !== 0) {
        nx += PAT.nx * F.ux + PAT.ny * F.vx; ny += PAT.nx * F.uy + PAT.ny * F.vy;
        const l = Math.hypot(nx, ny); if (l > 1) { nx /= l; ny /= l; }
      }
      if (sh) step += Math.round((nx * slx + ny * sly) * sst * 1.4);
      let dz = F.dz + PAT.dz;
      dz = dz < -RELIEF_BYTES ? -RELIEF_BYTES : dz > RELIEF_BYTES ? RELIEF_BYTES : dz;
      const own = sky ? 255 : place ? zToByte(zOf(x, y)) : zOf ? zToByte(zOf(F)) : base, zb = sky || place ? own : own + dz;
      pb.zb = zb < 1 ? 1 : zb > 254 && !sky ? 254 : zb;
      pb.lift = own - (pb.zb | 0);
      pb.emis = (PAT.emis >= 0 ? PAT.emis : emis) & 255;
      pb.nx = Math.round(nx * 127 + 128); pb.ny = Math.round(ny * 127 + 128);
      pb.put(x, y, rampAt(ramp, step));
      n++;
    }
  }
  formAnchor.x = 0; formAnchor.y = 0;
  n -= pb.rejected - before;
  // the caller's brush comes back whole: its material and ao too (a painter that set one keeps it after this call)
  BR.mat = mat0; BR.ao = ao0;
  pb.brush(/** @type {any} */ (BR));
  BR.mat = 0;
  pb.zb = zb0; pb.occ = occ0; pb.emis = emis0; pb.nx = nx0; pb.ny = ny0; pb.ztest = zt0; pb.lift = 0;
  const line = o.line ?? (o.line === null ? null : /** @type {any} */ (shape).thing);
  if (line !== undefined && line !== null && line !== false && !part) outlineShape(pb, shape, { outline: typeof line === 'number' ? line : undefined, ramp, z: z0 });
  return n;
}
const SHADE_L = Object.freeze([-0.5, -1]);

/** The least quiet a field has on a shape, from a coarse sample. @param {import('./quiet.js').QuietField} field @param {Shape} shape */
function leastQuiet(field, shape) {
  const st = Math.max(1, Math.floor(Math.min(shape.w, shape.h) / 12));
  let least = 3;
  for (let j = st >> 1; j < shape.h; j += st) for (let i = st >> 1; i < shape.w; i += st) if (shape.m[j * shape.w + i]) { const q = field.at(shape.x + i, shape.y + j); if (q < least) least = q; if (least <= 0) return 0; }
  return least;
}

const PAINT_SURFACES_OPTIONS = takes('paintSurfaces', 'z dz ztest origin line');

/**
 * Paint a list of surfaces in order (a subject is such a list). Each entry: `{ shape, form, material, z, clip, part,
 * shade }`; `o.z` is the depth of entries that give none, `o.dz` is added to every entry's z (to put the whole thing on
 * another plane).
 * @param {import('../gfx/pixelbuf.js').PixelBuf} pb
 * @param {ReadonlyArray<{ shape: Shape, form: Form, material: Material, z?: number | ((F: any) => number) | ((x: number, y: number) => number), clip?: Shape | null, part?: number, shade?: any }>} list
 * @param {{ z?: number, dz?: number, ztest?: boolean, origin?: ArrayLike<number> | null, line?: boolean | number | null }} [o] origin: as paintSurface's, for
 *   every entry · line: the list is ONE thing, the work's outline runs round the whole of it
 * @returns {number} px written
 */
export function paintSurfaces(pb, list, o = {}) {
  PAINT_SURFACES_OPTIONS(o);
  let n = 0;
  for (const e of list) {
    ROW_OPTIONS(e);
    const z = typeof e.z === 'function' ? e.z : e.z !== undefined ? e.z + (o.dz ?? 0) : o.z !== undefined ? o.z + (o.dz ?? 0) : undefined;
    n += paintSurface(pb, e.shape, e.form, e.material, { z, clip: e.clip, part: e.part, shade: e.shade, ztest: o.ztest, origin: o.origin });
  }
  if (o.line !== undefined && o.line !== null && o.line !== false) outlineShape(pb, list.map((e) => e.shape), { outline: typeof o.line === 'number' ? o.line : undefined, ramp: list[0]?.material.ramp, z: o.z });
  return n;
}
