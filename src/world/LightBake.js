import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { ANOMALY, EDGE, FURN, LIGHT, TILE_FLAG } from './ChunkData.js';

const N = CHUNK_TILES;
const L = CONFIG.lighting;
/** Tiles of margin around a chunk from which panels can still reach it. */
const MARGIN = 8;
const WIN = N + MARGIN * 2;
const MAXP = L.fieldMaxPanelsPerTile;
const MAX_PANELS = 1024;
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
const LAMP = CONFIG.zones.streetLamp;
/** Furniture that gives off light: [level, height above its floor, reach in front of it]. */
const EMITTERS = {
  [FURN.STREET_LAMP]: [LAMP.level, LAMP.height, LAMP.reach],
  [FURN.XMAS_TREE]: [0.9, 1.3, 0],
  [FURN.HOUSE_BLUE]: [0.5, 2.9, 3.0],
  [FURN.FLOODLIGHT]: [1.1, 1.85, 1.2],
};

/**
 * Default brightness of a panel state for baking (flickering panels count at their average;
 * the dynamic light pool adds the actual flicker on top).
 * @param {import('./ChunkData.js').ChunkData} d
 * @param {number} t
 * @returns {number}
 */
export function defaultPanelLevel(d, t) {
  switch (d.light[t]) {
    case LIGHT.ON:
    case LIGHT.BUZZ: return 1;
    case LIGHT.FLICKER: return L.flickerAverage;
    case LIGHT.BLUE: return L.blueAverage;
    default: return 0;
  }
}

/**
 * Bakes how much panel light reaches each point of a chunk.
 *
 * Light only travels through open edges (a breadth-first walk from each panel), so a dead room
 * next to a lit corridor stays black instead of glowing through the wall. Panels spread wider and
 * dimmer the higher they hang: a panel 24 m up in a megastructure hall is a faint wide pool; in
 * a pit, the lower terraces are darker because the ceiling is far above them.
 */
export class LightBake {
  /**
   * @param {import('./WorldGrid.js').WorldGrid} grid
   * @param {(d: import('./ChunkData.js').ChunkData, t: number) => number} [level]
   */
  constructor(grid, level = defaultPanelLevel) {
    this.grid = grid;
    this.level = level;
    this.px = new Float32Array(MAX_PANELS);
    this.pz = new Float32Array(MAX_PANELS);
    this.pi = new Float32Array(MAX_PANELS);
    this.py = new Float32Array(MAX_PANELS);
    this.pHall = new Uint8Array(MAX_PANELS);
    this.count = 0;
    this.lists = new Int16Array(N * N * MAXP);
    this.listLen = new Uint8Array(N * N);
    this.visit = new Int32Array(WIN * WIN);
    this.stamp = 0;
    this.queue = new Int32Array(WIN * WIN);
    this.depth = new Uint8Array(WIN * WIN);
    /** Hall-tile values on an (N+2)² ring grid for bilinear upsampling. */
    this.hallTiles = new Float32Array((N + 2) * (N + 2));
    /** Per-tile light multiplier: pits get darker with depth. */
    this.holeF = new Float32Array(N * N);
    this._tile = { chunk: /** @type {any} */ (null), index: 0 };
  }

  /**
   * Per-tile light at tile centres (used by LOD vertices).
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {Float32Array} out length N*N
   */
  bakeTiles(d, out) {
    this._gather(d);
    this._holeFactors(d);
    const X0 = d.cx * N;
    const Z0 = d.cz * N;
    for (let lz = 0; lz < N; lz++) {
      for (let lx = 0; lx < N; lx++) {
        const t = lz * N + lx;
        const wx = (X0 + lx) * TILE + TILE / 2;
        const wz = (Z0 + lz) * TILE + TILE / 2;
        out[t] = (d.flags[t] & TILE_FLAG.HALL
          ? this._hallAt(wx, wz, d.floorA[t])
          : this._listAt(t, wx, wz, d.floorA[t])) * this.holeF[t];
      }
    }
  }

  /**
   * Per-texel light (2 texels/m) for the light-field texture.
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {Uint8Array} out RES×RES, RES = CHUNK_SIZE × texelsPerMeter
   */
  bakeTexels(d, out) {
    this._gather(d);
    this._holeFactors(d);
    const tpm = L.fieldTexelsPerMeter;
    const res = N * TILE * tpm;
    const perTile = TILE * tpm;
    const X0 = d.cx * N;
    const Z0 = d.cz * N;
    const scale = 255 / L.fieldMax;
    // Halls: evaluate at tile centres (incl. a ring) and upsample bilinearly; hall light is
    // smooth, and per-texel evaluation of ~90 overlapping high panels would be too slow.
    let anyHall = false;
    for (let t = 0; t < N * N; t++) if (d.flags[t] & TILE_FLAG.HALL) { anyHall = true; break; }
    if (anyHall) {
      const ring = this.hallTiles;
      for (let rz = -1; rz <= N; rz++) {
        for (let rx = -1; rx <= N; rx++) {
          const cx = Math.max(0, Math.min(N - 1, rx));
          const cz = Math.max(0, Math.min(N - 1, rz));
          const wx = (X0 + rx) * TILE + TILE / 2;
          const wz = (Z0 + rz) * TILE + TILE / 2;
          ring[(rz + 1) * (N + 2) + rx + 1] = this._hallAt(wx, wz, d.floorA[cz * N + cx]);
        }
      }
    }
    for (let ty = 0; ty < res; ty++) {
      const lz = Math.floor(ty / perTile);
      const wz = Z0 * TILE + (ty + 0.5) / tpm;
      for (let tx = 0; tx < res; tx++) {
        const lx = Math.floor(tx / perTile);
        const t = lz * N + lx;
        const wx = X0 * TILE + (tx + 0.5) / tpm;
        let v;
        if (d.flags[t] & TILE_FLAG.HALL) {
          // Bilinear between tile centres.
          const fx = (tx + 0.5) / perTile - 0.5;
          const fz = (ty + 0.5) / perTile - 0.5;
          const ix = Math.floor(fx);
          const iz = Math.floor(fz);
          const ax = fx - ix;
          const az = fz - iz;
          const r = this.hallTiles;
          const W = N + 2;
          const a = r[(iz + 1) * W + ix + 1];
          const b = r[(iz + 1) * W + ix + 2];
          const c = r[(iz + 2) * W + ix + 1];
          const e = r[(iz + 2) * W + ix + 2];
          v = (a * (1 - ax) + b * ax) * (1 - az) + (c * (1 - ax) + e * ax) * az;
        } else {
          v = this._listAt(t, wx, wz, d.floorA[t]);
        }
        out[ty * res + tx] = Math.min(255, Math.round(v * this.holeF[t] * scale));
      }
    }
  }

  /**
   * Light reaching into a pit falls off with depth below its rim (the nearest floor around it
   * that isn't a hole), so a pit reads as a hole, and a deep one as a black one.
   * @param {import('./ChunkData.js').ChunkData} d
   */
  _holeFactors(d) {
    const f = this.holeF;
    f.fill(1);
    for (let t = 0; t < N * N; t++) {
      if (!(d.flags[t] & TILE_FLAG.HOLE)) continue;
      const x = t % N;
      const z = (t / N) | 0;
      let rim = -Infinity;
      for (let r = 1; r <= 6 && rim === -Infinity; r++) {
        for (let dz = -r; dz <= r; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            const nx = x + dx;
            const nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
            const u = nz * N + nx;
            if (d.flags[u] & (TILE_FLAG.HOLE | TILE_FLAG.VOID)) continue;
            rim = Math.max(rim, d.floorA[u]);
          }
        }
      }
      const depth = rim === -Infinity ? 4 : Math.max(0, rim - d.floorA[t]);
      f[t] = Math.max(0.1, 1 - depth * L.pitDarkening);
    }
  }

  /**
   * Collect panels around the chunk and, for non-hall panels, flood through open edges to find
   * which tiles of this chunk each one reaches.
   * @param {import('./ChunkData.js').ChunkData} d
   */
  _gather(d) {
    this.count = 0;
    this.listLen.fill(0);
    const X0 = d.cx * N;
    const Z0 = d.cz * N;
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const c = ox === 0 && oz === 0 ? d : this.grid.chunk(d.cx + ox, d.cz + oz);
        if (!c) continue;
        for (let t = 0; t < N * N; t++) {
          if (c.light[t] === LIGHT.NONE) continue;
          const tx = c.cx * N + (t % N);
          const tz = c.cz * N + Math.floor(t / N);
          if (tx < X0 - MARGIN || tx >= X0 + N + MARGIN || tz < Z0 - MARGIN || tz >= Z0 + N + MARGIN) continue;
          const lvl = this.level(c, t);
          if (lvl <= 0 || this.count >= MAX_PANELS) continue;
          const i = this.count++;
          this.px[i] = tx * TILE + TILE / 2;
          this.pz[i] = tz * TILE + TILE / 2;
          this.pi[i] = lvl;
          this.py[i] = c.ceil[t];
          const hall = (c.flags[t] & TILE_FLAG.HALL) !== 0;
          this.pHall[i] = hall ? 1 : 0;
          if (!hall) this._flood(i, tx, tz, c.floorA[t], X0, Z0);
        }
        // Things that give off light: street lamps (open ground, no occlusion, like halls), the
        // Christmas tree, the house's porch light (these flood through doorways like panels).
        for (let k = 0; k < c.furnCount; k++) {
          const em = EMITTERS[c.furnType[k]];
          if (!em || this.count >= MAX_PANELS) continue;
          const yaw = c.furnRot[k];
          const wx = c.cx * N * TILE + c.furnX[k] - Math.sin(yaw) * em[2];
          const wz = c.cz * N * TILE + c.furnZ[k] - Math.cos(yaw) * em[2];
          const tx = Math.floor(wx / TILE);
          const tz = Math.floor(wz / TILE);
          if (tx < X0 - MARGIN || tx >= X0 + N + MARGIN || tz < Z0 - MARGIN || tz >= Z0 + N + MARGIN) continue;
          const i = this.count++;
          this.px[i] = wx;
          this.pz[i] = wz;
          this.pi[i] = em[0];
          this.py[i] = c.furnY[k] + em[1];
          const lamp = c.furnType[k] === FURN.STREET_LAMP;
          this.pHall[i] = lamp ? 1 : 0;
          if (!lamp) this._flood(i, tx, tz, c.furnY[k], X0, Z0);
        }
      }
    }
  }

  /** Breadth-first walk from panel i's tile through non-wall edges. */
  _flood(i, tx, tz, floor, X0, Z0) {
    const h = this.py[i] - floor;
    const spread = L.fieldFalloff * (1 + h / L.fieldSpreadHeight);
    const maxDepth = Math.min(MARGIN, Math.ceil((spread * L.fieldKernel) / TILE) + 1);
    const g = this.grid;
    this.stamp++;
    const wx0 = X0 - MARGIN;
    const wz0 = Z0 - MARGIN;
    let head = 0;
    let tail = 0;
    const start = (tz - wz0) * WIN + (tx - wx0);
    this.visit[start] = this.stamp;
    this.depth[start] = 0;
    this.queue[tail++] = start;
    while (head < tail) {
      const w = this.queue[head++];
      const x = (w % WIN) + wx0;
      const z = Math.floor(w / WIN) + wz0;
      const lx = x - X0;
      const lz = z - Z0;
      if (lx >= 0 && lx < N && lz >= 0 && lz < N) {
        const t = lz * N + lx;
        const n = this.listLen[t];
        if (n < MAXP) {
          this.lists[t * MAXP + n] = i;
          this.listLen[t] = n + 1;
        }
      }
      const dep = this.depth[w];
      if (dep >= maxDepth) continue;
      for (let dir = 0; dir < 4; dir++) {
        const nx = x + DX[dir];
        const nz = z + DZ[dir];
        if (nx < wx0 || nz < wz0 || nx >= wx0 + WIN || nz >= wz0 + WIN) continue;
        const nw = (nz - wz0) * WIN + (nx - wx0);
        if (this.visit[nw] === this.stamp) continue;
        if (g.edge(x, z, dir) === EDGE.WALL) continue;
        // Light doesn't pour into megastructure halls through their doorways, and nothing
        // reaches into the Pit Room: it stays pitch black right up to its threshold.
        if (!g.tile(nx, nz, this._tile)) continue;
        if (this._tile.chunk.flags[this._tile.index] & TILE_FLAG.HALL) continue;
        if (this._tile.chunk.anomaly[this._tile.index] === ANOMALY.PIT_ROOM) continue;
        this.visit[nw] = this.stamp;
        this.depth[nw] = dep + 1;
        this.queue[tail++] = nw;
      }
    }
  }

  /** Sum of panels listed for tile t at a world point. */
  _listAt(t, wx, wz, floor) {
    let v = 0;
    const base = t * MAXP;
    const n = this.listLen[t];
    for (let k = 0; k < n; k++) v += this._contrib(this.lists[base + k], wx, wz, floor);
    return v;
  }

  /** Sum of all hall panels at a world point (no occlusion inside a hall). */
  _hallAt(wx, wz, floor) {
    let v = 0;
    for (let i = 0; i < this.count; i++) if (this.pHall[i]) v += this._contrib(i, wx, wz, floor);
    return v;
  }

  _contrib(i, wx, wz, floor) {
    const h = Math.max(0.5, this.py[i] - floor);
    const spread = L.fieldFalloff * (1 + h / L.fieldSpreadHeight);
    // Capped at the gather margin: every panel that can touch a point is always gathered, so
    // neighbouring chunks bake identical values along their shared border (no seams).
    const r = Math.min(spread * L.fieldKernel, MARGIN * TILE);
    const dx = wx - this.px[i];
    const dz = wz - this.pz[i];
    const r2 = r * r;
    const q = (dx * dx + dz * dz) / r2;
    if (q >= 1) return 0;
    const k = 1 - q;
    // ∫(1−q)² over the disc = πr²/3: normalising by it conserves each panel's light.
    return (this.pi[i] * k * k * 3 * L.fieldPanelArea) / (Math.PI * r2);
  }
}
