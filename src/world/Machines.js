import { CHUNK_TILES, TILE } from '../config.js';
import { Rng } from '../core/rng.js';
import { FURN } from './ChunkData.js';

/**
 * What the building's and the base's furniture does when someone uses it: kind, and how far out
 * in front of it they stand.
 */
const KINDS = {
  [FURN.GENERATOR]: { kind: 'generator', out: 1.1 },
  [FURN.VENDING]: { kind: 'vending', out: 0.9 },
  [FURN.COOLER]: { kind: 'cooler', out: 0.7 },
  [FURN.CONSOLE]: { kind: 'terminal', out: 0.7 },
  [FURN.ELEC_CABINET]: { kind: 'breaker', out: 0.8 },
  [FURN.MAP_BOARD]: { kind: 'map', out: 0.9 },
  [FURN.WHITEBOARD]: { kind: 'board', out: 1.0 },
  [FURN.WALL_CABINET]: { kind: 'firstaid', out: 0.8 },
  [FURN.CABINET]: { kind: 'stash', out: 0.8 },
  [FURN.SHELF]: { kind: 'stash', out: 0.8 },
  [FURN.BOXES]: { kind: 'stash', out: 0.8 },
  [FURN.CRATE]: { kind: 'stash', out: 0.8 },
  [FURN.TARP_CRATE]: { kind: 'stash', out: 0.8 },
};
/** How far round a tripped breaker the lights go out (m), and for how long (s). */
const BREAKER_R = 13;
const BREAKER_S = 70;
const _ev = { kind: '', x: 0, y: 0, z: 0 };
const _noise = { x: 0, y: 0, z: 0, radius: 0, source: 'machine' };

const TERMINAL = [
  '"LOG 0412: sector 7 lights failing again. Ticket closed. Nobody came."',
  '"MEMO: do not answer the radio if the caller is one of ours and also standing next to you."',
  '"LOG: crew rotation postponed. There is no rotation."',
  '"SENSOR: acoustic array reports 3 contacts within 200 m. All listening."',
  '"HELP: F1 does nothing. F2 does nothing. F3 is not recommended."',
  '"LOG: the hum is at 60 Hz. There is a second tone under it. It is not ours."',
];
const BOARD = [
  '"IF YOU HEAR CLICKING: STOP. DO NOT BREATHE."',
  '"Generator: hold the lever, it kicks. It is LOUD. Warn people."',
  '"Cake in the lounge!! (there is no lounge)"',
  '"SHIFT ROTA: every name is crossed out but one."',
  '"Lights out? Breaker cabinet. Do NOT leave them tripped."',
];

/**
 * The machines: the base's generator, the office's vending machine and water cooler, terminals,
 * breaker cabinets, a map board, first-aid cabinets and things to search. They are the furniture
 * that's already there, found by type once the building has loaded. The player and the hazmats
 * both use them: the generator (cut the power, and the base goes dark until the crew restart it;
 * starting it is loud), a breaker (the lights round it go out for a while), the vending machine
 * (a can, and a clunk that carries; it jams), the cooler, terminals and boards (things to read),
 * a first-aid cabinet (bandages; the hurt walk to it) and cabinets and crates (a few finds).
 * Sounds go out as 'machine:sound', noise as 'noise'.
 */
export class Machines {
  /**
   * @param {{
   *   grid: import('./WorldGrid.js').WorldGrid,
   *   lighting: { dimArea: Function, restoreArea: Function },
   *   bus: import('../core/EventBus.js').EventBus,
   * }} deps
   */
  constructor(deps) {
    this.grid = deps.grid;
    this.lighting = deps.lighting;
    this.bus = deps.bus;
    /** @type {any} */
    this.base = null;
    /** @type {any[] | null} */
    this.list = null;
    this.power = true;
    this._scanT = 0;
  }

  /** @param {any} plan */
  setWorld(plan) {
    this.base = plan && plan.base ? plan.base : null;
    this.reset();
  }

  reset() {
    this._restoreAll();
    this.list = null;
    this.power = true;
    this._scanT = 0;
  }

  _restoreAll() {
    if (!this.list) return;
    for (const m of this.list) if (m.cut > 0) this.lighting.restoreArea(`breaker:${m.id}`);
    if (!this.power) this.lighting.restoreArea('power');
  }

  /** Scene-local position of a machine. @param {any} m */
  lx(m) {
    return m.x - this.grid.originX;
  }

  lz(m) {
    return m.z - this.grid.originZ;
  }

  /** Where someone stands to use it (scene-local). @param {any} m */
  spot(m) {
    return { x: this.lx(m) + m.fx * m.out, z: this.lz(m) + m.fz * m.out };
  }

  /**
   * Find them all, once every chunk of the base and the building has loaded.
   * @returns {boolean} whether it's done
   */
  _scan() {
    const b = this.base;
    if (!b) return false;
    const CM = CHUNK_TILES * TILE;
    const rects = [b];
    if (b.facility) rects.push(b.facility);
    const out = [];
    // (Only the first few of the medical room's cabinets are properly stocked.)
    let stocked = 0;
    // The building's medical room(s), in absolute tiles.
    const meds = b.facility && b.facility.plan ? b.facility.plan.rooms.filter((r) => r.kind === 'medical').map((r) => [b.facility.x0 + r.x0, b.facility.z0 + r.z0, b.facility.x0 + r.x1, b.facility.z0 + r.z1]) : [];
    for (const R of rects) {
      for (let cz = Math.floor(R.z0 / CHUNK_TILES); cz <= Math.floor((R.z1 - 1) / CHUNK_TILES); cz++) {
        for (let cx = Math.floor(R.x0 / CHUNK_TILES); cx <= Math.floor((R.x1 - 1) / CHUNK_TILES); cx++) {
          const c = this.grid.chunk(cx, cz);
          if (!c) return false;
          for (let i = 0; i < c.furnCount; i++) {
            let spec = KINDS[c.furnType[i]];
            const isCot = c.furnType[i] === FURN.COT;
            if (!spec && !isCot) continue;
            const x = cx * CM + c.furnX[i];
            const z = cz * CM + c.furnZ[i];
            const tx = Math.floor(x / TILE);
            const tz = Math.floor(z / TILE);
            if (tx < R.x0 || tz < R.z0 || tx >= R.x1 || tz >= R.z1) continue;
            // In the building's medical room: its own cabinets and its beds.
            const med = meds.some((m) => tx >= m[0] && tz >= m[1] && tx < m[2] && tz < m[3]);
            if (isCot) {
              if (!med) continue;
              spec = { kind: 'bed', out: 0.9 };
            }
            const yaw = c.furnRot[i];
            const seed = (Math.round(x * 10) * 73856093) ^ (Math.round(z * 10) * 19349663);
            out.push({
              id: out.length,
              kind: spec.kind,
              x,
              z,
              y: c.furnY[i],
              yaw,
              fx: -Math.sin(yaw),
              fz: -Math.cos(yaw),
              out: spec.out,
              seed,
              // What's left in it: cans in a vending machine, bandages in a cabinet.
              med,
              left: spec.kind === 'vending' ? 3 + (seed & 3) : spec.kind === 'firstaid' ? (med && ++stocked <= 4 ? 6 : 1 + (seed & 1)) : 0,
              jam: spec.kind === 'vending' && (seed & 12) === 0,
              done: false,
              cut: 0,
              read: 0,
              busy: 0,
            });
          }
        }
      }
    }
    this.list = out;
    return true;
  }

  /** The base's rectangle (absolute metres). */
  _rect() {
    const b = this.base;
    return [b.x0 * TILE, b.z0 * TILE, b.x1 * TILE, b.z1 * TILE];
  }

  /**
   * The nearest machine of these kinds to a point (scene-local), free to be used.
   * @param {string[]} kinds @param {number} x @param {number} z @param {number} [maxD]
   * @param {(m: any) => boolean} [ok]
   */
  nearest(kinds, x, z, maxD = 40, ok = null) {
    if (!this.list) return null;
    let best = null;
    let bestD = maxD;
    for (const m of this.list) {
      if (!kinds.includes(m.kind) || m.busy > 0 || (ok && !ok(m))) continue;
      const d = Math.hypot(this.lx(m) - x, this.lz(m) - z);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  /**
   * What the player could use in front of them.
   * @param {{ x: number, y: number, z: number }} p @param {{ x: number, z: number }} fwd
   */
  near(p, fwd) {
    if (!this.list) return null;
    let best = null;
    let bestD = 1.9;
    for (const m of this.list) {
      if (m.kind === 'stash' && m.done) continue;
      const dx = this.lx(m) - p.x;
      const dz = this.lz(m) - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bestD || Math.abs(m.y - p.y) > 1.5) continue;
      if (d > 0.9 && (dx * fwd.x + dz * fwd.z) / d < 0.3) continue;
      bestD = d;
      best = m;
    }
    return best;
  }

  /** The prompt for it. @param {any} m @param {string} key */
  label(m, key) {
    switch (m.kind) {
      case 'generator': return this.power ? `[${key}] SHUT DOWN THE GENERATOR` : `[${key}] START THE GENERATOR`;
      case 'vending': return m.left > 0 ? (m.jam ? `[${key}] TAKE A CAN (IT LOOKS JAMMED)` : `[${key}] TAKE A CAN`) : 'THE MACHINE IS EMPTY';
      case 'cooler': return `[${key}] DRINK`;
      case 'terminal': return `[${key}] USE THE TERMINAL`;
      case 'breaker': return m.cut > 0 ? `[${key}] RESET THE BREAKERS` : `[${key}] TRIP THE BREAKERS`;
      case 'map': return `[${key}] STUDY THE MAP`;
      case 'board': return `[${key}] READ THE BOARD`;
      case 'firstaid': return m.left > 0 ? `[${key}] ${m.med ? 'TAKE MEDICINE FROM THE CABINET' : 'OPEN THE FIRST-AID CABINET'}` : 'THE CABINET IS EMPTY';
      case 'bed': return `[${key}] LIE DOWN · GET PATCHED UP`;
      default: return `[${key}] SEARCH`;
    }
  }

  /**
   * The player uses one.
   * @param {any} m
   * @param {{ gun: boolean, hurt?: boolean, keyHint: () => string, mapHint: () => string }} ctx
   * @returns {{ text: string, give?: Record<string, number> } | null}
   */
  use(m, ctx) {
    const rng = new Rng((m.seed ^ (m.read * 2654435761)) >>> 0);
    switch (m.kind) {
      case 'generator': {
        this.setPower(!this.power, m);
        return { text: this.power ? 'the generator catches · the lights come back' : 'the generator winds down · the base goes dark' };
      }
      case 'breaker':
        this.setBreaker(m, m.cut <= 0);
        return { text: m.cut > 0 ? 'the breakers trip · the lights round here go out' : 'the breakers are back on' };
      case 'vending': {
        if (m.left <= 0) return { text: 'nothing left in it but a coil and a smell' };
        if (m.jam) {
          // The first try jams; the second kicks it loose (loudly) and two fall.
          m.jam = false;
          m.left = Math.max(0, m.left - 1);
          this._sound('kick', m);
          this._noise(m, 16);
          return { text: 'it jams. you hit it. two cans drop.', give: { soda: 2 } };
        }
        m.left--;
        this._sound('vend', m);
        this._noise(m, 10);
        return { text: 'a can of something orange', give: { soda: 1 } };
      }
      case 'cooler':
        this._sound('cooler', m);
        this._noise(m, 3);
        return { text: 'cold water · you feel steadier', give: { stamina: 1, sanity: 0.06 } };
      case 'terminal': {
        m.read++;
        this._sound('terminal', m);
        const dyn = m.read === 1 ? ctx.keyHint() : '';
        return { text: dyn || TERMINAL[rng.int(0, TERMINAL.length - 1)] };
      }
      case 'map':
        this._sound('paper', m);
        return { text: ctx.mapHint() };
      case 'board':
        this._sound('paper', m);
        m.read++;
        return { text: BOARD[rng.int(0, BOARD.length - 1)] };
      case 'firstaid':
        if (m.left <= 0) return { text: 'the cabinet is bare' };
        m.left--;
        this._sound('medkit', m);
        this._noise(m, 4);
        return { text: m.med ? 'gauze, tape, a bandage, and a strip of painkillers' : 'gauze, tape, a bandage', give: m.med ? { bandage: 1, pills: 1 } : { bandage: 1 } };
      case 'bed':
        this._sound('medkit', m);
        this._noise(m, 3);
        if (ctx.hurt) return { text: 'you lie back · your wounds are cleaned and dressed · you can stand again', give: { heal: 1, stamina: 1, sanity: 0.12 } };
        return { text: 'you rest a while on the clean sheets', give: { stamina: 1, sanity: 0.1 } };
      default: {
        m.done = true;
        this._sound('creak', m);
        this._noise(m, 6);
        // (Rarely: a shotgun and a box of shells.)
        if (new Rng((m.seed ^ 0x5407) >>> 0).chance(0.05)) return { text: 'a pump shotgun and a box of shells', give: { shotgun: 12 } };
        const r = rng.next();
        if (r < 0.24) return { text: 'a pair of batteries', give: { battery: 0.45 } };
        if (r < 0.42) return { text: 'a road flare', give: { flare: 1 } };
        if (r < 0.52) return { text: 'a spare radio, keyed to static', give: { lure: 1 } };
        if (r < 0.62) return { text: 'a roll of bandages', give: { bandage: 1 } };
        if (r < 0.74 && ctx.gun) return { text: 'a box of rounds', give: { rounds: 12 } };
        if (r < 0.84) return { text: 'a sealed bottle of almond water', give: { almond: 1 } };
        return { text: 'nothing but dust and old paperwork' };
      }
    }
  }

  /** Someone works it (a hazmat or a scientist): its effect, without the player's part. @param {any} m */
  npcUse(m) {
    switch (m.kind) {
      case 'generator':
        if (!this.power) this.setPower(true, m);
        else this._sound('generatorTick', m);
        break;
      case 'breaker':
        if (m.cut > 0) this.setBreaker(m, false);
        break;
      case 'vending':
        if (m.left > 0) {
          m.left--;
          this._sound('vend', m);
          this._noise(m, 10);
        }
        break;
      case 'cooler': this._sound('cooler', m); break;
      case 'terminal': this._sound('terminal', m); break;
      case 'firstaid':
      case 'bed':
        this._sound('medkit', m);
        break;
      default: break;
    }
  }

  /** @param {boolean} on @param {any} m the generator */
  setPower(on, m) {
    if (on === this.power || !this.base) return;
    this.power = on;
    const [x0, z0, x1, z1] = this._rect();
    if (on) this.lighting.restoreArea('power');
    else this.lighting.dimArea(x0, z0, x1, z1, 0.08, 'power');
    this._sound(on ? 'generatorStart' : 'generatorStop', m);
    // Starting it is loud, and it carries.
    if (on) this._noise(m, 34);
    this.bus.emit('director:log', on ? 'the generator is running' : 'the base lost power');
  }

  /** @param {any} m the breaker cabinet @param {boolean} cut */
  setBreaker(m, cut) {
    const key = `breaker:${m.id}`;
    if (cut) {
      m.cut = BREAKER_S;
      this.lighting.dimArea(m.x - BREAKER_R, m.z - BREAKER_R, m.x + BREAKER_R, m.z + BREAKER_R, 0.06, key);
    } else {
      m.cut = 0;
      this.lighting.restoreArea(key);
    }
    this._sound('breaker', m);
    this._noise(m, 5);
    this.bus.emit('director:log', cut ? 'a breaker was tripped' : 'a breaker was reset');
  }

  /** Is the lights' power out, or a breaker tripped? (for the crew to see to) */
  get trouble() {
    if (!this.list) return null;
    if (!this.power) return this.list.find((m) => m.kind === 'generator') || null;
    return this.list.find((m) => m.kind === 'breaker' && m.cut > 0 && m.busy <= 0) || null;
  }

  /** @param {number} dt */
  update(dt) {
    if (!this.list) {
      this._scanT -= dt;
      if (this._scanT <= 0) {
        this._scanT = 1;
        this._scan();
      }
      return;
    }
    for (const m of this.list) {
      if (m.busy > 0) m.busy -= dt;
      // A tripped breaker holds a while, then the relay resets itself.
      if (m.cut > 0) {
        m.cut -= dt;
        if (m.cut <= 0) this.setBreaker(m, false);
      }
    }
  }

  _sound(kind, m) {
    _ev.kind = kind;
    _ev.x = this.lx(m);
    _ev.y = m.y + 1;
    _ev.z = this.lz(m);
    this.bus.emit('machine:sound', _ev);
  }

  _noise(m, radius) {
    _noise.x = this.lx(m);
    _noise.y = m.y + 1;
    _noise.z = this.lz(m);
    _noise.radius = radius;
    this.bus.emit('noise', _noise);
  }
}
