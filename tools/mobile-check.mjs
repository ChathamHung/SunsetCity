// Mobile/touch layout check: touch UI appears, boot + new game works, no errors.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5214;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const { browser: b, page } = await launch({ headless: true, width: 390, height: 844, hasTouch: true, mobile: true });
  browser = b;
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack || e.message)));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  console.log('touch device detected:', await page.evaluate(() => window.__SUNSET.ui.isTouch));
  await page.screenshot({ path: 'shots/mobile-title.png' });
  await page.locator('#btn-new').tap();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => window.__SUNSET.debugAdvance(1));
  await sleep(500);
  // tap the FIRE button and make sure the touch gesture fires the weapon
  const beforeShots = await page.evaluate(() => window.__SUNSET.stats.shotsFired || 0);
  const firePoint = await page.evaluate(() => {
    const r = document.getElementById('btn-touch-fire').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.touchscreen.tap(firePoint.x, firePoint.y);
  await sleep(900);
  const info = await page.evaluate(() => ({
    touchVisible: !document.getElementById('touch-ui').classList.contains('hidden'),
    state: window.__SUNSET.state,
    errors: window.__SUNSET.errors,
    uiTouch: window.__SUNSET.ui.isTouch,
    shots: window.__SUNSET.stats.shotsFired || 0,
  }));
  console.log('MOBILE', JSON.stringify(info), 'beforeShots', beforeShots);
  await page.screenshot({ path: 'shots/mobile-game.png' });
  console.log('page errors', errors);
  const ok = info.touchVisible && info.state === 'playing' && info.shots > beforeShots && errors.length === 0;
  console.log(ok ? 'MOBILE OK' : 'MOBILE FAIL');
  process.exitCode = ok ? 0 : 1;
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
