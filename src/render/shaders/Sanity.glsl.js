/**
 * The sanity layer, composed into the same post pass as the VHS look (see PostFX). `insanity`
 * goes 0 → 1 as sanity drops: slow edge warp, stronger aberration, desaturation, occasional
 * frame tearing, and brief afterimages of an earlier frame.
 */
export const SANITY_GLSL = /* glsl */ `
// Slow breathing warp of the screen edges (the centre stays still so aiming still works).
vec2 sanityWarp(vec2 uv, float insanity, float warp, float time) {
  vec2 c = uv - 0.5;
  float edge = smoothstep(0.15, 0.75, length(c));
  float w = warp * insanity * edge;
  c += vec2(sin(time * 0.7 + c.y * 5.0), cos(time * 0.53 + c.x * 4.0)) * w;
  return c + 0.5;
}

// A horizontal tear: rows inside a band are offset and slightly repeated.
vec2 sanityTear(vec2 uv, float tear, float tearY, float time) {
  float band = 1.0 - smoothstep(0.0, 0.035, abs(uv.y - tearY));
  float shift = tear * band * (0.5 + 0.5 * sin(uv.y * 900.0 + time * 90.0));
  return vec2(fract(uv.x + shift), uv.y);
}

vec3 sanityDesaturate(vec3 col, float amount) {
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  return mix(col, vec3(l) * vec3(1.02, 1.0, 0.94), amount);
}
`;
