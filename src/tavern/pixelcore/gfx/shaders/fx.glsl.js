// @ts-check
// FX pass shaders: blended world-space primitives drawn into hdr after the composite.
// Premultiplied output with blendFunc(ONE, ONE_MINUS_SRC_ALPHA): 'alpha' sprites write
// (rgb·a, a), 'add' sprites write (rgb·a, 0) — both blend modes in one ordered draw call.
//
// VEIL (types 6 / 7): a soft volume (mist, steam, smoke, dust, a light curtain) as a DENSITY field = shape falloff ×
// 3-octave value noise sampled in the px's LAYER position (world px − camI + floor(camF · parallax)), resolved to a
// few FLAT levels whose seams are an ordered dither in that same layer position — so it reads soft, survives the
// palette snap as a few clean steps, and never crawls when the camera moves. An optional lit side (density
// gradient toward a light direction) brightens the edge that faces the light by `shade`.
// HEM (a veil whose |g5.y| ≥ 2): the sheet is a curtain: one edge (the lower; the upper when g5.y < 0) is sharp, waves with
// a slow noise of the same drift and shines for 2 px; the density falls off from it across the sheet, in uneven rays.
// PATH (type 14): the same curtain standing on a piece of a line: columns between its two ends (left end in, right end out,
// so pieces share no px), the noise read at the px ALONG the sheet. Where many of those fall into one column the finer
// octaves fade out. Streaks (g2.w = grain + 4 · streaks in 1/63) dim the body by the noise in place of carving it.
// STREAK (type 8): a broken reflection streak (down by default; g1.x = 1 right, 2 up, 3 left) — rows (rowH px) of a dash that narrows and breaks up with
// distance from its root; each row's on/off, width and x jitter come from hash(row, seed, phase), so a new phase
// (a whole number: a step of the shimmer) redraws the breaks without moving the streak.
// SHIMMER (type 10): reads the frame copy (u_scene) at the px shifted sideways by whole px; rows (and cells along
// them) anchored to a layer, the shift a periodic function of phase, fading to 0 at the rect's rim.
// MIRROR (type 12): reads the frame copy (u_scene): a px d rows under the waterline shows the frame row
// srcY − 1 − floor(d · stretch), rows (row px) shifted sideways by a hash(row, phase, seed) jitter growing with d and a
// share of rows dropping out (gap · d / height); only source px whose depth lies in the source band are copied (the
// water px is left as it is elsewhere). The copied colour is multiplied by the tint × gain and blended by alpha.
// The mirror line may run along x (axis 'y', the default: a floor, a liquid) or along y (axis 'x': a pane, a polished
// wall); the rect lies on either side of it and shows what stands on the other. dx = a whole-px shift along the line
// (a displacement field's answer for these rows), fade = share of the alpha lost at the far edge, smear = px the
// copy is held over along the line at the far edge (a rough surface smears before it breaks).
// ON MATERIAL (flags.z bit 1; fx.style({ onMat: true })): any primitive lands only on px whose material row has
// reflect > 0 (gMat + the material table), its alpha × reflect.
// CAUSTIC (type 11): the borders of a cellular field (F2 − F1 < width) whose points circle with phase, knots where three
// cells meet, broken by a coarse noise; fades drop whole stretches of line (sparser), never dim them.
// REFRACT (type 13): reads the frame copy (u_scene) at the px moved by a whole (dx, dy), rows held inside the rect; only
// where both the px and what it shows lie in the play band, so a layer behind it stays rigid.
// LIT behind the play plane: a mark whose z lies there takes the CONSTANT light of its depth (farLight: what the composite
// gives a flat, unshaded px of that depth), never the sun / GI textures, which follow the camera.
// FX_HELD (a second build of both shaders, used in a frame that holds a mark to a ramp or thins an area; passes/fx.js):
// the spare bits of a record carry the ramp id, the thin level, the class and the dither anchor of the mark's own layer.
// Thinned areas drop px by ordered8() in layer px, and a second output writes the RAMP TAG (RG8) the grade reads:
//   R = ramp id (0 = none) + 64 when the mark lies behind the play plane
//   G = anchor x & 3 | (anchor y & 3) << 2 | (8 | scroll class) << 4 (0 there = the class of the px behind)
// A mark with a ramp replaces the tag. One without a ramp clears it where it covers at least half (written alpha ≥ 0.5)
// and leaves it elsewhere (light added on top, thin films): the blend state does both, src alpha 1 or 0.
// While a SURFACE of the frame keeps to a ramp (u_cover = 1; gfx/material.js) every mark is drawn by this build, so that the
// grade knows what stands before it: R = 0, G = 255 where a mark without a ramp covers at least half. There a mark that writes
// whole px counts by what it hides: 'mix' by its strength, SHIMMER and REFRACT (the same picture, moved a few px) not at all.
// BLEND 'mix' (flags.y = 2): the hue-safe air mix (paint/air.js mixAir) of the colour over the frame copy, opaque.
// g5 (every type): x = receiver band zNear·256 + zFar in depth bytes (0 = off: drawn on any px), y = veil core (solid
// body share, 0 … 1; with a hem ± (2 · (px + 256 · shine in 1/16) + core)), z = 1 − absorb (alpha blend: the written alpha is a·absorb, so the scene behind is dimmed less than the
// colour is added: light-scattering air), w = veil noise turn (radians); mirror and
// streak: how many steps their phase runs before it comes round (0 = a whole phase, one throw for all breaks at once).

import { HEADER, SRGB, THIN_LINE, BAYER, ORDERED8, NOISE } from './common.glsl.js';

export const FX_GLOW = 0;   // g0 = cx, cy, radius, falloff
export const FX_RECT = 1;   // g0 = x0, y0, x1, y1
export const FX_LINE = 2;   // g0 = ax, ay, bx, by   g1.x = radius (0 → 1 px thin line)
export const FX_DISC = 3;   // g0 = cx, cy, r
export const FX_TRI = 4;    // g0 = ax, ay, bx, by   g1.zw = cx, cy — rasterised by the GPU (pixel-centre rule, no seams)
export const FX_RING = 5;   // g0 = cx, cy, r (x radius), width   g1.z = ry / rx
export const FX_VEIL = 6;   // g0 = cx, cy, rx, ry   g1 = light angle, gain, noise offset x, y
                            // g2 = cell x, cell y, levels + 16 · wrap (cells), grain
                            // g3 = edge, parallax, shade, dither
export const FX_VEIL_RECT = 7;   // the same with a box falloff (g0 = centre, half sizes); both: g4.x = how far they part
export const FX_PLUME = 9;  // a veil along a bent, tapered axis: g0 = base x, y, top x, y   g4 = r0, r1, bend, fade
export const FX_VEIL_PATH = 14;  // one piece of a sheet that stands on a line: g0 = x0, y0, x1, y1 (the line)   g1.x, g3.z = strength at its ends
                                 // g4 = reach at its ends (< 0 hangs), px along the sheet at its ends   g5.w = how far the soft end of
                                 // the sheet lies behind each (0..1 in 1/4095, the second × 4096; 0: no soft end near)
export const FX_STREAK = 8; // g0 = x, y (root, top centre), len, half width   g1.z = seed, g1.w = phase
                            // g2 = gap, jitter, taper, row height + 0.99 · from
export const FX_SHIMMER = 10;   // g0 = x0, y0, x1, y1   g1 = amp, gain, phase, seed   g2 = row, cell, edge, parallax
export const FX_CAUSTIC = 11;   // g0 = x0, y0, x1, y1   g1 = line px, gain, phase, seed   g2 = cell x, cell y, grain, edge
                                // g3 = fade top, fade bottom, parallax
export const FX_MIRROR = 12;    // g0 = x0, y0, x1, y1   g1 = line (world row; column with axis x), gain, phase, seed   g2 = row, jitter, gap, stretch
                                // g3 = source band zNear byte, zFar byte (0, 0 = any px that holds something), axis (0 y, 1 x), dx
                                // g4 = fade, smear px, depth px (0 = the rect's), run px (0 = whole rows) + the px they are counted from / 4096
export const FX_REFRACT = 13;   // g0 = x0, y0, x1, y1 (whole px)   g1 = dx, -, dy (whole px)
// g5 (all): receiver band packed, veil core, 1 − absorb, veil noise turn
// FX_HELD records: flags.x = type | class nibble << 4 · flags.y = blend | ramp id << 2 · flags.z = lit, on material |
// thin level (1 … 63 of 64) << 2 · g5.x = receiver band + 65536 · (anchor x & 7 | (anchor y & 7) << 3)

/** partings of the veils in one frame (FxBatch.part) */
export const PART_MAX = 24;
/** sets of tones the veils of one frame may use (veilStyle tones), and tones in a set */
export const TONE_SETS = 16, TONES = 4;

export const FX_VS = /* glsl */`#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 a_g0;
layout(location = 1) in vec4 a_g1;       // x: line radius, y: gain
layout(location = 2) in vec4 a_color;    // sRGB rgb + alpha
layout(location = 3) in uvec4 a_flags;   // type, blend (0 alpha, 1 add), lit (bit 0) + on material (bit 1), z byte (0 = no depth test)
layout(location = 4) in vec4 a_g2;
layout(location = 5) in vec4 a_g3;
layout(location = 6) in vec4 a_g4;
layout(location = 7) in vec4 a_g5;
uniform vec2 u_origin;
uniform vec2 u_bufSize;
#ifdef FX_HELD
flat out ivec4 v_held;       // ramp id, thin level, layer anchor (x | y << 3, mod 8), class nibble | 16 = behind the play plane
#endif
flat out vec4 v_g0;
flat out vec4 v_g1;
flat out vec4 v_g2;
flat out vec4 v_g3;
flat out vec4 v_g4;
flat out vec4 v_g5;
flat out vec4 v_color;
flat out ivec4 v_flags;
void main() {
  ivec4 fl = ivec4(a_flags);
  vec4 g5 = a_g5;
#ifdef FX_HELD
  int anchor = int(floor(g5.x / 65536.0));
  v_held = ivec4(fl.y >> 2, fl.z >> 2, anchor, (fl.x >> 4) | (float(fl.w) / 255.0 > Z_BEHIND ? 16 : 0));
  fl = ivec4(fl.x & 15, fl.y & 3, fl.z & 3, fl.w);
  g5.x -= float(anchor) * 65536.0;
#endif
  int type = fl.x;
  vec2 c = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 s = c * 2.0 - 1.0;
  vec4 g0 = a_g0;
  vec2 pos;
  if (type == 1 || (type >= 10 && type != 14)) {
    g0 -= u_origin.xyxy;
    pos = mix(g0.xy - 0.5, g0.zw + 0.5, c);
  } else if (type == 2) {
    g0 -= u_origin.xyxy;
    vec2 d = g0.zw - g0.xy;
    float len = length(d);
    vec2 t = len > 1e-5 ? d / len : vec2(1.0, 0.0);
    vec2 n = vec2(-t.y, t.x);
    float r = max(a_g1.x, 0.5) + 1.5;
    pos = mix(g0.xy - t * r, g0.zw + t * r, c.x) + n * (r * s.y);
  } else if (type == 4) {
    g0 -= u_origin.xyxy;
    vec2 cc = a_g1.zw - u_origin;
    pos = gl_VertexID == 0 ? g0.xy : gl_VertexID == 1 ? g0.zw : cc;
  } else if (type == 5) {
    g0.xy -= u_origin;
    pos = g0.xy + (g0.z * vec2(1.0, max(a_g1.z, 1e-3)) + 1.0) * s;
  } else if (type == 14) {
    g0 -= u_origin.xyxy;
    vec4 yy = vec4(g0.y, g0.w, g0.y - a_g4.x, g0.w - a_g4.y);
    pos = vec2(mix(min(g0.x, g0.z), max(g0.x, g0.z), c.x),
               mix(min(min(yy.x, yy.y), min(yy.z, yy.w)), max(max(yy.x, yy.y), max(yy.z, yy.w)), c.y)) + s;
  } else if (type == 6 || type == 7) {
    g0.xy -= u_origin;
    pos = g0.xy + (g0.zw + 1.0) * s;
    if (a_g4.w >= 2048.0) {                              // over a ground line: g0.yw = its rows, g4.yz = the level of the mist
      g0.w -= u_origin.y;
      pos.y = s.y < 0.0 ? min(a_g4.y, a_g4.z) - u_origin.y - 4.0 * mod(a_g4.w, 1024.0) : max(g0.y, g0.w) + 1.0;
    } else if (a_g4.w > 0.0 && s.y < 0.0) pos.y -= 4.0 * mod(a_g4.w, 1024.0);   // what stands on its far edge
  } else if (type == 9) {
    g0 -= u_origin.xyxy;
    float R = max(a_g4.x, a_g4.y) + abs(a_g4.z) + 1.0;
    pos = mix(min(g0.xy, g0.zw) - R, max(g0.xy, g0.zw) + R, c);
  } else if (type == 8) {
    g0.xy -= u_origin;
    float hw = g0.w + a_g2.y * 1.3 + 1.0;
    int sd = int(a_g1.x + 0.5);                          // the way it runs: 0 down, 1 right, 2 up, 3 left
    if (sd == 1) pos = vec2(mix(g0.x - 1.0, g0.x + g0.z + 1.0, c.x), g0.y + hw * s.y);
    else if (sd == 2) pos = vec2(g0.x + hw * s.x, mix(g0.y - g0.z - 1.0, g0.y + 1.0, c.y));
    else if (sd == 3) pos = vec2(mix(g0.x - g0.z - 1.0, g0.x + 1.0, c.x), g0.y + hw * s.y);
    else pos = vec2(g0.x + hw * s.x, mix(g0.y - 1.0, g0.y + g0.z + 1.0, c.y));
  } else {
    g0.xy -= u_origin;
    pos = g0.xy + (g0.z + 1.0) * s;
  }
  v_g0 = g0;
  v_g1 = a_g1;
  v_g2 = a_g2;
  v_g3 = a_g3;
  v_g4 = a_g4;
  v_g5 = g5;
  v_color = a_color;
  v_flags = fl;
  gl_Position = vec4(pos / u_bufSize * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FX_FS = /* glsl */`${HEADER}
${SRGB}
${THIN_LINE}
${BAYER}
${ORDERED8}
${NOISE}
#ifdef FX_HELD
flat in ivec4 v_held;
#endif
flat in vec4 v_g0;
flat in vec4 v_g1;
flat in vec4 v_g2;
flat in vec4 v_g3;
flat in vec4 v_g4;
flat in vec4 v_g5;
flat in vec4 v_color;
flat in ivec4 v_flags;
uniform sampler2D u_aux;
uniform sampler2D u_mat;      // gMat: r = material id
uniform sampler2D u_matTab;   // the material table (a = reflect)
uniform sampler2D u_sun;
uniform sampler2D u_giTex;
uniform vec2 u_invBuf;
uniform vec3 u_ambient;
uniform vec3 u_sunColor;
uniform vec4 u_gi;          // x = GI intensity
uniform float u_giRange;    // > 0: u_giTex is RGBA8 sqrt-encoded (rgb·rgb·range)
uniform sampler2D u_darkMap; // the composite's darkness map (world space; see composite.glsl.js DARKNESS)
uniform vec4 u_darkRect;    // xy = world px of the map's top-left, zw = 1 / map size in px
uniform vec4 u_dark;        // x = env.dark, y = darkAmbient, w = 1 when a map is on
uniform vec3 u_farNear;     // the light behind the play plane (constant per depth, renderer E.far*): ambient near …
uniform vec3 u_farFar;      // … and far,
uniform vec4 u_farBand[3];  // ambient.bg1 / bg2 / bg3, a = 1 when set,
uniform vec3 u_farKey;      // the key on a flat px,
uniform vec4 u_farGi;       // the constant GI, a = how fast it falls off behind the wall
uniform vec2 u_origin;      // world px of buffer px (0, 0) (shared with the vertex shader)
uniform vec2 u_camF;        // the frame's float camera (layer anchoring: floor(camF · parallax), as the G-buffer does)
uniform float u_floorZ;     // env.lights.floor: depth byte of the floor
uniform vec4 u_tones[${TONE_SETS * TONES}];   // veilStyle tones, a set after the other: sRGB, a = tones in the set
uniform int u_partN;        // FxBatch.part(): places the veils give way,
uniform vec4 u_part[${PART_MAX}];    // centre (buffer px) and 1 / radii,
uniform float u_partK[${PART_MAX}];  // how far each is open
uniform sampler2D u_scene;  // the frame before this pass (blend 'mix', shimmer, refract); a 1×1 stand-in when nothing reads it
#ifdef FX_HELD
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 o_tag;   // the ramp tag (see the header)
uniform int u_cover;                   // 1 = a surface of the frame keeps to a ramp: say which px a mark covers
float g_share = -1.0;                  // what a mark that writes whole px (blend 'mix', SHIMMER, REFRACT) hides of one
#else
out vec4 o;
#endif
float g_cover = 1.0;        // the mark's own alpha at this px

// linear rgb ↔ Oklab (blend 'mix'). The matrices are Björn Ottosson's Oklab (published as public domain / MIT).
vec3 toOklab(vec3 c) {
  c = max(c, vec3(0.0));
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  l = pow(l, 1.0 / 3.0); m = pow(m, 1.0 / 3.0); s = pow(s, 1.0 / 3.0);
  return vec3(0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
              1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
              0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
}
vec3 fromOklab(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return max(vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                  -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                  -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s), vec3(0.0));
}
// caustic: F2 − F1 and F3 − F1 of a cellular field whose feature points circle (radius 0.3 cell) with phase; causticAt
// samples it at layer px lp (warped by a coarse noise so the net is organic)
vec2 causticF(vec2 u, float phase, int seed) {
  vec2 i = floor(u);
  float f1 = 9.0, f2 = 9.0, f3 = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = ivec2(i) + ivec2(x, y);
    float h1 = hash21(c + ivec2(seed * 31, 0)), h2 = hash21(c + ivec2(0, seed * 31 + 7919));
    float ang = 6.2831853 * (phase + h1);
    vec2 q = vec2(c) + 0.5 + 0.22 * vec2(h1 - 0.5, h2 - 0.5) + 0.3 * vec2(cos(ang), sin(ang + 6.2831853 * h2));
    float d = length(q - u);
    if (d < f1) { f3 = f2; f2 = f1; f1 = d; } else if (d < f2) { f3 = f2; f2 = d; } else if (d < f3) f3 = d;
  }
  return vec2(f2 - f1, f3 - f1);
}

// value noise whose lattice repeats every w cells in x and y (w = 0: no repeat) — a drift of w cells is seamless
float vnoiseW(vec2 p, float w) {
  vec2 i = floor(p), f = p - i, j = i + 1.0;
  f = f * f * (3.0 - 2.0 * f);
  if (w > 0.5) { i -= w * floor(i / w); j -= w * floor(j / w); }   // float mod: defined for negative cells too
  ivec2 i0 = ivec2(i), i1 = ivec2(j);
  float a = hash21(i0), b = hash21(ivec2(i1.x, i0.y)), c = hash21(ivec2(i0.x, i1.y)), d = hash21(i1);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec2 causticAt(vec2 lp, vec2 cell, float phase, int seed) {
  vec2 u = lp / cell;
  u += (vec2(vnoiseW(lp / (cell * 2.7), 0.0), vnoiseW(lp / (cell * 2.7) + 19.7, 0.0)) - 0.5) * 0.7;
  return causticF(u, phase, seed);
}
// the light of a lit mark at depth z behind the play plane
vec3 farLight(float z) {
  int li = z < Z_BG_SPLIT1 ? 0 : z < Z_BG_SPLIT2 ? 1 : 2;
  vec3 L = z > Z_BG_START && u_farBand[li].a > 0.5 ? u_farBand[li].rgb : mix(u_farNear, u_farFar, clamp((z - Z_FRONT) / (Z_FAR - Z_FRONT), 0.0, 1.0));
  return L + u_farKey + u_farGi.rgb * exp((Z_WALL - z) * u_farGi.a);
}
// world px of buffer px → the px of a layer with parallax par (the layer's own position: rigid under camera moves)
vec2 layerPx(vec2 p, float par) {
  vec2 w = u_origin + floor(p);
  return w - (u_origin + 1.0) + floor(u_camF * par);
}
// the hem: px it waves by (0 = none), shine, which edge (1 the lower), core
vec4 veilHem() {
  float h = abs(v_g5.y);
  if (h < 2.0) return vec4(0.0, 0.0, 1.0, v_g5.y);
  float core = mod(h, 2.0), code = (h - core) * 0.5, px = mod(code, 256.0);
  return vec4(px, (code - px) / 4096.0, sign(v_g5.y), core);
}
// g2.z = levels + 16 · (wrap + 1024 · tone set)
float veilWrap() { return mod(floor(v_g2.z / 16.0), 1024.0); }
// the style's grain and streaks (packed in g2.w)
float veilGrain() { return v_g2.w < 4.0 ? v_g2.w : mod(v_g2.w, 4.0); }
float veilStreaks() { return v_g2.w < 4.0 ? 0.0 : floor(v_g2.w / 4.0) / 63.0; }
float g_hem = 1.0e6;        // px from the hem line at the last px veilShape() was asked about (a curtain's own px only)
// how much of a curtain is left t px from its edge: the edge lifted by a slow noise, rays of uneven height above it.
// d = px of the sheet from the edge at rest, H = its height, x = the drifting layer px along it
float curtain(float d, float H, float x, float wavePx) {
  float w = veilWrap(), cx = max(v_g2.x, 1.0), k = w > 0.5 ? max(2.0, floor(w / 8.0 + 0.5)) : 0.0, u = x / (k > 0.0 ? w * cx / k : 8.0 * cx);
  float t = d - wavePx * (0.7 * vnoiseW(vec2(u, 3.5), k) + 0.3 * vnoiseW(vec2(u * 3.0, 7.5), k * 3.0));
  g_hem = t;
  if (t < 0.0) return 0.0;
  float fall = 1.0 - min(t / max(H * (0.45 + 0.55 * vnoiseW(vec2(u * 2.0, 11.5), k * 2.0)), 1.0), 1.0);
  // folds: the grain leaves stretches of the sheet, hem and all, faint or dark
  return fall * (0.4 + 0.6 * fall) * clamp((vnoiseW(vec2(u, 15.5), k) - 0.32 * veilGrain()) / 0.3 + 0.15, 0.0, 1.0);
}
// veil shape: 1 inside … 0 outside, edge (share of the radius) wide; fade = thinning along a plume (0 elsewhere)
float veilShape(vec2 p, vec2 lp, out float along) {
  along = 0.0;
  if (v_flags.x == 7 && v_g4.w >= 2048.0) return abs(p.x - v_g0.x) < v_g0.z ? 1.0 : 0.0;      // a piece of a ground line
  float e;
  vec4 hem = veilHem();
  if (hem.x > 0.0) {
    float d, H, side;
    if (v_flags.x == 9) {
      vec2 a = v_g0.xy, ax = v_g0.zw - a, nrm = vec2(-ax.y, ax.x);
      float l2 = max(dot(ax, ax), 1e-4), len = sqrt(l2);
      nrm /= len;
      vec2 q = p - a;
      float s = dot(q, ax) / l2, sc = clamp(s, 0.0, 1.0), r = max(mix(v_g4.x, v_g4.y, sc), 0.5);
      float n = (dot(q, nrm) - v_g4.z * sc * sc) * (nrm.y < 0.0 ? -1.0 : 1.0) * hem.z;
      d = r - n; H = 2.0 * r;
      side = min(s, 1.0 - s) * len / max(v_g3.x * r, 1e-3);
      along = sc * v_g4.w;
    } else {
      vec2 c = p - v_g0.xy;
      float hy = v_flags.x == 7 ? v_g0.w : v_g0.w * sqrt(max(1.0 - c.x * c.x / max(v_g0.z * v_g0.z, 1e-3), 0.0));
      d = hy - c.y * hem.z; H = 2.0 * hy;
      side = (v_g0.z - abs(c.x)) / max(v_g3.x * min(v_g0.z, v_g0.w), 1e-3);
    }
    if (side <= 0.0 || d < 0.0 || d > H) return 0.0;
    return min(side, 1.0) * curtain(d, H, lp.x + v_g1.z, hem.x);
  }
  if (v_flags.x == 9) {
    vec2 a = v_g0.xy, ax = v_g0.zw - a;
    float l2 = max(dot(ax, ax), 1e-4), len = sqrt(l2);
    vec2 q = p - a, nrm = vec2(-ax.y, ax.x) / len;
    float s = dot(q, ax) / l2, sc = clamp(s, 0.0, 1.0);
    float r = max(mix(v_g4.x, v_g4.y, sc), 0.5);
    float dp = abs(dot(q, nrm) - v_g4.z * sc * sc) / r;
    float da = s < 0.0 ? -s * len / max(v_g4.x, 0.5) : s > 1.0 ? (s - 1.0) * len / max(v_g4.y, 0.5) : 0.0;
    e = (1.0 - length(vec2(dp, da))) / max(v_g3.x, 1e-3);
    along = sc * v_g4.w;
  } else {
    if (v_flags.x == 7) {
      // box: a rim of the same thickness on every side (edge × the smaller half size), so a long bank fades only at
      // its ends, not across its whole length
      vec2 d = v_g0.zw - abs(p - v_g0.xy);
      e = min(d.x, d.y) / max(v_g3.x * min(v_g0.z, v_g0.w), 1e-3);
    } else {
      vec2 q = (p - v_g0.xy) / max(v_g0.zw, vec2(1e-3));
      e = (1.0 - length(q)) / max(v_g3.x, 1e-3);
    }
  }
  return clamp(e, 0.0, 1.0);
}
// a sheet that stands on a line, the piece over one run of columns: how dense it is at p, where its noise is read (px along the
// sheet, px up it), and how many px of the sheet one column covers
float pathShape(vec2 p, out vec2 at, out float run) {
  at = vec2(0.0); run = 1.0;
  float dx = v_g0.z - v_g0.x;
  if (p.x < min(v_g0.x, v_g0.z) || p.x >= max(v_g0.x, v_g0.z)) return 0.0;
  float f = clamp((p.x - v_g0.x) / dx, 0.0, 1.0), foot = mix(v_g0.y, v_g0.w, f), h = mix(v_g4.x, v_g4.y, f);
  float d = h < 0.0 ? p.y - foot : foot - p.y, H = abs(h);
  if (d < 0.0 || d > H) return 0.0;
  at = vec2(mix(v_g4.z, v_g4.w, f) + v_g1.z, v_g1.w - d);
  run = max(abs((v_g4.w - v_g4.z) / dx), 1e-3);
  float s = curtain(d, H, at.x, veilHem().x) * max(mix(v_g1.x, v_g3.z, f), 0.0), m = (v_g0.w - v_g0.y) / dx;
  if (v_g5.w > 0.5) { float b = floor(v_g5.w / 4096.0); s *= smoothstep(0.0, 1.0, mix(v_g5.w - b * 4096.0, b, f) / 4095.0); }   // toward a turn or an end
  if (v_g3.x > 0.0) s *= smoothstep(0.0, 1.0, g_hem / (v_g3.x * max(H, 1.0)));
  // the bright edge is as thick across a steep line as across a level one, and no longer than the line itself
  bool on = veilHem().y > 0.0 && (h < 0.0 ? p.y < max(v_g0.y, v_g0.w) + 2.0 : p.y > min(v_g0.y, v_g0.w) - 2.0);
  g_hem = on ? g_hem / sqrt(1.0 + m * m) : 1.0e6;
  return s;
}
// veil density at buffer px p / layer px lp — 0..1
float veilDensity(vec2 p, vec2 lp) {
  float along = 0.0, run = 0.0;
  bool path = v_flags.x == 14;
  vec2 at;
  float sh = path ? pathShape(p, at, run) : veilShape(p, lp, along);
  if (sh <= 0.0) return 0.0;
  if (v_flags.x != 9 && !path && v_g4.x > 0.0) {
    float keep = 1.0;
    for (int i = 0; i < ${PART_MAX}; i++) {
      if (i >= u_partN) break;
      vec2 q = (p - u_part[i].xy) * u_part[i].zw;
      float d = dot(q, q);
      if (d < 1.0) keep *= 1.0 - v_g4.x * u_partK[i] * smoothstep(0.0, 0.7, 1.0 - d);
    }
    sh = min(sh, 1.0) * keep;                          // (the noise below breaks the new rim like the veil's own)
    if (sh <= 0.0) return 0.0;
  }
  vec2 u = path ? at : lp + v_g1.zw;
  float w = veilWrap();
  if (v_g5.w != 0.0 && !path) { float cs = cos(v_g5.w), sn = sin(v_g5.w); u = vec2(cs * u.x - sn * u.y, sn * u.x + cs * u.y); w = 0.0; }
  u /= max(v_g2.xy, vec2(1.0));
  vec3 n3 = vec3(vnoiseW(u, w), vnoiseW(u * 2.0 + 17.3, w * 2.0), vnoiseW(u * 4.0 + 41.7, w * 4.0));
  float n;
  if (path) {                                        // an octave finer than two columns goes: it would flicker as the sheet turns
    vec3 px = max(v_g2.x, 1.0) / run * vec3(1.0, 0.5, 0.25);
    n = 0.5 + dot((n3 - 0.5) * smoothstep(vec3(0.8), vec3(2.0), px), vec3(0.55, 0.3, 0.15));
  } else n = n3.x * 0.55 + n3.y * 0.3 + n3.z * 0.15;
  n = smoothstep(0.22, 0.78, n);                     // full contrast: the noise really carves
  float g = veilGrain(), st = veilStreaks();
  if (st > 0.0) sh *= (1.0 - 0.88 * st * (1.0 - n)) * (1.0 + 0.3 * st);   // streaks: lighter and darker, never a hole
  // grain 0: the shape alone; 1: noise carves holes in the body and breaks the rim
  float dn = clamp(sh * (1.0 + 0.5 * g) - g * (1.0 - n) * 0.9 - along, 0.0, 1.0);
  // core: a solid body inside the rim (full where sh = 1); its border (sh ≈ 0.4–0.85) wobbles with the noise, never a
  // ruled inset line
  float core = veilHem().w;
  if (core > 0.0) dn = max(dn, core * clamp((sh - 0.62 + 0.45 * (n - 0.5)) / 0.12, 0.0, 1.0) * (1.0 - along));
  return dn;
}

// A VEIL THAT LIES ON THE GROUND (veilStyle low, ground: g4.w = low + 1024 · kind, g4.yz), at buffer px p / layer px lp.
// On a floor seen from above one looks DOWN through it: from the px at p, h px over its foot, up to the eye, past what stands
// over the floor in front of it, a row lower for every px of height and ever thinner. Three samples of that way, each a third
// of all there is. From the side the way is level, and what counts is the height over the mist's own ground
float lyingDensity(vec2 p, vec2 lp) {
  float low = mod(v_g4.w, 1024.0), h;
  if (v_g4.w >= 2048.0) {
    float f = (p.x - v_g0.x + v_g0.z) / (2.0 * v_g0.z);
    if (p.y > mix(v_g0.y, v_g0.w, f)) return 0.0;
    h = mix(v_g4.y, v_g4.z, f) - u_origin.y - p.y;
    return exp(-max(h, 0.0) / low) * veilDensity(p, lp);
  }
  float zb = floor(texelFetch(u_aux, ivec2(p), 0).r * 255.0 + 0.5);
  h = max(v_g4.w >= 1024.0 ? v_g4.y - v_g4.z * zb - u_origin.y - p.y : (v_g4.y > 0.5 ? v_g4.y : u_floorZ) - zb, 0.0);
  float left = exp(-h / low), sum = 0.0;
  if (left < 0.02) return 0.0;
  for (int i = 0; i < 3; i++) {
    vec2 d = vec2(0.0, h + low * (i == 0 ? 0.18 : i == 1 ? 0.69 : 1.79));
    sum += veilDensity(p + d, lp + d);
  }
  return left * sum / 3.0;
}

#ifdef FX_HELD
void shade() {
#else
void main() {
#endif
  vec2 p = gl_FragCoord.xy;
  int type = v_flags.x;
  float a = v_color.a, on = 1.0;
  if ((v_flags.z & 2) != 0) {
    // on material: only where the px's material reflects, by its reflect share
    int mid = int(texelFetch(u_mat, ivec2(p), 0).r * 255.0 + 0.5);
    on = mid > 0 ? texelFetch(u_matTab, ivec2(mid, 0), 0).a : 0.0;
    if (on <= 0.0) discard;
  }
  float shadeMul = 1.0;
  vec3 ink = v_color.rgb;
  if (type == 10) {
    // SHIMMER: whole-px sideways shift of the frame, rows anchored to the layer
    if (p.x < v_g0.x || p.y < v_g0.y || p.x >= v_g0.z || p.y >= v_g0.w) discard;
    vec2 lp = layerPx(p, v_g2.w);
    float rowH = max(v_g2.x, 1.0);
    int row = int(floor(lp.y / rowH)), sd = int(v_g1.w);
    float h0 = hash21(ivec2(row, sd + 3));
    float seg = v_g2.y > 0.5 ? floor((lp.x + h0 * v_g2.y) / v_g2.y) : 0.0;
    float h1 = hash21(ivec2(row, int(seg) * 13 + sd)), h2 = hash21(ivec2(int(seg) * 7 + sd, row + 911));
    float w = 0.65 * sin(6.2831853 * (v_g1.z + h1)) + 0.35 * sin(6.2831853 * (2.0 * v_g1.z + h2));
    vec2 hs = (v_g0.zw - v_g0.xy) * 0.5;
    vec2 dd = hs - abs(p - (v_g0.xy + hs));
    float rim = clamp(min(dd.x, dd.y) / max(v_g2.z * min(hs.x, hs.y), 1e-3), 0.0, 1.0);
    float dx = floor(v_g1.x * rim * w + 0.5);
    if (abs(dx) < 0.5) discard;
    ivec2 px = ivec2(p), src = px + ivec2(int(dx), 0);
    ivec2 bs = textureSize(u_scene, 0);
    if (src.x < 0 || src.x >= bs.x) discard;
    if (v_flags.w > 0) {
      float zb = floor(texelFetch(u_aux, px, 0).r * 255.0 + 0.5), zs = floor(texelFetch(u_aux, src, 0).r * 255.0 + 0.5);
      if ((zb > 0.5 && zb < float(v_flags.w) - 0.5) || (zs > 0.5 && zs < float(v_flags.w) - 0.5)) discard;
    }
    o = vec4(texelFetch(u_scene, src, 0).rgb, 1.0) * on;
#ifdef FX_HELD
    g_share = 0.0;
#endif
    return;
  }
  if (type == 13) {
    // REFRACT: the frame moved by whole px. Rows stay inside the rect (nothing above the waterline or under the floor is
    // pulled in); both px must lie on the play plane, no nearer than the style's z, and inside its receiver band
    if (p.x < v_g0.x || p.y < v_g0.y || p.x >= v_g0.z || p.y >= v_g0.w) discard;
    ivec2 px = ivec2(p), bs = textureSize(u_scene, 0);
    ivec2 src = ivec2(px.x - int(v_g1.x), clamp(px.y - int(v_g1.z), int(v_g0.y), int(v_g0.w) - 1));
    if (src.x < 0 || src.y < 0 || src.x >= bs.x || src.y >= bs.y) discard;
    vec2 zz = floor(vec2(texelFetch(u_aux, px, 0).r, texelFetch(u_aux, src, 0).r) * 255.0 + 0.5);
    float lo = max(PLAY_Z_MIN * 255.0, float(v_flags.w)) - 0.5, hi = Z_BEHIND * 255.0;
    if (v_g5.x > 0.5) {
      float zn = floor(v_g5.x / 256.0);
      lo = max(lo, zn - 0.5); hi = min(hi, v_g5.x - zn * 256.0 + 0.5);
    }
    if (min(zz.x, zz.y) < lo || max(zz.x, zz.y) > hi) discard;
    o = vec4(texelFetch(u_scene, src, 0).rgb, 1.0) * on;
#ifdef FX_HELD
    g_share = 0.0;
#endif
    return;
  }
  vec3 mirrorC = vec3(1.0);
  if (type == 12) {
    // MIRROR: the frame above the waterline, flipped into the band below it, broken into rows
    if (p.x < v_g0.x || p.y < v_g0.y || p.x >= v_g0.z || p.y >= v_g0.w) discard;
    // q = (along the line, across it): the line runs along x (axis y) or along y (axis x)
    bool ax = v_g3.z > 0.5;
    vec2 q = ax ? p.yx : p.xy;
    vec2 lo = ax ? v_g0.yx : v_g0.xy, hi2 = ax ? v_g0.wz : v_g0.zw;
    float wl = floor(v_g1.x + 0.5) - (ax ? u_origin.x : u_origin.y);   // the mirror line in buffer rows (columns)
    // the rect lies past the line (below a floor line, right of a pane's edge) or wholly before it: it shows the other
    // side. A rect that STRADDLES the line counts as past it (its rows before the line draw nothing)
    bool past = hi2.y > wl;
    float d = past ? floor(q.y) - wl : wl - 1.0 - floor(q.y);
    if (d < 0.0) discard;
    float rowH = max(v_g2.x, 1.0), row = floor(d / rowH);
    float t = clamp(d / max(v_g4.z > 0.5 ? v_g4.z : past ? hi2.y - max(lo.y, wl) : min(hi2.y, wl) - lo.y, 1.0), 0.0, 1.0);
    // which throw of the breaks this is: one for all (a whole phase), or (g5.w = n) for each break its own, 0 .. n round and round
    ivec2 key = ivec2(int(row), int(v_g1.w) + 5003);
    if (v_g5.w < 0.5) key.x += int(floor(v_g1.z)) * 7919;
    float runL = floor(v_g4.w);
    ivec2 brk = key;
    if (runL > 0.5) {                                                  // breaks in runs along the line, each row's of its own length and start
      float at = floor(q.x) + (ax ? u_origin.y : u_origin.x) - floor(fract(v_g4.w) * 4096.0 + 0.5);
      int cell = int(floor((at + hash21(key + ivec2(0, 6133)) * runL) / max(runL * (0.5 + hash21(key + ivec2(0, 3301))), 1.0)));
      brk = key + ivec2(cell * 131 + 17, 0);
    }
    if (v_g5.w > 0.5) brk.x += int(mod(floor(v_g1.z + hash21(brk + ivec2(0, 4111))), v_g5.w)) * 7919;
    float h1 = hash21(brk + ivec2(0, runL > 0.5 ? 2203 : 0)), h2 = hash21(brk + ivec2(0, runL > 0.5 ? 9311 : 9187));
    if (h1 < v_g2.z * t) discard;                                      // dropped rows show the surface as it is
    float dx = floor((h2 * 2.0 - 1.0) * v_g2.y * (0.3 + 0.7 * t) + 0.5) + v_g3.w;
    float al = floor(q.x) + dx;
    if (v_g4.y > 1.5) { float sm = max(floor(v_g4.y * t + 0.5), 1.0); al = floor(al / sm) * sm + floor(sm * 0.5); }
    float off = floor(d * max(v_g2.w, 0.05));
    float ac = past ? wl - 1.0 - off : wl + off;
    ivec2 src = ax ? ivec2(int(ac), int(al)) : ivec2(int(al), int(ac));
    a *= 1.0 - clamp(v_g4.x, 0.0, 1.0) * t;
    ivec2 bs = textureSize(u_scene, 0);
    if (src.x < 0 || src.y < 0 || src.x >= bs.x || src.y >= bs.y) discard;
    float zs = floor(texelFetch(u_aux, src, 0).r * 255.0 + 0.5);
    if (zs < 0.5) discard;                                             // nothing there to reflect
    if (v_g3.x > 0.5 || v_g3.y > 0.5) { if (zs < v_g3.x - 0.5 || zs > v_g3.y + 0.5) discard; }
    mirrorC = texelFetch(u_scene, src, 0).rgb;
  } else if (type == 0) {
    float d = length(p - v_g0.xy) / max(v_g0.z, 1e-3);
    if (d >= 1.0) discard;
    a *= pow(1.0 - d, v_g0.w);
  } else if (type == 1) {
    if (p.x < v_g0.x || p.y < v_g0.y || p.x >= v_g0.z || p.y >= v_g0.w) discard;
  } else if (type == 2) {
    if (v_g1.x <= 0.0) {
      if (!thinLine(p, v_g0.xy, v_g0.zw, false)) discard;
    } else {
      vec2 pb = p + vec2(1.0 / 256.0, 1.0 / 512.0);
      vec2 ab = v_g0.zw - v_g0.xy, q = pb - v_g0.xy;
      float h = clamp(dot(q, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
      vec2 e = q - ab * h;
      if (dot(e, e) > v_g1.x * v_g1.x) discard;
    }
  } else if (type == 5) {
    vec2 q = p - v_g0.xy;
    q.y /= max(v_g1.z, 1e-3);
    float d2 = dot(q, q), ri = max(v_g0.z - v_g0.w, 0.0);
    if (d2 > v_g0.z * v_g0.z || (ri > 0.0 && d2 <= ri * ri)) discard;
  } else if (type == 3) {
    vec2 q = p - v_g0.xy;
    if (dot(q, q) > v_g0.z * v_g0.z) discard;
  } else if (type == 6 || type == 7 || type == 9 || type == 14) {
    vec2 lp = layerPx(p, v_g3.y);
    float levels = max(mod(v_g2.z, 16.0), 1.0);
    bool lies = type <= 7 && v_g4.w > 0.0;
    float dn = lies ? lyingDensity(p, lp) : veilDensity(p, lp);
    if (g_hem < 2.0) { dn = min(dn * 1.15, 1.0); shadeMul = 1.0 + veilHem().y; }   // (a curtain's bright edge)
    float th = bayer4(ivec2(lp)) - 0.5;
    float lv = clamp(floor(dn * levels + 0.5 + th * v_g3.w), 0.0, levels);
    if (lv < 0.5) discard;
    a *= lv / levels;
    int set = int(v_g2.z / 16384.0);
    if (set > 0) {                                                     // the tone of its own thickness, thin → dense
      float n = u_tones[(set - 1) * ${TONES}].a;
      ink = u_tones[(set - 1) * ${TONES} + int(floor((lv - 1.0) / max(levels - 1.0, 1.0) * (n - 1.0) + 0.5))].rgb;
    }
    if (v_g3.z != 0.0 && type != 14) {
      // lit side: the density falls toward the light → this px is on the edge that faces it
      vec2 L = vec2(cos(v_g1.x), sin(v_g1.x)) * max(2.0, min(v_g2.x, v_g2.y) * 0.35);
      float g = dn - (lies ? lyingDensity(p + L, lp + L) : veilDensity(p + L, lp + L));
      float side = clamp(floor(g * 4.0 + 0.5 + th * 0.6), -1.0, 1.0);
      shadeMul *= 1.0 + v_g3.z * side;
    }
  } else if (type == 8) {
    float rowH = max(floor(v_g2.w), 1.0), from = fract(v_g2.w) / 0.99;
    int sd = int(v_g1.x + 0.5);                          // 0 down, 1 right, 2 up, 3 left
    bool sideways = sd == 1 || sd == 3;
    float y = sd == 0 ? p.y - v_g0.y : sd == 2 ? v_g0.y - p.y : sd == 1 ? p.x - v_g0.x : v_g0.x - p.x;
    if (y < 0.0 || y >= v_g0.z) discard;
    float row = floor(y / rowH), t = (row * rowH) / max(v_g0.z, 1.0);   // 0 at the root … 1 at the tip
    ivec2 key = ivec2(int(row), int(v_g1.z));
    key.x += 7919 * int(v_g5.w > 0.5 ? mod(floor(v_g1.w + hash21(key + ivec2(0, 4111))), v_g5.w) : v_g1.w);
    float h1 = hash21(key), h2 = hash21(key + ivec2(0, 9187));
    if (h1 < mix(from, v_g2.x, t)) discard;                           // breaks: from the root's share to the tip's
    float hw = max(0.5, v_g0.w * (1.0 - v_g2.z * t) * (0.6 + 0.8 * h2));
    float cx = (sideways ? v_g0.y : v_g0.x) + (h2 - 0.5) * 2.0 * v_g2.y * (0.3 + t);
    if (abs(floor(sideways ? p.y : p.x) + 0.5 - cx) > hw) discard;
    a *= 1.0 - 0.6 * t;
  } else if (type == 11) {
    // CAUSTIC: net lines + knots, broken by grain, thinned (dithered) by the rim and the top → bottom fade
    if (p.x < v_g0.x || p.y < v_g0.y || p.x >= v_g0.z || p.y >= v_g0.w) discard;
    vec2 lp = layerPx(p, v_g3.z), cell = max(v_g2.xy, vec2(2.0));
    int sd = int(v_g1.w);
    // the field at this px and one px right / down: distance to a border in PX = value / gradient (any cell aspect)
    vec2 F = causticAt(lp, cell, v_g1.z, sd);
    vec2 Fx = causticAt(lp + vec2(1.0, 0.0), cell, v_g1.z, sd) - F, Fy = causticAt(lp + vec2(0.0, 1.0), cell, v_g1.z, sd) - F;
    float dl = F.x / max(length(vec2(Fx.x, Fy.x)), 1e-4), dk = F.y / max(length(vec2(Fx.y, Fy.y)), 1e-4);
    float wl = v_g1.x * 0.5;
    bool knot = dk < wl * 2.2;
    if (dl >= wl && !knot) discard;
    if (!knot && vnoiseW(lp / (cell * 1.3) + vec2(float(sd) * 3.1, 5.0), 0.0) < v_g2.z) discard;
    vec2 hs = (v_g0.zw - v_g0.xy) * 0.5;
    vec2 dd = hs - abs(p - (v_g0.xy + hs));
    float rim = clamp(min(dd.x, dd.y) / max(v_g2.w * min(hs.x, hs.y), 1e-3), 0.0, 1.0);
    float ty = clamp((p.y - v_g0.y) / max(v_g0.w - v_g0.y, 1.0), 0.0, 1.0);
    float keep = rim * mix(v_g3.x, v_g3.y, ty);
    if (keep < 0.999 && keep <= vnoiseW(lp / (cell * 0.6) + 31.7, 0.0)) discard;   // whole stretches drop out
    a *= knot ? 1.0 : 0.55;
  }
  ivec2 px = ivec2(p);
  if (v_flags.w > 0 || v_g5.x > 0.5) {
    float zb = floor(texelFetch(u_aux, px, 0).r * 255.0 + 0.5);
    // hidden behind anything nearer in the G-buffer
    if (v_flags.w > 0 && zb > 0.5 && zb < float(v_flags.w) - 0.5) discard;
    // receiver band: only on px of that depth band (empty px never match)
    if (v_g5.x > 0.5) {
      float zn = floor(v_g5.x / 256.0), zf = v_g5.x - zn * 256.0;
      if (zb < 0.5 || zb < zn - 0.5 || zb > zf + 0.5) discard;
    }
  }
  a *= on;
  g_cover = a;
  vec3 c = srgbToLinear(ink) * v_g1.y * shadeMul * mirrorC;
  float z = float(v_flags.w) / 255.0;
  if ((v_flags.z & 1) != 0 && z > Z_BEHIND) c *= farLight(z);
  else if ((v_flags.z & 1) != 0) {
    vec2 uv = p * u_invBuf;
    vec3 gi = textureLod(u_giTex, uv, 0.0).rgb;
    if (u_giRange > 0.0) gi = gi * gi * u_giRange;
    // the darkness of the PLACE dims the fill (darkAmbient share) and the key, as on the play plane
    float dk = u_dark.w > 0.5 ? u_dark.x * textureLod(u_darkMap, (u_origin + p - u_darkRect.xy) * u_darkRect.zw, 0.0).r : 0.0;
    c *= u_ambient * (1.0 - u_dark.y * dk) + u_sunColor * textureLod(u_sun, uv, 0.0).r * (1.0 - dk) + gi * u_gi.x;
  }
  if (v_flags.y == 2) {
    // 'mix': the hue-safe air mix over the frame copy (paint/air.js mixAir: the same numbers)
    vec3 B = toOklab(texelFetch(u_scene, px, 0).rgb), V = toOklab(c);
    float t = clamp(a, 0.0, 1.0), cb = length(B.yz), cv = length(V.yz);
    float cosd = cb > 0.02 && cv > 0.02 ? dot(B.yz, V.yz) / (cb * cv) : 1.0;
    float k = clamp(0.5 - cosd, 0.0, 1.0);
    vec2 ab = mix(mix(B.yz, V.yz, t), V.yz * (0.35 + 0.65 * t), k);
    o = vec4(fromOklab(vec3(mix(B.x, V.x, t), ab)), 1.0);
#ifdef FX_HELD
    g_share = t;
#endif
    return;
  }
  o = vec4(c * a, v_flags.y != 0 ? 0.0 : a * (1.0 - v_g5.z));
}
#ifdef FX_HELD
void main() {
  // a thinned area: px drop out in the shared 8 × 8 order, in px of the mark's own layer
  if (v_held.y > 0 && ordered8(ivec2(gl_FragCoord.xy) + ivec2(v_held.z & 7, v_held.z >> 3)) < v_held.y) discard;
  shade();
  if (v_held.x > 0) {
    if (g_cover < 1.0 / 64.0) discard;                         // the vanishing rim of a glow: no light, so no ramp either
    int behind = v_held.w >> 4, cls = v_held.w & 15;
    o_tag = vec4(float(v_held.x | (behind << 6)) / 255.0, float((v_held.z & 3) | (((v_held.z >> 3) & 3) << 2) | (cls << 4)) / 255.0, 0.0, 1.0);
  } else {
    bool over = (u_cover > 0 && g_share >= 0.0 ? g_share : o.a) >= 0.5;
    o_tag = vec4(0.0, over && u_cover > 0 ? 1.0 : 0.0, 0.0, over ? 1.0 : 0.0);
  }
}
#endif
`;
