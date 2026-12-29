// 숲의 네발과 두 발 짐승. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Fill, Point } from "../dots";
import { four, type Limbs, low, sitter, upright } from "../forms";
import { ball, bob, eyes, feet, hop, nodOf, pawsBack, SCARF, scarf, solesBack, tones } from "../limbs";
import type { View } from "../petparts";

/** 너구리: 두 발로 서고, 눈가가 검고, 줄무늬 꼬리. 뒤뚱거린다. */
const raccoon = upright({
  name: "너구리",
  stride: 12,
  tall: 28,
  arms: { far: "t", near: "t" },
  spots: { hug: [1, 0] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = walking ? (q % 6 < 3 ? -1 : 0) : -(q % 2);
    const wag = walking && q % 12 < 6 ? 1 : 0;
    put(layer().blob([[-4, -3], [-10, -2], [-15, -5], [-16, -11 + wag], [-13, -14 + wag], [-10, -10], [-4, -8]], (u, v) => (Math.floor(v * 4.9 + (1 - u) * 0.6) % 2 ? "t" : "U")));
    feet(pen, v, [[2, 0, 6, true], [-5, 1, 0, false]], 4, 4, "T", "t");
    put(layer().blob([[-6, -12], [0, -13], [7, -12], [8, -6], [5, -2], [-4, -2], [-7, -6]], (u) => (u < 0.3 ? "T" : "u")).blob([[-3, -9], [4, -9], [5, -5], [1, -2.6], [-3, -5]], "U", true), 0, walking ? up : 0);
    const swing = walking ? (q % 12 < 6 ? 1 : -1) : 0;
    arms(layer().rect(-8, -9, 3, 5, "t"), 0, swing);
    arms(layer().rect(6, -9, 3, 5, "t"), 0, -swing);
    neck(layer().blob([[-6, -12], [7, -12], [7, -9], [0.5, -7.6], [-6, -9]], SCARF), 0, up);
    const d = layer();
    d.blob([[-9, -21], [-9, -26], [-5, -26], [-3, -22]], "T").blob([[4, -22], [6, -26], [10, -26], [10, -21]], "u").rect(-7, -24, 2, 2, "t").rect(7, -24, 2, 2, "t");
    d.blob([[-8, -20], [-3, -23.4], [4, -23.4], [9, -20], [12, -14.6], [6, -11], [0.5, -10], [-5, -11], [-11, -14.6]], (u, v) => (v < 0.4 && u > 0.5 ? "U" : "u"));
    d.poly([[-12, -13], [-7, -19], [0, -17.4], [1, -17.4], [8, -19], [13, -13], [6, -13.4], [0.5, -15], [-5, -13.4]], "t", true);
    d.blob([[-7, -12], [-3, -14], [0.5, -16.4], [4, -14], [8, -12], [4, -10], [-3, -10]], "q", true).rect(0, -20, 1, 4, "t");
    d.rect(-7, -21, 4, 1, "q").rect(5, -21, 4, 1, "q");
    for (const x of [-5, 4]) d.rect(x, -18, 3, 3, "q").rect(x + 1, -18, 2, 3, "K").rect(x + 2, -18, 1, 1, "e");
    d.rect(0, -14, 2, 2, "K");
    head(d, 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = nodOf(v, bob(v)), swing = walking ? (q % 12 < 6 ? 1 : -1) : 0, wag = walking && q % 12 < 6 ? 1 : 0;
    feet(pen, v, solesBack(v), 4, 4, "T", "t");
    const d = layer().blob([[-9, -21], [-9, -26], [-5, -26], [-3, -22]], "T").blob([[4, -22], [6, -26], [10, -26], [10, -21]], "u");
    d.blob([[-9, -17], [-5, -22.4], [0.5, -23.6], [6, -22.4], [10, -17], [7, -11], [0.5, -10], [-6, -11]], tones("T", "u", "U"));
    // 볼 뒤로 비어져 나온 눈가와 주둥이
    d.poly([[7, -19], [12, -17], [12, -13], [7, -12]], "t", true).blob([[9, -15.6], [12.6, -14.6], [12, -12], [8, -11.6]], "q");
    head(d, 0, up);
    put(layer().blob([[-7, -11], [0.5, -13], [8, -11], [8, -5], [5, -1.4], [-4, -1.4], [-7, -5]], tones("T", "u", "u")), 0, walking ? up : 0);
    arms(layer().rect(-9, -9, 3, 5, "t"), 0, swing);
    arms(layer().rect(7, -9, 3, 5, "t"), 0, -swing);
    neck(scarf(layer, -6, 7, -12), 0, up);
    put(layer().blob([[1, -5], [-4, -2], [-9, -3], [-13, -8 + wag], [-13, -14 + wag], [-10, -15 + wag], [-7, -10], [-3, -8]], (u, v) => (Math.floor(v * 4.9 + (1 - u) * 0.6) % 2 ? "t" : "U")));
  },
});

/** 다람쥐: 머리 위까지 말려 올라간 큰 꼬리. 두 발로 서고, 갈 때는 낮게 엎드려 물결치듯 달린다. */
const squirrel = sitter({
  name: "다람쥐",
  stride: 20,
  tall: 28,
  leap: 5,
  arms: { far: "8", near: "8", at: [-6, 5, -9] },
  spots: { top: [1, -24], mouth: [4, -7] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const { up, x: ahead, y: sole } = hop(v, 4);
    const wag = walking ? Math.round(Math.sin((q / 20) * Math.PI * 2)) : 0;
    const nod = nodOf(v, up);
    const x = walking ? -2 : 0;
    // 꼬리와 머리 사이를 띄워서 검은 윤곽만으로도 말린 꼬리가 보인다
    put(layer().blob([[-3, -3], [-9, -2], [-14, -5], [-16, -13], [-15, -22 + wag], [-10, -27 + wag], [-5, -26.4 + wag], [-4, -23.4 + wag], [-8.6, -21 + wag], [-10, -15], [-8, -9]], (u) => (u < 0.24 || u > 0.6 ? "8" : "0")), x + (walking ? 2 : 0), up);
    if (walking) {
      put(layer().line(-3, -5, -4 + ahead, -1, "8", 3).rect(-6 + ahead, -1, 5, 2, "8"), 0, sole);
      put(layer().line(4, -6, 5 + ahead, 0, "8", 2).rect(4 + ahead, 0, 3, 2, "8"), 0, sole);
      put(layer().blob([[-7, -8], [-1, -12], [6, -10], [7, -4], [0, -2], [-6, -2]], tones("8", "9", "9")), 0, up);
    } else {
      put(layer().rect(-5, -1, 5, 2, "8").rect(2, -1, 5, 2, "8"));
      put(layer().blob([[-5, -11], [0, -13], [5, -11], [7, -5], [5, -1], [-4, -1], [-6, -5]], tones("8", "9", "9")).blob([[0, -10], [4, -10], [4.6, -4], [2, -1.6], [-1, -4]], "q", true));
      arms(layer().rect(-1, -7, 2, 3, "8").rect(4, -7, 2, 3, "8"));
    }
    const [hx, hy] = walking ? [4, 3] : [0, 0];
    // 작고 뾰족한 술이 달린 귀, 볼이 불룩한 둥근 얼굴
    const d = layer().poly([[-4, -18], [-3.6, -25.4], [-0.6, -20]], "8").poly([[2.6, -20], [5.6, -25.4], [6, -18]], "8");
    d.blob([[-6, -15], [-4, -20], [1, -21.6], [6, -20], [8.6, -15], [6, -11], [1, -9.8], [-4, -11]], tones("8", "9", "9"));
    d.blob([[-4, -12.6], [-1, -14.6], [2, -15.4], [5, -14.6], [8, -12.6], [4, -9.8], [-1, -9.8]], "q", true);
    eyes(d, -2, 5, -18);
    d.rect(2, -15, 2, 1, "K").rect(2, -12, 1, 2, "q").rect(3, -12, 1, 2, "q");
    head(d, hx, nod + hy);
    neck(layer().blob([[-5, -11], [7, -11], [6, -8.6], [1, -7.6], [-4, -8.6]], SCARF), hx, nod + hy + 1);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const { up, x: ahead, y: sole } = hop(v, 4);
    const wag = walking ? Math.round(Math.sin((q / 20) * Math.PI * 2)) : 0;
    const nod = nodOf(v, up);
    const [hx, hy] = walking ? [5, 1] : [2, 0];
    const d = layer().poly([[-4, -18], [-3.6, -25.4], [-0.6, -20]], "8").poly([[2.6, -20], [5.6, -25.4], [6, -18]], "8");
    d.blob([[-6, -15], [-4, -20], [1, -21.6], [6, -20], [8.6, -15], [6, -11], [1, -9.8], [-4, -11]], tones("8", "9", "9")).blob([[6, -16], [9.6, -15], [9, -12], [5, -11.4]], "q");
    head(d, hx, nod + hy);
    if (walking) {
      put(layer().line(5, -7, 6 + ahead, -3, "8", 2).rect(5 + ahead, -3, 3, 2, "8"), 0, sole);
      put(layer().line(-3, -5, -4 + ahead, -1, "8", 3).rect(-6 + ahead, 0, 5, 2, "8"), 0, sole);
    } else put(layer().rect(-5, 0, 5, 2, "8").rect(3, -2, 5, 2, "8"));
    neck(scarf(layer, -4, 7, -12), hx, nod + hy);
    put(layer().blob(walking ? [[-6, -7], [0, -12], [7, -11], [7, -5], [0, -2], [-5, -2]] : [[-4, -11], [1, -13], [6, -11], [8, -5], [5, -1], [-4, -1], [-6, -5]], tones("8", "9", "9")), 0, up);
    // 등을 덮는 꼬리
    put(layer().blob([[2, -2], [-5, -1], [-11, -5], [-14, -13], [-13, -22 + wag], [-8, -27 + wag], [-3, -26 + wag], [-2, -23 + wag], [-6, -20 + wag], [-5, -13], [0, -8]], (u) => (u < 0.24 || u > 0.7 ? "8" : "0")), 0, up);
  },
});

/** 고슴도치의 가시 등: (x, y)를 두른 톱니 n개. sweep: 왼쪽 바닥에서 시계 방향으로 도는 만큼(1이 반 바퀴). */
function quills(d: Dots, x: number, y: number, sweep: number, n: number) {
  const spikes: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const turn = Math.PI * (1.08 - (i / n) * sweep), mid = turn - Math.PI * 0.055;
    spikes.push([x + Math.cos(turn) * 9.4, y - Math.sin(turn) * 10.4]);
    if (i < n) spikes.push([x + Math.cos(mid) * 12.4, y - Math.sin(mid) * 14]);
  }
  return d.poly([...spikes, [x + 9, y + 1], [x - 8, y + 2]], (u, v) => (u < 0.22 || v > 0.8 ? "l" : "L"));
}

/** 고슴도치: 낮고 둥근 가시 등, 뾰족한 코. 짧은 발로 종종거린다. */
const hedgehog = low({
  name: "고슴도치",
  stride: 8,
  tall: 19,
  spots: { saddle: [-2, -17] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = walking ? up : q % 2;
    feet(pen, v, [[5, 0, 4, true], [-5, 0, 0, true], [2, 2, 0, false], [-8, 1, 4, false]], 3, 4, "r", "k");
    const d = quills(layer(), -2, -4, 0.98, 9);
    for (const [x, y] of [[-8, -8], [-4, -12], [1, -14], [-3, -7], [2, -9], [-7, -4]]) d.line(x, y, x - 1, y - 2, "r");
    put(d, 0, up);
    neck(layer().blob([[1, -4.6], [7, -5], [9, -3], [5, -0.8], [0, -1.6]], SCARF), 0, up);
    const f = layer().blob([[0, -8], [2, -12], [6, -12.4], [10, -9.4], [13.6, -6.8], [13, -5], [8, -3.4], [2, -4]], (u) => (u < 0.2 ? "P" : "q")).blob([[0, -11], [1, -14], [4, -13.6], [4, -10.6]], "k");
    eyes(f, 4, 8, -10, 3);
    f.rect(12, -7, 2, 2, "K").rect(5, -6, 2, 1, "z");
    head(f, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? up : q % 2;
    feet(pen, v, [[4, -4, 4, true], [-7, -1, 0, true], [6, -2, 0, false], [-3, 1, 4, false]], 3, 4, "r", "k");
    // 가시 뒤로 내민 뾰족한 코
    const f = layer().blob([[3, -10], [7, -13], [10.6, -11], [15, -8.4], [14.4, -6.4], [9, -5], [3, -5.4]], "q").blob([[4, -13], [6, -15.4], [8.6, -14], [8, -11.4]], "k");
    head(f.rect(14, -9, 2, 2, "K"), 0, nod);
    neck(scarf(layer, 5, 13, -6, { sag: 4 }), 0, up);
    const d = quills(layer(), -1.4, -5.4, 1.2, 11);
    for (const [x, y] of [[-8, -7], [-6, -12], [-1, -15], [4, -12], [-3, -9], [2, -7], [6, -7], [-6, -4], [0, -4]]) d.line(x, y, x - 1, y - 2, "r");
    put(d, 0, up);
  },
});

/** 늑대: 삐죽삐죽한 목 갈기와 볼털, 선 귀, 노란 눈. 꼬리를 늘어뜨리고 긴 다리로 성큼성큼 걷는다. */
const wolf = four({
  name: "늑대",
  stride: 16,
  tall: 30,
  spots: { top: [2, -26] },
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v);
    const nod = nodOf(v, up);
    put(layer().poly([[-6, -13], [-11, -12], [-14, -8], [-15, -2], [-13, 1], [-11, -1], [-9, -5], [-6, -8]], (_, v) => (v > 0.72 ? "U" : "T")), 0, up);
    feet(pen, v, [[5, 0, 8, true], [-5, -1, 0, true]], 3, 9, "T", "t");
    feet(pen, v, [[1, 2, 0, false], [-9, 0, 8, false]], 3, 9, "u", "t", "U");
    put(layer().blob([[-10, -13], [-4, -14], [5, -14], [7, -9], [3, -6], [-4, -7], [-10, -7]], (_, v) => (v < 0.4 ? "u" : "T")), 0, up);
    // 가슴까지 내려오는 갈기
    put(layer().poly([[-7, -14], [-8, -9], [-5, -10], [-4, -5], [-1, -8], [2, -3], [5, -8], [8, -5], [8, -10], [11, -9], [10, -14]], (u) => (u < 0.3 ? "u" : "U")), 0, up);
    neck(scarf(layer, -5, 9, -11, { mid: 2.5 }), 0, nod);
    const d = layer();
    d.poly([[-7, -18], [-7, -29], [-5, -29], [0, -21]], "T").poly([[4, -21], [9, -29], [11, -29], [11, -18]], "u").poly([[-5.4, -20], [-5.4, -26], [-2, -21]], "t").poly([[6, -21], [9.4, -26], [9.4, -20]], "t");
    d.poly([[-6, -21], [-2, -23.4], [6, -23.4], [10, -21], [11, -17], [14, -14], [11, -13.6], [11.6, -10.6], [7, -11], [2, -9], [-3, -11], [-7.6, -10.6], [-7, -13.6], [-10, -14], [-7, -17]], tones("T", "u", "u"));
    d.poly([[-10, -14], [-5, -15], [0, -14], [2, -18], [4, -14], [9, -15], [14, -14], [11, -9], [-7, -9]], "q", true);
    d.poly([[0, -24], [4, -24], [2.6, -17], [1.4, -17]], "t", true);
    for (const x of [-4, 6]) d.rect(x, -18, 3, 2, "y").rect(x + 1, -18, 1, 2, "K").rect(x, -19, 3, 1, "t");
    d.rect(1, -14, 3, 2, "K").rect(0, -11, 5, 1, "P");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = walking && q % 16 < 8 ? 1 : 0;
    feet(pen, v, pawsBack(v), 3, 9, "u", "t", "U");
    const d = layer();
    d.poly([[-7, -18], [-7, -29], [-5, -29], [0, -21]], "T").poly([[4, -21], [9, -29], [11, -29], [11, -18]], "u");
    // 뾰족한 주둥이와 볼털
    d.poly([[9, -17], [16, -14], [15.6, -11.4], [9, -10.6]], "q").rect(15, -14, 2, 2, "K");
    d.poly([[-6, -21], [-2, -23.4], [6, -23.4], [10, -21], [11, -17], [13, -13.6], [10.6, -13], [10.6, -10], [7, -11], [2, -9], [-3, -11], [-7.6, -10], [-7, -13], [-10, -13.6], [-7, -17]], tones("T", "u", "U"));
    d.poly([[0, -24], [4, -24], [3.4, -15], [2, -12], [0.6, -15]], "t", true);
    head(d, 0, nod);
    neck(scarf(layer, -5, 10, -13, { sag: 5 }), 0, nod);
    // 등줄기의 짙은 털
    put(layer().poly([[-8, -7], [-7, -10], [-4, -9], [-3, -11.4], [0, -10], [2, -12], [4, -10], [7, -11.4], [9, -8], [6, -5], [-3, -4], [-8, -5]], tones("T", "u", "U")).poly([[0, -12], [4, -12], [1, -5], [-3, -5]], "T", true), 0, up);
    // 늘어뜨린 꼬리
    put(layer().poly([[-2, -9], [-6, -10], [-10, -7], [-12 + wag, -2], [-11 + wag, 1], [-9 + wag, 0], [-6, -2], [-3, -5]], (_, v) => (v > 0.7 ? "U" : "T")), 0, up);
  },
});

/** 아기 곰: 어깨가 솟은 묵직한 네발, 둥근 귀, 큰 주둥이. 어기적어기적 걷는다. */
const bear = four({
  name: "아기 곰",
  stride: 16,
  tall: 26,
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = walking ? -up : -(q % 2);
    put(ball(layer(), -11, -11, 2, 2, "L"), 0, up);
    feet(pen, v, [[5, 0, 8, true], [-5, -1, 0, true]], 5, 6, "L", "l");
    feet(pen, v, [[0, 2, 0, false], [-10, 0, 8, false]], 5, 7, "L", "l", "k");
    put(layer().blob([[-11, -10], [-8, -15], [0, -17], [7, -14], [9, -8], [4, -4], [-6, -4], [-11, -5]], (u, v) => (v < 0.36 ? "k" : u < 0.2 ? "l" : "L")), 0, up);
    neck(scarf(layer, -5, 11, -10, { mid: 3.5 }), 0, up);
    const d = layer();
    for (const x of [-4.6, 10.6]) { ball(d, x, -21, 3.6, 3.6, x < 0 ? "L" : "k"); ball(d, x, -20.6, 1.6, 1.6, "r"); }
    d.blob([[-7, -15], [-5, -20], [3, -22.6], [11, -20], [13, -15], [10, -10.4], [3, -8.4], [-4, -10.4]], tones("L", "k", "k"));
    ball(d, 4, -12.4, 5, 3.9, "F", true);
    eyes(d, -2, 8, -18);
    d.rect(2, -16, 4, 2, "K").rect(3, -14, 2, 1, "K").rect(4, -13, 1, 2, "L").rect(2, -11, 5, 1, "L");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? -up : -(q % 2);
    feet(pen, v, pawsBack(v), 5, 7, "L", "l", "k");
    const d = layer();
    for (const x of [-4.6, 10.6]) ball(d, x, -21, 3.6, 3.6, x < 0 ? "L" : "k");
    d.blob([[10, -17], [15, -16], [15.4, -12.6], [10, -11]], "F").rect(14, -17, 2, 2, "K");
    d.blob([[-7, -15], [-5, -20], [3, -22.6], [11, -20], [13, -15], [10, -10.4], [3, -8.4], [-4, -10.4]], tones("L", "k", "k"));
    head(d, 0, nod);
    neck(scarf(layer, -5, 12, -13, { sag: 5.6 }), 0, up);
    put(layer().blob([[-10, -7], [-6, -11.4], [1, -12.4], [8, -11], [10, -7], [6, -2.6], [-4, -1.4], [-10, -3.6]], (u, v) => (v < 0.36 ? "k" : u < 0.2 ? "l" : "L")), 0, up);
    put(ball(layer(), -3.6, -8, 2.6, 2.4, "r"), 0, up);
  },
});

/** 레서판다의 두 팔: 머리 옆으로 번쩍 든다. 발자국을 살필 때는 내린다. */
function cheer({ layer, arms }: Limbs, { act, q }: View) {
  const wave = q % 2;
  if (act === "sniff") arms(layer().line(-6, -10, -9, -5, "t", 3).line(5, -10, 8, -5, "t", 3));
  else arms(layer().line(-6, -10, -12, -13, "t", 3).line(-12, -13, -13, -19 - wave, "t", 3).rect(-13, -21 - wave, 3, 2, "T").line(5, -10, 11, -13, "t", 3).line(11, -13, 12, -19 - wave, "t", 3).rect(12, -21 - wave, 3, 2, "T"));
}

/** 레서판다: 두 팔을 번쩍 들고 선다. 붉은 털, 검은 배와 팔다리, 흰 귀와 볼. 갈 때는 네발로 낮게 걷고 굵은 줄무늬 꼬리를 끈다. */
const redPanda = sitter({
  name: "레서판다",
  stride: 12,
  tall: 26,
  spots: { hug: [1, 1] },
  arms: { far: "t", near: "t" },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const rings: Fill = (u, v) => (Math.floor((1 - u) * 3.4 + v * 2.6) % 2 ? "D" : "B");
    if (walking) {
      put(layer().blob([[-7, -10], [-11, -12], [-15, -11], [-16, -7], [-13, -5], [-7, -6]], (u) => (Math.floor(u * 5) % 2 ? "D" : "B")), 0, up);
      feet(pen, v, [[5, 0, 6, true], [-4, -1, 0, true], [1, 2, 0, false], [-8, 0, 6, false]], 3, 5, "T", "t");
      put(layer().blob([[-9, -10], [-3, -12.6], [6, -12], [8, -7], [3, -4], [-5, -4], [-9, -6]], (_, v) => (v > 0.7 ? "t" : v < 0.35 ? "D" : "C")), 0, up);
    } else {
      put(layer().blob([[-4, -4], [-9, -1], [-12, -2], [-13.4, -7], [-12, -11], [-9, -10], [-8.6, -6], [-4, -8]], rings));
      put(layer().rect(-5, -3, 4, 5, "t").rect(3, -3, 4, 5, "t"));
      put(layer().blob([[-5, -12], [1, -13], [7, -12], [8, -6], [5, -1.4], [-3, -1.4], [-6, -6]], (u) => (u < 0.2 ? "B" : "C")).blob([[-2, -12], [4, -12], [5.6, -6], [3, -1], [-1, -1], [-3.6, -6]], "t", true));
      cheer(pen, v);
    }
    const x = walking ? 2 : 0;
    neck(scarf(layer, -5, 7, -11, { mid: 1.5 }), x, nod);
    const d = layer();
    // 희고 둥글넓적한 귀
    d.poly([[-8, -17], [-9, -23], [-7, -25], [-4, -24], [-1, -20]], "q").poly([[3, -20], [6, -24], [9, -25], [11, -23], [10, -17]], "q").poly([[-6.4, -19], [-7, -22.4], [-3.6, -21]], "A").poly([[5.6, -21], [9, -22.4], [8.4, -19]], "A");
    d.blob([[-8, -15], [-5, -20], [1, -21.4], [7, -20], [10, -15], [7, -10.4], [1, -8.8], [-5, -10.4]], tones("B", "C", "D"));
    d.blob([[-9, -14], [-5, -15.4], [-3, -12], [-6, -9]], "q", true).blob([[11, -14], [7, -15.4], [5, -12], [8, -9]], "q", true);
    d.rect(-5, -19, 3, 1, "q").rect(4, -19, 3, 1, "q").rect(-3, -14, 1, 4, "B").rect(5, -14, 1, 4, "B");
    ball(d, 1.5, -12, 2.9, 2.6, "q", true);
    eyes(d, -4, 5, -17);
    d.rect(1, -14, 2, 1, "K").rect(1, -13, 1, 1, "K");
    head(d, x, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking } = v;
    const up = bob(v), nod = nodOf(v, up), x = walking ? 2 : 0;
    if (walking) feet(pen, v, pawsBack(v), 3, 5, "T", "t");
    else {
      put(layer().rect(-5, -3, 4, 5, "t").rect(3, -4, 4, 5, "t"));
      cheer(pen, v);
    }
    const d = layer().poly([[-8, -17], [-9, -23], [-7, -25], [-4, -24], [-1, -20]], "q").poly([[3, -20], [6, -24], [9, -25], [11, -23], [10, -17]], "q").poly([[-6.4, -19], [-7, -22], [-3.6, -21]], "B").poly([[5.6, -21], [9, -22], [8.4, -19]], "B");
    d.blob([[8, -15], [12.4, -14], [12, -10.6], [6, -10.6]], "q");
    d.blob([[-8, -15], [-5, -20], [1, -21.4], [7, -20], [10, -15], [7, -10.4], [1, -8.8], [-5, -10.4]], tones("B", "C", "D"));
    head(d, x, nod);
    neck(scarf(layer, -5, 8, -12), x, nod);
    put(layer().blob(walking ? [[-7, -8], [-3, -11], [5, -12], [9, -9], [6, -4], [-3, -3], [-7, -5]] : [[-6, -7], [-3, -11], [1, -11.6], [5, -11], [8, -7], [6, -1.4], [-4, -1.4]], (u, v) => (v > 0.82 ? "t" : u < 0.2 ? "B" : v < 0.4 ? "D" : "C")), 0, up);
    // 굵은 줄무늬 꼬리
    put(layer().blob([[0, -8], [-5, -10], [-11, -9], [-14.6, -5], [-14, -1], [-10, 0], [-5, -2], [0, -4]], (u, v) => (Math.floor((1 - u) * 5.4 + v * 0.8) % 2 ? "D" : "A")), 0, walking ? up : 0);
  },
});

/** 판다: 발바닥을 내밀고 주저앉은 흑백 덩어리, 처진 눈가 무늬. 두 발로 뒤뚱거린다. */
const panda = upright({
  name: "판다",
  stride: 12,
  tall: 27,
  spots: (v) => ({ hug: v.back ? [4, 0] : [1, 1] }),
  arms: { far: "t", near: "T", at: [-9, 8, -11] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const tip = walking ? (q % 12 < 6 ? 1 : 0) : 0;
    const nod = walking ? bob(v) : -(q % 2);
    if (walking) feet(pen, v, [[2, 1, 6, true], [-7, 2, 0, false]], 6, 4, "T", "t");
    put(layer().blob([[-8, -12], [1, -14], [10, -12], [12, -6], [8, -0.4], [-6, -0.4], [-10, -6]], (u, v) => (v < 0.4 ? "t" : u < 0.22 ? "P" : "q")), 0, walking ? nod - 1 : 0);
    if (!walking) for (const x of [-7.5, 9.5]) {
      const d = ball(layer(), x, -1.4, 4, 3.6, "t");
      d.rect(Math.floor(x) - 1, -2, 3, 2, "z").rect(Math.floor(x) - 2, -4, 1, 1, "z").rect(Math.floor(x), -4, 1, 1, "z").rect(Math.floor(x) + 2, -4, 1, 1, "z");
      put(d);
    }
    const swing = walking ? (tip ? 1 : -1) : 0;
    arms(layer().blob([[-8, -12], [-11, -8], [-10, -4], [-7, -5], [-5, -10]], "t"), 0, swing);
    arms(layer().blob([[10, -12], [13, -8], [12, -4], [9, -5], [7, -10]], "T"), 0, -swing);
    neck(scarf(layer, -6.5, 9.5, -11, { mid: 2 }), 0, nod);
    const d = layer();
    for (const x of [-7, 10]) ball(d, x, -22, 3.7, 3.7, x < 0 ? "t" : "T");
    d.blob([[-9, -16], [-6, -21.6], [1.5, -23.6], [9, -21.6], [12, -16], [9, -10.6], [1.5, -8.8], [-6, -10.6]], (u) => (u < 0.18 ? "P" : "q"));
    // 바깥쪽으로 처진 검은 눈가
    d.blob([[-3, -19], [0, -18], [-1, -15], [-4, -12.6], [-6.6, -13.6], [-6, -17]], "t").blob([[6, -19], [9, -17], [9.6, -13.6], [7, -12.6], [4, -15], [3, -18]], "t");
    for (const x of [-4, 5]) d.rect(x, -17, 2, 3, "K").rect(x + 1, -17, 1, 1, "e").rect(x, -15, 1, 1, "K");
    d.rect(1, -14, 2, 2, "K").rect(0, -11, 4, 1, "o");
    head(d, tip, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const tip = walking ? (q % 12 < 6 ? 1 : 0) : 0, swing = walking ? (tip ? 1 : -1) : 0;
    const nod = walking ? bob(v) : -(q % 2);
    if (walking) feet(pen, v, [[3, 0, 6, true], [-7, 2, 0, false]], 6, 4, "T", "t");
    else put(ball(ball(layer(), -7.5, -1, 3.6, 2.8, "t"), 10, -2, 3.6, 2.8, "T"));
    const d = layer();
    for (const x of [-7, 10]) ball(d, x, -22, 3.7, 3.7, x < 0 ? "t" : "T");
    d.blob([[9, -15.6], [14, -14.6], [13.4, -11], [8, -11]], "q");
    d.blob([[-9, -16], [-6, -21.6], [1.5, -23.6], [9, -21.6], [12, -16], [9, -10.6], [1.5, -8.8], [-6, -10.6]], (u) => (u < 0.18 ? "P" : "q"));
    // 볼 너머의 검은 눈가
    d.poly([[9.4, -19], [13, -18], [13, -14.6], [10, -14.6]], "t", true);
    head(d, tip, nod);
    // 검은 어깨띠 아래 흰 엉덩이
    put(layer().blob([[-9, -6], [-6, -11], [1.5, -12], [9, -11], [12, -6], [8, 0], [-5, 0.4]], (u, v) => (v < 0.42 ? (u > 0.6 ? "T" : "t") : u < 0.2 ? "P" : "q")), 0, walking ? nod - 1 : 0);
    arms(layer().blob([[-7, -11], [-11, -8], [-11, -4], [-8, -4], [-5, -8]], "t"), 0, swing);
    arms(layer().blob([[9, -11], [13, -8], [13, -4], [10, -4], [7, -8]], "T"), 0, -swing);
    neck(scarf(layer, -6.5, 9.5, -12, { sag: 4 }), 0, nod);
    put(ball(layer(), 0.5, -2.6, 2.6, 2, (_, v) => (v > 0.5 ? "P" : "q")), 0, walking ? nod - 1 : 0);
  },
});

/** 사슴의 뿔과 귀 한쪽. 뒷모습에서는 귀의 안쪽이 보이지 않는다. */
function antler({ layer, head }: Limbs, { back }: View, s: number, nod: number) {
  const at = (x: number) => 3 + s * x - (s < 0 ? 1 : 0);
  const c = s < 0 ? "k" : "r";
  head(layer().line(at(2), -24, at(4), -29, c).line(at(4), -29, at(3), -32, c).line(at(4), -28, at(7), -30, c).line(at(7), -30, at(7), -32, c), 0, nod);
  head(layer().poly([[3 + s * 4, -20], [3 + s * 8, -24], [3 + s * 11, -23], [3 + s * 9, -19], [3 + s * 5, -17.4]], s < 0 ? "8" : "9").rect(3 + s * 8 - 1, -22, 2, 1, back ? "8" : "z"), 0, nod);
}

/** 사슴: 가지 친 뿔과 옆으로 뻗은 귀, 등의 흰 점, 길고 가는 다리. */
const deer = four({
  name: "사슴",
  stride: 12,
  tall: 30,
  spots: { mouth: [4, -7] },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = 3 + bob(v);
    const nod = walking ? up : 3 - (q % 2);
    put(layer().poly([[-7, -15], [-11, -18], [-11, -13], [-8, -11]], "q"), 0, up);
    feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true]], 2, 8, "8", "8", "l");
    feet(pen, v, [[1, 2, 0, false], [-8, 0, 6, false]], 2, 8, "9", "8", "l");
    const b = layer().blob([[-9, -14], [-4, -15], [4, -16], [6, -11], [3, -7.6], [-4, -8], [-9, -9]], (_, v) => (v > 0.72 ? "q" : v < 0.3 ? "0" : "9"));
    for (const [x, y] of [[-7, -13], [-4, -14], [-5, -11], [-2, -12]]) b.rect(x, y, 1, 1, "q");
    put(b, 0, up);
    put(layer().rect(0, -16, 5, 4, "9"), 0, up);
    neck(scarf(layer, -1.6, 7.6, -15, { mid: 3.5 }), 0, nod);
    for (const s of [-1, 1]) antler(pen, v, s, nod);
    const d = layer().blob([[-3, -19], [-1, -23.4], [3, -24.6], [7, -23.4], [9, -19], [7, -14.6], [3.6, -12], [-0.6, -14.6]], tones("8", "9", "0"));
    d.blob([[0, -14], [3.4, -16.4], [7, -14], [5, -11.6], [2, -11.6]], "q", true);
    eyes(d, -1, 6, -20);
    d.rect(3, -16, 2, 2, "K").rect(2, -23, 1, 1, "q").rect(5, -23, 1, 1, "q");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = 3 + bob(v), nod = v.walking ? up : 3 - (v.q % 2);
    feet(pen, v, pawsBack(v), 2, 8, "9", "8", "l");
    for (const s of [-1, 1]) antler(pen, v, s, nod);
    const d = layer().blob([[-3, -19], [-1, -23.4], [3, -24.6], [7, -23.4], [9, -19], [7, -14.6], [3.6, -12], [-0.6, -14.6]], tones("8", "9", "0"));
    d.blob([[8, -18], [11.4, -17], [10.6, -14], [6, -14]], "q");
    head(d, 0, nod);
    put(layer().rect(1, -16, 6, 5, "9"), 0, up);
    neck(scarf(layer, -1, 9, -15), 0, nod);
    const b = layer().blob([[-8, -12], [-4, -15], [4, -16], [8, -12], [6, -7.6], [-3, -6.6], [-8, -8]], (_, v) => (v < 0.3 ? "0" : "9"));
    for (const [x, y] of [[-3, -13], [0, -14], [3, -13], [-1, -11], [3, -10], [5, -12]]) b.rect(x, y, 1, 1, "q");
    put(b, 0, up);
    // 치켜든 흰 꼬리
    put(layer().poly([[-4, -9], [-8, -10], [-9, -15], [-5, -13]], "q"), 0, up);
  },
});

/** 멧돼지: 어깨에서 솟는 검고 뻣뻣한 갈기, 앞으로 내민 분홍 코와 흰 엄니. 머리를 낮추고 밀고 간다. */
const boar = four({
  name: "멧돼지",
  stride: 12,
  tall: 23,
  sniff: { nod: 5, ahead: 4 },
  spots: (v) => ({ top: v.back ? [7, -21] : [4, -22], mouth: [6, -2] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = walking ? up + 1 : -(q % 2);
    put(layer().line(-11, -9, -13, -6, "l", 1).rect(-14, -6, 2, 2, "l"), 0, up);
    feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true], [0, 2, 0, false], [-9, 0, 6, false]], 3, 5, "k", "L", "l");
    put(layer().poly([[-11, -10], [-13, -14], [-9, -14], [-10, -18], [-6, -17], [-7, -22], [-3, -19], [-3, -22.6], [0, -20], [1, -21.6], [4, -19], [4, -12]], (_, v) => (v < 0.3 ? "L" : "l")), 0, up);
    put(layer().blob([[-12, -10], [-8, -15], [0, -18], [7, -15], [7, -7], [2, -4], [-6, -4], [-11, -6]], (u, v) => (u < 0.18 || v > 0.8 ? "L" : v < 0.4 ? "r" : "k")), 0, up);
    neck(layer().blob([[-4, -9], [9, -7], [8, -3.6], [2, -2.6], [-4, -5]], SCARF), 0, up);
    const d = layer();
    d.poly([[-3, -16], [-5, -21], [0, -19]], "k").poly([[6, -19], [10, -22], [9, -16]], "r");
    d.blob([[-4, -13], [-1, -18], [5, -19], [9, -16], [13, -12.6], [14, -8], [10, -5.6], [3, -5.4], [-2, -8]], (u) => (u < 0.22 ? "k" : "r"));
    eyes(d, 0, 7, -15);
    d.rect(-1, -16, 3, 1, "l").rect(7, -16, 3, 1, "l");
    head(d, 0, nod);
    // 코끝의 넓은 판과 위로 휜 엄니
    const n = ball(layer(), 10.4, -8.6, 3.7, 3.2, "s");
    n.rect(9, -9, 1, 2, "K").rect(12, -9, 1, 2, "K");
    head(n, 0, nod);
    head(layer().rect(4, -7, 4, 2, "q").rect(3, -9, 2, 3, "q").rect(3, -12, 1, 3, "q"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? up + 1 : -(q % 2), wag = walking && q % 12 < 6 ? 1 : 0;
    feet(pen, v, pawsBack(v), 3, 6, "k", "L", "l");
    const d = layer().poly([[0, -17], [-2, -22], [4, -20]], "k").poly([[7, -20], [11, -22.6], [11, -16]], "r");
    d.blob([[0, -14], [3, -19], [8, -19.6], [12, -16], [13, -11], [8, -8], [2, -9]], tones("k", "r", "r"));
    head(d, 0, nod);
    // 옆으로 내민 코와 엄니
    head(ball(layer(), 13.6, -11.6, 2.6, 3, "s"), 0, nod);
    head(layer().rect(10, -12, 2, 3, "q").rect(10, -14, 1, 2, "q"), 0, nod);
    neck(scarf(layer, -2, 13, -10, { sag: 6 }), 0, up);
    // 등줄기에 선 갈기
    put(layer().poly([[-10, -9], [-12, -13], [-8, -13], [-9, -17], [-5, -16], [-5, -21], [-2, -17.6], [-1, -22], [1, -18], [4, -21], [5, -16], [5, -11]], (_, v) => (v < 0.3 ? "L" : "l")), 0, up);
    const b = layer().blob([[-11, -7], [-8, -12], [-1, -14.4], [6, -12], [8.6, -8], [5, -3], [-4, -2], [-10, -4]], (u, v) => (u < 0.18 || v > 0.8 ? "L" : v < 0.4 ? "r" : "k"));
    for (const [x, y] of [[2, -13], [-1, -12], [-3, -10], [-5, -8]]) b.rect(x, y, 2, 3, "l");
    put(b, 0, up);
    put(layer().line(-6, -8, -10, -5, "l", 1).rect(-12 + wag, -5, 3, 3, "l"), 0, up);
  },
});

/** 족제비: 가늘고 긴 몸을 곧추세우고 두리번거린다. 갈 때는 등을 활처럼 굽혔다 편다. */
const weasel = sitter({
  name: "족제비",
  stride: 20,
  tall: 26,
  spots: (v) => (v.walking ? { top: v.back ? [9, -17] : [5, -15], mouth: v.back ? [8, -5] : [12, -3] } : {}),
  arms: { far: "8", near: "8", at: [-4, 4, -13] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const { up, x: ahead, y: sole, air } = hop(v, 4);
    const nod = nodOf(v, up);
    const face = (y: number) => {
      const d = layer();
      ball(d, -4.6, -22.4, 2, 2, "8");
      ball(d, 5.6, -22.8, 2, 2, "8");
      d.blob([[-5, -19.6], [-3, -23.4], [1, -24.6], [5, -23.4], [8, -20.4], [11, -18], [10, -16], [5, -15], [0, -14.8], [-4, -16]], tones("9", "0", "0"));
      // 눈가의 어두운 띠와 흰 주둥이
      d.poly([[-6, -21], [8, -21], [11, -18], [-6, -17.4]], "8", true).poly([[-3, -16.4], [2, -18], [6, -19], [12, -18], [10, -14], [-2, -14]], "q", true);
      eyes(d, -1, 4, -21);
      d.rect(9, -19, 2, 2, "K");
      head(d, 0, y);
    };
    if (walking) {
      // 길고 낮은 몸: 디딜 때 등이 솟고, 뜨면 앞뒤로 쭉 편다
      const arch = air ? 1 : 5;
      const spread = air ? Math.round(Math.sin(((q - 6) / 14) * Math.PI) * 3) : 0;
      put(layer().line(-11, -4, -13, -6, "9", 2).line(-13, -6, -15, -8, "l", 2), 0, up);
      for (const [x, y, c, way] of [[-8, -1, "8", -1], [5, -1, "8", 1], [-10, 1, "9", -1], [2, 1, "9", 1]] as const) {
        const fx = x + ahead + (way < 0 ? 0 : spread);
        put(layer().line(x, -4 + up, fx, y - 2 + sole, c, 2).rect(fx, y - 1 + sole, 3, 2, c));
      }
      put(layer().blob([[-13, -4], [-10, -6.4 - arch / 2], [-4, -6 - arch], [2, -6 - arch / 2], [6, -9], [8, -5], [3, -1.6], [-4, -1.6 - arch], [-9, -1.4 - arch / 3], [-12, -1.4]], (_, v) => (v > 0.8 ? "q" : v < 0.35 ? "0" : "9")), 0, up);
      neck(layer().blob([[1, -8], [8, -7.4], [8, -3.6], [4, -2], [0, -4.6]], SCARF), 0, up);
      // 몸이 길어 보이도록 머리를 작게 그린다
      const d = ball(ball(layer(), 1.6, -13.4, 1.7, 1.7, "8"), 7.6, -14, 1.7, 1.7, "8");
      d.blob([[0, -11], [2, -14.4], [5, -15], [8.6, -14], [11, -11.6], [14, -9.8], [13, -8], [8, -7], [3, -7], [0.4, -8.4]], tones("9", "0", "0"));
      d.poly([[-1, -12.6], [10, -12.6], [13, -10], [-1, -9.4]], "8", true).poly([[1, -8.6], [6, -9.8], [9, -11], [15, -10], [13, -6], [2, -6]], "q", true);
      eyes(d, 3, 8, -12, 2);
      d.rect(12, -10, 2, 2, "K");
      head(d, 0, up);
      return;
    }
    put(layer().line(-3, -2, -8, -1, "9", 3).line(-8, -1, -11, -3, "9", 2).line(-11, -4, -13, -8, "l", 2));
    put(layer().rect(-3, -1, 4, 3, "9").rect(2, -1, 4, 3, "9"));
    put(layer().blob([[-2, -17], [4, -17], [5, -10], [6, -4], [4, 0], [-2, 0], [-4, -4], [-3, -10]], (u) => (u < 0.34 ? "9" : u > 0.8 ? "0" : "q")));
    arms(layer().rect(-2, -11, 2, 4, "8").rect(3, -11, 2, 4, "8"));
    neck(scarf(layer, -3.2, 6, -16, { mid: 1.9 }), 0, nod);
    face(nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const { up, x: ahead, y: sole, air } = hop(v, 4);
    const nod = nodOf(v, up);
    if (walking) {
      const arch = air ? 0 : 3;
      const spread = air ? Math.round(Math.sin(((q - 6) / 14) * Math.PI) * 3) : 0;
      for (const [x, y, c, way] of [[7, -5, "8", 1], [-8, -1, "8", -1], [9, -3, "9", 1], [-5, 1, "9", -1]] as const) {
        const fx = x + ahead + (way < 0 ? 0 : spread);
        put(layer().line(x, y - 4 + up, fx, y - 2 + sole, c, 2).rect(fx, y - 1 + sole, 3, 2, c));
      }
      const d = ball(ball(layer(), 5.6, -16.4, 1.7, 1.7, "8"), 11.4, -17, 1.7, 1.7, "8");
      d.blob([[11, -13.6], [16, -12.6], [15.4, -10], [10, -10]], "q").rect(15, -13, 2, 2, "K");
      head(d.blob([[4, -14], [6, -17], [9, -17.6], [12, -16], [13.4, -13], [11, -10], [6, -9.6]], tones("9", "0", "0")), 0, up);
      neck(scarf(layer, 3, 12, -12), 0, up);
      put(layer().blob([[-10, -4], [-9, -7], [-4, -8.6 - arch], [2, -10 - arch], [8, -10.6], [9, -7], [4, -4], [-2, -3 - arch / 2], [-8, -1.6]], (_, v) => (v > 0.8 ? "8" : v < 0.4 ? "0" : "9")), 0, up);
      put(layer().line(-9, -5, -12, -8, "9", 2).line(-12, -9, -14, -12, "l", 2), 0, up);
      return;
    }
    put(layer().rect(3, -2, 4, 3, "9").rect(-3, 0, 4, 2, "9"));
    const d = layer();
    ball(d, -4.6, -22.4, 2, 2, "8");
    ball(d, 5.6, -22.8, 2, 2, "8");
    d.blob([[6, -19.6], [12, -18.4], [11.4, -15.4], [6, -15]], "q").rect(11, -19, 2, 2, "K");
    d.blob([[-5, -19.6], [-3, -23.4], [1, -24.6], [5, -23.4], [8, -20], [8, -17], [5, -15], [0, -14.8], [-4, -16]], tones("9", "0", "0"));
    d.poly([[6, -21], [9, -21], [9, -18], [6, -18]], "8", true);
    head(d, 0, nod);
    put(layer().blob([[-1, -14], [3, -14], [5, -10], [6.6, -4], [4, 0], [-2, 0.4], [-4.6, -4], [-3, -10]], tones("8", "9", "0")), 0, 0);
    arms(layer().rect(5, -12, 2, 5, "8"));
    neck(scarf(layer, -3.4, 6, -16), 0, nod);
    put(layer().line(-3, -2, -6, -1, "9", 3).line(-7, -1, -11, -4, "9", 2).line(-11, -5, -13, -9, "l", 2));
  },
});

/** 수달: 크림색 얼굴의 납작한 머리와 콧수염, 굵은 꼬리. 부채꼴 조개를 가슴에 안고 있다. */
const otter = sitter({
  name: "수달",
  stride: 12,
  tall: 26,
  spots: { top: [1, -21], hug: [1, 2] },
  arms: { far: "L", near: "k", at: [-7, 7, -11] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const fur = tones("L", "k", "r");
    if (walking) {
      put(layer().poly([[-6, -11], [-12, -5], [-12.4, -2], [-6, -4]], "L"), 0, up);
      feet(pen, v, [[5, 0, 6, true], [-4, -1, 0, true], [1, 2, 0, false], [-8, 0, 6, false]], 4, 3, "L", "l");
      put(layer().blob([[-9, -8], [-3, -11], [6, -11], [9, -6], [4, -2], [-5, -1.6], [-9, -4]], (_, v) => (v > 0.7 ? "P" : v < 0.35 ? "r" : "k")), 0, up);
    } else {
      put(layer().poly([[-4, -7], [-9, -4], [-15, -2], [-15, 1], [-4, 1]], (_, v) => (v < 0.45 ? "k" : "L")));
      put(layer().rect(-5, -1, 5, 3, "L").rect(4, -1, 5, 3, "k"));
      put(layer().blob([[-5, -14], [2, -15], [8, -14], [10, -6], [7, 0], [-4, 0], [-7, -6]], fur).blob([[-2, -14], [6, -14], [7, -5], [4, -0.4], [-1, -0.4], [-3, -5]], "P", true));
    }
    const [x, y] = walking ? [4, nod] : [1, nod - 4];
    neck(scarf(layer, -7, 9, -9), x, y);
    if (!walking) {
      // 조개: 골이 진 부채꼴
      const shell = layer().poly([[1, 0], [-3, -4], [-3, -7], [0, -8.6], [5, -8.6], [8, -7], [8, -4], [4, 0]], "Z");
      for (const [x0, x1] of [[-1, 1], [2, 2], [5, 3]]) shell.line(x0, -8, x1, -1, "R");
      arms(shell, 0, nod);
      arms(layer().line(-6, -9, -4, -5, "L", 3).rect(-4, -5, 3, 2, "L"), 0, nod);
      arms(layer().line(9, -9, 7, -5, "k", 3).rect(6, -5, 3, 2, "k"), 0, nod);
    }
    const d = layer();
    ball(d, -7.6, -17.4, 2, 2, "L");
    ball(d, 9.6, -17.4, 2, 2, "k");
    d.blob([[-9, -14], [-7, -18.8], [1, -20.6], [9, -18.8], [11, -14], [9, -9.4], [1, -8], [-7, -9.4]], fur);
    // 눈 밑까지 올라온 크림색 얼굴
    d.blob([[-8, -12], [-5, -16], [-1, -15], [1, -16], [3, -15], [7, -16], [10, -12], [7, -7.6], [-5, -7.6]], "q", true);
    eyes(d, -4, 5, -17);
    d.rect(0, -15, 3, 2, "K").rect(1, -13, 1, 2, "o").rect(-6, -12, 3, 1, "o").rect(-5, -10, 2, 1, "o").rect(6, -12, 3, 1, "o").rect(6, -10, 2, 1, "o");
    head(d, x, y);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking } = v;
    const up = bob(v), nod = nodOf(v, up);
    const fur = tones("L", "k", "r");
    const [x, y] = walking ? [4, nod] : [1, nod - 4];
    if (walking) feet(pen, v, pawsBack(v), 4, 4, "L", "l");
    else {
      put(layer().rect(3, -2, 5, 3, "k").rect(-5, 0, 5, 2, "L"));
      // 몸 옆으로 보이는 조개
      arms(layer().poly([[7, -4], [8, -10], [12, -10], [13.6, -7], [11, -4]], "Z").line(10, -9, 9, -5, "R"), 0, nod);
    }
    const d = layer();
    ball(d, -7.6, -17.4, 2, 2, "L");
    ball(d, 9.6, -17.4, 2, 2, "k");
    d.blob([[9, -15], [13.4, -14], [12.6, -10], [7, -9.6]], "q").rect(12, -15, 2, 2, "K");
    d.blob([[-9, -14], [-7, -18.8], [1, -20.6], [9, -18.8], [11, -14], [9, -9.4], [1, -8], [-7, -9.4]], fur);
    head(d, x, y);
    neck(scarf(layer, -7, 9, -10), x, y);
    put(layer().blob(walking ? [[-9, -5], [-6, -9], [2, -11], [9, -9], [10, -6], [5, -2.6], [-4, -1.4]] : [[-6, -7], [-4, -11.4], [2, -12.4], [8, -11.4], [10, -6], [7, 0], [-4, 0.6]], fur), 0, up);
    if (!walking) arms(layer().line(8, -10, 9, -6, "k", 3), 0, nod);
    // 뿌리가 굵고 끝이 뾰족한 꼬리
    put(layer().blob(walking ? [[1, -7], [-6, -7], [-12, -3], [-15, 1], [-10, 1], [-3, -1]] : [[3, -5], [-4, -6], [-10, -2], [-15, 1.6], [-9, 2.4], [1, 1]], (_, v) => (v < 0.4 ? "k" : "L")), 0, up);
  },
});

/** 비버 꼬리의 빗금. right: 빗금이 닿지 않는 오른쪽 끝. */
function hatch(d: Dots, right: number) {
  for (let k = -28; k < 8; k += 4) for (let y = -16; y < 4; y++) { const x = k + y; if (x > -20 && x < right) d.poly([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]], "m", true); }
  return d;
}

/** 비버: 빗금 진 넓적한 꼬리, 튀어나온 앞니. 두 발로 뒤뚱거린다. */
const beaver = upright({
  name: "비버",
  stride: 12,
  tall: 24,
  spots: (v) => ({ hug: v.back ? [3, 0] : [1, 1] }),
  arms: { far: "L", near: "L", at: [-7, 8, -10] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const nod = walking ? bob(v) : -(q % 2);
    const slap = walking ? (q % 12 < 6 ? 0 : -1) : 0;
    const t = layer().blob([[-5, -3], [-9, -6], [-13, -12], [-15.6, -15], [-16, -9], [-15, -3], [-10, 0], [-5, 0]], "T");
    t.blob([[-4, -4], [-9, -9], [-13, -14], [-16, -12], [-16, -5], [-12, -1], [-5, 0]], "i");
    put(hatch(t, -5), 0, slap);
    feet(pen, v, [[3, 1, 6, true], [-5, 2, 0, false]], 5, 4, "l", "l");
    put(layer().blob([[-6, -11], [1.5, -13], [9, -11], [11, -5], [7, -1], [-4, -1], [-8, -5]], tones("L", "k", "r")).blob([[-2, -10], [6, -10], [8, -5], [5, -1.6], [-1, -1.6], [-4, -5]], "f", true), 0, walking ? nod : 0);
    arms(layer().rect(-3, -8, 3, 4, "L").rect(5, -8, 3, 4, "L"), 0, nod);
    neck(scarf(layer, -6.1, 9.1, -10.4, { mid: 2 }), 0, nod);
    const d = layer();
    ball(d, -5.6, -21, 2.4, 2.4, "L");
    ball(d, 8.6, -21, 2.4, 2.4, "k");
    d.blob([[-7, -15], [-5, -20.6], [1.5, -22.6], [8, -20.6], [10, -15], [8, -10.4], [1.5, -9], [-5, -10.4]], tones("L", "k", "r"));
    ball(d, -1, -13.2, 3.4, 2.7, "f", true);
    ball(d, 4.6, -13.2, 3.4, 2.7, "f", true);
    eyes(d, -3, 6, -18);
    d.rect(0, -16, 4, 2, "K").rect(1, -14, 2, 1, "K");
    head(d, 0, nod);
    head(layer().rect(0, -11, 1, 3, "e").rect(2, -11, 1, 3, "e").rect(1, -11, 1, 3, "P"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const nod = walking ? bob(v) : -(q % 2), slap = walking && q % 12 >= 6 ? -1 : 0;
    feet(pen, v, solesBack(v), 5, 4, "l", "l");
    const d = layer();
    ball(d, -5.6, -21, 2.4, 2.4, "L");
    ball(d, 8.6, -21, 2.4, 2.4, "k");
    d.blob([[8, -16], [12.6, -15], [12, -11.6], [7, -11]], "f").rect(12, -16, 2, 2, "K").rect(11, -12, 2, 2, "e");
    head(d.blob([[-7, -15], [-5, -20.6], [1.5, -22.6], [8, -20.6], [10, -15], [8, -10.4], [1.5, -9], [-5, -10.4]], tones("L", "k", "r")), 0, nod);
    put(layer().blob([[-8, -5], [-5, -10], [1.5, -11.4], [8, -10], [11, -5], [7, -1], [-4, -0.6]], tones("L", "k", "r")), 0, walking ? nod : 0);
    arms(layer().rect(-9, -9, 3, 5, "L").rect(9, -9, 3, 5, "L"), 0, nod);
    neck(scarf(layer, -6.1, 9.1, -12), 0, nod);
    // 바닥에 끌리는 넓적한 꼬리
    const t = layer().blob([[1, -6], [-5, -8], [-12, -7], [-15.6, -3], [-14, 1], [-8, 2.6], [-2, 0], [2, -3]], "T");
    put(hatch(t.blob([[0, -5], [-5, -7], [-11, -6], [-14.6, -3], [-13, 0], [-8, 1.6], [-3, -1]], "i"), 2), 0, slap);
  },
});

/** 스컹크: 머리 위로 말아 올린 커다란 깃털 꼬리, 이마에서 꼬리 끝까지 이어지는 흰 줄. */
const skunk = four({
  name: "스컹크",
  stride: 12,
  tall: 31,
  spots: (v) => ({ top: v.back ? [7, -20] : [6, -20] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = nodOf(v, up);
    const wag = walking ? (q % 12 < 6 ? 0 : 1) : q % 2;
    const t = layer().blob([[-5, -5], [-11, -6], [-14.4, -13], [-14.4, -23 + wag], [-10, -29 + wag], [-3, -30 + wag], [1, -26.4 + wag], [-2, -23.6 + wag], [-7, -20 + wag], [-7, -12]], (u) => (u < 0.3 ? "i" : "I"));
    t.blob([[-7, -7], [-10.6, -8], [-13, -14], [-12.6, -22 + wag], [-8.6, -27.6 + wag], [-3, -28.6 + wag], [-4, -26 + wag], [-8, -22 + wag], [-9.6, -14]], "q", true);
    put(t, 0, up);
    feet(pen, v, [[5, 0, 6, true], [-4, -1, 0, true], [1, 2, 0, false], [-8, 0, 6, false]], 3, 4, "I", "i");
    put(layer().blob([[-9, -8], [-3, -11.4], [5, -11], [8, -6], [3, -2.4], [-5, -2.4], [-9, -5]], (u, v) => (v < 0.34 ? "q" : u < 0.24 ? "i" : "I")), 0, up);
    neck(scarf(layer, -2, 10, -9.6, { mid: 4.5 }), 0, up);
    const d = layer();
    ball(d, -2.6, -18.6, 2.2, 2.2, "i");
    ball(d, 9.6, -18.6, 2.2, 2.2, "I");
    d.blob([[-4, -13], [-2, -18], [3.6, -20], [9, -18], [12, -13], [12, -10], [8, -7.6], [2, -7.6], [-3, -9.4]], (u) => (u < 0.24 ? "i" : "I"));
    d.poly([[1, -21], [7, -21], [6, -13], [4.4, -12]], "q", true);
    for (const x of [-1, 8]) d.rect(x, -15, 3, 3, "q").rect(x + 1, -15, 2, 3, "K").rect(x + 1, -15, 1, 1, "e");
    ball(d, 6, -9.6, 3.2, 1.9, "m", true);
    d.rect(5, -11, 3, 2, "z");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), wag = walking ? (q % 12 < 6 ? 0 : 1) : q % 2;
    feet(pen, v, pawsBack(v), 3, 5, "I", "i");
    const d = layer();
    ball(d, 0.4, -18.6, 2.2, 2.2, "i");
    ball(d, 11, -18.6, 2.2, 2.2, "I");
    d.blob([[10, -14], [15, -12.6], [14.4, -9.6], [9, -9]], "m").rect(14, -13, 2, 2, "z");
    d.blob([[-2, -13], [0, -18], [5.6, -20], [11, -18], [13, -13], [11, -9], [5, -7.6], [-1, -9]], tones("i", "I", "I"));
    head(d.poly([[4, -21], [9, -21], [7, -8], [3, -8]], "q", true), 0, nod);
    neck(scarf(layer, -1, 12, -11, { sag: 5 }), 0, up);
    put(layer().blob([[-7, -7], [-3, -10], [4, -11], [9, -8], [7, -3.4], [-2, -2], [-7, -4]], tones("i", "I", "I")).poly([[4, -12], [8, -11], [3, -2], [-1, -2]], "q", true), 0, up);
    // 등 앞으로 치켜든 깃털 꼬리
    const t = layer().blob([[1, -5], [-6, -4], [-11.6, -8], [-13.4, -15], [-13, -24 + wag], [-9, -29 + wag], [-2, -30 + wag], [2, -26.4 + wag], [-1, -23 + wag], [-4, -19 + wag], [-3, -12]], (u) => (u < 0.24 ? "i" : "I"));
    put(t.blob([[-1, -6], [-6, -6], [-9.6, -10], [-11.2, -16], [-10.6, -23 + wag], [-7.6, -27.4 + wag], [-2, -28.4 + wag], [-3, -25 + wag], [-6.6, -20 + wag], [-6, -13]], "q", true), 0, up);
  },
});

/** 오소리: 땅에 붙은 넓적한 몸, 흰 얼굴을 가르는 검은 줄 둘. 코를 바닥 가까이 대고 간다. */
const badger = four({
  name: "오소리",
  stride: 8,
  tall: 19,
  sniff: { nod: 3, ahead: 4 },
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v);
    const nod = walking ? up + 1 : -(q % 2);
    put(layer().poly([[-11, -8], [-15, -6], [-15, -3], [-11, -4]], "U"), 0, up);
    feet(pen, v, [[5, 0, 4, true], [-6, -1, 0, true], [0, 2, 0, false], [-10, 0, 4, false]], 4, 3, "t", "t");
    put(layer().poly([[-13, -4], [-12, -9], [-8, -13], [-2, -14.4], [5, -13], [9, -8], [8, -3], [5, -1], [3, -3], [0, -1], [-2, -3], [-5, -1], [-7, -3], [-10, -1]], (u, v) => (v > 0.8 ? "t" : v < 0.3 ? "U" : u < 0.2 ? "T" : "u")), 0, up);
    neck(layer().blob([[-4, -8], [12, -8], [12, -4], [4, -0.6], [-4, -4]], SCARF), 0, up);
    const d = layer();
    ball(d, -2.6, -16, 2.2, 2.2, "t");
    ball(d, 10.6, -16, 2.2, 2.2, "t");
    d.rect(-4, -18, 2, 1, "q").rect(10, -18, 2, 1, "q");
    d.blob([[-5, -11], [-3, -16], [4, -18], [11, -16], [13, -11], [10, -7], [7, -3.4], [4, -2.6], [1, -3.4], [-2, -7]], (u) => (u < 0.14 ? "P" : "q"));
    d.poly([[-3, -18], [1.6, -18], [1.8, -12], [2.4, -7], [0, -7], [-3, -11]], "t", true).poly([[6.4, -18], [11, -18], [11, -11], [8, -7], [5.6, -7], [6.2, -12]], "t", true);
    for (const x of [-1, 7]) d.rect(x, -13, 2, 3, "K").rect(x + 1, -13, 1, 1, "e").rect(x, -10, 2, 1, "T");
    d.rect(3, -6, 3, 2, "K");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = walking ? up + 1 : -(q % 2);
    feet(pen, v, [[4, -4, 4, true], [-8, -1, 0, true], [6, -2, 0, false], [-4, 1, 4, false]], 4, 4, "t", "t");
    const d = layer();
    ball(d, -0.6, -16, 2.2, 2.2, "t");
    ball(d, 12, -16, 2.2, 2.2, "t");
    d.rect(-2, -18, 2, 1, "q").rect(12, -18, 2, 1, "q");
    d.blob([[-2, -12], [0, -16.6], [6, -18.6], [12, -16.6], [15, -11.6], [15, -8.6], [9, -6], [0, -7]], "q").rect(14, -12, 2, 2, "K");
    head(d.poly([[0, -19], [4, -19], [4, -6], [-1, -6]], "t", true).poly([[8, -19], [11.6, -19], [13, -12], [8.4, -8]], "t", true), 0, nod);
    neck(scarf(layer, -2, 13, -10, { sag: 6 }), 0, up);
    put(layer().poly([[-12, -4], [-11, -9], [-7, -12], [-1, -13], [5, -11.6], [9, -7], [8, -3], [5, -1.6], [3, -3], [0, 0], [-2, -2], [-5, 0.6], [-7, -2], [-10, 0]], (u, v) => (v > 0.8 ? "t" : v < 0.3 ? "U" : u < 0.2 ? "T" : "u")).poly([[-1, -13], [3, -12.4], [-3, -4], [-6, -5]], "T", true), 0, up);
    put(layer().poly([[-5, -7], [-9, -8], [-14, -5], [-14, -2], [-9, -3], [-5, -4]], "U"), 0, up);
  },
});

export const FOREST = { raccoon, squirrel, hedgehog, wolf, bear, redPanda, panda, deer, boar, weasel, otter, beaver, skunk, badger };
