import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';
import { Rng } from '../core/rng.js';

const TAU = Math.PI * 2;
const P = CONFIG.player;
const A = CONFIG.avatar;

// Proportions (metres). Root at the feet, facing −Z.
const HIP_Y = 0.66;
const THIGH = 0.3;
const SHIN = 0.3;
const ANKLE_Y = HIP_Y - THIGH - SHIN;
const LOG_R = 0.19;
const LOG_BOTTOM = -0.04;
const LOG_TOP = 1.13;
const SHOULDER_Y = 0.56;
const UPPER = 0.29;
const FORE = 0.27;
/** Where the face sits on the log (body-local heights). */
const EYE_Y = 0.9;
const EYE_A = 0.4;
const EYE_R = 0.05;

// ---------------------------------------------------------------------------------------------
// Textures
// ---------------------------------------------------------------------------------------------

/**
 * Side grain of the log: warm brown with long wavy fibres, a few darker cracks down the front
 * and dark bark swirls on the back. u runs round the log (u = 0.5 is the front), v up it.
 */
function woodTexture() {
  const W = 512;
  const Hh = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Hh;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const img = ctx.createImageData(W, Hh);
  const rng = new Rng(0x1065);
  const ph = [rng.range(0, 9), rng.range(0, 9), rng.range(0, 9)];
  for (let y = 0; y < Hh; y++) {
    const v = y / Hh;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const warp = Math.sin(v * 7 + u * 5 + ph[0]) * 0.9 + Math.sin(v * 19 + ph[1]) * 0.25;
      const g1 = Math.sin(u * TAU * 22 + warp);
      const g2 = Math.sin(u * TAU * 61 + warp * 1.7 + ph[2]);
      const g3 = Math.sin(u * TAU * 140 + v * 3);
      let k = 0.9 + g1 * 0.05 + g2 * 0.035 + g3 * 0.02;
      // Fine dark fibres.
      if (Math.abs(Math.sin(u * TAU * 9 + warp * 0.6)) < 0.025) k *= 0.8;
      // Lighter toward the front (where the light catches the rounded face), darker behind.
      const front = Math.cos((u - 0.5) * TAU);
      k *= 0.88 + 0.12 * front;
      const i = (y * W + x) * 4;
      img.data[i] = Math.min(255, 142 * k);
      img.data[i + 1] = Math.min(255, 98 * k);
      img.data[i + 2] = Math.min(255, 62 * k);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Cracks down the lower front.
  ctx.strokeStyle = 'rgba(40, 22, 10, 0.55)';
  ctx.lineWidth = 1.5;
  for (const [u0, v0, v1] of [[0.46, 0.08, 0.45], [0.535, 0.05, 0.38], [0.5, 0.02, 0.22]]) {
    ctx.beginPath();
    ctx.moveTo(u0 * W, Hh - v0 * Hh);
    for (let t = 0; t <= 1; t += 0.1) ctx.lineTo((u0 + Math.sin(t * 5) * 0.004) * W, Hh - (v0 + (v1 - v0) * t) * Hh);
    ctx.stroke();
  }
  // Bark swirls on the back (u near 0 / 1).
  ctx.strokeStyle = 'rgba(28, 16, 8, 0.75)';
  ctx.lineCap = 'round';
  const swirl = (u, v, s, w) => {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(u * W, Hh - v * Hh);
    ctx.bezierCurveTo((u + 0.03 * s) * W, Hh - (v + 0.08) * Hh, (u - 0.04 * s) * W, Hh - (v + 0.14) * Hh, (u + 0.02 * s) * W, Hh - (v + 0.24) * Hh);
    ctx.stroke();
  };
  swirl(0.03, 0.62, 1, 5);
  swirl(0.07, 0.55, -1, 4);
  swirl(0.95, 0.66, 1, 4);
  swirl(0.9, 0.58, -1, 3);
  swirl(0.02, 0.35, -1, 3);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** The cut top: pale end grain in rings. */
function ringTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      const a = Math.atan2(dy, dx);
      const ring = Math.sin(r * 52 + Math.sin(a * 3) * 0.6);
      let k = 0.93 + ring * 0.05 - r * 0.12;
      if (r > 0.9) k *= 0.8;
      const i = (y * S + x) * 4;
      img.data[i] = Math.min(255, 196 * k);
      img.data[i + 1] = Math.min(255, 142 * k);
      img.data[i + 2] = Math.min(255, 88 * k);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Eyeball: white, a brown iris and a black pupil facing −Z (u = 0.75 on a sphere). */
function eyeTexture() {
  const W = 256;
  const Hh = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Hh;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#f2eee6';
  ctx.fillRect(0, 0, W, Hh);
  const cx = 0.75 * W;
  const cy = Hh / 2;
  const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 21);
  grad.addColorStop(0, '#5a3a1c');
  grad.addColorStop(0.7, '#6b4524');
  grad.addColorStop(1, '#2a180a');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 21, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#060404';
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, TAU);
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

/** A limb hanging down (−Y) from its pivot: tapered tube with round ends. */
function limb(len, r0, r1, radial = 12) {
  const g = new THREE.CylinderGeometry(r0, r1, len, radial, 3, true).translate(0, -len / 2, 0);
  const top = new THREE.SphereGeometry(r0, radial, 8);
  const bot = new THREE.SphereGeometry(r1, radial, 8).translate(0, -len, 0);
  return merge([g, top, bot]);
}

/** @param {THREE.BufferGeometry[]} geos */
function merge(geos) {
  // Every part needs the same attributes to merge.
  for (const g of geos) {
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
  }
  const m = /** @type {THREE.BufferGeometry} */ (mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g))));
  for (const g of geos) g.dispose();
  return m;
}

/** A point on the log's surface at body-local height y and angle a from the front (+ = its left). */
function onLog(a, y, lift = 0) {
  const r = LOG_R + lift;
  return new THREE.Vector3(-Math.sin(a) * r, y, -Math.cos(a) * r);
}

/** Sweep a small circle along points (for brows and the smile). */
function tubeAlong(pts, r, radial = 8) {
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, Math.max(8, pts.length * 3), r, radial, false);
}

// ---------------------------------------------------------------------------------------------
// The avatar
// ---------------------------------------------------------------------------------------------

/**
 * The player's body, shown in admin mode's third-person view: a walking log with a big-eyed grin,
 * thin wooden arms and legs, bare feet, and a club in its right hand. Posed procedurally from the
 * player's own movement: a waddling walk, a run, a crouch, idle sway, and blinks. Its eyes look
 * where the camera looks.
 */
export class PlayerAvatar {
  /**
   * @param {{ scene: THREE.Scene, materials: import('../world/Materials.js').Materials }} deps
   */
  constructor(deps) {
    const mk = (kind, params) => {
      const m = new THREE.MeshStandardMaterial(params);
      m.defines = { FOG_SCALE: CONFIG.fog.entityFogScale.toFixed(3) };
      deps.materials.patch(m, kind, '#include <map_fragment>', null, 0.85, 0.5);
      return m;
    };
    const wood = woodTexture();
    this.wood = mk('avatarWood', { map: wood, roughness: 0.62, metalness: 0 });
    this.top = mk('avatarTop', { map: ringTexture(), roughness: 0.75, metalness: 0 });
    this.eye = mk('avatarEye', { map: eyeTexture(), roughness: 0.18, metalness: 0 });
    this.dark = mk('avatarDark', { color: new THREE.Color(0.035, 0.022, 0.014), roughness: 0.8, metalness: 0 });
    this.rng = new Rng(0xa7a7);
    this._build();
    this.root.visible = false;
    deps.scene.add(this.root);
    // State.
    this.phase = 0;
    this.amp = 0;
    this.run = 0;
    this.bodyYaw = 0;
    this.time = 0;
    this._blink = 2;
    this._blinkT = 0;
    this._lastX = 0;
    this._lastZ = 0;
    this._snap = true;
    /** Camera pull-back factor (eases out, snaps in against walls). */
    this._camK = 1;
    this.visible = false;
  }

  _build() {
    const wood = this.wood;
    const mesh = (geo, mat) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      return m;
    };
    this.root = new THREE.Group();
    this.root.name = 'playerAvatar';
    this.body = new THREE.Group();
    this.body.rotation.order = 'YXZ';
    this.body.position.y = HIP_Y;
    this.root.add(this.body);

    // --- The log ---------------------------------------------------------------------------
    const h = LOG_TOP - LOG_BOTTOM;
    const log = new THREE.CylinderGeometry(LOG_R, LOG_R * 1.03, h, 48, 30, true);
    // Face forward (−Z at u = 0.5): three.js cylinders start u = 0 at +Z, so this already holds.
    const p = log.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i) + h / 2 + LOG_BOTTOM;
      const z = p.getZ(i);
      const a = Math.atan2(-x, -z);
      let r = 1 + 0.012 * Math.sin(a * 5 + y * 3) + 0.006 * Math.sin(a * 13 - y * 9);
      // Cheeks pushed up by the grin.
      for (const s of [-1, 1]) {
        const da = a - s * 0.5;
        const dy = y - (EYE_Y - 0.17);
        r += 0.07 * Math.exp(-(da * da) / 0.03 - (dy * dy) / 0.004);
      }
      // Brow ridge and a soft rounded rim at the top.
      r += 0.03 * Math.exp(-(a * a) / 0.25 - ((y - (EYE_Y + 0.075)) ** 2) / 0.0012);
      const rim = Math.max(0, (y - (LOG_TOP - 0.035)) / 0.035);
      r -= rim * rim * 0.07;
      p.setXYZ(i, x * r, y, z * r);
    }
    log.computeVertexNormals();
    this.body.add(mesh(log, wood));
    const cap = new THREE.CircleGeometry(LOG_R * 0.935, 48).rotateX(-Math.PI / 2).translate(0, LOG_TOP, 0);
    this.body.add(mesh(cap, this.top));
    const bottom = new THREE.CircleGeometry(LOG_R * 1.03, 32).rotateX(Math.PI / 2).translate(0, LOG_BOTTOM, 0);
    this.body.add(mesh(bottom, this.top));

    // --- Face --------------------------------------------------------------------------------
    this.eyes = [];
    for (const s of [-1, 1]) {
      const at = onLog(s * EYE_A, EYE_Y, -EYE_R * 0.45);
      const socket = new THREE.Group();
      socket.position.copy(at);
      socket.rotation.y = s * EYE_A * 0.6;
      this.body.add(socket);
      const ball = mesh(new THREE.SphereGeometry(EYE_R, 20, 14), this.eye);
      socket.add(ball);
      // Lids: a thin rim of wood round the top of the eye.
      const lid = mesh(new THREE.SphereGeometry(EYE_R * 1.08, 20, 10, 0, TAU, 0, Math.PI * 0.2), wood);
      lid.rotation.x = 0.1;
      socket.add(lid);
      this.eyes.push({ socket, ball, lid });
      // Brow: thick and dark, arched.
      const brow = [];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const a = s * (0.13 + t * 0.52);
        brow.push(onLog(a, EYE_Y + 0.085 + Math.sin(t * Math.PI) * 0.018 - t * 0.008, 0.028));
      }
      this.body.add(mesh(tubeAlong(brow, 0.016), this.dark));
    }
    // Nose: a big rounded wedge.
    const nose = merge([
      new THREE.CapsuleGeometry(0.034, 0.07, 6, 12).rotateX(0.55).translate(0, EYE_Y - 0.06, -LOG_R - 0.035),
      new THREE.SphereGeometry(0.045, 16, 12).scale(1.1, 0.9, 1).translate(0, EYE_Y - 0.1, -LOG_R - 0.05),
      new THREE.SphereGeometry(0.022, 10, 8).translate(-0.035, EYE_Y - 0.115, -LOG_R - 0.03),
      new THREE.SphereGeometry(0.022, 10, 8).translate(0.035, EYE_Y - 0.115, -LOG_R - 0.03),
    ]);
    this.body.add(mesh(nose, wood));
    // The grin, and a lower lip under it.
    const smile = [];
    const lip = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12 * 2 - 1;
      const a = t * 0.62;
      const y = EYE_Y - 0.19 + t * t * 0.055;
      smile.push(onLog(a, y, 0.02 + 0.045 * Math.exp(-(((Math.abs(a) - 0.5) / 0.12) ** 2))));
      if (Math.abs(t) < 0.8) lip.push(onLog(a * 0.9, y - 0.03 + t * t * 0.01, 0.018));
    }
    this.body.add(mesh(tubeAlong(smile, 0.011), this.dark));
    this.body.add(mesh(tubeAlong(lip, 0.014), wood));

    // --- Arms ----------------------------------------------------------------------------------
    /** @param {number} s −1 its right (+X, since it faces −Z), +1 its left */
    const arm = (s) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(-s * (LOG_R + 0.012), SHOULDER_Y, 0.02);
      shoulder.rotation.order = 'YXZ';
      this.body.add(shoulder);
      shoulder.add(mesh(limb(UPPER, 0.032, 0.026), wood));
      const fore = new THREE.Group();
      fore.position.y = -UPPER;
      shoulder.add(fore);
      fore.add(mesh(limb(FORE, 0.026, 0.022), wood));
      const hand = new THREE.Group();
      hand.position.y = -FORE - 0.01;
      fore.add(hand);
      const right = s < 0;
      const parts = [new THREE.SphereGeometry(1, 12, 10).scale(0.03, 0.045, 0.02).translate(0, -0.035, 0)];
      if (right) {
        // A fist round the club.
        parts.push(new THREE.CapsuleGeometry(0.019, 0.035, 4, 8).rotateZ(Math.PI / 2).translate(0, -0.068, -0.015));
        parts.push(new THREE.CapsuleGeometry(0.011, 0.025, 4, 6).rotateX(0.8).translate(s * 0.025, -0.045, -0.02));
      } else {
        // Open, fingers relaxed and a little curled.
        for (let f = 0; f < 4; f++) {
          const len = 0.055 - Math.abs(f - 1.5) * 0.007;
          parts.push(new THREE.CapsuleGeometry(0.0075, len, 3, 6).translate(0, -len / 2, 0).rotateX(0.35 + f * 0.05).translate((f - 1.5) * 0.013, -0.07, -0.004));
        }
        parts.push(new THREE.CapsuleGeometry(0.008, 0.035, 3, 6).translate(0, -0.02, 0).rotateZ(-s * 0.7).rotateX(0.5).translate(-s * 0.026, -0.03, -0.01));
      }
      hand.add(mesh(merge(parts), wood));
      return { shoulder, fore, hand };
    };
    this.armR = arm(-1);
    this.armL = arm(1);
    // The club: a lathe of a bat, knob up in the fist, fat end down and forward.
    const prof = [];
    const L = 0.78;
    const radius = (t) => (t < 0.03 ? 0.026 : t < 0.06 ? 0.019 : 0.019 + 0.034 * Math.pow(Math.max(0, (t - 0.25) / 0.75), 1.4));
    // Bottom (fat end, rounded) to top (knob): a lathe wants its profile going up.
    prof.push(new THREE.Vector2(0, -L));
    for (let k = 30; k >= 0; k--) {
      const t = k / 30;
      const round = t > 0.94 ? Math.sqrt(Math.max(0.05, 1 - ((t - 0.94) / 0.06) ** 2)) : 1;
      prof.push(new THREE.Vector2(radius(t) * round, -t * L));
    }
    prof.push(new THREE.Vector2(0, 0));
    const club = new THREE.LatheGeometry(prof, 16).translate(0, 0.14, 0);
    const clubMesh = mesh(club, wood);
    clubMesh.position.set(0, -0.068, -0.015);
    clubMesh.rotation.set(0.8, 0, 0.3);
    this.armR.hand.add(clubMesh);

    // --- Legs ------------------------------------------------------------------------------------
    const leg = (s) => {
      const thigh = new THREE.Group();
      thigh.position.set(-s * 0.085, 0.01, 0.01);
      this.body.add(thigh);
      thigh.add(mesh(limb(THIGH, 0.038, 0.03), wood));
      const shin = new THREE.Group();
      shin.position.y = -THIGH;
      thigh.add(shin);
      shin.add(mesh(limb(SHIN, 0.03, 0.025), wood));
      const foot = new THREE.Group();
      foot.position.y = -SHIN;
      shin.add(foot);
      const parts = [
        new THREE.SphereGeometry(1, 16, 10).scale(0.045, 0.028, 0.105).translate(0, -0.03, -0.055),
        new THREE.SphereGeometry(0.03, 10, 8).translate(0, -0.03, 0.02),
      ];
      for (let k = 0; k < 5; k++) {
        const r = k === 0 ? 0.014 : 0.0105 - k * 0.0008;
        parts.push(new THREE.SphereGeometry(r, 8, 6).translate(s * 0.03 - s * k * 0.016, -0.045, -0.155 + Math.abs(k - 1) * 0.006));
      }
      foot.add(mesh(merge(parts), wood));
      return { thigh, shin, foot };
    };
    this.legR = leg(-1);
    this.legL = leg(1);
  }

  /** @param {boolean} v */
  setVisible(v) {
    this.visible = v;
    this.root.visible = v;
    if (!v) this._snap = true;
  }

  /**
   * Pose it for this render frame from the player's state.
   * @param {number} dt frame time
   * @param {import('./PlayerController.js').PlayerController} pl
   * @param {number} alpha interpolation between fixed steps
   */
  update(dt, pl, alpha) {
    this.time += dt;
    const x = pl.prevPosition.x + (pl.position.x - pl.prevPosition.x) * alpha;
    const z = pl.prevPosition.z + (pl.position.z - pl.prevPosition.z) * alpha;
    const eye = pl.prevEyeY + (pl.eyeY - pl.prevEyeY) * alpha;
    const crouch = easeInOut(pl.crouchT);
    const y = eye - (P.eyeHeight + (P.crouchEyeHeight - P.eyeHeight) * crouch);
    if (this._snap) {
      this._snap = false;
      this._lastX = x;
      this._lastZ = z;
      this.bodyYaw = pl.yaw;
    }
    const dx = x - this._lastX;
    const dz = z - this._lastZ;
    this._lastX = x;
    this._lastZ = z;
    const speed = dt > 0 ? Math.min(12, Math.hypot(dx, dz) / dt) : 0;
    // Face the way it's walking; stood still, it keeps its heading.
    if (speed > 0.4) {
      const want = Math.atan2(-dx, -dz);
      let d = want - this.bodyYaw;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      this.bodyYaw += d * Math.min(1, dt * A.turnRate);
    }
    const k = 1 - Math.exp(-dt * 8);
    this.amp += (Math.min(1, speed / P.walkSpeed) - this.amp) * k;
    this.run += ((pl.sprinting ? 1 : 0) - this.run) * (1 - Math.exp(-dt * 5));
    const stride = pl.crouching ? P.strideCrouch : 1.3 + 0.55 * this.run;
    this.phase = (this.phase + (speed * dt) / stride) % 1;
    this.root.position.set(x, y, z);
    this.root.rotation.set(0, this.bodyYaw, 0);
    this._pose(dt, crouch, pl);
  }

  _pose(dt, crouch, pl) {
    const ph = this.phase * TAU;
    const s = Math.sin(ph);
    const c = Math.cos(ph);
    const amp = this.amp;
    const run = this.run;
    const t = this.time;
    // Legs: a stiff little waddle, knees bending on the swing; a deep squat to crouch.
    const aT = (0.42 + 0.35 * run) * amp;
    const kS = (0.55 + 0.7 * run) * amp;
    const cT = crouch * 1.05;
    const cS = crouch * 2.0;
    const L = this.legL;
    const R = this.legR;
    L.thigh.rotation.set(aT * s + cT, 0, 0.03);
    R.thigh.rotation.set(-aT * s + cT, 0, -0.03);
    L.shin.rotation.x = -(0.08 + Math.max(0, c) * kS + cS);
    R.shin.rotation.x = -(0.08 + Math.max(0, -c) * kS + cS);
    L.foot.rotation.x = -(L.thigh.rotation.x + L.shin.rotation.x) * 0.8;
    R.foot.rotation.x = -(R.thigh.rotation.x + R.shin.rotation.x) * 0.8;
    // Hips drop by what the bent legs lose, plus a bob per step.
    const legH = THIGH * Math.cos(cT) + SHIN * Math.cos(cT - cS - 0.08);
    const drop = THIGH + SHIN - legH;
    const bob = Math.abs(s) * (0.025 + 0.03 * run) * amp;
    const b = this.body;
    b.position.y = HIP_Y - drop - bob + Math.abs(c) * 0.01 * amp;
    // The log sways side to side as it walks, leans into a run, and sits back a bit to crouch.
    const idle = 1 - amp;
    b.rotation.set(
      -(0.05 * amp + 0.16 * run) + crouch * 0.12 + Math.sin(t * 1.3) * 0.012 * idle,
      s * 0.06 * amp,
      s * (0.075 + 0.03 * run) * amp + Math.sin(t * 0.9) * 0.018 * idle,
    );
    // Arms swing against the legs; the club arm less, it's heavy.
    const aA = (0.4 + 0.5 * run) * amp;
    this.armL.shoulder.rotation.set(-aA * s + Math.sin(t * 1.7) * 0.03 * idle + crouch * 0.3, 0, 0.12 + crouch * 0.1);
    this.armL.fore.rotation.set(0.22 + 0.5 * run * amp + Math.max(0, -s) * 0.2 * amp, 0, 0);
    this.armL.hand.rotation.set(0.1, 0, 0);
    this.armR.shoulder.rotation.set(aA * s * 0.6 + 0.08 + crouch * 0.35, 0, -0.14 - crouch * 0.08);
    this.armR.fore.rotation.set(0.3 + 0.35 * run * amp, 0, 0);
    this.armR.hand.rotation.set(0.05 - 0.2 * run * amp, 0.2, 0);
    // Eyes follow the camera; a blink every few seconds.
    let look = pl.yaw - this.bodyYaw;
    while (look > Math.PI) look -= TAU;
    while (look < -Math.PI) look += TAU;
    const ey = Math.max(-0.55, Math.min(0.55, look));
    const ex = Math.max(-0.45, Math.min(0.45, pl.pitch * 0.6));
    this._blink -= dt;
    if (this._blink <= 0) {
      this._blinkT = 0.13;
      this._blink = this.rng.range(2.2, 6);
    }
    let lid = 1;
    if (this._blinkT > 0) {
      this._blinkT -= dt;
      lid = 0.12;
    }
    for (const e of this.eyes) {
      e.ball.rotation.set(ex, ey, 0);
      e.ball.scale.y = lid;
      e.lid.scale.y = 0.6 + 0.4 * lid;
    }
  }

  /**
   * Pull the camera back behind (and a little over the shoulder of) the avatar, orbiting with
   * the view, and in front of any wall or ceiling in the way.
   * @param {THREE.PerspectiveCamera} cam already placed at the eye by the player controller
   * @param {import('../world/WorldGrid.js').WorldGrid} grid
   * @param {number} dt
   * @param {THREE.Vector3} [pivotOut] receives the point the camera orbits (the avatar's head)
   */
  placeCamera(cam, grid, dt, pivotOut) {
    const px = cam.position.x;
    const py = cam.position.y + A.pivotRaise;
    const pz = cam.position.z;
    if (pivotOut) pivotOut.set(px, py, pz);
    cam.getWorldDirection(_fwd);
    _right.set(-_fwd.z, 0, _fwd.x).normalize();
    _off.copy(_fwd).multiplyScalar(-A.distance);
    _off.addScaledVector(_right, A.shoulder);
    _off.y += A.height;
    // Walls: shorten the whole offset to just short of the first thing behind.
    const hl = Math.hypot(_off.x, _off.z);
    let k = 1;
    if (hl > 1e-3 && grid.isLoaded(grid.tileX(px), grid.tileZ(pz))) {
      const hit = grid.raycast(px, pz, _off.x / hl, _off.z / hl, hl + A.wallMargin, true, false);
      if (hit < hl + A.wallMargin) k = Math.max(0.08, (hit - A.wallMargin) / hl);
    }
    // In quickly against a wall, out slowly when it clears.
    this._camK = k < this._camK ? k : this._camK + (k - this._camK) * Math.min(1, dt * 3);
    let cx = px + _off.x * this._camK;
    let cy = py + _off.y * this._camK;
    let cz = pz + _off.z * this._camK;
    // Floors and ceilings.
    const ceil = Math.min(grid.ceilAt(cx, cz), grid.ceilAt(px, pz));
    const floor = Math.max(grid.floorAt(cx, cz), grid.floorAt(px, pz));
    cy = Math.max(floor + 0.3, Math.min(cy, ceil - 0.18));
    cam.position.set(cx, cy, cz);
    // Too close to show the body without the camera inside it.
    const d = Math.hypot(cx - px, cz - pz);
    this.root.visible = this.visible && d > 0.55;
  }
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _off = new THREE.Vector3();

/** @param {number} t */
function easeInOut(t) {
  return t * t * (3 - 2 * t);
}
