import { SKIES } from "./daylight";
import { materialId } from "./pixelcore/gfx/material.js";
import { buildPalette, lampRamp, rampFrom } from "./pixelcore/gfx/palette.js";

const LAMP = 0xff9a48;
const MOON = 0x7f9cff;

/** 어두운 쪽부터 밝은 쪽으로. 빛은 이 안에서 단계만 고른다(엔진의 `ramp` 재질). 단계가 촘촘해야 등불 가장자리가 부드럽다. */
export const FLOOR = rampFrom([0x24141a, 0x7a4c30, 0xd6a068], 9);
export const WOOD = rampFrom([0x1e1116, 0x6e4029, 0xcf9258], 9);
export const TIMBER = rampFrom([0x180e14, 0x4a2c22, 0x96643f], 7);
export const STONE = rampFrom([0x1a1922, 0x67626a, 0xc4b9a8], 8);
export const PLASTER = rampFrom([0x2c2028, 0xa3866a, 0xf4e0b6], 9);
export const IRON = rampFrom([0x12121a, 0x44444f, 0xa0a0aa], 5);
export const CLOTH = rampFrom([0x2a0e1a, 0x8e2c34, 0xe67c5c], 7);
export const TEAL = rampFrom([0x101c26, 0x2c5458, 0x7aa694], 6);
export const GOLD = rampFrom([0x3a2018, 0xa8742c, 0xf6d47c], 5);
export const DIRT = rampFrom([0x211a20, 0x846848, 0xe2c290], 8);
export const GRASS = rampFrom([0x10201e, 0x42743e, 0xa9c862], 8);
export const LEAF = rampFrom([0x12282a, 0x3f7a48, 0xb4d468], 7);
export const YARD_WOOD = rampFrom([0x1c1318, 0x6a4630, 0xc4925c], 7);
export const FIRE = [0xc8401c, 0xf07820, 0xffb43c, 0xfff0a8];
export const BOTTLES = [
  [0x1c3a2c, 0x346848, 0x54986a, 0xa4d8a0],
  [0x3a2444, 0x6a4478, 0x9a68a8, 0xdcb0e0],
  [0x4c2818, 0x8c5024, 0xd08c40, 0xf8d088],
  [0x1c3048, 0x34587c, 0x5488b0, 0xa8d4ec],
];

const INSIDE = [FLOOR, WOOD, TIMBER, STONE, PLASTER, IRON, CLOTH, TEAL, GOLD];
const OUTSIDE = [DIRT, GRASS, LEAF, YARD_WOOD];
export const RAMPS = [...INSIDE, ...OUTSIDE, ...BOTTLES];
// 캐릭터의 색이 들어갈 자리를 남기려고(팔레트는 256색까지다) 등불빛이 거의 드러나지 않는 재질은 뺀다
const warm = new Map([FLOOR, WOOD, TIMBER, STONE, PLASTER, CLOTH, DIRT, GRASS, YARD_WOOD].map((r) => [r, lampRamp(r, LAMP, 0.3)]));
const cool = new Map(OUTSIDE.map((r) => [r, lampRamp(r, MOON, 0.32)]));

/** 재질의 빛 반응. 안쪽은 해가 바로 들지 않고(창으로 드는 빛은 sunlight.ts가 칠한다) 등불로 밝아진다. */
export function lightOf(ramp: number[]): object {
  const outside = cool.get(ramp);
  const tones = [ramp, warm.get(ramp), outside].filter((r) => r !== undefined);
  return { ramp: tones, contrast: 1.1, key: outside ? 1 : 0 };
}
/**
 * 바깥 재질의 색조마다 하나씩인 재질: [달빛, 흰빛, 등불빛]. 엔진은 빛의 색에 가장 가까운 램프를 고르는데, 달빛에서
 * 등불빛으로 가는 길이 흰빛에서 멀어 그 사이를 건너뛴다. 그래서 바깥의 색조는 sunlight.ts가 픽셀마다 고른다.
 */
export const outdoorTones = () =>
  new Map(OUTSIDE.map((r) => [materialId(lightOf(r)), [cool.get(r)!, r, warm.get(r) ?? r].map((ramp) => materialId({ ramp, contrast: 1.1, key: 1 }))]));
/** 빛을 받지 않고 칠한 색 그대로 나오는 것: 유리. */
export const UNLIT = { unlit: true };

/** 화면에 나오는 모든 색. 배열이 바뀌면 엔진이 색 표를 새로 짓느라 멈칫하므로 하나만 둔다. */
export const PALETTE = buildPalette({ ramps: [...RAMPS, ...warm.values(), ...cool.values(), ...SKIES], colors: FIRE });
