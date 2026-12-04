import { describe, expect, it } from 'vitest';
import { Pathfinder } from '../src/entity/Pathfinding.js';
import { makeWorld, floodFill } from './helpers.js';

/**
 * Tiny grid from ASCII: '#' solid tile (all its edges blocked), anything else open.
 * Walls here are tiles, which is enough to exercise A*; the real grid uses edge walls.
 */
function asciiGrid(rows) {
  const H = rows.length;
  const W = rows[0].length;
  const solid = (x, z) => x < 0 || z < 0 || x >= W || z >= H || rows[z][x] === '#';
  const DX = [0, 1, 0, -1];
  const DZ = [-1, 0, 1, 0];
  const grid = {
    canStep: (x, z, d) => !solid(x, z) && !solid(x + DX[d], z + DZ[d]),
    canStepDiagonal: (x, z, dx, dz) => !solid(x, z) && !solid(x + dx, z) && !solid(x, z + dz) && !solid(x + dx, z + dz),
  };
  const find = (ch) => {
    for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) if (rows[z][x] === ch) return [x, z];
    return null;
  };
  return { grid, find, W, H, solid };
}

/** Reference Dijkstra (no heap, O(n²)) for cost comparison. */
function dijkstra(g, W, H, s, t) {
  const dist = new Map();
  const key = (x, z) => x * 1000 + z;
  const open = new Map([[key(s[0], s[1]), 0]]);
  const done = new Set();
  const moves = [[0, -1, 1], [1, 0, 1], [0, 1, 1], [-1, 0, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (open.size) {
    let bk = null;
    let bv = Infinity;
    for (const [k, v] of open) if (v < bv) { bv = v; bk = k; }
    open.delete(bk);
    done.add(bk);
    dist.set(bk, bv);
    const x = Math.floor(bk / 1000);
    const z = bk % 1000;
    if (x === t[0] && z === t[1]) return bv;
    for (let m = 0; m < 8; m++) {
      const [dx, dz, c] = moves[m];
      const ok = m < 4 ? g.grid.canStep(x, z, m) : g.grid.canStepDiagonal(x, z, dx, dz);
      if (!ok) continue;
      const nk = key(x + dx, z + dz);
      if (done.has(nk)) continue;
      const nv = bv + c;
      if (!open.has(nk) || open.get(nk) > nv) open.set(nk, nv);
    }
  }
  return Infinity;
}

describe('pathfinding', () => {
  it('finds a straight path in open space', () => {
    const g = asciiGrid(['..........', '..........', 'S........G', '..........']);
    const pf = new Pathfinder(g.grid, { windowTiles: 64 });
    const [sx, sz] = g.find('S');
    const [gx, gz] = g.find('G');
    const p = pf.findPath(sx, sz, gx, gz);
    expect(p).not.toBeNull();
    expect(p.length).toBe(10);
    expect(pf.cost(p)).toBeCloseTo(9, 5);
  });

  it('finds the shortest path around obstacles', () => {
    const g = asciiGrid([
      '....................',
      '.S..#.......#.......',
      '....#..###..#..###..',
      '....#....#..#....#..',
      '....####.#..####.#..',
      '.........#.......#.G',
      '..######.#######.#..',
      '.........#.......#..',
      '....................',
    ]);
    const pf = new Pathfinder(g.grid, { windowTiles: 64 });
    const s = g.find('S');
    const t = g.find('G');
    const p = pf.findPath(s[0], s[1], t[0], t[1]);
    expect(p).not.toBeNull();
    expect(p.tx[0]).toBe(s[0]);
    expect(p.tz[p.length - 1]).toBe(t[1]);
    expect(pf.cost(p)).toBeCloseTo(dijkstra(g, g.W, g.H, s, t), 5);
    // Every step is legal.
    for (let i = 1; i < p.length; i++) {
      const dx = p.tx[i] - p.tx[i - 1];
      const dz = p.tz[i] - p.tz[i - 1];
      expect(Math.abs(dx) <= 1 && Math.abs(dz) <= 1).toBe(true);
      expect(g.solid(p.tx[i], p.tz[i])).toBe(false);
    }
  });

  it('matches Dijkstra on random mazes', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let trial = 0; trial < 25; trial++) {
      const rows = [];
      for (let z = 0; z < 24; z++) {
        let r = '';
        for (let x = 0; x < 24; x++) r += rnd() < 0.28 ? '#' : '.';
        rows.push(r);
      }
      rows[1] = 'S' + rows[1].slice(1);
      rows[22] = rows[22].slice(0, 23) + 'G';
      const g = asciiGrid(rows);
      const pf = new Pathfinder(g.grid, { windowTiles: 64 });
      const p = pf.findPath(0, 1, 23, 22);
      const ref = dijkstra(g, 24, 24, [0, 1], [23, 22]);
      if (ref === Infinity) expect(p).toBeNull();
      else expect(pf.cost(p)).toBeCloseTo(ref, 5);
    }
  });

  it('returns null when the goal is unreachable', () => {
    const g = asciiGrid([
      '..........',
      '.S....###.',
      '......#G#.',
      '......###.',
      '..........',
    ]);
    const pf = new Pathfinder(g.grid, { windowTiles: 64 });
    const s = g.find('S');
    const t = g.find('G');
    expect(pf.findPath(s[0], s[1], t[0], t[1])).toBeNull();
    // …but can still approach it when asked to.
    const near = pf.findPath(s[0], s[1], t[0], t[1], true);
    expect(near).not.toBeNull();
    const last = [near.tx[near.length - 1], near.tz[near.length - 1]];
    expect(Math.abs(last[0] - t[0]) + Math.abs(last[1] - t[1])).toBeLessThanOrEqual(2);
  });

  it('never cuts corners past a blocked tile diagonally', () => {
    const g = asciiGrid(['S#', '.G']);
    const pf = new Pathfinder(g.grid, { windowTiles: 16 });
    const p = pf.findPath(0, 0, 1, 1);
    expect(p).not.toBeNull();
    expect(p.length).toBe(3);
  });

  it('paths across real generated chunks agree with a flood fill', () => {
    const w = makeWorld(123);
    w.block(6, 6, 4);
    const pf = new Pathfinder(w.grid);
    const bounds = { x0: 96, z0: 96, x1: 160, z1: 160 };
    const seen = floodFill(w.grid, 128, 128, bounds);
    let checked = 0;
    let reachable = 0;
    for (let i = 0; i < 200 && checked < 60; i++) {
      const gx = 100 + ((i * 37) % 56);
      const gz = 100 + ((i * 53) % 56);
      const p = pf.findPath(128, 128, gx, gz);
      expect(p !== null).toBe(seen.has(gx * 1e6 + gz));
      checked++;
      if (p) reachable++;
    }
    expect(reachable).toBeGreaterThan(10);
  });
});
