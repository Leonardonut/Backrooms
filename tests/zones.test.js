import { describe, expect, it } from 'vitest';
import { CHUNK_TILES, CONFIG } from '../src/config.js';
import { seedFromString } from '../src/core/rng.js';
import { EDGE, FLOOR_STYLE, FURN, FURN_TYPES, WALL_STYLE, ZONE, hIndex } from '../src/world/ChunkData.js';
import { floodFill, makeWorld } from './helpers.js';

const N = CHUNK_TILES;

/**
 * First region (spiralling out from the origin) holding a rect that matches.
 * @returns {{ w: ReturnType<typeof makeWorld>, rect: any } | null}
 */
function find(seeds, pick) {
  for (const seed of seeds) {
    const w = makeWorld(seedFromString(seed), { plan: true });
    for (let r = 0; r < 10; r++) {
      for (let rz = -r; rz <= r; rz++) {
        for (let rx = -r; rx <= r; rx++) {
          if (Math.max(Math.abs(rx), Math.abs(rz)) !== r) continue;
          const reg = w.regions.region(rx, rz);
          const rect = pick(reg);
          if (rect) return { w, rect };
        }
      }
    }
  }
  return null;
}

const SEEDS = ['LEVEL0', 'HUM', 'MANILA77', 'POOL', 'HOTEL'];

/** Generate every chunk a rect touches, plus a ring of one. */
function cover(w, rect) {
  const cx0 = Math.floor(rect.x0 / N) - 1;
  const cz0 = Math.floor(rect.z0 / N) - 1;
  const cx1 = Math.floor((rect.x1 - 1) / N) + 1;
  const cz1 = Math.floor((rect.z1 - 1) / N) + 1;
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) w.chunk(cx, cz);
  return { x0: cx0 * N, z0: cz0 * N, x1: (cx1 + 1) * N, z1: (cz1 + 1) * N };
}

function tileOf(w, tx, tz) {
  const d = w.chunk(Math.floor(tx / N), Math.floor(tz / N));
  return { d, t: (tz - d.cz * N) * N + (tx - d.cx * N) };
}

/** Every walkable tile of the rect is reached from its first open tile, and so is the outside. */
function expectConnected(w, rect) {
  const bounds = cover(w, rect);
  let sx = -1;
  let sz = -1;
  for (let tz = rect.z0; tz < rect.z1 && sx < 0; tz++) {
    for (let tx = rect.x0; tx < rect.x1; tx++) {
      if (!w.grid.isBlocked(tx, tz)) {
        sx = tx;
        sz = tz;
        break;
      }
    }
  }
  const seen = floodFill(w.grid, sx, sz, bounds);
  let missing = 0;
  let walkable = 0;
  for (let tz = rect.z0; tz < rect.z1; tz++) {
    for (let tx = rect.x0; tx < rect.x1; tx++) {
      if (w.grid.isBlocked(tx, tz)) continue;
      walkable++;
      if (!seen.has(tx * 1e6 + tz)) missing++;
    }
  }
  expect(missing).toBe(0);
  expect(walkable).toBeGreaterThan(0);
  // The way out: something outside the rect is reached too.
  let outside = 0;
  for (const k of seen) {
    const tx = Math.floor(k / 1e6);
    const tz = k - tx * 1e6;
    if (tx < rect.x0 || tz < rect.z0 || tx >= rect.x1 || tz >= rect.z1) outside++;
  }
  expect(outside).toBeGreaterThan(50);
  return seen;
}

describe('other places', () => {
  it('pool complexes and hotel wings exist, clear of halls, pits and the objective', () => {
    for (const kind of ['pool', 'hotel']) {
      const f = find(SEEDS, (reg) => reg.zones.find((z) => z.kind === kind));
      expect(f, kind).not.toBeNull();
      const { w, rect } = f;
      for (const note of w.plan.notes) {
        const inside = note.tx >= rect.x0 && note.tx < rect.x1 && note.tz >= rect.z0 && note.tz < rect.z1;
        expect(inside).toBe(false);
      }
    }
  });

  it('hotel wings: sealed rooms, every corridor reachable, doors all along them', () => {
    const { w, rect } = /** @type {any} */ (find(SEEDS, (reg) => reg.zones.find((z) => z.kind === 'hotel')));
    expectConnected(w, rect);
    let rooms = 0;
    let corridors = 0;
    for (let tz = rect.z0; tz < rect.z1; tz++) {
      for (let tx = rect.x0; tx < rect.x1; tx++) {
        const room = w.regions.hotelRoom(rect, tx, tz);
        expect(w.grid.isBlocked(tx, tz)).toBe(room);
        const { d, t } = tileOf(w, tx, tz);
        expect(d.zone[t]).toBe(ZONE.HOTEL);
        expect(d.floorStyle[t]).toBe(FLOOR_STYLE.HOTEL);
        if (room) rooms++;
        else corridors++;
      }
    }
    expect(rooms).toBeGreaterThan(corridors);
    const counts = new Map();
    for (const d of w.chunks.values()) for (let i = 0; i < d.furnCount; i++) counts.set(d.furnType[i], (counts.get(d.furnType[i]) || 0) + 1);
    expect(counts.get(FURN.HOTEL_DOOR)).toBeGreaterThan(corridors / 3);
    expect(counts.get(FURN.EXIT_SIGN)).toBeGreaterThan(3);
    expect(counts.get(FURN.SCONCE)).toBeGreaterThan(10);
    // The corridor side of a wall onto a room is hotel wallpaper.
    const tz = rect.z0 + 2;
    const tx = rect.x0 + 1;
    const { d, t } = tileOf(w, tx, tz);
    const e = hIndex(t % N, Math.floor(t / N));
    expect(d.hEdge[e]).toBe(EDGE.WALL);
    expect(d.hStyle[e] >> 4).toBe(WALL_STYLE.HOTEL);
  });

  it('poolrooms: tiled, reachable, palms and loungers', () => {
    const { w, rect } = /** @type {any} */ (find(SEEDS, (reg) => reg.zones.find((z) => z.kind === 'pool')));
    expectConnected(w, rect);
    let tiles = 0;
    for (let tz = rect.z0; tz < rect.z1; tz += 3) {
      for (let tx = rect.x0; tx < rect.x1; tx += 3) {
        const { d, t } = tileOf(w, tx, tz);
        expect(d.zone[t]).toBe(ZONE.POOL);
        expect(d.floorStyle[t]).toBe(FLOOR_STYLE.POOL);
        tiles++;
      }
    }
    expect(tiles).toBeGreaterThan(100);
    const seen = new Set();
    for (const d of w.chunks.values()) for (let i = 0; i < d.furnCount; i++) seen.add(d.furnType[i]);
    expect(seen.has(FURN.PLANT)).toBe(true);
    expect(seen.has(FURN.SUNBED)).toBe(true);
  });

  for (const [name, kind, variant, types] of [
    ['courtyard', 'courtyard', -1, [FURN.STREET_LAMP, FURN.BENCH, FURN.TREE]],
    ['dream meadow', 'dream', 0, [FURN.BUBBLE, FURN.TREE]],
    ['dream suburbs', 'dream', 1, [FURN.HOUSE, FURN.STREET_LAMP]],
    ['dream hills', 'dream', 2, []],
  ]) {
    it(`${name}: open ground, reachable, dressed`, () => {
      const f = find(SEEDS, (reg) => reg.halls.find((h) => h.kind === kind && (variant < 0 || h.variant === variant) && (h.x1 - h.x0) * (h.z1 - h.z0) < 160 * 160));
      expect(f, name).not.toBeNull();
      const { w, rect } = /** @type {any} */ (f);
      expectConnected(w, rect);
      const seen = new Set();
      let mirror = 0;
      for (const d of w.chunks.values()) {
        for (let i = 0; i < d.furnCount; i++) seen.add(d.furnType[i]);
        for (let t = 0; t < N * N; t++) if (d.floorStyle[t] === FLOOR_STYLE.MIRROR) mirror++;
      }
      for (const type of types) expect(seen.has(type), `type ${type}`).toBe(true);
      if (variant === 2) expect(mirror).toBeGreaterThan(50);
      // No panels in a dreamscape: the sky is the light.
      if (kind === 'dream') {
        const { d, t } = tileOf(w, (rect.x0 + rect.x1) >> 1, (rect.z0 + rect.z1) >> 1);
        expect(d.zone[t]).toBe(ZONE.DREAM);
        let lights = 0;
        for (let k = 0; k < N * N; k++) if (d.light[k]) lights++;
        expect(lights).toBe(0);
      }
    });
  }

  it('the whole furniture catalogue turns up somewhere', () => {
    const seen = new Set();
    for (const [kind, variant] of [['pool', -1], ['hotel', -1], ['courtyard', -1], ['dream', 0], ['dream', 1]]) {
      const f = find(SEEDS, (reg) => (kind === 'pool' || kind === 'hotel'
        ? reg.zones.find((z) => z.kind === kind)
        : reg.halls.find((h) => h.kind === kind && (variant < 0 || h.variant === variant) && (h.x1 - h.x0) * (h.z1 - h.z0) < 160 * 160)));
      const { w, rect } = /** @type {any} */ (f);
      cover(w, rect);
      for (const d of w.chunks.values()) for (let i = 0; i < d.furnCount; i++) seen.add(d.furnType[i]);
    }
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    w.block(0, 0, 10);
    for (const d of w.chunks.values()) for (let i = 0; i < d.furnCount; i++) seen.add(d.furnType[i]);
    // Set pieces (the house, the tree, the books...) are rare rooms, tested on their own.
    const pieces = [FURN.HOUSE_BLUE, FURN.TOYS, FURN.XMAS_TREE, FURN.PRESENTS, FURN.BOOKS, FURN.DOORFRAME, FURN.RADIATOR, FURN.LADDER, FURN.WALL_HOLE];
    // The Async base and the real world behind it are one place per world: tests/base.test.js.
    for (let t = FURN.GENERATOR; t <= FURN.GLASS_DOORS; t++) pieces.push(t);
    const missing = [];
    for (let t = 0; t < FURN_TYPES; t++) if (!seen.has(t) && !pieces.includes(t)) missing.push(t);
    expect(missing.length, `missing ${missing}`).toBeLessThanOrEqual(3);
  });

  it('street lamps, benches, trees, houses and palms keep clear of every open tile centre', () => {
    let solids = 0;
    for (const [kind, variant] of [['pool', -1], ['courtyard', -1], ['dream', 1]]) {
      const f = find(SEEDS, (reg) => (kind === 'pool'
        ? reg.zones.find((z) => z.kind === kind)
        : reg.halls.find((h) => h.kind === kind && (variant < 0 || h.variant === variant) && (h.x1 - h.x0) * (h.z1 - h.z0) < 160 * 160)));
      const { w, rect } = /** @type {any} */ (f);
      cover(w, rect);
      for (const d of w.chunks.values()) {
        for (let s = 0; s < d.solidCount; s++) {
          solids++;
          for (let t = 0; t < N * N; t++) {
            if (d.blocked[t]) continue;
            const cx = ((t % N) + 0.5) * 2;
            const cz = (Math.floor(t / N) + 0.5) * 2;
            const dx = Math.max(d.solidMinX[s] - cx, 0, cx - d.solidMaxX[s]);
            const dz = Math.max(d.solidMinZ[s] - cz, 0, cz - d.solidMaxZ[s]);
            expect(Math.hypot(dx, dz)).toBeGreaterThanOrEqual(CONFIG.furniture.centreClearance - 1e-4);
          }
        }
      }
    }
    expect(solids).toBeGreaterThan(100);
  });
});
