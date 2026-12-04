import { describe, expect, it } from 'vitest';
import { alignScale, cutCorner, easeSpeed, predictFlight } from '../src/entity/Locomotion.js';

describe('locomotion', () => {
  it('builds up to speed, and slows twice as fast', () => {
    let v = 0;
    for (let i = 0; i < 30; i++) v = easeSpeed(v, 4.4, 1 / 60, 6);
    expect(v).toBeCloseTo(3, 5);
    expect(easeSpeed(3, 0, 0.1, 6)).toBeCloseTo(1.8, 5);
    expect(easeSpeed(1, 1, 0.1, 6)).toBe(1);
  });

  it('walks straight on, slows side-on, and turns on the spot when facing away', () => {
    expect(alignScale(0)).toBe(1);
    expect(alignScale(Math.PI / 2)).toBeCloseTo(0.2, 5);
    expect(alignScale(Math.PI)).toBe(0);
    expect(alignScale(-Math.PI / 4)).toBeGreaterThan(0.7);
  });

  it('cuts a corner only when close and the next waypoint is in sight', () => {
    const b = { pos: { x: 0, z: 0 }, waypoints: new Float32Array([0.8, 0, 0.8, 5]), wpIndex: 0, wpCount: 2 };
    expect(cutCorner(b, { clearPath: () => false }, 1.1, 0.3)).toBe(false);
    expect(cutCorner(b, { clearPath: () => true }, 1.1, 0.3)).toBe(true);
    expect(b.wpIndex).toBe(1);
    expect(cutCorner(b, { clearPath: () => true }, 1.1, 0.3)).toBe(false);
    b.pos.x = -5;
    b.wpIndex = 0;
    expect(cutCorner(b, { clearPath: () => true }, 1.1, 0.3)).toBe(false);
  });

  it('guesses where a runner went, short of the wall ahead', () => {
    const open = () => 100;
    expect(predictFlight(0, 0, 4, 0, 2, open)).toEqual({ x: 8, z: 0 });
    const g = predictFlight(0, 0, 0, -4, 2, () => 3);
    expect(g.x).toBe(0);
    expect(g.z).toBeCloseTo(-2.4, 5);
    expect(predictFlight(1, 2, 0.1, 0, 2, open)).toEqual({ x: 1, z: 2 });
  });
});
