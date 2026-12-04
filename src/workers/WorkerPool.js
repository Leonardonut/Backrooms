import { CONFIG } from '../config.js';

/**
 * Anything that behaves like a Web Worker (a browser Worker, or a Node worker-thread adapter in
 * tests).
 * @typedef {{
 *   postMessage: (msg: any, transfer?: Transferable[]) => void,
 *   terminate: () => void,
 *   onmessage: ((e: { data: any }) => void) | null,
 *   onerror: ((e: any) => void) | null,
 * }} WorkerLike
 */

/**
 * @typedef {{
 *   transfer?: Transferable[],
 *   priority?: number,
 *   affinity?: number | string | null,
 *   signal?: AbortSignal,
 *   timeoutMs?: number,
 * }} RunOptions
 */

/**
 * How many workers to start: `workers.count`, or for 'auto' the CPU's cores minus the ones kept
 * for the main thread, capped at `workers.max`.
 * @param {{ count: number | 'auto', max: number, reserve: number }} [cfg]
 */
export function workerCount(cfg = CONFIG.workers) {
  if (typeof cfg.count === 'number') return Math.max(0, Math.min(cfg.max, Math.floor(cfg.count)));
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(1, Math.min(cfg.max, cores - cfg.reserve));
}

/** @param {string} name @param {string} message */
function namedError(name, message) {
  const e = new Error(message);
  e.name = name;
  return e;
}

/** Stable small hash so the same affinity key always lands on the same worker. */
function hashKey(k) {
  if (typeof k === 'number') return Math.abs(Math.floor(k)) >>> 0;
  let h = 2166136261;
  const s = String(k);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A pool of workers with a promise-based task queue.
 *
 * - `run(type, payload, opts)` resolves with the task's result (or rejects with its error).
 *   Lower `priority` runs sooner (ties first come, first served). Tasks with the same
 *   `affinity` key always go to the same worker (so a worker's caches, like a region's layout,
 *   get reused). An AbortSignal cancels a task; a timeout abandons it.
 * - Each worker runs one task at a time. A cancelled or timed-out task that's already running
 *   can't be interrupted: its result is thrown away when it arrives (a timed-out worker is
 *   restarted instead, in case it's stuck).
 * - `broadcast(type, payload)` sets up every worker (e.g. the world seed). The latest payload of
 *   each broadcast type is replayed to any worker that's restarted.
 * - With no workers (no Worker support, `workers.count` 0, or they won't start) the same tasks
 *   run on the main thread through a TaskHost, one at a time, with the same results.
 */
export class WorkerPool {
  /**
   * @param {{
   *   size: number,
   *   factory: ((index: number) => WorkerLike) | null,
   *   host: import('./taskHost.js').TaskHost | null,
   *   maxRestarts?: number,
   * }} opts
   */
  constructor(opts) {
    this.factory = opts.factory;
    this.host = opts.host;
    this.maxRestarts = opts.maxRestarts ?? CONFIG.workers.maxRestarts;
    /** @type {Array<{ index: number, worker: WorkerLike | null, task: any, control: Map<number, any>, restarts: number }>} */
    this.slots = [];
    /** @type {any[]} */
    this.queue = [];
    this._seq = 0;
    /** Latest payload per broadcast type (replayed to restarted workers). */
    /** @type {Map<string, any>} */
    this.context = new Map();
    this._localBusy = false;
    this._terminated = false;
    /** Called with (type, result) when a finished task's result is no longer wanted. */
    this.onDiscard = /** @type {((type: string, result: any) => void) | null} */ (null);
    this.stats = { done: 0, failed: 0, cancelled: 0, timedOut: 0, crashes: 0, discarded: 0 };
    /** Per task type: count, total and worst run time (ms, measured in the worker), total queue wait. */
    /** @type {Map<string, { n: number, ms: number, max: number, wait: number, last: number }>} */
    this.byType = new Map();
    const n = this.factory ? Math.max(0, opts.size) : 0;
    for (let i = 0; i < n; i++) {
      const slot = { index: i, worker: null, task: null, control: new Map(), restarts: 0 };
      this.slots.push(slot);
      if (!this._spawn(slot)) break;
    }
    // Workers that won't start at all: run on the main thread instead.
    if (this.slots.length && this.slots.every((s) => !s.worker)) this.slots.length = 0;
  }

  /** Number of worker threads (0 = tasks run on the main thread). */
  get size() {
    return this.slots.length;
  }

  get busy() {
    return this.slots.filter((s) => s.task).length + (this._localBusy ? 1 : 0);
  }

  /**
   * Run a task.
   * @param {string} type @param {any} payload
   * @param {RunOptions} [opts]
   * @returns {Promise<any>}
   */
  run(type, payload, opts = {}) {
    return new Promise((resolve, reject) => {
      if (this._terminated) {
        reject(namedError('AbortError', 'worker pool terminated'));
        return;
      }
      const signal = opts.signal;
      if (signal && signal.aborted) {
        this.stats.cancelled++;
        reject(namedError('AbortError', `${type} cancelled`));
        return;
      }
      const t = {
        id: ++this._seq,
        type,
        payload,
        transfer: opts.transfer || [],
        priority: opts.priority ?? 0,
        affinity: opts.affinity ?? null,
        order: this._seq,
        queuedAt: performance.now(),
        resolve,
        reject,
        done: false,
        slot: /** @type {any} */ (null),
        timer: /** @type {any} */ (0),
        signal,
        onAbort: /** @type {(() => void) | null} */ (null),
      };
      if (signal) {
        t.onAbort = () => this._abandon(t, namedError('AbortError', `${type} cancelled`), false);
        signal.addEventListener('abort', t.onAbort, { once: true });
      }
      const timeout = opts.timeoutMs ?? CONFIG.workers.taskTimeoutMs;
      if (timeout > 0) t.timer = setTimeout(() => this._abandon(t, namedError('TimeoutError', `${type} took over ${timeout} ms`), true), timeout);
      this.queue.push(t);
      this._pump();
    });
  }

  /**
   * Send a set-up task to every worker (in order with the tasks that follow it) and remember it
   * for workers started later. Resolves with each worker's result.
   * @param {string} type @param {any} payload
   * @returns {Promise<any[]>}
   */
  broadcast(type, payload) {
    this.context.set(type, payload);
    if (!this.slots.length) {
      return this._local(type, payload).then((r) => [r]);
    }
    return Promise.all(this.slots.filter((s) => s.worker).map((s) => this._control(s, type, payload)));
  }

  /** Stop every worker and reject everything outstanding. */
  terminate() {
    this._terminated = true;
    const err = namedError('AbortError', 'worker pool terminated');
    for (const t of this.queue.splice(0)) this._settle(t, err);
    for (const s of this.slots) {
      if (s.task) this._settle(s.task, err);
      s.task = null;
      for (const c of s.control.values()) c.reject(err);
      s.control.clear();
      if (s.worker) s.worker.terminate();
      s.worker = null;
    }
  }

  /** One line for the F3 overlay. */
  debugLine() {
    const parts = [];
    for (const [type, s] of this.byType) parts.push(`${type} ${s.n}× ${(s.ms / Math.max(1, s.n)).toFixed(1)}/${s.max.toFixed(1)} ms wait ${(s.wait / Math.max(1, s.n)).toFixed(1)}`);
    const where = this.size ? `${this.size} workers` : 'main thread';
    const st = this.stats;
    return `workers: ${where}  busy ${this.busy}  queued ${this.queue.length}  done ${st.done}  failed ${st.failed}  cancelled ${st.cancelled}  timed out ${st.timedOut}  crashes ${st.crashes}` +
      (parts.length ? `\n  ${parts.join('  ·  ')}` : '');
  }

  // ------------------------------------------------------------------------------------------
  // Internals
  // ------------------------------------------------------------------------------------------

  /** Start (or restart) a slot's worker. @returns {boolean} started */
  _spawn(slot) {
    if (!this.factory || this._terminated) return false;
    let w;
    try {
      w = this.factory(slot.index);
    } catch (err) {
      console.warn('worker failed to start', err);
      slot.worker = null;
      return false;
    }
    slot.worker = w;
    w.onmessage = (e) => this._onMessage(slot, e.data);
    w.onerror = (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      this._onCrash(slot, e);
    };
    this._control(slot, 'worker:setIndex', { index: slot.index }).then(() => { slot.restarts = 0; }, () => {});
    for (const [type, payload] of this.context) this._control(slot, type, payload).catch(() => {});
    return true;
  }

  /** @returns {Promise<any>} */
  _control(slot, type, payload) {
    return new Promise((resolve, reject) => {
      const id = ++this._seq;
      slot.control.set(id, { resolve, reject, type });
      try {
        /** @type {WorkerLike} */ (slot.worker).postMessage({ id, type, payload });
      } catch (err) {
        slot.control.delete(id);
        reject(err);
      }
    });
  }

  _onMessage(slot, msg) {
    const c = slot.control.get(msg.id);
    if (c) {
      slot.control.delete(msg.id);
      if (msg.ok) c.resolve(msg.result);
      else c.reject(toError(msg.error));
      return;
    }
    const t = slot.task;
    if (!t || t.id !== msg.id) return;
    slot.task = null;
    this._record(t, msg.ok ? msg.ms : 0);
    if (t.done) {
      // Cancelled while it ran: nobody wants this any more.
      this.stats.discarded++;
      if (msg.ok && this.onDiscard) this.onDiscard(t.type, msg.result);
    } else if (msg.ok) {
      this.stats.done++;
      this._settle(t, null, msg.result);
    } else {
      this.stats.failed++;
      this._settle(t, toError(msg.error));
    }
    this._pump();
  }

  /** A worker died (uncaught error, failed to load): fail its work and start a new one. */
  _onCrash(slot, e) {
    this.stats.crashes++;
    const err = namedError('WorkerError', (e && (e.message || (e.error && e.error.message))) || 'worker crashed');
    if (slot.task) {
      const t = slot.task;
      slot.task = null;
      if (!t.done) {
        this.stats.failed++;
        this._settle(t, err);
      }
    }
    for (const c of slot.control.values()) c.reject(err);
    slot.control.clear();
    if (slot.worker) slot.worker.terminate();
    slot.worker = null;
    slot.restarts++;
    if (slot.restarts <= this.maxRestarts) this._spawn(slot);
    else console.warn(`worker ${slot.index} keeps failing; giving up on it`);
    // Nothing left alive: carry on on the main thread.
    if (this.slots.every((s) => !s.worker)) this.slots.length = 0;
    this._pump();
  }

  /**
   * Cancel (signal) or time out a task. Queued: it's dropped. Running: its result will be
   * thrown away; on a timeout its worker is restarted (it may be stuck).
   */
  _abandon(t, err, timedOut) {
    if (t.done) return;
    if (timedOut) this.stats.timedOut++;
    else this.stats.cancelled++;
    const qi = this.queue.indexOf(t);
    if (qi >= 0) this.queue.splice(qi, 1);
    const slot = t.slot;
    this._settle(t, err);
    if (timedOut && slot && slot.task === t && slot.worker) {
      slot.task = null;
      slot.worker.terminate();
      slot.worker = null;
      for (const c of slot.control.values()) c.reject(err);
      slot.control.clear();
      this._spawn(slot);
      this._pump();
    }
  }

  /** Resolve or reject once, and clean up its timer and signal listener. */
  _settle(t, err, result) {
    if (t.done) return;
    t.done = true;
    if (t.timer) clearTimeout(t.timer);
    t.timer = 0;
    if (t.signal && t.onAbort) t.signal.removeEventListener('abort', t.onAbort);
    t.onAbort = null;
    if (err) t.reject(err);
    else t.resolve(result);
  }

  _record(t, ms) {
    let s = this.byType.get(t.type);
    if (!s) {
      s = { n: 0, ms: 0, max: 0, wait: 0, last: 0 };
      this.byType.set(t.type, s);
    }
    s.n++;
    s.ms += ms;
    s.last = ms;
    s.max = Math.max(s.max, ms);
    s.wait += Math.max(0, (t.startedAt || t.queuedAt) - t.queuedAt);
  }

  /** Hand queued tasks to idle workers (or the main thread). */
  _pump() {
    if (this._terminated) return;
    if (!this.slots.length) {
      this._pumpLocal();
      return;
    }
    for (const slot of this.slots) {
      if (!slot.worker || slot.task) continue;
      const t = this._take(slot.index);
      if (!t) continue;
      slot.task = t;
      t.slot = slot;
      t.startedAt = performance.now();
      try {
        slot.worker.postMessage({ id: t.id, type: t.type, payload: t.payload }, t.transfer);
      } catch (err) {
        // Couldn't be sent (not cloneable): fail it and keep going.
        slot.task = null;
        this.stats.failed++;
        this._settle(t, /** @type {Error} */ (err));
      }
    }
  }

  /** The most urgent queued task this worker may take (its own affinity keys, or anyone's). */
  _take(index) {
    let best = -1;
    const n = this.slots.length;
    for (let i = 0; i < this.queue.length; i++) {
      const t = this.queue[i];
      if (t.affinity !== null && n > 0) {
        // A task keyed to a worker that's gone waits for anyone.
        const home = hashKey(t.affinity) % n;
        if (home !== index && this.slots[home].worker) continue;
      }
      if (best < 0) { best = i; continue; }
      const b = this.queue[best];
      if (t.priority < b.priority || (t.priority === b.priority && t.order < b.order)) best = i;
    }
    if (best < 0) return null;
    return this.queue.splice(best, 1)[0];
  }

  /** Main-thread fallback: one task per macrotask, through the same TaskHost. */
  _pumpLocal() {
    if (this._localBusy || !this.queue.length) return;
    if (!this.host) {
      for (const t of this.queue.splice(0)) {
        this.stats.failed++;
        this._settle(t, new Error('no workers and no main-thread host'));
      }
      return;
    }
    const t = this._take(-1);
    if (!t) return;
    this._localBusy = true;
    setTimeout(() => {
      if (t.done) {
        this._localBusy = false;
        this._pump();
        return;
      }
      t.startedAt = performance.now();
      // Cross the same structured-clone boundary a worker would (buffers are handed over).
      let payload;
      try {
        payload = structuredClone(t.payload, { transfer: t.transfer });
      } catch (err) {
        this._localBusy = false;
        this.stats.failed++;
        this._settle(t, /** @type {Error} */ (err));
        this._pump();
        return;
      }
      /** @type {import('./taskHost.js').TaskHost} */ (this.host).execute(t.type, payload).then(
        (out) => {
          this._record(t, out.ms);
          if (t.done) {
            this.stats.discarded++;
            if (this.onDiscard) this.onDiscard(t.type, out.result);
          } else {
            this.stats.done++;
            this._settle(t, null, structuredClone(out.result, { transfer: out.transfer }));
          }
        },
        (err) => {
          this._record(t, 0);
          if (!t.done) {
            this.stats.failed++;
            this._settle(t, err);
          }
        },
      ).finally(() => {
        this._localBusy = false;
        this._pump();
      });
    }, 0);
  }

  /** Main-thread set-up call (broadcast with no workers). */
  _local(type, payload) {
    if (!this.host) return Promise.reject(new Error('no workers and no main-thread host'));
    return this.host.execute(type, structuredClone(payload)).then((out) => out.result);
  }
}

/** @param {{ name?: string, message?: string, stack?: string }} e */
function toError(e) {
  const err = new Error((e && e.message) || 'task failed');
  err.name = (e && e.name) || 'Error';
  if (e && e.stack) err.stack = e.stack;
  return err;
}
