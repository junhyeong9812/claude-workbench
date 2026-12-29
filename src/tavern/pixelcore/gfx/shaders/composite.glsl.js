// @ts-check
// Composite / shade: G-buffer + sun + GI + shafts → hdr (linear). Every pixel, by its depth z:
//
//   L      = ambient(z) + sunColor·sunVis·sunN·fgW + gi·giIntensity·giDepth(z)·giN·fgW
//   points = Σ analytic lights  colour·value(e^(−d/falloff)·vis·N)    (behind the play plane: env.lamps, by their map)
//   lit    = cap(albedo·(L + points)) + albedo·emissive·4·emissiveGain
//   out    = mix(lit + albedo·rim, fogColor(z), fog(z)) + albedo·keyModelling·fog(z)·fog.form + shafts·smoothstep(zNear, zFar, z) + areaGlow
//            (fog: behind the play plane; fog.form keeps the key's lit / shaded facets through the fog)
//
// ambient(z)   env.ambient.near at z = FRONT → env.ambient.far at Z_FAR (last background band); a background band
//              may have its own constant (env.ambient.bg1 / bg2 / bg3); × (1 − ambient.form · n.y): up-facing facets
//              get more of the fill (it comes from the sky), down-facing less
// sunVis       play plane: the sun pass (shadow × cookie). Behind it (z > Z_BEHIND) the sun follows the light well
//              when env.sun.farWell > 0 AND env.shafts is on: mix(1, smoothstep(lo, hi, shaft amount), farWell); and
//              with env.sun.farShadow set, × mix(1, farShadow, occ byte): key shade baked into the layer
//              (paint/surface.js castKeyShade / paintKeyShade)
// sunN         face + sunWrap · dot(n, toLight)         (sun.face 1 = default: flat normals → 1; face < 1: a
//              camera-facing px gets `face` of the key, a facet tilted away face·nz — tops lit, faces in half light)
// giDepth(z)   1 on the play plane (z ≤ WALL), exp(-(z-WALL)·depthFalloff·3) behind it
// giN          1 + giNormal · conf · dot(n, lightDir)   lightDir = GI direction texture when the GI pass provides one,
//              else the gradient of the fluence (toward brighter light)
// fgW          foreground weight: env.fgLight (≈0.1) for z < Z_FRAME rising to 1 at Z_FULL_FG, so the framing
//              foreground receives almost no sun / GI and stays a near-black silhouette. With env.frame set, pixels
//              nearer than its z (default Z_FRAME) output that one colour instead (pre-inverted through the grade on the CPU).
// cap          no non-emissive light above env.litClamp (0.70 linear: keeps lit surfaces under the palette's hot
//              colours): the colour is scaled down whole until its brightest channel is at the clamp (hue kept).
//              env.warmCap (off): light whose r/g ratio is in warmCap.ratio stops at warmCap.clamp through a shoulder
//              (identity below knee·clamp), so warm lit surfaces stay one step under the palette's flame colours.
// fog(z)       1 - exp(-2·density·d²), d = (z-start)/(1-start), never on the play plane (z ≤ Z_BEHIND);
//              × height falloff; × quantised mist noise evaluated in the pixel's OWN layer space.
//              Fog colour = mix(fog.near, fog.far, d), × the material's own hue by fog.hue (albedo / its luma).
// shafts       env.shafts.levels > 0: the raw shaft amount (shafts.a) is quantised to that many flat levels and the
//              beam structure is made binary HERE, at full resolution, so the edges of the haze bands are beam
//              geometry and not contour lines of a smooth field (smooth fields + palette snap = crawling contours).
// SKY pixels (z byte 255) are output UNLIT: their albedo (the sky gradient the G-buffer wrote) decoded to linear ×
//              env.sky.gain, plus the air light (shafts × env.shafts.sky, area glow); no fog, no ambient.
// Empty pixels (z byte 0) cannot occur after the sky pass; they output black.
//
// ANALYTIC POINT LIGHTS (renderer.addLight kinds 'point', 'spark', 'glow', and 'plain' lights as pools in the dark;
// 'spot', 'tube' and `on`: see COMPOSITE_FS; composite.js gathers ≤ MAX_POINTS per view, POINT_BUDGET in full, by rank):
//   u   = e^(−d / (falloff·radius)) · vis · N                d = px to the light in the pool's shape (d.y / aspect),
//                                                            cut at cutoff·radius
//         SOFT lights (addLight soft): u = T.y · (1 + s²/h²)^−1.5, s = d / D — a lamp standing in front of the
//         surface: flat on top, no core, peaks at the second step and still reaches as far
//   penumbra (env.lights.penumbra > 0, point / glow kinds): vis = mean of three marches, to the light and to its edges
//         ± penumbra × d across the ray — a shadow edge with half tones that widen away from the solid
//   vis = e^(−own/soakOwn) · e^(−max(other − free, 0)/soakOther): a march through the play-plane solids (scene.a)
//         from the pixel to the light in `stride` px steps. `own` = the receiver's own body (light soaks a few px into
//         the face of the solid the light stands on), `other` = any other solid on the way (a ledge shades what is
//         under it; ≤ `free` px of bumps are ignored).
//   value(u) runs piecewise-linearly through env.lights.steps (u = steps[i][0] → steps[i][1]) and on down to nothing
//         at fade·steps[2][0], then optionally resolves to `levels` flat levels (0 = smooth; −1 = three hard steps).
//   kind 'point' (u_ptCol.a > 0): smooth falloff with a world-anchored dither seam and a world-fixed WOBBLE noise that
//         bends the falloff contours (circles read as CG, irregular patches as light).
//   kind 'spark' (u_ptCol.a < 0): a small carried light — its own gain/reach (env.lights.spark), flat levels so a
//         moving pool changes pixels only at its ring edges, weak on the HERO band's own pixels (its carrier).
//   'plain' lights as POOLS (u_ptCol.a == 0): in a dark scene, k × darkness of the receiving pixel; own levels,
//         dither and wobble (env.lights.pool), normal strength pool.normal.
//   hdr.a flags point-lit pixels: the grade pass does not dither them (stipple on lit surfaces reads as noise).
//
// ACTOR LIGHT: pixels in the actor band (HERO … ACTOR) never receive less light than env.actorLight, so in a dark
//   scene a character keeps the tones that separate its parts.
//
// TOE: env.toe is the darkest tone a lit pixel can have. Two shapes:
//   env.toe = [r, g, b]      soft maximum — every tone under the toe lands on it (they merge)
//   env.toe = [r, g, b, K]   fading lift (K ≥ 1.5): toe · e^(−l / (K·toe)) is added — black lands on the toe and the
//                            tones under it keep 1 − 1/K of their separation
//   env.toeAlbedo [gain, ref, low] scales the toe by 1 + gain × clamp(albedo luma / ref − 1, low, 1): dark keeps
//   black-on-black form (a lighter material lands one palette step above a darker one).
//
// AREA GLOW: env.areas[] = { x, y, w, h } world points (a glowing pit, a fire, an opening) — behind the play plane
//   (z ≥ Z_AIR: back wall, background layers, sky) every pixel adds 3 to 8 flat levels of env.areaGlow.color shaped as
//   nested tapering columns rising from the point, evaluated at the pixel's OWN LAYER position (the point's place
//   on that layer = where it lines up with the play plane at the point's home camera). Rigid on every layer.
//   Per area (≤ MAX_AREAS, each optional; unset = the env.areaGlow values):
//   its own colour × gain × level (u_areaCol.rgb), shape 'pool' (nested flat ellipses round the point, the edge
//   bent by a noise of the pixel's own layer position) instead of the column, falloff (share kept per background band
//   further back) and onMaterial (the share that lands × the layer's albedo; sky px take the plain add).
//   OVERLAPS: where areas overlap the brightest wins per channel (a max, never a sum), and an area's shape depends
//   only on its own fields (a pool's edge noise is offset by the point's x, y, not by its place in the list). So the
//   order of env.areas does not matter, adding or dropping one area never moves another, and two identical areas
//   render exactly like one.
//
// RIM (env.rim): light from behind on the silhouette edge that faces it. A play-plane or foreground px (z ≤ Z_BEHIND)
//   whose neighbour 1 … width px toward the light is a background layer or the sky adds albedo × rim colour, plus
//   rim.emissive × that neighbour's own emissive light and rim.glow × the area glow at the neighbour's layer position
//   (light bleeding through from behind). Added after the cap and the toe; the framing band (env.frame) takes it too
//   unless rim.fg is false. The receivers are never behind the play plane, so nothing there is re-lit.
//   THE WORLD'S END IS NOT AN EDGE: a neighbour beyond the play layers' own extent (u_rimExt: the buffer's pad ring
//   when the camera rests on a scene bound, or whatever shows past a play layer smaller than the view) is never
//   "open", so a mass that runs off the end of the level takes no rim there, in any of the three forms. Nor is it
//   mass: the plane rim counts a member's thickness INSIDE the world only (a post in the world's last column, a bar
//   on its last row stay thin), and the plain and line rims read the nearest px inside instead (a top edge keeps
//   its rim up to the last column; the face the world's end cuts stays dark).
//   LINE (rim.line: true; off by default: an env that only sets rim { width, color, gain } gets the plain rim): the rim is one unbroken line. The share rim.solid of it is the light's own colour
//   whatever the receiver's albedo (an ink outline, a flat black frame px take it too: albedo alone leaves gaps
//   wherever the edge px is dark); a rim px is never dithered by the grade (hdr.a = 1); and it stops under the bloom
//   threshold (u_rimK.w) unless rim.bloom, so its gain is free of the bloom (a px over the threshold before the rim
//   keeps its value). rim.fg 'all': a foreground px also takes it where the neighbour is the play plane.
//   Without the line = albedo × rim only, dithered, free to bloom. The framing
//   band (env.frame) follows the same rule: a rim-line px there is undithered too (alpha 1).
//   PLANE (rim.plane: true — the rim to ask for): the rim is a LIT PLANE of a big mass, not an outline round everything.
//   The two px axes are tested apart: an edge that faces the light along x (a side) is round(rim.width × |light.x|) px
//   wide, one that faces it along y (a top) round(rim.width × |light.y|) — up to width (default 2) where the edge
//   faces the key squarely, 1 px where it only grazes it, none on the far side. A px takes it only when its mass is at
//   least rim.minThick px (default 10) both INTO the mass and ALONG the edge, so a post, a pole, a crate lip, a rope, a
//   net, a blade of grass keep their own colour, and the rim runs on under them along the mass they stand on (the
//   width is asked on the px's own row and on the row minThick px in: where two thin members cross — a strand or a
//   post under a bar — neither is a mass). The
//   foreground takes none unless rim.fg is given (true, or 'all'). It has the line's qualities: rim.solid of it is the
//   light's own colour (default 0.3 here), never dithered, held under the bloom threshold unless rim.bloom.
//
// BAKED KEY SHADE AND WHAT COMES AFTER IT (env.sun.farShadow on; a background px whose occ byte is s = 0..1 deep in
//   shade, non-emissive): the haze, the shafts and the area pools are all added AFTER the key, so on their own they
//   lift a baked shade back to the plane's mid value. env.fog.keepShade k: the px takes the haze × (1 − k·s) — a door
//   void, the lee of a far mass keep their dark under a daylight haze. env.sun.farShadowAir a: it takes shafts and
//   area glow × mix(1, a, s) (default 1 = all of it). Functions of the layer's own
//   px: rigid.
//
// FOG PER LAYER (env.fog.layers.bg1 / bg2 / bg3): a background band's own density (or its fog share outright) and its
//   own flat fog colour replace the one curve on that band — constants of the layer.
//
// u_mode: 0 normal · 1 fog only · 2 light only (incl. point lights) · 3 air light as composited (frozen shafts × depth
//         weight + area glow; the 'shafts' debug view shows the pass's texture, which in a scrolling scene is the
//         frozen ATLAS of per-layer bands, not a screen image)
//
// RIGID BACKGROUND (on when the scene has a far background layer, u_giFar.a = 1). Behind the play plane nothing may
// be recomputed from the screen, or it re-forms while the layers scroll past each other:
//   shafts   the FROZEN light of the scene (renderer.js freezeLight, shafts.js FROZEN LIGHT): every pixel — sky, far
//            layers, nearer layers, back walls — reads the band of its OWN scroll layer at its own layer position (the
//            light that layer pixel has over all cameras that show it), and the beam pattern / levels are evaluated at
//            that same layer position. On each layer the light is a fixed picture in the layer's own pixels.
//            (env.shafts.overlay 'far': every layer reads the far layer's band instead — one overlay that slides over
//            the nearer layers; NOT rigid, a known-bad mode for checking the rigid test.)
//   far sun  follows the frozen shaft amount
//   gi       the constant u_giFar instead of the GI texture (play-plane lights and emitters do not paint patches that
//            slide over the far layers)
//   fog      height measured at the pixel's home world y; mist = quantised noise of the pixel's own layer position,
//            without drift
//   dark     env.dark dims the play plane and foreground; everything behind the play plane dims by the scene's
//            constant darkness only (u_*F, fog, shaft / sky gain, giFar: renderer.js resolveEnv, env.darkFar)
//
// DARKNESS MAP (renderer.setDarkMap). Darkness belongs to the PLACE: with a map set, a play-plane or foreground pixel is
// dimmed by  dk = env.dark × map(world position)  — one R8 texel per tile in world space, read bilinearly at the
// pixel's WORLD position, so nothing on the play plane re-tones when the camera or an actor moves: the fill dims by
// darkAmbient × dk, the key by dk, and the skylight share of the GI is re-scaled from the scene's one sky scale
// (u_dark.z, what the GI pass traced with) to 1 − dk:
//     gi' = gi + min(gi, giSky × skyScale) × ((1 − dk) / skyScale − 1)
// (exact for a pixel lit by the sky alone). Pools grow with the darkness of the RECEIVING pixel. Pixels behind the play
// plane never read the map (their darkness is the constant env.darkFar).
//
// Further terms (each a function of the pixel's own layer or world position, so rigid):
//   * SKY LEVELS: env.sky.glow.levels > 0 — the well of the sky is rebuilt here from the numbers the sky pass uses
//     (home view of the far layer), with an elliptical radius (glow.radiusY) and resolved to that many flat levels;
//     level edges are an ordered dither anchored in the sky's own layer, glow.dither wide. glow.ramp = the linear
//     colour of each level, else base + colour × level. Only the sky pass's OWN px are rebuilt: a sky px whose albedo
//     is not the gradient the sky pass writes there (a painted sky layer, a kit drawn on the sky plane: clouds, birds,
//     a far flyer at z 1) keeps its albedo.
//   * a background pixel's own EMISSIVE byte cuts the fog in front of it (env.fog.emissiveCut, 0 = off).
//   * per-layer background ambient: env.ambient.bg1 / bg2 / bg3 replace the near-to-far mix on that layer.

// MATERIALS (gMat: r = material id, g = ao; gfx/material.js). A px whose id is 0 and whose ao is 0 takes none of the
//   branches below, so a scene without materials is unaffected. Every term is a function of the px's own
//   bytes (and, for the lamps' gloss, of play-plane lights on play-plane px), so each holds on any plane and is rigid.
//   ao       fill × (1 − ao × occlusion.fill), key and lamps × (1 − ao × occlusion.key)          (env.occlusion)
//   receive  L = fill + receive × (key + GI + lamps): < 1 keeps a surface in its own ramp under a coloured light
//   gloss    + gloss × the light's OWN colour in two flat levels where the normal (n, nz) faces the half vector of the
//            view and the light (the key: toward it, 45° out of the picture; a lamp: from its place, as high over the
//            surface as its falloff length), held under the bloom threshold. A flat normal takes none from the key and
//            a two-level disc under a lamp
//   transl   + albedo × transl × (the share of the key the px's front does NOT get: 1 − face − wrap·N·L, so a facet
//            that turns away, or every px under a key that stands behind the scene (sun.face < 1) + the area glow at the
//            px's own layer position) + the lamps on its far side
//   unlit    the px's albedo is its final tone: the LUT pass's grade is undone here (exposure, tint, contrast),
//            no light, toe, cap or rim; haze and air still apply behind the play plane; hdr.a = 2 tells the grade pass
//            to add no bloom and no dither. It wins over env.frame.

import { HEADER, SRGB, OKLAB_L, DEPTH, BAYER, HDR_FLAG, NOISE, SCROLL_CLASS, HOME_VIEW } from './common.glsl.js';
import { MAT_OFF, MAT_RECEIVE_SCALE } from '../material.js';
import { AIR_STEPS } from '../air.js';

/** uniform slots of the analytic point lights. composite.js shows POINT_BUDGET (12) of them in full and fades the rest
 *  in the remaining slots; the loop stops at u_ptCount, so unused slots cost nothing. */
export const MAX_POINTS = 16;
export const MAX_AREAS = 8;
/** falloff taps along a 'tube' light, in three groups with a shadow ray each (tubeLight; composite.js tubeSpan) */
export const TUBE_TAPS = 9;
const f3 = (/** @type {number} */ n) => n.toFixed(3), vec2 = (/** @type {ReadonlyArray<number>} */ v) => `vec2(${v.map(f3).join(', ')})`;
/** the widest and tallest bitmap of your own a spot's cookie may be, in chars (addLight cookie.rows) */
export const MASK_MAX = 64;
/** a pane's edges (paneLevel; composite.js paneShare): the least blur that is asked about (px), how far its taps stand from the px (blurs), and the
 *  share of them that must see light for a px in full and in half light */
export const PANE_CRISP = 0.75, PANE_TAP = 0.67, PANE_FULL = 0.72, PANE_HALF = 0.28;

/**
 * The analytic lights (renderer.addLight) on one px: uniforms and functions, documented under COMPOSITE_FS below. The composite has them,
 * and so has the pass that works out env.lamps on a background layer (LAMP_MAP_FS): a lamp is the same lamp on both. Needs NOISE.
 */
const LAMPS = /* glsl */`
#define MAX_POINTS ${MAX_POINTS}
#define PT_TAPS 72
uniform sampler2D u_scene;  // a = play-plane occluder (point-light visibility)
uniform sampler2D u_aux;    // r = depth byte (0 = empty): of the frame, or of the one layer of LAMP_MAP_FS
uniform vec4 u_misc;        // x = share of the shaft haze added over SKY px (env.shafts.sky), y = lights.penumbra, z = share of the shafts
                            // and area glow that lands on a px in full baked key shade (sun.farShadowAir; 1 = all), w = share of the
                            // haze taken off such a px (fog.keepShade; 0 = none)
uniform int u_ptCount;
uniform vec4 u_ptPos[MAX_POINTS];    // xy = buffer px, z = falloff length (px; < 0: a soft light, no core), w = cutoff (px)
uniform vec4 u_ptCol[MAX_POINTS];    // rgb = colour × intensity (× lights.tint), a = kind: 1 point, 1e-3 glow, 2 spot, 3 tube, 4 pane, < 0 spark, 0 pool
uniform vec4 u_ptExt[MAX_POINTS];    // x = aspect (pool height / width), of a spot the px from its glass back to the tip of its cone (0 = it
                                     // starts at a point), y = scatter + 2 × front, or −1 − that for a soft light (flat-topped bell, no
                                     // core), z = depth range (near byte × 256 + far byte, 0 = all), w = a spot's cookie and rim (composite.js)
uniform vec4 u_ptShape[MAX_POINTS];  // spot: axis x, y, cos(half angle), cookie width and phase; tube: half segment x, y, 1 / tubeSpan;
                                     // else, on a floor: x = its bounce (share of its colour × px), y = px round it that are level.
                                     // A PANE: Pos = the corner x, y of its picture, blur there, more blur across; Ext = more blur up, ±(the row
                                     // it ends at + 8192), depth range + 65536 × (way to the light in 1 / 256 turns), its band (−1: all open);
                                     // Shape = px → its place across (xy) and up (zw) the picture
uniform vec3 u_ptT;         // falloff thresholds on u, descending
uniform vec3 u_ptV;         // value of each step × lights.k
uniform vec4 u_ptOpt;       // x shadowMin (least share passing other solids), y soakOwn px, z soakOther px, w free px
uniform vec2 u_ptN;         // x normal strength, y march stride px
uniform vec4 u_floor;       // env.lights.floor: x = depth byte of the floor (0 = off), y = px down the picture per px of floor,
                            // zw = u_plan texel of buffer px (0, 0)
uniform sampler2D u_plan;   // the scene's caster mask (sun.js casterMap; RG8): g = what stands on the floor there
uniform sampler2D u_masks;  // the callers' cookie bitmaps in view, RG8, a band of MASK_MAX + 1 rows each (composite.js maskBand)
uniform vec3 u_ptNear;      // extra tint of the surface term inside the first step (gone halfway to the second)
uniform vec4 u_ptQ;         // x levels (0 smooth, < 0 three hard steps), y fade end (fraction of the last threshold),
                            // z spark light on its carrier's pixels (0..1), w unused
uniform vec4 u_scat;        // the air's share of lights with scatter: x = gain, y = flat levels (0 = smooth, −1 = the steps of gfx/air.js), z = px of
                            // ordered seam between two of them, w = depth byte beyond which a px shows it
uniform vec4 u_ptAir[MAX_POINTS];    // a lamp's two tones in the air (gfx/air.js airTones): Oklab a, b of its body, a, b of its core …
uniform vec4 u_ptAir2[MAX_POINTS];   // … how much of a hue it has, its lightness at full strength, how strong the air shows it (airStrength), airPower of that
uniform vec4 u_airK;        // what floats in the air: xy = 1 / px of a clump across and down, z = px it goes to the right per px down, w = px by which it moves an edge
uniform vec4 u_airH;        // x = 1 / reach of a glow (share of the radius), zw = Oklab a, b of the air's own hue (0: none)
uniform vec4 u_ptDith;      // x = width of the world-anchored dither on a point light's smooth falloff (share of the value; 0 = off),
                            // y = flat levels of the spark's falloff (0 = smooth), z = dither between those levels
                            // (share of a level), w = how far faint lit air takes the hue of what stands behind it (lights.scatter.hue)
uniform vec4 u_ptW;         // x = wobble of a point light's falloff (share of the value), y = wobble of the spark's,
                            // z = normal strength of pools (< 0: the point lights'), w = 1 / cell size of the wobble noise (px)
uniform vec4 u_poolQ;       // pools of plain lights: x = flat levels (0 = smooth), y = dither between levels, z = wobble, w unused
vec3 g_air = vec3(0.0);     // what the air in front of this px scatters of the lamps, where that is only added (lights.scatter.levels 0 … n) …
vec2 g_airT = vec2(0.0);    // … and in steps, of the lamp whose step the px has: x = strength × light there, y = its weight (0: none)
vec4 g_airC = vec4(0.0);    // that tone: Oklab a, b, how much of a hue, the lamp's lightness
float g_airS = 0.0;         // the strength of that step, 0 … 1, + 1 in the lamp's brighter tone
float g_grain = 0.0;        // noise of what floats in the air at this px, −0.5 … 0.5
float g_order = 0.5;        // the px's place in the ordered pattern of the lit air
float g_across = 0.0;       // where in a spot's cone the px is: 0 its axis … 1 its side
float g_gloss = 0.0;        // gloss of this px's material (the lamps add their highlight to g_spec)
float g_thin = 0.0;         // transl of this px's material: that share of what a lamp sheds on its far side comes through
vec3 g_spec = vec3(0.0);
vec3 g_edge = vec3(0.0);    // light of lamps that stand behind this px, where it is an edge of its body (backLit)
vec3 g_bounce = vec3(0.0);  // on a floor seen from above: the lamps' bounce (extract.js ownBounce)
// two flat levels of a highlight: the cosine between the px's normal and the half vector of view and light
float glossLevel(vec2 n, vec3 toL) {
  float sp = dot(vec3(n, sqrt(max(1.0 - dot(n, n), 0.0))), normalize(normalize(toL) + vec3(0.0, 0.0, 1.0)));
  return sp >= 0.985 ? 1.0 : sp >= 0.94 ? 0.5 : 0.0;
}
float g_poolK = 1.0;        // pools (lights with u_ptCol.a == 0) × the darkness of the receiving pixel (darkness map)
float g_dith = 0.5;         // world-anchored Bayer threshold of this pixel (falloff dither)
float g_wob = 0.0;          // world-anchored low-frequency noise of this pixel, −0.5 … 0.5 (irregular falloff contours)
vec2 g_mid = vec2(0.0);     // px from the middle of the round mark this px is of (batch.glsl.js): how far a lamp is, is asked there
float vnoise1(float x) {
  float i = floor(x), u = x - i; u = u * u * (3.0 - 2.0 * u);
  return mix(hash21(ivec2(int(i), 77)), hash21(ivec2(int(i) + 1, 77)), u);
}

// What stands at buffer px q. On a floor (u_floor) the scene's own footprints count too where a figure drawn in front of
// them, or the end of the view, hides them from the frame.
float standsAt(ivec2 q, ivec2 hi) {
  float c = texelFetch(u_scene, clamp(q, ivec2(0), hi), 0).a;
  if (u_floor.x > 0.5) {
    ivec2 m = q + ivec2(u_floor.zw);
    if (all(greaterThanEqual(m, ivec2(0))) && all(lessThan(m, textureSize(u_plan, 0)))) c = max(c, texelFetch(u_plan, m, 0).g);
  }
  return c;
}

// On a floor: how high over it the light's ray runs at this px, and how far it climbs to the lamp. A footprint of byte
// 128 + h stands h px high, and a ray above it goes on. Under 0, and for byte 255, a footprint has no end
vec2 g_ray = vec2(-1.0, 0.0);

// Transmittance of the play-plane solids between this pixel and a light (see the header).
float pointVis(vec2 p, vec2 lp, float dist, bool solid) {
  float n = clamp(ceil(dist / u_ptN.y), 1.0, float(PT_TAPS));
  vec2 dv = (lp - p) / n;
  float s = dist / n, own = 0.0, other = 0.0;
  bool inOwn = solid;
  ivec2 hi = textureSize(u_scene, 0) - 1;
  for (int i = 0; i < PT_TAPS; i++) {
    if (float(i) >= n - 0.5) break;
    float c = standsAt(ivec2(p + dv * (float(i) + 0.75)), hi);
    if (g_ray.x >= 0.0 && c < 0.998 && floor(c * 255.0 + 0.5) - 128.0 <= g_ray.x + g_ray.y * (float(i) + 0.75) / n) c = 0.0;
    if (inOwn) { if (c >= 0.5) own += s; else inOwn = false; }
    else if (c >= 0.5) { other += s; if (other > u_ptOpt.w + 4.0 * u_ptOpt.z) { other = 1.0e6; break; } }
  }
  if (u_floor.x > 0.5) own = max(own - 3.0, 0.0);           // (the foot of a face lies on the stepped rim of its own footprint)
  return exp(-own / u_ptOpt.y) * max(exp(-max(other - u_ptOpt.w, 0.0) / u_ptOpt.z), u_ptOpt.x);
}

// A CALLER'S COOKIE (kind 6), 1, 0.5 or 0 at a px ac across and al along the beam. Its band: the first row holds the size
// in chars and where the rows begin and end (px × 8, low byte first; end 0 = where the light ends), the rows below it the
// bitmap, r = what a char lets through, g = the most any char of its column does: a ray in the air crosses all rows, so
// that is what the air there shows (ray), before the rows and behind them too
float maskLevel(int pk, int q, float A, float ac, float al, float dist, float reach, out float ray) {
  int b = ((pk >> 9) & 255) * ${MASK_MAX + 1};
  ivec2 size = ivec2(texelFetch(u_masks, ivec2(0, b), 0).rg * 255.0 + 0.5);
  float from = dot(texelFetch(u_masks, ivec2(1, b), 0).rg, vec2(31.875, 8160.0));
  float to = dot(texelFetch(u_masks, ivec2(2, b), 0).rg, vec2(31.875, 8160.0));
  if (to <= 0.0) to = reach;
  float N = float((pk >> 3) & 63), y = ((A > 1.5707963 ? dist : al) - from) / (to - from);
  bool rows = y >= 0.0 && y < 1.0;
  // the first char on the left of a beam that points down (the rim, just past the cone, takes its outermost char)
  float x = fract(clamp(0.5 - 0.5 * atan(ac, al) / A, 0.0, 0.99999) * N - float(q & 4095) / 4096.0);
  ivec2 c = min(ivec2(vec2(x, clamp(y, 0.0, 1.0)) * vec2(size)), size - 1);
  // a char under a px wide or high: the mean of the whole, in half steps
  float w = float(q >> 12) / 255.0, mean = w > 0.75 ? 1.0 : w > 0.2 ? 0.5 : 0.0, wide = 2.0 * A * dist / (N * float(size.x));
  ray = wide < 1.0 ? mean : floor(texelFetch(u_masks, ivec2(c.x, b + 1), 0).g * 2.0 + 0.5) * 0.5;
  if (!rows) return 0.0;
  return min(wide, (to - from) / float(size.y)) < 1.0 ? mean : floor(texelFetch(u_masks, ivec2(c.x, b + 1 + c.y), 0).r * 2.0 + 0.5) * 0.5;
}

// PANE: what of the opening's picture lies on a px: 1, 0.5 or 0. q: how far it lies across and up the picture, 0 … 1 inside, inv: a px of the
// screen → that, blur: px its edges are soft there, band: the picture's in u_masks (−1: all of it is open). A picture finer than the px is averaged
float paneLevel(int band, vec2 q, vec4 inv, float blur) {
  int b = band * ${MASK_MAX + 1};
  vec2 size = band < 0 ? vec2(1.0) : texelFetch(u_masks, ivec2(0, b), 0).rg * 255.0;
  vec2 px = abs(inv.xz) + abs(inv.yw);
  float w = ${PANE_TAP.toFixed(2)} * (blur >= ${PANE_CRISP.toFixed(2)} ? blur : any(greaterThan(px * size, vec2(1.0))) ? 0.5 : 0.0);
  if (any(lessThan(q, -w * px)) || any(greaterThan(q, 1.0 + w * px))) return 0.0;
  float s = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 t = q + w * (float(i) * inv.xz + float(j) * inv.yw);
    if (any(lessThan(t, vec2(0.0))) || any(greaterThanEqual(t, vec2(1.0)))) continue;
    s += band < 0 ? 1.0 : texelFetch(u_masks, ivec2(int(t.x * size.x), b + 1 + int(min((1.0 - t.y) * size.y, size.y - 0.5))), 0).r;
  }
  return s > ${(9 * PANE_FULL).toFixed(2)} ? 1.0 : s > ${(9 * PANE_HALF).toFixed(2)} ? 0.5 : 0.0;
}

// SPOT: what the cone and its cookie let through at v = px − lamp (dist = |v|): 1, 0.5 or 0. pkf, sh: as composite.js
// packs them (cookie kind | count << 3 | seed << 9 | rim × 2 << 17; axis, cos of the half angle, width and phase).
// reach = lp.w, where the light ends. air: the same for the light in the air there, where only a cookie's columns show,
// as rays from the lamp; what it has across them (a lattice's rows, rings) falls on a surface and nowhere else.
float spotLevel(float pkf, vec4 sh, vec2 v, float dist, float reach, out float air) {
  int pk = int(pkf + 0.5), kind = pk & 7;
  float al = dot(v, sh.xy), ac = sh.x * v.y - sh.y * v.x;    // px along the axis and across it
  float sa = sqrt(max(1.0 - sh.z * sh.z, 0.0));
  float e = sa * al - sh.z * abs(ac), hw = float(pk >> 17) * 0.25;   // px inside the cone's edge; half the rim
  if (sh.z > 0.0) hw = min(hw, 0.25 * dist * sa);            // (near the lamp a thin beam is not all rim)
  air = 0.0;
  g_across = clamp(1.0 - e / max(dist * sa, 1.0), 0.0, 1.0);
  // in steps the side of the beam is broken by what floats there, near the lamp by less than its own width
  bool steps = u_scat.y < -0.5;
  float torn = steps ? min(2.0 * u_airK.w, 0.6 * dist * sa) * g_grain + (g_order - 0.5) * min(u_scat.z, 0.5 * dist * sa) : 0.0;
  if (e < -hw && e + torn < 0.0) return 0.0;
  float lv = e < -hw ? 0.0 : e < hw ? 0.5 : 1.0, la = steps ? step(0.0, e + torn) : u_scat.y < 0.5 && hw > 0.0 ? smoothstep(-hw, hw, e) : lv;   // (smooth air: a smooth rim)
  air = la;
  if (kind == 0) return lv;
  if (kind == 6) { float ray, m = maskLevel(pk, int(sh.w + 0.5), atan(sa, sh.z), ac, al, dist, reach, ray); air = la * ray; return lv * m; }
  int q = int(sh.w + 0.5);
  float N = float((pk >> 3) & 63), w = float(q >> 12) / 255.0, ph = float(q & 4095) / 4096.0, hf = 0.5 * w;
  if (w < 0.002) { air = 0.0; return 0.0; }
  if (w > 0.998) return lv;
  // cell = px of one cell of the pattern here. Where a part of it is under a px (a leaf: a cell under 5 px), close to the
  // lamp, there is no pattern, only the light the cells let through on average, in half steps
  float A = atan(sa, sh.z), cell = kind == 3 ? reach / N : 2.0 * A * dist / N;
  if (cell * min(w, 1.0 - w) < 1.0 || (kind == 4 && cell < 5.0)) { float m = w > 0.75 ? 1.0 : 0.5; air = la * m; return lv * m; }
  if (kind == 3) return abs(fract(dist / cell - ph) - 0.5) < hf ? lv : 0.0;   // rings round the lamp, N in its reach
  float x = (atan(ac, al) / A * 0.5 + 0.5) * N;              // 0 … N across the beam, by angle: a cell's edge is a ray
  float col = abs(fract(x + ph) - 0.5);                      // from the middle of a column of the pattern
  // (a grille's two rows show both their columns; leaves let rays of uneven width through)
  bool ray = kind == 4 ? vnoise1(x * 1.7 + float((pk >> 9) & 255) * 3.1 + 0.4 * sin(6.2831853 * ph)) < 0.5 + (w - 0.5) * 0.65
           : (kind == 5 ? min(col, 0.5 - col) : col) < hf;
  air = ray ? la : 0.0;
  if (kind == 1) return ray ? lv : 0.0;                                // bars: blinds, slats
  // rows across the beam grow with the distance as its width does: a cell stays square (a slot: three times as long)
  float y = log(max(al, 0.25 * dist)) / log(1.0 + 2.0 * A / N * (kind == 5 ? 3.0 : 1.0));
  if (kind == 2) return max(col, abs(fract(y) - 0.5)) < hf ? lv : 0.0;   // grid: a lattice
  if (kind == 5) {                                           // slots: a grille, every other row half a cell over
    float r = floor(y);
    return abs(fract(x + ph + 0.5 * mod(r, 2.0)) - 0.5) < hf && abs(y - r - 0.5) < 0.38 ? lv : 0.0;
  }
  // leaves: in each cell a pointed leaf |v| < .42 (1 − u²) at a turn of its own, rocking with phase (one phase = one
  // sway); what is between them is lit. k = their size for a lit share of w (as far down as .2), m = px from the nearest
  float s = sqrt(-log(w)), k = min(s * (1.04 - 0.155 * s), 1.05), m = 9.0;
  ivec2 c0 = ivec2(floor(vec2(x, y)));
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 c = c0 + ivec2(i, j);
    float h = hash21(c + ivec2(((pk >> 9) & 255) * 131, 0)), h2 = fract(h * 57.31);
    float t = fract(h * 113.17) * 6.2831853 + 0.5 * sin(6.2831853 * (ph + h2)), sz = k * (0.75 + 0.35 * h);
    vec2 r = vec2(x, y) - (vec2(c) + 0.5 + (vec2(h, h2) - 0.5) * 0.7), a = vec2(cos(t), sin(t));
    float u = dot(r, a) / sz;
    if (abs(u) < 1.0) m = min(m, abs(r.y * a.x - r.x * a.y) - 0.42 * sz * (1.0 - u * u));
  }
  m *= cell;
  return m > 1.0 ? lv : m > -1.0 ? 0.5 * lv : 0.0;
}

// SCATTER: the light of a lamp that the air in front of a px sends to the eye, whatever the px's albedo. a = its strength here,
// 0 … 1, falloff × the solids between: resolved to the steps of gfx/air.js, or (levels n) to n even tones that are added, so a
// beam and the wedges cut into it are flat areas with an ordered seam of world px between them.
// Smooth (levels 0) it has no last tone to end in, so it dies away to nothing at the light's reach (lp.w).
float airFall(float d, vec4 lp) {
  float a = exp(-d / lp.z);
  if (abs(u_scat.y) > 0.5) return a;
  float z = exp(-lp.w / lp.z);
  return max(a - z, 0.0) / (1.0 - z);
}
float airGrain(vec2 w) {
  if (u_airK.w <= 0.0) return 0.0;
  vec2 q = vec2(w.x - u_airK.z * w.y, w.y) * u_airK.xy;
  return 0.6 * vnoise(q) + 0.4 * vnoise(q * 2.3 + 17.7) - 0.5;
}
const vec2 AIR_BEAM = ${vec2(AIR_STEPS.beam)}, AIR_HALO = ${vec2(AIR_STEPS.halo)};
void scatterAir(int i, vec3 rgb, float a, float kind) {
  float n = u_scat.y, f = u_ptPos[i].z;
  if (n > -0.5) { g_air += rgb * (n < 0.5 ? a * (1.0 + g_wob * u_ptW.x) : clamp(floor(a * n + 0.5 + (g_dith - 0.5) * min(n * a * u_scat.z / f, 1.0)), 0.0, n) / n); return; }
  bool beam = kind > 1.5 && kind < 2.5;
  float r = beam ? 1.0 : u_airH.x;
  f /= r; a = pow(a, r);                                     // (px over which it falls to 1 / e: a halo ends sooner than the light on surfaces)
  vec4 B = u_ptAir2[i];
  // light one sees through: outward the same light in fainter steps, of a beam a heart in a fainter mantle, with straight sides. What floats there and an
  // ordered seam move the borders between them. Where lamps meet each px belongs to the stronger one
  float push = 1.0 + (2.0 * g_grain * min(u_airK.w, 0.5 * f) + (g_order - 0.5) * min(u_scat.z, f)) / f, at = a * B.w * push;
  vec2 run = beam ? AIR_BEAM : AIR_HALO;
  float m = beam ? ${f3(AIR_STEPS.steps[1])} : ${f3(AIR_STEPS.steps[0])};
  bool heart = !beam || g_across < ${f3(AIR_STEPS.heart)} * push, core = heart && at > ${f3(AIR_STEPS.core)};
  float s = floor(min(1.0, (at - run.x) / (run.y - run.x)) * m + 0.5) / m * (heart ? 1.0 : ${f3(AIR_STEPS.mantle)}), v = a * B.z * s;
  if (s <= 0.0 || v <= g_airT.y) return;
  g_airT = vec2(a * B.z, v);
  g_airC = vec4(core ? u_ptAir[i].zw : u_ptAir[i].xy, B.xy);
  g_airS = s + (core ? 1.0 : 0.0);
}

// Falloff: u = e^(−d/falloff)·vis·N → value (see the header).
float pointValue(float u) {
  if (u_ptQ.x < -0.5) return u >= u_ptT.x ? u_ptV.x : u >= u_ptT.y ? u_ptV.y : u >= u_ptT.z ? u_ptV.z : 0.0;
  float end = u_ptT.z * u_ptQ.y;
  float v = u >= u_ptT.x ? u_ptV.x
          : u >= u_ptT.y ? mix(u_ptV.y, u_ptV.x, (u - u_ptT.y) / (u_ptT.x - u_ptT.y))
          : u >= u_ptT.z ? mix(u_ptV.z, u_ptV.y, (u - u_ptT.z) / (u_ptT.y - u_ptT.z))
          : u_ptV.z * clamp((u - end) / max(u_ptT.z - end, 1.0e-4), 0.0, 1.0);
  if (u_ptQ.x > 0.5) v = floor(v / u_ptV.x * u_ptQ.x + 0.5) * (u_ptV.x / u_ptQ.x);
  return v;
}

// TUBE: surface light at p of the segment lp.xy ± tb.xy, tb.z = 1 / tubeSpan (see the header). rgb = its colour × strength,
// sc = what the air scatters of it (that of its nearest point). front, open: as in pointLight.
// a px that stands BEFORE a lamp (nearer to the viewer than the lamp's own depth) has it at its back: none of its light on its face,
// some where its normal turns toward the lamp (to: unit vector), and some on the edge of its body (edgeTo): three px at most,
// where what comes next on the way to the lamp stands farther back. So a figure without normals has a lit outline too
float backLit(vec2 n, vec2 to) { return 1.5 * smoothstep(0.2, 0.75, dot(n, to)); }
float edgeTo(vec2 p, vec2 to, float zb) {
  ivec2 hi = textureSize(u_aux, 0) - 1;
  for (int k = 1; k <= 3; k++) {
    float q = floor(texelFetch(u_aux, clamp(ivec2(p + to * float(k)), ivec2(0), hi), 0).r * 255.0 + 0.5);
    if (q < 0.5 || q > zb + 3.0) return k == 1 ? 1.0 : k == 2 ? 0.7 : 0.35;
  }
  return 0.0;
}
// eb: how much of an edge the px is, −1 = it does not stand before the lamp
vec3 tubeLight(int id, vec2 p, vec2 n, bool solid, vec4 lp, vec3 rgb, vec3 tb, float uMin, float sc, float front, bool open, float eb) {
  float h = length(tb.xy);
  vec2 T = tb.xy / h, rel = p - lp.xy;
  float t0 = dot(rel, T), dp = length(rel - T * t0);          // px along the tube from its middle, px off its line
  float rr = min(lp.w, lp.z * log(1.0 / uMin));
  float near = length(vec2(dp, max(abs(t0) - h, 0.0)));
  if (near >= rr) return vec3(0.0);
  if (!open && near >= front) sc = 0.0;
  // the stretch of the tube in reach, a … a + w (centred on the px while it is inside: no beads along the tube)
  float half_ = sqrt(max(rr * rr - dp * dp, 0.0)), a = max(-h, t0 - half_), w = min(h, t0 + half_) - a;
  float nk = u_ptN.x, nr = max(0.5, min(nk, 0.75)), end = u_ptT.z * u_ptQ.y, s = 0.0, vs = 0.0, top = 0.0;
  bool bumpy = dot(n, n) > 0.001;
  for (int g = 0; g < 3; g++) {
    vec2 dg = T * (a + w * (float(g) + 0.5) / 3.0) - rel;    // to the middle of this third: its shadow ray
    float far = length(dg), run = far - front;
    float vis = front < 0.5 ? pointVis(p, p + dg, far, solid) : run > 0.0 ? pointVis(p, p + dg * (run / far), run, solid) : 1.0;
    vs += vis;
    if (vis <= 0.0) continue;
    for (int j = 0; j < ${TUBE_TAPS / 3}; j++) {
      vec2 dk = T * (a + w * (float(g * ${TUBE_TAPS / 3} + j) + 0.5) / ${TUBE_TAPS.toFixed(1)}) - rel;
      float r = length(dk), u = exp(-r / lp.z);
      if (g_thin > 0.0) u *= max(g_thin * (1.0 + nk * abs(dot(n, dk)) / max(r, 1.0)), eb > -0.5 ? max(backLit(n, dk / max(r, 1.0)), eb) : clamp(1.0 + nk * dot(n, dk) / max(r, 1.0), 1.0 - nr, 1.0 + nr));
      else if (eb > -0.5) u *= max(backLit(n, dk / max(r, 1.0)), eb);
      else if (bumpy && r > 1.0) u *= clamp(1.0 + nk * dot(n, dk / r), 1.0 - nr, 1.0 + nr);
      if (u < uMin) continue;
      u *= vis; top = max(top, u);
      s += u >= u_ptT.x ? u_ptV.x
         : u >= u_ptT.y ? mix(u_ptV.y, u_ptV.x, (u - u_ptT.y) / (u_ptT.x - u_ptT.y))
         : u >= u_ptT.z ? mix(u_ptV.z, u_ptV.y, (u - u_ptT.z) / (u_ptT.y - u_ptT.z))
         : u_ptV.z * clamp((u - end) / max(u_ptT.z - end, 1.0e-4), 0.0, 1.0);
    }
  }
  if (sc > 0.0) scatterAir(id, rgb * sc, airFall(near, lp) * vs / 3.0, 3.0);
  float v = s * w * tb.z * ${(1 / TUBE_TAPS).toFixed(9)};
  // flat levels (lights.levels) resolve the sum: per tap they would only blur
  if (u_ptQ.x > 0.5) v = floor(v / u_ptV.x * u_ptQ.x + 0.5) * (u_ptV.x / u_ptQ.x);
  else if (u_ptQ.x < -0.5) v = v >= 0.5 * (u_ptV.x + u_ptV.y) ? u_ptV.x : v >= 0.5 * (u_ptV.y + u_ptV.z) ? u_ptV.y : v >= 0.5 * u_ptV.z ? u_ptV.z : 0.0;
  v *= 1.0 + (g_dith - 0.5) * u_ptDith.x + g_wob * u_ptW.x;
  if (g_gloss > 0.0) g_spec += rgb * (vs / 3.0 * glossLevel(n, vec3(T * clamp(t0, -h, h) - rel, max(lp.z, 1.0))));
  return rgb * mix(vec3(1.0), u_ptNear, smoothstep(0.5 * (u_ptT.y + u_ptT.x), u_ptT.x, top)) * v;
}

// Surface light of all analytic lights (rgb). carrier: the pixel belongs to the HERO band (a spark barely lights the one
// who carries it). lit: the px takes surface light. air: 2 = beams may stand in front of it (they go to g_air), 1 = only where
// it is a lamp's own housing (front), 0 = none. A px behind the play plane has beams alone. The caller works both out once: do
// not test u_scat again in here (see rimPlane, issue #3).
vec3 pointLight(vec2 p, vec2 n, bool solid, bool carrier, float zb, bool lit, float air) {
  vec3 sum = vec3(0.0);
  // A FLOOR SEEN FROM ABOVE (env.lights.floor): a px stands rise px over the floor, one per depth byte it is nearer. It is
  // lit where its FOOT is: distance and shadow run along the floor from there to the lamp's foot (lp, which composite.js
  // has moved down by the lamp's lift ex.w), so a shadow lies on the ground and climbs a wall straight up
  bool onFloor = u_floor.x > 0.5;
  float rise = onFloor ? max(u_floor.x - zb, 0.0) : 0.0, flat_ = onFloor ? u_floor.y : 1.0, tall = onFloor ? inversesqrt(max(1.0 - flat_ * flat_, 0.04)) : 0.0;
  // (a face asks from 2.5 px in front of its foot: the rim of a slanted footprint goes in steps)
  vec2 ahead = onFloor ? vec2(n.x, n.y * flat_) * 2.5 : vec2(0.0);
  if (onFloor) { p.y += rise; p += ahead; solid = standsAt(ivec2(p), textureSize(u_scene, 0) - 1) >= 0.5; }
  // where the px looks, for the bounce: (0, 0) is up, but what stands on no footprint and gives no normal (a figure) shows its front
  vec3 look = rise > 1.5 && !solid && dot(n, n) < 0.001 ? vec3(0.0, 1.0, 0.0) : vec3(n, sqrt(max(1.0 - dot(n, n), 0.0)));
  float uMin = u_ptQ.x < -0.5 ? u_ptT.z : u_ptT.z * u_ptQ.y;
  bool open = air > 1.5 && !solid, stepped = air > 0.5 && u_scat.y < -0.5;
  float grain = g_grain, order = g_order;                    // what breaks the light in the air, at the px's place in the world
  for (int i = 0; i < MAX_POINTS; i++) {
    if (i >= u_ptCount) break;
    vec4 lp = u_ptPos[i], ex = u_ptExt[i], col = u_ptCol[i];
    bool lands = lit && ex.z > -0.5;                       // (land: false: a light for the air alone)
    float ez = ex.z > -0.5 ? ex.z : -1.0 - ex.z, za = floor(ez / 65536.0), zr = ez - za * 65536.0;
    if (zr > 0.5) { float zn = floor(zr / 256.0); if (zb < zn - 0.5 || zb > zr - zn * 256.0 + 0.5) continue; }   // on
    if (col.a > 3.5) {
      // light from afar: as strong all over what it falls on, no falloff, no march
      float end = abs(ex.y) - 8192.0;
      if (!lands || (ex.y > 0.5 && p.y < end) || (ex.y < -0.5 && p.y >= end)) continue;
      vec2 rel = p - g_mid - lp.xy, at = vec2(dot(rel, u_ptShape[i].xy), dot(rel, u_ptShape[i].zw)), to = vec2(cos(za * 0.02454369), sin(za * 0.02454369));
      float lv = paneLevel(int(floor(ex.w + 0.5)), at, u_ptShape[i], lp.z + lp.w * at.x + ex.x * at.y);
      if (lv <= 0.0) continue;
      if (g_gloss > 0.0) g_spec += col.rgb * (lv * glossLevel(n, vec3(to, 0.6)));
      if (dot(n, n) > 0.001) lv *= clamp(1.0 + u_ptN.x * dot(n, to), 0.5, 1.5);
      sum += col.rgb * (lv * u_ptV.x);                     // (as bright as a lamp of the same intensity at its core)
      continue;
    }
    bool before = zb < za - 0.5;                           // z: the px stands between the lamp and the viewer
    // FRONT: px round the lamp that are its own housing: its beam stands before them, and they stop none of its light
    float sf = ex.y < -0.5 ? -1.0 - ex.y : ex.y, front = floor(sf * 0.5);
    bool seen = open && (za < 0.5 || zb > za + 1.5);       // (a lamp with a depth of its own lights the air behind it)
    float sc = seen || (air > 0.5 && front > 0.5) ? (sf - 2.0 * front) * u_scat.x : 0.0;
    if (!lands && sc <= 0.0) continue;
    if (stepped && sc > 0.0) {
      g_grain = grain; g_order = order;
      if (front > 0.5) { vec2 at = floor(p - lp.xy); g_grain = airGrain(at); g_order = bayer4(ivec2(at)); }   // (a lamp on a body: it rides with it)
    }
    g_ray.x = -1.0;
    vec2 pm = before ? p : p - g_mid;                      // (what stands before the lamp is lit at its edges: px by px)
    vec2 d = lp.xy - pm, tip = -d, q = lp.xy;              // d: to where the light comes from · tip: from the tip of a spot's cone to the px
    if (col.a > 2.5) {
      vec2 hx = u_ptShape[i].xy, dn = d + hx * clamp(-dot(d, hx) / dot(hx, hx), -1.0, 1.0);     // to the tube's nearest point
      float eb = before ? edgeTo(p, dn / max(length(dn), 1.0), zb) : -1.0;
      vec3 spec = g_spec, tl = tubeLight(i, pm, n, solid, lp, col.rgb, u_ptShape[i].xyz, uMin, sc, front, seen, eb);
      if (lands) { sum += tl; if (eb > 0.0) g_edge += tl * eb; } else g_spec = spec;
      continue;
    }
    bool spot = col.a > 1.5;
    if (spot && ex.x > 0.0) {
      // WIDE: the tip lies ex.x px behind the glass, and the glass across the axis with the lamp's place in its middle. The light
      // of a px leaves it where the ray from the tip does; behind the glass there is none
      float al = dot(tip, u_ptShape[i].xy);
      if (al < 0.0) continue;
      tip += u_ptShape[i].xy * ex.x; d = -tip * (al / (al + ex.x)); q = pm + d;
    }
    float dist = length(d);
    if (!seen && dist >= front) sc = 0.0;
    float up = spot ? 0.0 : (ex.w - rise) * tall;          // on a floor: how far the lamp hangs over this px
    // distance in the pool's own shape (aspect = height / width); on a floor by its slant, and up to the lamp
    float de = length(vec3(d.x, d.y / ((spot ? 1.0 : ex.x) * flat_), up));
    if (de >= lp.w) continue;
    float ray = 1.0, cut = spot ? spotLevel(ex.w, u_ptShape[i], tip, length(tip), lp.w, ray) : 1.0;
    sc *= ray;
    if (sc <= 0.0 && (cut <= 0.0 || !lands)) continue;
    float u;
    if (ex.y < -0.5) {
      // soft: NO CORE — the light of a lamp that stands a little IN FRONT of the surface (height h): flat on top,
      // peaks at the SECOND step, a long gentle tail, u' = T.y · (1 + (s / h)²)^−1.5 with s = d / D, D = −ln(T.z) ·
      // falloff (where the plain falloff reaches the third step) and h chosen so u' = T.z at s = 1. The light's own
      // position is no brighter than the plateau round it: a light can stand ON a wall or land on a floor
      float s = de / (-log(u_ptT.z) * lp.z);
      float h2 = 1.0 / (pow(u_ptT.z / u_ptT.y, -2.0 / 3.0) - 1.0);
      u = u_ptT.y * pow(1.0 + s * s / h2, -1.5);
    } else u = exp(-de / lp.z);
    if (u < uMin && sc <= 0.0) continue;
    // form: point lights and sparks with lights.normal; pools with their own strength (rims that face the light are lit)
    float nk = col.a == 0.0 && u_ptW.z >= 0.0 ? u_ptW.z : u_ptN.x;
    float nr = max(0.5, min(nk, 0.75));
    // on a floor n is the way a face looks along the floor (0, 0 = up): a face that looks up as well turns from a lamp under it
    vec3 dn = vec3(d.x, d.y / flat_, min(up, 0.0));
    float nn = 1.0;
    if (dot(n, n) > 0.001 && dist > 1.0) {
      float sky = sqrt(max(1.0 - dot(n, n), 0.0)), facing = (dot(n, dn.xy) + sky * dn.z) / length(dn);
      nn = clamp(1.0 + nk * facing, 1.0 - nr, 1.0 + nr);
      if (dn.z < 0.0) nn *= mix(1.0, smoothstep(0.0, 0.6, facing), sky);     // (a pitched roof over a lantern)
    }
    float eb = 0.0;
    if (before) { vec2 to = d / max(dist, 1.0); eb = edgeTo(p, to, zb); nn = max(backLit(n, to), eb); }
    if (g_thin > 0.0) nn = max(nn, g_thin * (before ? 1.5 : dist > 1.0 ? 1.0 + nk * abs(dot(n, d)) / dist : 1.0));
    u *= nn;
    // on a floor the bounce of a lamp goes where its light goes: smooth, out to the lamp's reach, none on a side turned away
    float bo = onFloor && lands && col.a < 1.5 ? u_ptShape[i].x : 0.0;
    if (bo > 0.0) {
      vec3 to = vec3(d.x + ahead.x, (d.y + ahead.y) / flat_, up);
      float w = 1.0 - de * de / (lp.w * lp.w);
      bo *= w * w / max(de, u_ptShape[i].y) * smoothstep(-0.35, 0.0, dot(look, to) / max(length(to), 1.0));
    }
    if (u < uMin && sc <= 0.0 && bo < 0.002) continue;
    // (a face turned from the lamp has its own body in the way, however low that is)
    if (onFloor && col.a < 1.5 && dot(n, dn.xy) + sqrt(max(1.0 - dot(n, n), 0.0)) * up > 0.0) g_ray = vec2(rise, ex.w - rise);
    vec2 dq = d;                                           // the march: to the light, or as far as its housing
    float run = dist;
    if (front > 0.5) { run -= front; dq *= max(run, 0.0) / dist; q = pm + dq; }
    float vis = run > 0.0 ? pointVis(p, q, run, solid) : 1.0;
    if (u_misc.y > 0.0 && col.a > 0.0 && run > 0.0) {
      // penumbra: two more rays to the light's edges (± penumbra × distance, across the ray): the shadow of a solid
      // gets a half-tone band that widens with its distance from the receiver instead of a stepped hard wedge
      vec2 pr = vec2(-dq.y, dq.x) * u_misc.y;
      vis = (vis + pointVis(p, q + pr, length(dq + pr), solid) + pointVis(p, q - pr, length(dq - pr), solid)) * (1.0 / 3.0);
    }
    if (bo > 0.0) g_bounce += col.rgb * (bo * vis);
    // (a px in the air has no body of its own: what the march let through is what the air in front of it gets)
    if (sc > 0.0) { scatterAir(i, col.rgb * sc, airFall(de, lp) * vis, col.a); if (!lands || u < uMin || cut <= 0.0) continue; }
    if (u < uMin) continue;                                // (it came this far for its bounce)
    u *= vis;
    // gloss: the lamp's own colour where the surface mirrors it toward the viewer (never a spark on its carrier)
    if (g_gloss > 0.0 && !before && !(col.a < 0.0 && carrier)) g_spec += col.rgb * (vis * cut * glossLevel(n, vec3(d, max(abs(lp.z), 1.0))) * (col.a == 0.0 ? g_poolK : 1.0));
    float v = pointValue(u);
    if (col.a < 0.0 && carrier) v *= u_ptQ.z;
    if (col.a > 0.0) {
      // a point light: the smooth falloff is dithered in WORLD space — where the palette would draw a closed contour
      // arc on a bare surface it draws an ordered-dither seam that stays on the surface — and bent by the wobble
      v *= 1.0 + (g_dith - 0.5) * u_ptDith.x + g_wob * u_ptW.x;
    } else {
      // a spark MOVES: flat levels, so the moving pool changes pixels at two or three ring edges instead of along every
      // palette contour; the edges are bent by the world-fixed wobble and carry a narrow ordered seam. Pools of plain
      // lights STAND: their own levels / dither / wobble (lights.pool.*; levels 0 = smooth, the palette resolves the
      // falloff per material).
      bool pl = col.a == 0.0;
      float lvN = pl ? u_poolQ.x : u_ptDith.y;
      v *= 1.0 + g_wob * (pl ? u_poolQ.z : u_ptW.y);
      if (lvN > 0.5) v = floor(v / u_ptV.x * lvN + 0.5 + (g_dith - 0.5) * (pl ? u_poolQ.y : u_ptDith.z)) * (u_ptV.x / lvN);
      if (pl) v *= g_poolK;
    }
    if (cut < 1.0) v *= cut;
    // optional extra tint next to the light (lights.tintNear), plain light colour further out
    sum += col.rgb * mix(vec3(1.0), u_ptNear, smoothstep(0.5 * (u_ptT.y + u_ptT.x), u_ptT.x, u)) * v;
    if (eb > 0.0) g_edge += col.rgb * (v * eb);
  }
  return sum;
}
`;

/**
 * The composite's fragment shader. Beside the 'point' light the header describes:
 * SPOT (u_ptCol.a = 2, spotLevel): a point light seen through a cone and a cookie. Both are cuts, 1 or 0, with one half
 * step on the cone's rim (`edge` px) and round leaves: a px outside costs no march, and as the beam turns a px changes
 * only where an edge passes it. The cookie is drawn in the beam (rays and rows from the lamp), so it turns with it.
 * TUBE (u_ptCol.a = 3, tubeLight): the falloff averaged along the part of a segment in reach, each third of the taps with
 * its own march to the middle of that third, so a post by the tube leaves a half-toned shadow. Scaled (tubeSpan) so
 * that beside its middle the tube is as bright as a point light's core.
 * PANE (u_ptCol.a = 4, paneLevel): light from afar that fell through an opening and lies on a plane: a parallelogram of the
 * screen with the opening's picture in it, one strength all over, its edges softer the longer the light's way was.
 * ON (u_ptExt.z, any kind): only px whose depth byte lies in the light's range take it.
 * Z (u_ptExt.z, any kind, not on a floor): the depth the lamp itself stands at. A px nearer than that is lit from behind (backLit).
 * SCATTER (u_ptExt.y, any kind; u_scat): the light shows in the air as a beam or a halo. That air stands at the lamps' own
 * plane, the play plane, and scrolls with it: it is seen in front of every px farther than u_scat.w that is no solid, the
 * back wall, the layers behind it and the sky alike. It is added last, over their haze, and changes no light of theirs.
 * Solids cut wedges into it: it takes the surface term's own march.
 */
export const COMPOSITE_FS = /* glsl */`${HEADER}
${HDR_FLAG}
#define MAX_AREAS ${MAX_AREAS}
${SRGB}
${OKLAB_L}
${DEPTH}
${BAYER}
${NOISE}
float parallaxOf(float z) { return PARALLAX_OF(z); }
${SCROLL_CLASS}
${HOME_VIEW}
${LAMPS}
uniform ivec2 u_clsScroll[MAX_CLS];   // per scroll class: layer px = buffer px + scroll (world px on the play plane)
uniform vec2 u_clsPar[MAX_CLS];       // per scroll class: parallax
uniform vec2 u_camRange;              // camera travel of the scene (px)
uniform vec2 u_farPar;                // parallax of the far layer (the frozen light's own space)
uniform vec4 u_frz;                   // frozen light: xy = 1 / atlas size (half-res texels), z = on
uniform vec4 u_frzBand[MAX_CLS];      // per scroll class: band y (texels), width, height, 1 = the class has a band
uniform int u_frzCls;                 // >= 0: every pixel reads THIS class's band at its position there (overlay mode)
uniform vec4 u_giFar;                 // rgb = constant GI behind the play plane, a = rigid background on
uniform sampler2D u_albedo;
uniform sampler2D u_sunTex;
uniform sampler2D u_giTex;
uniform sampler2D u_giDir;
uniform sampler2D u_shaftsTex;
uniform vec2 u_invBuf;
uniform vec2 u_camera;      // integer world px of buffer pixel (1,1)
uniform vec3 u_ambNear;
uniform vec3 u_ambFar;
uniform vec3 u_sunColor;    // colour × intensity
uniform vec3 u_ambNearF;    // ambient / sun colour for pixels BEHIND the play plane: dimmed by the scene's constant
uniform vec3 u_ambFarF;     //   darkness only (env.darkFar), never by env.dark, so the background does not re-tone
uniform vec3 u_sunColorF;   //   when the darkness of the place an actor stands in changes
uniform vec4 u_sun;         // toLight.x, toLight.y, wrap, face (share of the key a camera-facing px gets)
uniform vec4 u_sunAt;       // env.sun.at: the sun's place in home-view px, z > 0 = on, w = 1 / reach²
uniform vec4 u_gi;          // intensity, depthFalloff, normal strength, direction source (0 gradient, ±1 texture)
uniform vec4 u_light;       // fgLight, emissiveGain, bands, skyGain
uniform vec3 u_fogNear;
uniform vec3 u_fogFar;
uniform vec4 u_fog;         // density, start, heightFalloff, mist
uniform vec4 u_fog2;        // height base y (world px), 1/height range, 1/mist scale, w unused
uniform vec3 u_shaft;       // zNear, zFar, gain
uniform vec4 u_shaftCol;    // rgb = shaft colour × intensity × 0.4 (what the pass multiplies its amount by), a = beam contrast
uniform vec4 u_shaftQ;      // x levels (0 = smooth, as rendered), y amount of the top level, z far-sun well lo, w far-sun well hi
uniform vec4 u_barA;        // env.shafts.bars: x count (0 = off), y width px (across the light), z pitch px, w widening per px travelled
uniform vec4 u_barB;        // xy = unit direction the light travels, zw = layer px where the middle of the group starts
uniform vec4 u_barC;        // x length px (0 = no end), y width variation (0..1), z seed, w ordered-dither edge px (0 = hard)
uniform vec4 u_barD;        // x = depth of the bars' plane (px behind it receive), y levels, z amount of the top level, w unused
uniform vec4 u_far;         // x farWell (0..1), y lit-clamp, z unused, w fog.form (share of the key's modelling kept through fog)
uniform vec4 u_warm;        // warm cap: x clamp, y shoulder knee (fraction of the clamp), zw r/g ratio range (z >= w: off)
uniform vec4 u_beamA;       // x 1/scale (0 = threshold the half-res beams instead), yzw = octave phases
uniform vec4 u_beamB;       // xy = toward the light (parallel) or origin px (radial), zw = lateral origin px
uniform vec4 u_beamC;       // x radial (0/1), y reference radius, z breathe amplitude, w breathe phase
uniform vec4 u_frame;       // rgb = colour to output for z < a (already grade-inverted), a = env.frame's z (0 = off)
uniform vec4 u_far2;        // x = 1: behind the play plane the occ byte is KEY SHADE (env.sun.farShadow), y = key share in
                            // full shade, z = ambient.form (the fill models normals: up-facing lighter), w = fog.hue
uniform vec4 u_actor;       // rgb = least light an actor pixel receives (linear), a = on
uniform vec4 u_toe;         // rgb = the darkest a lit pixel gets (linear), a = on
uniform int u_areaCount;
uniform vec4 u_area[MAX_AREAS];      // xy = world px of the glow's base (centre), z = half width px, w = height px
uniform vec4 u_areaCol[MAX_AREAS];   // rgb = linear light added at the core level (colour × gain × level), a = onMaterial share
uniform vec4 u_areaK[MAX_AREAS];     // x = shape (0 column, 1 pool) + 2 × depth range (near byte × 256 + far byte, 0 = all), y = share kept per background band further back,
                                     // z = wobble of a pool's edge, w unused
uniform vec3 u_areaLv[8];   // the levels from the core outward: share of u_areaCol, radius, height of its column
uniform int u_areaNl;       // how many there are (3 unless env.areaGlow.levels names more)
uniform float u_areaSky;    // share of every area that shows on open sky (areaGlow.sky)
uniform vec4 u_rim;         // xy = whole-px step toward the rim light, z = width px (1 … 4), w = 1: the foreground takes it too (2: against the play plane as well)
uniform vec4 u_rimCol;      // rgb = rim colour × gain (linear), a = 1 when env.rim is on
uniform vec4 u_rimK;        // x = share of the neighbour's own emissive light, y = share of the area glow there, z = 0 (albedo × rim) or 1 + rim.solid (the line), w = luminance the rim stops under (0 = none)
uniform vec4 u_rimP;        // the rim as a LIT PLANE (rim.plane): xy = px wide on an edge facing the light along x / y, signed toward the
                            // light (0 = that axis takes none), z = least member thickness px (0 = off: the edge / line rim), w unused
uniform ivec4 u_rimExt;     // the play layers' extent in buffer px, inclusive (x0, y0, x1, y1): a neighbour outside it is never an open edge
uniform vec4 u_fogL[3];     // rgb = flat fog colour of bg1 / bg2 / bg3 (dimmed by the scene's darkness), a = 1 when set
uniform vec4 u_fogLK[3];    // x = 0 the one curve, 1 own density (y), 2 own fog share (y)
uniform sampler2D u_darkMap; // R8 darkness map of the scene: one texel per tile, world space; 1 = env.dark in full
uniform vec4 u_darkRect;    // xy = world px of the map's top-left corner, zw = 1 / the map's size in px
uniform vec4 u_dark;        // x = env.dark (what a map value of 1 stands for), y = darkAmbient, z = the sky scale the GI pass
                            // traced with (one per scene), w = 1 while a map is set (0: the uniforms are already dimmed)
uniform vec3 u_giSky;       // env.gi.sky × that sky scale: the most skylight a GI texel can hold
uniform vec4 u_skyA;        // rgb = sky top (linear), a = flat levels of the well (0 = off: the sky pass's gradient as written)
uniform vec4 u_skyB;        // rgb = sky bottom, a = dither between two levels (share of a level)
uniform vec4 u_skyG;        // rgb = glow colour, a = 1: u_skyRamp holds the colour of each level
uniform vec4 u_skyP;        // xy = glow centre (home view px), zw = 1 / radius x, y (px)
uniform vec4 u_skyQ;        // xy = parallax the glow centre scrolls with per axis, z = view height px, w unused
uniform vec3 u_skyRamp[4];  // linear colour of level 1 … 4 (u_skyG.a = 1)
uniform vec4 u_toe2;        // x = how far the toe follows the albedo (0 = off), y = 1 / reference albedo luma, z = fog cut per unit
                            // of a background pixel's emissive (0 = off), w = lower limit of the albedo term (−1 … 0)
uniform vec4 u_ambL[3];     // rgb = ambient of bg1 / bg2 / bg3 pixels (already dimmed by the scene's darkness), a = 1 when set
uniform sampler2D u_mat;    // gMat: r = material id, g = ao
uniform sampler2D u_matTab; // MAT_MAX × 4: gfx/material.js materialBytes
uniform sampler2D u_lampTex;        // env.lamps: what they give the px of each background layer, in its own px (LAMP_MAP_FS)
uniform sampler2D u_still;          // u_aux as the painted layers left it, before anything that moves was drawn (gbuffer.js still); u_aux itself without rim.plane
uniform vec4 u_lampBand[MAX_CLS];   // per scroll class: xy = first layer px of its band, z = the band's row in the map, w = rows (0 = no lamps)
uniform float u_lampK;              // the map's scale (0 = none)
uniform vec4 u_matK;        // x = 1 while materials or ao are in use, y = occlusion.fill, z = occlusion.key, w = luminance the gloss stops under (0 = none)
uniform vec4 u_unlit;       // undo of the grade for an unlit px: x = 1 / contrast, yzw = 1 / (exposure × tint)
uniform int u_mode;
out vec4 o;
uniform float u_giRange;    // 0 = u_giTex holds linear fluence; > 0 = RGBA8 sqrt-encoded (rgb·rgb·range)

vec3 giFetch(vec2 uv) {
  vec3 g = textureLod(u_giTex, uv, 0.0).rgb;
  return u_giRange > 0.0 ? g * g * u_giRange : g;
}

vec3 bandLight(vec3 L, float n, float thr) {
  float l = max(max(L.r, L.g), L.b);
  if (l <= 1e-5) return L;
  float s = sqrt(l);                                        // band on a perceptual axis
  float q = max(floor(s * n + 0.5 + (thr - 0.5) * 0.6), 0.0) / n;
  return L * (q * q / l);
}

// Shaft light at this pixel; amt = raw amount (0 … ~1) for the far-sun term.
// Frozen (u_frz.z): the band of a scroll layer read at the layer position llp (px), beams measured there too;
// else the per-frame pass at the screen position.
vec3 shaftLight(vec2 uv, vec2 llp, vec4 band, out float amt) {
  vec4 sh;
  if (u_frz.z > 0.5) {
    if (band.w < 0.5) { amt = 0.0; return vec3(0.0); }
    vec2 t = clamp((llp + 1.5) * 0.5, vec2(0.5), band.yz - 0.5);
    sh = textureLod(u_shaftsTex, (t + vec2(0.0, band.x)) * u_frz.xy, 0.0);
  } else sh = textureLod(u_shaftsTex, uv, 0.0);
  amt = sh.a;
  if (u_barA.x > 0.5) {
    // env.shafts.bars: a few slanted bars in the px's OWN layer (rigid), in whole levels. sh.a is the transmittance
    // from this px toward the light (shafts.js): under a half, something stands in the bar here and it is cut.
    vec2 rel = llp + 0.5 - u_barB.zw;                       // layer px centre, from where the group starts
    float s = dot(rel, u_barB.xy);                          // px travelled along the light
    float a = dot(rel, vec2(u_barB.y, -u_barB.x)) + 0.5 * (u_barA.x - 1.0) * u_barA.z;   // px across it, bar 0 at 0
    float dth = u_barC.w > 0.0 ? (bayer4(ivec2(llp)) - 0.5) * u_barC.w : 0.0;
    float i = clamp(floor(a / u_barA.z + 0.5), 0.0, u_barA.x - 1.0);
    float hw = 0.5 * u_barA.y * (1.0 + u_barC.y * (hash21(ivec2(int(i) + 31, int(u_barC.z) + 113)) * 2.0 - 1.0)) + 0.5 * u_barA.w * max(s, 0.0);
    float lv = u_barD.y;
    if (u_barC.x > 0.0) lv = clamp(ceil(u_barD.y * (1.0 - (s + dth) / u_barC.x)), 0.0, u_barD.y);
    bool on = s + dth >= 0.0 && abs(a - i * u_barA.z) + dth < hw && sh.a >= 0.5;
    amt = on ? lv / u_barD.y : 0.0;
    return u_shaftCol.rgb * (amt * u_barD.z * u_shaft.z);
  }
  if (u_shaftQ.x < 0.5 || sh.a <= 1e-5) return sh.rgb * u_shaft.z;
  float q = min(floor(sh.a / u_shaftQ.y * u_shaftQ.x + 0.5), u_shaftQ.x + 1.0) * (u_shaftQ.y / u_shaftQ.x);
  float fb;
  if (u_beamA.x > 0.0) {
    // the pass's beam pattern (shafts.js stage 2) re-evaluated per full-res pixel and made binary
    vec2 p = u_frz.z > 0.5 ? llp + 1.5 : gl_FragCoord.xy;
    float a;
    if (u_beamC.x > 0.5) { vec2 rel = p - u_beamB.xy; a = atan(rel.x, rel.y) * u_beamC.y; }
    else a = dot(p - u_beamB.zw, vec2(-u_beamB.y, u_beamB.x));
    a *= u_beamA.x;
    float b = 0.46 * vnoise1(a + u_beamA.y) + 0.24 * vnoise1(a * 2.37 + u_beamA.z) + 0.30 * vnoise1(a * 0.41 + u_beamA.w);
    fb = 1.0 + u_shaftCol.a * (b >= 0.5 ? 1.0 : -1.0);
    if (u_beamC.z > 0.0) fb *= 1.0 + u_beamC.z * sin(u_beamC.w + 12.566 * vnoise1(a * 0.37 + 5.3));
  } else {
    float base = luma(u_shaftCol.rgb) * sh.a;
    float beam = base > 1e-6 ? luma(sh.rgb) / base : 1.0;   // 1 ± contrast (+ motes) as rendered at half res
    fb = 1.0 + u_shaftCol.a * (beam >= 1.0 ? 1.0 : -1.0);
  }
  return u_shaftCol.rgb * (q * fb * u_shaft.z);
}

// linear rgb → Oklab, and back (what lies outside the gamut is cut at 0)
vec3 okOf(vec3 c) {
  vec3 l = pow(max(vec3(dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929)), dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566)), dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005))), vec3(0.0)), vec3(1.0 / 3.0));
  return vec3(dot(l, vec3(0.2104542553, 0.7936177850, -0.0040720468)), dot(l, vec3(1.9779984951, -2.4285922050, 0.4505937099)), dot(l, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
vec3 okTo(vec3 q) {
  vec3 l = vec3(q.x + 0.3963377774 * q.y + 0.2158037573 * q.z, q.x - 0.1055613458 * q.y - 0.0638541728 * q.z, q.x - 0.0894841775 * q.y - 1.2914855480 * q.z);
  l = l * l * l;
  return max(vec3(dot(l, vec3(4.0767416621, -3.3077115913, 0.2309699292)), dot(l, vec3(-1.2684380046, 2.6097574011, -0.3413193965)), dot(l, vec3(-0.0041960863, -0.7034186147, 1.7076147010))), vec3(0.0));
}

// What the lit air adds over c, the px behind it (CPU twin: gfx/air.js layLitAir). In steps: a lit px lies between c and the lamp's tone, which has
// the light and dark of c. Bright ground swallows it.
// Only added (levels 0 … n), an amber lamp's light over a dark blue makes a brown before it makes a glow: so where it is faint against c
// it takes on c's own hue (its brightness unchanged), where it is strong its own.
vec3 airOver(vec3 c) {
  if (g_airT.y > 0.0) {
    vec3 q = okOf(c);
    float y = luma(c), shown = g_airT.x / (g_airT.x + 0.7 * y * (1.0 + 4.0 * y)), core = g_airS > 1.0 ? 1.0 : 0.0, s = (g_airS - core) * smoothstep(0.1, 0.5, shown);
    vec4 k = core > 0.5 ? vec4(${[1].flatMap((s) => [AIR_STEPS.tone[s], AIR_STEPS.behind[s], AIR_STEPS.least[s], AIR_STEPS.most[s]]).map(f3).join(', ')}) : vec4(${[0].flatMap((s) => [AIR_STEPS.tone[s], AIR_STEPS.behind[s], AIR_STEPS.least[s], AIR_STEPS.most[s]]).map(f3).join(', ')});
    float top = g_airC.w, x = min(1.0, top / 0.8) * max(k.z, k.x + k.y * q.x), room = max(0.01, k.w * (1.0 - top));
    float L = max(q.x, min(0.97, max(q.x + 0.03, x > top ? top + room * (1.0 - exp((top - x) / room)) : x)));
    vec2 tone = g_airC.xy * min(1.0, (1.0 - L) / max(0.02, 1.0 - top)) + q.yz * (0.45 - 0.33 * g_airC.z);   // (no lighter colour is as rich as the lamp's own)
    if (abs(u_airH.z) + abs(u_airH.w) > 0.0) tone = mix(u_airH.zw, tone, s);       // (faint light has the hue of the water it came through)
    return okTo(vec3(mix(q.x, L, ${f3(AIR_STEPS.dense)} * s), mix(q.yz, tone, pow(s, ${f3(AIR_STEPS.late)})))) - c;   // (a step lies between the ground and that tone, its hue behind its light)
  }
  float a = luma(g_air), b = luma(c);
  return a > 0.0 && b > 0.0 ? mix(g_air, c * (a / b), u_ptDith.w * b / (a + b)) : g_air;
}

// What haze (l: shafts, a glow in the sky) adds over c (CPU twin: gfx/air.js hazeOver). As bright as light that is only added; but where the
// light has a colour of its own it keeps it, so a little gold over blue is a dull gold and not the grey between the two.
vec3 hazeOver(vec3 c, vec3 l) {
  float a = luma(l), b = luma(c), top = max(max(l.r, l.g), l.b);
  if (a <= 0.0 || b <= 0.0) return l;
  float own = smoothstep(0.1, 0.5, 1.0 - min(min(l.r, l.g), l.b) / top), w = a / (a + b * (1.0 - 0.6 * own));
  return (a + b) * mix(c / b, l / a, w) - c;
}

// Area glow at the layer position lp of a pixel of scroll class cls (see the header): flat levels per area, the
// brightest area per channel. mat = what the landed share (onMaterial) is multiplied by (the layer's albedo × 4; 1 on
// sky px), zb = the px's depth byte: which areas land there at all (on), and how many bands behind the back wall it is
// (falloff: 0 the wall, 1 … 3 bg1 … bg3, 4 the sky).
vec3 areaGlow(vec2 lp, int cls, vec3 mat, float zb) {
  vec3 g = vec3(0.0);
  vec2 par = u_clsPar[cls];
  float z = zb / 255.0, band = zb > 254.5 ? 4.0 : z <= Z_BG_START ? 0.0 : z < Z_BG_SPLIT1 ? 1.0 : z < Z_BG_SPLIT2 ? 2.0 : 3.0;
  for (int i = 0; i < MAX_AREAS; i++) {
    if (i >= u_areaCount) break;
    vec4 pt = u_area[i], k = u_areaK[i];
    float on = floor(k.x * 0.5), zn = floor(on / 256.0);
    if (on > 0.5 && (zb < zn - 0.5 || zb > on - zn * 256.0 + 0.5)) continue;   // area.on: only px in that depth range
    // the point's place on this layer: where it lines up with the play plane at the point's home camera
    vec2 hc = clamp(pt.xy - VIEW_HALF, vec2(0.0), u_camRange);
    vec2 d = lp + 0.5 - (pt.xy - hc * (vec2(1.0) - par));
    float lv = 0.0;
    if (k.x - 2.0 * on > 0.5) {
      // a pool: nested flat ellipses round the point (pt.zw = half width, half height); the edge is bent by a
      // noise of the pixel's own layer position, so the levels are patches of light and not clean discs
      float e = length(d / pt.zw);
      if (e >= 1.5) continue;
      // (the noise is offset by the point's own place, never by its index in the list: an area keeps its edge when
      // others are added, dropped or reordered, and two identical areas are one)
      // (k.w: the noise cell of a frame that is not 640 × 360-class, 1 / px; 0 = the 9 px cell)
      if (k.z > 0.0) e *= 1.0 + k.z * ((k.w > 0.0 ? vnoise(lp * k.w + pt.xy * vec2(0.37, 0.61)) : vnoise(lp * (1.0 / 9.0) + pt.xy * vec2(0.37, 0.61))) - 0.5);
      for (int j = 0; j < 8; j++) { if (j >= u_areaNl) break; if (e < u_areaLv[j].y) { lv = u_areaLv[j].x; break; } }
    } else {
      float ax = abs(d.x) / pt.z, up = -d.y / pt.w;        // up: 0 at the base, 1 at the top of the glow
      if (up < -0.1 || up >= 1.0 || ax >= 1.0) continue;
      up = max(up, 0.0);
      // nested tapering columns, each one flat
      for (int j = 0; j < 8; j++) { if (j >= u_areaNl) break; if (ax < u_areaLv[j].y * pow(max(1.0 - up / u_areaLv[j].z, 0.0), 0.6)) { lv = u_areaLv[j].x; break; } }
    }
    vec4 col = u_areaCol[i];
    vec3 c = col.rgb * lv;
    if (k.y != 1.0 && band > 0.5) c *= pow(k.y, band);     // weaker on every band further back
    if (col.a > 0.0) c *= mix(vec3(1.0), mat, col.a);      // the share that lands on the layer's material
    g = max(g, c);
  }
  return band > 3.5 ? g * u_areaSky : g;
}

// is buffer px q beyond the play layers' own extent (the world's end)? What shows there is not behind an edge.
bool rimBeyond(ivec2 q) { return q.x < u_rimExt.x || q.y < u_rimExt.y || q.x > u_rimExt.z || q.y > u_rimExt.w; }

// ---- the rim as a LIT PLANE (rim.plane; see the header)
#define RIM_T 24
// rimPlane: this px is of the painted scene, so its mass is measured there, without what moves. A figure that stands under a
// thin bar does not make it thick, and one before a wall's lit top takes nothing from it: no rim follows it about
bool g_still = false;
// is buffer px q OPEN to a rim receiver: a background layer or the sky (fgAll: anything behind the foreground)?
bool rimOpen(ivec2 q, ivec2 hi, bool fgAll, out vec4 na) {
  na = g_still ? texelFetch(u_still, clamp(q, ivec2(0), hi), 0) : texelFetch(u_aux, clamp(q, ivec2(0), hi), 0);
  if (rimBeyond(q)) return false;                           // past the end of the world: not an edge
  float nzb = floor(na.r * 255.0 + 0.5), nz = nzb / 255.0;
  return nzb > 0.5 && (fgAll ? nz >= PLAY_Z_MIN : nz > Z_BEHIND);
}
// One px axis: s = the whole-px step toward the light along it, w = px the rim is wide there, T = least thickness.
// true = px is within w px of an open px that way AND its mass is ≥ T px into the mass and ≥ T px along the edge, on
// the px's own row and on the row T px in.
bool rimAxis(ivec2 px, ivec2 s, int w, int T, ivec2 hi, bool fgAll, out ivec2 q, out vec4 na) {
  int k = 0;
  for (int i = 1; i <= 4; i++) {
    if (i > w) break;
    if (rimOpen(px + s * i, hi, fgAll, na)) { k = i; break; }
  }
  if (k == 0) return false;
  q = clamp(px + s * k, ivec2(0), hi);
  vec4 t;
  // The thickness is counted INSIDE the world: a px beyond the play layers' extent is neither open nor mass, so it
  // ends a run and adds nothing to it (a member that only touches the world's end is as thin as it shows)
  for (int j = 1; j <= RIM_T; j++) {                         // into the mass (away from the light)
    if (j > T - k) break;
    if (rimBeyond(px - s * j) || rimOpen(px - s * j, hi, fgAll, t)) return false;
  }
  // along the edge: the member's width on the px's own row AND on the row T px into the mass. A thin member standing
  // under a thin one (a strand or a post under a bar, a comb of strands) is deep on its own column and long on the
  // bar's row, yet narrow on the far row: neither is a mass
  ivec2 p = abs(s.yx);
  for (int r = 0; r < 2; r++) {
    ivec2 o = r == 0 ? px : px - s * max(T - k, 0);
    int run = 1;
    for (int j = 1; j < RIM_T; j++) { if (run >= T || rimBeyond(o + p * j) || rimOpen(o + p * j, hi, fgAll, t)) break; run++; }
    for (int j = 1; j < RIM_T; j++) { if (run >= T || rimBeyond(o - p * j) || rimOpen(o - p * j, hi, fgAll, t)) break; run++; }
    if (run < T) return false;
  }
  return true;
}
// Rim colour is gated once by the callers of rimLight (u_rimCol.a > 0.5). Do not repeat that compare inside these
// two functions: on ANGLE D3D11 it makes FXC recurse until the GPU process overflows its stack, so composite fails
// to link (issue #3).
vec3 rimPlane(ivec2 px, float z) {
  if (z > Z_BEHIND || (u_rim.w < 0.5 && z < PLAY_Z_MIN)) return vec3(0.0);
  ivec2 hi = textureSize(u_aux, 0) - 1, q;
  bool fgAll = u_rim.w > 1.5 && z < PLAY_Z_MIN;
  int T = int(u_rimP.z + 0.5), wx = int(abs(u_rimP.x) + 0.5), wy = int(abs(u_rimP.y) + 0.5);
  vec4 na;
  g_still = texelFetch(u_still, px, 0).r == texelFetch(u_aux, px, 0).r;
  bool hit = wy > 0 && rimAxis(px, ivec2(0, u_rimP.y > 0.0 ? 1 : -1), wy, T, hi, fgAll, q, na);
  if (!hit) hit = wx > 0 && rimAxis(px, ivec2(u_rimP.x > 0.0 ? 1 : -1, 0), wx, T, hi, fgAll, q, na);
  if (!hit) return vec3(0.0);
  float nzb = floor(na.r * 255.0 + 0.5), nz = nzb / 255.0;
  vec3 r = u_rimCol.rgb;
  if (nz <= Z_BEHIND) return r;
  // (not through something that moves and stands before that neighbour now: the colour there is its own)
  if (u_rimK.x > 0.0 && na.g > 0.0 && texelFetch(u_aux, q, 0).r == na.r) r += srgbToLinear(texelFetch(u_albedo, q, 0).rgb) * (na.g * 4.0 * u_light.y * u_rimK.x);
  if (u_rimK.y > 0.0 && u_areaCount > 0) {
    int nc = scrollClass(nzb);
    r += areaGlow(vec2(q + u_clsScroll[nc]), nc, vec3(1.0), nzb) * u_rimK.y;
  }
  return r;
}


// Rim light of a play-plane or foreground px (env.rim; see the header): its colour when a neighbour toward the light
// is behind the play plane, plus what bleeds through from that neighbour. × the receiver's albedo by the caller.
vec3 rimLight(ivec2 px, float z) {
  if (u_rimP.z > 0.5) return rimPlane(px, z);              // rim.plane: the lit plane instead of the edge
  if (z > Z_BEHIND || (u_rim.w < 0.5 && z < PLAY_Z_MIN)) return vec3(0.0);
  ivec2 st = ivec2(u_rim.xy), hi = textureSize(u_aux, 0) - 1;
  if (rimBeyond(px)) return vec3(0.0);                     // a px that is itself past the world's end has no edge
  // the world ends at the play layers' extent: a neighbour past it is read at the nearest px inside, so the face the
  // world's end cuts meets only its own mass (no rim) and an edge that runs up to the end keeps its rim to the last px
  ivec2 lo = max(ivec2(0), u_rimExt.xy), up = min(hi, u_rimExt.zw);
  // rim.fg 'all': a foreground px stands against whatever is behind the foreground (the play plane too)
  bool fgAll = u_rim.w > 1.5 && z < PLAY_Z_MIN;
  for (int k = 1; k <= 4; k++) {
    if (float(k) > u_rim.z + 0.5) break;
    ivec2 q = clamp(px + st * k, lo, up);
    vec4 na = texelFetch(u_aux, q, 0);
    float nzb = floor(na.r * 255.0 + 0.5), nz = nzb / 255.0;
    if (nzb < 0.5 || (fgAll ? nz < PLAY_Z_MIN : nz <= Z_BEHIND)) continue;   // still the play plane / foreground: look one px further
    vec3 r = u_rimCol.rgb;
    if (nz <= Z_BEHIND) return r;                          // (fg 'all') a play-plane neighbour: the rim colour, no bleed
    if (u_rimK.x > 0.0 && na.g > 0.0) r += srgbToLinear(texelFetch(u_albedo, q, 0).rgb) * (na.g * 4.0 * u_light.y * u_rimK.x);
    if (u_rimK.y > 0.0 && u_areaCount > 0) {
      int nc = scrollClass(nzb);
      r += areaGlow(vec2(q + u_clsScroll[nc]), nc, vec3(1.0), nzb) * u_rimK.y;
    }
    return r;
  }
  return vec3(0.0);
}

// The rim on its receiver: c + rim × albedo, of which the share rim.solid is the light's own colour whatever the
// albedo; then held under the bloom threshold (u_rimK.w > 0), unless the px was over it before the rim.
vec3 rimAdd(vec3 c, vec3 albedo, vec3 r) {
  vec3 v = c + r * mix(albedo, vec3(1.0), max(u_rimK.z - 1.0, 0.0));
  if (u_rimK.w > 0.0) {
    float cap = max(u_rimK.w, luma(c)), m = luma(v);
    if (m > cap) v *= cap / m;
  }
  return v;
}

// an unlit px: the tone t (sRGB) with the grade undone
vec3 unlitTone(vec3 t) { return srgbToLinear(clamp((t - 0.5) * u_unlit.x + 0.5, 0.0, 1.0)) * u_unlit.yzw; }

// a px of material id that keeps to a ramp, under a light: its lightness goes as far along the ramp as the light takes the ramp's
// middle. which: the ramp the colour of the light asks for, 0 … 2
vec3 onRamp(vec3 albedo, vec3 light, int id, out float which) {
  vec4 own = texelFetch(u_matTab, ivec2(id, 3), 0), of = texelFetch(u_matTab, ivec2(id, 2), 0) * 255.0;
  vec3 mid = srgbToLinear(own.rgb), v = albedo * light + mid * 0.002;      // (its hue still counts under a thick veil)
  float to = clamp(okL(albedo) + (okL(mid * light) - okL(mid)) * own.a * 15.9375, 0.0, 1.0) / max(okL(v), 1.0e-4);     // (black paint on a black ramp: 0 / 0)
  which = 0.0;
  if (of.r > 0.5) {
    vec3 q = log(max(light, vec3(1.0e-4)));
    vec2 hue = vec2(q.r - q.g, q.b - q.g);
    float d = length(hue), e = distance(hue, (of.rg - 128.0) / 32.0);
    if (e < d) { d = e; which = 1.0; }
    if (of.b > 0.5 && distance(hue, (of.ba - 128.0) / 32.0) < d) which = 2.0;
  }
  return v * (to * to * to);
}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy * u_invBuf;
  vec4 alb = texelFetch(u_albedo, px, 0);
  vec4 aux = texelFetch(u_aux, px, 0);
  float zb = floor(aux.r * 255.0 + 0.5);
  vec3 albedo = srgbToLinear(alb.rgb);
  // the pixel's own layer, its home view and the far-layer position its frozen light comes from
  int cls = scrollClass(zb);
  vec2 lp = vec2(px + u_clsScroll[cls]), homeCam;
  vec2 hv = homeView(lp, u_clsPar[cls], u_camRange, homeCam);
  // frozen light: read in the pixel's own layer (rigid on every layer), or — overlay mode — in one layer's
  // space for every pixel
  int lc = u_frzCls >= 0 ? u_frzCls : cls;
  float shAmt;
  vec3 shafts = shaftLight(uv, vec2(px + u_clsScroll[lc]), u_frzBand[lc], shAmt);
  bool rigid = u_giFar.a > 0.5;

  if (zb < 0.5) { o = vec4(0.0, 0.0, 0.0, 0.0); return; }

  float z = zb / 255.0;
  // the px's material row and baked occlusion (id 0, ao 0 = plain shading)
  vec4 mrow = vec4(1.0, 0.0, 0.0, 0.0);
  float mao = 0.0;
  bool munlit = false, mrim = true, lone = false;
  int mheld = 0;                                            // the material of a px that keeps to a ramp
  float mkey = 1.0, mlamps = 1.0;                           // the px's own share of the key and of the lamps
  if (u_matK.x > 0.5) {
    vec2 mb = texelFetch(u_mat, px, 0).rg;
    int mid = int(mb.r * 255.0 + 0.5);
    if (zb < 254.5) mao = mb.g;                             // (of its material the sky takes unlit and ramp alone)
    if (mao > 0.998) { mao = 0.0; lone = true; g_mid = floor(aux.ba * 255.0 + 0.5) - 128.0; }   // a round mark of the batch: its facing is the way from its middle
    if (mid > 0) {
      mrow = texelFetch(u_matTab, ivec2(mid, 0), 0);
      mrow.x *= ${MAT_RECEIVE_SCALE.toFixed(7)};
      vec4 m2 = texelFetch(u_matTab, ivec2(mid, 1), 0);
      int mk = int(m2.a * 255.0 + 0.5);                     // key × 16 over the switches that are off (material.js MAT_OFF)
      munlit = m2.r > 0.5; mheld = !munlit && m2.r > 0.2 ? mid : 0; mlamps = m2.b * ${MAT_RECEIVE_SCALE.toFixed(7)}; mkey = float(mk >> 3) / 16.0; mrim = (mk & ${MAT_OFF.rim}) == 0;
    }
  }
  // (an unlit material wins over the framing band: its own tone, not the band's)
  if (u_frame.a > 0.0 && z < u_frame.a) if (!munlit) {      // framing band: one fixed tone (env.frame, nearer than its z)
    vec3 fc = u_frame.rgb, fr = vec3(0.0);
    if (u_rimCol.a > 0.5 && mrim) { fr = rimLight(px, z); fc = rimAdd(fc, albedo, fr); }   // env.rim: the edge of the flat band that faces the light
    // a rim-LINE px is never dithered, on the flat frame as on the play plane (alpha 1 = the grade leaves it alone)
    o = vec4(u_mode != 0 ? vec3(0.0) : fc, u_rimK.z > 0.5 && max(max(fr.r, fr.g), fr.b) > 0.0 ? 1.0 : 0.0);
    o.a = flagOut(o.a);
    return;
  }
  vec2 n = lone ? vec2(0.0) : (aux.ba * 255.0 - 128.0) / 127.0;
  float nl = dot(n, n);
  vec2 world = u_camera + gl_FragCoord.xy - 1.5;            // integer world px
  bool behind = z > Z_BEHIND;                               // background layers
  // darkness of the PLACE: play plane and foreground only, read at the pixel's world position
  float dk = 0.0;
  if (u_dark.w > 0.5 && !behind) {
    dk = u_dark.x * textureLod(u_darkMap, (world + 0.5 - u_darkRect.xy) * u_darkRect.zw, 0.0).r;
    g_poolK = smoothstep(0.05, 0.30, dk);
  }
  g_dith = bayer4(ivec2(world - g_mid));

  // ---- the lamps of the play plane (addLight), in ONE call for every px: the shader holds their code once. Their surface
  // light is for the play plane and the foreground, never behind it (it would slide). Their beams stand in the air at
  // their own plane, in front of the layers behind and of the sky too
  vec3 ptL = vec3(0.0);
  bool actor = zb >= ZB_ACTOR_MIN && zb <= ZB_ACTOR_MAX;
  float beams = u_scat.x > 0.0 ? (zb > u_scat.w ? 2.0 : 1.0) : 0.0;     // (1: a nearer px has them where it is a lamp's housing)
  if (u_ptCount > 0 && (beams > 1.5 || !behind)) {
    if (beams > 0.5 && u_scat.y < -0.5) { g_grain = airGrain(world); g_order = bayer4(ivec2(world)); }
    if (u_ptW.x > 0.0 || u_ptW.y > 0.0) {
      vec2 wq = (world - g_mid) * u_ptW.w;
      g_wob = 0.62 * vnoise(wq) + 0.38 * vnoise(wq * 2.3 + 31.7) - 0.5;
    }
    if (!behind) { g_gloss = mrow.y; g_thin = mrow.z; }
    ptL = pointLight(gl_FragCoord.xy, behind ? vec2(0.0) : n, !behind && z >= PLAY_Z_MIN - 0.004 && alb.a >= 0.5, actor && zb < ZB_HERO_MAX, zb, !behind, beams);
  }

  if (zb > 254.5) {                                         // sky: unlit backdrop + air light
    vec3 skyC = albedo;
    if (u_skyA.a > 0.5 && !munlit && mheld == 0) {
      // the well in flat levels: the sky pass's own expression at the pixel's home view, elliptical, resolved to
      // u_skyA.a levels whose edges are an ordered dither in the sky's own layer
      vec2 v = hv + 0.5;
      vec2 gc = u_skyP.xy - floor(homeCam * u_skyQ.xy);
      vec3 base = mix(u_skyA.rgb, u_skyB.rgb, clamp(v.y / u_skyQ.z, 0.0, 1.0));
      // only the sky pass's OWN px: what it wrote here is this gradient + its round glow (gbuffer.glsl.js SKY_FS). A px
      // that holds anything else was painted on the sky layer or drawn there by a kit, and keeps its albedo
      float g0 = clamp(1.0 - length(v - gc) * u_skyP.z, 0.0, 1.0);
      vec3 own = linearToSrgb(clamp(base + u_skyG.rgb * (g0 * g0 * (3.0 - 2.0 * g0)), 0.0, 1.0));
      vec3 dv = abs(own - alb.rgb);
      if (max(max(dv.r, dv.g), dv.b) < 2.5 / 255.0) {
        // (no perfect rings round a sun: a noise of the sky's own px moves the edge of a level by a few px)
        float g = clamp(1.0 - length((v - gc) * u_skyP.zw) + 8.0 * u_skyP.z * (vnoise(lp * 0.13) - 0.5), 0.0, 1.0);
        g = g * g * (3.0 - 2.0 * g);
        float lv = clamp(floor(g * u_skyA.a + 0.5 + (bayer4(ivec2(lp)) - 0.5) * u_skyB.a), 0.0, u_skyA.a);
        skyC = lv < 0.5 ? base : u_skyG.a > 0.5 ? u_skyRamp[int(min(lv, 4.0)) - 1] : base + hazeOver(base, u_skyG.rgb * (lv / u_skyA.a));
      }
    }
    // (a tone that is to stay as it is painted: only sky.gain moves it)
    float skyW = 0.0;
    if (munlit) skyC = unlitTone(u_light.w == 1.0 ? alb.rgb : linearToSrgb(min(skyC * u_light.w, vec3(1.0))));
    else if (mheld > 0) skyC = onRamp(skyC, vec3(u_light.w), mheld, skyW);
    else skyC *= u_light.w;
    vec3 air = hazeOver(skyC, shafts * u_misc.x);           // env.shafts.sky: the haze over a painted sky (1 = all of it)
    if (u_areaCount > 0) air += areaGlow(lp, cls, vec3(1.0), zb);
    vec3 c = skyC + air;
    c += airOver(c); air += g_airT.x > 0.0 ? airOver(vec3(0.0)) : g_air;   // (the 'haze' view shows the light in the air as it is)
    // a = 1 in a beam: its flat tones are not dithered, on the sky as on a wall
    o = vec4(u_mode == 1 ? vec3(0.0) : u_mode == 2 ? vec3(1.0) : u_mode == 3 ? air : c, munlit ? 2.0 : mheld > 0 ? 4.0 : g_airT.x > 0.0 || max(max(g_air.r, g_air.g), g_air.b) > 0.02 ? 1.0 : 0.0);
    o.a = flagOut(o.a);
    return;
  }

  // ---- light
  float fgW = mix(u_light.x, 1.0, smoothstep(Z_FRAME, Z_FULL_FG, z));
  vec3 L = mix(behind ? u_ambNearF : u_ambNear, behind ? u_ambFarF : u_ambFar, clamp((z - Z_FRONT) / (Z_FAR - Z_FRONT), 0.0, 1.0));
  int li = z < Z_BG_SPLIT1 ? 0 : z < Z_BG_SPLIT2 ? 1 : 2;   // background band of a px beyond Z_BG_START (bg1 … bg3)
  if (behind) {                                             // a far layer's own ambient (env.ambient.bg1 … bg3)
    if (z > Z_BG_START && u_ambL[li].a > 0.5) L = u_ambL[li].rgb;
  }
  L *= 1.0 - u_dark.y * dk;                                 // the fill keeps a floor in the dark (darkAmbient)
  // ambient.form: the fill comes from the sky, so a facet that faces up gets more of it and one that faces down less —
  // the form a mass keeps where no key reaches it (in shade, behind the play plane where the GI is one constant)
  if (u_far2.z > 0.0 && nl > 0.001) L *= max(1.0 - u_far2.z * n.y, 0.0);
  // baked contact / crevice occlusion dims the fill, and the key less (env.occlusion)
  float aoKey = 1.0;
  if (mao > 0.0) { L *= 1.0 - mao * u_matK.y; aoKey = 1.0 - mao * u_matK.z; }
  vec3 Lfill = L;

  float sunVis = textureLod(u_sunTex, uv, 0.0).r;
  if (behind && u_far.x > 0.0) sunVis *= mix(1.0, smoothstep(u_shaftQ.z, u_shaftQ.w, shAmt), u_far.x);
  // key shade baked into a background layer (paint/surface.js castKeyShade / paintKeyShade write the occ byte there):
  // a function of the layer's own px, so rigid
  if (behind && u_far2.x > 0.5) sunVis *= mix(1.0, u_far2.y, alb.a);
  // how deep this px sits in that baked shade, for what is added after the key (haze, shafts, pools); an emitter's
  // occ byte is its GI level, never shade
  float shade = behind && u_far2.x > 0.5 && aux.g <= 0.0 ? alb.a : 0.0;
  // sun.face < 1: a camera-facing px gets that share of the key, a facet tilted toward the light more, one rolling away
  // less (its face share × nz) — high suns light tops and ledges, faces stay in half light (face 1 = 1 + wrap·N·L)
  float face = u_sun.w < 0.999 ? mix(1.0, sqrt(max(1.0 - nl, 0.0)), 1.0 - u_sun.w) * u_sun.w : 1.0;
  vec2 toSun = u_sun.xy;
  if (behind && u_sunAt.z > 0.5) {                          // the sun stands in the picture: the px's own way to it (home view: rigid)
    vec2 d = u_sunAt.xy - hv - 0.5; float d2 = dot(d, d);
    toSun = d * inversesqrt(max(d2, 1.0)); sunVis /= 1.0 + d2 * u_sunAt.w;
  }
  float sunN = clamp(face + u_sun.z * dot(n, toSun), 0.0, 2.0);
  vec3 sunK = (behind ? u_sunColorF : u_sunColor) * (sunVis * fgW * (1.0 - dk) * aoKey * mkey);
  L += sunK * sunN;
  vec3 sunMod = sunK * (sunN - u_sun.w);                   // the key's MODELLING: lit facets +, shaded facets − (fog.form)

  bool giConst = rigid && behind;                           // constant skylight behind the play plane
  vec3 gi = giConst ? u_giFar.rgb / max(u_gi.x, 1.0e-4) : giFetch(uv - g_mid * u_invBuf);
  // darkness map: the GI was traced with ONE sky scale for the scene; give this pixel the skylight of its own place
  // (alpha: the scene's share of the GI, below 1 where the marks of effects shine; their light is no skylight)
  if (u_dark.w > 0.5 && !giConst) gi += min(gi * textureLod(u_giTex, uv, 0.0).a, u_giSky) * ((1.0 - dk) / max(u_dark.z, 1.0e-3) - 1.0);
  float giD = z <= Z_WALL ? 1.0 : exp(-(z - Z_WALL) * u_gi.y * 3.0);
  float giN = 1.0;
  if (!giConst && nl > 0.001 && u_gi.z > 0.0) {
    vec2 dir; float conf;
    if (u_gi.w != 0.0) {
      dir = textureLod(u_giDir, uv, 0.0).rg * u_gi.w;       // toward the dominant light
      float dl = length(dir);
      conf = clamp(dl * 4.0, 0.0, 1.0);
      dir = dl > 1e-5 ? dir / dl : vec2(0.0);
    } else {
      vec2 e = 2.0 * u_invBuf;
      float gx = luma(giFetch(uv + vec2(e.x, 0.0))) - luma(giFetch(uv - vec2(e.x, 0.0)));
      float gy = luma(giFetch(uv + vec2(0.0, e.y))) - luma(giFetch(uv - vec2(0.0, e.y)));
      dir = vec2(gx, gy);
      float gl = length(dir);
      conf = clamp(gl / (luma(gi) * 0.2 + 1e-4), 0.0, 1.0);   // relative change over 4 px
      dir = gl > 1e-7 ? dir / gl : vec2(0.0);
    }
    giN = clamp(1.0 + u_gi.z * conf * dot(n, dir), 0.0, 2.0);
  }
  L += gi * (u_gi.x * giD * giN * fgW) + g_bounce * (u_gi.x * giD * fgW);

  if (u_light.z > 0.5) L = bandLight(L, u_light.z, bayer4(ivec2(lp)));
  // actors keep a least light: the tones of a character survive in a dark scene
  if (u_actor.a > 0.5 && actor) L = max(L, u_actor.rgb);

  // the lamps' surface light as this px takes it
  if (!behind) { float k = fgW * aoKey * mlamps; ptL *= k; g_spec *= k; g_edge *= k; }
  if (u_lampK > 0.0 && behind) {                            // the lamps of the px's own layer: read at its layer px, so rigid
    vec4 lb = u_lampBand[cls];
    ivec2 lt = ivec2(lp - lb.xy);
    if (lt.x >= 0 && lt.y >= 0 && lt.y < int(lb.w) && lt.x < textureSize(u_lampTex, 0).x) {
      vec4 lm = texelFetch(u_lampTex, ivec2(lt.x, lt.y + int(lb.z)), 0);
      if (abs(z - lm.a) < CLS_TOL) ptL = lm.rgb * (u_lampK * aoKey * mlamps);   // (a: the depth of the layer they stand on)
    }
  }
  // receive: the share of the key, the bounce and the lamps a material takes on top of its fill
  if (mrow.x != 1.0) { L = Lfill + (L - Lfill) * mrow.x; ptL *= mrow.x; }

  // Non-emissive light stays under litClamp; with env.warmCap, warm light (r/g in the ratio range) stops at the warm
  // clamp through a shoulder (identity below the knee), so what it lights keeps its material and form
  vec3 lit = albedo * (L + ptL);
  float m = max(max(lit.r, lit.g), lit.b);
  float warm = u_warm.z < u_warm.w ? smoothstep(u_warm.z, u_warm.w, lit.r / max(lit.g, 1e-4)) : 0.0;
  float cap = mix(u_far.y, min(u_far.y, u_warm.x), warm);
  float knee = cap * mix(1.0, u_warm.y, warm);
  if (m > knee) lit *= (cap - knee > 1.0e-4 ? knee + (cap - knee) * (1.0 - exp(-(m - knee) / (cap - knee))) : cap) / m;
  // A px that keeps to its ramp (material.js): the light moves its tone, by as much as it moves the MIDDLE of the ramp, times the
  // contrast. So all px of a material move alike under one light: its marks keep their distance in deep shade, and the edge of a
  // pool runs clean through them. No cap and no toe: the ramp has its own ends. What follows (glow, gloss, rim, haze, veils) lies over
  // the tone, and the grade shows the step nearest to it in lightness, on the ramp the colour of the light asks for: which, 0 … 2.
  float which = 0.0;
  if (mheld > 0) lit = onRamp(albedo, L + ptL, mheld, which);
  // toe: nothing lit sinks under env.toe (see the header)
  if (u_toe.a > 0.5 && mheld == 0) {
    float tl = max(max(u_toe.r, u_toe.g), u_toe.b), ml = max(max(lit.r, lit.g), lit.b);
    // u_toe.a = 1: soft maximum (the darks all land ON the toe). u_toe.a = 1 + K (K ≥ 1.5): the lift fades as
    // e^(−l / (K·toe)) — slope 1 − 1/K at black, so tones darker than the toe keep most of their separation.
    // toeAlbedo: the lift is scaled by the albedo, its shape is not
    float tk = u_toe2.x > 0.0 ? 1.0 + u_toe2.x * clamp(luma(albedo) * u_toe2.y - 1.0, u_toe2.w, 1.0) : 1.0;
    lit += u_toe.rgb * (tk * (u_toe.a > 1.5 ? exp(-ml / ((u_toe.a - 1.0) * max(tl, 1.0e-5))) : (sqrt(ml * ml + tl * tl) - ml) / max(tl, 1.0e-5)));
  }
  lit += albedo * (aux.g * 4.0 * u_light.y);
  // transl: light through the px (the key its front does not get; the area glow of its own layer position)
  if (mrow.z > 0.0) {
    vec3 thr = sunK * clamp(1.0 - sunN, 0.0, 1.0);
    if (u_areaCount > 0) thr += areaGlow(lp, cls, vec3(1.0), zb);
    lit += albedo * thr * mrow.z;
  }
  // the edge of a body before a lamp: light that comes round it, whatever its paint (a dark outline shows it too)
  lit += g_edge * 0.12;
  // gloss: the light's own colour in flat levels, under the bloom threshold
  if (mrow.y > 0.0) {
    vec3 sp = g_spec + sunK * glossLevel(n, vec3(toSun, 1.0));
    if (max(max(sp.r, sp.g), sp.b) > 0.0) {
      vec3 v = lit + sp * mrow.y;
      if (u_matK.w > 0.0) { float cp = max(u_matK.w, luma(lit)), mv = luma(v); if (mv > cp) v *= cp / mv; }
      lit = v;
    }
  }
  // env.rim: light from behind on the silhouette edge that faces it (play plane and foreground only)
  vec3 rimL = vec3(0.0);
  if (u_rimCol.a > 0.5 && !behind && !munlit && mrim) { rimL = rimLight(px, z); lit = rimAdd(lit, albedo, rimL); }
  // unlit: the albedo is the final tone (the grade undone); nothing above reaches it
  if (munlit) lit = unlitTone(alb.rgb);
  // the line is never dithered (a seam between two palette entries would dot it)
  bool rimLine = u_rimK.z > 0.5 && max(max(rimL.r, rimL.g), rimL.b) > 0.0;

  // ---- depth fog (never on the play plane)
  float d = clamp((z - u_fog.y) / max(1.0 - u_fog.y, 1e-3), 0.0, 1.0);
  float f = behind ? 1.0 - exp(-2.0 * u_fog.x * d * d) : 0.0;
  // a background band's own fog (env.fog.layers): its density on the same curve, or its share outright
  bool fogBand = behind && z > Z_BG_START;
  if (fogBand && u_fogLK[li].x > 0.5) f = u_fogLK[li].x > 1.5 ? u_fogLK[li].y : 1.0 - exp(-2.0 * u_fogLK[li].y * d * d);
  // height: at the pixel's home world y when rigid (the world row it sits behind when it crosses the centre)
  if (u_fog.z != 0.0) f *= exp(-u_fog.z * max((u_fog2.x - (rigid ? hv.y + homeCam.y : world.y)) * u_fog2.y, 0.0));
  if (u_fog.w > 0.0 && f > 0.0) {
    // the pixel's own layer space: mist bands move with the layer they fog, not with the play plane
    vec2 wp = rigid ? floor(lp * 0.5) : floor(((gl_FragCoord.xy - 1.5) + floor(u_camera * parallaxOf(z))) * 0.5);   // 2×2 layer blocks
    // (it stands still: a drifting quantised field re-forms its bands. Mist that moves is a thing of the scene: lobes/lie.js)
    float mn = 0.65 * vnoise(wp * (2.0 * u_fog2.z)) + 0.35 * vnoise(wp * (5.4 * u_fog2.z) + 17.0);
    mn = floor(mn * 6.0 + 0.5) / 6.0;                       // quantised → flat pixel-art bands
    f = clamp(f * (1.0 + u_fog.w * (mn * 2.0 - 1.0) * 2.0), 0.0, 1.0);
  }
  if (u_toe2.z > 0.0 && behind) f *= 1.0 - clamp(aux.g * 4.0 * u_toe2.z, 0.0, 1.0);   // a far emitter's own glow reaches through the haze
  // fog.keepShade: a px in baked key shade takes less of the haze (the dark end of a far plane survives a day haze)
  if (u_misc.w > 0.0 && shade > 0.0) f *= 1.0 - u_misc.w * shade;
  vec3 fogCol = mix(u_fogNear, u_fogFar, d);
  if (fogBand && u_fogL[li].a > 0.5) fogCol = u_fogL[li].rgb;
  // fog.hue: the haze takes on the material's own hue (its luma unchanged), so a warm far mass in bright daylight stays
  // warm and lighter instead of going to the fog's grey
  if (u_far2.w > 0.0 && f > 0.0) fogCol *= mix(vec3(1.0), clamp(albedo / max(luma(albedo), 1.0e-3), vec3(0.0), vec3(2.5)), u_far2.w);
  vec3 c = mix(lit, fogCol, f);
  // fog.form: the fog veils the body but keeps this share of the key's modelling (lit ledges, shaded flanks) — a
  // function of the pixel's own normal and depth, so it stays rigid
  if (u_far.w > 0.0 && f > 0.0 && !munlit) c = max(c + albedo * sunMod * (f * u_far.w), vec3(0.0));

  // ---- shafts live between zNear..zFar: the play plane occludes them, far layers are washed
  float shW = smoothstep(u_shaft.x, u_shaft.y, z);
  if (u_barA.x > 0.5) shW = z > u_barD.x ? 1.0 : 0.0;       // bars: one plane; what is behind it receives the whole level
  // sun.farShadowAir: shafts and sun pools do not undo a baked shade
  float through = u_misc.z < 1.0 && shade > 0.0 ? mix(1.0, u_misc.z, shade) : 1.0;
  vec3 air = hazeOver(c, shafts * (shW * through));
  if (u_areaCount > 0 && z >= Z_AIR) air += areaGlow(lp, cls, min(albedo * 4.0, vec3(2.0)), zb) * through;
  c += air;
  c += airOver(c); air += g_airT.x > 0.0 ? airOver(vec3(0.0)) : g_air;   // (the beams stand in front of the layer, shade and all)

  if (u_mode == 1) c = fogCol * f;
  else if (u_mode == 2) c = L + ptL + rimL;
  else if (u_mode == 3) c = air;
  // a = 1 where a point light lights the surface: the grade pass does not dither there
  vec3 lampL = max(ptL, g_air);
  o = vec4(c, rimLine || g_airT.x > 0.0 || max(max(lampL.r, lampL.g), lampL.b) > 0.02 ? 1.0 : 0.0);
  if (munlit) o.a = 2.0;                                    // a fixed tone: the grade adds no bloom and no dither
  else if (mheld > 0) o.a += 4.0 + 2.0 * which;             // it keeps to its ramp: that one (lut.glsl.js SURF)
  o.a = flagOut(o.a);
}
`;

/**
 * One lamp of env.lamps on the background layer it stands on → its band of the map u_lampTex (composite.js bakes it, one
 * draw per lamp, added up). u_aux and u_scene hold that layer alone (albedo.a = its occluders); u_at: xy = where the
 * band's first px lies in the target, zw = the layer px it stands for: dither and wobble are fixed to the layer.
 */
export const LAMP_MAP_FS = /* glsl */`${HEADER}
${BAYER}
${NOISE}
${LAMPS}
uniform ivec4 u_at;
uniform float u_scale;      // the map holds the light × this
out vec4 o;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy) - u_at.xy, lp = t + u_at.zw;
  vec4 aux = texelFetch(u_aux, t, 0);
  g_dith = bayer4(lp);
  if (u_ptW.x > 0.0) { vec2 wq = vec2(lp) * u_ptW.w; g_wob = 0.62 * vnoise(wq) + 0.38 * vnoise(wq * 2.3 + 31.7) - 0.5; }
  o = vec4(pointLight(vec2(t) + 0.5, (aux.ba * 255.0 - 128.0) / 127.0, texelFetch(u_scene, t, 0).a >= 0.5, false, floor(aux.r * 255.0 + 0.5), true, 0.0) * u_scale, 0.0);
}
`;
