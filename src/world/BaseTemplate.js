import { CONFIG } from '../config.js';
import { FURN } from './ChunkData.js';

/**
 * The Async Foundation base, laid out once relative to its own corner (tile x across, z down
 * from the north wall, where the door to the real world is). Furniture placement and the crew's
 * work stations both come from here, so everyone stands where their work is.
 *
 * Pieces: `side` is the wall a piece stands against (0 N, 1 E, 2 S, 3 W), or −1 free-standing;
 * `stack` more of the same piled on top. Stations: where someone works and which way they face
 * (yaw), and for carrying, the two ends of the route.
 */

/** Yaw that faces toward wall side s (0 N, 1 E, 2 S, 3 W). */
const FACE = [0, -Math.PI / 2, Math.PI, Math.PI / 2];

/**
 * @typedef {{ type: number, x: number, z: number, side: number, dy?: number, stack?: number, yaw?: number }} BasePiece
 * @typedef {{
 *   job: 'type'|'point'|'reach'|'repair'|'sit'|'watch'|'carry'|'radio'|'rounds',
 *   x: number, z: number, yaw: number,
 *   to?: { x: number, z: number, yaw: number },
 *   route?: Array<{ x: number, z: number, yaw: number }>,
 *   at?: number,
 * }} BaseStation  tile coordinates relative to the base corner (fractional = within the tile);
 *   `at` is the piece they work at (they move with it if it had to move along its wall)
 */

/** Where a wall piece tries to go, in order: its own tile, then along the wall either way. */
export const WALL_SLIDE = [0, 1, -1, 2, -2, 3, -3];

/**
 * The tile a wall piece ends up on: the first along its wall (in WALL_SLIDE order) that is in
 * the base with a solid wall on that side (a doorway may be where the plan put it).
 * @param {{ x: number, z: number, side: number }} p
 * @param {(bx: number, bz: number, side: number) => boolean} solid  base-local tile, wall side
 * @returns {number | null} the offset along the wall, or null
 */
export function wallSlide(p, solid) {
  const alongZ = p.side === 1 || p.side === 3;
  for (const off of WALL_SLIDE) {
    if (solid(p.x + (alongZ ? 0 : off), p.z + (alongZ ? off : 0), p.side)) return off;
  }
  return null;
}

/**
 * @param {{ size?: number[], doorAt?: number }} [cfg]
 * @returns {{ pieces: BasePiece[], stations: BaseStation[] }}
 */
export function baseTemplate(cfg = CONFIG.base) {
  const [W, H] = cfg.size;
  const door = cfg.doorAt;
  /** @type {BasePiece[]} */
  const pieces = [
    // The name over the door to the real world, work lights on it.
    { type: FURN.ASYNC_SIGN, x: door, z: 0, side: 0, dy: 2.55 },
    { type: FURN.FLOODLIGHT, x: door - 3, z: 2, side: -1, yaw: FACE[0] + 0.5 },
    { type: FURN.FLOODLIGHT, x: door + 3, z: 2, side: -1, yaw: FACE[0] - 0.5 },
    // Lockers west of the door, the generator and its fuel east of it.
    { type: FURN.LOCKERS, x: 2, z: 0, side: 0 },
    { type: FURN.LOCKERS, x: 3, z: 0, side: 0 },
    { type: FURN.LOCKERS, x: 4, z: 0, side: 0 },
    { type: FURN.GENERATOR, x: W - 4, z: 0, side: 0 },
    { type: FURN.BARREL, x: W - 1, z: 1, side: 1 },
    { type: FURN.BARREL, x: W - 1, z: 2, side: 1 },
    { type: FURN.CABLE, x: W - 5, z: 2, side: -1, yaw: 0.4 },
    // Consoles along the west wall.
    { type: FURN.CONSOLE, x: 0, z: 4, side: 3 },
    { type: FURN.CONSOLE, x: 0, z: 7, side: 3 },
    { type: FURN.CONSOLE, x: 0, z: 10, side: 3 },
    // The map board and supply shelves on the east wall.
    { type: FURN.MAP_BOARD, x: W - 1, z: 5, side: 1 },
    { type: FURN.SHELF, x: W - 1, z: 8, side: 1 },
    { type: FURN.SHELF, x: W - 1, z: 9, side: 1 },
    { type: FURN.SHELF, x: W - 1, z: 10, side: 1 },
    { type: FURN.BOXES, x: W - 1, z: 11, side: 1 },
    // A table in the middle with the paperwork, and the radio.
    { type: FURN.TABLE, x: (W >> 1) - 4, z: (H >> 1) + 1, side: -1, yaw: 0 },
    { type: FURN.PAPERS, x: (W >> 1) - 4, z: (H >> 1) + 1, side: -1, yaw: 0.3, dy: 0.74 },
    // Supply crates at both ends of the carry route (a row in from the south wall's ways in).
    { type: FURN.CRATE, x: W - 6, z: H - 5, side: -1, yaw: 0, stack: 1 },
    { type: FURN.CRATE, x: 7, z: H - 5, side: -1, yaw: 0.1, stack: 1 },
    // Somewhere to sleep, and a crate to sit on.
    { type: FURN.COT, x: 0, z: H - 4, side: 3 },
    { type: FURN.COT, x: 0, z: H - 3, side: 3 },
    { type: FURN.CRATE, x: 2, z: H - 2, side: -1, yaw: 0.3 },
    { type: FURN.FLOODLIGHT, x: 1, z: 1, side: -1, yaw: FACE[2] + 0.7 },
    // Electrical cabinets either side of the door, the logo on the wall, a desk in the corner.
    { type: FURN.ELEC_CABINET, x: door - 5, z: 0, side: 0 },
    { type: FURN.ELEC_CABINET, x: door - 4, z: 0, side: 0 },
    { type: FURN.ELEC_CABINET, x: door + 4, z: 0, side: 0 },
    { type: FURN.LOGO_PANEL, x: 0, z: 1, side: 3, dy: 1.25 },
    { type: FURN.DESK, x: W - 3, z: H - 1, side: 2 },
  ];
  /** @type {BaseStation[]} */
  const stations = [
    { job: 'watch', x: door - 1.2, z: 1.5, yaw: FACE[0] + 0.35 },
    { job: 'type', x: 1.3, z: 4.5, yaw: FACE[3], at: 10 },
    { job: 'type', x: 1.3, z: 10.5, yaw: FACE[3], at: 12 },
    { job: 'radio', x: 1.4, z: 7.5, yaw: FACE[3], at: 11 },
    { job: 'point', x: W - 1.6, z: 5.5, yaw: FACE[1], at: 13 },
    { job: 'reach', x: W - 1.5, z: 9.5, yaw: FACE[1], at: 15 },
    { job: 'repair', x: W - 3.5, z: 1.7, yaw: FACE[0], at: 6 },
    { job: 'sit', x: 2.5, z: H - 2.05, yaw: FACE[0] },
    { job: 'carry', x: W - 5.5, z: H - 5.6, yaw: FACE[2], to: { x: 7.5, z: H - 5.6, yaw: FACE[2] } },
    // Someone doing the rounds with a clipboard: the generator, the consoles, the map, the stores, the door.
    { job: 'rounds', x: door + 1.5, z: 3.2, yaw: FACE[0], route: [
      { x: W - 5.5, z: 2.5, yaw: FACE[0] },
      { x: 2.4, z: 6.0, yaw: FACE[3] },
      { x: W - 2.7, z: 6.6, yaw: FACE[1] },
      { x: W - 7.5, z: H - 4.2, yaw: FACE[1] },
      { x: door + 1.5, z: 3.2, yaw: FACE[0] },
    ] },
  ];
  return { pieces, stations };
}
