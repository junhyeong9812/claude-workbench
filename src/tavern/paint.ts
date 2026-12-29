import { zToByte } from "./pixelcore/gfx/depth.js";
import type { PixelBuf } from "./pixelcore/gfx/pixelbuf.js";
import { patternOf } from "./pixelcore/paint/form-material.js";
import { paintSurfaces } from "./pixelcore/paint/form-surface.js";
import { arcPoints, createSlantView, type Shape, type SlantMaterial, type SlantRow, type SlantThing } from "./pixelcore/paint/slant.js";
import { lightOf } from "./colors";
import { CELL, toScreen } from "./layout";

export const SEED = 7;

/**
 * 바닥을 비스듬히 보는 시점. 단위는 1/8칸(가로 1px)이다. 바닥에서 1px 높을 때마다 깊이가 한 단계 가까워져서,
 * 어떤 순서로 그려도 화면 아래쪽에 선 것이 앞을 가린다. 캐릭터는 `batch.pinZ(FLOOR_Z, 발의 화면 y)`로 끼워 넣는다.
 */
const corner = toScreen(0, 0);
const axis = (a: number, b: number) => [toScreen(a, b).x - corner.x, toScreen(a, b).y - corner.y];
const slantFrom = (x: number, y: number) => createSlantView({ a: axis(1 / CELL, 0), b: axis(0, 1 / CELL), x: corner.x - x, y: corner.y - y });
export const slant = slantFrom(0, 0);
export const FLOOR_Z = zToByte(slant.floor.z);

type Finish = { pattern?: object; wear?: number };
export const material = (ramp: number[], body: number, o: Finish = {}): SlantMaterial => ({
  ramp,
  body: Math.max(0, Math.min(ramp.length - 1, body)),
  light: lightOf(ramp),
  seed: SEED,
  ...o,
});
/** 한 재질의 세 면: 윗면이 가장 밝고 오른쪽 면이 가장 어둡다. */
export const solid = (ramp: number[], body: number, o: Finish & { top?: Finish } = {}) => {
  const { top, ...side } = o;
  return {
    material: material(ramp, body, side),
    faces: {
      top: material(ramp, body + 2, top ?? {}),
      "a+": material(ramp, body - 1, side),
    },
  };
};
export const grain = (length: number, breadth = 2) => patternOf("streaks", { cell: [length, breadth], seed: SEED });

/** 지어 놓은 것들. 등불을 막는 자리는 모든 그림이 끝난 뒤에 적는다. */
export class Builder {
  private things: SlantThing[] = [];
  /** `pb`의 px로 센 시점. */
  readonly slant;
  /** `pb`의 왼쪽 위는 장면의 `at`이다. */
  constructor(readonly pb: PixelBuf, readonly at: { x: number; y: number }) {
    this.slant = slantFrom(at.x, at.y);
  }
  /** `lampsPass`: 등불을 막지 않는다 — 등을 단 기둥처럼 불빛 바로 곁에 선 가는 것. */
  build(rows: SlantRow[], o: { lampsPass?: boolean } = {}) {
    const thing = this.slant.build(rows);
    paintSurfaces(this.pb, thing.surfaces);
    if (!o.lampsPass) this.things.push(thing);
  }
  /** 바닥에 깔린 것: 캐릭터보다 늘 뒤에 있다. */
  flat(a0: number, b0: number, a1: number, b1: number, m: SlantMaterial, reshape?: (s: Shape) => Shape) {
    const { surfaces } = this.slant.build([{ kind: "lean", foot: [a0, b0, 0, a1, b0, 0], top: [a0, b1, 0, a1, b1, 0], material: m }]);
    // 가장자리의 들쭉날쭉한 꼴은 px의 자리가 정하므로, 장면의 자리로 옮겨 다듬는다
    const move = (shape: Shape, way: number): Shape => ({ ...shape, x: shape.x + this.at.x * way, y: shape.y + this.at.y * way });
    paintSurfaces(this.pb, reshape ? surfaces.map((s) => ({ ...s, shape: move(reshape(move(s.shape, 1)), -1) })) : surfaces);
  }
  /** 그리지 않고 등불만 막는다. 벽은 면보다 안쪽에서 막아야 면 위의 빛에 줄무늬가 지지 않는다. */
  stopLamps(rows: SlantRow[]) {
    this.things.push(this.slant.build(rows));
  }
  /** 바닥에 깔린 둥근 것. */
  disc(a: number, b: number, r: number, m: SlantMaterial) {
    const plan = arcPoints(a, b, r, r, 0, 360, 40);
    paintSurfaces(this.pb, this.slant.build([{ kind: "prism", plan, h: [-1, 0], material: m, edge: 0 }]).surfaces.filter((s) => s.face === "top"));
  }
  blockLamps() {
    for (const t of this.things) t.block(this.pb);
  }
}

/** 글자로 찍은 작은 물건. 가운데 아래가 (a, b)에서 h px 뜬 곳에 놓인다. `colors`는 글자 → [램프, 단계]. */
export function sprite({ pb, slant }: Builder, a: number, b: number, h: number, rows: string[], colors: Record<string, [number[], number]>) {
  const [x, y] = slant.pt(a, b, h);
  const left = Math.round(x - rows[0].length / 2);
  const bottom = Math.round(y);
  rows.forEach((row, j) => {
    const up = rows.length - 1 - j;
    [...row].forEach((ch, i) => {
      if (!colors[ch]) return;
      const [ramp, step] = colors[ch];
      pb.brush({ z: slant.byte(h + up + 1) / 255, occ: 0, emis: 0, nx: 0, ny: 0.4, mat: lightOf(ramp) });
      pb.put(left + i, bottom - 1 - up, ramp[Math.min(step, ramp.length - 1)]);
    });
  });
}

/** 옆에서 본 그림. (x, y)가 밑동이다. */
export type Cutout = { pb: PixelBuf; x: number; y: number };
/** 옆에서 본 그림(나무)을 바닥의 (a, b)에 세운다. */
export function stand({ pb, slant }: Builder, a: number, b: number, cut: Cutout) {
  const [left, top] = slant.pt(a, b).map(Math.round).map((v, i) => v - [cut.x, cut.y][i]);
  const { w, h, aux } = cut.pb;
  const mat = cut.pb.needMat();
  const into = pb.needMat();
  for (let y = Math.max(0, -top); y < Math.min(h, pb.h - top); y++)
    for (let x = Math.max(0, -left); x < Math.min(w, pb.w - left); x++) {
      const [from, i] = [y * w + x, (y + top) * pb.w + x + left];
      if (!aux[from * 4]) continue;
      const z = slant.byte(Math.max(1, cut.y - y));
      if (pb.aux[i * 4] && pb.aux[i * 4] < z) continue;
      pb.albedo.set(cut.pb.albedo.subarray(from * 4, from * 4 + 3), i * 4);
      pb.albedo[i * 4 + 3] = 0;
      pb.aux[i * 4] = z;
      pb.aux[i * 4 + 1] = aux[from * 4 + 1];
      // 옆에서 본 그림의 법선은 바닥을 내려다보는 시점에는 너무 세다
      for (const k of [2, 3]) pb.aux[i * 4 + k] = 128 + Math.round((aux[from * 4 + k] - 128) * 0.55);
      into[i * 2] = mat[from * 2];
      into[i * 2 + 1] = 0;
    }
}
