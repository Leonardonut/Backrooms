/**
 * Minimal synchronous pub/sub so systems never import each other just to talk.
 *
 * Hot-path events (footsteps, noise) are emitted with reused payload objects, so handlers
 * must copy whatever they need before returning instead of keeping the payload reference.
 */
export class EventBus {
  constructor() {
    /** @type {Map<string, Function[]>} */
    this._handlers = new Map();
  }

  /**
   * Subscribe to an event.
   * @param {string} type
   * @param {(payload: any) => void} fn
   * @returns {() => void} unsubscribe function
   */
  on(type, fn) {
    const list = this._handlers.get(type);
    // Copy-on-write so an emit that is mid-iteration keeps a stable array.
    this._handlers.set(type, list ? [...list, fn] : [fn]);
    return () => this.off(type, fn);
  }

  /**
   * Subscribe for a single emission.
   * @param {string} type
   * @param {(payload: any) => void} fn
   * @returns {() => void}
   */
  once(type, fn) {
    const off = this.on(type, (p) => {
      off();
      fn(p);
    });
    return off;
  }

  /**
   * Remove a handler.
   * @param {string} type
   * @param {Function} fn
   */
  off(type, fn) {
    const list = this._handlers.get(type);
    if (!list) return;
    const next = list.filter((h) => h !== fn);
    if (next.length) this._handlers.set(type, next);
    else this._handlers.delete(type);
  }

  /**
   * Emit synchronously to all current handlers.
   * @param {string} type
   * @param {any} [payload]
   */
  emit(type, payload) {
    const list = this._handlers.get(type);
    if (!list) return;
    for (let i = 0; i < list.length; i++) list[i](payload);
  }

  /** @returns {number} total handler count (used by the restart leak check in F3). */
  listenerCount() {
    let n = 0;
    for (const list of this._handlers.values()) n += list.length;
    return n;
  }
}
