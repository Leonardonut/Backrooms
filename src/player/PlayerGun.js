import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { buildWeapon } from '../entity/Hazmat.js';

const H = CONFIG.hazmats;
const PG = CONFIG.player.gun;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();

/**
 * A gun you took off the dead or found (a pistol, a rifle or a shotgun; one at a time), held low on the right: its
 * magazine and spare rounds, firing (a rifle fires a short burst per pull), reloading, recoil
 * that kicks your aim up, and the model in your hand. What a shot hits is the game's business
 * (see `onShot`).
 */
export class PlayerGun {
  /**
   * @param {{ scene: THREE.Scene, mats: { suit: THREE.Material, lens: THREE.Material }, bus: import('../core/EventBus.js').EventBus }} deps
   */
  constructor(deps) {
    this.scene = deps.scene;
    this.mats = deps.mats;
    this.bus = deps.bus;
    /** The model: the gun, and the hand holding it. */
    this.group = new THREE.Group();
    this.group.visible = false;
    this.scene.add(this.group);
    /**
     * Its own flat material: the torch is right at your eye, so anything this close would be
     * blown out by it. Lit instead by how bright the room is (see setLight).
     */
    this.viewMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.hand = new THREE.Mesh(handGeometry(), this.viewMat);
    this.group.add(this.hand);
    /** @type {THREE.Object3D | null} */
    this.model = null;
    /** @type {THREE.Object3D | null} */
    this.muzzle = null;
    /** A shot went off (the game aims it with `aim` and resolves what it hits). @type {((kind: string) => void) | null} */
    this.onShot = null;
    /** Sounds (the game plays them). @type {((kind: string) => void) | null} */
    this.onSound = null;
    this.reset();
  }

  reset() {
    this.kind = '';
    this.mag = 0;
    this.spare = 0;
    this.cool = 0;
    this.reloadT = 0;
    this.burst = 0;
    this.kick = 0;
    this.flash = 0;
    this.jammed = false;
    /** Put away in the bag: not in your hand, can't be fired (Game._toggleGun). */
    this.stowed = false;
    this._bob = 0;
    this.group.visible = false;
    if (this.model) this.group.remove(this.model);
    this.model = null;
    this.muzzle = null;
  }

  /** Put it in the bag (a reload in progress is abandoned), or take it out. @param {boolean} on */
  stow(on) {
    this.stowed = on;
    if (on) {
      this.reloadT = 0;
      this.burst = 0;
    }
  }

  get has() {
    return this.kind !== '';
  }

  /** The magazine this kind holds. */
  get magazine() {
    return this.kind === 'shotgun' ? PG.shotgun.magazine : this.kind === 'rifle' ? H.rifle.magazine : H.pistol.magazine;
  }

  /** e.g. "PISTOL  7 · 14", or null. */
  get label() {
    if (!this.kind) return null;
    if (this.stowed) return `${this.kind.toUpperCase()}  IN BAG`;
    if (this.jammed) return `${this.kind.toUpperCase()}  JAMMED [R]`;
    return `${this.kind.toUpperCase()}  ${this.reloadT > 0 ? '--' : this.mag} · ${this.spare}`;
  }

  /**
   * A gun (and rounds) taken off someone. The same kind: just the rounds. Another kind: you take
   * it and leave yours (a rifle beats a pistol; a pistol only replaces an empty rifle).
   * @param {string} kind 'pistol' | 'rifle' @param {number} rounds
   * @returns {string} what you ended up with, for the toast
   */
  give(kind, rounds) {
    if (kind === this.kind) {
      this.spare += rounds;
      return `${rounds} ${kind} rounds`;
    }
    if (!this.better(kind)) return `a ${kind} (you keep yours)`;
    this.kind = kind;
    const mag = Math.min(rounds, this.magazine);
    this.equip(kind, mag, rounds - mag);
    return `a ${kind} (${rounds})`;
  }

  /**
   * Would `kind` be an upgrade? (A shotgun beats a rifle beats a pistol; a lesser one only beats
   * an empty gun, or no gun.) @param {string} kind
   */
  better(kind) {
    const rank = { pistol: 0, rifle: 1, shotgun: 2 };
    return !this.kind || rank[kind] > rank[this.kind] || this.mag + this.spare === 0;
  }

  /** The magazine a kind holds. @param {string} kind */
  static magazineOf(kind) {
    return kind === 'shotgun' ? PG.shotgun.magazine : kind === 'rifle' ? H.rifle.magazine : H.pistol.magazine;
  }

  /**
   * Hold this gun, exactly as it is (one out of the bag, or a new one).
   * @param {string} kind @param {number} mag @param {number} spare @param {boolean} [jammed]
   */
  equip(kind, mag, spare, jammed = false) {
    this.kind = kind;
    this.mag = mag;
    this.spare = spare;
    this.jammed = jammed;
    this.reloadT = 0;
    this.burst = 0;
    if (this.model) this.group.remove(this.model);
    const w = buildWeapon(this.mats, kind === 'rifle' ? 0x9e11 : kind === 'shotgun' ? 0x9e13 : 0x9e12, kind);
    this.model = w.weapon;
    this.muzzle = w.muzzle;
    this.model.traverse((o) => {
      if (/** @type {any} */ (o).isMesh && o !== this.muzzle) /** @type {THREE.Mesh} */ (o).material = this.viewMat;
    });
    // The hand's frame has the barrel down −Y; the camera looks down −Z.
    this.model.rotation.x = Math.PI / 2;
    this.group.add(this.model);
    this.group.visible = true;
  }

  /**
   * Fixed step: the trigger, reloading, bursts.
   * @param {number} dt @param {import('../core/Input.js').Input} input
   * @param {boolean} enabled can use it now (not hiding, not reading)
   */
  update(dt, input, enabled) {
    const fire = input.consumePress('fire');
    const reload = input.consumePress('reload');
    if (!this.kind) return;
    this.cool = Math.max(0, this.cool - dt);
    this.kick = Math.max(0, this.kick - dt * 6);
    this.flash = Math.max(0, this.flash - dt);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const take = Math.min(this.magazine - this.mag, this.spare);
        this.mag += take;
        this.spare -= take;
        this.jammed = false;
      }
      return;
    }
    if (!enabled) {
      this.burst = 0;
      return;
    }
    if (reload && (this.jammed || (this.mag < this.magazine && this.spare > 0))) {
      this._reload();
      return;
    }
    // A rifle's burst carries on by itself.
    if (this.burst > 0 && this.cool <= 0) {
      this._shoot();
      return;
    }
    if (!fire || this.cool > 0) return;
    if (this.jammed) {
      if (this.onSound) this.onSound('dry');
      this.cool = 0.3;
      return;
    }
    if (this.mag <= 0) {
      if (this.onSound) this.onSound('dry');
      this.cool = 0.25;
      if (this.spare > 0) this._reload();
      return;
    }
    this.burst = this.kind === 'rifle' ? H.rifle.burst : 1;
    this._shoot();
  }

  _reload() {
    this.reloadT = this.kind === 'shotgun' ? PG.shotgun.reload : this.kind === 'rifle' ? PG.reloadRifle : PG.reloadPistol;
    this.burst = 0;
    if (this.onSound) this.onSound('reload');
  }

  _shoot() {
    if (this.mag <= 0) {
      this.burst = 0;
      return;
    }
    this.mag--;
    this.burst--;
    const rifle = this.kind === 'rifle';
    this.cool = this.burst > 0 ? H.rifle.burstGap : this.kind === 'shotgun' ? PG.shotgun.cooldown : rifle ? PG.rifleCooldown : PG.pistolCooldown;
    this.kick = 1;
    this.flash = 0.05;
    if (this.onSound) this.onSound(this.kind);
    if (this.onShot) this.onShot(this.kind);
    // Now and then it jams: a click, and nothing until you clear it.
    if (Math.random() < PG.jam) {
      this.jammed = true;
      this.burst = 0;
      this.cool = 0.5;
      if (this.onSound) this.onSound('dry');
    }
  }

  /**
   * Where a shot leaves from and goes (with the gun's spread), for the camera as it is now.
   * @param {THREE.Camera} camera @param {() => number} rand
   * @returns {{ o: THREE.Vector3, d: THREE.Vector3 }} (reused)
   */
  aim(camera, rand) {
    camera.getWorldPosition(_o);
    camera.getWorldDirection(_d);
    const s = (this.kind === 'shotgun' ? PG.shotgun.spread : this.kind === 'rifle' ? PG.spreadRifle : PG.spreadPistol) * (Math.PI / 180);
    _d.x += (rand() - 0.5) * 2 * s;
    _d.y += (rand() - 0.5) * 2 * s;
    _d.z += (rand() - 0.5) * 2 * s;
    _d.normalize();
    return this._aim || (this._aim = { o: _o, d: _d });
  }

  /** How lit your hands are (0..1): the room's light, and your torch on them. @param {number} level */
  setLight(level) {
    const k = 0.35 + Math.min(1, level) * 1.6;
    this.viewMat.color.setRGB(k, k * 0.97, k * 0.9);
  }

  /**
   * Per render frame: in your hand, low and to the right, kicking back when it fires, dipping to
   * reload, swaying as you walk.
   * @param {THREE.Camera} camera @param {number} dt @param {number} moving 0..1
   */
  place(camera, dt, moving) {
    if (!this.kind) return;
    this._bob += dt * (4 + moving * 5);
    // (Two-handed guns sit further in and lower.)
    const rifle = this.kind === 'rifle' || this.kind === 'shotgun';
    const reloadLen = this.kind === 'shotgun' ? PG.shotgun.reload : this.kind === 'rifle' ? PG.reloadRifle : PG.reloadPistol;
    const reload = this.reloadT > 0 ? Math.sin(Math.min(1, this.reloadT / reloadLen) * Math.PI) : 0;
    const k = this.kick;
    _o.set(rifle ? 0.17 : 0.2, (rifle ? -0.21 : -0.23) - reload * 0.12 + Math.sin(this._bob * 2) * 0.004 * moving, (rifle ? -0.42 : -0.5) + k * 0.05);
    _o.x += Math.cos(this._bob) * 0.006 * moving;
    _e.set(k * 0.18 - reload * 0.6, reload * 0.4 + 0.1, 0);
    _q.setFromEuler(_e);
    _m.compose(_o, _q, _d.set(1, 1, 1));
    _m.premultiply(camera.matrixWorld);
    _m.decompose(this.group.position, this.group.quaternion, this.group.scale);
    if (this.muzzle) {
      this.muzzle.visible = this.flash > 0;
      if (this.flash > 0) this.muzzle.rotation.y = Math.random() * Math.PI;
    }
    this.hand.position.set(0, rifle ? -0.02 : -0.03, 0.05);
  }
}

/** A gloved hand round the grip and the cuff of a sleeve going back toward you. */
function handGeometry() {
  const parts = [];
  const put = (geo, col) => {
    const n = geo.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set(col, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(geo.toNonIndexed());
  };
  put(new THREE.SphereGeometry(1, 12, 8).scale(0.045, 0.05, 0.075).translate(0, 0, 0), [0.05, 0.05, 0.055]);
  put(new THREE.CylinderGeometry(0.03, 0.037, 0.26, 10).rotateX(Math.PI / 2 + 0.25).translate(0.02, -0.05, 0.16), [0.045, 0.05, 0.04]);
  const pos = [];
  const col = [];
  for (const g of parts) {
    pos.push(...g.getAttribute('position').array);
    col.push(...g.getAttribute('color').array);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.computeVertexNormals();
  return out;
}
