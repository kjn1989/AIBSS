// 入力の練習(みんなには送らない試合)。
// 守りたいこと:
//  - リンクで参加した記録係が、1回押すだけで打席を入れられる。つぎにやることが1つずつ出る
//  - 練習は、クラウドにも観戦ページにも届かず、成績にも入らず、消しても跡が残らない
//  - 本番の試合は、練習のあとでも、いつもどおり届く。練習のまま付けてしまった試合は、本番の記録に変えられる
//  - 選手が足りないチームでも練習でき、借りた選手はチームの名簿に残らない
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCloud } from './helpers/cloud.mjs';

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
const PORT = 4239;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 500)); }
const cloud = await startCloud(5239);

// 登録の済んだチーム(登録から参加までの画面は tests/teamkit.e2e.mjs で通す)
const NAMES = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤'];
const T = 'team-1';
cloud.db.users.push({ id: 'u-lead', email: 'lead@example.com', password: 'leadpass1' }, { id: 'u-score', email: 'score-abc@aibss.vercel.app', password: 'pw123456' });
cloud.db.teams.push({ id: T, name: '下町タイガース', edition: '草野球', owner_uid: 'u-lead' });
cloud.db.team_members.push({ team_id: T, uid: 'u-lead', role: 'owner', name: '代表', email: 'lead@example.com' }, { team_id: T, uid: 'u-score', role: 'scorer', name: '記録係', email: 'score-abc@aibss.vercel.app' });
NAMES.forEach((name, i) => cloud.db.team_players.push({ team_id: T, id: `p${i}`, updated_at: Date.now(), data: { id: `p${i}`, name, number: String(i + 1), createdAt: i } }));
cloud.db.live_shares.push({ token: 'LIVE1', team_id: T });
const KEY = Buffer.from(JSON.stringify([1, T, '下町タイガース', 'score-abc', 'pw123456'])).toString('base64url');

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + (typeof d === 'string' ? d : JSON.stringify(d))}`); if (!c) fail++; };
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } };
const b = await chromium.launch({ executablePath: resolveChromium() });
async function phone(clouded = true) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', hasTouch: true });
  if (clouded) await ctx.addInitScript((c) => localStorage.setItem('bbscorer.officialConfig', c), cloud.config);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  const dialogs = []; p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  return { ctx, p, dialogs };
}
const saved = (p) => p.evaluate(() => { const r = JSON.parse(localStorage.getItem('bbscorer.profiles.v1')); return JSON.parse(localStorage.getItem(`bbscorer.v1.profile.${r.activeId}`)); });
const games = (p) => p.evaluate(() => new Promise((res) => { const q = indexedDB.open('aibss'); q.onsuccess = () => { const r = q.result.transaction('games').objectStore('games').getAll(); r.onsuccess = () => res(r.result.map((x) => x.game || x)); }; q.onerror = () => res([]); }));
const tab = (p, n) => p.locator('nav.tabbar button').nth(n).click();
const press = async (p, label) => { await p.locator(`.rp-card button:has-text("${label}")`).first().click(); await p.waitForTimeout(250); };

try {
  const { p, dialogs } = await phone();
  await p.goto(`${URL_}#join=${KEY}`, { waitUntil: 'load' });
  await p.locator('.invite-card input').fill('山田'); await p.locator('.invite-card button.primary').click();
  await until(async () => (await saved(p))?.players?.length === 10);

  // ---- 練習を始める ----
  const start = p.locator('.practice-btn');
  ok('参加したばかりの人のホームに、練習のボタンが出る。送らないことも書いてある', (await start.innerText()).includes('みんなには送りません'), await start.innerText());
  await start.click();
  const band = p.locator('.practice-band');
  await band.waitFor();
  ok('1回押すだけで、チームの選手の打席から始まる', (await p.locator('.sit-batter').innerText()).includes('佐藤') && await p.locator('.needs-pitcher').count() === 0, await p.locator('.sit-batter').innerText());
  ok('「あなたが記録係です」の行の代わりに、同じ場所へ出る', await p.locator('.baton-mine').count() === 0 && await band.count() === 1);
  const fits = await p.evaluate(() => document.querySelector('.rp-card').getBoundingClientRect().bottom <= document.querySelector('nav.tabbar').getBoundingClientRect().top);
  ok('結果のボタンまで、最初の画面に全部見える', fits);
  ok('始めたときに、取り消すものは無い', await p.locator('.undo-op').count() === 0);
  const says = () => band.innerText();
  ok('はじめは「結果を押してみる」', (await says()).includes('1/5') && (await says()).includes('結果を'), await says());
  await press(p, '四球');
  ok('つぎは「取り消してみる」', (await says()).includes('2/5') && (await says()).includes('取消'), await says());
  await p.locator('.undo-op').click();
  ok('つぎは「あと2人ぶん」', (await says()).includes('3/5'), await says());
  await press(p, '四球'); await press(p, '四球');
  ok('つぎは「代打を出す」', (await says()).includes('4/5') && (await says()).includes('交代'), await says());
  await p.locator('.sit-changebtn').first().click();
  await p.locator('.sb .sb-seat:has-text("加藤")').click();
  await p.locator('.sb .sb-more.new').click(); // 名簿にない人も、練習ではチームの名簿に入れない
  await p.locator('.sb-newform input').fill('助っ人'); await p.locator('.sb-newform button').last().click();
  await p.locator('.sb .sb-plate[data-order="9"]').click();
  await p.locator('.sb .sb-go').click();
  await until(async () => (await says()).includes('5/5'));
  ok('つぎは「守りの回」', (await says()).includes('5/5') && (await says()).includes('守り'), await says());
  for (let i = 0; i < 3; i++) await press(p, '三振');
  await p.locator('.sb .sb-go').click(); await p.waitForTimeout(300);
  await press(p, '三振');
  ok('ひととおり済むと、そう言う', (await says()).includes('ひととおり'), await says());

  // ---- だれにも届かず、どこにも入らない ----
  await p.waitForTimeout(2500);
  ok('クラウドに、練習の試合も、練習で足した人も届かない', cloud.db.team_games.length === 0 && cloud.db.team_players.length === 10, [cloud.db.team_games.length, cloud.db.team_players.map((x) => x.data.name)]);
  const V = await phone();
  await V.p.goto(`${URL_}?live=LIVE1`, { waitUntil: 'load' }); await V.p.waitForTimeout(1500);
  ok('観戦ページにも出ない', !(await V.p.locator('body').innerText()).includes('練習の相手'), await V.p.locator('body').innerText());
  await tab(p, 3); await p.waitForTimeout(400);
  ok('成績には入らない', (await p.locator('.main').innerText()).includes('まだ記録が足りません') || (await p.locator('.main').innerText()).includes('対象データがありません'), (await p.locator('.main').innerText()).slice(0, 200));
  await tab(p, 4); await p.waitForTimeout(400);
  ok('試合結果では「練習」と分かる', (await p.locator('.main select').first().innerText()).includes('(練習)'), await p.locator('.main select').first().innerText());

  // ---- 途中で本番の試合を始めようとしたとき ----
  await tab(p, 0); await p.waitForTimeout(300);
  ok('ホームは「練習のつづき」に変わる。進行中の試合としては扱わない', (await start.innerText()).includes('練習のつづき') && (await p.locator('.main').innerText()).includes('新しい試合を開始'), await p.locator('.main').innerText());
  await p.locator('button:has-text("新しい試合を開始")').click();
  ok('練習の途中でも、「新しい試合」は本番の画面から始まる', await p.locator('.mode-pick').count() === 1 && await band.count() === 0);

  // ---- 練習を終わる ----
  await tab(p, 0); await start.click(); await band.locator('button').click();
  const end = p.locator('.sheet').last();
  ok('終わるときに、試合の日の始め方を伝える', (await end.innerText()).includes('新しい試合を開始'), await end.innerText());
  await end.locator('button.primary').click(); await p.waitForTimeout(900);
  const s1 = await saved(p);
  ok('消すと、試合も、足した人も残らず、消した印も送らない', (await games(p)).length === 0 && s1.players.length === 10 && !s1.pendingDeletes.games.length && !s1.pendingDeletes.players.length, [s1.players.map((x) => x.name), s1.pendingDeletes]);
  ok('消したあとは、ホームに戻る', await start.count() === 1);

  // ---- 本番の試合は、いつもどおり届く ----
  await p.locator('button:has-text("新しい試合を開始")').click();
  await p.locator('.mode-opt').first().click();
  await p.locator('input[placeholder="対戦相手名"]').fill('港南クラブ');
  ok('参加したときの名前が、記録係の名前に入っている', await p.locator('input[placeholder="例: 田中"]').inputValue() === '山田');
  await p.locator('button:has-text("試合開始")').last().click();
  await p.locator('.sheet-actions button.primary').click(); await p.waitForTimeout(300);
  await p.locator('button:has-text("自動")').first().click();
  await press(p, '四球');
  ok('本番の試合には、練習の帯は出ない', await band.count() === 0 && await p.locator('.baton-mine').count() === 1);
  await until(() => cloud.db.team_games.some((g) => g.data.opponent === '港南クラブ' && g.data.playLogs?.length));
  ok('クラウドに届く', cloud.db.team_games.length === 1 && cloud.db.team_games[0].data.opponent === '港南クラブ', cloud.db.team_games.map((g) => g.data.opponent));
  await V.p.reload(); await until(async () => (await V.p.locator('body').innerText()).includes('港南クラブ'));
  ok('観戦ページに出る', (await V.p.locator('body').innerText()).includes('港南クラブ'));

  // ---- 練習のまま、本番を付けてしまったとき ----
  await p.click('button[aria-label="設定"]');
  await p.locator('.main .practice-btn').click();
  await press(p, '四球'); await press(p, '三振');
  await band.locator('button').click();
  await p.locator('.sheet button:has-text("これは本番の試合だった")').click();
  ok('みんなに届くことを、変える前に確かめる', dialogs.at(-1)?.includes('みんなの画面にも届きます'), dialogs.at(-1));
  await until(() => cloud.db.team_games.length === 2);
  const real = cloud.db.team_games.find((g) => g.data.opponent !== '港南クラブ');
  ok('記録はそのままで、クラウドに届く', real?.data.playLogs.filter((l) => l.kind === 'atbat').length === 2 && !real.id.includes('demo') && !JSON.stringify(real.data).includes('demo-') && !real.data.practice && real.data.origin === 'live', real && { id: real.id, origin: real.data.origin });
  ok('相手の名前は空けておく(「練習の相手」のまま残さない)', real?.data.opponent === '', real?.data.opponent);
  ok('続きを、そのまま付けられる', await band.count() === 0 && await p.locator('.rp-card').count() === 1);

  // ---- 選手が足りないチーム ----
  const S = await phone(false);
  await S.p.goto(URL_, { waitUntil: 'load' }); await S.p.waitForSelector('nav.tabbar');
  ok('選手を登録していない人のホームは、デモの案内のまま', await S.p.locator('.main .practice-btn').count() === 0);
  await S.p.click('button[aria-label="設定"]');
  await S.p.locator('button:has-text("名簿を貼り付け")').first().click();
  await S.p.fill('.paste-area', '1 青木\n2 井上\n3 上田'); await S.p.click('.sheet-actions button.primary'); await S.p.waitForTimeout(400);
  await S.p.locator('.main .practice-btn').click(); await S.p.locator('.practice-band').waitFor();
  await tab(S.p, 2); await S.p.waitForTimeout(400);
  const order = await S.p.locator('.main').innerText();
  ok('3人のチームでも、残りを借りて9人で始まる', order.includes('青木') && order.includes('上田') && order.includes('佐藤'), order.slice(0, 300));
  await S.p.click('button[aria-label="設定"]'); await S.p.waitForTimeout(300);
  ok('借りた選手は、消すと名簿に残らない', await (async () => { await tab(S.p, 1); await S.p.locator('.practice-band button').click(); await S.p.locator('.sheet button.primary').click(); await S.p.waitForTimeout(800); return (await saved(S.p)).players.map((x) => x.name).join() === '青木,井上,上田'; })(), (await saved(S.p)).players.map((x) => x.name));
  ok('横あふれなし', !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); cloud.stop(); server.kill();
}
console.log(fail === 0 ? '\n✓ practice PASS' : `\n✗ practice FAIL (${fail})`);
process.exit(fail ? 1 : 0);
