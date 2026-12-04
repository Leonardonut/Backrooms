import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { ANOMALY, LIGHT, ZONE } from '../world/ChunkData.js';

const A = CONFIG.audio;
const H = A.hum;
const N = CHUNK_TILES;
const DISTANT = ['thud', 'scrape', 'voice', 'door', 'clicks'];
const _pos = { x: 0, y: 0, z: 0 };

/**
 * Persistent sound: the fluorescent hum bed (60/120/180 Hz saws + band-passed noise with a slow
 * random drift), spatial BUZZ emitters that follow the nearest buzzing panels, the Hum Room
 * swell, distant events, heartbeat and breathing schedulers, and one-off emitters (the phone,
 * the exit's guiding hum, page flutter, the hiss of a TV left on).
 */
export class Ambience {
  /**
   * @param {{
   *   engine: import('./AudioEngine.js').AudioEngine,
   *   synth: import('./Synth.js').Synth,
   *   world: import('../world/World.js').World,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.e = deps.engine;
    this.synth = deps.synth;
    this.world = deps.world;
    this.built = false;
    /** Director / phase multiplier on the hum (relief softens, peak swells). */
    this.humScale = 1;
    this._humRoom = 0;
    this._driftTimer = 0;
    this._distantTimer = 8;
    this._buzzTimer = 0;
    this._heartTimer = 0;
    this._breathTimer = 0;
    this._breathIn = true;
    /** 0..1 how hard the heart pounds (set every frame by Game). */
    this.heartStrength = 0;
    this.heartBpm = A.heartbeat.minBpm;
    /** 0..1 breathing effort. */
    this.breathEffort = 0;
    /** @type {Array<{ panner: PannerNode, gain: GainNode, wx: number, wz: number, y: number, active: boolean }>} */
    this.buzz = [];
    /** @type {{ panner: PannerNode, gain: GainNode, osc: OscillatorNode[], lfo: OscillatorNode, lfoGain: GainNode, wx: number, wz: number, y: number, active: boolean, t: number } | null} */
    this.phone = null;
    /** @type {{ panner: PannerNode, gain: GainNode, wx: number, wz: number, y: number, active: boolean } | null} */
    this.exitHum = null;
    /** Page flutter points (world metres). */
    this.flutter = [];
    this._flutterTimer = 0;
    /** Distant events can be paused (build-up uses them, peaks drown them). */
    this.distantEnabled = true;
    /** @type {GainNode|null} */
    this.tvGain = null;
    /** @type {PannerNode|null} */
    this.tvPanner = null;
    /** Place under the camera (ZONE × 8 + variant) and how loud the panels' hum is there. */
    this.place = 0;
    this._placeHum = 1;
    this._placeTimer = 3;
    /** @type {{ water: GainNode, wind: GainNode, pad: GainNode } | null} */
    this.beds = null;
    deps.bus.on('audio:ready', () => this.build());
    deps.bus.on('place:changed', (e) => this.setPlace(e.place));
  }

  /**
   * The camera is in a new place: its own sound bed fades in (the pool's lapping water, wind
   * over the courtyard and the dreamscapes, a far-off chord in the hills), and the hum of the
   * panels fades to what the place has of it (none under an open sky).
   * @param {number} place ZONE × 8 + variant
   */
  setPlace(place) {
    this.place = place;
    const zone = place >> 3;
    const v = place & 7;
    this._placeHum = [1, 0.55, 0.75, 0.12, 0][zone] ?? 1;
    if (!this.beds) return;
    const t = /** @type {AudioContext} */ (this.e.ctx).currentTime;
    const P = A.places;
    this.beds.water.gain.setTargetAtTime(zone === ZONE.POOL ? P.water : 0, t, 1.2);
    this.beds.wind.gain.setTargetAtTime(zone === ZONE.COURTYARD ? P.wind * 0.6 : zone === ZONE.DREAM ? P.wind : 0, t, 1.5);
    this.beds.pad.gain.setTargetAtTime(zone === ZONE.DREAM && v === 2 ? P.pad : 0, t, 2.5);
    /** @type {GainNode} */ (this.humGain).gain.setTargetAtTime(H.baseGain * this.humScale * this._placeHum, t, 1.5);
  }

  /** Create persistent nodes once the context exists. */
  build() {
    if (this.built || !this.e.ready) return;
    this.built = true;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    // --- Hum bed ------------------------------------------------------------------------------
    this.humGain = ctx.createGain();
    this.humGain.gain.value = H.baseGain;
    this.e.out(this.humGain, 'ambience', 0.05);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = H.lowpass;
    lp.connect(this.humGain);
    const harmonics = [[60, 0.5], [120, 0.36], [180, 0.2]];
    this.humOsc = harmonics.map(([f, g]) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 6;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og);
      og.connect(lp);
      o.start();
      return o;
    });
    const noise = this.e.noiseSource('white');
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = H.noiseBand[0];
    bp.Q.value = H.noiseBand[1];
    const ng = ctx.createGain();
    ng.gain.value = 0.05;
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(this.humGain);
    noise.start();
    this.humNoise = noise;
    // --- Buzz emitters ------------------------------------------------------------------------
    for (let i = 0; i < H.buzzEmitters; i++) {
      const g = ctx.createGain();
      g.gain.value = 0;
      const p = this.e.panner(0, 0, 0, { ref: 1.5, rolloff: 1.6, max: 30 });
      g.connect(p);
      this.e.out(p, 'ambience', 0.1);
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 120;
      const o2 = ctx.createOscillator();
      o2.type = 'square';
      o2.frequency.value = 240.7;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1400;
      f.Q.value = 0.8;
      const og2 = ctx.createGain();
      og2.gain.value = 0.25;
      o.connect(f);
      o2.connect(og2);
      og2.connect(f);
      f.connect(g);
      o.start();
      o2.start();
      this.buzz.push({ panner: p, gain: g, wx: 0, wz: 0, y: 0, active: false });
    }
    // --- TV static hiss (follows the nearest TV that was left on) ------------------------------
    const tvNoise = this.e.noiseSource('white');
    const tvBand = ctx.createBiquadFilter();
    tvBand.type = 'bandpass';
    tvBand.frequency.value = 4200;
    tvBand.Q.value = 0.7;
    const tvWhine = ctx.createOscillator();
    tvWhine.frequency.value = 15734 / 2;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0.015;
    this.tvGain = ctx.createGain();
    this.tvGain.gain.value = 0;
    this.tvPanner = this.e.panner(0, 0, 0, { ref: 1.2, rolloff: 1.5, max: CONFIG.furniture.tvHissRange * 2 });
    tvNoise.connect(tvBand);
    tvBand.connect(this.tvGain);
    tvWhine.connect(whineGain);
    whineGain.connect(this.tvGain);
    this.tvGain.connect(this.tvPanner);
    this.e.out(this.tvPanner, 'ambience', 0.15);
    tvNoise.start();
    tvWhine.start();
    // --- Place beds (silent until the camera is somewhere they belong) -------------------------
    const bed = (node, band) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      node.connect(band);
      band.connect(g);
      this.e.out(g, 'ambience', 0.35);
      return g;
    };
    const lap = this.e.noiseSource('brown');
    const lapLp = ctx.createBiquadFilter();
    lapLp.type = 'lowpass';
    lapLp.frequency.value = 650;
    const lapLfo = ctx.createOscillator();
    lapLfo.frequency.value = 0.31;
    const lapDepth = ctx.createGain();
    lapDepth.gain.value = 260;
    lapLfo.connect(lapDepth);
    lapDepth.connect(lapLp.frequency);
    const water = bed(lap, lapLp);
    const air = this.e.noiseSource('pink');
    const airBp = ctx.createBiquadFilter();
    airBp.type = 'bandpass';
    airBp.frequency.value = 480;
    airBp.Q.value = 0.55;
    const airLfo = ctx.createOscillator();
    airLfo.frequency.value = 0.07;
    const airDepth = ctx.createGain();
    airDepth.gain.value = 260;
    airLfo.connect(airDepth);
    airDepth.connect(airBp.frequency);
    const wind = bed(air, airBp);
    const padLp = ctx.createBiquadFilter();
    padLp.type = 'lowpass';
    padLp.frequency.value = 900;
    const padSum = ctx.createGain();
    for (const [f, a] of [[110, 0.5], [164.8, 0.35], [277.2, 0.22], [329.6, 0.12]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 8;
      const og = ctx.createGain();
      og.gain.value = a;
      o.connect(og);
      og.connect(padSum);
      o.start();
    }
    const trem = ctx.createOscillator();
    trem.frequency.value = 0.13;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.35;
    trem.connect(tremDepth);
    tremDepth.connect(padSum.gain);
    const pad = bed(padSum, padLp);
    for (const n of [lap, lapLfo, air, airLfo, trem]) n.start();
    this.beds = { water, wind, pad };
    this.setPlace(this.place);
  }

  /**
   * Point the TV hiss at the nearest TV that's on (or silence it).
   * @param {number} dist metres (Infinity = none) @param {{x:number,y:number,z:number}} pos scene-local
   */
  setTv(dist, pos) {
    if (!this.built || !this.tvGain) return;
    const t = /** @type {AudioContext} */ (this.e.ctx).currentTime;
    const on = dist < CONFIG.furniture.tvHissRange;
    if (on) this.e.setPannerPosition(/** @type {PannerNode} */ (this.tvPanner), pos.x, pos.y, pos.z);
    this.tvGain.gain.setTargetAtTime(on ? 0.09 : 0, t, 0.25);
  }

  /** Reset per-run state (restart). */
  reset() {
    this.humScale = 1;
    this.heartStrength = 0;
    this.breathEffort = 0;
    this.flutter.length = 0;
    this.stopPhone();
    this.stopExitHum();
    this._distantTimer = 8;
  }

  // ------------------------------------------------------------------------------------------
  // Emitters
  // ------------------------------------------------------------------------------------------

  /**
   * A phone starts ringing somewhere (director set piece). It keeps ringing until stopped.
   * @param {number} wx @param {number} wz world metres @param {number} y
   */
  startPhone(wx, wz, y) {
    if (!this.e.ready) return;
    this.stopPhone();
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const p = this.e.panner(0, 0, 0, { ref: 3, rolloff: 0.9, max: 120 });
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1100;
    bp.Q.value = 0.9;
    gain.connect(bp);
    bp.connect(p);
    this.e.out(p, 'sfx', 0.7);
    const osc = [440, 480].map((f) => {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      o.connect(gain);
      o.start();
      return o;
    });
    // Bell trill: amplitude modulation at ~20 Hz.
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 20;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0;
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    lfo.start();
    this.phone = { panner: p, gain, osc, lfo, lfoGain, wx, wz, y, active: true, t: 0, bp };
  }

  stopPhone() {
    const ph = this.phone;
    if (!ph) return;
    for (const o of ph.osc) { o.stop(); o.disconnect(); }
    ph.lfo.stop();
    ph.lfo.disconnect();
    ph.lfoGain.disconnect();
    ph.gain.disconnect();
    /** @type {any} */ (ph).bp.disconnect();
    ph.panner.disconnect();
    this.phone = null;
  }

  /**
   * The guiding hum at the exit door: faint from hundreds of metres away, directional.
   * @param {number} wx @param {number} wz @param {number} y
   */
  startExitHum(wx, wz, y) {
    if (!this.e.ready) return;
    this.stopExitHum();
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const E = CONFIG.exit;
    const gain = ctx.createGain();
    gain.gain.value = E.guideHumGain;
    const p = this.e.panner(0, 0, 0, { model: 'linear', ref: 1, rolloff: 1, max: E.guideHumRange });
    gain.connect(p);
    this.e.out(p, 'sfx', 0.4);
    const oscs = [[110, 0.5], [165, 0.3], [220.5, 0.12]].map(([f, a]) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = a;
      o.connect(g);
      g.connect(gain);
      o.start();
      return { o, g };
    });
    const trem = ctx.createOscillator();
    trem.frequency.value = 0.35;
    const tg = ctx.createGain();
    tg.gain.value = E.guideHumGain * 0.4;
    trem.connect(tg);
    tg.connect(gain.gain);
    trem.start();
    this.exitHum = { panner: p, gain, wx, wz, y, active: true, oscs, trem, tg };
  }

  stopExitHum() {
    const x = /** @type {any} */ (this.exitHum);
    if (!x) return;
    for (const { o, g } of x.oscs) { o.stop(); o.disconnect(); g.disconnect(); }
    x.trem.stop();
    x.trem.disconnect();
    x.tg.disconnect();
    x.gain.disconnect();
    x.panner.disconnect();
    this.exitHum = null;
  }

  /**
   * Places that flutter softly (uncollected notes), world metres.
   * @param {Array<{ wx: number, wz: number, y: number }>} points
   */
  setFlutter(points) {
    this.flutter = points;
  }

  // ------------------------------------------------------------------------------------------
  // Per frame
  // ------------------------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {{ x: number, y: number, z: number }} player scene-local
   * @param {boolean} active gameplay running (menu keeps only the hum)
   */
  update(dt, player, active) {
    if (!this.e.ready) return;
    this.build();
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = ctx.currentTime;
    const ox = this.world.origin.x;
    const oz = this.world.origin.z;

    // Hum drift: random slow ramps, never a steady tone.
    this._driftTimer -= dt;
    const inHum = this._isHumRoom(player.x, player.z);
    this._humRoom += ((inHum ? 1 : 0) - this._humRoom) * Math.min(1, dt * 1.5);
    if (this._driftTimer <= 0) {
      this._driftTimer = this.e.rnd(H.driftSeconds[0], H.driftSeconds[1]);
      const target = H.baseGain * this.e.rnd(H.driftRange[0], H.driftRange[1]) * this.humScale * this._placeHum * (1 + this._humRoom * H.humRoomGain);
      /** @type {GainNode} */ (this.humGain).gain.linearRampToValueAtTime(target, t + this._driftTimer);
    }
    if (inHum && this._humRoom > 0.5) {
      const target = H.baseGain * this.humScale * (1 + H.humRoomGain);
      /** @type {GainNode} */ (this.humGain).gain.setTargetAtTime(target, t, 0.3);
    }

    // Buzz emitters follow the nearest buzzing panels.
    this._buzzTimer -= dt;
    if (this._buzzTimer <= 0) {
      this._buzzTimer = 1;
      this._assignBuzz(player.x, player.z, ox, oz);
    }
    for (const b of this.buzz) {
      if (!b.active) continue;
      this.e.setPannerPosition(b.panner, b.wx - ox, b.y, b.wz - oz);
    }

    if (this.phone) {
      const ph = this.phone;
      this.e.setPannerPosition(ph.panner, ph.wx - ox, ph.y, ph.wz - oz);
      // Ring cadence: 2 s on, 4 s off.
      ph.t += dt;
      const on = ph.t % 6 < 2;
      ph.gain.gain.setTargetAtTime(on ? 0.16 : 0, t, 0.01);
      ph.lfoGain.gain.setTargetAtTime(on ? 0.14 : 0, t, 0.01);
    }
    if (this.exitHum) this.e.setPannerPosition(this.exitHum.panner, this.exitHum.wx - ox, this.exitHum.y, this.exitHum.wz - oz);

    if (!active) return;

    // Distant events at 30–60 m in a random direction.
    this._distantTimer -= dt;
    if (this._distantTimer <= 0) {
      this._distantTimer = this.e.rnd(A.distant.interval[0], A.distant.interval[1]);
      if (this.distantEnabled) {
        const a = this.e.rnd(0, Math.PI * 2);
        const d = this.e.rnd(A.distant.distance[0], A.distant.distance[1]);
        _pos.x = player.x + Math.cos(a) * d;
        _pos.y = player.y + 1.5;
        _pos.z = player.z + Math.sin(a) * d;
        this.synth.distant(/** @type {any} */ (DISTANT[Math.floor(this.e.rnd(0, DISTANT.length))]), _pos);
      }
    }

    // Small sounds of the place: drips in the pools, crickets in the courtyard, birds in the
    // daytime dreamscapes, a lift arriving on another floor of the hotel.
    this._placeTimer -= dt;
    const zone = this.place >> 3;
    if (this._placeTimer <= 0 && zone) {
      const v = this.place & 7;
      const P = A.places;
      const a = this.e.rnd(0, Math.PI * 2);
      let d = this.e.rnd(6, 22);
      let every = P.dripEvery;
      let fn = null;
      if (zone === ZONE.POOL) fn = 'poolDrip';
      else if (zone === ZONE.COURTYARD) { fn = 'cricket'; every = P.cricketEvery; d = this.e.rnd(8, 30); }
      else if (zone === ZONE.DREAM && v !== 2) { fn = 'bird'; every = P.birdEvery; d = this.e.rnd(15, 45); }
      else if (zone === ZONE.HOTEL) { fn = 'ding'; every = P.dingEvery; d = this.e.rnd(18, 40); }
      else every = [4, 8];
      this._placeTimer = this.e.rnd(every[0], every[1]);
      if (fn) {
        _pos.x = player.x + Math.cos(a) * d;
        _pos.y = player.y + (fn === 'bird' ? 4 : fn === 'poolDrip' ? -1.2 : 1);
        _pos.z = player.z + Math.sin(a) * d;
        /** @type {any} */ (this.synth)[fn](_pos);
      }
    }

    // Heartbeat.
    if (this.heartStrength > 0.05) {
      this._heartTimer -= dt;
      if (this._heartTimer <= 0) {
        this._heartTimer = 60 / this.heartBpm;
        this.synth.heartbeat(this.heartStrength);
      }
    } else {
      this._heartTimer = 0.2;
    }

    // Breathing.
    if (this.breathEffort > 0.05) {
      this._breathTimer -= dt;
      if (this._breathTimer <= 0) {
        this.synth.breath(this._breathIn, this.breathEffort);
        this._breathTimer = this._breathIn ? 0.55 - this.breathEffort * 0.15 : 0.7 - this.breathEffort * 0.25;
        this._breathIn = !this._breathIn;
      }
    }

    // Page flutter near uncollected notes.
    this._flutterTimer -= dt;
    if (this._flutterTimer <= 0) {
      this._flutterTimer = this.e.rnd(1.6, 3.2);
      const R = CONFIG.notes.flutterRadius;
      for (const f of this.flutter) {
        const x = f.wx - ox;
        const z = f.wz - oz;
        if (Math.hypot(x - player.x, z - player.z) < R) {
          _pos.x = x;
          _pos.y = f.y + 0.1;
          _pos.z = z;
          this.synth.flutter(_pos);
        }
      }
    }
  }

  _isHumRoom(x, z) {
    const g = this.world.grid;
    const t = g.tile(g.tileX(x), g.tileZ(z), this._tile || (this._tile = { chunk: null, index: 0 }));
    return !!t && t.chunk.anomaly[t.index] === ANOMALY.HUM;
  }

  /** Point the buzz emitters at the nearest BUZZ panels (Hum Room panels are extra loud). */
  _assignBuzz(px, pz, ox, oz) {
    const views = this.world.lighting.views;
    const best = this._best || (this._best = []);
    best.length = 0;
    for (const view of views) {
      const d = view.data;
      if (!d) continue;
      for (let i = 0; i < view.panelCount; i++) {
        const tile = view.panelTile[i];
        if (d.light[tile] !== LIGHT.BUZZ || view.panelLevel[i] < 0.1) continue;
        const wx = (d.cx * N + (tile % N)) * TILE + TILE / 2;
        const wz = (d.cz * N + Math.floor(tile / N)) * TILE + TILE / 2;
        const dist = Math.hypot(wx - ox - px, wz - oz - pz);
        if (dist > 26) continue;
        best.push({ wx, wz, y: d.ceil[tile] - 0.1, dist, hum: d.anomaly[tile] === ANOMALY.HUM });
      }
    }
    best.sort((a, b) => a.dist - b.dist);
    const t = /** @type {AudioContext} */ (this.e.ctx).currentTime;
    for (let i = 0; i < this.buzz.length; i++) {
      const b = this.buzz[i];
      const c = best[i];
      if (!c) {
        b.active = false;
        b.gain.gain.setTargetAtTime(0, t, 0.3);
        continue;
      }
      b.active = true;
      b.wx = c.wx;
      b.wz = c.wz;
      b.y = c.y;
      b.gain.gain.setTargetAtTime(H.buzzGain * (c.hum ? 2.5 : 1) * this.humScale, t, 0.3);
    }
  }
}
