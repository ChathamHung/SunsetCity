// v1.4 mobile render safety: old high/ultra mobile settings migrate to medium, no MSAA,
// no shadow maps, no real spotlights, capped pixel ratio, warmup and a stable frame loop.
import { launch } from './browser.mjs';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 5271;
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
    // simulates an existing user who previously had high graphics selected
    localStorage.setItem('sunsetcity.settings.v1', JSON.stringify({ master: 80, music: 55, sfx: 85, sensitivity: 1, fov: 76, quality: 'high', invertY: false, showFps: true, subtitles: true, shake: true }));
    window.__fsRequested = false;
    try { Element.prototype.requestFullscreen = function () { window.__fsRequested = true; return Promise.resolve(); }; } catch { }
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__SUNSET_READY__ === true, null, { timeout: 180000 });
  await page.evaluate(() => window.__SUNSET.ui.setLockOverlay(false));
  await page.locator('#btn-new').tap();
  await page.waitForFunction(() => window.__SUNSET?.state === 'playing', null, { timeout: 30000 });
  await page.evaluate(() => { const g = window.__SUNSET; g.ui.setLockOverlay(false); g.debugAdvance(0.8); if (g.missions.active) g.missions.failMission('qa', { silent: true }); g.debugClearWanted(); });
  await sleep(600);

  const profile = await page.evaluate(() => {
    const g = window.__SUNSET;
    const gl = g.engine.renderer.getContext();
    const attrs = gl.getContextAttributes();
    let visibleSpots = 0;
    g.scene.traverse((o) => { if (o.isSpotLight && o.visible) visibleSpots++; });
    return {
      isMobile: g.engine.isMobile,
      quality: g.engine.qualityName,
      savedQuality: g.settings.quality,
      antialias: attrs.antialias,
      shadows: g.engine.renderer.shadowMap.enabled,
      pixelRatio: g.engine.renderer.getPixelRatio(),
      visibleSpots,
      headlightVisible: g.playerHeadlight.visible,
      contextLost: gl.isContextLost(),
      warmed: g.engine.warmed === true,
      render: { calls: g.engine.renderer.info.render.calls, triangles: g.engine.renderer.info.render.triangles },
    };
  });
  check('mobile migrates legacy high graphics to the safe medium profile', profile.isMobile && profile.savedQuality === 'medium' && profile.quality === 'medium', JSON.stringify(profile));
  check('mobile renderer disables MSAA, shadows, spotlights and caps DPR', profile.antialias === false && profile.shadows === false && profile.visibleSpots === 0 && profile.headlightVisible === false && profile.pixelRatio <= 1.25, JSON.stringify(profile));
  check('mobile warmup completed and world geometry is being rendered', profile.warmed && !profile.contextLost && profile.render.calls > 20 && profile.render.triangles > 1000, JSON.stringify(profile.render));

  // Exercise the paths that previously caused shader recompile storms and hitches.
  const churn = await page.evaluate(async () => {
    const g = window.__SUNSET;
    for (let round = 0; round < 3; round++) {
      const ids = [];
      for (let i = 0; i < 10; i++) ids.push(g.debugSpawnVehicle(i % 2 ? 'police' : 'stallion'));
      g.debugAdvance(0.8);
      for (const id of ids) {
        const v = g.vehicles.find((x) => x.id === id);
        if (v) { const idx = g.vehicles.indexOf(v); if (idx >= 0) g.vehicles.splice(idx, 1); v.dispose(); }
      }
      g.debugAdvance(0.4);
      await new Promise((r) => requestAnimationFrame(r));
    }
    const gl = g.engine.renderer.getContext();
    let visibleSpots = 0;
    g.scene.traverse((o) => { if (o.isSpotLight && o.visible) visibleSpots++; });
    return { contextLost: gl.isContextLost(), state: g.state, visibleSpots, programs: g.engine.renderer.info.programs?.length || 0, errors: g.errors.slice(-5) };
  });
  check('mobile survives heavy vehicle spawn/dispose churn without context loss', !churn.contextLost && churn.state === 'playing' && churn.visibleSpots === 0 && churn.errors.length === 0, JSON.stringify(churn));

  // context-loss recovery panel on mobile as well
  const ctx = await page.evaluate(async () => {
    const g = window.__SUNSET;
    const ext = g.engine.renderer.getContext().getExtension('WEBGL_lose_context');
    if (!ext) return { supported: false };
    ext.loseContext();
    await new Promise((r) => setTimeout(r, 450));
    const shown = !document.getElementById('graphics-lost').classList.contains('hidden');
    ext.restoreContext();
    await new Promise((r) => setTimeout(r, 700));
    return { supported: true, shown, hidden: document.getElementById('graphics-lost').classList.contains('hidden') };
  });
  check('mobile context loss shows the recovery panel and restores cleanly', !ctx.supported || (ctx.shown && ctx.hidden), JSON.stringify(ctx));

  await page.screenshot({ path: 'shots/v14-mobile.png' });
  check('no page errors on v1.4 mobile', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  const ingame = await page.evaluate(() => ({ errors: window.__SUNSET.errors, state: window.__SUNSET.state }));
  check('no in-game errors on v1.4 mobile', ingame.errors.length === 0, JSON.stringify(ingame));
} catch (err) {
  console.error('V14 MOBILE TEST ERROR', err);
  results.push({ n: 'harness', ok: false, d: String(err) });
} finally {
  try { if (browser) await browser.close(); } catch { }
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} v1.4 mobile checks passed`);
if (failed.length) { console.log(failed); process.exit(1); }
console.log('V14 MOBILE SUITE PASSED');
