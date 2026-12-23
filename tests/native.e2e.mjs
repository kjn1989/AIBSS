// ストア版(iPhoneアプリ)でだけ起きることのe2e。
// アプリの中の画面は capacitor://localhost で動き、ダウンロードも印刷もできず、
// 端末の時計の下まで画面が広がる。Web版と同じつもりで作ると、そこだけ壊れる。
// 守りたいこと:
//  - 人に渡すリンク(招待・観戦)は、公開しているWeb版の住所になる
//  - バックアップやCSVは、iPhoneの共有シートで保存できる。やめたら「保存した」と記録しない
//  - 使えないもの(印刷・サインインリンク・自前Firebase・ホーム画面への追加)は出さない
//  - 屋外モード(白い画面)では、時計の文字を黒にする
//  - 届いた招待リンクを貼り付けて、アプリの中で参加できる
//  - 記録をAIへ送る前に、本人の許可を得る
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
const PORT = 4217;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 500)); }

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + d}`); if (!c) fail++; };
const b = await chromium.launch({ executablePath: resolveChromium() });
const open = async (extra, opt = {}) => {
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, locale: 'ja-JP', ...opt });
  await ctx.addInitScript(nativeInit);
  if (extra) await ctx.addInitScript(extra);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  const W = (ms) => p.waitForTimeout(ms);
  const calls = (key) => p.evaluate((k) => window.__native.calls.filter((c) => c.key === k).map((c) => c.options), key);
  await p.goto(URL_, { waitUntil: 'load' }); await W(900);
  return { ctx, p, W, calls };
};
try {
  // ---- 起動・画面の色・バックアップ・使えないものを出さない ----
  {
    const { ctx, p, W, calls } = await open();
    let accept = true;
    const asked = [];
    p.on('dialog', (d) => { asked.push(d.message()); if (accept) d.accept(); else d.dismiss(); });
    ok('アプリの中だと分かる(本物の橋渡しの部品で)', await p.evaluate(() => window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === 'ios'));
    ok('起動画面を閉じる', (await calls('SplashScreen.hide')).length >= 1);
    ok('ふだんの画面では、時計の文字は白', (await calls('StatusBar.setStyle')).at(-1)?.style === 'DARK', JSON.stringify(await calls('StatusBar.setStyle')));
    ok('Service Worker を登録しない', await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length) === 0);
    await p.click('.outdoor-toggle'); await W(400);
    ok('屋外モード(白い画面)では、時計の文字が黒になる', (await calls('StatusBar.setStyle')).at(-1)?.style === 'LIGHT', JSON.stringify(await calls('StatusBar.setStyle')));
    await p.click('.outdoor-toggle'); await W(300);

    await p.click('button[aria-label="設定"]'); await W(500);
    const demo = p.locator('button:has-text("デモデータを投入")'); if (await demo.count()) { await demo.click(); await W(700); }
    await p.locator('details.adv-settings > summary').click(); await W(400);
    const set = await p.locator('.main').innerText();
    ok('自前Firebaseの旧方式は出さない', !set.includes('自前Firebase'));
    ok('「ホーム画面に追加」は出さない', !set.includes('ホーム画面に追加'));

    // バックアップ: 共有シートを閉じただけなら、保存したことにしない
    await p.evaluate(() => { window.__native.shareCancelled = true; });
    await p.locator('button:has-text("バックアップ")').first().click(); await W(700);
    ok('共有シートを開く', (await calls('Share.share')).length === 1);
    ok('やめたら「保存した」と記録しない', (await p.locator('.main').innerText()).includes('まだ'), (await p.locator('.main').innerText()).match(/.{0,40}バックアップ.{0,60}/g)?.join(' | '));
    await p.evaluate(() => { window.__native.shareCancelled = false; });
    await p.locator('button:has-text("バックアップ")').first().click(); await W(700);
    const w = (await calls('Filesystem.writeFile')).at(-1);
    const body = JSON.parse(Buffer.from(w?.data || '', 'base64').toString('utf8') || '{}');
    ok('バックアップの中身が、そのままファイルになる', body.app === 'aibss-baseball-scorer' && Object.keys(body.games || {}).length > 0 && body.players?.length > 0, JSON.stringify(Object.keys(body)));
    ok('ファイル名は英数字だけ', /^[\w.-]+\.json$/.test(w?.path || ''), w?.path);
    const sh = (await calls('Share.share')).at(-1);
    ok('そのファイルを共有シートへ渡す', sh?.files?.length === 1 && sh.files[0].endsWith(w.path), JSON.stringify(sh));
    ok('保存した日が残る', (await p.locator('.main').innerText()).includes('今日'));

    // CSV
    const before = (await calls('Filesystem.writeFile')).length;
    await p.locator('.card:has(h2:has-text("CSV")) .row button').first().click(); await W(600);
    const csv = (await calls('Filesystem.writeFile')).at(-1);
    const text = Buffer.from(csv?.data || '', 'base64').toString('utf8');
    ok('CSVも共有シートで保存できる(文字化けよけの印つき)', (await calls('Filesystem.writeFile')).length === before + 1 && text.startsWith('\ufeff') && text.includes(','), text.slice(0, 60));

    // 印刷
    await p.click('nav button:has-text("試合結果")'); await W(700);
    const sheetBtn = p.locator('button:has-text("スコアシート")').first();
    if (await sheetBtn.count()) { await sheetBtn.click(); await W(700); }
    ok('スコアシートを開いても、印刷のボタンは出さない', (await p.locator('.fullscreen-header').count()) === 1 && (await p.locator('button:has-text("印刷")').count()) === 0);
    await p.locator('.fullscreen-header button').last().click(); await W(400);
    ok('横あふれなし', !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));

    // AIへ送る前の許可
    let sent = 0;
    await p.route('**://generativelanguage.googleapis.com/**', (r) => { sent += 1; return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: [] }) }); });
    await p.click('button[aria-label="設定"]'); await W(500);
    if (!(await p.locator('details.adv-settings').evaluate((e) => e.open))) { await p.locator('details.adv-settings > summary').click(); await W(300); }
    await p.locator('.card:has(h2:has-text("AI")) input[type="password"]').first().fill('AIzaTESTKEY'); await W(400);
    await p.click('nav button:has-text("試合結果")'); await W(700);
    p.setDefaultTimeout(5000);
    accept = false; asked.length = 0;
    await p.locator('button:has-text("新聞")').first().click(); await W(500);
    await p.locator('button:has-text("新聞を作る")').click(); await W(900);
    ok('最初にAIを使うとき、何をどこへ送るかを示して聞く', asked.some((m) => m.includes('Google') && m.includes('選手名')), JSON.stringify(asked));
    ok('断ったら何も送らない(AIなしの記事になる)', sent === 0, String(sent));
    accept = true; asked.length = 0;
    await p.locator('button:has-text("記事を作り直す")').click(); await W(900);
    ok('許可したら送る', asked.length === 1 && sent > 0, `${asked.length} ${sent}`);
    asked.length = 0;
    const again = p.locator('button').filter({ hasText: /新聞を作る|記事を作り直す/ }).first(); await again.click(); await W(900);
    ok('2回目からは聞かない', asked.length === 0, JSON.stringify(asked));
    await ctx.close();
  }

  // ---- 人に渡すリンク ----
  {
    const { ctx, p, W, calls } = await open(() => {
      window.__AIBSS_TEST_AUTH__ = {
        user: { uid: 'u1', email: 'lead@example.com' },
        teams: [{ teamId: 'T1', role: 'owner', teamName: 'テスト' }],
        members: [{ uid: 'u1', role: 'owner', email: 'lead@example.com', name: '代表' }],
        invite: async (team, role) => `INVITE-${role}`,
      };
      window.__AIBSS_TEST_LIVE__ = { get: () => 'LIVETOKEN', create: () => 'LIVETOKEN', revoke: () => {}, view: () => ({}), presence: () => ({}), cheer: () => ({}), stats: () => ({}) };
      window.__AIBSS_TEST_CLOUD__ = {
        settings: { officialTeamId: 'T1', officialRole: 'owner' },
        connect(cb) { cb.onStatus('on'); cb.onPlayers([]); cb.onGames([]); return { ready: Promise.resolve(true), pushGame() {}, pushPlayer() {}, teardown() {} }; },
      };
    });
    await p.click('button[aria-label="設定"]'); await W(500);
    await p.click('button:has-text("チームで共有の設定を開く")'); await W(700);
    const live = await p.locator('.live-link input').first().inputValue();
    ok('観戦リンクは公開しているWeb版の住所', live.startsWith('https://aibss.vercel.app/?live=LIVETOKEN'), live);
    await p.locator('.live-link button:has-text("共有")').first().click(); await W(400);
    const s = (await calls('Share.share')).at(-1);
    ok('「共有」でiPhoneの共有シートが開き、リンクが渡る', String(s?.url || '').startsWith('https://aibss.vercel.app/'), JSON.stringify(s));
    await p.locator('#official-cloud button:has-text("記録係")').first().click(); await W(500);
    const inv = await p.locator('#official-cloud input[readonly]').evaluateAll((els) => els.map((e) => e.value));
    ok('招待リンクも公開しているWeb版の住所', inv.some((x) => x.startsWith('https://aibss.vercel.app/?ct=INVITE-scorer')), JSON.stringify(inv));
    await ctx.close();
  }

  // ---- ログイン前: サインインリンクの代わりの案内と、招待リンクの貼り付け ----
  {
    const { ctx, p, W } = await open(() => { window.__AIBSS_TEST_AUTH__ = { user: null, teams: [], members: [], invite: async () => 'x' }; });
    await p.click('button[aria-label="設定"]'); await W(500);
    await p.click('button:has-text("チームで共有の設定を開く")'); await W(700);
    await p.locator('.forgot-help > summary').click(); await W(300);
    const f = await p.locator('.forgot-help').innerText();
    ok('サインインリンクのボタンは出さず、代わりの方法を案内する', !(await p.locator('.forgot-help button').count()) && f.includes('管理者'), f);
    await p.locator('.join-link > summary').click(); await W(300);
    const box = p.locator('.join-link input');
    await box.fill('https://example.com/'); await W(200);
    ok('招待リンクでないものは、そう伝える', (await p.locator('.join-link').innerText()).includes('招待リンクではない') && await p.locator('.join-link button').isDisabled());
    await box.fill('チームに参加してください!\nhttps://aibss.vercel.app/?ct=ABCDEFGH1234&lang=ja'); await W(200);
    await p.locator('.join-link button').click(); await W(500);
    ok('招待リンクを貼ると、アプリの中で参加の画面が開く', (await p.locator('.invite-card').innerText().catch(() => '')).includes('参加'), await p.locator('.invite-card').innerText().catch(() => 'なし'));
    await ctx.close();
  }
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); server.kill();
}
console.log(fail === 0 ? '\n✓ native app PASS' : `\n✗ native app FAIL (${fail})`);
process.exit(fail ? 1 : 0);
