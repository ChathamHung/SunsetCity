// Fast visual smoke test: boot, start a session, screenshot, report errors + draw stats.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5201;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
let browser;
let failures = 0;
const logs = [];
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { /* */ }
    await sleep(200);
  }
  const launched = await launch({ headless: true, width: 1280, height: 720 });
  browser = launched.browser;
  const page = launched.page;
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e.stack || e.message)));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  try {
    await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  } catch {
    console.log('BOOT TIMEOUT');
    failures++;
  }
  const bootError = await page.evaluate(() => window.__BOOT_ERROR__ || null);
  if (bootError) { console.log('BOOT ERROR:', bootError); failures++; }
  const state = await page.evaluate(() => window.__SUNSET?.getState?.() || null).catch(() => null);
  console.log('STATE', JSON.stringify(state));
  await page.evaluate(() => window.__SUNSET?.ui?.setLockOverlay?.(false)).catch(() => {});
  await page.screenshot({ path: 'shots/smoke-title.png' });
  if (state && state.state === 'title') {
    await page.locator('#btn-new').click();
    await sleep(2500);
    await page.evaluate(() => window.__SUNSET?.ui?.setLockOverlay(false));
    await page.screenshot({ path: 'shots/smoke-game.png' });
    const s2 = await page.evaluate(() => window.__SUNSET?.getState?.() || null);
    console.log('PLAY', JSON.stringify(s2));
    // look around a little and take a second angle
    await page.evaluate(() => window.__SUNSET?.debugLook?.(1.1, 0.05));
    await sleep(700);
    await page.screenshot({ path: 'shots/smoke-game-2.png' });
  }
  if (logs.length) {
    console.log('--- browser logs ---');
    for (const l of logs.slice(0, 30)) console.log(l);
    if (logs.some((l) => l.includes('pageerror'))) failures++;
  }
  const finalErrors = await page.evaluate(() => window.__SUNSET?.errors || []).catch(() => []);
  if (finalErrors.length) { console.log('GAME ERRORS', finalErrors); failures++; }
} catch (err) {
  console.error('SMOKE FAILED', err);
  failures++;
} finally {
  try { if (browser) await browser.close(); } catch { /* */ }
  server.kill();
}
console.log(failures ? `SMOKE FAILURES: ${failures}` : 'SMOKE OK');
process.exit(failures ? 1 : 0);
