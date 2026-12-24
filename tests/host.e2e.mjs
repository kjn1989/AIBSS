// お試しで、よそのチームにアプリを渡す人の道を、最初から最後まで通す(手順のページと同じ順)。
//   自分のチームがある人が、2つ目のチームを足す → 登録 → 名簿 → 送る文 → 記録係が参加
//   → 続けることになったら、代表の人に管理を渡す → 片づける(クラウドから削除 → この端末からも外す)
// クラウドは tests/helpers/cloud.mjs のまね。
// 守りたいこと:
//  - 登録・接続した直後に、所属チームの札が「☁️ 共有」になる(「この端末だけ」のままだと、登録できていないように見える)
//  - 2つ目のチームを作っても、消しても、自分のチームの名簿は変わらない
//  - 招待リンクは、みんなで使う記録係のログインのままでは受け付けない(押しても管理者になれず、だれも気づけない)
//  - 管理を渡しても、選手は消えない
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
const PORT = 4241;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 500)); }
const cloud = await startCloud(5241);
cloud.db.users.push({ id: 'u-me', email: 'me@example.com', password: 'mypass12' });
cloud.db.teams.push({ id: 'mine', name: 'いつものチーム', edition: '草野球', owner_uid: 'u-me' });
cloud.db.team_members.push({ team_id: 'mine', uid: 'u-me', role: 'owner', name: '渡す人', email: 'me@example.com' });
['赤井', '石田', '上野'].forEach((name, i) => cloud.db.team_players.push({ team_id: 'mine', id: `m${i}`, updated_at: Date.now(), data: { id: `m${i}`, name, number: String(i + 1), createdAt: i } }));

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + (typeof d === 'string' ? d : JSON.stringify(d))}`); if (!c) fail++; };
const b = await chromium.launch({ executablePath: resolveChromium() });
async function phone() {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', hasTouch: true });
  await ctx.addInitScript((c) => localStorage.setItem('bbscorer.officialConfig', c), cloud.config);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  p.on('dialog', (d) => d.accept());
  return p;
}
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } };
const share = async (p) => { await p.click('button[aria-label="設定"]'); await p.locator('button:has-text("チームで共有の設定を開く")').click(); };
const teams = async (p) => (await p.locator('.card:has(h2:text-is("所属チーム"))').innerText()).replace(/\s+/g, ' ');
const inCloud = (id) => cloud.db.team_players.filter((x) => x.team_id === id && !x.deleted_at && !x.data?.deleted).length;
const roles = (id) => cloud.db.team_members.filter((m) => m.team_id === id).map((m) => `${m.email.replace(/^score-.*/, 'みんなで使う')}=${m.role}`).sort().join('、');
const ROSTER = '1 佐藤\n4 鈴木\n6 高橋\n3 田中\n5 伊藤\n7 渡辺\n8 山本\n9 中村\n18 小林\n10 加藤';

try {
  // ---- 自分のチームにつないである端末 ----
  const me = await phone();
  await me.goto(URL_, { waitUntil: 'load' });
  await share(me);
  await me.fill('input[name="email"]', 'me@example.com'); await me.fill('input[name="password"]', 'mypass12');
  await me.locator('button:has-text("ログイン")').last().click();
  await me.locator('button:has-text("接続")').last().click();
  await until(async () => /いつものチーム.*☁️ 共有/.test(await teams(me)));
  ok('接続した直後に、札が ☁️ 共有 になる', /いつものチーム.*☁️ 共有/.test(await teams(me)) && !(await teams(me)).includes('この端末だけ'), await teams(me));

  // ---- 2つ目のチームを作って、登録する ----
  await me.locator('button:has-text("＋ チームを追加")').click();
  await me.fill('input[name="new-team-name"]', '港ベアーズ');
  await me.locator('button:has-text("追加して切り替え")').click();
  await me.locator('button:has-text("新しい試合を開始")').waitFor();
  await share(me);
  ok('足したばかりのチームは「この端末だけ」', /港ベアーズ.*この端末だけ/.test(await teams(me)), await teams(me));
  ok('登録の欄に、付けた名前が入っている', await me.inputValue('input[name="register-team-name"]') === '港ベアーズ');
  await me.locator('button:has-text("このチームをクラウドに登録")').click();
  await me.locator('.setup-list').waitFor();
  ok('登録した直後に、札が ☁️ 共有 になる', /港ベアーズ.*☁️ 共有/.test(await teams(me)) && !(await teams(me)).includes('この端末だけ'), await teams(me));
  const port = cloud.db.teams.find((x) => x.name === '港ベアーズ')?.id;
  await me.locator('.setup-list button:has-text("名簿を貼り付け")').click();
  await me.fill('.paste-area', ROSTER); await me.click('.sheet-actions button.primary');
  await until(() => inCloud(port) === 10);
  ok('新しいチームに10人。自分のチームの3人はそのまま', inCloud(port) === 10 && inCloud('mine') === 3, `${inCloud(port)} / ${inCloud('mine')}`);
  await me.locator('.setup-list button:has-text("文を作る")').click();
  await me.locator('.sheet button.primary:has-text("文を作る")').click();
  await me.locator('.kit-block.scorer textarea').waitFor();
  const link = URL_ + (await me.locator('.kit-block.scorer textarea').inputValue()).match(/#join=\S+/)[0];
  await me.locator('.sheet-actions button:has-text("閉じる")').click();

  // ---- 自分の端末で ② のリンクを押しても、管理者のまま ----
  await me.goto(link, { waitUntil: 'load' });
  await me.locator('.invite-card').waitFor();
  ok('自分の端末で ② を押すと「もう参加しています」', (await me.locator('.invite-card').innerText()).includes('もう参加しています'), await me.locator('.invite-card').innerText());
  await me.locator('.invite-card button:has-text("今はしない")').click();
  await share(me);
  await me.locator('details.own-account').waitFor();

  // ---- 代表の人が ② で参加する ----
  const lead = await phone();
  await lead.goto(link, { waitUntil: 'load' });
  await lead.locator('.invite-card input').fill('佐藤'); await lead.locator('.invite-card button.primary').click();
  await lead.locator('.practice-btn').waitFor();

  // ---- 続けることになった: 代表の人に、管理を渡す ----
  await me.locator('details.own-account summary').click();
  await me.locator('button:has-text("記録係を招待")').click();
  const box = me.locator('details.own-account input[readonly]');
  await box.waitFor();
  const invite = URL_ + '?' + (await box.inputValue()).split('?')[1];
  const card = lead.locator('.invite-card');
  await lead.goto(invite, { waitUntil: 'load' });
  await card.locator('input[name="email"]').waitFor();
  const text = await card.innerText();
  ok('みんなで使うログインのままでは参加させず、自分のメールアドレスを聞く', text.includes('自分のメールアドレスとパスワード') && !text.includes('score-') && await card.locator('button:text-is("参加する")').count() === 0, text);
  ok('アカウントがまだない人に、作る所を言う', text.includes('チームで共有の設定を開く') && text.includes('初めての方: 新しくアカウントを作る'), text);
  await card.locator('button.primary').click();
  ok('何も入れずに押しても、進まない', roles(port) === 'me@example.com=owner、みんなで使う=scorer', roles(port));
  await card.locator('button:has-text("今はしない")').click();
  await share(lead);
  ok('やめても、記録係のまま使える', (await lead.locator('.main').innerText()).includes('記録係'));
  await lead.locator('button:has-text("ログアウト")').first().click();
  await lead.locator('button:has-text("初めての方: 新しくアカウントを作る")').click();
  await lead.fill('input[name="email"]', 'lead@example.com'); await lead.fill('input[name="password"]', 'leadpass1'); await lead.fill('input[name="password2"]', 'leadpass1');
  await lead.locator('button:has-text("アカウントを作る")').last().click();
  await until(() => cloud.db.users.some((u) => u.email === 'lead@example.com'));
  await lead.goto(invite, { waitUntil: 'load' });
  await card.locator('button:text-is("参加する")').click();
  await until(() => roles(port).includes('lead@example.com'));
  ok('自分のアカウントで参加できる', roles(port) === 'lead@example.com=scorer、me@example.com=owner、みんなで使う=scorer', roles(port));
  await me.reload(); await share(me);
  await me.locator('.member-row:has-text("lead@example.com") button:has-text("所有者を移す")').click();
  await until(() => roles(port).includes('lead@example.com=owner'));
  const leadUid = cloud.db.users.find((u) => u.email === 'lead@example.com').id;
  await until(() => cloud.db.teams.find((x) => x.id === port).owner_uid === leadUid);
  ok('所有者が代表の人になる。選手は10人のまま', cloud.db.teams.find((x) => x.id === port).owner_uid === leadUid && inCloud(port) === 10, `${inCloud(port)}`);
  await lead.reload(); await share(lead);
  await until(async () => (await lead.locator('.main').innerText()).includes('管理者'));
  const lm = await lead.locator('.main').innerText();
  ok('代表の人の画面は、管理者になる。選手もそのまま', lm.includes('管理者') && lm.includes('選手登録 (10人)'), lm.slice(0, 400));

  // ---- 片づける ----
  await me.locator('button:has-text("クラウドから削除")').click();
  await until(() => !cloud.db.teams.some((x) => x.id === port));
  await me.click('nav.tabbar button >> nth=0'); await me.click('button[aria-label="設定"]');
  await me.locator('.row [role=button]:has-text("いつものチーム")').click();
  await me.locator('button:has-text("新しい試合を開始")').waitFor();
  await me.click('button[aria-label="設定"]');
  await me.locator('.row:has-text("港ベアーズ") button:has-text("削除")').click();
  await until(async () => !/港ベアーズ .*(共有|この端末だけ)/.test(await teams(me)));
  const last = await teams(me);
  ok('片づけると、自分のチームだけが残る', /✅ いつものチーム/.test(last) && !last.includes('この端末だけ') && cloud.db.teams.map((x) => x.id).join() === 'mine', last);
  ok('自分のチームの3人は、最後までそのまま', inCloud('mine') === 3 && (await me.locator('.main').innerText()).includes('選手登録 (3人)'), `${inCloud('mine')}`);
} catch (e) {
  ok('最後まで進む', false, e.message.split('\n').slice(0, 3).join(' '));
}
await b.close(); cloud.stop(); server.kill();
console.log(fail ? `✗ ${fail}件 失敗` : '✓ すべて成功');
process.exit(fail ? 1 : 0);
