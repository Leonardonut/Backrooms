import * as THREE from 'three';
import { CHUNK_SIZE, CONFIG } from '../config.js';
import { ChunkData, chunkKey } from './ChunkData.js';
import { ChunkView } from './ChunkView.js';
import { JobQueue } from './JobQueue.js';
import { WorldGrid } from './WorldGrid.js';

const _loaded = { view: /** @type {ChunkView|null} */ (null), data: /** @type {ChunkData|null} */ (null) };
const _unloaded = { key: 0, view: /** @type {ChunkView|null} */ (null) };

/**
 * Streams full-detail chunks around the player.
 *
 * - ChunkData lives in an LRU cache shared by full detail, LOD, A* and raycasts. Entries in use
 *   are pinned; evicted entries go back to a pool and are rewritten in place.
 * - ChunkViews come from a pool allocated at boot.
 * - All work goes through a time-budgeted JobQueue so walking never hitches.
 *
 * Emits `chunk:loaded` / `chunk:unloaded` so props, lighting and items can follow along.
 */
export class ChunkManager {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   materials: import('./Materials.js').Materials,
   *   geos: import('./ChunkView.js').ChunkGeometries,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.bus = deps.bus;
    this.root = new THREE.Group();
    this.root.name = 'world';
    deps.scene.add(this.root);
    /** @type {import('./ChunkGenerator.js').ChunkGenerator|null} */
    this.generator = null;

    /** @type {Map<number, ChunkData>} */
    this.cache = new Map();
    /** @type {ChunkData[]} */
    this.dataPool = [];
    /** @type {Map<number, number>} */
    this.pins = new Map();

    /** @type {Map<number, ChunkView>} */
    this.views = new Map();
    /** @type {ChunkView[]} */
    this.viewPool = [];
    for (let i = 0; i < CONFIG.streaming.fullViewPool; i++) this.viewPool.push(new ChunkView(deps.materials, deps.geos));
    /** @type {Map<number, import('./JobQueue.js').Job>} */
    this.pending = new Map();

    this.jobs = new JobQueue();
    this.grid = new WorldGrid(this);
    this.originX = 0;
    this.originZ = 0;
    this.cx = Number.NaN;
    this.cz = Number.NaN;
    /** Optional LOD manager (set by Game) notified on refresh. */
    /** @type {{ refresh: (cx: number, cz: number) => void, reset: () => void, setOrigin: (x: number, z: number) => void } | null} */
    this.lod = null;
    /** Extra full-detail focus points (Small Door destination prefetch), in absolute chunks. */
    /** @type {Array<{cx: number, cz: number, radius: number}>} */
    this.extraFocus = [];
    this.generatedCount = 0;
  }

  /**
   * Point at a new world (new seed). Clears everything.
   * @param {import('./ChunkGenerator.js').ChunkGenerator} generator
   */
  setGenerator(generator) {
    this.reset();
    this.generator = generator;
  }

  /** Release every view and cached chunk (restart / new seed). */
  reset() {
    this.jobs.clear();
    this.pending.clear();
    for (const view of this.views.values()) this._releaseView(view);
    this.views.clear();
    for (const d of this.cache.values()) this.dataPool.push(d);
    this.cache.clear();
    this.pins.clear();
    this.grid.invalidate();
    this.cx = Number.NaN;
    this.cz = Number.NaN;
    this.extraFocus.length = 0;
    if (this.lod) this.lod.reset();
  }

  // ------------------------------------------------------------------------------------------
  // Data cache
  // ------------------------------------------------------------------------------------------

  /**
   * Cached data without generating (WorldGrid, A*, raycasts).
   * @param {number} key
   * @returns {ChunkData|undefined}
   */
  peek(key) {
    return this.cache.get(key);
  }

  /**
   * Cached data, generating synchronously if needed.
   * @param {number} cx @param {number} cz
   * @returns {ChunkData}
   */
  ensure(cx, cz) {
    const key = chunkKey(cx, cz);
    let d = this.cache.get(key);
    if (d) return d;
    d = this._acquireData();
    /** @type {import('./ChunkGenerator.js').ChunkGenerator} */ (this.generator).generate(d, cx, cz);
    this._insert(d);
    return d;
  }

  /** @param {ChunkData} d */
  _insert(d) {
    this.cache.set(d.key, d);
    this.generatedCount++;
  }

  /** @returns {ChunkData} */
  _acquireData() {
    if (this.cache.size >= CONFIG.streaming.dataCacheSize) {
      for (const [key, d] of this.cache) {
        if (this.pins.get(key)) continue;
        this.cache.delete(key);
        this.grid.invalidate();
        return d;
      }
    }
    return this.dataPool.pop() || new ChunkData();
  }

  /** @param {number} key */
  pin(key) {
    this.pins.set(key, (this.pins.get(key) || 0) + 1);
    // Refresh LRU position.
    const d = this.cache.get(key);
    if (d) {
      this.cache.delete(key);
      this.cache.set(key, d);
    }
  }

  /** @param {number} key */
  unpin(key) {
    const n = (this.pins.get(key) || 0) - 1;
    if (n <= 0) this.pins.delete(key);
    else this.pins.set(key, n);
  }

  /**
   * Resumable generation job body shared by full-detail and LOD jobs.
   * @param {number} cx @param {number} cz
   */
  *generateSteps(cx, cz) {
    const key = chunkKey(cx, cz);
    if (this.cache.has(key)) return;
    const d = this._acquireData();
    // Keep it out of the cache (and out of eviction) until complete.
    yield* /** @type {import('./ChunkGenerator.js').ChunkGenerator} */ (this.generator).steps(d, cx, cz);
    if (this.cache.has(key)) this.dataPool.push(d);
    else this._insert(d);
  }

  // ------------------------------------------------------------------------------------------
  // Streaming
  // ------------------------------------------------------------------------------------------

  /**
   * Stream around a scene-local position. Cheap when the player stays in the same chunk.
   * @param {number} x @param {number} z
   */
  update(x, z) {
    const cx = Math.floor((x + this.originX) / CHUNK_SIZE);
    const cz = Math.floor((z + this.originZ) / CHUNK_SIZE);
    if (cx !== this.cx || cz !== this.cz) this.refresh(cx, cz);
    this.jobs.run(CONFIG.streaming.frameBudgetMs);
  }

  /**
   * Recompute the wanted set around chunk (cx, cz).
   * @param {number} cx @param {number} cz
   */
  refresh(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    const R = CONFIG.streaming.fullDetailRadius;
    const keep = R + CONFIG.streaming.unloadMargin;

    for (const view of this.views.values()) {
      const d = /** @type {ChunkData} */ (view.data);
      if (!this._wantedFull(d.cx, d.cz, keep)) {
        this.views.delete(view.key);
        this._releaseView(view);
      }
    }
    this.jobs.cancelWhere((j) => {
      if (j.kind !== 'full' || this._wantedFull(keyCx(j), keyCz(j), keep)) return false;
      this.pending.delete(j.key);
      return true;
    });

    this._want(cx, cz, R);
    for (const f of this.extraFocus) this._want(f.cx, f.cz, f.radius);
    this.jobs.markDirty();
    if (this.lod) this.lod.refresh(cx, cz);
  }

  /** Queue full-detail jobs in a square around (cx, cz). */
  _want(cx, cz, R) {
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const x = cx + dx;
        const z = cz + dz;
        const key = chunkKey(x, z);
        const dist = Math.max(Math.abs(dx), Math.abs(dz)) + Math.hypot(dx, dz) * 0.01;
        if (this.views.has(key)) continue;
        const existing = this.pending.get(key);
        if (existing) {
          existing.priority = Math.min(existing.priority, dist);
          continue;
        }
        const job = {
          key,
          kind: 'full',
          priority: dist,
          iter: null,
          cancelled: false,
          cx: x,
          cz: z,
          start: () => this.generateSteps(x, z),
          finish: () => {
            this.pending.delete(key);
            this._buildView(x, z);
          },
        };
        this.pending.set(key, job);
        this.jobs.push(job);
      }
    }
  }

  _wantedFull(x, z, radius) {
    if (Math.max(Math.abs(x - this.cx), Math.abs(z - this.cz)) <= radius) return true;
    for (const f of this.extraFocus) {
      if (Math.max(Math.abs(x - f.cx), Math.abs(z - f.cz)) <= f.radius + CONFIG.streaming.unloadMargin) return true;
    }
    return false;
  }

  /**
   * Build a view synchronously for a chunk (data must be cached or is generated now).
   * @param {number} cx @param {number} cz
   */
  _buildView(cx, cz) {
    const key = chunkKey(cx, cz);
    if (this.views.has(key)) return;
    const view = this.viewPool.pop();
    if (!view) return;
    const d = this.ensure(cx, cz);
    this.pin(key);
    view.build(d, this.originX, this.originZ);
    this.root.add(view.group);
    this.views.set(key, view);
    _loaded.view = view;
    _loaded.data = d;
    this.bus.emit('chunk:loaded', _loaded);
  }

  /** @param {ChunkView} view */
  _releaseView(view) {
    _unloaded.key = view.key;
    _unloaded.view = view;
    this.bus.emit('chunk:unloaded', _unloaded);
    this.unpin(view.key);
    view.release();
    this.viewPool.push(view);
  }

  /**
   * Synchronously load full detail around a point (spawn, teleports). Used behind a fade or
   * before the first frame, never during normal walking.
   * @param {number} x @param {number} z scene-local
   */
  warmup(x, z) {
    const cx = Math.floor((x + this.originX) / CHUNK_SIZE);
    const cz = Math.floor((z + this.originZ) / CHUNK_SIZE);
    this.refresh(cx, cz);
    const R = CONFIG.streaming.fullDetailRadius;
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const key = chunkKey(cx + dx, cz + dz);
        const job = this.pending.get(key);
        if (job) {
          job.cancelled = true;
          this.pending.delete(key);
        }
        this._buildView(cx + dx, cz + dz);
      }
    }
    this.jobs.cancelWhere((j) => j.cancelled);
  }

  /**
   * Floating-origin shift: every view moves; data is in absolute coordinates so nothing
   * else changes.
   * @param {number} originX @param {number} originZ new origin (metres, multiples of CHUNK_SIZE)
   */
  setOrigin(originX, originZ) {
    this.originX = originX;
    this.originZ = originZ;
    this.grid.originX = originX;
    this.grid.originZ = originZ;
    for (const view of this.views.values()) view.place(originX, originZ);
    if (this.lod) this.lod.setOrigin(originX, originZ);
  }

  /** @returns {{ full: number, cached: number, queued: number, pooled: number }} */
  stats() {
    return { full: this.views.size, cached: this.cache.size, queued: this.jobs.size, pooled: this.viewPool.length };
  }
}

/** @param {any} j */
function keyCx(j) {
  return j.cx;
}

/** @param {any} j */
function keyCz(j) {
  return j.cz;
}
