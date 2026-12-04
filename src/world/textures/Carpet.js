import { CONFIG } from '../../config.js';
import { hash3, mulberry32 } from '../../core/rng.js';
import { canvasTexture, clamp255, makeCanvas, tileFbm } from './noise.js';

/**
 * Damp beige-brown office carpet: high-frequency speckle and short fibre strokes. 512 px covers
 * 2 m, so the speckle reads as carpet pile up close. Wet patches are added in world space by the
 * floor shader: baked into this 2 m tile they would repeat in an obvious grid.
 * @param {number} anisotropy
 */
export function createCarpet(anisotropy) {
  const C = CONFIG.textures.carpet;
  const S = CONFIG.textures.size;
  const { canvas, ctx, img, data } = makeCanvas(S);
  const [br, bg, bb] = C.base;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const h = hash3(0xc4, x, y, 2) / 4294967296;
      const h2 = hash3(0xc5, x >> 1, y >> 1, 2) / 4294967296;
      // Pile: two scales of speckle so it doesn't look like TV static.
      let k = 1 + (h - 0.5) * C.speckle + (h2 - 0.5) * C.speckle * 0.8;
      if (h > 0.985) k *= 0.72;
      if (h < 0.01) k *= 1.18;
      const low = tileFbm(0xca1, x, y, S, 6, 4);
      k *= 1 + (low - 0.5) * 0.12;
      const i = (y * S + x) * 4;
      data[i] = clamp255(br * k);
      data[i + 1] = clamp255(bg * k);
      data[i + 2] = clamp255(bb * k);
      data[i + 3] = 255;
    }
  }
  // Fibre strokes: short slanted lines that catch the light.
  ctx.putImageData(img, 0, 0);
  const frng = mulberry32(0xf1be);
  ctx.globalAlpha = 0.07;
  ctx.lineWidth = 1;
  for (let i = 0; i < 2600; i++) {
    const x = frng() * S;
    const y = frng() * S;
    const a = frng() * Math.PI;
    const l = 2 + frng() * 4;
    ctx.strokeStyle = frng() < 0.5 ? '#2b2012' : '#d8c49a';
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        if (x + ox < -8 || x + ox > S + 8 || y + oy < -8 || y + oy > S + 8) continue;
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
        ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;
  return canvasTexture(canvas, true, anisotropy);
}
