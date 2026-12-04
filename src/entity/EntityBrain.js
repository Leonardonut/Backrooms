import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';
import { TILE_FLAG, inSafePlace } from '../world/ChunkData.js';
import { alignScale, cutCorner, easeSpeed, predictFlight } from './Locomotion.js';
import { smoothPath } from './Pathfinding.js';

const E = CONFIG.entity;
const HZ = CONFIG.hazmats;
const MAX_WAYPOINTS = 64;

/** Brain states. ALERT is the mandatory warning beat before any chase. */
export const ESTATE = Object.freeze({
  DORMANT: 'DORMANT',
  WANDER: 'WANDER',
  INVESTIGATE: 'INVESTIGATE',
  STALK: 'STALK',
  ALERT: 'ALERT',
  CHASE: 'CHASE',
  SEARCH: 'SEARCH',
  RETREAT: 'RETREAT',
  /** Going after one of the hazmat people. */
  PREY: 'PREY',
  /** Standing over one it took. */
  FEED: 'FEED',
});

const _step = { x: 0, y: 0, z: 0, dist: 0, drag: false, occluded: false };
const _alert = { x: 0, y: 0, z: 0 };
const _state = { state: '', previous: '' };
const _tile = { chunk: /** @type {any} */ (null), index: 0 };

/**
 * One pathfind per frame across everything that asks (the budget the brief requires).
 */
export class PathBudget {
  constructor() {
    this.used = false;
    /** Whoever has waited longest for a path (they get a slot of their own next frame). @type {any} */
    this.reserved = null;
    this._reservedUsed = false;
    /** @type {any} */
    this._longest = null;
  }

  /** Call once per frame before anyone pathfinds. */
  newFrame() {
    this.used = false;
    this.reserved = this._longest;
    this._reservedUsed = false;
    this._longest = null;
  }

  /**
   * One A* a frame for whoever asks first, and one more for whoever has been kept waiting
   * longest (so with many asking, nobody waits forever).
   * @param {any} [who] the one asking (anything with a spare `_pathWait` field)
   * @returns {boolean} true if the caller may run A* now
   */
  tryAcquire(who) {
    if (who && who === this.reserved && !this._reservedUsed) {
      this._reservedUsed = true;
      who._pathWait = 0;
      return true;
    }
    if (!this.used) {
      this.used = true;
      if (who) who._pathWait = 0;
      return true;
    }
    if (who) {
      who._pathWait = (who._pathWait || 0) + 1;
      if (!this._longest || who._pathWait > (this._longest._pathWait || 0)) this._longest = who;
    }
    return false;
  }
}

/**
 * The Tall One's decision making.
 *
 * Fairness rules enforced here:
 *  - it never spawns within 25 m or anywhere the player can see;
 *  - every chase starts with ALERT: it stops, turns, and makes a spatialised sound for ≥ 2 s;
 *  - with no valid path it approaches only while unseen; it never relocates while watched.
 */
export class EntityBrain {
  /**
   * @param {{
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   bus: import('../core/EventBus.js').EventBus,
   *   pathfinder: import('./Pathfinding.js').Pathfinder,
   *   budget: PathBudget,
   *   perception: import('./Perception.js').Perception,
   * }} deps
   */
  constructor(deps) {
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.bus = deps.bus;
    this.pathfinder = deps.pathfinder;
    this.budget = deps.budget;
    this.perception = deps.perception;
    this.rng = new Rng(0xb4a1);
    this.pos = new THREE.Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.state = ESTATE.DORMANT;
    this.stateTime = 0;
    this.waypoints = new Float32Array(MAX_WAYPOINTS * 2);
    this.wpCount = 0;
    this.wpIndex = 0;
    this.targetX = 0;
    this.targetZ = 0;
    this.hasTarget = false;
    this.needPath = false;
    this._repath = 0;
    this._stuck = 0;
    this._lastX = 0;
    this._lastZ = 0;
    this.lastKnownX = 0;
    this.lastKnownZ = 0;
    /** The player's velocity while in view (smoothed), for guessing where they ran. */
    this._pvx = 0;
    this._pvz = 0;
    this._inViewLast = false;
    this._lostTime = 0;
    this._lookTimer = 0;
    this._stepTimer = 0;
    this._stepLeft = false;
    this.searchX = new Float32Array(E.searchJunctions);
    this.searchZ = new Float32Array(E.searchJunctions);
    this.searchCount = 0;
    this.searchIndex = 0;
    this._spawnTimer = 0;
    /** Director directives. */
    this.allowAggression = false;
    this.keepAway = 0;
    this.forceRetreat = false;
    this.hunt = false;
    /** Set by Game each frame: can the player currently see the entity? */
    this.seenByPlayer = false;
    this.offscreen = false;
    this.alertYaw = 0;
    this.debugPath = { count: 0, points: this.waypoints };
    /**
     * The hazmat teams (set by Game): who it can see to go after, and taking them.
     * @type {{ preyFor: Function, kill: Function, alive: Function } | null}
     */
    this.npcs = null;
    /** @type {any} */
    this.prey = null;
    this.hp = HZ.tallHits;
    /** Seconds left of being stopped by a blow / of being driven off. */
    this.stagger = 0;
    this._repel = 0;
    this._grab = 0;
    this._preyCheck = 0;
    this._preyLost = 0;
    this._feedFor = 0;
    this._fromX = 0;
    this._fromZ = 0;
  }

  /** Beaten back by a hazmat team: it keeps away from everyone for a while. */
  get repelled() {
    return this._repel > 0;
  }

  reset() {
    this._setState(ESTATE.DORMANT);
    this.wpCount = 0;
    this.hasTarget = false;
    this.allowAggression = false;
    this.keepAway = 0;
    this.forceRetreat = false;
    this.hunt = false;
    this.speed = 0;
    this.prey = null;
    this.hp = HZ.tallHits;
    this.stagger = 0;
    this._repel = 0;
    this._grab = 0;
    this.perception.reset();
  }

  get active() {
    return this.state !== ESTATE.DORMANT;
  }

  _setState(s) {
    if (s === this.state) return;
    _state.previous = this.state;
    _state.state = s;
    this.state = s;
    this.stateTime = 0;
    this.hasTarget = false;
    this.wpCount = 0;
    this.bus.emit('entity:state', _state);
  }

  /** Floating-origin shift. */
  translate(dx, dz) {
    this.pos.x += dx;
    this.pos.z += dz;
    this.targetX += dx;
    this.targetZ += dz;
    this.lastKnownX += dx;
    this.lastKnownZ += dz;
    this._fromX += dx;
    this._fromZ += dz;
    for (let i = 0; i < this.wpCount; i++) {
      this.waypoints[i * 2] += dx;
      this.waypoints[i * 2 + 1] += dz;
    }
    for (let i = 0; i < this.searchCount; i++) {
      this.searchX[i] += dx;
      this.searchZ[i] += dz;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Spawning
  // ------------------------------------------------------------------------------------------

  /**
   * Try to appear somewhere fair: 40–90 m away, never within 25 m, never in view.
   * @param {THREE.Vector3} player
   * @param {THREE.Camera} camera
   * @returns {boolean}
   */
  trySpawn(player, camera, minDist = E.spawnMinDistance, maxDist = E.spawnMaxDistance) {
    const fwd = _fwd;
    camera.getWorldDirection(fwd);
    for (let attempt = 0; attempt < 40; attempt++) {
      const a = this.rng.range(0, Math.PI * 2);
      const d = this.rng.range(minDist, maxDist);
      const x = player.x + Math.cos(a) * d;
      const z = player.z + Math.sin(a) * d;
      if (!this._spawnable(x, z)) continue;
      const dx = x - player.x;
      const dz = z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < E.spawnNeverWithin) continue;
      const inFront = (dx * fwd.x + dz * fwd.z) / dist > Math.cos((55 * Math.PI) / 180);
      const los = this.grid.lineOfSight(player.x, player.z, x, z);
      if (los && inFront) continue;
      // Prefer places the player can't see at all.
      if (los && attempt < 30) continue;
      const tx = this.grid.tileX(x);
      const tz = this.grid.tileZ(z);
      this.pos.set(this.grid.centerX(tx), 0, this.grid.centerZ(tz));
      this.pos.y = this.grid.floorAt(this.pos.x, this.pos.z);
      this.yaw = Math.atan2(-(player.x - this.pos.x), -(player.z - this.pos.z));
      this._setState(ESTATE.WANDER);
      this.bus.emit('entity:spawned', null);
      return true;
    }
    return false;
  }

  _spawnable(x, z) {
    const tx = this.grid.tileX(x);
    const tz = this.grid.tileZ(z);
    const t = this.grid.tile(tx, tz, _tile);
    if (!t) return false;
    if (t.chunk.flags[t.index] & (TILE_FLAG.NO_SPAWN | TILE_FLAG.LOOP | TILE_FLAG.RAMP) || t.chunk.blocked[t.index]) return false;
    if (inSafePlace(t.chunk, t.index)) return false;
    return !this.collision.overlaps(this.grid.centerX(tx), this.grid.centerZ(tz), E.radius);
  }

  // ------------------------------------------------------------------------------------------
  // Update
  // ------------------------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {{
   *   player: THREE.Vector3,
   *   camera: THREE.Camera,
   *   playerInDark: boolean,
   *   flashlightOn: boolean,
   *   beamOnEntity: boolean,
   *   god: boolean,
   * }} ctx
   */
  update(dt, ctx) {
    this.stateTime += dt;
    if (this.state === ESTATE.DORMANT) {
      this.speed = 0;
      return;
    }
    const p = ctx.player;
    const px = p.x;
    const pz = p.z;
    this.offscreen = !this.grid.isLoaded(this.grid.tileX(this.pos.x), this.grid.tileZ(this.pos.z));

    _self.x = this.pos.x;
    _self.z = this.pos.z;
    _self.yaw = this.yaw;
    _pl.x = px;
    _pl.z = pz;
    _pl.inDarkness = ctx.playerInDark;
    _pl.hidden = ctx.hidden || '';
    _pl.flashlightOn = ctx.flashlightOn;
    _pl.beamOnEntity = ctx.beamOnEntity;
    _pl.god = ctx.god;
    this.perception.update(dt, _self, _pl);
    const per = this.perception;
    const dist = Math.hypot(px - this.pos.x, pz - this.pos.z);
    if (per.inView) {
      if (this._inViewLast && dt > 0) {
        const k = 1 - Math.exp(-dt * 4);
        // (Clamped: a portal or a teleport is not running.)
        const vx = Math.max(-8, Math.min(8, (px - this.lastKnownX) / dt));
        const vz = Math.max(-8, Math.min(8, (pz - this.lastKnownZ) / dt));
        this._pvx += (vx - this._pvx) * k;
        this._pvz += (vz - this._pvz) * k;
      } else {
        this._pvx = 0;
        this._pvz = 0;
      }
      this.lastKnownX = px;
      this.lastKnownZ = pz;
    }
    this._inViewLast = per.inView;

    if (this.forceRetreat && this.state !== ESTATE.RETREAT) this._setState(ESTATE.RETREAT);
    if (this._repel > 0) {
      this._repel -= dt;
      if (this._repel <= 0) this.hp = HZ.tallHits;
    }
    // A blow stops it dead for a moment, whatever it was doing.
    if (this.stagger > 0) {
      this.stagger -= dt;
      this.speed = 0;
      return;
    }
    // People in yellow it can see (unless it's after the player, or told to keep off).
    this._preyCheck -= dt;
    if (this._preyCheck <= 0 && this.npcs && !this.forceRetreat && this._repel <= 0 &&
      (this.state === ESTATE.WANDER || this.state === ESTATE.INVESTIGATE || this.state === ESTATE.SEARCH)) {
      this._preyCheck = 0.3;
      const m = this.npcs.preyFor(this.pos.x, this.pos.z, HZ.tallPreyRange, px, pz, this.keepAway);
      if (m) this._hunt(m);
    }

    switch (this.state) {
      case ESTATE.WANDER: this._wander(dt, px, pz, dist); break;
      case ESTATE.INVESTIGATE: this._investigate(dt, px, pz, dist); break;
      case ESTATE.STALK: this._stalk(dt, px, pz, dist, ctx); break;
      case ESTATE.ALERT: this._alert(dt, px, pz, dist); break;
      case ESTATE.CHASE: this._chase(dt, px, pz, dist); break;
      case ESTATE.SEARCH: this._search(dt, px, pz, dist); break;
      case ESTATE.RETREAT: this._retreat(dt, px, pz, dist); break;
      case ESTATE.PREY: this._preyOn(dt, px, pz, dist); break;
      case ESTATE.FEED:
        this.speed = 0;
        if (per.seesPlayer && this._onSighted(dist)) break;
        if (this.stateTime > this._feedFor) this._setState(ESTATE.WANDER);
        break;
      default: break;
    }

    this._footsteps(dt, dist, px, pz);

    // Catch.
    // (Hidden, it only takes you if it saw you go in.)
    if (!ctx.god && this.state !== ESTATE.RETREAT && this.stagger <= 0 && dist < E.catchDistance && Math.abs(p.y - this.pos.y) < E.catchHeight && !(ctx.hidden && this.state !== ESTATE.CHASE)) {
      this.bus.emit('player:caught', null);
    }
  }

  /** React to seeing the player: stalk from afar, or warn then chase when close. */
  _onSighted(dist) {
    if (!this.allowAggression) return false;
    if (dist > E.chaseRange) {
      if (this.state !== ESTATE.STALK) this._setState(ESTATE.STALK);
    } else {
      this._setState(ESTATE.ALERT);
    }
    return true;
  }

  _wander(dt, px, pz, dist) {
    const per = this.perception;
    if (per.seesPlayer && this._onSighted(dist)) return;
    if (per.heard.active && per.heard.loudness > E.hearWander) {
      const hx = per.heard.x;
      const hz = per.heard.z;
      const nearPlayer = Math.hypot(hx - px, hz - pz) < this.keepAway;
      if (!nearPlayer) {
        this.targetX = hx;
        this.targetZ = hz;
        per.consumeHeard();
        this._setState(ESTATE.INVESTIGATE);
        this.targetX = hx;
        this.targetZ = hz;
        this.hasTarget = true;
        this.needPath = true;
        return;
      }
      per.consumeHeard();
    }
    if (!this.hasTarget || this._arrived() || this.stateTime > E.wanderTargetSeconds) {
      this.stateTime = 0;
      this._pickWanderTarget(px, pz);
    }
    this._move(dt, E.wanderSpeed);
  }

  _pickWanderTarget(px, pz) {
    const bias = this.hunt ? 0.8 : E.wanderPlayerBias;
    for (let attempt = 0; attempt < 12; attempt++) {
      const a = this.rng.range(0, Math.PI * 2);
      let dx = Math.cos(a);
      let dz = Math.sin(a);
      const toX = px - this.pos.x;
      const toZ = pz - this.pos.z;
      const tl = Math.hypot(toX, toZ) || 1;
      dx = dx * (1 - bias) + (toX / tl) * bias;
      dz = dz * (1 - bias) + (toZ / tl) * bias;
      const l = Math.hypot(dx, dz) || 1;
      const d = this.rng.range(E.wanderRadius * 0.4, E.wanderRadius);
      const x = this.pos.x + (dx / l) * d;
      const z = this.pos.z + (dz / l) * d;
      if (this.keepAway > 0 && Math.hypot(x - px, z - pz) < this.keepAway) continue;
      this.targetX = x;
      this.targetZ = z;
      this.hasTarget = true;
      this.needPath = true;
      return;
    }
    // Everything is too close to the player: walk directly away.
    const ax = this.pos.x - px;
    const az = this.pos.z - pz;
    const al = Math.hypot(ax, az) || 1;
    this.targetX = this.pos.x + (ax / al) * E.wanderRadius;
    this.targetZ = this.pos.z + (az / al) * E.wanderRadius;
    this.hasTarget = true;
    this.needPath = true;
  }

  _investigate(dt, px, pz, dist) {
    const per = this.perception;
    if (per.seesPlayer && this._onSighted(dist)) return;
    if (per.heard.active && per.heard.loudness > E.hearInvestigate) {
      this.targetX = per.heard.x;
      this.targetZ = per.heard.z;
      per.consumeHeard();
      this.needPath = true;
      this._lookTimer = 0;
    }
    if (!this._arrived()) {
      this._move(dt, E.investigateSpeed);
      this._lookTimer = 0;
      return;
    }
    // Look around, in unnatural jerks.
    this.speed = 0;
    this._lookTimer += dt;
    if (Math.floor(this._lookTimer * 1.3) !== Math.floor((this._lookTimer - dt) * 1.3)) this.yaw += this.rng.range(-1.6, 1.6);
    if (this._lookTimer > E.investigateLookSeconds) this._setState(ESTATE.WANDER);
  }

  _stalk(dt, px, pz, dist, ctx) {
    const per = this.perception;
    if (!this.allowAggression) {
      this._setState(ESTATE.WANDER);
      return;
    }
    if (per.seesPlayer && dist <= E.chaseRange) {
      this._setState(ESTATE.ALERT);
      return;
    }
    if (!per.inView) this._lostTime += dt;
    else this._lostTime = 0;
    if (this._lostTime > E.stalkLoseSeconds) {
      this._setState(ESTATE.SEARCH);
      this._beginSearch();
      return;
    }
    // It creeps closer the longer it stalks.
    const creep = Math.min(1, this.stateTime / E.stalkMaxSeconds);
    const want = E.stalkPreferredDistance - creep * (E.stalkPreferredDistance - E.chaseRange * 0.8);
    this._repath -= dt;
    if (this._repath <= 0) {
      this._repath = 1;
      const ux = (this.pos.x - px) / (dist || 1);
      const uz = (this.pos.z - pz) / (dist || 1);
      let tx = px + ux * want;
      let tz = pz + uz * want;
      if (ctx.beamOnEntity) {
        // Step out of the flashlight: sideways, into cover if there is any.
        const side = this.rng.chance(0.5) ? 1 : -1;
        for (let k = 0; k < 4; k++) {
          const sx = this.pos.x - uz * side * (3 + k * 2);
          const sz = this.pos.z + ux * side * (3 + k * 2);
          if (!this.grid.lineOfSight(px, pz, sx, sz)) { tx = sx; tz = sz; break; }
        }
      }
      this.targetX = tx;
      this.targetZ = tz;
      this.hasTarget = true;
      this.needPath = true;
    }
    this._move(dt, E.stalkSpeed);
    // Watch the player while stalking.
    if (per.inView) this._turnToward(px, pz, dt, 2);
    if (this.stateTime > E.stalkMaxSeconds && dist <= E.chaseRange * 1.5 && per.inView) this._setState(ESTATE.ALERT);
  }

  _alert(dt, px, pz, dist) {
    // Stop dead, turn to face the player, and make the sound. Then run.
    this.speed = 0;
    if (this.stateTime <= dt * 1.5) {
      _alert.x = this.pos.x;
      _alert.y = this.pos.y + 2.2;
      _alert.z = this.pos.z;
      this.bus.emit('entity:alert', _alert);
    }
    this.alertYaw = Math.atan2(-(px - this.pos.x), -(pz - this.pos.z));
    this._turnToward(px, pz, dt, 1.2);
    if (!this.allowAggression) {
      this._setState(ESTATE.RETREAT);
      return;
    }
    if (this.stateTime >= E.chaseWarningSeconds) {
      this._lostTime = 0;
      this._setState(ESTATE.CHASE);
    }
  }

  _chase(dt, px, pz, dist) {
    const per = this.perception;
    if (!this.allowAggression) {
      this._setState(ESTATE.RETREAT);
      return;
    }
    if (per.inView) this._lostTime = 0;
    else this._lostTime += dt;
    if (this._lostTime > E.loseSightSeconds) {
      this._setState(ESTATE.SEARCH);
      this._beginSearch();
      return;
    }
    this._repath -= dt;
    // In the open with a clear line, just run straight at them.
    if (per.inView && this.grid.clearPath(this.pos.x, this.pos.z, px, pz, E.radius)) {
      this.wpCount = 1;
      this.wpIndex = 0;
      this.waypoints[0] = px;
      this.waypoints[1] = pz;
      this.targetX = px;
      this.targetZ = pz;
      this.hasTarget = true;
      this.needPath = false;
    } else if (this._repath <= 0) {
      this._repath = E.chaseRepathSeconds;
      this.targetX = per.inView ? px : this.lastKnownX;
      this.targetZ = per.inView ? pz : this.lastKnownZ;
      this.hasTarget = true;
      this.needPath = true;
    }
    this._move(dt, E.chaseSpeed, true);
  }

  _beginSearch() {
    // First where they were running to, not where they were last seen.
    const g = this.grid;
    const guess = predictFlight(this.lastKnownX, this.lastKnownZ, this._pvx, this._pvz, E.predictSeconds, (x, z, dx, dz, max) => g.raycast(x, z, dx, dz, max));
    this.targetX = guess.x;
    this.targetZ = guess.z;
    this.hasTarget = true;
    this.needPath = true;
    // Then junctions (tiles with 3+ open sides) round that guess, mostly ones on the far side of
    // where they vanished, nearest first.
    this.searchCount = 0;
    this.searchIndex = 0;
    const v = Math.hypot(this._pvx, this._pvz);
    const cx = g.tileX(guess.x);
    const cz = g.tileZ(guess.z);
    for (let attempt = 0; attempt < 60 && this.searchCount < E.searchJunctions; attempt++) {
      const tx = cx + this.rng.int(-E.searchRadiusTiles, E.searchRadiusTiles);
      const tz = cz + this.rng.int(-E.searchRadiusTiles, E.searchRadiusTiles);
      let open = 0;
      for (let d = 0; d < 4; d++) if (g.canStep(tx, tz, d)) open++;
      if (open < 3) continue;
      const x = g.centerX(tx);
      const z = g.centerZ(tz);
      if (v > 0.5 && (x - this.lastKnownX) * this._pvx + (z - this.lastKnownZ) * this._pvz < 0 && this.rng.chance(0.8)) continue;
      this.searchX[this.searchCount] = x;
      this.searchZ[this.searchCount] = z;
      this.searchCount++;
    }
    // Nearest the guess first (a handful, so a simple insertion sort).
    for (let i = 1; i < this.searchCount; i++) {
      for (let j = i; j > 0; j--) {
        const dj = Math.hypot(this.searchX[j] - guess.x, this.searchZ[j] - guess.z);
        const dp = Math.hypot(this.searchX[j - 1] - guess.x, this.searchZ[j - 1] - guess.z);
        if (dj >= dp) break;
        [this.searchX[j], this.searchX[j - 1]] = [this.searchX[j - 1], this.searchX[j]];
        [this.searchZ[j], this.searchZ[j - 1]] = [this.searchZ[j - 1], this.searchZ[j]];
      }
    }
  }

  _search(dt, px, pz, dist) {
    const per = this.perception;
    if (per.seesPlayer && this._onSighted(dist)) return;
    if (per.heard.active && per.heard.loudness > E.hearSearch) {
      this.targetX = per.heard.x;
      this.targetZ = per.heard.z;
      per.consumeHeard();
      this.needPath = true;
    }
    if (this.stateTime > E.searchSeconds) {
      this._setState(ESTATE.WANDER);
      return;
    }
    if (this._arrived()) {
      if (this.searchIndex < this.searchCount) {
        this.targetX = this.searchX[this.searchIndex];
        this.targetZ = this.searchZ[this.searchIndex];
        this.searchIndex++;
        this.needPath = true;
        this.hasTarget = true;
      } else {
        this.speed = 0;
        this.yaw += dt * 1.5;
        return;
      }
    }
    this._move(dt, E.searchSpeed);
  }

  _retreat(dt, px, pz, dist) {
    if (!this.hasTarget) {
      // Somewhere far and out of sight, away from the player (or from whoever drove it off).
      const fx = this._repel > 0 ? this._fromX : px;
      const fz = this._repel > 0 ? this._fromZ : pz;
      let best = false;
      for (let attempt = 0; attempt < 20; attempt++) {
        const a = Math.atan2(this.pos.z - fz, this.pos.x - fx) + this.rng.range(-1.2, 1.2);
        const d = E.retreatDistance + this.rng.range(0, 20);
        const x = fx + Math.cos(a) * d;
        const z = fz + Math.sin(a) * d;
        if (attempt < 14 && this.grid.lineOfSight(px, pz, x, z)) continue;
        this.targetX = x;
        this.targetZ = z;
        best = true;
        break;
      }
      if (!best) {
        this.targetX = this.pos.x + (this.pos.x - px);
        this.targetZ = this.pos.z + (this.pos.z - pz);
      }
      this.hasTarget = true;
      this.needPath = true;
    }
    this._move(dt, this._repel > 0 ? E.chaseSpeed * 0.8 : E.retreatSpeed);
    const far = dist > E.retreatDistance * 0.8 && !this.seenByPlayer;
    if ((this._arrived() || far || this.stateTime > 30) && !this.forceRetreat && this._repel <= 0) this._setState(ESTATE.WANDER);
    else if (this._arrived() && this._repel > 0) this.hasTarget = false;
  }

  // ------------------------------------------------------------------------------------------
  // The hazmat teams
  // ------------------------------------------------------------------------------------------

  /** Go after one of them. */
  _hunt(m) {
    this.prey = m;
    this._grab = 0;
    this._preyLost = 0;
    this._setState(ESTATE.PREY);
    _alert.x = this.pos.x;
    _alert.y = this.pos.y + 2.2;
    _alert.z = this.pos.z;
    this.bus.emit('entity:alert', _alert);
  }

  _preyOn(dt, px, pz, dist) {
    const m = this.prey;
    const per = this.perception;
    if (!this.npcs || !this.npcs.alive(m)) {
      this.prey = null;
      this._setState(ESTATE.WANDER);
      return;
    }
    // The player, closer than its prey and in plain view, comes first.
    const md = Math.hypot(m.pos.x - this.pos.x, m.pos.z - this.pos.z);
    if (per.seesPlayer && dist < md && this._onSighted(dist)) return;
    if (this.grid.lineOfSight(this.pos.x, this.pos.z, m.pos.x, m.pos.z)) this._preyLost = 0;
    else this._preyLost += dt;
    if (this._preyLost > 3 || this.stateTime > 30 || this.forceRetreat) {
      this.prey = null;
      this._setState(ESTATE.WANDER);
      return;
    }
    if (md < E.catchDistance + 0.25) {
      // In reach: it takes them unless a blow stops it first.
      this.speed = 0;
      this._turnToward(m.pos.x, m.pos.z, dt, 3);
      this._grab += dt;
      if (this._grab >= HZ.tallGrabSeconds) {
        this.npcs.kill(m, 'tall', this.pos.x, this.pos.z);
        this.prey = null;
        this._feedFor = this.rng.range(HZ.tallFeedSeconds[0], HZ.tallFeedSeconds[1]);
        this._setState(ESTATE.FEED);
      }
      return;
    }
    this._grab = Math.max(0, this._grab - dt);
    if (this.grid.clearPath(this.pos.x, this.pos.z, m.pos.x, m.pos.z, E.radius)) {
      this.wpCount = 1;
      this.wpIndex = 0;
      this.waypoints[0] = m.pos.x;
      this.waypoints[1] = m.pos.z;
      this.targetX = m.pos.x;
      this.targetZ = m.pos.z;
      this.hasTarget = true;
      this.needPath = false;
    } else {
      this._repath -= dt;
      if (this._repath <= 0 || !this.hasTarget) {
        this._repath = 0.4;
        this.targetX = m.pos.x;
        this.targetZ = m.pos.z;
        this.hasTarget = true;
        this.needPath = true;
      }
    }
    this._move(dt, HZ.tallPreySpeed, true);
  }

  /**
   * One of them hit it. It stops for a moment and (usually) turns on whoever did it; enough
   * blows and it's driven off for a while.
   * @param {any} m the one who hit it
   * @returns {'none'|'hit'|'repelled'}
   */
  /**
   * Shot by the player: a stagger, and then it comes for them (enough hits and it's driven off).
   * @param {number} x @param {number} z where the shot came from
   * @returns {'none'|'hit'|'repelled'}
   */
  shotByPlayer(x, z) {
    if (!this.active || this._repel > 0) return 'none';
    this.hp -= 1;
    this.stagger = HZ.tallStaggerSeconds;
    this._grab = 0;
    _alert.x = this.pos.x;
    _alert.y = this.pos.y + 2.2;
    _alert.z = this.pos.z;
    this.bus.emit('entity:hurt', _alert);
    this._fromX = x;
    this._fromZ = z;
    if (this.hp <= 0) {
      this._repel = HZ.tallRepelSeconds;
      this.prey = null;
      this._setState(ESTATE.RETREAT);
      return 'repelled';
    }
    this.prey = null;
    this._setState(ESTATE.CHASE);
    return 'hit';
  }

  takeHit(m) {
    if (!this.active || this._repel > 0) return 'none';
    this.hp -= 1;
    this.stagger = HZ.tallStaggerSeconds;
    this._grab = 0;
    _alert.x = this.pos.x;
    _alert.y = this.pos.y + 2.2;
    _alert.z = this.pos.z;
    this.bus.emit('entity:hurt', _alert);
    this._fromX = m.pos.x;
    this._fromZ = m.pos.z;
    if (this.hp <= 0) {
      this._repel = HZ.tallRepelSeconds;
      this.prey = null;
      this._setState(ESTATE.RETREAT);
      return 'repelled';
    }
    if (this.state !== ESTATE.PREY || this.rng.chance(0.5)) {
      if (this.state !== ESTATE.PREY) this._hunt(m);
      else this.prey = m;
    }
    return 'hit';
  }

  // ------------------------------------------------------------------------------------------
  // Locomotion
  // ------------------------------------------------------------------------------------------

  _arrived() {
    return Math.hypot(this.targetX - this.pos.x, this.targetZ - this.pos.z) < E.arriveRadius;
  }

  _turnToward(x, z, dt, rateScale = 1) {
    const want = Math.atan2(-(x - this.pos.x), -(z - this.pos.z));
    const d = wrap(want - this.yaw);
    const step = E.turnRate * rateScale * dt;
    this.yaw += Math.max(-step, Math.min(step, d));
  }

  /**
   * Follow the current path (requesting one within the frame budget), with wall sliding.
   * Outside loaded chunks, move straight at a reduced speed (coarse off-screen simulation).
   * @param {number} dt @param {number} speed @param {boolean} [urgent]
   */
  _move(dt, speed, urgent = false) {
    if (!this.hasTarget) {
      this.speed = 0;
      return;
    }
    if (this.offscreen) {
      const dx = this.targetX - this.pos.x;
      const dz = this.targetZ - this.pos.z;
      const d = Math.hypot(dx, dz);
      const s = Math.min(d, speed * E.offscreenSpeedScale * dt);
      if (d > 1e-3) {
        this.pos.x += (dx / d) * s;
        this.pos.z += (dz / d) * s;
        this.yaw = Math.atan2(-dx, -dz);
      }
      this.speed = s / dt;
      this.needPath = true;
      return;
    }
    // Re-entering streamed chunks inside geometry: pop to the nearest free tile centre, but
    // only if nobody is looking (it never teleports while seen).
    if (this.collision.overlaps(this.pos.x, this.pos.z, E.radius * 0.9) && !this.seenByPlayer) {
      const tx = this.grid.tileX(this.pos.x);
      const tz = this.grid.tileZ(this.pos.z);
      this.pos.x = this.grid.centerX(tx);
      this.pos.z = this.grid.centerZ(tz);
    }
    if (this.needPath && this.budget.tryAcquire(this)) {
      this.needPath = false;
      this._plan(urgent);
    }
    let wx = this.targetX;
    let wz = this.targetZ;
    if (this.wpIndex < this.wpCount) {
      wx = this.waypoints[this.wpIndex * 2];
      wz = this.waypoints[this.wpIndex * 2 + 1];
      if (Math.hypot(wx - this.pos.x, wz - this.pos.z) < 0.5) this.wpIndex++;
      cutCorner(this, this.grid, E.cornerCut, E.radius);
      if (this.wpIndex < this.wpCount) {
        wx = this.waypoints[this.wpIndex * 2];
        wz = this.waypoints[this.wpIndex * 2 + 1];
      }
    } else if (this.wpCount > 0 || !this.hasTarget) {
      this.speed = 0;
      return;
    }
    const dx = wx - this.pos.x;
    const dz = wz - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) {
      this.speed = 0;
      return;
    }
    this._turnToward(wx, wz, dt, urgent ? 2.5 : 1);
    // Up to speed over a few steps; a sharp turn slows it rather than sliding it sideways.
    const v = easeSpeed(this.speed, speed * alignScale(wrap(Math.atan2(-dx, -dz) - this.yaw)), dt, E.accel);
    const s = Math.min(d, v * dt);
    const bx = this.pos.x;
    const bz = this.pos.z;
    this.collision.moveAndSlide(this.pos, (dx / d) * s, (dz / d) * s, E.radius, true);
    this.pos.y = this.grid.floorAt(this.pos.x, this.pos.z);
    const moved = Math.hypot(this.pos.x - bx, this.pos.z - bz);
    this.speed = moved / dt;
    // Stuck on geometry: re-plan.
    if (moved < s * 0.3) {
      this._stuck += dt;
      if (this._stuck > E.stuckRepathSeconds) {
        this._stuck = 0;
        this.needPath = true;
      }
    } else {
      this._stuck = 0;
    }
  }

  /** A* to the target, string-pulled into waypoints. */
  _plan(urgent) {
    const g = this.grid;
    const sx = g.tileX(this.pos.x);
    const sz = g.tileZ(this.pos.z);
    const gx = g.tileX(this.targetX);
    const gz = g.tileZ(this.targetZ);
    const path = this.pathfinder.findPath(sx, sz, gx, gz, true);
    if (!path) {
      this.wpCount = 0;
      // No route. Approach anyway, but only while unseen (never pop through walls on camera).
      if (!this.seenByPlayer && urgent) {
        this.wpCount = 1;
        this.waypoints[0] = this.targetX;
        this.waypoints[1] = this.targetZ;
      }
      this.wpIndex = 0;
      return;
    }
    const n = smoothPath(path, g, E.radius, this.waypoints);
    this.wpCount = n;
    this.wpIndex = 0;
    // If the last waypoint is the goal tile, aim for the exact target point. If the goal tile is
    // buried under furniture the path stops beside it: close the last metres straight on.
    if (n > 0 && path.tx[path.length - 1] === gx && path.tz[path.length - 1] === gz) {
      this.waypoints[(n - 1) * 2] = this.targetX;
      this.waypoints[(n - 1) * 2 + 1] = this.targetZ;
    } else if (n > 0 && n < MAX_WAYPOINTS && g.isBlocked(gx, gz)) {
      this.waypoints[n * 2] = this.targetX;
      this.waypoints[n * 2 + 1] = this.targetZ;
      this.wpCount = n + 1;
    }
    this.debugPath.count = n;
  }

  /** Limping footsteps, heavier and closer together when running. */
  _footsteps(dt, dist, px, pz) {
    if (this.speed < 0.3) return;
    this._stepTimer -= dt;
    if (this._stepTimer > 0) return;
    const k = Math.max(0, Math.min(1, (this.speed - E.wanderSpeed) / (E.chaseSpeed - E.wanderSpeed)));
    const base = E.stepIntervalWander + (E.stepIntervalChase - E.stepIntervalWander) * k;
    this._stepLeft = !this._stepLeft;
    this._stepTimer = base * (this._stepLeft ? 1 : E.limpRatio + 0.25);
    _step.x = this.pos.x;
    _step.y = this.pos.y;
    _step.z = this.pos.z;
    _step.dist = dist;
    _step.drag = !this._stepLeft;
    _step.occluded = !this.grid.lineOfSight(this.pos.x, this.pos.z, px, pz);
    this.bus.emit('entity:footstep', _step);
  }
}

/** Wrap an angle to (−π, π]. @param {number} a */
function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

const _fwd = new THREE.Vector3();
const _self = { x: 0, z: 0, yaw: 0, eyeY: 0 };
const _pl = { x: 0, z: 0, inDarkness: false, flashlightOn: false, beamOnEntity: false, god: false, hidden: '' };
