// 손으로 찍은 점그림의 종이. 글자 하나가 1px이고, 원점은 두 발 사이의 바닥이다(y는 위가 음수).
import { INK, LETTERS } from "./inks";

const W = 56;
const H = 56;
const OX = 28;
const OY = 46;

export type Paint = [ramp: number[], step: number];
/** 가로로 이어진 같은 색 한 토막. 발 밑 가운데에서 잰 자리다. */
export type Run = { x: number; y: number; w: number; h: number; color: number; ramp: number[] };
/** 다 찍은 그림 하나. */
export type Picture = { runs: Run[] };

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
  /** 검은 테두리를 둘러 다른 종이 위에 놓는다. */
  over(under: Dots, { flip = false, dy = 0, outline = true } = {}) {
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? undefined : this.cells[y * W + x]);
    const ink: Paint = [[INK], 0];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const edge = outline && (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1));
        const paint = at(x, y) ?? (edge ? ink : undefined);
        const to = y + dy;
        if (paint && to >= 0 && to < H) under.cells[to * W + (flip ? 2 * OX - x : x)] = paint;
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
