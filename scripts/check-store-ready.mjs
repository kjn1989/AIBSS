// App Store に出せる状態かを調べる。 npm run store:check
//   ✓ できている   □ あなたが決めて入れる所   ✗ 直さないと却下される・送れない所
// 文面の文字数、画像の大きさ、アプリの番号、写真などの説明、連絡先が入っているか、公開中のページが開くかを見る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MESSAGES } from '../src/lib/i18n.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
export const SITE = 'https://aibss.vercel.app';

// ---- docs/app-store-listing.md の、貼る文面 ----
export function readBlocks(md) {
  return [...md.matchAll(/^```text ([\w.]+) (max|maxbytes)=(\d+)\n([\s\S]*?)\n```$/gm)]
    .map(([, id, kind, limit, text]) => ({ id, limit: Number(limit), kind, text, size: kind === 'maxbytes' ? Buffer.byteLength(text) : [...text].length }));
}
const NAMES = { name: '名前', subtitle: 'サブタイトル', promo: 'プロモーション用テキスト', description: '説明', keywords: 'キーワード', review: '審査への説明' };
export const EXPECTED = ['ja.name', 'ja.subtitle', 'ja.promo', 'ja.description', 'ja.keywords', 'en.name', 'en.subtitle', 'en.promo', 'en.description', 'en.keywords', 'en.review'];

// ---- 画像の大きさ ----
export function imageInfo(buf) {
  if (buf.readUInt32BE(0) === 0x89504e47) return { type: 'png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), alpha: buf[25] === 4 || buf[25] === 6 };
  for (let i = 2; i < buf.length;) { // JPEG: 大きさは SOF の区切りに書いてある
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'jpeg', w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), alpha: false };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}
const SHOTS = { 6.9: [1320, 2868], 6.3: [1206, 2622] };

export async function check({ online = true } = {}) {
  const out = [];
  const add = (mark, group, text, how = '') => out.push({ mark, group, text, how });
  const ok = (g, cond, text, how) => add(cond ? '✓' : '✗', g, text, cond ? '' : how);

  // 1. 文面
  const md = read('docs/app-store-listing.md');
  const blocks = readBlocks(md);
  for (const id of EXPECTED) {
    const b = blocks.find((x) => x.id === id);
    const [lang, key] = id.split('.');
    const label = `${NAMES[key]}(${lang === 'ja' ? '日本語' : '英語'})`;
    if (!b) { add('✗', '文面', `${label} がありません`, 'docs/app-store-listing.md の札を確かめてください'); continue; }
    ok('文面', b.size > 0 && b.size <= b.limit, `${label} ${b.size}/${b.limit}${b.kind === 'maxbytes' ? 'バイト' : '文字'}`, '短くしてください');
  }
  for (const b of [...new Set([...md.matchAll(/〔([^〕]+)〕/g)].map((m) => m[1].trim()))].filter(Boolean)) add('・', '申請の画面で書き入れる(このファイルには書かない)', b);

  // 2. 連絡先
  for (const p of ['public/privacy.html', 'public/support.html']) {
    const html = read(p);
    if (/〔問い合わせ用メールアドレス〕|\[contact email address\]|連絡先が未設定|No contact address yet/.test(html)) add('□', '連絡先', `${path.basename(p)} に問い合わせ先が入っていません`, 'npm run store:contact -- メールアドレス "名前"');
    else ok('連絡先', /href="mailto:[^"@\s]+@[^"\s]+"/.test(html), `${path.basename(p)} に問い合わせ先がある`, 'npm run store:contact をやり直してください');
  }

  // 3. 画像
  for (const lang of ['ja', 'en']) for (const [size, [w, h]] of Object.entries(SHOTS)) {
    const dir = path.join(root, 'store', lang);
    const list = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(`${size}-`)) : [];
    const bad = list.filter((f) => { const i = imageInfo(fs.readFileSync(path.join(dir, f))); return !i || i.w !== w || i.h !== h || i.alpha; });
    ok('画像', list.length >= 1 && list.length <= 10 && !bad.length, `store/${lang} ${size}インチ ${list.length}枚(${w}×${h})`, bad.length ? `大きさが違う: ${bad.join(', ')}` : 'npm run store:shots');
  }
  const icon = imageInfo(fs.readFileSync(path.join(root, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')));
  ok('画像', icon.w === 1024 && icon.h === 1024 && !icon.alpha, 'アプリのアイコン 1024×1024(透明なし)', 'node scripts/make-native-assets.mjs');

  // 4. アプリの番号と、iPhone 側の設定
  const id = JSON.parse(read('capacitor.config.json')).appId;
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
  const all = (re) => [...new Set([...pbx.matchAll(re)].map((m) => m[1]))];
  const ids = all(/PRODUCT_BUNDLE_IDENTIFIER = "?([\w.-]+)"?;/g);
  ok('アプリ', ids.length === 1 && ids[0] === id && md.includes(`\`${id}\``), `バンドルID ${id}(設定・Xcode・文面で同じ)`, `食い違い: ${[id, ...ids].join(' / ')}`);
  add('✓', 'アプリ', `バージョン ${all(/MARKETING_VERSION = ([\d.]+);/g).join('/')}・ビルド ${all(/CURRENT_PROJECT_VERSION = (\d+);/g).join('/')}(送り直すたびにビルドを1つ増やす)・iOS ${all(/IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/g).join('/')} から`);
  const plist = read('ios/App/App/Info.plist');
  const has = (k) => new RegExp(`<key>${k}</key>\\s*<string>[^<]+</string>`).test(plist);
  ok('アプリ', ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription'].every(has), 'カメラ・写真を使う理由の説明がある', 'ios/App/App/Info.plist');
  ok('アプリ', /ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/.test(plist), '暗号の質問に、先に答えてある', 'ios/App/App/Info.plist');
  const privacy = read('ios/App/App/PrivacyInfo.xcprivacy');
  const types = ['EmailAddress', 'Name', 'PhotosorVideos', 'OtherUserContent', 'UserID'];
  ok('アプリ', types.every((x) => privacy.includes(`NSPrivacyCollectedDataType${x}<`)) && /PrivacyInfo\.xcprivacy in Resources/.test(pbx), `プライバシーの申告 ${types.length}項目(アプリに入る)`, 'ios/App/App/PrivacyInfo.xcprivacy');

  // 5. ほかのスマホやストアの名前。アプリの中と文面に書いてあると却下される(App Review Guidelines 2.3.10)
  const pages = fs.readdirSync(path.join(root, 'public')).filter((f) => /\.(html|webmanifest)$/.test(f));
  const words = [...pages.map((f) => [f, read(`public/${f}`)]), ...blocks.map((b) => [b.id, b.text]),
    ...Object.entries(MESSAGES).flatMap(([lang, m]) => Object.entries(m).map(([k, v]) => [`${lang}:${k}`, v]))];
  const other = words.filter(([, s]) => /android|アンドロイド|google ?play|グーグル ?プレイ|galaxy store/i.test(s)).map(([k]) => k);
  ok('アプリ', !other.length, 'ほかのスマホやストアの名前を書いていない', `書いてある所: ${other.join('・')}`);

  // 6. 公開中のページ。審査の人は、ここに書いた URL を実際に開く
  if (online) {
    await Promise.all(['privacy.html', 'support.html', 'guide.html', 'guide-en.html'].map(async (p) => {
      try {
        const r = await fetch(`${SITE}/${p}`, { signal: AbortSignal.timeout(8000) });
        const html = r.ok ? await r.text() : '';
        if (!r.ok) add('✗', '公開中のページ', `${SITE}/${p} が開きません(${r.status})`, 'Vercel の状態を見てください');
        else if (/〔問い合わせ用メールアドレス〕/.test(html)) add('□', '公開中のページ', `${p} は開くが、連絡先が未設定のまま`, '連絡先を入れて main に送る(git push)');
        else add('✓', '公開中のページ', p.startsWith('guide') ? `${p} が開く` : `${p} が開き、連絡先も出ている`);
      } catch (e) { add('・', '公開中のページ', `${p} を確かめられませんでした(${e?.cause?.code || e?.name || e})`, 'ネットにつないでもう一度'); }
    }));
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await check({ online: !process.argv.includes('--offline') });
  let group = '';
  for (const r of res) {
    if (r.group !== group) { group = r.group; console.log(`\n【${group}】`); }
    console.log(` ${r.mark} ${r.text}${r.how ? `  → ${r.how}` : ''}`);
  }
  const bad = res.filter((r) => r.mark === '✗').length;
  const todo = res.filter((r) => r.mark === '□').length;
  console.log(`\n${bad ? `✗ 直す所が ${bad} 個あります。` : '✓ 直す所はありません。'}${todo ? ` □ あなたが決めて入れる所が、あと ${todo} 個です。` : ' □ もありません。申請できます。'}`);
  process.exit(bad ? 1 : 0);
}
