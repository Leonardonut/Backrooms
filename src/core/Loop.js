import { CONFIG } from '../config.js';

/**
 * Fixed-timestep loop: simulation always advances in exact 1/60 s steps (deterministic feel,
 * stable collision), rendering happens once per animation frame with an interpolation alpha.
 */
export class Loop {
  /**
   * @param {{ update: (dt: number) => void, render: (alpha: number, frameDt: number) => void }} hooks
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.step = 1 / CONFIG.loop.stepHz;
    this.accumulator = 0;
    this.last = 0;
    this.running = false;
    this.rafId = 0;
    /** Wall-clock ms spent on the last frame (for F3 and auto-quality). */
    this.frameMs = 16.7;
    this.fps = 60;
    this._fpsFrames = 0;
    this._fpsTime = 0;
    this._frame = this._frame.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this._frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  /** Drop accumulated time (after a pause or a long synchronous load) so we don't fast-forward. */
  resetClock() {
    this.last = performance.now();
    this.accumulator = 0;
  }

  /** @param {number} now */
  _frame(now) {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this._frame);
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > CONFIG.loop.maxFrameSeconds) dt = CONFIG.loop.maxFrameSeconds;
    if (dt < 0) dt = 0;

    this.frameMs = this.frameMs * 0.9 + dt * 1000 * 0.1;
    this._fpsFrames++;
    this._fpsTime += dt;
    if (this._fpsTime >= 0.5) {
      this.fps = this._fpsFrames / this._fpsTime;
      this._fpsFrames = 0;
      this._fpsTime = 0;
    }

    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= this.step && steps < CONFIG.loop.maxSubSteps) {
      this.hooks.update(this.step);
      this.accumulator -= this.step;
      steps++;
    }
    if (steps === CONFIG.loop.maxSubSteps) this.accumulator = 0;
    this.hooks.render(this.accumulator / this.step, dt);
  }
}
