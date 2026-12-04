import * as THREE from 'three';
import { CHUNK_SIZE, CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { CEIL_STYLE, EDGE, EDGE_FLAG, LIGHT, RAMP, TILE_FLAG, WALL_STYLE, ZONE, hIndex, isSkyCeiling, vIndex } from './ChunkData.js';

const N = CHUNK_TILES;
const H = CONFIG.world.wallThickness / 2;
/** Wall ends are pulled 2 mm inside perpendicular walls so faces never become coplanar. */
const CORNER = H - 0.002;
/** Long walls are split so the breathing wobble keeps enough vertices per metre. */
const MAX_RUN = 4;
const STEP_RISE = 0.19;
const MIN_PIECE = 0.01;
const WATER = CONFIG.zones.pool.waterDepth;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _rot = [0, Math.PI / 2, Math.PI, Math.PI * 1.5].map((a) => new THREE.Quaternion().setFromAxisAngle(_yAxis, a));

/**
 * Shared base geometries, built once at boot. Per-view geometries reuse their buffers and only
 * add their own per-instance attributes, so pooling costs no extra vertex uploads.
 */
export class ChunkGeometries {
  constructor() {
    const [segH, segV] = CONFIG.materials.wallSegments;
    /** Plain box for everyday walls (12 triangles). */
    this.wallBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    /** Subdivided box, swapped in near the player only while the wallpaper "breathes". */
    this.wallBoxHigh = new THREE.BoxGeometry(1, 1, 1, segH, segV, segH).translate(0, 0.5, 0);
    this.ceilingQuad = new THREE.PlaneGeometry(TILE, TILE).rotateX(Math.PI / 2);
    this.panelQuad = new THREE.PlaneGeometry(1.2, 0.6).rotateX(Math.PI / 2);
    this.railBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    /** Round pool column: unit diameter like the pillar box, a flared foot and head. */
    const shaft = new THREE.LatheGeometry([
      new THREE.Vector2(0.58, 0), new THREE.Vector2(0.58, 0.02), new THREE.Vector2(0.5, 0.05),
      new THREE.Vector2(0.5, 0.95), new THREE.Vector2(0.58, 0.98), new THREE.Vector2(0.58, 1),
    ], 22);
    shaft.computeVertexNormals();
    this.column = shaft;
  }
}

/**
 * Make a geometry that shares `base`'s buffers plus a per-instance attribute (fresh, or an
 * existing one so two geometry variants can share the same instance data).
 * @param {THREE.BufferGeometry} base
 * @param {string} name
 * @param {number} count
 * @param {number} size
 * @param {THREE.InstancedBufferAttribute} [attr]
 */
function sharedGeometry(base, name, count, size, attr) {
  const g = new THREE.BufferGeometry();
  g.setIndex(base.index);
  for (const k in base.attributes) g.setAttribute(k, base.attributes[k]);
  if (!attr) {
    attr = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    attr.setUsage(THREE.DynamicDrawUsage);
  }
  g.setAttribute(name, attr);
  return g;
}

/**
 * One pooled full-detail chunk: InstancedMeshes for walls, pillars, ceiling tiles, light panels
 * and rails, plus one merged floor mesh. All buffers are allocated at boot; `build` only
 * rewrites them, so streaming never creates geometry.
 */
export class ChunkView {
  /**
   * @param {import('./Materials.js').Materials} materials
   * @param {ChunkGeometries} geos
   */
  constructor(materials, geos) {
    const S = CONFIG.streaming;
    this.group = new THREE.Group();
    this.group.name = 'chunk';
    this.group.matrixAutoUpdate = false;
    /** @type {import('./ChunkData.js').ChunkData | null} */
    this.data = null;
    this.key = -1;

    this.wallGeoLow = sharedGeometry(geos.wallBox, 'aInfo', S.maxWalls, 4);
    this.wallGeoHigh = sharedGeometry(geos.wallBoxHigh, 'aInfo', S.maxWalls, 4,
      /** @type {THREE.InstancedBufferAttribute} */ (this.wallGeoLow.getAttribute('aInfo')));
    this.walls = new THREE.InstancedMesh(this.wallGeoLow, materials.wall, S.maxWalls);
    this.highDetail = false;
    this.pillars = new THREE.InstancedMesh(sharedGeometry(geos.wallBox, 'aInfo', S.maxPillars, 4), materials.wall, S.maxPillars);
    this.columns = new THREE.InstancedMesh(sharedGeometry(geos.column, 'aInfo', S.maxPillars, 4), materials.wall, S.maxPillars);
    this.ceilGeo = sharedGeometry(geos.ceilingQuad, 'aStyle', N * N, 1);
    this.ceiling = new THREE.InstancedMesh(this.ceilGeo, materials.ceiling, N * N);
    this.panels = new THREE.InstancedMesh(geos.panelQuad, materials.panel, S.maxPanels);
    this.rails = new THREE.InstancedMesh(geos.railBox, materials.rail, S.maxRails);
    /** @type {THREE.InstancedMesh[]} */
    this.instanced = [this.walls, this.pillars, this.columns, this.ceiling, this.panels, this.rails];
    for (const m of this.instanced) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.matrixAutoUpdate = false;
      m.count = 0;
      m.visible = false;
      m.boundingSphere = new THREE.Sphere();
      this.group.add(m);
    }
    this.ceiling.setColorAt(0, _c.setRGB(1, 1, 1));
    this.panels.setColorAt(0, _c.setRGB(1, 1, 1));
    this.ceiling.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.panels.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.walls.castShadow = true;
    this.pillars.castShadow = true;
    this.columns.castShadow = true;
    this.walls.receiveShadow = true;
    this.pillars.receiveShadow = true;
    this.columns.receiveShadow = true;

    // Merged floor: preallocated quads, drawRange trimmed per chunk.
    const q = S.floorMaxQuads;
    const fg = new THREE.BufferGeometry();
    this._fPos = new Float32Array(q * 4 * 3);
    this._fNor = new Float32Array(q * 4 * 3);
    this._fUv = new Float32Array(q * 4 * 2);
    this._fStyle = new Float32Array(q * 4);
    const idx = new Uint16Array(q * 6);
    for (let i = 0; i < q; i++) {
      const v = i * 4;
      idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }
    fg.setIndex(new THREE.BufferAttribute(idx, 1));
    fg.setAttribute('position', new THREE.BufferAttribute(this._fPos, 3).setUsage(THREE.DynamicDrawUsage));
    fg.setAttribute('normal', new THREE.BufferAttribute(this._fNor, 3).setUsage(THREE.DynamicDrawUsage));
    fg.setAttribute('uv', new THREE.BufferAttribute(this._fUv, 2).setUsage(THREE.DynamicDrawUsage));
    fg.setAttribute('aStyle', new THREE.BufferAttribute(this._fStyle, 1).setUsage(THREE.DynamicDrawUsage));
    fg.boundingSphere = new THREE.Sphere();
    this.floor = new THREE.Mesh(fg, materials.floor);
    this.floor.matrixAutoUpdate = false;
    this.floor.receiveShadow = true;
    this.group.add(this.floor);
    this._quads = 0;
    this._style = 0;

    // Water over pool floors: flat quads, merged like the floor.
    const wq = N * N;
    const wg = new THREE.BufferGeometry();
    this._wPos = new Float32Array(wq * 4 * 3);
    const wn = new Float32Array(wq * 4 * 3);
    for (let i = 0; i < wq * 4; i++) wn[i * 3 + 1] = 1;
    const widx = new Uint16Array(wq * 6);
    for (let i = 0; i < wq; i++) {
      const v = i * 4;
      widx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }
    wg.setIndex(new THREE.BufferAttribute(widx, 1));
    wg.setAttribute('position', new THREE.BufferAttribute(this._wPos, 3).setUsage(THREE.DynamicDrawUsage));
    wg.setAttribute('normal', new THREE.BufferAttribute(wn, 3));
    wg.boundingSphere = new THREE.Sphere();
    this.water = new THREE.Mesh(wg, materials.water);
    this.water.matrixAutoUpdate = false;
    this.water.renderOrder = 2;
    this.water.visible = false;
    this.group.add(this.water);

    /** Panel bookkeeping for Lighting: instance → tile and tile → instance. */
    this.panelTile = new Int16Array(S.maxPanels);
    this.panelOf = new Int16Array(N * N).fill(-1);
    /** Current brightness per panel instance (Lighting writes, we upload). */
    this.panelLevel = new Float32Array(S.maxPanels);
    /** Lighting's per-panel animation state (flicker timers, burst end, on/off, dips). */
    this.panelTimer = new Float32Array(S.maxPanels);
    this.panelBurst = new Float32Array(S.maxPanels);
    this.panelOn = new Uint8Array(S.maxPanels);
    this.panelDip = new Float32Array(S.maxPanels);
    /** Runtime multiplier (blackouts, the entity); 1 = as generated. */
    this.panelOverride = new Float32Array(S.maxPanels);
    this.panelCount = 0;
  }

  /**
   * Rebuild every mesh from chunk data and place the group relative to the floating origin.
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {number} originX
   * @param {number} originZ
   */
  build(d, originX, originZ) {
    this.data = d;
    this.key = d.key;
    this.place(originX, originZ);
    this._buildWalls(d);
    this._buildPillars(d);
    this._buildCeiling(d);
    this._buildPanels(d);
    this._buildFloor(d);
    this._buildWater(d);
    this._buildRails(d);
    const lo = d.minFloor - 1;
    const hi = d.maxCeil + 1;
    const cy = (lo + hi) / 2;
    const r = Math.hypot(CHUNK_SIZE / 2 + 1, CHUNK_SIZE / 2 + 1, (hi - lo) / 2);
    for (let i = 0; i < this.instanced.length; i++) {
      const m = this.instanced[i];
      m.boundingSphere.center.set(CHUNK_SIZE / 2, cy, CHUNK_SIZE / 2);
      m.boundingSphere.radius = r;
    }
    this.floor.geometry.boundingSphere.center.set(CHUNK_SIZE / 2, cy, CHUNK_SIZE / 2);
    this.floor.geometry.boundingSphere.radius = r;
    this.water.geometry.boundingSphere.center.set(CHUNK_SIZE / 2, cy, CHUNK_SIZE / 2);
    this.water.geometry.boundingSphere.radius = r;
  }

  /** Re-position after a floating-origin shift. */
  place(originX, originZ) {
    const d = this.data;
    if (!d) return;
    this.group.position.set(d.cx * CHUNK_SIZE - originX, 0, d.cz * CHUNK_SIZE - originZ);
    this.group.updateMatrix();
    this.group.updateMatrixWorld(true);
  }

  /**
   * Swap wall geometry between the plain and subdivided box (instance data is shared).
   * @param {boolean} high
   */
  setHighDetail(high) {
    if (high === this.highDetail) return;
    this.highDetail = high;
    this.walls.geometry = high ? this.wallGeoHigh : this.wallGeoLow;
  }

  release() {
    this.setHighDetail(false);
    this.data = null;
    this.key = -1;
    if (this.group.parent) this.group.parent.remove(this.group);
  }

  /**
   * Emit one wall box. Horizontal runs lie along X, vertical runs along Z.
   * @returns {number} next instance index
   */
  _wall(i, horizontal, a0, a1, line, bot, top, flags, ext0, ext1, style) {
    const info = /** @type {THREE.InstancedBufferAttribute} */ (this.walls.geometry.getAttribute('aInfo'));
    const len = a1 - a0 + ext0 + ext1;
    const mid = (a0 - ext0 + a1 + ext1) / 2;
    if (horizontal) {
      _p.set(mid, bot, line);
      _s.set(len, top - bot, CONFIG.world.wallThickness);
    } else {
      _p.set(line, bot, mid);
      _s.set(CONFIG.world.wallThickness, top - bot, len);
    }
    _m.compose(_p, _q.identity(), _s);
    this.walls.setMatrixAt(i, _m);
    const o = i * 4;
    info.array[o] = flags & EDGE_FLAG.NO_STAIN ? 0 : 1;
    // Manila flag, plus the style of each face (see the wall shader).
    info.array[o + 1] = (flags & EDGE_FLAG.MANILA ? 1 : 0) + 2 * style;
    info.array[o + 2] = bot;
    info.array[o + 3] = ((a0 * 7.13 + line * 3.71) % 1 + 1) % 1;
    return i + 1;
  }

  /**
   * Diagonal walls: the same wall boxes, turned. Slightly overlong so their ends bury into
   * the straight walls they meet.
   * @returns {number} next instance index
   */
  _diagonals(n, d) {
    const max = CONFIG.streaming.maxWalls;
    const info = /** @type {THREE.InstancedBufferAttribute} */ (this.walls.geometry.getAttribute('aInfo'));
    for (let i = 0; i < d.segCount && n < max; i++) {
      const ax = d.segAX[i];
      const az = d.segAZ[i];
      const dx = d.segBX[i] - ax;
      const dz = d.segBZ[i] - az;
      const len = Math.hypot(dx, dz);
      const bot = d.segBot[i];
      const top = d.segTop[i];
      if (len < 0.02 || top - bot <= MIN_PIECE) continue;
      const edge = (x, z) => x < 0.01 || z < 0.01 || x > CHUNK_SIZE - 0.01 || z > CHUNK_SIZE - 0.01;
      const e0 = edge(ax, az) ? 0 : 0.06;
      const e1 = edge(d.segBX[i], d.segBZ[i]) ? 0 : 0.06;
      const ux = dx / len;
      const uz = dz / len;
      _p.set(ax + dx / 2 + (e1 - e0) * ux / 2, bot, az + dz / 2 + (e1 - e0) * uz / 2);
      _q.setFromAxisAngle(_yAxis, Math.atan2(-dz, dx));
      _s.set(len + e0 + e1, top - bot, CONFIG.world.wallThickness);
      _m.compose(_p, _q, _s);
      this.walls.setMatrixAt(n, _m);
      const o = n * 4;
      const style = d.segStyle[i];
      info.array[o] = 1;
      info.array[o + 1] = 2 * (style + 16 * style);
      info.array[o + 2] = bot;
      info.array[o + 3] = (ax * 0.37 + az * 0.61) % 1;
      n++;
    }
    return n;
  }

  /** @param {import('./ChunkData.js').ChunkData} d */
  _buildWalls(d) {
    let n = 0;
    // Rows/columns 0..N-1 only: row N / column N belong to the south / east neighbour.
    n = this._runs(n, d, d.hBot, d.hTop, d.hFlags, d.hStyle, true, 0);
    n = this._runs(n, d, d.vBot, d.vTop, d.vFlags, d.vStyle, false, 0);
    n = this._runs(n, d, d.hHead0, d.hHead1, d.hFlags, d.hStyle, true, EDGE_FLAG.NO_STAIN);
    n = this._runs(n, d, d.vHead0, d.vHead1, d.vFlags, d.vStyle, false, EDGE_FLAG.NO_STAIN);
    n = this._diagonals(n, d);
    finish(this.walls, n);
    const info = this.walls.geometry.getAttribute('aInfo');
    info.clearUpdateRanges();
    info.addUpdateRange(0, Math.max(1, n) * 4);
    info.needsUpdate = true;
  }

  /**
   * Merge collinear edges with identical pieces into boxes (at most MAX_RUN tiles long).
   * Ends are extended into the corner only where the next edge in line has no piece, so
   * collinear boxes butt together and perpendicular ones overlap without coplanar faces.
   * @returns {number} next instance index
   */
  _runs(n, d, botArr, topArr, flagArr, styleArr, horizontal, extraFlags) {
    const max = CONFIG.streaming.maxWalls;
    const mask = EDGE_FLAG.NO_STAIN | EDGE_FLAG.MANILA;
    const idx = horizontal ? hIndex : vIndex;
    for (let line = 0; line < N && n < max; line++) {
      let a = 0;
      while (a < N && n < max) {
        const e = horizontal ? idx(a, line) : idx(line, a);
        const bot = botArr[e];
        const top = topArr[e];
        if (top - bot <= MIN_PIECE) { a++; continue; }
        const flags = (flagArr[e] & mask) | extraFlags;
        const style = styleArr[e];
        let a1 = a;
        while (a1 + 1 < N && a1 + 1 - a < MAX_RUN) {
          const e2 = horizontal ? idx(a1 + 1, line) : idx(line, a1 + 1);
          if (botArr[e2] !== bot || topArr[e2] !== top || ((flagArr[e2] & mask) | extraFlags) !== flags || styleArr[e2] !== style) break;
          a1++;
        }
        const ep = a === 0 ? -1 : horizontal ? idx(a - 1, line) : idx(line, a - 1);
        const en = a1 === N - 1 ? -1 : horizontal ? idx(a1 + 1, line) : idx(line, a1 + 1);
        // At chunk borders we can't see the neighbour's edge, so butt-join there: a collinear
        // continuation meets flush, and any perpendicular wall's own extension fills the corner.
        const ext0 = ep >= 0 && topArr[ep] - botArr[ep] <= MIN_PIECE ? CORNER : 0;
        const ext1 = en >= 0 && topArr[en] - botArr[en] <= MIN_PIECE ? CORNER : 0;
        n = this._wall(n, horizontal, a * TILE, (a1 + 1) * TILE, line * TILE, bot, top, flags, ext0, ext1, (style & 15) + 16 * (style >> 4));
        a = a1 + 1;
      }
    }
    return n;
  }

  /** @param {import('./ChunkData.js').ChunkData} d */
  _buildPillars(d) {
    const max = CONFIG.streaming.maxPillars;
    const info = /** @type {THREE.InstancedBufferAttribute} */ (this.pillars.geometry.getAttribute('aInfo'));
    const cinfo = /** @type {THREE.InstancedBufferAttribute} */ (this.columns.geometry.getAttribute('aInfo'));
    let n = 0;
    let c = 0;
    for (let t = 0; t < N * N && n < max && c < max; t++) {
      const s = d.pillar[t];
      if (s <= 0) continue;
      const x = (t % N) * TILE;
      const z = Math.floor(t / N) * TILE;
      const bot = d.pillarBot[t];
      const top = d.pillarTop[t];
      _p.set(x, bot, z);
      _s.set(s * 2, top - bot, s * 2);
      _m.compose(_p, _q.identity(), _s);
      const round = d.zone[t] === ZONE.POOL;
      const mesh = round ? this.columns : this.pillars;
      const k = round ? c++ : n++;
      mesh.setMatrixAt(k, _m);
      const arr = (round ? cinfo : info).array;
      const o = k * 4;
      const style = round ? WALL_STYLE.POOL : 0;
      arr[o] = 1;
      arr[o + 1] = 2 * (style + 16 * style);
      arr[o + 2] = bot;
      // Negative marks a round column (the shader wraps its tiles around it).
      arr[o + 3] = round ? -1 : (t * 0.618) % 1;
    }
    finish(this.pillars, n);
    finish(this.columns, c);
    for (const [a, count] of [[info, n], [cinfo, c]]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(1, count) * 4);
      a.needsUpdate = true;
    }
  }

  /** @param {import('./ChunkData.js').ChunkData} d */
  _buildCeiling(d) {
    const style = /** @type {THREE.InstancedBufferAttribute} */ (this.ceilGeo.getAttribute('aStyle'));
    let n = 0;
    for (let t = 0; t < N * N; t++) {
      // Solid ground has no ceiling (and no floor).
      if (d.flags[t] & TILE_FLAG.VOID) continue;
      const x = (t % N) * TILE + TILE / 2;
      const z = Math.floor(t / N) * TILE + TILE / 2;
      _p.set(x, d.ceil[t], z);
      _s.set(1, 1, 1);
      _m.compose(_p, _rot[(t * 7 + d.cx * 3 + d.cz * 5) & 3], _s);
      this.ceiling.setMatrixAt(n, _m);
      // Yellowed tiles: stain byte → warmer, darker tint.
      const st = d.ceilStyle[t] === CEIL_STYLE.TILE ? d.stain[t] / 255 : 0;
      _c.setRGB(1 - st * 0.12, 1 - st * 0.2, 1 - st * 0.42);
      this.ceiling.setColorAt(n, _c);
      style.array[n] = d.ceilStyle[t];
      n++;
    }
    finish(this.ceiling, n);
    this.ceiling.instanceColor.needsUpdate = true;
    style.clearUpdateRanges();
    style.addUpdateRange(0, Math.max(1, n));
    style.needsUpdate = true;
  }

  /** @param {import('./ChunkData.js').ChunkData} d */
  _buildPanels(d) {
    const max = CONFIG.streaming.maxPanels;
    this.panelOf.fill(-1);
    let n = 0;
    for (let t = 0; t < N * N && n < max; t++) {
      const state = d.light[t];
      if (state === LIGHT.NONE || isSkyCeiling(d.ceilStyle[t])) continue;
      const x = (t % N) * TILE + TILE / 2;
      const z = Math.floor(t / N) * TILE + TILE / 2;
      const ceil = d.ceil[t];
      // Panels in cathedral-height halls are drawn bigger so they read from the floor.
      const scale = ceil > 8 ? 1.8 : 1;
      _p.set(x, ceil - 0.012, z);
      _s.set(scale, 1, scale);
      _m.compose(_p, _q.identity(), _s);
      this.panels.setMatrixAt(n, _m);
      this.panelTile[n] = t;
      this.panelOf[t] = n;
      this.panelLevel[n] = baseLevel(state);
      this.panelOverride[n] = 1;
      this.panelDip[n] = 0;
      this.panelBurst[n] = 0;
      this.panelOn[n] = 1;
      this.panelTimer[n] = 0;
      writePanelColor(this.panels, n, state, this.panelLevel[n], d.zone[t]);
      n++;
    }
    this.panelCount = n;
    finish(this.panels, n);
    this.panels.instanceColor.needsUpdate = true;
  }

  /**
   * Upload new brightness for one panel (called by Lighting for flicker/blackouts).
   * @param {number} i instance index
   * @param {number} level 0..1+ brightness
   */
  setPanelLevel(i, level) {
    const d = this.data;
    if (!d) return;
    this.panelLevel[i] = level;
    writePanelColor(this.panels, i, d.light[this.panelTile[i]], level, d.zone[this.panelTile[i]]);
    this.panels.instanceColor.needsUpdate = true;
  }

  /** @param {import('./ChunkData.js').ChunkData} d */
  _buildFloor(d) {
    this._quads = 0;
    const done = _visited;
    done.fill(0);
    const uvScale = 1 / CONFIG.textures.carpetMeters;
    // Greedy-merge flat tiles of equal height into rectangles.
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const t = z * N + x;
        if (done[t]) continue;
        if (d.flags[t] & TILE_FLAG.VOID) {
          done[t] = 1;
          continue;
        }
        this._style = d.floorStyle[t];
        if (d.ramp[t] !== RAMP.NONE) {
          done[t] = 1;
          this._stairs(d, t, uvScale);
          continue;
        }
        const h = d.floorA[t];
        const st = d.floorStyle[t];
        let w = 1;
        while (x + w < N) {
          const t2 = t + w;
          if (done[t2] || d.ramp[t2] !== RAMP.NONE || d.floorA[t2] !== h || d.floorStyle[t2] !== st || d.flags[t2] & TILE_FLAG.VOID) break;
          w++;
        }
        let hgt = 1;
        outer: while (z + hgt < N) {
          for (let k = 0; k < w; k++) {
            const t2 = (z + hgt) * N + x + k;
            if (done[t2] || d.ramp[t2] !== RAMP.NONE || d.floorA[t2] !== h || d.floorStyle[t2] !== st || d.flags[t2] & TILE_FLAG.VOID) break outer;
          }
          hgt++;
        }
        for (let dz = 0; dz < hgt; dz++) for (let dx = 0; dx < w; dx++) done[(z + dz) * N + x + dx] = 1;
        const x0 = x * TILE;
        const z0 = z * TILE;
        const x1 = (x + w) * TILE;
        const z1 = (z + hgt) * TILE;
        this._quad(x0, h, z0, x0, h, z1, x1, h, z1, x1, h, z0, 0, 1, 0, uvScale, 'y');
      }
    }
    const g = this.floor.geometry;
    const verts = this._quads * 4;
    g.setDrawRange(0, this._quads * 6);
    for (let i = 0; i < FLOOR_ATTRS.length; i++) {
      const a = g.getAttribute(FLOOR_ATTRS[i]);
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(1, verts) * a.itemSize);
      a.needsUpdate = true;
    }
    this.floor.visible = this._quads > 0;
  }

  /**
   * Stair geometry for a ramp tile: visual steps (collision uses the smooth ramp).
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {number} t
   * @param {number} uvScale
   */
  _stairs(d, t, uvScale) {
    const x0 = (t % N) * TILE;
    const z0 = Math.floor(t / N) * TILE;
    const a = d.floorA[t];
    const b = d.floorB[t];
    if (d.flags[t] & TILE_FLAG.SLOPE) {
      // A smooth ramp: one tilted quad.
      const rise = b - a;
      const inv = 1 / Math.hypot(rise, TILE);
      if (d.ramp[t] === RAMP.X) this._quad(x0, a, z0, x0, a, z0 + TILE, x0 + TILE, b, z0 + TILE, x0 + TILE, b, z0, -rise * inv, TILE * inv, 0, uvScale, 'y');
      else this._quad(x0, a, z0, x0, b, z0 + TILE, x0 + TILE, b, z0 + TILE, x0 + TILE, a, z0, 0, TILE * inv, -rise * inv, uvScale, 'y');
      return;
    }
    const steps = Math.max(1, Math.ceil(Math.abs(b - a) / STEP_RISE));
    const alongX = d.ramp[t] === RAMP.X;
    const run = TILE / steps;
    /** A riser across the tile at distance s along it, between heights h0 and h1 (faces the lower side). */
    const riser = (s, h0, h1, lowerAhead) => {
      if (Math.abs(h1 - h0) < 1e-3) return;
      const lo = Math.min(h0, h1);
      const hi = Math.max(h0, h1);
      const facing = lowerAhead ? 1 : -1;
      if (alongX) this._quad(x0 + s, lo, z0, x0 + s, lo, z0 + TILE, x0 + s, hi, z0 + TILE, x0 + s, hi, z0, facing, 0, 0, uvScale, 'x');
      else this._quad(x0, lo, z0 + s, x0 + TILE, lo, z0 + s, x0 + TILE, hi, z0 + s, x0, hi, z0 + s, 0, 0, facing, uvScale, 'z');
    };
    // Treads sit where the walked slope passes their middle (feet never sink or float more
    // than half a step), with a riser at both ends of the tile too: stairs meet the floor, the
    // landing and the next stair tile with no slot to see through under them.
    let prev = a;
    for (let i = 0; i < steps; i++) {
      const h = a + ((b - a) * (i + 0.5)) / steps;
      const s0 = i * run;
      const s1 = (i + 1) * run;
      if (alongX) {
        this._quad(x0 + s0, h, z0, x0 + s0, h, z0 + TILE, x0 + s1, h, z0 + TILE, x0 + s1, h, z0, 0, 1, 0, uvScale, 'y');
      } else {
        this._quad(x0, h, z0 + s0, x0, h, z0 + s1, x0 + TILE, h, z0 + s1, x0 + TILE, h, z0 + s0, 0, 1, 0, uvScale, 'y');
      }
      // Riser before this tread (from the previous tread, or from the edge of the tile).
      riser(s0, prev, h, h < prev);
      prev = h;
    }
    riser(TILE, prev, b, b < prev);
  }

  /**
   * Append one quad (winding fixed up from the normal so it's always front-facing).
   * `plane` picks which coordinates drive the UV.
   */
  _quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, uvScale, plane) {
    if (this._quads >= CONFIG.streaming.floorMaxQuads) return;
    // Ensure CCW winding w.r.t. the normal.
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const crossX = uy * vz - uz * vy;
    const crossY = uz * vx - ux * vz;
    const crossZ = ux * vy - uy * vx;
    if (crossX * nx + crossY * ny + crossZ * nz < 0) {
      let tx = bx; bx = dx; dx = tx;
      tx = by; by = dy; dy = tx;
      tx = bz; bz = dz; dz = tx;
    }
    const q = this._quads++;
    const p = this._fPos;
    const n = this._fNor;
    const uv = this._fUv;
    const o = q * 12;
    p[o] = ax; p[o + 1] = ay; p[o + 2] = az;
    p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz;
    p[o + 6] = cx; p[o + 7] = cy; p[o + 8] = cz;
    p[o + 9] = dx; p[o + 10] = dy; p[o + 11] = dz;
    for (let k = 0; k < 4; k++) {
      n[o + k * 3] = nx;
      n[o + k * 3 + 1] = ny;
      n[o + k * 3 + 2] = nz;
    }
    const u = q * 8;
    this._fStyle.fill(this._style, q * 4, q * 4 + 4);
    for (let k = 0; k < 4; k++) {
      const X = p[o + k * 3];
      const Y = p[o + k * 3 + 1];
      const Z = p[o + k * 3 + 2];
      if (plane === 'y') { uv[u + k * 2] = X * uvScale; uv[u + k * 2 + 1] = Z * uvScale; }
      else if (plane === 'x') { uv[u + k * 2] = Z * uvScale; uv[u + k * 2 + 1] = Y * uvScale; }
      else { uv[u + k * 2] = X * uvScale; uv[u + k * 2 + 1] = Y * uvScale; }
    }
  }

  /**
   * The water surface over pool tiles: flat rectangles merged over tiles of one floor height.
   * @param {import('./ChunkData.js').ChunkData} d
   */
  _buildWater(d) {
    const done = _visited;
    done.fill(0);
    const p = this._wPos;
    let q = 0;
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const t = z * N + x;
        if (done[t] || d.zone[t] !== ZONE.POOL || d.ramp[t] !== RAMP.NONE) continue;
        const h = d.floorA[t];
        const ok = (t2) => !done[t2] && d.zone[t2] === ZONE.POOL && d.ramp[t2] === RAMP.NONE && d.floorA[t2] === h;
        let w = 1;
        while (x + w < N && ok(t + w)) w++;
        let hgt = 1;
        outer: while (z + hgt < N) {
          for (let k = 0; k < w; k++) if (!ok((z + hgt) * N + x + k)) break outer;
          hgt++;
        }
        for (let dz = 0; dz < hgt; dz++) for (let dx = 0; dx < w; dx++) done[(z + dz) * N + x + dx] = 1;
        const x0 = x * TILE;
        const z0 = z * TILE;
        const x1 = (x + w) * TILE;
        const z1 = (z + hgt) * TILE;
        const y = h + WATER;
        const o = q * 12;
        p[o] = x0; p[o + 1] = y; p[o + 2] = z0;
        p[o + 3] = x0; p[o + 4] = y; p[o + 5] = z1;
        p[o + 6] = x1; p[o + 7] = y; p[o + 8] = z1;
        p[o + 9] = x1; p[o + 10] = y; p[o + 11] = z0;
        q++;
      }
    }
    const g = this.water.geometry;
    g.setDrawRange(0, q * 6);
    const a = g.getAttribute('position');
    a.clearUpdateRanges();
    a.addUpdateRange(0, Math.max(1, q * 4) * 3);
    a.needsUpdate = true;
    this.water.visible = q > 0;
  }

  /** @param {import('./ChunkData.js').ChunkData} d */
  _buildRails(d) {
    const max = CONFIG.streaming.maxRails - 3;
    let n = 0;
    for (let z = 0; z < N && n < max; z++) {
      for (let x = 0; x < N && n < max; x++) {
        const e = hIndex(x, z);
        if (d.hEdge[e] === EDGE.DROP && d.hFlags[e] & EDGE_FLAG.RAIL) {
          n = this._railSpan(n, true, x * TILE, (x + 1) * TILE, z * TILE, d.hRailY[e]);
        }
        const v = vIndex(x, z);
        if (d.vEdge[v] === EDGE.DROP && d.vFlags[v] & EDGE_FLAG.RAIL) {
          n = this._railSpan(n, false, z * TILE, (z + 1) * TILE, x * TILE, d.vRailY[v]);
        }
      }
    }
    finish(this.rails, n);
  }

  /**
   * One tile-length of railing: top rail, mid rail and a post at its start.
   * @returns {number} next instance index
   */
  _railSpan(n, horizontal, a0, a1, line, y) {
    const railH = CONFIG.layout.railHeight;
    const len = a1 - a0;
    const mid = (a0 + a1) / 2;
    if (horizontal) { _p.set(mid, y + railH - 0.05, line); _s.set(len, 0.06, 0.07); }
    else { _p.set(line, y + railH - 0.05, mid); _s.set(0.07, 0.06, len); }
    _m.compose(_p, _q.identity(), _s);
    this.rails.setMatrixAt(n++, _m);
    if (horizontal) { _p.set(mid, y + railH * 0.5, line); _s.set(len, 0.035, 0.04); }
    else { _p.set(line, y + railH * 0.5, mid); _s.set(0.04, 0.035, len); }
    _m.compose(_p, _q.identity(), _s);
    this.rails.setMatrixAt(n++, _m);
    if (horizontal) _p.set(a0 + 0.05, y, line);
    else _p.set(line, y, a0 + 0.05);
    _s.set(0.06, railH, 0.06);
    _m.compose(_p, _q.identity(), _s);
    this.rails.setMatrixAt(n++, _m);
    return n;
  }
}

const _visited = new Uint8Array(N * N);
const FLOOR_ATTRS = ['position', 'normal', 'uv', 'aStyle'];

/** @param {THREE.InstancedMesh} mesh @param {number} n */
function finish(mesh, n) {
  mesh.count = n;
  mesh.visible = n > 0;
  mesh.instanceMatrix.clearUpdateRanges();
  mesh.instanceMatrix.addUpdateRange(0, Math.max(1, n) * 16);
  mesh.instanceMatrix.needsUpdate = true;
}

/** @param {number} state @returns {number} */
function baseLevel(state) {
  switch (state) {
    case LIGHT.DEAD: return 0;
    case LIGHT.FLICKER: return 1;
    default: return 1;
  }
}

const PC = CONFIG.lighting.panelColor;
const POOL_PC = CONFIG.zones.pool.panelColor;
const BLUE = CONFIG.landmarks.blueColor;
const DEAD_TINT = 0.045;

/**
 * Panel instance colour = emissive brightness. Dead panels keep a faint grey so the
 * diffuser is still visible under a flashlight.
 */
function writePanelColor(mesh, i, state, level, zone = 0) {
  const b = CONFIG.lighting.panelBrightness * level;
  const pc = zone === ZONE.POOL ? POOL_PC : PC;
  if (state === LIGHT.BLUE) _c.setRGB(BLUE[0] * level, BLUE[1] * level, BLUE[2] * level);
  else _c.setRGB(pc[0] * b + DEAD_TINT, pc[1] * b + DEAD_TINT, pc[2] * b + DEAD_TINT * 0.9);
  mesh.setColorAt(i, _c);
}
