// @ts-check
// live/shelter — where the wind does not reach: the lee of rocks, walls and cliffs, baked once into a small table.
//
//   const wind = createWind({ x: 30, gust: 24, shelter: { collider } });   // the usual way: the wind bakes it and obeys it
//   const calm = bakeShelter({ collider, dir: 1 });                        // the table alone, for snow, dust, a cover
//   calm.level(x, y)                                                       // 0 in the open … 4 no wind at all
//
// Going upwind along its row, a px that meets something solid is in its lee: calm = 1 - gap / (lee x rise), with gap the
// px between them and rise the px the solid stands above that row. So the lee is a wedge, as high as the rock where it
// begins and gone `lee` rock heights downwind. The strongest of several wins. The answer is a whole number of quarters.
//
// OPTIONS of bakeShelter, and of createWind({ shelter: { ... } }):
//   collider   anything with solidAt(x, y), px: a createCollider, a Tilemap. Needed.
//   box        [x, y, w, h], world px: the part of the world the table covers; everywhere else is open. Default: the
//              whole tilemap when the collider has one (pxW, pxH), else one frame from 0, 0: a world larger than the
//              frame that has no tilemap needs it.
//   lee        6: how many times its height a solid shelters behind it. 3 a short lee, 10 a long one.
//   cell       8 px at 640 x 360, scaled with the frame: the size of a table cell. A solid under 2 px wide is not seen.
//   dir        1: the wind blows to +x; -1: to -x (only the sign counts). createWind bakes both and answers for the way
//              its baseX points now; with baseX 0 the gusts blow both ways and each side is half as sheltered.
//
// The table is built at load (1 ms for one frame, 5 ms for a 5,000 px level; a wind bakes both ways) and never by itself
// again: after a wall broke or a gate closed call bake() (wind.shelter.bake()), which costs the same and makes nothing
// new. level() allocates nothing; give it whole px. Inside something solid it answers for the air beside that cell
// (above first, then the lee side), so grass rooted in the ground and a lamp on a wall feel their own air; deeper in,
// open.
//
// Limits. Sideways wind only: no lee under a ceiling or behind a rock in an updraught. A solid outside the box shelters
// nothing. A one-way platform is not solid. A platform that moves keeps the lee it was baked with, and a kit that rides
// one (life.attach) the lee of where it was built. Kits on a plane read the wind without it (wind.open): the table is in
// world px.

import { frameScale, unitOf } from '../core/scale.js';
import { takes } from '../core/options.js';

/** @typedef {{ level: (x: number, y: number) => number, bake: () => void }} Shelter   level: 0 open … 4 fully sheltered */

/** a cell whose middle is solid, until the air beside it answers for it */
const SOLID = 255;
/** px between two samples along a row */
const ST = 2;

const BAKE_SHELTER_OPTIONS = takes('bakeShelter', 'collider box dir lee cell');

/**
 * Bake the lee of everything solid for a wind that blows one way (see the head of this file).
 * @param {{ collider: { solidAt: (x: number, y: number) => boolean, pxW?: number, pxH?: number }, box?: ArrayLike<number>,
 *   dir?: number, lee?: number, cell?: number }} o
 * @returns {Shelter}
 */
export function bakeShelter(o) {
  BAKE_SHELTER_OPTIONS(o);
  const col = o && o.collider;
  if (!col || typeof col.solidAt !== 'function') throw new Error('bakeShelter: needs { collider } with solidAt(x, y): a createCollider, a Tilemap');
  const F = frameScale(), b = o.box ?? [0, 0, col.pxW || F.w, col.pxH || F.h];
  const cell = Math.max(2, Math.round(o.cell ?? 8 * unitOf())), lee = Math.max(0, o.lee ?? 6), left = (o.dir ?? 1) < 0;
  const x0 = Math.floor(b[0]), y0 = Math.floor(b[1]), w = Math.max(1, Math.floor(b[2])), h = Math.max(1, Math.floor(b[3]));
  const nx = Math.ceil(w / cell), ny = Math.ceil(h / cell), m = Math.ceil(w / ST), G = new Uint8Array(nx * ny);
  // rise: px of solid standing above the row's line at each sample. The solids that still count while a row is walked
  // downwind: where each stands and how far it reaches, the farther-reaching ones first
  const rise = new Int32Array(m), at = new Int32Array(m), reach = new Float64Array(m);

  function bake() {
    rise.fill(0);
    for (let j = 0, yp = y0; j < ny; j++) {
      const y = y0 + Math.min(h - 1, j * cell + (cell >> 1)), most = j ? y - yp : cell;
      for (let s = 0; s < m; s++) {
        const x = x0 + s * ST;
        if (!col.solidAt(x, y)) { rise[s] = 0; continue; }
        if (j && rise[s] > 0) { rise[s] += y - yp; continue; }
        let q = 1;
        while (q < most && col.solidAt(x, y - q)) q++;
        rise[s] = q;
      }
      yp = y;
      for (let k = 0, s = left ? m - 1 : 0, n = 0; k < nx; k++) {
        const i = left ? nx - 1 - k : k, c = Math.floor(Math.min(w - 1, i * cell + (cell >> 1)) / ST);
        for (; left ? s >= c : s <= c; s += left ? -1 : 1) {
          const R = lee * rise[s];
          if (!(R > 0)) continue;
          while (n > 0 && reach[n - 1] <= R) n--;            // nearer and reaching at least as far: the older one is done
          at[n] = s; reach[n++] = R;
        }
        let best = 0;
        for (let q = 0; q < n; q++) best = Math.max(best, 1 - (Math.abs(c - at[q]) * ST) / reach[q]);
        G[j * nx + i] = rise[c] > 0 ? SOLID : Math.round(best * 4);
      }
    }
    // a cell in the solid takes the level of the air beside it, two cells deep (100 + level: taken in this pass)
    const down = left ? -1 : 1, air = (/** @type {number} */ i, /** @type {number} */ j) => (i < 0 || j < 0 || i >= nx || j >= ny ? SOLID : G[j * nx + i]);
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0, q = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) {
        if (G[q] !== SOLID) continue;
        const up = air(i, j - 1), lw = air(i + down, j), ww = air(i - down, j), dn = air(i, j + 1);
        const v = up <= 4 ? up : lw <= 4 ? lw : ww <= 4 ? ww : dn;
        if (v <= 4) G[q] = 100 + v;
      }
      for (let q = 0; q < G.length; q++) if (G[q] >= 100 && G[q] !== SOLID) G[q] -= 100;
    }
    for (let q = 0; q < G.length; q++) if (G[q] === SOLID) G[q] = 0;
  }
  bake();
  return {
    level(x, y) {
      const i = Math.floor((x - x0) / cell), j = Math.floor((y - y0) / cell);
      return i < 0 || j < 0 || i >= nx || j >= ny ? 0 : G[j * nx + i];
    },
    bake,
  };
}
