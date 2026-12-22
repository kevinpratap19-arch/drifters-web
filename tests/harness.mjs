import { createRequire } from 'module';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
function loadPlaywright() {
  try { return require('playwright'); } catch {}
  return require('/opt/npm-tools/node_modules/playwright'); // sandbox location
}
export const { chromium } = loadPlaywright();

export const TESTS = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = process.env.DRIFTERS_ROOT || path.resolve(TESTS, '..'); // folder containing the page
// The page is Drifters.html next to the tests folder, or index.html (repository drifters-web)
export const PAGE_FILE = [process.env.DRIFTERS_PAGE, path.join(ROOT, 'Drifters.html'), path.join(ROOT, 'index.html')].find(f => f && fs.existsSync(f));

// Gives the behaviour tests a look inside (never part of the published page)
function withHook(html) {
  const end = html.lastIndexOf('})();', html.lastIndexOf('</script>'));
  return html.slice(0, end) + `\nwindow.__t={GeoMath,DB,computeDashboardAnalytics,fetchAndApplyDemElevation,fetchOpenMeteoWeather,buildSosMessage,openTripDetail,startSession,createCrashGuard,get appState(){return appState},get activeSession(){return activeSession},loadMapLibreAsync,saveMeta,reprocessAndPersistOpenedTrip,get openedTripRaw(){return openedTripRaw},deleteTripWithUndo,saveActiveCheckpoint};\n` + html.slice(end);
}
export const SHOTS = path.join(TESTS, 'shots');
export const ORIGINAL_HTML = process.env.DRIFTERS_ORIGINAL || ''; // optional: old app file for the upgrade test
fs.mkdirSync(SHOTS, { recursive: true });

// Minimal static server so the app runs on http://localhost (a secure context, like a real install)
export function serve(port = 8765) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('?')[0]);
    if (name === '/Drifters.html' || name === '/Drifters-hook.html') {
      const html = fs.readFileSync(PAGE_FILE, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(name === '/Drifters.html' ? html : withHook(html));
      return;
    }
    const p = path.join(ROOT, name);
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    const type = p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise(r => server.listen(port, () => r(server)));
}

export const APP_URL = 'http://localhost:8765/Drifters.html';

export async function launch() {
  const exe = process.env.CHROME_PATH || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
  return chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
}

// Fake GPS so fixes can be fed deterministically
export const FAKE_GPS = `(() => {
  const watchers = new Map(); let nextId = 1;
  const fake = {
    getCurrentPosition(s, e) {
      const f = window.__gpsLast;
      if (f) setTimeout(() => s({ timestamp: Date.now(), coords: { latitude: f.lat, longitude: f.lon, speed: 0, accuracy: 6, altitude: 400 } }), 10);
      else setTimeout(() => e && e({ code: 3, message: 'timeout' }), 10);
    },
    watchPosition(s, e) { const id = nextId++; watchers.set(id, { s, e }); return id; },
    clearWatch(id) { watchers.delete(id); }
  };
  Object.defineProperty(navigator, 'geolocation', { value: fake, configurable: true });
  window.__gps = {
    fix(lat, lon, speedMs, ts, acc = 5, alt = 400) {
      window.__gpsLast = { lat, lon };
      for (const { s } of watchers.values()) s({ timestamp: ts, coords: { latitude: lat, longitude: lon, speed: speedMs, accuracy: acc, altitude: alt } });
    },
    error(code, message) { for (const { e } of watchers.values()) e && e({ code, message }); },
    watchers() { return watchers.size; }
  };
})();`;

export async function newPage(browser, { fakeGps = true, mapStub = false, permissions = ['geolocation'], storageState } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    permissions, acceptDownloads: true, storageState
  });
  if (fakeGps) await ctx.addInitScript(FAKE_GPS);
  // The sandbox has no internet: the map CDN is either stubbed or fails fast like it would offline
  await ctx.route('https://unpkg.com/**', route => {
    if (mapStub && route.request().url().endsWith('.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(TESTS, 'maplibre-stub.js'), 'utf8') });
    }
    if (mapStub && route.request().url().endsWith('.css')) return route.fulfill({ contentType: 'text/css', body: '' });
    return route.abort();
  });
  await ctx.route('https://tiles.openfreemap.org/**', r => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|Load failed/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  return { ctx, page, errors };
}

export async function boot(page) {
  await page.goto(APP_URL);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 15000 });
}

// Tiny test runner
export function makeRunner(name) {
  const results = [];
  async function test(title, fn) {
    const t0 = Date.now();
    try {
      await fn();
      results.push({ title, ok: true, ms: Date.now() - t0 });
      console.log(`  ✔ ${title}`);
    } catch (e) {
      results.push({ title, ok: false, err: e.message });
      console.log(`  ✘ ${title}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`);
    }
  }
  function summary() {
    const failed = results.filter(r => !r.ok);
    console.log(`\n${name}: ${results.length - failed.length}/${results.length} passed`);
    return { name, results, failed: failed.length };
  }
  return { test, summary };
}

export function assert(cond, msg) { if (!cond) throw new Error(msg); }
export function near(a, b, tol, msg) { if (!(Math.abs(a - b) <= tol)) throw new Error(`${msg}: got ${a}, expected ${b} ±${tol}`); }

// Press-and-hold on an element (hold-to-confirm buttons)
export async function hold(page, selector, ms = 1500) {
  const el = page.locator(selector);
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

export async function toastTexts(page) {
  return page.$$eval('#toast-stack .toast-item', els => els.map(e => e.textContent.trim()));
}

// Start a live trip, accepting the one-time location notice and battery tip if they appear
export async function startLive(page) {
  await page.click('#btn-start-live');
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(150);
    if (await page.locator('#modal-disclosure.open').count()) { await page.click('#btn-disclosure-accept'); continue; }
    if (await page.locator('#modal-battery.open').count()) { await page.click('#btn-battery-continue'); continue; }
  }
  await page.waitForFunction(() => document.querySelector('.screen.active').id === 'screen-active');
}
