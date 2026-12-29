// 벌레와, 벌레를 먹는 두더지와 박쥐. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Point } from "../dots";
import { afloat, bird, type Limbs, low, stout } from "../forms";
import { ball, beatOf, bob, crawl, eyes, feet, float, type Leg, nodOf, riseOf, SCARF, scarf, side, sided, solesBack, tones, tube } from "../limbs";
import type { View } from "../petparts";

/** 꿀벌: 노랑과 검정 줄무늬의 통통한 배, 작은 날개. 붕붕 떠서 간다. */
const bee = afloat({
  name: "꿀벌",
  stride: 16,
  tall: 28,
  leap: 7,
  spots: (v) => ({ top: [v.back ? 7 : 6, -20], mouth: [8, -4] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = float(v, 6);
    const nod = nodOf(v, up);
    const beat = walking && q % 4 < 2 ? 5 : 0;
    put(layer().blob([[0, -11], [1, -17], [5, -23 + beat], [9, -23 + beat], [8, -16]], "c"), -8, up);
    if (!walking) for (const x of [-6, -1, 4]) put(layer().rect(x, -3, 2, 4, "I"));
    else for (const x of [-5, 0, 4]) put(layer().rect(x, -3, 1, 3, "I"), 0, up);
    put(layer().poly([[-15, -5.4], [-10, -8.4], [-10, -3]], "I"), 0, up);
    put(layer().blob([[-13, -7], [-9, -12.4], [-2, -13.6], [4, -11], [5, -5], [0, -1.4], [-8, -2]], (u, v) => (Math.floor(u * 5.2) % 2 ? "i" : v < 0.45 ? "y" : "G")), 0, up);
    put(layer().blob([[-4, -11], [-9, -15], [-12, -22 + beat], [-7, -25 + beat], [-2, -20], [-1, -12]], (_, v) => (v < 0.35 ? "e" : "c")), 0, up);
    neck(layer().blob([[-1, -9], [10, -9], [10, -6], [5, -4.4], [-1, -6]], SCARF), 0, up);
    head(layer().line(4, -20, 2, -25, "I").rect(1, -26, 2, 2, "I").line(9, -20, 11, -25, "I").rect(11, -26, 2, 2, "I"), 0, nod);
    const d = layer().blob([[-2, -14], [1, -19.4], [6, -21], [11, -19.4], [14, -14], [11, -9], [6, -7.8], [1, -9]], (u) => (u < 0.2 ? "G" : "y"));
    eyes(d, 2, 9, -16, 4);
    d.rect(0, -12, 2, 1, "D").rect(11, -12, 2, 1, "D").rect(5, -11, 3, 1, "8");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = float(v, 6), nod = nodOf(v, up);
    const beat = walking && q % 4 < 2 ? 5 : 0;
    for (const x of [-3, 2, 7]) put(layer().rect(x, -4, walking ? 1 : 2, walking ? 3 : 4, "I"), 0, up);
    head(layer().line(5, -21, 3, -26, "I").rect(2, -27, 2, 2, "I").line(10, -21, 12, -26, "I").rect(12, -27, 2, 2, "I"), 0, nod);
    head(layer().blob([[-1, -15], [2, -20], [7, -21.6], [12, -20], [14.4, -15], [12, -10], [7, -8.8], [2, -10]], (u) => (u < 0.24 ? "G" : "y")), 0, nod);
    neck(scarf(layer, -1, 12, -13), 0, up);
    put(layer().poly([[-14, -2], [-9, -5.6], [-7, -0.6]], "I"), 0, up);
    // 줄무늬 배가 이쪽으로 내려온다
    put(layer().blob([[-11, -4], [-9, -9.6], [-2, -13], [6, -12], [9, -7], [5, -2], [-3, 0], [-9, -0.6]], (u, v) => (Math.floor((u * 0.8 + (1 - v) * 0.45) * 5) % 2 ? "i" : v < 0.5 ? "y" : "G")), 0, up);
    for (const s of [1, -1]) put(layer().blob([[s * 1, -11], [s * 6 - 1, -14], [s * 10 - 3, -21 + beat], [s * 7 - 3, -24 + beat], [s * 2 - 2, -20 + beat / 2]], (_, v) => (v < 0.35 ? "e" : "c")), 0, up);
  },
});

/** 무당벌레: 빨간 반구에 검은 점, 검은 머리의 흰 뺨. 여섯 발로 종종거린다. */
const ladybug = low({
  name: "무당벌레",
  stride: 8,
  tall: 22,
  spots: (v) => ({ saddle: v.back ? [-1, -15] : [-4, -16], mouth: [8, 2] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking && q % 4 < 2 ? -1 : 0;
    const nod = nodOf(v, up);
    crawl(pen, v, [[4, -4, 6, -3, 7, 0, 4], [-4, -4, -5, -3, -5, -1, 0], [2, -3, 2, -2, 2, 2, 0], [-4, -3, -4, -2, -3, 2, 4], [-9, -4, -10, -3, -10, 1, 0]], "I");
    const d = layer().blob([[-13, -4], [-12, -11], [-7, -16.6], [0, -17.6], [6, -13], [8, -5], [2, -1.6], [-8, -1.6]], (u, v) => (v > 0.84 || u < 0.1 ? "A" : u > 0.45 && v < 0.4 ? "C" : "B"));
    d.line(1, -18, -3, -2, "K");
    for (const [x, y, r] of [[-8.5, -11.5, 2.1], [-4, -15, 1.6], [-7.5, -5.5, 2], [2.4, -8, 1.8]]) ball(d, x, y, r, r, "K", true);
    d.rect(-3, -16, 2, 1, "D").rect(-11, -9, 1, 2, "K");
    put(d, 0, up);
    head(layer().line(7, -14, 6, -19, "I").rect(5, -20, 2, 2, "I").line(11, -14, 13, -18, "I").rect(13, -19, 2, 2, "I"), 0, nod);
    const h = layer().blob([[1, -10], [4, -15], [9, -15.6], [13.6, -12], [14, -7], [10, -3.4], [4, -4]], (u) => (u < 0.3 ? "i" : "I"));
    h.rect(3, -12, 4, 4, "e").rect(10, -12, 4, 4, "e").rect(4, -11, 2, 3, "K").rect(11, -11, 2, 3, "K").rect(5, -11, 1, 1, "e").rect(12, -11, 1, 1, "e").rect(7, -7, 3, 1, "z");
    head(h, 0, nod);
    neck(layer().blob([[2, -5], [13, -5], [11, -2.6], [7, -1.2], [2, -3]], SCARF), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking && q % 4 < 2 ? -1 : 0, nod = nodOf(v, up);
    crawl(pen, v, [[5, -5, 8, -5, 9, -3, 4], [-6, -4, -8, -4, -9, -1, 0], [4, -4, 6, -3, 7, 0, 0], [-4, -3, -6, -2, -6, 2, 4], [0, -3, 1, -2, 1, 2, 0]], "I");
    head(layer().line(7, -15, 6, -20, "I").rect(5, -21, 2, 2, "I").line(11, -15, 13, -19, "I").rect(13, -20, 2, 2, "I"), 0, nod);
    head(layer().blob([[2, -12], [5, -16], [10, -16.6], [13.6, -13], [13, -8], [9, -5], [4, -6]], (u) => (u < 0.3 ? "i" : "I")).rect(12, -13, 2, 3, "e"), 0, nod);
    neck(scarf(layer, 2, 12, -11), 0, nod);
    const d = layer().blob([[-11, -5], [-10, -11], [-5, -16], [2, -16.6], [7, -12.6], [8, -6], [3, -1.6], [-6, -0.6]], (u, v) => (v > 0.84 || u < 0.1 ? "A" : u > 0.45 && v < 0.4 ? "C" : "B"));
    // 등을 가르는 금이 이쪽으로 내려온다
    d.line(3, -18, -4, 0, "K");
    for (const [x, y, r] of [[-6, -11, 2.1], [-1.6, -14.4, 1.4], [-8, -5, 1.6], [3.6, -11, 1.8], [2.6, -5, 2]]) ball(d, x, y, r, r, "K", true);
    put(d, 0, up);
  },
});

/** 나비의 날개 넷. 앞뒤의 무늬가 같다. */
function wings({ layer, put }: Limbs, { walking, q }: View, up: number) {
  const wide = walking ? [1, 0.82, 0.64, 0.82][Math.floor(q / 2) % 4] : q % 2 ? 0.92 : 1;
  for (const s of [-1, 1]) {
    const at = (points: Point[]) => sided(s, points.map(([x, y]): Point => [0.5 + x * wide, y]));
    const w = layer();
    w.blob(at([[1, -10], [8, -12], [13, -8], [12, -2], [8, 1.6], [4, -1], [2, -5]]), "K").blob(at([[2, -9], [8, -10.4], [11.4, -7.6], [10.4, -3], [7.6, -0.4], [5, -2.6], [3, -6]]), "y");
    w.blob(at([[1, -11], [4, -19], [9, -26], [14, -26.4], [14.6, -19], [12, -12], [6, -9.4]]), "K").blob(at([[2, -11.4], [5, -18.4], [9.6, -23.6], [12, -23.4], [12, -18.4], [10, -13], [6, -11]]), (_, v) => (v < 0.5 ? "D" : "C"));
    const dot = (x: number, y: number, h: number, ch: string) => at([[x, y]]).forEach(([px]) => w.rect(Math.floor(px), y, 1, h, ch));
    // 날개의 맥 둘, 테두리의 흰 점, 아래 날개의 눈알무늬
    for (const [x, y] of [[8, -23], [12, -17]]) { const [[ax, ay], [bx, by]] = at([[3, -12], [x, y]]); w.line(Math.floor(ax), ay, Math.floor(bx), by, "K"); }
    for (const [x, y, h] of [[11, -26, 1], [13.4, -24, 2], [13.4, -20, 2], [12.4, -15, 1], [11.6, -8, 1], [11, -3, 1], [8, 0, 1]]) dot(x, y, h, "e");
    const [[ex, ey]] = at([[7.4, -5.6]]);
    ball(w, ex, ey, 2.4 * wide, 2.4, "b", true);
    dot(7.4, -6, 1, "e");
    put(w, 0, up);
  }
}

/** 나비: 몸보다 훨씬 큰 네 장의 날개. 검은 테의 흰 점, 주황 바탕의 맥, 아래 날개의 눈알무늬. 팔랑거리며 난다. */
const butterfly = afloat({
  name: "나비",
  stride: 16,
  tall: 27,
  leap: 7,
  spots: (v) => ({ top: [1, v.cargo === "planks" ? -25 : -18], mouth: v.back ? [5, -5] : [1, -3] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = float(v, 5);
    wings(pen, v, up);
    put(tube(layer(), [[0.5, -10, 2], [0.5, -5, 1.8], [0.5, 0, 1]], (t) => (Math.floor(t * 6) % 2 ? "L" : "k")), 0, up);
    head(layer().line(-1, -18, -3, -24, "l").rect(-4, -25, 2, 2, "l").line(1, -18, 3, -24, "l").rect(3, -25, 2, 2, "l"), 0, up);
    neck(scarf(layer, -3, 4, -11, { sag: 4, edge: 2 }), 0, up);
    const d = layer().blob([[-4, -14.4], [-2.6, -18], [0.5, -19], [3.6, -18], [5, -14.4], [3.6, -11.4], [0.5, -10.4], [-2.6, -11.4]], tones("k", "r", "f"));
    eyes(d, -3, 2, -16);
    d.rect(0, -13, 1, 1, "L").rect(-3, -13, 1, 1, "z").rect(3, -13, 1, 1, "z");
    head(d, 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = float(v, 5);
    head(layer().line(1, -18, -1, -24, "l").rect(-2, -25, 2, 2, "l").line(3, -18, 5, -24, "l").rect(5, -25, 2, 2, "l"), 0, up);
    wings(pen, v, up);
    head(layer().blob([[-3, -15], [-1.6, -18.4], [1.5, -19.4], [4.6, -18.4], [6, -15], [4.6, -12], [1.5, -11], [-1.6, -12]], tones("L", "k", "r")), 0, up);
    // 등에서는 날개 넷이 몸통 하나에 모인다
    put(tube(layer(), [[0.5, -10, 2.2], [0.5, -5, 2], [0.5, 0.6, 1]], (t) => (Math.floor(t * 6) % 2 ? "l" : "k")), 0, up);
    neck(scarf(layer, -3, 5, -12, { sag: 4 }), 0, up);
  },
});

/** 거미의 다리 여덟. 다리 사이가 벌어져야 작게 봐도 한 올씩 보인다. (cx, cy)는 다리가 모이는 가슴이다. */
function eight(pen: Limbs, v: View, cx: number, cy: number) {
  const legs: Leg[] = [];
  for (const s of [-1, 1]) for (const [i, [hy, kx, ky, fx, fy]] of ([[-3, 10, -21, 14, -9], [-2, 11, -14, 13, -2], [0, 8, -10, 9, 1], [1, 5, -5, 5, 3]] as const).entries()) {
    const x = (n: number) => (s < 0 ? 1 - n : n);
    legs.push([cx + s * 3, cy + hy, x(kx), ky, x(fx), fy, ((i + (s < 0 ? 0 : 1)) % 2) * 4]);
  }
  crawl(pen, v, legs, "x", "E");
}
/** 등에 노란 마름모가 있는 둥근 배. */
const belly = (d: Dots, x: number, y: number) =>
  ball(d, x, y, 7.6, 7.4, tones("v", "V", "x")).poly([[x - 3, y - 4.6], [x + 3, y - 4.6], [x, y]], "y").poly([[x, y - 1], [x + 3, y + 4], [x - 3, y + 4]], "y");

/** 거미: 노란 무늬가 있는 크고 둥근 배, 작은 머리, 무릎이 높이 솟은 다리 여덟, 큰 눈 둘과 작은 눈 둘. */
const spider = stout({
  name: "거미",
  stride: 8,
  tall: 27,
  spots: (v) => ({ top: v.back ? [5, -24] : [1, -26], mouth: [6, 0] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? (q % 4 < 2 ? -1 : 0) : -(q % 2);
    put(belly(layer(), 0.5, -18.6), 0, up);
    eight(pen, v, 0, -8);
    const d = layer();
    ball(d, 0.5, -8.6, 6, 5.4, tones("V", "x", "E"));
    for (const x of [-4, 2]) d.rect(x, -10, 3, 4, "K").rect(x + 1, -10, 2, 1, "e").rect(x + 2, -9, 1, 1, "e");
    d.rect(-3, -13, 2, 2, "K").rect(-2, -13, 1, 1, "e").rect(2, -13, 2, 2, "K").rect(3, -13, 1, 1, "e");
    d.rect(-5, -7, 1, 1, "z").rect(5, -7, 1, 1, "z").rect(-1, -5, 1, 2, "q").rect(1, -5, 1, 2, "q");
    head(d, 0, up);
    neck(scarf(layer, -4, 5, -4, { sag: 3.6, edge: 1.6 }), 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking ? (q % 4 < 2 ? -1 : 0) : -(q % 2);
    const d = layer();
    ball(d, 4.5, -19, 6, 5.6, tones("V", "x", "E"));
    head(d.rect(9, -21, 2, 3, "K"), 0, up);
    eight(pen, v, 1, -11);
    neck(scarf(layer, -3, 10, -17), 0, up);
    // 둥근 배가 이쪽으로 온다. 끝에서 실이 나온다
    put(belly(layer().rect(-1, -2, 3, 2, "v"), 0, -9), 0, up);
  },
});

/** 전갈: 머리 위로 휘어 넘어온 마디 꼬리와 독침, 번쩍 든 두 집게. */
const scorpion = low({
  name: "전갈",
  stride: 8,
  tall: 31,
  spots: { top: [1, -28], mouth: [8, 0] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const snap = walking ? (q % 8 < 4 ? 0 : -1) : -(q % 2);
    const tail = tube(layer(), [[-2, -9, 3], [-8, -14, 2.7], [-8, -21.6, 2.4], [-2, -26.4, 2.2], [4, -25.4, 2]], (t, lit) => (Math.floor(t * 17) % 4 === 3 ? "8" : lit > 0.2 ? "0" : "9"));
    put(tail, 0, nod);
    put(tube(layer(), [[5, -25, 2.2], [7.6, -22.6, 1.5], [6.6, -19.4, 0.7]], "R"), 0, nod);
    crawl(pen, v, [[-5, -5, -9, -8, -11, 0, 0], [6, -5, 10, -8, 12, 0, 4], [-5, -4, -7, -5, -8, 2, 4], [6, -4, 8, -5, 9, 2, 0], [-3, -3, -4, -3, -4, 3, 0], [4, -3, 5, -3, 5, 3, 4]], "9", "8");
    for (const s of [-1, 1]) {
      const x = (n: number) => side(s, n);
      const claw = tube(layer(), [[x(6), -7, 1.4], [x(10), -7, 1.4], [x(11), -11, 1.4]], "9");
      claw.blob([[x(8), -13 + snap], [x(8), -17 + snap], [x(10), -20 + snap], [x(11), -16 + snap], [x(13), -20 + snap], [x(14.4), -16 + snap], [x(13), -12 + snap], [x(10), -11 + snap]], s < 0 ? "9" : "0");
      put(claw, 0, up);
    }
    const d = layer().blob([[-7, -8], [-5, -13], [0.5, -15], [6, -13], [8, -8], [5, -3], [0.5, -2], [-4, -3]], tones("8", "9", "0"));
    eyes(d, -4, 4, -11, 4);
    d.rect(0, -7, 2, 1, "8").rect(-6, -7, 2, 1, "z").rect(6, -7, 2, 1, "z");
    head(d, 0, nod);
    neck(layer().blob([[-6, -4.6], [7, -4.6], [6, -2.2], [0.5, -0.8], [-5, -2.2]], SCARF), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const snap = walking ? (q % 8 < 4 ? 0 : -1) : -(q % 2);
    crawl(pen, v, [[-5, -7, -9, -10, -11, -3, 0], [6, -8, 10, -11, 13, -5, 4], [-5, -5, -8, -7, -10, 0, 4], [6, -5, 10, -7, 11, -1, 0], [-3, -3, -6, -4, -7, 2, 0], [4, -3, 7, -4, 7, 2, 4]], "9", "8");
    for (const s of [-1, 1]) {
      const x = (n: number) => side(s, n);
      const claw = tube(layer(), [[x(5), -10, 1.4], [x(10), -10, 1.4], [x(11), -14, 1.4]], "9");
      claw.blob([[x(8), -15 + snap], [x(8), -19 + snap], [x(10), -22 + snap], [x(11), -18 + snap], [x(13), -22 + snap], [x(14.4), -18 + snap], [x(13), -14 + snap], [x(10), -13 + snap]], s < 0 ? "8" : "9");
      put(claw, 0, up);
    }
    head(layer().blob([[-6, -11], [-4, -15], [1.5, -16.6], [7, -15], [9, -11], [6, -7], [-3, -7]], tones("8", "9", "0")).rect(8, -13, 1, 2, "K"), 0, nod);
    neck(scarf(layer, -6, 8, -12), 0, nod);
    // 마디진 등
    put(layer().blob([[-7, -3.6], [-6, -7], [0.5, -8.2], [7, -7], [8, -3.6], [4, -0.4], [-3, -0.4]], (u, v) => (Math.floor(v * 9) % 3 === 2 ? "8" : u < 0.24 ? "9" : "0")), 0, up);
    // 꼬리는 이쪽에서 솟아 머리 너머로 넘어간다
    put(tube(layer(), [[1, -3, 3], [-4, -8, 2.9], [-6, -16, 2.6], [-3, -24, 2.3], [3, -26, 2]], (t, lit) => (Math.floor(t * 17) % 4 === 3 ? "8" : lit > 0.2 ? "0" : "9")), 0, nod);
    put(tube(layer(), [[4, -26, 2.2], [7, -23.6, 1.5], [6.6, -20.4, 0.7]], "R"), 0, nod);
  },
});

/** 사마귀: 세모 머리의 양 끝에 큰 눈, 접어 든 낫 앞다리. 몸을 흔들며 걷는다. */
const mantis = low({
  name: "사마귀",
  stride: 12,
  tall: 33,
  spots: { top: [3, -28], mouth: [6, -13] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const sway = walking ? (q % 12 < 6 ? 0 : 1) : 0;
    const nod = walking ? 0 : -(q % 2);
    crawl(pen, v, [[1, -8, 5, -10, 7, 0, 6], [-5, -7, -8, -11, -10, -1, 0]], "N");
    put(layer().blob([[1, -12], [-6, -12], [-13, -7], [-14.4, -3.6], [-8, -4], [0, -6]], (_, v) => (v < 0.55 ? "w" : "X")).line(0, -11, -11, -6, "N"));
    crawl(pen, v, [[0, -7, 2, -9, 3, 2, 0], [-6, -6, -5, -8, -5, 2, 6]], "w");
    put(tube(layer(), [[-1, -9, 2.6], [1, -13, 2], [2, -18, 1.8]], (_, lit) => (lit > 0 ? "X" : "w")), sway);
    // 낫: 어깨에서 내려갔다가 팔꿈치에서 되접혀 올라온다
    for (const [x, ch] of [[-6, "w"], [7, "X"]] as const) {
      const s = x < 0 ? -1 : 1;
      const arm = tube(layer(), [[2 + s * 2, -13, 1.2], [x + s * 1, -9, 1.5], [x + s * 3, -10.4, 1.4]], ch);
      tube(arm, [[x + s * 3, -10, 1.4], [x + s * 3.4, -15, 1.5], [x + s * 1, -18.6, 0.8]], ch);
      for (const y of [-12, -14, -16]) arm.put(Math.round(x + s * 1.4 - (s < 0 ? 0 : 1)), y, "n");
      head(arm, sway, nod);
    }
    neck(layer().blob([[-2, -16], [6, -16], [6, -13], [2, -11], [-2, -13]], SCARF), sway, nod);
    head(layer().line(0, -26, -2, -31, "N").line(5, -26, 7, -31, "N"), sway, nod);
    const d = layer().blob([[-7, -24], [-3, -27], [2.5, -26], [8, -27], [12, -24], [8, -19], [2.5, -14.6], [-3, -19]], (u) => (u < 0.3 ? "w" : "X"));
    for (const x of [-7, 7]) d.blob([[x - 1, -23.5], [x + 2.5, -28], [x + 6, -23.5], [x + 2.5, -20]], "q").rect(x + 1, -26, 3, 4, "K").rect(x + 3, -26, 1, 1, "e");
    d.rect(2, -18, 2, 1, "N").rect(-1, -19, 1, 1, "z").rect(6, -19, 1, 1, "z");
    head(d, sway, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const sway = walking ? (q % 12 < 6 ? 0 : 1) : 0, nod = walking ? 0 : -(q % 2);
    crawl(pen, v, [[3, -9, 8, -12, 10, -4, 6], [-4, -8, -9, -12, -11, -3, 0], [3, -7, 7, -9, 7, 0, 0], [-3, -6, -7, -7, -7, 2, 6]], "N");
    for (const [x, ch] of [[-5, "w"], [8, "X"]] as const) {
      const s = x < 0 ? -1 : 1;
      const arm = tube(layer(), [[2 + s * 2, -14, 1.2], [x + s, -11, 1.5], [x + s * 3, -12.4, 1.4]], ch);
      head(tube(arm, [[x + s * 3, -12, 1.4], [x + s * 3.4, -17, 1.5], [x + s, -20, 0.8]], ch), sway, nod);
    }
    head(layer().line(1, -26, -1, -31, "N").line(6, -26, 8, -31, "N"), sway, nod);
    const d = layer().blob([[-6, -24], [-2, -27], [3.5, -26], [9, -27], [13, -24], [9, -19], [3.5, -15], [-2, -19]], (u) => (u < 0.3 ? "w" : "X"));
    // 양 끝의 겹눈은 뒤에서도 보인다
    for (const x of [-6, 8]) d.blob([[x - 1, -23.5], [x + 2.5, -28], [x + 6, -23.5], [x + 2.5, -20]], x < 0 ? "6" : "7");
    head(d, sway, nod);
    put(tube(layer(), [[-1, -8, 2.8], [2, -13, 2.2], [3, -18, 1.8]], (_, lit) => (lit > 0 ? "X" : "w")), sway);
    neck(scarf(layer, -1, 7, -17), sway, nod);
    // 접은 두 날개가 잎처럼 등을 덮는다
    put(layer().blob([[3, -12], [-3, -12.6], [-9, -8], [-13, -1], [-7, -0.4], [1, -4], [4.6, -8]], (u, v) => (u + v < 0.8 ? "w" : "X")).line(2, -11, -11, -1, "N").line(-3, -9, -4, -5, "w").line(-6, -7, -7, -3, "w"));
  },
});

/** 장수풍뎅이의 큰 뿔. (x, y)는 이마다. */
function horn(d: Dots, x: number, y: number) {
  const shine = (_: number, lit: number) => (lit > 0.35 ? "0" : lit > -0.3 ? "9" : "8");
  tube(d, [[x + 3, y - 13, 1.4], [x + 1, y - 15.4, 1.2], [x - 0.6, y - 17, 0.9]], shine);
  tube(d, [[x + 3, y - 13, 1.4], [x + 5, y - 15.4, 1.2], [x + 5.6, y - 17.4, 0.9]], shine);
  return tube(d, [[x, y, 2.8], [x + 3.4, y - 3.4, 2.4], [x + 4.2, y - 8, 2], [x + 3, y - 13, 1.7]], shine);
}

/** 장수풍뎅이: 앞으로 뻗어 하늘로 휜 굵은 뿔, 끝만 짧게 갈라진다. 반들거리는 둥근 등딱지. 묵직하게 긴다. */
const beetle = low({
  name: "장수풍뎅이",
  stride: 8,
  tall: 31,
  spots: (v) => ({ saddle: v.back ? [-3, -15] : [-6, -15], mouth: [9, 0] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking && q % 8 < 4 ? -1 : 0;
    const nod = nodOf(v, up);
    crawl(pen, v, [[4, -4, 7, -4, 8, 0, 4], [-4, -4, -6, -4, -6, -1, 0], [2, -3, 3, -3, 3, 2, 0], [-4, -3, -4, -3, -3, 2, 4], [-9, -4, -11, -4, -11, 1, 0]], "8", "8");
    const d = layer().blob([[-14, -5], [-12, -12], [-7, -16], [0, -15.6], [4, -11], [4, -4], [-2, -1.6], [-10, -1.6]], (u, v) => (v > 0.8 || u < 0.14 ? "l" : v < 0.4 && u > 0.35 ? "8" : "L"));
    // 딱지를 가르는 금과 반들거리는 빛
    d.line(-13, -8, 2, -9, "l").rect(-9, -14, 6, 1, "0").rect(-10, -13, 3, 1, "9");
    put(d, 0, up);
    // 가슴의 짧은 뿔
    put(tube(layer(), [[2, -14, 2.4], [3, -18, 1.5], [6.4, -20.4, 0.8]], "8"), 0, up);
    put(layer().blob([[-3, -8], [-2, -14], [3, -16.6], [7, -14], [8, -7], [3, -4]], (u, v) => (v < 0.4 && u > 0.3 ? "8" : "L")).rect(1, -15, 3, 1, "9"), 0, up);
    head(horn(layer(), 9, -11), 0, nod);
    const h = layer().blob([[2, -8.6], [5, -12.6], [10, -12.6], [13.4, -8.6], [11, -4.6], [5, -4]], (u) => (u < 0.24 ? "8" : "9"));
    eyes(h, 4, 10, -10);
    h.rect(7, -7, 2, 1, "l");
    head(h, 0, nod);
    neck(layer().blob([[0, -6], [12, -6], [12, -3], [6, -1.4], [0, -3.4]], SCARF), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = walking && q % 8 < 4 ? -1 : 0, nod = nodOf(v, up);
    crawl(pen, v, [[5, -6, 9, -7, 11, -4, 4], [-6, -5, -10, -6, -12, -2, 0], [5, -4, 8, -4, 9, -1, 0], [-6, -3, -9, -3, -9, 2, 4], [2, -3, 4, -2, 4, 2, 4]], "8", "8");
    head(horn(layer(), 9, -13), 0, nod);
    head(layer().blob([[3, -11], [6, -15], [11, -15], [14, -11], [12, -7], [6, -6]], (u) => (u < 0.4 ? "8" : "9")).rect(12, -12, 2, 2, "K"), 0, nod);
    put(layer().blob([[-4, -10], [-3, -15], [3, -17.6], [8, -16], [10, -11], [5, -7]], (u, v) => (v < 0.4 && u > 0.4 ? "8" : "L")), 0, up);
    neck(scarf(layer, -5, 11, -12), 0, nod);
    const d = layer().blob([[-12, -5], [-10, -11], [-4, -14.4], [3, -14], [7, -9.6], [6, -3.6], [1, -0.4], [-7, 0]], (u, v) => (v > 0.84 || u < 0.12 ? "l" : v < 0.4 && u > 0.35 ? "8" : "L"));
    // 등을 가르는 금이 이쪽으로 내려온다
    d.line(3, -14, -5, 0, "l").line(-6, -12, -9, -7, "9").line(4, -11, 3, -7, "0");
    put(d, 0, up);
  },
});

/** 잠자리: 가늘고 긴 꼬리, 가로로 뻗은 길쭉한 날개 넷, 머리의 거의 전부인 겹눈. */
const dragonfly = afloat({
  name: "잠자리",
  stride: 16,
  tall: 30,
  leap: 6,
  spots: (v) => ({ top: v.back ? [6, -20] : [5, -21], mouth: [8, -5] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = float(v, 5);
    const nod = nodOf(v, up);
    const beat = walking ? (q % 4 < 2 ? 3 : 0) : 0;
    if (!walking) for (const x of [-1, 2, 5]) put(layer().rect(x, -4, 1, 5, "b"));
    for (const [s, y0, tx, ty] of [[1, -12, 10.6, -26], [1, -12, 3, -28], [-1, -12, -16, -25], [-1, -10, -16, -17]] as const) {
      const y = ty + beat;
      put(layer().blob([[2, y0], [2 + tx * 0.5, (y0 + y) / 2 - 2], [2 + tx, y - 1], [2 + tx + s * 0.6, y + 2], [2 + tx * 0.5, (y0 + y) / 2 + 2]], (u) => ((s < 0 ? u : 1 - u) < 0.16 ? "b" : (s < 0 ? u : 1 - u) < 0.5 ? "e" : "c")), 0, up);
    }
    put(tube(layer(), [[2, -8, 3], [-3, -7, 1.9], [-9, -4.6, 1.4], [-14, -2, 1.3]], (t, lit) => (Math.floor(t * 14) % 3 === 2 ? "a" : lit > -0.2 ? "O" : "b")), 0, up);
    put(layer().blob([[-1, -8], [3, -12], [8, -10], [8, -5], [3, -3]], tones("b", "O", "O")), 0, up);
    neck(layer().blob([[-1, -9.6], [10, -9.6], [10, -7], [5, -5], [-1, -7]], SCARF), 0, up);
    const d = layer().blob([[0, -13], [3, -17], [9, -17], [12, -13], [9, -9], [3, -9]], "O");
    for (const x of [1.5, 10.5]) ball(d, x, -15.5, 4, 4, (u, v) => (u > 0.5 && v < 0.5 ? "7" : "6"));
    for (const x of [1, 9]) d.rect(x, -17, 3, 4, "K").rect(x + 2, -17, 1, 2, "e");
    d.rect(5, -11, 3, 1, "a");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = float(v, 5), nod = nodOf(v, up);
    const beat = walking && q % 4 < 2 ? 3 : 0;
    // 넷으로 뻗은 날개가 등에서 만난다. 머리 너머의 것은 먼저 놓는다
    const wing = (tx: number, ty: number) => {
      const y = ty + (ty > -6 ? -beat : beat), root = (u: number) => (tx < 0 ? 1 - u : u);
      return layer().blob([[3, -9], [3 + tx * 0.5, (y - 9) / 2 - 2], [3 + tx, y - 1], [3 + tx + Math.sign(tx) * 0.6, y + 2], [3 + tx * 0.5, (y - 9) / 2 + 2]], (u) => (root(u) > 0.84 ? "b" : root(u) > 0.5 ? "e" : "c"));
    };
    put(wing(10.6, -28), 0, up);
    if (!walking) for (const x of [0, 3, 6]) put(layer().rect(x, -5, 1, 5, "b"));
    const d = layer().blob([[1, -15], [4, -19], [10, -19], [13, -15], [10, -11], [4, -11]], "b");
    for (const x of [3, 11]) ball(d, x, -17.5, 4, 4, (u, v) => (u > 0.5 && v < 0.5 ? "7" : "6"));
    head(d, 0, nod);
    put(layer().blob([[-1, -8], [2, -13], [8, -13], [10, -8], [4, -4]], tones("b", "O", "O")), 0, up);
    for (const [tx, ty] of [[10.6, -3], [-17, -26], [-17, -14]]) put(wing(tx, ty), 0, up);
    neck(scarf(layer, 0, 11, -13), 0, up);
    // 마디진 긴 꼬리가 이쪽으로 온다
    put(tube(layer(), [[4, -9, 2.8], [-1, -6, 2], [-7, -2, 1.5], [-12, 1.6, 1.4]], (t, lit) => (Math.floor(t * 14) % 3 === 2 ? "a" : lit > -0.2 ? "O" : "b")), 0, up);
  },
});

/** 박쥐: 머리보다 큰 귀, 우산살 날개. 서 있을 때는 날개로 몸을 감싼다. */
const bat = bird({
  name: "박쥐",
  stride: 16,
  tall: 30,
  leap: 4,
  spots: (v) => ({ top: [1, v.cargo === "planks" ? -25 : -20], mouth: [6, -8] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = walking ? beatOf(q) : 0;
    const up = walking ? -4 - riseOf(q) : 0;
    const nod = nodOf(v, up);
    const tip = [-24, -18, -10][beat];
    if (walking) for (const s of [-1, 1]) {
      const x = (n: number) => side(s, n);
      const low = [-13, -5, 1][beat];
      put(layer().poly([[x(3), -12], [x(7), (tip - 13) / 2], [x(10), tip - 2], [x(14.4), tip + 3], [x(14.4), low], [x(12.4), low - 4], [x(10), low + 1], [x(7.6), low - 3 + (beat ? 0 : 3)], [x(5.6), beat ? low : low + 5], [x(3), -5]], s < 0 ? "V" : "x")
        .line(Math.round(x(10) - 0.5), tip, Math.round(x(10) - 0.5), low - 1, "v"), 0, up);
    }
    put(layer().rect(-3, -2, 3, 3, "l").rect(2, -2, 3, 3, "l"), 0, up);
    put(layer().blob([[-4, -11], [0.5, -13], [5, -11], [6, -5], [3.4, -0.6], [-2.4, -0.6], [-5, -5]], (u) => (u < 0.3 ? "L" : "k")).blob([[-2, -9], [3, -9], [4, -5], [0.5, -2], [-3, -5]], "f", true), 0, up);
    if (!walking) for (const s of [-1, 1]) {
      const x = (n: number) => side(s, n);
      const bone = (n: number) => Math.round(x(n) - 0.5);
      put(layer().poly([[x(4), -13], [x(9), -14], [x(12), -9], [x(12.4), -1], [x(10), -3.6], [x(7.6), 0.4], [x(5), -3], [x(2.4), -0.6], [x(3), -9]], s < 0 ? "V" : "x").line(bone(9), -13, bone(7.6), -1, "v"));
    }
    neck(layer().blob([[-5, -12], [6, -12], [6, -9.4], [0.5, -7.4], [-5, -9.4]], SCARF), 0, nod);
    for (const s of [-1, 1]) {
      const x = (n: number) => side(s, n);
      head(layer().blob([[x(0.6), -18], [x(4), -23], [x(9), -28], [x(10), -23], [x(8.6), -18], [x(5), -14]], s < 0 ? "L" : "k").blob([[x(3), -19], [x(5.4), -22.6], [x(8.4), -25.4], [x(8.4), -21], [x(6.6), -17]], "z", true), 0, nod);
    }
    const d = layer().blob([[-7, -15.6], [-4.4, -20], [0.5, -21], [5.4, -20], [8, -15.6], [5.4, -11.4], [0.5, -10.4], [-4.4, -11.4]], tones("L", "k", "r"));
    d.blob([[-3.6, -12.6], [0.5, -16], [4.6, -12.6], [3, -10.4], [-2, -10.4]], "F", true);
    eyes(d, -4, 4, -18);
    d.rect(0, -15, 2, 1, "R").rect(-1, -12, 1, 2, "e").rect(2, -12, 1, 2, "e");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = walking ? beatOf(q) : 0;
    const up = walking ? -4 - riseOf(q) : 0, nod = nodOf(v, up);
    put(layer().rect(-3, -1, 3, 3, "l").rect(3, -3, 3, 3, "l"), 0, up);
    for (const s of [-1, 1]) head(layer().blob(sided(s, [[1.1, -18], [4.5, -23], [9.5, -28], [10.5, -23], [9.1, -18], [5.5, -14]]), s < 0 ? "L" : "k"), 0, nod);
    head(layer().blob([[6, -16], [10.4, -15], [10, -12], [5, -11.6]], "F"), 0, nod);
    head(layer().blob([[-7, -15.6], [-4.4, -20], [0.5, -21], [5.4, -20], [8, -15.6], [5.4, -11.4], [0.5, -10.4], [-4.4, -11.4]], tones("l", "L", "k")), 0, nod);
    put(layer().blob([[-4, -11], [0.5, -13], [5, -11], [6, -5], [3.4, -0.6], [-2.4, -0.6], [-5, -5]], (u) => (u < 0.3 ? "l" : "L")), 0, up);
    // 날 때는 우산살 날개를 펴고, 서면 두 날개로 등을 덮는다
    for (const s of [1, -1]) {
      const ch = s < 0 ? "V" : "x", bone = (x: number) => (s < 0 ? 1 - x : x);
      if (walking) {
        const tip = [-24, -18, -10][beat], low = [-13, -5, 1][beat];
        put(layer().poly(sided(s, [[1.5, -12], [7.5, (tip - 13) / 2], [10.5, tip - 2], [14.9, tip + 3], [14.9, low], [12.9, low - 4], [10.5, low + 1], [8.1, low - 3 + (beat ? 0 : 3)], [6.1, beat ? low : low + 5], [1.5, -4]]), ch)
          .line(bone(2), -11, bone(10), tip, "v").line(bone(10), tip, bone(10), low - 1, "v"), 0, up);
      } else put(layer().poly(sided(s, [[0.5, -10], [5, -12.6], [9.5, -13], [12.5, -8], [12, -1], [9.5, -3.6], [7, 0.6], [4.5, -2.4], [2, 1], [0.5, -1]]), ch).line(bone(9), -12, bone(7), -1, "v").line(bone(8), -12, bone(3), -1, "v"));
    }
    neck(scarf(layer, -5, 7, -13), 0, nod);
  },
});

/** 두더지의 삽 같은 앞발. x는 왼쪽 끝, s는 손끝이 벌어지는 쪽. */
function shovel(d: Dots, x: number, y: number, s: number) {
  d.blob([[x, y - 4], [x + 1.4, y - 9], [x + 7.6, y - 9], [x + 9, y - 4], [x + 7, y - 1], [x + 2, y - 1]], (u) => (u < 0.2 ? "s" : "S"));
  // 손가락 넷과 바깥으로 벌어진 발톱
  for (const c of [0, 2, 5, 7]) d.rect(x + 1 + c, y - 2, 1, 2, "S").line(x + 1 + c, y, x + 1 + c + s * (c === 0 || c === 7 ? 1 : 0), y + 1, "q");
  return d.rect(x + 4, y - 4, 1, 3, "z").rect(x + 2, y - 3, 1, 2, "z").rect(x + 6, y - 3, 1, 2, "z");
}

/** 두더지: 삽처럼 벌린 커다란 분홍 앞발과 긴 발톱, 뾰족한 주둥이 끝의 분홍 코, 까만 눈. */
const mole = low({
  name: "두더지",
  stride: 12,
  tall: 25,
  spots: { mouth: [7, -5] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    feet(pen, v, [[3, 0, 6, true], [-5, 1, 0, false]], 4, 3, "z", "z");
    put(layer().blob([[-9, -5], [-8, -11], [1, -13], [9, -11], [10, -5], [6, -1], [-5, -1]], (u) => (u < 0.24 ? "l" : "L")), 0, up);
    head(layer().blob([[-8, -12], [-7, -18], [-3, -22.4], [2, -23.4], [7, -21.4], [9.6, -16], [8, -9.6], [1, -8], [-6, -9]], tones("l", "L", "k")), 0, nod);
    neck(scarf(layer, -8, 9, -10), 0, nod);
    // 주둥이는 앞으로 갈수록 뾰족해지고 끝에 분홍 코가 달린다
    const d = layer().blob([[-1, -13], [2, -16], [7, -16.4], [12, -14.6], [12, -11.6], [6, -9.4], [1, -9.6]], (_, v) => (v > 0.62 ? "F" : v < 0.3 ? "r" : "f"));
    d.blob([[10, -13], [11, -16], [14, -16], [15, -13], [13, -11], [11, -11.4]], (u) => (u < 0.3 ? "z" : "Z")).rect(12, -15, 1, 1, "e").rect(3, -11, 5, 1, "L");
    d.rect(-2, -20, 2, 3, "K").rect(-1, -20, 1, 1, "e").rect(5, -20, 2, 3, "K").rect(6, -20, 1, 1, "e").rect(-3, -14, 2, 1, "z");
    head(d, 0, nod);
    const dig = walking ? (q % 12 < 6 ? 1 : -1) : 0;
    put(shovel(layer(), -14, 0, -1), 0, dig);
    put(shovel(layer(), 6, 0, 1), 0, -dig);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const dig = walking ? (q % 12 < 6 ? 1 : -1) : 0;
    // 앞발은 몸 양옆으로 비어져 나온다
    put(shovel(layer(), -14, -3, -1), 0, dig);
    put(shovel(layer(), 6, -4, 1), 0, -dig);
    head(layer().blob([[7, -17], [12, -15.4], [15, -14], [14.6, -11], [8, -10]], (u) => (u > 0.66 ? "Z" : "f")), 0, nod);
    head(layer().blob([[-7, -14], [-6, -20], [-2, -23.6], [3, -24.4], [8, -22.4], [10.4, -17], [9, -10.6], [2, -9], [-5, -10]], tones("l", "L", "k")), 0, nod);
    neck(scarf(layer, -7, 10, -13), 0, nod);
    feet(pen, v, solesBack(v), 4, 3, "z", "z");
    put(layer().blob([[-9, -4], [-7, -10], [0, -12], [7, -10], [9, -4], [5, 0], [-5, 0.4]], tones("l", "L", "k")), 0, up);
    put(tube(layer(), [[-2, -3, 1.6], [-7, -2, 1.3], [-10, -6 - (q % 2), 0.9]], "z"), 0, up);
  },
});

export const BUGS = { bee, ladybug, butterfly, spider, scorpion, mantis, beetle, dragonfly, bat, mole };
