// v1.4 stability: single stable light count (no shader recompile storms), shader warmup,
// automatic quality fallback after long frames, and WebGL context-loss recovery.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5270;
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
  const { page } = launched;
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e.message)));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({ master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'low', invertY: false, showFps: false, subtitles: true, shake: true }));
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 180000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').click();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { const g = window.__SUNSET; g.ui.setLockOverlay(false); g.debugAdvance(0.6); if (g.missions.active) g.missions.failMission('qa', { silent: true }); g.debugClearWanted(); });
  await sleep(400);

  const lights = await page.evaluate(() => {
    const g = window.__SUNSET;
    const spots = [];
    g.scene.traverse((o) => { if (o.isSpotLight) spots.push({ name: o.name, visible: o.visible, intensity: o.intensity }); });
    return {
      spots,
      perVehicleLights: g.vehicles.filter((v) => v.headlightSpot).length,
      vehicleCount: g.vehicles.length,
      warmed: g.engine.warmed === true,
    };
  });
  check('scene has exactly one stable spotlight (no per-vehicle shader variants)', lights.spots.length === 1 && lights.spots[0].name === 'player-headlight' && lights.perVehicleLights === 0, JSON.stringify(lights));
  check('shader warmup ran during loading', lights.warmed === true);

  const programStability = await page.evaluate(async () => {
    const g = window.__SUNSET;
    g.engine.render();
    const before = g.engine.renderer.info.programs?.length || 0;
    const ids = [];
    for (let i = 0; i < 10; i++) ids.push(g.debugSpawnVehicle(i % 2 ? 'comet' : 'van'));
    g.debugAdvance(1.0);
    g.engine.render();
    const during = g.engine.renderer.info.programs?.length || 0;
    for (const id of ids) {
      const v = g.vehicles.find((x) => x.id === id);
      if (v) { const idx = g.vehicles.indexOf(v); if (idx >= 0) g.vehicles.splice(idx, 1); v.dispose(); }
    }
    g.debugAdvance(0.4);
    g.engine.render();
    const after = g.engine.renderer.info.programs?.length || 0;
    return { before, during, after, spots: (() => { let n = 0; g.scene.traverse((o) => { if (o.isSpotLight && o.visible) n++; }); return n; })() };
  });
  check('spawning/removing vehicles does not grow shader programs or light count', programStability.spots === 1 && programStability.during <= programStability.before + 1 && programStability.after <= programStability.before + 1, JSON.stringify(programStability));

  const qualityFallback = await page.evaluate(() => {
    const g = window.__SUNSET;
    g.debugSetQuality('high');
    const high = g.engine.qualityName;
    for (let i = 0; i < 3; i++) g.noteLongFrame(1.5);
    return { high, after: g.engine.qualityName, auto: g._autoQualityDropped === true };
  });
  check('repeated long frames automatically drop graphics quality to low', qualityFallback.high === 'high' && qualityFallback.after === 'low' && qualityFallback.auto, JSON.stringify(qualityFallback));

  const contextRecovery = await page.evaluate(async () => {
    const g = window.__SUNSET;
    const gl = g.engine.renderer.getContext();
    const ext = gl.getExtension('WEBGL_lose_context');
    if (!ext) return { error: 'no WEBGL_lose_context extension' };
    ext.loseContext();
    await new Promise((r) => setTimeout(r, 500));
    const lost = {
      flag: g._graphicsLost === true,
      overlay: !document.getElementById('graphics-lost').classList.contains('hidden'),
      contextLost: gl.isContextLost(),
    };
    ext.restoreContext();
    await new Promise((r) => setTimeout(r, 900));
    return {
      lost,
      restored: {
        flag: g._graphicsLost === false,
        overlayHidden: document.getElementById('graphics-lost').classList.contains('hidden'),
      },
    };
  });
  check('WebGL context loss pauses the game and shows a reload recovery panel', !contextRecovery.error && contextRecovery.lost.flag && contextRecovery.lost.overlay, JSON.stringify(contextRecovery));
  check('WebGL context restore hides the recovery panel', !contextRecovery.error && contextRecovery.restored.flag && contextRecovery.restored.overlayHidden, JSON.stringify(contextRecovery));

  check('no page errors during v1.4 desktop suite', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const errors = await page.evaluate(() => window.__SUNSET.errors);
  check('no in-game errors during v1.4 desktop suite', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: 'shots/v14-desktop.png' });
} catch (err) {
  console.error('V14 DESKTOP TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} v1.4 desktop checks passed`);
await writeFile('shots/v14-suite-report.json', JSON.stringify({ results, pageErrors }, null, 2));
if (failed.length) { console.log(failed); process.exit(1); }
console.log('V14 DESKTOP SUITE PASSED');
