import { withTransfer } from '../../src/workers/taskHost.js';

/** Extra tasks for the worker tests (never shipped in the game's worker). */
export const TEST_TASKS = {
  /** Busy for p.ms (a stand-in for heavy work). */
  spin: (p) => {
    const end = performance.now() + p.ms;
    while (performance.now() < end) { /* busy */ }
    return p.value ?? null;
  },
  fail: (p) => {
    throw new Error(p.message || 'failed on purpose');
  },
  /** Kill the worker with an uncaught error (it never answers). */
  crash: () => {
    setTimeout(() => { throw new Error('boom'); }, 0);
    return new Promise(() => {});
  },
  /** Sum a Float64Array that was handed over, and hand it back. */
  sum: (p) => {
    const a = new Float64Array(p.buffer);
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i];
    return withTransfer({ sum: s, buffer: p.buffer }, [p.buffer]);
  },
};
