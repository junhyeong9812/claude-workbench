// 펫 하나를 짐, 도구와 함께 찍는다. 동물은 몸과 짐을 두는 자리만 정하고, 짐과 도구는 여기서 한 번만 그린다.
import type { Dots } from "./dots";

/** 두루마리 = 받은 일, 꾸러미 = 가져온 결과, 널빤지 = 구현하며 나르는 짐. */
export type Cargo = "scroll" | "parcel" | "planks";
/** sniff = 발자국을 살핌, inspect = 종이를 펴 놓고 돋보기로 봄, take = 두루마리를 받음. step: 걷기는 나아간 px(0부터 그 동물의 stride - 1), 그 밖은 0–3. */
export type PetPose = { act: "stand" | "walk" | "sniff" | "inspect" | "take"; step: number; cargo?: Cargo };

/** q는 PetPose의 step이다. */
export type View = { back: boolean; act: PetPose["act"]; q: number; walking: boolean; cargo?: Cargo; stride: number };
/** 짐이 따라 움직이는 자리. */
type Part = "head" | "neck";
export type Pen = { layer: () => Dots; put: (d: Dots, dx?: number, dy?: number, part?: Part) => void; /** 바닥을 디딘 다리. 없으면 put으로 놓는다. */ foot?: (d: Dots, dx?: number, dy?: number) => void };
export type Move = { dx: number; dy: number };
/** 짐의 왼쪽 위 자리. behind: 몸이나 머리보다 먼저 그려 뒤로 보낸다. on: 그 자리와 함께 움직인다(없으면 자리를 그대로 쓴다). */
export type Hold = { x: number; y: number; behind?: "body" | "head"; on?: Part };
export type Animal = {
  /** 고르는 창에 보이는 이름. */
  name: string;
  /** 바닥에서 머리 끝까지의 px. 이름표와 몸의 자리를 잡는 데 쓴다. */
  tall: number;
  /** 걷거나 뛰거나 나는 동안 머리 끝이 `tall`보다 더 올라가는 px. 3px보다 적으면 적지 않는다. */
  leap?: number;
  /** 걸음 한 바퀴의 px. 4의 배수다. */
  stride: number;
  /** 종이를 볼 때 도구에서 비켜선 px. 그림자도 함께 옮긴다. */
  aside: number;
  /** 발자국을 살필 때 떠 있는 몸이 통째로 나아간 px. 그림자도 함께 옮긴다. */
  drift?: number;
  hold(v: View): Record<Cargo, Hold>;
  body(pen: Pen, v: View): void;
  /** 짐이나 돋보기를 쥔 손. 앞모습에서는 짐 위에, 뒷모습에서는 몸 뒤에 그린다. neck: 목이 옮겨 간 px. */
  hands?(pen: Pen, v: View, neck: Move): void;
  /** 받는 두루마리가 얼굴 앞을 가로지르지 않고 옆으로 내려온다. */
  beside?: boolean;
};

/** 동물 하나를 짐과 함께 찍는다. 앞모습: 바닥 → 몸 → 짐 → 손. 뒷모습: 바닥 → 짐 → 손 → 몸. */
export function drawAnimal(animal: Animal, pen: Pen, v: View) {
  const body: (Move & { d: Dots; part?: Part })[] = [];
  animal.body({ layer: pen.layer, put: (d, dx = 0, dy = 0, part) => void body.push({ d, dx, dy, part }) }, v);
  const moveOf = (part?: Part): Move => body.find((s) => part && s.part === part) ?? { dx: 0, dy: 0 };
  const holds = animal.hold(v);
  const spotOf = (cargo: Cargo) => { const { x, y, on } = holds[cargo], { dx, dy } = moveOf(on); return { x: x + dx, y: y + dy }; };
  // 받기의 마지막 장면은 이미 손에 든 두루마리다
  const caught = v.act === "take" && v.q % 4 === 3;
  const cargo = v.act !== "take" ? v.cargo : caught ? "scroll" : undefined;
  const load = (behind?: Hold["behind"]) => { if (cargo && holds[cargo].behind === behind) LOADS[cargo](pen, spotOf(cargo)); };
  const read = () => { paper(pen, v.back); lens(pen, v, !!animal.hands); };
  if (v.act === "sniff") prints(pen, v.back);
  if (v.act === "inspect" && v.back) read();
  load("body");
  if (v.back) animal.hands?.(pen, v, moveOf("neck"));
  const face = body.findIndex((s) => s.part);
  body.forEach((s, i) => { if (i === face) load("head"); pen.put(s.d, s.dx, s.dy); });
  if (v.act === "inspect" && !v.back) read();
  if (v.act === "take" && !caught) {
    // 주인의 손 높이에서 두루마리를 드는 자리까지 내려온다
    const t = [0, 0.3, 0.65][v.q % 4], [x, y] = [12, v.back ? -34 : -31], to = spotOf("scroll");
    LOADS.scroll(pen, { x: animal.beside ? x : Math.round(x + (to.x - x) * t), y: Math.round(y + (to.y - y) * t) });
  }
  load();
  if (!v.back) animal.hands?.(pen, v, moveOf("neck"));
}

// ── 짐
const LOADS: Record<Cargo, (pen: Pen, at: { x: number; y: number }) => void> = {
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
