// @ts-check
// paint/slant — THINGS BUILT ON A FLOOR PLAN AND SEEN AT A SLANT (2:1 isometric, three-quarter, any turn): walls,
// leaning planes, boxes, prisms, posts, bars and openings as rows of data, in materials of your own. They come out as surfaces for paintSurfaces
// (form-surface.js): a mask, a form (the way it faces and its own u, v, so patterns run along it) and a depth: ONE DEPTH
// BYTE PER PX OF HEIGHT over the floor. So the nearer foot wins at every px, in the bake and against actors drawn with
// batch.pinZ, and env.lights.floor finds the foot of every px.
//
//   const V = createSlantView({ turn: 45, slant: 0.5, x: 160, y: 60 });              // plan (0, 0) is floor px (160, 60)
//   const shed = V.build([
//     { kind: 'box', at: [0, 0, 40, 28], h: 24, material: 'wall', faces: { top: 'tin' } },
//     { kind: 'patch', face: 'b+', at: [12, 0, 28, 20], material: 'steel' },         // on the row above: a door frame,
//     { kind: 'opening', face: 'b+', at: [14, 0, 26, 18], deep: 3, material: 'steel', back: 'dark' },      // and a door
//     { kind: 'lean', foot: [0, 40, 16, 40, 40, 16], top: [0, 28, 22, 40, 28, 22], thick: 2, material: 'tin' },
//     { kind: 'post', at: [2, 39], h: 16, w: 2, material: 'steel' },
//   ], { materials: { wall: { ramp: CLAY, body: 3, pattern: patternOf('courses') }, tin: …, steel: …, dark: … } });
//   paintSurfaces(pb, shed.surfaces);        // the floor first, at V.floor.z; then the things, in any order
//   bakeOcclusion(pb, { floor: V.floor.z }); shed.block(pb);             // last: contact shade, and what stops the lamps
//
// THE PLAN has two axes on the floor, a and b; h = px UP THE PICTURE. createSlantView({ turn, slant, snap, scale, x, y, z }):
//   turn 45     degrees the plan is turned on the floor. 0: a runs right, b toward the viewer. 45: a right and down, b
//               left and down. + 180 shows the same thing from behind
//   slant 0.5   px down the picture per px of floor, 0.1 (a low view) to 1 (from above, uprights still drawn): the slant
//               of env.lights.floor. Pass `lights: { floor: V.floor }`
//   snap true   both axes run in whole steps (2:1, 3:1, 1:1, 3:2 …), the clean lines of pixel art; false: the exact angle
//   scale 1     px columns a unit of the flatter axis covers. `a`, `b` instead of turn: the px one unit covers, [x, y] each
//   x, y 0      floor px of plan (0, 0) · z Z.WALL, the depth of the floor
// V.unit = plan units that look as long as 1 px of height (0.82 at 2:1): a wheel of radius r px is r × V.unit units wide.
//
// THE ROWS. h = a height or [from, to]. `material`: a Material (form-material.js) or its name in `materials`; `faces:
// { top: … }` gives a face, or a group of them, another one. Each kind, what it takes, its faces (group):
//   box      at [a0, b0, a1, b1], h                                                 a- a+ b- b+ (side), top
//   wall     line [a0, b0, a1, b1], h, or outline [[u, up], …] over h · thick units (0: a sheet)          face, rim
//   lean     foot, top: two lines [a, b, h, a, b, h] (top: or one point) · thick px (0: a sheet)          face, rim
//   prism    plan [[a, b], …], h · top: as many points, for a taper (a hopper, a hip roof)                0 1 … (side), top
//            or along 'a' | 'b', from, to, profile [[other axis, h], …]: a gable roof, a stair, a pipe    0 1 … (top where
//            they look up, else side), a- a+ (end)
//   post     at [a, b], h, w px wide or [foot, top]: round, upright                                       side, top
//   bar      from, to [a, b, h], w px: a rail, a brace, a leg                                             side
//   opening  in a face of the solid row above (or of the one named `on`): face (a name or several), at [u0, up0, u1, up1]
//            or outline; deep units into an upright face, px into any other (0) · material its sides, back what shuts it.
//            Without `back` one sees through, and where it goes right through a wall, light and walkers pass. It cuts the
//            patches listed before it
//   patch    the same place, another material: a sign, a plinth, a frame
//   edge     1: ramp steps on the px line where two faces of a solid meet, less on an inner one; [1, -1] says both; 0: none
// A face counts u along +a (along +b where it runs that way) from its low end, and up in px of height from its foot, on a
// slope too; a level face counts a and b. Patterns get v = px rows down from its foot (negative), whole on walls and roofs.
//
// V.build(rows, { materials, at: [a, b], h, turn, edge }) puts the thing at a place of the plan, h px up, turned by
// `turn` degrees about its own (0, 0) → { surfaces, box, footprint(), block(pb), blocker(), heightAt(a, b) }.
// Actors: feet drawn at V.pt(a, b, h), sorted and pinned by V.row(a, b): createYSort((it) => it.row, V.floor.z, { rise:
// true }); walls: createTilemap(grid, { solid: shed.blocker(1, 24) }).
//
// LIMITS. Depth has room for 79 px over a floor at Z.WALL: what is taller shares the last byte, so paint such things far to
// near (inside one build any height is right). A solid stops a lamp as a column from the floor to its top. Undersides show
// only on sheets and on `thick` planes. A material's `occ` is not used: light comes from the engine.

import { takes } from '../core/options.js';
import { PLAY_Z_MIN, Z, zToByte } from '../gfx/depth.js';
import { formPlane } from './form-frame.js';
import { PAT } from './form-material.js';
import { shapeCurve, shapeEllipse, shapeFn, shapeHas, shapeMask, shapeOp, shapePoly } from './form-shape.js';

/** @typedef {import('./form-shape.js').Shape} Shape */
/** @typedef {import('./form-material.js').Material} Material */
/** @typedef {[number, number, number]} P3 */
/**
 * One row of a thing (see the head of this file for what each kind reads).
 * @typedef {{ kind: 'box' | 'wall' | 'lean' | 'prism' | 'post' | 'bar' | 'opening' | 'patch', name?: string,
 *   material?: Material | string, faces?: Record<string, Material | string>, edge?: number | ArrayLike<number>,
 *   at?: ArrayLike<number>, h?: number | ArrayLike<number>, line?: ArrayLike<number>, outline?: ArrayLike<ArrayLike<number>>,
 *   thick?: number, foot?: ArrayLike<number>, top?: any, plan?: ArrayLike<ArrayLike<number>>, along?: 'a' | 'b', from?: any,
 *   to?: any, profile?: ArrayLike<ArrayLike<number>>, w?: number | ArrayLike<number>, on?: string, face?: string | string[],
 *   deep?: number, back?: Material | string | null }} SlantRow
 * @typedef {{ shape: Shape, form: import('./form-frame.js').Form, material: Material, z: (F: any) => number, of: string, face: string }} SlantSurface
 * @typedef {ReturnType<typeof createSlantView>} SlantView
 * @typedef {ReturnType<SlantView['build']>} SlantThing
 */

const D2R = Math.PI / 180, EPS = 1e-6;
/** two faces of a solid meet in an EDGE when they turn by more than this (cosine): the facets of a round prism do not */
const SHARP = 0.8;

const sub = (/** @type {P3} */ p, /** @type {P3} */ q) => /** @type {P3} */ ([p[0] - q[0], p[1] - q[1], p[2] - q[2]]);
const add = (/** @type {P3} */ p, /** @type {P3} */ q, k = 1) => /** @type {P3} */ ([p[0] + q[0] * k, p[1] + q[1] * k, p[2] + q[2] * k]);
const cross = (/** @type {P3} */ p, /** @type {P3} */ q) => /** @type {P3} */ ([p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]);
const dot = (/** @type {P3} */ p, /** @type {P3} */ q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const mid = (/** @type {P3[]} */ ps) => { let m = /** @type {P3} */ ([0, 0, 0]); for (const p of ps) m = add(m, p, 1 / ps.length); return m; };
/** the normal of a ring of points, as long as twice its area @param {P3[]} ps */
const normalOf = (ps) => { let n = /** @type {P3} */ ([0, 0, 0]); for (let i = 0; i < ps.length; i++) { const p = ps[i], q = ps[(i + 1) % ps.length]; n = add(n, [(p[1] - q[1]) * (p[2] + q[2]), (p[2] - q[2]) * (p[0] + q[0]), (p[0] - q[0]) * (p[1] + q[1])]); } return n; };
const unit = (/** @type {P3} */ p) => { const l = Math.hypot(p[0], p[1], p[2]) || 1; return /** @type {P3} */ ([p[0] / l, p[1] / l, p[2] / l]); };
/** a height or [from, to] → [from, to] @param {any} h @returns {[number, number]} */
const span = (h) => (typeof h === 'number' ? [0, h] : [+h[0], +h[1]]);
const pair = (/** @type {any} */ v, k = 1) => (typeof v === 'number' ? [v, v * k] : [+v[0], +v[1]]);

/**
 * Points along an arc, for outlines and profiles: a round arch, a barrel roof, a wheel (all the way round: 0 to 360).
 * @param {number} x @param {number} y the middle @param {number} rx @param {number} ry
 * @param {number} from @param {number} to degrees: 0 right, 90 up @param {number} [n] steps (12)
 * @returns {Array<[number, number]>} n + 1 points, or n when the arc closes
 */
export function arcPoints(x, y, rx, ry, from, to, n = 12) {
  const out = /** @type {Array<[number, number]>} */ ([]), whole = Math.abs(Math.abs(to - from) - 360) < EPS;
  for (let i = 0; i < (whole ? n : n + 1); i++) { const t = (from + ((to - from) * i) / n) * D2R; out.push([x + rx * Math.cos(t), y + ry * Math.sin(t)]); }
  return out;
}

// ---- solids: every flat one is a ring of points carried to another ring ---------------------------------------------

/**
 * The faces between two rings of points and the rings themselves. `out` = a way that leads out of the solid there.
 * @param {P3[]} p @param {P3[]} q @param {(i: number) => string} id @param {string} capP @param {string} capQ
 */
function loft(p, q, id, capP, capQ) {
  const n = p.length, cp = mid(p), cq = mid(q), axis = sub(cq, cp), faces = [];
  let s = 0;                                             // which way round the rings run
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; s += dot(cross(sub(p[i], cp), sub(p[j], cp)), axis) + dot(cross(sub(q[i], cq), sub(q[j], cq)), axis); }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, e = sub(p[j], p[i]), e2 = sub(q[j], q[i]), edge = dot(e, e) >= dot(e2, e2) ? e : e2, o = cross(edge, axis);
    const pts = [p[i], p[j], q[j], q[i]].filter((v, k, l) => { const w = sub(v, l[(k + 3) % 4]); return dot(w, w) > EPS; });
    if (pts.length > 2) faces.push({ id: id(i), pts, out: s < 0 ? /** @type {P3} */ ([-o[0], -o[1], -o[2]]) : o });
  }
  faces.push({ id: capP, pts: p, out: /** @type {P3} */ ([-axis[0], -axis[1], -axis[2]]) }, { id: capQ, pts: q, out: axis });
  // (a ring may close to a line or a point: a hip roof, a pyramid)
  return faces.filter((f) => !(Math.hypot(...normalOf(f.pts)) <= 1e-3));
}

/** the line [a0, b0, a1, b1] with its low end first (along +a, or +b when it runs that way) @param {ArrayLike<number>} l */
const lowFirst = (l) => (l[2] - l[0] < -EPS || (Math.abs(l[2] - l[0]) <= EPS && l[3] < l[1]) ? [l[2], l[3], l[0], l[1]] : [l[0], l[1], l[2], l[3]]);
/** what a row must have @param {SlantRow} r @param {string[]} names */
const need = (r, ...names) => { for (const n of names) if (/** @type {any} */ (r)[n] === undefined) throw new Error(`slant: a '${r.kind}' row needs \`${n}\`${r.name ? ` ('${r.name}')` : ''}`); };
const lift = (/** @type {ArrayLike<ArrayLike<number>>} */ ps, /** @type {number} */ h) => Array.from(ps, (p) => /** @type {P3} */ ([p[0], p[1], h]));

/**
 * What each flat kind is made of: its faces in the thing's own plan (out null: a sheet, seen from both sides) and the
 * plan area it covers with the heights it reaches.
 * @type {Record<string, (r: any) => { faces: Array<{ id: string, pts: P3[], out: P3 | null }>, area?: number[][], sheet?: P3[] }>}
 */
const FLAT = {
  box(r) {
    need(r, 'at', 'h');
    const [h0, h1] = span(r.h), a0 = Math.min(r.at[0], r.at[2]), a1 = Math.max(r.at[0], r.at[2]), b0 = Math.min(r.at[1], r.at[3]), b1 = Math.max(r.at[1], r.at[3]);
    const ring = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
    return { faces: loft(lift(ring, h0), lift(ring, h1), (i) => ['b-', 'a+', 'b+', 'a-'][i], 'under', 'top'), area: ring };
  },
  wall(r) {
    need(r, 'line');
    if (r.h === undefined && !r.outline) need(r, 'h');
    const [h0, h1] = r.h === undefined ? [0, 0] : r.outline && typeof r.h === 'number' ? [r.h, r.h] : span(r.h), l = lowFirst(r.line), len = Math.hypot(l[2] - l[0], l[3] - l[1]) || 1;
    const da = (l[2] - l[0]) / len, db = (l[3] - l[1]) / len, uv = r.outline ? Array.from(r.outline) : [[0, 0], [len, 0], [len, h1 - h0], [0, h1 - h0]];
    const pts = uv.map((/** @type {any} */ p) => /** @type {P3} */ ([l[0] + da * p[0], l[1] + db * p[0], h0 + p[1]]));
    if (!(r.thick > 0)) return { faces: [{ id: 'face', pts, out: null }], sheet: pts };
    const s = /** @type {P3} */ ([-db * r.thick / 2, da * r.thick / 2, 0]), us = uv.map((/** @type {any} */ p) => p[0]), u0 = Math.min(...us), u1 = Math.max(...us);
    const at = (/** @type {number} */ u, /** @type {number} */ k) => [l[0] + da * u + s[0] * k, l[1] + db * u + s[1] * k];
    return { faces: loft(pts.map((p) => add(p, s, -1)), pts.map((p) => add(p, s)), () => 'rim', 'face', 'face'), area: [at(u0, -1), at(u1, -1), at(u1, 1), at(u0, 1)] };
  },
  lean(r) {
    need(r, 'foot', 'top');
    const f = r.foot, t = r.top, f0 = /** @type {P3} */ ([f[0], f[1], f[2]]), f1 = /** @type {P3} */ ([f[3], f[4], f[5]]), pts = [f0, f1];
    if (t.length > 3) {
      const t0 = /** @type {P3} */ ([t[0], t[1], t[2]]), t1 = /** @type {P3} */ ([t[3], t[4], t[5]]);
      if (dot(sub(f1, f0), sub(t1, t0)) < 0) pts.push(t0, t1); else pts.push(t1, t0);
      const e = sub(f1, f0), n = unit(cross(e, sub(pts[2], f0)));
      if (Math.abs(dot(n, sub(pts[3], f0))) > 0.75) throw new Error("slant: the foot and the top of a 'lean' row do not lie in one plane: split it into two with one point on top");
    } else pts.push(/** @type {P3} */ ([t[0], t[1], t[2]]));
    if (!(r.thick > 0)) return { faces: [{ id: 'face', pts, out: null }], sheet: pts };
    return { faces: loft(pts.map((p) => add(p, [0, 0, -r.thick])), pts, () => 'rim', 'under', 'face'), area: pts };
  },
  prism(r) {
    if (r.along) {
      need(r, 'from', 'to', 'profile');
      const lo = Math.min(r.from, r.to), hi = Math.max(r.from, r.to), a = r.along === 'a';
      if (!a && r.along !== 'b') throw new Error(`slant: a prism runs along 'a' or 'b', not '${r.along}'`);
      const ring = (/** @type {number} */ c) => Array.from(r.profile, (/** @type {any} */ p) => /** @type {P3} */ (a ? [c, p[0], p[1]] : [p[0], c, p[1]]));
      const s = Array.from(r.profile, (/** @type {any} */ p) => p[0]), s0 = Math.min(...s), s1 = Math.max(...s);
      return { faces: loft(ring(lo), ring(hi), String, `${r.along}-`, `${r.along}+`), area: a ? [[lo, s0], [hi, s0], [hi, s1], [lo, s1]] : [[s0, lo], [s1, lo], [s1, hi], [s0, hi]] };
    }
    need(r, 'plan', 'h');
    const [h0, h1] = span(r.h), top = r.top ?? r.plan;
    if (top.length !== r.plan.length) throw new Error(`slant: the \`top\` of a prism needs as many points as its \`plan\` (${top.length} against ${r.plan.length}); give a point twice where they meet`);
    return { faces: loft(lift(r.plan, h0), lift(top, h1), String, 'under', 'top'), area: h1 > h0 && r.top && area2(top) > area2(r.plan) ? top : r.plan };
  },
};
const area2 = (/** @type {any} */ p) => { let s = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; s += p[i][0] * q[1] - q[0] * p[i][1]; } return Math.abs(s); };
const KINDS = 'box, wall, lean, prism, post, bar, opening, patch';

/** both axes of the plan in picture px a unit @param {any} o @returns {[number[], number[]]} */
function axesOf(o) {
  if (o.a || o.b) {
    if (!o.a || !o.b) throw new Error('createSlantView: give both `a` and `b`, or `turn`');
    return [[+o.a[0], +o.a[1]], [+o.b[0], +o.b[1]]];
  }
  const s = o.slant ?? 0.5, t = (o.turn ?? 45) * D2R, c = Math.cos(t), q = Math.sin(t), k = 1 / Math.max(Math.abs(c), Math.abs(q)), scale = o.scale ?? 1;
  // whole steps: 1 : n, n : 1 or 3 : 2, and a flat axis in quarters of a px column
  const clean = (/** @type {number[]} */ v) => {
    const x = Math.abs(v[0]), y = Math.abs(v[1]), flat = x >= y, l = flat ? Math.max(0.25, Math.round(x * 4) / 4) : y, m = flat ? y / x : x / y;
    const r = l * (m < 0.04 ? 0 : m > 0.58 && m < 0.82 ? 2 / 3 : 1 / Math.round(1 / m));
    return [Math.sign(v[0]) * (flat ? l : r), Math.sign(v[1]) * (flat ? r : l)];
  };
  return /** @type {[number[], number[]]} */ ([[c * k, q * k * s], [-q * k, c * k * s]].map((v) => (o.snap === false ? v : clean(v)).map((n) => n * scale)));
}

const OPTIONS = takes('createSlantView', 'turn slant snap scale a b x y z');
const BUILD_OPTIONS = takes('slant.build', 'materials at h turn edge');

/**
 * The view of a floor plan at a slant, and what is built on it. Options, rows and what comes back: the head of this file.
 * @param {{ turn?: number, slant?: number, snap?: boolean, scale?: number, a?: ArrayLike<number>, b?: ArrayLike<number>, x?: number, y?: number, z?: number }} [o]
 */
export function createSlantView(o = {}) {
  OPTIONS(o);
  const slant = o.slant ?? 0.5;
  if (!(slant >= 0.1 && slant <= 1)) throw new Error(`createSlantView: slant is px down the picture per px of floor, 0.1 to 1 (got ${o.slant})`);
  const [A, B] = axesOf(o), ox = o.x ?? 0, oy = o.y ?? 0, z = o.z ?? Z.WALL, FLOOR = zToByte(z), LAST = Math.ceil(PLAY_Z_MIN * 255);
  const det = A[0] * B[1] - A[1] * B[0];
  if (Math.abs(det) < 1e-3) throw new Error('createSlantView: the two axes of the plan lie on one line');
  // floor px that look as long as 1 px of height (a camera's own law up to a steep view, 1 : 1 seen straight from above,
  // where uprights are drawn by custom); and the way toward the viewer: x right, y down the floor, up
  const tall = Math.min(1 / Math.sqrt(Math.max(1 - slant * slant, 1e-6)), 2 - slant), EYE = unit([0, 1, slant * tall]);
  /** a plan vector → the picture; → the floor as it lies, with the height @param {P3} v */
  const pic = (v) => [v[0] * A[0] + v[1] * B[0], v[0] * A[1] + v[1] * B[1] - v[2]];
  const real = (/** @type {P3} */ v) => /** @type {P3} */ ([v[0] * A[0] + v[1] * B[0], (v[0] * A[1] + v[1] * B[1]) / slant, v[2] * tall]);
  const pt = (/** @type {number} */ a, /** @type {number} */ b, h = 0) => /** @type {[number, number]} */ ([ox + a * A[0] + b * B[0], oy + a * A[1] + b * B[1] - h]);
  const row = (/** @type {number} */ a, /** @type {number} */ b) => oy + a * A[1] + b * B[1];
  const byte = (/** @type {number} */ h) => Math.max(LAST, FLOOR - Math.max(0, Math.floor(h + 1e-4)));

  /**
   * A flat face from its corners: its own axes u and up, the way it faces, and whether it is seen.
   * @param {string} id @param {P3[]} pts in the thing's own plan @param {P3 | null} out @param {any} T the thing's place
   */
  const faceOf = (id, pts, out, T) => {
    const N = normalOf(pts), flat = Math.hypot(N[0], N[1]), level = flat < 1e-4 * Math.abs(N[2]), upright = Math.abs(N[2]) < 1e-4 * flat;
    let eu = /** @type {P3} */ ([1, 0, 0]), ew = /** @type {P3} */ ([0, 1, 0]);
    if (!level) {
      const s = Math.abs(N[1]) > 1e-4 * flat ? -Math.sign(N[1]) : Math.sign(N[0]);           // u along +a, or along +b
      eu = [(-N[1] / flat) * s * (Math.abs(N[1]) > 1e-4 * flat ? 1 : 0), (N[0] / flat) * s, 0];
      const g = -flat / N[2];
      ew = upright ? [0, 0, 1] : [(N[0] / flat) * Math.sign(g), (N[1] / flat) * Math.sign(g), Math.abs(g)];
    }
    let u0 = Infinity, w0 = Infinity;
    const uw = pts.map((p) => [p[0] * eu[0] + p[1] * eu[1], upright ? p[2] : p[0] * ew[0] + p[1] * ew[1]]);
    for (const p of uw) { u0 = Math.min(u0, p[0]); w0 = Math.min(w0, p[1]); }
    // the point at u 0, up 0
    const p0 = uw[0], base = add(add(pts[0], eu, u0 - p0[0]), ew, w0 - p0[1]);
    const U = T.vec(eu), W0 = T.vec(ew), su = pic(U), sw = pic(W0), d = su[0] * sw[1] - su[1] * sw[0];
    // a leaning face counts up in whole px rows (columns, where its foot runs steeper than 1 : 1)
    const c = level || upright || Math.abs(d) < EPS ? 1 : Math.abs((Math.abs(su[0]) >= Math.abs(su[1]) ? su[0] : su[1]) / d);
    const W = /** @type {P3} */ ([W0[0] * c, W0[1] * c, W0[2] * c]);
    let n = unit(cross(real(U), real(W)));
    const facing = dot(n, EYE);
    if (out ? dot(n, real(T.vec(out))) < 0 : facing < 0) n = [-n[0], -n[1], -n[2]];
    return { id, pts: pts.map(T.pt), base: T.pt(base), U, W, level, upright, n, seen: Math.abs(d) > 1e-4 && dot(n, EYE) > 1e-4, poly: uw.map((p) => [p[0] - u0, (p[1] - w0) / c]), holes: /** @type {number[][][]} */ ([]),
      // what a mark on it is given in: u, and px of HEIGHT on every face that is not level, whatever the view; k: from there to poly
      own: { base, eu, ew: level || upright ? ew : /** @type {P3} */ ([ew[0] / ew[2], ew[1] / ew[2], 1]), k: level || upright ? 1 : 1 / (ew[2] * c) } };
  };
  /** @typedef {ReturnType<typeof faceOf>} Face */

  /** the surface of a face: mask, form, depth @param {Face} f @param {Material} M @param {any[]} rims @param {string} of */
  const surfaceOf = (f, M, rims, of) => {
    const [x0, y0] = pt(f.base[0], f.base[1], f.base[2]), su = pic(f.U), sw = pic(f.W), k = f.level ? 1 : -1, n = f.n;
    const flatN = Math.hypot(n[0], n[1]), nl = n[2] < 0 ? 1 / flatN : 1, plane = formPlane({ origin: [x0, y0], axes: [su[0], su[1], k * sw[0], k * sw[1]], normal: [n[0] * nl, n[1] * nl] });
    // where a tilt of the pattern turns the normal: along the face, and over its foot (a lip that looks up shortens it)
    const ru = real(f.U), lu = Math.hypot(ru[0], ru[1]) || 1, rw = real(f.W), lw = Math.hypot(rw[0], rw[1]) || 1, lean = Math.max(0.35, Math.abs(n[2]));
    const tu = [ru[0] / lu, ru[1] / lu], tv = f.level ? [rw[0] / lw, rw[1] / lw] : flatN > EPS ? [(n[0] / flatN) * lean, (n[1] / flatN) * lean] : [0, 0];
    const rim = { step: 0 }, h0 = f.base[2], hu = f.U[2], hw = k * f.W[2];
    /** @type {import('./form-frame.js').Form} */
    const form = {
      kind: 'plane', to: plane.to,
      at(x, y, F) { plane.at(x, y, F); F.ux = tu[0]; F.uy = tu[1]; F.vx = tv[0]; F.vy = tv[1]; rim.step = rims.length ? rimAt(rims, x + 0.5, y + 0.5) : 0; return true; },
    };
    return { shape: shapePoly(f.pts.map((p) => pt(p[0], p[1], p[2]))), form, material: dress(M, rim), z: (/** @type {any} */ F) => byte(h0 + F.u * hu + F.v * hw) / 255, of, face: f.id, high: planeHeight(x0, y0, h0, su, sw, f.U[2], f.W[2]) };
  };

  /** the px lines where the faces of one solid meet, on the face that looks up more @param {Face[]} faces @param {number[]} edge */
  const rimsOf = (faces, edge) => {
    const rims = faces.map(() => /** @type {any[]} */ ([]));
    if (!edge[0] && !edge[1]) return rims;
    const key = (/** @type {P3} */ p) => p.map((v) => Math.round(v * 256)).join(), at = /** @type {Map<string, Array<[number, P3, P3]>>} */ (new Map());
    faces.forEach((f, i) => { if (f.seen) f.pts.forEach((p, k) => { const q = f.pts[(k + 1) % f.pts.length], a = key(p), b = key(q), id = a < b ? `${a}/${b}` : `${b}/${a}`; at.set(id, [...(at.get(id) ?? []), [i, p, q]]); }); });
    for (const l of at.values()) {
      if (l.length !== 2) continue;
      const [[i, p, q], [j]] = l, f = faces[i], g = faces[j];
      if (dot(f.n, g.n) > SHARP) continue;
      const step = dot(f.n, real(sub(mid(g.pts), mid([p, q])))) < 0 ? edge[0] : edge[1], own = g.n[2] > f.n[2] + 1e-3 ? j : i;
      if (step) rims[own].push(rimLine(pt(p[0], p[1], p[2]), pt(q[0], q[1], q[2]), step));
    }
    return rims;
  };

  /** a round post: its shaft and its cap @param {any} r @param {any} T @param {(face: string, group?: string) => Material} mat @param {number[]} edge @param {string} of */
  const postOf = (r, T, mat, edge, of) => {
    need(r, 'at', 'h', 'w');
    const [h0, h1] = span(r.h).map((v) => v + T.h), [w0, w1] = pair(r.w).map((v) => Math.max(1, Math.round(v))), c = T.pt([r.at[0], r.at[1], 0]), p = pt(c[0], c[1]);
    const wm = Math.max(w0, w1), cx = Math.round(p[0] - wm / 2) + wm / 2, cy = p[1], len = Math.max(EPS, h1 - h0), reach = wm / 2, taper = ((w0 - w1) / 2 / len) / tall, up = 1 / Math.sqrt(1 + taper * taper);
    const rad = (/** @type {number} */ h) => (w0 + (w1 - w0) * Math.max(0, Math.min(1, (h - h0) / len))) / 2;
    /** height of the shaft at a px middle, or NaN */
    const high = (/** @type {number} */ x, /** @type {number} */ y) => {
      const dx = x - cx;
      let h = cy - y;
      for (let k = 0; k < 4; k++) { const q = rad(h) ** 2 - dx * dx; if (q <= 0) return NaN; h = cy - y + slant * Math.sqrt(q); }
      return h >= h0 - 1e-3 && h <= h1 ? h : NaN;
    };
    const bands = wm < 3 ? wm : wm < 6 ? 3 : wm < 14 ? 5 : 7, x0 = Math.floor(cx - reach), y1 = Math.ceil(cy - h0 + reach * slant), y0 = Math.floor(cy - h1 - reach * slant);
    const S = { step: 0 }, C = { step: 0 };
    const side = { of, face: 'side', high, material: dress(mat('side'), S), shape: shapeFn(x0, y0, wm + 1, y1 - y0 + 1, (x, y) => (high(x + 0.5, y + 0.5) >= h0 - 1 ? 1 : 0)),
      z: (/** @type {any} */ F) => byte(h0 - F.v) / 255,
      form: { kind: 'round', at(/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ F) {
        const h = high(x + 0.5, y + 0.5), q = rad(h), t = Math.max(-1, Math.min(1, (x + 0.5 - cx) / q)), ang = Math.asin(t);
        if (!(h >= 0 || h < 0)) return false;
        const b = (Math.min(bands - 1, Math.floor((ang / Math.PI + 0.5) * bands)) + 0.5) / bands - 0.5;
        F.u = (ang + Math.PI / 2) * q; F.v = h0 - h; F.du = Math.min(8, 1 / Math.max(0.12, Math.cos(ang))); F.dv = 1; F.k = 1; F.dz = 0;
        F.nx = Math.sin(b * Math.PI) * up; F.ny = Math.cos(b * Math.PI) * up; F.ux = Math.cos(b * Math.PI); F.uy = -Math.sin(b * Math.PI); F.vx = F.nx * 0.35; F.vy = F.ny * 0.35;
        return true;
      } } };
    const ry = (w1 / 2) * slant, cap = { of, face: 'top', high: () => h1, material: dress(mat('top'), C), shape: shapeEllipse(cx, cy - h1, w1 / 2, ry), z: () => byte(h1) / 255,
      form: { kind: 'flat', at(/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ F) {
        const dx = (x + 0.5 - cx) / (w1 / 2), dy = (y + 1.5 - (cy - h1)) / ry;
        C.step = dx * dx + dy * dy > 1 && dy > 0 ? edge[0] : 0;
        F.u = x + 0.5 - cx + w1 / 2; F.v = (y + 0.5 - (cy - h1)) / slant + w1 / 2; F.du = 1; F.dv = 1 / slant; F.k = 1; F.dz = 0; F.nx = 0; F.ny = 0; F.ux = 1; F.uy = 0; F.vx = 0; F.vy = 1;
        return true;
      } } };
    return { list: [side, cap], part: { lo: h0, hi: h1, disc: [cx, cy, w0 / 2], round: [c[0], c[1], w1 / 2], ups: [], downs: [] } };
  };

  /** a straight stick between two points @param {any} r @param {any} T @param {(face: string) => Material} mat @param {string} of */
  const barOf = (r, T, mat, of) => {
    need(r, 'from', 'to', 'w');
    const w = Math.max(1, Math.round(r.w)), p = T.pt([r.from[0], r.from[1], r.from[2]]), q = T.pt([r.to[0], r.to[1], r.to[2]]), a = pt(p[0], p[1], p[2]), b = pt(q[0], q[1], q[2]);
    const dx = b[0] - a[0], dy = b[1] - a[1], flat = Math.abs(dx) >= Math.abs(dy), l = flat ? dx : dy, len = Math.max(1, Math.hypot(dx, dy)), f0 = row(p[0], p[1]), f1 = row(q[0], q[1]);
    const n0 = Math.round(Math.min(flat ? a[0] : a[1], flat ? b[0] : b[1])), n1 = Math.max(n0 + 1, Math.round(Math.max(flat ? a[0] : a[1], flat ? b[0] : b[1])));
    const along = (/** @type {number} */ v) => (Math.abs(l) < EPS ? 0.5 : Math.max(0, Math.min(1, (v - (flat ? a[0] : a[1])) / l)));
    /** the first px across the stick, at t */
    const first = (/** @type {number} */ t) => Math.round((flat ? a[1] + dy * t : a[0] + dx * t) - w / 2);
    const rv = real(sub(q, p)), rl = Math.hypot(rv[0], rv[1]), look = rl < EPS ? [0, 1] : rv[0] >= 0 ? [-rv[1] / rl, rv[0] / rl] : [rv[1] / rl, -rv[0] / rl];
    const lo = first(0), hi = first(1), o0 = Math.min(lo, hi) - 1, o1 = Math.max(lo, hi) + w + 1;
    const inside = (/** @type {number} */ x, /** @type {number} */ y) => { const m = flat ? x : y, c = flat ? y : x; if (m < n0 || m >= n1) return 0; const s = first(along(m + 0.5)); return c >= s && c < s + w ? 1 : 0; };
    const high = (/** @type {number} */ x, /** @type {number} */ y) => { const t = along(flat ? x : y); return f0 + (f1 - f0) * t - y; }, S = { step: 0, h: 0 };
    return { list: [{ of, face: 'side', high, material: dress(mat('side'), S), shape: flat ? shapeFn(n0, o0, n1 - n0, o1 - o0, inside) : shapeFn(o0, n0, o1 - o0, n1 - n0, inside), z: () => byte(S.h) / 255,
      form: { kind: 'round', at(/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ F) {
        S.h = high(x + 0.5, y + 0.5);
        const t = along((flat ? x : y) + 0.5), c = ((flat ? y : x) - first(t) + 0.5) / w;
        F.u = t * len; F.v = c * w; F.du = 1; F.dv = 1; F.k = 1; F.dz = 0;
        // a lying stick looks up along its top and toward the viewer below; a standing one from side to side
        if (flat) { const s = Math.sin(c * Math.PI / 2); F.nx = look[0] * s; F.ny = look[1] * s; } else { F.nx = 0.95 * Math.sin((c - 0.5) * Math.PI); F.ny = 0.95 * Math.cos((c - 0.5) * Math.PI); }
        F.ux = 1; F.uy = 0; F.vx = 0; F.vy = 1;
        return true;
      } } }], part: { lo: Math.min(p[2], q[2]) - w / 2, hi: Math.max(p[2], q[2]) + w / 2, stick: [p, q], w, ups: [], downs: [] } };
  };

  /** what a row stands on, as floor px, between two heights @param {any} m @param {number} from @param {number} to @returns {Shape | null} */
  const areaShape = (m, from, to) => {
    if (m.lo > to || m.hi < from) return null;
    if (m.disc) return shapeEllipse(m.disc[0], m.disc[1], Math.max(1, m.disc[2]), Math.max(1, m.disc[2] * slant));
    /** @type {Shape} */ let s;
    if (m.poly) s = shapePoly(m.poly.map((/** @type {P3} */ p) => pt(p[0], p[1])));
    else {
      // a sheet or a stick: the part of it between the two heights (of a stick that only its thickness brings there, the nearest)
      const at = (m.sheet ?? m.stick).map((/** @type {P3} */ p) => p[2]), pts = cutHeights(m.sheet ?? m.stick, m.sheet ? from : Math.min(from, Math.max(...at)), m.sheet ? to : Math.max(to, Math.min(...at)), !!m.sheet);
      if (!pts.length) return null;
      const px = pts.map((p) => pt(p[0], p[1]));
      if (px.length === 1) px.push(px[0]);
      s = shapeCurve([...px, ...(m.sheet ? [px[0]] : [])], { width: Math.max(3, m.w ?? 0), tension: 0 });
      if (m.sheet) s = shapeOp(shapePoly(px), s, 'or');
    }
    // the ways through it that are open all the way from `from` to `to`
    for (const g of m.gaps ?? []) {
      const a = chord(g.uv, from - g.base[2] + 0.01), b = chord(g.uv, to - g.base[2] - 0.01), u0 = Math.max(a[0], b[0]), u1 = Math.min(a[1], b[1]);
      if (u1 - u0 < 1) continue;
      const at = (/** @type {number} */ u, /** @type {number} */ k) => pt(g.base[0] + g.U[0] * u + g.dir[0] * k, g.base[1] + g.U[1] * u + g.dir[1] * k);
      s = shapeOp(s, shapePoly([at(u0, -3), at(u1, -3), at(u1, g.thick + 3), at(u0, g.thick + 3)]), 'sub');
    }
    return s;
  };

  const V = {
    /** picture px one unit of each plan axis covers */ a: A, b: B,
    slant, x: ox, y: oy,
    /** for env.lights.floor: { z, slant } */ floor: { z, slant },
    /** plan units that look as long as 1 px of height */ unit: tall / Math.sqrt(Math.hypot(A[0], A[1] / slant) * Math.hypot(B[0], B[1] / slant)),
    /** plan point, h px up → picture px [x, y] */ pt,
    /** picture px of something h px up → plan [a, b] @param {number} x @param {number} y @returns {[number, number]} */
    plan(x, y, h = 0) { const X = x - ox, Y = y + h - oy; return [(X * B[1] - Y * B[0]) / det, (Y * A[0] - X * A[1]) / det]; },
    /** the floor row of a plan point: what an actor standing there is pinned to and sorted by */ row,
    /** which way something moving by (da, db) on the plan looks: radians, 0 right, PI / 2 toward the viewer */
    yaw(/** @type {number} */ da, /** @type {number} */ db) { const v = real([da, db, 0]); return Math.atan2(v[1], v[0]); },
    /** the depth byte of a px h px over the floor */ byte,

    /**
     * A thing from its rows. See the head of this file.
     * @param {ReadonlyArray<SlantRow>} rows
     * @param {{ materials?: Record<string, Material>, at?: ArrayLike<number>, h?: number, turn?: number, edge?: number | ArrayLike<number> }} [o]
     */
    build(rows, o = {}) {
      BUILD_OPTIONS(o);
      const turn = (o.turn ?? 0) * D2R, right = Math.round((o.turn ?? 0) / 90) * 90 === (o.turn ?? 0), ct = right ? Math.round(Math.cos(turn)) : Math.cos(turn), st = right ? Math.round(Math.sin(turn)) : Math.sin(turn);
      const ta = o.at ? +o.at[0] : 0, tb = o.at ? +o.at[1] : 0, th = o.h ?? 0;
      const T = { h: th, vec: (/** @type {P3} */ v) => /** @type {P3} */ ([v[0] * ct - v[1] * st, v[0] * st + v[1] * ct, v[2]]), pt: (/** @type {P3} */ p) => /** @type {P3} */ ([ta + p[0] * ct - p[1] * st, tb + p[0] * st + p[1] * ct, th + p[2]]) };
      /** @param {any} m @param {SlantRow} r @returns {Material} */
      const matOf = (m, r) => {
        const M = typeof m === 'string' ? o.materials?.[m] : m;
        if (!M || !M.ramp) throw new Error(typeof m === 'string' ? `slant: no material '${m}' (have: ${Object.keys(o.materials ?? {}).join(', ') || 'none'})` : `slant: a '${r.kind}' row needs a \`material\`${r.name ? ` ('${r.name}')` : ''}`);
        return M;
      };
      const faceMat = (/** @type {SlantRow} */ r) => (/** @type {string} */ id, group = id) => matOf(r.faces?.[id] ?? r.faces?.[group] ?? r.material, r);

      /** @type {any[]} */ const list = [], named = new Map();
      /** every solid: from where to where it reaches, what it stands on, its upper and under sides */ const parts = /** @type {any[]} */ ([]);
      /** @type {any} */ let last = null;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i], of = r.name ?? String(i);
        if (r.kind === 'opening' || r.kind === 'patch') {
          const host = r.on === undefined ? last : named.get(r.on);
          if (!host) throw new Error(r.on === undefined ? `slant: row ${i}, '${r.kind}', has no flat solid above it` : `slant: '${r.kind}' on '${r.on}': no box, wall, lean or prism of that name above it`);
          mark(host, r, of);
          continue;
        }
        const edge = pair(r.edge ?? o.edge ?? 1, -1);
        if (r.kind === 'post' || r.kind === 'bar') {
          const mat = (/** @type {string} */ id) => faceMat(r)(id), s = r.kind === 'post' ? postOf(r, T, mat, edge, of) : barOf(r, T, /** @type {any} */ (mat), of);
          list.push(...s.list); parts.push(s.part);
          continue;
        }
        const make = FLAT[r.kind];
        if (!make) throw new Error(`slant: unknown kind '${r.kind}' (${KINDS})`);
        const s = make(r);
        if (!s.faces.every((f) => f.pts.every((p) => p.every(Number.isFinite)))) throw new Error(`slant: row ${i}, '${r.kind}'${r.name ? ` ('${r.name}')` : ''}: a number is missing or is none`);
        const faces = s.faces.map((f) => faceOf(f.id, f.pts, f.out, T)), rims = rimsOf(faces, edge), hs = faces.flatMap((f) => f.pts.map((p) => p[2]));
        const part = { lo: Math.min(...hs), hi: Math.max(...hs), poly: s.area?.map((p) => T.pt([p[0], p[1], 0])), sheet: s.sheet?.map(T.pt), gaps: [],
          ups: faces.filter((f) => f.n[2] > 0.05 || (s.sheet && f.n[2] < -0.05)), downs: s.sheet ? [] : faces.filter((f) => f.n[2] < -0.05) };
        parts.push(part);
        last = { row: r, faces, part, on: /** @type {Map<any, any[]>} */ (new Map()) };
        if (r.name) named.set(r.name, last);
        faces.forEach((f, k) => {
          if (!f.seen) return;
          const cap = f.id === 'a-' || f.id === 'a+' || f.id === 'b-' || f.id === 'b+', group = f.id === 'face' || f.id === 'rim' ? f.id : r.kind === 'prism' && cap ? 'end' : f.n[2] > 0.5 ? 'top' : 'side';
          const g = surfaceOf(f, faceMat(r)(f.id, group), rims[k], of);
          list.push(g); last.on.set(f, [g]);
        });
      }

      /** an opening or a patch on the faces of that name @param {any} host @param {any} r @param {string} of */
      function mark(host, r, of) {
        const ids = Array.isArray(r.face) ? r.face : [r.face ?? 'face'], on = host.faces.filter((/** @type {Face} */ f) => ids.includes(f.id));
        for (const id of ids) if (!on.some((/** @type {Face} */ f) => f.id === id)) throw new Error(`slant: '${r.kind}': the ${host.row.kind} has no face '${id}' (${[...new Set(host.faces.map((/** @type {Face} */ f) => f.id))].join(', ')})`);
        if (!r.outline) need(r, 'at');
        const uv = r.outline ? Array.from(r.outline) : [[r.at[0], r.at[1]], [r.at[2], r.at[1]], [r.at[2], r.at[3]], [r.at[0], r.at[3]]];
        for (const f of on) {
          const { base, eu, ew } = f.own, ring = uv.map((/** @type {any} */ p) => add(add(base, eu, p[0]), ew, p[1])), layers = host.on.get(f);
          if (r.kind === 'opening') f.holes.push(uv.map((/** @type {any} */ p) => [p[0], p[1] * f.own.k]));
          if (r.kind === 'patch') {
            if (!layers) continue;
            const p = faceOf(f.id, ring, null, T), g = surfaceOf(p, matOf(r.material, r), [], of);
            p.n = f.n; layers.push(g); list.push(g);
            continue;
          }
          const deep = r.deep ?? 0, hole = shapePoly(ring.map(T.pt).map((p) => pt(p[0], p[1], p[2])));
          if (layers) for (const g of layers) g.shape = shapeOp(g.shape, hole, 'sub');
          // into the solid: across an upright face, straight down through any other
          let inward = /** @type {P3} */ ([0, 0, -deep]);
          if (f.upright) { inward = [-eu[1] * deep, eu[0] * deep, 0]; if (dot(real(T.vec(inward)), f.n) > 0) inward = [eu[1] * deep, -eu[0] * deep, 0]; }
          const far = ring.map((p) => add(p, inward)), inner = [];
          // with nothing behind it and no more of the solid, it is a way through: for walkers, and for light
          if (!r.back && f.upright) {
            const d = unit(T.vec([-eu[1], eu[0], 0])), along = host.faces.flatMap((/** @type {Face} */ q) => q.pts.map((p) => dot(p, d))), thick = Math.max(...along) - Math.min(...along);
            const b = T.pt(base), s = Math.abs(dot(b, d) - Math.max(...along)) < 0.01 ? -1 : 1;
            if (thick <= deep + 0.01) host.part.gaps.push({ uv, base: b, U: f.U, dir: [d[0] * s, d[1] * s], thick });
          }
          if (deep > 0) for (const q of loft(ring, far, () => 'side', '', '')) if (q.id === 'side') inner.push(faceOf('side', q.pts, /** @type {P3} */ (q.out.map((v) => -v)), T));
          if (r.back) { const q = faceOf('back', far, /** @type {P3} */ ([-inward[0], -inward[1], -inward[2]]), T); if (!deep) q.n = f.n; inner.push(q); if (q.n[2] > 0.05) host.part.ups.push(q); }
          if (layers) for (const q of inner) if (q.seen) { const g = /** @type {any} */ (surfaceOf(q, matOf(q.id === 'back' ? r.back : r.material ?? r.back, r), [], of)); g.clip = hole; list.push(g); }
        }
      }

      /**
       * [underside, upper side] of a bar over a plan point, null beside it; with `near`: over the point of it that is nearest.
       * @param {any} m @param {number} a @param {number} b @param {boolean} [near] @returns {[number, number] | null}
       */
      const barAt = (m, a, b, near = false) => {
        const [p, q] = m.stick, d = real([q[0] - p[0], q[1] - p[1], 0]), v = real([a - p[0], b - p[1], 0]), long = Math.hypot(d[0], d[1]), stands = long < EPS, up = stands ? 0 : (q[2] - p[2]) / long;
        let at = stands ? 0 : (v[0] * d[0] + v[1] * d[1]) / long, off = v[0] * v[0] + v[1] * v[1] - at * at;
        if (near) { at = Math.max(0, Math.min(long, at)); off = 0; }
        const half = Math.sqrt((m.w * m.w) / 4 - off);              // (a round stick: how far it reaches there)
        if (!(at >= -half && at <= long + half)) return null;
        const side = (/** @type {1 | -1} */ k) => {
          const c = Math.max(0, Math.min(long, at + (k * half * up) / Math.sqrt(1 + up * up)));
          return (stands ? k * Math.max(k * p[2], k * q[2]) : p[2] + up * c) + k * Math.sqrt(Math.max(0, half * half - (c - at) * (c - at)));
        };
        return [side(-1), side(1)];
      };
      /** [underside, upper side] of a solid over a plan point, or null @param {any} m @param {number} a @param {number} b @returns {[number, number] | null} */
      const reach = (m, a, b) => {
        if (m.stick) return barAt(m, a, b);
        if (m.round) { const v = real([a - m.round[0], b - m.round[1], 0]); return Math.hypot(v[0], v[1]) <= m.round[2] ? [m.lo, m.hi] : null; }
        let top = -1, low = m.lo;
        for (const f of m.ups) { const h = over(f, a, b); if (h > top) top = h; }
        if (top < 0) return null;
        for (const f of m.downs) { const h = over(f, a, b); if (h > low && h < top - 0.01) low = h; }
        return [m.sheet ? top : low, top];
      };

      const surfaces = settle(list);
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const s of surfaces) { bx0 = Math.min(bx0, s.shape.x); by0 = Math.min(by0, s.shape.y); bx1 = Math.max(bx1, s.shape.x + s.shape.w); by1 = Math.max(by1, s.shape.y + s.shape.h); }
      const thing = {
        /** for paintSurfaces: only the px that are seen, each with the row (`of`) and the face it belongs to @type {SlantSurface[]} */ surfaces,
        /** the picture px it covers: [x, y, w, h] */ box: surfaces.length ? [bx0, by0, bx1 - bx0, by1 - by0] : [0, 0, 0, 0],
        /**
         * The floor px under every part that is solid somewhere from `from` to `to` px over the floor: 2 = what stands on it.
         * A doorway (an opening through a wall, with no back) is left free where it is open over all of that.
         * @param {number} [from] (2) @param {number} [to] (from) @returns {Shape}
         */
        footprint(from = 2, to = from) {
          /** @type {Shape} */ let s = shapeMask(new Uint8Array(0), 0, 0);
          for (const m of parts) { const q = areaShape(m, from, to); if (q) s = s.w ? shapeOp(s, q, 'or') : q; }
          return s;
        },
        /**
         * Mark its footprint in the play layer, each px with how high the thing is there (the occ byte of
         * env.lights.floor): what stops a lamp, and for how far. After ALL painting: a surface painted later wipes it.
         * @param {import('../gfx/pixelbuf.js').PixelBuf} pb @param {number} [from] (2) @param {number} [to] (from), as footprint()
         */
        block(pb, from = 2, to = from) {
          for (const m of parts) {
            const s = areaShape(m, from, to);
            if (s) for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
              const x = s.x + i, y = s.y + j, o = (y * pb.w + x) * 4 + 3;
              if (!s.m[j * s.w + i] || x < 0 || y < 0 || x >= pb.w || y >= pb.h) continue;
              const [a, b] = V.plan(x + 0.5, y + 0.5);
              // and what rests on it: a top on its legs, a roof on its walls, not the roof far over a step
              let h = (m.stick ? barAt(m, a, b, true) : reach(m, a, b))?.[1] ?? m.hi, more = true;
              while (more) { more = false; for (const q of parts) { const r = reach(q, a, b); if (r && r[1] > h + 0.01 && r[0] <= h + 3) { h = r[1]; more = true; } } }
              pb.albedo[o] = Math.max(pb.albedo[o], h >= 127 ? 255 : 128 + Math.floor(h + 1e-4));
            }
          }
        },
        /** Does a rect of floor px meet it? For createTilemap({ solid }). @param {number} [from] (1) @param {number} [to] the walker's height, px (24) */
        blocker(from = 1, to = 24) {
          const s = thing.footprint(from, to);
          return (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => {
            for (let j = Math.max(y, s.y); j < Math.min(y + h, s.y + s.h); j++) for (let i = Math.max(x, s.x); i < Math.min(x + w, s.x + s.w); i++) if (s.m[(j - s.y) * s.w + i - s.x]) return true;
            return false;
          };
        },
        /** How high its topmost upper side lies over a plan point, px (0: none): what stands there. @param {number} a @param {number} b @param {number} [max] ignore what lies higher */
        heightAt(a, b, max = Infinity) {
          let best = 0;
          for (const m of parts) {
            if (m.round || m.stick) { const r = reach(m, a, b); if (r && r[1] > best && r[1] <= max) best = r[1]; } else for (const f of m.ups) { const h = over(f, a, b); if (h > best && h <= max) best = h; }
          }
          return best;
        },
      };
      return thing;
    },
  };
  return V;
}

/** height of a face over a plan point, NaN beside it @param {any} f @param {number} a @param {number} b */
function over(f, a, b) {
  const da = a - f.base[0], db = b - f.base[1], d = f.U[0] * f.W[1] - f.U[1] * f.W[0], u = (da * f.W[1] - db * f.W[0]) / d, w = (f.U[0] * db - f.U[1] * da) / d;
  return inPoly(f.poly, u, w) && !f.holes.some((/** @type {any} */ q) => inPoly(q, u, w)) ? f.base[2] + u * f.U[2] + w * f.W[2] : NaN;
}

/** height over the floor of the px of a plane, by its middle @param {number} x0 @param {number} y0 @param {number} h0 @param {number[]} su @param {number[]} sw @param {number} hu @param {number} hw */
function planeHeight(x0, y0, h0, su, sw, hu, hw) {
  const d = su[0] * sw[1] - su[1] * sw[0], gx = (hu * sw[1] - hw * su[1]) / d, gy = (hw * su[0] - hu * sw[0]) / d;
  return (/** @type {number} */ x, /** @type {number} */ y) => h0 + gx * (x - x0) + gy * (y - y0);
}

/** a material on a slanted floor: depth is height there, so a pattern may tilt a px but not move it; edges are clean lines @param {Material} M @param {{ step: number }} rim @returns {Material} */
function dress(M, rim) {
  const pat = M.pattern ?? null;
  return { ...M, occ: 0, pattern(F, m) {
    let s = pat ? pat(F, m) : 0;
    PAT.dz = 0;
    if (rim.step) { s = rim.step; PAT.nx = 0; PAT.ny = 0; }
    return s;
  } };
}

/** one px line along a picture line: a px a column where it is flat, a px a row where it is steep @param {number[]} p @param {number[]} q @param {number} step */
function rimLine(p, q, step) {
  const flat = Math.abs(q[0] - p[0]) >= Math.abs(q[1] - p[1]), i = flat ? 0 : 1, j = 1 - i, d = q[i] - p[i];
  return { flat, step, m: d ? (q[j] - p[j]) / d : 0, at: p[i], to: p[j], lo: Math.min(p[i], q[i]) - 0.5, hi: Math.max(p[i], q[i]) + 0.5 };
}
/** @param {any[]} rims @param {number} x @param {number} y px middle */
function rimAt(rims, x, y) {
  let s = 0;
  for (const r of rims) {
    const c = r.flat ? x : y, e = r.to + r.m * (c - r.at) - (r.flat ? y : x);
    if (e <= 1 && e >= -1 && c >= r.lo && c <= r.hi && (s === 0 || r.step > s)) s = r.step;
  }
  return s;
}

/** Give every px to the surface that is nearest there (the later one where they touch) and keep only what is seen. @param {any[]} list @returns {any[]} */
function settle(list) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { shape: s } of list) if (s.w && s.h) { x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y); x1 = Math.max(x1, s.x + s.w); y1 = Math.max(y1, s.y + s.h); }
  if (!(x1 > x0)) return [];
  const W = x1 - x0, near = new Float32Array(W * (y1 - y0)).fill(-1e9), owner = new Int32Array(near.length).fill(-1);
  list.forEach((g, k) => {
    const s = g.shape;
    for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
      if (!s.m[j * s.w + i] || (g.clip && !shapeHas(g.clip, s.x + i, s.y + j))) continue;
      const at = (s.y + j - y0) * W + s.x + i - x0, h = g.high(s.x + i + 0.5, s.y + j + 0.5);
      if (h >= near[at] - 0.01) { near[at] = h; owner[at] = k; }
    }
  });
  const out = [];
  for (let k = 0; k < list.length; k++) {
    const g = list[k], s = g.shape;
    let n = 0;
    const m = new Uint8Array(s.w * s.h);
    for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) if (s.m[j * s.w + i] && owner[(s.y + j - y0) * W + s.x + i - x0] === k) { m[j * s.w + i] = 1; n++; }
    if (n) out.push({ shape: shapeMask(m, s.w, s.h, s.x, s.y), form: g.form, material: g.material, z: g.z, of: g.of, face: g.face });
  }
  return out;
}

/** the part of a polygon (or of a line) between two heights @param {P3[]} pts @param {number} from @param {number} to @param {boolean} closed @returns {P3[]} */
function cutHeights(pts, from, to, closed) {
  let p = pts;
  for (const [s, lim] of [[1, from], [-1, to]]) {
    /** @type {P3[]} */ const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], da = (a[2] - lim) * s, db = (b[2] - lim) * s;
      if (da >= 0) out.push(a);
      if ((closed || i + 1 < p.length) && ((da > 0 && db < 0) || (da < 0 && db > 0))) out.push(add(a, sub(b, a), da / (da - db)));
    }
    p = out;
  }
  return p;
}

/** from where to where a polygon is open at a height (nothing: an empty range) @param {ArrayLike<ArrayLike<number>>} p @param {number} y @returns {[number, number]} */
function chord(p, y) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > y !== p[j][1] > y) { const x = p[i][0] + ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]); lo = Math.min(lo, x); hi = Math.max(hi, x); }
  return [lo, hi];
}

/** even-odd @param {ArrayLike<ArrayLike<number>>} p @param {number} x @param {number} y */
function inPoly(p, x, y) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
}
