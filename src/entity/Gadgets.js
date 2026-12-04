import * as THREE from 'three';
import { CONFIG } from '../config.js';

const G = CONFIG.hazmats.gadgets;
const LIGHTS = 2;
const _snd = { kind: '', x: 0, y: 0, z: 0 };
const _noise = { x: 0, y: 0, z: 0, radius: 0, source: 'gadget' };

/**
 * Things the teams throw: a road flare (it lights the hall red and hisses for most of a minute;
 * they throw one at something they've seen, or drop one where they stop in the dark) and a
 * spare radio keyed to static (a lure: it makes noise for a while, and a Strider goes to it
 * instead of after them). Each flies, bounces off walls and the floor, and settles; then it
 * burns or crackles, and goes out. Two red lights for the nearest flares (a fixed set in the
 * scene, so shaders never recompile).
 */
export class Gadgets {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   bus: import('../core/EventBus.js').EventBus,
   *   mats: { suit: THREE.Material },
   * }} deps
   */
  constructor(deps) {
    this.scene = deps.scene;
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.bus = deps.bus;
    this.mats = deps.mats;
    this.glowTex = glowTexture();
    /** (Kept for the boot-time shader warm-up.) */
    this.glowMat = null;
    this.lights = [];
    for (let i = 0; i < LIGHTS; i++) {
      // (A spotlight straight down, not a point light: the world only lets point lights add to
      // rooms already lit, and a flare is for the dark.)
      const l = new THREE.SpotLight(new THREE.Color(1, 0.16, 0.08), 0, G.flareRange, 1.45, 0.9, 1.4);
      l.castShadow = false;
      this.scene.add(l, l.target);
      this.lights.push(l);
    }
    this.flareGeo = colored([
      [new THREE.CylinderGeometry(0.018, 0.018, 0.24, 8), [0.5, 0.03, 0.02]],
      [new THREE.CylinderGeometry(0.019, 0.019, 0.04, 8).translate(0, -0.1, 0), [0.08, 0.08, 0.08]],
      [new THREE.CylinderGeometry(0.012, 0.018, 0.03, 8).translate(0, 0.135, 0), [0.9, 0.85, 0.7]],
    ]);
    this.radioGeo = colored([
      [new THREE.BoxGeometry(0.07, 0.16, 0.035), [0.07, 0.09, 0.06]],
      [new THREE.CylinderGeometry(0.005, 0.005, 0.16, 5).translate(0.022, 0.16, 0), [0.03, 0.03, 0.03]],
      [new THREE.BoxGeometry(0.05, 0.04, 0.004).translate(0, 0.03, 0.019), [0.02, 0.02, 0.02]],
    ]);
    /** @type {any[]} */
    this.items = [];
  }

  reset() {
    for (const it of this.items) this.scene.remove(it.obj);
    this.items.length = 0;
    for (const l of this.lights) l.intensity = 0;
  }

  /** @param {number} dx @param {number} dz */
  translate(dx, dz) {
    for (const it of this.items) {
      it.obj.position.x += dx;
      it.obj.position.z += dz;
    }
  }

  /**
   * Throw one: from a hand (x, y, z) to land about at (tx, tz).
   * @param {'flare'|'radio'} kind
   */
  throw(kind, x, y, z, tx, tz) {
    if (this.items.length >= G.max) {
      const old = this.items.shift();
      this.scene.remove(old.obj);
    }
    const obj = new THREE.Group();
    const body = new THREE.Mesh(kind === 'flare' ? this.flareGeo : this.radioGeo, this.mats.suit);
    obj.add(body);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex,
      color: kind === 'flare' ? 0xff4a24 : 0xff2010,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    glow.scale.setScalar(kind === 'flare' ? 0.01 : 0.06);
    glow.position.set(kind === 'flare' ? 0 : 0, kind === 'flare' ? 0.14 : 0.08, kind === 'flare' ? 0 : 0.02);
    glow.renderOrder = 7;
    obj.add(glow);
    obj.position.set(x, y, z);
    this.scene.add(obj);
    const dx = tx - x;
    const dz = tz - z;
    const d = Math.hypot(dx, dz);
    const T = Math.max(0.35, Math.min(1.1, d / 9));
    const floor = this.grid.floorAt(tx, tz);
    const it = {
      kind,
      obj,
      glow,
      vx: dx / T,
      vz: dz / T,
      vy: (9.8 * T) / 2 + (floor + 0.05 - y) / T,
      wx: (Math.random() - 0.5) * 14,
      wz: (Math.random() - 0.5) * 14,
      rest: false,
      lit: kind === 'radio',
      t: kind === 'flare' ? G.flareSeconds : G.radioSeconds,
      next: 0.4,
    };
    this.items.push(it);
    this._sound(kind === 'flare' ? 'flareLight' : 'throw', obj.position);
    return it;
  }

  /**
   * @param {number} dt @param {THREE.Vector3} player
   */
  update(dt, player) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      const o = it.obj;
      if (!it.rest) {
        it.vy -= 9.8 * dt;
        const nx = o.position.x + it.vx * dt;
        const nz = o.position.z + it.vz * dt;
        // Off a wall: back the way it came, slower.
        if (this.collision.overlaps(nx, nz, 0.05)) {
          it.vx *= -0.35;
          it.vz *= -0.35;
          this._sound('clatter', o.position);
        } else {
          o.position.x = nx;
          o.position.z = nz;
        }
        o.position.y += it.vy * dt;
        o.rotation.x += it.wx * dt;
        o.rotation.z += it.wz * dt;
        const floor = this.grid.floorAt(o.position.x, o.position.z) + 0.02;
        if (o.position.y <= floor) {
          o.position.y = floor;
          if (Math.abs(it.vy) > 1.5) this._sound('clatter', o.position);
          it.vy = Math.abs(it.vy) * 0.3;
          it.vx *= 0.55;
          it.vz *= 0.55;
          it.wx *= 0.5;
          it.wz *= 0.5;
          if (it.vy < 0.4 && Math.hypot(it.vx, it.vz) < 0.3) {
            it.rest = true;
            // Lying on its side.
            o.rotation.set(Math.PI / 2, Math.random() * Math.PI * 2, 0, 'YXZ');
            o.position.y = floor + (it.kind === 'flare' ? 0.02 : 0.018);
            if (it.kind === 'flare' && !it.lit) this._ignite(it);
          }
        }
      }
      // A flare lights as it's thrown (the strike), burns, gutters and dies.
      if (it.kind === 'flare' && !it.lit && !it.rest && it.t < G.flareSeconds - 0.25) this._ignite(it);
      it.t -= dt;
      if (it.kind === 'flare') {
        const k = it.lit ? (it.t > 4 ? 1 : Math.max(0, it.t / 4)) : 0;
        it.flicker = k * (0.75 + Math.random() * 0.35);
        it.glow.scale.setScalar(0.01 + 0.55 * it.flicker);
        it.glow.material.opacity = Math.min(1, it.flicker * 1.1);
      } else {
        // The radio's light blinks; every so often it crackles and keys up.
        it.glow.material.opacity = Math.sin(it.t * 7) > 0.3 ? 1 : 0.15;
        it.next -= dt;
        if (it.rest && it.next <= 0 && it.t > 0) {
          it.next = G.radioEvery * (0.7 + Math.random() * 0.6);
          _noise.x = o.position.x;
          _noise.y = o.position.y;
          _noise.z = o.position.z;
          _noise.radius = G.radioNoise;
          this.bus.emit('noise', _noise);
          this._sound(Math.random() < 0.35 ? 'chatter' : 'static', o.position);
        }
      }
      // Burnt out, flat: it stays there a while, then it's gone.
      if (it.t < -G.linger) {
        this.scene.remove(o);
        this.items.splice(i, 1);
      }
    }
    // The nearest burning flares get the lights.
    const lit = this.items.filter((it) => it.kind === 'flare' && it.flicker > 0.02);
    lit.sort((a, b) => a.obj.position.distanceToSquared(player) - b.obj.position.distanceToSquared(player));
    for (let k = 0; k < LIGHTS; k++) {
      const l = this.lights[k];
      const it = lit[k];
      if (!it) {
        l.intensity = 0;
        continue;
      }
      l.position.copy(it.obj.position);
      l.position.y += 1.1;
      l.target.position.set(l.position.x, l.position.y - 5, l.position.z);
      l.target.updateMatrixWorld();
      l.intensity = G.flareIntensity * it.flicker;
    }
  }

  _ignite(it) {
    it.lit = true;
    this._sound('flare', it.obj.position);
  }

  _sound(kind, p) {
    _snd.kind = kind;
    _snd.x = p.x;
    _snd.y = p.y;
    _snd.z = p.z;
    this.bus.emit('gadget:sound', _snd);
  }
}

/** Merge a few coloured pieces into one geometry (vertex colours). */
function colored(parts) {
  const pos = [];
  const nrm = [];
  const col = [];
  for (const [g0, c] of parts) {
    const g = g0.toNonIndexed();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nrm.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c[0], c[1], c[2]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** A soft round glow. */
function glowTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,220,200,0.8)');
  g.addColorStop(1, 'rgba(255,120,80,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
