// 選手交代(交代ボード・何人でもまとめて確定)のe2e。
// 守りたいこと:
//  - 操作は「代えたい2人を順に押す」だけ。代打・投手交代・守備の入れ替え・名簿にない人を1枚で決められる
//  - 代打/代走/守備の種類は場面から自動で付く
//  - 守備位置は入れ替わり、重ならない。打順は変わらない
//  - 決める前に、何が起きるかを文で読み上げる。1回の取り消しで全部戻る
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
const PORT = 4231;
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
  const W = (ms) => p.waitForTimeout(ms);
  const main = () => p.locator('.main').innerText();
  const rowsNow = () => p.evaluate(() => [...document.querySelectorAll('.main .row')]
    .map((r) => [r.querySelector('b')?.textContent, r.querySelector('select')?.value]).filter((x) => x[0] && x[1]));
  await p.goto(URL_, { waitUntil: 'load' }); await W(900);

  // 12人を登録(9人が打順、3人が控え)
  await p.click('button[aria-label="設定"]'); await W(400);
  await p.click('button:has-text("名簿を貼り付けてまとめて登録")'); await W(400);
  await p.fill('.paste-area', '青木\n井上\n上田\n江口\n大野\n加藤\n木村\n工藤\n藤田\n代打男\n深町\n守備職人');
  await W(300);
  await p.click('.sheet-actions button.primary'); await W(500);

  await p.click('nav button:has-text("スコア入力")'); await W(400);
  await p.click('.mode-opt:has-text("かんたん")');
  await p.fill('input[placeholder="対戦相手名"]', '交代練習');
  await p.click('button:has-text("試合開始")'); await W(600);
  const att = p.locator('.sheet-actions button.primary'); if (await att.count()) { await att.click(); await W(600); }
  await p.click('button:has-text("名簿を貼り付けて打順を組む")'); await W(400);
  await p.fill('.paste-area', '1 青木（中）\n2 井上（二）\n3 上田（一）\n4 江口（三）\n5 大野（遊）\n6 加藤（左）\n7 木村（右）\n8 工藤（捕）\n9 藤田（投）');
  await W(300);
  await p.click('.sheet-actions button.primary'); await W(700);
  // 1人目が三振。次は2番の井上
  await p.click('.result-pad button:has-text("三振")'); await W(400);
  const cf = p.locator('.sheet-actions button:has-text("確定")'); if (await cf.count()) { await cf.click(); await W(400); }

  await p.click('nav button:has-text("オーダー")'); await W(500);
  await p.click('button.lc-open'); await W(400);
  const sb = p.locator('.sb');
  const plate = (n) => sb.locator(`.sb-plate[data-order="${n}"]`);
  const seat = (name) => sb.locator(`.sb-seat:has-text("${name}")`);
  const names = () => sb.locator('.sb-plate[data-order]').evaluateAll((els) => els.map((e) => e.querySelector('.sb-nm')?.textContent || ''));
  ok('交代ボードが開く(打順9人・ベンチ3人・守備の図)', await sb.locator('.sb-plate[data-order]').count() === 9 && await sb.locator('.sb-seat').count() === 3 && await sb.locator('.sb-spot').count() === 9,
    `${await sb.locator('.sb-plate').count()} ${await sb.locator('.sb-seat').count()} ${await sb.locator('.sb-spot').count()}`);
  ok('何をすればよいかが上に出る', (await sb.locator('.sb-led').innerText()).length > 5, await sb.locator('.sb-led').innerText());
  ok('変更がなければ決定できない', await sb.locator('.sb-go').isDisabled());

  // 2番 井上 → 代打男。2回押すだけ。打席の打者なので「代打」が自動で付く
  await plate(2).click(); await W(150);
  await seat('代打男').click(); await W(500);
  ok('2人を順に押すと入れ替わる', (await names())[1] === '代打男', JSON.stringify(await names()));
  ok('打席の打者の交代は「代打」になる', (await plate(2).innerText()).includes('代打'), await plate(2).innerText());
  ok('決める前に読み上げ文が出る', (await sb.locator('.sb-say').innerText()).includes('2番 井上 に代わりまして、バッター 代打男'), await sb.locator('.sb-say').innerText());

  // 9番 藤田(投) → 深町。押す順番は逆でもよい
  await seat('深町').click(); await W(150);
  await plate(9).click(); await W(500);
  ok('控えを先に押しても入れ替わる', (await names())[8] === '深町', JSON.stringify(await names()));
  ok('入った選手は控えから消え、退いた選手は「出場済」で残る', await seat('代打男').count() === 0 && await seat('井上').count() === 1, (await sb.locator('.sb-seat').allInnerTexts()).join(' / '));

  // 3番 上田と7番 木村の守備を入れ替える(図の名札でも、打順の名札でも押せる)。打順は変わらない
  await sb.locator('.sb-spot[data-pos="一"]').click(); await W(150);
  await plate(7).click(); await W(500);
  ok('守備だけが入れ替わり、打順は変わらない', (await names())[2] === '上田' && (await names())[6] === '木村'
    && (await sb.locator('.sb-spot[data-pos="右"]').innerText()).includes('上田') && (await sb.locator('.sb-spot[data-pos="一"]').innerText()).includes('木村'));

  // 5番 大野 → 名簿にない人(新顔)
  await plate(5).click(); await W(150);
  await sb.locator('.sb-more.new').click(); await W(250);
  await sb.locator('.sb-newform input').fill('新顔');
  await sb.locator('.sb-newform button').last().click(); await W(500);
  ok('名簿にない人も、その場で名前を入れて入れられる', (await names())[4] === '新顔', JSON.stringify(await names()));

  // 1つ戻すと、最後の1手だけ戻る
  await sb.locator('.sb-undo').click(); await W(400);
  ok('「1つ戻す」で最後の1手だけ戻る', (await names())[4] === '大野' && (await names())[8] === '深町', JSON.stringify(await names()));
  await plate(5).click(); await W(150);
  await seat('新顔').click(); await W(500);

  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace('.png', 'a.png') });
  const said = await sb.locator('.sb-say').innerText();
  ok('読み上げ文に全部の変更が出る', ['2番 井上', '代打男', '9番', '深町', '5番', '新顔', '上田', '木村'].every((x) => said.includes(x)), said);
  const btn = sb.locator('.sb-go');
  ok('決定に件数が出る', /\d+件/.test(await btn.innerText()), await btn.innerText());
  await btn.click(); await W(600);
  ok('決めたら閉じて、内容が下に出る', await sb.count() === 0 && (await p.locator('.sub-toast').innerText()).includes('代打男'), await p.locator('.sub-toast').innerText().catch(() => ''));

  const rows = await rowsNow();
  ok('打順と守備位置がまとめて変わる',
    JSON.stringify(rows) === JSON.stringify([['青木', '中'], ['代打男', '二'], ['上田', '右'], ['江口', '三'], ['新顔', '遊'], ['加藤', '左'], ['木村', '一'], ['工藤', '捕'], ['深町', '投']]),
    JSON.stringify(rows));
  const m = await main();
  ok('入った「新顔」は今日のメンバーに加わる(12人→13人)', (await main()).includes('今日のメンバー（13人）'), (await main()).slice(0, 300));
  ok('退いた選手に井上・大野・藤田', ['井上', '大野', '藤田'].every((n) => m.slice(m.indexOf('退いた選手')).includes(n)), m.slice(m.indexOf('退いた選手')));

  // 知らせの「取り消す」1回で全部戻る
  await p.locator('.sub-toast button:has-text("取り消す")').click(); await W(500);
  ok('取り消すと知らせも消える', await p.locator('.sub-toast').count() === 0);
  const back = await rowsNow();
  ok('1回の取り消しで全部戻る',
    JSON.stringify(back) === JSON.stringify([['青木', '中'], ['井上', '二'], ['上田', '一'], ['江口', '三'], ['大野', '遊'], ['加藤', '左'], ['木村', '右'], ['工藤', '捕'], ['藤田', '投']]),
    JSON.stringify(back));

  // 決め直して、スコア画面の取り消しからも戻せる(履歴は1回分)
  await p.click('button.lc-open'); await W(400);
  await plate(9).click(); await W(150); await seat('深町').click(); await W(500);
  await sb.locator('.sb-go').click(); await W(600);
  await p.locator('.sub-toast button.x').click(); await W(300);
  await p.click('nav button:has-text("スコア入力")'); await W(500);
  const undo = p.locator('button.undo-op').first();
  ok('取り消しボタンが「選手交代」', (await undo.innerText()).includes('選手交代'), await undo.innerText());
  await undo.click(); await W(500);
  await p.click('nav button:has-text("オーダー")'); await W(500);
  ok('スコア画面の取り消しでも戻る', (await rowsNow())[8]?.[0] === '藤田', JSON.stringify(await rowsNow()));

  // 名前を押すと、その選手を選んだ状態で開く(次にベンチの選手を押すだけ)
  await p.locator('.main .row').nth(3).locator('.grow').click(); await W(400);
  ok('名前を押すと、その選手を選んだ状態で開く', await plate(4).evaluate((e) => e.className.includes(' sel')), await plate(4).getAttribute('class'));
  await seat('守備職人').click(); await W(500);
  ok('あとは1回押すだけで入れ替わる', (await names())[3] === '守備職人');

  // 途中で抜けて代わりがいない: その打順をとばす
  await plate(4).click(); await W(150); await seat('江口').click(); await W(500); // 元に戻す
  await plate(7).click(); await W(200);
  await sb.locator('.sb-acts button.warn').click(); await W(400);
  ok('代わりなしは「とばす」になる', (await plate(7).innerText()).includes('とばす'), await plate(7).innerText());
  await sb.locator('.sb-go').click(); await W(600);
  ok('オーダーの表にも「とばす」と出る', (await p.locator('.opp-gone').innerText()).includes('木村'), await p.locator('.main').innerText().then((x) => x.slice(0, 300)));
  await p.locator('.opp-gone button:has-text("戻った")').click(); await W(500);
  ok('「戻った」で元の打順と守備に戻る', JSON.stringify((await rowsNow())[6]) === JSON.stringify(['木村', '右']), JSON.stringify(await rowsNow()));

  // 変更したまま「やめる」を押したら、捨ててよいか確かめる(この試験では、はい)
  await p.click('button.lc-open'); await W(400);
  await plate(1).click(); await W(150); await plate(6).click(); await W(400);
  await sb.locator('.sb-x').click(); await W(400);
  ok('やめると何も変わらない', JSON.stringify((await rowsNow())[0]) === JSON.stringify(['青木', '中']), JSON.stringify(await rowsNow()));
  ok('横あふれなし', !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });

  // ---- DH制: 打順の外の投手を、同じシートで代える(DHはそのまま) ----
  const ctx2 = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  const q = await ctx2.newPage();
  q.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
  await q.goto(URL_, { waitUntil: 'load' }); await q.waitForTimeout(900);
  await q.click('button[aria-label="設定"]'); await q.waitForTimeout(400);
  await q.click('button:has-text("名簿を貼り付けてまとめて登録")'); await q.waitForTimeout(400);
  await q.fill('.paste-area', '大槻\n髙島\n伊山\n大道\n千葉\n岩崎\n清水\n中島\n黒瀬\n藤田\n深町');
  await q.waitForTimeout(300);
  await q.click('.sheet-actions button.primary'); await q.waitForTimeout(500);
  await q.click('nav button:has-text("スコア入力")'); await q.waitForTimeout(400);
  await q.click('.mode-opt:has-text("かんたん")');
  await q.fill('input[placeholder="対戦相手名"]', 'タイ代表');
  await q.click('button:has-text("試合開始")'); await q.waitForTimeout(600);
  const a2 = q.locator('.sheet-actions button.primary'); if (await a2.count()) { await a2.click(); await q.waitForTimeout(600); }
  await q.click('button:has-text("名簿を貼り付けて打順を組む")'); await q.waitForTimeout(400);
  await q.fill('.paste-area', '1番 6大槻\n2番 5髙島\n3番 4伊山\n4番 8大道\n5番 3千葉\n6番 DH岩崎\n7番 9清水\n8番 7中島\n9番 2黒瀬\n\n投手 藤田');
  await q.waitForTimeout(300);
  await q.click('.sheet-actions button.primary'); await q.waitForTimeout(700);
  await q.click('nav button:has-text("オーダー")'); await q.waitForTimeout(500);
  if (process.env.SHOT) await q.screenshot({ path: process.env.SHOT.replace('.png', 'o.png') });
  await q.click('button.lc-open'); await q.waitForTimeout(400);
  const s2 = q.locator('.sb');
  ok('DH制では投手が打順の外(図のマウンド)にいる', (await s2.locator('.sb-spot[data-pos="投"]').innerText()).includes('藤田') && !(await s2.locator('.sb-plate[data-order]').allInnerTexts()).join(' ').includes('藤田'));
  await s2.locator('.sb-spot[data-pos="投"]').click(); await q.waitForTimeout(200);
  await s2.locator('.sb-seat:has-text("深町")').click(); await q.waitForTimeout(500);
  ok('まだ1球も記録していなければ「先発ピッチャーは 深町」(交代ではなくスタメンの直し)', (await s2.locator('.sb-say').innerText()).includes('先発ピッチャーは 深町'), await s2.locator('.sb-say').innerText());
  await s2.locator('.sb-undo').click(); await q.waitForTimeout(300);
  await s2.locator('.sb-x').click(); await q.waitForTimeout(400);
  await q.click('nav button:has-text("スコア入力")'); await q.waitForTimeout(400);
  await q.click('.result-pad button:has-text("三振")'); await q.waitForTimeout(500);
  const c2 = q.locator('.sheet-actions button:has-text("確定")'); if (await c2.count()) { await c2.click(); await q.waitForTimeout(400); }
  await q.click('nav button:has-text("オーダー")'); await q.waitForTimeout(500);
  await q.click('button.lc-open'); await q.waitForTimeout(400);
  await s2.locator('.sb-spot[data-pos="投"]').click(); await q.waitForTimeout(200);
  await s2.locator('.sb-seat:has-text("深町")').click(); await q.waitForTimeout(500);
  ok('試合が始まっていれば「ピッチャー 藤田 に代わりまして、深町」', (await s2.locator('.sb-say').innerText()).includes('ピッチャー 藤田 に代わりまして、深町'), await s2.locator('.sb-say').innerText());
  await s2.locator('.sb-go').click(); await q.waitForTimeout(600);
  const dhc = await q.locator('.dh-card').innerText().catch(() => '');
  ok('DHのまま投手が深町に代わる', dhc.includes('DH: 岩崎') && dhc.includes('投手: 深町'), dhc);
  await ctx2.close();
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); server.kill();
}
console.log(fail === 0 ? '\n✓ substitutions PASS' : `\n✗ substitutions FAIL (${fail})`);
process.exit(fail ? 1 : 0);
