import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { CEIL_STYLE, EDGE, RAMP, TILE_FLAG, ZONE, chunkKey, hIndex, isSkyCeiling, skyVariant, vIndex } from './ChunkData.js';

const N = CHUNK_TILES;
const HALF_WALL = CONFIG.world.wallThickness / 2;

/** X step per direction: 0=N(-z) 1=E(+x) 2=S(+z) 3=W(-x). */
export const DIR_X = [0, 1, 0, -1];
/** Z step per direction (same order as DIR_X). */
export const DIR_Z = [-1, 0, 1, 0];

/**
 * Read-only queries over whatever chunk data is currently cached, in absolute tile
 * coordinates or scene-local metres. Scene-local = world − origin, where the origin is a whole
 * number of chunks (see FloatingOrigin), so the conversion is exact.
 *
 * Missing chunks behave like solid rock for movement and sight: nothing can walk or see into
 * terrain that hasn't been generated.
 */
export class WorldGrid {
  /**
   * @param {{ peek: (key: number) => import('./ChunkData.js').ChunkData | null | undefined }} store
   */
  constructor(store) {
    this.store = store;
    /** Floating-origin offset in metres (multiple of CHUNK_SIZE). */
    this.originX = 0;
    this.originZ = 0;
    this._lastKey = -1;
    /** @type {import('./ChunkData.js').ChunkData | null} */
    this._lastChunk = null;
    this._lastStamp = -1;
    this._heights = new Float32Array(2);
    /**
     * The grid as the entities see it: the same, except that crawlspaces are closed to them
     * (they're too tall). Pass this to their pathfinders.
     */
    this.tall = {
      canStep: (tx, tz, dir) => this.canStep(tx, tz, dir) && !(this.tileFlags(tx + DIR_X[dir], tz + DIR_Z[dir]) & TILE_FLAG.CRAWL),
      canStepDiagonal: (tx, tz, dx, dz) => this.canStepDiagonal(tx, tz, dx, dz) &&
        !((this.tileFlags(tx + dx, tz + dz) | this.tileFlags(tx + dx, tz) | this.tileFlags(tx, tz + dz)) & TILE_FLAG.CRAWL),
    };
  }

  /**
   * Tile flags (TILE_FLAG) of an absolute tile, 0 if unloaded.
   * @param {number} tx @param {number} tz
   * @returns {number}
   */
  tileFlags(tx, tz) {
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    return c ? c.flags[(tz - cz * N) * N + (tx - cx * N)] : 0;
  }

  /** Forget the one-entry chunk cache (after the store evicts or reuses data). */
  invalidate() {
    this._lastKey = -1;
    this._lastChunk = null;
  }

  /**
   * @param {number} cx
   * @param {number} cz
   * @returns {import('./ChunkData.js').ChunkData | null}
   */
  chunk(cx, cz) {
    const key = chunkKey(cx, cz);
    const last = this._lastChunk;
    if (key === this._lastKey && last && last.key === key && last.stamp === this._lastStamp) return last;
    const c = this.store.peek(key) || null;
    this._lastKey = key;
    this._lastChunk = c;
    this._lastStamp = c ? c.stamp : -1;
    return c;
  }

  /** @param {number} tx @param {number} tz @returns {boolean} */
  isLoaded(tx, tz) {
    return this.chunk(Math.floor(tx / N), Math.floor(tz / N)) !== null;
  }

  /** @param {number} localX @returns {number} absolute tile x */
  tileX(localX) {
    return Math.floor((localX + this.originX) / TILE);
  }

  /** @param {number} localZ @returns {number} absolute tile z */
  tileZ(localZ) {
    return Math.floor((localZ + this.originZ) / TILE);
  }

  /** @param {number} tx @returns {number} scene-local metres of the tile centre */
  centerX(tx) {
    return tx * TILE + TILE / 2 - this.originX;
  }

  /** @param {number} tz @returns {number} */
  centerZ(tz) {
    return tz * TILE + TILE / 2 - this.originZ;
  }

  /**
   * Edge type on one side of a tile. Missing data reads as WALL.
   * @param {number} tx
   * @param {number} tz
   * @param {number} dir 0=N 1=E 2=S 3=W
   * @returns {number}
   */
  edge(tx, tz, dir) {
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    if (!c) return EDGE.WALL;
    const lx = tx - cx * N;
    const lz = tz - cz * N;
    switch (dir) {
      case 0: return c.hEdge[hIndex(lx, lz)];
      case 2: return c.hEdge[hIndex(lx, lz + 1)];
      case 3: return c.vEdge[vIndex(lx, lz)];
      default: return c.vEdge[vIndex(lx + 1, lz)];
    }
  }

  /**
   * Edge flags on one side of a tile (0 if unloaded).
   * @param {number} tx @param {number} tz @param {number} dir
   * @returns {number}
   */
  edgeFlags(tx, tz, dir) {
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    if (!c) return 0;
    const lx = tx - cx * N;
    const lz = tz - cz * N;
    switch (dir) {
      case 0: return c.hFlags[hIndex(lx, lz)];
      case 2: return c.hFlags[hIndex(lx, lz + 1)];
      case 3: return c.vFlags[vIndex(lx, lz)];
      default: return c.vFlags[vIndex(lx + 1, lz)];
    }
  }

  /**
   * Can something walk from tile (tx,tz) to its neighbour in `dir`?
   * @param {number} tx @param {number} tz @param {number} dir
   * @returns {boolean}
   */
  canStep(tx, tz, dir) {
    if (this.edge(tx, tz, dir) !== EDGE.OPEN) return false;
    // The neighbour must exist too (edge data alone doesn't prove it's generated), and not be
    // buried under furniture.
    const nx = tx + DIR_X[dir];
    const nz = tz + DIR_Z[dir];
    return this.isLoaded(nx, nz) && !this.isBlocked(nx, nz);
  }

  /**
   * Is this tile buried under furniture (a heap, a table set)? Not walkable, blocks sight.
   * @param {number} tx @param {number} tz
   * @returns {boolean}
   */
  isBlocked(tx, tz) {
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    if (!c || c.blockedCount === 0) return false;
    return c.blocked[(tz - cz * N) * N + (tx - cx * N)] === 1;
  }

  /**
   * Themed place of a tile: ZONE value × 8 + dreamscape variant (0 if unloaded or ordinary).
   * @param {number} tx @param {number} tz
   * @returns {number}
   */
  placeAt(tx, tz) {
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    if (!c) return 0;
    const t = (tz - cz * N) * N + (tx - cx * N);
    const z = c.zone[t];
    return z === ZONE.DREAM && isSkyCeiling(c.ceilStyle[t]) ? z * 8 + skyVariant(c.ceilStyle[t]) : z * 8;
  }

  /**
   * Floor style of a tile (FLOOR_STYLE; carpet if unloaded).
   * @param {number} tx @param {number} tz
   * @returns {number}
   */
  floorStyleAt(tx, tz) {
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    return c ? c.floorStyle[(tz - cz * N) * N + (tx - cx * N)] : 0;
  }

  /**
   * Pillar half-size at absolute vertex (vx, vz) (the NW corner of tile vx,vz), 0 if none.
   * @param {number} vx @param {number} vz
   * @returns {number}
   */
  pillarAt(vx, vz) {
    const cx = Math.floor(vx / N);
    const cz = Math.floor(vz / N);
    const c = this.chunk(cx, cz);
    if (!c) return 0;
    return c.pillar[(vz - cz * N) * N + (vx - cx * N)];
  }

  /**
   * Diagonal move allowed only if both L-shaped routes are open and no pillar sits on the corner.
   * @param {number} tx @param {number} tz @param {number} dx ±1 @param {number} dz ±1
   * @returns {boolean}
   */
  canStepDiagonal(tx, tz, dx, dz) {
    const dirX = dx > 0 ? 1 : 3;
    const dirZ = dz > 0 ? 2 : 0;
    if (!this.canStep(tx, tz, dirX) || !this.canStep(tx, tz, dirZ)) return false;
    if (!this.canStep(tx + dx, tz, dirZ) || !this.canStep(tx, tz + dz, dirX)) return false;
    const vx = dx > 0 ? tx + 1 : tx;
    const vz = dz > 0 ? tz + 1 : tz;
    return this.pillarAt(vx, vz) === 0;
  }

  /**
   * Floor height under a scene-local point (ramps interpolated).
   * @param {number} x @param {number} z
   * @returns {number}
   */
  floorAt(x, z) {
    const wx = x + this.originX;
    const wz = z + this.originZ;
    const tx = Math.floor(wx / TILE);
    const tz = Math.floor(wz / TILE);
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    if (!c) return 0;
    const t = (tz - cz * N) * N + (tx - cx * N);
    const r = c.ramp[t];
    if (r === RAMP.NONE) return c.floorA[t];
    const f = r === RAMP.X ? (wx - tx * TILE) / TILE : (wz - tz * TILE) / TILE;
    return c.floorA[t] + (c.floorB[t] - c.floorA[t]) * f;
  }

  /**
   * Ceiling height of the tile under a scene-local point.
   * @param {number} x @param {number} z
   * @returns {number}
   */
  ceilAt(x, z) {
    const tx = this.tileX(x);
    const tz = this.tileZ(z);
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    if (!c) return CONFIG.world.baseCeiling;
    return c.ceil[(tz - cz * N) * N + (tx - cx * N)];
  }

  /**
   * Tile record lookup.
   * @param {number} tx @param {number} tz
   * @returns {{ chunk: import('./ChunkData.js').ChunkData, index: number } | null}
   */
  tile(tx, tz, out = { chunk: /** @type {any} */ (null), index: 0 }) {
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const c = this.chunk(cx, cz);
    if (!c) return null;
    out.chunk = c;
    out.index = (tz - cz * N) * N + (tx - cx * N);
    return out;
  }

  /**
   * 2D ray march through the edge grid (Amanatides–Woo DDA) from a scene-local point.
   * Walls and tiles buried under furniture always block; DROP edges block only when
   * `blockDrops`; pillars block when `pillars`.
   * @param {number} x0
   * @param {number} z0
   * @param {number} dirX normalised
   * @param {number} dirZ normalised
   * @param {number} maxDist metres
   * @param {boolean} [pillars]
   * @param {boolean} [blockDrops]
   * @returns {number} distance to the first hit, or maxDist
   */
  raycast(x0, z0, dirX, dirZ, maxDist, pillars = true, blockDrops = false) {
    // Work in tile units relative to the absolute grid.
    const px = (x0 + this.originX) / TILE;
    const pz = (z0 + this.originZ) / TILE;
    let ix = Math.floor(px);
    let iz = Math.floor(pz);
    const stepX = dirX > 0 ? 1 : -1;
    const stepZ = dirZ > 0 ? 1 : -1;
    const adx = Math.abs(dirX);
    const adz = Math.abs(dirZ);
    const tDeltaX = adx > 1e-9 ? 1 / adx : Infinity;
    const tDeltaZ = adz > 1e-9 ? 1 / adz : Infinity;
    let tMaxX = adx > 1e-9 ? (stepX > 0 ? ix + 1 - px : px - ix) * tDeltaX : Infinity;
    let tMaxZ = adz > 1e-9 ? (stepZ > 0 ? iz + 1 - pz : pz - iz) * tDeltaZ : Infinity;
    const maxT = maxDist / TILE;
    let best = maxT;
    let t = 0;

    while (t < best) {
      if (pillars) {
        const hit = this._rayPillarsInTile(px, pz, dirX, dirZ, ix, iz);
        if (hit < best) best = hit;
      }
      let dir;
      if (tMaxX < tMaxZ) {
        t = tMaxX;
        if (t >= best) break;
        dir = stepX > 0 ? 1 : 3;
      } else {
        t = tMaxZ;
        if (t >= best) break;
        dir = stepZ > 0 ? 2 : 0;
      }
      const e = this.edge(ix, iz, dir);
      if (e === EDGE.WALL || (blockDrops && e === EDGE.DROP)) {
        best = t;
        break;
      }
      if (!this.isLoaded(ix + DIR_X[dir], iz + DIR_Z[dir])) {
        best = t;
        break;
      }
      if (dir === 1 || dir === 3) {
        ix += stepX;
        tMaxX += tDeltaX;
      } else {
        iz += stepZ;
        tMaxZ += tDeltaZ;
      }
      // A heap of furniture stops the ray at its tile.
      if (this.isBlocked(ix, iz)) {
        best = t;
        break;
      }
    }
    return Math.min(best, maxT) * TILE;
  }

  /**
   * Nearest ray hit (tile units) against the four corner pillars of tile (ix, iz).
   * @returns {number}
   */
  _rayPillarsInTile(px, pz, dx, dz, ix, iz) {
    let best = Infinity;
    for (let k = 0; k < 4; k++) {
      const vx = ix + (k & 1);
      const vz = iz + (k >> 1);
      const s = this.pillarAt(vx, vz);
      if (s === 0) continue;
      const hs = s / TILE;
      const d = raySquare(px, pz, dx, dz, vx, vz, hs);
      if (d < best) best = d;
    }
    return best;
  }

  /**
   * Line of sight between two scene-local points (walls and pillars block; drops don't).
   * @returns {boolean}
   */
  lineOfSight(x0, z0, x1, z1) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) return true;
    return this.raycast(x0, z0, dx / d, dz / d, d, true, false) >= d - 1e-3;
  }

  /**
   * Can a body of radius r travel in a straight line between two points? Used for string
   * pulling: samples three parallel rays (centre and both shoulders) with drops blocking.
   * @returns {boolean}
   */
  clearPath(x0, z0, x1, z1, r) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) return true;
    const nx = dx / d;
    const nz = dz / d;
    const ox = -nz * r;
    const oz = nx * r;
    const need = d - 1e-3;
    if (this.raycast(x0, z0, nx, nz, d, true, true) < need) return false;
    if (this.raycast(x0 + ox, z0 + oz, nx, nz, d, true, true) < need) return false;
    if (this.raycast(x0 - ox, z0 - oz, nx, nz, d, true, true) < need) return false;
    return true;
  }
}

/**
 * Ray vs axis-aligned square (slab test), in tile units.
 * @returns {number} entry distance or Infinity
 */
function raySquare(px, pz, dx, dz, cx, cz, hs) {
  let tmin = -Infinity;
  let tmax = Infinity;
  if (Math.abs(dx) < 1e-9) {
    if (px < cx - hs || px > cx + hs) return Infinity;
  } else {
    const inv = 1 / dx;
    let t1 = (cx - hs - px) * inv;
    let t2 = (cx + hs - px) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
  }
  if (Math.abs(dz) < 1e-9) {
    if (pz < cz - hs || pz > cz + hs) return Infinity;
  } else {
    const inv = 1 / dz;
    let t1 = (cz - hs - pz) * inv;
    let t2 = (cz + hs - pz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
  }
  if (tmax < Math.max(tmin, 0)) return Infinity;
  return Math.max(tmin, 0);
}

export { HALF_WALL };
