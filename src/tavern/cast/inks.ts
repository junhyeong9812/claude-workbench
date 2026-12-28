// 캐릭터의 물감. 장면에 이미 있는 색을 먼저 쓰고, 새 색은 살색 셋과 망토 네 가지(넷씩)뿐이다.
import { BOTTLES, CLOTH, FIRE, GOLD, IRON, LEAF, PLASTER, SKIN, STONE, TIMBER, WOOD } from "../colors";

export const INK = TIMBER[0];

/** 머리카락(과 수염). 같은 테이블의 직업이 같을 때 세션을 가른다. */
export const HAIRS = [
  [TIMBER[1], TIMBER[2], TIMBER[3]],
  [WOOD[3], WOOD[5], WOOD[7]],
  [CLOTH[2], FIRE[0], FIRE[1]],
  [STONE[3], STONE[5], STONE[7]],
  [GOLD[2], GOLD[3], GOLD[4]],
  [BOTTLES[3][0], BOTTLES[3][1], BOTTLES[3][2]],
];

/** 글자 하나 = 물감 하나. 숫자는 망토, h·H·j는 머리카락이라 그때그때 다르다. */
export const LETTERS: Record<string, [ramp: number[], step: number]> = {
  K: [[INK], 0],
  d: [SKIN, 0], s: [SKIN, 1], S: [SKIN, 2],
  i: [IRON, 1], I: [IRON, 2], m: [IRON, 3], M: [IRON, 4],
  l: [WOOD, 1], L: [WOOD, 3], k: [WOOD, 5], r: [WOOD, 7],
  o: [PLASTER, 2], p: [PLASTER, 4], P: [PLASTER, 6], q: [PLASTER, 8],
  g: [GOLD, 1], G: [GOLD, 3], y: [GOLD, 4],
  t: [STONE, 1], T: [STONE, 3], u: [STONE, 5], U: [STONE, 7],
  n: [LEAF, 1], N: [LEAF, 2], w: [LEAF, 4],
  v: [BOTTLES[1], 0], V: [BOTTLES[1], 1], x: [BOTTLES[1], 2],
  a: [BOTTLES[3], 0], b: [BOTTLES[3], 1], c: [BOTTLES[3], 3],
  R: [CLOTH, 3], z: [CLOTH, 5],
  // 불빛: 스스로 빛난다
  Y: [FIRE, 2], W: [FIRE, 3],
  f: [WOOD, 6], F: [WOOD, 8],
};
