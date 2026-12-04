import { parentPort } from 'node:worker_threads';
import { TaskHost } from '../../src/workers/taskHost.js';
import { TASKS } from '../../src/workers/tasks.js';
import { TEST_TASKS } from './testTasks.js';

/** Node worker-thread twin of src/workers/worker.js (same host, same tasks, plus test ones). */
const host = new TaskHost({ ...TASKS, ...TEST_TASKS });
const port = /** @type {import('node:worker_threads').MessagePort} */ (parentPort);
port.on('message', (msg) => host.receive(msg, (m, transfer) => port.postMessage(m, transfer || [])));
