import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { EventBus } from '../src/core/EventBus.js';
import { seedFromString } from '../src/core/rng.js';
import { HazmatMember, HazmatSquad } from '../src/entity/HazmatBrain.js';
import { teamSpots } from '../src/entity/Hazmats.js';
import { Pathfinder } from '../src/entity/Pathfinding.js';
import { Collision } from '../src/world/Collision.js';
import { makeWorld } from './helpers.js';

const X = CONFIG.hostility;
const DT = 1 / 30;
const [SX, SZ] = CONFIG.world.spawnTile;

/** A team of three near the start; the middle one unarmed. */
function setup() {
  const w = makeWorld(seedFromString('LEVEL0'));
  w.block(Math.floor(SX / 16) - 5, Math.floor(SZ / 16) - 5, 11);
  const grid = w.grid;
  const collision = new Collision(grid);
  let spots = null;
  for (let r = 0; r < 40 && !spots; r++) for (let k = 0; k < 16 && !spots; k++) spots = teamSpots(grid, collision, SX + Math.round(Math.cos(k * 0.4) * r), SZ + Math.round(Math.sin(k * 0.4) * r), 3);
  const pathfinder = new Pathfinder(grid.tall, { windowTiles: 96 });
  const members = [0, 1, 2].map((i) => new HazmatMember(i, { grid, collision, pathfinder, budget: { tryAcquire: () => true } }));
  const said = [];
  const sq = new HazmatSquad(0, members, { grid, hooks: { hit() {}, sound() {}, noise() {}, log() {}, say: (m, text) => said.push(text) } });
  sq.spawn(spots, 0);
  const m = members[1];
  m.setGear('none');
  // Somewhere in front of them, in plain sight, `d` metres off.
  const spot = (d) => {
    for (const a of [0, 0.4, -0.4, 0.8, -0.8, 1.1, -1.1]) {
      const x = m.pos.x - Math.sin(m.lookYaw + a) * d;
      const z = m.pos.z - Math.cos(m.lookYaw + a) * d;
      if (!grid.isBlocked(grid.tileX(x), grid.tileZ(z)) && grid.lineOfSight(m.pos.x, m.pos.z, x, z)) return new THREE.Vector3(x, 0, z);
    }
    return null;
  };
  return { sq, m, spot, said, bus: new EventBus() };
}

describe('a hostile player', () => {
  it('makes an unarmed one cower up close, and they calm down once it stops', () => {
    const { sq, m, spot, said } = setup();
    const player = spot(2.5);
    expect(player).not.toBeNull();
    const ctx = { player, threats: [], base: null, home: null, hostile: false };
    // Not hostile: nothing happens.
    for (let i = 0; i < 30; i++) sq.update(DT, ctx);
    expect(m.action).not.toBe('cower');
    // A gun on them.
    ctx.hostile = true;
    for (let i = 0; i < 30; i++) sq.update(DT, ctx);
    expect(m.action).toBe('cower');
    expect(said.length).toBeGreaterThan(0);
    // Gun down: they stay scared a while, then calm down.
    ctx.hostile = false;
    for (let i = 0; i < Math.round((X.calmAfter - 1) / DT); i++) sq.update(DT, ctx);
    expect(m.action).toBe('cower');
    for (let i = 0; i < Math.round(2 / DT); i++) sq.update(DT, ctx);
    expect(m.action).not.toBe('cower');
  });

  it('can only be seen in front of them and not through walls', () => {
    const { sq, m, spot } = setup();
    const front = spot(6);
    expect(sq._seesPlayer(m, front)).toBe(true);
    // Behind them, further than they can sense: not seen.
    const behind = { x: m.pos.x + Math.sin(m.lookYaw) * 6, z: m.pos.z + Math.cos(m.lookYaw) * 6 };
    expect(sq._seesPlayer(m, behind)).toBe(false);
  });
});
