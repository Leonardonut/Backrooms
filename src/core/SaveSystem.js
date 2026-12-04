import { CONFIG } from '../config.js';

const SETTINGS_KEY = 'level0.settings.v1';
const RECORDS_KEY = 'level0.records.v1';

/**
 * @typedef {typeof CONFIG.settingsDefaults & { bindings?: Record<string, string[]>, lastSeed?: string }} Settings
 * @typedef {{ bestEscape: number|null, longestSurvival: number, runs: number, escapes: number }} Records
 */

/**
 * localStorage persistence. Every access is wrapped: private windows, disabled storage and
 * quota errors must never break the game, they just mean nothing is remembered.
 */
export class SaveSystem {
  /** @param {Storage|null} [storage] */
  constructor(storage) {
    /** @type {Storage|null} */
    this.storage = null;
    try {
      this.storage = storage !== undefined ? storage : globalThis.localStorage || null;
    } catch {
      this.storage = null;
    }
  }

  /** @param {string} key @returns {any} */
  _read(key) {
    try {
      const raw = this.storage ? this.storage.getItem(key) : null;
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  /** @param {string} key @param {any} value */
  _write(key, value) {
    try {
      if (this.storage) this.storage.setItem(key, JSON.stringify(value));
    } catch {
      // Quota or privacy mode: settings simply won't persist.
    }
  }

  /**
   * Settings merged over defaults, with type checks so a corrupted save can't inject NaN.
   * @returns {Settings}
   */
  loadSettings() {
    const d = CONFIG.settingsDefaults;
    const s = this._read(SETTINGS_KEY) || {};
    /** @type {any} */
    const out = { ...d };
    for (const k in d) {
      const def = /** @type {any} */ (d)[k];
      if (typeof s[k] === typeof def && (typeof def !== 'number' || Number.isFinite(s[k]))) out[k] = s[k];
    }
    out.fov = clamp(out.fov, 70, 100);
    out.sensitivity = clamp(out.sensitivity, 0.1, 4);
    for (const v of ['masterVolume', 'ambienceVolume', 'sfxVolume']) out[v] = clamp(out[v], 0, 1);
    if (!['auto', 'low', 'medium', 'high'].includes(out.quality)) out.quality = d.quality;
    if (s.bindings && typeof s.bindings === 'object') out.bindings = s.bindings;
    if (typeof s.lastSeed === 'string') out.lastSeed = s.lastSeed.slice(0, CONFIG.seed.maxLength);
    return out;
  }

  /** @param {Settings} settings */
  saveSettings(settings) {
    this._write(SETTINGS_KEY, settings);
  }

  /** @returns {Records} */
  loadRecords() {
    const r = this._read(RECORDS_KEY) || {};
    return {
      bestEscape: Number.isFinite(r.bestEscape) ? r.bestEscape : null,
      longestSurvival: Number.isFinite(r.longestSurvival) ? r.longestSurvival : 0,
      runs: Number.isFinite(r.runs) ? r.runs : 0,
      escapes: Number.isFinite(r.escapes) ? r.escapes : 0,
    };
  }

  /**
   * Record a finished run and report which personal bests it beat.
   * @param {{ won: boolean, time: number }} run
   * @returns {{ records: Records, newBestEscape: boolean, newLongestSurvival: boolean }}
   */
  recordRun(run) {
    const records = this.loadRecords();
    records.runs += 1;
    if (run.won && run.ending === 'outside') records.outside = (records.outside || 0) + 1;
    let newBestEscape = false;
    let newLongestSurvival = false;
    if (run.won) {
      records.escapes += 1;
      if (records.bestEscape === null || run.time < records.bestEscape) {
        records.bestEscape = run.time;
        newBestEscape = true;
      }
    }
    if (run.time > records.longestSurvival) {
      records.longestSurvival = run.time;
      newLongestSurvival = true;
    }
    this._write(RECORDS_KEY, records);
    return { records, newBestEscape, newLongestSurvival };
  }
}

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
