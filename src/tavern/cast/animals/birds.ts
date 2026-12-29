// 날거나 뛰는 새. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Point } from "../dots";
import { afloat, bird } from "../forms";
import { beatOf, bob, eyes, hop, nodOf, perch, riseOf, SCARF, scarf, shanks, sided, solesBack, tones } from "../limbs";

/** 부엉이: 알 모양, 둥근 얼굴판. 날아서 간다. */
const owl = bird({
  name: "부엉이",
  stride: 16,
  tall: 26,
  leap: 6,
  spots: { mouth: [1, -6], top: [1, -21] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const flap = walking ? beatOf(q) : -1;
    const up = walking ? -6 - riseOf(q) : 0;
    const breath = nodOf(v, up);
    put(layer().rect(-5, -1, 4, 2, "G").rect(2, -1, 4, 2, "G"), 0, up);
    if (walking) for (const s of [1, -1]) {
      const tip = [-19, -13, -6][flap];
      put(layer().poly([[s * 5 + 0.5, -13], [s * 13 + 0.5, tip], [s * 14 + 0.5, tip + 4], [s * 11 + 0.5, tip + 7], [s * 6 + 0.5, -6]], s < 0 ? "l" : "L"), 0, up);
    }
    put(layer().blob([[-7, -12], [0, -14], [8, -12], [9, -6], [5, -1.6], [-4, -1.6], [-8, -6]], (u) => (u < 0.3 ? "L" : "k")).blob([[-3, -10], [5, -10], [5, -4], [1, -2], [-3, -4]], "P").rect(-1, -7, 2, 1, "k").rect(3, -7, 2, 1, "k").rect(1, -5, 2, 1, "k"), 0, up);
    if (!walking) for (const s of [1, -1]) put(layer().blob([[s * 7 + 0.5, -12], [s * 11 + 0.5, -9], [s * 10.6 + 0.5, -4], [s * 7 + 0.5, -4]], s < 0 ? "l" : "L"));
    neck(layer().blob([[-6, -12], [7, -12], [7, -9], [0.5, -7.6], [-6, -9]], SCARF), 0, breath);
    const d = layer();
    // 뿔깃은 옆으로 눕혀서 여우의 선 귀와 다르게 한다
    d.poly([[-9, -17], [-12.4, -24.4], [-2, -22]], "L").poly([[3, -22], [13.4, -24.4], [10, -17]], "k");
    d.blob([[-9, -18], [-6, -21.4], [0.5, -21.4], [7, -21.4], [10, -18], [9, -13], [4, -10.6], [-3, -10.6], [-8, -13]], (u) => (u < 0.2 ? "L" : "k"));
    d.blob([[-8, -17], [-4, -20.6], [0, -17], [-4, -12.6]], "q").blob([[1, -17], [5, -20.6], [9, -17], [5, -12.6]], "q");
    for (const x of [-5, 3]) d.rect(x, -18, 3, 4, "K").rect(x + 1, -18, 1, 1, "e").rect(x + 2, -17, 1, 1, "e");
    d.poly([[-1, -15.6], [2, -15.6], [0.5, -11.4]], "G");
    head(d, 0, breath);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const flap = walking ? beatOf(q) : -1;
    const up = walking ? -6 - riseOf(q) : 0, breath = nodOf(v, up);
    put(layer().rect(-4, 0, 4, 2, "G").rect(3, -2, 4, 2, "G"), 0, up);
    const d = layer().poly([[-9, -17], [-12.4, -24.4], [-2, -22]], "L").poly([[3, -22], [13.4, -24.4], [10, -17]], "k");
    d.blob([[-9, -18], [-6, -21.4], [0.5, -21.4], [7, -21.4], [10, -18], [9, -13], [4, -10.6], [-3, -10.6], [-8, -13]], (u) => (u < 0.2 ? "l" : u < 0.7 ? "L" : "k"));
    for (const [x, y] of [[-5, -18], [0, -19], [5, -18], [-2, -15], [3, -15]]) d.rect(x, y, 2, 1, "r");
    head(d, 0, breath);
    put(layer().blob([[-7, -11], [0.5, -13], [8, -11], [8, -5], [4, -1.4], [-3, -1.4], [-7, -5]], (u) => (u < 0.3 ? "l" : "L")), 0, up);
    // 두 날개가 등을 덮고, 날 때는 옆으로 편다
    for (const s of [1, -1]) {
      const tip = [-19, -13, -6][flap];
      const wing = walking
        ? layer().poly(sided(s, [[2, -12], [13, tip], [14, tip + 4], [11, tip + 7], [3, -5]]), s < 0 ? "L" : "k")
        : layer().blob(sided(s, [[1, -11], [8, -12], [11, -8], [9, -3], [3, -1]]), s < 0 ? "L" : "k").rect(s < 0 ? -7 : 5, -8, 3, 1, "r").rect(s < 0 ? -5 : 4, -5, 3, 1, "r");
      put(wing, 0, up);
    }
    put(layer().poly([[-3, -4], [3, -4], [1, 1.4], [-4, 1.4]], "l"), 0, up);
    neck(scarf(layer, -6, 7, -13), 0, breath);
  },
});

/** 참새: 작고 통통한 갈색 몸, 흰 볼의 검은 점, 짧고 굵은 부리. 두 발을 모아 콩콩 뛴다. */
const sparrow = bird({
  name: "참새",
  stride: 16,
  tall: 21,
  leap: 5,
  spots: (v) => ({ mouth: v.back ? [6, -6] : [8, -5] }),
  sniff: { nod: 4, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const { up, squat, x, y } = hop(v, 5);
    const at = up + squat;
    const nod = nodOf(v, at);
    put(layer().poly([[-5, -7], [-15, -11], [-16, -7.6], [-5, -3]], (_, v) => (v < 0.6 ? "k" : "l")), 0, at);
    perch(pen, x, y, 3, "s", [-3, 2]);
    put(layer().blob([[-9, -6], [-5, -11], [3, -12], [8, -8], [6, -2.6], [0, -1], [-6, -2]], (_, v) => (v > 0.6 ? "P" : "k")), 0, at);
    put(layer().blob([[-9, -8], [-4, -10], [0, -7], [-3, -4], [-9, -5]], (u, v) => (v > 0.4 && v < 0.62 ? "q" : u < 0.4 ? "L" : "r")), 0, at);
    neck(scarf(layer, -5, 8, -9.4), 0, nod);
    const d = layer().blob([[-6, -14], [-3, -19.4], [2, -20.4], [7, -19.4], [10, -14], [7, -9.4], [2, -8], [-3, -9.4]], (u, v) => (v > 0.42 ? "q" : u < 0.24 ? "L" : "k"));
    d.rect(-5, -14, 2, 3, "l").rect(8, -13, 1, 2, "l").blob([[1, -11], [6, -11], [5.6, -7.6], [1, -7.6]], "l", true);
    eyes(d, -1, 6, -16);
    head(d, 0, nod);
    head(layer().poly([[3, -13], [5.6, -13], [8, -11.4], [5, -10.4], [3, -11]], "m"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const { up, squat, x, y } = hop(v, 5);
    const at = up + squat, nod = nodOf(v, at);
    perch(pen, x, y, 3, "s", [-3, 2]);
    head(layer().poly([[9, -14.4], [14, -12], [9, -10]], "m"), 0, nod);
    // 갈색 모자가 뒷덜미까지 내려오고, 흰 볼과 검은 점은 오른쪽 끝에만 보인다
    head(layer().blob([[-5, -14], [-2, -19.4], [3, -20.4], [8, -19.4], [11, -14], [8, -9.4], [3, -8], [-2, -9.4]], (u, v) => (v > 0.4 && (u > 0.78 || u < 0.1) ? "q" : u < 0.26 ? "L" : "k")).rect(8, -13, 2, 2, "l"), 0, nod);
    put(layer().blob([[-8, -5], [-5, -8.6], [2, -9.4], [8, -7], [7, -2.6], [1, -1], [-6, -1.6]], (_, v) => (v > 0.76 ? "P" : "k")).rect(0, -8, 1, 3, "l").rect(2, -8, 1, 3, "l"), 0, at);
    for (const s of [1, -1]) put(layer().blob(sided(s, [[2, -7], [6, -8.4], [9, -6], [6, -2.4], [2, -3]]), (_, v) => (v > 0.36 && v < 0.56 ? "q" : s < 0 ? "L" : "r")), 0, at);
    put(layer().poly([[-2, -5], [-11, -9], [-13, -6], [-3, -1.6]], (_, v) => (v < 0.6 ? "k" : "l")), 0, at);
    neck(scarf(layer, -5, 9, -10.4, { sag: 3.8, edge: 2 }), 0, nod);
  },
});

/** 까마귀: 온통 검은 몸을 앞으로 기울이고, 머리만큼 긴 두꺼운 부리. 성큼성큼 걷는다. */
const crow = bird({
  name: "까마귀",
  stride: 12,
  tall: 29,
  spots: (v) => ({ top: [2, -25], mouth: v.back ? [8, -10] : [10, -10] }),
  sniff: { nod: 5, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const reach = walking && q % 6 < 3 ? 0 : -1;
    put(layer().poly([[-6, -9], [-13, -4], [-14.4, -1], [-10, -0.6], [-4, -5]], "i"), 0, up);
    shanks(pen, v, [[3, 1, 6, true], [-3, 2, 0, false]], 6, "I", "i", { toe: 4 });
    put(layer().blob([[-10, -8], [-5, -14], [2, -16], [8, -13], [8, -7], [3, -3.4], [-4, -4]], (u) => (u < 0.3 ? "i" : "I")), 0, up);
    put(layer().blob([[-12, -5], [-7, -12.6], [0, -13], [1, -8], [-5, -5]], (u, v) => (v < 0.3 ? "m" : u < 0.4 ? "i" : "I")), 0, up);
    neck(scarf(layer, -4, 8, -14.6), 0, nod);
    const d = layer().poly([[-4, -22], [-7, -25.6], [-1, -25]], "i").poly([[-2, -23], [-3, -28.4], [3, -25]], "I");
    d.blob([[-6, -19], [-3, -25], [2, -26.4], [7, -25], [10, -19], [7, -14.4], [2, -13], [-3, -14.4]], (u, v) => (u < 0.26 ? "i" : u > 0.45 && u < 0.85 && v < 0.3 ? "m" : "I"));
    for (const x of [-3, 5]) d.rect(x, -21, 3, 3, "q").rect(x + 1, -21, 2, 3, "K").rect(x + 2, -21, 1, 1, "e");
    head(d, reach, nod);
    head(layer().poly([[1, -18.4], [5, -20], [10, -19], [14, -14.4], [9, -13.4], [1, -14]], (_, v) => (v < 0.5 ? "M" : "m")), reach, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const reach = walking && q % 6 < 3 ? 1 : 0;
    shanks(pen, v, solesBack(v), 6, "I", "i", { toe: 4 });
    head(layer().poly([[7, -20], [11, -20], [16, -15.4], [11, -14.6], [7, -15]], (_, v) => (v < 0.5 ? "M" : "m")), reach, nod);
    const d = layer().poly([[-3, -22], [-6, -25.6], [0, -25]], "i").poly([[-1, -23], [-2, -28.4], [4, -25]], "I");
    head(d.blob([[-5, -19], [-2, -25], [3, -26.4], [8, -25], [11, -19], [8, -14.4], [3, -13], [-2, -14.4]], (u, v) => (u < 0.26 ? "i" : u > 0.45 && u < 0.85 && v < 0.3 ? "m" : "I")), reach, nod);
    put(layer().blob([[-8, -7], [-5, -12], [2, -13.4], [8, -11], [8, -6], [3, -3], [-4, -3]], (u) => (u < 0.3 ? "i" : "I")), 0, up);
    // 접은 두 날개의 끝이 꽁지 위에서 만난다
    for (const s of [1, -1]) put(layer().blob(sided(s, [[1, -10], [5, -12.6], [9, -9], [7, -4], [1, -2]]), (_, v) => (v < 0.28 ? "m" : s < 0 ? "i" : "I")), 0, up);
    put(layer().poly([[-4, -5], [2, -5], [-2, 1], [-7, 3], [-9, 0]], (u) => (u > 0.4 && u < 0.6 ? "I" : "i")), 0, up);
    neck(scarf(layer, -5, 9, -15.4, { sag: 3.8, edge: 2 }), 0, nod);
  },
});

/** 앵무새: 붉은 몸, 흰 얼굴, 아래로 굽은 검은 부리, 노랑·파랑 날개와 긴 꽁지. 날아서 간다. */
const parrot = bird({
  name: "앵무새",
  stride: 16,
  tall: 30,
  leap: 8,
  spots: (v) => ({ top: [1, -26], mouth: v.back ? [5, -9] : [6, -7] }),
  sniff: { nod: 5, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = beatOf(q);
    const up = walking ? -6 - beat : 0;
    const nod = nodOf(v, up);
    put(layer().poly([[-4, -6], [-12, -1.6], [-14, 1.6], [-8, 1], [-1, -2]], (u, v) => (v < 0.4 ? "R" : u < 0.5 ? "O" : "b")), 0, up);
    if (walking) for (const s of [-1, 1]) {
      const tip = [-22, -15, -7][beat];
      put(layer().poly(sided(s, [[5, -13], [10, tip - 1], [14, tip], [14, tip + 5], [11, tip + 9], [6, -5]]), (u) => { const out = s < 0 ? 1 - u : u; return out < 0.34 ? "z" : out < 0.62 ? "y" : "O"; }), 0, up);
    }
    put(layer().rect(-3, -1, 3, 2, "T").rect(3, -1, 3, 2, "T"), 0, up);
    put(layer().blob([[-6, -12], [0.5, -14], [7, -12], [7, -6], [4, -1.6], [-3, -1.6], [-6, -6]], tones("R", "z", "z")).blob([[-2, -11], [5, -11], [5, -6], [1.6, -4], [-2, -6]], "y", true), 0, up);
    if (!walking) for (const s of [-1, 1]) put(layer().blob(sided(s, [[5, -13], [9.6, -9], [9, -3], [6, -1], [5, -6]]), (_, v) => (v < 0.3 ? (s < 0 ? "R" : "z") : v < 0.55 ? "y" : s < 0 ? "b" : "O")));
    neck(scarf(layer, -6, 7, -13), 0, nod);
    const d = layer().poly([[-6, -21], [-11, -25], [-4, -25]], "R").poly([[-4, -23], [-7, -29], [1, -26]], "z");
    d.blob([[-8, -19], [-5, -25], [1, -27], [7, -25], [10, -19], [7, -13.4], [1, -12], [-5, -13.4]], tones("R", "z", "z"));
    d.blob([[-6, -18], [-3, -22], [1.6, -20], [6, -22], [9, -18], [6, -13.6], [-3, -13.6]], "q", true);
    eyes(d, -3, 6, -20);
    head(d, 0, nod);
    head(layer().blob([[0, -18], [3, -20.4], [7, -18.4], [7, -13], [4.6, -9.4], [4, -13], [0.6, -14]], (u) => (u > 0.55 ? "m" : "i")), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = beatOf(q), up = walking ? -6 - beat : 0, nod = nodOf(v, up);
    put(layer().rect(-4, 0, 3, 2, "T").rect(3, -1, 3, 2, "T"), 0, up);
    // 날 때는 날개를 머리 너머로 펴서 목도리와 부리를 가리지 않는다
    const wings = () => {
      for (const s of [-1, 1]) {
        const tip = [-22, -15, -7][beat];
        put(walking
          ? layer().poly(sided(s, [[2, -12], [10, tip - 1], [14, tip], [14, tip + 5], [11, tip + 9], [3, -5]]), (u) => { const out = s < 0 ? 1 - u : u; return out < 0.34 ? "z" : out < 0.62 ? "y" : "O"; })
          : layer().blob(sided(s, [[2, -10], [6, -12], [9.6, -9], [8, -3], [4, -1], [2, -5]]), (_, v) => (v < 0.3 ? (s < 0 ? "R" : "z") : v < 0.55 ? "y" : s < 0 ? "b" : "O")), 0, up);
      }
    };
    if (walking) wings();
    head(layer().blob([[8, -20], [12, -19], [13, -14], [11, -10.6], [10, -14], [7, -15]], (u) => (u > 0.55 ? "m" : "i")), 0, nod);
    const d = layer().poly([[-5, -21], [-10, -25], [-3, -25]], "R").poly([[-3, -23], [-6, -29], [2, -26]], "z");
    d.blob([[-7, -19], [-4, -25], [2, -27], [8, -25], [11, -19], [8, -13.4], [2, -12], [-4, -13.4]], tones("R", "z", "z")).blob([[9, -21], [12, -21], [12, -14], [8, -14]], "q", true);
    head(d, 0, nod);
    put(layer().blob([[-6, -9], [0.5, -12], [7, -9], [6, -4], [0.5, -2], [-5, -4]], tones("R", "z", "z")), 0, up);
    if (!walking) wings();
    // 길게 늘어진 꽁지
    put(layer().poly([[-3, -7], [3, -7], [0, 2], [-5, 6.6], [-7, 4]], (u, v) => (v < 0.4 ? "R" : u < 0.5 ? "b" : "O")), 0, up);
    neck(scarf(layer, -7, 9, -14, { sag: 3.8, edge: 2 }), 0, nod);
  },
});

/** 독수리: 흰 머리, 갈고리 같은 노란 부리, 떡 벌어진 어깨와 찌푸린 눈. 깃이 갈라진 넓은 날개로 난다. */
const eagle = bird({
  name: "독수리",
  stride: 16,
  tall: 28,
  leap: 8,
  spots: (v) => ({ top: [1, -26], mouth: v.back ? [6, -9] : [8, -7] }),
  sniff: { nod: 4, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = beatOf(q);
    const up = walking ? -6 - beat : 0;
    const nod = nodOf(v, up);
    put(layer().poly([[-4, -5], [-9, 0], [-3, 1], [0, -2]], "q"), 0, up);
    if (walking) for (const s of [-1, 1]) {
      const t = [-24, -17, -9][beat];
      put(layer().poly(sided(s, [[4, -14], [9, t], [12, t - 2], [15.4, t - 1], [14, t + 2], [15.8, t + 3], [14, t + 5], [15.4, t + 7], [12.6, t + 8], [13, t + 11], [8, t + 12], [5, -5]]), (_, v) => (v > 0.62 ? "l" : s < 0 ? "L" : "k")), 0, up);
    }
    for (const x of [-5, 2]) put(layer().rect(x + 1, -4, 3, 3, "k").rect(x, -1, 5, 2, "y").rect(x + 1, 0, 1, 1, "G").rect(x + 3, 0, 1, 1, "G"), 0, up);
    put(layer().blob([[-8, -12], [0.5, -15], [9, -12], [8, -6], [4, -2.6], [-3, -2.6], [-7, -6]], tones("l", "L", "k")).rect(-2, -7, 2, 1, "r").rect(2, -7, 2, 1, "r").rect(0, -5, 2, 1, "r").rect(4, -5, 1, 1, "r"), 0, up);
    if (!walking) for (const s of [-1, 1]) put(layer().poly(sided(s, [[5, -15], [11, -14.4], [13, -10], [11.4, -1], [9.4, -3], [8, -1.4], [6, -6]]), (_, v) => (v > 0.68 ? "l" : s < 0 ? "L" : "k")));
    neck(scarf(layer, -7, 8, -14), 0, nod);
    const d = layer().poly([[-7, -21], [-11, -19.4], [-7.4, -17.6], [-10, -14.6], [-4, -14]], "P");
    d.blob([[-8, -19], [-5, -25], [1, -26.6], [7, -25], [10, -19], [7, -14], [1, -12.6], [-5, -14]], (u) => (u < 0.24 ? "P" : "q"));
    eyes(d, -3, 6, -20);
    d.line(-5, -22, -1, -20, "L", 1).line(9, -22, 5, -20, "L", 1).line(-5, -23, -2, -21, "L", 1).line(9, -23, 6, -21, "L", 1);
    head(d, 0, nod);
    head(layer().blob([[0, -18], [4, -20], [9, -18], [9.6, -13], [7.6, -10], [6.4, -13.6], [0.6, -14.4]], (_, v) => (v < 0.5 ? "y" : "G")), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = beatOf(q), up = walking ? -6 - beat : 0, nod = nodOf(v, up);
    for (const x of [-6, 3]) put(layer().rect(x, x < 0 ? 0 : -1, 5, 2, "y"), 0, up);
    // 날 때는 날개를 머리 너머로 펴서 목도리와 부리를 가리지 않는다
    const wings = () => {
      for (const s of [-1, 1]) {
        const t = [-24, -17, -9][beat];
        const wing = walking
          ? layer().poly(sided(s, [[1, -12], [9, t], [12, t - 2], [15.4, t - 1], [14, t + 2], [15.8, t + 3], [14, t + 5], [15.4, t + 7], [12.6, t + 8], [13, t + 11], [8, t + 12], [2, -4]]), (_, v) => (v > 0.62 ? "l" : s < 0 ? "L" : "k"))
          : layer().poly(sided(s, [[1, -10], [6, -13], [11, -13], [13, -9], [11.4, -1], [9.4, -3], [7, -1.4], [5, -3], [1, -4]]), (_, v) => (v > 0.68 ? "l" : s < 0 ? "L" : "k")).rect(s < 0 ? -8 : 5, -10, 3, 1, "r").rect(s < 0 ? -6 : 7, -7, 3, 1, "r");
        put(wing, 0, up);
      }
    };
    if (walking) wings();
    head(layer().blob([[7, -20], [11, -20], [13.6, -17], [13, -11.6], [11, -14.6], [7, -15]], (_, v) => (v < 0.5 ? "y" : "G")), 0, nod);
    // 뒷덜미의 깃이 삐죽삐죽하다
    const d = layer().poly([[-6, -21], [-10, -19.4], [-6.4, -17.6], [-9, -14.6], [-3, -13], [0, -11], [3, -13], [6, -11.4], [9, -15]], "P");
    head(d.blob([[-7, -19], [-4, -25], [2, -26.6], [8, -25], [11, -19], [8, -14], [2, -12.6], [-4, -14]], (u) => (u < 0.24 ? "P" : "q")), 0, nod);
    put(layer().blob([[-8, -8], [0.5, -12], [9, -8], [7, -4], [0.5, -2], [-6, -4]], tones("l", "L", "k")), 0, up);
    if (!walking) wings();
    // 부채꼴의 흰 꽁지
    put(layer().poly([[-2, -5], [2, -5], [4, 1], [1, 3], [-1, 2], [-4, 3.6], [-6, 1.4]], (u) => (u < 0.3 ? "P" : "q")), 0, up);
    neck(scarf(layer, -8, 10, -14.4, { sag: 3.8, edge: 2 }), 0, nod);
  },
});

/** 큰부리새: 몸통만큼 큰 주황 부리와 검은 끝, 파란 눈테, 노란 가슴. 두 발로 통통 뛴다. */
const toucan = bird({
  name: "큰부리새",
  stride: 16,
  tall: 29,
  leap: 5,
  spots: (v) => ({ top: [-2, -27], mouth: v.back ? [9, -9] : [10, -8] }),
  sniff: { nod: 5, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const { up, squat, x, y } = hop(v, 5);
    const at = up + squat;
    const nod = nodOf(v, at);
    put(layer().poly([[-7, -8], [-13, -2], [-12, 1], [-8, 1], [-3, -4]], "i"), 0, at);
    perch(pen, x, y, 3, "O", [-6, -1], 4);
    put(layer().blob([[-11, -10], [-7, -15], [0, -15], [4, -11], [4, -5], [0, -1.6], [-7, -2], [-11, -5]], tones("i", "I", "I")).blob([[-6, -13], [3, -13], [3, -7], [-1, -4.4], [-5, -7]], "y", true).rect(-5, -3, 6, 2, "R"), 0, at);
    put(layer().blob([[-12, -11], [-8, -13], [-6, -8], [-8, -3], [-12, -5]], "i"), 0, at);
    neck(scarf(layer, -9, 4, -14), 0, nod);
    const d = layer().blob([[-12, -20], [-9, -26], [-3, -27.6], [2, -26], [5, -20], [2, -14.4], [-3, -13], [-9, -14.4]], tones("i", "I", "I"));
    d.blob([[-8, -19], [-4, -23], [3, -23], [6, -19], [3, -13], [-5, -13]], "q", true);
    for (const e of [-7, 1]) d.rect(e - 1, -21, 4, 5, "c").rect(e, -20, 2, 3, "K").rect(e + 1, -20, 1, 1, "e");
    head(d, 0, nod);
    head(layer().blob([[-2, -19], [3, -23], [9, -23.4], [14, -20], [15.4, -14], [13.6, -10.6], [11, -13], [5, -14.4], [-1, -14.4]], (u, v) => (u > 0.8 || v > 0.78 ? "K" : v < 0.3 ? "y" : v < 0.6 ? "D" : "C")), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const { up, squat, x, y } = hop(v, 5);
    const at = up + squat, nod = nodOf(v, at);
    perch(pen, x, y, 3, "O", [-6, -1], 4);
    // 머리 너머로도 다 가려지지 않는 큰 부리
    head(layer().blob([[1, -20], [5, -24], [11, -24.4], [15, -21], [16.4, -15], [14.6, -12], [12, -14.4], [6, -15.4], [1, -15.4]], (u, v) => (u > 0.8 || v > 0.78 ? "K" : v < 0.3 ? "y" : v < 0.6 ? "D" : "C")), 0, nod);
    head(layer().blob([[-11, -20], [-8, -26], [-2, -27.6], [3, -26], [6, -20], [3, -14.4], [-2, -13], [-8, -14.4]], tones("i", "I", "I")).blob([[5, -22], [8, -22], [7, -15], [3, -14]], "q", true), 0, nod);
    put(layer().blob([[-10, -8], [-7, -12], [-1, -13], [5, -10], [4, -5], [0, -2], [-7, -2]], tones("i", "I", "I")), 0, at);
    for (const s of [1, -1]) put(layer().blob(sided(s, [[1, -10], [5, -12], [8, -9], [6, -3], [2, -3]]), s < 0 ? "i" : "I"), -3, at);
    // 붉은 꽁무니와 긴 검은 꽁지
    put(layer().rect(-6, -5, 5, 2, "R").poly([[-6, -3], [-1, -3], [-4, 3], [-10, 4], [-10, 1]], (u) => (u > 0.4 && u < 0.7 ? "I" : "i")), 0, at);
    neck(scarf(layer, -10, 5, -15, { sag: 3.8, edge: 2 }), 0, nod);
  },
});

/** 벌새: 바늘처럼 긴 부리, 손톱만 한 초록 몸. 서 있을 때도 떠서 날개를 떤다. */
const hummingbird = afloat({
  name: "벌새",
  stride: 16,
  tall: 29,
  spots: (v) => ({ top: [2, -20], mouth: v.back ? [9, -11] : [14, -9] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const high = walking ? q % 4 < 2 : q % 2 === 0;
    const up = walking ? -5 - riseOf(q) : -5 - (q % 2);
    const wing = (dx: number, near: boolean): Point[] => high ? [[dx, -11], [dx - 4, -19], [dx - 9, -23], [dx - 11, -20], [dx - 8, -13], [dx - 2, -8]] : [[dx, -11], [dx - 7, -11], [dx - 11, -7], [dx - 10, near ? -4 : -5], [dx - 5, -5], [dx, -7]];
    put(layer().blob(wing(2, false), "O"), 0, up);
    put(layer().poly([[-4, -5], [-9, 0], [-8, 2], [-5, 1], [-4, 3], [-1, 1], [0, -3]], (u) => (u < 0.5 ? "n" : "5")), 0, up);
    put(layer().blob([[-5, -5], [-3, -10], [2, -12], [6, -10], [5, -5], [1, -1.6], [-3, -1.4]], (u) => (u < 0.34 ? "5" : u < 0.55 ? "6" : "q")), 0, up);
    put(layer().blob(wing(-1, true), (_, v) => (v < 0.5 ? "c" : "O")), 0, up);
    put(layer().line(7, -14, 15, -16, "I", 1), 0, up);
    const d = layer().blob([[-5, -15], [-3, -19.6], [2, -21], [7, -19.6], [9, -15], [7, -11], [2, -9.8], [-3, -11]], (u, v) => (v > 0.64 ? "q" : u < 0.24 ? "5" : u > 0.5 && v < 0.4 ? "7" : "6"));
    eyes(d, -1, 6, -17);
    head(d, 0, up);
    neck(scarf(layer, -4, 7, -11), 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const high = walking ? q % 4 < 2 : q % 2 === 0;
    const up = walking ? -5 - riseOf(q) : -5 - (q % 2);
    // 양옆으로 떠는 두 날개는 머리 너머에 있다
    for (const s of [1, -1]) put(layer().blob(sided(s, high ? [[2, -7], [6, -14], [11, -18], [13, -15], [10, -9], [4, -5]] : [[2, -8], [8, -8.6], [13, -5], [11, -2], [6, -3], [2, -5]]), (_, v) => (s > 0 || v > 0.5 ? "O" : "c")), 0, up);
    head(layer().line(8, -15, 16, -18, "I", 1), 0, up);
    head(layer().blob([[-4, -15], [-2, -19.6], [3, -21], [8, -19.6], [10, -15], [8, -11], [3, -9.8], [-2, -11]], (u, v) => (u < 0.24 ? "5" : u > 0.5 && u < 0.86 && v < 0.4 ? "7" : "6")), 0, up);
    put(layer().blob([[-5, -5], [-3, -8.4], [2, -9.4], [6, -8], [5, -4], [1, -1.4], [-3, -1.4]], (u) => (u < 0.34 ? "5" : "6")), 0, up);
    put(layer().poly([[-3, -4], [-9, 0], [-8, 2], [-5, 1], [-4, 3.6], [-1, 1], [1, -3]], (u) => (u < 0.5 ? "n" : "5")), 0, up);
    neck(scarf(layer, -4, 9, -11.4, { sag: 3.8, edge: 2 }), 0, up);
  },
});

/** 퍼핀: 검은 등과 흰 얼굴, 줄무늬가 있는 세모난 큰 부리, 처진 눈. 짧은 날개를 바삐 쳐서 낮게 난다. */
const puffin = bird({
  name: "퍼핀",
  stride: 16,
  tall: 28,
  leap: 6,
  spots: (v) => ({ top: [0, -26], mouth: v.back ? [7, -9] : [9, -8] }),
  sniff: { nod: 4, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = beatOf(q, 2);
    const up = walking ? -5 - riseOf(q) : 0;
    const nod = nodOf(v, up);
    const kick = walking ? -2 : 0;
    for (const x of [-6, 0]) put(layer().rect(x + kick, -2, 5, 3, x < 0 ? "D" : "C"), 0, up);
    if (walking) for (const s of [-1, 1]) {
      const t = [-18, -12, -6][beat];
      put(layer().blob(sided(s, [[5, -12], [10, t - 1], [14, t], [13, t + 4], [6, -6]]), s < 0 ? "i" : "I"), 0, up);
    }
    put(layer().blob([[-9, -9], [-5, -14], [2, -14], [7, -10], [6, -4], [2, -1.4], [-6, -1.4], [-9, -4]], (u) => (u < 0.34 ? "i" : "I")).blob([[-3, -13], [6, -13], [7, -5], [2, -1], [-3, -1.4], [-5, -6]], "q", true), 0, up);
    if (!walking) put(layer().blob([[-9, -11], [-5, -12], [-5, -6], [-10, -2.4], [-12, -4]], "i"));
    neck(scarf(layer, -7, 7, -13), 0, nod);
    const d = layer().blob([[-10, -19], [-7, -25], [-1, -26.6], [5, -25], [8, -19], [5, -13.4], [-1, -12], [-7, -13.4]], (u) => (u < 0.3 ? "i" : "I"));
    d.blob([[-7, -18], [-4, -22.6], [0, -21], [4, -22.6], [8, -18], [4, -12.6], [-4, -12.6]], "q", true);
    eyes(d, -4, 4, -20);
    d.rect(-6, -20, 2, 1, "I").rect(-7, -19, 1, 1, "I").rect(6, -20, 2, 1, "I");
    head(d, 0, nod);
    const b = layer().poly([[-1, -18], [4, -20.6], [9, -19], [13, -14], [10, -11.6], [4, -11], [-1, -13.6]], (u) => (u < 0.3 ? "b" : u < 0.46 ? "y" : u < 0.74 ? "D" : "C"));
    b.line(9, -18, 8, -12, "y");
    head(b, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = beatOf(q, 2), up = walking ? -5 - riseOf(q) : 0, nod = nodOf(v, up);
    for (const x of [-6, 1]) put(layer().rect(x - (walking ? 2 : 0), x < 0 ? 0 : -2, 5, 3, x < 0 ? "D" : "C"), 0, up);
    // 날 때는 날개를 머리 너머로 펴서 목도리와 부리를 가리지 않는다
    const wings = () => {
      for (const s of [-1, 1]) {
        const t = [-18, -12, -6][beat];
        put(walking ? layer().blob(sided(s, [[2, -10], [10, t - 1], [14, t], [13, t + 4], [3, -5]]), s < 0 ? "i" : "I") : layer().blob(sided(s, [[4, -10], [7, -10], [9.6, -4], [8, -2.4], [5, -5]]), s < 0 ? "i" : "I"), -1, up);
      }
    };
    if (walking) wings();
    head(layer().poly([[5, -20.6], [10, -19.6], [14, -14.6], [11, -12.4], [5, -13]], (u) => (u < 0.4 ? "b" : u < 0.54 ? "y" : u < 0.78 ? "D" : "C")), 0, nod);
    head(layer().blob([[-9, -19], [-6, -25], [0, -26.6], [6, -25], [9, -19], [6, -13.4], [0, -12], [-6, -13.4]], (u) => (u < 0.3 ? "i" : "I")).blob([[7, -21], [10, -20], [9, -15], [5, -13.6], [6, -18]], "q", true), 0, nod);
    put(layer().blob([[-8, -8], [-4, -11.6], [2, -12], [7, -9], [7, -4], [2, -1], [-5, -1]], (u) => (u < 0.34 ? "i" : u > 0.86 ? "q" : "I")), 0, up);
    if (!walking) wings();
    put(layer().poly([[-3, -4], [2, -4], [0, 1], [-5, 1.6]], "i"), 0, up);
    neck(scarf(layer, -7, 8, -14, { sag: 3.8, edge: 2 }), 0, nod);
  },
});

/** 갈매기: 흰 몸에 잿빛 등, 끝이 검은 길고 좁은 날개, 붉은 점이 있는 노란 부리. 날개를 펴고 미끄러지듯 난다. */
const gull = bird({
  name: "갈매기",
  stride: 16,
  tall: 26,
  leap: 10,
  spots: (v) => ({ top: [3, -24], mouth: v.back ? [8, -9] : [11, -9] }),
  sniff: { nod: 5, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? -7 - beatOf(q) : 0;
    const nod = walking ? up + 2 : -(q % 2);
    if (walking) {
      // 두 날개를 등 위에서 뒤로 젖힌다. 머리 양옆으로 세우면 귀처럼 보인다
      const t = [0, 5, 13, 5][Math.floor(q / 4) % 4];
      put(layer().poly([[-7, -9], [-14, -9], [-14, -5], [-6, -4]], "q"), 0, up);
      put(layer().poly([[-1, -11], [-2, -20 + t], [-6, -28 + t], [-3, -28 + t], [3, -21 + t / 2], [5, -11]], (_, v) => (v < 0.3 ? "i" : "m")), 0, up);
    } else {
      shanks(pen, v, [[3, 1, 6, true], [-2, 2, 0, false]], 6, "z", "R", { toe: 4 });
      put(layer().poly([[-8, -10], [-14, -7], [-13, -4], [-7, -5]], "q"));
    }
    put(layer().blob([[-10, -8], [-5, -12], [3, -14], [8, -11], [8, -6], [2, -3], [-5, -4]], (u, v) => (v > 0.76 || u < 0.16 ? "P" : "q")), 0, up);
    if (!walking) put(layer().poly([[-16, -10], [-10, -11], [-4, -14], [3, -13], [4, -8], [-1, -5], [-7, -5]], (u, v) => (u < 0.28 ? "i" : v > 0.86 ? "q" : u < 0.5 ? "m" : "M")));
    if (walking) {
      const t = [-25, -17, -5, -17][Math.floor(q / 4) % 4];
      put(layer().poly([[1, -11], [-5, (t - 13) / 2], [-15.4, t - 1], [-14, t + 3], [-9, (t + 1) / 2 - 2], [-6, -6], [0, -6.4]], (u, v) => (t < -9 ? (v < 0.3 ? "i" : u < 0.24 ? "q" : "M") : u < 0.34 ? "i" : v > 0.8 ? "q" : "M")), 0, up);
    }
    neck(scarf(layer, -1, 9, -13.6), 0, walking ? up + 2 : nod);
    const d = layer().blob([[-4, -19], [-1.4, -23.6], [3, -24.8], [7.4, -23.6], [10, -19], [7.4, -14.4], [3, -13.2], [-1.4, -14.4]], (u) => (u < 0.22 ? "P" : "q"));
    eyes(d, -1, 6, -20);
    head(d, 0, nod);
    head(layer().poly([[4, -17.6], [8, -18], [14.4, -16], [14.4, -13.4], [12.4, -14.6], [4, -15]], (_, v) => (v < 0.6 ? "y" : "G")).rect(11, -15, 2, 1, "R"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? -7 - beatOf(q) : 0, nod = walking ? up + 2 : -(q % 2);
    if (!walking) shanks(pen, v, solesBack(v), 6, "z", "R", { toe: 4 });
    // 날 때는 날개를 머리 너머로 펴서 목도리와 부리를 가리지 않는다
    const wings = () => {
      for (const s of [1, -1]) {
        // 끝이 검은 좁은 날개를 옆으로 길게 편다
        const t = [-18, -11, -6, -11][Math.floor(q / 4) % 4];
        put(walking
          ? layer().poly(sided(s, [[1, -10], [6, t + 1], [16, t], [16.4, t + 3], [9, t + 6], [2, -5]]), (u) => { const out = s < 0 ? 1 - u : u; return out > 0.72 && Math.abs(t) > 6 ? "i" : s < 0 ? "m" : "M"; })
          : layer().poly(s > 0 ? [[2, -10], [7, -11], [9, -8], [5, -3], [-3, -1], [0, -6]] : [[1, -10], [-5, -11.4], [-9, -8], [-10, -3], [-14, 0], [-5, -2.6]], (_, v) => (v > 0.66 ? "i" : s < 0 ? "m" : "M")), 0, up);
      }
    };
    if (walking) wings();
    head(layer().poly([[8, -18], [11, -18], [15.4, -16], [15, -14], [8, -14.6]], (_, v) => (v < 0.6 ? "y" : "G")).rect(13, -15, 2, 1, "R"), 0, nod);
    head(layer().blob([[-3, -19], [-0.4, -23.6], [4, -24.8], [8.4, -23.6], [11, -19], [8.4, -14.4], [4, -13.2], [-0.4, -14.4]], (u) => (u < 0.22 ? "P" : "q")), 0, nod);
    put(layer().blob([[-9, -7], [-5, -11], [3, -12], [8, -9], [7, -5], [1, -2.6], [-6, -3]], (_, v) => (v > 0.7 ? "q" : "M")), 0, up);
    put(layer().poly([[-4, -6], [1, -5], [-5, 0], [-11, 0], [-11, -3]], (_, v) => (v > 0.7 ? "P" : "q")), 0, up);
    if (!walking) wings();
    neck(scarf(layer, -3, 10, -14.4, { sag: 3.8, edge: 2 }), 0, nod);
  },
});

export const BIRDS = { owl, sparrow, crow, parrot, eagle, toucan, hummingbird, puffin, gull };
