import { realGames, isDemo } from './model.js';

// 入力の練習(みんなには送らない試合)。
//
// はじめて記録係を頼まれた人は、本番の前に1回さわっておきたい。ふつうの試合で練習すると、
// 観戦ページにもほかの記録係にもそのまま届き、チームの成績にも混ざる。
// 練習は、チームの選手で、1回押すだけで打席を入れられる所まで作り、だれにも送らず、どこにも数えない。

// つぎにやってみること。記録のしかたで1つずつ増えていく(押した所は、本番とまったく同じ画面)
export const PRACTICE_STEPS = ['result', 'undo', 'more', 'sub', 'defense'];
export function practiceStep(game) {
  const count = (...kinds) => (game.playLogs || []).filter((l) => kinds.includes(l.kind)).length;
  const has = (...kinds) => count(...kinds) > 0;
  const done = {
    result: has('atbat', 'defense') || !!game.practiceUndo,
    undo: !!game.practiceUndo,
    more: count('atbat', 'defense') >= 2, // 打席が無いうちの交代は「スタメンを直す」になるので、先に進めておく
    sub: has('sub', 'position'),
    defense: has('defense'),
  };
  const i = PRACTICE_STEPS.findIndex((k) => !done[k]);
  return i < 0 ? null : { key: PRACTICE_STEPS[i], n: i + 1, of: PRACTICE_STEPS.length };
}

export const practiceGame = (games) => Object.values(games || {}).find((g) => g.practice && g.status === 'ongoing') || null;

// ホームに練習のボタンを出すか。リンクで参加したばかりの人と、まだ1試合も付けていないチームに出す
// (慣れたチームのホームには出さない。設定からはいつでも始められる)
const ASK = 'aibss.offerPractice';
export function offerPractice(on = true) {
  try { if (on) localStorage.setItem(ASK, '1'); else localStorage.removeItem(ASK); } catch { /* 覚えられないだけ */ }
}
export function wantsPractice(state) {
  if (practiceGame(state.games)) return true;
  if (!state.players.some((p) => !isDemo(p) && !p.archivedAt)) return false;
  if (!realGames(state.games).some((g) => !isDemo(g))) return true;
  try { return localStorage.getItem(ASK) === '1'; } catch { return false; }
}
