// @ts-check
// Present pass: crop the 1 px pad, upscale the W×H view to the canvas at
// the largest integer scale that fits (letterboxed), shift each scroll class by its camera
// remainder × scale, composite the UI layer on top. Falls back to a fractional (sharp-bilinear)
// scale when the canvas is smaller than the view. Also composes the capture image.
//
// Screen shake: render(..., shake) displaces the WORLD image by (dx, dy) internal
// pixels (snapped to device pixels at an integer scale). Texels pulled in from outside the buffer
// repeat its edge; the UI layer does not move. A capture holds the picture still, so that boxes and probes find their
// px, unless renderer.captureShake is on (scripts/record.mjs: a film shows the shake, in whole px).
//
// Punch-in: setZoom(k, cx, cy) shows the window of view / k px round (cx, cy) at k × the scale (whole k only: a CUT to
// a closer framing, never a move — a zoom that glides would resample every layer). Each scroll class keeps its own
// sub-pixel remainder at the new scale; the UI layer is not zoomed; the capture image shows the punch-in too.
//
// SCREEN EFFECTS, env.screen = { vignette, chroma, scan }: the picture as a camera or an old monitor shows it. Every
// field is optional, an effect left out costs nothing, and every colour on screen stays a palette entry:
//   vignette: { amount: 0.4, levels: 3,    away from a centre the picture gives `amount` of its light over to `color`, in
//     color: black, x, y, radius }         `levels` flat steps with a dithered seam (1 … 8), before the palette snap. It begins
//                                          half a radius out and is full at 1.35. color: linear rgb (hexToLinear), or
//                                          0xRRGGBB where blendEnv() does not blend it. x, y: the centre in view px (the middle
//                                          of the screen). radius: px, or [x, y] (half the screen's size, so an ellipse). Red
//                                          edges on a hit, a white dream, the dark round a carried lamp (x = lamp.x − cam.x),
//                                          an iris that closes (amount 1, levels 1, a shrinking radius)
//   chroma:   { px: 1, edge: 0.6 }         red and blue slide apart sideways by up to `px` whole px (0 … 8). `edge` = how far
//                                          out it begins, 0 the centre, 1 a corner. Whole screen for a hit: edge 0
//   scan:     { dim: 0.7 }                 scan lines: the last device row of every art px keeps `dim` of its light, as the
//                                          nearest palette entry; a colour of a ramp given to r.registerRamps as a darker
//                                          step of that ramp. UI colours are plainly dimmed
// Vignette and scan lines snap to the NEAREST entry: where they darken, a ramp needs a step darker than its darkest shown
// tone, or a purple dusk turns brown. A vignette's or a flash's colour is best an entry of the palette.
// Vignette and split are drawn in the picture, under the UI, and follow a punch-in; captures and recordings hold them.
// They stay on the screen while layers scroll, so scripts/rigid.mjs turns them off (r.screenFx = false), as ?noair=1 does.
// Scan lines need a whole scale of 2 or more. capture() is at the art's size and has none; captureDataURL(view, 2 …) and
// the files of scripts/record.mjs have them. A flash is r.flash(); it is an event, not a setting.

import { createProgram, createTexture, FULLSCREEN_VS } from '../gl.js';
import { HEADER, LUT_ENTRY, defined } from '../shaders/common.glsl.js';
import { MAX_CLS } from './gbuffer.js';

// * Sharp-bilinear upscale: at an integer scale every device pixel lands exactly on a texel
//   centre (pure nearest, perfectly crisp); at a non-integer scale texels blend only inside a
//   1-device-pixel band at their seams.
// * Per-layer sub-pixel scroll: final.a holds the pixel's scroll class (world plane, a parallax
//   layer, or the sky). Each class has its own camera remainder `frac[class]`; the shader looks
//   for the NEAREST class (classes are sorted near → far) whose shifted sample really is of that
//   class. The play plane therefore scrolls smoothly with the camera's fractional position while
//   every parallax layer scrolls smoothly at its own rate — no 1 px wobble of the background.
// * The UI layer is composited on top WITHOUT any shift or shake.
export const PRESENT_FS = /* glsl */`${HEADER}
#define MAX_CLS ${MAX_CLS}
uniform sampler2D u_final;     // BUF, RGBA8, LINEAR; a = scroll class / 255
uniform sampler2D u_ui;        // VIEW, RGBA8 premultiplied, LINEAR
uniform vec4 u_view;           // x, y of the view's top-left (device px, y down), scale, flip height (0 = no flip)
uniform vec2 u_bufSize;
uniform vec2 u_viewSize;
uniform vec2 u_frac[MAX_CLS];
uniform vec2 u_shake;          // displacement of the world image, view px
uniform vec3 u_zoom;           // punch-in: xy = view px of the window's top-left, z = whole factor (1 = off)
uniform int u_clsCount;
uniform int u_clsWorld;
out vec4 o;

#ifdef SCAN
${LUT_ENTRY}
uniform vec4 u_scan;           // light left on a scan line, share of palette B, palettes set (0 none, 1 A, 2 A + B), 1 = every row
uniform sampler3D u_lutA;
uniform sampler2D u_palA;
uniform sampler3D u_lutB;
uniform sampler2D u_palB;
uniform sampler2D u_dimA;      // what every entry of palette A becomes (lut.js scanEntries)
// a finished colour with less light, still a palette entry: the entry's own (a step of its ramp), or, for a colour between
// two palettes, the nearest in each
vec3 dimmed(vec3 c) {
  if (u_scan.z > 0.5) {
    int i = lutEntry(u_lutA, c, 1.0, 0.0);
    if (all(lessThan(abs(texelFetch(u_palA, ivec2(i, 0), 0).rgb - c), vec3(4.5 / 255.0)))) return texelFetch(u_dimA, ivec2(i, 0), 0).rgb;
  }
  c *= u_scan.x;
  if (u_scan.z < 0.5) return c;
  vec3 a = texelFetch(u_palA, ivec2(lutEntry(u_lutA, c, 1.0, 0.0), 0), 0).rgb;
  return u_scan.z > 1.5 ? mix(a, texelFetch(u_palB, ivec2(lutEntry(u_lutB, c, 1.0, 0.0), 0), 0).rgb, u_scan.y) : a;
}
#endif

vec2 sharp(vec2 t, float s) {
  vec2 seam = floor(t + 0.5);
  return seam + clamp((t - seam) * s, -0.5, 0.5);
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  if (u_view.w > 0.0) fc.y = u_view.w - fc.y;
  vec2 v = (fc - u_view.xy) / u_view.z;            // continuous view px, (0,0) = top-left
  // Where the world image is sampled. Device pixels the shake pulls in from outside the view show
  // what the view's outermost device pixel shows (the edge repeats; the pad row is not used for
  // this: at a scene boundary it lies outside the baked layers).
  float zs = u_view.z * u_zoom.z;                  // device px per px of the world image
  vec2 edge = vec2(0.5 / zs);
  vec2 vw = clamp(u_zoom.xy + (v - u_shake) / u_zoom.z, edge, u_viewSize - edge);
  ivec2 hi = ivec2(u_bufSize) - 1;
  // nearest class whose own shifted sample really is of that class
  vec2 hitTs = vec2(0.0), weakTs = vec2(0.0), worldTs = vec2(0.0);
  bool found = false, weak = false;
  for (int i = 0; i < MAX_CLS; i++) {
    if (i >= u_clsCount) break;
    vec2 ts = sharp(vw + u_frac[i], zs);
    int c = int(texelFetch(u_final, clamp(ivec2(floor(ts)) + 1, ivec2(0), hi), 0).a * 255.0 + 0.5);
    if (i == u_clsWorld) worldTs = ts;
    if (c == i) { hitTs = ts; found = true; break; }
    if (c > i) { weakTs = ts; weak = true; }              // class i is absent here: something farther shows
  }
  // Disocclusion (a farther layer's own sample is hidden behind a nearer one in the buffer):
  // show what lies beside the occluder's edge in the occluder's own frame — the sample of the
  // FARTHEST class that still saw through to something farther — instead of smearing the occluder.
  vec2 ts = found ? hitTs : weak ? weakTs : worldTs;
  vec3 col = textureLod(u_final, (ts + 1.0) / u_bufSize, 0.0).rgb;
  vec4 ui = textureLod(u_ui, sharp(v, u_view.z) / u_viewSize, 0.0);
#ifdef SCAN
  if (u_scan.w > 0.5 || int(floor(fc.y - u_view.y)) % int(u_view.z) == int(u_view.z) - 1) { col = dimmed(col); ui.rgb *= u_scan.x; }
#endif
  o = vec4(col * (1.0 - ui.a) + ui.rgb, 1.0);
}
`;

/** what the scan lines need (renderer.js scanOf) @typedef {{ dim: number, a: any, b: any, mix: number, table: WebGLTexture|null }} ScanLines */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {{ width: number, height: number }} view   VIEW size
 * @param {{ width: number, height: number }} buf    BUF size
 */
export function createPresentPass(gl, view, buf) {
  const build = (/** @type {boolean} */ scan) => {
    const p = createProgram(gl, FULLSCREEN_VS, scan ? defined(PRESENT_FS, 'SCAN') : PRESENT_FS, scan ? 'present scan' : 'present'), L = p.loc;
    gl.useProgram(p.program);
    gl.uniform1i(L.u_final, 0);
    gl.uniform1i(L.u_ui, 1);
    gl.uniform2f(L.u_bufSize, buf.width, buf.height);
    gl.uniform2f(L.u_viewSize, view.width, view.height);
    if (scan) { gl.uniform1i(L.u_lutA, 2); gl.uniform1i(L.u_palA, 3); gl.uniform1i(L.u_lutB, 4); gl.uniform1i(L.u_palB, 5); gl.uniform1i(L.u_dimA, 6); }
    return p;
  };
  const prog = build(false);
  /** the build with scan lines, and stand-ins for the palettes it has not got @type {ReturnType<typeof build>|null} */ let scanProg = null;
  /** @type {WebGLTexture|null} */ let no3d = null;
  const scan4 = new Float32Array(4);
  const noUi = createTexture(gl, { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) });
  const frac = new Float32Array(MAX_CLS * 2);
  const zero = new Float32Array(MAX_CLS * 2);
  const view4 = new Float32Array(4);
  const shake2 = new Float32Array(2);
  /** punch-in: view px of the window's top-left (x, y) and the whole factor k (1 = off) */
  const zoom3 = new Float32Array([0, 0, 1]);

  /** Where the view sits on the canvas (device px, y down). Updated by render(). */
  const layout = { scale: 1, x: 0, y: 0, w: view.width, h: view.height, canvasW: 0, canvasH: 0, integer: true };

  function draw(finalTex, uiTex, cls, fracs, x, y, scale, flipH, sx, sy, /** @type {ScanLines|null} */ scan = null, every = false) {
    if (scan && !scanProg) { scanProg = build(true); no3d = createTexture(gl, { width: 1, height: 1, depth: 1, data: new Uint8Array(4) }); }
    const p = scan ? /** @type {any} */ (scanProg) : prog, L = p.loc;
    gl.disable(gl.BLEND);
    gl.useProgram(p.program);
    if (scan) {
      const a = scan.a, b = a ? scan.b : null;
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, a ? a.lut : no3d);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, a ? a.pal : noUi);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_3D, b ? b.lut : no3d);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, b ? b.pal : noUi);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, a && scan.table ? scan.table : noUi);
      scan4[0] = scan.dim; scan4[1] = scan.mix; scan4[2] = a ? (b ? 2 : 1) : 0; scan4[3] = every ? 1 : 0;
      gl.uniform4fv(L.u_scan, scan4);
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, finalTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, uiTex || noUi);
    view4[0] = x; view4[1] = y; view4[2] = scale; view4[3] = flipH;
    gl.uniform4fv(L.u_view, view4);
    gl.uniform2fv(L.u_frac, fracs);
    shake2[0] = sx; shake2[1] = sy;
    gl.uniform2fv(L.u_shake, shake2);
    gl.uniform3fv(L.u_zoom, zoom3);
    gl.uniform1i(L.u_clsCount, cls.count);
    gl.uniform1i(L.u_clsWorld, cls.world);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (scan) {
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, null);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_3D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  return {
    layout,
    /** The punch-in as set: [window x, window y (view px), k]. */
    zoom: zoom3,
    /**
     * Punch-in: show the view / k window centred on (cx, cy) view px at k × the scale. Whole k (1 … 8; 1 = off); the
     * window is held inside the view and on whole px. A cut, not a move: set it on the frame the shot changes.
     * @param {number} k @param {number} [cx] @param {number} [cy]
     */
    setZoom(k, cx = view.width / 2, cy = view.height / 2) {
      const z = Math.min(8, Math.max(1, Math.round(+k || 1))), w = view.width / z, h = view.height / z;
      zoom3[2] = z;
      zoom3[0] = z > 1 ? Math.min(Math.floor(view.width - w), Math.max(0, Math.round(cx - w / 2))) : 0;
      zoom3[1] = z > 1 ? Math.min(Math.floor(view.height - h), Math.max(0, Math.round(cy - h / 2))) : 0;
    },
    /**
     * Draw to the canvas.
     * @param {WebGLTexture} finalTex @param {WebGLTexture|null} uiTex
     * @param {any} cls scroll classes (gbuffer.js) with per-class camera remainders
     * @param {number} canvasW drawing-buffer size @param {number} canvasH
     * @param {number} forcedScale 0 = automatic
     * @param {Float32Array} letterbox rgba 0..1
     * @param {boolean} subpixel apply the camera remainders
     * @param {Float32Array} [shake] displacement of the world image in view px (dx, dy)
     * @param {ScanLines|null} [scan] scan lines (drawn at a whole scale of 2 or more)
     */
    render(finalTex, uiTex, cls, canvasW, canvasH, forcedScale, letterbox, subpixel, shake, scan = null) {
      let scale = forcedScale > 0 ? forcedScale : Math.floor(Math.min(canvasW / view.width, canvasH / view.height));
      if (scale < 1) scale = Math.min(canvasW / view.width, canvasH / view.height);   // tiny window: fractional
      const integer = Number.isInteger(scale);
      const w = Math.round(view.width * scale), h = Math.round(view.height * scale);
      const x = Math.floor((canvasW - w) / 2), y = Math.floor((canvasH - h) / 2);
      layout.scale = scale; layout.x = x; layout.y = y; layout.w = w; layout.h = h;
      layout.canvasW = canvasW; layout.canvasH = canvasH; layout.integer = integer;

      // integer scale: snap each remainder to whole device pixels so the image stays crisp (× the punch-in factor)
      const zs = scale * zoom3[2];
      for (let i = 0; i < cls.count * 2; i++) {
        const f = subpixel ? cls.frac[i] : 0;
        frac[i] = integer ? Math.round(f * zs) / zs : f;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvasW, canvasH);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearBufferfv(gl.COLOR, 0, letterbox);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(Math.max(0, x), Math.max(0, canvasH - y - h), w, h);
      // shake in whole device pixels at an integer scale (the image stays crisp)
      let sx = shake ? shake[0] : 0, sy = shake ? shake[1] : 0;
      if (integer) { sx = Math.round(sx * scale) / scale; sy = Math.round(sy * scale) / scale; }
      draw(finalTex, uiTex, cls, frac, x, y, scale, canvasH, sx, sy, integer && scale >= 2 ? scan : null);
      gl.disable(gl.SCISSOR_TEST);
    },
    /**
     * Compose `finalTex` (pad cropped, no sub-pixel shift) + UI into a VIEW-sized target whose
     * row 0 is the top row (used by renderer.capture()).
     * @param {WebGLTexture} finalTex @param {WebGLTexture|null} uiTex
     * @param {any} cls @param {import('../gl.js').Target} target @param {ScanLines|null} [scan] every row as a scan line
     */
    compose(finalTex, uiTex, cls, target, scan = null, shake = zero) {
      target.bind();
      draw(finalTex, uiTex, cls, zero, 0, 0, 1, 0, Math.round(shake[0]), Math.round(shake[1]), scan, true);
    },
    dispose() {
      gl.deleteProgram(prog.program);
      if (scanProg) gl.deleteProgram(scanProg.program);
      if (no3d) gl.deleteTexture(no3d);
      gl.deleteTexture(noUi);
    },
  };
}
