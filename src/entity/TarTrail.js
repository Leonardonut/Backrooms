import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';

const T = CONFIG.striders.tar;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Wet black prints where Strider claws land. One instanced mesh, a ring buffer of splats; each
 * one dries away over `lifeSeconds` (alpha fades in the shader from its birth time, so nothing
 * is touched per frame). Fresh tar on the carpet is how you know one passed here recently.
 */
export class TarTrail {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    const geo = new THREE.CircleGeometry(0.5, 16).rotateX(-Math.PI / 2);
    this.uNow = { value: 0 };
    const mat = new THREE.MeshStandardMaterial({
      color: 0x040303,
      roughness: 0.1,
      metalness: 0.2,
      alphaMap: splatTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNow = this.uNow;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aBirth;\nuniform float uNow;\nvarying float vAge;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAge = uNow - aBirth;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAge;')
        .replace(
          '#include <alphamap_fragment>',
          `#include <alphamap_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(${(T.lifeSeconds * 0.55).toFixed(1)}, ${T.lifeSeconds.toFixed(1)}, vAge);`,
        );
    };
    mat.customProgramCacheKey = () => 'tar';
    this.birth = new Float32Array(T.pool).fill(-1e6);
    this.birthAttr = new THREE.InstancedBufferAttribute(this.birth, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aBirth', this.birthAttr);
    this.mesh = new THREE.InstancedMesh(geo, mat, T.pool);
    this.mesh.name = 'tar';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < T.pool; i++) this.mesh.setMatrixAt(i, _m);
    scene.add(this.mesh);
    this.head = 0;
    this.rng = new Rng(0x7a2);
  }

  reset() {
    this.birth.fill(-1e6);
    this.birthAttr.needsUpdate = true;
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < T.pool; i++) this.mesh.setMatrixAt(i, _m);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.head = 0;
  }

  /**
   * Leave a print.
   * @param {number} x @param {number} y floor @param {number} z scene-local
   */
  add(x, y, z) {
    const i = this.head;
    this.head = (i + 1) % T.pool;
    const size = this.rng.range(T.size[0], T.size[1]);
    _q.setFromAxisAngle(_up, this.rng.range(0, Math.PI * 2));
    _p.set(x, y + 0.006, z);
    _s.set(size, 1, size * this.rng.range(0.6, 1));
    _m.compose(_p, _q, _s);
    this.mesh.setMatrixAt(i, _m);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.birth[i] = this.uNow.value;
    this.birthAttr.needsUpdate = true;
  }

  /** @param {number} dt */
  update(dt) {
    this.uNow.value += dt;
  }

  /** Floating-origin shift. */
  translate(dx, dz) {
    const a = this.mesh.instanceMatrix.array;
    for (let i = 0; i < T.pool; i++) {
      a[i * 16 + 12] += dx;
      a[i * 16 + 14] += dz;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Alpha for one splat: a blob with ragged edges and a few droplets flung off it. */
function splatTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const rng = new Rng(0x5b1a7);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  const n = 22;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = S * (0.2 + rng.range(0, 0.1) + (i % 5 === 0 ? 0.08 : 0));
    const x = S / 2 + Math.cos(a) * r;
    const y = S / 2 + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.fill();
  for (let i = 0; i < 9; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = S * rng.range(0.3, 0.46);
    ctx.beginPath();
    ctx.arc(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r, rng.range(1.5, 5), 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
