// 実際の試合の流れでの交代のe2e(代打 → 守備固めと守備の組み替え → 継投 → 相手の継投)。
// 守りたいこと:
//  - 代打は「交代 → 入る選手 → 決定」の3回で済む(打席の打者は選ばれた状態で開く)
//  - 代打を出した攻撃のあと、交代ボードが自動で開き、守備を組み直せる(アプリを開き直しても出る)
//  - 守備中の継投も「投手 → 入る選手 → 決定」の3回。野手との入れ替えも同じ操作
//  - DHなしの継投は打順と連動する(新しい投手が前の投手の打順に入る/野手と入れ替え)
//  - 相手の投手は、試合の前なら「先発」を入れる画面、始まったら「2番手」のボタン1つ。記号(A〜T)は出ない
//  - まとめた交代は1回の取り消しで戻る
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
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
const PORT = 4235;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 500)); }

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + d}`); if (!c) fail++; };
const b = await chromium.launch({ executablePath: resolveChromium() });
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  p.on('dialog', (d) => d.accept());
  await p.addInitScript(() => { window.__AIBSS_TEST_DEFCONFIRM__ = true; });
  const W = (ms) => p.waitForTimeout(ms);
  const rowsNow = () => p.evaluate(() => [...document.querySelectorAll('.main .row')]
    .map((r) => [r.querySelector('b')?.textContent, r.querySelector('select')?.value]).filter((x) => x[0] && x[1]));
  const so = async (n) => { for (let i = 0; i < n; i++) { await p.click('.result-pad button:has-text("三振")'); await W(300); const cf = p.locator('.sheet-actions button:has-text("確定")'); if (await cf.count()) { await cf.click(); await W(300); } } };
  await p.goto(URL_, { waitUntil: 'load' }); await W(900);
  await p.click('button[aria-label="設定"]'); await W(400);
  await p.click('button:has-text("名簿を貼り付けてまとめて登録")'); await W(400);
  // 本来のポジションつきで登録(色・アイコン・適性の印のため)。代打男は登録なし
  await p.fill('.paste-area', '青木（中）\n井上（二）\n上田（一）\n江口（三）\n大野（遊）\n加藤（左）\n木村（右）\n工藤（捕）\n藤田（投）\n代打男\n守備職人（二）\n深町（投）');
  await W(300); await p.click('.sheet-actions button.primary'); await W(500);
  await p.click('nav button:has-text("スコア入力")'); await W(400);
  await p.click('.mode-opt:has-text("かんたん")');
  await p.fill('input[placeholder="対戦相手名"]', '交代の流れ');
  await p.click('button:has-text("試合開始")'); await W(600);
  const att = p.locator('.sheet-actions button.primary'); if (await att.count()) { await att.click(); await W(600); }
  await p.click('button:has-text("名簿を貼り付けて打順を組む")'); await W(400);
  await p.fill('.paste-area', '1 青木（中）\n2 井上（二）\n3 上田（一）\n4 江口（三）\n5 大野（遊）\n6 加藤（左）\n7 木村（右）\n8 工藤（捕）\n9 藤田（投）');
  await W(300); await p.click('.sheet-actions button.primary'); await W(700);

  // ---- 相手の投手: 「先発」と出て、記号は出ない ----
  const oppBtn = p.locator('.sit-pitcher .opp-pitch-btn').first();
  ok('相手投手は「先発」と出る(記号のAではない)', (await oppBtn.innerText()).includes('先発'), await oppBtn.innerText());
  await oppBtn.click(); await W(400);
  const os = p.locator('.sheet').last();
  ok('まだ1球も記録していないうちは、交代ではなく「相手の先発投手」を入れる画面', (await os.innerText()).includes('相手の先発投手') && !(await os.innerText()).includes('2番手'), await os.innerText());
  await os.locator('input').fill('岡本'); await os.locator('.big-btn:has-text("岡本 を先発にする")').click(); await W(400);
  ok('入れた名前が先発として出る(2番手にならない)', (await oppBtn.innerText()).includes('岡本'), await oppBtn.innerText());
  // (かんたんモードはスコアボードに球数の段を出さないので、ここでは見ない)

  // ---- 1番三振 → 2番に代打(3回押すだけ) → 2人三振でチェンジ ----
  const sb = p.locator('.sb');
  const spot = (pos) => sb.locator(`.sb-spot[data-pos="${pos}"]`);
  const plate = (n) => sb.locator(`.sb-plate[data-order="${n}"]`);
  const seat = (name) => sb.locator(`.sb-seat:has-text("${name}")`);
  await so(1);
  await oppBtn.click(); await W(400);
  ok('相手の投手交代は「2番手 に交代」のボタン1つ', await os.locator('.big-btn:has-text("2番手 に交代")').count() === 1, await os.innerText());
  await os.locator('.big-btn').click(); await W(400);
  ok('交代すると「2番手」になる', (await p.locator('.sit-pitcher .opp-pitch-btn').first().innerText()).includes('2番手'));
  await p.click('.sit-changebtn'); await W(400); // 1回目
  ok('交代ボードが、打席の井上を選んだ状態で開く', (await plate(2).getAttribute('class')).includes(' sel'), await plate(2).getAttribute('class'));
  await seat('代打男').click(); await W(500); // 2回目
  ok('読み上げ文「2番 井上 に代わりまして、バッター 代打男」', (await sb.locator('.sb-say').innerText()).includes('2番 井上 に代わりまして、バッター 代打男'), await sb.locator('.sb-say').innerText());
  await sb.locator('.sb-go').click(); await W(600); // 3回目
  ok('3回押すだけで代打が打席に入る', (await p.locator('.sit-main .nm').innerText()) === '代打男');
  // 球審に見せる画面
  await p.locator('.sub-toast button:has-text("球審に見せる")').click(); await W(300);
  ok('「球審に見せる」で大きな文字の画面になる', (await p.locator('.sub-big').innerText()).includes('代打男'), await p.locator('.sub-big').innerText().catch(() => ''));
  await p.locator('.sub-big').click(); await W(300);
  await p.locator('.sub-toast button.x').click().catch(() => {}); await W(200);
  await so(2); await W(600);
  // 以前は「表裏が変わった瞬間」に画面が開いていないと出なかった。開き直しても必ず出ること
  ok('代打のあと、守備を組み直す画面が開く(その場)', await sb.count() === 1);
  await p.reload({ waitUntil: 'load' }); await W(1200);
  await p.click('nav button:has-text("スコア入力")').catch(() => {}); await W(800);

  // ---- 自動で開いたボード。代打男(二)→ 守備職人、上田(一)と江口(三)を入れ替え ----
  ok('アプリを開き直しても、代打のあとの守備の画面が出る(確認が済むまで)', await sb.count() === 1);
  ok('いま入った代打男に印が付いている', (await spot('二').getAttribute('class')).includes('fresh') && (await spot('二').innerText()).includes('代打男'), await spot('二').innerText());
  await spot('二').click(); await W(200);
  ok('向いている控えだけに印が付く(二塁 → 守備職人に◎、深町には付かない)', (await seat('守備職人').innerText()).includes('◎') && !/[◎○△]/.test(await seat('深町').innerText()), (await sb.locator('.sb-seat').allInnerTexts()).join(' / '));
  await seat('守備職人').click(); await W(500);
  await spot('一').click(); await W(200);
  await spot('三').click(); await W(500);
  ok('図の2人を順に押すと守備が入れ替わる', (await spot('三').innerText()).includes('上田') && (await spot('一').innerText()).includes('江口'), `${await spot('三').innerText()} / ${await spot('一').innerText()}`);
  ok('本来以外の位置に置くと△(一塁の上田を三塁へ)', (await spot('三').innerText()).includes('△'), await spot('三').innerText());
  ok('守備位置は球場の色(投=赤土、外野=芝)', await sb.locator('.sb-field .pg-p').count() === 1 && await sb.locator('.sb-field .pg-of').count() === 3);
  ok('変わった打順(2番・3番・4番)が色付きになる', (await sb.locator('.sb-plate.chg').count()) === 3, String(await sb.locator('.sb-plate.chg').count()));
  await sb.locator('.sb-go').click(); await W(600);

  await p.click('nav button:has-text("オーダー")'); await W(500);
  ok('オーダーの各行に守備位置アイコン', await p.locator('.main .row svg.mini-field').count() >= 8);
  ok('守備位置の選択も球場の色', await p.locator('.main select.pg-p').count() === 1 && await p.locator('.main select.pg-of').count() === 3);
  ok('控えの一覧が出る(深町=投、など)', (await p.locator('.bench-card').innerText()).includes('深町'));
  let rows = await rowsNow();
  ok('守備職人が2番(二)に入り、上田が三・江口が一',
    JSON.stringify(rows.slice(0, 4)) === JSON.stringify([['青木', '中'], ['守備職人', '二'], ['上田', '三'], ['江口', '一']]), JSON.stringify(rows));

  // ---- 守備中の「🔁 守備交代」→ マウンドで深町に継投(9番の打順に入る) ----
  await p.click('nav button:has-text("スコア入力")'); await W(500);
  await p.locator('.def-change-btn').click(); await W(400);
  ok('守備中は「守備交代」から同じボードが開く', await sb.count() === 1);
  await spot('投').click(); await W(200);
  await seat('深町').click(); await W(500);
  await sb.locator('.sb-go').click(); await W(600);
  ok('投手が深町になる', (await p.locator('.my-pitch-btn b').innerText()) === '深町');
  await p.click('nav button:has-text("オーダー")'); await W(500);
  rows = await rowsNow();
  ok('深町は9番(投)に入り、藤田は退く', JSON.stringify(rows[8]) === JSON.stringify(['深町', '投']) && (await p.locator('.main').innerText()).includes('藤田'), JSON.stringify(rows));

  // ---- 1回の取り消しで継投が戻る ----
  await p.click('nav button:has-text("スコア入力")'); await W(500);
  const undo = p.locator('button.undo-op').first();
  ok('取り消しは「選手交代」1回分', (await undo.innerText()).includes('選手交代'), await undo.innerText());
  await undo.click(); await W(500);
  ok('取り消すと投手が藤田に戻る', (await p.locator('.my-pitch-btn b').innerText()) === '藤田');

  // ---- 投手欄から継投: 一塁の江口が登板し、藤田が一塁へ(入れ替え) ----
  await p.locator('.my-pitch-btn').click(); await W(400);
  ok('投手欄から開くと、投手が選ばれている', (await spot('投').getAttribute('class')).includes(' sel') || (await plate(9).getAttribute('class')).includes(' sel'));
  await spot('一').click(); await W(500);
  ok('1回押すだけで、投手と一塁が入れ替わる', (await spot('投').innerText()).includes('江口') && (await spot('一').innerText()).includes('藤田'));
  await sb.locator('.sb-go').click(); await W(600);
  await p.click('nav button:has-text("オーダー")'); await W(500);
  rows = await rowsNow();
  ok('江口が投手(4番)、藤田が一塁(9番)', JSON.stringify(rows[3]) === JSON.stringify(['江口', '投']) && JSON.stringify(rows[8]) === JSON.stringify(['藤田', '一']), JSON.stringify(rows));
  await p.click('nav button:has-text("スコア入力")'); await W(500);
  ok('投手欄も江口', (await p.locator('.my-pitch-btn b').innerText()) === '江口');
  ok('横あふれなし', !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));

  // ---- 守備につくたびに「いまの守備位置」(代打・代走が無い回) ----
  await so(3); await W(500); // 相手の攻撃を3アウト → 自分の攻撃
  await so(3); await W(800); // 自分の攻撃を3アウト → 守備につく
  const dq = p.locator('.sheet').filter({ has: p.locator('.dq-field') });
  ok('守備につくと、いまの守備位置の図が出る', await dq.count() === 1);
  const dqt = await dq.innerText().catch(() => '');
  ok('図に守っている選手の名前が出て、「この守備でOK」と「守備位置の交代」がある', dqt.includes('江口') && dqt.includes('守備職人') && dqt.includes('この守備でOK') && dqt.includes('守備位置の交代'), dqt);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace('.png', 'q.png') });
  await dq.locator('button:has-text("守備位置の交代")').click(); await W(400);
  ok('「守備位置の交代」で交代ボードが開く', await sb.count() === 1);
  await sb.locator('.sb-x:has-text("あとで")').click(); await W(300);
  ok('「あとで」で閉じる', await sb.count() === 0);
  // 毎回は出さない、にすると次からは出ない
  await so(3); await W(500); await so(3); await W(800);
  const dq2 = p.locator('.sheet').filter({ has: p.locator('.dq-field') });
  ok('次の守備でもまた出る', await dq2.count() === 1);
  await dq2.locator('button:has-text("毎回は出さない")').click(); await W(300);
  await so(3); await W(500); await so(3); await W(800);
  ok('「毎回は出さない」にすると出ない', await p.locator('.dq-field').count() === 0);
  if (process.env.SHOT) { await p.screenshot({ path: process.env.SHOT }); await p.locator('.def-change-btn').click(); await W(400); await p.screenshot({ path: process.env.SHOT.replace('.png', 'b.png'), fullPage: true }); }
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); server.kill();
}
console.log(fail === 0 ? '\n✓ realistic substitutions PASS' : `\n✗ realistic substitutions FAIL (${fail})`);
process.exit(fail ? 1 : 0);
