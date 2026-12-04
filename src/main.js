import './ui/styles.css';
import { Game } from './core/Game.js';

/**
 * Bootstrap only: create the game and surface a readable error if WebGL is unavailable.
 */
function main() {
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('game-canvas'));
  const uiRoot = /** @type {HTMLElement} */ (document.getElementById('ui-root'));
  try {
    const game = new Game(canvas, uiRoot);
    game.boot();
    // Exposed for the headless smoke test and for poking at things from devtools.
    /** @type {any} */ (window).__level0 = game;
  } catch (err) {
    console.error(err);
    uiRoot.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'fatal';
    box.textContent = 'LEVEL 0 could not start: WebGL is unavailable or was blocked. ' +
      'Try enabling hardware acceleration in your browser settings.';
    uiRoot.appendChild(box);
  }
}

main();
