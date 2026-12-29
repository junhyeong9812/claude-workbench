// 초원의 큰 동물. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Point } from "../dots";
import { four } from "../forms";
import { bob, eyes, feet, nodOf, pawsBack, round, scarf, shaggy, tones, tube } from "../limbs";

/** 사자: 얼굴을 빙 두른 갈기, 술이 달린 꼬리. */
const lion = four({
  name: "사자",
  stride: 16,
  tall: 30,
  spots: (v) => ({ mouth: v.back ? [6, -7] : [3, -7] }),
  // 더 숙이면 목도리가 눈을 가린다
  sniff: { nod: 3, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = q % 16 < 8 ? 0 : 1;
    put(layer().line(-9, -8, -12, -11, "9", 2).line(-13, -11, -13, -16, "9", 2).blob(round(-12 + wag, -18, 2.6, 3.2), "8"), 0, up);
    feet(pen, v, [[5, 0, 8, true], [-5, -1, 0, true]], 4, 6, "9", "8");
    feet(pen, v, [[0, 2, 0, false], [-9, 0, 8, false]], 4, 7, "9", "8", "0");
    put(layer().blob([[-10, -11], [-4, -13], [5, -13], [8, -8], [5, -3], [-5, -3], [-10, -5]], (_, v) => (v < 0.35 ? "0" : "9")), 0, up);
    const d = layer().poly(shaggy(2.5, -17, 1, 0.93, 10, 12), "8");
    for (const [x, y, tx, ty] of [[4, -26, 5, -24], [9, -24, 8, -22], [12, -19, 10, -18], [12, -13, 10, -14], [-1, -26, 0, -24]]) d.line(x, y, tx, ty, "9");
    d.blob(round(-3, -23, 2.4, 2.4), "9").blob(round(8, -23, 2.4, 2.4), "0");
    d.blob([[-4, -17], [-2, -22], [2.5, -23], [7, -22], [9, -17], [7, -12], [2.5, -10], [-2, -12]], tones("9", "0", "0"));
    d.blob([[-1, -12], [2.5, -15.6], [6, -12], [5, -9.6], [0, -9.6]], "q", true).rect(2, -21, 1, 3, "9");
    eyes(d, -2, 6, -18);
    d.rect(1, -15, 4, 1, "L").rect(2, -14, 2, 1, "L").rect(2, -12, 1, 1, "L");
    head(d, 0, nod);
    neck(scarf(layer, -4, 9, -8, { sag: 5 }), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = q % 16 < 8 ? 0 : 1;
    feet(pen, v, pawsBack(v), 4, 7, "9", "8", "0");
    const d = layer().poly(shaggy(3, -17, 1, 0.93, 10, 12), "8").blob(round(-3, -23, 2.4, 2.4), "9").blob(round(9, -23, 2.4, 2.4), "9");
    for (const [x, y, tx, ty] of [[3, -27, 3, -22], [-1, -21, -3, -17], [7, -21, 9, -17], [3, -19, 3, -15], [12, -20, 13, -17], [-6, -19, -7, -15]]) d.line(x, y, tx, ty, "9");
    head(d, 0, nod);
    // 갈기 밖으로 나온 주둥이
    head(layer().blob([[11, -18], [15, -17], [15.6, -13.6], [11, -12.6]], "0").rect(15, -17, 1, 2, "L"), 0, nod);
    neck(scarf(layer, -7, 11, -12), 0, nod);
    put(layer().blob([[-9, -7], [-5, -10], [2, -11], [8, -9], [9, -5], [6, -2.4], [-4, -1.6], [-9, -4]], (_, v) => (v < 0.4 ? "0" : "9")).line(-7, -7, -10, -8, "9", 2).line(-11, -9, -12, -14, "9", 2), 0, up);
    put(layer().blob(round(-11 + wag, -16, 2.6, 3.2), "8"), 0, up);
  },
});

/** 호랑이: 주황 털에 굵은 검은 줄, 넓은 흰 볼. 줄무늬 꼬리를 세우고 넓적한 몸으로 어슬렁거린다. */
const tiger = four({
  name: "호랑이",
  stride: 16,
  tall: 27,
  spots: (v) => ({ mouth: v.back ? [6, -7] : [2, -6] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = q % 16 < 8 ? 0 : 1;
    const t = layer().line(-10, -7, -14, -10, "D", 3).line(-14, -11, -14, -18, "D", 3).rect(-14 + wag, -20, 3, 3, "K");
    for (const y of [-11, -14]) t.rect(-14, y, 3, 1, "K");
    put(t, 0, up);
    feet(pen, v, [[5, 0, 8, true], [-4, -1, 0, true]], 4, 6, "D", "C");
    feet(pen, v, [[1, 2, 0, false], [-9, 0, 8, false]], 5, 7, "D", "C", "q");
    const b = layer().blob([[-11, -11], [-5, -14], [5, -13], [9, -8], [6, -3], [-5, -2], [-11, -4]], (_, v) => (v < 0.6 ? "D" : "C"));
    for (const x of [-9, -6, -3]) b.poly([[x, -15], [x + 2.4, -15], [x + 1.6, -4], [x + 0.6, -4]], "K", true);
    put(b, 0, up);
    neck(scarf(layer, -3, 10, -11, { sag: 5 }), 0, nod);
    const d = layer().blob(round(-5, -22, 2.8, 2.8), "K").blob(round(9, -22, 2.8, 2.8), "K").rect(-6, -23, 2, 2, "q").rect(9, -23, 2, 2, "q");
    d.blob([[-8, -16], [-5, -21.6], [2, -23.6], [9, -21.6], [12, -16], [9, -11], [2, -9], [-5, -11]], tones("C", "D", "D"));
    d.poly([[-9, -14], [-3, -15], [2, -16], [7, -15], [13, -14], [9, -9], [-5, -9]], "q", true);
    d.rect(2, -24, 1, 5, "K").rect(-1, -23, 1, 3, "K").rect(5, -23, 1, 3, "K").rect(1, -21, 3, 1, "K");
    d.rect(-8, -17, 3, 1, "K").rect(-8, -14, 3, 1, "K").rect(-6, -12, 2, 1, "K").rect(10, -17, 3, 1, "K").rect(10, -14, 3, 1, "K").rect(9, -12, 2, 1, "K");
    eyes(d, -3, 6, -18);
    d.rect(1, -15, 3, 1, "R").rect(2, -14, 1, 1, "R").rect(1, -12, 3, 1, "K");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = q % 16 < 8 ? 0 : 1;
    feet(pen, v, pawsBack(v), 5, 7, "D", "C", "q");
    const d = layer().blob([[10, -18], [15, -16.6], [15, -12.6], [9, -11]], "q").rect(14, -16, 2, 1, "R");
    // 귀 뒤의 흰 점
    d.blob(round(-4, -22, 2.8, 2.8), "K").blob(round(10, -22, 2.8, 2.8), "K").rect(-5, -23, 2, 2, "q").rect(10, -23, 2, 2, "q");
    d.blob([[-7, -16], [-4, -21.6], [3, -23.6], [10, -21.6], [12.4, -16], [10, -11], [3, -9], [-4, -11]], tones("C", "D", "D"));
    d.rect(3, -24, 1, 6, "K").rect(0, -23, 1, 4, "K").rect(6, -23, 1, 4, "K").rect(-3, -21, 1, 4, "K").rect(9, -21, 1, 4, "K").rect(-6, -17, 2, 3, "K").rect(11, -17, 1, 3, "K");
    head(d, 0, nod);
    neck(scarf(layer, -6, 11, -13), 0, nod);
    const b = layer().blob([[-10, -7], [-6, -11.6], [2, -12.6], [9, -10], [10, -6], [6, -2], [-5, -1], [-10, -4]], (_, v) => (v < 0.6 ? "D" : "C"));
    // 등줄기에서 양옆으로 내려오는 줄
    for (const [x, tx, y] of [[-6, -8, -5], [-3, -4, -4], [3, 4, -4], [6, 8, -5]]) b.poly([[x, -14], [x + 2, -14], [tx + 1, y], [tx, y]], "K", true);
    b.rect(0, -13, 2, 6, "K");
    // 꼬리는 몸과 한 장에 그려 이음매에 테두리가 없다
    b.line(-8, -7, -12, -8, "D", 3).line(-13, -9, -13, -15, "D", 3).rect(-13 + wag, -18, 3, 3, "K").rect(-13, -10, 3, 1, "K").rect(-13, -13, 3, 1, "K");
    put(b, 0, up);
  },
});

/** 표범의 점무늬. */
function spots(d: Dots, list: Point[]) {
  for (const [x, y] of list) d.rect(x, y, 2, 2, "l").rect(x + 1, y, 1, 1, "g");
}

/** 표범: 노란 털에 점무늬. 날씬하고, 몸보다 긴 꼬리가 등 위로 굽는다. 서 있을 때는 앉는다. */
const leopard = four({
  name: "표범",
  stride: 16,
  tall: 26,
  spots: (v) => ({ top: [0, -25], mouth: v.back ? [2, -8] : [1, -7] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const hx = walking ? 4 : 1;
    if (walking) {
      const curl = q % 16 < 8 ? 0 : 1;
      put(layer().line(-10, -8, -13, -12, "G", 2).line(-13, -12, -13, -17, "y", 2).line(-13, -18, -10, -20 - curl, "y", 2).line(-9, -20 - curl, -7, -19, "l", 2).rect(-13, -14, 2, 1, "l").rect(-13, -17, 2, 1, "l"), 0, up);
      feet(pen, v, [[6, 0, 8, true], [-7, -2, 0, true]], 2, 7, "y", "g");
      feet(pen, v, [[3, 2, 0, false], [-10, 0, 8, false]], 3, 8, "y", "g");
      const b = layer().blob([[-11, -10], [-4, -11.4], [5, -13], [8, -8], [4, -5], [-7, -5], [-11, -6]], (_, v) => (v > 0.7 ? "G" : "y"));
      spots(b, [[-9, -9], [-5, -10], [-6, -7], [-2, -8], [1, -10]]);
      put(b, 0, up);
    } else {
      put(layer().line(-5, -1, -11, -1, "G", 2).line(-12, -2, -14, -6, "y", 2).line(-14, -7, -13, -12, "y", 2).line(-13, -13, -11, -15 - (q % 2), "l", 2).rect(-14, -9, 2, 1, "l").rect(-14, -6, 2, 1, "l").rect(-9, -1, 1, 2, "l"));
      const b = layer().blob([[-3, -13], [5, -13], [7, -7], [7, 0], [4, 1], [-5, 1], [-8, -2], [-6, -8]], tones("G", "y", "y"));
      b.blob([[0, -12], [5, -12], [5, -6], [2, -4], [0, -7]], "q", true).rect(-2, -1, 4, 2, "q").rect(4, -1, 4, 2, "q").rect(2, -4, 1, 5, "g");
      spots(b, [[-5, -9], [-7, -4], [-3, -5], [-5, -1], [6, -6]]);
      put(b);
    }
    neck(scarf(layer, hx - 6, hx + 6, -12, { sag: 5 }), 0, nod);
    const d = layer().blob(round(-6, -21, 2.6, 2.8), "G").blob(round(6, -21, 2.6, 2.8), "y").rect(-7, -22, 2, 2, "l").rect(6, -22, 2, 2, "l");
    d.blob([[-8, -16], [-5, -20.6], [0, -22], [5, -20.6], [8, -16], [5, -11.6], [0, -10], [-5, -11.6]], tones("G", "y", "y"));
    d.blob([[-4, -12.6], [0, -15.4], [4, -12.6], [3, -10], [-3, -10]], "q", true);
    for (const [x, y] of [[-3, -21], [0, -20], [3, -21], [-1, -22], [-7, -16], [7, -16], [-6, -13], [6, -13]]) d.put(x, y, "l");
    eyes(d, -4, 3, -18);
    d.rect(-1, -15, 3, 1, "L").rect(0, -14, 1, 1, "L").rect(-4, -15, 1, 2, "l").rect(4, -15, 1, 2, "l");
    head(d, hx, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), hx = walking ? 4 : 2;
    if (walking) feet(pen, v, pawsBack(v), 3, 8, "y", "g");
    else put(layer().rect(5, -3, 4, 2, "q").rect(-5, 0, 4, 2, "y").rect(3, -1, 4, 2, "y"));
    const d = layer().blob([[6, -17], [10.6, -16], [10.6, -13], [5, -12]], "q").rect(10, -16, 1, 2, "L");
    d.blob(round(-6, -21, 2.6, 2.8), "G").blob(round(6, -21, 2.6, 2.8), "y").rect(-7, -22, 2, 2, "l").rect(6, -22, 2, 2, "l");
    d.blob([[-8, -16], [-5, -20.6], [0, -22], [5, -20.6], [8, -16], [5, -11.6], [0, -10], [-5, -11.6]], tones("G", "y", "y"));
    spots(d, [[-4, -20], [-1, -18], [3, -20], [-6, -16], [3, -16], [-2, -14]]);
    head(d, hx, nod);
    neck(scarf(layer, hx - 6, hx + 8, -13), 0, nod);
    if (walking) {
      const curl = q % 16 < 8 ? 0 : 1;
      const b = layer().blob([[-8, -8], [-4, -11.4], [4, -12], [8, -9], [7, -5], [-3, -3], [-8, -5]], (_, v) => (v > 0.7 ? "G" : "y"));
      spots(b, [[-6, -9], [-3, -11], [-3, -7], [1, -9], [4, -11], [4, -7], [0, -5]]);
      put(b, 0, up);
      put(layer().line(-4, -7, -10, -7, "G", 2).line(-11, -8, -13, -13, "y", 2).line(-13, -14, -11, -18 - curl, "y", 2).line(-10, -19 - curl, -8, -19 - curl, "l", 2).rect(-12, -10, 2, 1, "l").rect(-13, -14, 2, 1, "l").rect(-8, -7, 1, 2, "l"), 0, up);
    } else {
      const b = layer().blob([[-4, -11], [1, -13], [7, -11], [8, -5], [7, 0], [1, 1], [-6, 1], [-7, -4]], tones("G", "y", "y"));
      spots(b, [[-4, -9], [0, -11], [4, -9], [-1, -7], [-6, -4], [2, -4], [5, -5], [-3, -2]]);
      put(b);
      put(layer().line(0, -1, -9, 0, "G", 2).line(-10, -1, -13, -5, "y", 2).line(-13, -6, -13, -11, "y", 2).line(-13, -12, -11, -15 - (q % 2), "l", 2).rect(-13, -8, 2, 1, "l").rect(-13, -5, 2, 1, "l").rect(-7, 0, 1, 2, "l").rect(-3, -1, 1, 2, "l"));
    }
  },
});

/** 코끼리: 부채만 한 두 귀, 끝이 말려 올라간 코. 기둥 같은 다리. */
const elephant = four({
  name: "코끼리",
  stride: 16,
  tall: 29,
  spots: { mouth: [6, -2] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), flap = walking ? (q % 16 < 8 ? 0 : 1) : q % 2;
    feet(pen, v, [[3, 0, 8, true], [-5, -1, 0, true]], 5, 6, "m", "I");
    feet(pen, v, [[-1, 2, 0, false], [-11, 0, 8, false]], 5, 7, "m", "I", "M");
    put(layer().blob([[-12, -12], [-6, -16], [4, -15], [7, -9], [5, -3], [-6, -3], [-12, -5]], (_, v) => (v < 0.4 ? "M" : "m")), 0, up);
    neck(scarf(layer, -5, 8, -11, { sag: 6, edge: 3.6 }), 0, nod);
    head(layer().blob([[-3, -23], [-9, -25], [-13 + flap, -20], [-12 + flap, -13], [-8, -9.6], [-3, -13]], "m").blob([[-4, -21], [-8, -22.6], [-11 + flap, -19], [-10 + flap, -14], [-7, -12], [-4, -14]], "z"), 0, nod);
    head(layer().blob([[8, -23], [12, -25], [14 + flap, -20], [13 + flap, -13], [11, -10], [8, -13]], "M").blob([[9, -21], [12, -22.6], [13 + flap, -19], [12 + flap, -14], [10, -13]], "z"), 0, nod);
    const h = layer().blob([[-5, -19], [-3, -25], [3, -27.4], [8, -25], [10, -19], [8, -13], [3, -11], [-3, -13]], tones("m", "M", "M"));
    eyes(h, -2, 6, -20);
    head(h, 0, nod);
    const t = layer().line(2, -16, 2, -9, "M", 4).line(3, -9, 5, -6, "M", 4).rect(6, -6, 5, 3, "M").rect(9, -9, 3, 4, "M").rect(9, -10, 3, 1, "z");
    for (const y of [-14, -12, -10, -8]) t.rect(y < -9 ? 2 : 3, y, 3, 1, "m");
    head(layer().rect(-1, -13, 2, 4, "q").rect(7, -13, 2, 3, "q"), 0, nod);
    head(t, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), flap = walking ? (q % 16 < 8 ? 0 : 1) : q % 2;
    feet(pen, v, pawsBack(v), 5, 7, "m", "I", "M");
    // 옆으로 말려 올라간 코
    head(layer().line(9, -15, 14, -14, "M", 3).line(14, -15, 15, -20, "M", 3).rect(14, -22, 3, 2, "z"), 0, nod);
    head(layer().blob([[-4, -19], [-2, -25], [4, -27.4], [9, -25], [11, -19], [9, -13], [4, -11], [-2, -13]], tones("m", "M", "M")), 0, nod);
    // 뒤에서 본 두 귀는 머리보다 앞에 있다
    head(layer().blob([[-1, -23], [-7, -26], [-12 + flap, -21], [-11 + flap, -13], [-7, -10], [-1, -15]], "m").blob([[7, -23], [10, -25], [13 + flap, -21], [12 + flap, -13], [9, -11], [7, -15]], "M"), 0, nod);
    neck(scarf(layer, -7, 11, -13, { sag: 6, edge: 3.6 }), 0, nod);
    put(layer().blob([[-9, -8], [-6, -12], [1, -13.4], [8, -11], [9, -6], [6, -2.6], [-4, -1.6], [-9, -4]], (u, v) => (v < 0.35 ? "M" : u < 0.2 ? "I" : "m")), 0, up);
    put(layer().line(-2, -10, -4 + flap, -5, "i", 1).rect(-5 + flap, -5, 3, 3, "i"), 0, up);
  },
});

/** 기린: 긴 목과 뿔 둘, 갈색 조각무늬. 가는 다리로 성큼성큼 걷는다. */
const giraffe = four({
  name: "기린",
  stride: 16,
  tall: 34,
  chest: true,
  spots: (v) => ({ mouth: v.back ? [4, -14] : [10, -16] }),
  // 목이 가슴 아래로 빠지지 않을 만큼만 숙인다
  sniff: { nod: 4, ahead: 2 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), sway = walking && q % 16 >= 8 ? 1 : 0;
    put(layer().line(-9, -12, -11, -7, "9", 1).rect(-12, -7, 2, 3, "l"), 0, up);
    feet(pen, v, [[4, 0, 8, true], [-5, -1, 0, true]], 2, 8, "9", "8", "L");
    feet(pen, v, [[2, 2, 0, false], [-8, 0, 8, false]], 2, 9, "0", "9", "L");
    const b = layer().blob([[-9, -12], [-4, -14], [4, -15], [6, -10], [3, -6], [-6, -6], [-9, -8]], (_, v) => (v > 0.75 ? "9" : "0"));
    for (const [x, y, w, h] of [[-8, -12, 3, 3], [-4, -13, 3, 3], [-6, -8, 3, 2], [-2, -9, 3, 3], [2, -9, 3, 2]]) b.rect(x, y, w, h, "8");
    put(b, 0, up);
    const n = layer().poly([[0, -10], [2 + sway, -24], [7 + sway, -24], [6, -10]], (u) => (u < 0.2 ? "9" : "0"));
    for (const [x, y] of [[2, -21], [5, -19], [2, -17]]) n.rect(x + sway, y, 2, 2, "8");
    head(n.line(0, -12, 1 + sway, -22, "8", 1), 0, nod);
    neck(scarf(layer, -2, 7, -15, { sag: 5 }), 0, nod);
    const d = layer().rect(2, -31, 1, 3, "9").rect(6, -31, 1, 3, "9").rect(1, -32, 2, 2, "l").rect(6, -32, 2, 2, "l");
    d.poly([[1, -27], [-4, -29], [-3, -25.6]], "9").poly([[8, -27], [12, -30], [11, -26]], "0");
    d.blob([[0, -26], [2, -29], [6, -29.4], [9, -27], [12, -23.6], [12, -20.6], [8, -19.6], [3, -20.6], [0, -23]], tones("9", "0", "0"));
    d.blob([[6, -22], [9, -24], [12.6, -23.6], [12.6, -20], [7, -19.4]], "q", true).rect(8, -22, 1, 1, "8").rect(11, -22, 1, 1, "8").rect(3, -29, 3, 1, "8");
    eyes(d, 1, 6, -27);
    head(d, sway, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), sway = walking && q % 16 >= 8 ? 1 : 0;
    feet(pen, v, pawsBack(v), 2, 9, "0", "9", "L");
    const n = layer().poly([[-1, -9], [2 + sway, -25], [7 + sway, -25], [7, -9]], (u) => (u < 0.2 ? "9" : "0"));
    for (const [x, y] of [[2, -21], [5, -20], [3, -17], [6, -16]]) n.rect(x + sway, y, 2, 2, "8");
    head(n, 0, nod);
    const d = layer().rect(2, -31, 1, 3, "9").rect(6, -31, 1, 3, "9").rect(1, -32, 2, 2, "l").rect(6, -32, 2, 2, "l");
    d.poly([[1, -27], [-4, -29], [-3, -25.6]], "9").poly([[8, -27], [12, -30], [11, -26]], "0");
    d.blob([[8, -25], [12.6, -24], [13, -21], [8, -20]], "q").rect(12, -24, 1, 1, "8");
    d.blob([[0, -26], [2, -29], [6, -29.4], [9, -27], [10, -23], [7, -20], [3, -20], [0, -23]], tones("9", "0", "0")).rect(3, -28, 3, 2, "8").rect(1, -24, 2, 2, "8").rect(6, -24, 2, 2, "8");
    head(d, sway, nod);
    neck(scarf(layer, -2, 9, -16), 0, nod);
    const b = layer().blob([[-8, -11], [-4, -14], [4, -14.6], [8, -12], [7, -7], [-3, -5.6], [-8, -7]], (u) => (u < 0.18 ? "9" : "0"));
    for (const [x, y, w, h] of [[-6, -12, 3, 3], [-1, -14, 3, 3], [4, -13, 3, 3], [1, -10, 3, 3], [-3, -8, 3, 2], [5, -9, 3, 2]]) b.rect(x, y, w, h, "8");
    put(b, 0, up);
    put(layer().line(-8, -11, -10, -7, "9", 1).rect(-11, -7, 2, 4, "l"), 0, up);
  },
});

/** 얼룩말: 온몸의 검고 흰 줄, 빳빳이 선 갈기, 길고 검은 주둥이. */
const zebra = four({
  name: "얼룩말",
  stride: 16,
  tall: 31,
  spots: (v) => ({ mouth: v.back ? [5, -9] : [9, -6] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    put(layer().line(-10, -11, -13, -7, "P", 1).rect(-14, -7, 2, 4, "i"), 0, up);
    feet(pen, v, [[4, 0, 8, true], [-5, -1, 0, true]], 3, 7, "P", "o", "i");
    feet(pen, v, [[1, 2, 0, false], [-9, 0, 8, false]], 3, 8, "q", "P", "i");
    const b = layer().blob([[-11, -11], [-5, -14], [3, -14], [7, -9], [4, -5], [-6, -5], [-11, -7]], (_, v) => (v > 0.8 ? "P" : "q"));
    for (const x of [-10, -7, -4, -1]) b.poly([[x, -15], [x + 1.6, -15], [x + 0.6, -5], [x - 0.6, -5]], "i", true);
    put(b, 0, up);
    const m = layer().poly([[-3, -11], [-6, -16], [-4, -24], [0, -29], [5, -29], [3, -22], [2, -11]], (_, v) => (Math.floor(v * 7) % 2 ? "q" : "i"));
    head(m, 0, nod);
    neck(scarf(layer, -4, 8, -12, { sag: 5 }), 0, nod);
    const d = layer().poly([[-1, -22], [-3, -28], [-1, -28.6], [3, -24]], "q").poly([[7, -24], [9, -29], [11, -28], [10, -22]], "q").rect(-2, -27, 1, 3, "i").rect(9, -27, 1, 3, "i");
    d.blob([[-2, -20], [0, -24.4], [5, -25.4], [10, -23], [11, -18], [12.6, -12.6], [9, -9.6], [5, -10], [1, -14]], (u) => (u < 0.18 ? "P" : "q"));
    d.rect(4, -26, 2, 4, "i").rect(1, -24, 1, 1, "i").rect(8, -24, 1, 1, "i").rect(-2, -18, 2, 1, "i").rect(10, -18, 3, 1, "i").rect(4, -17, 3, 1, "i").rect(0, -15, 3, 1, "i").rect(9, -16, 3, 1, "i");
    d.blob([[3, -13], [7, -14.6], [12, -14], [13, -11], [9, -9], [4, -10]], "I", true).rect(6, -12, 1, 1, "K").rect(10, -12, 1, 1, "K");
    eyes(d, 1, 7, -21);
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 3, 8, "q", "P", "i");
    const d = layer().blob([[8, -21], [13, -19], [15, -15.6], [13, -13], [7, -14]], "I").rect(13, -17, 1, 1, "K");
    d.poly([[-1, -22], [-3, -28], [-1, -28.6], [3, -24]], "q").poly([[7, -24], [9, -29], [11, -28], [10, -22]], "q");
    d.blob([[-2, -20], [0, -24.4], [5, -25.4], [10, -23], [11, -18], [9, -13], [8, -9], [-3, -9], [-3, -14]], (u) => (u < 0.18 ? "P" : "q"));
    for (const [y, w] of [[-22, 4], [-19, 4], [-16, 5]]) d.rect(-3, y, w, 2, "i").rect(11 - w, y, w, 2, "i");
    // 목덜미를 따라 선 갈기
    d.poly([[2, -29.4], [6, -29.4], [6.4, -22], [6, -11], [3, -11], [2, -22]], "i").rect(4, -27, 1, 2, "I");
    head(d, 0, nod);
    neck(scarf(layer, -5, 10, -13), 0, nod);
    const b = layer().blob([[-9, -8], [-5, -11.4], [3, -12], [8, -10], [7, -6], [-3, -4], [-9, -6]], (_, v) => (v > 0.8 ? "P" : "q"));
    for (const [x, tx] of [[-7, -9], [-4, -5], [3, 4], [6, 8]]) b.poly([[x, -13], [x + 2, -13], [tx + 1.6, -4], [tx, -4]], "i", true);
    b.rect(0, -12, 2, 6, "i");
    put(b, 0, up);
    put(layer().line(-8, -9, -11, -7, "P", 1).rect(-12, -7, 2, 4, "i"), 0, up);
  },
});

/** 하마: 머리보다 넓은 주둥이와 아래로 난 이 둘, 콩알만 한 귀. 통통한 몸. */
const hippo = four({
  name: "하마",
  stride: 12,
  tall: 27,
  sniff: { nod: 3, ahead: 4 },
  spots: (v) => ({ mouth: v.back ? [5, -5] : [4, -4] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, [[5, 0, 6, true], [-6, -1, 0, true]], 5, 4, "V", "v");
    feet(pen, v, [[0, 2, 0, false], [-11, 0, 6, false]], 5, 5, "x", "V", "V");
    put(layer().blob([[-14, -9], [-11, -15], [-3, -17], [6, -15], [9, -8], [6, -2], [-8, -2], [-13, -4]], tones("V", "x", "x")), 0, up);
    neck(scarf(layer, -5, 12, -9, { sag: 9, edge: 5.4 }), 0, nod);
    const d = layer().blob(round(-3, -23, 1.8, 2), "V").blob(round(8, -23, 1.8, 2), "x").rect(-3, -23, 1, 1, "z").rect(8, -23, 1, 1, "z");
    d.blob([[-5, -16], [-3, -21.6], [2.5, -23], [8, -21.6], [10, -16], [8, -11], [-3, -11]], tones("V", "x", "x"));
    eyes(d, -3, 6, -20);
    head(d, 0, nod);
    const m = layer().blob([[-7, -11], [-4, -16], [3, -16.6], [10, -16], [14, -11], [11, -6.6], [3, -5.6], [-5, -6.6]], (u, v) => (v > 0.62 || u < 0.18 ? "V" : "x"));
    m.rect(-1, -15, 2, 2, "v").rect(7, -15, 2, 2, "v").rect(-5, -10, 17, 1, "v").rect(-3, -9, 2, 2, "q").rect(8, -9, 2, 2, "q").rect(-5, -13, 2, 1, "z").rect(11, -13, 2, 1, "z");
    head(m, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up), wag = v.q % 12 < 6 ? 0 : 1;
    feet(pen, v, pawsBack(v), 5, 5, "x", "V", "V");
    // 머리보다 넓은 주둥이가 오른쪽으로 나온다
    head(layer().blob([[5, -20], [12, -20.6], [16, -17], [15.6, -12], [9, -9], [4, -10]], (_, v) => (v > 0.7 ? "V" : "x")).rect(13, -18, 2, 2, "v").rect(13, -12, 2, 2, "q"), 0, nod);
    const d = layer().blob(round(-2, -23, 1.8, 2), "V").blob(round(8, -23, 1.8, 2), "x");
    d.blob([[-5, -16], [-3, -21.6], [3, -23], [9, -21.6], [11, -16], [9, -10], [-3, -10]], tones("V", "x", "x"));
    head(d, 0, nod);
    neck(scarf(layer, -8, 12, -14), 0, nod);
    put(layer().blob([[-12, -7], [-9, -11], [-1, -12.6], [7, -11], [11, -7], [8, -2.4], [-1, -0.6], [-9, -2]], tones("V", "x", "x")).line(0, -7, 0, -2, "V", 1).line(-7, -4, -4, -3, "V", 1).line(4, -3, 7, -4, "V", 1), 0, up);
    put(layer().line(-1, -10, -2 + wag, -7, "V", 2).rect(-3 + wag, -6, 3, 2, "v"), 0, up);
  },
});

/** 코뿔소: 낮게 내민 머리 끝에 치솟은 굵은 뿔, 갑옷처럼 접힌 살. */
const rhino = four({
  name: "코뿔소",
  stride: 12,
  tall: 28,
  // 꾸러미는 두 귀 사이에, 널빤지는 귀 위에 얹는다
  spots: (v) => ({ top: v.cargo === "planks" ? [1, -25] : [v.back ? 2 : 1, -23], mouth: v.back ? [5, -4] : [9, -3] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    put(layer().line(-12, -12, -14, -7, "T", 1).rect(-14, -7, 1, 2, "t"), 0, up);
    feet(pen, v, [[2, 0, 6, true], [-6, -1, 0, true]], 4, 5, "T", "t");
    feet(pen, v, [[-2, 2, 0, false], [-11, 0, 6, false]], 4, 6, "u", "T", "U");
    const b = layer().blob([[-13, -10], [-10, -17], [-4, -17], [1, -19], [5, -14], [5, -6], [0, -3], [-9, -3], [-13, -5]], (_, v) => (v > 0.7 ? "T" : v < 0.35 ? "U" : "u"));
    b.line(-7, -17, -8, -4, "T", 1).line(-3, -18, -4, -4, "T", 1);
    put(b, 0, up);
    neck(scarf(layer, -4, 10, -9, { sag: 5 }), 0, nod);
    const d = layer().poly([[-3, -17], [-5, -23], [-3, -24], [1, -19]], "T").poly([[2, -19], [3, -24], [5, -24], [6, -18]], "u").rect(4, -22, 1, 2, "z");
    // 뿔은 맨 위까지 휘어 올라간다
    d.poly([[7.6, -13], [14.6, -11], [15, -18], [13.6, -26], [12.6, -26], [11.6, -20], [9, -16]], (u) => (u < 0.4 ? "P" : "q"));
    d.blob([[-4, -14], [-2, -19], [3, -20], [7, -18], [9, -14], [14, -12], [14.6, -8], [11, -5.4], [4, -6], [-2, -8.6]], (u, v) => (v > 0.76 || u < 0.16 ? "T" : u > 0.4 && v < 0.5 ? "U" : "u"));
    d.poly([[6.6, -16], [9.6, -14.6], [9, -20]], "q");
    eyes(d, -1, 5, -16);
    d.rect(12, -10, 1, 1, "t").rect(7, -7, 6, 1, "t").rect(-1, -17, 2, 1, "T").rect(5, -17, 2, 1, "T");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up), wag = v.q % 12 < 6 ? 0 : 1;
    feet(pen, v, pawsBack(v), 4, 6, "u", "T", "U");
    const d = layer().poly([[8.6, -15], [15, -12], [16, -18], [15, -26], [14, -26], [12.6, -20], [10, -17]], (u) => (u < 0.4 ? "P" : "q"));
    d.blob([[6, -18], [12, -15], [15.6, -13], [15, -9], [6, -8]], (_, v) => (v > 0.6 ? "T" : "u"));
    d.poly([[-3, -17], [-5, -23], [-3, -24], [1, -19]], "T").poly([[4, -19], [5, -24], [7, -24], [8, -18]], "u");
    d.blob([[-4, -14], [-2, -19], [3, -20.6], [8, -19], [10, -14], [8, -8], [-2, -8]], tones("T", "u", "U"));
    head(d, 0, nod);
    neck(scarf(layer, -7, 11, -14), 0, nod);
    // 갑옷처럼 접힌 살
    const b = layer().blob([[-11, -8], [-8, -12], [0, -13.4], [7, -12], [10, -8], [8, -3], [0, -1.6], [-9, -3]], (_, v) => (v > 0.72 ? "T" : v < 0.35 ? "U" : "u"));
    b.line(-8, -12, -5, -8, "T", 1).line(-5, -8, -6, -3, "T", 1).line(7, -12, 4, -8, "T", 1).line(4, -8, 5, -3, "T", 1).line(-4, -11, 2, -11, "T", 1);
    put(b, 0, up);
    put(layer().line(-1, -10, -1 + wag, -6, "T", 1).rect(-2 + wag, -6, 2, 3, "t"), 0, up);
  },
});

/** 낙타: 등의 두 혹, 휘어 올라간 목, 졸린 속눈썹과 늘어진 입술. */
const camel = four({
  name: "낙타",
  stride: 16,
  tall: 33,
  chest: true,
  // 꾸러미는 두 혹 사이에 싣고, 등보다 긴 널빤지는 머리에 인다
  spots: (v) => ({ saddle: v.cargo === "planks" ? undefined : [-3, -20], mouth: v.back ? [5, -13] : [11, -14] }),
  sniff: { nod: 5, ahead: 3 },
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    put(layer().line(-11, -12, -13, -8, "k", 1).rect(-14, -8, 2, 2, "L"), 0, up);
    feet(pen, v, [[2, 0, 8, true], [-6, -1, 0, true]], 3, 7, "r", "k");
    feet(pen, v, [[-1, 2, 0, false], [-10, 0, 8, false]], 3, 8, "F", "r", "k");
    const b = layer().blob([[-12, -9], [-11, -15], [-9, -21], [-7, -21.6], [-5, -16], [-3, -15.4], [-1, -21], [1, -21.6], [3, -15], [5, -10], [2, -6], [-7, -6]], (_, v) => (v < 0.2 ? "k" : v > 0.75 ? "r" : "F"));
    put(b, 0, up);
    head(layer().blob([[1, -12], [4, -9], [9, -11], [11, -16], [10, -23], [5, -23], [6, -16], [4, -14]], (u) => (u < 0.3 ? "r" : "F")), 0, nod);
    head(layer().rect(5, -9, 3, 3, "k"), 0, nod);
    neck(scarf(layer, 3, 12, -15, { sag: 6, edge: 3.6 }), 0, nod);
    const d = layer().blob(round(3, -27, 1.6, 1.8), "r").blob(round(9, -29, 1.6, 1.8), "F").rect(5, -30, 3, 2, "k");
    d.blob([[2, -25], [4, -28.6], [8, -28.6], [11, -26], [14, -23], [14, -19], [11, -17.4], [6, -18.6], [2, -21]], (u) => (u < 0.2 ? "r" : "F"));
    d.blob([[9, -21], [12, -23], [14.4, -21], [13, -17], [9, -17.6]], "P", true).rect(13, -22, 1, 1, "l").rect(10, -19, 4, 1, "L");
    for (const x of [3, 8]) d.rect(x, -26, 3, 1, "l").rect(x, -25, 2, 2, "K").rect(x + 1, -25, 1, 1, "e");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 3, 8, "F", "r", "k");
    head(layer().blob([[2, -12], [5, -8], [10, -10], [11, -16], [10, -23], [5, -23], [5, -16]], (u) => (u < 0.3 ? "r" : "F")), 0, nod);
    const d = layer().blob([[9, -25], [14, -23], [14.6, -19], [11, -17.4], [8, -18]], "P").rect(13, -22, 1, 1, "l");
    d.blob(round(3, -27, 1.6, 1.8), "r").blob(round(10, -28, 1.6, 1.8), "F").rect(5, -31, 3, 3, "k");
    d.blob([[2, -25], [4, -28.6], [8, -28.6], [11, -26], [11, -20], [8, -17.4], [3, -19]], tones("r", "F", "F")).rect(5, -29, 3, 3, "k");
    head(d, 0, nod);
    neck(scarf(layer, 3, 13, -16, { edge: 3.6 }), 0, nod);
    // 먼 혹과 가까운 혹
    put(layer().blob([[-3, -10], [-2, -16], [0, -20.6], [2, -20.6], [5, -15], [7, -10]], (_, v) => (v < 0.24 ? "k" : "r")), 0, up);
    put(layer().blob([[-10, -8], [-9, -14], [-7, -20], [-5.4, -21.6], [-3.6, -20], [-1, -14.6], [6, -13], [8, -9], [5, -5], [-4, -4], [-9, -5]], (u, v) => (v < 0.18 ? "k" : v > 0.75 || u < 0.16 ? "r" : "F")), 0, up);
    put(layer().line(-9, -10, -12, -7, "k", 1).rect(-13, -7, 2, 3, "L"), 0, up);
  },
});

/** 개미핥기의 꼬리: 위로 솟았다가 뒤로 늘어지는 큰 빗자루. 앞뒤가 같다. */
function plume(d: Dots, wag: number) {
  const hair = (t: number, lit: number) => (lit < -0.55 ? "t" : t > 0.12 && Math.floor((lit + 2) * 3.4) % 2 ? "U" : "T");
  tube(d, [[-5, -7, 2.4], [-7, -13, 3.4], [-9, -20 + wag, 4.6], [-11.6, -17 + wag, 3.6], [-12.6, -9 + wag, 3], [-13.6, -4, 1.6]], hair);
  // 끝이 갈라진 털
  for (const [x, y, h] of [[-15, -7, 3], [-11, -5, 3], [-10, -10, 3], [-12, -3, 2]]) d.rect(x, y, 1, h, "t");
  for (const x of [-12, -9, -6]) d.rect(x, -26 + wag, 1, 2, "T");
  return d;
}

/** 개미핥기: 몸만큼 긴 대롱 주둥이와 혀, 깃발처럼 늘어진 털북숭이 꼬리, 가슴의 검고 흰 띠. */
const anteater = four({
  name: "개미핥기",
  stride: 16,
  tall: 26,
  spots: (v) => ({ top: [3, v.cargo === "planks" ? -25 : -22], mouth: v.back ? [7, -1] : [12, -2] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = q % 16 < 8 ? 0 : 1;
    put(plume(layer(), wag), 1, up);
    feet(pen, v, [[2, 0, 8, true], [-6, -1, 0, true]], 3, 6, "U", "T", "t");
    feet(pen, v, [[-1, 2, 0, false], [-9, 0, 8, false]], 3, 7, "U", "T", "t");
    // 목에서 등으로 올라가는 검은 띠와 흰 테두리
    const b = layer().blob([[-10, -8], [-8, -13], [-2, -16], [4, -15], [5, -7], [-1, -4], [-9, -4]], (_, v) => (v < 0.4 ? "u" : "T"));
    b.poly([[-9, -14], [-5, -17], [6, -9], [4, -3], [0, -3]], "q", true).poly([[-6.4, -14.6], [-3, -17], [6, -10], [4, -4], [1.4, -4]], "t", true);
    put(b, 0, up);
    neck(scarf(layer, 0, 7, -13, { sag: 6, edge: 3.6 }), 0, nod);
    const lick = walking ? 1 : (q % 2) * 2;
    head(layer().rect(14, -4, 1, 2 + lick, "z"), 0, nod);
    const d = layer().blob(round(0, -21, 1.5, 1.7), "T").blob(round(5, -22, 1.5, 1.7), "u");
    tube(d, [[2, -17.6, 4], [6, -15.6, 3.4], [10, -11.6, 2.2], [13, -8, 1.8], [14, -4.6, 1.4]], (t, lit) => (lit < -0.45 ? "T" : t > 0.34 || lit > 0.3 ? "U" : "u"));
    eyes(d, 1, 5, -19);
    d.rect(13, -5, 2, 2, "K");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = q % 16 < 8 ? 0 : 1;
    feet(pen, v, pawsBack(v), 3, 7, "U", "T", "t");
    const d = layer().blob(round(1, -21, 1.5, 1.7), "T").blob(round(6, -22, 1.5, 1.7), "u");
    tube(d, [[3, -17.6, 4], [7, -16.6, 3.4], [11, -14, 2.2], [13.6, -11.4, 1.8], [15, -9, 1.4]], (t, lit) => (lit < -0.45 ? "T" : t > 0.34 || lit > 0.3 ? "U" : "u"));
    head(d.rect(15, -9, 2, 2, "K"), 0, nod);
    neck(scarf(layer, -1, 9, -14), 0, nod);
    const b = layer().blob([[-8, -7], [-5, -11], [1, -13], [7, -11], [8, -6], [4, -3], [-5, -2]], (_, v) => (v < 0.4 ? "u" : "T"));
    b.poly([[1, -14], [5, -14], [10, -6], [7, -2]], "q", true).poly([[2.6, -14], [5, -14], [10, -7], [7, -4]], "t", true);
    put(b, 0, up);
    put(plume(layer(), wag), 3, up + 1);
  },
});

export const SAVANNA = { lion, tiger, leopard, elephant, giraffe, zebra, hippo, rhino, camel, anteater };
