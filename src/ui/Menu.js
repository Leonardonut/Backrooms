import { CONFIG } from '../config.js';
import { ControlsPanel, SettingsPanel } from './Settings.js';
import { el, formatTime } from './dom.js';

const WORDS = ['HUM', 'DAMP', 'YELLOW', 'EXIT', 'CARPET', 'TROFFER', 'MONO', 'NOCLIP', 'ROOMTONE', 'WALLPAPER', 'LEVEL', 'FLICKER', 'MANILA', 'STAIRWELL'];

/**
 * Main menu over the live, drifting 3D Backrooms: VHS title, PLAY / SETTINGS / CONTROLS /
 * CREDITS, the seed (editable, with a random button) and personal records.
 */
export class Menu {
  /**
   * @param {{
   *   root: HTMLElement,
   *   input: import('../core/Input.js').Input,
   *   settings: import('../core/SaveSystem.js').Settings,
   *   records: () => import('../core/SaveSystem.js').Records,
   *   seed: string,
   *   onPlay: (seed: string) => void,
   *   onSeedPreview: (seed: string) => void,
   *   onSettingsChange: (s: any) => void,
   *   onFirstGesture: () => void,
   *   ui: { hover: () => void, click: () => void },
   * }} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.seedInput = /** @type {HTMLInputElement} */ (el('input', {
      maxlength: String(CONFIG.seed.maxLength),
      value: deps.seed,
      spellcheck: 'false',
      onKeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') this._play();
      },
      onChange: () => deps.onSeedPreview(this.seed()),
    }));
    const btn = (label, fn) => el('button.menu-btn', {
      text: label,
      onMouseenter: () => deps.ui.hover(),
      onClick: () => { deps.ui.click(); fn(); },
    });
    this.records = el('div.menu-records');
    this.panelHost = el('div');
    this.root = el('div.menu', { onPointerdown: () => deps.onFirstGesture() }, [
      el('div.menu-col', {}, [
        el('h1.menu-title', { text: 'LEVEL 0' }),
        el('div.menu-sub', { text: 'you were not supposed to be here' }),
        el('div.menu-buttons', {}, [
          btn('PLAY', () => this._play()),
          btn('SETTINGS', () => this._panel('settings')),
          btn('CONTROLS', () => this._panel('controls')),
          btn('CREDITS', () => this._panel('credits')),
        ]),
        el('div.menu-seed', {}, [
          'SEED',
          this.seedInput,
          el('button.small-btn', {
            text: 'RANDOM',
            title: 'Pick a random seed',
            onClick: () => {
              deps.ui.click();
              this.seedInput.value = randomSeed();
              deps.onSeedPreview(this.seed());
            },
          }),
        ]),
        this.records,
        el('div.menu-foot', { text: 'Headphones strongly recommended. Same seed, same place.' }),
      ]),
      this.panelHost,
    ]);
    deps.root.appendChild(this.root);
    this.settingsPanel = new SettingsPanel({
      settings: deps.settings,
      onChange: deps.onSettingsChange,
      onBack: () => this._panel(null),
      ui: deps.ui,
    });
    this.controlsPanel = new ControlsPanel({
      input: deps.input,
      settings: deps.settings,
      onChange: deps.onSettingsChange,
      onBack: () => this._panel(null),
      ui: deps.ui,
    });
    this.credits = el('div.menu-panel.interactive', {}, [
      el('h2.panel-title', { text: 'CREDITS' }),
      el('div.credits', { html:
        '<b>LEVEL 0</b><br>A liminal horror game about being very small in a very large, very yellow place.<br><br>' +
        '<b>EVERYTHING YOU SEE AND HEAR</b><br>is generated when the game starts: every texture is painted on a canvas, ' +
        'every sound is synthesised with the Web Audio API, every model is built from primitives. No asset files.<br><br>' +
        '<b>BUILT WITH</b><br>three.js · Vite · the Web Audio API<br><br>' +
        '<b>INSPIRED BY</b><br>the Backrooms internet folklore (2019–) and the found-footage tradition. ' +
        'All characters, places and writing here are original.<br><br>' +
        '<b>THANK YOU</b><br>for walking softly.' }),
      el('div.panel-actions', {}, [el('button.small-btn', { text: 'BACK', onClick: () => { deps.ui.click(); this._panel(null); } })]),
    ]);
    this.refreshRecords();
  }

  /** @returns {string} */
  seed() {
    const v = this.seedInput.value.trim().toUpperCase().slice(0, CONFIG.seed.maxLength);
    return v || CONFIG.seed.default;
  }

  _play() {
    this.deps.onPlay(this.seed());
  }

  /** @param {'settings'|'controls'|'credits'|null} which */
  _panel(which) {
    this.panelHost.replaceChildren();
    if (which === 'settings') {
      this.settingsPanel.render();
      this.panelHost.appendChild(this.settingsPanel.root);
    } else if (which === 'controls') {
      this.controlsPanel.render();
      this.panelHost.appendChild(this.controlsPanel.root);
    } else if (which === 'credits') {
      this.panelHost.appendChild(this.credits);
    }
  }

  refreshRecords() {
    const r = this.deps.records();
    this.records.replaceChildren(
      el('div', { text: `BEST ESCAPE ........ ${r.bestEscape === null ? '--:--' : formatTime(r.bestEscape)}` }),
      el('div', { text: `LONGEST SURVIVAL ... ${formatTime(r.longestSurvival)}` }),
      el('div', { text: `RUNS ${r.runs}   ESCAPES ${r.escapes}` }),
    );
  }

  show() {
    this.refreshRecords();
    this._panel(null);
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }
}

function randomSeed() {
  const w = WORDS[Math.floor(Math.random() * WORDS.length)];
  return `${w}${Math.floor(Math.random() * 900 + 100)}`;
}
