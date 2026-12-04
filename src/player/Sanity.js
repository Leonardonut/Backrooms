import { CONFIG } from '../config.js';

const S = CONFIG.sanity;
const _band = { band: 0, previous: 0 };

/**
 * Sanity 0–100. Drains slowly in darkness (flashlight off), faster inside anomaly rooms, and
 * fast while the entity (or, less so, a Strider) is in view; recovers slowly under working lights. Crossing the
 * thresholds (60 / 35 / 15) moves between bands 0–3, which unlock progressively worse
 * hallucinations and post-processing.
 */
export class Sanity {
  /** @param {import('../core/EventBus.js').EventBus} bus */
  constructor(bus) {
    this.bus = bus;
    this.value = S.max;
    this.band = 0;
    /** Current drain/recover rate (for the debug overlay). */
    this.rate = 0;
  }

  reset() {
    this.value = S.max;
    this.band = 0;
    this.rate = 0;
  }

  /** A sudden shock (a voice that shouldn't be there, a wound): straight off. @param {number} n */
  shock(n) {
    this.value = Math.max(0, this.value - n);
  }

  /** @returns {number} 0..1 (1 = fully sane) */
  get fraction() {
    return this.value / S.max;
  }

  /**
   * @param {number} dt
   * @param {{ light: number, flashlight: boolean, anomaly: boolean, entityVisible: boolean, striderVisible: boolean, company?: boolean, corpse?: boolean, nest?: boolean, playDead?: boolean, god: boolean }} s
   */
  update(dt, s) {
    let rate = 0;
    const dark = s.light < S.darkThreshold && !s.flashlight;
    if (dark) rate -= S.drainDark;
    if (s.anomaly) rate -= S.drainAnomaly;
    if (s.entityVisible) rate -= S.drainEntityVisible;
    else if (s.striderVisible) rate -= S.drainStriderVisible;
    if (s.corpse) rate -= S.drainCorpse;
    if (s.nest) rate -= S.drainNest;
    if (s.playDead) rate -= S.drainPlayDead;
    if (rate === 0 && s.light >= S.litThreshold) rate = S.recoverLit;
    // Other people in sight: it's easier to hold together (not while something's watching).
    if (s.company && !s.entityVisible && !s.striderVisible) rate += S.recoverCompany;
    if (s.god) rate = Math.max(0, rate);
    this.rate = rate;
    this.value = Math.max(0, Math.min(S.max, this.value + rate * dt));
    const t = S.thresholds;
    const band = this.value < t[2] ? 3 : this.value < t[1] ? 2 : this.value < t[0] ? 1 : 0;
    if (band !== this.band) {
      _band.previous = this.band;
      _band.band = band;
      this.band = band;
      this.bus.emit('sanity:band', _band);
    }
  }
}
