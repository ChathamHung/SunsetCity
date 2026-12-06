// Real-interaction E2E: marker auto-start, full first mission, tapes, shops, death/respawn, save.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5208;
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
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(1); });

  // ---- mission marker auto-start ----
  await page.evaluate(() => {
    const g = window.__SUNSET;
    const lm = g.world.city.landmarks.safehouse;
    g.debugTeleport(lm.x + 1.5, lm.z + 1.5);
    g.debugAdvance(1);
  });
  const started = await page.evaluate(() => window.__SUNSET.getState().mission);
  check('walking into mission marker auto-starts mission', !!started, started ? started.title : 'none');

  // ---- mission 1 playthrough with real movement steps ----
  const m1 = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.missions.startCooldown = 0;
    g.debugAdvance(0.5);
    g.debugTeleportTo('club');
    for (let i = 0; i < 12; i++) {
      g.debugAdvance(0.35);
      g.debugSkipDialogue();
      const step = g.missions.active?.step;
      if (!g.missions.active) break;
      if (step && step.type === 'goto' && step.requireVehicle) break;
    }
    const beforeCar = g.getState().mission;
    const id = g.debugSpawnVehicle('stallion');
    const v = g.vehicles.find((x) => x.id === id);
    if (v) {
      g.player.setPosition(v.pos.x + 2.2, v.pos.z, Math.PI / 2);
      g.enterVehicle(v);
    }
    g.debugAdvance(0.4);
    const inCar = !!g.player.inVehicle;
    const lm = g.world.city.landmarks.garage;
    if (g.player.inVehicle) {
      const car = g.player.inVehicle;
      car.teleport(lm.x, lm.z, car.heading);
      g.player.pos.set(lm.x, 0, lm.z);
    }
    for (let i = 0; i < 12; i++) {
      g.debugAdvance(0.35);
      g.debugSkipDialogue();
      if (!g.missions.active) break;
    }
    const st = g.getState();
    return { beforeCar, inCar, completed: st.completedMissions, money: st.money, mission: st.mission };
  });
  check('reaching the club advances the mission', !!m1.beforeCar && m1.beforeCar.step >= 1, JSON.stringify(m1.beforeCar));
  check('player can enter a car for the delivery objective', m1.inCar);
  check('first mission completes through real objectives', m1.completed.includes('first_light'), JSON.stringify(m1));
  check('first mission reward paid', m1.money >= 800, `$${m1.money}`);
  await page.screenshot({ path: 'shots/e2e-mission1.png' });

  // ---- tapes ----
  const tapeBefore = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    const tape = g.tapeEntities.find((t) => !t.collected);
    const before = { count: g.collectedTapes.length, money: g.money, id: tape?.id };
    if (tape) { g.debugTeleport(tape.x, tape.z); g.debugAdvance(0.6); }
    return before;
  });
  const tapeAfter = await page.evaluate(() => ({ count: window.__SUNSET.collectedTapes.length, money: window.__SUNSET.money }));
  check('mixtape pickup works', tapeAfter.count === tapeBefore.count + 1, `${tapeBefore.count} -> ${tapeAfter.count}`);
  check('mixtape awards cash', tapeAfter.money >= tapeBefore.money + 100, `$${tapeBefore.money} -> $${tapeAfter.money}`);

  // ---- gun shop ----
  await page.evaluate(() => {
    const g = window.__SUNSET;
    g.traffic.max = 0;
    g.traffic.clear();
    for (const p of [...g.peds.list]) p.dispose();
  });
  const shopBefore = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugAddMoney(2000);
    g.debugTeleportTo('gunshop');
    g.debugAdvance(0.6);
    return { money: g.money, smg: g.player.weapons.smg.owned };
  });
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => window.__SUNSET?.player?.weapons?.smg?.owned === true, null, { timeout: 6000 }).catch(() => {});
  await sleep(250);
  const shopAfter = await page.evaluate(() => ({ money: window.__SUNSET.money, smg: window.__SUNSET.player.weapons.smg.owned, weapon: window.__SUNSET.player.weaponId }));
  check('gun shop sells the SMG with E', shopAfter.smg && !shopBefore.smg, JSON.stringify(shopAfter));
  check('gun shop charges cash', shopAfter.money === shopBefore.money - 900, `$${shopBefore.money} -> $${shopAfter.money}`);
  check('bought weapon becomes active', shopAfter.weapon === 'smg', shopAfter.weapon);

  // ---- hospital ----
  await page.evaluate(() => { window.__SUNSET.debugTeleportTo('hospital'); window.__SUNSET.debugAdvance(0.3); });
  await sleep(300);
  const hospBefore = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.player.health = 40;
    return { health: g.player.health, money: g.money };
  });
  await page.keyboard.press('KeyE');
  await page.waitForFunction((money) => window.__SUNSET.money < money, hospBefore.money, { timeout: 6000 }).catch(() => {});
  await sleep(250);
  const hospAfter = await page.evaluate(() => ({ health: window.__SUNSET.player.health, money: window.__SUNSET.money }));
  check('hospital heals for cash', hospAfter.health > hospBefore.health && hospAfter.money < hospBefore.money, JSON.stringify({ hospBefore, hospAfter }));

  // ---- safehouse save ----
  await page.evaluate(() => { window.__SUNSET.debugTeleportTo('safehouse'); window.__SUNSET.debugAdvance(0.6); });
  await page.keyboard.press('KeyE');
  await page.evaluate(() => window.__SUNSET.debugAdvance(0.4));
  const saveExists = await page.evaluate(() => !!localStorage.getItem('sunsetcity.save.v1'));
  check('safehouse saves the game', saveExists);

  // ---- death + respawn ----
  const beforeDeath = await page.evaluate(() => window.__SUNSET.money);
  await page.evaluate(() => window.__SUNSET.debugKillPlayer());
  await sleep(600);
  const deadState = await page.evaluate(() => window.__SUNSET.state);
  check('death screen state', deadState === 'dead', deadState);
  await page.screenshot({ path: 'shots/e2e-death.png' });
  await page.locator('#btn-respawn').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 20000 });
  await page.evaluate(() => { window.__SUNSET.ui.setLockOverlay(false); window.__SUNSET.debugAdvance(0.5); });
  const respawned = await page.evaluate(() => window.__SUNSET.getState());
  const hosp = await page.evaluate(() => window.__SUNSET.world.city.landmarks.hospital);
  const dist = Math.hypot(respawned.player.x - hosp.x, respawned.player.z - hosp.z);
  check('respawn restores health and moves to hospital', respawned.health === 100 && dist < 30, `dist=${dist.toFixed(1)} health=${respawned.health}`);
  check('respawn charges a hospital penalty', respawned.money < beforeDeath, `$${beforeDeath} -> $${respawned.money}`);
  check('wanted cleared after death', respawned.wanted === 0);

  // ---- static collision: player cannot walk through a building ----
  const collisionCheck = await page.evaluate(() => {
    const g = window.__SUNSET;
    if (g.player.inVehicle) g.exitVehicle();
    const box = g.collision.boxes.find((b) => (b.maxX - b.minX) > 14 && (b.maxZ - b.minZ) > 14 && b.height > 8);
    if (!box) return { ok: false, reason: 'no suitable building' };
    const cx = (box.minX + box.maxX) / 2;
    const cz = (box.minZ + box.maxZ) / 2;
    let startX = box.minX - 3, startZ = cz;
    if (g.collision.isBlockedAt(startX, startZ, 0.5)) startX = box.maxX + 3;
    g.debugTeleport(startX, startZ);
    g.camera.yaw = Math.atan2(-(cx - startX), -(cz - startZ));
    g.input.keys.add('KeyW');
    g.debugAdvance(2.5);
    g.input.keys.delete('KeyW');
    const p = g.player.pos;
    const inside = p.x > box.minX + 0.1 && p.x < box.maxX - 0.1 && p.z > box.minZ + 0.1 && p.z < box.maxZ - 0.1;
    return { ok: !inside, pos: { x: +p.x.toFixed(1), z: +p.z.toFixed(1) }, box: { minX: box.minX, maxX: box.maxX, minZ: box.minZ, maxZ: box.maxZ } };
  });
  check('static buildings block the player (no walking through walls)', collisionCheck.ok, JSON.stringify(collisionCheck));

  check('no page errors during interactions', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: 'shots/e2e-respawn.png' });
} catch (err) {
  console.error('E2E ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} interaction checks passed`);
await writeFile('shots/e2e-interactions-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('INTERACTION E2E PASSED');
