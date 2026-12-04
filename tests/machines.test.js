import { describe, expect, it } from 'vitest';
import { CHUNK_TILES, TILE } from '../src/config.js';
import { EventBus } from '../src/core/EventBus.js';
import { FURN } from '../src/world/ChunkData.js';
import { Machines } from '../src/world/Machines.js';
import { Hazmats } from '../src/entity/Hazmats.js';
import { Corpses } from '../src/entity/Corpses.js';
import { PlayerGun } from '../src/player/PlayerGun.js';
import * as THREE from 'three';
import { BONE, HazmatRig, hazmatMaterials } from '../src/entity/Hazmat.js';
import { Wounds } from '../src/player/Wounds.js';

/** One chunk of furniture, standing in for the base. */
function fixture(types, at = null, world = null) {
  const c = {
    furnCount: types.length,
    furnType: Uint8Array.from(types),
    furnX: Float32Array.from(types.map((_, i) => (at ? at[i][0] * TILE + 1 : 3 + i * 2))),
    furnZ: Float32Array.from(types.map((_, i) => (at ? at[i][1] * TILE + 1 : 4))),
    furnY: new Float32Array(types.length),
    furnRot: new Float32Array(types.length),
  };
  const empty = { furnCount: 0 };
  const grid = { originX: 0, originZ: 0, chunk: (cx, cz) => (cx === 0 && cz === 0 ? c : world ? empty : null) };
  const dims = new Map();
  const lighting = {
    dimArea: (x0, z0, x1, z1, level, key = 'area') => dims.set(key, level),
    restoreArea: (key = 'area') => dims.delete(key),
  };
  const bus = new EventBus();
  const sounds = [];
  const noises = [];
  bus.on('machine:sound', (e) => sounds.push(e.kind));
  bus.on('noise', (e) => noises.push(e.radius));
  const M = new Machines({ grid: /** @type {any} */ (grid), lighting, bus });
  M.setWorld({ base: world || { x0: 0, z0: 0, x1: CHUNK_TILES, z1: CHUNK_TILES } });
  M.update(1);
  return { M, dims, sounds, noises };
}
const ctx = { gun: true, keyHint: () => '', mapHint: () => 'map' };

describe('machines', () => {
  it('are found by type in the base, and only what can be used', () => {
    const { M } = fixture([FURN.GENERATOR, FURN.VENDING, FURN.FLOOR_TILES, FURN.LOCKERS, FURN.WALL_CABINET]);
    expect(M.list.map((m) => m.kind)).toEqual(['generator', 'vending', 'firstaid']);
  });

  it('the generator: cutting it darkens the base, starting it is loud, and the crew can start it', () => {
    const { M, dims, noises } = fixture([FURN.GENERATOR]);
    const g = M.list[0];
    M.use(g, ctx);
    expect(M.power).toBe(false);
    expect(dims.get('power')).toBeLessThan(0.2);
    expect(M.trouble).toBe(g);
    // The crew set off for it and start it up: that's loud.
    M.npcUse(g);
    expect(M.power).toBe(true);
    expect(dims.has('power')).toBe(false);
    expect(Math.max(...noises)).toBeGreaterThan(30);
    expect(M.trouble).toBe(null);
  });

  it('a breaker darkens the lights round it for a while, and resets itself', () => {
    const { M, dims } = fixture([FURN.ELEC_CABINET]);
    const b = M.list[0];
    M.use(b, ctx);
    expect(b.cut).toBeGreaterThan(0);
    expect(dims.size).toBe(1);
    expect(M.trouble).toBe(b);
    for (let i = 0; i < 80; i++) M.update(1);
    expect(dims.size).toBe(0);
    expect(b.cut).toBe(0);
  });

  it('a vending machine has cans, sometimes jams (and a kick is loud), and runs out', () => {
    const { M, noises } = fixture([FURN.VENDING]);
    const v = M.list[0];
    v.jam = true;
    const start = v.left;
    const r = M.use(v, ctx);
    expect(r.text).toContain('jams');
    expect(Math.max(...noises)).toBeGreaterThanOrEqual(14);
    expect(v.jam).toBe(false);
    while (v.left > 0) M.use(v, ctx);
    expect(M.use(v, ctx).give).toBeUndefined();
    expect(M.label(v, 'E')).toContain('EMPTY');
    expect(start).toBeGreaterThan(2);
  });

  it('a cabinet or crate is searched once, and a first-aid cabinet holds bandages', () => {
    const { M } = fixture([FURN.CABINET, FURN.WALL_CABINET]);
    const [s, f] = M.list;
    M.use(s, ctx);
    expect(s.done).toBe(true);
    expect(M.near({ x: M.lx(s), y: 0, z: M.lz(s) }, { x: 0, z: -1 })).not.toBe(s);
    let bandages = 0;
    for (let i = 0; i < 4; i++) bandages += (M.use(f, ctx).give || {}).bandage || 0;
    expect(bandages).toBeGreaterThan(0);
    expect(bandages).toBeLessThanOrEqual(2);
  });

  it('is reachable from where someone stands to use it, and busy ones are skipped for chores', () => {
    const { M } = fixture([FURN.COOLER, FURN.COOLER]);
    const [a, b] = M.list;
    const sp = M.spot(a);
    expect(M.near({ x: sp.x, y: 0, z: sp.z }, { x: -(M.lx(a) - sp.x), z: -(M.lz(a) - sp.z) })).toBe(a);
    a.busy = 10;
    expect(M.nearest(['cooler'], sp.x, sp.z)).toBe(b);
    void TILE;
  });
});

describe('a bandage', () => {
  it('takes a wound away', () => {
    const w = new Wounds({ bus: /** @type {any} */ (new EventBus()) });
    w.hit();
    expect(w.hurt).toBe(true);
    w.heal();
    expect(w.hurt).toBe(false);
    w.heal();
    expect(w.hits).toBe(0);
  });
});

describe('what the hazmats do with them', () => {
  const member = (x, z) => ({ alive: true, errand: null, hurt: false, carry: null, mad: false, offscreen: false, scientist: false, pos: { x, z } });

  it('the crew see to a dead generator and a tripped breaker', () => {
    const { M } = fixture([FURN.GENERATOR, FURN.ELEC_CABINET]);
    const [gen, br] = M.list;
    const said = [];
    const self = { machines: M, staff: {}, crew: {}, say: (m, t) => said.push(t), _cleanUp: () => false, _fieldStudy: () => false };
    const crew = { isCrew: true, members: [member(30, 30), member(5, 5)], rng: { next: () => 0.5 } };
    M.use(gen, ctx);
    expect(Hazmats.prototype.chore.call(self, crew)).toBe(true);
    // The nearer one goes, to the generator's spot, and works it.
    const who = crew.members.find((m) => m.errand);
    expect(who).toBe(crew.members[1]);
    expect(who.errand.act).toBe('repair');
    expect(said[0]).toContain('generator');
    who.errand.done();
    expect(M.power).toBe(true);
    // A breaker next.
    M.use(br, ctx);
    who.errand = null;
    expect(Hazmats.prototype.chore.call(self, crew)).toBe(true);
    crew.members.find((m) => m.errand).errand.done();
    expect(br.cut).toBe(0);
  });

  it('a hurt one with no one to help walks to a first-aid cabinet, and is patched up there', () => {
    const { M } = fixture([FURN.WALL_CABINET]);
    const cab = M.list[0];
    const self = { machines: M };
    const p = member(2, 2);
    p.hurt = true;
    let healed = false;
    expect(Hazmats.prototype.firstAidFor.call(self, p, () => { healed = true; })).toBe(true);
    const before = cab.left;
    const sp = M.spot(cab);
    expect(p.errand.x).toBeCloseTo(sp.x);
    p.errand.done();
    expect(healed).toBe(true);
    expect(cab.left).toBe(before - 1);
    // None left: they do it themselves where they are.
    cab.left = 0;
    p.errand = null;
    expect(Hazmats.prototype.firstAidFor.call(self, p, () => {})).toBe(false);
  });

  it('a free hazmat picks up a torn-off part that has come to rest, carries it to where the dead are laid, and puts it down there: it does not vanish', () => {
    const scene = { children: [] };
    const obj = { position: { x: 10, z: 0 }, userData: { lift: 0.1 }, parent: scene, removeFromParent() { this.parent = null; }, rotation: { set() {} }, visible: true };
    const held = [];
    const laid = [];
    const rig = {
      releaseDrop() {},
      holdPart: (o) => { o.parent = 'hand'; held.push(o); },
      dropPart: (o, x, y, z) => { o.parent = scene; o.position.x = x; o.position.z = z; laid.push(o); },
    };
    const said = [];
    const self = {
      time: 20, looseParts: [{ obj, rig: { releaseDrop() {} }, t: 18, claimed: false }], keptParts: [], rigs: [rig, rig],
      say: (m, t) => said.push(t), bus: { emit() {} }, _soundAt() {}, sound() {}, stain() {},
      rng: { range: (x) => x },
      grid: { floorAt: () => 0 },
      collision: { overlaps: () => false },
      morgue: () => ({ x: 40, z: 0 }),
    };
    self._partHome = Hazmats.prototype._partHome;
    self._layPart = Hazmats.prototype._layPart;
    const idle = (m) => m.alive && !m.errand;
    const a1 = { ...member(0, 0), index: 0 };
    const b1 = { ...member(1, 0), scientist: true, index: 1 };
    const sq = { members: [b1, a1] };
    // Still flying (2 s ago): nothing yet.
    expect(Hazmats.prototype._cleanUp.call(self, sq, idle)).toBe(false);
    self.time = 30;
    expect(Hazmats.prototype._cleanUp.call(self, sq, idle)).toBe(true);
    // The scientist is nearer but doesn't; the other goes.
    expect(a1.errand).toBeTruthy();
    expect(b1.errand).toBe(null);
    a1.errand.done();
    // Now it is in their arms, and they set off for the morgue.
    expect(held).toEqual([obj]);
    expect(a1._holding).toBe(obj);
    expect(obj.parent).toBe('hand');
    expect(Math.abs(a1.errand.x - 40)).toBeLessThan(2);
    // Put down there: it is still in the world, kept, and they are empty-handed.
    a1.errand.done();
    expect(a1._holding).toBe(null);
    expect(laid).toEqual([obj]);
    expect(obj.parent).toBe(scene);
    expect(self.keptParts).toEqual([obj]);
    expect(said.length).toBe(1);
    // If they are stopped on the way, it's set down where they are (not lost).
    self.looseParts = [{ obj: { ...obj, position: { x: 10, z: 0 }, parent: scene }, t: 0, claimed: false }];
    a1.errand = null;
    expect(Hazmats.prototype._cleanUp.call(self, sq, idle)).toBe(true);
    a1.errand.done();
    a1.errand.abort();
    expect(a1._holding).toBe(null);
    expect(self.keptParts.length).toBe(2);
  });

  it('a patrol that finds a dead Strider sets a guard and sends someone to look it over, once', () => {
    const member = (x, z) => ({ alive: true, errand: null, hurt: false, carry: null, mad: false, offscreen: false, scientist: false, pos: { x, z } });
    const b = { active: true, state: 'DEAD', stateTime: 6, pos: { x: 5, z: 0 } };
    const u = { brain: b, studied: false };
    const said = [];
    const self = { striders: { units: [u] }, staff: {}, crew: {}, say: (m, t) => said.push(t), sound() {}, stain() {}, bus: { emit() {} } };
    const gunner = { ...member(0, 0), gun: 'pistol' };
    const other = { ...member(1, 0), tool: 'camera' };
    const sq = { members: [gunner, other], lead: gunner };
    const idle = (m) => m.alive && !m.errand;
    expect(Hazmats.prototype._fieldStudy.call(self, sq, idle)).toBe(true);
    expect(u.studied).toBe(true);
    expect(gunner.errand.act).toBe('cover');
    expect(other.errand.act).toBe('inspect');
    // Once at it, then the camera, then a last look; then the guard is released and it's done.
    other.errand.done();
    expect(other.errand.act).toBe('photo');
    other.errand.done();
    other.errand.done();
    expect(u.studied).toBe(false);
    expect(u.studyDone).toBe(true);
    expect(gunner.errand.check()).toBe(false);
    // Not again for the same one, and never for one that's still alive.
    b.state = 'ROAM';
    u.studyDone = false;
    expect(Hazmats.prototype._fieldStudy.call(self, sq, idle)).toBe(false);
  });
});

describe('the medical bay', () => {
  it('knows its own beds and cabinets (a cot elsewhere is just a cot), and heals whoever lies down', () => {
    // The building is the first chunk, with a medical room at tiles 4..12 x 6..14; the base is elsewhere.
    const world = { x0: 16, z0: 16, x1: 32, z1: 32, facility: { x0: 0, z0: 0, x1: 16, z1: 16, plan: { rooms: [{ kind: 'medical', x0: 4, z0: 6, x1: 12, z1: 14 }, { kind: 'lab', x0: 0, z0: 0, x1: 3, z1: 5 }] } } };
    const { M } = fixture([FURN.COT, FURN.COT, FURN.WALL_CABINET, FURN.WALL_CABINET], [[7, 10], [1, 3], [8, 12], [1, 2]], world);
    expect(M.list.map((m) => m.kind + (m.med ? '*' : ''))).toEqual(['bed*', 'firstaid*', 'firstaid']);
    const [bed, cab, plain] = M.list;
    expect(cab.left).toBeGreaterThan(plain.left);
    expect(M.use(bed, { ...ctx, hurt: true }).give.heal).toBe(1);
    expect(M.use(bed, { ...ctx, hurt: false }).give.heal).toBeUndefined();
  });

  it('a hurt one is given a free bed: to its foot, then lying on it; the bed is theirs till they are done', () => {
    const world = { x0: 16, z0: 16, x1: 32, z1: 32, facility: { x0: 0, z0: 0, x1: 16, z1: 16, plan: { rooms: [{ kind: 'medical', x0: 4, z0: 6, x1: 12, z1: 14 }] } } };
    const { M } = fixture([FURN.COT, FURN.COT], [[7, 10], [9, 10]], world);
    const p = { pos: { x: M.lx(M.list[0]), y: 0, z: M.lz(M.list[0]) - 8 }, yaw: 1, _lie: 0 };
    const self = { machines: M, grid: { floorAt: () => 0 } };
    const bed = Hazmats.prototype.bedFor.call(self, p);
    expect(bed).toBeTruthy();
    const err = bed.errand({ dur: 5 });
    expect(err.act).toBe('lie');
    expect(err.z).toBeLessThan(bed.centre.z);
    err.start();
    expect(p._lie).toBe(1);
    expect(p.yaw).toBe(0);
    // The next hurt one gets the other bed; with none left, none.
    const p2 = { pos: { x: p.pos.x, y: 0, z: p.pos.z }, _lie: 0 };
    expect(Hazmats.prototype.bedFor.call(self, p2).centre.x).not.toBe(bed.centre.x);
    expect(Hazmats.prototype.bedFor.call(self, { pos: { x: 0, y: 0, z: 0 } })).toBe(null);
    err.abort();
    expect(p._lie).toBe(0);
  });
});

describe('torn in two', () => {
  const rigOf = (seed) => {
    const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), seed, { weapon: 'pipe', tool: '', leader: false });
    rig.dropParent = new THREE.Scene();
    rig.floorAt = () => 0;
    rig.blocked = () => false;
    return rig;
  };

  it('the upper body comes away with the head, arms and what is in the hands; the hips and legs stay', () => {
    const rig = rigOf(3);
    const at = rig.sever('waist', 1, 0);
    expect(at).toBeTruthy();
    const part = rig._severed.get('waist');
    expect(part.parent).toBe(rig.dropParent);
    // The body's upper bones are folded away; the hips and legs are not.
    expect(rig.bones[BONE.SPINE].scale.x).toBeLessThan(0.01);
    expect(rig.bones[BONE.HIPS].scale.x).toBe(1);
    expect(rig.bones[BONE.THIGH_L].scale.x).toBe(1);
    // A wide raw end where it was torn.
    expect(rig._stumps.get('waist').visible).toBe(true);
    // What was in the hands came out of them (flying loose), it is not stuck in the torn-off piece.
    expect(rig.torchItem.parent).toBe(rig.dropParent);
    expect(rig.weaponItem.parent).toBe(rig.dropParent);
    expect(rig._drops.some((d) => d.obj === rig.weaponItem)).toBe(true);
    // Nothing that has already gone can go twice, and the head that's in the torso can't come off after it.
    expect(rig.sever('waist', 1, 0)).toBe(null);
    expect(rig.sever('head', 1, 0)).toBe(null);
    expect(rig.sever('armL', 1, 0)).toBe(null);
    // A leg still can.
    expect(rig.sever('legL', 1, 0)).toBeTruthy();
    // Whole again for whoever uses the body next.
    rig.resetBody();
    expect(rig.bones[BONE.SPINE].scale.x).toBe(1);
    expect(rig._stumps.get('waist').visible).toBe(false);
  });

  it('a head torn off first is not in the torso that follows', () => {
    const rig = rigOf(4);
    rig.sever('head', 1, 0);
    rig.sever('waist', 1, 0);
    const head = rig._severed.get('head');
    const torso = rig._severed.get('waist');
    const tris = (p) => p.children.reduce((n, c) => n + (c.geometry && c.geometry.getAttribute('position') ? c.geometry.getAttribute('position').count : 0), 0);
    const whole = rigOf(4);
    whole.sever('waist', 1, 0);
    expect(tris(torso)).toBeLessThan(tris(whole._severed.get('waist')));
    expect(head).toBeTruthy();
  });
});

describe('what the dead are holding', () => {
  it('a gun in a torn-off arm comes out of the hand and flies loose, not stuck in the arm', () => {
    const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), 8, { weapon: 'pistol', tool: '', leader: false });
    rig.dropParent = new THREE.Scene();
    rig.floorAt = () => 0;
    rig.blocked = () => false;
    rig.sever('armR', 1, 0);
    const arm = rig._severed.get('armR');
    expect(rig.weaponItem.parent).toBe(rig.dropParent);
    expect(rig.weaponItem.parent).not.toBe(arm);
    expect(arm.children.includes(rig.weaponItem)).toBe(false);
    // The torch is in the other hand: still there.
    expect(rig.torchItem.parent.isBone).toBe(true);
  });

  it('a gun drops when its owner is killed, in the hand or slung on the hip while they worked with a tool', () => {
    for (const slung of [false, true]) {
      const rig = new HazmatRig(hazmatMaterials(/** @type {any} */ ({ patch() {} })), 8, { weapon: 'pistol', tool: 'clipboard', leader: false });
      rig.dropParent = new THREE.Scene();
      rig.floorAt = () => 0;
      rig.blocked = () => false;
      if (slung) rig._setToolOut(true);
      expect(rig.weaponItem.parent.isBone).toBe(true);
      expect(rig._holstered).toBe(slung);
      const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: true, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false, deathStyle: 'back', whole: false };
      for (let i = 0; i < 3 / (1 / 30); i++) {
        st.deathT += 1 / 30;
        rig.update(1 / 30, st, true);
      }
      // On the floor, no longer on the body.
      expect(rig.weaponItem.parent).toBe(rig.dropParent);
      expect(rig.weaponItem.position.y).toBeLessThan(0.3);
    }
  });

  it('a gun a teammate takes off a corpse is gone from it (the loot and the one lying there), and only that corpse', () => {
    const near = { x: 5, z: 5, loot: { name: 'Hale', gun: 'pistol' }, gunObj: { visible: true } };
    const far = { x: 50, z: 5, loot: { name: 'Hale', gun: 'pistol' }, gunObj: { visible: true } };
    const other = { x: 5, z: 6, loot: { name: 'Sato', gun: 'rifle' }, gunObj: { visible: true } };
    const self = { list: [near, far, other] };
    Corpses.prototype.takeGun.call(self, 'Hale', 5.5, 5);
    expect(near.loot.gun).toBe('');
    expect(near.gunObj.visible).toBe(false);
    expect(far.gunObj.visible).toBe(true);
    expect(other.gunObj.visible).toBe(true);
  });
});

describe('the shotgun', () => {
  const gun = () => new PlayerGun({ scene: new THREE.Scene(), mats: /** @type {any} */ (hazmatMaterials(/** @type {any} */ ({ patch() {} }))), bus: /** @type {any} */ (new EventBus()) });

  it('beats a rifle and a pistol, is not swapped for a lesser gun, holds its own shells, and pumps between shots', () => {
    const g = gun();
    g.give('pistol', 20);
    expect(g.kind).toBe('pistol');
    g.give('rifle', 30);
    expect(g.kind).toBe('rifle');
    expect(g.give('shotgun', 14)).toContain('shotgun');
    expect(g.kind).toBe('shotgun');
    // A shotgun holds six; the rest is spare.
    expect(g.mag).toBe(6);
    expect(g.spare).toBe(8);
    expect(g.label).toBe('SHOTGUN  6 · 8');
    // A rifle does not replace it; more shells add to the spare.
    expect(g.give('rifle', 30)).toContain('keep');
    expect(g.kind).toBe('shotgun');
    g.give('shotgun', 5);
    expect(g.spare).toBe(13);
    // One shot, one shell, then a pump.
    let shots = 0;
    g.onShot = () => { shots++; };
    const input = { consumePress: (a) => a === 'fire' };
    g.update(0.05, /** @type {any} */ (input), true);
    expect(shots).toBe(1);
    expect(g.mag).toBe(5);
    expect(g.cool).toBeGreaterThan(0.6);
    g.update(0.05, /** @type {any} */ (input), true);
    expect(shots).toBe(1);
  });

  it('blows apart someone hit by several pellets close up, and only wounds one hit by a pellet or two or from a long way off', () => {
    const wounded = [];
    const mk = () => ({ alive: true, hp: 3, index: 0 });
    const self = {
      rep: 0,
      wound: (m) => { m.hp -= 1; wounded.push(m); },
      _threatPool: [],
    };
    const shoot = (pellets, dist) => {
      const m = mk();
      Hazmats.prototype.playerShot.call(self, { kind: 'hazmat', m: { ...m, team: { onHurt() {} } } }, 0, 0, 'shotgun', pellets, dist);
      return wounded[wounded.length - 1];
    };
    const close = shoot(6, 3);
    expect(close._blast).toBeGreaterThan(0.5);
    expect(close.hp).toBeLessThan(0);
    const far = shoot(6, 20);
    expect(far._blast).toBeUndefined();
    expect(far.hp).toBe(1);
    const one = shoot(1, 3);
    expect(one._blast).toBeUndefined();
    expect(one.hp).toBe(2);
  });
});
