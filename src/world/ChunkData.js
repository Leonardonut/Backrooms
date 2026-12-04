import { CHUNK_TILES, CONFIG } from '../config.js';

const N = CHUNK_TILES;

/** Edge types. DROP blocks walking (railing / riser) but not sight or sound. */
export const EDGE = Object.freeze({ OPEN: 0, WALL: 1, DROP: 2 });

/** Per-edge flags (bitfield). */
export const EDGE_FLAG = Object.freeze({
  /** Never knocked out by the connectivity repair (anomaly room shells, loop corridor). */
  PROTECTED: 1,
  /** Manila room wallpaper: wrong shade, rotated pattern. */
  MANILA: 2,
  /** Rendered piece doesn't touch a floor (lintels, soffits): no damp stain at its base. */
  NO_STAIN: 4,
  /** A doorway: opening in a wall that gets a lintel when the wall is tall. */
  DOORWAY: 8,
  /** DROP edge that needs a railing on its upper side. */
  RAIL: 16,
  /** OPEN edge filled by a wall-with-a-small-door prop: only the middle 0.9 m is passable. */
  NARROW: 32,
});

/** Width of the opening in a NARROW edge (metres). */
export const NARROW_WIDTH = 0.9;

/** Light panel states stored per tile. */
export const LIGHT = Object.freeze({ NONE: 0, ON: 1, FLICKER: 2, DEAD: 3, BUZZ: 4, BLUE: 5 });

/** Per-tile flags (bitfield, 16 bits). */
export const TILE_FLAG = Object.freeze({
  HALL: 1,
  /** A pit: the floor is far below and drops fence it off. */
  HOLE: 2,
  ANOMALY: 4,
  RAMP: 8,
  NO_SPAWN: 16,
  LOOP: 32,
  /** Too low to stand: the player crouches through, entities can't follow. */
  CRAWL: 64,
  LANDMARK: 128,
  /** Solid ground between rooms: nothing is drawn, nothing goes there. */
  VOID: 256,
  /** A diagonal wall crosses this tile (or it's behind one). */
  CUT: 512,
  /** The ramp on this tile is a smooth slope, not steps. */
  SLOPE: 1024,
});

/** Diagonal wall pieces per chunk. */
export const MAX_SEGMENTS = 48;

/** Anomaly room types stored per tile. */
export const ANOMALY = Object.freeze({ NONE: 0, PIT_ROOM: 1, SMALL_DOOR: 2, LOOP: 3, MANILA: 4, HUM: 5 });
/** Display names for ANOMALY values (F3 overlay). */
export const ANOMALY_NAMES = ['', 'The Pit Room', 'The Small Door', 'The Loop', 'The Manila Room', 'The Hum Room'];

/** Ramp direction: floorA → floorB along +X or +Z. */
export const RAMP = Object.freeze({ NONE: 0, X: 1, Z: 2 });

/** Prop types placed by the generator and lent from pools by Props. */
export const PROP = Object.freeze({
  NONE: 0,
  CHAIR: 1,
  STAIN: 2,
  OUTLET: 3,
  RED_DOOR: 4,
  SMALL_DOOR: 5,
  PAPER: 6,
});

/** Furniture types (instanced by Furniture.js). */
export const FURN = Object.freeze({
  DESK: 0,
  CRT: 1,
  CRT_ON: 2,
  CABINET: 3,
  CABINET_FALLEN: 4,
  BOXES: 5,
  BOXES_TALL: 6,
  BOXES_SPILLED: 7,
  SHELF: 8,
  CHAIR_STACK: 9,
  CHAIR_FALLEN: 10,
  COOLER: 11,
  WET_SIGN: 12,
  CONE: 13,
  MATTRESS: 14,
  TABLE: 15,
  TRIPOD: 16,
  COUCH: 17,
  PAPERS: 18,
  // Domestic furniture (warm wood and old upholstery).
  ARMCHAIR: 19,
  ARMCHAIR_PINK: 20,
  SOFA3: 21,
  WOOD_CHAIR: 22,
  STOOL: 23,
  CONSOLE_TABLE: 24,
  DINING_TABLE: 25,
  DRESSER: 26,
  DRESSER_TALL: 27,
  NIGHTSTAND: 28,
  BOOKCASE: 29,
  FLOOR_LAMP: 30,
  FLOOR_LAMP_ON: 31,
  TABLE_LAMP: 32,
  TABLE_LAMP_ON: 33,
  TV_CONSOLE: 34,
  CRATE: 35,
  DOOR: 36,
  // Things that shouldn't be indoors.
  POLE: 37,
  POSTER: 38,
  CABLE: 39,
  CABLE_B: 40,
  // Other places.
  HOTEL_DOOR: 41,
  EXIT_SIGN: 42,
  PLANT: 43,
  SUNBED: 44,
  STREET_LAMP: 45,
  BENCH: 46,
  TREE: 47,
  BUBBLE: 48,
  HOUSE: 49,
  SCONCE: 50,
  // Set pieces (see Layout SCENE).
  HOUSE_BLUE: 51,
  TOYS: 52,
  XMAS_TREE: 53,
  PRESENTS: 54,
  BOOKS: 55,
  DOORFRAME: 56,
  RADIATOR: 57,
  LADDER: 58,
  WALL_HOLE: 59,
  // The Async Foundation base.
  GENERATOR: 60,
  LOCKERS: 61,
  SANDBAGS: 62,
  ASYNC_SIGN: 63,
  FLOODLIGHT: 64,
  MAP_BOARD: 65,
  BARREL: 66,
  COT: 67,
  CONSOLE: 68,
  // The real world outside it.
  CAR_RED: 69,
  CAR_BLUE: 70,
  CAR_SILVER: 71,
  MAILBOX: 72,
  FENCE: 73,
  HYDRANT: 74,
  HOUSE_GREEN: 75,
  HOUSE_TAN: 76,
  // Async kit: the base, its outposts in the Backrooms, and its building.
  ELEC_CABINET: 77,
  OFFICE_CHAIR: 78,
  PORTAL_FRAME: 79,
  LOGO_PANEL: 80,
  SCAFFOLD: 81,
  TARP_CRATE: 82,
  BLUE_BARREL: 83,
  FLOOR_TILES: 84,
  LAB_BENCH: 85,
  WALL_CABINET: 86,
  WHITEBOARD: 87,
  VENDING: 88,
  RECEPTION: 89,
  GLASS_DOORS: 90,
  MED_SIGN: 91,
});
/** Number of FURN types. */
export const FURN_TYPES = 92;
/** Furniture slots per chunk (a heap alone can take 16; a hotel chunk has ~70 doors and lamps). */
export const MAX_FURNITURE = 160;

/** Themed zones a tile can belong to. */
export const ZONE = Object.freeze({ NONE: 0, POOL: 1, HOTEL: 2, COURTYARD: 3, DREAM: 4, BASE: 5, FACILITY: 6 });

/**
 * Wall surface styles (one per side of each wall piece). SKY0..2 are the dreamscape horizons,
 * SKY3 the real world's; BASE the painted blockwork of the Async Foundation base; FACILITY the
 * painted board-marked concrete of its building, LAB its white labs, TOWER the building's outside.
 */
export const WALL_STYLE = Object.freeze({ PAPER: 0, POOL: 1, HOTEL: 2, FACADE: 3, SKY0: 4, SKY1: 5, SKY2: 6, WHITE: 7, SKY3: 8, BASE: 9, FACILITY: 10, LAB: 11, TOWER: 12 });
/** Floor surface styles (ROAD / ROAD_B: the two lanes of a street, centre line between them). */
export const FLOOR_STYLE = Object.freeze({ CARPET: 0, POOL: 1, HOTEL: 2, GRASS: 3, CONCRETE: 4, ROAD: 5, MIRROR: 6, ROAD_B: 7, WOOD: 8, TERRAZZO: 9, TILE: 10 });
/** Ceiling surface styles. */
export const CEIL_STYLE = Object.freeze({ TILE: 0, POOL: 1, DARK: 2, SKY0: 3, SKY1: 4, SKY2: 5, HOTEL: 6, SKY3: 7, BASE: 8, GRID: 9, SLAB: 10 });

/** @param {number} s CEIL_STYLE @returns {boolean} open sky (a dreamscape, or the real world) */
export function isSkyCeiling(s) {
  return (s >= CEIL_STYLE.SKY0 && s <= CEIL_STYLE.SKY2) || s === CEIL_STYLE.SKY3;
}

/** @param {number} s a sky CEIL_STYLE @returns {number} its sky variant (3 is the real world) */
export function skyVariant(s) {
  return s === CEIL_STYLE.SKY3 ? 3 : s - CEIL_STYLE.SKY0;
}

/** @param {number} s a sky WALL_STYLE @returns {number} its sky variant */
export function wallSkyVariant(s) {
  return s === WALL_STYLE.SKY3 ? 3 : s - WALL_STYLE.SKY0;
}

/** Dreamscape variant that is the real world, not a dream. */
export const REAL_WORLD = 3;

/**
 * Is tile t of chunk c in the Async base or out in the real world? (Nothing monstrous appears
 * there out of thin air, though it may walk in.)
 * @param {ChunkData} c @param {number} t
 */
export function inSafePlace(c, t) {
  return c.zone[t] === ZONE.BASE || inRealWorld(c, t);
}

/** The real world: the Async Foundation's building, and the street outside it. @param {ChunkData} c @param {number} t */
export function inRealWorld(c, t) {
  return c.zone[t] === ZONE.FACILITY || (c.zone[t] === ZONE.DREAM && c.ceilStyle[t] === CEIL_STYLE.SKY3);
}

/** Landmark types (navigation aids, and where the pages are left). */
export const LANDMARK = Object.freeze({ NONE: 0, BLUE_PANEL: 1, LONE_CHAIR: 2, RED_DOOR: 3, LIGHT_COLUMN: 4 });
/** Display names for LANDMARK values (F3 overlay). */
export const LANDMARK_NAMES = ['', 'blue panel', 'lone chair', 'red door', 'light column'];

/** Biome indices (order matches CONFIG.biomes.order at runtime via BIOME_INDEX). */
export const BIOME_INDEX = Object.freeze(
  Object.fromEntries(CONFIG.biomes.order.map((name, i) => [name, i])),
);

/**
 * Pack integer chunk coords into one number usable as a Map key (±32768 chunks ≈ ±1000 km).
 * @param {number} cx
 * @param {number} cz
 * @returns {number}
 */
export function chunkKey(cx, cz) {
  return (cx + 0x8000) * 0x10000 + (cz + 0x8000);
}

/** @param {number} key @returns {number} */
export function keyX(key) {
  return Math.floor(key / 0x10000) - 0x8000;
}

/** @param {number} key @returns {number} */
export function keyZ(key) {
  return (key % 0x10000) - 0x8000;
}

/** Index of the horizontal edge on the NORTH side of local tile (x, z); z ∈ [0, N]. */
export function hIndex(x, z) {
  return z * N + x;
}

/** Index of the vertical edge on the WEST side of local tile (x, z); x ∈ [0, N]. */
export function vIndex(x, z) {
  return z * (N + 1) + x;
}

/**
 * Deterministic layout of one 16×16-tile chunk, stored in flat typed arrays.
 *
 * Tiles are always floor. Walls sit on edges between tiles; pillars on tile vertices. Both
 * chunks sharing a border store that border's edges (they compute identical values), but only
 * the chunk owning it (north/west side = local 0) renders it, so walls are never doubled.
 * Instances are pooled and rewritten by `reset`, so streaming never allocates.
 */
export class ChunkData {
  constructor() {
    this.cx = 0;
    this.cz = 0;
    this.key = 0;
    /** Monotonic generation stamp, bumped on every reset (lets caches detect reuse). */
    this.stamp = 0;

    const nh = N * (N + 1);
    this.hEdge = new Uint8Array(nh);
    this.vEdge = new Uint8Array(nh);
    this.hFlags = new Uint8Array(nh);
    this.vFlags = new Uint8Array(nh);
    /** Rendered piece on each edge: [bottom, top] in metres (top ≤ bottom = nothing). */
    this.hBot = new Float32Array(nh);
    this.hTop = new Float32Array(nh);
    this.vBot = new Float32Array(nh);
    this.vTop = new Float32Array(nh);
    /**
     * Second piece above openings: lintels over doorways in tall walls and soffits where
     * ceiling heights change. Never touches a floor, so it gets no damp stain.
     */
    this.hHead0 = new Float32Array(nh);
    this.hHead1 = new Float32Array(nh);
    this.vHead0 = new Float32Array(nh);
    this.vHead1 = new Float32Array(nh);
    /** Floor height of the upper side of a DROP edge (where its railing sits). */
    this.hRailY = new Float32Array(nh);
    this.vRailY = new Float32Array(nh);

    const nt = N * N;
    /** Floor height; ramps interpolate floorA → floorB along +X or +Z. */
    this.floorA = new Float32Array(nt);
    this.floorB = new Float32Array(nt);
    this.ramp = new Uint8Array(nt);
    this.ceil = new Float32Array(nt);
    /** Pillar at the NW vertex of each tile: half-size (0 = none) and vertical extent. */
    this.pillar = new Float32Array(nt);
    this.pillarBot = new Float32Array(nt);
    this.pillarTop = new Float32Array(nt);
    this.light = new Uint8Array(nt);
    this.flags = new Uint16Array(nt);
    /** Layout area index of each tile within its region (−1 = solid). */
    this.areaOf = new Int16Array(nt);
    this.anomaly = new Uint8Array(nt);
    this.biome = new Uint8Array(nt);

    /** Ceiling tile stain tint per tile (0..255). */
    this.stain = new Uint8Array(nt);
    /** Themed zone per tile (ZONE) and surface styles (FLOOR_STYLE, CEIL_STYLE). */
    this.zone = new Uint8Array(nt);
    this.floorStyle = new Uint8Array(nt);
    this.ceilStyle = new Uint8Array(nt);
    /** Wall style per edge: WALL_STYLE of the north/west side | the south/east side << 4. */
    this.hStyle = new Uint8Array(nh);
    this.vStyle = new Uint8Array(nh);

    const mp = CONFIG.gen.maxPropsPerChunk + 4;
    this.maxProps = mp;
    this.propCount = 0;
    this.propType = new Uint8Array(mp);
    /** Chunk-local metres. */
    this.propX = new Float32Array(mp);
    this.propY = new Float32Array(mp);
    this.propZ = new Float32Array(mp);
    /** Yaw in radians. */
    this.propRot = new Float32Array(mp);
    /** Height the prop should fill (wall-mounted door props span floor to ceiling). */
    this.propH = new Float32Array(mp);

    /**
     * Furniture (instanced by Furniture.js): type, chunk-local position, and orientation (yaw,
     * then pitch and roll in the piece's own frame: heaps, tipped and upside-down things).
     */
    const mf = MAX_FURNITURE;
    this.furnCount = 0;
    this.furnType = new Uint8Array(mf);
    this.furnX = new Float32Array(mf);
    this.furnY = new Float32Array(mf);
    this.furnZ = new Float32Array(mf);
    this.furnRot = new Float32Array(mf);
    this.furnPitch = new Float32Array(mf);
    this.furnRoll = new Float32Array(mf);
    /** Uniform scale (bubbles, trees). */
    this.furnScale = new Float32Array(mf);
    /**
     * Tiles buried under furniture (a heap, a table in the middle of a room). Nobody paths
     * through them and sight lines stop at them; the generator only blocks a tile when its
     * neighbours stay connected without it.
     */
    this.blocked = new Uint8Array(nt);
    this.blockedCount = 0;
    /** Solid footprints (chunk-local axis-aligned boxes) the Collision system blocks on. */
    this.solidCount = 0;
    this.solidMinX = new Float32Array(mf);
    this.solidMaxX = new Float32Array(mf);
    this.solidMinZ = new Float32Array(mf);
    this.solidMaxZ = new Float32Array(mf);

    /**
     * Diagonal walls clipped to this chunk (chunk-local metres), with their vertical extent and
     * wall style. Rendered, collided with, and drawn in LOD.
     */
    this.segCount = 0;
    this.segAX = new Float32Array(MAX_SEGMENTS);
    this.segAZ = new Float32Array(MAX_SEGMENTS);
    this.segBX = new Float32Array(MAX_SEGMENTS);
    this.segBZ = new Float32Array(MAX_SEGMENTS);
    this.segBot = new Float32Array(MAX_SEGMENTS);
    this.segTop = new Float32Array(MAX_SEGMENTS);
    this.segStyle = new Uint8Array(MAX_SEGMENTS);

    /** Tile index of this chunk's battery spawn, or -1. */
    this.battery = -1;
    this.landmark = LANDMARK.NONE;
    this.landmarkTile = -1;
    this.anomalyType = ANOMALY.NONE;
    /** Anomaly room bounds in local tiles [x0, z0, x1, z1] inclusive. */
    this.room = new Int16Array(4);
    /** Portal description (Loop / Small Door): see Portals.js. */
    this.portal = {
      active: false,
      /** Loop: path index that triggers the jump back, and the teleport offset in metres. */
      triggerIndex: 0,
      offsetX: 0,
      offsetZ: 0,
      /** Loop: tiles along the zig-zag, as local tile indices. */
      path: new Int16Array(64),
      pathLength: 0,
      /** Small Door: doorway plane in chunk-local metres and facing (unit vector into the vestibule). */
      doorX: 0,
      doorZ: 0,
      doorDirX: 0,
      doorDirZ: 0,
    };
    this.minFloor = 0;
    this.maxCeil = 0;
  }

  /**
   * Prepare this pooled instance for a new chunk.
   * @param {number} cx
   * @param {number} cz
   */
  reset(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.key = chunkKey(cx, cz);
    this.stamp++;
    this.hEdge.fill(0);
    this.vEdge.fill(0);
    this.hFlags.fill(0);
    this.vFlags.fill(0);
    this.hBot.fill(0);
    this.hTop.fill(0);
    this.vBot.fill(0);
    this.vTop.fill(0);
    this.hHead0.fill(0);
    this.hHead1.fill(0);
    this.vHead0.fill(0);
    this.vHead1.fill(0);
    this.hRailY.fill(0);
    this.vRailY.fill(0);
    this.floorA.fill(0);
    this.floorB.fill(0);
    this.ramp.fill(0);
    this.ceil.fill(0);
    this.pillar.fill(0);
    this.pillarBot.fill(0);
    this.pillarTop.fill(0);
    this.light.fill(0);
    this.flags.fill(0);
    this.anomaly.fill(0);
    this.biome.fill(0);
    this.areaOf.fill(-1);
    this.segCount = 0;
    this.stain.fill(0);
    this.zone.fill(0);
    this.floorStyle.fill(0);
    this.ceilStyle.fill(0);
    this.hStyle.fill(0);
    this.vStyle.fill(0);
    this.propCount = 0;
    this.furnCount = 0;
    this.solidCount = 0;
    // (The counters say how many are real; zero the rest too, so a recycled chunk is identical to a
    // new one when compared byte for byte, and no stale piece can leak into the next.)
    for (const k of ['propType', 'propX', 'propY', 'propZ', 'propRot', 'propH', 'furnType', 'furnX', 'furnY', 'furnZ', 'furnRot', 'furnPitch', 'furnRoll', 'furnScale', 'solidMinX', 'solidMaxX', 'solidMinZ', 'solidMaxZ', 'segAX', 'segAZ', 'segBX', 'segBZ', 'segBot', 'segTop', 'segStyle']) this[k].fill(0);
    this.blocked.fill(0);
    this.blockedCount = 0;
    this.battery = -1;
    this.landmark = LANDMARK.NONE;
    this.landmarkTile = -1;
    this.anomalyType = ANOMALY.NONE;
    this.room.fill(0);
    this.portal.active = false;
    this.portal.pathLength = 0;
    this.minFloor = 0;
    this.maxCeil = 0;
  }

  /**
   * Add a prop (ignored when full; props are decoration, never gameplay-critical).
   * @param {number} type
   * @param {number} x chunk-local metres
   * @param {number} y
   * @param {number} z
   * @param {number} rot
   * @returns {boolean}
   */
  addProp(type, x, y, z, rot, h = 0) {
    if (this.propCount >= this.maxProps) return false;
    const i = this.propCount++;
    this.propType[i] = type;
    this.propX[i] = x;
    this.propY[i] = y;
    this.propZ[i] = z;
    this.propRot[i] = rot;
    this.propH[i] = h;
    return true;
  }

  /**
   * Add a piece of furniture, optionally solid (ignored when full).
   * @param {number} type FURN value
   * @param {number} x chunk-local metres @param {number} y floor @param {number} z
   * @param {number} rot yaw
   * @param {number} hx @param {number} hz solid half-extents on world X / Z (0 = walk-through)
   * @param {number} [pitch] @param {number} [roll] tilt in the piece's own frame
   * @param {number} [scale] uniform scale
   * @returns {boolean}
   */
  addFurniture(type, x, y, z, rot, hx = 0, hz = 0, pitch = 0, roll = 0, scale = 1) {
    if (this.furnCount >= MAX_FURNITURE) return false;
    const i = this.furnCount++;
    this.furnType[i] = type;
    this.furnX[i] = x;
    this.furnY[i] = y;
    this.furnZ[i] = z;
    this.furnRot[i] = rot;
    this.furnPitch[i] = pitch;
    this.furnRoll[i] = roll;
    this.furnScale[i] = scale;
    if (hx > 0 && hz > 0) this.addSolid(x - hx, x + hx, z - hz, z + hz);
    return true;
  }

  /**
   * A solid box (chunk-local metres) the Collision system blocks on.
   * @returns {boolean}
   */
  addSolid(minX, maxX, minZ, maxZ) {
    if (this.solidCount >= MAX_FURNITURE) return false;
    const s = this.solidCount++;
    this.solidMinX[s] = minX;
    this.solidMaxX[s] = maxX;
    this.solidMinZ[s] = minZ;
    this.solidMaxZ[s] = maxZ;
    return true;
  }

  /**
   * Add a diagonal wall piece (chunk-local metres).
   * @returns {boolean}
   */
  addSegment(ax, az, bx, bz, bot, top, style) {
    if (this.segCount >= MAX_SEGMENTS) return false;
    const i = this.segCount++;
    this.segAX[i] = ax;
    this.segAZ[i] = az;
    this.segBX[i] = bx;
    this.segBZ[i] = bz;
    this.segBot[i] = bot;
    this.segTop[i] = top;
    this.segStyle[i] = style;
    return true;
  }

  /** Bury a tile under furniture (see `blocked`). @param {number} t tile index */
  block(t) {
    if (this.blocked[t]) return;
    this.blocked[t] = 1;
    this.blockedCount++;
  }

  /**
   * Floor height at the midpoint of a tile side, as the pair of heights at its two ends.
   * Used to decide if two neighbouring tiles connect (ramps join flat tiles only at their ends).
   * @param {number} t tile index
   * @param {0|1|2|3} side 0=N 1=E 2=S 3=W
   * @param {Float32Array} out length ≥ 2
   */
  sideHeights(t, side, out) {
    const a = this.floorA[t];
    const b = this.floorB[t];
    const r = this.ramp[t];
    if (r === RAMP.X) {
      if (side === 1) { out[0] = b; out[1] = b; }
      else if (side === 3) { out[0] = a; out[1] = a; }
      else { out[0] = a; out[1] = b; }
    } else if (r === RAMP.Z) {
      if (side === 2) { out[0] = b; out[1] = b; }
      else if (side === 0) { out[0] = a; out[1] = a; }
      else { out[0] = a; out[1] = b; }
    } else {
      out[0] = a;
      out[1] = a;
    }
  }
}
