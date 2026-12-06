// E2E: shooting, weapon handling, vehicle jacking, explosions, mission failure, audio readiness.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5209;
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
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({
      master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true,
    }));
    localStorage.removeItem('sunsetcity.save.v1');
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.ui.setLockOverlay(false);
    if (g.missions.active) g.missions.failMission('test', { silent: true });
    g.debugTeleportTo('downtown');
    g.debugAdvance(1);
  });

  // audio readiness after gesture
  await sleep(400);
  const audio = await page.evaluate(() => ({ ready: window.__SUNSET.audio.ready, muted: window.__SUNSET.audio.muted }));
  check('audio system initialises after gesture', audio.ready === true, JSON.stringify(audio));

  // ---- shooting a pedestrian (controlled open lot, no traffic) ----
  const shootSetup = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted();
    if (!g.cheats?.godMode) g.executeCheat('god');
    // clear the road so only our target can be hit
    g.traffic.clear();
    g.traffic.max = 0;
    for (const p of [...g.peds.list]) p.dispose();
    g.debugTeleport(-360, -120);
    g.player.heading = Math.PI;
    g.camera.snapBehind(Math.PI);
    g.camera.yaw = 0; // forward = -Z (north)
    g.camera.pitch = 0.17;
    g.camera.lastMouseInput = 0;
    g.debugAdvance(0.2);
    const pz = g.player.pos.z - 25;
    const ped = g.peds.spawnAt(g.player.pos.x, pz, Math.PI, {});
    g.debugTestPed = ped;
    g.player.weaponId = 'pistol';
    g.player.weapons.pistol.mag = 12;
    g.input.mouse.right = true;
    g.debugAdvance(0.6);
    const cam = g.camera.camera;
    const dir = cam.getWorldDirection(new (g.player.pos.constructor)());
    const preview = g.combat.trace(cam.position, dir, 100, (t) => g.combat.isPlayerFriendlyTarget(t, g.player));
    return {
      pedHp: ped.health,
      pedPos: { x: ped.pos.x, z: ped.pos.z },
      player: { x: g.player.pos.x, z: g.player.pos.z },
      aiming: g.player.aiming,
      cam: cam.position.toArray().map((n) => +n.toFixed(2)),
      camDir: dir.toArray().map((n) => +n.toFixed(3)),
      preview: { type: preview.type, dist: preview.dist, target: preview.target?.display, point: preview.point.toArray().map((n) => +n.toFixed(2)) },
    };
  });
  check('ADS aiming engages', shootSetup.aiming === true, JSON.stringify(shootSetup));
  check('aim ray can see the target', shootSetup.preview.type === 'ped', JSON.stringify(shootSetup.preview));
  await page.evaluate(() => {
    const g = window.__SUNSET;
    // deterministic fire while scoped (the browser input path is covered by playtest);
    // advance a full second between shots so each gunfire crime report lands
    for (let i = 0; i < 4; i++) {
      g.player.shootCooldown = 0;
      g.player.weaponState.mag = Math.max(g.player.weaponState.mag, 1);
      g.player.fire();
      g.debugAdvance(1.0);
    }
    g.input.mouse.right = false;
    g.debugAdvance(0.2);
  });
  await sleep(300);
  const shotResult = await page.evaluate(() => {
    const g = window.__SUNSET;
    const target = g.debugTestPed;
    return {
      mag: g.player.weapons.pistol.mag,
      shots: g.stats.shotsFired,
      wanted: g.wanted.level,
      targetHp: target?.health,
      targetAlive: target?.alive,
      pedsKilled: g.stats.pedsKilled,
      errors: g.errors,
    };
  });
  check('player can shoot (ammo + shots counter)', shotResult.shots >= 1 && shotResult.mag < 12, JSON.stringify(shotResult));
  check('bullets damage/kill a targeted pedestrian', shotResult.pedsKilled > 0 || shotResult.targetHp < 42 || shotResult.targetAlive === false, `hp=${shotResult.targetHp} alive=${shotResult.targetAlive} killed=${shotResult.pedsKilled}`);
  check('shooting/killing raises wanted level', shotResult.wanted > 0, `wanted=${shotResult.wanted}`);
  await page.evaluate(() => { const g = window.__SUNSET; if (g.cheats?.godMode) g.executeCheat('god'); });
  await page.screenshot({ path: 'shots/e2e-combat.png' });

  // ---- weapon switching & reload ----
  const weapons = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.player.giveWeapon('smg');
    g.player.weapons.smg.mag = 0;
    g.player.weapons.smg.reserve = 60;
    g.player.weaponId = 'smg';
    g.player.startReload();
    g.debugAdvance(2);
    return { id: g.player.weaponId, mag: g.player.weapons.smg.mag, reserve: g.player.weapons.smg.reserve, def: g.player.weapon.name };
  });
  check('SMG reloads from reserve', weapons.mag > 0 && weapons.reserve < 60, JSON.stringify(weapons));
  await page.keyboard.press('Digit1');
  await page.evaluate(() => window.__SUNSET.debugAdvance(0.2));
  const switched = await page.evaluate(() => window.__SUNSET.player.weaponId);
  check('number keys switch weapons', switched === 'pistol', switched);

  // ---- vehicle jacking (direct API drive, F is covered by playtest) ----
  const jack = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    g.debugClearWanted();
    g.traffic.max = 15;
    g.debugAdvance(3);
    g.debugTeleportTo('downtown');
    const car = g.traffic.cars.find((c) => !c.destroyed);
    if (!car) return { error: 'no traffic' };
    car.teleport(g.player.pos.x + 2.2, g.player.pos.z, car.heading);
    g.debugAdvance(0.05);
    const entered = g.enterVehicle(car);
    g.debugAdvance(0.3);
    return {
      entered,
      inVehicle: !!g.player.inVehicle,
      vehicleId: g.player.inVehicle?.id,
      wanted: g.wanted.level,
      trafficModels: g.traffic.cars.length,
      vehicles: g.vehicles.length,
      driverKind: car.driver?.kind || null,
      error: null,
    };
  });
  check('traffic car available for jacking', !jack.error, JSON.stringify(jack));
  check('player can steal an occupied traffic car', jack.inVehicle === true && jack.entered === true, JSON.stringify(jack));
  check('grand theft auto raises wanted level', jack.wanted > 0, `wanted=${jack.wanted}`);
  await page.screenshot({ path: 'shots/e2e-jacking.png' });

  // ---- explosion ----
  const boom = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    g.debugClearWanted();
    const id = g.debugSpawnVehicle('cruiser');
    const v = g.vehicles.find((x) => x.id === id);
    const before = { vehicles: g.vehicles.length, health: g.player.health };
    v.damage(999, { source: 'test' });
    g.debugAdvance(0.5);
    return {
      destroyed: v.destroyed,
      effectsAlive: g.effects ? true : false,
      wanted: g.wanted.level,
      before,
      after: { health: g.player.health },
      errors: g.errors,
    };
  });
  check('vehicles explode when destroyed', boom.destroyed === true, JSON.stringify(boom));
  check('explosions do not throw errors', boom.errors.length === 0, boom.errors.join(' | '));

  // ---- mission vehicle failure ----
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugClearWanted();
    g.debugHeal();
    g.missions.startCooldown = 0;
    g.debugStartMission('repo_man');
    g.debugAdvance(0.3);
  });
  const mv = await page.evaluate(() => {
    const g = window.__SUNSET;
    // jump to the steal step directly
    const m = g.missions.active;
    while (m && m.step?.type !== 'steal') {
      g.debugSkipDialogue();
      g.missions._nextStep();
      if (!g.missions.active) break;
      if (g.missions.active?.step?.type === 'steal') break;
    }
    const veh = g.missions.missionVehicle;
    if (veh) veh.damage(999, { source: 'test' });
    g.debugAdvance(1);
    return { mission: g.missions.active?.def.id || null, completed: g.missions.completed, money: g.money, errors: g.errors };
  });
  check('mission fails when mission vehicle is destroyed', mv.mission === null, JSON.stringify(mv));
  check('mission failure does not throw', mv.errors.length === 0, mv.errors.join(' | '));

  const final = await page.evaluate(() => window.__SUNSET.getState());
  check('game still playable after all systems tested', final.state === 'playing', final.state);
  check('no page errors during combat test', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  console.error('COMBAT E2E ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} combat checks passed`);
await writeFile('shots/e2e-combat-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('COMBAT E2E PASSED');
