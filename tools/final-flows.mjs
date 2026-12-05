// Final-flow E2E: quit-to-title, new game reset, photo mode, death during mission, settings persistence.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5212;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
const results = [];
const pageErrors = [];
const check = (n, ok, d = '') => { results.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 960, height: 540 });
  browser = launched.browser;
  const page = launched.page;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    // seed only on the first navigation, so reloads can validate persistence
    if (!sessionStorage.getItem('__e2e_final_init')) {
      sessionStorage.setItem('__e2e_final_init', '1');
      localStorage.clear();
      localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({
        master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true,
      }));
    }
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(1); });

  // ---- photo mode ----
  await page.keyboard.press('KeyP');
  await sleep(400);
  let st = await page.evaluate(() => window.__SUNSET.state);
  check('photo mode toggles on with P', st === 'photo', st);
  check('HUD hidden in photo mode', await page.locator('#hud').isHidden());
  await page.keyboard.press('KeyP');
  await sleep(400);
  check('photo mode exits with P', (await page.evaluate(() => window.__SUNSET.state)) === 'playing');

  // ---- complete mission 1 via debug then quit to title ----
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.missions.startCooldown = 0;
    g.debugStartMission('first_light');
    for (let i = 0; i < 8; i++) {
      g.debugAdvance(0.3);
      g.debugSkipDialogue();
      if (g.missions.active?.step?.type === 'goto' && g.missions.active.step.requireVehicle) {
        g.debugEnterMissionVehicle?.();
      }
    }
    // force completion for the save-flow test
    if (g.missions.active) g.missions.completeMission();
    g.saveGame('test');
  });
  const saveState = await page.evaluate(() => window.__SUNSET.getState());
  check('progress saves after mission', saveState.completedMissions.includes('first_light'), JSON.stringify(saveState.completedMissions));

  await page.keyboard.press('Escape');
  await sleep(400);
  await page.locator('#btn-quit').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'title', null, { timeout: 20000 });
  await sleep(400);
  check('quit to title works', true);
  check('continue button visible after progress', await page.locator('#btn-continue').isVisible());
  await page.screenshot({ path: 'shots/final-title-continue.png' });

  // ---- new game reset ----
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(0.5); });
  const fresh = await page.evaluate(() => window.__SUNSET.getState());
  check('new game resets money', fresh.money === 500, `$${fresh.money}`);
  check('new game resets mission progress', fresh.completedMissions.length === 0, JSON.stringify(fresh.completedMissions));
  check('new game starts near the first marker', fresh.nextMission === 'first_light', fresh.nextMission);

  // ---- settings persist ----
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.locator('#btn-pause-settings').click();
  await sleep(300);
  await page.selectOption('#set-quality', 'medium');
  await page.evaluate(() => {
    const el = document.getElementById('set-fov');
    el.value = '88';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  const settingsNow = await page.evaluate(() => ({ ...window.__SUNSET.settings, quality: window.__SUNSET.engine.qualityName }));
  check('quality setting applies to engine', settingsNow.quality === 'medium', settingsNow.quality);
  check('fov setting applies', await page.evaluate(() => Math.round(window.__SUNSET.engine.camera.fov)) === 88);
  await page.locator('#btn-settings-back').click();
  await sleep(200);
  await page.locator('#btn-resume').click();
  await sleep(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET?.ready === true, null, { timeout: 120000 });
  const persisted = await page.evaluate(() => ({ quality: window.__SUNSET.settings.quality, fov: window.__SUNSET.settings.fov }));
  check('settings persist across reload', persisted.quality === 'medium' && Math.round(persisted.fov) === 88, JSON.stringify(persisted));

  // ---- death during a mission ----
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-continue').click().catch(() => {});
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 }).catch(() => {});
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.ui.setLockOverlay(false);
    g.missions.startCooldown = 0;
    g.debugStartMission('repo_man');
    g.debugAdvance(0.3);
    g.debugKillPlayer();
  });
  await sleep(700);
  check('death during mission shows wasted', (await page.evaluate(() => window.__SUNSET.state)) === 'dead');
  await page.locator('#btn-respawn').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 20000 });
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(1); });
  const afterRespawn = await page.evaluate(() => window.__SUNSET.getState());
  check('mission fails after death and can be retried', afterRespawn.mission === null && !!afterRespawn.nextMission, JSON.stringify({ mission: afterRespawn.mission, next: afterRespawn.nextMission }));
  check('player is not stuck in a vehicle after death', afterRespawn.inVehicle === null);

  check('no page errors during final flows', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: 'shots/final-state.png' });
} catch (err) {
  console.error('FINAL FLOW ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} final-flow checks passed`);
await writeFile('shots/final-flows-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('FINAL FLOW TEST PASSED');
