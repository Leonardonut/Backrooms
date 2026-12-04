import { CHUNK_SIZE, CONFIG } from '../config.js';

/** Reused payload for `origin:shift` (handlers copy what they need). */
const _shift = { dx: 0, dz: 0, originX: 0, originZ: 0 };

/**
 * Floating origin. Scene coordinates are "local" = world − origin, where the origin is always a
 * whole number of chunks (so chunk keys and tile indices are exact integers either way).
 * When the player wanders more than `threshold` metres from (0,0,0), the origin jumps by whole
 * chunks toward the player and every positioned system is translated by the same amount.
 *
 * Without this, float32 GPU positions lose ~0.5 mm of precision per 5 km and shader effects that
 * use world positions (breathing walls, light-field lookups) start to shimmer.
 */
export class FloatingOrigin {
  /** @param {import('../core/EventBus.js').EventBus|null} [bus] */
  constructor(bus = null) {
    this.bus = bus;
    /** Origin in absolute metres (multiples of CHUNK_SIZE). */
    this.x = 0;
    this.z = 0;
    this.threshold = CONFIG.floatingOrigin.threshold;
    this.shifts = 0;
  }

  reset() {
    this.x = 0;
    this.z = 0;
    this.shifts = 0;
  }

  /** @param {number} localX @returns {number} absolute metres */
  worldX(localX) {
    return localX + this.x;
  }

  /** @param {number} localZ @returns {number} */
  worldZ(localZ) {
    return localZ + this.z;
  }

  /** @param {number} worldX @returns {number} scene-local metres */
  localX(worldX) {
    return worldX - this.x;
  }

  /** @param {number} worldZ @returns {number} */
  localZ(worldZ) {
    return worldZ - this.z;
  }

  /**
   * Re-centre if the local position is too far out. Emits `origin:shift` with the delta every
   * system must add to its scene-local positions.
   * @param {number} localX
   * @param {number} localZ
   * @returns {boolean} whether a shift happened
   */
  check(localX, localZ) {
    if (Math.abs(localX) < this.threshold && Math.abs(localZ) < this.threshold) return false;
    const sx = Math.floor(localX / CHUNK_SIZE) * CHUNK_SIZE;
    const sz = Math.floor(localZ / CHUNK_SIZE) * CHUNK_SIZE;
    this.x += sx;
    this.z += sz;
    this.shifts++;
    _shift.dx = -sx;
    _shift.dz = -sz;
    _shift.originX = this.x;
    _shift.originZ = this.z;
    if (this.bus) this.bus.emit('origin:shift', _shift);
    return true;
  }
}
