// 열대와 사막, 추운 곳의 동물. 오른쪽 앞을 보는 모습으로 찍는다(왼쪽은 부르는 쪽이 뒤집는다).
import type { Dots, Point } from "../dots";
import { four, sitter, upright } from "../forms";
import { bob, eyes, feet, hop, nodOf, pawsBack, round, scarf, solesBack, stepAt, tones } from "../limbs";

/** 원숭이: 옆으로 난 큰 귀, 하트꼴 살색 얼굴, 끝이 말린 긴 꼬리. 한 손을 들어 흔든다. */
const monkey = upright({
  name: "원숭이",
  stride: 12,
  tall: 28,
  arms: { far: "L", near: "k", at: [-6, 5, -10] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), swing = walking ? (q % 12 < 6 ? 1 : -1) : 0;
    put(layer().line(-4, -3, -10, -3, "L", 2).line(-11, -4, -13, -8, "L", 2).line(-13, -9, -12, -12, "L", 2).line(-11, -13, -9, -13, "L", 2).line(-8, -12, -8, -10, "L", 2), 0, up);
    feet(pen, v, [[2, 0, 6, true], [-4, 1, 0, false]], 3, 5, "k", "L", "s");
    put(layer().blob([[-4, -12], [1, -13], [5, -12], [6, -6], [4, -3], [-3, -3], [-5, -6]], tones("L", "k", "k")).blob([[-1, -10], [4, -10], [4, -5], [1, -4], [-1, -6]], "S", true), 0, up);
    arms(layer().line(-5, -10, -7 + swing, -5, "L", 2).rect(-7 + swing, -4, 2, 2, "s"), 0, up);
    const wave = walking ? 0 : q % 2;
    if (walking) arms(layer().line(6, -10, 8 - swing, -5, "k", 2).rect(8 - swing, -4, 2, 2, "s"), 0, up);
    else arms(layer().line(6, -10, 11, -10, "k", 2).line(11, -11, 12 + wave, -15, "k", 2).rect(12 + wave, -18, 2, 3, "s"));
    neck(scarf(layer, -5, 6, -12, { sag: 5 }), 0, nod);
    const d = layer().blob(round(-9, -18, 3.4, 3.8), "L").blob(round(10, -18, 3.4, 3.8), "k").blob(round(-9, -18, 1.7, 2.2), "s").blob(round(10, -18, 1.7, 2.2), "s");
    d.line(0, -26, 1, -24, "L").line(3, -26, 2, -24, "k");
    d.blob([[-7, -17], [-5, -22.6], [0.5, -24.6], [6, -22.6], [8, -17], [5, -11.6], [0.5, -10], [-4, -11.6]], tones("L", "k", "k"));
    d.blob([[-5, -17], [-3, -20.6], [0.5, -19], [4, -20.6], [6, -17], [5, -12], [0.5, -10], [-4, -12]], "S", true);
    eyes(d, -3, 3, -18);
    d.rect(0, -15, 1, 1, "d").rect(2, -15, 1, 1, "d").rect(-2, -13, 1, 1, "d").rect(-1, -12, 4, 1, "d").rect(3, -13, 1, 1, "d");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), swing = walking ? (q % 12 < 6 ? 1 : -1) : 0, wave = walking ? 0 : q % 2;
    feet(pen, v, solesBack(v), 3, 5, "k", "L", "s");
    const d = layer().line(0, -26, 1, -24, "L").line(3, -26, 2, -24, "k");
    d.blob([[4, -16], [9.6, -14.6], [9, -11.6], [4, -11]], "S");
    d.blob([[-6, -17], [-4, -22.6], [1, -24.6], [6, -22.6], [8, -17], [5, -11.6], [1, -10], [-4, -11.6]], tones("L", "k", "k"));
    head(d, 0, nod);
    // 귀는 뒤에서 보면 머리보다 앞에 있다
    head(layer().blob(round(-8, -18, 3.4, 3.8), "L").blob(round(10, -18, 3.4, 3.8), "k"), 0, nod);
    if (walking) arms(layer().line(6, -10, 8 - swing, -5, "k", 2).rect(8 - swing, -4, 2, 2, "s"), 0, up);
    else arms(layer().line(6, -10, 11, -10, "k", 2).line(11, -11, 12 + wave, -15, "k", 2).rect(12 + wave, -18, 2, 3, "s"));
    neck(scarf(layer, -5, 7, -12), 0, nod);
    put(layer().blob([[-5, -8], [1, -10], [6, -8], [7, -5], [4, -1.6], [-3, -1.6], [-6, -5]], tones("L", "k", "k")), 0, up);
    arms(layer().line(-6, -9, -7 + swing, -5, "k", 2).rect(-7 + swing, -4, 2, 2, "s"), 0, up);
    // 끝이 말린 꼬리
    put(layer().line(0, -4, -3, -1, "L", 2).line(-4, 0, -10, -1, "L", 2).line(-11, -2, -14, -6, "L", 2).line(-14, -7, -13, -10, "L", 2).line(-12, -11, -10, -10, "L", 2).line(-10, -9, -10, -7, "L", 2), 0, up);
  },
});

/** 고릴라: 산처럼 솟은 어깨와 땅을 짚은 긴 두 팔, 은빛 등. 주먹으로 짚고 걷는다. */
const gorilla = four({
  name: "고릴라",
  stride: 16,
  tall: 31,
  spots: (v) => ({ mouth: v.back ? [5, -10] : [4, -7] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, [[-4, -1, 0, true], [-11, 0, 8, false]], 4, 5, "I", "i", "i");
    put(layer().blob([[-13, -7], [-12, -13], [-6, -19], [2, -21], [10, -18], [11, -10], [5, -5], [-8, -3]], (u, v) => (u < 0.42 && v > 0.12 && v < 0.7 ? "M" : v < 0.4 ? "I" : "i")), 0, up);
    // 팔: 어깨에서 주먹까지
    for (const [x, phase, far] of [[7, 8, true], [-5, 0, false]] as const) {
      const at = stepAt(v, phase), y = far ? 0 : 2;
      put(layer().line(x + (far ? -1 : 0), -14 + up, x + at.x, y + at.y - 3, far ? "i" : "I", 5).rect(x + at.x, y + at.y - 2, 5, 2, "m"));
    }
    neck(scarf(layer, -2, 10, -12, { sag: 6, edge: 3.6 }), 0, nod);
    const d = layer().blob([[-4, -17], [-3, -23], [1, -28], [4, -29], [7, -28], [11, -23], [12, -17], [9, -11], [4, -9.6], [-1, -11]], tones("i", "I", "I"));
    d.blob([[-2, -19], [1, -21], [4, -20], [7, -21], [10, -19], [9.6, -13], [4, -10], [-1, -13]], "m", true);
    d.rect(-2, -21, 12, 2, "i");
    eyes(d, -1, 7, -19);
    d.rect(2, -16, 5, 2, "I").rect(3, -15, 1, 1, "K").rect(5, -15, 1, 1, "K").rect(2, -12, 5, 1, "i");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 5, 8, "I", "i", "m");
    head(layer().blob([[8, -21], [13, -20], [13.4, -16], [8, -14]], "m").rect(12, -18, 1, 1, "K"), 0, nod);
    head(layer().blob([[-4, -17], [-3, -23], [1, -28], [4, -29], [7, -28], [11, -23], [11.6, -17], [9, -11], [4, -9.6], [-1, -11]], tones("i", "I", "I")).line(4, -27, 4, -21, "i"), 0, nod);
    neck(scarf(layer, -7, 12, -17), 0, nod);
    // 산처럼 넓은 어깨와 은빛 등
    put(layer().blob([[-12, -9], [-10, -13.6], [-3, -15.4], [5, -15], [11, -12], [11, -8], [6, -4], [-4, -3], [-9, -4]], (u, v) => (v < 0.24 ? "I" : v < 0.68 ? (u < 0.14 ? "i" : u < 0.3 ? "m" : u < 0.88 ? "M" : "I") : u < 0.3 ? "i" : "I")).line(0, -12, 0, -7, "m", 1), 0, up);
  },
});

/** 나무늘보의 갈고리 발톱 셋. */
function claws(d: Dots, x: number, y: number, h: number) {
  for (const i of [0, 2, 4]) d.rect(x + i, y, 1, h, "q");
  return d;
}

/** 나무늘보: 눈가의 갈색 줄과 웃는 입, 갈고리 발톱이 달린 긴 팔. 배를 깔고 팔로 끌며 간다. */
const sloth = sitter({
  name: "나무늘보",
  stride: 12,
  tall: 32,
  arms: { far: "T", near: "u" },
  // 기어갈 때는 머리가 낮다
  spots: (v) => (v.walking ? { top: [1, -23] } : {}),
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const face = (dx: number, dy: number) => {
      const d = layer().blob([[-7, -17], [-4, -22.6], [1, -24], [6, -22.6], [9, -17], [6, -12], [1, -10.6], [-4, -12]], tones("T", "u", "u"));
      d.blob([[-5, -17], [-2, -21], [1, -20.6], [4, -21], [7, -17], [5, -12.6], [1, -11.4], [-3, -12.6]], "q", true);
      d.poly([[-6, -14], [-3, -19.4], [0, -19.4], [0, -16], [-4, -13.6]], "L", true).poly([[8, -14], [5, -19.4], [2, -19.4], [2, -16], [6, -13.6]], "L", true);
      d.rect(-2, -18, 2, 2, "K").rect(-1, -18, 1, 1, "e");
      d.rect(3, -18, 2, 2, "K").rect(4, -18, 1, 1, "e");
      d.rect(0, -16, 3, 2, "K").rect(-1, -13, 1, 1, "L").rect(0, -12, 3, 1, "L").rect(3, -13, 1, 1, "L");
      head(d, dx, dy);
    };
    if (walking) {
      const slide = q % 12 < 6 ? 0 : -1;
      for (const [x, y, phase, far] of [[9, 0, 6, true], [-6, -1, 0, true], [4, 3, 0, false], [-9, 1, 6, false]] as const) {
        const at = stepAt(v, phase);
        put(claws(layer().line(x - 3, y - 5, x + at.x - 2, y + at.y - 2, far ? "T" : "u", 4), x + at.x - 2, y + at.y - 1, 2));
      }
      put(layer().blob([[-12, -4], [-9, -10], [-3, -12], [5, -10], [7, -4], [2, -1], [-9, -1]], (_, v) => (v < 0.4 ? "U" : "u")).line(-8, -9, -9, -6, "T").line(-4, -10, -5, -7, "T").line(0, -10, -1, -7, "T"), 0, slide);
      neck(scarf(layer, -1, 10, -7, { sag: 6, edge: 3.6 }), 0, slide);
      face(3, 4 + slide);
      return;
    }
    const reach = q % 2;
    put(layer().rect(-6, -2, 5, 3, "u").rect(3, -2, 5, 3, "u"));
    put(layer().blob([[-6, -11], [1, -13], [8, -11], [9, -4], [6, -1], [-4, -1], [-7, -4]], tones("T", "u", "u")).blob([[-2, -9], [4, -9], [5, -4], [1, -2], [-3, -4]], "U", true));
    // 매달리듯 위로 뻗은 두 팔
    arms(claws(layer().line(-7, -10, -11, -17, "T", 4).line(-11, -17, -11, -26 - reach, "T", 4), -11, -30 - reach, 4).rect(-11, -27 - reach, 5, 2, "T"));
    arms(claws(layer().line(6, -10, 10, -17, "u", 4).line(10, -17, 10, -26 - reach, "u", 4), 9, -30 - reach, 4).rect(9, -27 - reach, 5, 2, "u"));
    neck(scarf(layer, -5, 7, -12, { sag: 5 }), 0, -reach);
    face(0, -reach);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    // 뒤통수. 오른쪽 끝에 눈가의 갈색 줄과 볼이 보인다
    const nape = (dx: number, dy: number) => {
      const d = layer().blob([[4, -19], [10, -18], [10.6, -14], [5, -12]], "q").rect(7, -18, 3, 2, "L").rect(10, -15, 1, 2, "K");
      head(d.blob([[-7, -17], [-4, -22.6], [1, -24], [6, -22.6], [8.4, -17], [6, -12], [1, -10.6], [-4, -12]], tones("T", "u", "u")).line(1, -22, 1, -18, "T").line(-3, -20, -4, -16, "T").line(5, -20, 5, -16, "T"), dx, dy);
    };
    const fur = (d: Dots, list: number[][]) => { for (const [x, y] of list) d.line(x, y, x - 1, y + 3, "T"); return d; };
    if (walking) {
      const slide = q % 12 < 6 ? 0 : -1;
      nape(4, 3 + slide);
      for (const [x, y, phase, far] of pawsBack(v)) {
        const at = stepAt(v, phase);
        put(claws(layer().line(x, y - 6, x + at.x, y + at.y - 2, far ? "T" : "u", 4), x + at.x, y + at.y - 1, 2));
      }
      neck(scarf(layer, -1, 13, -10), 0, slide);
      put(fur(layer().blob([[-9, -5], [-6, -10], [1, -12], [7, -10], [8, -5], [3, -2], [-6, -1]], (_, v) => (v < 0.4 ? "U" : "u")), [[-4, -9], [0, -10], [4, -9], [-2, -5], [2, -5]]), 0, slide);
      return;
    }
    const reach = q % 2;
    put(layer().rect(-6, -1, 5, 3, "u").rect(3, -2, 5, 3, "u"));
    arms(claws(layer().line(6, -10, 10, -17, "u", 4).line(10, -17, 10, -26 - reach, "u", 4), 9, -30 - reach, 4).rect(9, -27 - reach, 5, 2, "u"));
    nape(0, -reach);
    arms(claws(layer().line(-7, -10, -11, -17, "T", 4).line(-11, -17, -11, -26 - reach, "T", 4), -11, -30 - reach, 4).rect(-11, -27 - reach, 5, 2, "T"));
    neck(scarf(layer, -5, 8, -13), 0, -reach);
    put(fur(layer().blob([[-6, -9], [1, -11], [8, -9], [9, -4], [6, -1], [-4, -1], [-7, -4]], tones("T", "u", "U")), [[-2, -8], [2, -9], [6, -7], [0, -5], [4, -5]]));
  },
});

/** 코알라: 솜털이 난 둥글고 큰 귀, 얼굴 가운데의 세로로 긴 검은 코. */
const koala = sitter({
  name: "코알라",
  stride: 12,
  tall: 26,
  arms: { far: "m", near: "M", at: [-8, 7, -9] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking } = v;
    const up = bob(v), nod = nodOf(v, up);
    if (walking) {
      feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true]], 4, 4, "m", "I");
      feet(pen, v, [[0, 2, 0, false], [-9, 0, 6, false]], 4, 5, "m", "I", "i");
      put(layer().blob([[-11, -7], [-8, -13], [0, -14], [6, -11], [6, -4], [-2, -2], [-9, -3]], (_, v) => (v < 0.4 ? "M" : "m")).blob(round(-11, -6, 2, 2), "q", true), 0, up);
    } else {
      put(layer().blob([[-6, -10], [0.5, -12], [7, -10], [9, -4], [6, 0], [-5, 0], [-8, -4]], tones("m", "M", "M")).blob([[-2, -10], [3, -10], [5, -5], [0.5, -2], [-4, -5]], "q", true));
      put(layer().rect(-8, -2, 5, 3, "m").rect(4, -2, 5, 3, "M").rect(-7, 0, 3, 1, "i").rect(5, 0, 3, 1, "i"));
      arms(layer().line(-7, -9, -4, -6, "m", 2).rect(-3, -6, 2, 2, "i").line(7, -9, 4, -6, "M", 2).rect(3, -6, 2, 2, "i"));
    }
    neck(scarf(layer, -6, 7, -10, { sag: 5 }), 0, nod);
    const d = layer();
    for (const [x, ch] of [[-9, "m"], [10, "M"]] as const) {
      d.blob(round(x, -19, 4.8, 4.8), ch).blob(round(x, -18, 3, 3), "q");
      for (const [tx, ty] of [[-4, 3], [-2, 5], [1, 5], [3, 4]]) d.put(x + tx, -19 + ty, "q");
    }
    d.blob([[-8, -15], [-6, -20.6], [0.5, -22.4], [7, -20.6], [9, -15], [6, -10], [0.5, -8.4], [-5, -10]], tones("m", "M", "M"));
    d.blob([[-3, -10], [0.5, -12], [4, -10], [0.5, -8]], "q", true);
    eyes(d, -5, 5, -17);
    d.blob([[-1, -16], [1, -17.6], [3, -16], [3.4, -12.6], [1, -11], [-1.4, -12.6]], "K").rect(1, -16, 1, 1, "I").rect(-6, -13, 2, 1, "z").rect(6, -13, 2, 1, "z");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking } = v;
    const up = bob(v), nod = nodOf(v, up);
    if (walking) feet(pen, v, pawsBack(v), 4, 5, "m", "I", "i");
    else put(layer().rect(-7, -1, 5, 3, "m").rect(4, -2, 5, 3, "M"));
    const d = layer();
    for (const [x, ch] of [[-9, "m"], [10, "M"]] as const) {
      d.blob(round(x, -19, 4.8, 4.8), ch);
      for (const [tx, ty] of [[-4, 3], [-2, 5], [1, 5], [3, 4], [x < 0 ? -5 : 4, 0]]) d.rect(x + tx, -19 + ty, 1, 2, "q");
    }
    d.blob([[6, -15], [10, -14], [10, -11], [5, -10]], "M").rect(10, -14, 2, 2, "K");
    d.blob([[-8, -15], [-6, -20.6], [0.5, -22.4], [7, -20.6], [8.6, -15], [6, -10], [0.5, -8.4], [-5, -10]], tones("m", "M", "M"));
    head(d, 0, nod);
    neck(scarf(layer, -7, 8, -11), 0, nod);
    arms(layer().line(-8, -9, -9, -5, "m", 2).line(8, -9, 9, -5, "M", 2));
    // 엉덩이의 흰 얼룩
    put(layer().blob([[-7, -6], [-3, -9], [3, -9.4], [8, -6], [8, -3], [4, 0], [-4, 0.6], [-8, -3]], tones("m", "M", "M")).blob([[-4, -4], [0, -5.4], [5, -4], [4, -0.6], [-3, 0]], "q", true), 0, up);
  },
});

/** 캥거루: 굵은 꼬리와 긴 발, 주머니에서 내다보는 새끼. 껑충 뛴다. */
const kangaroo = upright({
  name: "캥거루",
  stride: 24,
  tall: 33,
  leap: 5,
  arms: { far: "8", near: "9", at: [-4, 5, -15] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const { up, squat, x: ahead, y: sole, air } = hop(v, 6), y = walking ? up + squat : 0, nod = walking ? y : -(q % 2), lag = air ? -2 : 0;
    put(layer().line(-6, -6, -10, -3 + lag, "9", 4).line(-10, -2 + lag, -14, -1 + lag, "9", 2), 0, y);
    put(layer().line(1, -5, 1 + ahead, -1, "8", 3).rect(ahead, -1, 9, 2, "8"), 0, sole);
    put(layer().blob([[-8, -6], [-5, -14], [0, -19], [5, -18], [6, -10], [6, -4], [0, -1], [-6, -2]], tones("8", "9", "9")), 0, y);
    put(layer().line(-3, -4, -5 + ahead, 0, "9", 4).rect(-6 + ahead, 0, 10, 2, "9"), 0, sole);
    // 주머니와 새끼
    const j = layer().rect(1, -13, 1, 2, "8").rect(5, -13, 1, 2, "8").rect(1, -11, 5, 4, "0").rect(2, -10, 1, 1, "K").rect(4, -10, 1, 1, "K").rect(3, -8, 1, 1, "8");
    put(j, 0, y + (walking ? 0 : q % 2));
    put(layer().blob([[-1, -8], [3, -7], [7, -8], [7, -4], [4, -2], [0, -3]], (_, v) => (v < 0.2 ? "8" : "q")), 0, y);
    arms(layer().line(-1, -16, -2, -11, "8", 2).rect(6, -15, 3, 2, "9").rect(8, -13, 2, 2, "8"), 0, y);
    neck(scarf(layer, -3, 6, -19, { sag: 5 }), 0, nod);
    const d = layer().poly([[-2, -25], [-4 + lag, -30], [-2 + lag, -31], [1, -26]], "9").poly([[4, -26], [5 + lag, -31], [7 + lag, -30.4], [7, -25]], "9").line(-1, -27, -2 + lag, -29, "z").line(5, -27, 6 + lag, -29, "z");
    d.blob([[-4, -23], [-2, -27], [2, -28], [7, -26], [11, -22], [11, -19], [7, -17.4], [1, -17.4], [-3, -19]], tones("8", "9", "9"));
    d.blob([[3, -20], [7, -22], [11, -21], [10, -17], [4, -17]], "q", true).rect(9, -22, 3, 2, "K");
    eyes(d, -1, 5, -24);
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const { up, squat, x: ahead, y: sole, air } = hop(v, 6), y = walking ? up + squat : 0, nod = walking ? y : -(q % 2), lag = air ? -2 : 0;
    const d = layer().blob([[6, -23], [11.6, -22], [11, -18.4], [5, -18]], "q").rect(10, -23, 2, 2, "K");
    d.poly([[-2, -25], [-4 + lag, -30], [-2 + lag, -31], [1, -26]], "9").poly([[4, -26], [5 + lag, -31], [7 + lag, -30.4], [7, -25]], "9");
    d.blob([[-4, -23], [-2, -27], [2, -28], [6, -26.4], [8, -22], [6, -18], [1, -17], [-3, -19]], tones("8", "9", "9"));
    head(d, 0, nod);
    put(layer().line(4, -6, 4 + ahead, -2, "8", 3).rect(3 + ahead, -2, 7, 2, "8"), 0, sole);
    arms(layer().line(5, -15, 8, -12, "9", 2).rect(8, -13, 2, 2, "8"), 0, y);
    neck(scarf(layer, -4, 7, -19), 0, nod);
    put(layer().blob([[-7, -6], [-5, -12], [-3, -16], [1, -17.4], [5, -16], [7, -11], [8, -5], [4, -1.6], [-4, -1]], tones("8", "9", "9")), 0, y);
    put(layer().line(-2, -4, -4 + ahead, 0, "9", 4).rect(-5 + ahead, 0, 7, 2, "9"), 0, sole);
    // 땅을 받치는 굵은 꼬리
    put(layer().line(-1, -6, -5, -3 + lag, "8", 5).line(-6, -2 + lag, -10, 0 + lag, "8", 3).line(-11, 1 + lag, -14, 1 + lag, "8", 2), 0, y);
  },
});

/** 카피바라: 네모난 큰 머리와 뭉툭한 주둥이, 졸린 눈. 다리가 또렷한 네모진 몸으로 느긋이 걷는다. */
const capybara = four({
  name: "카피바라",
  stride: 12,
  tall: 29,
  spots: (v) => ({ top: [5, -24], mouth: v.back ? [6, -5] : [11, -5] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, [[3, 0, 6, true], [-7, -1, 0, true]], 3, 6, "k", "L", "l");
    feet(pen, v, [[0, 2, 0, false], [-11, 0, 6, false]], 3, 7, "f", "k", "l");
    const b = layer().blob([[-13, -9], [-12, -14], [-6, -16], [2, -16], [6, -11], [4, -5], [-4, -5], [-12, -5]], (_, v) => (v < 0.4 ? "F" : "f"));
    for (const [x, y] of [[-10, -12], [-7, -9], [-4, -13], [-10, -7], [-3, -8]]) b.line(x, y, x - 1, y + 1, "k");
    put(b, 0, up);
    neck(scarf(layer, -4, 8, -12, { sag: 6, edge: 3.6 }), 0, nod);
    const d = layer().blob(round(-3, -22, 1.6, 1.8), "k").blob(round(4, -23, 1.6, 1.8), "f").rect(-3, -22, 1, 1, "l").rect(4, -23, 1, 1, "l");
    d.poly([[-5, -19], [-3, -21.6], [6, -22], [13, -20.6], [15, -19], [15, -10], [13, -8], [2, -8], [-4, -10]], (u, v) => (u < 0.2 ? "k" : v < 0.6 ? "F" : "f"));
    d.poly([[9, -21], [14, -21], [15, -18], [15, -10], [13, -8], [9, -8]], "r", true).rect(10, -18, 1, 2, "l").rect(13, -18, 1, 2, "l").rect(12, -15, 1, 3, "l").rect(9, -12, 5, 1, "l");
    for (const x of [-2, 5]) d.rect(x, -18, 3, 1, "l").rect(x, -17, 3, 1, "K").put(x + 2, -17, "e");
    head(d, 0, nod - 2);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 3, 7, "f", "k", "l");
    const d = layer().poly([[9, -21], [15, -20.6], [16, -18], [16, -11], [14, -9], [9, -9]], "r").rect(14, -19, 1, 2, "l").rect(13, -13, 3, 1, "l");
    d.blob(round(-2, -22, 1.6, 1.8), "k").blob(round(6, -23, 1.6, 1.8), "f");
    d.poly([[-5, -19], [-3, -21.6], [6, -22], [11, -21], [12, -18], [12, -9], [2, -8], [-4, -10]], (u, v) => (u < 0.2 ? "k" : v < 0.6 ? "F" : "f"));
    head(d, 0, nod - 2);
    neck(scarf(layer, -6, 11, -14), 0, nod);
    // 꼬리 없는 네모진 엉덩이
    const b = layer().poly([[-10, -9], [-8, -12], [6, -12.6], [9, -10], [9, -6], [6, -4], [-7, -3], [-10, -5]], (u, v) => (u < 0.16 ? "k" : v < 0.4 ? "F" : "f"));
    for (const [x, y] of [[-6, -10], [-2, -11], [3, -10], [-4, -6], [1, -7], [6, -8], [4, -5]]) b.line(x, y, x - 1, y + 1, "k");
    put(b, 0, up);
  },
});

/** 아르마딜로: 띠를 두른 갑옷 등딱지, 쫑긋한 긴 귀, 뾰족한 분홍 주둥이. 종종걸음. */
const armadillo = four({
  name: "아르마딜로",
  stride: 8,
  tall: 23,
  sniff: { nod: 5, ahead: 4 },
  // 꾸러미는 긴 귀 대신 등딱지에 싣고, 널빤지는 두 귀 끝에 얹는다
  spots: (v) => ({ top: [4, -21], saddle: v.cargo === "planks" ? undefined : v.back ? [-4, -13] : [-4, -15], mouth: v.back ? [5, -2] : [12, -1] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    put(layer().line(-10, -4, -13, -1, "u", 2).line(-13, -1, -14, 0, "T", 1).rect(-12, -3, 1, 2, "T"));
    feet(pen, v, [[4, 0, 4, true], [-6, 0, 0, true], [1, 2, 0, false], [-9, 1, 4, false]], 3, 4, "s", "d");
    const b = layer().blob([[-12, -4], [-11, -11], [-6, -16], [0, -16.6], [5, -13], [7, -6], [5, -3], [-3, -2], [-10, -2]], (_, v) => (v > 0.86 ? "T" : v < 0.3 ? "U" : "u"));
    // 등의 띠 넷
    for (const x of [-8, -5, -2, 1]) b.poly([[x, -18], [x + 1.4, -18], [x + 1, -10], [x - 0.4, -1], [x - 1.6, -1], [x - 0.6, -10]], "t", true);
    put(b, 0, up);
    neck(scarf(layer, 1, 10, -7, { sag: 5 }), 0, nod);
    const d = layer().poly([[2, -13], [0, -20], [2, -21], [5, -14]], "d").poly([[5, -14], [6, -21], [8, -21], [8, -13]], "s").rect(7, -19, 1, 4, "z");
    d.blob([[1, -11], [3, -14.6], [7, -14.6], [10, -11.4], [14, -8], [14, -6], [9, -5], [3, -6.4]], (u, v) => (v < 0.34 ? "U" : u < 0.2 ? "d" : "s"));
    eyes(d, 4, 8, -11, 2);
    d.rect(13, -8, 2, 2, "K");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 3, 4, "s", "d");
    const d = layer().poly([[2, -13], [0, -20], [2, -21], [5, -14]], "d").poly([[6, -14], [7, -21], [9, -21], [9, -13]], "s");
    d.blob([[2, -11], [4, -15], [8, -15], [11, -12.4], [14, -11], [14.6, -8.6], [10, -7], [3, -7]], (u, v) => (v < 0.34 ? "U" : u < 0.2 ? "d" : "s")).rect(14, -11, 2, 2, "K");
    head(d, 0, nod);
    neck(scarf(layer, 1, 12, -11), 0, nod);
    const b = layer().blob([[-10, -5], [-9, -11], [-4, -15], [2, -15.4], [7, -12], [9, -6], [7, -2.6], [-1, -1], [-8, -2]], (_, v) => (v > 0.86 ? "T" : v < 0.3 ? "U" : "u"));
    // 등을 가로지르는 띠
    for (const y of [-12, -9, -6]) {
      const arc = [-11, -7, -3, 1, 5, 10].map((x): Point => [x, y + (x / 7) ** 2]);
      b.poly([...arc, ...arc.map(([x, top]): Point => [x, top + 1.2]).reverse()], "t", true);
    }
    put(b, 0, up);
    put(layer().line(-1, -4, -6, -1, "u", 2).line(-7, 0, -11, 1, "T", 1).rect(-4, -3, 1, 2, "T"));
  },
});

/** 미어캣: 말뚝처럼 꼿꼿이 서서 두 손을 모으고 두리번거린다. 갈 때도 선 채로 종종 달린다. */
const meerkat = upright({
  name: "미어캣",
  stride: 12,
  tall: 31,
  arms: { far: "f", near: "F", at: [-5, 4, -15] },
  front(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = bob(v), look = walking ? 1 : q % 2 ? 1 : -1, wag = walking && q % 12 >= 6 ? 1 : 0;
    if (walking) put(layer().line(-4, -4, -9, -7 - wag, "f", 2).line(-9, -7 - wag, -12, -11 - wag, "f", 2).rect(-13, -14 - wag, 2, 3, "l"));
    else put(layer().line(-3, -2, -9, 0, "f", 2).rect(-12, 0, 3, 2, "l"));
    feet(pen, v, [[2, 0, 6, true], [-4, 1, 0, false]], 3, 4, "F", "f");
    put(layer().blob([[-3, -18], [0.5, -20], [4, -18], [5, -10], [6, -5], [4, -1], [-3, -1], [-5, -5], [-4, -10]], tones("f", "F", "F")).blob([[-1, -16], [3, -16], [3.6, -5], [1, -2], [-2, -5]], "q", true), 0, up);
    arms(layer().line(-4, -15, -2, -11, "f", 2).rect(0, -11, 1, 2, "l").line(4, -15, 2, -11, "F", 2).rect(1, -11, 1, 2, "l"), 0, up);
    neck(scarf(layer, -4, 5, -20, { sag: 4, edge: 2.4 }), 0, up);
    const d = layer().blob(round(-5, -24, 1.7, 1.9), "l").blob(round(6, -24, 1.7, 1.9), "l");
    d.blob([[-5, -24], [-3, -28.6], [0.5, -30], [4, -28.6], [6, -24], [4, -20.6], [0.5, -19.4], [-3, -20.6]], tones("f", "F", "0"));
    d.blob([[-3 + look, -21], [0.5 + look, -24], [4 + look, -21], [3 + look, -19], [-2 + look, -19]], "q", true);
    for (const x of [-4, 2]) d.rect(x + look, -26, 3, 4, "l").rect(x + 1 + look, -25, 2, 2, "K").put(x + 1 + look, -25, "e");
    d.rect(look, -22, 2, 1, "K");
    head(d, 0, up);
  },
  back(pen, v) {
    const { layer, put, head, neck, arms } = pen, { walking, q } = v;
    const up = bob(v), look = walking ? 1 : q % 2 ? 1 : -1, wag = walking && q % 12 >= 6 ? 1 : 0;
    feet(pen, v, solesBack(v), 3, 4, "F", "f");
    const d = layer().blob([[3, -26], [9 + look, -24], [9 + look, -21], [3, -20]], "q").rect(8 + look, -24, 2, 1, "K");
    d.blob(round(-5, -24, 1.7, 1.9), "l").blob(round(5, -25, 1.7, 1.9), "l");
    d.blob([[-5, -24], [-3, -28.6], [0.5, -30], [4, -28.6], [5, -24], [4, -20.6], [0.5, -19.4], [-3, -20.6]], tones("f", "F", "F")).blob(round(5, -25, 1.4, 1.9), "l");
    head(d, 0, up);
    arms(layer().line(4, -15, 7, -12, "F", 2).rect(7, -12, 1, 2, "l"), 0, up);
    neck(scarf(layer, -4, 6, -20, { sag: 4 }), 0, up);
    // 등의 짙은 가로줄
    const b = layer().blob([[-3, -16], [0.5, -17.4], [4, -16], [5, -10], [6, -5], [4, -1], [-3, -1], [-5, -5], [-4, -10]], tones("f", "F", "F"));
    for (const y of [-14, -11, -8, -5]) b.rect(-2, y, 6, 1, "k");
    put(b, 0, up);
    if (walking) put(layer().line(0, -3, -7, -5 - wag, "f", 2).line(-8, -6 - wag, -11, -11 - wag, "f", 2).rect(-12, -14 - wag, 2, 3, "l"));
    else put(layer().line(0, -2, -7, 0, "f", 2).rect(-11, 0, 4, 2, "l"));
  },
});

/** 사막여우: 머리보다 큰 두 귀, 작은 크림색 몸. 앉아서 귀를 세우고, 갈 때는 귀를 젖히고 깡충거린다. */
const fennec = four({
  name: "사막여우",
  stride: 16,
  tall: 30,
  // 꾸러미는 두 귀 사이에 끼운다
  spots: (v) => ({ top: [1, v.cargo === "planks" ? -27 : -20], mouth: v.back ? [4, -5] : [1, -4] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking } = v;
    const { up, x: ahead, y: sole } = hop(v, 3), nod = nodOf(v, up), hx = walking ? 1 : 0, lag = walking && up < 0 ? 1 : 0;
    if (walking) {
      put(layer().blob([[-6, -7], [-9, -9], [-13, -7], [-12, -4], [-7, -4]], (u) => (u < 0.3 ? "l" : "P")), 0, up - lag);
      put(layer().line(-5, -4, -6 + ahead, -1, "P", 2).rect(-7 + ahead, -1, 4, 2, "P"), 0, sole);
      put(layer().line(4, -4, 4 + ahead, 0, "q", 2).rect(4 + ahead, 0, 3, 2, "q"), 0, sole);
      put(layer().blob([[-7, -7], [-1, -9], [6, -9], [7, -5], [2, -3], [-6, -3]], (_, v) => (v < 0.4 ? "0" : "q")), 0, up);
    } else {
      put(layer().blob([[-4, 0], [-10, 1], [-13, -2], [-11, -5], [-8, -4], [-4, -4]], (u) => (u < 0.3 ? "l" : "P")));
      put(layer().blob([[-4, -9], [4, -9], [6, -4], [5, 0], [-4, 0], [-6, -4]], tones("P", "0", "0")).blob([[-1, -8], [3, -8], [3, -4], [1, -2], [-1, -4]], "q", true).rect(-3, -1, 3, 2, "q").rect(2, -1, 3, 2, "q"));
    }
    neck(scarf(layer, -5, 6, -9, { sag: 4, edge: 2.4 }), 0, nod);
    const d = layer();
    d.blob([[-7, -13], [-12, -20 + lag], [-13, -27 + lag * 2], [-10, -28 + lag * 2], [-4, -23 + lag], [0, -17]], "P").blob([[-7, -15], [-10, -20 + lag], [-11, -25 + lag * 2], [-6, -22 + lag], [-3, -17]], "z");
    d.blob([[8, -13], [13, -20 + lag], [14, -27 + lag * 2], [11, -28 + lag * 2], [5, -23 + lag], [1, -17]], "0").blob([[8, -15], [11, -20 + lag], [12, -25 + lag * 2], [7, -22 + lag], [4, -17]], "z");
    d.blob([[-7, -13], [-4, -17], [0.5, -18.4], [5, -17], [8, -13], [4, -9], [0.5, -7.6], [-3, -9]], tones("P", "0", "0"));
    d.poly([[-8, -12], [-3, -12.6], [0.5, -13.6], [4, -12.6], [9, -12], [4, -7], [-3, -7]], "q", true);
    eyes(d, -4, 4, -14);
    d.rect(0, -11, 2, 2, "K");
    head(d, hx, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking } = v;
    const { up, x: ahead, y: sole } = hop(v, 3), nod = nodOf(v, up), hx = walking ? 2 : 1, lag = walking && up < 0 ? 1 : 0;
    const ears = layer().blob([[-7, -13], [-12, -20 + lag], [-13, -27 + lag * 2], [-10, -28 + lag * 2], [-4, -23 + lag], [0, -17]], "P");
    ears.blob([[8, -13], [13, -20 + lag], [14, -27 + lag * 2], [11, -28 + lag * 2], [5, -23 + lag], [1, -17]], "0");
    head(ears.line(-6, -18, -10, -24 + lag, "p").line(7, -18, 11, -24 + lag, "F"), hx, nod);
    const d = layer().blob([[6, -14], [10.6, -12.6], [10.6, -10], [5, -9]], "q").rect(10, -13, 2, 2, "K");
    d.blob([[-7, -13], [-4, -17], [0.5, -18.4], [5, -17], [8, -13], [4, -9], [0.5, -7.6], [-3, -9]], tones("P", "0", "0"));
    head(d, hx, nod);
    if (walking) put(layer().line(5, -5, 6 + ahead, -2, "q", 2).rect(6 + ahead, -2, 3, 2, "q"), 0, sole);
    neck(scarf(layer, -4, 8, -9, { sag: 4 }), 0, nod);
    if (walking) {
      put(layer().blob([[-6, -6], [0, -7.6], [6, -7.4], [7, -4.6], [2, -2], [-5, -2.6]], tones("P", "0", "0")), 0, up);
      put(layer().line(-3, -4, -4 + ahead, 0, "P", 2).rect(-5 + ahead, 0, 4, 2, "P"), 0, sole);
      put(layer().blob([[0, -6], [-6, -9], [-11, -8], [-13, -5], [-10, -3], [-5, -3]], (u) => (u < 0.3 ? "l" : "P")), 0, up - lag);
    } else {
      put(layer().rect(-4, 0, 4, 2, "q").rect(3, -1, 4, 2, "q").blob([[-4, -6], [1, -7], [5, -6], [7, -3], [5, 0], [-4, 0.6], [-6, -3]], tones("P", "0", "0")));
      put(layer().blob([[2, -1], [-4, 2], [-10, 2], [-13, -2], [-11, -5], [-8, -4], [-3, -4]], (u) => (u < 0.3 ? "l" : "P")));
    }
  },
});

/** 북극곰: 흰 산 같은 몸, 작은 귀, 검은 코. 넓은 발로 묵직하게 걷는다. */
const polarBear = four({
  name: "북극곰",
  stride: 16,
  tall: 27,
  spots: (v) => ({ mouth: v.back ? [5, -8] : [4, -4] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, [[4, 0, 8, true], [-5, -1, 0, true]], 5, 5, "U", "u", "U");
    feet(pen, v, [[-1, 2, 0, false], [-12, 0, 8, false]], 6, 6, "q", "U", "q");
    put(layer().blob([[-13, -9], [-12, -16], [-6, -20], [2, -19], [8, -13], [7, -5], [0, -3], [-10, -3]], (u, v) => (v > 0.76 || u < 0.16 ? "U" : "q")), 0, up);
    neck(scarf(layer, -4, 10, -10, { sag: 6, edge: 3.6 }), 0, nod);
    const d = layer().blob(round(-3, -23, 2.2, 2.2), "U").blob(round(8, -23, 2.2, 2.2), "q").rect(-3, -23, 1, 1, "I").rect(8, -23, 1, 1, "I");
    d.blob([[-5, -17], [-3, -21.6], [2.5, -23.4], [8, -21.6], [10, -17], [9, -12], [5, -9], [1, -9], [-3, -11.6]], (u) => (u < 0.2 ? "U" : "q"));
    d.blob([[0, -12], [2, -15.6], [6, -15.6], [9, -12], [6, -8.6], [2, -8.6]], "U", true).blob([[1, -12], [2.6, -15.6], [6.4, -15.6], [8, -12], [6, -9], [3, -9]], "q", true);
    eyes(d, -2, 7, -18);
    d.rect(2, -15, 5, 2, "K").rect(3, -13, 3, 1, "K").rect(3, -11, 3, 1, "u");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 6, 6, "q", "U", "q");
    const d = layer().blob([[8, -20], [14, -18], [14.6, -14.6], [8, -12]], "q").rect(14, -18, 2, 3, "K");
    d.blob(round(-2, -23, 2.2, 2.2), "U").blob(round(9, -23, 2.2, 2.2), "q");
    d.blob([[-4, -17], [-2, -21.6], [3.5, -23.4], [9, -21.6], [11, -17], [9, -10], [-2, -10]], (u) => (u < 0.2 ? "U" : "q"));
    head(d, 0, nod);
    neck(scarf(layer, -8, 12, -14), 0, nod);
    put(layer().blob([[-11, -8], [-8, -11.6], [0, -13], [8, -11.6], [11, -7.6], [8, -3], [0, -1], [-9, -3]], (u, v) => (v > 0.8 || u < 0.16 ? "U" : "q")).line(0, -6, 0, -2, "U").line(-7, -4, -4, -3, "U").line(5, -3, 8, -4, "U").line(-9, -10, -12, -11, "q", 3), 0, up);
  },
});

/** 웜뱃: 땅딸막한 술통 몸, 짧은 다리, 넓적한 코와 작은 귀. 몸이 거의 바닥에 닿는다. */
const wombat = four({
  name: "웜뱃",
  stride: 8,
  tall: 19,
  leap: 3,
  sniff: { nod: 3, ahead: 4 },
  // 꾸러미는 등에 싣고, 등보다 긴 널빤지는 머리에 인다
  spots: (v) => ({ saddle: v.cargo === "planks" ? undefined : v.back ? [-6, -10] : [-5, -16], mouth: v.back ? [6, -4] : [11, 0] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, [[5, 0, 4, true], [-6, 0, 0, true], [1, 2, 0, false], [-10, 1, 4, false]], 4, 3, "f", "k", "r");
    // 술통 같은 등이 머리보다 높다
    put(layer().blob([[-15, -6], [-14, -12], [-8, -16.6], [0, -17], [7, -12], [7, -2], [-3, -0.6], [-13, -1]], (_, v) => (v < 0.3 ? "r" : v > 0.76 ? "k" : "f")), 0, up);
    neck(scarf(layer, -3, 12, -5, { sag: 5 }), 0, nod);
    const d = layer().poly([[-4, -11], [-5, -16.6], [-2, -16], [0, -13]], "k").poly([[9, -13], [11, -16], [14, -16.6], [13, -11]], "f").rect(-4, -15, 1, 2, "l").rect(12, -15, 1, 2, "l");
    d.blob([[-6, -8], [-4, -12.6], [4.5, -14], [13, -12.6], [15, -8], [12, -4], [4.5, -3], [-3, -4]], tones("k", "f", "r"));
    eyes(d, -3, 11, -11);
    // 얼굴의 절반인 넓은 코
    d.blob([[-1, -6], [1, -11.6], [8, -11.6], [10, -6], [7, -3.4], [2, -3.4]], "F", true).blob([[0, -9], [2, -11.4], [7, -11.4], [9, -9], [7, -6.4], [2, -6.4]], "K").rect(2, -10, 2, 1, "I").rect(4, -6, 1, 2, "l").rect(2, -4, 5, 1, "l");
    head(d, 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen;
    const up = bob(v), nod = nodOf(v, up);
    feet(pen, v, pawsBack(v), 4, 4, "f", "k", "r");
    const d = layer().poly([[-1, -14], [-2, -19.6], [1, -19], [3, -15]], "k").poly([[8, -15], [9, -19], [12, -19.6], [11, -13]], "f");
    d.blob([[8, -15], [14, -14], [15.6, -11], [13, -8], [7, -8]], "F").rect(14, -14, 2, 3, "K");
    head(d.blob([[-3, -11], [-1, -15.6], [5, -17], [11, -15.6], [13, -11], [10, -7], [0, -7]], tones("k", "f", "r")), 0, nod);
    neck(scarf(layer, -7, 12, -14), 0, nod);
    // 꼬리 없이 펑퍼짐한 엉덩이
    put(layer().blob([[-12.6, -8], [-10, -11.6], [-3, -13], [5, -12], [10, -8.4], [9.6, -4], [5, -1.4], [-8, -1], [-12, -4]], (u, v) => (v < 0.3 ? "r" : v > 0.76 || u < 0.12 ? "k" : "f")).line(-2, -6, -2, -2, "k").line(-9, -3, -6, -2, "k").line(2, -2, 5, -3, "k"), 0, up);
  },
});

/** 오리너구리: 오리 같은 넓은 부리에 비버 같은 납작한 꼬리. 물갈퀴 발로 낮게 기어간다. */
const platypus = four({
  name: "오리너구리",
  stride: 12,
  tall: 23,
  sniff: { nod: 6, ahead: 4 },
  spots: (v) => ({ mouth: v.back ? [5, -4] : [9, -1] }),
  front(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), slap = walking ? 0 : q % 2;
    const t = layer().blob([[-7, -7], [-10, -10 - slap], [-14, -9 - slap], [-14, -3 - slap], [-10, -1 - slap], [-6, -3]], "L");
    for (const [x, y] of [[-13, -7], [-11, -8], [-12, -5], [-10, -6], [-9, -4], [-11, -3]]) t.put(x, y - slap, "r");
    put(t, 0, up);
    feet(pen, v, [[4, 0, 6, true], [-5, -1, 0, true]], 4, 3, "D", "C");
    feet(pen, v, [[-1, 2, 0, false], [-9, 1, 6, false]], 5, 4, "D", "C");
    put(layer().blob([[-9, -5], [-6, -10], [0, -11], [6, -10], [7, -4], [2, -1.6], [-6, -1.6]], (_, v) => (v > 0.7 ? "r" : v < 0.35 ? "k" : "L")), 0, up);
    neck(scarf(layer, -3, 8, -8, { sag: 5 }), 0, nod);
    const d = layer().blob([[-5, -13], [-3, -19], [2, -21], [7, -19], [9, -13], [6, -8], [-1, -8]], tones("L", "k", "k"));
    eyes(d, -2, 5, -17);
    d.rect(-3, -14, 2, 1, "r");
    head(d, 0, nod);
    head(layer().blob([[-1, -10], [2, -12.6], [7, -12.4], [12, -11.6], [14.4, -9], [12, -6.6], [5, -6], [0, -7]], (_, v) => (v < 0.6 ? "m" : "I")).rect(6, -11, 1, 1, "i").rect(9, -11, 1, 1, "i"), 0, nod);
  },
  back(pen, v) {
    const { layer, put, head, neck } = pen, { walking, q } = v;
    const up = bob(v), nod = nodOf(v, up), slap = walking ? 0 : q % 2;
    feet(pen, v, pawsBack(v), 5, 4, "D", "C");
    // 머리 옆으로 나온 넓은 부리
    head(layer().blob([[5, -16], [11, -16.4], [15.6, -14.6], [16, -12], [11, -10.6], [5, -11]], (_, v) => (v < 0.6 ? "m" : "I")).rect(13, -15, 1, 1, "i"), 0, nod);
    head(layer().blob([[-4, -13], [-2, -19], [3, -21], [8, -19], [10, -13], [7, -8], [0, -8]], tones("L", "k", "k")), 0, nod);
    neck(scarf(layer, -5, 10, -11), 0, nod);
    put(layer().blob([[-8, -5], [-5, -8.4], [1, -9.4], [7, -8], [9, -5], [5, -2], [-5, -1.6]], (_, v) => (v > 0.75 ? "r" : v < 0.35 ? "k" : "L")), 0, up);
    // 비버 같은 납작한 꼬리
    const t = layer().blob([[1, -6], [-4, -8], [-11, -8 - slap], [-14, -4 - slap], [-12, 0 - slap], [-6, 1], [0, -2]], "L");
    for (const [x, y] of [[-12, -5], [-10, -7], [-10, -3], [-8, -5], [-8, -1], [-6, -7], [-6, -3], [-4, -5], [-3, -2]]) t.put(x, y - (x < -7 ? slap : 0), "r");
    put(t, 0, up);
  },
});

export const WILD = { monkey, gorilla, sloth, koala, kangaroo, capybara, armadillo, meerkat, fennec, polarBear, wombat, platypus };
