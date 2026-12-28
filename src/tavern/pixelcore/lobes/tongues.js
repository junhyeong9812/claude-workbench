// @ts-check
// lobes/tongues — a look for rise (lobes/rise.js) that brings a body of its own: IT BURNS. One body of tongues on a foot of any shape: a hearth, a torch, a candle,
// a row of burners, a hedge or an eave on fire, the mouth of a kiln, a ring of fire. Small flames and long ones, lit, fed, spreading and put out.
//
//   const fire = life.add(createLobes({ moves: rise({ from: [300, 240], w: 34, len: 40 }), look: tongues(), colors: EMBER }));      // colours cool (rim) to hot (heart)
//   life.add(createLobes({ moves: rise({ from: [[80, 200], [140, 170], [210, 168]], len: 22, along: (u, t) => clamp01(2 * t - 5 * u) }), look: tongues(), colors: EMBER }));   // it spreads
//   life.add(createLobes({ moves: rise({ from: [x, y], w: 5, len: 9, size: 5, sway: 0.3 }), look: tongues({ tear: 0 }), colors: BLUES }));                                     // a gas flame
//   torch.moveTo(hand.x, hand.y);   fire.level = 0.3;                                                          // carried; dying down
//
// tongues({ ... })
//   tones     the heat 0 … 1 at which each colour begins · tear .5   how much of them tears off; 0 a calm flame that only breathes
//   bed       (u) => px the foot lies over its row, u 0 … 1 from the left: logs, a hedge, a broken wall · taper .5   how much lower it is toward its ends (0 level)
//   sparks 0  embers in the air at a time
//   light     { radius (len + w, 24 to 90), intensity .7, gi .3, color, y, breath 0 } or null. breath .04: it swells and sinks slowly by that share, and the bands
//             of its light on the walls move with it · emis 150   glow byte of the hottest tone (the coolest has .55 of it) · hz 10
// Of rise it takes: from [x, y] the middle of its foot, or [[x, y], …] a line it burns along (a slope, an arch, a coil; its first point is where moveTo holds it),
//   or what moves · w 24 px of foot · len 30 the tallest tongue · size px from tongue to tongue (len / 4, 3 to 11, at least three on the foot) · speed px/s they climb
//   (1.5 len) · sway px they bend (a third of `size`, 3.5 at most) · level how hard it burns, 0 out … 1.5 · along (u, t) the share of it at each place of the foot ·
//   drift .8: carried along it streams back, by so much of the way its foot has come (0: stiff).
//   Of every way: wind .45 the share of the wind they go with, push, z, front, plane, seed, unit.
//
// WHICH ONE. This for a fire the eye rests on: flat tones, a clear outline, whole px. A flame that shoots out of a nozzle: look points. Fire that eats
// through things and is put out by water: createMatter. Its smoke: another createLobes over it, or air() over a big one. The flame in a lamp: createLamp has it.
// HOW IT MOVES. Every tongue climbs by whole px, bends as it goes, narrows, and tears: the tip flies on alone and shrinks, the rest starts to grow again. Bends and
// bulges climb at the same pace, so nothing boils. Tongues that overlap are hotter, and the heat is cut into one flat tone a colour. The wind that has blown since a
// px left the foot carries it aside: a gust runs up the flames as a wave. Opaque px in your colours, whatever light falls on them. They glow (bloom) but give the
// global light nothing, or every wall would flicker; one steady lamp stands for their light, a line of light when the foot is long.
//
// HANDS OUT  level · now · burning · moveTo(x, y) · covers(x, y) 0 no flame … 1 its heart · at(u, out).
// LOOPS   Closed form: at T it is what it was at 0 (`along` must come round too), and a jump to t shows what playing there does. In a game it comes round after 24 s;
// there it remembers 5 s of wind. COST .06 ms a step for 34 x 40 px, .25 for a line of 200 px; between them only the kept runs are drawn.

import { takes } from '../core/options.js';
import { hash2 } from '../core/rng.js';
import { hexToLinear } from '../core/math.js';
import { stepRate } from '../core/period.js';
import { makeStyle } from '../gfx/batch.js';
import { Z } from '../gfx/depth.js';
import { instSeed, onPlane, CT, CLOOP } from '../live/core.js';
import { FEEL, F_X, F_Y, F_LATE, F_A, F_OUT, cueGlow } from '../live/cue.js';
import { TAU, airOf, amount, clamp, heldBy, meterOf, noUse, wakeOf } from './shared.js';

/** @typedef {import('../live/core.js').LiveCtx} LiveCtx */

const OPTIONS = takes('tongues', 'tones bed taper tear sparks light emis hz');

/** a flame px is its colour, whatever light falls on it */
const FIXED = { unlit: true };
/** steps after which a fire outside a loop comes round; steps of wind it remembers */
const ROUND = 288, MEMORY = 64;
/** floats of a tongue: x, row of its foot (from the kit's place), 0..1 along the foot, height as a share of h, half width px, cycles in a round, where
 *  in its cycle it begins, where its bend and its bulge do, 1 if its tip flies on when it tears */
const TF = 10;
/** floats of an ember's flight: first step, steps, x and row it starts from, share of h it climbs, where its waver begins */
const EF = 6;

/**
 * It burns: a look for rise (the header has every option, and what to take instead).
 * @param {{ tones?: ArrayLike<number>, bed?: ((u: number) => number) | null, taper?: number, tear?: number, sparks?: number,
 *   light?: null | { radius?: number, intensity?: number, gi?: number, color?: ArrayLike<number>, breath?: number, y?: number }, emis?: number, hz?: number }} [o]
 */
export const tongues = (o = {}) => { OPTIONS(o); return { ...o, name: 'tongues', rises: burn, check: OPTIONS }; };

/** @param {any} m what rise was given @param {any} o @param {import('./shared.js').Common} q */
function burn(m, o, q) {
  OPTIONS(o); noUse('tongues', m, `to dir spread bend beats grow dens${typeof m.drift === 'number' ? '' : ' drift'}`); noUse('tongues', q, 'edge inside foot sun');
  if (q.colors.length < 2) throw new Error('tongues: needs `colors`, two or more palette colours from cool (the rim) to hot (the heart)');
  const S = q.S, line = m.from?.[0]?.length ? m.from : null, src = heldBy(line ? line[0] : m.from, 'tongues'), ox = Math.round(src.at0[0]), oy = Math.round(src.at0[1]), comes = amount(m.level);
  if (line && line.length < 2) throw new Error('tongues: a line to burn along needs two points or more');
  // ---- the foot, from the kit's own place, so that it can be carried: points, and how far along it each lies
  const w = Math.max(1, Math.round(m.w ?? S.px(24))), /** @type {number[][]} */ pts = [], /** @type {number[]} */ far = [0];
  if (line) for (const p of line) pts.push([p[0] - ox, p[1] - oy]); else for (let i = 0; i <= w; i++) pts.push([i - (w >> 1), -Math.round(o.bed ? o.bed(i / w) : 0)]);
  for (let i = 1; i < pts.length; i++) far.push(far[i - 1] + (line ? Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) : 1));
  const L = Math.max(1, far[far.length - 1]);
  const placeAt = (/** @type {number} */ u, /** @type {0 | 1} */ a) => { let i = 1; while (i + 1 < pts.length && far[i] < u * L) i++; return pts[i - 1][a] + (pts[i][a] - pts[i - 1][a]) * clamp((u * L - far[i - 1]) / Math.max(1e-6, far[i] - far[i - 1]), 0, 1); };
  const h = Math.max(4, m.len ?? S.px(30)), cell = Math.max(2.5, m.size ?? clamp(Math.min(h * 0.27, L / 3), 3.4, S.len(11))), hz0 = clamp(o.hz ?? 10, 1, 60), tear = clamp(o.tear ?? 0.5, 0, 1), calm = tear <= 0.02;
  const bends = Math.min(3 * S.k + 0.5, cell * 0.34), amp = m.sway ?? bends, lean = q.wind ?? 0.45, taper = clamp(o.taper ?? 0.5, 0, 1), rise = m.speed ?? h * 1.5, C = q.colors, nc = C.length, seed = instSeed(ox, oy, q.seed ?? 0), along = m.along ?? null, sparks = Math.max(0, Math.round(o.sparks ?? 0));

  // ---- the tongues: big ones side by side, a small one between every two
  const n = Math.max(1, Math.round(L / cell)), all = n > 1 ? 2 * n : 1, J = new Float32Array(all * TF);
  for (let j = 0; j < all; j++) {
    const big = j < n, i = big ? j : j - n, r = (/** @type {number} */ k) => hash2(j, k, seed), u = n > 1 ? clamp((i + (big ? 0.5 : 1) + (r(1) - 0.5) * (calm ? 0 : 0.7)) / n, 0.5 / L, 1 - 0.5 / L) : 0.5;
    const end = clamp((Math.min(u, 1 - u) * L) / Math.max(1, 0.5 * Math.min(L, 1.5 * h)), 0, 1), dome = 1 - taper * 1.1 * (1 - Math.sin((end * Math.PI) / 2));
    J.set([placeAt(u, 0), Math.round(placeAt(u, 1)), u, n === 1 ? 1 : dome * (big ? 0.78 + 0.34 * r(2) : 0.4 + 0.28 * r(2)), cell * (n === 1 ? 0.5 : big ? 0.72 + 0.3 * r(3) : 0.48 + 0.2 * r(3)), 1, r(4), r(5), r(6), big || r(9) < 0.4 ? 1 : 0], j * TF);
  }
  // the grid the heat is worked out on: from the kit's place, wide enough for a flame that leans
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const drag = clamp(m.drift ?? 0.8, 0, 1), wake = wakeOf(src.path, S.px(40));
  const reach = Math.ceil(h * (calm ? 1.7 : 1.9 + 0.7 * tear)) + 2, side = Math.ceil(cell + 3 * (amp / bends) * S.k + h * Math.max(drag > 0 ? 1.1 : 0, Math.min(1.2, 2 * lean))) + 2, gx = Math.floor(x0) - side, gw = Math.ceil(x1) + side - gx, gy = Math.floor(y0) - reach, gh = Math.ceil(y1) - gy + 1;
  /** the first row under the flames in each column: past the ends that of the end */
  const FOOT = new Int32Array(gw).fill(-1e6);
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], m = Math.max(1, Math.ceil(2 * Math.abs(b[0] - a[0]))); for (let k = 0; k <= m; k++) { const c = clamp(Math.floor(a[0] + ((b[0] - a[0]) * k) / m) - gx, 0, gw - 1), y = Math.round(a[1] + ((b[1] - a[1]) * k) / m); if (y > FOOT[c]) FOOT[c] = y; } }
  for (let c = 1; c < gw; c++) if (FOOT[c] < -9e5) FOOT[c] = FOOT[c - 1];
  for (let c = gw - 2; c >= 0; c--) if (FOOT[c] < -9e5) FOOT[c] = FOOT[c + 1];

  // ---- the clock and the wind it has felt
  let N = ROUND, HZ = hz0, climb = 1, held = -1, loopT = -1, tick = 0, air = /** @type {any} */ (null), AIR = new Float64Array(MEMORY);
  /** second of the scene · strength on show · px the wind has blown · what a cue makes of it (in slots: a float handed to a call is a heap number) */
  const V = new Float64Array([0, -1, 0, 1]), WO = new Float32Array(2);
  function build(/** @type {LiveCtx} */ ctx) {
    loopT = Math.max(0, ctx.v[CLOOP]); air = airOf(q.push, ctx.wind, !!q.plane, S.k); held = -1; tick = 0;
    HZ = stepRate(hz0, loopT); N = loopT > 0 ? Math.max(2, Math.round(loopT * HZ)) : ROUND; if (loopT > 0) HZ = N / loopT; climb = Math.max(1, Math.round(rise / HZ));
    for (let j = 0; j < J.length; j += TF) J[j + 5] = Math.max(1, Math.round(N / (calm ? HZ * (0.7 + 0.8 * hash2(j, 7, seed)) : Math.max(3, (J[j + 3] * h * (0.35 + 0.45 * tear)) / climb + 1 + 2 * hash2(j, 7, seed)))));
    kindle();
    AIR = new Float64Array(loopT > 0 ? N + 1 : MEMORY);
    if (loopT > 0 && air) { const was = air.time; for (let k = 0; k < N; k++) { air.time = k / HZ; blow(); AIR[k + 1] = AIR[k] + V[2]; } air.time = was; }
  }
  /** px the wind blows in one step in the middle of the fire, into V[2] */
  const blow = () => { air.sample(kit.x + (x0 + x1) / 2, kit.y + y0 - h * 0.5, WO); V[2] = WO[0] / HZ; };
  /** px each row over the foot has been blown aside, since its px left the foot */
  const SH = new Float32Array(reach + 2), COME = new Float32Array(reach + 2);
  /** … and how far back it hangs from a foot that has moved on; not flatter than 48 degrees */
  function trails(/** @type {number} */ k) {
    wake.Q[2] = 1 / (climb * HZ); wake.Q[3] = k / HZ; wake.Q[4] = loopT;
    if (!wake.rows(COME, SH.length, 0)) return;
    const most = h * 1.1;
    for (let r = 0; r < SH.length; r++) { const top = Math.min(most, 1.1 * (r + 1)), d = drag * COME[r], s = SH[r] - (d > top ? top : d < -top ? -top : d); SH[r] = s > most ? most : s < -most ? -most : s; }
  }
  function carried(/** @type {number} */ k) {
    const m = AIR.length;
    for (let r = 0; r < SH.length; r++) {
      const back = k - r / climb, i = Math.floor(back), f = back - i;
      let was = 0, now = 0;
      if (loopT > 0) { const turns = Math.floor(i / N), a = i - turns * N; was = turns * AIR[N] + AIR[a] + (AIR[a + 1] - AIR[a]) * f; now = AIR[k]; }
      else { const a = ((Math.max(tick - m + 2, i) % m) + m) % m, b = i >= tick ? a : (a + 1) % m; was = AIR[a] + (AIR[b] - AIR[a]) * f; now = AIR[tick % m]; }
      const d = lean * (now - was), most = h * 1.1; SH[r] = d > most ? most : d < -most ? -most : d;
    }
  }

  // ---- a step of it: how cold each px still is (0 .. 1), the hottest tongue there, then the tones
  const heatAt = o.tones ?? Array.from(C, (_, i) => (i === 0 ? 0.03 : 0.16 + 0.68 * (i / (nc - 1)))), COLD = new Float32Array(gw * gh), PEAK = new Float32Array(gw * gh), T = new Uint8Array(gw * gh), first = new Int32Array(nc + 2);
  let runs = new Int16Array(3 * 256), rows = new Int16Array(4 * 256), count = 0;
  /** what lick() draws: from and to, px over the foot (from > 0: a tip that has torn off), px to each side, how hot 0..1 */
  const LK = new Float64Array(4);
  function lick(/** @type {number} */ j, /** @type {number} */ k) {
    const yb = LK[0], yt = LK[1], half = LK[2], hot = LK[3], X = J[j], base = J[j + 1], len = Math.max(1, yt - yb), way = climb * N, l1 = way / Math.max(1, Math.round(way / (h * 0.95))), l2 = way / Math.max(1, Math.round(way / (h * 0.55))), up = (climb * k) % way;
    const loose = yb > 0, belly = loose ? 0.36 : 0.24, bottom = gy + gh - 1;
    for (let r = loose ? Math.floor(yb) : base - bottom, e = Math.min(Math.ceil(yt), base - gy); r < e; r++) {
      const y = r < 0 ? 0 : r + 0.5, t = (y - yb) / len;
      if (t >= 1 || t < 0) continue;
      const q = t < belly ? 0 : (t - belly) / (1 - belly), low = t < belly ? t / belly : 1;
      const wide = half * (1 + (calm ? 0.08 : 0.2) * Math.sin(TAU * ((y - up) / l2 + J[j + 8]))) * (t >= belly ? (1 - q ** 1.25) ** 1.15 : loose ? Math.sqrt(low * (2 - low)) : 0.72 + 0.28 * Math.sin((low * Math.PI) / 2));
      if (wide < 0.35) continue;
      const cx = X + amp * Math.min(1, y / (0.45 * h)) * Math.sin(TAU * ((y - up) / l1 + J[j + 7])) + SH[y | 0], row = (base - 1 - r - gy) * gw, below = base - 1 - r, warm = hot * (loose ? 1 - 0.5 * t : (0.82 + 0.18 * Math.min(1, low * 1.5)) * (1 - 0.72 * t));
      for (let c = Math.max(0, Math.ceil(cx - wide - 0.5) - gx), z = Math.min(gw - 1, Math.floor(cx + wide - 0.5) - gx); c <= z; c++) {
        if (below >= FOOT[c]) continue;
        const a = Math.abs(c + gx + 0.5 - cx) / wide, v = (1 - a * Math.sqrt(a)) * warm, i = row + c;
        if (v <= 0) continue;
        COLD[i] *= 1 - v; if (v > PEAK[i]) PEAK[i] = v;
      }
    }
  }
  function cast(/** @type {number} */ k) {
    const t = V[0] = k / HZ, s = Math.max(0, comes.at ? (kit.level > 0 ? comes.at(t, loopT) : 0) : kit.level) * V[3];
    V[1] = kit.level; kit.now = s; COLD.fill(1); PEAK.fill(0); T.fill(0); count = 0;
    if (air) carried(k); else SH.fill(0);
    if (drag > 0) trails(k);
    let burns = 0;
    for (let j = 0; j < J.length; j += TF) {
      const sj = along === null ? s : s * along(J[j + 2], t);
      if (!(sj > 0.03)) continue;
      burns += (sj < 1.2 ? sj : 1.2) / all;
      const tall = J[j + 3] * h * (sj < 1 ? 0.25 + 0.75 * sj : 1 + 0.4 * Math.min(1, sj - 1)), half = J[j + 4] * Math.min(1.25, 0.42 + 0.58 * sj), P = N / J[j + 5], u = (k + J[j + 6] * P) % P;
      LK[0] = 0; LK[2] = half; LK[3] = 1;
      if (calm) { LK[1] = tall * (0.94 + 0.06 * Math.sin((TAU * u) / P)); lick(j, k); continue; }
      // it grows by `climb` px a step from what the last tear left; what tore off flies on for `fly` steps
      const a = Math.floor(u), low = tall * (0.65 - 0.45 * tear), top = low + Math.min(tall - low, climb * a), fly = Math.max(2, Math.ceil(((0.3 + 0.5 * tear) * tall) / climb));
      LK[1] = top; LK[2] = half * Math.min(1.25, ((0.75 * tall) / Math.max(1, top)) ** 0.3); lick(j, k);
      if (a < fly && J[j + 9] === 1) { const f = 1 - a / fly, head = tall + climb * (a + 1); LK[0] = head - Math.max(1.5, (tall - low) * 0.62 * f); LK[1] = head; LK[2] = Math.max(0.7, half * 0.46 * f); LK[3] = 0.3 + 0.35 * f; lick(j, k); }
    }
    kit.burning = burns;
    for (let i = 0; i < gw * gh; i++) {
      if (PEAK[i] === 0) continue;
      const q = 0.45 * PEAK[i] + 0.55 * (1 - COLD[i]);
      if (q < heatAt[0]) continue;
      let c = 0; while (c + 1 < nc && q >= heatAt[c + 1]) c++;
      T[i] = c + 1;
    }
    // no px alone: one hotter or cooler than all four round it joins the nearest of them
    for (let y = 1; y + 1 < gh; y++) for (let i = y * gw + 1, e = i + gw - 2; i < e; i++) {
      const c = T[i], a = T[i - 1], b = T[i + 1], u = T[i - gw], d = T[i + gw];
      if (c === a || c === b || c === u || c === d) continue;
      const lo = Math.min(a, b, u, d), hi = Math.max(a, b, u, d);
      if (c > hi) T[i] = hi; else if (c < lo) T[i] = lo;
    }
    if (EMB.length > 0) embers(k);
    // runs of one tone in a row, then sorted by tone
    let m = 0;
    first.fill(0);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const c = T[y * gw + x];
      if (c === 0) continue;
      const from = x; while (x + 1 < gw && T[y * gw + x + 1] === c) x++;
      if ((m + 1) * 4 > rows.length) { const g = new Int16Array(rows.length * 2); g.set(rows); rows = g; }
      rows[m * 4] = c - 1; rows[m * 4 + 1] = from + gx; rows[m * 4 + 2] = y + gy; rows[m * 4 + 3] = x - from + 1; m++; first[c + 1]++;
    }
    for (let c = 2; c < first.length; c++) first[c] += first[c - 1];
    if (runs.length < m * 3) runs = new Int16Array(rows.length);
    for (let i = 0; i < m * 4; i += 4) { const d = first[rows[i] + 1]++ * 3; runs[d] = rows[i + 1]; runs[d + 1] = rows[i + 2]; runs[d + 2] = rows[i + 3]; }
    count = m;
  }
  /** embers: each climbs past the tips, slower as it cools, wavers and goes out; then the next one starts elsewhere */
  let EMB = new Float32Array(0);
  function kindle() {
    const /** @type {number[]} */ rows = [];
    for (let i = 0; i < sparks; i++) {
      const m = Math.max(1, Math.round(N / (HZ * (0.9 + 0.8 * hash2(i, 20, seed))))), from = Math.floor(hash2(i, 21, seed) * N);
      for (let c = 0; c < m; c++) { const z = i * 256 + c, u = 0.08 + 0.84 * hash2(z, 22, seed); rows.push((from + Math.floor((c * N) / m)) % N, N / m, placeAt(u, 0), placeAt(u, 1), 1.1 + 0.5 * hash2(z, 24, seed), hash2(z, 25, seed)); }
    }
    EMB = Float32Array.from(rows);
  }
  function embers(/** @type {number} */ k) {
    const s = Math.min(1, comes.at ? kit.now : V[1]);
    for (let i = 0; i < EMB.length; i += EF) {
      const a = (((k - EMB[i]) % N) + N) % N / EMB[i + 1];
      if (a >= 1 || EMB[i + 5] > s) continue;
      const y = h * (0.35 + EMB[i + 4] * a * (1.5 - 0.5 * a)), r = Math.round(EMB[i + 3] - 1 - y) - gy, q = Math.floor(EMB[i + 2] + SH[Math.min(SH.length - 1, y | 0)] + 2.2 * S.k * Math.sin(TAU * (a * 1.4 + EMB[i + 5]))) - gx;
      if (r < 0 || r >= gh || q < 0 || q >= gw || T[r * gw + q] !== 0) continue;
      T[r * gw + q] = 1 + Math.max(0, Math.round((nc - 1) * 0.85 * (1 - a)));
    }
  }

  // ---- drawing, and the one lamp
  const emis = o.emis ?? 150, styles = Array.from(C, (_, i) => makeStyle({ z: q.z ?? Z.PROP - 0.01, occ: 0, emis: Math.round(emis * (0.55 + (0.45 * i) / (nc - 1))), emisGI: 0, shade: 'flat', outline: null, mat: FIXED }));
  const ql = o.light === null ? null : o.light ?? {}, tint = Array.from(hexToLinear(C[Math.round((nc - 1) * 0.6)])), full = Math.max(...tint, 1e-3), a = pts[0], b = pts[pts.length - 1], wide = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const radius = ql ? ql.radius ?? clamp(Math.round(h + Math.min(L, h)), S.px(24), S.px(90)) : 0, up = ql ? ql.y ?? Math.round(h * 0.45) : 0, tube = wide > 0.8 * radius;
  const LAMP = ql ? { kind: tube ? 'tube' : 'point', x: 0, y: 0, x0: 0, y0: 0, x1: 0, y1: 0, color: ql.color ?? tint.map((v) => v / full), radius, intensity: 0, gi: ql.gi ?? 0.3, name: 'tongues' } : null, out = [0, 0];
  /** @type {any} */
  const kit = {
    kind: 'rise', bounds: new Float32Array([ox + gx, oy + gy, gw, gh]), count: all, stat: new Float32Array(2), reactive: false, always: true, x: ox, y: oy, lit: !!LAMP, burning: 0, /** what a cue does to it, when nobody says otherwise */ answers: ['light', null],
    /** Put it elsewhere: (x, y) is the middle of its foot, or the first point of its line. @param {number} x @param {number} y */
    moveTo(x, y) { kit.x = x; kit.y = y; kit.bounds[0] = Math.round(x) + gx; kit.bounds[1] = Math.round(y) + gy; },
    /** How hot it is at this px now, 0 no flame … 1 its heart. @param {number} x @param {number} y */
    covers(x, y) { const c = Math.floor(x) - Math.round(kit.x) - gx, r = Math.floor(y) - Math.round(kit.y) - gy; return c >= 0 && r >= 0 && c < gw && r < gh ? T[r * gw + c] / nc : 0; },
    /** the middle of it, share u of the way from its foot to its tips @param {number} u @param {any} p */
    at(u, p) { p[0] = kit.x + (x0 + x1) / 2 + SH[clamp(Math.round(u * h), 0, SH.length - 1)]; p[1] = kit.y + (y0 + y1) / 2 - u * h; },
    /** @param {number} _dt @param {LiveCtx} ctx */
    update(_dt, ctx) {
      if (loopT < 0 || Math.max(0, ctx.v[CLOOP]) !== loopT || (q.push ?? ctx.wind) !== (air ? air.src : ctx.wind)) build(ctx);
      const t = ctx.v[CT];
      if (comes.now) kit.level = comes.now(t);
      if (src.path) { src.path(t, out); kit.moveTo(out[0], out[1]); }
      wake.Q[0] = kit.x; wake.Q[1] = kit.y; wake.put();
      const k = Math.floor((loopT > 0 ? t - Math.floor(t / loopT) * loopT : t) * HZ + 1e-6);
      if (k === held && kit.level === V[1]) { kit.stat[0] = 0; return; }
      if (k !== held && loopT === 0 && air) { const m = AIR.length; blow(); const was = AIR[tick % m]; for (let i = Math.max(tick, k - m); i < k; i++) AIR[(i + 1) % m] = was + V[2]; tick = k; AIR[tick % m] = was + V[2]; }
      if (ctx.cues && ctx.cues.length) {                          // something happens (live/cue.js): read at this step's own time, so that a jump shows the same
        FEEL[F_X] = kit.x; FEEL[F_Y] = kit.y; FEEL[F_LATE] = (loopT > 0 ? t - Math.floor(t / loopT) * loopT : t) - k / HZ; FEEL[F_A] = 0.7; cueGlow(ctx.cues);
        V[3] = Math.max(0.12, 1 + (FEEL[F_OUT] - 1) * (kit.hears ?? 1));
      }
      held = k; cast(k); kit.stat[0] = 1;
    },
    /** @param {any} g r.batch @param {LiveCtx} _ctx @param {0|1} [pass] */
    draw(g, _ctx, pass = 0) {
      if (pass !== ((q.front ?? 0) >= 0.5 ? 1 : 0) || count === 0) return;
      const x = Math.round(kit.x), y = Math.round(kit.y);
      for (let c = 0, i = 0; c < nc; c++) {
        const e = first[c + 1] * 3;                            // (after the sort: where tone c ends)
        if (i < e) g.style(styles[c]);
        for (; i < e; i += 3) g.rect(x + runs[i], y + runs[i + 1], runs[i + 2], 1, C[c]);
      }
    },
    /** One steady lamp over the foot; its breath, if any, goes in steps. @param {any} r */
    lights(r) {
      if (!LAMP || kit.burning <= 0.02 || (kit.plane && kit.plane.behind)) return 0;
      const x = Math.round(kit.x), y = Math.round(kit.y) - up, w1 = TAU / N, wave = 0.6 * Math.sin(held * w1 * Math.max(1, Math.round(N / (HZ * 2.8))) + seed % 7) + 0.4 * Math.sin(held * w1 * Math.max(1, Math.round(N / (HZ * 1.7))) + 2);
      LAMP.intensity = (ql?.intensity ?? 0.7) * (Math.round(kit.burning * 16) / 16) * (1 + (ql?.breath ?? 0) * Math.round(wave * 2) / 2);
      if (tube) { LAMP.x0 = x + a[0]; LAMP.y0 = y + a[1]; LAMP.x1 = x + b[0]; LAMP.y1 = y + b[1]; } else { LAMP.x = x + Math.round((x0 + x1) / 2); LAMP.y = y + Math.round((y0 + y1) / 2); }
      r.addLight(LAMP);
      return 1;
    },
    reset() { held = -1; loopT = -1; wake.reset(); kit.level = comes.start; kit.now = 0; count = 0; kit.burning = 0; T.fill(0); },
  };
  meterOf(kit, comes.start);
  return onPlane(kit, q.plane, ox, oy);
}
