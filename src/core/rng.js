/**
 * Deterministic randomness. Everything about the world is a pure function of (seed, coords):
 * chunks, regions, doorways, landmarks. Gameplay randomness uses a separate seeded stream.
 */

/**
 * Integer finaliser (lowbias32 by Chris Wellons): excellent avalanche for cheap.
 * @param {number} h
 * @returns {number} int32
 */
function mix(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h;
}

/**
 * mulberry32 PRNG.
 * @param {number} seed uint32
 * @returns {() => number} generator of floats in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Hash two integer coordinates with a seed.
 * @param {number} seed
 * @param {number} x
 * @param {number} z
 * @returns {number} uint32
 */
export function hash2D(seed, x, z) {
  let h = mix(seed ^ 0x9e3779b9);
  h = mix(h ^ (x | 0));
  h = mix(h + Math.imul(z | 0, 0x632be5ab));
  return h >>> 0;
}

/**
 * Hash three integers (coords + a salt that names the decision being made).
 * @param {number} seed
 * @param {number} x
 * @param {number} z
 * @param {number} salt
 * @returns {number} uint32
 */
export function hash3(seed, x, z, salt) {
  let h = hash2D(seed, x, z);
  h = mix(h ^ Math.imul(salt | 0, 0x2c1b3c6d));
  return h >>> 0;
}

/**
 * Hash to a float in [0, 1).
 * @param {number} seed
 * @param {number} x
 * @param {number} z
 * @param {number} [salt]
 * @returns {number}
 */
export function hashFloat(seed, x, z, salt = 0) {
  return hash3(seed, x, z, salt) / 4294967296;
}

/**
 * Smooth 2D value noise in [0, 1). Lattice at integer coordinates.
 * @param {number} seed
 * @param {number} x
 * @param {number} z
 * @returns {number}
 */
export function valueNoise2D(seed, x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hashFloat(seed, x0, z0, 7);
  const b = hashFloat(seed, x0 + 1, z0, 7);
  const c = hashFloat(seed, x0, z0 + 1, 7);
  const d = hashFloat(seed, x0 + 1, z0 + 1, 7);
  const top = a + (b - a) * sx;
  const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sz;
}

/**
 * Hash a string seed to uint32 (FNV-1a, then mixed). Numeric strings hash like any text,
 * so "123" and "0123" are different seeds; that is intentional and matches what players type.
 * @param {string} str
 * @returns {number}
 */
export function seedFromString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return mix(h) >>> 0;
}

/**
 * Convenience wrapper around mulberry32 for gameplay randomness.
 */
export class Rng {
  /** @param {number} seed */
  constructor(seed) {
    this.next = mulberry32(seed);
  }

  /** @returns {number} float in [a, b) */
  range(a, b) {
    return a + (b - a) * this.next();
  }

  /** @returns {number} integer in [a, b] */
  int(a, b) {
    return a + Math.floor(this.next() * (b - a + 1));
  }

  /** @param {number} p @returns {boolean} */
  chance(p) {
    return this.next() < p;
  }

  /**
   * @template T
   * @param {T[]} arr
   * @returns {T}
   */
  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }

  /** @param {[number, number]} pair @returns {number} */
  inRange(pair) {
    return this.range(pair[0], pair[1]);
  }
}

/**
 * Deterministic weighted pick using a [0,1) roll.
 * @param {Record<string, number>} weights
 * @param {number} roll
 * @returns {string}
 */
export function weightedPick(weights, roll) {
  let total = 0;
  for (const k in weights) total += weights[k];
  let acc = 0;
  const target = roll * total;
  let last = '';
  for (const k in weights) {
    acc += weights[k];
    last = k;
    if (target < acc) return k;
  }
  return last;
}
