import { SettingsPanel } from './Settings.js';
import { el } from './dom.js';

/**
 * Pause (Esc, or losing pointer lock): Resume, Settings, Quit to Menu. Resuming needs a click
 * because browsers only grant pointer lock from a user gesture (and refuse it for about a
 * second after Esc).
 */
export class PauseMenu {
  /**
   * @param {{
   *   root: HTMLElement,
   *   settings: any,
   *   onResume: () => void,
   *   onQuit: () => void,
   *   onSettingsChange: (s: any) => void,
   *   ui: { hover: () => void, click: () => void },
   * }} deps
   */
  constructor(deps) {
    this.deps = deps;
    const btn = (label, fn) => el('button.menu-btn', { text: label, onMouseenter: () => deps.ui.hover(), onClick: () => { deps.ui.click(); fn(); } });
    this.hint = el('div.pause-hint');
    this.main = el('div.pause-box', {}, [
      el('h2.pause-title', { text: 'PAUSED' }),
      btn('RESUME', () => deps.onResume()),
      btn('SETTINGS', () => this._settings(true)),
      btn('QUIT TO MENU', () => deps.onQuit()),
      this.hint,
    ]);
    this.settingsPanel = new SettingsPanel({ settings: deps.settings, onChange: deps.onSettingsChange, onBack: () => this._settings(false), ui: deps.ui });
    this.root = el('div.overlay.hidden', {}, [this.main]);
    deps.root.appendChild(this.root);
  }

  _settings(open) {
    if (open) {
      this.settingsPanel.render();
      this.root.replaceChildren(this.settingsPanel.root);
    } else {
      this.root.replaceChildren(this.main);
    }
  }

  /** @param {string} [hint] */
  show(hint = '') {
    this._settings(false);
    this.hint.textContent = hint;
    this.root.classList.remove('hidden');
  }

  /** @param {string} text */
  setHint(text) {
    this.hint.textContent = text;
  }

  hide() {
    this.root.classList.add('hidden');
  }
}
