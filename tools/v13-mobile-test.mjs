// v1.3 mobile: title layout at phone width, GUN switch button, and regression of the
// rebuilt touch controls after adding the weapon button.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5261;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
const results = [];
const pageErrors = [];
const check = (n, ok, d = '') => { results.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 390, height: 844, hasTouch: true, mobile: true });
  browser = launched.browser;
  const { page } = launched;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({ master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true }));
    window.__fsRequested = false;
    try { Element.prototype.requestFullscreen = function () { window.__fsRequested = true; return Promise.resolve(); }; } catch { }
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await sleep(300);
  const title = await page.evaluate(() => {
    const v = document.getElementById('title-version').getBoundingClientRect();
    const tag = document.querySelector('.title-tagline');
    const warn = document.querySelector('.title-warn');
    const menu = document.querySelector('.menu').getBoundingClientRect();
    const foot = document.querySelector('.title-foot').getBoundingClientRect();
    const wr = warn.getBoundingClientRect();
    return {
      w: innerWidth, h: innerHeight,
      versionText: document.getElementById('title-version').textContent,
      versionInside: v.left >= -1 && v.right <= innerWidth + 1,
      taglineHidden: getComputedStyle(tag).display === 'none',
      menuInside: menu.bottom <= innerHeight + 1,
      footInside: foot.left >= -1 && foot.right <= innerWidth + 1,
      warningInside: wr.left >= -1 && wr.right <= innerWidth + 1,
      warningClip: warn.scrollWidth > warn.clientWidth + 1,
    };
  });
  check('phone title text is fully visible and un-clipped', title.versionText.includes('v1.3') && title.versionInside && title.taglineHidden && title.menuInside && title.footInside && title.warningInside && !title.warningClip, JSON.stringify(title));
  await page.screenshot({ path: 'shots/v13-mobile-title.png' });

  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').tap();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { const g = window.__SUNSET; g.ui.setLockOverlay(false); g.debugAdvance(0.5); if (g.missions.active) g.missions.failMission('qa', { silent: true }); g.debugClearWanted(); });

  const layout = await page.evaluate(() => {
    const rect = (id) => { const el = document.getElementById(id); if (!el) return null; const r = el.getBoundingClientRect(); return { x: +r.left.toFixed(0), y: +r.top.toFixed(0), w: +r.width.toFixed(0), h: +r.height.toFixed(0), right: +r.right.toFixed(0), bottom: +r.bottom.toFixed(0) }; };
    const overlaps = (a, b) => a && b && !(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y);
    const gun = rect('btn-touch-weapon'), fire = rect('btn-touch-fire'), aim = rect('btn-touch-aim'), car = rect('btn-touch-enter');
    const hudWeapon = rect('weapon-panel');
    return {
      gun, fire, aim, car, hudWeapon, inner: [innerWidth, innerHeight],
      overlapsFire: overlaps(gun, fire), overlapsAim: overlaps(gun, aim), overlapsCar: overlaps(gun, car), overlapsHud: overlaps(gun, hudWeapon),
      gunInside: gun && gun.x >= 0 && gun.right <= innerWidth && gun.y >= 0 && gun.bottom <= innerHeight,
    };
  });
  check('mobile GUN button is visible, on-screen and clear of HUD/action buttons', !!layout.gun && layout.gunInside && !layout.overlapsFire && !layout.overlapsAim && !layout.overlapsCar && !layout.overlapsHud, JSON.stringify(layout));

  await page.evaluate(() => { const g = window.__SUNSET; g.executeCheat('allWeapons'); g.player.weaponId = 'pistol'; g.player.weaponId = 'pistol'; });
  await sleep(200);
  const before = await page.evaluate(() => ({ id: window.__SUNSET.player.weaponId, label: document.getElementById('btn-touch-weapon').textContent }));
  const gunPoint = { x: layout.gun.x + layout.gun.w / 2, y: layout.gun.y + layout.gun.h / 2 };
  await page.touchscreen.tap(gunPoint.x, gunPoint.y);
  await sleep(250);
  const after1 = await page.evaluate(() => ({ id: window.__SUNSET.player.weaponId, label: document.getElementById('btn-touch-weapon').textContent }));
  await page.touchscreen.tap(gunPoint.x, gunPoint.y);
  await sleep(250);
  const after2 = await page.evaluate(() => ({ id: window.__SUNSET.player.weaponId, label: document.getElementById('btn-touch-weapon').textContent }));
  check('mobile GUN button cycles owned weapons and updates its label', before.id !== after1.id && after1.id !== after2.id && after1.label && after2.label, JSON.stringify({ before, after1, after2 }));

  // In-car weapon switching still works through the same button.
  const carSetup = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    g.traffic.max = 0; g.traffic.clear();
    g.debugTeleport(-360, -260);
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(-360, -260, 0); v.syncMesh(0);
    g.player.setPosition(v.pos.x + 2.1, v.pos.z, -Math.PI / 2);
    g.debugAdvance(0.2);
    return { id, inVehicle: false };
  });
  const carPoint = await page.evaluate(() => { const r = document.getElementById('btn-touch-enter').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.touchscreen.tap(carPoint.x, carPoint.y);
  await sleep(900);
  const inCar = await page.evaluate(() => !!window.__SUNSET.player.inVehicle);
  const carWeaponBefore = await page.evaluate(() => window.__SUNSET.player.weaponId);
  await page.touchscreen.tap(gunPoint.x, gunPoint.y);
  await sleep(250);
  const carWeaponAfter = await page.evaluate(() => window.__SUNSET.player.weaponId);
  check('mobile GUN button also cycles weapons inside a vehicle', carSetup.inVehicle === false && inCar && carWeaponAfter !== carWeaponBefore, JSON.stringify({ inCar, carWeaponBefore, carWeaponAfter }));

  // landscape: the extra GUN control must not collide with the weapon HUD
  await page.setViewportSize({ width: 844, height: 390 });
  await sleep(350);
  const landscape = await page.evaluate(() => {
    const r = (id) => { const el = document.getElementById(id); if (!el) return null; const x = el.getBoundingClientRect(); return { x: x.left, y: x.top, right: x.right, bottom: x.bottom }; };
    const gun = r('btn-touch-weapon'), hud = r('weapon-panel'), fire = r('btn-touch-fire');
    const overlap = (a, b) => a && b && !(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y);
    return { gun, hud, fire, overlapsHud: overlap(gun, hud), overlapsFire: overlap(gun, fire), inside: gun && gun.x >= 0 && gun.right <= innerWidth && gun.y >= 0 && gun.bottom <= innerHeight };
  });
  check('landscape mobile HUD stays clear of the GUN button', landscape.inside && !landscape.overlapsHud && !landscape.overlapsFire, JSON.stringify(landscape));
  await page.screenshot({ path: 'shots/v13-mobile-landscape.png' });

  check('no page errors on v1.3 mobile', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors on v1.3 mobile', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/v13-mobile-final.png' });
} catch (err) {
  console.error('V13 MOBILE TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} v1.3 mobile checks passed`);
await writeFile('shots/v13-mobile-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('V13 MOBILE SUITE PASSED');
