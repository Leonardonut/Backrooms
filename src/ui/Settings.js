import { ACTION_LABELS, DEFAULT_BINDINGS, Input, codeLabel } from '../core/Input.js';
import { el } from './dom.js';

/**
 * @typedef {import('../core/SaveSystem.js').Settings} Settings
 */

/**
 * Settings panel (used by both the main menu and the pause menu). Every change applies live and
 * persists immediately through `onChange`.
 */
export class SettingsPanel {
  /**
   * @param {{ settings: Settings, onChange: (s: Settings) => void, onBack: () => void, ui: { click: () => void } }} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.root = el('div.menu-panel.interactive');
    this.render();
  }

  render() {
    const s = this.deps.settings;
    const change = () => this.deps.onChange(s);
    const slider = (key, label, min, max, step, fmt) => {
      const value = el('span.value', { text: fmt(s[key]) });
      const input = el('input', {
        type: 'range', min, max, step, value: String(s[key]),
        onInput: (e) => {
          s[key] = Number(e.target.value);
          value.textContent = fmt(s[key]);
          change();
        },
      });
      return [el('label', { text: label }), el('div', {}, [input, ' ', value])];
    };
    const toggle = (key, label) => [
      el('label', { text: label }),
      el('input', {
        type: 'checkbox', checked: !!s[key],
        onChange: (e) => { s[key] = e.target.checked; change(); },
      }),
    ];
    const pct = (v) => `${Math.round(v * 100)}%`;
    const quality = el('select', {
      onChange: (e) => { s.quality = e.target.value; change(); },
    }, ['auto', 'low', 'medium', 'high'].map((q) => el('option', { value: q, text: q.toUpperCase(), selected: s.quality === q })));
    this.root.replaceChildren(
      el('h2.panel-title', { text: 'SETTINGS' }),
      el('div.settings', {}, [
        el('div.group', { text: 'CONTROL' }),
        ...slider('sensitivity', 'Mouse sensitivity', 0.1, 3, 0.05, (v) => v.toFixed(2)),
        ...toggle('invertY', 'Invert Y'),
        el('div.group', { text: 'VIEW' }),
        ...slider('fov', 'Field of view', 70, 100, 1, (v) => `${v}°`),
        ...toggle('headBob', 'Head bob'),
        ...toggle('reducedFlashing', 'Reduced flashing'),
        el('div.desc', { text: 'Caps light flicker to slow, soft changes and removes strobing and screen tearing.' }),
        el('label', { text: 'Quality' }),
        quality,
        el('div.desc', { text: 'AUTO starts at MEDIUM and steps down if frames run long.' }),
        el('div.group', { text: 'AUDIO' }),
        ...slider('masterVolume', 'Master', 0, 1, 0.01, pct),
        ...slider('ambienceVolume', 'Ambience', 0, 1, 0.01, pct),
        ...slider('sfxVolume', 'Effects', 0, 1, 0.01, pct),
      ]),
      el('div.panel-actions', {}, [
        el('button.small-btn', { text: 'BACK', onClick: () => { this.deps.ui.click(); this.deps.onBack(); } }),
      ]),
    );
  }
}

/**
 * Controls screen with click-to-rebind. Esc cancels a capture; F3 is fixed.
 */
export class ControlsPanel {
  /**
   * @param {{ input: Input, settings: Settings, onChange: (s: Settings) => void, onBack: () => void, ui: { click: () => void } }} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.root = el('div.menu-panel.interactive');
    this.render();
  }

  render() {
    const input = this.deps.input;
    const rows = [];
    for (const action of Object.keys(DEFAULT_BINDINGS)) {
      const codes = input.bindings[action];
      const fixed = Input.isFixed(/** @type {any} */ (action)) || action === 'pause';
      const btn = el(`button.key-btn${fixed ? '.fixed' : ''}`, { text: codes.map(codeLabel).join(' / ') });
      if (!fixed) {
        btn.addEventListener('click', () => {
          this.deps.ui.click();
          btn.classList.add('capturing');
          btn.textContent = 'PRESS A KEY';
          input.captureNextKey((code) => {
            if (code) {
              input.rebind(/** @type {any} */ (action), code);
              this.deps.settings.bindings = input.bindings;
              this.deps.onChange(this.deps.settings);
            }
            this.render();
          });
        });
      }
      rows.push(el('label', { text: ACTION_LABELS[action] }), btn);
    }
    this.root.replaceChildren(
      el('h2.panel-title', { text: 'CONTROLS' }),
      el('div.controls-list', {}, [...rows, el('label', { text: 'Look' }), el('span.key-btn.fixed', { text: 'MOUSE' })]),
      el('div.panel-actions', {}, [
        el('button.small-btn', {
          text: 'RESET DEFAULTS',
          onClick: () => {
            this.deps.ui.click();
            input.setBindings(null);
            this.deps.settings.bindings = input.bindings;
            this.deps.onChange(this.deps.settings);
            this.render();
          },
        }),
        el('button.small-btn', { text: 'BACK', onClick: () => { this.deps.ui.click(); this.deps.onBack(); } }),
      ]),
    );
  }
}
