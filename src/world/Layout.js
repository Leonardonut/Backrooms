import { CONFIG, REGION_TILES, TILE } from '../config.js';
import { hash3, mulberry32 } from '../core/rng.js';
import { LANDMARK, RAMP, WALL_STYLE } from './ChunkData.js';

const R = REGION_TILES;
const L = CONFIG.layout;
const H = L.heights;
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
const EPS = 0.01;

const SALT = Object.freeze({ LAYOUT: 0x1a70, GATE_V: 0x9a7e, GATE_H: 0x9a7f, AREA: 0x1a71 });

/** Per-tile layout flags. */
export const LT = Object.freeze({
  /** Solid: nothing is here (no floor, no ceiling, never reached). */
  VOID: 1,
  /** A pit: the floor is far below; the edges round it are drops nobody walks over. */
  HOLE: 2,
  /** Behind a diagonal wall: not walkable, stops sight lines. */
  DEAD: 4,
  /** Crossed by a diagonal wall but still walkable (furniture keeps off it). */
  CUT: 8,
  /** Headroom below standing height: the player crouches through, entities can't follow. */
  CRAWL: 16,
  /** This ramp tile is a smooth slope rather than steps. */
  SLOPE: 32,
  /** Must stay clear: doorway approaches, stairs and their landings, the start, pages, exit. */
  CLEAR: 64,
  /** Raised platform inside a room. */
  PLATFORM: 128,
  /** A sealed hotel room behind a door. */
  SEALED: 256,
  /** Under a set piece (the house): buried, like furniture. */
  PROP: 512,
});

/** Area kinds. */
export const AK = Object.freeze({ NONE: 0, ROOM: 1, CORRIDOR: 2, HALL: 3, POOL: 4, HOTEL: 5, GATE: 6, OPEN: 7, BASE: 8, FACILITY: 9 });
export const AK_NAMES = ['', 'room', 'corridor', 'hall', 'pool', 'hotel', 'gate', 'open expanse', 'async base', 'async building'];

/** Encoded door value for a gate on a region border. */
export const GATE_DOOR = 0xffff;

/**
 * Gate positions on one region border line (pure function: both regions agree).
 * @param {number} seed
 * @param {boolean} vertical the border is a vertical line (x = line × R)
 * @param {number} line region index of the line
 * @param {number} along region index along the line
 * @returns {number[]} positions along the line (0..R-1)
 */
export function gatePositions(seed, vertical, line, along) {
  const h = hash3(seed, line, along, vertical ? SALT.GATE_V : SALT.GATE_H);
  const [lo, hi] = L.gatesPerBorder;
  const count = lo + (h % (hi - lo + 1));
  const margin = 24;
  const out = [];
  for (let k = 0; k < count * 6 && out.length < count; k++) {
    const p = margin + (hash3(h, k, 1, 7) % (R - 2 * margin));
    if (out.every((q) => Math.abs(q - p) >= 14)) out.push(p);
  }
  return out.sort((a, b) => a - b);
}

/**
 * One area of a region layout: a room, a corridor, a hall, a pool room, the hotel wing or a
 * gate stub. Coordinates are region-local tiles; x1/z1 exclusive.
 */
export class Area {
  constructor(i, kind, x0, z0, x1, z1) {
    this.i = i;
    this.kind = kind;
    this.x0 = x0;
    this.z0 = z0;
    this.x1 = x1;
    this.z1 = z1;
    /** @type {number[]} door indices */
    this.doors = [];
    this.cap = L.maxDoors;
    this.required = false;
    /** Plain rooms get no height change, pits or cuts (the start, the pages). */
    this.plain = false;
    this.floor = 0;
    this.ceil = CONFIG.world.baseCeiling;
    /** @type {any} */
    this.hall = null;
    /** @type {any} */
    this.zone = null;
    this.style = WALL_STYLE.PAPER;
    this.pillared = false;
    this.tall = false;
    this.low = false;
    this.crawl = false;
    this.alive = true;
    /** Corridors: direction from end A to end B (-1 if not straight), length, end levels. */
    this.dir = -1;
    this.len = 0;
    this.levelA = 0;
    this.levelB = 0;
    /** Corridors: the two areas they join. */
    this.endA = -1;
    this.endB = -1;
    /** Corridors: ordered lanes of tile indices from end A (straight ones). @type {number[][]} */
    this.lanes = [];
    /** Diagonal corridor wall lines (region-local continuous coords). */
    this.lines = [];
    this.diagonal = false;
    /** Stairs are smooth ramps in this room. */
    this.ramps = false;
    /** Open expanse: its kind of interior (office, pillars, bare). */
    this.openStyle = '';
    /** A hub room: more ways in and out than usual. */
    this.hub = false;
    /** Pillar chance per grid point here (−1: the biome's). */
    this.pillarProb = -1;
    this.biome = 0;
    /** A room of the Async Foundation's building (see FacilityPlan). @type {any} */
    this.fac = null;
    /** Set piece placed in this room (see SCENE). */
    this.scene = 0;
    /** Lights off in here (the set pieces that want darkness). */
    this.dark = false;
    this.pit = '';
    this.platform = false;
    /** Most of the lights out (the room with the books). */
    this.dim = false;
    /** Set piece anchor (region-local tile) and the way it faces (0=N 1=E 2=S 3=W). */
    this.sceneX = 0;
    this.sceneZ = 0;
    this.sceneDir = 0;
  }

  get w() { return this.x1 - this.x0; }
  get h() { return this.z1 - this.z0; }
}

/**
 * Set pieces a room can hold (FurnitureLayout builds them): a blue house in a dark, tall room
 * with toys left on the floor; a dark room lit only by a Christmas tree; books strewn round a
 * door frame standing on its own; a ladder up to a hole high in a wall; a white room with a
 * wooden floor and a hole in the wall with a chair under it.
 */
export const SCENE = Object.freeze({ NONE: 0, HOUSE: 1, XMAS: 2, BOOKS: 3, LADDER: 4, WINDOW: 5 });
export const SCENE_NAMES = ['', 'house', 'christmas tree', 'books', 'ladder', 'window'];

/**
 * A region's complete layout: which area owns every tile, floors, ceilings, stairs and ramps,
 * every door (and gate), internal wall stubs, and the diagonal walls.
 */
export class RegionLayout {
  constructor(rx, rz) {
    this.rx = rx;
    this.rz = rz;
    this.x0 = rx * R;
    this.z0 = rz * R;
    this.occ = new Int16Array(R * R).fill(-1);
    this.flags = new Uint16Array(R * R);
    this.fa = new Float32Array(R * R);
    this.fb = new Float32Array(R * R);
    this.ramp = new Uint8Array(R * R);
    this.ceil = new Float32Array(R * R);
    /** Doors on horizontal edges (index z·R + x, z = 0..R) and vertical ones (z·(R+1) + x). */
    this.hDoor = new Uint16Array(R * (R + 1));
    this.vDoor = new Uint16Array((R + 1) * R);
    /** Internal walls (stubs) inside rooms, same indexing. */
    this.hWall = new Uint8Array(R * (R + 1));
    this.vWall = new Uint8Array((R + 1) * R);
    /** @type {Area[]} */
    this.areas = [];
    /** @type {Array<{ i: number, a: number, b: number, edges: number[], ins: number[][], dir: number, gate: boolean }>} */
    this.doors = [];
    /** Diagonal walls in absolute metres. @type {Array<{ ax: number, az: number, bx: number, bz: number, bot: number, top: number, style: number }>} */
    this.segs = [];
    /** Gate tiles (region-local tile index) → true. */
    this.gateTiles = new Set();
    this.buildMs = 0;
    this.stats = { rooms: 0, corridors: 0, diagonals: 0, loops: 0, pits: 0, cuts: 0, sunken: 0, raised: 0, tall: 0, platforms: 0, crawl: 0, low: 0, slopes: 0, stairs: 0, pruned: 0, emergency: 0, scenes: 0, open: 0, hubs: 0, extraDoors: 0 };
  }

  /** @param {number} lx @param {number} lz @returns {Area|null} */
  areaAt(lx, lz) {
    const i = this.occ[lz * R + lx];
    return i < 0 ? null : this.areas[i];
  }
}

// ------------------------------------------------------------------------------------------
// Builder
// ------------------------------------------------------------------------------------------

/** Encode an edge: horizontal edges even, vertical odd. */
function hEdge(x, z) { return (z * R + x) * 2; }
function vEdge(x, z) { return (z * (R + 1) + x) * 2 + 1; }

/** Edge on side d of tile (x, z). */
function edgeOf(x, z, d) {
  if (d === 0) return hEdge(x, z);
  if (d === 2) return hEdge(x, z + 1);
  if (d === 3) return vEdge(x, z);
  return vEdge(x + 1, z);
}

function inside(x, z) {
  return x >= 1 && z >= 1 && x < R - 1 && z < R - 1;
}

/**
 * Build the layout of region (rx, rz).
 * @param {import('./RegionGenerator.js').RegionGenerator} regions
 * @param {number} rx @param {number} rz
 * @returns {RegionLayout}
 */
export function buildLayout(regions, rx, rz) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const b = new Builder(regions, rx, rz);
  b.run();
  b.out.buildMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return b.out;
}

class Builder {
  constructor(regions, rx, rz) {
    this.regions = regions;
    this.seed = regions.seed;
    this.rx = rx;
    this.rz = rz;
    this.region = regions.region(rx, rz);
    this.biomeName = CONFIG.biomes.order[this.region.biome];
    this.B = L.biomes[this.biomeName] || L.biomes.warren;
    this.rng = mulberry32(hash3(this.seed, rx, rz, SALT.LAYOUT));
    this.out = new RegionLayout(rx, rz);
    this.occ = this.out.occ;
    this.flags = this.out.flags;
    this.areas = this.out.areas;
    this.doors = this.out.doors;
    /** Union-find over areas. */
    this.uf = [];
    this.deg = [];
    /** Candidate connections. @type {any[]} */
    this.cands = [];
    this.params = regions.newParams();
    /** Base ceiling of ordinary rooms here. */
    this.baseCeil = this._ceilAt(R >> 1, R >> 1);
    this.exitSide = -1;
    this.exitTile = -1;
    this._sa = new Float32Array(2);
    this._sb = new Float32Array(2);
    this._q = new Int32Array(R * R);
    this._mark = new Int32Array(R * R);
    this._stamp = 0;
  }

  run() {
    this._fixed();
    this._randomRooms();
    for (const a of this.areas) this._probe(a);
    this._connect();
    this._loops();
    this._moreWays();
    this._heights();
    this._fillTiles();
    this._ramps();
    this._rooms();
    this._scenes();
    this._finish();
  }

  // ----------------------------------------------------------------------------------------
  // Areas
  // ----------------------------------------------------------------------------------------

  _ceilAt(lx, lz) {
    this.regions.params(this.rx * R + lx, this.rz * R + lz, this.params);
    return this.params.ceiling;
  }

  _add(kind, x0, z0, x1, z1) {
    const a = new Area(this.areas.length, kind, x0, z0, x1, z1);
    a.biome = this.region.biome;
    this.areas.push(a);
    this.uf.push(a.i);
    this.deg.push(0);
    if (kind !== AK.CORRIDOR) {
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) this.occ[z * R + x] = a.i;
    }
    return a;
  }

  _free(x0, z0, x1, z1, gap) {
    if (x0 - gap < 2 || z0 - gap < 2 || x1 + gap > R - 2 || z1 + gap > R - 2) return false;
    for (let z = z0 - gap; z < z1 + gap; z++) {
      for (let x = x0 - gap; x < x1 + gap; x++) if (this.occ[z * R + x] >= 0 || this.flags[z * R + x] & LT.CLEAR) return false;
    }
    return true;
  }

  /** Halls, the pool complex, the hotel wing, the start, the pages, gate stubs. */
  _fixed() {
    const X0 = this.rx * R;
    const Z0 = this.rz * R;
    const reg = this.region;
    const plan = this.regions.plan;
    for (const h of reg.halls) {
      const a = this._add(AK.HALL, h.x0 - X0, h.z0 - Z0, h.x1 - X0, h.z1 - Z0);
      a.hall = h;
      a.required = true;
      a.plain = true;
      a.ceil = h.ceiling;
      if (h.kind === 'courtyard') a.style = WALL_STYLE.FACADE;
      else if (h.kind === 'dream') a.style = h.variant === 3 ? WALL_STYLE.SKY3 : WALL_STYLE.SKY0 + h.variant;
    }
    // The Async Foundation's building behind the base: its rooms and doors come from the plan.
    const fb = plan && plan.base;
    if (fb && fb.facility && fb.rx === this.rx && fb.rz === this.rz) this._facility(fb);
    if (plan && plan.exit) {
      const e = plan.exit;
      const lx = e.tx - X0;
      const lz = e.tz - Z0;
      if (lx >= 0 && lz >= 0 && lx < R && lz < R) {
        this.exitSide = e.side;
        this.exitTile = lz * R + lx;
      }
    }
    for (const zn of reg.zones) {
      const x0 = zn.x0 - X0;
      const z0 = zn.z0 - Z0;
      const x1 = zn.x1 - X0;
      const z1 = zn.z1 - Z0;
      if (zn.kind === 'base') {
        const a = this._add(AK.BASE, x0, z0, x1, z1);
        a.zone = zn;
        a.required = true;
        a.plain = true;
        a.ceil = zn.ceiling;
        a.style = WALL_STYLE.BASE;
        a.pillarProb = 0;
        // A way in on each of its three Backrooms sides, and the door to the real world.
        a.cap = 4;
        continue;
      }
      if (zn.kind === 'hotel') {
        const a = this._add(AK.HOTEL, x0, z0, x1, z1);
        a.zone = zn;
        a.required = true;
        a.plain = true;
        a.ceil = zn.ceiling;
        a.style = WALL_STYLE.HOTEL;
        for (let z = z0; z < z1; z++) {
          for (let x = x0; x < x1; x++) if (this.regions.hotelRoom(zn, X0 + x, Z0 + z)) this.flags[z * R + x] |= LT.SEALED;
        }
      } else {
        this._poolRooms(zn, x0, z0, x1, z1);
      }
    }
    // The start.
    const [sx, sz] = CONFIG.world.spawnTile;
    if (Math.floor(sx / R) === this.rx && Math.floor(sz / R) === this.rz) {
      this._anchorRoom(sx - X0, sz - Z0, 4, 4, 4, 4);
    }
    // Pages outside halls get a plain room around them.
    if (plan) {
      for (const n of plan.notes) {
        if (n.inHall) continue;
        const lx = n.tx - X0;
        const lz = n.tz - Z0;
        if (lx < 0 || lz < 0 || lx >= R || lz >= R) continue;
        if (n.landmark === LANDMARK.LIGHT_COLUMN) {
          const axis = hash3(this.seed, Math.floor(n.tx / 16), Math.floor(n.tz / 16), 31) & 1;
          if (axis === 0) this._anchorRoom(lx, lz, 7, 3, 8, 4);
          else this._anchorRoom(lx, lz, 3, 7, 4, 8);
        } else {
          this._anchorRoom(lx, lz, 3, 3, 4, 4);
        }
      }
    }
    this._gates();
  }

  /**
   * The building's rooms and corridors as areas, joined by the plan's doors. (The spine meets the
   * base's door like any other connection.)
   */
  _facility(fb) {
    const F = fb.facility;
    const X0 = this.rx * R;
    const Z0 = this.rz * R;
    const zone = { kind: 'facility', x0: F.x0, z0: F.z0, x1: F.x1, z1: F.z1, ceiling: 3.4 };
    /** @type {Area[]} */
    const byId = [];
    for (const r of F.plan.rooms) {
      const a = this._add(AK.FACILITY, F.x0 + r.x0 - X0, F.z0 + r.z0 - Z0, F.x0 + r.x1 - X0, F.z0 + r.z1 - Z0);
      a.zone = zone;
      a.fac = r;
      a.required = true;
      a.plain = true;
      a.ceil = r.ceiling;
      a.style = r.kind === 'lab' || r.kind === 'break' || r.kind === 'medical' ? WALL_STYLE.LAB : r.kind === 'storage' ? WALL_STYLE.BASE : WALL_STYLE.FACILITY;
      a.pillarProb = 0;
      a.cap = 99;
      byId[r.id] = a;
    }
    const lx = (x) => F.x0 + x - X0;
    const lz = (z) => F.z0 + z - Z0;
    for (const d of F.plan.doors) {
      const edges = [];
      const ins = [];
      for (const e of d.edges) {
        const x = lx(e.x);
        const z = lz(e.z);
        edges.push(edgeOf(x, z, e.side));
        ins.push([z * R + x, (z + DZ[e.side]) * R + (x + DX[e.side])]);
      }
      this._door(byId[d.a].i, byId[d.b].i, edges, ins, d.edges[0].side);
    }
  }

  /** A plain room around a point that must be reachable and ordinary. */
  _anchorRoom(lx, lz, left, up, right, down) {
    const D = L.gateDepth + 3;
    const x0 = Math.max(D, lx - left);
    const z0 = Math.max(D, lz - up);
    const x1 = Math.min(R - D, lx + right);
    const z1 = Math.min(R - D, lz + down);
    const t = lz * R + lx;
    if (this.occ[t] >= 0) {
      // Already inside something (a hall): just keep the spot clear.
      this.flags[t] |= LT.CLEAR;
      return;
    }
    if (x1 - x0 < 3 || z1 - z0 < 3) return;
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) if (this.occ[z * R + x] >= 0) return;
    const a = this._add(AK.ROOM, x0, z0, x1, z1);
    a.required = true;
    a.plain = true;
    a.ceil = this.baseCeil;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = lx + dx;
        const z = lz + dz;
        if (x >= x0 && z >= z0 && x < x1 && z < z1) this.flags[z * R + x] |= LT.CLEAR;
      }
    }
  }

  /** A pool complex: its rect split into tiled rooms (BSP) that join each other by doors. */
  _poolRooms(zn, x0, z0, x1, z1) {
    const rng = this.rng;
    const stack = [[x0, z0, x1, z1]];
    while (stack.length) {
      const [a0, b0, a1, b1] = /** @type {number[]} */ (stack.pop());
      const w = a1 - a0;
      const h = b1 - b0;
      if ((w * h > 150 || w > 14 || h > 14) && (w >= 10 || h >= 10)) {
        const splitX = w > h ? true : h > w ? false : rng() < 0.5;
        const size = splitX ? w : h;
        const s = 5 + Math.floor(rng() * (size - 9));
        if (splitX) stack.push([a0, b0, a0 + s, b1], [a0 + s, b0, a1, b1]);
        else stack.push([a0, b0, a1, b0 + s], [a0, b0 + s, a1, b1]);
        continue;
      }
      const a = this._add(AK.POOL, a0, b0, a1, b1);
      a.zone = zn;
      a.required = true;
      a.ceil = zn.ceiling;
      a.style = WALL_STYLE.POOL;
      a.pillared = w >= 6 && h >= 6 && rng() < 0.7;
    }
  }

  /** Gate stubs where this region meets its neighbours. */
  _gates() {
    const D = L.gateDepth;
    const s = this.seed;
    const sides = [
      [false, this.rz, this.rx, 0],
      [true, this.rx + 1, this.rz, 1],
      [false, this.rz + 1, this.rx, 2],
      [true, this.rx, this.rz, 3],
    ];
    for (const [vertical, line, along, side] of /** @type {Array<[boolean, number, number, number]>} */ (sides)) {
      for (const p of gatePositions(s, vertical, line, along)) {
        let a;
        let edge;
        let tile;
        if (side === 0) { a = this._add(AK.GATE, p, 0, p + 1, D); edge = hEdge(p, 0); tile = p; }
        else if (side === 2) { a = this._add(AK.GATE, p, R - D, p + 1, R); edge = hEdge(p, R); tile = (R - 1) * R + p; }
        else if (side === 3) { a = this._add(AK.GATE, 0, p, D, p + 1); edge = vEdge(0, p); tile = p * R; }
        else { a = this._add(AK.GATE, R - D, p, R, p + 1); edge = vEdge(R, p); tile = p * R + R - 1; }
        a.required = true;
        a.plain = true;
        a.cap = 1;
        a.dir = side;
        a.ceil = this.baseCeil;
        this.out.gateTiles.add(tile);
        this._setDoorEdge(edge, GATE_DOOR);
      }
    }
  }

  /**
   * Open expanses first (if this region has any), then random rooms by biome, big ones first,
   * until the region is as full as it's going to be. Some rooms become hubs.
   */
  _randomRooms() {
    const rng = this.rng;
    const B = this.B;
    this._openAreas();
    const target = (L.coverage[0] + rng() * (L.coverage[1] - L.coverage[0])) * R * R;
    let covered = 0;
    for (const a of this.areas) covered += a.w * a.h;
    const attempts = L.roomAttempts;
    for (let k = 0; k < attempts && covered < target; k++) {
      const big = k < attempts * 0.15 ? rng() < 0.8 : rng() < B.big;
      const [lo, hi] = big ? B.bigSize : B.size;
      let w = lo + Math.floor(rng() * (hi - lo + 1));
      let h = lo + Math.floor(rng() * (hi - lo + 1));
      if (!big && rng() < 0.12) {
        // A long thin room.
        if (rng() < 0.5) { w = Math.min(hi + 6, w + 5); h = 2 + Math.floor(rng() * 2); }
        else { h = Math.min(hi + 6, h + 5); w = 2 + Math.floor(rng() * 2); }
      }
      const gap = B.gap[0] + Math.floor(rng() * (B.gap[1] - B.gap[0] + 1));
      const x0 = 2 + gap + Math.floor(rng() * (R - 4 - 2 * gap - w));
      const z0 = 2 + gap + Math.floor(rng() * (R - 4 - 2 * gap - h));
      if (!this._free(x0, z0, x0 + w, z0 + h, gap)) continue;
      const a = this._add(AK.ROOM, x0, z0, x0 + w, z0 + h);
      a.ceil = this.baseCeil;
      a.pillared = w >= 7 && h >= 7 && rng() < B.pillared;
      if (w >= 3 && h >= 3 && rng() < L.hubs.share) {
        a.hub = true;
        a.cap = L.hubs.doors[0] + Math.floor(rng() * (L.hubs.doors[1] - L.hubs.doors[0] + 1));
        this.out.stats.hubs++;
      }
      covered += w * h;
    }
  }

  /** Huge open rooms that fade into the haze (see layout.open). */
  _openAreas() {
    const rng = this.rng;
    const O = L.open;
    const p = O.chance[this.biomeName] ?? 0.4;
    const n = rng() < p ? (rng() < O.second ? 2 : 1) : 0;
    const M = L.gateDepth + 3;
    for (let k = 0; k < n; k++) {
      let w = O.size[0] + Math.floor(rng() * (O.size[1] - O.size[0] + 1));
      let h = O.size[0] + Math.floor(rng() * (O.size[1] - O.size[0] + 1));
      for (let attempt = 0; attempt < 40; attempt++) {
        if (attempt > 0 && attempt % 8 === 0) {
          w = Math.max(O.size[0], Math.floor(w * 0.85));
          h = Math.max(O.size[0], Math.floor(h * 0.85));
        }
        if (w > R - 2 * M || h > R - 2 * M) continue;
        const x0 = M + Math.floor(rng() * (R - 2 * M - w));
        const z0 = M + Math.floor(rng() * (R - 2 * M - h));
        if (!this._free(x0, z0, x0 + w, z0 + h, 1)) continue;
        const a = this._add(AK.OPEN, x0, z0, x0 + w, z0 + h);
        a.openStyle = pickKey(O.styles, rng());
        a.cap = Math.max(8, Math.round((2 * (w + h)) / O.doorEvery));
        a.pillarProb = O.pillars[a.openStyle];
        a.pillared = a.pillarProb > 0.1;
        const roll = rng();
        if (roll < O.lowCeiling) {
          a.ceil = this._q2(Math.max(2.3, this.baseCeil - 0.35));
          a.low = true;
        } else if (roll < O.lowCeiling + O.tallCeiling) {
          a.ceil = this._q2(this.baseCeil + O.tallExtra[0] + rng() * (O.tallExtra[1] - O.tallExtra[0]));
          a.tall = true;
        } else {
          a.ceil = this.baseCeil;
        }
        this.out.stats.open++;
        break;
      }
    }
  }

  /**
   * Beyond the tree and its few loops: open expanses and hub rooms take more of the
   * connections on offer, up to their own (larger) limits, so they have many ways in and out.
   */
  _moreWays() {
    const rng = this.rng;
    const pool = this.cands.filter((c) => !c.used);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    const linked = new Set();
    for (const d of this.doors) if (d.edges.length) linked.add(Math.min(d.a, d.b) * 65536 + Math.max(d.a, d.b));
    let made = 0;
    for (const c of pool) {
      const A = this.areas[c.a];
      const Bm = this.areas[c.b];
      const wide = (x) => x.kind === AK.OPEN || x.hub;
      if (!wide(A) && !wide(Bm)) continue;
      // A hub only takes a share of what it could; an expanse takes all it can.
      if (!(A.kind === AK.OPEN || Bm.kind === AK.OPEN) && rng() < 0.4) continue;
      const key = Math.min(c.a, c.b) * 65536 + Math.max(c.a, c.b);
      if (linked.has(key) && rng() < 0.7) continue;
      if (!this._canTake(c)) continue;
      c.used = true;
      this._commit(c);
      linked.add(key);
      made++;
    }
    this.out.stats.extraDoors = made;
  }

  // ----------------------------------------------------------------------------------------
  // Candidate connections
  // ----------------------------------------------------------------------------------------

  /**
   * May area `a` have a door in the side `d` of its tile (x, z)?
   * @param {Area} a
   */
  _canDoor(a, x, z, d) {
    const t = z * R + x;
    if (this.flags[t] & (LT.SEALED | LT.DEAD | LT.HOLE)) return false;
    switch (a.kind) {
      case AK.GATE: {
        // Only its inner end, facing into the region.
        const inward = (a.dir + 2) % 4;
        if (d !== inward) return false;
        if (a.dir === 0) return z === a.z1 - 1;
        if (a.dir === 2) return z === a.z0;
        if (a.dir === 3) return x === a.x1 - 1;
        return x === a.x0;
      }
      case AK.HOTEL: {
        const zn = a.zone;
        const Hh = CONFIG.zones.hotel;
        const ax = this.rx * R + x - zn.x0;
        const az = this.rz * R + z - zn.z0;
        if (d === 0 || d === 2) return ax % Hh.colEvery === 4;
        return az % Hh.rowEvery === 2;
      }
      case AK.BASE: {
        // Its north wall is the real world's: only the one door there.
        const door = this.regions.plan && this.regions.plan.base && this.regions.plan.base.door;
        if (d === 0) return !!door && x === door.tx - this.rx * R && z === door.tz - this.rz * R;
        const along = d === 2 ? x - a.x0 : z - a.z0;
        const len = d === 2 ? a.w : a.h;
        return along >= 3 && along < len - 3;
      }
      case AK.FACILITY: {
        // Only the end of the spine, where it meets the base's door.
        const b = this.regions.plan && this.regions.plan.base;
        return !!b && a.fac.id === b.facility.plan.spineS && d === 2 && x === b.door.tx - this.rx * R && z === b.door.tz - 1 - this.rz * R;
      }
      case AK.HALL: {
        // The exit hall is entered from the side facing the player, never through the exit wall.
        if (a.hall && a.hall.tag === 'exit' && d === this.exitSide) return false;
        const along = d === 0 || d === 2 ? x - a.x0 : z - a.z0;
        const len = d === 0 || d === 2 ? a.w : a.h;
        return along >= 3 && along < len - 3;
      }
      case AK.CORRIDOR:
        return false;
      default: {
        const along = d === 0 || d === 2 ? x - a.x0 : z - a.z0;
        const len = d === 0 || d === 2 ? a.w : a.h;
        if (len >= 3 && (along === 0 || along === len - 1)) return false;
        return true;
      }
    }
  }

  /** Boundary tiles of `a` on side d, in order. */
  _side(a, d) {
    const out = [];
    if (d === 0) for (let x = a.x0; x < a.x1; x++) out.push([x, a.z0]);
    else if (d === 2) for (let x = a.x0; x < a.x1; x++) out.push([x, a.z1 - 1]);
    else if (d === 3) for (let z = a.z0; z < a.z1; z++) out.push([a.x0, z]);
    else for (let z = a.z0; z < a.z1; z++) out.push([a.x1 - 1, z]);
    return out;
  }

  /** Look outward from every side of an area for something to connect to. */
  _probe(a) {
    const rng = this.rng;
    for (let d = 0; d < 4; d++) {
      const tiles = this._side(a, d).filter(([x, z]) => this.occ[z * R + x] === a.i && this._canDoor(a, x, z, d));
      if (!tiles.length) continue;
      // Shuffle and keep a handful (all of them for small sides).
      for (let i = tiles.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = tiles[i]; tiles[i] = tiles[j]; tiles[j] = tmp;
      }
      const keep = Math.min(tiles.length, 3 + Math.ceil(tiles.length / 5));
      for (let k = 0; k < keep; k++) {
        const [x, z] = tiles[k];
        this._probeStraight(a, x, z, d);
        if (k < 2 && a.kind !== AK.GATE && a.kind !== AK.HOTEL) {
          this._probeDiagonal(a, x, z, d, (d + 1) % 4);
          this._probeDiagonal(a, x, z, d, (d + 3) % 4);
        }
      }
    }
  }

  _probeStraight(a, bx, bz, d) {
    const rng = this.rng;
    let x = bx + DX[d];
    let z = bz + DZ[d];
    const tiles = [];
    for (let k = 0; k <= L.maxCorridor; k++) {
      if (!inside(x, z) && !this.out.gateTiles.has(z * R + x)) return;
      if (x < 0 || z < 0 || x >= R || z >= R) return;
      const t = z * R + x;
      const o = this.occ[t];
      if (o >= 0) {
        if (o === a.i) return;
        const b = this.areas[o];
        if (!this._canDoor(b, x, z, (d + 2) % 4)) return;
        if (k === 0) {
          this.cands.push({ type: 'door', a: a.i, b: b.i, cost: 1 + rng() * 2, edges: [edgeOf(bx, bz, d)], ins: [[bz * R + bx, t]], dir: d });
        } else {
          const c = { type: 'corr', a: a.i, b: b.i, cost: 2 + k + rng() * 3, lanes: [tiles.slice()], dir: d, ends: [[bz * R + bx, t]] };
          // Sometimes two tiles wide, if the parallel lane is free and both ends allow it.
          if (rng() < L.wideCorridor) this._widen(c, a, b, bx, bz, d, k);
          this.cands.push(c);
        }
        return;
      }
      if (this.flags[t] & LT.CLEAR) return;
      tiles.push(t);
      x += DX[d];
      z += DZ[d];
    }
  }

  _widen(c, a, b, bx, bz, d, k) {
    const lat = (d + 1) % 4;
    const ax = bx + DX[lat];
    const az = bz + DZ[lat];
    if (this.occ[az * R + ax] !== a.i || !this._canDoor(a, ax, az, d)) return;
    const lane = [];
    let x = ax + DX[d];
    let z = az + DZ[d];
    for (let i = 0; i < k; i++) {
      if (!inside(x, z)) return;
      const t = z * R + x;
      if (this.occ[t] >= 0 || this.flags[t] & LT.CLEAR) return;
      lane.push(t);
      x += DX[d];
      z += DZ[d];
    }
    const t = z * R + x;
    if (this.occ[t] !== b.i || !this._canDoor(b, x, z, (d + 2) % 4)) return;
    c.lanes.push(lane);
    c.ends.push([az * R + ax, t]);
    c.cost += 0.5;
  }

  /**
   * A 45° corridor leaving side d of tile (bx, bz) and drifting toward `lat`. In band
   * coordinates (u along d, v along lat, the first outside tile at 0,0) the walkable tiles are
   * v − u ∈ {0, 1}, a staircase of tiles; the tiles at v − u = −1 and 2 are cut in half by the
   * two diagonal walls (V − U = −1 and V − U = 2) and left dead behind them.
   */
  _probeDiagonal(a, bx, bz, d, lat) {
    const T = (u, v) => (bz + DZ[d] * (1 + u) + DZ[lat] * v) * R + (bx + DX[d] * (1 + u) + DX[lat] * v);
    const X = (u, v) => bx + DX[d] * (1 + u) + DX[lat] * v;
    const Zc = (u, v) => bz + DZ[d] * (1 + u) + DZ[lat] * v;
    const ok = (u, v) => {
      const x = X(u, v);
      const z = Zc(u, v);
      if (!inside(x, z)) return false;
      const t = z * R + x;
      return this.occ[t] < 0 && !(this.flags[t] & LT.CLEAR);
    };
    const owner = (u, v) => {
      const x = X(u, v);
      const z = Zc(u, v);
      if (x < 0 || z < 0 || x >= R || z >= R) return -1;
      return this.occ[z * R + x];
    };
    const alive = [];
    const dead = [];
    // The mouth: fringe tile beside the first one.
    if (!ok(0, -1)) return;
    dead.push(T(0, -1));
    for (let k = 0; k < L.maxDiagonal; k++) {
      if (ok(k, k) && ok(k, k + 1) && (k === 0 || ok(k, k - 1)) && ok(k, k + 2)) {
        alive.push(T(k, k), T(k, k + 1));
        if (k > 0) dead.push(T(k, k - 1));
        dead.push(T(k, k + 2));
        continue;
      }
      if (k < 3) return;
      // Forward end: an area's face across the front (u = k), three tiles wide.
      const fb = owner(k, k - 1);
      if (fb >= 0 && fb !== a.i && owner(k, k) === fb && owner(k, k + 1) === fb) {
        const B = this.areas[fb];
        const back = (d + 2) % 4;
        if (B.kind !== AK.GATE && B.kind !== AK.CORRIDOR && this._canDoor(B, X(k, k - 1), Zc(k, k - 1), back) && this._canDoor(B, X(k, k), Zc(k, k), back)) {
          this._diagCand(a, B, bx, bz, d, lat, alive, dead, k, 'forward');
        }
        return;
      }
      // Side end: an area's face along the band (v = k + 1).
      const sb = owner(k - 1, k + 1);
      if (sb >= 0 && sb !== a.i && owner(k, k + 1) === sb && owner(k + 1, k + 1) === sb && ok(k, k) && ok(k, k - 1) && ok(k + 1, k)) {
        const B = this.areas[sb];
        const back = (lat + 2) % 4;
        if (B.kind !== AK.GATE && B.kind !== AK.CORRIDOR && this._canDoor(B, X(k - 1, k + 1), Zc(k - 1, k + 1), back) && this._canDoor(B, X(k, k + 1), Zc(k, k + 1), back)) {
          alive.push(T(k, k));
          dead.push(T(k, k - 1), T(k + 1, k));
          this._diagCand(a, B, bx, bz, d, lat, alive, dead, k, 'side');
        }
      }
      return;
    }
  }

  _diagCand(a, B, bx, bz, d, lat, alive, dead, k, end) {
    // Continuous band coords → region-local tile-corner coords.
    const tx = bx + DX[d];
    const tz = bz + DZ[d];
    const ox = tx + (DX[d] < 0 ? 1 : 0) + (DX[lat] < 0 ? 1 : 0);
    const oz = tz + (DZ[d] < 0 ? 1 : 0) + (DZ[lat] < 0 ? 1 : 0);
    const P = (U, V) => [ox + DX[d] * U + DX[lat] * V, oz + DZ[d] * U + DZ[lat] * V];
    const T = (u, v) => (bz + DZ[d] * (1 + u) + DZ[lat] * v) * R + (bx + DX[d] * (1 + u) + DX[lat] * v);
    let lines;
    let ends;
    let dirB;
    if (end === 'forward') {
      lines = [[P(0, -1), P(k, k - 1)], [P(0, 2), P(k, k + 2)]];
      ends = [[T(k - 1, k - 1), T(k, k - 1)], [T(k - 1, k), T(k, k)]];
      dirB = d;
    } else {
      lines = [[P(0, -1), P(k + 2, k + 1)], [P(0, 2), P(k - 1, k + 1)]];
      ends = [[T(k - 1, k), T(k - 1, k + 1)], [T(k, k), T(k, k + 1)]];
      dirB = lat;
    }
    this.cands.push({
      type: 'diag', a: a.i, b: B.i, cost: (3 + alive.length * 0.7 + this.rng() * 3) * L.diagonalBias,
      alive: alive.slice(), dead: dead.slice(), lines, dir: d, dirB,
      ends: [[(bz * R + bx), alive[0]]], endsB: ends,
    });
  }

  // ----------------------------------------------------------------------------------------
  // Spanning tree, fallback, loops
  // ----------------------------------------------------------------------------------------

  _find(i) {
    const uf = this.uf;
    while (uf[i] !== i) {
      uf[i] = uf[uf[i]];
      i = uf[i];
    }
    return i;
  }

  _union(a, b) {
    const ra = this._find(a);
    const rb = this._find(b);
    if (ra !== rb) this.uf[ra] = rb;
  }

  _tilesFree(c) {
    const check = (t) => this.occ[t] < 0 && !(this.flags[t] & LT.CLEAR);
    if (c.type === 'corr') return c.lanes.every((lane) => lane.every(check));
    if (c.type === 'diag') return c.alive.every(check) && c.dead.every(check);
    // A door: the edge mustn't already be one.
    return !this._isDoorEdge(c.edges[0]);
  }

  _isDoorEdge(e) {
    return (e & 1 ? this.out.vDoor[e >> 1] : this.out.hDoor[e >> 1]) !== 0;
  }

  _setDoorEdge(e, v) {
    if (e & 1) this.out.vDoor[e >> 1] = v;
    else this.out.hDoor[e >> 1] = v;
  }

  /** Make a door between two areas across the given edges. */
  _door(a, b, edges, ins, dir) {
    const d = { i: this.doors.length, a, b, edges, ins, dir, gate: false };
    this.doors.push(d);
    for (const e of edges) this._setDoorEdge(e, d.i + 1);
    this.areas[a].doors.push(d.i);
    this.areas[b].doors.push(d.i);
    this.deg[a]++;
    this.deg[b]++;
    this._union(a, b);
    return d;
  }

  /** Turn a chosen candidate into doors (and a corridor). */
  _commit(c) {
    if (c.type === 'door') {
      this._door(c.a, c.b, c.edges, c.ins, c.dir);
      return;
    }
    const A = this.areas[c.a];
    const Bm = this.areas[c.b];
    let tiles;
    if (c.type === 'corr') tiles = c.lanes.flat();
    else tiles = c.alive.concat(c.dead);
    let x0 = R;
    let z0 = R;
    let x1 = 0;
    let z1 = 0;
    for (const t of tiles) {
      const x = t % R;
      const z = (t / R) | 0;
      x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x + 1); z1 = Math.max(z1, z + 1);
    }
    const k = this._add(AK.CORRIDOR, x0, z0, x1, z1);
    k.cap = 2;
    k.endA = A.i;
    k.endB = Bm.i;
    k.ceil = this.baseCeil;
    for (const t of tiles) this.occ[t] = k.i;
    if (c.type === 'corr') {
      k.dir = c.dir;
      k.len = c.lanes[0].length;
      k.lanes = c.lanes;
      const edgesA = [];
      const insA = [];
      const edgesB = [];
      const insB = [];
      for (let i = 0; i < c.lanes.length; i++) {
        const [inA, outB] = c.ends[i];
        const lane = c.lanes[i];
        edgesA.push(edgeOf(inA % R, (inA / R) | 0, c.dir));
        insA.push([inA, lane[0]]);
        const last = lane[lane.length - 1];
        edgesB.push(edgeOf(last % R, (last / R) | 0, c.dir));
        insB.push([last, outB]);
      }
      this._door(A.i, k.i, edgesA, insA, c.dir);
      this._door(k.i, Bm.i, edgesB, insB, c.dir);
    } else {
      k.diagonal = true;
      k.lines = c.lines;
      for (const t of c.dead) this.flags[t] |= LT.DEAD;
      const [inA, first] = c.ends[0];
      this._door(A.i, k.i, [edgeOf(inA % R, (inA / R) | 0, c.dir)], [[inA, first]], c.dir);
      const edgesB = [];
      const insB = [];
      for (const [inside, outB] of c.endsB) {
        edgesB.push(edgeOf(inside % R, (inside / R) | 0, c.dirB));
        insB.push([inside, outB]);
      }
      this._door(k.i, Bm.i, edgesB, insB, c.dirB);
      this.out.stats.diagonals++;
    }
    this.out.stats.corridors++;
  }

  _canTake(c, slack = 0) {
    const A = this.areas[c.a];
    const B = this.areas[c.b];
    if (!A.alive || !B.alive) return false;
    return this.deg[c.a] < A.cap + slack && this.deg[c.b] < B.cap + slack && this._tilesFree(c);
  }

  _connect() {
    const cands = this.cands;
    cands.sort((p, q) => p.cost - q.cost);
    for (const c of cands) {
      if (this._find(c.a) === this._find(c.b)) continue;
      if (!this._canTake(c)) continue;
      c.used = true;
      this._commit(c);
    }
    // Which component is the level? The one holding the start, else the one with most gates.
    const score = new Map();
    for (const a of this.areas) {
      if (a.kind === AK.CORRIDOR) continue;
      const r = this._find(a.i);
      const s = (score.get(r) || 0) + (a.kind === AK.GATE ? 100 : 0) + (a.plain && a.kind === AK.ROOM ? 1000 : 0) + 1;
      score.set(r, s);
    }
    let main = -1;
    let best = -1;
    for (const [r, s] of score) if (s > best) { best = s; main = r; }
    // Required areas left out: dig a corridor to them (still within the door limits), and only
    // if that fails allow one more door than usual.
    const join = (a, slack) => {
      const root = this._find(a.i);
      const m = this._find(main);
      for (const c of cands) {
        if (c.used) continue;
        const ra = this._find(c.a);
        const rb = this._find(c.b);
        if (!((ra === root && rb === m) || (rb === root && ra === m))) continue;
        if (!this._canTake(c, slack)) continue;
        c.used = true;
        this._commit(c);
        return true;
      }
      return false;
    };
    for (let pass = 0; pass < 3; pass++) {
      for (const a of this.areas) {
        if (!a.required || this._find(a.i) === this._find(main)) continue;
        if (pass === 0) this._dig(this._find(a.i), this._find(main), true);
        else if (pass === 1) join(a, 1);
        else if (!join(a, 2)) this._dig(this._find(a.i), this._find(main), false);
      }
    }
    // Everything else that didn't make it in is left as solid.
    const root = this._find(main);
    for (const a of this.areas) {
      if (this._find(a.i) === root) continue;
      a.alive = false;
      this.out.stats.pruned++;
      for (let z = a.z0; z < a.z1; z++) {
        for (let x = a.x0; x < a.x1; x++) {
          const t = z * R + x;
          if (this.occ[t] !== a.i) continue;
          this.occ[t] = -1;
          this.flags[t] &= ~(LT.DEAD | LT.SEALED);
        }
      }
    }
    for (const d of this.doors) {
      if (this.areas[d.a].alive && this.areas[d.b].alive) continue;
      for (const e of d.edges) this._setDoorEdge(e, 0);
      d.edges = [];
    }
    for (const a of this.areas) if (a.alive && a.kind !== AK.CORRIDOR) this.out.stats.rooms++;
  }

  /**
   * Last resort: a winding corridor dug through solid ground from component `from` to the main
   * one (breadth-first over empty tiles).
   */
  _dig(from, main, capped) {
    const q = this._q;
    const mark = this._mark;
    const stamp = ++this._stamp;
    let head = 0;
    let tail = 0;
    const parent = new Map();
    const startOf = new Map();
    for (const a of this.areas) {
      if (!a.alive || a.kind === AK.CORRIDOR || this._find(a.i) !== from) continue;
      if (capped && this.deg[a.i] >= a.cap) continue;
      for (let d = 0; d < 4; d++) {
        for (const [x, z] of this._side(a, d)) {
          if (this.occ[z * R + x] !== a.i || !this._canDoor(a, x, z, d)) continue;
          const nx = x + DX[d];
          const nz = z + DZ[d];
          if (!inside(nx, nz)) continue;
          const t = nz * R + nx;
          if (this.occ[t] >= 0 || mark[t] === stamp || this.flags[t] & LT.CLEAR) continue;
          mark[t] = stamp;
          parent.set(t, -1);
          startOf.set(t, [z * R + x, d]);
          q[tail++] = t;
        }
      }
    }
    while (head < tail) {
      const t = q[head++];
      const x = t % R;
      const z = (t / R) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const nz = z + DZ[d];
        if (!inside(nx, nz)) continue;
        const n = nz * R + nx;
        const o = this.occ[n];
        if (o >= 0) {
          const B = this.areas[o];
          if (!B.alive || B.kind === AK.CORRIDOR || this._find(o) !== main || !this._canDoor(B, nx, nz, (d + 2) % 4)) continue;
          if (capped && this.deg[o] >= B.cap) continue;
          // Found it: walk back and carve.
          const path = [];
          let c = t;
          while (c !== -1) { path.push(c); c = parent.get(c); }
          path.reverse();
          const [inA, dirA] = startOf.get(path[0]);
          const A = this.areas[this.occ[inA]];
          let x0 = R; let z0 = R; let x1 = 0; let z1 = 0;
          for (const p of path) {
            const px = p % R;
            const pz = (p / R) | 0;
            x0 = Math.min(x0, px); z0 = Math.min(z0, pz); x1 = Math.max(x1, px + 1); z1 = Math.max(z1, pz + 1);
          }
          const k = this._add(AK.CORRIDOR, x0, z0, x1, z1);
          k.cap = 2;
          k.endA = A.i;
          k.endB = B.i;
          k.ceil = this.baseCeil;
          for (const p of path) this.occ[p] = k.i;
          this._door(A.i, k.i, [edgeOf(inA % R, (inA / R) | 0, dirA)], [[inA, path[0]]], dirA);
          this._door(k.i, B.i, [edgeOf(x, z, d)], [[t, n]], d);
          this.out.stats.emergency++;
          return true;
        }
        if (mark[n] === stamp || this.flags[n] & LT.CLEAR) continue;
        mark[n] = stamp;
        parent.set(n, t);
        q[tail++] = n;
      }
    }
    return false;
  }

  /** A few extra connections between rooms that are far apart in the tree. */
  _loops() {
    const share = L.loops[0] + this.rng() * (L.loops[1] - L.loops[0]);
    const target = Math.max(1, Math.round(this.out.stats.rooms * share));
    const rng = this.rng;
    const pool = this.cands.filter((c) => !c.used);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    let made = 0;
    for (const c of pool) {
      if (made >= target) break;
      if (!this._canTake(c)) continue;
      if (this._hops(c.a, c.b, L.loopMinHops) < L.loopMinHops) continue;
      c.used = true;
      const before = this.areas.length;
      this._commit(c);
      made++;
      // Some loop corridors are crawlspaces (never the only way anywhere).
      if (this.areas.length > before) {
        const k = this.areas[before];
        if (k.dir >= 0 && k.lanes.length === 1 && k.len <= H.crawlMaxLength && rng() < H.crawlChance) k.crawl = true;
      }
    }
    this.out.stats.loops = made;
  }

  /** Rooms between two areas through the current doors (capped). */
  _hops(a, b, cap) {
    const seen = new Map([[a, 0]]);
    const q = [a];
    for (let i = 0; i < q.length; i++) {
      const cur = q[i];
      const dist = /** @type {number} */ (seen.get(cur));
      if (cur === b) return dist;
      if (dist >= cap) continue;
      for (const di of this.areas[cur].doors) {
        const d = this.doors[di];
        if (!d.edges.length) continue;
        const n = d.a === cur ? d.b : d.a;
        if (seen.has(n)) continue;
        // Corridors don't count as a room.
        seen.set(n, dist + (this.areas[n].kind === AK.CORRIDOR ? 0 : 1));
        q.push(n);
      }
    }
    return cap;
  }

  // ----------------------------------------------------------------------------------------
  // Heights, stairs and ramps
  // ----------------------------------------------------------------------------------------

  _q2(v) {
    return Math.round(v / H.step) * H.step;
  }

  /** Floors and ceilings per area; rooms that can't fit their stairs are flattened. */
  _heights() {
    const rng = this.rng;
    const B = this.B;
    const stats = this.out.stats;
    for (const a of this.areas) {
      if (!a.alive) continue;
      if (a.kind === AK.CORRIDOR) {
        if (a.crawl) {
          a.ceil = H.crawlCeiling;
          stats.crawl++;
        } else if (!a.diagonal && rng() < H.lowCorridor) {
          a.low = true;
          a.ceil = this._q2(H.lowCeiling[0] + rng() * (H.lowCeiling[1] - H.lowCeiling[0]));
          stats.low++;
        } else {
          a.ceil = Math.min(this.baseCeil, 2.8);
        }
        continue;
      }
      if (a.kind !== AK.ROOM || a.plain) continue;
      a.ramps = rng() < H.rampNotStairs;
      const small = a.w < 4 || a.h < 4;
      const roll = rng();
      if (!small && roll < B.sunken) {
        a.floor = -this._q2(H.sunkenDepth[0] + rng() * (H.sunkenDepth[1] - H.sunkenDepth[0]));
      } else if (!small && roll < B.sunken + B.raised) {
        a.floor = this._q2(H.raisedHeight[0] + rng() * (H.raisedHeight[1] - H.raisedHeight[0]));
      }
      if (rng() < B.tall * (a.w * a.h >= 64 ? 1.6 : 0.7)) {
        a.tall = true;
        a.ceil = this._q2(this.baseCeil + H.tallExtra[0] + rng() * (H.tallExtra[1] - H.tallExtra[0]));
      } else if (a.floor > 0) {
        a.ceil = this._q2(a.floor + this.baseCeil);
      }
    }
    // Flatten rooms whose stairs don't fit (or, for a room at floor level, the raised
    // neighbour that asked for them); repeat until nothing changes.
    const flatten = (x) => {
      x.floor = 0;
      if (!x.tall) x.ceil = this.baseCeil;
    };
    for (let iter = 0; iter < 12; iter++) {
      let changed = false;
      for (const a of this.areas) {
        if (!a.alive || a.kind !== AK.ROOM) continue;
        const bad = this._rampFailure(a);
        if (!bad) continue;
        if (Math.abs(a.floor) > EPS) flatten(a);
        else {
          const other = this.areas[bad.a === a.i ? bad.b : bad.a];
          if (other.kind === AK.ROOM) flatten(other);
        }
        changed = true;
      }
      if (!changed) break;
    }
    // Corridors join the levels of the rooms at their ends: flat at a shared level, or (when
    // straight and long enough) a smooth slope, so the rooms need no stairs.
    for (const a of this.areas) {
      if (!a.alive || a.kind !== AK.CORRIDOR) continue;
      const A = this.areas[a.endA];
      const Bm = this.areas[a.endB];
      const la = A.kind === AK.ROOM ? A.floor : 0;
      const lb = Bm.kind === AK.ROOM ? Bm.floor : 0;
      if (Math.abs(la - lb) < EPS) {
        a.levelA = la;
        a.levelB = lb;
      } else if (a.dir >= 0 && !a.crawl && Math.abs(la - lb) <= 0.55 * a.len && rng() < H.slopedCorridor) {
        a.levelA = la;
        a.levelB = lb;
        stats.slopes++;
      }
      if (!a.crawl && !a.low) a.ceil = Math.max(a.levelA, a.levelB) + Math.min(this.baseCeil, 2.8);
      else if (a.low) a.ceil += Math.max(a.levelA, a.levelB);
      else a.ceil = Math.max(a.levelA, a.levelB) + H.crawlCeiling;
    }
    // A room with stairs up to a higher door needs the headroom over its top step.
    for (const a of this.areas) {
      if (!a.alive || a.kind !== AK.ROOM) continue;
      let top = a.floor;
      for (const di of a.doors) if (this.doors[di].edges.length) top = Math.max(top, this._doorLevel(this.doors[di]));
      if (a.ceil < top + 2.4) a.ceil = this._q2(top + 2.6);
    }
    for (const a of this.areas) {
      if (!a.alive || a.kind !== AK.ROOM) continue;
      if (a.floor < -EPS) stats.sunken++;
      if (a.floor > EPS) stats.raised++;
      if (a.tall) stats.tall++;
    }
  }

  /** The level a door sits at, seen from area `a`. */
  _doorLevel(d) {
    const A = this.areas[d.a];
    const Bm = this.areas[d.b];
    const lvl = (x, other) => {
      if (x.kind === AK.ROOM) return null;
      if (x.kind === AK.CORRIDOR) return x.endA === other.i ? x.levelA : x.levelB;
      return 0;
    };
    const la = lvl(A, Bm);
    const lb = lvl(Bm, A);
    if (la !== null) return la;
    if (lb !== null) return lb;
    return Math.max(A.floor, Bm.floor);
  }

  /** The first door whose stairs don't fit in this room (dry run), or null. */
  _rampFailure(a) {
    const stamp = ++this._stamp;
    for (const di of a.doors) {
      const d = this.doors[di];
      if (!d.edges.length) continue;
      const lvl = this._doorLevel(d);
      if (Math.abs(lvl - a.floor) < EPS) continue;
      if (!this._rampStrips(a, d, lvl, stamp, null)) return d;
    }
    return null;
  }

  /**
   * Stairs (or a ramp) from each tile of a door into room `a`, climbing from the door's level
   * to the room's floor. With `write` null only checks and marks the scratch array.
   */
  _rampStrips(a, d, lvl, stamp, write) {
    const mark = this._mark;
    const delta = a.floor - lvl;
    const k = Math.max(1, Math.ceil(Math.abs(delta) / H.maxRise - 1e-6));
    for (const pair of d.ins) {
      const tIn = d.a === a.i ? pair[0] : pair[1];
      const tOut = d.a === a.i ? pair[1] : pair[0];
      const ix = tIn % R;
      const iz = (tIn / R) | 0;
      const ox = tOut % R;
      const oz = (tOut / R) | 0;
      const din = ox === ix ? (oz < iz ? 2 : 0) : (ox < ix ? 1 : 3);
      // k tiles of stairs and a landing, all inside the room and unclaimed.
      for (let j = 0; j <= k; j++) {
        const x = ix + DX[din] * j;
        const z = iz + DZ[din] * j;
        if (x < a.x0 || z < a.z0 || x >= a.x1 || z >= a.z1) return false;
        const t = z * R + x;
        if (this.occ[t] !== a.i || mark[t] === stamp) return false;
        if (write && this.flags[t] & (LT.CLEAR | LT.DEAD | LT.HOLE | LT.PLATFORM)) return false;
      }
      for (let j = 0; j <= k; j++) {
        const x = ix + DX[din] * j;
        const z = iz + DZ[din] * j;
        const t = z * R + x;
        mark[t] = stamp;
        if (!write) continue;
        this.flags[t] |= LT.CLEAR;
        if (j === k) continue;
        const near = lvl + (delta * j) / k;
        const far = lvl + (delta * (j + 1)) / k;
        write(t, din, near, far);
      }
    }
    return true;
  }

  /** Set a ramp tile running in direction `din` from height `near` to `far`. */
  _setRamp(t, din, near, far, slope) {
    const out = this.out;
    if (din === 1 || din === 3) {
      out.ramp[t] = RAMP.X;
      if (din === 1) { out.fa[t] = near; out.fb[t] = far; }
      else { out.fa[t] = far; out.fb[t] = near; }
    } else {
      out.ramp[t] = RAMP.Z;
      if (din === 2) { out.fa[t] = near; out.fb[t] = far; }
      else { out.fa[t] = far; out.fb[t] = near; }
    }
    if (slope) this.flags[t] |= LT.SLOPE;
  }

  /** Base floor and ceiling of every tile. */
  _fillTiles() {
    const out = this.out;
    for (let t = 0; t < R * R; t++) {
      const o = this.occ[t];
      if (o < 0) {
        this.flags[t] |= LT.VOID;
        continue;
      }
      const a = this.areas[o];
      out.fa[t] = a.floor;
      out.fb[t] = a.floor;
      out.ceil[t] = a.ceil;
    }
    // Corridors: flat at their level or a slope from end to end.
    for (const a of this.areas) {
      if (!a.alive || a.kind !== AK.CORRIDOR) continue;
      if (Math.abs(a.levelA - a.levelB) < EPS) {
        this._corridorTiles(a, (t) => { out.fa[t] = a.levelA; out.fb[t] = a.levelA; });
        continue;
      }
      for (const lane of a.lanes) {
        for (let j = 0; j < lane.length; j++) {
          const near = a.levelA + ((a.levelB - a.levelA) * j) / lane.length;
          const far = a.levelA + ((a.levelB - a.levelA) * (j + 1)) / lane.length;
          this._setRamp(lane[j], a.dir, near, far, true);
          out.ceil[lane[j]] = this._q2(Math.max(near, far) + (a.low ? a.ceil - Math.max(a.levelA, a.levelB) : Math.min(this.baseCeil, 2.8)));
        }
      }
    }
    // Diagonal corridors keep their walls; they're flat.
    for (const a of this.areas) {
      if (!a.alive || !a.diagonal) continue;
      for (const [[ax, az], [bx, bz]] of a.lines) {
        out.segs.push({
          ax: (this.rx * R + ax) * TILE, az: (this.rz * R + az) * TILE,
          bx: (this.rx * R + bx) * TILE, bz: (this.rz * R + bz) * TILE,
          bot: a.levelA, top: a.ceil, style: WALL_STYLE.PAPER, area: a.i,
        });
      }
    }
  }

  /** Visit every tile of a corridor (they're scattered; use the bounding box). */
  _corridorTiles(a, fn) {
    for (let z = a.z0; z < a.z1; z++) for (let x = a.x0; x < a.x1; x++) if (this.occ[z * R + x] === a.i) fn(z * R + x);
  }

  /** Build every room's stairs. */
  _ramps() {
    let n = 0;
    for (const a of this.areas) {
      if (!a.alive || a.kind !== AK.ROOM || Math.abs(a.floor) < EPS && !a.doors.some((di) => Math.abs(this._doorLevel(this.doors[di]) - a.floor) > EPS)) continue;
      const stamp = ++this._stamp;
      for (const di of a.doors) {
        const d = this.doors[di];
        if (!d.edges.length) continue;
        const lvl = this._doorLevel(d);
        if (Math.abs(lvl - a.floor) < EPS) continue;
        const ok = this._rampStrips(a, d, lvl, stamp, (t, din, near, far) => this._setRamp(t, din, near, far, a.ramps));
        if (ok) n++;
      }
    }
    this.out.stats.stairs = n;
  }

  // ----------------------------------------------------------------------------------------
  // Inside rooms: platforms, wall stubs, diagonal cuts, pits
  // ----------------------------------------------------------------------------------------

  _rooms() {
    const rng = this.rng;
    const B = this.B;
    for (const a of this.areas) {
      if (!a.alive) continue;
      // Doorway approaches stay clear in every kind of area.
      for (const di of a.doors) {
        const d = this.doors[di];
        if (!d.edges.length) continue;
        for (const pair of d.ins) {
          const t = d.a === a.i ? pair[0] : pair[1];
          this.flags[t] |= LT.CLEAR;
          const o = d.a === a.i ? pair[1] : pair[0];
          const din = this._inwardDir(t, o);
          const x = (t % R) + DX[din];
          const z = ((t / R) | 0) + DZ[din];
          if (x >= a.x0 && z >= a.z0 && x < a.x1 && z < a.z1 && this.occ[z * R + x] === a.i) this.flags[z * R + x] |= LT.CLEAR;
        }
      }
    }
    for (const a of this.areas) {
      if (a.alive && a.kind === AK.OPEN) {
        this._expanse(a);
        continue;
      }
      if (!a.alive || a.plain || (a.kind !== AK.ROOM && a.kind !== AK.POOL)) continue;
      const room = a.kind === AK.ROOM;
      if (room && a.w >= 8 && a.h >= 8 && rng() < B.platform) this._platform(a);
      if (room && a.w >= 5 && a.h >= 5 && rng() < L.stubs.chance * B.stubs) this._stubs(a);
      if (a.w >= 4 && a.h >= 4) this._corners(a);
      if (a.w >= 9 && a.h >= 9 && rng() < L.cuts.partition) this._partition(a);
      if (room && !a.platform && a.w >= 5 && a.h >= 5 && rng() < B.pits * (a.w * a.h >= 49 ? 1.5 : 0.8)) this._pits(a);
    }
  }

  /**
   * The inside of an open expanse: free-standing walls (straight or L-shaped) scattered about,
   * each kept clear of every other and of the outer walls, so none of them can ever wall
   * anything off; a few angled walls and cut corners; pillars (by kind, in ChunkGenerator).
   */
  _expanse(a) {
    const rng = this.rng;
    const O = L.open;
    const style = a.openStyle || 'bare';
    const V = R + 1;
    const used = this._vUsed || (this._vUsed = new Int32Array(V * V));
    const stamp = (this._vStamp = (this._vStamp || 0) + 1);
    const want = Math.round((a.w * a.h) / O.wallEvery[style]);
    const bad = (t) => this.occ[t] !== a.i || this.flags[t] & (LT.CLEAR | LT.DEAD | LT.HOLE | LT.PLATFORM | LT.CUT) || this.out.ramp[t];
    let placed = 0;
    const pts = [];
    for (let s = 0; s < want * 4 && placed < want; s++) {
      pts.length = 0;
      const len = O.wallLength[0] + Math.floor(rng() * (O.wallLength[1] - O.wallLength[0] + 1));
      const horiz = rng() < 0.5;
      let x = a.x0 + 2 + Math.floor(rng() * Math.max(1, a.w - 4));
      let z = a.z0 + 2 + Math.floor(rng() * Math.max(1, a.h - 4));
      pts.push([x, z]);
      let dx = horiz ? 1 : 0;
      let dz = horiz ? 0 : 1;
      if (rng() < 0.5) { dx = -dx; dz = -dz; }
      for (let i = 0; i < len; i++) { x += dx; z += dz; pts.push([x, z]); }
      if (rng() < O.lShape) {
        const side = rng() < 0.5 ? 1 : -1;
        const ex = dz * side;
        const ez = dx * side;
        const leg = 2 + Math.floor(rng() * 3);
        for (let i = 0; i < leg; i++) { x += ex; z += ez; pts.push([x, z]); }
      }
      // Two tiles inside the outer walls, and no closer than two grid steps to another wall.
      let ok = true;
      for (const [px, pz] of pts) {
        if (px < a.x0 + 2 || pz < a.z0 + 2 || px > a.x1 - 2 || pz > a.z1 - 2) { ok = false; break; }
        for (let oz = -1; oz <= 1 && ok; oz++) for (let ox = -1; ox <= 1; ox++) if (used[(pz + oz) * V + px + ox] === stamp) { ok = false; break; }
        if (!ok) break;
      }
      if (!ok) continue;
      // Every edge it runs along must be between two ordinary tiles of this room.
      const edges = [];
      for (let i = 0; i + 1 < pts.length && ok; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[i + 1];
        if (z0 === z1) {
          const ex = Math.min(x0, x1);
          if (bad((z0 - 1) * R + ex) || bad(z0 * R + ex)) ok = false;
          edges.push(hEdge(ex, z0));
        } else {
          const ez = Math.min(z0, z1);
          if (bad(ez * R + x0 - 1) || bad(ez * R + x0)) ok = false;
          edges.push(vEdge(x0, ez));
        }
      }
      if (!ok) continue;
      for (const [px, pz] of pts) used[pz * V + px] = stamp;
      for (const e of edges) { if (e & 1) this.out.vWall[e >> 1] = 1; else this.out.hWall[e >> 1] = 1; }
      placed++;
    }
    // A few walls at odd angles, and some cut corners.
    const angled = style === 'office' ? 2 + Math.floor(rng() * 4) : Math.floor(rng() * 3);
    for (let i = 0; i < angled; i++) this._partition(a);
    this._corners(a);
  }

  _inwardDir(tIn, tOut) {
    const ix = tIn % R;
    const iz = (tIn / R) | 0;
    const ox = tOut % R;
    const oz = (tOut / R) | 0;
    return ox === ix ? (oz < iz ? 2 : 0) : (ox < ix ? 1 : 3);
  }

  /** Side heights of a tile (like ChunkGenerator's sideHeights). */
  _sideH(t, side, out) {
    const a = this.out.fa[t];
    const b = this.out.fb[t];
    const r = this.out.ramp[t];
    if (r === RAMP.X) {
      if (side === 1) { out[0] = b; out[1] = b; } else if (side === 3) { out[0] = a; out[1] = a; } else { out[0] = a; out[1] = b; }
    } else if (r === RAMP.Z) {
      if (side === 2) { out[0] = b; out[1] = b; } else if (side === 0) { out[0] = a; out[1] = a; } else { out[0] = a; out[1] = b; }
    } else { out[0] = a; out[1] = a; }
  }

  _internalWall(x, z, d) {
    const e = edgeOf(x, z, d);
    return (e & 1 ? this.out.vWall[e >> 1] : this.out.hWall[e >> 1]) !== 0;
  }

  /** Can every walkable tile of the room (and every doorway) still reach every other? */
  _roomConnected(a) {
    const q = this._q;
    const mark = this._mark;
    const stamp = ++this._stamp;
    const walk = (t) => this.occ[t] === a.i && !(this.flags[t] & (LT.HOLE | LT.DEAD | LT.SEALED | LT.PROP));
    let start = -1;
    let total = 0;
    for (let z = a.z0; z < a.z1; z++) {
      for (let x = a.x0; x < a.x1; x++) {
        const t = z * R + x;
        if (!walk(t)) continue;
        total++;
        if (start < 0) start = t;
      }
    }
    if (start < 0) return false;
    let head = 0;
    let tail = 0;
    q[tail++] = start;
    mark[start] = stamp;
    while (head < tail) {
      const t = q[head++];
      const x = t % R;
      const z = (t / R) | 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const nz = z + DZ[d];
        if (nx < a.x0 || nz < a.z0 || nx >= a.x1 || nz >= a.z1) continue;
        const n = nz * R + nx;
        if (mark[n] === stamp || !walk(n) || this._internalWall(x, z, d)) continue;
        this._sideH(t, d, this._sa);
        this._sideH(n, (d + 2) % 4, this._sb);
        if (Math.abs(this._sa[0] - this._sb[0]) > 0.05 || Math.abs(this._sa[1] - this._sb[1]) > 0.05) continue;
        mark[n] = stamp;
        q[tail++] = n;
      }
    }
    return tail === total;
  }

  /** A raised platform along one wall, with stairs up from the room floor. */
  _platform(a) {
    const rng = this.rng;
    const side = Math.floor(rng() * 4);
    const hgt = this._q2(H.platformHeight[0] + rng() * (H.platformHeight[1] - H.platformHeight[0]));
    const across = side === 0 || side === 2 ? a.h : a.w;
    const along = side === 0 || side === 2 ? a.w : a.h;
    const depth = Math.min(5, Math.max(3, Math.floor(across * (0.3 + rng() * 0.15))));
    const len = Math.max(4, Math.floor(along * (0.6 + rng() * 0.4)));
    const off = Math.floor(rng() * (along - len + 1));
    const tiles = [];
    for (let i = 0; i < len; i++) {
      for (let j = 0; j < depth; j++) {
        let x;
        let z;
        if (side === 0) { x = a.x0 + off + i; z = a.z0 + j; }
        else if (side === 2) { x = a.x0 + off + i; z = a.z1 - 1 - j; }
        else if (side === 3) { x = a.x0 + j; z = a.z0 + off + i; }
        else { x = a.x1 - 1 - j; z = a.z0 + off + i; }
        const t = z * R + x;
        if (this.flags[t] & (LT.CLEAR | LT.DEAD | LT.CUT) || this.out.ramp[t]) return;
        tiles.push(t);
      }
    }
    // Stairs from the room floor up to the platform's inner edge, somewhere along it.
    const din = (side + 2) % 4;
    const k = Math.max(1, Math.ceil(hgt / H.maxRise - 1e-6));
    const at = 1 + Math.floor(rng() * Math.max(1, len - 2));
    let sx;
    let sz;
    if (side === 0) { sx = a.x0 + off + at; sz = a.z0 + depth; }
    else if (side === 2) { sx = a.x0 + off + at; sz = a.z1 - 1 - depth; }
    else if (side === 3) { sx = a.x0 + depth; sz = a.z0 + off + at; }
    else { sx = a.x1 - 1 - depth; sz = a.z0 + off + at; }
    const strip = [];
    for (let j = 0; j <= k; j++) {
      const x = sx + DX[din] * j;
      const z = sz + DZ[din] * j;
      if (x < a.x0 || z < a.z0 || x >= a.x1 || z >= a.z1) return;
      const t = z * R + x;
      if (this.occ[t] !== a.i || this.flags[t] & (LT.CLEAR | LT.DEAD | LT.CUT) || this.out.ramp[t]) return;
      strip.push(t);
    }
    const out = this.out;
    const top = a.floor + hgt;
    for (const t of tiles) {
      this.flags[t] |= LT.PLATFORM;
      out.fa[t] = top;
      out.fb[t] = top;
    }
    for (let j = 0; j < k; j++) this._setRamp(strip[j], din, top - (hgt * j) / k, top - (hgt * (j + 1)) / k, a.ramps);
    for (const t of strip) this.flags[t] |= LT.CLEAR;
    if (!this._roomConnected(a)) {
      for (const t of tiles) { this.flags[t] &= ~LT.PLATFORM; out.fa[t] = a.floor; out.fb[t] = a.floor; }
      for (const t of strip) { out.ramp[t] = 0; out.fa[t] = a.floor; out.fb[t] = a.floor; this.flags[t] &= ~(LT.CLEAR | LT.SLOPE); }
      return;
    }
    // Headroom on the platform.
    if (a.ceil < top + 2.4) {
      a.ceil = this._q2(top + 2.6);
      for (let z = a.z0; z < a.z1; z++) for (let x = a.x0; x < a.x1; x++) if (this.occ[z * R + x] === a.i) out.ceil[z * R + x] = a.ceil;
    }
    a.platform = true;
    this.out.stats.platforms++;
  }

  /** Short wall stubs from a wall into the room. */
  _stubs(a) {
    const rng = this.rng;
    const [lo, hi] = L.stubs.count;
    const n = lo + Math.floor(rng() * (hi - lo + 1));
    for (let s = 0; s < n; s++) {
      const side = Math.floor(rng() * 4);
      const vertical = side === 0 || side === 2;
      // A vertical stub runs along x = line from the north or south wall.
      const lineLo = (vertical ? a.x0 : a.z0) + 2;
      const lineHi = (vertical ? a.x1 : a.z1) - 2;
      if (lineHi <= lineLo) continue;
      const line = lineLo + Math.floor(rng() * (lineHi - lineLo));
      const depth = vertical ? a.h : a.w;
      const len = 1 + Math.floor(rng() * Math.max(1, depth - 3));
      const edges = [];
      let bad = false;
      for (let i = 0; i < len && !bad; i++) {
        const k = side === 0 ? a.z0 + i : side === 2 ? a.z1 - 1 - i : side === 3 ? a.x0 + i : a.x1 - 1 - i;
        let e;
        let t1;
        let t2;
        if (vertical) { e = vEdge(line, k); t1 = k * R + line - 1; t2 = k * R + line; }
        else { e = hEdge(k, line); t1 = (line - 1) * R + k; t2 = line * R + k; }
        if (this.flags[t1] & LT.CLEAR || this.flags[t2] & LT.CLEAR || this.out.ramp[t1] || this.out.ramp[t2]) bad = true;
        if (this.occ[t1] !== a.i || this.occ[t2] !== a.i) bad = true;
        edges.push(e);
      }
      if (bad) continue;
      for (const e of edges) { if (e & 1) this.out.vWall[e >> 1] = 1; else this.out.hWall[e >> 1] = 1; }
      if (!this._roomConnected(a)) for (const e of edges) { if (e & 1) this.out.vWall[e >> 1] = 0; else this.out.hWall[e >> 1] = 0; }
    }
  }

  /**
   * Cut room corners with diagonal walls at random angles. Tiles behind the wall (or too close
   * to it to stand in) are dead; tiles it crosses are marked so nothing is placed through it.
   */
  _corners(a) {
    const rng = this.rng;
    const C = L.cuts;
    for (let c = 0; c < 4; c++) {
      if (rng() >= C.corner) continue;
      const la = C.leg[0] + rng() * (Math.min(C.leg[1], a.w * 0.5) - C.leg[0]);
      const lb = C.leg[0] + rng() * (Math.min(C.leg[1], a.h * 0.5) - C.leg[0]);
      if (la < C.leg[0] || lb < C.leg[0]) continue;
      const cx = c & 1 ? a.x1 : a.x0;
      const cz = c & 2 ? a.z1 : a.z0;
      const sx = c & 1 ? -1 : 1;
      const sz = c & 2 ? -1 : 1;
      const P = [cx + sx * la, cz];
      const Q = [cx, cz + sz * lb];
      this._cutLine(a, P, Q, [cx, cz], true);
    }
  }

  /** A free-standing wall inside the room at a random (never axis-aligned) angle. */
  _partition(a) {
    const rng = this.rng;
    const C = L.cuts;
    const len = C.partitionLength[0] + rng() * (C.partitionLength[1] - C.partitionLength[0]);
    const ang = (Math.floor(rng() * 4) * Math.PI) / 2 + (0.3 + rng() * 0.97);
    const mx = a.x0 + 3 + rng() * (a.w - 6);
    const mz = a.z0 + 3 + rng() * (a.h - 6);
    const hx = (Math.cos(ang) * len) / 2;
    const hz = (Math.sin(ang) * len) / 2;
    this._cutLine(a, [mx - hx, mz - hz], [mx + hx, mz + hz], null, false);
  }

  /**
   * Apply a diagonal wall P→Q in room `a`. With `corner` set it's a corner cut: everything on the
   * corner's side of the line is dead. Otherwise it's a free-standing wall: tiles too close to
   * it are dead. Reverts (and returns false) if it would block anything that must stay clear or
   * split the room.
   */
  _cutLine(a, P, Q, corner, isCorner) {
    const dx = Q[0] - P[0];
    const dz = Q[1] - P[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return false;
    const nx = -dz / len;
    const nz = dx / len;
    // Normal points away from the corner (into the room).
    let sign = 1;
    if (corner) {
      const s = (corner[0] - P[0]) * nx + (corner[1] - P[1]) * nz;
      sign = s > 0 ? -1 : 1;
    }
    const dead = [];
    const cut = [];
    const bx0 = Math.max(a.x0, Math.floor(Math.min(P[0], Q[0])) - 1);
    const bz0 = Math.max(a.z0, Math.floor(Math.min(P[1], Q[1])) - 1);
    const bx1 = Math.min(a.x1, Math.ceil(Math.max(P[0], Q[0])) + 1);
    const bz1 = Math.min(a.z1, Math.ceil(Math.max(P[1], Q[1])) + 1);
    for (let z = bz0; z < bz1; z++) {
      for (let x = bx0; x < bx1; x++) {
        const t = z * R + x;
        if (this.occ[t] !== a.i) continue;
        const px = x + 0.5 - P[0];
        const pz = z + 0.5 - P[1];
        const along = (px * dx + pz * dz) / (len * len);
        const side = (px * nx + pz * nz) * sign;
        let isDead;
        let dist;
        if (isCorner) {
          dist = side;
          isDead = side < 0.28;
        } else {
          const ca = Math.max(0, Math.min(1, along));
          dist = Math.hypot(P[0] + dx * ca - (x + 0.5), P[1] + dz * ca - (z + 0.5));
          isDead = dist < 0.3;
        }
        if (isDead) dead.push(t);
        else if ((isCorner ? dist : dist) < 0.72 && along > -0.2 && along < 1.2) cut.push(t);
      }
    }
    if (!dead.length) return false;
    const room = a.w * a.h;
    if (dead.length > room * 0.3) return false;
    for (const t of dead.concat(cut)) {
      if (this.flags[t] & (LT.CLEAR | LT.PLATFORM | LT.DEAD) || this.out.ramp[t]) return false;
    }
    for (const t of dead) this.flags[t] |= LT.DEAD;
    for (const t of cut) this.flags[t] |= LT.CUT;
    if (!this._roomConnected(a)) {
      for (const t of dead) this.flags[t] &= ~LT.DEAD;
      for (const t of cut) this.flags[t] &= ~LT.CUT;
      return false;
    }
    const X0 = this.rx * R;
    const Z0 = this.rz * R;
    this.out.segs.push({
      ax: (X0 + P[0]) * TILE, az: (Z0 + P[1]) * TILE, bx: (X0 + Q[0]) * TILE, bz: (Z0 + Q[1]) * TILE,
      bot: a.floor, top: a.ceil, style: a.style, area: a.i,
    });
    this.out.stats.cuts++;
    return true;
  }

  /** Pits: a waffle grid of holes, a big hole with a ledge (maybe a bridge), or scattered holes. */
  _pits(a) {
    const rng = this.rng;
    const P = L.pits;
    const depth = rng() < P.shallowShare
      ? P.shallow[0] + rng() * (P.shallow[1] - P.shallow[0])
      : P.deep[0] + rng() * (P.deep[1] - P.deep[0]);
    const pattern = pickKey(P.patterns, rng());
    const holes = [];
    const ok = (t) => this.occ[t] === a.i && !(this.flags[t] & (LT.CLEAR | LT.DEAD | LT.CUT | LT.PLATFORM | LT.HOLE)) && !this.out.ramp[t];
    const ix0 = a.x0 + 1;
    const iz0 = a.z0 + 1;
    const ix1 = a.x1 - 1;
    const iz1 = a.z1 - 1;
    if (pattern === 'waffle') {
      const cell = a.w >= 9 && a.h >= 9 && rng() < 0.6 ? 2 : 1;
      for (let z = iz0; z + cell <= iz1; z += cell + 1) {
        for (let x = ix0; x + cell <= ix1; x += cell + 1) {
          const cellTiles = [];
          let fine = true;
          for (let j = 0; j < cell && fine; j++) for (let i = 0; i < cell && fine; i++) {
            const t = (z + j) * R + x + i;
            if (!ok(t)) fine = false;
            else cellTiles.push(t);
          }
          if (fine) holes.push(...cellTiles);
        }
      }
    } else if (pattern === 'ledge' || pattern === 'bridge') {
      const bridge = pattern === 'bridge';
      const alongX = a.w >= a.h;
      const mid = alongX ? (iz0 + iz1) >> 1 : (ix0 + ix1) >> 1;
      for (let z = iz0; z < iz1; z++) {
        for (let x = ix0; x < ix1; x++) {
          if (bridge && (alongX ? z === mid : x === mid)) continue;
          const t = z * R + x;
          if (ok(t)) holes.push(t);
        }
      }
    } else {
      const tries = Math.floor((a.w * a.h) / 5);
      for (let k = 0; k < tries; k++) {
        const w = 1 + Math.floor(rng() * 2);
        const h = 1 + Math.floor(rng() * 2);
        const x = ix0 + Math.floor(rng() * Math.max(1, ix1 - ix0 - w + 1));
        const z = iz0 + Math.floor(rng() * Math.max(1, iz1 - iz0 - h + 1));
        const cellTiles = [];
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) cellTiles.push((z + j) * R + x + i);
        if (!cellTiles.every(ok)) continue;
        // Holes accumulate: each one is kept only if the room still holds together with it.
        for (const t of cellTiles) this.flags[t] |= LT.HOLE;
        if (this._roomConnected(a)) holes.push(...cellTiles);
        else for (const t of cellTiles) this.flags[t] &= ~LT.HOLE;
      }
    }
    if (holes.length < 2) return;
    const out = this.out;
    const bottom = this._q2(a.floor - depth);
    for (const t of holes) this.flags[t] |= LT.HOLE;
    if (!this._roomConnected(a)) {
      for (const t of holes) this.flags[t] &= ~LT.HOLE;
      return;
    }
    for (const t of holes) { out.fa[t] = bottom; out.fb[t] = bottom; }
    a.pit = pattern;
    this.out.stats.pits++;
    // A deep pit wants a tall room over it.
    if (depth > 5 && !a.tall && this.rng() < 0.5) {
      a.tall = true;
      a.ceil = this._q2(a.ceil + 2 + this.rng() * 3);
      for (let z = a.z0; z < a.z1; z++) for (let x = a.x0; x < a.x1; x++) if (this.occ[z * R + x] === a.i) out.ceil[z * R + x] = a.ceil;
    }
  }

  // ----------------------------------------------------------------------------------------
  // Set pieces
  // ----------------------------------------------------------------------------------------

  /** A few ordinary rooms become one of the set pieces. */
  _scenes() {
    const rng = this.rng;
    const S = L.scenes;
    for (const a of this.areas) {
      if (!a.alive || a.kind !== AK.ROOM || a.plain || a.pit || a.platform || Math.abs(a.floor) > EPS) continue;
      if (rng() >= S.chance) continue;
      const w = a.w;
      const h = a.h;
      const opts = [];
      if (w >= 10 && h >= 10) opts.push(SCENE.HOUSE, SCENE.HOUSE);
      if (w >= 5 && h >= 5 && w <= 12 && h <= 12) opts.push(SCENE.XMAS);
      if (w >= 5 && h >= 5) opts.push(SCENE.BOOKS, SCENE.LADDER);
      if (w >= 4 && h >= 4) opts.push(SCENE.WINDOW);
      if (!opts.length) continue;
      const kind = opts[Math.floor(rng() * opts.length)];
      if (this._scene(a, kind)) this.out.stats.scenes++;
    }
  }

  /** Raise a room's ceiling (tiles too) to at least `c`. */
  _raiseCeil(a, c) {
    if (a.ceil >= c) return;
    a.ceil = this._q2(c);
    a.tall = true;
    for (let z = a.z0; z < a.z1; z++) for (let x = a.x0; x < a.x1; x++) if (this.occ[z * R + x] === a.i) this.out.ceil[z * R + x] = a.ceil;
  }

  /** The cardinal direction from (x, z) toward the room's first door. */
  _towardDoor(a, x, z) {
    const d = this.doors[a.doors.find((di) => this.doors[di].edges.length)];
    const [p, q] = d.ins[0];
    const t = d.a === a.i ? p : q;
    const dx = (t % R) - x;
    const dz = ((t / R) | 0) - z;
    return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : (dz > 0 ? 2 : 0);
  }

  _scene(a, kind) {
    const rng = this.rng;
    const free = (t) => this.occ[t] === a.i && !(this.flags[t] & (LT.CLEAR | LT.DEAD | LT.CUT | LT.HOLE | LT.PLATFORM | LT.PROP)) && !this.out.ramp[t];
    if (kind === SCENE.HOUSE) {
      // The house: 3 × 3 tiles in the middle third of the room, all in one chunk, a clear ring
      // round it.
      for (let k = 0; k < 12; k++) {
        const hx = a.x0 + 2 + Math.floor(rng() * (a.w - 6));
        const hz = a.z0 + 2 + Math.floor(rng() * (a.h - 6));
        if (hx % 16 < 1 || hx % 16 > 12 || hz % 16 < 1 || hz % 16 > 12) continue;
        let ok = true;
        for (let z = hz - 1; z <= hz + 3 && ok; z++) for (let x = hx - 1; x <= hx + 3 && ok; x++) ok = free(z * R + x);
        if (!ok) continue;
        const tiles = [];
        for (let z = hz; z < hz + 3; z++) for (let x = hx; x < hx + 3; x++) tiles.push(z * R + x);
        for (const t of tiles) this.flags[t] |= LT.PROP;
        if (!this._roomConnected(a)) {
          for (const t of tiles) this.flags[t] &= ~LT.PROP;
          continue;
        }
        a.scene = kind;
        a.sceneX = hx + 1;
        a.sceneZ = hz + 1;
        a.sceneDir = this._towardDoor(a, hx + 1, hz + 1);
        a.dark = true;
        this._raiseCeil(a, 8.5);
        return true;
      }
      return false;
    }
    if (kind === SCENE.XMAS) {
      const cx = (a.x0 + a.x1) >> 1;
      const cz = (a.z0 + a.z1) >> 1;
      const t = cz * R + cx;
      if (!free(t)) return false;
      this.flags[t] |= LT.PROP;
      if (!this._roomConnected(a)) {
        this.flags[t] &= ~LT.PROP;
        return false;
      }
      a.scene = kind;
      a.sceneX = cx;
      a.sceneZ = cz;
      a.sceneDir = this._towardDoor(a, cx, cz);
      a.dark = true;
      return true;
    }
    if (kind === SCENE.BOOKS) {
      const cx = a.x0 + 1 + Math.floor(rng() * (a.w - 2));
      const cz = a.z0 + 1 + Math.floor(rng() * (a.h - 2));
      if (!free(cz * R + cx)) return false;
      a.scene = kind;
      a.sceneX = cx;
      a.sceneZ = cz;
      a.sceneDir = Math.floor(rng() * 4);
      a.dim = true;
      return true;
    }
    // Ladder and window: against a wall with no door, on a tile nothing else wants.
    const sides = [0, 1, 2, 3].sort(() => rng() - 0.5);
    for (const side of sides) {
      const tiles = this._side(a, side).filter(([x, z]) => free(z * R + x));
      if (tiles.length < 3) continue;
      const [x, z] = tiles[1 + Math.floor(rng() * (tiles.length - 2))];
      a.scene = kind;
      a.sceneX = x;
      a.sceneZ = z;
      a.sceneDir = side;
      if (kind === SCENE.LADDER) this._raiseCeil(a, 6.6 + rng() * 1.4);
      else a.style = WALL_STYLE.WHITE;
      return true;
    }
    return false;
  }

  // ----------------------------------------------------------------------------------------
  // Finish
  // ----------------------------------------------------------------------------------------

  _finish() {
    const out = this.out;
    for (let t = 0; t < R * R; t++) {
      if (this.flags[t] & LT.VOID) continue;
      const floor = Math.max(out.fa[t], out.fb[t]);
      if (out.ceil[t] - floor < H.standClearance) this.flags[t] |= LT.CRAWL;
    }
    // Diagonal walls reach whatever the room's floor and ceiling ended up as.
    for (const sg of out.segs) {
      const a = this.areas[sg.area];
      if (!a) continue;
      sg.top = a.ceil;
      sg.style = a.style;
      sg.bot = a.kind === AK.CORRIDOR ? a.levelA : a.floor;
    }
  }
}

/** @param {Record<string, number>} table @param {number} roll */
function pickKey(table, roll) {
  let total = 0;
  for (const k in table) total += table[k];
  let r = roll * total;
  for (const k in table) {
    if (r < table[k]) return k;
    r -= table[k];
  }
  return Object.keys(table)[0];
}
