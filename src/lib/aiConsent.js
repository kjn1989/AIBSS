// ============================================================
// 記録を社外のAI(Google の Gemini)へ送ってよいか
//
// AIの機能は、選手名や成績を Google へ送って文章を作ってもらう。端末の外へ出る話なので、
// 最初の1回だけ「何が・どこへ」を示して本人に聞く(App Review Guidelines 5.1.2(i) も、
// 第三者のAIへ個人のデータを渡す前に、明示して許可を得ることを求めている)。
// 断られたら送らない。呼び出し側は、AIなしの簡易処理に切り替わる。
// 答えは端末ごとに覚え、設定の「AI」からいつでも取り消せる。
// ============================================================
import { translate, DEFAULT_LANG } from './i18n.js';
import { storedLang, detectLang } from './langStore.js';

const KEY = 'bbscorer.aiConsent.v1';

export function aiAllowed() {
  try { return localStorage.getItem(KEY) === 'yes'; } catch { return false; }
}

export function setAiAllowed(yes) {
  try { if (yes) localStorage.setItem(KEY, 'yes'); else localStorage.removeItem(KEY); } catch { /* 覚えられないときは毎回聞く */ }
}

export function askAiConsent() {
  if (aiAllowed()) return true;
  const lang = storedLang() || detectLang() || DEFAULT_LANG;
  if (!window.confirm(translate(lang, 'ai.consent'))) return false;
  setAiAllowed(true);
  return true;
}
