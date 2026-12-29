// 아기 용 — 뿔과 박쥐 날개, 화살촉 꼬리. 날아서 다닌다. 머리에는 뿔이 있어 짐을 이지 않고, 뒷발로 움켜쥐어 매달고 난다.
import { eyes, SCARF, tones } from "../limbs";
import { type Animal, gripAt, type Pen, type View } from "../petparts";

/** 날갯짓 한 번이 12px. */
const beatOf = (q: number) => [0, 1, 2, 1][Math.floor(q / 3) % 4];
function sway({ act, walking, q, cargo, back }: View) {
  const hang = cargo === "parcel" ? -12 : cargo === "planks" ? -10 : -5;
  const up = walking ? hang - beatOf(q) : 0;
  return {
    up,
    aside: act === "inspect" ? -7 : 0,
    nod: act === "sniff" ? (back ? 3 : 6) + (q % 2) : act === "inspect" ? 1 : act === "take" ? -1 : walking ? up : -(q % 2),
    ahead: act === "sniff" ? 4 : act === "inspect" ? [0, 1, 2, 1][q % 4] : 0,
  };
}
const holds = (v: View) => v.act === "take" || (!v.walking && !!v.cargo) || v.cargo === "scroll";

function body({ layer, put }: Pen, v: View) {
  const { back, act, walking, q } = v;
  const { up, aside, nod, ahead } = sway(v);
  // 날개 끝의 높이: 날갯짓하고, 받을 때는 활짝 펴고, 살필 때는 접어 세운다
  const tip = walking ? [-24, -20, -13][beatOf(q)] : act === "take" ? -23 + (q % 2) * 2 : act === "sniff" ? -21 : -19 - (q % 2);
  const wings = () => {
    for (const s of [-1, 1]) {
      const x = (n: number) => (s < 0 ? -n : n + 1);
      const root = back ? 2 : 4;
      put(layer().poly([[x(root), -11], [x(9), tip - 1], [x(13), tip], [x(13), tip + 8], [x(11.4), tip + 6.4], [x(9.4), tip + 10], [x(7), tip + 8.4], [x(root + 1), -6]], s < 0 ? "R" : "z").line(s < 0 ? -root - 1 : root + 1, -11, s < 0 ? -10 : 10, tip, "V"), aside, up);
    }
  };
  const drift = up + (walking ? 1 : 0);
  const tail = () => {
    if (back) put(layer().line(-3, -4, -9, 0, "x", 3).poly([[-8, -3], [-13.6, 2], [-7, 3.4]], "R"), aside, drift);
    else put(layer().line(-5, -4, -10, -2, "V", 3).poly([[-10, -5], [-14.4, -2], [-10, 1.4]], "R"), aside, act === "sniff" ? -4 : drift);
  };
  const legs = () => put(back ? layer().rect(-5, -1, 5, 3, "V").rect(3, -3, 5, 3, "x") : layer().rect(-6, -2, 5, 3, "V").rect(3, -2, 5, 3, "x"), aside, drift);
  const trunk = () => {
    const d = layer().blob([[-5, -11], [1, -13], [6, -11], [8, -5], [5, -1], [-4, -1], [-7, -5]], tones("V", "x", "x"));
    if (!back) d.blob([[-1, -10], [5, -10], [6, -5], [3, -1.4], [-1, -3]], "q", true).rect(-1, -6, 7, 1, "P").rect(-1, -4, 7, 1, "P");
    // 등줄기의 돌기
    else d.rect(-1, -7, 2, 2, "R").rect(-2, -4, 2, 2, "R");
    put(d, aside, up);
  };
  const scarf = () => {
    // 앞모습에서 발자국을 살필 때는 숙인 머리가 덮지 않게 머리와 함께 내려간다
    const [dx, dy] = act !== "sniff" ? [aside + (ahead >> 1), nod] : back ? [ahead >> 1, 2] : [ahead, nod];
    put(layer().blob([[-5, -12], [7, -12], [7, -9], [1, -7.4], [-5, -9]], SCARF), dx, dy);
  };
  const head = () => {
    const d = layer().poly([[-5, -20], [-7, -27], [-2, -22.6]], "y").poly([[4, -22.6], [9, -27], [8, -20]], "y");
    if (back) {
      d.blob([[8, -17.6], [12.4, -17], [12, -13.6], [7, -12.6]], "q");
      d.blob([[-7, -16], [-5, -21], [1, -23.4], [7, -21], [9.6, -17], [8, -12], [2, -9.8], [-5, -11.4]], tones("V", "x", "x"));
      d.rect(1, -23, 2, 2, "R").rect(0, -19, 2, 2, "R").rect(-1, -15, 2, 2, "R");
    } else {
      d.blob([[-7, -16], [-5, -21], [1, -23.4], [7, -21], [9, -17], [11.6, -14], [9, -10.8], [2, -9.8], [-5, -11.4]], tones("V", "x", "x"));
      d.blob([[0, -13], [5, -14.6], [11.6, -14], [9, -10], [2, -10]], "q", true).rect(5, -14, 1, 1, "V").rect(8, -14, 1, 1, "V");
      eyes(d, -2, 5, -18);
      d.rect(0, -22, 2, 2, "R");
    }
    put(d, aside + ahead, nod);
  };
  if (back) { legs(); head(); trunk(); scarf(); wings(); tail(); }
  else { wings(); tail(); legs(); trunk(); scarf(); head(); }
}

export const dragon: Animal = {
  name: "아기 용",
  tall: 28,
  leap: 7,
  aside: -7,
  stride: 12,
  hold: (v) => {
    const { up } = sway(v);
    // 날 때는 뒷발 밑에 매달고, 서 있을 때는 앞발로 배 앞에 든다
    if (v.walking) return { scroll: v.back ? { x: 3, y: -8 + up, behind: "body" } : { x: -5, y: -8 + up }, parcel: { x: -5, y: 1 + up }, planks: { x: -12, y: 1 + up } };
    return v.back
      ? { scroll: { x: 3, y: -8, behind: "body" }, parcel: { x: 4, y: -11, behind: "body" }, planks: { x: -12, y: -9, behind: "body" } }
      : { scroll: { x: -5, y: -8 }, parcel: { x: -4, y: -8 }, planks: { x: -12, y: -7 } };
  },
  body,
  hands({ layer, put }, v) {
    const { up, aside } = sway(v);
    if (v.act === "inspect") {
      const { x, y } = gripAt(v);
      put(v.back ? layer().line(0, -9, x - 2, y, "x", 3) : layer().line(0, -8, x - 2, y - 1, "x", 3));
    } else if (v.act === "take" && v.q % 4 < 3) put(layer().line(6, -8, 10, -11, "x", 3).line(-5, -8, -8, -10, "V", 3), aside);
    else if (holds(v)) {
      if (v.back) return;
      const y = v.cargo === "parcel" || v.cargo === "planks" ? -6 : -4;
      put(layer().rect(-6, y, 4, 3, "V").rect(5, y, 4, 3, "x"), aside, up);
    } else if (v.walking && v.cargo) put(layer().rect(-5, 0, 3, 3, "V").rect(4, 0, 3, 3, "x"), aside, up); // 움켜쥔 뒷발
  },
};
