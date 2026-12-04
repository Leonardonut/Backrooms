import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CONFIG, TILE } from '../src/config.js';
import { EventBus } from '../src/core/EventBus.js';
import { seedFromString } from '../src/core/rng.js';
import { HZ } from '../src/entity/HazmatBrain.js';
import { Hazmats } from '../src/entity/Hazmats.js';
import { Pathfinder } from '../src/entity/Pathfinding.js';
import { SSTATE, StriderBrain } from '../src/entity/StriderBrain.js';
import { baseTemplate, wallSlide } from '../src/world/BaseTemplate.js';
import { EDGE, FURN, TILE_FLAG, ZONE, inRealWorld } from '../src/world/ChunkData.js';
import { Collision } from '../src/world/Collision.js';
import { AK } from '../src/world/Layout.js';
import { floodFill, makeWorld } from './helpers.js';

const B = CONFIG.base;
const H = CONFIG.hazmats;
const DT = 1 / 30;
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];

/** The chunk and tile index holding world tile (tx, tz). */
function at(w, tx, tz) {
  const c = w.chunk(Math.floor(tx / 16), Math.floor(tz / 16));
  return { c, t: (tz - c.cz * 16) * 16 + (tx - c.cx * 16) };
}

/** Furniture counts by type over the chunks covering a tile rectangle. */
function furniture(w, x0, z0, x1, z1) {
  const n = new Map();
  for (let cz = Math.floor(z0 / 16); cz <= Math.floor((z1 - 1) / 16); cz++) {
    for (let cx = Math.floor(x0 / 16); cx <= Math.floor((x1 - 1) / 16); cx++) {
      const c = w.chunk(cx, cz);
      for (let i = 0; i < c.furnCount; i++) {
        const tx = c.cx * 16 + Math.floor(c.furnX[i] / TILE);
        const tz = c.cz * 16 + Math.floor(c.furnZ[i] / TILE);
        if (tx < x0 || tz < z0 || tx >= x1 || tz >= z1) continue;
        n.set(c.furnType[i], (n.get(c.furnType[i]) || 0) + 1);
      }
    }
  }
  return n;
}

describe('the Async Foundation base', () => {
  for (const text of ['LEVEL0', 'HUM', 'YELLOW7']) {
    it(`is out there, ${B.distance[0]}–${B.distance[1]} m from the start, with the Async building behind its door (seed ${text})`, () => {
      const w = makeWorld(seedFromString(text), { plan: true });
      const b = w.plan.base;
      expect(b).toBeTruthy();
      const [sx, sz] = CONFIG.world.spawnTile;
      const dist = Math.hypot((b.x0 + b.x1) / 2 - sx, (b.z0 + b.z1) / 2 - sz) * TILE;
      expect(dist).toBeGreaterThanOrEqual(B.distance[0] - 40);
      expect(dist).toBeLessThanOrEqual(B.distance[1] + 40);
      expect([b.x1 - b.x0, b.z1 - b.z0]).toEqual(B.size);
      // The door is in the base's north wall; the Async building lies beyond it.
      expect(b.door).toEqual({ tx: b.x0 + B.doorAt, tz: b.z0 });
      expect(b.facility.z1).toBe(b.z0);
      expect(b.facility.x0).toBeLessThanOrEqual(b.door.tx);
      expect(b.facility.x1).toBeGreaterThan(b.door.tx);

      // In the region's layout: a base room with ways in, the building behind it.
      const l = w.regions.layout(b.rx, b.rz);
      const base = l.areas.find((a) => a.kind === AK.BASE);
      expect(base && base.alive).toBe(true);
      const doorsOf = (a) => a.doors.map((di) => l.doors[di]).filter((d) => d.edges.length);
      // Every room of the building is in, and the base's door opens onto the building's spine.
      const rooms = l.areas.filter((a) => a.kind === AK.FACILITY);
      expect(rooms).toHaveLength(b.facility.plan.rooms.length);
      for (const r of rooms) expect(r.alive, r.fac.kind).toBe(true);
      expect(doorsOf(base).some((d) => l.areas[d.a === base.i ? d.b : d.a].kind === AK.FACILITY)).toBe(true);
      expect(doorsOf(base).length).toBeGreaterThanOrEqual(2);
    });
  }

  it('is part of the maze: everything in its region can be walked to from the door, the building included', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    const b = w.plan.base;
    const R = 256;
    w.block(b.rx * 16 - 1, b.rz * 16 - 1, 18);
    const seen = floodFill(w.grid, b.door.tx, b.door.tz, { x0: b.rx * R - 16, z0: b.rz * R - 16, x1: b.rx * R + R + 16, z1: b.rz * R + R + 16 });
    const missing = [];
    for (let tz = b.rz * R; tz < b.rz * R + R; tz++) {
      for (let tx = b.rx * R; tx < b.rx * R + R; tx++) {
        const { c, t } = at(w, tx, tz);
        if (c.blocked[t] || c.flags[t] & (TILE_FLAG.HOLE | TILE_FLAG.VOID)) continue;
        if (!seen.has(tx * 1e6 + tz)) missing.push([tx, tz]);
      }
    }
    expect(missing.slice(0, 5)).toEqual([]);
    expect(seen.has((b.facility.x0 + 5) * 1e6 + (b.facility.z0 + 5))).toBe(true);
  });

  it('the building has one way in and out: the base door', () => {
    for (const text of ['LEVEL0', 'HUM']) {
      const w = makeWorld(seedFromString(text), { plan: true });
      const b = w.plan.base;
      const crossings = [];
      let tiles = 0;
      const fb = b.facility;
      for (let tz = fb.z0 - 1; tz <= fb.z1; tz++) {
        for (let tx = fb.x0 - 1; tx <= fb.x1; tx++) {
          const { c, t } = at(w, tx, tz);
          if (!inRealWorld(c, t)) continue;
          tiles++;
          for (let s = 0; s < 4; s++) {
            if (!w.grid.canStep(tx, tz, s)) continue;
            const n = at(w, tx + DX[s], tz + DZ[s]);
            if (!inRealWorld(n.c, n.t)) crossings.push([tx, tz, s]);
          }
        }
      }
      expect(tiles).toBeGreaterThan((fb.z1 - fb.z0) * (fb.x1 - fb.x0) * 0.8);
      expect(crossings, text).toEqual([[b.door.tx, b.door.tz - 1, 2]]);
      const inside = at(w, b.door.tx, b.door.tz);
      expect(inside.c.zone[inside.t]).toBe(ZONE.BASE);
    }
  });

  it('is furnished, and so is the building behind it', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    const b = w.plan.base;
    const inBase = furniture(w, b.x0, b.z0, b.x1, b.z1);
    const need = [
      [FURN.ASYNC_SIGN, 1], [FURN.GENERATOR, 1], [FURN.CONSOLE, 3], [FURN.MAP_BOARD, 1], [FURN.LOCKERS, 3],
      [FURN.FLOODLIGHT, 3], [FURN.COT, 2], [FURN.SHELF, 3], [FURN.BARREL, 2], [FURN.SANDBAGS, 2], [FURN.CRATE, 5],
      [FURN.ELEC_CABINET, 2], [FURN.LOGO_PANEL, 1], [FURN.PORTAL_FRAME, 2],
    ];
    for (const [type, n] of need) expect(inBase.get(type) || 0, `furniture type ${type}`).toBeGreaterThanOrEqual(n);
    // The building: labs, desks, the control room's cabinets, the lobby's desk.
    const fb = b.facility;
    const inside = furniture(w, fb.x0, fb.z0, fb.x1, fb.z1);
    for (const [type, n] of [[FURN.LAB_BENCH, 3], [FURN.DESK, 3], [FURN.ELEC_CABINET, 2], [FURN.RECEPTION, 1], [FURN.OFFICE_CHAIR, 3]]) {
      expect(inside.get(type) || 0, `building type ${type}`).toBeGreaterThanOrEqual(n);
    }
  });

  it('every crew station is a free spot in the base, and the carrier can get between the crate stacks', () => {
    for (const text of ['LEVEL0', 'HUM', 'YELLOW7']) {
      const w = makeWorld(seedFromString(text), { plan: true });
      const b = w.plan.base;
      w.block(Math.floor(b.x0 / 16) - 1, Math.floor(b.z0 / 16) - 1, 4);
      const T = baseTemplate();
      const zoneOf = (tx, tz) => {
        const { c, t } = at(w, tx, tz);
        return c.zone[t];
      };
      const free = (x, z) => {
        const tx = Math.floor(b.x0 + x);
        const tz = Math.floor(b.z0 + z);
        const { c, t } = at(w, tx, tz);
        return c.zone[t] === ZONE.BASE && !c.blocked[t];
      };
      for (const st of T.stations) {
        // A station at a piece that had to slide along its wall (for a doorway) goes with it.
        let sx = 0;
        let sz = 0;
        if (st.at !== undefined) {
          const p = T.pieces[st.at];
          const off = wallSlide(p, (bx, bz, side) => zoneOf(b.x0 + bx, b.z0 + bz) === ZONE.BASE && w.grid.edge(b.x0 + bx, b.z0 + bz, side) === EDGE.WALL);
          expect(off, `${text}: ${st.job}'s piece has a wall`).not.toBe(null);
          if (p.side === 1 || p.side === 3) sz = off;
          else sx = off;
        }
        expect(free(st.x + sx, st.z + sz), `${text}: ${st.job} at ${st.x},${st.z}`).toBe(true);
        for (const r of st.route || []) expect(free(r.x, r.z), `${text}: rounds at ${r.x},${r.z}`).toBe(true);
        if (st.to) {
          expect(free(st.to.x, st.to.z)).toBe(true);
          // A crate stack in front of each end (south of it), whatever chunk it falls in.
          for (const e of [st, st.to]) {
            const { c, t } = at(w, Math.floor(b.x0 + e.x), Math.floor(b.z0 + e.z) + 1);
            expect(c.blocked[t], `${text}: crates at ${e.x},${e.z}`).toBe(1);
          }
          const seen = floodFill(w.grid, Math.floor(b.x0 + st.x), Math.floor(b.z0 + st.z), { x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z1 });
          expect(seen.has(Math.floor(b.x0 + st.to.x) * 1e6 + Math.floor(b.z0 + st.to.z))).toBe(true);
        }
      }
    }
  });
  it('its crew goes to work at their posts; a Strider comes in and the unarmed hide while the armed beat it to death', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    const b = w.plan.base;
    w.block(Math.floor(b.x0 / 16) - 3, Math.floor(b.z0 / 16) - 3, 7);
    const grid = w.grid;
    const collision = new Collision(grid);
    const bus = new EventBus();
    const pathfinder = new Pathfinder(grid.tall, { windowTiles: 96 });
    const sb = new StriderBrain(0, { grid, collision, bus, pathfinder, budget: { tryAcquire: () => true } });
    const hz = new Hazmats({
      scene: new THREE.Scene(), materials: /** @type {any} */ ({ patch() {} }), grid, collision, bus,
      budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }),
      striders: /** @type {any} */ ({ units: [{ brain: sb, rig: { jolt() {} } }] }),
    });
    hz.reset();
    hz.respawnAt.fill(Infinity); // just the crew
    hz.setWorld(w.plan);
    // Someone coming up from the south, not yet in sight of anyone.
    const player = new THREE.Vector3(((b.x0 + b.x1) / 2) * TILE, 0, (b.z1 + 30) * TILE);
    const ctx = { player, camera: new THREE.PerspectiveCamera(), canSee: () => false };
    for (let i = 0; i < 60 && !hz.crew.active; i++) hz.update(DT, ctx);
    const crew = hz.crew;
    expect(crew.active).toBe(true);
    expect(crew.members).toHaveLength(B.crew);
    expect(crew.members.filter((m) => m.armed)).toHaveLength(B.crewArmed);

    // A while at work: everyone at their post doing their job (and the carrier carrying), never
    // inside a wall or a piece of furniture.
    const acts = new Set();
    let carried = false;
    for (let i = 0; i < 30 / DT; i++) {
      hz.update(DT, ctx);
      for (const m of crew.members) {
        expect(collision.overlaps(m.pos.x, m.pos.z, H.radius * 0.8), `${m.job.job} inside something`).toBe(false);
        if (m.action) acts.add(m.action);
        if (m.carry) carried = true;
      }
    }
    expect(crew.state).toBe(HZ.WORK);
    for (const m of crew.members) {
      if (m.job.job !== 'carry' && m.job.job !== 'rounds') expect(Math.hypot(m.pos.x - m.job.x, m.pos.z - m.job.z), m.job.job).toBeLessThan(0.6);
    }
    for (const a of ['type', 'repair', 'point', 'radio', 'sit', 'inspect', 'clipboard']) expect(acts.has(a), a).toBe(true);
    expect(carried).toBe(true);

    // A Strider in a way in from the Backrooms, just outside where a guard stands watching it.
    let hits = 0;
    bus.on('hazmat:hit', () => hits++);
    const g = crew.members.find((m) => m.job.job === 'guard');
    sb.spawnAt(g.job.x - Math.sin(g.job.yaw) * 4.5, g.job.z - Math.cos(g.job.yaw) * 4.5, 0);
    const hid = new Set();
    for (let i = 0; i < 40 / DT && sb.state !== SSTATE.DEAD; i++) {
      hz.update(DT, ctx);
      for (const m of crew.members) if (!m.armed && m.action === 'hide') hid.add(m.index);
    }
    expect(sb.state).toBe(SSTATE.DEAD);
    expect(hits).toBe(H.striderHits);
    expect(hid.size).toBe(B.crew - B.crewArmed);
    // Then back to work.
    for (let i = 0; i < 40 / DT && crew.state !== HZ.WORK; i++) hz.update(DT, ctx);
    expect(crew.state).toBe(HZ.WORK);
    expect(crew.aliveCount).toBe(B.crew);
  });

  it('its building has scientists at work: at the benches and desks, talking, walking the rounds, never inside anything', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    const b = w.plan.base;
    const F = b.facility;
    w.block(Math.floor(F.x0 / 16) - 1, Math.floor(F.z0 / 16) - 1, 7);
    const grid = w.grid;
    const collision = new Collision(grid);
    const bus = new EventBus();
    const hz = new Hazmats({
      scene: new THREE.Scene(), materials: /** @type {any} */ ({ patch() {} }), grid, collision, bus,
      budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }),
      striders: /** @type {any} */ ({ units: [] }),
    });
    hz.reset();
    hz.respawnAt.fill(Infinity);
    hz.setWorld(w.plan);
    // Someone just outside the building's far end, out of sight of the rooms.
    const player = new THREE.Vector3(((F.x0 + F.x1) / 2) * TILE, 0, (F.z0 - 20) * TILE);
    const ctx = { player, camera: new THREE.PerspectiveCamera(), canSee: () => false };
    for (let i = 0; i < 60 && !hz.staff.active; i++) hz.update(DT, ctx);
    const staff = hz.staff;
    expect(staff.active).toBe(true);
    expect(staff.members).toHaveLength(B.staff);
    const start = staff.members.map((m) => m.pos.clone());
    const acts = new Set();
    for (let i = 0; i < 40 / DT; i++) {
      hz.update(DT, ctx);
      for (const m of staff.members) {
        expect(collision.overlaps(m.pos.x, m.pos.z, H.radius * 0.8), `${m.job.job} inside something`).toBe(false);
        if (m.action) acts.add(m.action);
      }
    }
    expect(staff.state).toBe(HZ.WORK);
    for (const a of ['talk', 'examine']) expect(acts.has(a), a).toBe(true);
    expect(['type', 'desk', 'point', 'drink'].some((a) => acts.has(a))).toBe(true);
    // The one on the rounds has been somewhere.
    const walker = staff.members.findIndex((m) => m.job.job === 'rounds');
    expect(walker).toBeGreaterThanOrEqual(0);
    expect(staff.members[walker].pos.distanceTo(start[walker])).toBeGreaterThan(1);
  });
});
