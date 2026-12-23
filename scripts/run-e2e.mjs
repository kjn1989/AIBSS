// 画面テスト(tests/*.e2e.mjs)を何本か同時に走らせる。1本ずつだと長くかかるため。
// 使い方:
//   node scripts/run-e2e.mjs              全部(先に npm run build が必要)
//   node scripts/run-e2e.mjs subs dh      名前を指定したものだけ
//   E2E_JOBS=2 node scripts/run-e2e.mjs   同時に走らせる本数(既定は4、CPUの数まで)
// 1本でも失敗したら終了コード1。失敗したテストの出力はその場に全部出す。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 音声入力をやめたので、いまは動かす画面がないテスト
const RETIRED = new Set(['voice', 'nativevoice']);
// 1本の上限。固まったテストを待ち続けないため
const LIMIT_MS = 8 * 60 * 1000;

const all = fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.e2e.mjs')).map((f) => f.replace('.e2e.mjs', '')).filter((n) => !RETIRED.has(n));
const want = process.argv.slice(2);
const unknown = want.filter((n) => !all.includes(n));
if (unknown.length) { console.error(`知らないテスト: ${unknown.join(', ')}`); process.exit(1); }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('先に npm run build を実行してください'); process.exit(1); }

// 同時に走らせるので、サーバーの番号が重なると、別のテストの画面を見てしまう
const ports = new Map();
for (const n of all) {
  const port = /const PORT = (\d+)/.exec(fs.readFileSync(path.join(root, 'tests', `${n}.e2e.mjs`), 'utf8'))?.[1];
  if (!port || ports.has(port)) { console.error(`${n}.e2e.mjs のポート ${port} が ${ports.get(port) || '不明'} と重なっています`); process.exit(1); }
  ports.set(port, n);
}

const logDir = path.join(root, 'node_modules', '.cache', 'aibss-e2e');
fs.mkdirSync(logDir, { recursive: true });
const lines = (f) => { try { return fs.statSync(path.join(root, 'tests', `${f}.e2e.mjs`)).size; } catch { return 0; } };
const queue = (want.length ? want : all).slice().sort((a, b) => lines(b) - lines(a)); // 長そうなものから始める
const jobs = Math.max(1, Math.min(Number(process.env.E2E_JOBS) || 4, os.cpus().length, queue.length));
const started = Date.now();
const failed = [];

const runOne = (name) => new Promise((resolve) => {
  const t0 = Date.now();
  let out = '';
  // 別のプロセスグループにして、途中で止めるときに vite やブラウザも一緒に止める
  const child = spawn('node', [`tests/${name}.e2e.mjs`], { cwd: root, detached: true });
  const timer = setTimeout(() => { out += `\n${LIMIT_MS / 60000}分たっても終わらないので止めました\n`; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* もう終わっている */ } }, LIMIT_MS);
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => {
    clearTimeout(timer);
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* 残っていない */ }
    fs.writeFileSync(path.join(logDir, `${name}.log`), out);
    const sec = Math.round((Date.now() - t0) / 1000);
    const oks = (out.match(/^ok /gm) || []).length;
    const ngs = (out.match(/^NG /gm) || []).length;
    console.log(`${code === 0 ? '✓' : '✗'} ${name}  ${oks}件ok${ngs ? ` ${ngs}件NG` : ''}  ${sec}秒`);
    if (code !== 0) { failed.push(name); console.log(out.split('\n').filter((l) => !/^ok /.test(l)).map((l) => `    ${l}`).join('\n').slice(0, 6000)); }
    resolve();
  });
});

await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) await runOne(queue.shift()); }));
const sec = Math.round((Date.now() - started) / 1000);
console.log(failed.length ? `\n✗ ${failed.length}本が失敗: ${failed.join(', ')} (${sec}秒)` : `\n✓ 画面テストは全部通りました (${sec}秒)`);
process.exit(failed.length ? 1 : 0);
