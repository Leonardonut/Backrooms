import * as THREE from 'three';

const MAX_DROPS = 260;
const MAX_SPLATS = 340;
const MAX_POOLS = 48;
const MAX_WALL = 140;
/** Seconds for fresh blood to go most of the way to dry. */
const DRY = 75;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _z = new THREE.Vector3(0, 0, 1);
const _v = new THREE.Vector3();

/**
 * Blood, as it behaves: drops flung out stretch along their flight and fall, and leave splats
 * where they land (long and thin along the way they were going if they hit fast, with a few
 * satellite droplets); a pool spreads slowly and unevenly under a body with lobes of its own; a
 * drop that hits a wall spatters it, and a thin streak oozes down from the spatter. Everything
 * starts bright and wet and darkens to a dull red-brown as it dries. Instanced meshes, recycled
 * oldest first: drops, splats, pools, wall spatters and their streaks.
 */
export class Blood {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   materials: import('../world/Materials.js').Materials,
   *   floorAt: (x: number, z: number) => number,
   *   blocked: (x: number, z: number) => boolean,
   *   color?: number[],
   * }} deps  (color: linear RGB; red by default, the monsters' is black)
   */
  constructor(deps) {
    this.floorAt = deps.floorAt;
    this.blocked = deps.blocked;
    const black = !!deps.color;
    /** Fresh and dried colours (linear RGB). */
    this.fresh = new THREE.Color(...(black ? [0.02, 0.02, 0.026] : [0.46, 0.02, 0.012]));
    this.dried = new THREE.Color(...(black ? [0.006, 0.006, 0.008] : [0.105, 0.024, 0.014]));
    const mat = (wet, tinted) => {
      const m = new THREE.MeshStandardMaterial({ color: tinted ? 0xffffff : this.fresh, roughness: wet ? 0.16 : 0.35, metalness: 0.05 });
      if (wet) {
        m.polygonOffset = true;
        m.polygonOffsetFactor = -2;
        m.polygonOffsetUnits = -2;
      }
      deps.materials.patch(m, wet ? 'bloodFlat' : 'blood', '#include <map_fragment>', null, 0.85, 0.5);
      return m;
    };
    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), mat(false, false), MAX_DROPS);
    this.splats = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 11).rotateX(-Math.PI / 2), mat(true, true), MAX_SPLATS);
    // A pool's edge isn't round.
    const pg = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);
    const pa = pg.getAttribute('position');
    for (let i = 1; i < pa.count; i++) {
      const a = Math.atan2(pa.getZ(i), pa.getX(i));
      const r = 0.84 + 0.12 * Math.sin(a * 3 + 1) + 0.08 * Math.sin(a * 7 + 2) + 0.05 * Math.sin(a * 13 + 4);
      pa.setXYZ(i, pa.getX(i) * r, 0, pa.getZ(i) * r);
    }
    this.pools = new THREE.InstancedMesh(pg, mat(true, true), MAX_POOLS);
    // On the wall: a spatter (a disc facing out) and the streak running down from it.
    this.walls = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 9), mat(true, true), MAX_WALL);
    this.streaks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0), mat(true, true), MAX_WALL);
    for (const im of [this.splats, this.pools, this.walls, this.streaks]) im.setColorAt(0, this.fresh);
    for (const im of [this.drops, this.splats, this.pools, this.walls, this.streaks]) {
      im.count = 0;
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      deps.scene.add(im);
    }
    // Drops in flight: position, velocity, size.
    this.dx = new Float32Array(MAX_DROPS * 3);
    this.dv = new Float32Array(MAX_DROPS * 3);
    this.ds = new Float32Array(MAX_DROPS);
    this.nd = 0;
    // Splats: x, y, z, radius. Pools: x, y, z, radius now, radius to grow to, spin; and how squashed.
    this.sx = new Float32Array(MAX_SPLATS * 4);
    this.sAge = new Float32Array(MAX_SPLATS);
    this.ns = 0;
    this.nextSplat = 0;
    this.px = new Float32Array(MAX_POOLS * 6);
    this.pAsp = new Float32Array(MAX_POOLS);
    this.pAge = new Float32Array(MAX_POOLS);
    this.np = 0;
    this.nextPool = 0;
    this.growing = false;
    // Wall spatters: x, y, z, radius, normal x, normal z; the streak: length now, length to reach.
    this.wx = new Float32Array(MAX_WALL * 6);
    this.wLen = new Float32Array(MAX_WALL * 2);
    this.wAge = new Float32Array(MAX_WALL);
    this.nw = 0;
    this.nextWall = 0;
    this.oozing = false;
    this._age = 0;
  }

  /**
   * A spray of drops from (x, y, z), mostly along (dx, dz).
   * @param {number} n how many @param {number} force metres per second
   */
  burst(x, y, z, dx, dz, n, force) {
    for (let k = 0; k < n; k++) {
      if (this.nd >= MAX_DROPS) break;
      const i = this.nd++;
      const a = Math.atan2(dz, dx) + (Math.random() - 0.5) * 1.6;
      const sp = force * (0.35 + Math.random() * 0.8);
      this.dx[i * 3] = x + (Math.random() - 0.5) * 0.2;
      this.dx[i * 3 + 1] = y + (Math.random() - 0.5) * 0.3;
      this.dx[i * 3 + 2] = z + (Math.random() - 0.5) * 0.2;
      this.dv[i * 3] = Math.cos(a) * sp;
      this.dv[i * 3 + 1] = Math.random() * force * 0.7;
      this.dv[i * 3 + 2] = Math.sin(a) * sp;
      // Mostly fine spray, a few big drops.
      this.ds[i] = Math.random() < 0.15 ? 0.026 + Math.random() * 0.02 : 0.009 + Math.random() * 0.016;
    }
  }

  /**
   * A splat on the floor. Thrown at speed it's long and thin along the way it was going.
   * @param {number} x @param {number} y @param {number} z @param {number} r
   * @param {number} [dx] @param {number} [dz] the way it was going (unit)
   * @param {number} [stretch] 1 = round
   */
  splat(x, y, z, r, dx = 0, dz = 0, stretch = 1) {
    const i = this.nextSplat;
    this.nextSplat = (this.nextSplat + 1) % MAX_SPLATS;
    this.ns = Math.max(this.ns, i + 1);
    this.sx.set([x, y + 0.006, z, r], i * 4);
    this.sAge[i] = 0;
    const ang = stretch > 1.05 ? -Math.atan2(dz, dx) : Math.random() * 6.3;
    _m.compose(_p.set(x, y + 0.006 + (i % 7) * 0.0003, z), _q.setFromAxisAngle(_up, ang), _s.set(r * stretch * (0.85 + Math.random() * 0.3), 1, r * (stretch > 1.05 ? 0.7 : 0.7 + Math.random() * 0.6)));
    this.splats.setMatrixAt(i, _m);
    this.splats.setColorAt(i, this.fresh);
    this.splats.count = this.ns;
    this.splats.instanceMatrix.needsUpdate = true;
    if (this.splats.instanceColor) this.splats.instanceColor.needsUpdate = true;
  }

  /**
   * A pool starting under someone lying at (x, z), spreading to about `size` metres across, with
   * a couple of smaller lobes of its own where it finds its way.
   */
  pool(x, y, z, size) {
    this._pool(x, z, size / 2, 0.75 + Math.random() * 0.25);
    const lobes = size > 1.2 ? 2 : size > 0.7 ? 1 : 0;
    for (let k = 0; k < lobes; k++) {
      const a = Math.random() * 6.3;
      const d = size * (0.3 + Math.random() * 0.15);
      this._pool(x + Math.cos(a) * d, z + Math.sin(a) * d, size * (0.14 + Math.random() * 0.14), 0.6 + Math.random() * 0.35);
    }
  }

  _pool(x, z, target, aspect) {
    const i = this.nextPool;
    this.nextPool = (this.nextPool + 1) % MAX_POOLS;
    this.np = Math.max(this.np, i + 1);
    this.px.set([x, this.floorAt(x, z) + 0.008 + (i % 5) * 0.0004, z, 0.04, target, Math.random() * 6.3], i * 6);
    this.pAsp[i] = aspect;
    this.pAge[i] = 0;
    this.pools.setColorAt(i, this.fresh);
    if (this.pools.instanceColor) this.pools.instanceColor.needsUpdate = true;
    this.growing = true;
    this.pools.count = this.np;
  }

  /**
   * Is there wet blood on the floor here (a pool, or a splat)? For feet that walk through it.
   * @param {number} x @param {number} z
   */
  wetAt(x, z) {
    for (let i = 0; i < this.np; i++) {
      const r = this.px[i * 6 + 3];
      const dx = x - this.px[i * 6];
      const dz = z - this.px[i * 6 + 2];
      if (dx * dx + dz * dz < r * r * 0.8 && this.pAge[i] < 150) return true;
    }
    for (let i = 0; i < this.ns; i++) {
      const r = this.sx[i * 4 + 3] * 0.9;
      const dx = x - this.sx[i * 4];
      const dz = z - this.sx[i * 4 + 2];
      if (dx * dx + dz * dz < r * r && this.sAge[i] < 90) return true;
    }
    return false;
  }

  /** A spatter on a wall: y up, the wall's normal (nx, nz), and a streak that will run down it. */
  _wallSpatter(x, y, z, nx, nz, r) {
    const i = this.nextWall;
    this.nextWall = (this.nextWall + 1) % MAX_WALL;
    this.nw = Math.max(this.nw, i + 1);
    this.wx.set([x, y, z, r, nx, nz], i * 6);
    this.wLen[i * 2] = 0;
    // Bigger spatters run further; some don't run at all.
    this.wLen[i * 2 + 1] = Math.random() < 0.35 ? 0 : (0.12 + Math.random() * 0.6) * Math.min(2, r / 0.06);
    this.wAge[i] = 0;
    this.walls.setColorAt(i, this.fresh);
    this.streaks.setColorAt(i, this.fresh);
    this._wallMatrix(i);
    this.walls.count = this.nw;
    this.streaks.count = this.nw;
    this.oozing = true;
    this.walls.instanceMatrix.needsUpdate = true;
    this.streaks.instanceMatrix.needsUpdate = true;
    if (this.walls.instanceColor) this.walls.instanceColor.needsUpdate = true;
    if (this.streaks.instanceColor) this.streaks.instanceColor.needsUpdate = true;
  }

  _wallMatrix(i) {
    const o = i * 6;
    const yaw = Math.atan2(this.wx[o + 4], this.wx[o + 5]);
    _q.setFromAxisAngle(_up, yaw);
    const r = this.wx[o + 3];
    // Off the wall by a hair, each a little further so they don't fight.
    const off = 0.004 + (i % 5) * 0.0004;
    _m.compose(_p.set(this.wx[o] + this.wx[o + 4] * off, this.wx[o + 1], this.wx[o + 2] + this.wx[o + 5] * off), _q, _s.set(r * 1.1, r * 0.9, 1));
    this.walls.setMatrixAt(i, _m);
    const len = this.wLen[i * 2];
    _m.compose(_p.set(this.wx[o] + this.wx[o + 4] * (off + 0.0008), this.wx[o + 1] - r * 0.3, this.wx[o + 2] + this.wx[o + 5] * (off + 0.0008)), _q, _s.set(Math.max(0.006, r * 0.22), Math.max(0.0001, len), 1));
    this.streaks.setMatrixAt(i, _m);
  }

  /** @param {number} dt */
  update(dt) {
    // Drops fly (stretched along the way they're going), fall, and splat where they land; against a
    // wall they spatter it.
    let w = 0;
    for (let i = 0; i < this.nd; i++) {
      const o = i * 3;
      this.dv[o + 1] -= 9.8 * dt;
      const cx = this.dx[o];
      const cz = this.dx[o + 2];
      const nx = cx + this.dv[o] * dt;
      const nz = cz + this.dv[o + 2] * dt;
      if (this.blocked(nx, nz)) {
        const bx = this.blocked(nx, cz);
        const bz = this.blocked(cx, nz);
        const vx = this.dv[o];
        const vz = this.dv[o + 2];
        const speed = Math.hypot(vx, vz);
        const alongX = bx && !bz ? true : bz && !bx ? false : Math.abs(vx) > Math.abs(vz);
        const y = this.dx[o + 1];
        const floor = this.floorAt(cx, cz);
        if (speed > 0.7 && y > floor + 0.06 && Math.random() < 0.7) {
          const sgn = alongX ? Math.sign(vx) : Math.sign(vz);
          this._wallSpatter(alongX ? cx + sgn * 0.012 : cx, y, alongX ? cz : cz + sgn * 0.012, alongX ? -sgn : 0, alongX ? 0 : -sgn, this.ds[i] * (3 + Math.random() * 3.5));
        }
        this.dv[o] = 0;
        this.dv[o + 2] = 0;
      } else {
        this.dx[o] = nx;
        this.dx[o + 2] = nz;
      }
      this.dx[o + 1] += this.dv[o + 1] * dt;
      const floor = this.floorAt(this.dx[o], this.dx[o + 2]);
      if (this.dx[o + 1] <= floor) {
        // How fast, and which way, it hit: fast and low, long and thin; a big one throws satellites.
        const hs = Math.hypot(this.dv[o], this.dv[o + 2]);
        const vs = Math.abs(this.dv[o + 1]);
        const stretch = hs > 0.9 ? Math.min(3.2, 1 + (hs / (vs + 1.5)) * 1.1) : 1;
        const r = this.ds[i] * (3 + Math.random() * 4);
        const ux = hs > 1e-3 ? this.dv[o] / hs : 0;
        const uz = hs > 1e-3 ? this.dv[o + 2] / hs : 0;
        this.splat(this.dx[o], floor, this.dx[o + 2], r, ux, uz, stretch);
        if (this.ds[i] > 0.022 && hs > 0.5) {
          const sat = 1 + Math.floor(Math.random() * 3);
          for (let k = 0; k < sat; k++) {
            const d = r * (1.4 + Math.random() * 2.2) * Math.min(2, stretch);
            const a = Math.atan2(uz, ux) + (Math.random() - 0.5) * 1.1;
            this.splat(this.dx[o] + Math.cos(a) * d, floor, this.dx[o + 2] + Math.sin(a) * d, r * (0.15 + Math.random() * 0.2));
          }
        }
        continue;
      }
      if (w !== i) {
        this.dx.copyWithin(w * 3, o, o + 3);
        this.dv.copyWithin(w * 3, o, o + 3);
        this.ds[w] = this.ds[i];
      }
      const sp = Math.hypot(this.dv[w * 3], this.dv[w * 3 + 1], this.dv[w * 3 + 2]);
      if (sp > 0.5) {
        _v.set(this.dv[w * 3], this.dv[w * 3 + 1], this.dv[w * 3 + 2]).divideScalar(sp);
        _q.setFromUnitVectors(_z, _v);
      } else _q.identity();
      const st = Math.min(3, 1 + sp * 0.28);
      _m.compose(_p.set(this.dx[w * 3], this.dx[w * 3 + 1], this.dx[w * 3 + 2]), _q, _s.set(this.ds[w], this.ds[w], this.ds[w] * st));
      this.drops.setMatrixAt(w, _m);
      w++;
    }
    this.nd = w;
    this.drops.count = w;
    this.drops.instanceMatrix.needsUpdate = true;
    // Pools spread, slowing as they go (unevenly: not the same each way).
    if (this.growing) {
      let any = false;
      for (let i = 0; i < this.np; i++) {
        const o = i * 6;
        const r = this.px[o + 3];
        const to = this.px[o + 4];
        if (to - r > 0.002) {
          this.px[o + 3] = r + (to - r) * Math.min(1, dt * 0.4);
          any = true;
        }
        _m.compose(_p.set(this.px[o], this.px[o + 1], this.px[o + 2]), _q.setFromAxisAngle(_up, this.px[o + 5]), _s.set(this.px[o + 3], 1, this.px[o + 3] * this.pAsp[i]));
        this.pools.setMatrixAt(i, _m);
      }
      this.pools.instanceMatrix.needsUpdate = true;
      this.growing = any;
    }
    // Streaks ooze down the wall, slowing as they go.
    if (this.oozing) {
      let any = false;
      for (let i = 0; i < this.nw; i++) {
        const len = this.wLen[i * 2];
        const to = this.wLen[i * 2 + 1];
        if (to - len > 0.002 && this.wAge[i] > 0.8) {
          this.wLen[i * 2] = len + (to - len) * Math.min(1, dt * 0.18) + dt * 0.004;
          this._wallMatrix(i);
          any = true;
        } else if (to - len > 0.002) any = true;
      }
      if (any) this.streaks.instanceMatrix.needsUpdate = true;
      this.oozing = any;
    }
    // Ageing: everything darkens from bright wet red toward a dull dried brown.
    this._age += dt;
    for (let i = 0; i < this.ns; i++) this.sAge[i] += dt;
    for (let i = 0; i < this.np; i++) this.pAge[i] += dt;
    for (let i = 0; i < this.nw; i++) this.wAge[i] += dt;
    if (this._age >= 1) {
      this._age = 0;
      this._tint(this.splats, this.sAge, this.ns);
      this._tint(this.pools, this.pAge, this.np);
      this._tint(this.walls, this.wAge, this.nw);
      this._tint(this.streaks, this.wAge, this.nw);
    }
  }

  /** Re-colour an instanced mesh's items by how old they are. */
  _tint(im, ages, n) {
    if (!n || !im.instanceColor) return;
    for (let i = 0; i < n; i++) {
      const t = 1 - Math.exp(-ages[i] / DRY);
      im.setColorAt(i, _c.copy(this.fresh).lerp(this.dried, t));
    }
    im.instanceColor.needsUpdate = true;
  }

  /** Floating origin. */
  translate(dx, dz) {
    for (let i = 0; i < this.nd; i++) {
      this.dx[i * 3] += dx;
      this.dx[i * 3 + 2] += dz;
    }
    for (const [im, arr, n, stride] of [[this.splats, this.sx, this.ns, 4], [this.pools, this.px, this.np, 6]]) {
      for (let i = 0; i < n; i++) {
        arr[i * stride] += dx;
        arr[i * stride + 2] += dz;
        im.getMatrixAt(i, _m);
        _m.elements[12] += dx;
        _m.elements[14] += dz;
        im.setMatrixAt(i, _m);
      }
      im.instanceMatrix.needsUpdate = true;
    }
    for (let i = 0; i < this.nw; i++) {
      this.wx[i * 6] += dx;
      this.wx[i * 6 + 2] += dz;
      this._wallMatrix(i);
    }
    this.walls.instanceMatrix.needsUpdate = true;
    this.streaks.instanceMatrix.needsUpdate = true;
  }

  /** A new run. */
  clear() {
    this.nd = 0;
    this.ns = 0;
    this.np = 0;
    this.nw = 0;
    this.nextSplat = 0;
    this.nextPool = 0;
    this.nextWall = 0;
    this.growing = false;
    this.oozing = false;
    this.drops.count = 0;
    this.splats.count = 0;
    this.pools.count = 0;
    this.walls.count = 0;
    this.streaks.count = 0;
  }
}
