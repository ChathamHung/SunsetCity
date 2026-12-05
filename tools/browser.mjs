// Shared Playwright-core bootstrap. Uses the Playwright bundled with Antigravity IDE
// because the sandbox cannot download browsers.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const PW_PATH = 'C:/Users/CH/AppData/Local/Programs/Antigravity IDE/resources/app/node_modules/playwright-core';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const require = createRequire(import.meta.url);
const pw = require(PW_PATH);

export async function launch({ headless = true, width = 1280, height = 720 } = {}) {
  const browser = await pw.chromium.launch({
    executablePath: CHROME,
    headless,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
    ],
    env: { ...process.env, TMP: resolve('.tmp'), TEMP: resolve('.tmp') },
    timeout: 30000,
  });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const logs = [];
  page.on('console', (m) => logs.push({ type: m.type(), text: m.text() }));
  page.on('pageerror', (e) => logs.push({ type: 'pageerror', text: e.message + '\n' + (e.stack || '') }));
  return { browser, context, page, logs };
}
