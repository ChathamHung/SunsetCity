// Bug-fix + feature E2E: vehicle collision/ghosts, pointer lock, map zoom/waypoints, wanted difficulty,
// weapons (carbine/sniper/grenade), and the cheat menu.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5230;
const BASE = `http://127.0.0.1:${PORT}/`;
const server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { stdio: 'ignore', windowsHide: true });
await mkdir('shots', { recursive: true });
const results = [];
const pageErrors = [];
const check = (n, ok, d = '') => { results.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE, { signal: AbortSignal.timeout(800) }); if (r.ok) break; } catch { } await sleep(200); }
  const launched = await launch({ headless: true, width: 1024, height: 640 });
  browser = launched.browser;
  const page = launched.page;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({
      master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true,
    }));
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 120000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(1); });
  await sleep(300);

  // ============================================================ 1. SOLID VEHICLES
  const solid = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.missions.active) g.missions.failMission('test', { silent: true });
    g.debugClearWanted();
    g.debugHeal();
    g.traffic.clear();
    g.traffic.max = 0;
    for (const p of [...g.peds.list]) p.dispose();
    g.debugTeleport(-360, -120);
    const id = g.debugSpawnVehicle('van');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(-360, -140, 0); // front faces +Z (toward player at -120? no: car front +Z, player north of it)
    v.syncMesh();
    // player stands 6m north of the car and walks south into it
    g.player.setPosition(-360, -146, Math.PI);
    g.camera.yaw = Math.PI;
    g.debugAdvance(0.1);
    const healthBefore = g.player.health;
    g.input.keys.add('KeyW');
    g.debugAdvance(2.0);
    g.input.keys.delete('KeyW');
    const dz = g.player.pos.z - v.pos.z;
    const inside = Math.abs(g.player.pos.x - v.pos.x) < v.size.width / 2 && Math.abs(dz) < v.size.length / 2;
    return { carZ: v.pos.z, playerZ: g.player.pos.z, dz, inside, healthBefore, healthAfter: g.player.health, passed: g.player.pos.z > v.pos.z + v.size.length / 2 };
  });
  check('parked vehicles are solid (no walking through)', solid.inside === false && solid.passed === false, JSON.stringify(solid));
  check('walking into a parked vehicle does no damage', solid.healthAfter === solid.healthBefore, `hp ${solid.healthBefore}->${solid.healthAfter}`);

  // repeated contact with a moving car must not insta-kill: one hit + cooldown
  const impact = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugHeal();
    g._playerVehicleCooldown = 0;
    if (g.player.inVehicle) g.exitVehicle();
    g.traffic.max = 0;
    g.traffic.clear();
    g.debugTeleport(-360, -240);
    g.debugAdvance(0.2);
    const id = g.debugSpawnVehicle('cruiser');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(g.player.pos.x, g.player.pos.z + 3, 0);
    // move the player just inside the front bumper
    g.player.setPosition(v.pos.x, v.pos.z + 1.8, Math.PI);
    v.vf = 20; v.speed = 20;
    const before = g.player.health;
    g._applyPlayerVehicleCollisions(0.016);
    const afterFirst = g.player.health;
    g._applyPlayerVehicleCollisions(0.016);
    const afterSecond = g.player.health;
    const pushedOut = Math.abs(g.player.pos.z - v.pos.z) > (v.size?.length || 4) / 2;
    return { before, afterFirst, afterSecond, pushedOut, cooldown: g._playerVehicleCooldown };
  });
  check('moving-car collision damages once, not instantly every frame', impact.afterFirst < impact.before && impact.afterSecond === impact.afterFirst && impact.before - impact.afterFirst < 40, JSON.stringify(impact));
  await page.evaluate(() => window.__SUNSET.debugHeal());

  // ============================================================ 2. GHOST VEHICLE ON DEATH
  const ghostSetup = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugHeal();
    g.debugClearWanted();
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    v.teleport(g.player.pos.x + 2.2, g.player.pos.z, g.player.heading);
    g.sync && 0;
    g.debugAdvance(0.1);
    g.enterVehicle(v);
    g.debugAdvance(0.2);
    g.debugKillPlayer();
    return { id, destroyed: v.destroyed };
  });
  await sleep(600);
  await page.locator('#btn-respawn').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 20000 });
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(0.5); });
  const ghost = await page.evaluate((id) => {
    const g = window.__SUNSET;
    const v = g.vehicles.find((x) => x.id === id);
    if (!v) return { exists: false };
    const stateBeforeEnter = { destroyed: v.destroyed, driver: v.driver, inVehicles: g.vehicles.includes(v), playerInVehicle: !!g.player.inVehicle };
    g.debugTeleport(v.pos.x + 1.4, v.pos.z);
    g.debugAdvance(0.2);
    const entered = g.enterVehicle(v);
    g.debugAdvance(0.2);
    return { exists: true, stateBeforeEnter, entered, nowInVehicle: g.player.inVehicle === v };
  }, ghostSetup.id);
  check('death vehicle remains a real, enterable car (no ghost)', ghost.exists && ghost.stateBeforeEnter?.destroyed === false && ghost.stateBeforeEnter?.driver == null && ghost.entered === true, JSON.stringify(ghost));

  // ============================================================ 3. DESTROYED WRECKS CLEAN UP + SOLID
  const wreck = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.executeCheat('god');
    if (g.player.inVehicle) g.exitVehicle();
    const id = g.debugSpawnVehicle('cruiser');
    const v = g.vehicles.find((x) => x.id === id);
    g.debugTeleport(v.pos.x + 2, v.pos.z);
    g.enterVehicle(v);
    g.debugAdvance(0.1);
    v.damage(999, { source: 'test' });
    g.debugAdvance(0.4);
    const afterBlast = {
      destroyed: v.destroyed,
      playerStillIn: g.player.inVehicle === v,
      inVehicles: g.vehicles.includes(v),
      scheduled: v._wreckScheduled === true,
    };
    g.debugAdvance(22);
    return { afterBlast, afterCleanup: { inVehicles: g.vehicles.includes(v), removed: v._removed === true, meshParent: v.mesh?.parent != null } };
  });
  check('destroyed player vehicle ejects the player', wreck.afterBlast.destroyed && wreck.afterBlast.playerStillIn === false, JSON.stringify(wreck.afterBlast));
  check('destroyed wrecks are scheduled and cleaned up (no permanent ghost)', wreck.afterBlast.scheduled && !wreck.afterCleanup.inVehicles && wreck.afterCleanup.removed && wreck.afterCleanup.meshParent === false, JSON.stringify(wreck.afterCleanup));
  await page.evaluate(() => window.__SUNSET.executeCheat('god'));

  // ============================================================ 4. POINTER LOCK / ESC PAUSE
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.evaluate(() => window.__SUNSET.debugHeal());
  await page.click('#game', { position: { x: 500, y: 400 } }).catch(() => {});
  await sleep(400);
  // ensure pointer lock (click overlay if needed)
  if (!(await page.evaluate(() => !!document.pointerLockElement))) {
    await page.evaluate(() => window.__SUNSET.onClickOverlay());
    await sleep(400);
  }
  const lockBefore = await page.evaluate(() => !!document.pointerLockElement);
  await page.evaluate(() => document.exitPointerLock());
  await sleep(700);
  const autoPaused = await page.evaluate(() => ({ state: window.__SUNSET.state, overlay: !document.getElementById('click-overlay').classList.contains('hidden') }));
  check('losing pointer lock auto-pauses instead of showing Click-to-Play', autoPaused.state === 'paused' && autoPaused.overlay === false, JSON.stringify({ lockBefore, autoPaused }));
  await page.locator('#btn-resume').click();
  await sleep(700);
  const resumed = await page.evaluate(() => ({ state: window.__SUNSET.state, locked: !!document.pointerLockElement, overlay: !document.getElementById('click-overlay').classList.contains('hidden') }));
  check('pause resume re-captures the mouse', resumed.state === 'playing' && (resumed.locked || resumed.overlay), JSON.stringify(resumed));
  if (!resumed.locked) await page.evaluate(() => window.__SUNSET.onClickOverlay());

  // ============================================================ 5. MAP ZOOM + WAYPOINT
  await page.keyboard.press('KeyM');
  await sleep(500);
  const mapOpen = await page.evaluate(() => ({ state: window.__SUNSET.state, visible: !document.getElementById('map-screen').classList.contains('hidden') }));
  check('map opens', mapOpen.state === 'map' && mapOpen.visible);
  await page.locator('#map-zoom-in').click();
  await page.locator('#map-zoom-in').click();
  const zoomed = await page.evaluate(() => window.__SUNSET.ui.minimap.fullZoom);
  check('map zoom buttons increase zoom', zoomed > 1.2, `zoom=${zoomed}`);
  await page.locator('#map-reset').click();
  // click the middle of the map canvas to place a waypoint
  const mapBox = await page.locator('#map-canvas').boundingBox();
  await page.mouse.click(mapBox.x + mapBox.width * 0.55, mapBox.y + mapBox.height * 0.45);
  await sleep(300);
  const waypoint = await page.evaluate(() => window.__SUNSET.waypoint);
  check('clicking the map places a waypoint', !!waypoint, JSON.stringify(waypoint));
  await page.screenshot({ path: 'shots/fix-map-waypoint.png' });
  await page.keyboard.press('Escape');
  await sleep(700);
  const backToGame = await page.evaluate(() => ({
    state: window.__SUNSET.state,
    hudVisible: !document.getElementById('waypoint-hud').classList.contains('hidden'),
    waypoint: window.__SUNSET.waypoint,
    overlay: !document.getElementById('click-overlay').classList.contains('hidden'),
    locked: !!document.pointerLockElement,
  }));
  check('closing the map with ESC returns to play', backToGame.state === 'playing');
  check('waypoint persists to HUD/minimap after map close', !!backToGame.waypoint && backToGame.hudVisible, JSON.stringify(backToGame));
  if (!backToGame.locked) {
    // fallback overlay is acceptable; clear it for later tests
    await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  }

  // wheel zoom + clear waypoint
  await page.keyboard.press('KeyM');
  await sleep(500);
  const mapBox2 = await page.locator('#map-canvas').boundingBox();
  await page.mouse.move(mapBox2.x + mapBox2.width / 2, mapBox2.y + mapBox2.height / 2);
  await page.mouse.wheel(0, -240);
  await sleep(300);
  const wheelZoom = await page.evaluate(() => window.__SUNSET.ui.minimap.fullZoom);
  check('mouse wheel zooms the city map', wheelZoom > 1, `zoom=${wheelZoom}`);
  await page.locator('#map-clear-marker').click();
  await sleep(250);
  const cleared = await page.evaluate(() => ({ waypoint: window.__SUNSET.waypoint, hud: !document.getElementById('waypoint-hud').classList.contains('hidden') }));
  check('clear-waypoint button removes the marker', cleared.waypoint === null && cleared.hud === false, JSON.stringify(cleared));
  await page.keyboard.press('KeyM');
  await sleep(700);
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));

  // ============================================================ 6. WANTED DIFFICULTY
  const wanted = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.executeCheat('god');
    g.debugClearWanted();
    g.debugHeal();
    g.debugSetWanted(2);
    const start = g.wanted.level;
    const orig = g.wanted._nearestCopDistance.bind(g.wanted);
    g.wanted._nearestCopDistance = () => 999;
    g.debugAdvance(3.5);
    const early = { level: g.wanted.level, evading: g.wanted.evading, hidden: g.wanted.hiddenTime };
    g.debugAdvance(12);
    const mid = { level: g.wanted.level };
    g.debugAdvance(24);
    const late = { level: g.wanted.level };
    g.wanted._nearestCopDistance = orig;
    g.executeCheat('god');
    return { start, early, mid, late };
  });
  check('wanted level does not decay during the first seconds of evasion', wanted.early.level === wanted.start, JSON.stringify(wanted));
  check('wanted level is challenging but clears if the player genuinely escapes', wanted.mid.level < wanted.start && wanted.late.level === 0, JSON.stringify(wanted));
  await page.evaluate(() => { window.__SUNSET.debugClearWanted(); window.__SUNSET.debugHeal(); });

  // ============================================================ 7. NEW WEAPONS
  const weapons = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.executeCheat('allWeapons');
    g.debugHeal();
    g.traffic.max = 15;
    g.debugAdvance(1);
    return {
      owned: Object.fromEntries(Object.keys(g.player.weapons).map((k) => [k, g.player.weapons[k].owned])),
      all: WEAPON_ORDER_IDS(),
    };
    function WEAPON_ORDER_IDS() { return ['pistol', 'smg', 'shotgun', 'carbine', 'sniper', 'grenade']; }
  });
  check('all six weapons can be owned', Object.values(weapons.owned).every(Boolean), JSON.stringify(weapons.owned));
  await page.keyboard.press('Digit4');
  await page.evaluate(() => window.__SUNSET.debugAdvance(0.2));
  const carbine = await page.evaluate(() => ({
    id: window.__SUNSET.player.weaponId,
    magBefore: window.__SUNSET.player.weaponState.mag,
  }));
  await page.mouse.down(); await sleep(80); await page.mouse.up();
  await page.evaluate(() => window.__SUNSET.debugAdvance(0.25));
  const carbineAfter = await page.evaluate(() => ({ mag: window.__SUNSET.player.weaponState.mag, shots: window.__SUNSET.stats.shotsFired }));
  check('carbine can be selected and fired', carbine.id === 'carbine' && carbineAfter.mag < carbine.magBefore && carbineAfter.shots > 0, JSON.stringify({ carbine, carbineAfter }));

  await page.keyboard.press('Digit5');
  await page.evaluate(() => { window.__SUNSET.input.mouse.right = true; window.__SUNSET.debugAdvance(1.0); });
  const sniper = await page.evaluate(() => ({
    id: window.__SUNSET.player.weaponId,
    scopeVisible: !document.getElementById('scope-overlay').classList.contains('hidden'),
    fov: Math.round(window.__SUNSET.engine.camera.fov),
    mag: window.__SUNSET.player.weaponState.mag,
  }));
  check('sniper scope engages while aiming', sniper.id === 'sniper' && sniper.scopeVisible && sniper.fov < 50, JSON.stringify(sniper));
  await page.screenshot({ path: 'shots/fix-sniper-scope.png' });
  await page.evaluate(() => { window.__SUNSET.input.mouse.right = false; window.__SUNSET.debugAdvance(0.4); });

  await page.keyboard.press('Digit6');
  await page.evaluate(() => { window.__SUNSET.executeCheat('god'); window.__SUNSET.debugAdvance(0.2); });
  const grenadeBefore = await page.evaluate(() => ({ id: window.__SUNSET.player.weaponId, spawned: window.__SUNSET.projectiles.spawned, projectiles: window.__SUNSET.projectiles.list.length, mag: window.__SUNSET.player.weaponState.mag }));
  await page.mouse.down(); await sleep(80); await page.mouse.up();
  await page.evaluate(() => window.__SUNSET.debugAdvance(0.3));
  const grenadeMid = await page.evaluate(() => ({ spawned: window.__SUNSET.projectiles.spawned, projectiles: window.__SUNSET.projectiles.list.length, mag: window.__SUNSET.player.weaponState.mag }));
  await page.evaluate(() => window.__SUNSET.debugAdvance(3));
  const grenadeAfter = await page.evaluate(() => ({ projectiles: window.__SUNSET.projectiles.list.length, wanted: window.__SUNSET.wanted.level, health: window.__SUNSET.player.health }));
  check('grenade launcher consumes ammo and spawns an explosive projectile', grenadeBefore.id === 'grenade' && grenadeMid.spawned > grenadeBefore.spawned && grenadeMid.mag < grenadeBefore.mag, JSON.stringify({ grenadeBefore, grenadeMid }));
  check('grenade projectile detonates and clears', grenadeAfter.projectiles === 0, JSON.stringify(grenadeAfter));

  // ============================================================ 8. CHEAT MENU UI
  await page.evaluate(() => { window.__SUNSET.executeCheat('god'); window.__SUNSET.debugClearWanted(); window.__SUNSET.debugHeal(); window.__SUNSET.ui.setLockOverlay(false); });
  await page.keyboard.press('Escape');
  await sleep(500);
  await page.locator('#btn-pause-cheats').click();
  await sleep(400);
  const cheatsScreen = await page.evaluate(() => ({ visible: !document.getElementById('cheats-screen').classList.contains('hidden'), currentScreen: window.__SUNSET.ui.currentScreen }));
  check('cheat menu opens from the pause menu', cheatsScreen.visible, JSON.stringify(cheatsScreen));
  await page.screenshot({ path: 'shots/fix-cheats.png' });
  const godBefore = await page.evaluate(() => window.__SUNSET.cheats.godMode);
  await page.locator('#cheats-screen [data-cheat="god"]').click();
  await sleep(150);
  const godAfter = await page.evaluate(() => ({ god: window.__SUNSET.cheats.godMode, label: document.querySelector('#cheats-screen [data-cheat="god"] b').textContent, active: document.querySelector('#cheats-screen [data-cheat="god"]').classList.contains('active') }));
  check('cheat toggles update state + UI', godAfter.god !== godBefore && godAfter.active && (godAfter.label === 'ON' || godAfter.label === 'OFF'), JSON.stringify({ godBefore, godAfter }));
  const moneyBefore = await page.evaluate(() => window.__SUNSET.money);
  await page.locator('#cheats-screen [data-cheat="money"]').click();
  await sleep(150);
  const moneyAfter = await page.evaluate(() => window.__SUNSET.money);
  check('cheat money action works', moneyAfter >= moneyBefore + 100000, `$${moneyBefore} -> $${moneyAfter}`);
  const vehiclesBefore = await page.evaluate(() => window.__SUNSET.vehicles.length);
  await page.locator('#cheats-screen [data-cheat="spawnVehicle"]').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 8000 }).catch(() => {});
  await sleep(300);
  const cheatResume = await page.evaluate(() => ({
    state: window.__SUNSET.state,
    vehicles: window.__SUNSET.vehicles.length,
    inVehicle: !!window.__SUNSET.player.inVehicle,
    cheatsHidden: document.getElementById('cheats-screen').classList.contains('hidden'),
    status: document.getElementById('cheat-status').textContent,
  }));
  check('cheat vehicle spawn resumes play with a new car', cheatResume.state === 'playing' && cheatResume.vehicles > vehiclesBefore, JSON.stringify(cheatResume));

  // health/max wanted/clear wanted via direct API (also used by UI)
  const cheatApi = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugHeal();
    g.player.health = 12;
    g.player.armor = 0;
    g.executeCheat('health');
    const healed = { health: g.player.health, armor: g.player.armor };
    g.executeCheat('maxWanted');
    const maxed = g.wanted.level;
    g.executeCheat('clearWanted');
    const cleared = g.wanted.level;
    return { healed, maxed, cleared };
  });
  check('health / max wanted / clear wanted cheats work', cheatApi.healed.health === 100 && cheatApi.healed.armor === 100 && cheatApi.maxed >= 4 && cheatApi.cleared === 0, JSON.stringify(cheatApi));

  // ============================================================ 9. CLEANUP / ERRORS
  check('no page errors during fix suite', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.screenshot({ path: 'shots/fix-final.png' });
} catch (err) {
  console.error('FIX TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} fix-suite checks passed`);
await writeFile('shots/fix-suite-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('FIX SUITE PASSED');
