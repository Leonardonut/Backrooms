import { CONFIG } from '../config.js';

const P = CONFIG.perception;
const HALF_FOV = ((P.fovDegrees / 2) * Math.PI) / 180;
const MEM = 16;

/**
 * What the Tall One notices.
 *
 * Sight: a 110° cone out to 25 m, confirmed with a line-of-sight ray through the wall grid.
 * In darkness with the flashlight off, sight drops to 8 m; a flashlight beam on the entity
 * doubles how visible the player is (range and how fast it registers). Seeing builds an
 * awareness meter, so a half-second glimpse at the edge of the cone isn't an instant chase.
 *
 * Hearing: every `noise` event (footsteps, the flashlight click) is remembered for a few
 * seconds; noises heard through walls count at a reduced radius.
 */
export class Perception {
  /**
   * @param {import('../world/WorldGrid.js').WorldGrid} grid
   * @param {import('../core/EventBus.js').EventBus} bus
   */
  constructor(grid, bus) {
    this.grid = grid;
    // Ring buffer of raw noise events (scene-local positions).
    this.nx = new Float32Array(MEM);
    this.nz = new Float32Array(MEM);
    this.nr = new Float32Array(MEM);
    this.nt = new Float32Array(MEM);
    this.nHead = 0;
    this.time = 0;
    this.awareness = 0;
    this.seesPlayer = false;
    this.distance = Infinity;
    /** Loudest recent noise heard by the entity. */
    this.heard = { active: false, x: 0, z: 0, loudness: 0, time: -99 };
    bus.on('noise', (e) => this._onNoise(e));
    bus.on('origin:shift', (e) => {
      for (let i = 0; i < MEM; i++) { this.nx[i] += e.dx; this.nz[i] += e.dz; }
      this.heard.x += e.dx;
      this.heard.z += e.dz;
    });
  }

  reset() {
    this.nr.fill(0);
    this.awareness = 0;
    this.seesPlayer = false;
    this.heard.active = false;
    this.heard.loudness = 0;
  }

  _onNoise(e) {
    const i = this.nHead;
    this.nHead = (i + 1) % MEM;
    this.nx[i] = e.x;
    this.nz[i] = e.z;
    this.nr[i] = e.radius;
    this.nt[i] = this.time;
  }

  /**
   * @param {number} dt
   * @param {{ x: number, z: number, yaw: number, eyeY: number }} self entity (scene-local, yaw facing)
   * @param {{ x: number, z: number, inDarkness: boolean, flashlightOn: boolean, beamOnEntity: boolean, god: boolean, hidden?: string }} player
   */
  update(dt, self, player) {
    this.time += dt;
    // --- Sight ------------------------------------------------------------------------------
    const dx = player.x - self.x;
    const dz = player.z - self.z;
    const dist = Math.hypot(dx, dz);
    this.distance = dist;
    let range = player.inDarkness && !player.flashlightOn ? P.darkSightRange : P.sightRange;
    let gain = P.awarenessGain;
    if (player.beamOnEntity) {
      range = Math.min(P.maxSightRange, range * P.flashlightVisibilityMultiplier);
      gain *= P.flashlightVisibilityMultiplier;
    }
    let inView = false;
    // Hiding: only right on top of you (never in a locker).
    if (player.hidden) range = player.hidden === 'in' ? 0 : Math.min(range, CONFIG.player.hiding.seenWithin);
    if (!player.god && dist <= range) {
      // Entity faces −Z at yaw 0 (same convention as the camera).
      const fx = -Math.sin(self.yaw);
      const fz = -Math.cos(self.yaw);
      const cos = (dx * fx + dz * fz) / Math.max(1e-4, dist);
      if (dist < 2.5 || cos >= Math.cos(HALF_FOV)) inView = this.grid.lineOfSight(self.x, self.z, player.x, player.z);
    }
    if (inView) {
      // Closer = registers faster.
      const closeness = 1 + Math.max(0, 1 - dist / range) * 2;
      this.awareness = Math.min(1.5, this.awareness + gain * closeness * dt);
    } else {
      this.awareness = Math.max(0, this.awareness - P.awarenessDecay * dt);
    }
    this.seesPlayer = inView && this.awareness >= 1;
    this.inView = inView;

    // --- Hearing ----------------------------------------------------------------------------
    const mem = CONFIG.entity.noiseMemorySeconds;
    let best = this.heard.active && this.time - this.heard.time < mem ? this.heard.loudness * (1 - (this.time - this.heard.time) / mem) : 0;
    for (let i = 0; i < MEM; i++) {
      const r = this.nr[i];
      if (r <= 0) continue;
      if (this.time - this.nt[i] > 0.5) continue;
      const d = Math.hypot(this.nx[i] - self.x, this.nz[i] - self.z);
      let radius = r * P.hearingScale;
      if (d > radius) continue;
      if (!this.grid.lineOfSight(self.x, self.z, this.nx[i], this.nz[i])) radius *= P.occludedHearing;
      if (d > radius) continue;
      const loud = 1 - d / radius;
      if (loud > best) {
        best = loud;
        this.heard.active = true;
        this.heard.x = this.nx[i];
        this.heard.z = this.nz[i];
        this.heard.loudness = loud;
        this.heard.time = this.time;
      }
      this.nr[i] = 0;
    }
    if (this.heard.active && this.time - this.heard.time > mem) this.heard.active = false;
  }

  /** Consume the current heard noise (the brain acted on it). */
  consumeHeard() {
    this.heard.active = false;
  }
}
