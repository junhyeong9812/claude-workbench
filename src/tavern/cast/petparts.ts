// 펫이 함께 쓰는 것 — 동물 하나를 적는 꼴, 목도리와 눈과 발, 그리고 짐과 도구.
// 동물은 몸과 짐을 두는 자리만 정하고, 짐과 도구는 여기서 한 번만 그린다.
import { footAt, rowsDown } from "./adventurer";
import type { Dots, Fill } from "./dots";

/** 두루마리 = 받은 일, 꾸러미 = 가져온 결과, 널빤지 = 구현하며 나르는 짐. */
export type Cargo = "scroll" | "parcel" | "planks";
/** sniff = 발자국을 살핌, inspect = 종이를 펴 놓고 돋보기로 봄, take = 두루마리를 받음. step: 걷기는 1px에 하나(0–11), 그 밖은 0–3. */
export type PetPose = { act: "stand" | "walk" | "sniff" | "inspect" | "take"; step: number; cargo?: Cargo };
/** 걸음의 길이: 앞뒤로 3px, 한 바퀴에 12px. */
export const PET_STRIDE = 12;

export type View = { back: boolean; act: PetPose["act"]; q: number; walking: boolean; cargo?: Cargo };
export type Pen = { layer: () => Dots; put: (d: Dots, dx?: number, dy?: number) => void };
/** 짐의 왼쪽 위 자리. behind: 몸보다 먼저 그려 뒤로 보낸다. */
export type Hold = { x: number; y: number; behind?: boolean };
export type Animal = {
  /** 바닥에서 머리 끝까지의 px. 이름표와 몸의 자리를 잡는 데 쓴다. */
  tall: number;
  hold(v: View): Record<Cargo, Hold>;
  body(pen: Pen, v: View): void;
  /** 짐이나 돋보기를 쥔 손. 앞모습에서는 짐 위에, 뒷모습에서는 몸 뒤에 그린다. */
  hands?(pen: Pen, v: View): void;
};

/** 동물 하나를 짐과 함께 찍는다. 앞모습: 바닥 → 몸 → 짐 → 손. 뒷모습: 바닥 → 짐 → 손 → 몸. */
export function drawAnimal(animal: Animal, pen: Pen, v: View) {
  const spots = animal.hold(v);
  // 받기의 마지막 장면은 이미 손에 든 두루마리다
  const caught = v.act === "take" && v.q % 4 === 3;
  const cargo = v.act !== "take" ? v.cargo : caught ? "scroll" : undefined;
  const load = (behind: boolean) => { if (cargo && !!spots[cargo].behind === behind) LOADS[cargo](pen, spots[cargo]); };
  const read = () => { paper(pen, v.back); lens(pen, v, !!animal.hands); };
  if (v.act === "sniff") prints(pen, v.back);
  if (v.act === "inspect" && v.back) read();
  load(true);
  if (v.back) animal.hands?.(pen, v);
  animal.body(pen, v);
  if (v.act === "inspect" && !v.back) read();
  if (v.act === "take" && !caught) {
    // 주인의 손 높이에서 두루마리를 드는 자리까지 내려온다
    const t = [0, 0.3, 0.65][v.q % 4], [x, y] = [12, v.back ? -34 : -31];
    LOADS.scroll(pen, { x: Math.round(x + (spots.scroll.x - x) * t), y: Math.round(y + (spots.scroll.y - y) * t) });
  }
  load(false);
  if (!v.back) animal.hands?.(pen, v);
}

// ── 몸
export const SCARF: Fill = (u) => (u < 0.2 ? "2" : u > 0.58 ? "4" : "3");
/** 왼쪽 그늘, 가운데, 오른쪽 빛. */
export const tones = (dark: string, mid: string, light: string): Fill => (u, v) => (u < 0.24 ? dark : u > 0.5 && u < 0.85 && v < 0.55 ? light : mid);
export const eyes = (d: Dots, x1: number, x2: number, y: number, h = 3) => { for (const x of [x1, x2]) d.rect(x, y, 2, h, "K").rect(x + 1, y, 1, 1, "e"); };

/** 걸음 q에서 발 하나가 제자리에서 옮겨 간 px. 디딘 발은 바닥에 붙어 있고, 뜬 발은 앞으로 간다. */
export function stepAt(q: number, phase: number, back: boolean) {
  const { ahead, lift } = footAt(q + phase, PET_STRIDE / 4);
  return { x: ahead, y: rowsDown(q, ahead, back) - lift, down: (q + phase) % PET_STRIDE < PET_STRIDE / 2 };
}
export type Foot = { x: number; y: number; phase: number; far: boolean };
/** 몸에 붙은 자리(y - h)에서 발까지 이어진 다리. 먼 발부터 적는다. */
export function feet({ layer, put }: Pen, v: View, spots: Foot[], w: number, h: number, near: string, far: string, dx = 0) {
  for (const f of spots) {
    const at = v.walking ? stepAt(v.q, f.phase, v.back) : { x: 0, y: 0 };
    const ch = f.far ? far : near;
    put(layer().line(f.x + (w - 1) / 2, f.y - h, f.x + at.x + (w - 1) / 2, f.y + at.y - 2, ch, w).rect(f.x + at.x, f.y + at.y - 2, w, 2, ch), dx);
  }
}

// ── 짐
const LOADS: Record<Cargo, (pen: Pen, at: Hold) => void> = {
  scroll: ({ layer, put }, { x, y }) => put(layer().rect(x + 1, y, 11, 4, "q").rect(x + 1, y + 3, 11, 1, "P").rect(x, y - 1, 2, 6, "k").rect(x + 11, y - 1, 2, 6, "k").rect(x + 5, y, 3, 4, "z").rect(x + 6, y + 1, 1, 2, "R")),
  /** 끈은 주인의 색이다. */
  parcel: ({ layer, put }, { x, y }) => put(layer().rect(x, y, 12, 9, "f").rect(x, y, 12, 2, "F").rect(x, y + 2, 3, 7, "k").rect(x + 5, y, 2, 9, "3").rect(x, y + 4, 12, 1, "3").rect(x + 3, y - 2, 2, 2, "4").rect(x + 7, y - 2, 2, 2, "4").rect(x + 5, y - 1, 2, 1, "2")),
  /** 널빤지 두 장. 몸보다 길어서 양쪽으로 비어져 나온다. 자리는 위에 놓인 장의 왼쪽 위다. */
  planks: ({ layer, put }, { x, y }) => { for (const [bx, by] of [[x - 2, y + 4], [x, y]]) put(layer().rect(bx, by, 27, 3, "r").rect(bx, by, 27, 1, "F").rect(bx + 4, by + 2, 6, 1, "k").rect(bx + 15, by + 1, 7, 1, "k").rect(bx + 25, by, 2, 3, "P")); },
};

// ── 도구
/** 코앞의 바닥에 찍힌 발자국. */
function prints({ layer, put }: Pen, back: boolean) {
  for (const [x, y] of back ? [[19, -10], [23, -14]] : [[17, 1], [22, 5]]) put(layer().rect(x, y, 3, 2, "L").rect(x - 1, y - 2, 1, 1, "L").rect(x + 1, y - 2, 1, 1, "L").rect(x + 3, y - 2, 1, 1, "L"));
}
/** 바닥에 편 종이. */
function paper({ layer, put }: Pen, back: boolean) {
  const [x, y] = back ? [8, -9] : [5, 3];
  const d = layer().poly([[x, y], [x + 11, y - 5], [x + 18, y - 1], [x + 7, y + 5]], "q");
  for (const [i, long] of [[0, 5], [1, 7], [2, 4]]) d.line(x + 4 + i * 2, y + i, x + 4 + i * 2 + long, y - Math.round(long / 2) + i, "p");
  put(d);
}
const lensAt = (v: View) => ({ x: (v.back ? 14 : 11) + [0, 2, 4, 2][v.q % 4], y: v.back ? -24 : -10 });
/** 돋보기 자루의 끝. 손으로 쥐는 동물은 여기까지 팔을 뻗는다. */
export const gripAt = (v: View) => { const { x, y } = lensAt(v); return { x: x - 1, y: y + 7 }; };
/** 종이 위를 오가는 돋보기. held: 손으로 쥐면 자루가 몸 쪽으로 간다. */
function lens({ layer, put }: Pen, v: View, held: boolean) {
  const { x, y: base } = lensAt(v);
  const y = held ? base - 3 : base;
  const d = held ? layer().line(x + 1, y + 7, x - 2, y + 10, "L", 2) : layer().line(x + 6, y + 7, x + 9, y + 10, "L", 2);
  put(d.blob([[x + 4, y - 0.6], [x + 8.6, y + 4], [x + 4, y + 8.6], [x - 0.6, y + 4]], "G").blob([[x + 4, y + 1], [x + 7, y + 4], [x + 4, y + 7], [x + 1, y + 4]], "c").rect(x + 2, y + 2, 2, 1, "e").rect(x + 2, y + 3, 1, 1, "e"));
}
