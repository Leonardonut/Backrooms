import { CONFIG } from '../../config.js';
import { hash3 } from '../../core/rng.js';
import { canvasTexture, clamp255, makeCanvas, tileFbm, tileNoise } from './noise.js';

/**
 * The yellow wallpaper: mono-yellow base, faint vertical stripes with a small chevron motif,
 * low-frequency moisture blotches and paper grain. Seamless (all noise is periodic).
 *
 * Also returns a detail map (linear): R = roughness variation, G = grime noise used by the
 * shader for damp stains creeping up from the floor, B = vertical drip streaks.
 * @param {number} anisotropy
 * @returns {{ map: import('three').Texture, detail: import('three').Texture }}
 */
export function createWallpaper(anisotropy) {
  const W = CONFIG.textures.wallpaper;
  const S = CONFIG.textures.size;
  const { canvas, ctx, img, data } = makeCanvas(S);
  const det = makeCanvas(S);
  const [br, bg, bb] = W.base;
  const period = W.stripePeriodPx;
  const chev = W.chevronDepthPx;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Stripes: a soft ridge at each stripe edge plus a fine centre line.
      const sx = x % period;
      const edge = Math.min(sx, period - sx) / (period / 2);
      let stripe = 1 - Math.pow(1 - edge, 6) * 0.9;
      const centre = Math.abs(sx - period / 2);
      if (centre < 1) stripe -= 0.35;
      // Chevrons: V shapes stacked down each stripe.
      const cy = (y + Math.abs(sx - period / 2) * (chev / (period / 2))) % (period * 0.75);
      const chevron = cy < 1.6 ? 1 : 0;
      const pattern = (1 - stripe) * 0.6 + chevron * 0.55;

      const blotch = tileFbm(0x5ea1, x, y, S, 3, 4);
      const grain = (hash3(0x9a1, x, y, 1) / 4294967296 - 0.5) * 2;
      const tint = tileNoise(0x42, (x / S) * 6, (y / S) * 6, 6) - 0.5;

      let k = 1 - pattern * W.stripeContrast;
      k *= 1 - (blotch - 0.45) * W.blotchContrast * 2;
      k *= 1 + grain * W.grain;
      const i = (y * S + x) * 4;
      data[i] = clamp255(br * k * (1 + tint * 0.03));
      data[i + 1] = clamp255(bg * k * (1 - tint * 0.02));
      data[i + 2] = clamp255(bb * k * (1 - blotch * 0.12));
      data[i + 3] = 255;

      // Detail map.
      const rough = 0.82 + (blotch - 0.5) * 0.25 + grain * 0.04 + pattern * 0.05;
      const grime = tileFbm(0x61e, x, y, S, 5, 5);
      const dripCol = tileNoise(0xd21, (x / S) * 48, 0.5, 48);
      const drip = Math.pow(Math.max(0, dripCol - 0.55) / 0.45, 1.5) * (0.6 + 0.4 * tileNoise(0xd22, (x / S) * 48, (y / S) * 3, 48));
      const j = (y * S + x) * 4;
      det.data[j] = clamp255(rough * 255);
      det.data[j + 1] = clamp255(grime * 255);
      det.data[j + 2] = clamp255(drip * 255);
      det.data[j + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  det.ctx.putImageData(det.img, 0, 0);
  return { map: canvasTexture(canvas, true, anisotropy), detail: canvasTexture(det.canvas, false, anisotropy) };
}
