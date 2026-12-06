// Mobile/touch checks: fullscreen request, pause button, joystick axes, touch fire, layout.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5231;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
let browser;
let pageErrors = [];
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 390, height: 844, hasTouch: true, mobile: true });
  browser = launched.browser;
  const page = launched.page;
  const context = launched.context;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({ master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true }));
    window.__fsRequested = false;
    try { Element.prototype.requestFullscreen = function () { window.__fsRequested = true; return Promise.resolve(); }; } catch { }
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').tap();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => window.__SUNSET.debugAdvance(0.6));
  await sleep(400);

  const boot = await page.evaluate(() => ({
    isTouch: window.__SUNSET.ui.isTouch,
    touchVisible: !document.getElementById('touch-ui')?.classList.contains('hidden'),
    fullscreenRequested: window.__fsRequested === true,
    pauseButtonVisible: (() => { const el = document.getElementById('btn-touch-pause'); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })(),
    state: window.__SUNSET.state,
  }));
  check('touch controls appear on a mobile device', boot.isTouch && boot.touchVisible);
  check('fullscreen requested when starting on mobile', boot.fullscreenRequested === true, JSON.stringify(boot));
  check('mobile pause button is visible', boot.pauseButtonVisible);

  // ===== joystick axes =====
  const client = await context.newCDPSession(page);
  const stick = await page.evaluate(() => {
    const r = document.getElementById('stick-move').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
  });
  async function drag(dx, dy) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: stick.x, y: stick.y, id: 1 }] });
    await sleep(120);
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: stick.x + dx, y: stick.y + dy, id: 1 }] });
    await sleep(160);
    const axes = await page.evaluate(() => ({ ...window.__SUNSET.input.moveAxes(), touch: { ...window.__SUNSET.input.touchMove } }));
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(120);
    const reset = await page.evaluate(() => ({ ...window.__SUNSET.input.moveAxes() }));
    return { axes, reset };
  }
  const jr = await drag(stick.w * 0.35, 0);
  check('joystick moves right', jr.axes.x > 0.4 && Math.abs(jr.axes.y) < 0.25 && jr.reset.x === 0, JSON.stringify(jr));
  const jl = await drag(-stick.w * 0.35, 0);
  check('joystick moves left', jl.axes.x < -0.4 && Math.abs(jl.axes.y) < 0.25, JSON.stringify(jl));
  const jf = await drag(0, -stick.w * 0.35);
  check('joystick moves forward', jf.axes.y > 0.4 && Math.abs(jf.axes.x) < 0.25, JSON.stringify(jf));
  const jb = await drag(0, stick.w * 0.35);
  check('joystick moves backward', jb.axes.y < -0.4 && Math.abs(jb.axes.x) < 0.25, JSON.stringify(jb));

  // ===== touch look drag =====
  const look = await page.evaluate(() => {
    const r = document.getElementById('touch-look').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, yaw: window.__SUNSET.camera.yaw };
  });
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: look.x, y: look.y, id: 2 }] });
  await sleep(80);
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: look.x + 60, y: look.y, id: 2 }] });
  await sleep(200);
  const lookYaw = await page.evaluate(() => window.__SUNSET.camera.yaw);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('touch look area rotates the camera', Math.abs(lookYaw - look.yaw) > 0.2, `yaw ${look.yaw.toFixed(2)} -> ${lookYaw.toFixed(2)}`);

  // ===== CAR (enter/steal) button =====
  const carSetup = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    g.debugTeleportTo('downtown');
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    if (!v) return { error: 'no car' };
    g.player.setPosition(v.pos.x + 2.1, v.pos.z, Math.PI / 2);
    g.debugAdvance(0.3);
    return { inVehicle: false, carId: id, distance: Math.hypot(g.player.pos.x - v.pos.x, g.player.pos.z - v.pos.z) };
  });
  const carPoint = await page.evaluate(() => {
    const r = document.getElementById('btn-touch-enter').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.touchscreen.tap(carPoint.x, carPoint.y);
  await sleep(900);
  const carResult = await page.evaluate(() => ({ inVehicle: !!window.__SUNSET.player.inVehicle, vehicleId: window.__SUNSET.player.inVehicle?.id }));
  check('touch CAR button enters a nearby vehicle', carSetup.error ? false : carResult.inVehicle === true, JSON.stringify({ carSetup, carResult }));
  await page.evaluate(() => { const g = window.__SUNSET; if (g.player.inVehicle) g.exitVehicle(); });

  // ===== fire button =====
  const shotsBefore = await page.evaluate(() => window.__SUNSET.stats.shotsFired || 0);
  const firePoint = await page.evaluate(() => {
    const r = document.getElementById('btn-touch-fire').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.touchscreen.tap(firePoint.x, firePoint.y);
  await sleep(900);
  const shotsAfter = await page.evaluate(() => window.__SUNSET.stats.shotsFired || 0);
  check('touch FIRE button fires the weapon', shotsAfter > shotsBefore, `${shotsBefore} -> ${shotsAfter}`);
  await page.screenshot({ path: 'shots/mobile-game-new.png' });

  // ===== pause button =====
  const pausePoint = await page.evaluate(() => {
    const r = document.getElementById('btn-touch-pause').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.touchscreen.tap(pausePoint.x, pausePoint.y);
  await sleep(700);
  const paused = await page.evaluate(() => ({ state: window.__SUNSET.state, pauseVisible: !document.getElementById('pause-screen').classList.contains('hidden') }));
  check('mobile pause button pauses the game', paused.state === 'paused' && paused.pauseVisible, JSON.stringify(paused));
  await page.locator('#btn-resume').click();
  await sleep(700);
  const resumed = await page.evaluate(() => ({ state: window.__SUNSET.state, touchVisible: !document.getElementById('touch-ui').classList.contains('hidden') }));
  check('mobile pause menu resume returns to play', resumed.state === 'playing' && resumed.touchVisible, JSON.stringify(resumed));

  check('no page errors on mobile', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors on mobile', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/mobile-final.png' });
} catch (err) {
  console.error('MOBILE FIX TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} mobile checks passed`);
if (failed.length) { console.log(failed); process.exit(1); }
console.log('MOBILE FIX SUITE PASSED');
