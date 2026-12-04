import { CHUNK_TILES, CONFIG, REGION_TILES, TILE } from '../config.js';
import { hash3, mulberry32, weightedPick } from '../core/rng.js';
import { EDGE, EDGE_FLAG, FLOOR_STYLE, FURN, PROP, TILE_FLAG, ZONE } from './ChunkData.js';
import { FACING_YAW } from './RoomTemplates.js';
import { LT, SCENE } from './Layout.js';
import { baseTemplate, wallSlide } from './BaseTemplate.js';

const N = CHUNK_TILES;
const F = CONFIG.furniture;
const HALF_WALL = CONFIG.world.wallThickness / 2;
const SALT_FURN = 41;
const SALT_ZONE = 42;
const SALT_SCENE = 43;
const Z = CONFIG.zones;
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
const TAU = Math.PI * 2;
const HALF_PI = Math.PI / 2;

/**
 * Footprint of each piece: `w` along the wall, `d` out from the wall face, `h` tall (metres);
 * whether it blocks movement; whether it stands with its back to a wall. Geometry is built with
 * the front facing −Z, the back at +Z, centred on its footprint at floor level (Furniture.js).
 * Pieces deeper than 0.5 m are "big": against a wall they bury their tile (see canBlock).
 * @type {Record<number, { w: number, d: number, h: number, solid: boolean, wall: boolean }>}
 */
export const FURN_SPEC = {
  [FURN.DESK]: { w: 1.3, d: 0.5, h: 0.76, solid: true, wall: true },
  [FURN.CRT]: { w: 0.44, d: 0.42, h: 0.38, solid: true, wall: true },
  [FURN.CRT_ON]: { w: 0.44, d: 0.42, h: 0.38, solid: true, wall: true },
  [FURN.CABINET]: { w: 0.47, d: 0.5, h: 1.32, solid: true, wall: true },
  [FURN.CABINET_FALLEN]: { w: 1.32, d: 0.5, h: 0.47, solid: true, wall: true },
  [FURN.BOXES]: { w: 0.95, d: 0.48, h: 0.7, solid: true, wall: true },
  [FURN.BOXES_TALL]: { w: 0.6, d: 0.48, h: 1.42, solid: true, wall: true },
  [FURN.BOXES_SPILLED]: { w: 1.25, d: 0.5, h: 0.45, solid: true, wall: true },
  [FURN.SHELF]: { w: 1.0, d: 0.42, h: 1.8, solid: true, wall: true },
  [FURN.CHAIR_STACK]: { w: 0.5, d: 0.5, h: 1.0, solid: true, wall: true },
  [FURN.CHAIR_FALLEN]: { w: 0.9, d: 0.6, h: 0.6, solid: false, wall: false },
  [FURN.COOLER]: { w: 0.34, d: 0.34, h: 1.35, solid: true, wall: true },
  [FURN.WET_SIGN]: { w: 0.32, d: 0.32, h: 0.62, solid: false, wall: false },
  [FURN.CONE]: { w: 0.36, d: 0.36, h: 0.5, solid: false, wall: false },
  [FURN.MATTRESS]: { w: 1.4, d: 0.5, h: 1.9, solid: true, wall: true },
  [FURN.TABLE]: { w: 1.5, d: 0.5, h: 0.73, solid: true, wall: true },
  [FURN.TRIPOD]: { w: 0.6, d: 0.6, h: 1.62, solid: false, wall: false },
  [FURN.COUCH]: { w: 1.6, d: 0.5, h: 0.82, solid: true, wall: true },
  [FURN.PAPERS]: { w: 0.8, d: 0.6, h: 0.01, solid: false, wall: false },
  [FURN.ARMCHAIR]: { w: 0.8, d: 0.78, h: 0.92, solid: true, wall: true },
  [FURN.ARMCHAIR_PINK]: { w: 0.8, d: 0.78, h: 0.92, solid: true, wall: true },
  [FURN.SOFA3]: { w: 1.9, d: 0.85, h: 0.86, solid: true, wall: true },
  [FURN.WOOD_CHAIR]: { w: 0.45, d: 0.48, h: 0.95, solid: true, wall: true },
  [FURN.STOOL]: { w: 0.36, d: 0.36, h: 0.75, solid: false, wall: false },
  [FURN.CONSOLE_TABLE]: { w: 1.0, d: 0.36, h: 0.76, solid: true, wall: true },
  [FURN.DINING_TABLE]: { w: 1.4, d: 0.8, h: 0.76, solid: true, wall: true },
  [FURN.DRESSER]: { w: 1.0, d: 0.48, h: 0.92, solid: true, wall: true },
  [FURN.DRESSER_TALL]: { w: 0.85, d: 0.5, h: 1.5, solid: true, wall: true },
  [FURN.NIGHTSTAND]: { w: 0.45, d: 0.4, h: 0.6, solid: true, wall: true },
  [FURN.BOOKCASE]: { w: 0.9, d: 0.32, h: 1.6, solid: true, wall: true },
  [FURN.FLOOR_LAMP]: { w: 0.4, d: 0.4, h: 1.7, solid: true, wall: true },
  [FURN.FLOOR_LAMP_ON]: { w: 0.4, d: 0.4, h: 1.7, solid: true, wall: true },
  [FURN.TABLE_LAMP]: { w: 0.3, d: 0.3, h: 0.55, solid: false, wall: false },
  [FURN.TABLE_LAMP_ON]: { w: 0.3, d: 0.3, h: 0.55, solid: false, wall: false },
  [FURN.TV_CONSOLE]: { w: 1.0, d: 0.5, h: 0.86, solid: true, wall: true },
  [FURN.CRATE]: { w: 1.0, d: 0.7, h: 0.55, solid: true, wall: true },
  [FURN.DOOR]: { w: 1.02, d: 0.12, h: 2.12, solid: true, wall: true },
  [FURN.POLE]: { w: 0.3, d: 0.3, h: 9.0, solid: true, wall: false },
  [FURN.POSTER]: { w: 0.32, d: 0.01, h: 0.44, solid: false, wall: true },
  [FURN.CABLE]: { w: 3.6, d: 0.6, h: 0.04, solid: false, wall: false },
  [FURN.CABLE_B]: { w: 3.2, d: 0.9, h: 0.04, solid: false, wall: false },
  // Other places (placed by zone dressing, never by the scenes above).
  [FURN.HOTEL_DOOR]: { w: 1.08, d: 0.08, h: 2.2, solid: false, wall: true },
  [FURN.EXIT_SIGN]: { w: 0.44, d: 0.08, h: 0.36, solid: false, wall: false },
  [FURN.PLANT]: { w: 0.5, d: 0.5, h: 2.2, solid: true, wall: true },
  [FURN.SUNBED]: { w: 1.9, d: 0.66, h: 0.8, solid: true, wall: true },
  [FURN.STREET_LAMP]: { w: 0.3, d: 0.3, h: 4.6, solid: true, wall: false },
  [FURN.BENCH]: { w: 1.2, d: 0.55, h: 0.82, solid: true, wall: false },
  [FURN.TREE]: { w: 3.4, d: 3.4, h: 6.5, solid: true, wall: false },
  [FURN.BUBBLE]: { w: 1, d: 1, h: 1, solid: false, wall: false },
  [FURN.HOUSE]: { w: 5.6, d: 5.6, h: 6.2, solid: true, wall: false },
  [FURN.SCONCE]: { w: 0.18, d: 0.12, h: 0.32, solid: false, wall: true },
  // Set pieces (placed by setPieces).
  [FURN.HOUSE_BLUE]: { w: 5.7, d: 6.4, h: 6.6, solid: true, wall: false },
  [FURN.TOYS]: { w: 2.6, d: 2.6, h: 0.2, solid: false, wall: false },
  [FURN.XMAS_TREE]: { w: 1.6, d: 1.6, h: 2.3, solid: true, wall: false },
  [FURN.PRESENTS]: { w: 1.9, d: 1.9, h: 0.3, solid: false, wall: false },
  [FURN.BOOKS]: { w: 3.4, d: 3.4, h: 0.05, solid: false, wall: false },
  [FURN.DOORFRAME]: { w: 1.1, d: 0.14, h: 2.14, solid: false, wall: false },
  [FURN.RADIATOR]: { w: 0.8, d: 0.16, h: 0.84, solid: false, wall: true },
  [FURN.LADDER]: { w: 0.55, d: 1.3, h: 5.4, solid: false, wall: true },
  [FURN.WALL_HOLE]: { w: 1.2, d: 0.08, h: 1.2, solid: false, wall: true },
  // The Async base.
  [FURN.GENERATOR]: { w: 1.9, d: 0.95, h: 2.0, solid: true, wall: true },
  [FURN.LOCKERS]: { w: 1.66, d: 0.52, h: 1.94, solid: true, wall: true },
  [FURN.SANDBAGS]: { w: 1.8, d: 0.55, h: 0.75, solid: true, wall: false },
  [FURN.ASYNC_SIGN]: { w: 3.6, d: 0.06, h: 0.9, solid: false, wall: true },
  [FURN.FLOODLIGHT]: { w: 0.9, d: 0.9, h: 2.1, solid: false, wall: false },
  [FURN.MAP_BOARD]: { w: 1.84, d: 0.14, h: 1.9, solid: true, wall: true },
  [FURN.BARREL]: { w: 0.6, d: 0.6, h: 0.9, solid: true, wall: true },
  [FURN.COT]: { w: 1.9, d: 0.48, h: 0.6, solid: true, wall: true },
  [FURN.CONSOLE]: { w: 1.84, d: 0.48, h: 1.25, solid: true, wall: true },
  // The real world.
  [FURN.CAR_RED]: { w: 1.9, d: 4.5, h: 1.5, solid: true, wall: false },
  [FURN.CAR_BLUE]: { w: 1.9, d: 4.5, h: 1.5, solid: true, wall: false },
  [FURN.CAR_SILVER]: { w: 1.9, d: 4.5, h: 1.5, solid: true, wall: false },
  [FURN.MAILBOX]: { w: 0.3, d: 0.5, h: 1.4, solid: true, wall: false },
  [FURN.FENCE]: { w: 2.0, d: 0.1, h: 1.0, solid: true, wall: false },
  [FURN.HYDRANT]: { w: 0.4, d: 0.4, h: 0.8, solid: true, wall: false },
  [FURN.HOUSE_GREEN]: { w: 5.6, d: 5.6, h: 6.2, solid: true, wall: false },
  [FURN.HOUSE_TAN]: { w: 5.6, d: 5.6, h: 6.2, solid: true, wall: false },
  // Async kit.
  [FURN.ELEC_CABINET]: { w: 0.82, d: 0.52, h: 2.0, solid: true, wall: true },
  [FURN.OFFICE_CHAIR]: { w: 0.6, d: 0.6, h: 1.1, solid: false, wall: false },
  [FURN.PORTAL_FRAME]: { w: 2.26, d: 0.4, h: 2.82, solid: false, wall: false },
  [FURN.LOGO_PANEL]: { w: 1.24, d: 0.03, h: 0.9, solid: false, wall: true },
  [FURN.MED_SIGN]: { w: 0.9, d: 0.03, h: 0.6, solid: false, wall: true },
  [FURN.SCAFFOLD]: { w: 1.86, d: 0.82, h: 2.7, solid: true, wall: true },
  [FURN.TARP_CRATE]: { w: 0.98, d: 0.88, h: 0.7, solid: true, wall: true },
  [FURN.BLUE_BARREL]: { w: 0.6, d: 0.6, h: 0.9, solid: true, wall: true },
  [FURN.FLOOR_TILES]: { w: 2.0, d: 2.0, h: 0.02, solid: false, wall: false },
  [FURN.LAB_BENCH]: { w: 1.96, d: 0.92, h: 1.7, solid: true, wall: false },
  [FURN.WALL_CABINET]: { w: 1.0, d: 0.34, h: 2.22, solid: false, wall: true },
  [FURN.WHITEBOARD]: { w: 1.84, d: 0.08, h: 2.07, solid: false, wall: true },
  [FURN.VENDING]: { w: 0.95, d: 0.8, h: 1.85, solid: true, wall: true },
  [FURN.RECEPTION]: { w: 2.7, d: 0.72, h: 1.1, solid: true, wall: false },
  [FURN.GLASS_DOORS]: { w: 2.02, d: 0.12, h: 2.6, solid: false, wall: false },
};

/** Height of the top surface a table lamp can stand on. */
const TOP = {
  [FURN.CONSOLE_TABLE]: 0.76,
  [FURN.DRESSER]: 0.92,
  [FURN.NIGHTSTAND]: 0.6,
  [FURN.TV_CONSOLE]: 0.86,
  [FURN.DINING_TABLE]: 0.76,
};

const SCATTER_TYPE = {
  boxes: FURN.BOXES,
  boxesSpilled: FURN.BOXES_SPILLED,
  cabinet: FURN.CABINET,
  cabinetFallen: FURN.CABINET_FALLEN,
  chairFallen: FURN.CHAIR_FALLEN,
  chairStack: FURN.CHAIR_STACK,
  mattress: FURN.MATTRESS,
  cooler: FURN.COOLER,
  wetSign: FURN.WET_SIGN,
  cone: FURN.CONE,
  shelf: FURN.SHELF,
  papers: FURN.PAPERS,
  crt: FURN.CRT,
  couch: FURN.COUCH,
  woodChair: FURN.WOOD_CHAIR,
  stool: FURN.STOOL,
  dresser: FURN.DRESSER,
  dresserTall: FURN.DRESSER_TALL,
  nightstand: FURN.NIGHTSTAND,
  bookcase: FURN.BOOKCASE,
  consoleTable: FURN.CONSOLE_TABLE,
  floorLamp: FURN.FLOOR_LAMP,
  tvConsole: FURN.TV_CONSOLE,
  armchair: FURN.ARMCHAIR,
  crate: FURN.CRATE,
  poster: FURN.POSTER,
  cable: FURN.CABLE,
  door: FURN.DOOR,
};

/** What each kind of normal scene is made of (the first entry anchors it). */
const SCENE_ITEMS = {
  office: [FURN.DESK, FURN.CABINET, FURN.CABINET, FURN.BOXES, FURN.PAPERS, FURN.BOXES_TALL, FURN.CHAIR_FALLEN],
  storage: [FURN.SHELF, FURN.BOXES_TALL, FURN.BOXES_SPILLED, FURN.SHELF, FURN.CHAIR_STACK, FURN.BOXES, FURN.CONE],
  camp: [FURN.TABLE, FURN.TRIPOD, FURN.COOLER, FURN.WET_SIGN, FURN.CONE, FURN.BOXES, FURN.CABLE],
  living: [FURN.SOFA3, FURN.FLOOR_LAMP, FURN.CONSOLE_TABLE, FURN.ARMCHAIR_PINK, FURN.DRESSER, FURN.TV_CONSOLE, FURN.NIGHTSTAND, FURN.BOOKCASE],
};

/** Heap layers: heavy things at the bottom, chairs and lamps on top. */
const PILE_BASE = [FURN.SOFA3, FURN.DRESSER, FURN.DRESSER_TALL, FURN.CRATE, FURN.ARMCHAIR, FURN.DINING_TABLE, FURN.BOOKCASE, FURN.TV_CONSOLE, FURN.CABINET, FURN.CRATE, FURN.ARMCHAIR_PINK, FURN.CONSOLE_TABLE];
const PILE_MID = [FURN.WOOD_CHAIR, FURN.NIGHTSTAND, FURN.DRESSER, FURN.CONSOLE_TABLE, FURN.STOOL, FURN.BOXES, FURN.ARMCHAIR, FURN.CRT, FURN.DOOR, FURN.CRATE, FURN.WOOD_CHAIR, FURN.ARMCHAIR_PINK];
const PILE_TOP = [FURN.WOOD_CHAIR, FURN.WOOD_CHAIR, FURN.STOOL, FURN.FLOOR_LAMP, FURN.TABLE_LAMP, FURN.WOOD_CHAIR, FURN.NIGHTSTAND, FURN.STOOL];
/** Through a wall / sunk in the floor / hanging from the ceiling. */
const THROUGH_WALL = [FURN.DRESSER, FURN.SOFA3, FURN.ARMCHAIR, FURN.BOOKCASE, FURN.DOOR, FURN.DINING_TABLE, FURN.TV_CONSOLE, FURN.DRESSER_TALL, FURN.CONSOLE_TABLE, FURN.DESK, FURN.CABINET, FURN.ARMCHAIR_PINK];
const SUNK = [FURN.DRESSER_TALL, FURN.ARMCHAIR, FURN.DINING_TABLE, FURN.SOFA3, FURN.BOOKCASE, FURN.DRESSER, FURN.TV_CONSOLE, FURN.CABINET, FURN.DOOR, FURN.CRATE, FURN.ARMCHAIR_PINK];
const HANGING = [FURN.WOOD_CHAIR, FURN.DINING_TABLE, FURN.ARMCHAIR, FURN.STOOL, FURN.CONSOLE_TABLE, FURN.FLOOR_LAMP, FURN.NIGHTSTAND, FURN.WOOD_CHAIR];

// Scratch (the generator is single-threaded and never re-entrant).
const candT = new Int16Array(N * N * 4);
const candS = new Uint8Array(N * N * 4);
const used = new Uint8Array(N * N);
const bfsQueue = new Int16Array(N * N);
const bfsMark = new Uint16Array(N * N);
let bfsStamp = 0;
const nbr = new Int16Array(4);

/**
 * @typedef {{
 *   gen: import('./ChunkGenerator.js').ChunkGenerator,
 *   d: import('./ChunkData.js').ChunkData,
 *   rng: () => number,
 *   X0: number, Z0: number,
 *   n: number,
 *   zone: number,
 * }} Ctx
 */

/**
 * Leave furniture in one chunk. Deterministic per chunk (its own hash stream, so the rest of
 * generation is untouched). Two independent rolls: an odd scene (heap, row, circle, tower,
 * embedded pieces, posters, lamps, poles) and a normal one (scatter, office, storage, camp,
 * living room, dining table). Most chunks get nothing from either.
 *
 * Solid pieces keep `centreClearance` around every tile centre they don't bury, and a tile is
 * only buried when its neighbours stay connected without it, so nothing is ever cut off.
 * @param {import('./ChunkGenerator.js').ChunkGenerator} gen
 * @param {import('./ChunkData.js').ChunkData} d
 * @returns {number} scenes / pieces placed (not counting what comes with them)
 */
export function placeFurniture(gen, d) {
  const X0 = gen.cx * N;
  const Z0 = gen.cz * N;
  used.fill(0);
  let placed = 0;

  // Set pieces first: their rooms get nothing else.
  const sr = mulberry32(hash3(gen.seed, gen.cx, gen.cz, SALT_SCENE));
  placed += setPieces({ gen, d, rng: sr, X0, Z0, n: 0, zone: 0 });

  // Other places are dressed deliberately (every door, every street lamp), from their own stream.
  let zones = 0;
  for (let t = 0; t < N * N; t++) zones |= 1 << d.zone[t];
  if (zones > 1) {
    const zr = mulberry32(hash3(gen.seed, gen.cx, gen.cz, SALT_ZONE));
    for (let k = 1; k <= ZONE.FACILITY; k++) {
      if (!(zones & (1 << k))) continue;
      /** @type {Ctx} */
      const zc = { gen, d, rng: zr, X0, Z0, n: 0, zone: k };
      zc.n = candidates(zc);
      placed += DRESS[k](zc);
    }
  }

  // Near the Async base, their gear is left about in the Backrooms.
  const B = CONFIG.base;
  const pb = gen.plan && gen.plan.base;
  if (pb) {
    const far = Math.hypot(X0 + N / 2 - (pb.x0 + pb.x1) / 2, Z0 + N / 2 - (pb.z0 + pb.z1) / 2) * TILE;
    const cr = mulberry32(hash3(gen.seed, gen.cx, gen.cz, SALT_ZONE + 11));
    if (far < B.campRange && cr() < B.campChance) {
      /** @type {Ctx} */
      const cc = { gen, d, rng: cr, X0, Z0, n: 0, zone: 0 };
      cc.n = candidates(cc);
      placed += asyncCamp(cc);
    }
  }

  const rng = mulberry32(hash3(gen.seed, gen.cx, gen.cz, SALT_FURN));
  const biome = CONFIG.biomes.order[d.biome[(N >> 1) * N + (N >> 1)]] || 'warren';
  const odd = pickScene(/** @type {any} */ (F.oddities)[biome] || F.oddities.warren, rng());
  const normal = pickScene(/** @type {any} */ (F.scenes)[biome] || F.scenes.warren, rng());
  if (!odd && !normal) return placed;
  /** @type {Ctx} */
  const ctx = { gen, d, rng, X0, Z0, n: 0, zone: 0 };
  ctx.n = candidates(ctx);
  if (odd) placed += ODD[odd](ctx);
  if (normal) placed += normalScene(ctx, normal);
  return placed;
}

/**
 * Every (tile, wall side) something could stand against, in a shuffled order.
 * @param {Ctx} ctx
 * @returns {number} candidate count
 */
function candidates(ctx) {
  const { gen, d, rng } = ctx;
  let n = 0;
  for (let lz = 0; lz < N; lz++) {
    for (let lx = 0; lx < N; lx++) {
      const t = lz * N + lx;
      if (!free(ctx, lx, lz)) continue;
      for (let s = 0; s < 4; s++) {
        if (gen.side(d, lx, lz, s) !== EDGE.WALL || (gen.sideFlags(d, lx, lz, s) & EDGE_FLAG.NARROW)) continue;
        candT[n] = t;
        candS[n] = s;
        n++;
      }
    }
  }
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tt = candT[i]; candT[i] = candT[j]; candT[j] = tt;
    const ts = candS[i]; candS[i] = candS[j]; candS[j] = ts;
  }
  return n;
}

/** @param {Record<string, number>} table @param {number} roll */
function pickScene(table, roll) {
  for (const k in table) {
    if (roll < table[k]) return k;
    roll -= table[k];
  }
  return '';
}

/** Integer in [lo, hi]. */
function irange(rng, pair) {
  return pair[0] + Math.floor(rng() * (pair[1] - pair[0] + 1));
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

// ------------------------------------------------------------------------------------------
// Where things may go
// ------------------------------------------------------------------------------------------

/**
 * Not special, not a slope, not buried, not somewhere the objective or the spawn needs clear,
 * and in the zone being dressed (0 = the ordinary Backrooms).
 */
function eligibleTile(gen, d, lx, lz, X0, Z0, zone) {
  const t = lz * N + lx;
  if (d.zone[t] !== zone) return false;
  const area = gen.inf(lx, lz).area;
  if (area && area.scene) return false;
  if (d.flags[t] & (TILE_FLAG.ANOMALY | TILE_FLAG.LOOP | TILE_FLAG.RAMP | TILE_FLAG.NO_SPAWN | TILE_FLAG.LANDMARK |
    TILE_FLAG.VOID | TILE_FLAG.HOLE | TILE_FLAG.CUT | TILE_FLAG.CRAWL)) return false;
  // Not on a platform edge or beside stairs either: nothing stands on a drop.
  for (let s = 0; s < 4; s++) if (gen.side(d, lx, lz, s) === EDGE.DROP) return false;
  if (t === d.landmarkTile || d.blocked[t]) return false;
  const tx = X0 + lx;
  const tz = Z0 + lz;
  const [sx, sz] = CONFIG.world.spawnTile;
  if (Math.abs(tx - sx) <= 1 && Math.abs(tz - sz) <= 1) return false;
  const plan = gen.plan;
  if (plan) {
    for (const note of plan.notes) if (Math.abs(tx - note.tx) <= 1 && Math.abs(tz - note.tz) <= 1) return false;
    if (plan.exit && Math.abs(tx - plan.exit.tx) <= 1 && Math.abs(tz - plan.exit.tz) <= 1) return false;
  }
  return true;
}

/** Free for a new piece: eligible, not taken this chunk. */
function free(ctx, lx, lz) {
  if (lx < 0 || lz < 0 || lx >= N || lz >= N) return false;
  return !used[lz * N + lx] && eligibleTile(ctx.gen, ctx.d, lx, lz, ctx.X0, ctx.Z0, ctx.zone);
}

/** Is there (or might there be) a pillar at any corner of this tile? */
function pillarNear(d, lx, lz) {
  if (lx + 1 >= N || lz + 1 >= N) return true;
  return d.pillar[lz * N + lx] > 0 || d.pillar[lz * N + lx + 1] > 0 ||
    d.pillar[(lz + 1) * N + lx] > 0 || d.pillar[(lz + 1) * N + lx + 1] > 0;
}

/**
 * Can tile t be buried without cutting anything off? Its open neighbours (all inside this chunk)
 * must still reach each other through the chunk without passing through it. Any route that
 * used t can then go round, so the rest of the world stays exactly as connected as before.
 */
function canBlock(gen, d, t) {
  if (d.blocked[t]) return false;
  const lx = t % N;
  const lz = Math.floor(t / N);
  let nn = 0;
  for (let s = 0; s < 4; s++) {
    if (gen.side(d, lx, lz, s) !== EDGE.OPEN) continue;
    const x = lx + DX[s];
    const z = lz + DZ[s];
    if (x < 0 || z < 0 || x >= N || z >= N) return false;
    const u = z * N + x;
    if (!d.blocked[u]) nbr[nn++] = u;
  }
  if (nn === 0) return false;
  if (nn === 1) return true;
  bfsStamp = (bfsStamp + 1) & 0xffff;
  if (bfsStamp === 0) {
    bfsMark.fill(0);
    bfsStamp = 1;
  }
  bfsMark[t] = bfsStamp;
  let head = 0;
  let tail = 0;
  bfsQueue[tail++] = nbr[0];
  bfsMark[nbr[0]] = bfsStamp;
  while (head < tail) {
    const u = bfsQueue[head++];
    const ux = u % N;
    const uz = Math.floor(u / N);
    for (let s = 0; s < 4; s++) {
      if (gen.side(d, ux, uz, s) !== EDGE.OPEN) continue;
      const x = ux + DX[s];
      const z = uz + DZ[s];
      if (x < 0 || z < 0 || x >= N || z >= N) continue;
      const v = z * N + x;
      if (bfsMark[v] === bfsStamp || d.blocked[v]) continue;
      bfsMark[v] = bfsStamp;
      bfsQueue[tail++] = v;
    }
  }
  for (let k = 1; k < nn; k++) if (bfsMark[nbr[k]] !== bfsStamp) return false;
  return true;
}

function unblock(d, t) {
  if (!d.blocked[t]) return;
  d.blocked[t] = 0;
  d.blockedCount--;
}

/** Distance from a point to a box (0 inside). */
function boxDist(px, pz, minX, maxX, minZ, maxZ) {
  const dx = Math.max(minX - px, 0, px - maxX);
  const dz = Math.max(minZ - pz, 0, pz - maxZ);
  return Math.hypot(dx, dz);
}

/** A solid box must stay in its chunk and keep clear of every tile centre it doesn't bury. */
function clearOfCentres(d, minX, maxX, minZ, maxZ) {
  const M = N * TILE;
  if (minX < 0.01 || minZ < 0.01 || maxX > M - 0.01 || maxZ > M - 0.01) return false;
  const tx0 = Math.max(0, Math.floor((minX - 2) / TILE));
  const tx1 = Math.min(N - 1, Math.floor((maxX + 2) / TILE));
  const tz0 = Math.max(0, Math.floor((minZ - 2) / TILE));
  const tz1 = Math.min(N - 1, Math.floor((maxZ + 2) / TILE));
  for (let tz = tz0; tz <= tz1; tz++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      if (d.blocked[tz * N + tx]) continue;
      if (boxDist((tx + 0.5) * TILE, (tz + 0.5) * TILE, minX, maxX, minZ, maxZ) < F.centreClearance) return false;
    }
  }
  return true;
}

/**
 * Half-extents on world X / Z of a w × d footprint turned `off` radians from facing out of wall s.
 * @returns {[number, number]}
 */
function footprint(spec, s, off) {
  const c = Math.abs(Math.cos(off));
  const sn = Math.abs(Math.sin(off));
  const along = c * spec.w / 2 + sn * spec.d / 2;
  const normal = sn * spec.w / 2 + c * spec.d / 2;
  return s === 0 || s === 2 ? [along, normal] : [normal, along];
}

/**
 * Stand a piece with its back to wall `s` of tile `t`. Big pieces bury their tile (if that's
 * safe). Returns where it went, or null if it doesn't fit.
 * @param {Ctx} ctx
 * @param {{ dy?: number, pitch?: number, roll?: number, noSolid?: boolean, centre?: boolean, exact?: boolean, into?: number, noPillars?: boolean }} [o]
 */
function wallPlace(ctx, type, t, s, o = {}) {
  const { gen, d, rng } = ctx;
  const spec = FURN_SPEC[type];
  const lx = t % N;
  const lz = Math.floor(t / N);
  const info = gen.inf(lx, lz);
  const floor = info.floorA;
  const cx = (lx + 0.5) * TILE;
  const cz = (lz + 0.5) * TILE;
  const nx = DX[s];
  const nz = DZ[s];
  const ax = DX[(s + 1) % 4];
  const az = DZ[(s + 1) % 4];
  const jitter = o.exact ? 0 : (rng() - 0.5) * 2 * F.yawJitter;
  const yaw = FACING_YAW[(s + 2) % 4] + jitter;
  const half = spec.w / 2;
  // (A room known to have none can skip the check, which is blind past the chunk's far edges.)
  const pillars = o.noPillars ? false : pillarNear(d, lx, lz);
  if (pillars && half > 0.55) return null;
  // Push into a corner when there's a wall beside it (like people actually leave things).
  const room = TILE / 2 - HALF_WALL - 0.03;
  let lat = 0;
  if (!pillars && !o.centre && half < room) {
    const wallA = gen.side(d, lx, lz, (s + 1) % 4) === EDGE.WALL;
    const wallB = gen.side(d, lx, lz, (s + 3) % 4) === EDGE.WALL;
    const slack = room - half;
    if (wallA && !wallB) lat = slack;
    else if (wallB && !wallA) lat = -slack;
    else lat = (rng() - 0.5) * slack;
  }
  // Backed right up against the wall face (or pushed into it).
  const out = TILE / 2 - HALF_WALL - 0.005 - spec.d / 2 + (o.into || 0);
  const x = cx + nx * out + ax * lat;
  const z = cz + nz * out + az * lat;
  let hx = 0;
  let hz = 0;
  let buried = false;
  if (spec.solid && !o.noSolid) {
    [hx, hz] = footprint(spec, s, jitter);
    hx += 0.01;
    hz += 0.01;
    if (!clearOfCentres(d, x - hx, x + hx, z - hz, z + hz)) {
      if (!canBlock(gen, d, t)) return null;
      d.block(t);
      buried = true;
      if (!clearOfCentres(d, x - hx, x + hx, z - hz, z + hz)) {
        unblock(d, t);
        return null;
      }
    }
  }
  if (!d.addFurniture(type, x, floor + (o.dy || 0), z, yaw, hx, hz, o.pitch || 0, o.roll || 0)) {
    if (buried) unblock(d, t);
    return null;
  }
  return { x, z, yaw, floor, ceil: info.ceil, nx, nz, ax, az, lat };
}

/** Loose on the floor (non-solid things), nearer the wall than the middle. */
function loosePlace(ctx, type, t, s) {
  const { gen, d, rng } = ctx;
  const lx = t % N;
  const lz = Math.floor(t / N);
  const floor = gen.inf(lx, lz).floorA;
  const cx = (lx + 0.5) * TILE;
  const cz = (lz + 0.5) * TILE;
  const nx = DX[s];
  const nz = DZ[s];
  const ax = DX[(s + 1) % 4];
  const az = DZ[(s + 1) % 4];
  const off = type === FURN.CABLE || type === FURN.CABLE_B ? 0 : 0.35 + rng() * 0.25;
  const lat = (rng() - 0.5) * 0.9;
  const x = cx + nx * off + ax * lat;
  const z = cz + nz * off + az * lat;
  const facing = FACING_YAW[(s + 2) % 4];
  const spin = type === FURN.CHAIR_FALLEN || type === FURN.PAPERS || type === FURN.CABLE || type === FURN.CABLE_B || type === FURN.STOOL;
  d.addFurniture(type, x, floor, z, spin ? rng() * TAU : facing + (rng() - 0.5) * 0.3);
  if (type === FURN.TRIPOD) d.addFurniture(FURN.CONE, cx - nx * 0.45 + ax * 0.5, floor, cz - nz * 0.45 + az * 0.5, rng() * 6);
  return true;
}

/** A MISSING poster on wall `s` of tile `t`, at eye height. */
function posterOn(ctx, t, s, lat = 0, y = 1.5, roll = 0) {
  const { gen, d } = ctx;
  const lx = t % N;
  const lz = Math.floor(t / N);
  const out = TILE / 2 - HALF_WALL - 0.004;
  const x = (lx + 0.5) * TILE + DX[s] * out + DX[(s + 1) % 4] * lat;
  const z = (lz + 0.5) * TILE + DZ[s] * out + DZ[(s + 1) % 4] * lat;
  return d.addFurniture(FURN.POSTER, x, gen.inf(lx, lz).floorA + y, z, FACING_YAW[(s + 2) % 4], 0, 0, 0, roll);
}

/** A table lamp on top of something just placed (sometimes still on). */
function lampOnTop(ctx, type, at, side) {
  const top = TOP[type];
  if (top === undefined) return;
  const lamp = ctx.rng() < F.lampOnChance ? FURN.TABLE_LAMP_ON : FURN.TABLE_LAMP;
  const w = FURN_SPEC[type].w;
  ctx.d.addFurniture(lamp, at.x + at.ax * side * w * 0.3 + at.nx * 0.04, at.floor + top, at.z + at.az * side * w * 0.3 + at.nz * 0.04, at.yaw + ctx.rng() * 0.6);
}

/**
 * A 2×2 block of open tiles (all interior edges open, one floor level) that can be buried
 * entirely. Buries it and returns the shared corner, or null.
 * @param {Ctx} ctx
 */
function buryBlock(ctx) {
  const { gen, d, rng } = ctx;
  const K = (N - 3) * (N - 3);
  const start = Math.floor(rng() * K);
  for (let i = 0; i < K; i++) {
    const k = (start + i) % K;
    const lx = 1 + (k % (N - 3));
    const lz = 1 + Math.floor(k / (N - 3));
    if (!free(ctx, lx, lz) || !free(ctx, lx + 1, lz) || !free(ctx, lx, lz + 1) || !free(ctx, lx + 1, lz + 1)) continue;
    if (gen.side(d, lx, lz, 1) !== EDGE.OPEN || gen.side(d, lx, lz, 2) !== EDGE.OPEN) continue;
    if (gen.side(d, lx + 1, lz, 2) !== EDGE.OPEN || gen.side(d, lx, lz + 1, 1) !== EDGE.OPEN) continue;
    // Not around a pillar standing at the middle.
    if (d.pillar[(lz + 1) * N + lx + 1] > 0) continue;
    const a = gen.inf(lx, lz);
    const floor = a.floorA;
    let ceil = a.ceil;
    let ok = true;
    for (const [x, z] of [[lx + 1, lz], [lx, lz + 1], [lx + 1, lz + 1]]) {
      const b = gen.inf(x, z);
      if (Math.abs(b.floorA - floor) > 0.01) ok = false;
      ceil = Math.min(ceil, b.ceil);
    }
    if (!ok || ceil - floor < 2.5) continue;
    const tiles = [lz * N + lx, lz * N + lx + 1, (lz + 1) * N + lx, (lz + 1) * N + lx + 1];
    let done = 0;
    for (; done < 4; done++) {
      if (!canBlock(gen, d, tiles[done])) break;
      d.block(tiles[done]);
    }
    if (done < 4) {
      for (let j = 0; j < done; j++) unblock(d, tiles[j]);
      continue;
    }
    for (const t of tiles) used[t] = 1;
    return { x: (lx + 1) * TILE, z: (lz + 1) * TILE, floor, ceil };
  }
  return null;
}

/**
 * A vertex (tile corner) in open floor: the four tiles around it free, the four edges meeting
 * there open, no pillar on it, one floor level.
 */
function openVertex(ctx, vx, vz) {
  const { gen, d } = ctx;
  if (vx < 1 || vz < 1 || vx > N - 1 || vz > N - 1) return false;
  if (!free(ctx, vx - 1, vz - 1) || !free(ctx, vx, vz - 1) || !free(ctx, vx - 1, vz) || !free(ctx, vx, vz)) return false;
  if (gen.side(d, vx - 1, vz - 1, 1) !== EDGE.OPEN || gen.side(d, vx - 1, vz - 1, 2) !== EDGE.OPEN) return false;
  if (gen.side(d, vx, vz - 1, 2) !== EDGE.OPEN || gen.side(d, vx - 1, vz, 1) !== EDGE.OPEN) return false;
  if (vx < N && vz < N && d.pillar[vz * N + vx] > 0) return false;
  const f = gen.inf(vx, vz).floorA;
  return Math.abs(gen.inf(vx - 1, vz - 1).floorA - f) < 0.01 && Math.abs(gen.inf(vx - 1, vz).floorA - f) < 0.01 &&
    Math.abs(gen.inf(vx, vz - 1).floorA - f) < 0.01;
}

function useVertex(vx, vz) {
  used[(vz - 1) * N + vx - 1] = 1;
  used[(vz - 1) * N + vx] = 1;
  used[vz * N + vx - 1] = 1;
  used[vz * N + vx] = 1;
}

/**
 * A straight run of tiles along one wall (same wall side, connected, one level).
 * @param {Ctx} ctx
 * @returns {{ t: number, s: number, along: number, len: number } | null}
 */
function wallRun(ctx, minTiles, maxTiles, noPillars) {
  const { gen, d } = ctx;
  for (let c = 0; c < ctx.n; c++) {
    const t = candT[c];
    const s = candS[c];
    let lx = t % N;
    let lz = Math.floor(t / N);
    if (!free(ctx, lx, lz) || (noPillars && pillarNear(d, lx, lz))) continue;
    const along = (s + 1) % 4;
    const floor = gen.inf(lx, lz).floorA;
    let len = 1;
    while (len < maxTiles) {
      const x = lx + DX[along];
      const z = lz + DZ[along];
      if (gen.side(d, lx, lz, along) !== EDGE.OPEN || !free(ctx, x, z)) break;
      if (gen.side(d, x, z, s) !== EDGE.WALL || (gen.sideFlags(d, x, z, s) & EDGE_FLAG.NARROW)) break;
      if (Math.abs(gen.inf(x, z).floorA - floor) > 0.01 || (noPillars && pillarNear(d, x, z))) break;
      lx = x;
      lz = z;
      len++;
    }
    if (len >= minTiles) return { t, s, along, len };
  }
  return null;
}

// ------------------------------------------------------------------------------------------
// Odd scenes
// ------------------------------------------------------------------------------------------

/** @type {Record<string, (ctx: Ctx) => number>} */
const ODD = {
  /** A heap of furniture in the middle of a room, different every time. */
  pile(ctx) {
    const { d, rng } = ctx;
    const b = buryBlock(ctx);
    if (!b) return 0;
    d.addSolid(b.x - 1.65, b.x + 1.65, b.z - 1.65, b.z + 1.65);
    const count = irange(rng, F.pile.pieces);
    for (let k = 0; k < count; k++) {
      const layer = k < count * 0.45 ? 0 : k < count * 0.8 ? 1 : 2;
      const type = pick(rng, layer === 0 ? PILE_BASE : layer === 1 ? PILE_MID : PILE_TOP);
      const spec = FURN_SPEC[type];
      const r = [1.2, 0.9, 0.55][layer] * Math.sqrt(rng());
      const a = rng() * TAU;
      let pitch = (rng() - 0.5) * [0.25, 1.1, 1.4][layer];
      let roll = (rng() - 0.5) * [0.25, 1.1, 1.4][layer];
      let y = [0, 0.45 + rng() * 0.5, 1.0 + rng() * 0.75][layer];
      const pose = rng();
      if (layer === 0 && pose < 0.25) {
        roll = (rng() < 0.5 ? 1 : -1) * HALF_PI; // on its side
        y += spec.w / 2;
      } else if (layer > 0 && pose < 0.3) {
        roll = Math.PI + (rng() - 0.5) * 0.6; // upside down
        y += spec.h;
      } else if (layer > 0 && pose < 0.5) {
        pitch = (rng() < 0.5 ? 1 : -1) * HALF_PI; // face down / on its back
        y += spec.d / 2;
      }
      d.addFurniture(type, b.x + Math.cos(a) * r, b.floor + y, b.z + Math.sin(a) * r, rng() * TAU, 0, 0, pitch, roll);
    }
    return 1;
  },

  /** Chairs in a circle, facing a lamp that's still on. One of them is wrong. */
  circle(ctx) {
    const { d, rng } = ctx;
    const b = buryBlock(ctx);
    if (!b) return 0;
    d.addSolid(b.x - 1.7, b.x + 1.7, b.z - 1.7, b.z + 1.7);
    const n = rng() < 0.5 ? 7 : 8;
    const start = rng() * TAU;
    const outward = rng() < 0.15;
    const odd = Math.floor(rng() * n);
    const oddKind = rng();
    for (let k = 0; k < n; k++) {
      const a = start + (k / n) * TAU;
      const x = b.x + Math.cos(a) * 1.45;
      const z = b.z + Math.sin(a) * 1.45;
      let yaw = Math.atan2(Math.cos(a), Math.sin(a)) + (outward ? Math.PI : 0);
      if (k === odd) {
        if (oddKind < 0.3) continue; // an empty place
        if (oddKind < 0.6) yaw += Math.PI; // facing out
        else if (oddKind < 0.85) {
          d.addFurniture(FURN.WOOD_CHAIR, x, b.floor + FURN_SPEC[FURN.WOOD_CHAIR].w / 2, z, yaw, 0, 0, 0, HALF_PI);
          continue;
        }
      }
      d.addFurniture(FURN.WOOD_CHAIR, x, b.floor, z, yaw);
    }
    const centre = rng();
    if (centre < 0.6) d.addFurniture(FURN.FLOOR_LAMP_ON, b.x, b.floor, b.z, rng() * TAU);
    else if (centre < 0.8) d.addFurniture(FURN.ARMCHAIR, b.x, b.floor, b.z, rng() * TAU);
    else {
      d.addFurniture(FURN.CONSOLE_TABLE, b.x, b.floor, b.z, start);
      d.addFurniture(FURN.CRT_ON, b.x, b.floor + 0.76, b.z, start);
    }
    return 1;
  },

  /** Identical chairs along a wall, every metre, all facing the same way. Except one. */
  row(ctx) {
    const { d, rng } = ctx;
    const run = wallRun(ctx, F.row.minTiles, F.row.maxTiles, true);
    if (!run) return 0;
    const type = pick(rng, [FURN.WOOD_CHAIR, FURN.WOOD_CHAIR, FURN.WOOD_CHAIR, FURN.CABINET, FURN.FLOOR_LAMP_ON, FURN.NIGHTSTAND]);
    const spec = FURN_SPEC[type];
    const faceWall = type === FURN.WOOD_CHAIR && rng() < 0.5;
    const perTile = Math.max(1, Math.round(TILE / F.row.spacing));
    const count = run.len * perTile;
    const odd = rng() < 0.6 ? Math.floor(rng() * count) : -1;
    const oddKind = rng();
    const s = run.s;
    const lx0 = run.t % N;
    const lz0 = Math.floor(run.t / N);
    const floor = ctx.gen.inf(lx0, lz0).floorA;
    const out = TILE / 2 - HALF_WALL - 0.005 - spec.d / 2;
    const yaw = faceWall ? FACING_YAW[s] : FACING_YAW[(s + 2) % 4];
    const [hx, hz] = footprint(spec, s, 0);
    for (let k = 0; k < count; k++) {
      const tile = Math.floor(k / perTile);
      const lx = lx0 + DX[run.along] * tile;
      const lz = lz0 + DZ[run.along] * tile;
      used[lz * N + lx] = 1;
      const lat = -TILE / 2 + (k % perTile + 0.5) * (TILE / perTile);
      const x = (lx + 0.5) * TILE + DX[s] * out + DX[run.along] * lat;
      const z = (lz + 0.5) * TILE + DZ[s] * out + DZ[run.along] * lat;
      if (k === odd) {
        if (oddKind < 0.35) continue;
        if (oddKind < 0.7) {
          d.addFurniture(type, x, floor, z, yaw + Math.PI, hx + 0.01, hz + 0.01);
          continue;
        }
        d.addFurniture(type, x - DX[s] * 0.2, floor + spec.w / 2, z - DZ[s] * 0.2, yaw, 0, 0, 0, HALF_PI);
        continue;
      }
      const solid = clearOfCentres(d, x - hx - 0.01, x + hx + 0.01, z - hz - 0.01, z + hz + 0.01);
      d.addFurniture(type, x, floor, z, yaw, solid ? hx + 0.01 : 0, solid ? hz + 0.01 : 0);
    }
    return 1;
  },

  /** Chairs stacked into a twisting column that goes up through the ceiling. */
  tower(ctx) {
    const { d, rng } = ctx;
    for (let c = 0; c < ctx.n; c++) {
      const t = candT[c];
      const lx = t % N;
      const lz = Math.floor(t / N);
      if (!free(ctx, lx, lz) || pillarNear(d, lx, lz)) continue;
      const at = wallPlace(ctx, FURN.WOOD_CHAIR, t, candS[c], { centre: true });
      if (!at) continue;
      used[t] = 1;
      const count = irange(rng, F.tower.chairs);
      const dir = rng() < 0.5 ? 1 : -1;
      for (let k = 1; k < count; k++) {
        const flip = k % 2 === 1;
        const y = at.floor + k * 0.5 + (flip ? 0.95 : 0);
        d.addFurniture(FURN.WOOD_CHAIR, at.x, y, at.z, at.yaw + dir * k * F.tower.twist, 0, 0, (rng() - 0.5) * 0.12, flip ? Math.PI : 0);
      }
      return 1;
    }
    return 0;
  },

  /** Furniture that shouldn't be where it is: through walls, sunk in floors, stuck in ceilings. */
  embedded(ctx) {
    const { rng } = ctx;
    const count = irange(rng, F.count.embedded);
    let placed = 0;
    for (let i = 0; i < count; i++) {
      const mode = rng();
      if (mode < 0.4) placed += throughWall(ctx);
      else if (mode < 0.7) placed += sunk(ctx);
      else placed += hanging(ctx);
    }
    return placed;
  },

  /** The same MISSING poster, again and again along a wall. */
  posters(ctx) {
    const { rng } = ctx;
    const run = wallRun(ctx, 3, 8, false);
    if (!run) return 0;
    const count = Math.min(run.len, irange(rng, F.posters.count));
    const odd = Math.floor(rng() * count);
    const lx0 = run.t % N;
    const lz0 = Math.floor(run.t / N);
    for (let k = 0; k < count; k++) {
      const t = (lz0 + DZ[run.along] * k) * N + lx0 + DX[run.along] * k;
      if (k === odd) posterOn(ctx, t, run.s, (rng() - 0.5) * 0.6, 1.05 + rng() * 0.2, (rng() - 0.5) * 0.35);
      else posterOn(ctx, t, run.s, 0, 1.5, 0);
    }
    return 1;
  },

  /** A grid of lamps left on in an empty room, every 4 m. One is off, or knocked over. */
  lamps(ctx) {
    const { d, rng } = ctx;
    const size = irange(rng, F.lamps.size);
    const span = (size - 1) * 2;
    const start = Math.floor(rng() * N * N);
    for (let i = 0; i < N * N; i++) {
      const k = (start + i) % (N * N);
      const vx = 1 + (k % N);
      const vz = 1 + Math.floor(k / N);
      if (vx + span > N - 1 || vz + span > N - 1) continue;
      let ok = true;
      for (let a = 0; a < size && ok; a++) for (let b = 0; b < size && ok; b++) ok = openVertex(ctx, vx + a * 2, vz + b * 2);
      if (!ok) continue;
      const odd = Math.floor(rng() * size * size);
      const oddKind = rng();
      const floor = ctx.gen.inf(vx, vz).floorA;
      for (let a = 0; a < size; a++) {
        for (let b = 0; b < size; b++) {
          const x = (vx + a * 2) * TILE;
          const z = (vz + b * 2) * TILE;
          useVertex(vx + a * 2, vz + b * 2);
          if (a * size + b === odd && oddKind < 0.5) {
            d.addFurniture(oddKind < 0.25 ? FURN.FLOOR_LAMP : FURN.FLOOR_LAMP_ON, x, floor + 0.2, z, rng() * TAU, 0, 0, HALF_PI - 0.1, 0);
            continue;
          }
          const type = a * size + b === odd ? FURN.FLOOR_LAMP : FURN.FLOOR_LAMP_ON;
          d.addFurniture(type, x, floor, z, 0, 0.17, 0.17);
        }
      }
      return 1;
    }
    return 0;
  },

  /** Telephone poles in a line through the room, each leaning a little further than the last. */
  poles(ctx) {
    const { d, rng } = ctx;
    const P = F.poles;
    const want = irange(rng, P.count);
    const step = P.spacingTiles;
    const axis = rng() < 0.5 ? 0 : 1;
    const lean = rng() * TAU;
    const tilt = P.tiltStep[0] + rng() * (P.tiltStep[1] - P.tiltStep[0]);
    const start = Math.floor(rng() * N * N);
    for (let i = 0; i < N * N; i++) {
      const k = (start + i) % (N * N);
      const vx = 1 + (k % N);
      const vz = 1 + Math.floor(k / N);
      let n = 0;
      while (n < want) {
        const x = vx + (axis === 0 ? n * step : 0);
        const z = vz + (axis === 1 ? n * step : 0);
        if (!openVertex(ctx, x, z)) break;
        n++;
      }
      if (n < 3) continue;
      const floor = ctx.gen.inf(vx, vz).floorA;
      for (let p = 0; p < n; p++) {
        const x = vx + (axis === 0 ? p * step : 0);
        const z = vz + (axis === 1 ? p * step : 0);
        useVertex(x, z);
        let pitch = p * tilt + (rng() - 0.5) * 0.06;
        let y = floor;
        if (pitch > 1.3) {
          pitch = HALF_PI - 0.03;
          y += 0.14;
        }
        const solid = pitch < 0.6 ? 0.16 : 0;
        d.addFurniture(FURN.POLE, x * TILE, y, z * TILE, lean + (rng() - 0.5) * 0.3, solid, solid, pitch, 0);
      }
      return 1;
    }
    return 0;
  },
};

/** Half through a wall: one half in this room, the other in the next. */
function throughWall(ctx) {
  const { gen, d, rng } = ctx;
  for (let c = 0; c < ctx.n; c++) {
    const t = candT[c];
    const s = candS[c];
    const lx = t % N;
    const lz = Math.floor(t / N);
    const ox = lx + DX[s];
    const oz = lz + DZ[s];
    if (!free(ctx, lx, lz) || !free(ctx, ox, oz)) continue;
    if (Math.abs(gen.inf(ox, oz).floorA - gen.inf(lx, lz).floorA) > 0.01) continue;
    const type = pick(rng, THROUGH_WALL);
    const spec = FURN_SPEC[type];
    const skew = rng() < 0.4 ? (rng() < 0.5 ? 1 : -1) * (0.3 + rng() * 0.35) : 0;
    const [hx, hz] = footprint(spec, s, skew);
    // Centred on the wall line.
    const x = (lx + 0.5 + DX[s] * 0.5) * TILE;
    const z = (lz + 0.5 + DZ[s] * 0.5) * TILE;
    if (!clearOfCentres(d, x - hx, x + hx, z - hz, z + hz)) continue;
    const sinkY = rng() < 0.3 ? -rng() * 0.25 : 0;
    d.addFurniture(type, x, gen.inf(lx, lz).floorA + sinkY, z, FACING_YAW[(s + 2) % 4] + skew, hx, hz, (rng() - 0.5) * 0.1, 0);
    used[t] = 1;
    used[oz * N + ox] = 1;
    return 1;
  }
  return 0;
}

/** Half sunk into the floor at an angle, against a wall. */
function sunk(ctx) {
  const { rng } = ctx;
  for (let c = 0; c < ctx.n; c++) {
    const t = candT[c];
    if (!free(ctx, t % N, Math.floor(t / N))) continue;
    const type = pick(rng, SUNK);
    const spec = FURN_SPEC[type];
    // Going down into the carpet, leaning out into the room (tipping back would hide it in the wall).
    const depth = Math.min(0.7, spec.h * (0.2 + rng() * 0.25));
    const at = wallPlace(ctx, type, t, candS[c], {
      dy: -depth,
      pitch: -(0.1 + rng() * 0.2),
      roll: (rng() - 0.5) * 0.5,
    });
    if (!at) continue;
    used[t] = 1;
    return 1;
  }
  return 0;
}

/** Upside down, legs through the ceiling tiles, hanging near a wall above head height. */
function hanging(ctx) {
  const { gen, rng } = ctx;
  for (let c = 0; c < ctx.n; c++) {
    const t = candT[c];
    const lx = t % N;
    const lz = Math.floor(t / N);
    if (!free(ctx, lx, lz)) continue;
    const info = gen.inf(lx, lz);
    const type = pick(rng, HANGING);
    const spec = FURN_SPEC[type];
    const pen = 0.15 + rng() * 0.3;
    // Its lowest point stays above head height.
    if (info.ceil + pen - spec.h < info.floorA + 1.95) continue;
    const at = wallPlace(ctx, type, t, candS[c], {
      dy: info.ceil - info.floorA + pen,
      roll: Math.PI + (rng() - 0.5) * 0.3,
      pitch: (rng() - 0.5) * 0.4,
      noSolid: true,
    });
    if (!at) continue;
    used[t] = 1;
    return 1;
  }
  return 0;
}

// ------------------------------------------------------------------------------------------
// Normal scenes
// ------------------------------------------------------------------------------------------

/** @param {Ctx} ctx @param {string} scene */
function normalScene(ctx, scene) {
  if (scene === 'dining') return dining(ctx);
  const { rng } = ctx;
  const [lo, hi] = /** @type {any} */ (F.count)[scene];
  const want = lo + Math.floor(rng() * (hi - lo + 1));
  let anchor = -1;
  let placed = 0;
  for (let k = 0; k < want; k++) {
    let type = scene === 'scatter'
      ? SCATTER_TYPE[/** @type {keyof typeof SCATTER_TYPE} */ (weightedPick(F.scatter, rng()))]
      : SCENE_ITEMS[/** @type {'office'} */ (scene)][k % SCENE_ITEMS[/** @type {'office'} */ (scene)].length];
    if (type === FURN.FLOOR_LAMP && rng() < F.lampOnChance) type = FURN.FLOOR_LAMP_ON;
    for (let c = 0; c < ctx.n; c++) {
      const t = candT[c];
      if (used[t] || ctx.d.blocked[t]) continue;
      if (anchor >= 0 && scene !== 'scatter') {
        const ax = anchor % N;
        const az = Math.floor(anchor / N);
        if (Math.max(Math.abs((t % N) - ax), Math.abs(Math.floor(t / N) - az)) > F.sceneRadius) continue;
      }
      if (!placeOne(ctx, type, t, candS[c])) {
        // A sofa that won't fit makes way for an armchair, then a console table.
        if (type === FURN.SOFA3) type = FURN.ARMCHAIR;
        else if (type === FURN.ARMCHAIR && scene === 'living' && k === 0) type = FURN.CONSOLE_TABLE;
        continue;
      }
      used[t] = 1;
      if (anchor < 0) anchor = t;
      placed++;
      break;
    }
  }
  return placed;
}

/** Place one piece (and whatever comes with it). */
function placeOne(ctx, type, t, s) {
  const { d, rng } = ctx;
  const spec = FURN_SPEC[type];
  if (type === FURN.POSTER) return posterOn(ctx, t, s, (rng() - 0.5) * 0.8, 1.35 + rng() * 0.3, (rng() - 0.5) * 0.12);
  if (type === FURN.CABLE) return loosePlace(ctx, rng() < 0.5 ? FURN.CABLE : FURN.CABLE_B, t, s);
  if (!spec.wall) return loosePlace(ctx, type, t, s);
  const at = wallPlace(ctx, type, t, s);
  if (!at) return false;
  if (type === FURN.DESK) {
    // A monitor on the desk (sometimes still on), papers, and the chair pushed back from it.
    const tv = rng() < F.crtOnChance ? FURN.CRT_ON : FURN.CRT;
    const side = rng() < 0.5 ? 1 : -1;
    d.addFurniture(tv, at.x + at.ax * side * 0.3 + at.nx * 0.04, at.floor + 0.74, at.z + at.az * side * 0.3 + at.nz * 0.04, at.yaw + side * 0.15);
    if (rng() < 0.7) d.addFurniture(FURN.PAPERS, at.x - at.ax * side * 0.3, at.floor + 0.745, at.z - at.az * side * 0.3, rng() * TAU);
    const back = 0.55 + rng() * 0.35;
    d.addProp(PROP.CHAIR, at.x - at.nx * back + at.ax * (rng() - 0.5) * 0.4, at.floor, at.z - at.nz * back + at.az * (rng() - 0.5) * 0.4, FACING_YAW[s] + (rng() - 0.5) * 1.2, 0);
  } else if (type === FURN.TABLE) {
    // An expedition's table: a TV left running on it.
    d.addFurniture(FURN.CRT_ON, at.x + at.ax * 0.35, at.floor + 0.73, at.z + at.az * 0.35, at.yaw);
  } else if (type === FURN.CRT && rng() < F.crtOnChance) {
    d.furnType[d.furnCount - 1] = FURN.CRT_ON;
  } else if (TOP[type] !== undefined && rng() < 0.55) {
    lampOnTop(ctx, type, at, rng() < 0.5 ? 1 : -1);
  } else if (type === FURN.SOFA3 || type === FURN.ARMCHAIR || type === FURN.ARMCHAIR_PINK) {
    // Something left on the seat, or the cushion still dented: papers.
    if (rng() < 0.3) d.addFurniture(FURN.PAPERS, at.x - at.nx * 0.1, at.floor + 0.47, at.z - at.nz * 0.1, rng() * TAU);
  }
  return true;
}

/** A dining table in the middle of a room, its chairs pushed back. Buries its tile. */
function dining(ctx) {
  const { gen, d, rng } = ctx;
  const start = Math.floor(rng() * N * N);
  for (let i = 0; i < N * N; i++) {
    const t = (start + i) % (N * N);
    const lx = t % N;
    const lz = Math.floor(t / N);
    if (!free(ctx, lx, lz)) continue;
    const info = gen.inf(lx, lz);
    // Needs a room, not a corridor: open on at least three sides.
    let open = 0;
    for (let s = 0; s < 4; s++) if (gen.side(d, lx, lz, s) === EDGE.OPEN) open++;
    if (open < 3 || info.ceil - info.floorA < 2.4 || !canBlock(gen, d, t)) continue;
    d.block(t);
    used[t] = 1;
    const cx = (lx + 0.5) * TILE;
    const cz = (lz + 0.5) * TILE;
    const alongX = rng() < 0.5;
    const yaw = (alongX ? 0 : HALF_PI) + (rng() - 0.5) * 0.12;
    const floor = info.floorA;
    d.addFurniture(FURN.DINING_TABLE, cx, floor, cz, yaw, alongX ? 0.72 : 0.42, alongX ? 0.42 : 0.72);
    const fall = rng() < 0.3 ? Math.floor(rng() * 4) : -1;
    for (let k = 0; k < 4; k++) {
      const along = (k % 2 === 0 ? -1 : 1) * 0.35;
      const side = k < 2 ? -1 : 1;
      const pull = 0.62 + rng() * 0.25;
      // Local: along the table's length, out from its long side.
      const lxo = alongX ? along : side * pull;
      const lzo = alongX ? side * pull : along;
      const chairYaw = Math.atan2(lxo * (alongX ? 0 : 1), lzo * (alongX ? 1 : 0)) + (rng() - 0.5) * 0.5;
      if (k === fall) {
        d.addFurniture(FURN.WOOD_CHAIR, cx + lxo * 1.2, floor + FURN_SPEC[FURN.WOOD_CHAIR].w / 2, cz + lzo * 1.2, chairYaw, 0, 0, 0, HALF_PI);
      } else {
        d.addFurniture(FURN.WOOD_CHAIR, cx + lxo, floor, cz + lzo, chairYaw);
      }
    }
    const onTop = rng();
    if (onTop < 0.4) d.addFurniture(rng() < F.lampOnChance ? FURN.TABLE_LAMP_ON : FURN.TABLE_LAMP, cx + (rng() - 0.5) * 0.6, floor + 0.76, cz + (rng() - 0.5) * 0.3, rng() * TAU);
    else if (onTop < 0.7) d.addFurniture(FURN.PAPERS, cx, floor + 0.765, cz, rng() * TAU);
    else if (onTop < 0.8) d.addFurniture(FURN.CRT_ON, cx, floor + 0.76, cz, yaw);
    return 1;
  }
  return 0;
}

// ------------------------------------------------------------------------------------------
// Other places: dressed on purpose, the same way everywhere, which is what makes them wrong
// ------------------------------------------------------------------------------------------

/** @type {Record<number, (ctx: Ctx) => number>} */
const DRESS = {
  [ZONE.POOL]: dressPool,
  [ZONE.HOTEL]: dressHotel,
  [ZONE.COURTYARD]: dressCourtyard,
  [ZONE.DREAM]: dressDream,
  [ZONE.BASE]: dressBase,
  [ZONE.FACILITY]: dressFacility,
};

/** What stands along the walls of each kind of room in the Async building, and how thickly. */
const FAC_WALL = {
  lab: [FURN.WALL_CABINET, FURN.SHELF, FURN.WALL_CABINET, FURN.COOLER, FURN.CABINET, FURN.WHITEBOARD],
  office: [FURN.DESK, FURN.CABINET, FURN.WHITEBOARD, FURN.DESK, FURN.PLANT, FURN.SHELF, FURN.DESK],
  control: [FURN.CONSOLE, FURN.ELEC_CABINET, FURN.ELEC_CABINET, FURN.CONSOLE, FURN.MAP_BOARD, FURN.ELEC_CABINET],
  storage: [FURN.SHELF, FURN.BOXES_TALL, FURN.BLUE_BARREL, FURN.TARP_CRATE, FURN.SHELF, FURN.CRATE],
  break: [FURN.VENDING, FURN.COOLER, FURN.PLANT, FURN.COUCH, FURN.WHITEBOARD],
  archive: [FURN.CABINET, FURN.CABINET, FURN.SHELF, FURN.BOXES, FURN.CABINET],
  // Medicine cabinets, the cross on the wall, a chart board, water.
  medical: [FURN.WALL_CABINET, FURN.MED_SIGN, FURN.WALL_CABINET, FURN.WALL_CABINET, FURN.WHITEBOARD, FURN.WALL_CABINET, FURN.MED_SIGN, FURN.COOLER],
  corridor: [FURN.LOGO_PANEL, FURN.PLANT, FURN.COOLER],
  lobby: [FURN.PLANT, FURN.LOGO_PANEL, FURN.PLANT],
};
const FAC_DENSITY = { lab: 0.7, office: 0.65, control: 0.85, storage: 0.75, break: 0.55, archive: 0.8, medical: 0.95, corridor: 0.08, lobby: 0.3 };

/**
 * The Async Foundation's building: each kind of room furnished for its work (labs with island
 * benches and cupboards, offices with desks and whiteboards, the control room's consoles and
 * cabinets, stores, the archive, a break room with a drinks machine), the logo in the corridors,
 * a reception desk in the lobby and glass doors out to the street.
 */
function dressFacility(ctx) {
  const { gen, d, rng } = ctx;
  let placed = 0;
  const roomAt = (lx, lz) => {
    const a = gen.inf(lx, lz).area;
    return a && a.fac ? a.fac : null;
  };
  const counts = new Map();
  for (let c = 0; c < ctx.n; c++) {
    const t = candT[c];
    const lx = t % N;
    const lz = Math.floor(t / N);
    if (!free(ctx, lx, lz)) continue;
    const r = roomAt(lx, lz);
    if (!r || rng() > FAC_DENSITY[r.kind]) continue;
    const list = FAC_WALL[r.kind];
    const k = counts.get(r.id) || 0;
    const type = list[k % list.length];
    const o = type === FURN.LOGO_PANEL ? { exact: true, centre: true, dy: 1.25 } : type === FURN.WHITEBOARD ? { exact: true, centre: true } : type === FURN.MED_SIGN ? { exact: true, centre: true, dy: 1.75 } : type === FURN.WALL_CABINET ? { noSolid: true, exact: true } : {};
    const at = wallPlace(ctx, type, t, candS[c], o);
    if (!at) continue;
    counts.set(r.id, k + 1);
    used[t] = 1;
    placed++;
    if (type === FURN.DESK || type === FURN.CONSOLE) {
      // A monitor on the desk, a chair pulled up to it.
      if (type === FURN.DESK) d.addFurniture(rng() < 0.35 ? FURN.CRT_ON : FURN.CRT, at.x - at.ax * 0.25 + at.nx * 0.02, at.floor + 0.755, at.z - at.az * 0.25 + at.nz * 0.02, at.yaw);
      d.addFurniture(FURN.OFFICE_CHAIR, at.x - at.nx * 0.75, at.floor, at.z - at.nz * 0.75, at.yaw + Math.PI + (rng() - 0.5) * 0.8);
    }
  }
  for (let lz = 0; lz < N; lz++) {
    for (let lx = 0; lx < N; lx++) {
      const r = roomAt(lx, lz);
      if (!r) continue;
      const info = gen.inf(lx, lz);
      const zone = /** @type {any} */ (info.zone);
      const rx = ctx.X0 + lx - zone.x0 - r.x0;
      const rz = ctx.Z0 + lz - zone.z0 - r.z0;
      const w = r.x1 - r.x0;
      const h = r.z1 - r.z0;
      const t = lz * N + lx;
      const cx = (lx + 0.5) * TILE;
      const cz = (lz + 0.5) * TILE;
      if (!free(ctx, lx, lz)) continue;
      const island = ((r.kind === 'lab' || r.kind === 'medical') && rx % 3 === 2 && rz % 3 === 2) || (r.kind === 'lobby' && rx === (w >> 1) && rz === h - 3);
      // (Well inside an open room, two tiles apart: burying one never cuts anything off.)
      if (!island || rx < 2 || rz < 2 || rx > w - 3 || rz > h - 3) continue;
      d.block(t);
      used[t] = 1;
      if (r.kind === 'lab') {
        if (!d.addFurniture(FURN.LAB_BENCH, cx, info.floorA, cz, 0, 0.99, 0.47)) continue;
        for (const s of [-1, 1]) if (rng() < 0.7) d.addFurniture(FURN.STOOL, cx + (rng() - 0.5) * 1.2, info.floorA, cz + s * 0.72, rng() * TAU);
      } else if (r.kind === 'medical') {
        // A bed, its head to the north, and a trolley of things beside it.
        if (!d.addFurniture(FURN.COT, cx, info.floorA, cz, HALF_PI, 0.26, 0.96)) continue;
        if (rng() < 0.6) d.addFurniture(FURN.STOOL, cx + 0.8, info.floorA, cz + (rng() - 0.5) * 0.8, rng() * TAU);
      } else if (!d.addFurniture(FURN.RECEPTION, cx, info.floorA, cz, Math.PI, 1.36, 0.37)) continue;
      placed++;
    }
  }
  return placed;
}

/**
 * The Async people's gear left about in the Backrooms near their base: scaffold towers, tarped
 * stacks, blue drums, white tiles laid over the carpet, a camera on a tripod.
 */
function asyncCamp(ctx) {
  const { gen, d, rng } = ctx;
  let placed = 0;
  const wall = [FURN.SCAFFOLD, FURN.TARP_CRATE, FURN.BLUE_BARREL, FURN.BLUE_BARREL, FURN.TARP_CRATE, FURN.BOXES, FURN.CRATE];
  const want = 3 + Math.floor(rng() * 4);
  let tripod = rng() < 0.5;
  for (let c = 0; c < ctx.n && placed < want; c++) {
    const t = candT[c];
    if (!free(ctx, t % N, Math.floor(t / N))) continue;
    if (tripod) {
      loosePlace(ctx, FURN.TRIPOD, t, candS[c]);
      used[t] = 1;
      tripod = false;
      continue;
    }
    if (wallPlace(ctx, wall[placed % wall.length], t, candS[c])) {
      used[t] = 1;
      placed++;
    }
  }
  const tiles = 2 + Math.floor(rng() * 4);
  for (let k = 0, tries = 0; k < tiles && tries < 80; tries++) {
    const lx = 1 + Math.floor(rng() * (N - 2));
    const lz = 1 + Math.floor(rng() * (N - 2));
    if (!free(ctx, lx, lz)) continue;
    d.addFurniture(FURN.FLOOR_TILES, (lx + 0.5) * TILE, gen.inf(lx, lz).floorA, (lz + 0.5) * TILE, Math.floor(rng() * 4) * HALF_PI);
    used[lz * N + lx] = 1;
    k++;
    placed++;
  }
  return placed;
}

/** Tile or vertex coordinates relative to its hall's (or zone's) origin. */
function rel(ctx, lx, lz, owner) {
  return [ctx.X0 + lx - owner.x0, ctx.Z0 + lz - owner.z0];
}

/** An EXIT sign hanging from the ceiling, offset from the tile centre. */
function hangSign(ctx, t, ox, oz, yaw) {
  const lx = t % N;
  const lz = Math.floor(t / N);
  const info = ctx.gen.inf(lx, lz);
  return ctx.d.addFurniture(FURN.EXIT_SIGN, (lx + 0.5) * TILE + ox, info.ceil - FURN_SPEC[FURN.EXIT_SIGN].h, (lz + 0.5) * TILE + oz, yaw);
}

/**
 * Hotel wing: a door on every other tile down both sides of every corridor, a sconce between
 * each pair, EXIT signs at the crossings and over every way out (back into the Backrooms).
 * The rooms behind the doors are sealed, so every door is only ever a door.
 */
function dressHotel(ctx) {
  const { gen, d } = ctx;
  const H = Z.hotel;
  let placed = 0;
  for (let lz = 0; lz < N; lz++) {
    for (let lx = 0; lx < N; lx++) {
      const t = lz * N + lx;
      if (!free(ctx, lx, lz)) continue;
      const info = gen.inf(lx, lz);
      const zone = info.zone;
      if (!zone || info.hotelRoom) continue;
      const [rx, rz] = rel(ctx, lx, lz, zone);
      if (rz % H.rowEvery === 2 && rx % H.colEvery === 4 && hangSign(ctx, t, 0, 0, HALF_PI)) placed++;
      for (let s = 0; s < 4; s++) {
        const o = gen.inf(lx + DX[s], lz + DZ[s]);
        const side = gen.side(d, lx, lz, s);
        if (side === EDGE.OPEN && o.zone !== zone) {
          if (hangSign(ctx, t, DX[s] * 0.6, DZ[s] * 0.6, FACING_YAW[s])) placed++;
          continue;
        }
        if (side !== EDGE.WALL) continue;
        const along = s === 0 || s === 2 ? rx : rz;
        if (along % 2 === 0) {
          if (wallPlace(ctx, FURN.HOTEL_DOOR, t, s, { exact: true, centre: true })) placed++;
        } else if (o.hotelRoom) {
          wallPlace(ctx, FURN.SCONCE, t, s, { exact: true, centre: true, dy: 1.62 });
        }
      }
    }
  }
  return placed;
}

/**
 * Poolrooms: potted palms pushed into corners, a row of identical loungers along a wall, and
 * sometimes a wet-floor sign standing in the water.
 */
function dressPool(ctx) {
  const { rng } = ctx;
  let placed = 0;
  const palms = irange(rng, [2, 5]);
  for (let c = 0; c < ctx.n && placed < palms; c++) {
    const t = candT[c];
    if (!free(ctx, t % N, Math.floor(t / N))) continue;
    if (wallPlace(ctx, FURN.PLANT, t, candS[c])) {
      used[t] = 1;
      placed++;
    }
  }
  if (rng() < 0.65) {
    const run = wallRun(ctx, 2, 5, true);
    if (run) {
      const lx0 = run.t % N;
      const lz0 = Math.floor(run.t / N);
      for (let k = 0; k < run.len; k++) {
        const t = (lz0 + DZ[run.along] * k) * N + lx0 + DX[run.along] * k;
        if (!wallPlace(ctx, FURN.SUNBED, t, run.s, { exact: true, centre: true })) break;
        used[t] = 1;
      }
      placed++;
    }
  }
  if (rng() < 0.3) {
    for (let c = 0; c < ctx.n; c++) {
      const t = candT[c];
      if (!free(ctx, t % N, Math.floor(t / N))) continue;
      loosePlace(ctx, FURN.WET_SIGN, t, candS[c]);
      used[t] = 1;
      placed++;
      break;
    }
  }
  return placed;
}

/** A piece standing on a tile corner (street lamps, benches, trees). */
function atVertex(ctx, type, vx, vz, ox, oz, yaw, solidX, solidZ, scale = 1) {
  const floor = ctx.gen.inf(vx, vz).floorA;
  useVertex(vx, vz);
  return ctx.d.addFurniture(type, vx * TILE + ox, floor, vz * TILE + oz, yaw, solidX, solidZ, 0, 0, scale);
}

/** A tree on a tile corner: random size and turn. */
function tree(ctx, vx, vz) {
  const { rng } = ctx;
  return atVertex(ctx, FURN.TREE, vx, vz, (rng() - 0.5) * 0.3, (rng() - 0.5) * 0.3, rng() * TAU, 0.2, 0.2, 0.75 + rng() * 0.55);
}

/**
 * Courtyard: street lamps and benches along every path (lamps every 8 m, benches halfway
 * between, facing the path), trees on the lawns.
 */
function dressCourtyard(ctx) {
  const { gen, rng } = ctx;
  const P = Z.courtyard.pathEvery;
  let placed = 0;
  for (let vz = 1; vz < N; vz++) {
    for (let vx = 1; vx < N; vx++) {
      const hall = gen.inf(vx, vz).hall;
      if (!hall || !openVertex(ctx, vx, vz)) continue;
      const [rx, rz] = rel(ctx, vx, vz, hall);
      // A vertex on the west edge of a north-south path, or the north edge of an east-west one.
      const onX = rx % P === 0;
      const onZ = rz % P === 0;
      let ok = false;
      if (onX && !onZ && rz % 4 === 2) ok = atVertex(ctx, FURN.STREET_LAMP, vx, vz, 0, 0, FACING_YAW[1], 0.12, 0.12);
      else if (onZ && !onX && rx % 4 === 2) ok = atVertex(ctx, FURN.STREET_LAMP, vx, vz, 0, 0, FACING_YAW[2], 0.12, 0.12);
      else if (onX && !onZ && rz % 4 === 0) ok = atVertex(ctx, FURN.BENCH, vx, vz, -0.36, 0, FACING_YAW[1], 0.26, 0.61);
      else if (onZ && !onX && rx % 4 === 0) ok = atVertex(ctx, FURN.BENCH, vx, vz, 0, -0.36, FACING_YAW[2], 0.61, 0.26);
      else if (rx % P >= 2 && rz % P >= 2 && rng() < 0.1) ok = tree(ctx, vx, vz);
      if (ok) placed++;
    }
  }
  return placed;
}

/** No tree or lamp in the road or the mirror lake. */
function grassVertex(ctx, vx, vz) {
  const d = ctx.d;
  for (const [x, z] of [[vx - 1, vz - 1], [vx, vz - 1], [vx - 1, vz], [vx, vz]]) {
    if (d.floorStyle[z * N + x] !== FLOOR_STYLE.GRASS) return false;
  }
  return true;
}

/**
 * Dreamscapes. Meadow: soap bubbles drifting at every height, a few trees, now and then a bench
 * facing nothing. Suburbs: identical houses on identical lots, street lamps, trees in the side
 * yards. Hills: almost nothing; sometimes a single street lamp, lit, miles from anywhere.
 */
function dressDream(ctx) {
  const { gen, d, rng } = ctx;
  let variant = 0;
  for (let t = 0; t < N * N; t++) {
    if (d.zone[t] === ZONE.DREAM) {
      variant = gen.inf(t % N, Math.floor(t / N)).variant;
      break;
    }
  }
  let placed = 0;
  if (variant === 1) placed += suburbs(ctx);
  const treeChance = [0.012, 0, 0.018][variant];
  for (let vz = 1; vz < N && treeChance > 0; vz++) {
    for (let vx = 1; vx < N; vx++) {
      if (rng() >= treeChance || !openVertex(ctx, vx, vz) || !grassVertex(ctx, vx, vz)) continue;
      if (tree(ctx, vx, vz)) placed++;
    }
  }
  if (variant === 0) {
    const count = irange(rng, [14, 26]);
    for (let k = 0; k < count; k++) {
      const t = Math.floor(rng() * N * N);
      if (d.zone[t] !== ZONE.DREAM || d.blocked[t]) continue;
      const floor = gen.inf(t % N, Math.floor(t / N)).floorA;
      const r = rng();
      const scale = 0.16 + r * r * 1.15;
      const y = floor + 0.5 + scale / 2 + rng() * rng() * 7;
      d.addFurniture(FURN.BUBBLE, ((t % N) + rng()) * TILE, y, (Math.floor(t / N) + rng()) * TILE, 0, 0, 0, 0, 0, scale);
      placed++;
    }
  }
  if ((variant === 0 && rng() < 0.2) || (variant === 2 && rng() < 0.14)) {
    const M = N - 1;
    const start = Math.floor(rng() * M * M);
    for (let i = 0; i < M * M; i++) {
      const k = (start + i) % (M * M);
      const vx = 1 + (k % M);
      const vz = 1 + Math.floor(k / M);
      if (!openVertex(ctx, vx, vz) || !grassVertex(ctx, vx, vz)) continue;
      const yaw = rng() * TAU;
      if (variant === 0) atVertex(ctx, FURN.BENCH, vx, vz, 0, 0, yaw, 0, 0);
      else atVertex(ctx, FURN.STREET_LAMP, vx, vz, 0, 0, yaw, 0.12, 0.12);
      placed++;
      break;
    }
  }
  return placed;
}

/**
 * Suburbs: lots five tiles wide (a 3 × 3 house and a two-tile side yard) on the four grass rows
 * between streets. Each house faces one of the two streets and buries its nine tiles.
 */
function suburbs(ctx) {
  const { gen, d } = ctx;
  let placed = 0;
  for (let lz = 1; lz + 2 < N - 1; lz++) {
    for (let lx = 1; lx + 2 < N - 1; lx++) {
      const info = gen.inf(lx, lz);
      const hall = info.hall;
      if (!hall || info.zoneKind !== ZONE.DREAM) continue;
      const [rx, rz] = rel(ctx, lx, lz, hall);
      if (rx % 5 !== 1) continue;
      const m = rz % 6;
      if (m > 1) continue;
      const south = (hash3(gen.seed, hall.x0 + Math.floor(rx / 5), hall.z0 + Math.floor(rz / 6), SALT_ZONE) & 1) === 1;
      if (m !== (south ? 0 : 1)) continue;
      let ok = true;
      for (let z = lz; z < lz + 3 && ok; z++) {
        for (let x = lx; x < lx + 3 && ok; x++) {
          const o = gen.inf(x, z);
          ok = free(ctx, x, z) && d.floorStyle[z * N + x] === FLOOR_STYLE.GRASS && o.hall === hall && Math.abs(o.floorA - info.floorA) < 0.01;
        }
      }
      if (!ok) continue;
      const tiles = [];
      for (let z = lz; z < lz + 3; z++) for (let x = lx; x < lx + 3; x++) tiles.push(z * N + x);
      let done = 0;
      for (; done < tiles.length; done++) {
        if (!canBlock(gen, d, tiles[done])) break;
        d.block(tiles[done]);
      }
      if (done < tiles.length) {
        for (let j = 0; j < done; j++) unblock(d, tiles[j]);
        continue;
      }
      for (const t of tiles) used[t] = 1;
      if (d.addFurniture(FURN.HOUSE, (lx + 1.5) * TILE, info.floorA, (lz + 1.5) * TILE, FACING_YAW[south ? 2 : 0], 2.82, 2.82)) placed++;
    }
  }
  // Street lamps on alternate sides of each street, a tree in most side yards.
  for (let vz = 1; vz < N; vz++) {
    for (let vx = 1; vx < N; vx++) {
      const hall = gen.inf(vx, vz).hall;
      if (!hall || !openVertex(ctx, vx, vz)) continue;
      const [rx, rz] = rel(ctx, vx, vz, hall);
      const m = rz % 6;
      if ((m === 4 && rx % 10 === 0) || (m === 0 && rx % 10 === 5)) {
        if (atVertex(ctx, FURN.STREET_LAMP, vx, vz, 0, 0, FACING_YAW[m === 4 ? 2 : 0], 0.12, 0.12)) placed++;
      } else if (m === 2 && rx % 5 === 0 && ctx.rng() < 0.6) {
        if (tree(ctx, vx, vz)) placed++;
      }
    }
  }
  return placed;
}

// ------------------------------------------------------------------------------------------
// The Async Foundation base, and the real world outside it
// ------------------------------------------------------------------------------------------

const BASE_TEMPLATE = baseTemplate();
/** Tiles the crew stand on at work ("x,z" from the base's corner): nothing else goes there. */
const BASE_POSTS = new Set(BASE_TEMPLATE.stations.flatMap((s) => [s, s.to, ...(s.route || [])].filter(Boolean).map((p) => `${Math.floor(p.x)},${Math.floor(p.z)}`)));

/**
 * The base: every piece of its template that stands in this chunk, then sandbags inside each of
 * its ways in from the Backrooms.
 */
function dressBase(ctx) {
  const { gen, d } = ctx;
  let placed = 0;
  /** @type {any} */
  let zone = null;
  for (let t = 0; t < N * N && !zone; t++) {
    if (d.zone[t] === ZONE.BASE) zone = gen.inf(t % N, Math.floor(t / N)).zone;
  }
  if (!zone) return 0;
  for (const p0 of BASE_TEMPLATE.pieces) {
    let p = p0;
    if (p0.side >= 0 && p0.type !== FURN.ASYNC_SIGN) {
      // Along its wall to where the wall is solid (a doorway may be where the plan put it).
      // Decided from the layout itself (not this chunk's edges), so every chunk agrees on it.
      const off = wallSlide(p0, (bx, bz, side) => baseWallSolid(gen.regions, zone, bx, bz, side));
      if (off === null) continue;
      const alongZ = p0.side === 1 || p0.side === 3;
      p = { ...p0, x: p0.x + (alongZ ? 0 : off), z: p0.z + (alongZ ? off : 0) };
    }
    const lx = zone.x0 + p.x - ctx.X0;
    const lz = zone.z0 + p.z - ctx.Z0;
    if (lx < 0 || lz < 0 || lx >= N || lz >= N) continue;
    const t = lz * N + lx;
    if (d.zone[t] !== ZONE.BASE) continue;
    if (p.side >= 0) {
      if (gen.side(d, lx, lz, p.side) !== EDGE.WALL && p.type !== FURN.ASYNC_SIGN) continue;
      if (p.type === FURN.ASYNC_SIGN) {
        // Centred over the doorway, flat on the wall above it.
        const floor = gen.inf(lx, lz).floorA;
        const z = lz * TILE + HALF_WALL + 0.04;
        if (d.addFurniture(FURN.ASYNC_SIGN, (lx + 0.5) * TILE, floor + (p.dy || 0), z, FACING_YAW[2])) placed++;
        continue;
      }
      if (used[t]) continue;
      if (wallPlace(ctx, p.type, t, p.side, { exact: true, centre: true, dy: p.dy || 0, noPillars: true })) {
        used[t] = 1;
        placed++;
      }
      continue;
    }
    // Free-standing: in the middle of its tile (solid ones bury it, if that's safe).
    const spec = FURN_SPEC[p.type];
    const info = gen.inf(lx, lz);
    const x = (lx + 0.5) * TILE;
    const z = (lz + 0.5) * TILE;
    const yaw = p.yaw || 0;
    let hx = 0;
    let hz = 0;
    if (spec.solid) {
      // The base is one open room: a tile off its outline can be buried without cutting anything
      // off (canBlock can't see past this chunk's edges, so it would refuse there).
      const inner = p.x > 0 && p.z > 0 && p.x < zone.x1 - zone.x0 - 1 && p.z < zone.z1 - zone.z0 - 1;
      if (used[t] || d.blocked[t] || !(inner || canBlock(gen, d, t))) continue;
      d.block(t);
      const c = Math.abs(Math.cos(yaw));
      const s = Math.abs(Math.sin(yaw));
      hx = c * spec.w / 2 + s * spec.d / 2;
      hz = s * spec.w / 2 + c * spec.d / 2;
    }
    if (!d.addFurniture(p.type, x, info.floorA + (p.dy || 0), z, yaw, hx, hz)) continue;
    used[t] = 1;
    placed++;
    for (let k = 1; k <= (p.stack || 0); k++) d.addFurniture(p.type, x + 0.03 * k, info.floorA + spec.h * k, z - 0.02 * k, yaw + 0.12 * k);
  }
  // Sandbags just inside each way in from the Backrooms, either side of the path.
  for (let lz = 0; lz < N; lz++) {
    for (let lx = 0; lx < N; lx++) {
      const t = lz * N + lx;
      if (d.zone[t] !== ZONE.BASE) continue;
      for (let s = 1; s < 4; s++) {
        if (gen.side(d, lx, lz, s) !== EDGE.OPEN) continue;
        const o = gen.inf(lx + DX[s], lz + DZ[s]);
        if (o.zoneKind === ZONE.BASE) continue;
        // The heavy frame round the way in.
        d.addFurniture(FURN.PORTAL_FRAME, (lx + 0.5 + DX[s] * 0.48) * TILE, gen.inf(lx, lz).floorA, (lz + 0.5 + DZ[s] * 0.48) * TILE, s === 1 || s === 3 ? HALF_PI : 0);
        // Two tiles in, one to each side.
        const inX = -DX[s] * 2;
        const inZ = -DZ[s] * 2;
        for (const side of [-1, 1]) {
          const x = lx + inX + DX[(s + 1) % 4] * side;
          const z = lz + inZ + DZ[(s + 1) % 4] * side;
          if (x < 0 || z < 0 || x >= N || z >= N) continue;
          const u = z * N + x;
          if (used[u] || d.zone[u] !== ZONE.BASE || BASE_POSTS.has(`${ctx.X0 + x - zone.x0},${ctx.Z0 + z - zone.z0}`)) continue;
          if (!free(ctx, x, z) || !canBlock(gen, d, u)) continue;
          d.block(u);
          const yaw = FACING_YAW[s];
          const alongX = s === 0 || s === 2;
          if (d.addFurniture(FURN.SANDBAGS, (x + 0.5) * TILE, gen.inf(x, z).floorA, (z + 0.5) * TILE, yaw, alongX ? 0.92 : 0.3, alongX ? 0.3 : 0.92)) {
            used[u] = 1;
            placed++;
          } else {
            unblock(d, u);
          }
        }
      }
    }
  }
  return placed;
}

/**
 * Is side `side` of base tile (bx, bz) solid wall: the base's outline there, and no doorway?
 * @param {import('./RegionGenerator.js').RegionGenerator} regions
 */
function baseWallSolid(regions, zone, bx, bz, side) {
  const w = zone.x1 - zone.x0;
  const h = zone.z1 - zone.z0;
  const inside = (x, z) => x >= 0 && z >= 0 && x < w && z < h;
  if (!inside(bx, bz) || inside(bx + DX[side], bz + DZ[side])) return false;
  const tx = zone.x0 + bx;
  const tz = zone.z0 + bz;
  const vertical = side === 1 || side === 3;
  return !regions.doorAt(side === 1 ? tx + 1 : tx, side === 2 ? tz + 1 : tz, vertical);
}

const REAL_HOUSES = [FURN.HOUSE, FURN.HOUSE_GREEN, FURN.HOUSE_TAN, FURN.HOUSE_BLUE, FURN.HOUSE_GREEN, FURN.HOUSE_TAN];
const REAL_CARS = [FURN.CAR_RED, FURN.CAR_BLUE, FURN.CAR_SILVER, FURN.CAR_SILVER];

// ------------------------------------------------------------------------------------------
// Set pieces (rooms the layout chose: see Layout SCENE)
// ------------------------------------------------------------------------------------------

/**
 * Build the set pieces whose rooms touch this chunk. Each piece is placed only by the chunk
 * that holds its anchor tile; scattered things (toys, books) go on this chunk's part of the room.
 * @param {Ctx} ctx
 * @returns {number}
 */
function setPieces(ctx) {
  const { gen, d, rng, X0, Z0 } = ctx;
  const seen = new Set();
  let placed = 0;
  for (let t = 0; t < N * N; t++) {
    const lx = t % N;
    const lz = (t / N) | 0;
    const a = gen.inf(lx, lz).area;
    if (!a || !a.scene || seen.has(a)) continue;
    seen.add(a);
    const rx0 = Math.floor((X0 + lx) / REGION_TILES) * REGION_TILES;
    const rz0 = Math.floor((Z0 + lz) / REGION_TILES) * REGION_TILES;
    const ax = rx0 + a.sceneX - X0;
    const az = rz0 + a.sceneZ - Z0;
    const here = ax >= 0 && az >= 0 && ax < N && az < N;
    // This chunk's free tiles of the room, shuffled (for things left on the floor).
    const tiles = [];
    for (let u = 0; u < N * N; u++) {
      if (gen.inf(u % N, (u / N) | 0).area !== a || d.blocked[u] || d.flags[u] & (TILE_FLAG.CUT | TILE_FLAG.RAMP)) continue;
      if (gen.inf(u % N, (u / N) | 0).lflags & LT.CLEAR) continue;
      tiles.push(u);
    }
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = tiles[i]; tiles[i] = tiles[j]; tiles[j] = tmp;
    }
    const scatter = (type, count) => {
      for (let k = 0; k < Math.min(count, tiles.length); k++) {
        const u = tiles[k];
        const x = ((u % N) + 0.5) * TILE + (rng() - 0.5) * 0.6;
        const z = (((u / N) | 0) + 0.5) * TILE + (rng() - 0.5) * 0.6;
        d.addFurniture(type, x, gen.inf(u % N, (u / N) | 0).floorA, z, rng() * TAU);
        used[u] = 1;
      }
    };
    const floorAt = (x, z) => gen.inf(x, z).floorA;
    const cxm = (ax + 0.5) * TILE;
    const czm = (az + 0.5) * TILE;
    const dir = a.sceneDir;
    if (a.scene === SCENE.HOUSE) {
      if (here) {
        // The house body is 5.7 m square; its porch reaches 0.7 m further out the front.
        const f = DX[dir] !== 0 ? [2.85 + (DX[dir] < 0 ? 0.7 : 0), 2.85 + (DX[dir] > 0 ? 0.7 : 0), 2.85, 2.85]
          : [2.85, 2.85, 2.85 + (DZ[dir] < 0 ? 0.7 : 0), 2.85 + (DZ[dir] > 0 ? 0.7 : 0)];
        d.addFurniture(FURN.HOUSE_BLUE, cxm, floorAt(ax, az), czm, FACING_YAW[dir]);
        d.addSolid(cxm - f[0], cxm + f[1], czm - f[2], czm + f[3]);
        placed++;
      }
      scatter(FURN.TOYS, 3);
    } else if (a.scene === SCENE.XMAS) {
      if (here) {
        d.addFurniture(FURN.XMAS_TREE, cxm, floorAt(ax, az), czm, rng() * TAU, 0.45, 0.45);
        d.addFurniture(FURN.PRESENTS, cxm, floorAt(ax, az), czm, rng() * TAU);
        placed++;
      }
      if (rng() < 0.5) scatter(FURN.TOYS, 1);
    } else if (a.scene === SCENE.BOOKS) {
      if (here) {
        d.addFurniture(FURN.BOOKS, cxm, floorAt(ax, az), czm, rng() * TAU);
        d.addFurniture(FURN.DOORFRAME, cxm + (rng() - 0.5) * 0.4, floorAt(ax, az), czm + (rng() - 0.5) * 0.4, FACING_YAW[dir] + (rng() - 0.5) * 0.3);
        placed++;
      }
      scatter(FURN.BOOKS, 2);
      // A radiator on one of the walls.
      for (const u of tiles) {
        let side = -1;
        for (let s = 0; s < 4 && side < 0; s++) if (gen.side(d, u % N, (u / N) | 0, s) === EDGE.WALL) side = s;
        if (side < 0) continue;
        const out = TILE / 2 - HALF_WALL - 0.09;
        d.addFurniture(FURN.RADIATOR, ((u % N) + 0.5) * TILE + DX[side] * out, gen.inf(u % N, (u / N) | 0).floorA, (((u / N) | 0) + 0.5) * TILE + DZ[side] * out, FACING_YAW[(side + 2) % 4]);
        break;
      }
    } else if (here && (a.scene === SCENE.LADDER || a.scene === SCENE.WINDOW)) {
      // Against the wall on side `dir` of the anchor tile.
      if (gen.side(d, ax, az, dir) !== EDGE.WALL) continue;
      const out = TILE / 2 - HALF_WALL;
      const wx = cxm + DX[dir] * out;
      const wz = czm + DZ[dir] * out;
      const floor = floorAt(ax, az);
      const yaw = FACING_YAW[(dir + 2) % 4];
      if (a.scene === SCENE.LADDER) {
        d.addFurniture(FURN.LADDER, wx, floor, wz, yaw);
        d.addFurniture(FURN.WALL_HOLE, wx - DX[dir] * 0.004, floor + 5.15, wz - DZ[dir] * 0.004, yaw);
      } else {
        d.addFurniture(FURN.WALL_HOLE, wx - DX[dir] * 0.004, floor + 0.95, wz - DZ[dir] * 0.004, yaw);
        // A chair pulled up to it, facing the hole.
        d.addFurniture(FURN.WOOD_CHAIR, wx - DX[dir] * 0.75, floor, wz - DZ[dir] * 0.75, FACING_YAW[dir] + (rng() - 0.5) * 0.2);
      }
      used[az * N + ax] = 1;
      placed++;
    }
  }
  return placed;
}
