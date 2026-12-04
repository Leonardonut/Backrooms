import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';

const H = CONFIG.hallucinations;
const DEG = Math.PI / 180;
const _pos = { x: 0, y: 0, z: 0 };
const _to = new THREE.Vector3();
const _fwd = new THREE.Vector3();

/**
 * What low sanity does to you, band by band:
 *  - band 1 (< 60): distant footsteps that aren't there; the wallpaper starts, faintly, to breathe
 *  - band 2 (< 35): whispers panned hard to one side; the breathing gets obvious
 *  - band 3 (< 15): the Tall One standing at the far end of the hall, at the edge of your vision.
 *    Look straight at it (or walk up) and it's gone.
 *
 * The silhouette is a lookalike provided by the entity module (`setSilhouette`).
 */
export class Hallucinations {
  /**
   * @param {{
   *   bus: import('../core/EventBus.js').EventBus,
   *   world: import('../world/World.js').World,
   *   synth: import('../audio/Synth.js').Synth,
   * }} deps
   */
  constructor(deps) {
    this.world = deps.world;
    this.synth = deps.synth;
    this.rng = new Rng(0x4a11c);
    this.band = 0;
    this.breath = 0;
    this._stepsTimer = this._roll(H.footstepsInterval);
    this._whisperTimer = this._roll(H.whisperInterval);
    this._silTimer = this._roll(H.silhouetteInterval);
    this._stepsLeft = 0;
    this._stepGap = 0;
    this._stepX = 0;
    this._stepZ = 0;
    /** @type {{ show: (x: number, y: number, z: number, yaw: number) => void, hide: () => void } | null} */
    this.silhouette = null;
    this.silVisible = false;
    this._silAge = 0;
    this._silX = 0;
    this._silZ = 0;
    this._silY = 0;
    /** Suppressed while the real entity is close (never confuse fair warnings). */
    this.suppressed = false;
    deps.bus.on('sanity:band', (e) => { this.band = e.band; });
  }

  /** @param {{ show: Function, hide: Function }} s */
  setSilhouette(s) {
    this.silhouette = /** @type {any} */ (s);
  }

  reset() {
    this.band = 0;
    this.breath = 0;
    this._stepsLeft = 0;
    this._hideSilhouette();
  }

  _roll(r) {
    return this.rng.range(r[0], r[1]);
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} player feet (scene-local)
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} yaw
   */
  update(dt, player, camera, yaw) {
    const target = H.breath[this.band];
    this.breath += (target - this.breath) * Math.min(1, dt * 0.5);

    // Fake footsteps: a short limping sequence from somewhere behind you.
    if (this._stepsLeft > 0) {
      this._stepGap -= dt;
      if (this._stepGap <= 0) {
        this._stepsLeft--;
        this._stepGap = this._stepsLeft % 2 ? 0.95 : 0.95 * CONFIG.entity.limpRatio;
        _pos.x = player.x + this._stepX;
        _pos.y = player.y;
        _pos.z = player.z + this._stepZ;
        this.synth.entityStep(_pos, Math.hypot(this._stepX, this._stepZ), this._stepsLeft % 2 === 0);
      }
    }
    if (this.band >= 1 && !this.suppressed) {
      this._stepsTimer -= dt;
      if (this._stepsTimer <= 0) {
        this._stepsTimer = this._roll(H.footstepsInterval) / this.band;
        const a = yaw + Math.PI + this.rng.range(-1.2, 1.2);
        const d = this.rng.range(H.footstepsDistance[0], H.footstepsDistance[1]);
        this._stepX = -Math.sin(a) * d;
        this._stepZ = -Math.cos(a) * d;
        this._stepsLeft = 3 + this.rng.int(0, 3);
        this._stepGap = 0;
      }
    }
    if (this.band >= 2 && !this.suppressed) {
      this._whisperTimer -= dt;
      if (this._whisperTimer <= 0) {
        this._whisperTimer = this._roll(H.whisperInterval);
        this.synth.whisper(this.rng.chance(0.5) ? -0.92 : 0.92);
      }
    }
    if (this.band >= 3 && !this.suppressed && !this.silVisible) {
      this._silTimer -= dt;
      if (this._silTimer <= 0) {
        this._silTimer = this._roll(H.silhouetteInterval);
        this._tryShowSilhouette(player, yaw);
      }
    }
    if (this.silVisible) this._updateSilhouette(dt, player, camera);
  }

  /** Place the lookalike at the end of a sight line, just off the centre of view. */
  _tryShowSilhouette(player, yaw) {
    if (!this.silhouette) return;
    const g = this.world.grid;
    for (let attempt = 0; attempt < 6; attempt++) {
      const off = (this.rng.chance(0.5) ? 1 : -1) * this.rng.range(12, 22) * DEG;
      const a = yaw + off;
      const dx = -Math.sin(a);
      const dz = -Math.cos(a);
      const d = g.raycast(player.x, player.z, dx, dz, H.silhouetteMaxDistance + 2, true, true);
      if (d < H.silhouetteMinDistance + 1.5) continue;
      const dist = Math.min(d - 1.2, H.silhouetteMaxDistance);
      this._silX = player.x + dx * dist;
      this._silZ = player.z + dz * dist;
      this._silY = g.floorAt(this._silX, this._silZ);
      this.silhouette.show(this._silX, this._silY, this._silZ, Math.atan2(player.x - this._silX, player.z - this._silZ));
      this.silVisible = true;
      this._silAge = 0;
      return;
    }
  }

  _updateSilhouette(dt, player, camera) {
    this._silAge += dt;
    _to.set(this._silX - camera.position.x, this._silY + 1.6 - camera.position.y, this._silZ - camera.position.z);
    const dist = Math.hypot(_to.x, _to.z);
    camera.getWorldDirection(_fwd);
    const cos = _to.normalize().dot(_fwd);
    if (cos > Math.cos(H.silhouetteVanishDeg * DEG) || dist < H.silhouetteVanishDistance || this._silAge > H.silhouetteMaxSeconds) {
      this._hideSilhouette();
    }
  }

  _hideSilhouette() {
    if (this.silhouette && this.silVisible) this.silhouette.hide();
    this.silVisible = false;
  }
}
