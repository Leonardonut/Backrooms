import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ZONE } from './ChunkData.js';

const F = CONFIG.fog;
const Z = CONFIG.zones;
let installed = false;

/** Steps of the far-colour blend packed into the fog density's integer part. */
const FAR_STEPS = 63;

/**
 * FogExp2 whose uniform also carries how far the haze darkens with distance. Three uploads
 * `fog.density` to every material; the integer part holds the far blend (0 = fade to near-black,
 * 1 = stay the haze colour, as under an open sky) and the fraction the real density, which the
 * patched fog chunk splits apart again. Code reading `density` gets the packed value, so
 * everything else reads `plainDensity`; assigning `density` sets the plain density.
 */
export class ZoneFog extends THREE.FogExp2 {
  /** @param {THREE.ColorRepresentation} color @param {number} density */
  constructor(color, density) {
    super(color, density);
    this.farBlend = 0;
  }

  get density() {
    return this.plainDensity + Math.round(Math.min(1, Math.max(0, this.farBlend || 0)) * FAR_STEPS);
  }

  set density(v) {
    this.plainDensity = Math.min(0.999, Math.max(0, v));
  }
}

/**
 * Replace three's fog chunk (once, before any material compiles) with a two-tone version:
 * near fog is the yellow-grey haze, and as the fog factor climbs it ramps to near-black, so far
 * away things sink into darkness rather than into a flat grey wall. Materials can define
 * FOG_SCALE (< 1) to be fogged less: emissive panels and the entity's silhouette read through
 * the haze from much further away, which is what makes the halls feel enormous.
 */
export function installFogChunk() {
  if (installed) return;
  installed = true;
  const far = F.farColor.map((v) => v.toFixed(5)).join(', ');
  THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  float fogDepthScaled = vFogDepth;
  #ifdef FOG_SCALE
    fogDepthScaled *= FOG_SCALE;
  #endif
  #ifdef WORLD_FOGMUL
    fogDepthScaled *= fogMul;
  #endif
  #ifdef FOG_EXP2
    float fogFarBlend = floor( fogDensity );
    float fogDens = fogDensity - fogFarBlend;
    fogFarBlend /= ${FAR_STEPS}.0;
    float fogFactor = 1.0 - exp( - fogDens * fogDens * fogDepthScaled * fogDepthScaled );
  #else
    float fogFarBlend = 0.0;
    float fogFactor = smoothstep( fogNear, fogFar, fogDepthScaled );
  #endif
  vec3 fogFarTone = mix( vec3( ${far} ), fogColor, fogFarBlend );
  vec3 fogTone = mix( fogColor, fogFarTone, smoothstep( ${F.farRamp[0].toFixed(4)}, ${F.farRamp[1].toFixed(4)}, fogFactor ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTone, fogFactor );
#endif
`;
}

/**
 * Adaptive FogExp2: a few times per second, cast a fan of rays through the wall grid in the
 * view direction and set the fog so visibility roughly matches the open distance. Corridors get
 * tight fog (hiding how small they are); cathedral halls get thin fog so the far wall fades in
 * softly instead of popping.
 */
export class FogController {
  /**
   * @param {THREE.Scene} scene
   * @param {import('./WorldGrid.js').WorldGrid} grid
   */
  constructor(scene, grid) {
    installFogChunk();
    this.grid = grid;
    this.fog = new ZoneFog(new THREE.Color(...F.color), F.densityMax);
    scene.fog = this.fog;
    this.background = new THREE.Color(...F.farColor);
    scene.background = this.background;
    /** Place under the camera (ZONE × 8 + dreamscape variant) and what it asks of the fog. */
    this.place = 0;
    this._color = new THREE.Color(...F.color);
    this._farBlend = 0;
    this._densityMin = F.densityMin;
    this._far = new THREE.Color(...F.farColor);
    this._bg = new THREE.Color();
    /** Density multiplier of the current place. */
    this._scale = 1;
    this.density = F.densityMax;
    this.targetDensity = F.densityMax;
    this.openDistance = 10;
    this._openSmoothed = 10;
    this._timer = 0;
    this._samples = new Float32Array(F.rays);
    /** Multiplier from the director / blackouts (1 = normal). */
    this.densityMultiplier = 1;
  }

  /**
   * The camera is now in this place: fade the haze toward its colour. Poolrooms are a pale
   * aqua glare, the hotel a dim brown, the courtyard near-black; a dreamscape's haze is its
   * horizon and never darkens, and is thick enough to hide where the detail ends.
   * @param {number} place ZONE × 8 + variant
   */
  setPlace(place) {
    this.place = place;
    const zone = place >> 3;
    let c = F.color;
    let far = 0;
    let min = F.densityMin;
    this._scale = zone === ZONE.POOL ? Z.pool.fogScale : zone === ZONE.BASE || zone === ZONE.FACILITY ? 0.45 : 1;
    if (zone === ZONE.POOL) { c = Z.poolFog; far = 0.75; }
    else if (zone === ZONE.HOTEL) { c = Z.hotelFog; }
    else if (zone === ZONE.COURTYARD) { c = Z.courtyardFog; far = 0.3; }
    else if (zone === ZONE.BASE) { c = CONFIG.base.fog; min = 0.012; }
    else if (zone === ZONE.FACILITY) { c = CONFIG.base.facilityFog; min = 0.012; }
    else if (zone === ZONE.DREAM) {
      const v = place & 7;
      c = Z.dreamFog[v] || Z.dreamFog[0];
      far = v === 2 ? 0.65 : 1;
      // The real world's air is clearer than a dream's.
      min = v === 3 ? 0.009 : 0.02;
    }
    this._color.setRGB(c[0], c[1], c[2]);
    this._farBlend = far;
    this._densityMin = min;
  }

  /** Snap to the current space (after a spawn or teleport). */
  snap(x, z, yaw) {
    this._sample(x, z, yaw);
    this.density = this.targetDensity;
    this._openSmoothed = this.openDistance;
    this.fog.density = this.density * this._scale;
    this.fog.color.copy(this._color);
    this.fog.farBlend = this._farBlend;
    this._syncBackground();
  }

  _syncBackground() {
    this._bg.copy(this._far).lerp(this.fog.color, this.fog.farBlend);
    this.background.copy(this._bg);
  }

  /**
   * @param {number} dt
   * @param {number} x scene-local camera x
   * @param {number} z
   * @param {number} yaw camera yaw
   */
  update(dt, x, z, yaw) {
    this._timer -= dt;
    if (this._timer <= 0) {
      this._timer = 1 / F.sampleHz;
      this._sample(x, z, yaw);
    }
    const k = 1 - Math.exp(-dt / F.blendSeconds);
    this.density += (this.targetDensity - this.density) * k;
    this._openSmoothed += (this.openDistance - this._openSmoothed) * k;
    this.fog.density = this.density * this.densityMultiplier * this._scale;
    this.fog.color.lerp(this._color, k);
    this.fog.farBlend += (this._farBlend - this.fog.farBlend) * k;
    this._syncBackground();
  }

  /** @returns {number} smoothed open distance (drives the LOD radius) */
  get open() {
    return this._openSmoothed;
  }

  _sample(x, z, yaw) {
    const n = F.rays;
    const fan = (F.fanDegrees * Math.PI) / 180;
    const s = this._samples;
    for (let i = 0; i < n; i++) {
      const a = yaw + (n === 1 ? 0 : (i / (n - 1) - 0.5) * fan);
      // Pillars don't close a space visually (you see between them), so ignore them here.
      s[i] = this.grid.raycast(x, z, -Math.sin(a), -Math.cos(a), F.maxRayDistance, false, false);
    }
    // Mean of the longer half: a single long corridor down the middle of the view is what the
    // eye follows, but one short wall at the edge of the fan shouldn't collapse the fog.
    s.sort();
    let sum = 0;
    let cnt = 0;
    for (let i = n >> 1; i < n; i++) {
      sum += s[i];
      cnt++;
    }
    let open = sum / Math.max(1, cnt);
    // High ceilings open the space too (a hall with a 25 m ceiling feels far bigger).
    const ceil = this.grid.ceilAt(x, z) - this.grid.floorAt(x, z);
    open = Math.max(open, ceil * F.ceilingOpenFactor);
    this.openDistance = open;
    const vis = Math.max(1, open * F.visibilityScale);
    // FogExp2 reaches ~98 % at density × distance ≈ 2.
    this.targetDensity = Math.min(F.densityMax, Math.max(this._densityMin, 2 / vis));
  }
}
