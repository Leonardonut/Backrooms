import { CONFIG, REGION_TILES, TILE } from '../config.js';
import { hash3, hashFloat, mulberry32, valueNoise2D, weightedPick } from '../core/rng.js';
import { BIOME_INDEX, CEIL_STYLE, FLOOR_STYLE, LANDMARK, WALL_STYLE, ZONE, chunkKey } from './ChunkData.js';
import { WorldPlan } from './WorldPlan.js';
import { AK, LT, buildLayout, gatePositions } from './Layout.js';

const ORDER = CONFIG.biomes.order;
const TYPES = ORDER.map((n) => CONFIG.biomes.types[n]);
const WEIGHTS = TYPES.map((t) => t.weight);
const WEIGHT_TOTAL = WEIGHTS.reduce((a, b) => a + b, 0);
const BAND = CONFIG.biomes.blendMeters / 2 / TILE;
const LIGHT_PATTERN = TYPES.map((t) => (t.lightPattern === 'checker' ? 0 : 1));

const SALT = Object.freeze({
  BIOME: 11, HALLS: 12, CEIL: 14, HALL_LANDMARK: 16,
  HALL_KIND: 18, ZONES: 19,
});
const Z = CONFIG.zones;

const MAX_CACHED_REGIONS = 512;
/** Region layouts are big (about 1 MB each): keep the few around the player. */
const MAX_CACHED_LAYOUTS = 12;

/**
 * @typedef {{ id: number, x0: number, z0: number, x1: number, z1: number, ceiling: number,
 *   forced: boolean, tag: string, kind: 'hall'|'courtyard'|'dream', variant: number,
 *   landmarks: Array<{ type: number, tx: number, tz: number, axis: number }> }} Hall
 * @typedef {{ id: number, kind: 'pool'|'hotel'|'base', x0: number, z0: number, x1: number, z1: number, ceiling: number }} Zone
 *   A themed block with its own interior (pool complex, hotel wing).
 * @typedef {{ rx: number, rz: number, biome: number, ceiling: number, halls: Hall[], zones: Zone[] }} Region
 */

/**
 * Histogram-equalisation table so the value-noise biome field honours the config weights.
 * Value noise is concentrated around 0.5; mapping through its empirical CDF makes it uniform
 * while keeping spatial coherence (biomes still cluster).
 */
const CDF = (() => {
  const S = 160;
  const samples = new Float64Array(S * S);
  let i = 0;
  for (let z = 0; z < S; z++) {
    for (let x = 0; x < S; x++) samples[i++] = valueNoise2D(0x51f15e, x * 0.371 + 0.13, z * 0.529 + 0.71);
  }
  samples.sort();
  const table = new Float64Array(257);
  for (let k = 0; k <= 256; k++) table[k] = samples[Math.min(samples.length - 1, Math.floor((k / 256) * samples.length))];
  return table;
})();

/** @param {number} v raw noise @returns {number} uniform in [0,1) */
function equalize(v) {
  let lo = 0;
  let hi = 256;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (CDF[mid] <= v) lo = mid;
    else hi = mid;
  }
  const a = CDF[lo];
  const b = CDF[hi];
  const f = b > a ? (v - a) / (b - a) : 0;
  return Math.min(0.999999, Math.max(0, (lo + f) / 256));
}

/** @param {number} x */
function smooth(x) {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
}

/**
 * Macro layer: biomes per 512 m region, blended per-tile parameters, the big set pieces
 * (megastructure halls, pool complexes, hotel wings) and each region's full layout (see
 * Layout.js). Every method is a pure function of (seed, coordinates, plan), so neighbouring
 * chunks agree without talking.
 */
export class RegionGenerator {
  /**
   * @param {number} seed
   * @param {WorldPlan|null} [plan]
   */
  constructor(seed, plan = null) {
    this.seed = seed;
    this.plan = plan;
    /** @type {Map<number, Region>} */
    this._regions = new Map();
    /** @type {Map<number, import('./Layout.js').RegionLayout>} */
    this._layouts = new Map();
    const [sx, sz] = CONFIG.world.spawnTile;
    this.spawnRx = Math.floor(sx / REGION_TILES);
    this.spawnRz = Math.floor(sz / REGION_TILES);
  }

  // ------------------------------------------------------------------------------------------
  // Regions
  // ------------------------------------------------------------------------------------------

  /**
   * Biome index of a region (before overlays).
   * @param {number} rx @param {number} rz
   * @returns {number}
   */
  biomeOf(rx, rz) {
    if (rx === this.spawnRx && rz === this.spawnRz) return BIOME_INDEX[CONFIG.biomes.spawnBiome];
    const forced = this.plan && this.plan.forcedBiomes.get(WorldPlan.regionKey(rx, rz));
    if (forced) return BIOME_INDEX[forced];
    const f = CONFIG.biomes.noiseFrequency;
    const u = equalize(valueNoise2D(this.seed ^ SALT.BIOME, rx * f + 0.5, rz * f + 0.5));
    let acc = 0;
    const target = u * WEIGHT_TOTAL;
    for (let i = 0; i < WEIGHTS.length; i++) {
      acc += WEIGHTS[i];
      if (target < acc) return i;
    }
    return WEIGHTS.length - 1;
  }

  /**
   * Region record with its halls and zones (cached).
   * @param {number} rx @param {number} rz
   * @returns {Region}
   */
  region(rx, rz) {
    const key = chunkKey(rx, rz);
    let r = this._regions.get(key);
    if (r) return r;
    if (this._regions.size >= MAX_CACHED_REGIONS) this._regions.clear();
    const biome = this.biomeOf(rx, rz);
    const type = TYPES[biome];
    const ceiling = type.ceiling[0] + (type.ceiling[1] - type.ceiling[0]) * hashFloat(this.seed, rx, rz, SALT.CEIL);
    r = { rx, rz, biome, ceiling, halls: [], zones: [] };
    this._buildHalls(r);
    this._buildZones(r);
    this._regions.set(key, r);
    return r;
  }

  /**
   * The full layout of a region (built on first use, cached).
   * @param {number} rx @param {number} rz
   * @returns {import('./Layout.js').RegionLayout}
   */
  layout(rx, rz) {
    const key = chunkKey(rx, rz);
    let l = this._layouts.get(key);
    if (l) {
      // Most recently used last.
      this._layouts.delete(key);
      this._layouts.set(key, l);
      return l;
    }
    if (this._layouts.size >= MAX_CACHED_LAYOUTS) this._layouts.delete(this._layouts.keys().next().value);
    l = buildLayout(this, rx, rz);
    this._layouts.set(key, l);
    return l;
  }

  /** Scratch parameters for callers that need their own. */
  newParams() {
    return new TileParams();
  }

  /**
   * Is there a door (or a gate) on an edge? A vertical edge at x = bx lies between tiles
   * bx − 1 and bx on row bz; a horizontal one at z = bz between bz − 1 and bz.
   * @param {number} bx @param {number} bz @param {boolean} vertical
   * @returns {boolean}
   */
  doorAt(bx, bz, vertical) {
    if (vertical) {
      if (bx % REGION_TILES === 0) {
        const rz = Math.floor(bz / REGION_TILES);
        return gatePositions(this.seed, true, bx / REGION_TILES, rz).includes(bz - rz * REGION_TILES);
      }
      const rx = Math.floor(bx / REGION_TILES);
      const rz = Math.floor(bz / REGION_TILES);
      const l = this.layout(rx, rz);
      return l.vDoor[(bz - l.z0) * (REGION_TILES + 1) + (bx - l.x0)] !== 0;
    }
    if (bz % REGION_TILES === 0) {
      const rx = Math.floor(bx / REGION_TILES);
      return gatePositions(this.seed, false, bz / REGION_TILES, rx).includes(bx - rx * REGION_TILES);
    }
    const rx = Math.floor(bx / REGION_TILES);
    const rz = Math.floor(bz / REGION_TILES);
    const l = this.layout(rx, rz);
    return l.hDoor[(bz - l.z0) * REGION_TILES + (bx - l.x0)] !== 0;
  }

  /**
   * Is there a wall stub inside a room on this edge? (Same edge addressing as doorAt.)
   * @param {number} bx @param {number} bz @param {boolean} vertical
   */
  wallAt(bx, bz, vertical) {
    const rx = Math.floor((vertical ? bx - 1 : bx) / REGION_TILES);
    const rz = Math.floor((vertical ? bz : bz - 1) / REGION_TILES);
    const l = this.layout(rx, rz);
    const lx = bx - l.x0;
    const lz = bz - l.z0;
    if (vertical) return lx >= 0 && lx <= REGION_TILES && l.vWall[lz * (REGION_TILES + 1) + lx] !== 0;
    return lz >= 0 && lz <= REGION_TILES && l.hWall[lz * REGION_TILES + lx] !== 0;
  }

  /**
   * Diagonal walls touching a rectangle (absolute metres).
   * @param {number} x0 @param {number} z0 @param {number} x1 @param {number} z1
   * @param {any[]} out
   */
  segmentsIn(x0, z0, x1, z1, out) {
    out.length = 0;
    const RM = REGION_TILES * TILE;
    for (let rz = Math.floor(z0 / RM); rz <= Math.floor((z1 - 1e-6) / RM); rz++) {
      for (let rx = Math.floor(x0 / RM); rx <= Math.floor((x1 - 1e-6) / RM); rx++) {
        for (const sg of this.layout(rx, rz).segs) {
          if (Math.max(sg.ax, sg.bx) < x0 || Math.min(sg.ax, sg.bx) > x1 || Math.max(sg.az, sg.bz) < z0 || Math.min(sg.az, sg.bz) > z1) continue;
          out.push(sg);
        }
      }
    }
    return out;
  }

  /**
   * A pool complex and/or a hotel wing, well inside the region, clear of halls, the spawn and
   * everything the objective plan needs.
   * @param {Region} r
   */
  _buildZones(r) {
    // The Async Foundation base is a zone the plan put here.
    const pb = this.plan && this.plan.base;
    if (pb && pb.rx === r.rx && pb.rz === r.rz) {
      r.zones.push({ id: this._hallId(r, 59), kind: 'base', x0: pb.x0, z0: pb.z0, x1: pb.x1, z1: pb.z1, ceiling: pb.ceiling });
    }
    if (ORDER[r.biome] === 'mega' || (r.rx === this.spawnRx && r.rz === this.spawnRz)) return;
    const rng = mulberry32(hash3(this.seed, r.rx, r.rz, SALT.ZONES));
    const m = Math.ceil(Z.regionMargin / TILE);
    const bx0 = r.rx * REGION_TILES + m;
    const bz0 = r.rz * REGION_TILES + m;
    const span = REGION_TILES - m * 2;
    const sep = Math.ceil(Z.separation / TILE);
    const clash = (a, b) => a.x0 - sep < b.x1 && b.x0 - sep < a.x1 && a.z0 - sep < b.z1 && b.z0 - sep < a.z1;
    for (const kind of /** @type {Array<'pool'|'hotel'>} */ (['pool', 'hotel'])) {
      if (rng() >= (kind === 'pool' ? Z.poolChance : Z.hotelChance)) continue;
      const size = kind === 'pool' ? Z.poolSize : Z.hotelSize;
      for (let attempt = 0; attempt < 10; attempt++) {
        const w = Math.round((size[0] + rng() * (size[1] - size[0])) / TILE);
        const h = Math.round((size[0] + rng() * (size[1] - size[0])) / TILE);
        if (w > span || h > span) continue;
        const x0 = bx0 + Math.floor(rng() * (span - w + 1));
        const z0 = bz0 + Math.floor(rng() * (span - h + 1));
        const rect = { x0, z0, x1: x0 + w, z1: z0 + h };
        if (r.halls.some((o) => clash(rect, o)) || r.zones.some((o) => clash(rect, o))) continue;
        if (pb && pb.rx === r.rx && pb.rz === r.rz && clash(rect, { x0: pb.facility.x0, z0: pb.facility.z0, x1: pb.facility.x1, z1: pb.z1 })) continue;
        if (this._spawnNear(rect) || this._nearPlan(rect)) continue;
        const ceiling = kind === 'pool' ? Z.pool.ceiling[0] + rng() * (Z.pool.ceiling[1] - Z.pool.ceiling[0]) : Z.hotel.ceiling;
        r.zones.push({ id: this._hallId(r, 60 + r.zones.length), kind, ...rect, ceiling });
        break;
      }
    }
  }

  /** Would this rectangle cover (or crowd) a page or the exit? */
  _nearPlan(rect) {
    const p = this.plan;
    if (!p) return false;
    const c = Z.planClearance;
    const near = (tx, tz) => tx >= rect.x0 - c && tx < rect.x1 + c && tz >= rect.z0 - c && tz < rect.z1 + c;
    if (p.notes.some((n) => near(n.tx, n.tz))) return true;
    return !!p.exit && near(p.exit.tx, p.exit.tz);
  }

  /**
   * The zone containing a tile, if any.
   * @param {number} tx @param {number} tz
   * @returns {Zone|null}
   */
  zoneAt(tx, tz) {
    const r = this.region(Math.floor(tx / REGION_TILES), Math.floor(tz / REGION_TILES));
    const zones = r.zones;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (tx >= z.x0 && tx < z.x1 && tz >= z.z0 && tz < z.z1) return z;
    }
    return null;
  }

  /**
   * Hotel wing: corridor rows and cross corridors; everything else is a sealed room.
   * @param {Zone} zone @param {number} tx @param {number} tz
   */
  hotelRoom(zone, tx, tz) {
    const H = Z.hotel;
    return (tz - zone.z0) % H.rowEvery !== 2 && (tx - zone.x0) % H.colEvery !== 4;
  }

  /** @param {Region} r */
  _buildHalls(r) {
    const H = CONFIG.halls;
    const forced = this.plan ? this.plan.forcedHalls.get(WorldPlan.regionKey(r.rx, r.rz)) : null;
    let id = 0;
    const rng = mulberry32(hash3(this.seed, r.rx, r.rz, SALT.HALLS));
    if (forced) {
      for (const f of forced) {
        const fk = /** @type {any} */ (f);
        r.halls.push({ id: this._hallId(r, id++), x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1, ceiling: f.ceiling, forced: true, tag: f.tag, kind: fk.kind || 'hall', variant: fk.variant || 0, landmarks: [] });
      }
    }
    if (ORDER[r.biome] === 'mega') {
      const count = H.perRegion[0] + Math.floor(rng() * (H.perRegion[1] - H.perRegion[0] + 1));
      const box = WorldPlan.regionInterior(r.rx, r.rz);
      const sep = Math.ceil(H.separation / TILE);
      for (let n = 0; n < count; n++) {
        for (let attempt = 0; attempt < 10; attempt++) {
          const w = Math.round((H.size[0] + rng() * (H.size[1] - H.size[0])) / TILE);
          const h = Math.round((H.size[0] + rng() * (H.size[1] - H.size[0])) / TILE);
          const aw = box.x1 - box.x0 - w;
          const ah = box.z1 - box.z0 - h;
          if (aw < 0 || ah < 0) continue;
          const x0 = box.x0 + Math.floor(rng() * (aw + 1));
          const z0 = box.z0 + Math.floor(rng() * (ah + 1));
          const cand = { x0, z0, x1: x0 + w, z1: z0 + h };
          if (r.halls.some((o) => cand.x0 - sep < o.x1 && o.x0 - sep < cand.x1 && cand.z0 - sep < o.z1 && o.z0 - sep < cand.z1)) continue;
          if (this._spawnNear(cand)) continue;
          const ceiling = H.ceiling[0] + rng() * (H.ceiling[1] - H.ceiling[0]);
          r.halls.push({ id: this._hallId(r, id++), ...cand, ceiling, forced: false, tag: 'random', kind: 'hall', variant: 0, landmarks: [] });
          break;
        }
      }
    }
    // A random hall may turn out to be a courtyard or a dreamscape (its own hash stream, so the
    // halls themselves are unchanged). Plan halls stay plain: the objective lives in them.
    for (const hall of r.halls) {
      if (hall.forced) continue;
      const roll = hashFloat(this.seed, hall.x0, hall.z0, SALT.HALL_KIND);
      const K = Z.hallKinds;
      hall.kind = roll < K.hall ? 'hall' : roll < K.hall + K.courtyard ? 'courtyard' : 'dream';
      hall.variant = hash3(this.seed, hall.x0, hall.z0, SALT.HALL_KIND + 1) % 3;
    }
    for (const hall of r.halls) this._hallLandmarks(hall);
  }

  /** @param {Region} r @param {number} i */
  _hallId(r, i) {
    return (hash3(this.seed, r.rx, r.rz, 900 + i) & 0x3fffffff) | 1;
  }

  /** @param {{x0:number,z0:number,x1:number,z1:number}} rect */
  _spawnNear(rect) {
    const [sx, sz] = CONFIG.world.spawnTile;
    const m = 16;
    return sx >= rect.x0 - m && sx < rect.x1 + m && sz >= rect.z0 - m && sz < rect.z1 + m;
  }

  /**
   * Landmarks inside a hall: things you can see from 200 m away and navigate by.
   * @param {Hall} hall
   */
  _hallLandmarks(hall) {
    const L = CONFIG.landmarks;
    const rng = mulberry32(hash3(this.seed, hall.x0, hall.z0, SALT.HALL_LANDMARK));
    const count = L.perHall[0] + Math.floor(rng() * (L.perHall[1] - L.perHall[0] + 1));
    const w = hall.x1 - hall.x0;
    const h = hall.z1 - hall.z0;
    // Plan notes inside this hall get their chair first.
    if (this.plan) {
      for (const n of this.plan.notes) {
        if (n.inHall && n.tx >= hall.x0 && n.tx < hall.x1 && n.tz >= hall.z0 && n.tz < hall.z1) {
          hall.landmarks.push({ type: LANDMARK.LONE_CHAIR, tx: n.tx, tz: n.tz, axis: 0 });
        }
      }
    }
    // Courtyards and dreamscapes have their own things in them.
    if (hall.kind !== 'hall') return;
    for (let i = 0; i < count; i++) {
      const type = Number(weightedPick({
        [LANDMARK.BLUE_PANEL]: L.weights.bluePanel,
        [LANDMARK.LONE_CHAIR]: L.weights.loneChair,
        [LANDMARK.RED_DOOR]: L.weights.redDoor,
        [LANDMARK.LIGHT_COLUMN]: L.weights.lightColumn,
      }, rng()));
      let tx = hall.x0 + 8 + Math.floor(rng() * Math.max(1, w - 16));
      let tz = hall.z0 + 8 + Math.floor(rng() * Math.max(1, h - 16));
      let axis = rng() < 0.5 ? 0 : 1;
      if (type === LANDMARK.RED_DOOR) {
        // On the perimeter wall: record the inside tile adjacent to it and which side.
        const side = Math.floor(rng() * 4);
        if (side === 0) tz = hall.z0;
        else if (side === 1) tx = hall.x1 - 1;
        else if (side === 2) tz = hall.z1 - 1;
        else tx = hall.x0;
        axis = side;
        // (A door that lands on the same spot wins: the chunk only hangs this on a wall.)
        if (this._isExitTile(tx, tz)) continue;
      }
      hall.landmarks.push({ type, tx, tz, axis });
    }
  }

  _isExitTile(tx, tz) {
    const e = this.plan && this.plan.exit;
    return !!e && Math.abs(e.tx - tx) + Math.abs(e.tz - tz) <= 2;
  }

  // ------------------------------------------------------------------------------------------
  // Per-tile world functions
  // ------------------------------------------------------------------------------------------

  /**
   * Blended biome parameters at a tile. Weights smoothstep over the 32 m border band.
   * @param {number} tx @param {number} tz
   * @param {TileParams} out
   * @returns {TileParams}
   */
  params(tx, tz, out) {
    const rx = Math.floor(tx / REGION_TILES);
    const rz = Math.floor(tz / REGION_TILES);
    const u = tx - rx * REGION_TILES + 0.5;
    const v = tz - rz * REGION_TILES + 0.5;
    let nx = rx;
    let wx = 0;
    if (u < BAND) { nx = rx - 1; wx = 0.5 * smooth(1 - u / BAND); }
    else if (u > REGION_TILES - BAND) { nx = rx + 1; wx = 0.5 * smooth(1 - (REGION_TILES - u) / BAND); }
    let nz = rz;
    let wz = 0;
    if (v < BAND) { nz = rz - 1; wz = 0.5 * smooth(1 - v / BAND); }
    else if (v > REGION_TILES - BAND) { nz = rz + 1; wz = 0.5 * smooth(1 - (REGION_TILES - v) / BAND); }

    out.openness = 0;
    out.pillarProb = 0;
    out.roomPillarProb = 0;
    out.ceiling = 0;
    out.deadRate = 0;
    const bw = out.biomeWeights;
    bw.fill(0);
    this._accum(rx, rz, (1 - wx) * (1 - wz), out);
    if (wx > 0) this._accum(nx, rz, wx * (1 - wz), out);
    if (wz > 0) this._accum(rx, nz, (1 - wx) * wz, out);
    if (wx > 0 && wz > 0) this._accum(nx, nz, wx * wz, out);
    let best = 0;
    for (let i = 1; i < bw.length; i++) if (bw[i] > bw[best]) best = i;
    out.biome = best;
    out.lightPattern = LIGHT_PATTERN[best];
    out.lightSpacing = TYPES[best].lightSpacing;
    const base = CONFIG.world.baseCeiling;
    const step = CONFIG.world.ceilingStep;
    out.ceiling = base + Math.round((out.ceiling - base) / step) * step;
    return out;
  }

  /** @param {number} rx @param {number} rz @param {number} w @param {TileParams} out */
  _accum(rx, rz, w, out) {
    if (w <= 0) return;
    const r = this.region(rx, rz);
    const t = TYPES[r.biome];
    out.openness += t.openness * w;
    out.pillarProb += t.pillarProb * w;
    out.roomPillarProb += t.roomPillarProb * w;
    out.ceiling += r.ceiling * w;
    out.deadRate += t.deadRate * w;
    out.biomeWeights[r.biome] += w;
  }

  /**
   * The hall containing a tile, if any.
   * @param {number} tx @param {number} tz
   * @returns {Hall|null}
   */
  hallAt(tx, tz) {
    const r = this.region(Math.floor(tx / REGION_TILES), Math.floor(tz / REGION_TILES));
    const halls = r.halls;
    for (let i = 0; i < halls.length; i++) {
      const h = halls[i];
      if (tx >= h.x0 && tx < h.x1 && tz >= h.z0 && tz < h.z1) return h;
    }
    return null;
  }

  /**
   * Is the perimeter edge on `side` of hall tile (tx,tz) a doorway? One doorway per
   * ~22 m segment, at a hashed offset. Pure function, so both chunks agree.
   * @param {Hall} hall @param {number} tx @param {number} tz @param {number} side 0=N 1=E 2=S 3=W
   * @returns {boolean}
   */
  hallDoorwayAt(hall, tx, tz, side) {
    if (tx < hall.x0 || tz < hall.z0 || tx >= hall.x1 || tz >= hall.z1) return false;
    if (side === 0) return this.doorAt(tx, tz, false);
    if (side === 2) return this.doorAt(tx, tz + 1, false);
    if (side === 3) return this.doorAt(tx, tz, true);
    return this.doorAt(tx + 1, tz, true);
  }

  /**
   * Everything the chunk generator needs about one tile.
   * @param {number} tx @param {number} tz
   * @param {TileInfo} out
   * @returns {TileInfo}
   */
  tileInfo(tx, tz, out) {
    this.params(tx, tz, out.params);
    const rx = Math.floor(tx / REGION_TILES);
    const rz = Math.floor(tz / REGION_TILES);
    const lay = this.layout(rx, rz);
    const t = (tz - lay.z0) * REGION_TILES + (tx - lay.x0);
    const o = lay.occ[t];
    const area = o < 0 ? null : lay.areas[o];
    out.area = area;
    out.areaKey = o < 0 ? -1 : chunkKey(rx, rz) * 8192 + o;
    out.lflags = lay.flags[t];
    out.floorA = lay.fa[t];
    out.floorB = lay.fb[t];
    out.ramp = lay.ramp[t];
    const hall = area && area.kind === AK.HALL ? area.hall : null;
    out.hall = hall;
    out.zone = area && (area.kind === AK.POOL || area.kind === AK.HOTEL || area.kind === AK.BASE || area.kind === AK.FACILITY) ? area.zone : null;
    out.zoneKind = ZONE.NONE;
    out.variant = 0;
    out.hotelRoom = false;
    out.floorStyle = FLOOR_STYLE.CARPET;
    out.ceilStyle = CEIL_STYLE.TILE;
    out.wallStyle = WALL_STYLE.PAPER;
    let ceil = lay.ceil[t];
    let biome = out.params.biome;
    if (hall) {
      biome = BIOME_INDEX.mega;
      if (hall.kind === 'courtyard') this._courtyard(hall, tx, tz, out);
      else if (hall.kind === 'dream') this._dream(hall, tx, tz, out);
    } else if (area && area.style === WALL_STYLE.WHITE) {
      // The white room: plaster walls, a plank floor.
      out.wallStyle = WALL_STYLE.WHITE;
      out.floorStyle = FLOOR_STYLE.WOOD;
    } else if (out.zone) {
      const z = out.zone;
      const p = out.params;
      if (z.kind === 'pool') {
        const P = Z.pool;
        out.zoneKind = ZONE.POOL;
        p.openness = P.openness;
        p.pillarProb = P.pillarProb;
        p.roomPillarProb = P.roomPillarProb;
        p.deadRate = P.deadRate;
        p.lightPattern = 1;
        p.lightSpacing = 2;
        out.floorStyle = FLOOR_STYLE.POOL;
        out.ceilStyle = CEIL_STYLE.POOL;
        out.wallStyle = WALL_STYLE.POOL;
      } else if (z.kind === 'base') {
        // The Async Foundation base: grey tiles, grey-green blockwork, a clean suspended ceiling,
        // every light working.
        out.zoneKind = ZONE.BASE;
        p.deadRate = 0;
        p.pillarProb = 0;
        p.roomPillarProb = 0;
        out.floorStyle = FLOOR_STYLE.TILE;
        out.ceilStyle = CEIL_STYLE.GRID;
        out.wallStyle = WALL_STYLE.BASE;
      } else if (z.kind === 'facility') {
        // The Async Foundation's building: every light working, each kind of room its own finish.
        out.zoneKind = ZONE.FACILITY;
        p.deadRate = 0;
        p.pillarProb = 0;
        p.roomPillarProb = 0;
        const k = area && area.fac ? area.fac.kind : 'corridor';
        out.wallStyle = area ? area.style : WALL_STYLE.FACILITY;
        out.floorStyle = k === 'storage' ? FLOOR_STYLE.CONCRETE : k === 'office' || k === 'control' || k === 'archive' || k === 'break' ? FLOOR_STYLE.TILE : FLOOR_STYLE.TERRAZZO;
        out.ceilStyle = k === 'corridor' || k === 'lobby' ? CEIL_STYLE.SLAB : k === 'storage' ? CEIL_STYLE.BASE : CEIL_STYLE.GRID;
      } else {
        out.zoneKind = ZONE.HOTEL;
        out.hotelRoom = (out.lflags & LT.SEALED) !== 0;
        p.deadRate = Z.hotel.deadRate;
        out.floorStyle = FLOOR_STYLE.HOTEL;
        out.ceilStyle = CEIL_STYLE.HOTEL;
        out.wallStyle = WALL_STYLE.HOTEL;
      }
    }
    out.ceil = ceil;
    out.biome = biome;
    return out;
  }

  /** Courtyard: lawns criss-crossed by concrete paths, facades all round, darkness above. */
  _courtyard(hall, tx, tz, out) {
    out.zoneKind = ZONE.COURTYARD;
    const rx = tx - hall.x0;
    const rz = tz - hall.z0;
    const every = Z.courtyard.pathEvery;
    const rim = rx < 2 || rz < 2 || rx >= hall.x1 - hall.x0 - 2 || rz >= hall.z1 - hall.z0 - 2;
    out.floorStyle = rim || rx % every === 0 || rz % every === 0 ? FLOOR_STYLE.CONCRETE : FLOOR_STYLE.GRASS;
    out.ceilStyle = CEIL_STYLE.DARK;
    out.wallStyle = WALL_STYLE.FACADE;
  }

  /** Dreamscape: sky above and all round; grass, streets or a mirror lake underfoot. */
  _dream(hall, tx, tz, out) {
    out.zoneKind = ZONE.DREAM;
    out.variant = hall.variant;
    out.ceilStyle = CEIL_STYLE.SKY0 + hall.variant;
    out.wallStyle = WALL_STYLE.SKY0 + hall.variant;
    out.floorStyle = FLOOR_STYLE.GRASS;
    const rx = tx - hall.x0;
    const rz = tz - hall.z0;
    if (hall.variant === 1) {
      // Suburbs: a street every six tiles (houses sit on the rows between).
      const m = rz % 6;
      if (m === 4) out.floorStyle = FLOOR_STYLE.ROAD;
      else if (m === 5) out.floorStyle = FLOOR_STYLE.ROAD_B;
    } else if (hall.variant === 2) {
      // Hills: a still lake in the middle that mirrors the sky.
      const w = hall.x1 - hall.x0;
      const h = hall.z1 - hall.z0;
      const u = (rx + 0.5 - w / 2) / (w * 0.3);
      const v = (rz + 0.5 - h / 2) / (h * 0.24);
      if (u * u + v * v < 1) out.floorStyle = FLOOR_STYLE.MIRROR;
    }
  }

  /**
   * Biome name at an absolute tile, including overlays (for the debug overlay and LOD radius).
   * @param {number} tx @param {number} tz
   * @returns {string}
   */
  biomeName(tx, tz) {
    const info = this.tileInfo(tx, tz, this._scratchInfo || (this._scratchInfo = new TileInfo()));
    return ORDER[info.biome];
  }

  /**
   * Nearest hall to a tile, searching regions outward (used by the Small Door anomaly).
   * @param {number} tx @param {number} tz @param {number} radiusRegions
   * @returns {Hall|null}
   */
  nearestHall(tx, tz, radiusRegions) {
    const rx0 = Math.floor(tx / REGION_TILES);
    const rz0 = Math.floor(tz / REGION_TILES);
    let best = null;
    let bestD = Infinity;
    for (let dz = -radiusRegions; dz <= radiusRegions; dz++) {
      for (let dx = -radiusRegions; dx <= radiusRegions; dx++) {
        const r = this.region(rx0 + dx, rz0 + dz);
        for (const h of r.halls) {
          if (h.tag === 'exit') continue;
          const cx = (h.x0 + h.x1) / 2;
          const cz = (h.z0 + h.z1) / 2;
          const d = Math.hypot(cx - tx, cz - tz);
          if (d < bestD) { bestD = d; best = h; }
        }
      }
    }
    return best;
  }
}

/** Blended biome parameters for one tile (reusable scratch object). */
export class TileParams {
  constructor() {
    this.openness = 0;
    this.pillarProb = 0;
    this.roomPillarProb = 0;
    this.ceiling = CONFIG.world.baseCeiling;
    this.deadRate = 0;
    this.biome = 0;
    this.lightPattern = 0;
    this.lightSpacing = 2;
    this.biomeWeights = new Float32Array(ORDER.length);
  }
}

/** Full tile description (reusable scratch object). */
export class TileInfo {
  constructor() {
    this.params = new TileParams();
    this.floorA = 0;
    this.floorB = 0;
    this.ramp = 0;
    /** Layout area owning this tile (null = solid) and a key unique across regions. */
    /** @type {import('./Layout.js').Area|null} */
    this.area = null;
    this.areaKey = -1;
    /** Layout tile flags (LT). */
    this.lflags = 0;
    /** @type {Hall|null} */
    this.hall = null;
    /** @type {Zone|null} */
    this.zone = null;
    /** ZONE of this tile (halls that are courtyards / dreamscapes included). */
    this.zoneKind = 0;
    /** Dreamscape variant (0 meadow, 1 suburbs, 2 hills). */
    this.variant = 0;
    /** A sealed hotel room (buried: never walkable). */
    this.hotelRoom = false;
    this.floorStyle = 0;
    this.ceilStyle = 0;
    this.wallStyle = 0;
    this.ceil = CONFIG.world.baseCeiling;
    this.biome = 0;
  }
}

export { ORDER as BIOME_ORDER, TYPES as BIOME_TYPES };
