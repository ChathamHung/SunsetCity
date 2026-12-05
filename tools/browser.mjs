// Shared Playwright-core bootstrap for automated browser tests.
// Resolves a locally installed Playwright and Chromium/Chrome (nothing is downloaded).
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);

function resolvePlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    'playwright-core',
    'playwright',
    'C:/Users/CH/AppData/Local/Programs/Antigravity IDE/resources/app/node_modules/playwright-core',
    '/Applications/Antigravity IDE.app/Contents/Resources/app/node_modules/playwright-core',
    '/usr/lib/code/node_modules/playwright-core',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      const mod = require(c);
      if (mod && mod.chromium) return mod;
      if (mod && mod.default && mod.default.chromium) return mod.default;
    } catch { /* try next */ }
  }
  throw new Error(
    'Could not find playwright-core. Install it with "npm i -D playwright-core" or set PLAYWRIGHT_CORE_PATH. ' +
    'SUNSET CITY tests never download browsers; they use an installed Chrome/Edge.',
  );
}

function resolveBrowser() {
  const env = process.env;
  const candidates = [
    env.CHROME_PATH,
    env.BROWSER_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('No Chrome/Edge found for tests. Set CHROME_PATH to a Chromium-based browser.');
}

const pw = resolvePlaywright();
const browserPath = resolveBrowser();

export async function launch({ headless = true, width = 1280, height = 720, hasTouch = false, mobile = false } = {}) {
  const browser = await pw.chromium.launch({
    executablePath: browserPath,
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
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    hasTouch,
    isMobile: mobile,
  });
  const page = await context.newPage();
  const logs = [];
  page.on('console', (m) => logs.push({ type: m.type(), text: m.text() }));
  page.on('pageerror', (e) => logs.push({ type: 'pageerror', text: e.message + '\n' + (e.stack || '') }));
  return { browser, context, page, logs };
}
