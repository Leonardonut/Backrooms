import { CONFIG } from '../config.js';
import { TaskHost } from './taskHost.js';
import { TASKS } from './tasks.js';
import { WorkerPool, workerCount } from './WorkerPool.js';

/**
 * The game's worker pool: module Web Workers running src/workers/worker.js, sized to the CPU
 * (config `workers`). Where workers aren't available, the same tasks run on the main thread.
 * @returns {WorkerPool}
 */
export function createGamePool() {
  const size = workerCount(CONFIG.workers);
  const factory = typeof Worker !== 'undefined' && size > 0
    ? () => /** @type {any} */ (new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'level0' }))
    : null;
  return new WorkerPool({ size, factory, host: new TaskHost(TASKS) });
}
