import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';

const H = CONFIG.hazmats;
const TAU = Math.PI * 2;

/** Bone indices. */
export const BONE = Object.freeze({
  ROOT: 0, HIPS: 1, SPINE: 2, CHEST: 3, NECK: 4, HEAD: 5,
  UPPER_L: 6, FORE_L: 7, HAND_L: 8, UPPER_R: 9, FORE_R: 10, HAND_R: 11,
  THIGH_L: 12, SHIN_L: 13, FOOT_L: 14, THIGH_R: 15, SHIN_R: 16, FOOT_R: 17,
});
const PARENT = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 3, 9, 10, 1, 12, 13, 1, 15, 16];
/** Each bone's parent (−1 for the root). */
export const BONE_PARENT = PARENT;
/** Where each bone starts in the bind pose (standing straight, arms hanging, facing −Z). */
const BIND = [
  [0, 0, 0], [0, 0.97, 0], [0, 1.08, 0], [0, 1.36, 0], [0, 1.5, 0], [0, 1.58, 0],
  [-0.27, 1.44, 0], [-0.27, 1.15, 0], [-0.27, 0.9, 0],
  [0.27, 1.44, 0], [0.27, 1.15, 0], [0.27, 0.9, 0],
  [-0.105, 0.93, 0], [-0.105, 0.5, 0], [-0.105, 0.085, 0],
  [0.105, 0.93, 0], [0.105, 0.5, 0], [0.105, 0.085, 0],
];
const HIP_Y = BIND[BONE.HIPS][1];

/** Where the torch's lens is, in the left hand's frame (it points down the hand, −Y). */
export const LENS = Object.freeze({ x: 0, y: -0.238, z: -0.012 });

/** Things to hit with someone might have picked up. */
export const WEAPONS = ['pipe', 'crowbar', 'axe'];
/** Guns some of them carry. */
export const GUNS = ['pistol', 'rifle'];
/** Things to work with: notes, readings, pictures. */
export const TOOLS = ['clipboard', 'scanner', 'camera'];
/** What the scientists carry. */
export const LAB_TOOLS = ['vial', 'tablet', 'clipboard'];
/** Which action brings out which tool. */
export const TOOL_ACTION = Object.freeze({ clipboard: 'clipboard', scanner: 'scan', camera: 'photo', tablet: 'clipboard', vial: 'examine' });
/** The rifle's light, under the barrel in the right hand's frame (it points down the barrel, −Y). */
export const RIFLE_LENS = Object.freeze({ x: 0, y: -0.475, z: -0.014 });
/** Muzzles, in the right hand's frame. */
const MUZZLE = { pistol: [0, -0.2, -0.05], rifle: [0, -0.67, -0.066], shotgun: [0, -0.74, -0.066] };
/** The camera's flash, in the right hand's frame. */
export const CAMERA_FLASH = Object.freeze({ x: 0.045, y: -0.1, z: -0.075 });

// ---------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------

/** Deterministic smooth-ish 3D noise from a few sines (cheap, no tables). */
function wob(x, y, z, ph) {
  return (
    0.5 * Math.sin(x * 11.3 + ph) * Math.sin(y * 9.7 + ph * 1.7) * Math.sin(z * 12.1 + ph * 0.6) +
    0.3 * Math.sin(x * 23.1 - ph) * Math.sin(y * 19.3 + ph * 0.3) * Math.sin(z * 21.7 - ph * 1.1) +
    0.2 * Math.sin(x * 47 + y * 41 + ph * 2.1) * Math.sin(z * 43 - y * 37)
  );
}

/** smoothstep 0..1 */
function sstep(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/**
 * Skin weights for a chain of joints along Y. `zones` lists, per joint, [yFrom, yTo, boneFrom,
 * boneTo]: across that band the weight slides from one bone to the next. Outside every band a
 * vertex follows the bone of the band edge it's past. Shared by every part of a limb, so pieces
 * that overlap at a joint bend the same way and never crack apart.
 * @param {number[][]} zones ordered along the chain
 */
function chainSkin(zones) {
  return (x, y, z, o) => {
    for (let i = 0; i < zones.length; i++) {
      const [y0, y1, a, b] = zones[i];
      const t = (y - y0) / (y1 - y0);
      if (t <= 0) {
        o[0] = a; o[1] = a; o[2] = 1;
        return;
      }
      if (t < 1) {
        const w = sstep(t);
        o[0] = a; o[1] = b; o[2] = 1 - w;
        return;
      }
    }
    const last = zones[zones.length - 1][3];
    o[0] = last; o[1] = last; o[2] = 1;
  };
}

/** @param {number} b */
function rigid(b) {
  return (x, y, z, o) => {
    o[0] = b; o[1] = b; o[2] = 1;
  };
}

/** Accumulates bind-space parts into one skinned geometry. */
class Parts {
  constructor() {
    /** @type {number[]} */ this.P = [];
    /** @type {number[]} */ this.N = [];
    /** @type {number[]} */ this.C = [];
    /** @type {number[]} */ this.SI = [];
    /** @type {number[]} */ this.SW = [];
    /** @type {number[]} */ this.I = [];
    this.count = 0;
    this._s = [0, 0, 1];
    this._c = [0, 0, 0];
  }

  /**
   * @param {THREE.BufferGeometry} geo bind space, with normals
   * @param {number[] | ((x: number, y: number, z: number, o: number[]) => void)} color
   * @param {(x: number, y: number, z: number, o: number[]) => void} skin
   */
  add(geo, color, skin) {
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const base = this.count;
    const s = this._s;
    const c = this._c;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      this.P.push(x, y, z);
      this.N.push(n.getX(i), n.getY(i), n.getZ(i));
      if (typeof color === 'function') {
        color(x, y, z, c);
        this.C.push(c[0], c[1], c[2]);
      } else {
        this.C.push(color[0], color[1], color[2]);
      }
      skin(x, y, z, s);
      this.SI.push(s[0], s[1], 0, 0);
      this.SW.push(s[2], 1 - s[2], 0, 0);
    }
    if (geo.index) {
      const ix = geo.index;
      for (let i = 0; i < ix.count; i++) this.I.push(base + ix.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) this.I.push(base + i);
    }
    this.count += p.count;
    geo.dispose();
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.SI, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.SW, 4));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    return g;
  }
}

/**
 * A tube along Y through a list of rings, closed at any ring of zero radius. Cross-sections are
 * superellipses (e > 2 is boxier). `bump(theta, y)` returns a radius multiplier: the suit's
 * wrinkles and folds. No seam: each ring's vertices wrap around.
 * @param {Array<{ y: number, rx: number, rz: number, cx?: number, cz?: number, e?: number }>} rings
 * @param {number} radial
 * @param {(theta: number, y: number) => number} [bump]
 */
function loft(rings, radial, bump) {
  const pos = [];
  /** @type {number[]} */
  const start = [];
  /** @type {number[]} */
  const size = [];
  for (const r of rings) {
    start.push(pos.length / 3);
    const cx = r.cx || 0;
    const cz = r.cz || 0;
    if (r.rx <= 1e-4) {
      pos.push(cx, r.y, cz);
      size.push(1);
      continue;
    }
    const e = r.e || 2;
    for (let k = 0; k < radial; k++) {
      const th = (k / radial) * TAU;
      const c = Math.cos(th);
      const s = Math.sin(th);
      // Superellipse: |x/a|^e + |z/b|^e = 1.
      const sx = Math.sign(s) * Math.pow(Math.abs(s), 2 / e);
      const sz = Math.sign(c) * Math.pow(Math.abs(c), 2 / e);
      const m = bump ? bump(th, r.y) : 1;
      // theta 0 faces −Z (the front).
      pos.push(cx + sx * r.rx * m, r.y, cz - sz * r.rz * m);
    }
    size.push(radial);
  }
  const idx = [];
  for (let i = 0; i + 1 < rings.length; i++) {
    const a = start[i];
    const b = start[i + 1];
    const na = size[i];
    const nb = size[i + 1];
    if (na === 1 && nb === 1) continue;
    for (let k = 0; k < radial; k++) {
      const k1 = (k + 1) % radial;
      // Winding: rings go downward or upward; decide by y order so faces point outward.
      const down = rings[i + 1].y < rings[i].y;
      if (na === 1) {
        if (down) idx.push(a, b + k1, b + k);
        else idx.push(a, b + k, b + k1);
      } else if (nb === 1) {
        if (down) idx.push(a + k, a + k1, b);
        else idx.push(a + k, b, a + k1);
      } else if (down) {
        idx.push(a + k, a + k1, b + k, a + k1, b + k1, b + k);
      } else {
        idx.push(a + k, b + k, a + k1, a + k1, b + k, b + k1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Sweep a small circle along a polyline (closed or open).
 * @param {number[][]} pts [x, y, z][] @param {number} r @param {number} radial @param {boolean} closed
 * @param {number[]} [up] reference direction for the frames
 */
function sweep(pts, r, radial, closed, up = [0, 1, 0]) {
  const pos = [];
  const n = pts.length;
  const U = new THREE.Vector3(...up);
  const T = new THREE.Vector3();
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const p0 = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const p1 = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    T.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
    A.crossVectors(T, U);
    if (A.lengthSq() < 1e-6) A.set(1, 0, 0);
    A.normalize();
    B.crossVectors(A, T).normalize();
    for (let k = 0; k < radial; k++) {
      const th = (k / radial) * TAU;
      const c = Math.cos(th) * r;
      const s = Math.sin(th) * r;
      pos.push(pts[i][0] + A.x * c + B.x * s, pts[i][1] + A.y * c + B.y * s, pts[i][2] + A.z * c + B.z * s);
    }
  }
  const idx = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = i * radial;
    const b = ((i + 1) % n) * radial;
    for (let k = 0; k < radial; k++) {
      const k1 = (k + 1) % radial;
      idx.push(a + k, b + k, a + k1, a + k1, b + k, b + k1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Linear interpolation through a y-sorted (descending or ascending) table of rings. */
function ringAt(rings, y) {
  for (let i = 0; i + 1 < rings.length; i++) {
    const a = rings[i];
    const b = rings[i + 1];
    const lo = Math.min(a.y, b.y);
    const hi = Math.max(a.y, b.y);
    if (y < lo || y > hi) continue;
    const t = (y - a.y) / (b.y - a.y || 1);
    return {
      rx: a.rx + (b.rx - a.rx) * t,
      rz: a.rz + (b.rz - a.rz) * t,
      cz: (a.cz || 0) + ((b.cz || 0) - (a.cz || 0)) * t,
      e: (a.e || 2) + ((b.e || 2) - (a.e || 2)) * t,
    };
  }
  const e = rings[rings.length - 1];
  return { rx: e.rx, rz: e.rz, cz: e.cz || 0, e: e.e || 2 };
}

/**
 * A detail stuck to a surface: `geo` is built around the origin facing +Z; it is turned to face
 * along `normal`, spun by `spin` about it, and moved to `at`.
 */
function stick(geo, at, normal, spin = 0) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...normal).normalize());
  const m = new THREE.Matrix4().makeRotationZ(spin);
  geo.applyMatrix4(m);
  geo.applyQuaternion(q);
  geo.translate(at[0], at[1], at[2]);
  return geo;
}

// --- The suit ----------------------------------------------------------------------------------

const TORSO = [
  { y: 0.78, rx: 0, rz: 0, cz: 0.005 },
  { y: 0.8, rx: 0.12, rz: 0.1, cz: 0.005 },
  { y: 0.86, rx: 0.18, rz: 0.135, cz: 0.005, e: 2.3 },
  { y: 0.95, rx: 0.195, rz: 0.145, cz: 0, e: 2.4 },
  { y: 1.05, rx: 0.195, rz: 0.15, cz: -0.012, e: 2.4 },
  { y: 1.15, rx: 0.198, rz: 0.158, cz: -0.018, e: 2.4 },
  { y: 1.25, rx: 0.205, rz: 0.158, cz: -0.012, e: 2.5 },
  { y: 1.34, rx: 0.212, rz: 0.152, cz: -0.004, e: 2.6 },
  { y: 1.41, rx: 0.214, rz: 0.144, cz: 0.002, e: 2.7 },
  { y: 1.46, rx: 0.2, rz: 0.134, cz: 0.006, e: 2.5 },
  { y: 1.5, rx: 0.16, rz: 0.118, cz: 0.008 },
  { y: 1.535, rx: 0.1, rz: 0.09, cz: 0.008 },
  { y: 1.56, rx: 0, rz: 0, cz: 0.008 },
];

const HOOD = [
  { y: 1.455, rx: 0.228, rz: 0.178, cz: 0.012, e: 2.3 },
  { y: 1.5, rx: 0.2, rz: 0.172, cz: 0.012, e: 2.2 },
  { y: 1.56, rx: 0.176, rz: 0.168, cz: 0.008 },
  { y: 1.64, rx: 0.176, rz: 0.176, cz: 0.004 },
  { y: 1.72, rx: 0.178, rz: 0.178, cz: 0.004 },
  { y: 1.79, rx: 0.168, rz: 0.168, cz: 0.008 },
  { y: 1.85, rx: 0.14, rz: 0.142, cz: 0.012 },
  { y: 1.895, rx: 0.095, rz: 0.1, cz: 0.016 },
  { y: 1.918, rx: 0.045, rz: 0.05, cz: 0.02 },
  { y: 1.927, rx: 0, rz: 0, cz: 0.02 },
];

/** Visor window on the hood: centre height, half width (along the surface), half height. */
const VISOR = { y: 1.705, hw: 0.135, hh: 0.082, lift: 0.004 };

/** A point on the hood's smooth surface at height y and angle th (0 = front). */
function hoodPoint(y, th, lift = 0) {
  const r = ringAt(HOOD, y);
  const s = Math.sin(th);
  const c = Math.cos(th);
  const x = s * (r.rx + lift);
  const z = r.cz - c * (r.rz + lift);
  return [x, y, z];
}

/** Rounded-rectangle outline (superellipse) of the visor, as (u, v) in −1..1. */
function visorOutline(k, n, e = 5) {
  const t = (k / n) * TAU;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [Math.sign(c) * Math.pow(Math.abs(c), 2 / e), Math.sign(s) * Math.pow(Math.abs(s), 2 / e)];
}

/** (u, v) on the visor → a point on the hood. */
function visorPoint(u, v, scale, lift) {
  const y = VISOR.y + v * VISOR.hh * scale;
  const r = ringAt(HOOD, y);
  const th = (u * VISOR.hw * scale) / ((r.rx + r.rz) / 2);
  return hoodPoint(y, th, lift);
}

/**
 * Build one person's suit, visor and kit.
 * @param {number} seed
 * @param {{ weapon: string, leader: boolean }} opts
 */
function buildBody(seed, opts) {
  const rng = new Rng(seed);
  const parts = new Parts();
  const ph = rng.range(0, 100);
  const tint = rng.range(0.9, 1.06);
  const suitC = H.suitColor;
  const dirt = rng.range(0.7, 1.3);
  /** Yellow with a sheen of grime: darker, browner low down and in blotches. */
  const suit = (x, y, z, o) => {
    const n = wob(x * 1.4, y * 1.2, z * 1.4, ph);
    const blotch = Math.max(0, wob(x * 0.6, y * 0.5, z * 0.6, ph + 3) - 0.15) * 1.6 * dirt;
    const low = Math.max(0, 1 - y / 0.75) * 0.55 * dirt;
    const g = Math.min(0.75, blotch * 0.5 + low);
    const k = tint * (0.93 + n * 0.09);
    o[0] = suitC[0] * k * (1 - g) + 0.09 * g;
    o[1] = suitC[1] * k * (1 - g * 1.05) + 0.065 * g;
    o[2] = suitC[2] * k * (1 - g) + 0.02 * g;
  };
  const dark = [0.012, 0.012, 0.013];
  const rubber = [0.02, 0.021, 0.024];
  const glove = H.gloveColor;
  const boot = H.bootColor;
  const bootC = (x, y, z, o) => {
    const n = wob(x * 3, y * 3, z * 3, ph + 7);
    const k = 0.9 + n * 0.14;
    o[0] = boot[0] * k;
    o[1] = boot[1] * k;
    o[2] = boot[2] * k;
  };

  // Skin chains.
  const torsoSkin = chainSkin([
    [1.0, 1.12, BONE.HIPS, BONE.SPINE],
    [1.24, 1.36, BONE.SPINE, BONE.CHEST],
    [1.47, 1.54, BONE.CHEST, BONE.NECK],
    [1.56, 1.63, BONE.NECK, BONE.HEAD],
  ]);
  const armSkin = (side) => {
    const L = side < 0;
    return chainSkin([
      [1.48, 1.4, BONE.CHEST, L ? BONE.UPPER_L : BONE.UPPER_R],
      [1.19, 1.11, L ? BONE.UPPER_L : BONE.UPPER_R, L ? BONE.FORE_L : BONE.FORE_R],
      [0.95, 0.91, L ? BONE.FORE_L : BONE.FORE_R, L ? BONE.HAND_L : BONE.HAND_R],
    ]);
  };
  const legSkin = (side) => {
    const L = side < 0;
    return chainSkin([
      [1.0, 0.88, BONE.HIPS, L ? BONE.THIGH_L : BONE.THIGH_R],
      [0.54, 0.46, L ? BONE.THIGH_L : BONE.THIGH_R, L ? BONE.SHIN_L : BONE.SHIN_R],
      [0.14, 0.08, L ? BONE.SHIN_L : BONE.SHIN_R, L ? BONE.FOOT_L : BONE.FOOT_R],
    ]);
  };

  // --- Torso -------------------------------------------------------------------------------
  const torsoBump = (th, y) => {
    // Loose fabric: vertical drapes and a few horizontal creases where it bunches at the waist.
    const drape = 0.028 * Math.sin(th * 7 + Math.sin(y * 7 + ph) * 1.6 + ph);
    const drape2 = 0.016 * Math.sin(th * 13 - y * 9 + ph * 1.3);
    const waist = 0.03 * Math.exp(-(((y - 0.99) / 0.05) ** 2)) * (0.6 + 0.4 * Math.sin(th * 5 + ph));
    const crease = 0.012 * Math.sin(y * 60 + th * 2 + ph) * Math.exp(-(((y - 1.2) / 0.18) ** 2));
    return 1 + drape + drape2 + waist + crease;
  };
  parts.add(loft(TORSO, 28, torsoBump), suit, torsoSkin);

  // --- Hood ----------------------------------------------------------------------------------
  const hoodBump = (th, y) => {
    // Smooth where the visor sits; baggy and creased everywhere else.
    const a = Math.abs(((th + Math.PI) % TAU) - Math.PI);
    const inVisor = Math.max(0, 1 - Math.max(a / 1.25, Math.abs(y - VISOR.y) / 0.16));
    const calm = 1 - sstep(inVisor * 3);
    const folds = 0.035 * Math.sin(th * 6 + y * 14 + ph) + 0.02 * Math.sin(th * 11 - y * 23 + ph * 2);
    const sag = 0.03 * Math.exp(-(((y - 1.49) / 0.04) ** 2)) * Math.sin(th * 9 + ph);
    return 1 + (folds + sag) * calm;
  };
  parts.add(loft(HOOD, 30, hoodBump), suit, torsoSkin);
  // The gasket round the visor.
  const rim = [];
  for (let k = 0; k < 40; k++) {
    const [u, v] = visorOutline(k, 40);
    rim.push(visorPoint(u, v, 1.07, 0.004));
  }
  parts.add(sweep(rim, 0.012, 6, true, [0, 0, -1]), rubber, rigid(BONE.HEAD));
  // The zip up the back of the hood.
  const zip = [];
  for (let i = 0; i <= 14; i++) {
    const y = 1.9 - i * 0.03;
    zip.push(hoodPoint(y, Math.PI, 0.004 + 0.01 * Math.sin(i * 0.7)));
  }
  parts.add(sweep(zip, 0.007, 5, false, [1, 0, 0]), dark, torsoSkin);

  // --- Buttons and vents ---------------------------------------------------------------------
  /** Point on the torso surface at (x, y), front (−1) or back (+1), and its outward normal. */
  const torsoAt = (x, y, side) => {
    const r = ringAt(TORSO, y);
    const u = Math.min(0.95, Math.abs(x) / r.rx);
    // On the superellipse |x/rx|^e + |z/rz|^e = 1, pushed out past the wrinkles.
    const w = Math.pow(1 - Math.pow(u, r.e), 1 / r.e);
    const z = r.cz + side * r.rz * w * 1.045;
    const n = [Math.sign(x) * Math.pow(u, r.e - 1) / r.rx, 0, side * Math.pow(w, r.e - 1) / r.rz];
    return { p: [x, y, z], n };
  };
  const button = (x, y, side) => {
    const s = torsoAt(x, y, side);
    const g = new THREE.CylinderGeometry(0.019, 0.021, 0.016, 14).rotateX(Math.PI / 2);
    parts.add(stick(g, s.p, s.n), dark, torsoSkin);
  };
  for (const sx of [-1, 1]) {
    button(sx * 0.14, 1.2, -1);
    button(sx * 0.128, 1.135, -1);
    button(sx * 0.09, 1.21, 1);
    button(sx * 0.09, 1.14, 1);
  }
  const slit = (x, y, side, angle) => {
    const s = torsoAt(x, y, side);
    const g = new THREE.BoxGeometry(0.055, 0.008, 0.01);
    parts.add(stick(g, s.p, s.n, angle), dark, torsoSkin);
  };
  slit(-0.115, 1.33, -1, -0.45);
  slit(0.115, 1.33, -1, 0.45);

  // --- Arms ----------------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const x = side * 0.27;
    const skin = armSkin(side);
    const armBump = (th, y) => {
      const elbow = Math.exp(-(((y - 1.15) / 0.05) ** 2));
      const wrist = Math.exp(-(((y - 0.97) / 0.035) ** 2));
      return 1 + 0.05 * Math.sin(th * 5 + y * 30 + ph + side) + (0.07 * elbow + 0.06 * wrist) * Math.sin(y * 90 + th * 2);
    };
    parts.add(loft([
      { y: 1.515, rx: 0, rz: 0, cx: x * 0.93 },
      { y: 1.505, rx: 0.045, rz: 0.042, cx: x * 0.95 },
      { y: 1.48, rx: 0.075, rz: 0.07, cx: x * 0.97 },
      { y: 1.44, rx: 0.084, rz: 0.078, cx: x },
      { y: 1.33, rx: 0.08, rz: 0.075, cx: x },
      { y: 1.2, rx: 0.074, rz: 0.07, cx: x },
      { y: 1.14, rx: 0.072, rz: 0.068, cx: x },
      { y: 1.06, rx: 0.068, rz: 0.064, cx: x },
      { y: 0.98, rx: 0.064, rz: 0.06, cx: x },
      { y: 0.945, rx: 0.058, rz: 0.055, cx: x },
      { y: 0.93, rx: 0, rz: 0, cx: x },
    ], 16, armBump), suit, skin);
    // Glove cuff: black band, yellow stripe, black band.
    const band = (y0, y1, r, col) => {
      const g = new THREE.CylinderGeometry(r, r, y1 - y0, 16, 1, true).translate(x, (y0 + y1) / 2, 0);
      parts.add(g, col, skin);
    };
    band(0.945, 0.962, 0.061, dark);
    band(0.935, 0.945, 0.062, [suitC[0] * 0.95, suitC[1] * 0.95, suitC[2]]);
    band(0.922, 0.935, 0.061, dark);
    // The glove: a fist (it's holding something).
    const hand = rigid(side < 0 ? BONE.HAND_L : BONE.HAND_R);
    parts.add(new THREE.CylinderGeometry(0.052, 0.05, 0.05, 14).translate(x, 0.9, 0), glove, skin);
    parts.add(new THREE.SphereGeometry(1, 14, 10).scale(0.047, 0.058, 0.034).translate(x, 0.852, -0.004), glove, hand);
    parts.add(new THREE.CapsuleGeometry(0.023, 0.05, 4, 10).rotateZ(Math.PI / 2).translate(x, 0.806, -0.018), glove, hand);
    for (let f = 0; f < 4; f++) {
      parts.add(new THREE.SphereGeometry(0.0135, 8, 6).translate(x + (f - 1.5) * 0.019, 0.822, -0.036), glove, hand);
    }
    parts.add(new THREE.CapsuleGeometry(0.014, 0.035, 4, 8).rotateX(0.9).rotateZ(side * 0.5).translate(x - side * 0.035, 0.84, -0.03), glove, hand);
  }

  // --- Legs ----------------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const x = side * 0.105;
    const skin = legSkin(side);
    const legBump = (th, y) => {
      const knee = Math.exp(-(((y - 0.5) / 0.06) ** 2));
      const ankle = Math.exp(-(((y - 0.33) / 0.04) ** 2));
      return 1 + 0.045 * Math.sin(th * 5 + y * 17 + ph - side) + 0.025 * Math.sin(th * 9 - y * 31) + (0.08 * knee + 0.07 * ankle) * Math.sin(y * 80 + th * 2 + ph);
    };
    parts.add(loft([
      { y: 1.02, rx: 0, rz: 0, cx: x * 0.8 },
      { y: 1.0, rx: 0.07, rz: 0.07, cx: x * 0.85 },
      { y: 0.94, rx: 0.1, rz: 0.1, cx: x },
      { y: 0.8, rx: 0.1, rz: 0.098, cx: x },
      { y: 0.62, rx: 0.092, rz: 0.09, cx: x },
      { y: 0.5, rx: 0.088, rz: 0.088, cx: x, cz: -0.006 },
      { y: 0.4, rx: 0.084, rz: 0.084, cx: x },
      { y: 0.33, rx: 0.088, rz: 0.09, cx: x },
      { y: 0.3, rx: 0.08, rz: 0.082, cx: x },
      { y: 0.285, rx: 0, rz: 0, cx: x },
    ], 18, legBump), suit, skin);
    // A vent on the thigh.
    parts.add(stick(new THREE.BoxGeometry(0.05, 0.008, 0.01), [x + side * 0.02, 0.73, -0.094], [side * 0.3, 0, -1], side * 0.5), dark, skin);
    // Rubber boot: shaft (rides the shin) and foot (rides the foot).
    parts.add(loft([
      { y: 0.35, rx: 0, rz: 0, cx: x },
      { y: 0.35, rx: 0.074, rz: 0.08, cx: x },
      { y: 0.335, rx: 0.078, rz: 0.084, cx: x },
      { y: 0.25, rx: 0.07, rz: 0.076, cx: x },
      { y: 0.12, rx: 0.066, rz: 0.074, cx: x, cz: 0.005 },
      { y: 0.06, rx: 0.066, rz: 0.08, cx: x, cz: 0.0 },
      { y: 0.02, rx: 0.062, rz: 0.075, cx: x },
      { y: 0.01, rx: 0, rz: 0, cx: x },
    ], 16), bootC, skin);
    const foot = rigid(side < 0 ? BONE.FOOT_L : BONE.FOOT_R);
    parts.add(new THREE.SphereGeometry(1, 16, 10, 0, TAU, 0, Math.PI * 0.62).scale(0.062, 0.075, 0.13).translate(x, 0.028, -0.055), bootC, foot);
    parts.add(new THREE.SphereGeometry(1, 14, 6, 0, TAU, Math.PI * 0.5, Math.PI * 0.5).scale(0.064, 0.02, 0.14).translate(x, 0.02, -0.052), [0.03, 0.022, 0.018], foot);
  }

  // --- Kit -----------------------------------------------------------------------------------
  // (The torch, the weapon and any tool are separate: see buildItems.)
  // A pouch on the belt, and a respirator filter on the hip, placed differently on each suit.
  const hips = rigid(BONE.HIPS);
  const pouchX = rng.chance(0.5) ? -0.17 : 0.17;
  parts.add(new THREE.BoxGeometry(0.1, 0.12, 0.06, 2, 2, 1).translate(pouchX, 0.9, 0.12 + rng.range(-0.02, 0.02)), [0.07, 0.075, 0.06], hips);
  if (rng.chance(0.6)) parts.add(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 12).rotateX(Math.PI / 2).translate(-pouchX * 1.05, 0.93, -0.1), [0.05, 0.05, 0.055], hips);
  // The leader carries the radio.
  if (opts.leader) {
    const chest = rigid(BONE.CHEST);
    parts.add(new THREE.BoxGeometry(0.17, 0.2, 0.075, 2, 2, 1).translate(0, 1.27, 0.205), [0.03, 0.032, 0.03], chest);
    parts.add(new THREE.BoxGeometry(0.19, 0.03, 0.09).translate(0, 1.37, 0.2), [0.02, 0.02, 0.02], chest);
    parts.add(new THREE.CylinderGeometry(0.003, 0.005, 0.5, 5).translate(0, 0.25, 0).rotateX(0.18).rotateZ(0.12).translate(0.06, 1.37, 0.225), [0.01, 0.01, 0.01], chest);
    parts.add(new THREE.SphereGeometry(0.008, 6, 4).translate(0.06 - 0.5 * Math.sin(0.12), 1.37 + 0.49, 0.225 + 0.09), [0.01, 0.01, 0.01], chest);
  }

  // --- Visor (its own glossy material) -------------------------------------------------------
  const vpos = [];
  const RINGS = 7;
  const SEG = 36;
  vpos.push(...visorPoint(0, 0, 1, VISOR.lift + 0.012));
  for (let r = 1; r <= RINGS; r++) {
    const f = r / RINGS;
    for (let k = 0; k < SEG; k++) {
      const [u, v] = visorOutline(k, SEG);
      // A slight dome: the middle sits proud of the edge.
      vpos.push(...visorPoint(u * f, v * f, 1.02, VISOR.lift + 0.012 * (1 - f * f)));
    }
  }
  const vidx = [];
  for (let k = 0; k < SEG; k++) vidx.push(0, 1 + ((k + 1) % SEG), 1 + k);
  for (let r = 1; r < RINGS; r++) {
    const a = 1 + (r - 1) * SEG;
    const b = 1 + r * SEG;
    for (let k = 0; k < SEG; k++) {
      const k1 = (k + 1) % SEG;
      vidx.push(a + k, a + k1, b + k, a + k1, b + k1, b + k);
    }
  }
  const vg = new THREE.BufferGeometry();
  vg.setAttribute('position', new THREE.Float32BufferAttribute(vpos, 3));
  vg.setIndex(vidx);
  vg.computeVertexNormals();
  const visor = new Parts();
  // Faint pale streaks near the top: light caught in the curve of the window.
  const visorC = (x, y, z, o) => {
    const v = (y - VISOR.y) / VISOR.hh;
    const streak = Math.exp(-(((v - 0.55) / 0.08) ** 2)) * 0.05 + Math.exp(-(((v + 0.3 - x * 1.5) / 0.05) ** 2)) * 0.02;
    o[0] = 0.006 + streak;
    o[1] = 0.007 + streak;
    o[2] = 0.009 + streak;
  };
  visor.add(vg, visorC, rigid(BONE.HEAD));
  return { suit: parts.build(), visor: visor.build() };
}

// --- A scientist -------------------------------------------------------------------------------

const SKIN = [[0.62, 0.44, 0.34], [0.5, 0.33, 0.24], [0.33, 0.21, 0.14], [0.2, 0.12, 0.08], [0.66, 0.5, 0.4]];
const HAIR = [[0.02, 0.018, 0.016], [0.09, 0.055, 0.03], [0.25, 0.17, 0.08], [0.012, 0.012, 0.012], [0.36, 0.3, 0.2]];
const TROUSERS = [[0.03, 0.03, 0.035], [0.06, 0.065, 0.07], [0.025, 0.03, 0.045]];

/**
 * Someone in a white lab coat over dark trousers, like the people who work in the Async
 * building: their own face, skin, hair (short, long, a bun, curls), maybe glasses, a beard,
 * blue gloves. Same skeleton and skinning as the suits, so every pose works.
 * @param {number} seed
 */
function buildScientist(seed) {
  const rng = new Rng(seed ^ 0x5c1e);
  const parts = new Parts();
  const skin = SKIN[rng.int(0, SKIN.length - 1)];
  const hair = HAIR[rng.int(0, HAIR.length - 1)];
  const style = ['short', 'short', 'long', 'bun', 'curly'][rng.int(0, 4)];
  const gloves = rng.chance(0.3);
  const glasses = rng.chance(0.4);
  const beard = style !== 'long' && style !== 'bun' && rng.chance(0.3);
  const trousers = TROUSERS[rng.int(0, TROUSERS.length - 1)];
  const shoes = rng.chance(0.25) ? [0.8, 0.8, 0.78] : [0.035, 0.03, 0.03];
  const shirt = [[0.5, 0.6, 0.7], [0.75, 0.75, 0.72], [0.12, 0.13, 0.15], [0.55, 0.52, 0.45]][rng.int(0, 3)];
  const ph = rng.range(0, 100);
  const coat = (x, y, z, o) => {
    // White, faintly creased; the shirt shows down the open front.
    const k = 0.9 + wob(x * 2, y * 2, z * 2, ph) * 0.06;
    const open = z < 0 && Math.abs(x) < 0.035 + Math.max(0, y - 1.25) * 0.25 && y > 0.98;
    const c = open ? shirt : [0.86, 0.87, 0.86];
    o[0] = c[0] * k;
    o[1] = c[1] * k;
    o[2] = c[2] * k;
  };
  const torsoSkin = chainSkin([
    [1.0, 1.12, BONE.HIPS, BONE.SPINE],
    [1.24, 1.36, BONE.SPINE, BONE.CHEST],
    [1.47, 1.54, BONE.CHEST, BONE.NECK],
    [1.56, 1.63, BONE.NECK, BONE.HEAD],
  ]);
  const head = rigid(BONE.HEAD);
  // Torso in the coat, collar up at the neck.
  parts.add(loft([
    { y: 0.93, rx: 0, rz: 0 },
    { y: 0.94, rx: 0.17, rz: 0.12 },
    { y: 1.1, rx: 0.17, rz: 0.125, e: 2.3 },
    { y: 1.3, rx: 0.19, rz: 0.13, e: 2.5 },
    { y: 1.42, rx: 0.2, rz: 0.12, e: 2.6 },
    { y: 1.48, rx: 0.16, rz: 0.1 },
    { y: 1.53, rx: 0.07, rz: 0.065 },
    { y: 1.54, rx: 0, rz: 0 },
  ], 24), coat, torsoSkin);
  // The coat's skirt, down to the knees, hanging from the hips (open at the front).
  parts.add(loft([
    { y: 1.02, rx: 0.19, rz: 0.14 },
    { y: 0.8, rx: 0.21, rz: 0.155 },
    { y: 0.56, rx: 0.23, rz: 0.17 },
    { y: 0.55, rx: 0, rz: 0 },
  ], 24, (th) => 1 + 0.03 * Math.sin(th * 6 + ph)), (x, y, z, o) => {
    const k = 0.88 + wob(x * 2, y * 2, z * 2, ph + 3) * 0.06;
    o[0] = 0.84 * k; o[1] = 0.85 * k; o[2] = 0.84 * k;
  }, rigid(BONE.HIPS));
  // Neck and head.
  parts.add(new THREE.CylinderGeometry(0.052, 0.058, 0.12, 12).translate(0, 1.58, 0.005), skin, torsoSkin);
  parts.add(new THREE.SphereGeometry(1, 20, 16).scale(0.092, 0.118, 0.105).translate(0, 1.72, 0.0), skin, head);
  parts.add(new THREE.BoxGeometry(0.03, 0.045, 0.03).translate(0, 1.71, -0.105), skin, head);
  for (const s of [-1, 1]) {
    parts.add(new THREE.SphereGeometry(0.022, 8, 6).scale(0.6, 1.2, 1).translate(s * 0.092, 1.72, 0.01), skin, head);
    parts.add(new THREE.SphereGeometry(0.011, 6, 4).translate(s * 0.034, 1.745, -0.093), [0.02, 0.02, 0.02], head);
    parts.add(new THREE.BoxGeometry(0.035, 0.006, 0.01).translate(s * 0.034, 1.772, -0.095), hair, head);
  }
  parts.add(new THREE.BoxGeometry(0.04, 0.006, 0.01).translate(0, 1.662, -0.098), [skin[0] * 0.6, skin[1] * 0.45, skin[2] * 0.45], head);
  // Hair.
  const cap = (sx, sy, sz, dy, dz) => parts.add(new THREE.SphereGeometry(1, 18, 12, 0, TAU, 0, Math.PI * 0.55).scale(sx, sy, sz).translate(0, 1.72 + dy, dz), hair, head);
  if (style === 'curly') {
    cap(0.112, 0.13, 0.12, 0.012, 0.005);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      parts.add(new THREE.SphereGeometry(0.03, 6, 5).translate(Math.sin(a) * 0.1, 1.78 + (i % 3) * 0.02, Math.cos(a) * 0.1 + 0.01), hair, head);
    }
  } else {
    cap(0.099, 0.12, 0.112, 0.008, 0.006);
  }
  if (style === 'long') parts.add(new THREE.BoxGeometry(0.2, 0.2, 0.06).translate(0, 1.64, 0.085), hair, head);
  if (style === 'bun') parts.add(new THREE.SphereGeometry(0.05, 10, 8).translate(0, 1.79, 0.1), hair, head);
  if (beard) parts.add(new THREE.SphereGeometry(1, 14, 10, 0, TAU, Math.PI * 0.45, Math.PI * 0.55).scale(0.095, 0.1, 0.1).translate(0, 1.7, -0.008), hair, head);
  // Arms in the coat's sleeves; hands (or blue gloves).
  for (const side of [-1, 1]) {
    const x = side * 0.25;
    const L = side < 0;
    const skinA = chainSkin([
      [1.48, 1.4, BONE.CHEST, L ? BONE.UPPER_L : BONE.UPPER_R],
      [1.19, 1.11, L ? BONE.UPPER_L : BONE.UPPER_R, L ? BONE.FORE_L : BONE.FORE_R],
      [0.95, 0.91, L ? BONE.FORE_L : BONE.FORE_R, L ? BONE.HAND_L : BONE.HAND_R],
    ]);
    parts.add(loft([
      { y: 1.5, rx: 0, rz: 0, cx: x * 0.95 },
      { y: 1.47, rx: 0.06, rz: 0.058, cx: x },
      { y: 1.2, rx: 0.056, rz: 0.054, cx: x },
      { y: 0.96, rx: 0.052, rz: 0.05, cx: x },
      { y: 0.95, rx: 0, rz: 0, cx: x },
    ], 12), coat, skinA);
    const hand = rigid(L ? BONE.HAND_L : BONE.HAND_R);
    parts.add(new THREE.SphereGeometry(1, 12, 8).scale(0.04, 0.06, 0.028).translate(x, 0.87, -0.004), gloves ? [0.12, 0.3, 0.75] : skin, hand);
  }
  // Legs in trousers, shoes.
  for (const side of [-1, 1]) {
    const x = side * 0.095;
    const L = side < 0;
    const skinL = chainSkin([
      [1.0, 0.88, BONE.HIPS, L ? BONE.THIGH_L : BONE.THIGH_R],
      [0.54, 0.46, L ? BONE.THIGH_L : BONE.THIGH_R, L ? BONE.SHIN_L : BONE.SHIN_R],
      [0.14, 0.08, L ? BONE.SHIN_L : BONE.SHIN_R, L ? BONE.FOOT_L : BONE.FOOT_R],
    ]);
    parts.add(loft([
      { y: 1.0, rx: 0, rz: 0, cx: x * 0.8 },
      { y: 0.98, rx: 0.075, rz: 0.075, cx: x },
      { y: 0.6, rx: 0.068, rz: 0.068, cx: x },
      { y: 0.12, rx: 0.058, rz: 0.058, cx: x },
      { y: 0.1, rx: 0, rz: 0, cx: x },
    ], 12), trousers, skinL);
    const foot = rigid(L ? BONE.FOOT_L : BONE.FOOT_R);
    parts.add(new THREE.SphereGeometry(1, 12, 8, 0, TAU, 0, Math.PI * 0.6).scale(0.052, 0.07, 0.12).translate(x, 0.03, -0.05), shoes, foot);
    parts.add(new THREE.SphereGeometry(1, 12, 6, 0, TAU, Math.PI * 0.5, Math.PI * 0.5).scale(0.052, 0.018, 0.125).translate(x, 0.018, -0.05), [0.04, 0.04, 0.04], foot);
  }
  // Glasses (or just the shine of the eyes): the glossy layer.
  const vis = new Parts();
  if (glasses) {
    for (const s of [-1, 1]) vis.add(new THREE.TorusGeometry(0.022, 0.004, 5, 14).translate(s * 0.034, 1.745, -0.106), [0.01, 0.01, 0.01], head);
    vis.add(new THREE.BoxGeometry(0.02, 0.004, 0.004).translate(0, 1.748, -0.106), [0.01, 0.01, 0.01], head);
  } else {
    for (const s of [-1, 1]) vis.add(new THREE.SphereGeometry(0.004, 4, 3).translate(s * 0.032, 1.749, -0.103), [0.6, 0.6, 0.6], head);
  }
  return { suit: parts.build(), visor: vis.build() };
}

// --- Things they carry ---------------------------------------------------------------------------

/** One vertex-coloured mesh from parts built in a hand's frame. */
function itemMesh(add, mat) {
  const parts = new Parts();
  const R0 = rigid(0);
  add((geo, color) => parts.add(geo, color, R0));
  const m = new THREE.Mesh(parts.build(), mat);
  m.castShadow = true;
  return m;
}

/** A soft four-pointed star for muzzle flashes (shared). */
let _flashTex = null;
function flashTexture() {
  if (_flashTex) return _flashTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  grd.addColorStop(0, 'rgba(255,250,225,1)');
  grd.addColorStop(0.25, 'rgba(255,200,110,0.8)');
  grd.addColorStop(1, 'rgba(255,140,40,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = 'rgba(255,220,150,0.7)';
  for (const [w, h] of [[60, 5], [5, 60]]) g.fillRect(32 - w / 2, 32 - h / 2, w, h);
  _flashTex = new THREE.CanvasTexture(c);
  _flashTex.colorSpace = THREE.SRGBColorSpace;
  return _flashTex;
}

/**
 * The torch, the weapon (with the rifle's light and a muzzle flash) and a tool, each its own
 * mesh in its hand's frame, so they can be put away, swapped, or dropped.
 * @param {{ suit: THREE.Material, lens: THREE.Material }} mats
 * @param {number} seed
 * @param {{ weapon: string, tool?: string, torch?: boolean }} opts
 */
function buildItems(mats, seed, opts) {
  const rng = new Rng(seed ^ 0x7e11);
  const ph = rng.range(0, 100);
  /** @type {{ torch: THREE.Group|null, torchLens: THREE.Mesh|null, weapon: THREE.Group|null, rifleLens: THREE.Mesh|null, muzzle: THREE.Mesh|null, tool: THREE.Group|null }} */
  const out = { torch: null, torchLens: null, weapon: null, rifleLens: null, muzzle: null, tool: null };
  const lensDisc = (at) => {
    const l = new THREE.Mesh(new THREE.CircleGeometry(0.021, 14).rotateX(Math.PI / 2), mats.lens);
    l.position.set(at.x, at.y - 0.001, at.z);
    return l;
  };
  const rifle = opts.weapon === 'rifle';
  // Torch in the left fist, pointing down the hand (a rifle has its light on it instead).
  if (opts.torch !== false && !rifle) {
    const z = LENS.z;
    const g = new THREE.Group();
    g.add(itemMesh((add) => {
      add(new THREE.CylinderGeometry(0.0175, 0.0175, 0.19, 12).translate(0, -0.1, z), [0.018, 0.018, 0.02]);
      add(new THREE.CylinderGeometry(0.029, 0.019, 0.045, 14).translate(0, -0.215, z), [0.05, 0.05, 0.055]);
      add(new THREE.TorusGeometry(0.027, 0.004, 5, 16).rotateX(Math.PI / 2).translate(0, -0.236, z), [0.12, 0.12, 0.12]);
      add(new THREE.CylinderGeometry(0.012, 0.012, 0.012, 8).translate(0, 0.01, z), [0.08, 0.08, 0.08]);
    }, mats.suit));
    out.torchLens = lensDisc(LENS);
    g.add(out.torchLens);
    out.torch = g;
  }
  // The weapon in the right fist.
  if (opts.weapon && opts.weapon !== 'none') {
    const g = new THREE.Group();
    const grip = new THREE.Matrix4().makeRotationX(0.3).premultiply(new THREE.Matrix4().makeTranslation(0, -0.088, -0.016));
    const rust = (px, py, pz, o) => {
      const n = wob(px * 4, py * 4, pz * 4, ph + 11);
      const r = Math.max(0, n) * 1.4;
      o[0] = 0.2 * (1 - r) + 0.22 * r;
      o[1] = 0.19 * (1 - r) + 0.09 * r;
      o[2] = 0.18 * (1 - r) + 0.04 * r;
    };
    const black = [0.025, 0.025, 0.028];
    const steel = [0.09, 0.09, 0.1];
    g.add(itemMesh((add) => {
      const put = (geo, col) => add(geo.applyMatrix4(grip), col);
      if (opts.weapon === 'pipe') {
        put(new THREE.CylinderGeometry(0.017, 0.017, 0.84, 10, 6).translate(0, -0.3, 0), rust);
        put(new THREE.CylinderGeometry(0.024, 0.024, 0.06, 10).translate(0, -0.69, 0), [0.16, 0.15, 0.14]);
        put(new THREE.CylinderGeometry(0.022, 0.022, 0.04, 10).translate(0, 0.1, 0), [0.16, 0.15, 0.14]);
      } else if (opts.weapon === 'crowbar') {
        const red = [0.36, 0.022, 0.016];
        put(new THREE.CylinderGeometry(0.012, 0.012, 0.66, 6).translate(0, -0.23, 0), red);
        put(new THREE.TorusGeometry(0.042, 0.011, 6, 10, 2.7).rotateY(Math.PI / 2).rotateX(Math.PI).translate(0, -0.56, -0.04), [0.05, 0.05, 0.05]);
        put(new THREE.BoxGeometry(0.026, 0.06, 0.012).translate(0, 0.125, -0.008).rotateX(0.2), [0.05, 0.05, 0.05]);
      } else if (opts.weapon === 'axe') {
        put(new THREE.CylinderGeometry(0.016, 0.019, 0.8, 8).translate(0, -0.28, 0), [0.22, 0.05, 0.025]);
        put(new THREE.BoxGeometry(0.028, 0.1, 0.12).translate(0, -0.63, -0.04), [0.34, 0.03, 0.02]);
        put(new THREE.BoxGeometry(0.012, 0.11, 0.07).translate(0, -0.63, -0.13), [0.3, 0.3, 0.31]);
        put(new THREE.ConeGeometry(0.018, 0.09, 6).rotateX(Math.PI / 2).translate(0, -0.63, 0.06), [0.08, 0.08, 0.08]);
      } else if (opts.weapon === 'pistol') {
        // Grip across the fist (the gun's underside toward +Z), slide and barrel down the hand.
        add(new THREE.BoxGeometry(0.027, 0.036, 0.1).rotateX(-0.2).translate(0, -0.05, 0.005), black);
        add(new THREE.BoxGeometry(0.03, 0.21, 0.037).translate(0, -0.095, -0.052), steel);
        add(new THREE.BoxGeometry(0.02, 0.012, 0.012).translate(0, -0.19, -0.075), black);
        add(new THREE.TorusGeometry(0.022, 0.004, 4, 10, Math.PI).rotateY(Math.PI / 2).translate(0, -0.095, -0.02), black);
      } else if (opts.weapon === 'shotgun') {
        // A pump shotgun: receiver and grip in the fist, a long barrel with the magazine tube under
        // it, the wooden pump ahead, a wooden stock back along the forearm.
        const wood = [0.2, 0.1, 0.045];
        add(new THREE.BoxGeometry(0.046, 0.27, 0.07).translate(0, -0.08, -0.06), steel);
        add(new THREE.BoxGeometry(0.03, 0.036, 0.1).rotateX(0.3).translate(0, -0.03, 0.02), black);
        add(new THREE.CylinderGeometry(0.0155, 0.0155, 0.62, 10).translate(0, -0.42, -0.068), steel);
        add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.5, 8).translate(0, -0.36, -0.032), [0.07, 0.07, 0.075]);
        add(new THREE.BoxGeometry(0.054, 0.19, 0.05).translate(0, -0.34, -0.03), wood);
        add(new THREE.BoxGeometry(0.01, 0.014, 0.014).translate(0, -0.73, -0.085), [0.6, 0.55, 0.3]);
        add(new THREE.BoxGeometry(0.03, 0.17, 0.06).rotateX(0.14).translate(0, 0.12, -0.085), [0.2, 0.1, 0.045]);
        add(new THREE.BoxGeometry(0.02, 0.1, 0.03).translate(0, -0.05, -0.108), black);
      } else {
        // A carbine: receiver and grip in the fist, handguard and barrel ahead, stock back along
        // the forearm, a curved magazine, the light under the handguard.
        add(new THREE.BoxGeometry(0.046, 0.31, 0.07).translate(0, -0.1, -0.06), black);
        add(new THREE.BoxGeometry(0.03, 0.036, 0.1).rotateX(0.3).translate(0, -0.03, 0.02), black);
        add(new THREE.BoxGeometry(0.036, 0.075, 0.15).rotateX(-0.25).translate(0, -0.15, 0.04), [0.05, 0.05, 0.05]);
        add(new THREE.BoxGeometry(0.052, 0.22, 0.062).translate(0, -0.36, -0.062), [0.06, 0.06, 0.055]);
        add(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8).translate(0, -0.56, -0.066), steel);
        add(new THREE.BoxGeometry(0.012, 0.03, 0.035).translate(0, -0.6, -0.11), black);
        add(new THREE.BoxGeometry(0.02, 0.1, 0.03).translate(0, -0.05, -0.108), black);
        add(new THREE.BoxGeometry(0.036, 0.25, 0.075).rotateX(0.12).translate(0, 0.17, -0.085), [0.06, 0.055, 0.05]);
        add(new THREE.CylinderGeometry(0.018, 0.018, 0.075, 10).translate(RIFLE_LENS.x, RIFLE_LENS.y + 0.04, RIFLE_LENS.z), [0.03, 0.03, 0.035]);
      }
    }, mats.suit));
    const gun = opts.weapon === 'pistol' || opts.weapon === 'shotgun' || rifle;
    if (rifle && opts.torch !== false) {
      out.rifleLens = lensDisc(RIFLE_LENS);
      g.add(out.rifleLens);
    }
    if (gun) {
      const tex = flashTexture();
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: tex ? 0xffffff : 0xffc070, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const a = new THREE.PlaneGeometry(0.16, 0.24).translate(0, -0.1, 0);
      const b = a.clone().rotateY(Math.PI / 2);
      const geo = new THREE.BufferGeometry();
      const pa = a.getAttribute('position');
      const pb = b.getAttribute('position');
      const pos = new Float32Array((pa.count + pb.count) * 3);
      pos.set(pa.array, 0);
      pos.set(pb.array, pa.count * 3);
      const uv = new Float32Array((pa.count + pb.count) * 2);
      uv.set(a.getAttribute('uv').array, 0);
      uv.set(b.getAttribute('uv').array, pa.count * 2);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const ia = /** @type {THREE.BufferAttribute} */ (a.index);
      const idx = [];
      for (let i = 0; i < ia.count; i++) idx.push(ia.getX(i));
      for (let i = 0; i < ia.count; i++) idx.push(ia.getX(i) + pa.count);
      geo.setIndex(idx);
      const mz = new THREE.Mesh(geo, mat);
      const at = MUZZLE[opts.weapon];
      mz.position.set(at[0], at[1], at[2]);
      mz.visible = false;
      mz.renderOrder = 6;
      out.muzzle = mz;
      g.add(mz);
    }
    out.weapon = g;
  }
  // A tool, in the right hand when it's in use.
  if (opts.tool) {
    const g = new THREE.Group();
    g.add(itemMesh((add) => {
      if (opts.tool === 'clipboard') {
        // Board and paper face up the hand (the side the head sees when the forearm is raised).
        add(new THREE.BoxGeometry(0.23, 0.32, 0.01).translate(0, -0.15, -0.03), [0.3, 0.2, 0.1]);
        add(new THREE.BoxGeometry(0.2, 0.26, 0.004).translate(0, -0.14, -0.037), [0.86, 0.85, 0.8]);
        add(new THREE.BoxGeometry(0.1, 0.03, 0.02).translate(0, -0.29, -0.04), [0.2, 0.2, 0.22]);
        for (let k = 0; k < 6; k++) add(new THREE.BoxGeometry(0.14 - (k % 3) * 0.03, 0.006, 0.002).translate(-0.02, -0.07 - k * 0.03, -0.04), [0.2, 0.22, 0.3]);
      } else if (opts.tool === 'tablet') {
        // A tablet: dark slab, a pale screen.
        add(new THREE.BoxGeometry(0.19, 0.27, 0.012).translate(0, -0.15, -0.03), [0.03, 0.03, 0.035]);
        add(new THREE.BoxGeometry(0.16, 0.22, 0.002).translate(0, -0.15, -0.037), [0.45, 0.6, 0.7]);
      } else if (opts.tool === 'vial') {
        // A test tube held at its top, something amber in it.
        add(new THREE.CylinderGeometry(0.012, 0.012, 0.13, 10).translate(0, -0.12, -0.03), [0.7, 0.75, 0.75]);
        add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.06, 10).translate(0, -0.155, -0.03), [0.75, 0.45, 0.08]);
      } else if (opts.tool === 'scanner') {
        // A counter with a probe on a lead: yellow box, dial window, the probe ahead.
        add(new THREE.CylinderGeometry(0.016, 0.016, 0.1, 8).translate(0, -0.04, 0), [0.04, 0.04, 0.04]);
        add(new THREE.BoxGeometry(0.09, 0.15, 0.07).translate(0, -0.11, -0.06), [0.7, 0.55, 0.05]);
        add(new THREE.BoxGeometry(0.06, 0.05, 0.004).translate(0, -0.1, -0.097), [0.55, 0.9, 0.6]);
        add(new THREE.CylinderGeometry(0.009, 0.012, 0.26, 8).translate(0, -0.3, -0.03), [0.15, 0.15, 0.16]);
      } else {
        // A camera: body, lens down the hand, the flash on top.
        add(new THREE.BoxGeometry(0.13, 0.075, 0.085).translate(0, -0.06, -0.045), [0.05, 0.05, 0.055]);
        add(new THREE.CylinderGeometry(0.025, 0.028, 0.06, 12).translate(0, -0.12, -0.045), [0.02, 0.02, 0.02]);
        add(new THREE.BoxGeometry(0.04, 0.02, 0.028).translate(CAMERA_FLASH.x, CAMERA_FLASH.y + 0.03, CAMERA_FLASH.z), [0.85, 0.85, 0.82]);
      }
    }, mats.suit));
    g.visible = false;
    out.tool = g;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Materials and the torch beam
// ---------------------------------------------------------------------------------------------

/**
 * Shared materials for every hazmat body (skinned, lit by the baked panel light like the rest of
 * the world), the torch lens, and the beam.
 * @param {import('../world/Materials.js').Materials} materials
 */
export function hazmatMaterials(materials) {
  const fogScale = CONFIG.fog.entityFogScale.toFixed(3);
  const suit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.02 });
  suit.defines = { FOG_SCALE: fogScale };
  materials.patch(suit, 'hazmat', '#include <map_fragment>', null, 0.85, 0.5, { skinned: true });
  const visor = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.05, metalness: 0.55 });
  visor.defines = { FOG_SCALE: fogScale };
  materials.patch(visor, 'hazmatVisor', '#include <map_fragment>', null, 0.85, 0.5, { skinned: true });
  const lens = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.94, 0.78) });
  return { suit, visor, lens };
}

const BEAM_VERT = /* glsl */ `
varying float vT;
varying vec3 vN;
varying vec3 vV;
varying float vDist;
void main() {
  vT = -position.y;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vec3 toCam = cameraPosition - wp.xyz;
  vDist = length(toCam);
  vV = toCam / max(vDist, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BEAM_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uLevel;
uniform float uFog;
varying float vT;
varying vec3 vN;
varying vec3 vV;
varying float vDist;
void main() {
  // Brightest looking across the cone's middle, fading along its length and into the haze.
  float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.7);
  float along = pow(1.0 - clamp(vT, 0.0, 1.0), 1.5) * smoothstep(0.0, 0.06, vT);
  float fog = exp(-vDist * uFog);
  float near = smoothstep(0.4, 1.6, vDist);
  gl_FragColor = vec4(uColor * (uLevel * edge * along * fog * near), 1.0);
}
`;

/** A cone of torch light in the air (additive): narrow at the lens, widening down −Y to unit radius. */
export function buildBeam() {
  const g = new THREE.CylinderGeometry(0.02, 1, 1, 20, 6, true);
  g.translate(0, -0.5, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(...H.torch.color) },
      uLevel: { value: 0 },
      uFog: { value: 0.02 },
    },
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 5;
  return mesh;
}

// ---------------------------------------------------------------------------------------------
// The rig
// ---------------------------------------------------------------------------------------------

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();

/**
 * Just a gun (for the player's hand): the model and its muzzle flash.
 * @param {{ suit: THREE.Material, lens: THREE.Material }} mats @param {number} seed @param {string} kind
 */
export function buildWeapon(mats, seed, kind) {
  const items = buildItems(mats, seed, { weapon: kind, tool: '', torch: false, leader: false });
  return { weapon: /** @type {THREE.Group} */ (items.weapon), muzzle: items.muzzle };
}

// ---------------------------------------------------------------------------------------------
// Ragdoll
// ---------------------------------------------------------------------------------------------

/**
 * A dead body's points: the torso (pelvis, chest, neck, shoulders, hips: held rigid), the top of
 * the head, elbows and wrists, knees and ankles. Each is the bone it sits on, and how round it is
 * (m) against the floor.
 */
const RP = Object.freeze({ PELVIS: 0, CHEST: 1, NECK: 2, SH_L: 3, SH_R: 4, HIP_L: 5, HIP_R: 6, HEAD: 7, EL_L: 8, WR_L: 9, EL_R: 10, WR_R: 11, KN_L: 12, AN_L: 13, KN_R: 14, AN_R: 15 });
const RP_BONE = [BONE.HIPS, BONE.CHEST, BONE.NECK, BONE.UPPER_L, BONE.UPPER_R, BONE.THIGH_L, BONE.THIGH_R, BONE.HEAD, BONE.FORE_L, BONE.HAND_L, BONE.FORE_R, BONE.HAND_R, BONE.SHIN_L, BONE.FOOT_L, BONE.SHIN_R, BONE.FOOT_R];
const RP_RADIUS = [0.12, 0.13, 0.09, 0.07, 0.07, 0.09, 0.09, 0.12, 0.05, 0.045, 0.05, 0.045, 0.065, 0.06, 0.065, 0.06];
const HEAD_TOP = 0.2;
/** Where each point is standing straight (the head's is the top of the hood). */
const RP_BIND = RP_BONE.map((b, i) => [BIND[b][0], BIND[b][1] + (i === RP.HEAD ? HEAD_TOP : 0), BIND[b][2]]);
/** Which points go with a part that's come off. */
const RP_PART = { head: [RP.HEAD], armL: [RP.EL_L, RP.WR_L], armR: [RP.EL_R, RP.WR_R], legL: [RP.KN_L, RP.AN_L], legR: [RP.KN_R, RP.AN_R] };
const RAG_STEP = 1 / 60;
/** The fastest something can pull a held point (m per relaxation pass, of 8 per step: about 5 m/s). */
const PIN_STEP = (5 * RAG_STEP) / 8;
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const _rl = RP_BONE.map(() => new THREE.Vector3());
const _rq = new THREE.Quaternion();
const _rqi = new THREE.Quaternion();
const _rm = new THREE.Matrix4();

/**
 * A body going down under its own weight: points joined by sticks (verlet), gravity, the floor
 * (with friction) and the walls; knees and elbows only bend the way they do, the head can't fold
 * into the chest. It starts from however they were standing, with a shove that depends on how
 * they died, and stops once it's lying still. The skeleton is laid along the points.
 */
class Ragdoll {
  /**
   * @param {THREE.Bone[]} bones posed (world matrices current) @param {Set<string>} gone parts cut off
   */
  constructor(bones, gone) {
    this.p = new Float32Array(48);
    this.o = new Float32Array(48);
    this.w = new Float32Array(16);
    const hips = bones[BONE.HIPS].matrixWorld;
    for (let i = 0; i < 16; i++) {
      const torso = i <= RP.HIP_R;
      if (torso) {
        const b = RP_BIND[i];
        const h = BIND[BONE.HIPS];
        _p.set(b[0] - h[0], b[1] - h[1], b[2] - h[2]).applyMatrix4(hips);
      } else if (i === RP.HEAD) {
        _p.set(0, HEAD_TOP, 0).applyMatrix4(bones[BONE.HEAD].matrixWorld);
      } else {
        bones[RP_BONE[i]].getWorldPosition(_p);
      }
      this.p[i * 3] = this.o[i * 3] = _p.x;
      this.p[i * 3 + 1] = this.o[i * 3 + 1] = _p.y;
      this.p[i * 3 + 2] = this.o[i * 3 + 2] = _p.z;
      this.w[i] = torso ? 0.35 : 1;
    }
    const cut = new Set();
    for (const name of gone) for (const i of RP_PART[name] || []) cut.add(i);
    const len = (a, b) => Math.hypot(RP_BIND[a][0] - RP_BIND[b][0], RP_BIND[a][1] - RP_BIND[b][1], RP_BIND[a][2] - RP_BIND[b][2]);
    /** [a, b, length, 0 exact / 1 at least / 2 at most] */
    const c = [];
    for (let a = 0; a <= RP.HIP_R; a++) for (let b = a + 1; b <= RP.HIP_R; b++) c.push([a, b, len(a, b), 0]);
    const limbs = [
      [RP.NECK, RP.HEAD, 0], [RP.CHEST, RP.HEAD, 1, 0.85], [RP.CHEST, RP.HEAD, 2, 1.0], [RP.SH_L, RP.HEAD, 1, 0.8], [RP.SH_R, RP.HEAD, 1, 0.8],
      [RP.SH_L, RP.EL_L, 0], [RP.EL_L, RP.WR_L, 0], [RP.SH_L, RP.WR_L, 1, 0.55],
      [RP.SH_R, RP.EL_R, 0], [RP.EL_R, RP.WR_R, 0], [RP.SH_R, RP.WR_R, 1, 0.55],
      [RP.HIP_L, RP.KN_L, 0], [RP.KN_L, RP.AN_L, 0], [RP.HIP_L, RP.AN_L, 1, 0.5], [RP.CHEST, RP.KN_L, 1, 0.75],
      [RP.HIP_R, RP.KN_R, 0], [RP.KN_R, RP.AN_R, 0], [RP.HIP_R, RP.AN_R, 1, 0.5], [RP.CHEST, RP.KN_R, 1, 0.75],
      [RP.KN_L, RP.KN_R, 1, 0.8], [RP.AN_L, RP.AN_R, 1, 0.6],
    ];
    for (const [a, b, kind, k = 1] of limbs) if (!cut.has(a) && !cut.has(b)) c.push([a, b, len(a, b) * k, kind]);
    this.c = c;
    this.cut = cut;
    this.t = 0;
    this.acc = 0;
    this.still = 0;
    this.asleep = false;
    this.landed = false;
    /** Points held where something's got hold of them (dragged): [index, x, y, z]. @type {number[][]} */
    this.pins = [];
  }

  /**
   * Hold points at a place (dragged by the ankles, or in something's jaws); the rest follows.
   * @param {number[]} points @param {number} x @param {number} y @param {number} z @param {number} [spread] side to side
   * @param {number} [sx] @param {number} [sz] the side-to-side direction
   */
  hold(points, x, y, z, spread = 0, sx = 1, sz = 0) {
    this.pins.length = 0;
    points.forEach((i, k) => {
      const o = points.length > 1 ? (k / (points.length - 1) - 0.5) * spread : 0;
      this.pins.push([i, x + sx * o, y, z + sz * o]);
    });
    this.asleep = false;
    this.still = 0;
  }

  /** Hold points each at its own place: [[index, x, y, z], ...] (a body held in someone's two hands). */
  holdEach(list) {
    this.pins.length = 0;
    for (const p of list) this.pins.push(p);
    this.asleep = false;
    this.still = 0;
  }

  /** Let go. */
  letGo() {
    this.pins.length = 0;
    this.asleep = false;
    this.still = 0;
    this.t = Math.min(this.t, 6);
  }

  /** Give a point a velocity (m/s). */
  push(i, vx, vy, vz) {
    this.o[i * 3] = this.p[i * 3] - vx * RAG_STEP;
    this.o[i * 3 + 1] = this.p[i * 3 + 1] - vy * RAG_STEP;
    this.o[i * 3 + 2] = this.p[i * 3 + 2] - vz * RAG_STEP;
  }

  /** @param {number} dx @param {number} dz */
  translate(dx, dz) {
    for (let i = 0; i < 16; i++) {
      this.p[i * 3] += dx;
      this.o[i * 3] += dx;
      this.p[i * 3 + 2] += dz;
      this.o[i * 3 + 2] += dz;
    }
  }

  /**
   * Run for dt. @param {number} dt @param {number} floor
   * @param {((x: number, z: number) => boolean) | null} blocked
   */
  update(dt, floor, blocked) {
    if (this.asleep) return;
    this.acc = Math.min(this.acc + dt, RAG_STEP * 4);
    while (this.acc >= RAG_STEP) {
      this.acc -= RAG_STEP;
      this.t += RAG_STEP;
      const fast = this._step(floor, blocked);
      this.still = fast < 0.15 ? this.still + RAG_STEP : 0;
      if (!this.pins.length && ((this.still > 0.6 && this.t > 1) || this.t > 8)) this.asleep = true;
    }
  }

  /** One step; returns the fastest point's speed (m/s). */
  _step(floor, blocked) {
    const P = this.p;
    const O = this.o;
    const g = 9.8 * RAG_STEP * RAG_STEP;
    for (let i = 0; i < 48; i += 3) {
      const vx = (P[i] - O[i]) * 0.995;
      const vy = (P[i + 1] - O[i + 1]) * 0.995;
      const vz = (P[i + 2] - O[i + 2]) * 0.995;
      O[i] = P[i];
      O[i + 1] = P[i + 1];
      O[i + 2] = P[i + 2];
      P[i] += vx;
      P[i + 1] += vy - g;
      P[i + 2] += vz;
    }
    for (let it = 0; it < 8; it++) {
      for (const [a, b, L, kind] of this.c) {
        const ax = a * 3;
        const bx = b * 3;
        const dx = P[bx] - P[ax];
        const dy = P[bx + 1] - P[ax + 1];
        const dz = P[bx + 2] - P[ax + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        if ((kind === 1 && d >= L) || (kind === 2 && d <= L)) continue;
        const wa = this.w[a];
        const wb = this.w[b];
        const k = (d - L) / d / (wa + wb);
        P[ax] += dx * k * wa;
        P[ax + 1] += dy * k * wa;
        P[ax + 2] += dz * k * wa;
        P[bx] -= dx * k * wb;
        P[bx + 1] -= dy * k * wb;
        P[bx + 2] -= dz * k * wb;
      }
      this._hinges();
      // Whatever's got hold of it pulls it along at a pull's speed: never snapped to the hand.
      for (const [i, x, y, z] of this.pins) {
        const dx = x - P[i * 3];
        const dy = y - P[i * 3 + 1];
        const dz = z - P[i * 3 + 2];
        const d = Math.hypot(dx, dy, dz);
        const k = d > PIN_STEP ? PIN_STEP / d : 1;
        P[i * 3] += dx * k;
        P[i * 3 + 1] += dy * k;
        P[i * 3 + 2] += dz * k;
        O[i * 3] = P[i * 3];
        O[i * 3 + 1] = P[i * 3 + 1];
        O[i * 3 + 2] = P[i * 3 + 2];
      }
    }
    let fast = 0;
    for (let i = 0; i < 16; i++) {
      const j = i * 3;
      if (this.cut.has(i)) continue;
      // Walls: back out the way it came (checked halfway too, so nothing slips through a thin one).
      if (blocked && (blocked(P[j], P[j + 2]) || blocked((P[j] + O[j]) / 2, (P[j + 2] + O[j + 2]) / 2))) {
        P[j] = O[j];
        P[j + 2] = O[j + 2];
      }
      const r = RP_RADIUS[i];
      if (P[j + 1] < floor + r) {
        const vy = P[j + 1] - O[j + 1];
        P[j + 1] = floor + r;
        O[j + 1] = P[j + 1] + vy * 0.2;
        // Friction: it drags along the floor.
        O[j] = P[j] - (P[j] - O[j]) * 0.6;
        O[j + 2] = P[j + 2] - (P[j + 2] - O[j + 2]) * 0.6;
      }
      fast = Math.max(fast, Math.hypot(P[j] - O[j], P[j + 1] - O[j + 1], P[j + 2] - O[j + 2]) / RAG_STEP);
    }
    return fast;
  }

  /** Knees bend forward, elbows back: push a joint back through the line it's bent across. */
  _hinges() {
    const P = this.p;
    const v = (i, out) => out.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    // The torso's front (−Z standing): up × right.
    v(RP.NECK, _a).sub(v(RP.PELVIS, _b)).normalize();
    v(RP.HIP_R, _s).sub(v(RP.HIP_L, _b)).add(v(RP.SH_R, _v).sub(v(RP.SH_L, _b)));
    _a.cross(_s).normalize();
    const fx = _a.x;
    const fy = _a.y;
    const fz = _a.z;
    for (const [top, mid, end, sign] of [[RP.HIP_L, RP.KN_L, RP.AN_L, 1], [RP.HIP_R, RP.KN_R, RP.AN_R, 1], [RP.SH_L, RP.EL_L, RP.WR_L, -1], [RP.SH_R, RP.EL_R, RP.WR_R, -1]]) {
      if (this.cut.has(mid)) continue;
      const m = mid * 3;
      const d = ((P[m] - (P[top * 3] + P[end * 3]) / 2) * fx + (P[m + 1] - (P[top * 3 + 1] + P[end * 3 + 1]) / 2) * fy + (P[m + 2] - (P[top * 3 + 2] + P[end * 3 + 2]) / 2) * fz) * sign;
      if (d >= 0) continue;
      P[m] -= fx * d * sign;
      P[m + 1] -= fy * d * sign;
      P[m + 2] -= fz * d * sign;
    }
  }

  /**
   * Lay the skeleton along the points. @param {THREE.Bone[]} B @param {THREE.Object3D} root
   * @param {number} side which way the feet fall open
   */
  pose(B, root, side) {
    root.updateWorldMatrix(false, false);
    this.rx = root.position.x;
    this.rz = root.position.z;
    _rm.copy(root.matrixWorld).invert();
    for (let i = 0; i < 16; i++) _rl[i].set(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]).applyMatrix4(_rm);
    const L = _rl;
    // The torso's frame.
    _a.subVectors(L[RP.NECK], L[RP.PELVIS]).normalize();
    _b.subVectors(L[RP.HIP_R], L[RP.HIP_L]).add(_s.subVectors(L[RP.SH_R], L[RP.SH_L]));
    _b.addScaledVector(_a, -_b.dot(_a)).normalize();
    _s.crossVectors(_b, _a);
    _m.makeBasis(_b, _a, _s);
    _rq.setFromRotationMatrix(_m);
    B[BONE.ROOT].position.set(0, 0, 0);
    B[BONE.ROOT].quaternion.identity();
    // The pelvis point is the hips bone.
    B[BONE.HIPS].position.copy(L[RP.PELVIS]);
    B[BONE.HIPS].quaternion.copy(_rq);
    for (const b of [BONE.SPINE, BONE.CHEST, BONE.NECK]) B[b].quaternion.identity();
    /** Point a bone (bind direction `dir`) from one point toward another; returns its world turn. */
    const aim = (bone, parentQ, from, to, dir, out) => {
      _v.subVectors(L[to], L[from]);
      if (_v.lengthSq() < 1e-8) return out.copy(parentQ);
      _rqi.copy(parentQ).invert();
      _v.normalize().applyQuaternion(_rqi);
      B[bone].quaternion.setFromUnitVectors(dir, _v);
      return out.multiplyQuaternions(parentQ, B[bone].quaternion);
    };
    if (!this.cut.has(RP.HEAD)) aim(BONE.HEAD, _rq, RP.NECK, RP.HEAD, UP, _q1);
    for (const [up, fore, sh, el, wr] of [[BONE.UPPER_L, BONE.FORE_L, RP.SH_L, RP.EL_L, RP.WR_L], [BONE.UPPER_R, BONE.FORE_R, RP.SH_R, RP.EL_R, RP.WR_R]]) {
      if (this.cut.has(el)) continue;
      aim(up, _rq, sh, el, DOWN, _q1);
      aim(fore, _q1, el, wr, DOWN, _q2);
    }
    for (const [th, sn, ft, hp, kn, an, k] of [[BONE.THIGH_L, BONE.SHIN_L, BONE.FOOT_L, RP.HIP_L, RP.KN_L, RP.AN_L, -1], [BONE.THIGH_R, BONE.SHIN_R, BONE.FOOT_R, RP.HIP_R, RP.KN_R, RP.AN_R, 1]]) {
      if (this.cut.has(kn)) continue;
      aim(th, _rq, hp, kn, DOWN, _q1);
      aim(sn, _q1, kn, an, DOWN, _q2);
      // Feet fall open.
      B[ft].rotation.set(0.5, 0.45 * k * side, 0);
    }
    for (const hb of [BONE.HAND_L, BONE.HAND_R]) B[hb].rotation.set(0.25, 0, 0);
  }

  /** Where the chest is (scene space). @param {THREE.Vector3} out */
  chest(out) {
    return out.set(this.p[RP.CHEST * 3], this.p[RP.CHEST * 3 + 1], this.p[RP.CHEST * 3 + 2]);
  }
}

/**
 * Pose input for a body, written by the manager each frame.
 * @typedef {{
 *   x: number, y: number, z: number, yaw: number, speed: number,
 *   look: number, lookPitch: number, ready: number, swing: number,
 *   dead: boolean, deathT: number, deathDir: number, deathSide: number, panic: boolean,
 *   action?: string, carry?: boolean, aim?: number, fire?: number, reload?: boolean, deathStyle?: string,
 *   deathForce?: number, whole?: boolean, flinch?: number,
 * }} HazmatPose
 */

/** Where a put-away weapon goes: bone, position, rotation (while the hands are busy with a tool). */
const HOLSTER = {
  pistol: [BONE.HIPS, [0.21, -0.05, 0.03], [0.05, 0, 0.12]],
  rifle: [BONE.CHEST, [0.02, -0.04, 0.2], [0.12, 0, 2.55]],
  melee: [BONE.CHEST, [-0.03, 0.0, 0.19], [0.1, 0, -2.6]],
};

/**
 * Parts that can come off: the bone it hangs from (hidden on the body by shrinking it to its
 * joint), every bone whose skin goes with it, the bone the stump shows on, how high its joint
 * sits off the floor once it's lying there.
 */
export const PARTS = Object.freeze({
  head: { root: BONE.HEAD, bones: [BONE.HEAD], stump: BONE.NECK, lift: 0.16 },
  armL: { root: BONE.UPPER_L, bones: [BONE.UPPER_L, BONE.FORE_L, BONE.HAND_L], stump: BONE.CHEST, lift: 0.07 },
  armR: { root: BONE.UPPER_R, bones: [BONE.UPPER_R, BONE.FORE_R, BONE.HAND_R], stump: BONE.CHEST, lift: 0.07 },
  legL: { root: BONE.THIGH_L, bones: [BONE.THIGH_L, BONE.SHIN_L, BONE.FOOT_L], stump: BONE.HIPS, lift: 0.09 },
  legR: { root: BONE.THIGH_R, bones: [BONE.THIGH_R, BONE.SHIN_R, BONE.FOOT_R], stump: BONE.HIPS, lift: 0.09 },
  // Torn in two at the waist: the whole upper body (chest, head, both arms) comes away and the
  // hips and legs stay. (A wide raw end, a heavy piece that doesn't fly as far.)
  waist: {
    root: BONE.SPINE,
    bones: [BONE.SPINE, BONE.CHEST, BONE.NECK, BONE.HEAD, BONE.UPPER_L, BONE.FORE_L, BONE.HAND_L, BONE.UPPER_R, BONE.FORE_R, BONE.HAND_R],
    stump: BONE.HIPS,
    lift: 0.12,
    end: [3.3, 1.5, 2.2],
    fling: 0.6,
  },
});

/**
 * The triangles of a skinned geometry that belong to a set of bones (every corner mostly skinned
 * to one of them), as a plain geometry with its origin at `origin` (bind space).
 */
function cutPart(geo, bones, origin) {
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const col = geo.getAttribute('color');
  const si = geo.getAttribute('skinIndex');
  const sw = geo.getAttribute('skinWeight');
  const idx = /** @type {THREE.BufferAttribute} */ (geo.index);
  const inPart = (v) => bones.includes(sw.getX(v) >= 0.5 ? si.getX(v) : si.getY(v));
  const P = [];
  const N = [];
  const C = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    const b = idx.getX(i + 1);
    const c = idx.getX(i + 2);
    if (!inPart(a) || !inPart(b) || !inPart(c)) continue;
    for (const v of [a, b, c]) {
      P.push(pos.getX(v) - origin[0], pos.getY(v) - origin[1], pos.getZ(v) - origin[2]);
      N.push(nrm.getX(v), nrm.getY(v), nrm.getZ(v));
      C.push(col.getX(v), col.getY(v), col.getZ(v));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.computeBoundingSphere();
  return g;
}

/**
 * A hood on its own (the head of a suit, visor and all), for what's left lying in a nest.
 * @param {HazmatRig} rig any suited body
 */
export function helmetGeometry(rig) {
  const o = BIND[BONE.HEAD];
  const parts = [cutPart(rig.suit.geometry, [BONE.HEAD], o), cutPart(rig.visor.geometry, [BONE.HEAD], o)];
  const pos = [];
  const nrm = [];
  const col = [];
  for (const g of parts) {
    pos.push(...g.getAttribute('position').array);
    nrm.push(...g.getAttribute('normal').array);
    col.push(...g.getAttribute('color').array);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** Where blood lands on a body: zone → bones. */
const ZONES = Object.freeze({
  chest: [BONE.SPINE, BONE.CHEST, BONE.NECK],
  hips: [BONE.HIPS],
  head: [BONE.HEAD, BONE.NECK],
  arms: [BONE.UPPER_L, BONE.FORE_L, BONE.UPPER_R, BONE.FORE_R],
  hands: [BONE.FORE_L, BONE.HAND_L, BONE.FORE_R, BONE.HAND_R],
  legs: [BONE.THIGH_L, BONE.SHIN_L, BONE.THIGH_R, BONE.SHIN_R],
  feet: [BONE.SHIN_L, BONE.FOOT_L, BONE.SHIN_R, BONE.FOOT_R],
});
const BLOOD_RED = [0.2, 0.008, 0.008];
const BLOOD_BLACK = [0.015, 0.015, 0.02];

/** Things people do with their hands when they're standing about with nothing to do. */
const FIDGETS = ['wrist', 'shrug', 'weight', 'stretch', 'lookback', 'neck', 'weight', 'lookback'];

/**
 * One person in a hazmat suit: a skinned body (one draw for the suit, one for the visor) posed
 * procedurally every frame. People, not things: a smooth human walk and run, a torch held out in
 * front that follows where they look, a weapon carried low and raised to fight (a gun aimed), a
 * tool brought out to work with, and a fall when they die, the torch and the weapon going out of
 * their hands and across the floor.
 *
 * Nobody moves quite like anyone else: each body has its own stride, arm swing, posture, breath,
 * way of standing and of holding the torch, and fidgets of its own when there's nothing to do.
 */
export class HazmatRig {
  /**
   * @param {{ suit: THREE.Material, visor: THREE.Material, lens: THREE.Material }} mats
   * @param {number} seed
   * @param {{ weapon: string, leader: boolean, torch?: boolean, tool?: string }} opts
   */
  constructor(mats, seed, opts) {
    this.rng = new Rng(seed ^ 0x51ab);
    const r = this.rng;
    this._mats = mats;
    this._seed = seed;
    this.weapon = opts.weapon || 'none';
    /** 'pistol' | 'rifle' | '' */
    this.gun = this.weapon === 'pistol' || this.weapon === 'rifle' ? this.weapon : '';
    this.tool = opts.tool || '';
    /** Has a light: a torch in the left hand, or the one on the rifle. */
    this.hasLight = opts.torch !== false;
    this.handTorch = this.hasLight && this.gun !== 'rifle';
    this.hasTorch = this.hasLight;
    /** Not in a suit: someone from the building, in a lab coat. */
    this.scientist = !!opts.scientist;
    const { suit, visor } = this.scientist ? buildScientist(seed) : buildBody(seed, opts);
    this.root = new THREE.Group();
    this.root.name = 'hazmat';
    this.root.rotation.order = 'YXZ';
    /** @type {THREE.Bone[]} */
    this.bones = [];
    for (let i = 0; i < BIND.length; i++) {
      const b = new THREE.Bone();
      const p = PARENT[i];
      b.position.set(BIND[i][0] - (p >= 0 ? BIND[p][0] : 0), BIND[i][1] - (p >= 0 ? BIND[p][1] : 0), BIND[i][2] - (p >= 0 ? BIND[p][2] : 0));
      if (p >= 0) this.bones[p].add(b);
      this.bones.push(b);
    }
    for (const i of [BONE.UPPER_L, BONE.UPPER_R]) this.bones[i].rotation.order = 'YXZ';
    this.root.add(this.bones[0]);
    this.suit = new THREE.SkinnedMesh(suit, mats.suit);
    this.visor = new THREE.SkinnedMesh(visor, mats.visor);
    for (const m of [this.suit, this.visor]) {
      m.castShadow = true;
      // Posed bounds never leave this (lying down included); skinned bounds are costly to compute.
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 4.5);
      this.root.add(m);
    }
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(this.bones);
    this.suit.bind(this.skeleton);
    this.visor.bind(this.skeleton);
    // What they carry.
    const items = buildItems(mats, seed, opts);
    this.torchItem = items.torch;
    this.weaponItem = items.weapon;
    this.toolItem = items.tool;
    this.muzzle = items.muzzle;
    /** The lit lens (the torch's, or the rifle's light). */
    this.lens = items.torchLens || items.rifleLens;
    if (this.torchItem) this.bones[BONE.HAND_L].add(this.torchItem);
    if (this.weaponItem) this.bones[BONE.HAND_R].add(this.weaponItem);
    if (this.toolItem) this.bones[BONE.HAND_R].add(this.toolItem);
    if (this.lens) this.lens.visible = this.hasLight;
    // A supply crate, held in front when carrying one.
    const cg = new THREE.BoxGeometry(0.62, 0.36, 0.42);
    const cc = new Float32Array(cg.getAttribute('position').count * 3);
    for (let i = 0; i < cc.length; i += 3) { cc[i] = 0.34; cc[i + 1] = 0.24; cc[i + 2] = 0.12; }
    cg.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    this.crate = new THREE.Mesh(cg, mats.suit);
    this.crate.position.set(0, -0.3, -0.4);
    this.crate.visible = false;
    this.crate.castShadow = true;
    this.bones[BONE.CHEST].add(this.crate);
    /** How far into the current action (0..1), for easing in and out of it, and how long it's run. */
    this._actW = 0;
    this._action = '';
    this._actClock = 0;
    /** The tool is out (and the weapon put away). */
    this._toolOut = false;
    this._holstered = false;
    // Dropped things: the manager sets where they go and how the floor lies.
    /** @type {THREE.Object3D | null} */
    this.dropParent = null;
    /** @type {((x: number, z: number) => number) | null} */
    this.floorAt = null;
    /** @type {((x: number, z: number) => boolean) | null} */
    this.blocked = null;
    /** Called when something they dropped hits the floor: (x, y, z, bounce). */
    this.onDrop = /** @type {((x: number, y: number, z: number, n: number) => void) | null} */ (null);
    this._dropped = false;
    /** Parts that have come off (name → the loose mesh), and their stumps. @type {Map<string, THREE.Object3D>} */
    this._severed = new Map();
    /** @type {Map<string, THREE.Mesh>} */
    this._stumps = new Map();
    /** @type {Array<{ obj: THREE.Object3D, v: THREE.Vector3, w: THREE.Vector3, rest: boolean, bounces: number, lift?: number }>} */
    this._drops = [];
    // This body's way of moving.
    this.persona = {
      stride: r.range(0.9, 1.14),
      arm: r.range(0.65, 1.3),
      slouch: r.range(-0.03, 0.1),
      bounce: r.range(0.6, 1.45),
      breathRate: r.range(1.5, 2.4),
      breathAmp: r.range(0.7, 1.5),
      width: r.range(-0.02, 0.045),
      torchH: r.range(-0.12, 0.12),
      lookRate: r.range(4.5, 9),
      sway: r.range(0.4, 1.4),
      swayRate: r.range(0.5, 0.9),
      limp: r.chance(0.2) ? r.range(0.06, 0.2) : 0,
      tempo: r.range(0.8, 1.25),
      headTilt: r.range(-0.08, 0.08),
    };
    // Fidgets.
    this._fid = '';
    this._fidW = 0;
    this._fidT = 0;
    this._fidLen = 0;
    this._fidSide = 1;
    this._fidNext = r.range(H.fidgetEvery[0], H.fidgetEvery[1]);

    this.phase = r.range(0, 1);
    this.time = r.range(0, 50);
    this.look = 0;
    this.lookPitch = 0;
    this.ready = 0;
    this.aim = 0;
    this.fire = 0;
    this.reload = 0;
    this.run = 0;
    this._tilt = 0;
    this._tiltTimer = 0;
    /** The body once they're dead (see Ragdoll). @type {Ragdoll | null} */
    this._rag = null;
    /**
     * What's drawn is a smoothed version of what the simulation says: where they are (x, z, yaw),
     * how fast (speed), how quickly they're turning (yawRate) and speeding up (accel).
     */
    this._vx = 0;
    this._vz = 0;
    this._vyaw = 0;
    this._vsp = 0;
    this._yawRate = 0;
    this._accel = 0;
    this._seen = false;
    /** Turning on the spot: how much (0..1), stepping their feet round. */
    this._turn = 0;
    /** A blow's reaction, and the moment before it. */
    this._flinch = 0;
    this._flinchT = 9;
    this._landed = false;
    this._settled = false;
    /** Called once when a falling body hits the floor: (x, y, z). */
    this.onFall = /** @type {((x: number, y: number, z: number) => void) | null} */ (null);
  }

  /** @param {boolean} v */
  setVisible(v) {
    this.root.visible = v;
    for (const d of this._drops) d.obj.visible = v;
  }

  /** Can the light be used (a rifle's is switched off while it's slung)? */
  get lightUsable() {
    return this.hasLight && !(this.gun === 'rifle' && this._holstered);
  }

  /** @param {boolean} on */
  setLens(on) {
    if (this.lens) this.lens.visible = on && this.lightUsable;
  }

  /** Shift loose things with the floating origin (the body follows its pose). */
  translate(dx, dz) {
    if (this._rag) this._rag.translate(dx, dz);
    for (const d of this._drops) {
      d.obj.position.x += dx;
      d.obj.position.z += dz;
    }
  }

  /**
   * @param {number} dt frame time
   * @param {HazmatPose} st
   * @param {boolean} animate re-pose the joints (near and on screen)
   */
  update(dt, st, animate) {
    this.time += dt;
    this._stepDrops(dt);
    if (st.dead) {
      this.root.position.set(st.x, st.y, st.z);
      this.root.rotation.set(0, st.yaw, 0);
      this._seen = false;
      if (!this._dropped && st.deathT > 0.18) this._drop(st);
      this._dead(dt, st, animate);
      return;
    }
    if (this._dropped) this._resetItems();
    if (this._severed.size && st.whole) this.resetBody();
    if (this._rag) {
      this._rag = null;
      this.bones.forEach((b, i) => {
        const p = PARENT[i];
        b.position.set(BIND[i][0] - (p >= 0 ? BIND[p][0] : 0), BIND[i][1] - (p >= 0 ? BIND[p][1] : 0), BIND[i][2] - (p >= 0 ? BIND[p][2] : 0));
        b.quaternion.identity();
      });
    }
    this._landed = false;
    this._settled = false;
    // Smooth what's drawn: position and facing ease toward the simulation's (so a fixed step at a
    // different rate to the screen doesn't stutter them), and speed, turning and acceleration are
    // low-passed for the gait and the lean to read. A jump (a teleport, first sight) just snaps.
    if (!this._seen || Math.hypot(st.x - this._vx, st.z - this._vz) > 1.5) {
      this._vx = st.x;
      this._vz = st.z;
      this._vyaw = st.yaw;
      this._vsp = st.speed;
      this._yawRate = 0;
      this._accel = 0;
      this._seen = true;
    }
    if (dt > 0) {
      const kp = 1 - Math.exp(-dt * 20);
      this._vx += (st.x - this._vx) * kp;
      this._vz += (st.z - this._vz) * kp;
      let dy = st.yaw - this._vyaw;
      while (dy > Math.PI) dy -= TAU;
      while (dy < -Math.PI) dy += TAU;
      const ky = 1 - Math.exp(-dt * 12);
      const stepY = dy * ky;
      this._vyaw += stepY;
      this._yawRate += (stepY / dt - this._yawRate) * (1 - Math.exp(-dt * 8));
      const prev = this._vsp;
      this._vsp += (st.speed - this._vsp) * (1 - Math.exp(-dt * 9));
      this._accel += ((this._vsp - prev) / dt - this._accel) * (1 - Math.exp(-dt * 6));
    }
    this.root.position.set(this._vx, st.y, this._vz);
    this.root.rotation.set(0, this._vyaw, 0);
    // Lying on a bed: on their back, head behind where they stood (the feet are at the origin).
    this._lieW = (this._lieW || 0) + ((st.lie ? 1 : 0) - (this._lieW || 0)) * (1 - Math.exp(-dt * 5));
    if (this._lieW > 0.01) {
      this.root.rotation.x = (Math.PI / 2) * this._lieW;
      this.root.position.y = st.y + 0.58 * this._lieW;
    }
    // Turning where they stand: the feet step round instead of the body swivelling on the spot.
    const yr = Math.abs(this._yawRate);
    const wantTurn = this._vsp < 0.35 && yr > 0.7 && !st.action ? Math.min(1, (yr - 0.5) / 1.4) : 0;
    this._turn += (wantTurn - this._turn) * (1 - Math.exp(-dt * 7));
    // A blow: a reaction that starts hard and dies away (see _pose).
    const fl = st.flinch || 0;
    if (fl > this._flinch + 0.05 && this._flinchT > 0.5) this._flinchT = 0;
    this._flinch = fl;
    this._flinchT += dt;
    const P = this.persona;
    // Where the head points is worked out against the drawn facing, so easing the body round
    // doesn't drag the gaze with it.
    const lookRel = st.look + (() => {
      let d = st.yaw - this._vyaw;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      return d;
    })();
    const k = 1 - Math.exp(-dt * P.lookRate);
    this.look += (lookRel - this.look) * k;
    this.lookPitch += (st.lookPitch - this.lookPitch) * k;
    this.ready += ((st.ready > 0 ? 1 : 0) - this.ready) * (1 - Math.exp(-dt * 6));
    this.aim += ((this.gun && (st.ready > 0 || (st.aim || 0) > 0) && !this._toolOut ? 1 : 0) - this.aim) * (1 - Math.exp(-dt * 8));
    this.fire = st.fire || 0;
    this.reload += ((st.reload ? 1 : 0) - this.reload) * (1 - Math.exp(-dt * 6));
    this.run += ((this._vsp > 2.4 ? 1 : 0) - this.run) * (1 - Math.exp(-dt * 5));
    const stride = (1.3 + 0.95 * this.run) * P.stride;
    // The feet follow the ground (or step round when turning on the spot).
    this.phase = (this.phase + (this._vsp * dt) / stride + this._turn * dt * 1.5 * Math.sign(this._yawRate || 1)) % 1;
    if (this.phase < 0) this.phase += 1;
    // Ease into (and out of) whatever they're doing.
    const act = st.action || '';
    if (act !== this._action) {
      if (this._actW > 0.05 && this._action) this._actW = Math.max(0, this._actW - dt * 4);
      else {
        this._action = act;
        this._actClock = 0;
      }
    } else if (act) this._actW = Math.min(1, this._actW + dt * 2.5);
    else this._actW = 0;
    this._actClock += dt;
    // A tool comes out for its job; the weapon goes away meanwhile.
    const wantTool = !!this.toolItem && this._action !== '' && this._action === TOOL_ACTION[this.tool] && this._actW > 0.25;
    if (wantTool !== this._toolOut) this._setToolOut(wantTool);
    if (this.muzzle) {
      const on = this.fire > 0 && !this._holstered;
      this.muzzle.visible = on;
      if (on) {
        this.muzzle.rotation.y = this.rng.range(0, Math.PI);
        this.muzzle.scale.setScalar(this.rng.range(0.7, 1.3));
      }
    }
    this._fidgets(dt, st);
    this.crate.visible = !!st.carry;
    if (!animate) return;
    this._pose(st, dt);
    if (this._action && this._actW > 0) this._actionPose(this._action, this._actW, st);
    if (this._fid && this._fidW > 0) this._actionPose(this._fid, this._fidW, st);
    if (st.carry || st.hold) this._carryPose();
    if (st.haul) this._haulPose();
  }

  /** Standing about with nothing to do: now and then, something of their own. */
  _fidgets(dt, st) {
    const idle = st.speed < 0.15 && !this._action && this.ready < 0.1 && this.aim < 0.1 && !st.carry && !st.panic;
    if (!this._fid) {
      if (!idle) return;
      this._fidNext -= dt;
      if (this._fidNext > 0) return;
      const list = FIDGETS.slice();
      if (this.handTorch) list.push('tap');
      if (this.scientist) list.push('fold', 'pockets', 'fold');
      if (this.gun) list.push('check', 'check');
      this._fid = list[Math.floor(this.rng.next() * list.length)];
      this._fidT = 0;
      this._fidLen = this._fid === 'weight' || this._fid === 'lookback' ? this.rng.range(2.5, 5) : this.rng.range(1.4, 3.2);
      this._fidSide = this.rng.chance(0.5) ? 1 : -1;
      return;
    }
    this._fidT += dt;
    const want = idle && this._fidT < this._fidLen ? 1 : 0;
    this._fidW += (want - this._fidW) * (1 - Math.exp(-dt * (want ? 3 : 6)));
    if (!want && this._fidW < 0.02) {
      this._fid = '';
      this._fidW = 0;
      this._fidNext = this.rng.range(H.fidgetEvery[0], H.fidgetEvery[1]);
    }
  }

  /** @param {boolean} on */
  _setToolOut(on) {
    this._toolOut = on;
    if (this.toolItem) this.toolItem.visible = on;
    if (!this.weaponItem || this._dropped || on === this._holstered) return;
    this._holstered = on;
    const w = this.weaponItem;
    if (on) {
      const [bone, p, r] = HOLSTER[this.gun || 'melee'];
      this.bones[bone].add(w);
      w.position.set(p[0], p[1], p[2]);
      w.rotation.set(r[0], r[1], r[2]);
    } else {
      this.bones[BONE.HAND_R].add(w);
      w.position.set(0, 0, 0);
      w.rotation.set(0, 0, 0);
    }
  }

  /** Dead: what was in their hands goes flying (the manager says where loose things live). */
  _drop(st) {
    this._dropped = true;
    if (!this.dropParent) return;
    this.root.updateMatrixWorld(true);
    const fx = -Math.sin(st.yaw);
    const fz = -Math.cos(st.yaw);
    for (const it of [this.torchItem, this.weaponItem, this._toolOut ? this.toolItem : null]) {
      if (!it) continue;
      // Still in a hand that came off (or on a part that did): it went with it. Anything else on
      // them (a gun in the hand, or slung on the hip while they worked) comes off as they go down.
      if (!it.parent || !this.bones.includes(/** @type {THREE.Bone} */ (it.parent))) continue;
      it.matrixWorld.decompose(_p, _q1, _s);
      this.dropParent.add(it);
      it.position.copy(_p);
      it.quaternion.copy(_q1);
      it.visible = this.root.visible;
      // Out of the hand as they go down: off to that hand's side, up a little, away from the fall.
      const side = (it === this.torchItem ? -1 : 1) * (st.deathSide || 1);
      const lat = this.rng.range(0.6, 1.7) * side;
      const back = this.rng.range(0.2, 1.1) * (st.deathDir || 1);
      const v = new THREE.Vector3(-fz * lat - fx * back, this.rng.range(0.8, 2.1), fx * lat - fz * back);
      const w = new THREE.Vector3(this.rng.range(-9, 9), this.rng.range(-4, 4), this.rng.range(-9, 9));
      this._drops.push({ obj: it, v, w, rest: false, bounces: 0 });
    }
  }

  /** Loose things fall, bounce, lie down along the floor, slide and roll to a stop. */
  _stepDrops(dt) {
    for (const d of this._drops) {
      if (d.rest) continue;
      const o = d.obj;
      const v = d.v;
      v.y -= 9.8 * dt;
      const nx = o.position.x + v.x * dt;
      const nz = o.position.z + v.z * dt;
      if (this.blocked && this.blocked(nx, nz)) {
        v.x *= -0.35;
        v.z *= -0.35;
      } else {
        o.position.x = nx;
        o.position.z = nz;
      }
      o.position.y += v.y * dt;
      _e.set(d.w.x * dt, d.w.y * dt, d.w.z * dt);
      o.quaternion.multiply(_q1.setFromEuler(_e));
      const floor = (this.floorAt ? this.floorAt(o.position.x, o.position.z) : this.root.position.y) + (d.lift || 0.03);
      if (o.position.y > floor) continue;
      o.position.y = floor;
      if (v.y < -1.0 && d.bounces < 3) {
        v.y = -v.y * H.dropBounce;
        d.w.multiplyScalar(0.55);
        d.bounces++;
        if (this.onDrop) this.onDrop(o.position.x, o.position.y, o.position.z, d.bounces);
        continue;
      }
      v.y = 0;
      d.w.set(0, 0, 0);
      // Its length eases level with the floor; it slides and rolls along it.
      _a.set(0, 1, 0).applyQuaternion(o.quaternion);
      _b.set(_a.x, 0, _a.z);
      if (_b.lengthSq() < 1e-4) _b.set(1, 0, 0);
      _b.normalize();
      _q2.setFromUnitVectors(_a, _b);
      _q1.identity().slerp(_q2, Math.min(1, dt * 7));
      o.quaternion.premultiply(_q1);
      const f = Math.max(0, 1 - H.dropFriction * dt);
      v.x *= f;
      v.z *= f;
      const sp = Math.hypot(v.x, v.z);
      if (sp > 1e-3) o.quaternion.premultiply(_q1.setFromAxisAngle(_b, (sp / 0.03) * dt * 0.25));
      if (sp < 0.04 && Math.abs(_a.y) < 0.03) d.rest = true;
    }
  }

  /** A torn-off part is picked up: it stops tumbling about on its own. @param {THREE.Object3D} part */
  releaseDrop(part) {
    this._drops = this._drops.filter((d) => d.obj !== part);
  }

  /** Take a torn-off part in both arms, against the chest. @param {THREE.Object3D} part */
  holdPart(part) {
    part.removeFromParent();
    this.bones[BONE.CHEST].add(part);
    part.position.set(0, -0.28, -0.42);
    part.rotation.set(0, 0, Math.PI / 2);
    part.visible = true;
  }

  /** Put a held part down on the floor at (x, y, z), lying flat, turned to face yaw. @param {THREE.Object3D} part */
  dropPart(part, x, y, z, yaw) {
    part.removeFromParent();
    const parent = this.dropParent || this.root.parent;
    if (!parent) return;
    parent.add(part);
    part.position.set(x, y + (part.userData.lift || 0.1), z);
    part.rotation.set(0, yaw, Math.PI / 2, 'YXZ');
    part.visible = this.root.visible;
  }

  /** Back in their hands (a body reused for someone new). */
  /**
   * A part torn off (see PARTS): it goes on the body (its bone shrunk to the joint, a raw stump
   * showing) and comes away as its own piece, flung along (dx, dz), whatever was in its hand still
   * in it. Returns where the joint was (scene space), or null if it's already gone.
   * @param {keyof typeof PARTS} name @param {number} dx @param {number} dz
   * @returns {THREE.Vector3 | null}
   */
  sever(name, dx, dz) {
    const P0 = PARTS[name];
    if (!P0 || this._severed.has(name) || !this.dropParent) return null;
    // What's already come off can't come off again (a torn-off head is not in the torso that follows).
    const gone = new Set();
    for (const n of this._severed.keys()) for (const b of PARTS[n].bones) gone.add(b);
    if (gone.has(P0.root)) return null;
    const P = { ...P0, bones: P0.bones.filter((b) => !gone.has(b)) };
    this.root.updateMatrixWorld(true);
    const bone = this.bones[P.root];
    const o = BIND[P.root];
    const part = new THREE.Group();
    const mesh = new THREE.Mesh(cutPart(this.suit.geometry, P.bones, o), this.suit.material);
    mesh.castShadow = true;
    part.add(mesh);
    if (P.bones.includes(BONE.HEAD)) part.add(new THREE.Mesh(cutPart(this.visor.geometry, P.bones, o), this.visor.material));
    // The raw end.
    const cap = new THREE.Mesh(new THREE.SphereGeometry(name === 'head' ? 0.06 : 0.055, 8, 6), this.suit.material);
    if (P.end) cap.scale.set(P.end[0], P.end[1], P.end[2]);
    cap.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Array(cap.geometry.getAttribute('position').count).fill([0.3, 0.02, 0.015]).flat(), 3));
    part.add(cap);
    bone.matrixWorld.decompose(_p, _q1, _s);
    part.position.copy(_p);
    part.quaternion.copy(_q1);
    this.dropParent.add(part);
    // Anything in its hand comes out of it as it goes: it flies off on its own, not stuck in the
    // torn-off hand.
    const ip = new THREE.Vector3();
    const iq = new THREE.Quaternion();
    const is = new THREE.Vector3();
    const ul = Math.hypot(dx, dz) || 1;
    for (const it of [this.torchItem, this.weaponItem, this.toolItem]) {
      if (!it || !P.bones.includes(this.bones.indexOf(/** @type {THREE.Bone} */ (it.parent)))) continue;
      it.matrixWorld.decompose(ip, iq, is);
      this.dropParent.add(it);
      it.position.copy(ip);
      it.quaternion.copy(iq);
      if (it.visible) it.visible = this.root.visible;
      const iv = new THREE.Vector3((dx / ul) * this.rng.range(0.6, 2.6) + this.rng.range(-0.8, 0.8), this.rng.range(1, 2.4), (dz / ul) * this.rng.range(0.6, 2.6) + this.rng.range(-0.8, 0.8));
      const iw = new THREE.Vector3(this.rng.range(-9, 9), this.rng.range(-4, 4), this.rng.range(-9, 9));
      this._drops.push({ obj: it, v: iv, w: iw, rest: false, bounces: 0 });
    }
    part.visible = this.root.visible;
    part.userData.lift = P.lift;
    bone.scale.setScalar(1e-4);
    // A stump on what's left.
    let stump = this._stumps.get(name);
    if (!stump) {
      stump = new THREE.Mesh(cap.geometry, this.suit.material);
      const pb = BIND[P.stump];
      stump.position.set(o[0] - pb[0], o[1] - pb[1], o[2] - pb[2]);
      if (P.end) stump.scale.set(P.end[0], P.end[1], P.end[2]);
      else stump.scale.setScalar(1.15);
      this.bones[P.stump].add(stump);
      this._stumps.set(name, stump);
    }
    stump.visible = true;
    this._severed.set(name, part);
    const l = Math.hypot(dx, dz) || 1;
    const f = P.fling || 1;
    const v = new THREE.Vector3((dx / l) * this.rng.range(2.2, 4.5) * f, this.rng.range(2, 4) * f, (dz / l) * this.rng.range(2.2, 4.5) * f);
    const w = new THREE.Vector3(this.rng.range(-16, 16), this.rng.range(-10, 10), this.rng.range(-16, 16));
    this._drops.push({ obj: part, v, w, rest: false, bounces: 0, lift: P.lift });
    return _p.clone();
  }

  /**
   * A gun taken off the dead: it goes in the right hand (whatever was there is let go). A rifle
   * takes both hands and has its own light, so the torch is put away.
   * @param {string} kind
   */
  takeWeapon(kind) {
    const items = buildItems(this._mats, this._seed + 101, { weapon: kind, tool: '', torch: this.hasLight, leader: false });
    if (this.weaponItem) this.weaponItem.removeFromParent();
    this.weapon = kind;
    this.gun = kind === 'pistol' || kind === 'rifle' ? kind : '';
    this.weaponItem = items.weapon;
    this.muzzle = items.muzzle;
    if (this.weaponItem) this.bones[BONE.HAND_R].add(this.weaponItem);
    this._holstered = false;
    if (this.gun === 'rifle' && this.torchItem) {
      this.torchItem.removeFromParent();
      this.torchItem = null;
      this.handTorch = false;
      if (items.rifleLens) this.lens = items.rifleLens;
    }
  }

  /** (A body:) its gun's been taken. */
  hideWeapon() {
    if (this.weaponItem) this.weaponItem.visible = false;
  }

  /**
   * (A body:) dragged by the ankles (or, 'jaws', by the chest) toward a point, or let go (null).
   * @param {{ x: number, y: number, z: number, sx: number, sz: number } | null} at @param {'feet'|'jaws'} [how]
   */
  drag(at, how = 'feet') {
    const rag = this._rag;
    if (!rag) return;
    if (!at) {
      rag.letGo();
      return;
    }
    // Held in someone's hands: each ankle at its own hand.
    if (at.hands) {
      rag.holdEach([[RP.AN_L, at.hands[0].x, at.hands[0].y, at.hands[0].z], [RP.AN_R, at.hands[1].x, at.hands[1].y, at.hands[1].z]]);
      return;
    }
    if (how === 'jaws') rag.hold([RP.CHEST, RP.NECK], at.x, at.y, at.z, 0.25, at.sx, at.sz);
    else rag.hold([RP.AN_L, RP.AN_R], at.x, at.y, at.z, 0.3, at.sx, at.sz);
  }

  /** Where the two hands are (scene space), for whatever they hold. @param {THREE.Vector3} l @param {THREE.Vector3} r */
  handsAt(l, r) {
    this.bones[BONE.HAND_L].getWorldPosition(l);
    this.bones[BONE.HAND_R].getWorldPosition(r);
  }

  /** Where the body is now (its pelvis), if it's a ragdoll. @param {THREE.Vector3} out */
  bodyAt(out) {
    if (!this._rag) return null;
    return out.set(this._rag.p[0], this._rag.p[1], this._rag.p[2]);
  }

  /** (A body:) its torch has been taken. */
  hideTorch() {
    if (this.torchItem) this.torchItem.visible = false;
    if (this.lens) this.lens.visible = false;
  }

  /** Where a part came off, if it has (scene space). @param {string} name @param {THREE.Vector3} out */
  stumpAt(name, out) {
    const stump = this._stumps.get(name);
    if (!stump || !stump.visible) return null;
    return stump.getWorldPosition(out);
  }

  /**
   * Give up the parts that came off (a corpse keeps them): the body is made whole (it's about to
   * be used for someone else), and anything of ours still in one of those hands is left there
   * as a copy.
   * @returns {THREE.Object3D[]}
   */
  handOverParts() {
    const out = [];
    for (const [name, part] of this._severed) {
      for (const it of [this.torchItem, this.weaponItem, this.toolItem]) {
        if (!it || it.parent !== part) continue;
        const c = it.clone();
        part.add(c);
        part.remove(it);
      }
      this.bones[PARTS[name].root].scale.setScalar(1);
      const stump = this._stumps.get(name);
      if (stump) stump.visible = false;
      this._drops = this._drops.filter((d) => d.obj !== part);
      out.push(part);
    }
    this._severed.clear();
    return out;
  }

  /**
   * Blood (or tar) on the suit: the vertices of these zones (see ZONES, or a list of bones) go
   * toward its colour, patchily (each by its own share), and more each time. Wet stains are
   * darkest where they were; a body keeps them until it's reused.
   * @param {Array<keyof typeof ZONES | number>} zones @param {number} amount 0..1 @param {boolean} [black]
   */
  stain(zones, amount, black = false) {
    const col = this.suit.geometry.getAttribute('color');
    if (!this._baseC) {
      // The clean suit, and which bone each vertex mostly follows.
      this._baseC = col.array.slice();
      const g = this.suit.geometry;
      const si = g.getAttribute('skinIndex');
      const sw = g.getAttribute('skinWeight');
      this._vBone = new Uint8Array(col.count);
      for (let v = 0; v < col.count; v++) this._vBone[v] = sw.getX(v) >= 0.5 ? si.getX(v) : si.getY(v);
    }
    const bones = new Set();
    for (const z of zones) for (const b of typeof z === 'number' ? [z] : ZONES[z]) bones.add(b);
    const to = black ? BLOOD_BLACK : BLOOD_RED;
    this._stainN = (this._stainN || 0) + 1;
    const arr = /** @type {Float32Array} */ (col.array);
    for (let v = 0; v < col.count; v++) {
      if (!bones.has(this._vBone[v])) continue;
      // A hash of the vertex and this splash: some of the zone takes it, some less, some not at all.
      const h = Math.sin(v * 12.9898 + this._stainN * 78.233) * 43758.5453;
      const k = Math.min(1, amount * Math.max(0, (h - Math.floor(h)) * 1.9 - 0.15));
      for (let c = 0; c < 3; c++) arr[v * 3 + c] += (to[c] - arr[v * 3 + c]) * k;
    }
    col.needsUpdate = true;
    this._stained = true;
  }

  /** Clean again. */
  clearStains() {
    if (!this._stained) return;
    const col = this.suit.geometry.getAttribute('color');
    /** @type {Float32Array} */ (col.array).set(this._baseC);
    col.needsUpdate = true;
    this._stained = false;
  }

  /** Whole again (a body reused for someone new). */
  resetBody() {
    this.clearStains();
    for (const [name, part] of this._severed) {
      this.bones[PARTS[name].root].scale.setScalar(1);
      // (Unless someone has picked it up: it's theirs now.)
      if (part.parent === this.dropParent) part.removeFromParent();
      const stump = this._stumps.get(name);
      if (stump) stump.visible = false;
    }
    this._severed.clear();
    this._drops = this._drops.filter((d) => !d.lift);
    this._resetItems();
  }

  _resetItems() {
    this._dropped = false;
    this._drops.length = 0;
    this._holstered = false;
    this._toolOut = false;
    const home = (it, bone) => {
      if (!it) return;
      this.bones[bone].add(it);
      it.position.set(0, 0, 0);
      it.quaternion.identity();
      it.visible = true;
    };
    home(this.torchItem, BONE.HAND_L);
    home(this.weaponItem, BONE.HAND_R);
    home(this.toolItem, BONE.HAND_R);
    if (this.toolItem) this.toolItem.visible = false;
  }

  /**
   * A job's pose (or a fidget) on top of the standing one (weighted w, 0..1).
   * @param {string} action @param {number} w @param {HazmatPose} st
   */
  _actionPose(action, w, st) {
    const B = this.bones;
    const t = this.time * this.persona.tempo;
    const side = this._fidSide;
    /** @type {Array<[number, number, number, number]>} bone, x, y, z */
    let p = [];
    let hipY = HIP_Y;
    let hipZ = 0;
    switch (action) {
      // --- Tools --------------------------------------------------------------------------------
      case 'clipboard': {
        // Writing now and then; the torch held on the page.
        const wr = Math.sin(t * 9) * 0.04 * (Math.sin(t * 0.9) > -0.2 ? 1 : 0);
        p = [
          [BONE.UPPER_R, 0.3, 0.35, 0.12], [BONE.FORE_R, 1.35, 0, 0], [BONE.HAND_R, -0.25, -0.15, -0.2],
          [BONE.UPPER_L, 0.55, -0.45, -0.05], [BONE.FORE_L, 1.15 + wr, 0, 0], [BONE.HAND_L, -0.2, 0, 0],
          [BONE.HEAD, -0.5, -0.1, 0], [BONE.NECK, 0.12, 0, 0], [BONE.SPINE, -0.08, 0, 0],
        ];
        break;
      }
      case 'scan': {
        // Sweeping the probe slowly side to side, watching the dial.
        const sw = Math.sin(t * 1.3);
        p = [
          [BONE.UPPER_R, 0.75, -0.2 + sw * 0.45, 0.1], [BONE.FORE_R, 0.55, 0, 0], [BONE.HAND_R, 0.3, 0, 0],
          [BONE.HEAD, -0.3, -0.15 + sw * 0.35, 0], [BONE.SPINE, -0.1, sw * 0.12, 0],
        ];
        break;
      }
      case 'photo': {
        // Up to the visor, a picture or two, down again.
        const c = this._actClock;
        const up = Math.min(1, c / 0.7) * (c > 3.2 ? Math.max(0, 1 - (c - 3.2) / 0.6) : 1);
        p = [
          [BONE.UPPER_R, 0.2 + 1.0 * up, 0.35 * up, 0.1], [BONE.FORE_R, 0.35 + 1.25 * up, 0, 0], [BONE.HAND_R, -0.9 * up, 0, 0],
          [BONE.UPPER_L, 0.3 + 0.8 * up, -0.55 * up, -0.1], [BONE.FORE_L, 0.5 + 1.0 * up, 0, 0],
          [BONE.HEAD, 0.05, 0, 0],
        ];
        break;
      }
      // --- Signals, rest ------------------------------------------------------------------------
      case 'signal': {
        // A fist up (hold), then a wave forward: move on.
        const c = this._actClock % 4;
        const wave = c > 1.6 ? Math.max(0, Math.sin((c - 1.6) * 4)) : 0;
        p = [[BONE.UPPER_R, 2.7 - wave * 1.2, -0.1, 0.15], [BONE.FORE_R, 0.35 + wave * 0.3, 0, 0], [BONE.HEAD, 0.05, -0.3, 0]];
        break;
      }
      case 'lie':
        // On their back, arms folded on the chest.
        p = [
          [BONE.UPPER_L, 0.5, 0.25, -0.35], [BONE.FORE_L, 1.5, 0.6, 0], [BONE.UPPER_R, 0.5, -0.25, 0.35], [BONE.FORE_R, 1.5, -0.6, 0],
          [BONE.HEAD, 0.1 + Math.sin(t * 1.5) * 0.02, 0, 0],
        ];
        break;
      case 'rest':
        // Hands on knees, getting their breath back.
        hipY = HIP_Y - 0.1;
        p = [
          [BONE.THIGH_L, 0.45, 0, 0.08], [BONE.THIGH_R, 0.45, 0, -0.08], [BONE.SHIN_L, -0.7, 0, 0], [BONE.SHIN_R, -0.7, 0, 0],
          [BONE.FOOT_L, 0.25, 0, 0], [BONE.FOOT_R, 0.25, 0, 0],
          [BONE.SPINE, -0.6 + Math.sin(t * 3) * 0.03, 0, 0], [BONE.CHEST, -0.2, 0, 0], [BONE.NECK, 0.35, 0, 0], [BONE.HEAD, 0.35, 0, 0],
          [BONE.UPPER_L, 0.75, -0.15, -0.05], [BONE.FORE_L, 0.25, 0, 0], [BONE.UPPER_R, 0.75, 0.15, 0.05], [BONE.FORE_R, 0.25, 0, 0],
        ];
        break;
      // --- Fidgets --------------------------------------------------------------------------------
      case 'wrist':
        // A look at the watch.
        p = [[BONE.UPPER_L, 0.5, -0.65, -0.05], [BONE.FORE_L, 1.75, 0, 0], [BONE.HAND_L, 0, 0.6, 0], [BONE.HEAD, -0.42, 0.12, 0], [BONE.NECK, 0.1, 0.05, 0]];
        break;
      case 'shrug': {
        // Shoulders rolled to loosen the suit.
        const u = Math.max(0, Math.sin(this._fidT * 3.2));
        p = [[BONE.CHEST, -0.08 * u, 0, 0], [BONE.UPPER_L, 0.1, 0, -0.12 - 0.12 * u], [BONE.UPPER_R, 0.1, 0, 0.12 + 0.12 * u], [BONE.NECK, 0.12 * u, 0, 0], [BONE.HEAD, 0.1 * u, 0, 0.15 * u * side]];
        break;
      }
      case 'weight': {
        // Weight onto one leg, the other knee bent.
        hipY = HIP_Y - 0.02;
        const kt = side > 0 ? BONE.THIGH_R : BONE.THIGH_L;
        const ks = side > 0 ? BONE.SHIN_R : BONE.SHIN_L;
        p = [[BONE.HIPS, 0, 0.04 * side, 0.07 * side], [kt, 0.2, 0, 0], [ks, -0.42, 0, 0], [BONE.SPINE, -0.02, 0, -0.06 * side]];
        break;
      }
      case 'stretch':
        p = [
          [BONE.SPINE, 0.22, 0, 0], [BONE.CHEST, 0.12, 0, 0], [BONE.NECK, 0.1, 0, 0], [BONE.HEAD, 0.35, 0, 0],
          [BONE.UPPER_L, -0.25, 0, -0.35], [BONE.UPPER_R, -0.25, 0, 0.35], [BONE.FORE_L, 0.15, 0, 0], [BONE.FORE_R, 0.15, 0, 0],
        ];
        break;
      case 'lookback':
        // Over the shoulder, at nothing.
        p = [[BONE.SPINE, -0.04, 0.45 * side, 0], [BONE.CHEST, 0, 0.35 * side, 0], [BONE.NECK, 0, 0.35 * side, 0], [BONE.HEAD, 0.05, 0.6 * side, 0]];
        break;
      case 'neck': {
        const a = this._fidT * 2.2;
        p = [[BONE.HEAD, 0.12 * Math.sin(a), 0.25 * Math.sin(a * 0.5), 0.22 * Math.cos(a)], [BONE.NECK, 0.05, 0, 0.1 * Math.cos(a)]];
        break;
      }
      case 'tap': {
        // The torch knocked against the palm (it's been flickering).
        const b = Math.abs(Math.sin(this._fidT * 7));
        p = [[BONE.UPPER_L, 0.55, -0.35, -0.05], [BONE.FORE_L, 1.1 + 0.45 * b, 0, 0], [BONE.HEAD, -0.3, -0.25, 0], [BONE.UPPER_R, 0.45, 0.4, 0.05], [BONE.FORE_R, 1.2, 0, 0]];
        break;
      }
      case 'check':
        // The gun turned over and looked at.
        p = [[BONE.UPPER_R, 0.85, 0.35, 0.1], [BONE.FORE_R, 1.3, 0, 0], [BONE.HAND_R, -0.9, 0.3, 0.5], [BONE.UPPER_L, 0.75, -0.45, 0], [BONE.FORE_L, 1.35, 0, 0], [BONE.HEAD, -0.45, 0.1, 0]];
        break;
      // --- Work ---------------------------------------------------------------------------------
      case 'type':
        p = [
          [BONE.SPINE, -0.32, 0, 0], [BONE.CHEST, -0.08, 0, 0], [BONE.NECK, 0.2, 0, 0], [BONE.HEAD, -0.3, 0.1 * Math.sin(t * 0.7), 0],
          [BONE.UPPER_L, 0.62, 0.22, -0.05], [BONE.FORE_L, 0.7 + 0.07 * Math.sin(t * 13), 0, 0],
          [BONE.UPPER_R, 0.62, -0.22, 0.05], [BONE.FORE_R, 0.7 + 0.07 * Math.sin(t * 11 + 1.3), 0, 0],
        ];
        break;
      case 'examine': {
        // A test tube held up to the light, turned slowly, looked at hard.
        const turn = Math.sin(t * 1.4) * 0.4;
        p = [
          [BONE.UPPER_R, 1.35, 0.35, 0.15], [BONE.FORE_R, 1.25, 0, 0], [BONE.HAND_R, -1.0, turn, 0],
          [BONE.UPPER_L, 0.1, 0, -0.1], [BONE.FORE_L, 0.6, 0, 0],
          [BONE.HEAD, 0.25, -0.15, 0.08], [BONE.NECK, 0.05, 0, 0],
        ];
        break;
      }
      case 'talk': {
        // Talking with their hands.
        const g = Math.sin(t * 3.1);
        const h = Math.sin(t * 2.3 + 1);
        p = [
          [BONE.UPPER_R, 0.35 + 0.1 * g, 0.2, 0.12], [BONE.FORE_R, 1.2 + 0.25 * g, 0, 0], [BONE.HAND_R, -0.3, 0.3 * h, 0],
          [BONE.UPPER_L, 0.3 + 0.08 * h, -0.2, -0.12], [BONE.FORE_L, 1.1 + 0.2 * h, 0, 0],
          [BONE.HEAD, 0.05 + 0.05 * Math.sin(t * 1.7), 0.08 * g, 0.05 * h],
        ];
        break;
      }
      case 'desk':
        // Sitting at a desk, typing.
        hipY = 0.53;
        hipZ = 0.18;
        p = [
          [BONE.THIGH_L, 1.45, 0, 0.06], [BONE.THIGH_R, 1.45, 0, -0.06], [BONE.SHIN_L, -1.45, 0, 0], [BONE.SHIN_R, -1.4, 0, 0],
          [BONE.FOOT_L, 0, 0, 0], [BONE.FOOT_R, 0, 0, 0],
          [BONE.SPINE, -0.18, 0, 0], [BONE.HEAD, -0.2, 0.1 * Math.sin(t * 0.5), 0],
          [BONE.UPPER_L, 0.62, 0.22, -0.05], [BONE.FORE_L, 0.75 + 0.07 * Math.sin(t * 12), 0, 0],
          [BONE.UPPER_R, 0.62, -0.22, 0.05], [BONE.FORE_R, 0.75 + 0.07 * Math.sin(t * 10 + 1.3), 0, 0],
        ];
        break;
      case 'fold':
        // Arms folded.
        p = [[BONE.UPPER_L, 0.45, -0.7, -0.1], [BONE.FORE_L, 1.9, 0, 0], [BONE.UPPER_R, 0.45, 0.7, 0.1], [BONE.FORE_R, 1.9, 0, 0], [BONE.HEAD, 0.05, 0, 0.06 * side]];
        break;
      case 'pockets':
        // Hands in the coat's pockets.
        p = [[BONE.UPPER_L, -0.1, 0, -0.16], [BONE.FORE_L, 0.5, 0, 0], [BONE.UPPER_R, -0.1, 0, 0.16], [BONE.FORE_R, 0.5, 0, 0], [BONE.SPINE, -0.03, 0, 0]];
        break;
      case 'drink':
      case 'radio': {
        // Talking in bursts: the hand up to the side of the hood, then down again.
        const up = (t % 7) < 4.2 ? 1 : 0.15;
        p = [
          [BONE.UPPER_R, 0.35 * up, 0, 0.95 * up + 0.1], [BONE.FORE_R, 2.35 * up + 0.3, 0, 0], [BONE.HAND_R, 0.2, 0, 0],
          [BONE.HEAD, 0.05, 0.1, -0.22 * up], [BONE.NECK, 0.05, 0, -0.08 * up],
        ];
        break;
      }
      case 'point': {
        // Pointing out something on the map, then standing back to look at it.
        const on = (t % 8) < 4.5 ? 1 : 0;
        p = [
          [BONE.UPPER_R, 0.2 + 1.55 * on + 0.08 * Math.sin(t * 2.1) * on, -0.12 * on, 0.1], [BONE.FORE_R, 0.35 - 0.2 * on, 0, 0],
          [BONE.UPPER_L, 0.1, 0, -0.45], [BONE.FORE_L, 1.5, 0, 0],
          [BONE.HEAD, 0.14, 0.12 * Math.sin(t * 0.8), 0], [BONE.SPINE, 0.04, 0, 0],
        ];
        break;
      }
      case 'reach': {
        const a = Math.sin(t * 1.6);
        p = [
          [BONE.UPPER_L, 2.25 + 0.2 * a, 0.1, -0.1], [BONE.FORE_L, 0.35 - 0.2 * a, 0, 0],
          [BONE.UPPER_R, 2.25 - 0.2 * a, -0.1, 0.1], [BONE.FORE_R, 0.35 + 0.2 * a, 0, 0],
          [BONE.HEAD, 0.38, 0, 0], [BONE.SPINE, 0.06, 0, 0],
        ];
        break;
      }
      case 'repair':
      case 'inspect': {
        // Down on one knee: right foot planted in front, left knee on the floor.
        hipY = 0.56;
        const work = action === 'repair' ? Math.max(0, Math.sin(t * 6)) * 0.45 : 0;
        p = [
          [BONE.THIGH_R, 1.5, 0, -0.05], [BONE.SHIN_R, -1.45, 0, 0], [BONE.FOOT_R, 0, 0, 0],
          [BONE.THIGH_L, -0.05, 0, 0.06], [BONE.SHIN_L, -1.52, 0, 0], [BONE.FOOT_L, 1.2, 0, 0],
          [BONE.SPINE, -0.32, 0, 0], [BONE.CHEST, -0.1, 0, 0], [BONE.HEAD, -0.35, 0.15 * Math.sin(t * 0.9), 0],
          [BONE.UPPER_L, 0.95, 0.1, -0.08], [BONE.FORE_L, action === 'inspect' ? 0.25 : 0.4, 0, 0],
          [BONE.UPPER_R, 0.95, -0.1, 0.08], [BONE.FORE_R, 0.35 + work, 0, 0],
        ];
        break;
      }
      case 'hide':
        // Down low and dead still, arms in, watching it (a Strider hears, it doesn't see).
        hipY = 0.5;
        p = [
          [BONE.THIGH_R, 1.6, 0, -0.1], [BONE.SHIN_R, -1.6, 0, 0], [BONE.FOOT_R, 0, 0, 0],
          [BONE.THIGH_L, 0.05, 0, 0.1], [BONE.SHIN_L, -1.6, 0, 0], [BONE.FOOT_L, 1.2, 0, 0],
          [BONE.SPINE, -0.45, 0, 0], [BONE.CHEST, -0.12, 0, 0], [BONE.NECK, 0.25, 0, 0], [BONE.HEAD, 0.3, 0, 0],
          [BONE.UPPER_L, 0.5, 0.35, -0.12], [BONE.FORE_L, 1.9, 0, 0],
          [BONE.UPPER_R, 0.5, -0.35, 0.12], [BONE.FORE_R, 1.9, 0, 0],
        ];
        break;
      case 'cower': {
        // Scared (a gun on them): knees bent, hunched, both hands up over the visor, shaking.
        // (Tweak: hipY is how low they crouch; UPPER x raises the arms, FORE x bends the elbows.)
        const shake = Math.sin(t * 23) * 0.04 + Math.sin(t * 37) * 0.02;
        hipY = HIP_Y - 0.3;
        p = [
          [BONE.THIGH_L, 0.95, 0, 0.12], [BONE.THIGH_R, 0.95, 0, -0.12], [BONE.SHIN_L, -1.35, 0, 0], [BONE.SHIN_R, -1.35, 0, 0],
          [BONE.FOOT_L, 0.4, 0, 0], [BONE.FOOT_R, 0.4, 0, 0],
          [BONE.SPINE, -0.42 + shake * 0.5, 0, 0], [BONE.CHEST, -0.15, 0, 0], [BONE.NECK, 0.2, 0, 0], [BONE.HEAD, 0.35, 0, 0],
          [BONE.UPPER_L, 1.55 + shake, -0.45, -0.1], [BONE.FORE_L, 1.85, 0, 0], [BONE.HAND_L, -0.4, 0, 0],
          [BONE.UPPER_R, 1.55 - shake, 0.45, 0.1], [BONE.FORE_R, 1.85, 0, 0], [BONE.HAND_R, -0.4, 0, 0],
        ];
        break;
      }
      case 'sit':
        hipY = 0.53;
        hipZ = 0.18;
        p = [
          [BONE.THIGH_L, 1.45, 0, 0.08], [BONE.THIGH_R, 1.45, 0, -0.08], [BONE.SHIN_L, -1.4, 0, 0], [BONE.SHIN_R, -1.35, 0, 0],
          [BONE.FOOT_L, 0, 0, 0], [BONE.FOOT_R, 0, 0, 0],
          [BONE.SPINE, -0.12, 0, 0], [BONE.CHEST, -0.05, 0, 0], [BONE.HEAD, -0.12, 0.5 * Math.sin(t * 0.25), 0],
          [BONE.UPPER_L, 0.5, 0, -0.08], [BONE.FORE_L, 0.95, 0, 0], [BONE.UPPER_R, 0.5, 0, 0.08], [BONE.FORE_R, 0.95, 0, 0],
        ];
        break;
      default:
        return;
    }
    const hips = B[BONE.HIPS];
    hips.position.y += (hipY - hips.position.y) * w;
    hips.position.z = hipZ * w;
    for (const [i, x, y, z] of p) {
      const r = B[i].rotation;
      r.x += (x - r.x) * w;
      r.y += (y - r.y) * w;
      r.z += (z - r.z) * w;
    }
  }

  /** Dragging a body by the ankles: stooped, both arms straight down and back, gripping. */
  _haulPose() {
    const B = this.bones;
    B[BONE.SPINE].rotation.x -= 0.55;
    B[BONE.CHEST].rotation.x -= 0.15;
    B[BONE.NECK].rotation.x += 0.35;
    B[BONE.HEAD].rotation.x += 0.3;
    B[BONE.UPPER_L].rotation.set(0.3, 0.1, -0.12);
    B[BONE.FORE_L].rotation.set(0.15, 0, 0);
    B[BONE.UPPER_R].rotation.set(0.3, -0.1, 0.12);
    B[BONE.FORE_R].rotation.set(0.15, 0, 0);
  }

  /** Both arms round a crate held against the chest. */
  _carryPose() {
    const B = this.bones;
    B[BONE.UPPER_L].rotation.set(0.5, 0.28, -0.05);
    B[BONE.FORE_L].rotation.set(1.05, 0, 0);
    B[BONE.UPPER_R].rotation.set(0.5, -0.28, 0.05);
    B[BONE.FORE_R].rotation.set(1.05, 0, 0);
  }

  /** @param {HazmatPose} st @param {number} dt */
  _pose(st, dt) {
    const B = this.bones;
    const P = this.persona;
    const p = this.phase * TAU;
    const s = Math.sin(p);
    const c = Math.cos(p);
    const run = this.run;
    const melee = !this.gun;
    const rd = this.ready * (1 - run) * (melee ? 1 : 0);
    const aimW = this.aim * (1 - run * 0.6);
    const rl = this.reload;
    const amp = Math.min(1, this._vsp / 1.3);
    // (Stepping round on the spot moves the legs, not the arms.)
    const ampL = Math.max(amp, this._turn * 0.5);
    const aT = (0.4 + 0.42 * run) * ampL;
    const kS = (0.5 + 0.9 * run) * ampL;
    // A blow: how hard it has just hit (0..1), dying away in about half a second.
    const hitK = this._flinch > 0 ? Math.exp(-this._flinchT * 7) : 0;
    // Stepping into a swing: back a touch in the wind-up, the front foot forward and the weight
    // over it at the strike, then recovering. (−0.25 .. 1)
    let lunge = 0;
    if (melee && st.swing >= 0) {
      const u = st.swing;
      lunge = u < 0.5 ? -0.25 * sstep(u / 0.5) : u < 0.64 ? -0.25 + 1.25 * Math.pow((u - 0.5) / 0.14, 1.6) : 1 - sstep((u - 0.64) / 0.36);
    }
    // Leaning into speeding up and slowing down, and into a turn.
    const accLean = Math.max(-0.1, Math.min(0.1, this._accel * 0.022)) * (1 - rd);
    const bank = Math.max(-0.14, Math.min(0.14, this._yawRate * this._vsp * 0.045));
    const t = this.time;
    const breathe = Math.sin(t * P.breathRate) * 0.018 * P.breathAmp;
    const sway = Math.sin(t * P.swayRate) * 0.02 * P.sway * (1 - amp);
    // Legs (a crouch when squared up to fight; a slighter one behind a gun).
    const crouch = 0.28 * rd + 0.12 * aimW;
    B[BONE.THIGH_L].rotation.set(aT * s + crouch + 0.55 * lunge, 0, 0.03 + P.width + 0.05 * rd);
    B[BONE.THIGH_R].rotation.set(-aT * s + crouch * 0.6 - 0.3 * lunge, 0, -0.03 - P.width - 0.05 * rd);
    B[BONE.SHIN_L].rotation.x = -(0.06 + Math.max(0, c) * kS * (1 - P.limp) + crouch * 1.6 + 0.35 * Math.max(0, lunge));
    B[BONE.SHIN_R].rotation.x = -(0.06 + Math.max(0, -c) * kS * (1 + P.limp * 0.5) + crouch * 1.1 + 0.25 * Math.max(0, lunge));
    B[BONE.FOOT_L].rotation.x = -(B[BONE.THIGH_L].rotation.x + B[BONE.SHIN_L].rotation.x) * 0.75;
    B[BONE.FOOT_R].rotation.x = -(B[BONE.THIGH_R].rotation.x + B[BONE.SHIN_R].rotation.x) * 0.75;
    // Hips and back: bob, twist with the stride, lean into a run; standing, a slow sway.
    const hips = B[BONE.HIPS];
    hips.position.z = -0.13 * lunge - 0.03 * hitK;
    hips.position.y = HIP_Y - (Math.abs(s) * 0.028 - Math.abs(c) * 0.012) * ampL * P.bounce - run * 0.05 - rd * 0.07 - aimW * 0.03 - 0.05 * Math.max(0, lunge) - 0.03 * hitK;
    hips.rotation.set(0, s * 0.08 * ampL, s * 0.03 * ampL + sway - bank * 0.6);
    const look = Math.max(-1.3, Math.min(1.3, this.look));
    const pitch = this.lookPitch;
    let twist = 0;
    let lean = 0;
    const swingA = 0.1 - 0.3 * s * amp * (1 - run) - 0.75 * s * run;
    const swingB = 0.1 + 0.3 * s * amp * (1 - run) + 0.75 * s * run;
    // Right arm: what's in the right hand.
    let uX;
    let uY = 0;
    let uZ = 0.12 + 0.08 * run;
    let fX;
    let hX;
    let hY = 0;
    let hZ = 0;
    if (melee) {
      const carryX = swingA * P.arm;
      const carryF = 0.28 + 0.12 * amp + 1.15 * run;
      const readyU = 0.55;
      const readyF = 2.15;
      const readyH = 0.25;
      uX = carryX + (readyU - carryX) * rd;
      fX = carryF + (readyF - carryF) * rd;
      hX = 0.05 + (readyH - 0.05) * rd;
      if (st.swing >= 0) {
        const W = [2.55, 1.3, 0.3];
        const S = [1.0, 0.1, 0.12];
        const R = [readyU, readyF, readyH];
        const u = st.swing;
        let a;
        let b;
        let e;
        if (u < 0.5) {
          a = R; b = W; e = sstep(u / 0.5);
          twist = 0.35 * e;
        } else if (u < 0.64) {
          a = W; b = S; e = Math.pow((u - 0.5) / 0.14, 1.6);
          twist = 0.35 - 0.6 * e;
          lean = 0.25 * e;
        } else {
          a = S; b = R; e = sstep((u - 0.64) / 0.36);
          twist = -0.25 * (1 - e);
          lean = 0.25 * (1 - e);
        }
        uX = a[0] + (b[0] - a[0]) * e;
        fX = a[1] + (b[1] - a[1]) * e;
        hX = a[2] + (b[2] - a[2]) * e;
      }
    } else {
      // Guns (set below): the recoil rocks them back a little.
      lean = this.fire > 0 ? -0.03 : 0;
      uX = 0;
      fX = 0;
      hX = 0;
    }
    const bodyTurn = look * 0.5 + twist;
    const aim = look - bodyTurn;
    // A blow snaps the back and head round and back, arms flung; the rest of the reaction (doubling
    // over) is the 'rest' pose it's blended into.
    const hitSide = this._fidSide;
    B[BONE.SPINE].rotation.set(-(0.04 + P.slouch + 0.26 * run + 0.1 * rd + 0.06 * aimW + lean + accLean) + breathe * 0.5 + 0.45 * hitK, look * 0.28 + twist * 0.6 - s * 0.05 * amp + 0.25 * hitSide * hitK, sway * 0.5 - bank * 0.8 + 0.12 * hitSide * hitK);
    B[BONE.CHEST].rotation.set(-0.02 * run + breathe + 0.2 * hitK, look * 0.22 + twist * 0.4 + s * 0.04 * amp, -bank * 0.5);
    this._tiltTimer -= dt;
    if (this._tiltTimer <= 0) {
      this._tiltTimer = this.rng.range(1.5, 5);
      this._tilt = this.rng.chance(0.4) ? this.rng.range(-0.18, 0.18) : 0;
    }
    B[BONE.NECK].rotation.set(0.06 * run + 0.1 * rd + lean * 0.5 + P.slouch * 0.6, look * 0.2 - twist * 0.5, 0);
    B[BONE.HEAD].rotation.set(pitch * 0.7 + 0.08 * run - P.slouch * 0.4 + 0.5 * hitK, look * 0.3 - twist * 0.5 + 0.3 * hitSide * hitK, (this._tilt + P.headTilt) * (1 - run) + bank * 0.7);
    const kick = this.fire > 0 ? 1 : 0;
    // Left arm: the torch (unless the rifle's light does its job).
    let lX;
    let lY;
    let lZ = -0.1 - 0.08 * run;
    let lF;
    let lH = 0.04;
    if (this.handTorch) {
      // Held out, aimed where they look (it pumps up and down in a run).
      const tu = 0.42 + P.torchH + 0.35 * s * run + 0.03 * Math.sin(p * 2) * amp;
      lX = tu;
      lY = aim * 0.9;
      lF = 0.98 - tu + 0.42 + P.torchH + pitch * 0.9 + 0.25 * run * c;
    } else {
      lX = swingB * P.arm;
      lY = 0;
      lF = 0.3 + 0.1 * amp + 1.1 * run;
      lZ = -0.12 - 0.08 * run;
    }
    if (this.gun === 'pistol') {
      // Low ready walking; arm out at them when aiming, the torch hand under the gun hand.
      const cu = swingA * P.arm * 0.6;
      uX = cu + (1.48 + pitch * 0.9 - cu) * aimW;
      uY = (aim * 0.9 + 0.15) * aimW;
      uZ = (0.12 + 0.08 * run) * (1 - aimW) + 0.04 * aimW;
      fX = 0.42 + 0.12 * amp + 1.1 * run;
      fX += (0.06 - 0.25 * kick - fX) * aimW;
      hX = 0.35 + (-0.04 - 0.35 * kick - 0.35) * aimW;
      if (this.handTorch) {
        lX += (1.32 + pitch * 0.9 - lX) * aimW;
        lY += (aim * 0.9 - 0.5 - lY) * aimW;
        lF += (0.28 - lF) * aimW;
      }
      // Reloading: gun in front of the chest, the other hand at it.
      uX += (0.85 - uX) * rl;
      uY += (0.35 - uY) * rl;
      fX += (1.25 - fX) * rl;
      hX += (-0.5 - hX) * rl;
      lX += (0.8 - lX) * rl;
      lY += (-0.55 - lY) * rl;
      lF += (1.45 - lF) * rl;
    } else if (this.gun === 'rifle') {
      // Low ready (muzzle and light down in front) walking; shouldered when aiming.
      const sw = s * amp * 0.06 * P.arm;
      uX = 0.32 + sw + (1.28 + pitch * 0.9 - 0.32 - sw) * aimW;
      uY = (0.35 + aim * 0.5) * (1 - aimW) + (aim * 0.9 + 0.25) * aimW;
      uZ = 0.25 * (1 - aimW) + 0.42 * aimW;
      fX = 1.2 + 0.1 * run + (0.5 - 1.2 - 0.1 * run) * aimW;
      hX = -0.7 + (-0.2 - 0.2 * kick + 0.7) * aimW;
      hZ = -0.35 * (1 - aimW) + 0.1 * aimW;
      lX = 0.62 + pitch * 0.3 + (1.42 + pitch * 0.9 - 0.62 - pitch * 0.3) * aimW;
      lY = (-0.25 + aim * 0.5) * (1 - aimW) + (aim * 0.9 - 0.5) * aimW;
      lZ = -0.05;
      lF = 0.95 + (0.2 - 0.95) * aimW;
      lH = 0;
      uX += (0.8 - uX) * rl;
      uY += (0.3 - uY) * rl;
      fX += (1.3 - fX) * rl;
      hX += (-0.6 - hX) * rl;
      lX += (0.7 - lX) * rl;
      lY += (-0.6 - lY) * rl;
      lF += (1.5 - lF) * rl;
    } else if (!this.weaponItem) {
      // Nothing in their hands: they just swing.
      uX = swingA * P.arm;
      fX = 0.3 + 0.1 * amp + 1.1 * run;
      hX = 0.05;
    }
    if (melee && this.weaponItem) uY = look * 0.2 * rd;
    // Arms flung out by a blow.
    uZ += 0.6 * hitK;
    lZ -= 0.6 * hitK;
    uX -= 0.35 * hitK;
    lX -= 0.35 * hitK;
    B[BONE.UPPER_R].rotation.set(uX, uY, uZ);
    B[BONE.FORE_R].rotation.set(fX, 0, 0);
    B[BONE.HAND_R].rotation.set(hX, hY, hZ);
    B[BONE.UPPER_L].rotation.set(lX, lY, lZ);
    B[BONE.FORE_L].rotation.set(lF, 0, 0);
    B[BONE.HAND_L].rotation.set(lH, 0, 0);
  }

  /**
   * Death: the body goes limp and down under its own weight (a ragdoll), shoved the way they died
   * (st.deathStyle): back, back with a twist, thrown off their feet, forward, the knees buckling
   * first, over to one side, or crumpling where there's no room. It hits the floor, the walls stop
   * it, and the arms and legs fall where they fall.
   * @param {number} dt @param {HazmatPose} st @param {boolean} animate
   */
  _dead(dt, st, animate) {
    this.root.rotation.set(0, st.yaw, 0);
    // (A body that died again without being seen alive in between starts over.)
    if (!this._rag || st.deathT + 0.5 < this._rag.t) this._startRag(st);
    const rag = this._rag;
    const was = rag.asleep;
    rag.update(dt, st.y, this.blocked);
    if (!rag.landed && (rag.p[RP.CHEST * 3 + 1] < st.y + 0.3 || rag.t > 1.6)) {
      rag.landed = true;
      this._landed = true;
      rag.chest(_p);
      if (this.onFall) this.onFall(_p.x, st.y, _p.z);
    }
    // Posed while it moves and on screen, once more as it comes to rest, and again if the body's
    // place was moved to where it ended up (or the world shifted under it).
    if ((animate && !was) || (rag.asleep && !was) || (rag.asleep && (rag.rx !== st.x || rag.rz !== st.z))) rag.pose(this.bones, this.root, st.deathSide || 1);
    this._settled = rag.asleep;
  }

  /** @param {HazmatPose} st */
  _startRag(st) {
    this.root.updateMatrixWorld(true);
    const rag = (this._rag = new Ragdoll(this.bones, new Set(this._severed.keys())));
    const r = this.rng;
    const F = st.deathForce || 1;
    const style = st.deathStyle || (st.deathDir > 0 ? 'back' : st.deathDir < 0 ? 'front' : 'slump');
    const side = st.deathSide || 1;
    // Away from what did it (they face it), and to their side.
    const ux = Math.sin(st.yaw);
    const uz = Math.cos(st.yaw);
    const lx = -uz * side;
    const lz = ux * side;
    const upper = [RP.CHEST, RP.NECK, RP.SH_L, RP.SH_R, RP.HEAD, RP.EL_L, RP.EL_R, RP.WR_L, RP.WR_R];
    const lower = [RP.PELVIS, RP.HIP_L, RP.HIP_R, RP.KN_L, RP.KN_R, RP.AN_L, RP.AN_R];
    /** Shove a set of points along (x, z) at speed v, with lift, plus a little each of their own. */
    const shove = (pts, x, z, v, lift = 0) => {
      for (const i of pts) rag.push(i, x * v + r.range(-0.4, 0.4), lift + r.range(-0.2, 0.3), z * v + r.range(-0.4, 0.4));
    };
    const knees = (v) => shove([RP.KN_L, RP.KN_R], -ux, -uz, v, -0.5);
    switch (style) {
      case 'thrown':
        shove(upper, ux, uz, r.range(3.2, 4.6) * F, r.range(1.8, 2.8));
        shove(lower, ux, uz, r.range(2.2, 3.0) * F, r.range(1.6, 2.4));
        break;
      case 'spin':
        shove(upper, ux, uz, r.range(1.6, 2.4) * F);
        rag.push(RP.SH_L, lx * 2.6 + ux * 2, 0, lz * 2.6 + uz * 2);
        rag.push(RP.SH_R, -lx * 2.6 + ux * 2, 0, -lz * 2.6 + uz * 2);
        knees(0.8);
        break;
      case 'back':
        shove(upper, ux, uz, r.range(1.8, 3.0) * F);
        knees(r.range(0.6, 1.4));
        break;
      case 'front':
        shove(upper, -ux, -uz, r.range(1.4, 2.3) * F);
        knees(1.0);
        break;
      case 'knees':
        knees(r.range(1.6, 2.2));
        shove([RP.PELVIS, RP.HIP_L, RP.HIP_R], -ux, -uz, 0.4, -1.2);
        shove(upper, -ux, -uz, 0.5 * F);
        break;
      case 'side':
        shove(upper, lx, lz, r.range(1.6, 2.4) * F);
        knees(0.7);
        break;
      default:
        // Crumples straight down.
        knees(r.range(1.0, 1.6));
        shove(upper, ux, uz, 0.4 * F, -0.4);
    }
    // Arms fly loose.
    for (const i of [RP.WR_L, RP.WR_R]) rag.push(i, r.range(-2, 2) + ux * 1.5 * F, r.range(0, 2.5), r.range(-2, 2) + uz * 1.5 * F);
  }

  /**
   * Where the light is and where it points (scene-local): the torch, or the rifle's. Uses the
   * posed hand (or wherever it fell) when it can; otherwise a guess from the body.
   * @param {boolean} posed
   * @param {HazmatPose} st
   * @param {THREE.Vector3} pos @param {THREE.Vector3} dir
   */
  torch(posed, st, pos, dir) {
    const it = this.handTorch ? this.torchItem : this.weaponItem;
    const L = this.handTorch ? LENS : RIFLE_LENS;
    const loose = !!it && !!this.dropParent && it.parent === this.dropParent;
    if (it && (posed || loose)) {
      it.updateWorldMatrix(true, false);
      pos.set(L.x, L.y, L.z).applyMatrix4(it.matrixWorld);
      dir.set(0, -1, 0).transformDirection(it.matrixWorld);
      return;
    }
    const yaw = st.yaw + (st.dead ? 0 : st.look);
    _v.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    if (st.dead) {
      pos.set(st.x - _v.z * 0.5, st.y + 0.08, st.z + _v.x * 0.5);
      dir.copy(_v);
      return;
    }
    pos.set(st.x + _v.x * 0.55 - _v.z * 0.28, st.y + 1.1, st.z + _v.z * 0.55 + _v.x * 0.28);
    dir.set(_v.x, -0.12 + st.lookPitch * 0.5, _v.z).normalize();
  }

  /**
   * The muzzle (or the camera's flash) in scene space, for the flash of light.
   * @param {THREE.Vector3} pos @param {THREE.Vector3} dir
   */
  muzzlePoint(pos, dir) {
    const src = this._toolOut && this.tool === 'camera' ? this.toolItem : this.weaponItem;
    if (!src) {
      pos.copy(this.root.position).setY(this.root.position.y + 1.5);
      dir.set(-Math.sin(this.root.rotation.y), 0, -Math.cos(this.root.rotation.y));
      return;
    }
    src.updateWorldMatrix(true, false);
    const at = src === this.toolItem ? [CAMERA_FLASH.x, CAMERA_FLASH.y, CAMERA_FLASH.z] : MUZZLE[this.gun] || [0, -0.3, 0];
    pos.set(at[0], at[1], at[2]).applyMatrix4(src.matrixWorld);
    dir.set(0, -1, 0).transformDirection(src.matrixWorld);
  }
}
