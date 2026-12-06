// v1.2 mobile: redesigned touch layout, driving with the joystick, RUN toggle,
// tap-minimap-opens-map, map close button, in-vehicle firing and PAUSE/fullscreen.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5242;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
const results = [];
const pageErrors = [];
const check = (n, ok, d = '') => { results.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 390, height: 844, hasTouch: true, mobile: true });
  browser = launched.browser;
  const { page, context } = launched;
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
  await page.evaluate(() => { const g = window.__SUNSET; g.ui.setLockOverlay(false); g.debugAdvance(0.5); if (g.missions.active) g.missions.failMission('qa', { silent: true }); g.debugClearWanted(); });
  await sleep(300);

  const layout = await page.evaluate(() => {
    const rect = (id) => { const el = document.getElementById(id); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, top: r.top }; };
    return {
      touch: window.__SUNSET.ui.isTouch,
      fullscreen: window.__fsRequested,
      run: rect('btn-touch-sprint'), jump: rect('btn-touch-jump'), map: rect('btn-touch-map'),
      fire: rect('btn-touch-fire'), aim: rect('btn-touch-aim'), car: rect('btn-touch-enter'),
      stick: rect('stick-move'), w: innerWidth, h: innerHeight,
      hint: !document.getElementById('minimap-tap-hint').classList.contains('hidden'),
      minimap: rect('minimap-wrap'),
    };
  });
  check('mobile fullscreen + touch UI still active', layout.touch && layout.fullscreen);
  check('RUN and JUMP are on the left movement side', layout.run.x < layout.w * 0.5 && layout.jump.x < layout.w * 0.5, JSON.stringify({ run: layout.run, jump: layout.jump, w: layout.w }));
  check('FIRE/AIM/CAR are on the right action side', layout.fire.x > layout.w * 0.55 && layout.aim.x > layout.w * 0.5 && layout.car.x > layout.w * 0.5, JSON.stringify({ fire: layout.fire, aim: layout.aim, car: layout.car }));
  check('minimap has a TAP FOR MAP hint', layout.hint === true);
  await page.screenshot({ path: 'shots/v12-mobile-layout.png' });

  // ---------- tap minimap opens map, not fire ----------
  const shotsBefore = await page.evaluate(() => window.__SUNSET.stats.shotsFired || 0);
  await page.touchscreen.tap(layout.minimap.x, layout.minimap.y);
  await sleep(700);
  const mapOpen = await page.evaluate(() => ({ state: window.__SUNSET.state, visible: !document.getElementById('map-screen').classList.contains('hidden'), closeVisible: (() => { const r = document.getElementById('map-close').getBoundingClientRect(); return r.width > 0 && r.height > 0; })() }));
  const shotsAfter = await page.evaluate(() => window.__SUNSET.stats.shotsFired || 0);
  check('tapping the minimap opens the city map instead of firing', mapOpen.state === 'map' && mapOpen.visible && shotsAfter === shotsBefore, JSON.stringify({ mapOpen, shotsBefore, shotsAfter }));
  check('mobile map has a visible close button', mapOpen.closeVisible);
  await page.locator('#map-close').tap();
  await sleep(600);
  const mapClosed = await page.evaluate(() => ({ state: window.__SUNSET.state, touch: !document.getElementById('touch-ui').classList.contains('hidden') }));
  check('map close button returns to touch play', mapClosed.state === 'playing' && mapClosed.touch, JSON.stringify(mapClosed));

  // ---------- RUN toggle ----------
  await page.locator('#btn-touch-sprint').tap();
  await sleep(150);
  const sprintOn = await page.evaluate(() => ({ held: window.__SUNSET.input.sprintHeld(), active: document.getElementById('btn-touch-sprint').classList.contains('active') }));
  check('RUN is a working one-tap sprint toggle', sprintOn.held && sprintOn.active, JSON.stringify(sprintOn));

  const client = await context.newCDPSession(page);
  const stick = await page.evaluate(() => { const r = document.getElementById('stick-move').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const dragStart = async (dx, dy) => {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: stick.x, y: stick.y, id: 1 }] });
    await sleep(80);
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: stick.x + dx, y: stick.y + dy, id: 1 }] });
  };
  const dragEnd = async () => { await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };

  const runTest = await page.evaluate(() => ({ x: window.__SUNSET.player.pos.x, z: window.__SUNSET.player.pos.z }));
  await dragStart(0, -40);
  await sleep(800);
  const runState = await page.evaluate(() => ({ sprinting: window.__SUNSET.player.sprinting, moving: window.__SUNSET.player.moveSpeed, x: window.__SUNSET.player.pos.x, z: window.__SUNSET.player.pos.z, held: window.__SUNSET.input.sprintHeld() }));
  await dragEnd();
  check('holding the joystick forward while RUN is on actually sprints', runState.held && runState.sprinting && Math.hypot(runState.x - runTest.x, runState.z - runTest.z) > 1, JSON.stringify(runState));
  await page.locator('#btn-touch-sprint').tap(); // turn sprint off again
  await sleep(100);

  // ---------- JUMP ----------
  const jumpBefore = await page.evaluate(() => window.__SUNSET.player.pos.y);
  await page.locator('#btn-touch-jump').tap();
  await sleep(300);
  const jumpAfter = await page.evaluate(() => ({ y: window.__SUNSET.player.pos.y, onGround: window.__SUNSET.player.onGround }));
  check('JUMP button jumps', jumpAfter.y > jumpBefore + 0.1 || jumpAfter.onGround === false, JSON.stringify({ jumpBefore, jumpAfter }));

  // ---------- enter a car, drive with joystick, fire from car ----------
  const carSetup = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    g.traffic.max = 0;
    g.traffic.clear();
    g.debugTeleport(-360, -260);
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    // put the car in the middle of the north-south road with a clear run south
    v.teleport(-360, -260, 0);
    v.syncMesh(0);
    g.player.setPosition(v.pos.x + 2.1, v.pos.z, -Math.PI / 2);
    g.debugAdvance(0.2);
    return { id, car: { x: v.pos.x, z: v.pos.z }, inVehicle: !!g.player.inVehicle };
  });
  const carPoint = await page.evaluate(() => { const r = document.getElementById('btn-touch-enter').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.touchscreen.tap(carPoint.x, carPoint.y);
  await sleep(900);
  const carEntered = await page.evaluate(() => ({ inVehicle: !!window.__SUNSET.player.inVehicle, label: document.getElementById('btn-touch-enter').textContent, jumpLabel: document.getElementById('btn-touch-jump').textContent, sprintLabel: document.getElementById('btn-touch-sprint').textContent }));
  check('mobile CAR button enters the car and relabels controls', carEntered.inVehicle && carEntered.label === 'EXIT' && carEntered.jumpLabel === 'BRAKE', JSON.stringify(carEntered));

  const drive = await page.evaluate(() => { const g = window.__SUNSET; const v = g.player.inVehicle; return { speed: v?.speedMps || 0, x: v?.pos.x || 0, z: v?.pos.z || 0 }; });
  await dragStart(0, -45);
  await page.evaluate(() => window.__SUNSET.debugAdvance(1.6));
  await sleep(200);
  const driveAfter = await page.evaluate(() => { const g = window.__SUNSET; const v = g.player.inVehicle; return { speed: +(v?.speedMps || 0).toFixed(2), x: v?.pos.x || 0, z: v?.pos.z || 0, touchY: g.input.touchMove.y, heading: v?.heading }; });
  await dragEnd();
  const driveDist = Math.hypot(driveAfter.x - drive.x, driveAfter.z - drive.z);
  check('mobile joystick actually drives the vehicle', driveAfter.speed > 2 && driveDist > 1, JSON.stringify({ drive, driveAfter, driveDist: +driveDist.toFixed(2) }));

  const ammoBefore = await page.evaluate(() => ({ mag: window.__SUNSET.player.weaponState.mag, shots: window.__SUNSET.stats.shotsFired || 0 }));
  const firePoint = await page.evaluate(() => { const r = document.getElementById('btn-touch-fire').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.touchscreen.tap(firePoint.x, firePoint.y);
  await sleep(600);
  const ammoAfter = await page.evaluate(() => ({ mag: window.__SUNSET.player.weaponState.mag, shots: window.__SUNSET.stats.shotsFired || 0 }));
  check('mobile FIRE button shoots from inside the vehicle', ammoAfter.shots > ammoBefore.shots && ammoAfter.mag < ammoBefore.mag, JSON.stringify({ ammoBefore, ammoAfter }));

  // pause button
  const pausePoint = await page.evaluate(() => { const r = document.getElementById('btn-touch-pause').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.touchscreen.tap(pausePoint.x, pausePoint.y);
  await sleep(600);
  const paused = await page.evaluate(() => ({ state: window.__SUNSET.state, pause: !document.getElementById('pause-screen').classList.contains('hidden') }));
  check('mobile pause still works', paused.state === 'paused' && paused.pause, JSON.stringify(paused));
  await page.locator('#btn-resume').click();
  await sleep(500);

  check('no page errors on v1.2 mobile', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors on v1.2 mobile', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/v12-mobile-final.png' });
} catch (err) {
  console.error('V12 MOBILE TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} v1.2 mobile checks passed`);
if (failed.length) { console.log(failed); process.exit(1); }
console.log('V12 MOBILE SUITE PASSED');
