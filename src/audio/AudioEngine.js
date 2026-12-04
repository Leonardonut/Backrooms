import { CONFIG } from '../config.js';
import { mulberry32 } from '../core/rng.js';

const A = CONFIG.audio;

/**
 * Web Audio graph:
 *
 *   ambience ─┐
 *   sfx ──────┼─→ master → compressor → destination
 *   entity ───┤        ↑
 *   ui ───────┤        │
 *   music ────┘   reverb (convolver, generated IR) ← sends from sfx / entity
 *
 * The context is created suspended-safe: nothing exists until `init()` runs inside the first
 * user gesture (the menu click), so browsers' autoplay policy never blocks the game. Until then
 * every sound call is a silent no-op.
 */
export class AudioEngine {
  /** @param {import('../core/EventBus.js').EventBus} bus */
  constructor(bus) {
    this.bus = bus;
    /** @type {AudioContext|null} */
    this.ctx = null;
    this.ready = false;
    /** @type {Record<string, GainNode>} */
    this.buses = {};
    this.volumes = { master: 0.8, ambience: 0.8, sfx: 0.9 };
    /** @type {AudioBuffer|null} */ this.white = null;
    /** @type {AudioBuffer|null} */ this.pink = null;
    /** @type {AudioBuffer|null} */ this.brown = null;
    /** @type {ConvolverNode|null} */ this.reverb = null;
    /** @type {GainNode|null} */ this.reverbIn = null;
    this.rand = mulberry32(0xa0d10);
    /** Hard mute used by the jumpscare cut. */
    this._muted = false;
  }

  /**
   * Create the context (must be called from a user gesture). Safe to call repeatedly.
   * @returns {boolean} whether audio is available
   */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    const Ctor = /** @type {any} */ (window).AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!Ctor) return false;
    try {
      this.ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      return false;
    }
    const ctx = /** @type {AudioContext} */ (this.ctx);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = A.compressor.threshold;
    comp.knee.value = A.compressor.knee;
    comp.ratio.value = A.compressor.ratio;
    comp.attack.value = A.compressor.attack;
    comp.release.value = A.compressor.release;
    comp.connect(ctx.destination);
    const master = ctx.createGain();
    master.connect(comp);
    this.buses.master = master;
    for (const name of ['ambience', 'sfx', 'entity', 'ui', 'music']) {
      const g = ctx.createGain();
      g.connect(master);
      this.buses[name] = g;
    }
    this.white = this._noise(2, 'white');
    this.pink = this._noise(2, 'pink');
    this.brown = this._noise(3, 'brown');
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(A.reverbSeconds, A.reverbDecay);
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = 1;
    this.reverbIn.connect(this.reverb);
    this.reverb.connect(master);
    this.applyVolumes();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    this.ready = true;
    this.bus.emit('audio:ready', null);
    return true;
  }

  /** @returns {number} */
  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /**
   * @param {{ masterVolume: number, ambienceVolume: number, sfxVolume: number }} s
   */
  setVolumes(s) {
    this.volumes.master = s.masterVolume;
    this.volumes.ambience = s.ambienceVolume;
    this.volumes.sfx = s.sfxVolume;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = this.volumes;
    const m = this._muted ? 0 : A.masterGain * v.master;
    this.buses.master.gain.setTargetAtTime(m, t, 0.03);
    this.buses.ambience.gain.setTargetAtTime(v.ambience, t, 0.05);
    this.buses.sfx.gain.setTargetAtTime(v.sfx, t, 0.05);
    this.buses.entity.gain.setTargetAtTime(v.sfx, t, 0.05);
    this.buses.ui.gain.setTargetAtTime(Math.max(0.3, v.sfx), t, 0.05);
    this.buses.music.gain.setTargetAtTime(v.sfx, t, 0.05);
  }

  /**
   * Silence everything instantly (the hard cut after the jumpscare), or restore.
   * @param {boolean} muted
   */
  setMuted(muted) {
    this._muted = muted;
    if (!this.ctx) return;
    const g = this.buses.master.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setValueAtTime(muted ? 0 : A.masterGain * this.volumes.master, this.ctx.currentTime);
  }

  /**
   * Fade one bus to a multiplier of its setting (director relief softens the hum, etc.).
   * @param {string} name @param {number} mult @param {number} seconds
   */
  fadeBus(name, mult, seconds) {
    if (!this.ctx) return;
    const v = name === 'ambience' ? this.volumes.ambience : this.volumes.sfx;
    this.buses[name].gain.setTargetAtTime(v * mult, this.ctx.currentTime, Math.max(0.01, seconds / 3));
  }

  /**
   * Keep the listener on the camera.
   * @param {import('three').Camera} camera
   */
  updateListener(camera) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const e = camera.matrixWorld.elements;
    const px = e[12];
    const py = e[13];
    const pz = e[14];
    // Forward = −Z column, up = Y column.
    const fx = -e[8];
    const fy = -e[9];
    const fz = -e[10];
    const ux = e[4];
    const uy = e[5];
    const uz = e[6];
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(px, t);
      l.positionY.setValueAtTime(py, t);
      l.positionZ.setValueAtTime(pz, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(fy, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(ux, t);
      l.upY.setValueAtTime(uy, t);
      l.upZ.setValueAtTime(uz, t);
    } else {
      /** @type {any} */ (l).setPosition(px, py, pz);
      /** @type {any} */ (l).setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  /**
   * A spatial panner at a scene-local position.
   * @param {number} x @param {number} y @param {number} z
   * @param {{ hrtf?: boolean, ref?: number, rolloff?: number, max?: number, model?: DistanceModelType }} [o]
   * @returns {PannerNode}
   */
  panner(x, y, z, o = {}) {
    const ctx = /** @type {AudioContext} */ (this.ctx);
    const p = ctx.createPanner();
    p.panningModel = o.hrtf ? 'HRTF' : 'equalpower';
    p.distanceModel = o.model || 'inverse';
    p.refDistance = o.ref ?? 2;
    p.rolloffFactor = o.rolloff ?? 1.1;
    p.maxDistance = o.max ?? 200;
    if (p.positionX) {
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
    } else {
      /** @type {any} */ (p).setPosition(x, y, z);
    }
    return p;
  }

  /**
   * Move a panner (persistent emitters).
   * @param {PannerNode} p
   */
  setPannerPosition(p, x, y, z) {
    if (!this.ctx) return;
    if (p.positionX) {
      const t = this.ctx.currentTime;
      p.positionX.setTargetAtTime(x, t, 0.02);
      p.positionY.setTargetAtTime(y, t, 0.02);
      p.positionZ.setTargetAtTime(z, t, 0.02);
    } else {
      /** @type {any} */ (p).setPosition(x, y, z);
    }
  }

  /**
   * A looping noise source starting at a random offset (so repeated bursts never sound alike).
   * @param {'white'|'pink'|'brown'} kind
   * @returns {AudioBufferSourceNode}
   */
  noiseSource(kind = 'white') {
    const ctx = /** @type {AudioContext} */ (this.ctx);
    const src = ctx.createBufferSource();
    src.buffer = /** @type {AudioBuffer} */ (kind === 'pink' ? this.pink : kind === 'brown' ? this.brown : this.white);
    src.loop = true;
    return src;
  }

  /** @param {number} a @param {number} b */
  rnd(a, b) {
    return a + (b - a) * this.rand();
  }

  /**
   * Connect a node to a bus, with an optional reverb send.
   * @param {AudioNode} node
   * @param {string} bus
   * @param {number} [send]
   */
  out(node, bus, send = 0) {
    node.connect(this.buses[bus]);
    if (send > 0 && this.reverbIn && this.ctx) {
      const g = this.ctx.createGain();
      g.gain.value = send;
      node.connect(g);
      g.connect(this.reverbIn);
    }
  }

  /** @param {number} seconds @param {'white'|'pink'|'brown'} kind */
  _noise(seconds, kind) {
    const ctx = /** @type {AudioContext} */ (this.ctx);
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    const r = mulberry32(kind === 'white' ? 1 : kind === 'pink' ? 2 : 3);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = r() * 2 - 1;
      if (kind === 'white') d[i] = w;
      else if (kind === 'pink') {
        // Paul Kellet's refined pink filter.
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    return buf;
  }

  /**
   * Impulse response for a small, boxy office: a handful of early reflections (walls 2–6 m
   * away) then a short, darkening tail of decaying noise.
   * @param {number} seconds @param {number} decay
   */
  _impulse(seconds, decay) {
    const ctx = /** @type {AudioContext} */ (this.ctx);
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    const r = mulberry32(0x1a2b);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const n = r() * 2 - 1;
        // Tail gets duller as it decays (air + carpet absorb the highs).
        const k = 0.35 + 0.6 * t;
        lp = lp + (n - lp) * (1 - k);
        d[i] = lp * Math.pow(1 - t, decay) * 0.6;
      }
      for (let e = 0; e < 7; e++) {
        const at = Math.floor(rate * (0.004 + r() * 0.03 + ch * 0.0017));
        if (at < len) d[at] += (r() < 0.5 ? -1 : 1) * (0.5 - e * 0.05);
      }
    }
    return buf;
  }
}
