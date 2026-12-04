import { CONFIG } from '../config.js';

const A = CONFIG.audio;

/**
 * Sound recipes. Every sound in the game is built here from oscillators, noise buffers and
 * filters. One-shots create a small node graph, schedule it, and disconnect it when the source
 * ends, so nothing accumulates across a long session.
 */
/**
 * Hazmat sounds that are someone speaking: on the radio net or not, urgent (always said, and
 * breaks in on the net) or not, and roughly how long (s) when the line doesn't say.
 * @type {Record<string, { radio: boolean, urgent: boolean, est: number }>}
 */
const VOICE = {
  chatter: { radio: true, urgent: false, est: 3 },
  clear: { radio: true, urgent: false, est: 1.2 },
  ack: { radio: true, urgent: false, est: 1.2 },
  static: { radio: true, urgent: false, est: 1 },
  murmur: { radio: false, urgent: false, est: 2 },
  mutter: { radio: false, urgent: false, est: 2 },
  laugh: { radio: false, urgent: false, est: 1.6 },
  sob: { radio: false, urgent: false, est: 2 },
  talk: { radio: false, urgent: false, est: 2 },
  cough: { radio: false, urgent: false, est: 1 },
  coughOpen: { radio: false, urgent: false, est: 1 },
  callout: { radio: true, urgent: true, est: 3 },
  down: { radio: true, urgent: true, est: 4 },
  contact: { radio: true, urgent: true, est: 1.5 },
  panic: { radio: true, urgent: true, est: 2 },
  shout: { radio: false, urgent: true, est: 0.6 },
  death: { radio: false, urgent: true, est: 3 },
};

export class Synth {
  /** @param {import('./AudioEngine.js').AudioEngine} engine */
  constructor(engine) {
    this.e = engine;
    /** @type {WaveShaperNode|null} */
    this._shaper = null;
  }

  get ok() {
    return this.e.ready && !!this.e.ctx;
  }

  // ------------------------------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------------------------------

  /** Gain node with an attack/decay envelope. */
  _env(t, attack, peak, decay) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  _filter(type, freq, q = 0.707) {
    const f = /** @type {AudioContext} */ (this.e.ctx).createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  /**
   * Start a source for `dur` seconds and disconnect the chain afterwards.
   * @param {AudioScheduledSourceNode} src
   * @param {number} t @param {number} dur
   * @param {AudioNode[]} chain nodes to disconnect on end
   */
  _run(src, t, dur, chain) {
    if (/** @type {any} */ (src).buffer) /** @type {AudioBufferSourceNode} */ (src).start(t, this.e.rnd(0, 1.5));
    else src.start(t);
    src.stop(t + dur);
    src.onended = () => {
      for (const n of chain) n.disconnect();
      src.disconnect();
    };
  }

  /** Burst of filtered noise into `dest`. */
  _noiseBurst(t, dest, type, freq, q, attack, peak, decay, kind = 'white') {
    const src = this.e.noiseSource(kind);
    const f = this._filter(type, freq, q);
    const g = this._env(t, attack, peak, decay);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    this._run(src, t, attack + decay + 0.05, [f, g]);
  }

  /** Sine/other oscillator with a pitch glide and envelope into `dest`. */
  _tone(t, dest, type, f0, f1, glide, attack, peak, decay) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + glide);
    const g = this._env(t, attack, peak, decay);
    o.connect(g);
    g.connect(dest);
    this._run(o, t, attack + decay + 0.05, [g]);
  }

  /** A sub-mix with an optional panner, feeding a bus (+reverb). Returns its input node. */
  _mix(bus, send, gain, pos, pannerOpts, life = 6) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const g = ctx.createGain();
    g.gain.value = gain;
    let head = g;
    if (pos) {
      const p = this.e.panner(pos.x, pos.y, pos.z, pannerOpts);
      g.connect(p);
      head = /** @type {any} */ (p);
    }
    this.e.out(head, bus, send);
    // The mix node lives as long as its sources; free it well after the longest one-shot.
    setTimeout(() => { g.disconnect(); if (head !== g) head.disconnect(); }, life * 1000);
    return g;
  }

  // ------------------------------------------------------------------------------------------
  // Player
  // ------------------------------------------------------------------------------------------

  /**
   * Footstep. Carpet: a dull thud plus a soft scuff; sprinting adds a slap, crouching is mostly
   * scuff. Water (the poolrooms, the mirror lake): a splash and a slosh. Grass: a rustle. Hard
   * ground (paving, roads): a click and a short knock. Every parameter is jittered so no two
   * steps are identical.
   * @param {'walk'|'sprint'|'crouch'} gait
   * @param {'carpet'|'water'|'grass'|'hard'} [surface]
   */
  footstep(gait, surface = 'carpet') {
    if (!this.ok) return;
    const e = this.e;
    const t = e.now + 0.005;
    const F = A.footsteps;
    const gain = gait === 'sprint' ? F.sprintGain : gait === 'crouch' ? F.crouchGain : F.gain;
    const j = e.rnd(0.85, 1.15);
    if (surface === 'water') {
      const mix = this._mix('sfx', 0.3, gain * e.rnd(0.9, 1.15) * 1.2);
      const k = gait === 'sprint' ? 1.4 : gait === 'crouch' ? 0.5 : 1;
      this._noiseBurst(t, mix, 'bandpass', 1500 * j, 0.6, 0.012, 0.7 * k, 0.18 * k);
      this._noiseBurst(t + 0.03, mix, 'lowpass', 520 * j, 0.8, 0.03, 0.55 * k, 0.24, 'brown');
      this._tone(t + 0.04, mix, 'sine', 330 * j, 700 * j, 0.06, 0.004, 0.14 * k, 0.08);
      this._tone(t + 0.11, mix, 'sine', 520 * j, 980 * j, 0.04, 0.003, 0.06 * k, 0.05);
      return;
    }
    const mix = this._mix('sfx', 0.12, gain * e.rnd(0.85, 1.1));
    if (surface === 'grass') {
      this._noiseBurst(t, mix, 'highpass', 2600 * j, 0.6, 0.025, gait === 'crouch' ? 0.25 : 0.4, 0.16, 'pink');
      if (gait !== 'crouch') this._noiseBurst(t, mix, 'lowpass', 160 * j, 0.9, 0.006, 0.5, 0.08, 'brown');
      return;
    }
    if (surface === 'hard') {
      this._noiseBurst(t, mix, 'bandpass', 3000 * j, 1.1, 0.001, gait === 'crouch' ? 0.25 : 0.55, 0.045);
      if (gait !== 'crouch') this._tone(t, mix, 'sine', 150 * j, 70, 0.04, 0.002, 0.45, 0.06);
      this._noiseBurst(t + 0.012, mix, 'bandpass', 1200 * j, 0.9, 0.004, 0.25, 0.06);
      return;
    }
    if (gait !== 'crouch') {
      this._noiseBurst(t, mix, 'lowpass', 220 * j, 0.9, 0.004, 0.9, gait === 'sprint' ? 0.07 : 0.1, 'brown');
      this._tone(t, mix, 'sine', 90 * j, 48, 0.07, 0.003, 0.35, 0.09);
    }
    this._noiseBurst(t + 0.01, mix, 'bandpass', 2300 * j, 0.8, 0.02, gait === 'crouch' ? 0.35 : 0.22, 0.12);
    if (gait === 'sprint') this._noiseBurst(t, mix, 'bandpass', 850 * j, 1.4, 0.002, 0.35, 0.04);
  }

  // ------------------------------------------------------------------------------------------
  // Other places
  // ------------------------------------------------------------------------------------------

  /** A drop of water into the pool somewhere: a small rising plink, with a lot of room. */
  poolDrip(pos) {
    if (!this.ok) return;
    const e = this.e;
    const t = e.now + 0.01;
    const mix = this._mix('sfx', 0.75, 0.16 * e.rnd(0.6, 1), pos, { ref: 2, rolloff: 1.1, max: 45 });
    const f = e.rnd(1100, 2100);
    this._tone(t, mix, 'sine', f, f * 1.9, 0.035, 0.002, 0.7, 0.1);
    this._tone(t + 0.06, mix, 'sine', f * 0.75, f * 1.4, 0.03, 0.002, 0.25, 0.07);
  }

  /** A cricket's chirp: a few very fast pulses of a high note. */
  cricket(pos) {
    if (!this.ok) return;
    const e = this.e;
    const t = e.now + 0.01;
    const mix = this._mix('sfx', 0.25, 0.045 * e.rnd(0.6, 1), pos, { ref: 3, rolloff: 1, max: 60 });
    const f = e.rnd(4300, 4900);
    const pulses = 3 + Math.floor(e.rnd(0, 3));
    for (let k = 0; k < pulses; k++) this._tone(t + k * 0.042, mix, 'sine', f, f * 0.97, 0.02, 0.004, 0.6, 0.022);
  }

  /** A small bird, somewhere in a tree that isn't there: a few quick sliding notes. */
  bird(pos) {
    if (!this.ok) return;
    const e = this.e;
    const t = e.now + 0.01;
    const mix = this._mix('sfx', 0.3, 0.05 * e.rnd(0.6, 1), pos, { ref: 4, rolloff: 0.9, max: 80 });
    const n = 2 + Math.floor(e.rnd(0, 4));
    let f = e.rnd(2400, 3800);
    for (let k = 0; k < n; k++) {
      const up = e.rnd(0, 1) < 0.5;
      this._tone(t + k * e.rnd(0.09, 0.15), mix, 'sine', f, f * (up ? 1.35 : 0.72), 0.07, 0.008, 0.5, 0.08);
      f *= e.rnd(0.9, 1.12);
    }
  }

  /** A lift arriving on some other floor of the hotel: two soft bell tones. */
  ding(pos) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('sfx', 0.85, 0.11, pos, { ref: 4, rolloff: 0.8, max: 90 });
    this._tone(t, mix, 'sine', 1318.5, 1318.5, 0.01, 0.004, 0.5, 1.8);
    this._tone(t, mix, 'sine', 2637, 2637, 0.01, 0.004, 0.08, 0.6);
    this._tone(t + 0.42, mix, 'sine', 1046.5, 1046.5, 0.01, 0.004, 0.5, 2.3);
  }

  /** Flashlight switch click. */
  click() {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('sfx', 0.05, 0.25);
    this._noiseBurst(t, mix, 'highpass', 3500, 0.7, 0.001, 0.8, 0.018);
    this._tone(t, mix, 'square', 1900, 1200, 0.01, 0.001, 0.08, 0.012);
  }

  /**
   * One breath (stamina). Inhale is a slow rise of breathy noise; exhale a longer, lower fall.
   * @param {boolean} inhale
   * @param {number} intensity 0..1
   */
  breath(inhale, intensity) {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('sfx', 0.08, A.breathing.gain * (0.4 + intensity * 0.8));
    const hp = this._filter('highpass', 280);
    hp.connect(mix);
    if (inhale) this._noiseBurst(t, hp, 'bandpass', 950 + intensity * 300, 0.55, 0.32 - intensity * 0.1, 0.8, 0.22, 'pink');
    else this._noiseBurst(t, hp, 'bandpass', 620 + intensity * 150, 0.5, 0.05, 1.0, 0.45 + intensity * 0.2, 'pink');
    setTimeout(() => hp.disconnect(), 3000);
  }

  /**
   * Heartbeat: "lub-dub", two low sine thumps with a pitch drop.
   * @param {number} strength 0..1
   */
  heartbeat(strength) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const lp = this._filter('lowpass', 160);
    const mix = this._mix('music', 0, A.heartbeat.gain * (0.35 + strength * 0.65));
    lp.connect(mix);
    this._tone(t, lp, 'sine', 58, 38, 0.12, 0.015, 1.0, 0.2);
    this._tone(t + 0.27, lp, 'sine', 54, 36, 0.12, 0.015, 0.75, 0.22);
    setTimeout(() => lp.disconnect(), 2000);
  }

  // ------------------------------------------------------------------------------------------
  // Entity
  // ------------------------------------------------------------------------------------------

  /**
   * Heavy, uneven footstep of the Tall One, spatialised with HRTF. A lowpass closes with
   * distance so far steps are a muffled thump you feel more than hear.
   * @param {{x:number,y:number,z:number}} pos scene-local
   * @param {number} dist metres to the listener
   * @param {boolean} drag the limping foot drags
   */
  entityStep(pos, dist, drag) {
    if (!this.ok) return;
    const E = A.entity;
    const t = this.e.now + 0.005;
    const k = Math.min(1, dist / E.maxDistance);
    const cutoff = E.lowpassNear * Math.pow(E.lowpassFar / E.lowpassNear, Math.sqrt(k));
    const lp = this._filter('lowpass', cutoff, 0.6);
    const mix = this._mix('entity', 0.35, E.stepGain, pos, { hrtf: true, ref: E.refDistance, rolloff: E.rolloff, max: E.maxDistance });
    lp.connect(mix);
    const j = this.e.rnd(0.9, 1.1);
    this._tone(t, lp, 'sine', 52 * j, 30, 0.25, 0.006, 1.0, 0.42);
    this._noiseBurst(t, lp, 'lowpass', 140 * j, 0.8, 0.005, 0.9, 0.22, 'brown');
    // A dry knuckle-crack on contact: the joints are wrong.
    this._noiseBurst(t + 0.015, lp, 'bandpass', 2300 * j, 3, 0.001, 0.25, 0.025);
    if (drag) this._noiseBurst(t + 0.12, lp, 'bandpass', 420 * j, 1.1, 0.12, 0.35, 0.38, 'pink');
  }

  /**
   * The mandatory warning before a chase: a wet, clicking inhale and a low groan, spatialised.
   * @param {{x:number,y:number,z:number}} pos
   */
  entityAlert(pos) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('entity', 0.5, 1.2, pos, { hrtf: true, ref: 4, rolloff: 0.8, max: 250 });
    for (let i = 0; i < 7; i++) {
      this._noiseBurst(t + i * this.e.rnd(0.035, 0.07), mix, 'bandpass', this.e.rnd(1800, 3200), 6, 0.001, 0.5, 0.02);
    }
    this._noiseBurst(t + 0.3, mix, 'bandpass', 700, 1.2, 0.35, 0.5, 0.6, 'pink');
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(62, t + 0.5);
    o.frequency.linearRampToValueAtTime(48, t + 1.9);
    const f = this._filter('lowpass', 420, 4);
    const g = this._env(t + 0.5, 0.5, 0.55, 1.1);
    o.connect(f);
    f.connect(g);
    g.connect(mix);
    this._run(o, t + 0.5, 1.7, [f, g]);
  }

  // ------------------------------------------------------------------------------------------
  // Hazmat teams
  // ------------------------------------------------------------------------------------------

  /** Spatial sub-mix for a person: a lowpass that closes with distance and through walls. */
  _hazMix(pos, dist, occluded, gain, send = 0.25, bus = 'sfx', life = 6) {
    const HA = CONFIG.hazmats;
    const k = Math.min(1, (dist * (occluded ? 1.7 : 1)) / HA.maxDistance);
    const lp = this._filter('lowpass', 9000 * Math.pow(420 / 9000, Math.sqrt(k)), 0.6);
    const mix = this._mix(bus, send, gain, pos, { hrtf: true, ref: HA.refDistance, rolloff: HA.rolloff, max: HA.maxDistance * 1.5 }, life);
    lp.connect(mix);
    setTimeout(() => lp.disconnect(), life * 1000);
    return lp;
  }

  /**
   * Radio: a squelch, a few garbled words squeezed through a tiny speaker, a squelch tail.
   * @param {AudioNode} dest @param {number} t @param {number} level @param {number} words syllable count
   * @param {number} pitch formant scale (>1 is a raised, frightened voice)
   * @param {boolean} [clean] a voice in the room, not over the radio (no squelch or static)
   */
  _radio(dest, t, level, words, pitch = 1, clean = false) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    if (!clean) {
      this._noiseBurst(t, dest, 'bandpass', 2400, 0.9, 0.002, 0.3 * level, 0.05);
      this._tone(t, dest, 'square', 1450, 1450, 0.01, 0.001, 0.05 * level, 0.03);
    }
    const hp = this._filter('highpass', (clean ? 160 : 420) * this.e.rnd(0.8, 1.25), 0.7);
    const lp = this._filter('lowpass', (clean ? 3600 : 2700) * this.e.rnd(0.8, 1.15), 1.2);
    const g = ctx.createGain();
    g.gain.value = 1;
    hp.connect(lp);
    lp.connect(g);
    g.connect(dest);
    const vowels = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [570, 840, 2410]];
    let at = t + 0.09;
    for (let s = 0; s < words; s++) {
      const v = vowels[Math.floor(this.e.rnd(0, vowels.length))];
      const dur = this.e.rnd(0.07, 0.19) / Math.sqrt(pitch);
      const src = this.e.noiseSource('pink');
      const env = this._env(at, 0.02, level * this.e.rnd(0.6, 1), dur);
      const parts = [];
      for (let f = 0; f < 3; f++) {
        const bp = this._filter('bandpass', v[f] * pitch * this.e.rnd(0.92, 1.08), 8 + f * 3);
        const fg = ctx.createGain();
        fg.gain.value = [1.2, 0.6, 0.3][f];
        src.connect(bp);
        bp.connect(fg);
        fg.connect(env);
        parts.push(bp, fg);
      }
      // A buzz under it: the voice's pitch.
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = this.e.rnd(105, 140) * pitch;
      const og = this._env(at, 0.02, level * 0.12, dur);
      o.connect(og);
      og.connect(hp);
      this._run(o, at, dur + 0.08, [og]);
      env.connect(hp);
      this._run(src, at, dur + 0.08, [...parts, env]);
      at += dur + this.e.rnd(0.02, 0.12);
    }
    // Static under the words, then the tail.
    if (!clean) {
      this._noiseBurst(t + 0.05, dest, 'bandpass', 3200, 0.6, 0.02, 0.06 * level, at - t);
      this._noiseBurst(at + 0.02, dest, 'bandpass', 2000, 0.7, 0.002, 0.35 * level, 0.13);
    }
    setTimeout(() => { hp.disconnect(); lp.disconnect(); g.disconnect(); }, (at - t + 1) * 1000 + 2000);
    return at;
  }

  /**
   * Words said inside a mask to someone close: a few low, muffled syllables.
   * @param {AudioNode} dest @param {number} t @param {number} level @param {number} voice
   */
  _murmur(dest, t, level, voice) {
    let at = t;
    const n = 3 + Math.floor(this.e.rnd(0, 6));
    for (let i = 0; i < n; i++) {
      const dur = this.e.rnd(0.09, 0.24);
      this._maskShout(dest, at, level * this.e.rnd(0.6, 1), voice * this.e.rnd(0.82, 1.0), dur);
      at += dur + this.e.rnd(0.03, i % 3 === 2 ? 0.35 : 0.12);
    }
    return at;
  }

  /**
   * A voice shouting inside a mask: muffled, boomy, with the breath hissing round the seal.
   * @param {AudioNode} dest @param {number} t @param {number} level @param {number} pitch @param {number} seconds
   */
  _maskShout(dest, t, level, pitch, seconds) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const lp = this._filter('lowpass', 950, 1.6);
    const g = this._env(t, 0.03, level, seconds);
    lp.connect(g);
    g.connect(dest);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const f0 = 150 * pitch;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * 1.25, t + seconds * 0.3);
    o.frequency.linearRampToValueAtTime(f0 * 0.9, t + seconds);
    const f1 = this._filter('bandpass', 620 * pitch, 5);
    const f2 = this._filter('bandpass', 1150 * pitch, 6);
    o.connect(f1);
    o.connect(f2);
    f1.connect(lp);
    f2.connect(lp);
    this._run(o, t, seconds + 0.1, [f1, f2, lp, g]);
    this._noiseBurst(t, dest, 'bandpass', 1900, 1.2, 0.05, level * 0.18, seconds * 0.9, 'pink');
  }

  // ------------------------------------------------------------------------------------------
  // Voices in pain
  // ------------------------------------------------------------------------------------------

  /**
   * A voice: a buzzing throat (a saw, trembling, maybe growling) through the mouth's formants.
   * Returns when it ends.
   * @param {AudioNode} dest @param {number} t
   * @param {{ f0: number, dur: number, curve: number[], vowel: number[], rough?: number, vib?: number,
   *   level?: number, open?: boolean, cut?: boolean, attack?: number }} o
   *   curve: pitch over the line (multiples of f0); rough 0..1 growl; vib tremble depth; open: no
   *   mask over the mouth; cut: stops dead instead of fading
   */
  _cry(dest, t, o) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const dur = o.dur;
    const level = o.level ?? 0.8;
    const rough = o.rough ?? 0.3;
    const lp = this._filter('lowpass', o.open ? 4400 : 1400, 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + (o.attack ?? 0.03));
    g.gain.linearRampToValueAtTime(level * this.e.rnd(0.55, 0.95), t + Math.max(dur * 0.75, (o.attack ?? 0.03) + 0.01));
    if (o.cut) {
      g.gain.setValueAtTime(level * 0.8, t + dur - 0.015);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
    } else {
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }
    lp.connect(g);
    g.connect(dest);
    // The pitch line, never quite steady.
    const n = 32;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * (o.curve.length - 1);
      const k = Math.min(o.curve.length - 2, Math.floor(u));
      const m = o.curve[k] + (o.curve[k + 1] - o.curve[k]) * (u - k);
      curve[i] = Math.max(20, o.f0 * m * (1 + this.e.rnd(-0.03, 0.03)));
    }
    const src = ctx.createOscillator();
    src.type = 'sawtooth';
    src.frequency.setValueCurveAtTime(curve, t, dur);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = this.e.rnd(5, 11);
    const ld = ctx.createGain();
    ld.gain.value = o.f0 * (o.vib ?? 0.04);
    lfo.connect(ld);
    ld.connect(src.frequency);
    // Growl: the throat tearing (fast flutter on the level).
    const am = ctx.createGain();
    am.gain.value = 1 - rough * 0.5;
    const fl = ctx.createOscillator();
    fl.type = 'square';
    fl.frequency.value = this.e.rnd(28, 70);
    const fg = ctx.createGain();
    fg.gain.value = rough * 0.5;
    fl.connect(fg);
    fg.connect(am.gain);
    src.connect(am);
    const parts = [am];
    const vw = o.vowel;
    for (let i = 0; i < 3; i++) {
      const bp = this._filter('bandpass', vw[i] * this.e.rnd(0.93, 1.07), 6 + i * 2);
      const gg = ctx.createGain();
      gg.gain.value = [1.4, 0.7, 0.35][i];
      am.connect(bp);
      bp.connect(gg);
      gg.connect(lp);
      parts.push(bp, gg);
    }
    const dry = ctx.createGain();
    dry.gain.value = 0.06 + rough * 0.06;
    am.connect(dry);
    dry.connect(lp);
    parts.push(dry);
    // Breath through it.
    this._noiseBurst(t, lp, 'bandpass', vw[1], 1.5, Math.min(0.05, dur * 0.3), level * 0.22, dur, 'pink');
    this._run(src, t, dur + 0.05, [...parts, lp, g]);
    this._run(lfo, t, dur + 0.05, [ld]);
    this._run(fl, t, dur + 0.05, [fg]);
    return t + dur;
  }

  /** Blood in the throat: a thick bubbling, pops. Returns when it ends. */
  _gurgle(dest, t, dur, level) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const src = this.e.noiseSource('brown');
    const bp = this._filter('bandpass', this.e.rnd(300, 480), 2.5);
    const am = ctx.createGain();
    am.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = this.e.rnd(9, 17);
    const lg = ctx.createGain();
    lg.gain.value = 0.5;
    lfo.connect(lg);
    lg.connect(am.gain);
    const g = this._env(t, 0.06, level, dur);
    src.connect(bp);
    bp.connect(am);
    am.connect(g);
    g.connect(dest);
    this._run(src, t, dur + 0.1, [bp, am, g]);
    this._run(lfo, t, dur + 0.1, [lg]);
    const n = Math.floor(dur * this.e.rnd(14, 26));
    for (let i = 0; i < n; i++) {
      const at = t + this.e.rnd(0, dur);
      const f0 = this.e.rnd(240, 720);
      this._tone(at, dest, 'sine', f0, f0 * this.e.rnd(1.6, 2.5), 0.03, 0.002, level * this.e.rnd(0.2, 0.55) * (1 - ((at - t) / dur) * 0.6), 0.035);
    }
    return t + dur;
  }

  /** Bone giving way: sharp cracks, a thud, a wet give. */
  _crunch(dest, t, level) {
    const n = 3 + Math.floor(this.e.rnd(0, 4));
    let at = t;
    for (let i = 0; i < n; i++) {
      this._noiseBurst(at, dest, 'bandpass', this.e.rnd(1500, 4500), 5, 0.0005, level * this.e.rnd(0.5, 1), 0.012);
      at += this.e.rnd(0.005, 0.03);
    }
    this._tone(t, dest, 'sine', this.e.rnd(80, 110), 38, 0.12, 0.002, level * 0.8, 0.16);
    this._noiseBurst(t + 0.01, dest, 'bandpass', this.e.rnd(550, 850), 1.5, 0.004, level * 0.6, 0.2, 'pink');
    return at + 0.2;
  }

  /** The death rattle: the last breaths crackling out. Returns when it ends. */
  _rattle(dest, t, level) {
    let at = t;
    const n = 1 + Math.floor(this.e.rnd(0, 3));
    for (let i = 0; i < n; i++) {
      const dur = this.e.rnd(0.5, 0.95) * (1 - i * 0.2);
      const lv = level * (1 - i * 0.25);
      this._noiseBurst(at, dest, 'bandpass', this.e.rnd(380, 520), 2, dur * 0.3, lv * 0.7, dur * 0.7, 'pink');
      for (let k = 0; k < dur * 45; k++) this._noiseBurst(at + this.e.rnd(0, dur), dest, 'bandpass', this.e.rnd(1600, 3200), 4, 0.0005, lv * this.e.rnd(0.15, 0.45), 0.004);
      at += dur + this.e.rnd(0.4, 1.0);
    }
    return at;
  }

  /**
   * Someone dying, never the same way twice running: a scream that chokes off into blood, a
   * shriek cut dead by a crack, drowning in it, sobbing and pleading down to a moan, a howl with
   * the voice breaking, strangled gasps that get no air, a bellow and groans, or a scream keyed
   * into the radio and the channel left open. Pitch, length, vowel, growl and what follows are
   * all rolled fresh; a Strider's kill has bone breaking in it. Returns when it ends.
   * @param {AudioNode} out @param {number} t @param {number} v their voice
   * @param {boolean} open no mask @param {string} by what killed them
   */
  _deathCry(out, t, v, open, by) {
    const r = (lo, hi) => this.e.rnd(lo, hi);
    const VOWELS = [[850, 1220, 2800], [320, 2300, 3000], [340, 820, 2500], [620, 1050, 2500], [560, 1770, 2500]];
    const vowel = () => VOWELS[Math.floor(r(0, VOWELS.length))];
    const f0 = r(180, 250) * v;
    let k = Math.floor(r(0, open ? 7 : 8));
    if (k === this._lastDeath) k = (k + 1 + Math.floor(r(0, 6))) % (open ? 7 : 8);
    this._lastDeath = k;
    const cry = (o) => this._cry(out, o.at ?? t, { vowel: vowel(), open, ...o });
    let end = t;
    switch (k) {
      case 0: {
        // A scream that twists up and chokes into blood.
        end = cry({ f0: f0 * r(1.6, 2.1), dur: r(0.7, 1.2), curve: [1, 1.2 + r(0, 0.2), 1.35, 1.1, 0.65], rough: r(0.2, 0.5), vib: 0.05, level: 0.9, cut: true });
        end = this._gurgle(out, end - 0.05, r(0.8, 1.6), 0.75);
        break;
      }
      case 1: {
        // A shriek, cut off dead by a crack.
        end = cry({ f0: f0 * r(2, 2.7), dur: r(1.0, 1.9), curve: [0.9, 1.1, 1.2, 1.25, 1.3 + r(0, 0.2)], vowel: VOWELS[1], rough: r(0.05, 0.25), vib: 0.07, level: 0.85, cut: true });
        this._crunch(out, end - 0.01, 1);
        end += 0.3;
        break;
      }
      case 2: {
        // Drowning in it: a cry that can't get out, then only the bubbling, a wet cough or two.
        end = cry({ f0: f0 * r(1.2, 1.5), dur: r(0.25, 0.45), curve: [1, 1.25, 0.8], vowel: VOWELS[3], rough: 0.7, level: 0.8 });
        const dur = r(1.6, 2.6);
        this._gurgle(out, end, dur, 0.95);
        for (let i = 0; i < 1 + Math.floor(r(0, 3)); i++) this._noiseBurst(end + r(0.2, dur - 0.2), out, 'bandpass', r(500, 750), 1.2, 0.005, 0.7, 0.14, 'pink');
        end += dur;
        break;
      }
      case 3: {
        // Sobbing, pleading, higher each time; then a long moan fading out.
        let at = t;
        const n = 3 + Math.floor(r(0, 4));
        for (let i = 0; i < n; i++) {
          at = cry({ at, f0: f0 * (1.25 + i * r(0.06, 0.14)), dur: r(0.13, 0.3), curve: [1, 1.3, 0.9], vowel: i % 2 ? VOWELS[2] : VOWELS[4], rough: 0.12, vib: 0.08, level: 0.7 });
          this._noiseBurst(at + 0.02, out, 'bandpass', r(1300, 1900), 2, 0.07, 0.35, 0.09, 'pink');
          at += r(0.12, 0.28);
        }
        end = cry({ at, f0: f0 * r(1.0, 1.3), dur: r(1.0, 1.7), curve: [1.2, 1.05, 0.85, 0.6], vowel: VOWELS[2], rough: 0.3, vib: 0.06, level: 0.65 });
        break;
      }
      case 4: {
        // An agonised howl, the voice cracking and breaking.
        const curve = [1];
        for (let i = 0; i < 7; i++) curve.push(r(0, 1) < 0.35 ? curve[i] * r(1.3, 1.6) : curve[i] * r(0.7, 1.05));
        curve.push(0.6);
        end = cry({ f0: f0 * r(1.2, 1.6), dur: r(1.4, 2.3), curve, rough: r(0.6, 0.9), vib: 0.09, level: 0.9 });
        break;
      }
      case 5: {
        // Strangled: gasps that get no air, croaks, then the rattle.
        let at = t;
        const n = 4 + Math.floor(r(0, 4));
        for (let i = 0; i < n; i++) {
          this._noiseBurst(at, out, 'bandpass', r(1100, 2300), 6, 0.06, 0.55, 0.12, 'pink');
          cry({ at: at + 0.14, f0: f0 * r(0.8, 1.0), dur: r(0.08, 0.16), curve: [1, 0.8], rough: 0.95, level: 0.55 });
          at += r(0.28, 0.5);
        }
        end = this._rattle(out, at, 0.7);
        break;
      }
      case 6: {
        // A bellow of pain, then groans.
        end = cry({ f0: f0 * r(0.85, 1.15), dur: r(0.9, 1.3), curve: [1, 1.4, 1.3, 1.0], vowel: VOWELS[0], rough: 0.9, level: 1 });
        for (let i = 0; i < 2; i++) end = cry({ at: end + r(0.2, 0.5), f0: f0 * r(0.7, 0.9), dur: r(0.5, 0.9), curve: [1, 0.8, 0.6], vowel: VOWELS[2], rough: 0.5, level: 0.6 - i * 0.2 });
        break;
      }
      default: {
        // Keyed into the radio: a scream squeezed through the tiny speaker, and the channel left open.
        this._noiseBurst(t, out, 'bandpass', 2400, 0.9, 0.002, 0.35, 0.05);
        this._tone(t, out, 'square', 1450, 1450, 0.01, 0.001, 0.06, 0.03);
        const hp = this._filter('highpass', 450, 0.7);
        const lp = this._filter('lowpass', 2600, 1.4);
        hp.connect(lp);
        lp.connect(out);
        end = this._cry(hp, t + 0.08, { f0: f0 * r(1.8, 2.3), dur: r(0.8, 1.4), curve: [1, 1.3, 1.2, 1.4, 0.9], vowel: vowel(), rough: 0.55, vib: 0.07, level: 1.2, open: true, cut: r(0, 1) < 0.5 });
        const hiss = r(2, 3.2);
        this._noiseBurst(end, out, 'bandpass', 2600, 0.5, 0.02, 0.18, hiss);
        if (r(0, 1) < 0.6) this._noiseBurst(end + r(0.4, 1.2), hp, 'bandpass', 700, 1.5, 0.2, 0.3, 0.5, 'pink');
        setTimeout(() => { hp.disconnect(); lp.disconnect(); }, (end - t + hiss + 2) * 1000);
        end += hiss;
      }
    }
    if (by === 'strider' && k !== 1) this._crunch(out, t + r(0, 0.12), 0.9);
    if (k !== 5 && k !== 7 && r(0, 1) < 0.4) end = this._rattle(out, end + r(0.2, 0.6), 0.45);
    return end;
  }

  /**
   * The player's radio: a tiny speaker on their chest (no position, thin and boxy). Returns its input.
   * @param {number} gain @param {number} life seconds
   */
  _speaker(gain, life) {
    const hp = this._filter('highpass', 380, 0.8);
    const lp = this._filter('lowpass', 2900, 1.6);
    const mix = this._mix('sfx', 0.05, gain, null, undefined, life);
    hp.connect(lp);
    lp.connect(mix);
    setTimeout(() => { hp.disconnect(); lp.disconnect(); }, life * 1000);
    return hp;
  }

  // ------------------------------------------------------------------------------------------
  // The player: the gun, the radio, hiding, being hurt
  // ------------------------------------------------------------------------------------------

  /**
   * The player's gun: 'pistol' | 'rifle' (a shot, right by your ear, and the casing hitting the
   * floor a moment later), 'dry' (the click of an empty one), 'reload'.
   * @param {string} kind
   */
  playerGun(kind) {
    if (!this.ok) return;
    const t = this.e.now + 0.003;
    const j = this.e.rnd(0.92, 1.08);
    const mix = this._mix('sfx', 0.7, 1, null);
    if (kind === 'dry') {
      this._noiseBurst(t, mix, 'bandpass', 3200 * j, 4, 0.0005, 0.35, 0.02);
      this._tone(t, mix, 'square', 1900, 1500, 0.02, 0.001, 0.05, 0.02);
      return;
    }
    if (kind === 'reload') {
      this._noiseBurst(t, mix, 'bandpass', 2400 * j, 3, 0.001, 0.4, 0.04);
      this._noiseBurst(t + 0.45, mix, 'bandpass', 3200 * j, 4, 0.001, 0.45, 0.03);
      this._tone(t + 0.46, mix, 'square', 1700 * j, 1300, 0.02, 0.001, 0.08, 0.03);
      this._noiseBurst(t + 0.95, mix, 'bandpass', 1800 * j, 2, 0.001, 0.7, 0.06);
      this._noiseBurst(t + 1.0, mix, 'bandpass', 3600 * j, 4, 0.001, 0.55, 0.03);
      return;
    }
    if (kind === 'shotgun') {
      // A twelve-bore by your ear: a huge flat crack, the boom under it, the room shaking, then the pump.
      this._noiseBurst(t, mix, 'highpass', 1100 * j, 0.6, 0.0005, 1.6, 0.11);
      this._noiseBurst(t, mix, 'lowpass', 520 * j, 0.8, 0.002, 1.7, 0.55, 'brown');
      this._tone(t, mix, 'sine', 95 * j, 26, 0.24, 0.001, 1.5, 0.5);
      this._noiseBurst(t + 0.03, mix, 'bandpass', 300 * j, 0.5, 0.05, 0.7, 1.9, 'pink');
      this._tone(t + 0.01, mix, 'sine', 3300, 3290, 1.0, 0.02, 0.015, 1.8);
      // Working the pump: forward, back, the shell out and bouncing.
      this._noiseBurst(t + 0.55, mix, 'bandpass', 1500 * j, 2, 0.002, 0.6, 0.07);
      this._noiseBurst(t + 0.62, mix, 'bandpass', 900 * j, 3, 0.001, 0.7, 0.05);
      this._noiseBurst(t + 0.86, mix, 'bandpass', 2100 * j, 3, 0.001, 0.6, 0.05);
      const sh = t + 0.75 + this.e.rnd(0.05, 0.15);
      for (let i = 0; i < 3; i++) this._tone(sh + i * this.e.rnd(0.08, 0.13), mix, 'sine', this.e.rnd(2500, 3300), 2400, 0.05, 0.001, 0.07 * (1 - i * 0.3), 0.09);
      return;
    }
    const rifle = kind === 'rifle';
    // Right by your ear: the crack, the slam in the chest, the room ringing after it.
    this._noiseBurst(t, mix, 'highpass', (rifle ? 2000 : 1600) * j, 0.7, 0.0006, 1.3, rifle ? 0.08 : 0.06);
    this._noiseBurst(t, mix, 'lowpass', (rifle ? 800 : 650) * j, 0.8, 0.002, 1.2, rifle ? 0.36 : 0.26, 'brown');
    this._tone(t, mix, 'sine', (rifle ? 120 : 150) * j, 38, 0.16, 0.001, 1.1, rifle ? 0.3 : 0.22);
    this._noiseBurst(t + 0.03, mix, 'bandpass', 380 * j, 0.6, 0.04, 0.45, rifle ? 1.4 : 1.1, 'pink');
    this._tone(t + 0.01, mix, 'sine', 3900, 3890, 0.8, 0.02, 0.012, 1.4);
    // The casing, bouncing on the floor.
    const at = t + this.e.rnd(0.35, 0.6);
    for (let i = 0; i < 3; i++) this._tone(at + i * this.e.rnd(0.07, 0.12), mix, 'sine', this.e.rnd(4200, 5600), 4100, 0.05, 0.001, 0.05 * (1 - i * 0.3), 0.08);
  }

  /** Taking things off a body: cloth, a zip, the clack of something coming loose. */
  search() {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('sfx', 0.1, 0.55, null);
    for (let i = 0; i < 5; i++) this._noiseBurst(t + i * this.e.rnd(0.12, 0.25), mix, 'bandpass', this.e.rnd(1400, 2600), 1.2, 0.03, this.e.rnd(0.25, 0.45), 0.12, 'pink');
    const src = this.e.noiseSource('white');
    const bp = this._filter('bandpass', 2600, 3);
    bp.frequency.setValueAtTime(2200, t + 0.5);
    bp.frequency.linearRampToValueAtTime(4200, t + 0.75);
    const g = this._env(t + 0.5, 0.02, 0.25, 0.25);
    src.connect(bp);
    bp.connect(g);
    g.connect(mix);
    this._run(src, t + 0.5, 0.35, [bp, g]);
    this._noiseBurst(t + 1.0, mix, 'bandpass', 1900, 3, 0.001, 0.5, 0.04);
  }

  /** Your own call for help: the key, your voice, the key again. */
  playerCall() {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('sfx', 0.05, 0.45, null);
    this._noiseBurst(t, mix, 'bandpass', 2400, 0.9, 0.002, 0.3, 0.05);
    this._tone(t, mix, 'square', 1450, 1450, 0.01, 0.001, 0.05, 0.03);
    const end = this._radio(mix, t + 0.1, 0.6, 5 + Math.floor(this.e.rnd(0, 3)), 0.95, true);
    this._tone(end + 0.05, mix, 'square', 1450, 1450, 0.01, 0.001, 0.05, 0.03);
  }

  /** Your radio, with something near: static that comes and goes. @param {number} level 0..1 */
  interference(level) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const out = this._speaker(0.4 * level, 3);
    const n = 2 + Math.floor(this.e.rnd(0, 5) * level);
    for (let i = 0; i < n; i++) this._noiseBurst(t + this.e.rnd(0, 0.6), out, 'bandpass', this.e.rnd(900, 3800), 0.8, 0.002, this.e.rnd(0.3, 0.9), this.e.rnd(0.03, 0.18));
    if (level > 0.6 && this.e.rnd(0, 1) < 0.4) this._tone(t + this.e.rnd(0, 0.4), out, 'sine', this.e.rnd(700, 1000), 380, 0.03, 0.001, 0.35, 0.04);
  }

  /**
   * Flares and radio lures: 'flareLight' (the strike, a spark and a fizz), 'flare' (burning: a
   * long hiss with pops, for as long as it lasts), 'clatter', 'static' / 'chatter' (a lure keyed
   * to the channel), 'throw'.
   */
  gadget(kind, pos, dist) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const HA = CONFIG.hazmats;
    if (kind === 'flare') {
      const secs = HA.gadgets.flareSeconds;
      const out = this._hazMix(pos, dist, false, 0.5, 0.25, 'sfx', secs + 3);
      const src = this.e.noiseSource('white');
      const bp = this._filter('bandpass', 3400, 0.6);
      const g = /** @type {AudioContext} */ (this.e.ctx).createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.4, t + 0.2);
      g.gain.setValueAtTime(0.4, t + secs - 4);
      g.gain.linearRampToValueAtTime(0.0001, t + secs);
      src.connect(bp);
      bp.connect(g);
      g.connect(out);
      this._run(src, t, secs + 0.1, [bp, g]);
      for (let i = 0; i < secs * 1.5; i++) this._noiseBurst(t + this.e.rnd(0, secs - 4), out, 'bandpass', this.e.rnd(1800, 5000), 5, 0.0005, this.e.rnd(0.1, 0.3), 0.01);
      return;
    }
    if (kind === 'flareLight') {
      const out = this._hazMix(pos, dist, false, 0.7, 0.2);
      this._noiseBurst(t, out, 'bandpass', 2500, 1, 0.002, 0.6, 0.08);
      this._noiseBurst(t + 0.05, out, 'highpass', 3000, 0.7, 0.05, 0.5, 0.5);
      return;
    }
    if (kind === 'static' || kind === 'chatter') {
      this.hazmat(kind, { ...pos, voice: this.e.rnd(0.85, 1.2), who: -7 }, dist, false);
      return;
    }
    this.hazmat(kind === 'clatter' ? 'clatter' : 'throw', pos, dist, false);
  }

  /**
   * Machines and the things in them, from where they stand: 'vend' (a can clunking down), 'kick'
   * (a bang on the machine, then two cans), 'cooler' (a glug and a bubble), 'terminal' (keys and a
   * beep), 'generatorStart' (a cough, a stutter, a roar settling to a drone), 'generatorStop' (it
   * winding down), 'generatorTick', 'breaker' (the relay clunk), 'medkit' (velcro and a snap),
   * 'creak' (a metal door), 'paper'.
   * @param {string} kind @param {{x:number,y:number,z:number}} pos @param {number} dist
   */
  machine(kind, pos, dist) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.01;
    const far = Math.min(1, dist / 60);
    const mix = this._mix('sfx', 0.35, kind.startsWith('generator') ? 1.0 : 0.85, pos, { hrtf: true, ref: 4, rolloff: 1.0, max: 90 }, kind === 'generatorStart' ? 16 : 6);
    const rnd = (a, b) => this.e.rnd(a, b);
    switch (kind) {
      case 'vend':
        this._tone(t, mix, 'square', 90, 55, 0.06, 0.002, 0.3, 0.14);
        this._noiseBurst(t + 0.03, mix, 'lowpass', 700, 0.8, 0.002, 0.5, 0.1, 'brown');
        // The can dropping, rolling, and settling in the tray.
        this._tone(t + 0.55, mix, 'sine', 240, 180, 0.05, 0.002, 0.28, 0.12);
        for (let i = 0; i < 4; i++) this._noiseBurst(t + 0.6 + i * rnd(0.05, 0.1), mix, 'bandpass', rnd(1800, 3200), 6, 0.001, 0.25, 0.05);
        break;
      case 'kick':
        this._tone(t, mix, 'sine', 120, 40, 0.15, 0.002, 0.7, 0.3);
        this._noiseBurst(t, mix, 'lowpass', 900, 0.8, 0.001, 0.8, 0.18, 'brown');
        for (const [f, a] of [[330, 0.25], [780, 0.12]]) this._tone(t, mix, 'sine', f, f * 0.98, 0.6, 0.002, a, 0.7);
        this._tone(t + 0.7, mix, 'square', 90, 55, 0.06, 0.002, 0.3, 0.14);
        this._noiseBurst(t + 0.9, mix, 'bandpass', 2400, 6, 0.001, 0.4, 0.06);
        break;
      case 'cooler':
        for (let i = 0; i < 6; i++) this._tone(t + i * rnd(0.12, 0.22), mix, 'sine', rnd(260, 420), rnd(500, 800), 0.09, 0.005, 0.16, 0.12);
        this._noiseBurst(t, mix, 'bandpass', 1400, 1, 0.05, 0.12, 0.9, 'pink');
        break;
      case 'terminal':
        for (let i = 0; i < 6; i++) this._noiseBurst(t + i * rnd(0.05, 0.12), mix, 'bandpass', rnd(2800, 4200), 5, 0.0005, 0.25, 0.02);
        this._tone(t + 0.7, mix, 'square', 1200, 1200, 0.05, 0.002, 0.08, 0.1);
        break;
      case 'generatorStart': {
        // It coughs, catches, stutters, and settles to a drone that shakes the floor.
        for (const at of [0, 0.5, 0.85]) {
          this._tone(t + at, mix, 'sawtooth', 44, 60, 0.2, 0.01, 0.4, 0.3);
          this._noiseBurst(t + at, mix, 'lowpass', 500, 1, 0.01, 0.5, 0.25, 'brown');
        }
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(40, t + 1.1);
        o.frequency.linearRampToValueAtTime(58, t + 2.6);
        const lp = this._filter('lowpass', 240 + 200 * (1 - far), 1.5);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t + 1.1);
        g.gain.linearRampToValueAtTime(0.5, t + 2);
        g.gain.linearRampToValueAtTime(0.0001, t + 8);
        o.connect(lp);
        lp.connect(g);
        g.connect(mix);
        this._run(o, t + 1.1, 7, [lp, g]);
        break;
      }
      case 'generatorStop': {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(58, t);
        o.frequency.exponentialRampToValueAtTime(18, t + 2.2);
        const lp = this._filter('lowpass', 260, 1.2);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.4, t);
        g.gain.linearRampToValueAtTime(0.0001, t + 2.3);
        o.connect(lp);
        lp.connect(g);
        g.connect(mix);
        this._run(o, t, 2.4, [lp, g]);
        this._tone(t + 2.3, mix, 'square', 110, 50, 0.05, 0.001, 0.3, 0.1);
        break;
      }
      case 'generatorTick':
        this._tone(t, mix, 'sawtooth', 52, 46, 0.3, 0.01, 0.25, 0.4);
        this._noiseBurst(t, mix, 'lowpass', 400, 1, 0.01, 0.3, 0.3, 'brown');
        break;
      case 'breaker':
        this._tone(t, mix, 'square', 140, 60, 0.05, 0.001, 0.45, 0.12);
        this._noiseBurst(t, mix, 'lowpass', 900, 0.8, 0.001, 0.6, 0.08);
        this._tone(t + 0.35, mix, 'sine', 60, 30, 0.6, 0.02, 0.3, 0.8);
        break;
      case 'medkit':
        this._noiseBurst(t, mix, 'highpass', 2000, 0.8, 0.02, 0.4, 0.35, 'pink');
        this._noiseBurst(t + 0.45, mix, 'bandpass', 1900, 3, 0.001, 0.5, 0.03);
        this._noiseBurst(t + 0.7, mix, 'bandpass', 2600, 1.5, 0.02, 0.3, 0.2, 'pink');
        break;
      case 'creak':
        this._tone(t, mix, 'sawtooth', rnd(160, 240), rnd(300, 420), 0.5, 0.05, 0.1, 0.5);
        this._noiseBurst(t + 0.5, mix, 'bandpass', 1200, 4, 0.002, 0.5, 0.06);
        this._noiseBurst(t + 0.6, mix, 'lowpass', 700, 1, 0.001, 0.4, 0.15, 'brown');
        break;
      default:
        for (let i = 0; i < 6; i++) this._noiseBurst(t + i * rnd(0.03, 0.07), mix, 'bandpass', rnd(2500, 6000), 1.5, 0.002, rnd(0.2, 0.5), 0.05);
    }
  }

  /**
   * The outpost's klaxon: a two-note horn through a horn-shaped band, a little overdriven,
   * echoing down the halls. @param {{x:number,y:number,z:number}} pos @param {number} dist
   */
  klaxon(pos, dist) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.01;
    const mix = this._mix('sfx', 0.6, 0.55, pos, { hrtf: true, ref: 12, rolloff: 0.6, max: 220 });
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 128) - 1;
      curve[i] = Math.tanh(x * 3);
    }
    shaper.curve = curve;
    const bp = this._filter('bandpass', 900, 0.9);
    const lp = this._filter('lowpass', 1500 * Math.pow(0.4, Math.min(1, dist / 120)), 0.7);
    shaper.connect(bp);
    bp.connect(lp);
    lp.connect(mix);
    for (let k = 0; k < 2; k++) {
      const at = t + k * 0.62;
      const f = k === 0 ? 440 : 554;
      const g = this._env(at, 0.02, 0.55, 0.62);
      g.connect(shaper);
      for (const det of [0, 7]) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = f;
        o.detune.value = det;
        o.connect(g);
        this._run(o, at, 0.66, []);
      }
      setTimeout(() => g.disconnect(), 2500);
    }
    setTimeout(() => { shaper.disconnect(); bp.disconnect(); lp.disconnect(); }, 3000);
  }

  /**
   * A blast shutter: the motor winding (clang = false), or it hitting the floor (clang = true).
   * @param {{x:number,y:number,z:number}} pos @param {number} dist @param {boolean} clang
   */
  shutter(pos, dist, clang) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const L = CONFIG.base.lockdown.closeSeconds;
    const mix = this._mix('sfx', 0.45, 0.8, pos, { hrtf: true, ref: 6, rolloff: 0.9, max: 120 }, L + 3);
    if (clang) {
      this._tone(t, mix, 'sine', 70, 32, 0.3, 0.002, 1, 0.5);
      this._noiseBurst(t, mix, 'lowpass', 600, 0.8, 0.002, 0.9, 0.35, 'brown');
      for (const [f, a] of [[310, 0.2], [760, 0.1], [1450, 0.05]]) this._tone(t, mix, 'sine', f, f * 0.98, 1.2, 0.002, a, 1.3);
      return;
    }
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(48, t);
    o.frequency.linearRampToValueAtTime(56, t + L);
    const lp = this._filter('lowpass', 260, 2);
    const g = /** @type {AudioContext} */ (ctx).createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.4);
    g.gain.setValueAtTime(0.35, t + L - 0.3);
    g.gain.linearRampToValueAtTime(0.0001, t + L);
    o.connect(lp);
    lp.connect(g);
    g.connect(mix);
    this._run(o, t, L + 0.1, [lp, g]);
    for (let i = 0; i < L * 5; i++) this._noiseBurst(t + this.e.rnd(0, L), mix, 'bandpass', this.e.rnd(700, 1600), 4, 0.002, 0.12, 0.03);
  }

  /** The reader on the lobby doors: a short low buzz and two clicks. @param {{x:number,z:number}} at */
  doorLocked(at) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('sfx', 0.3, 0.6, { x: at.x, y: 1.3, z: at.z }, { ref: 2, rolloff: 1.2, max: 30 });
    this._tone(t, mix, 'square', 180, 160, 0.3, 0.005, 0.25, 0.3);
    this._tone(t, mix, 'square', 184, 164, 0.3, 0.005, 0.2, 0.3);
    this._noiseBurst(t + 0.02, mix, 'bandpass', 3000, 3, 0.001, 0.4, 0.02);
  }

  /** A card taken: paper and plastic, then the reader's two rising beeps. */
  keycard() {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('sfx', 0.1, 0.6, null);
    this._noiseBurst(t, mix, 'bandpass', 2500, 1.5, 0.01, 0.4, 0.09, 'pink');
    this._noiseBurst(t + 0.12, mix, 'bandpass', 3200, 3, 0.001, 0.45, 0.03);
  }

  /**
   * The doors: the reader's rising chirp, the bolt, the doors sighing open, and then outside:
   * wind, a bird, a distant car, the first quiet in the whole game.
   */
  doorsOpen() {
    if (!this.ok) return;
    const t = this.e.now + 0.05;
    const mix = this._mix('sfx', 0.4, 0.8, null, undefined, 14);
    this._tone(t, mix, 'sine', 880, 880, 0.05, 0.005, 0.3, 0.12);
    this._tone(t + 0.15, mix, 'sine', 1320, 1320, 0.05, 0.005, 0.3, 0.2);
    this._noiseBurst(t + 0.5, mix, 'lowpass', 300, 0.8, 0.004, 0.7, 0.2, 'brown');
    this._noiseBurst(t + 0.75, mix, 'bandpass', 1200, 0.8, 0.5, 0.35, 1.6, 'pink');
    // Outside: the wind, a bird, a car going by far off.
    this._noiseBurst(t + 1.4, mix, 'bandpass', 520, 0.6, 1.2, 0.18, 6, 'pink');
    for (let i = 0; i < 4; i++) this._tone(t + 2.4 + i * 0.13, mix, 'sine', 3300 + i * 120, 4300 + i * 150, 0.09, 0.005, 0.1, 0.1);
    this._noiseBurst(t + 4.5, mix, 'lowpass', 260, 0.7, 1.5, 0.22, 3.5, 'brown');
  }

  /** Out of breath after holding it too long: a gasp that won't stay quiet. */
  gasp() {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('sfx', 0.08, 0.9, null);
    this._noiseBurst(t, mix, 'bandpass', 1300, 1.6, 0.05, 0.8, 0.35, 'pink');
    this._noiseBurst(t + 0.45, mix, 'bandpass', 900, 1.5, 0.08, 0.55, 0.45, 'pink');
    this._noiseBurst(t + 1.1, mix, 'bandpass', 1100, 1.5, 0.06, 0.45, 0.35, 'pink');
  }

  /** You're hit: the impact, and your own breath knocked out of you. @param {boolean} gun */
  playerHurt(gun) {
    if (!this.ok) return;
    const t = this.e.now + 0.005;
    const mix = this._mix('sfx', 0.1, 1.1, null);
    this._tone(t, mix, 'sine', 90, 35, 0.2, 0.001, 1, 0.3);
    this._noiseBurst(t, mix, 'lowpass', 500, 0.8, 0.002, 0.9, 0.18, 'brown');
    if (gun) this._noiseBurst(t, mix, 'bandpass', 900, 1.2, 0.001, 0.7, 0.07);
    this._cry(mix, t + 0.05, { f0: this.e.rnd(150, 190), dur: 0.35, curve: [1.2, 1, 0.7], vowel: [620, 1050, 2500], rough: 0.6, level: 0.5, open: true });
    this._noiseBurst(t + 0.45, mix, 'bandpass', 1100, 1.5, 0.05, 0.4, 0.4, 'pink');
  }

  /**
   * A dead man's tape: the click of the button, the hiss, voices over the radio in turn, static
   * between. Returns a function that stops it.
   * @param {number} lines how many things are said on it
   * @returns {() => void}
   */
  tape(lines) {
    if (!this.ok) return () => {};
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.05;
    const out = ctx.createGain();
    out.gain.value = 1;
    const dur = lines * 2.2 + 1.5;
    const mix = this._mix('sfx', 0.05, 0.75, null, undefined, dur + 3);
    out.connect(mix);
    this._noiseBurst(t, out, 'bandpass', 2000, 2, 0.001, 0.6, 0.03);
    this._noiseBurst(t + 0.05, out, 'bandpass', 3000, 0.4, 0.3, 0.07, dur, 'pink');
    let at = t + 0.6;
    for (let i = 0; i < lines; i++) {
      const v = this.e.rnd(0.85, 1.2);
      at = this._radio(out, at, 0.7, 3 + Math.floor(this.e.rnd(0, 6)), v, this.e.rnd(0, 1) < 0.3);
      this._noiseBurst(at + 0.05, out, 'bandpass', this.e.rnd(1800, 3200), 0.6, 0.02, 0.18, this.e.rnd(0.3, 0.8));
      at += this.e.rnd(0.5, 1.1);
    }
    return () => {
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setValueAtTime(out.gain.value, ctx.currentTime);
      out.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.15);
      setTimeout(() => out.disconnect(), 400);
    };
  }

  /**
   * Who's talking: one voice at a time on the radio net (the rest wait their turn, or give up),
   * nobody says two things at once, and only a couple of conversations in the air together.
   * Returns when this line can start, or -1 to drop it.
   * @param {number} who @param {{ radio: boolean, urgent: boolean }} V @param {number} now
   */
  _voiceSlot(who, V, now) {
    const vs = (this._voices ||= { net: 0, mouths: new Map(), lines: [] });
    let t = now + (V.urgent ? this.e.rnd(0, 0.12) : this.e.rnd(0.05, 0.7));
    const mouth = vs.mouths.get(who) || 0;
    if (mouth > t) {
      if (!V.urgent) return -1;
      t = Math.max(t, mouth - 0.3);
    }
    if (V.radio && vs.net > t) {
      const wait = vs.net - now;
      // Urgent calls break in after a moment; the rest wait a short turn or don't bother.
      if (V.urgent) t = wait < 1.5 ? vs.net + this.e.rnd(0.05, 0.25) : t;
      else if (wait < 2 && this.e.rnd(0, 1) < 0.6) t = vs.net + this.e.rnd(0.3, 1.0);
      else return -1;
    }
    vs.lines = vs.lines.filter((e) => e > now);
    if (!V.urgent && vs.lines.filter((e) => e > t).length >= 2) return -1;
    return t;
  }

  /** A line has been said: who's busy, and the net, until `end`. */
  _voiceDone(who, V, end) {
    const vs = (this._voices ||= { net: 0, mouths: new Map(), lines: [] });
    vs.mouths.set(who, Math.max(vs.mouths.get(who) || 0, end));
    if (V.radio) vs.net = Math.max(vs.net, end);
    vs.lines.push(end);
    if (vs.mouths.size > 64) for (const [k, e] of vs.mouths) if (e < this.e.now) vs.mouths.delete(k);
  }

  /**
   * Every sound a hazmat person makes.
   * @param {string} kind step | run | breath | chatter | contact | shout | panic | down | clear |
   *   swing | miss | death | fall
   * @param {{x:number,y:number,z:number}} pos @param {number} dist @param {boolean} occluded
   */
  hazmat(kind, pos, dist, occluded) {
    if (!this.ok) return;
    const HA = CONFIG.hazmats;
    const who = /** @type {any} */ (pos).who ?? -1;
    const V = VOICE[kind];
    // Breathing hard and talking don't happen at once either.
    if ((kind === 'breath' || kind === 'pant') && this._voices && (this._voices.mouths.get(who) || 0) > this.e.now) return;
    let t = this.e.now + 0.005;
    if (V) {
      t = this._voiceSlot(who, V, t);
      if (t < 0) return;
    }
    let end = V ? t + V.est : 0;
    // Someone's voice being used by something else: a shade too low, a shade slow.
    const wrong = !!(/** @type {any} */ (pos).wrong);
    const speaker = !!(/** @type {any} */ (pos).speaker);
    const mix = (gain, send) => (speaker ? this._speaker(gain * 0.5, t - this.e.now + 9) : this._hazMix(pos, dist, occluded, gain, send, 'sfx', t - this.e.now + 9));
    const j = this.e.rnd(0.85, 1.15);
    /** This person's voice. */
    const v = (/** @type {any} */ (pos).voice || 1) * ((/** @type {any} */ (pos).wrong) ? this.e.rnd(0.86, 0.93) : 1);
    switch (kind) {
      case 'step':
      case 'run': {
        const run = kind === 'run';
        const out = mix(HA.stepGain * (run ? 1.35 : 1), 0.15);
        // Rubber boot: a soft thud and a squeak; the suit crackles with every step.
        this._noiseBurst(t, out, 'lowpass', 190 * j, 0.8, 0.004, 0.8, run ? 0.1 : 0.14, 'brown');
        this._tone(t, out, 'sine', 70 * j, 45, 0.08, 0.004, 0.45, 0.1);
        if (this.e.rnd(0, 1) < 0.25) this._tone(t + 0.04, out, 'sine', 1100 * j, 1500, 0.05, 0.004, 0.05, 0.05);
        for (let i = 0; i < (run ? 4 : 3); i++) {
          this._noiseBurst(t + this.e.rnd(0, 0.12), out, 'bandpass', this.e.rnd(2600, 5200), 1.8, 0.002, this.e.rnd(0.12, 0.3), 0.03);
        }
        break;
      }
      case 'breath': {
        const out = mix(0.5, 0.05);
        // Respirator: a valve clicks, air drawn through the filter, pushed out through the valve.
        this._noiseBurst(t, out, 'bandpass', 3000, 6, 0.001, 0.25, 0.012);
        this._noiseBurst(t + 0.02, out, 'bandpass', 950 * j, 2.2, 0.35, 0.3, 0.45, 'pink');
        this._noiseBurst(t + 0.95, out, 'bandpass', 2600, 6, 0.001, 0.2, 0.01);
        this._noiseBurst(t + 0.97, out, 'bandpass', 620 * j, 1.8, 0.08, 0.35, 0.55, 'pink');
        break;
      }
      case 'chatter': {
        // They say something on the radio; most of the time someone answers (a different voice,
        // further away, more static).
        const out = mix(0.55, 0.3);
        end = this._radio(out, t, this.e.rnd(0.55, 0.8), Math.floor(this.e.rnd(2, 9)), v * this.e.rnd(0.96, 1.05));
        if (this.e.rnd(0, 1) < 0.65) {
          const at = end + this.e.rnd(0.4, 1.4);
          this._noiseBurst(at - 0.05, out, 'bandpass', 2800, 0.6, 0.01, 0.12, 0.15);
          end = this._radio(out, at, this.e.rnd(0.3, 0.5), Math.floor(this.e.rnd(2, 7)), this.e.rnd(0.8, 1.25));
        }
        break;
      }
      case 'clear': {
        const out = mix(0.55, 0.3);
        end = this._radio(out, t, 0.7, 2 + Math.floor(this.e.rnd(0, 3)), v);
        break;
      }
      case 'ack': {
        // "Copy, on our way": two words and a double click of the key.
        const out = mix(0.6, 0.3);
        end = this._radio(out, t, 0.75, 2 + Math.floor(this.e.rnd(0, 2)), v);
        for (const k of [0, 0.12]) this._tone(end + 0.1 + k, out, 'square', 1450, 1450, 0.01, 0.001, 0.05, 0.02);
        break;
      }
      case 'callout': {
        // Calling for help: fast, raised, a long burst; control answers.
        const out = mix(0.8, 0.35);
        end = this._radio(out, t, 0.9, 5 + Math.floor(this.e.rnd(0, 4)), v * 1.2);
        end = this._radio(out, end + this.e.rnd(0.35, 0.7), 0.45, 2, this.e.rnd(0.8, 0.95));
        break;
      }
      case 'murmur': {
        // A few words to the one beside them, through the mask.
        const out = mix(0.5, 0.15);
        end = this._murmur(out, t, this.e.rnd(0.24, 0.36), v);
        break;
      }
      case 'static': {
        // The radio crackling to itself: nobody there, or too far away.
        const out = mix(0.35, 0.2);
        const n = 3 + Math.floor(this.e.rnd(0, 6));
        for (let i = 0; i < n; i++) this._noiseBurst(t + this.e.rnd(0, 0.9), out, 'bandpass', this.e.rnd(1800, 4200), 1.5, 0.002, this.e.rnd(0.15, 0.4), this.e.rnd(0.02, 0.09));
        if (this.e.rnd(0, 1) < 0.5) end = this._radio(out, t + 0.4, 0.2, 2, this.e.rnd(0.8, 1.2));
        break;
      }
      case 'cough':
      case 'coughOpen': {
        // A cough (inside the mask: boxed-in and dull).
        const masked = kind === 'cough';
        const out = mix(masked ? 0.5 : 0.45, 0.15);
        const lp = this._filter('lowpass', masked ? 1100 : 3200, 0.8);
        lp.connect(out);
        const n = 1 + Math.floor(this.e.rnd(0, 3));
        for (let i = 0; i < n; i++) {
          const at = t + i * this.e.rnd(0.24, 0.36);
          this._noiseBurst(at, lp, 'bandpass', 650 * v * j, 1.1, 0.008, 0.9 * (1 - i * 0.2), 0.16, 'pink');
          this._tone(at, lp, 'sawtooth', 190 * v, 120 * v, 0.1, 0.005, 0.12, 0.1);
        }
        if (masked) this._noiseBurst(t + n * 0.3, out, 'bandpass', 3000, 6, 0.001, 0.2, 0.012);
        setTimeout(() => lp.disconnect(), 3000);
        break;
      }
      case 'pant': {
        // Out of breath inside the respirator: short, hard pulls through the filter.
        const out = mix(0.6, 0.05);
        for (let i = 0; i < 2; i++) {
          const at = t + i * 0.55;
          this._noiseBurst(at, out, 'bandpass', 3000, 6, 0.001, 0.25, 0.01);
          this._noiseBurst(at + 0.01, out, 'bandpass', 1050 * j, 2.2, 0.08, 0.45, 0.2, 'pink');
          this._noiseBurst(at + 0.3, out, 'bandpass', 700 * j, 1.8, 0.04, 0.5, 0.22, 'pink');
        }
        break;
      }
      case 'keys': {
        // Typing: a short run of keys.
        const out = mix(0.3, 0.05);
        const n = 3 + Math.floor(this.e.rnd(0, 5));
        for (let i = 0; i < n; i++) this._noiseBurst(t + i * this.e.rnd(0.06, 0.16), out, 'bandpass', this.e.rnd(2600, 4200), 3, 0.0008, this.e.rnd(0.3, 0.6), 0.012);
        break;
      }
      case 'shoe': {
        // Shoes on a hard floor.
        const out = mix(HA.stepGain * 0.8, 0.15);
        this._noiseBurst(t, out, 'bandpass', 3000 * j, 1.1, 0.001, 0.5, 0.04);
        this._tone(t, out, 'sine', 140 * j, 70, 0.04, 0.002, 0.35, 0.05);
        break;
      }
      case 'talk': {
        // Someone in a lab coat saying something, low, to someone.
        const out = mix(0.45, 0.2);
        end = this._radio(out, t, 0.6, Math.floor(this.e.rnd(3, 9)), v * this.e.rnd(0.95, 1.1), true);
        break;
      }
      case 'contact': {
        const out = mix(0.9, 0.35);
        if (!speaker) this._maskShout(out, t, 0.8, 1.15 * v, 0.55);
        end = this._radio(out, t + 0.3, 0.8, 3 + Math.floor(this.e.rnd(0, 3)), 1.15 * v);
        break;
      }
      case 'shout': {
        const out = mix(0.8, 0.35);
        this._maskShout(out, t, 0.7, v * this.e.rnd(1.05, 1.25), this.e.rnd(0.3, 0.6));
        break;
      }
      case 'panic': {
        const out = mix(1.0, 0.35);
        if (!speaker) this._maskShout(out, t, 0.9, 1.45 * v, 0.8);
        end = this._radio(out, t + 0.2, 0.9, 4 + Math.floor(this.e.rnd(0, 4)), 1.35 * v);
        break;
      }
      case 'down': {
        // On the radio: a burst of static, someone saying a name, again, louder; nothing back.
        const out = mix(0.9, 0.3);
        this._noiseBurst(t, out, 'bandpass', 2600, 0.5, 0.01, 0.45, 0.6);
        const said = this._radio(out, t + 0.5, 0.9, 3, 1.3 * v);
        end = this._radio(out, said + this.e.rnd(0.6, 1.0), 1.0, 2, 1.45 * v);
        this._noiseBurst(end + 0.3, out, 'bandpass', 2400, 0.6, 0.05, 0.12, 1.4);
        end += 1.8;
        break;
      }
      case 'swing': {
        const out = mix(0.6, 0.1);
        const src = this.e.noiseSource('white');
        const bp = this._filter('bandpass', 380, 2.5);
        bp.frequency.setValueAtTime(380, t + HA.windupSeconds * 0.6);
        bp.frequency.exponentialRampToValueAtTime(1500, t + HA.windupSeconds + 0.08);
        bp.frequency.exponentialRampToValueAtTime(500, t + HA.windupSeconds + 0.22);
        const g = this._env(t + HA.windupSeconds * 0.6, 0.12, 0.6, 0.18);
        src.connect(bp);
        bp.connect(g);
        g.connect(out);
        this._run(src, t, HA.windupSeconds + 0.4, [bp, g]);
        this._maskShout(out, t + HA.windupSeconds, 0.35, this.e.rnd(1, 1.2), 0.18);
        break;
      }
      case 'miss':
        break;
      case 'pistol':
      case 'rifle': {
        // A crack, the room answering, a thump in the chest; a rifle harder and longer.
        const rifle = kind === 'rifle';
        const out = mix(rifle ? 1.5 : 1.25, 0.65);
        this._noiseBurst(t, out, 'highpass', (rifle ? 2200 : 1700) * j, 0.7, 0.0008, 1.0, rifle ? 0.07 : 0.05);
        this._noiseBurst(t, out, 'lowpass', (rifle ? 900 : 700) * j, 0.8, 0.002, 0.9, rifle ? 0.32 : 0.22, 'brown');
        this._tone(t, out, 'sine', (rifle ? 140 : 170) * j, 42, 0.14, 0.001, 0.9, rifle ? 0.24 : 0.18);
        this._noiseBurst(t + 0.02, out, 'bandpass', 420 * j, 0.6, 0.03, 0.35, rifle ? 1.1 : 0.8, 'pink');
        break;
      }
      case 'reload': {
        // The magazine out, a new one in, the slide.
        const out = mix(0.55, 0.15);
        this._noiseBurst(t, out, 'bandpass', 2600 * j, 3, 0.001, 0.4, 0.03);
        this._tone(t + 0.35, out, 'square', 1700 * j, 1300, 0.02, 0.001, 0.08, 0.03);
        this._noiseBurst(t + 0.36, out, 'bandpass', 3100 * j, 3, 0.001, 0.6, 0.04);
        this._noiseBurst(t + 0.75, out, 'bandpass', 1900 * j, 2, 0.001, 0.7, 0.06);
        this._noiseBurst(t + 0.8, out, 'bandpass', 3600 * j, 4, 0.001, 0.5, 0.03);
        break;
      }
      case 'photo': {
        // The shutter, then the flash charging up again, a thin rising whine.
        const out = mix(0.6, 0.2);
        this._noiseBurst(t, out, 'bandpass', 2800, 4, 0.0005, 0.6, 0.015);
        this._noiseBurst(t + 0.05, out, 'bandpass', 2200, 4, 0.0005, 0.5, 0.02);
        this._tone(t + 0.15, out, 'sine', 2600, 8800, 1.2, 0.05, 0.035, 1.1);
        break;
      }
      case 'scan': {
        // A counter's clicks, never evenly spaced.
        const out = mix(0.5, 0.1);
        const n = 2 + Math.floor(this.e.rnd(0, 6));
        for (let i = 0; i < n; i++) this._noiseBurst(t + this.e.rnd(0, 0.45), out, 'bandpass', 3400 * j, 3, 0.0004, 0.8, 0.006);
        break;
      }
      case 'write': {
        // A pen on paper, a couple of strokes.
        const out = mix(0.28, 0.05);
        for (let i = 0; i < 2 + Math.floor(this.e.rnd(0, 2)); i++) {
          this._noiseBurst(t + i * this.e.rnd(0.18, 0.3), out, 'bandpass', this.e.rnd(2200, 3600), 2, 0.02, 0.5, this.e.rnd(0.1, 0.22), 'pink');
        }
        break;
      }
      case 'clatter': {
        // Something hard hitting the floor and skittering.
        const out = mix(0.8, 0.2);
        this._tone(t, out, 'sine', 2350 * j, 2300, 0.1, 0.001, 0.14, 0.2);
        this._tone(t, out, 'sine', 3900 * j, 3850, 0.08, 0.001, 0.06, 0.12);
        this._noiseBurst(t, out, 'bandpass', 1500, 2, 0.001, 0.5, 0.05);
        for (let i = 0; i < 4; i++) this._noiseBurst(t + 0.08 + i * this.e.rnd(0.05, 0.11), out, 'bandpass', 1900 * j, 4, 0.001, 0.14 * (1 - i * 0.2), 0.02);
        break;
      }
      case 'death': {
        // Every one different (see _deathCry).
        const out = mix(1.15, 0.45);
        end = this._deathCry(out, t, v, !!(/** @type {any} */ (pos).open), /** @type {any} */ (pos).by || '');
        break;
      }
      case 'mutter': {
        // Talking to themselves: low, fast, rising and falling, going nowhere.
        const out = mix(0.45, 0.2);
        let at = t;
        const n = 5 + Math.floor(this.e.rnd(0, 7));
        for (let i = 0; i < n; i++) {
          const dur = this.e.rnd(0.06, 0.16);
          this._maskShout(out, at, 0.22 * this.e.rnd(0.6, 1), v * this.e.rnd(0.7, 0.95), dur);
          at += dur + this.e.rnd(0.02, i % 4 === 3 ? 0.4 : 0.08);
        }
        end = at;
        break;
      }
      case 'laugh': {
        // A laugh that isn't right: breathy bursts climbing, then cut off.
        const out = mix(0.55, 0.3);
        let at = t;
        const n = 4 + Math.floor(this.e.rnd(0, 6));
        for (let i = 0; i < n; i++) {
          this._cry(out, at, { f0: 170 * v * (1 + i * 0.05), dur: this.e.rnd(0.07, 0.12), curve: [1.2, 0.9], vowel: [700, 1150, 2600], rough: 0.7, vib: 0.02, level: 0.45, open: !!(/** @type {any} */ (pos).open) });
          at += this.e.rnd(0.11, 0.17);
        }
        end = at;
        break;
      }
      case 'sob': {
        const out = mix(0.45, 0.25);
        let at = t;
        for (let i = 0; i < 3 + Math.floor(this.e.rnd(0, 3)); i++) {
          at = this._cry(out, at, { f0: 210 * v, dur: this.e.rnd(0.2, 0.35), curve: [1, 1.25, 0.85], vowel: [340, 820, 2500], rough: 0.2, vib: 0.09, level: 0.35 });
          this._noiseBurst(at + 0.02, out, 'bandpass', 1400, 2, 0.08, 0.25, 0.1, 'pink');
          at += this.e.rnd(0.18, 0.4);
        }
        end = at;
        break;
      }
      case 'spray': {
        // A can of paint: the rattle, then the hiss in bursts.
        const out = mix(0.5, 0.15);
        for (let i = 0; i < 6; i++) this._noiseBurst(t + i * 0.05, out, 'bandpass', 2800, 5, 0.001, 0.25, 0.015);
        let at = t + 0.45;
        for (let i = 0; i < 3; i++) {
          const dur = this.e.rnd(0.35, 0.6);
          this._noiseBurst(at, out, 'highpass', 5200, 0.7, 0.03, 0.35, dur);
          at += dur + this.e.rnd(0.1, 0.25);
        }
        break;
      }
      case 'throw': {
        const out = mix(0.4, 0.1);
        this._noiseBurst(t, out, 'bandpass', 700, 1.2, 0.08, 0.3, 0.15, 'pink');
        break;
      }
      case 'drag': {
        // A body in a suit, scraped over the floor.
        const out = mix(0.45, 0.1);
        this._noiseBurst(t, out, 'lowpass', 420, 0.8, 0.12, 0.5, 0.7, 'brown');
        this._noiseBurst(t + 0.1, out, 'bandpass', 1600, 1.5, 0.1, 0.18, 0.5, 'pink');
        break;
      }
      case 'aid': {
        // A dressing: tape torn off the roll, the wrapper, pressed down.
        const out = mix(0.55, 0.1);
        let at = t;
        for (let i = 0; i < 2; i++) {
          const n = 10 + Math.floor(this.e.rnd(0, 8));
          for (let k = 0; k < n; k++) this._noiseBurst(at + k * this.e.rnd(0.008, 0.016), out, 'bandpass', this.e.rnd(2200, 4200), 2, 0.001, this.e.rnd(0.2, 0.45), 0.012);
          at += n * 0.012 + this.e.rnd(0.3, 0.7);
        }
        this._noiseBurst(at, out, 'bandpass', 1800, 1, 0.03, 0.25, 0.3, 'pink');
        break;
      }
      case 'gore': {
        // Something torn off: a wet rip, a crack of bone, a splatter.
        const out = mix(1.1, 0.3);
        this._noiseBurst(t, out, 'lowpass', 520 * j, 1.2, 0.005, 0.9, 0.22, 'brown');
        this._noiseBurst(t, out, 'bandpass', 900 * j, 2.2, 0.01, 0.6, 0.3, 'pink');
        for (let i = 0; i < 3; i++) this._noiseBurst(t + this.e.rnd(0, 0.06), out, 'bandpass', this.e.rnd(1800, 3200), 5, 0.0005, 0.7, 0.015);
        for (let i = 0; i < 6; i++) this._noiseBurst(t + 0.12 + this.e.rnd(0, 0.4), out, 'bandpass', this.e.rnd(500, 1400), 3, 0.003, this.e.rnd(0.15, 0.35), 0.05, 'pink');
        break;
      }
      case 'fall': {
        const out = mix(1.0, 0.25);
        this._tone(t, out, 'sine', 62 * j, 34, 0.25, 0.005, 0.9, 0.35);
        this._noiseBurst(t, out, 'lowpass', 240, 0.8, 0.004, 0.8, 0.25, 'brown');
        this._noiseBurst(t + 0.01, out, 'bandpass', 3800, 1.2, 0.003, 0.3, 0.12);
        break;
      }
      default:
        break;
    }
    if (wrong) {
      // Under it, a low wet rattle; after it, a single click.
      const out = mix(0.5, 0.35);
      this._noiseBurst(t, out, 'lowpass', 110, 1.2, 0.3, 0.28, Math.max(0.5, end - t), 'brown');
      this._tone(end + this.e.rnd(0.25, 0.6), out, 'sine', this.e.rnd(820, 1000), 420, 0.022, 0.0008, 0.5, 0.028);
    }
    if (V) this._voiceDone(who, V, end);
  }

  /**
   * A blow landing: the pipe's ring and what it hit (a bullet: a wet thwack, no ring).
   * @param {'tall'|'strider'} kind @param {{x:number,y:number,z:number}} pos @param {number} dist
   * @param {string} [gun] what it was hit with, if a gun
   */
  impact(kind, pos, dist, gun = '') {
    if (!this.ok) return;
    const t = this.e.now + 0.003;
    const out = this._hazMix(pos, dist, false, 1.1, 0.4, 'entity');
    const j = this.e.rnd(0.9, 1.1);
    if (gun) {
      this._noiseBurst(t, out, 'bandpass', 950 * j, 1.2, 0.001, 0.8, 0.07);
      this._tone(t, out, 'sine', 90 * j, 45, 0.1, 0.002, 0.6, 0.12);
      if (kind === 'strider') for (let i = 0; i < 3; i++) this._noiseBurst(t + this.e.rnd(0, 0.03), out, 'bandpass', this.e.rnd(2400, 4200), 5, 0.0005, 0.5, 0.012);
      return;
    }
    this._tone(t, out, 'sine', 95 * j, 42, 0.16, 0.002, 0.9, 0.22);
    this._noiseBurst(t, out, 'lowpass', 420, 0.7, 0.002, 0.8, 0.14, 'brown');
    // Metal ringing (inharmonic partials of a bar).
    for (const [f, a] of [[870, 0.12], [2390, 0.06], [4680, 0.03]]) this._tone(t, out, 'sine', f * j, f * j * 0.995, 0.4, 0.001, a, 0.45);
    if (kind === 'strider') {
      // Something brittle cracking under it, and a wet give.
      for (let i = 0; i < 5; i++) this._noiseBurst(t + this.e.rnd(0, 0.05), out, 'bandpass', this.e.rnd(2200, 4200), 5, 0.0005, 0.6, 0.012);
      this._noiseBurst(t + 0.02, out, 'bandpass', 650, 3, 0.005, 0.5, 0.12, 'pink');
    } else {
      this._noiseBurst(t + 0.005, out, 'bandpass', 1700, 3, 0.001, 0.45, 0.025);
    }
  }

  /** The Tall One, hit: a wet crack and a low, furious groan. @param {{x:number,y:number,z:number}} pos */
  tallHurt(pos) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.02;
    const mix = this._mix('entity', 0.5, 1.1, pos, { hrtf: true, ref: 4, rolloff: 0.8, max: 200 });
    for (let i = 0; i < 4; i++) this._noiseBurst(t + i * this.e.rnd(0.02, 0.05), mix, 'bandpass', this.e.rnd(1700, 3000), 6, 0.001, 0.45, 0.02);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(78, t + 0.05);
    o.frequency.linearRampToValueAtTime(52, t + 0.8);
    const f = this._filter('lowpass', 520, 5);
    const g = this._env(t + 0.05, 0.08, 0.6, 0.75);
    o.connect(f);
    f.connect(g);
    g.connect(mix);
    this._run(o, t + 0.05, 0.9, [f, g]);
    this._noiseBurst(t + 0.1, mix, 'bandpass', 480, 1.4, 0.1, 0.35, 0.5, 'pink');
  }

  /**
   * A Strider striking: a burst of fast wet clicks, the rush of the claws coming down, a crack.
   * @param {{x:number,y:number,z:number}} pos @param {number} dist
   */
  striderStrike(pos, dist) {
    if (!this.ok) return;
    const t = this.e.now + 0.005;
    const out = this._hazMix(pos, dist, false, 1.1, 0.4, 'entity');
    for (let i = 0; i < 12; i++) this._noiseBurst(t + i * this.e.rnd(0.012, 0.025), out, 'bandpass', this.e.rnd(2200, 4400), 6, 0.0005, 0.55, 0.012);
    const src = this.e.noiseSource('white');
    const bp = this._filter('bandpass', 500, 1.8);
    bp.frequency.setValueAtTime(500, t + 0.12);
    bp.frequency.exponentialRampToValueAtTime(2600, t + 0.3);
    const g = this._env(t + 0.12, 0.15, 0.55, 0.1);
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    this._run(src, t, 0.5, [bp, g]);
    this._noiseBurst(t + 0.3, out, 'bandpass', 1500, 3, 0.001, 0.8, 0.05);
    this._tone(t + 0.3, out, 'sine', 110, 40, 0.15, 0.002, 0.7, 0.2);
  }

  /** A Strider, hit: a shrill chittering whine. @param {{x:number,y:number,z:number}} pos */
  striderHurt(pos) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('entity', 0.45, A.strider.rushGain * 0.9, pos, { hrtf: true, ref: 4, rolloff: 0.85, max: 180 });
    for (let i = 0; i < 9; i++) {
      this._tone(t + i * 0.034, mix, 'sine', this.e.rnd(1100, 1500), 600, 0.02, 0.0005, 0.6, 0.022);
    }
    this._tone(t + 0.05, mix, 'sawtooth', 1700, 2900, 0.35, 0.02, 0.18, 0.4);
    this._cry(mix, t + 0.08, { f0: this.e.rnd(600, 820), dur: this.e.rnd(0.4, 0.65), curve: [1, 1.4, 0.9], vowel: [320, 2300, 3000], rough: 0.6, vib: 0.1, level: 0.35, open: true });
  }

  /** A Strider dying: clicks slowing to nothing, a sagging groan, a wet collapse. @param {{x:number,y:number,z:number}} pos */
  striderDeath(pos) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('entity', 0.5, A.strider.rushGain, pos, { hrtf: true, ref: 4, rolloff: 0.85, max: 200 }, 8);
    let at = t;
    for (let i = 0; i < 16; i++) {
      this._tone(at, mix, 'sine', this.e.rnd(700, 950) * (1 - i * 0.025), 380, 0.025, 0.0008, 0.5 * (1 - i / 18), 0.03);
      at += 0.03 + i * i * 0.004;
    }
    this._tone(t, mix, 'sawtooth', 900, 260, 1.4, 0.02, 0.2, 1.4);
    this._noiseBurst(t + 0.5, mix, 'lowpass', 500, 0.8, 0.02, 0.6, 0.5, 'brown');
    this._noiseBurst(t + 0.55, mix, 'bandpass', 700, 2, 0.01, 0.4, 0.3, 'pink');
    // A long wail falling away, and what's left bubbling.
    const end = this._cry(mix, t + 0.1, { f0: this.e.rnd(300, 420), dur: this.e.rnd(1.8, 2.6), curve: [1.3, 1.2, 0.9, 0.6, 0.4], vowel: [340, 820, 2500], rough: 0.7, vib: 0.08, level: 0.45, open: true });
    this._gurgle(mix, end - 0.6, 1.4, 0.4);
  }

  // ------------------------------------------------------------------------------------------
  // Striders
  // ------------------------------------------------------------------------------------------

  /** Spatial sub-mix for a Strider sound, with a lowpass that closes with distance. */
  _striderMix(pos, dist, gain, send = 0.3) {
    const SA = A.strider;
    const k = Math.min(1, dist / SA.maxDistance);
    const lp = this._filter('lowpass', SA.lowpassNear * Math.pow(SA.lowpassFar / SA.lowpassNear, Math.sqrt(k)), 0.6);
    const mix = this._mix('entity', send, gain, pos, { hrtf: true, ref: SA.refDistance, rolloff: SA.rolloff, max: SA.maxDistance });
    lp.connect(mix);
    setTimeout(() => lp.disconnect(), 6000);
    return lp;
  }

  /**
   * A Strider claw landing: two dry clicks of claw tips on carpet backing and a wet tap.
   * @param {{x:number,y:number,z:number}} pos @param {number} dist @param {boolean} rush
   */
  striderStep(pos, dist, rush) {
    if (!this.ok) return;
    const t = this.e.now + 0.003;
    const out = this._striderMix(pos, dist, A.strider.stepGain * (rush ? 1.25 : 1), 0.2);
    const j = this.e.rnd(0.85, 1.2);
    this._noiseBurst(t, out, 'bandpass', 3800 * j, 5, 0.0008, 0.9, 0.012);
    this._noiseBurst(t + this.e.rnd(0.008, 0.022), out, 'bandpass', 2500 * j, 4, 0.0008, 0.55, 0.016);
    this._noiseBurst(t, out, 'lowpass', 520 * j, 0.7, 0.002, 0.35, 0.05, 'pink');
    if (rush) this._tone(t, out, 'sine', 170 * j, 80, 0.05, 0.002, 0.3, 0.06);
    // Now and then a joint pops, like a knuckle.
    if (this.e.rnd(0, 1) < 0.12) {
      const at = t + this.e.rnd(0.05, 0.2);
      this._noiseBurst(at, out, 'bandpass', this.e.rnd(1100, 2000), 3, 0.0005, 0.7, 0.01);
      this._noiseBurst(at + this.e.rnd(0.015, 0.03), out, 'bandpass', this.e.rnd(1400, 2400), 3, 0.0005, 0.5, 0.01);
    }
  }

  /**
   * The Strider, to itself: never the same thing twice running. A broken imitation of a person
   * talking (sometimes a radio's squelch, made with its mouth), slow wet breathing through too
   * many teeth, a low moan in two voices that beat against each other, its teeth chattering over
   * a grinding, a thin keening like something crying far off, or a stuttering breathy chuckle.
   * @param {{x:number,y:number,z:number}} pos @param {number} dist
   */
  striderVoice(pos, dist) {
    if (!this.ok) return;
    const r = (lo, hi) => this.e.rnd(lo, hi);
    const t = this.e.now + 0.02;
    const out = this._striderMix(pos, dist, A.strider.voiceGain, 0.6);
    let k = Math.floor(r(0, 6));
    if (k === this._lastStriderVoice) k = (k + 1 + Math.floor(r(0, 5))) % 6;
    this._lastStriderVoice = k;
    const VOWELS = [[700, 1100, 2600], [320, 2200, 2900], [340, 800, 2400], [600, 1000, 2400], [520, 1700, 2400]];
    switch (k) {
      case 0: {
        // Mimicry: syllables like a person's, whispered and voiced by turns, pitched wrong.
        if (r(0, 1) < 0.35) this._noiseBurst(t, out, 'bandpass', 2400, 0.9, 0.002, 0.3, 0.05);
        let at = t + 0.1;
        const n = 4 + Math.floor(r(0, 7));
        for (let i = 0; i < n; i++) {
          const vw = VOWELS[Math.floor(r(0, VOWELS.length))];
          const dur = r(0.08, 0.22);
          const warp = r(0.65, 1.35);
          if (r(0, 1) < 0.45) {
            this._cry(out, at, { f0: r(85, 150), dur, curve: [1, r(0.7, 1.4)], vowel: vw.map((x) => x * warp), rough: 0.8, vib: 0.1, level: 0.5, open: true });
          } else {
            for (let fi = 0; fi < 2; fi++) this._noiseBurst(at, out, 'bandpass', vw[fi + 1] * warp, 9, 0.02, 0.45 - fi * 0.15, dur, 'pink');
          }
          at += dur + r(0.03, i % 3 === 2 ? 0.5 : 0.14);
        }
        break;
      }
      case 1: {
        // Breathing: slow, wet, through a mouth full of teeth.
        let at = t;
        for (let i = 0; i < 2 + Math.floor(r(0, 2)); i++) {
          const inh = r(0.7, 1.2);
          const src = this.e.noiseSource('pink');
          const bp = this._filter('bandpass', 600, 3);
          bp.frequency.setValueAtTime(600, at);
          bp.frequency.exponentialRampToValueAtTime(r(1300, 1800), at + inh);
          const g = this._env(at, inh * 0.8, 0.45, inh * 0.35);
          src.connect(bp);
          bp.connect(g);
          g.connect(out);
          this._run(src, at, inh * 1.2, [bp, g]);
          at += inh + r(0.1, 0.3);
          this._rattle(out, at, 0.5);
          at += r(1.0, 1.6);
        }
        break;
      }
      case 2: {
        // A moan, like a man's but too low and too long, in two voices that don't agree.
        const f0 = r(65, 105);
        const dur = r(1.6, 2.8);
        const curve = [1, r(1.0, 1.2), r(0.85, 1.0), r(1.05, 1.25), r(0.7, 0.9), 0.6];
        this._cry(out, t, { f0, dur, curve, vowel: VOWELS[2], rough: 0.55, vib: 0.02, level: 0.6, open: true, attack: dur * 0.6, cut: true });
        this._cry(out, t + 0.05, { f0: f0 * r(1.05, 1.07), dur: dur - 0.05, curve, vowel: VOWELS[3], rough: 0.3, vib: 0.03, level: 0.35, open: true, attack: dur * 0.6, cut: true });
        break;
      }
      case 3: {
        // Teeth chattering in bursts, over a grinding.
        let at = t;
        for (let b = 0; b < 2 + Math.floor(r(0, 3)); b++) {
          const n = 8 + Math.floor(r(0, 14));
          for (let i = 0; i < n; i++) {
            this._noiseBurst(at, out, 'bandpass', r(2800, 5200), 8, 0.0004, r(0.35, 0.8), 0.006);
            at += r(0.018, 0.045);
          }
          at += r(0.15, 0.5);
        }
        this._noiseBurst(t, out, 'bandpass', r(160, 260), 4, 0.2, 0.4, at - t, 'brown');
        break;
      }
      case 4: {
        // Keening: thin and high, like something crying a long way off. Then a single click.
        const dur = r(1.2, 2.2);
        const end = this._cry(out, t, { f0: r(480, 720), dur, curve: [1, 1.12, 1.04, r(1.1, 1.25), 0.85], vowel: VOWELS[1], rough: 0.08, vib: 0.06, level: 0.32, open: true, attack: 0.4 });
        this._tone(end + r(0.3, 0.8), out, 'sine', r(850, 1000), 420, 0.022, 0.0008, 0.6, 0.028);
        break;
      }
      default: {
        // A chuckle that's all wrong: stuttering breathy bursts falling in pitch.
        let at = t;
        const n = 5 + Math.floor(r(0, 5));
        const f0 = r(110, 170);
        for (let i = 0; i < n; i++) {
          this._cry(out, at, { f0: f0 * (1 - i * 0.04), dur: r(0.06, 0.11), curve: [1.1, 0.9], vowel: VOWELS[3], rough: 0.75, vib: 0.02, level: 0.5, open: true });
          at += r(0.1, 0.17);
        }
      }
    }
  }

  /**
   * The Strider's warning: it has heard something. Tongue-clicks that start slow and quicken
   * (echolocation it doesn't need), over a wet rattle in its throat.
   * @param {{x:number,y:number,z:number}} pos @param {number} seconds
   */
  striderClicks(pos, seconds) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const mix = this._mix('entity', 0.55, A.strider.clickGain, pos, { hrtf: true, ref: 3, rolloff: 0.9, max: 140 }, seconds + 5);
    let at = t;
    let n = 0;
    while (at < t + seconds && n < 36) {
      const u = (at - t) / seconds;
      this._tone(at, mix, 'sine', this.e.rnd(760, 980), 420, 0.022, 0.0008, 0.55, 0.028);
      if (n % 2 === 0) this._noiseBurst(at, mix, 'bandpass', this.e.rnd(1600, 2600), 7, 0.0005, 0.8, 0.006);
      // A stutter; a wet pop of the tongue.
      if (this.e.rnd(0, 1) < 0.2) this._tone(at + 0.018, mix, 'sine', this.e.rnd(700, 900), 400, 0.02, 0.0008, 0.4, 0.024);
      if (this.e.rnd(0, 1) < 0.15) this._tone(at + 0.03, mix, 'sine', this.e.rnd(380, 460), 110, 0.05, 0.002, 0.35, 0.05);
      at += 1 / (2.8 + 13 * u * u) * this.e.rnd(0.8, 1.25);
      n++;
    }
    // A drone under it all, two notes a hair apart, beating.
    {
      const ctx = /** @type {AudioContext} */ (this.e.ctx);
      const lp = this._filter('lowpass', 240, 1.2);
      const g = this._env(t, seconds * 0.5, 0.3, seconds * 0.8);
      lp.connect(g);
      g.connect(mix);
      const base = this.e.rnd(36, 42);
      for (const m of [1, this.e.rnd(1.05, 1.07)]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = base * m;
        o.connect(lp);
        this._run(o, t, seconds * 1.3 + 0.1, []);
      }
      setTimeout(() => { lp.disconnect(); g.disconnect(); }, (seconds * 1.3 + 1) * 1000);
    }
    // Throat rattle.
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(34, t);
    o.frequency.linearRampToValueAtTime(46, t + seconds);
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 23;
    const lg = ctx.createGain();
    lg.gain.value = 0.5;
    const am = ctx.createGain();
    am.gain.value = 0.5;
    lfo.connect(lg);
    lg.connect(am.gain);
    const f = this._filter('lowpass', 300, 3);
    const g = this._env(t, seconds * 0.4, 0.4, seconds * 0.7);
    o.connect(am);
    am.connect(f);
    f.connect(g);
    g.connect(mix);
    this._run(o, t, seconds * 1.1 + 0.1, [am, f, g]);
    this._run(lfo, t, seconds * 1.1 + 0.1, [lg]);
  }

  /** It heard you again: a sharp double click, closer together. @param {{x:number,y:number,z:number}} pos */
  striderHear(pos) {
    if (!this.ok) return;
    const now = this.e.now + 0.005;
    const mix = this._mix('entity', 0.4, A.strider.clickGain * 1.2, pos, { hrtf: true, ref: 3, rolloff: 0.9, max: 140 });
    // A wet sniff, twice, then the clicks.
    for (let i = 0; i < 2; i++) this._noiseBurst(now + i * 0.13, mix, 'bandpass', this.e.rnd(1200, 1700), 2, 0.07, 0.4, 0.06, 'pink');
    const t = now + 0.3;
    for (let i = 0; i < 3; i++) {
      this._tone(t + i * 0.055, mix, 'sine', this.e.rnd(900, 1100), 480, 0.02, 0.0006, 0.7, 0.025);
      this._noiseBurst(t + i * 0.055, mix, 'bandpass', 2800, 6, 0.0005, 0.9, 0.006);
    }
  }

  /**
   * The rush: a thin shriek over a hiss, with a chatter of claws.
   * @param {{x:number,y:number,z:number}} pos
   */
  striderRush(pos) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.01;
    const mix = this._mix('entity', 0.5, A.strider.rushGain, pos, { hrtf: true, ref: 4, rolloff: 0.8, max: 220 });
    // Hiss rising.
    const src = this.e.noiseSource('white');
    const bp = this._filter('bandpass', 1800, 1.4);
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(5200, t + 0.7);
    const hg = this._env(t, 0.04, 0.55, 0.9);
    src.connect(bp);
    bp.connect(hg);
    hg.connect(mix);
    this._run(src, t, 1.0, [bp, hg]);
    // Shriek: detuned saws with a fast vibrato through a narrow band.
    const band = this._filter('bandpass', 1900, 3);
    const sg = this._env(t + 0.05, 0.06, 0.4, 0.85);
    band.connect(sg);
    sg.connect(mix);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 17;
    const depth = ctx.createGain();
    depth.gain.value = 45;
    lfo.connect(depth);
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const f0 = 880 + i * 140;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f0 * 1.55, t + 0.8);
      o.detune.value = (i - 1) * 30;
      depth.connect(o.frequency);
      o.connect(band);
      this._run(o, t + 0.05, 0.95, []);
    }
    this._run(lfo, t, 1.05, [depth, band, sg]);
    for (let i = 0; i < 10; i++) {
      this._noiseBurst(t + i * this.e.rnd(0.025, 0.05), mix, 'bandpass', this.e.rnd(2800, 4200), 5, 0.0006, 0.6, 0.008);
    }
    // Something like a person screaming inside it, and a roar under that.
    this._cry(mix, t + 0.04, { f0: this.e.rnd(420, 560), dur: 0.9, curve: [0.8, 1.2, 1.5, 1.4], vowel: [850, 1220, 2800], rough: 0.85, vib: 0.08, level: 0.45, open: true });
    this._cry(mix, t, { f0: this.e.rnd(55, 75), dur: 0.95, curve: [1, 1.3, 1.1], vowel: [600, 1000, 2400], rough: 1, vib: 0.03, level: 0.55, open: true });
  }

  /**
   * Sinew creaking under load: a stick-slip squeal through a narrow band.
   * @param {{x:number,y:number,z:number}} pos @param {number} dist
   */
  striderCreak(pos, dist) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.01;
    const dur = this.e.rnd(0.35, 0.9);
    const out = this._striderMix(pos, dist, 0.5, 0.35);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const curve = new Float32Array(20);
    let f = this.e.rnd(55, 110);
    for (let i = 0; i < curve.length; i++) {
      f = Math.max(35, Math.min(160, f + this.e.rnd(-18, 18)));
      curve[i] = f;
    }
    o.frequency.setValueCurveAtTime(curve, t, dur);
    const bp = this._filter('bandpass', this.e.rnd(700, 1500), 5);
    const g = this._env(t, 0.06, 0.5, dur);
    o.connect(bp);
    bp.connect(g);
    g.connect(out);
    this._run(o, t, dur + 0.1, [bp, g]);
  }

  /**
   * A drop of something thick hitting the carpet: a small upward "plip".
   * @param {{x:number,y:number,z:number}} pos @param {number} dist
   */
  drip(pos, dist) {
    if (!this.ok) return;
    const t = this.e.now + 0.01;
    const out = this._striderMix(pos, dist, 0.42, 0.5);
    const f0 = this.e.rnd(700, 1000);
    this._tone(t, out, 'sine', f0, f0 * 2.6, 0.035, 0.001, 0.6, 0.06);
    this._noiseBurst(t, out, 'highpass', 3800, 0.7, 0.0005, 0.2, 0.004);
  }

  /**
   * Director set piece: something skitters through the ceiling void, right over your head.
   * The source slides from `from` to `to` over `seconds`, muffled by the tiles.
   * @param {{x:number,y:number,z:number}} from @param {{x:number,y:number,z:number}} to
   * @param {number} seconds
   */
  ceilingSkitter(from, to, seconds) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.02;
    const p = this.e.panner(from.x, from.y, from.z, { hrtf: true, ref: 2, rolloff: 1, max: 60 });
    if (p.positionX) {
      p.positionX.setValueAtTime(from.x, t);
      p.positionY.setValueAtTime(from.y, t);
      p.positionZ.setValueAtTime(from.z, t);
      p.positionX.linearRampToValueAtTime(to.x, t + seconds);
      p.positionY.linearRampToValueAtTime(to.y, t + seconds);
      p.positionZ.linearRampToValueAtTime(to.z, t + seconds);
    }
    const g = ctx.createGain();
    g.gain.value = 1.1;
    const lp = this._filter('lowpass', 2600, 0.7);
    lp.connect(g);
    g.connect(p);
    this.e.out(p, 'entity', 0.4);
    const n = Math.floor(seconds * 15);
    for (let i = 0; i < n; i++) {
      const at = t + (i / n) * seconds + this.e.rnd(0, 0.03);
      this._noiseBurst(at, lp, 'bandpass', this.e.rnd(2400, 4200), 5, 0.0008, this.e.rnd(0.35, 0.9), 0.01);
      if (i % 4 === 0) this._noiseBurst(at, lp, 'lowpass', 260, 0.7, 0.002, 0.55, 0.07, 'brown');
    }
    // The tile grid flexing under it.
    this._noiseBurst(t + seconds * 0.4, lp, 'bandpass', 900, 3, 0.05, 0.3, 0.4, 'pink');
    setTimeout(() => { lp.disconnect(); g.disconnect(); p.disconnect(); }, (seconds + 1.5) * 1000);
  }

  /** A panel dying near the entity: a small glassy tink and a clipped buzz. */
  panelOut(pos) {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('sfx', 0.25, 0.45, pos, { ref: 3, rolloff: 1.2 });
    this._tone(t, mix, 'triangle', 3100, 2800, 0.04, 0.001, 0.25, 0.08);
    this._noiseBurst(t, mix, 'bandpass', 120, 8, 0.001, 0.6, 0.12);
  }

  // ------------------------------------------------------------------------------------------
  // World events
  // ------------------------------------------------------------------------------------------

  /**
   * Distant, reverberant event somewhere in the maze.
   * @param {'thud'|'scrape'|'voice'|'door'|'clicks'} kind
   * @param {{x:number,y:number,z:number}} pos
   */
  distant(kind, pos) {
    if (!this.ok) return;
    const t = this.e.now + 0.02;
    const lp = this._filter('lowpass', 1300, 0.5);
    const mix = this._mix('ambience', 0.9, A.distant.gain, pos, { ref: 6, rolloff: 0.9, max: 120 });
    lp.connect(mix);
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    if (kind === 'thud') {
      this._tone(t, lp, 'sine', 70, 34, 0.3, 0.01, 1.0, 0.8);
      this._noiseBurst(t, lp, 'lowpass', 180, 0.7, 0.01, 0.8, 0.5, 'brown');
    } else if (kind === 'scrape') {
      const src = this.e.noiseSource('white');
      const bp = this._filter('bandpass', 1400, 11);
      bp.frequency.setValueAtTime(1500, t);
      bp.frequency.exponentialRampToValueAtTime(520, t + 1.6);
      const g = this._env(t, 0.25, 0.9, 1.5);
      src.connect(bp);
      bp.connect(g);
      g.connect(lp);
      this._run(src, t, 1.9, [bp, g]);
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(190, t);
      o.frequency.linearRampToValueAtTime(150, t + 1.6);
      const f2 = this._filter('bandpass', 900, 8);
      const g2 = this._env(t, 0.3, 0.12, 1.4);
      o.connect(f2);
      f2.connect(g2);
      g2.connect(lp);
      this._run(o, t, 1.9, [f2, g2]);
    } else if (kind === 'voice') {
      this.voice(lp, t, this.e.rnd(0.7, 1));
    } else if (kind === 'clicks') {
      // Something far off, listening.
      let at = t;
      for (let i = 0; i < 12; i++) {
        this._tone(at, lp, 'sine', this.e.rnd(700, 900), 420, 0.022, 0.001, 0.5, 0.03);
        at += 1 / (3 + i * 1.1);
      }
    } else {
      this.doorSlamInto(lp, t, 1);
    }
    setTimeout(() => lp.disconnect(), 8000);
  }

  /**
   * Indistinct voice: noise through vowel formant filters, chopped into syllables. Always too
   * far and muffled to make out.
   * @param {AudioNode} dest @param {number} t @param {number} level
   */
  voice(dest, t, level) {
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const vowels = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [570, 840, 2410]];
    const syllables = 3 + Math.floor(this.e.rnd(0, 4));
    let at = t;
    for (let s = 0; s < syllables; s++) {
      const v = vowels[Math.floor(this.e.rnd(0, vowels.length))];
      const dur = this.e.rnd(0.12, 0.3);
      const src = this.e.noiseSource('pink');
      const g = this._env(at, 0.04, level, dur);
      const parts = [];
      for (let f = 0; f < 3; f++) {
        const bp = this._filter('bandpass', v[f] * this.e.rnd(0.9, 1.1), 9 + f * 3);
        const fg = ctx.createGain();
        fg.gain.value = [1, 0.5, 0.25][f];
        src.connect(bp);
        bp.connect(fg);
        fg.connect(g);
        parts.push(bp, fg);
      }
      g.connect(dest);
      this._run(src, at, dur + 0.1, [...parts, g]);
      at += dur + this.e.rnd(0.04, 0.2);
    }
  }

  /** @param {AudioNode} dest @param {number} t @param {number} level */
  doorSlamInto(dest, t, level) {
    this._noiseBurst(t, dest, 'bandpass', 2600, 4, 0.001, 0.4 * level, 0.03);
    this._tone(t + 0.04, dest, 'sine', 95, 42, 0.18, 0.004, 1.0 * level, 0.5);
    this._noiseBurst(t + 0.04, dest, 'lowpass', 400, 0.8, 0.003, 0.9 * level, 0.35, 'brown');
    for (let i = 0; i < 4; i++) this._noiseBurst(t + 0.12 + i * 0.05, dest, 'bandpass', 1800, 5, 0.001, 0.12 * level * (1 - i * 0.2), 0.02);
  }

  /** Director set piece: a door slams somewhere nearby-ish. */
  doorSlam(pos) {
    if (!this.ok) return;
    const mix = this._mix('ambience', 1.0, 1.3, pos, { ref: 8, rolloff: 0.8, max: 150 });
    this.doorSlamInto(mix, this.e.now + 0.01, 1);
  }

  /** Lights shutting off: the relay clunk of a breaker. */
  breaker(pos) {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('sfx', 0.6, 0.9, pos, { ref: 6, rolloff: 0.8 });
    this._tone(t, mix, 'square', 140, 60, 0.05, 0.001, 0.45, 0.12);
    this._noiseBurst(t, mix, 'lowpass', 900, 0.8, 0.001, 0.6, 0.08);
  }

  // ------------------------------------------------------------------------------------------
  // Hallucinations
  // ------------------------------------------------------------------------------------------

  /** A whisper panned hard to one side. @param {number} pan −1..1 */
  whisper(pan) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.02;
    const sp = ctx.createStereoPanner();
    sp.pan.value = pan;
    const hp = this._filter('highpass', 1200, 0.6);
    const g = ctx.createGain();
    g.gain.value = 0.55;
    hp.connect(g);
    g.connect(sp);
    this.e.out(sp, 'sfx', 0.3);
    // Whispered syllables: breathy noise shaped by high formants.
    let at = t;
    const n = 4 + Math.floor(this.e.rnd(0, 5));
    for (let i = 0; i < n; i++) {
      const dur = this.e.rnd(0.08, 0.2);
      this._noiseBurst(at, hp, 'bandpass', this.e.rnd(2200, 4800), 5, 0.03, this.e.rnd(0.3, 0.8), dur, 'pink');
      at += dur + this.e.rnd(0.02, 0.12);
    }
    setTimeout(() => { hp.disconnect(); g.disconnect(); sp.disconnect(); }, (at - t) * 1000 + 1500);
  }

  // ------------------------------------------------------------------------------------------
  // Items, UI, endings
  // ------------------------------------------------------------------------------------------

  /** Paper rustle: a crinkle of short high noise bursts. */
  paper() {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('sfx', 0.1, 0.5);
    for (let i = 0; i < 9; i++) {
      this._noiseBurst(t + i * this.e.rnd(0.02, 0.06), mix, 'bandpass', this.e.rnd(2500, 6000), 1.5, 0.002, this.e.rnd(0.2, 0.7), this.e.rnd(0.02, 0.06));
    }
  }

  /** Faint periodic paper flutter near a note (spatial). */
  flutter(pos) {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('sfx', 0.2, 0.28, pos, { ref: 1.5, rolloff: 1.4, max: CONFIG.notes.flutterRadius });
    for (let i = 0; i < 5; i++) {
      this._noiseBurst(t + i * this.e.rnd(0.03, 0.07), mix, 'bandpass', this.e.rnd(3000, 5500), 1.2, 0.004, this.e.rnd(0.2, 0.5), 0.05);
    }
  }

  /** Battery: a click and a short rising hum. */
  battery() {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('sfx', 0.05, 0.4);
    this._noiseBurst(t, mix, 'highpass', 3000, 0.7, 0.001, 0.8, 0.02);
    this._tone(t + 0.03, mix, 'sine', 110, 190, 0.35, 0.05, 0.35, 0.4);
  }

  /** Small UI blips. @param {'hover'|'click'|'back'} kind */
  ui(kind) {
    if (!this.ok) return;
    const t = this.e.now;
    const mix = this._mix('ui', 0, kind === 'hover' ? 0.05 : 0.12);
    if (kind === 'hover') this._tone(t, mix, 'sine', 1320, 1300, 0.02, 0.002, 1, 0.03);
    else if (kind === 'click') this._tone(t, mix, 'triangle', 660, 330, 0.08, 0.002, 1, 0.1);
    else this._tone(t, mix, 'triangle', 330, 220, 0.08, 0.002, 1, 0.12);
  }

  /**
   * The jumpscare: stacked detuned saws and noise through a hard WaveShaper, full volume.
   * The Strider's is higher and chattering: a shriek of warbling saws and a burst of clicks.
   * @param {'tall'|'strider'} [kind]
   * @returns {number} its duration in seconds
   */
  jumpscare(kind = 'tall') {
    if (!this.ok) return A.jumpscareSeconds;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.005;
    const dur = A.jumpscareSeconds;
    if (!this._shaper) {
      this._shaper = ctx.createWaveShaper();
      const n = 1024;
      const curve = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * 9) * 0.95;
      }
      this._shaper.curve = curve;
      this._shaper.oversample = '2x';
      this._shaper.connect(this.e.buses.master);
    }
    const pre = ctx.createGain();
    pre.gain.setValueAtTime(0.0001, t);
    pre.gain.linearRampToValueAtTime(A.jumpscareGain, t + 0.008);
    pre.gain.setValueAtTime(A.jumpscareGain, t + dur - 0.02);
    pre.gain.linearRampToValueAtTime(0.0001, t + dur);
    pre.connect(this._shaper);
    const chain = [pre];
    if (kind === 'strider') {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 23;
      const depth = ctx.createGain();
      depth.gain.value = 70;
      lfo.connect(depth);
      for (let i = 0; i < 5; i++) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        const f = 520 + i * 173;
        o.frequency.setValueAtTime(f, t);
        o.frequency.exponentialRampToValueAtTime(f * 1.7, t + dur);
        o.detune.value = (i - 2) * 45;
        depth.connect(o.frequency);
        const g = ctx.createGain();
        g.gain.value = 0.2;
        o.connect(g);
        g.connect(pre);
        this._run(o, t, dur, [g]);
      }
      this._run(lfo, t, dur, [depth]);
      const hiss = this.e.noiseSource('white');
      const hb = this._filter('bandpass', 3400, 1.2);
      const hg = ctx.createGain();
      hg.gain.value = 0.8;
      hiss.connect(hb);
      hb.connect(hg);
      hg.connect(pre);
      this._run(hiss, t, dur, [hb, hg]);
      for (let i = 0; i < 24; i++) this._noiseBurst(t + (i / 24) * dur, pre, 'bandpass', 3000, 4, 0.0005, 1, 0.01);
      this._tone(t, pre, 'sine', 70, 28, dur, 0.005, 0.8, dur);
      setTimeout(() => pre.disconnect(), (dur + 0.5) * 1000);
      return dur;
    }
    for (let i = 0; i < 6; i++) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const f = 170 + i * 37;
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 1.9, t + dur);
      o.detune.value = (i - 2.5) * 38;
      const g = ctx.createGain();
      g.gain.value = 0.22;
      o.connect(g);
      g.connect(pre);
      chain.push(g);
      this._run(o, t, dur, [g]);
    }
    const src = this.e.noiseSource('white');
    const ng = ctx.createGain();
    ng.gain.value = 0.7;
    src.connect(ng);
    ng.connect(pre);
    this._run(src, t, dur, [ng]);
    this._tone(t, pre, 'sine', 90, 30, dur, 0.005, 0.9, dur);
    setTimeout(() => pre.disconnect(), (dur + 0.5) * 1000);
    return dur;
  }

  /** Tape static after the cut to black. */
  tapeStatic() {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.01;
    const dur = A.staticSeconds;
    const src = this.e.noiseSource('white');
    const hp = this._filter('highpass', 700);
    const bp = this._filter('peaking', 3200, 1);
    bp.gain.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.setValueAtTime(0.35, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(hp);
    hp.connect(bp);
    bp.connect(g);
    g.connect(this.e.buses.master);
    this._run(src, t, dur, [hp, bp, g]);
    for (let i = 0; i < 18; i++) {
      this._noiseBurst(t + this.e.rnd(0, dur * 0.8), this.e.buses.master, 'highpass', 2000, 0.7, 0.001, this.e.rnd(0.2, 0.6), 0.008);
    }
  }

  /**
   * Winning: the hum is gone; real-world room tone. Soft air, a fridge somewhere, a bird.
   * @param {number} seconds
   */
  roomTone(seconds) {
    if (!this.ok) return;
    const ctx = /** @type {AudioContext} */ (this.e.ctx);
    const t = this.e.now + 0.05;
    const src = this.e.noiseSource('pink');
    const lp = this._filter('lowpass', 520, 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.22, t + 1.5);
    g.gain.setValueAtTime(0.22, t + seconds - 1);
    g.gain.linearRampToValueAtTime(0.0001, t + seconds);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.e.buses.music);
    this._run(src, t, seconds, [lp, g]);
    const fridge = ctx.createOscillator();
    fridge.frequency.value = 50;
    const fg = ctx.createGain();
    fg.gain.setValueAtTime(0.0001, t);
    fg.gain.linearRampToValueAtTime(0.03, t + 2);
    fg.gain.linearRampToValueAtTime(0.0001, t + seconds);
    fridge.connect(fg);
    fg.connect(this.e.buses.music);
    this._run(fridge, t, seconds, [fg]);
    for (let i = 0; i < 4; i++) {
      const at = t + 1.2 + i * this.e.rnd(0.9, 2.2);
      for (let c = 0; c < 3; c++) this._tone(at + c * 0.09, this.e.buses.music, 'sine', this.e.rnd(3600, 4400), this.e.rnd(2800, 3300), 0.07, 0.005, 0.05, 0.06);
    }
  }
}
