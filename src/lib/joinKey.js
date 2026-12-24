// ============================================================
// 記録係の参加リンク(押して、名前を入れるだけ)
//
//   https://aibss.vercel.app/?openExternalBrowser=1&lang=ja#join=<合言葉>
//
// 合言葉の中身は、チームと、記録係みんなで使うログイン。受け取った人は、メールアドレスも
// パスワードも打たない。手で打つ所があると、打ち間違いで試合に間に合わない。
//
//  - 合言葉は # より後ろに置く。ここはサーバーへ送られないので、アクセスの記録にも、
//    LINE などがリンクの見出しを取りに来たときにも残らない
//  - openExternalBrowser=1 は、LINE の中の画面ではなく Safari / Chrome で開かせる印
//    https://developers.line.biz/en/docs/line-login/using-line-url-scheme/
//    (LINE の中の画面は、いつものブラウザとは別の入れ物。次に開くと、参加していないことになる)
//  - ホーム画面に置いた Web版 と ストア版 も、ブラウザとは別の入れ物。リンクを押すとブラウザのほうが
//    開いてしまうので、届いた文をまるごと貼り付けても参加できるようにする(readNotice)
// ============================================================
import { webBaseUrl } from './webOrigin.js';

// 自動で作るログインのメールアドレス。届く先は無い(パスワードは案内のリンクに入っている)。
// 自分たちの住所を使うのは、よその人の実在するアドレスを勝手に使わないため
const HOST = 'aibss.vercel.app';

const toKey = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromKey = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

// リンクは短いほど、QRコードが粗くなって読み取りやすい。並び順で持ち、住所の決まった部分は省く
const VERSION = 1;
const shorten = (email) => (email.endsWith(`@${HOST}`) ? email.slice(0, -HOST.length - 1) : email);
const lengthen = (email) => (email.includes('@') ? email : `${email}@${HOST}`);

// ログインは、作ったときにチームへ入れてある(officialCloud.js の makeScorerLogin)。だから、このリンクは期限が切れない
export function joinUrl({ teamId, team = '', email, password, lang = 'ja' }) {
  const url = new URL(webBaseUrl());
  url.searchParams.set('openExternalBrowser', '1');
  url.searchParams.set('lang', lang); // 送った人の言語で開かせる(受け取る側は、まだ何も選んでいない)
  url.hash = `join=${toKey(JSON.stringify([VERSION, teamId, team, shorten(email), password]))}`;
  return url.toString();
}

function readKey(key) {
  try {
    const [v, teamId, team, email, password] = JSON.parse(fromKey(key));
    if (v !== VERSION || !teamId || !email || !password) return null;
    return { teamId, team: String(team || ''), email: lengthen(email), password };
  } catch {
    return null;
  }
}

// 届いた文(またはリンク)が、何の案内かを読み取る。前後にどんな文が付いていてもよい
//   { kind: 'join', … }        記録係の参加リンク
//   { kind: 'invite', token }  自分のアカウントで入る招待リンク(?ct=)
//   { kind: 'live', token }    見るだけのリンク(?live=)
//   { kind: 'broken' }         参加リンクだが、途中で切れている
//   null                       どれでもない
export function readNotice(text) {
  const s = String(text || '');
  const join = /[#&]join=([\w-]+)/.exec(s);
  if (join) {
    const key = readKey(join[1]);
    return key ? { kind: 'join', ...key } : { kind: 'broken' };
  }
  const invite = /[?&]ct=([\w-]{8,})/.exec(s);
  if (invite) return { kind: 'invite', token: invite[1] };
  const live = /[?&]live=([\w-]{8,})/.exec(s);
  if (live) return { kind: 'live', token: live[1] };
  return null;
}

// ---------------- 記録係みんなで使うログイン ----------------
// 読み間違えやすい文字(0 と o、1 と l と i)は使わない
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const random = (n) => [...crypto.getRandomValues(new Uint32Array(n))].map((x) => LETTERS[x % LETTERS.length]).join('');
// 31文字から16個で、当てずっぽうでは届かない長さ(31の16乗 ≒ 7×10の23乗通り)
export const newScorerLogin = () => ({ email: `score-${random(10)}@${HOST}`, password: random(16) });

// このアプリが作った、みんなで使うログインか(メールアドレスをそのまま見せても、だれのことか分からない)
export const isSharedLogin = (email) => /^score-[a-z0-9]+@/.test(String(email || '')) && email.endsWith(`@${HOST}`);

// 作ったログインは、作った管理者の端末にだけ覚えておく。同じ文を、何度でも送り直せるように。
// (設定やバックアップには入れない。同じ端末には、これより強い管理者自身のログインが元から入っている)
// 人が決めたパスワードは、ここにも入れない
const SAVED = 'bbscorer.scorerLogins';
const readSaved = () => { try { return JSON.parse(localStorage.getItem(SAVED)) || {}; } catch { return {}; } };
const writeSaved = (o) => { try { localStorage.setItem(SAVED, JSON.stringify(o)); } catch { /* 覚えられなくても、その場では使える */ } };
export const savedScorerLogin = (teamId) => readSaved()[teamId] || null;
export const saveScorerLogin = (teamId, login) => writeSaved({ ...readSaved(), [teamId]: login });
export function forgetScorerLogin(teamId) {
  if (!teamId) { try { localStorage.removeItem(SAVED); } catch { /* ignore */ } return; }
  const { [teamId]: _gone, ...rest } = readSaved();
  writeSaved(rest);
}
