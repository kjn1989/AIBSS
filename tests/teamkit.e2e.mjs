// チームを作って、記録係に参加してもらうまでを、最初から最後まで通す(クラウドは tests/helpers/cloud.mjs のまね)。
// 守りたいこと:
//  - 代表の人: チーム名を決めて登録 → 名簿を貼る → ボタン1つで「全員に送る文」と「記録係の人だけに送る文」ができる
//  - 記録係の人: リンクを押して名前を入れるだけ。メールアドレスもパスワードも打たない。空の「マイチーム」も残らない
//  - 全員に送る文に、書き込める鍵が混ざらない
//  - 作り直すと、前のリンクは使えなくなる。1人がログアウトしても、ほかの人は使い続けられる
//  - 代表の人がチーム名を直すと、みんなの画面にも届き、開き直しても元に戻らない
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
const PORT = 4234;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 500)); }
const cloud = await startCloud(5234);

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + (typeof d === 'string' ? d : JSON.stringify(d))}`); if (!c) fail++; };
const b = await chromium.launch({ executablePath: resolveChromium() });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
const ROSTER = '1 佐藤\n4 鈴木\n6 高橋\n3 田中\n5 伊藤\n7 渡辺\n9 山本\n2 中村\n18 小林\n11 加藤';

// 1台のスマホ。dialogs に、出た確認の文がたまる
async function phone({ ua, init } = {}) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', hasTouch: true, ...(ua ? { userAgent: ua } : {}) });
  await ctx.addInitScript((c) => localStorage.setItem('bbscorer.officialConfig', c), cloud.config);
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  const dialogs = [];
  p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  return { ctx, p, dialogs, W: (ms) => p.waitForTimeout(ms), 
    // リンクの違いが # の後ろだけだと、ページが読み直されない。別の画面を1回はさんで、リンクを押したのと同じにする
    open: async (url = URL_) => { await p.goto(`${URL_}favicon.svg`); await p.goto(url, { waitUntil: 'load' }); await p.waitForSelector('nav.tabbar'); } };
}
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } };
const team = (p) => p.evaluate(() => {
  const r = JSON.parse(localStorage.getItem('bbscorer.profiles.v1'));
  const s = JSON.parse(localStorage.getItem(`bbscorer.v1.profile.${r.activeId}`)) || { players: [], settings: {} }; // 参加した直後は、まだ保存されていない
  return { players: s.players.length, name: s.settings.teamName, edition: s.settings.edition, role: s.settings.officialRole, teams: r.profiles.length, id: s.settings.officialTeamId };
});
const share = async (p) => { await p.click('button[aria-label="設定"]'); await p.click('button:has-text("チームで共有の設定を開く")'); };
const linkIn = (text, key) => new RegExp(`https?://\\S*${key}\\S+`).exec(text)?.[0] || '';
// 渡す文のリンクは公開している住所か、いま開いている住所。どちらでもこのサーバーで開く
const local = (url) => URL_ + url.replace(/^https?:\/\/[^/]+\//, '');

try {
  // ---- 代表の人: 登録 → 名簿 → 送る文 ----
  const A = await phone();
  await A.open();
  await share(A.p);
  const help = A.p.locator('details.new-team-help');
  ok('ログイン前に「新しいチームの代表の方へ」が出る', await help.count() === 1);
  await help.locator('summary').click();
  const ht = await help.innerText();
  ok('代表がすることと、メンバーはリンクを押すだけ、が書いてある', ht.includes('新しくアカウントを作る') && ht.includes('このチームをクラウドに登録') && ht.includes('リンクを押すだけ'), ht);
  await A.p.click('button:has-text("初めての方: 新しくアカウントを作る")');
  await A.p.fill('input[name="email"]', 'lead@example.com'); await A.p.fill('input[name="password"]', 'leadpass1'); await A.p.fill('input[name="password2"]', 'leadpass1');
  await A.p.locator('button:has-text("アカウントを作る")').last().click();
  const name = A.p.locator('input[name="register-team-name"]');
  await name.waitFor();
  const reg = A.p.locator('button:has-text("このチームをクラウドに登録")');
  ok('チーム名が決まるまで、登録できない(「マイチーム」のまま登録しない)', await name.inputValue() === '' && await reg.isDisabled());
  await name.fill('下町タイガース');
  await A.p.locator('.register-block .editions button, .editions button').filter({ hasText: '少年野球' }).last().click();
  await reg.click();
  await until(() => cloud.db.teams.length);
  ok('クラウドに、決めた名前と種類で入る', cloud.db.teams[0]?.name === '下町タイガース' && cloud.db.teams[0]?.edition === '少年野球', cloud.db.teams[0]);

  const list = A.p.locator('.setup-list');
  await list.waitFor();
  ok('準備は3つだけ。登録には ✓ が付いている', await list.locator('.setup-step').count() === 3 && await list.locator('.setup-step.done').count() === 1, await list.innerText());
  await A.p.locator('nav.tabbar button').nth(0).click();
  ok('ホームにも、残りの準備が出る', await A.p.locator('.main .setup-list').count() === 1);
  await A.p.locator('.setup-list button:has-text("名簿を貼り付け")').click();
  await A.p.fill('.paste-area', ROSTER);
  await A.p.click('.sheet-actions button.primary');
  await until(async () => (await list.innerText()).includes('選手 10人を登録済み'));
  ok('選手を入れると ✓', (await list.innerText()).includes('選手 10人を登録済み'), await list.innerText());

  await list.locator('button:has-text("文を作る")').click();
  const sheet = A.p.locator('.sheet').last();
  await sheet.locator('button.primary:has-text("文を作る")').click();
  await sheet.locator('.kit-block.scorer textarea').waitFor();
  const allText = await sheet.locator('.kit-block.all textarea').inputValue();
  const scText = await sheet.locator('.kit-block.scorer textarea').inputValue();
  ok('全員に送る文: 見るリンクだけ。書き込める鍵が入らない', allText.includes('?live=') && !/#join=|\?ct=/.test(allText), allText);
  ok('記録係に送る文: 押して名前を入れるだけ。メールアドレスもパスワードも書いていない', /#join=/.test(scText) && !/@|パスワード|14日/.test(scText.replace(/https?:\S+/g, '')), scText);
  ok('記録係に送る文: LINEからは Safari / Chrome で開く', linkIn(scText, '#join=').includes('openExternalBrowser=1'));
  ok('記録係に送る文: 貼り付けるボタンの名前が、アプリと同じ', scText.includes('チームの案内が届いた方はこちら'));
  const members = () => cloud.db.team_members.map((m) => m.role).sort().join();
  ok('みんなで使う記録係が、管理者とは別に1つできる', members() === 'owner,scorer' && cloud.db.users.length === 2, members());
  await sheet.locator('.kit-block.all button:has-text("文をコピー")').click().catch(() => {});
  await A.W(200);
  await sheet.locator('.sheet-actions button:has-text("閉じる")').click();
  await until(async () => (await A.p.locator('.main .setup-list').count()) === 0);
  ok('全部済むと、準備の一覧は消える', await A.p.locator('.main .setup-list').count() === 0);
  ok('代表の人のログインは、作ったあともそのまま', (await team(A.p)).role === 'owner');
  // もう一度開くと、同じ文が出る(作り直さない)
  await share(A.p);
  await A.p.locator('button.kit-open').click();
  await sheet.locator('.kit-block.scorer textarea').waitFor();
  ok('あとで開いても、同じリンクのまま', linkIn(await sheet.locator('.kit-block.scorer textarea').inputValue(), '#join=') === linkIn(scText, '#join='));
  await sheet.locator('.sheet-actions button:has-text("閉じる")').click();
  ok('メンバーの一覧に、合言葉のようなメールアドレスを出さない', !(await A.p.locator('.main').innerText()).includes('score-'));

  // ---- 記録係の人: リンクを押して、名前だけ ----
  const link = local(linkIn(scText, '#join='));
  const B = await phone({ ua: IPHONE });
  await B.open(link);
  const card = B.p.locator('.invite-card');
  await card.waitFor();
  ok('どのチームに参加するかが出る', (await card.innerText()).includes('下町タイガース'), await card.innerText());
  ok('入れるのは名前だけ', await card.locator('input').count() === 1);
  ok('住所の欄に、鍵を残さない', !B.p.url().includes('join='), B.p.url());
  await card.locator('button.primary').click();
  ok('名前が空なら、そう言う', (await card.innerText()).includes('名前を入れてください'), await card.innerText());
  await card.locator('input').fill('山田'); await card.locator('button.primary').click();
  await until(async () => (await team(B.p)).players === 10);
  const tb = await team(B.p);
  ok('選手・チーム名・種類がそろい、記録係になる。空のチームは残らない', tb.players === 10 && tb.name === '下町タイガース' && tb.edition === '少年野球' && tb.role === 'scorer' && tb.teams === 1, tb);
  ok('iPhone のブラウザには、ホーム画面に置く手順が出る', await B.p.locator('.home-screen-card').count() === 1);
  ok('入力の練習がすぐ始められる', await B.p.locator('.practice-btn').count() === 1);
  await B.p.reload(); await B.p.waitForSelector('nav.tabbar'); await B.W(700);
  ok('開き直しても、参加の画面は出ず、チームのまま', await card.count() === 0 && (await team(B.p)).id === tb.id);
  await share(B.p);
  const nameField = B.p.locator('label:has-text("チーム名") + input').first();
  ok('記録係の人は、チーム名を変えられない', await nameField.evaluate((el) => el.readOnly) && (await B.p.locator('.main').innerText()).includes('チーム名は、チームの管理者が決めています'));
  await B.open(link);
  await card.waitFor();
  ok('もう一度リンクを押しても、参加し直しにならない', (await card.innerText()).includes('もう参加しています'), await card.innerText());

  // ---- ホーム画面に置いた版・アプリ版: 届いた文をまるごと貼り付ける ----
  const C = await phone({ ua: IPHONE });
  await C.open();
  await C.p.locator('button.paste-entry').click();
  const box = C.p.locator('.sheet textarea');
  await box.fill('こんにちは'); await C.p.locator('.sheet-actions button.primary').click();
  ok('違う文を貼ると、どうすればよいかを言う', (await C.p.locator('.sheet').innerText()).includes('参加のリンクが見つかりません'), await C.p.locator('.sheet').innerText());
  await box.fill(scText.replace(/#join=(\S{40})\S+/, '#join=$1')); await C.p.locator('.sheet-actions button.primary').click();
  ok('途中で切れたリンクも、そう言う', (await C.p.locator('.sheet').innerText()).includes('途中で切れている'), await C.p.locator('.sheet').innerText());
  await box.fill(scText); await C.p.locator('.sheet-actions button.primary').click();
  await C.p.locator('.invite-card input').fill('川口'); await C.p.locator('.invite-card button.primary').click();
  await until(async () => (await team(C.p)).players === 10);
  ok('文をまるごと貼っても、同じように参加できる', (await team(C.p)).id === tb.id && (await team(C.p)).teams === 1, await team(C.p));

  // ---- 1人のログアウトが、ほかの人に影響しない ----
  const before = cloud.sessions.length;
  await share(C.p);
  await C.p.locator('button:has-text("ログアウト")').first().click();
  await until(() => cloud.log.some((l) => l.includes('/logout')));
  await C.W(300);
  ok('1人がログアウトしても、ほかの人のログインは残る', cloud.sessions.length === before - 1, `${before} → ${cloud.sessions.length}`);

  // ---- 見る人の文を、アプリに貼ってしまったとき ----
  const D = await phone();
  await D.open();
  await D.p.locator('button.paste-entry').click();
  await D.p.locator('.sheet textarea').fill(allText); await D.p.locator('.sheet-actions button.primary').click();
  await D.p.waitForSelector('.watch-view, .watch-header');
  await D.p.locator('button:has-text("← 戻る")').click();
  await D.p.waitForSelector('nav.tabbar');
  ok('見る人の文を貼ると観戦の画面が開き、アプリへ戻れる', !D.p.url().includes('live='), D.p.url());

  // ---- 自分の記録がある人が参加しても、混ざらない ----
  await D.p.click('button[aria-label="設定"]');
  await D.p.locator('button:has-text("名簿を貼り付け")').first().click();
  await D.p.fill('.paste-area', '1 青木\n2 井上'); await D.p.click('.sheet-actions button.primary'); await D.W(400);
  await D.open(link);
  await D.p.locator('.invite-card input').fill('青木'); await D.p.locator('.invite-card button.primary').click();
  await until(async () => { try { return (await team(D.p)).players === 10; } catch { return false; } });
  ok('自分のチームは残し、参加したチームは別に開く', (await team(D.p)).teams === 2 && (await team(D.p)).name === '下町タイガース', await team(D.p));

  // ---- LINE の中の画面で開いたとき ----
  const E = await phone({ ua: `${IPHONE} Line/15.12.1` });
  await E.open(link);
  await E.p.locator('.invite-card').waitFor();
  ok('LINEの中の画面では、Safari / Chrome で開く道を出す', (await E.p.locator('.invite-card a').getAttribute('href').catch(() => '') || '').includes('openExternalBrowser=1'), await E.p.locator('.invite-card').innerText());
  await E.ctx.close();

  // ---- チーム名を直す ----
  await A.p.locator('label:has-text("チーム名") + input').first().fill('下町ベアーズ');
  await until(() => cloud.db.teams[0].name === '下町ベアーズ');
  ok('代表の人が直したチーム名は、クラウドに届く', cloud.db.teams[0].name === '下町ベアーズ', cloud.db.teams[0]);
  await A.p.reload(); await A.p.waitForSelector('nav.tabbar'); await A.W(900);
  ok('開き直しても、元の名前に戻らない', (await team(A.p)).name === '下町ベアーズ', await team(A.p));
  await B.open(); await until(async () => (await team(B.p)).name === '下町ベアーズ');
  ok('記録係の人の画面にも、新しい名前が届く', (await team(B.p)).name === '下町ベアーズ', await team(B.p));

  // ---- 記録係のリンクを作り直す ----
  await share(A.p);
  await A.p.locator('button.kit-open').click();
  await sheet.locator('.kit-block.scorer textarea').waitFor();
  await sheet.locator('.kit-more > summary').click();
  await sheet.locator('button:has-text("のリンクを作り直す")').click();
  await until(async () => linkIn(await sheet.locator('.kit-block.scorer textarea').inputValue(), '#join=') !== linkIn(scText, '#join='));
  const newText = await sheet.locator('.kit-block.scorer textarea').inputValue();
  ok('作り直す前に、何が起きるかを確認する', A.dialogs.some((x) => x.includes('前のリンクで参加した人は')), A.dialogs.at(-1));
  ok('作り直しても、記録係は1つのまま', members() === 'owner,scorer', members());
  const F = await phone();
  await F.open(link);
  await F.p.locator('.invite-card input').fill('外の人'); await F.p.locator('.invite-card button.primary').click();
  await until(async () => (await F.p.locator('.invite-card').innerText()).includes('もう使えません'));
  ok('前のリンクは使えなくなり、だれに聞けばよいかを言う', (await F.p.locator('.invite-card').innerText()).includes('チームの代表の人に'), await F.p.locator('.invite-card').innerText());
  await F.open(local(linkIn(newText, '#join=')));
  await F.p.locator('.invite-card input').fill('高田'); await F.p.locator('.invite-card button.primary').click();
  await until(async () => (await team(F.p)).players === 10);
  ok('新しいリンクでは参加できる', (await team(F.p)).name === '下町ベアーズ', await team(F.p));

  // 代表の人自身のログインは、渡す文に使えない
  await sheet.locator('.kit-more input[type="email"]').fill('lead@example.com'); await sheet.locator('.kit-more input[type="text"]').fill('leadpass1');
  await sheet.locator('.kit-more button:has-text("もうあるログインを使う")').click(); await A.W(600);
  ok('代表の人のログインは、渡す文に使わせない', (await sheet.innerText()).includes('管理者のログインは渡せません') && !(await sheet.locator('.kit-block.scorer textarea').inputValue()).includes('leadpass'), (await sheet.innerText()).slice(-300));
  // 自分で決めたログイン。パスワードは残さない
  await sheet.locator('.kit-more input[type="email"]').fill('team@example.com'); await sheet.locator('.kit-more input[type="text"]').fill('tigers2026');
  await sheet.locator('.kit-more button:has-text("新しく作る")').click();
  await until(() => cloud.db.users.some((u) => u.email === 'team@example.com'));
  await A.W(600);
  const stored = await A.p.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  ok('自分で決めたパスワードは、どこにも保存しない', !stored.includes('tigers2026'));
  ok('横あふれなし', !(await A.p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); cloud.stop(); server.kill();
}
console.log(fail === 0 ? '\n✓ team kit PASS' : `\n✗ team kit FAIL (${fail})`);
process.exit(fail ? 1 : 0);
