import * as THREE from 'three';
import { hash3 } from '../../core/rng.js';
import { clamp255, tileFbm, tileNoise } from './noise.js';

const S = 512;

/** Layers of the surface array (sampled by the world shaders per style). */
export const SURF = Object.freeze({ POOL: 0, HOTEL_WALL: 1, HOTEL_CARPET: 2, GRASS: 3, CONCRETE: 4, ASPHALT: 5, WOOD: 6 });
const LAYERS = 7;

/** 0..1 hash of an integer pair. */
function h2(seed, x, y) {
  return hash3(seed, x, y, 9) / 4294967296;
}

/**
 * Glazed pool tile, 1 m per repeat: 4 × 4 tiles of 25 cm, each glaze a touch different, with
 * grey grout and a soft sheen toward one corner of every tile.
 * @param {Uint8ClampedArray} out
 */
function poolTile(out) {
  const T = S / 4;
  const G = 2.2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const tx = Math.floor(x / T);
      const ty = Math.floor(y / T);
      const fx = x - tx * T;
      const fy = y - ty * T;
      const i = (y * S + x) * 4;
      const edge = Math.min(fx, fy, T - 1 - fx, T - 1 - fy);
      if (edge < G) {
        // Grout, slightly darker toward its middle line.
        const g = 196 + edge * 6 + (h2(0x6a0, x, y) - 0.5) * 10;
        out[i] = clamp255(g * 0.97);
        out[i + 1] = clamp255(g);
        out[i + 2] = clamp255(g * 0.99);
      } else {
        const v = 0.95 + (h2(0x7117, tx, ty) - 0.5) * 0.07;
        // Bevel: tiles round off into the grout.
        const bev = Math.min(1, (edge - G) / 4);
        const sheen = 1 + 0.05 * Math.max(0, 1 - Math.hypot(fx - T * 0.3, fy - T * 0.3) / (T * 0.55));
        const grain = 1 + (h2(0x9a2, x, y) - 0.5) * 0.025;
        const k = v * (0.86 + 0.14 * bev) * sheen * grain;
        out[i] = clamp255(226 * k);
        out[i + 1] = clamp255(236 * k);
        out[i + 2] = clamp255(238 * k);
      }
      out[i + 3] = 255;
    }
  }
}

/**
 * Hotel wallpaper, 1 m per repeat: cream with pairs of fine stripes and a small damask
 * medallion between them, like every corridor of every chain hotel.
 * @param {Uint8ClampedArray} out
 */
function hotelWall(out) {
  const P = S / 4;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const fx = x % P;
      let k = 1;
      // Two stripes per repeat, 6 px apart.
      if (Math.abs(fx - 4) < 2 || Math.abs(fx - 12) < 2) k *= 0.9;
      // Medallion: a diamond with a smaller diamond inside, every quarter metre.
      const cx = fx - P * 0.6;
      const cy = (y % P) - P / 2;
      const dd = Math.abs(cx) / 16 + Math.abs(cy) / 26;
      if (dd < 1 && dd > 0.78) k *= 0.93;
      else if (dd < 0.42) k *= 0.95;
      k *= 1 + (tileFbm(0x4e7, x, y, S, 8, 3) - 0.5) * 0.06 + (h2(0x3e1, x, y) - 0.5) * 0.03;
      out[i] = clamp255(212 * k);
      out[i + 1] = clamp255(194 * k);
      out[i + 2] = clamp255(158 * k);
      out[i + 3] = 255;
    }
  }
}

/**
 * Hotel carpet, 2 m per repeat: dark red with a gold lattice of diamonds and a smaller
 * four-leaf mark inside each, short-pile speckle over everything.
 * @param {Uint8ClampedArray} out
 */
function hotelCarpet(out) {
  const P = S / 4;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const fx = (x % P) - P / 2;
      const fy = (y % P) - P / 2;
      const dia = Math.abs(fx) + Math.abs(fy);
      let r = 104;
      let g = 34;
      let b = 30;
      // Lattice lines (the diamond edges) and a gold dot at every crossing.
      const line = Math.abs(dia - P / 2);
      if (line < 3.2) { r = 172; g = 128; b = 58; }
      else if (line < 6) { r = 70; g = 26; b = 22; }
      // Inner mark: a small four-leaf shape.
      const leaf = Math.min(Math.hypot(fx - 9, fy), Math.hypot(fx + 9, fy), Math.hypot(fx, fy - 9), Math.hypot(fx, fy + 9));
      if (leaf < 6) { r = 150; g = 104; b = 48; }
      if (Math.hypot(fx, fy) < 3.5) { r = 60; g = 70; b = 46; }
      const k = 1 + (h2(0xca7, x, y) - 0.5) * 0.24 + (h2(0xca8, x >> 1, y >> 1) - 0.5) * 0.14 + (tileFbm(0xc0c, x, y, S, 6, 3) - 0.5) * 0.18;
      out[i] = clamp255(r * k);
      out[i + 1] = clamp255(g * k);
      out[i + 2] = clamp255(b * k);
      out[i + 3] = 255;
    }
  }
}

/**
 * Lawn, 2 m per repeat: mottled green with lighter and darker blades and the odd dry patch.
 * @param {Uint8ClampedArray} out
 */
function grass(out) {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const m = tileFbm(0x96a, x, y, S, 16, 3);
      const blade = h2(0x96c, x, y >> 2);
      const tip = h2(0x96d, x >> 1, y >> 3);
      const k = 0.86 + m * 0.24 + (blade - 0.5) * 0.3;
      out[i] = clamp255((56 + tip * 14) * k);
      out[i + 1] = clamp255(104 * k);
      out[i + 2] = clamp255(36 * k);
      out[i + 3] = 255;
    }
  }
}

/**
 * Concrete paving, 2 m per repeat (one slab, joints at the edges): grey with aggregate
 * speckle and faint stains.
 * @param {Uint8ClampedArray} out
 */
function concrete(out) {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const edge = Math.min(x, y, S - 1 - x, S - 1 - y);
      let k = 0.9 + tileFbm(0xc0e, x, y, S, 6, 4) * 0.2 + (h2(0xc0f, x, y) - 0.5) * 0.12;
      if (h2(0xc10, x, y) > 0.992) k *= 0.7;
      if (edge < 2) k *= 0.55;
      else if (edge < 4) k *= 0.85;
      out[i] = clamp255(152 * k);
      out[i + 1] = clamp255(150 * k);
      out[i + 2] = clamp255(144 * k);
      out[i + 3] = 255;
    }
  }
}

/**
 * Asphalt, 2 m per repeat: near-black with light aggregate and tar-bleed patches.
 * @param {Uint8ClampedArray} out
 */
function asphalt(out) {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const n = h2(0xa5f, x, y);
      let k = 0.85 + tileFbm(0xa60, x, y, S, 8, 3) * 0.25 + (n - 0.5) * 0.35;
      if (n > 0.97) k *= 1.6;
      k *= 1 - Math.max(0, tileNoise(0xa61, (x / S) * 5, (y / S) * 5, 5) - 0.7) * 0.8;
      out[i] = clamp255(62 * k);
      out[i + 1] = clamp255(62 * k);
      out[i + 2] = clamp255(64 * k);
      out[i + 3] = 255;
    }
  }
}

/**
 * Plank floor, 2 m per repeat: eight boards of 25 cm, each with its own tone, staggered end
 * joints, and grain running along it.
 * @param {Uint8ClampedArray} out
 */
function wood(out) {
  const B = S / 8;
  for (let y = 0; y < S; y++) {
    const board = Math.floor(y / B);
    const fy = y - board * B;
    const tone = 0.82 + h2(0x3d0, board, 0) * 0.3;
    const joint = Math.floor(h2(0x3d1, board, 1) * S);
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const grain = tileNoise(0x3d2 + board, (x / S) * 3, (fy / B) * 6 + board * 7, 6);
      const fine = h2(0x3d3, x >> 2, y);
      let k = tone * (0.86 + grain * 0.24 + (fine - 0.5) * 0.06);
      if (fy < 2) k *= 0.55;
      if (Math.abs(x - joint) < 2 || Math.abs(x - joint + S) < 2) k *= 0.6;
      out[i] = clamp255(118 * k);
      out[i + 1] = clamp255(76 * k);
      out[i + 2] = clamp255(46 * k);
      out[i + 3] = 255;
    }
  }
}

/**
 * All surfaces of the other places in one mipmapped texture array (one sampler, one lookup).
 * @param {number} anisotropy
 */
export function createSurfaceArray(anisotropy) {
  const data = new Uint8Array(S * S * 4 * LAYERS);
  const layer = (k) => new Uint8ClampedArray(data.buffer, S * S * 4 * k, S * S * 4);
  poolTile(layer(SURF.POOL));
  hotelWall(layer(SURF.HOTEL_WALL));
  hotelCarpet(layer(SURF.HOTEL_CARPET));
  grass(layer(SURF.GRASS));
  concrete(layer(SURF.CONCRETE));
  asphalt(layer(SURF.ASPHALT));
  wood(layer(SURF.WOOD));
  const t = new THREE.DataArrayTexture(data, S, S, LAYERS);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}
