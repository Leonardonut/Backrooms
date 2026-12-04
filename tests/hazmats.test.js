import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';
import { EventBus } from '../src/core/EventBus.js';
import { seedFromString } from '../src/core/rng.js';
import { EntityBrain, ESTATE } from '../src/entity/EntityBrain.js';
import { HazmatRig, hazmatMaterials } from '../src/entity/Hazmat.js';
import { HazmatMember, HazmatSquad, HZ } from '../src/entity/HazmatBrain.js';
import { Hazmats, hazmatStandable, teamSpots } from '../src/entity/Hazmats.js';
import { Pathfinder } from '../src/entity/Pathfinding.js';
import { Perception } from '../src/entity/Perception.js';
import { SSTATE, StriderBrain } from '../src/entity/StriderBrain.js';
import { Collision } from '../src/world/Collision.js';
import { makeWorld } from './helpers.js';

const H = CONFIG.hazmats;
const DT = 1 / 30;
const [SPAWN_TX, SPAWN_TZ] = CONFIG.world.spawnTile;

/** A generated world around the start, and a place near it where a team of three can stand. */
function setup(seed = 'LEVEL0') {
  const w = makeWorld(seedFromString(seed));
  w.block(Math.floor(SPAWN_TX / 16) - 5, Math.floor(SPAWN_TZ / 16) - 5, 11);
  const grid = w.grid;
  const collision = new Collision(grid);
  const bus = new EventBus();
  let spots = null;
  for (let r = 0; r < 40 && !spots; r++) {
    for (let k = 0; k < 16 && !spots; k++) {
      const tx = SPAWN_TX + Math.round(Math.cos(k * 0.4) * r);
      const tz = SPAWN_TZ + Math.round(Math.sin(k * 0.4) * r);
      spots = teamSpots(grid, collision, tx, tz, 3);
    }
  }
  if (!spots) throw new Error('no room for a team');
  return { w, grid, collision, bus, spots };
}

/** A team with stub hooks that record what happens. */
function team(env, hit = () => {}) {
  const pathfinder = new Pathfinder(env.grid.tall, { windowTiles: 96 });
  const members = [0, 1, 2].map((i) => new HazmatMember(i, { grid: env.grid, collision: env.collision, pathfinder, budget: { tryAcquire: () => true } }));
  const events = [];
  const sq = new HazmatSquad(0, members, {
    grid: env.grid,
    hooks: { hit, sound: (k) => events.push(k), noise: () => {}, log: () => {} },
  });
  sq.spawn(env.spots, 0);
  return { sq, events };
}

describe('hazmat teams', () => {
  it('spawn joined up, on floor they can stand on', () => {
    const env = setup();
    expect(env.spots.length).toBe(3);
    for (const s of env.spots) {
      const tx = env.grid.tileX(s.x);
      const tz = env.grid.tileZ(s.z);
      expect(hazmatStandable(env.grid, env.collision, tx, tz)).toBe(true);
    }
    // Each follower's tile is a few steps from the leader's, never through a wall.
    for (const s of env.spots.slice(1)) expect(Math.hypot(s.x - env.spots[0].x, s.z - env.spots[0].z)).toBeLessThan(10);
  });

  it('wander in file: the others keep up, nobody walks through a wall', () => {
    const env = setup();
    const { sq } = team(env);
    const player = new THREE.Vector3(env.spots[0].x + 400, 0, env.spots[0].z + 400);
    const start = sq.lead.pos.clone();
    let travelled = 0;
    let far = 0;
    for (let i = 0; i < 90 / DT; i++) {
      const bx = sq.lead.pos.x;
      const bz = sq.lead.pos.z;
      sq.update(DT, { player, threats: [] });
      sq.settle(DT);
      travelled += Math.hypot(sq.lead.pos.x - bx, sq.lead.pos.z - bz);
      for (const m of sq.members) {
        expect(env.collision.overlaps(m.pos.x, m.pos.z, H.radius * 0.8), `member ${m.index} inside a wall`).toBe(false);
        far = Math.max(far, Math.hypot(m.pos.x - sq.lead.pos.x, m.pos.z - sq.lead.pos.z));
      }
    }
    expect(travelled).toBeGreaterThan(25);
    expect(sq.lead.pos.distanceTo(start)).toBeGreaterThan(3);
    // They drift apart round corners, but never lose each other.
    expect(far).toBeLessThan(16);
  });

  it('call it when they see something, then fight or run', () => {
    const env = setup();
    const { sq, events } = team(env);
    const player = new THREE.Vector3(1e4, 0, 1e4);
    // Something right in front of them (within 4 m everyone notices, whichever way they look).
    const L = sq.lead;
    const threat = { kind: 'strider', id: 0, x: L.pos.x, y: 0, z: L.pos.z, frozen: false, ref: null };
    const ms = sq.members;
    // Put it on a tile next to the leader that they can see.
    for (let d = 0; d < 4; d++) {
      const tx = env.grid.tileX(L.pos.x) + [0, 1, 0, -1][d] * 1;
      const tz = env.grid.tileZ(L.pos.z) + [-1, 0, 1, 0][d] * 1;
      const x = env.grid.centerX(tx);
      const z = env.grid.centerZ(tz);
      if (env.grid.lineOfSight(L.pos.x, L.pos.z, x, z) && !ms.some((m) => Math.hypot(m.pos.x - x, m.pos.z - z) < 0.5)) {
        threat.x = x;
        threat.z = z;
        break;
      }
    }
    sq.update(DT, { player, threats: [threat] });
    expect(sq.state).toBe(HZ.ALERT);
    expect(events).toContain('contact');
    for (let i = 0; i < 2 / DT; i++) sq.update(DT, { player, threats: [threat] });
    expect([HZ.FIGHT, HZ.FLEE]).toContain(sq.state);
  });

  it('can beat a Strider to death (it stops being able to hurt anyone while it reels)', () => {
    const env = setup();
    const pathfinder = new Pathfinder(env.grid.tall, { windowTiles: 96 });
    const sb = new StriderBrain(0, { grid: env.grid, collision: env.collision, bus: env.bus, pathfinder, budget: { tryAcquire: () => true } });
    let hits = 0;
    const { sq } = team(env, (t) => {
      hits++;
      sb.takeHit(sq.lead.pos.x, sq.lead.pos.z);
    });
    // A Strider two tiles off, folded up with fear of the Tall One (it can't touch anyone).
    const L = sq.lead;
    let placed = false;
    for (let r = 2; r < 5 && !placed; r++) {
      for (let d = 0; d < 4 && !placed; d++) {
        const x = L.pos.x + [0, 2, 0, -2][d] * r / 2;
        const z = L.pos.z + [-2, 0, 2, 0][d] * r / 2;
        if (!env.grid.clearPath(L.pos.x, L.pos.z, x, z, 0.3)) continue;
        sb.spawnAt(x, z, 0);
        placed = true;
      }
    }
    expect(placed).toBe(true);
    const player = new THREE.Vector3(1e4, 0, 1e4);
    const threats = [];
    const sctx = { player, frozen: true, leave: false, god: true };
    sq._contact({ kind: 'strider', id: 0, x: sb.pos.x, y: 0, z: sb.pos.z, frozen: true, ref: null });
    sq._startFight();
    for (let i = 0; i < 20 / DT && sb.state !== SSTATE.DEAD; i++) {
      sb.update(DT, sctx);
      threats.length = 0;
      if (sb.state !== SSTATE.DEAD) threats.push({ kind: 'strider', id: 0, x: sb.pos.x, y: sb.pos.y, z: sb.pos.z, frozen: true, ref: null });
      sq.update(DT, { player, threats });
      sq.settle(DT);
    }
    expect(hits).toBeGreaterThanOrEqual(H.striderHits);
    expect(sb.state).toBe(SSTATE.DEAD);
    expect(sb.active).toBe(true);
    // A dead one hears nothing and catches nobody.
    sb.hear(sb.pos.x, sb.pos.z, 30);
    expect(sb.update(DT, { player: sb.pos.clone(), frozen: false, leave: false, god: false })).toBe(false);
  });

  it('the Tall One hunts them and takes one; enough blows drive it off', () => {
    const env = setup();
    const { sq } = team(env);
    const pathfinder = new Pathfinder(env.grid.tall);
    const b = new EntityBrain({ grid: env.grid, collision: env.collision, bus: env.bus, pathfinder, budget: { tryAcquire: () => true }, perception: new Perception(env.grid, env.bus) });
    const killed = [];
    b.npcs = {
      preyFor: (x, z, range) => sq.members.find((m) => m.alive && Math.hypot(m.pos.x - x, m.pos.z - z) < range) || null,
      alive: (m) => m.alive,
      kill: (m) => { m.alive = false; killed.push(m.index); },
    };
    // It wanders in next to them.
    const L = sq.lead;
    b.pos.set(L.pos.x + 0.5, 0, L.pos.z);
    b._setState(ESTATE.WANDER);
    const player = new THREE.Vector3(L.pos.x + 300, 0, L.pos.z + 300);
    const ctx = { player, camera: new THREE.PerspectiveCamera(), playerInDark: false, flashlightOn: false, beamOnEntity: false, god: true };
    for (let i = 0; i < 6 / DT && !killed.length; i++) b.update(DT, ctx);
    expect(killed.length).toBe(1);
    expect(b.state).toBe(ESTATE.FEED);
    // Now they hit back.
    const hitter = sq.members.find((m) => m.alive);
    const res = [];
    for (let k = 0; k < H.tallHits; k++) res.push(b.takeHit(hitter));
    expect(res.slice(0, -1).every((r) => r === 'hit')).toBe(true);
    expect(res[res.length - 1]).toBe('repelled');
    expect(b.repelled).toBe(true);
    expect(b.state).toBe(ESTATE.RETREAT);
    // Driven off, it can't be hurt, and it goes away from whoever did it.
    expect(b.takeHit(hitter)).toBe('none');
    const d0 = Math.hypot(b.pos.x - hitter.pos.x, b.pos.z - hitter.pos.z);
    for (let i = 0; i < 6 / DT; i++) b.update(DT, ctx);
    expect(Math.hypot(b.pos.x - hitter.pos.x, b.pos.z - hitter.pos.z)).toBeGreaterThan(d0 + 5);
  });

  it('check over a body they come across: go to it, the leader kneels by it, it gets called in', () => {
    const env = setup();
    const scene = new THREE.Scene();
    const hz = new Hazmats({
      scene, materials: /** @type {any} */ ({ patch() {} }), grid: env.grid, collision: env.collision,
      bus: env.bus, budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }), striders: /** @type {any} */ ({ units: [] }),
    });
    hz.reset();
    hz.respawnAt.fill(Infinity);
    const [A, B] = hz.squads;
    hz._spawnTeam(A, env.spots, 0);
    // Team B's leader dies a few metres off, in sight of team A.
    const spot = env.spots[env.spots.length - 1];
    hz._spawnTeam(B, [spot], 0);
    const dead = B.members[0];
    hz.kill(dead, 'strider', dead.pos.x + 1, dead.pos.z);
    const sounds = [];
    env.bus.on('hazmat:sound', (e) => sounds.push(e.kind));
    const player = new THREE.Vector3(spot.x + 30, 0, spot.z);
    const camera = new THREE.PerspectiveCamera();
    let knelt = false;
    for (let i = 0; i < 30 / DT && !knelt; i++) {
      hz.update(DT, { player, camera, canSee: () => false });
      if (A.lead.action === 'inspect' && A.state === HZ.HALT) knelt = true;
    }
    expect(knelt).toBe(true);
    expect(Math.hypot(A.lead.pos.x - dead.pos.x, A.lead.pos.z - dead.pos.z)).toBeLessThan(2.5);
    expect(sounds).toContain('down');
  });

  it('get out of your way: walk at one of them and they step aside', () => {
    const env = setup();
    const { sq } = team(env);
    sq._setState(HZ.HALT);
    sq._haltFor = 60;
    const m = sq.members[sq.members.length - 1];
    // Walking straight through where they stand (along whichever axis is open there).
    const g = env.grid;
    const ax = g.clearPath(m.pos.x - 3, m.pos.z, m.pos.x + 3, m.pos.z, 0.3) ? [1, 0] : [0, 1];
    const player = new THREE.Vector3(m.pos.x - ax[0] * 3, 0, m.pos.z - ax[1] * 3);
    let closest = Infinity;
    for (let i = 0; i < 4.6 / DT; i++) {
      player.x += ax[0] * 1.3 * DT;
      player.z += ax[1] * 1.3 * DT;
      sq.update(DT, { player, threats: [] });
      sq.settle(DT);
      closest = Math.min(closest, Math.hypot(m.pos.x - player.x, m.pos.z - player.z));
    }
    // They stepped off your line instead of standing there to be walked into.
    expect(closest).toBeGreaterThan(0.6);
  });

  it('a blow that stuns a Strider mid-strike saves the one it was striking at', () => {
    const env = setup();
    const pathfinder = new Pathfinder(env.grid.tall, { windowTiles: 96 });
    const sb = new StriderBrain(0, { grid: env.grid, collision: env.collision, bus: env.bus, pathfinder, budget: { tryAcquire: () => true } });
    const hz = new Hazmats({
      scene: new THREE.Scene(), materials: /** @type {any} */ ({ patch() {} }), grid: env.grid, collision: env.collision,
      bus: env.bus, budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }),
      striders: /** @type {any} */ ({ units: [{ brain: sb, rig: { jolt() {} } }] }),
    });
    hz.reset();
    const sq = hz.squads[0];
    hz._spawnTeam(sq, env.spots, 0);
    const victim = sq.members[1];
    sb.spawnAt(victim.pos.x + 0.3, victim.pos.z, 0);
    const player = new THREE.Vector3(victim.pos.x + 50, 0, victim.pos.z);
    const ctx = { player, camera: new THREE.PerspectiveCamera(), canSee: () => false };
    hz.update(DT, ctx);
    expect(sb.attackT).toBeGreaterThan(0);
    // Someone lands a blow before the claws come down.
    sb.takeHit(sq.members[0].pos.x, sq.members[0].pos.z);
    for (let i = 0; i < CONFIG.striders.attackHitSeconds / DT + 2; i++) hz.update(DT, ctx);
    expect(victim.alive).toBe(true);
    expect(victim.hp).toBe(H.hp);
  });

  it('answer another team’s call: they run to it, then stop there and look round', () => {
    const env = setup();
    const { sq } = team(env);
    const player = new THREE.Vector3(env.spots[0].x + 400, 0, env.spots[0].z + 400);
    const L = sq.lead;
    const tx = L.pos.x;
    const tz = L.pos.z;
    // Somewhere they can get to: where the leader stands after a little patrolling.
    for (let i = 0; i < 12 / DT; i++) {
      sq.update(DT, { player, threats: [] });
      sq.settle(DT);
    }
    sq._setState(HZ.PATROL);
    expect(sq.free).toBe(true);
    sq.respond(tx, tz);
    let ran = false;
    let halted = false;
    for (let i = 0; i < 40 / DT && !halted; i++) {
      sq.update(DT, { player, threats: [] });
      sq.settle(DT);
      if (L.speed > 2.4) ran = true;
      if (sq.state === HZ.HALT) halted = true;
    }
    expect(ran).toBe(true);
    expect(halted).toBe(true);
    expect(Math.hypot(L.pos.x - tx, L.pos.z - tz)).toBeLessThan(5);
  });

  it('a Strider that gets close swings at them: a hit wounds, another kills, and the rest react', () => {
    const env = setup();
    const scene = new THREE.Scene();
    const pathfinder = new Pathfinder(env.grid.tall, { windowTiles: 96 });
    const sb = new StriderBrain(0, { grid: env.grid, collision: env.collision, bus: env.bus, pathfinder, budget: { tryAcquire: () => true } });
    const striders = { units: [{ brain: sb, rig: { jolt() {} } }] };
    const hz = new Hazmats({
      scene, materials: /** @type {any} */ ({ patch() {} }), grid: env.grid, collision: env.collision,
      bus: env.bus, budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }), striders: /** @type {any} */ (striders),
    });
    hz.reset();
    const sq = hz.squads[0];
    hz._spawnTeam(sq, env.spots, 0);
    const victim = sq.members[1];
    sb.spawnAt(victim.pos.x + 0.3, victim.pos.z, 0);
    // Near enough that the team isn't tidied away as out of range.
    const player = new THREE.Vector3(victim.pos.x + 50, 0, victim.pos.z);
    const camera = new THREE.PerspectiveCamera();
    // It swings: a claw comes down a moment later. A hit wounds; it takes more than one.
    hz.update(DT, { player, camera, canSee: () => false });
    expect(sb.attackT).toBeGreaterThan(0);
    expect(victim.alive).toBe(true);
    const ctx = { player, camera, canSee: () => false };
    // Swings until one lands (the odds are good against someone standing still).
    for (let i = 0; i < 6 / DT && !victim.hurt; i++) {
      hz.update(DT, ctx);
      sb.attackT = Math.max(0, sb.attackT - DT);
    }
    // Hit once: hurt, knocked back, still alive; the team knows what it is now.
    expect(victim.hurt).toBe(true);
    expect(victim.alive).toBe(true);
    expect(victim.hp).toBe(H.hp - 1);
    expect(sq.threatKind).toBe('strider');
    // Hurt, alone (the others' blows would break its swings off) and still within reach: the
    // next claw that lands kills them. (The brain isn't run here: its stun is cleared by hand.)
    const others = sq.members.filter((o) => o !== victim);
    sq.members = [victim];
    for (let i = 0; i < 8 / DT && victim.alive; i++) {
      sb.stun = 0;
      victim.pos.set(sb.pos.x + 0.9, victim.pos.y, sb.pos.z);
      hz.update(DT, ctx);
      sb.attackT = Math.max(0, sb.attackT - DT);
    }
    expect(victim.alive).toBe(false);
    expect(sq.losses).toBe(1);
    sq.members = [...others, victim];
    expect(sq.aliveCount).toBe(2);
    expect([HZ.ALERT, HZ.FIGHT, HZ.FLEE]).toContain(sq.state);
    expect(sq.threatKind).toBe('strider');
  });

  it('lose parts to a Strider: the arm comes off with the gun in it, falls, and a respawn is whole', () => {
    const scene = new THREE.Scene();
    const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), 7, { weapon: 'pistol', tool: '', leader: false });
    rig.dropParent = scene;
    rig.floorAt = () => 0;
    rig.blocked = () => false;
    const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: false, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false, whole: false };
    rig.update(DT, st, true);
    const hand = rig.weaponItem.parent;
    expect(rig.sever('armR', 1, 0)).not.toBeNull();
    expect(rig.sever('armR', 1, 0)).toBeNull();
    const arm = scene.children.find((c) => c.children.some((k) => k.geometry && k.geometry.getAttribute('position').count > 30));
    expect(arm).toBeTruthy();
    expect(rig.weaponItem.parent).not.toBe(hand);
    rig.sever('head', -1, 0);
    for (let i = 0; i < 4 / DT; i++) rig.update(DT, st, true);
    // Flung clear, and lying on the floor.
    expect(arm.position.x).toBeGreaterThan(0.5);
    expect(arm.position.y).toBeLessThan(0.3);
    // Someone new in the body: every part back where it was.
    st.whole = true;
    rig.update(DT, st, true);
    expect(arm.parent).toBeNull();
    expect(rig.weaponItem.parent).toBe(hand);
    expect(rig.bones.every((b) => b.scale.x === 1)).toBe(true);
  });

  it('patch up their wounded once it’s quiet: someone goes to them, and the bleeding and the limp stop', () => {
    const env = setup();
    const { sq, events } = team(env);
    const p = sq.members[2];
    p.hurt = true;
    p.hp = H.hp - 1;
    p._fresh = false;
    const ctx = { player: new THREE.Vector3(1e4, 0, 1e4), threats: [] };
    let medic = null;
    for (let i = 0; i < 40 / DT && p.hurt; i++) {
      sq.update(DT, ctx);
      sq.settle(DT);
      for (const m of sq.members) if (m !== p && m.errand && m.action === 'repair') medic = m;
    }
    expect(p.hurt).toBe(false);
    expect(p.hp).toBe(H.hp);
    expect(medic).toBeTruthy();
    expect(Math.hypot(medic.pos.x - p.pos.x, medic.pos.z - p.pos.z)).toBeLessThan(1.5);
    expect(events).toContain('aid');
    // And the team goes on its way.
    for (let i = 0; i < 20 / DT && sq.state !== HZ.PATROL; i++) sq.update(DT, ctx);
    expect(sq.state).toBe(HZ.PATROL);
  });

  it('can be too frightened to stay: in a fight, the one who’s terrified breaks and runs, then comes back', () => {
    const env = setup();
    const { sq, events } = team(env);
    const L = sq.members[0];
    const threat = { kind: /** @type {'strider'} */ ('strider'), id: 0, x: L.pos.x + 1.2, y: 0, z: L.pos.z, frozen: false, ref: null };
    sq.threatKind = 'strider';
    sq.threatId = 0;
    sq.threatX = threat.x;
    sq.threatZ = threat.z;
    sq.unseen = 0;
    sq._startFight();
    const scared = sq.members[1];
    scared.fear = 1;
    scared.nerve = 1.4;
    const ctx = { player: new THREE.Vector3(1e4, 0, 1e4), threats: [threat] };
    let bolted = false;
    let far = 0;
    for (let i = 0; i < 8 / DT && sq.state === HZ.FIGHT; i++) {
      sq.update(DT, ctx);
      sq.settle(DT);
      if (scared._boltT > 0) bolted = true;
      far = Math.max(far, Math.hypot(scared.pos.x - threat.x, scared.pos.z - threat.z));
    }
    expect(bolted).toBe(true);
    expect(far).toBeGreaterThan(5);
    expect(events).toContain('panic');
    // The steady ones are still in it.
    expect(sq.members.filter((m) => m !== scared && m._boltT > 0)).toHaveLength(0);
  });

  it('take a gun off the dead: once it’s quiet, the nearest without one kneels by the body and takes it', () => {
    const env = setup();
    const pathfinder = new Pathfinder(env.grid.tall, { windowTiles: 96 });
    const members = [0, 1, 2].map((i) => new HazmatMember(i, { grid: env.grid, collision: env.collision, pathfinder, budget: { tryAcquire: () => true } }));
    const taken = [];
    const sq = new HazmatSquad(0, members, {
      grid: env.grid,
      hooks: { hit() {}, sound() {}, noise() {}, log() {}, takeGun: (m, body) => taken.push([m, body]) },
    });
    members[0].setGear('pistol');
    members[1].setGear('pipe');
    members[2].setGear('axe');
    sq.spawn(env.spots, 0);
    const body = members[0];
    body.alive = false;
    body.deathT = 5;
    const ctx = { player: new THREE.Vector3(1e4, 0, 1e4), threats: [] };
    for (let i = 0; i < 30 / DT && !taken.length; i++) {
      sq.update(DT, ctx);
      sq.settle(DT);
    }
    expect(taken).toHaveLength(1);
    const [taker] = taken[0];
    expect(taker.gun).toBe('pistol');
    expect(taker.armed).toBe(true);
    expect(body._gunTaken).toBe(true);
    expect(Math.hypot(taker.pos.x - body.pos.x, taker.pos.z - body.pos.z)).toBeLessThan(1.3);
    // Only the one gun.
    for (let i = 0; i < 10 / DT; i++) sq.update(DT, ctx);
    expect(taken).toHaveLength(1);
  });

  it('move smoothly: the body eases toward the simulation, snaps on a teleport, steps round when turning, and flinches at a blow', () => {
    const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), 21, { weapon: 'pipe', tool: '', leader: false });
    const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: false, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false, flinch: 0 };
    rig.update(DT, st, true);
    // The simulation steps 1 m at once: what is drawn eases there over a few frames, never overshooting.
    st.x = 1;
    rig.update(DT, st, true);
    const first = rig.root.position.x;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    let prev = first;
    for (let i = 0; i < 30; i++) {
      rig.update(DT, st, true);
      expect(rig.root.position.x).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(rig.root.position.x).toBeLessThanOrEqual(1 + 1e-9);
      prev = rig.root.position.x;
    }
    expect(prev).toBeGreaterThan(0.99);
    // A teleport (6 m) just snaps.
    st.x = 7;
    rig.update(DT, st, true);
    expect(rig.root.position.x).toBe(7);
    // Turning on the spot: the phase (the feet) advances although nobody's moving.
    const ph = rig.phase;
    for (let i = 0; i < 40; i++) {
      st.yaw += 0.09;
      rig.update(DT, st, true);
    }
    expect(rig._turn).toBeGreaterThan(0.3);
    expect(Math.abs(rig.phase - ph)).toBeGreaterThan(0.05);
    // Standing still turns nothing.
    for (let i = 0; i < 60; i++) rig.update(DT, st, true);
    expect(rig._turn).toBeLessThan(0.05);
    // A blow: the back arches at once, then it dies away.
    const spine = () => rig.bones[5 - 3].rotation.x;
    const rest = spine();
    st.flinch = 1;
    rig.update(DT, st, true);
    const hit = spine();
    st.flinch = 0;
    for (let i = 0; i < 40; i++) rig.update(DT, st, true);
    expect(hit - rest).toBeGreaterThan(0.2);
    expect(Math.abs(spine() - rest)).toBeLessThan(0.05);
    // Jerky input never breaks it.
    for (let i = 0; i < 200; i++) {
      st.x += (Math.random() - 0.5) * 3;
      st.z += (Math.random() - 0.5) * 3;
      st.yaw = Math.random() * 12 - 6;
      st.speed = Math.random() * 6;
      st.swing = i % 7 === 0 ? Math.random() : -1;
      rig.update(DT, st, true);
    }
    for (const b of rig.bones) expect(Number.isFinite(b.rotation.x + b.position.y)).toBe(true);
    expect(Number.isFinite(rig.root.position.x)).toBe(true);
  });

  it('go down limp: every way of dying ends lying flat, nothing sticking up, and not through a wall', () => {
    for (const style of ['back', 'spin', 'thrown', 'front', 'knees', 'side', 'slump']) {
      const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), 11, { weapon: 'pipe', tool: '', leader: false });
      rig.dropParent = new THREE.Scene();
      rig.floorAt = () => 0;
      // A wall a metre behind them (they face −Z, so "back" is +Z).
      rig.blocked = (x, z) => z > 1;
      let fell = 0;
      rig.onFall = () => fell++;
      const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: false, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false, deathStyle: style, deathForce: 1.5 };
      rig.update(DT, st, true);
      st.dead = true;
      for (let i = 0; i < 6 / DT; i++) {
        st.deathT += DT;
        rig.update(DT, st, true);
      }
      const P = rig._rag.p;
      let top = 0;
      let back = -9;
      for (let i = 0; i < 16; i++) {
        top = Math.max(top, P[i * 3 + 1]);
        back = Math.max(back, P[i * 3 + 2]);
      }
      expect(rig._rag.asleep, style).toBe(true);
      expect(fell, style).toBe(1);
      expect(top, style).toBeLessThan(0.45);
      expect(back, style).toBeLessThan(1.05);
    }
  });
});
