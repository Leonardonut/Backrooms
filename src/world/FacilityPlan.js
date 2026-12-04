import { mulberry32 } from '../core/rng.js';

/**
 * The Async Foundation's building, on the real-world side of the base's door: a lobby whose
 * glass doors open onto the street, two long corridors and a spine between them down to the
 * door into the Backrooms, and rooms off them (labs, offices, the control room, storage, the
 * archive, a break room, the medical room). Laid out once from the seed, in tiles relative to the building's
 * north-west corner (z grows south, toward the base).
 *
 *   z 0..7    north band: rooms either side of the lobby
 *   z 8..9    corridor A, the whole width
 *   z 10..18  middle band: rooms either side of the spine
 *   z 19..20  corridor B, the whole width
 *   z 21..29  south band: rooms either side of the spine, which ends at the door to the base
 */

/** Room kinds. */
export const ROOM = Object.freeze({
  LOBBY: 'lobby',
  CORRIDOR: 'corridor',
  LAB: 'lab',
  OFFICE: 'office',
  CONTROL: 'control',
  STORAGE: 'storage',
  BREAK: 'break',
  ARCHIVE: 'archive',
  MEDICAL: 'medical',
});

/** Ceiling height (m) by kind. */
export const ROOM_CEILING = Object.freeze({
  lobby: 6.2, corridor: 3.4, lab: 3.3, office: 3.1, control: 3.6, storage: 4.2, break: 3.1, archive: 3.2, medical: 3.2,
});

/**
 * @typedef {{ id: number, kind: string, x0: number, z0: number, x1: number, z1: number, ceiling: number }} FacilityRoom
 *   x1/z1 exclusive, building-local tiles
 * @typedef {{ a: number, b: number, edges: Array<{ x: number, z: number, side: number }> }} FacilityDoor
 *   between rooms a and b: the side `side` (0 N 1 E 2 S 3 W) of a's tile (x, z)
 * @typedef {{ w: number, h: number, rooms: FacilityRoom[], doors: FacilityDoor[], spineS: number }} Facility
 */

const BANDS = { north: [0, 8], a: [8, 10], middle: [10, 19], b: [19, 21], south: [21, 30] };
/** The building's size (tiles). */
export const FACILITY_SIZE = Object.freeze([64, 30]);

/**
 * @param {number} seed
 * @param {number} doorX building-local column of the door down to the base (in the south wall)
 * @returns {Facility}
 */
export function facilityPlan(seed, doorX) {
  const [W, H] = FACILITY_SIZE;
  const rng = mulberry32((seed ^ 0x3fac17) >>> 0);
  const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));
  /** @type {FacilityRoom[]} */
  const rooms = [];
  /** @type {FacilityDoor[]} */
  const doors = [];
  const add = (kind, x0, z0, x1, z1) => {
    const r = { id: rooms.length, kind, x0, z0, x1, z1, ceiling: ROOM_CEILING[kind] };
    rooms.push(r);
    return r;
  };
  const door = (a, b, edges) => doors.push({ a: a.id, b: b.id, edges });
  // The spine: two tiles wide, the base's door under its east lane.
  const sx0 = Math.max(2, Math.min(W - 4, doorX - 1));
  const sx1 = sx0 + 2;
  // Lobby: 16 wide, centred on the spine, the whole north band deep.
  const lx0 = Math.max(0, Math.min(W - 16, sx0 - 7));
  const lx1 = lx0 + 16;
  const lobby = add(ROOM.LOBBY, lx0, BANDS.north[0], lx1, BANDS.north[1]);
  const corA = add(ROOM.CORRIDOR, 0, BANDS.a[0], W, BANDS.a[1]);
  const spineN = add(ROOM.CORRIDOR, sx0, BANDS.middle[0], sx1, BANDS.middle[1]);
  const corB = add(ROOM.CORRIDOR, 0, BANDS.b[0], W, BANDS.b[1]);
  const spineS = add(ROOM.CORRIDOR, sx0, BANDS.south[0], sx1, BANDS.south[1]);
  // The lobby opens onto corridor A along four tiles; the spine runs between the corridors.
  const run = (a, b, xs, z, side) => door(a, b, xs.map((x) => ({ x, z, side })));
  const mid = (lx0 + lx1) >> 1;
  run(lobby, corA, [mid - 2, mid - 1, mid, mid + 1], BANDS.north[1] - 1, 2);
  run(corA, spineN, [sx0, sx0 + 1], BANDS.a[1] - 1, 2);
  run(spineN, corB, [sx0, sx0 + 1], BANDS.middle[1] - 1, 2);
  run(corB, spineS, [sx0, sx0 + 1], BANDS.b[1] - 1, 2);
  // What the rooms are: every building has labs, the control room, offices, storage, the archive,
  // a break room and a medical room, in a different arrangement.
  const kinds = [ROOM.LAB, ROOM.LAB, ROOM.LAB, ROOM.CONTROL, ROOM.OFFICE, ROOM.OFFICE, ROOM.OFFICE, ROOM.STORAGE, ROOM.STORAGE, ROOM.ARCHIVE, ROOM.BREAK, ROOM.MEDICAL];
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  // The control room belongs by the spine (it watches the door); swap it into place.
  let k = 0;
  const next = () => kinds[k++ % kinds.length];
  /** Split [x0, x1) of a band into two rooms at a random point; returns them. */
  const split = (x0, x1, z0, z1) => {
    const s = ri(x0 + Math.floor((x1 - x0) * 0.38), x0 + Math.ceil((x1 - x0) * 0.62));
    return [add(next(), x0, z0, s, z1), add(next(), s, z0, x1, z1)];
  };
  const bands = [
    // [x0, x1, band, corridors it opens onto (with the side), next to the spine on (side) ]
    ...split(0, lx0, ...BANDS.north).map((r) => ({ r, north: null, south: corA, spine: -1 })),
    ...split(lx1, W, ...BANDS.north).map((r) => ({ r, north: null, south: corA, spine: -1 })),
    ...split(0, sx0, ...BANDS.middle).map((r, i) => ({ r, north: corA, south: corB, spine: i === 1 ? 1 : -1, s: spineN })),
    ...split(sx1, W, ...BANDS.middle).map((r, i) => ({ r, north: corA, south: corB, spine: i === 0 ? 3 : -1, s: spineN })),
    ...split(0, sx0, ...BANDS.south).map((r, i) => ({ r, north: corB, south: null, spine: i === 1 ? 1 : -1, s: spineS })),
    ...split(sx1, W, ...BANDS.south).map((r, i) => ({ r, north: corB, south: null, spine: i === 0 ? 3 : -1, s: spineS })),
  ];
  // A control room not beside the spine trades places with one that is.
  const ctl = bands.find((b) => b.r.kind === ROOM.CONTROL);
  const bySpine = bands.find((b) => b.spine >= 0 && b.r.kind !== ROOM.CONTROL);
  if (ctl && ctl.spine < 0 && bySpine) [ctl.r.kind, bySpine.r.kind] = [bySpine.r.kind, ctl.r.kind];
  for (const b of bands) b.r.ceiling = ROOM_CEILING[b.r.kind];
  /** A door somewhere along one side of a room (not in its corners). */
  const along = (r, side) => {
    const horiz = side === 0 || side === 2;
    const lo = horiz ? r.x0 : r.z0;
    const hi = horiz ? r.x1 : r.z1;
    const p = ri(lo + 1, Math.max(lo + 1, hi - 2));
    return horiz ? { x: p, z: side === 0 ? r.z0 : r.z1 - 1, side } : { x: side === 3 ? r.x0 : r.x1 - 1, z: p, side };
  };
  for (const b of bands) {
    const opens = [];
    if (b.north) opens.push([b.north, 0]);
    if (b.south) opens.push([b.south, 2]);
    // Always one door onto a corridor; often a second onto the other, or the spine.
    const first = opens[Math.floor(rng() * opens.length)];
    door(b.r, first[0], [along(b.r, first[1])]);
    for (const o of opens) if (o !== first && rng() < 0.55) door(b.r, o[0], [along(b.r, o[1])]);
    if (b.spine >= 0 && (b.r.kind === ROOM.CONTROL || rng() < 0.4)) {
      const e = along(b.r, b.spine);
      // Only where the spine is beside it.
      if (e.z >= b.s.z0 && e.z < b.s.z1) door(b.r, b.s, [e]);
    }
  }
  // Rooms side by side in a band sometimes share a door.
  for (let i = 0; i + 1 < bands.length; i += 2) {
    const A = bands[i].r;
    const B = bands[i + 1].r;
    if (A.x1 !== B.x0 || rng() > 0.5) continue;
    const z = ri(A.z0 + 1, A.z1 - 2);
    door(A, B, [{ x: A.x1 - 1, z, side: 1 }]);
  }
  return { w: W, h: H, rooms, doors, spineS: spineS.id };
}

/**
 * Which room owns building-local tile (x, z), or null.
 * @param {Facility} f @param {number} x @param {number} z
 * @returns {FacilityRoom | null}
 */
export function facilityRoomAt(f, x, z) {
  for (const r of f.rooms) if (x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1) return r;
  return null;
}
