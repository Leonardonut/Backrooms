import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';
import { TILE_FLAG, inSafePlace } from '../world/ChunkData.js';
import { Pathfinder } from './Pathfinding.js';
import { Strider } from './Strider.js';
import { SSTATE, StriderBrain } from './StriderBrain.js';
import { TarTrail } from './TarTrail.js';

const S = CONFIG.striders;
const AS = CONFIG.audio.strider;
const DEG = Math.PI / 180;

/** Brain state → body pose. */
const MODE = {
  [SSTATE.ROAM]: 'roam',
  [SSTATE.STILL]: 'still',
  [SSTATE.LISTEN]: 'listen',
  [SSTATE.CREEP]: 'creep',
  [SSTATE.RUSH]: 'rush',
  [SSTATE.FEEL]: 'feel',
  [SSTATE.FREEZE]: 'freeze',
  [SSTATE.LEAVE]: 'leave',
  [SSTATE.DEAD]: 'dead',
};

const _step = { x: 0, y: 0, z: 0, dist: 0, rush: false, occluded: false };
const _snd = { x: 0, y: 0, z: 0, dist: 0 };
const _caught = { by: 'strider', index: 0 };
const _tile = { chunk: /** @type {any} */ (null), index: 0 };
const _head = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _pv = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _spawn = { x: 0, z: 0 };

/**
 * Loaded, walkable, roomy, and not one of an anomaly's special tiles.
 * @param {import('../world/WorldGrid.js').WorldGrid} grid
 * @param {import('../world/Collision.js').Collision} collision
 * @param {number} x @param {number} z scene-local
 */
export function striderSpawnable(grid, collision, x, z) {
  const tx = grid.tileX(x);
  const tz = grid.tileZ(z);
  const t = grid.tile(tx, tz, _tile);
  if (!t) return false;
  if (t.chunk.flags[t.index] & (TILE_FLAG.NO_SPAWN | TILE_FLAG.LOOP | TILE_FLAG.RAMP) || t.chunk.blocked[t.index]) return false;
  if (inSafePlace(t.chunk, t.index)) return false;
  if (t.chunk.ceil[t.index] - t.chunk.floorA[t.index] < S.minHeadroom) return false;
  return !collision.overlaps(grid.centerX(tx), grid.centerZ(tz), 0.9);
}

/**
 * Find a fair place for a Strider: 30–58 m from the player, never within 26 m, never in the
 * player's line of sight, not crowding another one, with room to stand. Most attempts aim into
 * the half of the world the player faces, so they actually meet one.
 * @param {import('../world/WorldGrid.js').WorldGrid} grid
 * @param {import('../world/Collision.js').Collision} collision
 * @param {Rng} rng
 * @param {number} px @param {number} pz player (scene-local)
 * @param {number} yaw the way the player is facing
 * @param {(x: number, z: number) => boolean} crowded too close to another Strider?
 * @param {{ x: number, z: number }} out tile centre written here
 * @returns {boolean}
 */
export function findStriderSpawn(grid, collision, rng, px, pz, yaw, crowded, out) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const ahead = attempt < 40 * S.spawnAheadBias;
    const a = ahead ? yaw + rng.range(-70, 70) * DEG : rng.range(0, Math.PI * 2);
    const d = rng.range(S.spawnMinDistance, S.spawnMaxDistance);
    const x = px - Math.sin(a) * d;
    const z = pz - Math.cos(a) * d;
    if (!striderSpawnable(grid, collision, x, z)) continue;
    const cx = grid.centerX(grid.tileX(x));
    const cz = grid.centerZ(grid.tileZ(z));
    if (Math.hypot(cx - px, cz - pz) < S.spawnNeverWithin) continue;
    if (grid.lineOfSight(px, pz, cx, cz)) continue;
    if (crowded(cx, cz)) continue;
    out.x = cx;
    out.z = cz;
    return true;
  }
  return false;
}

/**
 * The Strider population: a fixed pool of bodies and brains (allocated at boot), spawned and
 * removed around the player as the director asks, fairly (never close, never in view). Routes
 * every noise to every brain, turns foot landings into claw clicks and tar prints, and reports
 * the nearest one to the director, the heart, the post-processing and sanity.
 */
export class Striders {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   materials: import('../world/Materials.js').Materials,
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   bus: import('../core/EventBus.js').EventBus,
   *   budget: { tryAcquire: () => boolean },
   * }} deps
   */
  constructor(deps) {
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.bus = deps.bus;
    this.rng = new Rng(0x5712);
    const fogScale = CONFIG.fog.entityFogScale.toFixed(3);
    const body = new THREE.MeshStandardMaterial({ color: new THREE.Color(...S.color), roughness: S.roughness, metalness: S.metalness });
    body.defines = { FOG_SCALE: fogScale };
    deps.materials.patch(body, 'strider', '#include <map_fragment>', null, 0.85, 0.5);
    const inner = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.14, metalness: 0.05 });
    inner.defines = { FOG_SCALE: fogScale };
    deps.materials.patch(inner, 'striderInner', '#include <map_fragment>', null, 0.85, 0.5);
    this.bodyMat = body;
    this.innerMat = inner;
    const pathfinder = new Pathfinder(this.grid.tall, { windowTiles: 96, maxExpansions: 5000 });
    /** @type {Array<{ rig: Strider, brain: StriderBrain, respawnAt: number, seen: boolean, dist: number, creak: number, drip: number, voice: number, voices: any[], mimic: number, flankCool: number, pinned: boolean, pose: any }>} */
    this.units = [];
    for (let i = 0; i < S.max; i++) {
      const rig = new Strider(body, inner, this.grid, 0x5700 + i * 131);
      rig.setVisible(false);
      deps.scene.add(rig.root);
      const brain = new StriderBrain(i, { grid: this.grid, collision: this.collision, bus: this.bus, pathfinder, budget: deps.budget });
      const unit = {
        rig,
        brain,
        respawnAt: 0,
        seen: false,
        dist: Infinity,
        creak: this.rng.range(AS.creakInterval[0], AS.creakInterval[1]),
        drip: this.rng.range(AS.dripInterval[0], AS.dripInterval[1]),
        voice: this.rng.range(AS.voiceInterval[0], AS.voiceInterval[1]),
        /** Voices of people it has taken (it uses them). @type {Array<{ voice: number, name: string, open: boolean }>} */
        voices: [],
        mimic: this.rng.range(AS.mimicInterval[0], AS.mimicInterval[1]),
        flankCool: 0,
        /** Debug-summoned: exempt from the population cap until it despawns. */
        pinned: false,
        pose: { x: 0, y: 0, z: 0, yaw: 0, speed: 0, vx: 0, vz: 0, mode: 'still', ceil: 2.7 },
      };
      rig.onLand = (x, y, z, rush) => this._onLand(unit, x, y, z, rush);
      this.units.push(unit);
    }
    // The hallucination: a Strider that isn't there, standing still at the end of a hall.
    this.ghost = new Strider(body, inner, this.grid, 0x6405);
    this.ghost.setVisible(false);
    deps.scene.add(this.ghost.root);
    this._ghostPose = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, vx: 0, vz: 0, mode: 'still', ceil: 2.7 };
    this.tar = new TarTrail(deps.scene);

    /** Director controls. */
    this.want = 0;
    this.frozen = false;
    this.leave = false;
    /** Summary for the director, heart, post and sanity. */
    this.nearestDist = Infinity;
    this.nearestState = '';
    this.seen = false;
    this.listening = false;
    this.rushing = false;
    this.activeCount = 0;
    this.time = 0;
    this._spawnRetry = 0;
    /** Index of the one that caught the player (jumpscare), or −1. */
    this.catcher = -1;
    this._player = new THREE.Vector3();

    this.bus.on('noise', (e) => {
      for (const u of this.units) u.brain.hear(e.x, e.z, e.radius);
    });
    this.bus.on('origin:shift', (e) => this.translate(e.dx, e.dz));
    this.bus.on('strider:ate', (e) => {
      const u = this.units[e.index];
      if (!u) return;
      u.voices.push({ voice: e.voice, name: e.name, open: e.open });
      if (u.voices.length > 4) u.voices.shift();
      u.mimic = Math.min(u.mimic, this.rng.range(AS.mimicInterval[0] * 0.6, AS.mimicInterval[1] * 0.6));
    });
    this._mimicEv = { x: 0, y: 0, z: 0, dist: 0, occluded: false, voice: 1, name: '', open: false, kind: '', index: 0 };
    this._pairT = 0;
  }

  reset() {
    this._pairT = 0;
    for (const u of this.units) {
      u.voices.length = 0;
      u.flankCool = 0;
      u.brain.reset();
      u.rig.setVisible(false);
      u.rig._snapped = false;
      u.respawnAt = 0;
      u.seen = false;
      u.dist = Infinity;
      u.pinned = false;
    }
    this.ghost.setVisible(false);
    this.tar.reset();
    this.want = 0;
    this.frozen = false;
    this.leave = false;
    this.catcher = -1;
    this.time = 0;
    this._spawnRetry = 0;
    this._summarise();
  }

  /** Floating-origin shift. */
  translate(dx, dz) {
    for (const u of this.units) {
      u.brain.translate(dx, dz);
      u.rig.translate(dx, dz);
    }
    this.tar.translate(dx, dz);
  }

  // ------------------------------------------------------------------------------------------
  // Fixed step
  // ------------------------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {{ player: THREE.Vector3, camera: THREE.Camera, god: boolean, canSee: (p: THREE.Vector3) => boolean, hidden?: string }} ctx
   * @returns {boolean} true if one caught the player
   */
  update(dt, ctx) {
    this.time += dt;
    const p = ctx.player;
    this._player.copy(p);
    const bctx = this._bctx || (this._bctx = { player: p, frozen: false, leave: false, god: false, hidden: '' });
    bctx.player = p;
    bctx.hidden = ctx.hidden || '';
    bctx.frozen = this.frozen;
    bctx.god = ctx.god;

    // Too many for the current phase: the farthest calm ones walk off.
    let active = 0;
    for (const u of this.units) if (u.brain.active && u.brain.state !== SSTATE.LEAVE && u.brain.state !== SSTATE.DEAD) active++;
    let excess = active - this.want;

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const b = u.brain;
      if (!b.active) continue;
      u.dist = Math.hypot(b.pos.x - p.x, b.pos.z - p.z);
      bctx.leave = this.leave;
      if (excess > 0 && !u.pinned && b.state !== SSTATE.LEAVE && b.state !== SSTATE.RUSH && b.state !== SSTATE.LISTEN && this._farthestCalm() === i) {
        bctx.leave = true;
        excess--;
      }
      if (b.state === SSTATE.LEAVE) bctx.leave = true;
      if (b.update(dt, bctx)) {
        this.catcher = i;
        _caught.index = i;
        this.bus.emit('player:caught', _caught);
        return true;
      }
      _head.set(b.pos.x, b.pos.y + u.rig.h, b.pos.z);
      u.seen = ctx.canSee(_head);
      b.seenByPlayer = u.seen;
      // Gone: out of sight and far enough (or asked to leave and now unseen at a distance; a dead
      // one once it's been lying there long enough, or once you're away from it).
      const dead = b.state === SSTATE.DEAD;
      const far = u.dist > S.despawnDistance || (b.state === SSTATE.LEAVE && u.dist > S.spawnMinDistance + 10) ||
        (dead && !u.studied && (u.dist > 45 || b.stateTime > CONFIG.hazmats.striderCorpseSeconds));
      if (far && !u.seen) {
        b.despawn();
        u.pinned = false;
        u.studied = false;
        u.studyDone = false;
        u.rig.setVisible(false);
        u.respawnAt = this.time + this.rng.range(S.respawnDelay[0], S.respawnDelay[1]);
      }
      if (!dead) this._idleSounds(u, dt, p);
      if (this.nests && (u._homeT = (u._homeT || 0) - dt) <= 0) {
        u._homeT = 2;
        b.home = this.nests.nearest(b.pos.x, b.pos.z, S.nests.homeRange);
      }
    }

    this._pairs(dt);

    // Fill empty slots toward the wanted population (a dead one doesn't count).
    active = 0;
    for (const u of this.units) if (u.brain.active && u.brain.state !== SSTATE.DEAD) active++;
    this._spawnRetry -= dt;
    if (active < this.want && !this.frozen && !this.leave && this._spawnRetry <= 0) {
      this._spawnRetry = 1;
      for (const u of this.units) {
        if (u.brain.active || this.time < u.respawnAt) continue;
        this.trySpawn(u, p, ctx.camera);
        break;
      }
    }
    this._summarise();
    return false;
  }

  /**
   * Hunting in pairs: while one listens toward something (or runs at it), another near enough
   * and doing nothing much goes quietly round to the far side of it.
   */
  _pairs(dt) {
    this._pairT -= dt;
    for (const u of this.units) if (u.flankCool > 0) u.flankCool -= dt;
    if (this._pairT > 0) return;
    this._pairT = 1;
    for (const a of this.units) {
      const A = a.brain;
      if (!A.active || !(A.state === SSTATE.LISTEN || A.state === SSTATE.CREEP || A.state === SSTATE.RUSH)) continue;
      const tx = A.state === SSTATE.RUSH ? A.targetX : A.listenX;
      const tz = A.state === SSTATE.RUSH ? A.targetZ : A.listenZ;
      for (const b of this.units) {
        const B = b.brain;
        if (b === a || !B.active || b.flankCool > 0 || !(B.state === SSTATE.ROAM || B.state === SSTATE.STILL)) continue;
        if (Math.hypot(B.pos.x - tx, B.pos.z - tz) > S.pairRange) continue;
        const dx = tx - A.pos.x;
        const dz = tz - A.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        if (B.flank(tx + (dx / d) * S.flankBeyond, tz + (dz / d) * S.flankBeyond)) {
          b.flankCool = S.flankCooldown;
          this.bus.emit('director:log', 'two Striders hunting together');
        }
      }
    }
  }

  /** @returns {number} index of the farthest Strider that's just wandering, or −1 */
  _farthestCalm() {
    let best = -1;
    let bestD = -1;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const s = u.brain.state;
      if (!u.brain.active || u.pinned || s === SSTATE.LEAVE || s === SSTATE.RUSH || s === SSTATE.LISTEN || s === SSTATE.DEAD) continue;
      if (u.dist > bestD) {
        bestD = u.dist;
        best = i;
      }
    }
    return best;
  }

  _summarise() {
    let nearest = Infinity;
    let state = '';
    let seen = false;
    let listening = false;
    let rushing = false;
    let n = 0;
    for (const u of this.units) {
      const b = u.brain;
      if (!b.active || b.state === SSTATE.DEAD) continue;
      n++;
      if (u.seen) seen = true;
      const close = u.dist < S.tensionProximityRange;
      if (b.state === SSTATE.LISTEN && close) listening = true;
      if (b.state === SSTATE.RUSH) rushing = true;
      if (u.dist < nearest) {
        nearest = u.dist;
        state = b.state;
      }
    }
    this.activeCount = n;
    this.nearestDist = nearest;
    this.nearestState = state;
    this.seen = seen;
    this.listening = listening;
    this.rushing = rushing;
  }

  /**
   * Put a Strider somewhere fair (see findStriderSpawn).
   * @returns {boolean}
   */
  trySpawn(u, player, camera) {
    camera.getWorldDirection(_fwd);
    const yaw = Math.atan2(-_fwd.x, -_fwd.z);
    const crowded = (x, z) => {
      for (const o of this.units) {
        if (o !== u && o.brain.active && Math.hypot(o.brain.pos.x - x, o.brain.pos.z - z) < S.spawnSeparation) return true;
      }
      return false;
    };
    if (!findStriderSpawn(this.grid, this.collision, this.rng, player.x, player.z, yaw, crowded, _spawn)) return false;
    u.brain.spawnAt(_spawn.x, _spawn.z, this.rng.range(-Math.PI, Math.PI));
    u.voices.length = 0;
    u.rig._snapped = false;
    u.seen = false;
    u.dist = Math.hypot(_spawn.x - player.x, _spawn.z - player.z);
    this.bus.emit('strider:spawned', u.brain.index);
    return true;
  }

  /** A claw landed: click, sometimes a flicker, sometimes a wet print. */
  _onLand(u, x, y, z, rush) {
    const p = this._player;
    const dist = Math.hypot(x - p.x, z - p.z);
    if (u.rig.root.visible && this.rng.chance(S.tar.chancePerStep * (rush ? 1.6 : 1))) this.tar.add(x, y, z);
    if (dist > AS.maxDistance) return;
    _step.x = x;
    _step.y = y;
    _step.z = z;
    _step.dist = dist;
    _step.rush = rush;
    _step.occluded = !this.grid.lineOfSight(x, z, p.x, p.z);
    this.bus.emit('strider:step', _step);
  }

  /** Creaking sinew while it moves, dripping tar while it stands. */
  _idleSounds(u, dt, p) {
    const b = u.brain;
    // Someone it took, calling out: on the radio, for help, their name, the way they died.
    u.mimic -= dt;
    if (u.mimic <= 0) {
      u.mimic = this.rng.range(AS.mimicInterval[0], AS.mimicInterval[1]);
      const ok = b.state === SSTATE.ROAM || b.state === SSTATE.STILL || b.state === SSTATE.CREEP || b.state === SSTATE.FEEL;
      if (u.voices.length && ok && u.dist < AS.mimicRange) {
        const who = u.voices[Math.floor(this.rng.next() * u.voices.length)];
        const r = this.rng.next();
        const e = this._mimicEv;
        e.kind = who.open ? (r < 0.6 ? 'talk' : 'death') : r < 0.35 ? 'callout' : r < 0.6 ? 'down' : r < 0.8 ? 'chatter' : r < 0.9 ? 'murmur' : 'death';
        e.x = b.pos.x;
        e.y = b.pos.y + u.rig.h * 0.8;
        e.z = b.pos.z;
        e.dist = u.dist;
        e.occluded = !this.grid.lineOfSight(b.pos.x, b.pos.z, p.x, p.z);
        e.voice = who.voice;
        e.name = who.name;
        e.open = who.open;
        e.index = b.index;
        this.bus.emit('strider:mimic', e);
      }
    }
    // Its voice carries further than the creaks; not while it's frozen, dead or rushing.
    u.voice -= dt;
    if (u.voice <= 0) {
      u.voice = this.rng.range(AS.voiceInterval[0], AS.voiceInterval[1]);
      if (u.dist < AS.voiceRange && b.state !== SSTATE.FREEZE && b.state !== SSTATE.DEAD && b.state !== SSTATE.RUSH) {
        _snd.x = b.pos.x;
        _snd.y = b.pos.y + u.rig.h;
        _snd.z = b.pos.z;
        _snd.dist = u.dist;
        this.bus.emit('strider:voice', _snd);
      }
    }
    if (u.dist > AS.idleRange || b.state === SSTATE.FREEZE) return;
    u.creak -= dt * (b.speed > 0.2 ? 1 : 0.35);
    u.drip -= dt;
    if (u.creak <= 0) {
      u.creak = this.rng.range(AS.creakInterval[0], AS.creakInterval[1]);
      _snd.x = b.pos.x;
      _snd.y = b.pos.y + u.rig.h;
      _snd.z = b.pos.z;
      _snd.dist = u.dist;
      this.bus.emit('strider:creak', _snd);
    }
    if (u.drip <= 0) {
      u.drip = this.rng.range(AS.dripInterval[0], AS.dripInterval[1]);
      _snd.x = b.pos.x + this.rng.range(-0.2, 0.2);
      _snd.y = b.pos.y + 0.05;
      _snd.z = b.pos.z + this.rng.range(-0.2, 0.2);
      _snd.dist = u.dist;
      this.bus.emit('strider:drip', _snd);
      if (u.rig.root.visible && this.rng.chance(0.5)) this.tar.add(_snd.x, b.pos.y, _snd.z);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------------------------------

  /**
   * Animate bodies (every frame near the camera and on screen; gait only otherwise).
   * @param {number} dt frame time
   * @param {THREE.PerspectiveCamera} camera
   */
  render(dt, camera) {
    this.tar.update(dt);
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pv);
    const cx = camera.position.x;
    const cz = camera.position.z;
    for (const u of this.units) {
      const b = u.brain;
      if (!b.active) {
        u.rig.setVisible(false);
        continue;
      }
      const st = u.pose;
      st.x = b.pos.x;
      st.y = b.pos.y;
      st.z = b.pos.z;
      st.yaw = b.yaw;
      st.speed = b.speed;
      st.vx = b.vx;
      st.vz = b.vz;
      st.mode = b.stunned ? 'freeze' : b.state === SSTATE.ROAM && b.speed < 0.1 ? 'still' : MODE[b.state] || 'still';
      st.ceil = this.grid.ceilAt(b.pos.x, b.pos.z);
      const d = Math.hypot(b.pos.x - cx, b.pos.z - cz);
      _sphere.center.set(b.pos.x, b.pos.y + 1.4, b.pos.z);
      _sphere.radius = 3.2;
      const animate = d < S.animateDistance && _frustum.intersectsSphere(_sphere);
      u.rig.update(dt, st, animate);
      u.rig.setVisible(d < S.visibleDistance);
    }
  }

  /** Keep the catcher's jumpscare pose twitching while the death plays. @param {number} dt */
  renderJumpscare(dt) {
    if (this.catcher < 0) return;
    this.units[this.catcher].rig.animateJumpscare(dt);
  }

  /**
   * Pose the Strider that caught the player right in front of the camera.
   * @param {THREE.PerspectiveCamera} camera
   */
  jumpscare(camera) {
    if (this.catcher < 0) return;
    const u = this.units[this.catcher];
    const floor = this.grid.floorAt(camera.position.x, camera.position.z);
    for (const o of this.units) if (o !== u) o.rig.setVisible(false);
    u.rig.poseJumpscare(camera, floor);
  }

  /** Where the one that caught the player is (the camera turns to face it). */
  catcherPos() {
    return this.catcher >= 0 ? this.units[this.catcher].brain.pos : null;
  }

  /** Hallucination lookalike controls (same interface as the Tall One's). */
  get silhouette() {
    return {
      show: (x, y, z, yaw) => {
        const st = this._ghostPose;
        st.x = x;
        st.y = y;
        st.z = z;
        st.yaw = yaw;
        st.ceil = this.grid.ceilAt(x, z);
        this.ghost._snapped = false;
        this.ghost.update(0, st, true);
        this.ghost.setVisible(true);
      },
      hide: () => this.ghost.setVisible(false),
    };
  }

  /**
   * Debug: put one right in front of the player (ignores fairness).
   * @param {THREE.Vector3} player @param {THREE.Vector3} fwd
   */
  debugSummon(player, fwd) {
    let u = this.units.find((o) => !o.brain.active);
    if (!u) u = this.units[0];
    const d = Math.max(1.5, Math.min(6, this.grid.raycast(player.x, player.z, fwd.x, fwd.z, 6) - 0.8));
    u.brain.spawnAt(player.x + fwd.x * d, player.z + fwd.z * d, Math.atan2(fwd.x, fwd.z));
    u.rig._snapped = false;
    u.pinned = true;
  }
}
