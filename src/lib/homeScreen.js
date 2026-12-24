// iPhone の Web版は、ホーム画面に置いたほうがよい(置いた人には出さない)。
// Safari などで開いたままだと、7日間そのページに触らないと、端末にあるログインと記録が消える。
// ホーム画面のアイコンから開いたものは対象外(https://webkit.org/tracking-prevention/ の 7-Day Cap)。
// ただしホーム画面のものはブラウザとは別の入れ物なので、置いたあとに、もう一度だけ参加する
import { isNative } from './nativeBridge.js';

const ua = () => (typeof navigator === 'undefined' ? '' : navigator.userAgent);

// LINE の中の画面で開いているか。名乗りの最後に「Line/15.12.1」のように付く。LINE の公式の約束ではなく、
// 実機で見た人の記録(https://dev.classmethod.jp/articles/liff-vs-line-inappbrowser-user-agent/)なので、
// 外れても困らない所(「ブラウザで開く」を出すかどうか)にだけ使う
export const inLine = () => /\bLine\/\d/.test(ua());

export function wantsHomeScreen() {
  if (isNative() || typeof window === 'undefined' || inLine()) return false;
  const apple = /iPhone|iPad|iPod/.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1);
  const placed = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  return apple && !placed;
}
