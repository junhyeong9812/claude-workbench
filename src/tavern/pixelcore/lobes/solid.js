// @ts-check
// lobes/solid — a look for createLobes (lobes.js), and the one a mass has when none is named: OPAQUE PX IN FLAT TONES that the scene lights like anything
// else. Smoke in shade is dark, smoke in a beam is bright, and nothing is half transparent. A run of px takes the light of the lump it belongs to, so a lamp
// draws no straight cut through it.
//
//   life.add(createLobes({ moves: rise({ from: [420, 130], len: 70 }), colors: [LIT, BODY, SHADE] }));               // it is the look already
//   life.add(createLobes({ moves: rise({ from: [420, 130] }), look: solid({ emis: 60 }), colors: PALE }));           // vapour over a fire
//
// solid({ ... })
//   emis 0   glow byte · mat   how it answers light (gfx/material.js: { transl: .5 } lets a sun behind it through)
//   hz       pictures a second (12, up to 30 for a mass that drifts fast; 7.5 for a wide column)
//   keepOff  [[x, y, w, h], …]: places it never covers (a face, a sign) · blow 0   px/s it gives a body in it (kit.vel) and, when it begins, the scene's wind; or
//            [px/s, seconds of that push]: a vent on a clock
// COLOURS thin → dense: the lit part, the body, the shade. One or two will do: a flatter mass.

import { takes } from '../core/options.js';
import { makeStyle } from '../gfx/batch.js';
import { Z } from '../gfx/depth.js';
import { litTones, RUN } from './shared.js';

const OPTIONS = takes('solid', 'emis mat hz keepOff blow');

/** Opaque px in flat tones (the header). @param {{ emis?: number, mat?: any, hz?: number, keepOff?: ReadonlyArray<ArrayLike<number>>, blow?: number | ArrayLike<number> }} [o] */
export const solid = (o = {}) => { OPTIONS(o); return { ...o, name: 'solid', lays, check: OPTIONS }; };

/** @param {any} own @param {import('./shared.js').Common} q @returns {import('./shared.js').Lay} */
function lays(own, q) {
  OPTIONS(own);
  const hex = litTones(q.colors), ST = makeStyle({ z: q.z || Z.PROP - 0.02, occ: 0, emis: own.emis ?? 0, ...(own.mat ? { mat: own.mat } : {}) }), pass0 = (q.front ?? 0) >= 0.5 ? 1 : 0;
  return {
    hz: own.hz, keepOff: own.keepOff ?? [], thins: false,
    draw(b, pass, runs, X, Y, heart) {
      if (pass !== pass0) return;
      b.style(ST);
      const a = runs.data;
      for (let r = 0, s = 0; r < runs.n; r++, s += RUN) { const of = a[s + 4], i = (of < 0 ? -of - 1 : of) * 2; if (of < 0) b.rectAt(X + a[s + 1], Y + a[s], 1, a[s + 2], hex[a[s + 3]], X + heart[i], Y + heart[i + 1]); else b.rectAt(X + a[s], Y + a[s + 1], a[s + 2], 1, hex[a[s + 3]], X + heart[i], Y + heart[i + 1]); }
    },
  };
}
