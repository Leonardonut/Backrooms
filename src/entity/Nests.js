import * as THREE from 'three';
import { CONFIG, TILE } from '../config.js';
import { Rng } from '../core/rng.js';

const N = CONFIG.striders.nests;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

/**
 * Where the Striders take what they catch: a room gone black with tar, bones, the hoods of
 * suits. A nest starts where one drags its first body and grows with every one after; they come
 * back to it to rest (so it's the worst place to be). A few old ones are out there already, full
 * of the dead from teams nobody came back for, with everything they were carrying.
 */
export class Nests {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   bus: import('../core/EventBus.js').EventBus,
   *   mats: { suit: THREE.Material },
   *   tar: (x: number, y: number, z: number, size: number) => void,
   *   helmet: THREE.BufferGeometry,
   * }} deps
   */
  constructor(deps) {
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.bus = deps.bus;
    this.tar = deps.tar;
    this.rng = new Rng(0x7e57);
    this.bones = new THREE.InstancedMesh(boneGeometry(), deps.mats.suit, N.maxBones);
    this.bones.count = 0;
    this.bones.castShadow = true;
    this.bones.frustumCulled = false;
    this.helmets = new THREE.InstancedMesh(deps.helmet, deps.mats.suit, N.maxHelmets);
    this.helmets.count = 0;
    this.helmets.castShadow = true;
    this.helmets.frustumCulled = false;
    deps.scene.add(this.bones, this.helmets);
    /** Things placed (scene-local), so they move with the origin. @type {Array<{ mesh: THREE.InstancedMesh, x: number, y: number, z: number, rx: number, ry: number, rz: number, s: number }>} */
    this._things = [];
    /** @type {Array<{ x: number, z: number, y: number, level: number, old: boolean }>} */
    this.list = [];
    /** Old nests waiting out in the world (absolute tiles), from the seed. @type {Array<{ tx: number, tz: number, done: boolean }>} */
    this.sites = [];
    /** Called to lay old bodies in an old nest (the game supplies it). @type {((x: number, z: number, n: number, rng: Rng) => void) | null} */
    this.onOld = null;
  }

  /**
   * Where the old nests are, for a world. @param {import('../world/WorldPlan.js').WorldPlan | null} plan
   * @param {number} seed
   */
  setWorld(plan, seed) {
    this.sites.length = 0;
    if (!plan) return;
    const r = new Rng((seed ^ 0x6e357) >>> 0);
    const [sx, sz] = CONFIG.world.spawnTile;
    for (let i = 0; i < N.oldNests; i++) {
      const a = r.range(0, Math.PI * 2);
      const d = r.range(N.oldDistance[0], N.oldDistance[1]) / TILE;
      const tx = Math.round(sx + Math.cos(a) * d);
      const tz = Math.round(sz + Math.sin(a) * d);
      if (plan.inBaseFootprint && plan.inBaseFootprint(tx, tz, 20)) continue;
      this.sites.push({ tx, tz, done: false });
    }
  }

  reset() {
    this.list.length = 0;
    this._things.length = 0;
    this.bones.count = 0;
    this.helmets.count = 0;
    for (const s of this.sites) s.done = false;
  }

  /** @param {number} dx @param {number} dz */
  translate(dx, dz) {
    for (const n of this.list) {
      n.x += dx;
      n.z += dz;
    }
    for (const t of this._things) {
      t.x += dx;
      t.z += dz;
    }
    this._rebuild();
  }

  /** The nearest nest within r of a point, or null. */
  nearest(x, z, r) {
    let best = null;
    let bd = r;
    for (const n of this.list) {
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  }

  /**
   * A body brought here (a new nest if there isn't one near): more tar, more bones.
   * @param {number} x @param {number} z
   */
  feed(x, z) {
    let n = this.nearest(x, z, N.radius * 2);
    if (!n) {
      n = { x, z, y: this.grid.floorAt(x, z), level: 0, old: false };
      this.list.push(n);
      this.bus.emit('director:log', 'a Strider has made a nest');
    }
    n.level++;
    this._dress(n, 2, 4, this.rng.chance(0.4) ? 1 : 0);
    return n;
  }

  /**
   * Per step: old nests are made when the player comes near enough for them to be loaded.
   * @param {THREE.Vector3} player
   */
  update(player) {
    const g = this.grid;
    for (const s of this.sites) {
      if (s.done) continue;
      const x = (s.tx + 0.5) * TILE - g.originX;
      const z = (s.tz + 0.5) * TILE - g.originZ;
      if (Math.hypot(x - player.x, z - player.z) > N.buildWithin || !g.isLoaded(s.tx, s.tz)) continue;
      s.done = true;
      // The nearest open floor to the spot, out of sight of the player if it can be.
      let at = null;
      for (let r = 0; r < 8 && !at; r++) {
        for (let dz = -r; dz <= r && !at; dz++) {
          for (let dx = -r; dx <= r && !at; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const tx = s.tx + dx;
            const tz = s.tz + dz;
            const cx = g.centerX(tx);
            const cz = g.centerZ(tz);
            if (!g.isLoaded(tx, tz) || g.isBlocked(tx, tz) || this.collision.overlaps(cx, cz, 0.6)) continue;
            at = { x: cx, z: cz };
          }
        }
      }
      if (!at) continue;
      const n = { x: at.x, z: at.z, y: g.floorAt(at.x, at.z), level: 4, old: true };
      this.list.push(n);
      const rng = new Rng((s.tx * 73856093) ^ (s.tz * 19349663));
      this._dress(n, 7, 26, 5, rng);
      if (this.onOld) this.onOld(n.x, n.z, 2 + rng.int(0, 1), rng);
      this.bus.emit('director:log', 'an old nest, full of the dead');
    }
  }

  /** Tar pools, bones and hoods scattered round a nest. */
  _dress(n, tarN, boneN, helmetN, rng = this.rng) {
    for (let i = 0; i < tarN; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(0, N.radius * 0.7);
      this.tar(n.x + Math.cos(a) * r, n.y, n.z + Math.sin(a) * r, rng.range(1.0, 2.2));
    }
    const put = (mesh, count, scale, lying) => {
      for (let i = 0; i < count; i++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(0.2, N.radius);
        const x = n.x + Math.cos(a) * r;
        const z = n.z + Math.sin(a) * r;
        if (this.collision.overlaps(x, z, 0.05)) continue;
        this._things.push({ mesh, x, y: this.grid.floorAt(x, z), z, rx: lying ? rng.range(-0.3, 0.3) + Math.PI / 2 : rng.range(-0.3, 0.3), ry: rng.range(0, Math.PI * 2), rz: rng.range(-0.4, 0.4), s: scale * rng.range(0.85, 1.15) });
      }
    };
    put(this.bones, boneN, 1, true);
    put(this.helmets, helmetN, 1, false);
    // Too many: the first ones placed go.
    for (const mesh of [this.bones, this.helmets]) {
      const max = mesh === this.bones ? N.maxBones : N.maxHelmets;
      let k = this._things.filter((t) => t.mesh === mesh).length;
      while (k > max) {
        const i = this._things.findIndex((t) => t.mesh === mesh);
        this._things.splice(i, 1);
        k--;
      }
    }
    this._rebuild();
  }

  _rebuild() {
    let nb = 0;
    let nh = 0;
    for (const t of this._things) {
      const mesh = t.mesh;
      _e.set(t.rx, t.ry, t.rz, 'YXZ');
      _q.setFromEuler(_e);
      // Hoods lie on their sides, a little into the floor.
      _p.set(t.x, t.y + (mesh === this.helmets ? -0.02 : 0.02), t.z);
      _s.setScalar(t.s);
      _m.compose(_p, _q, _s);
      if (mesh === this.bones) mesh.setMatrixAt(nb++, _m);
      else mesh.setMatrixAt(nh++, _m);
    }
    this.bones.count = nb;
    this.helmets.count = nh;
    this.bones.instanceMatrix.needsUpdate = true;
    this.helmets.instanceMatrix.needsUpdate = true;
  }
}

/** A long bone, knobbed at both ends, lying along X; old and yellowed. */
function boneGeometry() {
  const parts = [
    new THREE.CylinderGeometry(0.016, 0.02, 0.36, 7).rotateZ(Math.PI / 2),
    new THREE.SphereGeometry(0.032, 7, 5).translate(0.18, 0, 0),
    new THREE.SphereGeometry(0.028, 7, 5).translate(0.18, 0.012, 0.018),
    new THREE.SphereGeometry(0.03, 7, 5).translate(-0.18, 0, 0),
  ];
  const pos = [];
  const nrm = [];
  const col = [];
  for (const g0 of parts) {
    const g = g0.toNonIndexed();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nrm.push(n.getX(i), n.getY(i), n.getZ(i));
      const k = 0.9 + Math.random() * 0.1;
      col.push(0.5 * k, 0.45 * k, 0.33 * k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
