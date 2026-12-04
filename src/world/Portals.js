import * as THREE from 'three';
import { CHUNK_SIZE, CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { ANOMALY, NARROW_WIDTH } from './ChunkData.js';

const N = CHUNK_TILES;
const A = CONFIG.anomalies;
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
const _teleport = { dx: 0, dz: 0, kind: '' };
const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _q4 = new THREE.Vector4();
const _qq = new THREE.Vector4();

/** @param {number} x @param {number} z */
function yawOf(x, z) {
  return Math.atan2(-x, -z);
}

/**
 * Impossible space.
 *
 * The Loop: entering the trigger tile of the zig-zag corridor jumps you back exactly one period.
 * The geometry and lights repeat with that period and every sight line breaks at a corner within
 * it, so nothing on screen changes. You just never reach the end.
 *
 * The Small Door: a closet door that opens onto a megastructure hall hundreds of metres away. When
 * you get near, the hall's chunks are prefetched and rendered live into the doorway (a second
 * camera, transformed from yours, clipped at the far doorway). Cross the door plane and you are
 * there, with your position and heading carried across. Turn around and the doorway behind you
 * leads somewhere else entirely.
 */
export class Portals {
  /**
   * @param {{
   *   world: import('./World.js').World,
   *   renderer: import('../render/Renderer.js').Renderer,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.world = deps.world;
    this.renderer = deps.renderer;
    this.bus = deps.bus;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: true });
    this.cam = new THREE.PerspectiveCamera();
    this.cam.matrixAutoUpdate = false;
    this.cam.matrixWorldAutoUpdate = false;
    /** Destination doorway plane (becomes the portal camera's oblique near plane). */
    this.clip = new THREE.Plane();
    this.res = new THREE.Vector2(1, 1);
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(NARROW_WIDTH, 2.0).translate(0, 1.0, 0),
      new THREE.ShaderMaterial({
        uniforms: { map: { value: this.rt.texture }, res: { value: this.res } },
        vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `
          uniform sampler2D map; uniform vec2 res;
          void main(){
            gl_FragColor = texture2D(map, gl_FragCoord.xy / res);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        depthWrite: true,
      }),
    );
    this.quad.visible = false;
    this.quad.frustumCulled = false;
    this.renderer.scene.add(this.quad);
    /** @type {Map<number, { hall: any, tx: number, tz: number, side: number } | null>} */
    this.dest = new Map();
    /** Door currently near the player (or null). */
    /** @type {null | { key: number, dsx: number, dsz: number, nsx: number, nsz: number, ddx: number, ddz: number, ndx: number, ndz: number, phi: number }} */
    this.near = null;
    this._prevSide = 0;
    this._renderThisFrame = false;
    this.renderer.preRender.push(() => this._render());
    this.bus.on('render:resize', () => this._resize());
    this._resize();
  }

  reset() {
    this.dest.clear();
    this.near = null;
    this.quad.visible = false;
    this.world.chunks.extraFocus.length = 0;
  }

  _resize() {
    const size = this.renderer.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.res.copy(size);
    this.rt.setSize(Math.max(4, Math.floor(size.x * A.portalResolutionScale)), Math.max(4, Math.floor(size.y * A.portalResolutionScale)));
  }

  /**
   * Where a small door leads: a doorway in the nearest hall, on the side facing the door.
   * @param {import('./ChunkData.js').ChunkData} d
   */
  _destinationFor(d) {
    if (this.dest.has(d.key)) return this.dest.get(d.key);
    const regions = this.world.regions;
    const sx = d.cx * N + Math.floor(d.portal.doorX / TILE);
    const sz = d.cz * N + Math.floor(d.portal.doorZ / TILE);
    const hall = regions ? regions.nearestHall(sx, sz, A.smallDoorSearchRegions) : null;
    let out = null;
    if (hall) {
      const hcx = (hall.x0 + hall.x1) / 2;
      const hcz = (hall.z0 + hall.z1) / 2;
      const vx = sx - hcx;
      const vz = sz - hcz;
      // Try sides in order of how directly they face the door.
      const order = [0, 1, 2, 3].sort((a, b) => (DX[b] * vx + DZ[b] * vz) - (DX[a] * vx + DZ[a] * vz));
      for (const side of order) {
        const horizontal = side === 0 || side === 2;
        const len = horizontal ? hall.x1 - hall.x0 : hall.z1 - hall.z0;
        let best = null;
        let bestD = Infinity;
        for (let i = 2; i < len - 2; i++) {
          const tx = horizontal ? hall.x0 + i : side === 1 ? hall.x1 - 1 : hall.x0;
          const tz = horizontal ? (side === 0 ? hall.z0 : hall.z1 - 1) : hall.z0 + i;
          if (!regions.hallDoorwayAt(hall, tx, tz, side)) continue;
          const dd = Math.abs(i - len / 2);
          if (dd < bestD) { bestD = dd; best = { hall, tx, tz, side }; }
        }
        if (best) { out = best; break; }
      }
    }
    this.dest.set(d.key, out);
    return out;
  }

  /**
   * Fixed-step checks: loop triggers, small-door prefetch and crossing.
   * @param {import('../player/PlayerController.js').PlayerController} player
   */
  update(player) {
    const w = this.world;
    const g = w.grid;
    const p = player.position;
    const tx = g.tileX(p.x);
    const tz = g.tileZ(p.z);
    const cx = Math.floor(tx / N);
    const cz = Math.floor(tz / N);
    const ox = w.origin.x;
    const oz = w.origin.z;
    let nearest = null;
    let nearestD = A.smallDoorPrefetchRadius;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const d = g.chunk(cx + dx, cz + dz);
        if (!d || !d.portal.active) continue;
        if (d.anomalyType === ANOMALY.LOOP && dx === 0 && dz === 0) {
          const local = (tz - cz * N) * N + (tx - cx * N);
          if (local === d.portal.path[d.portal.triggerIndex]) {
            player.translate(d.portal.offsetX, d.portal.offsetZ);
            _teleport.dx = d.portal.offsetX;
            _teleport.dz = d.portal.offsetZ;
            _teleport.kind = 'loop';
            this.bus.emit('player:teleport', _teleport);
            return;
          }
        } else if (d.anomalyType === ANOMALY.SMALL_DOOR) {
          const dsx = d.cx * CHUNK_SIZE + d.portal.doorX - ox;
          const dsz = d.cz * CHUNK_SIZE + d.portal.doorZ - oz;
          const dist = Math.hypot(p.x - dsx, p.z - dsz);
          if (dist < nearestD) {
            nearestD = dist;
            nearest = d;
          }
        }
      }
    }
    if (!nearest) {
      if (this.near) {
        this.near = null;
        this.quad.visible = false;
        w.chunks.extraFocus.length = 0;
      }
      return;
    }
    const dest = this._destinationFor(nearest);
    if (!dest) return;
    const prevKey = this.near ? this.near.key : -1;
    const n = this._frame(nearest, dest);
    // Prefetch the far hall so the portal has something to show and the arrival is instant.
    if (prevKey !== nearest.key) {
      w.chunks.extraFocus.length = 0;
      w.chunks.extraFocus.push({ cx: Math.floor((n.ddx + ox) / CHUNK_SIZE), cz: Math.floor((n.ddz + oz) / CHUNK_SIZE), radius: A.portalPrefetchRadius });
      w.chunks.refresh(w.chunks.cx, w.chunks.cz);
      this._prevSide = (p.x - n.dsx) * n.nsx + (p.z - n.dsz) * n.nsz;
    }
    this.near = n;
    // Crossing the door plane (inside the opening) carries you through.
    const side = (p.x - n.dsx) * n.nsx + (p.z - n.dsz) * n.nsz;
    const lateral = Math.abs((p.x - n.dsx) * -n.nsz + (p.z - n.dsz) * n.nsx);
    if (this._prevSide < 0 && side >= 0 && lateral < NARROW_WIDTH / 2 + 0.1) {
      const rx = p.x - n.dsx;
      const rz = p.z - n.dsz;
      const c = Math.cos(n.phi);
      const s = Math.sin(n.phi);
      const nx = n.ddx + rx * c + rz * s;
      const nz = n.ddz - rx * s + rz * c;
      const beforeX = p.x;
      const beforeZ = p.z;
      player.teleport(nx, nz, n.phi);
      _teleport.dx = nx - beforeX;
      _teleport.dz = nz - beforeZ;
      _teleport.kind = 'smallDoor';
      this.near = null;
      this.quad.visible = false;
      w.chunks.extraFocus.length = 0;
      w.fog.fog.density = A.portalFog;
      w.fog.density = A.portalFog;
      this.bus.emit('player:teleport', _teleport);
      return;
    }
    this._prevSide = side;
  }

  /** Source door and destination doorway frames in scene-local coordinates. */
  _frame(d, dest) {
    const o = this.world.origin;
    const dsx = d.cx * CHUNK_SIZE + d.portal.doorX - o.x;
    const dsz = d.cz * CHUNK_SIZE + d.portal.doorZ - o.z;
    const nsx = d.portal.doorDirX;
    const nsz = d.portal.doorDirZ;
    // Destination: middle of the doorway edge, looking into the hall.
    const ddx = dest.tx * TILE + TILE / 2 + DX[dest.side] * (TILE / 2) - o.x;
    const ddz = dest.tz * TILE + TILE / 2 + DZ[dest.side] * (TILE / 2) - o.z;
    const ndx = -DX[dest.side];
    const ndz = -DZ[dest.side];
    // Reused every step (no allocation in the fixed update).
    const f = this._frameObj || (this._frameObj = { key: 0, dsx: 0, dsz: 0, nsx: 0, nsz: 0, ddx: 0, ddz: 0, ndx: 0, ndz: 0, phi: 0 });
    f.key = d.key;
    f.dsx = dsx;
    f.dsz = dsz;
    f.nsx = nsx;
    f.nsz = nsz;
    f.ddx = ddx;
    f.ddz = ddz;
    f.ndx = ndx;
    f.ndz = ndz;
    f.phi = yawOf(ndx, ndz) - yawOf(nsx, nsz);
    return f;
  }

  /** Called every rendered frame before the main render. */
  _render() {
    const n = this.near;
    if (!n) return;
    const r = this.renderer;
    const cam = r.camera;
    // Only when the doorway is roughly on screen and close enough to matter.
    _v.set(n.dsx - cam.position.x, 0, n.dsz - cam.position.z);
    const dist = _v.length();
    cam.getWorldDirection(_fwd);
    const facing = dist < 1.5 || (_v.x * _fwd.x + _v.z * _fwd.z) / dist > 0.2;
    const looking = (cam.position.x - n.dsx) * n.nsx + (cam.position.z - n.dsz) * n.nsz < 0;
    if (!facing || !looking || dist > A.portalRenderDistance) {
      this.quad.visible = false;
      return;
    }
    // Portal quad sits just inside the opening, facing back into the closet.
    const y = this.world.grid.floorAt(n.dsx - n.nsx * 0.3, n.dsz - n.nsz * 0.3);
    this.quad.position.set(n.dsx + n.nsx * 0.02, y, n.dsz + n.nsz * 0.02);
    this.quad.rotation.set(0, yawOf(-n.nsx, -n.nsz) + Math.PI, 0);
    this.quad.updateMatrixWorld(true);
    // Portal camera = T(dest) · Ry(φ) · T(−src) · camera.
    _t.makeTranslation(-n.dsx, 0, -n.dsz);
    _r.makeRotationY(n.phi);
    _m.makeTranslation(n.ddx, 0, n.ddz).multiply(_r).multiply(_t);
    this.cam.matrixWorld.multiplyMatrices(_m, cam.matrixWorld);
    this.cam.matrixWorldInverse.copy(this.cam.matrixWorld).invert();
    this.cam.projectionMatrix.copy(cam.projectionMatrix);
    // Oblique near plane at the destination doorway (Lengyel): geometry between the portal
    // camera and the doorway (the outside of the hall wall) is clipped by the projection itself,
    // so no clipping-plane shader variants are ever compiled.
    this.clip.normal.set(n.ndx, 0, n.ndz);
    this.clip.constant = -(n.ndx * n.ddx + n.ndz * n.ddz);
    this.clip.applyMatrix4(this.cam.matrixWorldInverse);
    _q4.set(this.clip.normal.x, this.clip.normal.y, this.clip.normal.z, this.clip.constant);
    const pm = this.cam.projectionMatrix.elements;
    _qq.set(
      (Math.sign(_q4.x) + pm[8]) / pm[0],
      (Math.sign(_q4.y) + pm[9]) / pm[5],
      -1,
      (1 + pm[10]) / pm[14],
    );
    _q4.multiplyScalar(2 / _q4.dot(_qq));
    pm[2] = _q4.x;
    pm[6] = _q4.y;
    pm[10] = _q4.z + 1;
    pm[14] = _q4.w;
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    const gl = r.renderer;
    const scene = r.scene;
    const fog = /** @type {import('./FogController.js').ZoneFog} */ (scene.fog);
    const oldDensity = fog.plainDensity;
    fog.density = A.portalFog;
    this.quad.visible = false;
    gl.setRenderTarget(this.rt);
    gl.clear();
    gl.render(scene, this.cam);
    gl.setRenderTarget(null);
    fog.density = oldDensity;
    this.quad.visible = true;
  }
}
