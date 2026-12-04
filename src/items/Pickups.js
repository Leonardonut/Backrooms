import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { hash3, hashFloat } from '../core/rng.js';
import { TILE_FLAG } from '../world/ChunkData.js';
import { buildWeapon } from '../entity/Hazmat.js';
import { glintTexture } from './Batteries.js';

const P = CONFIG.pickups;
const N = CHUNK_TILES;
/** Pickups shown at once (chunks out of range give theirs back). */
const POOL = 16;
/** Hash salts (anything not used by the chunk generator). */
const SALT_ROLL = 0x51c7;
const SALT_TILE = 0x51c8;
const SALT_KIND = 0x51c9;

/**
 * Ammo boxes and the odd gun someone left behind, lying on the floor. Like batteries: whether a
 * chunk has one (and where) comes from the seed, so the world is the same every time; what's
 * taken stays taken for the run. Picked up with E (the game asks `near` for the prompt, then
 * `take`).
 */
export class Pickups {
  /**
   * @param {{ world: import('../world/World.js').World, bus: import('../core/EventBus.js').EventBus, materials: any, gunMats: any }} deps
   */
  constructor(deps) {
    this.world = deps.world;
    // An olive ammo can: body, lid, latch, and a pale stencil band.
    const part = (w, h, d, x, y, z, c) => {
      const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
      const n = g.getAttribute('position').count;
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set(c, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      g.deleteAttribute('uv');
      return g.toNonIndexed();
    };
    const boxGeo = mergeGeometries([
      part(0.28, 0.15, 0.13, 0, 0.075, 0, [0.16, 0.19, 0.1]),
      part(0.29, 0.025, 0.14, 0, 0.162, 0, [0.12, 0.14, 0.08]),
      part(0.04, 0.03, 0.02, 0, 0.12, 0.072, [0.35, 0.33, 0.28]),
      part(0.18, 0.03, 0.002, -0.02, 0.07, 0.0661, [0.62, 0.58, 0.42]),
    ]);
    const glintMat = new THREE.SpriteMaterial({ map: glintTexture(), color: 0xfff3c8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
    // Each slot has a box and one of each gun; only the one it's holding is shown.
    /** @type {Array<{ group: THREE.Group, box: THREE.Mesh, guns: Record<string, THREE.Object3D>, glint: THREE.Sprite, key: number, kind: 'ammo'|'gun', gun: string, rounds: number, wx: number, wz: number, y: number, active: boolean }>} */
    this.pool = [];
    for (let i = 0; i < POOL; i++) {
      const group = new THREE.Group();
      const box = new THREE.Mesh(boxGeo, deps.materials.prop);
      group.add(box);
      /** @type {Record<string, THREE.Object3D>} */
      const guns = {};
      for (const kind of ['pistol', 'rifle']) {
        const w = buildWeapon(deps.gunMats, 0x7a11 + i, kind);
        if (w.muzzle) w.muzzle.visible = false;
        // Lying on its side on the floor (a hand's frame has the barrel down −Y).
        w.weapon.rotation.set(Math.PI / 2, 0, 0);
        w.weapon.position.y = 0.03;
        guns[kind] = w.weapon;
        group.add(w.weapon);
      }
      const glint = new THREE.Sprite(glintMat.clone());
      glint.position.y = 0.12;
      group.add(glint);
      group.visible = false;
      this.world.renderer.scene.add(group);
      this.pool.push({ group, box, guns, glint, key: 0, kind: 'ammo', gun: '', rounds: 0, wx: 0, wz: 0, y: 0, active: false });
    }
    /** Chunk keys whose pickup was already taken this run. */
    this.taken = new Set();
    this.time = 0;
    deps.bus.on('chunk:loaded', (e) => this._onLoaded(e.data));
    deps.bus.on('chunk:unloaded', (e) => this._onUnloaded(e.key));
  }

  reset() {
    this.taken.clear();
    for (const s of this.pool) {
      s.active = false;
      s.group.visible = false;
    }
  }

  /** @param {import('../world/ChunkData.js').ChunkData} d */
  _onLoaded(d) {
    if (this.taken.has(d.key)) return;
    const seed = this.world.seed;
    const roll = hashFloat(seed, d.cx, d.cz, SALT_ROLL);
    if (roll >= P.ammoChance + P.gunChance) return;
    // An open tile (not the battery's, not in an anomaly or the Loop, not on a ramp).
    const h = hash3(seed, d.cx, d.cz, SALT_TILE);
    let t = -1;
    for (let i = 0; i < 8 && t < 0; i++) {
      const c = (h + i * 131) % (N * N);
      if (d.flags[c] & (TILE_FLAG.ANOMALY | TILE_FLAG.LOOP | TILE_FLAG.NO_SPAWN | TILE_FLAG.RAMP)) continue;
      if (c === d.landmarkTile || c === d.battery || d.blocked[c]) continue;
      t = c;
    }
    if (t < 0) return;
    const s = this.pool.find((p) => !p.active);
    if (!s) return;
    s.active = true;
    s.key = d.key;
    s.kind = roll < P.ammoChance ? 'ammo' : 'gun';
    s.gun = s.kind === 'gun' ? (hashFloat(seed, d.cx, d.cz, SALT_KIND) < P.rifleShare ? 'rifle' : 'pistol') : '';
    if (s.kind === 'gun') {
      const G = s.gun === 'rifle' ? CONFIG.hazmats.rifle : CONFIG.hazmats.pistol;
      const spare = P.gunSpareMags[0] + (h % (P.gunSpareMags[1] - P.gunSpareMags[0] + 1));
      s.rounds = G.magazine * (1 + spare);
    }
    s.wx = (d.cx * N + (t % N)) * TILE + TILE * (0.3 + ((t * 0.29) % 0.4));
    s.wz = (d.cz * N + Math.floor(t / N)) * TILE + TILE * (0.3 + ((t * 0.53) % 0.4));
    s.y = d.floorA[t];
    s.box.visible = s.kind === 'ammo';
    for (const k in s.guns) s.guns[k].visible = s.kind === 'gun' && s.gun === k;
    s.group.rotation.y = (s.wx * 1.3 + s.wz) % (Math.PI * 2);
    s.group.visible = true;
  }

  /** @param {number} key */
  _onUnloaded(key) {
    for (const s of this.pool) {
      if (s.active && s.key === key) {
        s.active = false;
        s.group.visible = false;
      }
    }
  }

  /** Place them for the floating origin, and pulse their glint so one can be spotted in the dark. @param {number} dt */
  update(dt) {
    this.time += dt;
    const o = this.world.origin;
    for (const s of this.pool) {
      if (!s.active) continue;
      s.group.position.set(s.wx - o.x, s.y, s.wz - o.z);
      const pulse = 0.5 + 0.5 * Math.sin((this.time + s.wx) * Math.PI * 2 * 0.6);
      s.glint.material.opacity = 0.12 + pulse * 0.4;
      s.glint.scale.setScalar(0.2 + pulse * 0.15);
    }
  }

  /**
   * The pickup in front of you and in reach, or null.
   * @param {THREE.Vector3} p feet (scene-local) @param {THREE.Vector3} fwd
   */
  near(p, fwd) {
    const o = this.world.origin;
    let best = null;
    let bestD = P.reach;
    for (const s of this.pool) {
      if (!s.active || Math.abs(s.y - p.y) > 1.5) continue;
      const dx = s.wx - o.x - p.x;
      const dz = s.wz - o.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bestD || (d > 0.6 && (dx * fwd.x + dz * fwd.z) / d < 0.4)) continue;
      bestD = d;
      best = s;
    }
    return best;
  }

  /** Off the floor and gone for the rest of the run. @param {any} s */
  take(s) {
    s.active = false;
    s.group.visible = false;
    this.taken.add(s.key);
  }
}
