import { CONFIG, TILE } from '../config.js';
import { ZONE } from './ChunkData.js';
import { seedFromString } from '../core/rng.js';
import { ChunkGenerator } from './ChunkGenerator.js';
import { ChunkManager } from './ChunkManager.js';
import { ChunkGeometries } from './ChunkView.js';
import { Collision } from './Collision.js';
import { FloatingOrigin } from './FloatingOrigin.js';
import { FogController } from './FogController.js';
import { Furniture } from './Furniture.js';
import { LightBake } from './LightBake.js';
import { LightField } from './LightField.js';
import { Lighting } from './Lighting.js';
import { LODManager } from './LODManager.js';
import { Materials } from './Materials.js';
import { Props } from './Props.js';
import { BIOME_ORDER, BIOME_TYPES, RegionGenerator } from './RegionGenerator.js';
import { WorldPlan } from './WorldPlan.js';
import { SkyDome } from './SkyDome.js';

/**
 * Facade over every world system: generation, streaming, LOD, fog, light, props, furniture and
 * the floating origin. Long-lived (built once at boot); `load(seed)` swaps the world underneath.
 */
export class World {
  /**
   * @param {{ renderer: import('../render/Renderer.js').Renderer, bus: import('../core/EventBus.js').EventBus }} deps
   */
  constructor(deps) {
    this.bus = deps.bus;
    this.renderer = deps.renderer;
    const scene = deps.renderer.scene;
    const aniso = Math.min(deps.renderer.maxAnisotropy, deps.renderer.tier.anisotropy);
    this.materials = new Materials(aniso);
    this.geos = new ChunkGeometries();
    this.chunks = new ChunkManager({ scene, materials: this.materials, geos: this.geos, bus: this.bus });
    this.grid = this.chunks.grid;
    this.collision = new Collision(this.grid);
    this.origin = new FloatingOrigin(this.bus);
    this.fog = new FogController(scene, this.grid);
    /** @type {Lighting|null} */
    this.lighting = null;
    this.bake = new LightBake(this.grid, (d, t) => (this.lighting ? this.lighting.bakeLevel(d, t) : 0));
    this.lod = new LODManager({ chunks: this.chunks, bake: this.bake, bus: this.bus, materials: this.materials });
    this.chunks.lod = this.lod;
    this.field = new LightField({ bake: this.bake, chunks: this.chunks, materials: this.materials, bus: this.bus });
    this.lighting = new Lighting({ scene, chunks: this.chunks, field: this.field, materials: this.materials, bus: this.bus });
    this.props = new Props({ materials: this.materials, bus: this.bus, anisotropy: aniso });
    this.furniture = new Furniture({ scene, materials: this.materials, bus: this.bus, origin: this.origin });
    this.sky = new SkyDome(scene, this.materials);

    this.applyTier(deps.renderer.tier);
    this.bus.on('quality:changed', (e) => this.applyTier(e.config));
    this.bus.on('origin:shift', (e) => {
      this.chunks.setOrigin(e.originX, e.originZ);
      this.materials.setOrigin(e.originX, e.originZ);
    });

    /** @type {WorldPlan|null} */
    this.plan = null;
    /** @type {RegionGenerator|null} */
    this.regions = null;
    this.seedText = '';
    this.seed = 0;
    this.biome = 'warren';
    this._biomeTimer = 0;
    /** Themed place under the camera: ZONE × 8 + dreamscape variant (0 = the Backrooms). */
    this.place = 0;
    this._placeTimer = 0;
    this.time = 0;
  }

  /**
   * Track which place the camera is in; the fog, the panel light and the sound follow it.
   * @param {number} x @param {number} z scene-local
   * @param {boolean} [snap]
   */
  _updatePlace(x, z, snap = false) {
    const place = this.grid.placeAt(this.grid.tileX(x), this.grid.tileZ(z));
    if (place === this.place && !snap) return;
    this.place = place;
    this.fog.setPlace(place);
    const pc = (place >> 3) === ZONE.POOL ? CONFIG.zones.pool.panelColor : (place >> 3) === ZONE.BASE || (place >> 3) === ZONE.FACILITY ? CONFIG.base.panelColor : CONFIG.lighting.panelColor;
    this.materials.panelTint.setRGB(pc[0], pc[1], pc[2]);
    if (snap) this.materials.uniforms.uPanelColor.value.copy(this.materials.panelTint);
    this.bus.emit('place:changed', { place });
  }

  /** @param {{ lightPool: number, lodScale: number, anisotropy: number }} tier */
  applyTier(tier) {
    this.lod.setScale(tier.lodScale);
    this.lighting.setPoolSize(tier.lightPool);
    this.materials.setAnisotropy(Math.min(this.renderer.maxAnisotropy, tier.anisotropy));
  }

  /**
   * Generate a new world for a seed string. Clears every streamed chunk.
   * @param {string} seedText
   */
  load(seedText) {
    this.seedText = seedText;
    this.seed = seedFromString(seedText);
    this.plan = new WorldPlan(this.seed);
    this.regions = new RegionGenerator(this.seed, this.plan);
    this.resetSession();
    this.chunks.setGenerator(new ChunkGenerator(this.regions, this.plan));
    this.field.reset();
  }

  /** Session-level reset without regenerating (restart on the same seed). */
  resetSession() {
    this.origin.reset();
    this.chunks.setOrigin(0, 0);
    this.materials.setOrigin(0, 0);
    this.lighting.reset();
    this.fog.densityMultiplier = 1;
  }

  /** @returns {{ x: number, z: number }} scene-local spawn point (tile centre) */
  spawnPoint() {
    const [sx, sz] = CONFIG.world.spawnTile;
    return { x: sx * TILE + TILE / 2 - this.origin.x, z: sz * TILE + TILE / 2 - this.origin.z };
  }

  /**
   * Synchronously load everything around a point (spawn / teleport / restart).
   * @param {number} x @param {number} z scene-local
   * @param {number} yaw
   */
  warmup(x, z, yaw) {
    this.chunks.warmup(x, z);
    this.field.update(1e9);
    this._updatePlace(x, z, true);
    this.fog.snap(x, z, yaw);
    this._biomeTimer = 0;
  }

  /**
   * Face the longest open sight line so a spawn or teleport never stares into a wall.
   * @param {number} x @param {number} z scene-local
   * @returns {number} yaw
   */
  bestYaw(x, z) {
    let best = 0;
    let bestD = -1;
    for (let i = 0; i < 16; i++) {
      const yaw = (i / 16) * Math.PI * 2;
      const d = this.grid.raycast(x, z, -Math.sin(yaw), -Math.cos(yaw), 80, true, true);
      if (d > bestD + 0.5) {
        bestD = d;
        best = yaw;
      }
    }
    return best;
  }

  /**
   * Per-frame world update (streaming, LOD, fog, light).
   * @param {number} dt
   * @param {import('three').Vector3} camPos scene-local camera position
   * @param {number} yaw camera yaw
   * @param {number} breath breathing-wallpaper strength 0..1
   */
  update(dt, camPos, yaw, breath) {
    this.time += dt;
    const x = camPos.x;
    const z = camPos.z;
    this._biomeTimer -= dt;
    if (this._biomeTimer <= 0 && this.regions) {
      this._biomeTimer = 0.5;
      this.biome = this.regions.biomeName(this.grid.tileX(x), this.grid.tileZ(z));
    }
    this.lod.update(dt, BIOME_TYPES[BIOME_ORDER.indexOf(this.biome)].lodRadius, this.fog.open);
    this.chunks.update(x, z);
    this.field.update(1.5);
    this.lighting.update(dt, x, z, this.origin.x, this.origin.z);
    this._placeTimer -= dt;
    if (this._placeTimer <= 0) {
      this._placeTimer = 0.2;
      this._updatePlace(x, z);
    }
    this.fog.update(dt, x, z, yaw);
    this.materials.update(this.time, camPos, breath, dt);
    this.sky.update(camPos, this.place);
    this.furniture.update(dt);
    // Subdivided walls only near the camera, only while they actually breathe.
    const high = breath > 0.001;
    for (const view of this.lighting.views) {
      const d = view.data;
      if (!d) continue;
      const near = Math.abs(d.cx - this.chunks.cx) <= 1 && Math.abs(d.cz - this.chunks.cz) <= 1;
      view.setHighDetail(high && near);
    }
  }

  /**
   * Absolute tile of a scene-local point.
   * @param {number} x @param {number} z
   */
  tileOf(x, z) {
    return { tx: this.grid.tileX(x), tz: this.grid.tileZ(z) };
  }
}
