import * as THREE from 'three';
import { CONFIG, TILE } from '../config.js';
import { ZONE } from './ChunkData.js';

const LD = CONFIG.base.lockdown;
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
const _ev = { x: 0, y: 0, z: 0, closing: false };

/**
 * The outpost's lockdown: when the crew is fighting something (or hiding from it), the klaxon
 * goes, the lights drop and red beacons turn, and a steel shutter comes down over every way in
 * from the Backrooms (whoever's outside stays outside; whatever's inside is shut in with them).
 * Once it's been quiet a while, the shutters wind back up and the lights come on.
 */
export class Lockdown {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   grid: import('./WorldGrid.js').WorldGrid,
   *   collision: import('./Collision.js').Collision,
   *   lighting: import('./Lighting.js').Lighting,
   *   materials: import('./Materials.js').Materials,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.scene = deps.scene;
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.lighting = deps.lighting;
    this.bus = deps.bus;
    const tex = shutterTexture();
    this.mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.35, color: 0xffffff });
    deps.materials.patch(this.mat, 'shutter', '#include <map_fragment>', null, 0.85, 0.5, { skinned: true });
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.lights = [];
    // Spotlights, not point lights: the world only lets point lights add to rooms already lit,
    // and these are for when the lights are down.
    for (let i = 0; i < 2; i++) {
      const l = new THREE.SpotLight(new THREE.Color(1, 0.05, 0.02), 0, LD.redRange, 1.05, 0.7, 1.1);
      l.castShadow = false;
      this.scene.add(l, l.target);
      this.lights.push(l);
    }
    /** @type {any} */
    this.base = null;
    /** @type {Array<{ mesh: THREE.Mesh, box: any, x: number, z: number, h: number, floor: number, nx: number, nz: number }> | null} */
    this.doors = null;
    // The alarm: red beacons over each way in and one hung in the room (the lights come from them),
    // and a pull station by the main door that starts and stops it by hand.
    this.steel = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.5, metalness: 0.55 });
    this.domeMat = new THREE.MeshBasicMaterial({ color: 0x2a0503, toneMapped: false });
    this.flashMat = new THREE.MeshBasicMaterial({ color: 0xffb0a0, toneMapped: false });
    this.pullMat = new THREE.MeshStandardMaterial({ color: 0xb0140c, roughness: 0.45, metalness: 0.1 });
    this.labelMat = new THREE.MeshBasicMaterial({ map: pullLabel(), toneMapped: false });
    /** @type {Array<{ group: THREE.Group, refl: THREE.Object3D, x: number, y: number, z: number, nx: number, nz: number, ceiling: boolean }>} */
    this.beacons = [];
    /** @type {{ group: THREE.Group, lever: THREE.Object3D, x: number, y: number, z: number, nx: number, nz: number } | null} */
    this.pull = null;
    /** The alarm was pulled by hand (it stays until someone resets it). */
    this.manual = false;
    this.reset();
  }

  /** @param {import('./WorldPlan.js').WorldPlan | null} plan */
  setWorld(plan) {
    this.base = plan && plan.base ? plan.base : null;
    this._clearDoors();
    this.reset();
  }

  reset() {
    this.want = false;
    this.manual = false;
    if (this.pull) this.pull.lever.rotation.x = 0;
    this.active = false;
    /** How far down the shutters are (0 open .. 1 shut). */
    this.shut = 0;
    this.time = 0;
    this._klaxon = 0;
    this._calm = 0;
    this._moving = 0;
    for (const l of this.lights) l.intensity = 0;
    this._blocking(false);
    if (this.doors) for (const d of this.doors) this._place(d);
    if (this._dimmed) {
      this._dimmed = false;
      this.lighting.restoreArea();
    }
  }

  /** @param {number} dx @param {number} dz */
  translate(dx, dz) {
    if (!this.doors) return;
    for (const d of this.doors) {
      d.x += dx;
      d.z += dz;
      this._place(d);
    }
    for (const l of this.lights) {
      l.position.x += dx;
      l.position.z += dz;
      l.target.position.x += dx;
      l.target.position.z += dz;
    }
    for (const b of this.beacons) {
      b.x += dx;
      b.z += dz;
      b.group.position.x += dx;
      b.group.position.z += dz;
    }
    if (this.pull) {
      this.pull.x += dx;
      this.pull.z += dz;
      this.pull.group.position.x += dx;
      this.pull.group.position.z += dz;
    }
  }

  /**
   * How far the pull station is from a point (Infinity if there isn't one).
   * @param {THREE.Vector3} p
   */
  pullDist(p) {
    const q = this.pull;
    if (!q) return Infinity;
    return Math.hypot(p.x - q.x, p.z - q.z) + Math.abs(p.y + 1.3 - q.y) * 0.3;
  }

  /** Pull it (starts the lockdown and holds it), or reset it (it lifts once things are quiet). */
  togglePull() {
    this.manual = !this.manual;
    if (this.pull) this.pull.lever.rotation.x = this.manual ? 0.9 : 0;
    if (!this.manual) this._calm = Math.max(this._calm, LD.holdSeconds - 3);
    this.bus.emit('director:log', this.manual ? 'the alarm was pulled' : 'the alarm was reset');
    return this.manual;
  }

  /**
   * @param {number} dt
   * @param {boolean} alarm the crew is fighting or hiding
   * @param {THREE.Vector3} player
   */
  update(dt, alarm, player) {
    if (!this.base) return;
    this.time += dt;
    if (!this.doors) this._findDoors();
    if (!this.doors) return;
    // On at once; off only once it's stayed quiet for a while (never while it's pulled).
    if (alarm || this.manual) {
      this._calm = 0;
      if (!this.active) this._start();
    } else if (this.active) {
      this._calm += dt;
      if (this._calm > LD.holdSeconds) this._stop();
    }
    const target = this.active ? 1 : 0;
    const before = this.shut;
    this.shut += Math.sign(target - this.shut) * Math.min(Math.abs(target - this.shut), dt / LD.closeSeconds);
    if (this.shut !== before) {
      for (const d of this.doors) this._place(d);
      // Past halfway down: nothing gets under it.
      this._blocking(this.shut > 0.55);
      if ((before < 1 && this.shut >= 1) || (before > 0 && this.shut <= 0)) this._sound('lockdown:clang', target === 1);
    }
    // The beacons turn; the klaxon sounds.
    const b = this.base;
    const cx = ((b.x0 + b.x1) / 2) * TILE - this.grid.originX;
    const cz = ((b.z0 + b.z1) / 2) * TILE - this.grid.originZ;
    const floor = this.grid.floorAt(cx, cz);
    // The beacons flash and their reflectors turn; the red light comes from the two nearest you.
    const on = this.active || this.shut > 0;
    const level = Math.max(this.shut, this.active ? 0.3 : 0);
    const pulse = on ? 0.5 + 0.5 * Math.pow(Math.max(0, Math.sin(this.time * LD.beaconHz * Math.PI * 2)), 2) : 0;
    this.domeMat.color.setRGB(0.16 + 1.9 * pulse * level + (on ? 0.2 : 0), 0.015 + 0.09 * pulse * level, 0.012 + 0.05 * pulse * level);
    for (const bc of this.beacons) bc.refl.rotation.z = this.time * 7;
    const order = this.beacons.slice().sort((p, q) => Math.hypot(p.x - player.x, p.z - player.z) - Math.hypot(q.x - player.x, q.z - player.z));
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      const bc = order[i];
      if (!on || !bc) {
        l.intensity = 0;
        continue;
      }
      // Just in front of the beacon, sweeping round (a ceiling one all the way, a wall one across
      // the room in front of it).
      l.position.set(bc.x + bc.nx * 0.25, bc.y - (bc.ceiling ? 0.25 : 0.05), bc.z + bc.nz * 0.25);
      const sw = this.time * 2.4 + i * 2;
      const base = bc.ceiling ? 0 : Math.atan2(bc.nx, bc.nz);
      const ang = bc.ceiling ? sw : base + Math.sin(sw * 0.7) * 1.3;
      l.target.position.set(l.position.x + Math.sin(ang) * 4, l.position.y - (bc.ceiling ? 2.4 : 1.4), l.position.z + Math.cos(ang) * 4);
      l.target.updateMatrixWorld();
      l.intensity = LD.redIntensity * (0.55 + 0.45 * pulse) * level;
    }
    if (this.active) {
      this._klaxon -= dt;
      if (this._klaxon <= 0) {
        this._klaxon = LD.klaxonEvery;
        // From the nearest horn (the beacons have one each).
        const nb = this.beacons[0] ? order[0] : null;
        _ev.x = nb ? nb.x : cx;
        _ev.y = nb ? nb.y : floor + 2.5;
        _ev.z = nb ? nb.z : cz;
        this.bus.emit('lockdown:klaxon', _ev);
      }
    }
  }

  _start() {
    this.active = true;
    this._klaxon = 0;
    const b = this.base;
    this.lighting.dimArea(b.x0 * TILE, b.z0 * TILE, b.x1 * TILE, b.z1 * TILE, LD.panelLevel);
    this._dimmed = true;
    this._sound('lockdown:shutter', true);
    this.bus.emit('director:log', 'the outpost is in lockdown');
  }

  _stop() {
    this.active = false;
    if (this._dimmed) {
      this._dimmed = false;
      this.lighting.restoreArea();
    }
    this._sound('lockdown:shutter', false);
    this.bus.emit('director:log', 'the lockdown is lifted');
  }

  _sound(kind, closing) {
    if (!this.doors) return;
    for (const d of this.doors) {
      _ev.x = d.x;
      _ev.y = d.floor + 2;
      _ev.z = d.z;
      _ev.closing = closing;
      this.bus.emit(kind, _ev);
    }
  }

  /** Every way into the base from the Backrooms (once the base is loaded): a shutter over each. */
  _findDoors() {
    const b = this.base;
    const g = this.grid;
    for (let tz = b.z0; tz < b.z1; tz++) for (let tx = b.x0; tx < b.x1; tx++) if (!g.isLoaded(tx, tz)) return;
    const tmp = { chunk: /** @type {any} */ (null), index: 0 };
    const zoneOf = (tx, tz) => {
      const t = g.tile(tx, tz, tmp);
      return t ? t.chunk.zone[t.index] : -1;
    };
    this.doors = [];
    for (let tz = b.z0; tz < b.z1; tz++) {
      for (let tx = b.x0; tx < b.x1; tx++) {
        if (tx !== b.x0 && tx !== b.x1 - 1 && tz !== b.z0 && tz !== b.z1 - 1) continue;
        if (zoneOf(tx, tz) !== ZONE.BASE) continue;
        for (let s = 0; s < 4; s++) {
          if (!g.canStep(tx, tz, s)) continue;
          const z = zoneOf(tx + DX[s], tz + DZ[s]);
          if (z === ZONE.BASE || z === ZONE.FACILITY || z < 0) continue;
          this._addDoor(tx, tz, s);
        }
      }
    }
    this._buildDevices();
  }

  /** A beacon over each way in and one hung in the middle of the room; a pull station by the main door. */
  _buildDevices() {
    const b = this.base;
    const ox = this.grid.originX;
    const oz = this.grid.originZ;
    for (const d of this.doors) this._beacon(d.x + d.nx * 0.16, d.floor + d.h - 0.4, d.z + d.nz * 0.16, d.nx, d.nz, false);
    const cx = ((b.x0 + b.x1) / 2) * TILE - ox;
    const cz = ((b.z0 + b.z1) / 2) * TILE - oz;
    this._beacon(cx, this.grid.ceilAt(cx, cz) - 0.12, cz, 0, 0, true);
    // The pull station: on the wall a step along from the main door (the plan's door, else the first).
    let door = this.doors[0];
    for (const d of this.doors) if (Math.abs(d.x + ox - (b.door.tx + 0.5) * TILE) < TILE && Math.abs(d.z + oz - b.door.tz * TILE) < TILE) door = d;
    if (!door) return;
    const tx = -door.nz;
    const tz = door.nx;
    // Whichever side has a wall to stand it on, with room in front of it.
    let side = 0;
    const px = (k) => door.x + tx * k * 1.5 + door.nx * 0.13;
    const pz = (k) => door.z + tz * k * 1.5 + door.nz * 0.13;
    for (const k of [1, -1]) {
      const wx = door.x + tx * k * 1.5;
      const wz = door.z + tz * k * 1.5;
      const wall = this.collision.overlaps(wx, wz, 0.06);
      const clear = !this.collision.overlaps(wx + door.nx * 0.45, wz + door.nz * 0.45, 0.3);
      if (wall && clear) {
        side = k;
        break;
      }
    }
    // (No wall to be had beside it: on the door's own jamb, right at its edge.)
    if (!side) side = 0.5;
    const g = new THREE.Group();
    const box = (w, h, d, x, y, z, m) => {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      o.position.set(x, y, z);
      g.add(o);
      return o;
    };
    box(0.2, 0.28, 0.06, 0, 0, 0.03, this.pullMat);
    box(0.13, 0.05, 0.005, 0, 0.09, 0.063, this.labelMat);
    const lever = new THREE.Group();
    lever.position.set(0, 0.02, 0.07);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.03), new THREE.MeshStandardMaterial({ color: 0xe8e2d0, roughness: 0.4 }));
    bar.position.y = -0.04;
    lever.add(bar);
    g.add(lever);
    g.position.set(px(side), door.floor + 1.3, pz(side));
    g.rotation.y = Math.atan2(door.nx, door.nz);
    this.group.add(g);
    this.pull = { group: g, lever, x: g.position.x, y: g.position.y, z: g.position.z, nx: door.nx, nz: door.nz };
  }

  /** One rotating beacon: a housing, a red dome and a bright reflector turning inside it. */
  _beacon(x, y, z, nx, nz, ceiling) {
    const g = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.05, 14).rotateX(Math.PI / 2), this.steel);
    plate.position.z = 0.02;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 9, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), this.domeMat);
    dome.position.z = 0.045;
    const refl = new THREE.Group();
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, 0.05), this.flashMat);
    fin.position.z = 0.09;
    refl.add(fin);
    g.add(plate, dome, refl);
    if (ceiling) {
      // Hung from the ceiling on a stem, dome pointing down.
      g.rotation.x = Math.PI / 2;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.25, 6), this.steel);
      stem.position.set(0, 0.02, -0.14);
      stem.rotation.x = Math.PI / 2;
      g.add(stem);
    } else {
      g.rotation.y = Math.atan2(nx, nz);
    }
    g.position.set(x, y, z);
    this.group.add(g);
    this.beacons.push({ group: g, refl, x, y, z, nx: ceiling ? 0 : nx, nz: ceiling ? 0 : nz, ceiling });
  }

  _addDoor(tx, tz, s) {
    const ox = this.grid.originX;
    const oz = this.grid.originZ;
    // The edge's middle (world), and which way it runs.
    const ex = s === 1 ? (tx + 1) * TILE : s === 3 ? tx * TILE : (tx + 0.5) * TILE;
    const ez = s === 2 ? (tz + 1) * TILE : s === 0 ? tz * TILE : (tz + 0.5) * TILE;
    const alongX = s === 0 || s === 2;
    const floor = this.grid.floorAt(ex - ox, ez - oz);
    const h = Math.max(2.4, this.grid.ceilAt(ex - ox, ez - oz) - floor);
    const geo = new THREE.BoxGeometry(alongX ? TILE + 0.1 : 0.14, h, alongX ? 0.14 : TILE + 0.1);
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.castShadow = false;
    this.group.add(mesh);
    const half = TILE / 2 + 0.05;
    const box = alongX
      ? { minX: ex - half, maxX: ex + half, minZ: ez - 0.12, maxZ: ez + 0.12 }
      : { minX: ex - 0.12, maxX: ex + 0.12, minZ: ez - half, maxZ: ez + half };
    // Facing into the base (the way out of the base's edge, turned round).
    const d = { mesh, box, x: ex - ox, z: ez - oz, h, floor, nx: -DX[s], nz: -DZ[s] };
    this._place(d);
    this.doors.push(d);
  }

  _place(d) {
    d.mesh.position.set(d.x, d.floor + d.h / 2 + (1 - this.shut) * (d.h - 0.12), d.z);
    d.mesh.visible = this.shut > 0.001;
  }

  _blocking(on) {
    const dyn = this.collision.dynamic;
    if (!this.doors) return;
    for (const d of this.doors) {
      const i = dyn.indexOf(d.box);
      if (on && i < 0) dyn.push(d.box);
      if (!on && i >= 0) dyn.splice(i, 1);
    }
  }

  _clearDoors() {
    for (const bc of this.beacons) this.group.remove(bc.group);
    this.beacons.length = 0;
    if (this.pull) this.group.remove(this.pull.group);
    this.pull = null;
    if (this.doors) {
      this._blocking(false);
      for (const d of this.doors) {
        this.group.remove(d.mesh);
        d.mesh.geometry.dispose();
      }
    }
    this.doors = null;
  }
}

/** Ribbed steel, scuffed, with a hazard band along the bottom edge. */
function shutterTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const x = c.getContext('2d');
  x.fillStyle = '#5a5e60';
  x.fillRect(0, 0, 256, 512);
  for (let y = 0; y < 460; y += 18) {
    x.fillStyle = '#6b6f71';
    x.fillRect(0, y, 256, 9);
    x.fillStyle = '#3e4143';
    x.fillRect(0, y + 9, 256, 2);
  }
  for (let i = 0; i < 90; i++) {
    x.fillStyle = `rgba(40,30,20,${Math.random() * 0.25})`;
    x.fillRect(Math.random() * 256, Math.random() * 460, 2 + Math.random() * 30, 1 + Math.random() * 3);
  }
  // Hazard stripes along the bottom.
  x.save();
  x.beginPath();
  x.rect(0, 460, 256, 52);
  x.clip();
  x.fillStyle = '#d8b21a';
  x.fillRect(0, 460, 256, 52);
  x.fillStyle = '#151515';
  for (let i = -3; i < 12; i++) {
    x.beginPath();
    x.moveTo(i * 36, 512);
    x.lineTo(i * 36 + 18, 512);
    x.lineTo(i * 36 + 70, 460);
    x.lineTo(i * 36 + 52, 460);
    x.fill();
  }
  x.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** "ALARM" on the pull station. */
function pullLabel() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 40;
  const x = c.getContext('2d');
  x.fillStyle = '#f2ede0';
  x.fillRect(0, 0, 128, 40);
  x.fillStyle = '#a01008';
  x.font = 'bold 30px ui-monospace, Consolas, monospace';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('ALARM', 64, 22);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
