import { CHUNK_TILES, REGION_TILES } from '../src/config.js';
import { ChunkData, chunkKey } from '../src/world/ChunkData.js';
import { ChunkGenerator } from '../src/world/ChunkGenerator.js';
import { RegionGenerator } from '../src/world/RegionGenerator.js';
import { WorldGrid } from '../src/world/WorldGrid.js';
import { WorldPlan } from '../src/world/WorldPlan.js';

/**
 * A small in-memory world for tests: lazily generated chunks, plus a WorldGrid over them.
 * @param {number} seed
 * @param {{ plan?: boolean }} [opts]
 */
export function makeWorld(seed, opts = {}) {
  const plan = opts.plan ? new WorldPlan(seed) : null;
  const regions = new RegionGenerator(seed, plan);
  const gen = new ChunkGenerator(regions, plan);
  /** @type {Map<number, ChunkData>} */
  const chunks = new Map();
  const store = { peek: (k) => chunks.get(k) };
  const grid = new WorldGrid(store);
  return {
    seed,
    plan,
    regions,
    gen,
    chunks,
    grid,
    /** @returns {ChunkData} */
    chunk(cx, cz) {
      const k = chunkKey(cx, cz);
      let c = chunks.get(k);
      if (!c) {
        c = new ChunkData();
        gen.generate(c, cx, cz);
        chunks.set(k, c);
      }
      return c;
    },
    /** Generate a square block of chunks. */
    block(cx0, cz0, size) {
      for (let z = cz0; z < cz0 + size; z++) for (let x = cx0; x < cx0 + size; x++) this.chunk(x, z);
    },
  };
}

/**
 * Breadth-first flood fill over walkable edges.
 * @param {WorldGrid} grid
 * @param {number} sx start tile
 * @param {number} sz
 * @param {{x0:number,z0:number,x1:number,z1:number}} bounds tile bounds (exclusive max)
 * @returns {Set<number>} visited keys (tx * 1e6 + tz)
 */
export function floodFill(grid, sx, sz, bounds) {
  const DX = [0, 1, 0, -1];
  const DZ = [-1, 0, 1, 0];
  const seen = new Set();
  const qx = [sx];
  const qz = [sz];
  seen.add(sx * 1e6 + sz);
  for (let i = 0; i < qx.length; i++) {
    const x = qx[i];
    const z = qz[i];
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const nz = z + DZ[d];
      if (nx < bounds.x0 || nz < bounds.z0 || nx >= bounds.x1 || nz >= bounds.z1) continue;
      const k = nx * 1e6 + nz;
      if (seen.has(k)) continue;
      if (!grid.canStep(x, z, d)) continue;
      seen.add(k);
      qx.push(nx);
      qz.push(nz);
    }
  }
  return seen;
}

/**
 * Find a region of a given biome near the origin.
 * @param {RegionGenerator} regions
 * @param {number} biome
 * @returns {{rx:number, rz:number}|null}
 */
export function findRegion(regions, biome, skipSpawn = true) {
  for (let r = 1; r < 12; r++) {
    for (let rz = -r; rz <= r; rz++) {
      for (let rx = -r; rx <= r; rx++) {
        if (Math.max(Math.abs(rx), Math.abs(rz)) !== r) continue;
        if (skipSpawn && rx === 0 && rz === 0) continue;
        if (regions.biomeOf(rx, rz) === biome) return { rx, rz };
      }
    }
  }
  return null;
}

export { CHUNK_TILES, REGION_TILES };
