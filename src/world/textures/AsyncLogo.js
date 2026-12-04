import * as THREE from 'three';

/**
 * The Async logo: a heavy A with a rounded top, its crossbar joined to the right leg and cut
 * clear of the left one on a slant, and SYNC across its feet (so it reads A-SYNC).
 * Drawn into a 2D canvas with its top-left at (x, y), `w` wide; it is `LOGO_ASPECT × w` tall.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} w
 * @param {string} [ink] @param {string} [paper] the colour behind it (the counter is cut in it)
 */
export function drawAsyncLogo(ctx, x, y, w, ink = '#000', paper = '#fff') {
  const s = w / 1024;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = ink;
  // The A: a triangle with a rounded apex.
  ctx.beginPath();
  ctx.moveTo(8, 728);
  ctx.lineTo(446, 40);
  ctx.quadraticCurveTo(512, -40, 578, 40);
  ctx.lineTo(1016, 728);
  ctx.closePath();
  ctx.fill();
  // Its counter.
  ctx.fillStyle = paper;
  ctx.beginPath();
  ctx.moveTo(512, 182);
  ctx.lineTo(836, 730);
  ctx.lineTo(188, 730);
  ctx.closePath();
  ctx.fill();
  // The crossbar: from the right leg, stopping short of the left one, cut parallel to it.
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(446, 450);
  ctx.lineTo(700, 450);
  ctx.lineTo(760, 548);
  ctx.lineTo(384, 548);
  ctx.closePath();
  ctx.fill();
  // SYNC between the feet, in round capitals.
  const face = '"Arial Rounded MT Bold", "Trebuchet MS", Verdana, Arial, sans-serif';
  ctx.font = `bold 150px ${face}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const fit = Math.min(1, 520 / ctx.measureText('SYNC').width);
  ctx.font = `bold ${Math.floor(150 * fit)}px ${face}`;
  ctx.fillText('SYNC', 516, 718);
  ctx.restore();
}

/** Height of the logo per unit of width. */
export const LOGO_ASPECT = 0.715;

/**
 * A texture with the logo on a plain ground, optionally framed.
 * @param {{ w?: number, h?: number, ink?: string, paper?: string, frame?: boolean }} [o]
 */
export function asyncLogoTexture(o = {}) {
  const w = o.w || 512;
  const h = o.h || 400;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const paper = o.paper || '#f2f2ef';
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w, h);
  if (o.frame) {
    ctx.strokeStyle = o.ink || '#000';
    ctx.lineWidth = Math.max(4, w * 0.012);
    ctx.strokeRect(ctx.lineWidth, ctx.lineWidth, w - ctx.lineWidth * 2, h - ctx.lineWidth * 2);
  }
  const lw = Math.min(w * 0.78, (h * 0.8) / LOGO_ASPECT);
  drawAsyncLogo(ctx, (w - lw) / 2, (h - lw * LOGO_ASPECT) / 2, lw, o.ink || '#000', paper);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
