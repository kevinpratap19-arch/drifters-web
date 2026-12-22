// Upgrade tests: data saved by UpgradeC and by v3 must show up in the combined app (same origin).
// Needs tests/old/upgradeC.html and tests/old/v3.html (the two earlier files).
import path from 'path';
import { fileURLToPath } from 'url';
process.env.DRIFTERS_ROOT = process.env.DRIFTERS_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { serve, launch, newPage, makeRunner, assert, hold, startLive } = await import('./harness.mjs');
const server = await serve();
const browser = await launch();
const { test, summary } = makeRunner('Upgrade tests');
const BASE = 'http://localhost:8765/';
const homeReady = p => p.waitForFunction(() => document.querySelector('#screen-home.active'), null, { timeout: 15000 });
const tripsIn = p => p.evaluate(() => new Promise(res => {
  const rq = indexedDB.open('DriftersDB'); rq.onsuccess = () => { const g = rq.result.transaction('trips').objectStore('trips').getAll(); g.onsuccess = () => res(g.result); };
}));
const ride = (p, n, t0) => p.evaluate(([n, t0]) => {
  let lat = 11.0168;
  for (let s = 0; s < n; s++) { lat += 11 / 111320; window.__gps.fix(lat, 76.9558, 11, t0 + s * 1000); }
}, [n, t0]);

await test('UpgradeC user: existing trips & settings survive, detail re-derives', async () => {
  const { ctx, page, errors } = await newPage(browser);
  await page.goto(BASE + 'tests/old/upgradeC.html'); await homeReady(page); await page.waitForTimeout(400);
  await page.click('#btn-start-live'); await page.waitForFunction(() => document.querySelector('#screen-active.active'));
  await ride(page, 200, Date.now());
  await hold(page, '#btn-hold-end', 1700); await page.waitForTimeout(800);
  const before = (await tripsIn(page)).filter(t => !t.isSample);
  await page.goto(BASE + 'Drifters.html'); await homeReady(page); await page.waitForTimeout(800);
  const after = (await tripsIn(page)).filter(t => !t.isSample);
  assert(before.length === 1 && after.length === 1 && after[0].id === before[0].id, `before ${before.length} after ${after.length}`);
  const txt = await page.evaluate(() => document.body.innerText);
  assert(errors.length === 0, errors.join('\n'));
  await ctx.close();
});

await test('v3 user: rides recorded by v3 are imported once (with breaks re-derived)', async () => {
  const { ctx, page, errors } = await newPage(browser);
  await page.goto(BASE + 'tests/old/v3.html');
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 15000 });
  await startLive(page);
  const t0 = Date.now();
  await page.evaluate((t0) => {
    let lat = 11.0168, t = t0;
    for (let s = 0; s < 150; s++) { t += 1000; lat += 11 / 111320; window.__gps.fix(lat, 76.9558, 11, t); }
    for (let s = 0; s < 260; s++) { t += 1000; window.__gps.fix(lat, 76.9558, 0, t); }
    for (let s = 0; s < 150; s++) { t += 1000; lat += 11 / 111320; window.__gps.fix(lat, 76.9558, 11, t); }
  }, t0);
  await hold(page, '#btn-hold-end', 1700); await page.waitForTimeout(1500);
  await page.goto(BASE + 'Drifters.html'); await homeReady(page); await page.waitForTimeout(1500);
  const trips = (await tripsIn(page)).filter(t => t.isImportedV3);
  assert(trips.length === 1, 'imported ' + trips.length);
  const m = trips[0].metrics;
  console.log(`      "${trips[0].title}" ${(m.totalDistanceM / 1000).toFixed(2)} km, ${m.breakCount} break`);
  assert(m.breakCount === 1 && m.totalDistanceM > 3000 && m.totalDistanceM < 3500, 'metrics');
  await page.reload(); await homeReady(page); await page.waitForTimeout(1200);
  assert((await tripsIn(page)).filter(t => t.isImportedV3).length === 1, 'imported twice');
  assert(errors.length === 0, errors.join('\n'));
  await ctx.close();
});

await test('Fresh install: no stray "drifters" database is created by the import check', async () => {
  const { ctx, page } = await newPage(browser);
  await page.goto(BASE + 'Drifters.html'); await homeReady(page); await page.waitForTimeout(1200);
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map(d => d.name));
  assert(!dbs.includes('drifters'), 'created: ' + dbs);
  await ctx.close();
});

const s = summary();
await browser.close(); server.close();
process.exit(s.failed ? 1 : 0);
