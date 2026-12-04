import { CONFIG } from '../config.js';
import { Rng } from './rng.js';

const SPEED = CONFIG.ui.menuDriftSpeed;
const TURN = CONFIG.ui.menuDriftTurn;

/**
 * The camera behind the main menu: a slow, aimless walk through the real world, like found
 * footage of someone who stopped caring where they were going. Uses the real collision and
 * steers toward open space when a wall gets close.
 */
export class MenuDrift {
  /**
   * @param {import('../player/PlayerController.js').PlayerController} player
   * @param {import('../world/World.js').World} world
   */
  constructor(player, world) {
    this.player = player;
    this.world = world;
    this.rng = new Rng(0xd41f7);
    this.targetYaw = 0;
    this.t = 0;
    this._retarget = 0;
  }

  reset() {
    this.targetYaw = this.player.yaw;
    this._retarget = 0;
  }

  /** @param {number} dt */
  update(dt) {
    const p = this.player;
    const g = this.world.grid;
    this.t += dt;
    p.prevPosition.copy(p.position);
    p.prevEyeY = p.eyeY;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const ahead = g.raycast(p.position.x, p.position.z, fx, fz, 12, true, true);
    this._retarget -= dt;
    if (ahead < 3.2 || this._retarget <= 0) {
      this._retarget = this.rng.range(7, 15);
      // Wander toward whichever direction opens up, never straight back.
      let best = p.yaw;
      let bestScore = -1;
      for (let i = 0; i < 12; i++) {
        const y = p.yaw + (i / 12) * Math.PI * 2;
        const back = Math.abs(Math.atan2(Math.sin(y - p.yaw), Math.cos(y - p.yaw))) > 2.6;
        const d = g.raycast(p.position.x, p.position.z, -Math.sin(y), -Math.cos(y), 30, true, true);
        const score = d * this.rng.range(0.6, 1) * (back ? 0.2 : 1);
        if (score > bestScore) { bestScore = score; best = y; }
      }
      this.targetYaw = best;
    }
    const dy = Math.atan2(Math.sin(this.targetYaw - p.yaw), Math.cos(this.targetYaw - p.yaw));
    p.yaw += Math.max(-TURN * dt, Math.min(TURN * dt, dy));
    p.pitch = Math.sin(this.t * 0.21) * 0.05 - 0.02;
    const slow = ahead < 2 ? 0.2 : 1;
    this.world.collision.moveAndSlide(p.position, fx * SPEED * slow * dt, fz * SPEED * slow * dt, CONFIG.player.radius, true);
    p.position.y = g.floorAt(p.position.x, p.position.z);
    p.eyeY += (p.position.y + CONFIG.player.eyeHeight - p.eyeY) * Math.min(1, dt * 4);
    p.bobPhase += (SPEED * slow * dt) / CONFIG.player.strideWalk;
    p.bobAmount = 0.5;
  }
}
