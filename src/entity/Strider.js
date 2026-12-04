import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';

const S = CONFIG.striders;
const TAU = Math.PI * 2;
const LEGS = 4;
const STRANDS = 3;
const TOES = 3;
const FORKS = 3;
const LEG_RINGS = 30;
const MAX_RINGS = 32;
/** Leg directions in the body frame: radians from forward, toward the right. */
const LEG_ANGLE = [0.95, 2.3, -2.3, -0.95];
/** Where the legs join the knot (body frame). */
const HIP_R = 0.22;
const HIP_Y = -0.13;

// Scratch centreline for the strand being emitted (never allocated per frame).
const CX = new Float32Array(MAX_RINGS);
const CY = new Float32Array(MAX_RINGS);
const CZ = new Float32Array(MAX_RINGS);
const CR = new Float32Array(MAX_RINGS);
// The shared leg centreline all three strands of a leg twist around.
const BX = new Float32Array(LEG_RINGS);
const BY = new Float32Array(LEG_RINGS);
const BZ = new Float32Array(LEG_RINGS);
/** cos/sin tables per radial segment count. */
const COS = [];
const SIN = [];
for (let r = 3; r <= 8; r++) {
  COS[r] = new Float32Array(r);
  SIN[r] = new Float32Array(r);
  for (let k = 0; k < r; k++) {
    COS[r][k] = Math.cos((k / r) * TAU);
    SIN[r][k] = Math.sin((k / r) * TAU);
  }
}
const _v = new THREE.Vector3();
/** smoothstep 0..1 */
function sstep(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}
const _w = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();

/** Cubic Bézier, one axis. */
function bez(a, b, c, d, t) {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

/** Triangular bump centred on 0, width 1. */
function tri(x) {
  return Math.max(0, 1 - Math.abs(x));
}

/**
 * The lumpy glossy knot the legs hang from: a noise-displaced sphere with a few knuckles.
 * @param {Rng} rng
 */
function buildCore(rng) {
  const g = new THREE.SphereGeometry(1, 30, 22);
  const p = g.getAttribute('position');
  const ph = [];
  for (let i = 0; i < 9; i++) ph.push(rng.range(0, TAU));
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n =
      0.5 * Math.sin(3.1 * x + ph[0]) * Math.sin(2.7 * y + ph[1]) * Math.sin(3.4 * z + ph[2]) +
      0.3 * Math.sin(7.3 * x + ph[3]) * Math.sin(6.1 * y + ph[4]) * Math.sin(7.9 * z + ph[5]) +
      0.15 * Math.sin(13 * x + ph[6]) * Math.sin(12 * y + ph[7]) * Math.sin(14 * z + ph[8]);
    const r = 1 + n * 0.42;
    // Heavier at the bottom where the legs join; the top pinches into the finger crown.
    const sag = y < 0 ? 1 + -y * 0.12 : 1 - y * 0.1;
    p.setXYZ(i, x * r * 0.34 * sag, y * r * 0.27 * sag, z * r * 0.31 * sag);
  }
  const parts = [g];
  // Knuckles where the legs join.
  for (let l = 0; l < LEGS; l++) {
    const a = LEG_ANGLE[l];
    const k = new THREE.SphereGeometry(rng.range(0.085, 0.115), 12, 9);
    k.scale(1, 0.8, 1.15);
    k.translate(Math.sin(a) * 0.22, -0.13, -Math.cos(a) * 0.19);
    parts.push(k);
  }
  // A few blisters.
  for (let i = 0; i < 5; i++) {
    const a = rng.range(0, TAU);
    const k = new THREE.SphereGeometry(rng.range(0.045, 0.075), 10, 8);
    k.translate(Math.cos(a) * 0.28, rng.range(-0.06, 0.15), Math.sin(a) * 0.25);
    parts.push(k);
  }
  const merged = /** @type {THREE.BufferGeometry} */ (mergeGeometries(parts));
  merged.computeVertexNormals();
  for (const q of parts) q.dispose();
  return merged;
}

/**
 * What the fingers close over: a wet red pit ringed with small pale teeth, only visible when
 * the crown opens (listening hard, or right in front of your face).
 */
function buildInner() {
  const flesh = new THREE.SphereGeometry(1, 24, 14);
  const fp = flesh.getAttribute('position');
  for (let i = 0; i < fp.count; i++) {
    const x = fp.getX(i);
    const y = fp.getY(i);
    const z = fp.getZ(i);
    const r = 1 + 0.22 * Math.sin(x * 9.1 + 1.3) * Math.sin(z * 8.3 + 0.4) + 0.1 * Math.sin(y * 13 + x * 7);
    fp.setXYZ(i, x * r, y * r, z * r);
  }
  flesh.scale(0.19, 0.075, 0.17);
  flesh.translate(0, 0.18, 0);
  // The throat: a dark hole in the middle of it.
  const throat = new THREE.SphereGeometry(0.07, 14, 10);
  throat.scale(1, 0.6, 0.9);
  throat.translate(0, 0.228, 0);
  const parts = [flesh, throat];
  const colors = [];
  const push = (geo, c) => {
    const n = geo.getAttribute('position').count;
    for (let i = 0; i < n; i++) colors.push(c[0], c[1], c[2]);
  };
  push(flesh, CONFIG.striders.innerColor);
  push(throat, [0.01, 0.002, 0.002]);
  const teeth = 16;
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * TAU;
    const t = new THREE.ConeGeometry(0.014, 0.085 + (i % 3) * 0.025, 5);
    // Point inward and up, rooted on the rim.
    t.rotateZ(-Math.PI / 2 + 0.5);
    t.rotateY(-a);
    t.translate(Math.cos(a) * 0.15, 0.21, Math.sin(a) * 0.14);
    parts.push(t);
    push(t, [0.62, 0.58, 0.48]);
  }
  for (const q of parts) {
    q.deleteAttribute('uv');
  }
  const merged = /** @type {THREE.BufferGeometry} */ (mergeGeometries(parts));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  merged.computeVertexNormals();
  for (const q of parts) q.dispose();
  return merged;
}

/**
 * A set of tubes sharing one dynamic vertex buffer. Each strand is `rings` cross-sections of
 * `radial` vertices; indices are static, positions and normals are rewritten when it moves.
 */
class TubeSet {
  constructor() {
    /** @type {Array<{ rings: number, radial: number, flat: number, v0: number }>} */
    this.strands = [];
    this.count = 0;
    /** @type {number[]} */
    this.index = [];
  }

  add(rings, radial, flat = 1) {
    const s = { rings, radial, flat, v0: this.count };
    for (let i = 0; i < rings - 1; i++) {
      for (let k = 0; k < radial; k++) {
        const a = s.v0 + i * radial + k;
        const b = s.v0 + i * radial + ((k + 1) % radial);
        const c = a + radial;
        const d = b + radial;
        this.index.push(a, b, c, b, d, c);
      }
    }
    this.count += rings * radial;
    this.strands.push(s);
    return s;
  }
}

/**
 * @typedef {{
 *   x: number, y: number, z: number,
 *   yaw: number, speed: number, vx: number, vz: number,
 *   mode: string, ceil: number,
 * }} StriderPose
 */

/**
 * One Strider's body: a glossy black knot crowned with curled, leathery fingers, hung on four
 * long legs of twisted sinew that end in splayed claws, with a limp forked tendril dangling
 * from its underside. Everything but the knot is a set of tubes re-shaped every frame on the
 * CPU from a procedural gait (each foot is planted until it strays too far, then steps), so the
 * legs bend, splay against walls and cast real shadows.
 */
export class Strider {
  /**
   * @param {THREE.Material} bodyMat
   * @param {THREE.Material} innerMat
   * @param {import('../world/WorldGrid.js').WorldGrid} grid
   * @param {number} seed
   */
  constructor(bodyMat, innerMat, grid, seed) {
    this.grid = grid;
    this.rng = new Rng(seed);
    const rng = this.rng;
    /**
     * What is drawn eases a hair behind the simulation (position, facing), and the body's weight
     * shifts over the feet that are down; a blow shoves it back, a strike throws it forward.
     */
    this.px = 0;
    this.pz = 0;
    this._shX = 0;
    this._shZ = 0;
    this._kick = 0;
    this._accel = 0;
    this._vsp = 0;
    this.root = new THREE.Group();
    this.root.name = 'strider';
    this.body = new THREE.Group();
    this.body.rotation.order = 'YXZ';
    this.core = new THREE.Mesh(buildCore(rng), bodyMat);
    this.core.castShadow = true;
    this.inner = new THREE.Mesh(buildInner(), innerMat);
    this.body.add(this.core, this.inner);
    this.root.add(this.body);

    // --- Strands -----------------------------------------------------------------------------
    const set = new TubeSet();
    this.legStrands = [];
    this.toeStrands = [];
    this.loopStrands = [];
    for (let l = 0; l < LEGS; l++) {
      const strands = [];
      for (let s = 0; s < STRANDS; s++) strands.push(set.add(LEG_RINGS, s === 0 ? 6 : 5));
      this.legStrands.push(strands);
      const toes = [];
      for (let t = 0; t < TOES; t++) toes.push(set.add(8, 4));
      this.toeStrands.push(toes);
      this.loopStrands.push(set.add(12, 4));
    }
    this.tendril = set.add(24, 6);
    this.forks = [];
    for (let f = 0; f < FORKS; f++) this.forks.push(set.add(9, 4));
    this.fingerStrands = [];
    for (let f = 0; f < S.fingers; f++) this.fingerStrands.push(set.add(12, 6, 0.42));

    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(set.count * 3);
    this.nrm = new Float32Array(set.count * 3);
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.nrmAttr = new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('normal', this.nrmAttr);
    geo.setIndex(set.index);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3.4);
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, bodyMat);
    this.mesh.castShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.root.add(this.mesh);
    this.vertexCount = set.count;

    // --- Static shape (each Strider is gnarled differently) -----------------------------------
    this.legShape = [];
    for (let l = 0; l < LEGS; l++) {
      this.legShape.push({
        k1: rng.range(0.32, 0.5),
        a1: rng.range(0.05, 0.13) * (rng.chance(0.5) ? 1 : -1),
        k2: rng.range(0.6, 0.8),
        a2: rng.range(0.03, 0.08) * (rng.chance(0.5) ? 1 : -1),
        f: rng.range(1.2, 2.2),
        ph: rng.range(0, TAU),
        side: rng.range(0.03, 0.07),
        twist: rng.range(1.6, 3.2) * (rng.chance(0.5) ? 1 : -1),
        sepPh: [rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU)],
        sepF: [rng.range(2, 4.5), rng.range(2, 4.5), rng.range(2, 4.5)],
        reach: rng.range(0.9, 1.1),
        thick: rng.range(0.85, 1.15),
      });
    }
    this.fingerShape = [];
    for (let f = 0; f < S.fingers; f++) {
      this.fingerShape.push({
        a: (f / S.fingers) * TAU + rng.range(-0.25, 0.25),
        len: rng.range(0.78, 1.18),
        w: rng.range(0.8, 1.2),
        ph: rng.range(0, TAU),
        lean: rng.range(-0.25, 0.25),
      });
    }

    // --- Gait state -------------------------------------------------------------------------------
    this.fx = new Float32Array(LEGS);
    this.fy = new Float32Array(LEGS);
    this.fz = new Float32Array(LEGS);
    this.sx = new Float32Array(LEGS);
    this.sy = new Float32Array(LEGS);
    this.sz = new Float32Array(LEGS);
    this.tx = new Float32Array(LEGS);
    this.ty = new Float32Array(LEGS);
    this.tz = new Float32Array(LEGS);
    this.u = new Float32Array(LEGS);
    this.dur = new Float32Array(LEGS);
    this.lift = new Float32Array(LEGS);
    this.air = new Uint8Array(LEGS);
    this.restX = new Float32Array(LEGS);
    this.restZ = new Float32Array(LEGS);
    this.hipX = new Float32Array(LEGS);
    this.hipY = new Float32Array(LEGS);
    this.hipZ = new Float32Array(LEGS);
    this.h = S.bodyHeight;
    this.open = 0;
    this.time = rng.range(0, 100);
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this._twitch = 0;
    this._twY = 0;
    this._twP = 0;
    this._twR = 0;
    this._tapTimer = 1;
    this._lastX = 0;
    this._lastZ = 0;
    this._snapped = false;
    // Tendril tip (spring).
    this.tipX = 0;
    this.tipY = 0;
    this.tipZ = 0;
    this.tipVX = 0;
    this.tipVY = 0;
    this.tipVZ = 0;
    this.mode = 'still';
    /** A strike under way: seconds in (−1 when not), and the second claw still to come. */
    this._strikeT = -1;
    this._strikeX = 0;
    this._strikeZ = 0;
    this._claw = 0;
    /** Called when a foot lands: (x, y, z, rushing). */
    this.onLand = /** @type {((x: number, y: number, z: number, rush: boolean) => void) | null} */ (null);
    this._jumpscare = false;
  }

  /** @param {boolean} v */
  setVisible(v) {
    this.root.visible = v;
  }

  /**
   * Plant every foot where it wants to be (spawn, teleport, origin shift).
   * @param {StriderPose} st
   */
  snap(st) {
    this._jumpscare = false;
    this.yaw = st.yaw;
    this.px = st.x;
    this.pz = st.z;
    this._shX = this._shZ = this._kick = 0;
    this._vsp = Math.hypot(st.vx, st.vz);
    this._accel = 0;
    this.mode = st.mode;
    this.h = this._bodyHeight(st);
    this.open = 0;
    this.inner.visible = false;
    this._placeBody(st, 0);
    this._rest(st);
    for (let i = 0; i < LEGS; i++) {
      this.fx[i] = this.restX[i];
      this.fz[i] = this.restZ[i];
      this.fy[i] = this.grid.floorAt(this.fx[i], this.fz[i]);
      this.air[i] = 0;
    }
    this.tipX = st.x;
    this.tipY = st.y + 0.3;
    this.tipZ = st.z;
    this.tipVX = this.tipVY = this.tipVZ = 0;
    this._lastX = st.x;
    this._lastZ = st.z;
    this._snapped = true;
  }

  /** Floating-origin shift. */
  translate(dx, dz) {
    for (let i = 0; i < LEGS; i++) {
      this.fx[i] += dx;
      this.fz[i] += dz;
      this.sx[i] += dx;
      this.sz[i] += dz;
      this.tx[i] += dx;
      this.tz[i] += dz;
    }
    this.tipX += dx;
    this.tipZ += dz;
    this._lastX += dx;
    this._lastZ += dz;
    this.px += dx;
    this.pz += dz;
  }

  // ------------------------------------------------------------------------------------------
  // Per frame
  // ------------------------------------------------------------------------------------------

  /**
   * Advance the gait and (optionally) re-shape the mesh.
   * @param {number} dt frame time
   * @param {StriderPose} st
   * @param {boolean} animate rebuild the geometry this frame (it's near and on screen)
   */
  update(dt, st, animate) {
    if (!this._snapped || Math.hypot(st.x - this._lastX, st.z - this._lastZ) > 4) this.snap(st);
    this._lastX = st.x;
    this._lastZ = st.z;
    this.time += dt;
    this.mode = st.mode;
    const rush = st.mode === 'rush';

    // Body height: as tall as the room allows, lower to listen, folded when frozen, down on the
    // floor when dead.
    const dead = st.mode === 'dead';
    const h = this._bodyHeight(st);
    this.h += (h - this.h) * (1 - Math.exp(-dt * (rush ? 7 : st.mode === 'freeze' ? 5 : dead ? 3.2 : 2.5)));
    const openTarget = dead ? 0.3 : st.mode === 'listen' ? 0.38 : st.mode === 'feel' ? 0.5 : rush ? 0.22 : 0.04;
    this.open += (openTarget - this.open) * Math.min(1, dt * 3);
    this.inner.visible = this.open > 0.12;

    // Twitches: a sudden, wrong jolt of the whole body.
    if (this._twitch > 0) {
      this._twitch -= dt;
      if (this._twitch <= 0) this._twY = this._twP = this._twR = 0;
    } else if (st.mode !== 'freeze' && this.rng.chance(S.twitchChancePerSecond * dt * (dead ? 0.4 : 1))) {
      this._twitch = this.rng.range(0.08, 0.22);
      this._twY = this.rng.range(-0.35, 0.35);
      this._twP = this.rng.range(-0.18, 0.18);
      this._twR = this.rng.range(-0.25, 0.25);
    }
    if (this._strikeT >= 0) {
      this._strikeT += dt;
      if (this._strikeT > 0.45 || st.mode === 'dead' || st.mode === 'freeze') this._strikeT = -1;
      else this.open += (0.95 - this.open) * Math.min(1, dt * 10);
    }
    // Ease toward the simulation (its fixed step is not the screen's), quick enough that the sudden
    // jerks it makes toward a sound still read as jerks.
    if (dt > 0) {
      const kp = 1 - Math.exp(-dt * 24);
      this.px += (st.x - this.px) * kp;
      this.pz += (st.z - this.pz) * kp;
      let dy = st.yaw - this.yaw;
      while (dy > Math.PI) dy -= TAU;
      while (dy < -Math.PI) dy += TAU;
      this.yaw += dy * (1 - Math.exp(-dt * 32));
      const sp = Math.hypot(st.vx, st.vz);
      this._accel += ((sp - this._vsp) / dt - this._accel) * (1 - Math.exp(-dt * 5));
      this._vsp = sp;
      this._kick *= Math.exp(-dt * 6);
    }
    this._placeBody(st, dt);
    this._rest(st);
    this._gait(dt, st);
    this._tendril(dt, st);
    if (animate) this._build();
  }

  /**
   * A strike at someone at (x, z): it rears, the crown opens, one front claw goes up high and
   * stabs down on them, the other a beat after.
   */
  strike(x, z) {
    this._strikeT = 0;
    this._strikeX = x;
    this._strikeZ = z;
    // One front claw, then the other next time: a fast swing up and down onto them.
    this._claw = this._claw ? 0 : 3;
    this._startStep(this._claw, x + this.rng.range(-0.2, 0.2), z + this.rng.range(-0.2, 0.2), 0.2, 1.25);
  }

  /** A blow: the whole body jerks. */
  jolt() {
    this._kick = 0.3;
    this._twitch = 0.28;
    this._twY = this.rng.range(-0.55, 0.55);
    this._twP = this.rng.range(-0.4, 0.4);
    this._twR = this.rng.range(-0.45, 0.45);
  }

  /** @param {StriderPose} st */
  _bodyHeight(st) {
    if (st.mode === 'dead') return 0.3;
    let h = Math.min(S.bodyHeight, Math.max(S.minBodyHeight, st.ceil - st.y - S.ceilingClearance));
    switch (st.mode) {
      case 'listen': h -= 0.24; break;
      case 'feel': h -= 0.32; break;
      case 'rush': h -= 0.14; break;
      case 'creep': h -= 0.1; break;
      case 'freeze': h = S.minBodyHeight - 0.2; break;
      default: break;
    }
    return Math.max(1.05, h);
  }

  /** Body transform: bob with the feet, lean into a rush, wobble, twitch. */
  _placeBody(st, dt) {
    let airCount = 0;
    for (let i = 0; i < LEGS; i++) airCount += this.air[i];
    const t = this.time;
    const still = st.mode === 'freeze' || st.mode === 'dead';
    const bob = st.mode === 'dead' ? 0 : -0.035 * airCount + 0.025 * Math.sin(t * 1.3) + (still ? 0 : 0.012 * Math.sin(t * 5.1));
    let lean = st.mode === 'rush' ? -0.3 : st.mode === 'listen' || st.mode === 'feel' ? 0.12 : st.mode === 'dead' ? 0.35 : 0;
    // Striking: reared back, then thrown forward onto them.
    let rear = 0;
    if (this._strikeT >= 0) {
      const u = this._strikeT;
      lean = u < 0.08 ? 0.35 : u < 0.28 ? -0.5 : -0.15;
      rear = u < 0.08 ? 0.22 * (u / 0.08) : u < 0.28 ? 0.22 - (u - 0.08) * 1.6 : -0.1;
    }
    // Speeding up leans it forward, slowing down back.
    if (!still) lean += Math.max(-0.12, Math.min(0.12, -this._accel * 0.03));
    this.pitch += (lean - this.pitch) * Math.min(1, dt * (this._strikeT >= 0 ? 14 : 4));
    this.roll = st.mode === 'dead' ? 0.28 : 0.05 * Math.sin(t * 0.9) + 0.03 * Math.sin(t * 2.3);
    // Its weight settles over the feet that are down: the body drifts toward their middle.
    let cx = 0;
    let cz = 0;
    let n = 0;
    for (let i = 0; i < LEGS; i++) {
      if (this.air[i]) continue;
      cx += this.fx[i];
      cz += this.fz[i];
      n++;
    }
    let wx = 0;
    let wz = 0;
    if (n > 0 && !still) {
      wx = Math.max(-0.28, Math.min(0.28, (cx / n - this.px) * 0.35));
      wz = Math.max(-0.28, Math.min(0.28, (cz / n - this.pz) * 0.35));
    }
    const ks = dt > 0 ? 1 - Math.exp(-dt * 7) : 1;
    this._shX += (wx - this._shX) * ks;
    this._shZ += (wz - this._shZ) * ks;
    // Thrown forward onto whoever it strikes; shoved back by a blow.
    let ox = this._shX;
    let oz = this._shZ;
    if (this._strikeT >= 0) {
      const u = this._strikeT;
      const env = u < 0.08 ? 0 : u < 0.28 ? sstep((u - 0.08) / 0.2) : 1 - sstep((u - 0.28) / 0.17);
      const dx = this._strikeX - this.px;
      const dz = this._strikeZ - this.pz;
      const d = Math.hypot(dx, dz) || 1;
      ox += (dx / d) * 0.55 * env;
      oz += (dz / d) * 0.55 * env;
    }
    ox += Math.sin(this.yaw) * this._kick;
    oz += Math.cos(this.yaw) * this._kick;
    const b = this.body;
    b.position.set(this.px + ox, st.y + this.h + bob + rear, this.pz + oz);
    b.rotation.set(this.pitch + this._twP, this.yaw + this._twY, this.roll + this._twR);
    b.updateMatrixWorld(true);
    // Hips (world).
    for (let l = 0; l < LEGS; l++) {
      const a = LEG_ANGLE[l];
      _v.set(Math.sin(a) * HIP_R, HIP_Y, -Math.cos(a) * HIP_R * 0.88).applyMatrix4(b.matrixWorld);
      this.hipX[l] = _v.x;
      this.hipY[l] = _v.y;
      this.hipZ[l] = _v.z;
    }
  }

  /** Where each foot wants to be: splayed around the body, pulled in by walls, led by velocity. */
  _rest(st) {
    const splay = /** @type {any} */ (S.splay)[st.mode] ?? S.splay.roam;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const lead = st.speed > 0.15 ? S.stepLead : 0;
    for (let l = 0; l < LEGS; l++) {
      const a = LEG_ANGLE[l];
      const dx = fx * Math.cos(a) + rx * Math.sin(a);
      const dz = fz * Math.cos(a) + rz * Math.sin(a);
      const want = splay * this.legShape[l].reach;
      const hit = this.grid.raycast(st.x, st.z, dx, dz, want + 0.35, true, true);
      const d = Math.max(0.3, Math.min(want, hit - 0.2));
      this.restX[l] = st.x + dx * d + st.vx * lead;
      this.restZ[l] = st.z + dz * d + st.vz * lead;
    }
  }

  /** Step feet that strayed too far; never lift two neighbours at once. */
  _gait(dt, st) {
    const rush = st.mode === 'rush';
    for (let i = 0; i < LEGS; i++) {
      if (!this.air[i]) continue;
      this.u[i] += dt / this.dur[i];
      const u = Math.min(1, this.u[i]);
      // Ease: snap up, hang, stab down.
      const e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
      this.fx[i] = this.sx[i] + (this.tx[i] - this.sx[i]) * e;
      this.fz[i] = this.sz[i] + (this.tz[i] - this.sz[i]) * e;
      this.fy[i] = this.sy[i] + (this.ty[i] - this.sy[i]) * e + Math.sin(Math.PI * u) * this.lift[i];
      if (u >= 1) {
        this.air[i] = 0;
        this.fy[i] = this.ty[i];
        if (this.onLand) this.onLand(this.fx[i], this.fy[i], this.fz[i], rush);
      }
    }
    let airCount = 0;
    for (let i = 0; i < LEGS; i++) airCount += this.air[i];
    // Dead: the feet stay where they were when it went down.
    if (st.mode === 'dead') return;
    const moving = st.speed > 0.15;
    const threshold = moving ? S.stepThreshold : S.settleThreshold;
    const maxAir = moving ? 2 : 1;
    if (airCount < maxAir) {
      let best = -1;
      let bestErr = threshold;
      for (let i = 0; i < LEGS; i++) {
        if (this.air[i] || this.air[(i + 1) % LEGS] || this.air[(i + 3) % LEGS]) continue;
        const err = Math.hypot(this.fx[i] - this.restX[i], this.fz[i] - this.restZ[i]);
        if (err > bestErr) {
          bestErr = err;
          best = i;
        }
      }
      if (best >= 0) {
        const dur = Math.max(0.09, Math.min(0.5, S.stepSeconds / (1 + st.speed * 0.35)));
        const tx = this.restX[best] + st.vx * dur * 0.6;
        const tz = this.restZ[best] + st.vz * dur * 0.6;
        this._startStep(best, tx, tz, dur, S.stepLift * (0.7 + 0.5 * Math.min(1, st.speed / 4)));
      }
    }
    // Listening: a front claw lifts and taps the floor, feeling for you.
    if ((st.mode === 'listen' || st.mode === 'feel') && !moving) {
      this._tapTimer -= dt;
      if (this._tapTimer <= 0) {
        this._tapTimer = this.rng.range(S.tapInterval[0], S.tapInterval[1]);
        const leg = this.rng.chance(0.5) ? 0 : 3;
        if (!this.air[leg] && !this.air[1] && !this.air[2]) {
          const a = this.rng.range(0, TAU);
          this._startStep(leg, this.fx[leg] + Math.cos(a) * 0.08, this.fz[leg] + Math.sin(a) * 0.08, 0.2, 0.22);
        }
      }
    }
  }

  _startStep(i, tx, tz, dur, lift) {
    this.air[i] = 1;
    this.u[i] = 0;
    this.dur[i] = dur;
    this.lift[i] = lift;
    this.sx[i] = this.fx[i];
    this.sy[i] = this.fy[i];
    this.sz[i] = this.fz[i];
    this.tx[i] = tx;
    this.tz[i] = tz;
    this.ty[i] = this.grid.floorAt(tx, tz);
  }

  /** The dangling tendril's tip lags behind the body on a damped spring and drags the floor. */
  _tendril(dt, st) {
    if (dt <= 0) return;
    const k = 16;
    const damp = Math.exp(-dt * 3.2);
    const sway = 0.12 * Math.sin(this.time * 0.8);
    const gx = st.x + sway;
    const gy = st.y + 0.32;
    const gz = st.z + 0.1 * Math.cos(this.time * 0.6);
    this.tipVX = (this.tipVX + (gx - this.tipX) * k * dt) * damp;
    this.tipVY = (this.tipVY + (gy - this.tipY) * k * dt) * damp;
    this.tipVZ = (this.tipVZ + (gz - this.tipZ) * k * dt) * damp;
    this.tipX += this.tipVX * dt;
    this.tipY += this.tipVY * dt;
    this.tipZ += this.tipVZ * dt;
    const floor = st.y + 0.08;
    if (this.tipY < floor) this.tipY = floor;
  }

  // ------------------------------------------------------------------------------------------
  // Geometry
  // ------------------------------------------------------------------------------------------

  /** Rewrite every strand. */
  _build() {
    const t = this.time;
    for (let l = 0; l < LEGS; l++) this._buildLeg(l, t);
    this._buildTendril();
    this._buildFingers(t);
    this.geo.boundingSphere.center.copy(this.body.position);
    this.geo.boundingSphere.center.y -= this.h * 0.45;
    this.posAttr.needsUpdate = true;
    this.nrmAttr.needsUpdate = true;
  }

  _buildLeg(l, time) {
    const sh = this.legShape[l];
    const hx = this.hipX[l];
    const hy = this.hipY[l];
    const hz = this.hipZ[l];
    const fx = this.fx[l];
    const fy = this.fy[l];
    const fz = this.fz[l];
    let ox = fx - hx;
    let oz = fz - hz;
    const w = Math.hypot(ox, oz) || 1e-3;
    ox /= w;
    oz /= w;
    const sx = -oz;
    const sz = ox;
    const drop = Math.max(0.3, hy - fy);
    // Ankle: the leg ends a hand's width above the claws.
    const ay = fy + 0.07;
    // Shoulder arch out and up, then a long fall to the ankle.
    const p1x = hx + ox * w * 0.46;
    const p1y = hy + 0.16 + drop * 0.05;
    const p1z = hz + oz * w * 0.46;
    const p2x = fx + ox * w * 0.07;
    const p2y = ay + drop * 0.5;
    const p2z = fz + oz * w * 0.07;
    const n = LEG_RINGS;
    const sway = 0.012 * Math.sin(time * 1.7 + l * 1.9);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const env = Math.sin(Math.PI * u);
      // Crooked knees and a slow wobble, pinned at both ends.
      const kink = sh.a1 * tri((u - sh.k1) / 0.14) + sh.a2 * tri((u - sh.k2) / 0.1);
      const wob = sh.side * Math.sin(u * sh.f * TAU + sh.ph) * env + sway * env;
      BX[i] = bez(hx, p1x, p2x, fx, u) + ox * kink + sx * wob;
      BY[i] = bez(hy, p1y, p2y, ay, u) + kink * 0.3;
      BZ[i] = bez(hz, p1z, p2z, fz, u) + oz * kink + sz * wob;
    }
    // Three sinews twist around that line, parting and rejoining.
    for (let s = 0; s < STRANDS; s++) {
      const base = (s / STRANDS) * TAU;
      const main = s === 0;
      const r0 = (main ? 0.03 : 0.019) * sh.thick;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const ang = base + sh.twist * u * TAU;
        const part = Math.max(0, Math.sin(u * sh.sepF[s] * TAU + sh.sepPh[s]));
        const sep = (0.008 + 0.034 * part * part) * Math.sin(Math.PI * Math.min(1, u * 1.15));
        const c = Math.cos(ang) * sep;
        const q = Math.sin(ang) * sep;
        CX[i] = BX[i] + sx * c + ox * q * 0.6;
        CY[i] = BY[i] + q * 0.8;
        CZ[i] = BZ[i] + sz * c + oz * q * 0.6;
        const knot = 1 + 0.45 * tri((u - sh.k1) / 0.07) + 0.3 * tri((u - sh.k2) / 0.06);
        CR[i] = r0 * (1 - 0.55 * u) * knot + 0.002;
      }
      this._emit(this.legStrands[l][s], sx, 0, sz);
    }
    // A loose thread sagging between two points of the leg.
    {
      const a = 7;
      const b = 16;
      const k = 0.14 + 0.03 * Math.sin(time * 1.1 + l);
      const lp = this.loopStrands[l];
      for (let i = 0; i < lp.rings; i++) {
        const u = i / (lp.rings - 1);
        CX[i] = bez(BX[a], BX[a] + ox * k, BX[b] + ox * (k + 0.04), BX[b], u);
        CY[i] = bez(BY[a], BY[a] - 0.14, BY[b] + 0.02, BY[b], u);
        CZ[i] = bez(BZ[a], BZ[a] + oz * k, BZ[b] + oz * (k + 0.04), BZ[b], u);
        CR[i] = 0.0045;
      }
      this._emit(lp, sx, 0, sz);
    }
    // Claws: three long toes splayed from the ankle, curled under while the foot is up.
    const curl = this.air[l] ? Math.sin(Math.PI * Math.min(1, this.u[l])) : 0;
    const baseA = Math.atan2(oz, ox);
    for (let k = 0; k < TOES; k++) {
      const a = baseA + (k - 1) * 0.78;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const len = k === 1 ? 0.27 : 0.22;
      const q1x = fx + dx * 0.09;
      const q1y = ay + 0.03;
      const q1z = fz + dz * 0.09;
      // Planted: tip dug into the carpet. Lifted: hooked back underneath.
      const q2x = fx + dx * (len * 0.8 - curl * len * 0.5);
      const q2y = fy + 0.03 - curl * 0.02;
      const q2z = fz + dz * (len * 0.8 - curl * len * 0.5);
      const q3x = fx + dx * (len - curl * len * 0.85);
      const q3y = fy + 0.004 - curl * 0.07;
      const q3z = fz + dz * (len - curl * len * 0.85);
      const toe = this.toeStrands[l][k];
      for (let i = 0; i < toe.rings; i++) {
        const u = i / (toe.rings - 1);
        CX[i] = bez(fx, q1x, q2x, q3x, u);
        CY[i] = bez(ay, q1y, q2y, q3y, u);
        CZ[i] = bez(fz, q1z, q2z, q3z, u);
        CR[i] = 0.013 * (1 - u) + 0.0015;
      }
      this._emit(toe, -dz, 0, dx);
    }
  }

  _buildTendril() {
    const b = this.body.matrixWorld;
    _v.set(0, -0.25, 0.03).applyMatrix4(b);
    const ox = _v.x;
    const oy = _v.y;
    const oz = _v.z;
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const td = this.tendril;
    const tx = this.tipX;
    const ty = this.tipY;
    const tz = this.tipZ;
    const hang = Math.max(0.3, oy - ty);
    for (let i = 0; i < td.rings; i++) {
      const u = i / (td.rings - 1);
      const wob = 0.03 * Math.sin(u * 9 + this.time * 1.4) * Math.sin(Math.PI * u);
      CX[i] = bez(ox, ox, tx, tx, u) + rx * wob;
      CY[i] = bez(oy, oy - hang * 0.45, ty + hang * 0.4, ty, u);
      CZ[i] = bez(oz, oz, tz, tz, u) + rz * wob;
      CR[i] = 0.022 * (1 - u * 0.6) * (1 + 0.3 * tri((u - 0.55) / 0.08));
    }
    this._emit(td, rx, 0, rz);
    // Forks splay out and drag on the floor.
    const floor = this.grid.floorAt(tx, tz) + 0.006;
    for (let f = 0; f < FORKS; f++) {
      const a = this.yaw + (f / FORKS) * TAU + 0.4;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const reach = 0.16 + 0.05 * f;
      const gx = tx + dx * reach - this.tipVX * 0.06;
      const gz = tz + dz * reach - this.tipVZ * 0.06;
      const gy = Math.min(ty - 0.02, floor);
      const fk = this.forks[f];
      for (let i = 0; i < fk.rings; i++) {
        const u = i / (fk.rings - 1);
        CX[i] = bez(tx, tx + dx * 0.05, gx - dx * 0.05, gx, u);
        CY[i] = bez(ty, ty - 0.12, gy + 0.08, gy, u);
        CZ[i] = bez(tz, tz + dz * 0.05, gz - dz * 0.05, gz, u);
        CR[i] = 0.01 * (1 - u) + 0.0015;
      }
      this._emit(fk, -dz, 0, dx);
    }
  }

  /** The crown: leathery fingers curled shut over the top, opening like a hand. */
  _buildFingers(time) {
    const b = this.body.matrixWorld;
    const listen = this.mode === 'listen' || this.mode === 'feel';
    for (let f = 0; f < S.fingers; f++) {
      const sh = this.fingerShape[f];
      const ca = Math.cos(sh.a);
      const sa = Math.sin(sh.a);
      // Listening, the fingers flex one by one; frightened, they clamp shut.
      let o = this.open;
      if (listen) o += 0.18 * Math.sin(time * 3.1 + sh.ph);
      if (this._jumpscare) o = 0.85 + 0.15 * Math.sin(time * 31 + sh.ph * 3);
      o = Math.max(0, Math.min(1, o));
      const L = sh.len * 1.3;
      const bx = ca * 0.24;
      const by = 0.06;
      const bz = sa * 0.21;
      // Closed: a crown of folded flaps standing up, tips bent in and leaning. Open: splayed.
      const lx = -sa * sh.lean * 0.12;
      const lz = ca * sh.lean * 0.12;
      const c1x = bx + ca * 0.03;
      const c1y = by + 0.16 * L;
      const c1z = bz + sa * 0.03;
      const c2x = bx * 0.78 + lx * 0.5;
      const c2y = by + 0.32 * L;
      const c2z = bz * 0.78 + lz * 0.5;
      const c3x = bx * 0.42 + lx;
      const c3y = by + 0.4 * L;
      const c3z = bz * 0.42 + lz;
      const o1x = bx + ca * 0.15 * L;
      const o1y = by + 0.09 * L;
      const o1z = bz + sa * 0.15 * L;
      const o2x = bx + ca * 0.36 * L;
      const o2y = by + 0.12 * L;
      const o2z = bz + sa * 0.36 * L;
      const o3x = bx + ca * 0.47 * L;
      const o3y = by - 0.05 * L;
      const o3z = bz + sa * 0.47 * L;
      const fs = this.fingerStrands[f];
      const w = 0.066 * sh.w;
      for (let i = 0; i < fs.rings; i++) {
        const u = i / (fs.rings - 1);
        const px = bez(bx, c1x + (o1x - c1x) * o, c2x + (o2x - c2x) * o, c3x + (o3x - c3x) * o, u);
        const py = bez(by, c1y + (o1y - c1y) * o, c2y + (o2y - c2y) * o, c3y + (o3y - c3y) * o, u);
        const pz = bez(bz, c1z + (o1z - c1z) * o, c2z + (o2z - c2z) * o, c3z + (o3z - c3z) * o, u);
        _w.set(px, py, pz).applyMatrix4(b);
        CX[i] = _w.x;
        CY[i] = _w.y;
        CZ[i] = _w.z;
        const wrinkle = 1 + 0.16 * Math.sin(u * 17 + sh.ph);
        CR[i] = (w * Math.pow(1 - u, 0.7) + 0.005) * wrinkle;
      }
      // Flatten across the finger's sideways direction.
      _w.set(-sa, 0, ca).transformDirection(b);
      this._emit(fs, _w.x, _w.y, _w.z);
    }
  }

  /**
   * Write one strand from the scratch centreline. Frames come from a reference direction
   * perpendicular to the strand's plane, so they never flip.
   * @param {{ rings: number, radial: number, flat: number, v0: number }} s
   * @param {number} rx @param {number} ry @param {number} rz reference (roughly perpendicular)
   */
  _emit(s, rx, ry, rz) {
    const P = this.pos;
    const Nn = this.nrm;
    const n = s.rings;
    const R = s.radial;
    const flat = s.flat;
    const ct = COS[R];
    const st = SIN[R];
    let o = s.v0 * 3;
    for (let i = 0; i < n; i++) {
      const i0 = i > 0 ? i - 1 : 0;
      const i1 = i < n - 1 ? i + 1 : n - 1;
      let tx = CX[i1] - CX[i0];
      let ty = CY[i1] - CY[i0];
      let tz = CZ[i1] - CZ[i0];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      const d = rx * tx + ry * ty + rz * tz;
      let nx = rx - tx * d;
      let ny = ry - ty * d;
      let nz = rz - tz * d;
      let nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-4) {
        nx = ty;
        ny = -tx;
        nz = 0;
        nl = Math.hypot(nx, ny) || 1;
      }
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const bx = ty * nz - tz * ny;
      const by = tz * nx - tx * nz;
      const bz = tx * ny - ty * nx;
      const r = CR[i];
      const rf = r * flat;
      for (let k = 0; k < R; k++) {
        const c = ct[k];
        const sn = st[k];
        P[o] = CX[i] + nx * c * r + bx * sn * rf;
        P[o + 1] = CY[i] + ny * c * r + by * sn * rf;
        P[o + 2] = CZ[i] + nz * c * r + bz * sn * rf;
        let qx = nx * c * flat + bx * sn;
        let qy = ny * c * flat + by * sn;
        let qz = nz * c * flat + bz * sn;
        const ql = Math.hypot(qx, qy, qz) || 1;
        Nn[o] = qx / ql;
        Nn[o + 1] = qy / ql;
        Nn[o + 2] = qz / ql;
        o += 3;
      }
    }
  }

  // ------------------------------------------------------------------------------------------
  // Set pieces
  // ------------------------------------------------------------------------------------------

  /**
   * The catch: it folds down in front of the camera with its crown torn open toward you and
   * its legs planted all around you.
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} floorY floor under the camera
   */
  poseJumpscare(camera, floorY) {
    this._jumpscare = true;
    this.mode = 'jumpscare';
    camera.getWorldDirection(_bz);
    _bz.y = 0;
    _bz.normalize();
    const fwdX = _bz.x;
    const fwdZ = _bz.z;
    const rightX = -fwdZ;
    const rightZ = fwdX;
    // Crown toward the camera, its "front" pointing up, sinking a little below eye level.
    _by.set(-fwdX, 0.18, -fwdZ).normalize();
    _bx.set(0, -1, 0);
    _v.crossVectors(_by, _bx).normalize();
    _bx.crossVectors(_v, _by).normalize();
    _m.makeBasis(_v, _by, _bx);
    const b = this.body;
    b.position.set(camera.position.x + fwdX * 0.78, camera.position.y - 0.12, camera.position.z + fwdZ * 0.78);
    b.quaternion.setFromRotationMatrix(_m);
    b.updateMatrixWorld(true);
    // Legs planted around the player: two ahead, two beside and slightly behind.
    const px = camera.position.x;
    const pz = camera.position.z;
    const place = [[1.5, 1.25], [-0.35, 1.2], [-0.35, -1.2], [1.5, -1.25]];
    for (let l = 0; l < LEGS; l++) {
      const [f, r] = place[l];
      this.fx[l] = px + fwdX * f + rightX * r;
      this.fz[l] = pz + fwdZ * f + rightZ * r;
      this.fy[l] = floorY;
      this.air[l] = 0;
      const a = LEG_ANGLE[l];
      _v.set(Math.sin(a) * HIP_R, HIP_Y, -Math.cos(a) * HIP_R * 0.88).applyMatrix4(b.matrixWorld);
      this.hipX[l] = _v.x;
      this.hipY[l] = _v.y;
      this.hipZ[l] = _v.z;
    }
    this.tipX = b.position.x;
    this.tipY = floorY + 0.3;
    this.tipZ = b.position.z;
    this.open = 1;
    this.inner.visible = true;
    this._build();
    this.root.visible = true;
  }

  /**
   * Keep the jumpscare pose alive: the fingers spasm and the legs shudder.
   * @param {number} dt
   */
  animateJumpscare(dt) {
    this.time += dt;
    const k = 0.012;
    for (let l = 0; l < LEGS; l++) {
      this.hipX[l] += this.rng.range(-k, k);
      this.hipY[l] += this.rng.range(-k, k);
      this.hipZ[l] += this.rng.range(-k, k);
    }
    this._build();
  }
}
