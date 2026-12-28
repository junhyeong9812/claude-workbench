// 모험가 — 직업 여섯, 방향 넷, 동작 넷. 오른쪽을 보는 몸을 찍고 왼쪽은 뒤집는다.
// 손에 든 것은 뒤집지 않고 따로 놓는다: 오른손의 것은 앞모습에서 늘 화면 왼쪽, 뒷모습에서 늘 화면 오른쪽에 있다.
import { CLOAKS, type Cloak } from "../colors";
import { Dots, type Paint, type Picture } from "./dots";
import { BACK_HEADS, FRONT_HEADS } from "./heads";
import { HAIRS } from "./inks";

/** 마법사, 기사, 궁수, 드워프, 음유시인, 성직자. */
export type Job = "mage" | "knight" | "archer" | "dwarf" | "bard" | "cleric";
export const JOBS: Job[] = ["mage", "knight", "archer", "dwarf", "bard", "cleric"];

/** 보는 쪽: 칸의 a가 느는 쪽(앞 오른쪽), b가 느는 쪽(앞 왼쪽), a가 주는 쪽(뒤 왼쪽), b가 주는 쪽(뒤 오른쪽). */
export type Facing = "a+" | "b+" | "a-" | "b-";
export const isBack = (f: Facing) => f === "a-" || f === "b-";
const isLeft = (f: Facing) => f === "b+" || f === "a-";

export type Look = { job: Job; cloak: Cloak; hair: number };
/** step은 걷기의 걸음(0–15, 1px에 하나), 서기와 앉기의 숨(0·1). rise는 앉고 일어서는 사이의 구부린 자세. mug는 잔의 높이(0 없음 · 1 가슴 · 2 입). */
export type Pose = { act: "stand" | "walk" | "sit" | "rise"; step: number; mug?: number };

/** 머리 꼭대기의 높이(px) — 머리 위 표시의 자리. */
export const TALL: Record<Job, number> = { mage: 34, knight: 29, archer: 30, dwarf: 27, bard: 31, cleric: 30 };

/** 한 걸음은 가로 8px. 디딘 발은 몸이 나아간 만큼 뒤로 가서 바닥에 붙어 있다. */
export const STRIDE = 16;
const LIFT = [0, 1, 2, 2, 2, 1, 1, 0];
/** 걸음 q에서 발이 몸 앞으로 나간 px와 들린 높이. 서로 반대인 두 발이 이 하나를 나눠 쓴다. */
function footAt(q: number): { ahead: number; lift: number } {
  const k = q % STRIDE;
  return k < 8 ? { ahead: 4 - k, lift: 0 } : { ahead: k - 12, lift: LIFT[k - 8] };
}
/** 나아간 px만큼 화면에서 내려온 줄. 몸의 자리도 같은 셈으로 정해서 디딘 발이 떨리지 않는다. */
const rowsDown = (q: number, ahead: number, up: boolean) => {
  const s = up ? -q : q;
  return Math.floor((s + (up ? -ahead : ahead)) / 2) - Math.floor(s / 2);
};

type Body = { tunic: string; robe?: boolean; legs: [string, string]; boots: [string, string]; low?: number };
const BODIES: Record<Job, Body> = {
  mage: { tunic: "vVx", robe: true, legs: ["t", "T"], boots: ["l", "L"] },
  knight: { tunic: "ImM", legs: ["i", "I"], boots: ["I", "m"] },
  archer: { tunic: "nNw", legs: ["l", "L"], boots: ["L", "k"] },
  dwarf: { tunic: "tTu", legs: ["t", "T"], boots: ["l", "L"], low: 5 },
  bard: { tunic: "opP", legs: ["n", "N"], boots: ["l", "L"] },
  cleric: { tunic: "pPq", robe: true, legs: ["o", "p"], boots: ["l", "L"] },
};

export function drawAdventurer(look: Look, facing: Facing, pose: Pose): Picture {
  const c = CLOAKS[look.cloak];
  const hair = HAIRS[look.hair];
  const body = BODIES[look.job];
  const [ta, tb, tc] = [...body.tunic];
  const own: Record<string, Paint> = {
    "1": [c, 0], "2": [c, 1], "3": [c, 2], "4": [c, 3],
    h: [hair, 0], H: [hair, 1], j: [hair, 2],
  };
  const sheet = new Dots(own);
  const back = isBack(facing);
  const flip = isLeft(facing);
  const layer = () => new Dots(own);
  const sitting = pose.act === "sit";
  const walking = pose.act === "walk";
  const low = body.low ?? 0;
  const q = pose.step;
  // 몸통이 오르내리는 만큼: 걸을 때는 두 발이 겹치는 때, 서 있을 때는 들숨
  const rise = walking ? (q % 8 >= 3 && q % 8 <= 6 ? 1 : 0) : 0;
  const breath = walking ? rise : q;
  const crouch = pose.act === "rise" ? (low ? 1 : 3) : 0;
  const top = low + crouch - (sitting ? (low ? 5 : 2) : 0);
  const chest = top - rise;
  const head = top - breath;

  const hold: Hold = { sheet, layer, back, near: back ? facing === "a-" ? false : true : facing === "a+", dy: top - (walking ? rise : 0), low, sitting, walking, q };
  if (!sitting || look.job !== "dwarf") behind(look.job, hold);

  // 1. 망토의 안쪽(앞모습)
  const sway = walking ? -1 - (q % 8 < 4 ? 1 : 0) : 0;
  if (!back) {
    const cape = layer();
    const hem = sitting ? 7 : 11 - low;
    for (let r = 0; r < hem; r++) {
      const l = -6 - (r > 3 ? 1 : 0) - (r > 8 ? 1 : 0);
      cape.rect(l, -15 + r, 13 + (r > 6 ? 1 : 0), 1, "1").rect(l, -15 + r, 2, 1, "2");
    }
    cape.shear(-12, -15 + hem - 1, sway).over(sheet, { flip, dy: chest });
  }

  // 2. 다리
  const legs = layer();
  if (sitting) {
    if (!back) {
      for (const [x, y, far] of [[2, -1, 1], [-3, 0, 0]] as const) {
        const [dark, light] = body.legs;
        legs.rect(x, y - 9, 6, 3, body.robe ? (far ? ta : tb) : far ? dark : light);
        legs.rect(x + 3, y - 7, 3, 5, body.robe ? (far ? ta : tb) : far ? dark : light);
        legs.rect(x + 3, y - 2, 4, 2, far ? body.boots[0] : body.boots[1]);
      }
      legs.over(sheet, { flip });
    }
  } else {
    // 가까운 쪽 발이 화면 아래로 1px 더 나온다. 뒷모습에서는 가까운 쪽이 반대다
    const feet = [
      { x: 1, y: back ? 0 : -1, at: footAt(q + 8), far: !back },
      { x: -1, y: back ? -1 : 0, at: footAt(q), far: back },
    ];
    for (const f of feet.sort((m, n) => Number(n.far) - Number(m.far))) {
      const ahead = walking ? f.at.ahead : 0;
      const lift = walking ? f.at.lift : 0;
      const fx = f.x * (walking ? 1 : 2) + ahead;
      const fy = f.y - lift + (walking ? rowsDown(q, ahead, back) : 0);
      const cloth = f.far ? body.legs[0] : body.legs[1];
      const boot = f.far ? body.boots[0] : body.boots[1];
      const leg = layer();
      if (!body.robe) leg.line(f.x * 2 - 1, -8 + low + crouch - rise, fx - 1, fy - 4, cloth, 3);
      leg.rect(fx - 1, fy - 4, 3, 3, boot).rect(fx - 1, fy - 1, 4, 1, boot);
      leg.over(sheet, { flip });
    }
  }
  if (body.robe && !(sitting && !back)) {
    const skirt = layer();
    const n = sitting ? 3 : 6;
    for (let r = 0; r < n; r++) {
      const w = 9 + Math.floor(r / 2);
      const l = -4 - Math.floor(r / 3);
      skirt.rect(l, -8 + r, w, 1, tb).rect(l, -8 + r, 2, 1, ta).rect(l + w - 3, -8 + r, 2, 1, tc);
      skirt.put(l + 4, -8 + r, ta);
    }
    if (!sitting) skirt.shear(-6, -3, walking ? (q % 16 < 8 ? 1 : -1) : 0);
    skirt.over(sheet, { flip, dy: chest });
  }

  // 3. 몸통
  const torso = layer();
  const swing = walking ? -Math.round(footAt(q + 8).ahead / 2) : 0;
  if (back) {
    torso.rect(-5, -15, 10, 8 - (low ? 2 : 0), tb);
    torso.over(sheet, { flip, dy: chest });
    const cape = layer().stamp(sitting ? BACK_CAPE.slice(0, 9) : low ? [...BACK_CAPE.slice(0, 5), ...BACK_CAPE.slice(7)] : BACK_CAPE, -6, -16);
    cape.shear(-11, low ? -7 : -4, sway).over(sheet, { flip, dy: chest });
  } else {
    torso.stamp([
      `${ta}${tb}${tb}${tb}${tc}${tc}${tb}${tb}`,
      `${ta}${tb}${tb}${tb}${tc}${tc}${tc}${tb}`,
      `${ta}${tb}${tb}${tb}${tc}${tc}${tc}${tb}`,
      `${ta}${tb}${tb}${tb}${tc}${tc}${tb}${tb}`,
      body.robe ? "gGGGyyGG" : "lLLLyyLL",
      `${ta}${tb}${tb}${tb}${tc}${tc}${tc}${tb}`,
      `${ta}${tb}${tb}${ta}${tc}${tc}${tb}${tb}`,
    ].slice(0, low ? 6 : 7), -3, -14);
    torso.over(sheet, { flip, dy: chest, outline: false });
    if (look.job === "knight" || look.job === "archer") hands(look.job, hold, tb, ta, swing, flip);
    // 앞으로 넘어온 망토 자락과 어깨
    const mantle = look.job === "bard" ? layer().stamp(BARD_MANTLE.slice(0, sitting ? 8 : 10), -7, -16) : low ? layer().stamp(WIDE_MANTLE, -8, -16) : layer().stamp(FRONT_MANTLE.slice(0, sitting ? 8 : 10), -7, -16);
    mantle.shear(-10, -7, walking ? -1 : 0).over(sheet, { flip, dy: chest, outline: false });
  }

  // 4. 손
  const mug = sitting ? (pose.mug ?? 0) : 0;
  if (back || (look.job !== "knight" && look.job !== "archer")) {
    // 드워프와 음유시인은 앞이 수염과 류트로 가려져서 소매까지 망토로 덮는다
    const covered = look.job === "dwarf" || look.job === "bard";
    hands(look.job, hold, covered ? "3" : tb, covered ? "2" : ta, swing, flip);
  }

  // 5. 머리
  const art = (back ? BACK_HEADS : FRONT_HEADS)[look.job];
  layer().stamp(art.rows, art.x, art.bottom - art.rows.length).over(sheet, { flip, dy: head });
  if (mug === 2 && !back) drink(hold, flip, tb);

  // 6. 앞에 든 것
  before(look.job, hold);
  return sheet.picture();
}

const FRONT_MANTLE = [
  "....333443....",
  "..2333344433..",
  ".223333444433.",
  "2233333G444333",
  "223333..344.33",
  "22333.......33",
  "2233........23",
  "2233.........3",
  "223...........",
  "22............",
];
/** 류트가 한쪽을 가리는 만큼 가슴까지 여민 망토. */
const BARD_MANTLE = [
  "....333443....",
  "..2333344433..",
  ".223333444433.",
  "22333334443333",
  "22333333443333",
  "22333333444333",
  "2233333.344333",
  "2233.....34433",
  "223.......3433",
  "22.........333",
];
const WIDE_MANTLE = [
  "....33344443....",
  "..223333444433..",
  ".22333334444433.",
  "2223333..3444333",
  "223333....344333",
  "22333......33333",
  "2233........3323",
  "223..........222",
];
const BACK_CAPE = [
  "....233333...",
  "..2233344333.",
  ".223333443333",
  ".223333443333",
  "2223333443333",
  "2223333433333",
  "2213334433323",
  "2213334333323",
  "2213344333123",
  "2213343333123",
  "1213343332123",
  ".21.233.22.12",
];

type Hold = {
  sheet: Dots;
  layer: () => Dots;
  back: boolean;
  /** 오른손이 화면 아래쪽(보는 이 쪽)에 있다. */
  near: boolean;
  dy: number;
  low: number;
  sitting: boolean;
  walking: boolean;
  q: number;
};
/** 오른손과 왼손이 있는 화면 쪽. 뒷모습에서는 서로 바뀐다. */
const rightSide = (h: Hold) => (h.back ? 1 : -1);

const SHIELD = ["mMMMMMMm", "M233334M", "M23GG34M", "M2GGGG4M", "M23GG34M", "M22GG33M", ".M2GG3M.", ".mM23Mm.", "..mMMm..", "...mm..."];
const SHIELD_BACK = ["mmmmmmm", "mlLLLLm", "mlLrLLm", "mlLrLLm", "mlLrLLm", "mlLLLLm", ".mlLLm.", ".mmLmm.", "..mmm.."];
const SWORD = [".q.", "MM.", "MM.", "MM.", "MM.", "MM.", "MM.", "MM.", "MM.", "MM.", "MM.", "MM."].map((r) => `..${r}`);
const HAMMER = ["mMMMMMMMm", "IMMMMMMmI", "ImmmmmmmI", "ImmmmmmmI", "iIIIIIIIi"];
const LANTERN = ["..I..", ".I.I.", "IIIII", "IYWYI", "IYWYI", "IGYGI", "IIIII"];
const ORB = [".cc.", "cqqc", "cqcc", ".cc."];
const LUTE = [".fFFFf..", "fFFFFFf.", "fFllFFff", "fFllFFff", "kfFFFff.", ".kffff.."];

/** 몸보다 먼저 그리는 것: 등에 멘 활, 몸 너머의 손에 든 것. */
function behind(job: Job, h: Hold) {
  const { sheet, back, near, dy, sitting } = h;
  const side = rightSide(h);
  if (job === "archer" && !back) bow(h);
  if (job === "mage" && !near) staff(h);
  if (job === "cleric" && !near) lantern(h);
  if (job === "dwarf" && !near) hammer(h);
  if (job === "knight" && !near) sword(h);
  if (job === "knight" && back && near) {
    // 왼팔의 방패가 몸 너머로 비어져 나온다
    h.layer().stamp(SHIELD_BACK, -side * 5 - 6, -15).over(sheet, { dy: sitting ? dy + 3 : dy });
  }
}

/** 몸 위에 그리는 것. */
function before(job: Job, h: Hold) {
  const { sheet, back, near, dy, sitting } = h;
  if (job === "archer" && back) bow(h);
  if (job === "mage" && near) staff(h);
  if (job === "dwarf" && (near || sitting)) hammer(h);
  if (job === "knight" && near) sword(h);
  if (job === "knight" && !back) h.layer().stamp(SHIELD, near ? 3 : 2, near ? -14 : -13).over(sheet, { dy: sitting ? dy + 2 : dy });
  if (job === "knight" && back && !near) h.layer().stamp(SHIELD_BACK, -9, -13).over(sheet, { dy });
  if (job === "bard") lute(h);
  if (job === "cleric" && near) lantern(h);
}

function staff(h: Hold) {
  const x = rightSide(h) * 10;
  const lift = h.walking && h.q % 16 < 8 ? 1 : 0;
  const y = (h.near ? 0 : -3) - lift;
  h.layer().rect(x, -26 + y, 2, 26, "k").rect(x, -26 + y, 1, 26, "L").stamp(["k..k", "k..k", ".kk."], x - 1, -29 + y).stamp(ORB, x - 1, -32 + y).over(h.sheet);
}
function hammer(h: Hold) {
  const side = rightSide(h);
  if (h.sitting) {
    // 앉으면 머리를 바닥에 대고 세워 둔다
    h.layer().rect(side * 11, -16, 2, 13, "k").stamp(HAMMER, side * 11 - 4, -5).over(h.sheet);
    return;
  }
  const y = (h.near ? 0 : -2) + h.dy - h.low;
  h.layer().line(side * 9, -5 + y, side * 12, -17 + y, "k", 2).stamp(HAMMER, side * 13 - 4, -22 + y).over(h.sheet);
}
function sword(h: Hold) {
  const x = rightSide(h) * 9 - 1;
  const d = h.layer();
  if (h.sitting) {
    // 앉으면 칼끝을 바닥에 대고 세워 둔다
    d.rect(x, -12, 2, 12, "M").rect(x, -12, 1, 12, "m").rect(x - 2, -13, 6, 1, "G").rect(x, -16, 2, 3, "L").rect(x, -17, 2, 1, "y");
    d.over(h.sheet, { dy: h.near ? 0 : -3 });
    return;
  }
  d.stamp(SWORD, x - 2, -24).rect(x - 2, -12, 6, 1, "G").rect(x, -11, 2, 3, "L").rect(x, -8, 2, 1, "y").rect(x, -10, 2, 2, "s");
  d.over(h.sheet, { dy: h.dy + (h.near ? 0 : -2) });
}
function lantern(h: Hold) {
  const x = rightSide(h) * 10;
  h.layer().stamp(LANTERN, x - 2, h.sitting ? -7 : (h.near ? -12 : -14) + h.dy).over(h.sheet);
}
function bow(h: Hold) {
  const d = h.layer();
  // 활은 왼쪽 어깨 위에서 오른쪽 허리 아래로 비스듬히 멘다
  const pts = [[-3, -30], [-7, -28], [-10, -24], [-11, -19], [-10, -14], [-7, -10], [-3, -8]];
  const bx = (x: number) => x - 1;
  for (let k = 1; k < pts.length; k++) d.line(bx(pts[k - 1][0]), pts[k - 1][1], bx(pts[k][0]), pts[k][1], k === 1 || k === 6 ? "r" : "k", 2);
  if (h.back) {
    // 화살통
    d.over(h.sheet, { dy: h.dy });
    h.layer().stamp(["q.z.q", "qzzqq", ".l.l.", "kkkkk", "LkkkL", "LkkkL", "LLLLL"], 1, -17).over(h.sheet, { dy: h.dy });
    return;
  }
  d.over(h.sheet, { dy: h.dy });
}
function lute(h: Hold) {
  const d = h.layer();
  const y = h.dy + (h.back ? 0 : 3);
  if (h.back) {
    // 앞에 안은 류트의 목과 배가 몸 양쪽으로 비어져 나온다: before가 아니라 목만 위에 그린다
    d.line(-7, -12, -12, -17, "L", 2).stamp(["kk.", "kkk", ".kk"], -14, -20);
    d.over(h.sheet, { dy: y });
    return;
  }
  d.line(0, -10, 9, -16, "L", 2).stamp(["kk.", "kkk", ".kk"], 9, -19).stamp(LUTE, -7, -12);
  d.over(h.sheet, { dy: y });
}

/** 소매와 손. 든 것이 없는 손은 걸음에 맞춰 흔들린다. */
function hands(job: Job, h: Hold, cloth: string, dark: string, swing: number, flip: boolean) {
  const side = rightSide(h);
  const arm = (from: number, x: number, y: number, far: boolean) => {
    const d = h.layer();
    d.line(from, -13, x, y - 1, far ? dark : cloth, 2).rect(x, y, 2, 2, "s");
    d.over(h.sheet, { dy: h.dy });
  };
  const forward = flip ? -1 : 1;
  const holds = job === "mage" || job === "cleric" || job === "dwarf";
  if (holds) {
    if (h.back && !h.near) return;
    if (h.sitting && job === "dwarf") return;
    arm(side * 5, side * (job === "dwarf" ? 9 : 8), -11 + (h.near ? 1 : -1), !h.near);
  } else if (job === "bard" && !h.back) {
    arm(-6, -5, -8, false);
  } else if (!h.back || h.near) arm(side * 5 + (side < 0 ? -1 : 0), side * 6 + swing * forward + (side < 0 ? -1 : 0), -9, false);
}
function drink(h: Hold, flip: boolean, cloth: string) {
  const f = flip ? -1 : 1;
  h.layer().line(f * 6, -13, f * 7, -17, cloth, 2).stamp(["qqqq", "krkk", "krkk", "kkkk"], f * 5 - (flip ? 3 : 0), -21).rect(f * 7, -18, 2, 2, "s").over(h.sheet, { dy: h.dy });
}
