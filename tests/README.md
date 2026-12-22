# Drifters tests

Put this `tests` folder next to the page (`index.html` or `Drifters.html`).

| Command | What it checks | Needs |
|---|---|---|
| `node tests/engine.test.mjs` | 28 rides through the tracking engine (with and without GPS speed), and live = full replay | Node 18+ only |
| `node tests/combo.test.mjs` | The app in headless Chrome: 57 built-in self-tests, location notice, live ride with fake GPS, finish, privacy in GPX/CSV, GPX import, Android bridge, crash recovery, settings | `npm i playwright` + Chrome |
| `node tests/apk-bridge.test.mjs` | The page inside a simulated Drifters APK (fake `DriftersNative` with the Kotlin bridge's methods): native GPS, notification keys, volume keys, crash SMS, widget/Bluetooth sync, and recovery after Android kills the app mid-ride | same as above |
| `node tests/apk-update.test.mjs` | How the page reports and applies its own updates | same as above |
| `node tests/behaviour.test.mjs` | 17 problems found in 2.2 and fixed in 2.3 (SOS, crash rules, lost notes and rides, charts, privacy, screen-off rides) | same as above |
| `node tests/upgrade.test.mjs` | Data saved by the earlier UpgradeC and v3 files shows up after updating | same, plus `tests/old/upgradeC.html` and `tests/old/v3.html` |

Set `CHROME_PATH` if Chrome isn't at `/usr/bin/google-chrome`. The app's own self-tests can also be run on the phone: Garage → Settings → Developer Tools → Run Self-Tests.
