// 찍은 점그림을 장면에 세운다. 같은 모습은 한 번만 찍어 두고 다시 쓴다.
import { BOTTLES, CLOAKS, FIRE, PLASTER } from "../colors";
import type { Guest } from "../guests";
import { isHidden, toScreen } from "../layout";
import { FLOOR_Z, slant } from "../paint";
import { type Pet, PUFF, TAKE } from "../pets";
import type { Batch, Fx } from "../pixelcore/gfx/renderer.js";
import { drawAdventurer, isBack, isLeft, type Pose, STRIDE, TALL, WIDE } from "./adventurer";
import { Dots, type Paint, type Picture } from "./dots";
import { INK } from "./inks";
import { ANIMALS, drawPet as petPicture, type PetPose } from "./pet";

/** 단순화: 찍은 그림을 앱을 끌 때까지 버리지 않는다. 고른 동물 한 마리와 망토 한 색에 3MB쯤 늘고, 열 마리(약 30MB)까지를 본다. 고른 동물과 색의 짝이 서른을 넘어 100MB에 이르면 오래 쓰지 않은 그림부터 버린다. */
const shelf = new Map<string, Picture>();
export function pictureOf(g: Pick<Guest, "job" | "cloak" | "hair" | "facing">, pose: Pose): Picture {
  const key = [g.job, g.cloak, g.hair, g.facing, pose.act, pose.step, pose.mug, pose.armed].join();
  let picture = shelf.get(key);
  if (!picture) {
    picture = drawAdventurer(g, g.facing, pose);
    shelf.set(key, picture);
  }
  return picture;
}

/** 걸음은 나아간 거리가, 숨과 잔을 드는 때는 시각이 정한다. 자리마다 어긋나게 해서 다 같이 움직이지 않는다. */
function poseOf(g: Guest, time: number): Pose {
  // 의자에 앉고 뛰어내리는 동안은 활과 칼이 옆자리나 테이블에 닿지 않게 내려놓는다
  const armed = g.act !== "sit" && g.lift === 0;
  if (g.act === "walk") return { act: "walk", step: g.step % STRIDE, armed };
  if (g.act === "rise") return { act: "rise", step: 0, armed };
  const own = g.at.a + g.at.b;
  const step = Math.floor(time * 1.1 + own * 0.4) % 2;
  // 잔을 가슴까지 들었다가 마시고, 다시 가슴을 거쳐 내린다
  const sip = g.act === "sit" && !isBack(g.facing) ? (time + own * 2.7) % 9 : 9;
  return { act: g.act, step, armed, mug: sip > 2.4 ? 0 : sip < 0.3 || sip > 2 ? 1 : 2 };
}

/** 1보다 작게: 밤에도 어두워지는 폭이 가구보다 작아서 사람이 먼저 보인다. */
const CONTRAST = 0.7;
/** 물감마다의 빛 반응. 빛은 그 물감의 단계만 고르므로 어떤 불빛에서도 망토의 색은 그대로다. */
const styles = new Map<number[], object>();
function styleOf(ramp: number[]): object {
  let style = styles.get(ramp);
  if (!style) {
    const lit = ramp.length > 1 && ramp !== FIRE;
    style = {
      occ: 0, emisGI: 0, outline: null, shade: "flat",
      emis: ramp === FIRE ? 120 : 0,
      mat: lit ? { ramp, contrast: CONTRAST, key: 0.5 } : { unlit: ramp !== FIRE },
    };
    styles.set(ramp, style);
  }
  return style;
}

/** 빛을 받지 않는 작은 표시. 글자마다 색 하나. */
function sign(rows: string[], inks: Record<string, number>, x: number): Picture {
  const own: Record<string, Paint> = Object.fromEntries(Object.entries(inks).map(([ch, color]) => [ch, [[color], 0]]));
  return new Dots(own).stamp(rows, x, -rows.length).over(new Dots()).picture();
}
const MARKS = {
  "!": sign(
    ["BWWWYB", "BWWYYB", "BWWYYB", "BWYYYB", "BWYYYB", ".BWYB.", ".BYYB.", ".BYYB.", "..BB..", "......", ".BYYB.", "BWYYYB", "BWYYYB", ".BYYB."],
    { B: FIRE[0], W: FIRE[3], Y: FIRE[2] },
    -3,
  ),
  "?": sign(
    [".BBBBBB.", "BWWWWYYB", "BWYBBWYB", "BYYBBWYB", ".BB.BWYB", "...BWYYB", "..BWYYB.", "..BWYB..", "..BYYB..", "...BB...", "........", "..BYYB..", "..BYYB..", "...BB..."],
    { B: BOTTLES[3][0], W: PLASTER[8], Y: BOTTLES[3][3] },
    -4,
  ),
};
/** 뒤에서 도는 명령: 명령 창. 원격 연결: 전파를 내는 안테나. */
const SHELL_BADGE = sign(["GGGGGGG", "GDDDDDG", "GWDDDDG", "GDWDDDG", "GWDWWDG", "GDDDDDG", "GGGGGGG"], { G: BOTTLES[0][3], W: PLASTER[8], D: BOTTLES[0][0] }, 0);
const REMOTE_BADGE = sign([".C...C.", "C.C.C.C", "C.CWC.C", "C..W..C", ".C.W.C.", "...W...", "..WWW.."], { C: BOTTLES[3][3], W: PLASTER[8] }, 0);

/** 머리 위 표시가 튀는 높이. 한 바퀴에 열두 칸. */
const HOP = [0, 3, 5, 5, 3, 0, 1, 2, 1, 0, 0, 0];

const SHADOW = { blend: "alpha", lit: false, gain: 1, z: 0 };

function screenOf({ at }: Pick<Guest, "at">): { x: number; y: number } {
  const { x, y } = toScreen(at.a, at.b);
  return { x: Math.round(x), y: Math.floor(y) };
}

/** 펫의 결과를 살피는 돋보기. 오른쪽을 살피는 모습이고 자루는 몸 쪽이다. */
const LENS = [1, -1].map((side) =>
  new Dots().line(8, -8, 11, -11, "L", 2).blob([[14, -19.6], [18.6, -15], [14, -10.4], [9.4, -15]], "G").blob([[14, -18], [17, -15], [14, -12], [11, -15]], "c").rect(12, -17, 2, 1, "e").rect(12, -16, 1, 1, "e").over(new Dots(), { flip: side < 0 }).picture(),
);

/** `calm`이면(시스템의 "동작 줄이기") 머리 위 표시가 튀지 않는다. `checking`은 점검하는 펫이다. */
export function drawGuest(batch: Batch, fx: Fx, g: Guest, time: number, calm: boolean, checking?: Pet) {
  const { x, y } = screenOf(g);
  const sitting = g.act === "sit";
  // 앉은 이는 의자 앞면보다 앞, 등을 보이면 등받이보다 뒤
  const foot = y + (sitting ? (isBack(g.facing) ? 2 : 6) : 1);
  paste(batch, pictureOf(g, poseOf(g, time)), x, y - g.lift, foot);
  if (!sitting) {
    SHADOW.z = slant.floor.z - 1.2 / 255;
    fx.style(SHADOW);
    fx.ellipse(x + 0.5, y - 0.5, 8, 4, 0x000000, 0.42);
  }
  const top = y - g.lift - TALL[g.job];
  // 표시는 가구나 앞사람에 가리지 않아서, 문루 안에 있는 동안에는 띄우지 않는다
  if (isHidden(g.at)) return;
  if (g.mark) paste(batch, MARKS[g.mark], x, top - 3 - (g.mark === "!" && !calm ? HOP[Math.floor(time * 10) % HOP.length] : 0), foot + 90);
  if (checking) {
    const left = screenOf(checking).x < x;
    const sweep = calm ? 0 : [0, 1, 2, 1][Math.floor(time * 4) % 4];
    paste(batch, LENS[left ? 1 : 0], x + (left ? -sweep : sweep), y - g.lift + 2, foot + 20);
  }
  const badges = badgesOf(g);
  badges.forEach((badge, i) => paste(batch, badge, x + rightOf(g), top + 8 + i * 10, foot + 90));
}

/** 그림의 오른쪽 끝 — 배지가 모자와 깃, 뿔, 활을 비켜 가는 자리. 걸음마다 흔들리지 않게 멈춘 모습으로 잰다. */
function rightOf(g: Guest): number {
  const sitting = g.act === "sit";
  return Math.max(...pictureOf(g, { act: sitting ? "sit" : "stand", step: 0, armed: !sitting }).runs.map((r) => r.x + r.w));
}
const badgesOf = ({ session }: Guest) => [...(session.status === "shell" ? [SHELL_BADGE] : []), ...(session.remote ? [REMOTE_BADGE] : [])];

export type Box = { x: number; y: number; w: number; h: number };
/** 그림이 차지하는 자리(장면 px). 이름표가 이 자리를 비켜 간다. */
export function boxOf(g: Guest): Box {
  const { x, y } = screenOf(g);
  const tall = TALL[g.job] + (g.mark ? 22 : 0);
  return { x: x - WIDE / 2, y: y - g.lift - tall, w: WIDE / 2 + (badgesOf(g).length ? rightOf(g) + 7 : WIDE / 2), h: tall + 1 };
}

/** 역할마다 일하는 모습. */
export const WORK: Record<Pet["role"], Omit<PetPose, "step">> = { scout: { act: "sniff" }, review: { act: "inspect" }, build: { act: "stand", cargo: "planks" } };
/** `calm`이면 걸음만 남기고 제자리에서는 움직이지 않는다. */
function petPose(p: Pet, time: number, calm: boolean): PetPose {
  const cargo = p.stage === "out" ? "scroll" : p.stage === "work" ? undefined : "parcel";
  if (p.walking) return { act: "walk", step: Math.floor(p.step) % ANIMALS[p.species].stride, cargo };
  if (p.stage === "out") return { act: "take", step: calm ? 3 : Math.min(3, Math.floor((p.since / TAKE) * 4)) };
  // 다 같이 움직이지 않게 자리마다 어긋난다
  const step = calm ? 0 : Math.floor(time * 2 + Math.abs(p.at.b) * 0.7) % 4;
  return p.stage === "work" ? { ...WORK[p.role], step } : { act: "stand", step, cargo };
}
export function pictureOfPet({ species, cloak, facing }: Pick<Pet, "species" | "cloak" | "facing">, pose: PetPose): Picture {
  const key = [species, cloak, facing, pose.act, pose.step, pose.cargo].join();
  let picture = shelf.get(key);
  if (!picture) shelf.set(key, (picture = petPicture(species, cloak, facing, pose)));
  return picture;
}

export function drawPet(batch: Batch, fx: Fx, p: Pet, time: number, calm: boolean) {
  const { x, y } = screenOf(p);
  if (p.stage !== "gone") {
    const pose = petPose(p, time, calm);
    paste(batch, pictureOfPet(p, pose), x, y, y + 1);
    SHADOW.z = slant.floor.z - 1.2 / 255;
    fx.style(SHADOW);
    // 종이를 볼 때는 몸이 옆으로 비켜서고, 떠 있는 몸은 발자국을 살피러 통째로 나아간다
    const { aside, drift = 0 } = ANIMALS[p.species];
    const moved = pose.act === "inspect" ? aside : pose.act === "sniff" ? drift : 0;
    fx.ellipse(x + 0.5 + (isLeft(p.facing) ? -moved : moved), y - 0.5, 9, 4.5, 0x000000, 0.42);
  }
  if (!calm && (p.stage === "gone" || (p.stage === "out" && !p.walking)) && p.since < PUFF) puff(fx, x, y, p.since / PUFF);
}
/** 나타나고 사라질 때 피어오르는 연기. */
function puff(fx: Fx, x: number, y: number, t: number) {
  fx.style({ blend: "alpha", lit: false, gain: 1, z: 1 });
  for (const [dx, dy, r] of [[-7, -5, 5], [7, -6, 5], [0, -13, 7], [-4, -19, 4], [6, -18, 4]]) {
    fx.ellipse(x + dx * (1 + t), y + dy - t * 4, r * (0.7 + t * 0.6), r * (0.6 + t * 0.6), PLASTER[8], 0.75 * (1 - t));
  }
}
export function petBoxOf(p: Pet): Box {
  const { x, y } = screenOf(p);
  // 종이와 발자국은 발보다 아래에 있다
  const below = p.stage === "work" && p.role !== "build" ? 8 : 3;
  const { tall: still, leap = 0 } = ANIMALS[p.species];
  // 걸음마다 재면 이름표가 떨리므로 가장 높이 오르는 때에 맞춘다
  const tall = still + (p.walking ? leap : 0) + (p.stage === "out" || p.stage === "work" ? 0 : 6);
  return { x: x - 14, y: y - tall, w: 28, h: tall + below };
}

/** 점 사이의 간격(px). */
const THREAD_GAP = 5;
const THREAD = { occ: 0, emisGI: 0, outline: null, shade: "flat", emis: 0, mat: { unlit: true } };
/** 주인과 펫을 잇는 점선. 망토의 색이고 펫 쪽으로 흐른다. 벽과 가구보다 앞에 있되 두 사람을 덮지 않는다. */
export function drawThread(batch: Batch, g: Guest, p: Pet, time: number, calm: boolean) {
  const boxes = [boxOf(g), petBoxOf(p)];
  const [from, to] = boxes.map((b) => ({ x: b.x + b.w / 2, y: b.y + b.h * 0.6 }));
  const long = Math.hypot(to.x - from.x, to.y - from.y);
  const sag = Math.min(26, long * 0.18);
  batch.pinZ(FLOOR_Z, 1000);
  batch.style(THREAD);
  for (let d = calm ? 0 : Math.floor(time * 10) % THREAD_GAP; d < long; d += THREAD_GAP) {
    const t = d / long;
    const x = Math.round(from.x + (to.x - from.x) * t);
    const y = Math.round(from.y + (to.y - from.y) * t - sag * 4 * t * (1 - t));
    if (boxes.some((b) => x > b.x - 2 && x < b.x + b.w + 1 && y > b.y - 2 && y < b.y + b.h + 1)) continue;
    batch.rect(x - 1, y - 1, 4, 4, INK);
    batch.rect(x, y, 2, 2, CLOAKS[p.cloak][3]);
  }
  batch.pinZ(0);
}

function paste(batch: Batch, picture: Picture, x: number, y: number, foot: number) {
  batch.pinZ(FLOOR_Z, foot);
  let ramp: number[] | undefined;
  for (const r of picture.runs) {
    if (r.ramp !== ramp) batch.style(styleOf((ramp = r.ramp)));
    batch.rect(x + r.x, y + r.y, r.w, r.h, r.color);
  }
  batch.pinZ(0);
}
