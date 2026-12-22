// The page inside a simulated Drifters APK: a fake window.DriftersNative with the same methods as
// DriftersJsBridge.kt. Its "spool" (screen-off GPS buffer) lives in localStorage so it survives a page
// reload, like the real pending_fixes.jsonl survives Android killing the app.
// Run: node tests/apk-bridge.test.mjs
import path from 'path';
import { fileURLToPath } from 'url';
process.env.DRIFTERS_ROOT = process.env.DRIFTERS_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { serve, launch, newPage, makeRunner, assert, hold, toastTexts } = await import('./harness.mjs');
const server = await serve(); const browser = await launch();
const { test, summary } = makeRunner('Combined page inside a simulated APK');
const URL = 'http://localhost:8765/Drifters.html';

const FAKE_APK = () => {
  window.__calls = [];
  const spoolGet = () => { try { return JSON.parse(localStorage.getItem('__spool') || '[]'); } catch { return []; } };
  window.__spoolAdd = list => localStorage.setItem('__spool', JSON.stringify(spoolGet().concat(list)));
  window.__smsResult = 'SENT';
  const rec = (name, ret) => (...a) => { window.__calls.push([name, ...a]); return typeof ret === 'function' ? ret(...a) : ret; };
  window.DriftersNative = {
    isNativeAndroid: rec('isNativeAndroid', true),
    getNativeCapabilities: rec('getNativeCapabilities', JSON.stringify({ versionName: '2.0.0', barometer: true, rotationVector: true, proximity: true, locationPermission: true, backgroundLocation: false, notificationsPermission: true, smsPermission: true, batteryExempt: false })),
    startLocationService: rec('startLocationService'), stopLocationService: rec('stopLocationService'),
    updateRideNotification: rec('updateRideNotification'),
    flushPendingFixes: rec('flushPendingFixes', () => { const s = JSON.stringify(spoolGet()); localStorage.removeItem('__spool'); return s; }),
    sendSosSms: rec('sendSosSms', () => window.__smsResult), requestSosPermissions: rec('requestSosPermissions'), requestAllRidePermissions: rec('requestAllRidePermissions'),
    openBatteryOptimizationSettings: rec('openBatteryOptimizationSettings'), setPocketBrightness: rec('setPocketBrightness'), setKeepScreenOn: rec('setKeepScreenOn'),
    setAutoPocketProximity: rec('setAutoPocketProximity'), syncRemindersAndWidget: rec('syncRemindersAndWidget'),
    getPairedBluetoothDevices: rec('getPairedBluetoothDevices', JSON.stringify([{ name: 'Sena 50S', address: 'AA:BB' }])),
    shareFileBase64: rec('shareFileBase64'), getOfflineMapCacheInfo: rec('getOfflineMapCacheInfo', JSON.stringify({ sizeMb: '12.3', tileCount: 400 })),
    clearOfflineMapCache: rec('clearOfflineMapCache', true), speakNativeTts: rec('speakNativeTts'), vibratePattern: rec('vibratePattern')
  };
};
const { ctx, page, errors } = await newPage(browser);
await ctx.addInitScript(FAKE_APK);
const calls = (p, name) => p.evaluate(n => window.__calls.filter(c => c[0] === n), name);
const lastNotif = async p => { const n = await calls(p, 'updateRideNotification'); return n.length ? JSON.parse(n[n.length - 1][1]) : null; };
const fix = (ts, lat, spd = 11) => ({ ts, lat, lon: 76.9558, alt: 410, baroAlt: 402, dopplerSpeedMs: spd, acc: 5 });
const homeReady = p => p.waitForFunction(() => document.querySelector('#screen-home.active') && document.querySelector('#home-avatar-fan')?.children.length > 0, null, { timeout: 15000 });
const idb = (p, store) => p.evaluate(store => new Promise(res => {
  const rq = indexedDB.open('DriftersDB'); rq.onsuccess = () => { const g = rq.result.transaction(store).objectStore(store).getAll(); g.onsuccess = () => res(g.result); };
}), store);

await page.goto(URL); await homeReady(page); await page.waitForTimeout(600);

await test('Boots inside the APK with no errors; self-tests pass', async () => {
  const r = await page.evaluate(() => { document.getElementById('btn-run-tests').click(); return document.getElementById('test-results-box').textContent; });
  console.log('      ' + r.split('\n')[0]);
  assert(!r.split('\n').some(l => l.startsWith('❌')), r);
  assert(errors.length === 0, errors.join('\n'));
});
await test('Native Android card shows in Settings with capabilities', async () => {
  await page.getByText('Garage', { exact: true }).last().click(); await page.waitForTimeout(300);
  await page.getByText('Settings', { exact: true }).first().click(); await page.waitForTimeout(300);
  const t = await page.evaluate(() => ({ shown: getComputedStyle(document.getElementById('native-android-card')).display, v: document.getElementById('native-version-tag').textContent, cache: document.getElementById('native-cache-meta').textContent }));
  assert(t.shown === 'flex' && t.v === 'APK v2.0.0' && /12\.3 MB/.test(t.cache), JSON.stringify(t));
});
await test('Widget / reminders / Bluetooth sync has the fields the Kotlin side reads', async () => {
  const c = await calls(page, 'syncRemindersAndWidget');
  const p = JSON.parse(c[c.length - 1][1]);
  for (const k of ['selectedVehicleName', 'lifetimeKm', 'fuelRangeKm', 'fuelLitersLeft', 'vehicles', 'maintenance']) assert(k in p, 'missing ' + k);
  assert('btDevice' in p.vehicles[0] && 'docs' in p.vehicles[0], 'vehicle fields');
});
await test('Bluetooth device picker fills the vehicle and syncs it', async () => {
  await page.getByText('Garage & Fuel', { exact: true }).first().click(); await page.waitForTimeout(300);
  await page.locator('.veh-edit-btn:visible').first().click(); await page.waitForTimeout(400);
  await page.click('#btn-pick-bt-dev');
  await page.selectOption('#sel-veh-bt-list', 'Sena 50S');
  await page.click('#modal-veh-save'); await page.waitForTimeout(300);
  const c = await calls(page, 'syncRemindersAndWidget');
  assert(JSON.parse(c[c.length - 1][1]).vehicles.some(v => v.btDevice === 'Sena 50S'), 'btDevice not synced');
});
await test('Widget "▶ RIDE" goes through the location notice first, then native GPS', async () => {
  await page.evaluate(() => window.DriftersOnNativeAction('WIDGET_START_RIDE', ''));
  await page.waitForTimeout(300);
  assert(await page.locator('#modal-oem-guide.open').count() === 1, 'notice not shown');
  assert((await calls(page, 'startLocationService')).length === 0, 'GPS started before agreeing');
  await page.click('#modal-oem-close');
  await page.waitForFunction(() => document.querySelector('#screen-active.active'));
  assert((await calls(page, 'startLocationService')).length === 1, 'native GPS not started');
  assert(await page.evaluate(() => window.__gps.watchers()) === 0, 'browser GPS also running');
  assert((await calls(page, 'setKeepScreenOn')).some(c => c[1] === true), 'screen not kept on');
});
const T0 = Date.now() - 900000; let lat = 11.0168;
await test('Live native fixes (JSON strings) → cockpit + notification with APK keys', async () => {
  await page.evaluate(([T0, lat]) => { for (let s = 0; s < 120; s++) window.DriftersReceiveNativeFix(JSON.stringify({ ts: T0 + s * 1000, lat: lat + s * 11 / 111320, lon: 76.9558, alt: 410, baroAlt: 402, dopplerSpeedMs: 11, acc: 5 })); }, [T0, lat]);
  lat += 120 * 11 / 111320;
  await page.waitForTimeout(3100);
  await page.evaluate(([T0, lat]) => window.DriftersReceiveNativeFix(JSON.stringify({ ts: T0 + 120000, lat, lon: 76.9558, alt: 410, dopplerSpeedMs: 11, acc: 5 })), [T0, lat]);
  const n = await lastNotif(page);
  console.log('      notification:', JSON.stringify({ vehicle: n.vehicle, state: n.state, distText: n.distText, speedText: n.speedText, movingText: n.movingText }));
  assert(n.state === 'MOVING' && n.vehicle && /km/.test(n.distText) && n.speedText && n.movingText, 'keys');
});
await test('Screen-off batch WITHOUT GPS speed still finds the tea break', async () => {
  const b = []; let t = T0 + 121000;
  for (let s = 0; s < 240; s++) b.push({ ts: t + s * 1000, lat: lat + Math.sin(s / 5) * 6 / 111320, lon: 76.9558, alt: 410, dopplerSpeedMs: null, acc: 6 });
  t += 240000;
  for (let s = 0; s < 120; s++) { lat += 11 / 111320; b.push({ ts: t + s * 1000, lat, lon: 76.9558, alt: 410, dopplerSpeedMs: null, acc: 6 }); }
  await page.evaluate(b => window.DriftersReceiveNativeFixBatch(JSON.stringify(b)), b);
  await page.waitForTimeout(200);
  const txt = await page.evaluate(() => document.getElementById('screen-active').innerText);
  const brk = txt.match(/Breaks \((\d+)\)/i)?.[1];
  const dist = txt.match(/Distance\s*\n?\s*([\d.]+ km)/i)?.[1];
  console.log('      after batch:', dist, '| breaks:', brk);
  assert(brk === '1', 'breaks ' + brk);
});
await test('Notification Break/Resume + volume keys', async () => {
  await page.evaluate(() => window.DriftersOnNativeAction('TOGGLE_BREAK', ''));
  assert((await lastNotif(page)).state === 'ON_BREAK', 'not on break');
  await page.evaluate(() => window.DriftersOnNativeAction('TOGGLE_BREAK', ''));
  assert((await lastNotif(page)).state === 'MOVING', 'not resumed');
  await page.evaluate(() => window.DriftersOnNativeAction('VOLUME_DOWN_PIN', ''));
  const sp = await calls(page, 'speakNativeTts'); assert(/covered/.test(sp[sp.length - 1][1]), 'no spoken status');
});
await test('One hard knock while riding on: no false alarm', async () => {
  await page.evaluate(() => window.DriftersOnNativeCrashImpact(3.4));
  await page.waitForTimeout(400);
  assert(!await page.evaluate(() => document.getElementById('sos-overlay').classList.contains('active')), 'countdown started by a single knock');
});
await test('SOS button → countdown → SMS with a real map link', async () => {
  await page.evaluate(() => { document.getElementById('set-sos-phone').value = '+919876543210'; document.getElementById('set-sos-phone').dispatchEvent(new Event('input')); });
  await page.evaluate(() => document.getElementById('btn-live-sos').click()); await page.waitForTimeout(200);
  assert(await page.evaluate(() => document.getElementById('sos-overlay').classList.contains('active')), 'no countdown');
  await page.click('#btn-sos-send-now'); await page.waitForTimeout(200);
  const sms = await calls(page, 'sendSosSms');
  assert(sms.length === 1 && /https?:/.test(sms[0][2]), 'no SMS / no map link');
  assert(Math.abs(Number(sms[0][2].match(/q=([\d.]+)/)[1]) - lat) < 0.001, `not the real position (${lat}): ` + sms[0][2]);
  assert((await toastTexts(page)).some(t => /SOS SMS sent/.test(t)), 'no confirmation');
});

// ---- The important one: Android kills the app mid-ride with the screen off
await test('App killed mid-ride with screen off → every point recovered on reopen', async () => {
  // screen goes off: page saves its checkpoint, then the service keeps recording into the spool
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(400);
  const before = await idb(page, 'activeCheckpoint');
  const ckFixes = before.reduce((a, r) => a + (r.rawFixes || r.fixes || []).length, 0);
  const spool = []; let t = T0 + 481000;
  for (let s = 0; s < 400; s++) { lat += 11 / 111320; spool.push(fix(t + s * 1000, lat)); }
  await page.evaluate(sp => window.__spoolAdd(sp), spool);
  // Android kills everything (no chance to save anything else)
  const p2 = await ctx.newPage();
  await page.close({ runBeforeUnload: false });
  await p2.goto(URL); await homeReady(p2); await p2.waitForTimeout(1200);
  const meta = await p2.evaluate(() => document.getElementById('resume-banner-meta')?.textContent || '');
  const toasts = (await toastTexts(p2)).join(' | ');
  console.log(`      checkpoint before kill: ${ckFixes} fixes; spool: 400 | banner: ${meta}`);
  console.log(`      toast: ${toasts.slice(0, 90)}`);
  assert(new RegExp(`${ckFixes + 400} fixes`).test(meta), 'banner does not include recovered points');
  // GPS service is still alive: a live fix arrives while the banner is showing
  await p2.evaluate(([t, lat]) => window.DriftersReceiveNativeFix(JSON.stringify({ ts: t, lat: lat + 11 / 111320, lon: 76.9558, alt: 410, dopplerSpeedMs: 11, acc: 5 })), [t + 400000, lat]);
  await p2.waitForTimeout(600);
  await p2.click('#btn-resume-ckpt');
  await p2.waitForFunction(() => document.querySelector('#screen-active.active'));
  await p2.waitForTimeout(300);
  await hold(p2, '#btn-hold-end', 1700);
  await p2.waitForFunction(() => document.querySelector('#screen-detail.active'), null, { timeout: 5000 });
  await p2.waitForTimeout(500);
  const trip = (await idb(p2, 'trips')).filter(x => !x.isSample && !x.isDemo).sort((a, b) => b.startMs - a.startMs)[0];
  const pts = (await idb(p2, 'tripPoints')).find(x => x.tripId === trip.id).rawFixes;
  const tsSorted = pts.every((f, i) => !i || f.ts > pts[i - 1].ts);
  console.log(`      saved ride: ${(trip.metrics.totalDistanceM / 1000).toFixed(2)} km, ${pts.length} stored fixes, last fix ${new Date(pts[pts.length - 1].ts).toISOString().slice(11, 19)}, in order: ${tsSorted}`);
  assert(pts[pts.length - 1].ts === t + 400000, 'last recovered/live point missing');
  assert(tsSorted, 'fixes out of order / duplicated');
  assert(trip.metrics.totalDistanceM > 6900 && trip.metrics.totalDistanceM < 7300, 'distance: ' + trip.metrics.totalDistanceM); // 1.32 + 1.32 + 400 × 11 m
  global.p2 = p2;
});
await test('Privacy: GPX shared through the APK hides start & end', async () => {
  const p2 = global.p2;
  await p2.evaluate(() => document.getElementById('menu-export-gpx').click()); await p2.waitForTimeout(600);
  const s = await calls(p2, 'shareFileBase64');
  const gpx = Buffer.from(s[s.length - 1][3], 'base64').toString();
  const first = gpx.match(/lat="([\d.]+)"/)[1];
  console.log('      first exported lat', first, 'vs start 11.0168');
  assert(Math.abs(+first - 11.0168) * 111320 > 450, 'start not hidden');
});
await test('New ride ignores leftover points from an old discarded ride', async () => {
  const p2 = global.p2;
  await p2.evaluate(() => window.__spoolAdd([{ ts: 1, lat: 12, lon: 77, dopplerSpeedMs: 10, acc: 5 }]));
  await p2.evaluate(() => history.back()); await p2.waitForTimeout(300);
  await p2.evaluate(() => document.querySelector('[data-screen="home"], .nav-item')?.click());
  await p2.getByText('Home', { exact: true }).last().click(); await p2.waitForTimeout(300);
  await p2.click('#btn-start-live'); await p2.waitForTimeout(300);
  if (await p2.locator('#modal-oem-guide.open').count()) await p2.click('#modal-oem-close');
  await p2.waitForFunction(() => document.querySelector('#screen-active.active'));
  const n = await p2.evaluate(() => document.getElementById('screen-active').innerText);
  assert(!/12\.0|Synced/.test(n) && await p2.evaluate(() => localStorage.getItem('__spool') === null), 'stale spool merged / not cleared');
});
await test('No page errors overall', async () => {
  const p2 = global.p2;
  assert(errors.length === 0, errors.join('\n'));
});
const r = summary(); await browser.close(); server.close(); process.exit(r.failed ? 1 : 0);
