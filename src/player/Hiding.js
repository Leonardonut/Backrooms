import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { FURN } from '../world/ChunkData.js';

const HD = CONFIG.player.hiding;

/**
 * Where you can hide, by piece of furniture: under it, behind it or in it; how high your eyes
 * are there; how far out from its middle; how far you can look round (yaw either side, pitch).
 */
const SPOTS = {
  [FURN.DESK]: { kind: 'under', eye: 0.42, out: 0, range: 1.2, pitch: [-0.3, 0.2] },
  [FURN.TABLE]: { kind: 'under', eye: 0.45, out: 0, range: 1.3, pitch: [-0.3, 0.22] },
  [FURN.DINING_TABLE]: { kind: 'under', eye: 0.45, out: 0, range: 1.3, pitch: [-0.3, 0.22] },
  [FURN.LAB_BENCH]: { kind: 'under', eye: 0.45, out: 0, range: 1.2, pitch: [-0.3, 0.2] },
  [FURN.CONSOLE]: { kind: 'under', eye: 0.42, out: 0, range: 1.1, pitch: [-0.3, 0.2] },
  [FURN.COT]: { kind: 'under', eye: 0.2, out: 0, range: 1.0, pitch: [-0.15, 0.12] },
  [FURN.RECEPTION]: { kind: 'behind', eye: 0.62, out: -0.7, range: 1.5, pitch: [-0.35, 0.3] },
  [FURN.LOCKERS]: { kind: 'in', eye: 1.55, out: 0.12, range: 0.3, pitch: [-0.2, 0.15] },
};

/**
 * Hiding: under a desk or a table or a lab bench, behind the reception counter, in a locker, or
 * lying still among the dead. While you're there you can't move, only look (a little); a Strider
 * can't find you by sound unless it hears you breathe (hold your breath while it's near, but not
 * for too long, or you'll gasp), and the Tall One can't see you unless it's right on top of you
 * (or saw you go in). A locker can't be felt through; under a table, one feeling about right
 * where you are finds you.
 */
export class Hiding {
  /**
   * @param {{
   *   grid: import('../world/WorldGrid.js').WorldGrid,
   *   collision: import('../world/Collision.js').Collision,
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.grid = deps.grid;
    this.collision = deps.collision;
    this.bus = deps.bus;
    this._noise = { x: 0, y: 0, z: 0, radius: 0, source: 'player' };
    this._spot = { x: 0, z: 0, kind: '', yaw: 0, eye: 0, range: 0, pitch: [0, 0], d: 0 };
    this.reset();
  }

  reset() {
    /** Where you are hiding (null = not). @type {any} */
    this.spot = null;
    /** Where you came in from (to step back out to). */
    this.backX = 0;
    this.backZ = 0;
    this.breath = 1;
    this.holding = false;
    this._gasp = 0;
    this._breathT = 0;
    /** Someone who wants it, can see you going in (the Tall One): it knows. */
    this.seenGoingIn = false;
  }

  /** The world shifted under us (see FloatingOrigin). @param {number} dx @param {number} dz */
  translate(dx, dz) {
    this.backX += dx;
    this.backZ += dz;
    if (this.spot) {
      this.spot.x += dx;
      this.spot.z += dz;
    }
  }

  get active() {
    return !!this.spot;
  }

  /** 'under' | 'behind' | 'in' | 'dead' | '' */
  get kind() {
    return this.spot ? this.spot.kind : '';
  }

  /**
   * The nearest hiding place in reach and in front of you, or null.
   * @param {{ x: number, z: number }} p feet @param {number} yaw facing
   */
  find(p, yaw) {
    const g = this.grid;
    const CM = CHUNK_TILES * TILE;
    const wx = p.x + g.originX;
    const wz = p.z + g.originZ;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    let best = null;
    let bestD = HD.reach;
    for (let cz = Math.floor((wz - 3) / CM); cz <= Math.floor((wz + 3) / CM); cz++) {
      for (let cx = Math.floor((wx - 3) / CM); cx <= Math.floor((wx + 3) / CM); cx++) {
        const c = g.chunk(cx, cz);
        if (!c) continue;
        for (let i = 0; i < c.furnCount; i++) {
          const spec = SPOTS[c.furnType[i]];
          if (!spec) continue;
          const r = c.furnRot[i];
          const ox = -Math.sin(r) * spec.out;
          const oz = -Math.cos(r) * spec.out;
          const x = cx * CM + c.furnX[i] + ox - g.originX;
          const z = cz * CM + c.furnZ[i] + oz - g.originZ;
          const dx = x - p.x;
          const dz = z - p.z;
          const d = Math.hypot(dx, dz);
          if (d > bestD || Math.abs(g.floorAt(x, z) - g.floorAt(p.x, p.z)) > 0.4) continue;
          // In front of you (or right beside).
          if (d > 0.5 && (dx * fx + dz * fz) / d < 0.35) continue;
          // A locker is got into from the front.
          if (spec.kind === 'in' && dx * -Math.sin(r) + dz * -Math.cos(r) > 0) continue;
          bestD = d;
          const s = this._spot;
          s.x = x;
          s.z = z;
          s.kind = spec.kind;
          s.eye = spec.eye;
          s.range = spec.range;
          s.pitch = spec.pitch;
          s.d = d;
          // Looking out the way you came in (a locker: out its door).
          s.yaw = spec.kind === 'in' ? r : Math.atan2(dx, dz);
          best = s;
        }
      }
    }
    return best;
  }

  /**
   * Get in. @param {any} spot from `find` (or a body, for 'dead') @param {import('./PlayerController.js').PlayerController} player
   */
  enter(spot, player) {
    this.spot = { ...spot };
    this.backX = player.position.x;
    this.backZ = player.position.z;
    this.breath = 1;
    this.holding = false;
    this._gasp = 0;
    const floor = this.grid.floorAt(spot.x, spot.z);
    player.anchor = {
      x: spot.x,
      z: spot.z,
      eye: floor + spot.eye,
      yaw: spot.yaw,
      range: spot.range,
      pitch: spot.pitch,
      roll: spot.kind === 'dead' ? 1.25 : 0,
    };
    player.yaw = spot.yaw;
    player.pitch = spot.kind === 'dead' ? 0.1 : 0;
    this._make(player, HD.moveNoise);
    this.bus.emit('player:hide', this.spot.kind);
  }

  /** Get out, back to where you got in from. @param {import('./PlayerController.js').PlayerController} player */
  leave(player) {
    if (!this.spot) return;
    player.anchor = null;
    // Back out to where you were (or as near as there's room).
    let x = this.backX;
    let z = this.backZ;
    if (this.collision.overlaps(x, z, CONFIG.player.radius)) {
      x = this.spot.x + Math.sin(this.spot.yaw) * 1.1;
      z = this.spot.z + Math.cos(this.spot.yaw) * 1.1;
    }
    player.position.x = x;
    player.position.z = z;
    player.prevPosition.x = x;
    player.prevPosition.z = z;
    this.spot = null;
    this.holding = false;
    this._make(player, HD.moveNoise);
    this.bus.emit('player:hide', '');
  }

  /**
   * Fixed step: holding your breath (and running out), and breathing (which is a noise).
   * @param {number} dt @param {import('../core/Input.js').Input} input
   * @param {import('./PlayerController.js').PlayerController} player
   * @param {number} danger 0..1 something's close (you breathe harder)
   */
  update(dt, input, player, danger) {
    if (!this.spot) {
      this.holding = false;
      this.breath = Math.min(1, this.breath + dt / HD.breathRecover);
      return;
    }
    if (this._gasp > 0) this._gasp -= dt;
    this.holding = this._gasp <= 0 && input.isDown('holdBreath') && this.breath > 0;
    if (this.holding) {
      this.breath = Math.max(0, this.breath - dt / HD.breathHold);
      if (this.breath <= 0) {
        // Out of air: a gasp you can't stop, and it's loud.
        this.holding = false;
        this._gasp = HD.gaspSeconds;
        this._make(player, HD.gaspNoise);
        this.bus.emit('player:gasp', null);
      }
      return;
    }
    this.breath = Math.min(1, this.breath + dt / HD.breathRecover);
    // Breathing: quiet, but not silent. Faster when it's close.
    this._breathT -= dt;
    if (this._breathT <= 0) {
      this._breathT = HD.breathEvery * (1 - danger * 0.45);
      this._make(player, HD.breathNoise * (1 + danger * 0.6));
    }
  }

  _make(player, radius) {
    const n = this._noise;
    n.x = player.position.x;
    n.y = player.position.y;
    n.z = player.position.z;
    n.radius = radius;
    this.bus.emit('noise', n);
  }
}
