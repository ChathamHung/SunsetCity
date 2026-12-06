// Bootstraps the game, runs the frame loop, surfaces fatal errors on screen.
import { Game } from './game.js';

const canvas = document.getElementById('game');

let game;
try {
  game = new Game(canvas);
} catch (err) {
  console.error('Failed to construct game', err);
  const status = document.getElementById('load-status');
  if (status) status.textContent = 'FAILED TO START — SEE CONSOLE';
  throw err;
}
window.__SUNSET = game;
window.__SUNSET_READY__ = false;

let last = performance.now();
let rafId = 0;
let errorCount = 0;
let lastError = '';

function loop(now) {
  const rawDt = Math.max(0.0001, (now - last) / 1000);
  const dt = Math.min(0.05, rawDt);
  last = now;
  if (rawDt > 1.2) game.noteLongFrame?.(rawDt);
  // Real wall-clock frame rate (exponential average), separate from clamped sim time.
  game._fpsFrames = (game._fpsFrames || 0) + 1;
  game._fpsElapsed = (game._fpsElapsed || 0) + rawDt;
  if (game._fpsElapsed >= 0.5) {
    game.realFps = game._fpsFrames / game._fpsElapsed;
    game._fpsFrames = 0;
    game._fpsElapsed = 0;
  }
  try {
    game.update(dt);
    game.engine.render();
    game.ui.fpsUpdate(dt);
    window.__SUNSET_READY__ = !!game.ready;
  } catch (err) {
    errorCount++;
    const msg = String(err && err.stack ? err.stack : err);
    if (msg !== lastError) {
      lastError = msg;
      console.error('Frame error:', err);
      game.errors?.push('frame: ' + String(err));
      if (errorCount > 6) {
        console.error('Too many frame errors, stopping loop for safety.');
        return;
      }
    }
  }
  game.input.endFrame();
  rafId = requestAnimationFrame(loop);
}

requestAnimationFrame(loop);

game.boot().then(() => {
  window.__SUNSET_READY__ = true;
  console.log('[SUNSET CITY] ready', game.getState());
}).catch((err) => {
  console.error('BOOT FAILED', err);
  window.__BOOT_ERROR__ = String(err && err.stack ? err.stack : err);
  const status = document.getElementById('load-status');
  const pct = document.getElementById('load-pct');
  if (status) status.textContent = 'THE CITY FAILED TO LOAD — SEE CONSOLE';
  if (pct) pct.textContent = 'ERROR';
  game.errors?.push('boot: ' + String(err));
});

// expose a tiny lifecycle hook for automated tests
window.__SUNSET_DESTROY__ = () => {
  cancelAnimationFrame(rafId);
  try { game.audio.dispose(); } catch { /* */ }
};
