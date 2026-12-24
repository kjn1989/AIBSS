// 審査の担当者へ渡す手順(docs/app-store-listing.md の en.review)を、書いてあるとおりに、
// ストア版と同じ状態・英語・アメリカ西海岸の設定(審査の担当者がいる所)で最後まで通す。
// ここでつまずくと却下されるので、画面を変えたら手順も直す。
//  1. デモを入れる  2. スコアシートのPDF  3. 試合の流れ  4. 試合を始める  5. 交代ボード  6. デモを片づける
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeInit } from './helpers/native.mjs';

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
const PORT = 4237;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => { setTimeout(r, 500); }); }

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + d}`); if (!c) fail++; };
const doc = fs.readFileSync(path.join(root, 'docs/app-store-listing.md'), 'utf8').split('```text en.review')[1].split('```')[0];
// 手順書にある名前だけを使う。手順書に無い名前で進めたら、担当者は迷う
const named = (s) => { if (!doc.includes(s)) { ok(`手順書に「${s}」がある`, false); } return s; };

const b = await chromium.launch({ executablePath: resolveChromium() });
try {
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  await ctx.addInitScript(nativeInit);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  p.on('dialog', (d) => d.accept());
  const W = (ms) => p.waitForTimeout(ms);
  const btn = (s) => p.locator(`button:has-text("${s}")`).first();
  const tab = (s) => p.locator('nav.tabbar button', { hasText: s }).click().then(() => W(500));
  // 試合は IndexedDB、選手は localStorage に入っている(src/state/store.jsx)
  const saved = () => p.evaluate(() => new Promise((res) => {
    const id = JSON.parse(localStorage.getItem('bbscorer.profiles.v1')).activeId;
    const { players } = JSON.parse(localStorage.getItem(`bbscorer.v1.profile.${id}`));
    const r = indexedDB.open('aibss');
    r.onsuccess = () => { const db = r.result; const q = db.transaction('games').objectStore('games').getAll(); q.onsuccess = () => { db.close(); res({ players, games: q.result.map((x) => x.game) }); }; };
  }));
  await p.goto(URL_, { waitUntil: 'load' }); await W(900);

  // 1. デモ
  ok('アメリカで開くと、最初に何の野球かを聞かれる', (await p.locator(`text=${named('What do you play?')}`).count()) === 1);
  await p.locator('.region-setup button').first().click(); await W(500);
  await btn(named('Try it with demo data first')).click(); await W(1200);
  await tab('Results');
  const demo = (await saved()).games;
  ok('1. デモで、終わった試合が3つ入る', demo.length === 3 && demo.every((g) => g.status === 'finished'), `${demo.length}試合`);

  // 2. スコアシート → PDF → 共有シート
  await btn(named('Open & edit score sheet')).click(); await W(700);
  await p.locator(`.fullscreen-header button:has-text("${named('PDF')}")`).click();
  const shared = await p.waitForFunction(() => window.__native.calls.some((c) => c.key === 'Share.share'), null, { timeout: 15000 }).then(() => true, () => false);
  ok('2. スコアシートのPDFが、共有シートで開く', shared);
  await p.locator('.fullscreen-header button').first().click(); await W(500);

  // 3. 流れ
  await btn(named('See the game flow')).click(); await W(900);
  ok('3. 勝つ確率の線が出る', (await p.locator('.sheet svg path, .sheet svg polyline').count()) > 0);
  await btn('Close').click(); await W(400);

  // 4. 試合を始める
  await tab('Score');
  await btn(named('Detailed')).click(); await W(300);
  await p.locator('input[placeholder]').first().fill('Rivals');
  await btn(named('Start Game')).click(); await W(700);
  await btn(named('Start with these 12')).click(); await W(700);
  const auto = btn(named('Auto-set lineup from players'));
  if (await auto.count()) { await auto.click(); await W(900); }
  const started = (await saved()).games.find((g) => g.opponent === 'Rivals');
  ok('4. 打順が自動で組まれ、試合が始まる', started?.status === 'ongoing' && started.lineup.length >= 9, JSON.stringify({ s: started?.status, n: started?.lineup?.length }));

  // 5. 交代ボード
  await tab('Score');
  await p.locator('button', { hasText: new RegExp(`^${named('Sub')}$`) }).first().click(); await W(700);
  const before = started.lineup.map((l) => l.playerId).join();
  await p.locator('.sb-bench button:not([disabled]), .sb-benchcol button:not([disabled])').first().click(); await W(500);
  await p.locator('.sb-go').click(); await W(900);
  const swapped = (await saved()).games.find((g) => g.opponent === 'Rivals');
  ok('5. ベンチの選手を1回押して、下の青いボタンで交代できる', swapped.lineup.map((l) => l.playerId).join() !== before);

  // 6. 片づけ
  const big = p.locator('.sub-big'); if (await big.count()) { await big.click(); await W(300); }
  await p.locator('button.header-gear:not(.outdoor-toggle)').first().click(); await W(500);
  const del = btn(named('Delete demo data'));
  if (!(await del.isVisible().catch(() => false))) { await p.locator('details.adv-settings > summary').click(); await W(400); }
  await del.click(); await W(700);
  const end = await saved();
  const names = new Set(end.players.map((x) => x.id));
  ok('6. デモの試合は消え、始めた試合は、選手の名前も残る', end.games.length === 1 && end.games[0].opponent === 'Rivals' && end.games[0].lineup.every((l) => names.has(l.playerId)), `${end.games.length}試合`);
  await p.locator('nav.tabbar button').first().click(); await tab('Score');
  const seen = await p.locator('.main').innerText();
  ok('片づけたあとも、試合の画面が崩れない', /Rivals|Ball/.test(seen) && !/Unknown player|undefined|NaN/.test(seen), seen.replace(/\s+/g, ' ').slice(0, 160));
} catch (e) { ok('手順の途中で止まらない', false, e.message.split('\n').slice(0, 3).join(' ')); }
await b.close();
server.kill();
console.log(fail ? `\n${fail}件 失敗` : '\n全部通りました');
process.exit(fail ? 1 : 0);
