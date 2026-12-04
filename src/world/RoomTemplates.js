import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { weightedPick } from '../core/rng.js';
import { ANOMALY, EDGE, EDGE_FLAG, PROP, RAMP, TILE_FLAG } from './ChunkData.js';
import { LT } from './Layout.js';

const N = CHUNK_TILES;
const A = CONFIG.anomalies;
const P = EDGE_FLAG.PROTECTED;

/** Direction offsets: 0=N 1=E 2=S 3=W. */
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
/** Yaw that makes a prop's front (−Z at yaw 0) face each direction. */
export const FACING_YAW = [0, -Math.PI / 2, Math.PI, Math.PI / 2];

/**
 * @typedef {{
 *   inf: (lx: number, lz: number) => import('./RegionGenerator.js').TileInfo,
 *   setSide: (d: import('./ChunkData.js').ChunkData, x: number, z: number, side: number, type: number, flags: number) => void,
 * }} GenContext
 */

/**
 * Pick an anomaly type for a chunk.
 * @param {number} roll 0..1
 * @returns {number} ANOMALY.*
 */
export function pickAnomaly(roll) {
  const k = weightedPick(A.weights, roll);
  return {
    pitRoom: ANOMALY.PIT_ROOM,
    smallDoor: ANOMALY.SMALL_DOOR,
    loop: ANOMALY.LOOP,
    manila: ANOMALY.MANILA,
    hum: ANOMALY.HUM,
  }[k];
}

/**
 * Every tile in the (inclusive) rect plus a one-tile margin is ordinary level-0 floor of one
 * and the same room (no hall, pit, ramp, diagonal wall or doorway approach), and the rect stays
 * off the chunk border so all of its walls are interior edges this chunk owns. The room's own
 * doors are all outside it, so the anomaly never closes one.
 * @param {GenContext} ctx
 */
function flatArea(ctx, x0, z0, x1, z1) {
  if (x0 < 1 || z0 < 1 || x1 > N - 2 || z1 > N - 2) return false;
  const key = ctx.inf(x0, z0).areaKey;
  if (key < 0) return false;
  const bad = LT.VOID | LT.HOLE | LT.DEAD | LT.CUT | LT.CRAWL | LT.PLATFORM | LT.CLEAR | LT.SEALED;
  // Clear of the room's own wall stubs too: an anomaly's shell across a gap between two stubs
  // would wall off whatever lies beyond it.
  const X0 = ctx.cx * N;
  const Z0 = ctx.cz * N;
  for (let z = z0 - 1; z <= z1 + 1; z++) {
    for (let x = x0 - 1; x <= x1 + 1; x++) {
      const t = ctx.inf(x, z);
      if (t.areaKey !== key || t.hall || t.zone || t.ramp !== RAMP.NONE || t.floorA !== 0 || t.lflags & bad) return false;
      if (ctx.regions.wallAt(X0 + x, Z0 + z, false) || ctx.regions.wallAt(X0 + x, Z0 + z, true)) return false;
    }
  }
  return true;
}

/**
 * Stamp an anomaly into the chunk. Returns false if no valid spot was found (the chunk then
 * stays ordinary: anomalies are rare flavour, never required).
 * @param {GenContext} ctx
 * @param {import('./ChunkData.js').ChunkData} d
 * @param {number} type
 * @param {() => number} rng
 * @returns {boolean}
 */
export function applyAnomaly(ctx, d, type, rng) {
  switch (type) {
    case ANOMALY.LOOP: return loop(ctx, d, rng);
    case ANOMALY.SMALL_DOOR: return smallDoor(ctx, d, rng);
    default: return room(ctx, d, type, rng);
  }
}

/**
 * Sealed rooms: the Pit Room (every light dead), the Manila Room (wrong wallpaper) and the
 * Hum Room (deafening, strobing). Protected shell with one or two doorways.
 */
function room(ctx, d, type, rng) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const w = 4 + Math.floor(rng() * 3);
    const h = 4 + Math.floor(rng() * 3);
    const x0 = 1 + Math.floor(rng() * (N - 2 - w));
    const z0 = 1 + Math.floor(rng() * (N - 2 - h));
    const x1 = x0 + w - 1;
    const z1 = z0 + h - 1;
    if (!flatArea(ctx, x0, z0, x1, z1)) continue;
    const manila = type === ANOMALY.MANILA ? EDGE_FLAG.MANILA : 0;

    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const t = z * N + x;
        d.flags[t] |= TILE_FLAG.ANOMALY;
        d.anomaly[t] = type;
        // Interior: the Manila room keeps its maze (only the paper is wrong); the others are
        // empty boxes so the darkness / noise fills the whole space.
        if (x < x1) {
          if (manila) d.vFlags[(z * (N + 1)) + x + 1] |= EDGE_FLAG.MANILA;
          else ctx.setSide(d, x, z, 1, EDGE.OPEN, P);
        }
        if (z < z1) {
          if (manila) d.hFlags[(z + 1) * N + x] |= EDGE_FLAG.MANILA;
          else ctx.setSide(d, x, z, 2, EDGE.OPEN, P);
        }
      }
    }
    // Shell.
    const perimeter = 2 * (w + h);
    const door1 = Math.floor(rng() * perimeter);
    const door2 = rng() < 0.5 ? (door1 + (perimeter >> 1)) % perimeter : -1;
    let k = 0;
    for (let x = x0; x <= x1; x++, k++) shell(ctx, d, x, z0, 0, k === door1 || k === door2, manila);
    for (let z = z0; z <= z1; z++, k++) shell(ctx, d, x1, z, 1, k === door1 || k === door2, manila);
    for (let x = x1; x >= x0; x--, k++) shell(ctx, d, x, z1, 2, k === door1 || k === door2, manila);
    for (let z = z1; z >= z0; z--, k++) shell(ctx, d, x0, z, 3, k === door1 || k === door2, manila);
    d.anomalyType = type;
    d.room[0] = x0; d.room[1] = z0; d.room[2] = x1; d.room[3] = z1;
    return true;
  }
  return false;
}

function shell(ctx, d, x, z, side, door, extra) {
  if (door) ctx.setSide(d, x, z, side, EDGE.OPEN, P | EDGE_FLAG.DOORWAY | extra);
  else ctx.setSide(d, x, z, side, EDGE.WALL, P | extra);
}

/**
 * The Loop: a sealed zig-zag corridor, periodic with period (L, L) tiles. Crossing into the
 * last period teleports the player back exactly one period, which is invisible because every
 * sight line is cut by a corner within one period and the lights repeat with it.
 */
function loop(ctx, d, rng) {
  const L = A.loopLegTiles;
  const periods = A.loopPeriods;
  const extent = L * periods;
  for (let attempt = 0; attempt < 6; attempt++) {
    const sx = 1 + Math.floor(rng() * (N - 2 - extent));
    const sz = 1 + Math.floor(rng() * (N - 2 - extent));
    if (!flatArea(ctx, sx, sz, sx + extent, sz + extent)) continue;
    const path = d.portal.path;
    let n = 0;
    let x = sx;
    let z = sz;
    path[n++] = z * N + x;
    for (let p = 0; p < periods; p++) {
      for (let i = 0; i < L; i++) { x++; path[n++] = z * N + x; }
      for (let i = 0; i < L; i++) { z++; path[n++] = z * N + x; }
    }
    d.portal.pathLength = n;
    // Mark tiles first so shell walls can tell corridor from outside.
    for (let i = 0; i < n; i++) {
      const t = path[i];
      d.flags[t] |= TILE_FLAG.ANOMALY | TILE_FLAG.LOOP | TILE_FLAG.NO_SPAWN;
      d.anomaly[t] = ANOMALY.LOOP;
    }
    for (let i = 0; i < n; i++) {
      const t = path[i];
      const tx = t % N;
      const tz = Math.floor(t / N);
      for (let side = 0; side < 4; side++) {
        const nt = (tz + DZ[side]) * N + (tx + DX[side]);
        const linked = (i > 0 && path[i - 1] === nt) || (i < n - 1 && path[i + 1] === nt);
        ctx.setSide(d, tx, tz, side, linked ? EDGE.OPEN : EDGE.WALL, P);
      }
    }
    // Entrance (west of the first tile) and exit (south of the last).
    ctx.setSide(d, sx, sz, 3, EDGE.OPEN, P | EDGE_FLAG.DOORWAY);
    ctx.setSide(d, x, z, 2, EDGE.OPEN, P | EDGE_FLAG.DOORWAY);
    d.portal.active = true;
    d.portal.triggerIndex = 1 + 2 * L * (periods - 1);
    d.portal.offsetX = -L * TILE;
    d.portal.offsetZ = -L * TILE;
    d.anomalyType = ANOMALY.LOOP;
    d.room[0] = sx; d.room[1] = sz; d.room[2] = x; d.room[3] = z;
    return true;
  }
  return false;
}

/**
 * The Small Door: a 3×3 closet whose second door opens into a one-tile vestibule. Crossing
 * the door plane lands you inside a megastructure hall far larger than this building.
 */
function smallDoor(ctx, d, rng) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const x0 = 2 + Math.floor(rng() * (N - 6));
    const z0 = 2 + Math.floor(rng() * (N - 6));
    const x1 = x0 + 2;
    const z1 = z0 + 2;
    const doorSide = Math.floor(rng() * 4);
    // Vestibule tile beyond the middle of the door side.
    const mx = x0 + 1;
    const mz = z0 + 1;
    const vx = doorSide === 1 ? x1 + 1 : doorSide === 3 ? x0 - 1 : mx;
    const vz = doorSide === 2 ? z1 + 1 : doorSide === 0 ? z0 - 1 : mz;
    const bx0 = Math.min(x0, vx);
    const bz0 = Math.min(z0, vz);
    const bx1 = Math.max(x1, vx);
    const bz1 = Math.max(z1, vz);
    if (!flatArea(ctx, bx0, bz0, bx1, bz1)) continue;

    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const t = z * N + x;
        d.flags[t] |= TILE_FLAG.ANOMALY;
        d.anomaly[t] = ANOMALY.SMALL_DOOR;
        if (x < x1) ctx.setSide(d, x, z, 1, EDGE.OPEN, P);
        if (z < z1) ctx.setSide(d, x, z, 2, EDGE.OPEN, P);
      }
    }
    const exitSide = (doorSide + 2) % 4;
    for (let x = x0; x <= x1; x++) {
      ctx.setSide(d, x, z0, 0, EDGE.WALL, P);
      ctx.setSide(d, x, z1, 2, EDGE.WALL, P);
    }
    for (let z = z0; z <= z1; z++) {
      ctx.setSide(d, x0, z, 3, EDGE.WALL, P);
      ctx.setSide(d, x1, z, 1, EDGE.WALL, P);
    }
    // Ordinary doorway out, opposite the small door.
    const ex = exitSide === 1 ? x1 : exitSide === 3 ? x0 : mx;
    const ez = exitSide === 2 ? z1 : exitSide === 0 ? z0 : mz;
    ctx.setSide(d, ex, ez, exitSide, EDGE.OPEN, P | EDGE_FLAG.DOORWAY);
    // The small door itself (on the perimeter tile of the door side): open but narrow,
    // filled by the door prop.
    const dtx = doorSide === 1 ? x1 : doorSide === 3 ? x0 : mx;
    const dtz = doorSide === 2 ? z1 : doorSide === 0 ? z0 : mz;
    ctx.setSide(d, dtx, dtz, doorSide, EDGE.OPEN, P | EDGE_FLAG.NARROW);
    // Seal the vestibule.
    const vt = vz * N + vx;
    d.flags[vt] |= TILE_FLAG.ANOMALY | TILE_FLAG.NO_SPAWN;
    d.anomaly[vt] = ANOMALY.SMALL_DOOR;
    for (let side = 0; side < 4; side++) {
      if (side === (doorSide + 2) % 4) continue;
      ctx.setSide(d, vx, vz, side, EDGE.WALL, P);
    }
    // Door plane at the middle of the shared edge, facing into the vestibule.
    const px = (dtx + 0.5 + DX[doorSide] * 0.5) * TILE;
    const pz = (dtz + 0.5 + DZ[doorSide] * 0.5) * TILE;
    const info = ctx.inf(dtx, dtz);
    d.addProp(PROP.SMALL_DOOR, px, info.floorA, pz, FACING_YAW[doorSide], info.ceil - info.floorA);
    d.portal.active = true;
    d.portal.doorX = px;
    d.portal.doorZ = pz;
    d.portal.doorDirX = DX[doorSide];
    d.portal.doorDirZ = DZ[doorSide];
    d.anomalyType = ANOMALY.SMALL_DOOR;
    d.room[0] = x0; d.room[1] = z0; d.room[2] = x1; d.room[3] = z1;
    return true;
  }
  return false;
}

