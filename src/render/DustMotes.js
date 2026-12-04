import * as THREE from 'three';

const N = 520;
/** How far round the camera they live (m): across, and up and down from your eye. */
const R = 7;
const UP = 1.7;
const DOWN = 1.9;
const _dir = new THREE.Vector3();
const _p = new THREE.Vector3();
const _prev = new THREE.Vector3();

const VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
varying vec3 vColor;
uniform float uScale;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // A speck of real size (mm) seen from here; never less than a pixel, and a sub-pixel one just fades.
  float px = aSize * uScale / max(0.2, -mv.z);
  gl_PointSize = clamp(px, 1.7, 5.0);
  vColor = aColor * clamp(px / 1.4, 0.15, 1.0);
}
`;
const FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  a *= a;
  gl_FragColor = vec4(vColor * a, 1.0);
}
`;

/**
 * Dust in the air: a few hundred specks, mostly too small to see until they cross the flashlight's
 * beam, where they catch it and glint. Each is a real size (a fraction of a millimetre up to a
 * fibre a couple of millimetres long), so they are a pixel or two across, never blobs. They move
 * the way dust does: carried by slow, swirling air currents that change from place to place and
 * moment to moment, jittered by tiny random kicks, sinking a little (the bigger ones faster),
 * stirred up in your wake when you walk or turn, and each tumbles, so it glints and goes dark as it
 * turns. They live in a box that follows the camera; one that drifts out comes back in somewhere
 * ahead, so there's always dust in the beam without simulating any more than these.
 */
export class DustMotes {
  /** @param {{ scene: THREE.Scene }} deps */
  constructor(deps) {
    this.pos = new Float32Array(N * 3);
    this.col = new Float32Array(N * 3);
    this.vel = new Float32Array(N * 3);
    this.size = new Float32Array(N);
    /** Phase, tumble rate, and how much it settles (bigger sinks faster). */
    this.ph = new Float32Array(N);
    this.spin = new Float32Array(N);
    this.fall = new Float32Array(N);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aColor', this.colAttr);
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.uniforms = { uScale: { value: 500 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    deps.scene.add(this.points);
    this._init = false;
    this.time = 0;
    this._cam = new THREE.Vector3();
    this._camV = new THREE.Vector3();
  }

  /**
   * The air's motion at a point: a few slow waves of different sizes and speeds crossing each
   * other (so dust swirls and eddies instead of all going one way). Metres per second.
   */
  _flow(x, y, z, t, out) {
    out.x = 0.07 * Math.sin(x * 0.55 + t * 0.21 + Math.sin(z * 0.4 + t * 0.13) * 1.6) + 0.03 * Math.sin(y * 1.7 + z * 0.9 - t * 0.37);
    out.z = 0.07 * Math.sin(z * 0.5 - t * 0.17 + Math.sin(x * 0.35 - t * 0.11) * 1.6) + 0.03 * Math.sin(y * 1.3 + x * 0.8 + t * 0.31);
    // Warm air rises a little where the waves say so, cool air sinks.
    out.y = 0.025 * Math.sin(x * 0.8 + z * 0.6 + t * 0.19) + 0.012 * Math.sin(x * 2.1 - z * 1.7 + t * 0.5);
  }

  /**
   * @param {number} dt
   * @param {THREE.Camera} camera
   * @param {{ on: boolean, level: number, illuminates: (p: THREE.Vector3) => boolean, light: THREE.Light, dir: THREE.Vector3 }} torch
   */
  update(dt, camera, torch) {
    this.time += dt;
    const c = camera.position;
    const fov = /** @type {THREE.PerspectiveCamera} */ (camera).fov || 70;
    const h = typeof window !== 'undefined' ? window.innerHeight * (window.devicePixelRatio || 1) : 720;
    // Pixels per metre at one metre away, for a 1 m object (a speck is a few mm: aSize is in metres).
    this.uniforms.uScale.value = h / (2 * Math.tan((fov * Math.PI) / 360));
    if (!this._init) {
      this._init = true;
      for (let i = 0; i < N; i++) this._spawn(i, c, camera, true);
      this._cam.copy(c);
    }
    // How fast you're moving through the air: the wake you stir.
    if (dt > 0) {
      _prev.copy(this._cam);
      this._camV.copy(c).sub(_prev).divideScalar(dt);
      if (this._camV.lengthSq() > 400) this._camV.set(0, 0, 0);
    }
    this._cam.copy(c);
    const cv = this._camV;
    const speed = Math.hypot(cv.x, cv.z);
    camera.getWorldDirection(_dir);
    const flow = { x: 0, y: 0, z: 0 };
    const t = this.time;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      if (dt > 0) {
        this._flow(this.pos[o], this.pos[o + 1], this.pos[o + 2], t, flow);
        // Ease the speck's velocity toward the air's (a light one follows it closely), plus
        // Brownian kicks, plus the slow settling.
        const follow = 1 - Math.exp(-dt * (0.9 + 0.5 / (this.size[i] * 500)));
        const kick = 0.05 * Math.sqrt(dt);
        this.vel[o] += (flow.x - this.vel[o]) * follow + (Math.random() - 0.5) * kick;
        this.vel[o + 1] += (flow.y - this.fall[i] - this.vel[o + 1]) * follow + (Math.random() - 0.5) * kick * 0.7;
        this.vel[o + 2] += (flow.z - this.vel[o + 2]) * follow + (Math.random() - 0.5) * kick;
        // Your wake: near you, and going somewhere, the air is pushed along and to the sides.
        if (speed > 0.3) {
          const dx = this.pos[o] - c.x;
          const dz = this.pos[o + 2] - c.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < 6.5) {
            const k = (1 - d2 / 6.5) * dt * 1.6;
            this.vel[o] += cv.x * k * 0.35 + dx * k * 0.5;
            this.vel[o + 2] += cv.z * k * 0.35 + dz * k * 0.5;
          }
        }
        this.pos[o] += this.vel[o] * dt;
        this.pos[o + 1] += this.vel[o + 1] * dt;
        this.pos[o + 2] += this.vel[o + 2] * dt;
      }
      // Out of the box: back in, somewhere ahead.
      if (Math.abs(this.pos[o] - c.x) > R || Math.abs(this.pos[o + 2] - c.z) > R || this.pos[o + 1] < c.y - DOWN || this.pos[o + 1] > c.y + UP) this._spawn(i, c, camera, false);
      // Bright in the beam (fading toward its edge and far end), a faint glimmer elsewhere. Each
      // tumbles, so it flashes as a face turns to the light.
      _p.set(this.pos[o], this.pos[o + 1], this.pos[o + 2]);
      const tumble = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * this.spin[i] + this.ph[i]), 2);
      let b = (0.09 + 0.04 * Math.sin(t * 0.7 + this.ph[i])) * tumble;
      if (torch.on && torch.illuminates(_p)) {
        const d = _p.distanceTo(torch.light.position);
        const cos = _p.sub(torch.light.position).normalize().dot(torch.dir);
        b = (0.1 + 0.9 * Math.max(0, (cos - 0.85) / 0.15)) * Math.max(0, 1 - d / 11) * tumble * torch.level * (0.6 + this.size[i] * 260) * 2.4;
      }
      this.col[o] = b * 1.5;
      this.col[o + 1] = b * 1.44;
      this.col[o + 2] = b * 1.27;
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
  }

  /** @param {number} i @param {THREE.Vector3} c @param {THREE.Camera} camera @param {boolean} anywhere */
  _spawn(i, c, camera, anywhere) {
    const o = i * 3;
    let a = Math.random() * Math.PI * 2;
    let d = Math.sqrt(Math.random()) * R;
    if (!anywhere) {
      // Ahead of where you're looking, so the beam always has some.
      camera.getWorldDirection(_dir);
      a = Math.atan2(_dir.x, _dir.z) + (Math.random() - 0.5) * 2.2;
      d = R * (0.55 + Math.random() * 0.4);
    }
    this.pos[o] = c.x + Math.sin(a) * d;
    this.pos[o + 1] = c.y - DOWN + Math.random() * (UP + DOWN);
    this.pos[o + 2] = c.z + Math.cos(a) * d;
    this.vel[o] = this.vel[o + 1] = this.vel[o + 2] = 0;
    this.ph[i] = Math.random() * 6.28;
    this.spin[i] = 0.6 + Math.random() * 3.5;
    // Mostly fine (0.2-0.6 mm across... drawn a little larger), a few fibres and flakes.
    const r = Math.random();
    this.size[i] = r < 0.8 ? 0.0025 + Math.random() * 0.003 : r < 0.97 ? 0.006 + Math.random() * 0.004 : 0.011 + Math.random() * 0.006;
    this.fall[i] = 0.004 + this.size[i] * 2.2;
    this.points.geometry.getAttribute('aSize').needsUpdate = true;
  }

  /** Shift with the floating origin. @param {number} dx @param {number} dz */
  translate(dx, dz) {
    for (let i = 0; i < N; i++) {
      this.pos[i * 3] += dx;
      this.pos[i * 3 + 2] += dz;
    }
    this._cam.x += dx;
    this._cam.z += dz;
  }
}
