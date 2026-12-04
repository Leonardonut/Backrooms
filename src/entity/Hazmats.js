import * as THREE from 'three';
import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { Rng } from '../core/rng.js';
import { EDGE, FURN, TILE_FLAG, ZONE, inRealWorld } from '../world/ChunkData.js';
import { baseTemplate, wallSlide } from '../world/BaseTemplate.js';
import { Blood } from './Blood.js';
import { Gadgets } from './Gadgets.js';
import { Corpses } from './Corpses.js';
import { Footprints } from './Footprints.js';
import { Nests } from './Nests.js';
import { awayFrom, nearestWall } from './HazmatBrain.js';
import { SAY, line, callsign as teamCallsign, surname } from './Stories.js';
import { PAINT, WallMarks } from './WallMarks.js';
import { notes as scientistNotes, tape } from './Stories.js';
import { HazmatRig as Rig, helmetGeometry } from './Hazmat.js';
import { Pathfinder } from './Pathfinding.js';
import { buildBeam, HazmatRig, hazmatMaterials, LAB_TOOLS, TOOL_ACTION, TOOLS, WEAPONS } from './Hazmat.js';
import { HazmatCrew, HazmatMember, HazmatSquad, HZ } from './HazmatBrain.js';
import { SSTATE } from './StriderBrain.js';

const H = CONFIG.hazmats;
const B = CONFIG.base;
const S = CONFIG.striders;
/** The base's floor plan (posts for the crew). */
const TEMPLATE = baseTemplate();
/** Crew jobs in the order they're handed out (the first ones go to the armed). */
const CREW_WORK = ['type', 'repair', 'carry', 'point', 'radio', 'rounds', 'sit', 'reach', 'type'];
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const PER_SQUAD = 3;
/**
 * Where the building's staff work, by the furniture they work at: how far out in front of it
 * they stand (both sides for an island bench) and what they do there.
 */
const STAFF_AT = {
  [FURN.LAB_BENCH]: { job: 'lab', out: 0.85, sides: [1, -1] },
  [FURN.DESK]: { job: 'desk', out: 0.75, sides: [1] },
  [FURN.CONSOLE]: { job: 'type', out: 0.7, sides: [1] },
  [FURN.WHITEBOARD]: { job: 'whiteboard', out: 1.0, sides: [1] },
  [FURN.ELEC_CABINET]: { job: 'whiteboard', out: 0.8, sides: [1] },
  [FURN.MAP_BOARD]: { job: 'whiteboard', out: 0.9, sides: [1] },
  [FURN.VENDING]: { job: 'drink', out: 0.9, sides: [1] },
  [FURN.COOLER]: { job: 'drink', out: 0.7, sides: [1] },
};
const MAX_TORCH_LIGHTS = 3;

const _tile = { chunk: /** @type {any} */ (null), index: 0 };
const _fwd = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _down = new THREE.Vector3(0, -1, 0);
const _frustum = new THREE.Frustum();
const _pv = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _gunAt = new THREE.Vector3();
const _stump = new THREE.Vector3();
const _playerHit = { x: 0, z: 0, gun: '' };
const _hl = new THREE.Vector3();
const _hr = new THREE.Vector3();
const _hands = [_hl, _hr];
/** @type {{ x: number, y: number, z: number, sx: number, sz: number, hands: THREE.Vector3[] | null }} */
const _drag = { x: 0, y: 0, z: 0, sx: 1, sz: 0, hands: null };
const _ate = { index: 0, voice: 1, name: '', open: false };
const _shooter = { pos: { x: 0, z: 0 }, gun: '' };
const _snd = { kind: '', x: 0, y: 0, z: 0, dist: 0, occluded: false, voice: 1, who: -1, open: false, by: '', speaker: false };
/** What goes out over the radio. */
const RADIO_KINDS = new Set(['chatter', 'clear', 'ack', 'callout', 'down', 'static', 'contact', 'panic']);
const _hitEv = { kind: '', x: 0, y: 0, z: 0, dist: 0, gun: '' };
const _noise = { x: 0, y: 0, z: 0, radius: 0, source: 'hazmat' };

/**
 * Somewhere a person can stand: loaded, walkable, headroom, not special.
 * @param {import('../world/WorldGrid.js').WorldGrid} grid
 * @param {import('../world/Collision.js').Collision} collision
 * @param {number} tx @param {number} tz
 */
export function hazmatStandable(grid, collision, tx, tz) {
  const t = grid.tile(tx, tz, _tile);
  if (!t) return false;
  if (t.chunk.flags[t.index] & (TILE_FLAG.NO_SPAWN | TILE_FLAG.LOOP | TILE_FLAG.RAMP | TILE_FLAG.CRAWL | TILE_FLAG.HOLE | TILE_FLAG.VOID) || t.chunk.blocked[t.index]) return false;
  // Teams come in from the Backrooms, never out of the real world.
  if (inRealWorld(t.chunk, t.index)) return false;
  if (t.chunk.ceil[t.index] - t.chunk.floorA[t.index] < H.minHeadroom) return false;
  return !collision.overlaps(grid.centerX(tx), grid.centerZ(tz), H.radius + 0.15);
}

/**
 * Where a team of `n` can stand: the leader's tile and the tiles the others take behind them,
 * walking outward from it (so they're joined up, never through a wall).
 * @returns {Array<{ x: number, z: number }> | null}
 */
export function teamSpots(grid, collision, tx, tz, n) {
  if (!hazmatStandable(grid, collision, tx, tz)) return null;
  const DX = [0, 1, 0, -1];
  const DZ = [-1, 0, 1, 0];
  const out = [{ x: grid.centerX(tx), z: grid.centerZ(tz) }];
  const seen = new Set([`${tx},${tz}`]);
  let frontier = [[tx, tz]];
  for (let depth = 0; depth < 4 && out.length < n; depth++) {
    const next = [];
    for (const [x, z] of frontier) {
      for (let d = 0; d < 4 && out.length < n; d++) {
        if (!grid.tall.canStep(x, z, d)) continue;
        const nx = x + DX[d];
        const nz = z + DZ[d];
        const k = `${nx},${nz}`;
        if (seen.has(k)) continue;
        seen.add(k);
        next.push([nx, nz]);
        if (hazmatStandable(grid, collision, nx, nz)) out.push({ x: grid.centerX(nx), z: grid.centerZ(nz) });
      }
    }
    frontier = next;
  }
  return out.length === n ? out : null;
}

/**
 * The hazmat teams: a fixed pool of bodies and brains (built at boot), teams spawned out of
 * sight around the player and removed when far. Hands each team the threats around it, carries
 * out their blows on the Tall One and the Striders, kills the ones those catch, and gives the
 * Tall One its prey. Torches: the nearest few are real spot lights, every one has a beam of
 * light in the air.
 */
export class Hazmats {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   materials: import('../world/Materials.js').Materials,
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   bus: import('../core/EventBus.js').EventBus,
   *   budget: { tryAcquire: () => boolean },
   *   brain: import('./EntityBrain.js').EntityBrain,
   *   striders: import('./Striders.js').Striders,
   * }} deps
   */
  constructor(deps) {
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.bus = deps.bus;
    this.brain = deps.brain;
    this.striders = deps.striders;
    this.rng = new Rng(0x4a2a);
    this.mats = hazmatMaterials(deps.materials);
    this._say = { text: '', name: '', x: 0, z: 0, dist: 0 };
    const pathfinder = new Pathfinder(this.grid.tall, { windowTiles: 96, maxExpansions: 5000 });
    const hooks = {
      hit: (t, m) => this.hit(t, m),
      sound: (kind, m) => this.sound(kind, m),
      noise: (x, z, r) => this.noise(x, z, r),
      log: (msg) => this.bus.emit('director:log', msg),
      shot: (m) => this.shot(m),
      flash: (m) => this.cameraFlash(m),
      call: (sq, x, z, kind, t) => this.calls.push({ sq, x, z, kind, threat: t || null, t: this.time }),
      takeGun: (taker, body) => {
        this.rigs[taker.index].takeWeapon(taker.gear);
        this.rigs[body.index].hideWeapon();
        // (Already a corpse on the floor: its gun goes too, not just the pooled body's.)
        this.corpses.takeGun(body.name, body.pos.x, body.pos.z);
      },
      say: (m, text) => this.say(m, text),
      escorted: () => {
        this.deeds.escorted++;
        this.rep = Math.max(0, this.rep - 0.25);
        this.bus.emit('player:escorted', this.deeds.escorted);
      },
      keyTalk: (m) => this.keyTalk(m),
      step: (m) => this.stepPrint(m),
      chore: (sq) => this.chore(sq),
      stain: (m, zones, amt, black) => this.stain(m, zones, amt, black),
      firstAid: (p, done) => this.firstAidFor(p, done),
      bed: (p) => this.bedFor(p),
      danger: (x, z) => this.dangers.push({ x, z, t: this.time }),
      dangers: () => this.dangers,
      rep: () => this.rep,
      blame: (k) => {
        this.rep = Math.max(this.rep, Math.min(H.blameCap, this.rep + k));
        this.bus.emit('director:log', `the hazmats blame you (${this.rep.toFixed(2)})`);
      },
      hidden: () => this.playerHidden,
      mark: (m, x, y, z, nx, nz, text, color) => this.marks.add(x, y, z, nx, nz, text, PAINT[color] || PAINT.white, m.index * 7919 + Math.floor(this.time * 10)),
      throwGadget: (m, kind, x, z) => this.throwGadget(m, kind, x, z),
      dragBody: (body, by) => this.dragBody(body, by),
      morgue: (sq) => this.morgue(sq),
      lightAt: (x, z) => (this.lightAt ? this.lightAt(x, z) : 1),
      warnShot: (m) => this.shot(m),
      hitPlayer: (m) => {
        if (Math.hypot(m.pos.x - this._player.x, m.pos.z - this._player.z) > 1.9) return;
        _playerHit.x = m.pos.x;
        _playerHit.z = m.pos.z;
        _playerHit.gun = '';
        this.bus.emit('player:hit', _playerHit);
      },
    };
    /** What they throw (flares, radio lures), and the marks they leave on the walls. */
    /** Places people have died (teams steer clear for a while). @type {Array<{ x: number, z: number, t: number }>} */
    this.dangers = [];
    /** Body parts torn off and lying about, for the hazmats to clear away: { obj, t, claimed }. */
    this.looseParts = [];
    /** Parts the hazmats have carried away and laid down (they stay, and move with the origin). @type {THREE.Object3D[]} */
    this.keptParts = [];
    /** The machines (set by the game): for chores and first aid. @type {import('../world/Machines.js').Machines | null} */
    this.machines = null;
    /** How much blood is left on the player's shoes (0..1), and whether it's tar. */
    this._psole = 0;
    this._pblack = false;
    this._pstep = 0;
    /** What the player has done (the ending reads it): teams brought home, people killed. */
    this.deeds = { escorted: 0, killed: 0, killedStaff: 0 };
    /** The keycard: 'staff' (a scientist has it), 'body' (on a dead one), 'taken' (you have it). */
    this.keyState = 'staff';
    this.footprints = new Footprints({ scene: deps.scene, materials: deps.materials });
    this.gadgets = new Gadgets({ scene: deps.scene, grid: this.grid, collision: this.collision, bus: this.bus, mats: /** @type {any} */ (null) });
    this.marks = new WallMarks({ scene: deps.scene, materials: deps.materials });
    /** How lit a spot is (the game sets this; teams stopping in the dark light a flare). @type {((x: number, z: number) => number) | null} */
    this.lightAt = null;
    /** Calls on the radio (contact, shots, someone down) other teams may answer. @type {any[]} */
    this.calls = [];
    /** Blood when someone's killed. */
    this.blood = new Blood({
      scene: deps.scene,
      materials: deps.materials,
      floorAt: (x, z) => this.grid.floorAt(x, z),
      blocked: (x, z) => this.collision.overlaps(x, z, 0.02),
    });
    /** The monsters bleed too: black. */
    this.blackBlood = new Blood({
      scene: deps.scene,
      materials: deps.materials,
      floorAt: (x, z) => this.grid.floorAt(x, z),
      blocked: (x, z) => this.collision.overlaps(x, z, 0.02),
      color: [0.006, 0.006, 0.008],
    });
    /** Strider strikes under way: who's being struck, and when the claws land. @type {any[]} */
    this._strikes = [];
    /** Stumps still pumping blood: { rig, part, t (s left), next (s to the next spurt) }. @type {any[]} */
    this._spurts = [];
    this._snd2 = { x: 0, y: 0, z: 0, dist: 0 };
    /** Loose things (dropped torches and guns) live in the scene; they need the floor and walls. */
    const wire = (rig, m) => {
      rig.dropParent = deps.scene;
      rig.floorAt = (x, z) => this.grid.floorAt(x, z);
      rig.blocked = (x, z) => this.collision.overlaps(x, z, 0.04);
      rig.onDrop = (x, y, z, n) => {
        if (n === 1) this._soundAt('clatter', x, y, z);
      };
      rig.onFall = (x, y, z) => {
        this.sound('fall', m);
        // Where they came down: a splash, and the pool spreading under them.
        this.blood.burst(x, y + 0.25, z, 0, 0, 10, 1.1);
        this.blood.pool(x, y, z, m.rng.range(1.1, 1.8));
        this.stain(m, ['hips', 'legs', 'chest', 'arms'], 0.5);
      };
    };
    // Who carries what, fixed per body: most something to hit with, some a gun; many a tool too.
    const kit = new Rng(0x6b1d);
    /** @type {HazmatMember[]} */
    this.members = [];
    /** @type {HazmatRig[]} */
    this.rigs = [];
    /** @type {THREE.Mesh[]} */
    this.beams = [];
    /** Pose per member (reused). */
    this.poses = [];
    for (let i = 0; i < H.squads * PER_SQUAD; i++) {
      const m = new HazmatMember(i, { grid: this.grid, collision: this.collision, pathfinder, budget: deps.budget });
      this.members.push(m);
      const gun = kit.chance(H.gunChance);
      const gear = gun ? (kit.chance(H.rifleShare) ? 'rifle' : 'pistol') : WEAPONS[kit.int(0, WEAPONS.length - 1)];
      const tool = kit.chance(H.toolChance) ? TOOLS[kit.int(0, TOOLS.length - 1)] : '';
      m.setGear(gear, tool);
      const rig = new HazmatRig(this.mats, 0x4a70 + i * 977, { weapon: gear, tool, leader: i % PER_SQUAD === 0 });
      rig.setVisible(false);
      wire(rig, m);
      deps.scene.add(rig.root);
      this.rigs.push(rig);
      const beam = buildBeam();
      deps.scene.add(beam);
      this.beams.push(beam);
      this.poses.push({ x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: false, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false });
    }
    /** @type {HazmatSquad[]} */
    this.squads = [];
    for (let s = 0; s < H.squads; s++) {
      const sq = new HazmatSquad(s, this.members.slice(s * PER_SQUAD, s * PER_SQUAD + PER_SQUAD), { grid: this.grid, hooks });
      for (const m of sq.slots) m.team = sq;
      this.squads.push(sq);
    }
    // The base crew: its own bodies. Security first (rifles at the ways in, pistols by the door,
    // lights on), then the workers, each with a clipboard and nothing else.
    const crewSlots = [];
    for (let k = 0; k < B.crew; k++) {
      const i = this.members.length;
      const armed = k < B.crewArmed;
      const m = new HazmatMember(i, { grid: this.grid, collision: this.collision, pathfinder, budget: deps.budget });
      const gear = armed ? (k < 2 ? 'rifle' : 'pistol') : 'none';
      const tool = armed ? '' : 'clipboard';
      m.setGear(gear, tool);
      this.members.push(m);
      crewSlots.push(m);
      const rig = new HazmatRig(this.mats, 0x4b70 + k * 811, { weapon: gear, tool, leader: k === 0, torch: armed });
      rig.setVisible(false);
      wire(rig, m);
      deps.scene.add(rig.root);
      this.rigs.push(rig);
      const beam = buildBeam();
      deps.scene.add(beam);
      this.beams.push(beam);
      this.poses.push({ x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: false, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false });
    }
    this.crew = new HazmatCrew(H.squads, crewSlots, { grid: this.grid, hooks });
    for (const m of crewSlots) m.team = this.crew;
    // The building's scientists: lab coats, no lights, a test tube, a tablet or a clipboard each.
    const staffSlots = [];
    for (let k = 0; k < B.staff; k++) {
      const i = this.members.length;
      const m = new HazmatMember(i, { grid: this.grid, collision: this.collision, pathfinder, budget: deps.budget });
      const tool = LAB_TOOLS[k % LAB_TOOLS.length];
      m.setGear('none', tool);
      m.scientist = true;
      this.members.push(m);
      staffSlots.push(m);
      const rig = new HazmatRig(this.mats, 0x5c70 + k * 613, { weapon: 'none', tool, leader: false, torch: false, scientist: true });
      rig.setVisible(false);
      wire(rig, m);
      deps.scene.add(rig.root);
      this.rigs.push(rig);
      const beam = buildBeam();
      deps.scene.add(beam);
      this.beams.push(beam);
      this.poses.push({ x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: false, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false });
    }
    this.staff = new HazmatCrew(H.squads + 1, staffSlots, { grid: this.grid, hooks }, { label: 'the Async scientists', staff: true });
    for (const m of staffSlots) m.team = this.staff;
    // The scientists see to the crew's wounded.
    this.crew.medics = staffSlots;
    this.gadgets.mats = this.mats;
    this._studyT = 0;
    /** The dead who stay, and the Striders' nests. */
    this.corpses = new Corpses({ scene: deps.scene });
    const nestMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 });
    this.nests = new Nests({
      scene: deps.scene,
      grid: this.grid,
      collision: this.collision,
      bus: this.bus,
      mats: { suit: nestMat },
      tar: (x, y, z, s) => this.blackBlood.pool(x, y, z, s),
      helmet: helmetGeometry(this.rigs[0]),
    });
    this.nests.onOld = (x, z, n, rng) => this._oldBodies(x, z, n, rng);
    this._scene = deps.scene;
    /** Kills a Strider will drag off. @type {any[]} */
    this._prey = [];
    this._staffRetry = 0;
    /** Every team, the crew and the staff last. */
    this.teams = [...this.squads, this.crew, this.staff];
    /** The base (absolute tiles), from the world plan. @type {any} */
    this.base = null;
    this._crewRetry = 0;
    this._baseLocal = { x: 0, z: 0 };
    // Torch spot lights (a fixed set in the scene; only their intensity changes).
    this.lights = [];
    const T = H.torch;
    for (let i = 0; i < MAX_TORCH_LIGHTS; i++) {
      const light = new THREE.SpotLight(new THREE.Color(...T.color), 0, T.distance, T.angleDeg * DEG, T.penumbra, T.decay);
      light.castShadow = false;
      const target = new THREE.Object3D();
      light.target = target;
      deps.scene.add(light, target);
      this.lights.push({ light, target, member: -1 });
    }
    this.lightCount = 2;
    /** Bodies (dead members) and which teams have been to look. @type {Map<any, any> | null} */
    this._bodies = null;
    // One light for muzzle flashes and camera flashes (the most recent one near enough).
    {
      const F = H.flash;
      const light = new THREE.SpotLight(new THREE.Color(...F.color), 0, F.distance, F.angleDeg * DEG, 0.85, 1.5);
      light.castShadow = false;
      const target = new THREE.Object3D();
      light.target = target;
      deps.scene.add(light, target);
      this.flashLight = { light, target, member: -1, t: 0, dur: 1, photo: false };
    }
    /** @type {Threat[]} */
    this.threats = [];
    this._threatPool = [];
    for (let i = 0; i < 2 + S.max; i++) this._threatPool.push({ kind: 'tall', id: 0, x: 0, y: 0, z: 0, frozen: false, ref: null });
    this.respawnAt = new Float32Array(H.squads);
    this.time = 0;
    this._spawnRetry = 0;
    this._player = new THREE.Vector3();
    /**
     * What they think of the player: 0 trusting; past repWary they keep their guns on you and warn
     * you off; past repHostile they treat you as something to fight. Leading a monster onto them
     * raises it; shooting one of them sends it right up. It wears off, slowly.
     */
    this.rep = 0;
    /** The player is hiding (the game sets this): nobody sees them to fight them. */
    this.playerHidden = false;
    /** The outpost is in lockdown (the game sets this). */
    this.locked = false;
    /** The player carries a radio (the game sets this): radio traffic reaches them from anywhere. */
    this.radioListener = false;
    /** Summary for sanity, the HUD and the debug overlay. */
    this.companyVisible = false;
    this.corpseVisible = false;
    this.seenAny = false;
    this.bus.on('origin:shift', (e) => this.translate(e.dx, e.dz));
    // A dead man calling for help: the nearest team goes to him.
    this.bus.on('strider:mimic', (e) => {
      if (e.kind === 'callout' || e.kind === 'down' || e.kind === 'chatter') this.calls.push({ sq: null, x: e.x, z: e.z, kind: 'mimic', threat: null, t: this.time });
    });
  }

  /** The world changed (new seed): where its base is. @param {import('../world/WorldPlan.js').WorldPlan | null} plan */
  setWorld(plan) {
    this.base = plan && plan.base ? plan.base : null;
    this.nests.setWorld(plan, plan ? plan.seed || 1 : 1);
  }

  /** Scene-local centre of the base, or null. */
  baseCentre() {
    const b = this.base;
    if (!b) return null;
    this._baseLocal.x = ((b.x0 + b.x1) / 2) * TILE - this.grid.originX;
    this._baseLocal.z = ((b.z0 + b.z1) / 2) * TILE - this.grid.originZ;
    return this._baseLocal;
  }

  reset() {
    for (const sq of this.teams) sq.despawn();
    this.blood.clear();
    this.blackBlood.clear();
    this._strikes.length = 0;
    this._spurts.length = 0;
    this._crewRetry = 0;
    for (const m of this.members) m.remove();
    for (const r of this.rigs) r.setVisible(false);
    for (const b of this.beams) b.visible = false;
    for (const l of this.lights) {
      l.light.intensity = 0;
      l.member = -1;
    }
    for (let s = 0; s < H.squads; s++) this.respawnAt[s] = this.rng.range(H.introAt[0], H.introAt[1]) + s * this.rng.range(25, 60);
    this.time = 0;
    this._spawnRetry = 0;
    this.companyVisible = false;
    this.corpseVisible = false;
    this.seenAny = false;
    this.rep = 0;
    this.playerHidden = false;
    this.radioListener = false;
    this.gadgets.reset();
    this.looseParts.length = 0;
    for (const o of this.keptParts) o.removeFromParent();
    this.keptParts.length = 0;
    this.footprints.reset();
    this._psole = 0;
    this.dangers.length = 0;
    this.deeds = { escorted: 0, killed: 0, killedStaff: 0 };
    this.keyState = 'staff';
    this.marks.reset();
    this.corpses.reset();
    this.nests.reset();
    this._prey.length = 0;
  }

  translate(dx, dz) {
    this.gadgets.translate(dx, dz);
    this.footprints.translate(dx, dz);
    for (const q of this.dangers) {
      q.x += dx;
      q.z += dz;
    }
    this.marks.translate(dx, dz);
    this.corpses.translate(dx, dz);
    for (const o of this.keptParts) {
      o.position.x += dx;
      o.position.z += dz;
    }
    this.nests.translate(dx, dz);
    for (const sq of this.teams) if (sq.active) sq.translate(dx, dz);
    for (const r of this.rigs) r.translate(dx, dz);
    this.blood.translate(dx, dz);
    this.blackBlood.translate(dx, dz);
  }

  /** Real spot lights for the nearest torches, per quality tier. @param {number} n */
  setTorchLights(n) {
    this.lightCount = Math.max(0, Math.min(MAX_TORCH_LIGHTS, n));
    // Toggling visibility changes the scene's light count (shaders recompile once per tier).
    for (let i = 0; i < MAX_TORCH_LIGHTS; i++) this.lights[i].light.visible = i < this.lightCount;
  }

  // ------------------------------------------------------------------------------------------
  // Fixed step
  // ------------------------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {{ player: THREE.Vector3, camera: THREE.Camera, canSee: (p: THREE.Vector3) => boolean }} ctx
   */
  update(dt, ctx) {
    this.time += dt;
    const p = ctx.player;
    this._player.copy(p);
    this.rep = Math.max(0, this.rep - dt * H.repDecay);
    if (this.dangers.length && this.time - this.dangers[0].t > H.dangerSeconds) this.dangers.shift();
    this._buildThreats();
    const base = this.baseCentre();
    const baseD = base ? Math.hypot(base.x - p.x, base.z - p.z) : Infinity;
    const nearBase = baseD < B.boostRange;
    const sctx = this._sctx || (this._sctx = { player: p, threats: this.threats, base: /** @type {any} */ (null), home: /** @type {any} */ (null) });
    sctx.player = p;
    sctx.threats = this.threats;
    // Locked down: nobody outside makes for the base (the shutters are shut), and an escort waits.
    sctx.base = nearBase && !this.locked ? base : null;
    sctx.home = this.locked ? null : this._homeAt();
    // Your gun on someone, or a shot fired lately (Game._hostile): see HazmatSquad._hostility.
    sctx.hostile = !!ctx.hostile;
    this.gadgets.update(dt, p);
    this.footprints.update(dt);
    this._study(dt);
    this.nests.update(p);
    this._haul(dt);
    this._findBodies();
    this._crewUpkeep(dt, ctx, base, baseD);
    this._staffUpkeep(dt, ctx);
    this._answerCalls();
    let company = false;
    let corpse = false;
    for (const sq of this.teams) {
      if (!sq.active) continue;
      for (const m of sq.members) {
        m.offscreen = !this.grid.isLoaded(this.grid.tileX(m.pos.x), this.grid.tileZ(m.pos.z));
        m.dist = Math.hypot(m.pos.x - p.x, m.pos.z - p.z);
      }
      sq.update(dt, sctx);
      // Keep out of the player's way.
      for (const m of sq.members) {
        if (!m.alive || m.offscreen) continue;
        const dx = m.pos.x - p.x;
        const dz = m.pos.z - p.z;
        const d = Math.hypot(dx, dz);
        const min = H.radius + CONFIG.player.radius + 0.05;
        if (d < min && d > 1e-4) this.collision.moveAndSlide(m.pos, (dx / d) * (min - d), (dz / d) * (min - d), H.radius, true);
      }
      sq.settle(dt);
      // Who the player can see.
      let all = true;
      for (const m of sq.members) {
        _pos.set(m.pos.x, m.pos.y + (m.alive ? 1.5 : 0.3), m.pos.z);
        m.seen = m.dist < H.visibleDistance && ctx.canSee(_pos);
        if (m.seen && m.alive && m.dist < 16) company = true;
        if (m.seen && !m.alive && m.dist < 12) corpse = true;
        if (m.seen && m.alive && !this.seenAny) {
          this.seenAny = true;
          this.bus.emit('hazmat:firstSeen', null);
        }
        if (m.seen || m.dist < H.despawnDistance) all = false;
      }
      // Everyone (and everything left of them) far away and out of sight: gone.
      if (all && sq !== this.crew) {
        this.bus.emit('director:log', `hazmat team ${sq.index} left`);
        this._bake(sq);
        sq.despawn();
        const delay = nearBase ? B.boostRespawn : H.respawnDelay;
        this.respawnAt[sq.index] = this.time + this.rng.range(delay[0], delay[1]);
      }
    }
    this._striderTouches(dt);
    this.companyVisible = company;
    this.corpseVisible = corpse || this.corpses.anyNear(p.x, p.z, 8) || !!this.nests.nearest(p.x, p.z, 10);
    // New teams, one attempt a second: more of them, sooner, round the base when near it.
    this._spawnRetry -= dt;
    if (this._spawnRetry <= 0) {
      this._spawnRetry = 1;
      let out = 0;
      for (const sq of this.squads) if (sq.active) out++;
      const cap = nearBase ? B.boostSquads : H.activeSquads;
      for (const sq of this.squads) {
        if (out >= cap) break;
        if (sq.active) continue;
        if (nearBase) this.respawnAt[sq.index] = Math.min(this.respawnAt[sq.index], this.time + B.boostRespawn[1]);
        if (this.time < this.respawnAt[sq.index]) continue;
        this.trySpawn(sq, p, ctx.camera, nearBase ? base : null);
        break;
      }
    }
  }

  /** The Tall One (unless it's been driven off) and every Strider still standing. */
  _buildThreats() {
    this.threats.length = 0;
    let n = 0;
    const b = this.brain;
    if (b && b.active && !b.repelled) {
      const t = this._threatPool[n++];
      t.kind = 'tall';
      t.id = 0;
      t.x = b.pos.x;
      t.y = b.pos.y;
      t.z = b.pos.z;
      t.frozen = false;
      t.ref = b;
      this.threats.push(t);
    }
    if (this.rep >= H.repHostile && !this.playerHidden) {
      const t = this._threatPool[n++];
      t.kind = 'player';
      t.id = 0;
      t.x = this._player.x;
      t.y = this._player.y;
      t.z = this._player.z;
      t.frozen = false;
      t.ref = null;
      this.threats.push(t);
    }
    if (this.striders) {
      for (let i = 0; i < this.striders.units.length; i++) {
        const u = this.striders.units[i];
        const sb = u.brain;
        if (!sb.active || sb.state === SSTATE.DEAD) continue;
        const t = this._threatPool[n++];
        t.kind = 'strider';
        t.id = i;
        t.x = sb.pos.x;
        t.y = sb.pos.y;
        t.z = sb.pos.z;
        t.frozen = sb.state === SSTATE.FREEZE || sb.stunned;
        t.ref = u;
        this.threats.push(t);
      }
    }
  }

  /**
   * Striders swing at people: anyone within reach gets a fast swing of a claw (it turns, rears,
   * and the claw comes down), then a pause before the next. A swing can miss (they moved, or
   * they're running); a blow that stuns it in the moment breaks it off. A hit knocks them back
   * and wounds them; enough hits kill.
   * @param {number} dt
   */
  _striderTouches(dt = 0) {
    if (!this.striders) return;
    // Swings landing (or not).
    for (let i = this._strikes.length - 1; i >= 0; i--) {
      const k = this._strikes[i];
      k.t -= dt;
      if (k.t > 0) continue;
      this._strikes.splice(i, 1);
      const b = k.u.brain;
      const m = k.m;
      if (!m.alive || !b.active || b.state === SSTATE.DEAD || b.stunned || b.attackT <= 0) continue;
      const d = Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z);
      const odds = m.speed > 2.4 ? H.swingHit[2] : m.speed > 0.6 ? H.swingHit[1] : H.swingHit[0];
      if (d > S.swingReach + 0.3 || !this.rng.chance(odds)) continue;
      this.wound(m, 'strider', k.id, b.pos.x, b.pos.z);
      if (!m.alive && b.onKill) b.onKill();
    }
    // Reeling from a blow: they're shoved back and can't do anything for a moment. Hurt, they
    // drip blood as they go.
    for (const m of this.members) {
      if (!m.active || !m.alive) continue;
      if (m.hurt && this.rng.chance(dt * 0.9)) this.blood.burst(m.pos.x, m.pos.y + 0.95, m.pos.z, 0, 0, 2, 0.15);
      if (m.staggerT <= 0) continue;
      m.staggerT -= dt;
      const push = m._kbV * dt;
      m._kbV *= Math.exp(-dt * 5);
      this.collision.moveAndSlide(m.pos, m._kbX * push, m._kbZ * push, H.radius, true);
      m.speed = 0;
      m.hasTarget = false;
      m.swingT = -1;
    }
    for (let ui = 0; ui < this.striders.units.length; ui++) {
      const u = this.striders.units[ui];
      const b = u.brain;
      if (!b.active || b.attackT > 0) continue;
      if (b.swingCool > 0) {
        b.swingCool -= dt;
        continue;
      }
      const s = b.state;
      if (s === SSTATE.FREEZE || s === SSTATE.LEAVE || s === SSTATE.DEAD || b.stunned) continue;
      let hit = null;
      let best = S.swingReach;
      for (const sq of this.teams) {
        if (!sq.active) continue;
        for (const m of sq.members) {
          if (!m.alive) continue;
          const d = Math.hypot(m.pos.x - b.pos.x, m.pos.z - b.pos.z);
          if (d < best && Math.abs(m.pos.y - b.pos.y) < S.catchHeight) {
            best = d;
            hit = m;
          }
        }
      }
      if (!hit) continue;
      b.attack(hit.pos.x, hit.pos.z);
      b.swingCool = S.attackSeconds + this.rng.range(S.swingCooldown[0], S.swingCooldown[1]);
      if (u.rig && u.rig.strike) u.rig.strike(hit.pos.x, hit.pos.z);
      this._strikes.push({ u, m: hit, id: ui, t: S.attackHitSeconds });
      this._snd2.x = b.pos.x;
      this._snd2.y = b.pos.y + 1.6;
      this._snd2.z = b.pos.z;
      this._snd2.dist = Math.hypot(b.pos.x - this._player.x, b.pos.z - this._player.z);
      this.bus.emit('strider:strike', this._snd2);
    }
  }

  /**
   * Put a team somewhere fair: out of sight, 34–70 m off, mostly ahead.
   * @param {HazmatSquad} sq @param {THREE.Vector3} player @param {THREE.Camera} camera
   */
  trySpawn(sq, player, camera, base = null) {
    camera.getWorldDirection(_fwd);
    const yaw = Math.atan2(-_fwd.x, -_fwd.z);
    const n = this.rng.int(H.squadSize[0], H.squadSize[1]);
    for (let attempt = 0; attempt < 30; attempt++) {
      const ahead = attempt < 30 * H.spawnAheadBias;
      let x;
      let z;
      if (base && this.rng.chance(B.spawnNearBase)) {
        // Round the base: coming or going.
        const a = this.rng.range(0, Math.PI * 2);
        const d = this.rng.range(20, 60);
        x = base.x + Math.cos(a) * d;
        z = base.z + Math.sin(a) * d;
      } else {
        const a = ahead ? yaw + this.rng.range(-80, 80) * DEG : this.rng.range(0, Math.PI * 2);
        const d = this.rng.range(H.spawnMinDistance, H.spawnMaxDistance);
        x = player.x - Math.sin(a) * d;
        z = player.z - Math.cos(a) * d;
      }
      const tx = this.grid.tileX(x);
      const tz = this.grid.tileZ(z);
      const cx = this.grid.centerX(tx);
      const cz = this.grid.centerZ(tz);
      if (Math.hypot(cx - player.x, cz - player.z) < H.spawnNeverWithin) continue;
      if (this.grid.lineOfSight(player.x, player.z, cx, cz)) continue;
      if (this._crowded(sq, cx, cz)) continue;
      const spots = teamSpots(this.grid, this.collision, tx, tz, n);
      if (!spots) continue;
      if (spots.some((s) => this.grid.lineOfSight(player.x, player.z, s.x, s.z))) continue;
      this._spawnTeam(sq, spots, this.rng.range(-Math.PI, Math.PI));
      return true;
    }
    return false;
  }

  _crowded(sq, x, z) {
    for (const o of this.squads) {
      if (o === sq || !o.active) continue;
      for (const m of o.members) if (Math.hypot(m.pos.x - x, m.pos.z - z) < 30) return true;
    }
    return false;
  }

  _spawnTeam(sq, spots, yaw) {
    sq.spawn(spots, yaw);
    for (const m of sq.members) this.rigs[m.index].setVisible(false);
    this.bus.emit('director:log', `hazmat team ${sq.index} (${spots.length}) turned up ${Math.hypot(spots[0].x - this._player.x, spots[0].z - this._player.z).toFixed(0)} m away`);
  }

  // ------------------------------------------------------------------------------------------
  // Blows, deaths, prey
  // ------------------------------------------------------------------------------------------

  /**
   * A blow landed.
   * @param {import('./HazmatBrain.js').Threat} t @param {HazmatMember} m
   */
  hit(t, m) {
    if (t.kind === 'player') {
      // Not everything that should hit you does.
      if (!this.rng.chance(H.playerHitScale)) {
        this.sound('miss', m);
        return;
      }
      _playerHit.x = m.pos.x;
      _playerHit.z = m.pos.z;
      _playerHit.gun = m.gun;
      this.bus.emit('player:hit', _playerHit);
      return;
    }
    let res = 'none';
    if (t.kind === 'tall') {
      res = this.brain.takeHit(m);
    } else {
      const u = t.ref;
      res = u.brain.takeHit(m.pos.x, m.pos.z);
      if (res !== 'none') u.rig.jolt();
    }
    if (res === 'none') return;
    this._bleed(t, m, res);
    if (res === 'repelled') this.bus.emit('director:log', 'the Tall One was driven off by a hazmat team');
    if (res === 'dead') this.bus.emit('director:log', 'a hazmat team killed a Strider');
  }

  /**
   * Someone's been caught.
   * @param {HazmatMember} m @param {string} by 'tall' | 'strider' @param {number} fromX @param {number} fromZ
   */
  kill(m, by, fromX, fromZ, id = -1) {
    if (!m.alive) return;
    // A Strider that takes someone keeps their voice.
    if (by === 'strider' && id >= 0 && this.striders) {
      this._prey.push({ u: this.striders.units[id], m, t: this.rng.range(2.5, 4.5), haul: false, dest: null });
      _ate.index = id;
      _ate.voice = m.voice;
      _ate.name = m.scientist ? `Dr. ${m.name}` : m.name;
      _ate.open = !!m.scientist;
      this.bus.emit('strider:ate', _ate);
    }
    m.alive = false;
    m.deathT = 0;
    m.killedBy = by;
    if (by === 'player') {
      this.deeds.killed++;
      if (m.scientist) this.deeds.killedStaff++;
    }
    if (m.hasKey && this.keyState === 'staff') this.keyState = 'body';
    // Watching someone die: a shock, if you're near and can see it.
    if (Math.hypot(m.pos.x - this._player.x, m.pos.z - this._player.z) < 14 && this.grid.lineOfSight(m.pos.x, m.pos.z, this._player.x, this._player.z)) this.bus.emit('player:shock', CONFIG.sanity.shockDeath);
    m.swingT = -1;
    m.speed = 0;
    m.torchLife = m.rng.range(H.torchAfterDeath[0], H.torchAfterDeath[1]);
    // Face whatever got them and fall away from it, if there's room; else slump where they are.
    const dx = m.pos.x - fromX;
    const dz = m.pos.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d;
    const uz = dz / d;
    m.yaw = Math.atan2(ux, uz);
    // How they go down, by what did it and the room round them: back (maybe twisting, or thrown
    // off their feet by a Strider), forward (maybe onto the knees first), over onto one side, or
    // a slump where there's no room at all.
    const loaded = this.grid.isLoaded(this.grid.tileX(m.pos.x), this.grid.tileZ(m.pos.z));
    const cast = (x, z, r) => (loaded ? this.grid.raycast(m.pos.x, m.pos.z, x, z, r, true, true) : r);
    const back = cast(ux, uz, 3.2);
    const front = cast(-ux, -uz, 2.2);
    const right = cast(uz, -ux, 2.0);
    const left = cast(-uz, ux, 2.0);
    const r = m.rng.next();
    m.deathSide = m.rng.chance(0.5) ? 1 : -1;
    let style;
    if (back >= 2.2 && by === 'strider' && r < 0.6) style = 'thrown';
    else if (back >= 2.0 && r < 0.7) style = r < 0.4 ? 'back' : 'spin';
    else if (front >= 2.0 && r < 0.9) style = r < 0.5 ? 'front' : 'knees';
    else if (left >= 1.8 || right >= 1.8) {
      style = 'side';
      m.deathSide = right >= left ? 1 : -1;
    } else if (back >= 2.0) style = 'back';
    else if (front >= 2.0) style = 'front';
    else style = 'slump';
    m.deathStyle = style;
    m.deathDir = style === 'back' || style === 'spin' || style === 'thrown' ? 1 : style === 'front' || style === 'knees' ? -1 : 0;
    // The blow: blood out of them, away from what did it.
    this.blood.burst(m.pos.x, m.pos.y + 1.25, m.pos.z, ux, uz, by === 'strider' ? 46 : 32, by === 'strider' ? 3.4 : 2.5);
    this.stain(m, ['chest', 'head', 'arms'], 0.9);
    // A shotgun blast at close range: a huge burst, thrown back off their feet, and torn apart.
    if (m._blast) {
      const k = m._blast;
      this.blood.burst(m.pos.x, m.pos.y + 1.2, m.pos.z, ux, uz, Math.round(70 + 60 * k), 4 + 2 * k);
      this.blood.burst(m.pos.x, m.pos.y + 0.9, m.pos.z, 0, 0, 30, 1.6);
      this.stain(m, ['chest', 'hips', 'legs', 'head', 'arms'], 1);
      if (back >= 2.0) {
        m.deathStyle = 'thrown';
        m.deathDir = 1;
      }
      const roll = this.rng.next();
      const before = m.severed || 0;
      if (roll < 0.4 + 0.3 * k) this._sever(m, 'waist', ux, uz);
      else {
        if (roll < 0.62) this._sever(m, 'head', ux, uz);
        if (this.rng.chance(0.7)) this._sever(m, this.rng.chance(0.5) ? 'armL' : 'armR', ux, uz);
        if (this.rng.chance(0.4)) this._sever(m, this.rng.chance(0.5) ? 'legL' : 'legR', ux, uz);
        // (Blown apart: always something.)
        if ((m.severed || 0) === before) this._sever(m, this.rng.chance(0.5) ? 'armL' : 'armR', ux, uz);
      }
    }
    // A Strider's killing blow often takes something with it.
    if (by === 'strider' && this.rng.chance(H.severKill)) {
      // A head, an arm, a leg, or the whole of them torn in two at the waist.
      const r = this.rng.next();
      this._sever(m, r < 0.2 ? 'head' : r < 0.4 ? (this.rng.chance(0.5) ? 'armL' : 'armR') : r < 0.58 ? (this.rng.chance(0.5) ? 'legL' : 'legR') : 'waist', ux, uz);
    }
    this.sound('death', m);
    this.noise(m.pos.x, m.pos.z, H.noiseShout);
    this.bus.emit('director:log', `${m.name} was killed by ${by === 'tall' ? 'the Tall One' : by === 'player' ? 'you' : by === 'mad' ? 'one of their own' : 'a Strider'}`);
    m.team.onDeath(m, by, fromX, fromZ);
  }

  /**
   * A blow that lands on someone: blood, and they're knocked back and reeling, and hurt; if it's
   * one too many, they die of it.
   * @param {HazmatMember} m @param {'tall'|'strider'} by @param {number} id @param {number} fromX @param {number} fromZ
   */
  wound(m, by, id, fromX, fromZ) {
    m.hp -= 1;
    m._fresh = false;
    if (m.hp <= 0) {
      this.kill(m, by, fromX, fromZ, id);
      return;
    }
    const dx = m.pos.x - fromX;
    const dz = m.pos.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    m.hurt = true;
    m.staggerT = H.staggerSeconds;
    m._kbX = dx / d;
    m._kbZ = dz / d;
    m._kbV = H.knockback * 5;
    this.blood.burst(m.pos.x, m.pos.y + 1.2, m.pos.z, dx / d, dz / d, 18, 2.2);
    this.stain(m, ['chest', 'arms'], 0.7);
    // Or an arm off: the one with the gun in it and they've nothing to fight with.
    if (by === 'strider' && this.rng.chance(H.severWound)) this._sever(m, this.rng.chance(0.5) ? 'armL' : 'armR', dx / d, dz / d);
    this.noise(m.pos.x, m.pos.z, H.noiseShout);
    this.bus.emit('director:log', `${m.name} was hurt by ${by === 'tall' ? 'the Tall One' : by === 'player' ? 'you' : by === 'mad' ? 'one of their own' : 'a Strider'}`);
    m.team.onHurt(m, by, id, fromX, fromZ);
  }

  /**
   * Tear a part off someone (see PARTS in Hazmat.js): it flies, and the blood goes with it.
   * @param {HazmatMember} m @param {string} part @param {number} ux @param {number} uz
   */
  _sever(m, part, ux, uz) {
    const rig = this.rigs[m.index];
    const at = rig.sever(/** @type {any} */ (part), ux, uz);
    if (!at) return;
    this.blood.burst(at.x, at.y, at.z, ux, uz, 55, 3.8);
    this.blood.burst(at.x, at.y, at.z, 0, 0, 22, 1.8);
    this.stain(m, ['chest', 'hips', 'head'], 0.9);
    this._soundAt('gore', at.x, at.y, at.z);
    this._spurts.push({ rig, part, t: m.alive ? 2.2 : this.rng.range(3.5, 5.5), next: 0.15 });
    m.severed = (m.severed || 0) + 1;
    const piece = rig._severed.get(/** @type {any} */ (part));
    if (piece) this.looseParts.push({ obj: piece, rig, t: this.time, claimed: false });
    // Torn in two: a great deal more of it, and the lower half is left in a pool.
    if (part === 'waist') {
      this.blood.burst(at.x, at.y, at.z, ux, uz, 45, 3.2);
      this.blood.pool(at.x, m.pos.y, at.z, this.rng.range(1.6, 2.3));
    }
    if ((part === 'armR' || part === 'waist') && m.gear !== 'none') {
      m._kit = m.gear;
      m.setGear('none', m.tool);
    }
  }

  // ------------------------------------------------------------------------------------------
  // The dead that stay; nests
  // ------------------------------------------------------------------------------------------

  /** What's on someone (for a body that stays). @param {HazmatMember} m */
  _lootOf(m) {
    const rig = this.rigs[m.index];
    const taken = m.searched;
    return {
      name: m.scientist ? `Dr. ${m.name}` : m.name,
      gun: m.gun && !m._gunTaken ? m.gun : '',
      ammo: m.ammo,
      torch: !!(rig.torchItem && rig.torchItem.visible && !m._torchTaken),
      radio: !m.scientist && !taken,
      keycard: !!m.hasKey,
      tape: m.hasTape && !taken && m.team ? tape(m.rng, m.team.story || [], m.name, m.team.callsign || 'OUTPOST 7', m.killedBy) : null,
      notes: m.scientist && !taken ? scientistNotes(m.rng, m.name) : null,
      scientist: !!m.scientist,
      searched: taken,
    };
  }

  /** A team is going: its dead stay, where they lie. @param {HazmatSquad} sq */
  _bake(sq) {
    for (const m of sq.members) {
      if (m.alive || !m.active || m.deathT < 2 || m._dragged) continue;
      const rig = this.rigs[m.index];
      if (!rig._rag) continue;
      this.corpses.bake(rig, this._lootOf(m), this._player);
    }
  }

  /**
   * An old nest's dead: people from a team nobody came back for, laid out by the fall that
   * killed them, still carrying their kit, a tape with the last of their log on it.
   * @param {number} x @param {number} z @param {number} n @param {Rng} rng
   */
  _oldBodies(x, z, n, rng) {
    const cs = teamCallsign(rng);
    const names = [];
    for (let i = 0; i < n + 1; i++) names.push(surname(rng));
    const log = [
      { t: 0, text: line(rng, 'out', cs, String(n + 1)) },
      { t: 400, text: line(rng, 'halt') },
      { t: 820, text: line(rng, 'contact', String(rng.int(6, 14)), 'a Strider') },
      { t: 826, text: line(rng, 'flee') },
      { t: 880, text: line(rng, 'down', names[n]) },
      { t: 1500, text: 'There\'s a room here. Black, all of it, like tar. And there are helmets. Those are our helmets.' },
    ];
    const st = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, look: 0, lookPitch: 0, ready: 0, swing: -1, dead: true, deathT: 0, deathDir: 1, deathSide: 1, panic: false, action: '', carry: false, deathStyle: '', deathForce: 1, whole: false };
    for (let i = 0; i < n; i++) {
      const weapon = rng.chance(0.4) ? 'pistol' : rng.chance(0.25) ? 'rifle' : WEAPONS[rng.int(0, WEAPONS.length - 1)];
      const rig = new Rig(this.mats, rng.int(1, 1e9), { weapon, tool: '', leader: i === 0 });
      rig.dropParent = this._scene;
      rig.floorAt = (px, pz) => this.grid.floorAt(px, pz);
      rig.blocked = (px, pz) => this.collision.overlaps(px, pz, 0.04);
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(0.4, 1.8);
      st.x = x + Math.cos(a) * r;
      st.z = z + Math.sin(a) * r;
      st.y = this.grid.floorAt(st.x, st.z);
      st.yaw = rng.range(-Math.PI, Math.PI);
      st.deathStyle = ['back', 'front', 'side', 'slump', 'spin'][rng.int(0, 4)];
      st.deathT = 0;
      // Lay them down (the fall, run to the end in one go).
      for (let k = 0; k < 240; k++) {
        st.deathT += 1 / 60;
        rig.update(1 / 60, st, true);
        if (k === 30 && rng.chance(0.35)) rig.sever(rng.chance(0.5) ? 'armL' : 'legR', rng.range(-1, 1), rng.range(-1, 1));
      }
      rig.update(0, st, true);
      const gun = weapon === 'pistol' || weapon === 'rifle' ? weapon : '';
      this.corpses.bake(rig, {
        name: names[i],
        gun,
        ammo: gun ? rng.int(2, gun === 'rifle' ? 20 : 9) : 0,
        torch: !!rig.torchItem,
        radio: true,
        tape: rng.chance(0.7) ? tape(rng, log, names[i], cs, 'strider') : null,
        notes: null,
        scientist: false,
        searched: false,
      }, this._player);
      // The pooled bits of the temporary body (what it dropped) go; the corpse has its own.
      for (const d of rig._drops) this._scene.remove(d.obj);
    }
  }

  /**
   * A Strider drags away what it killed (in its jaws, the body scraping after it) to its nest,
   * or somewhere out of sight to start one. Anything it hears on the way makes it drop it.
   * @param {number} dt
   */
  _haul(dt) {
    for (let i = this._prey.length - 1; i >= 0; i--) {
      const p = this._prey[i];
      const m = p.m;
      const b = p.u.brain;
      const rig = this.rigs[m.index];
      if (!m.active || m.alive) {
        this._prey.splice(i, 1);
        continue;
      }
      // (Its body isn't a ragdoll until it's been drawn falling.)
      if (!rig._rag) continue;
      if (!p.haul) {
        p.t -= dt;
        if (p.t > 0) continue;
        if (p.t < -12 || m._dragged || !b.active || b.state === SSTATE.DEAD) {
          this._prey.splice(i, 1);
          continue;
        }
        // It has wandered off since (or is not near it any more): leave the body where it is.
        if (Math.hypot(b.pos.x - m.pos.x, b.pos.z - m.pos.z) > S.nests.fetchRange) {
          this._prey.splice(i, 1);
          continue;
        }
        const nest = this.nests.nearest(m.pos.x, m.pos.z, S.nests.haulRange);
        p.dest = nest ? { x: nest.x + this.rng.range(-1.5, 1.5), z: nest.z + this.rng.range(-1.5, 1.5) } : awayFrom(this.grid, m.pos.x, m.pos.z, this._player.x, this._player.z, 12, this.rng);
        // First it goes to the body...
        if (!p.dest || !b.haul(m.pos.x, m.pos.z)) continue;
        p.haul = true;
        p.grabbed = false;
        m._dragged = true;
        continue;
      }
      // ...and only takes hold once it's there.
      if (!p.grabbed) {
        const near = Math.hypot(b.pos.x - m.pos.x, b.pos.z - m.pos.z);
        if (!b.active || b.state === SSTATE.DEAD) {
          p.grabbed = false;
          rig.drag(null);
          m._dragged = false;
          this._prey.splice(i, 1);
          continue;
        }
        if (near < S.nests.grabRange) {
          p.grabbed = true;
          if (!b.haul(p.dest.x, p.dest.z)) {
            m._dragged = false;
            this._prey.splice(i, 1);
            continue;
          }
          this.bus.emit('director:log', `a Strider is dragging ${m.name} away`);
        } else if (!b.hauling) {
          // Interrupted on the way (something it heard): it never got to it.
          m._dragged = false;
          this._prey.splice(i, 1);
        }
        continue;
      }
      if (!b.active || b.state === SSTATE.DEAD || !b.hauling) {
        rig.drag(null);
        rig._rag.moved = false;
        m._dragged = false;
        m._home = true;
        if (b.active && Math.hypot(m.pos.x - p.dest.x, m.pos.z - p.dest.z) < 4) this.nests.feed(m.pos.x, m.pos.z);
        this._prey.splice(i, 1);
        continue;
      }
      const fx = -Math.sin(b.yaw);
      const fz = -Math.cos(b.yaw);
      _drag.x = b.pos.x + fx * 0.7;
      _drag.y = b.pos.y + 0.55;
      _drag.z = b.pos.z + fz * 0.7;
      _drag.sx = -fz;
      _drag.sz = fx;
      rig.drag(_drag, 'jaws');
      m._smear = (m._smear || 0) + b.speed * dt;
      if (m._smear > 0.4) {
        m._smear = 0;
        this.blood.splat(m.pos.x, m.pos.y, m.pos.z, this.rng.range(0.2, 0.34));
        if (this.rng.chance(0.25)) this._soundAt('drag', m.pos.x, m.pos.y, m.pos.z);
      }
    }
  }

  // ------------------------------------------------------------------------------------------
  // What they say, throw, drag, and study
  // ------------------------------------------------------------------------------------------

  /** Someone says something out loud (the game shows it if the player's near enough). */
  say(m, text) {
    const s = this._say;
    s.text = text;
    s.name = m.scientist ? `Dr. ${m.name}` : m.name;
    s.x = m.pos.x;
    s.z = m.pos.z;
    s.dist = Math.hypot(m.pos.x - this._player.x, m.pos.z - this._player.z);
    this.bus.emit('hazmat:say', s);
  }

  /**
   * Someone living near enough, in front of the player, to talk to (or null).
   * @param {THREE.Vector3} p @param {THREE.Vector3} fwd
   * @returns {HazmatMember | null}
   */
  npcNear(p, fwd) {
    let best = null;
    let bestD = H.talkRange;
    for (const sq of this.teams) {
      if (!sq.active) continue;
      for (const m of sq.members) {
        if (!m.active || !m.alive || m.offscreen) continue;
        const dx = m.pos.x - p.x;
        const dz = m.pos.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > bestD || Math.abs(m.pos.y - p.y) > 1.5) continue;
        if (d > 0.9 && (dx * fwd.x + dz * fwd.z) / d < 0.45) continue;
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  /**
   * Talk to someone. What they say depends on who they are and what they're in the middle of: busy
   * or afraid, hurt, hostile, mad, a guard, a scientist (the one with the keycard, too), or a
   * patrol (who offer to take you back to the outpost with them, if they trust you).
   * @param {HazmatMember} m
   */
  talkTo(m) {
    const sq = m.team;
    if (!m.alive || !sq) return;
    const pick = (list) => list[Math.floor(m.rng.next() * list.length)];
    if (m.mad) {
      sq.say(m, 'mad');
      return;
    }
    const s = sq.state;
    if (s === HZ.FIGHT || s === HZ.FLEE || s === HZ.ALERT || s === HZ.DEFEND || m._boltT > 0) {
      this.say(m, pick(SAY.busy));
      return;
    }
    if (this.rep >= H.repHostile) {
      this.say(m, pick(SAY.hostile));
      return;
    }
    if (this.rep >= H.repWary) {
      sq.say(m, 'back');
      return;
    }
    // A chat: they stop what they're doing and turn to you.
    if (m.errand) sq._dropErrand(m);
    m._talkT = m.rng.range(3.5, 5.5);
    m.hasTarget = false;
    m.speed = 0;
    m.action = 'talk';
    m.actionT = 0;
    if (m.hasKey) {
      this.keyTalk(m);
      return;
    }
    if (m.hurt) this.say(m, pick(SAY.hurt));
    else if (m.scientist) this.say(m, pick(SAY.staff));
    else if (sq.isCrew) this.say(m, pick(SAY.crew));
    else if (!sq.escort && sq.calm) {
      // A patrol: they'll take you home with them.
      sq._startEscort();
      this.say(m, '"Come with us. We are heading back to the outpost. Stay close."');
    } else this.say(m, pick(sq.escort ? SAY.escort : SAY.team));
    this.bus.emit('director:log', `you talked to ${m.name}`);
  }

  /**
   * The player has come up to talk to the scientist with the keycard. If they've earned their
   * trust (brought a team home, and never turned on anyone) it's handed over; otherwise not.
   * @param {HazmatMember} m
   */
  keyTalk(m) {
    if (this.rep < H.repWary && this.deeds.escorted > 0 && this.deeds.killed === 0) {
      m.hasKey = false;
      this.keyState = 'taken';
      this.say(m, '"Take this. It opens the lobby doors, at the north end of the building. Go. And you never got it from me."');
      this.bus.emit('player:keycard', m.name);
      this.bus.emit('director:log', `Dr. ${m.name} gave you the keycard`);
    } else {
      this.say(m, this.deeds.killed > 0 ? '"I know what you did. Stay away from me."' : '"I have a card that opens the lobby doors. I cannot hand it to someone I do not know. Not down here."');
    }
  }

  /** Blood (or tar) on someone's suit. @param {HazmatMember} m @param {any[]} zones @param {number} amt @param {boolean} [black] */
  stain(m, zones, amt, black = false) {
    const rig = this.rigs[m.index];
    if (rig) rig.stain(zones, amt, black);
  }

  /**
   * Now and then, while it's quiet, someone goes to a machine: the crew see to the generator and
   * the breakers when they've been left off; scientists (and the crew, less) get a drink, a look at
   * a terminal or the board.
   * @param {HazmatSquad} sq
   * @returns {boolean} whether someone set off
   */
  chore(sq) {
    const M = this.machines;
    const idle = (m) => m.alive && !m.errand && !m.hurt && !m.carry && !m.mad && !(m._talkT > 0) && !(m._boltT > 0) && !m.offscreen;
    const go = (m, t, act, dur, line) => {
      const sp = M.spot(t);
      t.busy = 40;
      if (line) this.say(m, line);
      m.errand = {
        x: sp.x,
        z: sp.z,
        r: 0.8,
        act,
        dur,
        face: { pos: { x: M.lx(t), z: M.lz(t) } },
        pitch: -0.1,
        limit: 70,
        abort: () => { t.busy = 0; },
        done: () => {
          t.busy = 0;
          M.npcUse(t);
        },
      };
      return true;
    };
    // A dead Strider: the team out in the halls goes to look at it.
    if (this._fieldStudy(sq, idle)) return true;
    // A torn-off limb lying about: someone bags it and takes it away.
    if (this._cleanUp(sq, idle)) return true;
    if (!M || !M.list) return false;
    // Trouble first (the crew: the power's out, a breaker is tripped).
    const trouble = sq.isCrew ? M.trouble : null;
    if (trouble && trouble.busy <= 0) {
      let who = null;
      let best = 80;
      for (const m of sq.members) {
        if (!idle(m) || m.scientist) continue;
        const d = Math.hypot(m.pos.x - M.lx(trouble), m.pos.z - M.lz(trouble));
        if (d < best) {
          best = d;
          who = m;
        }
      }
      if (who) {
        const gen = trouble.kind === 'generator';
        return go(who, trouble, gen ? 'repair' : 'reach', gen ? 6 : 2.5, gen ? '"Power is out! I am on the generator."' : '"Somebody tripped the breakers. Resetting."');
      }
    }
    sq._choreCool = (sq._choreCool || 12) - 1;
    if (sq._choreCool > 0 || !(sq === this.staff || sq === this.crew)) return false;
    sq._choreCool = 18 + Math.floor(sq.rng.next() * 20);
    const pool = sq === this.staff ? ['vending', 'cooler', 'terminal', 'board', 'map'] : ['cooler', 'terminal'];
    const who = sq.members.filter((m) => idle(m) && (sq === this.staff ? m.scientist : true));
    if (!who.length) return false;
    const m = who[Math.floor(sq.rng.next() * who.length)];
    const kind = pool[Math.floor(sq.rng.next() * pool.length)];
    const t = M.nearest([kind], m.pos.x, m.pos.z, 35, (q) => q.kind !== 'vending' || q.left > 0);
    if (!t) return false;
    const act = t.kind === 'terminal' ? 'type' : t.kind === 'board' || t.kind === 'map' ? 'point' : 'reach';
    return go(m, t, act, t.kind === 'terminal' ? 5 : t.kind === 'board' || t.kind === 'map' ? 3.5 : 2.6, null);
  }

  /**
   * A team on patrol comes across a dead Strider: one covers the halls with their gun up, another
   * goes down beside it and looks it over (their tool, if they've one: pictures, a scan, notes;
   * then a sample) from a few sides, and tells the others. (The base's own scientists do a proper
   * job of it: see _study.)
   * @param {HazmatSquad} sq @param {(m: HazmatMember) => boolean} idle
   */
  _fieldStudy(sq, idle) {
    if (!this.striders || sq === this.staff || sq === this.crew || sq.isCrew) return false;
    const L = sq.lead;
    if (!L || !L.alive) return false;
    for (const u of this.striders.units) {
      const b = u.brain;
      if (!b.active || b.state !== SSTATE.DEAD || u.studied || b.stateTime < 4) continue;
      if (Math.hypot(b.pos.x - L.pos.x, b.pos.z - L.pos.z) > 30) continue;
      const free = sq.members.filter(idle);
      if (!free.length) return false;
      const guard = free.find((m) => m.gun);
      const who = free.find((m) => m !== guard && m.tool) || free.find((m) => m !== guard) || free[0];
      u.studied = true;
      let over = false;
      const release = () => {
        over = true;
        u.studied = false;
        u.studyDone = true;
      };
      const alive = () => !over && b.state === SSTATE.DEAD && b.active;
      const dx = L.pos.x - b.pos.x;
      const dz = L.pos.z - b.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const body = { pos: b.pos };
      if (guard && guard !== who) {
        guard.errand = {
          x: b.pos.x + (dx / d) * 4,
          z: b.pos.z + (dz / d) * 4,
          r: 0.8,
          act: 'cover',
          dur: 60,
          face: { pos: { x: b.pos.x + (dx / d) * 16, z: b.pos.z + (dz / d) * 16 } },
          pitch: 0,
          limit: 80,
          check: alive,
        };
      }
      const tool = who.tool && TOOL_ACTION[who.tool];
      const steps = [['inspect', 4, 2.0, 0.9], [tool || 'point', 5, -0.9, 2.0], ['inspect', 4, 0.6, -2.0]];
      const next = (k) => {
        if (k >= steps.length) {
          release();
          this.stain(who, ['hands', 'arms'], 0.6, true);
          this.say(who, '"Sample taken. It was not alone, and it is not going to be the last."');
          this.bus.emit('director:log', `${who.name} looked over a dead Strider`);
          return;
        }
        const [act, dur, ox, oz] = steps[k];
        who.errand = {
          x: b.pos.x + ox,
          z: b.pos.z + oz,
          r: 0.6,
          act,
          dur,
          face: body,
          pitch: -0.45,
          limit: 70,
          check: alive,
          abort: release,
          start: () => {
            if (k === 0) this.say(who, '"Hold there. Nobody touch it. Nobody breathe on it."');
            this.sound(act === 'clipboard' ? 'write' : 'scan', who);
          },
          done: () => next(k + 1),
        };
      };
      next(0);
      if (guard && guard !== who) this.say(guard, '"Make it quick. Where there is one..."');
      this.bus.emit('director:log', `${who.name} goes to look at a dead Strider`);
      return true;
    }
    return false;
  }

  /**
   * Where a torn-off part is taken: to where the dead are laid (the base's corner) if that's in
   * reach, else beside one of their own dead, else to the nearest wall, else they set it down.
   * @param {HazmatSquad} sq @param {HazmatMember} who
   */
  _partHome(sq, who) {
    const spot = (x, z) => {
      for (let k = 0; k < 8; k++) {
        const px = x + this.rng.range(-1.5, 1.5);
        const pz = z + this.rng.range(-1.5, 1.5);
        if (!this.collision.overlaps(px, pz, 0.3)) return { x: px, z: pz };
      }
      return { x, z };
    };
    const home = this.morgue(sq);
    if (home) return spot(home.x, home.z);
    let near = null;
    let best = 40;
    for (const m of sq.members) {
      if (m.alive || !m.active) continue;
      const d = Math.hypot(m.pos.x - who.pos.x, m.pos.z - who.pos.z);
      if (d < best) {
        best = d;
        near = m;
      }
    }
    if (near) return spot(near.pos.x, near.pos.z);
    const w = nearestWall(this.grid, who.pos.x, who.pos.z, 8);
    if (w) return { x: w.sx, z: w.sz };
    return { x: who.pos.x, z: who.pos.z };
  }

  /** Set the part they're carrying down at (x, z), where it stays. @param {HazmatMember} who @param {THREE.Object3D} o */
  _layPart(who, o, x, z) {
    who._holding = null;
    this.rigs[who.index].dropPart(o, x, this.grid.floorAt(x, z), z, this.rng.range(0, TAU));
    this.keptParts.push(o);
    while (this.keptParts.length > 24) this.keptParts.shift().removeFromParent();
    this.stain(who, ['hands'], 0.3);
    this.sound('murmur', who);
  }

  /**
   * Someone (not a scientist) who's free goes to the nearest torn-off part that has come to rest,
   * kneels, bags it, and it's gone.
   * @param {HazmatSquad} sq @param {(m: HazmatMember) => boolean} idle
   */
  _cleanUp(sq, idle) {
    // (Parts whose body was reused, or that have been cleared, are forgotten.)
    this.looseParts = this.looseParts.filter((q) => q.obj.parent);
    if (!this.looseParts.length) return false;
    let pick = null;
    let who = null;
    let best = 30;
    for (const q of this.looseParts) {
      if (q.claimed || this.time - q.t < 5) continue;
      for (const m of sq.members) {
        if (!idle(m) || m.scientist) continue;
        const d = Math.hypot(m.pos.x - q.obj.position.x, m.pos.z - q.obj.position.z);
        if (d < best) {
          best = d;
          pick = q;
          who = m;
        }
      }
    }
    if (!pick || !who) return false;
    const o = pick.obj;
    pick.claimed = true;
    const at = { pos: { x: o.position.x, z: o.position.z } };
    who.errand = {
      x: at.pos.x,
      z: at.pos.z,
      r: 0.8,
      act: 'inspect',
      dur: 2.2,
      face: at,
      pitch: -0.6,
      limit: 60,
      check: () => !!o.parent,
      abort: () => { pick.claimed = false; },
      start: () => this._soundAt('murmur', at.pos.x, who.pos.y, at.pos.z),
      done: () => {
        // Up in both arms, and off to where the dead are laid.
        if (pick.rig) pick.rig.releaseDrop(o);
        this.rigs[who.index].holdPart(o);
        who._holding = o;
        this.stain(who, ['hands', 'chest'], 0.6);
        this.say(who, '"I have got this one. We are not leaving pieces of people lying about."');
        const dest = this._partHome(sq, who);
        const lay = (x, z) => this._layPart(who, o, x, z);
        who.errand = {
          x: dest.x,
          z: dest.z,
          r: 0.9,
          act: 'inspect',
          dur: 1.6,
          walk: H.walkSpeed * 0.85,
          pitch: -0.5,
          limit: 120,
          check: () => who.alive,
          abort: () => lay(who.pos.x + 0.5, who.pos.z),
          done: () => lay(dest.x, dest.z),
        };
        this.bus.emit('director:log', `${who.name} took a body part away`);
      },
    };
    return true;
  }

  /**
   * A bed in the medical bay for someone hurt (the nearest free one within reach), or null. The
   * patient walks to its foot, lies down on it (`errand()`, then `off()` when it's over), and
   * whoever treats them stands at its side (`side`).
   * @param {HazmatMember} p
   */
  bedFor(p) {
    const M = this.machines;
    if (!M || !M.list) return null;
    const t = M.nearest(['bed'], p.pos.x, p.pos.z, 90);
    if (!t) return null;
    t.busy = 120;
    const cx = M.lx(t);
    const cz = M.lz(t);
    // Its long side runs north-south (the head to the south wall): the foot is to the north.
    const foot = { x: cx, z: cz - 1.5 };
    const off = () => {
      p._lie = 0;
      t.busy = 0;
    };
    return {
      centre: { x: cx, z: cz },
      side: { x: cx + 0.85, z: cz },
      off,
      /** The patient's errand: to the foot, then onto the bed. */
      errand: (extra) => ({
        x: foot.x,
        z: foot.z,
        r: 0.6,
        act: 'lie',
        limit: 90,
        start: () => {
          // On the bed: their feet just past its end, the rest of them along it.
          p.pos.x = cx;
          p.pos.z = cz - 1.05;
          p.pos.y = this.grid.floorAt(cx, cz);
          p.yaw = 0;
          p._lie = 1;
          M.npcUse(t);
        },
        abort: off,
        ...extra,
      }),
    };
  }

  /**
   * A hurt one with no one to help goes to a first-aid cabinet, if there's one near.
   * @param {HazmatMember} p @param {() => void} done what's done when they're patched up
   * @returns {boolean} whether they set off
   */
  firstAidFor(p, done) {
    const M = this.machines;
    if (!M || !M.list) return false;
    const t = M.nearest(['firstaid'], p.pos.x, p.pos.z, 45, (q) => q.left > 0);
    if (!t) return false;
    const sp = M.spot(t);
    t.busy = 30;
    p.errand = {
      x: sp.x,
      z: sp.z,
      r: 0.8,
      act: 'inspect',
      dur: H.aidSeconds,
      face: { pos: { x: M.lx(t), z: M.lz(t) } },
      pitch: -0.2,
      limit: 80,
      abort: () => { t.busy = 0; },
      done: () => {
        t.busy = 0;
        t.left--;
        M.npcUse(t);
        done();
      },
    };
    return true;
  }

  /**
   * The player did something the crew wouldn't like (the power, a breaker): whoever's near and
   * calm notices, and holds it against them a little.
   * @param {number} x @param {number} z @param {number} k
   */
  machineWitness(x, z, k) {
    for (const sq of this.teams) {
      if (!sq.active) continue;
      for (const m of sq.members) {
        if (!m.active || !m.alive || m.scientist || Math.hypot(m.pos.x - x, m.pos.z - z) > 14) continue;
        this.say(m, '"Hey! Leave that alone!"');
        this.rep = Math.max(this.rep, Math.min(H.blameCap, this.rep + k));
        return;
      }
    }
  }

  /** What a terminal in the building will tell you about the keycard (or ''). */
  keyHint() {
    if (this.keyState === 'staff') {
      const m = this.staff.members.find((o) => o.hasKey);
      return m ? `"CARD LOG: exit card signed out to Dr. ${m.name}. Not returned. Ask them."` : '';
    }
    if (this.keyState === 'body') return '"CARD LOG: exit card last scanned on someone who did not make it. Check the dead."';
    return '';
  }

  /**
   * A footstep: through blood (or tar) it picks some up, and the next dozen steps leave it.
   * @param {HazmatMember} m
   */
  stepPrint(m) {
    if (!m.alive) return;
    const y = m.pos.y;
    if (this.blood.wetAt(m.pos.x, m.pos.z)) {
      if (!(m._sole > 0.5)) this.stain(m, ['feet'], 0.55);
      m._sole = 1;
      m._soleBlack = false;
    } else if (this.blackBlood.wetAt(m.pos.x, m.pos.z)) {
      if (!(m._sole > 0.5)) this.stain(m, ['feet'], 0.55, true);
      m._sole = 1;
      m._soleBlack = true;
    }
    if (!(m._sole > 0.09)) return;
    m._stepN = (m._stepN || 0) + 1;
    this.footprints.add(m.pos.x, y, m.pos.z, m.yaw, m._stepN % 2 === 0, m._sole, !!m._soleBlack);
    m._sole *= 0.87;
  }

  /** The player's step (the same, for their own shoes). */
  playerStep(x, y, z, yaw, left) {
    if (this.blood.wetAt(x, z)) {
      this._psole = 1;
      this._pblack = false;
    } else if (this.blackBlood.wetAt(x, z)) {
      this._psole = 1;
      this._pblack = true;
    }
    if (!(this._psole > 0.09)) return;
    this.footprints.add(x, y, z, yaw, left, this._psole, this._pblack);
    this._psole *= 0.87;
  }

  /** Throw a flare or a radio lure from someone's hand. */
  throwGadget(m, kind, x, z) {
    m.action = 'point';
    m.actionT = 0;
    m._waveT = 0.8;
    m.lookAt(x, z, 0.8, 0.2);
    this.sound('throw', m);
    this.gadgets.throw(kind, m.pos.x - Math.sin(m.yaw) * 0.3, m.pos.y + 1.45, m.pos.z - Math.cos(m.yaw) * 0.3, x, z);
    this.bus.emit('director:log', `${m.name} threw a ${kind === 'flare' ? 'flare' : 'radio to draw it off'}`);
  }

  /**
   * A body dragged by the ankles behind someone (or let go: by null): it slides along the floor
   * after them, leaving a smear.
   * @param {HazmatMember} body @param {HazmatMember | null} by
   */
  dragBody(body, by) {
    const rig = this.rigs[body.index];
    if (!by) {
      rig.drag(null);
      if (body._dragger) body._dragger._hauling = false;
      body._dragger = null;
      if (rig._rag) rig._rag.moved = false;
      return;
    }
    const fx = -Math.sin(by.yaw);
    const fz = -Math.cos(by.yaw);
    // Stooped, hands down and back on the ankles: each ankle is held at the hand it's in.
    by._hauling = true;
    body._dragger = by;
    _drag.hands = null;
    const hr = this.rigs[by.index];
    if (hr && !by.offscreen) {
      hr.handsAt(_hl, _hr);
      const floor = by.pos.y + 0.12;
      _hl.y = Math.max(_hl.y, floor);
      _hr.y = Math.max(_hr.y, floor);
      _drag.hands = _hands;
    }
    _drag.x = by.pos.x - fx * 0.55;
    _drag.y = by.pos.y + 0.5;
    _drag.z = by.pos.z - fz * 0.55;
    _drag.sx = -fz;
    _drag.sz = fx;
    rig.drag(_drag);
    body._smear = (body._smear || 0) + by.speed / 60;
    if (body._smear > 0.45) {
      body._smear = 0;
      this.blood.splat(body.pos.x, body.pos.y, body.pos.z, 0.22 + this.rng.range(0, 0.12));
      if (this.rng.chance(0.3)) this.sound('drag', by);
    }
  }

  /** Where the dead are laid: a corner of the base (for a team, only if it's near enough). */
  morgue(sq) {
    const b = this.base;
    if (!b) return null;
    const x = (b.x1 - 2.5) * TILE - this.grid.originX;
    const z = (b.z1 - 2.5) * TILE - this.grid.originZ;
    if (!this.grid.isLoaded(this.grid.tileX(x), this.grid.tileZ(z))) return null;
    if (sq && !sq.isCrew && sq.lead && Math.hypot(sq.lead.pos.x - x, sq.lead.pos.z - z) > H.dragRange) return null;
    const out = this._morgue || (this._morgue = { x: 0, z: 0 });
    out.x = x;
    out.z = z;
    return out;
  }

  /** Home for a team taking someone in: just inside the base's way in nearest them, else its middle. */
  _homeAt() {
    return this.baseCentre();
  }

  /**
   * A Strider dead near the outpost: once it's quiet, a scientist goes out with a guard to look at
   * it (pictures, samples, notes) while the guard watches the halls.
   */
  _study(dt) {
    this._studyT -= dt;
    if (this._studyT > 0 || !this.striders) return;
    this._studyT = 2;
    const st = this.staff;
    const cr = this.crew;
    if (!st.active || !cr.active || !st.calm || !cr.calm) return;
    const home = this.baseCentre();
    if (!home) return;
    for (const u of this.striders.units) {
      const b = u.brain;
      if (!b.active || b.state !== SSTATE.DEAD || u.studied || b.stateTime < 4) continue;
      if (Math.hypot(b.pos.x - home.x, b.pos.z - home.z) > B.studyRange) continue;
      const sci = st.members.find((o) => o.alive && !o.errand && !o.hurt && !(o._talkT > 0));
      const guard = cr.members.find((o) => o.alive && o.armed && !o.errand && !o.hurt);
      if (!sci || !guard) return;
      u.studied = true;
      const dx = home.x - b.pos.x;
      const dz = home.z - b.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const ux = dx / d;
      const uz = dz / d;
      const body = { pos: b.pos };
      const release = () => {
        u.studied = false;
        u.studyDone = true;
      };
      // The guard: between it and the halls, facing out.
      guard.errand = {
        x: b.pos.x - ux * 2.2,
        z: b.pos.z - uz * 2.2,
        r: 0.6,
        act: 'cover',
        dur: 30,
        face: { pos: { x: b.pos.x - ux * 12, z: b.pos.z - uz * 12 } },
        pitch: 0,
        limit: 80,
        check: () => b.state === SSTATE.DEAD && b.active,
      };
      // The scientist: pictures, then samples, then notes, each from a different side.
      const steps = [['examine', 7, 1.1, 0.8], ['clipboard', 6, -0.8, 1.0], ['examine', 6, 0.4, -1.2]];
      const next = (k) => {
        if (k >= steps.length) {
          release();
          this.say(sci, '"Tissue samples, six. Get it on ice. Tell nobody what you saw."');
          this.bus.emit('director:log', `Dr. ${sci.name} studied a dead Strider`);
          return;
        }
        const [act, dur, ox, oz] = steps[k];
        sci.errand = {
          x: b.pos.x + ox * 1.2,
          z: b.pos.z + oz * 1.2,
          r: 0.5,
          act,
          dur,
          face: body,
          pitch: -0.45,
          limit: 70,
          check: () => b.state === SSTATE.DEAD && b.active,
          abort: release,
          start: () => {
            if (k === 0) this.say(sci, '"Don\'t touch it. Don\'t anybody touch it."');
            this.sound(k === 1 ? 'write' : 'scan', sci);
          },
          done: () => next(k + 1),
        };
      };
      next(0);
      this.say(guard, '"Doctor, make it quick. Where there\'s one..."');
      this.bus.emit('director:log', 'a scientist goes out to a dead Strider');
      return;
    }
  }

  // ------------------------------------------------------------------------------------------
  // The player: shots, bodies, the radio
  // ------------------------------------------------------------------------------------------

  /**
   * One of the player's shots found something.
   * @param {{ kind: 'strider'|'tall'|'hazmat', unit?: any, m?: HazmatMember }} target
   * @param {number} fromX @param {number} fromZ where the shot came from @param {string} gun
   */
  playerShot(target, fromX, fromZ, gun, pellets = 1, dist = 0) {
    _shooter.pos.x = fromX;
    _shooter.pos.z = fromZ;
    _shooter.gun = gun;
    const SG = CONFIG.player.gun.shotgun;
    // A shotgun's pellets that all found the same thing: each one counts.
    const blast = gun === 'shotgun' && pellets >= SG.blastPellets && dist < SG.blastRange;
    if (target.kind === 'hazmat') {
      const m = /** @type {HazmatMember} */ (target.m);
      if (!m.alive) return;
      // Shoot one of them and they all know about it.
      this.rep = Math.max(this.rep, H.repHostile + 0.8);
      if (blast) {
        // Blown apart: it kills outright, throws them back, and takes bits of them with it.
        m._blast = Math.min(1, 0.35 + pellets / 9 + Math.max(0, 1 - dist / SG.blastRange) * 0.5);
        m.hp = 0;
      } else if (gun === 'shotgun' && pellets >= 2) m.hp -= 1;
      this.wound(m, 'player', 0, fromX, fromZ);
      if (m.alive) m.team.onHurt(m, 'player', 0, fromX, fromZ);
      return;
    }
    // (Against the monsters, each pellet is a hit, up to a few.)
    if (pellets > 1 && target.kind !== 'hazmat') {
      for (let i = 1; i < Math.min(pellets, 4); i++) this.playerShot(target, fromX, fromZ, 'pistol', 1, dist);
    }
    if (target.kind === 'tall') {
      const b = this.brain;
      const res = b.shotByPlayer(fromX, fromZ);
      if (res === 'none') return;
      const t = this._threatPool[this._threatPool.length - 1];
      t.kind = 'tall';
      t.x = b.pos.x;
      t.y = b.pos.y;
      t.z = b.pos.z;
      this._bleed(t, _shooter, res);
      return;
    }
    const u = target.unit;
    const res = u.brain.takeHit(fromX, fromZ);
    if (res === 'none') return;
    u.rig.jolt();
    const t = this._threatPool[this._threatPool.length - 1];
    t.kind = 'strider';
    t.x = u.brain.pos.x;
    t.y = u.brain.pos.y;
    t.z = u.brain.pos.z;
    this._bleed(t, _shooter, res);
  }

  /** Black blood out of a monster, the thwack, the noise (shared by their blows and yours). */
  _bleed(t, m, res) {
    const dx = t.x - m.pos.x;
    const dz = t.z - m.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const hy = t.y + (t.kind === 'tall' ? 1.7 : 1.9);
    this.blackBlood.burst(t.x - (dx / d) * 0.25, hy, t.z - (dz / d) * 0.25, dx / d, dz / d, m.gun ? 14 : 24, m.gun ? 2.8 : 2.2);
    if (m && m.index !== undefined && !m.gun) this.stain(m, ['arms', 'chest'], 0.5, true);
    if (res === 'dead') this.blackBlood.pool(t.x, t.y, t.z, 2.4);
    if (res === 'repelled') this.blackBlood.burst(t.x, hy, t.z, dx / d, dz / d, 30, 2.6);
    _hitEv.kind = t.kind;
    _hitEv.x = t.x;
    _hitEv.y = t.y + (t.kind === 'tall' ? 1.5 : 1.8);
    _hitEv.z = t.z;
    _hitEv.dist = Math.hypot(t.x - this._player.x, t.z - this._player.z);
    _hitEv.gun = m.gun;
    this.bus.emit('hazmat:hit', _hitEv);
    this.noise(t.x, t.z, H.noiseHit);
  }

  /**
   * The body in front of you, near enough to search (or lie down beside), or null.
   * @param {THREE.Vector3} p @param {THREE.Vector3} fwd ground-plane facing
   * @returns {HazmatMember | null}
   */
  bodyNear(p, fwd) {
    let best = null;
    let bestD = CONFIG.player.searchReach;
    for (const m of this.members) {
      if (!m.active || m.alive || m.deathT < 1.2) continue;
      const dx = m.pos.x - p.x;
      const dz = m.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bestD) continue;
      if (d > 0.6 && (dx * fwd.x + dz * fwd.z) / d < 0.5) continue;
      bestD = d;
      best = m;
    }
    return best;
  }

  /**
   * Go through a body's pockets: the torch (its batteries), the gun and what's left in it and on
   * them, the radio, a tape recorder, a scientist's notes. Whatever's taken is gone from the body.
   * @param {HazmatMember} m
   */
  /**
   * A gun lying on the floor in front of you, dropped by someone who died (on a body still in the
   * pool, or a frozen corpse), within `CONFIG.pickups.reach`.
   * @param {THREE.Vector3} p @param {THREE.Vector3} fwd flat facing
   * @returns {{ gun: string, x: number, z: number, m?: HazmatMember, corpse?: any } | null}
   */
  gunNear(p, fwd) {
    let best = null;
    let bestD = CONFIG.pickups.reach;
    const consider = (gun, x, z, src) => {
      const dx = x - p.x;
      const dz = z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bestD || (d > 0.6 && (dx * fwd.x + dz * fwd.z) / d < 0.4)) return;
      bestD = d;
      best = { gun, x, z, ...src };
    };
    for (const m of this.members) {
      if (!m.active || m.alive || !m.gun || m._gunTaken) continue;
      const it = this.rigs[m.index].weaponItem;
      if (!it || !it.visible) continue;
      it.getWorldPosition(_gunAt);
      consider(m.gun, _gunAt.x, _gunAt.z, { m });
    }
    for (const c of this.corpses.list) {
      if (c.loot.gun && c.gunObj && c.gunObj.visible) consider(c.loot.gun, c.gunObj.position.x, c.gunObj.position.z, { corpse: c });
    }
    return best;
  }

  /**
   * Pick a dropped gun up off the floor: it's gone from the body, and you get what was in it plus
   * the spare magazines they carried (searching the body afterwards won't give it again).
   * @param {{ m?: HazmatMember, corpse?: any }} f from `gunNear` @returns {{ gun: string, rounds: number }}
   */
  takeGroundGun(f) {
    const lm = H.lootMagazines;
    if (f.m) {
      const m = f.m;
      m._gunTaken = true;
      this.rigs[m.index].hideWeapon();
      const G = m.gun === 'rifle' ? H.rifle : H.pistol;
      return { gun: m.gun, rounds: Math.max(0, m.ammo) + G.magazine * this.rng.int(lm[0], lm[1]) };
    }
    const L = f.corpse.loot;
    const gun = L.gun;
    const G = gun === 'rifle' ? H.rifle : H.pistol;
    L.gun = '';
    f.corpse.gunObj.visible = false;
    return { gun, rounds: Math.max(0, L.ammo) + G.magazine * this.rng.int(lm[0], lm[1]) };
  }

  /**
   * Whoever alive is in the line of your aim (for hostility): within `range`, within the cone
   * (cosine) of the camera's direction, with nothing in between.
   * @param {THREE.Vector3} from @param {THREE.Vector3} dir unit @param {number} range @param {number} cosCone
   * @returns {HazmatMember | null}
   */
  aimedAt(from, dir, range, cosCone) {
    for (const m of this.members) {
      if (!m.active || !m.alive || m.offscreen) continue;
      const dx = m.pos.x - from.x;
      const dy = m.pos.y + 1.2 - from.y;
      const dz = m.pos.z - from.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > range || d < 0.3 || (dx * dir.x + dy * dir.y + dz * dir.z) / d < cosCone) continue;
      if (this.grid.lineOfSight(from.x, from.z, m.pos.x, m.pos.z)) return m;
    }
    return null;
  }

  search(m) {
    m.searched = true;
    const got = { battery: 0, flare: 0, lure: 0, gun: '', rounds: 0, radio: false, keycard: false, tape: /** @type {any} */ (null), notes: /** @type {any} */ (null) };
    const rig = this.rigs[m.index];
    if (rig.torchItem && rig.torchItem.visible && !m._torchTaken) {
      m._torchTaken = true;
      m.torch = 0;
      m.torchLife = 0;
      rig.hideTorch();
      got.battery = H.lootBattery;
    }
    if (m.gun && !m._gunTaken) {
      m._gunTaken = true;
      rig.hideWeapon();
      got.gun = m.gun;
      const G = m.gun === 'rifle' ? H.rifle : H.pistol;
      got.rounds = Math.max(0, m.ammo) + G.magazine * this.rng.int(H.lootMagazines[0], H.lootMagazines[1]);
    }
    if (!m.scientist) {
      got.radio = true;
      // Flares and a spare radio, on some of them.
      if (m.rng.chance(0.4)) got.flare = 1;
      if (m.rng.chance(0.2)) got.lure = 1;
    }
    if (m.hasKey) {
      m.hasKey = false;
      got.keycard = true;
    }
    if (m.hasTape && m.team) got.tape = tape(m.rng, m.team.story || [], m.name, m.team.callsign || 'OUTPOST 7', m.killedBy);
    if (m.scientist) got.notes = scientistNotes(m.rng, m.name);
    this.bus.emit('director:log', `you searched ${m.name}`);
    return got;
  }

  /**
   * The player calls for help on the radio: the nearest team that isn't busy (and doesn't hate
   * them) comes. @param {THREE.Vector3} p @returns {HazmatSquad | null} who's coming
   */
  playerCall(p) {
    if (this.rep >= H.repWary) return null;
    let best = null;
    let bestD = H.answerRange * 1.6;
    for (const sq of this.squads) {
      if (!sq.active || !sq.free) continue;
      const d = Math.hypot(sq.lead.pos.x - p.x, sq.lead.pos.z - p.z);
      if (d < bestD) {
        bestD = d;
        best = sq;
      }
    }
    if (!best) return null;
    best.respond(p.x, p.z);
    best.forPlayer = true;
    return best;
  }

  /** @param {HazmatMember} m */
  alive(m) {
    return !!m && m.active && m.alive;
  }

  /**
   * For the Tall One: the nearest living person it can see from (x, z), not within `avoidR` of
   * the player (the director keeps it away from them at times).
   * @returns {HazmatMember | null}
   */
  preyFor(x, z, range, avoidX, avoidZ, avoidR) {
    let best = null;
    let bestD = range;
    for (const sq of this.teams) {
      if (!sq.active) continue;
      for (const m of sq.members) {
        if (!m.alive || m.offscreen) continue;
        const d = Math.hypot(m.pos.x - x, m.pos.z - z);
        if (d >= bestD) continue;
        if (avoidR > 0 && Math.hypot(m.pos.x - avoidX, m.pos.z - avoidZ) < avoidR) continue;
        if (!this.grid.lineOfSight(x, z, m.pos.x, m.pos.z)) continue;
        best = m;
        bestD = d;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------------------------------
  // Sound and noise
  // ------------------------------------------------------------------------------------------

  /** A sound from someone (the game plays it). @param {string} kind @param {HazmatMember} m */
  sound(kind, m) {
    // No respirators and no radios in the building: they just talk.
    if (m.scientist) {
      if (kind === 'breath' || kind === 'pant' || kind === 'static') return;
      if (kind === 'chatter' || kind === 'clear' || kind === 'down' || kind === 'contact' || kind === 'murmur' || kind === 'ack') kind = 'talk';
      else if (kind === 'step' || kind === 'run') kind = 'shoe';
      else if (kind === 'cough') kind = 'coughOpen';
    }
    const p = this._player;
    const dist = Math.hypot(m.pos.x - p.x, m.pos.z - p.z);
    // On the radio, and the player has one: it comes out of their speaker, wherever they are.
    const speaker = this.radioListener && !m.scientist && RADIO_KINDS.has(kind) && dist > H.speakerBeyond;
    if (dist > H.maxDistance && !speaker) return;
    if (kind === 'breath' && dist > H.breathRange) return;
    _snd.speaker = speaker;
    _snd.kind = kind;
    _snd.x = m.pos.x;
    _snd.y = m.pos.y + (m.alive ? 1.6 : 0.3);
    _snd.z = m.pos.z;
    _snd.dist = dist;
    _snd.occluded = !this.grid.lineOfSight(m.pos.x, m.pos.z, p.x, p.z);
    _snd.voice = m.voice;
    _snd.who = m.index;
    _snd.open = !!m.scientist;
    _snd.by = m.killedBy || '';
    this.bus.emit('hazmat:sound', _snd);
  }

  /** A sound from a place rather than a person (something they dropped). */
  _soundAt(kind, x, y, z) {
    const p = this._player;
    const dist = Math.hypot(x - p.x, z - p.z);
    if (dist > H.maxDistance) return;
    _snd.kind = kind;
    _snd.x = x;
    _snd.y = y;
    _snd.z = z;
    _snd.dist = dist;
    _snd.occluded = !this.grid.lineOfSight(x, z, p.x, p.z);
    _snd.speaker = false;
    _snd.voice = 1;
    _snd.who = -1;
    _snd.open = false;
    _snd.by = '';
    this.bus.emit('hazmat:sound', _snd);
  }

  /** A gun went off: the bang, and a flash of light if it's near enough to matter. @param {HazmatMember} m */
  shot(m) {
    this.sound(m.gun, m);
    this._flash(m, 0.06, false);
    // Shots carry: any team near enough to hear will come.
    if (!this.calls.some((c) => c.sq === m.team && this.time - c.t < 5)) this.calls.push({ sq: m.team, x: m.pos.x, z: m.pos.z, kind: 'shots', t: this.time });
  }

  /**
   * Bodies lying about (anyone's): a team on patrol that sees one within 16 m it hasn't looked at
   * yet goes over to it.
   */
  _findBodies() {
    const bodies = this._bodies || (this._bodies = new Map());
    for (const m of this.members) {
      if (!m.active || m.alive) {
        bodies.delete(m);
        continue;
      }
      let b = bodies.get(m);
      if (!b) {
        b = { m, x: 0, z: 0, checked: new Set([m.team]) };
        bodies.set(m, b);
      }
      b.x = m.pos.x;
      b.z = m.pos.z;
    }
    if (!bodies.size) return;
    for (const sq of this.squads) {
      if (!sq.active || !sq.free) continue;
      const L = sq.lead;
      for (const b of bodies.values()) {
        if (b.checked.has(sq) || b.m.deathT < 3) continue;
        if (Math.hypot(b.x - L.pos.x, b.z - L.pos.z) > 16 || !this.grid.lineOfSight(L.pos.x, L.pos.z, b.x, b.z)) continue;
        sq.checkBody(b);
        break;
      }
    }
  }

  /**
   * Teams on patrol answer calls on the radio from other teams near enough (a contact, shots,
   * someone down): the nearest free team goes, running. Once a second; calls go stale.
   */
  _answerCalls() {
    this.calls = this.calls.filter((c) => this.time - c.t < 25);
    if (!this.calls.length) return;
    for (const c of this.calls) {
      // The guards shouting, or the scientists screaming: the other half of the base hears.
      if (!c.alarmed && c.threat && (c.sq === this.crew || c.sq === this.staff)) {
        c.alarmed = true;
        const other = c.sq === this.crew ? this.staff : this.crew;
        if (other.active && other.aliveCount && Math.hypot(other.lead.pos.x - c.x, other.lead.pos.z - c.z) < B.alarmRange) other.alarm(c.threat);
      }
      if (c.answered) continue;
      let best = null;
      let bestD = H.answerRange;
      for (const sq of this.squads) {
        if (sq === c.sq || !sq.active || !sq.free) continue;
        // (A call from a team that's all dead is a Strider's mimicry: the nearest still answer.)
        const d = Math.hypot(sq.lead.pos.x - c.x, sq.lead.pos.z - c.z);
        if (d < bestD) {
          bestD = d;
          best = sq;
        }
      }
      if (!best) continue;
      c.answered = true;
      // The call for help goes out on the caller's radio; the answer follows.
      if (c.sq && c.sq.aliveCount) this.sound('callout', c.sq.lead);
      best.respond(c.x, c.z);
    }
  }

  /**
   * The player's muzzle flash (the same light as theirs).
   * @param {THREE.Vector3} o where @param {THREE.Vector3} d which way
   */
  playerFlash(o, d) {
    const F = this.flashLight;
    F.member = -2;
    F.t = 0.06;
    F.dur = 0.06;
    F.photo = false;
    F.px = o.x + d.x * 0.6;
    F.py = o.y + d.y * 0.6 - 0.15;
    F.pz = o.z + d.z * 0.6;
    F.dx = d.x;
    F.dy = d.y;
    F.dz = d.z;
  }

  /** A camera's flash. @param {HazmatMember} m */
  cameraFlash(m) {
    this.sound('photo', m);
    this.noise(m.pos.x, m.pos.z, H.noiseWalk);
    this._flash(m, 0.12, true);
  }

  _flash(m, dur, photo) {
    if (Math.hypot(m.pos.x - this._player.x, m.pos.z - this._player.z) > 60) return;
    const F = this.flashLight;
    F.member = m.index;
    F.t = dur;
    F.dur = dur;
    F.photo = photo;
  }

  /** A noise the Striders (and the Tall One) can hear. */
  noise(x, z, radius) {
    _noise.x = x;
    _noise.z = z;
    _noise.y = 0;
    _noise.radius = radius;
    this.bus.emit('noise', _noise);
  }

  // ------------------------------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------------------------------

  /**
   * Pose bodies, place beams and spot lights.
   * @param {number} dt frame time
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} fog haze density (beams fade into it)
   */
  render(dt, camera, fog) {
    this.marks.update();
    this.blood.update(dt);
    this.blackBlood.update(dt);
    // Stumps pump: a spurt with every beat, weaker as it goes.
    for (let i = this._spurts.length - 1; i >= 0; i--) {
      const sp = this._spurts[i];
      sp.t -= dt;
      sp.next -= dt;
      if (sp.t <= 0 || !sp.rig.root.visible) {
        this._spurts.splice(i, 1);
        continue;
      }
      if (sp.next > 0 || !sp.rig.stumpAt(sp.part, _stump)) continue;
      sp.next = this.rng.range(0.22, 0.42);
      const a = this.rng.range(0, Math.PI * 2);
      const k = Math.min(1, sp.t / 2);
      this.blood.burst(_stump.x, _stump.y, _stump.z, Math.cos(a), Math.sin(a), Math.ceil(9 * k) + 2, 0.8 + 1.4 * k);
    }
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pv);
    const cx = camera.position.x;
    const cz = camera.position.z;
    const T = H.torch;
    const cand = this._cand || (this._cand = []);
    cand.length = 0;
    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i];
      const rig = this.rigs[i];
      const beam = this.beams[i];
      if (!m.active) {
        rig.setVisible(false);
        beam.visible = false;
        continue;
      }
      const st = this.poses[i];
      st.x = m.pos.x;
      st.y = m.pos.y;
      st.z = m.pos.z;
      st.yaw = m.yaw;
      st.speed = m.speed;
      st.look = Math.max(-1.3, Math.min(1.3, wrapA(m.lookYaw - m.yaw)));
      st.lookPitch = m.lookPitch;
      const sq = m.team;
      st.ready = m.alive && (sq.state === HZ.FIGHT || (sq.state === HZ.DEFEND && m.armed)) ? 1 : 0;
      // Reeling from a blow: doubled over. Hurt: a limp from then on.
      st.action = m.alive ? (m.staggerT > 0 ? 'rest' : m.action) : '';
      if (rig._limp0 === undefined) rig._limp0 = rig.persona.limp;
      rig.persona.limp = m.hurt ? 0.4 : rig._limp0;
      st.carry = m.alive && m.carry;
      st.hold = m.alive && !!m._holding;
      st.lie = m.alive && !!m._lie;
      st.haul = m.alive && !!m._hauling;
      st.aim = m.alive && m.gun && m.action === 'cover' ? 1 : 0;
      st.fire = m.alive && m.muzzleT > 0 ? m.muzzleT : 0;
      st.reload = m.alive && m.reloadT > 0;
      st.swing = m.alive ? m.swing : -1;
      st.flinch = m.alive && m.staggerT > 0 ? m.staggerT / H.staggerSeconds : 0;
      st.dead = !m.alive;
      st.deathT = m.deathT;
      st.deathDir = m.deathDir;
      st.deathSide = m.deathSide;
      st.deathStyle = m.deathStyle || '';
      st.deathForce = m._blast ? 2 : m.killedBy === 'strider' ? 1.5 : 1;
      st.whole = m.alive && m._fresh;
      if (m._washed) {
        m._washed = false;
        rig.clearStains();
      }
      if (st.whole && m.severed) {
        m.severed = 0;
        if (m._kit) m.setGear(m._kit, m.tool);
        m._kit = '';
      }
      st.panic = sq.state === HZ.FLEE;
      const d = Math.hypot(m.pos.x - cx, m.pos.z - cz);
      _sphere.center.set(m.pos.x, m.pos.y + 0.9, m.pos.z);
      _sphere.radius = 1.4;
      const animate = d < H.animateDistance && _frustum.intersectsSphere(_sphere);
      rig.update(dt, st, animate);
      // Once a body's come to rest, that's where it is (for whoever comes to check on it).
      const rag = rig._rag;
      if (!m.alive && rag && m._dragged && rag.pins.length) {
        m.pos.x = rag.p[0];
        m.pos.z = rag.p[2];
      }
      if (!m.alive && rag && rag.asleep && !rag.moved) {
        rag.moved = true;
        m.pos.x = rag.p[0];
        m.pos.z = rag.p[2];
      }
      rig.setVisible(d < H.visibleDistance);
      const level = m.torch;
      rig.setLens(level > 0.05);
      if (level <= 0.05 || d > 60 || !rig.lightUsable) {
        beam.visible = false;
        continue;
      }
      rig.torch(animate, st, _pos, _dir);
      m._tx = _pos.x;
      m._ty = _pos.y;
      m._tz = _pos.z;
      m._dx = _dir.x;
      m._dy = _dir.y;
      m._dz = _dir.z;
      // The beam stops at the first wall (so it never shows through into the next room).
      const h = Math.hypot(_dir.x, _dir.z);
      let len = T.beamLength;
      if (h > 0.2) len = Math.min(len, this.grid.raycast(_pos.x, _pos.z, _dir.x / h, _dir.z / h, T.beamLength * h, true, false) / h);
      if (_dir.y < -0.05) len = Math.min(len, (_pos.y - m.pos.y + 0.05) / -_dir.y);
      len = Math.max(0.3, len);
      beam.visible = rig.root.visible;
      beam.position.copy(_pos);
      beam.quaternion.copy(_q.setFromUnitVectors(_down, _dir));
      const r = len * Math.tan(T.angleDeg * DEG * 0.8);
      beam.scale.set(r, len, r);
      const u = /** @type {THREE.ShaderMaterial} */ (beam.material).uniforms;
      u.uLevel.value = T.beamOpacity * level;
      u.uFog.value = fog;
      cand.push(i);
    }
    // Spot lights for the nearest torches (keep a lit one unless another is clearly nearer).
    cand.sort((a, b) => this._camD(a, cx, cz) - this._camD(b, cx, cz));
    const want = cand.slice(0, this.lightCount).filter((i) => this._camD(i, cx, cz) < 45);
    for (let k = 0; k < this.lightCount; k++) {
      const L = this.lights[k];
      if (L.member >= 0 && !want.includes(L.member)) L.member = -1;
    }
    for (const i of want) {
      if (this.lights.some((L, k) => k < this.lightCount && L.member === i)) continue;
      const free = this.lights.find((L, k) => k < this.lightCount && L.member < 0);
      if (free) free.member = i;
    }
    // The flash (a shot or a picture).
    const F = this.flashLight;
    if (F.t > 0 && F.member !== -1) {
      F.t -= dt;
      if (F.member >= 0) this.rigs[F.member].muzzlePoint(_pos, _dir);
      else {
        _pos.set(F.px, F.py, F.pz);
        _dir.set(F.dx, F.dy, F.dz);
      }
      F.light.position.copy(_pos);
      F.target.position.copy(_pos).addScaledVector(_dir, 4);
      F.target.updateMatrixWorld();
      if (F.photo) F.light.color.setRGB(0.92, 0.96, 1.0);
      else F.light.color.setRGB(H.flash.color[0], H.flash.color[1], H.flash.color[2]);
      F.light.intensity = H.flash.intensity * Math.max(0, F.t / F.dur) * (F.photo ? 1.3 : 1);
    } else {
      F.light.intensity = 0;
    }
    for (let k = 0; k < MAX_TORCH_LIGHTS; k++) {
      const L = this.lights[k];
      if (k >= this.lightCount || L.member < 0) {
        L.light.intensity = 0;
        continue;
      }
      const m = this.members[L.member];
      L.light.position.set(m._tx, m._ty, m._tz);
      L.target.position.set(m._tx + m._dx * 5, m._ty + m._dy * 5, m._tz + m._dz * 5);
      L.target.updateMatrixWorld();
      L.light.intensity = T.intensity * m.torch;
    }
  }

  _camD(i, cx, cz) {
    const m = this.members[i];
    return Math.hypot(m.pos.x - cx, m.pos.z - cz);
  }

  // ------------------------------------------------------------------------------------------
  // Admin / debug
  // ------------------------------------------------------------------------------------------

  /** The nearest team's leader (or anyone left), or null. @param {THREE.Vector3} p */
  nearest(p) {
    let best = null;
    let bestD = Infinity;
    for (const sq of this.teams) {
      if (!sq.active) continue;
      for (const m of sq.members) {
        if (!m.active) continue;
        const d = Math.hypot(m.pos.x - p.x, m.pos.z - p.z) - (m.alive ? 20 : 0);
        if (d < bestD) {
          bestD = d;
          best = m;
        }
      }
    }
    return best;
  }

  /**
   * Admin: send a team to a spot ahead of the player (in view), heading their way.
   * @param {THREE.Vector3} player @param {THREE.Vector3} fwd
   */
  summonNear(player, fwd) {
    let sq = this.squads.find((s) => !s.active);
    if (!sq) {
      sq = this.squads[0];
      sq.despawn();
    }
    const n = this.rng.int(H.squadSize[0], H.squadSize[1]);
    const reach = this.grid.raycast(player.x, player.z, fwd.x, fwd.z, 16, true, true);
    for (let d = Math.min(14, reach - 1); d >= 3; d -= 1) {
      const x = player.x + fwd.x * d;
      const z = player.z + fwd.z * d;
      const spots = teamSpots(this.grid, this.collision, this.grid.tileX(x), this.grid.tileZ(z), n);
      if (!spots) continue;
      this._spawnTeam(sq, spots, Math.atan2(fwd.x, fwd.z));
      return true;
    }
    return false;
  }

  /**
   * The base crew: sent to their posts when you come near the base (only while none of the
   * posts is in sight, so nobody appears in front of you), gone again when you're far away.
   */
  _crewUpkeep(dt, ctx, base, baseD) {
    const crew = this.crew;
    if (!base) return;
    if (crew.active) {
      if (baseD > B.crewLeaveRange && !crew.members.some((m) => m.seen)) {
        this._bake(crew);
        crew.despawn();
      }
      return;
    }
    this._crewRetry -= dt;
    if (baseD > B.crewRange || this._crewRetry > 0) return;
    this._crewRetry = 1;
    const posts = this.crewPosts();
    if (!posts) return;
    const p = ctx.player;
    for (const q of posts.list) {
      if (!this.grid.isLoaded(this.grid.tileX(q.x), this.grid.tileZ(q.z))) return;
      if (Math.hypot(q.x - p.x, q.z - p.z) < 60 && this.grid.lineOfSight(p.x, p.z, q.x, q.z)) return;
    }
    this._startCrew(posts);
  }

  /**
   * Admin: have the base crew at work right now, even in plain sight (once the base is loaded).
   * @returns {boolean} whether they're there
   */
  summonCrew() {
    if (this.crew.active) return true;
    const posts = this.crewPosts();
    if (!posts) return false;
    for (const q of posts.list) if (!this.grid.isLoaded(this.grid.tileX(q.x), this.grid.tileZ(q.z))) return false;
    this._startCrew(posts);
    return true;
  }

  /** @param {{ list: any[], shelter: { x: number, z: number } }} posts */
  _startCrew(posts) {
    this.crew.spawnCrew(posts.list, posts.shelter);
    this.bus.emit('director:log', `the Async base crew (${posts.list.length}) at work`);
  }

  /**
   * The building's scientists: at work when you come near the building (only while none of
   * their places is in sight), gone again when you're far off and nobody's looking.
   */
  _staffUpkeep(dt, ctx) {
    const st = this.staff;
    const b = this.base;
    if (!b || !b.facility) return;
    const F = b.facility;
    const p = ctx.player;
    const d = Math.hypot(((F.x0 + F.x1) / 2) * TILE - this.grid.originX - p.x, ((F.z0 + F.z1) / 2) * TILE - this.grid.originZ - p.z);
    if (st.active) {
      if (d > B.staffLeaveRange && !st.members.some((m) => m.seen)) {
        this._bake(st);
        st.despawn();
      }
      return;
    }
    this._staffRetry -= dt;
    if (d > B.staffRange || this._staffRetry > 0) return;
    this._staffRetry = 1;
    const posts = this.staffPosts();
    if (!posts) return;
    for (const q of posts.list) {
      if (Math.hypot(q.x - p.x, q.z - p.z) < 60 && this.grid.lineOfSight(p.x, p.z, q.x, q.z)) return;
    }
    this._startStaff(posts);
  }

  /** Admin: the scientists at work right now, even in plain sight. @returns {boolean} */
  summonStaff() {
    if (this.staff.active) return true;
    const posts = this.staffPosts();
    if (!posts) return false;
    this._startStaff(posts);
    return true;
  }

  _startStaff(posts) {
    this.staff.spawnCrew(posts.list, posts.shelter, posts.spare);
    for (const m of this.staff.members) m.hasKey = false;
    if (this.keyState === 'staff' && this.staff.members.length) this.staff.members[0].hasKey = true;
    this.bus.emit('director:log', `the Async scientists (${posts.list.length}) at work`);
  }

  /**
   * Where the scientists can work (scene-local), read off the building's furniture: at the lab
   * benches (either side), desks, consoles, whiteboards and cabinets, the drinks machine and the
   * water cooler. Two of them talk in the lobby, one walks the rounds with notes; the rest take
   * stations, and the stations left over are where they move on to later.
   * @returns {{ list: any[], shelter: { x: number, z: number }, spare: any[] } | null} null until
   *   the whole building is loaded
   */
  staffPosts() {
    const b = this.base;
    if (!b || !b.facility) return null;
    const F = b.facility;
    const ox = this.grid.originX;
    const oz = this.grid.originZ;
    const CM = CHUNK_TILES * TILE;
    const stations = [];
    for (let cz = Math.floor(F.z0 / CHUNK_TILES); cz <= Math.floor((F.z1 - 1) / CHUNK_TILES); cz++) {
      for (let cx = Math.floor(F.x0 / CHUNK_TILES); cx <= Math.floor((F.x1 - 1) / CHUNK_TILES); cx++) {
        const c = this.grid.chunk(cx, cz);
        if (!c) return null;
        for (let i = 0; i < c.furnCount; i++) {
          const spec = STAFF_AT[c.furnType[i]];
          if (!spec) continue;
          const wx = cx * CM + c.furnX[i];
          const wz = cz * CM + c.furnZ[i];
          const tx = Math.floor(wx / TILE);
          const tz = Math.floor(wz / TILE);
          if (tx < F.x0 || tz < F.z0 || tx >= F.x1 || tz >= F.z1) continue;
          const yaw = c.furnRot[i];
          const fx = -Math.sin(yaw);
          const fz = -Math.cos(yaw);
          for (const side of spec.sides) {
            const x = wx + fx * side * spec.out - ox;
            const z = wz + fz * side * spec.out - oz;
            if (this.collision.overlaps(x, z, 0.26)) continue;
            stations.push({ x, z, yaw: side > 0 ? yaw + Math.PI : yaw, job: spec.job, armed: false });
          }
        }
      }
    }
    if (stations.length < 4) return null;
    // A fixed order per building, spread across the kinds of work.
    const rng = new Rng((F.x0 * 73856093) ^ (F.z0 * 19349663));
    for (let i = stations.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [stations[i], stations[j]] = [stations[j], stations[i]];
    }
    const kinds = ['lab', 'desk', 'type', 'lab', 'whiteboard', 'drink', 'desk', 'lab'];
    const list = [];
    const take = (job) => {
      const k = stations.findIndex((q) => q.job === job);
      return k >= 0 ? stations.splice(k, 1)[0] : null;
    };
    const at = (tx, tz) => ({ x: tx * TILE - ox, z: tz * TILE - oz });
    const lobby = F.plan.rooms.find((r) => r.kind === 'lobby');
    const lx = F.x0 + (lobby.x0 + lobby.x1) / 2;
    const lz = F.z0 + lobby.z0 + 2.5;
    // Two talking in the lobby, facing each other.
    list.push({ ...at(lx - 0.35, lz), yaw: -Math.PI / 2, job: 'chat', armed: false });
    list.push({ ...at(lx + 0.35, lz), yaw: Math.PI / 2, job: 'chat', armed: false });
    // One doing the rounds between four stations.
    const route = stations.slice(0, 4).map((q) => ({ x: q.x, z: q.z, yaw: q.yaw }));
    if (route.length) list.push({ ...route[0], job: 'rounds', armed: false, route });
    for (const job of kinds) {
      if (list.length >= B.staff) break;
      const q = take(job) || stations.shift();
      if (q) list.push(q);
    }
    return { list: list.slice(0, B.staff), shelter: at(lx, F.z0 + lobby.z0 + 1.2), spare: stations };
  }

  /**
   * Where everyone works (scene-local): guards inside each way in from the Backrooms, a lookout
   * at the door out, the rest at the template's stations; and where the unarmed shelter.
   * @returns {{ list: any[], shelter: { x: number, z: number } } | null}
   */
  crewPosts() {
    const b = this.base;
    if (!b) return null;
    const ox = this.grid.originX;
    const oz = this.grid.originZ;
    const at = (tx, tz) => ({ x: tx * TILE - ox, z: tz * TILE - oz });
    // Ways in: base edge tiles open to something that isn't the base.
    const guards = [];
    const DX = [0, 1, 0, -1];
    const DZ = [-1, 0, 1, 0];
    const tmp = { chunk: /** @type {any} */ (null), index: 0 };
    const zoneOf = (tx, tz) => {
      const t = this.grid.tile(tx, tz, tmp);
      return t ? t.chunk.zone[t.index] : -1;
    };
    for (let tz = b.z0; tz < b.z1 && guards.length < 2; tz++) {
      for (let tx = b.x0; tx < b.x1 && guards.length < 2; tx++) {
        if (tx !== b.x0 && tx !== b.x1 - 1 && tz !== b.z1 - 1) continue;
        for (let s = 1; s < 4; s++) {
          if (!this.grid.canStep(tx, tz, s)) continue;
          const z = zoneOf(tx + DX[s], tz + DZ[s]);
          if (z === ZONE.BASE || z === ZONE.FACILITY || z < 0) continue;
          const p = at(tx + 0.5 - DX[s] * 1.3, tz + 0.5 - DZ[s] * 1.3);
          guards.push({ ...p, yaw: Math.atan2(-DX[s], -DZ[s]), job: 'guard', armed: true });
          break;
        }
      }
    }
    const list = [...guards];
    const stations = TEMPLATE.stations;
    const watch = stations.find((s) => s.job === 'watch');
    if (watch) list.push({ ...at(b.x0 + watch.x, b.z0 + watch.z), yaw: watch.yaw, job: 'watch', armed: true });
    while (list.length < B.crewArmed) {
      // No way in found yet (chunks not loaded): another lookout by the door.
      list.push({ ...at(b.x0 + B.doorAt + 1.5, b.z0 + 2.2), yaw: 0, job: 'watch', armed: true });
    }
    // A piece that had to move along its wall (for a doorway) takes its worker with it.
    const shiftOf = (st) => {
      if (st.at === undefined) return [0, 0];
      const piece = TEMPLATE.pieces[st.at];
      const off = wallSlide(piece, (bx, bz, side) => {
        if (bx < 0 || bz < 0 || bx >= b.x1 - b.x0 || bz >= b.z1 - b.z0) return false;
        return zoneOf(b.x0 + bx, b.z0 + bz) === ZONE.BASE && this.grid.edge(b.x0 + bx, b.z0 + bz, side) === EDGE.WALL;
      });
      if (off === null) return null;
      return piece.side === 1 || piece.side === 3 ? [0, off] : [off, 0];
    };
    for (const job of CREW_WORK) {
      if (list.length >= B.crew) break;
      const st = stations.find((s) => s.job === job && !list.some((q) => q.station === s));
      if (!st) continue;
      const sh = shiftOf(st);
      if (!sh) continue;
      const q = { ...at(b.x0 + st.x + sh[0], b.z0 + st.z + sh[1]), yaw: st.yaw, job, armed: false, station: st };
      if (st.to) q.to = { ...at(b.x0 + st.to.x, b.z0 + st.to.z), yaw: st.to.yaw };
      if (st.route) q.route = st.route.map((r) => ({ ...at(b.x0 + r.x, b.z0 + r.z), yaw: r.yaw }));
      list.push(q);
    }
    const shelter = at(b.x0 + B.doorAt + 0.5, b.z0 - 1.6);
    return { list: list.slice(0, B.crew), shelter };
  }

  /** One line for the F3 overlay. */
  debugLine() {
    const parts = [];
    for (const sq of this.teams) {
      if (!sq.active) {
        parts.push('·');
        continue;
      }
      const d = Math.min(...sq.members.map((m) => m.dist));
      parts.push(`${sq === this.crew ? 'crew ' : sq === this.staff ? 'staff ' : ''}${sq.state} ${sq.aliveCount}/${sq.members.length} ${d.toFixed(0)} m${sq.lastOutcome ? ` (${sq.lastOutcome})` : ''}`);
    }
    return `hazmats ${parts.join('  ')}`;
  }
}

/** Wrap an angle to (−π, π]. @param {number} a */
function wrapA(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}
