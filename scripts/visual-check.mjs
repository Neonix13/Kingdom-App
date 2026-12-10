// Visual check of the 3D view in headless Edge (Chrome DevTools Protocol, no dependencies).
// Usage: node scripts/visual-check.mjs [--update] [--only=name,name]
// Needs the local server (node server.js) running on http://localhost:3000.
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REF_DIR = join(ROOT, 'tests', 'visual');
const BASE = process.env.VISUAL_BASE_URL || 'http://localhost:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const WAIT_MS = 30000;
const MAX_WAIT_MS = 120000;
const POST_READY_MS = 8000;
const SETTLE_MS = 3000;
const DIFF_THRESHOLD = 6;
const MIN_STDDEV = 8;
const IGNORED = [/BufferGeometry is already non-indexed/, /WebGLProgram[\s\S]*warning X(4000|3595)/];

const PAGES = [
  ...['default', 'bayou', 'kankoku', 'kokuyou'].map((m) => ({ name: m, url: `/map3d.html?map=${m}&nointro&q=0` })),
  { name: 'units-demo', url: '/units-demo.html' },
];

const args = process.argv.slice(2);
const update = args.includes('--update');
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const r = await fetch(BASE + '/map3d.html');
  if (!r.ok) throw new Error('HTTP ' + r.status);
} catch (e) {
  console.error(`Serveur injoignable sur ${BASE} (${e.message}). Lancer d'abord : node server.js`);
  process.exit(1);
}
if (!existsSync(EDGE)) {
  console.error(`Microsoft Edge introuvable : ${EDGE} (variable EDGE_PATH pour un autre chemin)`);
  process.exit(1);
}

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'kbvisual-'));
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1400,850', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--no-first-run', 'about:blank'], { stdio: 'ignore' });

async function shutdown(code) {
  edge.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(code);
}

let target;
for (let i = 0; i < 60 && !target; i++) {
  await sleep(250);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {}
}
if (!target) { console.error('Edge headless ne répond pas.'); await shutdown(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let msgId = 0;
const pending = new Map();
let problems = [];
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const i = ++msgId;
  pending.set(i, { resolve, reject });
  ws.send(JSON.stringify({ id: i, method, params }));
});
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    return;
  }
  let text = null;
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    text = 'console.error: ' + m.params.args.map((a) => a.value ?? a.description).join(' ');
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    text = 'exception: ' + (d.exception?.description || d.text);
  }
  if (text && !IGNORED.some((re) => re.test(text))) problems.push(text.slice(0, 400));
});

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

// Decodes PNGs in the page (Node has no PNG decoder), downscaled to 350x212.
const ANALYZE = `async (shot, ref) => {
  const W = 350, H = 212;
  const load = (b64) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('PNG illisible')); im.src = 'data:image/png;base64,' + b64; });
  const pixels = (im) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(im, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; };
  const a = pixels(await load(shot));
  let sum = 0, sq = 0;
  for (let i = 0; i < a.length; i += 4) { const l = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]; sum += l; sq += l * l; }
  const n = a.length / 4, mean = sum / n;
  const out = { mean, stddev: Math.sqrt(Math.max(0, sq / n - mean * mean)), diff: null };
  if (ref) {
    const b = pixels(await load(ref));
    let d = 0;
    for (let i = 0; i < a.length; i += 4) d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    out.diff = d / (n * 3);
  }
  return out;
}`;

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 850, deviceScaleFactor: 1, mobile: false });
if (!existsSync(REF_DIR)) mkdirSync(REF_DIR, { recursive: true });

const results = [];
for (const page of PAGES.filter((p) => !only || only.includes(p.name))) {
  problems = [];
  const row = { name: page.name, stddev: null, diff: null, status: 'OK', notes: [] };
  try {
    await send('Page.navigate', { url: 'about:blank' });
    await sleep(300);
    problems = [];
    await send('Page.navigate', { url: BASE + page.url });
    const t0 = Date.now();
    while (Date.now() - t0 < MAX_WAIT_MS && !(await evaluate('!!window.__map3d?.applyView').catch(() => false))) await sleep(1000);
    await sleep(Math.max(POST_READY_MS, WAIT_MS - (Date.now() - t0)));
    const ready = await evaluate(`(() => {
      const w = window.__map3d;
      if (!w || !w.applyView) return false;
      w.applyView(w.DEFAULT_VIEW);
      w.setTimeOfDay(16.2);
      return true;
    })()`);
    if (!ready) throw new Error('window.__map3d absent (monde 3D non construit)');
    await sleep(SETTLE_MS);
    const shot = (await send('Page.captureScreenshot', { format: 'png' })).data;
    const refPath = join(REF_DIR, page.name + '.png');
    const ref = !update && existsSync(refPath) ? readFileSync(refPath).toString('base64') : null;
    const m = await evaluate(`(${ANALYZE})(${JSON.stringify(shot)}, ${JSON.stringify(ref)})`);
    row.stddev = m.stddev;
    row.diff = m.diff;
    if (m.stddev < MIN_STDDEV) row.notes.push(`image vide (écart-type ${m.stddev.toFixed(1)})`);
    if (update) {
      writeFileSync(refPath, Buffer.from(shot, 'base64'));
      row.notes.push('référence écrite');
    } else if (!ref) {
      row.notes.push('pas de référence (lancer avec --update)');
      row.status = 'FAIL';
    } else if (m.diff > DIFF_THRESHOLD) {
      row.notes.push(`différence ${m.diff.toFixed(2)} > ${DIFF_THRESHOLD}`);
      writeFileSync(join(REF_DIR, page.name + '.actual.png'), Buffer.from(shot, 'base64'));
    }
  } catch (e) {
    row.notes.push('erreur : ' + e.message.slice(0, 200));
  }
  for (const p of problems) row.notes.push(p);
  if (row.notes.some((n) => n !== 'référence écrite')) row.status = 'FAIL';
  results.push(row);
  console.log(`${row.status === 'OK' ? 'PASS' : 'FAIL'}  ${row.name}`);
}

console.log('\nPage         Statut  Écart-type  Diff (seuil ' + DIFF_THRESHOLD + ')');
for (const r of results) {
  console.log(`${r.name.padEnd(12)} ${r.status.padEnd(7)} ${(r.stddev?.toFixed(1) ?? '-').padStart(10)}  ${(r.diff?.toFixed(2) ?? '-').padStart(6)}`);
  for (const n of r.notes) if (n !== 'référence écrite' || update) console.log('    ' + n);
}
ws.close();
await shutdown(results.every((r) => r.status === 'OK') ? 0 : 1);
