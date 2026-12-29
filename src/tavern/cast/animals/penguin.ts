// 펭귄 — 두 발로 곧게 선 달걀. 두루마리와 꾸러미는 두 날개로 안고, 널빤지는 머리에 이고 날개로 받친다. 돋보기는 날개로 쥔다.
import type { Point } from "../dots";
import { eyes, feet, SCARF } from "../limbs";
import { type Animal, gripAt, type Pen, type View } from "../petparts";

/** 몸이 옮겨 간 px. 종이를 볼 때는 옆으로 비켜선다. */
function sway({ act, walking, q }: View) {
  return {
    aside: act === "inspect" ? -7 : 0,
    tip: walking ? (q % 12 < 6 ? 1 : -1) : 0,
    rise: walking ? -1 : 0,
    nod: act === "sniff" ? 5 + (q % 2) : act === "inspect" ? 1 : act === "take" ? (q % 4 < 3 ? -1 : 0) : walking ? 0 : -(q % 2),
    ahead: act === "sniff" ? 5 : act === "inspect" ? [1, 2, 3, 2][q % 4] : 0,
  };
}
const hugs = (v: View) => v.act === "take" ? v.q % 4 === 3 : v.cargo === "scroll" || v.cargo === "parcel";
const reaches = (v: View) => v.act === "take" ? v.q % 4 < 3 : v.cargo === "planks";

/** 날개 한 짝. s = -1은 왼쪽(그늘), 1은 오른쪽. */
function wing({ layer, put }: Pen, v: View, s: number, dx = 0) {
  const x = (n: number) => (s < 0 ? -n : n + 1);
  const { tip } = sway(v);
  const out = v.walking ? (tip * s > 0 ? 2 : 0) : v.act === "sniff" ? 3 : v.q % 2;
  const high = v.cargo === "planks" ? 4 : v.q % 2;
  const shape: Point[] = reaches(v)
    ? [[x(6), -9], [x(10.6), -17], [x(12), -22 - high], [x(9), -23 - high], [x(8), -18], [x(5), -13]]
    : [[x(7), -13], [x(12) + s * out, -6 - out], [x(11) + s * out, -3 - out], [x(6), -7]];
  put(layer().poly(shape, s < 0 ? "a" : "b"), dx);
}

function body(pen: Pen, v: View) {
  const { layer, put } = pen;
  const { back, act } = v;
  const { aside, tip, rise, nod, ahead } = sway(v);
  const both = (d = 0) => { if (!hugs(v)) wing(pen, v, -1, aside + d); if (!hugs(v) && act !== "inspect") wing(pen, v, 1, aside + d); };
  const dark = (u: number) => (u < 0.3 ? "a" : "b");
  // 살필 때는 허리를 앞으로 숙인다
  const lean = act === "sniff" ? 2 : 0;
  const trunk = () => {
    const d = layer().blob([[-7 + lean, -13], [0.5 + lean, -15], [8 + lean, -13], [9.4, -6], [6, -1.4], [-5, -1.4], [-8.4, -6]], dark);
    if (!back) d.blob([[-3 + lean, -13], [5 + lean, -13], [7, -6], [4, -1], [-1, -1], [-4.6, -6]], "q", true);
    put(d, aside, rise);
    // 짧은 꽁지
    if (back) put(layer().poly([[-5, -4], [1, -4], [-3, 1.4], [-6, 0.6]], "a"), aside, rise);
  };
  const scarf = () => {
    const [dx, dy] = [aside + tip + (ahead >> 1), Math.min(nod, 2)];
    put(layer().blob([[-7, -13.6], [8, -13.6], [8, -10.4], [1, -8.8], [-7, -10.4]], SCARF), dx, dy);
    // 뒤에서 묶은 두 자락
    if (back) put(layer().poly([[-3, -11], [0, -11], [-2, -4.6], [-5, -5.6]], "3").poly([[-1, -11], [2, -11], [3, -6], [0, -6]], "4"), dx, dy);
  };
  const head = () => {
    const d = layer();
    if (back) d.poly([[7, -18], [12.6, -16.6], [8, -14]], "D");
    d.blob([[-8, -17], [-6, -23], [0.5, -25.4], [7, -23], [9.4, -17], [7, -12.8], [-6, -12.8]], dark);
    if (back) d.poly([[7, -20], [11, -20], [11, -12], [6, -12]], "q", true);
    else {
      d.blob([[-5, -16], [-3.6, -21], [1.6, -19], [6.4, -21], [8, -16], [6, -12.6], [-3, -12.6]], "q", true);
      eyes(d, -3, 5, -19);
      d.poly([[0, -15], [5, -15], [2.5, -11.4]], "D");
    }
    put(d, aside + tip + ahead, back ? Math.min(nod, 3) : nod);
  };
  feet({ layer, put: (d) => put(d, aside) }, v, back ? [[3, 0, 6, true], [-5, 2, 0, false]] : [[2, 1, 6, true], [-6, 2, 0, false]], 5, 4, "D", "C");
  if (back) { head(); trunk(); both(); scarf(); }
  else { both(); trunk(); scarf(); head(); }
}

export const penguin: Animal = {
  name: "펭귄",
  tall: 26,
  aside: -7,
  stride: 12,
  hold: (v) => {
    const { rise } = sway(v);
    return v.back
      ? { scroll: { x: 6, y: -8 + rise, behind: "body" }, parcel: { x: 6, y: -12 + rise, behind: "body" }, planks: { x: -11, y: -32 + rise } }
      : { scroll: { x: -5, y: -7 + rise }, parcel: { x: -5, y: -9 + rise }, planks: { x: -11, y: -32 + rise } };
  },
  body,
  hands(pen, v) {
    const { layer, put } = pen;
    const { aside, rise } = sway(v);
    if (v.act === "inspect") {
      const { x, y } = gripAt(v);
      put(v.back ? layer().poly([[0, -12], [x - 1, y - 1], [x, y + 2], [0, -7]], "b") : layer().poly([[0, -11], [x, y - 2], [x - 1, y + 1.4], [0, -6.6]], "b"));
    } else if (hugs(v)) {
      if (v.back) put(layer().poly([[6, -13], [10.4, -9], [10, -4], [6, -5]], "b"), aside, rise);
      else {
        // 두루마리는 양 끝의 나무가 보이게 조금 벌려 잡는다
        const w = v.cargo === "parcel" ? 0 : 3;
        put(layer().poly([[-8, -12], [-5.6, -12], [-3 - w, -6], [-3 - w, -3], [-6 - w, -3], [-9 - w / 2, -7]], "a").poly([[7, -12], [9, -12], [10 + w / 2, -7], [8 + w, -3], [5 + w, -3], [5 + w, -6]], "b"), aside, rise);
      }
    }
  },
};
