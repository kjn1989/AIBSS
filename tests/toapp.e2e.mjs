// Web版で始めたチームが、あとから iPhone のアプリ版へ替えるところを、最初から最後まで通す。
// クラウドは tests/helpers/cloud.mjs、アプリの中は tests/helpers/native.mjs のまね。
// 守りたいこと:
//  - 名簿に名前しかないチームでも、打順を名前で決めて、そのまま記録を始められる(迷う札や、古い知らせを出さない)
//  - アプリ版では、前に届いた「記録係の方へ」の文を貼るだけで、選手も途中の試合も出てくる
//  - アプリ版で記録を引き継ぐと、Web版の端末は見るだけになる。Web版と混ざって使っても食い違わない
//  - 見る人のリンクは、アプリ版で記録しても同じまま動く
//  - 代表の人は、アプリ版に自分のメールアドレスとパスワードで入れば、同じチームにつながる
//  - アプリの中で「はじめかた」を開いたときは、もう要らない2つの欄を出さない
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCloud } from './helpers/cloud.mjs';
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
const PORT = 4240;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 500)); }
const cloud = await startCloud(5240);

// 登録の済んだチーム。名簿は、名前と背番号だけ(ポジションは入っていない)
const T = 'team-1';
const NAMES = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤'];
cloud.db.users.push({ id: 'u-lead', email: 'lead@example.com', password: 'leadpass1' }, { id: 'u-score', email: 'score-abc@aibss.vercel.app', password: 'pw123456' });
cloud.db.teams.push({ id: T, name: '港ベアーズ', edition: '草野球', owner_uid: 'u-lead' });
cloud.db.team_members.push({ team_id: T, uid: 'u-lead', role: 'owner', name: '代表', email: 'lead@example.com' }, { team_id: T, uid: 'u-score', role: 'scorer', name: '記録係', email: 'score-abc@aibss.vercel.app' });
NAMES.forEach((name, i) => cloud.db.team_players.push({ team_id: T, id: `p${i}`, updated_at: Date.now(), data: { id: `p${i}`, name, number: String(i + 1), createdAt: i } }));
cloud.db.live_shares.push({ token: 'LIVE1', team_id: T });

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + (typeof d === 'string' ? d : JSON.stringify(d))}`); if (!c) fail++; };
const b = await chromium.launch({ executablePath: resolveChromium() });
async function phone(native = false) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', hasTouch: true });
  if (native) await ctx.addInitScript(nativeInit);
  await ctx.addInitScript((c) => localStorage.setItem('bbscorer.officialConfig', c), cloud.config);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  p.on('dialog', (d) => d.accept());
  return p;
}
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } };
const main = (p) => p.locator('.main').innerText();
const team = (p) => p.evaluate(() => {
  const r = JSON.parse(localStorage.getItem('bbscorer.profiles.v1'));
  const s = JSON.parse(localStorage.getItem(`bbscorer.v1.profile.${r.activeId}`)) || { players: [], settings: {} };
  return { players: s.players.length, name: s.settings.teamName, role: s.settings.officialRole, id: s.settings.officialTeamId, teams: r.profiles.length };
});
const saved = () => cloud.db.team_games[0]?.data;
const play = async (p, label, dir) => {
  await p.locator(`.rp-card button:has-text("${label}")`).first().click(); await p.waitForTimeout(250);
  if (!dir) return;
  const got = p.locator('button:has-text("わかりました")'); if (await got.count()) await got.click();
  await p.locator('.sheet').getByText(dir, { exact: true }).first().click({ force: true });
  await p.locator('.sheet-actions button:has-text("確定")').click(); await p.waitForTimeout(400);
};

try {
  // 代表の人が作った文(本物の部品で作る)
  const { buildTeamKit } = await import('../src/lib/teamKit.js');
  const { joinUrl } = await import('../src/lib/joinKey.js');
  const text = buildTeamKit({ team: '港ベアーズ', joinUrl: joinUrl({ teamId: T, team: '港ベアーズ', email: 'score-abc@aibss.vercel.app', password: 'pw123456' }), watchUrl: 'https://aibss.vercel.app/?live=LIVE1', lang: 'ja' }).scorer;
  const paste = async (p, name) => {
    await p.goto(URL_, { waitUntil: 'load' });
    await p.locator('button.paste-entry').click();
    await p.locator('.sheet textarea').fill(text); await p.locator('.sheet-actions button.primary').click();
    await p.locator('.invite-card input').fill(name); await p.locator('.invite-card button.primary').click();
    await until(async () => (await team(p)).players === 10);
  };

  // ---- Web版: 参加して、はじめての試合を付ける ----
  const web = await phone();
  await paste(web, '山田');
  await web.locator('button:has-text("新しい試合を開始")').click();
  await web.locator('.mode-opt').first().click();
  await web.locator('input[placeholder="対戦相手名"]').fill('若葉クラブ');
  await web.locator('button:has-text("試合開始")').last().click();
  await web.locator('.sheet-actions button.primary').click();
  const set = web.locator('button.set-order');
  await set.waitFor();
  ok('前の打順がなければ、「打順を決める」がいちばん目立つ', await set.evaluate((el) => el.classList.contains('primary')) && await web.locator('.main button.primary').count() === 1, await main(web));
  ok('まだ何もしていないのに、取り消しのボタンを出さない', !/取消/.test(await main(web)), await main(web));
  await set.click();
  for (const name of NAMES.slice(0, 9)) await web.locator('.select-row').filter({ hasText: name }).first().click();
  for (let i = 0; i < 2; i++) await web.locator('button:has-text("次へ")').first().click();
  await web.locator('button:has-text("このオーダーで確定")').click();
  await web.locator('button:has-text("この打順で記録を始める")').click();
  await web.locator('.rp-card').waitFor();
  ok('打順を決めたあと、1回押すだけで記録の画面へ進む', (await main(web)).includes('佐藤'), await main(web));
  await play(web, '三振');
  ok('押すと、だれの何を記録したかと「取り消す」が出る', /記録しました: 佐藤/.test(await main(web)), await main(web));
  await play(web, 'ヒット', '中堅');
  ok('つぎを記録したら、前の知らせは残らない(取り消す先がずれない)', !/記録しました: 佐藤/.test(await main(web)), await main(web));
  await play(web, 'ホームラン', '左翼');
  await until(() => saved()?.myScore === 2);
  ok('クラウドに届く', saved()?.myScore === 2 && saved()?.opponent === '若葉クラブ', saved()?.myScore);

  // ---- アプリ版: 前に届いた文を貼るだけ ----
  const app = await phone(true);
  await paste(app, '山田');
  const t = await team(app);
  ok('アプリ版: 同じ文で、選手・チーム名がそろい、記録係になる', t.players === 10 && t.name === '港ベアーズ' && t.role === 'scorer' && t.teams === 1 && t.id === T, t);
  ok('アプリ版: ホーム画面に置く手順は出さない', await app.locator('.home-screen-card').count() === 0);
  await until(async () => (await main(app)).includes('若葉クラブ'));
  ok('アプリ版: 途中の試合が出てくる', (await main(app)).includes('若葉クラブ'), await main(app));
  await app.locator('nav.tabbar button').nth(1).click();
  ok('アプリ版: 「スコア入力」のいちばん上に、途中の試合と、だれが記録しているかが出る', /^試合中[\s\S]*山田 が記録しています/.test((await main(app)).trim()), (await main(app)).slice(0, 200));
  await app.locator('button:has-text("見る・引き継ぐ")').click();
  const take = app.locator('button:has-text("記録を引き継ぐ")').first();
  await take.click();
  await app.locator('.baton-take button.primary').click();
  await app.locator('.rp-card').waitFor();
  await play(app, '四球');
  await until(() => saved()?.logs?.length >= 4 || saved()?.log?.length >= 4);
  ok('アプリ版で続きを付けられる。点はそのまま', saved()?.myScore === 2, saved()?.myScore);
  await until(async () => await web.locator('.rp-card').count() === 0);
  ok('Web版の端末は、見るだけになる', await web.locator('.rp-card').count() === 0 && (await main(web)).includes('山田'), await main(web));
  await play(app, 'ツーベース', '左翼');
  await until(async () => (await main(web)).includes('田中') || (await main(web)).includes('伊藤'));

  const watch = await phone();
  await watch.goto(`${URL_}?live=LIVE1`, { waitUntil: 'load' });
  await watch.locator('.watch-view .cb-card').waitFor();
  ok('見る人のリンクは、同じまま動く', (await watch.locator('body').innerText()).includes('港ベアーズ vs 若葉クラブ'), (await watch.locator('body').innerText()).slice(0, 200));

  // ---- 代表の人のアプリ版: 自分のログインで入る ----
  const lead = await phone(true);
  await lead.goto(URL_, { waitUntil: 'load' });
  await lead.click('button[aria-label="設定"]'); await lead.click('button:has-text("チームで共有の設定を開く")');
  await lead.fill('input[name="email"]', 'lead@example.com'); await lead.fill('input[name="password"]', 'leadpass1');
  await lead.locator('button:has-text("ログイン")').last().click();
  await lead.locator('button:has-text("接続")').last().click();
  await until(async () => { try { return (await team(lead)).players === 10; } catch { return false; } });
  const tl = await team(lead);
  ok('代表の人: 自分のログインで、同じチームに管理者として入れる', tl.players === 10 && tl.role === 'owner' && tl.id === T, tl);
  await lead.locator('nav.tabbar button').nth(0).click();
  await until(async () => (await main(lead)).includes('若葉クラブ'));
  ok('代表の人: 試合も出てくる', (await main(lead)).includes('若葉クラブ'), await main(lead));

  // ---- 「はじめかた」 ----
  await lead.goto(`${URL_}start.html`); await watch.goto(`${URL_}start.html`);
  const shown = (p) => p.evaluate(() => ['iphone', 'app', 'score', 'watch'].map((id) => document.getElementById(id).checkVisibility()));
  ok('アプリの中では、「ホーム画面に置く」と「アプリ版が出たら」を出さない', JSON.stringify(await shown(lead)) === '[false,false,true,true]', await shown(lead));
  ok('ブラウザでは、全部出る', JSON.stringify(await shown(watch)) === '[true,true,true,true]', await shown(watch));
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); cloud.stop(); server.kill();
}
console.log(fail === 0 ? '\n✓ to app PASS' : `\n✗ to app FAIL (${fail})`);
process.exit(fail ? 1 : 0);
