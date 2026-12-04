import { describe, expect, it } from 'vitest';
import { CHUNK_TILES, CONFIG, REGION_TILES, TILE } from '../src/config.js';
import { ANOMALY, EDGE, EDGE_FLAG, ChunkData, TILE_FLAG, hIndex, vIndex } from '../src/world/ChunkData.js';
import { BIOME_ORDER } from '../src/world/RegionGenerator.js';
import { findRegion, floodFill, makeWorld } from './helpers.js';

const N = CHUNK_TILES;
const SEEDS = [1, 1337, 424242, 0xdecade];

/**
 * Generate a whole region (plus a ring) and flood-fill it from a start tile (default: the first
 * walkable one). Returns how many walkable tiles weren't reached (solid ground, pits and buried
 * tiles don't count).
 */
function regionMissing(w, rx, rz, sx = null, sz = null) {
  w.block(rx * 16 - 1, rz * 16 - 1, 18);
  const walk = (tx, tz) => {
    const c = w.chunk(Math.floor(tx / N), Math.floor(tz / N));
    const t = (tz - c.cz * N) * N + (tx - c.cx * N);
    return !c.blocked[t] && !(c.flags[t] & (TILE_FLAG.HOLE | TILE_FLAG.VOID));
  };
  if (sx === null) {
    outer: for (let z = 0; z < 256; z++) for (let x = 0; x < 256; x++) if (walk(rx * 256 + x, rz * 256 + z)) { sx = rx * 256 + x; sz = rz * 256 + z; break outer; }
  }
  const seen = floodFill(w.grid, sx, sz, { x0: rx * 256 - 16, z0: rz * 256 - 16, x1: rx * 256 + 272, z1: rz * 256 + 272 });
  let missing = 0;
  for (let tz = rz * 256; tz < rz * 256 + 256; tz++) {
    for (let tx = rx * 256; tx < rx * 256 + 256; tx++) if (walk(tx, tz) && !seen.has(tx * 1e6 + tz)) missing++;
  }
  return missing;
}

/** Compare the shared border of two chunks edge by edge. */
function expectBordersMatch(a, b, vertical) {
  for (let k = 0; k < N; k++) {
    if (vertical) {
      const ea = vIndex(N, k);
      const eb = vIndex(0, k);
      expect(a.vEdge[ea]).toBe(b.vEdge[eb]);
      expect(a.vFlags[ea] & EDGE_FLAG.DOORWAY).toBe(b.vFlags[eb] & EDGE_FLAG.DOORWAY);
      expect(a.vBot[ea]).toBe(b.vBot[eb]);
      expect(a.vTop[ea]).toBe(b.vTop[eb]);
    } else {
      const ea = hIndex(k, N);
      const eb = hIndex(k, 0);
      expect(a.hEdge[ea]).toBe(b.hEdge[eb]);
      expect(a.hFlags[ea] & EDGE_FLAG.DOORWAY).toBe(b.hFlags[eb] & EDGE_FLAG.DOORWAY);
      expect(a.hBot[ea]).toBe(b.hBot[eb]);
      expect(a.hTop[ea]).toBe(b.hTop[eb]);
    }
  }
}

describe('chunk generation', () => {
  it('is deterministic', () => {
    const w1 = makeWorld(777);
    const w2 = makeWorld(777);
    for (const [cx, cz] of [[0, 0], [5, -3], [-12, 40], [100, 100]]) {
      const a = w1.chunk(cx, cz);
      const b = w2.chunk(cx, cz);
      for (const key of ['hEdge', 'vEdge', 'hFlags', 'vFlags', 'floorA', 'ceil', 'pillar', 'light', 'flags']) {
        expect(Array.from(b[key])).toEqual(Array.from(a[key]));
      }
      expect(b.propCount).toBe(a.propCount);
      expect(b.battery).toBe(a.battery);
    }
  });

  it('chunk edges always line up with their neighbours', () => {
    for (const seed of SEEDS) {
      const w = makeWorld(seed, { plan: true });
      for (let cz = -4; cz < 4; cz++) {
        for (let cx = -4; cx < 4; cx++) {
          expectBordersMatch(w.chunk(cx, cz), w.chunk(cx + 1, cz), true);
          expectBordersMatch(w.chunk(cx, cz), w.chunk(cx, cz + 1), false);
        }
      }
    }
  });

  it('regions meet through gates that are open on both sides', () => {
    for (const seed of SEEDS.slice(0, 2)) {
      const w = makeWorld(seed);
      for (let rx = -1; rx <= 1; rx++) {
        // The vertical border between region rx and rx + 1, along region row 0.
        const x = (rx + 1) * 256;
        let gates = 0;
        for (let tz = 0; tz < 256; tz++) {
          if (!w.regions.doorAt(x, tz, true)) continue;
          gates++;
          const c = w.chunk(x / N, Math.floor(tz / N));
          expect(c.vEdge[vIndex(0, tz - c.cz * N)]).toBe(EDGE.OPEN);
          const west = w.chunk(x / N - 1, Math.floor(tz / N));
          expect(west.vEdge[vIndex(N, tz - west.cz * N)]).toBe(EDGE.OPEN);
          expect(w.grid.canStep(x - 1, tz, 1)).toBe(true);
        }
        expect(gates).toBeGreaterThan(0);
      }
    }
  });

  it('keeps every walkable tile of a whole region reachable, in every biome', () => {
    for (const seed of SEEDS.slice(0, 2)) {
      const w = makeWorld(seed);
      for (let b = 0; b < BIOME_ORDER.length; b++) {
        const reg = findRegion(w.regions, b);
        expect(reg, `biome ${BIOME_ORDER[b]} exists`).not.toBeNull();
        const missing = regionMissing(w, reg.rx, reg.rz);
        expect(missing, `unreachable tiles in ${BIOME_ORDER[b]} (seed ${seed})`).toBe(0);
        w.chunks.clear();
        w.grid.invalidate();
      }
    }
  });

  it('keeps the whole start region connected with the objective plan applied', () => {
    const w = makeWorld(99, { plan: true });
    expect(regionMissing(w, 0, 0, 128, 128)).toBe(0);
  });

  it('megastructure halls spanning chunks line up seamlessly', () => {
    const w = makeWorld(2024);
    const reg = findRegion(w.regions, BIOME_ORDER.indexOf('mega'));
    const region = w.regions.region(reg.rx, reg.rz);
    expect(region.halls.length).toBeGreaterThan(0);
    const hall = region.halls[0];
    const hcx0 = Math.floor(hall.x0 / N);
    const hcz0 = Math.floor(hall.z0 / N);
    const hcx1 = Math.floor((hall.x1 - 1) / N);
    const hcz1 = Math.floor((hall.z1 - 1) / N);
    expect(hcx1 - hcx0).toBeGreaterThan(1);
    for (let cz = hcz0; cz <= hcz1; cz++) {
      for (let cx = hcx0; cx <= hcx1; cx++) {
        const c = w.chunk(cx, cz);
        for (let lz = 0; lz < N; lz++) {
          for (let lx = 0; lx < N; lx++) {
            const tx = cx * N + lx;
            const tz = cz * N + lz;
            const inside = tx >= hall.x0 && tx < hall.x1 && tz >= hall.z0 && tz < hall.z1;
            if (!inside) continue;
            expect(c.ceil[lz * N + lx]).toBeCloseTo(hall.ceiling, 4);
            // No walls between two hall tiles, including across chunk borders.
            if (tx > hall.x0) expect(c.vEdge[vIndex(lx, lz)]).toBe(EDGE.OPEN);
            if (tz > hall.z0) expect(c.hEdge[hIndex(lx, lz)]).toBe(EDGE.OPEN);
          }
        }
        if (cx < hcx1) expectBordersMatch(c, w.chunk(cx + 1, cz), true);
        if (cz < hcz1) expectBordersMatch(c, w.chunk(cx, cz + 1), false);
      }
    }
    // The perimeter is a tall wall with one to three ways in.
    let wall = 0;
    let door = 0;
    for (let tx = hall.x0; tx < hall.x1; tx++) {
      const c = w.chunk(Math.floor(tx / N), Math.floor(hall.z0 / N));
      const e = hIndex(tx - Math.floor(tx / N) * N, hall.z0 - Math.floor(hall.z0 / N) * N);
      if (c.hEdge[e] === EDGE.WALL) {
        wall++;
        expect(c.hTop[e]).toBeCloseTo(hall.ceiling, 4);
      }
    }
    for (let tx = hall.x0; tx < hall.x1; tx++) {
      if (w.regions.doorAt(tx, hall.z0, false)) door++;
      if (w.regions.doorAt(tx, hall.z1, false)) door++;
    }
    for (let tz = hall.z0; tz < hall.z1; tz++) {
      if (w.regions.doorAt(hall.x0, tz, true)) door++;
      if (w.regions.doorAt(hall.x1, tz, true)) door++;
    }
    expect(wall).toBeGreaterThan(10);
    expect(door).toBeGreaterThanOrEqual(1);
    expect(door).toBeLessThanOrEqual(CONFIG.layout.maxDoors * 2);
  });

  it('the Loop corridor is exactly periodic so the teleport is invisible', () => {
    const w = makeWorld(31337);
    let found = null;
    for (let cz = -30; cz < 30 && !found; cz++) {
      for (let cx = -30; cx < 30 && !found; cx++) {
        const c = w.chunk(cx, cz);
        if (c.anomalyType === ANOMALY.LOOP) found = c;
        else w.chunks.delete(c.key);
      }
    }
    expect(found).not.toBeNull();
    const p = found.portal;
    const period = 6;
    const sides = (t) => {
      const x = t % N;
      const z = Math.floor(t / N);
      return [found.hEdge[hIndex(x, z)], found.vEdge[vIndex(x + 1, z)], found.hEdge[hIndex(x, z + 1)], found.vEdge[vIndex(x, z)], found.light[t]];
    };
    // Index 0 is the entrance (open to the west) and the last tile is the exit; everything the
    // player can see from either side of the jump repeats exactly.
    for (let i = period + 1; i < p.pathLength - 1; i++) expect(sides(p.path[i])).toEqual(sides(p.path[i - period]));
    // The teleport offset maps the trigger tile onto the tile one period earlier.
    const trig = p.path[p.triggerIndex];
    const back = p.path[p.triggerIndex - period];
    expect((trig % N) - (back % N)).toBe(-p.offsetX / 2);
    expect(Math.floor(trig / N) - Math.floor(back / N)).toBe(-p.offsetZ / 2);
  });

  it('never leaves a gap to see out through: every edge onto solid ground is walled, unless a diagonal wall hides it', () => {
    let hidden = 0;
    let checked = 0;
    for (const seed of [1, 424242]) {
      const w = makeWorld(seed);
      for (let cz = -3; cz < 9; cz++) {
        for (let cx = -3; cx < 9; cx++) {
          const d = w.chunk(cx, cz);
          const X0 = cx * N * TILE;
          const Z0 = cz * N * TILE;
          const segs = w.regions.segmentsIn(X0 - 4, Z0 - 4, X0 + N * TILE + 4, Z0 + N * TILE + 4, []);
          const flagAt = (x, z) => {
            const c = w.chunk(cx + Math.floor(x / N), cz + Math.floor(z / N));
            return c.flags[(((z % N) + N) % N) * N + (((x % N) + N) % N)];
          };
          /** Both ends of the edge on the solid side of some diagonal wall, within its length. */
          const behindDiagonal = (e0x, e0z, e1x, e1z, sx, sz) => segs.some((sg) => {
            const dx = sg.bx - sg.ax;
            const dz = sg.bz - sg.az;
            const len = Math.hypot(dx, dz);
            const nx = -dz / len;
            const nz = dx / len;
            const k = Math.sign((sx - sg.ax) * nx + (sz - sg.az) * nz);
            const s0 = ((e0x - sg.ax) * nx + (e0z - sg.az) * nz) * k;
            const s1 = ((e1x - sg.ax) * nx + (e1z - sg.az) * nz) * k;
            const p0 = ((e0x - sg.ax) * dx + (e0z - sg.az) * dz) / len;
            const p1 = ((e1x - sg.ax) * dx + (e1z - sg.az) * dz) / len;
            return s0 > -0.05 && s1 > -0.05 && Math.min(p0, p1) > -0.05 && Math.max(p0, p1) < len + 0.05;
          });
          const check = (bot, top, fa, fb, e0x, e0z, e1x, e1z, sax, saz, sbx, sbz) => {
            const va = fa & TILE_FLAG.VOID;
            const vb = fb & TILE_FLAG.VOID;
            if (!!va === !!vb) return;
            checked++;
            if (top - bot > 0.01) return;
            const [sx, sz] = va ? [sax, saz] : [sbx, sbz];
            expect(behindDiagonal(e0x, e0z, e1x, e1z, sx, sz), `open edge onto solid ground at ${e0x},${e0z} (seed ${seed})`).toBe(true);
            hidden++;
          };
          for (let z = 0; z <= N; z++) {
            for (let x = 0; x < N; x++) {
              const e = hIndex(x, z);
              const ex = X0 + x * TILE;
              const ez = Z0 + z * TILE;
              check(d.hBot[e], d.hTop[e], flagAt(x, z - 1), flagAt(x, z), ex, ez, ex + TILE, ez, ex + 1, ez - 1, ex + 1, ez + 1);
            }
          }
          for (let z = 0; z < N; z++) {
            for (let x = 0; x <= N; x++) {
              const e = vIndex(x, z);
              const ex = X0 + x * TILE;
              const ez = Z0 + z * TILE;
              check(d.vBot[e], d.vTop[e], flagAt(x - 1, z), flagAt(x, z), ex, ez, ex, ez + TILE, ex - 1, ez + 1, ex + 1, ez + 1);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
    expect(hidden).toBeGreaterThan(0);
  });

  it('reuses pooled ChunkData without leaking state', () => {
    const w = makeWorld(5);
    const d = new ChunkData();
    w.gen.generate(d, 3, 3);
    const snapshot = Array.from(d.hEdge);
    w.gen.generate(d, 40, -9);
    w.gen.generate(d, 3, 3);
    expect(Array.from(d.hEdge)).toEqual(snapshot);
  });
});

export { REGION_TILES };
