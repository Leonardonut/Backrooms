import { CHUNK_TILES, CONFIG, REGION_TILES, TILE } from '../config.js';
import { hash3, hashFloat, mulberry32, weightedPick } from '../core/rng.js';
import {
  ANOMALY, EDGE, EDGE_FLAG, LANDMARK, LIGHT, PROP, RAMP, TILE_FLAG, ZONE, chunkKey, hIndex, vIndex,
} from './ChunkData.js';
import { TileInfo } from './RegionGenerator.js';
import { LT } from './Layout.js';
import { FACING_YAW, applyAnomaly, pickAnomaly } from './RoomTemplates.js';
import { placeFurniture } from './FurnitureLayout.js';

const N = CHUNK_TILES;
const RW = N + 2;
const EPS = CONFIG.world.floorEpsilon;
const G = CONFIG.gen;

const SALT = Object.freeze({
  CHUNK: 21, LIGHT: 26, STAIN: 27, PILLAR: 28, BATTERY: 29, LANDMARK: 30, ANOMALY: 31, STAIN2: 34,
});
const CHUNK_M = N * TILE;
const RAIL = CONFIG.layout.railHeight;
/** Layout flags that make a tile unusable for standing things on. */
const UNUSABLE = LT.VOID | LT.HOLE | LT.DEAD | LT.SEALED;

/** Directions: 0=N 1=E 2=S 3=W. */
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];

/**
 * Turns one chunk of a region layout (see Layout.js) into chunk data.
 *
 * Pipeline (each phase can yield so a slow chunk spreads over frames):
 *  1. sample the layout for the chunk plus a 1-tile ring (areas, floors, ceilings, flags)
 *  2. resolve every edge: walls between areas unless there's a door, drops where floors
 *     differ inside an area (pits, platforms, beside stairs), wall stubs
 *  3. anomaly rooms and structural landmarks
 *  4. render pieces, diagonal walls, pillars, lights, props, furniture, battery
 *
 * The layout is planned per region as a whole, so both chunks sharing a border compute
 * identical edges without talking to each other, and connectivity is guaranteed there.
 */
export class ChunkGenerator {
  /**
   * @param {import('./RegionGenerator.js').RegionGenerator} regions
   * @param {import('./WorldPlan.js').WorldPlan|null} [plan]
   */
  constructor(regions, plan = null) {
    this.regions = regions;
    this.seed = regions.seed;
    this.plan = plan;
    /** @type {TileInfo[]} */
    this.ring = [];
    for (let i = 0; i < RW * RW; i++) this.ring.push(new TileInfo());
    this._sa = new Float32Array(2);
    this._sb = new Float32Array(2);
    this._flags = 0;
    /** @type {any[]} */
    this._segs = [];
    this.cx = 0;
    this.cz = 0;
    /** Landmark request for the current chunk. */
    this._lm = { type: 0, tx: 0, tz: 0, axis: 0 };
  }

  /**
   * Tile info in the sampled ring; lx/lz ∈ [-1, N].
   * @param {number} lx @param {number} lz
   * @returns {TileInfo}
   */
  inf(lx, lz) {
    return this.ring[(lz + 1) * RW + (lx + 1)];
  }

  /**
   * Generate synchronously (tests, warm-up).
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {number} cx @param {number} cz
   */
  generate(d, cx, cz) {
    const it = this.steps(d, cx, cz);
    while (!it.next().done);
    return d;
  }

  /**
   * Resumable generation. Callers must run one chunk to completion before starting another
   * (the generator owns shared scratch buffers).
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {number} cx @param {number} cz
   */
  *steps(d, cx, cz) {
    d.reset(cx, cz);
    this.cx = cx;
    this.cz = cz;
    const X0 = cx * N;
    const Z0 = cz * N;
    const regions = this.regions;

    // 1. World sampling ------------------------------------------------------------------
    for (let lz = -1; lz <= N; lz++) {
      for (let lx = -1; lx <= N; lx++) regions.tileInfo(X0 + lx, Z0 + lz, this.inf(lx, lz));
    }
    for (let lz = 0; lz < N; lz++) {
      for (let lx = 0; lx < N; lx++) {
        const t = lz * N + lx;
        const info = this.inf(lx, lz);
        d.floorA[t] = info.floorA;
        d.floorB[t] = info.floorB;
        d.ramp[t] = info.ramp;
        d.ceil[t] = info.ceil;
        d.biome[t] = info.biome;
        const lf = info.lflags;
        let f = 0;
        if (info.hall) f |= TILE_FLAG.HALL;
        if (info.ramp !== RAMP.NONE) f |= TILE_FLAG.RAMP;
        if (lf & LT.VOID) f |= TILE_FLAG.VOID | TILE_FLAG.NO_SPAWN;
        if (lf & LT.HOLE) f |= TILE_FLAG.HOLE | TILE_FLAG.NO_SPAWN;
        if (lf & LT.CRAWL) f |= TILE_FLAG.CRAWL | TILE_FLAG.NO_SPAWN;
        if (lf & (LT.CUT | LT.DEAD)) f |= TILE_FLAG.CUT;
        if (lf & LT.SLOPE) f |= TILE_FLAG.SLOPE;
        if (lf & (LT.SEALED | LT.DEAD)) f |= TILE_FLAG.NO_SPAWN;
        d.flags[t] = f;
        d.zone[t] = info.zoneKind;
        d.floorStyle[t] = info.floorStyle;
        d.ceilStyle[t] = info.ceilStyle;
        d.areaOf[t] = info.area ? info.area.i : -1;
        // Solid ground, sealed hotel rooms and whatever is behind a diagonal wall: buried.
        if (lf & (LT.VOID | LT.SEALED | LT.DEAD | LT.PROP)) d.block(t);
      }
    }
    yield;

    const chunkSeed = hash3(this.seed, cx, cz, SALT.CHUNK);
    const rng = mulberry32(chunkSeed);
    const center = this.inf(N >> 1, N >> 1);

    // 2. Edges -------------------------------------------------------------------------------
    for (let z = 0; z <= N; z++) {
      for (let x = 0; x < N; x++) this._setH(d, x, z, this._edge(this.inf(x, z - 1), this.inf(x, z), false, X0 + x, Z0 + z));
    }
    for (let z = 0; z < N; z++) {
      for (let x = 0; x <= N; x++) this._setV(d, x, z, this._edge(this.inf(x - 1, z), this.inf(x, z), true, X0 + x, Z0 + z));
    }
    yield;

    // 3. Anomalies and structural landmarks ------------------------------------------------
    const lm = this._chooseLandmark(d, rng);
    const nearSpawn = this._nearSpawn(X0, Z0);
    const protectedChunk = this.plan ? this.plan.isProtectedChunk(cx, cz) : false;
    if (!lm && !nearSpawn && !protectedChunk && !center.hall && !center.zone && center.area &&
      hashFloat(this.seed, cx, cz, SALT.ANOMALY) < CONFIG.anomalies.chancePerChunk) {
      const type = pickAnomaly(hashFloat(this.seed, cx, cz, SALT.ANOMALY + 1));
      applyAnomaly(this, d, type, rng);
    }
    if (lm && lm.type === LANDMARK.RED_DOOR) this._placeRedDoor(d, lm);
    this._hallRedDoors(d);
    yield;

    // 4. Pieces, diagonal walls, pillars, lights, props, battery -----------------------------------
    this._pieces(d);
    this._segments(d);
    this._pillars(d);
    this._lights(d, lm);
    this._props(d, lm, rng);
    placeFurniture(this, d);
    this._battery(d);
    this._stains(d);
    this._bounds(d);
  }

  // ------------------------------------------------------------------------------------------
  // Edge helpers
  // ------------------------------------------------------------------------------------------

  /** Set a horizontal edge from the last `_flags`. */
  _setH(d, x, z, type) {
    const i = hIndex(x, z);
    d.hEdge[i] = type;
    d.hFlags[i] = this._flags;
  }

  _setV(d, x, z, type) {
    const i = vIndex(x, z);
    d.vEdge[i] = type;
    d.vFlags[i] = this._flags;
  }

  /**
   * Set the edge on one side of a local tile (used by room templates).
   * @param {import('./ChunkData.js').ChunkData} d
   */
  setSide(d, x, z, side, type, flags) {
    if (side === 0) { d.hEdge[hIndex(x, z)] = type; d.hFlags[hIndex(x, z)] = flags; }
    else if (side === 2) { d.hEdge[hIndex(x, z + 1)] = type; d.hFlags[hIndex(x, z + 1)] = flags; }
    else if (side === 3) { d.vEdge[vIndex(x, z)] = type; d.vFlags[vIndex(x, z)] = flags; }
    else { d.vEdge[vIndex(x + 1, z)] = type; d.vFlags[vIndex(x + 1, z)] = flags; }
  }

  /** Edge type on one side of a local tile. */
  side(d, x, z, side) {
    if (side === 0) return d.hEdge[hIndex(x, z)];
    if (side === 2) return d.hEdge[hIndex(x, z + 1)];
    if (side === 3) return d.vEdge[vIndex(x, z)];
    return d.vEdge[vIndex(x + 1, z)];
  }

  sideFlags(d, x, z, side) {
    if (side === 0) return d.hFlags[hIndex(x, z)];
    if (side === 2) return d.hFlags[hIndex(x, z + 1)];
    if (side === 3) return d.vFlags[vIndex(x, z)];
    return d.vFlags[vIndex(x + 1, z)];
  }

  /**
   * Do tiles A (west/north) and B (east/south) meet at the same height along their edge?
   * @param {TileInfo} a @param {TileInfo} b @param {boolean} vertical
   */
  _match(a, b, vertical) {
    sideHeights(a, vertical ? 1 : 2, this._sa);
    sideHeights(b, vertical ? 3 : 0, this._sb);
    return Math.abs(this._sa[0] - this._sb[0]) < EPS && Math.abs(this._sa[1] - this._sb[1]) < EPS;
  }

  /**
   * The edge between tiles A (west/north) and B (east/south). Different areas meet at a wall
   * unless the layout put a door there; inside an area, floors that don't meet make a drop
   * (pits, platforms, the sides of stairs) and wall stubs stand where the layout put them.
   * Sets `_flags`.
   * @param {TileInfo} a @param {TileInfo} b @param {boolean} vertical
   * @param {number} bx @param {number} bz absolute edge coordinates (see RegionGenerator.doorAt)
   */
  _edge(a, b, vertical, bx, bz) {
    this._flags = 0;
    if ((a.lflags | b.lflags) & LT.VOID) return EDGE.WALL;
    if (a.areaKey !== b.areaKey) {
      if (!this.regions.doorAt(bx, bz, vertical)) return EDGE.WALL;
      this._flags = EDGE_FLAG.DOORWAY | EDGE_FLAG.PROTECTED;
      return this._match(a, b, vertical) ? EDGE.OPEN : EDGE.DROP;
    }
    this._flags = EDGE_FLAG.PROTECTED;
    if (this.regions.wallAt(bx, bz, vertical)) return EDGE.WALL;
    if (!this._match(a, b, vertical)) return EDGE.DROP;
    // Hotel: corridor to corridor and room to room are open; a corridor meets a room at a wall
    // (with a door on it).
    if (a.zone && a.zone.kind === 'hotel' && a.hotelRoom !== b.hotelRoom) return EDGE.WALL;
    return EDGE.OPEN;
  }

  // ------------------------------------------------------------------------------------------
  // Landmarks
  // ------------------------------------------------------------------------------------------

  _nearSpawn(X0, Z0) {
    const [sx, sz] = CONFIG.world.spawnTile;
    const m = CONFIG.anomalies.minSpawnDistanceTiles;
    return sx >= X0 - m && sx < X0 + N + m && sz >= Z0 - m && sz < Z0 + N + m;
  }

  /**
   * Forced (plan) or random landmark for a non-hall chunk.
   * @returns {{type: number, tx: number, tz: number, axis: number} | null}
   */
  _chooseLandmark(d, rng) {
    const lm = this._lm;
    const forced = this.plan ? this.plan.forcedLandmarks.get(chunkKey(this.cx, this.cz)) : null;
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    if (forced) {
      lm.type = forced.type;
      lm.tx = Math.max(X0 + 1, Math.min(X0 + N - 2, forced.tx));
      lm.tz = Math.max(Z0 + 1, Math.min(Z0 + N - 2, forced.tz));
      lm.axis = hash3(this.seed, this.cx, this.cz, SALT.LANDMARK + 1) & 1;
    } else {
      if (this._nearSpawn(X0, Z0)) return null;
      if (hashFloat(this.seed, this.cx, this.cz, SALT.LANDMARK) >= CONFIG.landmarks.chancePerChunk) return null;
      const L = CONFIG.landmarks.weights;
      lm.type = Number(weightedPick({
        [LANDMARK.BLUE_PANEL]: L.bluePanel,
        [LANDMARK.LONE_CHAIR]: L.loneChair,
        [LANDMARK.RED_DOOR]: L.redDoor,
        [LANDMARK.LIGHT_COLUMN]: L.lightColumn,
      }, rng()));
      lm.tx = X0 + 2 + Math.floor(rng() * (N - 4));
      lm.tz = Z0 + 2 + Math.floor(rng() * (N - 4));
      lm.axis = rng() < 0.5 ? 0 : 1;
    }
    const info = this.inf(lm.tx - X0, lm.tz - Z0);
    // Random landmarks stay out of themed places (they have their own things in them), and
    // need somewhere ordinary to stand.
    if (!forced && (info.zone || info.zoneKind)) return null;
    if (!forced && (!info.area || info.lflags & (UNUSABLE | LT.CRAWL | LT.CUT) || info.ramp !== RAMP.NONE)) return null;
    // Inside a hall there are no walls to hang a door on: use the chair instead.
    if (info.hall && lm.type === LANDMARK.RED_DOOR) lm.type = LANDMARK.LONE_CHAIR;
    d.landmark = lm.type;
    d.landmarkTile = (lm.tz - Z0) * N + (lm.tx - X0);
    return lm;
  }

  /**
   * A bright red door that doesn't open, on the wall nearest the landmark spot. If the area is
   * open, a lone free-standing wall is raised to carry it (even creepier).
   */
  _placeRedDoor(d, lm) {
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    const lx = lm.tx - X0;
    const lz = lm.tz - Z0;
    let best = -1;
    let bestSide = 0;
    let bestX = 0;
    let bestZ = 0;
    for (let r = 0; r <= 3 && best < 0; r++) {
      for (let z = Math.max(0, lz - r); z <= Math.min(N - 1, lz + r) && best < 0; z++) {
        for (let x = Math.max(0, lx - r); x <= Math.min(N - 1, lx + r) && best < 0; x++) {
          const t = this.inf(x, z);
          if (t.ramp !== RAMP.NONE || d.flags[z * N + x] & (TILE_FLAG.ANOMALY | TILE_FLAG.VOID | TILE_FLAG.HOLE | TILE_FLAG.CUT) || d.blocked[z * N + x]) continue;
          for (let s = 0; s < 4; s++) {
            if (this.side(d, x, z, s) === EDGE.WALL && !(this.sideFlags(d, x, z, s) & EDGE_FLAG.PROTECTED)) {
              best = z * N + x; bestSide = s; bestX = x; bestZ = z;
              break;
            }
          }
        }
      }
    }
    if (best < 0) {
      // Raise a lone wall on the north side of the landmark tile.
      bestX = lx; bestZ = lz; bestSide = 0; best = lz * N + lx;
      this.setSide(d, lx, lz, 0, EDGE.WALL, EDGE_FLAG.PROTECTED);
    } else {
      // Protect it so the repair pass never knocks the door's wall out.
      this.setSide(d, bestX, bestZ, bestSide, EDGE.WALL, this.sideFlags(d, bestX, bestZ, bestSide) | EDGE_FLAG.PROTECTED);
    }
    const info = this.inf(bestX, bestZ);
    const px = (bestX + 0.5 + DX[bestSide] * 0.5) * TILE - DX[bestSide] * 0.1;
    const pz = (bestZ + 0.5 + DZ[bestSide] * 0.5) * TILE - DZ[bestSide] * 0.1;
    // Door faces back into the tile it was found from.
    d.addProp(PROP.RED_DOOR, px, info.floorA, pz, FACING_YAW[(bestSide + 2) % 4], 0);
    d.landmarkTile = best;
  }

  /** Red doors hung on hall perimeter walls (hall landmarks inside this chunk). */
  _hallRedDoors(d) {
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    const r = this.regions.region(Math.floor(X0 / REGION_TILES), Math.floor(Z0 / REGION_TILES));
    for (const hall of r.halls) {
      for (const lm of hall.landmarks) {
        if (lm.type !== LANDMARK.RED_DOOR) continue;
        const lx = lm.tx - X0;
        const lz = lm.tz - Z0;
        if (lx < 0 || lx >= N || lz < 0 || lz >= N) continue;
        const side = lm.axis;
        if (this.side(d, lx, lz, side) !== EDGE.WALL) continue;
        const info = this.inf(lx, lz);
        const px = (lx + 0.5 + DX[side] * 0.5) * TILE - DX[side] * 0.1;
        const pz = (lz + 0.5 + DZ[side] * 0.5) * TILE - DZ[side] * 0.1;
        d.addProp(PROP.RED_DOOR, px, info.floorA, pz, FACING_YAW[(side + 2) % 4], 0);
      }
    }
  }

  // ------------------------------------------------------------------------------------------
  // Render pieces
  // ------------------------------------------------------------------------------------------

  /**
   * A doorway only gets a lintel if it actually pierces a wall: at least one collinear
   * neighbour edge is solid. Otherwise (open expanse, pillar forest) the header would float in
   * mid-air. Edges past the end of a border line count as open for both chunks, so the
   * decision stays identical on both sides of a border.
   */
  _dropFloatingLintels(d) {
    for (let z = 0; z <= N; z++) {
      for (let x = 0; x < N; x++) {
        const e = hIndex(x, z);
        if (d.hEdge[e] !== EDGE.OPEN || !(d.hFlags[e] & EDGE_FLAG.DOORWAY)) continue;
        const l = x > 0 ? d.hEdge[hIndex(x - 1, z)] : EDGE.OPEN;
        const r = x < N - 1 ? d.hEdge[hIndex(x + 1, z)] : EDGE.OPEN;
        if (l === EDGE.OPEN && r === EDGE.OPEN) d.hFlags[e] &= ~EDGE_FLAG.DOORWAY;
      }
    }
    for (let z = 0; z < N; z++) {
      for (let x = 0; x <= N; x++) {
        const e = vIndex(x, z);
        if (d.vEdge[e] !== EDGE.OPEN || !(d.vFlags[e] & EDGE_FLAG.DOORWAY)) continue;
        const u = z > 0 ? d.vEdge[vIndex(x, z - 1)] : EDGE.OPEN;
        const b = z < N - 1 ? d.vEdge[vIndex(x, z + 1)] : EDGE.OPEN;
        if (u === EDGE.OPEN && b === EDGE.OPEN) d.vFlags[e] &= ~EDGE_FLAG.DOORWAY;
      }
    }
  }

  /** Compute main and header pieces for every edge (including the far border rows). */
  _pieces(d) {
    this._dropFloatingLintels(d);
    const X0 = this.cx * CHUNK_M;
    const Z0 = this.cz * CHUNK_M;
    this._hideSegs = this.regions.segmentsIn(X0 - 2, Z0 - 2, X0 + CHUNK_M + 2, Z0 + CHUNK_M + 2, this._hideSegs || []);
    for (let z = 0; z <= N; z++) {
      for (let x = 0; x < N; x++) {
        this._piece(d, this.inf(x, z - 1), this.inf(x, z), false, hIndex(x, z), x, z);
      }
    }
    for (let z = 0; z < N; z++) {
      for (let x = 0; x <= N; x++) {
        this._piece(d, this.inf(x - 1, z), this.inf(x, z), true, vIndex(x, z), x, z);
      }
    }
  }

  /**
   * Is the tile edge from (x, z) (chunk tiles) along +X (or +Z if vertical) entirely behind a
   * diagonal wall, as seen from the room, i.e. on the far side from the room with the solid
   * ground at `solidTile`? Only then can it be left out without leaving a hole.
   */
  _edgeHidden(x, z, vertical, sx, sz) {
    const X0 = this.cx * CHUNK_M;
    const Z0 = this.cz * CHUNK_M;
    const e0x = X0 + x * TILE;
    const e0z = Z0 + z * TILE;
    const e1x = e0x + (vertical ? 0 : TILE);
    const e1z = e0z + (vertical ? TILE : 0);
    const vx = X0 + (sx + 0.5) * TILE;
    const vz = Z0 + (sz + 0.5) * TILE;
    for (const sg of this._hideSegs) {
      const dx = sg.bx - sg.ax;
      const dz = sg.bz - sg.az;
      const len = Math.hypot(dx, dz);
      if (len < 0.3) continue;
      const nx = -dz / len;
      const nz = dx / len;
      const sv = (vx - sg.ax) * nx + (vz - sg.az) * nz;
      if (Math.abs(sv) < 0.05) continue;
      const k = sv > 0 ? 1 : -1;
      const s0 = ((e0x - sg.ax) * nx + (e0z - sg.az) * nz) * k;
      const s1 = ((e1x - sg.ax) * nx + (e1z - sg.az) * nz) * k;
      if (s0 < -0.03 || s1 < -0.03) continue;
      const p0 = ((e0x - sg.ax) * dx + (e0z - sg.az) * dz) / len;
      const p1 = ((e1x - sg.ax) * dx + (e1z - sg.az) * dz) / len;
      if (Math.min(p0, p1) < -0.02 || Math.max(p0, p1) > len + 0.02) continue;
      return true;
    }
    return false;
  }

  _piece(d, a, b, vertical, e, x, z) {
    const type = vertical ? d.vEdge[e] : d.hEdge[e];
    const flags = vertical ? d.vFlags[e] : d.hFlags[e];
    // Between two solid tiles there's nothing to draw; nor between solid ground and the part of
    // a room walled off behind a diagonal wall, where that edge is wholly hidden behind it (a
    // stepped wall there would only poke through the diagonal one). An edge any part of which
    // can be seen from the room keeps its wall, or you'd see out through the gap.
    const la = a.lflags;
    const lb = b.lflags;
    const behind = (la & LT.DEAD && lb & LT.VOID) || (lb & LT.DEAD && la & LT.VOID);
    const solidX = la & LT.VOID ? (vertical ? x - 1 : x) : x;
    const solidZ = la & LT.VOID ? (vertical ? z : z - 1) : z;
    if (la & lb & LT.VOID || (behind && this._edgeHidden(x, z, vertical, solidX, solidZ))) {
      if (vertical) { d.vBot[e] = 0; d.vTop[e] = 0; d.vHead0[e] = 0; d.vHead1[e] = 0; }
      else { d.hBot[e] = 0; d.hTop[e] = 0; d.hHead0[e] = 0; d.hHead1[e] = 0; }
      return;
    }
    sideHeights(a, vertical ? 1 : 2, this._sa);
    sideHeights(b, vertical ? 3 : 0, this._sb);
    const fMin = Math.min(this._sa[0], this._sa[1], this._sb[0], this._sb[1]);
    const fMax = Math.max(this._sa[0], this._sa[1], this._sb[0], this._sb[1]);
    const cMin = Math.min(a.ceil, b.ceil);
    const cMax = Math.max(a.ceil, b.ceil);
    let bot = 0;
    let top = 0;
    let h0 = 0;
    let h1 = 0;
    let railY = 0;
    let extra = 0;
    if (type === EDGE.WALL) {
      bot = fMin;
      top = cMax;
    } else if (type === EDGE.DROP) {
      bot = fMin;
      top = fMax;
      if ((a.lflags | b.lflags) & LT.HOLE) {
        // The side of a pit: a sheer drop, no railing.
      } else if (a.ramp !== RAMP.NONE || b.ramp !== RAMP.NONE) {
        // Knee wall alongside stairs.
        top = fMax + RAIL;
      } else {
        extra = EDGE_FLAG.RAIL;
        railY = fMax;
      }
      if (cMax - cMin > 0.01) { h0 = cMin; h1 = cMax; }
    } else if (!(flags & EDGE_FLAG.NARROW)) {
      // A doorway's lintel starts at the lower ceiling (a crawlspace's opening is its height).
      const doorTop = Math.min(fMax + CONFIG.world.doorHeight, cMin);
      if (flags & EDGE_FLAG.DOORWAY && cMax - doorTop >= CONFIG.world.lintelMinGap) { h0 = doorTop; h1 = cMax; }
      else if (cMax - cMin > 0.01) { h0 = cMin; h1 = cMax; }
    }
    // Each face wears the style of the tile it faces.
    const style = a.wallStyle | (b.wallStyle << 4);
    if (vertical) {
      d.vBot[e] = bot; d.vTop[e] = top; d.vHead0[e] = h0; d.vHead1[e] = h1; d.vRailY[e] = railY;
      d.vFlags[e] |= extra;
      d.vStyle[e] = style;
    } else {
      d.hBot[e] = bot; d.hTop[e] = top; d.hHead0[e] = h0; d.hHead1[e] = h1; d.hRailY[e] = railY;
      d.hFlags[e] |= extra;
      d.hStyle[e] = style;
    }
  }

  /** Diagonal walls from the layout, clipped to this chunk (chunk-local metres). */
  _segments(d) {
    const X0 = this.cx * CHUNK_M;
    const Z0 = this.cz * CHUNK_M;
    const segs = this.regions.segmentsIn(X0, Z0, X0 + CHUNK_M, Z0 + CHUNK_M, this._segs);
    for (const sg of segs) {
      // Liang–Barsky against the chunk square.
      const dx = sg.bx - sg.ax;
      const dz = sg.bz - sg.az;
      let t0 = 0;
      let t1 = 1;
      const clip = (p, q) => {
        if (Math.abs(p) < 1e-9) return q >= 0;
        const r = q / p;
        if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
        else { if (r < t0) return false; if (r < t1) t1 = r; }
        return true;
      };
      if (!clip(-dx, sg.ax - X0) || !clip(dx, X0 + CHUNK_M - sg.ax) || !clip(-dz, sg.az - Z0) || !clip(dz, Z0 + CHUNK_M - sg.az)) continue;
      if ((t1 - t0) * Math.hypot(dx, dz) < 0.05) continue;
      d.addSegment(sg.ax + dx * t0 - X0, sg.az + dz * t0 - Z0, sg.ax + dx * t1 - X0, sg.az + dz * t1 - Z0, sg.bot, sg.top, sg.style);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Pillars, lights, props
  // ------------------------------------------------------------------------------------------

  _pillars(d) {
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    const H = CONFIG.halls;
    const pillarHalf = 0.4;
    for (let lz = 0; lz < N; lz++) {
      for (let lx = 0; lx < N; lx++) {
        const a = this.inf(lx - 1, lz - 1);
        const b = this.inf(lx, lz - 1);
        const c = this.inf(lx - 1, lz);
        const e = this.inf(lx, lz);
        if (a.ramp || b.ramp || c.ramp || e.ramp) continue;
        const f = e.floorA;
        if (a.floorA !== f || b.floorA !== f || c.floorA !== f) continue;
        // One area, four ordinary tiles, and never in the way of a doorway or stairs.
        if (e.areaKey < 0 || a.areaKey !== e.areaKey || b.areaKey !== e.areaKey || c.areaKey !== e.areaKey) continue;
        if ((a.lflags | b.lflags | c.lflags | e.lflags) & (UNUSABLE | LT.CUT | LT.CLEAR | LT.CRAWL | LT.PLATFORM)) continue;
        const vx = X0 + lx;
        const vz = Z0 + lz;
        let size = 0;
        const hall = e.hall;
        if (hall || a.hall || b.hall || c.hall) {
          if (!(hall && a.hall === hall && b.hall === hall && c.hall === hall)) continue;
          // Courtyards and dreamscapes are open ground.
          if (hall.kind !== 'hall') continue;
          const g = H.pillarGridTiles;
          if ((vx - hall.x0) % g === g >> 1 && (vz - hall.z0) % g === g >> 1 &&
            hashFloat(this.seed, vx, vz, SALT.PILLAR) < H.pillarProb) size = H.pillarHalf;
        } else {
          if ((vx & 1) || (vz & 1)) continue;
          // Pillars never intrude on anomaly rooms or the loop corridor.
          if ((this._tileFlagsAround(d, lx, lz) & (TILE_FLAG.ANOMALY | TILE_FLAG.LOOP)) !== 0) continue;
          // Hotel corridors have none; pool pillars are fat round columns, only inside the complex.
          const zk = e.zoneKind;
          if (zk === ZONE.HOTEL || a.zoneKind !== zk || b.zoneKind !== zk || c.zoneKind !== zk) continue;
          const area = /** @type {import('./Layout.js').Area} */ (e.area);
          const big = area.x1 - area.x0 >= 7 && area.z1 - area.z0 >= 7;
          let p = big ? e.params.pillarProb : 0;
          if (area.pillared) p = Math.max(p, e.params.roomPillarProb);
          // Open expanses set their own (a forest of them, or hardly any).
          if (area.pillarProb >= 0) p = area.pillarProb;
          if (hashFloat(this.seed, vx, vz, SALT.PILLAR) < p) size = zk === ZONE.POOL ? CONFIG.zones.pool.pillarHalf : pillarHalf;
        }
        if (size <= 0) continue;
        const t = lz * N + lx;
        d.pillar[t] = size;
        d.pillarBot[t] = f;
        d.pillarTop[t] = Math.max(a.ceil, b.ceil, c.ceil, e.ceil);
      }
    }
  }

  /** OR of tile flags of the (in-chunk) tiles touching vertex (lx, lz). */
  _tileFlagsAround(d, lx, lz) {
    let f = 0;
    for (let dz = -1; dz <= 0; dz++) {
      for (let dx = -1; dx <= 0; dx++) {
        const x = lx + dx;
        const z = lz + dz;
        if (x >= 0 && z >= 0 && x < N && z < N) f |= d.flags[z * N + x];
      }
    }
    return f;
  }

  /**
   * Panel placement pattern + state (70/15/10/5 by default, darker per biome and pit level),
   * then anomaly and landmark overrides.
   */
  _lights(d, lm) {
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    const S = CONFIG.lighting.states;
    for (let lz = 0; lz < N; lz++) {
      for (let lx = 0; lx < N; lx++) {
        const t = lz * N + lx;
        const info = this.inf(lx, lz);
        const tx = X0 + lx;
        const tz = Z0 + lz;
        let has;
        let dead;
        const Zc = CONFIG.zones;
        // No panels in solid ground, behind diagonal walls or in crawlspaces.
        if (info.lflags & (LT.VOID | LT.DEAD | LT.SEALED | LT.CRAWL)) continue;
        if (info.zoneKind === ZONE.COURTYARD) {
          // No panels: the ceiling is lost in the dark, the street lamps are the light.
          has = false;
          dead = 0;
        } else if (info.zoneKind === ZONE.DREAM) {
          // No panels: the sky is the light (see LightBake's daylight channel).
          has = false;
          dead = 0;
        } else if (info.zoneKind === ZONE.BASE) {
          // A tidy grid of panels, all of them working.
          const z = /** @type {any} */ (info.zone);
          has = (tx - z.x0) % 3 === 1 && (tz - z.z0) % 3 === 1;
          dead = 0;
        } else if (info.zoneKind === ZONE.FACILITY) {
          // Rooms: a panel on every other tile; corridors: staggered down their length.
          const z = /** @type {any} */ (info.zone);
          const r = info.area && info.area.fac;
          has = false;
          if (r) {
            const x = tx - z.x0 - r.x0;
            const y = tz - z.z0 - r.z0;
            const w = r.x1 - r.x0;
            const h = r.z1 - r.z0;
            if (r.kind === 'corridor') {
              const along = w <= 2 ? y : x;
              const lane = w <= 2 ? x : y;
              has = along % 3 === 1 && lane === Math.floor(along / 3) % 2;
            } else {
              has = x % 2 === 1 && y % 2 === 1;
            }
          }
          dead = 0;
        } else if (info.hall) {
          const sp = CONFIG.halls.lightSpacing;
          has = (tx - info.hall.x0) % sp === 1 && (tz - info.hall.z0) % sp === 1;
          dead = CONFIG.halls.deadRate;
        } else if (info.zoneKind === ZONE.HOTEL) {
          // Corridors only, every few metres along them.
          const z = /** @type {any} */ (info.zone);
          const along = (tz - z.z0) % Zc.hotel.rowEvery === 2 ? tx - z.x0 : tz - z.z0;
          has = !info.hotelRoom && along % Zc.hotel.lightEvery === 1;
          dead = info.params.deadRate;
        } else if (info.params.lightPattern === 0) {
          has = ((tx + tz) & 1) === 0;
          dead = info.params.deadRate;
        } else {
          const sp = info.params.lightSpacing;
          has = ((tx % sp) + sp) % sp === 1 && ((tz % sp) + sp) % sp === 1;
          dead = info.params.deadRate;
        }
        if (d.flags[t] & TILE_FLAG.LOOP) has = true;
        if (!has) continue;
        // The set pieces that want the dark have their lights out.
        if (info.area && info.area.dark) dead = 1;
        else if (info.area && info.area.dim) dead = Math.max(dead, 0.75);
        const roll = hashFloat(this.seed, tx, tz, SALT.LIGHT);
        let state;
        if (roll < dead) state = LIGHT.DEAD;
        else if (roll < dead + S.flicker) state = LIGHT.FLICKER;
        else if (roll < dead + S.flicker + S.buzz) state = LIGHT.BUZZ;
        else state = LIGHT.ON;
        const an = d.anomaly[t];
        if (an === ANOMALY.PIT_ROOM) state = LIGHT.DEAD;
        else if (an === ANOMALY.HUM) state = LIGHT.BUZZ;
        else if (an === ANOMALY.LOOP) state = LIGHT.ON;
        if (info.zoneKind === ZONE.BASE || info.zoneKind === ZONE.FACILITY) state = LIGHT.ON;
        d.light[t] = state;
      }
    }
    this._hallLightLandmarks(d);
    if (!lm) return;
    const lx = lm.tx - X0;
    const lz = lm.tz - Z0;
    if (lm.type === LANDMARK.BLUE_PANEL) {
      let best = -1;
      let bestD = Infinity;
      for (let z = Math.max(0, lz - 2); z <= Math.min(N - 1, lz + 2); z++) {
        for (let x = Math.max(0, lx - 2); x <= Math.min(N - 1, lx + 2); x++) {
          const t = z * N + x;
          if (d.light[t] === LIGHT.NONE) continue;
          const dd = (x - lx) ** 2 + (z - lz) ** 2;
          if (dd < bestD) { bestD = dd; best = t; }
        }
      }
      if (best < 0) best = lz * N + lx;
      d.light[best] = LIGHT.BLUE;
      d.landmarkTile = best;
    } else if (lm.type === LANDMARK.LIGHT_COLUMN) {
      // Everything else in the chunk dies; one line of panels stays on.
      for (let t = 0; t < N * N; t++) if (d.light[t] !== LIGHT.NONE) d.light[t] = LIGHT.DEAD;
      const len = CONFIG.landmarks.lightColumnTiles;
      for (let i = 0; i < len; i++) {
        const x = lm.axis === 0 ? Math.max(0, Math.min(N - 1, lx - (len >> 1) + i)) : lx;
        const z = lm.axis === 1 ? Math.max(0, Math.min(N - 1, lz - (len >> 1) + i)) : lz;
        d.light[z * N + x] = LIGHT.ON;
      }
    }
  }

  /** Hall landmarks that are made of light (blue panel, light column). */
  _hallLightLandmarks(d) {
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    const r = this.regions.region(Math.floor(X0 / REGION_TILES), Math.floor(Z0 / REGION_TILES));
    const len = CONFIG.landmarks.lightColumnTiles;
    for (const hall of r.halls) {
      if (hall.x1 <= X0 || hall.x0 >= X0 + N || hall.z1 <= Z0 || hall.z0 >= Z0 + N) continue;
      for (const lm of hall.landmarks) {
        if (lm.type === LANDMARK.BLUE_PANEL) {
          const lx = lm.tx - X0;
          const lz = lm.tz - Z0;
          if (lx >= 0 && lx < N && lz >= 0 && lz < N) d.light[lz * N + lx] = LIGHT.BLUE;
        } else if (lm.type === LANDMARK.LIGHT_COLUMN) {
          const x0 = lm.axis === 0 ? lm.tx - (len >> 1) : lm.tx;
          const z0 = lm.axis === 1 ? lm.tz - (len >> 1) : lm.tz;
          const x1 = lm.axis === 0 ? x0 + len - 1 : lm.tx;
          const z1 = lm.axis === 1 ? z0 + len - 1 : lm.tz;
          const dark = 8;
          for (let lz = 0; lz < N; lz++) {
            for (let lx = 0; lx < N; lx++) {
              const tx = X0 + lx;
              const tz = Z0 + lz;
              if (tx < hall.x0 || tx >= hall.x1 || tz < hall.z0 || tz >= hall.z1) continue;
              const onLine = tx >= x0 && tx <= x1 && tz >= z0 && tz <= z1;
              const t = lz * N + lx;
              if (onLine) d.light[t] = LIGHT.ON;
              else if (d.light[t] !== LIGHT.NONE && tx >= x0 - dark && tx <= x1 + dark && tz >= z0 - dark && tz <= z1 + dark) d.light[t] = LIGHT.DEAD;
            }
          }
        }
      }
    }
  }

  _props(d, lm, rng) {
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    // Hall chairs (and the plan's note chairs).
    const r = this.regions.region(Math.floor(X0 / REGION_TILES), Math.floor(Z0 / REGION_TILES));
    for (const hall of r.halls) {
      for (const h of hall.landmarks) {
        if (h.type !== LANDMARK.LONE_CHAIR) continue;
        const lx = h.tx - X0;
        const lz = h.tz - Z0;
        if (lx < 0 || lx >= N || lz < 0 || lz >= N) continue;
        const yaw = hashFloat(this.seed, h.tx, h.tz, 91) * Math.PI * 2;
        d.addProp(PROP.CHAIR, (lx + 0.5) * TILE, this.inf(lx, lz).floorA, (lz + 0.5) * TILE, yaw, 0);
        d.landmark = LANDMARK.LONE_CHAIR;
        d.landmarkTile = lz * N + lx;
      }
    }
    if (lm && lm.type === LANDMARK.LONE_CHAIR) {
      const lx = lm.tx - X0;
      const lz = lm.tz - Z0;
      d.addProp(PROP.CHAIR, (lx + 0.5) * TILE, this.inf(lx, lz).floorA, (lz + 0.5) * TILE, rng() * Math.PI * 2, 0);
    }
    // Dead ends with an odd detail.
    for (let lz = 0; lz < N; lz++) {
      for (let lx = 0; lx < N; lx++) {
        const t = lz * N + lx;
        if (d.flags[t] & (TILE_FLAG.ANOMALY | TILE_FLAG.LOOP | TILE_FLAG.RAMP | TILE_FLAG.HALL | TILE_FLAG.VOID | TILE_FLAG.HOLE | TILE_FLAG.CRAWL | TILE_FLAG.CUT)) continue;
        if (t === d.landmarkTile || d.blocked[t]) continue;
        let blocked = 0;
        let open = -1;
        for (let s = 0; s < 4; s++) {
          const e = this.side(d, lx, lz, s);
          if (e === EDGE.OPEN) open = s;
          else blocked++;
        }
        if (blocked !== 3) continue;
        if (hashFloat(this.seed, X0 + lx, Z0 + lz, 93) >= G.deadEndDetailChance) continue;
        const kind = weightedPick(G.deadEndProps, hashFloat(this.seed, X0 + lx, Z0 + lz, 94));
        const cxm = (lx + 0.5) * TILE;
        const czm = (lz + 0.5) * TILE;
        const floor = this.inf(lx, lz).floorA;
        if (kind === 'chair') {
          d.addProp(PROP.CHAIR, cxm, floor, czm, FACING_YAW[open] + (hashFloat(this.seed, lx, lz, 95) - 0.5) * 0.5, 0);
        } else if (kind === 'stain') {
          d.addProp(PROP.STAIN, cxm, floor + 0.004, czm, hashFloat(this.seed, lx, lz, 96) * Math.PI * 2, 0);
        } else {
          const back = (open + 2) % 4;
          const off = TILE / 2 - CONFIG.world.wallThickness / 2 - 0.006;
          const hgt = G.outletHeight[0] + hashFloat(this.seed, lx, lz, 97) * (G.outletHeight[1] - G.outletHeight[0]);
          d.addProp(PROP.OUTLET, cxm + DX[back] * off, floor + hgt, czm + DZ[back] * off, FACING_YAW[open], 0);
        }
      }
    }
  }

  _battery(d) {
    const B = CONFIG.batteries;
    if (hashFloat(this.seed, this.cx, this.cz, SALT.BATTERY) >= B.chunkChance) return;
    const h = hash3(this.seed, this.cx, this.cz, SALT.BATTERY + 1);
    for (let i = 0; i < 8; i++) {
      const t = (h + i * 97) % (N * N);
      if (d.flags[t] & (TILE_FLAG.ANOMALY | TILE_FLAG.LOOP | TILE_FLAG.NO_SPAWN | TILE_FLAG.RAMP)) continue;
      if (t === d.landmarkTile || d.blocked[t]) continue;
      d.battery = t;
      return;
    }
  }

  _stains(d) {
    const X0 = this.cx * N;
    const Z0 = this.cz * N;
    for (let t = 0; t < N * N; t++) {
      const tx = X0 + (t % N);
      const tz = Z0 + Math.floor(t / N);
      if (hashFloat(this.seed, tx, tz, SALT.STAIN) < G.ceilingStainChance) {
        d.stain[t] = 70 + Math.floor(hashFloat(this.seed, tx, tz, SALT.STAIN2) * 185);
      }
    }
  }

  _bounds(d) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = 0; t < N * N; t++) {
      lo = Math.min(lo, d.floorA[t], d.floorB[t]);
      hi = Math.max(hi, d.ceil[t]);
    }
    for (let e = 0; e < d.hBot.length; e++) {
      if (d.hTop[e] > d.hBot[e]) { lo = Math.min(lo, d.hBot[e]); hi = Math.max(hi, d.hTop[e]); }
      if (d.vTop[e] > d.vBot[e]) { lo = Math.min(lo, d.vBot[e]); hi = Math.max(hi, d.vTop[e]); }
    }
    for (let i = 0; i < d.segCount; i++) { lo = Math.min(lo, d.segBot[i]); hi = Math.max(hi, d.segTop[i]); }
    d.minFloor = lo;
    d.maxCeil = hi;
  }
}

/**
 * Heights at both ends of one side of a tile, ordered along +X (N/S sides) or +Z (E/W sides).
 * @param {TileInfo} t
 * @param {number} side 0=N 1=E 2=S 3=W
 * @param {Float32Array} out
 */
export function sideHeights(t, side, out) {
  const a = t.floorA;
  const b = t.floorB;
  if (t.ramp === RAMP.X) {
    if (side === 1) { out[0] = b; out[1] = b; }
    else if (side === 3) { out[0] = a; out[1] = a; }
    else { out[0] = a; out[1] = b; }
  } else if (t.ramp === RAMP.Z) {
    if (side === 2) { out[0] = b; out[1] = b; }
    else if (side === 0) { out[0] = a; out[1] = a; }
    else { out[0] = a; out[1] = b; }
  } else {
    out[0] = a;
    out[1] = a;
  }
}
