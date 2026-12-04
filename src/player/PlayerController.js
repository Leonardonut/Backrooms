import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { TILE_FLAG } from '../world/ChunkData.js';

const DEG = Math.PI / 180;
const _mouse = { x: 0, y: 0 };

/** Reused event payloads: handlers must copy what they need (see EventBus). */
const _footstep = { x: 0, y: 0, z: 0, gait: 'walk', left: false };
const _noise = { x: 0, y: 0, z: 0, radius: 0, source: 'player' };

/**
 * First-person movement: acceleration-smoothed walking, sprint and crouch, head-bob tied to
 * the stride, strafe roll, stair smoothing and footstep/noise events.
 *
 * Position is the feet position in scene-local coordinates (see FloatingOrigin). The camera is
 * placed at render time by interpolating between the previous and current fixed steps.
 */
export class PlayerController {
  /**
   * @param {{
   *   camera: THREE.PerspectiveCamera,
   *   input: import('../core/Input.js').Input,
   *   bus: import('../core/EventBus.js').EventBus,
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   stamina: import('./Stamina.js').Stamina,
   * }} deps
   */
  constructor(deps) {
    this.camera = deps.camera;
    this.input = deps.input;
    this.bus = deps.bus;
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.stamina = deps.stamina;

    this.position = new THREE.Vector3();
    this.prevPosition = new THREE.Vector3();
    this.velocity = new THREE.Vector2();
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.eyeY = CONFIG.player.eyeHeight;
    this.prevEyeY = this.eyeY;
    this.crouchT = 0;
    this.bobPhase = 0;
    this.bobAmount = 0;
    this.sprinting = false;
    this.crouching = false;
    this.moving = false;
    /** A crawlspace is right here: crouching is forced. */
    this.lowCeiling = false;
    this.noclip = false;
    /** Scales walk/sprint/crouch speed (admin mode sets it; 1 otherwise). */
    this.speedMultiplier = 1;
    /** Wounded: slower (see Wounds). */
    this.hurtSlow = 1;
    /**
     * Hiding (see Hiding): held in place, eyes at a height, looking only within reach of a
     * direction. @type {{ x: number, z: number, eye: number, yaw: number, range: number, pitch: number[], roll: number } | null}
     */
    this.anchor = null;
    this.distanceWalked = 0;
    this.speed = 0;
    this.fov = CONFIG.settingsDefaults.fov;
    this._fovCurrent = this.fov;
    this._stepCount = 0;
    this._pulseT = 0;

    /** Settings mirror (sensitivity, invertY, headBob, fov). */
    this.sensitivity = 1;
    this.invertY = false;
    this.headBob = true;
    /** When false the controller ignores input (menus, jumpscare, note reader). */
    this.enabled = true;
    /** Extra look offset applied by the jumpscare snap. */
    this.lookOverride = null;
    this.shake = 0;
    this._shakeT = 0;
  }

  /**
   * Put the player on a spawn point (scene-local), facing yaw.
   * @param {number} x @param {number} z @param {number} yaw
   */
  spawn(x, z, yaw) {
    this.position.set(x, this.grid.floorAt(x, z), z);
    this.prevPosition.copy(this.position);
    this.velocity.set(0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.crouchT = 0;
    this.eyeY = this.position.y + CONFIG.player.eyeHeight;
    this.prevEyeY = this.eyeY;
    this.bobPhase = 0;
    this.distanceWalked = 0;
    this.shake = 0;
    this.lookOverride = null;
    this.anchor = null;
    this.hurtSlow = 1;
  }

  /** @param {{ sensitivity: number, invertY: boolean, headBob: boolean, fov: number }} s */
  applySettings(s) {
    this.sensitivity = s.sensitivity;
    this.invertY = s.invertY;
    this.headBob = s.headBob;
    this.fov = s.fov;
  }

  /**
   * Instantly move by an offset (floating-origin shift or a seamless teleport) without
   * interpolating across the jump.
   * @param {number} dx @param {number} dz
   */
  translate(dx, dz) {
    this.position.x += dx;
    this.position.z += dz;
    this.prevPosition.x += dx;
    this.prevPosition.z += dz;
  }

  /**
   * Seamless teleport to a new position with the heading (and momentum) rotated by `yawDelta`.
   * No interpolation across the jump.
   * @param {number} x @param {number} z scene-local
   * @param {number} yawDelta radians
   */
  teleport(x, z, yawDelta) {
    const dy = this.eyeY - this.position.y;
    this.position.set(x, this.grid.floorAt(x, z), z);
    this.prevPosition.copy(this.position);
    this.eyeY = this.position.y + dy;
    this.prevEyeY = this.eyeY;
    this.yaw += yawDelta;
    const c = Math.cos(yawDelta);
    const s = Math.sin(yawDelta);
    const vx = this.velocity.x;
    const vz = this.velocity.y;
    this.velocity.set(vx * c + vz * s, -vx * s + vz * c);
  }

  /** @param {number} dt */
  update(dt) {
    const P = CONFIG.player;
    this.prevPosition.copy(this.position);
    this.prevEyeY = this.eyeY;
    const input = this.input;

    // --- Look -------------------------------------------------------------------------------
    input.consumeMouse(_mouse);
    if (this.enabled) {
      const k = P.mouseBaseSensitivity * this.sensitivity;
      this.yaw -= _mouse.x * k;
      this.pitch -= _mouse.y * k * (this.invertY ? -1 : 1);
      const lim = P.pitchLimitDeg * DEG;
      if (this.pitch > lim) this.pitch = lim;
      if (this.pitch < -lim) this.pitch = -lim;
    }

    // --- Hiding: held where you are, looking out --------------------------------------------
    const A = this.anchor;
    if (A) {
      let dy = this.yaw - A.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      this.yaw = A.yaw + Math.max(-A.range, Math.min(A.range, dy));
      this.pitch = Math.max(A.pitch[0], Math.min(A.pitch[1], this.pitch));
      this.position.set(A.x, this.grid.floorAt(A.x, A.z), A.z);
      this.prevPosition.x = A.x;
      this.prevPosition.z = A.z;
      this.velocity.set(0, 0);
      this.speed = 0;
      this.moving = false;
      this.sprinting = false;
      this.crouching = true;
      this.stamina.update(dt, false);
      this.eyeY += (A.eye - this.eyeY) * (1 - Math.exp(-6 * dt));
      this.bobAmount += (0 - this.bobAmount) * Math.min(1, dt * 6);
      this.roll += (A.roll - this.roll) * Math.min(1, dt * 4);
      this._fovCurrent += (this.fov - this._fovCurrent) * Math.min(1, dt * 6);
      return;
    }

    // --- Wish direction ---------------------------------------------------------------------
    let fx = 0;
    let sx = 0;
    if (this.enabled) {
      if (input.isDown('forward')) fx += 1;
      if (input.isDown('back')) fx -= 1;
      if (input.isDown('right')) sx += 1;
      if (input.isDown('left')) sx -= 1;
    }
    const len = Math.hypot(fx, sx);
    if (len > 0) { fx /= len; sx /= len; }
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    // Camera looks down -Z at yaw 0.
    const wishX = -sinY * fx + cosY * sx;
    const wishZ = -cosY * fx - sinY * sx;

    // Under (or about to go under) a ceiling too low to stand, you crouch whether you meant to
    // or not; you can't stand up again until you're out.
    this.lowCeiling = this._lowCeilingNear(P.radius + 0.75);
    this.crouching = this.enabled && (input.isDown('crouch') || this.lowCeiling);
    const wantSprint = this.enabled && input.isDown('sprint') && fx > 0.1 && !this.crouching;
    const canSprint = wantSprint && this.stamina.canSprint();
    const target = (this.crouching ? P.crouchSpeed : canSprint ? P.sprintSpeed : P.walkSpeed) * this.speedMultiplier * this.hurtSlow;

    // --- Acceleration smoothing -------------------------------------------------------------
    const tvx = wishX * target * (len > 0 ? 1 : 0);
    const tvz = wishZ * target * (len > 0 ? 1 : 0);
    const rate = len > 0 ? P.acceleration : P.deceleration;
    const blend = 1 - Math.exp(-rate * dt / Math.max(1, target));
    this.velocity.x += (tvx - this.velocity.x) * blend;
    this.velocity.y += (tvz - this.velocity.y) * blend;
    if (len === 0 && this.velocity.lengthSq() < 1e-4) this.velocity.set(0, 0);

    // --- Move -------------------------------------------------------------------------------
    const beforeX = this.position.x;
    const beforeZ = this.position.z;
    if (this.noclip) {
      const fly = P.noclipSpeed * (input.isDown('sprint') ? P.noclipSprintMultiplier : 1);
      const cp = Math.cos(this.pitch);
      this.position.x += (-sinY * cp * fx + cosY * sx) * fly * dt;
      this.position.z += (-cosY * cp * fx - sinY * sx) * fly * dt;
      this.position.y += Math.sin(this.pitch) * fx * fly * dt;
    } else {
      this.collision.moveAndSlide(this.position, this.velocity.x * dt, this.velocity.y * dt, P.radius, this.crouchT < 0.8);
    }
    const movedX = this.position.x - beforeX;
    const movedZ = this.position.z - beforeZ;
    const moved = Math.hypot(movedX, movedZ);
    this.speed = moved / dt;
    this.moving = this.speed > 0.25;
    this.sprinting = canSprint && this.speed > P.walkSpeed * this.speedMultiplier * 0.8;
    this.stamina.update(dt, this.sprinting);
    if (!this.noclip) this.distanceWalked += moved;

    // --- Height: stairs + crouch ------------------------------------------------------------
    const crouchTarget = this.crouching ? 1 : 0;
    const cstep = dt / P.crouchSeconds;
    this.crouchT += Math.max(-cstep, Math.min(cstep, crouchTarget - this.crouchT));
    if (!this.noclip) {
      const floor = this.grid.floorAt(this.position.x, this.position.z);
      // Feet follow the ramp exactly; the eye is smoothed so stairs don't feel like a lift.
      this.position.y = floor;
    }
    const eyeTarget = this.position.y + P.eyeHeight + (P.crouchEyeHeight - P.eyeHeight) * easeInOut(this.crouchT);
    const smooth = 1 - Math.exp(-P.stepSmoothing * dt);
    this.eyeY += (eyeTarget - this.eyeY) * (this.noclip ? 1 : smooth);

    // --- Head bob + footsteps ---------------------------------------------------------------
    const stride = this.crouching ? P.strideCrouch : this.sprinting ? P.strideSprint : P.strideWalk;
    if (this.moving && !this.noclip) {
      const prev = this.bobPhase;
      this.bobPhase += moved / stride;
      // One footstep per half cycle (left, right).
      if (Math.floor(prev * 2) !== Math.floor(this.bobPhase * 2)) this._footstep();
      this.bobAmount += (1 - this.bobAmount) * Math.min(1, dt * 8);
    } else {
      this.bobAmount += (0 - this.bobAmount) * Math.min(1, dt * 6);
    }

    // --- Strafe roll ------------------------------------------------------------------------
    const lateral = this.velocity.x * cosY - this.velocity.y * sinY;
    const rollTarget = -(lateral / P.sprintSpeed) * P.strafeRollDeg * DEG;
    this.roll += (rollTarget - this.roll) * Math.min(1, dt * P.rollResponse);

    // --- FOV --------------------------------------------------------------------------------
    this._pulseT += dt;
    let fovTarget = this.fov + (this.sprinting ? P.fovSprintBoost : 0);
    if (this.stamina.low) {
      const k = 1 - this.stamina.value / CONFIG.stamina.lowThreshold;
      fovTarget += Math.sin(this._pulseT * Math.PI * 2 * CONFIG.stamina.fovPulseHz) * CONFIG.stamina.fovPulseDeg * k;
    }
    this._fovCurrent += (fovTarget - this._fovCurrent) * Math.min(1, dt * 6);

    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.5);
      this._shakeT += dt;
    }
  }

  /**
   * Is there a crawlspace within `r` metres of the player (box test over tiles)?
   * @param {number} r
   */
  _lowCeilingNear(r) {
    const g = this.grid;
    const x0 = g.tileX(this.position.x - r);
    const x1 = g.tileX(this.position.x + r);
    const z0 = g.tileZ(this.position.z - r);
    const z1 = g.tileZ(this.position.z + r);
    for (let tz = z0; tz <= z1; tz++) for (let tx = x0; tx <= x1; tx++) if (g.tileFlags(tx, tz) & TILE_FLAG.CRAWL) return true;
    return false;
  }

  _footstep() {
    const P = CONFIG.player;
    this._stepCount++;
    const gait = this.crouching ? 'crouch' : this.sprinting ? 'sprint' : 'walk';
    _footstep.x = this.position.x;
    _footstep.y = this.position.y;
    _footstep.z = this.position.z;
    _footstep.gait = gait;
    _footstep.left = (this._stepCount & 1) === 0;
    this.bus.emit('footstep', _footstep);
    _noise.x = this.position.x;
    _noise.y = this.position.y;
    _noise.z = this.position.z;
    _noise.radius = gait === 'crouch' ? P.noiseCrouch : gait === 'sprint' ? P.noiseSprint : P.noiseWalk;
    _noise.source = 'player';
    this.bus.emit('noise', _noise);
  }

  /**
   * Place the camera for this render frame.
   * @param {number} alpha interpolation factor between the last two fixed steps
   */
  applyCamera(alpha) {
    const P = CONFIG.player;
    const cam = this.camera;
    const x = this.prevPosition.x + (this.position.x - this.prevPosition.x) * alpha;
    const z = this.prevPosition.z + (this.position.z - this.prevPosition.z) * alpha;
    const eye = this.prevEyeY + (this.eyeY - this.prevEyeY) * alpha;

    let bobY = 0;
    let bobX = 0;
    if (this.headBob) {
      const amp = P.bobAmplitude * this.bobAmount * (this.sprinting ? P.bobSprintScale : 1) * (this.crouching ? 0.6 : 1);
      const ph = this.bobPhase * Math.PI * 2;
      // Two vertical dips per stride, one lateral sway.
      bobY = -Math.abs(Math.sin(ph)) * amp;
      bobX = Math.cos(ph) * amp * P.bobSwayScale;
    }
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    cam.position.set(x + cosY * bobX, eye + bobY, z - sinY * bobX);

    let shakeX = 0;
    let shakeY = 0;
    if (this.shake > 0) {
      const s = this.shake * this.shake;
      shakeX = (Math.sin(this._shakeT * 91.7) + Math.sin(this._shakeT * 57.3)) * 0.03 * s;
      shakeY = (Math.sin(this._shakeT * 73.1) + Math.sin(this._shakeT * 43.9)) * 0.03 * s;
    }
    if (this.lookOverride) {
      cam.rotation.set(this.lookOverride.pitch + shakeY, this.lookOverride.yaw + shakeX, shakeX * 0.5);
    } else {
      cam.rotation.set(this.pitch + shakeY, this.yaw + shakeX, this.roll + (this.headBob ? bobX * 0.35 : 0));
    }
    if (Math.abs(cam.fov - this._fovCurrent) > 0.01) {
      cam.fov = this._fovCurrent;
      cam.updateProjectionMatrix();
    }
  }

  /**
   * Unit forward vector on the ground plane.
   * @param {THREE.Vector3} out
   * @returns {THREE.Vector3}
   */
  forward(out) {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }
}

/** @param {number} t */
function easeInOut(t) {
  return t * t * (3 - 2 * t);
}
