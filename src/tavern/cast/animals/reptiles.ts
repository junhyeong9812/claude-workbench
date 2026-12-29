// 기어 다니는 동물. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Point } from "../dots";
import { type Limbs, low } from "../forms";
import { ball, eyes, feet, hop, type Knot, pawsBack, SCARF, scarf, side, tube } from "../limbs";
import type { View } from "../petparts";

/** 개구리: 납작하게 웅크린 몸, 머리 위로 솟은 두 눈, 넓은 입. 멀리 뛴다. */
const frog = low({
  name: "개구리",
  stride: 28,
  tall: 20,
  leap: 11,
  spots: { mouth: [7, -5] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, squat, x: ahead, y: sole, air } = hop(v, 9);
    const y = up + squat;
    if (air) for (const s of [0, 1]) put(layer().line(-6 + s * 5, -4, -10 + s * 5, 1, s ? "6" : "5", 3).rect(-13 + s * 5, 2, 4, 2, s ? "6" : "5"), 0, up);
    // 막 내려앉은 때는 뒷다리가 아직 몸 밑에 있다
    else if (ahead <= 1) {
      put(layer().blob([[-13, -3], [-11, -9], [-6, -8], [-4, -2], [-8, 0.6]], "5").rect(-13, 0, 8, 2, "5"), ahead, sole);
      put(layer().blob([[8, -7], [12, -8], [14, -3], [10, 0.4], [7, -2]], "6").rect(8, 0, 6, 2, "6"), ahead, sole);
    }
    put(layer().rect(-3 + ahead, -3, 3, 5, "6").rect(4 + ahead, -3, 3, 5, "6"), 0, sole);
    put(layer().blob([[-9, -8], [0, -11], [9, -8], [9, -3], [4, -1], [-4, -1], [-9, -3]], "6").blob([[-4, -8], [6, -8], [6, -2], [1, -1], [-4, -2]], "q", true), 0, y);
    neck(layer().blob([[-7, -8], [9, -8], [8, -4], [1, -2.4], [-6, -4]], SCARF), 0, y);
    const d = layer();
    const puff = walking ? 0 : q % 2;
    for (const x of [-7, 5]) d.blob([[x - 1.4, -15], [x, -19.4], [x + 4, -19.4], [x + 5.4, -15], [x + 2, -13]], x < 0 ? "6" : "7");
    d.blob([[-11, -11], [-7, -15.4], [1, -16], [9, -15.4], [13, -11], [9, -7], [1, -5.8 + puff * 0.6], [-7, -7]], (u, v) => (v > 0.66 ? "7" : u < 0.2 ? "5" : u > 0.5 && v < 0.4 ? "7" : "6"));
    for (const x of [-6, 6]) d.rect(x, -18, 3, 3, "K").rect(x + 1, -18, 1, 1, "e");
    d.rect(-7, -10, 17, 1, "5").rect(-8, -11, 1, 1, "5").rect(10, -11, 1, 1, "5").rect(-8, -13, 2, 1, "z").rect(9, -13, 2, 1, "z");
    head(d, 0, y);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const { up, squat, x: ahead, y: sole, air } = hop(v, 9);
    const y = up + squat;
    put(layer().line(6, -9, 9 + ahead, -6, "6", 3).rect(9 + ahead, -7, 3, 5, "6").line(-6, -8, -9 + ahead, -5, "5", 3).rect(-9 + ahead, -6, 3, 4, "5"), 0, sole);
    const d = layer();
    for (const x of [-6, 6]) d.blob([[x - 1.4, -16], [x, -20.4], [x + 4, -20.4], [x + 5.4, -16], [x + 2, -14]], x < 0 ? "6" : "7");
    d.blob([[-10, -12], [-6, -16.4], [2, -17], [10, -16.4], [14, -12], [10, -8], [2, -7], [-6, -8]], (u, v) => (u < 0.2 ? "5" : u > 0.5 && v < 0.4 ? "7" : "6"));
    // 옆으로 돌아간 눈과 넓은 입의 끝
    d.rect(11, -19, 1, 3, "K").rect(11, -12, 3, 1, "5");
    head(d, 0, y);
    const b = layer().blob([[-10, -4], [-8, -8.6], [0, -10], [8, -8.6], [10, -4], [5, -0.4], [-5, -0.4]], (u) => (u < 0.2 ? "5" : "6"));
    b.line(-3, -9, -5, -2, "7", 2).line(4, -9, 5, -2, "7", 2);
    // 막 내려앉은 때 배가 발보다 아래로 내려오지 않게 한다
    put(b, 0, air ? y : Math.min(y, sole));
    neck(scarf(layer, -8, 12, -11), 0, y);
    // 접은 뒷다리가 이쪽으로 온다. 뜬 동안에는 뒤로 뻗는다
    if (air) for (const s of [0, 1]) put(layer().line(-6 + s * 8, -4, -10 + s * 7, 2, s ? "6" : "5", 4).rect(-13 + s * 7, 3, 5, 2, s ? "6" : "5"), 0, up);
    else for (const s of [0, 1]) put(layer().blob([[-13 + s * 17, -2], [-11 + s * 16, -8], [-6 + s * 15, -8], [-4 + s * 17, -2], [-8 + s * 16, 0.6]], s ? "6" : "5").rect(-13 + s * 18, 0, 8, 2, s ? "7" : "6"), ahead, sole);
  },
});

/** 등딱지의 가운데 무늬. 마지막 점은 첫 점과 같다. */
function scute(d: Dots, seams: Point[]) {
  d.poly(seams.slice(0, 6), (_, v) => (v < 0.5 ? "0" : "9"), true);
  seams.slice(1).forEach(([x, y], n) => d.line(...seams[n], x, y, "8", 1));
}

/** 거북이: 등딱지가 몸의 거의 전부다. 목을 빼고 느릿느릿 기어간다. */
const turtle = low({
  name: "거북이",
  stride: 16,
  tall: 20,
  spots: (v) => ({ saddle: v.back ? [-1, -15] : [-4, -15], mouth: v.back ? [7, -3] : [9, -3] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const stretch = walking ? (q % 16 < 8 ? 1 : 0) : 0;
    const nod = walking ? 0 : -(q % 2);
    put(layer().poly([[-12, -4], [-15, -2], [-11, -1]], "w"));
    feet(pen, v, [[4, 0, 8, true], [-7, -1, 0, true], [0, 2, 0, false], [-10, 1, 8, false]], 4, 6, "w", "N");
    put(layer().rect(4, -9, 6, 6, "w"), stretch);
    const d = layer().blob([[-13, -4], [-12, -10], [-7, -15], [-2, -16], [3, -14.6], [6, -9], [6, -4], [-3, -2.6]], (u, v) => (v > 0.84 ? "q" : u < 0.22 ? "8" : "9"));
    // 등딱지의 무늬 셋
    scute(d, [[-5, -13], [0, -13], [2, -9], [0, -5], [-5, -5], [-7, -9], [-5, -13]]);
    d.line(-7, -9, -11, -9, "8", 1).line(2, -9, 5, -9, "8", 1);
    put(d, 0, walking && q % 8 < 4 ? -1 : 0);
    const h = layer().blob([[3, -13], [5, -18], [9, -19.4], [12.6, -17.6], [14, -13], [12.6, -9.6], [8, -8.6], [4, -10]], (u, v) => (v > 0.68 ? "7" : u < 0.24 ? "N" : "w"));
    eyes(h, 5, 10, -16);
    h.rect(9, -12, 3, 1, "N").rect(5, -12, 1, 1, "z").rect(12, -13, 1, 1, "z");
    head(h, stretch, nod);
    neck(layer().blob([[3, -9], [11, -9], [11, -7], [7, -5.4], [3, -7]], SCARF), stretch);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const stretch = walking && q % 16 < 8 ? 1 : 0, nod = walking ? 0 : -(q % 2);
    feet(pen, v, pawsBack(v), 4, 5, "w", "N");
    head(layer().rect(4, -12, 6, 6, "w").blob([[3, -14], [5, -19], [9, -20.4], [12.6, -18.6], [14, -14], [12.6, -10.6], [8, -9.6], [4, -11]], (u, v) => (v > 0.68 ? "7" : u < 0.24 ? "N" : "w")), stretch, nod);
    neck(scarf(layer, 2, 12, -11), stretch);
    const d = layer().blob([[-12, -4], [-11, -10], [-6, -15], [0, -16.4], [5, -14.6], [9, -9], [8, -4], [-2, -1.6]], (u, v) => (v > 0.84 ? "q" : u < 0.22 ? "8" : "9"));
    // 등딱지의 무늬
    scute(d, [[-4, -13], [1, -13], [4, -9], [1, -5], [-4, -5], [-7, -9], [-4, -13]]);
    d.line(-7, -9, -10, -9, "8", 1).line(4, -9, 7, -9, "8", 1);
    put(d, 0, walking && q % 8 < 4 ? -1 : 0);
    put(layer().poly([[-7, -3], [-11, -1], [-6, 0]], "w"));
  },
});

/** 도마뱀: 낮은 몸과 몸보다 긴 S자 꼬리, 벌린 발. */
const lizard = low({
  name: "도마뱀",
  stride: 12,
  tall: 23,
  spots: { top: [5, -17], mouth: [7, -5] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const sway = walking ? Math.sin((q / 12) * Math.PI * 2) * 1.6 : (q % 2) * 0.8;
    const nod = walking ? 0 : -(q % 2);
    put(tube(layer(), [[-4, -5, 2.8], [-10, -3.4, 2.3], [-13, -8, 1.9], [-9.6 + sway, -13, 1.5], [-12 + sway, -18, 1.1], [-9 + sway, -21, 0.7]], (t, lit) => (Math.floor(t * 13) % 3 === 2 ? "N" : lit > 0.2 ? "X" : "w")));
    feet(pen, v, [[7, 0, 6, true], [-3, -1, 0, true]], 3, 3, "N", "N");
    put(layer().blob([[-9, -5], [-4, -9.4], [4, -9.4], [8, -6], [4, -1.6], [-6, -1.6]], (_, v) => (v > 0.68 ? "q" : v < 0.4 ? "X" : "w")).rect(-6, -8, 3, 1, "N").rect(-1, -8, 3, 1, "N"));
    feet(pen, v, [[2, 2, 0, false], [-9, 1, 6, false]], 4, 4, "w", "N", "X");
    neck(layer().blob([[-1, -8.6], [9, -8.6], [9, -6], [4, -4], [-1, -6]], SCARF), 0, nod);
    const d = layer().blob([[-1, -12], [1, -16.6], [6, -18], [11, -15.6], [14.4, -11], [12, -8], [6, -7], [1, -8]], (u, v) => (v > 0.76 ? "q" : u < 0.22 ? "w" : "X"));
    d.rect(3, -10, 10, 1, "N").rect(4, -18, 1, 2, "N").rect(6, -18, 1, 2, "N").rect(13, -12, 1, 1, "N");
    eyes(d, 3, 9, -15);
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const sway = walking ? Math.sin((q / 12) * Math.PI * 2) * 1.6 : (q % 2) * 0.8;
    const nod = walking ? 0 : -(q % 2);
    feet(pen, v, [[6, -5, 6, true], [-6, -2, 0, true], [9, -2, 0, false], [-2, 1, 6, false]], 4, 4, "w", "N", "X");
    const d = layer().blob([[0, -13], [2, -17.6], [6, -19], [11, -16.6], [14.4, -12], [12, -9], [6, -8], [2, -9]], (u) => (u < 0.22 ? "w" : "X"));
    d.rect(4, -19, 2, 1, "N").rect(5, -18, 2, 3, "N").rect(4, -14, 2, 2, "N").rect(8, -17, 1, 2, "N").rect(12, -12, 3, 1, "N");
    head(d, 0, nod);
    neck(scarf(layer, -1, 12, -11), 0, nod);
    const b = layer().blob([[-9, -4], [-5, -8.6], [4, -10], [9, -7], [6, -2.4], [-4, -0.8]], (_, v) => (v < 0.45 ? "X" : "w"));
    for (const [x, y] of [[4, -9], [0, -8], [-4, -7]]) b.rect(x, y, 2, 4, "N");
    put(b);
    // 몸보다 긴 꼬리가 이쪽으로 굽는다
    put(tube(layer(), [[-3, -4, 3], [-9, -1.6, 2.5], [-13, -6, 2], [-9.6 + sway, -11.6, 1.6], [-12 + sway, -17, 1.1], [-9 + sway, -20, 0.7]], (t, lit) => (Math.floor(t * 13) % 3 === 2 ? "N" : lit > 0.2 ? "X" : "w")));
  },
});

/** 안으로 감기는 소용돌이. from: 바깥 끝의 각도, turn: 점마다 도는 각도(음수면 반대로), shrink: 점마다 줄어드는 px. */
const coil = (x: number, y: number, from: number, turn: number, r: number, shrink: number, n: number, w: (i: number) => number) =>
  Array.from({ length: n }, (_, i): Knot => [x + Math.cos(from + i * turn) * (r - i * shrink), y + Math.sin(from + i * turn) * (r - i * shrink), w(i)]);

/** 카멜레온: 투구 같은 머리, 튀어나온 고리 눈, 돌돌 말린 꼬리. 몸의 색이 띠마다 다르다. */
const chameleon = low({
  name: "카멜레온",
  stride: 16,
  tall: 29,
  spots: { top: [2, -25], mouth: [7, -7] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const rock = walking ? (q % 16 < 8 ? 0 : 1) : 0;
    const nod = walking ? 0 : -(q % 2);
    const curl = coil(-8, -9.6, 0.9, 0.76, 6.4, 0.46, 13, (i) => 1.45 - i * 0.03);
    put(tube(layer(), [[1, -6, 2.2], ...curl], (t) => ["6", "6", "7", "y", "D", "z", "z"][Math.floor(t * 6.9)]), rock);
    feet(pen, v, [[5, 0, 8, true], [-1, -1, 0, true]], 2, 6, "5", "5");
    put(layer().blob([[-2, -7], [-2, -13], [1, -16.4], [5, -14], [8, -9], [6, -4.4], [0, -4]], (u, v) => (v > 0.8 ? "7" : (u * 7 + v * 1.4) % 2.6 < 0.9 ? "y" : u < 0.3 ? "5" : "6")), rock);
    feet(pen, v, [[4, 2, 0, false], [-3, 1, 8, false]], 3, 7, "6", "5", "7");
    neck(layer().blob([[-1, -12], [10, -11], [10, -8], [4, -5], [-2, -8]], SCARF), rock, nod);
    const d = layer().poly([[-1, -13], [-3, -27], [2, -26], [9, -20], [9, -13]], (u) => (u < 0.3 ? "5" : "6"));
    d.blob([[-1, -15], [2, -21], [8, -21], [12, -17], [14.4, -13.6], [11, -11], [4, -10.4]], (u, v) => (v > 0.76 ? "X" : u < 0.24 ? "6" : "7"));
    d.line(-2, -26, 0, -16, "y").rect(4, -12, 9, 1, "5");
    ball(d, 5.5, -17.5, 3.6, 3.6, "D");
    ball(d, 5.5, -17.5, 2.6, 2.6, "y");
    d.rect(5, -19, 2, 3, "K").rect(6, -19, 1, 1, "e");
    d.rect(11, -20, 3, 4, "D").rect(12, -19, 2, 2, "K").rect(13, -19, 1, 1, "e");
    head(d, rock, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const rock = walking ? (q % 16 < 8 ? 0 : 1) : 0, nod = walking ? 0 : -(q % 2);
    feet(pen, v, pawsBack(v), 3, 6, "6", "5", "7");
    const d = layer().rect(11, -20, 3, 4, "D").rect(13, -19, 1, 2, "K");
    d.poly([[-1, -13], [-3, -27], [2, -26], [9, -20], [9, -13]], (u) => (u < 0.3 ? "5" : "6"));
    d.blob([[-1, -15], [2, -21], [8, -21], [12, -17], [14.4, -13.6], [11, -11], [4, -10.4]], (u) => (u < 0.24 ? "5" : u > 0.6 ? "7" : "6"));
    // 투구의 모서리가 뒤통수를 가른다
    d.line(-2, -26, 2, -14, "y").line(1, -25, 7, -19, "7");
    head(d, rock, nod);
    neck(scarf(layer, -3, 11, -13), rock, nod);
    put(layer().blob([[-6, -5], [-5, -11], [0, -12.6], [6, -11], [8, -7], [5, -2.6], [-3, -2]], (u, v) => ((u * 7 + v * 1.4) % 2.6 < 0.9 ? "y" : u < 0.3 ? "5" : "6")), rock);
    // 돌돌 말린 꼬리가 맨 앞에 온다
    const curl = coil(-7.4, -7.4, 0.9, 0.76, 6.4, 0.46, 13, (i) => 1.45 - i * 0.03);
    put(tube(layer(), [[3, -4, 2.2], ...curl], (t) => ["6", "6", "7", "y", "D", "z", "z"][Math.floor(t * 6.9)]), rock);
  },
});

/** 악어: 몸만큼 긴 주둥이와 이빨, 등과 꼬리의 톱니. 낮게 긴다. */
const crocodile = low({
  name: "악어",
  stride: 16,
  tall: 23,
  spots: (v) => ({ saddle: v.back ? [-5, -8] : [-8, -10], mouth: [9, -4] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const wag = walking ? Math.sin((q / 16) * Math.PI * 2) : 0;
    const nod = walking ? (q % 16 < 8 ? 0 : -1) : -(q % 2);
    const spikes = layer();
    for (const [x, y] of [[-11, -9], [-8, -9], [-5, -11]]) spikes.poly([[x - 1.6, y + 3], [x, y - 1.6], [x + 2, y + 3]], "w");
    put(tube(layer(), [[-3, -6, 4], [-9, -4, 3], [-12.4, -6, 2], [-13, -11 + wag, 0.9]], (t, lit) => (Math.floor(t * 9) % 3 === 2 ? "n" : lit > 0.3 ? "N" : "n")));
    feet(pen, v, [[4, 0, 8, true], [-6, -1, 0, true]], 3, 4, "n", "n");
    put(layer().blob([[-9, -5], [-5, -10.6], [3, -11], [7, -7], [4, -1.6], [-6, -1.6]], (u, v) => (v > 0.7 ? "X" : u > 0.4 && v < 0.4 ? "w" : "N")));
    put(spikes);
    feet(pen, v, [[0, 2, 0, false], [-10, 1, 8, false]], 4, 5, "N", "n");
    neck(layer().blob([[-6, -9], [5, -8], [8, -5], [2, -2], [-6, -4.6]], SCARF), 0, nod);
    const d = layer();
    // 아래턱, 이빨, 위턱
    d.blob([[-3, -10], [5, -9], [13, -9.6], [14, -7.6], [10, -5.6], [1, -5.6]], "X");
    d.blob([[-5, -12], [-4, -17], [1, -18.4], [5, -16], [8, -13.6], [12, -14.4], [14, -12.6], [13.6, -9.4], [5, -9], [-3, -9]], (u, v) => (u < 0.18 ? "n" : v < 0.5 && u > 0.35 ? "w" : "N"));
    for (const x of [3, 6, 9, 12]) d.rect(x, -9, 2, 1, "q").rect(x, -8, 1, 1, "q");
    d.rect(12, -14, 1, 1, "K").rect(-1, -10, 3, 1, "n");
    for (const x of [-4, 2]) d.rect(x, -21, 4, 5, x < 0 ? "N" : "w").rect(x + 1, -20, 2, 3, "K").rect(x + 2, -20, 1, 1, "e");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const wag = walking ? Math.sin((q / 16) * Math.PI * 2) : 0;
    const nod = walking ? (q % 16 < 8 ? 0 : -1) : -(q % 2);
    feet(pen, v, [[4, -5, 8, true], [-8, -2, 0, true], [8, -2, 0, false], [-2, 1, 8, false]], 4, 5, "N", "n");
    const d = layer();
    for (const x of [-3, 3]) d.blob([[x - 1, -17], [x, -21.4], [x + 3, -21.4], [x + 4, -17]], x < 0 ? "N" : "w");
    // 멀어지는 긴 주둥이와 옆으로 비어져 나온 이빨
    d.blob([[-4, -13], [-3, -17.6], [1, -19], [5, -18], [9, -18], [13, -19], [15, -17], [14, -13.6], [8, -11], [0, -9.6]], (u, v) => (u < 0.18 ? "n" : v < 0.5 && u > 0.35 ? "w" : "N"));
    for (const [x, y] of [[8, -11], [11, -12], [13, -13]]) d.rect(x, y, 1, 2, "q");
    d.rect(12, -19, 1, 1, "n");
    head(d, 0, nod);
    neck(scarf(layer, -7, 9, -11), 0, nod);
    put(layer().blob([[-9, -4], [-6, -8.6], [2, -10], [8, -7], [6, -2.4], [-4, -0.6]], (u, v) => (u < 0.2 || v > 0.8 ? "n" : "N")));
    put(tube(layer(), [[-1, -4.6, 3.8], [-8, -2, 3], [-13, -4.6, 2.1], [-13, -11 + wag, 0.9]], (t, lit) => (Math.floor(t * 9) % 3 === 2 ? "n" : lit > -0.4 ? "N" : "n")));
    // 등에서 꼬리까지 두 줄로 선 톱니
    const spikes = layer();
    for (const [x, y] of [[4, -9], [0, -8], [-4, -6], [-8, -4], [3, -5], [-1, -4], [-5, -2]]) spikes.poly([[x - 1.6, y + 2], [x, y - 2], [x + 2, y + 2]], "w");
    put(spikes);
  },
});

/** 기어가는 뱀의 몸. 물결은 땅에 새긴 길을 따라간다: 한 파장이 한 바퀴의 px. */
function slither(q: number): Knot[] {
  const wave = Array.from({ length: 7 }, (_, i): Knot => {
    const x = -13.4 + i * 2.8;
    return [x, -2.4 + Math.sin(((x + q) / 16) * Math.PI * 2) * 2.8, 0.9 + Math.min(i, 3) * 0.45];
  });
  return [...wave, [7, -6, 2.8], [5, -12, 2.6]];
}

/** 뱀: 똬리를 틀고 고개를 든다. 갈 때는 몸을 풀어 물결을 그리며 미끄러진다. */
const snake = low({
  name: "뱀",
  stride: 16,
  tall: 27,
  spots: (v) => ({ mouth: [v.back ? 3 : 6, -11] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const nod = walking ? 0 : -(q % 2);
    const skin = (n: number) => (t: number, lit: number) => (lit < -0.62 ? "q" : (t * n) % 1 < 0.34 ? "B" : lit > -0.1 ? "D" : "C");
    let [hx, hy] = [0, 0];
    if (walking) {
      put(tube(layer(), slither(q), skin(7)));
      [hx, hy] = [4, 5];
    } else {
      put(tube(layer(), [[6, -1, 2], [11, -1.4, 1.4], [14, -4.4, 0.8]], skin(2)));
      put(tube(layer(), [[-9, -2.4, 3], [0, -1.6, 3.2], [9, -2.6, 3]], skin(5)));
      put(tube(layer(), [[-6.4, -7, 2.8], [0, -6, 3], [7, -7, 2.8]], skin(4)));
      head(tube(layer(), [[-2, -10, 2.8], [-1, -14, 2.6], [1, -17, 2.6]], skin(3)), 0, nod);
    }
    neck(layer().blob([[-4, -15], [5, -15], [5, -12], [1, -10.4], [-4, -12]], SCARF), hx, hy + nod);
    if (q % 8 < 5 || !walking) head(layer().line(5, -16, 8, -14, "z").line(8, -14, 9, -15, "z").line(8, -13, 9, -12, "z"), hx, hy + nod);
    const d = layer().blob([[-7, -19], [-4, -24], [1, -25], [7, -23], [9.4, -18.6], [6, -15], [1, -14.4], [-4, -15.4]], (u, v) => (v > 0.76 ? "q" : u < 0.2 ? "C" : "D"));
    d.poly([[-2, -25], [4, -25], [2, -21], [0, -21]], "A", true).rect(-2, -17, 9, 1, "B");
    eyes(d, -3, 5, -21);
    head(d, hx, hy + nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const nod = walking ? 0 : -(q % 2);
    // 등에는 짙은 마름모가 이어진다
    const skin = (n: number) => (t: number, lit: number) => { const k = (t * n) % 1; return Math.abs(lit) < 0.5 && k > 0.3 && k < 0.8 ? "A" : k < 0.14 ? "B" : lit > -0.1 ? "D" : "C"; };
    const [hx, hy] = walking ? [4, 5] : [0, 0];
    if (walking) {
      put(tube(layer(), slither(q), skin(7)));
    } else head(tube(layer(), [[-2, -8, 2.8], [-1, -14, 2.6], [1, -17, 2.6]], skin(3)), 0, nod);
    if (q % 8 < 5 || !walking) head(layer().line(8, -18, 11, -20, "z").line(11, -20, 12, -22, "z").line(11, -19, 13, -19, "z"), hx, hy + nod);
    const d = layer().blob([[-6, -19], [-3, -24], [2, -25], [7, -23.6], [10, -19.6], [6, -15], [1, -14.4], [-4, -15.4]], (u) => (u < 0.2 ? "C" : "D"));
    d.poly([[-1, -25], [5, -25], [4, -21], [1.6, -17], [-0.6, -21]], "A", true);
    head(d, hx, hy + nod);
    neck(scarf(layer, -5, 7, -16), hx, hy + nod);
    if (walking) return;
    put(tube(layer(), [[-7.4, -6.6, 2.8], [0, -8, 3], [7, -6.6, 2.8]], skin(4)));
    put(tube(layer(), [[-10, -2.6, 3], [0, -2, 3.4], [9, -2.4, 3]], skin(5)));
    // 똬리에서 빠져나온 꼬리 끝
    put(tube(layer(), [[-6, 0, 2], [-11, 0.4, 1.5], [-14, -3, 0.8]], skin(2)));
  },
});

/** 아홀로틀의 깃털 아가미 여섯. 앞뒤가 같다. */
function gills({ layer, head }: Limbs, { walking, q }: View, nod: number) {
  const wave = walking ? (q % 6 < 3 ? 1 : 0) : q % 2;
  for (const s of [-1, 1]) {
    const gill = layer();
    for (const [x0, y0, x1, y1] of [[6, -17, 9, -24], [8, -15, 13, -20], [9, -12, 13.4, -13]] as const)
      tube(gill, [[side(s, x0), y0, 1.6], [side(s, (x0 + x1) / 2 + 0.6), (y0 + y1) / 2, 1.5], [side(s, x1), y1 + wave, 1]], (t, lit) => (Math.floor(t * 8) % 2 && lit < 0 ? "R" : "z"));
    head(gill, 0, nod);
  }
}

/** 아홀로틀: 넓적한 분홍 머리 양쪽의 깃털 아가미 여섯, 작은 눈과 큰 웃음. */
const axolotl = low({
  name: "아홀로틀",
  stride: 12,
  tall: 26,
  spots: { top: [0, -18], mouth: [6, -4] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const wag = walking ? Math.sin((q / 12) * Math.PI * 2) * 1.6 : 0;
    const nod = walking ? (q % 6 < 3 ? -1 : 0) : -(q % 2);
    put(layer().blob([[-4, -8], [-9, -11 + wag], [-14, -9 + wag], [-13, -4 + wag], [-8, -1.6], [-3, -2]], "x").blob([[-3, -7], [-8, -7.6 + wag / 2], [-12, -6.6 + wag], [-8, -4], [-3, -3]], "E", true));
    feet(pen, v, [[5, 0, 6, true], [-5, -1, 0, true]], 3, 4, "x", "x");
    put(layer().blob([[-7, -7], [0, -10], [7, -8], [8, -4], [4, -1.4], [-5, -1.4]], (_, v) => (v > 0.6 ? "q" : "E")));
    feet(pen, v, [[2, 2, 0, false], [-7, 1, 6, false]], 3, 4, "E", "x");
    neck(layer().blob([[-6, -8], [8, -8], [7, -4.6], [1, -3], [-5, -4.6]], SCARF), 0, nod);
    gills(pen, v, nod);
    const d = layer().blob([[-10, -12], [-7, -17.4], [0.5, -19], [8, -17.4], [11, -12], [7, -7.6], [0.5, -6.6], [-6, -7.6]], (u, v) => (v > 0.8 || u < 0.14 ? "x" : "E"));
    for (const x of [-6, 5]) d.rect(x, -14, 2, 3, "K").rect(x + 1, -14, 1, 1, "e");
    d.rect(-7, -10, 2, 1, "z").rect(7, -10, 2, 1, "z").rect(-2, -10, 1, 1, "V").rect(-1, -9, 4, 1, "V").rect(3, -10, 1, 1, "V");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const wag = walking ? Math.sin((q / 12) * Math.PI * 2) * 1.6 : 0;
    const nod = walking ? (q % 6 < 3 ? -1 : 0) : -(q % 2);
    feet(pen, v, [[5, -5, 6, true], [-6, -2, 0, true], [8, -2, 0, false], [-1, 1, 6, false]], 3, 4, "E", "x");
    gills(pen, v, nod);
    head(layer().blob([[-10, -13], [-7, -17.8], [0.5, -19.4], [8, -17.8], [11, -13], [7, -8.6], [0.5, -7.6], [-6, -8.6]], (u) => (u < 0.18 ? "x" : "E")), 0, nod);
    neck(scarf(layer, -7, 9, -11), 0, nod);
    put(layer().blob([[-8, -4], [-6, -8.4], [1, -9.6], [7, -8], [8, -4], [3, -1], [-4, -0.6]], (u) => (u < 0.2 ? "x" : "E")));
    // 등에서 이어지는 지느러미가 넓은 꼬리를 두른다
    put(tube(layer().blob([[4, -8], [-3, -7.6], [-9, -9 + wag], [-14, -12 + wag], [-14, -6 + wag], [-9, -0.6], [-1, -1], [4, -4]], "x"), [[4, -6, 2], [-3, -4.4, 1.9], [-9, -5 + wag / 2, 1.3], [-12, -8 + wag, 0.7]], "E"));
  },
});

/** 달팽이: 몸보다 큰 소용돌이 집, 긴 눈자루. 몸을 늘였다 줄이며 미끄러진다. */
const snail = low({
  name: "달팽이",
  stride: 8,
  tall: 27,
  spots: (v) => ({ saddle: [v.back ? -2 : -4, -20], mouth: [v.back ? 7 : 9, -6] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const reach = walking ? (q % 8 < 4 ? 1 : 0) : 0;
    const nod = walking ? 0 : -(q % 2);
    put(layer().poly([[-14 + (walking ? 1 - reach : 0), 1], [-9, -4], [4, -5], [12, -5], [13 + reach, 1]], (_, v) => (v > 0.62 ? "P" : "q")));
    const shell = layer();
    ball(shell, -3.5, -11.5, 9.6, 9.6, (u, v) => (u < 0.2 || v > 0.85 ? "8" : u > 0.45 && v < 0.5 ? "0" : "9"));
    const turns = coil(-3.5, -11.5, 0.9, -0.78, 7.6, 0.56, 14, () => 0.75);
    tube(shell, turns, "8");
    put(shell, 0, walking && q % 8 < 4 ? -1 : 0);
    for (const [x, lean] of [[5, -1], [11, 0]]) head(layer().line(x, -13, x + lean, -21, "P", 2).blob([[x + lean - 1.6, -22.5], [x + lean + 1, -25.4], [x + lean + 3.4, -22.5], [x + lean + 1, -19.4]], "q").rect(x + lean, -24, 2, 3, "K").rect(x + lean + 1, -24, 1, 1, "e"), reach, nod);
    head(layer().blob([[4, -5], [4, -12], [7, -15.4], [10, -15.4], [13, -12], [13, -5]], (u) => (u < 0.2 ? "P" : "q")).rect(7, -12, 1, 1, "8").rect(8, -11, 3, 1, "8").rect(11, -12, 1, 1, "8").rect(5, -11, 1, 1, "z"), reach, nod);
    neck(layer().blob([[4, -7], [13, -7], [13, -4.4], [9, -2.6], [4, -4.4]], SCARF), reach);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const reach = walking ? (q % 8 < 4 ? 1 : 0) : 0, nod = walking ? 0 : -(q % 2);
    put(layer().poly([[-13 + (walking ? 1 - reach : 0), 2], [-9, -4], [6, -7], [13, -6], [12 + reach, -2], [0, 2]], (_, v) => (v > 0.7 ? "P" : "q")));
    for (const [x, lean] of [[5, -1], [11, 0]]) head(layer().line(x, -13, x + lean, -21, "P", 2).blob([[x + lean - 1.6, -22.5], [x + lean + 1, -25.4], [x + lean + 3.4, -22.5], [x + lean + 1, -19.4]], "q"), reach, nod);
    head(layer().blob([[4, -5], [4, -13], [7, -16.4], [10, -16.4], [13.6, -13], [13, -5]], (u) => (u < 0.2 ? "P" : "q")), reach, nod);
    neck(scarf(layer, 3, 13, -9), reach);
    // 집이 몸을 거의 다 가린다. 소용돌이는 앞모습과 반대로 돈다
    const shell = layer();
    ball(shell, -2, -11, 9.6, 9.8, (u, v) => (u < 0.2 || v > 0.85 ? "8" : u > 0.45 && v < 0.5 ? "0" : "9"));
    tube(shell, coil(-2, -11, 2.2, 0.78, 7.6, 0.56, 14, () => 0.75), "8");
    put(shell, 0, walking && q % 8 < 4 ? -1 : 0);
  },
});

export const REPTILES = { frog, turtle, lizard, chameleon, crocodile, snake, axolotl, snail };
