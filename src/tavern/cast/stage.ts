// 찍은 점그림을 장면에 세운다. 같은 모습은 한 번만 찍어 두고 다시 쓴다.
import { BOTTLES, FIRE, PLASTER } from "../colors";
import type { Guest } from "../guests";
import { toScreen } from "../layout";
import { FLOOR_Z, slant } from "../paint";
import type { Batch, Fx } from "../pixelcore/gfx/renderer.js";
import { drawAdventurer, isBack, type Pose, STRIDE, TALL, WIDE } from "./adventurer";
import { Dots, type Paint, type Picture } from "./dots";

const shelf = new Map<string, Picture>();
function pictureOf(g: Guest, pose: Pose): Picture {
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

function screenOf({ at }: Guest): { x: number; y: number } {
  const { x, y } = toScreen(at.a, at.b);
  return { x: Math.round(x), y: Math.floor(y) };
}

/** `calm`이면(시스템의 "동작 줄이기") 머리 위 표시가 튀지 않는다. */
export function drawGuest(batch: Batch, fx: Fx, g: Guest, time: number, calm: boolean) {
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
  // 표시는 가구나 앞사람에 가리지 않는다
  if (g.mark) paste(batch, MARKS[g.mark], x, top - 3 - (g.mark === "!" && !calm ? HOP[Math.floor(time * 10) % HOP.length] : 0), foot + 90);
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

function paste(batch: Batch, picture: Picture, x: number, y: number, foot: number) {
  batch.pinZ(FLOOR_Z, foot);
  let ramp: number[] | undefined;
  for (const r of picture.runs) {
    if (r.ramp !== ramp) batch.style(styleOf((ramp = r.ramp)));
    batch.rect(x + r.x, y + r.y, r.w, r.h, r.color);
  }
  batch.pinZ(0);
}
