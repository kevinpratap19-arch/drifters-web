// Signs a page for the Drifters app. Used by .github/workflows/publish.yml:
//   PAGE_SIGNING_KEY='<contents of drifters-page-signing-key.json>' node tools/sign.mjs index.html out [live update.json]
// Writes out/page-<version>.html, out/index.html and out/update.json. No packages needed (Node 18+).
import fs from 'fs';
import path from 'path';
import { createHash, webcrypto } from 'crypto';
import { fileURLToPath } from 'url';

const fail = msg => { console.log(`::error::${msg}`); process.exit(1); };
const [pageFile, outDir, liveFile] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));

const secret = (process.env.PAGE_SIGNING_KEY || '').trim();
if (!secret) fail('The secret PAGE_SIGNING_KEY is missing. Add it under Settings > Secrets and variables > Actions, then open Actions and press "Re-run jobs".');
let jwk;
try { const j = JSON.parse(secret); jwk = j.jwk || j; } catch { fail('The secret PAGE_SIGNING_KEY is not complete. Paste the WHOLE text of drifters-page-signing-key.json, from the first { to the last }.'); }
if (!jwk.d) fail('The secret PAGE_SIGNING_KEY holds no private key. Use drifters-page-signing-key.json.');

const page = fs.readFileSync(pageFile);
if (page.length < 100000 || page.length > 20 * 1024 * 1024) fail(`index.html has an unexpected size (${page.length} bytes)`);
const minNative = Number(/<meta name="drifters-min-native" content="(\d+)"/.exec(page.toString('utf8'))?.[1] || 0);
if (!minNative) fail('index.html has no drifters-min-native line');

// Version number = date and time (TZ is set by the workflow); always higher than what is live now
const d = new Date(), p2 = n => String(n).padStart(2, '0');
let build = Number(`${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}`);
try { build = Math.max(build, JSON.parse(JSON.parse(fs.readFileSync(liveFile, 'utf8')).manifest).build + 1); } catch {}

const file = `page-${build}.html`;
const manifest = JSON.stringify({ build, sha256: createHash('sha256').update(page).digest('hex'), size: page.length, minNative, file, created: d.toISOString() });
const alg = { name: 'ECDSA', hash: 'SHA-256' }, curve = { name: 'ECDSA', namedCurve: 'P-256' };
const data = new TextEncoder().encode(manifest);
let sig;
try { sig = Buffer.from(await webcrypto.subtle.sign(alg, await webcrypto.subtle.importKey('jwk', jwk, curve, false, ['sign']), data)); }
catch { fail('The secret PAGE_SIGNING_KEY can\'t be used for signing. Paste the whole file again.'); }
// The app only knows one key: make sure this is the right one before anything goes live
const pub = await webcrypto.subtle.importKey('spki', Buffer.from(fs.readFileSync(path.join(here, 'public-key.txt'), 'utf8').trim(), 'base64'), curve, false, ['verify']);
if (!await webcrypto.subtle.verify(alg, pub, sig, data)) fail('This signing key doesn\'t belong to your Drifters app. Use the drifters-page-signing-key.json you got with it.');

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, file), page);
fs.writeFileSync(path.join(outDir, 'index.html'), page);
fs.writeFileSync(path.join(outDir, 'update.json'), JSON.stringify({ manifest, signature: sig.toString('base64') }, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, '..', 'out-build.txt'), String(build));
console.log(`Signed version ${build} (${(page.length / 1024).toFixed(0)} kB, needs app version ${minNative})`);
