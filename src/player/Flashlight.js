import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';

const F = CONFIG.flashlight;
const _fwd = new THREE.Vector3();
const _off = new THREE.Vector3();
const _noise = { x: 0, y: 0, z: 0, radius: 0, source: 'flashlight' };

/**
 * Handheld flashlight: a SpotLight that trails the camera slightly (it's held, not bolted to
 * your face), drains its battery while on, and sputters below 15 %.
 *
 * On the High tier it casts shadows and uses a projected cookie (hot centre, faint rings, the
 * imperfect reflector of a cheap torch); the cookie needs the shadow map, so lower tiers get a
 * plain cone.
 */
export class Flashlight {
  /**
   * @param {{ scene: THREE.Scene, bus: import('../core/EventBus.js').EventBus }} deps
   */
  constructor(deps) {
    this.bus = deps.bus;
    this.light = new THREE.SpotLight(new THREE.Color(...F.color), 0, F.distance, (F.angleDeg * Math.PI) / 180, F.penumbra, F.decay);
    this.light.name = 'flashlight';
    this.target = new THREE.Object3D();
    this.light.target = this.target;
    deps.scene.add(this.light, this.target);
    this.light.shadow.mapSize.set(F.shadowMapSize, F.shadowMapSize);
    this.light.shadow.camera.near = 0.1;
    this.light.shadow.camera.far = F.distance;
    this.light.shadow.bias = -0.0008;
    this.light.shadow.normalBias = 0.02;
    this.cookie = createCookie();
    this.on = false;
    /** 0..1 */
    this.battery = 1;
    this.dir = new THREE.Vector3(0, 0, -1);
    this.rng = new Rng(0xf1a5);
    this._sputter = 1;
    this._sputterTimer = 0;
    this.level = 0;
    this.shadows = false;
  }

  reset() {
    this.on = false;
    this.battery = 1;
    this.level = 0;
    this.light.intensity = 0;
  }

  /** @param {boolean} enabled High tier: shadows + cookie */
  setShadows(enabled) {
    this.shadows = enabled;
    this.light.castShadow = enabled;
    this.light.map = enabled ? this.cookie : null;
  }

  /**
   * Toggle with a click (a small noise the entity can hear).
   * @param {THREE.Vector3} pos player position (for the noise event)
   */
  toggle(pos) {
    if (!this.on && this.battery <= 0) {
      this.bus.emit('flashlight:empty', null);
      return;
    }
    this.on = !this.on;
    this.bus.emit('flashlight:toggle', this.on);
    _noise.x = pos.x;
    _noise.y = pos.y;
    _noise.z = pos.z;
    _noise.radius = F.toggleNoiseRadius;
    this.bus.emit('noise', _noise);
  }

  /** @param {number} fraction 0..1 of a full battery */
  addBattery(fraction) {
    this.battery = Math.min(1, this.battery + fraction);
  }

  /** Fixed-step: battery drain and sputter state. @param {number} dt */
  update(dt) {
    if (this.on) {
      this.battery = Math.max(0, this.battery - (F.drainPerSecond / 100) * dt);
      if (this.battery <= 0) {
        this.on = false;
        this.bus.emit('flashlight:dead', null);
      }
    }
    // Below the threshold the beam cuts out in short, irregular stutters.
    if (this.on && this.battery < F.sputterBelow) {
      this._sputterTimer -= dt;
      if (this._sputterTimer <= 0) {
        const bad = 1 - this.battery / F.sputterBelow;
        if (this.rng.chance(0.25 + bad * 0.5)) {
          this._sputter = this.rng.range(0.02, 0.35);
          this._sputterTimer = this.rng.range(0.04, 0.18);
        } else {
          this._sputter = 1;
          this._sputterTimer = this.rng.range(0.15, 1.2 - bad * 0.9);
        }
      }
    } else {
      this._sputter = 1;
    }
    let target = 0;
    if (this.on) {
      const dim = this.battery < F.sputterBelow ? 0.35 + 0.65 * (this.battery / F.sputterBelow) : 1;
      target = dim * this._sputter;
    }
    this.level = target;
  }

  /**
   * Render-time placement: follow the camera with a little sway lag.
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} dt frame time
   * @param {THREE.Vector3 | null} [from] held somewhere other than at the camera (third person)
   */
  place(camera, dt, from = null) {
    camera.getWorldDirection(_fwd);
    const k = 1 - Math.exp(-F.swayResponse * dt);
    this.dir.lerp(_fwd, k).normalize();
    if (from) {
      this.light.position.copy(from);
    } else {
      _off.set(F.offset[0], F.offset[1], -F.offset[2]).applyQuaternion(camera.quaternion);
      this.light.position.copy(camera.position).add(_off);
    }
    this.target.position.copy(this.light.position).addScaledVector(this.dir, 10);
    // Never toggle .visible: that changes the scene's light count and recompiles every shader.
    this.light.intensity = F.intensity * this.level;
  }

  /**
   * Is a scene-local point inside the lit cone (ignoring walls)?
   * @param {THREE.Vector3} p
   * @returns {boolean}
   */
  illuminates(p) {
    if (this.level <= 0.05) return false;
    _off.copy(p).sub(this.light.position);
    const d = _off.length();
    if (d > F.distance) return false;
    return _off.dot(this.dir) / Math.max(1e-4, d) > Math.cos(((F.angleDeg + 4) * Math.PI) / 180);
  }
}

/** Projected cookie: bright core, soft falloff, faint concentric reflector rings. */
function createCookie() {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      let v = Math.max(0, 1 - r);
      v = 0.35 * v + 0.65 * Math.exp(-r * r * 9);
      v *= 1 + 0.12 * Math.sin(r * 38) * (1 - r);
      if (r > 0.55 && r < 0.62) v *= 1.15;
      const i = (y * S + x) * 4;
      const c = Math.max(0, Math.min(255, v * 255));
      img.data[i] = c;
      img.data[i + 1] = c * 0.97;
      img.data[i + 2] = c * 0.9;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
