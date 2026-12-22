// Engine tests without a browser: pulls GeoMath out of Drifters.html and replays 28 rides
// (6 recorded-style fixtures + UpgradeC's own scenarios + a GPS glitch, each also WITHOUT GPS speed),
// then checks that the live incremental engine gives exactly the same numbers as a full replay.
// Run: node tests/engine.test.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const page = ['Drifters.html', 'index.html'].map(f => path.join(DIR, '..', f)).find(f => fs.existsSync(f));
const html = fs.readFileSync(page, 'utf8');
const a = html.indexOf('  const GeoMath = {');
const b = html.indexOf('  // OFFLINE PLACE NAMES');
const G = new Function(html.slice(a, html.lastIndexOf('\n', b)) + '\nreturn GeoMath;')();
const t0 = 1700000000000, mv = (la, lo, m, br) => G.moveBearingMeters(la, lo, m, br);
const S = [];
for (const f of fs.readdirSync(path.join(DIR, 'fixtures')).filter(f => f.endsWith('.json')).sort()) {
  const fx = JSON.parse(fs.readFileSync(path.join(DIR, 'fixtures', f), 'utf8'));
  S.push({ name: fx.name, thr: fx.settings.breakThresholdMs, fixes: fx.fixes.map(([ts, lat, lon, sp, acc, alt]) => ({ ts, lat, lon, dopplerSpeedMs: sp, acc, alt })), expect: fx.expect });
}
{ const f = []; for (let s = 0; s < 160; s += 5) f.push({ ts: t0 + s * 1000, lat: 10.99 + (s % 2) * 1e-5, lon: 76.96, alt: 410, dopplerSpeedMs: 0.2, acc: 6 });
  S.push({ name: 'helmet wait 2.5 min', thr: 120000, fixes: f, expect: { breaks: 0 } }); }
{ const f = []; let lat = 10.99, lon = 76.96;
  for (let s = 0; s < 25; s++) { [lat, lon] = mv(lat, lon, 40 / 3.6, 0); f.push({ ts: t0 + s * 1000, lat, lon, alt: 410, dopplerSpeedMs: 40 / 3.6, acc: 6 }); }
  for (let s = 25; s < 205; s++) { [lat, lon] = mv(lat, lon, 5 / 3.6, 0); f.push({ ts: t0 + s * 1000, lat, lon, alt: 410, dopplerSpeedMs: 5 / 3.6, acc: 6 }); }
  S.push({ name: '3 min crawl at 5 km/h', thr: 120000, fixes: f, expect: { breaks: 0, distanceKm: [0.48, 0.56] } }); }
const tea = () => { const f = []; let lat = 10.99, lon = 76.96;
  for (let s = 0; s <= 60; s += 2) { if (s > 0) [lat, lon] = mv(lat, lon, 40, 0); f.push({ ts: t0 + s * 1000, lat, lon, alt: 410, dopplerSpeedMs: s > 0 ? 20 : 0, acc: 5 }); }
  const bl = lat, bo = lon;
  for (let s = 62; s < 272; s += 2) { const [wl, wo] = mv(bl, bo, Math.sin(s * 0.2) * 12, 0); f.push({ ts: t0 + s * 1000, lat: wl, lon: wo, alt: 410, dopplerSpeedMs: s % 6 === 0 ? 1.1 : 0.1, acc: 5 }); }
  lat = bl; lon = bo;
  for (let s = 272; s < 314; s += 2) { [lat, lon] = mv(lat, lon, 30, 0); f.push({ ts: t0 + s * 1000, lat, lon, alt: 410, dopplerSpeedMs: 15, acc: 5 }); }
  return { f, lat, lon }; };
S.push({ name: 'tea break + walking ±12 m', thr: 120000, fixes: tea().f, expect: { breaks: 1, stints: 2, distanceKm: [1.75, 1.87] } });
{ const { f, lat, lon } = tea(); for (let s = 316; s < 616; s += 5) f.push({ ts: t0 + s * 1000, lat, lon, alt: 410, dopplerSpeedMs: 0, acc: 5 });
  S.push({ name: 'tea break + parked 5 min at end', thr: 120000, fixes: f, expect: { breaks: 1, stints: 2 } }); }
{ const f = []; let lat = 10.99, lon = 76.96, s = 0;
  const ride = n => { for (let k = 0; k < n; k += 5) { [lat, lon] = mv(lat, lon, 75, 0); f.push({ ts: t0 + s * 1000, lat, lon, alt: 410, dopplerSpeedMs: 15, acc: 5 }); s += 5; } };
  const stop = n => { for (let k = 0; k < n; k += 5) { f.push({ ts: t0 + s * 1000, lat, lon, alt: 410, dopplerSpeedMs: 0, acc: 5 }); s += 5; } };
  ride(40); stop(150); ride(40); stop(150); ride(40);
  S.push({ name: 'two 2.5 min stops', thr: 120000, fixes: f, expect: { breaks: 2, stints: 3 } }); }
for (const dt of [3, 10]) { const f = []; let lat = 10.985, lon = 76.962;
  for (let el = dt; el <= 760; el += dt) { let spd = 62, fl = lat, fo = lon;
    if (el >= 150 && el <= 210) spd = 0.2;
    else if (el >= 360 && el <= 570) { spd = 0.1; [fl, fo] = mv(lat, lon, Math.sin(el * 0.1) * 10, 90); }
    else { [lat, lon] = mv(lat, lon, (spd / 3.6) * dt, 165); fl = lat; fo = lon; }
    f.push({ ts: t0 + el * 1000, lat: fl, lon: fo, alt: 410, dopplerSpeedMs: spd / 3.6, acc: 5 }); }
  S.push({ name: `demo ride, ${dt} s steps`, thr: 120000, fixes: f, expect: { breaks: 1, stints: 2 } }); }
{ const f = []; let lat = 10.99, lon = 76.96, ts = t0;
  for (let s = 0; s < 120; s++) { ts += 1000; [lat, lon] = mv(lat, lon, 40 / 3.6, 0); f.push({ ts, lat, lon, alt: 410, dopplerSpeedMs: 40 / 3.6, acc: 5 }); }
  for (let s = 0; s < 200; s++) { ts += 1000; f.push({ ts, lat: lat + (s % 2 ? 4e-6 : -4e-6), lon, alt: 410, dopplerSpeedMs: s === 90 ? 25 / 3.6 : 0, acc: 5 }); }
  for (let s = 0; s < 120; s++) { ts += 1000; [lat, lon] = mv(lat, lon, 40 / 3.6, 0); f.push({ ts, lat, lon, alt: 410, dopplerSpeedMs: 40 / 3.6, acc: 5 }); }
  S.push({ name: 'stop with one 25 km/h GPS glitch', thr: 120000, fixes: f, expect: { breaks: 1, stints: 2 } }); }
for (const sc of [...S]) {
  const e = { ...sc.expect }; delete e.maxSpeedKmh; delete e.breakMinutes;
  S.push({ name: sc.name + ' — NO GPS speed', thr: sc.thr, fixes: sc.fixes.map(f => ({ ...f, dopplerSpeedMs: null })), expect: e });
}

let failed = 0;
const inR = (v, [lo, hi]) => v >= lo && v <= hi;
for (const sc of S) {
  const fx = sc.fixes, cfg = { startMs: fx[0].ts - 1000, breakThresholdMs: sc.thr, autoResumeKmh: 10, accGateM: 25 };
  const r = G.deriveTripFromRawFixes(fx, [], cfg, fx[fx.length - 1].ts, true);
  const e = sc.expect, bad = [];
  if (e.breaks != null && r.breakCount !== e.breaks) bad.push(`breaks ${r.breakCount}≠${e.breaks}`);
  if (e.stints != null && r.stints.length !== e.stints) bad.push(`stints ${r.stints.length}≠${e.stints}`);
  if (e.distanceKm && !inR(r.totalDistanceM / 1000, e.distanceKm)) bad.push(`km ${(r.totalDistanceM / 1000).toFixed(3)}∉${e.distanceKm}`);
  if (e.maxSpeedKmh && !inR(r.maxSpeedKmh, e.maxSpeedKmh)) bad.push(`max ${r.maxSpeedKmh.toFixed(1)}`);
  if (e.breakMinutes && !inR(r.breakTimeMs / 60000, e.breakMinutes)) bad.push(`break ${(r.breakTimeMs / 60000).toFixed(1)} min`);
  // live: one fix at a time, snapshot after each, manual break + resume in the middle
  const raw = [], ev = []; let eng = G.createEngine(cfg, ev); const mid = Math.floor(fx.length * 0.6);
  for (let i = 0; i < fx.length; i++) {
    raw.push(fx[i]);
    if (i === mid) ev.push({ ts: fx[i].ts, type: 'MANUAL_BREAK', tag: 'Fuel' });
    if (i === mid + 40) ev.push({ ts: fx[i].ts, type: 'MANUAL_RESUME' });
    if (!eng.sync(raw, ev)) { eng = G.createEngine(cfg, ev); eng.sync(raw, ev); }
    eng.snapshot(fx[i].ts + 500, false);
  }
  const live = eng.snapshot(fx[fx.length - 1].ts, false), full = G.deriveTripFromRawFixes(raw, ev, cfg, fx[fx.length - 1].ts, false);
  for (const k of ['totalDistanceM', 'movingTimeMs', 'idleTimeMs', 'breakTimeMs', 'breakCount', 'maxSpeedKmh']) if (Math.abs(live[k] - full[k]) > 1e-6) bad.push(`live≠full ${k}`);
  if (bad.length) failed++;
  console.log(`  ${bad.length ? '✘' : '✔'} ${sc.name}${bad.length ? ' — ' + bad.join(', ') : ''}`);
}
console.log(`\nEngine tests: ${S.length - failed}/${S.length} passed`);
process.exit(failed ? 1 : 0);
