import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';
import { mulberry32 } from '../core/rng.js';
import { NARROW_WIDTH, PROP } from './ChunkData.js';
import { canvasTexture, makeCanvas, tileFbm } from './textures/noise.js';

const P = CONFIG.props;

/**
 * Give every vertex of a geometry one colour and strip UVs so pieces merge cleanly.
 * @param {THREE.BufferGeometry} g
 * @param {number[]} rgb linear colour
 */
export function paint(g, rgb) {
  const n = g.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set(rgb, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}

/** @param {THREE.BufferGeometry[]} parts */
function merge(parts) {
  const g = /** @type {THREE.BufferGeometry} */ (mergeGeometries(parts, false));
  g.computeBoundingSphere();
  return g;
}

/**
 * A slightly worn office chair: five-star base, gas lift, padded seat and back, armrests.
 * Front faces −Z.
 */
export function chairGeometry() {
  const dark = P.chairColor;
  const fab = P.chairFabric;
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const leg = new THREE.BoxGeometry(0.32, 0.035, 0.05).translate(0.16, 0.085, 0).rotateY(a);
    parts.push(paint(leg, dark));
    const caster = new THREE.CylinderGeometry(0.025, 0.025, 0.03, 8).rotateX(Math.PI / 2)
      .translate(0.3, 0.03, 0).rotateY(a);
    parts.push(paint(caster, dark));
  }
  parts.push(paint(new THREE.CylinderGeometry(0.03, 0.035, 0.34, 10).translate(0, 0.27, 0), [0.25, 0.25, 0.26]));
  parts.push(paint(new THREE.BoxGeometry(0.5, 0.08, 0.48, 2, 1, 2).translate(0, 0.48, 0), fab));
  parts.push(paint(new THREE.BoxGeometry(0.46, 0.56, 0.07, 2, 2, 1).rotateX(-0.12).translate(0, 0.82, 0.25), fab));
  parts.push(paint(new THREE.BoxGeometry(0.06, 0.2, 0.06).translate(0, 0.62, 0.22), dark));
  for (const s of [-1, 1]) {
    parts.push(paint(new THREE.BoxGeometry(0.035, 0.2, 0.035).translate(s * 0.27, 0.6, 0.02), dark));
    parts.push(paint(new THREE.BoxGeometry(0.06, 0.03, 0.26).translate(s * 0.27, 0.71, 0.0), dark));
  }
  return merge(parts);
}

/** The bright red door that doesn't open: slab, frame, handle, kick plate. Front −Z. */
function redDoorGeometry() {
  const parts = [];
  parts.push(paint(new THREE.BoxGeometry(0.92, 2.04, 0.045).translate(0, 1.02, -0.03), P.redDoor));
  parts.push(paint(new THREE.BoxGeometry(0.07, 2.12, 0.07).translate(-0.495, 1.06, -0.035), P.redFrame));
  parts.push(paint(new THREE.BoxGeometry(0.07, 2.12, 0.07).translate(0.495, 1.06, -0.035), P.redFrame));
  parts.push(paint(new THREE.BoxGeometry(1.06, 0.07, 0.07).translate(0, 2.085, -0.035), P.redFrame));
  parts.push(paint(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 10).rotateZ(Math.PI / 2).translate(0.33, 1.0, -0.09), [0.55, 0.53, 0.5]));
  parts.push(paint(new THREE.BoxGeometry(0.05, 0.12, 0.04).translate(0.36, 1.0, -0.06), [0.5, 0.48, 0.45]));
  parts.push(paint(new THREE.BoxGeometry(0.84, 0.22, 0.006).translate(0, 0.14, -0.055), [0.45, 0.43, 0.4]));
  return merge(parts);
}

/** A wall outlet, uncomfortably high up. Front −Z. */
function outletGeometry() {
  const parts = [];
  parts.push(paint(new THREE.BoxGeometry(0.075, 0.12, 0.01).translate(0, 0, -0.005), P.outlet));
  for (const y of [0.028, -0.028]) {
    parts.push(paint(new THREE.BoxGeometry(0.005, 0.016, 0.004).translate(-0.011, y, -0.011), [0.05, 0.05, 0.05]));
    parts.push(paint(new THREE.BoxGeometry(0.005, 0.02, 0.004).translate(0.011, y, -0.011), [0.05, 0.05, 0.05]));
    parts.push(paint(new THREE.BoxGeometry(0.008, 0.008, 0.004).translate(0, y - 0.015, -0.011), [0.05, 0.05, 0.05]));
  }
  return merge(parts);
}

/**
 * The Small Door prop: a 2 m wall section (wallpaper) with a narrow opening, a painted frame and
 * a door leaf standing open into the vestibule. Returns [wallpaper panel, frame+leaf].
 * Spans local x ∈ [−1, 1]; the opening is centred; the leaf swings toward −Z.
 */
function smallDoorGeometries() {
  const w = NARROW_WIDTH;
  const side = (2 - w) / 2;
  const t = CONFIG.world.wallThickness;
  const doorH = 2.0;
  const panel = merge([
    paint(new THREE.BoxGeometry(side, 1, t).translate(-1 + side / 2, 0.5, 0), [1, 1, 1]),
    paint(new THREE.BoxGeometry(side, 1, t).translate(1 - side / 2, 0.5, 0), [1, 1, 1]),
  ]);
  const top = merge([paint(new THREE.BoxGeometry(w, 1, t).translate(0, 0.5, 0), [1, 1, 1])]);
  const paintC = P.doorPaint;
  const frame = [];
  frame.push(paint(new THREE.BoxGeometry(0.05, doorH, t + 0.03).translate(-w / 2 - 0.025, doorH / 2, 0), paintC));
  frame.push(paint(new THREE.BoxGeometry(0.05, doorH, t + 0.03).translate(w / 2 + 0.025, doorH / 2, 0), paintC));
  frame.push(paint(new THREE.BoxGeometry(w + 0.1, 0.05, t + 0.03).translate(0, doorH + 0.025, 0), paintC));
  const leaf = new THREE.BoxGeometry(w - 0.04, doorH - 0.02, 0.04).translate((w - 0.04) / 2, doorH / 2, 0);
  leaf.rotateY(-1.85).translate(-w / 2 + 0.02, 0, -t / 2);
  frame.push(paint(leaf, [0.5, 0.49, 0.45]));
  frame.push(paint(new THREE.SphereGeometry(0.03, 8, 6).translate(w - 0.12, 1.0, -0.04).rotateY(-1.85).translate(-w / 2 + 0.02, 0, -t / 2), [0.6, 0.58, 0.52]));
  return { panel, top, frame: merge(frame), doorH };
}

/** A dark damp stain decal (alpha texture). */
function stainTexture(anisotropy) {
  const S = 256;
  const { canvas, ctx, img, data } = makeCanvas(S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x / S - 0.5;
      const dy = y / S - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      const n = tileFbm(0x57a2, x, y, S, 6, 4);
      const a = Math.max(0, Math.min(1, (1 - r - (n - 0.5) * 0.9) * 2.2));
      const ring = Math.abs(1 - r - (n - 0.5) * 0.9 - 0.05) < 0.04 ? 0.25 : 0;
      const i = (y * S + x) * 4;
      data[i] = 38;
      data[i + 1] = 27;
      data[i + 2] = 12;
      data[i + 3] = Math.round(Math.min(1, a * 0.62 + ring) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = canvasTexture(canvas, true, anisotropy);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/**
 * Pools of prop meshes built once at boot and lent to chunks as they load. Props are parented
 * to their chunk's group, so they move with it on floating-origin shifts.
 */
export class Props {
  /**
   * @param {{ materials: import('./Materials.js').Materials, bus: import('../core/EventBus.js').EventBus, anisotropy: number }} deps
   */
  constructor(deps) {
    const mats = deps.materials;
    this.stainMat = new THREE.MeshStandardMaterial({
      map: stainTexture(deps.anisotropy),
      transparent: true,
      depthWrite: false,
      roughness: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mats.patch(this.stainMat, 'stain', '#include <map_fragment>', null, 0.85, 0.5);
    const chair = chairGeometry();
    const red = redDoorGeometry();
    const outlet = outletGeometry();
    const stain = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const small = smallDoorGeometries();

    /** @type {Record<number, THREE.Object3D[]>} */
    this.free = { [PROP.CHAIR]: [], [PROP.RED_DOOR]: [], [PROP.OUTLET]: [], [PROP.STAIN]: [], [PROP.SMALL_DOOR]: [] };
    const make = (type, count, build) => {
      for (let i = 0; i < count; i++) {
        const o = build();
        o.userData.propType = type;
        o.matrixAutoUpdate = false;
        this.free[type].push(o);
      }
    };
    make(PROP.CHAIR, P.pool.chair, () => {
      const m = new THREE.Mesh(chair, mats.prop);
      m.castShadow = true;
      return m;
    });
    make(PROP.RED_DOOR, P.pool.redDoor, () => new THREE.Mesh(red, mats.prop));
    make(PROP.OUTLET, P.pool.outlet, () => new THREE.Mesh(outlet, mats.prop));
    make(PROP.STAIN, P.pool.stain, () => {
      const m = new THREE.Mesh(stain, this.stainMat);
      m.renderOrder = 1;
      return m;
    });
    make(PROP.SMALL_DOOR, P.pool.smallDoor, () => {
      const g = new THREE.Group();
      const panel = new THREE.Mesh(small.panel, mats.wall);
      panel.name = 'panel';
      const top = new THREE.Mesh(small.top, mats.wall);
      top.name = 'top';
      top.position.y = small.doorH;
      const frame = new THREE.Mesh(small.frame, mats.prop);
      g.add(panel, top, frame);
      return g;
    });
    /** @type {Map<number, THREE.Object3D[]>} props lent to each chunk view key */
    this.lent = new Map();
    this._rng = mulberry32(0x5741);

    deps.bus.on('chunk:loaded', (e) => this._attach(e.view, e.data));
    deps.bus.on('chunk:unloaded', (e) => this._detach(e.key));
  }

  /**
   * @param {import('./ChunkView.js').ChunkView} view
   * @param {import('./ChunkData.js').ChunkData} d
   */
  _attach(view, d) {
    let list = this.lent.get(d.key);
    if (!list) {
      list = [];
      this.lent.set(d.key, list);
    }
    for (let i = 0; i < d.propCount; i++) {
      const type = d.propType[i];
      const pool = this.free[type];
      if (!pool || !pool.length) continue;
      const o = /** @type {THREE.Object3D} */ (pool.pop());
      o.position.set(d.propX[i], d.propY[i], d.propZ[i]);
      o.rotation.set(0, d.propRot[i], 0);
      o.scale.set(1, 1, 1);
      if (type === PROP.STAIN) {
        const s = P.stainSize[0] + ((i * 0.618 + d.cx * 0.37) % 1) * (P.stainSize[1] - P.stainSize[0]);
        o.scale.set(s, 1, s * (0.7 + ((d.cz * 0.21 + i) % 1) * 0.5));
      }
      if (type === PROP.SMALL_DOOR) {
        const h = d.propH[i];
        const panel = o.getObjectByName('panel');
        const top = o.getObjectByName('top');
        if (panel) { panel.scale.set(1, h, 1); panel.updateMatrix(); }
        if (top) { top.scale.set(1, Math.max(0.01, h - 2.0), 1); top.updateMatrix(); }
        o.traverse((c) => { c.matrixAutoUpdate = false; c.updateMatrix(); });
      }
      o.updateMatrix();
      view.group.add(o);
      o.updateMatrixWorld(true);
      list.push(o);
    }
  }

  /** @param {number} key */
  _detach(key) {
    const list = this.lent.get(key);
    if (!list) return;
    for (const o of list) {
      if (o.parent) o.parent.remove(o);
      this.free[o.userData.propType].push(o);
    }
    list.length = 0;
  }
}
