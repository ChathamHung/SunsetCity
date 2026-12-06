// v1.3 regression: title/MOBILE text layout, centred helicopter rotors, traffic that does
// not shuffle back and forth, police abandon/cleanup behavior, in-car reticle alignment,
// breakable street furniture, mobile weapon switch and versioning.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5260;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
const results = [];
const pageErrors = [];
const check = (n, ok, d = '') => { results.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 1280, height: 720 });
  browser = launched.browser;
  const { page } = launched;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({ master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true }));
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });

  // ---------------- title text/layout, including a narrow window ----------------
  const version = await page.evaluate(() => ({ title: document.getElementById('title-version').textContent, game: window.__SUNSET.version }));
  check('title screen shows a versioned v1 build', /v1\.[34]/.test(version.title) && /^1\.[34]\.0$/.test(version.game), JSON.stringify(version));
  await page.setViewportSize({ width: 559, height: 800 });
  await sleep(350);
  const narrowTitle = await page.evaluate(() => {
    const foot = document.getElementById('title-version');
    const warn = document.querySelector('.title-warn');
    const tag = document.querySelector('.title-tagline');
    const fr = foot.getBoundingClientRect();
    const wr = warn.getBoundingClientRect();
    const menu = document.querySelector('.menu').getBoundingClientRect();
    return {
      w: innerWidth, h: innerHeight,
      versionText: foot.textContent,
      versionRight: +fr.right.toFixed(1), versionBottom: +fr.bottom.toFixed(1),
      versionClip: foot.scrollWidth > foot.clientWidth + 1,
      warningLeft: +wr.left.toFixed(1), warningRight: +wr.right.toFixed(1),
      taglineDisplay: tag ? getComputedStyle(tag).display : null,
      footDir: getComputedStyle(document.querySelector('.title-foot')).flexDirection,
      menuBottom: +menu.bottom.toFixed(1),
      nums: [...document.querySelectorAll('.menu .menu-btn:not(.hidden) .menu-num')].map((n) => n.textContent),
      overlap: !(fr.bottom <= wr.top || wr.bottom <= fr.top || fr.right <= wr.left || wr.right <= fr.left),
    };
  });
  check('narrow title layout no longer clips/overlaps', narrowTitle.versionRight <= narrowTitle.w + 1 && !narrowTitle.versionClip && !narrowTitle.overlap && narrowTitle.taglineDisplay === 'none' && narrowTitle.footDir === 'column', JSON.stringify(narrowTitle));
  check('title menu numbers are sequential when CONTINUE is hidden', narrowTitle.nums.join(',') === '01,02,03,04', JSON.stringify(narrowTitle.nums));
  check('narrow title menu remains inside the viewport', narrowTitle.menuBottom <= narrowTitle.h + 1, JSON.stringify(narrowTitle));
  await page.screenshot({ path: 'shots/v13-title-narrow.png' });
  await page.setViewportSize({ width: 1024, height: 640 });
  await sleep(300);
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { const g = window.__SUNSET; g.ui.setLockOverlay(false); g.debugAdvance(0.5); if (g.missions.active) g.missions.failMission('qa', { silent: true }); g.debugClearWanted(); });

  // ---------------- centred helicopter rotors ----------------
  const rotor = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal(); g.executeCheat('god'); g.wanted.setWanted(5); g.debugAdvance(1);
    const h = g.wanted.heli;
    if (!h) return { error: 'no heli' };
    const bladeCentres = [];
    for (const child of h.rotor.children) {
      if (!child.isMesh || !child.geometry?.type?.includes('Box')) continue;
      child.geometry.computeBoundingBox();
      const c = child.geometry.boundingBox.getCenter(new (h.group.position.constructor)());
      bladeCentres.push({ x: +c.x.toFixed(3), z: +c.z.toFixed(3) });
    }
    return { blades: bladeCentres, rotorX: +h.rotor.position.x.toFixed(3), rotorZ: +h.rotor.position.z.toFixed(3), tail: h.tailRotor.children.filter((c) => c.isMesh).length };
  });
  check('main rotor blades are centred on the mast', !rotor.error && rotor.blades.length >= 2 && rotor.blades.every((b) => Math.abs(b.x) < 0.02 && Math.abs(b.z) < 0.02), JSON.stringify(rotor));
  await page.evaluate(() => { window.__SUNSET.debugClearWanted(); window.__SUNSET.executeCheat('god'); });

  // ---------------- traffic: no intentional reversing / shuffling ----------------
  const traffic = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.traffic.max = 15;
    g.debugAdvance(2);
    let minThrottle = 0, reverseTime = 0, reversals = 0;
    const prev = new Map();
    for (let i = 0; i < 120; i++) {
      g.debugAdvance(0.25);
      for (const car of g.traffic.cars) {
        minThrottle = Math.min(minThrottle, car.throttleSmooth || 0);
        const vf = car.vf || 0;
        if (vf < -1.2) reverseTime += 0.25;
        const p = prev.get(car.id);
        if (p !== undefined && Math.abs(p) > 1.2 && Math.abs(vf) > 1.2 && Math.sign(p) !== Math.sign(vf)) reversals++;
        prev.set(car.id, vf);
      }
    }
    return { cars: g.traffic.cars.length, minThrottle: +minThrottle.toFixed(3), reverseTime: +reverseTime.toFixed(1), reversals };
  });
  check('traffic AI never commands reverse and does not shuffle endlessly', traffic.minThrottle > -0.18 && traffic.reverseTime < 4 && traffic.reversals < 12, JSON.stringify(traffic));

  // ---------------- police abandon cars and clean up moving ----------------
  const police = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal(); g.debugTeleport(-360, -300); g.debugAdvance(0.3);
    g.wanted.setWanted(2); g.debugAdvance(2.2);
    const car = g.wanted.copCars[0];
    if (!car) return { error: 'no cop car' };
    g.debugTeleport(car.pos.x + 15, car.pos.z);
    car.teleport(g.player.pos.x + 15, g.player.pos.z, 0);
    car.vf = 0; car.vel.x = 0; car.vel.z = 0;
    g.debugAdvance(0.5);
    const deployed = car.deployed === true && car.driver == null && !g.wanted.copCars.includes(car);
    const posA = { x: car.pos.x, z: car.pos.z };
    g.debugAdvance(1.2);
    const moved = Math.hypot(car.pos.x - posA.x, car.pos.z - posA.z);
    return { deployed, moved: +moved.toFixed(2), speed: +(car.speedMps || 0).toFixed(2), id: car.id };
  });
  check('police leaving their car park it instead of letting it drive itself', !police.error && police.deployed && police.moved < 1.2 && police.speed < 0.5, JSON.stringify(police));

  const clearCars = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal(); g.wanted.setWanted(2); g.debugAdvance(2.2);
    if (!g.wanted.copCars.length) return { error: 'no cop car for clear test', cars: 0 };
    const car = g.wanted.copCars[0];
    const start = { x: car.pos.x, z: car.pos.z };
    g.wanted.heat = 0;
    g.wanted._refresh({ force: true });
    const scheduled = g.wanted.level === 0 && g.wanted.copCars.length > 0 && g.wanted._clearTimer > 0;
    g.debugAdvance(0.7);
    const moved = Math.hypot(car.pos.x - start.x, car.pos.z - start.z);
    const speed = +(car.speedMps || 0).toFixed(2);
    g.debugAdvance(3.2);
    return {
      scheduled, moved: +moved.toFixed(2), speed, remaining: g.wanted.copCars.length,
      level: g.wanted.level, clearTimer: +g.wanted._clearTimer.toFixed(2), time: +g.time.toFixed(2),
      cars: g.wanted.copCars.map((c) => ({ id: c.id, destroyed: c.destroyed, removed: !!c._removed })),
    };
  });
  check('police cars keep moving away when wanted clears, then clean up', !clearCars.error && clearCars.scheduled && (clearCars.moved > 0.4 || clearCars.speed > 1) && clearCars.remaining === 0, JSON.stringify(clearCars));

  const stealCop = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal(); g.debugTeleport(-360, -300);
    g.wanted.setWanted(1); g.debugAdvance(1.5);
    const car = g.wanted.copCars[0];
    if (!car) return { error: 'no cop car' };
    g.debugTeleport(car.pos.x + 2, car.pos.z);
    const ok = g.enterVehicle(car);
    const stolen = { ok, inVehicle: g.player.inVehicle === car, removed: car._removed === true };
    if (g.player.inVehicle) g.exitVehicle();
    g.debugClearWanted();
    return stolen;
  });
  check('stealing a police car does not delete it mid-grab', stealCop.ok && stealCop.inVehicle && !stealCop.removed, JSON.stringify(stealCop));

  // ---------------- in-car reticle shooting ----------------
  const driveBy = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal();
    if (g.player.inVehicle) g.exitVehicle();
    g.traffic.max = 0; g.traffic.clear();
    g.debugTeleport(-360, -240); g.debugAdvance(0.2);
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(-360, -240, 0); v.syncMesh(0);
    g.debugTeleport(v.pos.x + 2, v.pos.z); g.debugAdvance(0.1);
    g.enterVehicle(v); g.debugAdvance(0.1);
    const ped = g.peds.spawnAt(-360, -220, Math.PI, {});
    g.camera.yaw = Math.PI; g.camera.pitch = 0.17;
    g.input.mouse.right = true;
    g.debugAdvance(0.8);
    const cam = g.camera.camera;
    const dir = cam.getWorldDirection(new (cam.position.constructor)());
    const ray = g.combat.trace(cam.position, dir, 120);
    const hpBefore = ped.health;
    const debugBefore = { mag: g.player.weaponState.mag, cd: g.player.shootCooldown, aiming: g.player.aiming, reload: g.player.reloadTimer, weapon: g.player.weaponId, inV: !!g.player.inVehicle };
    // deterministic zero-spread shot so this assertion measures reticle alignment, not RNG
    const oldRandom = Math.random;
    Math.random = () => 0.5;
    g.input.mouse.leftPressed = true;
    g.player.vehicleWeaponUpdate(1 / 60, g.input);
    g.input.mouse.leftPressed = false;
    Math.random = oldRandom;
    g.input.mouse.right = false;
    const rayAfter = g.combat.trace(cam.position, dir, 120);
    return { inVehicle: !!g.player.inVehicle, targetable: ray.type, hpBefore, hpAfter: ped.health, rayDist: +ray.dist.toFixed(1), debugBefore, debugAfter: { mag: g.player.weaponState.mag, cd: g.player.shootCooldown }, rayAfter: rayAfter.type, rayAfterHp: rayAfter.entity?.health };
  });
  check('in-car shots hit where the centre reticle points', driveBy.inVehicle && driveBy.targetable === 'ped' && driveBy.hpAfter < driveBy.hpBefore, JSON.stringify(driveBy));

  // ---------------- breakable street props ----------------
  const propsInit = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.streetProps?.reset();
    return { count: g.streetProps?.props.length, trafficLights: g.streetProps?.props.filter((p) => p.type === 'trafficLight').length, lamps: g.streetProps?.props.filter((p) => p.type === 'streetLight').length };
  });
  check('breakable traffic lights and street lamps exist in the world', propsInit.count >= 20 && propsInit.trafficLights >= 10 && propsInit.lamps >= 6, JSON.stringify(propsInit));

  const propShot = await page.evaluate(() => {
    const g = window.__SUNSET;
    const prop = g.streetProps.props.find((p) => p.type === 'trafficLight' && p.alive);
    if (!prop) return { error: 'no prop' };
    const V = g.player.pos.constructor;
    const origin = new V(prop.x + 4, 1.15, prop.z);
    const dir = new V(-1, 0, 0);
    const hit = g.combat.trace(origin, dir, 20);
    if (hit.type === 'prop') g.combat._applyHit(hit, { damage: 26, pellets: 1, id: 'pistol', recoil: 0, range: 100 }, g.player);
    g.debugAdvance(0.8);
    return {
      traced: hit.type, alive: prop.alive, colliderDisabled: prop.collider?.disabled === true,
      fell: +Math.abs(prop.group.quaternion.x).toFixed(2) > 0.05 || +Math.abs(prop.group.quaternion.z).toFixed(2) > 0.05,
    };
  });
  check('shooting a traffic light knocks it down and disables its collider', propShot.traced === 'prop' && propShot.alive === false && propShot.colliderDisabled && propShot.fell, JSON.stringify(propShot));

  const propRam = await page.evaluate(() => {
    const g = window.__SUNSET;
    const prop = g.streetProps.props.find((p) => p.type === 'streetLight' && p.alive);
    if (!prop) return { error: 'no prop' };
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(prop.x + 2.4, prop.z, Math.PI / 2);
    v.vf = 10; v.speed = 10;
    g.streetProps.update(1 / 60);
    return { alive: prop.alive, colliderDisabled: prop.collider?.disabled === true };
  });
  check('ramming a road light knocks it down', !propRam.error && propRam.alive === false && propRam.colliderDisabled, JSON.stringify(propRam));

  const propSprint = await page.evaluate(() => {
    const g = window.__SUNSET;
    const prop = g.streetProps.props.find((p) => p.alive);
    if (!prop) return { error: 'no prop' };
    if (g.player.inVehicle) g.exitVehicle();
    g.player.setPosition(prop.x + 1.0, prop.z, Math.PI);
    g.player.moveSpeed = 5;
    g.streetProps.update(1 / 60);
    return { alive: prop.alive, colliderDisabled: prop.collider?.disabled === true };
  });
  check('sprinting into a light knocks it down', !propSprint.error && propSprint.alive === false && propSprint.colliderDisabled, JSON.stringify(propSprint));
  await page.screenshot({ path: 'shots/v13-street-props.png' });

  // ---------------- versioned save toast still works ----------------
  const save = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugHeal();
    const ok = g.saveGame('manual');
    return { ok, visible: !document.getElementById('save-toast').classList.contains('hidden'), detail: document.getElementById('save-toast-detail').textContent };
  });
  check('manual save toast remains intact', save.ok && save.visible && save.detail.length > 4, JSON.stringify(save));

  check('no page errors during v1.3 desktop suite', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors during v1.3 desktop suite', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (err) {
  console.error('V13 DESKTOP TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} v1.3 desktop checks passed`);
await writeFile('shots/v13-suite-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('V13 DESKTOP SUITE PASSED');
