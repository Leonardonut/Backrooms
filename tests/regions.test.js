import { describe, expect, it } from 'vitest';
import { CONFIG, REGION_TILES, TILE } from '../src/config.js';
import { RegionGenerator, BIOME_ORDER, TileParams } from '../src/world/RegionGenerator.js';
import { WorldPlan } from '../src/world/WorldPlan.js';

describe('regions and biomes', () => {
  it('assigns biomes deterministically', () => {
    const a = new RegionGenerator(1234);
    const b = new RegionGenerator(1234);
    for (let rz = -8; rz <= 8; rz++) for (let rx = -8; rx <= 8; rx++) expect(a.biomeOf(rx, rz)).toBe(b.biomeOf(rx, rz));
  });

  it('different seeds produce different biome maps', () => {
    const a = new RegionGenerator(1);
    const b = new RegionGenerator(2);
    let diff = 0;
    for (let rz = -6; rz <= 6; rz++) for (let rx = -6; rx <= 6; rx++) if (a.biomeOf(rx, rz) !== b.biomeOf(rx, rz)) diff++;
    expect(diff).toBeGreaterThan(40);
  });

  it('roughly honours the configured biome weights', () => {
    const counts = new Array(BIOME_ORDER.length).fill(0);
    let total = 0;
    for (let s = 0; s < 6; s++) {
      const g = new RegionGenerator(1000 + s);
      for (let rz = -30; rz < 30; rz++) {
        for (let rx = -30; rx < 30; rx++) {
          counts[g.biomeOf(rx, rz)]++;
          total++;
        }
      }
    }
    BIOME_ORDER.forEach((name, i) => {
      expect(Math.abs(counts[i] / total - CONFIG.biomes.types[name].weight), name).toBeLessThan(0.06);
    });
  });

  it('the spawn region is always an office warren', () => {
    for (let s = 0; s < 20; s++) {
      const g = new RegionGenerator(s);
      expect(BIOME_ORDER[g.biomeOf(0, 0)]).toBe('warren');
    }
  });

  it('blends biome transitions smoothly (no hard seams)', () => {
    const g = new RegionGenerator(77);
    const a = new TileParams();
    const b = new TileParams();
    let crossings = 0;
    for (let rz = -4; rz < 4; rz++) {
      for (let rx = -4; rx < 4; rx++) {
        if (g.biomeOf(rx, rz) === g.biomeOf(rx + 1, rz)) continue;
        crossings++;
        // Walk across the vertical border between rx and rx+1 along a line in the middle.
        const tz = rz * REGION_TILES + 128;
        const border = (rx + 1) * REGION_TILES;
        let maxOpen = 0;
        let maxCeil = 0;
        for (let tx = border - 40; tx < border + 40; tx++) {
          g.params(tx, tz, a);
          g.params(tx + 1, tz, b);
          maxOpen = Math.max(maxOpen, Math.abs(a.openness - b.openness));
          maxCeil = Math.max(maxCeil, Math.abs(a.ceiling - b.ceiling));
        }
        expect(maxOpen).toBeLessThan(0.1);
        expect(maxCeil).toBeLessThanOrEqual(CONFIG.world.ceilingStep + 1e-6);
        // The transition is spread over ~32 m, not a single step.
        g.params(border - 20, tz, a);
        g.params(border + 20, tz, b);
        const far = Math.abs(a.openness - b.openness);
        g.params(border - 1, tz, a);
        g.params(border, tz, b);
        expect(Math.abs(a.openness - b.openness)).toBeLessThanOrEqual(far + 1e-9);
      }
    }
    expect(crossings).toBeGreaterThan(5);
  });

  it('keeps halls away from region borders', () => {
    const g = new RegionGenerator(5150);
    const band = CONFIG.biomes.blendMeters / TILE;
    for (let rz = -6; rz < 6; rz++) {
      for (let rx = -6; rx < 6; rx++) {
        const r = g.region(rx, rz);
        const x0 = rx * REGION_TILES;
        const z0 = rz * REGION_TILES;
        for (const h of r.halls) {
          expect(h.x0 - x0).toBeGreaterThanOrEqual(band);
          expect(x0 + REGION_TILES - h.x1).toBeGreaterThanOrEqual(band);
          expect(h.z0 - z0).toBeGreaterThanOrEqual(band);
          const size = (h.x1 - h.x0) * TILE;
          expect(size).toBeGreaterThanOrEqual(CONFIG.halls.size[0] - 2);
          expect(h.ceiling).toBeGreaterThanOrEqual(CONFIG.halls.ceiling[0]);
        }
      }
    }
  });
});

describe('world plan', () => {
  it('places notes at increasing distances with two inside megastructure halls', () => {
    for (const seed of [1, 2, 3, 4, 5, 99, 12345]) {
      const plan = new WorldPlan(seed);
      const g = new RegionGenerator(seed, plan);
      expect(plan.notes.length).toBe(5);
      let prev = 0;
      plan.notes.forEach((n, i) => {
        const d = Math.hypot(n.tx - plan.spawn.tx, n.tz - plan.spawn.tz) * TILE;
        expect(d).toBeGreaterThan(prev * 0.8);
        expect(Math.abs(d - CONFIG.notes.distances[i])).toBeLessThan(140);
        prev = d;
      });
      const inHalls = plan.notes.filter((n) => g.hallAt(n.tx, n.tz) !== null).length;
      expect(inHalls).toBeGreaterThanOrEqual(2);
    }
  });

  it('puts the exit on the far wall of a hall about 400 m past the last note', () => {
    for (const seed of [7, 8, 9, 10, 11]) {
      const plan = new WorldPlan(seed);
      const g = new RegionGenerator(seed, plan);
      const e = plan.exit;
      const last = plan.notes[4];
      const d = Math.hypot(e.tx - last.tx, e.tz - last.tz) * TILE;
      expect(d).toBeGreaterThan(250);
      expect(d).toBeLessThan(600);
      const hall = g.hallAt(e.tx, e.tz);
      expect(hall).not.toBeNull();
      // The door tile is on the perimeter, and the hall extends inward from it.
      const inside = g.hallAt(e.tx + e.inwardX * 20, e.tz + e.inwardZ * 20);
      expect(inside).toBe(hall);
      const outside = g.hallAt(e.tx - e.inwardX, e.tz - e.inwardZ);
      expect(outside).not.toBe(hall);
    }
  });
});
