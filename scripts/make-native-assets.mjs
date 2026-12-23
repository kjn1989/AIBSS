// ストア版(iPhone / Android)のアイコンと起動画面を、ロゴのSVGから作り直す。
// 使い方: node scripts/make-native-assets.mjs
// ロゴ(public/favicon.svg・public/brand/icon-lockup.svg)を変えたら、これを実行してコミットする。
//
// iPhoneのアイコンは、透明の情報(アルファ)が入っていると申請で弾かれる。ここでは絵の画素だけを
// ブラウザに描かせ、PNGへの書き出しは自分で行って、透明の情報を持たないファイルにしている。
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const BG = '#0D1117'; // アプリの地の色。起動画面から最初の画面へ、色が変わらずにつながる

// ---- PNG の書き出し(RGB または RGBA) ----
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const head = Buffer.concat([Buffer.from(type), data]);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(head));
  return Buffer.concat([len, head, crc]);
};
function png(w, h, rgba, alpha) {
  const ch = alpha ? 4 : 3;
  const raw = Buffer.alloc((w * ch + 1) * h);
  for (let y = 0; y < h; y++) {
    let o = y * (w * ch + 1) + 1; // 先頭の1バイトは「加工なし」
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; for (let k = 0; k < ch; k++) raw[o++] = rgba[i + k]; }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- 絵 ----
const logo = read('public/favicon.svg').replace(/<svg[^>]*>|<\/svg>|<!--[\s\S]*?-->/g, '').replace(/<rect[^>]*\/>/, '').trim();
const svg = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="W" height="H" preserveAspectRatio="xMidYMid slice">${body}</svg>`;
const icon = svg('0 0 128 128', `<rect width="128" height="128" fill="#0A0D10"/>${logo}`);
const square = svg('0 0 128 128', `<rect width="128" height="128" rx="28" fill="#0A0D10"/>${logo}`);
const round = svg('0 0 128 128', `<circle cx="64" cy="64" r="64" fill="#0A0D10"/><g transform="translate(9.6 9.6) scale(0.85)">${logo}</g>`);
// Androidのアイコンは、機種ごとに丸や四角に切り抜かれる。どう切られても欠けない中央の範囲に収める
const foreground = svg('-24.5 -24.5 177 177', logo);
const lockup = read('public/brand/icon-lockup.svg').replace(/<svg[^>]*>|<\/svg>/g, '').replace(/<rect width="1024" height="1024"[^>]*\/>/, '');
// 起動画面。ロゴの幅が、見えている幅の約7割になるようにする(shown = 画面に映る幅)
const splash = (w, h, shown) => {
  const s = (shown * 0.7) / 625;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="W" height="H"><rect width="${w}" height="${h}" fill="${BG}"/><g transform="translate(${w / 2 - 512 * s} ${h / 2 - 505 * s}) scale(${s})">${lockup}</g></svg>`;
};

const jobs = [];
const add = (file, w, h, src, alpha = false) => jobs.push({ file, w, h, src: src.replace('width="W" height="H"', `width="${w}" height="${h}"`), alpha });
const IOS = 'ios/App/App/Assets.xcassets';
add(`${IOS}/AppIcon.appiconset/AppIcon-512@2x.png`, 1024, 1024, icon);
// 正方形の画像の中央だけが、縦長の画面に映る(iPhoneの縦横比は、およそ 9:19.5)
for (const n of ['', '-1', '-2']) add(`${IOS}/Splash.imageset/splash-2732x2732${n}.png`, 2732, 2732, splash(2732, 2732, 1260));
const RES = 'android/app/src/main/res';
for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  add(`${RES}/mipmap-${d}/ic_launcher.png`, 48 * k, 48 * k, square, true);
  add(`${RES}/mipmap-${d}/ic_launcher_round.png`, 48 * k, 48 * k, round, true);
  add(`${RES}/mipmap-${d}/ic_launcher_foreground.png`, 108 * k, 108 * k, foreground, true);
}
const SPLASH = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };
for (const [d, [w, h]] of Object.entries(SPLASH)) {
  add(`${RES}/drawable-port-${d}/splash.png`, w, h, splash(w, h, w));
  add(`${RES}/drawable-land-${d}/splash.png`, h, w, splash(h, w, w));
}
add(`${RES}/drawable/splash.png`, 480, 320, splash(480, 320, 320));

const exe = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage();
const cache = new Map();
for (const j of jobs) {
  const key = `${j.w}x${j.h}:${j.alpha}:${j.src}`;
  if (!cache.has(key)) {
    const b64 = await page.evaluate(async ({ src, w, h }) => {
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}`;
      await img.decode();
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data;
      let s = ''; const n = 0x8000;
      for (let i = 0; i < d.length; i += n) s += String.fromCharCode.apply(null, d.subarray(i, i + n));
      return btoa(s);
    }, j);
    cache.set(key, png(j.w, j.h, Buffer.from(b64, 'base64'), j.alpha));
  }
  fs.writeFileSync(path.join(root, j.file), cache.get(key));
}
await browser.close();
console.log(`${jobs.length} 個のファイルを書き出しました`);
