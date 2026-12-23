// 問い合わせ先を、プライバシーポリシーとサポートのページ(日本語・英語)に入れる。
//   npm run store:contact -- 受け取りたいメールアドレス "運営者の名前"
// 何度でもやり直せる(前に入れたものを差し替える)。名前を省くと「AI-BASE DIAMOND開発者」のまま。
// このアドレスは誰でも見られるページに載る。ふだんの個人用ではなく、アプリ用に1つ作るのがおすすめ。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['public/privacy.html', 'public/support.html'];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function withContact(html, mail, name = '') {
  let out = html
    .replace(/<span class="todo">(?:〔問い合わせ用メールアドレス〕|\[contact email address\])<\/span>|<a class="contact"[^>]*>[^<]*<\/a>/g, `<a class="contact" href="mailto:${esc(mail)}">${esc(mail)}</a>`)
    // 「連絡先が未設定です」の注意書きは、入れたら要らなくなる
    .replace(/<div class="box warn">\n<p class="todo"[^>]*>⚠️[^<]*<\/p>\n<p class="dim"[^>]*>[^<]*<\/p>\n<\/div>\n?/g, '');
  if (name) {
    out = out
      .replace(/AI-BASE DIAMOND開発者|<span class="operator">[^<]*<\/span>/g, `<span class="operator">${esc(name)}</span>`)
      .replace(/the AI-BASE DIAMOND developer|<span class="operator-en">[^<]*<\/span>/g, `<span class="operator-en">${esc(name)}</span>`);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mail, name] = process.argv.slice(2);
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(mail || '')) {
    console.error('使い方: npm run store:contact -- 受け取りたいメールアドレス "運営者の名前"');
    process.exit(1);
  }
  for (const p of PAGES) {
    const f = path.join(root, p);
    fs.writeFileSync(f, withContact(fs.readFileSync(f, 'utf8'), mail, name));
    console.log(`✓ ${p}`);
  }
  console.log('\n次に、この変更を main に送る(git push)と、公開中のページに出ます。最後に npm run store:check で確かめてください。');
}
