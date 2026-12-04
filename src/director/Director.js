import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';
import { ESTATE } from '../entity/EntityBrain.js';

const D = CONFIG.director;
const SP = CONFIG.striders;

/** Director phases. FINALE is the permanent peak after the fifth page. */
export const PHASE = Object.freeze({ BUILD_UP: 'BUILD-UP', PEAK: 'PEAK', RELIEF: 'RELIEF', FINALE: 'FINALE' });

const _phase = { phase: '', previous: '' };
const _pos = { x: 0, y: 0, z: 0 };
const _to = { x: 0, y: 0, z: 0 };

/**
 * The AI pacing director (after Left 4 Dead). It owns the rhythm of fear:
 *
 *  BUILD-UP (60–120 s): quiet. The entity may exist but only wanders, far away; sparse distant
 *    sounds; the occasional set piece.
 *  PEAK: aggression is allowed and the entity is nudged toward the player; flicker and hum swell.
 *    Ends after an escape (chase lost), a time cap, or sustained maximum tension.
 *  RELIEF (30–45 s): the entity is sent away, the hum softens, and help turns up nearby.
 *
 * It also keeps the Strider population: none for the first minute, then a couple in build-up,
 * one during a peak (the Tall One is the threat then), none in relief (they walk off), and they
 * go rigid and silent whenever the Tall One is on the hunt, so two threats never stack.
 *
 * Tension (0–100) is a smoothed blend of entity proximity, chases, low sanity and low resources.
 * Every decision is logged for the F3 overlay.
 */
export class Director {
  /**
   * @param {{
   *   bus: import('../core/EventBus.js').EventBus,
   *   brain: import('../entity/EntityBrain.js').EntityBrain,
   *   world: import('../world/World.js').World,
   *   ambience: import('../audio/Ambience.js').Ambience,
   *   synth: import('../audio/Synth.js').Synth,
   *   audio: import('../audio/AudioEngine.js').AudioEngine,
   *   batteries: import('../items/Batteries.js').Batteries,
   *   striders: import('../entity/Striders.js').Striders,
   * }} deps
   */
  constructor(deps) {
    this.bus = deps.bus;
    this.brain = deps.brain;
    this.world = deps.world;
    this.ambience = deps.ambience;
    this.synth = deps.synth;
    this.audio = deps.audio;
    this.batteries = deps.batteries;
    this.striders = deps.striders;
    this.rng = new Rng(0xd1ec);
    /** @type {string[]} */
    this.logLines = [];
    this.reset();
  }

  reset() {
    this.phase = PHASE.BUILD_UP;
    this.phaseTime = 0;
    this.phaseLength = this.rng.range(D.buildUp[0], D.buildUp[1]);
    this.tension = 0;
    this._rawTension = 0;
    this.time = 0;
    this._dormantFor = this.rng.range(D.dormantAtStart[0], D.dormantAtStart[1]);
    this._firstBuild = true;
    this._setPieceCooldown = D.setPieceCooldown * 0.5;
    this._hadChase = false;
    this._capTime = 0;
    this._phoneWx = 0;
    this._phoneWz = 0;
    this._phoneTime = 0;
    this._spawnRetry = 0;
    this._reliefDropDone = false;
    this._striderIntro = this.rng.range(SP.introAt[0], SP.introAt[1]);
    this._striderWant = -1;
    this._wasFrozen = false;
    this._skitter = null;
    this._skitterTick = 0;
    this.logLines.length = 0;
    this.log(`run start: build-up ${this.phaseLength.toFixed(0)} s, entity dormant ${this._dormantFor.toFixed(0)} s, striders at ${this._striderIntro.toFixed(0)} s`);
  }

  /** @param {string} text */
  log(text) {
    const line = `${fmt(this.time)} ${text}`;
    this.logLines.push(line);
    if (this.logLines.length > D.logSize) this.logLines.shift();
    this.bus.emit('director:log', line);
  }

  _setPhase(p, length) {
    _phase.previous = this.phase;
    _phase.phase = p;
    this.phase = p;
    this.phaseTime = 0;
    this.phaseLength = length;
    this._hadChase = false;
    this._capTime = 0;
    this._reliefDropDone = false;
    this.bus.emit('director:phase', _phase);
    this.log(`phase → ${p}${Number.isFinite(length) ? ` (${length.toFixed(0)} s)` : ''}`);
    const L = this.world.lighting;
    if (p === PHASE.PEAK || p === PHASE.FINALE) {
      L.flickerRate = D.peakFlickerRate;
      this.ambience.humScale = CONFIG.audio.hum.peakScale;
      this.audio.fadeBus('ambience', D.peakAmbience, 2);
    } else if (p === PHASE.RELIEF) {
      L.flickerRate = D.reliefFlickerRate;
      this.ambience.humScale = CONFIG.audio.hum.reliefScale;
      this.audio.fadeBus('ambience', D.reliefAmbience, 4);
    } else {
      L.flickerRate = 1;
      this.ambience.humScale = 1;
      this.audio.fadeBus('ambience', 1, 3);
    }
  }

  /** The fifth page was taken: the building exhales and everything comes for you. */
  startFinale() {
    this.world.lighting.blackoutAll(D.finaleLightsOutSeconds);
    this.log('FINALE: all lights cut, exit revealed, entity hunts');
    this._setPhase(PHASE.FINALE, Infinity);
  }

  /**
   * @param {number} dt
   * @param {{
   *   player: import('three').Vector3,
   *   camera: import('three').Camera,
   *   yaw: number,
   *   sanity: number,
   *   battery: number,
   *   stamina: number,
   *   entitySeen: boolean,
   * }} s
   */
  update(dt, s) {
    this.time += dt;
    this.phaseTime += dt;
    const b = this.brain;
    const p = s.player;
    const dist = b.active ? Math.hypot(b.pos.x - p.x, b.pos.z - p.z) : Infinity;

    // --- Tension --------------------------------------------------------------------------
    let t = 0;
    if (b.active) t += Math.max(0, 1 - dist / D.tensionProximityRange) * D.tensionProximity;
    if (b.state === ESTATE.CHASE || b.state === ESTATE.ALERT) t += D.tensionChase;
    else if (b.state === ESTATE.STALK) t += D.tensionStalk;
    t += (1 - s.sanity / 100) * D.tensionLowSanity;
    const low = (s.battery < 0.25 ? 0.6 : 0) + (s.stamina < 0.25 ? 0.4 : 0);
    t += low * D.tensionLowResources;
    const st = this.striders;
    if (st.activeCount > 0) {
      t += Math.max(0, 1 - st.nearestDist / SP.tensionProximityRange) * SP.tensionProximity;
      if (st.rushing) t += SP.tensionRush;
      else if (st.listening) t += SP.tensionListen;
    }
    this._rawTension = Math.min(100, t);
    this.tension += (this._rawTension - this.tension) * (1 - Math.exp(-dt / D.tensionSmoothing));

    // --- Entity lifecycle ------------------------------------------------------------------
    if (!b.active) {
      const wantAwake = this.phase !== PHASE.BUILD_UP || !this._firstBuild || this.phaseTime > this._dormantFor;
      this._spawnRetry -= dt;
      if (wantAwake && this._spawnRetry <= 0) {
        this._spawnRetry = 1;
        const finale = this.phase === PHASE.FINALE;
        if (b.trySpawn(p, s.camera, finale ? 50 : CONFIG.entity.spawnMinDistance, finale ? 75 : CONFIG.entity.spawnMaxDistance)) {
          this.log(`entity spawned ${Math.hypot(b.pos.x - p.x, b.pos.z - p.z).toFixed(0)} m away (out of sight)`);
        }
      }
    }

    // --- Phase machine --------------------------------------------------------------------
    switch (this.phase) {
      case PHASE.BUILD_UP:
        b.allowAggression = false;
        b.keepAway = D.buildUpMinDistance;
        b.hunt = false;
        b.forceRetreat = false;
        if (this.phaseTime >= this.phaseLength) {
          this._firstBuild = false;
          this._setPhase(PHASE.PEAK, this.rng.range(D.peakMax[0], D.peakMax[1]));
        }
        break;
      case PHASE.PEAK: {
        b.allowAggression = true;
        b.keepAway = 0;
        b.hunt = true;
        b.forceRetreat = false;
        if (b.state === ESTATE.CHASE) this._hadChase = true;
        const escaped = this._hadChase && (b.state === ESTATE.WANDER || b.state === ESTATE.SEARCH) && dist > D.escapeDistance;
        if (this.tension > D.peakTensionCap) this._capTime += dt;
        else this._capTime = 0;
        if (escaped) {
          this.log('player escaped the chase → relief');
          this._toRelief();
        } else if (this._capTime > D.peakCapSeconds && b.state !== ESTATE.CHASE) {
          this.log('tension capped too long → relief');
          this._toRelief();
        } else if (this.phaseTime >= this.phaseLength && b.state !== ESTATE.CHASE && b.state !== ESTATE.ALERT) {
          this.log('peak timed out → relief');
          this._toRelief();
        }
        break;
      }
      case PHASE.RELIEF:
        b.allowAggression = false;
        b.keepAway = D.buildUpMinDistance + 10;
        b.hunt = false;
        b.forceRetreat = this.phaseTime < this.phaseLength * 0.6;
        if (!this._reliefDropDone && this.phaseTime > D.reliefHelpDelay) {
          this._reliefDropDone = true;
          this._reliefHelp(s);
        }
        if (this.phaseTime >= this.phaseLength) {
          b.forceRetreat = false;
          this._setPhase(PHASE.BUILD_UP, this.rng.range(D.buildUp[0], D.buildUp[1]));
        }
        break;
      case PHASE.FINALE:
        b.allowAggression = true;
        b.keepAway = 0;
        b.hunt = true;
        b.forceRetreat = false;
        break;
      default:
        break;
    }

    this._populate();
    this._setPieces(dt, s);
    this._updateSkitter(dt, s);
    this.ambience.distantEnabled = this.phase !== PHASE.PEAK || this.tension < 50;
  }

  /** How many Striders this phase wants, and whether they must freeze or leave. */
  _populate() {
    const st = this.striders;
    const b = this.brain;
    const P = SP.population;
    let want = 0;
    if (this.time >= this._striderIntro) {
      if (this.phase === PHASE.BUILD_UP) want = P.buildUp;
      else if (this.phase === PHASE.PEAK) want = P.peak;
      else if (this.phase === PHASE.RELIEF) want = P.relief;
      else want = P.finale;
    }
    if (want !== this._striderWant) {
      if (this._striderWant >= 0 || want > 0) this.log(`striders wanted: ${want}`);
      this._striderWant = want;
    }
    st.want = want;
    st.leave = this.phase === PHASE.RELIEF;
    const frozen = b.state === ESTATE.ALERT || b.state === ESTATE.CHASE;
    if (frozen !== this._wasFrozen) {
      this._wasFrozen = frozen;
      if (st.activeCount > 0) this.log(frozen ? 'striders freeze: the Tall One is hunting' : 'striders thaw');
    }
    st.frozen = frozen;
  }

  /** The lights under the skittering thing dip as it passes over them. */
  _updateSkitter(dt, s) {
    const k = this._skitter;
    if (!k) return;
    k.t += dt;
    this._skitterTick -= dt;
    if (this._skitterTick <= 0) {
      this._skitterTick = 0.2;
      const u = Math.min(1, k.t / k.secs);
      this.world.lighting.onEntityFootstep(k.x0 + (k.x1 - k.x0) * u, k.z0 + (k.z1 - k.z0) * u, s.player.x, s.player.z);
    }
    if (k.t >= k.secs) this._skitter = null;
  }

  _toRelief() {
    this._setPhase(PHASE.RELIEF, this.rng.range(D.relief[0], D.relief[1]));
    this.log('entity ordered to retreat');
  }

  /** Relief brings something useful within reach, out of sight. */
  _reliefHelp(s) {
    if (s.battery < 0.6 && this.rng.chance(D.reliefBatteryChance)) {
      const p = s.player;
      const g = this.world.grid;
      for (let i = 0; i < 20; i++) {
        const a = this.rng.range(0, Math.PI * 2);
        const d = this.rng.range(D.reliefItemDistance[0], D.reliefItemDistance[1]);
        const x = p.x + Math.cos(a) * d;
        const z = p.z + Math.sin(a) * d;
        if (!g.isLoaded(g.tileX(x), g.tileZ(z)) || g.isBlocked(g.tileX(x), g.tileZ(z))) continue;
        if (this.world.collision.overlaps(x, z, 0.3)) continue;
        if (g.lineOfSight(p.x, p.z, x, z)) continue;
        this.batteries.spawnBonus(g.centerX(g.tileX(x)), g.centerZ(g.tileZ(z)));
        this.log(`relief: bonus battery ${d.toFixed(0)} m away`);
        return;
      }
    }
    this.bus.emit('director:reliefHint', null);
    this.log('relief: nearest page flutters louder');
  }

  /** At most one set piece every few minutes, only when things are quiet. */
  _setPieces(dt, s) {
    this._setPieceCooldown -= dt;
    const p = s.player;
    // The phone stops when you get close (and never tells you why it rang).
    if (this.ambience.phone) {
      this._phoneTime += dt;
      const ox = this.world.origin.x;
      const oz = this.world.origin.z;
      const d = Math.hypot(this._phoneWx - ox - p.x, this._phoneWz - oz - p.z);
      if (d < D.phoneStopDistance || this._phoneTime > D.phoneMaxSeconds) {
        this.ambience.stopPhone();
        this.log(d < D.phoneStopDistance ? 'phone stopped: player got close' : 'phone stopped ringing');
      }
    }
    if (this._setPieceCooldown > 0) return;
    if (this.phase === PHASE.PEAK || this.phase === PHASE.FINALE) return;
    if (!this.rng.chance(D.setPieceChancePerSecond * dt)) return;
    this._setPieceCooldown = D.setPieceCooldown;
    const g = this.world.grid;
    let pick = this.rng.int(0, 3);
    // The ceiling void only exists over ordinary rooms.
    if (pick === 3 && g.ceilAt(p.x, p.z) - g.floorAt(p.x, p.z) > 3.6) pick = 1;
    if (pick === 3) {
      // Claws in the ceiling: from behind you, over your head, on ahead.
      const fx = -Math.sin(s.yaw);
      const fz = -Math.cos(s.yaw);
      const len = this.rng.range(D.skitterLength[0], D.skitterLength[1]);
      const side = this.rng.range(-0.35, 0.35);
      const y = g.ceilAt(p.x, p.z) + 0.25;
      _pos.x = p.x - fx * len * 0.5 + fz * side * len; _pos.y = y; _pos.z = p.z - fz * len * 0.5 - fx * side * len;
      _to.x = p.x + fx * len * 0.5 - fz * side * len; _to.y = y; _to.z = p.z + fz * len * 0.5 + fx * side * len;
      const secs = this.rng.range(D.skitterSeconds[0], D.skitterSeconds[1]);
      this.synth.ceilingSkitter(_pos, _to, secs);
      this._skitter = { t: 0, secs, x0: _pos.x, z0: _pos.z, x1: _to.x, z1: _to.z };
      this._skitterTick = 0;
      this.log('set piece: something crawls through the ceiling overhead');
      return;
    }
    if (pick === 0) {
      // Lights die row by row, sweeping toward you from ahead.
      const fx = -Math.sin(s.yaw);
      const fz = -Math.cos(s.yaw);
      const d = Math.min(40, g.raycast(p.x, p.z, fx, fz, 40, false, false));
      const sx = p.x + fx * d;
      const sz = p.z + fz * d;
      this.world.lighting.blackoutWave(sx, sz, p.x, p.z);
      _pos.x = sx; _pos.y = p.y + 2.5; _pos.z = sz;
      this.synth.breaker(_pos);
      this.log('set piece: lights out, row by row, toward the player');
    } else if (pick === 1) {
      const a = this.rng.range(0, Math.PI * 2);
      const d = this.rng.range(D.doorSlamDistance[0], D.doorSlamDistance[1]);
      _pos.x = p.x + Math.cos(a) * d; _pos.y = p.y + 1.2; _pos.z = p.z + Math.sin(a) * d;
      this.synth.doorSlam(_pos);
      this.log(`set piece: a door slams ${d.toFixed(0)} m away`);
    } else {
      for (let i = 0; i < 20; i++) {
        const a = this.rng.range(0, Math.PI * 2);
        const d = this.rng.range(D.phoneDistance[0], D.phoneDistance[1]);
        const x = p.x + Math.cos(a) * d;
        const z = p.z + Math.sin(a) * d;
        if (!g.isLoaded(g.tileX(x), g.tileZ(z))) continue;
        this._phoneWx = x + this.world.origin.x;
        this._phoneWz = z + this.world.origin.z;
        this._phoneTime = 0;
        this.ambience.startPhone(this._phoneWx, this._phoneWz, g.floorAt(x, z) + 0.8);
        this.log(`set piece: a phone rings ${d.toFixed(0)} m away`);
        return;
      }
    }
  }
}

/** @param {number} t seconds */
function fmt(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
