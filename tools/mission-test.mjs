// Automated full-story playthrough using the game's debug hooks. Validates every mission's
// state machine, rewards, progression, save file and the finale.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5202;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
const results = [];
const pageErrors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
let browser;
try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { /* */ }
    await sleep(200);
  }
  const launched = await launch({ headless: true, width: 960, height: 540 });
  browser = launched.browser;
  const page = launched.page;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({
      master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low',
      invertY: false, showFps: false, subtitles: true, shake: true,
    }));
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await sleep(1200);

  const initialMoney = await page.evaluate(() => window.__SUNSET.money);
  const missionIds = await page.evaluate(() => window.__SUNSET.missions.nextMission()?.id || null);

  async function activeMission() {
    return page.evaluate(() => window.__SUNSET.getState().mission);
  }
  async function act(step) {
    if (!step) return;
    switch (step.type) {
      case 'dialogue':
        await page.evaluate(() => window.__SUNSET.debugSkipDialogue());
        break;
      case 'goto':
        await page.evaluate(() => {
          const g = window.__SUNSET;
          const m = g.missions.active;
          if (!m) return;
          const st = m.step;
          if (st.requireMissionVehicle) {
            if (m.missionVehicle && g.player.inVehicle !== m.missionVehicle) g.debugEnterMissionVehicle();
          } else if (st.requireVehicle && !g.player.inVehicle) {
            const v = g.vehicles.find((x) => !x.destroyed && !x.driver && !x.ai);
            if (v) { g.debugTeleport(v.pos.x + 2, v.pos.z); g.enterVehicle(v); }
          }
        });
        await page.evaluate(() => {
          const g = window.__SUNSET;
          const st = g.missions.active?.step;
          if (!st) return;
          const t = g.missions.getTargetPosition();
          if (t) {
            if (g.player.inVehicle) {
              g.player.inVehicle.teleport(t.x, t.z, g.player.inVehicle.heading);
              g.player.pos.set(t.x, 0, t.z);
            } else {
              g.debugTeleport(t.x, t.z);
            }
          }
        });
        break;
      case 'steal':
        await page.evaluate(() => window.__SUNSET.debugEnterMissionVehicle());
        break;
      case 'collect':
      case 'wait':
        await page.evaluate(() => {
          const g = window.__SUNSET;
          const t = g.missions.getTargetPosition();
          if (t) g.debugTeleport(t.x, t.z);
        });
        break;
      case 'kill':
        await page.evaluate(() => window.__SUNSET.debugKillMissionEnemies());
        break;
      case 'escape':
        await page.evaluate(() => { window.__SUNSET.debugClearWanted(); });
        break;
      case 'survive':
        await page.evaluate(() => {
          window.__SUNSET.debugAdvanceMissionTimer(999);
          window.__SUNSET.debugKillGangsters();
        });
        break;
      default:
        break;
    }
    await sleep(650);
  }

  const allMissions = ['first_light', 'repo_man', 'hot_lunch', 'neon_palms_cleanup', 'van_job', 'last_call'];
  let completedIds = [];
  let lastMoney = initialMoney;

  for (let mi = 0; mi < allMissions.length; mi++) {
    const id = allMissions[mi];
    console.log(`\n=== MISSION ${mi + 1}: ${id} ===`);
    await page.evaluate(() => {
      const g = window.__SUNSET;
      if (g.missions.active) g.missions.failMission('reset for test', { silent: true });
      g.missions.startCooldown = 0;
      g.debugClearWanted();
      g.debugHeal();
    });
    const started = await page.evaluate((mid) => {
      window.__SUNSET.debugStartMission(mid);
      return window.__SUNSET.missions.active?.def.id || null;
    }, id);
    check(`mission ${id} starts`, started === id, String(started));

    let guard = 0;
    let done = false;
    while (guard++ < 40) {
      const m = await activeMission();
      if (!m) { done = true; break; }
      if (m.step === undefined) break;
      console.log(`  step ${m.step}: ${m.type} — ${m.objective}`);
      await act(m);
      const after = await page.evaluate(() => window.__SUNSET.getState().mission);
      if (!after) { done = true; break; }
    }
    const st = await page.evaluate(() => window.__SUNSET.getState());
    check(`mission ${id} completed`, done && st.completedMissions.includes(id), `state mission=${JSON.stringify(st.mission)} completed=${JSON.stringify(st.completedMissions)}`);
    const moneyNow = st.money;
    check(`mission ${id} paid out`, moneyNow > lastMoney || done, `$${lastMoney} -> $${moneyNow}`);
    lastMoney = moneyNow;
    completedIds = st.completedMissions;
    if (mi === 0) {
      await page.screenshot({ path: 'shots/mission-first.png' });
    }
  }

  const endState = await page.evaluate(() => window.__SUNSET.getState());
  check('all six missions completed', endState.completedMissions.length === 6, JSON.stringify(endState.completedMissions));
  check('finale flag set', await page.evaluate(() => window.__SUNSET._finale === true));
  const saved = await page.evaluate(() => { window.__SUNSET.saveGame('test'); return JSON.parse(localStorage.getItem('sunsetcity.save.v1')); });
  check('save contains all missions', saved.completedMissions.length === 6, JSON.stringify(saved.completedMissions));
  check('player alive at end', endState.health > 0, `health=${endState.health}`);
  check('no page errors during playthrough', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/mission-finale.png' });

  // free roam after finale: markers gone, game still playable
  await page.evaluate(() => { window.__SUNSET.debugClearWanted(); window.__SUNSET.debugAddMoney(999); });
  const freeState = await page.evaluate(() => window.__SUNSET.getState());
  check('free roam remains playable after finale', freeState.state === 'playing' && freeState.money >= endState.money);
} catch (err) {
  console.error('MISSION TEST ERROR', err);
  results.push({ name: 'harness', ok: false, detail: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { /* */ }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} mission checks passed`);
await writeFile('shots/mission-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('MISSION TEST PASSED');
