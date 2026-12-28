// @ts-check
// lobes — A SOFT MASS OF ROUND LUMPS, ONE SHAPE. Smoke, steam, cloud, dust, spray, fire, foam, mist: what is built of lobes that melt into one another. Which of them
// it is, three traits and a few numbers say. createLobes: one that moves. paintLobes: one that stands, painted into a layer or a plate.
// The look is yours: colours, traits, a look of lobes/, or `look: (b, m) => …`, which draws every patch of tone as you like (hatched, dotted, cut from paper).
//
//   import { createLobes, paintLobes, lobeTones } from './engine/lobes.js';
//   import { rise } from './engine/lobes/rise.js';                        // one file a way: a page loads the ones it names
//   import { heaped } from './engine/lobes/heaped.js';
//   import { WOODSMOKE } from './rows/lobes.js';                          // ready numbers, if you want some
//   const s = life.add(createLobes({ moves: rise({ from: [420, 130], len: 70 }), row: WOODSMOKE, colors: [LIT, BODY, SHADE] }));
//   s.level = 0;                                                          // nothing new comes; what is in the air goes on and is gone
//   paintLobes(pb, { laid: heaped({ cover: 0.6 }), box: [0, 10, 640, 100], colors: [LIT, SHADE], sun: env.sun });
//
// MOVES: how. Each way is a file with options of its own (ref.mjs api lobes/<way>)
//   rise({ from, len | to, w })    it leaves a place, goes one way, widens, thins out and is gone; from a point or a wide source; whole, or in beats
//   lie({ ground } | { box })      it fills the hollows of a line, covers all of the ground or drifts in a band, and travels with the wind
//   roll({ layer, strings })       it turns over and over, as large as a house: it comes on, passes, or stands on its fire
//   air({ box, solids })           it is carried by air that is simulated: it goes round walls, is dragged along, blown apart, lit by its own heat
// LAID: how it stands, painted once: heaped (a mass on a level base), sheeted (torn layers one over the other), mottled (a field of small patches)
//
// WHAT TELLS ONE FROM ANOTHER, also without colour: three rows of paint/soft-traits.js, by name or in numbers of your own ({ ...SOFT_EDGES.torn, tear: 7 })
//   edge     how it ends against the air: round (closed bulges) · torn (tongues, down the wind) · frayed (it comes apart all round) · opens (where it is
//            thin the air shows through it) · strands (it thins into threads)
//   inside   how much of it is drawn: whole (every lobe) · third (the lit third; the rest sinks into two tones) · rims (only the rims take light) ·
//            pale (nearly all is light) · calm (a lit side and a shaded one) · flat (no light on it, only how thick it is)
//   foot     how it stands: none · skirt (it runs along the ground ahead of it) · spray (lumps thrown up) · free (it comes to be out of single clots)
//   What is hot and wet opens and is calm; what is dry and heavy is torn, stands on a skirt and shows its lit third; what is oily shows its rims.
//
// FOR EVERY WAY
//   row      numbers for this mechanism, yours or one of rows/lobes.js: { edge, inside, foot, wind, moves: {...}, look: {...} }. Its lengths are px of a
//            360 px side and follow the frame; what you give beside it wins, and is px of YOUR frame
//   look     how the px are laid: solid() opaque flat tones, lit by the scene (when none is named) · veil() seen through, in flat steps · tongues() it burns ·
//            points() a stream of soft points; lobes/<look>.js · or a drawing of yours, for what rise() and lie({ box }) move: (b, m) => …, called for every
//            patch of px of one tone: m.x, m.y, m.w, m.h, m.tone (0 shade, 1 the rest, 2 … lit), m.color, m.lump and its middle m.cx, m.cy (b.rectAt(m.x, m.y,
//            m.w, m.h, m.color, m.cx, m.cy) stands round in the light)
//   colors   THIN → DENSE, always: what is near the light or nearly gone first, the shade, the heart or the hottest last. Required
//   sun      env.sun, or [x, y] the way the light travels: which side of it is lit
//   wind     share of the scene's wind it takes (each way its own) · push   another wind: [px/s, px/s], (x, y, out), a wind, a body of water
//   z, front (.5 and more: before the actors; a veil has z alone), plane (its own, live/core.js), seed, unit
//   A way refuses what it has no use for.
//
// WHAT IT HANDS OUT, beside a LiveKit: level how much comes, which you may write · now the same after its clock · covers(x, y) 0 clear … 1 dense at a px ·
// at(u, out) its middle at share u of its way · vel(x, y, out) px/s it blows with · moveTo(x, y); each way says which. A lamp or a sound rides on `now`.
//
// THE PAINTER. paintLobes(target, { laid, row, box: [x, y, w, h], colors, sun, edge, inside, foot, seed, unit, depth }). target: a PixelBuf (layer or terrain; lit, with
// normals) or a Plate (colors are then its tone indices). A box of w 0 goes to the target's end. lobeTones(the same options, lightModel(env, { layers }), { layer }) → what it shows, for the palette;
// of a mass that rolls too.
//
// LOOPS. With createLife({ loop }) all of it is a function of time and closes (air: core/stitch.js); a jump to t shows what playing there does.
// WRITE A WAY: export const mine = (o) => ({ ...o, make(o, q) { … return a LiveKit } }), q = the common options with the row under them and S the scale of the frame;
// make.lengths: its px in a row, ['len', …]. What a mass of balls needs is createSoftLobes (paint/soft-traits.js), what the ways share lobes/shared.js.

import { takes } from './core/options.js';
import { scaleOf, scaleTable } from './core/scale.js';
import { hexToOklab, oklabToHex } from './gfx/palette.js';
import { shownHex } from './gfx/shade.js';
import { drawnBy, tonesOf, toward, traitsOf } from './lobes/shared.js';
import { bandTilt } from './paint/surface.js';

/** @typedef {import('./live/core.js').LiveKit} LiveKit
 * @typedef {{ make: (h: any, q: import('./lobes/shared.js').Common) => any }} Moves   what rise(), lie(), roll(), air() return
 * @typedef {{ paint: (target: any, h: any, q: import('./lobes/shared.js').Painted) => any }} Laid   what heaped(), sheeted(), mottled() return */

const OPTIONS = takes('createLobes', 'moves row look colors edge inside foot sun wind push z front plane seed unit');
const PAINTS = takes('paintLobes', 'laid row box colors sun edge inside foot seed unit depth');
/** the lengths of a row and of its `look`, which follow the frame (each way and each form has those of its own: `lengths`, and `whole`, which stay whole px) */
const LENGTHS = ['push.0', 'push.1'], LOOK = ['blow.0', 'bed', 'light.radius', 'light.y'];

/** the options that are given: one that is undefined leaves the row's alone @param {any} o @returns {Record<string, any>} */
const given = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined));

/**
 * A soft mass that moves (the header).
 * @param {{ moves: Moves, row?: Record<string, any>, look?: any, colors: ArrayLike<number>, edge?: any, inside?: any, foot?: any, sun?: any, wind?: number, push?: any,
 *   z?: number, front?: number, plane?: import('./live/core.js').PlaneOpts | import('./live/core.js').Plane | null, seed?: number, unit?: any }} o
 * @returns {LiveKit & Record<string, any>}
 */
export function createLobes(o) {
  const { make, ...own } = given(o.moves);
  if (!make) throw new Error('createLobes: how does it move? moves: rise({ from }), lie({ ground }), roll({ strings }) or air({ box }), each from its own file in lobes/');
  const S = scaleOf(o.unit), row = scaleTable(o.row ?? {}, LENGTHS, S), q = /** @type {any} */ ({ ...row, ...given(o) });
  OPTIONS(q);
  if (!q.colors || !q.colors.length) throw new Error('createLobes: needs `colors`, thin → dense');
  // (numbers a row has for a look are for that look: another one of the caller's leaves them)
  const of = row.look, look = typeof o.look === 'function' ? drawnBy(o.look) : o.look, fits = of && (!of.name || of.name === (look?.name ?? 'solid'));
  if (of?.name && !look && of.name !== 'solid') throw new Error(`createLobes: this row is drawn by ${of.name}(): look: ${of.name}(), from lobes/${of.name}.js`);
  const moves = row.moves ?? {}, lengths = typeof make.lengths === 'function' ? make.lengths(moves) : make.lengths ?? [];
  return make({ ...scaleTable(moves, lengths, S), ...own }, { ...q, look: fits ? { ...scaleTable(of, LOOK, S), ...given(look) } : look, S });
}

/**
 * A soft mass that stands (the header). target: a PixelBuf, or a Plate.
 * @param {any} target @param {{ laid: Laid, row?: Record<string, any>, box?: ArrayLike<number>, colors: ArrayLike<number>, sun?: any, edge?: any, inside?: any, foot?: any, seed?: number, unit?: any,
 *   depth?: import('./gfx/depth.js').DepthModel }} o
 * @returns {any} what the form says of what it painted
 */
export function paintLobes(target, o) {
  const { paint, ...own } = given(o.laid);
  if (!paint) throw new Error('paintLobes: how is it laid? laid: heaped({ cover }), sheeted({ from }) or mottled({ cell }), each from its own file in lobes/');
  const row = o.row ?? {}, q = /** @type {any} */ ({ ...row, ...given(o) });
  PAINTS(q);
  if (!q.colors || !q.colors.length) throw new Error('paintLobes: needs `colors`, thin → dense');
  const S = scaleOf(o.unit ?? target), b = q.box;
  if (b && !(b[2] > 0)) q.box = [b[0], b[1], target.w - Math.max(0, b[0]), b[3]];
  return paint(target, { ...scaleTable(row.laid ?? {}, paint.lengths ?? [], S, paint.whole), ...own }, { ...q, S });
}

/**
 * The colours a mass shows in one light, dark → light, haze included: every band of its lit, half shaded and shaded px. Put them in the palette and the snap keeps
 * its form. Close ones merge until `most` are left.
 * @param {{ colors: ArrayLike<number>, sun?: any, row?: Record<string, any>, inside?: any, z?: number, laid?: any, moves?: any } & Record<string, any>} o what it is made or painted with
 * @param {import('./gfx/shade.js').LightModel} m lightModel(env, { layers }) @param {import('./gfx/shade.js').Where} where { layer } or { z } @param {number} [most] colours (12) @returns {number[]} 0xRRGGBB
 */
export function lobeTones(o, m, where, most = 12) {
  const q = /** @type {any} */ ({ ...o.row, ...given(o) }), [x, y] = toward(q.sun, [-0.6, -0.8]), seen = new Set();
  if (o.moves) for (const t of o.moves.strings ? tonesOf({ colors: q.colors, inside: traitsOf(q).inside, z: q.z }) : Array.from(q.colors, (hex) => ({ hex, occ: 0, along: 0, up: 0 }))) seen.add(shownHex(t.hex, m, { ...where, facing: [x * t.along, y * t.along - t.up], shade: t.occ / 255 }));
  else {
    const silver = o.laid?.silver ?? q.row?.laid?.silver ?? 0.75;
    for (const c of Array.from(q.colors)) for (let lv = 0; lv < 3; lv++) for (const t of bandTilt(5)) for (const transl of lv < 2 && silver > 0 ? [0, silver] : [0]) seen.add(shownHex(c, m, { ...where, facing: lv === 2 ? [0, -t] : [x * t, y * t], shade: lv / 2, transl }));
  }
  const list = [...seen].map((hex) => ({ lab: Array.from(hexToOklab(hex)), n: 1 })).sort((a, b) => a.lab[0] - b.lab[0]);
  while (list.length > Math.max(1, most)) {
    let k = 1, least = Infinity;
    for (let i = 1; i < list.length; i++) { const p = list[i - 1].lab, r = list[i].lab, d = Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]); if (d < least) { least = d; k = i; } }
    const [p, r] = list.splice(k - 1, 2), n = p.n + r.n;
    list.splice(k - 1, 0, { lab: p.lab.map((v, i) => (v * p.n + r.lab[i] * r.n) / n), n });
  }
  return list.map(({ lab }) => oklabToHex(lab[0], lab[1], lab[2]));
}
