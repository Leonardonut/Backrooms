import { canvasTexture, clamp255, makeCanvas } from './noise.js';

/**
 * Fluorescent troffer: a metal frame around a prismatic grid diffuser, brighter along the two
 * tube lines. Brightness per instance (ON / FLICKER / DEAD / BUZZ) comes from instance colour.
 * @param {number} anisotropy
 */
export function createLightPanel(anisotropy) {
  const W = 256;
  const H = 128;
  const { canvas, ctx, img, data } = makeCanvas(W, H);
  const frame = 7;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inFrame = x < frame || y < frame || x >= W - frame || y >= H - frame;
      if (inFrame) {
        const bevel = Math.min(x, y, W - 1 - x, H - 1 - y) / frame;
        const v = 70 + bevel * 60;
        data[i] = v; data[i + 1] = v; data[i + 2] = v * 0.95;
        data[i + 3] = 255;
        continue;
      }
      // Two tubes along the long axis glow through the diffuser.
      const ty = (y - frame) / (H - frame * 2);
      const tube = Math.max(Math.exp(-((ty - 0.3) ** 2) / 0.012), Math.exp(-((ty - 0.7) ** 2) / 0.012));
      // Prismatic grid: tiny squares.
      const gx = x % 6;
      const gy = y % 6;
      const grid = gx === 0 || gy === 0 ? 0.86 : 1;
      const edgeFade = Math.min(1, Math.min(x - frame, y - frame, W - frame - x, H - frame - y) / 10);
      const v = (0.72 + tube * 0.28) * grid * (0.85 + 0.15 * edgeFade);
      data[i] = clamp255(v * 255);
      data[i + 1] = clamp255(v * 250);
      data[i + 2] = clamp255(v * 236);
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(canvas, true, anisotropy);
}
