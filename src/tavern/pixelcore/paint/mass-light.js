// @ts-check
// paint/mass-light — MANY SMALL MARKS LIT AS ONE MASS: leaves, polyps, scales, shingles. Each mark alone would get a
// tone at random, and the whole reads as a printed pattern. Here a mark takes its tone from its place among the others:
// light where the mass faces the key, darker inside and underneath, in clumps that stand off each other.
//
//   growPaint(L, hedge, { leafRamp: LEAF });                                   // paint/grow.js: deep enough, so by itself
//   createGrowth(plant, { ...LOOK, mass: { light: [-0.5, -1], clump: 18 } });  // live/growth.js: by hand, at every age
//
// WHEN. A plant is lit so BY ITSELF when its leaves make a body: 12 % of them or more have foliage all round them, 9 px
// deep (massDepth). A hedge has 70 %, a crown 75 %, a garland 24 px thick 16 to 31 %; a vine, a fern, a runner or a tree
// with a leaf every 5 px has 9 % at most and is painted leaf by leaf. `mass: true` or a row of options, and `mass: false`,
// decide by hand.
//
// THE OPTIONS (`mass: true` = all defaults; lengths are px as at 640 × 360)
//   light [-0.5, -1]  the way toward the key, as in crownMass
//   clump 18          px across one clump: about four leaves. Larger for a large crown (24), smaller for tiny leaves (12)
//   whole 0.45        0..1: how much the form as a whole turns from light to dark, beside its clumps. 0: clumps only, for
//                     a wall that is covered from end to end
//   lit 2, dark 3     ramp steps the lightest and the darkest marks lie from the middle of the ramp, never past its ends
//                     (a ramp of 7 or 8 shows it best, one of 5 has two each way). The normals turn with the mass, so a
//                     strong key adds to it: where the caps burn out give lit 1, where hollows go black dark 2
//
// HOW. Clumps are balls set on the marks themselves, so they follow a garland and never hang in the air; a mark is lit
// by its place on the ball in front, and dark in the hollow between two. What lies between a mark and the light (up to
// one and a half clumps away) takes its light. The result is levelled by the grown mass: the middle mark keeps the
// middle tone and a few reach the ends, whatever the density. Where marks are thin there is no mass: they stay near
// the middle tone.
// WHILE IT GROWS the marks that come later darken those they cover: every mark has the moments at which it loses a step
// (`dim`), so that the picture at an age is a function of that age, and nothing changes all at once.
//
// COST: once, when the plant is compiled (3400 leaves: about 55 ms). LIMIT: one light, one plane: it knows nothing of a
// wall that shades the plant, nor of another plant's leaves.

import { hash2 } from '../core/rng.js';
import { scaleOf } from '../core/scale.js';

/** how much of a mark's light comes from its place on the clump; the rest from what lies between it and the key */
const BALL = 0.6, AIR = (1 - BALL) * 2, THICK = 1.4;
/** the share of the marks below the middle tone (lit ones lie on top and hide some of them), and those that reach the ends */
const MID = 0.64, HIGH = 0.95, LOW = 0.07, SPREAD = 0.5;
/** marks per area from which on it is a mass, and at which it is a full one */
const THIN = 0.12, FULL = 0.45;
const NEVER = 1e9;

/** from this share of marks deep in the heap on, a heap is a body with a lit and a shaded side (thin growth has 0.09 at most, a garland 0.16) */
export const BODY = 0.12;
/**
 * How much of a heap of marks is a body: the share of them, 0..1, that have others all round, half a clump deep.
 * @param {{ x: Float32Array, y: Float32Array, area: Float32Array, period?: number }} marks @param {{ clump?: number, unit?: any }} [o]
 */
export function massDepth(marks, o = {}) {
  const { x, y, area } = marks, n = x.length, P = marks.period ?? 0, R = Math.max(2, (o.clump ?? scaleOf(o.unit).px(18)) / 2);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < n; k++) { x0 = Math.min(x0, x[k]); y0 = Math.min(y0, y[k]); x1 = Math.max(x1, x[k]); y1 = Math.max(y1, y[k]); }
  if (!n) return 0;
  // the area covered in cells of R px, with an empty cell all round (a heap that repeats goes on past its ends)
  const turn = P ? Math.max(3, Math.floor(P / R)) : 0, w = P ? turn : Math.floor((x1 - x0) / R) + 3, cw = P ? P / turn : R, h = Math.floor((y1 - y0) / R) + 3, cover = new Float32Array(w * h);
  const col = (/** @type {number} */ k) => { const c = Math.floor((x[k] - x0) / cw); return P ? ((c % w) + w) % w : c + 1; }, row = (/** @type {number} */ k) => Math.floor((y[k] - y0) / R) + 1;
  for (let k = 0; k < n; k++) cover[row(k) * w + col(k)] += area[k] / (cw * R);
  let deep = 0;
  for (let k = 0; k < n; k++) {
    let all = true;
    for (let j = row(k) - 1, e = j + 2; j <= e && all; j++) for (let i = -1; i <= 1 && all; i++) all = cover[j * w + (P ? (col(k) + i + w) % w : col(k) + i)] >= 0.35;
    if (all) deep++;
  }
  return deep / n;
}

/**
 * @param {{ x: Float32Array, y: Float32Array, area: Float32Array, at: Float32Array, late?: number, period?: number, lap?: number }} marks
 *   the middle of each mark, the px it covers, when it is there (any unit) · late: a mark follows what covers it within this
 *   time, each after a delay of its own (0) · period px, lap: it repeats along x, that much later
 * @param {{ light?: number[], clump?: number, whole?: number, lit?: number, dark?: number, seed?: number, unit?: any }} [o]
 * @returns {{ tone: Int8Array, steps: number, dim: Float32Array, nx: Float32Array, ny: Float32Array, order: Int32Array, rank: Int32Array }}
 *   tone: ramp steps from the middle when nothing covers it · dim[k * steps ..]: when mark k loses a step, in order ·
 *   nx, ny: which way the mass faces there · order: back (dark) to front (light), rank: the place of k in it
 */
export function massLight(marks, o = {}) {
  const { x, y, area, at } = marks, n = x.length, P = marks.period ?? 0, lap = marks.lap ?? 0, late = marks.late ?? 0, seed = o.seed ?? 0;
  const l = o.light ?? [-0.5, -1], ln = Math.hypot(l[0], l[1]) || 1, lx = l[0] / ln, ly = l[1] / ln;
  const R = Math.max(2, (o.clump ?? scaleOf(o.unit).px(18)) / 2), reach = R * 3, unit = (reach * reach) / 3, lit = o.lit ?? 2, dark = o.dark ?? 3, steps = Math.max(1, lit + dark);
  const whole = ((o.whole ?? 0.45) * 1.3) / (Math.abs(lx) + Math.abs(ly));

  // ---- cells as wide as a mark can see, so that all it sees is in the nine around it ----
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < n; k++) { x0 = Math.min(x0, x[k]); y0 = Math.min(y0, y[k]); x1 = Math.max(x1, x[k]); y1 = Math.max(y1, y[k]); }
  const cols = n ? (P ? Math.max(1, Math.floor(P / reach)) : Math.floor((x1 - x0) / reach) + 1) : 1, cw = P ? P / cols : reach, rows = n ? Math.floor((y1 - y0) / reach) + 1 : 1;
  const col = (/** @type {number} */ v) => { const c = Math.floor((v - x0) / cw); return P ? ((c % cols) + cols) % cols : c; };
  const row = (/** @type {number} */ v) => Math.floor((v - y0) / reach);
  const head = new Int32Array(cols * rows).fill(-1), next = new Int32Array(n), hubs = new Int32Array(cols * rows).fill(-1);
  for (let k = n - 1; k >= 0; k--) { const c = row(y[k]) * cols + col(x[k]); next[k] = head[c]; head[c] = k; }
  /** all entries of a list in the cells round (a, b) */
  const round = (/** @type {Int32Array} */ first, /** @type {ArrayLike<number>} */ then, /** @type {number} */ a, /** @type {number} */ b, /** @type {(q: number) => void} */ f) => {
    const i = col(a), j = row(b), all = P > 0 && cols < 3;
    for (let r = Math.max(0, j - 1); r <= Math.min(rows - 1, j + 1); r++) for (let c = all ? 0 : i - 1; c <= (all ? cols - 1 : i + 1); c++) {
      if (!P && (c < 0 || c >= cols)) continue;
      for (let q = first[r * cols + (P ? (c + cols) % cols : c)]; q >= 0; q = then[q]) f(q);
    }
  };
  const turns = (/** @type {number} */ d) => (P ? Math.round(d / P) : 0);         // laps between two marks, the short way round

  // ---- clumps: balls on the marks, in the order these come, none too near another ----
  const early = Int32Array.from({ length: n }, (_, k) => k).sort((a, b) => at[a] - at[b] || a - b);
  /** the balls: middle, radius, how far in front, the next one of its cell */
  /** @type {number[]} */ const hx = [];
  /** @type {number[]} */ const hy = [];
  /** @type {number[]} */ const hr = [];
  /** @type {number[]} */ const hz = [];
  /** @type {number[]} */ const hn = [];
  for (let e = 0; e < n; e++) {
    const k = early[e], r = R * (0.75 + 0.5 * hash2(k, 71, seed));
    let free = true;
    round(hubs, hn, x[k], y[k], (q) => { const d = x[k] - hx[q], dx = d - turns(d) * P, dy = (y[k] - hy[q]) * 1.25; if (Math.sqrt(dx * dx + dy * dy) < (hr[q] + r) * 0.72) free = false; });
    if (!free) continue;
    const c = row(y[k]) * cols + col(x[k]);
    hx.push(x[k]); hy.push(y[k]); hr.push(r); hz.push(hash2(k, 73, seed)); hn.push(hubs[c]); hubs[c] = hx.length - 1;
  }

  // ---- what a mark has of its place, and what the grown mass takes from it ----
  const own = new Float32Array(n), taken = new Float32Array(n), body = new Float32Array(n), nx = new Float32Array(n), ny = new Float32Array(n), end = new Float32Array(n);
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, wx = Math.max(R, (x1 - x0) / 2), wy = Math.max(R, (y1 - y0) / 2), close = R * 1.4, room = Math.PI * close * close;
  for (let k = 0; k < n; k++) {
    let top = -Infinity, ball = -0.5, bx = 0, by = 0, bz = 0.3;
    round(hubs, hn, x[k], y[k], (q) => {
      const d = x[k] - hx[q], dx = (d - turns(d) * P) / hr[q], dy = ((y[k] - hy[q]) * 1.25) / hr[q], d2 = dx * dx + dy * dy;
      if (d2 >= 1.3) return;
      const up = Math.sqrt(Math.max(0, 1 - d2)), z = up * hr[q] + hz[q] * R * 0.8;  // some balls stand in front of their neighbours
      if (z > top) { top = z; ball = d2 > 1 ? -0.5 : (dx * lx + dy * ly) * 0.85 + up * 0.62 - 0.25; bx = dx; by = dy; bz = hz[q]; }
    });
    let gx = 0, gy = 0, near = area[k], t = 0;
    round(head, next, x[k], y[k], (q) => {
      const d0 = x[q] - x[k], ex = d0 - turns(d0) * P, ey = y[q] - y[k], d = Math.sqrt(ex * ex + ey * ey);
      if (q === k || d >= reach || d < 0.5) return;
      if (d < close) near += area[q];
      const w = (area[q] * (1 - d / reach)) / d, toward = ex * lx + ey * ly;
      gx -= ex * w; gy -= ey * w;
      if (toward > 0) t += w * toward;
    });
    const c = Math.min(1, Math.max(0, (near / room - THIN) / (FULL - THIN))), g = Math.hypot(gx, gy) || 1, hull = Math.min(1, g / (unit * 0.8)) * 0.5;
    body[k] = c * c * (3 - 2 * c); taken[k] = t / unit;
    // (a mass that repeats has no left and no right)
    own[k] = BALL * (ball + (bz - 0.5) * 0.4) + whole * ((P ? 0 : ((x[k] - mx) / wx) * lx) + ((y[k] - my) / wy) * ly) + (hash2(k, 61, seed) - 0.5) * 0.28;
    end[k] = own[k] + AIR * Math.exp(-THICK * taken[k]);
    nx[k] = bx * 0.6 + (gx / g) * hull; ny[k] = by * 0.6 + (gy / g) * hull - 0.15;
  }

  // ---- levels: tone t holds from edge(t) up ----
  const V = end.slice().sort(), pick = (/** @type {number} */ q) => (n ? V[Math.floor((n - 1) * q)] : 0), mid = pick(MID), hi = Math.max(SPREAD, pick(HIGH) - mid), lo = Math.max(SPREAD, mid - pick(LOW));
  const toneOf = (/** @type {number} */ v) => (v > mid ? Math.round(Math.min(1, (v - mid) / hi) * lit) : -Math.round(Math.min(1, (mid - v) / lo) * dark));
  /** how much must be taken from mark k until its tone falls below t */
  const until = (/** @type {number} */ k, /** @type {number} */ t) => {
    const v = t > 0 ? ((t - 0.5) / lit) * hi : ((t - 0.5) / Math.max(1, dark)) * lo, left = (mid + v / Math.max(1e-6, body[k]) - own[k]) / AIR;
    return t <= -dark || left <= 0 ? Infinity : -Math.log(left) / THICK;
  };
  const tone = new Int8Array(n), now = new Int8Array(n), dim = new Float32Array(n * steps).fill(NEVER), edge = new Float32Array(n), lost = new Uint8Array(n);
  for (let k = 0; k < n; k++) { tone[k] = now[k] = toneOf(mid + (own[k] + AIR - mid) * body[k]); edge[k] = until(k, tone[k]); }
  // the marks in the order they come, each taking light from those behind it (in a mass that repeats: of the lap before and after too)
  taken.fill(0);
  const take = (/** @type {number} */ q, /** @type {number} */ m) => round(head, next, x[q], y[q], (k) => {
    const d0 = x[q] - x[k], v = turns(d0);
    if (v !== m || k === q) return;
    const ex = d0 - v * P, ey = y[q] - y[k], toward = ex * lx + ey * ly;
    if (toward <= 0) return;
    const d = Math.sqrt(ex * ex + ey * ey);
    if (d >= reach || d < 0.5) return;
    taken[k] += (area[q] * (1 - d / reach) * toward) / (d * unit);
    while (taken[k] >= edge[k] && lost[k] < steps) { dim[k * steps + lost[k]++] = at[q] - m * lap + late * hash2(k, 75, seed); edge[k] = until(k, --now[k]); }
  });
  if (!P) for (let e = 0; e < n; e++) take(early[e], 0);
  else {
    /** @type {number[][]} */ const all = [];
    for (let e = 0; e < n; e++) for (let m = -1; m <= 1; m++) all.push([at[early[e]] - m * lap, early[e], m]);
    all.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, q, m] of all) take(q, m);
  }
  const depth = Float32Array.from(now, (t, k) => t + hash2(k, 74, seed) * 0.8), order = Int32Array.from({ length: n }, (_, k) => k).sort((a, b) => depth[a] - depth[b] || a - b), rank = new Int32Array(n);
  for (let r = 0; r < n; r++) rank[order[r]] = r;
  return { tone, steps, dim, nx, ny, order, rank };
}
