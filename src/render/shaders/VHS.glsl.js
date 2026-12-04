/**
 * VHS camcorder look, as GLSL functions composed into the single post pass (see PostFX).
 * Runs after tone mapping, in display space, like a real tape transfer.
 */
export const VHS_GLSL = /* glsl */ `
float vhsHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Horizontal line jitter: a band of the frame slips sideways for a moment.
vec2 vhsJitter(vec2 uv, float amount, float time) {
  float band = step(0.5, fract(sin(floor(uv.y * 38.0 + time * 7.0) * 91.7) * 43758.5));
  float wobble = sin(uv.y * 140.0 + time * 60.0) * 0.35 + 0.65;
  return vec2(uv.x + amount * band * wobble, uv.y);
}

// Chromatic aberration, stronger toward the edges of the frame.
vec3 vhsAberration(sampler2D tex, vec2 uv, float strength) {
  vec2 c = uv - 0.5;
  float edge = dot(c, c) * 2.2;
  vec2 off = c * strength * (0.35 + edge * 1.65);
  float r = texture2D(tex, uv + off).r;
  float g = texture2D(tex, uv).g;
  float b = texture2D(tex, uv - off).b;
  return vec3(r, g, b);
}

vec3 vhsGrain(vec3 col, vec2 uv, float time, float amount) {
  float n = vhsHash(uv * 1024.0 + fract(time * 13.37) * 97.0) - 0.5;
  // Grain is stronger in the shadows, like real tape noise.
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  return col + n * amount * (1.4 - lum);
}

vec3 vhsScanlines(vec3 col, vec2 uv, vec2 res, float amount, float time) {
  float line = sin((uv.y * res.y + time * 30.0) * 1.5708) * 0.5 + 0.5;
  return col * (1.0 - amount * line);
}

vec3 vhsVignette(vec3 col, vec2 uv, float amount) {
  vec2 c = uv - 0.5;
  float v = smoothstep(0.85, 0.2, length(c * vec2(1.05, 1.25)));
  return col * mix(1.0, v, amount);
}
`;
