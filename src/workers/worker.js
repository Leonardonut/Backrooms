import { TaskHost } from './taskHost.js';
import { TASKS } from './tasks.js';

/**
 * Web Worker entry: runs tasks sent by the WorkerPool, one at a time, and posts back results
 * (handing buffers over rather than copying them).
 */
const host = new TaskHost(TASKS);
const scope = /** @type {any} */ (self);
scope.onmessage = (/** @type {MessageEvent} */ e) => {
  host.receive(e.data, (msg, transfer) => scope.postMessage(msg, transfer || []));
};
