import * as THREE from 'three';
import { CHUNK_SIZE, CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { CEIL_STYLE, EDGE_FLAG, LIGHT, RAMP, TILE_FLAG, ZONE, chunkKey, hIndex, keyX, keyZ, skyVariant, vIndex, wallSkyVariant } from './ChunkData.js';
import { SKY_VARIANTS } from './textures/Sky.js';

const N = CHUNK_TILES;
const LC = CONFIG.lod;
const CELL = LC.cellChunks;
const SLOTS = CELL * CELL;
const SV = LC.slotVertices;
const SI = LC.slotIndices;
const PS = LC.posScale;
const CELL_SIZE = CHUNK_SIZE * CELL;
const HALF_WALL = CONFIG.world.wallThickness / 2;
const FIELD_MAX = CONFIG.lighting.fieldMax;

/** sRGB byte → linear byte, so vertex albedo matches the (sRGB) textures once lit. */
function lin(c) {
  const s = c / 255;
  const l = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  return Math.round(l * 255);
}
const COL = Object.fromEntries(Object.entries(LC.colors).map(([k, v]) => [k, v.map(lin)]));
const lc = (v) => v.map(lin);
/**
 * Albedo per surface style (WALL_STYLE / FLOOR_STYLE / CEIL_STYLE order). Null = sky: not drawn
 * in LOD, the background (the dreamscape's haze colour) shows instead.
 */
const WALL_COL = [COL.wall, lc([226, 232, 230]), lc([200, 182, 146]), lc([130, 128, 122]), null, null, null, lc([206, 207, 205]), null, lc([128, 140, 132]), lc([196, 194, 186]), lc([226, 228, 226]), lc([150, 156, 160])];
const FLOOR_COL = [COL.floor, lc([176, 206, 210]), lc([112, 44, 38]), lc([74, 108, 46]), lc([146, 144, 138]), lc([62, 62, 64]), lc([22, 28, 70]), lc([62, 62, 64]), lc([112, 72, 44]), lc([170, 170, 166]), lc([128, 132, 132])];
const CEIL_COL = [COL.ceiling, lc([226, 232, 230]), lc([14, 14, 16]), null, null, null, lc([214, 208, 196]), null, lc([110, 112, 114]), lc([214, 216, 214]), lc([196, 196, 190])];
/** Marks a quad as dreamscape sky (see LodWriter._vert). */
const SKY = 2;
/** Sky quad colour: the variant in the red channel (0, 80, 160, 240). */
const SKY_RGB = [[0, 0, 0], [80, 0, 0], [160, 0, 0], [240, 0, 0]];
/** Sky light per tile in LOD (same units as the panel light). */
const DAY_LIGHT = 1.3;
const NIGHT_LIGHT = 0.35;

/**
 * Low-detail material: vertex albedo × (hemisphere ambient + baked panel light), emissive
 * panels, depth darkening, and the two-tone fog (emissive vertices fog less so distant rows of
 * lights glow through the haze).
 * @returns {THREE.ShaderMaterial}
 */
function createLodMaterial(materials) {
  const L = CONFIG.lighting;
  const hemiScale = L.hemiIntensity / Math.PI;
  const f = CONFIG.fog;
  return new THREE.ShaderMaterial({
    name: 'LOD',
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uPosScale: { value: 1 / PS },
        uSky: { value: new THREE.Color(...L.hemiSky).multiplyScalar(hemiScale) },
        uGround: { value: new THREE.Color(...L.hemiGround).multiplyScalar(hemiScale) },
        uAmbient: { value: new THREE.Color(...L.ambient).multiplyScalar(L.ambientIntensity) },
        uPanel: { value: new THREE.Color(...L.panelColor).add(new THREE.Color(...L.bounceColor).multiplyScalar(L.bounceStrength)) },
        uLightScale: { value: FIELD_MAX * L.fieldIntensity },
        uEmissive: { value: L.panelBrightness },
        uPanelFog: { value: f.panelFogScale },
        uDepthDark: { value: CONFIG.materials.depthDarkenPerMeter },
        uDepthMax: { value: CONFIG.materials.depthDarkenMax },
        uFogFar: { value: new THREE.Color(...f.farColor) },
        uFogRamp: { value: new THREE.Vector2(...f.farRamp) },
      },
    ]),
    vertexShader: /* glsl */ `
      uniform float uPosScale;
      attribute vec4 aColor;
      attribute vec4 aNormal;
      varying vec3 vAlbedo;
      varying float vLight;
      varying float vEmissive;
      varying vec3 vNormalW;
      varying float vWorldY;
      varying float vFogDepth;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position * uPosScale, 1.0);
        vWorldPos = wp.xyz;
        vec4 mv = viewMatrix * wp;
        gl_Position = projectionMatrix * mv;
        vAlbedo = aColor.rgb;
        vLight = aColor.a;
        vEmissive = aNormal.w;
        vNormalW = aNormal.xyz;
        vWorldY = wp.y;
        vFogDepth = -mv.z;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSky;
      uniform vec3 uGround;
      uniform vec3 uAmbient;
      uniform vec3 uPanel;
      uniform float uLightScale;
      uniform float uEmissive;
      uniform float uPanelFog;
      uniform float uDepthDark;
      uniform float uDepthMax;
      uniform vec3 uFogFar;
      uniform vec2 uFogRamp;
      uniform vec3 fogColor;
      uniform float fogDensity;
      varying vec3 vAlbedo;
      varying float vLight;
      varying float vEmissive;
      varying vec3 vNormalW;
      varying float vWorldY;
      varying float vFogDepth;
      varying vec3 vWorldPos;
      uniform sampler2D uSkyMap;
      uniform float uSkyGain;
      void main() {
        if (vEmissive < -0.5) {
          // Dreamscape wall or ceiling: the sky, by view direction, unlit and unfogged.
          vec3 dir = normalize(vWorldPos - cameraPosition);
          float variant = floor(vAlbedo.r * 3.1875 + 0.5);
          float u = atan(dir.x, -dir.z) * 0.15915494 + 0.5;
          float v = clamp((asin(clamp(dir.y, -1.0, 1.0)) + 0.5235988) / 2.0943951, 0.004, 0.996);
          gl_FragColor = vec4(textureLod(uSkyMap, vec2(u, 1.0 - (variant + 1.0) / ${SKY_VARIANTS.toFixed(1)} + v / ${SKY_VARIANTS.toFixed(1)}), 0.0).rgb * uSkyGain, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }
        vec3 n = normalize(vNormalW);
        float hemi = n.y * 0.5 + 0.5;
        vec3 amb = mix(uGround, uSky, hemi) + uAmbient;
        vec3 lit = vAlbedo * (amb + uPanel * vLight * uLightScale);
        lit *= 1.0 - clamp(-vWorldY * uDepthDark, 0.0, uDepthMax);
        vec3 col = mix(lit, vAlbedo * uEmissive, step(0.5, vEmissive));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float depth = vFogDepth * mix(1.0, uPanelFog, step(0.5, vEmissive));
        // The density uniform carries the far blend in its integer part (see ZoneFog).
        float farBlend = floor(fogDensity);
        float dens = fogDensity - farBlend;
        float fogFactor = 1.0 - exp(-dens * dens * depth * depth);
        vec3 fogTone = mix(fogColor, mix(uFogFar, fogColor, farBlend / 63.0), smoothstep(uFogRamp.x, uFogRamp.y, fogFactor));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogTone, fogFactor);
      }
    `,
  });
}

/**
 * One merged LOD mesh covering CELL×CELL chunks. Each chunk owns a fixed slot of vertices and
 * indices; unused slots are all-degenerate triangles. Allocated once at boot.
 */
class LodCell {
  /** @param {THREE.Material} material */
  constructor(material) {
    const g = new THREE.BufferGeometry();
    this.pos = new Int16Array(SLOTS * SV * 3);
    this.col = new Uint8Array(SLOTS * SV * 4);
    this.nor = new Int8Array(SLOTS * SV * 4);
    this.idx = new Uint16Array(SLOTS * SI);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4, true).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aNormal', new THREE.BufferAttribute(this.nor, 4, true).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CELL_SIZE / 2, 6, CELL_SIZE / 2), Math.hypot(CELL_SIZE / 2, CELL_SIZE / 2, 24));
    g.boundingBox = new THREE.Box3(new THREE.Vector3(0, -20, 0), new THREE.Vector3(CELL_SIZE, 40, CELL_SIZE));
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'lodCell';
    this.mesh.matrixAutoUpdate = false;
    this.used = new Uint8Array(SLOTS);
    this.usedCount = 0;
    this.cellX = 0;
    this.cellZ = 0;
    this.key = -1;
    /** Recycled and not yet uploaded: the whole index buffer must go up, not just slots. */
    this.fresh = false;
    /** @type {THREE.BufferAttribute} */ (g.index).onUpload(() => {
      this.fresh = false;
    });
  }

  place(originX, originZ) {
    this.mesh.position.set(this.cellX * CELL_SIZE - originX, 0, this.cellZ * CELL_SIZE - originZ);
    this.mesh.updateMatrix();
    this.mesh.updateMatrixWorld(true);
  }

  /** Mark a slot's ranges for upload. */
  flush(slot) {
    const g = this.mesh.geometry;
    const vb = slot * SV;
    for (const [name, size] of ATTRS) {
      const a = g.getAttribute(name);
      a.addUpdateRange(vb * size, SV * size);
      a.needsUpdate = true;
    }
    const ix = /** @type {THREE.BufferAttribute} */ (g.index);
    if (!this.fresh) ix.addUpdateRange(slot * SI, SI);
    ix.needsUpdate = true;
  }

}

const ATTRS = [['position', 3], ['aColor', 4], ['aNormal', 4]];

/**
 * Writes simplified chunk geometry into a cell slot. No props, no rails, walls as two quads,
 * floors/ceilings in 2×2-tile blocks, panels as emissive quads. Light is baked per vertex.
 */
class LodWriter {
  constructor() {
    /** @type {LodCell|null} */
    this.cell = null;
    this.base = 0;
    this.v = 0;
    this.i = 0;
    this.ox = 0;
    this.oz = 0;
    this.overflow = 0;
  }

  begin(cell, slot, ox, oz) {
    this.cell = cell;
    this.base = slot * SV;
    this.ibase = slot * SI;
    this.v = 0;
    this.i = 0;
    this.ox = ox;
    this.oz = oz;
  }

  /**
   * Emit a quad (CCW when seen from the normal side). Light per vertex (0..FIELD_MAX).
   * @returns {boolean} false if the slot is full
   */
  quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, rgb, l0, l1, l2, l3, emissive) {
    if (this.v + 4 > SV || this.i + 6 > SI) {
      this.overflow++;
      return false;
    }
    const c = /** @type {LodCell} */ (this.cell);
    const v0 = this.base + this.v;
    this._vert(c, v0, ax, ay, az, nx, ny, nz, rgb, l0, emissive);
    this._vert(c, v0 + 1, bx, by, bz, nx, ny, nz, rgb, l1, emissive);
    this._vert(c, v0 + 2, cx, cy, cz, nx, ny, nz, rgb, l2, emissive);
    this._vert(c, v0 + 3, dx, dy, dz, nx, ny, nz, rgb, l3, emissive);
    const local = v0 - 0; // indices are absolute within the cell
    const ii = this.ibase + this.i;
    c.idx[ii] = local;
    c.idx[ii + 1] = local + 1;
    c.idx[ii + 2] = local + 2;
    c.idx[ii + 3] = local;
    c.idx[ii + 4] = local + 2;
    c.idx[ii + 5] = local + 3;
    this.v += 4;
    this.i += 6;
    return true;
  }

  _vert(c, vi, x, y, z, nx, ny, nz, rgb, light, emissive) {
    const p = vi * 3;
    c.pos[p] = Math.round((x + this.ox) * PS);
    c.pos[p + 1] = Math.round(y * PS);
    c.pos[p + 2] = Math.round((z + this.oz) * PS);
    const q = vi * 4;
    c.col[q] = rgb[0];
    c.col[q + 1] = rgb[1];
    c.col[q + 2] = rgb[2];
    c.col[q + 3] = Math.min(255, Math.round((light / FIELD_MAX) * 255));
    c.nor[q] = Math.round(nx * 127);
    c.nor[q + 1] = Math.round(ny * 127);
    c.nor[q + 2] = Math.round(nz * 127);
    // 127 = emissive panel, −127 = sky (the variant rides in the red channel).
    c.nor[q + 3] = emissive === SKY ? -127 : emissive ? 127 : 0;
  }

  /** Fill the rest of the slot's indices with degenerate triangles. */
  end() {
    const c = /** @type {LodCell} */ (this.cell);
    const deg = this.base;
    for (let k = this.i; k < SI; k++) c.idx[this.ibase + k] = deg;
  }
}

/**
 * LOD rings. Chunks between the full-detail square and the current LOD radius are drawn as
 * merged, vertex-lit geometry grouped into 4×4-chunk cells (one draw call per cell). The
 * radius follows the biome and how open the space is: in megastructure halls and the open
 * expanse it reaches 10 chunks (320 m) so the far walls exist to fade into the haze.
 */
export class LODManager {
  /**
   * @param {{
   *   chunks: import('./ChunkManager.js').ChunkManager,
   *   bake: import('./LightBake.js').LightBake,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.chunks = deps.chunks;
    this.bake = deps.bake;
    this.bus = deps.bus;
    this.material = createLodMaterial();
    this.material.uniforms.uSkyMap = deps.materials.uniforms.uSkyMap;
    this.material.uniforms.uSkyGain = deps.materials.uniforms.uSkyGain;
    this.root = new THREE.Group();
    this.root.name = 'lod';
    this.chunks.root.parent.add(this.root);
    /** @type {LodCell[]} */
    this.pool = [];
    for (let i = 0; i < LC.cellPool; i++) this.pool.push(new LodCell(this.material));
    /** @type {Map<number, LodCell>} */
    this.cells = new Map();
    /** @type {Set<number>} chunk keys that currently have LOD geometry */
    this.slots = new Set();
    /** @type {Map<number, any>} */
    this.pending = new Map();
    this.writer = new LodWriter();
    this.tileLight = new Float32Array(N * N);
    this.radius = LC.minRadius;
    this.targetRadius = LC.minRadius;
    this._shrinkTimer = 0;
    this.lodScale = 1;
    this.originX = 0;
    this.originZ = 0;
    this.overflows = 0;

    this.bus.on('chunk:loaded', (e) => this._onFullLoaded(e.data.key));
    this.bus.on('chunk:unloaded', (e) => this._onFullUnloaded(e.key));
  }

  /** @param {number} s tier LOD scale */
  setScale(s) {
    this.lodScale = s;
  }

  reset() {
    for (const cell of this.cells.values()) this._releaseCell(cell);
    this.cells.clear();
    this.slots.clear();
    this.pending.clear();
    this.radius = LC.minRadius;
    this.targetRadius = LC.minRadius;
  }

  setOrigin(originX, originZ) {
    this.originX = originX;
    this.originZ = originZ;
    for (const cell of this.cells.values()) cell.place(originX, originZ);
  }

  /**
   * Adjust the ring radius: grow immediately, shrink after a delay (no thrash at biome edges).
   * @param {number} dt
   * @param {number} biomeRadius LOD radius wanted by the biome under the player
   * @param {number} openDistance metres of open space measured by the fog raycasts
   */
  update(dt, biomeRadius, openDistance) {
    let want = biomeRadius;
    if (openDistance >= LC.openDistanceForMax) want = LC.maxRadius;
    else want = Math.max(want, Math.ceil(openDistance / CHUNK_SIZE) + 1);
    want = Math.round(Math.max(LC.minRadius, Math.min(LC.maxRadius, want * this.lodScale)));
    if (want > this.radius) {
      this.radius = want;
      this._shrinkTimer = 0;
      this.refresh(this.chunks.cx, this.chunks.cz);
    } else if (want < this.radius) {
      this._shrinkTimer += dt;
      if (this._shrinkTimer >= LC.shrinkDelay) {
        this.radius = want;
        this._shrinkTimer = 0;
        this.refresh(this.chunks.cx, this.chunks.cz);
      }
    } else {
      this._shrinkTimer = 0;
    }
  }

  /**
   * Recompute wanted LOD chunks around (cx, cz).
   * @param {number} cx @param {number} cz
   */
  refresh(cx, cz) {
    if (!Number.isFinite(cx)) return;
    const R = this.radius;
    const full = CONFIG.streaming.fullDetailRadius;
    // Release slots outside the ring (+1 hysteresis).
    for (const key of this.slots) {
      const x = keyX(key);
      const z = keyZ(key);
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz > (R + 1) * (R + 1)) this._clearSlot(key, x, z);
    }
    this.chunks.jobs.cancelWhere((j) => {
      if (j.kind !== 'lod') return false;
      const dx = j.cx - cx;
      const dz = j.cz - cz;
      if (dx * dx + dz * dz <= (R + 1) * (R + 1)) return false;
      this.pending.delete(j.key);
      return true;
    });
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dz * dz > R * R) continue;
        if (Math.abs(dx) <= full && Math.abs(dz) <= full) continue;
        const x = cx + dx;
        const z = cz + dz;
        const key = chunkKey(x, z);
        if (this.slots.has(key) || this.chunks.views.has(key)) continue;
        const dist = Math.hypot(dx, dz);
        const existing = this.pending.get(key);
        if (existing) {
          existing.priority = 10 + dist;
          continue;
        }
        const job = {
          key,
          kind: 'lod',
          priority: 10 + dist,
          iter: null,
          cancelled: false,
          cx: x,
          cz: z,
          start: () => this.chunks.generateSteps(x, z),
          finish: () => {
            this.pending.delete(key);
            if (!this.chunks.views.has(key)) this._writeSlot(x, z);
          },
        };
        this.pending.set(key, job);
        this.chunks.jobs.push(job);
      }
    }
    this.chunks.jobs.markDirty();
  }

  /** A full-detail view appeared: its LOD copy must go (it would z-fight). */
  _onFullLoaded(key) {
    if (this.slots.has(key)) this._clearSlot(key, keyX(key), keyZ(key));
    const job = this.pending.get(key);
    if (job) {
      job.cancelled = true;
      this.pending.delete(key);
    }
  }

  /** A full-detail view left: fill the hole immediately if the chunk is still in the ring. */
  _onFullUnloaded(key) {
    const x = keyX(key);
    const z = keyZ(key);
    const dx = x - this.chunks.cx;
    const dz = z - this.chunks.cz;
    if (dx * dx + dz * dz <= this.radius * this.radius && this.chunks.cache.has(key)) this._writeSlot(x, z);
  }

  /** @returns {LodCell|null} */
  _cellFor(cx, cz, create) {
    const gx = Math.floor(cx / CELL);
    const gz = Math.floor(cz / CELL);
    const key = chunkKey(gx, gz);
    let cell = this.cells.get(key);
    if (cell || !create) return cell || null;
    cell = this.pool.pop() || null;
    if (!cell) return null;
    cell.cellX = gx;
    cell.cellZ = gz;
    cell.key = key;
    cell.used.fill(0);
    cell.usedCount = 0;
    cell.idx.fill(0);
    const g = cell.mesh.geometry;
    const ix = /** @type {THREE.BufferAttribute} */ (g.index);
    ix.clearUpdateRanges();
    ix.needsUpdate = true;
    // The renderer clears ranges after each upload; until this cell's first upload the whole
    // (degenerate-filled) index buffer must go up so a recycled cell shows no stale triangles.
    cell.fresh = true;
    cell.place(this.originX, this.originZ);
    this.root.add(cell.mesh);
    this.cells.set(key, cell);
    return cell;
  }

  _releaseCell(cell) {
    this.root.remove(cell.mesh);
    this.cells.delete(cell.key);
    this.pool.push(cell);
  }

  _slotOf(cx, cz) {
    const sx = cx - Math.floor(cx / CELL) * CELL;
    const sz = cz - Math.floor(cz / CELL) * CELL;
    return sz * CELL + sx;
  }

  _clearSlot(key, cx, cz) {
    this.slots.delete(key);
    this.chunks.unpin(key);
    const cell = this._cellFor(cx, cz, false);
    if (!cell) return;
    const slot = this._slotOf(cx, cz);
    if (!cell.used[slot]) return;
    cell.used[slot] = 0;
    cell.usedCount--;
    if (cell.usedCount <= 0) {
      this._releaseCell(cell);
      return;
    }
    const base = slot * SV;
    cell.idx.fill(base, slot * SI, (slot + 1) * SI);
    this._markDirty(cell, slot);
  }

  _markDirty(cell, slot) {
    cell.flush(slot);
  }

  /** Build LOD geometry for a chunk (data must be cached). */
  _writeSlot(cx, cz) {
    const key = chunkKey(cx, cz);
    const d = this.chunks.cache.get(key);
    if (!d) return;
    const cell = this._cellFor(cx, cz, true);
    if (!cell) return;
    const slot = this._slotOf(cx, cz);
    if (!cell.used[slot]) {
      cell.used[slot] = 1;
      cell.usedCount++;
    }
    if (!this.slots.has(key)) {
      this.slots.add(key);
      this.chunks.pin(key);
    }
    const sx = slot % CELL;
    const sz = Math.floor(slot / CELL);
    const w = this.writer;
    w.begin(cell, slot, sx * CHUNK_SIZE, sz * CHUNK_SIZE);
    this.bake.bakeTiles(d, this.tileLight);
    const before = w.overflow;
    writeChunk(w, d, this.tileLight);
    w.end();
    if (w.overflow > before) this.overflows++;
    this._markDirty(cell, slot);
  }

  /** @returns {{ cells: number, slots: number, radius: number, overflows: number }} */
  stats() {
    return { cells: this.cells.size, slots: this.slots.size, radius: this.radius, overflows: this.overflows };
  }
}

/**
 * Simplified chunk geometry.
 * @param {LodWriter} w
 * @param {import('./ChunkData.js').ChunkData} d
 * @param {Float32Array} light per-tile light
 */
function writeChunk(w, d, light) {
  // Dreamscapes are lit by their sky, not panels.
  for (let t = 0; t < N * N; t++) {
    if (d.zone[t] === ZONE.DREAM) light[t] = Math.max(light[t], d.ceilStyle[t] === CEIL_STYLE.SKY0 + 2 ? NIGHT_LIGHT : DAY_LIGHT);
  }
  const lt = (x, z) => light[Math.max(0, Math.min(N - 1, z)) * N + Math.max(0, Math.min(N - 1, x))];
  // Walls (main pieces, then headers), both faces.
  lodRuns(w, d, d.hBot, d.hTop, d.hFlags, d.hStyle, true, lt);
  lodRuns(w, d, d.vBot, d.vTop, d.vFlags, d.vStyle, false, lt);
  lodRuns(w, d, d.hHead0, d.hHead1, d.hFlags, d.hStyle, true, lt);
  lodRuns(w, d, d.vHead0, d.vHead1, d.vFlags, d.vStyle, false, lt);
  // Floors and ceilings in 2×2 blocks where possible.
  for (let bz = 0; bz < N; bz += 2) {
    for (let bx = 0; bx < N; bx += 2) {
      const t0 = bz * N + bx;
      const f = d.floorA[t0];
      const c = d.ceil[t0];
      const fs = d.floorStyle[t0];
      const cs = d.ceilStyle[t0];
      let flatBlock = true;
      for (let k = 0; k < 4; k++) {
        const t = (bz + (k >> 1)) * N + bx + (k & 1);
        if (d.ramp[t] !== RAMP.NONE || d.floorA[t] !== f || d.ceil[t] !== c || d.floorStyle[t] !== fs || d.ceilStyle[t] !== cs || d.flags[t] & TILE_FLAG.VOID) flatBlock = false;
      }
      if (flatBlock) {
        const x0 = bx * TILE;
        const z0 = bz * TILE;
        const x1 = x0 + TILE * 2;
        const z1 = z0 + TILE * 2;
        const la = lt(bx, bz);
        const lb = lt(bx, bz + 1);
        const lc = lt(bx + 1, bz + 1);
        const ld = lt(bx + 1, bz);
        w.quad(x0, f, z0, x0, f, z1, x1, f, z1, x1, f, z0, 0, 1, 0, FLOOR_COL[fs] || COL.floor, la, lb, lc, ld, false);
        const cc = CEIL_COL[cs];
        if (cc) w.quad(x0, c, z0, x1, c, z0, x1, c, z1, x0, c, z1, 0, -1, 0, cc, la * 1.1, ld * 1.1, lc * 1.1, lb * 1.1, false);
        else w.quad(x0, c, z0, x1, c, z0, x1, c, z1, x0, c, z1, 0, -1, 0, SKY_RGB[skyVariant(cs)], 0, 0, 0, 0, SKY);
      } else {
        for (let k = 0; k < 4; k++) {
          const tx = bx + (k & 1);
          const tz = bz + (k >> 1);
          const t = tz * N + tx;
          if (d.flags[t] & TILE_FLAG.VOID) continue;
          const x0 = tx * TILE;
          const z0 = tz * TILE;
          const x1 = x0 + TILE;
          const z1 = z0 + TILE;
          const a = d.floorA[t];
          const b = d.floorB[t];
          const l = lt(tx, tz);
          const fc = FLOOR_COL[d.floorStyle[t]] || COL.floor;
          if (d.ramp[t] === RAMP.X) w.quad(x0, a, z0, x0, a, z1, x1, b, z1, x1, b, z0, 0, 1, 0, fc, l, l, l, l, false);
          else if (d.ramp[t] === RAMP.Z) w.quad(x0, a, z0, x0, b, z1, x1, b, z1, x1, a, z0, 0, 1, 0, fc, l, l, l, l, false);
          else w.quad(x0, a, z0, x0, a, z1, x1, a, z1, x1, a, z0, 0, 1, 0, fc, l, l, l, l, false);
          const cy = d.ceil[t];
          const cc = CEIL_COL[d.ceilStyle[t]];
          if (cc) w.quad(x0, cy, z0, x1, cy, z0, x1, cy, z1, x0, cy, z1, 0, -1, 0, cc, l, l, l, l, false);
          else w.quad(x0, cy, z0, x1, cy, z0, x1, cy, z1, x0, cy, z1, 0, -1, 0, SKY_RGB[skyVariant(d.ceilStyle[t])], 0, 0, 0, 0, SKY);
        }
      }
    }
  }
  // Diagonal walls: both faces.
  for (let i = 0; i < d.segCount; i++) {
    const ax = d.segAX[i];
    const az = d.segAZ[i];
    const bx = d.segBX[i];
    const bz = d.segBZ[i];
    const lo = d.segBot[i];
    const hi = d.segTop[i];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    const nx = -(bz - az) / len;
    const nz = (bx - ax) / len;
    const col = WALL_COL[d.segStyle[i]] || COL.wall;
    const l = lt(Math.floor((ax + bx) / 2 / TILE), Math.floor((az + bz) / 2 / TILE));
    const ox = nx * HALF_WALL;
    const oz = nz * HALF_WALL;
    w.quad(ax + ox, lo, az + oz, bx + ox, lo, bz + oz, bx + ox, hi, bz + oz, ax + ox, hi, az + oz, nx, 0, nz, col, l, l, l, l, false);
    w.quad(bx - ox, lo, bz - oz, ax - ox, lo, az - oz, ax - ox, hi, az - oz, bx - ox, hi, bz - oz, -nx, 0, -nz, col, l, l, l, l, false);
  }
  // Pillars: four side faces.
  for (let t = 0; t < N * N; t++) {
    const s = d.pillar[t];
    if (s <= 0) continue;
    const x = (t % N) * TILE;
    const z = Math.floor(t / N) * TILE;
    const lo = d.pillarBot[t];
    const hi = d.pillarTop[t];
    const l = lt(t % N, Math.floor(t / N));
    const pc = d.zone[t] === ZONE.POOL ? WALL_COL[1] : COL.wall;
    w.quad(x - s, lo, z + s, x + s, lo, z + s, x + s, hi, z + s, x - s, hi, z + s, 0, 0, 1, pc, l, l, l, l, false);
    w.quad(x + s, lo, z - s, x - s, lo, z - s, x - s, hi, z - s, x + s, hi, z - s, 0, 0, -1, pc, l, l, l, l, false);
    w.quad(x + s, lo, z + s, x + s, lo, z - s, x + s, hi, z - s, x + s, hi, z + s, 1, 0, 0, pc, l, l, l, l, false);
    w.quad(x - s, lo, z - s, x - s, lo, z + s, x - s, hi, z + s, x - s, hi, z - s, -1, 0, 0, pc, l, l, l, l, false);
  }
  // Panels last: if a slot is full, losing a few far lights is the least visible cut.
  for (let t = 0; t < N * N; t++) {
    const st = d.light[t];
    if (st === LIGHT.NONE) continue;
    const x = (t % N) * TILE + TILE / 2;
    const z = Math.floor(t / N) * TILE + TILE / 2;
    const y = d.ceil[t] - 0.02;
    const k = d.ceil[t] > 8 ? 1.8 : 1;
    const hw = 0.6 * k;
    const hd = 0.3 * k;
    let rgb = COL.panel;
    let b = 1;
    if (st === LIGHT.DEAD) b = 0.035;
    else if (st === LIGHT.FLICKER) b = 0.7;
    else if (st === LIGHT.BLUE) rgb = COL.blue;
    const tint = b === 1 ? rgb : [Math.round(rgb[0] * b), Math.round(rgb[1] * b), Math.round(rgb[2] * b)];
    w.quad(x - hw, y, z - hd, x + hw, y, z - hd, x + hw, y, z + hd, x - hw, y, z + hd, 0, -1, 0, tint, 0, 0, 0, 0, st !== LIGHT.DEAD);
  }
}

/**
 * Merge collinear wall pieces into runs and emit both faces (plus a top when the wall stops
 * short of the ceiling, e.g. terrace partitions seen from above).
 */
function lodRuns(w, d, botArr, topArr, flagArr, styleArr, horizontal, lt) {
  const idx = horizontal ? hIndex : vIndex;
  for (let line = 0; line < N; line++) {
    let a = 0;
    while (a < N) {
      const e = horizontal ? idx(a, line) : idx(line, a);
      const bot = botArr[e];
      const top = topArr[e];
      if (top - bot <= 0.01) { a++; continue; }
      const style = styleArr[e];
      const sA = style & 15;
      const sB = style >> 4;
      // Sky faces carry their variant instead of an albedo.
      const colA = WALL_COL[sA] || SKY_RGB[wallSkyVariant(sA)];
      const colB = WALL_COL[sB] || SKY_RGB[wallSkyVariant(sB)];
      const fxA = WALL_COL[sA] ? false : SKY;
      const fxB = WALL_COL[sB] ? false : SKY;
      let a1 = a;
      while (a1 + 1 < N && a1 + 1 - a < LC.maxRun) {
        const e2 = horizontal ? idx(a1 + 1, line) : idx(line, a1 + 1);
        if (botArr[e2] !== bot || topArr[e2] !== top || styleArr[e2] !== style) break;
        a1++;
      }
      const s0 = a * TILE;
      const s1 = (a1 + 1) * TILE;
      const L = line * TILE;
      // Light on each side: the tile on that side (clamped inside the chunk).
      const la0 = horizontal ? lt(a, line - 1) : lt(line - 1, a);
      const la1 = horizontal ? lt(a1, line - 1) : lt(line - 1, a1);
      const lb0 = horizontal ? lt(a, line) : lt(line, a);
      const lb1 = horizontal ? lt(a1, line) : lt(line, a1);
      if (horizontal) {
        // Face toward −Z (north side) and +Z (south side).
        w.quad(s1, bot, L - HALF_WALL, s0, bot, L - HALF_WALL, s0, top, L - HALF_WALL, s1, top, L - HALF_WALL, 0, 0, -1, colA, la1, la0, la0, la1, fxA);
        w.quad(s0, bot, L + HALF_WALL, s1, bot, L + HALF_WALL, s1, top, L + HALF_WALL, s0, top, L + HALF_WALL, 0, 0, 1, colB, lb0, lb1, lb1, lb0, fxB);
      } else {
        w.quad(L - HALF_WALL, bot, s0, L - HALF_WALL, bot, s1, L - HALF_WALL, top, s1, L - HALF_WALL, top, s0, -1, 0, 0, colA, la0, la1, la1, la0, fxA);
        w.quad(L + HALF_WALL, bot, s1, L + HALF_WALL, bot, s0, L + HALF_WALL, top, s0, L + HALF_WALL, top, s1, 1, 0, 0, colB, lb1, lb0, lb0, lb1, fxB);
      }
      // Top cap for walls that don't reach the ceiling.
      const tile = horizontal ? Math.min(N - 1, line) * N + a : a * N + Math.min(N - 1, line);
      const capCol = WALL_COL[sA] || WALL_COL[sB];
      if (capCol && !(flagArr[e] & EDGE_FLAG.NO_STAIN) && top < d.ceil[tile] - 0.05) {
        if (horizontal) w.quad(s0, top, L - HALF_WALL, s0, top, L + HALF_WALL, s1, top, L + HALF_WALL, s1, top, L - HALF_WALL, 0, 1, 0, capCol, lb0, lb0, lb1, lb1, false);
        else w.quad(L - HALF_WALL, top, s0, L - HALF_WALL, top, s1, L + HALF_WALL, top, s1, L + HALF_WALL, top, s0, 0, 1, 0, capCol, lb0, lb1, lb1, lb0, false);
      }
      a = a1 + 1;
    }
  }
}
