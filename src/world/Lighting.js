import * as THREE from 'three';
import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { Rng } from '../core/rng.js';
import { ANOMALY, LIGHT } from './ChunkData.js';
import { defaultPanelLevel } from './LightBake.js';

const N = CHUNK_TILES;
const L = CONFIG.lighting;
const MAX_POOL = 6;
const MAX_CANDIDATES = 48;
const MAX_WAVE = 768;
const MAX_KILLED = 64;
const _out = { x: 0, z: 0 };

/**
 * Everything about light in the world:
 *  - base look: warm hemisphere + a trace of ambient (the baked light field does the rest)
 *  - panel animation: stutter flicker (bursts of random on/off, never a sine), buzzing
 *    panels, the Hum Room strobe (disabled by reduced flashing)
 *  - a small pool of PointLights reassigned every second to the nearest lit panels in sight
 *  - the entity: panels dip with its footsteps within 15 m and die one by one within 6 m
 *  - director set pieces: a blackout wave rolling toward the player; the finale lights-out
 *
 * Runtime changes to panel brightness go through `panelOverride` on each ChunkView and trigger
 * a light-field re-bake so the room really goes dark, not just the panel.
 */
export class Lighting {
  /**
   * @param {{
   *   scene: THREE.Scene,
   *   chunks: import('./ChunkManager.js').ChunkManager,
   *   field: import('./LightField.js').LightField,
   *   materials: import('./Materials.js').Materials,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.chunks = deps.chunks;
    this.field = deps.field;
    this.materials = deps.materials;
    this.bus = deps.bus;
    this.rng = new Rng(0x11647);
    this.hemi = new THREE.HemisphereLight(new THREE.Color(...L.hemiSky), new THREE.Color(...L.hemiGround), L.hemiIntensity);
    this.ambient = new THREE.AmbientLight(new THREE.Color(...L.ambient), L.ambientIntensity);
    deps.scene.add(this.hemi, this.ambient);

    /** Dense list of loaded full-detail views (iterated every frame; Map iteration allocates). */
    /** @type {import('./ChunkView.js').ChunkView[]} */
    this.views = [];
    this.bus.on('chunk:loaded', (e) => {
      this._initView(e.view);
      this.views.push(e.view);
      this._reassignSoon = true;
      for (const r of this._dims.values()) this._applyRegion(r, e.view);
    });
    this.bus.on('chunk:unloaded', (e) => {
      const i = this.views.indexOf(e.view);
      if (i >= 0) {
        this.views[i] = this.views[this.views.length - 1];
        this.views.pop();
      }
      for (const p of this.pool) if (p.view === e.view) { p.view = null; p.fade = 0; }
      this._dropScheduled(e.view);
    });
    this.bus.on('player:teleport', () => { this._reassignSoon = true; this._instant = true; });

    // Dynamic light pool.
    /** @type {Array<{ light: THREE.PointLight, view: any, idx: number, wx: number, wz: number, y: number, fade: number, target: any, tIdx: number, blue: boolean }>} */
    this.pool = [];
    for (let i = 0; i < MAX_POOL; i++) {
      const light = new THREE.PointLight(new THREE.Color(...L.panelColor), 0, L.poolDistance, L.poolDecay);
      light.visible = false;
      deps.scene.add(light);
      this.pool.push({ light, view: null, idx: -1, wx: 0, wz: 0, y: 0, fade: 0, target: null, tIdx: -1, blue: false });
    }
    this.poolSize = 4;
    this._poolTimer = 0;
    this._reassignSoon = true;
    this._instant = false;
    this._candView = new Array(MAX_CANDIDATES).fill(null);
    this._candIdx = new Int16Array(MAX_CANDIDATES);
    this._candD = new Float32Array(MAX_CANDIDATES);

    // Settings / director knobs.
    this.reducedFlashing = false;
    /** Multiplies how often flickering panels burst (director peaks raise it). */
    this.flickerRate = 1;
    /** Global panel level for blackouts (0..1). */
    this.global = 1;
    this._globalTarget = 1;
    this._globalTimer = 0;

    // Entity influence.
    this.entityActive = false;
    this.entityX = 0;
    this.entityZ = 0;
    this._killTimer = 0;
    this._restoreTimer = 0;
    this._killedView = new Array(MAX_KILLED).fill(null);
    this._killedIdx = new Int16Array(MAX_KILLED);
    this._killedCount = 0;
    // A Strider near: the lights round it fail one by one too.
    this.striderActive = false;
    this.striderX = 0;
    this.striderZ = 0;
    this._sKill = 0;
    /** Rectangles of panels held at a level, by name (the lockdown, a power cut). @type {Map<string, any>} */
    this._dims = new Map();

    // Scheduled blackout wave.
    this._waveView = new Array(MAX_WAVE).fill(null);
    this._waveIdx = new Int16Array(MAX_WAVE);
    this._waveOff = new Float32Array(MAX_WAVE);
    this._waveOn = new Float32Array(MAX_WAVE);
    this._waveCount = 0;
    this.time = 0;
  }

  /** @param {number} n pool lights for the current quality tier */
  setPoolSize(n) {
    this.poolSize = Math.min(MAX_POOL, n);
    for (let i = 0; i < MAX_POOL; i++) this.pool[i].light.visible = i < this.poolSize;
    this._reassignSoon = true;
  }

  /** Reset per-session state (restart). */
  reset() {
    this.global = 1;
    this._globalTarget = 1;
    this._globalTimer = 0;
    this.flickerRate = 1;
    this.entityActive = false;
    this.striderActive = false;
    this._dims.clear();
    this._killedCount = 0;
    this._waveCount = 0;
    for (const p of this.pool) { p.view = null; p.fade = 0; p.target = null; p.light.intensity = 0; }
    this.materials.fieldLevel = 1;
    this._reassignSoon = true;
  }

  /**
   * Brightness used by the light-field bake: generated state × runtime override.
   * @param {import('./ChunkData.js').ChunkData} d
   * @param {number} t tile index
   */
  bakeLevel(d, t) {
    const base = defaultPanelLevel(d, t);
    if (base <= 0) return 0;
    const view = this.chunks.views.get(d.key);
    if (!view || view.data !== d) return base;
    const i = view.panelOf[t];
    return i >= 0 ? base * view.panelOverride[i] : base;
  }

  /** @param {import('./ChunkView.js').ChunkView} view */
  _initView(view) {
    const d = /** @type {import('./ChunkData.js').ChunkData} */ (view.data);
    for (let i = 0; i < view.panelCount; i++) {
      if (d.light[view.panelTile[i]] === LIGHT.FLICKER) view.panelTimer[i] = this.rng.range(0, L.flickerStable[1]);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Per-frame
  // ------------------------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {number} px player scene-local x
   * @param {number} pz
   * @param {number} originX @param {number} originZ
   */
  update(dt, px, pz, originX, originZ) {
    this.time += dt;
    this._updateGlobal(dt);
    this._updateEntity(dt, px, pz);
    this._updateWave();
    this._animatePanels(dt);
    this._poolTimer -= dt;
    if (this._poolTimer <= 0 || this._reassignSoon) {
      this._poolTimer = L.poolReassignSeconds;
      this._reassignSoon = false;
      this._reassign(px, pz, originX, originZ);
    }
    this._updatePool(dt, originX, originZ);
    this.materials.fieldLevel = this.global;
    this.hemi.intensity = L.hemiIntensity * (0.35 + 0.65 * this.global);
  }

  _updateGlobal(dt) {
    if (this._globalTimer > 0) {
      this._globalTimer -= dt;
      if (this._globalTimer <= 0) this._globalTarget = 1;
    }
    if (this._globalTarget < this.global) this.global = this._globalTarget;
    else if (this.global < 1) {
      // Lights stutter back on rather than fading.
      this.global = this.rng.chance(dt * 6) ? Math.min(1, this.global + 0.35) : this.global;
      if (this.global > 0.97) this.global = 1;
    }
  }

  /** Stutter-flicker state machine and per-state brightness. */
  _animatePanels(dt) {
    const t = this.time;
    const reduced = this.reducedFlashing;
    const minToggle = reduced ? L.reducedFlashMinInterval : L.flickerToggle[0];
    const maxToggle = reduced ? L.reducedFlashMinInterval * 1.8 : L.flickerToggle[1];
    const strobeHz = CONFIG.anomalies.humStrobeHz;
    const g = this.global;
    for (let v = 0; v < this.views.length; v++) {
      const view = this.views[v];
      const d = view.data;
      if (!d) continue;
      for (let i = 0; i < view.panelCount; i++) {
        const tile = view.panelTile[i];
        const state = d.light[tile];
        let level;
        if (state === LIGHT.DEAD) level = 0;
        else if (state === LIGHT.FLICKER) level = this._flicker(view, i, dt, t, minToggle, maxToggle);
        else if (state === LIGHT.BUZZ) {
          if (d.anomaly[tile] === ANOMALY.HUM) {
            level = reduced ? 0.55 : ((t * strobeHz + i * 0.37) % 1 < 0.5 ? 1.15 : 0.05);
          } else {
            level = 0.97 + 0.03 * Math.sin(t * 37 + i * 1.7);
          }
        } else level = 1;
        if (view.panelDip[i] > t) level *= L.entityFlickerDip;
        level *= view.panelOverride[i] * g;
        if (Math.abs(level - view.panelLevel[i]) > 0.004) view.setPanelLevel(i, level);
      }
    }
  }

  /** @returns {number} brightness of a flickering panel */
  _flicker(view, i, dt, t, minToggle, maxToggle) {
    view.panelTimer[i] -= dt * (view.panelBurst[i] > t ? 1 : this.flickerRate);
    if (view.panelTimer[i] <= 0) {
      if (view.panelBurst[i] > t) {
        view.panelOn[i] = view.panelOn[i] ? 0 : 1;
        view.panelTimer[i] = this.rng.range(minToggle, maxToggle);
      } else if (view.panelBurst[i] > 0) {
        // Burst over: usually back on, sometimes it hangs dark for a moment.
        view.panelBurst[i] = 0;
        if (this.rng.chance(0.22)) {
          view.panelOn[i] = 0;
          view.panelTimer[i] = this.rng.range(0.4, 2.2);
          view.panelBurst[i] = -1;
        } else {
          view.panelOn[i] = 1;
          view.panelTimer[i] = this.rng.range(L.flickerStable[0], L.flickerStable[1]);
        }
      } else if (view.panelBurst[i] < 0) {
        view.panelBurst[i] = 0;
        view.panelOn[i] = 1;
        view.panelTimer[i] = this.rng.range(L.flickerStable[0], L.flickerStable[1]);
      } else {
        view.panelBurst[i] = t + this.rng.range(L.flickerBurst[0], L.flickerBurst[1]);
        view.panelOn[i] = 0;
        view.panelTimer[i] = this.rng.range(minToggle, maxToggle);
      }
    }
    return view.panelOn[i] ? 1 : 0.04;
  }

  // ------------------------------------------------------------------------------------------
  // Dynamic light pool
  // ------------------------------------------------------------------------------------------

  /** Pick the nearest lit panels the player can actually see; keep lights that still qualify. */
  _reassign(px, pz, originX, originZ) {
    const grid = this.chunks.grid;
    let n = 0;
    const cv = this._candView;
    const ci = this._candIdx;
    const cd = this._candD;
    const maxD2 = L.poolRange * L.poolRange;
    for (let v = 0; v < this.views.length; v++) {
      const view = this.views[v];
      const d = view.data;
      if (!d) continue;
      const bx = d.cx * N * TILE - originX;
      const bz = d.cz * N * TILE - originZ;
      const reach = L.poolRange + (N * TILE) / 2;
      if (Math.abs(bx + (N * TILE) / 2 - px) > reach || Math.abs(bz + (N * TILE) / 2 - pz) > reach) continue;
      for (let i = 0; i < view.panelCount; i++) {
        const tile = view.panelTile[i];
        const st = d.light[tile];
        if (st === LIGHT.DEAD || view.panelOverride[i] < 0.5) continue;
        const x = bx + (tile % N) * TILE + TILE / 2;
        const z = bz + Math.floor(tile / N) * TILE + TILE / 2;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 > maxD2) continue;
        // Insertion into a small list sorted by distance; when full, drop the farthest.
        let k;
        if (n < MAX_CANDIDATES) k = n++;
        else if (d2 >= cd[MAX_CANDIDATES - 1]) continue;
        else k = MAX_CANDIDATES - 1;
        while (k > 0 && cd[k - 1] > d2) {
          cv[k] = cv[k - 1];
          ci[k] = ci[k - 1];
          cd[k] = cd[k - 1];
          k--;
        }
        cv[k] = view;
        ci[k] = i;
        cd[k] = d2;
      }
    }
    // Take the nearest ones in line of sight (a light behind a wall would shine through it).
    let chosen = 0;
    const want = this.poolSize;
    const picks = this._picks || (this._picks = new Int16Array(MAX_POOL));
    for (let k = 0; k < n && chosen < want; k++) {
      const view = cv[k];
      const d = view.data;
      const tile = view.panelTile[ci[k]];
      const x = d.cx * N * TILE - originX + (tile % N) * TILE + TILE / 2;
      const z = d.cz * N * TILE - originZ + Math.floor(tile / N) * TILE + TILE / 2;
      if (cd[k] > 4 && !grid.lineOfSight(px, pz, x, z)) continue;
      picks[chosen++] = k;
    }
    // Keep lights already on a chosen panel; retarget the rest.
    for (let p = 0; p < want; p++) this.pool[p].target = null;
    for (let c = 0; c < chosen; c++) {
      const k = picks[c];
      let owner = -1;
      for (let p = 0; p < want; p++) {
        const slot = this.pool[p];
        if (slot.view === cv[k] && slot.idx === ci[k]) { owner = p; break; }
      }
      if (owner >= 0) {
        this.pool[owner].target = cv[k];
        this.pool[owner].tIdx = ci[k];
      }
    }
    for (let c = 0; c < chosen; c++) {
      const k = picks[c];
      let taken = false;
      for (let p = 0; p < want; p++) if (this.pool[p].target === cv[k] && this.pool[p].tIdx === ci[k]) taken = true;
      if (taken) continue;
      for (let p = 0; p < want; p++) {
        const slot = this.pool[p];
        if (slot.target) continue;
        slot.target = cv[k];
        slot.tIdx = ci[k];
        break;
      }
    }
    if (this._instant) {
      // After a teleport the lighting must already be right on the first frame.
      for (let p = 0; p < want; p++) {
        const slot = this.pool[p];
        slot.view = slot.target;
        slot.idx = slot.tIdx;
        slot.fade = slot.view ? 1 : 0;
        if (slot.view) this._placeSlot(slot);
      }
      this._instant = false;
    }
  }

  _placeSlot(slot) {
    const d = slot.view.data;
    // (Its chunk was unloaded in the meantime, e.g. right after a teleport: no light there.)
    if (!d) {
      slot.view = null;
      slot.fade = 0;
      return;
    }
    const tile = slot.view.panelTile[slot.idx];
    slot.wx = (d.cx * N + (tile % N)) * TILE + TILE / 2;
    slot.wz = (d.cz * N + Math.floor(tile / N)) * TILE + TILE / 2;
    slot.y = d.ceil[tile] - L.poolHeightBelowCeiling;
    slot.blue = d.light[tile] === LIGHT.BLUE;
    const c = slot.blue ? CONFIG.landmarks.blueColor : L.panelColor;
    slot.light.color.setRGB(c[0], c[1], c[2]);
    // Lights hung 20 m up in a hall need more reach.
    const h = d.ceil[tile] - d.floorA[tile];
    slot.light.distance = L.poolDistance * Math.max(1, h / 3);
  }

  _updatePool(dt, originX, originZ) {
    const fadeStep = dt / L.poolFadeSeconds;
    for (let p = 0; p < MAX_POOL; p++) {
      const slot = this.pool[p];
      if (p >= this.poolSize) {
        slot.light.intensity = 0;
        continue;
      }
      if (slot.target !== slot.view || slot.tIdx !== slot.idx) {
        slot.fade -= fadeStep;
        if (slot.fade <= 0) {
          slot.fade = 0;
          slot.view = slot.target;
          slot.idx = slot.tIdx;
          if (slot.view) this._placeSlot(slot);
        }
      } else if (slot.view) {
        slot.fade = Math.min(1, slot.fade + fadeStep);
      }
      if (!slot.view || !slot.view.data) {
        slot.light.intensity = 0;
        continue;
      }
      const level = slot.view.panelLevel[slot.idx];
      const h = slot.y - slot.view.data.floorA[slot.view.panelTile[slot.idx]];
      slot.light.intensity = L.poolIntensity * level * slot.fade * Math.max(1, (h * h) / 9);
      slot.light.position.set(slot.wx - originX, slot.y, slot.wz - originZ);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Entity and director effects
  // ------------------------------------------------------------------------------------------

  /**
   * Called every frame with the entity's position (scene-local) when it's in the world.
   * @param {boolean} active
   * @param {number} x @param {number} z
   */
  setEntity(active, x, z) {
    this.entityActive = active;
    this.entityX = x;
    this.entityZ = z;
  }

  /**
   * Entity footstep within range of the player: nearby panels dip in sync with it.
   * @param {number} ex @param {number} ez entity scene-local position
   * @param {number} px @param {number} pz player position
   */
  onEntityFootstep(ex, ez, px, pz) {
    const dist = Math.hypot(ex - px, ez - pz);
    if (dist > L.entityFlickerRadius) return;
    const until = this.time + L.entityFlickerSeconds * (this.reducedFlashing ? 3 : 1);
    const r2 = L.entityFlickerPanelRadius * L.entityFlickerPanelRadius;
    this._forPanelsNear(ex, ez, r2, (view, i) => {
      view.panelDip[i] = until;
    });
  }

  /**
   * The nearest Strider (every frame): lights near it die while it's near the player.
   * @param {boolean} active @param {number} x @param {number} z
   */
  setStrider(active, x, z) {
    this.striderActive = active;
    this.striderX = x;
    this.striderZ = z;
  }

  /**
   * Hold every panel in a rectangle (absolute world metres) at a level until restored. Regions are
   * named, so two (the lockdown, a power cut) can overlap; a panel takes the lowest level of them.
   * @param {number} minX @param {number} minZ @param {number} maxX @param {number} maxZ @param {number} level
   * @param {string} [key]
   */
  dimArea(minX, minZ, maxX, maxZ, level, key = 'area') {
    const r = { minX, minZ, maxX, maxZ, level };
    this._dims.set(key, r);
    this._applyRegion(r);
  }

  /** @param {string} [key] */
  restoreArea(key = 'area') {
    const r = this._dims.get(key);
    if (!r) return;
    this._dims.delete(key);
    this._applyRegion(r);
  }

  /** Set every panel in a region to the lowest level of the regions it's in (1 if none). */
  _applyRegion(r, only = null) {
    for (const view of only ? [only] : this.views) {
      const d = view.data;
      if (!d) continue;
      let touched = false;
      for (let i = 0; i < view.panelCount; i++) {
        const tile = view.panelTile[i];
        const x = (d.cx * N + (tile % N)) * TILE + TILE / 2;
        const z = (d.cz * N + Math.floor(tile / N)) * TILE + TILE / 2;
        if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) continue;
        view.panelOverride[i] = this._levelAt(x, z);
        touched = true;
      }
      if (touched) this.field.invalidate(d.cx, d.cz);
    }
  }

  _levelAt(x, z) {
    let lv = 1;
    for (const r of this._dims.values()) if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) lv = Math.min(lv, r.level);
    return lv;
  }

  _updateEntity(dt, px, pz) {
    const tall = this.entityActive && Math.hypot(this.entityX - px, this.entityZ - pz) < L.entityBlackoutRadius;
    const strider = this.striderActive && Math.hypot(this.striderX - px, this.striderZ - pz) < L.striderBlackoutRange;
    if (strider) {
      this._sKill -= dt;
      if (this._sKill <= 0 && this._killedCount < MAX_KILLED) {
        this._sKill = this.rng.range(L.striderBlackoutEvery[0], L.striderBlackoutEvery[1]);
        this._killNearestTo(this.striderX, this.striderZ, L.striderBlackoutPanelRadius);
      }
    }
    const near = tall || strider;
    if (near) this._restoreTimer = L.entityRestoreDelay;
    if (tall) {
      this._killTimer -= dt;
      if (this._killTimer <= 0 && this._killedCount < MAX_KILLED) {
        this._killTimer = L.entityBlackoutInterval;
        this._killNearestTo(this.entityX, this.entityZ);
      }
    } else if (!near && this._killedCount > 0) {
      this._restoreTimer -= dt;
      if (this._restoreTimer <= 0) {
        this._restoreTimer = L.entityRestoreInterval;
        const k = --this._killedCount;
        const view = this._killedView[k];
        const idx = this._killedIdx[k];
        this._killedView[k] = null;
        if (view && view.data) {
          view.panelOverride[idx] = 1;
          this.field.invalidateAround(view.data.cx, view.data.cz);
        }
      }
    }
  }

  /** Put out the nearest still-lit panel to a point (one by one as the entity closes in). */
  _killNearestTo(x, z, radius = L.entityBlackoutPanelRadius) {
    let best = null;
    let bestI = -1;
    let bestD = radius * radius;
    let bx = 0;
    let bz = 0;
    const originX = this.chunks.originX;
    const originZ = this.chunks.originZ;
    for (let v = 0; v < this.views.length; v++) {
      const view = this.views[v];
      const d = view.data;
      if (!d) continue;
      for (let i = 0; i < view.panelCount; i++) {
        if (view.panelOverride[i] < 0.5 || d.light[view.panelTile[i]] === LIGHT.DEAD) continue;
        const tile = view.panelTile[i];
        const px = (d.cx * N + (tile % N)) * TILE + TILE / 2 - originX;
        const pz = (d.cz * N + Math.floor(tile / N)) * TILE + TILE / 2 - originZ;
        const d2 = (px - x) * (px - x) + (pz - z) * (pz - z);
        if (d2 < bestD) { bestD = d2; best = view; bestI = i; bx = px; bz = pz; }
      }
    }
    if (!best) return;
    best.panelOverride[bestI] = 0;
    this._killedView[this._killedCount] = best;
    this._killedIdx[this._killedCount] = bestI;
    this._killedCount++;
    this.field.invalidateAround(best.data.cx, best.data.cz);
    _out.x = bx;
    _out.z = bz;
    this.bus.emit('lights:panelOut', _out);
  }

  /**
   * Director set piece: every panel in range goes out row by row, sweeping toward the player.
   * @param {number} fromX @param {number} fromZ where the wave starts (scene-local)
   * @param {number} px @param {number} pz player
   */
  blackoutWave(fromX, fromZ, px, pz) {
    const dx = px - fromX;
    const dz = pz - fromZ;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const t0 = this.time;
    const R2 = L.waveRadius * L.waveRadius;
    this._waveCount = 0;
    this._forPanelsNear(px, pz, R2, (view, i, x, z) => {
      if (this._waveCount >= MAX_WAVE) return;
      const along = (x - fromX) * ux + (z - fromZ) * uz;
      const row = Math.max(0, Math.floor(along / TILE));
      const k = this._waveCount++;
      this._waveView[k] = view;
      this._waveIdx[k] = i;
      this._waveOff[k] = t0 + row * L.waveRowSeconds;
      this._waveOn[k] = t0 + L.waveRestoreSeconds + row * L.waveRowSeconds * 0.5 + this.rng.range(0, 1.5);
    });
  }

  _updateWave() {
    const t = this.time;
    let touched = false;
    for (let k = 0; k < this._waveCount; k++) {
      const view = this._waveView[k];
      if (!view || !view.data) continue;
      const i = this._waveIdx[k];
      if (this._waveOff[k] > 0 && t >= this._waveOff[k]) {
        view.panelOverride[i] = 0;
        this._waveOff[k] = 0;
        touched = true;
      } else if (this._waveOff[k] === 0 && t >= this._waveOn[k]) {
        view.panelOverride[i] = 1;
        this._waveView[k] = null;
        touched = true;
      }
    }
    if (touched) {
      for (let v = 0; v < this.views.length; v++) {
        const d = this.views[v].data;
        if (d) this.field.invalidate(d.cx, d.cz);
      }
    }
  }

  /** @param {any} view */
  _dropScheduled(view) {
    for (let k = 0; k < this._waveCount; k++) if (this._waveView[k] === view) this._waveView[k] = null;
    for (let k = 0; k < this._killedCount; k++) if (this._killedView[k] === view) this._killedView[k] = null;
  }

  /**
   * All panels go dark for a while (finale), then stutter back.
   * @param {number} seconds
   */
  blackoutAll(seconds) {
    this._globalTarget = 0;
    this.global = 0;
    this._globalTimer = seconds;
  }

  /**
   * Iterate loaded panels within sqrt(r2) of a scene-local point.
   * @param {number} x @param {number} z @param {number} r2
   * @param {(view: any, i: number, px: number, pz: number) => void} fn
   */
  _forPanelsNear(x, z, r2, fn) {
    const originX = this.chunks.originX;
    const originZ = this.chunks.originZ;
    for (let v = 0; v < this.views.length; v++) {
      const view = this.views[v];
      const d = view.data;
      if (!d) continue;
      for (let i = 0; i < view.panelCount; i++) {
        const tile = view.panelTile[i];
        const px = (d.cx * N + (tile % N)) * TILE + TILE / 2 - originX;
        const pz = (d.cz * N + Math.floor(tile / N)) * TILE + TILE / 2 - originZ;
        if ((px - x) * (px - x) + (pz - z) * (pz - z) <= r2) fn(view, i, px, pz);
      }
    }
  }

  /**
   * Is a scene-local point lit by working panels? (Sanity, perception.)
   * @param {number} x @param {number} z
   * @returns {number} light-field level 0..fieldMax (× the global level)
   */
  levelAt(x, z) {
    return this.field.sample(x, z, this.chunks.originX, this.chunks.originZ) * this.global;
  }
}
