import { CHUNK_SIZE, CONFIG, TILE } from '../config.js';
import { EDGE, EDGE_FLAG, NARROW_WIDTH, TILE_FLAG } from './ChunkData.js';

const HALF_WALL = CONFIG.world.wallThickness / 2;
const EPS = 1e-4;
/** Solid width on each side of a NARROW (small door) edge. */
const NARROW_SIDE = (CONFIG.world.tileSize - NARROW_WIDTH) / 2;

/**
 * Grid-based AABB collision with wall sliding. Blocks walls, drops, pillars, solid furniture
 * (per-chunk boxes from the generator) and diagonal walls (pushed out along their normal, so
 * bodies slide along them too). A standing body can't enter a crawlspace.
 *
 * Bodies are axis-aligned squares. Movement is resolved one axis at a time (X then Z), which
 * is what produces smooth sliding along walls: the blocked axis is clamped, the other keeps
 * its motion. At 60 Hz the fastest body moves < 0.1 m per step, well under the 0.2 m wall
 * thickness, so nothing tunnels.
 */
export class Collision {
  /** @param {import('./WorldGrid.js').WorldGrid} grid */
  constructor(grid) {
    this.grid = grid;
    /**
     * Things that come and go (the base's blast doors): boxes in absolute world metres.
     * @type {Array<{ minX: number, maxX: number, minZ: number, maxZ: number }>}
     */
    this.dynamic = [];
  }

  /**
   * Move a scene-local position by (dx, dz) with sliding. Mutates `pos`.
   * @param {{x: number, z: number}} pos
   * @param {number} dx
   * @param {number} dz
   * @param {number} r half-size of the body
   * @param {boolean} [standing] the body is too tall for crawlspaces (walls to it)
   * @returns {number} bitmask: 1 = blocked on X, 2 = blocked on Z
   */
  moveAndSlide(pos, dx, dz, r, standing = false) {
    let hit = 0;
    this._standing = standing;
    pos.x += dx;
    if (this._resolve(pos, r, 0, dx)) hit |= 1;
    pos.z += dz;
    if (this._resolve(pos, r, 1, dz)) hit |= 2;
    this._standing = false;
    return hit;
  }

  /**
   * Push the body out of anything it overlaps along one axis.
   * @param {{x: number, z: number}} pos
   * @param {number} r
   * @param {0|1} axis 0 = X, 1 = Z
   * @param {number} delta motion along that axis this step (sign decides the push side)
   * @returns {boolean} whether anything was hit
   */
  _resolve(pos, r, axis, delta) {
    const g = this.grid;
    const ox = g.originX;
    const oz = g.originZ;
    let hitAny = false;
    // A standing body already under a low ceiling (it can happen at a respawn) isn't trapped.
    const lowBlocks = this._standing && !(g.tileFlags(g.tileX(pos.x), g.tileZ(pos.z)) & TILE_FLAG.CRAWL);
    // Iterate a couple of times: pushing out of one box can put us into its neighbour.
    for (let iter = 0; iter < 3; iter++) {
      const wx = pos.x + ox;
      const wz = pos.z + oz;
      const minTx = Math.floor((wx - r - HALF_WALL) / TILE);
      const maxTx = Math.floor((wx + r + HALF_WALL) / TILE) + 1;
      const minTz = Math.floor((wz - r - HALF_WALL) / TILE);
      const maxTz = Math.floor((wz + r + HALF_WALL) / TILE) + 1;
      let pushed = false;

      for (let tz = minTz; tz <= maxTz; tz++) {
        for (let tx = minTx; tx <= maxTx; tx++) {
          // North edge of (tx,tz): horizontal slab along X.
          const n = g.edge(tx, tz, 0);
          if (n === EDGE.WALL || n === EDGE.DROP) {
            if (this._push(pos, r, axis, delta,
              tx * TILE - HALF_WALL, tx * TILE + TILE + HALF_WALL,
              tz * TILE - HALF_WALL, tz * TILE + HALF_WALL)) pushed = true;
          } else if (g.edgeFlags(tx, tz, 0) & EDGE_FLAG.NARROW) {
            // Wall with a small door: solid either side of the centred opening.
            if (this._push(pos, r, axis, delta, tx * TILE - HALF_WALL, tx * TILE + NARROW_SIDE,
              tz * TILE - HALF_WALL, tz * TILE + HALF_WALL)) pushed = true;
            if (this._push(pos, r, axis, delta, tx * TILE + TILE - NARROW_SIDE, tx * TILE + TILE + HALF_WALL,
              tz * TILE - HALF_WALL, tz * TILE + HALF_WALL)) pushed = true;
          }
          // West edge of (tx,tz): vertical slab along Z.
          const w = g.edge(tx, tz, 3);
          if (w === EDGE.WALL || w === EDGE.DROP) {
            if (this._push(pos, r, axis, delta,
              tx * TILE - HALF_WALL, tx * TILE + HALF_WALL,
              tz * TILE - HALF_WALL, tz * TILE + TILE + HALF_WALL)) pushed = true;
          } else if (g.edgeFlags(tx, tz, 3) & EDGE_FLAG.NARROW) {
            if (this._push(pos, r, axis, delta, tx * TILE - HALF_WALL, tx * TILE + HALF_WALL,
              tz * TILE - HALF_WALL, tz * TILE + NARROW_SIDE)) pushed = true;
            if (this._push(pos, r, axis, delta, tx * TILE - HALF_WALL, tx * TILE + HALF_WALL,
              tz * TILE + TILE - NARROW_SIDE, tz * TILE + TILE + HALF_WALL)) pushed = true;
          }
          const s = g.pillarAt(tx, tz);
          if (s > 0) {
            if (this._push(pos, r, axis, delta,
              tx * TILE - s, tx * TILE + s, tz * TILE - s, tz * TILE + s)) pushed = true;
          }
          if (lowBlocks && g.tileFlags(tx, tz) & TILE_FLAG.CRAWL) {
            if (this._push(pos, r, axis, delta, tx * TILE, tx * TILE + TILE, tz * TILE, tz * TILE + TILE)) pushed = true;
          }
        }
      }
      if (this._pushSolids(pos, r, axis, delta)) pushed = true;
      for (const b of this.dynamic) {
        if (this._push(pos, r, axis, delta, b.minX, b.maxX, b.minZ, b.maxZ)) pushed = true;
      }
      if (this._pushSegments(pos, r)) pushed = true;
      if (!pushed) break;
      hitAny = true;
    }
    return hitAny;
  }

  /**
   * Push out of furniture boxes in the chunks the body touches (at most four).
   * @returns {boolean}
   */
  _pushSolids(pos, r, axis, delta) {
    const g = this.grid;
    const wx = pos.x + g.originX;
    const wz = pos.z + g.originZ;
    let pushed = false;
    for (let cz = Math.floor((wz - r) / CHUNK_SIZE); cz <= Math.floor((wz + r) / CHUNK_SIZE); cz++) {
      for (let cx = Math.floor((wx - r) / CHUNK_SIZE); cx <= Math.floor((wx + r) / CHUNK_SIZE); cx++) {
        const c = g.chunk(cx, cz);
        if (!c || c.solidCount === 0) continue;
        const bx = cx * CHUNK_SIZE;
        const bz = cz * CHUNK_SIZE;
        for (let i = 0; i < c.solidCount; i++) {
          if (this._push(pos, r, axis, delta, bx + c.solidMinX[i], bx + c.solidMaxX[i], bz + c.solidMinZ[i], bz + c.solidMaxZ[i])) pushed = true;
        }
      }
    }
    return pushed;
  }

  /**
   * Push out of diagonal walls in the chunks the body touches: along the wall's normal (or
   * away from its end), so movement slides along it.
   * @returns {boolean}
   */
  _pushSegments(pos, r) {
    const g = this.grid;
    const reach = r + HALF_WALL;
    let px = pos.x + g.originX;
    let pz = pos.z + g.originZ;
    let pushed = false;
    for (let cz = Math.floor((pz - reach) / CHUNK_SIZE); cz <= Math.floor((pz + reach) / CHUNK_SIZE); cz++) {
      for (let cx = Math.floor((px - reach) / CHUNK_SIZE); cx <= Math.floor((px + reach) / CHUNK_SIZE); cx++) {
        const c = g.chunk(cx, cz);
        if (!c || c.segCount === 0) continue;
        const bx = cx * CHUNK_SIZE;
        const bz = cz * CHUNK_SIZE;
        for (let i = 0; i < c.segCount; i++) {
          const d = segDistance(px, pz, bx + c.segAX[i], bz + c.segAZ[i], bx + c.segBX[i], bz + c.segBZ[i]);
          if (d >= reach) continue;
          let nx = _seg.nx;
          let nz = _seg.nz;
          if (d < 1e-6) {
            const len = Math.hypot(c.segBX[i] - c.segAX[i], c.segBZ[i] - c.segAZ[i]) || 1;
            nx = -(c.segBZ[i] - c.segAZ[i]) / len;
            nz = (c.segBX[i] - c.segAX[i]) / len;
          }
          const push = reach - d + EPS;
          px += nx * push;
          pz += nz * push;
          pushed = true;
        }
      }
    }
    if (pushed) {
      pos.x = px - g.originX;
      pos.z = pz - g.originZ;
    }
    return pushed;
  }

  /**
   * Resolve overlap with one box (absolute coords) along `axis`.
   * @returns {boolean}
   */
  _push(pos, r, axis, delta, minX, maxX, minZ, maxZ) {
    const g = this.grid;
    const wx = pos.x + g.originX;
    const wz = pos.z + g.originZ;
    if (wx + r <= minX || wx - r >= maxX || wz + r <= minZ || wz - r >= maxZ) return false;
    if (axis === 0) {
      let side = delta;
      if (side === 0) side = wx < (minX + maxX) / 2 ? 1 : -1;
      pos.x = (side > 0 ? minX - r - EPS : maxX + r + EPS) - g.originX;
    } else {
      let side = delta;
      if (side === 0) side = wz < (minZ + maxZ) / 2 ? 1 : -1;
      pos.z = (side > 0 ? minZ - r - EPS : maxZ + r + EPS) - g.originZ;
    }
    return true;
  }

  /**
   * True if a body of half-size r at the scene-local point overlaps any blocker.
   * @param {number} x @param {number} z @param {number} r
   * @returns {boolean}
   */
  overlaps(x, z, r) {
    const g = this.grid;
    const wx = x + g.originX;
    const wz = z + g.originZ;
    const minTx = Math.floor((wx - r - HALF_WALL) / TILE);
    const maxTx = Math.floor((wx + r + HALF_WALL) / TILE) + 1;
    const minTz = Math.floor((wz - r - HALF_WALL) / TILE);
    const maxTz = Math.floor((wz + r + HALF_WALL) / TILE) + 1;
    for (let tz = minTz; tz <= maxTz; tz++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const n = g.edge(tx, tz, 0);
        if ((n === EDGE.WALL || n === EDGE.DROP) &&
          boxOverlap(wx, wz, r, tx * TILE - HALF_WALL, tx * TILE + TILE + HALF_WALL, tz * TILE - HALF_WALL, tz * TILE + HALF_WALL)) return true;
        const w = g.edge(tx, tz, 3);
        if ((w === EDGE.WALL || w === EDGE.DROP) &&
          boxOverlap(wx, wz, r, tx * TILE - HALF_WALL, tx * TILE + HALF_WALL, tz * TILE - HALF_WALL, tz * TILE + TILE + HALF_WALL)) return true;
        const s = g.pillarAt(tx, tz);
        if (s > 0 && boxOverlap(wx, wz, r, tx * TILE - s, tx * TILE + s, tz * TILE - s, tz * TILE + s)) return true;
      }
    }
    for (const b of this.dynamic) if (boxOverlap(wx, wz, r, b.minX, b.maxX, b.minZ, b.maxZ)) return true;
    for (let cz = Math.floor((wz - r) / CHUNK_SIZE); cz <= Math.floor((wz + r) / CHUNK_SIZE); cz++) {
      for (let cx = Math.floor((wx - r) / CHUNK_SIZE); cx <= Math.floor((wx + r) / CHUNK_SIZE); cx++) {
        const c = g.chunk(cx, cz);
        if (!c) continue;
        const bx = cx * CHUNK_SIZE;
        const bz = cz * CHUNK_SIZE;
        for (let i = 0; i < c.solidCount; i++) {
          if (boxOverlap(wx, wz, r, bx + c.solidMinX[i], bx + c.solidMaxX[i], bz + c.solidMinZ[i], bz + c.solidMaxZ[i])) return true;
        }
        for (let i = 0; i < c.segCount; i++) {
          if (segDistance(wx, wz, bx + c.segAX[i], bz + c.segAZ[i], bx + c.segBX[i], bz + c.segBZ[i]) < r + HALF_WALL) return true;
        }
      }
    }
    return false;
  }
}

const _seg = { nx: 0, nz: 0 };

/**
 * Distance from a point to a segment; the unit direction from the segment to the point is
 * left in `_seg`.
 */
function segDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ox = px - (ax + dx * t);
  const oz = pz - (az + dz * t);
  const d = Math.hypot(ox, oz);
  if (d > 1e-9) {
    _seg.nx = ox / d;
    _seg.nz = oz / d;
  }
  return d;
}

function boxOverlap(wx, wz, r, minX, maxX, minZ, maxZ) {
  return !(wx + r <= minX || wx - r >= maxX || wz + r <= minZ || wz - r >= maxZ);
}
