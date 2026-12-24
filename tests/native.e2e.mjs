// ストア版(iPhoneアプリ)でだけ起きることのe2e。
// アプリの中の画面は capacitor://localhost で動き、ダウンロードも印刷もできず、
// 端末の時計の下まで画面が広がる。Web版と同じつもりで作ると、そこだけ壊れる。
// 守りたいこと:
//  - 人に渡すリンク(招待・観戦)は、公開しているWeb版の住所になる
//  - バックアップやCSVは、iPhoneの共有シートで保存できる。やめたら「保存した」と記録しない
//  - 使えないもの(ブラウザの印刷・サインインリンク・自前Firebase・ホーム画面への追加)は出さない
//  - スコアシートはPDFにして共有シートへ渡す(そこから印刷もできる)
//  - 屋外モード(白い画面)でも、上の帯は暗く、時計の文字は白い
//  - 届いた招待リンクを貼り付けて、アプリの中で参加できる
//  - 記録をAIへ送る前に、本人の許可を得る
//  - 画面の中の記憶が全部消えても、アプリ専用のファイルから、チーム・選手・試合が戻る
//  - ガイドやプライバシーポリシーを開いても、時計の下に隠れずに「アプリへ」がいつも見える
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
// ---- 古い iPhone で起動できなくなる命令が、できあがったプログラムに入っていないか ----
// 対応は iOS 15 から(ios/App の設定)。知らない書き方が1つでもあると、起動した瞬間に真っ白になる。
// 部品(node_modules)から混ざることもあるので、元の文ではなく、できあがったほうを見る
{
  const dir = path.join(root, 'dist', 'assets');
  const js = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const NEWER = { '後ろを見る正規表現(iOS 16.4)': /\(\?<[=!]/, 'toSorted など(iOS 16)': /\.(toSorted|toReversed|toSpliced)\(/, 'AbortSignal.timeout / any(iOS 16・17.4)': /AbortSignal\.(timeout|any)\(/, 'groupBy(iOS 17.4)': /\b(Object|Map)\.groupBy\(/, 'Promise.withResolvers / try(iOS 17.4・18.2)': /Promise\.(withResolvers|try)\(/, 'Array.fromAsync(iOS 16.4)': /Array\.fromAsync\(/ };
  const hit = Object.entries(NEWER).filter(([, re]) => re.test(js)).map(([n]) => n);
  ok('iOS 15 が知らない命令を使っていない', js.length > 500000 && !hit.length, hit.join('、') || `読めた量が少ない: ${js.length}`);
}

const b = await chromium.launch({ executablePath: resolveChromium() });
const open = async (extra, opt = {}) => {
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, locale: 'ja-JP', ...opt });
  await ctx.addInitScript(nativeInit);
  if (extra) await ctx.addInitScript(extra);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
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
    // 橋渡しの部品は、iPhoneへの同期の問い合わせに window.prompt を使う(文面はJSON)。それは質問に数えない
    p.on('dialog', (d) => { if (d.type() === 'prompt') { d.accept(); return; } asked.push(d.message()); if (accept) d.accept(); else d.dismiss(); });
    ok('アプリの中だと分かる(本物の橋渡しの部品で)', await p.evaluate(() => window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === 'ios'));
    ok('起動画面を閉じる', (await calls('SplashScreen.hide')).length >= 1);
    ok('ふだんの画面では、時計の文字は白', (await calls('StatusBar.setStyle')).at(-1)?.style === 'DARK', JSON.stringify(await calls('StatusBar.setStyle')));
    ok('Service Worker を登録しない', await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length) === 0);
    // 時計のある所(上から20px)の、いちばん手前の色が暗いこと。白い文字が消えない
    const topDark = () => p.evaluate(() => {
      for (const e of document.elementsFromPoint(60, 20)) { const c = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number); if ((c[3] ?? 1) > 0.9) return c[0] + c[1] + c[2] < 150; }
      return false;
    });
    await p.click('.outdoor-toggle'); await W(400);
    ok('屋外モード(白い画面)でも、上の帯は暗く、時計の文字は白のまま', (await topDark()) && (await calls('StatusBar.setStyle')).at(-1)?.style === 'DARK' && (await p.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(255, 255, 255)');
    await p.click('.outdoor-toggle'); await W(300);

    await p.click('button[aria-label="設定"]'); await W(500);
    const demo = p.locator('button:has-text("デモデータを投入")'); if (await demo.count()) { await demo.click(); await W(700); }
    await p.locator('details.adv-settings > summary').click(); await W(400);
    const set = await p.locator('.main').innerText();
    ok('自前Firebaseの旧方式は出さない', !set.includes('自前Firebase'));
    ok('「ホーム画面に追加」は出さない', !set.includes('ホーム画面に追加'));
    ok('版の数字は出し、Web版だけの「最新に更新」は出さない', set.includes('アプリのバージョン') && !set.includes('最新に更新'));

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

    // 1打席だけ記録した試合を用意する
    await p.click('nav button:has-text("スコア入力")'); await W(400);
    await p.click('button:has-text("くわしく")').catch(() => {});
    await p.fill('input[placeholder="対戦相手名"]', 'アプリ版');
    await p.click('button:has-text("試合開始")'); await W(500);
    if (await p.locator('.sheet').filter({ hasText: '今日のメンバー' }).count()) { await p.click('.sheet-actions button.primary'); await W(500); }
    const autoSet = p.locator('button:has-text("登録選手から打順を自動セット")');
    if (await autoSet.count()) { await autoSet.click(); await W(400); }

    // スコアシート: ブラウザの印刷は呼べないので、PDFにして共有シートへ
    await p.click('nav button:has-text("試合結果")'); await W(700);
    await p.locator('button:has-text("スコアシート")').first().click(); await W(700);
    ok('スコアシートを開いても、ブラウザの印刷のボタンは出さない', (await p.locator('.fullscreen-header').count()) === 1 && (await p.locator('button:has-text("印刷")').count()) === 0);
    await p.evaluate(() => { window.__native.calls.length = 0; });
    await p.click('.fullscreen-header button:has-text("PDF")');
    await p.waitForFunction(() => window.__native.calls.some((c) => c.key === 'Share.share'), null, { timeout: 15000 });
    const pdf = await p.evaluate(() => { const [k, f] = Object.entries(window.__native.load()).find(([n]) => /\.pdf$/.test(n)) || []; const c = window.__native.calls.find((x) => x.key === 'Share.share'); return { name: k, data: f?.data || '', shared: c.options.files?.[0] || '' }; });
    const pdfText = Buffer.from(pdf.data, 'base64').toString('latin1');
    ok('PDFを作って共有シートへ渡す', /scoresheet_.*\.pdf$/.test(pdf.name) && /\.pdf$/.test(pdf.shared), pdf.name);
    ok('PDFはA4・1枚で、中身(写し取った絵)がある', pdfText.startsWith('%PDF-1.4') && /\/Count 1 /.test(pdfText) && /MediaBox \[0 0 595\.28 841\.89\]/.test(pdfText) && pdfText.length > 40000 && pdfText.trimEnd().endsWith('%%EOF'), `${pdfText.length}バイト`);
    ok('作り終えたら、画面の外に組んだ紙面を片づける', (await p.locator('.ss-paper').count()) === 0);
    await p.locator('.fullscreen-header button').first().click(); await W(400); // 戻る
    ok('横あふれなし', !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));

    // AIへ送る前の許可
    let sent = 0;
    await p.route('**://generativelanguage.googleapis.com/**', (r) => { sent += 1; return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: [] }) }); });
    await p.click('button[aria-label="設定"]'); await W(500);
    if (!(await p.locator('details.adv-settings').evaluate((e) => e.open))) { await p.locator('details.adv-settings > summary').click(); await W(300); }
    await p.locator('.card:has(h2:has-text("AI")) input[type="password"]').first().fill('AIzaTESTKEY'); await W(400);
    await p.click('nav button:has-text("試合結果")'); await W(700);
    accept = false; asked.length = 0;
    await p.locator('button:has-text("新聞")').first().click(); await W(500);
    const make = p.locator('button.primary:has-text("新聞を作る"), button:has-text("記事を作り直す")').last();
    await make.click(); await W(900);
    ok('最初にAIを使うとき、何をどこへ送るかを示して聞く', asked.some((m) => m.includes('Google') && m.includes('選手名')), JSON.stringify(asked));
    ok('断ったら何も送らない(AIなしの記事になる)', sent === 0, String(sent));
    accept = true; asked.length = 0;
    await make.click(); await W(900);
    ok('許可したら送る', asked.length === 1 && sent > 0, `${asked.length} ${sent}`);
    asked.length = 0;
    await make.click(); await W(900);
    ok('2回目からは聞かない', asked.length === 0, JSON.stringify(asked));
    await ctx.close();
  }

  // ---- 画面の中の記憶が消えても、アプリ専用のファイルから戻る ----
  {
    const { ctx, p, W } = await open();
    p.on('dialog', (d) => d.accept());
    // ホームボタンを押した・画面を閉じたのと同じ知らせを送る(そのとき、待たずに控えを書く)
    const hide = async () => {
      await p.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.visibilityState;
      });
      await W(1200);
    };
    const files = () => p.evaluate(() => Object.fromEntries(Object.entries(window.__native.load()).filter(([k]) => k.startsWith('LIBRARY/aibase/')).map(([k, v]) => [k.slice('LIBRARY/aibase/'.length), v.data])));
    const team = () => p.evaluate(() => {
      const reg = JSON.parse(localStorage.getItem('bbscorer.profiles.v1') || 'null');
      const s = JSON.parse(localStorage.getItem(`bbscorer.v1.profile.${reg?.activeId}`) || 'null');
      return { id: reg?.activeId, name: s?.settings?.teamName, players: s?.players?.length, games: (s?.gameIndex || []).map((g) => g.id).sort() };
    });
    const bodies = () => p.evaluate(() => new Promise((res) => {
      const r = indexedDB.open('aibss');
      r.onsuccess = () => { const db = r.result; const q = db.transaction('games').objectStore('games').getAll(); q.onsuccess = () => { db.close(); res(q.result.filter((x) => !x.game._stub && (x.game.playLogs || []).length).map((x) => x.gameId).sort()); }; };
    }));
    const wipeDB = () => p.evaluate(() => new Promise((res) => { const r = indexedDB.deleteDatabase('aibss'); r.onsuccess = () => res(true); r.onblocked = () => res(false); r.onerror = () => res(false); }));

    await p.click('button[aria-label="設定"]'); await W(400);
    await p.locator('label:has-text("チーム名") + input').first().fill('ファイルで守る'); await W(200);
    await p.click('button:has-text("デモデータを投入")'); await W(700);
    await hide();
    const a = await team();
    const f = await files();
    ok('選手・設定・チームの一覧が、アプリ専用のファイルにも書かれる', JSON.parse(f['registry.json'] || '{}').activeId === a.id && JSON.parse(f[`${a.id}/team.json`] || '{}').players?.length === a.players && a.players > 0, Object.keys(f).join(' '));
    ok('試合も1試合ずつ書かれる', a.games.length > 0 && a.games.every((g) => JSON.parse(f[`${a.id}/games/${g}.json`] || '{}').playLogs?.length > 0), Object.keys(f).join(' '));
    const before = (await p.evaluate(() => window.__native.calls.filter((c) => c.key === 'Filesystem.writeFile').length));
    await hide();
    ok('変わっていなければ、書き直さない', (await p.evaluate(() => window.__native.calls.filter((c) => c.key === 'Filesystem.writeFile').length)) === before);

    // OSが、画面の中の記憶を全部消した
    await p.evaluate(() => localStorage.clear());
    ok('(準備)画面の中の記憶を全部消す', await wipeDB());
    await p.reload({ waitUntil: 'load' }); await W(2000);
    const c = await team();
    ok('チームと選手が、ファイルから戻る', c.id === a.id && c.name === 'ファイルで守る' && c.players === a.players, JSON.stringify(c));
    ok('試合も、中身ごと戻る', JSON.stringify(c.games) === JSON.stringify(a.games) && JSON.stringify(await bodies()) === JSON.stringify(a.games), JSON.stringify([c.games, await bodies()]));

    // 試合の置き場だけが消えた
    ok('(準備)試合の置き場だけを消す', await wipeDB());
    await p.reload({ waitUntil: 'load' }); await W(2000);
    ok('試合の中身だけが消えても、ファイルから戻る', JSON.stringify(await bodies()) === JSON.stringify(a.games), JSON.stringify(await bodies()));

    // 消した試合は、控えからも消える
    await p.click('button[aria-label="設定"]'); await W(400);
    await p.locator('button:has-text("デモデータを")').first().click(); await W(700);
    await hide();
    const g = await team(); const f2 = await files();
    ok('消した試合は、ファイルからも消える', g.games.length === 0 && !Object.keys(f2).some((k) => k.includes('/games/')) && f2[`${a.id}/index.json`] === '{}', `${JSON.stringify(g)} ${Object.keys(f2).join(' ')}`);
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
    await p.locator('.own-account > summary').click(); await W(200); // 自分のアカウントで入る人だけが使う。ふだんは畳んである
    await p.locator('button:has-text("記録係を招待")').first().click(); await W(500);
    const inv = await p.locator('input[aria-label="自分のアカウントで参加してもらう"]').inputValue();
    ok('招待リンクも公開しているWeb版の住所', inv.startsWith('https://aibss.vercel.app/?ct=INVITE-scorer'), inv);
    await p.locator('div:has(> input[aria-label="自分のアカウントで参加してもらう"]) button:has-text("共有")').click(); await W(400);
    const s2 = (await calls('Share.share')).at(-1);
    ok('招待も、そのままLINEなどへ渡せる', s2?.url === inv && /記録係|入力/.test(s2?.text || ''), JSON.stringify(s2));
    await ctx.close();
  }

  // ---- ログイン前: サインインリンクの代わりの案内と、届いた案内の貼り付け ----
  {
    const { ctx, p, W } = await open(() => { window.__AIBSS_TEST_AUTH__ = { user: null, teams: [], members: [], invite: async () => 'x' }; });
    await p.click('button[aria-label="設定"]'); await W(500);
    await p.click('button:has-text("チームで共有の設定を開く")'); await W(700);
    await p.locator('.forgot-help > summary').click(); await W(300);
    const f = await p.locator('.forgot-help').innerText();
    ok('サインインリンクのボタンは出さず、代わりの方法を案内する', !(await p.locator('.forgot-help button').count()) && f.includes('管理者'), f);
    await p.locator('.main button.paste-entry').last().click(); await W(300);
    const box = p.locator('.sheet textarea');
    const go = p.locator('.sheet-actions button.primary');
    await box.fill('https://example.com/'); await go.click(); await W(200);
    ok('参加のリンクでないものは、そう伝える', (await p.locator('.sheet').innerText()).includes('参加のリンクが見つかりません'));
    await box.fill('チームに参加してください!\nhttps://aibss.vercel.app/?ct=ABCDEFGH1234&lang=ja'); await go.click(); await W(500);
    ok('届いた文を貼ると、アプリの中で参加の画面が開く', (await p.locator('.invite-card').innerText().catch(() => '')).includes('参加'), await p.locator('.invite-card').innerText().catch(() => 'なし'));
    await ctx.close();
  }

  // ---- 読みもの(ガイド・プライバシーポリシー・サポート)を開いて、アプリへ戻る ----
  {
    const { ctx, p, W } = await open();
    // 時計とカメラの穴の分(上59)と、下の棒の分(34)。アプリの中の画面は、ここまで広がる
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, topMax: 59, bottom: 34, bottomMax: 34 } });
    ok('はじめての画面から、ガイドを開ける', (await p.locator('.main a:has-text("使い方ガイド")').getAttribute('href').catch(() => '')) === './guide.html');
    const gear = 'button.header-gear:not(.outdoor-toggle)';
    const wrong = [];
    for (const [lang, names] of [
      ['ja', { 使い方ガイド: 'guide.html', プライバシーポリシー: 'privacy.html', サポート: 'support.html' }],
      ['en', { 'User guide': 'guide-en.html', 'Privacy Policy': 'privacy.html#en', Support: 'support.html#en' }],
    ]) {
      await p.locator(gear).click(); await W(400);
      await p.locator(`.toggle-row button:has-text("${lang === 'ja' ? '日本語' : 'English'}")`).first().click(); await W(200);
      for (const [name, file] of Object.entries(names)) {
        await p.locator(gear).click(); await W(400); // 戻ってくると、ホームから始まる
        await p.locator(`.main .link-list a:has-text("${name}")`).click();
        await p.waitForLoadState('load'); await W(200);
        const at = await p.evaluate(() => {
          const r = document.querySelector('.topbar a').getBoundingClientRect();
          const h = location.hash ? document.querySelector(location.hash).getBoundingClientRect().top : null;
          return { url: location.pathname + location.hash, top: r.top, h: r.height, head: h, wide: document.documentElement.scrollWidth > innerWidth + 1, front: document.elementFromPoint(r.left + 20, r.top + r.height / 2)?.closest('.topbar') != null };
        });
        const good = at.url === `/${file}` && at.top >= 59 && at.h >= 44 && at.front && !at.wide && (at.head == null || (at.head >= 59 + 44 && at.head < 250));
        await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await W(100);
        const end = await p.evaluate(() => document.querySelector('.topbar a').getBoundingClientRect().top);
        if (!good || end < 59 || end > 100) wrong.push(JSON.stringify({ name, ...at, end }));
        await p.click('.topbar a'); await p.waitForLoadState('load'); await W(700);
        if (!(await p.locator(gear).count())) wrong.push(`${name}: アプリに戻らない ${p.url()}`);
      }
    }
    ok('6ページとも、開いた所でも、いちばん下まで読んだ所でも「アプリへ」が見えて、押すと戻る', wrong.length === 0, wrong.join('\n'));
    await ctx.close();
  }
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); server.kill();
}
console.log(fail === 0 ? '\n✓ native app PASS' : `\n✗ native app FAIL (${fail})`);
process.exit(fail ? 1 : 0);
