import * as THREE from 'three';
import { CHUNK_TILES, CONFIG, TILE } from '../config.js';
import { LANDMARK, chunkKey } from '../world/ChunkData.js';

const NC = CONFIG.notes;
const N = CHUNK_TILES;
const _collected = { index: 0, count: 0, text: '', hint: '', title: '' };
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();

/**
 * The explorer's log. Shown in the order you find the pages (not the order they were placed),
 * so the story always escalates: calm → the Striders (how to survive them) → the Tall One → the
 * rooms moving → the way out.
 * Each is under 90 words; the hint line appended at the end is generated from where you stand.
 */
export const LORE = [
  {
    title: 'PAGE ONE',
    text:
      'Day three, I think. The hum is louder than you expect, and then you stop hearing it. ' +
      'The carpet is damp everywhere but never wet enough to drink. I have been marking the walls ' +
      'with a pen. Every hallway is almost the one before it. If you are reading this you came in ' +
      'the way I did: one step that went wrong. Don\'t panic. Panic is loud. I will keep walking ' +
      'and leave these where they can be found.',
  },
  {
    title: 'PAGE TWO',
    text:
      'My pen marks are gone, like the paper grew back over them. I am not alone in the dark rooms. ' +
      'There are things on legs as long as the rooms are tall, a wet black knot where a body should ' +
      'be. They have no eyes. They listen. When one starts clicking, stop. Don\'t even breathe loud. ' +
      'When the clicking stops, crouch and go, slowly. Never run near them. They are faster than ' +
      'running. If the carpet is wet and black, one was just here.',
  },
  {
    title: 'PAGE THREE',
    text:
      'There is something in here with me. Tall. Taller than the ceilings want. It stoops. It has ' +
      'no face, only a paler place where a face should be, and it knows where I am when I am loud. ' +
      'The lights die when it is close. You will see them go, one, then another. Walk softly. Keep ' +
      'the torch off unless you need it. When it stops moving, it has seen you. Run then.',
  },
  {
    title: 'PAGE FOUR',
    text:
      'It is the rooms. They move when you are not looking at them. I walked one hall for an hour ' +
      'and passed my own chair three times, facing a different way each time. I think this place ' +
      'reads me the way I read it: slowly, looking for the exit. Don\'t trust a corridor that feels ' +
      'like one you know. Trust the lights that are the wrong colour. Those are the ones it forgot ' +
      'to change.',
  },
  {
    title: 'PAGE FIVE',
    text:
      'I can hear it now. Under the hum there is another hum, lower, like a fridge in a kitchen in ' +
      'a house where someone is cooking. That is out. I am sure of it. It is past the biggest room, ' +
      'the one whose far wall is fog. There is a door there, grey and ordinary, with a sign that is ' +
      'lit. When you take this page it will know. Everything will. Don\'t stop walking. I couldn\'t ' +
      'make myself cross. You can.',
  },
];

/** Where each kind of landmark is, in the explorer's words. */
const LANDMARK_PHRASE = {
  [LANDMARK.RED_DOOR]: 'by a red door that doesn\'t open',
  [LANDMARK.LIGHT_COLUMN]: 'where one line of lights stayed on when the rest went dark',
  [LANDMARK.BLUE_PANEL]: 'under a light that is the wrong colour, bluer than the rest',
  [LANDMARK.LONE_CHAIR]: 'on a chair, in a room so big I couldn\'t see its ceiling',
};

/**
 * The five log pages: placed at the plan's landmarks, faintly glinting, with a soft paper
 * flutter when you get close. [E] picks one up and opens the reader.
 */
export class Notes {
  /**
   * @param {{
   *   world: import('../world/World.js').World,
   *   bus: import('../core/EventBus.js').EventBus,
   *   ambience: import('../audio/Ambience.js').Ambience,
   *   scene: THREE.Scene,
   * }} deps
   */
  constructor(deps) {
    this.world = deps.world;
    this.bus = deps.bus;
    this.ambience = deps.ambience;
    const tex = paperTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide });
    this.world.materials.patch(mat, 'paper', '#include <map_fragment>', null, 0.85, 0.5);
    const glintMat = new THREE.SpriteMaterial({ map: glint(), color: 0xfff6dd, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const geo = new THREE.PlaneGeometry(0.21, 0.297).rotateX(-Math.PI / 2);
    /** @type {Array<{ index: number, group: THREE.Group, glint: THREE.Sprite, wx: number, wz: number, y: number, placed: boolean, collected: boolean }>} */
    this.items = [];
    for (let i = 0; i < 5; i++) {
      const group = new THREE.Group();
      const sheet = new THREE.Mesh(geo, mat);
      sheet.position.y = 0.004;
      const g = new THREE.Sprite(glintMat.clone());
      g.position.y = 0.12;
      group.add(sheet, g);
      group.visible = false;
      deps.scene.add(group);
      this.items.push({ index: i, group, glint: g, wx: 0, wz: 0, y: 0, placed: false, collected: false });
    }
    this.collected = 0;
    this.time = 0;
    /** Index of the note the player is looking at within reach (for the HUD prompt), or −1. */
    this.focus = -1;
    this.bus.on('chunk:loaded', (e) => this._onLoaded(e.data));
    this.bus.on('director:reliefHint', () => { this._boostTimer = 25; });
    this._boostTimer = 0;
  }

  reset() {
    this.collected = 0;
    this.focus = -1;
    this._boostTimer = 0;
    const plan = this.world.plan;
    for (const it of this.items) {
      it.collected = false;
      it.placed = false;
      it.group.visible = false;
      const n = plan ? plan.notes[it.index] : null;
      if (n) {
        // Provisional position (the plan's tile) until its chunk loads and resolves the landmark.
        it.wx = n.tx * TILE + TILE / 2;
        it.wz = n.tz * TILE + TILE / 2;
        it.y = 0;
      }
    }
    this._syncFlutter();
  }

  /** Resolve a note's exact spot when the chunk holding its landmark streams in. */
  _onLoaded(d) {
    const plan = this.world.plan;
    if (!plan) return;
    for (const it of this.items) {
      if (it.placed || it.collected) continue;
      const n = plan.notes[it.index];
      if (chunkKey(Math.floor(n.tx / N), Math.floor(n.tz / N)) !== d.key) continue;
      let t = d.landmarkTile >= 0 ? d.landmarkTile : (n.tz - d.cz * N) * N + (n.tx - d.cx * N);
      if (n.inHall) t = (n.tz - d.cz * N) * N + (n.tx - d.cx * N);
      const lx = t % N;
      const lz = Math.floor(t / N);
      it.wx = (d.cx * N + lx) * TILE + TILE / 2;
      it.wz = (d.cz * N + lz) * TILE + TILE / 2;
      it.y = d.floorA[t];
      // Hall notes lie on the lone chair's seat; others on the carpet beside the landmark.
      const onChair = n.inHall || d.landmark === LANDMARK.LONE_CHAIR;
      if (onChair) it.y += 0.52;
      else {
        it.wx += 0.35;
        it.wz -= 0.2;
      }
      it.group.rotation.y = (it.index * 1.3) % (Math.PI * 2);
      it.placed = true;
      it.group.visible = true;
    }
    this._syncFlutter();
  }

  _syncFlutter() {
    const pts = [];
    for (const it of this.items) if (it.placed && !it.collected) pts.push({ wx: it.wx, wz: it.wz, y: it.y });
    this.ambience.setFlutter(pts);
  }

  /** @returns {number} the nearest uncollected note index, or −1 */
  nearestUncollected(px, pz) {
    const o = this.world.origin;
    let best = -1;
    let bestD = Infinity;
    for (const it of this.items) {
      if (it.collected) continue;
      const d = Math.hypot(it.wx - o.x - px, it.wz - o.z - pz);
      if (d < bestD) { bestD = d; best = it.index; }
    }
    return best;
  }

  /**
   * Glint animation, reach test and the pick-up.
   * @param {number} dt
   * @param {THREE.Vector3} player feet
   * @param {THREE.Camera} camera
   * @param {boolean} interact the interact key was pressed this step
   * @returns {boolean} whether a note was collected
   */
  update(dt, player, camera, interact) {
    this.time += dt;
    const o = this.world.origin;
    this.focus = -1;
    camera.getWorldDirection(_f);
    let bestDot = CONFIG.player.interactDotMin;
    if (this._boostTimer > 0) this._boostTimer -= dt;
    for (const it of this.items) {
      if (!it.placed || it.collected) continue;
      const x = it.wx - o.x;
      const z = it.wz - o.z;
      it.group.position.set(x, it.y, z);
      const pulse = 0.5 + 0.5 * Math.sin((this.time + it.index) * 2.2);
      const boost = this._boostTimer > 0 ? 1.6 : 1;
      it.glint.material.opacity = (0.12 + pulse * 0.35) * NC.glintIntensity * boost;
      const s = 0.25 + pulse * 0.12;
      it.glint.scale.set(s, s, s);
      _v.set(x, it.y + 0.05, z).sub(camera.position);
      const d = _v.length();
      if (d > NC.pickupDistance + 0.6) continue;
      const dot = _v.dot(_f) / Math.max(1e-4, d);
      if (dot > bestDot) {
        bestDot = dot;
        this.focus = it.index;
      }
    }
    if (interact && this.focus >= 0) {
      this.collect(this.focus, player, camera);
      return true;
    }
    return false;
  }

  /**
   * Take a page: emit its lore (by collection order) plus a hint toward what's next.
   * @param {number} index
   * @param {THREE.Vector3} player
   * @param {THREE.Camera} camera
   */
  collect(index, player, camera) {
    const it = this.items[index];
    it.collected = true;
    it.group.visible = false;
    const order = this.collected;
    this.collected++;
    this._syncFlutter();
    const lore = LORE[Math.min(order, LORE.length - 1)];
    _collected.index = index;
    _collected.count = this.collected;
    _collected.title = lore.title;
    _collected.text = lore.text;
    _collected.hint = this.hintFrom(player, camera);
    this.bus.emit('note:collected', _collected);
  }

  /**
   * A line in the explorer's voice pointing (vaguely) at the next page, or at the exit.
   * Directions are relative to how you're facing right now, which the explorer can't know.
   * @param {THREE.Vector3} player
   * @param {THREE.Camera} camera
   */
  hintFrom(player, camera) {
    const o = this.world.origin;
    const plan = this.world.plan;
    let tx;
    let tz;
    let where;
    if (this.collected >= this.items.length) {
      const e = /** @type {import('../world/WorldPlan.js').ExitPlan} */ (plan.exit);
      tx = e.tx * TILE + TILE / 2 - o.x;
      tz = e.tz * TILE + TILE / 2 - o.z;
      where = 'The hum that isn\'t the lights';
    } else {
      const next = this.nearestUncollected(player.x, player.z);
      const it = this.items[next];
      tx = it.wx - o.x;
      tz = it.wz - o.z;
      where = `I left another ${LANDMARK_PHRASE[plan.notes[next].landmark] || 'somewhere I could find again'}. It`;
    }
    camera.getWorldDirection(_f);
    const dx = tx - player.x;
    const dz = tz - player.z;
    const dist = Math.hypot(dx, dz);
    const fl = Math.hypot(_f.x, _f.z) || 1;
    const fx = _f.x / fl;
    const fz = _f.z / fl;
    const cos = (dx * fx + dz * fz) / (dist || 1);
    const cross = fx * dz - fz * dx;
    const ang = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    const A = CONFIG.ui.noteHintAngles;
    let dir;
    if (ang < A.ahead) dir = 'is ahead of you, the way you are facing now';
    else if (ang > A.side) dir = 'is behind you. Don\'t look yet';
    else dir = cross > 0 ? 'is to your right' : 'is to your left';
    const far = dist < 150 ? 'Not far.' : dist < 320 ? 'Further than it looks.' : 'A long way. Keep going.';
    return `${where} ${dir}. ${far}`;
  }
}

/** Aged, handwritten-looking sheet (for the 3D page). */
function paperTexture() {
  const W = 128;
  const H = 180;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#e9dfc2');
  g.addColorStop(1, '#cdbf98');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(40,30,20,0.55)';
  ctx.lineWidth = 1;
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 16; y < H - 12; y += 9) {
    ctx.beginPath();
    let x = 10;
    ctx.moveTo(x, y);
    while (x < W - 12 - r() * 20) {
      x += 3 + r() * 5;
      ctx.lineTo(x, y + (r() - 0.5) * 3);
    }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(90,60,20,0.18)';
  ctx.beginPath();
  ctx.arc(W * 0.75, H * 0.8, 18, 0, Math.PI * 2);
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glint() {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,250,235,1)');
  g.addColorStop(0.2, 'rgba(255,240,210,0.5)');
  g.addColorStop(1, 'rgba(255,230,180,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
