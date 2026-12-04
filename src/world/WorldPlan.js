import { CONFIG, REGION_TILES, TILE, CHUNK_TILES } from '../config.js';
import { hash3, mulberry32 } from '../core/rng.js';
import { LANDMARK, chunkKey } from './ChunkData.js';
import { FACILITY_SIZE, facilityPlan } from './FacilityPlan.js';

const DEG = Math.PI / 180;
const SALT_PLAN = 0x91a7;

/**
 * @typedef {{ x0: number, z0: number, x1: number, z1: number, ceiling: number, forced: true, tag: string }} HallRect
 *   Tile rectangle, x1/z1 exclusive.
 * @typedef {{ index: number, tx: number, tz: number, landmark: number, inHall: boolean }} NotePlan
 * @typedef {{ tx: number, tz: number, side: number, hall: HallRect, inwardX: number, inwardZ: number }} ExitPlan
 *   `side` is the hall wall holding the door: 0=N 1=E 2=S 3=W.
 * @typedef {{
 *   x0: number, z0: number, x1: number, z1: number, ceiling: number,
 *   door: { tx: number, tz: number },
 *   real: { x0: number, z0: number, x1: number, z1: number },
 *   rx: number, rz: number,
 * }} BasePlan
 *   The Async Foundation base (tile rect), and the real world behind its north wall; `door` is
 *   the base tile whose north side opens onto it.
 */

/**
 * The run's objective layout, derived from the seed before any chunk exists.
 *
 * Instead of searching the generated world for suitable spots (slow, and not guaranteed to
 * succeed), the plan *forces* what it needs: a landmark at every note and a megastructure hall
 * where the brief demands one (two note halls + the exit hall). RegionGenerator and
 * ChunkGenerator consult these overrides, so the world stays a pure function of the seed.
 */
export class WorldPlan {
  /** @param {number} seed */
  constructor(seed) {
    this.seed = seed;
    const [sx, sz] = CONFIG.world.spawnTile;
    this.spawn = { tx: sx, tz: sz };
    /** @type {NotePlan[]} */
    this.notes = [];
    /** @type {ExitPlan|null} */
    this.exit = null;
    /** @type {BasePlan|null} */
    this.base = null;
    /** @type {Map<number, HallRect[]>} region key → forced halls */
    this.forcedHalls = new Map();
    /** @type {Map<number, string>} region key → forced biome name */
    this.forcedBiomes = new Map();
    /** @type {Map<number, { type: number, tx: number, tz: number }>} chunk key → landmark */
    this.forcedLandmarks = new Map();
    this._build();
  }

  /** @param {number} rx @param {number} rz */
  static regionKey(rx, rz) {
    return chunkKey(rx, rz);
  }

  _build() {
    const rng = mulberry32(hash3(this.seed, 0, 0, SALT_PLAN));
    const N = CONFIG.notes;
    let theta = rng() * Math.PI * 2;
    const landmarkCycle = [LANDMARK.RED_DOOR, LANDMARK.LIGHT_COLUMN, LANDMARK.LONE_CHAIR, LANDMARK.BLUE_PANEL, LANDMARK.LONE_CHAIR];

    for (let i = 0; i < N.distances.length; i++) {
      // Successive notes drift in a loose arc rather than scattering, so the walk between
      // them is a journey outward, not back-and-forth.
      if (i > 0) theta += (rng() * 2 - 1) * 75 * DEG;
      const d = N.distances[i] / TILE;
      let tx = Math.round(this.spawn.tx + Math.cos(theta) * d);
      let tz = Math.round(this.spawn.tz + Math.sin(theta) * d);
      const inHall = N.megaHallNotes.includes(i);
      if (inHall) {
        const placed = this._forceHallAround(tx, tz, rng, `note${i}`);
        tx = placed.tx;
        tz = placed.tz;
        this.notes.push({ index: i, tx, tz, landmark: LANDMARK.LONE_CHAIR, inHall: true });
      } else {
        // Well inside its region, where the layout can build a room round it.
        const m = 14;
        const rx = Math.floor(tx / REGION_TILES);
        const rz = Math.floor(tz / REGION_TILES);
        tx = clamp(tx, rx * REGION_TILES + m, (rx + 1) * REGION_TILES - 1 - m);
        tz = clamp(tz, rz * REGION_TILES + m, (rz + 1) * REGION_TILES - 1 - m);
        const type = landmarkCycle[i] === LANDMARK.LONE_CHAIR ? LANDMARK.BLUE_PANEL : landmarkCycle[i];
        this.forcedLandmarks.set(
          chunkKey(Math.floor(tx / CHUNK_TILES), Math.floor(tz / CHUNK_TILES)),
          { type, tx, tz },
        );
        this.notes.push({ index: i, tx, tz, landmark: type, inHall: false });
      }
    }
    this._planExit(rng, theta);
    this._planBase();
  }

  /**
   * The Async Foundation base: a few hundred metres out, off to one side of where the pages
   * lead, in a region of its own; the real world lies behind its north wall. Its own random
   * stream, so the pages and the exit are exactly where they always were.
   */
  _planBase() {
    const B = CONFIG.base;
    const rng = mulberry32(hash3(this.seed, 0, 0, SALT_PLAN + 7));
    const [bw, bh] = B.size;
    const [fw, fh] = FACILITY_SIZE;
    const first = this.notes[0];
    const heading = Math.atan2(first.tz - this.spawn.tz, first.tx - this.spawn.tx);
    const M = CONFIG.layout.gateDepth + 9;
    let best = null;
    let bestErr = Infinity;
    for (let attempt = 0; attempt < 80; attempt++) {
      const a = heading + (B.awayFromPagesDeg[0] + rng() * (B.awayFromPagesDeg[1] - B.awayFromPagesDeg[0])) * DEG;
      const want = B.distance[0] + rng() * (B.distance[1] - B.distance[0]);
      const cx = Math.round(this.spawn.tx + (Math.cos(a) * want) / TILE);
      const cz = Math.round(this.spawn.tz + (Math.sin(a) * want) / TILE);
      const rx = Math.floor(cx / REGION_TILES);
      const rz = Math.floor(cz / REGION_TILES);
      if (this._isSpawnRegion(rx, rz) || this.forcedHalls.has(WorldPlan.regionKey(rx, rz))) continue;
      // The whole footprint well inside that one region: the building, the base below it.
      const fx0 = clamp(cx - (fw >> 1), rx * REGION_TILES + M, (rx + 1) * REGION_TILES - M - fw);
      const fz0 = clamp(cz - (bh >> 1) - fh, rz * REGION_TILES + M, (rz + 1) * REGION_TILES - M - fh - bh);
      const building = { x0: fx0, z0: fz0, x1: fx0 + fw, z1: fz0 + fh };
      const bx0 = building.x0 + ((fw - bw) >> 1);
      const base = { x0: bx0, z0: building.z1, x1: bx0 + bw, z1: building.z1 + bh };
      const foot = { x0: building.x0, z0: building.z0, x1: building.x1, z1: base.z1 };
      if (this.notes.some((n) => n.tx >= foot.x0 - 12 && n.tx < foot.x1 + 12 && n.tz >= foot.z0 - 12 && n.tz < foot.z1 + 12)) continue;
      const e = this.exit;
      if (e && e.tx >= foot.x0 - 12 && e.tx < foot.x1 + 12 && e.tz >= foot.z0 - 12 && e.tz < foot.z1 + 12) continue;
      const dist = Math.hypot((base.x0 + base.x1) / 2 - this.spawn.tx, (base.z0 + base.z1) / 2 - this.spawn.tz) * TILE;
      const err = dist < B.distance[0] ? B.distance[0] - dist : dist > B.distance[1] ? dist - B.distance[1] : 0;
      if (err < bestErr) {
        bestErr = err;
        best = { base, building, rx, rz };
      }
      if (err === 0) break;
    }
    if (!best) return;
    const { base, building, rx, rz } = best;
    const door = { tx: base.x0 + B.doorAt, tz: base.z0 };
    this.base = {
      ...base,
      ceiling: B.ceiling,
      door,
      /** The Async Foundation's building behind the base's door, and its floor plan. */
      facility: { ...building, plan: facilityPlan(this.seed, door.tx - building.x0) },
      rx,
      rz,
    };
    this.forcedBiomes.set(WorldPlan.regionKey(rx, rz), 'warren');
  }

  /** Is a tile inside the base or the real world behind it? @param {number} tx @param {number} tz */
  inBaseFootprint(tx, tz, margin = 0) {
    const b = this.base;
    if (!b) return false;
    const f = b.facility;
    return tx >= f.x0 - margin && tx < f.x1 + margin && tz >= f.z0 - margin && tz < b.z1 + margin;
  }

  /**
   * Interior tile bounds of a region where forced halls may live.
   * @param {number} rx @param {number} rz
   */
  static regionInterior(rx, rz) {
    const m = Math.ceil(CONFIG.halls.regionMargin / TILE);
    return {
      x0: rx * REGION_TILES + m,
      z0: rz * REGION_TILES + m,
      x1: (rx + 1) * REGION_TILES - m,
      z1: (rz + 1) * REGION_TILES - m,
    };
  }

  /**
   * Create a forced hall containing (tx, tz), clamped inside its region's interior and
   * away from the spawn point. Returns the (possibly nudged) note position.
   */
  _forceHallAround(tx, tz, rng, tag) {
    const rx = Math.floor(tx / REGION_TILES);
    const rz = Math.floor(tz / REGION_TILES);
    const key = WorldPlan.regionKey(rx, rz);
    const box = WorldPlan.regionInterior(rx, rz);
    const inset = 8;
    tx = clamp(tx, box.x0 + inset, box.x1 - 1 - inset);
    tz = clamp(tz, box.z0 + inset, box.z1 - 1 - inset);

    const existing = this.forcedHalls.get(key) || [];
    for (const h of existing) {
      if (tx >= h.x0 + 4 && tx < h.x1 - 4 && tz >= h.z0 + 4 && tz < h.z1 - 4) return { tx, tz };
    }
    const minSize = Math.round(110 / TILE);
    const maxSize = Math.round(210 / TILE);
    /** @type {HallRect|null} */
    let hall = null;
    for (let attempt = 0; attempt < 24 && !hall; attempt++) {
      const w = Math.round(minSize + rng() * (maxSize - minSize));
      const h = Math.round(minSize + rng() * (maxSize - minSize));
      let x0 = Math.round(tx - w * (0.3 + rng() * 0.4));
      let z0 = Math.round(tz - h * (0.3 + rng() * 0.4));
      x0 = clamp(x0, box.x0, box.x1 - w);
      z0 = clamp(z0, box.z0, box.z1 - h);
      const cand = { x0, z0, x1: x0 + w, z1: z0 + h, ceiling: 14 + rng() * 12, forced: /** @type {true} */ (true), tag };
      if (tx < cand.x0 + 6 || tx >= cand.x1 - 6 || tz < cand.z0 + 6 || tz >= cand.z1 - 6) continue;
      if (this._containsSpawn(cand)) continue;
      if (existing.some((e) => overlaps(e, cand, 12))) continue;
      hall = cand;
    }
    if (!hall) {
      // Fall back to a compact hall centred on the note; always valid inside the interior.
      const s = Math.round(90 / TILE);
      const x0 = clamp(tx - (s >> 1), box.x0, box.x1 - s);
      const z0 = clamp(tz - (s >> 1), box.z0, box.z1 - s);
      hall = { x0, z0, x1: x0 + s, z1: z0 + s, ceiling: 16, forced: true, tag };
      tx = x0 + (s >> 1);
      tz = z0 + (s >> 1);
    }
    existing.push(hall);
    this.forcedHalls.set(key, existing);
    if (!this._isSpawnRegion(rx, rz)) this.forcedBiomes.set(key, 'mega');
    return { tx, tz };
  }

  /**
   * The exit hall: about 400 m past the last note, entered from the side facing the player
   * so the final run is a long, exposed crossing to a door on the far wall.
   */
  _planExit(rng, theta) {
    const last = this.notes[this.notes.length - 1];
    const E = CONFIG.exit;
    const along = Math.round(E.hallSize[0] / TILE);
    const across = Math.round(E.hallSize[1] / TILE);
    let best = null;
    for (let attempt = 0; attempt < 16; attempt++) {
      const a = theta + (rng() * 2 - 1) * 60 * DEG;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const d = E.distance / TILE;
      const ex = Math.round(last.tx + dx * d);
      const ez = Math.round(last.tz + dz * d);
      const alongX = Math.abs(dx) >= Math.abs(dz);
      // side: wall holding the door, the far side as seen from the last note.
      const side = alongX ? (dx > 0 ? 1 : 3) : dz > 0 ? 2 : 0;
      let x0;
      let z0;
      let w;
      let h;
      if (alongX) {
        w = along;
        h = across;
        x0 = side === 1 ? ex + 1 - w : ex;
        z0 = ez - (h >> 1);
      } else {
        w = across;
        h = along;
        z0 = side === 2 ? ez + 1 - h : ez;
        x0 = ex - (w >> 1);
      }
      const cx = x0 + (w >> 1);
      const cz = z0 + (h >> 1);
      const rx = Math.floor(cx / REGION_TILES);
      const rz = Math.floor(cz / REGION_TILES);
      const box = WorldPlan.regionInterior(rx, rz);
      x0 = clamp(x0, box.x0, box.x1 - w);
      z0 = clamp(z0, box.z0, box.z1 - h);
      const hall = { x0, z0, x1: x0 + w, z1: z0 + h, ceiling: E.hallCeiling, forced: /** @type {true} */ (true), tag: 'exit' };
      let tx;
      let tz;
      if (side === 1) { tx = hall.x1 - 1; tz = (hall.z0 + hall.z1) >> 1; }
      else if (side === 3) { tx = hall.x0; tz = (hall.z0 + hall.z1) >> 1; }
      else if (side === 2) { tz = hall.z1 - 1; tx = (hall.x0 + hall.x1) >> 1; }
      else { tz = hall.z0; tx = (hall.x0 + hall.x1) >> 1; }
      const key = WorldPlan.regionKey(rx, rz);
      const others = this.forcedHalls.get(key) || [];
      const dist = Math.hypot(tx - last.tx, tz - last.tz) * TILE;
      const ok = !this._containsSpawn(hall) && !others.some((o) => overlaps(o, hall, 12)) &&
        dist > E.distance * 0.7 && dist < E.distance * 1.35 &&
        !this.notes.some((n) => n.tx >= hall.x0 - 4 && n.tx < hall.x1 + 4 && n.tz >= hall.z0 - 4 && n.tz < hall.z1 + 4);
      const inward = [[0, 1], [-1, 0], [0, -1], [1, 0]][side];
      const cand = { tx, tz, side, hall, inwardX: inward[0], inwardZ: inward[1], key, rx, rz };
      if (ok || !best) best = cand;
      if (ok) break;
    }
    const b = /** @type {any} */ (best);
    const list = this.forcedHalls.get(b.key) || [];
    list.push(b.hall);
    this.forcedHalls.set(b.key, list);
    if (!this._isSpawnRegion(b.rx, b.rz)) this.forcedBiomes.set(b.key, 'mega');
    this.exit = { tx: b.tx, tz: b.tz, side: b.side, hall: b.hall, inwardX: b.inwardX, inwardZ: b.inwardZ };
  }

  /** @param {HallRect} h */
  _containsSpawn(h) {
    const m = 12;
    return this.spawn.tx >= h.x0 - m && this.spawn.tx < h.x1 + m && this.spawn.tz >= h.z0 - m && this.spawn.tz < h.z1 + m;
  }

  _isSpawnRegion(rx, rz) {
    return rx === Math.floor(this.spawn.tx / REGION_TILES) && rz === Math.floor(this.spawn.tz / REGION_TILES);
  }

  /**
   * Chunks that must never host anomaly rooms (notes and the exit need normal geometry).
   * @param {number} cx @param {number} cz
   */
  isProtectedChunk(cx, cz) {
    if (this.forcedLandmarks.has(chunkKey(cx, cz))) return true;
    // Nothing strange in the base or the real world.
    const b = this.base;
    if (b && cx * CHUNK_TILES < b.facility.x1 && (cx + 1) * CHUNK_TILES > b.facility.x0 && cz * CHUNK_TILES < b.z1 && (cz + 1) * CHUNK_TILES > b.facility.z0) return true;
    const e = this.exit;
    if (e && Math.floor(e.tx / CHUNK_TILES) === cx && Math.floor(e.tz / CHUNK_TILES) === cz) return true;
    return false;
  }
}

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/** Rectangles overlap (with a separation margin). */
function overlaps(a, b, margin) {
  return a.x0 - margin < b.x1 && b.x0 - margin < a.x1 && a.z0 - margin < b.z1 && b.z0 - margin < a.z1;
}
