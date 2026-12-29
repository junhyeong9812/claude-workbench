// 상상의 동물과 공룡. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Point } from "../dots";
import { bird, four, upright } from "../forms";
import { ball, beatOf, bob, eyes, feet, nodOf, pawsBack, riseOf, SCARF, scarf, side, sided, solesBack, tones, tube } from "../limbs";

/** 유니콘: 하늘로 뻗은 금빛 나사 뿔, 분홍과 보라의 갈기와 꼬리, 흰 말. */
const unicorn = four({
  name: "유니콘",
  stride: 16,
  tall: 32,
  // 널빤지를 이면 뿔이 가려지므로 등에 싣는다
  spots: (v) => ({ top: [v.back ? -1 : -2, -24], mouth: [8, -8], ...(v.cargo === "planks" && { saddle: v.back ? [-3, -14] : [-4, -13] }) }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const flow = walking ? (q % 8 < 4 ? 0 : 1) : q % 2;
    put(tube(layer(), [[-6, -11, 2], [-11, -12, 2.6], [-13, -7, 2.4], [-12 - flow, -2, 1.2]], (_, lit) => (lit > 0.1 ? "E" : lit > -0.5 ? "x" : "O")), 0, up + 1);
    feet(pen, v, [[5, 0, 8, true], [-5, -1, 0, true]], 2, 6, "P", "P", "g");
    put(layer().blob([[-9, -9], [-6, -13], [2, -13], [7, -11], [7, -6], [2, -4.6], [-7, -4.6]], (u, v) => (v > 0.76 || u < 0.14 ? "P" : "q")), 0, up + 1);
    feet(pen, v, [[1, 1, 0, false], [-8, 0, 8, false]], 3, 6, "q", "P", "G");
    head(tube(layer(), [[4, -24, 2.4], [-2, -23, 3], [-4, -17, 3], [-5, -11 + flow, 1.6]], (t, lit) => (Math.floor(t * 6 + lit * 0.8) % 2 ? "x" : "E")), 0, nod + 2);
    neck(layer().blob([[-2, -13], [8, -13], [8, -10], [3, -8], [-2, -10]], SCARF), 0, nod + 2);
    const horn = layer().poly([[4.6, -23], [10.6, -32], [9.6, -22]], "y").line(6, -26, 9, -25, "G").line(8, -29, 10, -28, "G");
    head(horn, 0, nod + 2);
    const d = layer().poly([[0, -21], [0, -28], [4, -23]], "q").blob([[-2, -18], [1, -23], [6, -24], [10, -21], [13, -16], [13.6, -12.6], [9, -10.6], [3, -12]], (u) => (u < 0.18 ? "P" : "q"));
    d.blob([[7, -13], [10, -15.6], [14, -15], [14, -11], [9, -10]], "E", true).rect(11, -14, 1, 1, "V").rect(3, -14, 2, 1, "z");
    eyes(d, 3, 9, -19, 4);
    head(d, 0, nod + 2);
    head(tube(layer(), [[5, -25, 1.8], [2, -23, 1.8], [0, -19, 1]], (_, lit) => (lit > 0 ? "E" : "x")), 0, nod + 2);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const flow = walking ? (q % 8 < 4 ? 0 : 1) : q % 2;
    feet(pen, v, pawsBack(v), 3, 6, "q", "P", "G");
    head(layer().poly([[5.6, -23], [11.6, -32], [10.6, -22]], "y").line(7, -26, 10, -25, "G").line(9, -29, 11, -28, "G"), 0, nod + 1);
    const d = layer().poly([[0, -21], [0, -28], [4, -23]], "P").blob([[-2, -18], [1, -23], [6, -24], [10, -21], [13, -17], [14, -13.6], [10, -11.4], [3, -12]], (u) => (u < 0.18 ? "P" : "q"));
    d.blob([[10, -13], [12, -16], [15, -15], [15, -11], [11, -11]], "E", true);
    head(d, 0, nod + 1);
    put(layer().blob([[-8, -8], [-5, -12], [3, -13.4], [8, -10], [7, -5], [0, -2.6], [-6, -3.4]], (u, v) => (v > 0.8 || u < 0.16 ? "P" : "q")), 0, up + 1);
    neck(scarf(layer, -2, 10, -14), 0, nod + 1);
    // 갈기는 정수리에서 등까지 흘러내린다
    head(tube(layer(), [[6, -25, 2], [2, -23, 3], [0, -17, 3], [1, -12 + flow, 1.5]], (t, lit) => (Math.floor(t * 6 + lit * 0.8) % 2 ? "x" : "E")), 0, nod + 1);
    put(tube(layer(), [[-2, -9, 2], [-8, -11, 2.7], [-10.6, -6, 2.7], [-10 - flow, 0, 1.3]], (_, lit) => (lit > 0.1 ? "E" : lit > -0.5 ? "x" : "O")), 0, up + 1);
  },
});

/** 그리핀의 날개 한쪽. (x, y)는 어깨, s는 뻗는 쪽. 끝은 깃이 층지게 갈라진다. */
function plume(d: Dots, s: number, x: number, y: number) {
  const at = (points: Point[]) => points.map(([px, py]): Point => [x + s * px, y + py]);
  d.poly(at([[-2, 0], [0, -8], [4, -14], [9, -17], [8.6, -13], [11, -12.6], [9.4, -9], [11, -7.6], [8, -4.6], [8.6, -2.6], [4, 1]]), s < 0 ? "k" : "L");
  // 어깨 쪽의 밝은 덮깃과 깃 사이의 금
  d.poly(at([[-2, 0], [0, -8], [3.4, -12], [5, -7], [3, 0]]), s < 0 ? "F" : "f", true);
  for (const [ax, ay, bx, by] of [[4, -8, 8, -13], [4, -5, 9, -9], [4, -2, 8, -5]]) d.line(Math.round(x + s * ax), y + ay, Math.round(x + s * bx), y + by, "l");
  return d;
}

/** 그리핀: 흰 독수리 머리와 갈고리 부리, 양쪽으로 치켜든 깃 날개, 노란 새 앞발, 금빛 사자의 몸과 술 달린 꼬리. 네 발로 걷는다. */
const griffin = four({
  name: "그리핀",
  stride: 16,
  tall: 28,
  leap: 3,
  spots: (v) => ({ top: [v.back ? 3 : 4, -24], mouth: v.back ? [9, -8] : [7, -5] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const wag = walking ? (q % 16 < 8 ? 0 : 1) : q % 2;
    const lift = walking ? (q % 16 < 8 ? 1 : 0) : 0;
    put(plume(layer(), 1, 4, -11), 0, up - lift);
    put(tube(layer(), [[-7, -7, 1.3], [-11, -4, 1.2], [-12.4, -8 - wag, 1]], "0").blob([[-14, -8 - wag], [-12.8, -13 - wag], [-10.4, -9 - wag], [-12, -6.6 - wag]], "8"), 0, up);
    feet(pen, v, [[5, 0, 8, true], [-5, -1, 0, true]], 3, 6, "G", "8");
    put(layer().blob([[-10, -8], [-7, -12], [2, -13], [7, -11], [7, -6], [2, -4], [-8, -3.6]], (u, v) => (u < 0.16 || v > 0.8 ? "9" : "0")), 0, up);
    feet(pen, v, [[-9, 1, 8, false]], 4, 6, "0", "9", "F");
    feet(pen, v, [[1, 2, 0, false]], 4, 6, "y", "G", "G");
    put(plume(layer(), -1, -2, -9), 0, up - lift);
    neck(scarf(layer, -3, 9, -13, { sag: 5.6 }), 0, nod);
    // 뒤로 눕힌 볏깃, 납작한 정수리, 매서운 눈썹
    const d = layer().poly([[-1, -23], [-5, -24], [-3, -19]], "P").poly([[-2, -19], [-6, -18], [-2, -14]], "P");
    d.blob([[-3, -17], [-1, -22], [3, -24], [8, -23], [10.6, -18.6], [8, -13], [3, -11], [-1.6, -12.6]], (u) => (u < 0.2 ? "P" : "q"));
    for (const x of [0, 7]) d.rect(x, -20, 2, 3, "K").rect(x + 1, -20, 1, 1, "e");
    d.line(-2, -22, 2, -21, "8").line(6, -21, 9, -22, "8");
    head(d, 0, nod);
    // 갈고리 부리
    head(layer().blob([[3, -14], [5.4, -17], [9.6, -17], [13, -14.6], [13.8, -9], [12, -7], [10.6, -10.6], [5, -11.4]], (_, v) => (v > 0.7 ? "g" : v < 0.45 ? "y" : "G")).rect(8, -15, 1, 1, "8"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const wag = walking ? (q % 16 < 8 ? 0 : 1) : q % 2;
    const lift = walking ? (q % 16 < 8 ? 1 : 0) : 0;
    const [frontFar, rearFar, frontNear, rearNear] = pawsBack(v);
    feet(pen, v, [frontFar, frontNear], 3, 6, "y", "G");
    feet(pen, v, [rearFar, rearNear], 4, 6, "0", "9", "F");
    // 먼 날개는 머리 너머에서, 가까운 날개는 등에서 솟는다
    put(plume(layer(), 1, 4, -11), 0, up - lift);
    head(layer().blob([[8, -18], [12, -18], [14.6, -15.4], [14.4, -11], [12.4, -13], [8, -13.4]], (_, v) => (v < 0.5 ? "y" : "G")), 0, nod);
    const d = layer().poly([[1, -23], [-4, -24], [-2, -19]], "P").poly([[0, -18], [-5, -18], [-1, -13]], "P");
    head(d.blob([[-2, -17], [0, -22], [4, -24], [8, -23], [10.6, -18.6], [9, -13], [4, -11], [-0.6, -12.6]], (u) => (u < 0.24 ? "P" : "q")), 0, nod);
    neck(scarf(layer, -3, 10, -14), 0, nod);
    put(layer().blob([[-7, -7], [-4, -11], [3, -12], [8, -9], [7, -4], [0, -1.6], [-6, -3]], (u, v) => (u < 0.16 || v > 0.8 ? "9" : "0")), 0, up);
    put(plume(layer(), -1, -2, -9), 0, up - lift);
    put(tube(layer(), [[-1, -5, 1.4], [-7, -1, 1.3], [-11, -4 - wag, 1.1]], "0").blob([[-14, -4 - wag], [-12.4, -9 - wag], [-9.6, -5 - wag], [-11.4, -2.6 - wag]], "8"), 0, up);
  },
});

/** 불사조: 활짝 치켜든 불꽃 날개, 땅까지 끌리는 긴 꽁지깃, 가는 목과 불꽃 볏. 날아서 간다. */
const phoenix = bird({
  name: "불사조",
  stride: 16,
  tall: 31,
  leap: 4,
  spots: { top: [2, -24], mouth: [7, -10] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = walking ? beatOf(q) : 0;
    const up = walking ? -3 - riseOf(q) : 0;
    const nod = nodOf(v, up);
    const lick = q % 4 < 2 ? 0 : 1;
    // 꽁지깃 셋: 끝이 하얗게 타오른다
    for (const [ex, ey] of walking ? [[-13, -3], [-11, 1], [-5, 3]] : [[-13, -6], [-13, 0], [-7, 1]]) {
      put(tube(layer(), [[-2, -6, 2], [(ex - 4) / 2, ey / 2 - 2, 1.7], [ex + 1, ey + lick, 1.6]], (t, lit) => (t > 0.85 && lit > -0.4 ? "W" : t > 0.6 ? "Y" : t > 0.3 ? "D" : "B")), 0, up);
    }
    if (!walking) put(layer().rect(-1, -3, 2, 4, "G").rect(-1, 0, 3, 1, "G").rect(3, -3, 2, 4, "G").rect(3, 0, 3, 1, "G"));
    // 날개: 위로 갈수록 갈라지며 타오른다
    const tip = walking ? [-24, -17, -9][beat] : -25 - (q % 2);
    for (const s of [-1, 1]) {
      const x = (n: number) => side(s, n);
      put(layer().poly([[x(3), -12], [x(7), tip + 7], [x(9), tip], [x(10.6), tip + 4], [x(13), tip - 1], [x(13), tip + 5], [x(15), tip + 5], [x(13.6), tip + 10], [x(14.6), tip + 12], [x(10.6), tip + 15], [x(4), -5]], (u) => { const n = s < 0 ? 1 - u : u; return n > 0.74 ? "Y" : n > 0.38 ? "D" : "B"; }), 0, up);
    }
    put(layer().blob([[-4, -11], [1, -14], [5, -11], [6.4, -6], [3, -1.6], [-2, -1.6], [-5, -6]], (u) => (u < 0.26 ? "B" : "C")).blob([[0, -10], [4, -10], [5, -6], [2.4, -2.6], [0, -5]], "Y", true), 0, up);
    head(layer().rect(-1, -18, 5, 7, "C"), 0, nod);
    neck(scarf(layer, -4, 7, -14, { sag: 5 }), 0, nod);
    // 볏: 세 갈래 불꽃
    head(layer().poly([[-3, -21], [-5, -27 - lick], [-1, -25], [0, -31 + lick], [3, -26], [6, -30 - lick], [6, -22]], (_, v) => (v < 0.45 ? "Y" : "D")), 0, nod);
    const d = layer().blob([[-4, -20], [-2, -24], [1.6, -25], [5.4, -24], [7.4, -20], [5.4, -16.4], [1.6, -15.4], [-2, -16.4]], tones("B", "C", "D"));
    eyes(d, -1, 5, -22);
    head(d, 0, nod);
    head(layer().poly([[2, -19.4], [6, -19.4], [9.4, -16.4], [8, -15], [3, -16.6]], (_, v) => (v < 0.5 ? "y" : "G")), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const beat = walking ? beatOf(q) : 0;
    const up = walking ? -3 - riseOf(q) : 0, nod = nodOf(v, up);
    const lick = q % 4 < 2 ? 0 : 1;
    if (!walking) put(layer().rect(0, -3, 2, 3, "G").rect(5, -5, 2, 3, "G").rect(5, -3, 3, 1, "G").rect(0, -1, 3, 1, "G"));
    const tip = walking ? [-24, -17, -9][beat] : -25 - (q % 2);
    // 먼 날개는 머리 너머에 있다
    const wing = (s: number) => put(layer().poly(sided(s, [[1.5, -11], [7.5, tip + 7], [9.5, tip], [11.1, tip + 4], [13.5, tip - 1], [13.5, tip + 5], [15.5, tip + 5], [14.1, tip + 10], [15.1, tip + 12], [11.1, tip + 15], [2.5, -4]]), (u) => { const n = s < 0 ? 1 - u : u; return n > 0.74 ? "Y" : n > 0.38 ? "D" : "B"; }), 0, up);
    wing(1);
    head(layer().poly([[-2, -21], [-4, -27 - lick], [0, -25], [1, -31 + lick], [4, -26], [7, -30 - lick], [7, -22]], (_, v) => (v < 0.45 ? "Y" : "D")), 0, nod);
    head(layer().poly([[7, -20.4], [11.4, -17.4], [10, -16], [6, -17]], "y"), 0, nod);
    head(layer().blob([[-3, -20], [-1, -24], [2.6, -25], [6.4, -24], [8.4, -20], [6.4, -16.4], [2.6, -15.4], [-1, -16.4]], tones("B", "C", "D")).rect(0, -18, 5, 7, "C"), 0, nod);
    put(layer().blob([[-4, -11], [1, -14], [6, -11], [7, -6], [3, -1.6], [-2, -1.6], [-5, -6]], (u) => (u < 0.26 ? "B" : "C")), 0, up);
    wing(-1);
    neck(scarf(layer, -3, 8, -15), 0, nod);
    // 꽁지깃 셋이 등에서 이쪽으로 길게 끌린다
    for (const [ex, ey] of walking ? [[-13, -1], [-2, 4], [-9, 4]] : [[-13, -3], [-1, 3], [-8, 3]]) {
      put(tube(layer(), [[1, -7, 2.2], [(ex - 1) / 2, ey / 2 - 3, 1.9], [ex + 1, ey + lick - 1, 1.7]], (t, lit) => (t > 0.85 && lit > -0.4 ? "W" : t > 0.6 ? "Y" : t > 0.3 ? "D" : "B")), 0, up);
    }
  },
});

/** 아기 공룡: 머리에 알껍데기, 큰 턱과 짧은 앞발, 등의 돌기와 굵은 꼬리. 두 발로 쿵쿵 걷는다. */
const dino = upright({
  name: "아기 공룡",
  stride: 12,
  tall: 32,
  arms: { far: "b", near: "O", at: [-6, 6, -10] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const wag = walking ? (q % 12 < 6 ? 0 : 1) : 0;
    const plates = layer();
    for (const [x, y] of [[-12, -8 - wag], [-9, -8], [-7, -12], [-7, -17]]) plates.poly([[x - 1, y + 3], [x - 2.4, y - 2], [x + 3, y + 1]], "y");
    put(plates, 0, up);
    put(tube(layer(), [[-1, -5, 4], [-8, -3.6, 3], [-13.4, -5 - wag, 1.1]], (_, lit) => (lit > 0.1 ? "O" : "b")), 0, up);
    feet(pen, v, [[3, 0, 6, true], [-4, 2, 0, false]], 5, 4, "O", "b");
    put(layer().blob([[-6, -9], [-2, -13], [4, -13], [8, -8], [6, -2.4], [-3, -2.4]], (u) => (u < 0.24 ? "b" : "O")).blob([[0, -11], [5, -11], [7.4, -7], [5, -2], [1, -2.6]], "q", true).rect(1, -6, 6, 1, "P").rect(1, -4, 6, 1, "P"), 0, up);
    neck(layer().blob([[-6, -12.6], [8, -12.6], [8, -9], [2, -6.6], [-6, -9]], SCARF), 0, nod);
    arms(layer().rect(-1, -6, 3, 2, "b").rect(2, -5, 1, 1, "q").rect(6, -6, 3, 2, "O").rect(9, -5, 1, 1, "q"), 0, nod);
    const d = layer().blob([[-7, -17], [-5, -23], [1, -25], [6, -23.6], [10, -21.4], [13.4, -18.6], [13.8, -14], [10, -11.4], [2, -10.6], [-5, -12]], tones("b", "O", "O"));
    d.blob([[0, -13], [6, -14.6], [13.6, -14.6], [11, -10], [2, -10]], "q", true).rect(5, -14, 8, 1, "a").rect(4, -15, 1, 1, "a").rect(10, -13, 1, 1, "e").rect(12, -18, 1, 1, "a");
    eyes(d, -1, 6, -20, 4);
    d.rect(-6, -19, 2, 1, "a").rect(-6, -17, 3, 1, "a").rect(-3, -15, 2, 1, "z");
    head(d, 0, nod);
    head(layer().poly([[-7, -22], [-5, -27], [0, -30], [5, -28], [8, -23], [5.4, -21.4], [3, -24], [0.6, -21.4], [-2, -24], [-4.4, -21]], (u) => (u < 0.24 ? "P" : "q")).rect(-1, -28, 2, 1, "7").rect(3, -26, 2, 1, "7").rect(-4, -26, 1, 1, "7"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up);
    const wag = walking ? (q % 12 < 6 ? 0 : 1) : 0;
    feet(pen, v, solesBack(v), 5, 4, "O", "b");
    arms(layer().rect(7, -9, 3, 2, "O").rect(10, -9, 1, 1, "q"), 0, nod);
    const d = layer().blob([[-7, -17], [-5, -23], [1, -25], [6, -23.6], [10, -21.4], [13.4, -19.6], [14, -15], [10, -12.4], [2, -10.6], [-5, -12]], tones("b", "O", "O"));
    d.poly([[10, -15.6], [15, -16.4], [14, -11], [8, -11]], "q", true).rect(10, -16, 4, 1, "a").rect(12, -19, 1, 1, "a");
    head(d, 0, nod);
    head(layer().poly([[-7, -22], [-5, -27], [0, -30], [5, -28], [8, -23], [5.4, -21.4], [3, -24], [0.6, -21.4], [-2, -24], [-4.4, -21]], (u) => (u < 0.24 ? "P" : "q")).rect(-3, -28, 2, 1, "7").rect(2, -27, 2, 1, "7").rect(-1, -25, 1, 1, "7"), 0, nod);
    neck(scarf(layer, -6, 9, -13), 0, nod);
    put(layer().blob([[-7, -6], [-5, -10.6], [1, -12], [7, -10], [8, -5], [4, -1.4], [-4, -1.4]], tones("b", "O", "O")), 0, up);
    // 굵은 꼬리가 이쪽으로 오고, 등에서 꼬리 끝까지 돌기가 선다
    put(tube(layer(), [[1, -5, 4.4], [-7, -1.6, 3.2], [-13, -4 - wag, 1.2]], (_, lit) => (lit > -0.2 ? "O" : "b")), 0, up);
    const plates = layer();
    for (const [x, y] of [[2, -10], [0, -6], [-4, -4], [-8, -3], [-12, -5 - wag]]) plates.poly([[x - 2, y + 1.4], [x, y - 2.6], [x + 2, y + 1.4]], "y");
    put(plates, 0, up);
    head(layer().poly([[-4, -18], [-2, -21], [0, -18]], "y").poly([[-4, -14], [-2, -17], [0, -14]], "y"), 0, nod);
  },
});

/** 케르베로스: 한 몸에 강아지 머리 셋. 양옆의 둘은 뒤에서 바깥을 보고, 가운데가 앞에 온다. */
const cerberus = four({
  name: "케르베로스",
  stride: 12,
  tall: 30,
  leap: 3,
  spots: (v) => ({ top: v.cargo === "planks" ? [2, v.back ? -29 : -26] : v.back ? [2, -26] : [1, -21] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nods = walking ? [up, q % 12 < 6 ? 0 : -1, q % 12 < 6 ? -1 : 0] : [-(q % 2), 0, -((q + 1) % 2)];
    feet(pen, v, [[5, 0, 6, true], [-6, -1, 0, true]], 3, 5, "i", "i", "8");
    put(tube(layer(), [[-6, -6, 1.6], [-11, -5, 1.4], [-13, -9 - (q % 2), 0.9]], "I"), 0, up);
    put(layer().blob([[-8, -8], [-4, -13], [5, -13], [9, -8], [7, -3.4], [-6, -3.4]], tones("i", "I", "m")), 0, up);
    feet(pen, v, [[2, 2, 0, false], [-6, 2, 6, false]], 4, 6, "I", "i", "9");
    const face = (cx: number, cy: number, r: number, look: number, dy: number) => {
      const d = layer();
      // 쫑긋한 귀와 밤색 눈썹, 밤색 주둥이
      d.poly([[cx - r, cy], [cx - r - 0.4, cy - r - 4], [cx - 0.6, cy - r + 0.6]], "i").poly([[cx + r, cy], [cx + r + 0.4, cy - r - 4], [cx + 0.6, cy - r + 0.6]], "I");
      ball(d, cx, cy, r, r, tones("i", "I", "m"));
      d.blob([[cx + look - 2.6, cy + 2.6], [cx + look, cy + 0.4], [cx + look + 2.6, cy + 2.6], [cx + look, cy + r]], "0", true);
      const left = Math.round(cx + look) - 3;
      for (const x of [left - (r > 5 ? 1 : 0), left + 4]) (r > 5 ? d.rect(x, cy - 3, 2, 1, "9") : d).rect(x, cy - 2, 2, 3, "Y").rect(x + (look < 0 ? 0 : 1), cy - 2, 1, 3, "K");
      d.rect(Math.round(cx + look) - 1, cy + 1, 2, 1, "K");
      head(d, 0, dy);
    };
    face(-8.5, -19, 5, -1, nods[1]);
    face(9.5, -19, 5, 1, nods[2]);
    neck(layer().blob([[-10, -12], [0.5, -10], [11, -12], [10, -8], [0.5, -5.4], [-9, -8]], SCARF), 0, up);
    face(0.5, -15, 6, 0, nods[0]);
    head(layer().rect(0, -10, 2, 2, "z"), 0, nods[0]);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nods = walking ? [up, q % 12 < 6 ? 0 : -1, q % 12 < 6 ? -1 : 0] : [-(q % 2), 0, -((q + 1) % 2)];
    feet(pen, v, pawsBack(v), 4, 6, "I", "i", "9");
    // 가운데 머리가 가장 멀다. 양옆의 둘은 바깥을 본다
    const nape = (cx: number, cy: number, r: number, look: number, dy: number) => {
      const d = layer().blob([[cx + look * (r - 2), cy - 1], [cx + look * (r + 1.2), cy], [cx + look * (r + 1), cy + 3], [cx + look * (r - 2), cy + 3.6]], "0");
      d.poly([[cx - r, cy], [cx - r - 0.4, cy - r - 4], [cx - 0.6, cy - r + 0.6]], "i").poly([[cx + r, cy], [cx + r + 0.4, cy - r - 4], [cx + 0.6, cy - r + 0.6]], "I");
      ball(d, cx, cy, r, r, tones("i", "I", "m"));
      head(d, 0, dy);
    };
    nape(1.5, -21, 6, 1, nods[0]);
    nape(-7.5, -17, 4.6, -1, nods[1]);
    nape(9.5, -17, 4.6, 1, nods[2]);
    neck(scarf(layer, -10, 12, -13), 0, up);
    put(layer().blob([[-8, -6], [-5, -10], [1, -11], [8, -9.6], [9, -5], [4, -1.6], [-4, -1.4]], tones("i", "I", "m")), 0, up);
    put(tube(layer(), [[-1, -5, 1.7], [-7, -3, 1.6], [-11, -7 - (q % 2), 1]], "I"), 0, up);
  },
});

export const MYTH = { unicorn, griffin, phoenix, dino, cerberus };
