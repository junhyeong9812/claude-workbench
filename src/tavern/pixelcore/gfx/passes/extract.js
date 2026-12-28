// @ts-check
// Scene extract pass → ctx.scene for the GI pass.
//
//   scene.rgb = albedo_linear · emissive(0..4) · env.gi.emissiveGain   for play-range pixels
//               (background emitters, z > WALL, × env.gi.bgGain; framing foreground and sky emit nothing)
//             + injected point lights (r.addLight) drawn as small HDR discs (r.emit marks are not in it: gi.js
//               LIGHT OF EFFECTS)
//   scene.a   = occluder opacity (gAlbedo.a) for play-range pixels; -1 marks an emitter on a
//               background layer (emits without absorbing, GI pass); else 0
//
// The pass works at any size: with a guard band the renderer creates a second instance of
// (BUF + 2g)² fed by gbuffer.renderWide() and fills the BUF-sized scene with copyFrom().
//
// Point-light convention: a light {color, intensity, radius} is injected as a disc of radius
//   a = clamp(radius · 0.04, 1.5, 4) px   with radiance   color · intensity · lightGain · radius / a
// so the fluence a 2D light transport produces at distance d ≈ color · intensity · lightGain ·
// radius / (π d): roughly `intensity` at d ≈ radius/9 and a 1/d tail (lightGain = env.gi.lightGain,
// default 0.35). A SOFT light (addLight `soft`) is a disc of radius clamp(radius · 0.3, 4, 32) whose radiance falls to
// the rim ((1 − ρ²)², same flux); a light's `gi` (0..1, default 1) scales what it injects (0 = none: a flash that must
// not swing the whole room's bounce). Lights outside the buffer are clamped to its border and dimmed by their distance
// falloff so they fade in instead of popping. The un-clamped list is exposed as ctx.lights
// (buffer px) for analytic fallbacks.
//   SPOT  the soft disc, SPOT_AHEAD × radius down the beam, with the cone's share of the light (half angle / 180°; × the
//         lit share of a cookie the caller drew): the bounce comes from where the beam lands. A cone cannot be drawn
//         into a light scene that shines every way.
//   TUBE  a capsule of the point light's disc radius along the segment, dimmed by tubeShare so that beside its middle
//         the GI is as bright as beside a point light of the same intensity.
//   FLOOR (env.lights.floor) this scene is flat: it cannot tell what stands before a lamp from what lies beside it. There a
//         point light, spark or glow gives no disc; the composite adds the same fluence where the lamp's own light arrives.

import { createProgram, createTarget, hdrFormat, FULLSCREEN_VS } from '../gl.js';
import { EXTRACT_FS, LIGHT_VS, LIGHT_FS } from '../shaders/extract.glsl.js';

export const MAX_LIGHTS = 256;
const LIGHT_FLOATS = 9;   // x, y, disc radius, soft (1 / 0), r, g, b, half segment x, y (a tube; else 0)
/** a spot's GI disc stands this share of its radius down the beam */
export const SPOT_AHEAD = 0.3;
/** Is this light's bounce added in the composite, not here? (lampGain > 0: the GI is on and the play plane is a floor.) @param {{ lampGain: number }} E the resolved environment, or ctx @param {any} l */
export const ownBounce = (E, l) => E.lampGain > 0 && l.kind > 0 && l.kind < 4;
/** Radius of the disc a light injects (px), radius of a soft one. @param {number} r the light's radius */
export const discRadius = (r) => Math.min(4, Math.max(1.5, r * 0.04));
/** @param {number} r */
export const softRadius = (r) => Math.min(32, Math.max(4, r * 0.3));
/** A pane's bounce comes from all along its patch: a soft capsule. @param {any} sh its shape @param {Float64Array} half → its half segment @returns {number} its radius (px) */
export function paneGlow(sh, half) {
  const u = Math.sqrt(sh.ux * sh.ux + sh.uy * sh.uy), v = Math.sqrt(sh.vx * sh.vx + sh.vy * sh.vy), long = Math.max(u, v, 1), a = Math.min(32, Math.max(8, 0.4 * Math.abs(sh.ux * sh.vy - sh.uy * sh.vx) / long)), k = Math.max(0, 0.5 - a / long);
  half[0] = (u >= v ? sh.ux : sh.vx) * k; half[1] = (u >= v ? sh.uy : sh.vy) * k;
  return a;
}
const SPREAD = new Float64Array(2);

/**
 * Radiance of a tube's capsule ÷ that of a point light's disc: the GI at radius / 9 off the tube's middle (where a point
 * light's fluence is its intensity) is then the same. Seen from there the disc fills the angle 2·asin(a / d), the
 * capsule 2·atan((h + a) / d). (The capsule's area would weaken a long tube's bounce to a fraction of its own light on
 * the wall: a 100 px one to 4 %, though it is as bright beside its middle as a point light.)
 * @param {number} h half length of the tube (px) @param {number} radius the light's radius (px)
 */
export function tubeShare(h, radius) {
  const a = discRadius(radius), d = Math.max(a, radius / 9);
  return Math.min(1, Math.asin(a / d) / Math.atan((h + a) / d));
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('../gl.js').GLCaps} caps
 * @param {{ width: number, height: number }} size   BUF size
 */
export function createExtractPass(gl, caps, size) {
  const W = size.width, H = size.height;
  const target = createTarget(gl, { width: W, height: H, attachments: [{ ...hdrFormat(gl, caps), filter: gl.NEAREST }] });
  const prog = createProgram(gl, FULLSCREEN_VS, EXTRACT_FS, 'extract');
  gl.useProgram(prog.program);
  gl.uniform1i(prog.loc.u_albedo, 0);
  gl.uniform1i(prog.loc.u_aux, 1);
  const lightProg = createProgram(gl, LIGHT_VS, LIGHT_FS, 'extract.light');
  gl.useProgram(lightProg.program);
  gl.uniform2f(lightProg.loc.u_bufSize, W, H);

  const data = new Float32Array(MAX_LIGHTS * LIGHT_FLOATS);
  const DRAW0 = [gl.COLOR_ATTACHMENT0];
  let lastLights = 0;
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STREAM_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, LIGHT_FLOATS * 4, 0);
  gl.vertexAttribDivisor(0, 1);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, LIGHT_FLOATS * 4, 16);
  gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, LIGHT_FLOATS * 4, 28);
  gl.vertexAttribDivisor(2, 1);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  return {
    target,
    get texture() { return target.tex[0]; },
    /**
     * @param {WebGLTexture} gAlbedo @param {WebGLTexture} gAux
     * @param {any} E resolved environment
     * @param {Array<{ x: number, y: number, color: Float32Array, intensity: number, radius: number }>} lights  buffer px
     * @param {number} count number of valid entries in `lights`
     * @param {number} [off] added to every light position (guard band: buffer px → this target's px)
     * @returns {number} draw calls
     */
    render(gAlbedo, gAux, E, lights, count, off = 0) {
      lastLights = 0;
      target.bind();
      gl.disable(gl.BLEND);
      gl.useProgram(prog.program);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gAlbedo);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gAux);
      gl.uniform2fv(prog.loc.u_gain, E.gain);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (count <= 0) return 1;

      let n = 0;
      for (let i = 0; i < count && n < MAX_LIGHTS; i++) {
        const l = lights[i];
        if (!(l.intensity > 0) || !(l.radius > 0)) continue;
        // l.gi: the light's own share of the GI (renderer.addLight `gi`, 1 = default, 0 = the analytic term only)
        const gs = /** @type {any} */ (l).gi;
        if ((gs !== undefined && !(gs > 0)) || ownBounce(E, l)) continue;
        // a soft light spreads its GI disc over ~30 % of its radius with a radiance that falls to the rim: the same
        // flux, a far lower peak and no step at the disc's edge (a uniform 4–12 px disc read as a hot dot on the wall)
        const kind = /** @type {any} */ (l).kind, sh = /** @type {any} */ (l).shape, spot = kind === 4, tube = kind === 5;
        const soft = spot || (!tube && !!(/** @type {any} */ (l).soft));
        const a = kind === 6 ? paneGlow(sh, SPREAD) : soft ? softRadius(l.radius) : discRadius(l.radius);
        let x = l.x + off, y = l.y + off, k = l.intensity * E.lightGain * l.radius / a * (gs === undefined ? 1 : gs);
        let hx = 0, hy = 0;
        if (spot) {
          if (sh.far > 0) { x += sh.dx * sh.far; y += sh.dy * sh.far; }          // (a bitmap with a span: where it lands)
          else { x += sh.dx * SPOT_AHEAD * l.radius; y += sh.dy * SPOT_AHEAD * l.radius; }
          k *= sh.share * sh.lit;
        }
        else if (tube) { hx = sh.hx; hy = sh.hy; k *= tubeShare(Math.sqrt(hx * hx + hy * hy), l.radius); }
        else if (kind === 6) {                                                // (a pane: before what its light lies on)
          hx = SPREAD[0] * sh.share; hy = SPREAD[1] * sh.share; x += sh.hx - sh.dx * a; y += sh.hy - sh.dy * a; k *= sh.lit * sh.share * a / (a + Math.sqrt(hx * hx + hy * hy));
          if (!(k > 0)) continue;
        }
        // clamp off-buffer lights to the border, dimmed by their falloff (a tube: only when all of it is off)
        const ex = Math.abs(hx), ey = Math.abs(hy);
        const cx = x + ex < a + 1 ? a + 1 - ex : x - ex > W - 1 - a ? W - 1 - a + ex : x;
        const cy = y + ey < a + 1 ? a + 1 - ey : y - ey > H - 1 - a ? H - 1 - a + ey : y;
        if (cx !== x || cy !== y) {
          const f = 1 - Math.sqrt((cx - x) * (cx - x) + (cy - y) * (cy - y)) / l.radius;
          if (f <= 0) continue;
          k *= f * f; x = cx; y = cy;
        }
        const o = n * LIGHT_FLOATS;
        data[o] = x; data[o + 1] = y; data[o + 2] = a; data[o + 3] = soft ? 1 : 0;
        data[o + 4] = l.color[0] * k; data[o + 5] = l.color[1] * k; data[o + 6] = l.color[2] * k;
        data[o + 7] = hx; data[o + 8] = hy;
        n++;
      }
      lastLights = n;
      if (n === 0) return 1;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.colorMask(true, true, true, false);
      gl.useProgram(lightProg.program);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * LIGHT_FLOATS);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      gl.bindVertexArray(null);
      gl.colorMask(true, true, true, true);
      gl.disable(gl.BLEND);
      return 2;
    },
    /** light discs drawn by the last render() (0 = no injected light reaches this target) */
    get lightsDrawn() { return lastLights; },
    /**
     * Fill this target with the centre of a wider scene (same format): pixel (g, g) of `src`
     * becomes pixel (0, 0). Used instead of render() when the guard-band scene exists.
     * @param {import('../gl.js').Target} src @param {number} g
     */
    copyFrom(src, g) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.fbo);
      gl.drawBuffers(DRAW0);
      gl.blitFramebuffer(g, g, g + W, g + H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    },
    dispose() {
      target.dispose();
      gl.deleteProgram(prog.program);
      gl.deleteProgram(lightProg.program);
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(vbo);
    },
  };
}
