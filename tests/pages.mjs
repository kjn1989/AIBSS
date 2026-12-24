// アプリに同梱する読みもの(はじめかた・使い方ガイド・サポート・プライバシーポリシー)が、いつも正しい状態にあること。
// この5枚は、アプリの部品ではないので、文言やボタンを変えても壊れたことに気づけない。
// 実際に起きたこと: 英語のガイドのリンク先が、ほかの人には開けないページのまま3か月たっていた。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MESSAGES } from '../src/lib/i18n.js';
import { guidePage, PUBLIC_WEB_URL } from '../src/lib/webOrigin.js';

const pub = (p) => new URL(`../public/${p}`, import.meta.url);
const read = (p) => fs.readFileSync(pub(p), 'utf8');
const PAGES = ['start.html', 'guide.html', 'guide-en.html', 'support.html', 'privacy.html'];
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();

test('リンク先が全部ある。よそのサイトの部品やページに頼らない', () => {
  for (const p of PAGES) {
    const html = read(p);
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const [, url] of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      if (url.startsWith('mailto:')) continue;
      if (url.startsWith('#')) { assert.ok(ids.has(url.slice(1)), `${p}: ${url} の行き先が無い`); continue; }
      const m = /^\.\/([\w-]+\.(?:html|webp))?(?:#([\w-]+))?$/.exec(url);
      assert.ok(m, `${p}: よそへのリンク ${url}`);
      if (m[1]) assert.ok(fs.existsSync(pub(m[1])), `${p}: ${url} が無い`);
      if (m[2]) assert.match(read(m[1]), new RegExp(`\\sid="${m[2]}"`), `${p}: ${url} の行き先が無い`);
    }
    assert.doesNotMatch(html, /url\(\s*['"]?(?:https?:)?\/\/|@import|claude\.ai/, `${p}: 電波が無いと崩れる`);
  }
});

test('どのページにも、アプリへ戻る道がいつも見えている(時計の下に隠れない)', () => {
  for (const p of PAGES) {
    const html = read(p);
    assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/, p);
    assert.match(html, /<nav class="topbar"[^>]*>\s*<a href="\.\/">← /, p);
    assert.match(html, /\.topbar \{[^}]*position: sticky[^}]*padding: env\(safe-area-inset-top/, p);
  }
});

test('ページを足したら、上の検査にも、圏外で開けるようにしまう一覧にも入れる', () => {
  const files = fs.readdirSync(pub('')).filter((f) => /\.(html|webmanifest|png|svg|webp)$/.test(f));
  assert.deepEqual(files.filter((f) => f.endsWith('.html')).sort(), [...PAGES].sort());
  const kept = [.../const EXTRA = \[([^;]*)\];/.exec(read('sw.js'))[1].matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(kept.sort(), files.sort(), 'sw.js の EXTRA');
});

test('アプリとチームへの案内から開くガイドは、その人の言葉のもの', () => {
  assert.equal(guidePage('ja'), 'guide.html');
  assert.equal(guidePage('en'), 'guide-en.html');
  assert.match(read('guide.html'), /<html lang="ja">/);
  assert.match(read('guide-en.html'), /<html lang="en">/);
  assert.match(PUBLIC_WEB_URL, /^https:\/\/[^/]+\/$/, 'ファイル名をそのまま続けられる形');
});

// ボタンと同じ形で書いてあるが、ボタンではないもの(スコアの記号と、入力の例)
const EXAMPLES = new Set(['右安', '1B', '遊ゴ', 'SS GO', '+チーム名']);
test('ガイドに書いたボタンの名前が、いまのアプリにある', () => {
  const norm = (s) => s.normalize('NFKC').replace(/[\p{Extended_Pictographic}\uFE0F\s]/gu, '').toLowerCase();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [p, lang, few] of [['guide.html', 'ja', 60], ['guide-en.html', 'en', 60], ['start.html', 'ja', 9]]) {
    const words = Object.values(MESSAGES[lang]).map(norm);
    const all = words.join('\n');
    // {name} のような差し込みのある文言は、どんな言葉が入っても合うものとして見る
    const shapes = words.filter((w) => /\{\w+\}/.test(w) && w.replace(/\{\w+\}/g, '').length >= 2)
      .map((w) => new RegExp(`^${w.split(/\{\w+\}/).map(esc).join('.+')}$`));
    const labels = [...new Set([...read(p).matchAll(/<span class="kbd[^"]*">(.*?)<\/span>/gs)].map((m) => text(m[1])))].filter((l) => l && !EXAMPLES.has(l));
    assert.ok(labels.length >= few, `${p}: 読み取れた名前が少なすぎる ${labels.length}`);
    const gone = labels.flatMap((l) => l.split('→')).map((l) => l.trim())
      .filter((l) => { const q = norm(l); return q && !all.includes(q) && !shapes.some((r) => r.test(q)); });
    assert.deepEqual(gone, [], `${p}: 文言が変わったら、ガイドも直す`);
  }
});

test('記録係に送る文から開く「はじめかた」がある。写真は本当の大きさで書いてあり、電波が弱くても重くない', async () => {
  const { buildTeamKit } = await import('../src/lib/teamKit.js');
  const link = /https:\/\/\S+\/(start\.html)\S*/.exec(buildTeamKit({ team: 'T', joinUrl: 'https://x/#join=J', lang: 'ja' }).scorer);
  assert.ok(link && link[0].startsWith(PUBLIC_WEB_URL), link?.[0]);
  const html = read(link[1]);
  const pics = [...html.matchAll(/<img src="\.\/([^"]+)" width="(\d+)" height="(\d+)" alt="([^"]+)"/g)];
  assert.equal(pics.length, 5);
  assert.equal(pics.length, [...html.matchAll(/<img /g)].length, '大きさと、写真の説明を全部に書く');
  for (const [, f, w, h, alt] of pics) {
    const b = fs.readFileSync(pub(f));
    assert.ok(b.length < 80 * 1024, `${f}: ${b.length}`);
    assert.equal(b.toString('latin1', 8, 16), 'WEBPVP8X', f);
    // 絵の中に書いてある大きさ(VP8X の先頭)と、ページに書いた大きさが同じ。違うと、読み込んだときに文がずれる
    assert.deepEqual([b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1], [Number(w), Number(h)], f);
    assert.ok(alt.length > 10, f);
  }
  // まだ決まっていないことを書かない
  assert.doesNotMatch(text(html), /ずっと無料|お試し版|ベータ|年末|1月|近日/);
});
