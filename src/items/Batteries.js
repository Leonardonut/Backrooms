import * as THREE from 'three';
import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const B = CONFIG.batteries;
const N = CHUNK_TILES;
const POOL = 24;
const _pickup = { x: 0, z: 0 };

/**
 * Batteries: roughly one per three chunks (decided by the chunk generator), lying on the carpet
 * with a faint pulsing glint so you can spot one across a dark room. Pooled meshes follow chunk
 * streaming; picked-up batteries are remembered for the rest of the run so they never respawn.
 * The Director can also drop a bonus one near the player during relief.
 */
export class Batteries {
  /**
   * @param {{ world: import('../world/World.js').World, bus: import('../core/EventBus.js').EventBus, materials: import('../world/Materials.js').Materials }} deps
   */
  constructor(deps) {
    this.world = deps.world;
    this.bus = deps.bus;
    const body = new THREE.CylinderGeometry(0.017, 0.017, 0.062, 12).rotateZ(Math.PI / 2);
    const cap = new THREE.CylinderGeometry(0.0172, 0.0172, 0.014, 12).rotateZ(Math.PI / 2).translate(0.024, 0, 0);
    const nub = new THREE.CylinderGeometry(0.006, 0.006, 0.006, 8).rotateZ(Math.PI / 2).translate(0.034, 0, 0);
    const color = (g, c) => {
      const n = g.getAttribute('position').count;
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set(c, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      g.deleteAttribute('uv');
      return g.toNonIndexed();
    };
    const geo = /** @type {THREE.BufferGeometry} */ (mergeGeometries([
      color(body, [0.04, 0.035, 0.03]),
      color(cap, [0.55, 0.32, 0.12]),
      color(nub, [0.6, 0.6, 0.62]),
    ]));
    const mat = deps.materials.prop;
    const glintMat = new THREE.SpriteMaterial({
      map: glintTexture(),
      color: 0xfff3c8,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
    });
    /** @type {Array<{ group: THREE.Group, glint: THREE.Sprite, key: number, wx: number, wz: number, y: number, phase: number, active: boolean }>} */
    this.pool = [];
    for (let i = 0; i < POOL; i++) {
      const group = new THREE.Group();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = 0.017;
      const glint = new THREE.Sprite(glintMat.clone());
      glint.scale.set(0.35, 0.35, 0.35);
      glint.position.y = 0.05;
      group.add(mesh, glint);
      group.visible = false;
      this.world.renderer.scene.add(group);
      this.pool.push({ group, glint, key: 0, wx: 0, wz: 0, y: 0, phase: i * 0.7, active: false });
    }
    /** Chunk keys whose battery was already taken this run. */
    this.taken = new Set();
    this.time = 0;
    this.collected = 0;

    this.bus.on('chunk:loaded', (e) => this._onLoaded(e.data));
    this.bus.on('chunk:unloaded', (e) => this._onUnloaded(e.key));
  }

  reset() {
    this.taken.clear();
    this.collected = 0;
    for (const b of this.pool) {
      b.active = false;
      b.group.visible = false;
    }
  }

  /** @param {import('../world/ChunkData.js').ChunkData} d */
  _onLoaded(d) {
    if (d.battery < 0 || this.taken.has(d.key)) return;
    const t = d.battery;
    const wx = (d.cx * N + (t % N)) * TILE + TILE * (0.3 + ((t * 0.37) % 0.4));
    const wz = (d.cz * N + Math.floor(t / N)) * TILE + TILE * (0.3 + ((t * 0.61) % 0.4));
    this._activate(d.key, wx, wz, d.floorA[t]);
  }

  /** @param {number} key */
  _onUnloaded(key) {
    for (const b of this.pool) {
      if (b.active && b.key === key) {
        b.active = false;
        b.group.visible = false;
      }
    }
  }

  _activate(key, wx, wz, y) {
    const b = this.pool.find((p) => !p.active);
    if (!b) return;
    b.active = true;
    b.key = key;
    b.wx = wx;
    b.wz = wz;
    b.y = y;
    b.group.visible = true;
    b.group.rotation.y = (wx * 1.7 + wz) % (Math.PI * 2);
  }

  /**
   * Director relief drop: a bonus battery at a scene-local point (not tied to a chunk).
   * @param {number} x @param {number} z
   */
  spawnBonus(x, z) {
    const o = this.world.origin;
    this._activate(-1 - this.collected - Math.floor(this.time * 1000), x + o.x, z + o.z, this.world.grid.floorAt(x, z));
  }

  /**
   * Pickups and glint animation.
   * @param {number} dt
   * @param {THREE.Vector3} player feet position (scene-local)
   * @param {import('../player/Flashlight.js').Flashlight} flashlight
   */
  update(dt, player, flashlight) {
    this.time += dt;
    const o = this.world.origin;
    for (const b of this.pool) {
      if (!b.active) continue;
      const x = b.wx - o.x;
      const z = b.wz - o.z;
      b.group.position.set(x, b.y, z);
      const pulse = 0.5 + 0.5 * Math.sin((this.time + b.phase) * Math.PI * 2 * B.glintHz);
      b.glint.material.opacity = 0.18 + pulse * 0.55;
      const s = 0.22 + pulse * 0.18;
      b.glint.scale.set(s, s, s);
      if (Math.hypot(x - player.x, z - player.z) < B.pickupDistance && Math.abs(b.y - player.y) < 1.5) {
        b.active = false;
        b.group.visible = false;
        if (b.key >= 0) this.taken.add(b.key);
        this.collected++;
        flashlight.addBattery(B.restore / 100);
        _pickup.x = x;
        _pickup.z = z;
        this.bus.emit('battery:collected', _pickup);
      }
    }
  }
}

/** Soft star-shaped glint. */
export function glintTexture() {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,240,200,0.7)');
  g.addColorStop(1, 'rgba(255,220,150,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = 'rgba(255,245,220,0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(S / 2, 4);
  ctx.lineTo(S / 2, S - 4);
  ctx.moveTo(4, S / 2);
  ctx.lineTo(S - 4, S / 2);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
