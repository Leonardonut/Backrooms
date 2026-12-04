import * as THREE from 'three';
import { CONFIG, TILE } from '../config.js';
import { el } from '../ui/dom.js';
import { ANOMALY_NAMES, LANDMARK_NAMES, ZONE } from '../world/ChunkData.js';
import { AK, AK_NAMES, SCENE_NAMES } from '../world/Layout.js';

/** ZONE names for the overlay. */
const PLACE_NAMES = ['backrooms', 'poolrooms', 'hotel', 'courtyard', 'dreamscape', 'async base'];
const DREAM_NAMES = ['meadow', 'suburbs', 'hills', 'the real world'];

const MAX_PATH = 64;

/** The overlay's hotkeys, in the order the key strip shows them. */
const KEYS = [['G', 'god'], ['N', 'noclip'], ['T', 'entity here'], ['P', 'path'], ['Y', 'strider']];

/** Rows of the compact view. */
const ROWS = ['perf', 'where', 'entity', 'director', 'you'];

/**
 * F3 overlay. F3 cycles: compact (key strip + five summary rows), then full (adds streaming,
 * workers, area, striders, hazmats and the director's log), then closed. While it's open:
 * G god mode, N noclip, T teleport the entity next to you, P draw the entity's current path
 * for a few seconds, Y put a Strider in front of you.
 */
export class DebugOverlay {
  /**
   * @param {{ root: HTMLElement, game: import('../core/Game.js').Game }} deps
   */
  constructor(deps) {
    this.game = deps.game;
    /** @type {Record<string, HTMLElement>} */
    this.keys = {};
    const strip = el('div.dbg-keys', {}, KEYS.map(([k, label]) => (this.keys[k] = el('span.dbg-key', {}, [el('b', { text: k }), label]))));
    /** @type {Record<string, HTMLElement>} */
    this.rows = {};
    const grid = el('div.dbg-grid', {}, ROWS.flatMap((r) => [el('span.dbg-label', { text: r }), (this.rows[r] = el('span'))]));
    this.more = el('div.dbg-more');
    this.logEl = el('div.dbg-log');
    this.foot = el('div.dbg-foot');
    this.root = el('div.debug.hidden', {}, [strip, grid, this.more, this.logEl, this.foot]);
    deps.root.appendChild(this.root);
    /** 0 closed, 1 compact, 2 full. */
    this.mode = 0;
    this.visible = false;
    this._timer = 0;
    this.god = false;
    // Path line (preallocated).
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PATH * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.pathLine = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xff3355, depthTest: false }));
    this.pathLine.frustumCulled = false;
    this.pathLine.renderOrder = 10;
    this.pathLine.visible = false;
    this.game.renderer.scene.add(this.pathLine);
    this._pathTimer = 0;
  }

  /** F3: compact, then full, then closed. */
  toggle() {
    this.mode = (this.mode + 1) % 3;
    this.visible = this.mode > 0;
    this.root.classList.toggle('hidden', !this.visible);
    this.more.classList.toggle('hidden', this.mode !== 2);
    this.logEl.classList.toggle('hidden', this.mode !== 2);
    this.foot.textContent = this.mode === 1 ? 'F3 more' : 'F3 close';
    this._timer = 0;
    if (!this.visible) this.pathLine.visible = false;
  }

  /**
   * Debug hotkeys (only while the overlay is open).
   * @param {import('../core/Input.js').Input} input
   */
  hotkeys(input) {
    const g = this.game;
    const G = input.consumeCode('KeyG');
    const N = input.consumeCode('KeyN');
    const T = input.consumeCode('KeyT');
    const P = input.consumeCode('KeyP');
    const Y = input.consumeCode('KeyY');
    if (!this.visible) return;
    if (Y) {
      g.striders.debugSummon(g.player.position, g.player.forward(new THREE.Vector3()));
      g.world.bus.emit('director:log', 'debug: strider summoned');
    }
    if (G) {
      this.god = !this.god;
      g.world.bus.emit('director:log', `debug: god mode ${this.god ? 'ON' : 'OFF'}`);
    }
    if (N) g.player.noclip = !g.player.noclip;
    if (T) {
      const b = g.brain;
      const p = g.player.position;
      const f = g.player.forward(new THREE.Vector3());
      const d = Math.min(3, g.grid.raycast(p.x, p.z, f.x, f.z, 3) - 0.6);
      b.pos.set(p.x + f.x * d, 0, p.z + f.z * d);
      b.pos.y = g.grid.floorAt(b.pos.x, b.pos.z);
      b.yaw = g.player.yaw + Math.PI;
      if (!b.active) b._setState('WANDER');
      b.hasTarget = false;
    }
    if (P) this._pathTimer = CONFIG.debug.showPathSeconds;
  }

  /** @param {number} dt */
  update(dt) {
    if (this._pathTimer > 0) {
      this._pathTimer -= dt;
      this._drawPath();
    } else {
      this.pathLine.visible = false;
    }
    if (!this.visible) return;
    this._timer -= dt;
    if (this._timer > 0) return;
    this._timer = 0.25;
    const g = this.game;
    const w = g.world;
    const s = g.renderer.stats();
    const cs = w.chunks.stats();
    const ls = w.lod.stats();
    const p = g.player.position;
    const ax = p.x + w.origin.x;
    const az = p.z + w.origin.z;
    const [sx, sz] = CONFIG.world.spawnTile;
    const spawnD = Math.hypot(ax - (sx * TILE + TILE / 2), az - (sz * TILE + TILE / 2));
    const tx = w.grid.tileX(p.x);
    const tz = w.grid.tileZ(p.z);
    const here = w.grid.tile(tx, tz, this._tile || (this._tile = { chunk: null, index: 0 }));
    const anomaly = here ? ANOMALY_NAMES[here.chunk.anomaly[here.index]] : '';
    const landmark = here && here.chunk.landmark ? LANDMARK_NAMES[here.chunk.landmark] : '';
    // The layout area underfoot.
    let areaLine = 'area     -';
    if (w.regions) {
      const lay = w.regions.layout(Math.floor(tx / 256), Math.floor(tz / 256));
      const ar = lay.areaAt(tx - lay.x0, tz - lay.z0);
      if (ar) {
        const doors = ar.doors.filter((di) => lay.doors[di].edges.length).length + (ar.kind === AK.GATE ? 1 : 0);
        areaLine = `area     ${AK_NAMES[ar.kind]} #${ar.i} ${ar.w}×${ar.h} tiles  ${doors} door${doors === 1 ? '' : 's'}  floor ${ar.floor.toFixed(1)} m  ceiling ${ar.ceil.toFixed(1)} m` +
          (ar.pit ? `  pits: ${ar.pit}` : '') + (ar.platform ? '  platform' : '') + (ar.diagonal ? '  diagonal' : '') +
          (ar.crawl ? '  crawlspace' : '') + (ar.scene ? `  set piece: ${SCENE_NAMES[ar.scene]}` : '');
      }
    }
    const b = g.brain;
    const ed = b.active ? Math.hypot(b.pos.x - p.x, b.pos.z - p.z).toFixed(1) : '-';
    const d = g.director;
    const f1 = (v) => v.toFixed(1);
    const place = `${PLACE_NAMES[w.place >> 3] || '?'}${w.place >> 3 === ZONE.DREAM ? ` (${DREAM_NAMES[w.place & 7]})` : ''}`;

    this.keys.G.classList.toggle('on', this.god);
    this.keys.N.classList.toggle('on', g.player.noclip);
    this.keys.P.classList.toggle('on', this._pathTimer > 0);
    this.rows.perf.textContent = `${g.loop.fps.toFixed(0)} fps · ${g.loop.frameMs.toFixed(1)} ms · ${g.renderer.tierName}${g.renderer.qualitySetting === 'auto' ? ' (auto)' : ''}`;
    this.rows.where.textContent = `${place} · ${f1(ax)}, ${f1(az)} · ${spawnD.toFixed(0)} m from spawn`;
    this.rows.entity.textContent = `${b.state} · ${ed} m · aware ${g.perception.awareness.toFixed(2)}`;
    this.rows.director.textContent = `${d.phase} ${d.phaseTime.toFixed(0)}/${Number.isFinite(d.phaseLength) ? d.phaseLength.toFixed(0) : '∞'} s · tension ${d.tension.toFixed(0)}`;
    this.rows.you.textContent = `sanity ${g.sanity.value.toFixed(0)} · stamina ${g.stamina.value.toFixed(0)} · battery ${(g.flashlight.battery * 100).toFixed(0)}% · pages ${g.notes.collected}/5`;
    if (this.mode !== 2) return;

    this.more.textContent = [
      `render   ${s.calls} calls · ${s.triangles} tris · ${s.geometries} geo · ${s.textures} tex`,
      `chunks   ${cs.full} full · ${cs.cached} cached · ${cs.queued} queued · jobs ${w.chunks.jobs.lastMs.toFixed(2)} ms`,
      `lod      ${ls.slots} in ${ls.cells} cells (r=${ls.radius}) · furniture ${w.furniture.count}`,
      `world    ${w.biome} · fog ${w.fog.fog.plainDensity.toFixed(4)} · open ${w.fog.open.toFixed(0)} m · light ${w.lighting.levelAt(p.x, p.z).toFixed(2)}`,
      `tile     ${tx}, ${tz} · chunk ${Math.floor(tx / 16)}, ${Math.floor(tz / 16)} · y ${p.y.toFixed(2)} · walked ${g.player.distanceWalked.toFixed(0)} m`,
      `origin   ${w.origin.x}, ${w.origin.z} (${w.origin.shifts} shifts)`,
      `here     ${anomaly || 'no anomaly'}${landmark ? ` · landmark ${landmark}` : ''}`,
      areaLine,
      `entity   seen ${g.entitySeen} · speed ${b.speed.toFixed(1)}`,
      `striders ${g.striders.activeCount}/${g.striders.want}${g.striders.frozen ? ' FROZEN' : ''} · nearest ${Number.isFinite(g.striders.nearestDist) ? g.striders.nearestDist.toFixed(1) : '-'} m ${g.striders.nearestState}`,
      g.hazmats.debugLine(),
      g.workers.debugLine(),
      `check    ${g.workerCheck}`,
      `misc     sanity band ${g.sanity.band} (${g.sanity.rate >= 0 ? '+' : ''}${g.sanity.rate.toFixed(2)}/s) · listeners ${g.bus.listenerCount()} · bake ${w.field.bakes}`,
    ].join('\n');
    // ponytail: shows the last 8 director log lines; the director itself keeps the full log.
    this.logEl.textContent = d.logLines.slice(-8).join('\n');
  }

  _drawPath() {
    const b = this.game.brain;
    const n = Math.min(MAX_PATH - 1, b.wpCount);
    if (!b.active || n === 0) {
      this.pathLine.visible = false;
      return;
    }
    const pos = /** @type {THREE.BufferAttribute} */ (this.pathLine.geometry.getAttribute('position'));
    pos.setXYZ(0, b.pos.x, b.pos.y + 0.2, b.pos.z);
    for (let i = 0; i < n; i++) {
      const x = b.waypoints[i * 2];
      const z = b.waypoints[i * 2 + 1];
      pos.setXYZ(i + 1, x, this.game.grid.floorAt(x, z) + 0.2, z);
    }
    pos.needsUpdate = true;
    this.pathLine.geometry.setDrawRange(0, n + 1);
    this.pathLine.visible = true;
  }
}

