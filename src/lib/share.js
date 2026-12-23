// ============================================================
// 人に渡す・手元に保存する
//
// ブラウザ(PWA) … 端末の共有シート(Web Share)。無ければダウンロード。
// ストア版     … <a download> を押しても何も起きない(アプリの中の画面はダウンロードを持たない)。
//                Android では共有の機能も無い。そこで、ファイルを一度アプリの一時置き場に書き、
//                OSの共有シート(LINE・メール・「"ファイル"に保存」)へ渡す。
// どちらで動いているかを、呼び出し側が気にしなくて済むよう、ここに集める。
// ============================================================
import { isNative } from './nativeBridge.js';

// 「共有」のボタンを出してよいか
export const canShare = () => isNative() || (typeof navigator !== 'undefined' && typeof navigator.share === 'function');

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));

// 文章・リンクを共有する。渡したら true、やめた・できなかったら false
export async function shareText({ title, text, url }) {
  try {
    if (isNative()) {
      const { Share } = await import('@capacitor/share');
      await Share.share(clean({ title, text, url, dialogTitle: title }));
    } else {
      await navigator.share(clean({ title, text, url }));
    }
    return true;
  } catch {
    return false; // 共有先を選ばずに閉じたときも、ここに来る
  }
}

// 文章をコピーする。できたら true
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* 使えない・許可がない。昔からのやり方を試す */
  }
  try {
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(box);
    box.select();
    box.setSelectionRange(0, text.length);
    const done = document.execCommand('copy');
    box.remove();
    return done;
  } catch {
    return false;
  }
}

function browserDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

// 一時置き場のファイル名は英数字だけにする(日本語の名前だと、渡した先で開けないことがある)
export function safeFileName(name) {
  const s = String(name || '').replace(/[^\w.-]+/g, '');
  return /^[\w-]*[A-Za-z0-9][\w-]*\./.test(s) && !/^[._-]/.test(s) ? s : `aibase${s.startsWith('_') || s.startsWith('.') ? '' : '_'}${s}`;
}

async function nativeShareFile(blob, name, title) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const { uri } = await Filesystem.writeFile({ path: safeFileName(name), data: await toBase64(blob), directory: Directory.Cache });
  await Share.share(clean({ title, files: [uri], dialogTitle: title }));
}

const asFile = (blob, name) => new File([blob], name, { type: blob.type.split(';')[0] });

// この端末で、ファイルのまま共有できるか
export function canShareFile(blob, name) {
  if (isNative()) return true;
  try { return !!navigator.canShare?.({ files: [asFile(blob, name)] }); } catch { return false; }
}

// ファイルを人に渡す(画像・CSV)。共有できない端末ではダウンロードになる。やめたら false
export async function shareFile(blob, name, title) {
  if (isNative()) {
    try { await nativeShareFile(blob, name, title); return true; } catch { return false; }
  }
  if (canShareFile(blob, name)) {
    try {
      await navigator.share({ files: [asFile(blob, name)], title });
      return true;
    } catch (e) {
      if (e?.name === 'AbortError') return false; // 本人がやめた
    }
  }
  browserDownload(blob, name);
  return true;
}

// ファイルを手元に保存する(バックアップ・CSV)。保存できたら true
export async function saveFile(blob, name, title) {
  try {
    if (isNative()) await nativeShareFile(blob, name, title);
    else browserDownload(blob, name);
    return true;
  } catch {
    return false;
  }
}
