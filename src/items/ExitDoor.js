import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG, TILE } from '../config.js';

const X = CONFIG.exit;
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];

/**
 * The way out: a completely ordinary grey office door with a lit EXIT sign, on the far wall of a
 * megastructure hall about 400 m past the last page. It appears (with a faint guiding hum) only
 * when all five pages are collected. Touch it to leave.
 */
export class ExitDoor {
  /**
   * @param {{ world: import('../world/World.js').World, scene: THREE.Scene, ambience: import('../audio/Ambience.js').Ambience }} deps
   */
  constructor(deps) {
    this.world = deps.world;
    this.ambience = deps.ambience;
    const paint = (g, c) => {
      const n = g.getAttribute('position').count;
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set(c, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      g.deleteAttribute('uv');
      return g.index ? g.toNonIndexed() : g;
    };
    const grey = [0.38, 0.39, 0.4];
    const frame = [0.22, 0.22, 0.23];
    const door = /** @type {THREE.BufferGeometry} */ (mergeGeometries([
      paint(new THREE.BoxGeometry(0.94, 2.08, 0.05).translate(0, 1.04, -0.03), grey),
      paint(new THREE.BoxGeometry(0.07, 2.16, 0.08).translate(-0.505, 1.08, -0.04), frame),
      paint(new THREE.BoxGeometry(0.07, 2.16, 0.08).translate(0.505, 1.08, -0.04), frame),
      paint(new THREE.BoxGeometry(1.08, 0.07, 0.08).translate(0, 2.125, -0.04), frame),
      paint(new THREE.BoxGeometry(0.62, 0.06, 0.05).translate(0, 1.0, -0.085), [0.55, 0.55, 0.56]),
      paint(new THREE.BoxGeometry(0.05, 0.12, 0.05).translate(-0.28, 1.0, -0.075), [0.5, 0.5, 0.5]),
      paint(new THREE.BoxGeometry(0.05, 0.12, 0.05).translate(0.28, 1.0, -0.075), [0.5, 0.5, 0.5]),
    ]));
    this.group = new THREE.Group();
    this.group.add(new THREE.Mesh(door, this.world.materials.prop));
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.24, 0.08),
      new THREE.MeshBasicMaterial({ map: exitTexture(), toneMapped: false }),
    );
    /** @type {THREE.MeshBasicMaterial} */ (sign.material).defines = { FOG_SCALE: '0.25' };
    sign.position.set(0, 2.45, -0.05);
    this.group.add(sign);
    // Always in the scene (intensity 0 until revealed): adding a light later would change the
    // light count and force every shader to recompile at the worst possible moment.
    this.glow = new THREE.PointLight(0xff4a3a, 0, 6, 2);
    deps.scene.add(this.glow);
    this.group.visible = false;
    deps.scene.add(this.group);
    this.active = false;
    this.wx = 0;
    this.wz = 0;
    this.y = 0;
    this.yaw = 0;
  }

  reset() {
    this.active = false;
    this.group.visible = false;
    this.glow.intensity = 0;
    this.ambience.stopExitHum();
  }

  /** Reveal the exit (all pages collected). */
  spawn() {
    const e = /** @type {import('../world/WorldPlan.js').ExitPlan} */ (this.world.plan.exit);
    // Door hangs on the inner face of the hall wall on side e.side of tile (e.tx, e.tz).
    const half = TILE / 2 - CONFIG.world.wallThickness / 2 - 0.005;
    this.wx = e.tx * TILE + TILE / 2 + DX[e.side] * half;
    this.wz = e.tz * TILE + TILE / 2 + DZ[e.side] * half;
    this.y = 0;
    // The door's front (−Z at yaw 0) faces into the hall.
    this.yaw = Math.atan2(-e.inwardX, -e.inwardZ);
    this.active = true;
    this.group.visible = true;
    this.ambience.startExitHum(this.wx, this.wz, 1.2);
  }

  /**
   * @param {THREE.Vector3} player feet (scene-local)
   * @returns {boolean} player touched the door
   */
  update(player) {
    if (!this.active) return false;
    const o = this.world.origin;
    const x = this.wx - o.x;
    const z = this.wz - o.z;
    this.group.position.set(x, this.y, z);
    this.group.rotation.set(0, this.yaw, 0);
    this.glow.position.set(x - Math.sin(this.yaw) * 0.6, this.y + 2.3, z - Math.cos(this.yaw) * 0.6);
    this.glow.intensity = 1.4;
    return Math.hypot(player.x - x, player.z - z) < X.touchDistance && Math.abs(player.y - this.y) < 1.5;
  }

  /** @returns {{ x: number, z: number }} scene-local door position */
  localPos() {
    const o = this.world.origin;
    return { x: this.wx - o.x, z: this.wz - o.z };
  }
}

function exitTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#1b0504';
  ctx.fillRect(0, 0, 256, 96);
  ctx.shadowColor = '#ff3a2a';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ff5a44';
  ctx.font = 'bold 64px ui-monospace, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('EXIT', 128, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
