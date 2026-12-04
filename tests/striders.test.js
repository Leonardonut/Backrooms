import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { EventBus } from '../src/core/EventBus.js';
import { Rng, seedFromString } from '../src/core/rng.js';
import { Pathfinder } from '../src/entity/Pathfinding.js';
import { SSTATE, StriderBrain } from '../src/entity/StriderBrain.js';
import { findStriderSpawn, striderSpawnable } from '../src/entity/Striders.js';
import { Collision } from '../src/world/Collision.js';
import { makeWorld } from './helpers.js';

const S = CONFIG.striders;
const DT = 1 / 60;
const [SPAWN_TX, SPAWN_TZ] = CONFIG.world.spawnTile;
const SPAWN_X = SPAWN_TX * 2 + 1;
const SPAWN_Z = SPAWN_TZ * 2 + 1;

/** A generated world around the player spawn, with a brain wired to it. */
function setup(seed = 'LEVEL0') {
  const w = makeWorld(seedFromString(seed));
  w.block(4, 4, 9);
  const grid = w.grid;
  const collision = new Collision(grid);
  const bus = new EventBus();
  const events = [];
  bus.on('strider:listen', () => events.push('listen'));
  bus.on('strider:rush', () => events.push('rush'));
  const brain = new StriderBrain(0, {
    grid,
    collision,
    bus,
    pathfinder: new Pathfinder(grid, { windowTiles: 96 }),
    budget: { tryAcquire: () => true },
  });
  return { w, grid, collision, bus, brain, events };
}

/** A walkable spot with a long clear line in some direction (for hearing tests). */
function openLine(grid, collision, minClear) {
  for (let r = 0; r < 60; r++) {
    for (let a = 0; a < 8; a++) {
      const x = SPAWN_X + ((r * 7) % 41) * 2 - 40;
      const z = SPAWN_Z + ((r * 13) % 37) * 2 - 36;
      if (!striderSpawnable(grid, collision, x, z)) continue;
      const ang = (a / 8) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      if (grid.raycast(x, z, dx, dz, minClear + 1, true, true) >= minClear + 0.5) return { x, z, dx, dz };
    }
  }
  throw new Error('no open line found');
}

function ctx(player, extra = {}) {
  return { player, frozen: false, leave: false, god: true, ...extra };
}

describe('Striders', () => {
  it('never listen or rush at a silent player (they are blind)', () => {
    const { grid, collision, brain } = setup();
    const o = openLine(grid, collision, 10);
    brain.spawnAt(o.x, o.z, 0);
    const player = new THREE.Vector3(o.x + o.dx * 8, 0, o.z + o.dz * 8);
    const seen = new Set();
    for (let i = 0; i < 60 * 60; i++) {
      brain.update(DT, ctx(player));
      seen.add(brain.state);
    }
    expect(seen.has(SSTATE.LISTEN)).toBe(false);
    expect(seen.has(SSTATE.RUSH)).toBe(false);
  });

  it('always clicks for the minimum listen time before any rush', () => {
    const { grid, collision, brain, events } = setup();
    const o = openLine(grid, collision, 9);
    brain.spawnAt(o.x, o.z, 0);
    const player = new THREE.Vector3(o.x + o.dx * 6, 0, o.z + o.dz * 6);
    let rushes = 0;
    let prev = brain.state;
    let stepTimer = 0;
    for (let i = 0; i < 60 * 25; i++) {
      // A walking player: one footstep every ~0.48 s.
      stepTimer -= DT;
      if (stepTimer <= 0) {
        stepTimer = 0.48;
        brain.hear(player.x, player.z, CONFIG.player.noiseWalk);
      }
      brain.update(DT, ctx(player));
      if (brain.state === SSTATE.RUSH && prev !== SSTATE.RUSH) {
        rushes++;
        const min = rushes === 1 ? S.listenMinSeconds : S.listenHuntingMinSeconds;
        expect(brain.lastListenBeforeRush).toBeGreaterThanOrEqual(min - 1e-9);
      }
      prev = brain.state;
    }
    expect(rushes).toBeGreaterThan(0);
    // Every rush event is preceded by a listen event.
    let listens = 0;
    for (const e of events) {
      if (e === 'listen') listens++;
      else expect(listens).toBeGreaterThan(0);
    }
  });

  it('a single footstep only makes it listen, never rush', () => {
    const { grid, collision, brain } = setup();
    const o = openLine(grid, collision, 9);
    brain.spawnAt(o.x, o.z, 0);
    const player = new THREE.Vector3(o.x + o.dx * 5, 0, o.z + o.dz * 5);
    brain.hear(player.x, player.z, CONFIG.player.noiseSprint);
    const seen = new Set();
    for (let i = 0; i < 60 * 8; i++) {
      brain.update(DT, ctx(player));
      seen.add(brain.state);
    }
    expect(seen.has(SSTATE.LISTEN)).toBe(true);
    expect(seen.has(SSTATE.RUSH)).toBe(false);
  });

  it('hears a walk at 8 m but not a crouch at 3.5 m', () => {
    const { grid, collision, brain } = setup();
    const o = openLine(grid, collision, 9);
    brain.spawnAt(o.x, o.z, 0);
    brain.hear(o.x + o.dx * 3.5, o.z + o.dz * 3.5, CONFIG.player.noiseCrouch);
    expect(brain._loud).toBe(0);
    brain.hear(o.x + o.dx * 8, o.z + o.dz * 8, CONFIG.player.noiseWalk);
    expect(brain._loud).toBeGreaterThan(0);
  });

  it('walls muffle noise', () => {
    const { grid, collision, brain } = setup();
    // Find a spot with a point ~7 m away that it has no line of sight to.
    let found = null;
    for (let r = 0; r < 400 && !found; r++) {
      const x = SPAWN_X + ((r * 7) % 61) * 2 - 60;
      const z = SPAWN_Z + ((r * 11) % 59) * 2 - 58;
      if (!striderSpawnable(grid, collision, x, z)) continue;
      for (let a = 0; a < 16 && !found; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const nx = x + Math.cos(ang) * 7;
        const nz = z + Math.sin(ang) * 7;
        if (!grid.lineOfSight(x, z, nx, nz)) found = { x, z, nx, nz };
      }
    }
    expect(found).not.toBeNull();
    brain.spawnAt(found.x, found.z, 0);
    // Walk noise (6 m) is heard at 9 m in the open, but only 4.95 m through a wall.
    brain.hear(found.nx, found.nz, CONFIG.player.noiseWalk);
    expect(brain._loud).toBe(0);
  });

  it('catches a player it touches, but not while frozen by the Tall One', () => {
    const { grid, collision, brain } = setup();
    const o = openLine(grid, collision, 4);
    brain.spawnAt(o.x, o.z, 0);
    const player = new THREE.Vector3(o.x + 0.3, 0, o.z);
    player.y = grid.floorAt(player.x, player.z);
    // Frozen: deaf and harmless.
    brain.hear(player.x, player.z, CONFIG.player.noiseSprint);
    expect(brain.update(DT, ctx(player, { frozen: true, god: false }))).toBe(false);
    expect(brain.state).toBe(SSTATE.FREEZE);
    brain.hear(player.x, player.z, CONFIG.player.noiseSprint);
    expect(brain._loud).toBe(0);
    for (let i = 0; i < 30; i++) expect(brain.update(DT, ctx(player, { frozen: true, god: false }))).toBe(false);
    // Thawed: it goes back to roaming, and touching it is fatal.
    let caught = false;
    for (let i = 0; i < 60 * 6 && !caught; i++) {
      brain.pos.x = o.x;
      brain.pos.z = o.z;
      caught = brain.update(DT, ctx(player, { god: false }));
    }
    expect(caught).toBe(true);
  });

  it('spawns fairly: never within 26 m, never in line of sight, always somewhere it can stand', () => {
    const { grid, collision } = setup();
    const rng = new Rng(99);
    const out = { x: 0, z: 0 };
    let spawned = 0;
    for (let i = 0; i < 200; i++) {
      const px = SPAWN_X + rng.range(-20, 20);
      const pz = SPAWN_Z + rng.range(-20, 20);
      if (!findStriderSpawn(grid, collision, rng, px, pz, rng.range(-Math.PI, Math.PI), () => false, out)) continue;
      spawned++;
      const d = Math.hypot(out.x - px, out.z - pz);
      expect(d).toBeGreaterThanOrEqual(S.spawnNeverWithin);
      expect(d).toBeLessThanOrEqual(S.spawnMaxDistance + 2);
      expect(grid.lineOfSight(px, pz, out.x, out.z)).toBe(false);
      expect(striderSpawnable(grid, collision, out.x, out.z)).toBe(true);
    }
    expect(spawned).toBeGreaterThan(150);
  });
});
