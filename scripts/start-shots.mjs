// 「はじめかた」(public/start.html)に載せる写真を、アプリの実画面から作り直す。
//   npm run build && node scripts/start-shots.mjs
// できる場所: public/start-*.webp
//
// リンクで参加 → 練習 → 試合の日 → 試合中 → 見る人、の順に、本当に1回ずつ動かして撮る。
// クラウドは tests/helpers/cloud.mjs のまね(本物にはつながない)。チームも人も架空。
// 画面の文言や並びを変えたら、これを実行し直すだけで写真も新しくなる。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCloud } from '../tests/helpers/cloud.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.OUT || path.join(root, 'public');
const free = () => new Promise((res) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)); }); });
const PORT = await free();
const URL_ = `http://localhost:${PORT}/`;
const cloud = await startCloud(await free());

// 登録の済んだチーム
const T = 'team-1';
const TEAM = '港ベアーズ';
const NAMES = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤'];
cloud.db.users.push({ id: 'u-lead', email: 'lead@example.com', password: 'leadpass1' }, { id: 'u-score', email: 'score-abc@aibss.vercel.app', password: 'pw123456' });
cloud.db.teams.push({ id: T, name: TEAM, edition: '草野球', owner_uid: 'u-lead' });
cloud.db.team_members.push({ team_id: T, uid: 'u-lead', role: 'owner', name: '代表', email: 'lead@example.com' }, { team_id: T, uid: 'u-score', role: 'scorer', name: '記録係', email: 'score-abc@aibss.vercel.app' });
NAMES.forEach((name, i) => cloud.db.team_players.push({ team_id: T, id: `p${i}`, updated_at: Date.now(), data: { id: `p${i}`, name, number: String(i + 1), createdAt: i } }));
cloud.db.live_shares.push({ token: 'LIVE1', team_id: T });
const KEY = Buffer.from(JSON.stringify([1, T, TEAM, 'score-abc', 'pw123456'])).toString('base64url');

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-server.pid); } catch { /* もう終わっている */ } cloud.stop(); };
let bad = 0;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 200)); }
  const browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : { channel: 'chrome' });
  const phone = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', hasTouch: true });
    await ctx.addInitScript((c) => localStorage.setItem('bbscorer.officialConfig', c), cloud.config);
    const p = await ctx.newPage(); p.setDefaultTimeout(8000);
    p.on('dialog', (d) => d.accept());
    p.on('pageerror', (e) => { bad += 1; console.log('✗', e.message); });
    return p;
  };

  // 画面の一部を撮って、軽い形(webp)にする。marks は、番号の札を置く所
  const png = await browser.newPage(); // 形を変えるための、何も出さないページ
  const shoot = async (p, name, { from, to = from, below = to, pad = 10, marks = [] }) => {
    const box = await p.evaluate(({ from, to: below, pad, marks }) => {
      window.scrollTo(0, 0);
      document.querySelectorAll('nav.tabbar, header:not(.watch-header), .cheer-dock, .cheer-bar').forEach((el) => { el.style.visibility = 'hidden'; }); // 動かない帯が写真に重ならないように
      // '=文字' は、その文字のボタン
      const at = (q) => {
        const el = q.startsWith('=') ? [...document.querySelectorAll('button')].find((b) => b.textContent.includes(q.slice(1))) : document.querySelector(q);
        if (!el) throw new Error(`写す所がありません: ${q}`);
        return el.getBoundingClientRect();
      };
      const to = below;
      marks.forEach((q, i) => {
        const r = at(q);
        const m = document.createElement('b');
        m.className = 'shot-mark'; m.textContent = i + 1;
        m.style.cssText = `position:absolute;left:${r.left - 9}px;top:${r.top + scrollY - 11}px;width:26px;height:26px;border-radius:50%;background:#ffd24a;color:#15110a;font:800 16px/26px sans-serif;text-align:center;box-shadow:0 0 0 3px #0d1117;z-index:9999`;
        document.body.append(m);
      });
      const a = at(from); const b = at(to);
      return { x: Math.max(0, a.left - pad), y: a.top - pad + scrollY, width: Math.min(390, a.width + pad * 2), height: b.bottom - a.top + pad * 2 };
    }, { from, to: below, pad, marks });
    const buf = await p.screenshot({ clip: box, fullPage: true });
    await p.evaluate(() => { document.querySelectorAll('.shot-mark').forEach((m) => m.remove()); document.querySelectorAll('nav.tabbar, header, .cheer-dock, .cheer-bar').forEach((el) => { el.style.visibility = ''; }); });
    const webp = await png.evaluate(async (src) => {
      const img = new Image(); img.src = src; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      c.getContext('2d').drawImage(img, 0, 0);
      return [c.toDataURL('image/webp', 0.82), img.width, img.height];
    }, `data:image/png;base64,${buf.toString('base64')}`);
    const file = path.join(out, `start-${name}.webp`);
    fs.writeFileSync(file, Buffer.from(webp[0].split(',')[1], 'base64'));
    console.log(`start-${name}.webp  ${webp[1]}×${webp[2]}  ${Math.round(fs.statSync(file).size / 1024)}KB`);
  };
  // 打席を1つ付ける。打球のあるものは、落ちた所も押す
  const play = async (p, label, dir) => {
    await p.locator(`.rp-card button:has-text("${label}")`).first().click(); await p.waitForTimeout(250);
    if (!dir) return;
    const ok = p.locator('button:has-text("わかりました")'); if (await ok.count()) await ok.click(); // はじめての人への説明
    await p.locator('.sheet').getByText(dir, { exact: true }).first().click({ force: true });
    await p.locator('.sheet-actions button:has-text("確定")').click(); await p.waitForTimeout(500);
  };

  // 1. リンクを押して、名前を入れる
  const p = await phone();
  await p.goto(`${URL_}#join=${KEY}`, { waitUntil: 'load' });
  await p.locator('.invite-card input').fill('山田');
  await p.locator('.invite-card input').evaluate((el) => el.blur());
  await shoot(p, 'join', { from: '.invite-card', pad: 0 });
  await p.locator('.invite-card button.primary').click();

  // 2. 家で練習する
  await p.locator('.practice-btn').click();
  await p.locator('.practice-band').waitFor();
  await shoot(p, 'practice', { from: '.practice-band', to: '.rp-card' });
  await p.locator('.practice-band button').click();
  await p.locator('.sheet button.primary').click(); await p.waitForTimeout(900);

  // 3. 試合の日: 打順どおりに、名前を押す
  await p.locator('button:has-text("新しい試合を開始")').click();
  await p.locator('.mode-opt').first().click();
  await p.locator('input[placeholder="対戦相手名"]').fill('若葉クラブ');
  await p.locator('button:has-text("試合開始")').last().click();
  await p.locator('.sheet-actions button.primary').click();
  await p.locator('button.set-order').click();
  const row = (name) => p.locator('.main .card button, .main .card .row').filter({ hasText: name }).first();
  const ORDER = ['鈴木', '佐藤', '田中', '渡辺', '高橋', '伊藤', '山本', '中村', '小林'];
  for (const name of ORDER.slice(0, 3)) await row(name).click();
  await shoot(p, 'order', { from: '.select-row', to: '=渡辺' });
  for (const name of ORDER.slice(3)) await row(name).click();
  await p.locator('button:has-text("次へ")').first().click();
  await p.locator('button:has-text("次へ")').first().click();
  await p.locator('button:has-text("このオーダーで確定")').click();
  await p.locator('button:has-text("この打順で記録を始める")').click();

  // 試合中に使うボタン
  await play(p, '三振'); await play(p, 'ヒット', '中堅'); await play(p, 'ツーベース', '左翼'); await play(p, '四球');
  await shoot(p, 'score', { from: '.sit-card', to: '.rp-card', marks: ['.rp-card', '=取り消す', '=不明', '.sit-changebtn'], below: '=不明' });

  // 見る人(点が入ったところまで届いてから、開く)
  await play(p, 'ツーベース', '左翼');
  for (let i = 0; i < 80 && !(cloud.db.team_games[0]?.data.myScore > 0); i++) await p.waitForTimeout(100);
  const v = await phone();
  await v.goto(`${URL_}?live=LIVE1`, { waitUntil: 'load' }); await v.waitForTimeout(1800);
  await shoot(v, 'watch', { from: '.watch-header', to: '.watch-view .cb-card' });
  await browser.close();
} catch (e) { bad += 1; console.log('✗', e.message); } finally { stop(); }
process.exit(bad ? 1 : 0);
