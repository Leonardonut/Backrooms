import { describe, expect, it } from 'vitest';
import { CHUNK_SIZE, CONFIG } from '../src/config.js';
import { EventBus } from '../src/core/EventBus.js';
import { FloatingOrigin } from '../src/world/FloatingOrigin.js';
import { makeWorld } from './helpers.js';

/** Half an ulp of a float32 at magnitude m. */
function halfUlp(m) {
  const e = Math.floor(Math.log2(Math.max(m, 1e-30)));
  return 2 ** (e - 23) / 2;
}

describe('floating origin', () => {
  it('keeps positions precise over a 5 km walk', () => {
    const bus = new EventBus();
    const origin = new FloatingOrigin(bus);
    // The player position as the GPU sees it: float32, scene-local.
    let lx = Math.fround(0);
    let lz = Math.fround(0);
    bus.on('origin:shift', (s) => {
      lx = Math.fround(lx + s.dx);
      lz = Math.fround(lz + s.dz);
    });
    const speed = 5.2;
    const dt = 1 / 60;
    const dirX = Math.cos(0.37);
    const dirZ = Math.sin(0.37);
    const steps = Math.ceil(5000 / (speed * dt));
    let maxLocal = 0;
    let maxErr = 0;
    for (let i = 1; i <= steps; i++) {
      // Reference absolute position, computed exactly in doubles.
      const ax = dirX * speed * dt * i;
      const az = dirZ * speed * dt * i;
      // Float32 local position derived from the reference (what we'd upload each frame).
      lx = Math.fround(ax - origin.x);
      lz = Math.fround(az - origin.z);
      origin.check(lx, lz);
      lx = Math.fround(ax - origin.x);
      lz = Math.fround(az - origin.z);
      maxLocal = Math.max(maxLocal, Math.abs(lx), Math.abs(lz));
      const err = Math.max(Math.abs(origin.x + lx - ax), Math.abs(origin.z + lz - az));
      maxErr = Math.max(maxErr, err);
    }
    expect(origin.shifts).toBeGreaterThanOrEqual(4);
    // Never further out than the threshold plus one chunk.
    expect(maxLocal).toBeLessThan(CONFIG.floatingOrigin.threshold + CHUNK_SIZE);
    // Float32 error stays at the ~1 km level, not the 5 km level.
    expect(maxErr).toBeLessThanOrEqual(halfUlp(CONFIG.floatingOrigin.threshold + CHUNK_SIZE) + 1e-9);
    expect(halfUlp(5000)).toBeGreaterThan(maxErr * 3);
  });

  it('shifts only by whole chunks so chunk coordinates never change', () => {
    const origin = new FloatingOrigin(null);
    const points = [];
    for (let i = 0; i < 400; i++) points.push([i * 12.7 - 300, i * -9.3 + 50]);
    const before = points.map(([x, z]) => [Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)]);
    // Walk far enough to trigger several shifts.
    for (let i = 0; i < 6; i++) origin.check(1200 + i * 1100 - origin.x, -1300 - i * 900 - origin.z);
    expect(Math.abs(origin.x % CHUNK_SIZE)).toBe(0);
    expect(Math.abs(origin.z % CHUNK_SIZE)).toBe(0);
    for (let i = 0; i < points.length; i++) {
      const [wx, wz] = points[i];
      const lx = origin.localX(wx);
      const lz = origin.localZ(wz);
      const cx = Math.floor((lx + origin.x) / CHUNK_SIZE);
      const cz = Math.floor((lz + origin.z) / CHUNK_SIZE);
      expect([cx, cz]).toEqual(before[i]);
    }
  });

  it('world queries return the same answers after a shift', () => {
    const w = makeWorld(4242);
    w.block(-2, -2, 5);
    const samples = [];
    for (let i = 0; i < 200; i++) samples.push([(i * 7.31) % 150 - 60, (i * 3.77) % 150 - 60]);
    const read = () => samples.map(([x, z]) => {
      const lx = x - w.grid.originX;
      const lz = z - w.grid.originZ;
      const r6 = (v) => Math.round(v * 1e6) / 1e6;
      return [r6(w.grid.floorAt(lx, lz)), r6(w.grid.ceilAt(lx, lz)), w.grid.tileX(lx), w.grid.tileZ(lz), r6(w.grid.raycast(lx, lz, 0.6, 0.8, 40))];
    });
    const a = read();
    w.grid.originX = 5 * CHUNK_SIZE * 32;
    w.grid.originZ = -7 * CHUNK_SIZE * 32;
    const b = read();
    expect(b).toEqual(a);
  });
});
