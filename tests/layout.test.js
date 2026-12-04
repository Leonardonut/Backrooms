import { describe, expect, it } from 'vitest';
import { CONFIG, TILE } from '../src/config.js';
import { seedFromString } from '../src/core/rng.js';
import { FURN, RAMP, TILE_FLAG } from '../src/world/ChunkData.js';
import { Collision } from '../src/world/Collision.js';
import { AK, LT, SCENE, gatePositions } from '../src/world/Layout.js';
import { RegionGenerator } from '../src/world/RegionGenerator.js';
import { WorldPlan } from '../src/world/WorldPlan.js';
import { makeWorld } from './helpers.js';

const R = 256;
const H = CONFIG.layout.heights;
const REGIONS = [[0, 0], [1, 0], [0, 1], [-1, -1], [2, 1], [1, 2]];
const SEEDS = ['LEVEL0', 'HUM'];

function gen(text) {
  const seed = seedFromString(text);
  const plan = new WorldPlan(seed);
  return { seed, plan, g: new RegionGenerator(seed, plan) };
}

/** Heights at both ends of one side of a layout tile. */
function sideH(l, t, side) {
  const a = l.fa[t];
  const b = l.fb[t];
  const r = l.ramp[t];
  if (r === RAMP.X) return side === 1 ? [b, b] : side === 3 ? [a, a] : [a, b];
  if (r === RAMP.Z) return side === 2 ? [b, b] : side === 0 ? [a, a] : [a, b];
  return [a, a];
}

/** The two tiles (and the side of the first) of an encoded layout edge, or null at a border. */
function edgeTiles(e) {
  if (e & 1) {
    const i = e >> 1;
    const z = Math.floor(i / (R + 1));
    const x = i - z * (R + 1);
    if (x <= 0 || x >= R) return null;
    return [z * R + x - 1, z * R + x, 1];
  }
  const i = e >> 1;
  const z = Math.floor(i / R);
  const x = i - z * R;
  if (z <= 0 || z >= R) return null;
  return [(z - 1) * R + x, z * R + x, 2];
}

describe('level layout', () => {
  it('is reproducible from its seed, and a different seed gives a different level', () => {
    const a = gen('LEVEL0');
    const b = gen('LEVEL0');
    const c = gen('SOMETHING ELSE');
    for (const [rx, rz] of [[0, 0], [1, 1]]) {
      const la = a.g.layout(rx, rz);
      const lb = b.g.layout(rx, rz);
      expect(Array.from(lb.occ)).toEqual(Array.from(la.occ));
      expect(Array.from(lb.flags)).toEqual(Array.from(la.flags));
      expect(Array.from(lb.fa)).toEqual(Array.from(la.fa));
      expect(Array.from(lb.ceil)).toEqual(Array.from(la.ceil));
      expect(lb.segs.length).toBe(la.segs.length);
      const lc = c.g.layout(rx, rz);
      let diff = 0;
      for (let t = 0; t < R * R; t++) if ((la.occ[t] < 0) !== (lc.occ[t] < 0)) diff++;
      expect(diff).toBeGreaterThan(R * R * 0.15);
    }
  });

  it('gives ordinary rooms one to three connections, hubs up to six, open expanses many, corridors two', () => {
    let wideOpen = 0;
    for (const text of SEEDS) {
      const { g } = gen(text);
      for (const [rx, rz] of REGIONS) {
        const l = g.layout(rx, rz);
        let rooms = 0;
        let sum = 0;
        for (const a of l.areas) {
          if (!a.alive) continue;
          const n = a.doors.filter((di) => l.doors[di].edges.length).length + (a.kind === AK.GATE ? 1 : 0);
          const what = `area ${a.i} (kind ${a.kind}) in ${rx},${rz}`;
          if (a.kind === AK.CORRIDOR) expect(n, `corridor ${a.i} in ${rx},${rz}`).toBe(2);
          else if (a.kind === AK.OPEN) {
            expect(n, what).toBeGreaterThanOrEqual(4);
            expect(n, what).toBeLessThanOrEqual(a.cap);
            if (n >= 8) wideOpen++;
          } else if (a.hub) {
            expect(n, what).toBeGreaterThanOrEqual(1);
            expect(n, what).toBeLessThanOrEqual(CONFIG.layout.hubs.doors[1]);
          } else {
            expect(n, what).toBeGreaterThanOrEqual(1);
            expect(n, what).toBeLessThanOrEqual(CONFIG.layout.maxDoors);
            rooms++;
            sum += n;
          }
        }
        expect(rooms).toBeGreaterThan(30);
        // Ordinary rooms are still rooms, not an open plan: well under three ways in or out.
        expect(sum / rooms).toBeLessThan(2.6);
      }
    }
    // Somewhere there's an expanse you can get into (and out of) from all over.
    expect(wideOpen).toBeGreaterThan(0);
  });

  it('has huge open expanses in some regions, with walls standing about in them', () => {
    let open = 0;
    let walls = 0;
    let regions = 0;
    for (const text of SEEDS) {
      const { g } = gen(text);
      for (const [rx, rz] of REGIONS) {
        const l = g.layout(rx, rz);
        regions++;
        for (const a of l.areas) {
          if (!a.alive || a.kind !== AK.OPEN) continue;
          open++;
          expect(a.w).toBeGreaterThanOrEqual(CONFIG.layout.open.size[0] * 0.85 ** 4 - 1);
          expect(a.h).toBeGreaterThanOrEqual(CONFIG.layout.open.size[0] * 0.85 ** 4 - 1);
          // Free-standing walls inside it (none on its outline).
          for (let z = a.z0 + 1; z < a.z1; z++) for (let x = a.x0; x < a.x1; x++) if (l.hWall[z * R + x]) walls++;
          for (let z = a.z0; z < a.z1; z++) for (let x = a.x0 + 1; x < a.x1; x++) if (l.vWall[z * (R + 1) + x]) walls++;
        }
      }
    }
    expect(open).toBeGreaterThanOrEqual(3);
    expect(open).toBeLessThan(regions * 2 + 1);
    expect(walls).toBeGreaterThan(20);
  });

  it('adds a few loops, so the level branches and rejoins but stays mostly a tree', () => {
    for (const text of SEEDS) {
      const { g } = gen(text);
      for (const [rx, rz] of REGIONS) {
        const l = g.layout(rx, rz);
        expect(l.stats.loops).toBeGreaterThanOrEqual(1);
        expect(l.stats.loops).toBeLessThanOrEqual(Math.ceil(l.stats.rooms * CONFIG.layout.loops[1]) + 1);
      }
    }
  });

  it('puts the start and the exit far apart, both in ordinary reachable places', () => {
    for (const text of ['LEVEL0', 'HUM', 'A', 'B', 'C']) {
      const { g, plan } = gen(text);
      const [sx, sz] = CONFIG.world.spawnTile;
      const d = Math.hypot(plan.exit.tx - sx, plan.exit.tz - sz) * TILE;
      expect(d).toBeGreaterThan(600);
      const l0 = g.layout(0, 0);
      const start = l0.areaAt(sx, sz);
      expect(start).not.toBeNull();
      expect(start.plain).toBe(true);
      expect(l0.flags[sz * R + sx] & (LT.HOLE | LT.DEAD | LT.VOID)).toBe(0);
      const ex = plan.exit;
      const le = g.layout(Math.floor(ex.tx / R), Math.floor(ex.tz / R));
      const exitArea = le.areaAt(ex.tx - le.x0, ex.tz - le.z0);
      expect(exitArea && exitArea.kind).toBe(AK.HALL);
      expect(exitArea.alive).toBe(true);
    }
  });

  it('mixes floor and ceiling heights, always with room to pass, joined by stairs or ramps', () => {
    let sunken = 0;
    let raised = 0;
    let tall = 0;
    let low = 0;
    let crawl = 0;
    let slopes = 0;
    let steps = 0;
    for (const text of SEEDS) {
      const { g } = gen(text);
      for (const [rx, rz] of REGIONS) {
        const l = g.layout(rx, rz);
        for (let t = 0; t < R * R; t++) {
          if (l.flags[t] & LT.VOID) continue;
          const top = Math.max(l.fa[t], l.fb[t]);
          const room = l.ceil[t] - top;
          expect(room, `headroom at ${t % R},${Math.floor(t / R)} in ${rx},${rz}`).toBeGreaterThanOrEqual(H.minClearance - 1e-4);
          if (l.flags[t] & (LT.HOLE | LT.DEAD)) continue;
          if (top < -0.9) sunken++;
          if (l.fa[t] > 0.5 && !l.ramp[t]) raised++;
          if (room > 5) tall++;
          if (room < 2.4 && room >= H.standClearance) low++;
          if (room < H.standClearance) crawl++;
          if (l.ramp[t]) {
            expect(Math.abs(l.fa[t] - l.fb[t])).toBeLessThanOrEqual(H.maxRise + 0.01);
            if (l.flags[t] & LT.SLOPE) slopes++;
            else steps++;
          }
        }
        // Every door joins floors at the same height (the stairs are inside the rooms).
        for (const d of l.doors) {
          for (const e of d.edges) {
            const et = edgeTiles(e);
            if (!et) continue;
            const [ta, tb, side] = et;
            const ha = sideH(l, ta, side);
            const hb = sideH(l, tb, (side + 2) % 4);
            expect(Math.abs(ha[0] - hb[0]) + Math.abs(ha[1] - hb[1]), `door ${d.i} in ${rx},${rz}`).toBeLessThan(0.02);
          }
        }
      }
    }
    for (const [name, v] of Object.entries({ sunken, raised, tall, low, crawl, slopes, steps })) expect(v, name).toBeGreaterThan(0);
  });

  it('has walls that are not axis-aligned: cut corners at random angles and 45° corridors', () => {
    const angles = new Set();
    let diagonals = 0;
    let segs = 0;
    for (const text of SEEDS) {
      const { g } = gen(text);
      for (const [rx, rz] of REGIONS) {
        const l = g.layout(rx, rz);
        diagonals += l.stats.diagonals;
        for (const s of l.segs) {
          segs++;
          const a = ((Math.atan2(s.bz - s.az, s.bx - s.ax) * 180) / Math.PI + 360) % 90;
          angles.add(Math.round(a / 5));
          expect(a > 0.5 && a < 89.5, 'never axis-aligned').toBe(true);
        }
      }
    }
    expect(segs).toBeGreaterThan(100);
    expect(diagonals).toBeGreaterThan(5);
    // Plenty of different angles, not just 45°.
    expect(angles.size).toBeGreaterThan(8);
  });

  it('places pits of varied size and depth, never at the start, the exit, a page or a doorway', () => {
    const depths = new Set();
    let holes = 0;
    for (const text of SEEDS) {
      const { g, plan } = gen(text);
      const keep = [CONFIG.world.spawnTile, [plan.exit.tx, plan.exit.tz], ...plan.notes.map((n) => [n.tx, n.tz])];
      for (const [rx, rz] of REGIONS) {
        const l = g.layout(rx, rz);
        for (let t = 0; t < R * R; t++) {
          if (!(l.flags[t] & LT.HOLE)) continue;
          holes++;
          const a = l.areas[l.occ[t]];
          depths.add(Math.round((a.floor - l.fa[t]) * 2));
        }
        for (const [kx, kz] of keep) {
          const lx = kx - l.x0;
          const lz = kz - l.z0;
          if (lx < 1 || lz < 1 || lx >= R - 1 || lz >= R - 1) continue;
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) expect(l.flags[(lz + dz) * R + lx + dx] & LT.HOLE).toBe(0);
        }
        // Doorways: the tiles either side of a door, and the next one in, are never holes.
        for (const d of l.doors) {
          if (!d.edges.length) continue;
          for (const [ta, tb] of d.ins) {
            expect(l.flags[ta] & LT.HOLE).toBe(0);
            expect(l.flags[tb] & LT.HOLE).toBe(0);
          }
        }
      }
    }
    expect(holes).toBeGreaterThan(100);
    expect(depths.size).toBeGreaterThan(5);
  });

  it('regions agree on the gates between them', () => {
    const { g, seed } = gen('LEVEL0');
    const a = g.layout(0, 0);
    const b = g.layout(1, 0);
    const gates = gatePositions(seed, true, 1, 0);
    expect(gates.length).toBeGreaterThan(0);
    for (const z of gates) {
      // A gate stub on each side, and the door edge on the shared border.
      expect(a.areaAt(R - 1, z).kind).toBe(AK.GATE);
      expect(b.areaAt(0, z).kind).toBe(AK.GATE);
      expect(g.doorAt(R, z, true)).toBe(true);
      expect(a.fa[z * R + R - 1]).toBe(b.fa[z * R]);
    }
  });

  it('diagonal walls are solid and the tiles behind them are buried', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    w.block(2, 2, 12);
    const col = new Collision(w.grid);
    let tested = 0;
    for (const d of w.chunks.values()) {
      for (let i = 0; i < d.segCount && tested < 12; i++) {
        const ax = d.cx * 32 + d.segAX[i];
        const az = d.cz * 32 + d.segAZ[i];
        const bx = d.cx * 32 + d.segBX[i];
        const bz = d.cz * 32 + d.segBZ[i];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1.5) continue;
        const nx = -(bz - az) / len;
        const nz = (bx - ax) / len;
        const mx = (ax + bx) / 2;
        const mz = (az + bz) / 2;
        // Start 0.8 m off the wall on whichever side is walkable and walk straight at it.
        for (const s of [1, -1]) {
          const px = mx + nx * s * 0.8;
          const pz = mz + nz * s * 0.8;
          if (col.overlaps(px, pz, 0.3)) continue;
          const tx = Math.floor(px / TILE);
          const tz = Math.floor(pz / TILE);
          if (w.grid.isBlocked(tx, tz) || w.grid.tileFlags(tx, tz) & (TILE_FLAG.VOID | TILE_FLAG.HOLE)) continue;
          const pos = { x: px, z: pz };
          for (let k = 0; k < 40; k++) col.moveAndSlide(pos, -nx * s * 0.05, -nz * s * 0.05, 0.3);
          const side = (pos.x - mx) * nx + (pos.z - mz) * nz;
          expect(side * s).toBeGreaterThan(0.3);
          tested++;
          break;
        }
      }
    }
    expect(tested).toBeGreaterThan(5);
  });

  it('builds each set piece in its room', () => {
    const want = {
      [SCENE.HOUSE]: FURN.HOUSE_BLUE, [SCENE.XMAS]: FURN.XMAS_TREE, [SCENE.BOOKS]: FURN.DOORFRAME,
      [SCENE.LADDER]: FURN.LADDER, [SCENE.WINDOW]: FURN.WALL_HOLE,
    };
    const found = new Set();
    const many = [];
    for (let rz = -2; rz <= 2; rz++) for (let rx = -2; rx <= 2; rx++) many.push([rx, rz]);
    for (const text of SEEDS) {
      const { g, seed } = gen(text);
      for (const [rx, rz] of many) {
        if (found.size === 5) break;
        const l = g.layout(rx, rz);
        for (const a of l.areas) {
          if (!a.alive || !a.scene || found.has(a.scene)) continue;
          const tx = l.x0 + a.sceneX;
          const tz = l.z0 + a.sceneZ;
          const w = makeWorld(seed, { plan: true });
          const d = w.chunk(Math.floor(tx / 16), Math.floor(tz / 16));
          const types = new Set(Array.from(d.furnType.slice(0, d.furnCount)));
          expect(types.has(want[a.scene]), `scene ${a.scene} at ${tx},${tz}`).toBe(true);
          found.add(a.scene);
        }
      }
    }
    expect(found.size).toBe(5);
  });

  it('crawlspaces: the player can crouch through, the entities can\'t follow', () => {
    for (const text of ['LEVEL0', 'HUM', 'A', 'B']) {
      const { g } = gen(text);
      for (const [rx, rz] of REGIONS) {
        const l = g.layout(rx, rz);
        const k = l.areas.find((a) => a.alive && a.crawl);
        if (!k) continue;
        let t = -1;
        for (let z = k.z0; z < k.z1 && t < 0; z++) for (let x = k.x0; x < k.x1; x++) if (l.occ[z * R + x] === k.i) { t = z * R + x; break; }
        const tx = l.x0 + (t % R);
        const tz = l.z0 + Math.floor(t / R);
        const w = makeWorld(seedFromString(text), { plan: true });
        w.block(Math.floor(tx / 16) - 1, Math.floor(tz / 16) - 1, 3);
        expect(w.grid.tileFlags(tx, tz) & TILE_FLAG.CRAWL).not.toBe(0);
        // Some neighbour steps in for a crouching player; never for the tall ones.
        let player = 0;
        let tall = 0;
        for (let dir = 0; dir < 4; dir++) {
          const nx = tx - [0, 1, 0, -1][dir];
          const nz = tz - [-1, 0, 1, 0][dir];
          if (w.grid.canStep(nx, nz, dir)) player++;
          if (w.grid.tall.canStep(nx, nz, dir)) tall++;
        }
        expect(player).toBeGreaterThan(0);
        expect(tall).toBe(0);
        return;
      }
    }
    throw new Error('no crawlspace found');
  });
});
