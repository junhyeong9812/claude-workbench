import { createLoop } from "./pixelcore/core/loop.js";
import { hash2 } from "./pixelcore/core/rng.js";
import { setFrame } from "./pixelcore/core/scale.js";
import type { PixelBuf } from "./pixelcore/gfx/pixelbuf.js";
import { type Batch, createRenderer, type Fx, type Renderer } from "./pixelcore/gfx/renderer.js";
import { createLife } from "./pixelcore/live/life.js";
import { createLobes } from "./pixelcore/lobes.js";
import { rise } from "./pixelcore/lobes/rise.js";
import { tongues } from "./pixelcore/lobes/tongues.js";
import { bakeOcclusion } from "./pixelcore/paint/rimbake.js";
import { bakeScene } from "./pixelcore/world/bake.js";
import { FIRE, PALETTE } from "./colors";
import { daylightAt, linear, sunRay, type Daylight } from "./daylight";
import { paintFurniture, TABLE_CANDLES } from "./furniture";
import { type SeatCount, TABLES, VIEW } from "./layout";
import { Builder, FLOOR_Z, slant } from "./paint";
import { COUNTER_CANDLE, HEARTH, LANTERNS, paintRoom } from "./room";
import { FLAME, paintSunlight } from "./sunlight";
import { paintYard, YARD_LANTERNS, YARD_LIGHTS } from "./yard";

const SEED = 7;
/** 햇빛과 그림자는 이만큼(분) 지날 때마다 다시 칠한다. */
const SKY_STEP = 5;
const CAMERA = { x: 0, y: 0 };

/** 1초에 여덟 번 바뀌는 불빛의 세기(1 근처). 불마다 따로 흔들린다. */
const flicker = (time: number, id: number, amount: number) =>
  1 + (hash2(Math.floor(time * 8), id, SEED) - 0.5) * 2 * amount;

/** 장면 위에서 움직이는 이들. 주점은 때맞춰 부르기만 한다. */
export interface Cast {
  update(dt: number): void;
  /** `frame`은 장면이 화면에 놓인 자리(CSS px)다. */
  draw(batch: Batch, fx: Fx, time: number, frame: Frame): void;
}
/** 장면의 (0, 0)이 놓인 자리와, 장면 1px의 크기. */
export type Frame = { x: number; y: number; scale: number };

export interface Tavern {
  /** 테이블마다의 자리 수. 가구를 다시 짓는다. */
  setSeats(seats: SeatCount[]): void;
  dispose(): void;
}

/**
 * 주점을 캔버스에 그리기 시작한다. `now`가 빛의 시각을 정한다.
 * WebGL2를 쓸 수 없으면 던진다.
 */
export function startTavern(canvas: HTMLCanvasElement, now: () => Date, cast: Cast): Tavern {
  const renderer = createRenderer(canvas, { width: VIEW.w, height: VIEW.h, letterbox: [0.06, 0.05, 0.07], autoResize: false });
  setFrame(VIEW.w, VIEW.h);
  let shell!: Builder;
  const baked = bakeScene({
    seed: SEED,
    view: [VIEW.w, VIEW.h],
    size: [VIEW.w, VIEW.h],
    layers: [{ name: "tavern", z: slant.floor.z, parallax: 1, finish: false }],
    stages: [
      {
        name: "tavern",
        paint: ({ layers }) => {
          shell = new Builder(layers.tavern);
          paintYard(shell);
          paintRoom(shell);
        },
      },
    ],
  });
  const pb = baked.buffers.tavern;
  const empty = snapshot(pb);
  let painted = empty;

  const furnish = (seats: SeatCount[]) => {
    restore(pb, empty);
    const furniture = new Builder(pb);
    paintFurniture(furniture, seats);
    bakeOcclusion(pb, { floor: slant.floor.z, reach: 3, gap: 7 });
    shell.blockLamps();
    furniture.blockLamps();
    painted = snapshot(pb);
  };
  furnish(TABLES.map(() => 4));
  renderer.setLayers(baked.layers);

  const life = createLife({ view: [VIEW.w, VIEW.h], seed: SEED, floor: slant.floor.z });
  const fire = slant.pt(HEARTH.a, HEARTH.b, 3);
  life.add(
    createLobes({
      moves: rise({ from: fire, w: HEARTH.half, len: 17 }),
      look: tongues({ light: null, sparks: 1 }),
      colors: FIRE,
    }),
    { foot: slant.row(HEARTH.a, HEARTH.b) },
  );

  let look: Daylight;
  let shownStep = -1;
  const followClock = () => {
    const at = now();
    const step = Math.floor((at.getHours() * 60 + at.getMinutes()) / SKY_STEP);
    if (step === shownStep) return;
    shownStep = step;
    const hour = (step * SKY_STEP) / 60;
    look = daylightAt(hour);
    paintSunlight(pb, painted, look, hour);
    renderer.updateLayerRect("tavern", 0, 0, VIEW.w, VIEW.h);
    renderer.setEnvironment(environment(look, hour));
  };

  // 엔진은 CSS 크기가 바뀔 때만 캔버스를 다시 잰다. 배율이 다른 모니터로 옮기면 크기는 그대로라, 프레임마다 여기서 잰다
  const fit = () => {
    const dpr = window.devicePixelRatio || 1;
    const box = canvas.getBoundingClientRect();
    const w = Math.round(box.right * dpr) - Math.round(box.left * dpr);
    const h = Math.round(box.bottom * dpr) - Math.round(box.top * dpr);
    if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) Object.assign(canvas, { width: w, height: h });
  };

  let time = 0;
  const loop = createLoop({
    update(dt) {
      time += dt;
      life.update(dt, CAMERA);
      cast.update(dt);
    },
    render() {
      followClock();
      fit();
      renderer.begin(CAMERA, time);
      life.draw(renderer.batch, 0, CAMERA);
      life.draw(renderer.batch, 1, CAMERA);
      drawFlames(renderer.batch, time);
      const { x, y, scale } = renderer.layout;
      const dpr = window.devicePixelRatio || 1;
      cast.draw(renderer.batch, renderer.fx, time, { x: x / dpr, y: y / dpr, scale: scale / dpr });
      life.drawFx(renderer.fx);
      addLights(renderer, look, time);
      renderer.end();
    },
  });
  loop.start();

  return {
    setSeats(seats) {
      furnish(seats);
      shownStep = -1; // 다음 프레임에 빛을 다시 칠하고 올린다
    },
    dispose() {
      loop.stop();
      renderer.dispose();
      // 컨텍스트는 쓰레기 수거를 기다리지 않고 바로 돌려준다 — 웹뷰가 여는 수에 한도가 있다.
      canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

const snapshot = (pb: PixelBuf) => ({ albedo: pb.albedo.slice(), aux: pb.aux.slice(), mat: pb.needMat().slice() });
function restore(pb: PixelBuf, from: ReturnType<typeof snapshot>) {
  pb.albedo.set(from.albedo);
  pb.aux.set(from.aux);
  pb.needMat().set(from.mat);
}

function environment(look: Daylight, hour: number): object {
  const ray = sunRay(hour);
  const [x, y] = [ray.a - ray.b, ray.a + ray.b];
  const long = Math.hypot(x, y);
  const fill = linear(look.fill);
  return {
    palette: PALETTE,
    ambient: { near: fill, far: fill },
    sun: {
      dir: [x / long, y / long],
      color: linear({ ...look.key, strength: 1 }),
      intensity: look.key.strength,
      face: 0.8,
      wrap: 0.5,
      shadowStrength: 0,
      cast: { enabled: false, dist: 0 },
    },
    bloom: { halo: 0, radius: 6 },
    lights: { floor: slant.floor, dither: 0, wobble: 0.15, penumbra: 0.2, shadowMin: 0.35, budget: 16 },
  };
}

type Place = { a: number; b: number; h: number };

function drawFlames(batch: Batch, time: number) {
  batch.style({ occ: 0, emis: 130, emisGI: 0, outline: null, shade: "flat", mat: 0 });
  [...TABLE_CANDLES, COUNTER_CANDLE].forEach((c, i) => {
    const [x, y] = slant.pt(c.a, c.b, c.h).map(Math.round);
    batch.pinZ(FLOOR_Z, slant.row(c.a, c.b) + 1);
    const tall = flicker(time, i, 1) > 0.9 ? 4 : 3;
    const lean = hash2(Math.floor(time * 4), i, SEED) > 0.5 ? 0 : -1;
    batch.rect(x - 1, y - tall + 1, 2, tall - 1, FIRE[2]);
    batch.rect(x + lean, y - tall, 1, 1, FIRE[1]);
    batch.rect(x - 1, y - 1, 2, 1, FIRE[3]);
  });
  for (const l of [...LANTERNS, ...YARD_LANTERNS]) {
    const [x, y] = slant.pt(l.a, l.b, l.h).map(Math.round);
    batch.pinZ(FLOOR_Z, slant.row(l.a, l.b) + 1);
    batch.rect(x - 1, y - 1, 3, 4, FIRE[2]);
    batch.rect(x, y, 1, 2, FIRE[3]);
  }
  batch.pinZ(0);
}

function addLights(renderer: Renderer, look: Daylight, time: number) {
  const { dark } = look;
  const light = ({ a, b, h }: Place, o: object) => {
    const [x, y] = slant.pt(a, b, h);
    renderer.addLight({ kind: "point", soft: true, gi: 0.15, color: FLAME, x, y, lift: h, ...o });
  };
  light({ a: HEARTH.a + 16, b: HEARTH.b, h: 12 }, { radius: 150, intensity: (0.42 + 0.3 * dark) * flicker(time, 50, 0.08), important: true });
  TABLE_CANDLES.forEach((c, i) => light({ ...c, h: c.h + 6 }, { radius: 78, intensity: (0.16 + 0.3 * dark) * flicker(time, i, 0.06) }));
  light({ ...COUNTER_CANDLE, h: COUNTER_CANDLE.h + 8 }, { radius: 60, intensity: (0.14 + 0.26 * dark) * flicker(time, 9, 0.06) });
  LANTERNS.forEach((l, i) => light({ ...l, a: l.a + 4, b: l.b + 4 }, { radius: 95, intensity: (0.06 + 0.34 * dark) * flicker(time, 20 + i, 0.03) }));
  YARD_LIGHTS.forEach((l, i) => light(l, { radius: l.radius, intensity: l.power * dark * flicker(time, 30 + i, l.sway) }));
}
