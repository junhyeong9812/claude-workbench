// pixelcore는 JS 그대로 들여온다. 이 장면이 부르는 것만 여기 적는다(엔진 파일은 고치지 않는다).
type Ramp = number[];
type Rgb = number[];
type Kit = object;

declare module "*/pixelcore/gfx/palette.js" {
  export function rampFrom(anchors: Ramp, steps: number): Ramp;
  export function lampRamp(ramp: Ramp, light: number, share?: number): Ramp;
  export function buildPalette(spec: { ramps: Ramp[]; colors?: Ramp }): Ramp;
  export function hexToLinear(hex: number): Rgb;
}
declare module "*/pixelcore/gfx/material.js" {
  export function materialId(props: object): number;
}
declare module "*/pixelcore/gfx/depth.js" {
  export function zToByte(z: number): number;
}
declare module "*/pixelcore/gfx/pixelbuf.js" {
  export interface Brush {
    z?: number;
    occ?: number;
    emis?: number;
    nx?: number;
    ny?: number;
    mat?: object | number;
    ztest?: boolean;
  }
  export class PixelBuf {
    w: number;
    h: number;
    albedo: Uint8Array;
    aux: Uint8Array;
    constructor(w: number, h: number);
    needMat(): Uint8Array;
    brush(b: Brush): PixelBuf;
    rect(x: number, y: number, w: number, h: number, color: number): PixelBuf;
    put(x: number, y: number, color: number): PixelBuf;
    clear(): void;
  }
}
declare module "*/pixelcore/gfx/renderer.js" {
  export interface Batch {
    style(s: object): void;
    pinZ(floor: number, footY?: number): void;
    rect(x: number, y: number, w: number, h: number, color: number): void;
  }
  export interface Fx {
    style(s: object): void;
    ellipse(x: number, y: number, rx: number, ry: number, color: number, alpha?: number): void;
  }
  export interface Renderer {
    batch: Batch;
    fx: Fx;
    /** 그림이 캔버스에 놓인 자리(기기 px). */
    layout: { scale: number; x: number; y: number };
    camera: { x: number; y: number };
    setLayers(layers: object[]): void;
    setEnvironment(env: object): void;
    updateLayerRect(name: string, x: number, y: number, w: number, h: number): void;
    /** 정수가 아니면 흐려진다. */
    setScale(scale: number): void;
    begin(camera: { x: number; y: number }, time: number): void;
    addLight(light: object): void;
    end(): void;
    dispose(): void;
  }
  export function createRenderer(
    canvas: HTMLCanvasElement,
    opts: { width: number; height: number; letterbox?: number[]; autoResize?: boolean },
  ): Renderer;
}
declare module "*/pixelcore/core/loop.js" {
  export function createLoop(opts: { update(dt: number): void; render(): void }): {
    start(): void;
    stop(): void;
  };
}
declare module "*/pixelcore/core/scale.js" {
  export function setFrame(w: number, h: number, unit?: number): void;
}
declare module "*/pixelcore/core/rng.js" {
  export function hash2(x: number, y: number, seed: number): number;
  export function valueNoise(x: number, y: number, seed?: number): number;
}
declare module "*/pixelcore/core/math.js" {
  export function mixHex(a: number, b: number, t: number): number;
}
declare module "*/pixelcore/world/bake.js" {
  import type { PixelBuf } from "*/pixelcore/gfx/pixelbuf.js";
  export function bakeScene(o: {
    seed: number;
    view: number[];
    size: number[];
    layers: { name: string; z: number; parallax: number; finish?: boolean }[];
    stages: { name: string; paint(ctx: { layers: Record<string, PixelBuf> }): void }[];
  }): { layers: object[]; buffers: Record<string, PixelBuf> };
}
declare module "*/pixelcore/paint/form-shape.js" {
  export function shapeEdge<S extends { x: number; y: number }>(s: S, o: object): S;
}
declare module "*/pixelcore/paint/form-material.js" {
  export function patternOf(kind: string, o?: object): object;
}
declare module "*/pixelcore/paint/form-surface.js" {
  import type { PixelBuf } from "*/pixelcore/gfx/pixelbuf.js";
  export function paintSurfaces(pb: PixelBuf, list: object[]): number;
}
declare module "*/pixelcore/paint/slant.js" {
  import type { PixelBuf } from "*/pixelcore/gfx/pixelbuf.js";
  export type SlantMaterial = { ramp: number[]; body?: number; pattern?: object; wear?: number; light?: object; seed?: number };
  /** 줄마다 쓰는 값이 다르다 — paint/slant.js 머리말의 표. */
  export type SlantRow = {
    kind: "box" | "wall" | "lean" | "prism" | "post" | "bar" | "opening" | "patch";
    material?: SlantMaterial;
    faces?: Record<string, SlantMaterial>;
    at?: number[];
    h?: number | number[];
    line?: number[];
    plan?: number[][];
    outline?: number[][];
    foot?: number[];
    top?: number[];
    along?: "a" | "b";
    from?: number | number[];
    to?: number | number[];
    profile?: number[][];
    w?: number | number[];
    face?: string;
    deep?: number;
    back?: SlantMaterial;
    edge?: number;
  };
  export type Shape = { x: number; y: number };
  export type SlantThing = { surfaces: { shape: Shape; face: string }[]; block(pb: PixelBuf): void };
  export function createSlantView(o: { a: number[]; b: number[]; x: number; y: number }): {
    unit: number;
    floor: { z: number; slant: number };
    pt(a: number, b: number, h?: number): [number, number];
    plan(x: number, y: number, h?: number): [number, number];
    row(a: number, b: number): number;
    byte(h: number): number;
    build(rows: SlantRow[]): SlantThing;
  };
  export function arcPoints(x: number, y: number, rx: number, ry: number, from: number, to: number, n?: number): [number, number][];
}
declare module "*/pixelcore/paint/rimbake.js" {
  import type { PixelBuf } from "*/pixelcore/gfx/pixelbuf.js";
  export function bakeOcclusion(pb: PixelBuf, o?: object): number;
}
declare module "*/pixelcore/paint/grow.js" {
  import type { PixelBuf } from "*/pixelcore/gfx/pixelbuf.js";
  export function growPlant(o: object): object;
  export function growPaint(pb: PixelBuf, plant: object, look: object): number;
}
declare module "*/pixelcore/lobes.js" {
  export function createLobes(o: object): Kit;
}
declare module "*/pixelcore/lobes/rise.js" {
  export function rise(o: object): object;
}
declare module "*/pixelcore/lobes/tongues.js" {
  export function tongues(o?: object): object;
}
declare module "*/pixelcore/live/life.js" {
  export function createLife(o: object): {
    add(kit: Kit, at?: { foot?: number }): Kit;
    update(dt: number, camera: object): void;
    draw(batch: object, pass: number, camera: object): void;
    drawFx(fx: object): void;
    lights(r: object): void;
  };
}
