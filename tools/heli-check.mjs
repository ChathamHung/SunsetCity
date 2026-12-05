// High-wanted response check: helicopter spawns, police engage, no errors.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5213;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 960, height: 540 });
  browser = launched.browser;
  const page = launched.page;
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    sessionStorage.setItem('__heli_init', '1');
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({
      master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true,
    }));
    localStorage.removeItem('sunsetcity.save.v1');
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.ui.setLockOverlay(false);
    if (g.missions.active) g.missions.failMission('test', { silent: true });
    g.debugTeleportTo('downtown');
    g.debugHeal();
    g.debugSetWanted(5);
    g.debugAdvance(8);
  });
  await sleep(500);
  const state = await page.evaluate(() => {
    const g = window.__SUNSET;
    return {
      wanted: g.wanted.level,
      cops: g.wanted.cops.length,
      copCars: g.wanted.copCars.length,
      heli: !!g.wanted.heli,
      heliPos: g.wanted.heli ? g.wanted.heli.group.position.toArray().map((n) => Math.round(n)) : null,
      health: g.player.health,
      siren: g.audio.ready,
      errors: g.errors,
    };
  });
  console.log('RESPONSE', JSON.stringify(state));
  await page.evaluate(() => {
    const g = window.__SUNSET;
    // look up toward the helicopter from the street
    const h = g.wanted.heli;
    if (h) {
      const dx = h.group.position.x - g.player.pos.x;
      const dz = h.group.position.z - g.player.pos.z;
      g.camera.yaw = Math.atan2(-dx, -dz);
      g.camera.pitch = -0.25;
      g.debugAdvance(0.4);
    }
  });
  await sleep(400);
  await page.screenshot({ path: 'shots/heli-chase.png' });
  // stand still for a moment and confirm police apply pressure
  await page.evaluate(() => window.__SUNSET.debugAdvance(6));
  const after = await page.evaluate(() => ({ health: window.__SUNSET.player.health, state: window.__SUNSET.state, wanted: window.__SUNSET.wanted.level, errors: window.__SUNSET.errors }));
  console.log('AFTER', JSON.stringify(after));
  console.log('PAGE ERRORS', pageErrors);
  const ok = state.heli && state.wanted >= 4 && state.copCars >= 2 && pageErrors.length === 0 && after.errors.length === 0;
  console.log(ok ? 'HELI/POLICE OK' : 'HELI/POLICE FAIL');
  process.exitCode = ok ? 0 : 1;
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
