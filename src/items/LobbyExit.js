import * as THREE from 'three';
import { CONFIG, TILE } from '../config.js';

const X = CONFIG.exit;

/**
 * The way out through the building: a pair of glass doors in the lobby's north wall with daylight
 * behind them, a push bar, a lit sign, and a card reader beside them (red until you have the
 * keycard). It is always there; whether it opens is up to whoever carries the card.
 */
export class LobbyExit {
  /**
   * @param {{ world: import('../world/World.js').World, scene: THREE.Scene }} deps
   */
  constructor(deps) {
    this.world = deps.world;
    this.group = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.5, metalness: 0.6 });
    // Daylight through the glass: bright, flat, faintly blue; it doesn't fog.
    this.day = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.62, 1.8), toneMapped: false });
    this.day.defines = { FOG_SCALE: '0.25' };
    this.led = new THREE.MeshBasicMaterial({ color: 0xff2418, toneMapped: false });
    const box = (w, h, d, x, y, z, m) => {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      o.position.set(x, y, z);
      this.group.add(o);
      return o;
    };
    // The frame (front faces +Z, into the lobby), two leaves of glass with the day behind them.
    box(0.12, 2.9, 0.22, -1.35, 1.45, 0, steel);
    box(0.12, 2.9, 0.22, 1.35, 1.45, 0, steel);
    box(2.82, 0.14, 0.22, 0, 2.9, 0, steel);
    box(0.08, 2.75, 0.2, 0, 1.38, 0, steel);
    box(1.28, 2.75, 0.03, -0.66, 1.38, 0.03, this.day);
    box(1.28, 2.75, 0.03, 0.66, 1.38, 0.03, this.day);
    // Push bars.
    for (const x of [-0.2, 0.2]) box(0.03, 0.03, 0.5, x, 1.05, 0.12, steel).rotation.x = Math.PI / 2;
    for (const x of [-0.2, 0.2]) box(0.04, 0.7, 0.05, x, 1.05, 0.1, steel);
    // A sign over the doors.
    const sign = box(1.3, 0.3, 0.06, 0, 3.15, 0.04, new THREE.MeshBasicMaterial({ map: signTexture(), toneMapped: false }));
    void sign;
    /** @type {THREE.MeshBasicMaterial} */ (sign.material).defines = { FOG_SCALE: '0.3' };
    // The card reader on the right jamb: a slot and a light.
    box(0.16, 0.26, 0.06, 1.62, 1.2, 0.05, steel);
    box(0.09, 0.02, 0.02, 1.62, 1.25, 0.09, new THREE.MeshBasicMaterial({ color: 0x050505 }));
    box(0.04, 0.04, 0.02, 1.62, 1.14, 0.09, this.led);
    deps.scene.add(this.group);
    this.group.visible = false;
    /** Where it is (absolute metres), facing (yaw), and the floor. */
    this.wx = 0;
    this.wz = 0;
    this.y = 0;
    this.open = false;
    this.have = false;
    this.placed = false;
  }

  reset() {
    this.group.visible = false;
    this.placed = false;
    this.open = false;
    this.setUnlocked(false);
  }

  /** Green once the card's been used. @param {boolean} on */
  setUnlocked(on) {
    this.led.color.setHex(on ? 0x2dff5a : 0xff2418);
    this.have = on;
  }

  /**
   * Find the lobby's north wall (once the world's planned) and stand the doors in it.
   * @param {import('../world/WorldPlan.js').WorldPlan | null} plan
   */
  setWorld(plan) {
    this.placed = false;
    this.group.visible = false;
    const b = plan && plan.base;
    if (!b || !b.facility) return;
    const F = b.facility;
    const lobby = F.plan.rooms.find((r) => r.kind === 'lobby');
    if (!lobby) return;
    const half = CONFIG.world.wallThickness / 2 + 0.006;
    this.wx = (F.x0 + (lobby.x0 + lobby.x1) / 2) * TILE;
    this.wz = (F.z0 + lobby.z0) * TILE + half;
    this.placed = true;
    this.group.visible = true;
  }

  /**
   * @param {THREE.Vector3} player scene-local
   * @returns {number} distance to the doors in metres (Infinity if not placed)
   */
  update(player) {
    if (!this.placed) return Infinity;
    const o = this.world.origin;
    const x = this.wx - o.x;
    const z = this.wz - o.z;
    const g = this.world.grid;
    this.y = g.isLoaded(g.tileX(x), g.tileZ(z + 0.5)) ? g.floorAt(x, z + 0.5) : this.y;
    this.group.position.set(x, this.y, z);
    return Math.hypot(player.x - x, player.z - (z + 0.6)) + (Math.abs(player.y - this.y) > 1.5 ? 99 : 0);
  }

  /** @returns {{ x: number, z: number }} scene-local, a step inside the lobby */
  localPos() {
    const o = this.world.origin;
    return { x: this.wx - o.x, z: this.wz - o.z + 1.5 };
  }
}

/** A plain lit "OUTSIDE" sign. */
function signTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 60;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.fillStyle = '#0b1f12';
  ctx.fillRect(0, 0, 256, 60);
  ctx.fillStyle = '#3dff7a';
  ctx.shadowColor = '#2dff5a';
  ctx.shadowBlur = 10;
  ctx.font = 'bold 34px ui-monospace, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('OUTSIDE  ▶', 128, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

void X;
