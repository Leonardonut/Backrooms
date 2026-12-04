import { CONFIG, TILE } from '../config.js';

const P = CONFIG.pathfinding;
const SQRT2 = Math.SQRT2;
const MAX_PATH = 1024;

/**
 * @typedef {{
 *   canStep: (tx: number, tz: number, dir: number) => boolean,
 *   canStepDiagonal: (tx: number, tz: number, dx: number, dz: number) => boolean,
 * }} WalkableGrid
 *
 * @typedef {{ length: number, tx: Int32Array, tz: Int32Array }} TilePath
 */

const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
const DIAG_X = [1, 1, -1, -1];
const DIAG_Z = [1, -1, 1, -1];

/**
 * A* over the walkable tile grid with a binary-heap open list.
 *
 * Searches run inside a fixed square window (allocated once) centred between start and goal,
 * so a search never allocates. If the goal lies outside the window the search heads for the
 * reachable window tile closest to it, which is exactly what a long-range chase needs.
 */
export class Pathfinder {
  /**
   * @param {WalkableGrid} grid
   * @param {{ windowTiles?: number, maxExpansions?: number, diagonal?: boolean }} [opts]
   */
  constructor(grid, opts = {}) {
    this.grid = grid;
    this.W = opts.windowTiles ?? P.windowTiles;
    this.maxExpansions = opts.maxExpansions ?? P.maxExpansions;
    this.diagonal = opts.diagonal ?? P.diagonal;
    const n = this.W * this.W;
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.stamp = 0;
    this.heap = new Int32Array(n);
    this.heapF = new Float32Array(n);
    this.heapSize = 0;
    /** @type {TilePath} */
    this.result = { length: 0, tx: new Int32Array(MAX_PATH), tz: new Int32Array(MAX_PATH) };
    this.lastExpansions = 0;
  }

  /**
   * Shortest path between two absolute tiles, or null if the goal can't be reached (within the
   * search window and expansion budget).
   * @param {number} sx @param {number} sz start tile
   * @param {number} gx @param {number} gz goal tile
   * @param {boolean} [acceptNearest] when the goal is unreachable, return a path to the
   *   explored tile nearest to it instead of null (used to approach an unreachable player)
   * @returns {TilePath|null} reused result object (copy it if you need to keep it)
   */
  findPath(sx, sz, gx, gz, acceptNearest = false) {
    const W = this.W;
    // Window centred between start and goal, clamped so the start is always inside.
    const half = W >> 1;
    let x0 = Math.round((sx + gx) / 2) - half;
    let z0 = Math.round((sz + gz) / 2) - half;
    x0 = Math.min(sx - 1, Math.max(sx - W + 2, x0));
    z0 = Math.min(sz - 1, Math.max(sz - W + 2, z0));
    let goalInside = gx > x0 && gx < x0 + W - 1 && gz > z0 && gz < z0 + W - 1;
    if (!goalInside) acceptNearest = true;

    this.stamp = (this.stamp + 1) >>> 0;
    if (this.stamp === 0) {
      this.seen.fill(0);
      this.closed.fill(0);
      this.stamp = 1;
    }
    const st = this.stamp;
    this.heapSize = 0;
    const start = (sz - z0) * W + (sx - x0);
    this.g[start] = 0;
    this.parent[start] = -1;
    this.seen[start] = st;
    this._push(start, this._h(sx, sz, gx, gz));

    let best = start;
    let bestH = this._h(sx, sz, gx, gz);
    let expansions = 0;
    let found = -1;
    const grid = this.grid;
    while (this.heapSize > 0) {
      const cur = this._pop();
      if (this.closed[cur] === st) continue;
      this.closed[cur] = st;
      const cx = (cur % W) + x0;
      const cz = Math.floor(cur / W) + z0;
      if (cx === gx && cz === gz) {
        found = cur;
        break;
      }
      const hCur = this._h(cx, cz, gx, gz);
      if (hCur < bestH) {
        bestH = hCur;
        best = cur;
      }
      if (++expansions > this.maxExpansions) break;
      const gc = this.g[cur];
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d];
        const nz = cz + DZ[d];
        if (nx <= x0 || nz <= z0 || nx >= x0 + W - 1 || nz >= z0 + W - 1) continue;
        if (!grid.canStep(cx, cz, d)) continue;
        this._relax(cur, (nz - z0) * W + (nx - x0), gc + 1, nx, nz, gx, gz, st);
      }
      if (this.diagonal) {
        for (let d = 0; d < 4; d++) {
          const nx = cx + DIAG_X[d];
          const nz = cz + DIAG_Z[d];
          if (nx <= x0 || nz <= z0 || nx >= x0 + W - 1 || nz >= z0 + W - 1) continue;
          if (!grid.canStepDiagonal(cx, cz, DIAG_X[d], DIAG_Z[d])) continue;
          this._relax(cur, (nz - z0) * W + (nx - x0), gc + SQRT2, nx, nz, gx, gz, st);
        }
      }
    }
    this.lastExpansions = expansions;
    let end = found;
    if (end < 0) {
      if (!acceptNearest || best === start) return null;
      end = best;
    }
    // Walk parents back to the start, then reverse into the result.
    const r = this.result;
    let n = 0;
    for (let i = end; i !== -1 && n < MAX_PATH; i = this.parent[i]) {
      r.tx[n] = (i % W) + x0;
      r.tz[n] = Math.floor(i / W) + z0;
      n++;
    }
    for (let a = 0, b = n - 1; a < b; a++, b--) {
      const tx = r.tx[a]; r.tx[a] = r.tx[b]; r.tx[b] = tx;
      const tz = r.tz[a]; r.tz[a] = r.tz[b]; r.tz[b] = tz;
    }
    r.length = n;
    return r;
  }

  /** Path cost (orthogonal 1, diagonal √2) of the last result, for tests and debugging. */
  cost(path) {
    let c = 0;
    for (let i = 1; i < path.length; i++) {
      c += path.tx[i] !== path.tx[i - 1] && path.tz[i] !== path.tz[i - 1] ? SQRT2 : 1;
    }
    return c;
  }

  _relax(cur, ni, g, nx, nz, gx, gz, st) {
    if (this.closed[ni] === st) return;
    if (this.seen[ni] === st && g >= this.g[ni]) return;
    this.seen[ni] = st;
    this.g[ni] = g;
    this.parent[ni] = cur;
    this._push(ni, g + this._h(nx, nz, gx, gz));
  }

  /** Octile distance (admissible with √2 diagonals). */
  _h(x, z, gx, gz) {
    const dx = Math.abs(x - gx);
    const dz = Math.abs(z - gz);
    return this.diagonal ? Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz) : dx + dz;
  }

  _push(i, f) {
    let k = this.heapSize++;
    const h = this.heap;
    const hf = this.heapF;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hf[p] <= f) break;
      h[k] = h[p];
      hf[k] = hf[p];
      k = p;
    }
    h[k] = i;
    hf[k] = f;
  }

  _pop() {
    const h = this.heap;
    const hf = this.heapF;
    const top = h[0];
    const n = --this.heapSize;
    if (n > 0) {
      const last = h[n];
      const lf = hf[n];
      let k = 0;
      for (;;) {
        let c = k * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= lf) break;
        h[k] = h[c];
        hf[k] = hf[c];
        k = c;
      }
      h[k] = last;
      hf[k] = lf;
    }
    return top;
  }
}

/**
 * String-pull a tile path into as few straight segments as the body fits through, in
 * scene-local metres. Greedy: from each waypoint, jump to the farthest later tile with a clear
 * body-wide line (bounded lookahead keeps it cheap).
 * @param {TilePath} path
 * @param {{ clearPath: (x0: number, z0: number, x1: number, z1: number, r: number) => boolean, originX: number, originZ: number }} grid
 * @param {number} radius body half-width
 * @param {Float32Array} out interleaved x,z waypoints
 * @returns {number} waypoint count (excluding the start tile)
 */
export function smoothPath(path, grid, radius, out) {
  const n = path.length;
  if (n <= 1) return 0;
  const cx = (i) => path.tx[i] * TILE + TILE / 2 - grid.originX;
  const cz = (i) => path.tz[i] * TILE + TILE / 2 - grid.originZ;
  let count = 0;
  let i = 0;
  const maxOut = out.length >> 1;
  while (i < n - 1 && count < maxOut) {
    let j = Math.min(n - 1, i + 16);
    while (j > i + 1 && !grid.clearPath(cx(i), cz(i), cx(j), cz(j), radius)) j--;
    out[count * 2] = cx(j);
    out[count * 2 + 1] = cz(j);
    count++;
    i = j;
  }
  return count;
}
