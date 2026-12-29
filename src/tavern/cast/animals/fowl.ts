// 걷는 새. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Point } from "../dots";
import { bird, stout } from "../forms";
import { bob, eyes, feet, nodOf, SCARF, scarf, shaggy, shanks, sided, solesBack, tones } from "../limbs";

/** 부채 모양: 가운데, 반지름, 시작과 끝 각도, 깃의 수. 가장자리가 깃마다 둥글다. */
function fan(cx: number, cy: number, r: number, from: number, to: number, n: number, dent = 1.6): Point[] {
  const out: Point[] = [[cx, cy]];
  for (let i = 0; i <= n * 4; i++) {
    const turn = from + ((to - from) * i) / (n * 4);
    const rr = r - dent + dent * Math.abs(Math.sin((i / 4) * Math.PI));
    out.push([cx + Math.cos(turn) * rr, cy - Math.sin(turn) * rr]);
  }
  return out;
}

/** 칠면조의 부채: 흰 테두리, 검은 띠, 붉은 밤색 깃, 깃 사이의 어두운 골. */
function turkeyFan(d: Dots, cx: number, cy: number, r: number, sway: number) {
  const [from, to] = [-0.16 + sway, Math.PI + 0.16 + sway];
  for (const [less, ch] of [[0, "P"], [2.4, "l"], [4.4, "r"], [7.6, "k"]] as const) d.poly(fan(cx, cy, r - less, from, to, 9, 1.4), ch);
  for (let i = 1; i < 9; i++) {
    const turn = from + ((to - from) * i) / 9;
    d.line(cx, cy, Math.round(cx + Math.cos(turn) * (r - 2.4)), Math.round(cy - Math.sin(turn) * (r - 2.4)), "l");
  }
  return d;
}

/** 오리: 배처럼 납작한 몸에 치켜든 꽁지, 넓은 부리. 뒤뚱거린다. */
const duck = bird({
  name: "오리",
  stride: 12,
  tall: 27,
  spots: (v) => ({ top: [1, -24], mouth: v.back ? [5, -9] : [9, -7] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const tip = walking ? (q % 12 < 6 ? 0 : -1) : 0;
    const nod = walking ? (q % 6 < 3 ? 1 : 0) : 0;
    feet(pen, v, [[1, 1, 6, true], [-5, 2, 0, false]], 4, 5, "D", "C");
    put(layer().blob([[-14, -14.6], [-10, -11], [-3, -11.6], [5, -12], [8, -8], [5, -3], [-4, -2], [-10, -4], [-13, -9]], (_, v) => (v > 0.72 ? "G" : "y")), 0, tip);
    put(layer().blob([[-8, -9.6], [-1, -10], [1, -7], [-4, -4.4], [-9, -6]], "G"), 0, tip + (walking ? 0 : -(q % 2)));
    neck(layer().blob([[-2, -12.6], [8, -12.6], [9, -9.6], [4, -8], [-2, -9.6]], SCARF), 0, tip);
    const d = layer().blob([[-3, -18], [-1, -23], [4, -24.6], [8, -23], [10, -18], [8, -13.4], [4, -12.4], [0, -13.4]], (u) => (u < 0.22 ? "G" : "y")).line(3, -26, 2, -24, "y").line(5, -26, 5, -24, "y");
    eyes(d, 1, 6, -21);
    head(d, nod, tip);
    head(layer().blob([[2, -14.6], [6, -17], [12, -15.4], [13, -13.6], [8, -11.8], [3, -12.6]], (_, v) => (v < 0.55 ? "D" : "C")), nod, tip);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const tip = walking ? (q % 12 < 6 ? 0 : -1) : 0, nod = walking ? (q % 6 < 3 ? 1 : 0) : 0;
    feet(pen, v, solesBack(v), 4, 5, "D", "C");
    head(layer().blob([[8, -18], [13, -17], [14, -15], [8, -13.6]], (_, v) => (v < 0.55 ? "D" : "C")), nod, tip);
    head(layer().blob([[-2, -18], [0, -23], [5, -24.6], [9, -23], [11, -18], [9, -13.4], [5, -12.4], [1, -13.4]], (u) => (u < 0.22 ? "G" : "y")).line(4, -26, 3, -24, "y").line(6, -26, 6, -24, "y"), nod, tip);
    neck(scarf(layer, -1, 10, -13), 0, tip);
    put(layer().blob([[-9, -8], [-4, -11.6], [4, -12.6], [9, -9], [7, -3], [-2, -1.4], [-8, -4]], (u, v) => (v > 0.72 || u < 0.18 ? "G" : "y")), 0, tip);
    // 접은 두 날개와 치켜든 꽁지
    put(layer().blob([[3, -10], [8, -10], [9, -6], [4, -4]], "G"), 0, tip + (walking ? 0 : -(q % 2)));
    put(layer().blob([[-6, -9], [0, -10], [1, -6], [-3, -3.4], [-7, -5]], "G"), 0, tip + (walking ? 0 : -(q % 2)));
    put(layer().poly([[-4, -4], [-9, -6], [-13, -13], [-8, -11], [-4, -8]], "y"), 0, tip);
  },
});

/** 병아리: 머리와 몸이 한 덩어리인 노란 공. 짧은 날개를 파닥이며 종종거린다. */
const chick = stout({
  name: "병아리",
  stride: 8,
  tall: 23,
  spots: (v) => ({ top: [1, -18], mouth: v.back ? [4, -7] : [7, -4] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    shanks(pen, v, [[2, 1, 4, true], [-4, 2, 0, false]], 5, "D", "C");
    const flap = walking && q % 4 < 2 ? 3 : 0;
    put(layer().poly([[-6, -9], [-11, -8 - flap], [-10, -5 - flap], [-6, -4]], "G"), 0, up);
    put(layer().poly([[7, -9], [12, -8 - flap], [11, -5 - flap], [7, -4]], "y"), 0, up);
    const d = layer().line(0, -20, -1, -22, "y").line(2, -20, 3, -22, "y");
    d.blob([[-8, -10], [-6, -16.4], [0.5, -19.4], [7, -16.4], [9, -10], [7, -4], [0.5, -1.4], [-6, -4]], (u, v) => (u < 0.2 || v > 0.86 ? "G" : "y"));
    eyes(d, -4, 5, -14);
    d.rect(-6, -11, 2, 1, "z").rect(7, -11, 1, 1, "z");
    head(d, 0, nod);
    neck(scarf(layer, -7, 8, -8), 0, nod);
    head(layer().poly([[0, -12], [4, -12], [2, -9.4]], "D"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), flap = walking && q % 4 < 2 ? 3 : 0;
    shanks(pen, v, solesBack(v), 5, "D", "C");
    for (const s of [1, -1]) put(layer().poly(sided(s, [[6, -9], [11.6, -8 - flap], [10.6, -4.6 - flap], [6, -4]]), s < 0 ? "G" : "y"), 1, up);
    head(layer().poly([[8, -13.4], [13, -11.4], [8, -9.6]], "D"), 0, nod);
    const d = layer().line(1, -20, 0, -22, "y").line(3, -20, 4, -22, "y");
    head(d.blob([[-7, -10], [-5, -16.4], [1.5, -19.4], [8, -16.4], [10, -10], [8, -4], [1.5, -1.4], [-5, -4]], (u, v) => (u < 0.2 || v > 0.86 ? "G" : "y")), 0, nod);
    neck(scarf(layer, -6, 9, -9, { sag: 3.8 }), 0, nod);
    // 솜털 꽁지
    put(layer().poly([[-3, -5], [1.6, -5], [0, -2.4], [-4, -1], [-6, -3.6]], "G"), 0, up);
  },
});

/** 수탉: 붉은 볏과 턱볏, 활처럼 휘어 내려오는 검푸른 꽁지. 가슴을 내밀고 걷는다. */
const rooster = bird({
  name: "수탉",
  stride: 12,
  tall: 31,
  spots: (v) => ({ top: [4, -26], mouth: v.back ? [6, -11] : [10, -9] }),
  sniff: { nod: 5, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const peck = walking ? (q % 6 < 3 ? 1 : 0) : 0;
    const sway = walking && q % 12 < 6 ? 1 : 0;
    put(layer().blob([[-5, -7], [-9, -15], [-10, -21 + sway], [-14, -20 + sway], [-14, -11 + sway], [-15, -21 + sway], [-12, -26 + sway], [-7, -23 + sway], [-4, -14]], (u) => (u < 0.4 ? "5" : "n")), 0, up);
    put(layer().blob([[-5, -6], [-9, -11], [-12, -13 + sway], [-14, -6 + sway], [-13, -15 + sway], [-9, -18 + sway], [-4, -13]], "6"), 0, up);
    shanks(pen, v, [[4, 1, 6, true], [-2, 2, 0, false]], 6, "y", "G", { toe: 4 });
    put(layer().blob([[-9, -11], [-3, -11], [3, -15], [9, -13], [10, -8], [5, -3], [-3, -3], [-8, -6]], tones("B", "C", "D")), 0, up);
    put(layer().blob([[-7, -10], [0, -10.6], [2, -7], [-3, -4.4], [-7, -6]], (_, v) => (v > 0.6 ? "l" : "B")), 0, up);
    put(layer().blob([[-1, -10], [-1, -18], [4, -21], [9, -18], [10, -10], [4, -8]], (u) => (u < 0.3 ? "G" : "y")), 0, up);
    neck(scarf(layer, -2, 10, -14), 0, nod);
    head(layer().poly([[-1, -24], [-2.6, -28.6], [0.6, -27.4], [2, -30.4], [4.6, -27.4], [7.4, -30], [8.4, -27.2], [11, -28.4], [9, -23]], (u) => (u < 0.35 ? "R" : "z")), peck, nod);
    const d = layer().blob([[-3, -20], [-1, -25], [4, -26.4], [8, -25], [10.4, -20], [8, -15.4], [4, -14.4], [-1, -15.4]], (u) => (u < 0.24 ? "G" : "y"));
    eyes(d, 0, 7, -22);
    head(d, peck, nod);
    head(layer().blob([[3, -15], [7, -15], [7.4, -11.4], [5, -10], [2.8, -11.4]], "z"), peck, nod);
    head(layer().poly([[4, -18.6], [7.6, -18.6], [11.6, -16.4], [7, -14.8], [4, -15]], "D"), peck, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const peck = walking ? (q % 6 < 3 ? 1 : 0) : 0, sway = walking && q % 12 < 6 ? 1 : 0;
    shanks(pen, v, solesBack(v), 6, "y", "G", { toe: 4 });
    head(layer().blob([[8, -16], [11, -16], [11.4, -12.4], [9, -11.4], [7, -13]], "z"), peck, nod);
    head(layer().poly([[9, -20], [14, -17.4], [9, -16]], "D"), peck, nod);
    head(layer().poly([[0, -24], [-1.6, -28.6], [1.6, -27.4], [3, -30.4], [5.6, -27.4], [8.4, -30], [9.4, -27.2], [12, -28.4], [10, -23]], (u) => (u < 0.35 ? "R" : "z")), peck, nod);
    // 목덜미의 금빛 깃이 등까지 내려온다
    head(layer().blob([[-2, -20], [0, -25], [5, -26.4], [9, -25], [11.4, -20], [9, -15.4], [5, -14.4], [0, -15.4]], (u) => (u < 0.24 ? "G" : "y")), peck, nod);
    put(layer().blob([[-8, -8], [-4, -12], [4, -15], [10, -12], [9, -5], [3, -2.4], [-5, -3]], tones("B", "C", "D")).poly([[-2, -14], [10, -14], [9, -9], [7, -11], [5, -8], [3, -11], [1, -9]], "y", true), 0, up);
    for (const s of [1, -1]) put(layer().blob(sided(s, [[2, -8], [6, -9.6], [8, -6], [5, -3], [2, -4]]), (_, v) => (v > 0.55 ? "l" : "B")), 1, up);
    neck(scarf(layer, -2, 11, -15, { sag: 3.8, edge: 2 }), 0, nod);
    // 활처럼 휘어 이쪽으로 쏟아지는 꽁지
    put(layer().blob([[0, -6], [-5, -15], [-7, -20 + sway], [-11, -19 + sway], [-13, -9 + sway], [-15, -20 + sway], [-11, -26 + sway], [-6, -24 + sway], [-1, -14]], (u) => (u < 0.4 ? "5" : "n")), 0, up);
    put(layer().blob([[1, -5], [-4, -11], [-8, -13 + sway], [-11, -3 + sway], [-12, -13 + sway], [-7, -18 + sway], [0, -12]], "6"), 0, up);
  },
});

/** 공작: 몸을 다 덮는 둥근 꽁지 부채와 눈알 무늬, 가는 목, 머리의 관. 부채를 편 채 걷는다. */
const peacock = bird({
  name: "공작",
  stride: 12,
  tall: 31,
  spots: (v) => (v.back ? { top: [7, -25], mouth: [8, -13] } : { top: [2, -25], mouth: [8, -9] }),
  sniff: { nod: 5, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const sway = walking ? (q % 12 < 6 ? 0.03 : -0.03) : 0;
    const d = layer().poly(fan(0.5, -14, 15, -0.42 + sway, Math.PI + 0.42 + sway, 9), (u) => (u < 0.25 ? "5" : "6")).poly(fan(0.5, -14, 7.4, -0.5, Math.PI + 0.5, 5, 1), "5", true);
    for (let i = 0; i < 9; i++) {
      const turn = -0.42 + sway + ((Math.PI + 0.84) * (i + 0.5)) / 9;
      const [x, y] = [Math.round(Math.cos(turn) * 11.4), Math.round(-14 - Math.sin(turn) * 11.4)];
      d.rect(x - 1, y - 1, 3, 3, "y").rect(x, y, 2, 2, "a");
    }
    put(d, 0, up);
    shanks(pen, v, [[3, 1, 6, true], [-2, 2, 0, false]], 5, "r", "k");
    put(layer().blob([[-6, -8], [-3, -12], [2, -13], [6, -11], [7, -6], [3, -2.4], [-3, -2.6]], tones("a", "b", "O")), 0, up);
    put(layer().rect(-1, -18, 5, 7, "b").rect(3, -18, 2, 7, "O"), 0, up);
    neck(scarf(layer, -3, 6, -13), 0, nod);
    const h = layer().line(-1, -25, -3, -28, "b").line(2, -25, 2, -29, "b").line(5, -25, 7, -28, "b").rect(-4, -29, 2, 2, "c").rect(2, -30, 2, 2, "c").rect(7, -29, 2, 2, "c");
    h.blob([[-4, -19], [-2, -23.4], [2, -24.6], [6, -23.4], [8, -19], [6, -15], [2, -14], [-2, -15]], tones("a", "b", "O"));
    h.rect(-3, -21, 3, 4, "q").rect(5, -21, 3, 4, "q");
    eyes(h, -2, 5, -20);
    head(h, 0, nod);
    head(layer().poly([[1, -18], [5, -18], [8, -15.6], [2, -15]], "y"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const sway = walking ? (q % 12 < 6 ? 0.03 : -0.03) : 0;
    // 걸을 때 왼발이 부채 밖으로 나가므로 다리가 1px 더 길어야 몸에 닿는다
    shanks(pen, v, solesBack(v), v.walking ? 6 : 5, "r", "k");
    head(layer().poly([[12, -20], [15.4, -17.4], [11, -16.6]], "y"), 0, nod);
    const h = layer().line(4, -25, 2, -28, "b").line(7, -25, 7, -29, "b").line(10, -25, 12, -28, "b").rect(1, -29, 2, 2, "c").rect(7, -30, 2, 2, "c").rect(12, -29, 2, 2, "c");
    head(h.blob([[1, -19], [3, -23.4], [7, -24.6], [11, -23.4], [13, -19], [11, -15], [7, -14], [3, -15]], tones("a", "b", "O")), 0, nod);
    put(layer().blob([[-4, -8], [2, -14], [9, -14], [11, -9], [7, -3], [-1, -2.6]], tones("a", "b", "O")), 0, up);
    neck(scarf(layer, 1, 13, -15), 0, nod);
    // 활짝 편 부채가 이쪽으로 등을 보인다: 깃대가 비치고 눈알 무늬는 테두리에 남는다
    const [cx, cy, a, b] = [-2, -8, -0.14 + sway, Math.PI + 0.14 + sway];
    const d = layer().poly(fan(cx, cy, 12.6, a, b, 9), (u) => (u < 0.25 ? "5" : "6"));
    for (let i = 0; i < 9; i++) {
      const turn = a + ((b - a) * (i + 0.5)) / 9, at = (r: number): Point => [Math.round(cx + Math.cos(turn) * r), Math.round(cy - Math.sin(turn) * r)];
      const [x, y] = at(10);
      d.line(cx, cy, x, y, "n").rect(x - 1, y - 1, 3, 3, "y").rect(x, y, 2, 2, "a");
    }
    put(d, 0, up);
    put(layer().poly(fan(cx, cy + 1, 5.4, -0.3, Math.PI + 0.3, 5, 1), "r").poly(fan(cx, cy + 1, 3, -0.3, Math.PI + 0.3, 3, 1), "k", true), 0, up);
  },
});

/** 홍학: 가느다란 한 다리로 서고, S자로 휜 목과 끝이 검게 꺾인 부리. 긴 다리로 천천히 걷는다. */
const flamingo = bird({
  name: "홍학",
  stride: 16,
  tall: 32,
  chest: true,
  spots: (v) => ({ top: [5, -30], mouth: v.back ? [7, -17] : [10, -15] }),
  front(pen, v) {
    const { layer, put, head, neck, lean: { ahead: dx, nod: dy } } = pen, { walking, q } = v;
    const up = walking ? (q % 8 < 4 ? 0 : 1) : 0;
    const nod = nodOf(v, up);
    if (walking) shanks(pen, v, [[0, 0, 8, true], [-4, 1, 0, false]], 12, "z", "R", { knee: 1 });
    else {
      put(layer().line(-5, -11, 1, -7, "R").line(1, -7, -5, -6, "R").rect(-6, -6, 2, 2, "R"));
      put(layer().line(-2, -11, -2, 1, "z").rect(-2, 1, 4, 1, "z").rect(-3, -5, 2, 2, "z"));
    }
    put(layer().poly([[-7, -16], [-14, -15], [-12, -11.6], [-6, -11]], "z"), 0, up);
    put(layer().line(2, -14, 7, -16, "z", 3).line(7, -16, 7 + (dx >> 1), -19 + (dy >> 1), "z", 3).line(7 + (dx >> 1), -19 + (dy >> 1), 3 + dx, -23 + dy, "Z", 3).line(3 + dx, -23 + dy, 3 + dx, -26 + dy, "Z", 3), 0, up);
    put(layer().blob([[-10, -13], [-7, -17], [-1, -17.6], [5, -15], [4, -11.6], [-1, -9.6], [-8, -10.4]], (u, v) => (v > 0.72 || u < 0.16 ? "z" : "Z")).blob([[-8, -14], [-3, -15], [0, -13], [-4, -11], [-8, -12]], "z", true).line(-6, -13, -2, -13, "R"), 0, up);
    neck(scarf(layer, 2, 10, -18), 0, up);
    const d = layer().blob([[0, -26.4], [1.6, -29.8], [5, -31], [8.6, -29.6], [9.8, -26], [8, -23], [4.6, -22.2], [1.4, -23]], (u) => (u < 0.24 ? "z" : "Z"));
    eyes(d, 1, 7, -28);
    head(d, 0, nod);
    // 부리는 가운데에서 아래로 꺾인다
    head(layer().poly([[5, -25.4], [10, -26], [14, -23.6], [14.4, -19.4], [12.6, -17.6], [10.6, -21.4], [5, -22]], (_, v) => (v > 0.52 ? "K" : "q")), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, lean: { ahead: dx, nod: dy } } = pen, { walking, q } = v;
    const up = walking ? (q % 8 < 4 ? 0 : 1) : 0, nod = nodOf(v, up);
    if (walking) shanks(pen, v, [[2, 0, 8, true], [-3, 1, 0, false]], 12, "z", "R", { knee: 1 });
    else {
      put(layer().line(4, -11, -1, -7, "R").line(-1, -7, 4, -6, "R").rect(4, -6, 2, 2, "R"));
      put(layer().line(-1, -11, -1, 1, "z").rect(-1, 1, 4, 1, "z").rect(-2, -5, 2, 2, "z"));
    }
    put(layer().line(4, -14, 8, -17, "z", 3).line(8, -17, 8 + (dx >> 1), -20 + (dy >> 1), "z", 3).line(8 + (dx >> 1), -20 + (dy >> 1), 5 + dx, -23 + dy, "Z", 3).line(5 + dx, -23 + dy, 5 + dx, -26 + dy, "Z", 3), 0, up);
    head(layer().poly([[8, -26.4], [12, -26], [15, -23], [14.6, -19.4], [13, -18], [11.6, -21.4], [8, -23]], (_, v) => (v > 0.52 ? "K" : "q")), 0, nod);
    head(layer().blob([[1, -26.4], [2.6, -29.8], [6, -31], [9.6, -29.6], [10.8, -26], [9, -23], [5.6, -22.2], [2.4, -23]], (u) => (u < 0.24 ? "z" : "Z")), 0, nod);
    put(layer().blob([[-8, -12], [-5, -17], [1, -18], [7, -15], [6, -11], [0, -8.6], [-6, -9]], (u, v) => (v > 0.76 || u < 0.16 ? "z" : "Z")), 0, up);
    // 접은 두 날개와 짧은 꽁지
    for (const s of [1, -1]) put(layer().blob(sided(s, [[1, -15], [5, -16], [7, -13], [4, -9.6], [1, -11]]), s < 0 ? "z" : "Z").line(s < 0 ? -4 : 3, -13, s < 0 ? -1 : 5, -13, "R"), -1, up);
    put(layer().poly([[-4, -13], [0, -12], [-5, -7], [-10, -7], [-11, -10]], (u) => (u < 0.3 ? "R" : "z")), 0, up);
    neck(scarf(layer, 3, 11, -18, { sag: 3.8 }), 0, up);
  },
});

/** 백조: 희고 긴 S자 목, 부풀려 세운 두 날개, 검은 혹이 달린 주황 부리. 의젓하게 뒤뚱거린다. */
const swan = bird({
  name: "백조",
  stride: 12,
  tall: 32,
  chest: true,
  spots: (v) => ({ top: [6, -30], mouth: v.back ? [8, -16] : [12, -16] }),
  front(pen, v) {
    const { layer, put, head, neck, lean: { ahead: dx, nod: dy } } = pen, { walking, q } = v;
    const tip = walking ? (q % 12 < 6 ? 0 : -1) : 0;
    const nod = walking ? tip : -(q % 2);
    const puff = walking ? 0 : -(q % 2);
    feet(pen, v, [[2, 1, 6, true], [-5, 2, 0, false]], 4, 4, "I", "i");
    put(layer().blob([[-1, -8], [0, -18], [-5, -21 + puff], [-11, -20 + puff], [-9, -12]], "P"), 1, tip);
    put(layer().blob([[-14, -10], [-10, -9], [0, -11], [8, -11], [10, -6], [5, -2], [-6, -2], [-12, -5]], (_, v) => (v > 0.7 ? "P" : "q")), 0, tip);
    const w = layer().blob([[-14, -17 + puff], [-9, -17.6 + puff], [-1, -15], [3, -10], [0, -5], [-7, -4.6], [-12, -8], [-12, -12]], (_, v) => (v > 0.84 ? "P" : "q"));
    w.line(-11, -14, -5, -13, "p").line(-10, -11, -3, -10, "p").line(-9, -8, -3, -7, "p");
    put(w, 0, tip);
    put(layer().blob([[2, -6], [6, -12], [5 + (dx >> 1), -17 + (dy >> 1)], [3 + dx, -22 + dy], [6 + dx, -26 + dy], [9 + dx, -22 + dy], [10 + (dx >> 1), -16 + (dy >> 1)], [11, -10], [8, -5]], (u) => (u < 0.3 ? "P" : "q")), 0, tip);
    neck(scarf(layer, 3, 12, -13), 0, tip);
    const d = layer().blob([[0, -26], [2, -30], [6, -31], [10, -30], [11.6, -26], [9, -22], [6, -21.4], [2, -22]], (u) => (u < 0.24 ? "P" : "q"));
    eyes(d, 2, 8, -28);
    d.poly([[4, -26], [9, -26], [8, -23], [5, -23]], "K", true);
    head(d, 0, nod);
    head(layer().poly([[5, -24.6], [9, -25], [14.4, -22.6], [13.4, -20.6], [6, -20.8]], (_, v) => (v < 0.6 ? "D" : "C")), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, lean: { ahead: dx, nod: dy } } = pen, { walking, q } = v;
    const tip = walking ? (q % 12 < 6 ? 0 : -1) : 0, nod = walking ? tip : -(q % 2), puff = walking ? 0 : -(q % 2);
    feet(pen, v, solesBack(v), 4, 4, "I", "i");
    put(layer().blob([[2, -6], [6, -12], [5 + (dx >> 1), -17 + (dy >> 1)], [3 + dx, -22 + dy], [6 + dx, -26 + dy], [9 + dx, -22 + dy], [10 + (dx >> 1), -16 + (dy >> 1)], [11, -10], [8, -5]], (u) => (u < 0.3 ? "P" : "q")), 0, tip);
    head(layer().poly([[9, -26], [12, -25.4], [15.4, -22.6], [14.4, -21], [9, -21.6]], (_, v) => (v < 0.6 ? "D" : "C")), 0, nod);
    head(layer().blob([[1, -26], [3, -30], [7, -31], [11, -30], [12.6, -26], [10, -22], [7, -21.4], [3, -22]], (u) => (u < 0.24 ? "P" : "q")).poly([[10, -27], [13, -27], [13, -22], [10, -23]], "K", true), 0, nod);
    put(layer().blob([[-12, -7], [-8, -11], [2, -12], [10, -10], [11, -6], [6, -1.6], [-6, -1.6]], (_, v) => (v > 0.7 ? "P" : "q")), 0, tip);
    // 부풀려 세운 두 날개 사이로 목이 보인다
    const far = layer().blob([[4, -7], [8, -14], [13, -19 + puff], [15, -13 + puff], [12, -6], [6, -3.6]], (_, v) => (v > 0.84 ? "P" : "q")).line(12, -13, 13, -14, "p").line(10, -10, 13, -11, "p").line(8, -7, 10, -8, "p");
    put(far, 0, tip);
    const near = layer().blob([[-13, -16 + puff], [-9, -18 + puff], [-3, -15], [1, -9], [-1, -4.6], [-7, -3.6], [-12, -7], [-13, -12]], (_, v) => (v > 0.84 ? "P" : "q")).line(-11, -14, -6, -13, "p").line(-10, -11, -4, -10, "p").line(-9, -8, -3, -7, "p");
    put(near, 0, tip);
    // 뾰족하게 들린 꽁지
    put(layer().poly([[-2, -6], [3, -6], [1, -1], [-4, 1], [-6, -2]], (u) => (u < 0.4 ? "P" : "q")), 0, tip);
    neck(scarf(layer, 2, 12, -15), 0, tip);
  },
});

/** 타조: 검고 복슬복슬한 몸통, 맨살의 긴 목과 굵고 긴 다리. 성큼성큼 달린다. */
const ostrich = bird({
  name: "타조",
  stride: 20,
  tall: 32,
  chest: true,
  spots: (v) => ({ top: [6, -29], mouth: v.back ? [7, -18] : [11, -17] }),
  front(pen, v) {
    const { layer, put, head, neck, lean: { ahead: dx, nod: dy } } = pen, { walking, q } = v;
    const up = walking ? (q % 10 < 5 ? 0 : 1) : 0;
    const nod = nodOf(v, up);
    const peck = walking && q % 10 < 5 ? 1 : 0;
    shanks(pen, v, [[0, 0, 10, true], [-6, 1, 0, false]], 11, "s", "d", { w: 2, toe: 4, knee: 1 });
    put(layer().blob([[-9, -12], [-14, -11], [-15, -16], [-13, -20], [-8, -17]], (_, v) => (v > 0.6 ? "P" : "q")), 0, up);
    // 몸통보다 가는 맨살의 목
    put(layer().line(3, -14, 5, -18, "s", 3).line(5, -18, 5 + peck + dx, -25 + dy, "s", 3).line(5, -17, 5 + peck + dx, -25 + dy, "d", 1), 0, up);
    put(layer().poly(shaggy(-4, -13, 9, 5.4, 1.06, 0.88), (u, v) => (u < 0.26 || v > 0.76 ? "i" : v < 0.3 ? "m" : "I")).line(-7, -14, -4, -13, "m").line(-1, -14, 2, -15, "m"), 0, up);
    put(layer().blob([[-9, -9], [-5, -12], [-1, -10], [-4, -7.4], [-8, -7.4]], "q"), 0, up);
    neck(scarf(layer, 1, 10, -18), 0, up);
    const d = layer().line(4, -31, 3, -31, "L").line(7, -31, 7, -31, "L").line(10, -30, 10, -31, "L");
    d.blob([[1, -26.4], [3, -29.4], [6.6, -30.4], [10.2, -29.4], [12, -26.4], [10, -23.2], [6.6, -22.4], [3, -23.2]], (u) => (u < 0.24 ? "d" : "s"));
    eyes(d, 3, 9, -28);
    d.rect(2, -29, 1, 1, "K").rect(11, -29, 1, 1, "K");
    head(d, peck, nod);
    head(layer().blob([[5, -24.4], [8, -25.4], [12.4, -24.4], [12.8, -23], [9, -21.8], [5, -22.2]], (_, v) => (v < 0.6 ? "y" : "G")), peck, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, lean: { ahead: dx, nod: dy } } = pen, { walking, q } = v;
    const up = walking ? (q % 10 < 5 ? 0 : 1) : 0, nod = nodOf(v, up), peck = walking && q % 10 < 5 ? 1 : 0;
    shanks(pen, v, [[2, 0, 10, true], [-5, 1, 0, false]], 11, "s", "d", { w: 2, toe: 4, knee: 1 });
    put(layer().line(4, -14, 6, -18, "s", 3).line(6, -18, 6 + peck + dx, -25 + dy, "s", 3).line(6, -17, 6 + peck + dx, -25 + dy, "d", 1), 0, up);
    head(layer().blob([[10, -26], [13, -25.6], [15, -24], [14, -22.6], [10, -22.6]], (_, v) => (v < 0.6 ? "y" : "G")), peck, nod);
    const d = layer().line(5, -31, 4, -31, "L").line(8, -31, 8, -31, "L").line(11, -30, 11, -31, "L");
    head(d.blob([[2, -26.4], [4, -29.4], [7.6, -30.4], [11.2, -29.4], [13, -26.4], [11, -23.2], [7.6, -22.4], [4, -23.2]], (u) => (u < 0.24 ? "d" : "s")), peck, nod);
    put(layer().poly(shaggy(-1, -13, 9.4, 6, 1.06, 0.88), (u, v) => (u < 0.26 || v > 0.76 ? "i" : v < 0.3 ? "m" : "I")).line(-5, -16, -2, -15, "m").line(2, -16, 5, -17, "m"), 0, up);
    // 양옆의 흰 날개깃과, 이쪽으로 늘어진 흰 꽁지깃
    put(layer().blob([[5, -13], [9, -12], [9, -8], [6, -7], [4, -9.6]], "q"), 0, up);
    put(layer().blob([[-10, -13], [-6, -13], [-5, -9], [-8, -7], [-11, -8]], "P"), 0, up);
    put(layer().blob([[-3, -14], [1, -14], [3, -9], [0, -6], [-2, -7.4], [-5, -6], [-5, -10]], (_, v) => (v > 0.66 ? "P" : "q")), 0, up);
    neck(scarf(layer, 2, 11, -19), 0, up);
  },
});

/** 비둘기: 잿빛의 통통한 가슴, 초록·보라로 빛나는 목, 날개의 검은 두 줄. 고개를 앞뒤로 까딱이며 걷는다. */
const pigeon = bird({
  name: "비둘기",
  stride: 12,
  tall: 26,
  chest: true,
  spots: (v) => ({ top: [4, -25], mouth: v.back ? [6, -11] : [11, -10] }),
  sniff: { nod: 5, ahead: 3 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = walking ? 0 : -(q % 2);
    const peck = walking ? [2, 2, 1, 0, -1, 1][q % 6] : 0;
    put(layer().poly([[-7, -9], [-14, -6], [-15.4, -2], [-13, -2], [-5, -5]], (u) => (u < 0.3 ? "t" : "T")), 0, up);
    shanks(pen, v, [[3, 1, 6, true], [-3, 2, 0, false]], 4, "z", "R");
    put(layer().blob([[-10, -8], [-5, -13], [3, -15], [10, -12], [11, -7], [6, -2.4], [-3, -2.4], [-9, -5]], (u, v) => (v > 0.78 || u < 0.2 ? "T" : "u")), 0, up);
    put(layer().blob([[-12, -7], [-7, -12], [0, -12], [2, -8], [-3, -4.4], [-10, -5]], (u) => (u > 0.2 && u < 0.34 || u > 0.5 && u < 0.64 ? "t" : "U")), 0, up);
    put(layer().blob([[0, -11], [1, -18], [5, -19], [9, -17], [11, -11], [6, -9]], (u, v) => (u < 0.45 ? "6" : v < 0.6 ? "x" : "V")), Math.min(peck, 1), up);
    neck(scarf(layer, 0, 11, -11), 0, nod + up);
    const d = layer().blob([[-2, -20], [0, -24], [4, -25.4], [9, -24], [11, -20], [9, -16], [5, -15], [0.6, -16]], tones("t", "T", "u"));
    for (const x of [0, 7]) d.rect(x, -22, 3, 3, "D").rect(x, -22, 2, 3, "K").rect(x + 1, -22, 1, 1, "e");
    head(d, peck, nod);
    head(layer().poly([[4, -18.6], [8, -18.6], [12, -16], [5, -15.4]], "I").rect(4, -19, 4, 2, "q"), peck, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? 0 : -(q % 2), peck = walking ? [2, 2, 1, 0, -1, 1][q % 6] : 0;
    shanks(pen, v, solesBack(v), 4, "z", "R");
    const at = v.act === "sniff" || v.act === "inspect" ? 2 : 0;
    put(layer().blob([[1, -11], [2, -18 + at], [6, -19 + at], [10, -17 + at], [11, -11], [6, -9]], (u, v) => (u < 0.45 ? "6" : v < 0.6 ? "x" : "V")), Math.min(peck, 1), up);
    head(layer().poly([[10, -20], [14.4, -17], [10, -16]], "I"), peck, nod);
    head(layer().blob([[-1, -20], [1, -24], [5, -25.4], [10, -24], [12, -20], [10, -16], [6, -15], [1.6, -16]], tones("t", "T", "u")), peck, nod);
    put(layer().blob([[-7, -7], [-4, -10], [4, -11.4], [10, -9], [9, -5], [3, -2.4], [-4, -2.4]], (u, v) => (v > 0.78 || u < 0.2 ? "T" : "u")), 0, up);
    // 검은 줄 둘이 있는 날개가 등에서 만난다
    for (const s of [1, -1]) put(layer().blob(sided(s, [[1, -9], [5, -10.6], [9, -7], [7, -2.6], [1, -2.6]]), (_, v) => ((v > 0.36 && v < 0.5) || (v > 0.66 && v < 0.8) ? "t" : s < 0 ? "u" : "U")), 0, up);
    put(layer().poly([[-3, -4.6], [1, -4], [-4, 2], [-9, 2.6], [-9, 0]], (_, v) => (v > 0.7 ? "t" : "T")), 0, up);
    neck(scarf(layer, -1, 11, -11.6, { sag: 3.6 }), 0, nod + up);
  },
});

/** 칠면조: 줄무늬 갈색 부채 꽁지, 커다란 몸통, 푸른 민머리와 부리 위로 늘어진 붉은 살. 육중하게 걷는다. */
const turkey = bird({
  name: "칠면조",
  stride: 12,
  tall: 28,
  spots: (v) => (v.back ? { top: [6, -26], mouth: [7, -13] } : { top: [1, -22], mouth: [9, -7] }),
  sniff: { nod: 4, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    // 머리 위까지 둥글게 솟은 부채
    put(turkeyFan(layer(), 0, -12, 15, walking ? (q % 12 < 6 ? 0.05 : -0.05) : 0), 0, up);
    shanks(pen, v, [[4, 1, 6, true], [-4, 2, 0, false]], 5, "z", "R", { toe: 4 });
    put(layer().blob([[-9, -7], [-6, -12], [0.5, -13.4], [7, -12], [10, -7], [6, -2.4], [0.5, -1.4], [-6, -2.4]], (u, v) => (u < 0.24 || v > 0.84 ? "l" : "L")).line(-3, -5, 0, -4, "r").line(3, -4, 6, -5, "r"), 0, up);
    for (const s of [-1, 1]) put(layer().blob(sided(s, [[7, -10], [11, -9], [11, -5], [8, -2.4], [6, -6]]), (_, v) => ((v > 0.4 && v < 0.6) || v > 0.8 ? "P" : "k")), 0, up);
    neck(scarf(layer, -6, 8, -11), 0, nod);
    // 파란 민머리를 부채가 후광처럼 두르고, 붉은 살은 길고 밝게 늘어진다
    const d = layer().blob([[-5, -17], [-3, -21.6], [1.5, -23.2], [6, -21.6], [8, -17], [6, -12.6], [1.5, -11.2], [-3, -12.6]], tones("O", "c", "c"));
    eyes(d, -3, 5, -19);
    head(d, 0, nod);
    head(layer().blob([[-1, -12.6], [4, -12.6], [5, -8], [3.8, -4.6], [2.6, -5.6], [0.6, -3.6], [-1.6, -6]], (u) => (u < 0.34 ? "R" : "z")), 0, nod);
    head(layer().poly([[-1, -16], [4, -16], [7.6, -13.4], [5, -12], [0, -12.4]], (_, v) => (v < 0.6 ? "y" : "G")), 0, nod);
    head(layer().line(2, -16, 5, -15, "z", 2).line(5, -15, 6, -10, "z", 2), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    shanks(pen, v, solesBack(v), 5, "z", "R", { toe: 4 });
    head(layer().poly([[10, -21], [14.4, -18.4], [10, -17.4]], "y"), 0, nod);
    head(layer().blob([[1, -21], [3, -25.4], [6.5, -27], [10, -25.4], [12, -21], [10, -16.6], [6.5, -15.4], [3, -16.6]], tones("O", "c", "c")), 0, nod);
    put(layer().blob([[-7, -7], [-2, -13], [6, -15], [12, -10], [8, -3], [0, -1.6]], tones("l", "L", "L")), 0, up);
    neck(scarf(layer, 1, 13, -16), 0, nod);
    // 볼 너머로 늘어진 붉은 살
    head(layer().blob([[11.6, -17.4], [13.4, -17], [14, -13], [13, -11], [12, -13]], "z"), 0, nod);
    // 부채가 이쪽으로 등을 보이고, 머리는 오른쪽 위로 비켜 있다
    put(turkeyFan(layer(), -4, -9, 12, walking ? (q % 12 < 6 ? 0.05 : -0.05) : 0), 0, up);
    put(layer().blob([[-9, -6], [-4, -9], [1, -6], [-1, -1.4], [-7, -1.4]], (u) => (u < 0.3 ? "l" : "L")), 0, up);
  },
});

export const FOWL = { duck, chick, rooster, peacock, flamingo, swan, ostrich, pigeon, turkey };
