import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';
import { smoothPath } from './Pathfinding.js';

const S = CONFIG.striders;
const HZ = CONFIG.hazmats;
const MAX_WAYPOINTS = 48;

/**
 * Strider states. LISTEN is the mandatory warning before any RUSH: it stops dead and clicks.
 * IDLE means the slot is empty (not in the world).
 */
export const SSTATE = Object.freeze({
  IDLE: 'IDLE',
  ROAM: 'ROAM',
  STILL: 'STILL',
  LISTEN: 'LISTEN',
  CREEP: 'CREEP',
  RUSH: 'RUSH',
  FEEL: 'FEEL',
  FREEZE: 'FREEZE',
  LEAVE: 'LEAVE',
  /** Beaten to death by a hazmat team: a heap on the floor until it's removed unseen. */
  DEAD: 'DEAD',
});

const _ev = { x: 0, y: 0, z: 0, index: 0, seconds: 0 };

/**
 * One Strider's decision making. It is blind: the only input is sound.
 *
 *  ROAM / STILL  — stalks slowly between random points, or stands utterly still for a while.
 *  LISTEN        — heard something: stops, turns toward it in jerks, and clicks. Every further
 *                  noise raises its certainty (and the clicking quickens). Certain → RUSH, but
 *                  never before it has clicked for `listenMinSeconds` (fairness).
 *  CREEP         — not sure: walks slowly to where the sound was and listens again.
 *  RUSH          — sprints (faster than the player can) to the latest noise; new noises steer it.
 *  FEEL          — arrived: stands with its legs spread, sweeping; anything it hears now is
 *                  answered quickly.
 *  FREEZE        — the Tall One is hunting: it folds up, goes silent and deaf with fear.
 *  LEAVE         — the director wants it gone: walks away until it can be removed unseen.
 *
 * Touching it (or standing where it lands) is death; there is no line of sight rule because
 * there are no eyes.
 */
export class StriderBrain {
  /**
   * @param {number} index
   * @param {{
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   bus: import('../core/EventBus.js').EventBus,
   *   pathfinder: import('./Pathfinding.js').Pathfinder,
   *   budget: { tryAcquire: () => boolean },
   * }} deps
   */
  constructor(index, deps) {
    this.index = index;
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.bus = deps.bus;
    this.pathfinder = deps.pathfinder;
    this.budget = deps.budget;
    this.rng = new Rng(0x57d1 + index * 7919);
    this.pos = new THREE.Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.vx = 0;
    this.vz = 0;
    this.state = SSTATE.IDLE;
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
    /** 0..1+: how sure it is that something is there. */
    this.certainty = 0;
    /** Where it last heard something. */
    this.listenX = 0;
    this.listenZ = 0;
    this.listenFor = 0;
    this.minListen = S.listenMinSeconds;
    /** Seconds left of heightened hunting after a rush. */
    this.huntTime = 0;
    this._stillFor = 0;
    this._thawAt = 0;
    this._jerk = 0;
    this._noBias = false;
    this.offscreen = false;
    /** Loudest noise heard since the last update. */
    this._loud = 0;
    this._nx = 0;
    this._nz = 0;
    /** Set by the manager: can the player see it right now (never relocate while seen). */
    this.seenByPlayer = false;
    /** Seconds spent listening before the most recent rush (tests read this). */
    this.lastListenBeforeRush = 0;
    /** Blows it can still take, and how long the last one has it reeling. */
    this.hp = HZ.striderHits;
    this.stun = 0;
    /** Striking at someone (seconds left): it stands and strikes, nothing else. */
    this.attackT = 0;
    /** Until its next swing (s). */
    this.swingCool = 0;
    /** Dragging a body off (see haul). */
    this.hauling = false;
    /** Its nest, if it has one near (the manager sets this). @type {{ x: number, z: number } | null} */
    this.home = null;
  }

  /**
   * It has hold of someone: it turns to them, rears and strikes (the manager decides what the
   * strike does when it lands).
   * @param {number} x @param {number} z who
   */
  attack(x, z) {
    this.attackT = S.attackSeconds;
    this.yaw = Math.atan2(-(x - this.pos.x), -(z - this.pos.z));
    this.speed = 0;
    this.vx = 0;
    this.vz = 0;
  }

  /**
   * Drag what it's killed off to a place (the game pins the body to its jaws while `hauling`).
   * @param {number} x @param {number} z @returns {boolean} whether it went
   */
  haul(x, z) {
    if (!(this.state === SSTATE.FEEL || this.state === SSTATE.ROAM || this.state === SSTATE.STILL)) return false;
    this._setState(SSTATE.CREEP);
    this.hauling = true;
    this.targetX = x;
    this.targetZ = z;
    this.listenX = x;
    this.listenZ = z;
    this.hasTarget = true;
    this.needPath = true;
    return true;
  }

  /**
   * Go quietly round to a point (another one is listening toward something from the other side).
   * @param {number} x @param {number} z @returns {boolean} whether it went
   */
  flank(x, z) {
    if (!(this.state === SSTATE.ROAM || this.state === SSTATE.STILL)) return false;
    this._setState(SSTATE.CREEP);
    this.targetX = x;
    this.targetZ = z;
    this.listenX = x;
    this.listenZ = z;
    this.hasTarget = true;
    this.needPath = true;
    this.certainty = Math.max(this.certainty, S.creepCertainty);
    return true;
  }

  /** It caught one of the hazmat people: it stops there and feels about (as after a rush). */
  onKill() {
    if (this.state === SSTATE.DEAD || this.state === SSTATE.IDLE) return;
    this._setState(SSTATE.FEEL);
    this.speed = 0;
  }

  /** Reeling from a blow: it can't hurt anyone for a moment. */
  get stunned() {
    return this.stun > 0;
  }

  /**
   * A hazmat hit it. It folds up for a moment, then listens hard toward whoever did it; enough
   * blows and it dies.
   * @param {number} x @param {number} z where the blow came from
   * @returns {'none'|'hit'|'dead'}
   */
  takeHit(x, z) {
    if (!this.active || this.state === SSTATE.DEAD) return 'none';
    this.hp -= 1;
    // A blow in the middle of a strike breaks it off.
    this.attackT = 0;
    _ev.x = this.pos.x;
    _ev.y = this.pos.y + 2.2;
    _ev.z = this.pos.z;
    _ev.index = this.index;
    if (this.hp <= 0) {
      this._setState(SSTATE.DEAD);
      this.speed = 0;
      this.stun = 0;
      this.bus.emit('strider:died', _ev);
      return 'dead';
    }
    this.stun = S.stunSeconds;
    this.bus.emit('strider:hurt', _ev);
    // The blow stops it dead, rush or not; when it comes to, it knows where that came from.
    this._loud = 0;
    this._setState(SSTATE.LISTEN);
    this.speed = 0;
    this.listenFor = S.listenSeconds;
    this.minListen = S.listenHuntingMinSeconds;
    this._jerk = 0;
    this.certainty = Math.max(this.certainty, 0.85);
    this.huntTime = S.huntingSeconds;
    this.listenX = x;
    this.listenZ = z;
    return 'hit';
  }

  reset() {
    this._setState(SSTATE.IDLE);
    this.hp = HZ.striderHits;
    this.attackT = 0;
    this.stun = 0;
    this.speed = 0;
    this.vx = 0;
    this.vz = 0;
    this.certainty = 0;
    this.huntTime = 0;
    this._loud = 0;
    this.wpCount = 0;
    this.hasTarget = false;
  }

  get active() {
    return this.state !== SSTATE.IDLE;
  }

  /**
   * Put it in the world.
   * @param {number} x @param {number} z scene-local tile centre @param {number} yaw
   */
  spawnAt(x, z, yaw) {
    this.pos.set(x, this.grid.floorAt(x, z), z);
    this.yaw = yaw;
    this.certainty = 0;
    this.huntTime = 0;
    this._loud = 0;
    this._noBias = false;
    this.hp = HZ.striderHits;
    this.attackT = 0;
    this.stun = 0;
    this._setState(SSTATE.ROAM);
  }

  despawn() {
    this.reset();
  }

  _setState(s) {
    if (s === this.state) return;
    if (s !== SSTATE.CREEP) this.hauling = false;
    this.state = s;
    this.stateTime = 0;
    this.hasTarget = false;
    this.wpCount = 0;
  }

  /** Floating-origin shift. */
  translate(dx, dz) {
    this.pos.x += dx;
    this.pos.z += dz;
    this.targetX += dx;
    this.targetZ += dz;
    this.listenX += dx;
    this.listenZ += dz;
    this._nx += dx;
    this._nz += dz;
    for (let i = 0; i < this.wpCount; i++) {
      this.waypoints[i * 2] += dx;
      this.waypoints[i * 2 + 1] += dz;
    }
  }

  /**
   * A noise happened (footstep, flashlight click). Walls muffle it.
   * @param {number} x @param {number} z scene-local @param {number} radius metres
   */
  hear(x, z, radius) {
    if (!this.active || this.state === SSTATE.FREEZE || this.state === SSTATE.DEAD) return;
    let r = radius * S.hearingScale * (this.huntTime > 0 ? S.huntingHearingBoost : 1);
    const d = Math.hypot(x - this.pos.x, z - this.pos.z);
    if (d > r) return;
    if (!this.grid.lineOfSight(this.pos.x, this.pos.z, x, z)) {
      r *= S.occludedHearing;
      if (d > r) return;
    }
    const loud = 1 - d / r;
    if (loud < S.hearThreshold || loud <= this._loud) return;
    this._loud = loud;
    this._nx = x;
    this._nz = z;
  }

  /**
   * @param {number} dt
   * @param {{ player: THREE.Vector3, frozen: boolean, leave: boolean, god: boolean, hidden?: string }} ctx
   * @returns {boolean} true if it caught the player this step
   */
  update(dt, ctx) {
    if (this.state === SSTATE.IDLE) return false;
    this.stateTime += dt;
    if (this.state === SSTATE.DEAD) {
      this.speed = 0;
      this.vx = 0;
      this.vz = 0;
      this._loud = 0;
      return false;
    }
    if (this.stun > 0) {
      this.stun -= dt;
      this.speed = 0;
      this.vx = 0;
      this.vz = 0;
      this._loud = 0;
      return false;
    }
    if (this.attackT > 0) {
      this.attackT -= dt;
      this.speed = 0;
      this.vx = 0;
      this.vz = 0;
      this._loud = 0;
      return false;
    }
    if (this.huntTime > 0) this.huntTime = Math.max(0, this.huntTime - dt);
    this.certainty = Math.max(0, this.certainty - S.certaintyDecay * dt);
    const loud = this._loud;
    const nx = this._nx;
    const nz = this._nz;
    this._loud = 0;
    const heard = loud > 0;
    const p = ctx.player;
    const dist = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
    this.offscreen = !this.grid.isLoaded(this.grid.tileX(this.pos.x), this.grid.tileZ(this.pos.z));
    const bx = this.pos.x;
    const bz = this.pos.z;

    // Director overrides: fear of the Tall One beats everything; a rush finishes before leaving.
    if (ctx.frozen && this.state !== SSTATE.FREEZE) {
      this._setState(SSTATE.FREEZE);
      this.certainty = 0;
    } else if (ctx.leave && this.state !== SSTATE.LEAVE && this.state !== SSTATE.FREEZE && this.state !== SSTATE.RUSH && this.state !== SSTATE.DEAD) {
      this._setState(SSTATE.LEAVE);
    }

    switch (this.state) {
      case SSTATE.ROAM: this._roam(dt, p, heard, loud, nx, nz); break;
      case SSTATE.STILL:
        this.speed = 0;
        if (heard) this._listen(loud, nx, nz);
        else if (this.stateTime > this._stillFor) this._setState(SSTATE.ROAM);
        break;
      case SSTATE.LISTEN: this._listening(dt, heard, loud, nx, nz); break;
      case SSTATE.CREEP:
        // (Dragging a kill home, only something loud makes it drop it.)
        if (heard && (!this.hauling || loud > S.haulDistract)) {
          this._listen(loud, nx, nz);
          break;
        }
        if (this._arrived()) {
          this._listen(0, this.listenX, this.listenZ);
          this.listenFor = S.listenSeconds * 0.7;
          break;
        }
        this._move(dt, S.creepSpeed, false);
        break;
      case SSTATE.RUSH: this._rush(dt, heard, nx, nz); break;
      case SSTATE.FEEL:
        this.speed = 0;
        if (heard) this._listen(loud, nx, nz);
        else if (this.stateTime > S.feelSeconds) {
          this._noBias = true;
          this._setState(SSTATE.ROAM);
        }
        break;
      case SSTATE.FREEZE:
        this.speed = 0;
        if (!ctx.frozen) {
          if (this._thawAt <= 0) this._thawAt = this.stateTime + this.rng.range(1.5, 4);
          if (this.stateTime > this._thawAt) {
            this._thawAt = 0;
            this._noBias = true;
            this._setState(SSTATE.ROAM);
          }
        } else {
          this._thawAt = 0;
        }
        break;
      case SSTATE.LEAVE: this._leave(dt, p); break;
      default: break;
    }

    this.pos.y = this.grid.floorAt(this.pos.x, this.pos.z);
    this.vx = dt > 0 ? (this.pos.x - bx) / dt : 0;
    this.vz = dt > 0 ? (this.pos.z - bz) / dt : 0;

    // Touch. Its legs sweep wider while it feels around after a rush. Hiding: a locker can't be
    // felt through; under something, only feeling about right on top of you finds you.
    if (ctx.god || this.state === SSTATE.FREEZE || this.state === SSTATE.LEAVE) return false;
    if (ctx.hidden === 'in') return false;
    if (ctx.hidden && !(this.state === SSTATE.FEEL && dist < 0.9)) return false;
    const reach = this.state === SSTATE.FEEL || this.state === SSTATE.RUSH ? S.feelTouchRadius : S.touchRadius;
    return dist < reach && Math.abs(p.y - this.pos.y) < S.catchHeight;
  }

  // ------------------------------------------------------------------------------------------
  // States
  // ------------------------------------------------------------------------------------------

  _roam(dt, p, heard, loud, nx, nz) {
    if (heard) {
      this._listen(loud, nx, nz);
      return;
    }
    if (!this.hasTarget || this._arrived() || this.stateTime > S.roamTargetSeconds) {
      const atHome = this.home && Math.hypot(this.home.x - this.pos.x, this.home.z - this.pos.z) < 4;
      if (this.hasTarget && this.rng.chance(atHome ? 0.85 : S.stillChance)) {
        this._stillFor = this.rng.range(S.stillSeconds[0], S.stillSeconds[1]) * (atHome ? 2.5 : 1);
        this._setState(SSTATE.STILL);
        return;
      }
      this.stateTime = 0;
      this._pickRoamTarget(p);
    }
    this._move(dt, S.roamSpeed, false);
  }

  _pickRoamTarget(p) {
    // Back to its nest now and then, to rest there.
    const home = this.home;
    if (home && this.rng.chance(S.nests.homeChance)) {
      this.targetX = home.x + this.rng.range(-2, 2);
      this.targetZ = home.z + this.rng.range(-2, 2);
      this.hasTarget = true;
      this.needPath = true;
      return;
    }
    const bias = this._noBias ? 0 : S.roamPlayerBias;
    this._noBias = false;
    const a = this.rng.range(0, Math.PI * 2);
    let dx = Math.cos(a);
    let dz = Math.sin(a);
    const tx = p.x - this.pos.x;
    const tz = p.z - this.pos.z;
    const tl = Math.hypot(tx, tz) || 1;
    dx = dx * (1 - bias) + (tx / tl) * bias;
    dz = dz * (1 - bias) + (tz / tl) * bias;
    const l = Math.hypot(dx, dz) || 1;
    const d = this.rng.range(S.roamRadius * 0.35, S.roamRadius);
    this.targetX = this.pos.x + (dx / l) * d;
    this.targetZ = this.pos.z + (dz / l) * d;
    this.hasTarget = true;
    this.needPath = true;
  }

  /**
   * Stop and listen toward a sound (the warning cue: clicking).
   * @param {number} loud @param {number} x @param {number} z
   */
  _listen(loud, x, z) {
    const fresh = this.state !== SSTATE.LISTEN;
    if (fresh) {
      this._setState(SSTATE.LISTEN);
      this.certainty += loud * S.certaintyFirst;
      this.listenFor = S.listenSeconds;
      this.minListen = this.huntTime > 0 ? S.listenHuntingMinSeconds : S.listenMinSeconds;
      this._jerk = 0;
      this.listenX = x;
      this.listenZ = z;
      _ev.x = this.pos.x;
      _ev.y = this.pos.y + 2.2;
      _ev.z = this.pos.z;
      _ev.index = this.index;
      _ev.seconds = this.listenFor;
      this.bus.emit('strider:listen', _ev);
    }
  }

  _listening(dt, heard, loud, nx, nz) {
    this.speed = 0;
    if (heard) {
      this.certainty += loud * S.certaintyGain;
      this.listenX = nx;
      this.listenZ = nz;
      this.listenFor = Math.min(S.listenMaxSeconds, Math.max(this.listenFor, this.stateTime + S.listenExtendPerNoise));
      _ev.x = this.pos.x;
      _ev.y = this.pos.y + 2.2;
      _ev.z = this.pos.z;
      _ev.index = this.index;
      this.bus.emit('strider:hear', _ev);
    }
    // Turn toward the sound in sudden jerks, not smoothly.
    this._jerk -= dt;
    if (this._jerk <= 0) {
      this._jerk = this.rng.range(0.22, 0.45);
      const want = Math.atan2(-(this.listenX - this.pos.x), -(this.listenZ - this.pos.z));
      this.yaw += wrap(want - this.yaw) * this.rng.range(0.4, 0.8);
    }
    if (this.certainty >= 1 && this.stateTime >= this.minListen) {
      this.lastListenBeforeRush = this.stateTime;
      this._startRush(this.listenX, this.listenZ);
      return;
    }
    if (this.stateTime >= this.listenFor) {
      if (this.certainty >= S.creepCertainty) {
        this._setState(SSTATE.CREEP);
        this.targetX = this.listenX;
        this.targetZ = this.listenZ;
        this.hasTarget = true;
        this.needPath = true;
      } else {
        this._setState(SSTATE.ROAM);
      }
    }
  }

  _startRush(x, z) {
    this._setState(SSTATE.RUSH);
    this.certainty = 0;
    this.huntTime = S.huntingSeconds;
    this.targetX = x;
    this.targetZ = z;
    this.hasTarget = true;
    this.needPath = true;
    _ev.x = this.pos.x;
    _ev.y = this.pos.y + 2.2;
    _ev.z = this.pos.z;
    _ev.index = this.index;
    this.bus.emit('strider:rush', _ev);
  }

  _rush(dt, heard, nx, nz) {
    this.huntTime = S.huntingSeconds;
    if (heard) {
      // Still running: every sound steers it.
      this.targetX = nx;
      this.targetZ = nz;
      this.hasTarget = true;
      this._repath -= dt;
      if (this._repath <= 0) {
        this._repath = S.rushRepathSeconds;
        this.needPath = true;
      }
    }
    if (this._arrived() || this.stateTime > 12 || (this._stuck > 1.2 && this.speed < 0.3)) {
      this._stuck = 0;
      this._setState(SSTATE.FEEL);
      return;
    }
    this._move(dt, S.rushSpeed, true);
  }

  _leave(dt, p) {
    if (!this.hasTarget) {
      const a = Math.atan2(this.pos.z - p.z, this.pos.x - p.x) + this.rng.range(-0.8, 0.8);
      this.targetX = this.pos.x + Math.cos(a) * 40;
      this.targetZ = this.pos.z + Math.sin(a) * 40;
      this.hasTarget = true;
      this.needPath = true;
    }
    if (this._arrived()) this.hasTarget = false;
    this._move(dt, S.leaveSpeed, false);
  }

  // ------------------------------------------------------------------------------------------
  // Locomotion
  // ------------------------------------------------------------------------------------------

  _arrived() {
    return Math.hypot(this.targetX - this.pos.x, this.targetZ - this.pos.z) < S.arriveRadius;
  }

  _turnToward(x, z, dt, rate) {
    const want = Math.atan2(-(x - this.pos.x), -(z - this.pos.z));
    const d = wrap(want - this.yaw);
    const step = rate * dt;
    this.yaw += Math.max(-step, Math.min(step, d));
  }

  /**
   * Follow the path to the target (planning within the shared per-frame A* budget), sliding
   * along walls. Outside streamed chunks it walks straight at reduced speed.
   * @param {number} dt @param {number} speed @param {boolean} urgent
   */
  _move(dt, speed, urgent) {
    if (!this.hasTarget) {
      this.speed = 0;
      return;
    }
    if (this.offscreen) {
      const dx = this.targetX - this.pos.x;
      const dz = this.targetZ - this.pos.z;
      const d = Math.hypot(dx, dz);
      const s = Math.min(d, speed * S.offscreenSpeedScale * dt);
      if (d > 1e-3) {
        this.pos.x += (dx / d) * s;
        this.pos.z += (dz / d) * s;
        this.yaw = Math.atan2(-dx, -dz);
      }
      this.speed = dt > 0 ? s / dt : 0;
      this.needPath = true;
      return;
    }
    // Back in streamed chunks but inside geometry: pop to the tile centre, only when unseen.
    if (this.collision.overlaps(this.pos.x, this.pos.z, S.radius * 0.9) && !this.seenByPlayer) {
      this.pos.x = this.grid.centerX(this.grid.tileX(this.pos.x));
      this.pos.z = this.grid.centerZ(this.grid.tileZ(this.pos.z));
    }
    if (this.needPath && this.budget.tryAcquire(this)) {
      this.needPath = false;
      this._plan();
    }
    let wx = this.targetX;
    let wz = this.targetZ;
    if (this.wpIndex < this.wpCount) {
      wx = this.waypoints[this.wpIndex * 2];
      wz = this.waypoints[this.wpIndex * 2 + 1];
      if (Math.hypot(wx - this.pos.x, wz - this.pos.z) < 0.5) {
        this.wpIndex++;
        if (this.wpIndex < this.wpCount) {
          wx = this.waypoints[this.wpIndex * 2];
          wz = this.waypoints[this.wpIndex * 2 + 1];
        }
      }
    } else if (this.wpCount > 0) {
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
    this._turnToward(wx, wz, dt, urgent ? S.rushTurnRate : S.turnRate);
    const s = Math.min(d, speed * dt);
    const bx = this.pos.x;
    const bz = this.pos.z;
    this.collision.moveAndSlide(this.pos, (dx / d) * s, (dz / d) * s, S.radius, true);
    const moved = Math.hypot(this.pos.x - bx, this.pos.z - bz);
    this.speed = dt > 0 ? moved / dt : 0;
    if (moved < s * 0.3) {
      this._stuck += dt;
      if (this._stuck > S.stuckRepathSeconds) {
        this.needPath = true;
        if (!urgent) {
          this._stuck = 0;
          this.hasTarget = false;
        }
      }
    } else {
      this._stuck = 0;
    }
  }

  _plan() {
    const g = this.grid;
    const path = this.pathfinder.findPath(g.tileX(this.pos.x), g.tileZ(this.pos.z), g.tileX(this.targetX), g.tileZ(this.targetZ), true);
    this.wpIndex = 0;
    if (!path) {
      this.wpCount = 0;
      return;
    }
    const n = smoothPath(path, g, S.radius, this.waypoints);
    this.wpCount = Math.min(n, MAX_WAYPOINTS);
    const gx = g.tileX(this.targetX);
    const gz = g.tileZ(this.targetZ);
    if (this.wpCount > 0 && path.tx[path.length - 1] === gx && path.tz[path.length - 1] === gz) {
      this.waypoints[(this.wpCount - 1) * 2] = this.targetX;
      this.waypoints[(this.wpCount - 1) * 2 + 1] = this.targetZ;
    } else if (this.wpCount > 0 && this.wpCount < MAX_WAYPOINTS && g.isBlocked(gx, gz)) {
      // The sound came from inside a heap: go right up to it.
      this.waypoints[this.wpCount * 2] = this.targetX;
      this.waypoints[this.wpCount * 2 + 1] = this.targetZ;
      this.wpCount++;
    }
  }
}

/** Wrap an angle to (−π, π]. @param {number} a */
function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}
