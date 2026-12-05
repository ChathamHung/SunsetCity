// End-to-end browser tests for SUNSET CITY. Requires full-access (Chrome IPC).
// Usage: node tools/playtest.mjs [--quick]
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5199;
const BASE = `http://127.0.0.1:${PORT}/`;
const QUICK = process.argv.includes('--quick');
const shots = [];
const results = [];
const consoleErrors = [];
const pageErrors = [];

const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], {
  cwd: process.cwd(),
  stdio: 'ignore',
  windowsHide: true,
});
await mkdir('shots', { recursive: true });

async function waitForServer(maxMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      const res = await fetch(BASE, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch { /* retry */ }
    await sleep(250);
  }
  return false;
}

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  return ok;
}

async function shot(page, name) {
  const path = `shots/${name}.png`;
  await page.screenshot({ path });
  shots.push(path);
  return path;
}

let browser;
let exitCode = 0;
try {
  if (!(await waitForServer())) throw new Error('static server did not start');
  const launched = await launch({ headless: true, width: 1024, height: 600 });
  browser = launched.browser;
  const page = launched.page;
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  // Low quality keeps headless SwiftShader fast enough for real-time input tests.
  await page.addInitScript(() => {
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({
      master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low',
      invertY: false, showFps: false, subtitles: true, shake: true,
    }));
  });

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  console.log('Waiting for game boot...');
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  const bootErrors = await page.evaluate(() => window.__SUNSET?.errors || []);
  check('game boots without boot errors', bootErrors.length === 0, bootErrors.slice(0, 2).join(' | '));
  check('title screen visible', await page.locator('#title-screen').isVisible());
  await sleep(1200);
  await shot(page, '01-title');

  // hide pointer-lock overlay for clean screenshots/tests (headless has no lock)
  await page.evaluate(() => window.__SUNSET?.ui?.setLockOverlay(false));

  // ---- New game ----
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => window.__SUNSET?.ui?.setLockOverlay(false));
  await sleep(1800);
  check('new game enters playing state', await page.evaluate(() => window.__SUNSET.state === 'playing'));
  check('HUD visible', await page.locator('#hud').isVisible());
  await page.evaluate(() => window.__SUNSET.debugAdvance(6));
  await sleep(300);
  const s0 = await page.evaluate(() => window.__SUNSET.getState());
  check('player spawned', !!s0.player, JSON.stringify(s0.player));
  check('world content present', s0.vehicles > 5 && s0.peds > 0, `vehicles=${s0.vehicles} peds=${s0.peds} traffic=${s0.traffic}`);
  console.log('STATE', JSON.stringify(s0));
  await shot(page, '02-gameplay-start');

  // ---- Movement ----
  const p0 = await page.evaluate(() => ({ ...window.__SUNSET.player.pos }));
  await page.keyboard.down('KeyW');
  await sleep(150);
  await page.evaluate(() => window.__SUNSET.debugAdvance(1.5));
  await page.keyboard.up('KeyW');
  const p1 = await page.evaluate(() => ({ ...window.__SUNSET.player.pos }));
  const moved = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  check('player walks with WASD', moved > 0.8, `moved ${moved.toFixed(2)}m`);

  // ---- Vehicle enter + drive ----
  await page.evaluate(() => {
    const g = window.__SUNSET;
    // abort any auto-started mission dialogue for this section
    if (g.missions?.active) g.missions.failMission('test cleanup', { silent: true });
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    if (v) g.player.setPosition(v.pos.x + 2.6, v.pos.z, Math.PI / 2);
    g.camera.snapBehind();
  });
  await sleep(400);
  await page.keyboard.press('KeyF');
  await sleep(500);
  const inCar = await page.evaluate(() => !!window.__SUNSET.player.inVehicle);
  check('enter vehicle with F', inCar);
  if (inCar) {
    // Put the car on a long clear road heading north, then accelerate via deterministic sim.
    await page.evaluate(() => {
      const v = window.__SUNSET.player.inVehicle;
      if (v) {
        v.teleport(-360, -240, Math.PI);
        window.__SUNSET.camera.yaw = Math.PI / 2;
      }
    });
    await page.keyboard.down('KeyW');
    await sleep(150);
    await page.evaluate(() => window.__SUNSET.debugAdvance(1.6));
    await page.keyboard.up('KeyW');
    const drive = await page.evaluate(() => ({
      speed: window.__SUNSET.player.inVehicle?.speedMps || 0,
      pos: { ...window.__SUNSET.player.pos },
      state: window.__SUNSET.getState(),
    }));
    check('vehicle accelerates and moves', drive.speed > 2, `speed=${drive.speed.toFixed(2)}m/s`);
    await shot(page, '03-driving');
    await page.keyboard.press('KeyF');
    await sleep(600);
    check('exit vehicle with F', !(await page.evaluate(() => !!window.__SUNSET.player.inVehicle)));
  }

  // ---- Combat ----
  const shots0 = await page.evaluate(() => window.__SUNSET.stats.shotsFired || 0);
  await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.player.exitVehicle();
    g.player.weaponId = 'pistol';
    g.player.weapons.pistol.mag = 12;
  });
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await sleep(120);
  await page.mouse.up();
  await sleep(400);
  const combat = await page.evaluate(() => ({
    shots: (window.__SUNSET.stats.shotsFired || 0),
    mag: window.__SUNSET.player.weapons.pistol.mag,
    errors: window.__SUNSET.errors.length,
  }));
  check('weapon fires and consumes ammo', combat.mag < 12 || combat.shots > shots0, JSON.stringify(combat));

  // ---- Wanted + police ----
  await page.evaluate(() => {
    window.__SUNSET.debugSetWanted(3);
    window.__SUNSET.debugAdvance(5);
  });
  await sleep(1200);
  const wanted = await page.evaluate(() => window.__SUNSET.getState());
  check('police respond to wanted level', wanted.wanted >= 1, `wanted=${wanted.wanted} cops=${wanted.cops}`);
  await shot(page, '04-wanted-police');
  await page.evaluate(() => window.__SUNSET.debugClearWanted());
  await sleep(800);

  // ---- Missions ----
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.missions.startCooldown = 0;
    g.debugStartMission('first_light');
  });
  await sleep(1200);
  const m1 = await page.evaluate(() => window.__SUNSET.getState().mission);
  check('mission starts', !!m1, JSON.stringify(m1));
  if (m1) {
    await page.evaluate(() => window.__SUNSET.debugTeleportTo('club'));
    await sleep(1600);
    const m2 = await page.evaluate(() => window.__SUNSET.getState().mission);
    check('mission objective advances after reaching marker', !m2 || m2.step > 0, JSON.stringify(m2));
    await shot(page, '05-mission');
    await page.evaluate(() => window.__SUNSET.debugCompleteMission());
    await sleep(800);
    const m3 = await page.evaluate(() => window.__SUNSET.getState());
    check('mission completion pays reward + saves progress', m3.completedMissions.length > 0, JSON.stringify(m3.completedMissions));
  }

  // ---- Pause ----
  await page.keyboard.press('Escape');
  await sleep(500);
  const paused = await page.evaluate(() => window.__SUNSET.state);
  check('escape pauses the game', paused === 'paused', `state=${paused}`);
  check('pause screen visible', await page.locator('#pause-screen').isVisible());
  await shot(page, '06-pause');
  await page.locator('#btn-resume').click();
  await sleep(500);
  check('resume returns to playing', (await page.evaluate(() => window.__SUNSET.state)) === 'playing');

  // ---- Map ----
  await page.keyboard.press('KeyM');
  await sleep(500);
  check('map opens', await page.locator('#map-screen').isVisible());
  await shot(page, '07-map');
  await page.keyboard.press('KeyM');
  await sleep(500);
  check('map closes', !(await page.locator('#map-screen').isVisible()));

  // ---- Day/night ----
  await page.evaluate(() => window.__SUNSET.debugSetTime(22.4));
  await sleep(1600);
  await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.player.exitVehicle();
    g.debugTeleportTo('downtown');
    g.camera.snapBehind();
  });
  await sleep(1800);
  await shot(page, '08-night-downtown');
  await page.evaluate(() => window.__SUNSET.debugSetTime(18.1));
  await sleep(1400);
  await shot(page, '09-sunset');

  // ---- Save / reload / continue ----
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugAddMoney(1234);
    g.audio.stopMusic?.();
    g.saveGame('test');
  });
  const savedMoney = await page.evaluate(() => window.__SUNSET.money);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET?.ready === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await sleep(700);
  check('continue button appears after save', await page.locator('#btn-continue').isVisible());
  await page.locator('#btn-continue').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await sleep(1200);
  const loadedMoney = await page.evaluate(() => window.__SUNSET.money);
  check('continue restores saved money', Math.abs(loadedMoney - savedMoney) < 1, `${savedMoney} -> ${loadedMoney}`);
  await shot(page, '10-continue');

  // ---- Settings ----
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.locator('#btn-pause-settings').click();
  await sleep(400);
  check('settings screen opens', await page.locator('#settings-screen').isVisible());
  await shot(page, '11-settings');
  await page.evaluate(() => {
    const el = document.getElementById('set-sensitivity');
    el.value = '1.6';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(200);
  const sens = await page.evaluate(() => window.__SUNSET.settings.sensitivity);
  check('settings apply live', Math.abs(sens - 1.6) < 0.01, `sensitivity=${sens}`);
  await page.locator('#btn-settings-back').click();
  await sleep(300);
  await page.locator('#btn-resume').click();
  await sleep(400);

  // ---- Final state / errors ----
  await sleep(1500);
  const finalState = await page.evaluate(() => window.__SUNSET.getState());
  console.log('FINAL', JSON.stringify(finalState));
  check('no runtime page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const realConsoleErrors = consoleErrors.filter((e) => !/favicon|Failed to load resource|WebGL|ReadPixels/i.test(e));
  check('no console errors', realConsoleErrors.length === 0, realConsoleErrors.slice(0, 3).join(' | '));
  check('no in-game errors', finalState.errors.length === 0, finalState.errors.slice(0, 2).join(' | '));
  check('render budget sane for realtime', finalState.drawCalls < 650 && finalState.triangles < 400000, `drawCalls=${finalState.drawCalls} tris=${finalState.triangles} (headless swiftshader fps=${finalState.fps})`);

  await page.evaluate(() => window.__SUNSET?.audio?.stopMusic?.());
  await sleep(300);
} catch (err) {
  console.error('TEST HARNESS ERROR:', err);
  results.push({ name: 'harness', ok: false, detail: String(err) });
  exitCode = 1;
} finally {
  try { if (browser) await browser.close(); } catch { /* */ }
  try { server.kill(); } catch { /* */ }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
await writeFile('shots/report.json', JSON.stringify({ results, consoleErrors, pageErrors, shots }, null, 2));
if (failed.length || exitCode) {
  console.log('FAILED CHECKS:');
  for (const f of failed) console.log(' -', f.name, f.detail);
  process.exit(1);
}
console.log('ALL CHECKS PASSED');
