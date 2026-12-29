// 바다의 동물. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import { afloat, low } from "../forms";
import { bob, eyes, feet, hop, nodOf, scarf, sided, stepAt, tones } from "../limbs";
import type { View } from "../petparts";

/** 물범: 매끈하고 통통한 몸에 점무늬, 치켜든 꼬리지느러미, 새까만 큰 눈. 배로 통통 튀며 간다. */
const seal = low({
  name: "물범",
  stride: 16,
  tall: 25,
  leap: 3,
  spots: (v) => ({ top: [2, -23], mouth: v.back ? [6, -8] : [9, -6] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, squat, x, y } = hop(v, 3);
    const at = up + squat;
    const nod = walking ? at + (q % 16 < 6 ? 1 : 0) : -(q % 2);
    const flip = walking ? (q % 16 < 8 ? 0 : 2) : q % 2;
    put(layer().blob([[-9, -3], [-13, -6], [-15.4, -12 + flip], [-12, -11 + flip], [-11, -9], [-10, -13 + flip], [-7, -12 + flip], [-7, -5]], "T"), 0, at);
    put(layer().poly([[6, -5], [10 + x, -1], [11 + x, 1], [6 + x, 1], [4, -3]], "T"), 0, y);
    const b = layer().blob([[-12, -4], [-7, -7], [-2, -11], [4, -13], [9, -9], [9, -3], [4, 0.6], [-6, 0.8], [-11, -1]], (u, v) => (v > 0.76 ? "q" : u < 0.2 ? "u" : "U"));
    b.rect(-7, -5, 2, 2, "T").rect(-3, -8, 2, 2, "T").rect(-3, -4, 2, 1, "T").rect(-10, -4, 1, 1, "T");
    put(b, 0, at);
    put(layer().poly([[-1, -5], [3, -5], [3 + x, 0], [1 + x, 2], [-5 + x, 2], [-4 + x, 0]], "u"), 0, y);
    neck(scarf(layer, -4, 10, -11), 0, nod);
    const d = layer().blob([[-7, -17], [-4, -22.4], [3, -24], [9, -22.4], [12, -17], [9, -11.6], [3, -10], [-4, -11.6]], (u) => (u < 0.2 ? "u" : "U"));
    d.rect(-3, -22, 2, 1, "T").rect(0, -23, 2, 1, "T").rect(-5, -20, 1, 2, "T");
    for (const e of [-4, 6]) d.rect(e, -18, 3, 4, "K").rect(e + 1, -18, 2, 2, "e").rect(e + 1, -17, 1, 1, "K");
    d.blob([[-1, -13], [1, -15.4], [3, -15], [5, -15.4], [7.4, -13], [5, -10.4], [1, -10.4]], "q", true).rect(2, -15, 3, 2, "K").rect(0, -13, 1, 1, "T").rect(6, -13, 1, 1, "T").rect(3, -13, 1, 2, "T");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, squat, x, y } = hop(v, 3);
    const at = up + squat, nod = walking ? at + (q % 16 < 6 ? 1 : 0) : -(q % 2), flip = walking ? (q % 16 < 8 ? 0 : 2) : q % 2;
    put(layer().poly([[7, -7], [12 + x, -5], [13 + x, -3], [9 + x, -2], [5, -4]], "T"), 0, y);
    // 주둥이는 볼 너머로 끝만 보인다
    head(layer().blob([[10, -16], [13, -15.4], [14.4, -13.4], [13, -11], [10, -11.4]], "q").rect(13, -15, 2, 2, "K"), 0, nod);
    const d = layer().blob([[-6, -17], [-3, -22.4], [4, -24], [10, -22.4], [13, -17], [10, -11.6], [4, -10], [-3, -11.6]], (u) => (u < 0.2 ? "u" : "U"));
    for (const [a, b, w] of [[-2, -21, 2], [2, -23, 2], [1, -18, 2], [6, -20, 2], [-4, -17, 1], [7, -16, 2]]) d.rect(a, b, w, 2, "T");
    head(d, 0, nod);
    const b = layer().blob([[-9, -4], [-6, -9], [2, -12.4], [9, -9], [9, -3], [3, 0.4], [-6, 1]], (u, v) => (v > 0.84 ? "q" : u < 0.2 ? "u" : "U"));
    for (const [a, c, w] of [[-4, -6, 2], [1, -7, 2], [5, -5, 2], [-1, -3, 2], [3, -2, 1], [-6, -4, 1]]) b.rect(a, c, w, 2, "T");
    put(b, 0, at);
    put(layer().poly([[-7, -5], [-4, -4], [-7 + x, 0], [-9 + x, 2], [-14 + x, 1], [-12 + x, -1]], "u"), 0, y);
    neck(scarf(layer, -6, 10, -13, { sag: 3.8, edge: 2 }), 0, nod);
    // 이쪽으로 치켜든 꼬리지느러미 두 갈래
    put(layer().blob([[1, -1], [-3, -1.4], [-6, -4], [-9, -10 + flip], [-6, -9.6 + flip], [-3.6, -6.6], [-1, -10.6 + flip], [2, -9.6 + flip], [1, -5]], "T").line(-6, -7 + flip, -4, -4, "t").line(-1, -7 + flip, -2, -4, "t"), 0, at);
  },
});

/** 바다코끼리: 턱 밑까지 내려온 두 엄니와 수북한 수염. 살찐 몸을 앞지느러미로 끌고 간다. */
const walrus = low({
  name: "바다코끼리",
  stride: 12,
  tall: 28,
  spots: (v) => ({ top: [1, -26], mouth: v.back ? [6, -8] : [3, -5] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v);
    const nod = nodOf(v, up);
    put(layer().blob([[-9, -4], [-12, -6], [-13.4, -4], [-12, -1], [-13.4, 1], [-9, 1]], "d"), 0, 0);
    feet(pen, v, [[3, 0, 6, true]], 6, 4, "s", "d");
    put(layer().blob([[-12, -4], [-10, -12], [-4, -17], [5, -17], [10, -11], [11, -4], [6, 0], [-7, 0.6]], (u, v) => (u < 0.24 || v > 0.86 ? "d" : "s")).line(-8, -6, -5, -5, "d").line(-9, -9, -6, -9, "d"), 0, up);
    feet(pen, v, [[-6, 2, 0, false]], 6, 5, "s", "d");
    neck(scarf(layer, -8, 10, -13), 0, nod);
    const d = layer().blob([[-8, -19], [-5, -25], [1, -26.6], [8, -25], [11, -19], [9, -13], [1, -11.4], [-6, -13]], (u, v) => (u < 0.2 ? "d" : u > 0.5 && u < 0.85 && v < 0.35 ? "S" : "s"));
    eyes(d, -4, 6, -22);
    head(d, 0, nod);
    // 엄니는 목도리보다 앞에 있다
    head(layer().poly([[-3, -13], [0, -13], [0, -5], [-1.4, -3.4], [-3, -6]], "q").poly([[4, -13], [7, -13], [7, -6], [5.4, -3.4], [4, -5]], "q"), 0, nod);
    const m = layer().blob([[-7, -15], [-4, -18.6], [2, -17.4], [8, -18.6], [11, -15], [8, -11.4], [2, -12.6], [-4, -11.4]], (_, v) => (v > 0.7 ? "s" : "S"));
    for (const [a, b] of [[-5, -15], [-3, -14], [-2, -16], [5, -16], [6, -14], [8, -15]]) m.rect(a, b, 1, 1, "d");
    m.rect(0, -19, 4, 2, "K");
    head(m, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, [[7, -2, 6, true]], 6, 5, "s", "d");
    // 볼 너머의 엄니와 수염 난 주둥이
    head(layer().poly([[10, -14], [13, -14], [13, -7], [11.6, -5], [10, -7]], "q"), 0, nod);
    head(layer().blob([[8, -18.6], [12, -18.4], [14.6, -15], [12, -12], [8, -12]], (_, v) => (v > 0.7 ? "s" : "S")).rect(13, -18, 2, 2, "K").rect(11, -15, 1, 1, "d").rect(12, -13, 1, 1, "d"), 0, nod);
    head(layer().blob([[-7, -19], [-4, -25], [2, -26.6], [9, -25], [12, -19], [10, -13], [2, -11.4], [-5, -13]], (u, v) => (u < 0.2 ? "d" : u > 0.5 && u < 0.85 && v < 0.35 ? "S" : "s")).line(-2, -15, 4, -14, "d").line(4, -14, 7, -15, "d"), 0, nod);
    put(layer().blob([[-12, -4], [-9, -11], [-3, -15], [5, -15], [10, -10], [11, -4], [6, 0], [-7, 0.8]], (u, v) => (u < 0.24 || v > 0.88 ? "d" : "s")).line(-3, -9, 1, -8, "d").line(1, -8, 6, -9, "d").line(3, -5, 8, -6, "d"), 0, up);
    feet(pen, v, [[-10, 2, 0, false]], 6, 6, "s", "d");
    // 부채처럼 편 뒷지느러미
    put(layer().blob([[-2, -5], [2, -5], [6, -1], [5, 2], [2, 0.6], [0, 3], [-2, 0.6], [-5, 2], [-5, -1]], "d").line(0, -3, 0, 1, "s").line(3, -2, 4, 0, "s").line(-2, -2, -3, 0, "s"), 2, 0);
    neck(scarf(layer, -9, 9, -14, { sag: 4 }), 0, nod);
  },
});

/** 게: 옆으로 넓은 등딱지, 치켜든 두 집게, 자루 끝의 눈. 여섯 다리로 옆걸음을 친다. */
const crab = low({
  name: "게",
  stride: 8,
  tall: 24,
  chest: true,
  spots: (v) => ({ top: [0, -20], mouth: v.back ? [6, -7] : [9, -3] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const snap = walking ? (q % 8 < 4 ? 0 : 2) : q % 2;
    for (const [x, y, phase, s] of [[-7, -1, 4, -1], [7, -1, 0, 1], [-10, 0, 0, -1], [9, 0, 4, 1], [-6, 2, 4, -1], [5, 2, 0, 1]]) {
      const at = stepAt(v, phase);
      put(layer().line(x - s * 4, -5, x + s, y - 5, "C", 2).line(x + s, y - 5, x + at.x, y + at.y - 1, "B", 2));
    }
    for (const s of [-1, 1]) {
      const dy = s < 0 ? -snap : snap - 1;
      put(layer().line(s < 0 ? -8 : 8, -8, s < 0 ? -12 : 12, -12 + dy, "C", 2), 0, up);
      put(layer().poly(sided(s, [[9, -13], [8, -19], [10, -23], [12, -18], [14, -23], [15.4, -18], [14, -12.6], [11, -11]]), s < 0 ? "C" : "D"), 0, up + dy);
    }
    for (const x of [-4, 4]) head(layer().rect(x, -16, 2, 5, "C"), 0, nod);
    put(layer().blob([[-11, -9], [-7, -13.4], [0.5, -14.4], [8, -13.4], [12, -9], [8, -3.4], [0.5, -2], [-7, -3.4]], (u, v) => (v > 0.8 ? "S" : u < 0.2 ? "B" : u > 0.5 && u < 0.86 && v < 0.35 ? "D" : "C")).rect(-1, -10, 4, 1, "K").rect(-2, -11, 1, 1, "K").rect(3, -11, 1, 1, "K"), 0, up);
    neck(scarf(layer, -9, 10, -8), 0, up);
    for (const x of [-6, 3]) head(layer().blob([[x, -17], [x + 2.5, -20], [x + 5, -17], [x + 2.5, -14]], "q").rect(x + 2, -18, 2, 3, "K").rect(x + 3, -18, 1, 1, "e"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), snap = walking ? (q % 8 < 4 ? 0 : 2) : q % 2;
    for (const [x, y, phase, s] of [[-7, -1, 4, -1], [7, -2, 0, 1], [-10, 0, 0, -1], [9, -1, 4, 1], [-6, 2, 4, -1], [5, 1, 0, 1]]) {
      const at = stepAt(v, phase);
      put(layer().line(x - s * 4, -5, x + s, y - 5, "C", 2).line(x + s, y - 5, x + at.x, y + at.y - 1, "B", 2));
    }
    for (const s of [-1, 1]) {
      const dy = s < 0 ? -snap : snap - 1;
      put(layer().line(s < 0 ? -8 : 8, -8, s < 0 ? -12 : 12, -12 + dy, "C", 2), 0, up);
      put(layer().poly(sided(s, [[9, -13], [8, -19], [10, -23], [12, -18], [14, -23], [15.4, -18], [14, -12.6], [11, -11]]), s < 0 ? "C" : "D"), 0, up + dy);
    }
    // 눈동자가 없는 눈알의 뒤쪽
    for (const x of [-4, 5]) head(layer().rect(x, -16, 2, 5, "C"), 0, nod);
    for (const x of [-5, 4]) head(layer().blob([[x, -17], [x + 2.5, -20], [x + 5, -17], [x + 2.5, -14]], (u) => (u < 0.4 ? "P" : "q")), 0, nod);
    put(layer().blob([[-11, -8], [-7, -12.6], [0.5, -13.6], [8, -12.6], [12, -8], [8, -2.6], [0.5, -1], [-7, -2.6]], (u, v) => (v > 0.9 ? "S" : u < 0.2 ? "B" : u > 0.5 && u < 0.86 && v < 0.5 ? "D" : "C")).line(-4, -6, -2, -4, "B").line(-2, -4, 3, -4, "B").line(3, -4, 5, -6, "B").rect(-7, -7, 2, 1, "D").rect(7, -7, 2, 1, "S").rect(-1, -7, 3, 1, "D"), 0, up);
    neck(scarf(layer, -8, 9, -13, { sag: 4, edge: 2.6 }), 0, up);
  },
});

/** 문어: 부풀어 오른 큰 머리, 바닥에 말린 여러 다리와 빨판. 다리를 번갈아 뻗어 기어간다. */
const octopus = low({
  name: "문어",
  stride: 12,
  tall: 31,
  spots: (v) => ({ mouth: v.back ? [4, 0] : [9, 0] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? [0, -1, -1, 0][Math.floor(q / 3) % 4] : 0;
    const nod = nodOf(v, up);
    for (const [x, y, phase, s] of [[-6, -2, 6, -1], [5, -2, 0, 1], [-9, 0, 0, -1], [7, 0, 6, 1], [-6, 1, 6, -1], [4, 1, 0, 1], [-1, 2, 3, 1]]) {
      const at = stepAt(v, phase);
      const [fx, fy] = [x + at.x, y + at.y];
      const far = y < 0;
      const d = layer().line(Math.round(x * 0.4), -8, Math.round(x * 0.8 + at.x / 2), fy - 4, far ? "V" : "x", 3).line(Math.round(x * 0.8 + at.x / 2), fy - 4, fx, fy - 2, far ? "V" : "x", 3).rect(fx, fy - 2, 3, 2, far ? "V" : "x");
      // 끝이 바깥으로 말려 올라간다
      if (Math.abs(x) >= 7) d.rect(fx + (s < 0 ? -2 : 3), fy - 3, 2, 2, "x");
      if (!far) d.rect(fx + 1, fy - 1, 1, 1, "E").rect(Math.round(x * 0.8 + at.x / 2) + 1, fy - 4, 1, 1, "E");
      put(d);
    }
    put(layer().blob([[-6, -11], [7, -11], [8, -6], [0.5, -4], [-7, -6]], "x"), 0, up);
    neck(scarf(layer, -7, 8, -11), 0, up);
    const d = layer().blob([[-7, -14], [-10, -20], [-8, -27], [-1, -30.4], [7, -28.4], [11, -21], [8, -14], [5, -10.4], [-4, -10.4]], (u, v) => (u < 0.22 ? "V" : u > 0.55 && u < 0.86 && v < 0.4 ? "E" : "x"));
    d.rect(-5, -25, 3, 2, "V").rect(-1, -28, 2, 2, "V").rect(-7, -21, 2, 1, "V");
    eyes(d, -4, 5, -18, 4);
    d.rect(-6, -14, 2, 1, "z").rect(8, -14, 1, 1, "z").blob([[0, -14], [3, -14], [3, -11], [0, -11]], "V", true).rect(1, -13, 1, 1, "K");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? [0, -1, -1, 0][Math.floor(q / 3) % 4] : 0, nod = nodOf(v, up);
    for (const [x, y, phase, s] of [[-5, -3, 6, -1], [6, -4, 0, 1], [-9, 0, 0, -1], [8, -2, 6, 1], [-6, 2, 6, -1], [4, 0, 0, 1], [-1, 2, 3, 1]]) {
      const at = stepAt(v, phase);
      const [fx, fy] = [x + at.x, y + at.y], far = y < -2, kx = Math.round(x * 0.8 + at.x / 2);
      const d = layer().line(Math.round(x * 0.4), -8, kx, fy - 4, far ? "V" : "x", 3).line(kx, fy - 4, fx, fy - 2, far ? "V" : "x", 3).rect(fx, fy - 2, 3, 2, far ? "V" : "x");
      if (Math.abs(x) >= 7) d.rect(fx + (s < 0 ? -2 : 3), fy - 3, 2, 2, "x");
      // 등 쪽에는 빨판이 없고 얼룩만 있다
      if (!far) d.rect(kx, fy - 5, 2, 1, "V");
      put(d);
    }
    // 오른쪽 볼 너머로 불거진 눈두덩
    head(layer().blob([[8, -20], [12, -21], [15, -18], [12, -15], [8, -16]], "x"), 0, nod);
    const d = layer().blob([[-6, -14], [-9, -20], [-7, -27], [0, -30.4], [8, -28.4], [12, -21], [9, -14], [6, -10.4], [-3, -10.4]], (u, v) => (u < 0.22 ? "V" : u > 0.55 && u < 0.86 && v < 0.4 ? "E" : "x"));
    for (const [a, b, w, h] of [[-4, -25, 3, 2], [0, -28, 2, 2], [-6, -20, 2, 2], [0, -21, 3, 3], [5, -17, 2, 2], [-2, -15, 2, 1], [7, -22, 2, 2]]) d.rect(a, b, w, h, "V");
    head(d, 0, nod);
    put(layer().blob([[-6, -9], [1, -10], [8, -9], [8, -5], [1, -3], [-6, -5]], "x").rect(-2, -6, 2, 1, "V").rect(3, -6, 2, 1, "V"), 0, up);
    neck(scarf(layer, -7, 9, -12), 0, up);
  },
});

/** 해파리가 오므렸다 펴는 때(0부터 2π)와, 높이 y에서 촉수가 옆으로 밀린 px. */
const tide = ({ walking, q }: View) => (walking ? (q / 16) * Math.PI * 2 : (q % 2) * 1.4);
const wave = (v: View, k: number, y: number) => Math.round(Math.sin(tide(v) + k * 1.3 + y * 0.55) * 1.3) - (v.walking ? Math.round((y + 16) / 5) : 0);

/** 해파리: 둥근 갓과 그 아래로 물결치는 촉수. 갓을 오므렸다 펴며 공중에 떠서 간다. */
const jellyfish = afloat({
  name: "해파리",
  stride: 16,
  tall: 34,
  leap: 3,
  spots: (v) => ({ top: [1, -31], mouth: v.back ? [0, -3] : [5, -5] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const t = tide(v);
    const wide = walking ? Math.round(Math.sin(t)) : q % 2;
    const up = walking ? -1 - Math.round(1 + Math.cos(t)) : -1 - (q % 2);
    for (const [k, x, len, ch] of [[0, -9, 9, "O"], [1, -5, 12, "E"], [2, 0, 11, "O"], [3, 4, 13, "E"], [4, 9, 9, "O"]] as [number, number, number, string][]) {
      const d = layer();
      for (let y = -16; y < -16 + len; y++) d.rect(x + wave(v, k, y), y, k % 2 ? 2 : 1, 1, ch);
      put(d, 0, up);
    }
    // 갓 밑의 주름진 팔
    const arm = layer();
    for (let y = -15; y < -7; y++) arm.rect(-2 + wave(v, 5, y) + (y % 2 ? 1 : 0), y, 4, 1, y % 2 ? "q" : "E");
    put(arm, 0, up);
    const w = 11 + wide;
    const d = layer().blob([[-w, -18], [-w + 1.4, -24], [-5, -30.6 + wide], [0.5, -31.6 + wide], [6, -30.6 + wide], [w - 0.4, -24], [w + 1, -18], [7, -15.6], [0.5, -16.6], [-6, -15.6]], (u, v) => (v < 0.18 ? "q" : u < 0.2 ? "O" : u > 0.74 && u < 0.88 && v < 0.5 ? "q" : "c"));
    d.rect(-6, -28, 2, 2, "E").rect(-1, -30, 3, 2, "E").rect(5, -28, 2, 2, "E");
    eyes(d, -4, 4, -24);
    d.rect(-7, -21, 2, 1, "z").rect(7, -21, 2, 1, "z").rect(0, -21, 2, 1, "a");
    head(d, 0, up);
    neck(scarf(layer, -w + 1, w, -19), 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const t = tide(v);
    const wide = walking ? Math.round(Math.sin(t)) : q % 2, up = walking ? -1 - Math.round(1 + Math.cos(t)) : -1 - (q % 2);
    const arm = layer();
    for (let y = -15; y < -7; y++) arm.rect(0 + wave(v, 5, y) + (y % 2 ? 1 : 0), y, 4, 1, y % 2 ? "q" : "E");
    put(arm, 0, up);
    for (const [k, x, len, ch] of [[0, -8, 11, "O"], [1, -4, 14, "E"], [2, 1, 12, "O"], [3, 5, 12, "E"], [4, 10, 8, "O"]] as [number, number, number, string][]) {
      const d = layer();
      for (let y = -16; y < -16 + len; y++) d.rect(x + wave(v, k, y), y, k % 2 ? 2 : 1, 1, ch);
      put(d, 0, up);
    }
    const w = 11 + wide;
    const d = layer().blob([[-w, -18], [-w + 1.4, -24], [-5, -30.6 + wide], [0.5, -31.6 + wide], [6, -30.6 + wide], [w - 0.4, -24], [w + 1, -18], [7, -15.6], [0.5, -16.6], [-6, -15.6]], (u, v) => (v < 0.18 ? "q" : u < 0.2 ? "O" : u > 0.74 && u < 0.88 && v < 0.5 ? "q" : "c"));
    // 갓 너머로 비치는 네잎 무늬. 볼은 오른쪽 끝에만 남는다
    for (const [x, y] of [[-4, -27], [2, -27], [-4, -23], [2, -23]]) d.rect(x, y, 3, 3, "E").rect(x + 1, y + 1, 1, 1, "O");
    d.rect(9, -21, 2, 1, "z");
    head(d, 0, up);
    neck(scarf(layer, -w + 1, w, -19), 0, up);
  },
});

/** 고래: 머리가 몸의 거의 전부인 둥근 몸, 치켜든 갈래 꼬리, 뿜는 물줄기. 공중을 헤엄친다. */
const whale = afloat({
  name: "고래",
  stride: 20,
  tall: 30,
  leap: 3,
  spots: { top: [4, -26], mouth: [6, 2] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const t = walking ? (q / 20) * Math.PI * 2 : 0;
    const up = walking ? -3 - Math.round(1 + Math.sin(t)) : -3 - (q % 2);
    const beat = walking ? Math.round(Math.cos(t) * 2) : q % 2;
    put(layer().poly([[-12, -17 + beat], [-15, -20 + beat], [-14.4, -25 + beat], [-11, -21.6 + beat], [-7, -25 + beat], [-6, -20 + beat], [-9, -16 + beat]], (u) => (u < 0.4 ? "b" : "O")), 0, up);
    put(layer().blob([[-12, -17 + beat], [-8, -18 + beat], [-6, -13], [0, -11], [0, -3], [-9, -5], [-13, -10]], (u) => (u < 0.4 ? "a" : "b")), 0, up);
    const spray = walking ? Math.floor(q / 5) % 2 : q % 2;
    put(layer().rect(3, -24, 2, 4, "c").rect(1, -26, 6, 2, "c").rect(-1, -26 + spray, 2, 3, "c").rect(7, -26 + spray, 2, 3, "c").rect(2, -26, 3, 1, "q"), 0, up);
    const d = layer().blob([[-9, -9], [-6, -16], [1, -19.6], [9, -18.4], [12.6, -13], [12.6, -6], [9, -1], [1, 0.4], [-6, -2]], (u, v) => (u < 0.22 ? "a" : u > 0.5 && u < 0.86 && v < 0.35 ? "O" : "b"));
    d.blob([[-6, -7], [0, -9], [8, -9], [15, -10], [14, -3], [6, 1], [-4, -1]], "q", true);
    for (const x of [-2, 2, 6, 10]) d.rect(x, -4, 1, 5, "P");
    eyes(d, -2, 8, -14);
    d.rect(-4, -10, 2, 1, "z").rect(10, -10, 1, 1, "z").rect(3, -10, 4, 1, "a").rect(2, -11, 1, 1, "a").rect(7, -11, 1, 1, "a");
    head(d, 0, up);
    neck(scarf(layer, -7, 12, -8), 0, up);
    const fin = walking ? Math.round(Math.sin(t) * 2) : 0;
    put(layer().poly([[-7, -5], [-3, -5], [-5, 0 + fin], [-10, 2 + fin], [-10, -1 + fin]], "b"), 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const t = walking ? (q / 20) * Math.PI * 2 : 0;
    const up = walking ? -3 - Math.round(1 + Math.sin(t)) : -3 - (q % 2), beat = walking ? Math.round(Math.cos(t) * 2) : q % 2;
    const spray = walking ? Math.floor(q / 5) % 2 : q % 2;
    put(layer().rect(4, -24, 2, 4, "c").rect(2, -26, 6, 2, "c").rect(0, -26 + spray, 2, 3, "c").rect(8, -26 + spray, 2, 3, "c").rect(3, -26, 3, 1, "q"), 0, up);
    put(layer().poly([[8, -6], [12, -7], [15, -3], [13, -1], [8, -3]], "b"), 0, up);
    const d = layer().blob([[-9, -9], [-6, -16], [2, -19.6], [9, -18.4], [12.6, -13], [12, -6], [8, -1.6], [1, 0], [-6, -2]], tones("a", "b", "O"));
    // 옆으로 살짝 보이는 흰 턱
    d.poly([[10, -9], [14, -11], [14, -2], [7, 0]], "q", true);
    head(d, 0, up);
    neck(scarf(layer, -8, 12, -9), 0, up);
    // 이쪽으로 치켜든 갈래 꼬리
    put(layer().blob([[-1, -4], [-5, -3], [-10, -8], [-11, -14 + beat], [-7, -14 + beat], [-4, -9], [1, -8]], (u) => (u < 0.4 ? "a" : "b")), 0, up);
    put(layer().poly([[-9, -12 + beat], [-13, -14 + beat], [-15, -20 + beat], [-12, -19 + beat], [-9, -16 + beat], [-6, -20 + beat], [-1, -21 + beat], [-3, -15 + beat], [-7, -12 + beat]], (u) => (u < 0.4 ? "b" : "O")), 0, up);
  },
});

export const SEA = { seal, walrus, crab, octopus, jellyfish, whale };
