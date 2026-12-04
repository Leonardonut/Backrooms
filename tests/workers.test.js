import { afterEach, describe, expect, it } from 'vitest';
import { Worker } from 'node:worker_threads';
import { CONFIG, REGION_TILES } from '../src/config.js';
import { seedFromString } from '../src/core/rng.js';
import { ChunkData } from '../src/world/ChunkData.js';
import { WorldPlan } from '../src/world/WorldPlan.js';
import { chunkDiff, packChunk, unpackChunk } from '../src/world/chunkTransfer.js';
import { TaskHost } from '../src/workers/taskHost.js';
import { TASKS } from '../src/workers/tasks.js';
import { WorkerPool, workerCount } from '../src/workers/WorkerPool.js';
import { TEST_TASKS } from './support/testTasks.js';
import { makeWorld } from './helpers.js';

/** A pool of real worker threads running the game's worker code (plus the test tasks). */
function threadPool(size) {
  const factory = () => {
    const w = new Worker(new URL('./support/nodeWorker.js', import.meta.url));
    /** @type {any} */
    const like = { onmessage: null, onerror: null, postMessage: (m, t) => w.postMessage(m, t), terminate: () => { w.terminate(); } };
    w.on('message', (data) => like.onmessage && like.onmessage({ data }));
    w.on('error', (err) => like.onerror && like.onerror(err));
    return like;
  };
  return new WorkerPool({ size, factory, host: null });
}

/** The same tasks on the main thread (no workers). */
function localPool() {
  return new WorkerPool({ size: 0, factory: null, host: new TaskHost({ ...TASKS, ...TEST_TASKS }) });
}

const pools = [];
function track(p) {
  pools.push(p);
  return p;
}
afterEach(() => {
  for (const p of pools.splice(0)) p.terminate();
});

const MODES = [
  ['worker threads', () => track(threadPool(1))],
  ['main-thread fallback', () => track(localPool())],
];

describe.each(MODES)('worker pool (%s)', (_name, make) => {
  it('runs a task and resolves with its result', async () => {
    const pool = make();
    const out = await pool.run('echo', { a: [1, 2, 3], s: 'hum', n: 0.1 + 0.2 });
    expect(out).toEqual({ a: [1, 2, 3], s: 'hum', n: 0.1 + 0.2 });
    expect(pool.stats.done).toBe(1);
  });

  it('rejects with the task\'s own error, and keeps working', async () => {
    const pool = make();
    await expect(pool.run('fail', { message: 'no exit' })).rejects.toThrow('no exit');
    await expect(pool.run('nope', {})).rejects.toThrow('unknown task type');
    expect(await pool.run('echo', 7)).toBe(7);
    expect(pool.stats.failed).toBe(2);
  });

  it('hands buffers over instead of copying them', async () => {
    const pool = make();
    const a = new Float64Array([1, 2, 3.5, 4]);
    const out = await pool.run('sum', { buffer: a.buffer }, { transfer: [a.buffer] });
    // The sender no longer owns it...
    expect(a.buffer.byteLength).toBe(0);
    // ...and it came back intact.
    expect(out.sum).toBe(10.5);
    expect(Array.from(new Float64Array(out.buffer))).toEqual([1, 2, 3.5, 4]);
  });

  it('runs the most urgent queued task first', async () => {
    const pool = make();
    const order = [];
    const busy = pool.run('spin', { ms: 120 });
    const tasks = [5, 1, 3, 1].map((p, i) => pool.run('echo', `${p}.${i}`, { priority: p }).then((v) => order.push(v)));
    await Promise.all([busy, ...tasks]);
    expect(order).toEqual(['1.1', '1.3', '3.2', '5.0']);
  });

  it('cancels a queued task with an AbortSignal (it never runs)', async () => {
    const pool = make();
    const busy = pool.run('spin', { ms: 100 });
    const ctl = new AbortController();
    const doomed = pool.run('echo', 'never', { signal: ctl.signal });
    ctl.abort();
    await expect(doomed).rejects.toMatchObject({ name: 'AbortError' });
    await busy;
    expect(await pool.run('echo', 'after')).toBe('after');
    expect(pool.stats.cancelled).toBe(1);
    expect(pool.byType.get('echo').n).toBe(1);
    // Already aborted: rejected straight away.
    await expect(pool.run('echo', 1, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('worker pool (threads only)', () => {
  it('abandons a task that runs too long and restarts its worker', async () => {
    const pool = track(threadPool(1));
    await pool.broadcast('world:init', { seed: 99 });
    const t0 = performance.now();
    await expect(pool.run('spin', { ms: 5000 }, { timeoutMs: 150 })).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(performance.now() - t0).toBeLessThan(2000);
    // The replacement worker got the world set-up again.
    const d = await pool.run('chunk:generate', { seed: 99, cx: 0, cz: 0 });
    expect(d.cx).toBe(0);
    expect(pool.stats.timedOut).toBe(1);
  });

  it('survives a worker crashing: the task fails, a new worker takes over', async () => {
    const pool = track(threadPool(2));
    await pool.broadcast('world:init', { seed: 5 });
    await expect(pool.run('crash', {}, { affinity: 0 })).rejects.toMatchObject({ name: 'WorkerError' });
    expect(pool.stats.crashes).toBe(1);
    expect(pool.size).toBe(2);
    const d = await pool.run('chunk:generate', { seed: 5, cx: 3, cz: -2 }, { affinity: 0 });
    expect(d.cz).toBe(-2);
  });

  it('sends the same affinity key to the same worker, and spreads different keys', async () => {
    const pool = track(threadPool(3));
    const same = await Promise.all([0, 1, 2, 3, 4, 5].map(() => pool.run('worker:index', null, { affinity: 'region 4,7' })));
    expect(new Set(same).size).toBe(1);
    const spread = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => pool.run('worker:index', null, { affinity: k })));
    expect(new Set(spread).size).toBeGreaterThan(1);
    // Every worker was told who it is.
    expect(spread.every((i) => i >= 0 && i < 3)).toBe(true);
  });

  it('runs tasks on several workers at once', async () => {
    const pool = track(threadPool(3));
    // (Start every worker first, then time one task alone as the yardstick for a loaded machine.)
    await Promise.all([0, 1, 2].map((k) => pool.run('spin', { ms: 5 }, { affinity: k })));
    let t0 = performance.now();
    await pool.run('spin', { ms: 300 }, { affinity: 0 });
    const one = performance.now() - t0;
    t0 = performance.now();
    await Promise.all([0, 1, 2].map((k) => pool.run('spin', { ms: 300 }, { affinity: k })));
    // Three in parallel take about as long as one; one after another would take three times.
    expect(performance.now() - t0).toBeLessThan(one * 2.2);
  });

  it('falls back to the main thread when workers can\'t start', async () => {
    const broken = track(new WorkerPool({ size: 3, factory: () => { throw new Error('no workers here'); }, host: new TaskHost(TASKS) }));
    expect(broken.size).toBe(0);
    expect(await broken.run('echo', 'still works')).toBe('still works');
    const none = track(new WorkerPool({ size: 4, factory: null, host: new TaskHost(TASKS) }));
    expect(none.size).toBe(0);
    await none.broadcast('world:init', { seed: 1 });
    expect((await none.run('chunk:generate', { seed: 1, cx: 0, cz: 0 })).key).toBeDefined();
  });

  it('sizes itself to the CPU unless told otherwise', () => {
    expect(workerCount({ count: 2, max: 6, reserve: 1 })).toBe(2);
    expect(workerCount({ count: 9, max: 6, reserve: 1 })).toBe(6);
    expect(workerCount({ count: 0, max: 6, reserve: 1 })).toBe(0);
    const auto = workerCount({ count: 'auto', max: 6, reserve: 1 });
    expect(auto).toBeGreaterThanOrEqual(1);
    expect(auto).toBeLessThanOrEqual(6);
  });
});

describe('the world is the same whichever thread builds it', () => {
  const [SX, SZ] = CONFIG.world.spawnTile;
  const R = REGION_TILES / 16;
  const spawnCx = Math.floor(SX / 16);
  const spawnCz = Math.floor(SZ / 16);
  /** A spread of chunks: the start, region corners on both sides of the axes, far out. */
  const CHUNKS = [
    [spawnCx, spawnCz], [spawnCx + 1, spawnCz], [spawnCx, spawnCz - 1],
    [R - 1, R - 1], [R, R], [R - 1, R], [-1, -1], [0, 0], [-R, 3], [2 * R - 1, 0],
    [37, -21], [-45, 60], [100, -37], [-7, -130], [63, 64],
  ];

  function shuffled(list, seed) {
    const out = list.slice();
    let s = seed >>> 0;
    for (let i = out.length - 1; i > 0; i--) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const j = s % (i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  /** This seed's Async base and the building behind its door (both furnished from the plan). */
  function baseChunks(seed) {
    const b = new WorldPlan(seed).base;
    const c = (tx, tz) => [Math.floor(tx / 16), Math.floor(tz / 16)];
    return [c(b.x0, b.z0), c(b.x1 - 1, b.z1 - 1), c((b.x0 + b.x1) >> 1, (b.z0 + b.z1) >> 1), c(b.door.tx, b.door.tz - 1), c((b.facility.x0 + b.facility.x1) >> 1, (b.facility.z0 + b.facility.z1) >> 1), c(b.facility.x0 + 3, b.facility.z0 + 3)];
  }

  for (const text of ['LEVEL0', 'HUM']) {
    it(`worker-built chunks match main-thread chunks byte for byte (seed ${text})`, async () => {
      const seed = seedFromString(text);
      const pool = track(threadPool(3));
      await pool.broadcast('world:init', { seed });
      const list = CHUNKS.concat(baseChunks(seed).filter(([x, z]) => !CHUNKS.some(([a, b]) => a === x && b === z)));
      // Workers get the chunks in a shuffled order, spread by region; the main thread goes in order.
      const order = shuffled(list, seed);
      const built = await Promise.all(order.map(([cx, cz]) => pool.run('chunk:generate', { seed, cx, cz }, { affinity: `${Math.floor(cx / R)},${Math.floor(cz / R)}` })));
      const main = makeWorld(seed, { plan: true });
      const byKey = new Map(built.map((d) => [d.key, d]));
      for (const [cx, cz] of list) {
        const mine = main.chunk(cx, cz);
        const theirs = byKey.get(mine.key);
        expect(theirs, `chunk ${cx},${cz} missing`).toBeDefined();
        expect(chunkDiff(theirs, mine), `chunk ${cx},${cz} differs`).toBe(null);
      }
      // Adopted into a pooled ChunkData, it's still the same chunk.
      const pooled = new ChunkData();
      const stamp = pooled.stamp;
      const d = unpackChunk(byKey.get(main.chunk(spawnCx, spawnCz).key), pooled);
      expect(d).toBe(pooled);
      expect(d.stamp).toBe(stamp + 1);
      expect(chunkDiff(d, main.chunk(spawnCx, spawnCz))).toBe(null);
    });
  }

  it('the main-thread fallback builds the same chunks too, and a stale seed is refused', async () => {
    const seed = seedFromString('LEVEL0');
    const pool = track(localPool());
    await pool.broadcast('world:init', { seed });
    const main = makeWorld(seed, { plan: true });
    for (const [cx, cz] of CHUNKS.slice(0, 5)) {
      const theirs = await pool.run('chunk:generate', { seed, cx, cz });
      expect(chunkDiff(theirs, main.chunk(cx, cz)), `chunk ${cx},${cz}`).toBe(null);
    }
    await expect(pool.run('chunk:generate', { seed: seed + 1, cx: 0, cz: 0 })).rejects.toThrow('seed');
  });

  it('packing a chunk lists every buffer once and leaves nothing behind', () => {
    const main = makeWorld(seedFromString('LEVEL0'), { plan: true });
    // The comparison does see a difference when there is one.
    expect(chunkDiff(main.chunk(0, 0), main.chunk(1, 0))).not.toBe(null);
    const other = makeWorld(seedFromString('HUM'), { plan: true });
    expect(chunkDiff(main.chunk(spawnCx, spawnCz), other.chunk(spawnCx, spawnCz))).not.toBe(null);
    const d = main.chunk(spawnCx, spawnCz);
    const copy = structuredClone(packChunk(d).data);
    const { data, transfer } = packChunk(d);
    expect(new Set(transfer).size).toBe(transfer.length);
    const moved = structuredClone(data, { transfer });
    expect(chunkDiff(moved, copy)).toBe(null);
    expect(d.hEdge.byteLength).toBe(0);
    expect(d.portal.path.byteLength).toBe(0);
  });
});
