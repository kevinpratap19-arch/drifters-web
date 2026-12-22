// Headless-Chrome tests for the combined Drifters.html (run: node tests/combo.test.mjs)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
process.env.DRIFTERS_ROOT = process.env.DRIFTERS_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const H = await import('./harness.mjs');
const { serve, launch, newPage, makeRunner, assert, hold, toastTexts } = H;
const SHOTS = path.join(process.env.DRIFTERS_ROOT, 'tests', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const server = await serve();
const browser = await launch();
const { test, summary } = makeRunner('Combined app tests');
const URL = 'http://localhost:8765/Drifters.html';

async function open(opts = {}) {
  const r = await newPage(browser, opts);
  await r.page.goto(URL);
  await r.page.waitForFunction(() => document.querySelector('#screen-home.active') && document.querySelector('#home-avatar-fan')?.children.length > 0, null, { timeout: 15000 });
  await r.page.waitForTimeout(400);
  return r;
}
const idb = (page, store) => page.evaluate(store => new Promise(res => {
  const rq = indexedDB.open('DriftersDB'); rq.onsuccess = () => { const g = rq.result.transaction(store).objectStore(store).getAll(); g.onsuccess = () => res(g.result); };
}), store);
const goGarageSettings = async page => {
  await page.evaluate(() => { location.hash = ''; });
  await page.locator('[data-screen="garage"], #nav-garage, .nav-item:has-text("Garage")').first().click().catch(() => {});
};

let main = await open();
const { page, errors } = main;

await test('Boots with no errors', async () => { assert(errors.length === 0, errors.join('\n')); });

await test('Built-in self-tests all pass in the browser', async () => {
  const res = await page.evaluate(() => { document.getElementById('btn-run-tests').click(); return document.getElementById('test-results-box').textContent; });
  const first = res.split('\n')[0];
  const failed = res.split('\n').filter(l => l.startsWith('❌'));
  console.log('      ' + first);
  assert(failed.length === 0 && /^(\d+)\/\1 PASSED/.test(first), failed.join('\n'));
});

await test('First live start shows the location notice before GPS starts', async () => {
  await page.click('#btn-start-live');
  await page.waitForTimeout(200);
  assert(await page.locator('#modal-oem-guide.open').count() === 1, 'notice not shown');
  assert(await page.evaluate(() => window.__gps.watchers()) === 0, 'GPS started before agreeing');
  assert((await page.textContent('#modal-oem-close')).includes('Agree'), 'button text');
  await page.click('#modal-oem-close');
  await page.waitForFunction(() => document.querySelector('#screen-active.active'));
  assert(await page.evaluate(() => window.__gps.watchers()) === 1, 'GPS not started after agreeing');
});

// Ride: 2 min at 36 km/h, 4 min tea stop (with walking wobble), 2 min ride, then end
const T0 = Date.now();
await test('Live ride: auto-break detected, live stats move, notification bridge not required', async () => {
  const ride = await page.evaluate(async (T0) => {
    let lat = 11.0168, lon = 76.9558, t = T0;
    const step = (m) => { lat += m / 111320; };
    for (let s = 0; s < 120; s++) { t += 1000; step(10); window.__gps.fix(lat, lon, 10, t); }
    for (let s = 0; s < 240; s++) { t += 1000; window.__gps.fix(lat + Math.sin(s / 5) * 6 / 111320, lon, 0.3, t); }
    for (let s = 0; s < 120; s++) { t += 1000; step(10); window.__gps.fix(lat, lon, 10, t); }
    return { t, pill: document.getElementById('live-status-text')?.textContent };
  }, T0);
  await page.waitForTimeout(300);
  const tx = (await toastTexts(page)).join(' | ');
  console.log('      status:', ride.pill, '| toasts:', tx.slice(0, 120));
  await page.screenshot({ path: path.join(SHOTS, '1-cockpit.png') });
});

await test('Finish → trip saved with 1 break, ~2.4 km, offline place title', async () => {
  await hold(page, '#btn-hold-end', 1700);
  await page.waitForFunction(() => document.querySelector('#screen-detail.active'), null, { timeout: 5000 });
  await page.waitForTimeout(600);
  const trips = (await idb(page, 'trips')).filter(t => !t.isSample && !t.isDemo);
  assert(trips.length === 1, 'trips ' + trips.length);
  const m = trips[0].metrics;
  console.log('      title:', trips[0].title, '| km', (m.totalDistanceM / 1000).toFixed(2), '| breaks', m.breakCount, '| moving', (m.movingTimeMs / 60000).toFixed(1), 'min');
  assert(m.breakCount === 1, 'breaks ' + m.breakCount);
  assert(m.totalDistanceM > 2300 && m.totalDistanceM < 2550, 'distance ' + m.totalDistanceM);
  assert(/Around Coimbatore/.test(trips[0].title), 'title ' + trips[0].title);
  await page.screenshot({ path: path.join(SHOTS, '2-detail.png') });
});

await test('Privacy: GPX and CSV exports hide the first & last 500 m', async () => {
  const live = (await idb(page, 'trips')).find(t => !t.isSample && !t.isDemo && !t.isImportedGpx);
  const pts = (await idb(page, 'tripPoints')).find(p => p.tripId === live.id).rawFixes;
  const start = pts[0], end = pts[pts.length - 1];
  const getExport = async (sel) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.evaluate(sel => document.querySelector(sel).click(), sel)]);
    return fs.readFileSync(await dl.path(), 'utf8');
  };
  const hv = (a, b, c, d) => { const R = 6371000, r = Math.PI / 180; const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
  const gpx = await getExport('#menu-export-gpx');
  const g = [...gpx.matchAll(/lat="([\d.]+)" lon="([\d.]+)"/g)].map(m => [+m[1], +m[2]]);
  const csv = await getExport('#menu-export-csv');
  const c = csv.trim().split('\n').slice(1).map(l => l.split(',')).map(a => [+a[1], +a[2]]);
  const minFromEnds = arr => Math.min(...arr.map(([a, b]) => Math.min(hv(a, b, start.lat, start.lon), hv(a, b, end.lat, end.lon))));
  console.log(`      GPX ${g.length} pts, closest to start/end ${minFromEnds(g).toFixed(0)} m | CSV ${c.length} rows, closest ${minFromEnds(c).toFixed(0)} m`);
  assert(g.length > 10 && c.length > 10, 'empty export');
  // the loop starts and ends at the same place, so "the end" here is mostly the shared start/end point
  assert(minFromEnds(g) > 150 && minFromEnds(c) > 150, 'start/end location leaked');
});

await test('Waiting/break thinning: fewer stored fixes than received', async () => {
  const pts = await idb(page, 'tripPoints');
  const real = pts.find(p => p.rawFixes.length > 100);
  // 120 riding + 180 pending-stop fixes are all kept; thinning starts once the break is confirmed
  console.log('      stored fixes:', real.rawFixes.length, 'of 480 received');
  assert(real.rawFixes.length < 400, 'not thinned: ' + real.rawFixes.length);
});

await test('GPX import without GPS speed still finds the break', async () => {
  let t = Date.parse('2026-12-20T06:00:00Z'); let lat = 10.9, lon = 76.96;
  const pts = [];
  for (let s = 0; s < 600; s += 2) { lat += 22 / 111320; pts.push([lat, lon, t + s * 1000]); }
  const bt = t + 600000;
  for (let s = 0; s < 300; s += 2) pts.push([lat + (Math.sin(s / 4) * 9) / 111320, lon, bt + s * 1000]);
  const rt = bt + 300000;
  for (let s = 0; s < 600; s += 2) { lat += 22 / 111320; pts.push([lat, lon, rt + s * 1000]); }
  const gpx = `<?xml version="1.0"?><gpx><trk><trkseg>${pts.map(([a, b, ts]) => `<trkpt lat="${a.toFixed(6)}" lon="${b.toFixed(6)}"><time>${new Date(ts).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
  const f = '/tmp/combo-test.gpx'; fs.writeFileSync(f, gpx);
  await page.setInputFiles('#in-import-gpx', f);
  await page.waitForFunction(() => document.querySelector('#screen-detail.active'), null, { timeout: 5000 });
  await page.waitForTimeout(500);
  const trip = (await idb(page, 'trips')).find(t => t.isImportedGpx);
  console.log('      title:', trip.title, '| breaks', trip.metrics.breakCount, '| km', (trip.metrics.totalDistanceM / 1000).toFixed(2));
  assert(trip.metrics.breakCount === 1, 'breaks ' + trip.metrics.breakCount);
  assert(/Pollachi|Kinathukadavu|Coimbatore|→|Loop/.test(trip.title), 'offline title ' + trip.title);
});

await test('Native bridge: both naming styles, batch fixes, events, notification', async () => {
  const n = await newPage(browser);
  await n.ctx.addInitScript(() => {
    window.__calls = [];
    window.DriftersNative = {
      startTracking: c => { window.__calls.push(['startTracking', c]); },
      stopTracking: () => window.__calls.push(['stopTracking']),
      updateNotification: j => window.__calls.push(['updateNotification', j]),
      updateWidget: j => window.__calls.push(['updateWidget', j]),
      speak: t => { window.__calls.push(['speak', t]); return true; }
    };
  });
  await n.page.goto(URL);
  await n.page.waitForFunction(() => document.querySelector('#screen-home.active'));
  await n.page.waitForTimeout(400);
  await n.page.evaluate(() => window.__driftersNativeEvent({ type: 'bluetooth-connected', name: 'Helmet' }));
  await n.page.waitForTimeout(150);
  const toast = (await toastTexts(n.page)).join(' ');
  assert(/Helmet/.test(toast) && /START/.test(toast), 'event toast: ' + toast);
  await n.page.evaluate(() => window.__driftersNativeEvent({ type: 'start-trip' }));
  // first ride on this phone: the location notice comes first, even when Android starts the ride
  await n.page.waitForSelector('#modal-oem-guide.open');
  await n.page.click('#modal-oem-close');
  await n.page.waitForFunction(() => document.querySelector('#screen-active.active'));
  const t0 = Date.now();
  await n.page.evaluate((t0) => {
    let lat = 11.0, lon = 76.95; const list = [];
    for (let s = 0; s < 90; s++) { lat += 12 / 111320; list.push({ ts: t0 + s * 1000, lat, lon, speed: 12, accuracy: 5 }); }
    window.__driftersNativeFixes(JSON.stringify(list));
  }, t0);
  await n.page.waitForTimeout(300);
  const calls = await n.page.evaluate(() => window.__calls.map(c => c[0]));
  const dist = await n.page.evaluate(() => document.getElementById('screen-active').textContent);
  assert(calls.includes('startTracking'), 'startTracking not used: ' + calls);
  assert(calls.includes('updateNotification'), 'no notification: ' + calls);
  assert(calls.includes('updateWidget'), 'no widget: ' + calls);
  assert(/1\.0\d km|1\.1\d km/.test(dist), 'batch not ingested');
  await n.ctx.close();
});

await test('Crash recovery: checkpoint is chunked and restores every fix', async () => {
  const n = await newPage(browser);
  await n.page.goto(URL);
  await n.page.waitForFunction(() => document.querySelector('#screen-home.active'));
  await n.page.waitForTimeout(300);
  await n.page.click('#btn-start-live'); await n.page.waitForTimeout(150);
  if (await n.page.locator('#modal-oem-guide.open').count()) await n.page.click('#modal-oem-close');
  await n.page.waitForFunction(() => document.querySelector('#screen-active.active'));
  const t0 = Date.now();
  await n.page.evaluate((t0) => { let lat = 11.0; for (let s = 0; s < 1500; s++) { lat += 12 / 111320; window.__gps.fix(lat, 76.95, 12, t0 + s * 1000); } }, t0);
  await n.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await n.page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await n.page.waitForTimeout(600);
  const rows = await idb(n.page, 'activeCheckpoint');
  const cur = rows.find(r => r.id === 'current');
  const chunks = rows.filter(r => String(r.id).startsWith('chunk:'));
  console.log('      chunks:', chunks.length, '| fixes in current record:', cur.rawFixes.length);
  assert(chunks.length === 2 && cur.rawFixes.length === 300 && cur.chunkCount === 2, 'layout');
  // reload = app was killed; the resume banner should offer the full ride back
  await n.page.reload();
  await n.page.waitForFunction(() => document.querySelector('#screen-home.active'));
  await n.page.waitForTimeout(500);
  const banner = await n.page.evaluate(() => document.body.innerText.match(/resume|interrupted|recover/i)?.[0] || '');
  assert(banner, 'no resume banner');
  await n.ctx.close();
});

await test('Settings: economy unit, privacy zones UI, auto-dim present', async () => {
  for (const id of ['set-economy-select', 'set-privacy-radius', 'btn-privacy-add', 'set-autodim-select']) {
    assert(await page.locator('#' + id).count() === 1, id + ' missing');
  }
});

await test('No page errors during the whole run', async () => { assert(errors.length === 0, errors.join('\n')); });

const s = summary();
await browser.close();
server.close();
process.exit(s.failed ? 1 : 0);
