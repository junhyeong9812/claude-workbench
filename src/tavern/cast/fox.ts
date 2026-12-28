// 여우 — 네발. 짐은 두 귀로 이고, 두루마리는 턱 밑에 문다.
import { footAt, rowsDown } from "./adventurer";
import { type Animal, PET_STRIDE, type Pen, type View } from "./petparts";

/** 여우의 네 발: 왼쪽 끝과 바닥 줄. 대각선 짝이 함께 디딘다. 먼 발부터. */
export function paws(walking: boolean, q: number, back: boolean) {
  const spots = back
    ? [{ x: 3, y: -4, k: 6, far: true }, { x: -6, y: -1, k: 0, far: true }, { x: 6, y: -2, k: 0, far: false }, { x: -3, y: 1, k: 6, far: false }]
    : [{ x: 4, y: 0, k: 6, far: true }, { x: -4, y: -3, k: 0, far: true }, { x: 1, y: 2, k: 0, far: false }, { x: -7, y: -1, k: 6, far: false }];
  return spots.map(({ x, y, k, far }) => {
    const { ahead, lift } = walking ? footAt(q + k, PET_STRIDE / 4) : { ahead: 0, lift: 0 };
    return { x: x + ahead, y: y - lift + (walking ? rowsDown(q, ahead, back) : 0), far, lift };
  });
}

const rises = (v: View) => (v.walking && v.q % 6 < 3 ? -1 : 0);

function body({ layer, put }: Pen, { back, act, q, walking }: View) {
  const reading = act === "inspect";
  const rise = walking && q % 6 < 3 ? -1 : 0;
  const wag = walking ? (q % 12 < 6 ? 0 : 1) : act === "take" ? (q % 2) * 2 : q % 2;
  const aside = reading ? -7 : 0;
  const nod = act === "sniff" ? 7 + (q % 2) : reading ? 2 : act === "take" ? -1 : 0;
  const ahead = act === "sniff" ? 4 : reading ? [0, 1, 2, 1][q % 4] : 0;

  const tail = () => {
    const d = back
      ? layer().blob([[-1, -5], [-7, -4], [-13, -8], [-16, -14], [-15, -20 + wag], [-12, -23 + wag], [-9, -18 + wag], [-7, -12], [-2, -9]], (u) => (u < 0.3 ? "B" : u > 0.62 ? "D" : "C"))
      : layer().blob([[-5, -7], [-10, -8], [-15, -13], [-16, -19 + wag], [-13, -24 + wag], [-10, -19 + wag], [-8, -14], [-4, -12]], (u) => (u < 0.34 ? "B" : "C"));
    const y = back ? 1 : 0;
    d.poly([[-20, -27 + y], [-5, -27 + y], [-7, -18 + y + wag], [-10, -19.6 + y + wag], [-12.5, -17 + y + wag], [-15, -19 + y + wag], [-20, -16 + y + wag]], (u) => (u < 0.55 ? "P" : "q"), true);
    put(d, aside, rise);
  };
  const legs = () => {
    for (const p of paws(walking, q, back)) put(layer().rect(p.x, p.y - 6, 3, 6, p.far ? "l" : "L"), aside);
  };
  const scarf = () =>
    back
      ? put(layer().blob([[-1, -14], [5, -13], [11, -15], [11, -10], [4, -8], [-2, -10]], (u) => (u < 0.3 ? "2" : u > 0.6 ? "4" : "3")), aside + ahead, rise + Math.min(nod, 3))
      : put(layer().blob([[-2, -11], [9, -11], [10, -8], [4, -5.6], [-2, -7]], (u) => (u < 0.2 ? "2" : u > 0.55 ? "4" : "3")), aside, rise + Math.min(nod, 2));
  const head = () => {
    const d = layer();
    d.poly([[-3, -17], [-3, -25], [-1, -25], [3, -20]], "C").poly([[5, -20], [9, -25], [11, -25], [11, -17]], "D");
    if (!back) d.poly([[-1.6, -18], [-1.6, -23], [1.4, -19]], "l").poly([[7, -19], [9.8, -23], [9.8, -18]], "l");
    d.blob([[-4, -19], [4, -21], [12, -19], [13, -15], [9, -11.5], [4, -10], [-1, -11.5], [-5, -15]], (u, v) => (back ? (u < 0.28 ? "B" : u > 0.5 && u < 0.78 ? "D" : "C") : u > 0.4 && u < 0.8 && v < 0.42 ? "D" : "C"));
    if (back) d.poly([[10.6, -17], [15, -17], [13, -11], [9, -12.6]], "q", true).poly([[-7, -16], [-3.4, -14], [-1.6, -11], [-6, -11]], "P", true);
    else {
      d.poly([[-6, -15.5], [0, -15], [4, -12.8], [9, -15], [14, -15.5], [9, -10], [4, -9], [-1, -10]], (u) => (u < 0.2 ? "P" : "q"), true);
      for (const x of [0, 7]) d.rect(x, -17, 2, 3, "K").rect(x + 1, -17, 1, 1, "e");
      d.rect(4, -13, 2, 2, "K");
    }
    put(d, aside + ahead, rise + nod + (back && act === "sniff" ? -4 : 0));
  };
  const trunk = () =>
    back
      ? put(layer().blob([[-7, -9], [-3, -13], [6, -14], [9, -10], [6, -5], [-3, -3], [-7, -5]], (u, v) => (v < 0.35 ? "D" : u < 0.25 ? "B" : "C")), aside, rise)
      : put(layer().blob([[-7, -12], [0, -13], [5, -12], [5, -6], [-1, -5], [-7, -6]], (_, v) => (v < 0.4 ? "D" : "C")), aside, rise);

  if (back) {
    legs();
    head();
    scarf();
    trunk();
    tail();
  } else {
    tail();
    legs();
    trunk();
    scarf();
    head();
  }
}

export const fox: Animal = {
  tall: 26,
  hold: (v) => {
    const rise = rises(v);
    // 머리 위의 짐은 몸보다 1px 늦게 따라온다
    const top = rise + (v.walking && v.q % 6 === 3 ? -1 : 0);
    // 두루마리는 턱 밑에 문다. 목도리 위라서 흰 주둥이와 섞이지 않는다. 꾸러미와 널빤지는 두 귀로 받친다
    return { scroll: v.back ? { x: 10, y: -12 + rise, behind: true } : { x: -2, y: -9 + rise }, parcel: { x: -2, y: -34 + top }, planks: { x: -8, y: -32 + top } };
  },
  body,
};
