import * as THREE from 'three';
import { CONFIG } from '../config.js';

/** @typedef {'low'|'medium'|'high'} TierName */

/**
 * Owns the WebGLRenderer, scene, camera and quality tier. Quality affects pixel ratio,
 * the dynamic light pool, shadows and whether post-processing runs; systems listen to
 * `quality:changed` on the bus and adapt.
 */
export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('../core/EventBus.js').EventBus} bus
   */
  constructor(canvas, bus) {
    this.canvas = canvas;
    this.bus = bus;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false,
    });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = CONFIG.render.toneExposure;
    // Several passes render per frame; count them all for the draw-call budget in F3.
    r.info.autoReset = false;
    r.shadowMap.enabled = false;
    r.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    const cc = CONFIG.render.clearColor;
    this.scene.background = new THREE.Color(cc[0], cc[1], cc[2]);

    this.camera = new THREE.PerspectiveCamera(
      CONFIG.settingsDefaults.fov,
      window.innerWidth / Math.max(1, window.innerHeight),
      CONFIG.render.cameraNear,
      CONFIG.fog.cameraFar,
    );
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.maxAnisotropy = r.capabilities.getMaxAnisotropy();
    /** @type {TierName} */
    this.tierName = 'medium';
    this.tier = CONFIG.quality.tiers.medium;
    /** 'auto' | TierName */
    this.qualitySetting = 'auto';
    this._slowTime = 0;
    /** Optional post-processing chain (set by PostFX). */
    /** @type {{ render: (dt: number) => void, setSize: (w: number, h: number, pr: number) => void, enabled: boolean } | null} */
    this.post = null;
    /** Extra render hooks run before the main render (portal views). */
    /** @type {Array<() => void>} */
    this.preRender = [];

    this.width = 1;
    this.height = 1;
    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  /** @returns {number} effective pixel ratio for the current tier */
  pixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    return Math.min(dpr, this.tier.pixelRatio);
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.width = w;
    this.height = h;
    const pr = this.pixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.post) this.post.setSize(w, h, pr);
    this.bus.emit('render:resize', { width: w, height: h, pixelRatio: pr });
  }

  /**
   * Apply a quality setting ('auto' starts at the configured tier and may drop).
   * @param {'auto'|TierName} setting
   */
  setQuality(setting) {
    this.qualitySetting = setting;
    const name = setting === 'auto' ? /** @type {TierName} */ (CONFIG.quality.autoStartTier) : setting;
    this._applyTier(name);
  }

  /** @param {TierName} name */
  _applyTier(name) {
    const changed = name !== this.tierName;
    this.tierName = name;
    this.tier = CONFIG.quality.tiers[name];
    this.renderer.shadowMap.enabled = this.tier.shadows;
    this._slowTime = 0;
    this.resize();
    this.bus.emit('quality:changed', { tier: name, config: this.tier, changed });
  }

  /**
   * Auto-quality: if the smoothed frame time stays above the budget for long enough,
   * drop one tier. Never raises quality automatically (that would oscillate).
   * @param {number} frameMs smoothed frame time
   * @param {number} dt seconds since last frame
   */
  updateAutoQuality(frameMs, dt) {
    if (this.qualitySetting !== 'auto') return;
    // One long frame (a stall, a tab switch, a big load) counts for no more than a few slow ones;
    // it's being slow for a while that lowers the quality, not a single hitch.
    dt = Math.min(dt, 0.05);
    if (frameMs > CONFIG.quality.autoDropFrameMs) this._slowTime += dt;
    else this._slowTime = Math.max(0, this._slowTime - dt * 0.5);
    if (this._slowTime < CONFIG.quality.autoDropSeconds) return;
    const order = CONFIG.quality.order;
    const i = order.indexOf(this.tierName);
    if (i > 0) {
      this._applyTier(/** @type {TierName} */ (order[i - 1]));
      this.bus.emit('director:log', `auto-quality → ${order[i - 1]}`);
    }
    this._slowTime = 0;
  }

  /**
   * Render one frame (through post-processing when the tier enables it).
   * @param {number} dt
   */
  render(dt) {
    const r = this.renderer;
    r.info.reset();
    for (let i = 0; i < this.preRender.length; i++) this.preRender[i]();
    if (this.post && this.post.enabled && this.tier.postFX) this.post.render(dt);
    else r.render(this.scene, this.camera);
  }

  /** @returns {{ calls: number, triangles: number, geometries: number, textures: number }} */
  stats() {
    const i = this.renderer.info;
    return {
      calls: i.render.calls,
      triangles: i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
    };
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}
