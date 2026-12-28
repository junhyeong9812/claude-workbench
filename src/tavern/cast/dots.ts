// 손으로 찍은 점그림의 종이. 글자 하나가 1px이고, 원점은 두 발 사이의 바닥이다(y는 위가 음수).
import { LETTERS, rimOf } from "./inks";

const W = 56;
const H = 56;
const OX = 28;
const OY = 46;

export type Paint = [ramp: number[], step: number];
/** 가로로 이어진 같은 색 한 토막. 발 밑 가운데에서 잰 자리다. */
export type Run = { x: number; y: number; w: number; h: number; color: number; ramp: number[] };
/** 다 찍은 그림 하나. */
export type Picture = { runs: Run[] };

export type Point = [x: number, y: number];
/** 글자 하나, 또는 자리마다의 글자. u는 그 줄에서의 가로 자리, v는 세로 자리(0–1). */
export type Fill = string | ((u: number, v: number) => string);

export class Dots {
  private readonly cells: (Paint | undefined)[] = new Array(W * H);
  constructor(private readonly own: Record<string, Paint> = {}) {}

  put(x: number, y: number, ch: string) {
    const paint = this.own[ch] ?? LETTERS[ch];
    const i = (y + OY) * W + x + OX;
    if (paint && x + OX >= 0 && x + OX < W && i >= 0 && i < W * H) this.cells[i] = paint;
  }
  /** 글자 그림을 왼쪽 위 (x, y)에 찍는다. 점(.)은 비운 자리다. */
  stamp(rows: string[], x: number, y: number) {
    rows.forEach((row, j) => [...row].forEach((ch, i) => this.put(x + i, y + j, ch)));
    return this;
  }
  rect(x: number, y: number, w: number, h: number, ch: string) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.put(x + i, y + j, ch);
    return this;
  }
  /** 다각형. `inside`면 이미 칠한 칸에만 칠한다. */
  poly(points: Point[], fill: Fill, inside = false) {
    const [top, bottom] = [Math.floor(Math.min(...points.map((p) => p[1]))), Math.ceil(Math.max(...points.map((p) => p[1])))];
    for (let y = top; y <= bottom; y++) {
      const mid = y + 0.5;
      const cuts: number[] = [];
      points.forEach(([ax, ay], i) => {
        const [bx, by] = points[(i + 1) % points.length];
        if (ay <= mid !== by <= mid) cuts.push(ax + ((mid - ay) / (by - ay)) * (bx - ax));
      });
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2)
        for (let x = Math.ceil(cuts[k] - 0.5); x + 0.5 < cuts[k + 1]; x++) {
          if (inside && !this.cells[(y + OY) * W + x + OX]) continue;
          this.put(x, y, typeof fill === "string" ? fill : fill((x + 0.5 - cuts[k]) / (cuts[k + 1] - cuts[k]), (mid - top) / (bottom - top)));
        }
    }
    return this;
  }
  /** 점들을 지나는 둥근 덩어리. */
  blob(points: Point[], fill: Fill, inside = false) {
    const n = points.length;
    const curve = points.flatMap((_, i) => {
      const [a, b, c, d] = [0, 1, 2, 3].map((k) => points[(i + n - 1 + k) % n]);
      const along = (t: number, k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
      return Array.from({ length: 8 }, (_, k): Point => [along(k / 8, 0), along(k / 8, 1)]);
    });
    return this.poly(curve, fill, inside);
  }
  /** 굵기 w의 막대. 어느 기울기든 끊기지 않는다. */
  line(x0: number, y0: number, x1: number, y1: number, ch: string, w = 1) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let k = 0; k <= n; k++) this.rect(Math.round(x0 + ((x1 - x0) * k) / n), Math.round(y0 + ((y1 - y0) * k) / n), w, 1, ch);
    return this;
  }
  /** 아래쪽 줄부터 조금씩 옆으로 민다 — 옷자락의 흔들림. */
  shear(from: number, to: number, by: number) {
    if (!by) return this;
    for (let y = from; y <= to; y++) {
      const move = Math.round((by * (y - from + 1)) / (to - from + 1));
      if (!move) continue;
      const row = this.cells.slice((y + OY) * W, (y + OY + 1) * W);
      for (let x = 0; x < W; x++) this.cells[(y + OY) * W + x] = row[x - move];
    }
    return this;
  }
  /** 다른 종이 위에 놓는다. 테두리는 검은 선이 아니라 맞닿은 물감의 어두운 색이다. */
  over(under: Dots, { flip = false, dx = 0, dy = 0, outline = true } = {}) {
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? undefined : this.cells[y * W + x]);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const beside = outline ? (at(x, y - 1) ?? at(x + 1, y) ?? at(x - 1, y) ?? at(x, y + 1)) : undefined;
        const paint = at(x, y) ?? (beside && rimOf(beside));
        const [tx, ty] = [flip ? 2 * OX - x - dx : x + dx, y + dy];
        if (paint && ty >= 0 && ty < H && tx >= 0 && tx < W) under.cells[ty * W + tx] = paint;
      }
    return under;
  }
  picture(): Picture {
    const runs: Run[] = [];
    let above = new Map<number, Run>();
    for (let y = 0; y < H; y++) {
      const row = new Map<number, Run>();
      for (let x = 0; x < W; ) {
        const paint = this.cells[y * W + x];
        const x0 = x++;
        if (!paint) continue;
        const [ramp, step] = paint;
        const color = ramp[step];
        while (x < W && this.cells[y * W + x]?.[0][this.cells[y * W + x]![1]] === color) x++;
        const up = above.get(x0);
        if (up && up.w === x - x0 && up.color === color) {
          up.h++;
          row.set(x0, up);
        } else {
          const run = { x: x0 - OX, y: y - OY, w: x - x0, h: 1, color, ramp };
          runs.push(run);
          row.set(x0, run);
        }
      }
      above = row;
    }
    return { runs };
  }
}
