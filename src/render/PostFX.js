import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';
import { VHS_GLSL } from './shaders/VHS.glsl.js';
import { SANITY_GLSL } from './shaders/Sanity.glsl.js';

const P = CONFIG.postfx;

/** The combined VHS + sanity shader (one full-screen pass). */
const CombinedShader = {
  name: 'LevelZeroVHS',
  uniforms: {
    tDiffuse: { value: null },
    tPrev: { value: null },
    time: { value: 0 },
    resolution: { value: new THREE.Vector2(1, 1) },
    grain: { value: P.grain },
    aberration: { value: P.aberration },
    vignette: { value: P.vignette },
    scanlines: { value: P.scanlines },
    jitter: { value: 0 },
    insanity: { value: 0 },
    warp: { value: P.sanityWarp },
    tear: { value: 0 },
    tearY: { value: 0.5 },
    afterimage: { value: 0 },
    dread: { value: 0 },
    pulseRate: { value: 6.3 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tPrev;
    uniform float time;
    uniform vec2 resolution;
    uniform float grain;
    uniform float aberration;
    uniform float vignette;
    uniform float scanlines;
    uniform float jitter;
    uniform float insanity;
    uniform float warp;
    uniform float tear;
    uniform float tearY;
    uniform float afterimage;
    uniform float dread;
    uniform float pulseRate;
    varying vec2 vUv;
    ${VHS_GLSL}
    ${SANITY_GLSL}
    void main() {
      vec2 uv = sanityWarp(vUv, insanity, warp, time);
      uv = vhsJitter(uv, jitter, time);
      uv = sanityTear(uv, tear, tearY, time);
      // Dread: a tracking band rolls up the frame when something is very close.
      float roll = 1.0 - smoothstep(0.0, 0.07, abs(uv.y - fract(time * 0.23)));
      uv.x += dread * ${P.dreadRoll.toFixed(4)} * roll * sin(uv.y * 420.0 + time * 55.0);
      float ab = aberration + insanity * ${P.sanityAberration.toFixed(4)} + dread * ${P.dreadAberration.toFixed(4)};
      vec3 col = vhsAberration(tDiffuse, uv, ab);
      col = mix(col, texture2D(tPrev, uv).rgb, afterimage);
      col = sanityDesaturate(col, insanity * ${P.sanityDesaturate.toFixed(3)});
      col = vhsScanlines(col, uv, resolution, scanlines, time);
      col = vhsGrain(col, uv, time, grain * (1.0 + insanity * 0.8 + dread * 0.6));
      col *= 1.0 - dread * ${P.dreadPulse.toFixed(3)} * (0.5 + 0.5 * sin(time * pulseRate));
      col = vhsVignette(col, vUv, vignette + insanity * 0.25 + dread * ${P.dreadVignette.toFixed(3)});
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * Post-processing: RenderPass → OutputPass (tone mapping to display space) → one combined VHS +
 * sanity pass. The afterimage keeps a snapshot of an earlier frame and briefly blends it back.
 * Disabled on the Low tier (a CSS vignette stands in).
 */
export class PostFX {
  /** @param {import('./Renderer.js').Renderer} renderer */
  constructor(renderer) {
    this.r = renderer;
    const gl = renderer.renderer;
    this.composer = new EffectComposer(gl);
    this.composer.addPass(new RenderPass(renderer.scene, renderer.camera));
    this.composer.addPass(new OutputPass());
    this.pass = new ShaderPass(CombinedShader);
    this.composer.addPass(this.pass);
    this.hist = new THREE.WebGLRenderTarget(4, 4);
    this.copy = new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: CombinedShader.vertexShader,
      fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tDiffuse, vUv); }',
    });
    this.pass.uniforms.tPrev.value = this.hist.texture;
    this.enabled = true;
    this.rng = new Rng(0x7ae);
    this.time = 0;
    this._jitterTimer = this.rng.range(P.jitterEvery[0], P.jitterEvery[1]);
    this._jitterLeft = 0;
    this._tearLeft = 0;
    this._after = 0;
    /** 0..1 current insanity (1 − sanity fraction, shaped). */
    this.insanity = 0;
    /** 0..1 how close something dangerous is (set by the game each frame). */
    this.dreadTarget = 0;
    this.dread = 0;
    this.reducedFlashing = false;
    this._capture = false;
    const U = this.pass.uniforms;
    // Capture the pre-VHS frame into the history target when an afterimage starts.
    const origRender = this.pass.render.bind(this.pass);
    this.pass.render = (renderer2, writeBuffer, readBuffer, dt, mask) => {
      if (this._capture) {
        this._capture = false;
        this.copy.uniforms.tDiffuse.value = readBuffer.texture;
        this.copy.renderToScreen = false;
        this.copy.render(renderer2, this.hist, readBuffer, dt, mask);
      }
      U.time.value = this.time;
      origRender(renderer2, writeBuffer, readBuffer, dt, mask);
    };
    renderer.post = this;
    renderer.bus.on('render:resize', (e) => this.setSize(e.width, e.height, e.pixelRatio));
    this.setSize(renderer.width, renderer.height, renderer.pixelRatio());
  }

  setSize(w, h, pr) {
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.hist.setSize(Math.floor(w * pr), Math.floor(h * pr));
    this.pass.uniforms.resolution.value.set(w * pr, h * pr);
  }

  /**
   * Per-frame effect state.
   * @param {number} dt
   * @param {number} sanityFraction 0..1 (1 = sane)
   */
  update(dt, sanityFraction) {
    this.time += dt;
    const U = this.pass.uniforms;
    const target = Math.max(0, Math.min(1, (1 - sanityFraction) * 1.25 - 0.1));
    this.insanity += (target - this.insanity) * Math.min(1, dt * 0.8);
    U.insanity.value = this.insanity;
    this.dread += (this.dreadTarget - this.dread) * Math.min(1, dt * (this.dreadTarget > this.dread ? 3 : 0.8));
    U.dread.value = this.dread;
    // Reduced flashing: a slow swell instead of a throb.
    U.pulseRate.value = this.reducedFlashing ? 1.6 : 6.3;
    // Occasional VHS tracking jitter.
    this._jitterTimer -= dt;
    if (this._jitterTimer <= 0) {
      this._jitterTimer = this.rng.range(P.jitterEvery[0], P.jitterEvery[1]);
      this._jitterLeft = this.rng.range(P.jitterSeconds[0], P.jitterSeconds[1]);
    }
    this._jitterLeft -= dt;
    U.jitter.value = this._jitterLeft > 0 ? P.jitterStrength * this.rng.range(0.4, 1) : 0;
    // Sanity: tearing and afterimages (reduced-flashing keeps them rare and soft).
    const flashScale = this.reducedFlashing ? 0.25 : 1;
    if (this._tearLeft > 0) {
      this._tearLeft -= dt;
      if (this._tearLeft <= 0) U.tear.value = 0;
    } else if (this.insanity > 0.35 && this.rng.chance(P.tearChancePerSecond * this.insanity * dt * flashScale)) {
      this._tearLeft = this.rng.range(0.05, 0.18);
      U.tear.value = this.rng.range(0.01, 0.05) * this.insanity;
      U.tearY.value = this.rng.range(0.1, 0.9);
    }
    if (this._after > 0) {
      this._after -= dt;
      U.afterimage.value = Math.max(0, (this._after / P.afterimageSeconds) * 0.55 * flashScale);
    } else {
      U.afterimage.value = 0;
      if (this.insanity > 0.5 && this.rng.chance(P.afterimageChancePerSecond * this.insanity * dt)) {
        this._capture = true;
        // Hold the snapshot for a beat, then let it fade in over the live image.
        this._after = P.afterimageSeconds;
      }
    }
  }

  /** @param {number} dt */
  render(dt) {
    this.composer.render(dt);
  }
}
