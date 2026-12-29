// @ts-check
// Periodic time helpers for seamless loops (films, GIFs, idle screens, title cards).
//
// A loop of T seconds is seamless when every moving thing is a PURE FUNCTION of t that repeats after T: a whole
// number of cycles per loop, no simulation state, no drift. These helpers make that the easy path. What has to be
// SIMULATED (cells, a particle pool, ropes, smoke) loops through createStitch (core/stitch.js) instead:
//
//   loopT(t, T)                      t wrapped into [0, T)
//   cycle(t, T, n = 1, phase = 0)    0..1 saw: n whole cycles per loop (phase in cycles)
//   wave(t, T, n = 1, phase = 0)     sin of the same: -1..1
//   pulse(t, T, n, phase, width)     0/1: on for `width` of each cycle (blinks, ticks, flashes)
//   snapPeriod(p, T)                 the period nearest p that divides T (T / round(T / p))
//   loopWind(x, t, T, amp = 1)       a wind / sway signal like paint/hang.js windAt, but periodic in T (3 harmonics,
//                                    phase from x so neighbours sway together and far ones differ)
//   loopDrift(t, T, speed)           ONE WAY and still a loop: clouds, fog or grain that move on all the time, far too slowly
//                                    to come round (two offsets of the same field and how to mix them)
//   stepRate(hz, T)                  steps a second whose holds are all equally long, at 60 and at 30 frames a second
//   periodicEnv(env, T)              env.loop = T: the renderer snaps every time-driven LightEnv period to a divisor of T
//                                    and stops every drift (see gfx/lightenv.js 'loop'); this helper just sets it.
//
// Rules of thumb (seamless loops): every motion = f(t mod T) with whole cycles; createParticles, springs and chains only
// inside a createStitch; marks from their age (marks.js: motes, petals, smoke, a flower of sparks) close by themselves, a
// stitched pool where particles hit things. Check the seam with `record --twice` and a capture at t = 0 vs t = T
// (they must be byte-identical).

const TAU = Math.PI * 2;

/** @param {number} v */
const frac = (v) => v - Math.floor(v);

/**
 * t wrapped into [0, T).
 * @param {number} t @param {number} T loop length (s)
 */
export const loopT = (t, T) => (T > 0 ? t - Math.floor(t / T) * T : t);

/**
 * 0..1 saw with n whole cycles per loop. Non-integer n is rounded (a fraction would break the seam); n = 0 → phase.
 * @param {number} t @param {number} T @param {number} [n] @param {number} [phase] in cycles
 */
export function cycle(t, T, n = 1, phase = 0) {
  const k = Math.round(n);
  return frac((T > 0 ? (k * t) / T : 0) + phase);
}

/**
 * sin wave, n whole cycles per loop, -1..1.
 * @param {number} t @param {number} T @param {number} [n] @param {number} [phase] in cycles
 */
export const wave = (t, T, n = 1, phase = 0) => Math.sin(TAU * cycle(t, T, n, phase));

/**
 * 1 for `width` (0..1) of each of n cycles per loop, else 0.
 * @param {number} t @param {number} T @param {number} [n] @param {number} [phase] @param {number} [width]
 */
export const pulse = (t, T, n = 1, phase = 0, width = 0.5) => (cycle(t, T, n, phase) < width ? 1 : 0);

/**
 * The period nearest p that divides T exactly (at least one cycle per loop). T <= 0 → p unchanged.
 * @param {number} p @param {number} T
 */
export function snapPeriod(p, T) {
  if (!(T > 0) || !(p > 0)) return p;
  return T / Math.max(1, Math.round(T / p));
}

/**
 * The rate at which a thing is drawn anew when it is asked to be drawn `hz` times a second: the nearest one whose steps are all HELD EQUALLY
 * LONG, for an even number of ticks at 60 a second, so for whole frames in a film at 30 too, and that fills the loop with whole steps. 8 a second
 * would be held 7 and 8 ticks in turn, 12 for 2 and 3 frames in turn at 30: they become 7.5 and 10. Every kit with an `hz` takes it through this.
 * @param {number} hz steps a second asked for; 45 and more = every tick, 0 = 0 @param {number} [T] the loop, s (0: none). In one that no even
 *   step divides within a factor of 1.75 (its length is no whole number of ticks, or an odd one) the steps only fill it: then they differ by a tick
 */
export function stepRate(hz, T = 0) {
  if (!(hz > 0)) return 0;
  const want = 60 / hz, loops = T > 0, N = loops ? Math.round(T * 60) : 0;
  if (!loops || Math.abs(T * 60 - N) < 1e-4) {
    if (want < 1.34) return 60;
    let lo = 2 * Math.floor(want / 2), hi = 2 * Math.ceil(want / 2);
    while (lo > 0 && N % lo) lo -= 2;
    while (N % hi && hi < 2 * want) hi += 2;
    const down = lo > 0 ? want / lo : 9, up = N % hi ? 9 : hi / want;
    if (Math.min(down, up) <= 1.75) return 60 / (down < up ? lo : hi);
  }
  return loops ? Math.max(1, Math.round(T * hz)) / T : hz;
}

const DRIFT = { a: 0, b: 0, mix: 0, gain: 1 };
/**
 * ONE-WAY DRIFT IN A LOOP. What creeps on at a few px a second is nowhere near coming round when a short loop ends, and it
 * must not jump back. So let its FIELD drift (a density, a noise, any smooth f(x, y)): at time t it is f moved by speed · t,
 * faded into f moved by speed · (t − T). At T the second stands where the first stood at 0; both move on all the time, and
 * the shapes change a little on the way.
 *   const m = loopDrift(t, T, speed);
 *   let d = (1 - m.mix) * f(x - m.a, y) + m.mix * f(x - m.b, y);    // the density now: cut it into tones as ever
 *   d = mean + (d - mean) * m.gain;                                  // two fields averaged are flatter: stretched back
 * Best while speed · T stays under half the size of the shapes; past that they dissolve more than they move. `gain` suits
 * noise; for solid shapes use about half of what it adds. Returns one shared record: read it before the next call.
 * @param {number} t s @param {number} T loop, s @param {number} speed px/s, either sign
 * @param {number} [hold] 0 .. .45 (.2): the share of the loop at each end in which one field stands alone, so that the eye
 *   can follow a shape; the change from one into the other takes the rest
 */
export function loopDrift(t, T, speed, hold = 0.2) {
  const u = T > 0 ? loopT(t, T) : 0, k = T > 0 ? Math.min(1, Math.max(0, (u / T - hold) / (1 - 2 * hold))) : 0, w = k * k * (3 - 2 * k);
  DRIFT.a = speed * (T > 0 ? u : t); DRIFT.b = speed * (u - T); DRIFT.mix = w; DRIFT.gain = 1 / Math.sqrt((1 - w) * (1 - w) + w * w);
  return DRIFT;
}

/**
 * Periodic wind / sway signal (about -0.9..0.9 × amp), seamless over T. Three harmonics (1, 2, 5 cycles per loop for
 * T ≈ 6 s gives the gust / flutter mix of windAt); x shifts the phase smoothly (≈ one gust front per 300 px).
 * @param {number} x world or layer px @param {number} t @param {number} T @param {number} [amp]
 */
export function loopWind(x, t, T, amp = 1) {
  const u = T > 0 ? t / T : 0;
  return amp * (Math.sin(TAU * (u + x * 0.0033)) * 0.55
    + Math.sin(TAU * (2 * u + x * 0.0071) + 1.3) * 0.28
    + Math.sin(TAU * (5 * u + x * 0.017)) * 0.1);
}

/**
 * Set env.loop = T (returns env): the renderer then snaps every time-driven LightEnv period to a divisor of T and
 * stops the drifts (fog mist, sun cookie, shaft streaks). See LIGHT_ENV_FIELDS 'loop'.
 * @template {Record<string, any>} E
 * @param {E} env @param {number} T
 * @returns {E}
 */
export function periodicEnv(env, T) { /** @type {any} */ (env).loop = T; return env; }
