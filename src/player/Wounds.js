import { CONFIG } from '../config.js';

const W = CONFIG.player.wounds;

/**
 * Being hurt by people (the monsters just kill you): a gunshot or a blow from a hazmat who's
 * turned on you, or one who's lost their mind. The first one knocks you about, the edges go red,
 * you bleed and slow down; the next one is the end. There is no health bar: the screen is it.
 */
export class Wounds {
  /** @param {{ bus: import('../core/EventBus.js').EventBus }} deps */
  constructor(deps) {
    this.bus = deps.bus;
    this.reset();
  }

  reset() {
    this.hits = 0;
    /** The red flash of a fresh wound (1 → 0). */
    this.flash = 0;
    this.time = 0;
    this._drip = 0;
  }

  /** Hurt: slower, and it shows. */
  get hurt() {
    return this.hits > 0;
  }

  /** Walking speed while hurt. */
  get speedFactor() {
    return this.hits > 0 ? W.slow : 1;
  }

  /** How red the edges of the screen are (0..1). */
  get overlay() {
    const pulse = this.hits > 0 ? W.hurtOverlay * (0.75 + 0.25 * Math.sin(this.time * 2.4)) : 0;
    return Math.min(1, Math.max(this.flash, pulse));
  }

  /**
   * A hit landed. @returns {boolean} true if that was the one that killed you
   */
  hit() {
    this.hits++;
    this.flash = 1;
    return this.hits >= W.hitsToDie;
  }

  /** A bandage: one wound less, and the bleeding eases. */
  heal() {
    this.hits = Math.max(0, this.hits - 1);
    this.flash = 0;
  }

  /**
   * @param {number} dt
   * @returns {boolean} a drop of blood falls this step
   */
  update(dt) {
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 1.4);
    if (this.hits <= 0) return false;
    this._drip -= dt;
    if (this._drip > 0) return false;
    this._drip = 0.35 + Math.random() * 0.9;
    return true;
  }
}
