/**
 * The receiving end of the worker protocol: a table of task handlers and the state they keep
 * between tasks (e.g. the world generators for the current seed). The same host runs inside a
 * Web Worker, inside a Node worker thread (tests), or on the main thread when there are no
 * workers, so a task gives exactly the same result wherever it runs.
 *
 * Protocol (both directions are plain structured-cloneable messages):
 *   in:  { id, type, payload }            (payload buffers may be transferred)
 *   out: { id, ok: true, result, ms }     (result buffers are transferred)
 *        { id, ok: false, error: { name, message, stack } }
 */

const TRANSFER = Symbol('transfer');

/**
 * Return this from a handler to hand buffers over instead of copying them.
 * @template T
 * @param {T} result
 * @param {Transferable[]} transfer
 */
export function withTransfer(result, transfer) {
  return { [TRANSFER]: true, result, transfer };
}

/**
 * @typedef {(payload: any, state: Record<string, any>) => any} TaskHandler
 */

export class TaskHost {
  /** @param {Record<string, TaskHandler>} tasks */
  constructor(tasks) {
    this.tasks = tasks;
    /** Kept between tasks (per worker). */
    /** @type {Record<string, any>} */
    this.state = {};
    /** Messages are handled strictly one after another, even if a handler is async. */
    this._chain = Promise.resolve();
  }

  /**
   * Run one task here and now.
   * @param {string} type @param {any} payload
   * @returns {Promise<{ result: any, transfer: Transferable[], ms: number }>}
   */
  async execute(type, payload) {
    const fn = this.tasks[type];
    if (!fn) throw new Error(`unknown task type "${type}"`);
    const t0 = performance.now();
    const out = await fn(payload, this.state);
    const ms = performance.now() - t0;
    if (out && out[TRANSFER]) return { result: out.result, transfer: out.transfer, ms };
    return { result: out, transfer: [], ms };
  }

  /**
   * Worker side: handle one incoming message and send the reply.
   * @param {{ id: number, type: string, payload: any }} msg
   * @param {(msg: any, transfer?: Transferable[]) => void} reply
   */
  receive(msg, reply) {
    this._chain = this._chain.then(async () => {
      try {
        const out = await this.execute(msg.type, msg.payload);
        reply({ id: msg.id, ok: true, result: out.result, ms: out.ms }, out.transfer);
      } catch (err) {
        const e = /** @type {any} */ (err);
        reply({ id: msg.id, ok: false, error: { name: (e && e.name) || 'Error', message: String((e && e.message) || e), stack: e && e.stack } });
      }
    });
  }
}
