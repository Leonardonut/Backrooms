import * as THREE from 'three';
import { SKY_VARIANTS } from './textures/Sky.js';
import { ZONE } from './ChunkData.js';

/**
 * The dreamscape sky past the detailed area. Walls and ceilings under a dreamscape sample the
 * same panorama by view direction, so up close the room itself is the sky; further out, where
 * only the LOD floor is drawn, this dome fills everything else, and the sky has no edge. It is
 * drawn first, at the far plane, and only while the camera is in a dreamscape.
 */
export class SkyDome {
  /**
   * @param {THREE.Scene} scene
   * @param {import('./Materials.js').Materials} materials
   */
  constructor(scene, materials) {
    const U = materials.uniforms;
    this.variant = { value: 0 };
    const mat = new THREE.ShaderMaterial({
      name: 'skyDome',
      uniforms: { uSkyMap: U.uSkyMap, uSkyGain: U.uSkyGain, uVariant: this.variant },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vDir = w.xyz - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * w;
          gl_Position.z = gl_Position.w * 0.99999;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uSkyMap;
        uniform float uSkyGain;
        uniform float uVariant;
        varying vec3 vDir;
        void main() {
          vec3 dir = normalize(vDir);
          float u = atan(dir.x, -dir.z) * 0.15915494 + 0.5;
          float v = clamp((asin(clamp(dir.y, -1.0, 1.0)) + 0.5235988) / 2.0943951, 0.004, 0.996);
          vec3 col = textureLod(uSkyMap, vec2(u, 1.0 - (uVariant + 1.0) / ${SKY_VARIANTS.toFixed(1)} + v / ${SKY_VARIANTS.toFixed(1)}), 0.0).rgb * uSkyGain;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), mat);
    this.mesh.name = 'skyDome';
    this.mesh.renderOrder = -10;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /**
   * @param {THREE.Vector3} camPos scene-local camera position
   * @param {number} place ZONE × 8 + dreamscape variant
   */
  update(camPos, place) {
    const on = place >> 3 === ZONE.DREAM;
    this.mesh.visible = on;
    if (!on) return;
    this.variant.value = place & 7;
    this.mesh.position.copy(camPos);
  }
}
