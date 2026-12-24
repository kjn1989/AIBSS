// 見た目の決まりの検査。色の名前(--accent など)を書きまちがえても、エラーは出ず、その線や色が
// だまって消えるだけなので、目で見ても気づきにくい。
// 実際に起きたこと: 決めていない --blue / --line / --fg を12か所で使っていて、
// 期待得点の表で押したマスに印が付かず、屋外モードでは白地に白い字の札が出ていた(2026-12-24)。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const files = fs.readdirSync(src, { recursive: true }).map(String).filter((f) => /\.(css|jsx?|mjs)$/.test(f));
const all = files.map((f) => [f, fs.readFileSync(path.join(src, f), 'utf8')]);

test('使っている色や寸法の名前は、全部どこかで決めてある', () => {
  const defined = new Set();
  for (const [, t] of all) for (const m of t.matchAll(/(--[\w-]+)['"]?\s*[:,]/g)) if (!/var\(\s*$/.test(t.slice(Math.max(0, m.index - 8), m.index))) defined.add(m[1]);
  const missing = [];
  let used = 0;
  for (const [f, t] of all) {
    for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) {
      used += 1;
      if (!defined.has(m[1])) missing.push(`${f}:${t.slice(0, m.index).split('\n').length} ${m[1]}`);
    }
  }
  assert.ok(used > 500, `読み取れた数が少なすぎる: ${used}`);
  assert.deepEqual(missing, []);
});
