// v1.2 regression: vehicle survivability, stand-on-cars, wanted rebalance, traffic spacing,
// helicopter targeting, drive-by shooting, shops markers, save toast, map movement, mobile controls.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5241;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
const results = [];
const pageErrors = [];
const check = (n, ok, d = '') => { results.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 1024, height: 640 });
  browser = launched.browser;
  const { page } = launched;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({ master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true }));
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  const version = await page.evaluate(() => ({ title: document.getElementById('title-version').textContent, game: window.__SUNSET.version }));
  check('title screen shows a versioned build', /v1\.[234]/.test(version.title) && /^1\.[234]\.0$/.test(version.game), JSON.stringify(version));
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { const g = window.__SUNSET; g.ui.setLockOverlay(false); g.debugAdvance(0.5); if (g.missions.active) g.missions.failMission('qa', { silent: true }); g.debugClearWanted(); });

  // ---------------- vehicle survivability ----------------
  const durable = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.traffic.max = 0; g.traffic.clear();
    g.debugClearWanted(); g.debugHeal();
    g.debugTeleport(-360, -240); g.debugAdvance(0.2);
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    const maxHealth = v.maxHealth;
    for (let i = 0; i < 10; i++) v.damage(17.5, { source: 'test' });
    const after10 = { health: v.health, destroyed: v.destroyed };
    v.vf = 0;
    return { maxHealth, after10 };
  });
  check('road cars take a real beating before exploding', durable.maxHealth >= 220 && durable.after10.destroyed === false && durable.after10.health > 0, JSON.stringify(durable));

  const blast = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugHeal();
    if (g.player.inVehicle) g.exitVehicle();
    g.debugTeleport(-360, -240);
    const id = g.debugSpawnVehicle('cruiser');
    const v = g.vehicles.find((x) => x.id === id);
    g.debugTeleport(v.pos.x + 2, v.pos.z); g.debugAdvance(0.15);
    g.enterVehicle(v); g.debugAdvance(0.1);
    v.damage(999, { source: 'test' });
    g.debugAdvance(0.2);
    return { alive: !g.player.dead, health: g.player.health, inVehicle: !!g.player.inVehicle, destroyed: v.destroyed, state: g.state };
  });
  check('exploding player car ejects and does not insta-kill', blast.alive && blast.health > 0 && blast.inVehicle === false && blast.destroyed === true && blast.health >= 40, JSON.stringify(blast));
  await page.evaluate(() => window.__SUNSET.debugHeal());

  // ---------------- stand on vehicle roof ----------------
  const stand = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugTeleport(-360, -300);
    const id = g.debugSpawnVehicle('van');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(-360, -300, 0);
    g.player.setPosition(-360, -300, 0);
    g.player.pos.y = 3.2; g.player.vy = 0; g.player.onGround = false;
    g.debugAdvance(1.2);
    const landed = { y: +g.player.pos.y.toFixed(2), onGround: g.player.onGround, support: !!g.player.standingOnVehicle, roof: +Math.max(0.82, (v.size?.height || 1.4) * 0.9).toFixed(2) };
    // walk off the roof
    g.player.pos.x = v.pos.x + 4.2;
    g.debugAdvance(1.4);
    const off = { y: +g.player.pos.y.toFixed(2), onGround: g.player.onGround, support: !!g.player.standingOnVehicle };
    return { landed, off };
  });
  check('player can land and stand on a car roof', stand.landed.support && stand.landed.onGround && stand.landed.y > 0.9, JSON.stringify(stand));
  check('walking off a car roof falls back to the street', stand.off.support === false && stand.off.y < 0.3, JSON.stringify(stand.off));

  // ordinary jump (not a debug teleport) from the pavement onto a car roof
  const jumpCar = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal();
    g.traffic.max = 0; g.traffic.clear();
    g.debugTeleport(-360, -300); g.debugAdvance(0.2);
    // clear the spot first (the previous stand test leaves its van there)
    for (const other of [...g.vehicles]) {
      if (Math.hypot(other.pos.x + 360, other.pos.z + 300) < 12) {
        const idx = g.vehicles.indexOf(other);
        if (idx >= 0) g.vehicles.splice(idx, 1);
        other.dispose();
      }
    }
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(-360, -300, 0); v.syncMesh(0);
    g.player.setPosition(-357.6, -300, Math.PI / 2);
    g.player.heading = -Math.PI / 2;
    g.camera.yaw = Math.PI / 2;
    g.camera.pitch = 0.3;
    g.debugAdvance(0.2);
    g.input.keys.add('KeyW');
    g.input.pressed.add('Space');
    for (let i = 0; i < 20; i++) {
      g.debugAdvance(1 / 30);
      g.input.pressed.delete('Space');
    }
    g.input.keys.delete('KeyW');
    return { support: !!g.player.standingOnVehicle, y: +g.player.pos.y.toFixed(2), onGround: g.player.onGround };
  });
  check('player can jump from the street onto a car roof', jumpCar.support && jumpCar.y > 0.9, JSON.stringify(jumpCar));

  // ---------------- wanted rebalance ----------------
  const wanted = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.executeCheat('god'); g.debugClearWanted(); g.debugHeal();
    g.debugSetWanted(3);
    const orig = g.wanted._nearestCopDistance.bind(g.wanted);
    g.wanted._nearestCopDistance = () => 999;
    g.debugAdvance(3.6);
    const early = { level: g.wanted.level, evading: g.wanted.evading };
    g.debugAdvance(10);
    const mid = { level: g.wanted.level, heat: +g.wanted.heat.toFixed(2) };
    g.debugAdvance(20);
    const late = { level: g.wanted.level };
    g.wanted._nearestCopDistance = orig;
    g.executeCheat('god');
    return { distance: g.wanted.evadeDistance, hold: g.wanted.evadeHoldTime, early, mid, late };
  });
  check('wanted level is not instantly cleared, but is clearable again', wanted.distance <= 70 && wanted.early.level >= 3 && wanted.late.level < 3, JSON.stringify(wanted));

  // ---------------- traffic overlaps ----------------
  const traffic = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.traffic.max = 12;
    g.debugAdvance(0.5);
    if (g.traffic.cars.length < 2) g.debugAdvance(3);
    // force an overlap and let the resolver separate it
    const cars = g.traffic.cars;
    if (cars.length < 2) return { error: 'not enough cars' };
    cars[0].teleport(-360, -360, 0);
    cars[1].teleport(-359, -360, 0);
    cars[0].syncMesh(0); cars[1].syncMesh(0);
    g.traffic._resolveTrafficOverlaps();
    const d = Math.hypot(cars[0].pos.x - cars[1].pos.x, cars[0].pos.z - cars[1].pos.z);
    let minD = 999;
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
      if (cars[i].destroyed || cars[j].destroyed) continue;
      minD = Math.min(minD, Math.hypot(cars[i].pos.x - cars[j].pos.x, cars[i].pos.z - cars[j].pos.z));
    }
    return { count: cars.length, forced: +d.toFixed(2), minD: +minD.toFixed(2) };
  });
  check('traffic cars are separated instead of driving through each other', traffic.forced >= 4.3 && traffic.minD >= 4.3, JSON.stringify(traffic));

  // ---------------- gun shop highlight ----------------
  const markers = await page.evaluate(() => {
    const g = window.__SUNSET;
    const names = g.markers?.markers?.map((m) => m.spec.key) || [];
    const gun = g.markers?.markers?.find((m) => m.spec.key === 'gunshop');
    const lm = g.world.city.landmarks.gunshop;
    return {
      names, count: g.markers?.markers?.length,
      gun: gun ? { x: gun.holder.position.x, z: gun.holder.position.z, labelY: gun.label.position.y, ringVisible: gun.ring.visible } : null,
      lm: lm ? { x: lm.x, z: lm.z } : null,
    };
  });
  check('gun shop has a visible highlighted interaction pad', markers.names.includes('gunshop') && markers.gun?.ringVisible && Math.abs(markers.gun.x - markers.lm.x) < 0.01, JSON.stringify(markers));

  // ---------------- helicopter target & destruction ----------------
  const heli = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal(); g.executeCheat('god');
    g.wanted.setWanted(5);
    g.debugAdvance(1.0);
    const h = g.wanted.heli;
    if (!h) return { error: 'no heli' };
    // trace a ray from 30 m below the heli straight up
    const pos = h.group.position;
    const origin = new (pos.constructor)(pos.x, pos.y - 25, pos.z);
    const dir = new (pos.constructor)(0, 1, 0);
    const hit = g.combat.trace(origin, dir, 80);
    const before = h.health;
    if (hit.type !== 'heli') return { error: 'heli not targetable', type: hit.type };
    g.combat._applyHit(hit, { damage: 96, pellets: 1, id: 'sniper', recoil: 0, range: 300 }, g.player);
    const after = g.wanted.heli ? g.wanted.heli.health : 0;
    // finish it off, then check it is gone and won't instantly respawn
    let guard = 0;
    while (g.wanted.heli && guard++ < 20) g.wanted.damageHeli(100, { player: true });
    g.debugAdvance(1);
    const gone = !g.wanted.heli;
    const cooldown = g.wanted._heliRespawnCooldown;
    return { before, after, targetable: hit.type, gone, cooldown, money: g.money };
  });
  check('police helicopter is targetable and shootable', !heli.error && heli.targetable === 'heli' && heli.after < heli.before, JSON.stringify(heli));
  check('destroying the helicopter removes it with a respawn cooldown', heli.gone && heli.cooldown > 10, JSON.stringify(heli));

  // A real player shot against a stabilized helicopter: aim up with the camera, use the
  // reticle ray, fire, and damage it. (The live heli orbits; freeze it so the test does
  // not depend on whether a building happens to block a random orbit angle.)
  const playerHeliShot = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal(); g.executeCheat('god');
    g.debugTeleportTo('beach');
    g.wanted.setWanted(5); g.debugAdvance(1.0);
    const h = g.wanted.heli;
    if (!h) return null;
    g.wanted._updateHeli = () => {};
    const p = g.player.pos;
    h.group.position.set(p.x, 26, p.z - 26);
    h.group.rotation.set(0, 0, 0);
    g.camera.yaw = 0;
    g.player.heading = Math.PI;
    g.input.mouse.right = true;
    g.player.weaponId = 'pistol';
    g.player.weapons.pistol.mag = 12;
    let fired = null;
    for (let step = 0; step <= 24; step++) {
      const pitch = -0.25 - step * 0.035;
      g.camera.pitch = pitch;
      g.player.aiming = true;
      g.input.mouse.right = true;
      g.debugAdvance(0.22);
      const cam = g.camera.camera;
      const dir = cam.getWorldDirection(new (cam.position.constructor)());
      const ray = g.combat.trace(cam.position, dir, 300);
      if (ray.type === 'heli') {
        const before = h.health;
        g.player.shootCooldown = 0;
        g.player.weapons.pistol.mag = 12;
        g.player.aiming = true;
        g.player.fire();
        g.debugAdvance(0.02);
        const after = g.wanted.heli ? g.wanted.heli.health : 0;
        fired = { pitch, before, after, aiming: true };
        break;
      }
    }
    g.input.mouse.right = false;
    return fired;
  });
  check('player can shoot the helicopter with the reticle while looking up', !!playerHeliShot && playerHeliShot.after < playerHeliShot.before, JSON.stringify(playerHeliShot));

  // ---------------- drive-by firing ----------------
  const driveBy = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted(); g.debugHeal(); g.debugGiveWeapon?.('pistol');
    if (g.player.inVehicle) g.exitVehicle();
    g.debugTeleport(-360, -300);
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    g.debugTeleport(v.pos.x + 2, v.pos.z); g.debugAdvance(0.1);
    g.enterVehicle(v); g.debugAdvance(0.1);
    g.player.weaponId = 'pistol';
    g.player.weapons.pistol.mag = 12;
    g.player.shootCooldown = 0;
    g.player.aiming = true;
    const before = g.player.weapons.pistol.mag;
    const shots = g.stats.shotsFired;
    g.player.vehicleWeaponUpdate(0.016, g.input);
    g.player.shootCooldown = 0; g.input.mouse.leftPressed = true;
    g.player.vehicleWeaponUpdate(0.016, g.input);
    g.input.mouse.leftPressed = false;
    return { id: g.player.inVehicle?.id, magBefore: before, magAfter: g.player.weapons.pistol.mag, shots: g.stats.shotsFired - shots };
  });
  check('player can shoot from inside a vehicle', driveBy.id && driveBy.magAfter < driveBy.magBefore && driveBy.shots > 0, JSON.stringify(driveBy));

  // ---------------- save toast ----------------
  const save = await page.evaluate(() => {
    const g = window.__SUNSET;
    const ok = g.saveGame('manual');
    return { ok, visible: !document.getElementById('save-toast').classList.contains('hidden'), detail: document.getElementById('save-toast-detail').textContent };
  });
  check('manual save shows a clear SAVE COMPLETE message', save.ok && save.visible && save.detail.length > 5, JSON.stringify(save));
  // saving from the pause screen must show the toast above the pause overlay
  await page.evaluate(() => { const g = window.__SUNSET; g.ui.setLockOverlay(false); g.debugHeal(); if (g.player.inVehicle) g.exitVehicle(); g.debugTeleport(-360, -240); });
  await page.keyboard.press('Escape');
  await sleep(450);
  await page.locator('#btn-save').click();
  await sleep(250);
  const pauseSave = await page.evaluate(() => ({
    visible: !document.getElementById('save-toast').classList.contains('hidden'),
    z: getComputedStyle(document.getElementById('save-toast')).zIndex,
    state: window.__SUNSET.state,
  }));
  check('pause-menu save also shows the confirmation above the menu', pauseSave.visible && Number(pauseSave.z) > 40, JSON.stringify(pauseSave));
  await page.locator('#btn-resume').click();
  await sleep(450);

  // ---------------- map zoom / movement ----------------
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.ui.setLockOverlay(false); g.debugHeal(); g.debugClearWanted();
    if (g.player.inVehicle) g.exitVehicle();
    g.traffic.max = 0; g.traffic.clear();
    g.debugTeleport(-360, -240);
    g.player.heading = 0;
    g.camera.snapBehind(0);
  });
  await page.keyboard.press('KeyM');
  await sleep(400);
  await page.locator('#map-zoom-in').click();
  await page.locator('#map-zoom-in').click();
  await page.locator('#map-close').click();
  await sleep(700);
  const mapMove = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.ui.setLockOverlay(false);
    const before = { x: g.player.pos.x, z: g.player.pos.z };
    g.input.keys.add('KeyW');
    g.debugAdvance(1.0);
    g.input.keys.delete('KeyW');
    return { state: g.state, before, after: { x: g.player.pos.x, z: g.player.pos.z }, touchVisible: !document.getElementById('touch-ui').classList.contains('hidden') };
  });
  check('player can move after closing a zoomed map', mapMove.state === 'playing' && Math.hypot(mapMove.after.x - mapMove.before.x, mapMove.after.z - mapMove.before.z) > 1, JSON.stringify(mapMove));

  // same but closing with Escape (the original report)
  await page.evaluate(() => { const g = window.__SUNSET; g.debugTeleport(-360, -240); g.player.heading = 0; g.camera.snapBehind(0); });
  await page.keyboard.press('KeyM');
  await sleep(400);
  await page.locator('#map-zoom-in').click();
  await page.keyboard.press('Escape');
  await sleep(650);
  const escMap = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.ui.setLockOverlay(false);
    const before = { x: g.player.pos.x, z: g.player.pos.z };
    g.input.keys.add('KeyW');
    g.debugAdvance(0.8);
    g.input.keys.delete('KeyW');
    return { state: g.state, dist: +Math.hypot(g.player.pos.x - before.x, g.player.pos.z - before.z).toFixed(2) };
  });
  check('player can move after closing a zoomed map with Escape', escMap.state === 'playing' && escMap.dist > 0.5, JSON.stringify(escMap));

  // ---------------- ped death pose ----------------
  const pose = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted();
    g.debugTeleport(-360, -340);
    g.debugAdvance(0.5);
    const ped = g.peds.spawnAt(-360, -336, Math.PI, { shirt: '#d05c6a' });
    ped.takeDamage(999, { byPlayer: true });
    g.debugAdvance(0.6);
    return { z: +ped.mesh.rotation.z.toFixed(2), y: +ped.mesh.position.y.toFixed(2), alive: ped.alive };
  });
  check('dead NPCs collapse flat instead of standing', pose.alive === false && Math.abs(Math.abs(pose.z) - Math.PI / 2) < 0.4 && pose.y < 0.9, JSON.stringify(pose));

  check('no page errors during v1.2 desktop suite', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors during v1.2 desktop suite', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/v12-final-desktop.png' });
} catch (err) {
  console.error('V12 DESKTOP TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} v1.2 desktop checks passed`);
if (failed.length) { console.log(failed); process.exit(1); }
console.log('V12 DESKTOP SUITE PASSED');
