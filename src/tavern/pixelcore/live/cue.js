// @ts-check
// live/cue — ONE THING THAT HAPPENS, and everything that feels it: a bell is struck, a crate lands, a gust comes up, a door lets
// the light in. The kits of the scene answer by themselves, each in its own way and the later the farther off; then all is at rest.
//
//   life.cue({ at: 3, x: 420, y: 96, kind: 'call' });                    // a loop or a film: at second 3, in every round
//   const slam = life.cue({ kind: 'thud' });   slam.fire(x, y);          // a game: when you say so; or on: 'land', an event of app.events
//   createScore({ loop: T, cues: slam.cues() })                          // what one hears of it, the answers too (a scene's `score`)
//
// A KIND is a row of CUE_KINDS; `kind` takes a name or a row of your own, and the options beside it win.
//   thud  a heavy thing meets the ground · tap  a light one does, felt near by · call  heard far off: a bell, a horn, a shout
//   gust  wind crosses the frame · blast  all of it at once · flare  light comes up · dip  light sinks
// WHAT IT TRAVELS BY, 0 .. 1 each at its place:
//   air    a push of wind that runs out from there (front: true: a line of it, downwind across the frame; dir degrees)
//   ground a jolt · light  -1 .. 1: lamps and fires sink or flare · ear  what beings hear
// HOW IT GOES: at s of its peak (a list: several) · every s · build 0: s it gathers before the peak · settle 2.4: s from its arrival
//   until a thing is at rest again · speed 520 px/s · reach 0: px where it has died away (0: felt everywhere) · late 0
//   nudge [x, y]: px the view is knocked · mood: what those who walk take up (members/moods.js) · sound: rows of a score, `at` s after the peak
//   dust: a ramp, dark to light: it rolls out from under the thing, `w` px wide, or flies with a front (leaves, snow, sand) · shed
//   [[x0, y0, x1, y1], ...]: edges grit trickles from, down to the row `floor`
//
// WHO ANSWERS, without another line
//   air     whatever reads the wind: cloth, plants, smoke, weather, warps, flames; a bare flame ducks as it passes
//   ground  createThreads (swung, strung) ring at their own period; createMedium (cut, above) throws rings; dust; the view
//   light   createLamp, a mass that burns (lobes/tongues.js); any kit that says so itself: `answers: ['light', null]`
//   ear     createMembers: homing ones start up and come home, who walks takes up the mood, one after another, all others part
//   hears   any kit: kit.hears = 0 .. 2 (1): how well; 0 leaves it out · kit.voice = ['creak', gain, pitch] or null: what one hears of it
//
// WHAT YOU DRAW YOURSELF asks. Functions of the scene's time, 0 when nothing is on (light: 1):
//   cue.felt(x, y, { by: 'ear', late: .15, rise: .12, hold: .4, fall: .6 })   0 .. 1: k of R.set('cover', k), a lean, a wince
//   cue.swing(x, y, { by: 'ground', period: 1, decay: 1.5 })   -1 .. 1: a thing that was struck, away from it first
//   cue.light(x, y)   a factor · r.addLight(cue.lit(l))   a plain light as it burns now
//   cue.when(x, y, late)   the second it gets there: { t: cue.when(x, y, .2), pose: 'look', in: .2 } for a take of a body, a schedule
//
// LOOPS. Every answer is a function of the time since the cue came to its place, and exactly nothing after `settle`: frame T is
// frame 0. A loop needs speed, reach and settle that leave it time to rest (cue.rests: the second all is still; over `at` + T: never).
// fire() throws there. In play four fired ones can be on at once, and pause, replay and reset hold.
// LIMITS. Make it before the first tick. x, y are px of the play plane; a kit on another plane hears it at its own layer px. What is
// simulated (particles, matter, a net in play) feels its air alone. The view is nudged through the camera given to life.update().

import { hash2 } from '../core/rng.js';
import { scaleOf, scaleTable } from '../core/scale.js';
import { often, takes } from '../core/options.js';
import { createField } from './field.js';
import { presetRow, presetTable, CT, CLOOP } from './core.js';

const TAU = Math.PI * 2;
/** heads turn to where it came from */
const HEED = { look: 1, halt: 0.7, busy: 0.7, secs: [0.8, 1.7], acts: [{ w: 2, turn: 1, come: 0.01 }, { w: 2, arm: 'point' }, { w: 1, dip: 1, come: 0.01 }, { w: 1, arm: 'hips' }] };
/** they start, and cover their heads */
const START = { look: 1, halt: 0.9, busy: 1, secs: [0.5, 1.2], acts: [{ w: 3, arm: 'cover', go: true, come: 0.2 }, { w: 2, side: 0.3 }, { w: 1, dip: 1, come: 0.01 }] };

/**
 * Things that happen, by name: rows for createCue, px and px/s at 640 x 360. Copy one to change it.
 * @type {Readonly<Record<string, Readonly<Record<string, any>>>>}
 */
export const CUE_KINDS = presetTable({
  thud: { air: 0.35, ground: 1, light: -0.35, ear: 0.8, speed: 560, reach: 520, settle: 2.4, nudge: [0, 2], mood: START, sound: [{ play: 'land_heavy', pitch: 0.7, gain: 0.9 }, { play: 'crumble', at: 0.12, pitch: 1.6, gain: 0.14 }] },
  tap: { air: 0.1, ground: 0.45, light: -0.15, ear: 0.5, speed: 420, reach: 190, settle: 1.6, mood: HEED, sound: [{ play: 'land', pitch: 1.25, gain: 0.5 }] },
  call: { air: 0.08, ground: 0.35, light: 0, ear: 1, speed: 480, settle: 3, mood: HEED, sound: [{ note: 'bell', n: 'G3', len: 3, gain: 0.7 }] },
  gust: { front: true, air: 1, ground: 0, light: -0.2, ear: 0.4, speed: 270, settle: 2.3, mood: HEED, sound: [{ play: 'gust', gain: 0.6 }] },
  blast: { air: 1, ground: 1, light: 0.9, ear: 1, speed: 640, settle: 2.8, nudge: [1, 4], mood: START, sound: [{ play: 'boom', gain: 1 }, { play: 'thunder', at: 0.25, gain: 0.4 }] },
  flare: { air: 0, ground: 0, light: 0.7, ear: 0.6, speed: 900, build: 0.35, settle: 2.2, mood: HEED, sound: [{ play: 'ignite', gain: 0.6 }] },
  dip: { air: 0, ground: 0, light: -0.8, ear: 0.6, speed: 900, build: 0.2, settle: 2.4, mood: HEED, sound: [{ play: 'whoosh', pitch: 0.55, gain: 0.35 }] },
});
/** what a row may leave out */
const CUE = { air: 0, ground: 0, light: 0, ear: 0, speed: 520, reach: 0, build: 0, settle: 2.4, late: 0 };
/** px/s of wind that `air: 1` is, and the px it moves what reads a displacement */
const GUST = 120, PUSH = 7;
/** fired cues that can be on at once */
const LIVE = 4;
/** the share of an answer that shows while a cue gathers */
const LEAD = 0.22;

// ---- what the kits ask -------------------------------------------------------------------------------------------------

/**
 * Where a kit asks and is answered: a float handed to a call or given back by it would be allocated. Set F_X, F_Y, F_LATE (s
 * after the cue got there) and F_A .. F_C (what the question takes), ask, read F_OUT.
 */
export const FEEL = new Float64Array(12);
export const F_X = 0, F_Y = 1, F_LATE = 2, F_A = 3, F_B = 4, F_C = 5, F_OUT = 6;
/** what cueReached() finds: s since it came · what is left of it there, 0 .. 1 · -1 | 1: the side of the cause the place is on */
export const F_AGE = 7, F_REST = 8, F_SIDE = 9;
/** the numbers of a cue: what it travels by comes first, so `by` is a slot */
export const Q_AIR = 0, Q_GROUND = 1, Q_LIGHT = 2, Q_EAR = 3;
const SPEED = 5, REACH = 6, BUILD = 7, WRAP = 9, DY = 11, FROM = 12, NC = 13;
/** the second of the scene: whoever steps a cue writes it before the kits ask */
export const Q_NOW = 4;
/** s until a thing is at rest again · not 0: it crosses the frame as a line and has no middle */
export const Q_SETTLE = 8, Q_LINE = 10;
/** a row of a cue: the second of its peak, where (x, y), how strong */
export const Q_ROW = 4;
const BY = /** @type {Record<string, number>} */ ({ air: Q_AIR, ground: Q_GROUND, light: Q_LIGHT, ear: Q_EAR });

/**
 * How long ago row r of cue c came to the place in FEEL (below 0: it still gathers) and what is left of it there; false: it is
 * not felt there now.
 * @param {any} c @param {number} r
 */
export function cueReached(c, r) {
  const C = c.C, R = c.R, dx = FEEL[F_X] - R[r + 1], dy = FEEL[F_Y] - R[r + 2], line = C[Q_LINE] !== 0 || C[DY] !== 0;
  const d = line ? dx * C[Q_LINE] + dy * C[DY] : Math.sqrt(dx * dx + dy * dy), far = line ? 0 : C[REACH];
  if (far > 0 && d >= far) return false;
  let a = C[Q_NOW] - R[r] - d / C[SPEED] - FEEL[F_LATE];
  if (r < c.set) { if (C[WRAP] > 0 && (C[FROM] < 0 || a >= -C[BUILD])) a -= Math.floor((a + C[BUILD]) / C[WRAP]) * C[WRAP]; } else if (a < 0) return false;
  if (!(a >= -C[BUILD] && a < C[Q_SETTLE])) return false;
  const q = far > 0 ? d / far : 0;
  FEEL[F_AGE] = a; FEEL[F_REST] = R[r + 3] * (1 - q * q); FEEL[F_SIDE] = (line ? C[Q_LINE] : dx) < 0 ? -1 : 1;
  return true;
}
/** 0 below 0, 1 over 1, eased between @param {number} k */
const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));

/** A thing that was struck, at its own period F_A (s) and decay F_B (1/s): -1 .. 1, away from the cause first → FEEL[F_OUT] @param {any[]} cues @param {number} by */
export function cueRung(cues, by) {
  let s = 0;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], k = c.C[by];
    if (k === 0) continue;
    for (let r = 0; r < c.R.length; r += Q_ROW) {
      if (!cueReached(c, r) || FEEL[F_AGE] <= 0) continue;
      const a = FEEL[F_AGE], e = a / c.C[Q_SETTLE];
      s += FEEL[F_SIDE] * k * FEEL[F_REST] * Math.sin((TAU * a) / FEEL[F_A]) * Math.exp(-FEEL[F_B] * a) * (1 - ease((e - 0.6) / 0.4));
    }
  }
  FEEL[F_OUT] = s;
}

/** A start and what follows: F_A s to rise, F_B s it holds, F_C s to fall: 0 .. 1 → FEEL[F_OUT] @param {any[]} cues @param {number} by */
export function cueFelt(cues, by) {
  let m = 0;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], C = c.C, k = Math.abs(C[by]), lead = C[BUILD] > 0 ? LEAD : 0;
    if (k === 0) continue;
    for (let r = 0; r < c.R.length; r += Q_ROW) {
      if (!cueReached(c, r)) continue;
      const a = FEEL[F_AGE], up = FEEL[F_A], on = up + FEEL[F_B], room = C[Q_SETTLE] - on, fall = room < FEEL[F_C] ? Math.max(1 / 60, room) : FEEL[F_C];
      const v = k * FEEL[F_REST] * (a < 0 ? lead * (1 + a / C[BUILD]) * (1 + a / C[BUILD]) : a < up ? lead + (1 - lead) * ease(a / up) : 1 - ease((a - on) / fall));
      if (v > m) m = v;
    }
  }
  FEEL[F_OUT] = m > 1 ? 1 : m;
}

/**
 * How hard its air blows on a painted thing now, and which way: -1 .. 1 → FEEL[F_OUT]; F_A s it takes to die down; FEEL[F_AGE]: s
 * since the strongest of it came (for a flutter). What is simulated or reads the wind has it from there. @param {any[]} cues
 */
export function cueBlow(cues) {
  let s = 0, most = 0, age = 0;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], C = c.C, k = C[Q_AIR];
    if (k === 0) continue;
    for (let r = 0; r < c.R.length; r += Q_ROW) {
      if (!cueReached(c, r) || FEEL[F_AGE] <= 0) continue;
      const a = FEEL[F_AGE], up = C[Q_LINE] !== 0 ? 0.4 : 0.12, fall = Math.min(FEEL[F_A], C[Q_SETTLE] - up - 0.15), v = k * FEEL[F_REST] * (a < up ? ease(a / up) : 1 - ease((a - up - 0.15) / fall));
      s += FEEL[F_SIDE] * v;
      if (v > most) { most = v; age = a; }
    }
  }
  FEEL[F_OUT] = s > 1 ? 1 : s < -1 ? -1 : s; FEEL[F_AGE] = age;
}

/** What a flame or a lamp at the place gives now, as a factor, in held steps; `open`: how much of the air gets at it (F_A) → FEEL[F_OUT] @param {any[]} cues */
export function cueGlow(cues) {
  let m = 1;
  const open = FEEL[F_A];
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], C = c.C, L = C[Q_LIGHT] - 0.55 * open * C[Q_AIR];
    if (L === 0) continue;
    for (let r = 0; r < c.R.length; r += Q_ROW) {
      if (!cueReached(c, r)) continue;
      const a = FEEL[F_AGE], S = C[Q_SETTLE], w = L * FEEL[F_REST];
      if (a < 0) { const q = 1 + a / C[BUILD]; m *= 1 - 0.3 * w * q * q; continue; }     // it draws breath: a little the other way
      // light comes up in three ticks and sinks in ten (faster is a blink of the whole room); it wavers twice a second, by a
      // fifth, never in a strobe; and what had sunk comes back a little brighter than it was
      const up = w < 0 ? 0.17 : 0.05, down = a < up ? ease(a / up) : 1 - ease((a - up - 0.07) / (0.5 * S)), waver = 0.9 + 0.1 * Math.cos(TAU * 2.1 * Math.max(0, a - up));
      const back = w < 0 ? 0.35 * w * Math.max(0, Math.sin((Math.PI * (a / S - 0.38)) / 0.6)) : 0;
      m *= Math.max(0.06, 1 + w * down * waver - (a > 0.38 * S ? back : 0));
    }
  }
  FEEL[F_OUT] = m === 1 ? 1 : Math.round(m * 24) / 24;
}

// ---- the cue -----------------------------------------------------------------------------------------------------------

/** the kits that answer, by kind: what they hear, and the sound of it [recipe, gain, pitch]; a kit may say it itself (kit.answers) */
const ANSWERS = /** @type {Record<string, [string, [string, number, number] | null]>} */ ({
  swung: ['ground', ['creak', 0.1, 1.2]], strung: ['ground', null], cut: ['ground', ['splash', 0.12, 1.4]], above: ['ground', ['splash', 0.1, 1.7]],
  lamp: ['light', null],
  standing: ['air', null], hanging: ['air', null], massed: ['air', null], joined: ['air', null], placed: ['air', null], warp: ['air', null], cloth: ['air', null], growth: ['air', null],
});

/** a step of a ramp by its share, 0 dark .. 1 light @param {ArrayLike<number>} ramp @param {number} k */
const toneOf = (ramp, k) => ramp[Math.round(k * (ramp.length - 1))];

/**
 * Dust driven out from under a thing: two banks that roll away along the ground and thin, drawn as ONE mass (all of its shade, then
 * all of its body, then the lit caps), in whole px. A function of the seconds `a` since the thing came down.
 * @param {any} b @param {number} x @param {number} y the ground @param {number} a @param {number} half the thing's half width @param {number} size
 * @param {ArrayLike<number>} ramp @param {number} salt of its seed
 */
function drawSkirt(b, x, y, a, half, size, ramp, salt) {
  const n = Math.min(12, 5 + Math.round(half / (6 * size))), grown = 1 - Math.exp(-9 * a), gone = 1 - Math.exp(-3.4 * a), tall = size * (1 + Math.min(1.2, half / (36 * size)));
  for (let pass = 0; pass < 3; pass++) {
    const color = toneOf(ramp, pass === 0 ? 0.34 : pass === 1 ? 0.67 : 1);
    for (let i = 0; i < n * 2; i++) {
      const side = i & 1 ? 1 : -1, u = ((i >> 1) + 0.5) / n, h = hash2(i, 5, 61 + salt), g = hash2(i, 5, 62 + salt), q = a / (0.75 + 0.7 * g);
      if (q >= 1) continue;
      const big = tall * (2.6 + 4.2 * h) * (0.4 + 0.6 * grown) * (q < 0.4 ? 1 : 1 - ease((q - 0.4) / 0.6)), r = big * (pass === 0 ? 1 : pass === 1 ? 0.84 : 0.46);
      const cx = x + side * (half * (0.5 + 0.5 * u) + tall * (4 + 24 * u) * gone) - (pass === 0 ? 0 : big * 0.16 * pass), cy = y - big * 0.5 - tall * (1 + 9 * g * (1 - 0.5 * u)) * gone - (pass === 0 ? 0 : big * 0.2 * pass);
      if (r < 0.6 || (pass === 0 && r < tall * 1.6)) continue;                              // (what is left of it at last is no dark ball)
      for (let j = Math.ceil(cy - r), e = Math.min(y, Math.floor(cy + r)); j <= e; j++) {
        const w = Math.sqrt(Math.max(0, (r + 0.35) * (r + 0.35) - (j - cy) * (j - cy))), l = Math.round(cx - w), k = Math.round(cx + w) - l;
        if (k > 0) b.rect(l, j, k, 1, color);
      }
    }
  }
}

/**
 * What a front carries along: flecks that ride a little behind its line, tumble, and are gone with it. A function of the seconds
 * `a` since the line stood at (x, y). @param {any} b @param {number} x @param {number} y @param {number} a @param {number} cos @param {number} sin @param {number} speed
 * @param {number} w @param {number} h the frame @param {number} floor @param {number} size @param {ArrayLike<number>} ramp @param {number} power @param {number} salt
 */
function drawBlown(b, x, y, a, cos, sin, speed, w, h, floor, size, ramp, power, salt) {
  const n = Math.round(((w + h) / (17 * size)) * power), span = Math.abs(cos) * w + Math.abs(sin) * h, across = Math.abs(sin) * w + Math.abs(cos) * h;
  for (let i = 0; i < n; i++) {
    const p = hash2(i, 1, 65 + salt), q = hash2(i, 2, 65 + salt), g = hash2(i, 3, 65 + salt), go = speed * (0.8 + 0.2 * g) * a - size * 130 * p * p;
    if (go < 0 || go > span + 8) continue;
    // more of them low than high; each rises and dips on its way, and shows its face or its edge
    const side = across * (1 - 0.85 * q * q) - across * 0.06 + size * (9 * Math.sin(a * (2.2 + 2 * g) + i) + 5 * Math.sin(a * 5.1 + i * 2.3));
    const px = Math.round(sin === 0 ? (cos > 0 ? 0 : w) + cos * go : cos === 0 ? side : x + cos * go - sin * (side - across / 2)), py = Math.round(sin === 0 ? side : cos === 0 ? (sin > 0 ? 0 : h) + sin * go : y + sin * go + cos * (side - across / 2));
    if (py >= floor) continue;
    const turn = Math.floor(a * (7 + 5 * g) + i) % 4, big = Math.max(1, Math.round(size * (1 + 1.6 * hash2(i, 4, 65 + salt))));
    b.rect(px, py, turn === 1 ? 1 : big + 1, turn === 3 ? 1 : big, toneOf(ramp, turn === 1 ? 0.34 : turn === 3 ? 1 : 0.67));
  }
}

/** Grit that trickles from one place of an edge: a thread of grains that fall apart as they fall @param {any} b @param {ArrayLike<number>} c x, y, s after the jolt @param {number} a @param {number} floor @param {number} size @param {ArrayLike<number>} ramp @param {number} i which place @param {number} salt */
function drawSift(b, c, a, floor, size, ramp, i, salt) {
  const n = 5 + Math.round(5 * hash2(i, 1, 63 + salt)), wide = Math.max(1, Math.round(size));
  for (let k = 0; k < n; k++) {
    const h = hash2(i, k, 64 + salt), g = a - c[2] - k * 0.055 - 0.03 * h;
    if (g < 0 || g > 1.15) continue;
    const y = c[1] + size * (7 * g + 72 * g * g), x = Math.round(c[0] + (h - 0.5) * size * (1.5 + 7 * g));
    if (y >= floor) continue;
    b.rect(x, Math.round(y), h > 0.85 ? wide + 1 : wide, Math.max(1, Math.round(size * Math.min(4, 1 + 3.4 * g))), toneOf(ramp, h > 0.6 ? 1 : h > 0.25 ? 0.67 : 0.34));
  }
}

const OPTIONS = takes('createCue', 'kind at every x y w on air ground light ear build settle speed reach late front dir nudge mood sound dust shed floor z name seed loop audio '
  + 'events unit view');
const CUES_OPTIONS = takes('cue.cues', 'gain answers');
const SWING_OPTIONS = often(takes('cue.swing', 'by:air|ground|light|ear late period decay'));
const FELT_OPTIONS = often(takes('cue.felt', 'by:air|ground|light|ear late rise hold fall'));

/**
 * One cause. life.cue(o) makes it, hands it to the kits and steps it; use this one without a manager, and call clock(t).
 * @param {{ kind?: string | Record<string, any>, at?: number | number[], every?: number, x?: number, y?: number, w?: number, on?: string, air?: number, ground?: number, light?: number,
 *   ear?: number, build?: number, settle?: number, speed?: number, reach?: number, late?: number, front?: boolean, dir?: number, nudge?: number[], mood?: any, sound?: any[],
 *   dust?: number[], shed?: number[][], floor?: any, z?: number, name?: string, seed?: number, loop?: number, audio?: any, events?: any, unit?: any, view?: ArrayLike<number> }} [o]
 *   x, y: where (the middle of the frame, two thirds down) · w: px the thing is wide its dust rolls out from · audio: plays its sound when it is fired (a loop: cue.cues() for the score)
 *   events: the bus that `on` and what is told go by (life's own) · seed: another fall of the dust
 * @returns {any}
 */
export function createCue(o = {}) {
  OPTIONS(o);
  const S = scaleOf(o.unit ?? o.view), pre = presetRow('life.cue', CUE_KINDS, o.kind ?? 'thud', 'kind');
  const row = /** @type {any} */ ({ ...CUE, ...scaleTable(pre, ['speed', 'reach', 'nudge'], S) });
  for (const [k, v] of Object.entries(o)) if (v !== undefined) row[k] = v;
  const name = o.name ?? (typeof o.kind === 'string' ? o.kind : 'cue'), T = o.loop && o.loop > 0 ? o.loop : 0;
  if (!(row.speed > 0) || !(row.settle > 0)) throw new Error('life.cue: speed and settle are above 0');
  const planned = o.at !== undefined, every = row.every > 0 ? (T > 0 ? T / Math.max(1, Math.round(T / row.every)) : row.every) : 0, per = every || T;
  if (T > 0 && !planned) throw new Error(`life.cue: in a loop of ${T} s nobody can call it: say at which second it happens, { at: ${+(T * 0.4).toFixed(1)}, x, y, kind }`);
  const ats = planned ? (Array.isArray(o.at) ? o.at : [o.at]).map((a) => { const t = Number(a); if (!Number.isFinite(t)) throw new Error('life.cue: `at` is a second, or a list of them'); return T > 0 ? t - Math.floor(t / per) * per : t; }) : [];
  // in a loop an answer has to be over before the next one begins
  const build = Math.max(0, row.build), settle = per > 0 ? Math.min(row.settle, Math.max(0.1, per * 0.92 - build)) : row.settle;
  const line = !!row.front, a = ((row.dir ?? 0) * Math.PI) / 180, cos = Math.abs(Math.cos(a)) < 1e-9 ? 0 : Math.cos(a), sin = Math.abs(Math.sin(a)) < 1e-9 ? 0 : Math.sin(a);
  // a line sets out from its place, else from the upwind side of the frame
  const x = o.x ?? (line ? (cos < 0 ? S.w : 0) : S.w / 2), y = o.y ?? (line ? (sin < 0 ? S.h : 0) : Math.round(S.h * 0.66));

  const C = new Float64Array(NC), R = new Float64Array((ats.length + (T > 0 ? 0 : LIVE)) * Q_ROW);
  C[Q_AIR] = row.air; C[Q_GROUND] = row.ground; C[Q_LIGHT] = row.light; C[Q_EAR] = row.ear; C[SPEED] = row.speed; C[REACH] = Math.max(0, row.reach);
  C[BUILD] = build; C[Q_SETTLE] = settle; C[WRAP] = per; C[Q_LINE] = line ? cos : 0; C[DY] = line ? sin : 0; C[FROM] = T > 0 ? -1 : 1;
  const set = ats.length * Q_ROW;
  const wipe = () => { for (let r = 0; r < R.length; r += Q_ROW) { const s = r < set; R[r] = s ? ats[r / Q_ROW] + row.late : -1e9; R[r + 1] = x; R[r + 2] = y; R[r + 3] = 1; } };
  wipe();
  let next = 0;
  /** a manager steps it · by fired row, 1: it comes late and is still to be told */ let held = false; const due = new Uint8Array(LIVE);

  // ---- its air: a front of live/field.js for each second it comes round to, one for every four seconds of a film, and one that is fired
  const rise = line ? 0.4 : 0.12, blow = { from: line ? undefined : [x, y], x: line ? x : undefined, y: line ? y : undefined, dir: line ? row.dir ?? 0 : undefined, reach: C[REACH], speed: row.speed, rise, fall: Math.max(0.2, Math.min(settle - rise, line ? 1.7 : 1.1)), gust: row.air * GUST * S.k, amp: row.air * PUSH * S.k, ragged: line ? 0.3 : 0.2 };
  const fields = row.air > 0 ? [...(per > 0 ? ats.map((t) => createField('front', { ...blow, every: per, t0: t + row.late })) : Array.from({ length: Math.ceil(ats.length / 4) }, () => createField('front', { ...blow, every: 0 }))), ...(T > 0 ? [] : [createField('front', { ...blow, every: 0 })])] : [];
  const thrown = T > 0 || !fields.length ? null : /** @type {any} */ (fields[fields.length - 1]);
  /** a front of field f sets out at second t @param {any} f @param {number} t @param {number} fx @param {number} fy @param {number} power */
  const throwAt = (f, t, fx, fy, power) => { const now = f.time; f.time = t; f.fire(fx, fy, power); f.time = now; };
  /** a film: before the first of a round nothing blows, and without a round what is planned sets out by itself */
  const plan = () => { if (thrown) for (let i = 0; i < ats.length; i++) if (per > 0) fields[i].onset = true; else throwAt(fields[i >> 2], ats[i] + row.late, x, y, 1); };
  plan();

  // ---- its dust: where grit leaves the edges above, and how long after the jolt gets there
  const salt = (o.seed ?? 0) * 100, wide = (row.w ?? S.len(16)) / 2, crumbs = /** @type {number[][]} */ ([]);
  if (row.dust) for (const [i, e] of /** @type {number[][]} */ (row.shed ?? []).entries()) {
    const n = Math.max(1, Math.round(Math.hypot(e[2] - e[0], e[3] - e[1]) / S.len(26)));
    for (let k = 0; k < n; k++) { const u = (k + 0.15 + 0.7 * hash2(k, i, 31 + salt)) / n; crumbs.push([Math.round(e[0] + (e[2] - e[0]) * u), Math.round(e[1] + (e[3] - e[1]) * u), 0.05 + 0.4 * hash2(k, i, 32 + salt)]); }
  }
  /** s after the peak it gets to a place @param {number} px @param {number} py @param {number} fx @param {number} fy */
  const way = (px, py, fx, fy) => (line ? (px - fx) * cos + (py - fy) * sin : Math.sqrt((px - fx) * (px - fx) + (py - fy) * (py - fy))) / row.speed;   // (Math.hypot makes a number each time)

  const one = [/** @type {any} */ (null)];
  /** @type {any} */ let bus = null; /** @type {any} */ let deaf = null;
  /** true until its first tick, which takes in the second it starts at */ let fresh = true;
  /** the bus it hears `on` by and tells what happens, or none @param {any} ev */
  const listen = (ev) => { if (deaf) deaf(); bus = ev ?? null; deaf = bus && o.on ? bus.on(o.on, (/** @type {any} */ e) => cue.fire(e?.x ?? x, e?.y ?? y, e?.power ?? 1)) : null; };
  const FACT = { name, x: 0, y: 0, power: 1 }, PLAY = { gain: 1, pitch: 1, x: 0, y: 0, delay: 0 }, NOTE = { len: /** @type {number | undefined} */ (undefined), gain: 1, delay: 0 };
  /** row r is at its peak: the kits and the camera of a game or a film, the bus, the sound */
  const tell = (/** @type {number} */ r) => {
    if (T === 0 && cue.fired) cue.fired(r);
    FACT.x = R[r + 1]; FACT.y = R[r + 2]; FACT.power = R[r + 3];
    if (bus) bus.emit('cue', FACT);
    if (o.audio) for (const s of row.sound ?? []) {
      PLAY.gain = NOTE.gain = (s.gain ?? 1) * R[r + 3]; PLAY.pitch = s.pitch ?? 1; PLAY.x = R[r + 1]; PLAY.y = R[r + 2]; NOTE.len = s.len; PLAY.delay = NOTE.delay = s.at ?? 0;
      if (s.play) o.audio.play(s.play, PLAY); else if (s.note) o.audio.note(s.note, s.n ?? 'C4', NOTE);
    }
  };
  const ask = (/** @type {number} */ px, /** @type {number} */ py, /** @type {number} */ late, /** @type {string} */ by) => { FEEL[F_X] = px; FEEL[F_Y] = py; FEEL[F_LATE] = late; return BY[by] ?? Q_EAR; };
  const NONE = Object.freeze({}), DUST = { z: row.z ?? 0 }, BASE = new WeakMap();

  /** @type {any} */
  const cue = {
    kind: 'cue', name, bounds: new Float32Array([-Infinity, -Infinity, Infinity, Infinity]), count: 1, reactive: false, stat: new Float32Array(2), always: true,
    /** its numbers, its rows, and how many of those are planned (for the kits: cueReached()) */ C, R, set,
    x, y, loop: T, at: ats, row, fields,
    /** the second everything is at rest again, over a frame of this size: the last `at` + the way + settle (a film with `every`: never) */
    get rests() { let d = 0; for (const [cx, cy] of [[0, 0], [S.w, 0], [0, S.h], [S.w, S.h]]) d = Math.max(d, way(cx, cy, x, y)); const last = (ats.length ? Math.max(...ats) : 0) + (every ? (T > 0 ? T - every : Infinity) : 0); return last + row.late + (C[REACH] > 0 ? Math.min(d, C[REACH] / row.speed) : d) + settle; },
    /** The scene's time, s, without a manager (life.update writes C[NOW] itself). @param {number} t */
    clock(t) { C[Q_NOW] = t; },
    /** It happens now, at (x, y) or its own place, `power` 1 as strong as its row says. A loop has no now: `at`. @param {number} [fx] @param {number} [fy] @param {number} [power] */
    fire(fx = x, fy = y, power = 1) {
      if (T > 0) throw new Error('life.cue: fire() cannot close in a loop: say at which second it happens, { at }');
      const n = next, r = set + n * Q_ROW; next = (n + 1) % LIVE;
      R[r] = C[Q_NOW] + row.late; R[r + 1] = fx; R[r + 2] = fy; R[r + 3] = power;
      if (thrown) throwAt(thrown, (cue.wind ?? thrown).time + row.late, fx, fy, power);
      due[n] = held && row.late > 0 ? 1 : 0;
      if (due[n] === 0) tell(r);                                // (else update() tells it)
      return cue;
    },
    /** 0 .. 1: how much somebody at (x, y) shows of it now @param {number} px @param {number} py @param {{ by?: string, late?: number, rise?: number, hold?: number, fall?: number }} [q] */
    felt(px, py, q = NONE) { FELT_OPTIONS(q); const by = ask(px, py, q.late ?? 0.15, q.by ?? 'ear'); FEEL[F_A] = q.rise ?? 0.12; FEEL[F_B] = q.hold ?? 0.4; FEEL[F_C] = q.fall ?? 0.6; cueFelt(one, by); return FEEL[F_OUT]; },
    /** -1 .. 1: a thing at (x, y) that was struck @param {number} px @param {number} py @param {{ by?: string, late?: number, period?: number, decay?: number }} [q] */
    swing(px, py, q = NONE) { SWING_OPTIONS(q); const by = ask(px, py, q.late ?? 0, q.by ?? 'ground'); FEEL[F_A] = q.period ?? 1; FEEL[F_B] = q.decay ?? 1.5; cueRung(one, by); return FEEL[F_OUT]; },
    /** a factor for what shines at (x, y) @param {number} px @param {number} py @param {number} [open] 0 .. 1: how far the wind gets at it */
    light(px, py, open = 0) { ask(px, py, 0, 'light'); FEEL[F_A] = open; cueGlow(one); return FEEL[F_OUT]; },
    /** A plain light as it burns now, for r.addLight: its share in the global light stays as it was. @template {any} L @param {L} l @param {number} [open] @returns {L} */
    lit(l, open = 0.5) {
      const q = /** @type {any} */ (l);
      let b = BASE.get(q); if (!b) BASE.set(q, b = { i: q.intensity ?? 1, gi: q.gi ?? 1 });
      const m = cue.light(q.x ?? (q.x0 + q.x1) / 2, q.y ?? (q.y0 + q.y1) / 2, open);
      q.intensity = b.i * m; q.gi = b.gi / m;
      return l;
    },
    /** The second it gets to (x, y), and `late` s more: into the loop, or of the film. @param {number} [px] @param {number} [py] @param {number} [late] */
    when(px = x, py = y, late = 0) { const t = (ats[0] ?? C[Q_NOW]) + row.late + way(px, py, x, y) + late; return T > 0 ? t - Math.floor(t / T) * T : t; },
    /** its number of a medium: 'air', 'ground', 'light', 'ear' @param {string} by */
    power(by) { return C[BY[by]]; },
    /** The kits that answer it, first come first: { kind, at: the second, box }. @param {any[]} [kits] (life hands in its own) */
    answers(kits = cue.kits ?? []) {
      const out = [];
      for (const k of kits) {
        const q = k.answers ?? ANSWERS[k.kind], b = k.bounds;
        if (!q || k.hears === 0 || !b || !Number.isFinite(b[0] + b[1] + b[2] + b[3])) continue;
        const cx = b[0] + b[2] / 2, cy = b[1] + b[3] / 2, d = Math.hypot(cx - x, cy - y), by = C[BY[q[0]]] !== 0 ? q[0] : C[Q_AIR] !== 0 && q[0] !== 'ear' ? 'air' : '';
        if (!by || (!line && C[REACH] > 0 && d >= C[REACH])) continue;
        out.push({ kind: k.kind, by, after: Math.max(0, way(cx, cy, x, y)), at: cue.when(cx, cy), box: [Math.round(b[0]), Math.round(b[1]), Math.round(b[2]), Math.round(b[3])], sound: k.voice !== undefined ? k.voice : q[1] });
      }
      return out.sort((p, q) => p.after - q.after);
    },
    /** What one hears of it as cues of a score (audio/score.js): its own sound, and unless `answers` is false that of the kits that answer. @param {{ gain?: number, answers?: boolean }} [q] */
    cues(q = {}) {
      CUES_OPTIONS(q);
      const g = q.gain ?? 1, side = (/** @type {number} */ px) => Math.max(-0.8, Math.min(0.8, ((px / S.w) * 2 - 1) * 0.7)), out = [];
      const at = (/** @type {number} */ s) => ats.map((t) => t + row.late + s);
      for (const s of row.sound ?? []) out.push({ ...s, at: at(s.at ?? 0), gain: (s.gain ?? 1) * g, ...(s.play ? { pan: side(x) } : {}), ...(every ? { every } : {}) });
      const said = /** @type {Record<string, number>} */ ({});
      if (q.answers !== false) for (const r of cue.answers()) {
        if (!r.sound || (said[r.kind] = (said[r.kind] ?? 0) + 1) > 3) continue;
        out.push({ play: r.sound[0], at: at(r.after + 0.05), gain: r.sound[1] * g, pitch: r.sound[2], pan: side(r.box[0] + r.box[2] / 2), vary: 0.12, ...(every ? { every } : {}) });
      }
      return out;
    },
    /** px the view is knocked now, whole @param {any} out in: the middle of the view, x and y; out: the px */
    shove(out) {
      const vx = out[0], vy = out[1];
      out[0] = out[1] = 0;
      if (!row.nudge) return out;
      for (let r = 0; r < R.length; r += Q_ROW) {
        let t = C[Q_NOW] - R[r];
        if (r < set && C[WRAP] > 0 && (T > 0 || t > 0)) t -= Math.floor(t / C[WRAP]) * C[WRAP];
        if (!(t >= 0 && t < 0.6)) continue;
        const dx = vx - R[r + 1], dy = vy - R[r + 2], d = Math.sqrt(dx * dx + dy * dy), q = C[REACH] > 0 ? Math.min(1, d / C[REACH]) : 0, w = R[r + 3] * (1 - 0.6 * q * q) * Math.exp(-6 * t) * Math.cos(TAU * 5 * t);
        out[0] += Math.round(row.nudge[0] * w); out[1] += Math.round(row.nudge[1] * w);
      }
      return out;
    },
    /** its dust, over the actors (z: another depth) @param {any} b @param {any} _ctx @param {number} pass */
    draw(b, _ctx, pass) {
      if (pass !== 1 || !row.dust || (C[Q_GROUND] === 0 && !line)) return;
      b.style(DUST);
      for (let r = 0; r < R.length; r += Q_ROW) {
        let a = C[Q_NOW] - R[r];
        if (r < set && C[WRAP] > 0 && (T > 0 || a > 0)) a -= Math.floor(a / C[WRAP]) * C[WRAP];
        if (line && a >= 0) drawBlown(b, R[r + 1], R[r + 2], a, cos, sin, row.speed, S.w, S.h, row.floor ?? S.h, S.k, row.dust, R[r + 3], salt);
        if (!(a >= 0 && a < settle)) continue;
        if (!line) drawSkirt(b, R[r + 1], Math.round(R[r + 2]), a, wide, S.k * (0.4 + 0.6 * C[Q_GROUND] * R[r + 3]), row.dust, salt);
        for (let i = 0; i < crumbs.length; i++) {
          const c = crumbs[i], d = way(c[0], c[1], R[r + 1], R[r + 2]);
          if (!(C[REACH] > 0) || d * row.speed < C[REACH]) drawSift(b, c, a - d, row.floor ?? S.h, S.k, row.dust, i, salt);
        }
      }
    },
    /** @param {any} ctx */
    attach(ctx) { held = true; listen(o.events ?? ctx.events); },
    detach() { held = false; due.fill(0); listen(null); cue.fired = null; },
    /** what is planned, or was fired and comes `late`, happens at this tick @param {number} dt @param {any} ctx */
    update(dt, ctx) {
      const t = C[Q_NOW] = ctx.v[CT];
      if (!(dt > 0)) return;
      const end = row.late > 0 ? R.length : set;
      for (let r = 0; r < end; r += Q_ROW) { if (r >= set && due[(r - set) / Q_ROW] === 0) continue; let g = t - R[r]; if (r < set && C[WRAP] > 0) g -= Math.floor(g / C[WRAP] + 1e-9) * C[WRAP]; if (g >= -1e-9 && g < (fresh ? dt + 1e-9 : dt - 1e-9) && (ctx.v[CLOOP] > 0 || t >= R[r] - 1e-9)) { if (r >= set) due[(r - set) / Q_ROW] = 0; tell(r); } }
      fresh = false;
    },
    reset() { C[Q_NOW] = 0; next = 0; fresh = true; due.fill(0); wipe(); for (const f of fields) f.reset(); plan(); },
  };
  one[0] = cue;
  if (o.events) listen(o.events);
  return cue;
}
