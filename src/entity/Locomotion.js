/**
 * How a body on legs gets about, shared by the hazmat people and the Tall One: it builds up
 * speed instead of starting at a run, it slows to turn instead of sliding sideways into a new
 * heading, and it cuts a corner once it can see past it.
 */

/**
 * Speed after one step toward `want`: up at `accel` (m/s²), down twice as fast.
 * @param {number} cur speed now (m/s, as measured last step)
 * @param {number} want @param {number} dt @param {number} accel
 */
export function easeSpeed(cur, want, dt, accel) {
  return want > cur ? Math.min(want, cur + accel * dt) : Math.max(want, cur - accel * 2 * dt);
}

/**
 * Share of its speed a body puts into a heading `err` radians off the way it faces: all of it
 * straight ahead, a fifth side-on, none past about 105° (it turns on the spot first).
 * @param {number} err
 */
export function alignScale(err) {
  return Math.max(0, Math.min(1, (Math.cos(err) + 0.25) / 1.25));
}

/**
 * Round a corner: when the waypoint being walked to is within `cut` metres and the one after it
 * can already be reached in a straight line, skip ahead to it.
 * @param {{ pos: { x: number, z: number }, waypoints: Float32Array, wpIndex: number, wpCount: number }} b
 * @param {{ clearPath: (ax: number, az: number, bx: number, bz: number, r: number) => boolean }} grid
 * @param {number} cut @param {number} radius
 * @returns {boolean} skipped
 */
export function cutCorner(b, grid, cut, radius) {
  const i = b.wpIndex;
  if (i + 1 >= b.wpCount) return false;
  const w = b.waypoints;
  if (Math.hypot(w[i * 2] - b.pos.x, w[i * 2 + 1] - b.pos.z) > cut) return false;
  if (!grid.clearPath(b.pos.x, b.pos.z, w[i * 2 + 2], w[i * 2 + 3], radius)) return false;
  b.wpIndex++;
  return true;
}

/**
 * Where someone running from sight is likely to be `ahead` seconds on: along the way they were
 * going, but no further than the open floor in front of them.
 * @param {number} x @param {number} z last seen
 * @param {number} vx @param {number} vz their velocity then (m/s)
 * @param {number} ahead seconds
 * @param {(x: number, z: number, dx: number, dz: number, max: number) => number} raycast
 * @returns {{ x: number, z: number }}
 */
export function predictFlight(x, z, vx, vz, ahead, raycast) {
  const v = Math.hypot(vx, vz);
  if (v < 0.5) return { x, z };
  const dx = vx / v;
  const dz = vz / v;
  const d = Math.max(0, Math.min(v * ahead, raycast(x, z, dx, dz, v * ahead) - 0.6));
  return { x: x + dx * d, z: z + dz * d };
}
