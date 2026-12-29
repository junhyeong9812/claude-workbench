// 모험가 — 직업 여섯, 방향 넷, 동작 넷. 2등신이고 머리와 모자가 가장 크다.
// 오른쪽을 보는 몸을 찍고 왼쪽은 뒤집는다. 직업은 모자와 머리의 윤곽으로 가르고, 꼭 필요한 소품만 몸 밖에 띄워 둔다.
import { CLOAKS, type Cloak } from "../colors";
import { Dots, type Fill, type Paint, type Picture } from "./dots";
import { HAIRS } from "./inks";

export type Job = "mage" | "knight" | "archer" | "dwarf" | "bard" | "cleric";
export const JOBS: Job[] = ["mage", "knight", "archer", "dwarf", "bard", "cleric"];
export const JOB_NAMES: Record<Job, string> = { mage: "마법사", knight: "기사", archer: "궁수", dwarf: "드워프", bard: "음유시인", cleric: "성직자" };

/** 보는 쪽: 칸의 a가 느는 쪽(앞 오른쪽), b가 느는 쪽(앞 왼쪽), a가 주는 쪽(뒤 왼쪽), b가 주는 쪽(뒤 오른쪽). */
export type Facing = "a+" | "b+" | "a-" | "b-";
export const isBack = (f: Facing) => f === "a-" || f === "b-";
export const isLeft = (f: Facing) => f === "b+" || f === "a-";

export type Look = { job: Job; cloak: Cloak; hair: number };
/** step은 걷기의 걸음(0–15, 1px에 하나), 서기와 앉기의 숨(0·1). rise는 앉고 일어서는 사이의 구부린 자세. mug는 잔의 높이(0 없음 · 1 가슴 · 2 입). armed면 활과 칼을 지닌다. */
export type Pose = { act: "stand" | "walk" | "sit" | "rise"; step: number; mug?: number; armed?: boolean };

/** 머리 꼭대기의 높이(px) — 머리 위 표시의 자리. */
export const TALL: Record<Job, number> = { mage: 38, knight: 37, archer: 35, dwarf: 28, bard: 42, cleric: 42 };
/** 모자까지의 폭(px) — 이름표가 비켜 가는 자리. */
export const WIDE = 24;

/** 한 걸음은 가로 8px. 디딘 발은 몸이 나아간 만큼 뒤로 가서 바닥에 붙어 있다. */
export const STRIDE = 16;
const LIFT = [0, 1, 2, 2, 2, 1, 1, 0];
/** 걸음 q에서 발이 몸 앞으로 나간 px와 들린 높이. 서로 반대인 두 발이 이 하나를 나눠 쓴다. 발은 앞뒤로 reach px씩 나간다. */
export function footAt(q: number, reach = 4): { ahead: number; lift: number } {
  const half = reach * 2;
  const k = q % (half * 2);
  return k < half ? { ahead: reach - k, lift: 0 } : { ahead: k - half - reach, lift: LIFT[Math.floor(((k - half) * 8) / half)] };
}
/** 나아간 px만큼 화면에서 내려온 줄. 몸의 자리도 같은 셈으로 정해서 디딘 발이 떨리지 않는다. */
export const rowsDown = (q: number, ahead: number, up: boolean) => {
  const s = up ? -q : q;
  return Math.floor((s + (up ? -ahead : ahead)) / 2) - Math.floor(s / 2);
};

/** 평평한 세 단계: 왼쪽이 그늘, 오른쪽이 밝다. */
const tones = (dark: string, mid: string, light: string, from = 0.6, to = 0.88): Fill => (u) => (u < 0.24 ? dark : u > from && u < to ? light : mid);
const CLOAK = tones("2", "3", "4");
const STEEL: Fill = (u) => (u < 0.3 ? "I" : u > 0.58 && u < 0.82 ? "M" : "m");

/** inner: 망토 사이로 보이는 옷(어두운·밝은). wide: 몸이 옆으로 더 넓은 px. low: 키가 작은 px. */
type Body = { inner: string; boots: string; wide: number; low: number };
const BODIES: Record<Job, Body> = {
  mage: { inner: "Vx", boots: "Lk", wide: 0, low: 0 },
  knight: { inner: "mM", boots: "Im", wide: 1, low: 0 },
  archer: { inner: "Nw", boots: "Lk", wide: 0, low: 0 },
  dwarf: { inner: "Lk", boots: "Lk", wide: 3, low: 5 },
  bard: { inner: "RP", boots: "Lk", wide: 0, low: 0 },
  cleric: { inner: "Pq", boots: "kr", wide: 0, low: 0 },
};

export function drawAdventurer({ job, cloak, hair }: Look, facing: Facing, pose: Pose): Picture {
  const [c, h] = [CLOAKS[cloak], HAIRS[hair]];
  const own: Record<string, Paint> = { "1": [c, 0], "2": [c, 1], "3": [c, 2], "4": [c, 3], h: [h, 0], H: [h, 1], j: [h, 2] };
  const sheet = new Dots(own);
  const layer = () => new Dots(own);
  const { inner: [shade, bright], boots, wide, low } = BODIES[job];
  const back = isBack(facing);
  const flip = isLeft(facing);
  const { act, step: q, mug = 0, armed = false } = pose;
  const [walking, sitting] = [act === "walk", act === "sit"];
  // 두 발이 겹치는 때 몸이 1px 오른다. 서 있을 때는 들숨에 머리만 오른다
  const body = walking ? (q % 8 >= 3 && q % 8 <= 6 ? -1 : 0) : act === "rise" ? 3 : sitting ? -1 : 0;
  const head = body + low - (walking || act === "rise" ? 0 : q % 2);
  const put = (d: Dots, dy = body) => d.over(sheet, { flip, dy });
  const swing = walking ? -Math.round(footAt(q + 8).ahead / 2) : 0;

  if (armed) beyond(job, layer, back, swing, put);

  // 1. 다리
  if (sitting && !back) {
    const lap = layer().poly([[-5 - wide, -10], [6 + wide, -10], [9 + wide, -7], [9 + wide, -4], [-4 - wide, -4], [-5 - wide, -6]], shade);
    for (const x of [5, -2]) lap.rect(x, -4, 3, 3, boots[1]).rect(x, -1, 4, 1, boots[1]);
    put(lap);
  } else if (!sitting) {
    for (const f of feet(walking, q, back)) put(layer().rect(f.x, f.y - 6, 4, 6, boots[f.far ? 0 : 1]), 0);
  }

  // 2. 종 모양 망토
  const hem = sitting ? (back ? -5 : -7) : act === "rise" ? -6 : walking ? -5 : -4;
  const top = -15 + low;
  const bell = layer().poly([[-4 - wide, top], [5 + wide, top], [8 + wide, hem], [-8 - wide, hem]], CLOAK);
  if (back) bell.line(-1, Math.min(top + 4, hem - 2), -2, hem - 1, "2").line(3, Math.min(top + 5, hem - 2), 4, hem - 1, "2");
  else bell.poly([[0, top], [3, top], [5 + wide / 2, hem], [-1 - wide / 2, hem]], (u) => (u > 0.5 ? bright : shade));
  if (!back && job === "knight") bell.rect(-1, -8, 6, 1, "G");
  if (!back && job === "cleric") bell.rect(1, top + 3, 1, hem - top - 4, "G").rect(0, top + 5, 3, 1, "G");
  bell.shear(top + 5, hem, walking ? (q % 16 < 8 ? 1 : -1) : 0);
  put(bell);
  if (!back && job !== "dwarf") put(layer().rect(1, top, 2, 2, "G").rect(2, top, 1, 1, "y"));

  // 3. 손: 망토 밖으로 소매 끝과 손만 나온다
  const arm = (x: number, y: number) => put(layer().rect(x, y, 2, 3, "3").rect(x, y + 3, 2, 2, "s"));
  if (mug === 0) {
    const y = (sitting ? -13 : -12) + (low ? 2 : 0);
    if (!back) arm(7 + wide + (walking ? swing : 0), y);
    arm((back ? 7 : -9) + (back ? wide : -wide) - (back ? -swing : swing), y);
  }

  // 4. 머리
  HEADS[job](layer, back, (d) => put(d, head));

  // 5. 잔
  if (mug && !back) {
    // 마실 때도 잔은 눈 아래에 있어서 얼굴이 가리지 않는다
    const y = mug === 2 ? -15 : low ? -13 : -11;
    put(layer().rect(2, y, 5, 5, "r").rect(2, y, 1, 5, "k").rect(2, y, 5, 1, "q").rect(2, y + 3, 5, 1, "I"), body + low);
    put(layer().rect(0, y + 2, 2, 2, "s").rect(7, y + 2, 2, 2, "s"), body + low);
  }
  return sheet.picture();
}

/** 두 발의 왼쪽 끝과 바닥 줄, 먼 발부터. 가까운 발이 1px 더 아래에 있다. */
function feet(walking: boolean, q: number, back: boolean) {
  const place = (x: number, phase: number, far: boolean) => {
    const { ahead, lift } = walking ? footAt(q + phase) : { ahead: 0, lift: 0 };
    return { x: x + ahead, y: (far ? -1 : 0) - lift + (walking ? rowsDown(q, ahead, back) : 0), far, lift };
  };
  const [left, right] = walking ? [-3, -1] : [-5, 2];
  return back ? [place(left, 0, true), place(right, 8, false)] : [place(right, 8, true), place(left, 0, false)];
}

type Layer = () => Dots;
type Put = (d: Dots) => void;

/** 몸보다 뒤에 있는 소품. 활은 어깨에 메고, 칼은 손을 따라 `swing`만큼 흔들린다. */
function beyond(job: Job, layer: Layer, back: boolean, swing: number, put: Put) {
  const side = back ? 1 : -1;
  if (job === "archer") {
    const x = side * 14;
    put(layer().line(x, -26, x + side * 4, -20, "k", 2).line(x + side * 4, -20, x + side * 4, -10, "r", 2).line(x + side * 4, -10, x, -4, "k", 2).line(back ? x : x + 1, -24, back ? x : x + 1, -5, "q"));
  }
  if (job === "knight") {
    const x = 13 + swing;
    put(layer().poly([[x, -24], [x + 1.5, -27], [x + 3, -24], [x + 3, -12], [x, -12]], (u) => (u > 0.5 ? "M" : "m")).rect(x - 2, -12, 7, 2, "G").rect(x, -10, 3, 3, "L").rect(x, -7, 3, 1, "y"));
  }
}

/** 머리카락, 얼굴, 눈. 모자는 이 위에 씌운다. */
function face(layer: Layer, back: boolean, put: Put, bald = false) {
  const d = layer();
  if (back) {
    d.blob([[-8, -23], [8, -23], [8, -17], [5, -13], [-4, -13], [-8, -17]], tones("h", "H", "j", 0.55, 0.75));
    return put(d);
  }
  if (!bald) d.blob([[-8, -23], [8, -23], [8, -17], [6, -13], [-5, -13], [-9, -16]], "H").rect(-9, -19, 2, 4, "j");
  d.blob([[-4, -23], [8, -23], [8.6, -17], [5, -13.4], [0, -13.4], [-4.4, -17]], "S").rect(-4, -21, 13, 1, "s");
  if (!bald) d.poly([[-6, -23], [1, -23], [-3, -19], [-5, -18]], "H");
  put(features(d));
}
/** 눈, 볼, 입. */
function features(d: Dots): Dots {
  for (const x of [0, 5]) d.rect(x, -19, 2, 3, "K").rect(x + 1, -19, 1, 1, "e");
  return d.rect(-3, -16, 2, 1, "z").rect(7, -16, 1, 1, "z").rect(3, -15, 1, 1, "d");
}

const HEADS: Record<Job, (layer: Layer, back: boolean, put: Put) => void> = {
  mage(layer, back, put) {
    face(layer, back, put);
    const hat = layer().poly([[-7, -25], [8, -25], [5, -30], [1, -34], [-4, -37], [-8, -36], [-9, -34], [-5, -33], [-5, -29]], (u, v) => (u < 0.3 ? "2" : u > 0.6 && v < 0.9 ? "4" : "3"));
    hat.poly([[-8, -27.4], [9, -27.4], [9, -25], [-8, -25]], (u) => (u > 0.62 && u < 0.8 ? "y" : "G"), true);
    hat.blob([[-13, -24], [-6, -26], [8, -26], [14, -24], [8, -21.6], [-6, -21.6]], (u, v) => (v > 0.6 ? "2" : u > 0.5 ? "4" : "3"));
    put(hat);
  },
  knight(layer, back, put) {
    face(layer, back, put);
    // 투구 뒤로 넘어간 깃
    put(layer().blob([[1, -33], [-5, -36], [-12, -34], [-16, -28], [-15, -21], [-12, -20], [-11, -25], [-7, -29], [1, -30]], (u, v) => (v > 0.6 || u < 0.25 ? "2" : u > 0.6 ? "4" : "3")));
    const helm = layer().poly([[-10, -21], [-10, -25], [-8, -29], [-4, -31.6], [3, -31.6], [7, -29.6], [10, -25], [10, -21]], STEEL);
    // 뒤는 목까지 내려오는 판이 두 겹이다
    if (back) helm.poly([[-10, -21], [10, -21], [10, -17], [8, -13], [-8, -13], [-10, -17]], STEEL).rect(-10, -23, 20, 2, "G").rect(-10, -18, 20, 1, "i");
    else helm.rect(-10, -21, 6, 8, "I").rect(-8, -21, 4, 7, "m").rect(8, -21, 2, 6, "m").rect(-10, -23, 20, 2, "G").rect(3, -23, 4, 1, "y");
    put(helm);
  },
  archer(layer, back, put) {
    const hood = layer().blob([[-10, -13], [-11, -22], [-11, -28], [-15, -34], [-8, -33], [2, -31], [9, -27], [10.6, -20], [9, -13], [0, -11]], (u, v) => (u < 0.26 ? "2" : u > 0.55 && u < 0.86 && v < 0.75 ? "4" : "3"));
    if (back) hood.line(-1, -27, -1, -13, "2");
    put(hood);
    if (back) return;
    const d = layer().blob([[-4, -24], [3, -26], [8, -23], [8.6, -17], [5, -13.4], [0, -13.4], [-5, -17]], "S").poly([[-6, -27], [9, -27], [9, -21], [4, -22], [0, -20], [-3, -18], [-6, -18]], "H", true).poly([[1, -25], [6, -25], [5, -22]], "j", true);
    put(features(d));
  },
  dwarf(layer, back, put) {
    face(layer, back, put, true);
    // 배까지 덮는 수염. 망토와 발은 가리지 않는다
    if (!back) put(layer().blob([[-8, -18], [-5, -15], [0, -14], [5, -14], [8.6, -15.6], [9, -12.6], [6, -10], [2, -8], [-3, -9.4], [-7, -12.6]], (u, v) => (u < 0.22 ? "h" : u > 0.5 && u < 0.8 && v < 0.8 ? "j" : "H")).rect(2, -12, 3, 1, "h").rect(3, -15, 2, 2, "z"));
    for (const s of [1, -1]) put(layer().blob([[s * 9, -22], [s * 14, -24], [s * 15, -30], [s * 17.6, -26], [s * 16, -20], [s * 10, -19]], (_, v) => (v < 0.5 ? "q" : "P")));
    put(layer().poly([[-10, -22], [-10, -25], [-7, -29.6], [-3, -31.6], [4, -31.6], [8, -29.6], [11, -25], [11, -22]], STEEL).rect(-10, -23, 21, 2, "G").rect(4, -23, 4, 1, "y"));
  },
  bard(layer, back, put) {
    face(layer, back, put);
    // 모자보다 큰 깃털
    put(layer().blob([[-4, -27], [-9, -30], [-14, -36], [-13, -41], [-8, -40], [-3, -35], [-1, -28]], (u) => (u < 0.4 ? "P" : "q")).line(-11, -38, -3, -28, "p"));
    const cap = layer().blob([[-13, -25], [-10, -30], [-2, -32], [7, -30], [12, -26], [12, -23], [4, -21.4], [-7, -21.4], [-13, -22]], (u, v) => (v > 0.72 ? "2" : u > 0.5 && v < 0.55 ? "4" : "3"));
    if (!back) cap.rect(-4, -28, 3, 3, "G").rect(-3, -28, 1, 1, "y");
    put(cap);
  },
  cleric(layer, back, put) {
    face(layer, back, put);
    // 띠 위에서 벌어졌다가 뾰족하게 모이는 높은 모자
    const hat = layer().poly([[-9, -22], [-11, -30], [-6, -36], [0.5, -41], [7, -36], [12, -30], [10, -22]], (u) => (u < 0.28 ? "p" : u > 0.5 && u < 0.85 ? "q" : "P"));
    hat.rect(-10, -25, 21, 3, "3").rect(3, -25, 6, 3, "4").rect(-10, -25, 4, 3, "2");
    if (!back) hat.rect(1, -35, 2, 8, "G").rect(-2, -33, 8, 2, "G").rect(1, -35, 1, 2, "y");
    put(hat);
    // 모자 뒤에서 등까지 늘어진 두 가닥 띠
    if (back) for (const x of [-4, 3]) put(layer().rect(x, -22, 2, 9, "3").rect(x, -14, 2, 2, "G"));
  },
};
