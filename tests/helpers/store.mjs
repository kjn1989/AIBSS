// 状態の更新(src/state/store.jsx の reducer)を、ブラウザなしでそのまま動かすための土台。
// JSX と拡張子なしの import を含むので、vite が使っている esbuild で1つにまとめてから読む
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function loadStore() {
  // 動かした回ごとに別の名前にする。同じ名前だと、同時に動く別のテストが書きかけの中身を読むことがある
  const outfile = path.join(root, 'node_modules', '.cache', 'aibss-test', `store-${process.pid}-${Date.now()}.mjs`);
  await build({
    entryPoints: [path.join(root, 'src/state/store.jsx')],
    outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external',
    define: { 'import.meta.env': '{}' }, logLevel: 'error',
  });
  try { return await import(pathToFileURL(outfile).href); } finally { fs.rmSync(outfile, { force: true }); }
}
