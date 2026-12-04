import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const MAX = 260;
/** Seconds a print lasts before it starts to shrink away, and how long it takes to go. */
const LAST = 90;
const FADE = 30;
const RED = new THREE.Color(0.24, 0.011, 0.007);
const BLACK = new THREE.Color(0.006, 0.006, 0.008);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Prints of feet that have been through blood (or tar): a sole and a heel, left and right
 * alternating, darkest at first and thinning out over the steps until the sole is dry. Each one
 * is a decal on the floor (one instanced draw for all of them) that shrinks away after a while.
 */
export class Footprints {
  /**
   * @param {{ scene: THREE.Scene, materials: import('../world/Materials.js').Materials }} deps
   */
  constructor(deps) {
    const sole = new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2).scale(0.052, 1, 0.105).translate(0, 0, -0.06);
    const heel = new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2).scale(0.038, 1, 0.045).translate(0, 0, 0.09);
    const geo = mergeGeometries([sole.toNonIndexed(), heel.toNonIndexed()]);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.05 });
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -3;
    mat.polygonOffsetUnits = -3;
    deps.materials.patch(mat, 'bloodFlat', '#include <map_fragment>', null, 0.85, 0.5);
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, RED);
    deps.scene.add(this.mesh);
    this.x = new Float32Array(MAX);
    this.y = new Float32Array(MAX);
    this.z = new Float32Array(MAX);
    this.yaw = new Float32Array(MAX);
    this.size = new Float32Array(MAX);
    this.age = new Float32Array(MAX);
    this.next = 0;
    this.n = 0;
    this._t = 0;
  }

  reset() {
    this.n = 0;
    this.next = 0;
    this.mesh.count = 0;
  }

  /** @param {number} dx @param {number} dz */
  translate(dx, dz) {
    for (let i = 0; i < this.n; i++) {
      this.x[i] += dx;
      this.z[i] += dz;
    }
    this._write(true);
  }

  /**
   * One print.
   * @param {number} x @param {number} y @param {number} z where the foot came down
   * @param {number} yaw which way they're walking @param {boolean} left the left foot
   * @param {number} wet 0..1 how much is left on the sole @param {boolean} [black] tar, not blood
   */
  add(x, y, z, yaw, left, wet, black = false) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.n = Math.max(this.n, i + 1);
    const side = left ? -0.09 : 0.09;
    // Right of the walking direction, and a touch behind the foot's middle.
    this.x[i] = x + Math.cos(yaw) * side;
    this.z[i] = z - Math.sin(yaw) * side;
    this.y[i] = y + 0.011 + (i % 5) * 0.0004;
    this.yaw[i] = yaw + (Math.random() - 0.5) * 0.25 + (left ? 0.06 : -0.06);
    this.size[i] = 0.55 + 0.6 * wet;
    this.age[i] = 0;
    const c = black ? BLACK : RED;
    this.mesh.setColorAt(i, _color.copy(c).multiplyScalar(0.55 + 0.45 * wet));
    this._one(i);
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Age them; the old ones thin out and go. @param {number} dt */
  update(dt) {
    this._t += dt;
    if (this._t < 0.5 || !this.n) return;
    const step = this._t;
    this._t = 0;
    let touched = false;
    for (let i = 0; i < this.n; i++) {
      if (this.size[i] <= 0) continue;
      this.age[i] += step;
      if (this.age[i] > LAST) {
        touched = true;
        if (this.age[i] > LAST + FADE) this.size[i] = 0;
      }
    }
    if (touched) this._write(true);
  }

  _one(i) {
    const fade = this.age[i] > LAST ? Math.max(0, 1 - (this.age[i] - LAST) / FADE) : 1;
    const k = this.size[i] * fade;
    _q.setFromAxisAngle(_up, this.yaw[i]);
    _m.compose(_p.set(this.x[i], this.y[i], this.z[i]), _q, _s.set(k, 1, k));
    this.mesh.setMatrixAt(i, _m);
  }

  _write(all) {
    if (!all) return;
    for (let i = 0; i < this.n; i++) this._one(i);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const _color = new THREE.Color();
