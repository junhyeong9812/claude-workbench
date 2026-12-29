// 펫의 몸을 그리는 도우미 — 걸음과 다리, 목도리와 눈, 둥근 덩어리와 휘는 관. 동물 파일이 함께 쓴다.
import { footAt, rowsDown } from "./adventurer";
import type { Dots, Fill, Point } from "./dots";
import type { Pen, View } from "./petparts";

// ── 걸음. 디딘 발은 바닥에 붙어 있고, 뜬 발은 앞으로 간다
/** 발 하나가 제자리에서 옮겨 간 px. phase: 다른 발보다 앞선 px. */
export function stepAt({ q, stride, back, walking }: View, phase: number) {
  if (!walking) return { x: 0, y: 0, down: true };
  const { ahead, lift } = footAt(q + phase, stride / 4);
  return { x: ahead, y: rowsDown(q, ahead, back) - lift, down: (q + phase) % stride < stride / 2 };
}
/** 뛰기: 앞의 1/3은 바닥을 딛고 웅크리고, 나머지는 떠 있다. 발은 딛는 동안 제자리에 남는다(x, y가 발의 자리). */
export function hop({ walking, q, stride, back }: View, high: number) {
  const ground = Math.floor(stride / 3);
  if (!walking) return { up: 0, squat: 0, x: 0, y: 0, air: false };
  if (q < ground) {
    const x = Math.round(ground / 2) - q;
    return { up: 0, squat: q < ground - 2 ? 1 : 0, x, y: rowsDown(q, x, back), air: false };
  }
  const t = (q - ground) / (stride - ground);
  const up = -Math.round(Math.sin(t * Math.PI) * high);
  return { up, squat: 0, x: Math.round((t - 0.5) * ground), y: up, air: true };
}
/** 걸을 때 한 걸음에 한 번 1px 떠오른다. */
export const bob = ({ walking, q, stride }: View) => (walking && q % (stride / 2) < stride / 4 ? -1 : 0);
/** 머리의 높이: 걸을 때는 몸을 따르고, 서 있을 때는 숨을 쉰다. */
export const nodOf = ({ walking, q }: View, up: number) => (walking ? up : -(q % 2));
/** 나는 높이: 날갯짓에 맞춰 1px 오르내린다. */
export const float = ({ walking, q }: View, high: number) => (walking ? -high - (q % 8 < 4 ? 0 : 1) : 0);
/** 날갯짓의 네 박자: 0 위, 1 가운데, 2 아래. */
export const beatOf = (q: number, each = 4) => [0, 1, 2, 1][Math.floor(q / each) % 4];
/** 날갯짓을 따라 몸이 떠오르는 px. 날개보다 한 박자 늦다. */
export const riseOf = (q: number) => [0, 1, 1, 0][Math.floor(q / 4) % 4];

// ── 다리
export type Foot = [x: number, y: number, phase: number, far: boolean];
/** 몸에 붙은 자리(y - h)에서 발까지 이어진 다리. 먼 발부터 적는다. sole: 발끝만 다른 색. */
export function feet({ layer, put, foot = put }: Pen, v: View, spots: Foot[], w: number, h: number, near: string, far: string, sole?: string) {
  for (const [x, y, phase, away] of spots) {
    const at = stepAt(v, phase);
    const ch = away ? far : near;
    foot(layer().line(x + (w - 1) / 2, y - h, x + at.x + (w - 1) / 2, y + at.y - 2, ch, w).rect(x + at.x, y + at.y - 2, w, 2, sole ?? ch));
  }
}
/** 뒷모습의 네 발: 멀어지는 앞발은 오른쪽 위, 뒷발은 왼쪽 아래. */
export const pawsBack = ({ stride }: View): Foot[] => [[3, -4, stride / 2, true], [-6, -1, 0, true], [6, -2, 0, false], [-3, 1, stride / 2, false]];
/** 뒷모습의 두 발. */
export const solesBack = ({ stride }: View): Foot[] => [[3, 0, stride / 2, true], [-5, 2, 0, false]];
/** 새의 다리: 가는 정강이와 앞으로 뻗은 발가락. knee: 무릎이 뒤로 꺾인 px. */
export function shanks({ layer, put, foot = put }: Pen, v: View, spots: Foot[], h: number, near: string, far: string, { toe = 3, w = 1, knee = 0 } = {}) {
  for (const [x, y, phase, away] of spots) {
    const at = stepAt(v, phase);
    const ch = away ? far : near;
    const [fx, fy] = [x + at.x, y + at.y - 1];
    const [kx, ky] = [Math.round(x + at.x / 2) - knee, Math.round(fy - h / 2)];
    foot(layer().line(x, y - h, kx, ky, ch, w).line(kx, ky, fx, fy, ch, w).rect(fx, fy, toe, 1, ch));
  }
}
/** 두 발을 모아 뛰는 새의 다리. */
export function perch({ layer, put }: Pen, x: number, y: number, h: number, ch: string, xs: number[], toe = 3) {
  for (const s of xs) put(layer().line(s + 1, -h, s + x, 0, ch).rect(s + x, 0, toe, 1, ch), 0, y);
}
export type Leg = [hipX: number, hipY: number, kneeX: number, kneeY: number, footX: number, footY: number, phase: number];
/** 벌레의 꺾인 다리. */
export function crawl({ layer, put, foot = put }: Pen, v: View, legs: Leg[], ch: string, sole = ch) {
  for (const [hx, hy, kx, ky, fx, fy, phase] of legs) {
    const at = stepAt(v, phase);
    const bend = Math.round(at.x / 2);
    foot(layer().line(hx, hy, kx + bend, ky, ch).line(kx + bend, ky, fx + at.x, fy + at.y - 1, ch).rect(fx + at.x, fy + at.y - 2, 1, 2, sole));
  }
}

// ── 얼굴과 목
export const SCARF: Fill = (u) => (u < 0.2 ? "2" : u > 0.58 ? "4" : "3");
/** 목도리: 왼쪽 끝, 오른쪽 끝, 윗줄. 양 끝은 edge, 가운데(mid)는 sag만큼 내려온다. */
export const scarf = (layer: () => Dots, x0: number, x1: number, y: number, { sag = 4.6, edge = 3, mid = (x0 + x1) / 2 } = {}) =>
  layer().blob([[x0, y], [x1, y], [x1, y + edge], [mid, y + sag], [x0, y + edge]], SCARF);
export const eyes = (d: Dots, x1: number, x2: number, y: number, h = 3) => { for (const x of [x1, x2]) d.rect(x, y, 2, h, "K").rect(x + 1, y, 1, 1, "e"); };

// ── 덩어리
/** 왼쪽 그늘, 가운데, 오른쪽 빛. */
export const tones = (dark: string, mid: string, light: string): Fill => (u, v) => (u < 0.24 ? dark : u > 0.5 && u < 0.85 && v < 0.55 ? light : mid);
/** 타원의 점들. `blob`에 넘긴다. */
export const round = (x: number, y: number, rx: number, ry: number): Point[] =>
  Array.from({ length: 20 }, (_, i) => [x + Math.cos((i * Math.PI) / 10) * rx, y + Math.sin((i * Math.PI) / 10) * ry]);
/** 털이 삐죽삐죽한 타원의 점들. even과 odd는 번갈아 곱하는 반지름의 배수다. */
export const shaggy = (x: number, y: number, rx: number, ry: number, even: number, odd: number): Point[] =>
  Array.from({ length: 28 }, (_, i) => { const turn = (i / 28) * Math.PI * 2, r = i % 2 ? odd : even; return [x + Math.cos(turn) * rx * r, y + Math.sin(turn) * ry * r]; });
/** 타원 덩어리. */
export const ball = (d: Dots, x: number, y: number, rx: number, ry: number, fill: Fill, inside = false) => d.poly(round(x, y, rx, ry), fill, inside);
/** 몸의 가운데(x = 0.5)에서 s쪽(-1 왼쪽, 1 오른쪽)으로 n px. */
export const side = (s: number, n: number) => 0.5 + s * n;
/** 오른쪽에 적은 점들을 s쪽으로 옮긴다. */
export const sided = (s: number, points: Point[]): Point[] => points.map(([x, y]) => [s < 0 ? 1 - x : x, y]);
export type Knot = [x: number, y: number, r: number];
/** 점들을 지나는, 굵기가 변하는 관. t는 처음부터 끝까지(0–1), lit는 왼쪽 아래 그늘(-1)에서 오른쪽 위 빛(1). */
export function tube(d: Dots, knots: Knot[], fill: string | ((t: number, lit: number) => string)) {
  const last = knots.length - 1;
  const at = (i: number) => knots[Math.max(0, Math.min(last, i))];
  const spots: Knot[] = [];
  for (let n = 0; n <= last * 12; n++) {
    const [i, t] = [Math.floor(n / 12), (n % 12) / 12];
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const along = (k: 0 | 1 | 2) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - e[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + e[k]) * t ** 3);
    spots.push([along(0), along(1), Math.max(0.6, along(2))]);
  }
  for (let y = -40; y < 6; y++)
    for (let x = -20; x < 20; x++) {
      let [near, n] = [1, -1];
      spots.forEach(([sx, sy, r], i) => { const far = Math.hypot(x + 0.5 - sx, y + 0.5 - sy) / r; if (far < near) [near, n] = [far, i]; });
      if (n < 0) continue;
      const [sx, sy, r] = spots[n];
      d.put(x, y, typeof fill === "string" ? fill : fill(n / (spots.length - 1), (x + 0.5 - sx - (y + 0.5 - sy)) / r / 1.4));
    }
  return d;
}
