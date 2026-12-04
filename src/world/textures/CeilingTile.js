import { CONFIG } from '../../config.js';
import { hash3, mulberry32 } from '../../core/rng.js';
import { canvasTexture, clamp255, makeCanvas, tileFbm } from './noise.js';

/**
 * Off-white acoustic ceiling tiles in a T-bar grid: pinholes, fissures, and yellowed water
 * stains on some tiles. Per-instance colour in the ceiling InstancedMesh adds further variation.
 * @param {number} anisotropy
 */
export function createCeilingTile(anisotropy) {
  const C = CONFIG.textures.ceiling;
  const S = CONFIG.textures.size;
  const n = C.tilesPerSide;
  const cell = S / n;
  const { canvas, ctx, img, data } = makeCanvas(S);
  const [br, bg, bb] = C.base;
  const rng = mulberry32(0xce11);
  // Which tiles in the texture carry a stain, and where.
  const stains = [];
  for (let ty = 0; ty < n; ty++) {
    for (let tx = 0; tx < n; tx++) {
      if (rng() < C.stainChance) {
        stains.push([(tx + 0.2 + rng() * 0.6) * cell, (ty + 0.2 + rng() * 0.6) * cell, cell * (0.15 + rng() * 0.3), 0.5 + rng() * 0.5]);
      }
    }
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const lx = x % cell;
      const ly = y % cell;
      const barD = Math.min(lx, cell - lx, ly, cell - ly);
      const fiss = tileFbm(0xf155, x, y, S, 24, 3);
      const speck = hash3(0xce, x, y, 4) / 4294967296;
      let k = 1 - (fiss - 0.5) * 0.08 + (speck - 0.5) * 0.05;
      let r = br;
      let g = bg;
      let b = bb;
      // T-bar grid: a thin metal strip with a slight highlight and a shadow on one side.
      if (barD < 3) {
        r = 205; g = 202; b = 192;
        k = barD < 1 ? 1.04 : 0.93;
      } else if (barD < 5) {
        k *= 0.9;
      }
      // Stains: concentric brownish rings.
      let stain = 0;
      for (const [sx, sy, rad, s] of stains) {
        const d = Math.hypot(x - sx, y - sy) / rad;
        const wobble = tileFbm(0x57a1, x, y, S, 12, 3) * 0.5;
        const dd = d + wobble - 0.25;
        if (dd < 1) stain = Math.max(stain, (1 - dd) * s * 0.55 + (dd > 0.82 ? 0.25 * s : 0));
      }
      const i = (y * S + x) * 4;
      data[i] = clamp255(r * k * (1 - stain * 0.18));
      data[i + 1] = clamp255(g * k * (1 - stain * 0.3));
      data[i + 2] = clamp255(b * k * (1 - stain * 0.6));
      data[i + 3] = 255;
    }
  }
  // Pinholes.
  const prng = mulberry32(0x9147);
  for (let i = 0; i < C.pinholes; i++) {
    const x = Math.floor(prng() * S);
    const y = Math.floor(prng() * S);
    if (Math.min(x % cell, cell - (x % cell), y % cell, cell - (y % cell)) < 6) continue;
    const j = (y * S + x) * 4;
    const dark = 0.55 + prng() * 0.2;
    data[j] *= dark;
    data[j + 1] *= dark;
    data[j + 2] *= dark;
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(canvas, true, anisotropy);
}
