import { CONFIG } from '../config.js';
import { el } from './dom.js';

/**
 * Minimal, diegetic-leaning HUD: the camcorder REC mark and tape counter, pages found, thin
 * stamina and battery bars that fade away when full, and an interaction prompt. No health bar.
 */
export class HUD {
  /** @param {HTMLElement} root */
  constructor(root) {
    const bar = (label) => {
      const fill = el('div.fill');
      const node = el('div.hud-bar.faded', {}, [el('div', { text: label }), el('div.track', {}, [fill])]);
      return { node, fill, last: -1, full: true, low: false };
    };
    this.stamina = bar('STAMINA');
    this.battery = bar('BATTERY');
    this.pips = [];
    const pages = el('div.hud-pages', {}, ['PAGES ']);
    for (let i = 0; i < 5; i++) {
      const p = el('span.pip');
      this.pips.push(p);
      pages.appendChild(p);
    }
    this.counter = el('span', { text: '00:00:00' });
    this.date = el('div');
    this.prompt = el('div.hud-prompt.hidden');
    this.toast = el('div.hud-toast');
    this.toast.style.opacity = '0';
    this.adminTag = el('span.admin.hidden', { text: 'ADMIN' });
    // F4's key list, top right under the pages.
    this.adminKeys = el('div.hud-admin.hidden');
    // What people say (and what comes over the radio), bottom centre.
    this.sub = el('div.hud-sub');
    this.sub.style.opacity = '0';
    this._subTimer = 0;
    // The gun you took off someone: its name and rounds.
    this.ammo = el('div.hud-ammo.hidden');
    this._ammoText = '';
    // Flares, radio lures and bandages you're carrying.
    this.kit = el('div.hud-kit.hidden');
    this._kitText = '';
    // A radio on your belt: a light that blinks when there's traffic.
    this.radio = el('div.hud-radio.hidden', {}, [el('span.led'), 'RADIO']);
    this._radioBlink = 0;
    // The keycard for the lobby doors.
    this.key = el('div.hud-key.hidden', { text: 'KEYCARD' });
    this.breath = bar('BREATH');
    this.breath.node.classList.add('breath');
    // Hurt: red at the edges, pulsing; hiding: dark at the edges.
    this.hurt = el('div.hud-hurt');
    this.hide_ = el('div.hud-hide');
    this.root = el('div.hud.hidden', {}, [
      el('div.hud-rec', {}, [el('span.dot', { text: '●' }), 'REC', el('span.sp', { text: 'SP' }), this.adminTag]),
      pages,
      el('div.hud-stamp', {}, [this.counter, this.date]),
      el('div.hud-bars', {}, [this.stamina.node, this.battery.node, this.breath.node]),
      this.ammo,
      this.kit,
      this.radio,
      this.key,
      el('div.hud-crosshair'),
      this.prompt,
      this.toast,
      this.sub,
      this.adminKeys,
    ]);
    // The overlays sit under everything else.
    this.root.prepend(this.hide_);
    this.root.prepend(this.hurt);
    root.appendChild(this.root);
    this._toastTimer = 0;
    this._lastPages = -1;
    this._lastSecond = -1;
    // A date the tape thinks it is.
    this.date.textContent = 'SEP.26 1996  AM 3:14';
  }

  show() {
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }

  /**
   * Show the ADMIN tag next to REC, and the admin key list.
   * @param {boolean} on
   * @param {string} [title] e.g. '3× speed · ∞ stamina'
   * @param {Array<[string, string]>} [keys] [key, what it does]
   */
  setAdmin(on, title = '', keys = []) {
    this.adminTag.classList.toggle('hidden', !on);
    this.adminKeys.classList.toggle('hidden', !on);
    this.adminKeys.replaceChildren(el('div.t', { text: 'ADMIN' }), el('div.s', { text: title }),
      ...keys.map(([k, label]) => el('div', {}, [el('b', { text: k }), label])));
  }

  /**
   * @param {string} text
   * @param {number} [seconds]
   */
  showToast(text, seconds = 3) {
    this.toast.textContent = text;
    this.toast.style.opacity = '1';
    this._toastTimer = seconds;
  }

  /**
   * A line someone says (or that comes over the radio), with who it's from.
   * @param {string} text @param {number} [seconds]
   */
  showSubtitle(text, seconds = 3) {
    this.sub.textContent = text;
    this.sub.style.opacity = '1';
    this._subTimer = seconds;
  }

  /** @param {string|null} text e.g. "PISTOL 7 · 14", or null for no gun */
  setAmmo(text) {
    if (text === this._ammoText) return;
    this._ammoText = text || '';
    this.ammo.textContent = this._ammoText;
    this.ammo.classList.toggle('hidden', !text);
  }

  /** @param {string} text e.g. "FLARE 2 [G] · LURE 1 [T]", or '' for nothing */
  setKit(text) {
    if (text === this._kitText) return;
    this._kitText = text;
    this.kit.textContent = text;
    this.kit.classList.toggle('hidden', !text);
  }

  /** @param {boolean} has */
  setKey(has) {
    this.key.classList.toggle('hidden', !has);
  }

  /** @param {boolean} has @param {boolean} [traffic] something just came over it */
  setRadio(has, traffic = false) {
    this.radio.classList.toggle('hidden', !has);
    if (traffic) this._radioBlink = 1.2;
  }

  /**
   * The screen's edges: hurt (0..1, red), hiding (0..1, dark).
   * @param {number} hurt @param {number} hide
   */
  setOverlays(hurt, hide) {
    const hs = hurt.toFixed(2);
    if (hs !== this._hurtS) {
      this._hurtS = hs;
      this.hurt.style.opacity = hs;
    }
    const ds = hide.toFixed(2);
    if (ds !== this._hideS) {
      this._hideS = ds;
      this.hide_.style.opacity = ds;
    }
  }

  /**
   * @param {number} dt
   * @param {{ time: number, stamina: number, battery: number, flashlight: boolean, sprinting: boolean, pages: number, prompt: string|null, breath?: number, holding?: boolean }} s
   */
  update(dt, s) {
    const sec = Math.floor(s.time);
    if (sec !== this._lastSecond) {
      this._lastSecond = sec;
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      this.counter.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
    }
    setBar(this.stamina, s.stamina, s.stamina >= 0.999 && !s.sprinting, s.stamina < CONFIG.stamina.lowThreshold / 100);
    setBar(this.battery, s.battery, s.battery >= 0.999 && !s.flashlight, s.battery < CONFIG.flashlight.sputterBelow);
    setBar(this.breath, s.breath ?? 1, !s.holding && (s.breath ?? 1) >= 0.999, (s.breath ?? 1) < 0.3);
    if (this._radioBlink > 0) {
      this._radioBlink -= dt;
      this.radio.classList.toggle('traffic', this._radioBlink > 0);
    }
    if (this._subTimer > 0) {
      this._subTimer -= dt;
      if (this._subTimer <= 0) this.sub.style.opacity = '0';
    }
    if (s.pages !== this._lastPages) {
      this._lastPages = s.pages;
      this.pips.forEach((p, i) => p.classList.toggle('on', i < s.pages));
    }
    if (s.prompt) {
      this.prompt.textContent = s.prompt;
      this.prompt.classList.remove('hidden');
    } else {
      this.prompt.classList.add('hidden');
    }
    if (this._toastTimer > 0) {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0) this.toast.style.opacity = '0';
    }
  }
}

/** Touch the DOM only when something visible changed (no per-frame string building). */
function setBar(bar, value, full, low) {
  const v = Math.max(0, Math.min(1, value));
  if (Math.abs(v - bar.last) > 0.002) {
    bar.last = v;
    bar.fill.style.transform = `scaleX(${v.toFixed(3)})`;
  }
  if (full !== bar.full) {
    bar.full = full;
    bar.node.classList.toggle('faded', full);
  }
  if (low !== bar.low) {
    bar.low = low;
    bar.node.classList.toggle('low', low);
  }
}
