// @ts-check
// core/options — what a call takes, and the refusal of what it does not. A misspelt option that is dropped without a word costs an hour.
//
//   const OPTIONS = takes('standing', 'edge high vary gap');              // once, beside the function
//   OPTIONS(o);                                                          // first in the call: once a kit, never in its step or its draw
//                                                                       // standing: no option "hight", did you mean "high"? (have: edge high vary gap)
//   const TEXT = often(takes('draw', 'color scale align:left|center'));  // a call that is itself made in every frame, or for every px; an option
//                                                                       // that takes one of a few words: draw: align "centre", did you mean "center"?
//   const cut = wordOf('massed: cut', o.cut ?? 'torn', ['torn', 'teeth', 'arcs']);
//
// A call that hands its options on whole needs no list of its own: the call that takes them refuses, under its own name. One that keeps
// some for itself has a list of them all and hands on takenBy('bakeWheel', o).

/** Every list there is, by the call or the way it belongs to. A mechanism has 16 of its own at most: what is more is a row, a way or a plug. @type {Map<string, string[]>} */
export const TAKES = new Map();
/** The words of those options that take one of a few, by the call and the option. @type {Map<string, Record<string, string[]>>} */
export const WORDS = new Map();
/** each list as it was written: another one under the same name is kept beside it, as `name (2)` @type {Map<string, string>} */
const WRITTEN = new Map();

/**
 * A check of options: it refuses one there is not, names the one most like it and lists all there are, and so with the words of an option that takes
 * one of a few. (What is no object, a word where a call takes a word or options, it leaves to the call.)
 * @param {string} what the call or the way, as its errors name it @param {string} have the names, a space between them, one with its words as
 *   `align:left|center|right` (a list of them, a number or an object in their place passes)
 * @param {string} [also] names it lets pass and does not list: what another call put into the same object
 * @param {Record<string, string>} [groups] the options that are options themselves, each with its names: { spill: 'w h dx dy' }
 * @returns {(o: any) => void}
 */
export function takes(what, have, also = '', groups = {}) {
  const inner = Object.entries(groups).map(([name, names]) => ({ name, check: takes(`${what}: ${name}`, names) })), /** @type {[string, string, string[]][]} */ words = [];
  const list = have.split(' ').map((one) => {
    const at = one.indexOf(':');
    if (at < 0) return one;
    words.push([one.slice(0, at), `${what}: ${one.slice(0, at)}`, one.slice(at + 1).split('|')]);
    return one.slice(0, at);
  });
  /** @type {Set<string> | undefined} */ let known;                              // made by the first call: a page loads far more lists than it uses
  let at = what; for (let k = 2; TAKES.has(at) && WRITTEN.get(at) !== have; k++) at = `${what} (${k})`;
  TAKES.set(at, list); WRITTEN.set(at, have);
  if (words.length) WORDS.set(at, Object.fromEntries(words.map(([name, , set]) => [name, set])));
  return (o) => {
    if (typeof o !== 'object' || o === null) return;
    known ??= new Set([...list, ...also.split(' ')]);
    for (const k in o) if (!known.has(k)) throw new Error(refusal(what, k, list));
    for (let i = 0; i < words.length; i++) {
      const w = o[words[i][0]];
      if (typeof w === 'string') wordOf(words[i][1], w, words[i][2]);
      else if (Array.isArray(w)) for (let n = 0; n < w.length; n++) if (typeof w[n] === 'string') wordOf(words[i][1], w[n], words[i][2]);
    }
    for (let i = 0; i < inner.length; i++) if (!Array.isArray(o[inner[i].name])) inner[i].check(o[inner[i].name]);
  };
}

/**
 * The same check for a call that is made in every frame or for every px. It looks at the first 500 calls, then at one in 61, after 1,500 looks at one
 * in 1,021 (primes: no rhythm of a page hides a call from it), and not again at the object it looked at last, whatever has been put into that since. So a
 * wrong option is refused at once while a page starts, later only by chance, and a frame pays nothing.
 * @param {(o: any) => void} check what takes() gave @returns {(o: any) => void}
 */
export function often(check) {
  let made = 0, left = 0, /** @type {any} */ last;
  const look = (/** @type {any} */ o) => { left = ++made < 500 ? 0 : made < 1500 ? 60 : 1020; if (o !== last) { check(o); last = o; } };
  return (o) => { if (--left < 0) look(o); };                                // (this short, the compiler sets it into the call for nothing)
}

/** Those of the options of `o` that `what` takes, for a call that hands a part of its own on. @param {string} what @param {any} o @returns {any} */
export function takenBy(what, o) {
  /** @type {Record<string, any>} */ const part = {};
  for (const k of /** @type {string[]} */ (TAKES.get(what))) if (o[k] !== undefined) part[k] = o[k];
  return part;
}

/** The word given to an option that takes one of a few; any other is refused, with the one most like it. @param {string} what "joined: pins" @param {any} word @param {readonly string[]} have */
export function wordOf(what, word, have) {
  if (!have.includes(word)) { const near = nearest(String(word), have); throw new Error(`${what} "${word}"${near ? `, did you mean "${near}"?` : '?'} (have: ${have.join(', ')})`); }
  return word;
}

/** What a call says of an option it does not have. @param {string} what @param {string} k @param {string[]} list */
function refusal(what, k, list) {
  const near = nearest(k, list);
  return `${what}: no option "${k}"${near && `, did you mean "${near}"?`} (have: ${list.join(' ')})`;
}

/** The name most like `k`, '' when none is. @param {string} k @param {readonly string[]} list */
function nearest(k, list) {
  let near = '', least = 0.4;
  for (const name of list) { const d = unlike(k.toLowerCase(), name.toLowerCase()); if (d < least) { least = d; near = name; } }
  return near;
}

/**
 * How unlike two names are, 0 to 1: the letters to add, to leave out, to change or to swap with the next one, as a share of the longer
 * name. One that begins with the other is near: "width" is w, "length" is len.
 * @param {string} a @param {string} b
 */
function unlike(a, b) {
  /** @type {number[][]} */ const D = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    D.push([i]);
    for (let j = 1; j <= b.length; j++) {
      D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) D[i][j] = Math.min(D[i][j], D[i - 2][j - 2] + 1);
    }
  }
  const share = D[a.length][b.length] / Math.max(a.length, b.length);
  return a.startsWith(b) || b.startsWith(a) ? Math.min(share, 0.3) : share;
}
