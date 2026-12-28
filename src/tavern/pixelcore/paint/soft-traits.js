// @ts-check
// paint/soft-traits — WHAT TELLS ONE SOFT MASS FROM ANOTHER. Dust, steam, cloud, snow, smoke and foam are all built of round lobes, and drawn alike
// they all read as boulders. Three traits set them apart, each a row of numbers you name, alter or write yourself:
//
//   EDGE     how it ends against the air.   round: closed bulges (steam at the valve, a cumulus, foam) · torn: the wind takes it along in tongues and
//            wisps, most on top and downwind (sand, spindrift) · frayed: it comes apart all round (cold smoke, fog that lifts) · opens: where it gets thin
//            the air shows through it in round holes, till only shreds are left (steam, breath) · strands: it thins into threads along its way (the
//            smoke of a small fire, a veil of mist)
//   INSIDE   how much of it is drawn.       whole: every lobe · third: the lit third; what is left sinks into two calm tones (thick dust) ·
//            rims: only the rims take light (oily smoke, a mass against the sun) · pale: nearly all is light, few creases (powder snow) · calm: a lit
//            side and a shaded one, hardly a lobe between them (steam) · flat: no light on it, only how thick it is (a veil at night, spray)
//   FOOT     how it stands on the ground.   none · skirt: low dust runs ahead of it along the ground, combed by the wind, single streaks over it ·
//            spray: lumps thrown up at its front (an avalanche, surf) · free: it does not stand, it comes to be out of single clots over `high` px
//
//   const finish = createSoftFinish(w, h, { edge: 'torn', inside: 'third', foot: { ...SOFT_FEET.skirt, high: 18 }, wind: [50, -6] });
//   // per picture, on fields of w × h of your own:  mask 1 mass, 0 air · light 0 … 1 with every bump · calm 0 … 1, the same without them
//   finish.edge(mask, u, [light, calm]);            // tears the outline; px it adds take their light from the mass beside them
//   finish.inside(mask, light, calm, tone);         // → tone: −1 air, 0 deep shade, 1 shade, 2 … finish.tones − 1 the lit ones
//   finish.foot(mask, tone, (x) => row, u);         // the skirt in front of it, on the ground line
//
// Every mass of lobes.js wears them, moved or painted; so can whatever has a mask and a light of its own (a bank of cloud, a plume, a
// tree crown in fog). Whatever is built of balls gets both from createSoftLobes: balls in, one fused mass of tones out:
//   const mass = createSoftLobes(w, h, { edge: 'opens', inside: 'calm', toward: [-0.6, -0.8] });
//   mass.clear(); for (const q of balls) mass.ball(q.x, q.y, q.r, q.z, q.body, q.age); mass.body(i, x, y, r) …; mass.finish(u);      // → mass.tone, mass.who
//
// u 0 … 1 is how far through its round the thing is: at 1 it is what it was at 0, so a loop closes. The wind blows whole tiles of its streaks
// through in a round, near `wind` px/s. Nothing here is random at run time: one seed, one set of px.
//
// ROWS
//   edge     { tear: px the outline is moved in and out by · cell [long, thin]: px of a streak along and across the wind · side 0 … 1: how much of
//              that there is where the edge looks neither up nor downwind · open 0 … 1: how much of its thin parts the air shows through · hole [long,
//              thin]: px of a hole along and across the wind }
//   inside   { drawn: share of the mass whose lobes are drawn, the most lit · shade: share of that which lies in shade · steps: lit tones ·
//              deep: share of all shade in the darker of its two tones }
//   foot     { high: px · ahead: px it reaches past the mass · cell [long, thin] · run: times the wind's speed ·
//              bits 0 … 1: streaks (or lumps) that fly over it · comb 1: its tones lie in streaks; 0: a light crest over a darker base }
// LIMITS. px, not vapour: nothing here is half transparent. Shares are measured on the first picture and kept, so no tone jumps as it moves.

import { takes } from '../core/options.js';
import { hash2 } from '../core/rng.js';
import { scaleOf } from '../core/scale.js';

/** @typedef {{ tear: number, cell: ArrayLike<number>, side: number, open?: number, hole?: ArrayLike<number> }} SoftEdge
 * @typedef {{ drawn: number, shade: number, steps: number, deep: number }} SoftInside
 * @typedef {{ high: number, ahead: number, cell: ArrayLike<number>, run: number, bits: number, comb: number, free?: number }} SoftFoot */

/** @type {Readonly<Record<string, SoftEdge>>} */
export const SOFT_EDGES = Object.freeze({
  round: { tear: 0, cell: [20, 6], side: 0 },
  torn: { tear: 12, cell: [38, 4], side: 0.08 },
  frayed: { tear: 6, cell: [18, 13], side: 1 },
  opens: { tear: 3, cell: [9, 7], side: 1, open: 0.9, hole: [11, 8] },
  strands: { tear: 5, cell: [22, 5], side: 0.6, open: 0.8, hole: [22, 5] },
});
/** @type {Readonly<Record<string, SoftInside>>} */
export const SOFT_INSIDES = Object.freeze({
  whole: { drawn: 1, shade: 0.4, steps: 4, deep: 0.35 },
  third: { drawn: 0.42, shade: 0.26, steps: 3, deep: 0.55 },
  rims: { drawn: 0.24, shade: 0.4, steps: 2, deep: 0.6 },
  pale: { drawn: 1, shade: 0.24, steps: 3, deep: 0.25 },
  calm: { drawn: 0.55, shade: 0.12, steps: 2, deep: 0.35 },
  flat: { drawn: 1, shade: 0, steps: 3, deep: 0 },
});
/** @type {Readonly<Record<string, SoftFoot>>} */
export const SOFT_FEET = Object.freeze({
  none: { high: 0, ahead: 0, cell: [20, 3], run: 0, bits: 0, comb: 0 },
  skirt: { high: 16, ahead: 46, cell: [46, 4], run: 1.4, bits: 0.5, comb: 1 },
  spray: { high: 17, ahead: 18, cell: [12, 7], run: 0.8, bits: 0.35, comb: 0 },
  free: { high: 10, ahead: 0, cell: [20, 3], run: 0, bits: 0, comb: 0, free: 1 },
});

const clamp = (/** @type {number} */ v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ v) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
/** a trait by its name or its own numbers @template T @param {Readonly<Record<string, T>>} rows @param {any} v @param {string} what @returns {T} */
export function softRow(rows, v, what) {
  const row = typeof v === 'string' ? rows[v] : { ...Object.values(rows)[0], ...v };
  if (!row) throw new Error(`${what} '${v}': one of ${Object.keys(rows).join(', ')}, or numbers of your own`);
  return row;
}

/** rows of lattice a streak field has across the wind, before they come round */
const ACROSS = 64;
/** the lattice of a noise that comes round after `tiles` cells along u @param {number} tiles @param {number} seed */
function latticeOf(tiles, seed) { const A = new Float32Array(tiles * ACROSS); for (let v = 0; v < ACROSS; v++) for (let u = 0; u < tiles; u++) A[v * tiles + u] = hash2(u, v, seed); return A; }
/** u and v of the noise asked for, and its value: a loop over px that hands floats to a function and takes one back leaves an object for each, whenever the compiler does not draw the function in */
const UV = new Float64Array(3);
/** that noise at (UV[0], UV[1]) into UV[2], 0 … 1 @param {Float32Array} A @param {number} tiles */
function noise(A, tiles) {
  const u = UV[0], v = UV[1];
  const a = Math.floor(u), b = Math.floor(v); let f = u - a, g = v - b; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
  const i = ((a % tiles) + tiles) % tiles, j = i + 1 === tiles ? 0 : i + 1, r = (b & (ACROSS - 1)) * tiles, s = ((b + 1) & (ACROSS - 1)) * tiles, p = A[r + i] + (A[r + j] - A[r + i]) * f, q = A[s + i] + (A[s + j] - A[s + i]) * f;
  UV[2] = p + (q - p) * g;
}

const FINISH = takes('createSoftFinish', 'edge inside foot wind every seed unit'), LOBES = takes('createSoftLobes', 'edge inside foot wind every seed unit toward crease even bodies');

/**
 * The three traits at work on fields of w × h px (the head of this file).
 * @param {number} w @param {number} h
 * @param {{ edge?: string | Partial<SoftEdge>, inside?: string | Partial<SoftInside>, foot?: string | Partial<SoftFoot>, wind?: ArrayLike<number>, every?: number, seed?: number, unit?: any }} [o]
 *   wind: px/s the air takes the mass's edge ([40, −9]) · every: seconds of a round (8)
 */
export function createSoftFinish(w, h, o = {}) { FINISH(o); return finishOf(w, h, o); }
/** @param {number} w @param {number} h @param {any} o */
function finishOf(w, h, o) {
  const S = scaleOf(o.unit), E = softRow(SOFT_EDGES, o.edge ?? 'round', 'edge'), I = softRow(SOFT_INSIDES, o.inside ?? 'whole', 'inside'), G = softRow(SOFT_FEET, o.foot ?? 'none', 'foot');
  const wind = o.wind ?? [40, -9], speed = Math.hypot(wind[0], wind[1]), wx = speed > 0 ? wind[0] / speed : 1, wy = speed > 0 ? wind[1] / speed : 0, every = o.every ?? 8, seed = o.seed ?? 1, N = w * h;
  /** a field of streaks, and how many whole rounds of it the wind blows through in `every` s @param {ArrayLike<number>} cell @param {number} px speed @param {number} salt */
  const blown = (cell, px, salt) => {
    const long = Math.max(1, S.len(cell[0])), tiles = Math.max(4, Math.round((px * every) / long) || 4);
    return { A: latticeOf(tiles, seed + salt), tiles, long, thin: Math.max(1, S.len(cell[1])), shift: px > 0 ? tiles : 0 };
  };
  const tear = E.tear > 0 ? S.len(E.tear) : 0, cap = Math.ceil(tear) + 2, gust = blown([E.cell[0] * 2.4, E.cell[1] * 9], speed, 10), wide = blown(E.cell, speed, 11), fine = blown([E.cell[0] * 0.42, Math.max(1.6, E.cell[1] * 0.5)], speed * 1.3, 12);
  const high = G.high > 0 ? S.len(G.high) : 0, ahead = Math.max(1, Math.round(S.len(G.ahead))), low = blown(G.cell, speed * G.run, 13), bits = blown([G.cell[0] * 0.5, Math.max(1, G.cell[1] * 0.34)], speed * G.run * 1.6, 14);
  const OPEN = E.open ?? 0, holes = OPEN > 0 ? blown(E.hole ?? E.cell, speed, 15) : null;
  const D = new Float32Array(N), was = new Uint8Array(N), cover = new Float32Array(w), sum = new Float32Array(w + 1);
  /** drawn from this much of the calm light on, what is not is deep under this much; then the levels of the detailed light where a tone of the drawn part ends @type {Float64Array | null} */ let marks = null;
  /** @type {(Float32Array | Uint8Array)[]} */ const NONE = [];

  // px to the outline, over 0 inside, up to `cap`: once down the rows, once up
  const near = (/** @type {Uint8Array} */ m, /** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ by) => { if (m[j] !== m[i]) { if (D[i] > by * 0.5) D[i] = by * 0.5; } else if (D[j] + by < D[i]) D[i] = D[j] + by; };
  const far = (/** @type {Uint8Array} */ m) => { for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { D[i] = cap + 1; if (x) near(m, i, i - 1, 1); if (y) { near(m, i, i - w, 1); if (x) near(m, i, i - w - 1, 1.4); if (x < w - 1) near(m, i, i - w + 1, 1.4); } } };
  const back = (/** @type {Uint8Array} */ m) => { for (let y = h - 1, i = N - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, i--) { if (x < w - 1) near(m, i, i + 1, 1); if (y < h - 1) { near(m, i, i + w, 1); if (x < w - 1) near(m, i, i + w + 1, 1.4); if (x) near(m, i, i + w - 1, 1.4); } } for (let i = 0; i < N; i++) if (m[i] === 0) D[i] = -D[i]; };

  /** how far through the round this picture is (a float handed to a function of its own is boxed) */ const ROUND = new Float64Array(1);
  /** holes where it is thin @param {Uint8Array} mask @param {Float32Array} thin */
  function open(mask, thin) {
    const H = /** @type {NonNullable<typeof holes>} */ (holes), s = ROUND[0] * H.shift;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (mask[i] && thin[i] > 0.02) {
      UV[0] = (x * wx + y * wy) / H.long - s; UV[1] = (y * wx - x * wy) / H.thin; noise(H.A, H.tiles); if (UV[2] < thin[i] * OPEN) mask[i] = 0;
    }
  }
  /** the outline torn, rows y0 … y1 − 1 @param {number} y0 @param {number} y1 @param {Uint8Array} mask @param {(Float32Array | Uint8Array)[]} carry @param {Float32Array | undefined} thin */
  function rows(y0, y1, mask, carry, thin) {
    const v = ROUND[0], dg = v * gust.shift, du = v * wide.shift, df = v * fine.shift;
    for (let y = y0, i = y0 * w; y < y1; y++) for (let x = 0; x < w; x++, i++) {
      const d = D[i]; if (d > cap || d < -cap) continue;
      // which way the edge looks: up and downwind it gives way most, against the wind it holds
      const l = x > 1 ? i - 2 : i, r = x < w - 2 ? i + 2 : i, t = y > 1 ? i - 2 * w : i, b = y < h - 2 ? i + 2 * w : i, gx = D[l] - D[r], gy = D[t] - D[b], m = Math.sqrt(gx * gx + gy * gy) || 1;
      const lee = gx * wx + gy * wy, turned = (Math.max(-gy, lee) + 0.8 * Math.min(0, lee)) / m, a = x * wx + y * wy, c = y * wx - x * wy;
      // (a px beside the mass is as near to being gone as the mass is there, and what it takes when it joins it comes from there too)
      let j = i; if (d < 0) { const e = 2 - d, X = clamp(Math.round(x - (gx / m) * e), 0, w - 1), Y = clamp(Math.round(y - (gy / m) * e), 0, h - 1); j = Y * w + X; for (let q = 0; q < cap && was[j] === 0 && j + w < N; q++) j += w; }
      // … and in gusts: here it goes in tongues, there it stays whole
      UV[0] = a / gust.long - dg; UV[1] = c / gust.thin; noise(gust.A, gust.tiles);
      const k = tear * (thin ? (was[j] ? thin[j] : 0) : 1) * (E.side + (1 - E.side) * smooth(-0.1, 0.7, turned)) * (0.3 + 1.5 * smooth(0.35, 0.8, UV[2]));
      UV[0] = a / wide.long - du; UV[1] = c / wide.thin; noise(wide.A, wide.tiles); const broad = UV[2];
      UV[0] = a / fine.long - df; UV[1] = c / fine.thin; noise(fine.A, fine.tiles); const n = 0.68 * broad + 0.32 * UV[2];
      // it gives more than it loses: a crest cut away in level rows is a table, not a bulge
      const on = d + k * ((n > 0.5 ? 3 : 1.3) * (n - 0.5) - 0.12) > 0 ? 1 : 0;
      if (on === was[i]) continue;
      mask[i] = on;
      if (on === 1) for (let f = 0; f < carry.length; f++) carry[f][i] = carry[f][j];
    }
  }

  /** the levels under which its shares lie, measured on this picture (on its own: a function made in here would cost the picture that calls it 100 B each time)
   *  @param {Uint8Array} mask @param {Float32Array} light @param {Float32Array} calm */
  function measure(mask, light, calm) {
    /** the values under which the shares of a field lie, among the px that pass @param {Float32Array} f @param {number[]} shares @param {(i: number) => boolean} on */
    const at = (f, shares, on) => { const H = new Uint32Array(512); let n = 0; for (let i = 0; i < N; i++) if (mask[i] && on(i)) { H[clamp(f[i], 0, 0.999) * 512 | 0]++; n++; } return shares.map((s) => { let q = 0, k = 0; while (k < 511 && q + H[k] < s * n) q += H[k++]; return (k + 0.5) / 512; }); };
    const [cut] = I.drawn < 1 ? at(calm, [1 - I.drawn], () => true) : [-1], [deep] = I.drawn < 1 ? at(calm, [I.deep], (i) => calm[i] < cut) : [-1];
    return Float64Array.from([cut, deep, ...at(light, [I.shade * I.deep, ...Array.from({ length: I.steps }, (_, k) => I.shade + (1 - I.shade) * (k / I.steps) ** 0.8)], (i) => calm[i] >= cut)]);
  }

  return {
    /** tones it gives: 0 deep shade, 1 shade, then the lit ones */ tones: I.steps + 2, rows: { edge: E, inside: I, foot: G },
    /**
     * Tear the outline of a mass. @param {Uint8Array} mask 1 mass, 0 air: altered @param {number} u @param {(Float32Array | Uint8Array)[]} [carry] fields the px it adds take from the mass beside them
     * @param {Float32Array} [thin] 0 … 1, how near each px is to being gone: there it opens, and tears most (none: it tears everywhere and does not open)
     */
    edge(mask, u, carry = NONE, thin) {
      ROUND[0] = u - Math.floor(u);
      if (holes && thin) open(mask, thin);
      if (tear === 0) return;
      far(mask); back(mask); was.set(mask); rows(0, h, mask, carry, thin);
    },
    /** … in four parts of about the same work: `yield*` it in a picture of createFlipbook @param {Uint8Array} mask @param {number} u @param {(Float32Array | Uint8Array)[]} [carry] @param {Float32Array} [thin] */
    * edgeParts(mask, u, carry = NONE, thin) {
      const v = u - Math.floor(u); ROUND[0] = v;
      if (holes && thin) open(mask, thin);
      if (tear === 0) return;
      far(mask); yield; back(mask); yield; was.set(mask);
      ROUND[0] = v; rows(0, h >> 1, mask, carry, thin); yield; ROUND[0] = v; rows(h >> 1, h, mask, carry, thin);
    },
    /**
     * Which tone every px takes. @param {Uint8Array} mask @param {Float32Array} light 0 … 1 with every bump @param {Float32Array} calm 0 … 1 without them @param {Int8Array} tone
     */
    inside(mask, light, calm, tone) {
      if (marks === null) marks = measure(mask, light, calm);
      const cut = marks[0], deep = marks[1], ends = marks.length - 2;
      for (let i = 0; i < N; i++) {
        if (mask[i] === 0) { tone[i] = -1; continue; }
        // (the border of what is drawn follows the lobes a little: it is no level of the calm light)
        if (cut >= 0 && calm[i] + 0.12 * (light[i] - calm[i]) < cut) { tone[i] = calm[i] < deep ? 0 : 1; continue; }
        let k = 0; while (k < ends && light[i] > marks[k + 2]) k++;
        tone[i] = k;
      }
    },
    /**
     * What runs along the ground in front of it. @param {Uint8Array} mask @param {Int8Array} tone altered @param {(x: number) => number} ground row of the ground in every column @param {number} u
     */
    foot(mask, tone, ground, u) {
      if (high === 0 || G.free) return;
      const v = u - Math.floor(u), dl = v * low.shift, db = v * bits.shift;
      // how much of the mass stands over the ground there, evened out as far as the skirt runs ahead
      for (let x = 0; x < w; x++) { const g = Math.min(h - 1, Math.round(ground(x))); let n = 0; for (let e = 2; e <= 10; e += 2) { const y = g - Math.round((e * high) / 6); if (y >= 0 && y < h && mask[y * w + x]) n++; } cover[x] = n / 5; }
      for (let pass = 0; pass < 2; pass++) { sum[0] = 0; for (let x = 0; x < w; x++) sum[x + 1] = sum[x] + cover[x]; const r = Math.max(1, ahead >> 1); for (let x = 0; x < w; x++) { const a = Math.max(0, x - r), b = Math.min(w, x + r + 1); cover[x] = (sum[b] - sum[a]) / (b - a); } }
      const dir = wx < 0 ? -1 : 1, top = I.steps > 2 ? 3 : 2;
      for (let x = 0; x < w; x++) {
        const k = smooth(0.02, 0.6, cover[x]); if (k === 0) continue;
        const g = Math.round(ground(x)), a = (x * dir) / low.long - dl; UV[0] = a * 0.5; UV[1] = 3.5; noise(low.A, low.tiles); const crest = high * k * (0.1 + 1.3 * UV[2]);
        for (let y = Math.max(0, Math.floor(g - high * 2.2)); y <= g && y < h; y++) {
          const e = g - y, i = y * w + x; UV[0] = a; UV[1] = y / low.thin; noise(low.A, low.tiles); const n = UV[2];
          if (e + (n - 0.5) * high * 1.5 < crest || (e < 2 && k > 0.2)) tone[i] = (1 - G.comb) * (e / crest + 0.1) + G.comb * (n + (0.3 * e) / high) < 0.62 ? 2 : top;
          else if (G.bits > 0) {
            UV[0] = (x * dir) / bits.long - db; UV[1] = y / bits.thin; noise(bits.A, bits.tiles);
            if (UV[2] > 1 - 0.3 * G.bits * k * (1 - e / (high * 2.3))) tone[i] = top; else continue;
          } else continue;
          mask[i] = 1;
        }
      }
    },
  };
}

/**
 * The mean of a field over 2 r + 1 px each way, among the px of the mass. @param {Float32Array} F @param {Float32Array} out @param {Uint8Array} mask @param {number} w @param {number} h
 * @param {number} r @param {Float32Array} tmp as large as F
 */
export function evenOut(F, out, mask, w, h, r, tmp) {
  for (let y = 0; y < h; y++) { let s = 0, n = 0; const q = y * w; for (let x = -r; x < w; x++) { const a = q + x + r, b = q + x - r - 1; if (x + r < w && mask[a]) { s += F[a]; n++; } if (x - r - 1 >= 0 && mask[b]) { s -= F[b]; n--; } if (x >= 0) tmp[q + x] = n > 0 ? s / n : NaN; } }
  for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = -r; y < h; y++) { const a = (y + r) * w + x, b = (y - r - 1) * w + x; if (y + r < h && tmp[a] === tmp[a]) { s += tmp[a]; n++; } if (y - r - 1 >= 0 && tmp[b] === tmp[b]) { s -= tmp[b]; n--; } if (y >= 0) out[y * w + x] = n > 0 ? s / n : 0; } }
}

/** px take the tone most of the nine round them have @param {Int8Array} tone @param {Int8Array} next as large @param {number} w @param {number} h @param {number} tones how many there are @param {Uint32Array} votes as many, or more */
export function settleTones(tone, next, w, h, tones, votes) {
  next.set(tone);
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    const t = tone[i]; if (t < 0) continue;
    if (tone[i - 1] === t && tone[i + 1] === t && tone[i - w] === t && tone[i + w] === t) continue;
    votes.fill(0); for (let v = -w; v <= w; v += w) for (let u = -1; u <= 1; u++) { const q = tone[i + v + u]; if (q >= 0) votes[q]++; }
    let best = t; for (let v = 0; v < tones; v++) if (votes[v] > votes[best]) best = v; next[i] = best;
  }
  tone.set(next);
}

/** a px of the mass with fewer than two others round it is a crumb: gone, and what then stands alone too @param {Uint8Array} mask @param {number} w @param {number} h */
function crumbs(mask, w, h) {
  for (let pass = 0; pass < 3; pass++) for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (mask[i] === 0) continue;
    let n = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) if ((u || v) && x + u >= 0 && x + u < w && y + v >= 0 && y + v < h) n += mask[i + v * w + u];
    if (n < 2) mask[i] = 0;
  }
}

/**
 * A SOFT MASS OF LOBES. Every ball belongs to a body (a heap, a clump, the whole column); where balls lie over one another the nearest is seen, but they are lit
 * as one: the bumps of the balls show in the drawn part only, everything else takes the even light of the bodies. The traits do the rest.
 * @param {number} w @param {number} h px of its field
 * @param {{ edge?: any, inside?: any, foot?: any, toward?: ArrayLike<number>, crease?: number, even?: number, wind?: ArrayLike<number>, every?: number, seed?: number, unit?: any, bodies?: number }} [o]
 *   edge, inside, wind, every, seed: as createSoftFinish · toward [x, y]: the way to the light ([−0.6, −0.8]) · crease: how dark it is where balls meet (0.5) ·
 *   even: px the light of the bodies is evened out over (4) · bodies: how many there can be (64)
 */
export function createSoftLobes(w, h, o = {}) {
  LOBES(o);
  const N = w * h, S = scaleOf(o.unit), zb = new Float32Array(N), own = new Float32Array(N), light = new Float32Array(N), calm = new Float32Array(N), thin = new Float32Array(N), tmp = new Float32Array(N), who = new Uint8Array(N), mask = new Uint8Array(N), tone = new Int8Array(N).fill(-1), next = new Int8Array(N);
  const finish = finishOf(w, h, o), t = o.toward ?? [-0.6, -0.8], l = Math.hypot(t[0], t[1], 0.55), LX = t[0] / l, LY = t[1] / l, LZ = 0.55 / l, crease = o.crease ?? 0.5, even = Math.max(1, Math.round(o.even ?? S.len(4))), votes = new Uint32Array(finish.tones), fine = S.len(5), carry = [light, calm, who, thin];
  const B = new Float32Array(Math.min(256, o.bodies ?? 64) * 3);
  const ONE = new Float64Array(6);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  /** one lobe into the fields @param {Float64Array} a @param {number} o where its six numbers begin */
  function put(a, o) {
    const x = a[o], y = a[o + 1], r = a[o + 2], z = a[o + 3], i = a[o + 4], age = a[o + 5];
    const xa = Math.max(0, Math.ceil(x - r)), xb = Math.min(w - 1, Math.floor(x + r)), ya = Math.max(0, Math.ceil(y - r)), yb = Math.min(h - 1, Math.floor(y + r)), rr = r * r, k = clamp((r - 2) / fine) / r;      // (a ball of few px has no side of its own)
    if (xa > xb || ya > yb) return;
    if (xa < x0) x0 = xa; if (xb > x1) x1 = xb; if (ya < y0) y0 = ya; if (yb > y1) y1 = yb;
    for (let py = ya; py <= yb; py++) for (let px = xa, j = py * w + xa; px <= xb; px++, j++) {
      const dx = px - x, dy = py - y, q = rr - dx * dx - dy * dy; if (q <= 0) continue;
      const f = Math.sqrt(q), d = z + f; if (d <= zb[j]) continue;
      zb[j] = d; who[j] = i; mask[j] = 1; thin[j] = age; own[j] = (dx * LX + dy * LY + f * LZ) * k;
    }
  }
  return {
    w, h, tone, who, mask, /** 0 … 1 how near each px is to being gone */ thin, tones: finish.tones,
    /** the px it covers, [x0, y0, x1, y1] (x1 < x0: none) */ box: () => [x0, y0, x1, y1],
    clear() { zb.fill(-1e6); mask.fill(0); tone.fill(-1); x0 = w; y0 = h; x1 = -1; y1 = -1; },
    /** what the balls of number i are lumps of: its middle and radius, field px */
    body(/** @type {number} */ i, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) { B[i * 3] = x; B[i * 3 + 1] = y; B[i * 3 + 2] = Math.max(1, r); },
    /** One lobe. @param {number} x @param {number} y @param {number} r @param {number} z px nearer the viewer @param {number} i its body @param {number} [age] 0 dense … 1 nearly gone */
    ball(x, y, r, z, i, age = 0) { ONE[0] = x; ONE[1] = y; ONE[2] = r; ONE[3] = z; ONE[4] = i; ONE[5] = age; put(ONE, 0); },
    /** Many of them, as rows of those six numbers: nothing is made on the way @param {Float64Array} rows @param {number} n */
    balls(rows, n) { for (let k = 0; k < n; k++) put(rows, k * 6); },
    /** The tones of what was put in since clear(). @param {number} u how far through its round it is (createSoftFinish) @param {(x: number) => number} [ground] row of the ground, for its foot @returns {boolean} there is any */
    finish(u, ground) {
      if (x1 < x0) return false;
      for (let y = y0; y <= y1; y++) for (let x = x0, j = y * w + x0; x <= x1; x++, j++) {
        if (!mask[j]) continue;
        const q = who[j] * 3; let dx = (x - B[q]) / B[q + 2], dy = (y - B[q + 1]) / B[q + 2]; const d = dx * dx + dy * dy; if (d > 1) { const m = 1 / Math.sqrt(d); dx *= m; dy *= m; }
        tmp[j] = dx * LX + dy * LY + LZ * Math.sqrt(Math.max(0, 1 - d));
      }
      calm.set(tmp); evenOut(calm, light, mask, w, h, even, tmp);
      for (let j = 0; j < N; j++) calm[j] = light[j];
      evenOut(zb, light, mask, w, h, even, tmp);                  // (the form without its bumps: under it a px lies in a crease)
      for (let j = 0; j < N; j++) if (mask[j]) { const deep = light[j] - zb[j], c = deep > 0 ? Math.min(1, deep / (even * 1.2)) : 0; light[j] = clamp(0.4 + 0.34 * own[j] + 0.26 * calm[j] - crease * 0.4 * c); calm[j] = clamp(0.42 + 0.5 * calm[j]); }
      finish.edge(mask, u, carry, thin); crumbs(mask, w, h); finish.inside(mask, light, calm, tone); if (ground) finish.foot(mask, tone, ground, u); settleTones(tone, next, w, h, finish.tones, votes);
      return true;
    },
  };
}
