import { launch } from './browser.mjs';
import { writeFile, mkdir } from 'node:fs/promises';

await mkdir('shots', { recursive: true });
const { browser, page, logs } = await launch();
try {
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#123">
  <canvas id="c" width="640" height="360" style="width:640px;height:360px"></canvas>
  <script>
    const gl = document.getElementById('c').getContext('webgl2');
    window.__info = gl ? { ok:true, version: gl.getParameter(gl.VERSION), renderer: gl.getParameter(gl.RENDERER) } : { ok:false };
    if (gl) { gl.clearColor(0.9,0.3,0.1,1); gl.clear(gl.COLOR_BUFFER_BIT); }
  <\/script></body></html>`);
  const info = await page.evaluate(() => window.__info);
  await page.screenshot({ path: 'shots/webgl-test.png' });
  console.log(JSON.stringify({ info, logs }, null, 2));
} finally {
  await browser.close();
}
