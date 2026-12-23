// 古い iPhone でも動くこと。
// アプリ版は iOS 15.0 から入れられる(ios/App/App.xcodeproj の IPHONEOS_DEPLOYMENT_TARGET)。
// それより新しい書き方が1つ混ざるだけで、古い機種では画面が真っ白になる。手元の機種では気づけないので、
// ここで止める。使いたいときは、無い機種での動きを書いたうえで OK に理由を足す。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.jsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const src = files(path.join(root, 'src')).map((f) => ({ f: path.relative(root, f), text: fs.readFileSync(f, 'utf8') }));

// [探す形, 使えるようになった iOS]
const NEW_JS = [
  [/\(\?<[=!]/, '正規表現の後読み', '16.4'],
  [/[\w)\]]\.at\(/, '.at()', '15.4'],
  [/\.(findLast|findLastIndex)\(/, '.findLast()', '15.4'],
  [/\.(toSorted|toReversed|toSpliced)\(/, '.toSorted() など', '16.0'],
  [/\bstructuredClone\(/, 'structuredClone', '15.4'],
  [/\bObject\.hasOwn\(/, 'Object.hasOwn', '15.4'],
  [/\bObject\.groupBy\(/, 'Object.groupBy', '17.4'],
  [/\brandomUUID\(/, 'crypto.randomUUID', '15.4'],
  [/\bOffscreenCanvas\b/, 'OffscreenCanvas', '16.4'],
  [/\bAbortSignal\.(timeout|any)\(/, 'AbortSignal.timeout', '16.0'],
  [/\bURL\.canParse\(/, 'URL.canParse', '17.0'],
  [/\bctx\.letterSpacing\b/, 'canvas の letterSpacing', '未対応'],
  [/\bctx\.filter\b/, 'canvas の filter', '18.0'],
];

test('iOS 15.0 に無い書き方を使っていない', () => {
  const hit = src.flatMap(({ f, text }) => NEW_JS.filter(([re]) => text.split('\n').some((l) => re.test(l) && !/^\s*(\/\/|\*)/.test(l))).map(([, what, ios]) => `${f}: ${what}(iOS ${ios}〜)`));
  assert.deepEqual(hit, []);
});

test('canvas の roundRect(iOS 16〜)は、無いときの描き方を用意してから使う', () => {
  for (const { f, text } of src) if (/\.roundRect\(/.test(text)) assert.match(text, /if \(ctx\.roundRect\)|ctx\.roundRect \?/, f);
});

test('画面の高さの新しい単位(dvh・iOS 15.4〜)の前に、古い単位(vh)も書いてある', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/([\w-]+):\s*[^;{}]*\d(?:dvh|svh|lvh)\b[^;{}]*;/g)) {
    const before = css.slice(css.lastIndexOf('{', m.index), m.index);
    assert.match(before, new RegExp(`${m[1]}:\\s*[^;{}]*(\\d(vh|%))`), `${m[0]} の前に vh か % の ${m[1]} が要る`);
  }
});

test('iOS の対応バージョンが、ここで確かめている 15.0 のまま', () => {
  const pbx = fs.readFileSync(path.join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  assert.deepEqual([...new Set([...pbx.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/g)].map((m) => m[1]))], ['15.0']);
});
