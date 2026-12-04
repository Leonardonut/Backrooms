import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CONFIG, TILE } from '../src/config.js';
import { EventBus } from '../src/core/EventBus.js';
import { Rng, seedFromString } from '../src/core/rng.js';
import { PathBudget } from '../src/entity/EntityBrain.js';
import { HazmatRig, hazmatMaterials } from '../src/entity/Hazmat.js';
import { HazmatMember, HazmatSquad } from '../src/entity/HazmatBrain.js';
import { Hazmats, teamSpots } from '../src/entity/Hazmats.js';
import { Corpses } from '../src/entity/Corpses.js';
import { Pathfinder } from '../src/entity/Pathfinding.js';
import { Collision } from '../src/world/Collision.js';
import { Lockdown } from '../src/world/Lockdown.js';
import { Strider } from '../src/entity/Strider.js';
import { Renderer } from '../src/render/Renderer.js';
import { HZ } from '../src/entity/HazmatBrain.js';
import { Blood } from '../src/entity/Blood.js';
import { Footprints } from '../src/entity/Footprints.js';
import { LobbyExit } from '../src/items/LobbyExit.js';
import { EDGE } from '../src/world/ChunkData.js';
import { Wounds } from '../src/player/Wounds.js';
import { Hiding } from '../src/player/Hiding.js';
import { Sanity } from '../src/player/Sanity.js';
import { PlayerGun } from '../src/player/PlayerGun.js';
import { makeWorld } from './helpers.js';

const H = CONFIG.hazmats;
const DT = 1 / 30;
const [SX, SZ] = CONFIG.world.spawnTile;

function around(seed = 'LEVEL0') {
  const w = makeWorld(seedFromString(seed));
  w.block(Math.floor(SX / 16) - 5, Math.floor(SZ / 16) - 5, 11);
  const collision = new Collision(w.grid);
  let spots = null;
  for (let r = 0; r < 40 && !spots; r++) {
    for (let k = 0; k < 16 && !spots; k++) spots = teamSpots(w.grid, collision, SX + Math.round(Math.cos(k * 0.4) * r), SZ + Math.round(Math.sin(k * 0.4) * r), 3);
  }
  return { w, grid: w.grid, collision, spots };
}

function squad(env, hooks = {}) {
  const pathfinder = new Pathfinder(env.grid.tall, { windowTiles: 96 });
  const members = [0, 1, 2].map((i) => new HazmatMember(i, { grid: env.grid, collision: env.collision, pathfinder, budget: { tryAcquire: () => true } }));
  const said = [];
  const sq = new HazmatSquad(0, members, {
    grid: env.grid,
    hooks: { hit() {}, sound() {}, noise() {}, log() {}, say: (m, t) => said.push(t), rep: () => 0, ...hooks },
  });
  sq.spawn(env.spots, 0);
  return { sq, said };
}

describe('the aftermath', () => {
  it('path planning is shared fairly: with two always asking, neither waits more than a frame or two', () => {
    const b = new PathBudget();
    const a = {};
    const c = {};
    let aGot = 0;
    let cGot = 0;
    let cWait = 0;
    let worst = 0;
    for (let f = 0; f < 60; f++) {
      b.newFrame();
      // a always asks first.
      if (b.tryAcquire(a)) aGot++;
      if (b.tryAcquire(c)) {
        cGot++;
        cWait = 0;
      } else worst = Math.max(worst, ++cWait);
    }
    expect(aGot).toBeGreaterThan(20);
    expect(cGot).toBeGreaterThan(20);
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('people can hurt you: one wound slows you and reddens the edges, the second kills', () => {
    const w = new Wounds({ bus: new EventBus() });
    expect(w.hit()).toBe(false);
    expect(w.hurt).toBe(true);
    expect(w.speedFactor).toBeLessThan(1);
    expect(w.overlay).toBeGreaterThan(0.5);
    let drips = 0;
    for (let i = 0; i < 10 / DT; i++) if (w.update(DT)) drips++;
    expect(drips).toBeGreaterThan(3);
    expect(w.hit()).toBe(true);
  });

  it('the gun jams now and then, clicks until it is cleared with a reload, and clearing keeps the rounds', () => {
    const gun = /** @type {any} */ (new PlayerGun({ scene: new THREE.Scene(), mats: { suit: new THREE.MeshBasicMaterial(), lens: new THREE.MeshBasicMaterial() }, bus: new EventBus() }));
    gun.give('pistol', 20);
    const sounds = [];
    gun.onSound = (k) => sounds.push(k);
    const input = { fire: false, reload: false, consumePress(a) { const v = this[a]; this[a] = false; return v; } };
    const real = Math.random;
    Math.random = () => 0; // always jams
    input.fire = true;
    gun.update(DT, input, true);
    expect(gun.jammed).toBe(true);
    const mag = gun.mag;
    // Pulling the trigger does nothing but click.
    Math.random = real;
    for (let i = 0; i < 5; i++) {
      input.fire = true;
      gun.update(0.4, input, true);
    }
    expect(gun.mag).toBe(mag);
    expect(sounds.filter((k) => k === 'dry').length).toBeGreaterThan(1);
    expect(gun.label).toContain('JAMMED');
    input.reload = true;
    gun.update(DT, input, true);
    for (let i = 0; i < 4 / DT; i++) gun.update(DT, input, true);
    expect(gun.jammed).toBe(false);
    expect(gun.mag + gun.spare).toBe(20 - 1);
  });

  it('a team far from a Strider that has not rushed creeps away quietly; close, or once it rushes, they run', () => {
    const env = around();
    const { sq } = squad(env);
    const L = sq.lead;
    const sb = { state: 'ROAM' };
    const threat = { kind: 'strider', id: 0, x: L.pos.x + 20, y: 0, z: L.pos.z, frozen: false, ref: { brain: sb } };
    sq.threat = threat;
    sq.threatKind = 'strider';
    sq.threatId = 0;
    sq.threatX = threat.x;
    sq.threatZ = threat.z;
    sq._startFlee();
    expect(sq.sneak).toBe(true);
    // Once it rushes: run.
    sb.state = 'RUSH';
    sq.update(DT, { player: new THREE.Vector3(1e4, 0, 1e4), threats: [threat] });
    expect(sq.sneak).toBe(false);
    // Too close to bother.
    const near = { ...threat, x: L.pos.x + 5, ref: { brain: { state: 'ROAM' } } };
    sq.threat = near;
    sq.threatX = near.x;
    sq._startFlee();
    expect(sq.sneak).toBe(false);
  });

  it('they steer clear of where people have died, and a mauled team falls back to the outpost', () => {
    const env = around();
    const L0 = squad(env).sq.lead;
    const danger = [{ x: L0.pos.x + 12, z: L0.pos.z, t: 0 }];
    const { sq } = squad(env, { dangers: () => danger });
    const L = sq.lead;
    let inside = 0;
    for (let i = 0; i < 60; i++) {
      sq._pickRoute(new THREE.Vector3(L.pos.x + 200, 0, L.pos.z));
      if (Math.hypot(L.targetX - danger[0].x, L.targetZ - danger[0].z) < CONFIG.hazmats.dangerRadius) inside++;
    }
    expect(inside).toBeLessThan(20);
    const { sq: s2 } = squad(env);
    s2.losses = 1;
    s2._setState('REGROUP');
    const home = { x: s2.lead.pos.x + 60, z: s2.lead.pos.z };
    for (let i = 0; i < 14 / DT && s2._respondT <= 0; i++) {
      s2.update(DT, { player: new THREE.Vector3(1e4, 0, 1e4), threats: [], home });
      s2.settle(DT);
    }
    expect(s2._respondT).toBeGreaterThan(0);
  });

  it('a recycled chunk is byte-for-byte a new one, and hiding moves with the world when it shifts', () => {
    const w = makeWorld(seedFromString('LEVEL0'));
    const a = w.chunk(SX >> 4, SZ >> 4);
    const first = { propType: a.propType.slice(), furnType: a.furnType.slice(), furnX: a.furnX.slice(), solidMinX: a.solidMinX.slice() };
    // Fill it with junk beyond what generation puts there, then generate again into the same buffers.
    a.propType.fill(7);
    a.furnType.fill(9);
    a.furnX.fill(3);
    a.solidMinX.fill(4);
    w.gen.generate(a, SX >> 4, SZ >> 4);
    expect(Array.from(a.propType)).toEqual(Array.from(first.propType));
    expect(Array.from(a.furnType)).toEqual(Array.from(first.furnType));
    expect(Array.from(a.furnX)).toEqual(Array.from(first.furnX));
    expect(Array.from(a.solidMinX)).toEqual(Array.from(first.solidMinX));
    // Hiding.
    const hiding = new Hiding({ grid: w.grid, collision: new Collision(w.grid), bus: new EventBus() });
    hiding.spot = { x: 5, z: 6 };
    hiding.backX = 1;
    hiding.backZ = 2;
    hiding.translate(10, -4);
    expect([hiding.spot.x, hiding.spot.z, hiding.backX, hiding.backZ]).toEqual([15, 2, 11, -2]);
  });

  it('the way out through the building: doors in the lobby wall, and the scientist with the keycard only hands it to someone they trust', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    const b = w.plan.base;
    w.block(Math.floor(b.facility.x0 / 16) - 1, Math.floor(b.facility.z0 / 16) - 1, 6);
    const exit = new LobbyExit({ world: /** @type {any} */ ({ origin: { x: 0, z: 0 }, grid: w.grid }), scene: new THREE.Scene() });
    exit.setWorld(w.plan);
    expect(exit.placed).toBe(true);
    // In the lobby's north wall: inside the building, with a wall edge just north of it.
    const tx = Math.floor(exit.wx / TILE);
    const tz = Math.floor((exit.wz + 0.6) / TILE);
    expect(w.grid.edge(tx, tz, 0)).toBe(EDGE.WALL);
    expect(tx).toBeGreaterThanOrEqual(b.facility.x0);
    expect(tx).toBeLessThan(b.facility.x1);
    expect(tz).toBe(b.facility.z0);
    expect(exit.update(new THREE.Vector3(exit.wx, 0, exit.wz + 1.5))).toBeLessThan(2.5);
    // The keycard.
    const bus = new EventBus();
    const hz = new Hazmats({
      scene: new THREE.Scene(), materials: /** @type {any} */ ({ patch() {} }), grid: w.grid, collision: new Collision(w.grid),
      bus, budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }), striders: /** @type {any} */ ({ units: [] }),
    });
    hz.reset();
    const gave = [];
    bus.on('player:keycard', () => gave.push(1));
    const doc = hz.staff.slots[0];
    const said = [];
    bus.on('hazmat:say', (e) => said.push(e.text));
    doc.hasKey = true;
    // A stranger: no.
    hz.keyTalk(doc);
    expect(gave).toHaveLength(0);
    expect(doc.hasKey).toBe(true);
    expect(said.at(-1)).toMatch(/do not know/);
    // Brought a team home, no blood on their hands: yes.
    hz.deeds.escorted = 1;
    hz.keyTalk(doc);
    expect(gave).toHaveLength(1);
    expect(doc.hasKey).toBe(false);
    expect(hz.keyState).toBe('taken');
    // Killed someone: never.
    doc.hasKey = true;
    hz.keyState = 'staff';
    hz.deeds.killed = 1;
    hz.keyTalk(doc);
    expect(gave).toHaveLength(1);
    expect(said.at(-1)).toMatch(/know what you did/);
  });

  it('a Strider moves smoothly: the body eases toward the simulation, shifts over its planted feet, is shoved by a blow, and a strike throws it forward', () => {
    const grid = /** @type {any} */ ({ floorAt: () => 0, raycast: (x, z, dx, dz, max) => max });
    const mat = new THREE.MeshBasicMaterial();
    const rig = new Strider(mat, mat, grid, 33);
    const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, vx: 0, vz: 0, mode: 'roam', ceil: 2.7 };
    rig.update(DT, st, true);
    // The simulation moves it 1 m: what is drawn eases there without overshooting.
    st.x = 1;
    rig.update(DT, st, true);
    expect(rig.px).toBeGreaterThan(0);
    expect(rig.px).toBeLessThan(1);
    let prev = rig.px;
    for (let i = 0; i < 30; i++) {
      rig.update(DT, st, true);
      expect(rig.px).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(rig.px).toBeLessThanOrEqual(1 + 1e-9);
      prev = rig.px;
    }
    expect(rig.px).toBeGreaterThan(0.99);
    // A teleport (well over 4 m) snaps.
    st.x = 20;
    rig.update(DT, st, true);
    expect(rig.px).toBe(20);
    // A blow shoves the body back along its facing and it settles again.
    for (let i = 0; i < 60; i++) rig.update(DT, st, true);
    const rest = rig.body.position.z;
    rig.jolt();
    rig.update(DT, st, true);
    expect(Math.abs(rig.body.position.z - rest)).toBeGreaterThan(0.05);
    for (let i = 0; i < 90; i++) rig.update(DT, st, true);
    expect(Math.abs(rig.body.position.z - rest)).toBeLessThan(0.08);
    // A strike at someone 2 m ahead: the body goes forward toward them, then comes back.
    st.x = 20;
    rig.strike(20, -2);
    let farthest = 0;
    for (let i = 0; i < 20; i++) {
      rig.update(DT, st, true);
      farthest = Math.max(farthest, rest - rig.body.position.z);
    }
    expect(farthest).toBeGreaterThan(0.15);
    for (let i = 0; i < 60; i++) rig.update(DT, st, true);
    // Jerky input never breaks it.
    for (let i = 0; i < 300; i++) {
      st.x += (Math.random() - 0.5) * 2;
      st.z += (Math.random() - 0.5) * 2;
      st.yaw = Math.random() * 12 - 6;
      st.vx = (Math.random() - 0.5) * 8;
      st.vz = (Math.random() - 0.5) * 8;
      st.speed = Math.hypot(st.vx, st.vz);
      st.mode = ['roam', 'listen', 'rush', 'feel', 'creep', 'still'][i % 6];
      rig.update(DT, st, true);
    }
    expect(Number.isFinite(rig.body.position.x + rig.body.position.y + rig.body.position.z)).toBe(true);
    expect(Number.isFinite(rig.pitch + rig.yaw)).toBe(true);
  });

  it('feet that go through blood leave prints that thin out, fade and go; the pool is wet, dry floor is not', () => {
    const scene = new THREE.Scene();
    const mats = /** @type {any} */ ({ patch() {} });
    const blood = new Blood({ scene, materials: mats, floorAt: () => 0, blocked: () => false });
    blood.pool(5, 0, 5, 2);
    for (let i = 0; i < 40; i++) blood.update(0.1);
    expect(blood.wetAt(5, 5)).toBe(true);
    expect(blood.wetAt(9, 9)).toBe(false);
    const fp = new Footprints({ scene, materials: mats });
    // Twelve steps: each leaves less on the sole than the one before.
    let sole = 1;
    for (let i = 0; i < 12; i++) {
      fp.add(5 + i * 0.6, 0, 5, 0, i % 2 === 0, sole);
      sole *= 0.87;
    }
    expect(fp.n).toBe(12);
    expect(fp.mesh.count).toBe(12);
    expect(fp.size[0]).toBeGreaterThan(fp.size[11]);
    // Left and right feet are either side of the line they walk on.
    expect(fp.x[0]).not.toBeCloseTo(fp.x[1] - 0.6, 3);
    // They move with the world, and last a good while before they go.
    fp.translate(10, 0);
    expect(fp.x[0]).toBeGreaterThan(14);
    for (let i = 0; i < 100; i++) fp.update(1);
    expect(fp.size[0]).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) fp.update(1);
    expect(fp.size[0]).toBe(0);
    // Recycled slots: more than the pool holds just overwrites the oldest.
    for (let i = 0; i < 400; i++) fp.add(0, 0, 0, 0, i % 2 === 0, 1);
    expect(fp.mesh.count).toBeLessThanOrEqual(260);
  });

  it('auto quality drops for sustained slowness, not for one stall', () => {
    const mk = () => {
      const r = Object.create(Renderer.prototype);
      r.qualitySetting = 'auto';
      r.tierName = CONFIG.quality.order[CONFIG.quality.order.length - 1];
      r._slowTime = 0;
      r.bus = { emit() {} };
      r._applied = [];
      r._applyTier = (n) => { r._applied.push(n); r.tierName = n; };
      return r;
    };
    // One 3 s frame on an otherwise smooth game: nothing.
    const a = mk();
    a.updateAutoQuality(40, 3);
    for (let i = 0; i < 60; i++) a.updateAutoQuality(16.7, 1 / 60);
    expect(a._applied).toHaveLength(0);
    // A stall, plus the smoothed frame time staying high for a moment after it: still nothing.
    const c = mk();
    c.updateAutoQuality(90, 2.5);
    for (let i = 0; i < 60; i++) c.updateAutoQuality(30, 1 / 60);
    expect(c._applied).toHaveLength(0);
    // Really slow for seconds on end: it steps down.
    const d = mk();
    for (let i = 0; i < 60 * 10 && !d._applied.length; i++) d.updateAutoQuality(33, 1 / 60);
    expect(d._applied).toHaveLength(1);
  });

  it('blame makes them wary at most and never hostile, and ignores monsters you summoned yourself', () => {
    const env = around();
    const blamed = [];
    const { sq } = squad(env, { blame: (k) => blamed.push(k) });
    const L = sq.lead;
    const player = new THREE.Vector3(L.pos.x + 12, 0, L.pos.z);
    sq._ctx = { player };
    const mk = (ref) => ({ kind: 'strider', id: 0, x: player.x + 3, y: 0, z: player.z, frozen: false, ref });
    // A monster you summoned (pinned by the debug keys): not your doing.
    sq._blamed = false;
    sq._contact(mk({ pinned: true }));
    expect(blamed).toHaveLength(0);
    // One that came in behind you: blamed, once per team.
    sq._blamed = false;
    sq._contact(mk({ pinned: false }));
    expect(blamed).toHaveLength(1);
    // And however many teams blame you, it stops short of wary-and-hostile.
    const hz = new Hazmats({
      scene: new THREE.Scene(), materials: /** @type {any} */ ({ patch() {} }), grid: env.grid, collision: env.collision,
      bus: new EventBus(), budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }), striders: /** @type {any} */ ({ units: [] }),
    });
    hz.reset();
    for (let i = 0; i < 20; i++) hz.squads[0].hooks.blame(CONFIG.hazmats.blameLead);
    expect(hz.rep).toBeLessThanOrEqual(CONFIG.hazmats.blameCap);
    expect(hz.rep).toBeLessThan(CONFIG.hazmats.repHostile);
    expect(hz.rep).toBeLessThan(CONFIG.hazmats.repWary);
  });

  it('you can talk to anyone: they turn to you, a patrol offers to take you home, and the busy, the hurt, the wary and the hostile answer accordingly', () => {
    const env = around();
    const bus = new EventBus();
    const said = [];
    bus.on('hazmat:say', (e) => said.push(e.text));
    const hz = new Hazmats({
      scene: new THREE.Scene(), materials: /** @type {any} */ ({ patch() {} }), grid: env.grid, collision: env.collision,
      bus, budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }), striders: /** @type {any} */ ({ units: [] }),
    });
    hz.reset();
    hz.respawnAt.fill(Infinity);
    const sq = hz.squads[0];
    hz._spawnTeam(sq, env.spots, 0);
    const m = sq.members[1];
    const p = new THREE.Vector3(m.pos.x + 1.6, 0, m.pos.z);
    hz._player.copy(p);
    // Found in front of you (facing them).
    expect(hz.npcNear(p, new THREE.Vector3(-1, 0, 0))).toBe(m);
    expect(hz.npcNear(p, new THREE.Vector3(1, 0, 0))).toBeNull();
    // A patrol: they offer, and the team takes you along.
    hz.talkTo(m);
    expect(said.at(-1)).toMatch(/Come with us/);
    expect(sq.escort).toBe(true);
    expect(m._talkT).toBeGreaterThan(3);
    // While they talk, the whole team stands and the talker faces you.
    const ctx = { player: p, threats: [] };
    for (let i = 0; i < 20; i++) {
      sq.update(DT, ctx);
      sq.settle(DT);
    }
    expect(m.action).toBe('talk');
    for (const o of sq.members) expect(o.speed).toBe(0);
    // Busy in a fight: not now.
    sq._setState(HZ.FIGHT);
    hz.talkTo(m);
    expect(said.at(-1)).toMatch(/Not now|Later|Not the time|Shh/);
    sq._setState(HZ.PATROL);
    // Hurt: a word about it.
    m.hurt = true;
    sq.escort = true;
    hz.talkTo(m);
    expect(said.at(-1)).toMatch(/hurt|scratch|manage|worse/i);
    m.hurt = false;
    // Wary of you: keep back. Hostile: get away.
    hz.rep = CONFIG.hazmats.repWary + 0.1;
    hz.talkTo(m);
    expect(said.at(-1)).toMatch(/Stay back|distance|closer|step/i);
    hz.rep = CONFIG.hazmats.repHostile + 0.1;
    hz.talkTo(m);
    expect(said.at(-1)).toMatch(/Get away|Stay back/);
    // Mad: they rave.
    hz.rep = 0;
    m.mad = true;
    hz.talkTo(m);
    expect(said.length).toBeGreaterThan(4);
  });

  it('the alarm is a real device: a beacon over every way in and one in the room, a pull station, and pulling it locks the base down and holds it', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    const b = w.plan.base;
    w.block(Math.floor(b.x0 / 16) - 2, Math.floor(b.z0 / 16) - 2, 6);
    const collision = new Collision(w.grid);
    const bus = new EventBus();
    const lock = new Lockdown({
      scene: new THREE.Scene(), grid: w.grid, collision, bus,
      lighting: /** @type {any} */ ({ dimArea() {}, restoreArea() {} }),
      materials: /** @type {any} */ ({ patch() {} }),
    });
    lock.setWorld(w.plan);
    const player = new THREE.Vector3(((b.x0 + b.x1) / 2) * TILE, 0, ((b.z0 + b.z1) / 2) * TILE);
    lock.update(DT, false, player);
    expect(lock.beacons.length).toBe(lock.doors.length + 1);
    expect(lock.pull).toBeTruthy();
    // On a wall, with room in front of it to stand.
    const q = lock.pull;
    expect(collision.overlaps(q.x - q.nx * 0.1, q.z - q.nz * 0.1, 0.05)).toBe(true);
    expect(collision.overlaps(q.x + q.nx * 0.5, q.z + q.nz * 0.5, 0.25)).toBe(false);
    expect(lock.pullDist(new THREE.Vector3(lock.pull.x, lock.pull.y - 1.3, lock.pull.z))).toBeLessThan(0.1);
    // Nothing's wrong: nothing happens.
    for (let i = 0; i < 5 / DT; i++) lock.update(DT, false, player);
    expect(lock.shut).toBe(0);
    // Pull it: the shutters come down, and stay down with nothing wrong.
    expect(lock.togglePull()).toBe(true);
    for (let i = 0; i < (CONFIG.base.lockdown.closeSeconds + CONFIG.base.lockdown.holdSeconds + 8) / DT; i++) lock.update(DT, false, player);
    expect(lock.shut).toBe(1);
    // The reflectors turn while it's on.
    const r0 = lock.beacons[0].refl.rotation.z;
    lock.update(DT, false, player);
    expect(lock.beacons[0].refl.rotation.z).not.toBe(r0);
    // Reset it: it lifts once it's been quiet a moment.
    expect(lock.togglePull()).toBe(false);
    for (let i = 0; i < (CONFIG.base.lockdown.closeSeconds + 10) / DT; i++) lock.update(DT, false, player);
    expect(lock.shut).toBe(0);
  });

  it('a body that is held moves at a pull speed, never snapping to the hand', () => {
    const scene = new THREE.Scene();
    const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), 8, { weapon: 'pipe', tool: '', leader: false });
    rig.dropParent = scene;
    rig.floorAt = () => 0;
    rig.blocked = () => false;
    const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: true, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false, deathStyle: 'back', whole: false };
    for (let i = 0; i < 4 / DT; i++) {
      st.deathT += DT;
      rig.update(DT, st, true);
    }
    const at = new THREE.Vector3();
    rig.bodyAt(at);
    const x0 = at.x;
    // Something far away takes hold: the chest goes toward it, not to it.
    rig.drag({ x: x0 + 8, y: 0.5, z: at.z, sx: 0, sz: 1 }, 'jaws');
    st.deathT += DT;
    rig.update(DT, st, true);
    rig.bodyAt(at);
    expect(Math.abs(at.x - x0)).toBeLessThan(0.4);
    // A second later it has been pulled along at about 5 m/s, no faster.
    for (let i = 0; i < 30; i++) {
      st.deathT += DT;
      rig.update(DT, st, true);
    }
    rig.bodyAt(at);
    expect(at.x - x0).toBeGreaterThan(1);
    expect(at.x - x0).toBeLessThan(6.5);
  });

  it('sanity: shocks knock it down at once; a nest close by and lying among the dead drain it', () => {
    const s = new Sanity(new EventBus());
    const before = s.value;
    s.shock(6);
    expect(s.value).toBe(before - 6);
    const base = { light: 1, flashlight: true, anomaly: false, entityVisible: false, striderVisible: false, god: false };
    s.reset();
    s.update(1, { ...base, nest: true });
    const nest = s.value;
    s.reset();
    s.update(1, { ...base, playDead: true });
    expect(nest).toBeLessThan(100);
    expect(s.value).toBeLessThan(100);
  });

  it('hiding: breathing is a small noise, holding your breath is silent until you run out and gasp', () => {
    const env = around();
    const bus = new EventBus();
    const noises = [];
    bus.on('noise', (e) => noises.push(e.radius));
    const hiding = new Hiding({ grid: env.grid, collision: env.collision, bus });
    const player = { position: new THREE.Vector3(env.spots[0].x, 0, env.spots[0].z), prevPosition: new THREE.Vector3(), yaw: 0, pitch: 0, anchor: null };
    hiding.enter({ x: player.position.x, z: player.position.z, kind: 'under', yaw: 0, eye: 0.42, range: 1, pitch: [-0.3, 0.2] }, /** @type {any} */ (player));
    expect(player.anchor).toBeTruthy();
    noises.length = 0;
    const input = { held: false, isDown() { return this.held; } };
    for (let i = 0; i < 6 / DT; i++) hiding.update(DT, /** @type {any} */ (input), /** @type {any} */ (player), 0);
    expect(noises.length).toBeGreaterThan(1);
    expect(Math.max(...noises)).toBeLessThanOrEqual(CONFIG.player.hiding.breathNoise);
    // Holding it: silence, then the gasp.
    noises.length = 0;
    input.held = true;
    let gasped = false;
    bus.on('player:gasp', () => { gasped = true; });
    for (let i = 0; i < (CONFIG.player.hiding.breathHold - 1) / DT; i++) hiding.update(DT, /** @type {any} */ (input), /** @type {any} */ (player), 0);
    expect(noises).toHaveLength(0);
    for (let i = 0; i < 3 / DT && !gasped; i++) hiding.update(DT, /** @type {any} */ (input), /** @type {any} */ (player), 0);
    expect(gasped).toBe(true);
    expect(Math.max(...noises)).toBe(CONFIG.player.hiding.gaspNoise);
    hiding.leave(/** @type {any} */ (player));
    expect(player.anchor).toBeNull();
  });

  it('a team takes in someone who stays close, heads for home and waits for them when they lag', () => {
    const env = around();
    const { sq, said } = squad(env);
    const L = sq.lead;
    const home = { x: L.pos.x + 80, z: L.pos.z };
    const player = new THREE.Vector3(L.pos.x + 2, 0, L.pos.z);
    const ctx = { player, threats: [], home };
    for (let i = 0; i < 6 / DT && !sq.escort; i++) {
      player.x = L.pos.x + 2;
      player.z = L.pos.z;
      sq.update(DT, ctx);
      sq.settle(DT);
    }
    expect(sq.escort).toBe(true);
    expect(said.length).toBeGreaterThan(0);
    // Then the player stands still far behind: the leader stops for them.
    player.x = L.pos.x - H.escortWait - 4;
    for (let i = 0; i < 3 / DT; i++) {
      sq.update(DT, ctx);
      sq.settle(DT);
    }
    expect(L.speed).toBe(0);
    expect(sq.escort).toBe(true);
  });

  it('the last one left, alone long enough, loses their mind: follows you, talks to you, goes for you', () => {
    const env = around();
    const hitPlayer = [];
    const { sq, said } = squad(env, { hitPlayer: (m) => hitPlayer.push(m) });
    const [a, b, c] = sq.members;
    a.alive = false;
    b.alive = false;
    const player = new THREE.Vector3(c.pos.x + 6, 0, c.pos.z);
    const ctx = { player, threats: [], home: null };
    sq._aloneT = H.madAfter + 1;
    for (let i = 0; i < 40 / DT && !sq.mad; i++) {
      sq._aloneT = H.madAfter + 1;
      sq.update(DT, ctx);
      sq.settle(DT);
    }
    expect(sq.mad).toBe(true);
    // Close to them: they come to you, whisper things, and lunge.
    for (let i = 0; i < 25 / DT && !hitPlayer.length; i++) {
      player.x = c.pos.x + 1.2;
      player.z = c.pos.z;
      sq.update(DT, ctx);
      sq.settle(DT);
    }
    expect(said.length).toBeGreaterThan(0);
    expect(hitPlayer.length).toBeGreaterThan(0);
  });

  it('the dead stay: a body frozen where it fell keeps what it carried, and can be searched', () => {
    const scene = new THREE.Scene();
    const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), 5, { weapon: 'pistol', tool: '', leader: false });
    rig.dropParent = scene;
    rig.floorAt = () => 0;
    rig.blocked = () => false;
    const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: true, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false, deathStyle: 'back', whole: false };
    for (let i = 0; i < 4 / DT; i++) {
      st.deathT += DT;
      rig.update(DT, st, true);
    }
    const corpses = new Corpses({ scene });
    const c = corpses.bake(rig, { name: 'Reyes', gun: 'pistol', ammo: 5, torch: true, radio: true, tape: { title: 'T', text: 'x', lines: 1 }, notes: null, scientist: false, searched: false }, new THREE.Vector3());
    expect(corpses.list).toHaveLength(1);
    expect(c.root.children.some((o) => /** @type {any} */ (o).isSkinnedMesh)).toBe(true);
    // The pooled body can be reused; the corpse stays.
    rig.resetBody();
    expect(scene.children.includes(c.root)).toBe(true);
    expect(corpses.near(new THREE.Vector3(c.x + 1, 0, c.z), new THREE.Vector3(-1, 0, 0))).toBe(c);
    const got = corpses.search(c, new Rng(1));
    expect(got.gun).toBe('pistol');
    expect(got.rounds).toBeGreaterThanOrEqual(5);
    expect(got.battery).toBeGreaterThan(0);
    expect(got.radio).toBe(true);
    expect(got.tape).toBeTruthy();
    expect(corpses.search(c, new Rng(1)).gun).toBe('');
  });

  it('a Strider using a dead man\'s voice on the radio: the nearest team goes to answer it', () => {
    const env = around();
    const bus = new EventBus();
    const hz = new Hazmats({
      scene: new THREE.Scene(), materials: /** @type {any} */ ({ patch() {} }), grid: env.grid, collision: env.collision,
      bus, budget: { tryAcquire: () => true }, brain: /** @type {any} */ ({ active: false }), striders: /** @type {any} */ ({ units: [] }),
    });
    hz.reset();
    hz.respawnAt.fill(Infinity);
    const sq = hz.squads[0];
    hz._spawnTeam(sq, env.spots, 0);
    const L = sq.lead;
    const player = new THREE.Vector3(L.pos.x + 50, 0, L.pos.z);
    const ctx = { player, camera: new THREE.PerspectiveCamera(), canSee: () => false };
    hz.update(DT, ctx);
    bus.emit('strider:mimic', { x: L.pos.x + 20, y: 1, z: L.pos.z, dist: 30, occluded: true, voice: 1, name: 'Reyes', open: false, kind: 'callout', index: 0 });
    for (let i = 0; i < 5; i++) hz.update(DT, ctx);
    expect(sq._respondT).toBeGreaterThan(0);
  });

  it('the outpost locks down: shutters come down over every way in, and nothing gets past', () => {
    const w = makeWorld(seedFromString('LEVEL0'), { plan: true });
    const b = w.plan.base;
    w.block(Math.floor(b.x0 / 16) - 2, Math.floor(b.z0 / 16) - 2, 6);
    const collision = new Collision(w.grid);
    const bus = new EventBus();
    const lock = new Lockdown({
      scene: new THREE.Scene(), grid: w.grid, collision, bus,
      lighting: /** @type {any} */ ({ dimArea() {}, restoreArea() {} }),
      materials: /** @type {any} */ ({ patch() {} }),
    });
    lock.setWorld(w.plan);
    const player = new THREE.Vector3(((b.x0 + b.x1) / 2) * TILE, 0, ((b.z0 + b.z1) / 2) * TILE);
    lock.update(DT, false, player);
    expect(lock.doors.length).toBeGreaterThan(0);
    // Before: every way in is open.
    for (const d of lock.doors) expect(collision.overlaps(d.x, d.z, 0.2)).toBe(false);
    let klaxons = 0;
    bus.on('lockdown:klaxon', () => klaxons++);
    for (let i = 0; i < (CONFIG.base.lockdown.closeSeconds + 1) / DT; i++) lock.update(DT, true, player);
    expect(lock.shut).toBe(1);
    expect(klaxons).toBeGreaterThan(1);
    for (const d of lock.doors) expect(collision.overlaps(d.x, d.z, 0.2)).toBe(true);
    // Quiet long enough: back up.
    for (let i = 0; i < (CONFIG.base.lockdown.holdSeconds + CONFIG.base.lockdown.closeSeconds + 2) / DT; i++) lock.update(DT, false, player);
    expect(lock.shut).toBe(0);
    for (const d of lock.doors) expect(collision.overlaps(d.x, d.z, 0.2)).toBe(false);
  });
});

