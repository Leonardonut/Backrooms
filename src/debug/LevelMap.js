import { CONFIG, REGION_TILES, TILE } from '../config.js';
import { el } from '../ui/dom.js';
import { AK, LT } from '../world/Layout.js';

const R = REGION_TILES;
/** Tiles across the map at each zoom (then off). */
const ZOOMS = [140, 320];
const PX = 600;

/**
 * Admin map (M): the generated level around you, straight from the region layouts. Rooms are
 * shaded by floor height (low = blue, high = orange), pits are dark red by depth, stairs and
 * ramps green, crawlspaces violet, platforms amber, diagonal walls white lines, doors gaps in
 * the room outlines. The start (green), pages (yellow), the exit (red) and you (white arrow).
 * M again zooms out; a third press closes it.
 */
export class LevelMap {
  /** @param {{ root: HTMLElement, game: import('../core/Game.js').Game }} deps */
  constructor(deps) {
    this.game = deps.game;
    this.canvas = /** @type {HTMLCanvasElement} */ (el('canvas.level-map-canvas'));
    this.canvas.width = PX;
    this.canvas.height = PX;
    this.caption = el('div.level-map-caption');
    this.root = el('div.level-map.hidden', {}, [this.canvas, this.caption]);
    deps.root.appendChild(this.root);
    this.ctx = /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext('2d'));
    this.img = this.ctx.createImageData(PX, PX);
    /** -1 = closed, else index into ZOOMS. */
    this.zoom = -1;
    this._timer = 0;
  }

  get open() {
    return this.zoom >= 0;
  }

  /** Cycle: near → far → closed. */
  cycle() {
    this.zoom = this.zoom + 1 >= ZOOMS.length ? -1 : this.zoom + 1;
    this.root.classList.toggle('hidden', this.zoom < 0);
    this._timer = 0;
  }

  close() {
    this.zoom = -1;
    this.root.classList.add('hidden');
  }

  /** @param {number} dt */
  update(dt) {
    if (this.zoom < 0) return;
    this._timer -= dt;
    if (this._timer > 0) return;
    this._timer = 0.5;
    this.draw();
  }

  draw() {
    const g = this.game;
    const w = g.world;
    const regions = w.regions;
    if (!regions) return;
    const span = ZOOMS[this.zoom];
    const scale = PX / span;
    const p = g.player.position;
    const ptx = (p.x + w.origin.x) / TILE;
    const ptz = (p.z + w.origin.z) / TILE;
    const x0 = Math.floor(ptx - span / 2);
    const z0 = Math.floor(ptz - span / 2);
    const data = this.img.data;
    const kindCol = {
      [AK.ROOM]: [196, 176, 108],
      [AK.CORRIDOR]: [176, 160, 104],
      [AK.HALL]: [150, 158, 170],
      [AK.POOL]: [150, 205, 212],
      [AK.HOTEL]: [150, 70, 64],
      [AK.GATE]: [120, 190, 120],
      [AK.OPEN]: [214, 196, 128],
      [AK.BASE]: [120, 150, 190],
    };
    // Per tile (sampled at the pixel centre).
    let lastKey = -1;
    let lay = null;
    for (let py = 0; py < PX; py++) {
      const tz = z0 + Math.floor((py + 0.5) / scale);
      for (let px = 0; px < PX; px++) {
        const tx = x0 + Math.floor((px + 0.5) / scale);
        const rx = Math.floor(tx / R);
        const rz = Math.floor(tz / R);
        const key = rx * 100003 + rz;
        if (key !== lastKey) {
          lay = regions.layout(rx, rz);
          lastKey = key;
        }
        const l = /** @type {any} */ (lay);
        const t = (tz - l.z0) * R + (tx - l.x0);
        const o = l.occ[t];
        const f = l.flags[t];
        let c = [10, 10, 12];
        if (o >= 0 && !(f & LT.VOID)) {
          const a = l.areas[o];
          c = (kindCol[a.kind] || kindCol[AK.ROOM]).slice();
          const floor = Math.max(l.fa[t], l.fb[t]);
          if (f & LT.HOLE) {
            const depth = Math.max(0, a.floor - l.fa[t]);
            const k = Math.max(0.12, 1 - depth * 0.1);
            c = [120 * k, 20 * k, 18 * k];
          } else if (f & (LT.DEAD | LT.SEALED)) c = [46, 44, 40];
          else if (f & LT.CRAWL) c = [150, 90, 200];
          else if (l.ramp[t]) c = f & LT.SLOPE ? [120, 210, 120] : [70, 170, 80];
          else if (f & LT.PLATFORM) c = [230, 160, 60];
          else if (floor < -0.3) {
            const k = Math.min(1, -floor / 3);
            c = [c[0] * (1 - k * 0.6), c[1] * (1 - k * 0.35), c[2] + (220 - c[2]) * k];
          } else if (floor > 0.3) {
            const k = Math.min(1, floor / 1.6);
            c = [c[0] + (255 - c[0]) * k * 0.6, c[1] + (150 - c[1]) * k * 0.5, c[2] * (1 - k * 0.5)];
          }
          // Tall rooms a touch brighter, low ones a touch darker.
          const room = l.ceil[t] - floor;
          if (room > 5) c = c.map((v) => Math.min(255, v * 1.12));
          else if (room < 2.4) c = c.map((v) => v * 0.82);
        }
        const i = (py * PX + px) * 4;
        data[i] = c[0];
        data[i + 1] = c[1];
        data[i + 2] = c[2];
        data[i + 3] = 255;
      }
    }
    // Walls: darken pixels where the area changes and there's no door.
    const edgeDark = (px, py) => {
      if (px < 0 || py < 0 || px >= PX || py >= PX) return;
      const i = (py * PX + px) * 4;
      data[i] *= 0.35;
      data[i + 1] *= 0.35;
      data[i + 2] *= 0.35;
    };
    const areaKey = (tx, tz) => {
      const l = regions.layout(Math.floor(tx / R), Math.floor(tz / R));
      const o = l.occ[(tz - l.z0) * R + (tx - l.x0)];
      return o < 0 ? -1 : l.rx * 1e7 + l.rz * 1e4 + o;
    };
    if (scale >= 2) {
      for (let tz = z0; tz < z0 + span; tz++) {
        for (let tx = x0; tx < x0 + span; tx++) {
          const k = areaKey(tx, tz);
          if (k < 0) continue;
          if (areaKey(tx + 1, tz) !== k && !regions.doorAt(tx + 1, tz, true)) {
            const px = Math.round((tx + 1 - x0) * scale);
            for (let y = Math.round((tz - z0) * scale); y < Math.round((tz + 1 - z0) * scale); y++) edgeDark(px, y);
          }
          if (areaKey(tx, tz + 1) !== k && !regions.doorAt(tx, tz + 1, false)) {
            const py = Math.round((tz + 1 - z0) * scale);
            for (let x = Math.round((tx - x0) * scale); x < Math.round((tx + 1 - x0) * scale); x++) edgeDark(x, py);
          }
        }
      }
    }
    const ctx = this.ctx;
    ctx.putImageData(this.img, 0, 0);
    // Diagonal walls.
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(1, scale * 0.3);
    const segs = regions.segmentsIn(x0 * TILE, z0 * TILE, (x0 + span) * TILE, (z0 + span) * TILE, []);
    ctx.beginPath();
    for (const s of segs) {
      ctx.moveTo((s.ax / TILE - x0) * scale, (s.az / TILE - z0) * scale);
      ctx.lineTo((s.bx / TILE - x0) * scale, (s.bz / TILE - z0) * scale);
    }
    ctx.stroke();
    // Markers.
    const mark = (tx, tz, col, r, square) => {
      const x = (tx + 0.5 - x0) * scale;
      const y = (tz + 0.5 - z0) * scale;
      const cx = Math.max(r, Math.min(PX - r, x));
      const cy = Math.max(r, Math.min(PX - r, y));
      ctx.fillStyle = col;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (square) ctx.rect(cx - r, cy - r, r * 2, r * 2);
      else ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Off the map: an outline only, pinned to the edge in its direction.
      if (cx !== x || cy !== y) {
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    };
    const [sx, sz] = CONFIG.world.spawnTile;
    mark(sx, sz, '#3ddc5a', 6, false);
    const plan = w.plan;
    if (plan) {
      const notes = g.notes ? g.notes.items : [];
      plan.notes.forEach((n, i) => {
        const taken = notes[i] && notes[i].collected;
        mark(n.tx, n.tz, taken ? '#7a6a30' : '#ffd84a', 5, false);
      });
      if (plan.exit) mark(plan.exit.tx, plan.exit.tz, '#ff4040', 6, true);
    }
    // You.
    const yx = (ptx - x0) * scale;
    const yz = (ptz - z0) * scale;
    const yaw = g.player.yaw;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    ctx.beginPath();
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    ctx.moveTo(yx + fx * 11, yz + fz * 11);
    ctx.lineTo(yx - fx * 6 + fz * 6, yz - fz * 6 - fx * 6);
    ctx.lineTo(yx - fx * 6 - fz * 6, yz - fz * 6 + fx * 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    const here = regions.layout(Math.floor(ptx / R), Math.floor(ptz / R));
    const s = here.stats;
    this.caption.textContent =
      `LEVEL MAP  ${Math.round(span * TILE)} m across   [M] ${this.zoom + 1 < ZOOMS.length ? 'zoom out' : 'close'}\n` +
      `this region: ${s.rooms} rooms · ${s.corridors} corridors (${s.diagonals} diagonal) · ${s.loops} loops · ${s.pits} pit rooms · ${s.cuts} angled walls\n` +
      `heights: ${s.sunken} sunken · ${s.raised} raised · ${s.tall} tall · ${s.platforms} platforms · ${s.low} low tunnels · ${s.crawl} crawlspaces · ${s.stairs} stairs · ${s.slopes} sloped corridors\n` +
      'start ● green   pages ● yellow   exit ■ red   pits: dark red   stairs/ramps: green   crawl: violet   platform: amber   lower floor: blue   higher: orange';
  }
}
