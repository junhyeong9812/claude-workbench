// 이름표의 자리 고르기. 단위는 부르는 쪽의 것(화면 px)이고 화면을 읽거나 쓰지 않는다.
import type { Box } from "./stage";

export type Surroundings = {
  /** 이 밖으로 나가지 않는다. */
  room: Box;
  /** 다른 캐릭터. */
  others: Box[];
  /** 이미 놓인 이름표. */
  labels: Box[];
  /** 테이블 위. 되도록 비켜 간다. */
  tops: Box[];
};

const shared = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** 발밑, 머리 위, 오른쪽, 왼쪽 … 가운데 가장 덜 가리는 자리. 지금 자리(`spot`)가 쓸 만하면 그대로 두어 깜빡이지 않는다. */
export function placeLabel(who: Box, size: { w: number; h: number }, spot: number, around: Surroundings, gap = 2): { box: Box; spot: number } {
  const { w, h } = size;
  const [mid, foot] = [who.x + (who.w - w) / 2, who.y + who.h];
  const spots = [
    [mid, foot + gap], [mid, who.y - h - gap],
    [who.x + who.w + gap, foot - h], [who.x - w - gap, foot - h],
    [who.x + who.w + gap, who.y], [who.x - w - gap, who.y],
    [mid + w * 0.45, foot + gap], [mid - w * 0.45, foot + gap],
  ];
  const { room } = around;
  let best = { cost: Infinity, spot: 0, box: { x: 0, y: 0, w, h } };
  spots.forEach(([x, y], i) => {
    const box = { x: Math.max(room.x, Math.min(room.x + room.w - w, x)), y: Math.max(room.y, Math.min(room.y + room.h - h, y)), w, h };
    let cost = i * w * h * 0.03 - (i === spot ? w * h * 0.25 : 0) + shared(box, who) * 3;
    for (const b of around.labels) cost += shared(box, b) * 4;
    for (const b of around.others) cost += shared(box, b) * 1.5;
    for (const b of around.tops) cost += shared(box, b);
    if (cost < best.cost) best = { cost, spot: i, box };
  });
  return best;
}
