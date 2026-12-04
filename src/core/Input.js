/**
 * Keyboard + mouse input with rebindable actions and Pointer Lock handling.
 *
 * Why not `PointerLockControls`: the addon rotates the camera directly inside its mousemove
 * handler and has no invert-Y. Look has to be composed with head-bob, strafe roll and the
 * jumpscare snap inside the fixed-step update, so mouse deltas are accumulated here and
 * consumed by the PlayerController.
 */

/** @typedef {'forward'|'back'|'left'|'right'|'sprint'|'crouch'|'flashlight'|'interact'|'fire'|'reload'|'radio'|'holdBreath'|'pause'|'debug'|'admin'|'adminExit'|'adminEntity'|'adminPlace'|'adminMap'|'adminHazmat'|'adminBase'|'throwFlare'|'throwLure'|'bandage'|'inventory'|'holster'} Action */

/** @type {Record<Action, string[]>} */
export const DEFAULT_BINDINGS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  crouch: ['KeyC', 'ControlLeft'],
  flashlight: ['KeyF'],
  interact: ['KeyE'],
  fire: ['Mouse0'],
  reload: ['KeyR'],
  radio: ['KeyQ'],
  throwFlare: ['KeyG'],
  throwLure: ['KeyT'],
  bandage: ['KeyU'],
  inventory: ['Tab'],
  holster: ['Digit1'],
  holdBreath: ['Space'],
  pause: ['Escape'],
  debug: ['F3'],
  admin: ['F4'],
  adminExit: ['KeyX'],
  adminEntity: ['KeyZ'],
  adminPlace: ['KeyV'],
  adminMap: ['KeyM'],
  adminHazmat: ['KeyH'],
  adminBase: ['KeyB'],
};

/** Human-readable action names for the controls screen. */
export const ACTION_LABELS = {
  forward: 'Move forward',
  back: 'Move back',
  left: 'Strafe left',
  right: 'Strafe right',
  sprint: 'Sprint',
  crouch: 'Crouch',
  flashlight: 'Flashlight',
  interact: 'Pick up / read / search / hide',
  fire: 'Fire (a gun, once you have one)',
  reload: 'Reload',
  radio: 'Radio: call for help (once you have one)',
  throwFlare: 'Throw a road flare (lights the dark, and calls a team)',
  throwLure: 'Throw a radio lure (draws Striders away)',
  bandage: 'Use a bandage (stops the bleeding)',
  inventory: 'Open your bag (E with nothing in reach does too)',
  holster: 'Put your gun in your bag / take it out',
  holdBreath: 'Hold your breath (hiding)',
  pause: 'Pause',
  debug: 'Debug overlay',
  admin: 'Admin mode',
  adminExit: 'Admin: go to the exit',
  adminEntity: 'Admin: go to nearest entity',
  adminPlace: 'Admin: visit the next other place',
  adminMap: 'Admin: level map',
  adminHazmat: 'Admin: go to a hazmat team',
  adminBase: 'Admin: go to the Async base',
};

/** Actions that can't be rebound (browser owns Esc for pointer lock; F3/F4 are dev keys). */
const FIXED_ACTIONS = new Set(['debug', 'admin']);

/** A single mouse event bigger than this is a Chrome lock-in spike, not a real movement. */
const MOUSE_SPIKE_PX = 350;

/** Keys whose browser default would fight the game (scrolling, find-next, quick find). */
const PREVENT_DEFAULT = new Set([
  'F3', 'F4', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Quote', 'Slash', 'Tab',
]);

/**
 * Keyboard/mouse state with rebindable actions; see the module comment for why mouse deltas are
 * accumulated here rather than applied by PointerLockControls.
 */
export class Input {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('./EventBus.js').EventBus} bus
   */
  constructor(canvas, bus) {
    this.canvas = canvas;
    this.bus = bus;
    /** @type {Record<string, string[]>} */
    this.bindings = cloneBindings(DEFAULT_BINDINGS);
    /** @type {Set<string>} */
    this._down = new Set();
    /** @type {Set<string>} action names pressed since last consume */
    this._pressed = new Set();
    /** @type {Set<string>} raw key codes pressed since last consume (debug hotkeys) */
    this._pressedCodes = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.locked = false;
    /** When false, gameplay keys are ignored (menus, note reader). */
    this.gameplayEnabled = false;
    /** @type {((code: string) => void) | null} */
    this._capture = null;
    this._lockSupportsUnadjusted = true;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onLockChange = this._onLockChange.bind(this);
    this._onLockError = this._onLockError.bind(this);
    this._onBlur = this._onBlur.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    document.addEventListener('mousemove', this._onMouseMove);
    document.addEventListener('pointerlockchange', this._onLockChange);
    document.addEventListener('pointerlockerror', this._onLockError);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('mousedown', this._onMouseDown);
    document.addEventListener('mouseup', this._onMouseUp);
  }

  /** Remove every DOM listener (only needed if the whole app is torn down). */
  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    document.removeEventListener('mousemove', this._onMouseMove);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    document.removeEventListener('pointerlockerror', this._onLockError);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('mousedown', this._onMouseDown);
    document.removeEventListener('mouseup', this._onMouseUp);
  }

  /**
   * Replace bindings (e.g. from saved settings). Unknown actions are ignored, missing ones
   * fall back to defaults so an old save can never leave an action unbound.
   * @param {Record<string, string[]>|null|undefined} saved
   */
  setBindings(saved) {
    const next = cloneBindings(DEFAULT_BINDINGS);
    if (saved) {
      for (const k in next) {
        if (FIXED_ACTIONS.has(k)) continue;
        const v = saved[k];
        if (Array.isArray(v) && v.length && v.every((c) => typeof c === 'string')) next[k] = [...v];
      }
    }
    this.bindings = next;
  }

  /**
   * Rebind an action's primary key. The key is removed from any other action so one key
   * never triggers two things.
   * @param {Action} action
   * @param {string} code
   */
  rebind(action, code) {
    if (FIXED_ACTIONS.has(action)) return;
    for (const k in this.bindings) {
      if (k === action) continue;
      this.bindings[k] = this.bindings[k].filter((c) => c !== code);
      if (!this.bindings[k].length) this.bindings[k] = [...DEFAULT_BINDINGS[k]].filter((c) => c !== code);
    }
    const rest = this.bindings[action].slice(1).filter((c) => c !== code);
    this.bindings[action] = [code, ...rest];
  }

  /** @param {Action} action @returns {boolean} */
  static isFixed(action) {
    return FIXED_ACTIONS.has(action);
  }

  /**
   * Capture the next key press for rebinding (Esc cancels with `null`).
   * @param {(code: string|null) => void} cb
   */
  captureNextKey(cb) {
    this._capture = cb;
  }

  /** @param {Action} action @returns {boolean} */
  isDown(action) {
    if (!this.gameplayEnabled) return false;
    const codes = this.bindings[action];
    for (let i = 0; i < codes.length; i++) if (this._down.has(codes[i])) return true;
    return false;
  }

  /**
   * True once per press. Menus can read `pause`/`debug` even when gameplay is disabled.
   * @param {Action} action
   * @returns {boolean}
   */
  consumePress(action) {
    if (this._pressed.has(action)) {
      this._pressed.delete(action);
      return true;
    }
    return false;
  }

  /** @param {string} code @returns {boolean} */
  consumeCode(code) {
    if (this._pressedCodes.has(code)) {
      this._pressedCodes.delete(code);
      return true;
    }
    return false;
  }

  /** Forget queued presses (called at the end of each rendered frame). */
  clearPresses() {
    this._pressed.clear();
    this._pressedCodes.clear();
  }

  /**
   * Take the accumulated mouse delta.
   * @param {{x: number, y: number}} out
   */
  consumeMouse(out) {
    out.x = this.mouseDX;
    out.y = this.mouseDY;
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  /**
   * Ask for pointer lock. Browsers refuse re-locking for ~1 s after Esc; the caller shows
   * "click to resume" and retries on the next click.
   * @returns {Promise<boolean>}
   */
  async requestLock() {
    if (this.locked) return true;
    const el = this.canvas;
    try {
      if (this._lockSupportsUnadjusted) {
        await el.requestPointerLock({ unadjustedMovement: true });
      } else {
        await el.requestPointerLock();
      }
      return true;
    } catch (err) {
      if (this._lockSupportsUnadjusted && err && err.name === 'NotSupportedError') {
        this._lockSupportsUnadjusted = false;
        return this.requestLock();
      }
      return false;
    }
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** @param {KeyboardEvent} e */
  _onKeyDown(e) {
    if (this._capture) {
      e.preventDefault();
      const cb = this._capture;
      this._capture = null;
      cb(e.code === 'Escape' ? null : e.code);
      return;
    }
    const target = /** @type {HTMLElement} */ (e.target);
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (PREVENT_DEFAULT.has(e.code) || (this.gameplayEnabled && e.code.startsWith('Key'))) e.preventDefault();
    if (e.repeat) return;
    this._down.add(e.code);
    this._pressedCodes.add(e.code);
    for (const action in this.bindings) {
      if (this.bindings[action].includes(e.code)) this._pressed.add(action);
    }
  }

  /** @param {KeyboardEvent} e */
  _onKeyUp(e) {
    this._down.delete(e.code);
  }

  /** @param {MouseEvent} e */
  _onMouseMove(e) {
    if (!this.locked) return;
    if (Math.abs(e.movementX) > MOUSE_SPIKE_PX || Math.abs(e.movementY) > MOUSE_SPIKE_PX) return;
    this.mouseDX += e.movementX;
    this.mouseDY += e.movementY;
  }

  /** Mouse buttons count as keys ('Mouse0' is the left button), only while the pointer is locked. */
  _onMouseDown(e) {
    if (!this.locked) return;
    const code = `Mouse${e.button}`;
    this._down.add(code);
    this._pressedCodes.add(code);
    for (const action in this.bindings) {
      if (this.bindings[action].includes(code)) this._pressed.add(action);
    }
  }

  _onMouseUp(e) {
    this._down.delete(`Mouse${e.button}`);
  }

  _onLockChange() {
    const locked = document.pointerLockElement === this.canvas;
    if (locked === this.locked) return;
    this.locked = locked;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.bus.emit(locked ? 'input:locked' : 'input:lockLost');
  }

  _onLockError() {
    this.bus.emit('input:lockError');
  }

  _onBlur() {
    this._down.clear();
  }
}

/** @param {Record<string, string[]>} b */
function cloneBindings(b) {
  /** @type {Record<string, string[]>} */
  const out = {};
  for (const k in b) out[k] = [...b[k]];
  return out;
}

/**
 * Pretty-print a KeyboardEvent.code for the UI.
 * @param {string} code
 * @returns {string}
 */
export function codeLabel(code) {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map = {
    ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl',
    AltLeft: 'L-Alt', AltRight: 'R-Alt', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Space: 'Space', Escape: 'Esc', Tab: 'Tab', CapsLock: 'Caps', Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB',
  };
  return map[code] || code;
}
