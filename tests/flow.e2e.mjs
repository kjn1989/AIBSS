// 試合の流れ e2e: 勝率の線・線分スコアの重ね合わせ・打席の読み取り
// 実行: npm run test:e2e
// 守りたいこと:
//  - 縦軸は勝率(0〜100%)で、50%が互角の線として出ている
//  - 線分スコアの列が、線の回の区切りとぴったり重なっている
//    (等分にすると「5回の列の下が線の5回ではない」表になる)
//  - 打席を押すと、その打席の前と後の勝率が両方読める
//    (差だけだと、その概念を知らない人には何のことか分からない)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4179;
const URL_ = `http://localhost:${PORT}/`;

function resolveChromium() {
  const base = '/opt/pw-browsers';
  const candidates = [path.join(base, 'chromium')];
  for (const d of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    if (d.startsWith('chromium-')) candidates.push(path.join(base, d, 'chrome-linux', 'chrome'));
  }
  for (const c of candidates) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return undefined;
}

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(URL_)).ok) break; } catch { /* まだ起動中 */ }
  await new Promise((r) => setTimeout(r, 500));
}

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'ok' : 'not ok'} - ${name}${cond ? '' : ` :: ${detail}`}`);
  if (!cond) failures++;
};

// 画面が落ちていないか。エラー境界が例外を握るので pageerror では拾えず、
// 「要素が見つからない」という別の顔で出てくる。原因が読めるように名指しする。
let pageRef = null;
const crashGuard = async (where) => {
  if (!pageRef) return false;
  if (await pageRef.locator('.crash').count()) {
    check(`画面が落ちていない (${where})`, false, await pageRef.locator('.crash').innerText());
    return true;
  }
  return false;
};

const browser = await chromium.launch({ executablePath: resolveChromium() });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
  pageRef = page;
  page.on('pageerror', (err) => { console.log('PAGE EXCEPTION:', err.message); failures++; });
  page.on('dialog', (d) => d.accept()); // 手動チェンジの確認

  await page.goto(URL_, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  await page.click('button[aria-label="設定"]');
  await page.waitForTimeout(400);
  const demo = page.locator('button:has-text("デモデータを投入")');
  if (await demo.count()) { await demo.click(); await page.waitForTimeout(400); }
  await page.click('nav button:has-text("スコア入力")');
  await page.waitForTimeout(400);
  await page.click('button:has-text("くわしく")').catch(() => {}); // 既存のテストは1球ごとの記録が前提
  await page.fill('input[placeholder="対戦相手名"]', '流れ確認');
  await page.click('button:has-text("試合開始")');
  await page.waitForTimeout(600);
  const att = page.locator('.sheet').filter({ hasText: '今日のメンバー' });
  if (await att.count()) { await page.click('.sheet-actions button.primary'); await page.waitForTimeout(600); }
  const autoSet = page.locator('button:has-text("登録選手から打順を自動セット")');
  if (await autoSet.count()) { await autoSet.click(); await page.waitForTimeout(400); }

  const play = async (label) => {
    const btn = page.locator(`.result-pad button:has-text("${label}")`).first();
    if (!(await btn.isEnabled().catch(() => false))) return false;
    await btn.click();
    await page.waitForTimeout(300);
    const coach = page.locator('.pad-coach button');
    if (await coach.count()) { await coach.click(); await page.waitForTimeout(150); }
    const f = page.locator('.field-pad button.field-pos').first();
    if (await f.count()) { await f.click(); await page.waitForTimeout(550); }
    const ok = page.locator('.sheet-actions button:has-text("確定")');
    if (await ok.count()) { await ok.click(); await page.waitForTimeout(400); }
    return true;
  };
  const change = async () => { await page.click('button:has-text("手動チェンジ")'); await page.waitForTimeout(600); };

  // 流れタグの成績は「動く前に読めていたか」なので、動く前に押しておかないと
  // 全部「動かず」になり、読めたときの見え方を確かめられない
  await page.click('.flow-tap .ft-up');
  await page.waitForTimeout(400);

  // 打席数の違う回を作る(回ごとに列幅が変わることを見たいので、あえて数を変える)
  for (const l of ['ヒット', 'ヒット', 'ヒット', 'ホームラン', '凡打', '凡打', '凡打']) await play(l);
  await change();
  for (const l of ['凡打', '凡打', '凡打']) await play(l);
  await change();
  for (const l of ['ヒット', 'ヒット', '凡打', '凡打', '凡打']) await play(l);
  await change();

  // こちらは何も起きない場面で押す(「動かず」の見え方を確かめる)
  await page.click('.flow-tap .ft-down');
  await page.waitForTimeout(400);

  await page.click('button:has-text("試合の流れを見る")');
  await page.waitForTimeout(900);
  const sheet = page.locator('.sheet').last();
  check('流れシートが開く', (await sheet.innerText()).includes('試合の流れ'));

  // --- 縦軸は勝率 ---
  const chartTxt = await page.locator('.fv-chart').innerText();
  check('縦軸に100%/50%/0%が出ている',
    chartTxt.includes('100%') && chartTxt.includes('50%') && chartTxt.includes('0%'), chartTxt.slice(0, 200));
  check('勝率だと書いてある', (await sheet.innerText()).includes('勝つ確率'));

  // --- 線分スコアが線と重なっている ---
  const geo = await page.evaluate(() => {
    const svg = document.querySelector('.fv-chart svg');
    const cells = [...document.querySelectorAll('.fvls-row.head .fvls-cell')]
      .map((c) => ({ n: c.textContent, l: c.getBoundingClientRect().left, w: c.getBoundingClientRect().width }));
    // 回の区切りに引いてある縦線(上端から下端まで通っているもの)
    const bounds = [...svg.querySelectorAll('line')]
      .filter((l) => l.getAttribute('y1') === '0' && l.getAttribute('y2') === '132')
      .map((l) => l.getBoundingClientRect().left);
    return { cells, bounds };
  });
  check('線分スコアが回ごとに出ている', geo.cells.length >= 3, `列数=${geo.cells.length}`);
  // 2回目以降の列は、線に引いてある区切りと同じ位置から始まる
  const offBy = geo.cells.slice(1).map((c) => Math.min(...geo.bounds.map((b) => Math.abs(b - c.l))));
  check('列の左端が線の回の区切りと一致する',
    offBy.every((d) => d < 1.5), `ズレ=${offBy.map((d) => d.toFixed(2)).join(', ')}px`);
  // 打席数が違えば列幅も違う(等分になっていない = 線に合わせている証拠)
  const widths = geo.cells.map((c) => c.w);
  check('打席数の多い回ほど列が広い',
    Math.max(...widths) - Math.min(...widths) > 8, widths.map((w) => w.toFixed(1)).join(', '));

  // --- 回の区切り線が上下でつながっている ---
  const divs = await page.evaluate(() => {
    const svg = document.querySelector('.fv-chart svg');
    const bounds = [...svg.querySelectorAll('line')]
      .filter((l) => l.getAttribute('y1') === '0' && l.getAttribute('y2') === '132')
      .map((l) => l.getBoundingClientRect().left);
    // 表の区切りは、セルの左境界線(border-left)の位置 = セルの左端
    const cells = [...document.querySelectorAll('.fvls-row:not(.head) .fvls-cell')].slice(1);
    const borders = cells
      .filter((c) => getComputedStyle(c).borderLeftWidth !== '0px')
      .map((c) => c.getBoundingClientRect().left);
    return { bounds, borders };
  });
  check('表にも回の区切り線が引かれている', divs.borders.length > 0, JSON.stringify(divs));
  const lineGap = divs.borders.map((x) => Math.min(...divs.bounds.map((b) => Math.abs(b - x))));
  check('表の区切り線がグラフの区切りと同じ位置',
    lineGap.every((d) => d < 1.5), `ズレ=${lineGap.map((d) => d.toFixed(2)).join(', ')}px`);

  // --- 回別の安打数も出る(スコアボードと同じ置き方) ---
  const hits = await page.evaluate(() => {
    const row = document.querySelectorAll('.fvls-row:not(.head)')[0]; // 先攻(この試合では自チーム)
    return [...row.querySelectorAll('.fvls-cell')].map((c) => ({
      run: c.querySelector('b')?.textContent || '',
      hit: (c.querySelector('i')?.textContent || '').trim(),
    }));
  });
  check('回別の安打数が出ている', hits.some((h) => h.hit !== ''), JSON.stringify(hits));
  check('1回は4安打(記録どおり)', hits[0]?.hit === '4', JSON.stringify(hits[0]));
  check('三者凡退の回は安打欄が空', hits[1]?.hit === '', JSON.stringify(hits[1]));
  check('得点と安打が別の数字として出ている', hits[0]?.run === '4' && hits[0]?.hit === '4', JSON.stringify(hits[0]));

  // --- 線の形は「大きく動いたところ」と「底」で言う ---
  // 「いちばん良かった」は勝った試合だと必ず最後の打席(勝率100%)になり、
  // 当たり前のことしか言わない
  const peaks = await page.locator('.fv-peaks').innerText();
  check('いちばん良かったは出さない', !peaks.includes('いちばん良かった'), peaks);
  check('1打席で動いた最大幅を上下とも出す',
    /1打席で動いた最大幅 ↑ \+\d+%（.+?） ↓ −\d+%（.+?）/.test(peaks.replace(/\n/g, ' ')), peaks);
  check('いちばん苦しかったところは残す', peaks.includes('いちばん苦しかった'), peaks);
  // 決着した打席(勝率ちょうど100%/0%)を底にしない
  const lowV = peaks.match(/いちばん苦しかったのは .+?（勝率 (\d+)%）/);
  check('底が0%になっていない', !!lowV && Number(lowV[1]) > 0, peaks);

  // --- 点差の内訳が勝率と読み違えられない ---
  // すぐ上に「勝率 7%」が並ぶので、この%が何の割合かを見出しと実数で示す
  const leadTxt = await page.locator('.fv-now').innerText();
  check('点差の内訳だと見出しに書いてある', leadTxt.includes('点差の内訳'), leadTxt);
  check('割合に打席数が添えてある', /\d+打席/.test(leadTxt), leadTxt);
  check('勝率とは別だと書いてある', leadTxt.includes('上の勝率とは別'), leadTxt);
  const tiles = await page.evaluate(() => [...document.querySelectorAll('.fv-lead > span')]
    .map((x) => ({ pct: x.querySelector('b')?.textContent, pa: x.querySelector('u')?.textContent })));
  check('3つとも割合と打席数の両方が出ている',
    tiles.length === 3 && tiles.every((x) => /%$/.test(x.pct || '') && /打席$/.test(x.pa || '')),
    JSON.stringify(tiles));

  // --- 打席を押すと前後の勝率が読める ---
  const box = await page.locator('.fv-chart svg').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.waitForTimeout(400);
  const read = await page.locator('.fv-read').innerText();
  check('押した打席の内容が出る', read.includes('回'), read);
  check('前と後の勝率が両方出ている', (read.match(/\d+%/g) || []).length >= 2, read);
  check('勝率だと分かる言葉が付いている', read.includes('勝率'), read);

  // --- 大きく動いたところに「誰が何をしたか」が出る ---
  // 「5打席で25%→44%」だけでは、あとから試合を思い出せない
  const swingTxt = await page.locator('.sheet .fv-swings').innerText();
  check('大きく動いた区間が出ている', swingTxt.includes('勝率'), swingTxt.slice(0, 200));

  // 見出し(回・勝率)と文章は縦に積む。横並びのままだと文章が1文字ずつ折り返る
  const stacked = await page.evaluate(() => {
    const row = document.querySelector('.sheet .fv-swing');
    const head = row?.querySelector('.fv-swing-head');
    const story = row?.querySelector('.fv-story');
    if (!head || !story) return null;
    const h = head.getBoundingClientRect();
    const b = story.getBoundingClientRect();
    return { below: b.top >= h.bottom - 1, storyW: b.width, rowW: row.getBoundingClientRect().width };
  });
  check('文章は見出しの下に置かれている', stacked?.below === true, JSON.stringify(stacked));
  check('文章が横に潰れていない', stacked && stacked.storyW > stacked.rowW * 0.7, JSON.stringify(stacked));

  // --- 区間のできごとが文章で出て、記録員が書き直せる ---
  const story = page.locator('.sheet .fv-story').first();
  check('区間の文章が出ている', (await story.count()) === 1);
  const draft = await story.locator('p').first().innerText();
  // 回と勝率は左の欄に出ているので、文章では繰り返さない
  check('回と勝率を繰り返していない',
    !draft.includes('勝率') && !draft.includes('打席で') && !/^\d+回/.test(draft), draft);
  check('選手名と結果が入っている', draft.length > 6 && draft.includes('。'), draft);
  check('打順も入っている', /\d+番・/.test(draft), draft);
  // 回をまたぐと2つの打線が続けて出てくる。どちらの打者かが分からないと読めない
  check('どちらのチームの打者か分かる', /(は|の)\d+番・/.test(draft), draft);
  check('i18nのキー名が漏れていない', !draft.includes('nr.'), draft);
  check('下書きだと明示している',
    (await story.locator('.fv-story-tag').innerText()).includes('下書き'),
    await story.locator('.fv-story-tag').innerText());

  // 書き直す → 保存すると、記録員の文として残る
  await story.locator('button:has-text("書き直す")').click();
  await page.waitForTimeout(300);
  await story.locator('textarea').fill('ベンチが静かになった回。相手の代えどきが遅れた。');
  await story.locator('button:has-text("保存")').click();
  await page.waitForTimeout(500);
  const after = await story.locator('p').first().innerText();
  check('書いた文が残る', after.includes('ベンチが静かになった'), after);
  check('記録員の文だと分かる',
    (await story.locator('.fv-story-tag').innerText()).includes('記録員'),
    await story.locator('.fv-story-tag').innerText());

  // 下書きに戻せる
  await story.locator('button:has-text("書き直す")').click();
  await page.waitForTimeout(300);
  await story.locator('button:has-text("下書きに戻す")').click();
  await page.waitForTimeout(500);
  const back = await story.locator('p').first().innerText();
  check('下書きに戻せる', back === draft, `${back} / ${draft}`);
  check('札も下書きに戻る',
    (await story.locator('.fv-story-tag').innerText()).includes('下書き'));

  // --- 確度と大きさ。分母が違うが、順番に読む鎖になっているか ---
  const rates = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .fv-rate')].map((el) => ({
      name: el.querySelector('b')?.textContent,
      v: el.querySelector('.v')?.textContent,
      note: el.querySelector('.n')?.textContent,
    })));
  check('確度と幅が並んでいる', rates.length === 2, JSON.stringify(rates));
  check('片方は確度', rates[0]?.name?.includes('確度'), JSON.stringify(rates));
  check('もう片方は動いた幅', rates[1]?.name?.includes('動いた最大幅'), JSON.stringify(rates));
  // 分母が見えないと「.500」が何のうちの半分なのか分からない
  // 打率と同じ .500 を主にし、分数は裏取りとして後ろに小さく添える
  check('確度は率が先、分数が後ろ',
    /^(1\.000|\.\d{3})\s*\d+\/\d+$/.test((rates[0]?.v || '').trim()), JSON.stringify(rates));
  // 実際にあった場面をそのまま出す。五分に揃えて言い直していた頃は、
  // 平均64%の読みが「五分 → 114%」になっていた
  // 実際にあった場面の勝率と、その符号つきの幅
  check('幅は実際の場面の勝率で出ている',
    /^\s*\d+%\s*→\s*\d+%\s*[+−]\d+%\s*$/.test(rates[1]?.v || ''), JSON.stringify(rates));
  check('勝率が100%を超えない',
    ((rates[1]?.v || '').match(/(\d+)%/g) || []).every((x) => Number(x.replace('%', '')) <= 100),
    JSON.stringify(rates));

  const sheetTxt = await page.locator('.sheet').last().innerText();
  const tagRowsForSize = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .fv-tag')].map((el) => ({
      vd: el.querySelector('.vd')?.textContent,
      mv: el.querySelector('.fv-tag-move .mv')?.textContent,
    })));
  // 2つの関係を鎖で言い切る。並べただけだと、どちらを見ればいいのか分からない
  check('押した→読めた→動いた の順で繋いである',
    /押した\d+回 → 読めた\d+回（\.\d+）→ そのとき勝つ確率は平均\d+%動いた/.test(sheetTxt),
    sheetTxt.slice(0, 400));
  check('幅の分母を書いてある',
    sheetTxt.includes('幅の分母は「読めた回数」'), sheetTxt.slice(0, 400));
  // 言い直しをやめたので、五分起点の説明はもう出ない
  check('五分に揃える説明は無くなっている', !sheetTxt.includes('五分の勝負に揃えて'), sheetTxt.slice(0, 600));
  check('どの場面かがタイルに書いてある',
    /回(表|裏)。読めた中でいちばん大きかった場面/.test(rates[1]?.note || ''), JSON.stringify(rates));
  check('平均は下に小さく残す', /読めた\d+回の平均は\d+%でした/.test(sheetTxt), sheetTxt.slice(0, 600));
  // タイルの数字が、その打席の行にある勝率とそのまま一致すること
  const readRows = tagRowsForSize.filter((r) => r.vd === '読めた');
  check('タイルの数字が打席の行と一致する',
    readRows.length === 1
      && (rates[1]?.v || '').replace(/\s/g, '').startsWith((readRows[0].mv || '').replace(/\s/g, '')),
    JSON.stringify({ tile: rates[1]?.v, row: readRows[0]?.mv }));
  // 押していない動きを率にすると「感じたときだけでOK」と矛盾する。事実として置く
  check('押していない動きで下がらないと書いてある',
    sheetTxt.includes('成績は下がりません'), sheetTxt.slice(0, 400));

  // 大きさは読めた回数で割る。押した回数で割ると読めなかった回に薄められる
  const chain = sheetTxt.match(/押した(\d+)回 → 読めた(\d+)回（\.(\d+)）→ そのとき勝つ確率は平均(\d+)%/);
  const rowMoves = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .fv-tag')]
      .filter((el) => el.querySelector('.vd')?.textContent === '読めた')
      .map((el) => Number((el.querySelector('.fv-tag-move .am')?.textContent || '').match(/(\d+)/)?.[1] || 0)));
  check('平均が読めた回の平均と一致する', !!chain && rowMoves.length > 0
    && Math.abs(Number(chain[4]) - rowMoves.reduce((a, b) => a + b, 0) / rowMoves.length) <= 1,
    JSON.stringify({ chain: chain && chain[0], rowMoves }));
  check('幅は押した回数では割っていない', !!chain
    && Number(chain[1]) !== Number(chain[2])
    && Math.abs(Number(chain[4]) - rowMoves.reduce((a, b) => a + b, 0) / Number(chain[1])) > 1,
    JSON.stringify({ chain: chain && chain[0], rowMoves }));

  // --- タグ1つずつに「押した後の勝率の上下」が出ている ---
  const tagRows = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .fv-tag')].map((el) => ({
      vd: el.querySelector('.vd')?.textContent,
      mv: el.querySelector('.fv-tag-move .mv')?.textContent,
      am: el.querySelector('.fv-tag-move .am')?.textContent || '',
      wt: el.querySelector('.fv-tag-move .wt')?.textContent || '',
    })));
  check('押したタグが並んでいる', tagRows.length >= 2, JSON.stringify(tagRows));
  check('どのタグにも押した後の勝率が出ている',
    tagRows.length > 0 && tagRows.every((r) => /\d+% → \d+%/.test(r.mv || '')), JSON.stringify(tagRows));

  const preRows = tagRows.filter((r) => r.vd === '読めた');
  check('読めたタグがある(見え方を確かめるため)', preRows.length > 0, JSON.stringify(tagRows));
  // 符号ではなく言葉で書く。「+25pt」だと、下がったのが正解のときに上がって見える
  // 「流れ切れた」が読めたときは勝つ確率が下がる。符号もそれに合わせる
  check('動いた幅が符号つきで出ている',
    preRows.every((r) => /^[+−]\d+%$/.test((r.am || '').trim())), JSON.stringify(preRows));
  check('符号が勝率の実数と食い違わない',
    preRows.every((r) => {
      const m = (r.mv || '').match(/(\d+)% → (\d+)%/);
      if (!m) return false;
      return r.am.trim().startsWith('+') ? Number(m[2]) > Number(m[1]) : Number(m[2]) < Number(m[1]);
    }), JSON.stringify(preRows));
  // 勝率が動いた中身を実際の記録で言う。数字だけだと何が起きたのか読めない
  check('何が起きて動いたかが書いてある',
    preRows.every((r) => /安打|得点|四死球|抑えた/.test(r.wt || '')), JSON.stringify(preRows));
  // 動かなかったタグに上げ下げを書くと、当たったように見える
  const missRows = tagRows.filter((r) => r.vd === '動かず');
  check('動かなかったタグには上げ下げを書かない',
    missRows.length > 0 && missRows.every((r) => !r.am), JSON.stringify(missRows));

  // --- 相手との力の差 ---
  // 設定の確かめ方は「30%と入れたらチャートが30%から始まる」の一点。
  // ここが合っていないと、倍率がどこから来たのか誰にも確かめられない
  const gapChips = page.locator('.sheet .gap-chip');
  check('5段階のチップが出ている', (await gapChips.count()) === 5, String(await gapChips.count()));
  const gapNames = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .gap-chip b')].map((b) => b.textContent));
  check('胸を借りる〜胸を貸すの5つ',
    ['胸を借りる', '挑戦', '互角', '受けて立つ', '胸を貸す'].every((n) => gapNames.includes(n)),
    JSON.stringify(gapNames));
  const gapSubs = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .gap-chip i')].map((b) => b.textContent.replace(/\u200b/g, '')).join('|')); // 行を変えてよい所の印は数えない
  check('10回中何回かが併記されている', gapSubs.includes('10回中3回') && gapSubs.includes('10回中7回'), gapSubs);

  // 互角のあいだは開始線が無い(50%の線と重なるので引いていない)
  const beforeLine = await page.evaluate(() => document.querySelector('.fv-chart').innerHTML.includes('開始時'));
  check('互角なら開始線は出ない', !beforeLine);

  await page.locator('.sheet .gap-chip:has-text("挑戦")').click();
  await page.waitForTimeout(900);
  const gapTxt = await page.locator('.sheet .fv-gap').innerText();
  check('選んだ段階と開始時の勝率が出る', gapTxt.includes('挑戦') && gapTxt.includes('30%'), gapTxt);
  check('解けた倍率も出ている', /×\d\.\d{3}/.test(gapTxt), gapTxt);

  const lineTxt = await page.locator('.fv-chart').innerText();
  check('チャートに開始時の水準線が出る', lineTxt.includes('開始時 30%'), lineTxt.slice(0, 300));

  // 線の左端(プレイボール直後)が、設定した30%のあたりから始まっていること
  const startY = await page.evaluate(() => {
    const svg = document.querySelector('.fv-chart svg');
    const vb = svg.viewBox.baseVal;
    const path = [...svg.querySelectorAll('path')].find((p) => (p.getAttribute('d') || '').startsWith('M'));
    const m = /^M([\d.]+),([\d.]+)/.exec(path.getAttribute('d'));
    // y は 0=100%, H=0%。H は viewBox 高からラベル余白を引いた値だが、
    // ここでは 50% の線(実線)の y を基準にして割り出す
    // 50%の線だけ実線(dasharray '0')で引いてある
    const solid = [...svg.querySelectorAll('line')].find((l) => l.getAttribute('stroke-dasharray') === '0');
    return { y: Number(m[2]), half: Number(solid.getAttribute('y1')), vb: vb.height };
  });
  // 50%が half、0%が 2*half。開始が30%なら y は half*1.4 のあたり
  check('線の出発点が30%のあたりにある',
    Math.abs(startY.y - startY.half * 1.4) < startY.half * 0.25,
    JSON.stringify(startY));

  // --- ヒートマップ ---
  await page.locator('.sheet button:has-text("期待得点・期待失点表")').click();
  await page.waitForTimeout(900);
  const hm = page.locator('.sheet:has-text("期待得点・期待失点表")').last();
  check('ヒートマップが開く', (await hm.count()) >= 1);
  const hmCells = hm.locator('.hm-cell');
  check('24マスある', (await hmCells.count()) === 24, String(await hmCells.count()));
  const hmTxt = await hm.innerText();
  check('攻撃時と守備時に分かれている', hmTxt.includes('攻撃時') && hmTxt.includes('守備時'), hmTxt.slice(0, 400));
  check('倍率の出どころを書いている', hmTxt.includes('二分探索') && hmTxt.includes('30%'), hmTxt.slice(0, 1600));
  check('していないことを並べている', hmTxt.includes('していないこと'), hmTxt.slice(-900));
  // 倍率の根拠だけ書いて土台の出どころが抜けていると、色の付いた数字が宙に浮く
  check('土台の出どころが書いてある', hmTxt.includes('この表はどこから来ているか'), hmTxt.slice(-1800));
  check('出どころを名指ししている', hmTxt.includes('baseball.piupapp.com'), hmTxt.slice(-1800));
  check('自チームの実測割合も出ている', /自前の割合\s*\d+%/.test(hmTxt), hmTxt.slice(-1800));
  // 土台の高さは自分たちの記録に合わせて動く。書かずに数字だけ出すと、
  // 「NPBの表を使っている」という説明と画面の値が食い違う
  check('土台の高さを合わせていると書いてある', /いまの倍率 ×[\d.]+/.test(hmTxt), hmTxt.slice(-1800));
  check('倍率の出どころ(半回数と得点)も出ている', /記録した \d+ 半回で \d+ 点/.test(hmTxt), hmTxt.slice(-1800));
  check('四死球・失策は持っていないと明言している', hmTxt.includes('失策'), hmTxt.slice(-900));
  check('通算は互角基準だと書いてある', hmTxt.includes('互角（50%）'), hmTxt.slice(-600));

  // 攻撃時は下がり、守備時は上がる
  const offVals = await hm.locator('.hm-cell').allInnerTexts();
  await hm.locator('.toggle-row button:has-text("守備時")').click();
  await page.waitForTimeout(500);
  const defVals = await hm.locator('.hm-cell').allInnerTexts();
  const lower = offVals.every((v, i) => Number(v) <= Number(defVals[i]));
  check('攻撃時のほうが守備時より低い(格上が相手なので)', lower,
    JSON.stringify([offVals.slice(0, 4), defVals.slice(0, 4)]));

  await hm.locator('.hm-cell').first().click();
  await page.waitForTimeout(400);
  check('マスを押すと数字が読める', (await hm.locator('.hm-read').innerText()).includes('点'),
    await hm.locator('.hm-read').innerText());
  // --- 24マスが1画面に収まっていること ---
  // 横スクロールにすると右端の「満塁」がいつも隠れる。いちばん見たいマスなので、
  // 縮めてでも全部見せる。グリッドの子に min-width:0 が無いと右端が切れる
  const layout = await page.evaluate(() => {
    const wrap = document.querySelector('.hm-wrap');
    const cells = [...document.querySelectorAll('.hm-cell')];
    const labs = [...document.querySelectorAll('.hm-collab')];
    const clip = (el) => el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5;
    let overlap = 0;
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i].getBoundingClientRect();
      for (let j = i + 1; j < cells.length; j++) {
        const c = cells[j].getBoundingClientRect();
        if (a.right > c.left + 0.5 && c.right > a.left + 0.5
          && a.bottom > c.top + 0.5 && c.bottom > a.top + 0.5) overlap += 1;
      }
    }
    return {
      page: document.documentElement.scrollWidth - window.innerWidth,
      wrapScroll: wrap ? wrap.scrollWidth - wrap.clientWidth : -1,
      clipped: cells.filter(clip).map((c) => c.textContent),
      labClipped: labs.filter(clip).map((c) => c.textContent),
      overlap,
    };
  });
  check('ヒートマップも横あふれなし', layout.page <= 1, JSON.stringify(layout));
  check('横スクロールせずに24マス入る', layout.wrapScroll === 0, String(layout.wrapScroll));
  check('マスの数字が切れていない', layout.clipped.length === 0, JSON.stringify(layout.clipped));
  check('列見出しが切れていない', layout.labClipped.length === 0, JSON.stringify(layout.labClipped));
  check('マスどうしが重なっていない', layout.overlap === 0, String(layout.overlap));
  await hm.locator('.sheet-actions button:has-text("閉じる")').click();
  await page.waitForTimeout(500);

  // 互角に戻して、あとの検査に影響を残さない
  await page.locator('.sheet .gap-chip:has-text("互角")').click();
  await page.waitForTimeout(700);

  // --- 成績タブに勝利貢献・得点貢献が出る ---
  await page.locator('.sheet button:has-text("閉じる")').last().click();
  await page.waitForTimeout(500);
  await page.click('nav button:has-text("成績")');
  await page.waitForTimeout(1200);
  const cc = page.locator('.card').filter({ has: page.locator('.cc-table, .toggle-row') }).filter({ hasText: '勝利貢献' }).first();
  check('勝利貢献のカードが出る', (await cc.count()) === 1);
  const ccTxt = await cc.innerText();
  check('勝利貢献と得点貢献を並べている',
    ccTxt.includes('勝利貢献') && ccTxt.includes('得点貢献'), ccTxt.slice(0, 200));
  check('WARを出していない理由を書いてある', ccTxt.includes('WAR'), ccTxt.slice(-300));
  const ccRows = await page.evaluate(() => [...document.querySelectorAll('.cc-table tbody tr')]
    .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent)));
  check('打者が並んでいる', ccRows.length > 0, JSON.stringify(ccRows));
  check('勝利貢献が大きい順', ccRows.every((r, i) => i === 0
    || parseFloat(String(ccRows[i - 1][1]).replace('−', '-')) >= parseFloat(String(r[1]).replace('−', '-'))),
    JSON.stringify(ccRows.map((r) => r[1])));
  // 投手側に切り替えられる。この試合は守備を記録していないので、
  // 空の表ではなく「記録が無い」と言う(0.00 が並ぶと記録済みに見える)
  await cc.locator('button:has-text("投手")').click();
  await page.waitForTimeout(500);
  const pitTxt = await cc.innerText();
  check('投手側に切り替わる', pitTxt.includes('まだ記録がありません'), pitTxt.slice(0, 300));
  // 同じ列でも打者と投手で意味が反転する。見出しも説明も切り替わっていること
  check('投手側は「防いだ失点」と言い換えている', pitTxt.includes('防いだ失点'), pitTxt.slice(0, 300));
  check('投手側の説明は防御率から入る', pitTxt.includes('防御率'), pitTxt.slice(0, 300));
  check('投手側は0が「場面どおり」だと書いてある', pitTxt.includes('場面どおり'), pitTxt.slice(-500));
  check('切り替えたら打者の表は消えている', (await page.locator('.cc-table tbody tr').count()) === 0);

  // --- 24通りの表の解説が開ける ---
  // 数字の土台になっている表を見せずに値だけ出すと、当たっているか誰も確かめられない
  await cc.locator('button:has-text("打者")').click();
  await page.waitForTimeout(300);
  await cc.locator('button:has-text("期待得点・期待失点とは")').click();
  await page.waitForTimeout(800);
  const ret = page.locator('.sheet:has-text("期待得点・期待失点とは")');
  check('解説シートが開く', (await ret.count()) >= 1);
  const cells = await page.evaluate(() =>
    [...document.querySelectorAll('.ret-table tbody tr')].map((tr) => tr.querySelectorAll('td.num').length));
  check('24通りが並んでいる', cells.length === 8 && cells.every((c) => c === 3),
    `行=${cells.length} 列=${JSON.stringify(cells)}`);
  const retTxt = await ret.innerText();
  check('走者なしから満塁まで全部ある',
    ['走者なし', '一塁', '二塁', '三塁', '一二塁', '一三塁', '二三塁', '満塁'].every((x) => retTxt.includes(x)),
    retTxt.slice(0, 400));
  check('期待得点と期待失点が同じ表だと書いてある', retTxt.includes('同じ表'), retTxt.slice(0, 600));
  check('打席の数え方(式)が書いてある', retTxt.includes('打席前の期待得点'), retTxt.slice(0, 900));
  check('回数を併記している', /\d+回/.test(retTxt), retTxt.slice(0, 400));
  // 走者が進むほど・アウトが少ないほど期待値は高い(表が壊れていないこと)
  const grid = await page.evaluate(() =>
    [...document.querySelectorAll('.ret-table tbody tr')]
      .map((tr) => [...tr.querySelectorAll('td.num b')].map((b) => parseFloat(b.textContent))));
  check('アウトが増えるほど期待値は下がる',
    grid.every((row) => row[0] > row[1] && row[1] > row[2]), JSON.stringify(grid));
  check('走者なしより満塁のほうが高い', grid[7][0] > grid[0][0], JSON.stringify([grid[0][0], grid[7][0]]));
  const retOver = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('解説シートも横あふれなし', !retOver);
  await ret.locator('.sheet-actions button:has-text("閉じる")').click();
  await page.waitForTimeout(500);

  // --- 勝率の作り方も、出どころの札つきで開ける ---
  // 数値は根拠が書いていないと嘘くさくなる。どこが実測でどこが借り物かを言い切ること
  await cc.locator('button:has-text("勝率はどう出している")').click();
  await page.waitForTimeout(800);
  const wes = page.locator('.sheet:has-text("勝率の作り方")');
  check('勝率の解説シートが開く', (await wes.count()) >= 1);
  const weTxt = await wes.innerText();
  check('実測は1段だけだと最初に言っている', weTxt.includes('実測なのは1段だけ'), weTxt.slice(0, 300));
  check('自チームの実測ではないと明言している', weTxt.includes('あなたのチームの実測ではない'), weTxt.slice(0, 1600));
  check('設計上の選択だと明言している', weTxt.includes('設計上の選択'), weTxt.slice(0, 1200));
  check('土台の出どころを名指ししている', weTxt.includes('baseball.piupapp.com'), weTxt.slice(0, 1600));
  check('土台の対象と期間を書いてある', weTxt.includes('NPB') && weTxt.includes('2023'), weTxt.slice(0, 1600));
  // Σ を式のまま置いても伝わらない。実際の確率で1行ずつ足して見せ、
  // 最後にモデルの答えと突き合わせる
  check('Σを1行ずつ追える表がある', weTxt.includes('起こりうる場合を全部足す'), weTxt.slice(0, 400));
  const sigRows = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .sig-table')].map((t) => t.querySelectorAll('tbody tr').length));
  check('2つの例が出ている', sigRows.length === 2, JSON.stringify(sigRows));
  check('どちらも合計行まである', sigRows.every((n) => n >= 5), JSON.stringify(sigRows));
  // 手で足した合計と、モデルの答えが一致していること
  const sums = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .sig-sum td.num b')].map((b) => b.textContent));
  const checks = [...weTxt.matchAll(/モデルが出す値も ([\d.]+)%/g)].map((m) => m[1] + '%');
  check('手計算とモデルが一致している',
    sums.length === 2 && checks.length === 2 && sums[0] === checks[0] && sums[1] === checks[1],
    JSON.stringify({ sums, checks }));
  check('±の意味を書いてある', weTxt.includes('± は何か'), weTxt.slice(0, 2500));
  check('平均だけでは足りない理由を書いてある', weTxt.includes('平均ではなく確率の表が要る'), weTxt.slice(0, 3000));

  check('していないことを並べている', weTxt.includes('この計算がしていないこと'), weTxt.slice(-800));
  check('チーム力を持っていないと書いてある', weTxt.includes('チームの強さも投手の質も持っていない'), weTxt.slice(-800));
  // 出どころの札が実際に付いていること
  const badges = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .src-badge')].map((b) => b.textContent));
  check('出どころの札が付いている', badges.length >= 5, JSON.stringify(badges));
  check('自チーム実測とNPB実測の札を区別している',
    badges.some((b) => b.includes('自チーム実測')) && badges.some((b) => b.includes('自チームではない')),
    JSON.stringify(badges));
  // 1点以上入る確率の表が24通り出ている
  const probRows = await page.evaluate(() =>
    [...document.querySelectorAll('.sheet .ret-table tbody tr')].map((tr) => tr.querySelectorAll('td.num').length));
  check('「1点以上入る確率」も24通り出ている',
    probRows.length === 8 && probRows.every((c) => c === 3), JSON.stringify(probRows));
  const weOver = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('勝率の解説も横あふれなし', !weOver);
  await wes.locator('.sheet-actions button:has-text("閉じる")').click();
  await page.waitForTimeout(500);

  // --- 横あふれなし ---
  const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('横あふれなし', !over);

} catch (e) {
  // 要素が見つからない失敗は、たいてい画面が落ちている。
  // エラー境界が例外を握るので pageerror では拾えず、原因が読めなくなる
  await crashGuard('例外時').catch(() => {});
  console.log('EXCEPTION:', e && e.message);
  failures++;
} finally {
  await browser.close();
  server.kill();
}

console.log(failures === 0 ? '\n✓ flow PASS' : `\n✗ flow FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
