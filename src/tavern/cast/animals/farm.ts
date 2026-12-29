// 집과 농장의 동물. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Fill } from "../dots";
import { four, type Limbs, stout } from "../forms";
import { ball, bob, eyes, feet, type Foot, hop, nodOf, pawsBack, SCARF, scarf, solesBack, stepAt, tones } from "../limbs";
import type { View } from "../petparts";

/** 고양이: 서 있을 때는 앉아 있고, 걸을 때는 꼬리를 세우고 사뿐히 걷는다. 검은 털에 흰 가슴과 양말. */
const cat = four({
  name: "고양이",
  stride: 16,
  tall: 26,
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? (q % 8 < 4 ? -1 : 0) : -(q % 2);
    const x0 = walking ? 3 : 0;
    if (walking) {
      const curl = q % 16 < 8 ? 0 : 1;
      put(layer().line(-9, -9, -13, -14, "I", 2).line(-13, -14, -13, -21, "I", 2).line(-13, -21, -11 + curl, -24, "m", 2), 0, up);
      feet(pen, v, [[5, 0, 8, true], [-6, -2, 0, true]], 2, 7, "I", "i");
      feet(pen, v, [[2, 2, 0, false], [-9, 0, 8, false]], 2, 8, "I", "i", "q");
      put(layer().blob([[-11, -10], [-4, -12], [5, -12], [7, -7], [3, -4.6], [-7, -4.6], [-11, -6]], (_, v) => (v < 0.35 ? "m" : "I")).blob([[2, -10], [7, -11], [7, -5], [3, -5]], "q", true), 0, up);
    } else {
      put(layer().line(-5, -2, -11, -2, "I", 2).line(-12, -3, -13, -7, "I", 2).line(-13, -8, -11, -10 - (q % 2), "m", 2));
      put(layer().blob([[-3, -13], [4, -13], [7, -7], [7.6, -1], [4, 0.4], [-4, 0.4], [-7.6, -1], [-6, -8]], (u) => (u < 0.3 ? "i" : u > 0.7 ? "m" : "I")).blob([[-1, -12], [4, -12], [4, -6], [2, -3], [-1, -6]], "q", true).rect(-3, -1, 3, 2, "q").rect(2, -1, 3, 2, "q").rect(1, -4, 1, 5, "i"));
    }
    neck(layer().blob([[-5, -13], [7, -13], [7, -10], [1, -8.4], [-5, -10]], SCARF), x0, up);
    const d = layer();
    d.poly([[-8, -17], [-7.4, -25.6], [-1, -21]], "I").poly([[3, -21], [9.4, -25.6], [10, -17]], "m").poly([[-6, -19], [-6, -23], [-3, -20]], "z").poly([[5, -20], [8, -23], [8, -19]], "z");
    // 옆으로 넓은 얼굴
    d.blob([[-9, -17], [-5, -21], [1, -21.6], [7, -21], [11, -17], [9, -12.4], [1, -10.8], [-7, -12.4]], tones("i", "I", "m"));
    d.blob([[-3, -13.4], [1, -16], [5, -13.4], [4, -10.8], [-2, -10.8]], "q", true).poly([[0, -21], [2, -21], [1.4, -16], [0.6, -16]], "q", true);
    for (const x of [-5, 4]) d.rect(x, -18, 3, 3, "y").rect(x + 1, -18, 1, 3, "K");
    d.rect(1, -15, 1, 1, "z");
    head(d, x0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? (q % 8 < 4 ? -1 : 0) : -(q % 2);
    const x0 = walking ? 3 : 0;
    if (walking) feet(pen, v, pawsBack(v), 2, 8, "I", "i", "q");
    else put(layer().rect(5, -3, 4, 3, "q"));
    const d = layer();
    d.poly([[-8, -17], [-7.4, -25.6], [-1, -21]], "I").poly([[3, -21], [9.4, -25.6], [10, -17]], "m");
    d.blob([[9, -15.6], [12.8, -15], [12, -12], [7, -11.6]], "q");
    head(d.blob([[-9, -17], [-5, -21], [1, -21.6], [7, -21], [11, -17], [9, -12.4], [1, -10.8], [-7, -12.4]], tones("i", "I", "m")), x0, up);
    neck(scarf(layer, -5, 8, -13), x0, up);
    if (walking) {
      const curl = q % 16 < 8 ? 0 : 1;
      put(layer().blob([[-7, -8], [-3, -12], [5, -13], [9, -10], [6, -5.6], [-2, -4.4], [-7, -5.6]], (u, v) => (v < 0.35 ? "m" : u < 0.2 ? "i" : "I")), 0, up);
      put(layer().line(-5, -9, -9, -13, "I", 2).line(-9, -13, -10, -20, "I", 2).line(-10, -21, -8 + curl, -24, "m", 2), 0, up);
    } else {
      put(layer().blob([[-3, -11.6], [1, -12.4], [5, -11.6], [8, -6], [8, -1], [4, 1], [-4, 1], [-7.6, -1], [-6.6, -6]], (u) => (u < 0.26 ? "i" : u > 0.7 ? "m" : "I")));
      // 바닥에 감은 꼬리
      put(layer().line(1, -1, -9, 0, "I", 2).line(-10, -1, -12, -5, "I", 2).line(-12, -6, -10, -8 - (q % 2), "m", 2));
    }
  },
});

/** 강아지: 늘어진 귀, 큰 주둥이, 혀. 네 발로 통통 걷고 꼬리를 친다. */
const dog = four({
  name: "강아지",
  stride: 12,
  tall: 25,
  spots: { mouth: [4, -3] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const wag = walking ? (q % 6 < 3 ? 0 : 2) : (q % 2) * 2;
    put(layer().line(-8, -8, -13, -12, "9", 3).line(-13, -13, -14 + wag / 2, -16, "9", 2).rect(-15 + wag / 2, -18, 3, 2, "q"), 0, up);
    feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true]], 4, 6, "9", "8");
    feet(pen, v, [[1, 2, 0, false], [-9, 0, 6, false]], 4, 7, "9", "8", "q");
    put(layer().blob([[-10, -11], [-5, -13], [4, -13], [7, -9], [5, -4], [-4, -4], [-9, -5]], (u, v) => (v < 0.35 ? "0" : u < 0.2 ? "8" : "9")), 0, up);
    neck(layer().blob([[-4, -12], [8, -12], [9, -9], [2, -6.4], [-4, -8]], SCARF), 0, up);
    const d = layer();
    d.blob([[-6, -18], [-3, -23.4], [2, -24.6], [7, -23.4], [10, -18], [9, -12], [2, -9.8], [-5, -12]], tones("8", "9", "0"));
    d.blob([[-3, -13], [0, -17], [2, -24], [4, -17], [7.6, -13], [6, -9.6], [-2, -9.6]], "q", true);
    eyes(d, -2, 5, -18);
    d.blob([[0.6, -15.4], [4.4, -15.4], [3.6, -12.8], [1.4, -12.8]], "K");
    head(d, 0, nod);
    head(layer().rect(2, -10, 2, 3, "z"), 0, nod);
    // 두 귀는 머리보다 늦게 따라온다
    head(layer().blob([[-5, -23], [-8.6, -21], [-10, -14], [-8.6, -10.4], [-6, -13], [-4.6, -19]], "8"), 0, up);
    head(layer().blob([[9, -23], [12, -21], [13, -14], [11.6, -10.4], [9.6, -13], [8.4, -19]], "8"), 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const wag = walking ? (q % 6 < 3 ? 0 : 2) : (q % 2) * 2;
    feet(pen, v, pawsBack(v), 4, 7, "9", "8", "q");
    head(layer().blob([[-6, -18], [-3, -23.4], [2, -24.6], [7, -23.4], [10, -18], [9, -12], [2, -9.8], [-5, -12]], tones("8", "9", "0")).poly([[1, -25], [5, -25], [4, -20], [3, -20]], "q", true), 0, nod);
    // 귀에 가린 주둥이의 끝
    head(layer().blob([[10, -15], [14.6, -14], [14, -10.6], [9, -10.6]], "q"), 0, nod);
    head(layer().blob([[-5, -23], [-8.6, -21], [-10, -14], [-8.6, -10.4], [-6, -13], [-4.6, -19]], "8"), 0, up);
    head(layer().blob([[9, -23], [12, -21], [13, -14], [11.6, -10.4], [9.6, -13], [8.4, -19]], "8"), 0, up);
    neck(scarf(layer, -4, 11, -13), 0, up);
    put(layer().blob([[-8, -9], [-4, -13], [5, -14], [9, -10], [6, -4], [-3, -2.6], [-8, -5]], (u, v) => (v < 0.35 ? "0" : u < 0.2 ? "8" : "9")), 0, up);
    put(layer().line(-6, -8, -11, -12, "9", 3).line(-11, -13, -12 + wag / 2, -17, "9", 2).rect(-13 + wag / 2, -19, 3, 2, "q"), 0, up);
  },
});

/** 토끼: 몸보다 긴 두 귀, 둥근 몸. 깡충 뛴다. */
const rabbit = four({
  name: "토끼",
  stride: 24,
  tall: 32,
  leap: 7,
  spots: { top: [4, -27] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, squat, x, y: sole, air } = hop(v, 7);
    const y = walking ? up + squat : 0;
    const nod = walking ? y : -(q % 2);
    put(layer().blob([[-12, -7], [-9, -10], [-6, -7], [-9, -4]], "q"), 0, y);
    // 긴 뒷발
    put(layer().rect(-8 + x, -1, 9, 2, "P"), 0, sole + (air ? 1 : 0));
    put(layer().rect(3 + x, -4, 3, 6, "q"), 0, sole);
    put(layer().blob([[-9, -7], [-5, -12], [2, -13], [7, -9], [6, -2], [-2, -1], [-8, -2]], (u, v) => (u < 0.25 || v > 0.8 ? "P" : "q")), 0, y);
    neck(layer().blob([[-5, -12], [7, -12], [7, -9], [1, -7.4], [-5, -9]], SCARF), 0, nod);
    const flop = air ? -3 : 0;
    head(layer().poly([[-4, -18], [-6 + flop, -29], [-4 + flop, -31.4], [-2 + flop, -31.4], [0, -28], [0.6, -18]], "P").poly([[-2.6, -19], [-4 + flop, -28], [-2.6 + flop, -29], [-1, -19]], "z"), 0, nod);
    head(layer().poly([[2, -18], [3 + flop, -29], [5 + flop, -31.4], [7 + flop, -31.4], [8 + flop / 2, -28], [6.6, -18]], "q").poly([[3.8, -19], [5 + flop, -29], [6.2 + flop, -28], [5.4, -19]], "z"), 0, nod);
    const d = layer().blob([[-7, -16], [-3, -20.4], [2, -21], [7, -20], [10, -16], [8, -11.6], [2, -9.8], [-5, -11.4]], (u) => (u < 0.2 ? "P" : "q"));
    eyes(d, -2, 6, -17);
    d.rect(2, -14, 2, 1, "z").rect(2, -13, 2, 1, "o").rect(-5, -14, 2, 1, "z").rect(8, -14, 1, 1, "z");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, squat, x, y: sole, air } = hop(v, 7);
    const y = walking ? up + squat : 0, nod = walking ? y : -(q % 2), flop = air ? -3 : 0;
    put(layer().rect(5 + x, -5, 3, 4, "q"), 0, sole);
    put(layer().rect(3 + x, -2, 5, 2, "P").rect(-7 + x, 0, 6, 2, "P"), 0, sole + (air ? 1 : 0));
    head(layer().poly([[-4, -18], [-6 + flop, -29], [-4 + flop, -31.4], [-2 + flop, -31.4], [0, -28], [0.6, -18]], "P"), 0, nod);
    head(layer().poly([[2, -18], [3 + flop, -29], [5 + flop, -31.4], [7 + flop, -31.4], [8 + flop / 2, -28], [6.6, -18]], "q"), 0, nod);
    const d = layer().blob([[8, -15.6], [11.8, -14.8], [11, -11.6], [6, -11]], "q").rect(11, -15, 1, 1, "z");
    head(d.blob([[-7, -16], [-3, -20.4], [2, -21], [7, -20], [10, -16], [8, -11.6], [2, -9.8], [-5, -11.4]], tones("P", "q", "q")), 0, nod);
    neck(scarf(layer, -5, 8, -13), 0, nod);
    put(layer().blob([[-8, -5], [-5, -10], [1, -12], [7, -10], [9, -5], [5, -0.6], [-4, -0.4]], (u, v) => (u < 0.25 || v > 0.7 ? "p" : "P")), 0, y);
    // 솜뭉치 꼬리
    put(ball(layer(), -3, -5, 3.8, 3.6, "q").rect(-5, -4, 2, 1, "P").rect(-3, -3, 2, 1, "P"), 0, y);
  },
});

/** 시바견: 등 위로 동그랗게 말린 꼬리, 작은 세모 귀, 흰 볼과 눈썹 점, 웃는 눈. 가슴을 펴고 종종 걷는다. */
const shiba = four({
  name: "시바견",
  stride: 12,
  tall: 26,
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v);
    const nod = nodOf(v, up);
    // 말린 꼬리: 가운데의 크림색 심까지 소용돌이로 보인다
    const t = layer();
    ball(t, -9, -16, 5.6, 5.4, (u, v) => (v < 0.4 && u > 0.3 ? "0" : "9"));
    ball(t, -8.6, -15.4, 3, 2.8, "q");
    t.rect(-9, -16, 2, 2, "8").rect(-8, -14, 3, 1, "8");
    put(t, 0, up);
    feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true]], 3, 6, "8", "8");
    feet(pen, v, [[1, 2, 0, false], [-9, 0, 6, false]], 3, 7, "9", "8", "q");
    put(layer().blob([[-10, -11], [-4, -12.4], [5, -13], [8, -9], [5, -4], [-4, -4.6], [-10, -5]], (_, v) => (v < 0.35 ? "0" : "9")).blob([[0, -11], [7, -12], [7.6, -7], [4, -3], [0, -5]], "q", true), 0, up);
    neck(scarf(layer, -4.1, 9.1, -11, { mid: 3 }), 0, up);
    const d = layer();
    d.poly([[-6, -18], [-6, -25], [-4, -25], [0, -20.6]], "9").poly([[5, -20.6], [9, -25], [11, -25], [11, -18]], "9").rect(-4, -22, 2, 2, "8").rect(7, -22, 2, 2, "8");
    // 볼이 옆으로 통통한 식빵 같은 얼굴
    d.blob([[-7, -16], [-5, -20.6], [2.5, -22.4], [10, -20.6], [12, -16], [10.6, -11.4], [2.5, -9.4], [-5.6, -11.4]], tones("9", "9", "0"));
    d.blob([[-7.6, -13], [-3.6, -16], [0.6, -14.4], [2.5, -17], [4.4, -14.4], [8.6, -16], [12.6, -13], [9, -9.4], [-4, -9.4]], "q", true);
    d.rect(-3, -20, 2, 1, "q").rect(6, -20, 2, 1, "q");
    // 웃느라 휜 눈
    for (const x of [-4, 6]) d.rect(x + 1, -18, 2, 1, "K").rect(x, -17, 1, 1, "K").rect(x + 3, -17, 1, 1, "K");
    d.rect(2, -15, 2, 2, "K").rect(1, -12, 1, 1, "K").rect(4, -12, 1, 1, "K").rect(2, -12, 2, 2, "z");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 3, 7, "9", "8", "q");
    const d = layer().poly([[-6, -18], [-6, -25], [-4, -25], [0, -20.6]], "9").poly([[5, -20.6], [9, -25], [11, -25], [11, -18]], "0");
    d.blob([[10, -16], [15, -14.6], [14.4, -11], [8, -10.4]], "q").rect(14, -15, 2, 2, "K");
    head(d.blob([[-7, -16], [-5, -20.6], [2.5, -22.4], [10, -20.6], [12, -16], [10.6, -11.4], [2.5, -9.4], [-5.6, -11.4]], tones("8", "9", "0")), 0, nod);
    neck(scarf(layer, -4, 11, -13, { sag: 5 }), 0, up);
    put(layer().blob([[-8, -7], [-4, -11.6], [4, -12.4], [9, -9], [6, -4], [-3, -2.4], [-8, -4]], (u, v) => (v < 0.35 ? "0" : u < 0.2 ? "8" : "9")).blob([[-8, -4], [-4, -6], [2, -4.6], [2, -1], [-8, -1]], "q", true), 0, up);
    // 등에 얹은 말린 꼬리
    const t = ball(layer(), -4, -12.4, 5.6, 5.4, (u, v) => (v < 0.4 && u > 0.3 ? "0" : "9"));
    put(ball(t, -3.6, -11.8, 3, 2.8, "q").rect(-4, -13, 2, 2, "8").rect(-3, -11, 3, 1, "8"), 0, up);
  },
});

/** 푸들의 곱슬 털. 털을 민 살(L, k)보다 밝아야 털방울이 하나씩 보인다. */
const WOOL: Fill = (u, v) => (u < 0.18 || v > 0.84 ? "r" : v < 0.6 && u > 0.36 ? "F" : "f");
/** 푸들의 정수리: 머리와 이어진 둥근 털 뭉치. 가장자리와 결이 곱슬곱슬하다. */
function topknot(d: Dots) {
  for (const [x, y] of [[-3.6, -23], [-4, -26], [-2.4, -29], [0.6, -31], [4.4, -31], [7.4, -29], [9, -26], [8.6, -23]]) ball(d, x, y, 2.2, 2.2, x < 2 ? "f" : "F");
  ball(d, 2.5, -26, 6.6, 5.4, WOOL);
  for (const [x, y] of [[-2, -28], [2, -29], [0, -25], [4, -26], [7, -28], [6, -23]]) d.rect(x, y, 2, 1, "r").rect(x - 1, y - 1, 1, 1, "r");
  return d;
}
/** 푸들의 가는 다리와, 발을 따라가는 발목의 털방울. */
function pompoms(pen: Limbs, v: View, spots: Foot[]) {
  for (const [x, y, phase, far] of spots) {
    feet(pen, v, [[x, y, phase, far]], 2, 10, "k", "L");
    const at = stepAt(v, phase);
    pen.put(ball(pen.layer(), x + 1 + at.x, y - 3 + at.y, 2.8, 2.2, far ? "r" : "f"));
  }
}

/** 푸들: 정수리의 커다란 털 뭉치와 두 귀, 꼬리 끝, 발목의 털방울. 주둥이와 허리는 털을 밀었다. 가는 다리로 콕콕 딛는다. */
const poodle = four({
  name: "푸들",
  stride: 12,
  tall: 33,
  spots: { top: [3, -31] },
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    put(layer().line(-9, -11, -12, -15, "k", 2), 0, up);
    put(ball(layer(), -12.6, -18, 3.6, 3.6, WOOL), 0, up);
    pompoms(pen, v, [[5, 0, 6, true], [-6, -1, 0, true], [1, 2, 0, false], [-9, 0, 6, false]]);
    // 털을 민 허리와 가슴의 털 뭉치
    put(layer().blob([[-10, -12], [-4, -12], [0, -13], [2, -9], [-3, -7.6], [-9, -8]], tones("L", "k", "k")), 0, up);
    put(ball(layer(), 3, -10.4, 6, 4.4, WOOL), 0, up);
    neck(scarf(layer, -3.5, 8.5, -13, { mid: 3 }), 0, nod);
    const d = layer().blob([[-4, -19], [-2, -23], [7, -23], [9, -19], [7.6, -14], [2.5, -11.6], [-2.6, -14]], tones("k", "r", "r"));
    topknot(d);
    d.blob([[-1, -14.6], [2.5, -17.6], [6, -14.6], [5, -11.6], [0, -11.6]], "S", true);
    eyes(d, -1, 5, -20);
    d.rect(2, -17, 2, 2, "K").rect(2, -14, 2, 1, "k");
    head(d, 0, nod);
    head(ball(ball(layer(), -6, -17.4, 3, 4.8, WOOL), 11, -17.4, 3, 4.8, WOOL), 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    pompoms(pen, v, pawsBack(v));
    head(layer().blob([[8, -18], [15, -17], [14.6, -13.6], [8, -13]], "S").rect(14, -18, 2, 2, "K"), 0, nod);
    head(topknot(layer().blob([[-4, -19], [-2, -23], [7, -23], [9, -19], [7.6, -14], [2.5, -11.6], [-2.6, -14]], "r")), 0, nod);
    head(ball(ball(layer(), -5, -17.4, 3, 4.8, WOOL), 10, -17.4, 3, 4.8, WOOL), 0, up);
    neck(scarf(layer, -4, 10, -14, { sag: 5 }), 0, nod);
    put(ball(layer(), 4, -9, 5.6, 3.4, WOOL), 0, up);
    // 털을 민 허리와 엉덩이
    put(layer().blob([[-7, -8], [-3, -10.6], [2, -10], [3, -7.4], [0, -5], [-6, -5]], tones("L", "k", "k")).line(-6, -8, -9, -11, "k", 2), 0, up);
    put(ball(layer(), -10.4, -13, 3.6, 3.8, WOOL), 0, up);
  },
});

/** 아기 돼지: 살구색 공, 큰 코, 접힌 귀, 돼지꼬리. 짧은 다리로 종종거린다. */
const piglet = four({
  name: "아기 돼지",
  stride: 8,
  tall: 24,
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v);
    const nod = nodOf(v, up);
    put(layer().rect(-12, -10, 2, 1, "s").rect(-13, -12, 1, 2, "s").rect(-12, -13, 2, 1, "s").rect(-11, -12, 1, 1, "s").rect(-14, -9, 2, 1, "s"), 0, up);
    feet(pen, v, [[4, 0, 4, true], [-5, -1, 0, true], [0, 2, 0, false], [-8, 0, 4, false]], 4, 4, "s", "s", "d");
    put(ball(layer(), -1.5, -8.4, 9, 6.6, (u, v) => (u < 0.2 || v > 0.8 ? "s" : "S")), 0, up);
    neck(scarf(layer, -4, 10, -10, { mid: 3.5 }), 0, up);
    const d = layer().blob([[-7, -14], [-4, -20], [3, -22], [10, -20], [13, -14], [10, -9.4], [3, -7.8], [-4, -9.4]], (u) => (u < 0.18 ? "s" : "S"));
    eyes(d, -3, 8, -18);
    d.rect(-5, -13, 2, 1, "z").rect(10, -13, 2, 1, "z").rect(2, -10, 4, 1, "d");
    head(d, 0, nod);
    head(ball(layer(), 3.5, -13, 4.2, 2.9, "s").rect(1, -14, 2, 2, "R").rect(4, -14, 2, 2, "R"), 0, nod);
    head(layer().poly([[-7, -23], [0, -21.6], [-4, -18], [-8, -17]], "s"), 0, nod);
    head(layer().poly([[13, -23], [6, -21.6], [10, -18], [14, -17]], "s"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 4, 5, "s", "s", "d");
    head(ball(layer(), 13, -13, 2.8, 2.9, "s"), 0, nod);
    head(layer().blob([[-7, -14], [-4, -20], [3, -22], [10, -20], [13, -14], [10, -9.4], [3, -7.8], [-4, -9.4]], (u) => (u < 0.18 ? "s" : "S")), 0, nod);
    head(layer().poly([[-7, -23], [0, -21.6], [-4, -18], [-8, -17]], "s"), 0, nod);
    head(layer().poly([[13, -23], [6, -21.6], [10, -18], [14, -17]], "s"), 0, nod);
    neck(scarf(layer, -4, 12, -13, { sag: 5.4 }), 0, up);
    put(ball(layer(), -0.5, -6.6, 9, 5.6, (u, v) => (u < 0.2 || v > 0.8 ? "s" : "S"))
      // 돌돌 말린 꼬리
      .rect(-6, -10, 4, 1, "d").rect(-7, -9, 1, 4, "d").rect(-6, -5, 4, 1, "d").rect(-2, -9, 1, 3, "d").rect(-4, -7, 2, 1, "d").rect(-5, -8, 1, 1, "d"), 0, up);
  },
});

/** 양: 몽글몽글한 구름 몸, 검은 얼굴과 가는 다리. */
const sheep = four({
  name: "양",
  stride: 12,
  tall: 27,
  spots: (v) => ({ top: v.back ? [7, -25] : [4, -25] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v);
    const nod = nodOf(v, up);
    feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true], [0, 2, 0, false], [-8, 0, 6, false]], 2, 5, "T", "t");
    const b = layer();
    for (const [x, y, r] of [[-10, -8, 4], [-9, -13, 4.4], [-4, -17, 4.6], [2, -17, 4.6], [6, -12, 4.4], [5, -7, 4], [-1, -6.4, 4], [-6, -6, 3.6], [-3, -11, 6]]) ball(b, x, y, r, r, "q");
    // 털 뭉치의 그늘 자국
    for (const [x, y] of [[-10, -11], [-5, -14], [-7, -7], [-2, -9]]) b.rect(x, y, 3, 1, "P").rect(x - 1, y - 1, 1, 1, "P").rect(x + 3, y - 1, 1, 1, "P");
    b.rect(-13, -7, 2, 2, "P").rect(-8, -4, 5, 1, "P").rect(-2, -4, 4, 1, "P");
    put(b, 0, up);
    neck(scarf(layer, -2.4, 10.4, -10, { mid: 4.5 }), 0, up);
    head(layer().poly([[0, -18], [-6, -17], [-7, -14], [-4, -13], [1, -15]], "t"), 0, nod);
    head(layer().poly([[8, -18], [13, -17], [14, -14], [11, -13], [7, -15]], "T"), 0, nod);
    const d = layer().blob([[-2, -17], [0, -20], [8, -20], [10, -17], [8, -11.6], [4.4, -9], [0.6, -11.6]], (u) => (u < 0.3 ? "t" : "T"));
    for (const x of [0, 6]) d.rect(x, -17, 3, 4, "q").rect(x + 1, -16, 2, 3, "K").rect(x + 1, -16, 1, 1, "e");
    d.rect(3, -12, 1, 1, "z").rect(5, -12, 1, 1, "z");
    head(d, 0, nod);
    const cap = layer();
    for (const [x, y, r] of [[-0.6, -21, 2.8], [4, -22.4, 3.6], [8.6, -21, 2.8]]) ball(cap, x, y, r, r, "q");
    head(cap.rect(1, -20, 2, 1, "P").rect(5, -20, 2, 1, "P"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 2, 6, "T", "t");
    head(layer().poly([[4, -19], [-2, -18], [-3, -15], [0, -14], [5, -16]], "t").poly([[11, -19], [16, -18], [17, -15], [14, -14], [10, -16]], "T"), 0, nod);
    head(layer().blob([[2, -17], [4, -21], [11, -21], [13, -17], [14, -12], [10, -10], [4, -12]], tones("t", "T", "T")), 0, nod);
    const cap = layer();
    for (const [x, y, r] of [[3, -21, 3], [7.4, -22.6, 3.8], [12, -21, 2.8]]) ball(cap, x, y, r, r, "q");
    head(cap.rect(4, -20, 2, 1, "P").rect(8, -20, 3, 1, "P"), 0, nod);
    neck(scarf(layer, 0, 13, -13, { sag: 6 }), 0, up);
    const b = layer();
    for (const [x, y, r] of [[-8, -7, 4], [-8, -12, 4.4], [-3, -15.4, 4.6], [3, -13.4, 4.4], [6, -8, 4], [2, -5, 3.8], [-4, -5, 3.8], [-2, -10, 6]]) ball(b, x, y, r, r, "q");
    for (const [x, y] of [[-8, -11], [-3, -14], [-7, -6], [3, -10], [2, -5]]) b.rect(x, y, 3, 1, "P").rect(x - 1, y - 1, 1, 1, "P").rect(x + 3, y - 1, 1, 1, "P");
    put(b.rect(-11, -6, 2, 2, "P").rect(-6, -2, 5, 1, "P").rect(1, -2, 4, 1, "P"), 0, up);
    put(ball(layer(), -3.5, -7.5, 3, 2.6, (_, v) => (v > 0.6 ? "P" : "q")), 0, up);
  },
});

/** 염소의 뿔 한쪽: 이마에서 솟아 양쪽으로 크게 휜다. */
function horn({ layer, head }: Limbs, s: number, nod: number) {
  const x = (n: number) => 3 + s * n;
  const h = layer().poly([[x(0.6), -21], [x(1), -26], [x(4), -29], [x(8.6), -28.6], [x(12), -24.6], [x(11.4), -23.4], [x(8), -25.4], [x(5.4), -25], [x(4.4), -21]], s < 0 ? "k" : "r");
  for (const [rx, ry] of [[2, -23], [3, -26], [6, -28], [9, -27]]) h.poly([[x(rx) - 1, ry], [x(rx) + 1, ry], [x(rx) + 1, ry + 1], [x(rx) - 1, ry + 1]], s < 0 ? "L" : "k", true);
  head(h, 0, nod);
}

/** 염소: 뒤로 크게 휜 뿔, 턱수염, 가로로 긴 눈동자. 깡충깡충 뛰어간다. */
const goat = four({
  name: "염소",
  stride: 24,
  tall: 28,
  leap: 3,
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, squat, x: ahead, y: sole } = hop(v, 3);
    const y = up + squat + 2;
    const nod = walking ? y : y - (q % 2);
    put(layer().poly([[-8, -13], [-12, -18], [-12, -13], [-9, -10]], "q"), 0, y);
    for (const [x, dy, far] of [[4, 0, true], [-5, -1, true], [0, 2, false], [-9, 0, false]] as const) {
      const [fx, fy] = [x + ahead, dy + sole];
      put(layer().line(x + 1, dy - 7 + y, fx, fy - 3, far ? "p" : "P", 3).rect(fx, fy - 2, 3, 2, "t"));
    }
    put(layer().blob([[-10, -12], [-4, -13.6], [5, -14], [7, -9], [3, -5], [-4, -5.6], [-10, -7]], (u, v) => (u < 0.18 || v > 0.75 ? "P" : "q")), 0, y);
    neck(scarf(layer, -4, 10, -11.6), 0, nod);
    for (const s of [-1, 1]) horn(pen, s, nod);
    head(layer().poly([[-2, -20], [-8, -20], [-9, -17], [-5, -16], [-1, -17]], "P").rect(-7, -19, 3, 1, "z"), 0, nod);
    head(layer().poly([[7, -20], [13, -20], [14, -17], [10, -16], [6, -17]], "q").rect(10, -19, 3, 1, "z"), 0, nod);
    const d = layer().blob([[-3, -18], [-1, -22], [3, -23], [7, -22], [9, -18], [8, -13], [4, -10.6], [0, -13]], (u) => (u < 0.2 ? "P" : "q"));
    for (const x of [-1, 5]) d.rect(x, -19, 3, 3, "y").rect(x, -18, 3, 2, "K").rect(x + 2, -18, 1, 1, "e").rect(x, -16, 3, 1, "K");
    d.rect(3, -14, 1, 1, "z").rect(5, -14, 1, 1, "z").rect(3, -12, 3, 1, "k");
    head(d, 0, nod);
    head(layer().poly([[2.4, -10.6], [5.6, -10.6], [5, -8.6], [4, -7]], "q"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, squat, x: ahead, y: sole } = hop(v, 3);
    const y = up + squat + 2, nod = walking ? y : y - (q % 2);
    for (const [x, dy, far] of [[3, -4, true], [-6, -1, true], [6, -2, false], [-3, 1, false]] as const) {
      const [fx, fy] = [x + ahead, dy + sole];
      put(layer().line(x, dy - 7 + y, fx, fy - 3, far ? "p" : "P", 3).rect(fx, fy - 2, 3, 2, "t"));
    }
    for (const s of [-1, 1]) horn(pen, s, nod);
    head(layer().poly([[-2, -20], [-8, -20], [-9, -17], [-5, -16], [-1, -17]], "P").poly([[7, -20], [13, -20], [14, -17], [10, -16], [6, -17]], "q"), 0, nod);
    // 옆으로 보이는 코끝과 턱수염
    const d = layer().blob([[7, -17], [12, -15], [11.4, -12], [6, -12]], "q").poly([[8, -12], [11, -12], [10, -8]], "q").rect(11, -15, 1, 1, "z");
    head(d.blob([[-3, -18], [-1, -22], [3, -23], [7, -22], [9, -18], [8, -13], [4, -10.6], [0, -13]], tones("P", "q", "q")), 0, nod);
    neck(scarf(layer, -4, 11, -14, { sag: 5 }), 0, nod);
    put(layer().blob([[-8, -8], [-4, -11], [3, -11.6], [8, -9], [6, -5], [-3, -4], [-8, -6]], (u, v) => (u < 0.18 || v > 0.75 ? "P" : "q")), 0, y);
    put(layer().poly([[-3, -7], [-7, -8], [-11, -14], [-7, -13]], "q"), 0, y);
  },
});

/** 젖소: 네모난 몸의 검은 얼룩, 분홍 주둥이, 짧은 뿔과 옆귀, 술 달린 꼬리. */
const cow = four({
  name: "젖소",
  stride: 16,
  tall: 27,
  spots: { top: [4, -24] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const sway = walking ? (q % 16 < 8 ? 0 : 1) : q % 2;
    put(layer().line(-10, -13, -13, -9, "P", 1).line(-13, -9, -13 + sway, -5, "P", 1).rect(-14 + sway, -5, 3, 3, "t"), 0, up);
    feet(pen, v, [[5, 0, 8, true], [-5, -1, 0, true]], 4, 6, "P", "p", "t");
    put(layer().rect(-4, -5, 5, 3, "z"), 0, up);
    feet(pen, v, [[1, 2, 0, false], [-9, 0, 8, false]], 4, 7, "q", "p", "t");
    const b = layer().blob([[-11, -14], [-4, -15], [5, -15], [8, -11], [7, -5], [-2, -4.4], [-11, -5]], (u, v) => (u < 0.12 || v > 0.84 ? "P" : "q"));
    b.blob([[-9, -16], [-3, -16], [-3, -11], [-6, -8.6], [-10, -11]], "t", true).blob([[-1, -8], [3, -9], [4, -5], [0, -4]], "t", true);
    put(b, 0, up);
    neck(scarf(layer, -3.6, 9.6, -11, { mid: 3.5 }), 0, up);
    head(layer().poly([[-3, -20], [-6, -25], [-3, -25.6], [0, -21]], "F").poly([[7, -21], [10, -25.6], [13, -25], [10, -20]], "F"), 0, nod);
    head(layer().poly([[-3, -20], [-9, -20.6], [-10, -17.4], [-6, -15.6], [-2, -17]], "t").rect(-8, -19, 3, 1, "z"), 0, nod);
    head(layer().poly([[10, -20], [14.4, -20.6], [15, -17.4], [12, -15.6], [8, -17]], "T").rect(12, -19, 2, 1, "z"), 0, nod);
    const d = layer().blob([[-4, -18], [-2, -22], [3.5, -23.4], [9, -22], [11, -18], [10, -12], [3.5, -9.4], [-3, -12]], (u) => (u < 0.16 ? "P" : "q"));
    d.blob([[-5, -23], [1, -24], [1.6, -18], [-1, -14], [-5, -15]], "t", true).blob([[6, -24], [12, -23], [12, -15], [8, -15], [6, -19]], "T", true);
    for (const x of [-2, 7]) d.rect(x, -19, 2, 3, "K").rect(x + 1, -19, 1, 1, "e").rect(x - 1, -19, 1, 3, "q").rect(x + 2, -19, 1, 3, "q");
    head(d, 0, nod);
    head(ball(layer(), 3.5, -12, 6.2, 3.6, (_, v) => (v > 0.7 ? "z" : "s")).rect(0, -13, 2, 2, "R").rect(5, -13, 2, 2, "R"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), sway = walking ? (q % 16 < 8 ? 0 : 1) : q % 2;
    feet(pen, v, pawsBack(v), 4, 7, "q", "p", "t");
    head(layer().poly([[-3, -20], [-6, -25], [-3, -25.6], [0, -21]], "F").poly([[7, -21], [10, -25.6], [13, -25], [10, -20]], "F"), 0, nod);
    head(layer().poly([[-3, -20], [-9, -20.6], [-10, -17.4], [-6, -15.6], [-2, -17]], "t").poly([[10, -20], [14.4, -20.6], [15, -17.4], [12, -15.6], [8, -17]], "T"), 0, nod);
    head(layer().blob([[9, -15], [14.4, -14], [14, -10], [8, -9.6]], "s").rect(13, -13, 1, 2, "R"), 0, nod);
    const d = layer().blob([[-4, -18], [-2, -22], [3.5, -23.4], [9, -22], [11, -18], [10, -12], [3.5, -9.4], [-3, -12]], tones("P", "q", "q"));
    head(d.blob([[-5, -23], [1, -24], [1.6, -18], [-1, -13], [-5, -13]], "t", true).blob([[6, -24], [12, -23], [12, -15], [8, -15], [6, -19]], "T", true), 0, nod);
    neck(scarf(layer, -3.6, 11, -14, { sag: 5 }), 0, up);
    put(layer().rect(-1, -5, 5, 3, "z"), 0, up);
    const b = layer().blob([[-9, -9], [-5, -11.4], [4, -12], [9, -9.4], [8, -5], [-2, -4], [-9, -5]], (u, v) => (u < 0.14 || v > 0.84 ? "P" : "q"));
    put(b.blob([[-5, -13], [0, -13], [-1, -9], [-4, -8]], "t", true).blob([[2, -11], [7, -12], [9, -8], [5, -5], [2, -7]], "t", true), 0, up);
    put(layer().line(-6, -9, -11, -8, "P", 1).line(-11, -8, -12 + sway, -4, "P", 1).rect(-13 + sway, -4, 3, 4, "t"), 0, up);
  },
});

/** 조랑말: 바람에 날리는 크림색 갈기와 바닥까지 오는 꼬리, 콧등의 흰 줄. 고개를 들고 달린다. */
const pony = four({
  name: "조랑말",
  stride: 20,
  tall: 29,
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? [0, -1, -2, -1][Math.floor(q / 2.5) % 4] : 0;
    const nod = nodOf(v, up);
    const flow = walking ? 2 : 0;
    put(layer().blob([[-7, -14], [-11, -15 - flow], [-15, -10 - flow], [-15, -3 - flow], [-13, 0 - flow * 2], [-11, -4 - flow], [-10, -9], [-7, -10]], (u) => (u < 0.35 ? "P" : "q")), 0, up);
    feet(pen, v, [[4, 0, 10, true], [-4, -1, 0, true]], 3, 9, "8", "8", "l");
    feet(pen, v, [[0, 2, 0, false], [-8, 0, 10, false]], 3, 9, "9", "8", "l");
    put(layer().blob([[-9, -14], [-3, -14], [4, -16], [6, -10], [2, -6.4], [-4, -7.4], [-9, -8]], (_, v) => (v < 0.35 ? "0" : v > 0.8 ? "8" : "9")), 0, up);
    put(layer().poly([[-2, -20], [6, -20], [6, -11], [-2, -11]], "9"), 0, up);
    neck(scarf(layer, -2.5, 7.5, -14, { mid: 3 }), 0, nod);
    head(layer().poly([[-1, -23], [-2, -29], [2, -25]], "8").poly([[4, -25], [7, -29], [7, -23]], "9"), 0, nod);
    // 옆으로 긴 얼굴
    const d = layer().blob([[-4, -20], [-1, -25], [4, -25.6], [8, -22.6], [11, -17.6], [12.6, -14], [10, -11.4], [6, -11.6], [1, -14], [-3, -16]], tones("8", "9", "0"));
    d.poly([[4, -26], [6, -26], [9, -18], [7, -17]], "q", true).blob([[7, -14.6], [11, -16], [13, -13.6], [10, -11], [7, -11.6]], "P", true);
    eyes(d, 1, 7, -21);
    d.rect(9, -14, 1, 1, "l").rect(11, -14, 1, 1, "l");
    head(d, 0, nod);
    // 갈기: 정수리에서 등까지, 앞머리 한 가닥
    head(layer().blob([[2, -28], [-3, -27], [-6 - flow, -22], [-8 - flow, -15], [-6 - flow, -12], [-3, -14], [-2, -19], [0, -23]], (u) => (u < 0.4 ? "P" : "q")), 0, nod);
    head(layer().poly([[0, -28], [4, -27.6], [7, -23], [3, -23.4]], "q"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? [0, -1, -2, -1][Math.floor(q / 2.5) % 4] : 0;
    const nod = nodOf(v, up), flow = walking ? 2 : 0;
    feet(pen, v, pawsBack(v), 3, 9, "9", "8", "l");
    head(layer().poly([[-1, -23], [-2, -29], [2, -25]], "8").poly([[4, -25], [7, -29], [7, -23]], "9"), 0, nod);
    const d = layer().blob([[-3, -20], [-1, -25], [4, -25.6], [8, -23], [11, -19], [13.4, -16], [12, -13], [8, -13], [2, -12], [-3, -14]], tones("8", "9", "0"));
    head(d.blob([[10, -17], [13, -18], [14.6, -15], [12, -12], [9, -13]], "P", true), 0, nod);
    put(layer().poly([[-1, -18], [7, -18], [8, -10], [-2, -10]], "9"), 0, up);
    neck(scarf(layer, -3, 9.4, -15, { sag: 5 }), 0, nod);
    put(layer().blob([[-8, -9], [-4, -12.6], [4, -13.4], [8, -11], [7, -6.6], [-2, -5.4], [-8, -6.6]], (u, v) => (v < 0.35 ? "0" : u < 0.2 ? "8" : "9")), 0, up);
    // 목덜미를 타고 내린 갈기
    head(layer().blob([[4, -28], [0, -28], [-4, -25], [-6 - flow, -19], [-6 - flow, -13], [-3 - flow, -11], [1, -13], [4, -18], [6, -24]], (u) => (u < 0.3 ? "P" : "q")), 0, nod);
    // 바닥까지 오는 꼬리
    put(layer().blob([[-1, -10], [-6, -11], [-10 - flow / 2, -7], [-11 - flow, -1], [-8 - flow, 2 - flow], [-5, -1 - flow], [-3, -5]], (u) => (u < 0.35 ? "P" : "q")), 0, up);
  },
});

/** 당나귀의 귀 한쪽. droop: 걸을 때 처지는 px. 뒷모습에서는 안쪽이 보이지 않는다. */
function longEar({ layer, head }: Limbs, { back }: View, s: number, nod: number, droop: number) {
  const x = (n: number) => 3.5 + s * n;
  const h = layer().poly([[x(0.6), -18], [x(2.4), -24 + droop], [x(5), -29 + droop], [x(7.6), -31 + droop], [x(9), -29 + droop], [x(8.6), -24 + droop], [x(6), -17]], s < 0 ? "T" : "u");
  if (!back) h.poly([[x(3), -19], [x(4.4), -24 + droop], [x(6.4), -28 + droop], [x(7), -24 + droop], [x(5.4), -19]], "z", true);
  head(h.poly([[x(4), -27.6 + droop], [x(5), -33 + droop], [x(10), -33 + droop], [x(10), -27.6 + droop]], "t", true), 0, nod);
}

/** 당나귀: 머리보다 긴 귀, 흰 주둥이와 눈가, 짧고 검은 갈기. 고개를 숙이고 터벅터벅 걷는다. */
const donkey = four({
  name: "당나귀",
  stride: 12,
  tall: 32,
  sniff: { nod: 6, ahead: 4 },
  spots: { top: [4, -27] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = walking ? (q % 12 < 6 ? 1 : 0) : q % 2;
    put(layer().line(-10, -12, -13, -7, "T", 1).rect(-14, -7, 2, 4, "t"), 0, up);
    feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true]], 3, 6, "T", "t");
    feet(pen, v, [[0, 2, 0, false], [-9, 0, 6, false]], 3, 7, "u", "t", "t");
    put(layer().blob([[-11, -12], [-4, -13], [4, -15], [7, -10], [3, -5], [-3, -4], [-10, -6]], (_, v) => (v > 0.74 ? "q" : v < 0.3 ? "U" : "u")).line(-3, -14, -4, -8, "t", 1), 0, up);
    neck(scarf(layer, -4.1, 11.1, -9, { mid: 4 }), 0, up);
    const droop = walking && q % 12 < 6 ? 1 : 0;
    for (const s of [-1, 1]) longEar(pen, v, s, nod, droop);
    const d = layer().blob([[-4, -17], [-1, -21], [3.5, -22], [8, -21], [11, -17], [10, -12], [8.6, -9.6], [3.5, -8], [-1, -10], [-3, -12]], tones("T", "u", "u"));
    ball(d, -0.5, -16.4, 3, 3, "q", true);
    ball(d, 7.6, -16.4, 3, 3, "q", true);
    eyes(d, -1, 7, -18);
    head(d, 0, nod);
    head(ball(layer(), 4, -11.4, 5.6, 3.5, (_, v) => (v > 0.76 ? "P" : "q")).rect(1, -13, 1, 2, "T").rect(6, -13, 1, 2, "T").rect(2, -10, 4, 1, "o"), 0, nod);
    head(layer().poly([[2, -19], [2, -23], [3.5, -24.4], [5, -23], [5, -19]], "t"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? (q % 12 < 6 ? 1 : 0) : q % 2, droop = walking && q % 12 < 6 ? 1 : 0;
    feet(pen, v, pawsBack(v), 3, 7, "u", "t", "t");
    for (const s of [-1, 1]) longEar(pen, v, s, nod, droop);
    head(layer().blob([[9, -15], [14.6, -13.6], [14, -9.6], [8, -9.6]], "q").rect(13, -13, 1, 2, "T"), 0, nod);
    head(layer().blob([[-4, -17], [-1, -21], [3.5, -22], [8, -21], [11, -17], [10, -12], [8.6, -9.6], [3.5, -8], [-1, -10], [-3, -12]], tones("T", "u", "u")), 0, nod);
    // 곧게 선 갈기
    head(layer().poly([[2, -9], [1.4, -22], [3.5, -24.4], [5.6, -22], [5, -9]], "t"), 0, nod);
    neck(scarf(layer, -4, 11, -12, { sag: 5 }), 0, up);
    put(layer().blob([[-9, -7], [-5, -10], [3, -10.6], [8, -9], [7, -5], [-2, -3], [-9, -4]], (_, v) => (v > 0.8 ? "q" : v < 0.3 ? "U" : "u")), 0, up);
    put(layer().line(-1, -9, -4, -5, "t", 1).rect(-6, -5, 3, 5, "t"), 0, up);
  },
});

/** 알파카의 목. 몸보다 먼저 놓아서, 숙여도 밑동이 가슴 털 뒤에 남는다. */
const longNeck = ({ layer, head }: Limbs, nod: number) => head(layer().poly([[1.4, -24], [6.6, -24], [7, -11], [1, -11]], (u) => (u < 0.3 ? "P" : "q")), 0, nod);
/** 알파카의 바나나 같은 귀와 부푼 앞머리. */
function fringe({ layer, head }: Limbs, nod: number) {
  head(layer().poly([[0, -28], [-3, -29], [-4, -33.6], [-2.4, -33.6], [1, -30]], "P").poly([[7, -30], [10.4, -33.6], [12, -33.6], [11, -29], [8, -28]], "q"), 0, nod);
  const d = layer();
  for (const [x, y, r] of [[-0.2, -28.2, 2.8], [4, -29.4, 3.6], [8.2, -28.2, 2.8]]) ball(d, x, y, r, r, "q");
  head(d.rect(0, -27, 2, 1, "P").rect(3, -28, 3, 1, "P").rect(7, -27, 2, 1, "P"), 0, nod);
}

/** 알파카: 곧게 선 긴 목, 눈 위로 부푼 앞머리, 솜 같은 몸. 목도리는 목의 밑동에 둘러 긴 목이 드러난다. */
const alpaca = four({
  name: "알파카",
  stride: 12,
  tall: 34,
  chest: true,
  spots: { top: [4, -31], mouth: [4, -14] },
  sniff: { nod: 6, ahead: 2 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? up : -(q % 2);
    put(ball(layer(), -11.4, -11, 2.6, 2.6, "P"), 0, up);
    feet(pen, v, [[4, 0, 6, true], [-6, -1, 0, true]], 4, 6, "P", "p", "o");
    feet(pen, v, [[0, 2, 0, false], [-10, 0, 6, false]], 4, 7, "q", "p", "o");
    longNeck(pen, nod);
    const b = layer();
    for (const [x, y, r] of [[-8, -8, 4.2], [-3, -7.6, 4.2], [3, -7.4, 4.6]]) ball(b, x, y, r, r, "q");
    put(b.rect(-11, -7, 3, 2, "P").rect(-7, -5, 9, 1, "P").rect(-6, -9, 3, 1, "P").rect(-2, -8, 1, 1, "P").rect(3, -7, 3, 1, "P"), 0, up);
    neck(scarf(layer, -1, 8, -13, { sag: 5 }), 0, up);
    const d = layer().blob([[-1.4, -24], [0, -28.6], [4, -29], [8, -28.6], [9.4, -24], [7.6, -20.6], [4, -19.6], [0.4, -20.6]], tones("P", "q", "q"));
    ball(d, 4, -21.6, 2.6, 2, "F", true);
    eyes(d, 0, 6, -25);
    d.rect(3, -23, 2, 1, "K").rect(3, -21, 2, 1, "k");
    head(d, 0, nod);
    fringe(pen, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? up : -(q % 2);
    feet(pen, v, pawsBack(v), 4, 7, "q", "p", "o");
    longNeck(pen, nod);
    head(layer().blob([[8, -25], [12.6, -24], [12, -21], [7, -20.6]], "F").rect(12, -24, 1, 1, "K"), 0, nod);
    head(layer().blob([[-1.4, -24], [0, -28.6], [4, -29], [8, -28.6], [9.4, -24], [7.6, -20.6], [4, -19.6], [0.4, -20.6]], tones("P", "q", "q")), 0, nod);
    fringe(pen, nod);
    neck(scarf(layer, -1, 9, -14, { sag: 4 }), 0, up);
    const b = layer();
    for (const [x, y, r] of [[-4.6, -7.4, 4.4], [0, -7.6, 4.6], [4.6, -7.4, 4.4]]) ball(b, x, y, r, r, "q");
    put(b.rect(-8, -6, 3, 2, "P").rect(-4, -4, 8, 1, "P").rect(-1, -9, 3, 1, "P").rect(3, -8, 3, 1, "P"), 0, up);
    put(ball(layer(), -6, -9.4, 2.8, 2.8, (_, v) => (v > 0.6 ? "P" : "q")), 0, up);
  },
});

/** 햄스터: 목이 없는 공. 볼주머니가 터질 듯하고 두 손에 씨앗을 쥔다. 잔발로 쪼르르 간다. */
const hamster = stout({
  name: "햄스터",
  stride: 8,
  tall: 21,
  spots: (v) => ({ mouth: v.back ? [4, -3] : [2, -1] }),
  front(pen, v) {
    const { layer, head, neck } = pen;
    const up = bob(v);
    const nod = nodOf(v, up);
    feet(pen, v, [[3, 1, 4, true], [-5, 2, 0, false]], 4, 3, "z", "z");
    const d = layer();
    ball(d, -6, -17, 2.8, 2.8, "9");
    ball(d, 7.6, -17, 2.8, 2.8, "0");
    d.rect(-7, -17, 2, 2, "z").rect(7, -17, 2, 2, "z");
    // 머리와 몸이 한 덩어리, 가장 넓은 곳은 볼
    d.blob([[-6, -16], [1, -19], [8, -16], [11.6, -10], [11, -4], [6, -0.4], [-4, -0.4], [-9, -4], [-9.6, -10]], tones("9", "0", "0"));
    d.blob([[-11, -9], [-6, -12.4], [-1, -11], [1, -15], [3, -11], [8, -12.4], [13, -9], [12, -3], [6, 0], [-4, 0], [-10, -3]], "q", true);
    eyes(d, -4, 5, -14);
    d.rect(1, -11, 2, 1, "z").rect(-7, -10, 3, 2, "z").rect(7, -10, 3, 2, "z").rect(0, -9, 1, 1, "o").rect(3, -9, 1, 1, "o").rect(1, -10, 2, 1, "o");
    head(d, 0, nod);
    neck(layer().blob([[-9, -7], [1, -5.6], [11, -7], [11, -4.4], [1, -2.6], [-9, -4.4]], SCARF), 0, nod);
    head(layer().poly([[1, -8], [3, -8], [4, -3], [0, -3]], "l").rect(2, -7, 1, 4, "P").rect(-1, -5, 2, 2, "S").rect(4, -5, 2, 2, "S"), 0, nod);
  },
  back(pen, v) {
    const { layer, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, solesBack(v), 4, 3, "z", "z");
    const d = layer();
    ball(d, -6, -17, 2.8, 2.8, "9");
    ball(d, 7.6, -17, 2.8, 2.8, "0");
    // 뒤에서도 불룩한 볼
    d.blob([[8, -14.6], [12, -13.6], [13.4, -10], [11, -7], [7, -8]], "q").blob([[-7, -13.6], [-10, -12], [-10.6, -9], [-8, -7], [-6, -8]], "P");
    d.blob([[-6, -16], [1, -19], [8, -16], [10.6, -10], [10.6, -4], [6, 0], [-4, 0.4], [-9, -4], [-8.6, -10]], tones("9", "0", "0"));
    head(d.rect(0, -20, 3, 12, "8"), 0, nod);
    neck(scarf(layer, -7, 9, -10, { sag: 5 }), 0, nod);
    // 목도리 아래로 부푼 엉덩이
    head(layer().blob([[-9, -4], [-6, -7], [1, -7.6], [8, -7], [11, -4], [7, 0], [-5, 0.4]], (u, v) => (v > 0.72 ? "q" : u < 0.24 ? "9" : "0")).rect(0, -7, 3, 3, "8").rect(0, -3, 2, 2, "S"), 0, nod);
  },
});

/** 생쥐: 얼굴만 한 둥근 귀 둘, 뾰족한 코, 길게 휘는 맨꼬리. 작고 낮게 달린다. */
const mouse = four({
  name: "생쥐",
  stride: 8,
  tall: 23,
  sniff: { nod: 4, ahead: 4 },
  spots: { top: [3, -21], mouth: [6, -2] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const w = walking ? (q % 8 < 4 ? 0 : 1) : q % 2;
    put(layer().line(-6, -2, -11, -2, "z").line(-11, -3, -14, -6, "z").line(-14, -7, -13, -11 + w, "z").line(-12, -12 + w, -10, -13 + w, "z"), 0, up);
    feet(pen, v, [[4, 0, 4, true], [-4, 0, 0, true], [1, 2, 0, false], [-6, 1, 4, false]], 3, 2, "z", "z");
    put(layer().blob([[-8, -4], [-5, -9], [1, -10], [6, -7], [6, -2], [0, 0], [-6, 0]], (u, v) => (u < 0.24 ? "m" : v > 0.75 ? "U" : "M")), 0, up);
    neck(layer().blob([[-2, -7], [8, -7], [8, -4], [3, -2], [-2, -4]], SCARF), 0, up);
    for (const [x, c] of [[-4, "m"], [9, "M"]] as const) { const d = ball(layer(), x, -17, 5.2, 5.2, c); ball(d, x + (x < 0 ? 0.4 : -0.4), -16.6, 3.2, 3.2, "z"); head(d, 0, nod); }
    const d = layer().blob([[-3, -11], [-1, -15.6], [4, -16.6], [8, -14.4], [12.6, -9], [12, -7], [7, -5.6], [1, -5.8], [-2, -7.6]], (u) => (u < 0.24 ? "m" : "M"));
    eyes(d, 1, 7, -13);
    d.rect(12, -10, 2, 2, "R").rect(1, -9, 2, 1, "z").rect(8, -8, 3, 1, "U");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), w = walking ? (q % 8 < 4 ? 0 : 1) : q % 2;
    feet(pen, v, [[3, -3, 4, true], [-6, -1, 0, true], [6, -1, 0, false], [-3, 1, 4, false]], 3, 3, "z", "z");
    const d = layer().blob([[-2, -11], [0, -15.6], [5, -16.6], [9, -14.4], [13.6, -10.4], [13, -8], [8, -6], [1, -6]], tones("m", "M", "M"));
    head(d.rect(13, -11, 2, 2, "R"), 0, nod);
    // 뒤에서 본 두 귀는 머리보다 앞에 있다
    for (const [x, c] of [[-3, "m"], [9, "M"]] as const) head(ball(layer(), x, -17, 5.2, 5.2, c), 0, nod);
    neck(scarf(layer, -2, 10, -10), 0, up);
    put(layer().blob([[-7, -4], [-4, -8], [1, -9.4], [6, -8], [8, -4], [4, -0.6], [-4, -0.4]], (u, v) => (u < 0.24 ? "m" : v > 0.75 ? "U" : "M")), 0, up);
    put(layer().line(-3, -2, -9, -1, "z").line(-9, -2, -13, -5, "z").line(-13, -6, -12, -10 + w, "z").line(-11, -11 + w, -9, -12 + w, "z"), 0, up);
  },
});

export const FARM = { cat, dog, rabbit, shiba, poodle, piglet, sheep, goat, cow, pony, donkey, alpaca, hamster, mouse };
