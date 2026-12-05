// Visual QA capture: boots the game, opens a session, captures framing shots.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5204;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots/qa', { recursive: true });
let browser;
const snap = async (page, name) => { await page.screenshot({ path: `shots/qa/${name}.png` }); console.log('shot', name); };
const look = async (page, dx, dz, pitch = 0.16) => {
  await page.evaluate(({ dx, dz, pitch }) => {
    const g = window.__SUNSET;
    const yaw = Math.atan2(-dx, -dz);
    g.camera.yaw = yaw;
    g.camera.pitch = pitch;
    g.camera.lastMouseInput = 0;
    g.debugAdvance(0.5);
  }, { dx, dz, pitch });
};
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const { browser: b, page } = await launch({ headless: true, width: 1280, height: 720 });
  browser = b;
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await sleep(900);
  await snap(page, '01-title');
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(2); });
  await sleep(500);
  await snap(page, '02-spawn');

  // look at the safehouse mission marker
  await look(page, -392 + 369.6, -300 + 300, 0.22);
  await sleep(300);
  await snap(page, '03-mission-marker');

  // sunset street
  await look(page, 1, 0, 0.12);
  await sleep(300);
  await snap(page, '04-sunset-street');

  // downtown plaza
  await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    g.debugTeleportTo('downtown');
    if (g.missions.active) g.missions.failMission('qa', { silent: true });
  });
  await look(page, 0.6, 0.8, 0.16);
  await sleep(300);
  await snap(page, '05-downtown');

  // aiming pose
  await page.evaluate(() => { window.__SUNSET.input.mouse.right = true; window.__SUNSET.debugAdvance(0.6); });
  await sleep(400);
  await snap(page, '06-aiming');
  await page.evaluate(() => { window.__SUNSET.input.mouse.right = false; });

  // night downtown
  await page.evaluate(() => { window.__SUNSET.debugSetTime(21.6); window.__SUNSET.debugAdvance(0.6); });
  await look(page, -0.6, 0.4, 0.14);
  await sleep(500);
  await snap(page, '07-night');

  // neon strip at night
  await page.evaluate(() => { window.__SUNSET.debugTeleportTo('club'); window.__SUNSET.debugAdvance(0.4); });
  await look(page, 1, 0.25, 0.12);
  await sleep(400);
  await snap(page, '08-neon-strip-night');

  // beach sunset
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugSetTime(18.15);
    g.debugTeleportTo('beach');
    g.debugAdvance(0.4);
  });
  await look(page, 0.5, 0.35, 0.1);
  await sleep(400);
  await snap(page, '09-beach');

  // driving along a clear avenue
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugTeleport(-360, -120);
    const id = g.debugSpawnVehicle('comet');
    const v = g.vehicles.find((x) => x.id === id);
    if (v) {
      v.teleport(-360, -120, Math.PI);
      g.player.setPosition(-360 + 2.5, -120, Math.PI / 2);
      g.enterVehicle(v);
      g.camera.yaw = v.heading + Math.PI;
      g.camera.pitch = 0.17;
    }
  });
  await page.keyboard.down('KeyW');
  await page.evaluate(() => window.__SUNSET.debugAdvance(1.8));
  await page.keyboard.up('KeyW');
  await sleep(400);
  await snap(page, '10-driving');
  const driveState = await page.evaluate(() => {
    const g = window.__SUNSET;
    const v = g.player.inVehicle;
    return { speed: v?.speedMps, cam: g.camera.camera.position.toArray(), model: v?.model };
  });
  console.log('DRIVE', JSON.stringify(driveState));

  // wanted / police chase
  await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    g.debugTeleport(-10, -130);
    g.debugSetWanted(4);
    g.debugAdvance(8);
  });
  await page.evaluate(() => {
    const g = window.__SUNSET;
    const cop = g.wanted.copCars[0] || g.wanted.cops[0];
    if (cop) {
      const dx = cop.pos.x - g.player.pos.x;
      const dz = cop.pos.z - g.player.pos.z;
      g.camera.yaw = Math.atan2(-dx, -dz);
      g.camera.pitch = 0.14;
    }
    g.debugAdvance(0.5);
  });
  await sleep(500);
  await snap(page, '11-wanted');
  const wstate = await page.evaluate(() => window.__SUNSET.getState());
  console.log('WANTED STATE', JSON.stringify({ wanted: wstate.wanted, cops: wstate.cops, errors: wstate.errors }));

  // map screen
  await page.evaluate(() => window.__SUNSET.debugClearWanted());
  await page.keyboard.press('KeyM');
  await sleep(700);
  await snap(page, '12-map');
  await page.keyboard.press('KeyM');
  await sleep(400);

  // pause + settings
  await page.keyboard.press('Escape');
  await sleep(500);
  await snap(page, '13-pause');
  await page.locator('#btn-pause-settings').click();
  await sleep(400);
  await snap(page, '14-settings');
  await page.locator('#btn-settings-back').click();
  await page.locator('#btn-resume').click();
  await sleep(400);

  // mission HUD + marker
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.missions.startCooldown = 0;
    g.debugStartMission('neon_palms_cleanup');
    g.debugTeleportTo('alley');
    g.camera.yaw = Math.PI * 0.55;
    g.camera.pitch = 0.2;
    g.debugAdvance(0.6);
  });
  await sleep(500);
  await snap(page, '15-mission-hud');

  // death screen
  await page.evaluate(() => window.__SUNSET.debugKillPlayer());
  await sleep(900);
  await snap(page, '16-death');

  const state = await page.evaluate(() => window.__SUNSET.getState());
  console.log('QA STATE', JSON.stringify(state));
  console.log('ERRORS', JSON.stringify(await page.evaluate(() => window.__SUNSET.errors)));
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
