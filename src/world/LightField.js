import * as THREE from 'three';
import { CHUNK_SIZE, CHUNK_TILES, CONFIG } from '../config.js';
import { CEIL_STYLE, ZONE, chunkKey } from './ChunkData.js';

const L = CONFIG.lighting;
const TPM = L.fieldTexelsPerMeter;
const SIZE = L.fieldMeters * TPM;
const RES = CHUNK_SIZE * TPM;
/** Ceiling style of the hills (night) dreamscape. */
const SKY_NIGHT = CEIL_STYLE.SKY0 + 2;

/**
 * A wrapping 2D texture of baked panel light around the player (256 m at 2 texels/m).
 * Texel (u, v) holds world point (u / TPM, v / TPM) modulo the field size, so streaming only
 * writes newly loaded chunks and nothing ever has to scroll.
 *
 * Re-bakes are queued (chunk neighbours after a load, panels changed by blackouts or the
 * entity) and processed within a per-frame budget.
 */
export class LightField {
  /**
   * @param {{
   *   bake: import('./LightBake.js').LightBake,
   *   chunks: import('./ChunkManager.js').ChunkManager,
   *   materials: import('./Materials.js').Materials,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.bake = deps.bake;
    this.chunks = deps.chunks;
    this.data = new Uint8Array(SIZE * SIZE);
    const t = new THREE.DataTexture(this.data, SIZE, SIZE, THREE.RedFormat, THREE.UnsignedByteType);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    this.texture = t;
    deps.materials.uniforms.uField.value = t;
    this.scratch = new Uint8Array(RES * RES);
    // Sky light in the dreamscapes (R: day, G: night), per tile, same wrapping layout.
    this.sky = new Uint8Array(SIZE * SIZE * 2);
    const s = new THREE.DataTexture(this.sky, SIZE, SIZE, THREE.RGFormat, THREE.UnsignedByteType);
    s.wrapS = THREE.RepeatWrapping;
    s.wrapT = THREE.RepeatWrapping;
    s.magFilter = THREE.LinearFilter;
    s.minFilter = THREE.LinearFilter;
    s.generateMipmaps = false;
    s.colorSpace = THREE.NoColorSpace;
    s.needsUpdate = true;
    this.skyTexture = s;
    deps.materials.uniforms.uDayField.value = s;
    /** @type {Set<number>} */
    this.queue = new Set();
    this.dirty = false;
    this.bakes = 0;

    deps.bus.on('chunk:loaded', (e) => {
      // Prefetched far chunks (the Small Door's destination) would overwrite the player's own
      // area in this wrapping texture; they're baked on arrival instead.
      if (!this._near(e.data.cx, e.data.cz)) return;
      this.write(e.data);
      // Neighbours may now receive light (or lose leaks) through this chunk's edges.
      const d = e.data;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx || dz) this.invalidate(d.cx + dx, d.cz + dz);
        }
      }
    });
  }

  /** @param {number} cx @param {number} cz */
  _near(cx, cz) {
    const c = this.chunks;
    return !Number.isFinite(c.cx) || (Math.abs(cx - c.cx) <= 3 && Math.abs(cz - c.cz) <= 3);
  }

  /**
   * After a long-range teleport: bake the chunks around the new position right away (the jump
   * hides the cost) and queue the rest.
   * @param {number} cx @param {number} cz player's new chunk
   */
  rebakeAround(cx, cz) {
    for (const view of this.chunks.views.values()) {
      const d = view.data;
      if (!d) continue;
      if (Math.abs(d.cx - cx) <= 1 && Math.abs(d.cz - cz) <= 1) this.write(d);
      else if (Math.abs(d.cx - cx) <= 3 && Math.abs(d.cz - cz) <= 3) this.queue.add(d.key);
    }
  }

  /** Forget everything (new world). */
  reset() {
    this.data.fill(0);
    this.sky.fill(0);
    this.queue.clear();
    this.dirty = true;
  }

  /**
   * Queue a re-bake of a chunk if it's currently full detail.
   * @param {number} cx @param {number} cz
   */
  invalidate(cx, cz) {
    const key = chunkKey(cx, cz);
    if (this.chunks.views.has(key) && this._near(cx, cz)) this.queue.add(key);
  }

  /**
   * Queue re-bakes for every full-detail chunk that panels at (cx, cz) can reach.
   * @param {number} cx @param {number} cz
   */
  invalidateAround(cx, cz) {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.invalidate(cx + dx, cz + dz);
  }

  /**
   * Bake a chunk into the field now.
   * @param {import('./ChunkData.js').ChunkData} d
   */
  write(d) {
    this.bake.bakeTexels(d, this.scratch);
    this.bakes++;
    const u0 = mod(d.cx * RES, SIZE);
    const v0 = mod(d.cz * RES, SIZE);
    const src = this.scratch;
    const dst = this.data;
    for (let y = 0; y < RES; y++) {
      const row = (v0 + y) * SIZE + u0;
      dst.set(src.subarray(y * RES, (y + 1) * RES), row);
    }
    this._writeSky(d, u0, v0);
    this.queue.delete(d.key);
    this.dirty = true;
  }

  /**
   * Sky light per tile: full day in the meadow and the suburbs, moonlight in the hills.
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {number} u0 @param {number} v0 texel origin of the chunk
   */
  _writeSky(d, u0, v0) {
    const per = TPM * 2;
    const sky = this.sky;
    for (let t = 0; t < d.zone.length; t++) {
      let r = 0;
      let g = 0;
      if (d.zone[t] === ZONE.DREAM) {
        if (d.ceilStyle[t] === SKY_NIGHT) g = 255;
        else r = 255;
      }
      const tx = (t % CHUNK_TILES) * per;
      const tz = Math.floor(t / CHUNK_TILES) * per;
      for (let y = 0; y < per; y++) {
        let i = ((v0 + tz + y) * SIZE + u0 + tx) * 2;
        for (let x = 0; x < per; x++, i += 2) {
          sky[i] = r;
          sky[i + 1] = g;
        }
      }
    }
    this.skyTexture.needsUpdate = true;
  }

  /**
   * Process queued re-bakes within a budget and upload if anything changed.
   * @param {number} budgetMs
   */
  update(budgetMs) {
    if (this.queue.size) {
      const deadline = performance.now() + budgetMs;
      for (const key of this.queue) {
        this.queue.delete(key);
        const view = this.chunks.views.get(key);
        if (view && view.data) this.write(view.data);
        if (performance.now() > deadline) break;
      }
    }
    if (this.dirty) {
      this.texture.needsUpdate = true;
      this.dirty = false;
    }
  }

  /**
   * Field value (0..fieldMax) at a scene-local point; used for "is the player in darkness".
   * @param {number} x @param {number} z
   * @param {number} originX @param {number} originZ
   * @returns {number}
   */
  sample(x, z, originX, originZ) {
    const u = mod(Math.floor((x + originX) * TPM), SIZE);
    const v = mod(Math.floor((z + originZ) * TPM), SIZE);
    // Under an open sky it's never dark (the hills' moonlight counts for less).
    const i = v * SIZE + u;
    const sky = Math.max(this.sky[i * 2], this.sky[i * 2 + 1] * 0.4) / 255;
    return Math.max(this.data[i] / 255, sky * 0.5) * L.fieldMax;
  }
}

/** @param {number} a @param {number} n */
function mod(a, n) {
  return ((a % n) + n) % n;
}
