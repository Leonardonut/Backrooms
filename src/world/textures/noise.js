import * as THREE from 'three';
import { hash3 } from '../../core/rng.js';

/**
 * Tileable value noise: the lattice wraps every `period` cells, so a texture built from it
 * repeats seamlessly.
 * @param {number} seed
 * @param {number} x in lattice units
 * @param {number} y
 * @param {number} period lattice cells per tile
 * @returns {number} 0..1
 */
export function tileNoise(seed, x, y, period) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ax = ((x0 % period) + period) % period;
  const ay = ((y0 % period) + period) % period;
  const bx = (ax + 1) % period;
  const by = (ay + 1) % period;
  const a = hash3(seed, ax, ay, 3) / 4294967296;
  const b = hash3(seed, bx, ay, 3) / 4294967296;
  const c = hash3(seed, ax, by, 3) / 4294967296;
  const d = hash3(seed, bx, by, 3) / 4294967296;
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

/**
 * Tileable fractal noise over a texture of `size` pixels.
 * @param {number} seed
 * @param {number} px pixel x
 * @param {number} py pixel y
 * @param {number} size texture size
 * @param {number} basePeriod lattice cells across the texture for the first octave
 * @param {number} octaves
 * @returns {number} 0..1
 */
export function tileFbm(seed, px, py, size, basePeriod, octaves) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += tileNoise(seed + o * 1013, (px / size) * period, (py / size) * period, period) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/**
 * Create a canvas + 2D context + ImageData of the given size.
 * @param {number} w
 * @param {number} h
 */
export function makeCanvas(w, h = w) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
  const img = ctx.createImageData(w, h);
  return { canvas, ctx, img, data: img.data };
}

/**
 * Wrap a canvas as a repeating, mipmapped texture.
 * @param {HTMLCanvasElement} canvas
 * @param {boolean} srgb colour data (true) or linear data such as roughness (false)
 * @param {number} anisotropy
 */
export function canvasTexture(canvas, srgb, anisotropy) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** @param {number} v */
export function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * A 256² tileable low-frequency noise texture used at two incommensurate world scales to
 * break up visible texture repetition across big surfaces.
 * @param {number} anisotropy
 */
export function createMacroTexture(anisotropy) {
  const S = 256;
  const { canvas, ctx, img, data } = makeCanvas(S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = tileFbm(0x77aa, x, y, S, 4, 4);
      const v = clamp255(128 + (n - 0.5) * 2.2 * 127);
      const i = (y * S + x) * 4;
      data[i] = v;
      data[i + 1] = clamp255(128 + (tileNoise(0x1234, (x / S) * 16, (y / S) * 16, 16) - 0.5) * 255);
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(canvas, false, anisotropy);
}
