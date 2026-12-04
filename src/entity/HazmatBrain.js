import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';
import { alignScale, cutCorner, easeSpeed } from './Locomotion.js';
import { smoothPath } from './Pathfinding.js';
import { TOOL_ACTION } from './Hazmat.js';
import { MAD_WORDS, SAY, callsign, line, surname } from './Stories.js';

const H = CONFIG.hazmats;
/** How they react when you're hostile (see `_hostility`). */
const X = CONFIG.hostility;
const MAX_WAYPOINTS = 48;
/** Breadcrumbs the leader drops for the others to follow (a ring buffer). */
const CRUMBS = 96;
const CRUMB_STEP = 0.5;
const HALF_FOV = ((H.fovDegrees / 2) * Math.PI) / 180;

/** Team states. */
export const HZ = Object.freeze({
  IDLE: 'IDLE',
  PATROL: 'PATROL',
  HALT: 'HALT',
  ALERT: 'ALERT',
  FIGHT: 'FIGHT',
  FLEE: 'FLEE',
  REGROUP: 'REGROUP',
  /** The base crew: everyone at their job. */
  WORK: 'WORK',
  /** The base crew under attack: the armed fight, the rest shelter by the door out. */
  DEFEND: 'DEFEND',
  /** The base crew going back to their posts. */
  RECOVER: 'RECOVER',
});

/**
 * Something the teams can run into (rebuilt by the manager every step). The player is one too,
 * once they've turned on them.
 * @typedef {{ kind: 'tall'|'strider'|'player', id: number, x: number, y: number, z: number, frozen: boolean, ref: any }} Threat
 */

/** What a threat is called, in the log. */
export function threatName(kind) {
  return kind === 'tall' ? 'the Tall One' : kind === 'player' ? 'the civilian' : 'a Strider';
}

/**
 * What a team needs from the world around it (the manager, or a stub in tests).
 * @typedef {{
 *   hit: (t: Threat, m: HazmatMember) => void,
 *   sound: (kind: string, m: HazmatMember) => void,
 *   noise: (x: number, z: number, radius: number) => void,
 *   log: (msg: string) => void,
 *   shot?: (m: HazmatMember, t: Threat) => void,
 *   flash?: (m: HazmatMember) => void,
 *   call?: (sq: HazmatSquad, x: number, z: number, kind: string, t?: Threat) => void,
 *   takeGun?: (m: HazmatMember, body: HazmatMember) => void,
 *   say?: (m: HazmatMember, text: string) => void,
 *   rep?: () => number,
 *   blame?: (k: number) => void,
 *   hidden?: () => boolean,
 *   mark?: (m: HazmatMember, x: number, y: number, z: number, nx: number, nz: number, text: string, color: string) => void,
 *   throwGadget?: (m: HazmatMember, kind: 'flare'|'radio', x: number, z: number) => void,
 *   dragBody?: (body: HazmatMember, by: HazmatMember | null) => void,
 *   morgue?: (sq: any) => ({ x: number, z: number } | null),
 *   lightAt?: (x: number, z: number) => number,
 *   warnShot?: (m: HazmatMember) => void,
 *   hitPlayer?: (m: HazmatMember) => void,
 *   escorted?: () => void,
 *   step?: (m: HazmatMember) => void,
 *   chore?: (sq: HazmatSquad) => boolean,
 *   stain?: (m: HazmatMember, zones: any[], amt: number, black?: boolean) => void,
 *   firstAid?: (p: HazmatMember, done: () => void) => boolean,
 *   bed?: (p: HazmatMember) => any,
 *   keyTalk?: (m: HazmatMember) => void,
 * }} SquadHooks  (shot: a gun went off; flash: a camera did; call: a call on the radio for help;
 *   takeGun: someone took a dead friend's gun)
 */

/**
 * The nearest wall within reach, straight out along one of the four directions: where it is,
 * which way it faces, and where to stand to reach it.
 * @param {import('../world/WorldGrid.js').WorldGrid} grid
 * @returns {{ x: number, z: number, nx: number, nz: number, sx: number, sz: number, done?: boolean } | null}
 */
export function nearestWall(grid, x, z, reach) {
  let best = null;
  let bestD = reach;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const d = grid.raycast(x, z, dx, dz, reach, true, false);
    if (d >= bestD) continue;
    bestD = d;
    best = { x: x + dx * d, z: z + dz * d, nx: -dx, nz: -dz, sx: x + dx * Math.max(0, d - 0.6), sz: z + dz * Math.max(0, d - 0.6) };
  }
  return best;
}

/** Names of everyone in the world right now (nobody shares one). */
const NAMES = new Set();

const DXS = [0, 1, 0, -1];
const DZS = [-1, 0, 1, 0];

/**
 * Somewhere reachable to run to, away from a point: walk the maze outward from where you are
 * (up to `steps` tiles) and take the tile furthest from it (out of its sight counts extra).
 * @param {import('../world/WorldGrid.js').WorldGrid} grid
 * @param {number} x @param {number} z from (scene-local) @param {number} fx @param {number} fz away from
 * @param {number} steps @param {{ range: (a: number, b: number) => number }} rng
 * @returns {{ x: number, z: number } | null}
 */
export function awayFrom(grid, x, z, fx, fz, steps, rng) {
  const sx = grid.tileX(x);
  const sz = grid.tileZ(z);
  if (!grid.isLoaded(sx, sz)) return null;
  const seen = new Set([sx * 65536 + sz]);
  let frontier = [[sx, sz]];
  let best = null;
  let bestScore = -Infinity;
  for (let depth = 1; depth <= steps && frontier.length; depth++) {
    const next = [];
    for (const [tx, tz] of frontier) {
      for (let d = 0; d < 4; d++) {
        if (!grid.canStep(tx, tz, d)) continue;
        const nx = tx + DXS[d];
        const nz = tz + DZS[d];
        const key = nx * 65536 + nz;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push([nx, nz]);
        const cx = grid.centerX(nx);
        const cz = grid.centerZ(nz);
        const score = Math.hypot(cx - fx, cz - fz) + (grid.lineOfSight(fx, fz, cx, cz) ? 0 : 6) + rng.range(0, 1.5);
        if (score > bestScore) {
          bestScore = score;
          best = { x: cx, z: cz };
        }
      }
    }
    frontier = next;
  }
  return best;
}

/** Wrap an angle to (−π, π]. @param {number} a */
export function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * One person: position, facing, where they look, their swing, and a path follower.
 */
export class HazmatMember {
  /**
   * @param {number} index slot in the manager's pool
   * @param {{
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   pathfinder: import('./Pathfinding.js').Pathfinder,
   *   budget: { tryAcquire: () => boolean },
   * }} deps
   */
  constructor(index, deps) {
    this.index = index;
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.pathfinder = deps.pathfinder;
    this.budget = deps.budget;
    this.rng = new Rng(0x4a2d + index * 104729);
    this.pos = new THREE.Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.vx = 0;
    this.vz = 0;
    /** In the world at all (alive or a body). */
    this.active = false;
    this.alive = false;
    this.leader = false;
    /** Place in the file behind the leader (0 = leader). */
    this.rank = 0;
    // Looking: absolute yaw they want to look along, and pitch.
    this.lookYaw = 0;
    this.lookPitch = 0;
    this._lookHold = 0;
    this._sweep = this.rng.range(0, 10);
    // Fighting.
    this.swingT = -1;
    this.swingCool = 0;
    this._hitDone = false;
    /** Distance to what they are fighting last frame, and how fast it is closing (m/s). */
    this._lastD = -1;
    this._closing = 0;
    this.slotA = 0;
    // Death.
    this.deathT = 0;
    this.deathDir = 1;
    this.deathSide = 1;
    this.killedBy = '';
    /** Blows they can still take; hurt (limping), and reeling from a blow (s). */
    this.hp = H.hp;
    this.hurt = false;
    this.staggerT = 0;
    /** How they fell: 'back' | 'spin' | 'thrown' | 'front' | 'knees' | 'side' | 'slump'. */
    this.deathStyle = '';
    /** Torch level 0..1 (a dead one's burns on for a while). */
    this.torch = 1;
    this.torchLife = 0;
    // Movement.
    this.waypoints = new Float32Array(MAX_WAYPOINTS * 2);
    this.wpCount = 0;
    this.wpIndex = 0;
    this.targetX = 0;
    this.targetZ = 0;
    this.hasTarget = false;
    this.needPath = false;
    this._repath = 0;
    this._stuck = 0;
    this._direct = false;
    /** Next breadcrumb to walk to (sequence number). */
    this.crumb = 0;
    this._stepTimer = 0;
    this._breath = this.rng.range(1, 4);
    /** What they're doing with their hands right now ('' = nothing special), and for how long. */
    this.action = '';
    this.actionT = 0;
    /** Carrying a crate. */
    this.carry = false;
    /** Has a weapon (the base's workers don't). */
    this.armed = true;
    /** What's in the right hand ('pipe', 'crowbar', 'axe', 'pistol', 'rifle' or 'none') and a tool. */
    this.gear = 'pipe';
    /** 'pistol' | 'rifle' | '' */
    this.gun = '';
    /** 'clipboard' | 'scanner' | 'camera' | '' */
    this.tool = '';
    /** Their own walking pace, how quick they are to react, how fast they turn. */
    this.pace = this.rng.range(0.92, 1.08);
    this.react = this.rng.range(0.05, 0.5);
    this.turnK = this.rng.range(0.85, 1.2);
    this.name = '';
    this.hasTape = false;
    /** Their voice (pitch), and how out of breath they are. */
    this.voice = this.rng.range(0.82, 1.25);
    /**
     * Nerve: how quickly fear gets to them (some are steady, some aren't), and how afraid they
     * are right now (0..1). Frightened, they're slow to act, shoot wild, and may break and run.
     */
    this.nerve = this.rng.range(0.55, 1.45);
    this.fear = 0;
    /** Broken and running on their own (s left). */
    this._boltT = 0;
    /**
     * Something they've gone off to do while it's quiet (patch someone up, be patched up, take a
     * gun off the dead): { x, z, act, dur, ... } (see HazmatSquad._errand). @type {any}
     */
    this.errand = null;
    /** Unhurt since they arrived (a body that lost parts is made whole for someone new). */
    this._fresh = true;
    /** (A body:) someone has taken their gun. */
    this._gunTaken = false;
    this._exert = 0;
    this._keyT = 0;
    // Shooting.
    this.ammo = 0;
    this.shotCool = 0;
    this.aimT = 0;
    this.burst = 0;
    this.reloadT = 0;
    /** Muzzle flash left (s), for the body. */
    this.muzzleT = 0;
    /** Waiting to start what they've been told to do (so nobody does it in step with the rest). */
    this.actDelay = 0;
    this._want = '';
    this._actSound = 0;
    this._flashes = 0;
    this._stay = 0;
    this.leg = 0;
    /** The base crew: their post and job. @type {any} */
    this.job = null;
    /** The team this person belongs to (set by the manager). @type {any} */
    this.team = null;
    /** Set by the manager each step. */
    this.seen = false;
    this.dist = Infinity;
    this.offscreen = false;
  }

  /** @param {number} x @param {number} z @param {number} yaw */
  place(x, z, yaw) {
    this.hasKey = false;
    this._sole = 0;
    this.pos.set(x, this.grid.floorAt(x, z), z);
    this.yaw = yaw;
    this.lookYaw = yaw;
    this.lookPitch = 0;
    this.active = true;
    this.alive = true;
    this.speed = 0;
    this.vx = 0;
    this.vz = 0;
    this.swingT = -1;
    this.swingCool = 0;
    this._lastD = -1;
    this._closing = 0;
    this.deathT = 0;
    this.killedBy = '';
    this.torch = 1;
    this.wpCount = 0;
    this.hasTarget = false;
    this.needPath = false;
    this._stuck = 0;
    this.action = '';
    this.actionT = 0;
    this.carry = false;
    this.ammo = this.gun ? H[this.gun].magazine : 0;
    this.shotCool = 0;
    this.aimT = 0;
    this.burst = 0;
    this.reloadT = 0;
    this.muzzleT = 0;
    this.actDelay = 0;
    this._want = '';
    this.leg = 0;
    this.hp = H.hp;
    this.hurt = false;
    this.staggerT = 0;
    this.fear = 0;
    this._boltT = 0;
    this.errand = null;
    this._fresh = true;
    // A new person in this body: the suit is clean.
    this._washed = true;
    this._blast = 0;
    this._holding = null;
    this._gunTaken = false;
    // Who this is (someone new each time the body's used), and what's on them for whoever finds
    // them (see Hazmats.search).
    NAMES.delete(this.name);
    this.name = surname(this.rng);
    for (let k = 0; k < 12 && NAMES.has(this.name); k++) this.name = surname(this.rng);
    NAMES.add(this.name);
    this.hasTape = this.rng.chance(0.45);
    this.searched = false;
    this._torchTaken = false;
    this.mad = false;
    /** Carries the keycard for the lobby doors. */
    this.hasKey = false;
    this._dragged = false;
    this._home = false;
    this._waveT = 0;
  }

  /** Something frightening: fear goes up by as much as their nerve lets it. @param {number} k */
  scare(k) {
    this.fear = Math.min(1, this.fear + k * this.nerve);
  }

  /**
   * Their kit. @param {string} gear @param {string} [tool]
   */
  setGear(gear, tool = '') {
    this.gear = gear;
    this.gun = gear === 'pistol' || gear === 'rifle' ? gear : '';
    this.tool = tool;
    this.armed = gear !== 'none';
    this.ammo = this.gun ? H[this.gun].magazine : 0;
  }

  remove() {
    NAMES.delete(this.name);
    this.active = false;
    this.alive = false;
    this.speed = 0;
    this.seen = false;
  }

  translate(dx, dz) {
    this.pos.x += dx;
    this.pos.z += dz;
    this.targetX += dx;
    this.targetZ += dz;
    for (let i = 0; i < this.wpCount; i++) {
      this.waypoints[i * 2] += dx;
      this.waypoints[i * 2 + 1] += dz;
    }
  }

  /** Swing progress 0..1 for the body (−1 when not swinging). */
  get swing() {
    const t = this.swingT;
    if (t < 0) return -1;
    const w = H.windupSeconds;
    const s = H.strikeSeconds;
    if (t < w) return 0.5 * (t / w);
    if (t < w + s) return 0.5 + 0.14 * ((t - w) / s);
    return Math.min(1, 0.64 + 0.36 * ((t - w - s) / H.recoverSeconds));
  }

  /** Look toward a point for a while. */
  lookAt(x, z, seconds, pitch = 0) {
    this.lookYaw = Math.atan2(-(x - this.pos.x), -(z - this.pos.z));
    this.lookPitch = pitch;
    this._lookHold = seconds;
  }

  setTarget(x, z) {
    this._noDirect = false;
    this._side = null;
    this._stuckN = 0;
    this.targetX = x;
    this.targetZ = z;
    this.hasTarget = true;
    this.needPath = true;
    this.wpCount = 0;
    this._direct = false;
  }

  arrived(r = H.arriveRadius) {
    return Math.hypot(this.targetX - this.pos.x, this.targetZ - this.pos.z) < r;
  }

  /** Turn the body toward a heading. */
  turnTo(yaw, dt, rate = H.turnRate) {
    const d = wrap(yaw - this.yaw);
    const step = rate * this.turnK * dt;
    this.yaw += Math.max(-step, Math.min(step, d));
  }

  /**
   * Walk straight at a point (it must be in the clear), sliding along walls.
   * @returns {number} metres moved
   */
  steer(x, z, speed, dt) {
    if (this.staggerT > 0) {
      this.speed = 0;
      return 0;
    }
    const dx = x - this.pos.x;
    const dz = z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) {
      this.speed = 0;
      return 0;
    }
    if (this.offscreen) {
      const s = Math.min(d, speed * H.offscreenSpeedScale * dt);
      this.pos.x += (dx / d) * s;
      this.pos.z += (dz / d) * s;
      this.yaw = Math.atan2(-dx, -dz);
      this.speed = dt > 0 ? s / dt : 0;
      return s;
    }
    const heading = Math.atan2(-dx, -dz);
    this.turnTo(heading, dt, speed > 2.5 ? H.turnRate * 1.6 : H.turnRate);
    // Up to speed over a few steps, and slow for a sharp turn instead of sliding sideways into it.
    const v = easeSpeed(this.speed, speed * alignScale(wrap(heading - this.yaw)), dt, H.accel);
    const s = Math.min(d, v * dt);
    const bx = this.pos.x;
    const bz = this.pos.z;
    this.collision.moveAndSlide(this.pos, (dx / d) * s, (dz / d) * s, H.radius, true);
    const moved = Math.hypot(this.pos.x - bx, this.pos.z - bz);
    this.speed = dt > 0 ? moved / dt : 0;
    if (moved < s * 0.3) this._stuck += dt;
    else this._stuck = 0;
    return moved;
  }

  /**
   * Step toward a point without turning to face it (backing away from something while keeping
   * an eye, or a gun, on it).
   * @returns {number} metres moved
   */
  shuffle(x, z, speed, dt) {
    if (this.staggerT > 0) {
      this.speed = 0;
      return 0;
    }
    const dx = x - this.pos.x;
    const dz = z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3 || dt <= 0) {
      this.speed = 0;
      return 0;
    }
    const s = Math.min(d, speed * dt);
    if (this.offscreen) {
      this.pos.x += (dx / d) * s;
      this.pos.z += (dz / d) * s;
      this.speed = s / dt;
      return s;
    }
    const bx = this.pos.x;
    const bz = this.pos.z;
    this.collision.moveAndSlide(this.pos, (dx / d) * s, (dz / d) * s, H.radius, true);
    const moved = Math.hypot(this.pos.x - bx, this.pos.z - bz);
    this.speed = moved / dt;
    return moved;
  }

  /**
   * Follow a path to the target (A* within the shared per-frame budget); straight at it when the
   * way is clear.
   * @param {number} dt @param {number} speed
   */
  move(dt, speed) {
    if (this.hurt) speed *= 0.7;
    if (!this.hasTarget) {
      this.speed = 0;
      return;
    }
    if (this.offscreen) {
      this.steer(this.targetX, this.targetZ, speed, dt);
      this.needPath = true;
      return;
    }
    // Back among loaded chunks but inside something: pop to the tile centre, only unseen.
    if (!this.seen && this.collision.overlaps(this.pos.x, this.pos.z, H.radius * 0.9)) {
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
      if (Math.hypot(wx - this.pos.x, wz - this.pos.z) < 0.45) this.wpIndex++;
      cutCorner(this, this.grid, H.cornerCut, H.radius);
      if (this.wpIndex < this.wpCount) {
        wx = this.waypoints[this.wpIndex * 2];
        wz = this.waypoints[this.wpIndex * 2 + 1];
      }
    } else if (this.wpCount > 0 && !this._direct) {
      // Path used up: there (or as near as it goes).
      this.speed = 0;
      this.hasTarget = false;
      return;
    } else if (this.needPath) {
      // Waiting for a path: hold still rather than walk into a wall.
      this.speed = 0;
      return;
    }
    // Stepping round something (a counter, a bench) before trying again.
    const sd = this._side;
    if (sd) {
      sd.t -= dt;
      this.steer(sd.x, sd.z, speed, dt);
      if (sd.t <= 0 || Math.hypot(sd.x - this.pos.x, sd.z - this.pos.z) < 0.25) {
        this._side = null;
        this.needPath = true;
        this._noDirect = true;
      }
      return;
    }
    this.steer(wx, wz, speed, dt);
    if (this._stuck > H.stuckRepathSeconds) {
      this._stuck = 0;
      this.needPath = true;
      // Walking straight at it didn't work (something in the way the grid doesn't know about):
      // plan round it this time; stuck again, step to one side of it first.
      this._noDirect = true;
      this._stuckN = (this._stuckN || 0) + 1;
      if (this._stuckN >= 2) {
        this._stuckN = 0;
        const dx = wx - this.pos.x;
        const dz = wz - this.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        const first = this.rng.chance(0.5) ? 1 : -1;
        for (const side of [first, -first]) {
          for (const r of [1.4, 2.2]) {
            const x = this.pos.x + (-dz / d) * side * r;
            const z = this.pos.z + (dx / d) * side * r;
            if (this.collision.overlaps(x, z, H.radius) || !this.grid.clearPath(this.pos.x, this.pos.z, x, z, H.radius * 0.8)) continue;
            this._side = { x, z, t: 2 };
            break;
          }
          if (this._side) break;
        }
      }
    }
  }

  _plan() {
    const g = this.grid;
    this.wpIndex = 0;
    this._direct = false;
    const noDirect = this._noDirect;
    this._noDirect = false;
    if (!noDirect && g.clearPath(this.pos.x, this.pos.z, this.targetX, this.targetZ, H.radius)) {
      this.wpCount = 0;
      this._direct = true;
      return;
    }
    const gx = g.tileX(this.targetX);
    const gz = g.tileZ(this.targetZ);
    const path = this.pathfinder.findPath(g.tileX(this.pos.x), g.tileZ(this.pos.z), gx, gz, true);
    if (!path) {
      this.wpCount = 0;
      this.hasTarget = false;
      return;
    }
    const n = smoothPath(path, g, H.radius, this.waypoints);
    this.wpCount = Math.min(n, MAX_WAYPOINTS);
    if (this.wpCount > 0 && path.tx[path.length - 1] === gx && path.tz[path.length - 1] === gz) {
      this.waypoints[(this.wpCount - 1) * 2] = this.targetX;
      this.waypoints[(this.wpCount - 1) * 2 + 1] = this.targetZ;
    }
    if (this.wpCount === 0) this._direct = true;
  }
}

/**
 * A team of two or three. The leader picks where to go and walks there; the others follow the
 * leader's footsteps in file (a trail of breadcrumbs, so they turn the same corners and never cut
 * through walls). Now and then they stop and look around, torches sweeping, and talk over the
 * radio. When one of them sees the Tall One or a Strider they call it, and the team either
 * squares up to it or runs; after a loss the rest usually run.
 */
export class HazmatSquad {
  /**
   * @param {number} index
   * @param {HazmatMember[]} members pool slots this team owns (up to 3)
   * @param {{ grid: import('../world/WorldGrid.js').WorldGrid, hooks: SquadHooks }} deps
   */
  constructor(index, members, deps) {
    this.index = index;
    this.slots = members;
    /** @type {HazmatMember[]} */
    this.members = [];
    this.grid = deps.grid;
    this.hooks = deps.hooks;
    this.rng = new Rng(0x5a0d + index * 7907);
    this.state = HZ.IDLE;
    this.stateTime = 0;
    this.time = 0;
    this.leader = 0;
    // Breadcrumb trail.
    this.cx = new Float32Array(CRUMBS);
    this.cz = new Float32Array(CRUMBS);
    this.cd = new Float64Array(CRUMBS);
    this.crumbSeq = 0;
    this.walked = 0;
    this._lastCx = 0;
    this._lastCz = 0;
    // Deciding and threats.
    /** @type {Threat | null} */
    this.threat = null;
    this.threatKind = '';
    this.threatId = -1;
    this.threatX = 0;
    this.threatZ = 0;
    this.unseen = 0;
    this.losses = 0;
    this.lossesThisFight = 0;
    this._alertFor = 0;
    this._haltFor = 0;
    this._chatter = 0;
    this.fled = false;
    /** Routes walked since the last halt. */
    this._legs = 0;
    /** Seconds until they'll notice the player again. */
    this._noticeCool = 0;
    /** Why the last fight ended (tests and the log read this). */
    this.lastOutcome = '';
    /** Answering someone's call on the radio: seconds left to get there. */
    this._respondT = 0;
    /** Conversation: who answers next, when, and how many more answers; the radio "on our way". */
    /** @type {HazmatMember | null} */
    this._replyM = null;
    this._replyT = 0;
    this._replies = 0;
    this._ackT = 0;
    /** The body they're going to look at (null when not). @type {any} */
    this._body = null;
  }

  /**
   * Out of your way: walking at you, or you're right beside them, they step to one side (the
   * clear one), watching you, rather than bump into you. Not while fighting or running.
   * @param {number} dt @param {THREE.Vector3} p the player
   */
  _giveWay(dt, p) {
    if (!p || this.state === HZ.FIGHT || this.state === HZ.FLEE || this.state === HZ.DEFEND || this.state === HZ.ALERT) return;
    for (const m of this.members) {
      if (!m.alive || m.offscreen) continue;
      const dx = m.pos.x - p.x;
      const dz = m.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.4 || d < 1e-3) continue;
      // Heading into you, or you're close.
      const into = m.speed > 0.3 && (-Math.sin(m.yaw) * -dx + -Math.cos(m.yaw) * -dz) / d > 0.55;
      // (The crew and the staff keep their places unless you're right on top of them.)
      if (this.isCrew ? d > 1.1 : d > 1.5 && !into) continue;
      // Sideways from you (whichever side is clear), and a little back.
      const sx = -dz / d;
      const sz = dx / d;
      let side = 0;
      for (const s of m._giveSide ? [m._giveSide, -m._giveSide] : [1, -1]) {
        const tx = m.pos.x + sx * s * 1.0 + (dx / d) * 0.35;
        const tz = m.pos.z + sz * s * 1.0 + (dz / d) * 0.35;
        if (m.offscreen || this.grid.clearPath(m.pos.x, m.pos.z, tx, tz, H.radius * 0.9)) {
          side = s;
          break;
        }
      }
      if (!side) {
        // Nowhere to the side: just back off.
        m.shuffle(m.pos.x + (dx / d) * 0.8, m.pos.z + (dz / d) * 0.8, H.walkSpeed, dt);
      } else {
        m._giveSide = side;
        m.shuffle(m.pos.x + sx * side * 1.0 + (dx / d) * 0.35, m.pos.z + sz * side * 1.0 + (dz / d) * 0.35, H.walkSpeed, dt);
      }
      m.lookAt(p.x, p.z, 0.8, -0.05);
      m.turnTo(m.lookYaw, dt, 3);
      m.hasTarget = false;
    }
  }

  /**
   * One of their own lying there: they go and look (called by the manager for a body in sight).
   * @param {any} body { m, x, z, checked: Set }
   */
  checkBody(body) {
    body.checked.add(this);
    this._body = body;
    this._setState(HZ.PATROL);
    this._respondT = 30;
    this._legs = 0;
    this.lead.setTarget(body.x + this.rng.range(-0.6, 0.6), body.z + this.rng.range(-0.6, 0.6));
    this.hooks.sound('shout', this.lead);
    this.hooks.log(`hazmat team ${this.index}: one of ours, down`);
  }

  /**
   * A patrol team stopped for a chat with the player. (The crew and the staff do this per person,
   * in their own routine.) Cut short if something turns up.
   * @returns {boolean} whether it's holding the team
   */
  _talking(dt, ctx) {
    if (this.isCrew || !this.calm) return false;
    let talker = null;
    for (const m of this.members) if (m.alive && m._talkT > 0) talker = m;
    if (!talker) return false;
    if (ctx.threats && this._spot(ctx.threats)) {
      for (const m of this.members) m._talkT = 0;
      return false;
    }
    const p = ctx.player;
    for (const m of this.members) {
      if (!m.alive) continue;
      m.speed = 0;
      m.hasTarget = false;
      if (m._talkT > 0) {
        m._talkT -= dt;
        m.lookAt(p.x, p.z, 0.4, -0.05);
        m.turnTo(m.lookYaw, dt, 3);
        if (m.action !== 'talk') {
          m.action = 'talk';
          m.actionT = 0;
        }
        m.actionT += dt;
        if (m._talkT <= 0) m.action = '';
      } else if (Math.hypot(p.x - m.pos.x, p.z - m.pos.z) < 8) {
        m.lookAt(p.x, p.z, 0.4, 0);
      }
    }
    return true;
  }

  /** Nothing going on (they can see to each other, or be spared to help someone else). */
  get calm() {
    const s = this.state;
    return s === HZ.PATROL || s === HZ.HALT || s === HZ.REGROUP || s === HZ.WORK || s === HZ.RECOVER;
  }

  /** Walk somewhere (re-planning only when the destination moves); true once there. */
  _goTo(m, x, z, dt, speed) {
    if (!m.hasTarget || Math.hypot(m.targetX - x, m.targetZ - z) > 0.3) m.setTarget(x, z);
    m.move(dt, speed * m.pace);
    return Math.hypot(m.pos.x - x, m.pos.z - z) < 0.5;
  }

  // ------------------------------------------------------------------------------------------
  // Fear
  // ------------------------------------------------------------------------------------------

  /** Watching it gets to them (closer, and the Tall One, more); quiet, it wears off. */
  _fearUpdate(dt, seen) {
    for (const m of this.members) {
      if (!m.alive) continue;
      if (seen) {
        const d = Math.hypot(seen.x - m.pos.x, seen.z - m.pos.z);
        if (d < 18) m.scare(dt * (d < 6 ? 0.1 : 0.035) * (seen.kind === 'tall' ? 1.6 : 1));
      } else {
        m.fear = Math.max(0, m.fear - dt * (this.calm ? 0.025 : 0.008));
      }
    }
  }

  /** One of them died: the ones near enough to see it are shaken. @param {HazmatMember} dead */
  _witness(dead) {
    for (const m of this.members) {
      if (!m.alive) continue;
      const d = Math.hypot(m.pos.x - dead.pos.x, m.pos.z - dead.pos.z);
      if (d < 15) m.scare(d < 6 ? 0.45 : 0.3);
    }
  }

  /**
   * Too much for them: they break and run on their own, away from it, screaming, then (once
   * they've got some distance and their breath back) come back to it.
   * @param {HazmatMember} m
   */
  _startBolt(m) {
    m._boltT = m.rng.range(4, 8);
    m.swingT = -1;
    m.aimT = 0;
    const to = awayFrom(this.grid, m.pos.x, m.pos.z, this.threatX, this.threatZ, 9, m.rng);
    if (to) m.setTarget(to.x, to.z);
    else {
      // Nowhere mapped (off in the unloaded dark): just away.
      const d = Math.hypot(m.pos.x - this.threatX, m.pos.z - this.threatZ) || 1;
      m.setTarget(m.pos.x + ((m.pos.x - this.threatX) / d) * 12, m.pos.z + ((m.pos.z - this.threatZ) / d) * 12);
    }
    this.hooks.sound('panic', m);
    this.hooks.noise(m.pos.x, m.pos.z, H.noiseShout);
    this.hooks.log(`${this.isCrew ? this.label : `hazmat team ${this.index}`}: one of them broke and ran`);
  }

  /** @param {HazmatMember} m @param {number} dt */
  _bolt(m, dt) {
    m._boltT -= dt;
    m.move(dt, H.runSpeed * 1.05);
    if (m.rng.chance(dt * 1.2)) m.lookAt(this.threatX, this.threatZ, 0.5);
    else if (m._lookHold <= 0) m.lookYaw = m.yaw;
    if (m._boltT <= 0 || !m.hasTarget || m.arrived(1.5)) {
      m._boltT = 0;
      m.hasTarget = false;
      m.fear = Math.max(0, m.fear - 0.35);
    }
  }

  /** In a fight: running (or about to), or fighting. @param {HazmatMember} m */
  _fightOrBolt(m, t, dt) {
    if (m._boltT > 0) {
      this._bolt(m, dt);
      return;
    }
    if (m.fear > H.boltFear && m.staggerT <= 0 && m.swingT < 0 && m.rng.chance(dt * 0.6)) {
      this._startBolt(m);
      return;
    }
    this._fightMember(m, t, dt);
  }

  // ------------------------------------------------------------------------------------------
  // Errands (while it's quiet)
  // ------------------------------------------------------------------------------------------

  /** Everyone with an errand gets on with it; if it isn't quiet any more, they drop it. */
  _errands(dt) {
    const calm = this.calm;
    for (const m of this.members) {
      if (!m.errand) continue;
      if (!m.alive || !calm) this._dropErrand(m);
      else this._errand(m, dt);
    }
  }

  _dropErrand(m) {
    const e = m.errand;
    m.errand = null;
    m.action = '';
    if (e && e.abort) e.abort();
  }

  /** Go there, face what it's about, do it for a while, and it's done. @param {HazmatMember} m */
  _errand(m, dt) {
    const e = m.errand;
    e.age = (e.age || 0) + dt;
    if ((e.check && !e.check()) || e.age > (e.limit || 30)) {
      this._dropErrand(m);
      return;
    }
    if (!e.there) {
      if (Math.hypot(m.pos.x - e.x, m.pos.z - e.z) > (e.r || 0.5)) {
        m.action = '';
        this._goTo(m, e.x, e.z, dt, e.walk || H.walkSpeed * 1.25);
        if (e.drag && this.hooks.dragBody) this.hooks.dragBody(e.drag, m);
        return;
      }
      e.there = true;
      if (e.start) e.start();
    }
    m.hasTarget = false;
    m.speed = 0;
    if (e.face) {
      m.lookAt(e.face.pos.x, e.face.pos.z, 0.3, e.pitch ?? -0.35);
      m.turnTo(m.lookYaw, dt, 3);
    }
    // Waiting on something (the patient getting onto the bed): stand by until it's so.
    if (e.wait && !e.wait()) {
      e.age -= dt * 0.5;
      return;
    }
    if (m.action !== e.act) {
      m.action = e.act;
      m.actionT = 0;
    }
    m.actionT += dt;
    e.t = (e.t || 0) + dt;
    if (e.t >= e.dur) {
      m.errand = null;
      m.action = '';
      if (e.done) e.done();
    }
  }

  /**
   * While it's quiet, now and then: someone hurt gets patched up (by the nearest who isn't; the
   * base crew by one of the scientists if there's one about; alone, they see to it themselves),
   * and someone without a gun takes one off a dead friend. A team out walking stops for it.
   */
  _planErrands(dt) {
    this._planT = (this._planT || 0) - dt;
    if (this._planT > 0) return;
    this._planT = this.rng.range(0.8, 1.6);
    const s = this.state;
    if (!(s === HZ.HALT || s === HZ.PATROL || s === HZ.WORK) || this._respondT > 0) return;
    let started = false;
    for (const p of this.members) {
      if (!p.alive || !p.hurt || p.errand || p.staggerT > 0) continue;
      this._startAid(this._pickMedic(p) || p, p);
      started = true;
      break;
    }
    if (!started && this.hooks.chore) started = this.hooks.chore(this);
    if (!started && H.scavenge) {
      for (const body of this.members) {
        if (body.alive || !body.active || !body.gun || body._gunTaken || body.deathT < 3) continue;
        let taker = null;
        let best = 40;
        for (const m of this.members) {
          // (Not one who lost the arm they'd hold it with, and not the scientists.)
          if (!m.alive || m.gun || m.errand || m._kit || m.scientist || m.carry) continue;
          const d = Math.hypot(m.pos.x - body.pos.x, m.pos.z - body.pos.z);
          if (d < best) {
            best = d;
            taker = m;
          }
        }
        if (!taker) continue;
        this._startTake(taker, body);
        started = true;
        break;
      }
    }
    // Carry the dead home, if home's near.
    if (!started && this.hooks.morgue && this.hooks.dragBody) {
      const home = this.hooks.morgue(this);
      if (home) {
        for (const body of this.members) {
          if (body.alive || !body.active || body.deathT < 6 || body._dragged || body._home || (body.gun && !body._gunTaken && this.members.some((o) => o.alive && !o.gun && !o.scientist))) continue;
          const dh = Math.hypot(body.pos.x - home.x, body.pos.z - home.z);
          if (dh < 5 || dh > H.dragRange) continue;
          let m = null;
          let best = 40;
          for (const o of this.members) {
            if (!o.alive || o.hurt || o.errand || o.scientist || o.carry || o._talkT > 0) continue;
            const d = Math.hypot(o.pos.x - body.pos.x, o.pos.z - body.pos.z);
            if (d < best) {
              best = d;
              m = o;
            }
          }
          if (!m) continue;
          this._startDrag(m, body, home);
          started = true;
          break;
        }
      }
    }
    // A mark on the wall where they stopped: the way home, a cross for the lost, who was here.
    this._markCool -= 1;
    if (!started && s === HZ.HALT && this.hooks.mark && this._markCool <= 0 && this.rng.chance(0.35) && !this.isCrew) {
      const m = this.members.find((o) => o.alive && !o.errand && !o.leader && !o.hurt);
      const w = m && nearestWall(this.grid, m.pos.x, m.pos.z, 6);
      if (w) {
        this._markCool = this.rng.range(30, 60);
        let text = this.callsign.split('-')[0];
        let color = 'white';
        const home = this._ctx && this._ctx.home;
        const r = this.rng.next();
        if (this.losses > 0 && r < 0.45) {
          text = 'X';
          color = 'red';
        } else if (home && r < 0.8) {
          const hx = home.x - w.x;
          const hz = home.z - w.z;
          // Right along the wall, as you face it, is (nz, −nx).
          text = hx * w.nz - hz * w.nx >= 0 ? '→' : '←';
          color = 'orange';
        } else if (r < 0.9) {
          text = 'I'.repeat(Math.min(5, this.aliveCount));
        }
        m.errand = {
          x: w.sx,
          z: w.sz,
          r: 0.35,
          act: 'point',
          dur: 2.4,
          face: { pos: { x: w.x, z: w.z } },
          pitch: 0.1,
          start: () => this.hooks.sound('spray', m),
          done: () => this.hooks.mark(m, w.x, 1.35 + m.rng.range(-0.15, 0.2), w.z, w.nx, w.nz, text, color),
        };
      }
    }
    if (started && s === HZ.PATROL) {
      this._haltFor = this.rng.range(3, 6);
      this._setState(HZ.HALT);
      for (const m of this.members) {
        if (!m.alive || m.errand) continue;
        m._want = this._haltAction(m);
        m.actDelay = m.rng.range(0.3, 2);
      }
    }
  }

  /** Who'll see to someone hurt: a scientist if one's near and free, else the nearest one of them. */
  _pickMedic(p) {
    let best = null;
    let bestD = 60;
    for (const m of [...(this.medics || []), ...this.members]) {
      if (!m.alive || m === p || m.hurt || m.errand || m.carry || m._talkT > 0 || m._boltT > 0) continue;
      // (One from another team, only if theirs can spare them.)
      if (!this.members.includes(m) && !(m.team && m.team.calm && m.team.active)) continue;
      const d = Math.hypot(m.pos.x - p.pos.x, m.pos.z - p.pos.z) - (m.scientist ? 25 : 0);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  /** @param {HazmatMember} medic @param {HazmatMember} p */
  _startAid(medic, p) {
    const done = () => {
      p.hurt = false;
      p.hp = Math.min(H.hp, p.hp + 1);
      p.fear *= 0.5;
      if (p.errand && p.errand.patient) this._dropErrand(p);
      this.hooks.sound('aid', medic);
      if (medic !== p && this.hooks.stain) this.hooks.stain(medic, ['hands', 'chest'], 0.45);
      this.log('aid', p.name);
      this.hooks.log(`${this.isCrew ? this.label : `hazmat team ${this.index}`}: patched up`);
    };
    // The medical bay, if there's one in reach: the patient lies down on a bed, and whoever's
    // treating them stands at its side.
    const bed = this.hooks.bed && this.hooks.bed(p);
    if (bed) {
      const finish = () => {
        bed.off();
        done();
      };
      if (medic === p) {
        p.errand = bed.errand({ dur: H.aidSeconds * 1.6, done: finish });
        return;
      }
      const me = {
        x: bed.side.x,
        z: bed.side.z,
        r: 0.6,
        act: 'repair',
        dur: H.aidSeconds,
        face: { pos: bed.centre },
        pitch: -0.5,
        limit: 90,
        check: () => p.alive,
        // (Waits for them to be on the bed.)
        wait: () => !!p._lie,
        start: () => this.hooks.sound('murmur', medic),
        abort: bed.off,
        done: finish,
      };
      medic.errand = me;
      p.errand = bed.errand({ dur: 120, patient: true, check: () => medic.alive && medic.errand === me });
      this.hooks.sound('murmur', p);
      return;
    }
    if (medic === p) {
      // Alone: to a first-aid cabinet if there's one near, else patch themselves up where they are.
      if (this.hooks.firstAid && this.hooks.firstAid(p, done)) return;
      p.errand = { x: p.pos.x, z: p.pos.z, act: 'inspect', dur: H.aidSeconds * 1.4, done };
      return;
    }
    const dx = medic.pos.x - p.pos.x;
    const dz = medic.pos.z - p.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const me = {
      x: p.pos.x + (dx / d) * 0.8,
      z: p.pos.z + (dz / d) * 0.8,
      r: 0.35,
      act: 'repair',
      dur: H.aidSeconds,
      face: p,
      pitch: -0.3,
      check: () => p.alive,
      start: () => this.hooks.sound('murmur', medic),
      done,
    };
    medic.errand = me;
    // They wait where they are, bent over it, watching the one coming to help.
    p.errand = { x: p.pos.x, z: p.pos.z, act: 'rest', dur: 90, face: medic, pitch: 0, patient: true, limit: 60, check: () => medic.alive && medic.errand === me };
    this.hooks.sound('murmur', p);
  }

  /**
   * Take a friend home: kneel by them, take their ankles, and walk backward with them (slowly,
   * the body scraping along behind) to where the dead are laid.
   * @param {HazmatMember} m @param {HazmatMember} body @param {{ x: number, z: number }} to
   */
  _startDrag(m, body, to) {
    body._dragged = true;
    const drop = () => {
      body._dragged = false;
      if (this.hooks.dragBody) this.hooks.dragBody(body, null);
    };
    m.errand = {
      x: body.pos.x,
      z: body.pos.z,
      r: 1.0,
      act: 'inspect',
      dur: 1.3,
      face: body,
      pitch: -0.5,
      check: () => body.active,
      abort: drop,
      done: () => {
        this.log('drag', body.name);
        this.hooks.log(`${this.label || `hazmat team ${this.index}`}: carrying ${body.name} home`);
        m.errand = {
          x: to.x,
          z: to.z,
          r: 1.0,
          act: 'rest',
          dur: 1.5,
          walk: H.walkSpeed * 0.55,
          drag: body,
          limit: 150,
          check: () => body.active,
          abort: drop,
          done: () => {
            drop();
            body._home = true;
          },
        };
      },
    };
  }

  /** Kneel by the dead and take their gun. @param {HazmatMember} m @param {HazmatMember} body */
  _startTake(m, body) {
    body._gunTaken = true;
    m.errand = {
      x: body.pos.x,
      z: body.pos.z,
      r: 0.8,
      act: 'inspect',
      dur: 1.8,
      face: body,
      pitch: -0.6,
      check: () => body.active,
      abort: () => {
        body._gunTaken = false;
      },
      done: () => {
        m.setGear(body.gun, m.tool);
        this.log('gun', body.name);
        if (this.hooks.takeGun) this.hooks.takeGun(m, body);
        this.hooks.sound('reload', m);
        this.hooks.log(`${this.isCrew ? this.label : `hazmat team ${this.index}`}: took a ${body.gun} off the dead`);
      },
    };
  }

  /** Can they answer a call (out on patrol, nothing on their hands)? */
  get free() {
    return (this.state === HZ.PATROL || this.state === HZ.HALT) && this._respondT <= 0 && this.aliveCount > 0;
  }

  /**
   * Another team called in (contact, shots, someone down): they acknowledge and go, fast.
   * @param {number} x @param {number} z where
   */
  respond(x, z) {
    this._setState(HZ.PATROL);
    this._respondT = 40;
    this._legs = 0;
    this.lead.setTarget(x + this.rng.range(-2.5, 2.5), z + this.rng.range(-2.5, 2.5));
    this._ackT = this.rng.range(1.2, 2.2);
    this.log('answer');
    this.hooks.log(`hazmat team ${this.index}: on our way`);
  }

  get active() {
    return this.state !== HZ.IDLE;
  }

  /** Living members. */
  get aliveCount() {
    let n = 0;
    for (const m of this.members) if (m.alive) n++;
    return n;
  }

  /**
   * Put a team in the world.
   * @param {Array<{ x: number, z: number }>} spots leader first
   * @param {number} yaw
   */
  spawn(spots, yaw) {
    this.members = this.slots.slice(0, spots.length);
    this.members.forEach((m, i) => {
      m.place(spots[i].x, spots[i].z, yaw);
      m.leader = i === 0;
      m.rank = i;
      m.torchLife = 0;
    });
    this.leader = 0;
    this.losses = 0;
    this.lossesThisFight = 0;
    this.threat = null;
    this.threatId = -1;
    this.unseen = 99;
    this.fled = false;
    this.lastOutcome = '';
    this._chatter = this.rng.range(2, 6);
    this._noticeCool = 0;
    this._legs = 0;
    this._respondT = 0;
    this.callsign = callsign(this.rng);
    this.story = [];
    // What the team carries: flares, and a spare radio to leave behind as a lure.
    this.flares = 2;
    this.lures = 1;
    this.escort = false;
    this.forPlayer = false;
    this.mad = false;
    this._aloneT = 0;
    this._markCool = this.rng.range(10, 30);
    this._closeT = 0;
    this._blamed = false;
    this._warnT = 0;
    this._keepUpT = 0;
    this.log('out', this.callsign, String(spots.length));
    this._resetTrail();
    this._setState(HZ.PATROL);
  }

  /**
   * Something that happened, in the team's own words (it goes on the tapes).
   * @param {string} kind see Stories LINES @param {string} [a] @param {string} [b]
   */
  log(kind, a = '', b = '') {
    const s = this.story || (this.story = []);
    s.push({ t: this.time, text: line(this.rng, kind, a, b) });
    if (s.length > 16) s.shift();
  }

  despawn() {
    for (const m of this.members) m.remove();
    this.members = [];
    this.state = HZ.IDLE;
  }

  translate(dx, dz) {
    for (const m of this.members) m.translate(dx, dz);
    for (let i = 0; i < CRUMBS; i++) {
      this.cx[i] += dx;
      this.cz[i] += dz;
    }
    this._lastCx += dx;
    this._lastCz += dz;
    this.threatX += dx;
    this.threatZ += dz;
  }

  _setState(s) {
    this.state = s;
    this.stateTime = 0;
    for (const m of this.members) {
      m.hasTarget = false;
      m.wpCount = 0;
      m.action = '';
      m.actionT = 0;
      m._lastD = -1;
      m._closing = 0;
    }
  }

  /** @returns {HazmatMember} */
  get lead() {
    return this.members[this.leader];
  }

  // ------------------------------------------------------------------------------------------
  // Trail
  // ------------------------------------------------------------------------------------------

  /** Start a fresh trail: a crumb under each follower (back to front), then the leader. */
  _resetTrail() {
    this.crumbSeq = 0;
    this.walked = 0;
    const order = this.members.filter((m) => m.alive).sort((a, b) => b.rank - a.rank);
    let px = order.length ? order[0].pos.x : 0;
    let pz = order.length ? order[0].pos.z : 0;
    for (const m of order) {
      this.walked += Math.hypot(m.pos.x - px, m.pos.z - pz);
      this._drop(m.pos.x, m.pos.z);
      m.crumb = this.crumbSeq;
      px = m.pos.x;
      pz = m.pos.z;
    }
  }

  _drop(x, z) {
    const i = this.crumbSeq % CRUMBS;
    this.cx[i] = x;
    this.cz[i] = z;
    this.cd[i] = this.walked;
    this.crumbSeq++;
    this._lastCx = x;
    this._lastCz = z;
  }

  /** The leader walked: drop a crumb every half metre. */
  _trackLeader() {
    const L = this.lead;
    const d = Math.hypot(L.pos.x - this._lastCx, L.pos.z - this._lastCz);
    if (d >= CRUMB_STEP) {
      this.walked += d;
      this._drop(L.pos.x, L.pos.z);
    }
  }

  /**
   * A follower walks the trail, keeping `rank × spacing` behind the leader. Too far off the trail
   * (it was overwritten, or they got separated): walk to the leader instead.
   * @param {HazmatMember} m @param {number} dt @param {number} speed
   */
  _follow(m, dt, speed) {
    const L = this.lead;
    const oldest = Math.max(0, this.crumbSeq - CRUMBS);
    if (m.crumb < oldest || m.crumb >= this.crumbSeq) m.crumb = this.crumbSeq - 1;
    const want = m.rank * H.spacing;
    const lead = this.walked + Math.hypot(L.pos.x - this._lastCx, L.pos.z - this._lastCz);
    // Furthest crumb they may go to.
    let limit = this.crumbSeq - 1;
    while (limit > m.crumb && lead - this.cd[limit % CRUMBS] < want) limit--;
    const i = m.crumb % CRUMBS;
    let tx = this.cx[i];
    let tz = this.cz[i];
    const d = Math.hypot(tx - m.pos.x, tz - m.pos.z);
    if (d < 0.45 && m.crumb < limit) {
      m.crumb++;
      const j = m.crumb % CRUMBS;
      tx = this.cx[j];
      tz = this.cz[j];
    }
    const behind = lead - this.cd[m.crumb % CRUMBS] + Math.hypot(tx - m.pos.x, tz - m.pos.z);
    if (behind < want - 0.2 || (m.crumb >= limit && Math.hypot(tx - m.pos.x, tz - m.pos.z) < 0.3)) {
      // Close enough: wait, facing the way the leader went.
      m.speed = 0;
      m.turnTo(Math.atan2(-(L.pos.x - m.pos.x), -(L.pos.z - m.pos.z)), dt, 2);
      return;
    }
    // Off the trail: the crumb isn't in the clear (someone cut a corner or got knocked about).
    if (Math.hypot(tx - m.pos.x, tz - m.pos.z) > 3 && !m.offscreen && !this.grid.clearPath(m.pos.x, m.pos.z, tx, tz, H.radius * 0.8)) {
      if (!m.hasTarget || Math.hypot(m.targetX - tx, m.targetZ - tz) > 1) m.setTarget(tx, tz);
      m.move(dt, speed * 1.2);
      return;
    }
    m.hasTarget = false;
    const lag = behind - want;
    m.steer(tx, tz, Math.min(H.runSpeed, speed * (lag > 1.5 ? 1.35 : 1)), dt);
  }

  // ------------------------------------------------------------------------------------------
  // Update
  // ------------------------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {{ player: THREE.Vector3, threats: Threat[] }} ctx
   */
  update(dt, ctx) {
    if (this.state === HZ.IDLE) return;
    this.time += dt;
    this.stateTime += dt;
    this._ctx = ctx;
    for (const m of this.members) this._upkeep(m, dt);
    if (this.aliveCount === 0) return;
    if (!this.lead.alive) this._promote();
    // A gun on them (or a shot fired) that they can see: nothing else matters till they calm down.
    if (this._hostility(dt, ctx)) return;
    // Someone's being talked to: they stop and face them, the rest wait.
    if (this._talking(dt, ctx)) {
      this._chat(dt);
      return;
    }
    // The last one left, alone too long, can lose their mind; then nothing else matters to them.
    if (this.mad) {
      this._madUpdate(dt, ctx);
      return;
    }
    this._loneliness(dt);

    // What can they see?
    const seen = this._spot(ctx.threats);
    const cur = this.threatId >= 0 ? this._find(ctx.threats, this.threatKind, this.threatId) : null;
    this.threat = cur;
    if (cur) {
      this.threatX = cur.x;
      this.threatZ = cur.z;
    }
    if (seen && (!cur || seen === cur)) this.unseen = 0;
    else this.unseen += dt;
    this._fearUpdate(dt, seen);

    switch (this.state) {
      case HZ.PATROL:
        if (seen) this._contact(seen);
        else this._patrol(dt, ctx);
        break;
      case HZ.HALT:
        if (seen) this._contact(seen);
        else this._halt(dt, ctx);
        break;
      case HZ.ALERT: this._alert(dt, seen); break;
      case HZ.FIGHT: this._fight(dt, seen); break;
      case HZ.FLEE: this._flee(dt, seen); break;
      case HZ.REGROUP:
        if (seen) this._contact(seen);
        else this._regroup(dt, ctx);
        break;
      default: break;
    }
    this._errands(dt);
    this._planErrands(dt);
    this._playerNear(dt, ctx);
    this._glance(dt, ctx.player);
    this._giveWay(dt, ctx.player);
    this._chat(dt);
  }

  // ------------------------------------------------------------------------------------------
  // A hostile player (CONFIG.hostility)
  // ------------------------------------------------------------------------------------------

  /**
   * Can this one see you? Within `viewRange`, inside `viewCone` of where they're looking (or
   * within `senseRange`, any way they face), with nothing in between, and you're not hiding.
   * @param {HazmatMember} m @param {{ x: number, z: number }} p
   */
  _seesPlayer(m, p) {
    if (m.offscreen || (this.hooks.hidden && this.hooks.hidden())) return false;
    const dx = p.x - m.pos.x;
    const dz = p.z - m.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > X.viewRange) return false;
    if (d > X.senseRange && Math.abs(wrap(Math.atan2(-dx, -dz) - m.lookYaw)) > (X.viewCone * Math.PI) / 180) return false;
    return this.grid.lineOfSight(m.pos.x, m.pos.z, p.x, p.z);
  }

  /**
   * You're hostile (`ctx.hostile`: your gun on someone, or a shot fired lately) and they can see
   * you. The unarmed back away to `keepAway` and cower inside `cowerRange` (or when there's
   * nowhere to go); the armed hold their ground with a gun on you and tell you to lower it. While
   * anyone in the team is frightened the team's routine waits (the others stand still). Each one
   * calms down `calmAfter` seconds after they last saw you being hostile.
   * Only when calm otherwise: fighting a monster (or you, once you've shot one of them) comes first.
   * @param {number} dt @param {any} ctx
   * @returns {boolean} true while it has taken over the team this step
   */
  _hostility(dt, ctx) {
    const p = ctx.player;
    let any = false;
    for (const m of this.members) {
      if (!m.alive) continue;
      if (p && ctx.hostile && this.calm && this._seesPlayer(m, p)) m._scareT = X.calmAfter;
      else if (m._scareT > 0) m._scareT -= dt;
      if (m._scareT > 0 && this.calm && p) any = true;
      else if (m._scared) {
        // Calmed down: hands down, and back to what they were doing.
        m._scared = false;
        if (m.action === 'cower' || m.action === 'cover') m.action = '';
        m.hasTarget = false;
      }
    }
    if (!any) return false;
    this._hostSayT = (this._hostSayT || 0) - dt;
    const speak = (m, kind) => {
      if (this._hostSayT > 0) return;
      this._hostSayT = this.rng.range(X.warnEvery[0], X.warnEvery[1]);
      this.say(m, kind);
    };
    for (const m of this.members) {
      if (!m.alive) continue;
      if (!(m._scareT > 0)) {
        // Hasn't seen it: waits where they are for the others.
        m.speed = 0;
        continue;
      }
      m._scared = true;
      const dx = p.x - m.pos.x;
      const dz = p.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      if (m.armed) {
        // Armed: not one step back, and their gun (if they have one) on you.
        m.speed = 0;
        m.hasTarget = false;
        m.action = m.gun ? 'cover' : '';
        m.lookAt(p.x, p.z, 0.5, 0);
        m.turnTo(m.lookYaw, dt, 4);
        speak(m, 'drop');
        continue;
      }
      // Unarmed: whatever they were doing, they stop. Far enough off: they watch you.
      if (m.action !== 'cower') m.action = '';
      if (d >= X.keepAway) {
        m.action = '';
        m.speed = 0;
        m.hasTarget = false;
        m.lookAt(p.x, p.z, 0.5, 0);
        m.turnTo(m.lookYaw, dt, 3);
        continue;
      }
      // Too close: back away (a new spot now and then, as you move).
      if (d >= X.cowerRange) {
        m._fleeT = (m._fleeT || 0) - dt;
        if (m._fleeT <= 0 || !m.hasTarget || m.arrived()) {
          m._fleeT = 2.5;
          const to = awayFrom(this.grid, m.pos.x, m.pos.z, p.x, p.z, 10, m.rng);
          if (to && Math.hypot(to.x - p.x, to.z - p.z) > d + 1) m.setTarget(to.x, to.z);
          else m.hasTarget = false;
        }
        if (m.hasTarget) {
          if (m.action === 'cower') m.action = '';
          m.move(dt, X.fleeSpeed);
          continue;
        }
      }
      // Right on top of them, or nowhere to go: down low, hands over the visor, facing you.
      m.speed = 0;
      m.hasTarget = false;
      m.action = 'cower';
      m.lookAt(p.x, p.z, 0.5, -0.3);
      m.turnTo(m.lookYaw, dt, 5);
      speak(m, 'scared');
    }
    return true;
  }

  /**
   * Calm and with nothing in hand, someone close and in front of them gets looked at now and
   * then (a couple of seconds, then back to what they were doing), instead of only once.
   * @param {number} dt @param {{ x: number, z: number } | undefined} p
   */
  _glance(dt, p) {
    if (!p || !this.calm) return;
    for (const m of this.members) {
      if (!m.alive) continue;
      if (m._glanceT > 0) {
        m._glanceT -= dt;
        continue;
      }
      if (m._lookHold > 0 || m.action || m.errand || m.carry) continue;
      const dx = p.x - m.pos.x;
      const dz = p.z - m.pos.z;
      // Their neck turns about 75° either way; further round than that they don't look.
      if (Math.hypot(dx, dz) > H.glanceRange || Math.abs(wrap(Math.atan2(-dx, -dz) - m.yaw)) > 1.25 || !this.grid.lineOfSight(m.pos.x, m.pos.z, p.x, p.z)) {
        m._glanceT = 0.4;
        continue;
      }
      m.lookAt(p.x, p.z, m.rng.range(1.2, 2.8), 0);
      m._glanceT = m.rng.range(4, 9);
    }
  }

  // ------------------------------------------------------------------------------------------
  // The player
  // ------------------------------------------------------------------------------------------

  /** Say something to the player (the game shows it if they're near enough to hear). */
  say(m, kind) {
    if (this.hooks.say && m) this.hooks.say(m, SAY[kind][Math.floor(this.rng.next() * SAY[kind].length)]);
  }

  get _rep() {
    return this.hooks.rep ? this.hooks.rep() : 0;
  }

  /**
   * The player is about: they wave them over (or, if they don't trust them, turn their guns on
   * them and tell them to keep back); someone who stays close to them gets taken to the
   * outpost; too close to a team that doesn't trust them earns a warning shot.
   */
  _playerNear(dt, ctx) {
    const p = ctx.player;
    if (!p || !this.calm || this.isCrew) return;
    const L = this.lead;
    const d = Math.hypot(p.x - L.pos.x, p.z - L.pos.z);
    const rep = this._rep;
    const hidden = this.hooks.hidden ? this.hooks.hidden() : false;
    // Wary: a warning shot for someone who walks right up to them.
    if (this._warnT > 0) this._warnT -= dt;
    if (rep >= H.repWary && rep < H.repHostile && !hidden && this._warnT <= 0) {
      for (const m of this.members) {
        if (!m.alive || !m.gun) continue;
        const dm = Math.hypot(p.x - m.pos.x, p.z - m.pos.z);
        if (dm > H.warnShotWithin || !this.grid.lineOfSight(m.pos.x, m.pos.z, p.x, p.z)) continue;
        this._warnT = this.rng.range(6, 10);
        m.lookAt(p.x, p.z, 3, 0.35);
        m.action = 'cover';
        m.actionT = 0;
        m._waveT = 3;
        m.muzzleT = 0.07;
        if (this.hooks.warnShot) this.hooks.warnShot(m);
        this.say(m, 'warn');
        break;
      }
    }
    if (!this.escort && this.state !== HZ.IDLE) {
      // Someone staying right with them: they take them along.
      this._closeT = d < 5 && rep < H.repWary && !hidden ? this._closeT + dt : 0;
      if (this._closeT > H.escortAfter) {
        this._startEscort();
      }
      return;
    }
    if (!this.escort) return;
    if (rep >= H.repWary || d > H.escortLose) {
      this.escort = false;
      this.log('lost');
      if (d < 40) this.say(L, 'lost');
      return;
    }
    const home = ctx.home;
    if (home && Math.hypot(home.x - p.x, home.z - p.z) < 22 && Math.hypot(home.x - L.pos.x, home.z - L.pos.z) > 9) {
      this.escort = false;
      return;
    }
    if (home && Math.hypot(home.x - L.pos.x, home.z - L.pos.z) < 9) {
      this.escort = false;
      this.log('safe');
      this.say(L, 'safe');
      if (this.hooks.escorted) this.hooks.escorted();
      this.hooks.log(`hazmat team ${this.index}: brought the civilian in`);
    }
  }

  _startEscort() {
    this.escort = true;
    this._closeT = 0;
    this._homeBest = Infinity;
    this._homeStall = 0;
    this._detour = false;
    this.log('escort');
    this.say(this.lead, 'escort');
    this.hooks.log(`hazmat team ${this.index}: taking the civilian with them`);
    if (this.state === HZ.PATROL) {
      this.lead.hasTarget = false;
      this.stateTime = 99;
    }
  }

  /**
   * The team first sees the player: a wave and a shout, or (if they don't trust them) guns up.
   * @param {HazmatMember} seer @param {THREE.Vector3} p @param {number} d
   */
  _greet(seer, p, d) {
    const L = this.lead;
    if (this._rep >= H.repWary) {
      for (const m of this.members) {
        if (!m.alive || !m.gun) continue;
        m.lookAt(p.x, p.z, 4, 0.05);
        m.action = 'cover';
        m.actionT = 0;
        m._waveT = 4;
      }
      this.say(L, 'back');
      return;
    }
    if (this.isCrew) return;
    if (d > 6) {
      L.action = 'signal';
      L.actionT = 0;
      L._waveT = 2.6;
      this.say(L, 'wave');
    } else {
      this.say(seer, 'close');
    }
  }

  // ------------------------------------------------------------------------------------------
  // Losing it
  // ------------------------------------------------------------------------------------------

  /** The last one left: alone long enough (and frightened enough), they lose their mind. */
  _loneliness(dt) {
    if (this.isCrew || this.members.length < 2 || this.aliveCount !== 1 || !this.calm) {
      this._aloneT = 0;
      return;
    }
    const m = this.members.find((o) => o.alive);
    this._aloneT += dt * (0.6 + m.fear);
    if (this._aloneT > H.madAfter && this.rng.chance(dt * 0.15)) {
      this.mad = true;
      m.mad = true;
      m.fear = 1;
      m.errand = null;
      m.action = '';
      m._madMode = 'wander';
      m._madT = 0;
      m._mutterT = 1;
      m._lungeT = 3;
      this.log('mad');
      this.hooks.log(`hazmat team ${this.index}: ${m.name} has lost it`);
    }
  }

  /**
   * Mad: they wander, stop and talk to the walls (and write on them), laugh, sob; they don't run
   * from anything any more. If the player comes near they fix on them, follow, whisper things,
   * and sometimes go for them. A gun in their hand goes off at nothing now and then.
   */
  _madUpdate(dt, ctx) {
    const m = this.members.find((o) => o.alive);
    if (!m) return;
    const p = ctx.player;
    const g = this.grid;
    const dp = p ? Math.hypot(p.x - m.pos.x, p.z - m.pos.z) : Infinity;
    const hidden = this.hooks.hidden ? this.hooks.hidden() : false;
    const sees = !hidden && dp < 10 && g.lineOfSight(m.pos.x, m.pos.z, p.x, p.z);
    m._madT += dt;
    m._mutterT -= dt;
    m._lungeT -= dt;
    // Twitching: the head jerks about.
    if (m.rng.chance(dt * 1.5)) {
      m.lookYaw = m.yaw + m.rng.range(-1.4, 1.4);
      m.lookPitch = m.rng.range(-0.4, 0.3);
      m._lookHold = m.rng.range(0.2, 0.8);
    }
    if (m._mutterT <= 0) {
      m._mutterT = m.rng.range(1.2, 3.5);
      const r = m.rng.next();
      this.hooks.sound(r < 0.55 ? 'mutter' : r < 0.85 ? 'laugh' : 'sob', m);
    }
    if (m.gun && m.rng.chance(dt / 25) && this.hooks.warnShot) {
      m.muzzleT = 0.07;
      this.hooks.warnShot(m);
    }
    if (sees && m._madMode !== 'follow') {
      m._madMode = 'follow';
      m._madT = 0;
      m.hasTarget = false;
    }
    switch (m._madMode) {
      case 'follow': {
        if (!sees && dp > 14) {
          m._madMode = 'wander';
          m.hasTarget = false;
          break;
        }
        m.lookAt(p.x, p.z, 0.3, 0.05);
        if (dp > 1.6) {
          this._goTo(m, p.x, p.z, dt, H.walkSpeed * 0.75);
          m.action = '';
        } else {
          m.hasTarget = false;
          m.speed = 0;
          m.turnTo(m.lookYaw, dt, 3);
          if (m.action !== 'talk') {
            m.action = 'talk';
            m.actionT = 0;
          }
        }
        if (m._madT > 4) {
          m._madT = 0;
          this.say(m, 'mad');
        }
        // Too close: they go for you.
        if (dp < 1.5 && m._lungeT <= 0 && m.rng.chance(0.4)) {
          m._lungeT = m.rng.range(5, 9);
          this.hooks.sound('shout', m);
          if (this.hooks.hitPlayer) this.hooks.hitPlayer(m);
        } else if (dp < 1.5 && m._lungeT <= 0) {
          m._lungeT = 3;
        }
        break;
      }
      case 'wall': {
        const w = m._wall;
        if (!w || m._madT > 9) {
          m._madMode = 'wander';
          m._wall = null;
          m.action = '';
          break;
        }
        if (Math.hypot(m.pos.x - w.sx, m.pos.z - w.sz) > 0.4) {
          this._goTo(m, w.sx, w.sz, dt, H.walkSpeed * 0.6);
          m._madT = Math.min(m._madT, 1);
          break;
        }
        m.hasTarget = false;
        m.speed = 0;
        m.lookAt(w.x, w.z, 0.3, 0.1);
        m.turnTo(m.lookYaw, dt, 3);
        if (m.action !== 'talk' && m._madT < 5) {
          m.action = 'talk';
          m.actionT = 0;
        }
        if (m._madT > 5 && !w.done) {
          w.done = true;
          m.action = 'point';
          m.actionT = 0;
          this.hooks.sound('spray', m);
          if (this.hooks.mark && m.rng.chance(0.7)) {
            this.hooks.mark(m, w.x, 1.3 + m.rng.range(-0.3, 0.4), w.z, w.nx, w.nz, MAD_WORDS[Math.floor(m.rng.next() * MAD_WORDS.length)], 'red');
          }
        }
        break;
      }
      default: {
        // Wandering, slowly, nowhere in particular.
        if (!m.hasTarget || m.arrived(1)) {
          if (m._madT > 3 && m.rng.chance(0.5)) {
            const w = nearestWall(g, m.pos.x, m.pos.z, 3);
            if (w) {
              m._wall = w;
              m._madMode = 'wall';
              m._madT = 0;
              break;
            }
          }
          const to = awayFrom(g, m.pos.x, m.pos.z, m.pos.x + m.rng.range(-5, 5), m.pos.z + m.rng.range(-5, 5), 5, m.rng);
          if (to) m.setTarget(to.x, to.z);
          m._madT = m._madT > 3 ? 0 : m._madT;
        }
        m.action = '';
        m.move(dt, H.walkSpeed * 0.55);
      }
    }
  }

  /** Per person, every step: torch, looking, swing timers, footsteps. */
  _upkeep(m, dt) {
    if (!m.alive) {
      m.deathT += dt;
      m.speed = 0;
      if (m.torchLife > 0) {
        m.torchLife -= dt;
        // It gutters before it dies.
        m.torch = m.torchLife > 3 ? 1 : m.torchLife > 0 ? (m.rng.chance(0.3) ? 0.15 : 0.8) * (m.torchLife / 3) : 0;
      } else {
        m.torch = 0;
      }
      return;
    }
    const bx = m.pos.x;
    const bz = m.pos.z;
    if (m._lookHold > 0) m._lookHold -= dt;
    // A wave (or guns on the player) that's had its moment.
    if (m._waveT > 0) {
      m._waveT -= dt;
      if (m._waveT <= 0 && (m.action === 'signal' || m.action === 'cover') && this.state !== HZ.HALT && !m.errand) m.action = '';
    }
    if (m.swingCool > 0) m.swingCool -= dt;
    if (m.shotCool > 0) m.shotCool -= dt;
    if (m.muzzleT > 0) m.muzzleT -= dt;
    m._exert = Math.max(0, Math.min(10, m._exert + (m.speed > 2.4 ? dt : -dt * 0.4)));
    // A cough inside the mask now and then, when nothing's happening.
    if ((this.state === HZ.PATROL || this.state === HZ.HALT || this.state === HZ.WORK) && m.rng.chance(dt / 75)) this.hooks.sound('cough', m);
    m._px = bx;
    m._pz = bz;
    // Footsteps (a noise the Striders can hear).
    if (m.speed > 0.3) {
      m._stepTimer -= dt;
      if (m._stepTimer <= 0) {
        const run = m.speed > 2.4;
        m._stepTimer = run ? 0.31 : 0.52;
        const quiet = this.sneak && this.state === HZ.FLEE;
        this.hooks.sound(run ? 'run' : 'step', m);
        if (this.hooks.step) this.hooks.step(m);
        this.hooks.noise(m.pos.x, m.pos.z, quiet ? H.noiseSneak : run ? H.noiseRun : H.noiseWalk);
      }
    }
    m._breath -= dt;
    if (m._breath <= 0) {
      const pant = m._exert > 3;
      m._breath = m.speed > 2.4 || pant ? m.rng.range(0.9, 1.4) : m.rng.range(2.6, 4.2);
      this.hooks.sound(pant ? 'pant' : 'breath', m);
    }
  }

  /** After the manager moved everyone: floor height and velocity. */
  settle(dt) {
    for (const m of this.members) {
      if (!m.alive) continue;
      m.pos.y = this.grid.floorAt(m.pos.x, m.pos.z);
      m.vx = dt > 0 ? (m.pos.x - m._px) / dt : 0;
      m.vz = dt > 0 ? (m.pos.z - m._pz) / dt : 0;
    }
  }

  _promote() {
    let best = -1;
    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i];
      if (!m.alive) continue;
      if (best < 0 || m.rank < this.members[best].rank) best = i;
    }
    if (best < 0) return;
    this.lead.leader = false;
    this.leader = best;
    const L = this.members[best];
    L.leader = true;
    let r = 1;
    for (const m of this.members) {
      if (m === L || !m.alive) continue;
      m.rank = r++;
    }
    L.rank = 0;
    this._resetTrail();
  }

  /** @returns {Threat | null} */
  _find(threats, kind, id) {
    for (const t of threats) if (t.kind === kind && t.id === id) return t;
    return null;
  }

  /**
   * The most pressing threat any of them can see: the one they're dealing with if still in
   * view, else the Tall One over a Strider, nearest first.
   * @param {Threat[]} threats
   * @returns {Threat | null}
   */
  _spot(threats) {
    let best = null;
    let bestScore = Infinity;
    for (const t of threats) {
      const range = t.kind === 'tall' ? H.sightTall : t.kind === 'player' ? H.sightPlayer : H.sightStrider;
      for (const m of this.members) {
        if (!m.alive) continue;
        const dx = t.x - m.pos.x;
        const dz = t.z - m.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > range) continue;
        if (d > 4) {
          const want = Math.atan2(-dx, -dz);
          if (Math.abs(wrap(want - m.lookYaw)) > HALF_FOV) continue;
        }
        if (!this.grid.lineOfSight(m.pos.x, m.pos.z, t.x, t.z)) continue;
        let score = d + (t.kind === 'tall' ? -10 : t.kind === 'player' ? 8 : 0);
        if (t.kind === this.threatKind && t.id === this.threatId) score -= 30;
        if (score < bestScore) {
          bestScore = score;
          best = t;
        }
        break;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------------------------------
  // States
  // ------------------------------------------------------------------------------------------

  _patrol(dt, ctx) {
    const L = this.lead;
    if (this._respondT > 0) {
      this._respondT -= dt;
      if (!L.hasTarget || L.arrived(this._body ? 1.2 : 2.5) || this._respondT <= 0) {
        // There: stop and take in the place, guns up, cameras out. At a body, the leader kneels
        // by it and calls it in; someone takes pictures.
        const body = this._body;
        this._body = null;
        this._respondT = 0;
        if (this.forPlayer) {
          this.forPlayer = false;
          const p = ctx.player;
          if (p && Math.hypot(p.x - L.pos.x, p.z - L.pos.z) < 22) this._startEscort();
        }
        this._haltFor = this.rng.range(8, 15);
        this._setState(HZ.HALT);
        for (const m of this.members) {
          if (!m.alive) continue;
          if (body) m._want = m.leader ? 'inspect' : m.tool === 'camera' ? 'photo' : m.gun ? 'cover' : m.tool ? TOOL_ACTION[m.tool] : 'rest';
          else m._want = m.leader ? 'radio' : m.gun ? 'cover' : m.tool ? TOOL_ACTION[m.tool] : 'inspect';
          m.actDelay = m.rng.range(0.2, 1.4);
          m._flashes = 0;
          if (body) m.lookAt(body.x, body.z, 4, -0.4);
        }
        if (body) {
          this._haltFor = this.rng.range(10, 16);
          this._ackT = 0;
          this.hooks.sound('down', L);
          this.hooks.noise(L.pos.x, L.pos.z, H.noiseRadio);
        }
        return;
      }
      L.move(dt, H.runSpeed * 0.75);
      this._trackLeader();
      for (const m of this.members) if (m.alive && m !== L) this._follow(m, dt, H.runSpeed * 0.75);
      this._looking(dt, ctx, false);
      return;
    }
    // Taking the player home: always toward the outpost, and waiting for them if they lag.
    if (this.escort && ctx.player) {
      const p = ctx.player;
      const back = this.members.reduce((mx, o) => (o.alive ? Math.max(mx, Math.hypot(p.x - o.pos.x, p.z - o.pos.z)) : mx), 0);
      const behind = Math.hypot(p.x - L.pos.x, p.z - L.pos.z) > H.escortWait && back > H.escortWait - 2;
      if (behind) {
        L.speed = 0;
        L.lookAt(p.x, p.z, 0.5, 0);
        L.turnTo(L.lookYaw, dt, 3);
        this._keepUpT -= dt;
        if (this._keepUpT <= 0) {
          this._keepUpT = this.rng.range(10, 16);
          L.action = 'signal';
          L.actionT = 0;
          L._waveT = 2.2;
          this.say(L, 'keepUp');
        }
        for (const m of this.members) if (m.alive && m !== L) this._follow(m, dt, H.walkSpeed);
        this._looking(dt, ctx, false);
        return;
      }
      // Home can be far past what one route search reaches: it then stops at the nearest spot it
      // found, which may be a dead end. Getting no closer for a few seconds, they take a detour
      // leg (a normal one) and head for home again from wherever that leaves them.
      if (ctx.home) {
        const hd = Math.hypot(ctx.home.x - L.pos.x, ctx.home.z - L.pos.z);
        if (hd < this._homeBest - 1) {
          this._homeBest = hd;
          this._homeStall = 0;
        } else this._homeStall += dt;
        if (this._detour && (!L.hasTarget || L.arrived())) this._detour = false;
        if (!this._detour && this._homeStall > 4) {
          this._detour = true;
          this._homeStall = 0;
          this._homeBest = hd;
          this.stateTime = 0;
          this._pickRoute(p, null);
          this.log('detour');
        }
      }
      if (ctx.home && !this._detour && (!L.hasTarget || L.arrived() || this.stateTime > 45)) {
        this.stateTime = 0;
        L.setTarget(ctx.home.x + this.rng.range(-3, 3), ctx.home.z + this.rng.range(-3, 3));
      }
    }
    if (!L.hasTarget || L.arrived() || this.stateTime > 45) {
      if (this._legs > 0 && this.rng.chance(H.haltChance * (this.escort ? 0.3 : 1))) {
        this._legs = 0;
        this._haltFor = this.rng.range(H.haltSeconds[0], H.haltSeconds[1]);
        this._setState(HZ.HALT);
        // Everyone finds something to do (the leader calls in, points or signals; the rest write
        // it down, take readings or pictures, cover their side, check the floor, get their breath
        // back), each in their own time.
        for (const m of this.members) {
          if (!m.alive) continue;
          m._want = this._haltAction(m);
          m.actDelay = m.leader ? m.rng.range(0, 0.4) : m.rng.range(0.3, 2.4);
          m._flashes = 0;
          m._actSound = m.rng.range(0.3, 1);
        }
        this.hooks.sound('chatter', L);
        if (this.flares > 0 && this.hooks.lightAt && this.hooks.throwGadget && this.hooks.lightAt(L.pos.x, L.pos.z) < H.darkFlare && this.rng.chance(0.45)) {
          this.flares--;
          this.hooks.throwGadget(L, 'flare', L.pos.x - Math.sin(L.yaw) * 1.6, L.pos.z - Math.cos(L.yaw) * 1.6);
        }
        return;
      }
      this.stateTime = 0;
      this._legs++;
      this._pickRoute(ctx.player, ctx.base);
    }
    // Don't lose the others: slow right down while someone lags behind.
    let lag = 0;
    for (const m of this.members) {
      if (!m.alive || m === L) continue;
      lag = Math.max(lag, Math.hypot(m.pos.x - L.pos.x, m.pos.z - L.pos.z) - m.rank * H.spacing);
    }
    const speed = (lag > 6 ? 0 : lag > 3.5 ? H.walkSpeed * 0.5 : H.walkSpeed) * L.pace;
    if (speed > 0) L.move(dt, speed);
    else L.speed = 0;
    this._trackLeader();
    for (const m of this.members) {
      if (!m.alive || m === L) continue;
      this._follow(m, dt, H.walkSpeed);
    }
    this._looking(dt, ctx, false);
  }

  /**
   * Somewhere to go: mostly onward, sometimes a new direction; back toward the player when far;
   * near the Async base, often to it (or back out of it).
   * @param {THREE.Vector3} player @param {{ x: number, z: number } | null} [base]
   */
  _pickRoute(player, base = null) {
    const L = this.lead;
    if (base) {
      const bd = Math.hypot(base.x - L.pos.x, base.z - L.pos.z);
      if (bd < CONFIG.base.teamRange && bd > 8 && this.rng.chance(CONFIG.base.teamVisit)) {
        L.setTarget(base.x + this.rng.range(-6, 6), base.z + this.rng.range(-4, 4));
        return;
      }
    }
    let a = this.rng.chance(0.3) ? this.rng.range(-Math.PI, Math.PI) : -L.yaw - Math.PI / 2 + this.rng.range(-1.2, 1.2);
    let dx = Math.cos(a);
    let dz = Math.sin(a);
    const px = player.x - L.pos.x;
    const pz = player.z - L.pos.z;
    const pd = Math.hypot(px, pz);
    if (pd > H.roamPlayerBiasBeyond) {
      const k = Math.min(0.7, (pd - H.roamPlayerBiasBeyond) / 40 + 0.3);
      dx = dx * (1 - k) + (px / pd) * k;
      dz = dz * (1 - k) + (pz / pd) * k;
      a = Math.atan2(dz, dx);
    }
    // Not toward somewhere people have died (a few tries, then whatever comes).
    const dangers = this.hooks.dangers ? this.hooks.dangers() : null;
    let tx = 0;
    let tz = 0;
    for (let k = 0; k < 6; k++) {
      const d = this.rng.range(H.roamRadius[0], H.roamRadius[1]);
      const ang = a + (k === 0 ? 0 : this.rng.range(-1.6, 1.6));
      tx = L.pos.x + Math.cos(ang) * d;
      tz = L.pos.z + Math.sin(ang) * d;
      if (!dangers || !dangers.some((q) => Math.hypot(q.x - tx, q.z - tz) < H.dangerRadius)) break;
      if (k === 5) {
        // Every try ended near one: head directly away from the nearest instead.
        const q = dangers.reduce((b, o) => (Math.hypot(o.x - L.pos.x, o.z - L.pos.z) < Math.hypot(b.x - L.pos.x, b.z - L.pos.z) ? o : b));
        const away = Math.atan2(L.pos.z - q.z, L.pos.x - q.x) + this.rng.range(-0.5, 0.5);
        tx = L.pos.x + Math.cos(away) * d;
        tz = L.pos.z + Math.sin(away) * d;
      }
    }
    L.setTarget(tx, tz);
  }

  /** What someone does when the team stops, by who they are and what they carry. @param {HazmatMember} m */
  _haltAction(m) {
    const r = m.rng.next();
    if (m.leader) return r < 0.45 ? 'radio' : r < 0.7 ? 'point' : r < 0.88 ? 'signal' : '';
    if (m.tool && r < 0.55) return TOOL_ACTION[m.tool];
    const r2 = m.rng.next();
    if (m.gun && r2 < 0.45) return 'cover';
    if (r2 < 0.68) return 'inspect';
    if (r2 < 0.8) return 'rest';
    return '';
  }

  /**
   * What goes with an action while it lasts: the camera's flash, the counter clicking, the pen.
   * @param {HazmatMember} m @param {number} dt
   */
  _actionEffects(m, dt) {
    switch (m.action) {
      case 'photo':
        if (m._flashes === 0 && m.actionT > 1.2) {
          m._flashes = 1;
          if (this.hooks.flash) this.hooks.flash(m);
        } else if (m._flashes === 1 && m.actionT > 2.3) {
          m._flashes = 2;
          if (m.rng.chance(0.6) && this.hooks.flash) this.hooks.flash(m);
        }
        break;
      case 'scan':
      case 'clipboard':
        m._actSound -= dt;
        if (m._actSound <= 0) {
          m._actSound = m.action === 'scan' ? m.rng.range(0.5, 1.2) : m.rng.range(1.2, 3);
          this.hooks.sound(m.action === 'scan' ? 'scan' : 'write', m);
        }
        break;
      default:
        break;
    }
  }

  _halt(dt, ctx) {
    for (const m of this.members) {
      if (!m.alive || m.errand) continue;
      m.speed = 0;
      if (m.actDelay > 0) {
        m.actDelay -= dt;
        if (m.actDelay <= 0 && m._want) {
          m.action = m._want;
          m.actionT = 0;
        }
      }
      if (m.action) {
        m.actionT += dt;
        this._actionEffects(m, dt);
      }
    }
    this._looking(dt, ctx, true);
    if (this.stateTime > this._haltFor && !this.members.some((m) => m.alive && m.errand)) {
      this._setState(HZ.PATROL);
      this._pickRoute(ctx.player, ctx.base);
    }
  }

  /**
   * Where everyone looks when nothing's wrong: ahead while walking, sweeping their own sector
   * when stopped (the leader forward, the others to the sides and behind), and at the player
   * when close.
   */
  _looking(dt, ctx, halted) {
    const p = ctx.player;
    if (this._noticeCool > 0) this._noticeCool -= dt;
    for (const m of this.members) {
      if (!m.alive || m.errand) continue;
      m._sweep += dt;
      if (m._lookHold > 0) continue;
      const dp = Math.hypot(p.x - m.pos.x, p.z - m.pos.z);
      if (this._noticeCool <= 0 && dp < H.noticePlayer && this.grid.lineOfSight(m.pos.x, m.pos.z, p.x, p.z)) {
        // Someone else down here: they all turn to look (and let the torch rest on them a while).
        for (const o of this.members) if (o.alive) o.lookAt(p.x, p.z, this.rng.range(2, 4), dp < 4 ? -0.1 : 0);
        this._noticeCool = this.rng.range(9, 16);
        if (!this._sawPlayer) {
          this._sawPlayer = true;
          this.log('player');
        }
        this._greet(m, p, dp);
        this.hooks.sound('chatter', m);
        break;
      }
      // Walking, the one at the back glances behind now and then.
      if (!halted && m.rank > 0 && m.rank === this.aliveCount - 1 && m.rng.chance(dt * 0.12)) {
        m.lookYaw = m.yaw + (m.rng.chance(0.5) ? 2.4 : -2.4);
        m.lookPitch = 0;
        m._lookHold = m.rng.range(0.8, 1.8);
        continue;
      }
      const sector = m.leader ? 0 : m.rank === 1 ? 1.1 : -1.1;
      const range = halted ? 1.1 : 0.45;
      const sweep = Math.sin(m._sweep * (halted ? 0.55 : 0.35) + m.index) * range;
      const base = halted ? m.yaw + sector : m.yaw;
      m.lookYaw = base + sweep;
      m.lookPitch = halted ? Math.sin(m._sweep * 0.4) * 0.12 : -0.05;
    }
  }

  /** Someone saw something: stop, turn, shout; decide in a moment. */
  _contact(t) {
    this.threatKind = t.kind;
    this.threatId = t.id;
    this.threatX = t.x;
    this.threatZ = t.z;
    this.unseen = 0;
    this._setState(HZ.ALERT);
    this._alertFor = this.rng.range(H.alertSeconds[0], H.alertSeconds[1]);
    const L = this.lead;
    this.hooks.sound('contact', L);
    this.hooks.noise(L.pos.x, L.pos.z, H.noiseShout);
    if (this.hooks.call) this.hooks.call(this, t.x, t.z, 'contact', t);
    this.log('contact', String(Math.round(Math.hypot(t.x - L.pos.x, t.z - L.pos.z))), threatName(t.kind));
    const dT = Math.hypot(t.x - L.pos.x, t.z - L.pos.z);
    if (t.kind !== 'player' && this.flares > 0 && dT > 7 && this.hooks.throwGadget && this.rng.chance(0.55)) {
      this.flares--;
      this.hooks.throwGadget(L, 'flare', t.x + ((L.pos.x - t.x) / dT) * 1.5, t.z + ((L.pos.z - t.z) / dT) * 1.5);
    }
    const p = this._ctx && this._ctx.player;
    if (p && t.kind !== 'player') {
      const pt = Math.hypot(p.x - t.x, p.z - t.z);
      const pl = Math.hypot(p.x - L.pos.x, p.z - L.pos.z);
      // (A monster you summoned yourself with the debug keys is not you leading it there.)
      if (pt < 8 && pl < 30 && !this._blamed && this.hooks.blame && !(t.ref && t.ref.pinned)) {
        // It came in right behind the player.
        this._blamed = true;
        this.hooks.blame(H.blameLead);
        this.say(L, 'blame');
      } else if (pt < 18 && pl < 35 && this._rep < H.repWary && this.grid.lineOfSight(L.pos.x, L.pos.z, p.x, p.z)) {
        this.say(L, 'run');
      }
    }
    this.hooks.log(`${this.label || `hazmat team ${this.index}`}: contact, ${threatName(t.kind)}`);
  }

  _alert(dt, seen) {
    for (const m of this.members) {
      if (!m.alive) continue;
      m.speed = 0;
      // Still taking it in.
      if (this.stateTime < m.react + m.fear * 0.8) continue;
      m.lookAt(this.threatX, this.threatZ, 0.3, 0.05);
      m.turnTo(m.lookYaw, dt, 3);
    }
    // It lunged at them: no time to think.
    const close = this._nearestTo(this.threatX, this.threatZ) < 4;
    if (this.stateTime < this._alertFor && !close) return;
    if (!this.threat) {
      this._setState(HZ.REGROUP);
      return;
    }
    const n = this.aliveCount;
    let p = (H.fightChance[this.threatKind] ?? H.fightChance.strider) + (n - 2) * H.fightPerExtra;
    if (this.losses > 0) p *= 0.6;
    if (this.fled) p *= 0.5;
    if (this.threat.frozen) p += 0.25;
    let fear = 0;
    for (const m of this.members) if (m.alive) fear += m.fear / n;
    p -= fear * H.fearFight;
    for (const m of this.members) if (m.alive && m.gun) p += H.gunFightBonus;
    if (this.rng.chance(p)) this._startFight();
    else this._startFlee();
  }

  _nearestTo(x, z) {
    let best = Infinity;
    for (const m of this.members) if (m.alive) best = Math.min(best, Math.hypot(m.pos.x - x, m.pos.z - z));
    return best;
  }

  _startFight() {
    this._setState(HZ.FIGHT);
    this.log('fight');
    this.lossesThisFight = 0;
    this.hooks.sound('shout', this.lead);
    this.hooks.noise(this.lead.pos.x, this.lead.pos.z, H.noiseShout);
    this.hooks.log(`hazmat team ${this.index}: fight`);
    // Spread out round the side of it facing them.
    const alive = this.members.filter((m) => m.alive);
    const n = alive.length;
    alive.forEach((m, k) => {
      const base = Math.atan2(m.pos.z - this.threatZ, m.pos.x - this.threatX);
      m.slotA = base + (k - (n - 1) / 2) * 0.85;
      m.swingCool = m.rng.range(0, 0.4);
      m.aimT = 0;
      m.burst = 0;
    });
  }

  _fight(dt, seen) {
    const t = this.threat;
    if (!t) {
      // Gone: dead, or driven off.
      this.lastOutcome = 'won';
      this.log('won');
      this.hooks.sound('clear', this.lead);
      this.hooks.log(`hazmat team ${this.index}: it's gone`);
      this._setState(HZ.REGROUP);
      return;
    }
    if (this.unseen > 3) {
      this.lastOutcome = 'lost sight';
      this._setState(HZ.REGROUP);
      return;
    }
    for (const m of this.members) if (m.alive) this._fightOrBolt(m, t, dt);
  }

  /** One person's part in a fight: close in on their spot round it, and swing (or shoot). */
  _fightMember(m, t, dt) {
    if (m.gun) {
      this._shootMember(m, t, dt);
      return;
    }
    {
      const dx = t.x - m.pos.x;
      const dz = t.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      // How fast it's coming at them (smoothed): a rushing Strider closes quicker than a swing.
      if (m._lastD >= 0 && dt > 0) m._closing += ((m._lastD - d) / dt - m._closing) * Math.min(1, dt * 8);
      m._lastD = d;
      m.lookAt(t.x, t.z, 0.3, t.kind === 'tall' ? 0.25 : -0.05);
      // The swing plays out whatever happens; it lands on whatever comes into reach as it comes
      // down.
      if (m.swingT >= 0) {
        m.swingT += dt;
        m.speed = 0;
        m.turnTo(m.lookYaw, dt, 6);
        if (!m._hitDone && m.swingT >= H.windupSeconds * 0.6) {
          const inReach = d <= H.reach + 0.35;
          // (A little follow-through, for something running onto it.)
          if (inReach || m.swingT >= H.windupSeconds + H.strikeSeconds + H.recoverSeconds * 0.35) {
            m._hitDone = true;
            if (inReach && m.rng.chance(H.hitChance)) this.hooks.hit(t, m);
            else this.hooks.sound('miss', m);
          }
        }
        if (m.swingT >= H.windupSeconds + H.strikeSeconds + H.recoverSeconds) {
          m.swingT = -1;
          const cd = t.kind === 'strider' ? H.striderSwingCooldown : H.swingCooldown;
          m.swingCool = m.rng.range(cd[0], cd[1]);
        }
        return;
      }
      // A Strider's legs sweep further than a hand reaches: stand just outside them and swing
      // from there (the pipe makes up the difference).
      const keep = t.kind === 'strider' ? Math.max(H.reach * 0.8, CONFIG.striders.feelTouchRadius + 0.12) : H.reach * 0.8;
      // Coming straight at them: plant their feet and time the swing to meet it (by its own
      // speed: theirs stops when they do).
      const coming = m._closing - m.speed;
      const lead = coming * (H.windupSeconds + H.strikeSeconds);
      if (t.kind === 'strider' && coming > 2.5 && d - lead < H.reach + 0.2) {
        m.speed = 0;
        m.hasTarget = false;
        m.swingT = 0;
        m._hitDone = false;
        this.hooks.sound('swing', m);
        return;
      }
      // Between blows at a Strider: back off out of its lunge (so a rush at them can be met),
      // then go in again.
      if (t.kind === 'strider' && m.swingCool > 0) {
        const back = H.striderBackOff;
        if (d < back && d > 0.01) {
          const ax = m.pos.x - (dx / d) * (back - d + 0.4);
          const az = m.pos.z - (dz / d) * (back - d + 0.4);
          if (m.offscreen || this.grid.clearPath(m.pos.x, m.pos.z, ax, az, H.radius * 0.9)) {
            m.hasTarget = false;
            m.shuffle(ax, az, H.walkSpeed * 1.5, dt);
            m.turnTo(m.lookYaw, dt, 6);
            return;
          }
        }
        m.speed = 0;
        m.hasTarget = false;
        m.turnTo(m.lookYaw, dt, 6);
        return;
      }
      if (d > Math.max(H.reach, keep + 0.1)) {
        // Close in on their spot round it.
        const sx = t.x + Math.cos(m.slotA) * keep;
        const sz = t.z + Math.sin(m.slotA) * keep;
        if (m.offscreen || this.grid.clearPath(m.pos.x, m.pos.z, sx, sz, H.radius * 0.9)) {
          m.hasTarget = false;
          m.steer(sx, sz, H.runSpeed * 0.8, dt);
        } else {
          m._repath -= dt;
          if (!m.hasTarget || m._repath <= 0) {
            m._repath = 0.5;
            m.setTarget(t.x, t.z);
          }
          m.move(dt, H.runSpeed * 0.8);
        }
        return;
      }
      m.speed = 0;
      m.turnTo(m.lookYaw, dt, 6);
      if (m.swingCool <= 0 && Math.abs(wrap(m.lookYaw - m.yaw)) < 0.6) {
        m.swingT = 0;
        m._hitDone = false;
        this.hooks.sound('swing', m);
      }
    }
  }

  /**
   * One person with a gun: a clear line on it at their distance, aim, fire (a rifle in short
   * bursts), reload when empty. Never stand within a Strider's reach: back off, gun on it.
   * @param {HazmatMember} m @param {Threat} t @param {number} dt
   */
  _shootMember(m, t, dt) {
    const G = m.gun === 'rifle' ? H.rifle : H.pistol;
    const dx = t.x - m.pos.x;
    const dz = t.z - m.pos.z;
    const d = Math.hypot(dx, dz) || 1e-3;
    if (m._lastD >= 0 && dt > 0) m._closing += ((m._lastD - d) / dt - m._closing) * Math.min(1, dt * 8);
    m._lastD = d;
    const coming = m._closing - m.speed;
    m.lookAt(t.x, t.z, 0.3, t.kind === 'tall' ? 0.3 : 0.08);
    const tooNear = t.kind === 'strider' && d < G.minRange;
    if (m.reloadT > 0) {
      m.reloadT -= dt;
      if (m.reloadT <= 0) m.ammo = G.magazine;
      if (tooNear || (t.kind === 'strider' && coming > 2)) this._backOff(m, dx, dz, d, G.minRange + 2, dt);
      else {
        m.speed = 0;
        m.hasTarget = false;
        m.turnTo(m.lookYaw, dt, 4);
      }
      return;
    }
    const clear = m.offscreen || this.grid.lineOfSight(m.pos.x, m.pos.z, t.x, t.z);
    if (!clear || d > G.range) {
      // No line on it, or too far: up to their spot round it.
      m.aimT = 0;
      const sx = t.x + Math.cos(m.slotA) * G.keep;
      const sz = t.z + Math.sin(m.slotA) * G.keep;
      if (m.offscreen || this.grid.clearPath(m.pos.x, m.pos.z, sx, sz, H.radius * 0.9)) {
        m.hasTarget = false;
        m.steer(sx, sz, H.runSpeed * 0.75, dt);
      } else {
        m._repath -= dt;
        if (!m.hasTarget || m._repath <= 0) {
          m._repath = 0.5;
          m.setTarget(sx, sz);
        }
        m.move(dt, H.runSpeed * 0.75);
      }
      return;
    }
    if (tooNear) this._backOff(m, dx, dz, d, G.minRange + 1, dt);
    else {
      m.speed = 0;
      m.hasTarget = false;
    }
    m.turnTo(m.lookYaw, dt, 5);
    const onTarget = Math.abs(wrap(m.lookYaw - m.yaw)) < 0.3;
    m.aimT = onTarget ? m.aimT + dt : Math.max(0, m.aimT - dt * 2);
    if (m.aimT < G.aimSeconds * (1 - 0.4 * m.fear) || m.shotCool > 0) return;
    if (m.ammo <= 0) {
      m.reloadT = m.rng.range(G.reload[0], G.reload[1]);
      m.burst = 0;
      this.hooks.sound('reload', m);
      return;
    }
    m.ammo--;
    m.muzzleT = 0.07;
    const moving = t.kind === 'strider' && coming > 2.5 ? G.movingPenalty : 0;
    const pHit = Math.max(0.05, Math.min(0.95, G.hit - d * G.falloff - moving)) * (1 - H.fearAim * m.fear);
    if (this.hooks.shot) this.hooks.shot(m, t);
    else this.hooks.sound(m.gun, m);
    this.hooks.noise(m.pos.x, m.pos.z, H.noiseGun);
    if (m.rng.chance(pHit)) this.hooks.hit(t, m);
    if (m.gun === 'rifle') {
      m.burst++;
      if (m.burst < G.burst) m.shotCool = G.burstGap;
      else {
        m.burst = 0;
        m.shotCool = m.rng.range(G.cooldown[0], G.cooldown[1]);
      }
    } else {
      m.shotCool = m.rng.range(G.cooldown[0], G.cooldown[1]) * (coming > 2.5 ? 0.55 : 1);
    }
  }

  /** Step back from it to `want` metres, still facing it. */
  _backOff(m, dx, dz, d, want, dt) {
    const ax = m.pos.x - (dx / d) * (want - d + 0.4);
    const az = m.pos.z - (dz / d) * (want - d + 0.4);
    if (m.offscreen || this.grid.clearPath(m.pos.x, m.pos.z, ax, az, H.radius * 0.9)) {
      m.hasTarget = false;
      m.shuffle(ax, az, H.walkSpeed * 1.6, dt);
    } else {
      m.speed = 0;
    }
    m.turnTo(m.lookYaw, dt, 6);
  }

  _startFlee() {
    this._setState(HZ.FLEE);
    this.log('flee');
    // A Strider that has not started running yet is deaf to a quiet retreat: creep away, do not run.
    const ref = this.threat && this.threat.ref && this.threat.ref.brain;
    const d = Math.hypot(this.lead.pos.x - this.threatX, this.lead.pos.z - this.threatZ);
    this.sneak = this.threatKind === 'strider' && d > H.sneakRange && !!ref && ref.state !== 'RUSH' && this.losses === this.lossesThisFight;
    if (this.threatKind === 'strider' && this.lures > 0 && this.hooks.throwGadget) {
      // The one at the back throws it off to one side: it goes there, not after them.
      const alive = this.members.filter((o) => o.alive);
      const m = alive.reduce((a, o) => (Math.hypot(o.pos.x - this.threatX, o.pos.z - this.threatZ) < Math.hypot(a.pos.x - this.threatX, a.pos.z - this.threatZ) ? o : a), alive[0]);
      const dx = m.pos.x - this.threatX;
      const dz = m.pos.z - this.threatZ;
      const d = Math.hypot(dx, dz) || 1;
      const side = this.rng.chance(0.5) ? 1 : -1;
      const px = (-dz / d) * side;
      const pz = (dx / d) * side;
      const reach = this.grid.raycast(m.pos.x, m.pos.z, px, pz, 10, true, false);
      const r = Math.max(3, Math.min(9, reach - 0.8));
      this.lures--;
      this.hooks.throwGadget(m, 'radio', m.pos.x + px * r - (dx / d) * 1.5, m.pos.z + pz * r - (dz / d) * 1.5);
    }
    this.fled = true;
    this.hooks.sound('panic', this.lead);
    this.hooks.noise(this.lead.pos.x, this.lead.pos.z, H.noiseShout);
    this.hooks.log(`hazmat team ${this.index}: run`);
    this._pickFlight();
  }

  /** Away from it, preferably somewhere it can't see. */
  _pickFlight() {
    const L = this.lead;
    const g = this.grid;
    let bx = 0;
    let bz = 0;
    let bestScore = -Infinity;
    for (let k = 0; k < 14; k++) {
      const a = Math.atan2(L.pos.z - this.threatZ, L.pos.x - this.threatX) + this.rng.range(-1.1, 1.1);
      const d = this.rng.range(H.fleeDistance[0], H.fleeDistance[1]);
      const x = L.pos.x + Math.cos(a) * d;
      const z = L.pos.z + Math.sin(a) * d;
      const tx = g.tileX(x);
      const tz = g.tileZ(z);
      if (g.isLoaded(tx, tz) && g.isBlocked(tx, tz)) continue;
      const hidden = !g.lineOfSight(this.threatX, this.threatZ, x, z);
      const score = Math.hypot(x - this.threatX, z - this.threatZ) + (hidden ? 15 : 0);
      if (score > bestScore) {
        bestScore = score;
        bx = x;
        bz = z;
      }
    }
    if (bestScore === -Infinity) {
      bx = L.pos.x + (L.pos.x - this.threatX);
      bz = L.pos.z + (L.pos.z - this.threatZ);
    }
    for (const m of this.members) if (m.alive) m.setTarget(bx + m.rng.range(-1, 1), bz + m.rng.range(-1, 1));
  }

  _flee(dt, seen) {
    let arrived = true;
    for (const m of this.members) {
      if (!m.alive) continue;
      m.swingT = -1;
      if (!m.hasTarget && !m.arrived(2.5)) {
        // Their path gave out: try again in a moment (not every step).
        m._repath -= dt;
        if (m._repath <= 0) {
          m._repath = 0.8;
          m.setTarget(this.lead.targetX, this.lead.targetZ);
        }
      }
      m.move(dt, this.sneak ? H.walkSpeed * H.sneakPace : H.runSpeed);
      // Glancing back over their shoulder.
      if (m.rng.chance(dt * 0.8)) m.lookAt(this.threatX, this.threatZ, 0.6);
      else if (m._lookHold <= 0) {
        m.lookYaw = m.yaw;
        m.lookPitch = -0.1;
      }
      if (!m.arrived(2.5) && m.hasTarget) arrived = false;
    }
    const far = this._nearestTo(this.threatX, this.threatZ) > 20;
    // It is coming after all (running, or right on them): no point being quiet.
    if (this.sneak) {
      const sb = this.threat && this.threat.ref && this.threat.ref.brain;
      if (this._nearestTo(this.threatX, this.threatZ) < H.sneakRange * 0.6 || (sb && sb.state === 'RUSH')) this.sneak = false;
    }
    if ((this.unseen > H.safeSeconds && far) || this.stateTime > 22 * (this.sneak ? 1.8 : 1)) {
      this.lastOutcome = 'escaped';
      this._setState(HZ.REGROUP);
      return;
    }
    if (arrived) {
      if (this.unseen < 1) this._pickFlight();
      else {
        this.lastOutcome = 'escaped';
        this._setState(HZ.REGROUP);
      }
    }
  }

  _regroup(dt, ctx) {
    const L = this.lead;
    L.speed = 0;
    let together = true;
    for (const m of this.members) {
      if (!m.alive || m === L) continue;
      m.swingT = -1;
      const d = Math.hypot(m.pos.x - L.pos.x, m.pos.z - L.pos.z);
      if (d > 2.6) {
        together = false;
        if (!m.hasTarget || Math.hypot(m.targetX - L.pos.x, m.targetZ - L.pos.z) > 1.5) m.setTarget(L.pos.x, L.pos.z);
        m.move(dt, H.walkSpeed * 1.6);
      } else {
        m.speed = 0;
        m.hasTarget = false;
      }
    }
    L.swingT = -1;
    this._looking(dt, ctx, true);
    if (together || this.stateTime > 12) {
      this.threatId = -1;
      this.threatKind = '';
      this._resetTrail();
      this._setState(HZ.PATROL);
      this.hooks.sound('chatter', L);
      // Mauled: back to the outpost, if it is near enough, to be seen to (rather than carry on).
      const home = ctx.home;
      const hurt = this.members.some((o) => o.alive && o.hurt);
      if (home && (this.losses > 0 || hurt) && Math.hypot(home.x - L.pos.x, home.z - L.pos.z) < H.fallBackRange) {
        this._respondT = 60;
        this._legs = 0;
        L.setTarget(home.x + this.rng.range(-4, 4), home.z + this.rng.range(-3, 3));
        this.hooks.log(`hazmat team ${this.index}: falling back to the outpost`);
      }
    }
  }

  /** Radio chatter now and then; nervier in a fight. */
  _chat(dt) {
    // "On our way", once they've heard a call.
    if (this._ackT > 0) {
      this._ackT -= dt;
      if (this._ackT <= 0 && this.aliveCount) this.hooks.sound('ack', this.lead);
    }
    // Someone answering what was just said (and sometimes an answer to that).
    if (this._replyM) {
      this._replyT -= dt;
      if (this._replyT <= 0) {
        const m = this._replyM;
        this._replyM = null;
        if (m.alive) {
          this.hooks.sound('murmur', m);
          const other = this.members.find((o) => o.alive && o !== m);
          if (other && this.rng.chance(this._replies-- > 0 ? 0.55 : 0)) {
            this._replyM = other;
            this._replyT = this.rng.range(0.9, 2.2);
          }
        }
      }
    }
    this._chatter -= dt;
    if (this._chatter > 0) return;
    const fight = this.state === HZ.FIGHT;
    this._chatter = fight ? this.rng.range(1.5, 3.5) : this.rng.range(H.chatterInterval[0], H.chatterInterval[1]);
    const alive = this.members.filter((m) => m.alive);
    if (!alive.length) return;
    const m = alive[Math.floor(this.rng.next() * alive.length)];
    if (fight || this.state === HZ.FLEE || this.state === HZ.DEFEND) {
      this.hooks.sound(fight || this.state === HZ.DEFEND ? 'shout' : 'panic', m);
      this.hooks.noise(m.pos.x, m.pos.z, H.noiseShout);
      return;
    }
    // Calm: over the radio (someone answers), a few words to whoever's beside them, or static.
    const r = this.rng.next();
    const other = alive.find((o) => o !== m && Math.hypot(o.pos.x - m.pos.x, o.pos.z - m.pos.z) < 6);
    if (other && r < 0.5) {
      this.hooks.sound('murmur', m);
      this._replyM = other;
      this._replyT = this.rng.range(1.0, 2.4);
      this._replies = 2;
    } else if (r < 0.88) {
      this.hooks.sound('chatter', m);
    } else {
      this.hooks.sound('static', m);
    }
    this.hooks.noise(m.pos.x, m.pos.z, H.noiseRadio);
  }

  /**
   * One of them died (the manager calls this).
   * @param {HazmatMember} m @param {string} by 'tall' | 'strider'
   * @param {number} fromX @param {number} fromZ where the killer was
   */
  /**
   * One of them was hit and is still standing (the manager calls this). If it came out of
   * nowhere, now they know what it is and where.
   * @param {HazmatMember} m @param {'tall'|'strider'} by @param {number} id which one
   */
  onHurt(m, by, id, fromX, fromZ) {
    this.hooks.sound(m.alive ? 'panic' : 'down', m);
    m.scare(0.3);
    for (const o of this.members) if (o.alive && o !== m && Math.hypot(o.pos.x - m.pos.x, o.pos.z - m.pos.z) < 12) o.scare(0.12);
    const calm = this.state === HZ.PATROL || this.state === HZ.HALT || this.state === HZ.REGROUP || this.state === HZ.WORK || this.state === HZ.RECOVER;
    if (calm) this._contact({ kind: by, id, x: fromX, y: 0, z: fromZ, frozen: false, ref: null });
  }

  onDeath(m, by, fromX, fromZ) {
    this._witness(m);
    if (this.hooks.danger && by !== 'player') this.hooks.danger(m.pos.x, m.pos.z);
    this.log('down', m.name);
    this.losses++;
    this.lossesThisFight++;
    if (this.hooks.call) this.hooks.call(this, m.pos.x, m.pos.z, 'down');
    const survivors = this.aliveCount;
    if (!survivors) {
      this.lastOutcome = 'wiped';
      this.hooks.log(`hazmat team ${this.index}: all dead`);
      return;
    }
    const other = this.members.find((o) => o.alive);
    if (other) this.hooks.sound('down', other);
    if (m.leader) this._promote();
    // Caught unawares (a Strider out of the dark): now they know.
    if (this.state !== HZ.FIGHT && this.state !== HZ.FLEE && this.state !== HZ.ALERT) {
      this.threatKind = by;
      this.threatX = fromX;
      this.threatZ = fromZ;
      this._startFlee();
      return;
    }
    if (this.state === HZ.FIGHT && !this.rng.chance(H.holdAfterLoss)) {
      this.lastOutcome = 'broke';
      this._startFlee();
    }
  }
}

/** What each job looks like while it's being done (see HazmatRig._actionPose). */
const JOB_ACTION = {
  type: 'type', radio: 'radio', point: 'point', reach: 'reach', repair: 'repair', sit: 'sit', guard: '', watch: '', carry: '',
  // The building's staff.
  lab: 'type', desk: 'desk', whiteboard: 'point', drink: 'drink', chat: 'talk',
};

/**
 * The Async base's crew. Everyone has a post: guards inside each way in, a lookout at the door
 * to the real world, the rest at work (typing at the consoles, on the radio, at the map, up the
 * shelves, fixing the generator, carrying crates between the stacks, resting). When something
 * comes in, whoever is armed stands and fights; the rest run for the door out and wait there;
 * once it's gone (or dead) they go back to work.
 */
export class HazmatCrew extends HazmatSquad {
  /**
   * @param {number} index @param {HazmatMember[]} members
   * @param {{ grid: any, hooks: SquadHooks }} deps
   * @param {{ label?: string, staff?: boolean }} [opts] staff: the building's scientists (they
   *   move between stations, and talk to you)
   */
  constructor(index, members, deps, opts = {}) {
    super(index, members, deps);
    this.isCrew = true;
    this.label = opts.label || 'the Async base crew';
    this.staff = !!opts.staff;
    /** Stations nobody's at (the staff move round them). @type {any[]} */
    this.spare = [];
    /** Where the unarmed go when the base is attacked: just outside the door to the real world. */
    this.shelter = { x: 0, z: 0 };
  }

  /**
   * @param {Array<{ x: number, z: number, yaw: number, job: string, armed: boolean, to?: { x: number, z: number, yaw: number } }>} posts
   *   scene-local metres
   * @param {{ x: number, z: number }} shelter
   */
  spawnCrew(posts, shelter, spare = []) {
    this.spare = spare.map((p) => ({ ...p }));
    this.members = this.slots.slice(0, posts.length);
    this.members.forEach((m, i) => {
      const p = posts[i];
      m.place(p.x, p.z, p.yaw);
      m.job = { ...p, to: p.to ? { ...p.to } : undefined, route: p.route ? p.route.map((r) => ({ ...r })) : undefined };
      // (Their kit came with the body: the first few are armed, the rest carry a clipboard.)
      m.torch = m.armed ? 1 : 0;
      m.leg = p.route ? Math.floor(m.rng.next() * p.route.length) : 0;
      m.torchLife = 0;
      m.leader = i === 0;
      m.rank = i;
      m.carryLeg = 0;
      m.actionT = m.rng.range(0, 4);
      m._shift = m.rng.range(30, 100);
      m._alt = false;
      m._altT = m.rng.range(3, 12);
      m._talkT = 0;
      m._talkCool = 0;
    });
    this.leader = 0;
    this.losses = 0;
    this.threat = null;
    this.threatId = -1;
    this.threatKind = '';
    this.unseen = 99;
    this.lastOutcome = '';
    this.shelter.x = shelter.x;
    this.shelter.z = shelter.z;
    this.callsign = this.staff ? 'BASELINE LAB' : 'OUTPOST 7';
    this.story = [];
    this._chatter = this.rng.range(3, 8);
    this._noticeCool = 0;
    this._setState(HZ.WORK);
  }

  translate(dx, dz) {
    super.translate(dx, dz);
    for (const m of this.members) {
      if (!m.job) continue;
      m.job.x += dx;
      m.job.z += dz;
      if (m.job.to) {
        m.job.to.x += dx;
        m.job.to.z += dz;
      }
      if (m.job.route) {
        for (const r of m.job.route) {
          r.x += dx;
          r.z += dz;
        }
      }
    }
    for (const p of this.spare) {
      p.x += dx;
      p.z += dz;
    }
    this.shelter.x += dx;
    this.shelter.z += dz;
  }

  _setState(s) {
    super._setState(s);
    if (s !== HZ.WORK) {
      for (const m of this.members) {
        m.carry = false;
        m.carryLeg = 0;
      }
    }
  }

  update(dt, ctx) {
    if (this.state === HZ.IDLE) return;
    this.time += dt;
    this.stateTime += dt;
    for (const m of this.members) this._upkeep(m, dt);
    if (this.aliveCount === 0) return;
    if (!this.lead.alive) this._promote();
    if (this._hostility(dt, ctx)) return;
    // Someone was taken without anyone seeing what did it: work out which one it was.
    if (this.threatId === -2) {
      let best = 6;
      for (const t of ctx.threats) {
        if (t.kind !== this.threatKind) continue;
        const d = Math.hypot(t.x - this.threatX, t.z - this.threatZ);
        if (d < best) {
          best = d;
          this.threatId = t.id;
        }
      }
    }
    const seen = this._spot(ctx.threats);
    const cur = this.threatId >= 0 ? this._find(ctx.threats, this.threatKind, this.threatId) : null;
    this.threat = cur;
    if (cur) {
      this.threatX = cur.x;
      this.threatZ = cur.z;
    }
    if (seen && (!cur || seen === cur)) this.unseen = 0;
    else this.unseen += dt;
    this._fearUpdate(dt, seen);
    switch (this.state) {
      case HZ.WORK:
        if (seen) this._contact(seen);
        else this._work(dt, ctx);
        break;
      case HZ.ALERT: this._crewAlert(dt); break;
      case HZ.DEFEND: this._defend(dt); break;
      case HZ.RECOVER:
        if (seen) this._contact(seen);
        else this._recover(dt);
        break;
      default: break;
    }
    this._errands(dt);
    this._planErrands(dt);
    this._giveWay(dt, ctx.player);
    this._chat(dt);
  }

  _work(dt, ctx) {
    const p = ctx.player;
    if (this._noticeCool > 0) this._noticeCool -= dt;
    for (const m of this.members) {
      if (!m.alive || m.errand) continue;
      m._sweep += dt;
      // Someone came up to talk to them: they turn to you and talk back.
      if (m._talkCool > 0) m._talkCool -= dt;
      if (m._talkT > 0) {
        m._talkT -= dt;
        m.hasTarget = false;
        m.speed = 0;
        m.lookAt(p.x, p.z, 0.3, -0.05);
        m.turnTo(m.lookYaw, dt, 3);
        if (m.action !== 'talk') {
          m.action = 'talk';
          m.actionT = 0;
        }
        continue;
      }
      if (this.staff) this._shiftStation(m, dt);
      const j = m.job;
      if (j.job === 'carry') {
        this._carry(m, dt);
        continue;
      }
      if (j.job === 'rounds') {
        this._rounds(m, dt);
        continue;
      }
      if (Math.hypot(m.pos.x - j.x, m.pos.z - j.z) > 0.5) {
        m.action = '';
        this._goTo(m, j.x, j.z, dt, H.walkSpeed);
        continue;
      }
      m.hasTarget = false;
      m.speed = 0;
      m.turnTo(j.yaw, dt, 3);
      let act = JOB_ACTION[j.job] || '';
      // The staff put their work down now and then for the thing in their hand (the tube held
      // up to the light, notes on the tablet), then go back to it.
      if (this.staff && m.tool && j.job !== 'chat' && j.job !== 'drink') {
        m._altT -= dt;
        if (m._altT <= 0) {
          m._alt = !m._alt;
          m._altT = m._alt ? m.rng.range(4, 9) : m.rng.range(8, 20);
        }
        if (m._alt) act = TOOL_ACTION[m.tool];
      }
      if (m.action !== act) {
        m.action = act;
        m.actionT = 0;
      }
      m.actionT += dt;
      if (act === 'type' || act === 'desk') {
        m._keyT -= dt;
        if (m._keyT <= 0) {
          m._keyT = m.rng.range(0.6, 1.8);
          this.hooks.sound('keys', m);
        }
      }
      if (m._lookHold <= 0) {
        const lookout = j.job === 'guard' || j.job === 'watch';
        m.lookYaw = j.yaw + (lookout ? Math.sin(m._sweep * 0.5 + m.index) * 0.8 : Math.sin(m._sweep * 0.3 + m.index) * 0.12);
        m.lookPitch = j.job === 'reach' ? 0.35 : j.job === 'type' || j.job === 'repair' || j.job === 'lab' ? -0.25 : 0;
      }
    }
    // Someone who isn't one of them, close: they look up from what they're doing.
    if (this._noticeCool <= 0) {
      for (const m of this.members) {
        if (!m.alive || m.carry) continue;
        const d = Math.hypot(p.x - m.pos.x, p.z - m.pos.z);
        if (d > H.noticePlayer || !this.grid.lineOfSight(m.pos.x, m.pos.z, p.x, p.z)) continue;
        if (this.staff && d < 2.6 && m._talkCool <= 0) {
          m._talkT = this.rng.range(2.5, 4.5);
          m._talkCool = this.rng.range(18, 30);
          if (m.hasKey && this.hooks.keyTalk) this.hooks.keyTalk(m);
        } else {
          m.lookAt(p.x, p.z, this.rng.range(2, 4), d < 4 ? -0.1 : 0);
        }
        this._noticeCool = this.rng.range(6, 12);
        this.hooks.sound('chatter', m);
        break;
      }
    }
  }

  /** Crates from one stack to the other: kneel, lift, walk it over, kneel, set it down, back. */
  _carry(m, dt) {
    const a = m.job;
    const b = m.job.to;
    switch (m.carryLeg) {
      case 0:
      case 2: {
        const at = m.carryLeg === 0 ? a : b;
        if (!this._goToStill(m, at, dt)) return;
        if (m.action !== 'inspect') {
          m.action = 'inspect';
          m.actionT = 0;
        }
        m.actionT += dt;
        if (m.actionT > 1.6) {
          m.carry = m.carryLeg === 0;
          m.action = '';
          m.actionT = 0;
          m.carryLeg++;
        }
        return;
      }
      case 1:
        m.action = '';
        if (this._goTo(m, b.x, b.z, dt, H.walkSpeed * 0.85)) {
          m.hasTarget = false;
          m.carryLeg = 2;
        }
        return;
      default:
        m.action = '';
        if (this._goTo(m, a.x, a.z, dt, H.walkSpeed)) {
          m.hasTarget = false;
          m.carryLeg = 0;
        }
    }
  }

  /**
   * Staff: after a while at one station, off to another nobody's at (the old one is free for
   * someone else). Not while talking, carrying or on the rounds.
   */
  _shiftStation(m, dt) {
    const j = m.job;
    if (!this.spare.length || j.job === 'chat' || j.job === 'rounds' || j.job === 'carry') return;
    m._shift -= dt;
    if (m._shift > 0) return;
    m._shift = m.rng.range(45, 130);
    const k = Math.floor(m.rng.next() * this.spare.length);
    const next = this.spare[k];
    this.spare[k] = j;
    m.job = next;
    m.action = '';
    m.hasTarget = false;
  }

  /** Walking the rounds: from one check to the next, a few notes on the clipboard at each. */
  _rounds(m, dt) {
    const route = m.job.route;
    if (!route || !route.length) return;
    const at = route[m.leg % route.length];
    if (!this._goToStill(m, at, dt)) {
      m.action = '';
      return;
    }
    const act = this.staff && m.tool ? TOOL_ACTION[m.tool] : 'clipboard';
    if (m.action !== act) {
      m.action = act;
      m.actionT = 0;
      m._stay = m.rng.range(3, 6.5);
      m._actSound = m.rng.range(0.5, 1.5);
    }
    m.actionT += dt;
    this._actionEffects(m, dt);
    if (m.actionT > m._stay) {
      m.action = '';
      m.leg++;
    }
  }

  /** At a spot and facing its way; true once there. */
  _goToStill(m, at, dt) {
    if (Math.hypot(m.pos.x - at.x, m.pos.z - at.z) > 0.5) {
      this._goTo(m, at.x, at.z, dt, H.walkSpeed);
      return false;
    }
    m.hasTarget = false;
    m.speed = 0;
    m.turnTo(at.yaw, dt, 3);
    m.lookYaw = at.yaw;
    m.lookPitch = -0.3;
    return true;
  }

  /**
   * The other half of the base is shouting (the guards, or the scientists): they stop what
   * they're doing and take cover too, the armed ones going to it.
   * @param {Threat} t
   */
  alarm(t) {
    if (this.state !== HZ.WORK && this.state !== HZ.RECOVER) return false;
    this._contact(t);
    this.hooks.log(`${this.label}: the alarm's up`);
    return true;
  }

  _crewAlert(dt) {
    for (const m of this.members) {
      if (!m.alive) continue;
      m.speed = 0;
      m.lookAt(this.threatX, this.threatZ, 0.3, 0.05);
      m.turnTo(m.lookYaw, dt, 3);
    }
    if (this.stateTime >= this._alertFor || this._nearestTo(this.threatX, this.threatZ) < 4) {
      this._setState(HZ.DEFEND);
      for (const m of this.members) {
        if (!m.alive || !m.armed) continue;
        m.swingCool = m.rng.range(0, 0.4);
        m.slotA = Math.atan2(m.pos.z - this.threatZ, m.pos.x - this.threatX);
      }
      this.hooks.sound('shout', this.lead);
      this.hooks.noise(this.lead.pos.x, this.lead.pos.z, H.noiseShout);
      this.hooks.log(`${this.label}: take cover`);
    }
  }

  _defend(dt) {
    const t = this.threat;
    if ((!t && this.threatId !== -2) || this.unseen > 5) {
      this.lastOutcome = t ? 'lost sight' : 'it\'s gone';
      this.hooks.sound('clear', this.lead);
      this.hooks.log(`${this.label}: ${this.lastOutcome}, back to work`);
      this._setState(HZ.RECOVER);
      return;
    }
    for (const m of this.members) {
      if (!m.alive) continue;
      if (m.armed && t) {
        this._fightOrBolt(m, t, dt);
        continue;
      }
      m.swingT = -1;
      if (this.threatKind === 'strider' && t) {
        // A Strider hunts by sound: the unarmed go down and keep still where they are, and only
        // creep off if it comes right up to them.
        const dx = m.pos.x - t.x;
        const dz = m.pos.z - t.z;
        const d = Math.hypot(dx, dz) || 1;
        if (d < 3.2) {
          m.action = '';
          this._goTo(m, m.pos.x + (dx / d) * 3, m.pos.z + (dz / d) * 3, dt, H.walkSpeed * 0.8);
        } else {
          m.speed = 0;
          m.hasTarget = false;
          if (m.action !== 'hide') {
            m.action = 'hide';
            m.actionT = 0;
          }
          m.lookAt(t.x, t.z, 0.3, -0.05);
          m.turnTo(m.lookYaw, dt, 2);
        }
        continue;
      }
      // Anything else: they get out of the way, to the door out, and wait there watching.
      m.action = '';
      const sx = this.shelter.x + ((m.index % 3) - 1) * 1.1;
      const sz = this.shelter.z - Math.floor((m.index % 6) / 3) * 0.9;
      if (Math.hypot(m.pos.x - sx, m.pos.z - sz) > 0.8) {
        this._goTo(m, sx, sz, dt, H.runSpeed);
      } else {
        m.speed = 0;
        m.hasTarget = false;
        if (t) m.lookAt(t.x, t.z, 0.3);
      }
    }
  }

  _recover(dt) {
    let home = true;
    for (const m of this.members) {
      if (!m.alive) continue;
      m.swingT = -1;
      const j = m.job;
      if (!this._goTo(m, j.x, j.z, dt, H.walkSpeed)) home = false;
      else {
        m.hasTarget = false;
        m.speed = 0;
      }
    }
    if (home || this.stateTime > 25) {
      this.threatId = -1;
      this.threatKind = '';
      this._setState(HZ.WORK);
    }
  }

  onDeath(m, by, fromX, fromZ) {
    this._witness(m);
    this.log('down', m.name);
    this.losses++;
    if (!this.aliveCount) {
      this.lastOutcome = 'wiped';
      this.hooks.log(`${this.label}: all dead`);
      return;
    }
    const other = this.members.find((o) => o.alive);
    if (other) this.hooks.sound('down', other);
    if (m.leader) this._promote();
    if (this.state === HZ.WORK || this.state === HZ.RECOVER) {
      // Nobody saw it coming: now they know.
      this.threatKind = by;
      this.threatId = -2;
      this.threatX = fromX;
      this.threatZ = fromZ;
      this.unseen = 0;
      this._setState(HZ.DEFEND);
      this.hooks.sound('panic', other || m);
    }
  }
}
