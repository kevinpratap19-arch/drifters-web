// Self-updating page, page side: confirm-after-start, version info, update prompts, never mid-ride.
// Run: node tests/apk-update.test.mjs
import path from 'path';
import { fileURLToPath } from 'url';
process.env.DRIFTERS_ROOT = process.env.DRIFTERS_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { serve, launch, newPage, makeRunner, assert, hold, toastTexts } = await import('./harness.mjs');
const server = await serve(); const browser = await launch();
const { test, summary } = makeRunner('Self-updating page (simulated APK)');
const URL = 'http://localhost:8765/Drifters.html';
const { ctx, page, errors } = await newPage(browser);
await ctx.addInitScript(() => {
  window.__calls = [];
  window.__info = { build: 202612220700, source: 'bundled', bundledBuild: 202612220700, pendingBuild: 0, apkVersionCode: 3, lastCheckMs: 0, lastResult: '', rejected: '' };
  window.__nextCheck = { status: 'READY', build: 202612231015, message: '' };
  const rec = (n, f) => (...a) => { window.__calls.push([n, ...a]); return f ? f(...a) : undefined; };
  window.DriftersNative = {
    getNativeCapabilities: rec('getNativeCapabilities', () => JSON.stringify({ versionName: '2.2.0', locationPermission: true })),
    getPageInfo: rec('getPageInfo', () => JSON.stringify(window.__info)),
    confirmPageHealthy: rec('confirmPageHealthy'),
    applyPageUpdateNow: rec('applyPageUpdateNow'),
    checkForPageUpdate: rec('checkForPageUpdate', () => setTimeout(() => {
      const st = { ...window.__nextCheck, manual: true };
      window.__info.lastCheckMs = Date.now();
      if (st.status === 'READY') window.__info.pendingBuild = st.build;
      window.DriftersOnNativeAction('PAGE_UPDATE_STATUS', JSON.stringify(st));
      if (st.status === 'READY') window.DriftersOnNativeAction('PAGE_UPDATE_READY', JSON.stringify(st));
    }, 50)),
    startLocationService: rec('startLocationService'), stopLocationService: rec('stopLocationService'),
    updateRideNotification: rec('updateRideNotification'), flushPendingFixes: rec('flushPendingFixes', () => '[]'),
    syncRemindersAndWidget: rec('syncRemindersAndWidget'), setKeepScreenOn: rec('setKeepScreenOn'),
    setPocketBrightness: rec('setPocketBrightness'), setAutoPocketProximity: rec('setAutoPocketProximity'),
    getOfflineMapCacheInfo: rec('getOfflineMapCacheInfo', () => JSON.stringify({ sizeMb: '1.0', tileCount: 10 })),
    speakNativeTts: rec('speakNativeTts')
  };
});
const calls = n => page.evaluate(n => window.__calls.filter(c => c[0] === n).length, n);
await page.goto(URL);
await page.waitForFunction(() => document.querySelector('#screen-home.active')); await page.waitForTimeout(700);

await test('Page tells the app it started fine (exactly once)', async () => {
  assert(await calls('confirmPageHealthy') === 1, 'confirmPageHealthy calls: ' + await calls('confirmPageHealthy'));
});
await test('Settings shows the page version in plain words', async () => {
  await page.getByText('Garage', { exact: true }).last().click(); await page.waitForTimeout(200);
  await page.getByText('Settings', { exact: true }).first().click(); await page.waitForTimeout(300);
  const t = await page.textContent('#page-version-meta');
  console.log('      ' + t);
  assert(/22 Dec 2026, 07:00/.test(t) && /built into the app/.test(t) && /app v3/.test(t), t);
});
await test('Check for Update → "downloaded" message + Restart offer', async () => {
  await page.click('#btn-check-page-update'); await page.waitForTimeout(300);
  const res = await page.textContent('#page-update-result');
  const toasts = (await toastTexts(page)).join(' | ');
  console.log('      ' + res); console.log('      toast: ' + toasts.slice(0, 80));
  assert(/ready|downloaded/.test(res) && /New Drifters version ready/.test(toasts) && /RESTART/.test(toasts), res + ' / ' + toasts);
});
await test('Tapping RESTART asks the app to switch to the new page', async () => {
  await page.locator('.toast button, [class*=toast] button', { hasText: 'RESTART' }).first().click();
  assert(await calls('applyPageUpdateNow') === 1, 'not called');
});
await test('Other results read clearly (bad signature, needs new APK, offline, up to date)', async () => {
  for (const [st, re] of [['BAD_SIGNATURE', /not signed with your key/], ['NEEDS_NEW_APK', /newer app/], ['ERROR', /Couldn't check/], ['UP_TO_DATE', /latest version/]]) {
    await page.evaluate(st => { window.__nextCheck = { status: st, build: 1, message: st === 'ERROR' ? 'no internet' : '' }; }, st);
    await page.click('#btn-check-page-update'); await page.waitForTimeout(200);
    const res = await page.textContent('#page-update-result');
    assert(re.test(res), st + ': ' + res);
  }
});
await test('Never offers a restart during a ride; offers it after the ride is saved', async () => {
  await page.getByText('Home', { exact: true }).last().click(); await page.waitForTimeout(200);
  await page.click('#btn-start-live'); await page.waitForTimeout(200);
  if (await page.locator('#modal-oem-guide.open').count()) await page.click('#modal-oem-close');
  await page.waitForFunction(() => document.querySelector('#screen-active.active'));
  const t0 = Date.now() - 200000;
  await page.evaluate(t0 => { let lat = 11.0; for (let s = 0; s < 120; s++) { lat += 11 / 111320; window.DriftersReceiveNativeFix(JSON.stringify({ ts: t0 + s * 1000, lat, lon: 76.95, dopplerSpeedMs: 11, acc: 5 })); } }, t0);
  await page.evaluate(() => { document.querySelectorAll('.toast').forEach(t => t.remove()); window.DriftersOnNativeAction('PAGE_UPDATE_READY', JSON.stringify({ status: 'READY', build: 202612231200 })); });
  await page.waitForTimeout(200);
  const during = (await toastTexts(page)).join(' | ');
  assert(!/RESTART/.test(during), 'offered mid-ride: ' + during);
  await hold(page, '#btn-hold-end', 1700);
  await page.waitForFunction(() => document.querySelector('#screen-detail.active'), null, { timeout: 5000 });
  await page.waitForTimeout(1800);
  const after = (await toastTexts(page)).join(' | ');
  console.log('      after saving: ' + after.slice(0, 90));
  assert(/New Drifters version ready/.test(after), 'not offered after the ride');
});
await test('Rollback and "updated" notices', async () => {
  await page.evaluate(() => window.DriftersOnNativeAction('PAGE_ROLLED_BACK', '{}')); await page.waitForTimeout(100);
  await page.evaluate(() => window.DriftersOnNativeAction('PAGE_UPDATE_APPLIED', JSON.stringify({ build: 202612231200 }))); await page.waitForTimeout(100);
  const t = (await toastTexts(page)).join(' | ');
  assert(/previous version was restored/.test(t) && /updated to 23 Dec 2026, 12:00/.test(t), t);
});
await test('No page errors', async () => { assert(errors.length === 0, errors.join('\n')); });
const r = summary(); await browser.close(); server.close(); process.exit(r.failed ? 1 : 0);
