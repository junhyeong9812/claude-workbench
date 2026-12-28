// @ts-check
// core/style — WHAT ONE WORK KEEPS THE SAME ALL OVER, said once, beside setFrame:
//
//   setFrame(640, 360);
//   setStyle({ seed: 4711, outline: 'ink', ink: 0x1a1420 });        // before anything is built; createApp({ style }) says it too
//
//   seed      the work's own number. Every painter and kit that is not given a `seed` takes one from it, so that two works that ask for
//             "a moon", "a wall", "a hill" get two different ones, and the same work always the same. 0 (nobody said anything): the
//             painters' old fixed numbers. new-project.mjs writes one into every page
//   outline   ONE RULE FOR THE LINE ROUND THINGS, for people, animals, props and letters alike, so that nothing looks stuck on:
//               'none'  light and shade end every form: no line anywhere                                    (what the solid bodies do)
//               'ink'   one colour, `ink`, 1 px round every thing
//               'own'   1 px round every thing, in the darkest step of its own ramp: coloured lines, softer than ink
//             A thing's own `outline` option still wins over the rule. Without a rule each kit does what it always did
//   ink       the colour of 'ink' (0x14121a)
//
// Who follows the rule without a word: every figure kit, the movers, big letters (createLetters), recipes (paintRecipe, stampSet), sprites stamped with
// stampSprite. A thing painted by hand: paintSurface(..., { line: true }), paintSurfaces(..., { line: true }) for a list that is one thing, or
// outlineShape (paint/prop.js). A wall, a hill, the ground are no things. For a kit of your own: seedOf(o.seed, 5), rowOf(o.look, LOOKS, seed),
// styled(o, ramp) or outlineOf(o.outline, ramp).
// The rule is read when a thing is BUILT: set it first, as the frame; a second call counts for what is built after it.

import { hash2 } from './rng.js';
import { takes } from './options.js';

const NONE = Object.freeze({ seed: 0, outline: /** @type {'none' | 'ink' | 'own' | null} */ (null), ink: 0x14121a });
/** @typedef {{ seed: number, outline: 'none' | 'ink' | 'own' | null, ink: number }} WorkStyle */
/** @type {Readonly<WorkStyle>} */ let NOW = NONE;
const RULES = ['none', 'ink', 'own'];

const OPTIONS = takes('setStyle', 'seed outline ink');

/**
 * Say what the whole work shares (the head of this file). What is left out keeps its value; setStyle(null) forgets it all.
 * @param {Partial<WorkStyle> | null} o @returns {Readonly<WorkStyle>}
 */
export function setStyle(o) {
  OPTIONS(o);
  if (o === null) return NOW = NONE;
  if (o.outline !== undefined && o.outline !== null && !RULES.includes(o.outline)) throw new Error(`setStyle: outline '${o.outline}' is no rule (${RULES.join(', ')})`);
  NOW = Object.freeze({ seed: o.seed === undefined ? NOW.seed : o.seed >>> 0, outline: o.outline === undefined ? NOW.outline : o.outline, ink: o.ink ?? NOW.ink });
  return NOW;
}
/** The style in force. @returns {Readonly<WorkStyle>} */
export const workStyle = () => NOW;

/** The seed of a thing: its own, else one of the work's (another for every `usual`), else `usual`. @param {number | undefined} own @param {number} usual */
export function seedOf(own, usual) {
  if (own !== undefined) return own;
  if (!NOW.seed) return usual;
  let h = Math.imul(NOW.seed ^ Math.imul(usual + 1, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) % 99991;
}

/**
 * A row of a table of looks: by its name, or a row of the caller's own; with neither, one of the table by the seed.
 * @template {Record<string, any>} T @param {string | T | null | undefined} own @param {Readonly<Record<string, T>>} table @param {number} seed
 * @param {string} [who] for the message when there is no such name @param {readonly string[]} [any] the names the seed may choose among (all)
 * @param {number} [salt] another draw of the same seed @returns {T}
 */
export function rowOf(own, table, seed, who = 'a look', any = Object.keys(table), salt = 0) {
  const name = own ?? any[Math.floor(hash2(seed * 13 + 5, 41 + salt, 7) * any.length)], row = typeof name === 'string' ? table[name] : name;
  if (!row) throw new Error(`${who}: there is no '${name}' (${Object.keys(table).join(', ')}, or a row like those)`);
  return row;
}

/**
 * The colour of the line round a thing: its own `outline` when it has one (null: none), else what the work's rule says, else `usual`.
 * @param {number | null | undefined} own @param {ArrayLike<number> | null} [ramp] its main ramp, dark to light, for 'own'
 * @param {number | null} [usual] what the kit does when nobody says anything @returns {number | null} 0xRRGGBB, null = no line
 */
export function outlineOf(own, ramp, usual = null) {
  if (own !== undefined) return own;
  return NOW.outline === null ? usual : NOW.outline === 'none' ? null : NOW.outline === 'own' && ramp && ramp.length ? ramp[0] : NOW.ink;
}

/**
 * A figure kit's options with the work's line in them: what its maker calls first. The very same object when the thing says its own `outline` or the
 * work has no rule. Under 'own' the darkest first step among its ramps is the line; a kit that knows whose px a line borders on takes each part's own
 * (`ownLine`, createFigure).
 * @template {Record<string, any>} T
 * @param {T} o @param {...(ArrayLike<number> | null | undefined | false)} ramps @returns {T}
 */
export function styled(o, ...ramps) {
  if (!o || o.outline !== undefined || NOW.outline === null) return o;
  const luma = (/** @type {number} */ c) => 0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255);
  let ramp = null;
  for (const r of ramps) if (r && r.length && (!ramp || luma(r[0]) < luma(ramp[0]))) ramp = r;
  return { ...o, outline: outlineOf(undefined, ramp), ownLine: NOW.outline === 'own' };
}
