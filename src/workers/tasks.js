import { ChunkData } from '../world/ChunkData.js';
import { ChunkGenerator } from '../world/ChunkGenerator.js';
import { RegionGenerator } from '../world/RegionGenerator.js';
import { WorldPlan } from '../world/WorldPlan.js';
import { packChunk } from '../world/chunkTransfer.js';
import { withTransfer } from './taskHost.js';

/**
 * Tasks every worker (and the main-thread fallback) can run. Handlers are pure functions of
 * their payload and the worker's own state, so results never depend on which worker ran them
 * or in what order. New kinds of work (light baking, pathfinding) are added here.
 * @type {Record<string, import('./taskHost.js').TaskHandler>}
 */
export const TASKS = {
  /** Round trip: health checks. */
  echo: (p) => p,

  /** The pool tells each worker which one it is (for stats and affinity checks). */
  'worker:setIndex': (p, state) => {
    state.index = p.index;
    return p.index;
  },
  'worker:index': (p, state) => state.index ?? -1,

  /**
   * Build this worker's generators for a world seed, exactly as World.load does: the whole
   * world follows from the seed, so every worker (and the main thread) agrees.
   */
  'world:init': (p, state) => {
    const plan = new WorldPlan(p.seed);
    const regions = new RegionGenerator(p.seed, plan);
    state.world = { seed: p.seed, plan, regions, gen: new ChunkGenerator(regions, plan) };
    return p.seed;
  },

  /** Generate one chunk and hand its arrays over (see chunkTransfer.js). */
  'chunk:generate': (p, state) => {
    const w = state.world;
    if (!w) throw new Error('chunk:generate before world:init');
    if (w.seed !== p.seed) throw new Error(`chunk:generate for seed ${p.seed}, but this worker has ${w.seed}`);
    const d = new ChunkData();
    w.gen.generate(d, p.cx, p.cz);
    const packed = packChunk(d);
    return withTransfer(packed.data, packed.transfer);
  },
};
