import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { createWallpaper } from './textures/Wallpaper.js';
import { createCarpet } from './textures/Carpet.js';
import { createCeilingTile } from './textures/CeilingTile.js';
import { createLightPanel } from './textures/LightPanel.js';
import { createMacroTexture } from './textures/noise.js';
import { SURF, createSurfaceArray } from './textures/Surfaces.js';
import { SKY_VARIANTS, createSkyAtlas } from './textures/Sky.js';

const M = CONFIG.materials;
const L = CONFIG.lighting;
const T = CONFIG.textures;
const A = CONFIG.anomalies;
const Z = CONFIG.zones;

const f3 = (v) => v.toFixed(3);
/** Pool water depth (the waterline on walls and columns). */
const W = CONFIG.zones.pool.waterDepth;

/**
 * Two macro samples at integer multiples of their base periods (so floating-origin shifts keep
 * the pattern continuous) combined into a non-repeating world-space noise.
 */
const WORLD_NOISE = /* glsl */ `
float worldNoise(vec2 p, float kA, float kB) {
  float a = texture2D(uMacro, (p + uMacroOff.xy) * kA / ${T.macroMeters[0].toFixed(1)}).g;
  float b = texture2D(uMacro, (p + uMacroOff.wz) * kB / ${T.macroMeters[1].toFixed(1)}).r;
  return a * 0.62 + b * 0.38;
}
`;

/** Shared GLSL declarations (vertex). */
const VERT_PARS = /* glsl */ `
uniform float uTime;
uniform float uBreath;
uniform vec3 uCamPos;
uniform vec3 uBreathCfg;
varying vec3 vChunkPos;
varying vec3 vChunkNormal;
varying vec3 vWorldP;
varying vec4 vInfo;
varying float vStyle;
#ifdef WORLD_WALL
attribute vec4 aInfo;
#endif
#ifdef WORLD_STYLE
attribute float aStyle;
#endif
`;

/**
 * Chunk-space position/normal (instance transform applied), optional breathing displacement.
 * The breathing wave is masked to zero at the top and bottom of each wall piece so walls never
 * detach from the floor or ceiling; both faces move apart, so the wall seems to inhale.
 */
const VERT_BEGIN = /* glsl */ `
#include <begin_vertex>
vec4 wChunk = vec4(transformed, 1.0);
vec3 wNormal = objectNormal;
#ifdef USE_INSTANCING
wChunk = instanceMatrix * wChunk;
wNormal = mat3(instanceMatrix) * wNormal;
#endif
vChunkPos = wChunk.xyz;
vChunkNormal = normalize(mat3(modelMatrix) * wNormal);
vec3 wBreath = vec3(0.0);
vWorldP = (modelMatrix * vec4(wChunk.xyz, 1.0)).xyz;
#ifdef WORLD_STYLE
vStyle = aStyle;
#else
vStyle = 0.0;
#endif
#ifdef WORLD_WALL
vInfo = aInfo;
if (uBreath > 0.001 && abs(vChunkNormal.y) < 0.5) {
  float dCam = distance(vWorldP, uCamPos);
  float fall = uBreath * (1.0 - smoothstep(uBreathCfg.z * 0.35, uBreathCfg.z, dCam));
  float t = uTime * uBreathCfg.y;
  float wave = sin(t + vWorldP.y * 1.7 + (vWorldP.x + vWorldP.z) * 0.9) * 0.65
             + sin(t * 0.53 + vWorldP.y * 0.6 - vWorldP.x * 0.3) * 0.35;
  float mask = sin(clamp(position.y, 0.0, 1.0) * 3.14159);
  wBreath = vChunkNormal * wave * fall * uBreathCfg.x * mask;
}
#else
vInfo = vec4(0.0);
#endif
`;

/**
 * Skinned bodies: the world-space varyings come after skinning (VERT_BEGIN reads the unskinned
 * vertex), with no instancing or breathing.
 */
const VERT_SKINNED = /* glsl */ `
#include <project_vertex>
vChunkPos = transformed;
vChunkNormal = normalize(mat3(modelMatrix) * objectNormal);
vWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;
vStyle = 0.0;
vInfo = vec4(0.0);
`;

const VERT_PROJECT = /* glsl */ `
vec4 mvPosition = modelViewMatrix * vec4(wChunk.xyz + wBreath, 1.0);
gl_Position = projectionMatrix * mvPosition;
`;

/**
 * Fragment declarations shared by every world material. The globals after the uniforms are
 * written by the surface code (map stage) and read later: extra emissive light, the sky colour
 * of surfaces that show the dreamscape sky, a caustic factor for the light stage, and a fog
 * multiplier the patched fog chunk applies (sky and lit windows read through the haze).
 */
const FRAG_PARS = /* glsl */ `
uniform float uTime;
uniform sampler2D uField;
uniform vec2 uFieldOffset;
uniform float uFieldInv;
uniform float uFieldScale;
uniform vec3 uPanelColor;
uniform vec3 uBounce;
uniform sampler2D uMacro;
uniform vec4 uMacroOff;
uniform sampler2D uDetail;
uniform vec2 uStain;
uniform vec2 uDepth;
uniform highp sampler2DArray uSurf;
uniform sampler2D uSkyMap;
uniform sampler2D uDayField;
uniform vec3 uDayColor;
uniform vec3 uNightColor;
uniform float uSkyGain;
varying vec3 vChunkPos;
varying vec3 vChunkNormal;
varying vec3 vWorldP;
varying vec4 vInfo;
varying float vStyle;

float fogMul = 1.0;
vec3 wEmis = vec3(0.0);
float isSky = 0.0;
vec3 skyCol = vec3(0.0);
float wCaustic = 0.0;

float worldMacro() {
  float a = texture2D(uMacro, (vWorldP.xz + vec2(vWorldP.y * 0.31) + uMacroOff.xy) / ${T.macroMeters[0].toFixed(1)}).r;
  float b = texture2D(uMacro, (vWorldP.zx + uMacroOff.zw) / ${T.macroMeters[1].toFixed(1)}).g;
  return (a - 0.5) + (b - 0.5) * 0.6;
}
${WORLD_NOISE}

/** Dreamscape panorama by view direction: strip per variant, elevation −30°..+90°. */
vec3 skySample(vec3 dir, float variant) {
  float u = atan(dir.x, -dir.z) * 0.15915494 + 0.5;
  float e = asin(clamp(dir.y, -1.0, 1.0));
  float v = clamp((e + 0.5235988) / 2.0943951, 0.004, 0.996);
  return textureLod(uSkyMap, vec2(u, 1.0 - (variant + 1.0) / ${SKY_VARIANTS.toFixed(1)} + v / ${SKY_VARIANTS.toFixed(1)}), 0.0).rgb * uSkyGain;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

/** Slope of the pool water's surface: two crossing swells and two finer chop layers. */
vec2 waterSlope(vec2 q, float t) {
  vec2 g = vec2(cos(q.x * 2.1 + t * 1.3), cos(q.y * 1.7 - t * 1.1)) * 0.05;
  g += cos(dot(q, vec2(1.3, 2.2)) + t * 1.7) * vec2(1.3, 2.2) * 0.018;
  g += cos(dot(q, vec2(-3.1, 1.2)) - t * 2.3) * vec2(-3.1, 1.2) * 0.01;
  return g;
}

/** Light focused by ripples onto the bottom of a pool: thin bright wandering lines. */
float caustic(vec2 uv, float t) {
  vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
  vec2 i = p;
  float c = 1.0;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.005), p.y / (cos(i.y + tt) / 0.005)));
  }
  c = 1.17 - pow(c / 4.0, 1.4);
  return pow(abs(c), 8.0);
}
`;

/**
 * Wall surfaces. aInfo.y packs the manila flag and the style of each face (north/west side in
 * the low nibble, south/east in the high one): wallpaper, pool tile, hotel wallpaper with a
 * wainscot, a building facade full of windows, or the dreamscape sky.
 */
const FRAG_MAP_WALL = /* glsl */ `
vec3 an = abs(vChunkNormal);
vec2 wm = an.y > 0.5 ? vChunkPos.xz : (an.x > an.z ? vec2(vChunkPos.z, vChunkPos.y) : vec2(vChunkPos.x, vChunkPos.y));
// Diagonal walls: measure along the wall itself (in world space, so pieces clipped at chunk
// borders line up), or the paper would stretch by up to 41 %.
if (an.y < 0.5 && max(an.x, an.z) < 0.985) wm = vec2(dot(vWorldP.xz, normalize(vec2(-vChunkNormal.z, vChunkNormal.x))), vChunkPos.y);
vec2 wuv = wm * ${(1 / T.wallpaperMeters).toFixed(4)};
float wCode = floor(vInfo.y + 0.5);
bool manila = mod(wCode, 2.0) > 0.5;
float wSt = floor(wCode * 0.5 + 0.01);
float wSide = an.x > an.z ? step(0.0, vChunkNormal.x) : step(0.0, vChunkNormal.z);
float wStyle = mix(mod(wSt, 16.0), floor(wSt / 16.0 + 0.001), wSide);
vec4 wDetail = texture2D(uDetail, wuv);
float hAbove = vChunkPos.y - vInfo.z;
vec3 alb;
if (wStyle < 0.5) {
  alb = texture2D(map, manila ? vec2(wuv.y, -wuv.x) : wuv).rgb;
  if (manila) alb *= vec3(1.04, 0.97, 0.82) * ${A.manilaValue.toFixed(3)};
} else if (wStyle < 1.5) {
  // Pool tile; round columns (aInfo.w < 0) wrap 16 tiles around.
  vec2 puv = vInfo.w < -0.5 ? vec2(atan(vChunkNormal.z, vChunkNormal.x) * 0.63661977, vChunkPos.y) : wm;
  alb = texture(uSurf, vec3(puv, ${SURF.POOL}.0)).rgb;
  // Under the water: tinted; the waterline itself a faint dark band; caustics above it.
  float below = 1.0 - smoothstep(${f3(W - 0.01)}, ${f3(W + 0.01)}, hAbove);
  alb *= mix(vec3(1.0), vec3(0.74, 0.9, 0.94), below);
  alb *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.015, abs(hAbove - ${f3(W)})));
  float wet = 1.0 - smoothstep(0.0, 1.4, hAbove);
  wCaustic = caustic(vec2(wm.x, vChunkPos.y * 0.6) / 3.2, uTime) * wet;
} else if (wStyle < 2.5) {
  // Hotel: wallpaper over a darker wainscot, a wooden chair rail and skirting board.
  alb = texture(uSurf, vec3(wm, ${SURF.HOTEL_WALL}.0)).rgb;
  if (hAbove < 0.9) alb *= vec3(0.84, 0.8, 0.74);
  float wood = max(step(abs(hAbove - 0.92), 0.035), step(hAbove, 0.13));
  alb = mix(alb, vec3(0.2, 0.11, 0.06), wood);
} else if (wStyle < 3.5) {
  // A building facade: a bay every 2 m, a floor every 3.2 m, a window in each.
  float fx = an.x > an.z ? vChunkPos.z : vChunkPos.x;
  vec2 cell = vec2(fx * 0.5, (vChunkPos.y - 0.3) / 3.2);
  vec2 cid = floor(cell);
  vec2 cf = fract(cell);
  float lx = (cf.x - 0.5) * 2.0;
  float ly = cf.y * 3.2;
  alb = texture(uSurf, vec3(vec2(fx, vChunkPos.y) * 0.5, ${SURF.CONCRETE}.0)).rgb * vec3(0.98, 0.96, 0.92);
  alb *= 1.0 - step(ly, 0.12) * 0.3;
  float frameA = step(abs(lx), 0.56) * step(0.84, ly) * step(ly, 2.66);
  float glassA = step(abs(lx), 0.5) * step(0.9, ly) * step(ly, 2.6) * step(0.022, abs(lx)) * step(0.022, abs(ly - 1.9));
  float sill = step(abs(lx), 0.64) * step(0.76, ly) * step(ly, 0.84);
  alb = mix(alb, vec3(0.7, 0.68, 0.64), max(frameA - glassA, sill));
  // A per-window random that survives floating-origin shifts: the macro noise at its centre.
  vec2 axis = an.x > an.z ? vec2(0.0, 1.0) : vec2(1.0, 0.0);
  vec2 wc = vWorldP.xz + axis * ((cid.x + 0.5) * 2.0 - fx);
  float m = textureLod(uMacro, (wc + uMacroOff.xy) / ${T.macroMeters[0].toFixed(1)}, 0.0).g;
  float rnd = hash12(vec2(m * 917.0 + wSide * 13.0, cid.y * 7.31 + m * 131.0));
  alb = mix(alb, vec3(0.03, 0.035, 0.04) + vec3(0.05) * smoothstep(0.9, 2.6, ly), glassA);
  if (glassA > 0.5 && rnd > ${f3(1 - Z.windowLit)} && cid.y >= 0.0) {
    float r2 = fract(rnd * 57.31);
    vec3 warm = vec3(1.0, 0.7, 0.36) * (1.4 + 0.8 * fract(rnd * 13.1));
    warm *= 0.5 + 0.5 * smoothstep(0.5, 0.12, abs(lx));
    // Someone standing at the window, looking out.
    float px = lx - (fract(rnd * 7.7) - 0.5) * 0.36;
    float head = step(length(vec2(px, (ly - 2.02) * 0.9)), 0.12);
    float body = step(abs(px), 0.25) * step(ly, 1.86) * step(length(vec2(max(abs(px) - 0.1, 0.0), max(ly - 1.7, 0.0))), 0.15);
    float sil = step(r2, ${f3(Z.windowFigure)}) * max(head, body);
    wEmis += warm * (1.0 - sil * 0.97);
    alb *= 0.2;
    fogMul = 0.4;
  }
} else if (wStyle > 8.5 && wStyle < 9.5) {
  // The Async base: grey-green painted concrete blockwork in running bond, each block its own
  // shade, a dark skirting.
  float fx = an.x > an.z ? vChunkPos.z : vChunkPos.x;
  vec2 bp = vec2(fx / 0.4, vChunkPos.y / 0.2);
  bp.x += step(1.0, mod(floor(bp.y), 2.0)) * 0.5;
  vec2 bf = fract(bp);
  float mortar = max(step(bf.x, 0.03), step(bf.y, 0.06));
  float blk = hash12(floor(bp) + vec2(wSide * 31.0, 7.0));
  alb = vec3(0.38, 0.44, 0.4) * (0.92 + blk * 0.12) * (0.92 + wDetail.r * 0.1) * (1.0 - mortar * 0.28);
  alb = mix(alb, vec3(0.07, 0.08, 0.08), step(hAbove, 0.1));
} else if (wStyle > 9.5 && wStyle < 10.5) {
  // The Async building: pale painted concrete, the shuttering boards' seams every 60 cm, a grey
  // skirting.
  float fx = an.x > an.z ? vChunkPos.z : vChunkPos.x;
  float seam = step(fract(vChunkPos.y / 0.6), 0.02) + step(fract(fx / 2.4), 0.006) * 0.6;
  alb = vec3(0.7, 0.71, 0.68) * (0.92 + wDetail.r * 0.1) * (1.0 - seam * 0.14);
  alb = mix(alb, vec3(0.3, 0.31, 0.31), step(hAbove, 0.12));
} else if (wStyle > 10.5 && wStyle < 11.5) {
  // Labs: white wall panels with faint joints, a grey vinyl skirting.
  float fx = an.x > an.z ? vChunkPos.z : vChunkPos.x;
  float joint = step(fract(fx / 1.2), 0.008);
  alb = vec3(0.84, 0.86, 0.86) * (0.95 + wDetail.r * 0.06) * (1.0 - joint * 0.25);
  alb = mix(alb, vec3(0.38, 0.4, 0.4), step(hAbove, 0.12));
} else if (wStyle > 11.5 && wStyle < 12.5) {
  // The Async building from outside: a concrete band and a ribbon of dark glass every storey,
  // mullions every 1.5 m; the glass shows the sky.
  float fx = an.x > an.z ? vChunkPos.z : vChunkPos.x;
  float fl = fract((vChunkPos.y - 0.4) / 3.6) * 3.6;
  float win = step(1.0, fl) * step(fl, 3.0) * step(3.2, vChunkPos.y);
  float mull = step(fract(fx / 1.5), 0.05);
  alb = texture(uSurf, vec3(vec2(fx, vChunkPos.y) * 0.5, ${SURF.CONCRETE}.0)).rgb * vec3(0.92, 0.92, 0.9);
  if (win > 0.5) {
    alb = mix(vec3(0.03, 0.035, 0.04), vec3(0.16), mull);
    if (mull < 0.5) {
      wEmis += skySample(reflect(normalize(vWorldP - cameraPosition), vChunkNormal), 3.0) * 0.28;
      fogMul = 0.6;
    }
  }
} else if (wStyle > 6.5 && wStyle < 7.5) {
  // Plain white plaster with a dark skirting.
  alb = vec3(0.8, 0.81, 0.8) * (0.93 + wDetail.r * 0.12);
  alb = mix(alb, vec3(0.16, 0.12, 0.09), step(hAbove, 0.1));
} else {
  isSky = 1.0;
  skyCol = skySample(normalize(vWorldP - cameraPosition), wStyle > 7.5 ? 3.0 : wStyle - 4.0);
  alb = vec3(0.0);
  fogMul = 0.0;
}
if (isSky < 0.5) {
  float stainH = uStain.y * (0.55 + wDetail.g * 0.9) + wDetail.b * 0.9;
  float stain = vInfo.x * (1.0 - smoothstep(0.0, stainH, hAbove)) * (wStyle > 0.5 ? 0.4 : 1.0);
  alb *= 1.0 - stain * uStain.x * (0.6 + 0.5 * wDetail.g);
  alb *= mix(vec3(1.0), vec3(0.92, 0.9, 0.86), stain);
  alb *= 1.0 + worldMacro() * ${f3(M.macroStrength)};
  alb *= 1.0 - clamp(-vWorldP.y * uDepth.x, 0.0, uDepth.y);
}
diffuseColor.rgb *= alb;
`;

/** Floors: carpet with damp patches, or pool tile, hotel carpet, lawn, paving, road, mirror. */
const FRAG_MAP_FLOOR = /* glsl */ `
float fStyle = floor(vStyle + 0.5);
if (fStyle < 0.5) {
  #include <map_fragment>
  float damp = smoothstep(${f3(M.dampThreshold[0])}, ${f3(M.dampThreshold[1])}, worldNoise(vWorldP.xz, 3.0, 2.0));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.6, 0.58), damp * ${f3(M.dampStrength)});
  diffuseColor.rgb *= 1.0 + worldMacro() * ${f3(M.macroStrength)};
} else {
  vec2 p = vChunkPos.xz;
  vec3 alb;
  if (fStyle < 1.5) {
    alb = texture(uSurf, vec3(p, ${SURF.POOL}.0)).rgb * vec3(0.8, 0.93, 0.97);
    wCaustic = caustic(p / 3.2, uTime);
  } else if (fStyle < 2.5) {
    alb = texture(uSurf, vec3(p * 0.5, ${SURF.HOTEL_CARPET}.0)).rgb;
  } else if (fStyle < 3.5) {
    alb = texture(uSurf, vec3(p * 0.5, ${SURF.GRASS}.0)).rgb * (0.8 + worldNoise(vWorldP.xz, 2.0, 1.0) * 0.4);
  } else if (fStyle < 4.5) {
    alb = texture(uSurf, vec3(p * 0.5, ${SURF.CONCRETE}.0)).rgb;
  } else if (fStyle > 8.5 && fStyle < 9.5) {
    // Terrazzo: pale grey with dark and white chips, polished.
    float ch = hash12(floor(p * 26.0));
    float chip = step(0.72, ch) * (0.3 + 0.4 * fract(ch * 13.7));
    float pale = step(0.55, fract(ch * 7.31));
    alb = vec3(0.56, 0.56, 0.54) * (0.94 + worldNoise(vWorldP.xz, 6.0, 4.0) * 0.1);
    alb = mix(alb, vec3(0.3, 0.3, 0.31), chip * (1.0 - pale) * 0.6);
    alb = mix(alb, vec3(0.78, 0.78, 0.76), chip * pale * 0.5);
  } else if (fStyle > 9.5) {
    // Square grey tiles (80 cm), dark grout, each tile a slightly different shade.
    vec2 cell = floor(p / 0.8);
    vec2 cf = fract(p / 0.8);
    float grout = max(step(cf.x, 0.014), step(cf.y, 0.014));
    float sh = hash12(cell + floor(vWorldP.xz / 32.0) * 71.0);
    alb = vec3(0.46, 0.48, 0.48) * (0.9 + sh * 0.14) * (1.0 - grout * 0.5);
  } else if (fStyle > 7.5) {
    alb = texture(uSurf, vec3(p * 0.5, ${SURF.WOOD}.0)).rgb;
  } else if (fStyle < 5.5 || fStyle > 6.5) {
    // Two lanes: dashed yellow centre line on the shared edge, white lines near the kerbs.
    alb = texture(uSurf, vec3(p * 0.5, ${SURF.ASPHALT}.0)).rgb;
    float fz = fract(p.y * 0.5);
    float dc = (fStyle < 5.5 ? 1.0 - fz : fz) * 2.0;
    alb = mix(alb, vec3(0.78, 0.6, 0.14), step(dc, 0.07) * step(fract(p.x / 6.0), 0.5));
    alb = mix(alb, vec3(0.78), step(abs(dc - 1.72), 0.05));
  } else {
    // Still water that mirrors the sky.
    vec3 dir = normalize(vWorldP - cameraPosition);
    vec2 rip = vec2(sin(vWorldP.x * 1.3 + uTime * 0.7), sin(vWorldP.z * 1.1 - uTime * 0.5)) * 0.006;
    wEmis += skySample(normalize(vec3(dir.x + rip.x, -dir.y, dir.z + rip.y)), 2.0) * 0.8;
    alb = vec3(0.015, 0.02, 0.04);
    fogMul = 0.5;
  }
  diffuseColor.rgb *= alb * (1.0 + worldMacro() * ${f3(M.macroStrength * 0.5)});
}
diffuseColor.rgb *= 1.0 - clamp(-vWorldP.y * uDepth.x, 0.0, uDepth.y);
`;

/** Ceilings: stained tiles, pool tile, darkness, or open sky. */
const FRAG_MAP_CEILING = /* glsl */ `
float cStyle = floor(vStyle + 0.5);
if (cStyle < 0.5) {
  #include <map_fragment>
  float sn = worldNoise(vWorldP.xz, 4.0, 3.0);
  float body = smoothstep(${f3(M.ceilingStain[0])}, ${f3(M.ceilingStain[1])}, sn);
  float ring = smoothstep(${f3(M.ceilingStain[0])}, ${f3(M.ceilingStain[0] + 0.015)}, sn) - smoothstep(${f3(M.ceilingStain[0] + 0.015)}, ${f3(M.ceilingStain[0] + 0.045)}, sn);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86, 0.74, 0.5), clamp(body * 0.5 + ring * 0.55, 0.0, 1.0));
  diffuseColor.rgb *= 1.0 + worldMacro() * ${f3(M.macroStrength * 0.5)};
} else if (cStyle < 1.5) {
  diffuseColor.rgb *= texture(uSurf, vec3(vChunkPos.xz, ${SURF.POOL}.0)).rgb;
} else if (cStyle < 2.5) {
  diffuseColor.rgb *= vec3(0.045, 0.045, 0.05) * (0.7 + worldNoise(vWorldP.xz, 2.0, 1.0) * 0.6);
} else if (cStyle > 7.5 && cStyle < 8.5) {
  // Bare concrete slab between steel beams every 3 m (stores, workshops).
  vec2 cp = vChunkPos.xz;
  float beam = step(fract(cp.x / 3.0), 0.09);
  float grain = worldNoise(vWorldP.xz, 3.0, 2.0);
  diffuseColor.rgb *= mix(vec3(0.46, 0.47, 0.48) * (0.86 + grain * 0.28), vec3(0.14, 0.15, 0.17), beam);
} else if (cStyle > 8.5 && cStyle < 9.5) {
  // A clean suspended ceiling: the same tiles, but scrubbed pale and cool, on a white grid.
  #include <map_fragment>
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  diffuseColor.rgb = vec3(lum) * vec3(0.95, 0.98, 1.02) * 1.12;
} else if (cStyle > 9.5 && cStyle < 10.5) {
  // Smooth painted slab, a shallow downstand beam every 4.8 m.
  vec2 cp = vChunkPos.xz;
  float beam = min(1.0, step(fract(cp.x / 4.8), 0.05) + step(fract(cp.y / 4.8), 0.05));
  diffuseColor.rgb *= mix(vec3(0.76, 0.76, 0.74), vec3(0.52, 0.52, 0.51), beam) * (0.95 + worldNoise(vWorldP.xz, 3.0, 2.0) * 0.08);
} else if (cStyle > 5.5 && cStyle < 6.5) {
  // Hotel: smooth painted plaster, faintly stippled.
  float st = texture(uSurf, vec3(vChunkPos.xz * 3.0, ${SURF.CONCRETE}.0)).r;
  diffuseColor.rgb *= vec3(0.86, 0.83, 0.76) * (0.94 + st * 0.1) * (1.0 + worldMacro() * ${f3(M.macroStrength * 0.4)});
} else {
  isSky = 1.0;
  skyCol = skySample(normalize(vWorldP - cameraPosition), cStyle > 6.5 ? 3.0 : cStyle - 3.0);
  diffuseColor.rgb = vec3(0.0);
  fogMul = 0.0;
}
`;

const FRAG_MAP_PROP = /* glsl */ `
#include <map_fragment>
diffuseColor.rgb *= 1.0 - clamp(-vWorldP.y * uDepth.x, 0.0, uDepth.y);
`;

/** Pool water: a pale tint that mostly shows what's under it. */
const FRAG_MAP_WATER = /* glsl */ `
#include <map_fragment>
`;

/** Ripples bend the surface normal. */
const FRAG_NORMAL_WATER = /* glsl */ `
#include <normal_fragment_maps>
{
  vec2 g = waterSlope(vWorldP.xz, uTime);
  normal = normalize(normal + mat3(viewMatrix) * vec3(-g.x, 0.0, -g.y));
}
`;

/**
 * The water mirrors the ceiling: the rippled reflected ray is traced up to a ceiling a few
 * metres above, where the pool's panels hang on every other tile (lit where the light field
 * says they are). Grazing angles reflect more and hide what's under the surface.
 */
const FRAG_OPAQUE_WATER = /* glsl */ `
{
  vec3 V = normalize(cameraPosition - vWorldP);
  vec2 g = waterSlope(vWorldP.xz, uTime);
  vec3 Nw = normalize(vec3(-g.x * 1.6, 1.0, -g.y * 1.6));
  float fres = 0.02 + 0.98 * pow(1.0 - clamp(dot(Nw, V), 0.0, 1.0), 5.0);
  vec3 R = reflect(-V, Nw);
  vec3 hit = vWorldP + R * (${f3(Z.pool.reflectHeight)} / max(R.y, 0.08));
  vec2 hq = (hit.xz + uFieldOffset) * 0.5;
  vec2 cell = floor(hq);
  vec2 fq = abs(fract(hq) - 0.5);
  float panel = step(0.5, mod(cell.x, 2.0)) * step(0.5, mod(cell.y, 2.0))
    * (1.0 - smoothstep(0.25, 0.3, fq.x)) * (1.0 - smoothstep(0.1, 0.15, fq.y));
  float hitField = texture2D(uField, (hit.xz + uFieldOffset) * uFieldInv).r * uFieldScale;
  vec3 refl = uPanelColor * (panel * 2.4 * smoothstep(0.2, 0.6, hitField) + hitField * 0.22) + uBounce * hitField * 0.15;
  outgoingLight = mix(outgoingLight, refl, fres * 0.85) + refl * fres * 0.15;
  diffuseColor.a = mix(0.2, 0.96, fres);
}
`;

const FRAG_ROUGH_WALL = /* glsl */ `
float roughnessFactor = wStyle > 0.5 && wStyle < 1.5 ? 0.24 : roughness * (0.72 + wDetail.r * 0.4);
`;

const FRAG_ROUGH_FLOOR = /* glsl */ `
float roughnessFactor = fStyle > 5.5 && fStyle < 6.5 ? 0.12 : fStyle > 8.5 ? 0.38 : roughness;
`;

/**
 * Sample the baked light field before the light loop. The lookup is pushed a little along the
 * surface normal so a wall face samples its own room, not the one behind it.
 *
 * Point lights (the dynamic pool) are gated by it: they have no shadows, so without the gate a
 * pool light on a panel just outside the Pit Room would shine straight through its walls. With
 * it, dynamic light only brightens places that are genuinely lit. The flashlight is a spot light
 * and is never gated.
 */
const LIGHTS_BEGIN = /* glsl */ `
vec2 fieldUv = (vWorldP.xz + vChunkNormal.xz * 0.4 + uFieldOffset) * uFieldInv;
float fieldRaw = texture2D(uField, fieldUv).r * uFieldScale;
float pointGate = smoothstep(${L.pointGate[0].toFixed(3)}, ${L.pointGate[1].toFixed(3)}, fieldRaw);
${THREE.ShaderChunk.lights_fragment_begin.replace(
    'getPointLightInfo( pointLight, geometryPosition, directLight );',
    'getPointLightInfo( pointLight, geometryPosition, directLight );\n\t\tdirectLight.color *= pointGate;',
  )}
`;

/**
 * Baked panel light added as irradiance (plus warm bounce proportional to it), pool caustics
 * riding on it, and the dreamscapes' sky light (day or night) from its own channel.
 */
function fragField(faceWall, faceCeil) {
  return /* glsl */ `
#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse )
{
  float face = vChunkNormal.y > 0.5 ? 1.0 : (vChunkNormal.y < -0.5 ? ${faceCeil.toFixed(2)} : ${faceWall.toFixed(2)});
  irradiance += (uPanelColor * face + uBounce) * fieldRaw * PI;
  irradiance += uPanelColor * fieldRaw * wCaustic * ${f3(Z.caustics)} * PI;
  vec2 sky = texture2D(uDayField, fieldUv).rg;
  float skyFace = vChunkNormal.y > 0.5 ? 1.0 : (vChunkNormal.y < -0.5 ? 0.35 : 0.72);
  irradiance += (uDayColor * sky.r + uNightColor * sky.g) * skyFace * PI;
}
#endif
`;
}

const EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += wEmis;
`;

const OPAQUE_SKY = /* glsl */ `
if (isSky > 0.5) outgoingLight = skyCol;
#include <opaque_fragment>
`;

/**
 * Shared materials and the uniforms every patched world shader reads. One material per surface
 * type, reused by all pooled chunk views, props and the entity.
 */
export class Materials {
  /** @param {number} anisotropy */
  constructor(anisotropy) {
    const wall = createWallpaper(anisotropy);
    this.textures = {
      wallpaper: wall.map,
      wallDetail: wall.detail,
      carpet: createCarpet(anisotropy),
      ceiling: createCeilingTile(anisotropy),
      panel: createLightPanel(anisotropy),
      macro: createMacroTexture(anisotropy),
      surf: createSurfaceArray(anisotropy),
      sky: createSkyAtlas(),
    };
    const size = L.fieldMeters;
    /** Uniform objects shared by reference across every patched material. */
    this.uniforms = {
      uTime: { value: 0 },
      uBreath: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uBreathCfg: { value: new THREE.Vector3(M.breathAmplitude, M.breathSpeed, M.breathRadius) },
      uField: { value: /** @type {THREE.Texture|null} */ (null) },
      uFieldOffset: { value: new THREE.Vector2() },
      uFieldInv: { value: 1 / size },
      uFieldScale: { value: L.fieldMax * L.fieldIntensity },
      uPanelColor: { value: new THREE.Color(...L.panelColor) },
      uBounce: { value: new THREE.Color(...L.bounceColor).multiplyScalar(L.bounceStrength) },
      uMacro: { value: this.textures.macro },
      uMacroOff: { value: new THREE.Vector4() },
      uDetail: { value: this.textures.wallDetail },
      uStain: { value: new THREE.Vector2(M.wallStainStrength, M.wallStainHeight) },
      uDepth: { value: new THREE.Vector2(M.depthDarkenPerMeter, M.depthDarkenMax) },
      uSurf: { value: this.textures.surf },
      uSkyMap: { value: this.textures.sky },
      uDayField: { value: /** @type {THREE.Texture|null} */ (null) },
      uDayColor: { value: new THREE.Color(...Z.dayLight) },
      uNightColor: { value: new THREE.Color(...Z.nightLight) },
      uSkyGain: { value: Z.skyGain },
    };
    /** Global panel-light multiplier (blackouts dim the baked field without re-baking). */
    this.fieldLevel = 1;
    /** Panel colour the zone environment asks for (pool light is whiter); blended per frame. */
    this.panelTint = new THREE.Color(...L.panelColor);

    this.wall = new THREE.MeshStandardMaterial({ map: this.textures.wallpaper, roughness: M.wallRoughness, metalness: 0 });
    this.patch(this.wall, 'wall', FRAG_MAP_WALL, FRAG_ROUGH_WALL, 0.85, 0.5);

    this.floor = new THREE.MeshStandardMaterial({ map: this.textures.carpet, roughness: M.floorRoughness, metalness: 0 });
    this.patch(this.floor, 'floor', FRAG_MAP_FLOOR, FRAG_ROUGH_FLOOR, 0.85, 0.5, { style: true });

    this.ceiling = new THREE.MeshStandardMaterial({ map: this.textures.ceiling, roughness: M.ceilingRoughness, metalness: 0 });
    this.patch(this.ceiling, 'ceiling', FRAG_MAP_CEILING, null, 0.85, 0.55, { style: true });

    this.panel = new THREE.MeshBasicMaterial({ map: this.textures.panel });
    this.panel.defines = { FOG_SCALE: CONFIG.fog.panelFogScale.toFixed(3) };

    this.rail = new THREE.MeshStandardMaterial({ color: 0x3a3631, roughness: 0.42, metalness: 0.75 });
    this.patch(this.rail, 'rail', FRAG_MAP_PROP, null, 0.85, 0.5);

    /** Vertex-coloured props (chairs, doors, outlets). */
    this.prop = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.08 });
    this.patch(this.prop, 'prop', FRAG_MAP_PROP, null, 0.85, 0.5);

    /** The shallow water over every poolroom floor. */
    this.water = new THREE.MeshStandardMaterial({
      color: new THREE.Color(...Z.waterColor), roughness: 0.05, metalness: 0, transparent: true, depthWrite: false,
    });
    this.patch(this.water, 'water', FRAG_MAP_WATER, null, 0.85, 0.5, { normal: FRAG_NORMAL_WATER, opaque: FRAG_OPAQUE_WATER });
  }

  /**
   * Inject the world shader code into a built-in material.
   * @param {THREE.Material} mat
   * @param {string} kind
   * @param {string} mapCode replacement for <map_fragment>
   * @param {string|null} roughCode replacement for <roughnessmap_fragment>
   * @param {number} faceWall light-field factor for vertical faces
   * @param {number} faceCeil light-field factor for downward faces
   * @param {{ style?: boolean, normal?: string, opaque?: string, skinned?: boolean }} [opts] per-vertex
   *   style attribute; extra code after the normal maps / before the final colour; a skinned mesh
   */
  patch(mat, kind, mapCode, roughCode, faceWall, faceCeil, opts = {}) {
    const U = this.uniforms;
    const defines = { ...(mat.defines || {}), WORLD_FOGMUL: '' };
    if (kind === 'wall') defines.WORLD_WALL = '';
    if (opts.style) defines.WORLD_STYLE = '';
    mat.defines = defines;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, U);
      const vs = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`);
      shader.vertexShader = opts.skinned
        ? vs.replace('#include <project_vertex>', VERT_SKINNED)
        : vs.replace('#include <begin_vertex>', VERT_BEGIN).replace('#include <project_vertex>', VERT_PROJECT);
      let fs = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
        .replace('#include <map_fragment>', mapCode)
        .replace('#include <lights_fragment_begin>', LIGHTS_BEGIN)
        .replace('#include <lights_fragment_maps>', fragField(faceWall, faceCeil))
        .replace('#include <emissivemap_fragment>', EMISSIVE)
        .replace('#include <opaque_fragment>', (opts.opaque || '') + OPAQUE_SKY);
      if (roughCode) fs = fs.replace('#include <roughnessmap_fragment>', roughCode);
      if (opts.normal) fs = fs.replace('#include <normal_fragment_maps>', opts.normal);
      shader.fragmentShader = fs;
    };
    mat.customProgramCacheKey = () => `world-${kind}`;
  }

  /**
   * Keep world-space lookups stable across floating-origin shifts.
   * @param {number} originX @param {number} originZ
   */
  setOrigin(originX, originZ) {
    const size = L.fieldMeters;
    this.uniforms.uFieldOffset.value.set(mod(originX, size), mod(originZ, size));
    const [a, b] = T.macroMeters;
    this.uniforms.uMacroOff.value.set(mod(originX, a), mod(originZ, a), mod(originZ, b), mod(originX, b));
  }

  /**
   * Per-frame uniforms.
   * @param {number} time seconds
   * @param {THREE.Vector3} camPos scene-local camera position
   * @param {number} breath 0..1 breathing-wallpaper strength
   * @param {number} [dt] frame time (the panel tint eases toward the zone's)
   */
  update(time, camPos, breath, dt = 0) {
    const U = this.uniforms;
    U.uTime.value = time;
    U.uCamPos.value.copy(camPos);
    U.uBreath.value = breath;
    U.uFieldScale.value = L.fieldMax * L.fieldIntensity * this.fieldLevel;
    if (dt > 0) U.uPanelColor.value.lerp(this.panelTint, 1 - Math.exp(-dt / 1.2));
  }

  /** @param {number} a */
  setAnisotropy(a) {
    for (const k of ['wallpaper', 'wallDetail', 'carpet', 'ceiling', 'panel', 'surf']) {
      const t = /** @type {THREE.Texture} */ (/** @type {any} */ (this.textures)[k]);
      if (t.anisotropy !== a) {
        t.anisotropy = a;
        t.needsUpdate = true;
      }
    }
  }
}

/** Positive modulo. */
function mod(a, n) {
  return ((a % n) + n) % n;
}
