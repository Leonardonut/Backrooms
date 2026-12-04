import { describe, expect, it } from 'vitest';
import { Rng, hash2D, hash3, hashFloat, mulberry32, seedFromString, valueNoise2D } from '../src/core/rng.js';

describe('mulberry32', () => {
  it('produces the same sequence for the same seed', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 1000; i++) expect(a()).toBe(b());
  });

  it('produces different sequences for different seeds', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    let same = 0;
    for (let i = 0; i < 100; i++) if (a() === b()) same++;
    expect(same).toBeLessThan(3);
  });

  it('stays in [0, 1) with a sane mean', () => {
    const r = mulberry32(99);
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(sum / 20000).toBeGreaterThan(0.48);
    expect(sum / 20000).toBeLessThan(0.52);
  });
});

describe('hash2D', () => {
  it('is deterministic for the same seed and coordinates', () => {
    for (let i = -50; i < 50; i++) {
      expect(hash2D(7, i, i * 3)).toBe(hash2D(7, i, i * 3));
      expect(hash3(7, i, -i, 5)).toBe(hash3(7, i, -i, 5));
    }
  });

  it('gives different chunks different outputs', () => {
    const seen = new Set();
    for (let x = -20; x < 20; x++) for (let z = -20; z < 20; z++) seen.add(hash2D(42, x, z));
    // 1600 coordinates; a collision or two in 32 bits would already be suspicious.
    expect(seen.size).toBeGreaterThanOrEqual(1599);
  });

  it('is not symmetric in x and z', () => {
    let equal = 0;
    for (let i = 1; i < 200; i++) if (hash2D(3, i, i + 1) === hash2D(3, i + 1, i)) equal++;
    expect(equal).toBe(0);
  });

  it('depends on the seed', () => {
    let equal = 0;
    for (let i = 0; i < 200; i++) if (hash2D(1, i, 0) === hash2D(2, i, 0)) equal++;
    expect(equal).toBe(0);
  });

  it('is roughly uniform', () => {
    const buckets = new Array(10).fill(0);
    for (let x = 0; x < 100; x++) for (let z = 0; z < 100; z++) buckets[Math.floor(hashFloat(5, x, z) * 10)]++;
    for (const b of buckets) {
      expect(b).toBeGreaterThan(850);
      expect(b).toBeLessThan(1150);
    }
  });
});

describe('value noise and seeds', () => {
  it('is continuous', () => {
    for (let i = 0; i < 200; i++) {
      const x = i * 0.013;
      expect(Math.abs(valueNoise2D(9, x, 0.5) - valueNoise2D(9, x + 0.001, 0.5))).toBeLessThan(0.01);
    }
  });

  it('hashes string seeds stably', () => {
    expect(seedFromString('LEVEL0')).toBe(seedFromString('LEVEL0'));
    expect(seedFromString('LEVEL0')).not.toBe(seedFromString('LEVEL1'));
  });

  it('Rng helpers stay in range', () => {
    const r = new Rng(4);
    for (let i = 0; i < 1000; i++) {
      const n = r.int(3, 7);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(7);
    }
  });
});
