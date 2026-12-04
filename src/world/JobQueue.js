/**
 * @typedef {{
 *   key: number,
 *   kind: string,
 *   priority: number,
 *   iter: Iterator<unknown> | null,
 *   start: () => Iterator<unknown>,
 *   finish: () => void,
 *   cancelled: boolean,
 * }} Job
 */

/**
 * Time-budgeted background work. Each job is a resumable iterator; the queue steps jobs in
 * priority order (lower = sooner) until the per-frame budget is used up.
 *
 * A job that has started always finishes before another starts: chunk generation shares
 * scratch buffers, so interleaving two generations would corrupt both.
 */
export class JobQueue {
  constructor() {
    /** @type {Job[]} */
    this.jobs = [];
    /** @type {Job|null} */
    this.current = null;
    this._dirty = false;
    /** Milliseconds spent in the last `run` (for F3). */
    this.lastMs = 0;
    this.completed = 0;
  }

  /** @param {Job} job */
  push(job) {
    this.jobs.push(job);
    this._dirty = true;
  }

  /** Re-sort after priorities changed. */
  markDirty() {
    this._dirty = true;
  }

  /** @returns {number} queued + running */
  get size() {
    return this.jobs.length + (this.current ? 1 : 0);
  }

  /**
   * Drop every job whose predicate returns true (running job included only if not started).
   * @param {(job: Job) => boolean} pred
   */
  cancelWhere(pred) {
    let w = 0;
    for (let i = 0; i < this.jobs.length; i++) {
      const j = this.jobs[i];
      if (pred(j)) j.cancelled = true;
      else this.jobs[w++] = j;
    }
    this.jobs.length = w;
  }

  clear() {
    for (const j of this.jobs) j.cancelled = true;
    this.jobs.length = 0;
    if (this.current) this.current.cancelled = true;
    this.current = null;
  }

  /**
   * Run jobs until the budget is spent.
   * @param {number} budgetMs
   */
  run(budgetMs) {
    const t0 = performance.now();
    const deadline = t0 + budgetMs;
    if (this._dirty) {
      this.jobs.sort(byPriorityDesc);
      this._dirty = false;
    }
    while (performance.now() < deadline) {
      if (!this.current) {
        const next = this.jobs.pop();
        if (!next) break;
        this.current = next;
        next.iter = next.start();
      }
      const job = this.current;
      const r = /** @type {Iterator<unknown>} */ (job.iter).next();
      if (r.done) {
        this.current = null;
        if (!job.cancelled) job.finish();
        this.completed++;
      }
    }
    this.lastMs = performance.now() - t0;
  }

  /** Run everything now (initial load behind the menu fade, tests). */
  flush() {
    while (this.size > 0) this.run(1e9);
  }
}

/** Highest priority value first so `pop()` yields the most urgent job. */
function byPriorityDesc(a, b) {
  return b.priority - a.priority;
}
