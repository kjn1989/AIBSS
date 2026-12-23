// ============================================================
// 人に渡すリンクの土台になる住所
//
// ブラウザで使っているときは、いま開いている場所。
// ストア版(iPhone/Android)は、アプリの中の住所(capacitor://localhost)で動いているので、
// そのままリンクを作ると、受け取った人の端末では開けない。公開しているWeb版の住所を使う。
// (観戦もチームへの参加も、アプリを入れていない人がブラウザで開くもの)
// ============================================================
import { isNative } from './nativeBridge.js';

export const PUBLIC_WEB_URL = 'https://aibss.vercel.app/';

// 使い方ガイド(public/ にあり、アプリにも同梱される)。言葉ごとに1枚
export const guidePage = (lang) => (lang === 'en' ? 'guide-en.html' : 'guide.html');

export function webBaseUrl() {
  if (isNative() || typeof window === 'undefined') return PUBLIC_WEB_URL;
  return window.location.origin + window.location.pathname;
}
