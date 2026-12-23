// ストア申請の材料(文面・画像・設定)が、いつも出せる状態にあること。npm run store:check の中身と同じものを見る
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { check, readBlocks, EXPECTED } from '../scripts/check-store-ready.mjs';
import { withContact } from '../scripts/set-contact.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('申請の材料に、直さないと送れない所が無い', async () => {
  const bad = (await check({ online: false })).filter((r) => r.mark === '✗');
  assert.deepEqual(bad.map((r) => `${r.text} ${r.how}`), []);
});

test('文面: 値段・ほかのサービスの名前・対応していないものを書いていない', () => {
  const blocks = readBlocks(read('docs/app-store-listing.md'));
  assert.deepEqual(blocks.map((b) => b.id).sort(), [...EXPECTED].sort());
  for (const b of blocks.filter((x) => !x.id.endsWith('.review'))) {
    assert.doesNotMatch(b.text, /無料|0円|\bfree\b|instagram|早稲田|大谷|最高|no\.? ?1\b|日本一/i, b.id);
    assert.doesNotMatch(b.text, /LINE|X\(|Twitter/, b.id); // 「勝つ確率の line」と混ざるので、大文字だけ
    // ソフトボールは「ルールの型」まで。投手以外に付くDH(DP/FLEX)と10人目の守備位置の名前が無いので、
    // ルールの話のほかでは書かない(検索キーワードにも入れない)
    for (const l of b.text.split('\n')) if (/ソフトボール|softball/i.test(l)) assert.match(l, /ルールの型|rule presets/i, `${b.id}: ${l}`);
  }
});

test('連絡先: 日本語と英語の両方に入り、注意書きだけが消える。やり直しもできる', () => {
  for (const p of ['public/privacy.html', 'public/support.html']) {
    const html = read(p);
    const warn = (html.match(/class="box warn"/g) || []).length;
    const once = withContact(html, 'help@example.com', '山田 & 太郎');
    if (/〔問い合わせ用メールアドレス〕/.test(html)) {
      assert.equal((once.match(/class="box warn"/g) || []).length, warn - 2, '消えるのは「連絡先が未設定」の2つだけ');
      assert.equal((once.match(/href="mailto:help@example\.com"/g) || []).length, 2);
    }
    assert.doesNotMatch(once, /未設定です|No contact address yet|contact email address\]/);
    const twice = withContact(once, 'new@example.com', '別の名前');
    assert.doesNotMatch(twice, /help@example\.com|山田/);
    assert.match(twice, /href="mailto:new@example\.com"/);
  }
  const priv = withContact(read('public/privacy.html'), 'a@example.com', '山田 & 太郎');
  assert.equal((priv.match(/<span class="operator">山田 &amp; 太郎<\/span>/g) || []).length, 2);
  assert.match(priv, /operated by <span class="operator-en">山田 &amp; 太郎<\/span>/);
});

test('審査の説明に書いたボタンや見出しの名前が、アプリの中にある', () => {
  const dict = read('src/lib/i18n.js');
  const review = readBlocks(read('docs/app-store-listing.md')).find((b) => b.id === 'en.review').text;
  const labels = [...review.matchAll(/"([^"\n]+)"/g)].map((m) => m[1]);
  assert.ok(labels.length >= 15, `読み取れた名前が少なすぎる: ${labels.length}`);
  assert.deepEqual(labels.filter((l) => !dict.includes(l)), [], '文言が変わったら、審査の説明も直す');
});
