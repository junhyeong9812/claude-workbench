// @ts-check
// gfx/air — LIGHT IN THE AIR: what a lamp's beam, or the glow round it, looks like, and what the air of a scene holds.
//
// Problem: a lamp's light laid over the night round it goes wrong in three ways. Added, a little amber over dark blue is a brown grey;
//   as a darker and darker tone of the lamp it is brown or olive, a hue neither has, and hides what stands behind like a board; and a
//   smooth falloff through a palette draws perfect rings.
// Model: a painter's, LIGHT ONE SEES THROUGH. The lamp has two clean light tones, a CORE and a BODY, and never a dark one. Outward it is the same
//   light in fainter steps that cover the ground less and less: opaque tones, few px of them farther out, read as glitter, a long beam of
//   them as a flame. What floats there (clumps of snow, streaks of rain, wisps of mist) and an ordered seam bend the borders between the
//   steps, so a glow is no set of rings. A BEAM has a heart in a fainter mantle, with straight sides. A lit px keeps the light and dark of
//   what is behind it: a tree in the beam is still a tree. Where lamps meet each px belongs to the stronger one, so red and green make no
//   brown. A lamp without a hue of its own lifts the colour behind it. A weak lamp is fainter and smaller, never darker. Bright ground swallows
//   it all (a street lamp at noon shows none). The light lands on surfaces as it always did; this is only the air before the wall, the
//   layers behind and the sky.
//
// THE SCENE SAYS ONCE WHAT ITS AIR HOLDS, and every lamp (addLight point, spot, tube) shows by it:
//   env.air = 'snow'                                       // a row of AIR_KINDS, or one of your own { show, reach, grain, rough, hue }
//   life.add(createEmitted({ go: falling(), row: SNOW }))    // says it for you: what falls (its `air`) and mist hand theirs over (r.fillAir)
//   r.addLight({ ...lamp, scatter: 0.5 })                  // one lamp by its own amount, whatever the air holds
//   buildPalette({ ramps: [NIGHT, ...airRamps(NIGHT, env, { lamps: [LAMP] })] })   // the tones, for a palette made by hand
//
// Used by: the composite (shaders/composite.glsl.js scatterAir, airOver: the same numbers, from AIR_STEPS) · shade.js, the CPU twin ·
//   palette.js airRamps · paint/air.js airGlow (a low sun, a moon, a lamp on a far layer: painted once, stands still).
// Limits: 16 lamps a frame (env.lights.budget). What breaks the light stands still in the world, and a sweeping beam passes through it;
//   for a lamp on a body that carries it (addLight front: a train, a helmet) it rides with the lamp, so it neither boils nor jumps
//   where a loop closes. env.lights.scatter { levels: 0 } is a smooth beam instead, { levels: n } n even tones; both only ADD light.
//
// No GL, no imports, pure numbers: safe in Node.

/**
 * What the air may hold, a row each. show: how much of a lamp's light it shows, 0 … 1 (clean air: none, at no cost) · reach: how far a
 * point's or a tube's glow goes, as a share of the lamp's radius (a beam goes all the way) · grain: px of a clump of what floats there,
 * [across, down, lean]: lean = px it goes to the right for each px down (0; a number alone is round), which rain sets as it falls · rough: px by which it moves an edge
 * (0: nothing floats, the ordered pattern alone) · hue: a hue of the air's own (Oklab degrees) which the ground takes on round the
 * light, as the sea does (none: the ground keeps its own).
 */
export const AIR_KINDS = Object.freeze({
  clean: Object.freeze({ show: 0, reach: 0.3, grain: 8, rough: 2 }),
  dust: Object.freeze({ show: 0.8, reach: 0.32, grain: Object.freeze([10, 7]), rough: 3 }),
  smoke: Object.freeze({ show: 1, reach: 0.36, grain: Object.freeze([15, 10]), rough: 5 }),
  mist: Object.freeze({ show: 0.9, reach: 0.36, grain: Object.freeze([20, 10]), rough: 3 }),
  rain: Object.freeze({ show: 0.6, reach: 0.28, grain: Object.freeze([4, 13, -0.35]), rough: 3 }),
  snow: Object.freeze({ show: 0.8, reach: 0.32, grain: Object.freeze([13, 6]), rough: 4 }),
  spray: Object.freeze({ show: 0.9, reach: 0.36, grain: Object.freeze([13, 7]), rough: 7 }),
  water: Object.freeze({ show: 0.8, reach: 0.36, grain: Object.freeze([24, 9]), rough: 3, hue: 190 }),
});

/**
 * Light in the air as numbers. What counts at a px is the lamp's light there, 1 beside it … 0, times its strength (airPower).
 * halo, beam [no light, full light] of a glow and of a beam · steps [n, n]: how many lie between · dense: how far a full one covers the ground · late: the power
 * its hue follows that with (over 1: later, so the faint steps are the ground, only lighter) · heart: the share of a beam's width that is full · mantle: the strength of the rest · core: where the light
 * has the brighter tone.
 * The two tones, body and core: tone + behind × the lightness of what stands there, at least `least`; past the lamp's own lightness it levels
 * off, `most` of the way to white (a lit wall does not bleach the light) · turn: degrees the body is
 * turned from yellow to orange · deep: Oklab chroma the body of a pale lamp has · seam: px of ordered dither at an edge · power: the strongest a lamp counts for.
 */
export const AIR_STEPS = Object.freeze({
  halo: Object.freeze([0.12, 0.78]), beam: Object.freeze([0.1, 0.72]), steps: Object.freeze([5, 8]), dense: 0.7, late: 1.6, heart: 0.5, mantle: 0.5, core: 0.62,
  tone: Object.freeze([0.45, 0.62]), behind: Object.freeze([0.85, 0.7]), least: Object.freeze([0.69, 0.83]), most: Object.freeze([0.4, 0.6]),
  turn: 6, deep: 0.1, seam: 6, power: 1.1,
});
/** the light at which the last step of a glow and of a beam ends */
export const AIR_LAST = Object.freeze([AIR_STEPS.halo, AIR_STEPS.beam].map((run, k) => run[0] + (0.5 * (run[1] - run[0])) / AIR_STEPS.steps[k]));

const S = AIR_STEPS, DEG = Math.PI / (2 * 90), ROUND = 4 * 90, STEP = Math.log(1.25);
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const luma = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** linear rgb → Oklab, into out @param {ArrayLike<number>} c @param {Float64Array} out */
function toLab(c, out) {
  const r = Math.max(0, c[0]), g = Math.max(0, c[1]), b = Math.max(0, c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s; out[1] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s; out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
}

const LAB = new Float64Array(3);
/**
 * The two tones of a lamp in the air: Oklab a, b of its body, a, b of its core, then how much of a hue it has at all (0 a white, which
 * lifts the colour behind it … 1) and its lightness at full strength.
 * @param {number} r @param {number} g @param {number} b the lamp's colour, linear, at any strength
 * @param {Float32Array | Float64Array} [out] 6 numbers
 */
export function airTones(r, g, b, out = new Float64Array(6)) {
  const top = Math.max(r, g, b, 1e-6);
  LAB[0] = r / top; LAB[1] = g / top; LAB[2] = b / top;
  toLab(LAB, LAB);
  const C = Math.hypot(LAB[1], LAB[2]), h = C < 0.004 ? 240 : (Math.atan2(LAB[2], LAB[1]) / DEG + ROUND) % ROUND;      // (a pure white is a cool one)
  const body = (h > 30 && h < 110 ? Math.max(30, h - S.turn) : h) * DEG, deep = Math.max(C, 0.03 + (S.deep - 0.03) * smooth(0.02, 0.08, C)), core = Math.max(0.95 * C, 0.015);
  out[0] = deep * Math.cos(body); out[1] = deep * Math.sin(body); out[2] = core * Math.cos(h * DEG); out[3] = core * Math.sin(h * DEG);
  out[4] = smooth(0.012, 0.05, C); out[5] = LAB[0];
  return out;
}

/**
 * How strong the air shows a lamp: from the light it adds beside the lamp (linear luminance: colour × intensity × scatter × lights.scatter.gain).
 * Held to steps of a quarter, so a flame that flickers does not turn its whole glow over. @param {number} y
 */
export const airStrength = (y) => (y > 1e-4 ? Math.exp(Math.round(Math.log(7 * y) / STEP) * STEP) : 0);
/** what a lamp's light in the air is multiplied by for its strength: half at .25, one at 1, never over AIR_STEPS.power @param {number} p airStrength() */
export const airPower = (p) => Math.min(S.power, (1.5 * p) / (p + 0.5));

/**
 * Oklab a, b the ground takes on round a light in air with a hue of its own (0, 0: none) → out[at], out[at + 1].
 * @template {{ [i: number]: number }} T @param {number | undefined} hue degrees @param {T} out @param {number} [at] @returns {T}
 */
export function airTint(hue, out, at = 0) {
  const own = typeof hue === 'number' && Number.isFinite(hue);
  out[at] = own ? 0.05 * Math.cos(hue * DEG) : 0; out[at + 1] = own ? 0.05 * Math.sin(hue * DEG) : 0;
  return out;
}

/**
 * One px's light in the air: r, g, b that is only added (levels 0 and n) · of the lamp whose step the px has: strength × light there, its weight (0: none),
 * its tone's a, b, hue, lightness · the strength of that step, 0 … 1, + 1 in the brighter tone.
 */
export const createLitAir = () => new Float64Array(10);

/**
 * Lay one lamp's light over what the px has gathered so far (the CPU twin of composite.glsl.js scatterAir). @param {{ [i: number]: number }} air createLitAir()
 * @param {ArrayLike<number>} tones airTones() @param {number} p airStrength() @param {number} a the lamp's light there, 1 beside it … 0
 * @param {boolean} beam a cone, not a glow @param {number} across 0 the axis of a cone … 1 its side
 * @param {number} [push] 1: what floats there and the ordered seam move the borders between the steps by this factor
 */
export function addAirStep(air, tones, p, a, beam, across, push = 1) {
  if (!(p > 0 && a > 0)) return;
  const at = a * airPower(p) * push, run = beam ? S.beam : S.halo, n = S.steps[beam ? 1 : 0], heart = !beam || across < S.heart * push;
  const s = (Math.floor(Math.min(1, (at - run[0]) / (run[1] - run[0])) * n + 0.5) / n) * (heart ? 1 : S.mantle), there = a * p, v = there * s;
  if (!(s > 0 && v > air[4])) return;                                                          // (where lamps meet each px belongs to the stronger one)
  const core = heart && at > S.core ? 1 : 0;
  air[3] = there; air[4] = v; air[5] = tones[core * 2]; air[6] = tones[core * 2 + 1]; air[7] = tones[4]; air[8] = tones[5]; air[9] = core + s;
}

/**
 * The lit air over a finished px (linear rgb, changed in place): the CPU twin of shaders/composite.glsl.js airOver.
 * @param {{ [i: number]: number }} out @param {ArrayLike<number>} air createLitAir() @param {ArrayLike<number>} [tint] airTint()
 */
export function layLitAir(out, air, tint = NONE) {
  if (!(air[4] > 0)) return;
  LAB[0] = out[0]; LAB[1] = out[1]; LAB[2] = out[2];
  const y = Math.max(0, luma(LAB[0], LAB[1], LAB[2])), shown = air[3] / (air[3] + 0.7 * y * (1 + 4 * y));        // (bright ground swallows it)
  toLab(LAB, LAB);
  let L = LAB[0], A = LAB[1], B = LAB[2];
  const t = air[9] > 1 ? 1 : 0, k = (air[9] - t) * smooth(0.1, 0.5, shown), top = air[8], own = 0.45 - 0.33 * air[7];
  const x = Math.min(1, top / 0.8) * Math.max(S.least[t], S.tone[t] + S.behind[t] * L), room = Math.max(0.01, S.most[t] * (1 - top));
  const lit = Math.max(L, Math.min(0.97, Math.max(L + 0.03, x > top ? top + room * (1 - Math.exp((top - x) / room)) : x)));
  const pale = Math.min(1, (1 - lit) / Math.max(0.02, 1 - top));                             // (no lighter colour is as rich as the lamp's own)
  let a = air[5] * pale + A * own, b = air[6] * pale + B * own;
  if (tint[0] !== 0 || tint[1] !== 0) { a = tint[0] + (a - tint[0]) * k; b = tint[1] + (b - tint[1]) * k; }        // (faint light has the hue of the water it came through)
  // (a step lies between the ground and the lamp's tone, its hue behind its light)
  const h = k ** S.late;
  L += (lit - L) * S.dense * k; A += (a - A) * h; B += (b - B) * h;
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
  out[0] = Math.max(0, 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  out[1] = Math.max(0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  out[2] = Math.max(0, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
const NONE = Object.freeze([0, 0]);

/**
 * Haze (shafts, the glow round a sun) over a linear rgb: the light that is added is as bright as it says, but where it has a colour of its
 * own it keeps it, so a little gold over blue is a dull gold and not the grey between the two. The CPU twin of composite.glsl.js hazeOver.
 * @param {ArrayLike<number>} c what stands behind @param {ArrayLike<number>} l the light, both linear @returns {number[]} the finished colour
 */
export function hazeOver(c, l) {
  const a = luma(l[0], l[1], l[2]), b = luma(c[0], c[1], c[2]);
  if (!(a > 0 && b > 0)) return [c[0] + l[0], c[1] + l[1], c[2] + l[2]];
  const own = smooth(0.1, 0.5, 1 - Math.min(l[0], l[1], l[2]) / Math.max(l[0], l[1], l[2])), w = a / (a + b * (1 - 0.6 * own));
  return [0, 1, 2].map((i) => (a + b) * (c[i] / b + (l[i] / a - c[i] / b) * w));
}

/**
 * The colours a lamp in the air makes over given ones: its faint end, its middle, where it is strong, and its core. What a palette needs (palette.js
 * airRamps); the steps between snap to the nearest.
 * @param {ReadonlyArray<ArrayLike<number>>} behind linear rgb @param {ArrayLike<number>} color the lamp's, linear, × its intensity × scatter × lights.scatter.gain
 * @param {number} [hue] the air's own @returns {number[][][]} four lists as long as `behind`, linear rgb
 */
export function stepsOver(behind, color, hue) {
  const tones = airTones(color[0], color[1], color[2]), p = airStrength(luma(color[0], color[1], color[2])), tint = airTint(hue, [0, 0]);
  return [0.25, 0.55, 0.85, 2].map((s) => behind.map((c) => {
    const out = [c[0], c[1], c[2]], air = createLitAir(), at = s > 1 ? 2 : 0;
    air[3] = p * Math.min(1, (S.halo[0] + Math.min(1, s) * (S.halo[1] - S.halo[0])) / airPower(p)); air[4] = 1;
    air[5] = tones[at]; air[6] = tones[at + 1]; air[7] = tones[4]; air[8] = tones[5]; air[9] = s;
    layLitAir(out, air, tint);
    return out;
  }));
}

let told = '';
/**
 * The row a scene's `air` names. @param {any} air a name of AIR_KINDS, a row of your own (what it leaves out is dust's), or nothing: null
 * @returns {{ show?: number, reach?: number, grain?: number | ReadonlyArray<number>, rough?: number, hue?: number } | null}
 */
export function airRow(air) {
  if (!air || typeof air === 'object') return air || null;
  if (Object.hasOwn(AIR_KINDS, air)) return /** @type {any} */ (AIR_KINDS)[air];
  if (told !== air) { told = air; console.warn(`[air] no such air: '${air}'. A scene's air holds one of ${Object.keys(AIR_KINDS).join(', ')}, or a row { show, reach, grain, rough, hue }.`); }
  return null;
}
