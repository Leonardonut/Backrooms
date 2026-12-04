import { CONFIG } from '../config.js';

/**
 * Sprint stamina. Running dry locks sprinting until stamina recovers past a threshold,
 * which is what makes a chase at 5.0 m/s (vs 5.2 m/s sprint) a resource decision.
 */
export class Stamina {
  constructor() {
    this.max = CONFIG.stamina.max;
    this.value = this.max;
    this._sinceSprint = 99;
    /** True after hitting zero until `recoverThreshold` is reached. */
    this.exhausted = false;
    /** Admin mode: never drains (survives restarts; toggled by the game). */
    this.infinite = false;
  }

  reset() {
    this.value = this.max;
    this._sinceSprint = 99;
    this.exhausted = false;
  }

  /** @returns {boolean} */
  canSprint() {
    return !this.exhausted && this.value > 0;
  }

  /** @returns {number} 0..1 */
  get fraction() {
    return this.value / this.max;
  }

  /** @returns {boolean} below the heavy-breathing threshold */
  get low() {
    return this.value < CONFIG.stamina.lowThreshold;
  }

  /**
   * @param {number} dt
   * @param {boolean} sprinting whether the player actually sprinted this step
   */
  update(dt, sprinting) {
    const c = CONFIG.stamina;
    if (this.infinite) {
      this.value = this.max;
      this.exhausted = false;
      this._sinceSprint = sprinting ? 0 : this._sinceSprint + dt;
      return;
    }
    if (sprinting) {
      this.value = Math.max(0, this.value - c.drainPerSecond * dt);
      this._sinceSprint = 0;
      if (this.value <= 0) this.exhausted = true;
    } else {
      this._sinceSprint += dt;
      if (this._sinceSprint >= c.regenDelay) this.value = Math.min(this.max, this.value + c.regenPerSecond * dt);
    }
    if (this.exhausted && this.value >= c.recoverThreshold) this.exhausted = false;
  }
}
