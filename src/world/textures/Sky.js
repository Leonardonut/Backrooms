import * as THREE from 'three';
import { mulberry32 } from '../../core/rng.js';

/** Panorama strip size: 360° across, elevation −30°..+90° down. */
const W = 2048;
const H = 512;
/** Number of strips (dreamscape variants: meadow, suburbs, hills; then the real world). */
export const SKY_VARIANTS = 4;

/** Pixel row of an elevation (degrees) within a strip. */
function row(e) {
  return ((90 - e) / 120) * H;
}

/**
 * Draw something that may cross the 0°/360° seam: once where it is and once a panorama-width
 * either side, so the strip wraps seamlessly.
 * @param {(dx: number) => void} fn
 */
function wrap(fn) {
  fn(0);
  fn(-W);
  fn(W);
}

/** Vertical gradient between colour stops given as [elevation, css colour]. */
function skyGradient(ctx, y0, stops) {
  const g = ctx.createLinearGradient(0, y0, 0, y0 + H);
  for (const [e, c] of stops) g.addColorStop(Math.min(1, Math.max(0, row(e) / H)), c);
  ctx.fillStyle = g;
  ctx.fillRect(0, y0, W, H);
}

/** A cumulus: overlapping soft puffs, flat underneath, shaded on the bottom. */
function cumulus(ctx, rng, cx, cy, w, h, lit, shade, alpha = 1) {
  const puffs = 18 + Math.floor(rng() * 16);
  for (let i = 0; i < puffs; i++) {
    const t = rng();
    const x = cx + (t - 0.5) * w;
    // Taller in the middle, flat along the base.
    const top = h * (0.35 + 0.65 * Math.sin(t * Math.PI)) * (0.6 + rng() * 0.4);
    const r = top * (0.55 + rng() * 0.35);
    const y = cy - top + r;
    wrap((dx) => {
      // Underside shade first, a little lower; the lit puff over it.
      const s = ctx.createRadialGradient(x + dx, y + r * 0.3, 0, x + dx, y + r * 0.3, r);
      s.addColorStop(0, shade);
      s.addColorStop(1, withAlpha(shade, 0));
      ctx.globalAlpha = alpha * 0.5;
      ctx.fillStyle = s;
      ctx.fillRect(x + dx - r, y - r * 0.7, r * 2, r * 2);
      const g = ctx.createRadialGradient(x + dx - r * 0.2, y - r * 0.25, 0, x + dx, y, r);
      g.addColorStop(0, lit);
      g.addColorStop(0.45, lit);
      g.addColorStop(0.75, withAlpha(lit, 0.45));
      g.addColorStop(1, withAlpha(lit, 0));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y - r, r * 2, r * 2);
    });
  }
  ctx.globalAlpha = 1;
}

/** A CSS colour (hex or rgb/rgba) with its alpha replaced. */
function withAlpha(c, a) {
  if (c[0] === '#') {
    const v = parseInt(c.slice(1), 16);
    return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
  }
  const m = c.match(/[\d.]+/g) || ['0', '0', '0'];
  return `rgba(${m[0]},${m[1]},${m[2]},${a})`;
}

/** A long thin cloud streak. */
function streak(ctx, rng, cx, cy, w, h, color, alpha) {
  for (let i = 0; i < 14; i++) {
    const x = cx + (rng() - 0.5) * w;
    const y = cy + (rng() - 0.5) * h * 0.6;
    const rx = w * (0.12 + rng() * 0.2);
    const ry = h * (0.3 + rng() * 0.4);
    wrap((dx) => {
      ctx.save();
      ctx.translate(x + dx, y);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }
  ctx.globalAlpha = 1;
}

/** A soap bubble: thin rainbow rim, a window highlight. */
function bubble(ctx, x, y, r) {
  wrap((dx) => {
    const g = ctx.createRadialGradient(x + dx, y, r * 0.7, x + dx, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.02)');
    g.addColorStop(0.55, 'rgba(180,220,255,0.18)');
    g.addColorStop(0.8, 'rgba(255,170,230,0.35)');
    g.addColorStop(0.93, 'rgba(170,255,210,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x + dx, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(x + dx - r * 0.35, y - r * 0.4, r * 0.18, r * 0.1, -0.6, 0, Math.PI * 2);
    ctx.fill();
  });
}

/** Sunny meadow: blue sky, big clouds, a hazy city on the horizon, bubbles drifting up. */
function meadow(ctx, y0) {
  const rng = mulberry32(0x5e11);
  skyGradient(ctx, y0, [[90, '#2f6fcf'], [45, '#5b98e2'], [12, '#a8cdf0'], [0.5, '#e4eff7'], [0, '#d9e8ef'], [-4, '#a9c9a8'], [-30, '#4f8a3c']]);
  // Sun glow.
  const sx = W * 0.3;
  const sy = y0 + row(38);
  const sg = ctx.createRadialGradient(sx, sy, 4, sx, sy, 260);
  sg.addColorStop(0, 'rgba(255,255,240,1)');
  sg.addColorStop(0.08, 'rgba(255,250,225,0.9)');
  sg.addColorStop(0.3, 'rgba(255,245,220,0.25)');
  sg.addColorStop(1, 'rgba(255,245,220,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(sx - 260, sy - 260, 520, 520);
  for (let i = 0; i < 16; i++) {
    const e = 4 + rng() * 30;
    const s = 1 - e / 45;
    cumulus(ctx, rng, rng() * W, y0 + row(e), (180 + rng() * 260) * s + 60, (60 + rng() * 90) * s + 20, '#ffffff', '#c7d4e4', 0.95);
  }
  // City skyline: towers of every height, washed out by distance.
  const base = y0 + row(0);
  let x = 0;
  while (x < W) {
    const w = 8 + rng() * 26;
    const tall = rng() < 0.12 ? 8 + rng() * 10 : 1 + rng() * 5;
    const top = y0 + row(tall);
    const shade = 150 + Math.floor(rng() * 30);
    ctx.fillStyle = `rgb(${shade - 20},${shade},${shade + 30})`;
    ctx.fillRect(x, top, w, base - top + 2);
    ctx.fillStyle = 'rgba(235,242,250,0.35)';
    for (let wy = top + 3; wy < base - 2; wy += 4) for (let wx = x + 2; wx < x + w - 2; wx += 4) if (rng() < 0.5) ctx.fillRect(wx, wy, 2, 2);
    x += w + (rng() < 0.2 ? rng() * 40 : 0);
  }
  // Haze over the skyline's foot.
  const hz = ctx.createLinearGradient(0, base - 30, 0, base + 16);
  hz.addColorStop(0, 'rgba(228,238,246,0)');
  hz.addColorStop(0.7, 'rgba(228,238,246,0.75)');
  hz.addColorStop(1, 'rgba(200,222,200,0.6)');
  ctx.fillStyle = hz;
  ctx.fillRect(0, base - 30, W, 46);
  for (let i = 0; i < 46; i++) bubble(ctx, rng() * W, y0 + row(2 + rng() * 40), 3 + rng() * rng() * 22);
}

/** Endless suburbs: warm late-afternoon sky over rows of the same house, all the way out. */
function suburbs(ctx, y0) {
  const rng = mulberry32(0x5b0b);
  skyGradient(ctx, y0, [[90, '#3f78c8'], [40, '#6f9fd8'], [10, '#c9d3dc'], [1, '#f2dcc0'], [0, '#e8d6bd'], [-3, '#8fa870'], [-30, '#4c7a38']]);
  for (let i = 0; i < 9; i++) streak(ctx, rng, rng() * W, y0 + row(4 + rng() * 14), 260 + rng() * 300, 26, 'rgba(255,214,200,0.9)', 0.35);
  for (let i = 0; i < 7; i++) cumulus(ctx, rng, rng() * W, y0 + row(6 + rng() * 18), 160 + rng() * 160, 50 + rng() * 50, '#fff6ee', '#d8c4c4', 0.85);
  // Rows of houses from the horizon toward the viewer: each row lower, bigger, sharper.
  const horizon = y0 + row(0);
  for (let r = 0; r < 14; r++) {
    const depth = r / 13;
    const y = horizon + 1 + depth * depth * 150;
    const size = 2 + depth * depth * 34;
    const haze = 1 - depth;
    let x = rng() * size * 3;
    while (x < W + size * 3) {
      const w = size * (1.6 + rng() * 0.3);
      const hWall = size * 0.9;
      const mix = (a, b) => Math.round(a + (b - a) * haze * 0.75);
      // Tree between some houses.
      if (rng() < 0.35) {
        ctx.fillStyle = `rgb(${mix(40, 200)},${mix(80, 214)},${mix(36, 200)})`;
        ctx.beginPath();
        ctx.arc(x - size * 0.5, y - size * 0.9, size * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = `rgb(${mix(226, 222)},${mix(214, 216)},${mix(190, 208)})`;
      ctx.fillRect(x, y - hWall, w, hWall);
      ctx.fillStyle = `rgb(${mix(150, 214)},${mix(52, 190)},${mix(40, 186)})`;
      ctx.beginPath();
      ctx.moveTo(x - size * 0.15, y - hWall);
      ctx.lineTo(x + w / 2, y - hWall - size * 0.75);
      ctx.lineTo(x + w + size * 0.15, y - hWall);
      ctx.fill();
      if (size > 8) {
        ctx.fillStyle = `rgba(40,50,70,${0.8 - haze * 0.5})`;
        ctx.fillRect(x + w * 0.15, y - hWall * 0.7, w * 0.18, hWall * 0.3);
        ctx.fillRect(x + w * 0.62, y - hWall * 0.7, w * 0.18, hWall * 0.3);
        ctx.fillStyle = `rgba(90,60,40,${0.9 - haze * 0.5})`;
        ctx.fillRect(x + w * 0.42, y - hWall * 0.55, w * 0.14, hWall * 0.55);
      }
      x += w + size * (0.8 + rng() * 1.4);
    }
  }
  // Telephone poles and sagging wires along one street.
  ctx.strokeStyle = 'rgba(40,40,46,0.8)';
  ctx.lineWidth = 1;
  let prev = null;
  for (let i = 0; i <= 12; i++) {
    const px = (i / 12) * W;
    const top = horizon - 42;
    ctx.fillStyle = 'rgba(46,40,36,0.9)';
    ctx.fillRect(px - 1.5, top, 3, 70);
    ctx.fillRect(px - 9, top + 4, 18, 2);
    if (prev !== null) {
      for (const o of [-8, 8]) {
        ctx.beginPath();
        ctx.moveTo(prev + o, top + 4);
        ctx.quadraticCurveTo((prev + px) / 2 + o, top + 22, px + o, top + 4);
        ctx.stroke();
      }
    }
    prev = px;
  }
}

/** Deep blue hills under pink-lit clouds; one small figure on a far crest. */
function hills(ctx, y0) {
  const rng = mulberry32(0x4111);
  skyGradient(ctx, y0, [[90, '#050a2e'], [50, '#0f1c62'], [18, '#2b3fa4'], [3, '#5a6cc8'], [0, '#6a73c4'], [-2, '#1a2468'], [-30, '#070c30']]);
  for (let i = 0; i < 380; i++) {
    const x = rng() * W;
    const y = y0 + row(20 + rng() * 55);
    const a = 0.3 + rng() * 0.6;
    ctx.fillStyle = `rgba(230,235,255,${a})`;
    ctx.fillRect(x, y, rng() < 0.1 ? 2 : 1, rng() < 0.1 ? 2 : 1);
  }
  // A pale moon with a wide halo.
  const mx = W * 0.72;
  const my = y0 + row(28);
  const mg = ctx.createRadialGradient(mx, my, 6, mx, my, 150);
  mg.addColorStop(0, 'rgba(240,240,255,1)');
  mg.addColorStop(0.1, 'rgba(220,225,255,0.85)');
  mg.addColorStop(0.35, 'rgba(160,170,240,0.18)');
  mg.addColorStop(1, 'rgba(120,130,220,0)');
  ctx.fillStyle = mg;
  ctx.fillRect(mx - 150, my - 150, 300, 300);
  for (let i = 0; i < 12; i++) streak(ctx, rng, rng() * W, y0 + row(5 + rng() * 22), 220 + rng() * 360, 30, 'rgba(236,150,214,0.9)', 0.3);
  for (let i = 0; i < 6; i++) cumulus(ctx, rng, rng() * W, y0 + row(4 + rng() * 10), 140 + rng() * 140, 40 + rng() * 40, 'rgba(220,150,210,0.8)', 'rgba(70,60,150,0.6)', 0.55);
  // Rolling hill silhouettes: far (pale) to near (dark).
  const layers = [['#3a4cb0', 6, 0.004], ['#26358c', 3.8, 0.007], ['#172268', 1.8, 0.011], ['#0c1448', -1, 0.016]];
  let crest = null;
  for (let l = 0; l < layers.length; l++) {
    const [col, height, freq] = /** @type {[string, number, number]} */ (layers[l]);
    const ph = rng() * 100;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, y0 + H);
    for (let x = 0; x <= W; x += 4) {
      // Periodic in x so the strip wraps: whole numbers of cycles across W.
      const a = (x / W) * Math.PI * 2;
      const e = height + Math.sin(a * Math.round(freq * W / 6.283) + ph) * 1.6 + Math.sin(a * Math.round(freq * W / 2.5) + ph * 2) * 0.7;
      const y = y0 + row(e);
      ctx.lineTo(x, y);
      if (l === 1 && x === Math.round(W * 0.46 / 4) * 4) crest = y;
    }
    ctx.lineTo(W, y0 + H);
    ctx.fill();
  }
  // The figure, standing on the second ridge, facing you.
  if (crest !== null) {
    const fx = Math.round(W * 0.46 / 4) * 4;
    ctx.fillStyle = '#05081e';
    ctx.fillRect(fx - 1, crest - 9, 3, 9);
    ctx.beginPath();
    ctx.arc(fx + 0.5, crest - 10.5, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * The real world: an ordinary afternoon. Clear blue overhead, a warm sun, fair-weather clouds,
 * and at the horizon trees and rooftops going soft with distance, telephone poles, a water tower.
 */
function realWorld(ctx, y0) {
  const rng = mulberry32(0x7ea1);
  skyGradient(ctx, y0, [[90, '#2f6fc4'], [55, '#4a8ad6'], [25, '#7eaee2'], [8, '#b9d3ec'], [1, '#dde8f0'], [0, '#d6e0e4'], [-2, '#9aa98a'], [-30, '#5d7042']]);
  // The sun, high in the south-west, with a wide warm glow.
  const sx = W * 0.62;
  const sy = y0 + row(38);
  wrap((dx) => {
    const g = ctx.createRadialGradient(sx + dx, sy, 4, sx + dx, sy, 260);
    g.addColorStop(0, 'rgba(255,253,240,1)');
    g.addColorStop(0.05, 'rgba(255,250,228,0.95)');
    g.addColorStop(0.2, 'rgba(255,240,205,0.35)');
    g.addColorStop(1, 'rgba(255,236,200,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx + dx - 260, sy - 260, 520, 520);
  });
  // High thin cirrus, then fair-weather cumulus lower down.
  for (let i = 0; i < 10; i++) streak(ctx, rng, rng() * W, y0 + row(30 + rng() * 40), 300 + rng() * 360, 18, 'rgba(255,255,255,0.9)', 0.22);
  for (let i = 0; i < 16; i++) {
    const e = 5 + rng() * 26;
    const s = 1 - e / 40;
    cumulus(ctx, rng, rng() * W, y0 + row(e), (90 + rng() * 150) * (0.6 + s), (30 + rng() * 40) * (0.6 + s), '#ffffff', '#b8c6d6', 0.92);
  }
  const horizon = y0 + row(0);
  // Far tree line, hazy blue-green.
  ctx.fillStyle = '#9fb3a4';
  ctx.beginPath();
  ctx.moveTo(0, horizon + 2);
  for (let x = 0; x <= W; x += 6) {
    const a = (x / W) * Math.PI * 2;
    const h = 7 + Math.sin(a * 23 + 1.3) * 2.5 + Math.sin(a * 61 + 0.4) * 1.5 + Math.abs(Math.sin(a * 137)) * 2.5;
    ctx.lineTo(x, horizon - h);
  }
  ctx.lineTo(W, horizon + 2);
  ctx.fill();
  // Rooftops between the trees, a little nearer: every colour of an ordinary street.
  const roofs = ['#6b5a52', '#7d4a3c', '#58606a', '#8a7a66', '#4e5560'];
  const walls = ['#d8d2c4', '#c9b79a', '#b9c4c8', '#e2dccf', '#c4a88c', '#a9b89c'];
  let x = rng() * 30;
  while (x < W) {
    const w = 14 + rng() * 16;
    const hWall = 6 + rng() * 3;
    const base = horizon + 1;
    ctx.fillStyle = walls[Math.floor(rng() * walls.length)];
    ctx.globalAlpha = 0.75;
    ctx.fillRect(x, base - hWall, w, hWall);
    ctx.fillStyle = roofs[Math.floor(rng() * roofs.length)];
    ctx.beginPath();
    ctx.moveTo(x - 2, base - hWall);
    ctx.lineTo(x + w / 2, base - hWall - 5 - rng() * 3);
    ctx.lineTo(x + w + 2, base - hWall);
    ctx.fill();
    ctx.globalAlpha = 1;
    x += w + 8 + rng() * 40;
  }
  // Nearer trees in clumps, darker and sharper.
  for (let i = 0; i < 70; i++) {
    const tx = rng() * W;
    const r = 5 + rng() * 9;
    ctx.fillStyle = rng() < 0.5 ? '#5f7d58' : '#6c8a60';
    wrap((dx) => {
      ctx.beginPath();
      ctx.arc(tx + dx, horizon - r * 0.6, r, 0, Math.PI * 2);
      ctx.arc(tx + dx + r * 0.7, horizon - r * 0.4, r * 0.8, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  // A water tower on its legs, far off.
  const wx = W * 0.18;
  ctx.fillStyle = 'rgba(150,160,170,0.8)';
  ctx.fillRect(wx - 1, horizon - 34, 2, 30);
  ctx.fillRect(wx + 9, horizon - 34, 2, 30);
  ctx.fillRect(wx - 4, horizon - 48, 18, 14);
  ctx.beginPath();
  ctx.moveTo(wx - 5, horizon - 48);
  ctx.lineTo(wx + 5, horizon - 55);
  ctx.lineTo(wx + 15, horizon - 48);
  ctx.fill();
  // Telephone poles and their wires along a road.
  ctx.strokeStyle = 'rgba(50,50,56,0.55)';
  ctx.lineWidth = 1;
  let prev = null;
  for (let i = 0; i <= 16; i++) {
    const px = (i / 16) * W;
    const top = horizon - 30;
    ctx.fillStyle = 'rgba(70,60,52,0.85)';
    ctx.fillRect(px - 1, top, 2, 32);
    ctx.fillRect(px - 7, top + 3, 14, 1.5);
    if (prev !== null) {
      for (const o of [-6, 6]) {
        ctx.beginPath();
        ctx.moveTo(prev + o, top + 3);
        ctx.quadraticCurveTo((prev + px) / 2 + o, top + 14, px + o, top + 3);
        ctx.stroke();
      }
    }
    prev = px;
  }
  // Ground toward the viewer: lawns and a road, softening into the haze near the horizon.
  const g = ctx.createLinearGradient(0, horizon, 0, y0 + H);
  g.addColorStop(0, 'rgba(160,172,150,0.9)');
  g.addColorStop(0.3, 'rgba(110,138,86,1)');
  g.addColorStop(1, 'rgba(84,112,62,1)');
  ctx.fillStyle = g;
  ctx.fillRect(0, horizon + 2, W, y0 + H - horizon - 2);
}

/**
 * The dreamscape panoramas, one strip per variant (top to bottom), sampled by view direction
 * so the sky sits at infinity whatever shape the room really is.
 */
export function createSkyAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H * SKY_VARIANTS;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  [meadow, suburbs, hills, realWorld].forEach((paint, k) => {
    // Nothing may spill into the next strip.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, k * H, W, H);
    ctx.clip();
    paint(ctx, k * H);
    ctx.restore();
  });
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
