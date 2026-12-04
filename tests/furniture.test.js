import { describe, expect, it } from 'vitest';
import { CHUNK_TILES, CONFIG, TILE } from '../src/config.js';
import { seedFromString } from '../src/core/rng.js';
import { ChunkData, FURN, TILE_FLAG } from '../src/world/ChunkData.js';
import { Collision } from '../src/world/Collision.js';
import { FURN_SPEC } from '../src/world/FurnitureLayout.js';
import { findRegion, makeWorld } from './helpers.js';

const N = CHUNK_TILES;
const F = CONFIG.furniture;
const [SPAWN_TX, SPAWN_TZ] = CONFIG.world.spawnTile;

/** Distance from a point to an axis-aligned box (0 inside). */
function boxDist(px, pz, minX, maxX, minZ, maxZ) {
  const dx = Math.max(minX - px, 0, px - maxX);
  const dz = Math.max(minZ - pz, 0, pz - maxZ);
  return Math.hypot(dx, dz);
}

/** Generated chunks around spawn plus a block in every other biome. */
function sampleChunks(seedText) {
  const w = makeWorld(seedFromString(seedText), { plan: true });
  const cx0 = Math.floor(SPAWN_TX / N) - 4;
  const cz0 = Math.floor(SPAWN_TZ / N) - 4;
  w.block(cx0, cz0, 9);
  for (const name of CONFIG.biomes.order) {
    const r = findRegion(w.regions, CONFIG.biomes.order.indexOf(name));
    if (r) w.block(r.rx * 16 + 6, r.rz * 16 + 6, 4);
  }
  return w;
}

describe('furniture', () => {
  it('is deterministic per chunk', () => {
    const a = makeWorld(seedFromString('LEVEL0'));
    const b = makeWorld(seedFromString('LEVEL0'));
    for (let i = 0; i < 30; i++) {
      const cx = 3 + (i % 6);
      const cz = 5 + Math.floor(i / 6);
      const da = a.chunk(cx, cz);
      const db = b.chunk(cx, cz);
      expect(da.furnCount).toBe(db.furnCount);
      expect(Array.from(da.furnType.slice(0, da.furnCount))).toEqual(Array.from(db.furnType.slice(0, db.furnCount)));
      expect(Array.from(da.furnX.slice(0, da.furnCount))).toEqual(Array.from(db.furnX.slice(0, db.furnCount)));
      expect(da.solidCount).toBe(db.solidCount);
    }
  });

  for (const seed of ['LEVEL0', 'HUM', 'MANILA77']) {
    it(`never blocks a tile centre, never sits on special tiles, near spawn or the objective (${seed})`, () => {
      const w = sampleChunks(seed);
      let solids = 0;
      let pieces = 0;
      let furnished = 0;
      for (const d of w.chunks.values()) {
        if (d.furnCount) furnished++;
        pieces += d.furnCount;
        for (let i = 0; i < d.furnCount; i++) {
          const lx = Math.floor(d.furnX[i] / TILE);
          const lz = Math.floor(d.furnZ[i] / TILE);
          const t = lz * N + lx;
          expect(d.flags[t] & (TILE_FLAG.ANOMALY | TILE_FLAG.LOOP | TILE_FLAG.RAMP | TILE_FLAG.NO_SPAWN)).toBe(0);
          const tx = d.cx * N + lx;
          const tz = d.cz * N + lz;
          expect(Math.max(Math.abs(tx - SPAWN_TX), Math.abs(tz - SPAWN_TZ))).toBeGreaterThan(1);
          for (const note of w.plan.notes) expect(Math.max(Math.abs(tx - note.tx), Math.abs(tz - note.tz))).toBeGreaterThan(1);
        }
        for (let s = 0; s < d.solidCount; s++) {
          solids++;
          // No tile centre in the chunk is inside, or too close to, a solid (buried tiles aside).
          for (let lz = 0; lz < N; lz++) {
            for (let lx = 0; lx < N; lx++) {
              if (d.blocked[lz * N + lx]) continue;
              const c = boxDist((lx + 0.5) * TILE, (lz + 0.5) * TILE, d.solidMinX[s], d.solidMaxX[s], d.solidMinZ[s], d.solidMaxZ[s]);
              expect(c).toBeGreaterThanOrEqual(F.centreClearance - 1e-4);
            }
          }
          // And it stays inside the chunk (collision only looks at the chunks a body touches).
          expect(d.solidMinX[s]).toBeGreaterThanOrEqual(0);
          expect(d.solidMinZ[s]).toBeGreaterThanOrEqual(0);
          expect(d.solidMaxX[s]).toBeLessThanOrEqual(N * TILE);
          expect(d.solidMaxZ[s]).toBeLessThanOrEqual(N * TILE);
        }
      }
      expect(solids).toBeGreaterThan(20);
      expect(pieces).toBeGreaterThan(40);
      // Mostly still empty: the Backrooms is sparse, but not bare.
      const share = furnished / w.chunks.size;
      expect(share).toBeGreaterThan(0.2);
      expect(share).toBeLessThan(0.85);
    });
  }

  it('uses the whole catalogue', () => {
    const w = sampleChunks('LEVEL0');
    const seen = new Set();
    for (const d of w.chunks.values()) for (let i = 0; i < d.furnCount; i++) seen.add(d.furnType[i]);
    // The other places' pieces (hotel doors, palms, houses...) are counted in zones.test.js.
    expect(seen.size).toBeGreaterThanOrEqual(FURN.HOTEL_DOOR - 4);
    expect(seen.has(FURN.DESK)).toBe(true);
    for (const t of seen) expect(FURN_SPEC[t]).toBeTruthy();
  });

  it('is solid: a body walking into a desk stops at its edge', () => {
    const w = makeWorld(seedFromString('LEVEL0'));
    w.block(4, 4, 9);
    const col = new Collision(w.grid);
    let tested = 0;
    for (const d of w.chunks.values()) {
      for (let i = 0; i < d.furnCount && tested < 5; i++) {
        if (d.furnType[i] !== FURN.DESK) continue;
        const bx = d.cx * N * TILE;
        const bz = d.cz * N * TILE;
        const x = bx + d.furnX[i];
        const z = bz + d.furnZ[i];
        // Start 1.5 m in front of the desk and walk straight at it for 2 s.
        const fx = -Math.sin(d.furnRot[i]);
        const fz = -Math.cos(d.furnRot[i]);
        const pos = { x: x + fx * 1.5, z: z + fz * 1.5 };
        if (col.overlaps(pos.x, pos.z, 0.3)) continue;
        for (let k = 0; k < 120; k++) col.moveAndSlide(pos, -fx * 0.05, -fz * 0.05, 0.3);
        expect(Math.hypot(pos.x - x, pos.z - z)).toBeGreaterThanOrEqual(0.25 + 0.3 - 0.02);
        tested++;
      }
    }
    expect(tested).toBeGreaterThan(0);
  });

  it('buries tiles only where the maze stays connected, and buried tiles block walking and sight', () => {
    let buried = 0;
    let checked = 0;
    for (const seed of ['LEVEL0', 'HUM', 'MANILA77']) {
      const w = sampleChunks(seed);
      const g = w.grid;
      for (const d of w.chunks.values()) {
        for (let t = 0; t < N * N; t++) {
          if (!d.blocked[t]) continue;
          buried++;
          const tx = d.cx * N + (t % N);
          const tz = d.cz * N + Math.floor(t / N);
          expect(g.isBlocked(tx, tz)).toBe(true);
          // Nothing can step onto it, and a ray across it stops.
          for (let s = 0; s < 4; s++) {
            const nx = tx + [0, 1, 0, -1][s];
            const nz = tz + [-1, 0, 1, 0][s];
            expect(g.canStep(nx, nz, (s + 2) % 4)).toBe(false);
          }
          if (checked < 40) {
            const cx = tx * TILE + TILE / 2;
            const cz = tz * TILE + TILE / 2;
            expect(g.lineOfSight(cx - 1.5, cz + 0.3, cx + 1.5, cz + 0.3) && g.lineOfSight(cx + 0.3, cz - 1.5, cx + 0.3, cz + 1.5)).toBe(false);
            checked++;
          }
        }
      }
    }
    expect(buried).toBeGreaterThan(20);
  });

  it('includes the odd scenes: heaps, poles, posters, lamps left on', () => {
    const seen = new Set();
    for (const seed of ['LEVEL0', 'HUM', 'MANILA77']) {
      const w = sampleChunks(seed);
      for (const d of w.chunks.values()) for (let i = 0; i < d.furnCount; i++) seen.add(d.furnType[i]);
    }
    for (const t of [FURN.POLE, FURN.POSTER, FURN.FLOOR_LAMP_ON, FURN.SOFA3, FURN.WOOD_CHAIR, FURN.DRESSER, FURN.TABLE_LAMP_ON]) {
      expect(seen.has(t), `type ${t}`).toBe(true);
    }
  });

  it('leaves an unfurnished ChunkData untouched on reset', () => {
    const d = new ChunkData();
    d.addFurniture(FURN.BOXES, 5, 0, 5, 0, 0.4, 0.2);
    expect(d.solidCount).toBe(1);
    d.reset(0, 0);
    expect(d.furnCount).toBe(0);
    expect(d.solidCount).toBe(0);
  });
});
