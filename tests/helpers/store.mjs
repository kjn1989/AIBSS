// 状態の更新(src/state/store.jsx の reducer)を、ブラウザなしでそのまま動かすための土台。
// JSX と拡張子なしの import を含むので、vite が使っている esbuild で1つにまとめてから読む
import { build } from 'esbuild';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function loadStore() {
  const outfile = path.join(root, 'node_modules', '.cache', 'aibss-test', 'store.mjs');
  await build({
    entryPoints: [path.join(root, 'src/state/store.jsx')],
    outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external',
    define: { 'import.meta.env': '{}' }, logLevel: 'error',
  });
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}
