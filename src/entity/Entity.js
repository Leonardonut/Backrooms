import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';

const E = CONFIG.entity;
const DEG = Math.PI / 180;

/**
 * A limb segment hanging down (−Y) from its pivot: a tapered capsule-ish cylinder with caps.
 * @param {number} len @param {number} r0 top radius @param {number} r1 bottom radius
 */
function limb(len, r0, r1) {
  const g = new THREE.CylinderGeometry(r0, r1, len, 10, 4, false);
  g.translate(0, -len / 2, 0);
  const top = new THREE.SphereGeometry(r0, 10, 6).translate(0, 0, 0);
  const bot = new THREE.SphereGeometry(r1, 10, 6).translate(0, -len, 0);
  return [g, top, bot];
}

/**
 * Build the Tall One: ~2.6 m, limbs too thin and too long, no face — just a slightly paler
 * oval where one should be. Every joint is a pivot group so the pose can be driven by code.
 * @param {THREE.Material} body @param {THREE.Material} face
 */
export function buildFigure(body, face) {
  const mk = (geos, mat) => {
    const grp = new THREE.Group();
    for (const g of geos) {
      const m = new THREE.Mesh(g, mat);
      m.castShadow = true;
      grp.add(m);
    }
    return grp;
  };
  const root = new THREE.Group();
  root.name = 'tallOne';
  const hips = new THREE.Group();
  hips.position.y = 1.36;
  root.add(hips);
  const pelvis = mk([new THREE.SphereGeometry(0.13, 12, 8).scale(1.15, 0.7, 0.8)], body);
  hips.add(pelvis);

  const spine = new THREE.Group();
  hips.add(spine);
  const torsoGeo = new THREE.CylinderGeometry(0.16, 0.1, 0.72, 12, 6).translate(0, 0.36, 0).scale(1, 1, 0.68);
  spine.add(mk([torsoGeo], body));
  // Ribs showing through: a few thin bands.
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.TorusGeometry(0.135 - i * 0.008, 0.009, 5, 16).rotateX(Math.PI / 2).scale(1, 1, 0.7).translate(0, 0.42 + i * 0.07, 0);
    spine.add(mk([rib], body));
  }
  const chest = new THREE.Group();
  chest.position.y = 0.72;
  spine.add(chest);
  chest.add(mk([new THREE.SphereGeometry(0.16, 12, 8).scale(1.25, 0.55, 0.7)], body));

  const neck = new THREE.Group();
  neck.position.y = 0.04;
  chest.add(neck);
  neck.add(mk([new THREE.CylinderGeometry(0.03, 0.04, 0.26, 8).translate(0, 0.13, 0)], body));
  const head = new THREE.Group();
  head.position.y = 0.26;
  neck.add(head);
  head.add(mk([new THREE.SphereGeometry(1, 16, 12).scale(0.1, 0.17, 0.115).translate(0, 0.15, 0)], body));
  // The face that isn't: a paler, slightly flattened oval.
  head.add(mk([new THREE.SphereGeometry(1, 16, 10).scale(0.072, 0.118, 0.03).translate(0, 0.15, -0.098)], face));

  /** @param {number} side −1 left, +1 right */
  const arm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.2, -0.02, 0);
    chest.add(shoulder);
    const upper = new THREE.Group();
    shoulder.add(upper);
    upper.add(mk(limb(0.64, 0.034, 0.026), body));
    const fore = new THREE.Group();
    fore.position.y = -0.64;
    upper.add(fore);
    fore.add(mk(limb(0.6, 0.026, 0.02), body));
    const hand = new THREE.Group();
    hand.position.y = -0.61;
    fore.add(hand);
    hand.add(mk([new THREE.BoxGeometry(0.06, 0.1, 0.022).translate(0, -0.05, 0)], body));
    const fingers = [];
    for (let f = 0; f < 4; f++) {
      const fg = new THREE.Group();
      fg.position.set((f - 1.5) * 0.017, -0.1, 0);
      hand.add(fg);
      fg.add(mk(limb(0.2 - Math.abs(f - 1.5) * 0.025, 0.008, 0.005), body));
      fingers.push(fg);
    }
    return { shoulder, upper, fore, hand, fingers };
  };
  /** @param {number} side */
  const leg = (side) => {
    const thigh = new THREE.Group();
    thigh.position.set(side * 0.09, 0, 0);
    hips.add(thigh);
    thigh.add(mk(limb(0.68, 0.05, 0.035), body));
    const shin = new THREE.Group();
    shin.position.y = -0.68;
    thigh.add(shin);
    shin.add(mk(limb(0.64, 0.035, 0.025), body));
    const foot = new THREE.Group();
    foot.position.y = -0.66;
    shin.add(foot);
    foot.add(mk([new THREE.BoxGeometry(0.07, 0.03, 0.2).translate(0, 0.0, -0.06)], body));
    return { thigh, shin, foot };
  };
  const L = arm(-1);
  const R = arm(1);
  const LL = leg(-1);
  const RL = leg(1);
  return { root, hips, spine, chest, neck, head, L, R, LL, RL };
}

/**
 * The entity's body and procedural animation. The brain moves a smooth position at 60 Hz; the
 * body only takes a new pose (and position) 12 times a second, like stop-motion, with a little
 * jitter each time. It stoops under low ceilings and now and then cocks its head at an angle a
 * neck shouldn't allow.
 */
export class Entity {
  /**
   * @param {{ scene: THREE.Scene, materials: import('../world/Materials.js').Materials }} deps
   */
  constructor(deps) {
    const body = new THREE.MeshStandardMaterial({ color: new THREE.Color(...E.color), roughness: E.roughness, metalness: 0.15 });
    body.defines = { FOG_SCALE: CONFIG.fog.entityFogScale.toFixed(3) };
    deps.materials.patch(body, 'entity', '#include <map_fragment>', null, 0.85, 0.5);
    const face = new THREE.MeshStandardMaterial({ color: new THREE.Color(...E.faceColor), roughness: 0.6, metalness: 0 });
    face.defines = { FOG_SCALE: CONFIG.fog.entityFogScale.toFixed(3) };
    deps.materials.patch(face, 'entityFace', '#include <map_fragment>', null, 0.85, 0.5);
    this.bodyMat = body;
    this.faceMat = face;
    this.fig = buildFigure(body, face);
    this.root = this.fig.root;
    this.root.visible = false;
    deps.scene.add(this.root);
    this.rng = new Rng(0x7a11);
    this.phase = 0;
    this._poseTimer = 0;
    this.tilt = 0;
    this._tiltTarget = 0;
    this._tiltTimer = 0;
    /** @type {'walk'|'idle'|'alert'|'chase'|'jumpscare'} */
    this.mode = 'idle';
    this._jit = 1;

    // The hallucination lookalike: same body, frozen in a watching pose.
    this.ghost = buildFigure(body, face);
    this.ghost.root.visible = false;
    deps.scene.add(this.ghost.root);
    this._poseFigure(this.ghost, 0, 0, 'idle', 0.45, -0.5, 0);
  }

  /** @param {boolean} v */
  setVisible(v) {
    this.root.visible = v;
  }

  /**
   * @param {number} dt frame time
   * @param {{ x: number, y: number, z: number, yaw: number, speed: number, mode: 'walk'|'idle'|'alert'|'chase'|'flinch'|'feed', headroom: number }} s
   */
  update(dt, s) {
    const stride = s.mode === 'chase' ? 2.3 : 1.5;
    this.phase += (s.speed * dt) / stride;
    // Random unnatural head tilts.
    this._tiltTimer -= dt;
    if (this._tiltTimer <= 0) {
      if (this.rng.chance(E.headTiltChancePerSecond) || s.mode === 'alert') {
        this._tiltTarget = (this.rng.chance(0.5) ? 1 : -1) * this.rng.range(E.headTiltDegrees[0], E.headTiltDegrees[1]) * DEG;
        this._tiltTimer = this.rng.range(E.headTiltSeconds[0], E.headTiltSeconds[1]);
      } else {
        this._tiltTarget = 0;
        this._tiltTimer = 1;
      }
    }
    this._poseTimer += dt;
    const step = 1 / E.poseHz;
    if (this._poseTimer < step) return;
    this._poseTimer %= step;
    // Tilt snaps between poses rather than easing: part of the wrongness.
    this.tilt = this._tiltTarget;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(0, s.yaw, 0);
    let stoop = s.headroom < 3.0 ? Math.min(0.85, Math.max(0.25, (2.95 - s.headroom) * 1.7 + 0.25)) : 0.12;
    // Bent right over whatever it caught.
    if (s.mode === 'feed') stoop = Math.max(stoop, 1.05);
    this.mode = s.mode;
    this._poseFigure(this.fig, this.phase, Math.min(1.3, s.speed / E.wanderSpeed), s.mode, stoop, this.tilt, 1);
  }

  /**
   * Drive every joint for one pose.
   * @param {ReturnType<typeof buildFigure>} f
   * @param {number} phase gait phase
   * @param {number} amp gait amplitude 0..1.3
   * @param {string} mode
   * @param {number} stoop forward bend (rad)
   * @param {number} tilt head roll (rad)
   * @param {number} jitter 0..1 stop-motion wobble
   */
  _poseFigure(f, phase, amp, mode, stoop, tilt, jitter) {
    this._jit = jitter;
    const p = phase * Math.PI * 2;
    const s = Math.sin(p);
    const c = Math.cos(p);
    const chase = mode === 'chase';
    const flinch = mode === 'flinch';
    const feed = mode === 'feed';
    const walking = mode === 'walk' || chase;
    const a = walking ? (chase ? 0.72 : 0.4) * Math.min(1, amp) : 0;
    // The limp: the left leg takes a short, dragging stride.
    const limp = 0.55;
    f.LL.thigh.rotation.set(a * s * limp + this._j(), 0, 0.03);
    f.RL.thigh.rotation.set(-a * s + this._j(), 0, -0.03);
    f.LL.shin.rotation.x = -(0.12 + Math.max(0, c) * a * 1.1 * limp) + this._j();
    f.RL.shin.rotation.x = -(0.12 + Math.max(0, -c) * a * 1.25) + this._j();
    f.LL.foot.rotation.x = 0.1;
    f.RL.foot.rotation.x = 0.1;
    f.hips.position.y = 1.36 - (walking ? Math.abs(s) * 0.04 : 0) - (chase ? 0.08 : 0);
    // A blow: it arches back, head snapped up, arms flung out.
    const lean = chase ? 0.38 : mode === 'alert' ? 0.05 : flinch ? -0.4 : 0;
    f.spine.rotation.set(-(stoop + lean) + this._j(), (walking ? s * 0.08 : 0) + this._j(), this._j());
    f.neck.rotation.set(stoop * 0.75 + lean * 0.6 + this._j(), this._j(), 0);
    f.head.rotation.set((mode === 'alert' ? 0.2 : flinch ? 0.65 : feed ? -0.45 : 0) + this._j(), this._j() * 2, tilt);
    // Arms: dangling pendulums normally, reaching when it runs.
    const reach = chase ? 0.95 : mode === 'jumpscare' ? 1.5 : mode === 'alert' ? 0.35 : flinch ? -0.5 : feed ? 0.6 : 0;
    const swing = walking ? a * 0.7 : 0;
    const spread = flinch ? 0.75 : feed ? 0.3 : 0;
    f.L.upper.rotation.set(reach - swing * s + this._j(), 0, -0.14 - spread + this._j());
    f.R.upper.rotation.set(reach + swing * s + this._j(), 0, 0.14 + spread + this._j());
    f.L.fore.rotation.set(0.25 + (chase ? 0.3 : 0) + this._j(), 0, 0);
    f.R.fore.rotation.set(0.25 + (chase ? 0.3 : 0) + this._j(), 0, 0);
    for (let i = 0; i < 4; i++) {
      const curl = 0.35 + (i % 2) * 0.15 + this._j() * 3;
      f.L.fingers[i].rotation.set(curl, 0, (i - 1.5) * 0.08);
      f.R.fingers[i].rotation.set(curl, 0, (i - 1.5) * 0.08);
    }
  }

  /** Stop-motion wobble for one joint. @returns {number} */
  _j() {
    return (this.rng.next() - 0.5) * 0.08 * this._jit;
  }

  /**
   * Freeze the body right in front of the camera for the catch (the camera has been snapped to
   * face it).
   * @param {THREE.Camera} camera
   */
  jumpscare(camera) {
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    // Planted a little further off and bent double, so the blank oval lands at eye level,
    // arms thrown wide around the frame.
    const x = camera.position.x + fwd.x * 1.3;
    const z = camera.position.z + fwd.z * 1.3;
    const floor = camera.position.y - 2.05;
    this.root.visible = true;
    this.root.position.set(x, floor, z);
    this.root.rotation.set(0, Math.atan2(fwd.x, fwd.z), 0);
    this._poseFigure(this.fig, 0, 0, 'jumpscare', 0.9, 0.9, 1.5);
  }

  /** Hallucination lookalike controls (see Hallucinations). */
  get silhouette() {
    return {
      show: (x, y, z, yaw) => {
        this.ghost.root.position.set(x, y, z);
        this.ghost.root.rotation.set(0, yaw + Math.PI, 0);
        this.ghost.root.visible = true;
      },
      hide: () => {
        this.ghost.root.visible = false;
      },
    };
  }
}
