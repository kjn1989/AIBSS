// Web版が、圏外や電波の弱い球場でも開くことのe2e(public/sw.js)。
// 前は、1回しか開いていない端末で圏外になると、真っ白な画面になっていた。
// 守りたいこと:
//  - 1回でも開いた端末では、圏外でもアプリが開く。観戦や参加のリンクの形(?付き)でも同じ
//  - ガイド・サポート・プライバシーポリシーも圏外で読めて、アプリへ戻れる
//  - 電波が弱くて返事が来ないときは、4秒ほどで見切り、しまってある版で開く
//  - 新しい版は、部品が全部そろってから見せる。途中で切れたら、前の版で開く
//  - 新しい版に変わったら、圏外でも新しい版。古い版の部品はため込まない
//  - 「最新に更新」は、ネットにつながらないときは何も消さない
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function resolveChromium() {
  const base = '/opt/pw-browsers';
  const candidates = [path.join(base, 'chromium')];
  for (const d of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    if (d.startsWith('chromium-')) candidates.push(path.join(base, d, 'chrome-linux', 'chrome'));
  }
  for (const c of candidates) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return undefined;
}
const PORT = 4236;
const URL_ = `http://localhost:${PORT}/`;

// 電波のようすと、公開している版を、テストから変えられるサーバー
const dist = path.join(root, 'dist');
const html1 = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const entry = /\.\/assets\/(index-[^"]+\.js)/.exec(html1)[1];
const htmlOf = (v) => (v === 1 ? html1 : html1.replaceAll(entry, `index-v${v}.js`).replace('</head>', `<meta name="ver" content="${v}"></head>`));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const site = { down: false, silent: false, cut: false, version: 1, asked: [] };
const server = http.createServer((req, res) => {
  if (site.down) { req.socket.destroy(); return; } // 圏外
  const p = new URL(req.url, URL_).pathname;
  site.asked.push(p);
  const app = p === '/' || p === '/index.html';
  if (site.silent && app) return; // 電波が弱く、返事が来ない
  const made = /^\/assets\/index-v\d+\.js$/.test(p); // 新しい版の部品。中身は同じで、名前だけ違う
  const file = path.join(dist, made ? `assets/${entry}` : app ? 'index.html' : p);
  if (!file.startsWith(dist) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  const body = app ? Buffer.from(htmlOf(site.version)) : fs.readFileSync(file);
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'public, max-age=0, must-revalidate' });
  if (made && site.cut) { res.write(body.subarray(0, 5000)); setTimeout(() => req.socket.destroy(), 100); return; } // 途中で切れる
  res.end(body);
});
await new Promise((r) => { server.listen(PORT, r); });

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + d}`); if (!c) fail++; };
const b = await chromium.launch({ executablePath: resolveChromium() });
const fresh = async () => {
  Object.assign(site, { down: false, silent: false, cut: false, version: 1, asked: [] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const p = await ctx.newPage();
  p.setDefaultTimeout(9000);
  await p.goto(URL_);
  await p.waitForFunction(() => navigator.serviceWorker.controller); // しまい終わると、画面を受け持つ
  return { ctx, p };
};
const go = (p, to = '') => p.goto(URL_ + to, { waitUntil: 'load' }).then(() => '', (e) => e.message.split('\n')[0]);
const appShown = (p) => p.locator('nav.tabbar').waitFor({ timeout: 6000 }).then(() => true, () => false);
const version = (p) => p.evaluate(() => Number(document.querySelector('meta[name="ver"]')?.content || 1));
const kept = (p) => p.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname + new URL(r.url).search); return out; });

// ===== 観戦: 返事が消えても、待ち続けずに聞き直す =====
const lostReply = (async () => {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', serviceWorkers: 'block' });
  let asked = 0;
  await ctx.route(/supabase\.co/, (r) => { if (r.request().url().includes('live_view')) asked++; /* 返事をしない */ });
  const p = await ctx.newPage();
  await p.goto(`${URL_}?live=abc&lang=ja`);
  const t0 = Date.now();
  while (asked < 2 && Date.now() - t0 < 20000) await new Promise((r) => { setTimeout(r, 200); });
  ok('観戦の返事が来ないときは、10秒で見切って聞き直す', asked >= 2, `${asked}回`);
  await ctx.close();
})();
await new Promise((r) => { setTimeout(r, 1500); }); // 画面が開くまでは、サーバーを止めない

// ===== 1回だけ開いて、圏外 =====
{
  const { ctx, p } = await fresh();
  ok('1回目で、アプリが開く', await appShown(p));
  site.down = true;
  let e = await go(p);
  ok('1回しか開いていなくても、圏外でアプリが開く(真っ白にならない)', !e && await appShown(p), e);
  for (const [name, to] of [['言葉を選んだリンク', '?lang=en'], ['index.html', 'index.html']]) {
    e = await go(p, to);
    ok(`圏外で、${name}の形の住所でもアプリが開く`, !e && await appShown(p), e);
  }
  e = await go(p, '?live=abc&lang=ja');
  const told = await p.locator('.big-note:has-text("まだつながりません")').waitFor({ timeout: 12000 }).then(() => true, () => false);
  ok('圏外で観戦リンクを開いたら、電波のせいだと伝える', !e && told, e || (await p.locator('#root').innerText()).replace(/\s+/g, ' ').slice(0, 120));
  const pages = fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.html'));
  for (const f of pages) {
    e = await go(p, f);
    const back = p.locator('.topbar a').first();
    const has = !e && await back.count() > 0;
    ok(`圏外で ${f} が読める`, has, e || '「アプリへ」の帯が無い');
    if (has) { await back.click(); ok(`${f} から、圏外のままアプリへ戻れる`, await appShown(p)); }
  }
  // 「最新に更新」は、つながらないときに消さない
  let said = '';
  p.on('dialog', (d) => { said = d.message(); d.accept(); });
  await go(p, '?lang=ja');
  await p.locator('button.header-gear:not(.outdoor-toggle)').first().click();
  await p.locator('button:has-text("最新に更新")').click();
  await p.waitForFunction(() => !document.querySelector('button:disabled')?.textContent.includes('最新に更新'));
  await p.waitForTimeout(300);
  ok('圏外で「最新に更新」を押すと、更新できないと伝える', said.includes('更新できません'), said);
  await go(p);
  ok('そのあとも、圏外でアプリが開く', await appShown(p));
  // つながっているときの「最新に更新」のあとも、1回目と同じく圏外で開く
  site.down = false;
  await go(p);
  await appShown(p);
  await p.locator('button.header-gear:not(.outdoor-toggle)').first().click();
  await Promise.all([p.waitForNavigation(), p.locator('button:has-text("最新に更新")').click()]);
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  site.down = true;
  e = await go(p);
  ok('「最新に更新」のすぐあとに圏外になっても、アプリが開く', !e && await appShown(p), e);
  await ctx.close();
}

// ===== 電波が弱い(返事が来ない) =====
{
  const { ctx, p } = await fresh();
  site.silent = true;
  const t0 = Date.now();
  const e = await go(p);
  const shown = !e && await appShown(p);
  const sec = (Date.now() - t0) / 1000;
  ok('返事が来なくても、しまってある版で開く', shown, e);
  ok('待つのは4秒ほど', sec > 3 && sec < 7, `${sec}秒`);
  await ctx.close();
}

// ===== 新しい版 =====
{
  const { ctx, p } = await fresh();
  // 途中で切れた: 前の版のまま
  Object.assign(site, { version: 2, cut: true });
  let e = await go(p);
  ok('新しい版の途中で電波が切れたら、前の版で開く(真っ白にならない)', !e && await appShown(p) && await version(p) === 1, e || `版${await version(p)}`);
  site.down = true;
  e = await go(p);
  ok('そのあと圏外になっても開く', !e && await appShown(p), e);
  // 電波が戻った: 新しい版
  Object.assign(site, { down: false, cut: false });
  e = await go(p);
  ok('電波が戻れば、すぐ新しい版で開く', !e && await appShown(p) && await version(p) === 2, e || `版${await version(p)}`);
  site.down = true;
  e = await go(p);
  ok('圏外でも新しい版で開く', !e && await appShown(p) && await version(p) === 2, e || `版${await version(p)}`);
  site.down = false;
  // 何度更新しても、部品をため込まない
  for (const v of [3, 4, 5]) { site.version = v; await go(p); await appShown(p); }
  await p.waitForTimeout(500);
  const keys = await kept(p);
  const main = keys.filter((k) => /\/assets\/index-.*\.js$/.test(k)).sort();
  ok('端末に残すアプリ本体は、今の版と1つ前だけ', main.join() === '/assets/index-v4.js,/assets/index-v5.js', main.join());
  ok('観戦リンクなどの住所ごとに、HTML を増やさない', !keys.some((k) => k.includes('?')), keys.filter((k) => k.includes('?')).join());
  // 版が変わっていなければ、アプリ本体を取り直さない(弱い電波を使わない)
  site.asked = [];
  await go(p); await appShown(p); await p.waitForTimeout(500);
  ok('版が同じなら、アプリ本体を取り直さない', !site.asked.some((x) => x.startsWith('/assets/')), site.asked.join());
  await ctx.close();
}

await lostReply;
await b.close();
server.close();
console.log(fail ? `\n${fail}件 失敗` : '\n全部通りました');
process.exit(fail ? 1 : 0);
