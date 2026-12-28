import { mixHex } from "./pixelcore/core/math.js";
import { hexToLinear } from "./pixelcore/gfx/palette.js";

type Lamp = { color: number; strength: number };

/** 한 시각의 빛. 색은 0xRRGGBB. */
export interface Daylight {
  /** 창밖의 하늘색, 위에서 아래로. */
  sky: number[];
  /** 바깥을 비추는 해(밤에는 달). */
  key: Lamp;
  /** 어디에나 깔리는 빛. */
  fill: Lamp;
  /** 창으로 들어 바닥에 떨어지는 빛의 세기. */
  window: number;
  /** 0 낮 … 1 밤 — 등불의 세기. */
  dark: number;
}

const NIGHT: Daylight = {
  sky: [0x142052, 0x1d2f68, 0x2c4480, 0x42609a],
  key: { color: 0x86a6ff, strength: 0.3 },
  fill: { color: 0x7f92e0, strength: 0.27 },
  window: 0.3,
  dark: 1,
};
const DAY: Daylight = {
  sky: [0x5fa4e0, 0x86bfea, 0xaed8f0, 0xd6eef4],
  key: { color: 0xfff3d8, strength: 0.6 },
  fill: { color: 0xf2f2ff, strength: 0.62 },
  window: 1,
  dark: 0,
};
const DUSK: Daylight = {
  sky: [0x7a4f8a, 0xb9627f, 0xee8c62, 0xffc070],
  key: { color: 0xff9a58, strength: 0.6 },
  fill: { color: 0xc49ad8, strength: 0.36 },
  window: 1,
  dark: 0.55,
};
const DAWN: Daylight = {
  sky: [0x7484b8, 0xa79cc0, 0xe0b4b4, 0xffdcb0],
  key: { color: 0xffc890, strength: 0.5 },
  fill: { color: 0xb8c4f0, strength: 0.42 },
  window: 0.9,
  dark: 0.35,
};

/** 팔레트에 넣는 하늘색. 그 사이 시각의 색은 가장 가까운 것으로 나온다. */
export const SKIES = [DAY.sky, DUSK.sky, NIGHT.sky];

/** 하루의 기준 시각. 두 기준 사이는 섞는다. */
const KEYS: [hour: number, look: Daylight][] = [
  [0, NIGHT],
  [5, NIGHT],
  [6.5, DAWN],
  [8.5, DAY],
  [16.5, DAY],
  [18.3, DUSK],
  [20, NIGHT],
  [24, NIGHT],
];

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function daylightAt(hour: number): Daylight {
  const i = KEYS.findIndex(([h], k) => k > 0 && hour <= h);
  const [h0, a] = KEYS[i - 1];
  const [h1, b] = KEYS[i];
  const t = (hour - h0) / (h1 - h0);
  const lamp = (p: Lamp, q: Lamp) => ({ color: mixHex(p.color, q.color, t), strength: mix(p.strength, q.strength, t) });
  return {
    sky: a.sky.map((c, k) => mixHex(c, b.sky[k], t)),
    key: lamp(a.key, b.key),
    fill: lamp(a.fill, b.fill),
    window: mix(a.window, b.window, t),
    dark: mix(a.dark, b.dark, t),
  };
}

/**
 * 해(밤에는 달)의 빛이 바닥을 따라 나아가는 방향(a, b — 길이 1)과, 1px 높이가 드리우는 그림자의 길이(바닥 단위).
 * 아침 빛은 오른쪽 뒷벽의 창으로, 저녁 빛은 왼쪽 뒷벽의 창으로 든다.
 */
export function sunRay(hour: number): { a: number; b: number; reach: number } {
  const moon = hour < 5.75 || hour >= 19.25;
  const u = Math.min(1, Math.max(0, moon ? ((hour + 4.75) % 24) / 10.5 : (hour - 5.75) / 13.5));
  const turn = ((108 - 126 * u) * Math.PI) / 180;
  return { a: Math.cos(turn), b: Math.sin(turn), reach: 0.75 + 1.5 * Math.abs(2 * u - 1) ** 2 };
}

/** 색과 세기를 엔진이 받는 선형 rgb로. 색조만 쓰고 밝기는 세기가 정한다. */
export function linear({ color, strength }: Lamp): number[] {
  const c = hexToLinear(color);
  const top = Math.max(...c);
  return c.map((v) => (v / top) * strength);
}
