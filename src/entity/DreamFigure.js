import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ZONE } from '../world/ChunkData.js';

const Z = CONFIG.zones;
/** Place code of the hills dreamscape (ZONE × 8 + variant). */
const HILLS = ZONE.DREAM * 8 + 2;

/**
 * Someone standing in the blue hills, always the same distance away. Walk toward them and they
 * are no nearer; turn round and they are still there, facing you. They never move while you
 * watch: their offset from you is fixed, so the whole distance slides along with you, like
 * a reflection.
 */
export class DreamFigure {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.008, 0.01, 0.03) });
    mat.defines = { FOG_SCALE: '0.3' };
    const g = new THREE.Group();
    g.name = 'dreamFigure';
    const part = (geo, x, y, z, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.z = rz;
      g.add(m);
    };
    // A person, arms at their sides; a little too tall, a little too thin.
    part(new THREE.CapsuleGeometry(0.17, 0.62, 4, 10), 0, 1.36, 0);
    part(new THREE.SphereGeometry(0.12, 12, 10), 0, 1.93, 0);
    for (const s of [-1, 1]) {
      part(new THREE.CapsuleGeometry(0.065, 0.78, 4, 8), s * 0.09, 0.48, 0);
      part(new THREE.CapsuleGeometry(0.045, 0.68, 4, 8), s * 0.23, 1.28, 0, s * 0.06);
    }
    g.visible = false;
    g.frustumCulled = false;
    scene.add(g);
    this.group = g;
    this.active = false;
    this.dx = 0;
    this.dz = 1;
    this.dist = 34;
  }

  reset() {
    this.active = false;
    this.group.visible = false;
  }

  /**
   * @param {number} place ZONE × 8 + variant under the camera
   * @param {THREE.Vector3} p player position (scene-local)
   * @param {number} yaw player yaw
   * @param {import('../world/WorldGrid.js').WorldGrid} grid
   */
  update(place, p, yaw, grid) {
    if (place !== HILLS) {
      this.reset();
      return;
    }
    if (!this.active) {
      // Somewhere ahead and off to one side, the first time you look up.
      const a = yaw + Math.PI + (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.5);
      this.dx = Math.sin(a);
      this.dz = Math.cos(a);
      const [lo, hi] = Z.figureDistance;
      this.dist = lo + Math.random() * (hi - lo);
      this.active = true;
    }
    const x = p.x + this.dx * this.dist;
    const z = p.z + this.dz * this.dist;
    this.group.position.set(x, grid.floorAt(x, z), z);
    this.group.rotation.y = Math.atan2(p.x - x, p.z - z);
    this.group.visible = true;
  }
}
