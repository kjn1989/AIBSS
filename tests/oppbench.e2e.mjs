// 相手の控え登録e2e: 記号を選ばせず、名前を入れれば済むこと
// 実行: npm run test:e2e
// 守りたいこと:
//  - 交代の前に控えを名前で登録できる(記号は自動で割り当てる)
//  - 交代シートでは、登録した控えが名前で、先に出る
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
const PORT = 4205;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for(let i=0;i<60;i++){try{if((await fetch(URL_)).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
let fail=0; const ok=(n,c,d='')=>{console.log(`${c?'ok':'not ok'} - ${n}${c?'':' :: '+d}`);if(!c)fail++;};
const b=await chromium.launch({executablePath:resolveChromium()});
const p=await b.newPage({viewport:{width:390,height:900},locale:'ja-JP'});
p.on('pageerror',e=>{console.log('EXC:',e.message);fail++;});
await p.goto(URL_,{waitUntil:'load'}); await p.waitForTimeout(900);
await p.click('button[aria-label="設定"]'); await p.waitForTimeout(400);
const d=p.locator('button:has-text("デモデータを投入")'); if(await d.count()){await d.click();await p.waitForTimeout(500);}
await p.click('nav button:has-text("スコア入力")'); await p.waitForTimeout(400);
await p.click('button:has-text("くわしく")').catch(() => {}); // 既存のテストは1球ごとの記録が前提
await p.fill('input[placeholder="対戦相手名"]','控え登録');
await p.click('button:has-text("試合開始")'); await p.waitForTimeout(700);
const att=p.locator('.sheet').filter({hasText:'今日のメンバー'});
if(await att.count()){await p.click('.sheet-actions button.primary');await p.waitForTimeout(700);}
const auto=p.locator('button:has-text("登録選手から打順を自動セット")'); if(await auto.count()){await auto.click();await p.waitForTimeout(500);}

await p.click('nav button:has-text("オーダー")'); await p.waitForTimeout(700);
await p.locator('[role="tab"]:has-text("控え登録"), button:has-text("控え登録")').last().click(); await p.waitForTimeout(600);
const txt=await p.locator('body').innerText();
ok('控え選手の欄がある', txt.includes('控え選手'), txt.slice(0,300));
ok('記号を自動で割り当てると書いてある', txt.includes('自動で割り当てます'));

// 名前を入れて追加(記号は選ばない)
const inp=p.locator('input[placeholder="控えの名前"]');
ok('名前だけ入れる欄がある',(await inp.count())===1);
await inp.fill('新井'); await p.locator('button:has-text("追加")').click(); await p.waitForTimeout(500);
await inp.fill('小池'); await p.locator('button:has-text("追加")').click(); await p.waitForTimeout(500);
const bench=await p.locator('.opp-bench .row').allInnerTexts();
ok('控えに2人入る', bench.length===2, JSON.stringify(bench));
ok('入力欄が空に戻る', (await inp.inputValue())==='', await inp.inputValue());
ok('記号が自動で付く', /J/.test(bench[0])&&/K/.test(bench[1]), JSON.stringify(bench));

// 交代シート: 名前を入れておいた控えは、押すだけで入る。名前が無い人も「新しい選手が入る」の1回で入る
await p.locator('.card .row button:has-text("交代")').first().click(); await p.waitForTimeout(600);
const sheet=p.locator('.sheet').last();
const names=await sheet.locator('.opp-lineup-grid button').allInnerTexts();
ok('控えの名前がボタンで並ぶ', names.some(o=>o.includes('新井')) && names.some(o=>o.includes('小池')), JSON.stringify(names));
ok('記号を選ばせる欄はない', (await sheet.locator('select').count())===0);
ok('「新しい選手が入る」と「代わりなし(とばす)」がある', (await sheet.locator('.opp-next button.primary').count())===1 && (await sheet.locator('.opp-sub-other button.warn').count())===1, await sheet.innerText());
await sheet.locator('.opp-lineup-grid button:has-text("新井")').click(); await p.waitForTimeout(600);
ok('名前を押すだけで1番に入る', (await p.locator('.card .row').filter({hasText:'新井'}).first().innerText()).trim().startsWith('1'), await p.locator('.card .row').first().innerText());
ok('決めた内容が下に出る', (await p.locator('.sub-toast').innerText().catch(()=>'')).includes('新井'));
await p.locator('.sub-toast button:has-text("取り消す")').click(); await p.waitForTimeout(500);
ok('その場で取り消せる', (await p.locator('.opp-row-name').first().innerText()).startsWith('A'), await p.locator('.opp-row-name').first().innerText());
// 名前も記号も分からない人: 1回押すだけ
await p.locator('.card .row button:has-text("交代")').first().click(); await p.waitForTimeout(500);
await p.locator('.sheet .opp-next button.primary').click(); await p.waitForTimeout(600);
const first=await p.locator('.opp-row-name').first().innerText();
ok('新しい選手は、空いている記号が自動で付いて入る', /^[J-Z]/.test(first) && !/^[JK] *\s*$/.test(first), first);
await p.locator('.sub-toast button:has-text("取り消す")').click(); await p.waitForTimeout(500);
// 途中で抜けて代わりがいない打順はとばす。戻ったら元に戻る
await p.locator('.card .row button:has-text("交代")').nth(1).click(); await p.waitForTimeout(500);
await p.locator('.sheet .opp-sub-other button.warn').click(); await p.waitForTimeout(600);
ok('代わりなしの打順は「とばす」と出る', (await p.locator('.opp-gone').count())===1 && (await p.locator('.opp-gone').innerText()).includes('とばす'));
await p.locator('.opp-gone button:has-text("戻った")').click(); await p.waitForTimeout(500);
ok('「戻った」で元に戻る', (await p.locator('.opp-gone').count())===0);
// 相手の打つ人数(全員打ち・9人そろわない相手)
await p.locator('.opp-size button').last().click(); await p.waitForTimeout(400);
ok('相手の打順を10人にできる', (await p.locator('.opp-size').innerText()).includes('10') && (await p.locator('.card .row:has(select) .opp-row-name').count())===10, await p.locator('.opp-size').innerText());
await p.locator('.opp-size button').first().click(); await p.waitForTimeout(400);
ok('9人に戻せる', (await p.locator('.card .row:has(select) .opp-row-name').count())===9, await p.locator('.opp-size').innerText());

// 控えから外せる
await p.keyboard.press('Escape'); await p.waitForTimeout(400);
await p.click('nav button:has-text("オーダー")'); await p.waitForTimeout(500);
const del=p.locator('.opp-bench .row button:has-text("削除")').first();
if(await del.count()){ await del.click(); await p.waitForTimeout(500); }
ok('控えから外せる',(await p.locator('.opp-bench .row').count())===1,String(await p.locator('.opp-bench .row').count()));
ok('横あふれなし',!(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)));
await b.close(); server.kill();
console.log(fail===0?'\n✓ oppbench PASS':`\n✗ oppbench FAIL (${fail})`);
process.exit(fail?1:0);
