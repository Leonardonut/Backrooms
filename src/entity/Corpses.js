import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { BONE_PARENT } from './Hazmat.js';

const C = CONFIG.hazmats.corpses;

/**
 * The dead stay where they fell. When a team leaves (or the crew goes home), each of its dead is
 * frozen into a body of its own: the same mesh (shared, not copied) bound to a still copy of
 * its skeleton as it lay, the parts that came off it, and whatever it dropped. What was on them
 * goes with them, so a body you come across later can still be searched. An area you've fought
 * in becomes a graveyard. Oldest (furthest) go when there are too many.
 */
export class Corpses {
  /**
   * @param {{ scene: THREE.Scene }} deps
   */
  constructor(deps) {
    this.scene = deps.scene;
    /** @type {any[]} */
    this.list = [];
  }

  reset() {
    for (const c of this.list) for (const o of c.objs) this.scene.remove(o);
    this.list.length = 0;
  }

  /** @param {number} dx @param {number} dz */
  translate(dx, dz) {
    for (const c of this.list) {
      c.x += dx;
      c.z += dz;
      for (const o of c.objs) {
        o.position.x += dx;
        o.position.z += dz;
      }
    }
  }

  /**
   * Freeze a dead body where it lies.
   * @param {import('./Hazmat.js').HazmatRig} rig posed dead (a settled ragdoll)
   * @param {any} loot what's on them: { name, gun, ammo, torch, radio, tape, notes, scientist, searched }
   * @param {THREE.Vector3} player (to make room, the furthest go)
   */
  bake(rig, loot, player) {
    rig.root.updateMatrixWorld(true);
    const root = new THREE.Group();
    root.position.copy(rig.root.position);
    root.quaternion.copy(rig.root.quaternion);
    const bones = rig.bones.map((b) => {
      const c = new THREE.Bone();
      c.position.copy(b.position);
      c.quaternion.copy(b.quaternion);
      c.scale.copy(b.scale);
      return c;
    });
    for (let i = 1; i < bones.length; i++) bones[BONE_PARENT[i]].add(bones[i]);
    root.add(bones[0]);
    // The raw ends where parts came off.
    for (const st of rig._stumps.values()) {
      if (!st.visible) continue;
      const k = rig.bones.indexOf(/** @type {any} */ (st.parent));
      if (k < 0) continue;
      const c = st.clone();
      bones[k].add(c);
    }
    const skeleton = new THREE.Skeleton(bones, rig.skeleton.boneInverses);
    for (const src of [rig.suit, rig.visor]) {
      // (A stained body's colours are its own: the pooled body is cleaned when it's reused.)
      const m = new THREE.SkinnedMesh(src === rig.suit && rig._stained ? src.geometry.clone() : src.geometry, src.material);
      m.boundingSphere = src.boundingSphere;
      m.castShadow = true;
      root.add(m);
      m.bind(skeleton, src.bindMatrix);
    }
    this.scene.add(root);
    root.updateMatrixWorld(true);
    const objs = [root];
    // What they dropped, where it fell (copies: the pooled body keeps its own).
    let torch = null;
    let gun = null;
    for (const it of [rig.torchItem, rig.weaponItem]) {
      if (!it || !it.visible) continue;
      let c;
      if (it.parent === rig.dropParent) {
        c = it.clone();
        this.scene.add(c);
        objs.push(c);
      } else {
        // Somehow still on the body: it is not left stuck to it. It lies on the floor beside it.
        if (!rig.bones.includes(/** @type {any} */ (it.parent))) continue;
        c = it.clone();
        const at = it.getWorldPosition(new THREE.Vector3());
        c.position.set(at.x, rig.root.position.y + 0.03, at.z);
        c.rotation.set(Math.PI / 2, Math.random() * Math.PI * 2, 0);
        this.scene.add(c);
        objs.push(c);
      }
      if (it === rig.torchItem) torch = c;
      else gun = c;
    }
    // (What someone had already taken off them is gone from the body too.)
    if (gun && !loot.gun) gun.visible = false;
    if (torch && !loot.torch) torch.visible = false;
    // Parts that came off: they're theirs now.
    for (const part of rig.handOverParts()) objs.push(part);
    const p = rig.bodyAt(new THREE.Vector3()) || rig.root.position;
    const rec = { root, objs, x: p.x, z: p.z, y: rig.root.position.y, loot: { ...loot }, torchObj: torch, gunObj: gun, name: loot.name };
    this.list.push(rec);
    while (this.list.length > C.max) {
      let far = 0;
      let fd = -1;
      this.list.forEach((c, i) => {
        const d = Math.hypot(c.x - player.x, c.z - player.z);
        if (d > fd) {
          fd = d;
          far = i;
        }
      });
      const [gone] = this.list.splice(far, 1);
      for (const o of gone.objs) this.scene.remove(o);
    }
    return rec;
  }

  /**
   * Someone took the gun off a body (a teammate): it's gone from the corpse at (x, z) too.
   * @param {string} name @param {number} x @param {number} z
   */
  takeGun(name, x, z) {
    for (const c of this.list) {
      if ((c.loot.name !== name && c.loot.name !== `Dr. ${name}`) || Math.hypot(c.x - x, c.z - z) > 4) continue;
      c.loot.gun = '';
      if (c.gunObj) c.gunObj.visible = false;
    }
  }

  /**
   * The body in front of you, near enough to search (or lie down beside), or null.
   * @param {THREE.Vector3} p @param {THREE.Vector3} fwd
   */
  near(p, fwd) {
    let best = null;
    let bestD = CONFIG.player.searchReach;
    for (const c of this.list) {
      const dx = c.x - p.x;
      const dz = c.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bestD) continue;
      if (d > 0.6 && (dx * fwd.x + dz * fwd.z) / d < 0.5) continue;
      bestD = d;
      best = c;
    }
    return best;
  }

  /** Is one within `r` of a point and in plain view (for sanity)? */
  anyNear(x, z, r) {
    for (const c of this.list) if (Math.hypot(c.x - x, c.z - z) < r) return true;
    return false;
  }

  /**
   * Go through its pockets. @param {any} c @param {{ int: (a: number, b: number) => number }} rng
   * @returns {{ battery: number, gun: string, rounds: number, radio: boolean, tape: any, notes: any }}
   */
  search(c, rng) {
    const L = c.loot;
    const got = { battery: 0, gun: '', rounds: 0, radio: false, keycard: false, tape: null, notes: null };
    if (L.torch) {
      L.torch = false;
      got.battery = CONFIG.hazmats.lootBattery;
      if (c.torchObj) c.torchObj.visible = false;
    }
    if (L.gun) {
      got.gun = L.gun;
      const G = L.gun === 'rifle' ? CONFIG.hazmats.rifle : CONFIG.hazmats.pistol;
      got.rounds = Math.max(0, L.ammo) + G.magazine * rng.int(CONFIG.hazmats.lootMagazines[0], CONFIG.hazmats.lootMagazines[1]);
      L.gun = '';
      if (c.gunObj) c.gunObj.visible = false;
    }
    got.radio = !!L.radio;
    got.keycard = !!L.keycard;
    L.keycard = false;
    got.tape = L.tape;
    got.notes = L.notes;
    L.searched = true;
    return got;
  }
}
