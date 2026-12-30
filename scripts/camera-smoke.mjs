// 本物のブラウザ（疑似カメラ）で、カメラが始まるか・重い処理の後も続くか・切れた後に始め直せるかを確かめる。
// Node の自動テストではブラウザ固有の例外（Illegal invocation など）に気づけないため。
// 使い方：node scripts/camera-smoke.mjs（Chrome の場所は CHROME で指定できる）
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';

const page = `
import { createCameraSession } from './src/lib/camera-session';
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 9000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(50); } return false; };
(async () => {
  const out = []; const check = (n, ok, x = '') => out.push({ n, ok: !!ok, x });
  try {
    const v = document.querySelector('video'); let last = {};
    const s = createCameraSession(v, x => { last = x; });
    await s.start();
    check('カメラが始まる', await until(() => s.status() === 'live'), last.message);
    const g = s.generation(), t = performance.now(); while (performance.now() - t < 7500);
    check('7.5秒処理が詰まっても続けられる', await s.settle(g) && s.status() === 'live', last.message);
    v.srcObject?.getVideoTracks().forEach(x => { x.stop(); x.dispatchEvent(new Event('ended')); });
    check('映像が切れたらエラーになる', s.status() === 'error', s.status());
    await s.start();
    check('始め直せる', await until(() => s.status() === 'live'), last.message);
    s.dispose();
  } catch (e) { check('例外なし', false, String(e)); }
  await fetch('/done', { method: 'POST', body: JSON.stringify(out) });
})();`;
const js = (await build({ stdin: { contents: page, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'iife' })).outputFiles[0].text;
let finish; const result = new Promise(r => { finish = r; });
const server = http.createServer((q, r) => {
  if (q.url === '/done') { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { r.end(); finish(JSON.parse(b)); }); return; }
  if (q.url === '/app.js') { r.setHeader('content-type', 'text/javascript'); return r.end(js); }
  r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<!doctype html><video autoplay playsinline muted></video><script src="/app.js"></script>');
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const dir = mkdtempSync(path.join(os.tmpdir(), 'cam-'));
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', `--user-data-dir=${dir}`,
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
chrome.on('error', e => finish([{ n: 'Chrome を起動', ok: false, x: e.message }]));
const list = await Promise.race([result, new Promise(r => setTimeout(() => r([{ n: '60秒以内に終わる', ok: false, x: '' }]), 60000))]);
chrome.kill(); server.close(); server.closeAllConnections?.();
await new Promise(r => setTimeout(r, 500)); try { rmSync(dir, { recursive: true, force: true }); } catch { /* 後片付けの失敗は無視 */ }
for (const x of list) console.log(`${x.ok ? 'OK' : 'NG'}  ${x.n}${x.ok ? '' : `  ${x.x}`}`);
process.exit(list.every(x => x.ok) ? 0 : 1);
