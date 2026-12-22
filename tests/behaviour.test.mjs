// Each test here is a problem that was reproduced in version 2.2 and fixed in 2.3, so it can't come back unnoticed.
// Run: node tests/behaviour.test.mjs
import { serve, launch, newPage, makeRunner, assert, near, hold, toastTexts } from './harness.mjs';
const server = await serve(); const browser = await launch();
const { test, summary } = makeRunner('Fixed problems stay fixed');
const URL_ = 'http://localhost:8765/Drifters-hook.html';
const errorsSeen = [];
async function open({ init, elevation, elevationDelay = 0, map } = {}) {
  const r = await newPage(browser, { mapStub: map }); r.ext = [];
  if (init) await r.ctx.addInitScript(init);
  await r.ctx.route(/open-meteo\.com|overpass|nominatim|rainviewer/, async route => {
    const u = route.request().url(); r.ext.push(u);
    if (elevation && u.includes('/v1/elevation')) {
      const la = new URL(u).searchParams.get('latitude').split(',');
      await new Promise(z => setTimeout(z, elevationDelay));
      return route.fulfill({ json: { elevation: la.map(a => elevation(+a)) } }).catch(() => {});
    }
    if (u.includes('weather-maps.json')) return route.fulfill({ json: { host: 'https://tilecache.rainviewer.com', radar: { past: [{ time: 1766200000, path: '/v2/radar/abc' }] } } });
    return route.abort();
  });
  await r.page.goto(URL_); await ready(r.page);
  await r.page.evaluate(() => { window.__t.appState.settings.seenLocationDisclosure = true; });
  r.close = async () => { errorsSeen.push(...r.errors); await r.ctx.close(); };
  return r;
}
const ready = async p => { await p.waitForFunction(() => window.__t && document.querySelector('#home-avatar-fan')?.children.length > 0); await p.waitForTimeout(500); };
const start = p => p.evaluate(() => window.__t.startSession(false));
const ride = (p, n = 300, ago = 0) => p.evaluate(([n, ago]) => { const t0 = Date.now() - (n + ago) * 1000; let la = 11.05; for (let s = 0; s < n; s++) { la += 11 / 111320; window.__gps.fix(la, 76.99, 11, t0 + s * 1000); } }, [n, ago]);
const finish = async p => { await hold(p, '#btn-hold-end', 1700); await p.waitForFunction(() => document.querySelector('#screen-detail.active')); return p.evaluate(() => window.__t.appState.trips.find(t => !t.isSample && !t.isDemo).id); };
const note = (p, t) => p.evaluate(t => { const e = document.getElementById('in-journal-note'); e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }, t);
const storedRides = p => p.evaluate(async () => (await window.__t.DB.getAllTrips()).filter(t => !t.isSample).length);

const NATIVE = () => {
  window.__c = []; const get = () => JSON.parse(localStorage.getItem('sp') || '[]');
  const f = (n, r) => (...a) => { window.__c.push([n, ...a]); return typeof r === 'function' ? r(...a) : r; };
  window.DriftersNative = {
    startLocationService: f('start'), stopLocationService: f('stop'), updateRideNotification: f('notif'), speakNativeTts: f('tts'), syncRemindersAndWidget: f('sync'),
    flushPendingFixes: f('flush', () => { const s = JSON.stringify(get()); localStorage.removeItem('sp'); return s; }),
    syncRideSettings: f('settings'), sendSosToAll: f('sos', 'SENDING'), testCrashAlarm: f('test'), openFullScreenAlertSettings: f('fsi'),
    isRideServiceRunning: f('running', () => localStorage.getItem('svc') === '1'),
    getNativeCapabilities: f('caps', JSON.stringify({ versionName: '2.3.0', smsPermission: true, notificationsPermission: true, fullScreenAlert: true, locationPermission: true }))
  };
};

await test('SOS never invents a location', async () => {
  const r = await open(); await start(r.page);
  const m = await r.page.evaluate(() => window.__t.buildSosMessage('Help'));
  assert(!/maps|\d\d\.\d/.test(m), m); await r.close();
});
await test('Crash rules: knock, pothole, walking = quiet; impact + stop + still = alarm', async () => {
  const r = await open();
  const n = await r.page.evaluate(() => {
    const run = (kmh, hit, after) => { const g = window.__t.createCrashGuard(); let n = 0, t = 0; const say = v => { if (v?.alarm) n++; };
      for (let s = 0; s < 40; s++) { say(g.onSpeed(t, kmh)); for (let k = 0; k < 5; k++) say(g.onAccel(t += 200, 1)); } say(g.onAccel(t, hit));
      for (let s = 0; s < 90; s++) { say(g.onSpeed(t, after)); for (let k = 0; k < 5; k++) say(g.onAccel(t += 200, after ? 2 : 0.3)); } return n; };
    return [run(0, 45, 0), run(45, 35, 45), run(4, 60, 0), run(50, 60, 0)];
  });
  assert(JSON.stringify(n) === '[0,0,0,1]', JSON.stringify(n)); await r.close();
});
await test('Note written while elevation is still loading is kept', async () => {
  const r = await open({ elevation: () => 400, elevationDelay: 2500 }), p = r.page; await start(p); await ride(p); const id = await finish(p);
  await note(p, 'Best chai at the top'); await p.waitForTimeout(3800);
  assert(await p.evaluate(async id => (await window.__t.DB.getTripPoints(id)).journal?.note, id) === 'Best chai at the top', 'note lost'); await r.close();
});
await test('Deleted ride stays deleted; UNDO brings the note back too', async () => {
  const r = await open({ elevation: () => 400, elevationDelay: 1800 }), p = r.page; await start(p); await ride(p); const id = await finish(p);
  await note(p, 'keep me'); await p.waitForTimeout(600);
  await p.evaluate(id => window.__t.deleteTripWithUndo(id), id); await p.waitForTimeout(400);
  await p.locator('.toast-item button', { hasText: 'UNDO' }).first().click(); await p.waitForTimeout(500);
  assert(await p.evaluate(async id => (await window.__t.DB.getTripPoints(id))?.journal?.note, id) === 'keep me', 'note lost by UNDO');
  await p.evaluate(id => window.__t.deleteTripWithUndo(id), id); await p.waitForTimeout(3000);
  assert(await storedRides(p) === 0, 'came back'); await r.close();
});
await test('Trimming a ride keeps 0–60 and lean angle', async () => {
  const r = await open(), p = r.page; await start(p); await ride(p); const id = await finish(p);
  const m = await p.evaluate(async id => { const T = window.__t, t = T.appState.trips.find(x => x.id === id); t.metrics.best0to60Sec = 6.2; t.metrics.maxLeanDeg = 31; await T.openTripDetail(id); await new Promise(z => setTimeout(z, 300)); const raw = T.openedTripRaw; await T.reprocessAndPersistOpenedTrip(t, raw.rawFixes.slice(0, 120), raw.manualEvents); return t.metrics; }, id);
  assert(m.best0to60Sec === 6.2 && m.maxLeanDeg === 31, JSON.stringify([m.best0to60Sec, m.maxLeanDeg])); await r.close();
});
await test('Resume with location refused: the interrupted ride is kept', async () => {
  const r = await open({ init: () => { window.DriftersNative = { startLocationService() { setTimeout(() => window.DriftersOnNativeAction('LOCATION_DENIED', ''), 200); }, stopLocationService() {}, flushPendingFixes() { return '[]'; } }; } }), p = r.page;
  await p.evaluate(async () => { const t0 = Date.now() - 3600000, f = []; let la = 11.05; for (let s = 0; s < 3000; s++) { la += 11 / 111320; f.push({ ts: t0 + s * 1000, lat: la, lon: 76.99, alt: 400, dopplerSpeedMs: 11, acc: 5 }); } await window.__t.DB.putCheckpoint({ startMs: t0, vehicleId: 1, breakSec: 180, rawFixes: f, manualEvents: [], lastSavedMs: t0 + 3e6 }); });
  await p.reload(); await ready(p); await p.click('#btn-resume-ckpt'); await p.waitForTimeout(1000);
  const left = await p.evaluate(async () => (await window.__t.DB.getCheckpoint())?.rawFixes.length || 0);
  assert(left === 3000, left + ' points left'); await r.close();
});
await test('Approximate location (2 km) is explained instead of waiting forever', async () => {
  const r = await open(), p = r.page; await start(p);
  for (let i = 0; i < 17; i++) { await p.evaluate(() => window.__gps.fix(11.3, 77.2, 1, Date.now(), 2000)); await p.waitForTimeout(1000); }
  assert(await p.evaluate(() => document.getElementById('gps-stale-banner').classList.contains('show')), 'no banner'); await r.close();
});
await test('Map library loads again once the signal is back', async () => {
  const r = await open(), p = r.page; await p.waitForTimeout(16000); // it waits 15 s between tries
  await r.ctx.unroute('https://unpkg.com/**'); await r.ctx.route('https://unpkg.com/**', x => { const css = x.request().url().endsWith('css'); x.fulfill({ contentType: css ? 'text/css' : 'text/javascript', body: css ? '' : 'window.maplibregl={}' }); });
  assert(await p.evaluate(() => window.__t.loadMapLibreAsync()) === true, 'not retried'); await r.close();
});
await test('Elevation gain on a 40 km hill road within 5%', async () => {
  const H = x => 400 + x * 0.03 + (600 * 0.11 / 6.283) * Math.sin(x / 600 * 6.283);
  const r = await open({ elevation: la => H((la - 11.05) * 111320) });
  const g = await r.page.evaluate(async () => { const T = window.__t, H = x => 400 + x * 0.03 + (600 * 0.11 / 6.283) * Math.sin(x / 600 * 6.283), f = [], al = []; for (let i = 0; i <= 4000; i++) { const x = i * 10; f.push({ ts: 1.7e12 + i * 1000, lat: 11.05 + x / 111320, lon: 77, alt: H(x), dopplerSpeedMs: 10, acc: 5 }); al.push(H(x)); }
    const truth = T.GeoMath.computeDemAndGrade(f, al), t = { id: 55, startMs: f[0].ts, endMs: f[4000].ts, metrics: { totalDistanceM: 40000 }, title: 'x' }; T.appState.trips.push(t); await T.DB.putTripSummary(t); await T.DB.putTripPoints(55, f, []); const d = await T.fetchAndApplyDemElevation(t, f); return [truth.gainM, d.gainM]; });
  near(g[1] / g[0], 1, 0.05, 'gain ratio'); await r.close();
});
await test('Flat road is never "ghat"; steady 60 is highway', async () => {
  const r = await open();
  const b = await r.page.evaluate(() => { const G = window.__t.GeoMath, run = kmh => { let la = 11, lo = 77; const a = []; for (let s = 0; s < 3600; s++) { [la, lo] = G.moveBearingMeters(la, lo, kmh / 3.6, 90); a.push({ ts: 1.7e12 + s * 1000, lat: la, lon: lo, alt: 400, state: 'MOVING', isSignalGap: false, acc: 5 }); } return G.computeRoadBreakdown(a); }; return [run(30).ghatPct, run(60).highwayPct]; });
  assert(b[0] === 0 && b[1] > 95, JSON.stringify(b)); await r.close();
});
await test('30-day chart has 30 days and adds up; fuel lines are per vehicle', async () => {
  const r = await open();
  const d = await r.page.evaluate(() => { const T = window.__t, now = Date.now(), R = []; for (let i = 0; i < 28; i++) R.push({ id: i, vehicleId: 1, title: 'r', startMs: now - i * 864e5, expenses: [], metrics: { totalDistanceM: 10000, movingTimeMs: 1e6, zones: {}, elevation: { gainM: 0 } } });
    const m = T.computeDashboardAnalytics(R, [], 'month', 'ALL', false, now), t = now - 5e9, D = 864e5, L = []; for (let i = 0; i < 4; i++) L.push({ vehicleId: 1, odometerKm: 1000 + 400 * i, liters: 10, isFullTank: true, dateMs: t + i * 4 * D }, { vehicleId: 2, odometerKm: 9000 + 640 * i, liters: 40, isFullTank: true, dateMs: t + (i * 4 + 2) * D });
    return { bars: m.distBuckets.length, km: m.distBuckets.reduce((a, b) => a + b.distM, 0) / 1000, fuel: T.computeDashboardAnalytics([], L, 'all', 'ALL', false).economySeries.map(s => s.points.map(x => Math.round(x.kmpl))) }; });
  assert(d.bars === 30 && d.km === 280 && JSON.stringify(d.fuel) === '[[40,40,40],[16,16,16]]', JSON.stringify(d)); await r.close();
});
await test('Online Extras off: nothing about a ride leaves the phone', async () => {
  const r = await open({ elevation: () => 400 }), p = r.page; await p.evaluate(() => { window.__t.appState.settings.onlineExtras = 'off'; });
  r.ext.length = 0; await start(p); await ride(p); await finish(p); await p.waitForTimeout(1500);
  assert(r.ext.length === 0, r.ext.join('\n')); await r.close();
});
await test('Rain radar: zoom 7 limit and visible credit', async () => {
  const r = await open({ map: true }), p = r.page;
  await p.evaluate(() => { const M = window.maplibregl.Map.prototype, o = M.addSource; window.__src = []; M.addSource = function (id, s) { window.__src.push([id, s]); return o.apply(this, arguments); }; });
  await start(p); await p.waitForTimeout(300); await p.evaluate(() => document.getElementById('btn-live-radar').click()); await p.waitForTimeout(1200);
  const s = await p.evaluate(() => ({ max: window.__src.find(s => s[0] === 'rain-radar')?.[1].maxzoom, credit: document.getElementById('live-map-radar-credit').style.display !== 'none' }));
  assert(s.max === 7 && s.credit, JSON.stringify(s)); await r.close();
});
await test('Screen-off stretch with break taps from the notification: right distance, nothing said twice', async () => {
  const r = await open({ init: NATIVE }), p = r.page; await p.evaluate(() => { window.__t.appState.settings.ttsEnabled = true; }); await start(p);
  await p.evaluate(() => { const t0 = window.__t0 = Date.now() - 4e6; let la = 11.05; for (let s = 0; s < 60; s++) { la += 12 / 111320; window.DriftersReceiveNativeFix(JSON.stringify({ ts: t0 + s * 1000, lat: la, lon: 77, dopplerSpeedMs: 12, acc: 5 })); } window.__la = la; });
  await p.waitForTimeout(3200);
  const d = await p.evaluate(async () => { const t0 = window.__t0, L = []; let la = window.__la; window.__c.length = 0; const go = (a, b) => { for (let s = a; s < b; s++) { la += 12 / 111320; L.push({ ts: t0 + s * 1000, lat: la, lon: 77, dopplerSpeedMs: 12, acc: 5 }); } };
    go(60, 1060); L.push({ event: 'MANUAL_BREAK', ts: t0 + 1060000, tag: 'Break' }); for (let s = 1061; s < 1160; s += 3) L.push({ ts: t0 + s * 1000, lat: la, lon: 77, dopplerSpeedMs: 0, acc: 5 }); L.push({ event: 'MANUAL_RESUME', ts: t0 + 1160000 }); go(1161, 2200);
    window.DriftersReceiveNativeFixBatch(JSON.stringify(L)); await new Promise(z => setTimeout(z, 300)); const n = JSON.parse(window.__c.filter(c => c[0] === 'notif').pop()[1]); return { km: n.distanceM / 1000, text: n.text, tts: window.__c.filter(c => c[0] === 'tts').length }; });
  near(d.km, 25.17, 0.15, 'km'); assert(/breaks 1/.test(d.text) && d.tts === 0, JSON.stringify(d));
  // page closed, service still recording: carries on by itself
  await p.evaluate(async () => { await window.__t.saveActiveCheckpoint(); localStorage.setItem('svc', '1'); });
  await p.reload(); await ready(p); await p.waitForTimeout(700);
  assert(await p.evaluate(() => document.querySelector('.screen.active').id) === 'screen-active', 'did not continue'); await r.close();
});
await test('SOS goes to every contact', async () => {
  const r = await open({ init: NATIVE }), p = r.page;
  await p.evaluate(() => { const s = window.__t.appState.settings; s.emergencyPhone = '+919800000001'; s.emergencyContacts = [{ name: 'Amma', phone: '9800000002' }, { name: '', phone: '' }]; }); await start(p);
  await p.evaluate(() => { for (let s = 0; s < 20; s++) window.DriftersReceiveNativeFix(JSON.stringify({ ts: Date.now() - (20 - s) * 1000, lat: 11.05 + s * 1e-4, lon: 77, dopplerSpeedMs: 11, acc: 5 })); });
  await p.evaluate(() => { document.getElementById('btn-live-sos').click(); document.getElementById('btn-sos-send-now').click(); });
  const c = await p.evaluate(() => window.__c.filter(c => c[0] === 'sos'));
  assert(c.length === 1 && JSON.parse(c[0][1]).length === 2 && /maps/.test(c[0][2]), JSON.stringify(c)); await r.close();
});
await test('Storage full while finishing: the ride is not lost; Start saves a waiting ride first', async () => {
  const r = await open(), p = r.page; await start(p); await ride(p, 400);
  await p.evaluate(() => { const D = window.__t.DB; window.__o = D.putTripSummary; D.putTripSummary = () => Promise.reject(new Error('QuotaExceeded')); });
  await hold(p, '#btn-hold-end', 1700); await p.waitForTimeout(900);
  assert(await p.evaluate(async () => (await window.__t.DB.getCheckpoint())?.rawFixes.length) === 400, 'safety copy gone');
  await p.evaluate(() => { window.__t.DB.putTripSummary = window.__o; document.getElementById('btn-start-live').click(); }); await p.waitForTimeout(1500);
  assert(await storedRides(p) === 1, 'waiting ride overwritten'); await r.close();
});
await test('No script errors in any of the above', async () => assert(errorsSeen.length === 0, errorsSeen.join('\n')));
const s = summary(); await browser.close(); server.close(); process.exit(s.failed ? 1 : 0);
