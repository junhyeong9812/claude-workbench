// @ts-check
// Grade + palette snap and the debug-view shader. Both write `final`:
//   rgb = sRGB bytes shown on screen, a = scroll class index / 255 (see common.glsl.js).
//
// Grade, in order: hdr + bloom → × exposure × tint → soft shoulder (identity below `shoulder`,
// asymptotic to 1 above; shoulder ≥ 1 = hard clip; never on a fixed tone: env.frame, an unlit material) → sRGB encode → contrast about 0.5 →
// saturation → PALETTE SNAP.
//
// Snap: the LUT cell gives the nearest palette entry i1, its dither partner i2 and t ∈ [0,0.5]
// (position between them). The partner is chosen where  p(t) > bayer4(layerPixel)  with
//   p(t) = max(0, 0.5 - (0.5 - t) / dither)
// so `grade.dither` is the WIDTH of the dithered transition between two palette colours:
// 0 = hard nearest-colour edges, 0.15 = a narrow checkered seam, 1 = a full ordered gradient.
// The Bayer pattern is anchored to the pixel's own layer (world px on the play plane), so it
// scrolls with the art and never crawls. Two palettes cross-fade with env.paletteMix.
//
// Further rules:
//   * env.bloom.quant > 0: the bloom add is resolved to two flat levels (1× and 2× quant, linear)
//     before it is added, so an emissive gets a tight flat halo instead of a soft gradient that the
//     snap turns into dithered rings;
//   * env.bloom.land (0.85): the share of the glow that LANDS on a surface pixel as light on its material
//     (bloom × albedo × env.bloom.landGain, at most landMax × the plain add) instead of a veil added over it. A plain add
//     over a dark wall is one flat colour that hides the wall's texture, and a warm glow over a cool wall sums to a grey
//     the palette snaps to a grey or violet ramp: the "soap-bubble" disc round a small lamp or a bright window. Landed,
//     the bricks round the lamp brighten in the wall's own hue × the lamp's, the joints stay dark, so it reads as
//     light on the wall. Sky pixels, emissive pixels and empty pixels keep the plain add (glow in the air, glow on the
//     emitter). 0 = a plain add everywhere;
//   * env.grade.ditherFar: dither width for pixels BEHIND the play plane (z > WALL + 0.02, sky
//     included). 0 = far layers and haze resolve to flat tones with hard edges;
//   * the framing band (z < Z_FRAME, with env.frame set) takes no bloom and no dither: it stays one flat tone
//     (composite.glsl.js writes env.frame there).
//   * surfaces lit by an analytic point light (hdr.a = 1, written by the composite) are not dithered — a lit surface
//     would stipple between two palette entries. Only when the renderer says hdr.a carries the flag (u_post.w; debug
//     textures pass 0).
//   * env.dof (u_grade[1]; off by default): depth of field on the PLAY BAND AND FOREGROUND only. Before the grade a px
//     mixes toward the mean of its 3 × 3 neighbours by strength × how far its depth lies outside focus ± range. Only
//     neighbours of the SAME scroll layer that are out of focus themselves are tapped, so a layer never bleeds over
//     another and a sharp silhouette stays crisp; the result is still snapped, so pixels stay 1 px. Never behind the
//     play plane: taps rejected at an occluder's edge would re-form as the layers scroll (softness there is baked).
//   * RAMPS (a second build, used in a frame where an fx mark is held to a ramp: fx.style({ ramp })): a px the fx pass
//     tagged (fx.glsl.js) leaves the palette snap. Its finished lightness (Oklab L) lies between two steps of its ramp; the
//     nearer one is written, or the other where p(t) > bayer4, with the rule and widths above (dither, or ditherFar for a
//     mark behind the play plane) and the pattern in px of the MARK's layer, not of the px behind it. Both palettes hold every
//     step (palette.js RampSet), so the paletteMix cross-fade does not touch it. final.a = the mark's scroll class.
//   * SURF (a third build, with RAMPS, used while a material keeps to a ramp: gfx/material.js `ramp`): a lit px of such a
//     material leaves the palette snap as a tagged one does: its finished lightness picks the step (the light has moved its
//     tone already, composite.glsl.js), hdr.a (≥ 4) says on which of its ramps. An fx mark over it goes first: one held to a
//     ramp by its own tag, one that covers half of the px or more by the mark G = 255 in the tag (fx.glsl.js u_cover). A
//     fixed tone (unlit, env.frame) is left to the snap.
//   * LENS (r.lens): the px shows the finished picture from a few whole px away: colour, glow, depth class, ramp tag and dither
//     all come from there, so fx bend with the walls and every colour is one the unbent picture has.
//   * env.cycles: the entry a px of a cycling material snapped to is looked up in the ring as it stands now (material.js), but
//     not under a flash or a coloured vignette of half or more: there the px is of their colour.
//   * env.screen (the view as a camera or a tube shows it, in screen px; present.js says what each does) and r.flash
//     'camera': colour split before the exposure, vignette on the light after it, flash on the sRGB colour before the snap.

import { HEADER, SRGB, OKLAB_L, BAYER, HDR_FLAG, LUT_ENTRY, SCROLL_CLASS } from './common.glsl.js';
import { RAMP_STEPS } from '../palette.js';

/** r.lens(): how many a frame may hold, and the floats of each (x, y in buffer px, a, b · kind 0 ring, 1 disc, 2 wave,
 *  3 swirl, 4 heat (+ its px up and down / 32), amp (px; swirl: radians), phase, edge · z byte, layer px of buffer px 0 (wave),
 *  wavelength px (ring: height / width), seed) */
export const LENS_MAX = 8, LENS_STRIDE = 12;

export const GRADE_FS = /* glsl */`${HEADER}
${HDR_FLAG}
${SRGB}
${BAYER}
${LUT_ENTRY}
${SCROLL_CLASS}
uniform sampler2D u_hdr;
uniform sampler2D u_bloom;
uniform sampler2D u_aux;
uniform sampler2D u_albedo;  // material colour (sRGB) for the landed share of the bloom
uniform vec4 u_land;         // x = landed share of the bloom on surfaces, y = gain on albedo, z = cap (× plain add)
uniform sampler3D u_lutA;
uniform sampler3D u_lutB;
uniform sampler2D u_palA;
uniform sampler2D u_palB;
uniform vec2 u_invBuf;
uniform vec4 u_grade[2];     // [0] exposure, contrast, saturation, dither · [1] env.dof: focus z, range, strength (0 = off), 1 / range
uniform vec3 u_tint;
#ifdef HDR8
uniform float u_skyGain;     // the light of the sky (env.sky.gain, less the darkness behind the play plane)
#endif
uniform vec4 u_opts;         // shoulder, palette mix, snap (0/1/2 = off / A / A+B), bloom gain
uniform vec4 u_post;         // bloom quantum (0 = smooth), dither behind the play plane, framing band z (0 = none), hdr.a flags point light (0/1)
uniform ivec2 u_clsAnchor[MAX_CLS];
uniform int u_lensN;         // lenses this frame (passes/fx.js FxBatch.lenses, three vec4 each)
uniform vec4 u_lens[${LENS_MAX * 3}];
uniform sampler2D u_mat;     // gMat: r = material id    (these three are read only while a material cycles)
uniform sampler2D u_matTab;  // the material table; row 1 g = cycle
uniform sampler2D u_cycle;   // palette entry → the entry it shows now, one row per cycle
uniform int u_cycles;
uniform vec4 u_screen;       // env.screen: vignette (0 = off), its levels, colour split px (0 = off), where the split begins
uniform vec4 u_window;       // what the screen shows of the view (the punch-in): centre px, 1 / half size
uniform vec4 u_vig;          // the vignette: centre in view px, 1 / its radius along x and y
uniform vec4 u_vigCol;       // the colour it gives the px to: linear rgb, 1 when it is not black
uniform vec4 u_flash;        // r.flash 'camera': sRGB colour × its share, share of the picture that stays (1 = no flash)
out vec4 o;

// LENS. s = the way what lies here has moved; the px then shows what lies at P − s. Shifts of overlapping lenses add up.
bool lensNear(ivec2 p, float z) { float zb = floor(texelFetch(u_aux, p, 0).r * 255.0 + 0.5); return zb > 0.5 && zb < z - 0.5; }
ivec2 lensSrc(ivec2 P) {
  const float TAU = 6.2831853;
  ivec2 hi = textureSize(u_aux, 0) - 1;
  vec2 sum = vec2(0.0);
  float zr = 0.0;
  for (int i = 0; i < ${LENS_MAX}; i++) {
    if (i >= u_lensN) break;
    vec4 A = u_lens[i * 3], B = u_lens[i * 3 + 1], C = u_lens[i * 3 + 2];
    vec2 q = vec2(P) - A.xy, s = vec2(0.0);
    if (B.x > 3.5) {                                      // heat: rows slip sideways, columns stand higher or lower; its pattern climbs
      vec2 h = A.zw - abs(q);
      float m = min(h.x, h.y);
      if (m < 0.0) continue;
      float f = B.w > 0.0 ? min(m / (B.w * min(A.z, A.w)), 1.0) : 1.0, g = C.w * 0.618 + 0.35 * sin(TAU * q.x / (C.z * 4.3) + C.w);
      s.x = B.y * f * (0.7 * sin(TAU * (q.y / (C.z * 0.34) + B.z + g)) + 0.3 * sin(TAU * (q.y / (C.z * 0.13) + 2.0 * B.z + 1.7 * g)));
      s.y = fract(B.x) * 32.0 * f * (0.65 * sin(TAU * (q.x / C.z - B.z + C.w * 0.377)) + 0.35 * sin(TAU * (q.x / (C.z * 0.43) + 2.0 * B.z + g)));
    } else if (B.x < 0.5) {                               // ring: pushed out, most in the middle of the band
      float d = length(vec2(q.x, q.y / C.z)), t = (d - A.z) / max(0.5 * A.w, 0.5);    // C.z: height / width of the ring
      if (d < 0.5 || abs(t) >= 1.0) continue;
      s = q / d * B.y * (0.5 + 0.5 * cos(0.5 * TAU * t));
    } else if (B.x < 1.5 || B.x > 2.5) {                  // disc: grown about its centre · swirl: turned about it
      vec2 u = q / A.zw;
      float d = length(u);
      if (d >= 1.0) continue;
      float f = B.w > 0.0 ? min((1.0 - d) / B.w, 1.0) : 1.0;
      f = f * f * (3.0 - 2.0 * f);
      if (B.x < 1.5) s = u * B.y * f;
      else {
        float g = B.y * f * (1.0 + 0.25 * sin(TAU * (B.z - d))), cs = cos(g), sn = sin(g);
        s = (u - vec2(cs * u.x + sn * u.y, cs * u.y - sn * u.x)) * A.zw;
      }
    } else {                                              // wave: columns up and down
      vec2 h = A.zw - abs(q);
      float m = min(h.x, h.y);
      if (m < 0.0) continue;
      float f = B.w > 0.0 ? min(m / (B.w * min(A.z, A.w)), 1.0) : 1.0, x = float(P.x) + C.y;
      s.y = B.y * f * (0.65 * sin(TAU * (fract(x / C.z) - B.z + C.w * 0.618)) + 0.35 * sin(TAU * (fract(x / (C.z * 0.43)) + 2.0 * B.z + C.w * 0.377)));
    }
    s = floor(s + 0.5);
    if (s == vec2(0.0)) continue;
    if (C.x > 0.5) {
      if (lensNear(P, C.x) || lensNear(clamp(P - ivec2(s), ivec2(0), hi), C.x)) continue;
      zr = max(zr, C.x);
    }
    sum += s;
  }
  ivec2 src = clamp(P - ivec2(sum), ivec2(0), hi);
  return zr > 0.5 && lensNear(src, zr) ? P : src;
}

// the vignette's level at the px P of the screen, d radii from its centre: 0 .. 1 in whole steps with a dithered seam
float vignette(ivec2 P, float d) {
  float n = u_screen.y, t = smoothstep(0.5, 1.35, d);
  return clamp(floor(t * n + 0.5 + (bayer4(P) - 0.5) * 0.5), 0.0, n) / n;
}

#ifdef RAMPS
uniform sampler2D u_tag;     // the fx pass's ramp tag: R = ramp id + 64 behind the play plane, G = anchor x | y << 2 | class nibble << 4
uniform sampler2D u_ramps;   // palette.js RampSet.texels: row = ramp id, texel 0 = steps, texel k = sRGB + Oklab L of step k
${OKLAB_L}
vec3 rampSnap(sampler2D tab, int id, float L, float thr, float width) {
  int n = int(texelFetch(tab, ivec2(0, id), 0).r + 0.5);
  vec4 lo = texelFetch(tab, ivec2(1, id), 0), hi = lo;
  for (int k = 2; k <= ${RAMP_STEPS}; k++) {                 // the last step no lighter than L, and the next one
    if (k > n) break;
    hi = texelFetch(tab, ivec2(k, id), 0);
    if (hi.a > L) break;
    lo = hi;
  }
  float u = hi.a > lo.a ? clamp((L - lo.a) / (hi.a - lo.a), 0.0, 1.0) : 0.0;
  float t = min(u, 1.0 - u);                              // 0 .. 0.5 from the nearer step, as in snap()
  float p = width > 0.0 ? max(0.0, 0.5 - (0.5 - t) / width) : 0.0;
  bool up = (u > 0.5) != (p > thr);
  return up ? hi.rgb : lo.rgb;
}
#endif
#ifdef SURF
uniform sampler2D u_held;    // gfx/material.js MATERIAL_RAMPS: column = material id; rgb = its ramps (0 = none)
uniform sampler2D u_own;     // those ramps, laid out as u_ramps is
uniform int u_tagged;        // 1 = the fx pass wrote u_tag this frame, 0 = it did not, -1 = the picture before any snap is asked for
#endif

// env.dof: how far out of focus a px of depth byte zb is, 0 … 1 (0 behind the play plane, on sky and empty px).
float dofW(float zb) {
  if (zb < 0.5 || zb > Z_BEHIND * 255.0) return 0.0;
  return clamp((abs(zb / 255.0 - u_grade[1].x) - u_grade[1].y) * u_grade[1].w, 0.0, 1.0);
}

// light → sRGB before the snap: exposure and tint, less what the vignette takes, the shoulder sh (1: none), contrast, saturation. top: the
// lightest it may get, over 1 where only its lightness is asked for
vec3 graded(vec3 c, float keep, float sh, float top) {
  c = max(c * u_grade[0].x * u_tint, vec3(0.0));
  if (keep < 1.0) c *= keep;
  if (sh < 0.999) c = mix(c, sh + (1.0 - sh) * (1.0 - exp(-(c - sh) / (1.0 - sh))), step(vec3(sh), c));
  vec3 s = linearToSrgb(min(c, vec3(top)));
  s = (s - 0.5) * u_grade[0].y + 0.5;
  s = mix(vec3(luma(s)), s, u_grade[0].z);
  return clamp(s, 0.0, top);
}

void main() {
  ivec2 P = ivec2(gl_FragCoord.xy), px = u_lensN > 0 ? lensSrc(P) : P;   // px: where this px takes the picture from
  vec2 uv = (vec2(px) + 0.5) * u_invBuf;
  float zb = floor(texelFetch(u_aux, px, 0).r * 255.0 + 0.5);
  bool frame = u_post.z > 0.0 && zb > 0.5 && zb < u_post.z * 255.0;
  vec3 bloom = textureLod(u_bloom, uv, 0.0).rgb * u_opts.w;
  ivec2 split = ivec2(0);
  if (u_screen.z > 0.0) {
    float away = length((vec2(P) - 0.5 - u_window.xy) * u_window.zw);   // 1 at the middle of the screen's sides, 1.41 in its corners
    split.x = int(ceil(u_screen.z * clamp((away * 0.70710678 - u_screen.w) / (1.0 - u_screen.w), 0.0, 1.0)));
    if (split.x > 0) {
      vec2 k = vec2(split) * u_invBuf;
      bloom.r = textureLod(u_bloom, uv + k, 0.0).r * u_opts.w;
      bloom.b = textureLod(u_bloom, uv - k, 0.0).b * u_opts.w;
    }
  }
  if (u_post.x > 0.0) {                                   // two flat levels: ≥ ½ quant → quant, ≥ 1½ quant → 2 quant
    float bl = max(max(bloom.r, bloom.g), bloom.b);
    bloom *= bl > 1e-5 ? min(floor(bl / u_post.x + 0.5), 2.0) * u_post.x / bl : 0.0;
  }
  vec4 hdr = texelFetch(u_hdr, px, 0);                    // a = 1: lit by a point light (composite) → no dither
  hdr.a = flagIn(hdr.a);
#ifdef SURF
  int own = 0;                                            // the ramp it keeps to
  if (hdr.a > 3.5) {
    int b = int(hdr.a - 3.5);                             // composite.glsl.js: 1 = lit by a lamp, + 2 · which of its ramps
    hdr.a = float(b & 1);
    if (u_tagged >= 0) own = int(texelFetch(u_held, ivec2(int(texelFetch(u_mat, px, 0).r * 255.0 + 0.5), 0), 0)[b >> 1] * 255.0 + 0.5);
  }
#endif
  bool glows = false;                                     // an unlit SKY px in the glow of something: its tone + what the glow adds to a plain sky
#ifdef HDR8
  if (u_post.w > 0.5 && hdr.a > 1.5) {                    // its colour with the grade undone (composite.glsl.js unlitTone) may be over 1, where 8 bits end: taken from its paint again
    vec3 t = texelFetch(u_albedo, px, 0).rgb;
    if (zb > 254.5 && u_skyGain != 1.0) t = linearToSrgb(min(srgbToLinear(t) * u_skyGain, vec3(1.0)));
    vec3 u = srgbToLinear(clamp((t - 0.5) / max(u_grade[0].y, 1.0e-3) + 0.5, 0.0, 1.0)) / (max(u_grade[0].x, 1.0e-3) * max(u_tint, vec3(1.0e-3)));
    // (as it was stored: it is that colour; else haze or an fx mark lies over it)
    hdr.rgb = mix(hdr.rgb * max(u, vec3(1.0)), u, step(abs(hdr.rgb - min(u, vec3(1.0))), vec3(1.01 / 255.0)));
  }
#endif
  if (u_post.w > 0.5 && hdr.a > 1.5) {                    // a = 2: an UNLIT material px (fixed tone): no bloom, no dither
    glows = zb > 254.5 && max(max(bloom.r, bloom.g), bloom.b) > 0.0;
    if (glows) hdr.a = 0.0; else frame = true;
  }
  if (u_grade[1].z > 0.0) {                               // env.dof (see the header)
    float w = dofW(zb);
    if (w > 0.0) {
      int c0 = scrollClass(zb);
      ivec2 hi = textureSize(u_hdr, 0) - 1;
      vec3 sum = hdr.rgb;
      float n = 1.0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        if (i == 0 && j == 0) continue;
        ivec2 q = clamp(px + ivec2(i, j), ivec2(0), hi);
        float qz = floor(texelFetch(u_aux, q, 0).r * 255.0 + 0.5);
        if (dofW(qz) <= 0.0 || scrollClass(qz) != c0) continue;
        sum += texelFetch(u_hdr, q, 0).rgb; n += 1.0;
      }
      hdr.rgb = mix(hdr.rgb, sum / n, w * u_grade[1].z);
    }
  }
  if (split.x > 0) {                                      // env.screen.chroma: red from the right, blue from the left
    ivec2 hi = textureSize(u_hdr, 0) - 1;
    hdr.r = texelFetch(u_hdr, min(px + split, hi), 0).r;
    hdr.b = texelFetch(u_hdr, max(px - split, ivec2(0)), 0).b;
  }
  if (u_land.x > 0.0 && zb > 0.5 && zb < 254.5) {
    vec4 ax = texelFetch(u_aux, px, 0);
    if (ax.g < 0.002) {                                   // a lit surface (not an emitter): the glow lands on its material
      vec3 alb = srgbToLinear(texelFetch(u_albedo, px, 0).rgb);
      bloom = mix(bloom, min(bloom * alb * u_land.y, bloom * u_land.z), u_land.x);
    }
  }
  float taken = 0.0;                                      // env.screen.vignette: the share of the px it has taken
  if (u_screen.x > 0.0) taken = u_screen.x * vignette(P, length((vec2(P) - 0.5 - u_vig.xy) * u_vig.zw));
  float stays = (1.0 - taken * u_vigCol.a) * u_flash.a;   // (a flash or a coloured vignette of half or more takes the px over, as a later mark does)
  bool keeps = false;                                     // it shows a step of its own ramp: by its lightness before the shoulder, so that light 1 shows every step as painted
#ifdef RAMPS
  ivec2 tag = ivec2(texelFetch(u_tag, px, 0).rg * 255.0 + 0.5);
#ifdef SURF
  if (u_tagged < 1) tag = ivec2(0);
  keeps = own > 0 && !frame && (tag.x & 63) == 0 && tag.y != 255 && stays > 0.5;
#endif
#endif
  vec3 s = graded(hdr.rgb + (frame || glows ? vec3(0.0) : bloom), 1.0 - taken, frame || glows || keeps ? 1.0 : u_opts.x, keeps ? 64.0 : 1.0);
  if (glows) s = clamp(s + graded(hdr.rgb + bloom, 1.0 - taken, u_opts.x, 1.0) - graded(hdr.rgb, 1.0 - taken, u_opts.x, 1.0), 0.0, 1.0);
  // (its colour comes in as light after the grade: at a share of 1 the px is that colour, whatever the exposure)
  taken *= u_vigCol.a;
  if (taken > 0.0) s = linearToSrgb(min(srgbToLinear(s) + u_vigCol.rgb * taken, vec3(1.0)));
  if (u_flash.a < 1.0) s = s * u_flash.a + u_flash.rgb;

  int cls = scrollClass(zb);
#ifdef RAMPS
  if ((tag.x & 63) > 0 && stays > 0.5) {
    if ((tag.y & 128) != 0) cls = (tag.y >> 4) & 7;
    s = rampSnap(u_ramps, tag.x & 63, okL(srgbToLinear(s)), bayer4(px + ivec2(tag.y & 3, (tag.y >> 2) & 3)), (tag.x & 64) != 0 ? u_post.y : u_grade[0].w);
  } else
#endif
#ifdef SURF
  if (keeps) {
    s = rampSnap(u_own, own, okL(srgbToLinear(s)), bayer4(px + u_clsAnchor[cls]), u_post.w > 0.5 && hdr.a > 0.5 ? 0.0 : zb > Z_BEHIND * 255.0 ? u_post.y : u_grade[0].w);
  } else
#endif
  if (u_opts.z > 0.5) {
    float thr = bayer4(px + u_clsAnchor[cls]);
    float width = frame || (u_post.w > 0.5 && hdr.a > 0.5) ? 0.0 : zb > Z_BEHIND * 255.0 ? u_post.y : u_grade[0].w;
    int i = lutEntry(u_lutA, s, thr, width);
    if (u_cycles > 0 && stays > 0.5) {     // (what takes a px off its ramp takes it out of its ring)
      int c = int(texelFetch(u_matTab, ivec2(int(texelFetch(u_mat, px, 0).r * 255.0 + 0.5), 1), 0).g * 255.0 + 0.5);
      if (c > 0) i = int(texelFetch(u_cycle, ivec2(i, c - 1), 0).r * 255.0 + 0.5);
    }
    vec3 a = texelFetch(u_palA, ivec2(i, 0), 0).rgb;
    if (u_opts.z > 1.5) a = mix(a, texelFetch(u_palB, ivec2(lutEntry(u_lutB, s, thr, width), 0), 0).rgb, u_opts.y);
    s = a;
  }
  o = vec4(s, float(cls) / 255.0);
}
`;

export const DEBUG_VIEWS = Object.freeze({
  albedo: 1, depth: 2, normal: 3, emissive: 4, occluder: 5, scene: 6, sun: 7, gi: 8, shafts: 9,
  linear: 10,   // any linear RGB texture (fog / hdr / bloom)
  lightHatch: 11,   // the light view: light × gain, clipped at 1, and a hatch over the clipped px whose density is the stop
  lightStops: 12,   // light in stops (log2), hue kept — never clips
  shadow: 13,       // the sun pass's SHADOW TERM alone (its G channel: 1 = unshadowed), without the cloud cookie
  material: 14,     // gMat ids: 0 = dark grey, every other id its own flat hue (gfx/material.js)
  occlusion: 15,    // gMat ao: white = open, darker = deeper in baked contact / crevice occlusion
  ramp: 16,         // the px an fx mark holds to a ramp (fx.style({ ramp })): every ramp its own flat hue, the rest dark grey
});

/** Light view: stops from black to white, and the light (log2) shown white — 9 stops, white at 8 (light 1 ≈ 0.67 grey). */
export const LIGHT_VIEW_STOPS = 9, LIGHT_VIEW_TOP = 3;

/** Debug views of the pipeline's intermediate textures, written to `final` like the grade pass. */
export const DEBUG_FS = /* glsl */`${HEADER}
${SRGB}
${SCROLL_CLASS}
uniform sampler2D u_albedo;
uniform sampler2D u_aux;
uniform sampler2D u_tex;     // the texture being inspected (scene / sun / gi / shafts / linear)
uniform vec2 u_invBuf;
uniform int u_view;
uniform float u_gain;
uniform vec4 u_lview;        // lightStops view: x unused, y = stops black → white, z = log2 of the light shown white
out vec4 o;
vec3 tone(vec3 c) { return linearToSrgb(c / (1.0 + c)); }   // Reinhard, so HDR values stay readable
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy * u_invBuf;
  vec4 alb = texelFetch(u_albedo, px, 0);
  vec4 aux = texelFetch(u_aux, px, 0);
  float zb = floor(aux.r * 255.0 + 0.5);
  vec4 t = textureLod(u_tex, uv, 0.0);
  vec3 c;
  if (u_view == 1) c = alb.rgb;
  else if (u_view == 2) c = zb < 0.5 ? vec3(0.4, 0.0, 0.4) : vec3(1.0 - aux.r);                 // near = white
  else if (u_view == 3) c = t.g > 0.998 ? vec3(128.0 / 255.0, 128.0 / 255.0, 0.5) : vec3(aux.b, aux.a, 0.5);     // flat = grey, and so is a mark lit as one (batch.glsl.js)
  else if (u_view == 4) c = alb.rgb * min(aux.g * 4.0, 1.0) + vec3(aux.g > 0.0 ? 0.0 : 0.02);
  else if (u_view == 5) c = mix(alb.rgb * 0.2, vec3(1.0), alb.a);                               // occluders white
  else if (u_view == 6) c = mix(tone(t.rgb * u_gain), vec3(0.10, 0.16, 0.36), t.a * 0.7);       // occluders blue
  else if (u_view == 7) c = vec3(t.r);                                                          // sun visibility (shadow × cookie)
  else if (u_view == 13) c = vec3(t.g);                                                         // the shadow term alone
  else if (u_view == 14) {
    float id = floor(t.r * 255.0 + 0.5);
    c = zb < 0.5 ? vec3(0.0) : id < 0.5 ? vec3(0.12) : 0.55 + 0.45 * cos(6.2831853 * (id * 0.381966 + vec3(0.0, 0.33, 0.67)));
  }
  else if (u_view == 15) c = zb < 0.5 ? vec3(0.4, 0.0, 0.4) : vec3(t.g > 0.998 ? 1.0 : 1.0 - t.g);
  else if (u_view == 16) {
    int id = int(t.r * 255.0 + 0.5) & 63;
    c = id == 0 ? vec3(0.12) : 0.55 + 0.45 * cos(6.2831853 * (float(id) * 0.381966 + vec3(0.0, 0.33, 0.67)));
  }
  else if (u_view == 8) c = tone(t.rgb * u_gain);
  else if (u_view == 9) c = tone(t.rgb * u_gain);
  else if (u_view == 11) {
    // the light view: light × u_gain (the renderer passes 0.5: light 2 = white); ABOVE white a diagonal hatch whose
    // density is the stop: 1 line in 4 for light 2–4, 2 in 4 for 4–8, 3 in 4 for 8 and more. A pool brighter than 2
    // shows its shape as hatch bands instead of a flat white floor.
    vec3 x = max(t.rgb * u_gain, vec3(0.0));
    c = linearToSrgb(min(x, vec3(1.0)));
    float m = max(max(x.r, x.g), x.b);
    if (m >= 1.0) {
      float k = min(floor(log2(m)), 2.0);
      if (float((px.x + px.y) & 3) <= k) c *= 0.72;
    }
  }
  else if (u_view == 12) {
    // 'lightstops': light in STOPS, never clips. Every doubling is one equal step of grey (u_lview.y stops from black to
    // white, white at light 2^u_lview.z), hue kept: light 1 ≈ 0.67, 2 ≈ 0.78, 4 ≈ 0.89, 8 = white, 1/8 ≈ 0.33.
    vec3 x = max(t.rgb, vec3(0.0));
    float m = max(max(x.r, x.g), x.b);
    float v = clamp((log2(max(luma(x), 1.0e-6)) - u_lview.z) / u_lview.y + 1.0, 0.0, 1.0);
    c = m > 1.0e-6 ? v * linearToSrgb(x / m) : vec3(0.0);     // the hue as the eye reads it (sRGB), value in stops
  }
  else c = linearToSrgb(clamp(t.rgb * u_gain, 0.0, 1.0));
  o = vec4(c, float(scrollClass(zb)) / 255.0);
}
`;
