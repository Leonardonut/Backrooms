import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { mulberry32 } from '../core/rng.js';
import { FURN, FURN_TYPES } from './ChunkData.js';
import { chairGeometry, paint } from './Props.js';
import { asyncLogoTexture, drawAsyncLogo } from './textures/AsyncLogo.js';

const F = CONFIG.furniture;
const CHUNK_M = CHUNK_TILES * TILE;
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _sv = new THREE.Vector3();

// Palette (linear RGB; the world shader lights it with the panel light field).
const LAMINATE = [0.42, 0.36, 0.26];
const DARK = [0.05, 0.05, 0.05];
const STEEL = [0.2, 0.2, 0.21];
const CABINET = [0.36, 0.35, 0.31];
const HANDLE = [0.58, 0.57, 0.53];
const CARDBOARD = [0.42, 0.28, 0.13];
const CARDBOARD2 = [0.36, 0.24, 0.11];
const TAPE = [0.52, 0.44, 0.27];
const BEIGE = [0.56, 0.52, 0.42];
const SCREEN = [0.025, 0.03, 0.028];

/**
 * An axis-aligned box, optionally rotated about its own centre, painted one colour.
 * @param {number} w @param {number} h @param {number} d size
 * @param {number} x @param {number} y @param {number} z centre
 * @param {number[]} c colour
 * @param {number} [rx] @param {number} [ry] @param {number} [rz] rotation (radians)
 */
function box(w, h, d, x, y, z, c, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  return paint(g.translate(x, y, z), c);
}

/** @param {number} r0 @param {number} r1 @param {number} h @param {number} x @param {number} y @param {number} z @param {number[]} c */
function cyl(r0, r1, h, x, y, z, c, seg = 10, rx = 0, rz = 0) {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  return paint(g.translate(x, y, z), c);
}

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** A thin rod from (ax, ay, az) to (bx, by, bz). */
function rod(ax, ay, az, bx, by, bz, r, c) {
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  const g = new THREE.CylinderGeometry(r, r, len, 6);
  _q.setFromUnitVectors(_up, _dir.normalize());
  g.applyQuaternion(_q);
  g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
  return paint(g, c);
}

/** @param {THREE.BufferGeometry[]} parts */
function merge(parts) {
  const g = /** @type {THREE.BufferGeometry} */ (mergeGeometries(parts, false));
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

/** A taped cardboard box sitting on y. */
function cardboard(parts, w, h, d, x, y, z, ry = 0, c = CARDBOARD) {
  parts.push(box(w, h, d, x, y + h / 2, z, c, 0, ry));
  parts.push(box(0.06, 0.004, d + 0.004, x, y + h + 0.002, z, TAPE, 0, ry));
}

// ------------------------------------------------------------------------------------------
// Pieces (front faces −Z, back against the wall at +Z, centred on the footprint at y = 0)
// ------------------------------------------------------------------------------------------

/** Office desk: laminate top, a drawer pedestal on the right, a modesty panel. */
function desk() {
  const p = [];
  p.push(box(1.3, 0.035, 0.5, 0, 0.72, 0, LAMINATE));
  p.push(box(0.4, 0.7, 0.46, 0.43, 0.35, 0, LAMINATE));
  for (let i = 0; i < 3; i++) {
    const y = 0.14 + i * 0.22;
    p.push(box(0.36, 0.005, 0.005, 0.43, y + 0.1, -0.232, DARK));
    p.push(box(0.12, 0.018, 0.02, 0.43, y, -0.24, HANDLE));
  }
  p.push(box(0.03, 0.7, 0.46, -0.62, 0.35, 0, LAMINATE));
  p.push(box(0.84, 0.36, 0.02, -0.19, 0.5, 0.22, LAMINATE));
  return merge(p);
}

/** A beige CRT monitor: deep tapered back, dark glass. */
function crt() {
  const p = [];
  p.push(box(0.44, 0.36, 0.12, 0, 0.21, -0.15, BEIGE));
  p.push(box(0.36, 0.3, 0.22, 0, 0.2, 0.02, BEIGE));
  p.push(box(0.26, 0.22, 0.1, 0, 0.19, 0.17, BEIGE));
  p.push(box(0.35, 0.26, 0.01, 0, 0.215, -0.212, SCREEN));
  p.push(box(0.26, 0.03, 0.26, 0, 0.015, -0.02, BEIGE));
  p.push(box(0.03, 0.02, 0.01, 0.17, 0.06, -0.212, [0.2, 0.35, 0.12]));
  return merge(p);
}

/** The glowing face of a CRT that was left on (drawn with animated static). */
function crtScreen() {
  const g = new THREE.PlaneGeometry(0.33, 0.245);
  g.rotateY(Math.PI);
  g.translate(0, 0.215, -0.222);
  return g;
}

/** Four-drawer steel filing cabinet. */
function cabinet() {
  const p = [];
  p.push(box(0.47, 1.32, 0.5, 0, 0.66, 0, CABINET));
  for (let i = 0; i < 4; i++) {
    const y = 0.17 + i * 0.32;
    p.push(box(0.43, 0.006, 0.006, 0, y + 0.15, -0.252, DARK));
    p.push(box(0.14, 0.025, 0.03, 0, y + 0.05, -0.262, HANDLE));
    p.push(box(0.08, 0.035, 0.004, 0, y + 0.1, -0.252, [0.7, 0.68, 0.6]));
  }
  return merge(p);
}

/** The same cabinet, tipped over along the wall. */
function cabinetFallen() {
  const g = cabinet();
  g.rotateZ(-Math.PI / 2);
  g.translate(-0.66, 0.235, 0);
  g.computeBoundingSphere();
  return g;
}

/** Two boxes side by side, one more on top, slightly askew. */
function boxes() {
  const p = [];
  cardboard(p, 0.5, 0.4, 0.46, -0.22, 0, 0);
  cardboard(p, 0.42, 0.34, 0.4, 0.27, 0, 0.02, 0.12, CARDBOARD2);
  cardboard(p, 0.4, 0.3, 0.38, -0.2, 0.4, -0.01, -0.18);
  return merge(p);
}

/** A tall uneven stack. */
function boxesTall() {
  const p = [];
  cardboard(p, 0.56, 0.42, 0.46, 0, 0, 0);
  cardboard(p, 0.5, 0.38, 0.42, 0.02, 0.42, 0, 0.1, CARDBOARD2);
  cardboard(p, 0.46, 0.36, 0.4, -0.03, 0.8, 0.01, -0.14);
  cardboard(p, 0.36, 0.26, 0.32, 0.03, 1.16, 0, 0.3, CARDBOARD2);
  return merge(p);
}

/** One box on its side, spilled; another tipped against it; loose papers. */
function boxesSpilled() {
  const p = [];
  p.push(box(0.5, 0.42, 0.46, -0.3, 0.23, 0, CARDBOARD, 0, 0.2, Math.PI / 2 - 0.05));
  p.push(box(0.44, 0.36, 0.4, 0.28, 0.2, 0.02, CARDBOARD2, 0.1, -0.3, 0.35));
  const rng = mulberry32(0xb0c5);
  for (let i = 0; i < 6; i++) {
    p.push(box(0.21, 0.003, 0.297, -0.05 + rng() * 0.5, 0.004 + i * 0.001, -0.1 + rng() * 0.2, [0.72, 0.7, 0.62], 0, rng() * 3));
  }
  return merge(p);
}

/** Steel shelving with a few boxes left on it. */
function shelf() {
  const p = [];
  for (const x of [-0.48, 0.48]) for (const z of [-0.19, 0.19]) p.push(box(0.03, 1.8, 0.03, x, 0.9, z, STEEL));
  for (const y of [0.1, 0.6, 1.1, 1.6]) p.push(box(1.0, 0.02, 0.42, 0, y, 0, STEEL));
  cardboard(p, 0.36, 0.26, 0.34, -0.25, 0.11, 0, 0.05);
  cardboard(p, 0.3, 0.22, 0.3, 0.2, 0.61, 0.02, -0.1, CARDBOARD2);
  cardboard(p, 0.34, 0.2, 0.32, -0.18, 1.11, 0, 0.2);
  p.push(box(0.14, 0.24, 0.2, 0.3, 1.23, 0.02, [0.12, 0.16, 0.2]));
  return merge(p);
}

/** Five stacking chairs, nested. */
function chairStack() {
  const p = [];
  const seat = [0.1, 0.13, 0.2];
  const rim = [0.16, 0.2, 0.3];
  for (let i = 0; i < 5; i++) {
    // Each chair nests a little higher and further back than the one below.
    const y = 0.45 + i * 0.07;
    const z = i * 0.018;
    p.push(box(0.44, 0.03, 0.42, 0, y, z, seat));
    p.push(box(0.45, 0.008, 0.43, 0, y + 0.018, z, rim));
    p.push(box(0.42, 0.3, 0.025, 0, y + 0.22, 0.2 + z, seat, -0.15));
    p.push(box(0.43, 0.012, 0.03, 0, y + 0.37, 0.22 + z, rim, -0.15));
  }
  for (const x of [-0.2, 0.2]) {
    for (const z of [-0.18, 0.18]) p.push(box(0.022, 0.46, 0.022, x, 0.23, z, [0.45, 0.45, 0.44], z * 0.25, 0, -x * 0.25));
  }
  return merge(p);
}

/** An office chair knocked over on its side. */
function chairFallen() {
  const g = chairGeometry();
  g.rotateZ(Math.PI / 2 - 0.08);
  g.computeBoundingBox();
  const bb = /** @type {THREE.Box3} */ (g.boundingBox);
  g.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, 0);
  g.computeBoundingSphere();
  return g;
}

/** A water cooler, bottle half empty. */
function cooler() {
  const p = [];
  p.push(box(0.32, 0.95, 0.32, 0, 0.475, 0, [0.6, 0.58, 0.53]));
  p.push(box(0.2, 0.04, 0.08, 0, 0.72, -0.19, [0.55, 0.53, 0.48]));
  p.push(box(0.03, 0.05, 0.03, -0.05, 0.68, -0.21, [0.6, 0.1, 0.08]));
  p.push(box(0.03, 0.05, 0.03, 0.05, 0.68, -0.21, [0.1, 0.2, 0.6]));
  p.push(cyl(0.135, 0.135, 0.34, 0, 1.13, 0, [0.16, 0.3, 0.52], 14));
  p.push(cyl(0.05, 0.12, 0.08, 0, 0.99, 0, [0.16, 0.3, 0.52], 14));
  p.push(cyl(0.12, 0.13, 0.04, 0, 1.32, 0, [0.16, 0.3, 0.52], 14));
  return merge(p);
}

/** A yellow wet-floor A-frame. */
function wetSign() {
  const p = [];
  const Y = [0.85, 0.6, 0.02];
  for (const s of [-1, 1]) {
    p.push(box(0.3, 0.62, 0.012, 0, 0.31, s * 0.07, Y, s * 0.23));
    p.push(box(0.2, 0.05, 0.004, 0, 0.36, s * 0.078, DARK, s * 0.23));
    p.push(box(0.08, 0.08, 0.004, 0, 0.46, s * 0.1, DARK, s * 0.23, 0, Math.PI / 4));
  }
  return merge(p);
}

/** A traffic cone. */
function cone() {
  const p = [];
  p.push(box(0.34, 0.03, 0.34, 0, 0.015, 0, [0.04, 0.04, 0.04]));
  p.push(cyl(0.025, 0.14, 0.5, 0, 0.28, 0, [0.85, 0.2, 0.02], 14));
  p.push(cyl(0.075, 0.093, 0.07, 0, 0.3, 0, [0.8, 0.8, 0.76], 14));
  return merge(p);
}

/** A stained mattress stood on end, its top leaning back against the wall. */
function mattress() {
  // Built upright around its own centre, then tilted back (+Z is the wall).
  const p = [];
  const fabric = [0.3, 0.27, 0.19];
  p.push(box(1.36, 1.92, 0.2, 0, 0, 0, fabric));
  // Quilting lines and piping on the face that shows (z = −0.1).
  for (let i = 1; i < 6; i++) p.push(box(1.3, 0.008, 0.004, 0, -0.96 + i * 0.32, -0.102, [0.22, 0.2, 0.14]));
  for (const x of [-0.68, 0.68]) p.push(box(0.012, 1.92, 0.204, x, 0, 0, [0.23, 0.21, 0.15]));
  // Stains: rough brown blots (a few turned squares make a ragged round), one big and old.
  const rng = mulberry32(0x3a77);
  for (let i = 0; i < 6; i++) {
    const r = i === 0 ? 0.28 : 0.06 + rng() * 0.12;
    const x = (rng() - 0.5) * 0.9;
    const y = (rng() - 0.5) * 1.3;
    for (let k = 0; k < 3; k++) {
      const s = r * (0.8 + rng() * 0.4);
      p.push(box(s, s * (0.7 + rng() * 0.5), 0.003, x + (rng() - 0.5) * r * 0.4, y + (rng() - 0.5) * r * 0.4, -0.102 - k * 0.001, [0.2, 0.14, 0.06], 0, 0, rng() * Math.PI));
    }
  }
  const g = merge(p);
  g.rotateX(0.14);
  g.translate(0, 0.965, 0);
  g.computeBoundingSphere();
  return g;
}

/** A folding table. */
function table() {
  const p = [];
  p.push(box(1.5, 0.04, 0.5, 0, 0.71, 0, [0.52, 0.5, 0.45]));
  for (const x of [-0.62, 0.62]) {
    for (const s of [-1, 1]) p.push(box(0.025, 0.72, 0.025, x, 0.35, s * 0.15, STEEL, s * 0.35));
    p.push(box(0.025, 0.025, 0.4, x, 0.15, 0, STEEL));
  }
  return merge(p);
}

/** A tripod with a camcorder on it, pointed at nothing, its record light on. */
function tripod() {
  const p = [];
  // Three legs from the head down to feet splayed on the floor.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    p.push(rod(0, 1.24, 0, Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32, 0.013, [0.04, 0.04, 0.04]));
  }
  p.push(cyl(0.018, 0.018, 0.3, 0, 1.35, 0, [0.04, 0.04, 0.04], 6));
  p.push(box(0.1, 0.12, 0.26, 0, 1.56, 0, [0.06, 0.06, 0.07]));
  p.push(cyl(0.035, 0.04, 0.08, 0, 1.56, -0.16, [0.02, 0.02, 0.02], 12, Math.PI / 2));
  p.push(box(0.04, 0.05, 0.1, -0.06, 1.6, 0.02, [0.06, 0.06, 0.07]));
  p.push(box(0.015, 0.015, 0.01, 0.03, 1.605, -0.131, [0.95, 0.04, 0.03]));
  return merge(p);
}

/** A worn two-seat sofa. */
function couch() {
  const p = [];
  const fab = [0.19, 0.16, 0.09];
  const dark = [0.14, 0.12, 0.07];
  p.push(box(1.6, 0.34, 0.5, 0, 0.19, 0, dark));
  for (const x of [-0.36, 0.36]) p.push(box(0.7, 0.1, 0.38, x, 0.41, -0.04, fab));
  p.push(box(1.6, 0.44, 0.14, 0, 0.6, 0.18, fab, 0.12));
  for (const x of [-0.74, 0.74]) p.push(box(0.12, 0.26, 0.5, x, 0.49, 0, dark));
  for (const x of [-0.7, 0.7]) for (const z of [-0.2, 0.2]) p.push(box(0.05, 0.03, 0.05, x, 0.015, z, DARK));
  return merge(p);
}

/** Loose pages on the floor. */
function papers() {
  const p = [];
  const rng = mulberry32(0x9a9e);
  for (let i = 0; i < 7; i++) {
    const c = 0.66 + rng() * 0.1;
    p.push(box(0.21, 0.002, 0.297, (rng() - 0.5) * 0.55, 0.002 + i * 0.0008, (rng() - 0.5) * 0.35, [c, c * 0.97, c * 0.88], 0, rng() * Math.PI));
  }
  return merge(p);
}

// ------------------------------------------------------------------------------------------
// Domestic furniture: warm orange-brown wood and tired upholstery, like a house cleared out
// into the wrong building.
// ------------------------------------------------------------------------------------------

const WOOD = [0.34, 0.15, 0.06];
const WOOD_LIGHT = [0.45, 0.24, 0.1];
const WOOD_DARK = [0.15, 0.075, 0.03];
const BRASS = [0.5, 0.38, 0.15];
const SHADE = [0.74, 0.68, 0.54];

/** Four short tapered legs under a w × d base. */
function stubLegs(p, w, d, h, c) {
  for (const x of [-1, 1]) for (const z of [-1, 1]) p.push(cyl(0.025, 0.018, h, x * (w / 2 - 0.05), h / 2, z * (d / 2 - 0.05), c, 6));
}

/** An upholstered armchair (or, wider, a sofa of `seats` cushions). */
function upholstered(fabric, seats) {
  const p = [];
  const w = seats === 1 ? 0.8 : 0.56 * seats + 0.24;
  const d = seats === 1 ? 0.74 : 0.8;
  const dark = fabric.map((v) => v * 0.8);
  stubLegs(p, w, d, 0.1, WOOD_DARK);
  p.push(box(w, 0.26, d, 0, 0.23, 0, fabric));
  const inner = w - 0.3;
  for (let i = 0; i < seats; i++) {
    const cw = inner / seats;
    const x = -inner / 2 + cw * (i + 0.5);
    p.push(box(cw - 0.01, 0.13, d - 0.2, x, 0.425, -0.06, dark));
    p.push(box(cw - 0.02, 0.36, 0.14, x, 0.66, d / 2 - 0.2, fabric, 0.18));
  }
  p.push(box(w, 0.5, 0.16, 0, 0.62, d / 2 - 0.08, fabric, 0.1));
  for (const s of [-1, 1]) {
    p.push(box(0.15, 0.28, d, s * (w / 2 - 0.075), 0.47, 0, fabric));
    p.push(cyl(0.085, 0.085, d, s * (w / 2 - 0.075), 0.61, 0, fabric, 10, Math.PI / 2));
  }
  return merge(p);
}

/** A ladder-back wooden dining chair. */
function woodChair() {
  const p = [];
  for (const x of [-0.19, 0.19]) {
    p.push(box(0.035, 0.45, 0.035, x, 0.225, -0.18, WOOD));
    p.push(box(0.035, 0.95, 0.035, x, 0.475, 0.19, WOOD, -0.06));
    p.push(box(0.02, 0.02, 0.36, x, 0.15, 0, WOOD));
  }
  p.push(box(0.44, 0.035, 0.42, 0, 0.46, 0, WOOD_LIGHT));
  for (let i = 0; i < 3; i++) p.push(box(0.38, 0.05, 0.02, 0, 0.62 + i * 0.11, 0.2 + i * 0.006, WOOD));
  p.push(box(0.38, 0.02, 0.02, 0, 0.15, -0.18, WOOD));
  return merge(p);
}

/** A tall wooden bar stool with a round seat and a ring of rungs. */
function stool() {
  const p = [];
  p.push(cyl(0.18, 0.17, 0.04, 0, 0.73, 0, WOOD_LIGHT, 16));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    p.push(rod(Math.cos(a) * 0.11, 0.71, Math.sin(a) * 0.11, Math.cos(a) * 0.17, 0, Math.sin(a) * 0.17, 0.018, WOOD));
    const b = a + Math.PI / 2;
    p.push(rod(Math.cos(a) * 0.15, 0.25, Math.sin(a) * 0.15, Math.cos(b) * 0.15, 0.25, Math.sin(b) * 0.15, 0.012, WOOD));
  }
  return merge(p);
}

/** A two-tier console table on turned legs. */
function consoleTable() {
  const p = [];
  p.push(box(1.0, 0.03, 0.36, 0, 0.745, 0, WOOD_DARK));
  p.push(box(0.94, 0.025, 0.3, 0, 0.18, 0, WOOD_DARK));
  for (const x of [-0.46, 0.46]) {
    for (const z of [-0.14, 0.14]) {
      p.push(cyl(0.02, 0.016, 0.73, x, 0.365, z, WOOD_DARK, 8));
      p.push(new THREE.SphereGeometry(0.03, 8, 6).translate(x, 0.47, z));
      p[p.length - 1] = paint(p[p.length - 1], WOOD_DARK);
    }
  }
  return merge(p);
}

/** A plain wooden dining table. */
function diningTable() {
  const p = [];
  p.push(box(1.4, 0.04, 0.8, 0, 0.74, 0, WOOD));
  p.push(box(1.28, 0.08, 0.68, 0, 0.68, 0, WOOD_DARK));
  for (const x of [-0.64, 0.64]) for (const z of [-0.34, 0.34]) p.push(box(0.06, 0.7, 0.06, x, 0.35, z, WOOD));
  return merge(p);
}

/** Drawer faces with knobs across a front at z = −d/2. */
function drawerRows(p, w, d, rows, y0, rowH) {
  for (let r = 0; r < rows.length; r++) {
    const y = y0 + (r + 0.5) * rowH;
    const n = rows[r];
    const dw = (w - 0.08) / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 0.04 + dw * (i + 0.5);
      p.push(box(dw - 0.02, rowH - 0.03, 0.014, x, y, -d / 2 - 0.006, WOOD_LIGHT));
      for (const k of n === 1 ? [-0.22, 0.22] : [0]) p.push(box(0.05, 0.02, 0.02, x + k * w * 0.8, y, -d / 2 - 0.02, BRASS));
    }
  }
}

/** A chest of drawers: two small drawers over two wide ones. */
function dresser() {
  const p = [];
  p.push(box(1.0, 0.8, 0.46, 0, 0.47, 0, WOOD));
  p.push(box(1.04, 0.035, 0.49, 0, 0.9, 0, WOOD_DARK));
  p.push(box(0.98, 0.07, 0.44, 0, 0.035, 0, WOOD_DARK));
  drawerRows(p, 1.0, 0.46, [1, 1, 2], 0.1, 0.26);
  return merge(p);
}

/** A tall chest of five drawers. */
function dresserTall() {
  const p = [];
  p.push(box(0.85, 1.4, 0.48, 0, 0.77, 0, WOOD));
  p.push(box(0.89, 0.035, 0.5, 0, 1.49, 0, WOOD_DARK));
  p.push(box(0.83, 0.07, 0.46, 0, 0.035, 0, WOOD_DARK));
  drawerRows(p, 0.85, 0.48, [1, 1, 1, 1, 2], 0.1, 0.27);
  return merge(p);
}

/** A bedside table: a drawer over an open cubby. */
function nightstand() {
  const p = [];
  p.push(box(0.45, 0.52, 0.4, 0, 0.32, 0, WOOD));
  p.push(box(0.47, 0.025, 0.42, 0, 0.59, 0, WOOD_DARK));
  p.push(box(0.37, 0.24, 0.01, 0, 0.2, -0.198, WOOD_DARK));
  drawerRows(p, 0.45, 0.4, [1], 0.4, 0.17);
  stubLegs(p, 0.45, 0.4, 0.06, WOOD_DARK);
  return merge(p);
}

/** An open wooden bookcase with a few books left, some fallen over. */
function bookcase() {
  const p = [];
  for (const x of [-0.435, 0.435]) p.push(box(0.03, 1.6, 0.32, x, 0.8, 0, WOOD));
  p.push(box(0.9, 0.02, 0.32, 0, 1.59, 0, WOOD));
  p.push(box(0.84, 1.56, 0.012, 0, 0.8, 0.155, WOOD_DARK));
  for (const y of [0.05, 0.42, 0.8, 1.18]) p.push(box(0.84, 0.025, 0.3, 0, y, 0, WOOD));
  const rng = mulberry32(0xb00c);
  const colours = [[0.35, 0.08, 0.06], [0.1, 0.16, 0.26], [0.15, 0.22, 0.1], [0.45, 0.38, 0.22], [0.2, 0.15, 0.12]];
  for (const y of [0.065, 0.815]) {
    let x = -0.4;
    while (x < 0.2) {
      const t = 0.03 + rng() * 0.04;
      const h = 0.2 + rng() * 0.1;
      p.push(box(t, h, 0.2 + rng() * 0.05, x + t / 2, y + h / 2, 0.02, colours[Math.floor(rng() * colours.length)]));
      x += t + 0.004;
    }
    p.push(box(0.2, 0.035, 0.24, 0.3, y + 0.02, 0.02, colours[1], 0, 0.3));
  }
  return merge(p);
}

/** Floor lamp: weighted base, thin stem, a fabric shade (drawn separately when it's on). */
function floorLamp(withShade) {
  const p = [];
  p.push(cyl(0.14, 0.16, 0.035, 0, 0.018, 0, BRASS, 16));
  p.push(cyl(0.013, 0.013, 1.46, 0, 0.76, 0, BRASS, 8));
  p.push(cyl(0.025, 0.025, 0.06, 0, 1.47, 0, BRASS, 8));
  if (withShade) p.push(floorShade(SHADE));
  return merge(p);
}

/** @param {number[]} [c] */
function floorShade(c = SHADE) {
  const g = new THREE.CylinderGeometry(0.14, 0.22, 0.3, 18, 1, true).translate(0, 1.56, 0);
  return c ? paint(g, c) : g;
}

/** Table lamp: a round ceramic base and a pleated shade. */
function tableLamp(withShade) {
  const p = [];
  const g = new THREE.SphereGeometry(0.09, 14, 10);
  g.scale(1, 1.2, 1).translate(0, 0.12, 0);
  p.push(paint(g, [0.5, 0.42, 0.3]));
  p.push(cyl(0.06, 0.07, 0.03, 0, 0.015, 0, BRASS, 12));
  p.push(cyl(0.012, 0.012, 0.18, 0, 0.3, 0, BRASS, 6));
  if (withShade) p.push(tableShade(SHADE));
  return merge(p);
}

/** @param {number[]} [c] */
function tableShade(c = SHADE) {
  const g = new THREE.CylinderGeometry(0.1, 0.16, 0.2, 16, 1, true).translate(0, 0.43, 0);
  return c ? paint(g, c) : g;
}

/** A wooden console television: screen on the left, speaker cloth on the right. */
function tvConsole() {
  const p = [];
  p.push(box(1.0, 0.72, 0.5, 0, 0.47, 0, WOOD));
  p.push(box(1.02, 0.03, 0.52, 0, 0.845, 0, WOOD_DARK));
  stubLegs(p, 1.0, 0.5, 0.11, WOOD_DARK);
  p.push(box(0.54, 0.44, 0.02, -0.18, 0.5, -0.255, [0.12, 0.1, 0.07]));
  p.push(box(0.48, 0.37, 0.012, -0.18, 0.5, -0.262, SCREEN));
  p.push(box(0.3, 0.5, 0.01, 0.3, 0.47, -0.253, [0.16, 0.12, 0.08]));
  for (let i = 0; i < 2; i++) p.push(cyl(0.022, 0.022, 0.03, 0.3, 0.78 - i * 0.07, -0.26, [0.6, 0.55, 0.45], 10, Math.PI / 2));
  return merge(p);
}

/** A slatted wooden crate on a pallet. */
function crate() {
  const p = [];
  const c = [0.42, 0.3, 0.16];
  const dark = [0.3, 0.21, 0.11];
  for (const x of [-0.45, 0, 0.45]) p.push(box(0.09, 0.1, 0.7, x, 0.05, 0, dark));
  for (let i = 0; i < 4; i++) {
    const y = 0.14 + i * 0.1;
    p.push(box(1.0, 0.075, 0.02, 0, y, -0.34, c));
    p.push(box(1.0, 0.075, 0.02, 0, y, 0.34, c));
    p.push(box(0.02, 0.075, 0.66, -0.49, y, 0, c));
    p.push(box(0.02, 0.075, 0.66, 0.49, y, 0, c));
  }
  for (const x of [-0.47, 0.47]) for (const z of [-0.32, 0.32]) p.push(box(0.05, 0.45, 0.05, x, 0.33, z, dark));
  p.push(box(0.96, 0.02, 0.66, 0, 0.11, 0, c));
  return merge(p);
}

/** A panelled wooden door in its frame, standing on its own. */
function door() {
  const p = [];
  for (const x of [-0.5, 0.5]) p.push(box(0.07, 2.1, 0.12, x, 1.05, 0, WOOD_DARK));
  p.push(box(1.07, 0.07, 0.12, 0, 2.085, 0, WOOD_DARK));
  p.push(box(0.92, 2.03, 0.045, 0, 1.02, 0, WOOD_LIGHT));
  for (const y of [0.55, 1.45]) for (const x of [-0.22, 0.22]) p.push(box(0.3, 0.6, 0.012, x, y, -0.028, WOOD));
  p.push(new THREE.SphereGeometry(0.03, 10, 8).translate(0.37, 1.0, -0.05));
  p[p.length - 1] = paint(p[p.length - 1], BRASS);
  return merge(p);
}

/** A weathered telephone pole: crossarms, insulators, a transformer can, tags. */
function pole() {
  const p = [];
  const wood = [0.22, 0.15, 0.08];
  p.push(cyl(0.115, 0.135, 9.0, 0, 4.5, 0, wood, 12));
  for (const [y, w] of [[8.35, 1.9], [7.65, 1.5]]) {
    p.push(box(w, 0.11, 0.11, 0, y, 0, [0.2, 0.14, 0.08]));
    for (const x of [-w / 2 + 0.12, -0.2, 0.2, w / 2 - 0.12]) p.push(cyl(0.04, 0.05, 0.12, x, y + 0.11, 0, [0.62, 0.6, 0.55], 8));
    p.push(rod(-w * 0.35, y - 0.05, 0, 0, y - 0.55, 0, 0.02, [0.3, 0.3, 0.3]));
  }
  p.push(cyl(0.2, 0.2, 0.62, 0, 6.55, 0.33, [0.42, 0.44, 0.44], 14));
  p.push(cyl(0.21, 0.21, 0.04, 0, 6.88, 0.33, [0.35, 0.37, 0.37], 14));
  p.push(box(0.1, 0.3, 0.2, 0, 6.6, 0.14, [0.3, 0.3, 0.3]));
  p.push(box(0.1, 0.06, 0.012, 0.03, 2.4, -0.13, [0.6, 0.6, 0.56]));
  p.push(box(0.14, 0.09, 0.012, -0.02, 2.9, -0.13, [0.55, 0.55, 0.5]));
  return merge(p);
}

/** Missing posters stapled to a pole, in the pole's own frame. */
function polePosters() {
  const parts = [];
  for (const [y, a] of [[1.62, 0], [2.2, 2.2], [1.25, -2.0]]) {
    const g = new THREE.PlaneGeometry(0.3, 0.41);
    g.rotateY(Math.PI);
    g.translate(0, y, -0.137);
    g.rotateY(a);
    parts.push(g);
  }
  const g = /** @type {THREE.BufferGeometry} */ (mergeGeometries(parts, false));
  for (const q of parts) q.dispose();
  return g;
}

/** A single poster: a plane facing −Z (onto a wall). */
function posterPlane() {
  return new THREE.PlaneGeometry(0.32, 0.44).rotateY(Math.PI);
}

/** A black cable snaking across the floor (two shapes). */
function cable(seed) {
  const rng = mulberry32(seed);
  const pts = [];
  let x = -1.8;
  let z = (rng() - 0.5) * 0.6;
  for (let i = 0; i < 9; i++) {
    pts.push(new THREE.Vector3(x, 0.018, z));
    x += 0.45;
    z += (rng() - 0.5) * 0.7;
  }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 70, 0.016, 5, false);
  return merge([paint(g, [0.02, 0.02, 0.02])]);
}

// ------------------------------------------------------------------------------------------
// Other places: hotel, poolrooms, courtyard, dreamscapes
// ------------------------------------------------------------------------------------------

const CREAM = [0.8, 0.76, 0.66];
const DOOR_WOOD = [0.3, 0.16, 0.08];
const IRON = [0.06, 0.07, 0.065];

/** A hotel room door in its frame: dark wood, a number plate, a card lock with a red light. */
function hotelDoor() {
  const p = [];
  for (const x of [-0.5, 0.5]) p.push(box(0.08, 2.18, 0.08, x, 1.09, 0, CREAM));
  p.push(box(1.08, 0.08, 0.08, 0, 2.14, 0, CREAM));
  p.push(box(0.92, 2.1, 0.04, 0, 1.05, 0.01, DOOR_WOOD));
  // Two tall raised panels.
  for (const [y, h] of [[0.55, 0.8], [1.5, 0.9]]) p.push(box(0.64, h, 0.012, 0, y, -0.013, [0.26, 0.14, 0.07]));
  p.push(box(0.16, 0.09, 0.008, 0, 1.64, -0.022, BRASS));
  p.push(box(0.06, 0.16, 0.03, 0.34, 1.12, -0.03, [0.12, 0.12, 0.12]));
  p.push(box(0.012, 0.012, 0.006, 0.34, 1.17, -0.047, [0.9, 0.05, 0.03]));
  p.push(box(0.14, 0.022, 0.04, 0.3, 1.0, -0.045, BRASS));
  p.push(cyl(0.018, 0.018, 0.04, 0.37, 1.0, -0.03, BRASS, 8, Math.PI / 2));
  p.push(cyl(0.008, 0.008, 0.01, 0, 1.52, -0.022, [0.05, 0.05, 0.05], 8, Math.PI / 2));
  return merge(p);
}

/** A wall sconce: brass plate and arm under a half-round fabric shade (the shade glows). */
function sconce(withShade) {
  const p = [];
  p.push(box(0.1, 0.16, 0.015, 0, 0.1, 0.052, BRASS));
  p.push(box(0.018, 0.018, 0.08, 0, 0.1, 0.01, BRASS));
  p.push(cyl(0.015, 0.02, 0.06, 0, 0.13, -0.03, BRASS, 8));
  if (withShade) p.push(sconceShade(CREAM));
  return merge(p);
}

/** @param {number[]|null} c */
function sconceShade(c) {
  const g = new THREE.CylinderGeometry(0.075, 0.1, 0.16, 14, 1, true, Math.PI / 2, Math.PI).translate(0, 0.22, 0.02);
  return c ? paint(g, c) : g;
}

/** An EXIT sign hanging from two rods (the lettered faces are drawn separately, lit). */
function exitSign() {
  const p = [];
  p.push(box(0.44, 0.2, 0.07, 0, 0.1, 0, [0.82, 0.82, 0.78]));
  for (const x of [-0.14, 0.14]) p.push(cyl(0.006, 0.006, 0.16, x, 0.28, 0, [0.5, 0.5, 0.5], 6));
  return merge(p);
}

function exitFaces() {
  const a = new THREE.PlaneGeometry(0.4, 0.16).rotateY(Math.PI).translate(0, 0.1, -0.036);
  const b = new THREE.PlaneGeometry(0.4, 0.16).translate(0, 0.1, 0.036);
  const g = /** @type {THREE.BufferGeometry} */ (mergeGeometries([a, b], false));
  a.dispose();
  b.dispose();
  return g;
}

/**
 * One flat leaflet: `len` long pointing along yaw `dir` (0 = +X), `wid` wide, its outer end
 * drooping by `droop` radians.
 */
function leaf(len, wid, x, y, z, dir, droop, c) {
  const g = new THREE.BoxGeometry(len, 0.006, wid);
  g.rotateZ(-droop);
  g.rotateY(-dir);
  return paint(g.translate(x, y, z), c);
}

/** A potted palm: glazed pot, a leaning trunk, arching fronds of leaflets. */
function plant() {
  const p = [];
  const rng = mulberry32(0x9a1e);
  p.push(cyl(0.2, 0.15, 0.42, 0, 0.21, 0, [0.82, 0.8, 0.74], 16));
  p.push(cyl(0.215, 0.215, 0.05, 0, 0.42, 0, [0.78, 0.76, 0.7], 16));
  p.push(cyl(0.19, 0.19, 0.02, 0, 0.42, 0, [0.16, 0.1, 0.06], 16));
  const trunk = [0.1, 0.02];
  p.push(rod(0, 0.42, 0, 0.05, 1.05, 0.02, 0.045, [0.34, 0.26, 0.16]));
  p.push(rod(0.05, 1.05, 0.02, trunk[0], 1.55, trunk[1], 0.038, [0.36, 0.28, 0.17]));
  const top = [trunk[0], 1.55, trunk[1]];
  const green = [0.12, 0.3, 0.1];
  const green2 = [0.18, 0.38, 0.12];
  for (let f = 0; f < 8; f++) {
    const a = (f / 8) * Math.PI * 2 + rng() * 0.4;
    const len = 0.7 + rng() * 0.35;
    let x = top[0];
    let y = top[1];
    let z = top[2];
    let pitch = 0.9 - rng() * 0.3;
    const seg = 5;
    for (let s = 0; s < seg; s++) {
      const l = len / seg;
      const nx = x + Math.cos(a) * Math.cos(pitch) * l;
      const nz = z + Math.sin(a) * Math.cos(pitch) * l;
      const ny = y + Math.sin(pitch) * l;
      p.push(rod(x, y, z, nx, ny, nz, 0.008, [0.2, 0.3, 0.1]));
      // Leaflets either side of the rib, shorter toward the tip.
      const w = 0.2 * (1 - s / (seg + 1));
      for (const side of [-1, 1]) {
        const lx = nx + Math.cos(a + side * Math.PI / 2) * w * 0.5;
        const lz = nz + Math.sin(a + side * Math.PI / 2) * w * 0.5;
        p.push(leaf(w, l * 0.8, (x + lx) / 2 + (nx - x) * 0.3, ny - 0.02, (z + lz) / 2 + (nz - z) * 0.3, a + side * Math.PI / 2, 0.35, s % 2 ? green : green2));
      }
      x = nx;
      y = ny;
      z = nz;
      pitch -= 0.38;
    }
  }
  return merge(p);
}

/** A white plastic pool lounger with its back raised. Long side along the wall. */
function sunbed() {
  const p = [];
  const W = [0.86, 0.86, 0.84];
  const frame = [0.7, 0.7, 0.68];
  for (const x of [-0.85, 0.35, 0.85]) for (const z of [-0.26, 0.26]) p.push(box(0.04, 0.34, 0.04, x, 0.17, z, frame));
  for (const z of [-0.29, 0.29]) p.push(box(1.8, 0.05, 0.03, -0.05, 0.36, z, frame));
  // Slats of the flat part.
  for (let i = 0; i < 10; i++) p.push(box(0.1, 0.025, 0.56, -0.9 + i * 0.13, 0.4, 0, W));
  p.push(rod(0.75, 0.36, -0.25, 0.62, 0.72, -0.25, 0.015, frame));
  p.push(rod(0.75, 0.36, 0.25, 0.62, 0.72, 0.25, 0.015, frame));
  // The raised back at +X, tilted up about 50°.
  const back = [];
  for (let i = 0; i < 5; i++) back.push(box(0.1, 0.025, 0.56, i * 0.13 + 0.05, 0, 0, W));
  const g = merge(back);
  g.rotateZ(0.85);
  g.translate(0.3, 0.42, 0);
  p.push(g);
  return merge(p);
}

/** A street lamp: plinth, tapering post, an arm reaching forward, a lamp head (glows). */
function streetLamp() {
  const p = [];
  const post = [0.13, 0.15, 0.14];
  p.push(cyl(0.14, 0.16, 0.5, 0, 0.25, 0, post, 12));
  p.push(cyl(0.065, 0.09, 3.8, 0, 2.4, 0, post, 10));
  p.push(cyl(0.08, 0.08, 0.06, 0, 4.3, 0, post, 10));
  p.push(rod(0, 4.2, 0, 0, 4.42, -0.45, 0.035, post));
  p.push(rod(0, 4.42, -0.45, 0, 4.4, -0.9, 0.035, post));
  p.push(cyl(0.05, 0.26, 0.16, 0, 4.36, -0.95, post, 14));
  return merge(p);
}

function lampGlow() {
  return new THREE.CylinderGeometry(0.22, 0.2, 0.03, 14).translate(0, 4.27, -0.95);
}

/** A park bench: iron ends, wooden slats for the seat and the back. Front toward −Z. */
function bench() {
  const p = [];
  const slat = [0.42, 0.26, 0.13];
  for (const x of [-0.52, 0.52]) {
    p.push(box(0.05, 0.45, 0.05, x, 0.225, -0.18, IRON));
    p.push(box(0.05, 0.82, 0.05, x, 0.41, 0.2, IRON, -0.12));
    p.push(box(0.05, 0.05, 0.46, x, 0.43, 0, IRON));
    p.push(box(0.05, 0.05, 0.4, x, 0.66, -0.02, IRON, 0.1));
  }
  for (let i = 0; i < 4; i++) p.push(box(1.2, 0.03, 0.08, 0, 0.46, -0.16 + i * 0.1, slat));
  for (let i = 0; i < 3; i++) p.push(box(1.2, 0.08, 0.025, 0, 0.58 + i * 0.1, 0.22 + i * 0.012, slat, -0.12));
  return merge(p);
}

/** A tree: tapering trunk, a few limbs, a canopy of overlapping leaf clumps. */
function tree() {
  const p = [];
  const rng = mulberry32(0x7ee5);
  const bark = [0.2, 0.14, 0.09];
  p.push(cyl(0.1, 0.17, 3.2, 0, 1.6, 0, bark, 9));
  const clumps = [[0, 4.6, 0, 1.5]];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.6;
    const r = 0.9 + rng() * 0.5;
    const y = 3.4 + rng() * 1.4;
    p.push(rod(0, 2.6 + rng() * 0.6, 0, Math.cos(a) * r * 0.8, y, Math.sin(a) * r * 0.8, 0.05, bark));
    clumps.push([Math.cos(a) * r, y + 0.4, Math.sin(a) * r, 0.9 + rng() * 0.5]);
  }
  for (let i = 0; i < 4; i++) clumps.push([(rng() - 0.5) * 1.2, 5.3 + rng() * 0.6, (rng() - 0.5) * 1.2, 0.8 + rng() * 0.3]);
  for (const [x, y, z, r] of clumps) {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const pos = g.getAttribute('position');
    // Lumpy: push vertices in and out a little.
    for (let v = 0; v < pos.count; v++) {
      // By position, so the copies of a vertex on neighbouring faces move together.
      const px = pos.getX(v), py = pos.getY(v), pz = pos.getZ(v);
      const k = 0.86 + 0.28 * (0.5 + 0.5 * Math.sin(px * 12.9898 + py * 78.233 + pz * 37.719 + r * 5.1));
      pos.setXYZ(v, px * k, py * k * 0.85, pz * k);
    }
    g.computeVertexNormals();
    const shade = 0.8 + rng() * 0.35;
    p.push(paint(g.translate(x, y, z), [0.13 * shade, 0.27 * shade, 0.09 * shade]));
  }
  return merge(p);
}

/** A soap bubble (unit diameter; drawn with its own iridescent material). */
function bubble() {
  return new THREE.SphereGeometry(0.5, 24, 16);
}

/** A gable triangle in the XY plane, extruded a little along Z. */
function gable(w, h, d, c) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(0, h);
  s.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  return paint(g, c);
}

/**
 * A one-storey house, 5.4 m square, with a gable roof, a chimney, a porch light over the front
 * door and the same curtains in every window. Front toward −Z. The suburbs' is white with a
 * red roof; the one standing in a dark room somewhere is blue-grey on a stone base, with white
 * porch railings.
 * @param {{ wall?: number[], siding?: number[], roof?: number[], door?: number[], base?: number, stone?: number[], rails?: boolean }} [o]
 */
function house(o = {}) {
  const p = [];
  const wall = o.wall || [0.84, 0.8, 0.72];
  const siding = o.siding || [0.72, 0.68, 0.6];
  const trim = [0.92, 0.92, 0.9];
  const roof = o.roof || [0.46, 0.1, 0.07];
  const glass = [0.05, 0.06, 0.08];
  const curtain = [0.62, 0.52, 0.4];
  const stone = o.stone || [0.48, 0.47, 0.45];
  const B = o.base ?? 0.35;
  const W = 5.4;
  const H = 2.9;
  p.push(box(W + 0.1, B, W + 0.1, 0, B / 2, 0, stone));
  p.push(box(W, H, W, 0, B + H / 2, 0, wall));
  // Siding lines.
  for (let y = B + 0.25; y < B + H - 0.05; y += 0.3) p.push(box(W + 0.012, 0.012, W + 0.012, 0, y, 0, siding));
  // Roof: two slopes meeting in a ridge along X, resting on the front and back walls and
  // overhanging them; gable ends fill the sides.
  const rise = 1.9;
  const top = B + H;
  const ang = Math.atan2(rise, W / 2);
  const over = 0.4;
  const run = W / 2 + over;
  const len = run / Math.cos(ang);
  for (const s of [-1, 1]) {
    const cz = s * run / 2;
    const cy = top + rise - Math.tan(ang) * run / 2 + 0.06 / Math.cos(ang);
    p.push(box(W + 0.7, 0.12, len + 0.06, 0, cy, cz, roof, s * ang));
  }
  for (const s of [-1, 1]) p.push(gable(W, rise, 0.1, wall).rotateY(Math.PI / 2).translate(s * (W / 2 - 0.05), top, 0));
  p.push(box(0.5, 1.4, 0.5, 1.4, top + 1.3, 0.8, [0.42, 0.2, 0.14]));
  p.push(box(0.6, 0.08, 0.6, 1.4, top + 2.02, 0.8, [0.3, 0.3, 0.3]));
  // Front: door with a small porch roof and light, two windows either side.
  const fz = -W / 2;
  p.push(box(1.1, 2.3, 0.08, 0, B + 1.15, fz - 0.02, trim));
  p.push(box(0.9, 2.15, 0.06, 0, B + 1.075, fz - 0.05, o.door || [0.36, 0.08, 0.06]));
  p.push(cyl(0.03, 0.03, 0.05, 0.32, B + 1.0, fz - 0.09, BRASS, 8, Math.PI / 2));
  if (o.rails) {
    // A stone porch deck the width of the front, steps in the middle, white railings each side.
    p.push(box(W + 0.1, B, 0.7, 0, B / 2, fz - 0.35, stone));
    for (let k = 1; k <= 2; k++) p.push(box(1.3, (B * (3 - k)) / 3, 0.3, 0, (B * (3 - k)) / 6, fz - 0.7 - (k - 0.5) * 0.3, stone));
    for (const side of [-1, 1]) {
      const x0 = side * 0.8;
      const x1 = side * (W / 2);
      const mid = (x0 + x1) / 2;
      const span = Math.abs(x1 - x0);
      p.push(box(span, 0.06, 0.08, mid, B + 0.9, fz - 0.62, trim));
      p.push(box(span, 0.05, 0.06, mid, B + 0.12, fz - 0.62, trim));
      for (let i = 0; i <= 8; i++) p.push(box(0.035, 0.8, 0.035, x0 + (x1 - x0) * (i / 8), B + 0.5, fz - 0.62, trim));
      p.push(box(0.1, 1.0, 0.1, x0, B + 0.5, fz - 0.62, trim));
    }
  } else {
    p.push(box(1.8, 0.08, 0.9, 0, B + 2.55, fz - 0.45, roof, -0.12));
    for (const x of [-0.8, 0.8]) p.push(box(0.06, 2.5, 0.06, x, B + 1.25, fz - 0.82, trim));
    p.push(box(1.8, 0.14, 1.1, 0, B - 0.05, fz - 0.55, [0.55, 0.54, 0.5]));
  }
  const win = (x, y, z, ry) => {
    const q = [];
    q.push(box(1.1, 1.2, 0.08, 0, 0, 0, trim));
    q.push(box(0.96, 1.06, 0.06, 0, 0, -0.02, glass));
    q.push(box(0.03, 1.06, 0.07, 0, 0, -0.025, trim));
    q.push(box(0.96, 0.03, 0.07, 0, 0.1, -0.025, trim));
    for (const cx of [-0.36, 0.36]) q.push(box(0.22, 1.0, 0.01, cx, 0, -0.058, curtain));
    q.push(box(1.24, 0.06, 0.16, 0, -0.63, -0.05, trim));
    const g = merge(q);
    g.rotateY(ry);
    g.translate(x, y, z);
    return g;
  };
  for (const x of [-1.75, 1.75]) p.push(win(x, B + 1.5, fz - 0.02, 0));
  for (const s of [-1, 1]) for (const z of [-1.2, 1.2]) p.push(win(s * (W / 2 + 0.02), B + 1.5, z, s * -Math.PI / 2));
  for (const x of [-1.5, 1.5]) p.push(win(x, B + 1.5, W / 2 + 0.02, Math.PI));
  return merge(p);
}

/** @param {number} [base] height of the house's base */
function porchLight(base = 0.35) {
  return new THREE.SphereGeometry(0.09, 10, 8).translate(0.75, base + 2.25, -2.7 - 0.08);
}

// ------------------------------------------------------------------------------------------
// Set pieces
// ------------------------------------------------------------------------------------------

/** Toys left on the floor: blocks, a ball, a little car, a doll, a heap of clothes. */
function toys(seed) {
  const p = [];
  const rng = mulberry32(seed);
  const cols = [[0.7, 0.1, 0.08], [0.1, 0.25, 0.6], [0.85, 0.7, 0.1], [0.15, 0.5, 0.2], [0.8, 0.8, 0.78], [0.6, 0.3, 0.55]];
  const col = () => cols[Math.floor(rng() * cols.length)];
  for (let i = 0; i < 7; i++) {
    const s = 0.08 + rng() * 0.06;
    p.push(box(s, s, s, (rng() - 0.5) * 2.4, s / 2, (rng() - 0.5) * 2.4, col(), 0, rng() * 3, 0));
  }
  const ball = new THREE.SphereGeometry(0.13, 14, 10);
  p.push(paint(ball.translate((rng() - 0.5) * 2, 0.13, (rng() - 0.5) * 2), [0.8, 0.15, 0.1]));
  // A toy car.
  const cx = (rng() - 0.5) * 2;
  const cz = (rng() - 0.5) * 2;
  const ca = rng() * 3;
  p.push(box(0.3, 0.08, 0.14, cx, 0.07, cz, [0.1, 0.3, 0.65], 0, ca));
  p.push(box(0.15, 0.06, 0.12, cx, 0.13, cz, [0.1, 0.3, 0.65], 0, ca));
  for (const [dx, dz] of [[-0.1, -0.07], [0.1, -0.07], [-0.1, 0.07], [0.1, 0.07]]) {
    const wx = cx + dx * Math.cos(ca) + dz * Math.sin(ca);
    const wz = cz - dx * Math.sin(ca) + dz * Math.cos(ca);
    p.push(cyl(0.035, 0.035, 0.03, wx, 0.035, wz, [0.05, 0.05, 0.05], 8, Math.PI / 2));
  }
  // A doll lying face down.
  const dx = (rng() - 0.5) * 2;
  const dz = (rng() - 0.5) * 2;
  p.push(box(0.12, 0.06, 0.24, dx, 0.03, dz, [0.75, 0.55, 0.6], 0, 0.4));
  p.push(paint(new THREE.SphereGeometry(0.06, 10, 8).translate(dx + 0.06, 0.05, dz - 0.14), [0.85, 0.72, 0.62]));
  // Clothes in a heap.
  for (let i = 0; i < 4; i++) p.push(box(0.4 + rng() * 0.2, 0.03, 0.3 + rng() * 0.2, 0.9 + (rng() - 0.5) * 0.2, 0.02 + i * 0.02, -0.8 + (rng() - 0.5) * 0.2, col(), 0.1, rng() * 3, 0.1));
  return merge(p);
}

/** A Christmas tree: three tiers, a trunk, a red skirt, a star (its bulbs are drawn lit). */
function xmasTree() {
  const p = [];
  const green = [0.06, 0.18, 0.08];
  p.push(cyl(0.9, 0.95, 0.03, 0, 0.015, 0, [0.5, 0.05, 0.05], 20));
  p.push(cyl(0.07, 0.09, 0.4, 0, 0.2, 0, [0.28, 0.17, 0.08], 8));
  for (const [y, r, h] of [[0.3, 0.75, 0.9], [0.85, 0.58, 0.8], [1.35, 0.4, 0.75]]) {
    p.push(cyl(0.02, r, h, 0, y + h / 2, 0, green, 16));
  }
  const star = new THREE.OctahedronGeometry(0.1, 0);
  p.push(paint(star.scale(1, 1.3, 0.4).translate(0, 2.18, 0), [0.95, 0.8, 0.2]));
  return merge(p);
}

/** The tree's bulbs, coloured, spiralling round it. */
function xmasLights() {
  const parts = [];
  const cols = [[1, 0.2, 0.15], [0.2, 1, 0.3], [0.3, 0.45, 1], [1, 0.85, 0.3]];
  let k = 0;
  for (const [y, r, h] of [[0.3, 0.75, 0.9], [0.85, 0.58, 0.8], [1.35, 0.4, 0.75]]) {
    for (let i = 0; i < 22; i++) {
      const f = i / 22;
      const a = f * Math.PI * 6 + y * 3;
      const yy = y + h * (0.1 + f * 0.8);
      const rr = r * (1 - (yy - y) / h) + 0.03;
      const g = new THREE.SphereGeometry(0.03, 6, 4).translate(Math.cos(a) * rr, yy, Math.sin(a) * rr);
      parts.push(paint(g, cols[k++ % cols.length]));
    }
  }
  const g = /** @type {THREE.BufferGeometry} */ (mergeGeometries(parts, false));
  for (const q of parts) q.dispose();
  return g;
}

/** Wrapped presents under a tree. */
function presents() {
  const p = [];
  const rng = mulberry32(0x9e5e);
  const cols = [[0.6, 0.08, 0.08], [0.08, 0.3, 0.12], [0.75, 0.7, 0.62], [0.12, 0.2, 0.5]];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng() * 0.4;
    const r = 0.65 + rng() * 0.25;
    const w = 0.2 + rng() * 0.2;
    const h = 0.14 + rng() * 0.16;
    const d = 0.2 + rng() * 0.15;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const ry = rng() * 3;
    p.push(box(w, h, d, x, h / 2, z, cols[i % cols.length], 0, ry));
    p.push(box(w + 0.004, h + 0.004, 0.03, x, h / 2, z, [0.85, 0.75, 0.3], 0, ry));
    p.push(box(0.03, h + 0.004, d + 0.004, x, h / 2, z, [0.85, 0.75, 0.3], 0, ry));
  }
  return merge(p);
}

/** Books dropped all over the floor, some open. */
function books(seed) {
  const p = [];
  const rng = mulberry32(seed);
  const cols = [[0.35, 0.08, 0.06], [0.1, 0.16, 0.26], [0.15, 0.22, 0.1], [0.45, 0.38, 0.22], [0.2, 0.15, 0.12], [0.55, 0.5, 0.42]];
  for (let i = 0; i < 16; i++) {
    const x = (rng() - 0.5) * 3.2;
    const z = (rng() - 0.5) * 3.2;
    const ry = rng() * Math.PI;
    const w = 0.15 + rng() * 0.08;
    const d = 0.22 + rng() * 0.06;
    if (rng() < 0.3) {
      // Open, pages up.
      p.push(box(w * 2, 0.012, d, x, 0.006, z, cols[i % cols.length], 0, ry));
      p.push(box(w * 1.9, 0.01, d * 0.94, x, 0.016, z, [0.82, 0.8, 0.72], 0, ry));
    } else {
      const t = 0.025 + rng() * 0.03;
      p.push(box(w, t, d, x, t / 2, z, cols[i % cols.length], 0, ry));
      p.push(box(w * 0.94, t * 0.8, d * 0.96, x + 0.004, t / 2, z, [0.82, 0.8, 0.72], 0, ry));
    }
  }
  return merge(p);
}

/** A door frame standing on its own in the middle of a room, no door in it. */
function doorFrame() {
  const p = [];
  for (const x of [-0.5, 0.5]) p.push(box(0.08, 2.14, 0.14, x, 1.07, 0, WOOD_DARK));
  p.push(box(1.08, 0.08, 0.14, 0, 2.1, 0, WOOD_DARK));
  // Its foot plates, where it was cut out of a wall.
  for (const x of [-0.5, 0.5]) p.push(box(0.14, 0.02, 0.24, x, 0.01, 0, [0.1, 0.08, 0.06]));
  return merge(p);
}

/** An old cast-iron radiator on a wall. */
function radiator() {
  const p = [];
  const iron = [0.5, 0.5, 0.48];
  for (let i = 0; i < 12; i++) p.push(box(0.05, 0.72, 0.14, -0.33 + i * 0.06, 0.44, 0, iron));
  for (const y of [0.1, 0.8]) p.push(box(0.76, 0.04, 0.1, 0, y, 0, iron));
  for (const x of [-0.34, 0.34]) p.push(box(0.04, 0.1, 0.04, x, 0.05, 0.02, iron));
  p.push(cyl(0.02, 0.02, 0.3, 0.42, 0.15, 0.04, [0.4, 0.38, 0.35], 8));
  return merge(p);
}

/** A tall ladder leaning on a wall (back at +Z), its top 5.4 m up. */
function ladder() {
  const p = [];
  const c = [0.52, 0.5, 0.46];
  const baseZ = -1.3;
  const topY = 5.4;
  for (const x of [-0.24, 0.24]) p.push(rod(x, 0, baseZ, x, topY, -0.06, 0.03, c));
  for (let i = 1; i < 19; i++) {
    const f = i / 19;
    const y = topY * f;
    const z = baseZ + (-0.06 - baseZ) * f;
    p.push(rod(-0.24, y, z, 0.24, y, z, 0.018, c));
  }
  return merge(p);
}

/**
 * A square hole in a wall (1.2 m): a black opening with its reveals catching a little light,
 * as if the wall were much thicker than it should be.
 */
function wallHole() {
  const p = [];
  const S = 1.2;
  // The wall face is at z = 0 (+Z is into the wall): everything sits just in front of it.
  p.push(box(S, S, 0.006, 0, S / 2, -0.006, [0.012, 0.012, 0.012]));
  const rev = [0.3, 0.29, 0.22];
  const dim = [0.12, 0.11, 0.08];
  p.push(box(S, 0.05, 0.03, 0, S - 0.025, -0.02, dim));
  p.push(box(S, 0.05, 0.03, 0, 0.025, -0.02, rev));
  p.push(box(0.05, S, 0.03, -S / 2 + 0.025, S / 2, -0.02, rev));
  p.push(box(0.05, S, 0.03, S / 2 - 0.025, S / 2, -0.02, dim));
  return merge(p);
}

/** Geometry for every FURN id. */
// ------------------------------------------------------------------------------------------
// The Async Foundation base
// ------------------------------------------------------------------------------------------

const OLIVE = [0.16, 0.19, 0.11];
const STEEL_GREY = [0.34, 0.36, 0.38];
const STEEL_DARK = [0.13, 0.14, 0.15];
const KHAKI = [0.42, 0.37, 0.24];
const HAZARD = [0.72, 0.52, 0.03];

/** A diesel generator on skids: louvred housing, radiator grille, exhaust, a lit control panel. */
function generator() {
  const p = [];
  for (const x of [-0.8, 0.8]) p.push(box(0.12, 0.12, 0.95, x, 0.06, 0, STEEL_DARK));
  p.push(box(1.9, 0.08, 0.95, 0, 0.16, 0, STEEL_DARK));
  p.push(box(1.8, 1.05, 0.9, 0, 0.72, 0, OLIVE));
  for (let i = 0; i < 7; i++) p.push(box(0.9, 0.025, 0.02, 0.35, 0.45 + i * 0.1, -0.46, STEEL_DARK));
  p.push(box(0.55, 0.8, 0.03, -0.55, 0.7, -0.46, [0.1, 0.1, 0.1]));
  for (let i = 0; i < 9; i++) p.push(box(0.5, 0.012, 0.03, -0.55, 0.36 + i * 0.085, -0.47, STEEL_GREY));
  p.push(box(0.4, 0.28, 0.06, 0.55, 1.05, -0.47, [0.08, 0.08, 0.09]));
  p.push(box(0.05, 0.05, 0.02, 0.45, 1.12, -0.5, [0.1, 0.8, 0.2]));
  p.push(box(0.05, 0.05, 0.02, 0.55, 1.12, -0.5, [0.9, 0.12, 0.05]));
  p.push(box(0.05, 0.05, 0.02, 0.65, 1.12, -0.5, HAZARD));
  p.push(cyl(0.06, 0.06, 0.7, 0.7, 1.55, 0.2, STEEL_DARK, 10));
  p.push(cyl(0.08, 0.06, 0.12, 0.7, 1.95, 0.2, [0.08, 0.08, 0.08], 10));
  p.push(box(1.82, 0.04, 0.92, 0, 1.26, 0, [0.12, 0.14, 0.09]));
  for (const x of [-0.9, 0.9]) p.push(box(0.04, 0.12, 0.3, x, 1.1, 0, HAZARD));
  return merge(p);
}

/** A bank of four steel lockers, one door ajar. */
function lockers() {
  const p = [];
  p.push(box(1.64, 1.9, 0.5, 0, 0.95, 0, STEEL_GREY));
  for (let i = 0; i < 4; i++) {
    const x = -0.615 + i * 0.41;
    const ajar = i === 2;
    const door = box(0.38, 1.78, 0.02, 0, 0, 0, [0.4, 0.43, 0.46], 0, ajar ? -0.5 : 0);
    door.translate(x + (ajar ? 0.06 : 0), 0.96, -0.26 - (ajar ? 0.09 : 0));
    p.push(door);
    for (let v = 0; v < 4; v++) p.push(box(0.2, 0.012, 0.01, x + (ajar ? 0.06 : 0), 1.6 + v * 0.05, -0.275 - (ajar ? 0.09 : 0), STEEL_DARK));
    p.push(box(0.03, 0.12, 0.03, x + 0.14, 1.0, -0.28, STEEL_DARK));
  }
  p.push(box(1.66, 0.04, 0.52, 0, 1.92, 0, STEEL_DARK));
  return merge(p);
}

/** A low wall of sandbags, three courses, staggered. */
function sandbags() {
  const p = [];
  for (let row = 0; row < 3; row++) {
    const n = row === 2 ? 3 : 4;
    const off = row % 2 ? 0.22 : 0;
    for (let i = 0; i < n; i++) {
      const g = new THREE.SphereGeometry(1, 10, 6).scale(0.24, 0.13, 0.26);
      const c = row % 2 ? KHAKI : [0.46, 0.4, 0.26];
      p.push(paint(g.translate(-0.66 + off + i * 0.44, 0.12 + row * 0.23, 0), c));
    }
  }
  return merge(p);
}

/** Backing panel for the Async Foundation sign (its face is textured). */
function asyncSign() {
  const p = [];
  p.push(box(3.6, 0.9, 0.06, 0, 0.45, 0, [0.1, 0.1, 0.1]));
  for (const x of [-1.6, 1.6]) p.push(box(0.06, 0.06, 0.12, x, 0.45, 0.03, STEEL_DARK));
  return merge(p);
}

function asyncSignFace() {
  return new THREE.PlaneGeometry(3.52, 0.84).rotateY(Math.PI).translate(0, 0.45, -0.032);
}

/** Work light on a tripod, its head tipped down toward what matters. */
function floodlight() {
  const p = [];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    p.push(rod(Math.sin(a) * 0.45, 0, Math.cos(a) * 0.45, 0, 1.2, 0, 0.018, [0.1, 0.1, 0.11]));
  }
  p.push(cyl(0.025, 0.025, 0.7, 0, 1.5, 0, [0.1, 0.1, 0.11], 8));
  const head = box(0.42, 0.32, 0.16, 0, 0, 0, [0.12, 0.12, 0.13], -0.5);
  p.push(head.translate(0, 1.88, -0.05));
  return merge(p);
}

function floodGlow() {
  return new THREE.PlaneGeometry(0.34, 0.24).rotateX(-0.5).rotateY(Math.PI).translate(0, 1.84, -0.13);
}

/** A map board on legs: cork in an aluminium frame (the map itself is textured). */
function mapBoard() {
  const p = [];
  for (const x of [-0.85, 0.85]) p.push(box(0.05, 1.9, 0.05, x, 0.95, 0.05, STEEL_GREY));
  p.push(box(1.8, 1.15, 0.04, 0, 1.3, 0, [0.62, 0.64, 0.66]));
  p.push(box(1.84, 0.04, 0.12, 0, 0.7, -0.03, STEEL_GREY));
  return merge(p);
}

function mapFace() {
  return new THREE.PlaneGeometry(1.72, 1.08).rotateY(Math.PI).translate(0, 1.3, -0.022);
}

/** A steel drum: yellow, black bands, a hazard diamond. */
function barrel() {
  const p = [];
  p.push(cyl(0.29, 0.29, 0.88, 0, 0.44, 0, [0.62, 0.48, 0.04], 16));
  for (const y of [0.29, 0.59]) p.push(cyl(0.3, 0.3, 0.04, 0, y, 0, [0.06, 0.06, 0.06], 16));
  p.push(cyl(0.3, 0.3, 0.02, 0, 0.88, 0, [0.5, 0.4, 0.05], 16));
  p.push(box(0.16, 0.16, 0.01, 0, 0.44, -0.295, [0.9, 0.9, 0.86], 0, 0, Math.PI / 4));
  return merge(p);
}

/** A folding camp cot with a sleeping bag bunched on it. */
function cot() {
  const p = [];
  for (const x of [-0.9, 0.9]) p.push(box(0.04, 0.04, 0.5, x, 0.42, 0, [0.08, 0.1, 0.06]));
  for (const z of [-0.23, 0.23]) p.push(box(1.84, 0.04, 0.04, 0, 0.42, z, [0.08, 0.1, 0.06]));
  for (const x of [-0.7, 0.7]) for (const s of [-1, 1]) p.push(rod(x - 0.18 * s, 0, -0.23, x + 0.18 * s, 0.42, 0.23, 0.012, [0.08, 0.1, 0.06]));
  p.push(box(1.8, 0.03, 0.48, 0, 0.45, 0, OLIVE));
  const bag = new THREE.SphereGeometry(1, 12, 8).scale(0.7, 0.1, 0.21);
  p.push(paint(bag.translate(0.15, 0.53, 0), [0.1, 0.18, 0.3]));
  p.push(paint(new THREE.SphereGeometry(1, 10, 6).scale(0.18, 0.08, 0.19).translate(-0.72, 0.53, 0), [0.7, 0.7, 0.66]));
  return merge(p);
}

/** A monitoring console: a sloped desk, three monitors (screens textured), a keyboard. */
function consoleDesk() {
  const p = [];
  p.push(box(1.8, 0.74, 0.46, 0, 0.37, 0.02, [0.22, 0.23, 0.25]));
  p.push(box(1.84, 0.05, 0.48, 0, 0.765, 0.0, [0.15, 0.16, 0.17]));
  p.push(box(1.7, 0.05, 0.16, 0, 0.8, -0.17, [0.08, 0.08, 0.09]));
  for (const x of [-0.58, 0, 0.58]) {
    p.push(box(0.5, 0.4, 0.24, x, 1.03, 0.12, [0.28, 0.28, 0.26]));
    p.push(box(0.46, 0.34, 0.02, x, 1.03, -0.005, [0.02, 0.03, 0.02]));
  }
  for (let i = 0; i < 6; i++) p.push(box(0.04, 0.03, 0.03, -0.6 + i * 0.24, 0.8, -0.22, [0.6, 0.1 + (i % 3) * 0.3, 0.1]));
  return merge(p);
}

function consoleScreens() {
  const parts = [-0.58, 0, 0.58].map((x) => new THREE.PlaneGeometry(0.42, 0.3).rotateY(Math.PI).translate(x, 1.03, -0.017));
  const g = /** @type {THREE.BufferGeometry} */ (mergeGeometries(parts, false));
  for (const q of parts) q.dispose();
  return g;
}

// ------------------------------------------------------------------------------------------
// The real world
// ------------------------------------------------------------------------------------------

/**
 * A family sedan, front toward −Z: body, cabin and glass, four wheels, lights and bumpers.
 * @param {number[]} paintCol
 */
function car(paintCol) {
  const p = [];
  const glass = [0.05, 0.07, 0.09];
  const trim = [0.06, 0.06, 0.06];
  const chrome = [0.6, 0.6, 0.62];
  p.push(box(1.76, 0.62, 4.36, 0, 0.6, 0, paintCol));
  p.push(box(1.7, 0.1, 4.2, 0, 0.94, 0, paintCol));
  // Cabin: roof, pillars, glass all round (sloped screens front and back).
  p.push(box(1.5, 0.08, 1.9, 0, 1.46, 0.25, paintCol));
  p.push(box(1.44, 0.5, 1.7, 0, 1.2, 0.25, glass));
  p.push(box(1.44, 0.56, 0.06, 0, 1.18, -0.84, glass, -0.95));
  p.push(box(1.44, 0.5, 0.06, 0, 1.18, 1.3, glass, 0.85));
  for (const x of [-0.74, 0.74]) for (const z of [-0.6, 0.3, 1.15]) p.push(box(0.05, 0.5, 0.08, x, 1.2, z, paintCol));
  // Wheels and arches.
  for (const x of [-0.82, 0.82]) {
    for (const z of [-1.35, 1.35]) {
      p.push(cyl(0.33, 0.33, 0.22, x, 0.33, z, [0.03, 0.03, 0.03], 14, 0, Math.PI / 2));
      p.push(cyl(0.18, 0.18, 0.23, x, 0.33, z, [0.42, 0.42, 0.44], 10, 0, Math.PI / 2));
    }
  }
  p.push(box(1.8, 0.16, 0.14, 0, 0.42, -2.2, chrome));
  p.push(box(1.8, 0.16, 0.14, 0, 0.42, 2.2, chrome));
  for (const x of [-0.62, 0.62]) {
    p.push(box(0.36, 0.14, 0.04, x, 0.72, -2.19, [0.95, 0.94, 0.86]));
    p.push(box(0.3, 0.14, 0.04, x, 0.72, 2.19, [0.7, 0.05, 0.04]));
  }
  p.push(box(0.5, 0.12, 0.02, 0, 0.62, 2.19, [0.85, 0.84, 0.7]));
  for (const x of [-0.9, 0.9]) p.push(box(0.04, 0.03, 0.8, x, 0.95, -0.2, trim));
  return merge(p);
}

/** A mailbox on a post, flag up. */
function mailbox() {
  const p = [];
  p.push(box(0.09, 1.05, 0.09, 0, 0.52, 0, [0.36, 0.26, 0.16]));
  p.push(box(0.24, 0.22, 0.5, 0, 1.16, 0, [0.16, 0.2, 0.26]));
  p.push(cyl(0.12, 0.12, 0.5, 0, 1.27, 0, [0.16, 0.2, 0.26], 12, Math.PI / 2));
  p.push(box(0.02, 0.18, 0.05, 0.13, 1.36, 0.1, [0.75, 0.08, 0.05]));
  return merge(p);
}

/** Two metres of white picket fence along X. */
function fence() {
  const p = [];
  const white = [0.86, 0.86, 0.82];
  for (const y of [0.3, 0.75]) p.push(box(2.0, 0.07, 0.04, 0, y, 0, white));
  for (let i = 0; i < 12; i++) {
    const x = -0.92 + i * 0.167;
    p.push(box(0.09, 0.9, 0.025, x, 0.45, -0.035, white));
    p.push(box(0.064, 0.064, 0.025, x, 0.91, -0.035, white, 0, 0, Math.PI / 4));
  }
  for (const x of [-1, 1]) p.push(box(0.09, 1.0, 0.09, x, 0.5, 0, white));
  return merge(p);
}

/** A red fire hydrant. */
function hydrant() {
  const p = [];
  const red = [0.62, 0.06, 0.04];
  p.push(cyl(0.15, 0.17, 0.06, 0, 0.03, 0, red, 12));
  p.push(cyl(0.12, 0.12, 0.55, 0, 0.33, 0, red, 12));
  p.push(new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.6, 0));
  p[p.length - 1] = paint(p[p.length - 1], red);
  p.push(cyl(0.035, 0.035, 0.06, 0, 0.74, 0, [0.7, 0.62, 0.1], 6));
  for (const s of [-1, 1]) p.push(cyl(0.05, 0.05, 0.1, s * 0.15, 0.42, 0, red, 8, 0, Math.PI / 2));
  p.push(cyl(0.07, 0.07, 0.08, 0, 0.42, -0.15, red, 10, Math.PI / 2));
  return merge(p);
}

// --- Async kit -----------------------------------------------------------------------------------

const BLACK = [0.03, 0.03, 0.035];
const WHITE_LAM = [0.8, 0.82, 0.82];
const ALU = [0.5, 0.52, 0.54];

/** Electrical cabinet: grey-green steel, a little screen, lamps, a handle. */
function elecCabinet() {
  const p = [];
  const c = [0.3, 0.36, 0.34];
  p.push(box(0.8, 1.95, 0.5, 0, 1.025, 0, c));
  p.push(box(0.82, 0.05, 0.52, 0, 0.025, 0, BLACK));
  p.push(box(0.004, 1.8, 0.004, 0, 1.0, -0.252, [0.12, 0.14, 0.13]));
  p.push(box(0.24, 0.16, 0.012, 0.16, 1.5, -0.255, SCREEN));
  for (let i = 0; i < 4; i++) p.push(box(0.03, 0.03, 0.01, -0.24 + i * 0.07, 1.62, -0.256, [[0.7, 0.1, 0.08], [0.1, 0.6, 0.15], [0.7, 0.55, 0.1], [0.1, 0.6, 0.15]][i]));
  p.push(box(0.02, 0.16, 0.03, 0.34, 1.05, -0.26, HANDLE));
  for (let i = 0; i < 6; i++) p.push(box(0.5, 0.008, 0.004, 0, 0.3 + i * 0.05, -0.252, [0.18, 0.2, 0.19]));
  return merge(p);
}

function elecScreen() {
  return new THREE.PlaneGeometry(0.22, 0.14).rotateY(Math.PI).translate(0.16, 1.5, -0.262);
}

/** A black office chair on five castors. */
function officeChair() {
  const p = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    p.push(rod(0, 0.08, 0, Math.sin(a) * 0.3, 0.05, Math.cos(a) * 0.3, 0.018, BLACK));
    p.push(new THREE.SphereGeometry(0.03, 6, 4).translate(Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3));
    p[p.length - 1] = paint(p[p.length - 1], BLACK);
  }
  p.push(cyl(0.025, 0.025, 0.36, 0, 0.26, 0, [0.2, 0.2, 0.21], 8));
  p.push(box(0.48, 0.08, 0.46, 0, 0.47, 0, [0.06, 0.06, 0.07]));
  p.push(box(0.44, 0.55, 0.07, 0, 0.82, 0.22, [0.06, 0.06, 0.07], -0.12));
  p.push(box(0.06, 0.22, 0.04, 0, 0.56, 0.22, BLACK));
  return merge(p);
}

/**
 * The heavy frame round a way in from the Backrooms (it sits in the wall plane, z = 0): black
 * posts and a lintel, and hazard stripes across the floor under it.
 */
function portalFrame() {
  const p = [];
  for (const x of [-1.0, 1.0]) p.push(box(0.26, 2.75, 0.4, x, 1.375, 0, BLACK));
  p.push(box(2.26, 0.32, 0.4, 0, 2.66, 0, BLACK));
  for (let i = 0; i < 10; i++) p.push(box(0.2, 0.006, 0.36, -0.9 + i * 0.2, 0.003, 0, i % 2 ? BLACK : HAZARD));
  return merge(p);
}

/** A white panel with the logo, on a thin black frame (the face is textured). */
function logoPanel() {
  return merge([box(1.24, 0.9, 0.03, 0, 0.45, 0, BLACK)]);
}

/** The medical bay's sign: a white board, a red cross on it (standing out toward −Z). */
function medSign() {
  return merge([
    box(0.9, 0.6, 0.03, 0, 0.3, 0, [0.85, 0.87, 0.86]),
    box(0.44, 0.13, 0.012, 0, 0.3, -0.02, [0.62, 0.05, 0.04]),
    box(0.13, 0.44, 0.012, 0, 0.3, -0.02, [0.62, 0.05, 0.04]),
  ]);
}

function logoFace() {
  return new THREE.PlaneGeometry(1.16, 0.83).rotateY(Math.PI).translate(0, 0.45, -0.017);
}

/** A scaffold tower: four uprights, rails, braces, two plank decks. */
function scaffold() {
  const p = [];
  const g = [0.42, 0.43, 0.44];
  for (const x of [-0.9, 0.9]) for (const z of [-0.38, 0.38]) p.push(rod(x, 0, z, x, 2.7, z, 0.024, g));
  for (const y of [0.15, 1.3, 2.5]) {
    for (const z of [-0.38, 0.38]) p.push(rod(-0.9, y, z, 0.9, y, z, 0.02, g));
    for (const x of [-0.9, 0.9]) p.push(rod(x, y, -0.38, x, y, 0.38, 0.02, g));
  }
  p.push(rod(-0.9, 0.15, 0.38, 0.9, 1.3, 0.38, 0.018, g));
  p.push(rod(-0.9, 1.3, 0.38, 0.9, 2.5, 0.38, 0.018, g));
  for (const y of [1.33, 2.53]) p.push(box(1.8, 0.04, 0.72, 0, y, 0, [0.44, 0.33, 0.18]));
  return merge(p);
}

/** A stack of something under a dark tarp, roped down. */
function tarpCrate() {
  const p = [];
  const tarp = [0.12, 0.14, 0.13];
  p.push(box(0.92, 0.66, 0.82, 0, 0.33, 0, tarp));
  p.push(box(0.98, 0.04, 0.88, 0, 0.66, 0, tarp, 0.02, 0, 0.03));
  for (const s of [-1, 1]) p.push(box(0.96, 0.22, 0.02, 0, 0.12, s * 0.42, [0.1, 0.12, 0.11], s * 0.12));
  for (const x of [-0.25, 0.25]) p.push(box(0.02, 0.69, 0.86, x, 0.34, 0, [0.55, 0.5, 0.36]));
  return merge(p);
}

/** A blue plastic drum. */
function blueBarrel() {
  const p = [];
  const b = [0.05, 0.22, 0.36];
  p.push(cyl(0.28, 0.28, 0.88, 0, 0.44, 0, b, 16));
  for (const y of [0.3, 0.6]) p.push(cyl(0.292, 0.292, 0.04, 0, y, 0, [0.04, 0.19, 0.31], 16));
  p.push(cyl(0.05, 0.05, 0.02, 0.14, 0.89, 0.05, [0.04, 0.16, 0.26], 8));
  return merge(p);
}

/** White tiles laid over the carpet: a 2 × 2 m patch, a few missing. */
function floorTiles() {
  const p = [];
  const rng = mulberry32(0xf1005);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (rng() < 0.08) continue;
      const w = 0.8 + rng() * 0.06;
      p.push(box(0.47, 0.012, 0.47, -0.75 + i * 0.5, 0.006 + rng() * 0.002, -0.75 + j * 0.5, [w, w, w * 0.97], 0, (rng() - 0.5) * 0.03));
    }
  }
  return merge(p);
}

/** A lab island: white cupboards, a black top with a sink, a shelf above full of glassware. */
function labBench() {
  const p = [];
  p.push(box(1.9, 0.86, 0.86, 0, 0.43, 0, WHITE_LAM));
  p.push(box(1.96, 0.04, 0.92, 0, 0.88, 0, [0.07, 0.08, 0.09]));
  for (const x of [-0.475, 0.475]) for (const z of [-0.435, 0.435]) p.push(box(0.9, 0.004, 0.004, x, 0.5, z, [0.5, 0.52, 0.52]));
  p.push(box(0.4, 0.02, 0.3, 0.6, 0.895, 0, [0.02, 0.02, 0.02]));
  p.push(rod(0.6, 0.9, 0.2, 0.6, 1.15, 0.2, 0.012, ALU));
  p.push(rod(0.6, 1.15, 0.2, 0.6, 1.1, 0.05, 0.01, ALU));
  for (const x of [-0.85, 0.85]) p.push(rod(x, 0.9, 0, x, 1.65, 0, 0.015, ALU));
  p.push(box(1.8, 0.03, 0.3, 0, 1.4, 0, WHITE_LAM));
  p.push(box(1.8, 0.03, 0.3, 0, 1.65, 0, WHITE_LAM));
  const glass = [[0.55, 0.62, 0.62], [0.36, 0.5, 0.42], [0.6, 0.45, 0.2], [0.5, 0.56, 0.6]];
  for (let i = 0; i < 9; i++) {
    const x = -0.78 + i * 0.19;
    const h = 0.1 + (i % 3) * 0.05;
    p.push(cyl(0.035, 0.04, h, x, 1.415 + h / 2, (i % 2) * 0.08 - 0.04, glass[i % 4], 8));
  }
  for (let i = 0; i < 4; i++) p.push(cyl(0.05, 0.03, 0.12, -0.5 + i * 0.3, 0.96, -0.2, glass[(i + 1) % 4], 8));
  return merge(p);
}

/** Upper cupboards on the wall with glass doors. */
function wallCabinet() {
  const p = [];
  p.push(box(1.0, 0.72, 0.34, 0, 1.86, 0, WHITE_LAM));
  for (const x of [-0.25, 0.25]) p.push(box(0.4, 0.56, 0.01, x, 1.86, -0.172, [0.2, 0.24, 0.26]));
  for (let i = 0; i < 5; i++) p.push(cyl(0.03, 0.03, 0.14, -0.38 + i * 0.19, 1.62, -0.05, [0.5, 0.56, 0.55], 6));
  return merge(p);
}

/** A whiteboard in an aluminium frame, a pen tray (the writing is its face). */
function whiteboard() {
  const p = [];
  p.push(box(1.84, 1.14, 0.03, 0, 1.5, 0, ALU));
  p.push(box(1.6, 0.04, 0.08, 0, 0.94, -0.04, ALU));
  for (let i = 0; i < 3; i++) p.push(cyl(0.008, 0.008, 0.12, -0.3 + i * 0.1, 0.97, -0.05, [[0.05, 0.05, 0.4], [0.5, 0.05, 0.05], [0.02, 0.02, 0.02]][i], 6, 0, Math.PI / 2));
  return merge(p);
}

function whiteboardFace() {
  return new THREE.PlaneGeometry(1.76, 1.06).rotateY(Math.PI).translate(0, 1.5, -0.017);
}

/** A drinks machine: its lit front is a second layer. */
function vending() {
  const p = [];
  p.push(box(0.95, 1.85, 0.8, 0, 0.925, 0, [0.35, 0.04, 0.03]));
  p.push(box(0.3, 1.6, 0.02, 0.28, 1.0, -0.405, [0.2, 0.2, 0.22]));
  p.push(box(0.2, 0.1, 0.02, 0.28, 0.35, -0.41, BLACK));
  return merge(p);
}

function vendingGlow() {
  return new THREE.PlaneGeometry(0.56, 1.4).rotateY(Math.PI).translate(-0.17, 1.1, -0.405);
}

/** Reception desk: a long counter, the front panelled, the top in dark laminate. */
function reception() {
  const p = [];
  p.push(box(2.6, 1.06, 0.7, 0, 0.53, 0, [0.62, 0.6, 0.56]));
  p.push(box(2.7, 0.04, 0.34, 0, 1.08, -0.2, [0.1, 0.1, 0.11]));
  p.push(box(2.6, 0.04, 0.72, 0, 0.76, 0.02, [0.3, 0.26, 0.2]));
  for (let i = 0; i < 4; i++) p.push(box(0.005, 0.9, 0.005, -0.975 + i * 0.65, 0.5, -0.352, [0.4, 0.4, 0.38]));
  return merge(p);
}

/** Glass doors in a 2 m opening (in the wall plane, z = 0), both leaves standing open. */
function glassDoors() {
  const p = [];
  for (const x of [-0.97, 0.97]) p.push(box(0.08, 2.6, 0.12, x, 1.3, 0, [0.2, 0.21, 0.22]));
  p.push(box(2.02, 0.14, 0.12, 0, 2.53, 0, [0.2, 0.21, 0.22]));
  for (const s of [-1, 1]) {
    // A leaf swung open against the reveal: frame and dark glass.
    const x = s * 0.9;
    p.push(box(0.05, 2.4, 0.9, x, 1.22, -0.46, [0.2, 0.21, 0.22]));
    p.push(box(0.02, 2.2, 0.8, x, 1.22, -0.46, [0.1, 0.13, 0.15]));
  }
  return merge(p);
}

/** Whiteboard: marker notes, a diagram, the logo in a corner. */
function whiteboardTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 620;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#eef0ee';
  ctx.fillRect(0, 0, 1024, 620);
  drawAsyncLogo(ctx, 850, 24, 140, '#222', '#eef0ee');
  ctx.strokeStyle = '#1b2f7a';
  ctx.fillStyle = '#1b2f7a';
  ctx.lineWidth = 5;
  ctx.font = 'italic 44px "Comic Sans MS", "Segoe Print", cursive';
  ctx.fillText('LEVEL 0 - ENTRY LOG', 40, 70);
  ctx.font = 'italic 32px "Comic Sans MS", "Segoe Print", cursive';
  const lines = ['- team 3 overdue (18h)', '- do NOT go past marker 12', '- lights: stable', '- sample 44b: rust? no', '- the hum is louder'];
  lines.forEach((l, i) => ctx.fillText(l, 50, 140 + i * 52));
  ctx.strokeStyle = '#8a1a14';
  ctx.beginPath();
  ctx.arc(700, 380, 90, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(560, 470); ctx.lineTo(640, 430); ctx.moveTo(625, 420); ctx.lineTo(645, 432); ctx.lineTo(630, 450);
  ctx.stroke();
  ctx.fillStyle = '#8a1a14';
  ctx.fillText('??', 680, 395);
  ctx.fillText('ENTRY', 440, 510);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildGeometries() {
  /** @type {THREE.BufferGeometry[]} */
  const g = [];
  g[FURN.DESK] = desk();
  g[FURN.CRT] = crt();
  g[FURN.CRT_ON] = g[FURN.CRT];
  g[FURN.CABINET] = cabinet();
  g[FURN.CABINET_FALLEN] = cabinetFallen();
  g[FURN.BOXES] = boxes();
  g[FURN.BOXES_TALL] = boxesTall();
  g[FURN.BOXES_SPILLED] = boxesSpilled();
  g[FURN.SHELF] = shelf();
  g[FURN.CHAIR_STACK] = chairStack();
  g[FURN.CHAIR_FALLEN] = chairFallen();
  g[FURN.COOLER] = cooler();
  g[FURN.WET_SIGN] = wetSign();
  g[FURN.CONE] = cone();
  g[FURN.MATTRESS] = mattress();
  g[FURN.TABLE] = table();
  g[FURN.TRIPOD] = tripod();
  g[FURN.COUCH] = couch();
  g[FURN.PAPERS] = papers();
  g[FURN.ARMCHAIR] = upholstered([0.5, 0.42, 0.28], 1);
  g[FURN.ARMCHAIR_PINK] = upholstered([0.56, 0.36, 0.34], 1);
  g[FURN.SOFA3] = upholstered([0.46, 0.35, 0.14], 3);
  g[FURN.WOOD_CHAIR] = woodChair();
  g[FURN.STOOL] = stool();
  g[FURN.CONSOLE_TABLE] = consoleTable();
  g[FURN.DINING_TABLE] = diningTable();
  g[FURN.DRESSER] = dresser();
  g[FURN.DRESSER_TALL] = dresserTall();
  g[FURN.NIGHTSTAND] = nightstand();
  g[FURN.BOOKCASE] = bookcase();
  g[FURN.FLOOR_LAMP] = floorLamp(true);
  g[FURN.FLOOR_LAMP_ON] = floorLamp(false);
  g[FURN.TABLE_LAMP] = tableLamp(true);
  g[FURN.TABLE_LAMP_ON] = tableLamp(false);
  g[FURN.TV_CONSOLE] = tvConsole();
  g[FURN.CRATE] = crate();
  g[FURN.DOOR] = door();
  g[FURN.POLE] = pole();
  g[FURN.POSTER] = posterPlane();
  g[FURN.CABLE] = cable(0xca61);
  g[FURN.CABLE_B] = cable(0x7e2b);
  g[FURN.HOTEL_DOOR] = hotelDoor();
  g[FURN.EXIT_SIGN] = exitSign();
  g[FURN.PLANT] = plant();
  g[FURN.SUNBED] = sunbed();
  g[FURN.STREET_LAMP] = streetLamp();
  g[FURN.BENCH] = bench();
  g[FURN.TREE] = tree();
  g[FURN.BUBBLE] = bubble();
  g[FURN.HOUSE] = house();
  g[FURN.SCONCE] = sconce(false);
  g[FURN.HOUSE_BLUE] = house({
    wall: [0.3, 0.37, 0.44], siding: [0.24, 0.3, 0.36], roof: [0.2, 0.22, 0.26], door: [0.85, 0.85, 0.82],
    base: 0.6, stone: [0.36, 0.34, 0.3], rails: true,
  });
  g[FURN.TOYS] = toys(0x70e5);
  g[FURN.XMAS_TREE] = xmasTree();
  g[FURN.PRESENTS] = presents();
  g[FURN.BOOKS] = books(0xb00c5);
  g[FURN.DOORFRAME] = doorFrame();
  g[FURN.RADIATOR] = radiator();
  g[FURN.LADDER] = ladder();
  g[FURN.WALL_HOLE] = wallHole();
  g[FURN.GENERATOR] = generator();
  g[FURN.LOCKERS] = lockers();
  g[FURN.SANDBAGS] = sandbags();
  g[FURN.ASYNC_SIGN] = asyncSign();
  g[FURN.FLOODLIGHT] = floodlight();
  g[FURN.MAP_BOARD] = mapBoard();
  g[FURN.BARREL] = barrel();
  g[FURN.COT] = cot();
  g[FURN.CONSOLE] = consoleDesk();
  g[FURN.CAR_RED] = car([0.46, 0.05, 0.04]);
  g[FURN.CAR_BLUE] = car([0.08, 0.16, 0.36]);
  g[FURN.CAR_SILVER] = car([0.52, 0.53, 0.55]);
  g[FURN.MAILBOX] = mailbox();
  g[FURN.FENCE] = fence();
  g[FURN.HYDRANT] = hydrant();
  g[FURN.HOUSE_GREEN] = house({ wall: [0.52, 0.6, 0.5], siding: [0.44, 0.52, 0.42], roof: [0.18, 0.19, 0.21], door: [0.9, 0.9, 0.86] });
  g[FURN.HOUSE_TAN] = house({ wall: [0.78, 0.66, 0.48], siding: [0.68, 0.56, 0.4], roof: [0.34, 0.24, 0.18], door: [0.14, 0.22, 0.32] });
  g[FURN.ELEC_CABINET] = elecCabinet();
  g[FURN.OFFICE_CHAIR] = officeChair();
  g[FURN.PORTAL_FRAME] = portalFrame();
  g[FURN.LOGO_PANEL] = logoPanel();
  g[FURN.MED_SIGN] = medSign();
  g[FURN.SCAFFOLD] = scaffold();
  g[FURN.TARP_CRATE] = tarpCrate();
  g[FURN.BLUE_BARREL] = blueBarrel();
  g[FURN.FLOOR_TILES] = floorTiles();
  g[FURN.LAB_BENCH] = labBench();
  g[FURN.WALL_CABINET] = wallCabinet();
  g[FURN.WHITEBOARD] = whiteboard();
  g[FURN.VENDING] = vending();
  g[FURN.RECEPTION] = reception();
  g[FURN.GLASS_DOORS] = glassDoors();
  return g;
}

/**
 * Draws the abandoned furniture the generator placed (see FurnitureLayout): one InstancedMesh
 * per type for every loaded chunk together, so a room full of boxes costs one draw call.
 * Instances are kept compact per type (chunk unloads close the gap) and stored in world metres,
 * so a floating-origin shift just rewrites the matrices. CRTs that were left on get a second
 * instanced face showing animated static.
 */
export class Furniture {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   materials: import('./Materials.js').Materials,
   *   bus: import('../core/EventBus.js').EventBus,
   *   origin: { x: number, z: number },
   * }} deps
   */
  constructor(deps) {
    this.origin = deps.origin;
    const geos = buildGeometries();
    /** Instances per type: the other places use some pieces by the hundred. */
    const capOf = (t) => {
      const name = Object.keys(FURN).find((k) => FURN[/** @type {keyof typeof FURN} */ (k)] === t);
      return (name && /** @type {any} */ (F.capacityByType)[name]) || F.capacity;
    };
    this.capOf = capOf;
    // Posters are printed paper: textured, lit like the walls.
    this.posterMat = new THREE.MeshStandardMaterial({ map: posterTexture(), roughness: 0.9, metalness: 0 });
    deps.materials.patch(this.posterMat, 'poster', '#include <map_fragment>', null, 0.85, 0.5);
    const flat = new Set([FURN.PAPERS, FURN.POSTER, FURN.CABLE, FURN.CABLE_B, FURN.HOTEL_DOOR, FURN.SCONCE, FURN.BUBBLE, FURN.EXIT_SIGN, FURN.TOYS, FURN.BOOKS, FURN.WALL_HOLE, FURN.ASYNC_SIGN, FURN.FLOOR_TILES, FURN.LOGO_PANEL, FURN.MED_SIGN, FURN.WHITEBOARD]);
    this.bubbleMat = bubbleMaterial(deps.materials.uniforms.uTime);
    /** @type {Array<{ mesh: THREE.InstancedMesh, extras: THREE.InstancedMesh[], cap: number, n: number, key: Float64Array, wx: Float64Array, wy: Float32Array, wz: Float64Array, yaw: Float32Array, pitch: Float32Array, roll: Float32Array, scale: Float32Array }>} */
    this.sets = [];
    /** @type {THREE.InstancedMesh[]} */
    this.meshes = [];
    for (let t = 0; t < FURN_TYPES; t++) {
      const cap = capOf(t);
      const mat = t === FURN.POSTER ? this.posterMat : t === FURN.BUBBLE ? this.bubbleMat : deps.materials.prop;
      const mesh = new THREE.InstancedMesh(geos[t], mat, cap);
      mesh.name = `furniture-${t}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = !flat.has(t);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      deps.scene.add(mesh);
      this.meshes.push(mesh);
      if (t === FURN.BUBBLE) mesh.renderOrder = 3;
      this.sets.push({
        mesh,
        extras: [],
        cap,
        n: 0,
        key: new Float64Array(cap),
        wx: new Float64Array(cap),
        wy: new Float32Array(cap),
        wz: new Float64Array(cap),
        yaw: new Float32Array(cap),
        pitch: new Float32Array(cap),
        roll: new Float32Array(cap),
        scale: new Float32Array(cap),
      });
    }
    // Second layers that follow a piece exactly (they share its instance matrices): static on
    // TVs left on, the glowing shades of lamps left on, posters stapled to poles.
    this.staticTex = staticTexture();
    const screenMat = new THREE.MeshBasicMaterial({ map: this.staticTex.texture, color: 0xb8c2c0, toneMapped: false });
    screenMat.defines = { FOG_SCALE: '0.6' };
    const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.68, 0.34), side: THREE.DoubleSide });
    glowMat.defines = { FOG_SCALE: '0.4' };
    this.screens = this._extra(deps.scene, FURN.CRT_ON, crtScreen(), screenMat);
    this._extra(deps.scene, FURN.FLOOR_LAMP_ON, floorShade(null), glowMat);
    this._extra(deps.scene, FURN.TABLE_LAMP_ON, tableShade(null), glowMat);
    this._extra(deps.scene, FURN.POLE, polePosters(), this.posterMat);
    this._extra(deps.scene, FURN.SCONCE, sconceShade(null), glowMat);
    this._extra(deps.scene, FURN.STREET_LAMP, lampGlow(), glowMat);
    this._extra(deps.scene, FURN.HOUSE, porchLight(), glowMat);
    this._extra(deps.scene, FURN.HOUSE_BLUE, porchLight(0.6), glowMat);
    const bulbs = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    bulbs.defines = { FOG_SCALE: '0.35' };
    this._extra(deps.scene, FURN.XMAS_TREE, xmasLights(), bulbs);
    const exitMat = new THREE.MeshBasicMaterial({ map: exitTexture(), toneMapped: false });
    exitMat.defines = { FOG_SCALE: '0.4' };
    this._extra(deps.scene, FURN.EXIT_SIGN, exitFaces(), exitMat);
    // The Async base: its sign and the map are printed and lit like the walls; the terminals and
    // the work lights glow.
    const signMat = new THREE.MeshStandardMaterial({ map: asyncSignTexture(), roughness: 0.6, metalness: 0 });
    deps.materials.patch(signMat, 'asyncSign', '#include <map_fragment>', null, 0.85, 0.5);
    this._extra(deps.scene, FURN.ASYNC_SIGN, asyncSignFace(), signMat);
    const mapMat = new THREE.MeshStandardMaterial({ map: mapTexture(), roughness: 0.85, metalness: 0 });
    deps.materials.patch(mapMat, 'mapBoard', '#include <map_fragment>', null, 0.85, 0.5);
    this._extra(deps.scene, FURN.MAP_BOARD, mapFace(), mapMat);
    const termMat = new THREE.MeshBasicMaterial({ map: terminalTexture(), toneMapped: false });
    termMat.defines = { FOG_SCALE: '0.5' };
    this._extra(deps.scene, FURN.CONSOLE, consoleScreens(), termMat);
    this._extra(deps.scene, FURN.ELEC_CABINET, elecScreen(), termMat);
    const logoMat = new THREE.MeshStandardMaterial({ map: asyncLogoTexture({ frame: true }), roughness: 0.55, metalness: 0 });
    deps.materials.patch(logoMat, 'logoPanel', '#include <map_fragment>', null, 0.85, 0.5);
    this._extra(deps.scene, FURN.LOGO_PANEL, logoFace(), logoMat);
    const boardMat = new THREE.MeshStandardMaterial({ map: whiteboardTexture(), roughness: 0.4, metalness: 0 });
    deps.materials.patch(boardMat, 'whiteboard', '#include <map_fragment>', null, 0.85, 0.5);
    this._extra(deps.scene, FURN.WHITEBOARD, whiteboardFace(), boardMat);
    const vendMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.1, 0.95, 0.8), toneMapped: false });
    vendMat.defines = { FOG_SCALE: '0.5' };
    this._extra(deps.scene, FURN.VENDING, vendingGlow(), vendMat);
    const floodMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 1.25, 1.1), toneMapped: false, side: THREE.DoubleSide });
    floodMat.defines = { FOG_SCALE: '0.4' };
    this._extra(deps.scene, FURN.FLOODLIGHT, floodGlow(), floodMat);
    this._staticTimer = 0;
    this._warned = false;

    deps.bus.on('chunk:loaded', (e) => this._attach(e.data));
    deps.bus.on('chunk:unloaded', (e) => this._detach(e.key));
    deps.bus.on('origin:shift', (e) => this._rewriteAll(e.originX, e.originZ));
  }

  /**
   * A layer drawn with a piece, sharing its instance matrices and count.
   * @returns {THREE.InstancedMesh}
   */
  _extra(scene, type, geometry, material) {
    const base = this.sets[type].mesh;
    const m = new THREE.InstancedMesh(geometry, material, this.sets[type].cap);
    m.instanceMatrix = base.instanceMatrix;
    m.count = 0;
    m.visible = false;
    m.frustumCulled = false;
    scene.add(m);
    this.meshes.push(m);
    this.sets[type].extras.push(m);
    return m;
  }

  /** @param {import('./ChunkData.js').ChunkData} d */
  _attach(d) {
    const bx = d.cx * CHUNK_M;
    const bz = d.cz * CHUNK_M;
    const ox = this.origin.x;
    const oz = this.origin.z;
    for (let i = 0; i < d.furnCount; i++) {
      const s = this.sets[d.furnType[i]];
      if (!s) continue;
      if (s.n >= s.cap) {
        if (!this._warned) console.warn('furniture capacity reached; raise furniture.capacity');
        this._warned = true;
        continue;
      }
      const k = s.n++;
      s.key[k] = d.key;
      s.wx[k] = bx + d.furnX[i];
      s.wy[k] = d.furnY[i];
      s.wz[k] = bz + d.furnZ[i];
      s.yaw[k] = d.furnRot[i];
      s.pitch[k] = d.furnPitch[i];
      s.roll[k] = d.furnRoll[i];
      s.scale[k] = d.furnScale[i] || 1;
      this._write(s, k, ox, oz);
      this._sync(s);
    }
  }

  /** @param {number} key */
  _detach(key) {
    const ox = this.origin.x;
    const oz = this.origin.z;
    for (const s of this.sets) {
      let j = 0;
      let moved = false;
      for (let i = 0; i < s.n; i++) {
        if (s.key[i] === key) {
          moved = true;
          continue;
        }
        if (moved) {
          s.key[j] = s.key[i];
          s.wx[j] = s.wx[i];
          s.wy[j] = s.wy[i];
          s.wz[j] = s.wz[i];
          s.yaw[j] = s.yaw[i];
          s.pitch[j] = s.pitch[i];
          s.roll[j] = s.roll[i];
          s.scale[j] = s.scale[i];
          this._write(s, j, ox, oz);
        }
        j++;
      }
      if (j !== s.n) {
        s.n = j;
        this._sync(s);
      }
    }
  }

  _rewriteAll(ox, oz) {
    for (const s of this.sets) for (let i = 0; i < s.n; i++) this._write(s, i, ox, oz);
  }

  _write(s, i, ox, oz) {
    // Yaw first, then pitch and roll in the piece's own frame (tipped over, upside down).
    _e.set(s.pitch[i], s.yaw[i], s.roll[i], 'YXZ');
    _m.makeRotationFromEuler(_e);
    const k = s.scale[i];
    if (k !== 1) _m.scale(_sv.set(k, k, k));
    _m.setPosition(s.wx[i] - ox, s.wy[i], s.wz[i] - oz);
    s.mesh.setMatrixAt(i, _m);
    s.mesh.instanceMatrix.needsUpdate = true;
  }

  _sync(s) {
    s.mesh.count = s.n;
    s.mesh.visible = s.n > 0;
    for (const m of s.extras) {
      m.count = s.n;
      m.visible = s.n > 0;
    }
  }

  /** @param {number} dt */
  update(dt) {
    if (!this.screens.visible) return;
    this._staticTimer -= dt;
    if (this._staticTimer <= 0) {
      this._staticTimer = 1 / 15;
      this.staticTex.draw();
    }
  }

  /**
   * The nearest TV that's on (for its hiss), scene-local.
   * @param {number} px @param {number} pz
   * @param {{ x: number, y: number, z: number }} out
   * @returns {number} distance, or Infinity if none is loaded
   */
  nearestTv(px, pz, out) {
    const s = this.sets[FURN.CRT_ON];
    let best = Infinity;
    for (let i = 0; i < s.n; i++) {
      const x = s.wx[i] - this.origin.x;
      const z = s.wz[i] - this.origin.z;
      const d = Math.hypot(x - px, z - pz);
      if (d < best) {
        best = d;
        out.x = x;
        out.y = s.wy[i] + 0.22;
        out.z = z;
      }
    }
    return best;
  }

  /** @returns {number} instances drawn (F3) */
  get count() {
    let n = 0;
    for (const s of this.sets) n += s.n;
    return n;
  }
}

/**
 * Soap bubbles: a thin film that is nearly invisible face-on and rainbow at the rim, with a
 * window highlight. Each drifts on its own slow loop (phase from where it is).
 * @param {{ value: number }} uTime shared time uniform
 */
function bubbleMaterial(uTime) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog]);
  uniforms.uTime = uTime;
  const m = new THREE.ShaderMaterial({
    name: 'bubble',
    uniforms,
    fog: true,
    transparent: true,
    depthWrite: false,
    defines: { FOG_SCALE: '0.7' },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vV;
      varying float vPh;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vec4 ip = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float ph = fract(sin(dot(floor(ip.xz * 4.0), vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
        vPh = ph;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        wp.xyz += vec3(sin(uTime * 0.31 + ph * 1.7) * 0.4, sin(uTime * 0.47 + ph) * 0.5, cos(uTime * 0.27 + ph * 2.3) * 0.4);
        vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vV = cameraPosition - wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vV;
      varying float vPh;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        float c = abs(dot(n, v));
        float rim = pow(1.0 - c, 2.0);
        float h = rim * 2.2 + vPh * 0.3 + uTime * 0.12 + n.y * 0.6;
        vec3 film = 0.55 + 0.45 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67)));
        vec3 col = film * (0.35 + rim * 1.5);
        float spec = pow(max(dot(reflect(-v, n), normalize(vec3(-0.35, 0.85, 0.4))), 0.0), 70.0);
        col += spec * 1.6;
        gl_FragColor = vec4(col, clamp(0.07 + rim * 0.85 + spec, 0.0, 0.95));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  return m;
}

/** The Async Foundation's sign: the A-SYNC logo and the name, black on a pale enamel panel. */
function asyncSignTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 240;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#dfe1dd';
  ctx.fillRect(0, 0, 1024, 240);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 1008, 224);
  drawAsyncLogo(ctx, 34, 36, 236, '#0d0d0d', '#dfe1dd');
  ctx.fillStyle = '#0d0d0d';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 86px Arial, Helvetica, sans-serif';
  const fit = Math.min(1, 700 / ctx.measureText('ASYNC FOUNDATION').width);
  ctx.font = `bold ${Math.floor(86 * fit)}px Arial, Helvetica, sans-serif`;
  ctx.fillText('ASYNC FOUNDATION', 300, 100);
  ctx.fillRect(300, 146, 700, 4);
  ctx.font = '26px Arial, Helvetica, sans-serif';
  ctx.fillStyle = '#3a3d3c';
  const sub = 'OUTPOST 7  ·  AUTHORISED PERSONNEL ONLY  ·  EXIT TO BASELINE';
  const subFit = Math.min(1, 700 / ctx.measureText(sub).width);
  ctx.font = `${Math.floor(26 * subFit)}px Arial, Helvetica, sans-serif`;
  ctx.fillText(sub, 302, 184);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A survey map pinned to cork: corridors in marker pen, red crosses, circled rooms, notes. */
function mapTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 320;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#a57b4f';
  ctx.fillRect(0, 0, 512, 320);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(${60 + Math.random() * 40},${40 + Math.random() * 30},20,0.25)`;
    ctx.fillRect(Math.random() * 512, Math.random() * 320, 2, 2);
  }
  ctx.fillStyle = '#ece8dc';
  ctx.fillRect(40, 30, 330, 250);
  ctx.strokeStyle = '#1b1f26';
  ctx.lineWidth = 3;
  // A maze of corridors.
  let x = 70;
  let y = 60;
  ctx.beginPath();
  ctx.moveTo(x, y);
  for (let i = 0; i < 26; i++) {
    if (i % 2) x = 60 + Math.floor(Math.random() * 10) * 30;
    else y = 50 + Math.floor(Math.random() * 7) * 30;
    ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.strokeStyle = '#b3160f';
  ctx.lineWidth = 4;
  for (let i = 0; i < 6; i++) {
    const cx = 70 + Math.random() * 280;
    const cy = 50 + Math.random() * 210;
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy - 9);
    ctx.lineTo(cx + 9, cy + 9);
    ctx.moveTo(cx + 9, cy - 9);
    ctx.lineTo(cx - 9, cy + 9);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(250, 160, 30, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#1b1f26';
  ctx.font = 'bold 18px "Comic Sans MS", Arial, sans-serif';
  ctx.fillText('LVL 0 — SECTOR 7', 52, 272);
  ctx.fillStyle = '#b3160f';
  ctx.fillText('DO NOT ENGAGE', 214, 204);
  // Polaroids and notes pinned beside it.
  for (let i = 0; i < 3; i++) {
    const px = 392;
    const py = 36 + i * 92;
    ctx.fillStyle = '#f2efe6';
    ctx.fillRect(px, py, 90, 80);
    ctx.fillStyle = ['#3b3a2a', '#5a5230', '#2c2e30'][i];
    ctx.fillRect(px + 6, py + 6, 78, 56);
    ctx.fillStyle = '#c41d14';
    ctx.beginPath();
    ctx.arc(px + 45, py + 4, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#f7e37a';
  ctx.fillRect(180, 284, 120, 30);
  ctx.fillStyle = '#1b1f26';
  ctx.font = '14px Arial, sans-serif';
  ctx.fillText('team 3 overdue', 188, 304);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Terminal screens: green text on black, a telemetry trace, a blinking cursor line. */
function terminalTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 180;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#020803';
  ctx.fillRect(0, 0, 256, 180);
  ctx.fillStyle = '#39ff6a';
  ctx.font = '12px monospace';
  const lines = ['ASYNC//OUTPOST-7 LINK OK', 'TEAM 2 ... 41M N', 'TEAM 3 ... NO SIGNAL', 'ENTITY PING  ?.?', 'LUX 0.82  HUM 60HZ', 'BASELINE DOOR: OPEN', '> _'];
  lines.forEach((l, i) => ctx.fillText(l, 10, 20 + i * 18));
  ctx.strokeStyle = '#39ff6a';
  ctx.beginPath();
  for (let x = 150; x < 250; x += 4) ctx.lineTo(x, 150 + Math.sin(x * 0.2) * 10 + Math.random() * 6);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Green EXIT lettering on a dark lens, the way it looks lit from inside. */
function exitTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 104;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#061108';
  ctx.fillRect(0, 0, 256, 104);
  const g = ctx.createRadialGradient(128, 52, 10, 128, 52, 140);
  g.addColorStop(0, 'rgba(60,255,110,0.25)');
  g.addColorStop(1, 'rgba(60,255,110,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 104);
  ctx.fillStyle = '#5dff86';
  ctx.font = 'bold 66px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('EXIT', 128, 55);
  ctx.strokeStyle = 'rgba(93,255,134,0.6)';
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, 244, 92);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * A photocopied MISSING poster: two portraits with no faces, smudged text, last seen on the
 * date the tape thinks it is.
 */
function posterTexture() {
  const W = 256;
  const H = 352;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const rng = mulberry32(0x3155);
  // Paper, yellowed and a little grimy.
  ctx.fillStyle = '#e9e4d6';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(90, 80, 60, ${rng() * 0.05})`;
    ctx.fillRect(rng() * W, rng() * H, 1 + rng() * 3, 1 + rng() * 3);
  }
  const g = ctx.createRadialGradient(W * 0.7, H * 0.8, 10, W * 0.7, H * 0.8, 140);
  g.addColorStop(0, 'rgba(140, 110, 50, 0.18)');
  g.addColorStop(1, 'rgba(140, 110, 50, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#141210';
  ctx.textAlign = 'center';
  ctx.font = 'bold 46px Arial, Helvetica, sans-serif';
  ctx.fillText('MISSING', W / 2, 52);
  ctx.fillRect(22, 62, W - 44, 3);
  // Portraits: a head and shoulders, and where the face should be, nothing.
  for (const x of [26, 136]) {
    const pg = ctx.createLinearGradient(0, 76, 0, 196);
    pg.addColorStop(0, '#8a8680');
    pg.addColorStop(1, '#b9b4aa');
    ctx.fillStyle = pg;
    ctx.fillRect(x, 76, 94, 118);
    ctx.fillStyle = '#2a2724';
    ctx.beginPath();
    ctx.ellipse(x + 47, 124, 27, 33, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 47, 196, 44, 30, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#9d988f';
    ctx.beginPath();
    ctx.ellipse(x + 47, 130, 18, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#141210';
    ctx.fillRect(x + 8, 204, 78, 7);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = 'rgba(20, 18, 16, 0.55)';
      ctx.fillRect(x + 10, 219 + i * 9, 40 + rng() * 34, 3);
    }
  }
  ctx.fillStyle = '#141210';
  ctx.font = 'bold 15px Arial, Helvetica, sans-serif';
  ctx.fillText('LAST SEEN SEPT. 26 1996', W / 2, 278);
  ctx.font = '11px Arial, Helvetica, sans-serif';
  ctx.fillText('IF YOU HAVE ANY INFORMATION', W / 2, 300);
  ctx.fillText('PLEASE DO NOT STOP WALKING', W / 2, 314);
  ctx.fillStyle = 'rgba(20, 18, 16, 0.45)';
  ctx.fillRect(70, 328, 116, 3);
  // Photocopier streak and staples.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.06)';
  ctx.fillRect(0, 0, 9, H);
  ctx.fillStyle = '#8e8c86';
  ctx.fillRect(30, 8, 14, 3);
  ctx.fillRect(W - 44, 8, 14, 3);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A small canvas of TV static with a rolling bar, redrawn a few times a second. */
function staticTexture() {
  const W = 64;
  const H = 48;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const img = ctx.createImageData(W, H);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  const rng = mulberry32(0x57a7);
  let roll = 0;
  const draw = () => {
    roll = (roll + 3) % H;
    const d = img.data;
    for (let y = 0; y < H; y++) {
      const bar = Math.abs(y - roll) < 4 ? 40 : 0;
      for (let x = 0; x < W; x++) {
        const v = Math.min(255, 40 + rng() * 170 + bar);
        const i = (y * W + x) * 4;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    texture.needsUpdate = true;
  };
  draw();
  return { texture, draw };
}
