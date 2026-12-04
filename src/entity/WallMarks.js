import * as THREE from 'three';

const COLS = 8;
const ROWS = 8;
const CELL_W = 256;
const CELL_H = 128;
const MAX = COLS * ROWS;
/** How big a mark is on the wall (m). */
const W = 0.95;
const HGT = 0.475;

/** Spray paint and chalk colours (linear-ish RGB). */
export const PAINT = Object.freeze({
  orange: [0.95, 0.32, 0.04],
  red: [0.55, 0.02, 0.02],
  white: [0.85, 0.85, 0.8],
  black: [0.03, 0.03, 0.03],
  green: [0.12, 0.55, 0.12],
});

/**
 * Marks on the walls: arrows toward the outpost, crosses where people were lost, a team's code
 * and a tally of how many are left, and (from the ones who've lost their minds) words. Each mark
 * is drawn once into a cell of one shared texture, in rough spray-paint strokes with drips, and
 * the quads are merged into one mesh (rebuilt when marks come and go, which is rare). Oldest go
 * first when the atlas is full.
 */
export class WallMarks {
  /**
   * @param {{ scene: THREE.Scene, materials: import('../world/Materials.js').Materials }} deps
   */
  constructor(deps) {
    const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.canvas = canvas;
    if (canvas) {
      canvas.width = COLS * CELL_W;
      canvas.height = ROWS * CELL_H;
    }
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.texture = canvas ? new THREE.CanvasTexture(canvas) : null;
    if (this.texture) {
      this.texture.colorSpace = THREE.SRGBColorSpace;
      this.texture.anisotropy = 4;
    }
    const mat = new THREE.MeshStandardMaterial({
      map: this.texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    // (The skinned path is the plain one: world position and normal, nothing chunk-specific.)
    deps.materials.patch(mat, 'wallMarks', '#include <map_fragment>', null, 0.85, 0.5, { skinned: true });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    deps.scene.add(this.mesh);
    /** @type {Array<{ x: number, y: number, z: number, nx: number, nz: number, cell: number, color: number[], text: string }>} */
    this.marks = [];
    this._next = 0;
    this._dirty = false;
  }

  reset() {
    this.marks.length = 0;
    this._next = 0;
    this._dirty = true;
    if (this.ctx) this.ctx.clearRect(0, 0, COLS * CELL_W, ROWS * CELL_H);
  }

  /** @param {number} dx @param {number} dz */
  translate(dx, dz) {
    for (const m of this.marks) {
      m.x += dx;
      m.z += dz;
    }
    this._dirty = true;
  }

  /**
   * Paint something on a wall.
   * @param {number} x @param {number} y @param {number} z the wall's surface (scene-local)
   * @param {number} nx @param {number} nz the wall's normal (out into the room)
   * @param {string} text what: '→' '←' (arrows), 'X', 'IIII' tallies, or words
   * @param {number[]} color see PAINT
   * @param {number} seed for the wobble in the strokes
   */
  add(x, y, z, nx, nz, text, color, seed) {
    // Nothing on top of another mark.
    for (const m of this.marks) if (Math.hypot(m.x - x, m.z - z) < 0.8 && Math.abs(m.y - y) < 0.5) return false;
    const cell = this._next;
    this._next = (this._next + 1) % MAX;
    const old = this.marks.findIndex((m) => m.cell === cell);
    if (old >= 0) this.marks.splice(old, 1);
    this._draw(cell, text, seed);
    this.marks.push({ x, y, z, nx, nz, cell, color, text });
    this._dirty = true;
    return true;
  }

  /** Rebuild the merged quads if anything changed (once per frame at most). */
  update() {
    if (!this._dirty) return;
    this._dirty = false;
    const n = this.marks.length;
    const pos = new Float32Array(n * 4 * 3);
    const nrm = new Float32Array(n * 4 * 3);
    const uv = new Float32Array(n * 4 * 2);
    const col = new Float32Array(n * 4 * 3);
    const idx = [];
    this.marks.forEach((m, k) => {
      // Along the wall (right, seen from the room), and up.
      const tx = m.nz;
      const tz = -m.nx;
      const cx = m.x + m.nx * 0.012;
      const cz = m.z + m.nz * 0.012;
      const u0 = (m.cell % COLS) / COLS;
      const v0 = 1 - (Math.floor(m.cell / COLS) + 1) / ROWS;
      const du = 1 / COLS;
      const dv = 1 / ROWS;
      const corners = [[-1, -1, u0, v0], [1, -1, u0 + du, v0], [1, 1, u0 + du, v0 + dv], [-1, 1, u0, v0 + dv]];
      corners.forEach(([sx, sy, u, v], c) => {
        const i = k * 4 + c;
        pos[i * 3] = cx + tx * sx * W * 0.5;
        pos[i * 3 + 1] = m.y + sy * HGT * 0.5;
        pos[i * 3 + 2] = cz + tz * sx * W * 0.5;
        nrm[i * 3] = m.nx;
        nrm[i * 3 + 1] = 0;
        nrm[i * 3 + 2] = m.nz;
        uv[i * 2] = u;
        uv[i * 2 + 1] = v;
        col.set(m.color, i * 3);
      });
      idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    if (this.texture) this.texture.needsUpdate = true;
  }

  /**
   * Draw a mark into its cell: white strokes on nothing (the paint colour comes from the quad),
   * thick and soft-edged like spray, a little crooked, with drips running down.
   */
  _draw(cell, text, seed) {
    const c = this.ctx;
    if (!c) return;
    let s = seed >>> 0 || 1;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const x0 = (cell % COLS) * CELL_W;
    const y0 = Math.floor(cell / COLS) * CELL_H;
    c.save();
    c.clearRect(x0, y0, CELL_W, CELL_H);
    c.beginPath();
    c.rect(x0, y0, CELL_W, CELL_H);
    c.clip();
    c.translate(x0 + CELL_W / 2, y0 + CELL_H / 2);
    c.rotate((rnd() - 0.5) * 0.12);
    c.strokeStyle = '#fff';
    c.fillStyle = '#fff';
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.shadowColor = 'rgba(255,255,255,0.9)';
    c.shadowBlur = 5;
    const drip = (x, y) => {
      if (rnd() > 0.45) return;
      const len = 8 + rnd() * 26;
      c.lineWidth = 2 + rnd() * 2;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (rnd() - 0.5) * 2, y + len);
      c.stroke();
      c.beginPath();
      c.arc(x, y + len, 2.2, 0, Math.PI * 2);
      c.fill();
    };
    const line = (ax, ay, bx, by, w = 11) => {
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(ax + (rnd() - 0.5) * 4, ay + (rnd() - 0.5) * 4);
      c.quadraticCurveTo((ax + bx) / 2 + (rnd() - 0.5) * 8, (ay + by) / 2 + (rnd() - 0.5) * 8, bx + (rnd() - 0.5) * 4, by + (rnd() - 0.5) * 4);
      c.stroke();
      drip(bx, by);
    };
    if (text === '→' || text === '←') {
      const d = text === '→' ? 1 : -1;
      line(-90 * d, 0, 80 * d, 0, 13);
      line(80 * d, 0, 40 * d, -34, 13);
      line(80 * d, 0, 40 * d, 34, 13);
    } else if (text === 'X') {
      line(-40, -42, 40, 42, 14);
      line(40, -42, -40, 42, 14);
    } else if (/^I+$/.test(text)) {
      const n = text.length;
      for (let i = 0; i < Math.min(n, 4); i++) line(-60 + i * 22, -38, -58 + i * 22, 38, 8);
      if (n >= 5) line(-75, 30, 20, -30, 8);
    } else {
      // Words: blocky, uneven, too big for the space.
      const size = text.length > 12 ? 30 : text.length > 7 ? 40 : 56;
      c.font = `bold ${size}px Impact, 'Arial Black', sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const words = text.length > 12 ? splitHalf(text) : [text];
      words.forEach((w, i) => {
        const y = (i - (words.length - 1) / 2) * size * 1.05;
        let x = -c.measureText(w).width / 2;
        for (const ch of w) {
          c.save();
          c.translate(x + c.measureText(ch).width / 2, y + (rnd() - 0.5) * 5);
          c.rotate((rnd() - 0.5) * 0.18);
          c.fillText(ch, 0, 0);
          c.restore();
          x += c.measureText(ch).width;
          if (ch !== ' ' && rnd() < 0.18) drip(x - 6, y + size * 0.35);
        }
      });
    }
    c.restore();
  }
}

/** Two lines of about equal length. @param {string} t */
function splitHalf(t) {
  const mid = t.length / 2;
  let best = -1;
  for (let i = 0; i < t.length; i++) if (t[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best < 0 ? [t] : [t.slice(0, best), t.slice(best + 1)];
}
