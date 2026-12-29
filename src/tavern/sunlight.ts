import type { PixelBuf } from "./pixelcore/gfx/pixelbuf.js";
import { mixHex } from "./pixelcore/core/math.js";
import { hexToLinear } from "./pixelcore/gfx/palette.js";
import { outdoorTones, RAMPS } from "./colors";
import type { Daylight } from "./daylight";
import { linear, sunRay } from "./daylight";
import { CELL, ROOM } from "./layout";
import { FLOOR_Z, slant } from "./paint";
import { GLASS, WINDOW_H, WINDOWS } from "./room";
import { type castersOf, YARD_LIGHTS } from "./yard";

const A = ROOM.a * CELL;
const B = ROOM.b * CELL;

const stepOf = new Map<number, [ramp: number[], step: number]>();
for (const ramp of RAMPS) ramp.forEach((c, i) => stepOf.set(c, [ramp, i]));

/**
 * 해와 달이 만드는 그림: 밖에는 그림자, 안에는 창으로 든 빛, 유리에는 하늘색. `painted`는 빛을 받기 전의 색이고
 * 결과를 `pb`의 색과 재질에 쓴다. `pb`의 왼쪽 위는 장면의 `at`이다. 픽셀마다 선 자리와 높이를 알기 때문에 해 쪽으로 되짚어 무엇에 막히는지 본다.
 */
export function paintSunlight(pb: PixelBuf, at: { x: number; y: number }, casters: Casters, painted: { albedo: Uint8Array; mat: Uint8Array }, look: Daylight, hour: number) {
  const ray = sunRay(hour);
  const rise = 1 / (ray.reach * slant.unit); // 바닥 단위 하나를 되짚을 때 오르는 px
  const shade = look.key.strength > 0.4 ? -2 : -1;
  const glow = look.window > 0.6 ? 2 : 1;
  const { albedo, aux } = pb;
  const from = painted.albedo;
  const mat = pb.needMat();
  mat.set(painted.mat);
  const night = look.dark > 0 ? yardLight(look) : null;
  const seam = SEAM * look.dark ** 2; // 해 질 녘의 넓은 햇빛에서는 점이 어지럽다
  const shadow = shadows(pb, at, casters, ray, rise);
  for (let y = at.y, i = 0; y < at.y + pb.h; y++)
    for (let x = at.x; x < at.x + pb.w; x++, i += 4) {
      const color = (from[i] << 16) | (from[i + 1] << 8) | from[i + 2];
      let out = color;
      const h = FLOOR_Z - aux[i];
      if (color === GLASS) {
        const [a, b] = slant.plan(x, y, h);
        const down = (WINDOW_H.top - h) / (WINDOW_H.top - WINDOW_H.sill);
        // 사선으로 스치는 빛줄기 하나가 유리를 유리로 보이게 한다
        const streak = (Math.floor(a + b + h * 0.8) % 26) < 4 ? 1 : 0;
        out = look.sky[Math.max(0, Math.min(3, Math.floor(down * 4) + streak))];
      } else {
        const tone = stepOf.get(color);
        if (tone) {
          const [a, b] = slant.plan(x + 0.5, y + 0.5, h);
          const inside = a > -2 && a < A && b > -2 && b < B; // 벽면은 어림 때문에 0을 조금 벗어난다
          const d = inside ? windowLight(a, b, h, ray, rise) * glow : h === 0 && shadow[i >> 2] ? shade : 0;
          const step = Math.max(0, Math.min(tone[0].length - 1, tone[1] + Math.round(d)));
          out = tone[0][step];
          const tones = !inside && night && outdoors.get(mat[i >> 1]);
          if (tones) {
            const lit = night.lamps(x, y + h);
            const grain = bayer(x, y) - 0.5;
            mat[i >> 1] = tones[dithered(night.warmth(lit), grain)];
            // 땅에서는 밝기의 경계도 점으로 푼다: 칠한 색을 이웃 단계 쪽으로 조금 옮겨 두면 엔진이 고르는 단계가 점마다 갈린다
            const next = tone[0][step + Math.sign(grain)];
            if (h === 0 && next !== undefined) out = mixHex(out, next, Math.abs(grain) * 2 * seam * Math.min(1, lit / 0.08));
          }
        }
      }
      albedo[i] = out >> 16;
      albedo[i + 1] = (out >> 8) & 255;
      albedo[i + 2] = out & 255;
    }
}

/** 등불의 색(선형 rgb). */
export const FLAME = hexToLinear(0xffa250);
const outdoors = outdoorTones();

/** 등불이 닿는 땅에서 밝기 한 단계의 경계가 점으로 풀리는 너비(단계의 비율). */
const SEAM = 0.15;

/**
 * 바깥의 빛. `lamps`는 바닥의 화면 자리에 닿는 등불의 세기(줄어드는 꼴은 엔진의 soft 등불을 따른다),
 * `warmth`는 그만큼 닿았을 때의 색조: 0 달빛, 1 흰빛, 2 등불빛.
 */
function yardLight(look: Daylight) {
  const [fill, key] = [linear(look.fill), linear(look.key)];
  const [r, b] = [0, 2].map((k) => fill[k] + key[k] * 0.6);
  const sources = YARD_LIGHTS.map((l) => ({ ...l, at: slant.pt(l.a, l.b), power: l.power * look.dark * 3 }));
  const lamps = (x: number, y: number) => {
    let lit = 0;
    for (const { at, h, radius, power } of sources) {
      const far = ((x - at[0]) ** 2 + ((y - at[1]) * 2) ** 2 + h * h * 1.33) / (radius * 1.04) ** 2;
      const u = 0.32 * (1 + far / 1.52) ** -1.5;
      lit += power * (u > 0.15 ? 0.15 + (u - 0.15) * 1.6 : Math.max(0, u - 0.06) * 1.67);
    }
    return lit;
  };
  const warmth = (lit: number) => {
    const hue = Math.log((r + FLAME[0] * lit) / (b + FLAME[2] * lit));
    return 1 + (hue < 0 ? hue / 0.9 : hue / 0.4);
  };
  return { lamps, warmth };
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bayer = (x: number, y: number) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
/** 두 단계 사이의 값을 점의 빈도로 옮긴다. 단계 가까이에서는 고른 면으로 남는다. */
function dithered(t: number, grain: number): number {
  const v = Math.max(0, Math.min(2, t));
  const low = Math.min(1, Math.floor(v));
  return (v - low - 0.5) / 0.8 > grain ? low + 1 : low;
}

type Ray = { a: number; b: number };
type Casters = ReturnType<typeof castersOf>;

/** 창으로 든 빛: 0 없음, 0.5 가장자리, 1 한가운데. */
function windowLight(a: number, b: number, h: number, ray: Ray, rise: number): number {
  let best = 0;
  if (ray.a > 0.05 && a > 1) best = pane(WINDOWS.left, b - (ray.b * a) / ray.a, h + (a / ray.a) * rise);
  if (ray.b > 0.05 && b > 1) best = Math.max(best, pane(WINDOWS.right, a - (ray.a * b) / ray.b, h + (b / ray.b) * rise));
  return best;
}
function pane(windows: { from: number; to: number }[], u: number, h: number): number {
  if (h < WINDOW_H.sill || h > WINDOW_H.top) return 0;
  for (const w of windows) {
    if (u < w.from || u > w.to) continue;
    const mid = Math.abs(u - (w.from + w.to) / 2);
    if (mid < 1.5 || Math.abs(h - (WINDOW_H.sill + WINDOW_H.top) / 2 - 3) < 1) return 0;
    return Math.min(u - w.from, w.to - u, h - WINDOW_H.sill, WINDOW_H.top - h) < 1.5 ? 0.5 : 1;
  }
  return 0;
}

/** 바닥에 그림자가 지는 픽셀. 서 있는 것 위에는 드리우지 않는다. */
function shadows({ w, h }: PixelBuf, from: { x: number; y: number }, casters: Casters, ray: Ray, rise: number): Uint8Array {
  const out = new Uint8Array(w * h);
  /** 물건의 그림자가 닿을 수 있는 네모 안에서만 `hit`을 본다. */
  const cast = (a0: number, b0: number, a1: number, b1: number, top: number, hit: (a: number, b: number) => boolean) => {
    const [da, db] = [(ray.a * top) / rise, (ray.b * top) / rise];
    const corners = [a0, a1].flatMap((a) => [b0, b1].flatMap((b) => [slant.pt(a, b), slant.pt(a + da, b + db)]));
    const xs = corners.map(([x]) => x);
    const ys = corners.map(([, y]) => y);
    const [x0, x1] = [Math.max(from.x, Math.floor(Math.min(...xs))), Math.min(from.x + w, Math.ceil(Math.max(...xs)))];
    const [y0, y1] = [Math.max(from.y, Math.floor(Math.min(...ys))), Math.min(from.y + h, Math.ceil(Math.max(...ys)))];
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const at = (y - from.y) * w + x - from.x;
        if (out[at]) continue;
        const [a, b] = slant.plan(x + 0.5, y + 0.5);
        if (hit(a, b)) out[at] = 1;
      }
  };
  for (const c of casters.balls) {
    // 공을 반지름 1로 줄인 자리에서, 해 쪽으로 되짚은 반직선이 공과 만나는지 본다
    const [u, v, w] = [-ray.a / c.r, -ray.b / c.r, rise / c.rh];
    const size = u * u + v * v + w * w;
    cast(c.a - c.r, c.b - c.r, c.a + c.r, c.b + c.r, c.h + c.rh, (a, b) => {
      const [p, q, r] = [(a - c.a) / c.r, (b - c.b) / c.r, -c.h / c.rh];
      const along = p * u + q * v + r * w;
      return along < 0 && p * p + q * q + r * r - (along * along) / size < 1;
    });
  }
  for (const [a0, b0, a1, b1, h0, h1] of casters.boxes)
    cast(a0, b0, a1, b1, h1, (a, b) => {
      // 되짚은 거리 t마다 (a - ray.a·t, b - ray.b·t, rise·t). 세 축에서 상자 안에 있는 구간이 겹치면 막힌다
      const [ta, sa] = span(a - a0, a - a1, ray.a);
      const [tb, sb] = span(b - b0, b - b1, ray.b);
      return Math.min(sa, sb, h1 / rise) > Math.max(ta, tb, h0 / rise, 0.8);
    });
  return out;
}

/** 한 축에서 상자 안에 있는 구간 [들어감, 나감]. */
function span(p: number, q: number, dir: number): [number, number] {
  if (Math.abs(dir) < 1e-6) return p * q <= 0 ? [0, Infinity] : [Infinity, 0];
  return p / dir < q / dir ? [p / dir, q / dir] : [q / dir, p / dir];
}
