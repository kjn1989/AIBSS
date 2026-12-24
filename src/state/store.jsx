// ============================================================
// 状態管理: React標準機能のみ (useReducer + Context)
// - localStorage へ自動永続化(オフライン完全動作)
// - Firestore 同期は lib/cloud.js が本ストアの状態を購読して行う
// - Undo: 試合データのスナップショットを履歴スタックに積む
// ============================================================
import React, { createContext, useContext, useReducer, useEffect, useRef } from 'react';
import {
  newPlayer, newMember, newGame, newAtBat, newPitch, newPlayLog, newPitchingRecord, RESULTS, DIRECTIONS, OUT_TYPES,
  OPP_LETTERS, DEFAULT_EDITION, normalizeEdition, multiOutLabel, uid, attendeesOf, playablePlayers, autoLineupFrom, isDemo, resultLabelOf, playErrorOf, finePlayOf,
  FIELD_POSITIONS, nextProvisionalNames, gameUntouched,
} from '../lib/model.js';
import { generateDemoData, demoPlayers } from '../lib/demo.js';
import { rebuildPitchingStats } from '../lib/pitchingRebuild.js';
import { swapTargetIndex } from '../lib/logOrder.js';
import { swapOrderPlan } from '../lib/lineupOrder.js';
import { describeRulePatch, halfKeyOf, allBatSize, isTiebreakInning } from '../lib/rules.js';
import { tiebreakPlacement } from '../lib/tiebreak.js';
import { isVacant, activeSlots, settleIndex, nextIndex } from '../lib/battingOrder.js';
import { resolveStarters, alignmentByInning, findPositionIssues } from '../lib/lineupBox.js';

// 1人しか就けない守備位置(「打」=全員打ち・「控」は複数人可)。位置変更の入れ替え判定に使う。
const UNIQUE_POSITIONS = new Set(['投', '捕', '一', '二', '三', '遊', '左', '中', '右', 'DH']);
import { remapPlayerInGame, fillPlayerGaps } from '../lib/mergePlayers.js';
import { rebuildBatters } from '../lib/battersRebuild.js';
import { idbSave } from '../lib/durableStore.js';
import { storedLang, saveLang } from '../lib/langStore.js';
import { kindOf } from '../lib/editionKind.js';
import { deviceId, newRecorder, lockedFor, chooseRemote, noteRecorder, nextRecorderFor } from '../lib/baton.js';
import { lineupPositions } from '../lib/rosterPaste.js';
import { normalizeName } from '../lib/matchup.js';
import { saveGames, loadGames, pruneGames, gameIndex, stubGamesFromIndex } from '../lib/gameStore.js';
import { mirrorTeam, mirrorNow, readGameFiles } from '../lib/fileMirror.js';
import { translate, DEFAULT_LANG } from '../lib/i18n.js';
import { getActiveProfileId, profileStorageKey, listProfiles, updateProfileMeta } from '../lib/profiles.js';

const UNDO_LIMIT = 50;
// アクティブなチーム(プロフィール)のデータ保存キー。main.jsxのensureRegistry()が
// 描画前に必ずアクティブIDを確定させるため、通常はフォールバックに落ちない。
// この画面が開いているチーム。開いている間は変わらない(チームの切り替えは、必ず画面を開き直して行う)。
// 保存のたびに「いま選ばれているチーム」を読み直してはいけない。切り替えた直後や、別のタブで
// 切り替えたあとに、このチームの記録を、別のチームの置き場へ書いてしまう。
let openedTeam;
export function openTeamId() {
  if (openedTeam === undefined) openedTeam = getActiveProfileId();
  return openedTeam;
}
function currentStorageKey() {
  const id = openTeamId();
  return id ? profileStorageKey(id) : 'bbscorer.v1';
}

// ------------------------------------------------------------
// 初期状態
// ------------------------------------------------------------
export const initialState = {
  players: [], // Player[]
  members: [], // Member[] 参加メンバー(マネージャー/応援等。試合には出ないが参加回数を記録)
  games: {}, // { [gameId]: Game }
  currentGameId: null,
  // 試合を IndexedDB から読み終えたか。既定は false。
  // 「新規チームだから true」にすると、iOSのストレージ自動削除などで localStorage
  // だけが消えた端末が新規扱いになり、IndexedDB に残っている試合を prune で失う。
  // 必ず一度読みに行き、空だと確認できてから true にする。
  gamesHydrated: false,
  // バトンの衝突で上書きされた手元の試合 { [gameId]: Game }(lib/baton.js)
  batonConflicts: {},
  settings: {
    teamName: 'マイチーム',
    lang: DEFAULT_LANG, // 表示言語 'ja' | 'en'。保存済みログは記録時の言語のまま残す。
    edition: DEFAULT_EDITION, // '草野球' | 'ブカツ(中高大)' | '少年野球'。AIスタメン/AI選手名鑑は草野球限定。
    firebaseConfigText: '', // 設定画面で貼り付けるJSON
    cloudEnabled: false,
    teamCode: '', // Firestore上のチーム識別子
    anthropicApiKey: '', // 廃止(GeminiへAI機能を一本化)。旧データ互換のため残置・未使用
    useLLM: false,
    geminiApiKey: '', // AI選手名鑑のスカウト寸評生成(任意)
    lastBackupAt: null, // 最後にJSONバックアップを保存した時刻(データ消失対策のリマインド用)
    yearStartMonth: 4, // 年度の開始月。日本の年度に合わせて4月始まりが既定(1=暦年 / 9=北米式)
    adultType: null, // 'kusa'|'shakaijin'。草野球エディションの中の区分。未設定は草野球
    schoolType: null, // 'elementary'|'junior'|'high'|'university'。最終学年(卒業の判定)を決める。草野球はnull
    regionSetupDone: false, // 日本語以外で開いた人に一度だけ出す回数の確認を、押し終えたか
    abroad: false, // 海外のチーム(最初の「何をしますか？」に答えた)。日本の学校の学年は使わない
    officialTeamId: null, // 公式クラウド(lib/officialCloud.js)のチームID。null=未接続
    officialRole: null, // 公式クラウドでの自分のロール(owner/scorer/viewer)。CloudSyncが接続時に更新
    teamEdited: false, // 管理者がチーム名・種別を直して、まだクラウドへ届けていない(CloudSync が届けたら false)
    // 記録員(スコアラー)の名簿: [{ id, name }]。選手とは別に持つ
    // (スコアラーは選手とは限らず、選手として登録すると打者一覧に出てしまう)
    scorers: [],
  },
  demoLoaded: false,
  // 削除のトゥームストーン: ローカルで削除した項目のidを保持し、CloudSyncが
  // クラウドからも削除するまで記録。クラウド削除が済むまでMERGE_REMOTEでの復活も防ぐ。
  // (これが無いと、削除がクラウドに伝わらず、リロード時の全取得で戻ってしまう)
  pendingDeletes: { games: [], players: [], crew: [] },
  // ---- 以下は永続化しないセッション状態 ----
  history: [], // Undo用: { gameId, game(deep copy), label }
  lastSub: null, // 直前に確定した交代 { gameId, by:操作名, lines, full, at }。知らせと「球審に見せる」用で、保存しない
  cloudStatus: 'off', // 'off' | 'connecting' | 'on' | 'error'
  lastDeleted: null, // 誤削除の復元用: { kind:'player'|'game'|'member', label, item, idx? }。数秒だけ保持
};

// localStorage に置く軽い状態。games はここに含めない(1試合100KBあり、50試合で上限に当たる)。
// 試合そのものは IndexedDB に1件ずつ保存し、localStorage には索引だけを置く。
const PERSIST_KEYS = ['players', 'members', 'currentGameId', 'settings', 'demoLoaded', 'pendingDeletes', 'batonConflicts'];

// トゥームストーンにidを追加(重複排除)
function addTomb(pd, bucket, ids) {
  const cur = pd?.[bucket] || [];
  return { ...(pd || { games: [], players: [], crew: [] }), [bucket]: [...new Set([...cur, ...ids])] };
}
// トゥームストーンからidを外す(復元時: 削除待ちを取り消す)
function removeTomb(pd, bucket, id) {
  const cur = pd?.[bucket] || [];
  return { ...(pd || { games: [], players: [], crew: [] }), [bucket]: cur.filter((x) => x !== id) };
}

function loadPersisted() {
  try {
    const raw = localStorage.getItem(currentStorageKey());
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// 試合の読み込み。旧形式(localStorage に games を丸ごと持っていた頃)のデータは
// そのまま使えるので、移行のために保存内容をそのまま返す。
// 索引しか無ければ、ログ抜きの仮データを作って先に描画し、IDB の読み出しを待つ。
function initialGames(saved) {
  if (saved?.games && Object.keys(saved.games).length) {
    return { games: saved.games, hydrated: true }; // 旧形式 → 次の保存でIDBへ移る
  }
  // 索引が空でも「試合が無い」とは限らない。iOSのストレージ自動削除などで
  // localStorage だけが消え、IndexedDB には残っている場合がある。
  // 必ず一度は IndexedDB を読みに行き、それまでは未読込(hydrated=false)として扱う。
  return { games: stubGamesFromIndex(saved?.gameIndex || []), hydrated: false };
}

// 旧バージョンのセーブデータに後から追加されたフィールドの既定値を補う
// ある打順の占有者を、先発+残っている交代・位置ログから作り直す。
// 誤って記録された交代を取り消したあと、その枠を誰に戻すかの判定に使う。
function replaySlot(g, order) {
  const st = resolveStarters(g).find((l) => l.order === order);
  let cur = st ? { playerId: st.playerId, position: st.position || null } : null;
  for (const l of g.playLogs || []) {
    const p = l.payload || {};
    if (l.kind === 'sub' && p.order === order && p.in) {
      cur = { playerId: p.in, position: p.position || cur?.position || null };
    } else if (l.kind === 'position' && p.order === order && cur && cur.playerId === p.playerId) {
      cur = { ...cur, position: p.position || cur.position };
    }
  }
  return cur;
}

// 誤って記録された交代ログを取り消す。その打順を本来の占有者に戻し、
// 付け替わっていた打席も返す。playLogs からの除去は呼び出し側で済ませておく。
function undoSubLog(g, sl, nameOf) {
  const o = sl.payload?.order;
  const inId = sl.payload?.in;
  if (o == null || !inId) return;
  const back = replaySlot(g, o);
  // 打順のうしろに加わった記録(元の選手がいない)。まだ打っていなければ、枠ごと外す
  if (!back && sl.payload.out == null) {
    const last = Math.max(0, ...g.lineup.map((l) => l.order));
    if (o === last && !(g.atBats || []).some((ab) => ab.order === o)) {
      g.lineup = g.lineup.filter((l) => l.order !== o);
      settleBatter(g, true);
    }
    return;
  }
  if (!back || back.playerId === inId) return;
  const slot = g.lineup.find((l) => l.order === o);
  if (slot && slot.playerId === inId) { slot.playerId = back.playerId; slot.position = back.position || slot.position; }
  const from = Number(sl.inning || 0);
  for (const ab of g.atBats || []) {
    if (ab.order === o && ab.playerId === inId && Number(ab.snapshot?.inning || 0) >= from) ab.playerId = back.playerId;
  }
  for (const l of g.playLogs || []) {
    if (l.kind === 'atbat' && l.payload?.order === o && l.payload?.playerId === inId && Number(l.inning || 0) >= from) {
      l.payload = { ...l.payload, playerId: back.playerId };
      const rest = String(l.text || '').split(' ').slice(1).join(' ');
      l.text = `${nameOf(back.playerId)} ${rest}`.trim();
    }
  }
  syncVacancy(g, true, o); // 抜けた打順に入った記録を消したら、またとばす
}

function ensureOppFields(g) {
  const out = g.oppLineup ? { ...g } : {
    ...g,
    oppLineup: OPP_LETTERS.slice(0, 9).map((letter, i) => ({ order: i + 1, letter, position: '' })),
    oppUsedLetters: OPP_LETTERS.slice(0, 9),
    oppRetiredLetters: [],
    oppBatterIndex: g.oppBatterIndex || 0,
    oppPitcherLetter: null,
  };
  if (!out.linescore) out.linescore = {}; // 回別得点(線分スコア)未保存の試合
  return out;
}

// 保存の失敗(localStorageの容量超過など)を画面へ伝えるための購読口。
// 黙って保存をやめるのが一番危ない: 画面は動き続けるのに記録だけが残らず、
// リロードした瞬間にその試合が消える。必ず知らせて書き出しを促す。
let persistState = { ok: true, error: null, at: 0 };
const persistSubs = new Set();
export function subscribePersistStatus(fn) {
  persistSubs.add(fn);
  fn(persistState);
  return () => persistSubs.delete(fn);
}
function setPersistStatus(next) {
  if (next.ok === persistState.ok && next.error === persistState.error) return;
  persistState = { ...next, at: Date.now() };
  for (const fn of persistSubs) { try { fn(persistState); } catch { /* 購読側の失敗は無視 */ } }
}
export function getPersistStatus() { return persistState; }

// 試合ごとに「最後に書いた updatedAt」を覚えておき、変わったものだけ IDB へ書く
const writtenAt = new Map();
let lastGameCount = -1; // 試合が減ったときだけ prune を走らせるための目印

export function persist(state) {
  // ライブ観戦ページ(?live=)は読み取り専用。この端末に自分のチームのデータがあっても、
  // 観戦で受け取った試合や選手を書き込んで混ぜない
  if (typeof window !== 'undefined' && window.__AIBSS_NO_PERSIST__) return;
  let json;
  let key;
  try {
    const out = {};
    for (const k of PERSIST_KEYS) out[k] = state[k];
    // 試合の索引(ログを含まない一覧)。起動直後の描画に使う
    out.gameIndex = gameIndex(state.games);
    json = JSON.stringify(out);
    key = currentStorageKey();
  } catch (e) {
    setPersistStatus({ ok: false, error: 'serialize' });
    return;
  }
  // 試合の本体は IndexedDB へ(容量に余裕がある。localStorage は索引だけ)
  // 読み込みが済むまでは削除の反映(prune)をしない。索引が欠けている状態で消すと、
  // IndexedDB にだけ残っている試合を失う。
  // また prune は全キーの走査を伴うので、試合が実際に減ったときだけ走らせる。
  // 試合中は 150ms ごとに保存が走るため、毎回走査すると無駄が積み上がる。
  const ids = Object.keys(state.games || {});
  const shrank = ids.length < lastGameCount;
  lastGameCount = ids.length;
  saveGames(key, state.games, writtenAt).then((n) => {
    if (n >= 0 && state.gamesHydrated && shrank) pruneGames(key, ids);
  });
  // IndexedDB を先に書く。localStorage は 5MB 前後で頭打ちになるが IDB は桁違いに
  // 余裕があるため、先に書いておけば容量超過でも記録そのものは残る。
  // (以前は setItem が先で、容量超過の例外でミラーまで到達していなかった)
  idbSave(key, json);
  mirrorTeam(openTeamId(), json, state.gamesHydrated ? state.games : null); // ストア版だけ: 3つめの控え
  try {
    localStorage.setItem(key, json);
    setPersistStatus({ ok: true, error: null });
  } catch (e) {
    // 容量超過。IDB には書けているので即座に失うわけではないが、
    // 二重化が崩れた状態なので利用者に知らせる。
    setPersistStatus({ ok: false, error: e?.name === 'QuotaExceededError' || /quota/i.test(e?.message || '') ? 'quota' : 'unknown' });
  }
}

const deep = (o) => JSON.parse(JSON.stringify(o));

// ------------------------------------------------------------
// ゲーム進行ヘルパー
// ------------------------------------------------------------

// 自チームが攻撃中か
export function isMyTeamBatting(game) {
  return game.isTop !== game.isHome; // 先攻(isHome=false)なら表に攻撃
}

// 現在の打者(lineupエントリ)
export function currentBatter(game) {
  if (!game.lineup.length) return null;
  return game.lineup[settleIndex(game.lineup, game.batterIndex)];
}

// 現在の相手打者(oppLineupエントリ。実名は管理せず記号A〜Tで識別)
export function currentOppBatter(game) {
  if (!game.oppLineup || !game.oppLineup.length) return null;
  return game.oppLineup[settleIndex(game.oppLineup, game.oppBatterIndex)];
}

// reducer内(フック不可)で選手名を引くための素の参照
function playerNameOf(state, id) {
  return state.players.find((p) => p.id === id)?.name || '不明';
}

// 走者移動をUI表示用の1行テキストにする(打者本人以外の走者を対象)
// 呼び出し側は applyRunnerMoves で game.runners が書き換わる前に呼ぶこと
function describeRunnerMoves(state, game, moves) {
  const baseName = ['', '一', '二', '三'];
  return (moves || []).map((mv) => {
    const r = game.runners[mv.from];
    const who = r?.playerId ? playerNameOf(state, r.playerId) : r?.letter || '走者';
    if (mv.to === 'out') return `${baseName[mv.from]}塁走者 ${who}、アウト`;
    if (mv.to === 4) return `${baseName[mv.from]}塁走者 ${who}、得点`;
    return `${baseName[mv.from]}塁走者 ${who}、${baseName[mv.to]}塁へ進塁`;
  });
}

// 打席開始スナップショットを作る
function makeSnapshot(game) {
  return {
    runners: { 1: !!game.runners[1], 2: !!game.runners[2], 3: !!game.runners[3] },
    outs: game.outs,
    inning: game.inning,
    isTop: game.isTop,
    scoreDiff: game.myScore - game.oppScore,
  };
}

// 全員打ちの宣言に打順を合わせる。
// 「全員打ち18人」と宣言しても打順が9人のままなら、ルールは何も起きていないのと同じ。
// 来ているのに打順に入っていない人を、守備に付かない打者(「打」)として後ろに足す。
// 既にある打順は動かさない(打席の記録がその打順に紐づいているため)。
// 宣言人数より来ている人が少ないときは、来ている人数までしか足せない。
function extendLineupForAllBat(g, state) {
  const size = allBatSize(g);
  const lineup = g.lineup || [];
  if (size <= 9 || !lineup.length) return 0;
  const inLineup = new Set(lineup.map((l) => l.playerId).filter(Boolean));
  const here = attendeesOf(g, playablePlayers(state.players));
  let next = Math.max(0, ...lineup.map((l) => Number(l.order) || 0));
  let added = 0;
  for (const p of here) {
    if (lineup.length >= size) break;
    if (inLineup.has(p.id)) continue;
    next += 1;
    lineup.push({ order: next, playerId: p.id, position: '打' });
    inLineup.add(p.id);
    added += 1;
  }
  if (added) g.lineup = lineup;
  return added;
}

// ------------------------------------------------------------
// 記録を直したとき、スコア入力画面に出ている状態も合わせる
//
// 打席の記録を直しても、アウトカウント・得点・走者はそのままだった。
// 回の途中で「ヒットだと思ったら凡打だった」を直しても、画面は元のまま。
//
// アウトは各打席の outsOnPlay と走塁アウトの合計で決まるので、
// 進行中の半回について足し直せば正確に出せる。
// 得点は、直した打席で増えた/減った分だけ動かす(手で直したスコアを壊さない)。
//
// 塁上の走者だけは記録から作り直せない。どの走者がどこまで進んだかは
// 打席ごとに人が選んでいて、その選択自体は保存していないため。
// ここは黙って推測せず、確認をお願いする印を立てる。
// ------------------------------------------------------------
function recountOuts(g, inning, isTop) {
  let outs = 0;
  for (const l of g.playLogs || []) {
    if (Number(l.inning) !== Number(inning) || !!l.isTop !== !!isTop) continue;
    if (l.kind === 'atbat' || l.kind === 'defense') outs += Number(l.payload?.outsOnPlay) || 0;
    else if (l.kind === 'runner' || l.kind === 'sb') outs += Number(l.payload?.outs) || 0;
  }
  return outs;
}

// runsDelta: その打席で増えた得点(減ったなら負)。mine=自チームの得点か
function applyRunsDelta(g, inning, mine, runsDelta) {
  if (!runsDelta) return;
  const key = String(inning);
  if (!g.linescore) g.linescore = {};
  if (!g.linescore[key]) g.linescore[key] = { my: 0, opp: 0 };
  const side = mine ? 'my' : 'opp';
  g.linescore[key][side] = Math.max(0, g.linescore[key][side] + runsDelta);
  if (mine) g.myScore = Math.max(0, (g.myScore || 0) + runsDelta);
  else g.oppScore = Math.max(0, (g.oppScore || 0) + runsDelta);
}

// 直した打席が「いま進行中の半回」なら、アウトカウントを足し直す。
// 3アウトに達したらその半回は終わり(実際に起きていたはずのことをそのまま起こす)。
function syncLiveAfterEdit(g, log) {
  if (!log || g.status !== 'ongoing') return;
  if (Number(log.inning) !== Number(g.inning) || !!log.isTop !== !!g.isTop) return;
  const outs = recountOuts(g, g.inning, g.isTop);
  if (outs >= 3) {
    changeHalf(g);
    return;
  }
  const changed = outs !== g.outs;
  g.outs = outs;
  // 走者は作り直せないので、確認をお願いする
  if (changed || g.runners[1] || g.runners[2] || g.runners[3]) g.runnerCheck = true;
}

// 未開始なら pending(進行中打席バッファ) を用意
function ensurePending(game) {
  if (!game.pending) {
    game.pending = { snapshot: makeSnapshot(game), pitches: [] };
  }
  return game.pending;
}

// 現在投手の PitchingRecord を取得(なければ作成)
function ensurePitchingRecord(game, playerId) {
  let pr = game.pitchingRecords.find((r) => r.playerId === playerId);
  if (!pr) {
    pr = newPitchingRecord({ gameId: game.id, playerId, appearanceOrder: game.pitchingRecords.length + 1 });
    game.pitchingRecords.push(pr);
  }
  if (!pr.pitchesByInning) pr.pitchesByInning = {}; // 旧レコード互換
  return pr;
}

// 投手の球数を delta 分だけ増減(総数+イニング別を同時に更新)。現在のイニングを鍵にする。
function bumpPitches(game, playerId, delta) {
  const pr = ensurePitchingRecord(game, playerId);
  pr.pitches = Math.max(0, pr.pitches + delta);
  const key = String(game.inning);
  pr.pitchesByInning[key] = Math.max(0, (pr.pitchesByInning[key] || 0) + delta);
}

// 相手投手(記号)の球数を delta 分だけ増減。自軍打撃時に相手投手が投げた球を記録する。
function bumpOppPitches(game, letter, delta) {
  if (!game.oppPitchers) game.oppPitchers = {};
  const op = game.oppPitchers[letter] || (game.oppPitchers[letter] = { pitches: 0, pitchesByInning: {} });
  op.pitches = Math.max(0, op.pitches + delta);
  const key = String(game.inning);
  op.pitchesByInning[key] = Math.max(0, (op.pitchesByInning[key] || 0) + delta);
}

// クラッチ判定: 打席開始時点差 + この打席の打点
function judgeClutch(scoreDiffBefore, rbi, myScoreBefore, oppScoreBefore) {
  if (rbi <= 0) return null;
  const after = scoreDiffBefore + rbi;
  if (scoreDiffBefore < 0 && after > 0) return 'comeback'; // 逆転
  if (scoreDiffBefore < 0 && after === 0) return 'tie'; // 同点
  if (scoreDiffBefore === 0 && after > 0) {
    return myScoreBefore === 0 && oppScoreBefore === 0 ? 'first' : 'goahead'; // 先制 / 勝ち越し
  }
  return null;
}

// チェンジ処理(3アウト)
// 1つの回で3アウトを超えることはない。
// 2アウトから併殺を記録する等、成立しないプレイが入口をすり抜けても、
// ここで止めれば投球回(outsRecorded)や「⚡ダブルプレー」の表示までは壊れない。
// 野球の規則そのもの(1つ目のアウトでその回は終わる)なので、
// 丸めているのではなく正しい値にしている。
function capOuts(game) {
  if (game.outs > 3) game.outs = 3;
}

// タイブレークの回は走者を置いて始める。置ける状態(その半回がまだ始まっていない)
// なら置いて true を返す。組み立てそのものは lib/tiebreak.js にある。
function placeTiebreakRunners(game) {
  const plan = tiebreakPlacement(game);
  if (!plan) return false;
  game.runners = plan.runners;
  game.outs = plan.outs;
  game.batterIndex = plan.batterIndex;
  game.oppBatterIndex = plan.oppBatterIndex;
  // 打席の途中で宣言されることがある。投げた球は消さず、
  // 打席開始時のスナップショットだけ置いた走者に合わせ直す
  if (game.pending) game.pending = { ...game.pending, snapshot: makeSnapshot(game) };
  return true;
}

function changeHalf(game) {
  game.outs = 0;
  game.runners = { 1: null, 2: null, 3: null };
  game.pending = null;
  if (game.isTop) {
    game.isTop = false;
  } else {
    game.isTop = true;
    game.inning += 1;
  }
  placeTiebreakRunners(game);
}

// BB/K確定時、タップ漏れがあっても最低限の球数を担保する
function ensureMinimumPitches(pitches, result) {
  const balls = pitches.filter((p) => p.type === 'ball').length;
  const strikes = pitches.filter((p) => p.type === 'strike').length;
  const fouls = pitches.filter((p) => p.type === 'foul').length;
  const out = [...pitches];
  if (result === 'bb') {
    for (let i = balls; i < 4; i++) out.push(newPitch('ball'));
  } else if (result === 'so') {
    // ファウルは2ストライク分まで有効(ファウル2球+空振り1球でも正規の三振)
    const strikeEquiv = strikes + Math.min(fouls, 2);
    for (let i = strikeEquiv; i < 3; i++) out.push(newPitch('strike'));
  }
  return out;
}

// ------------------------------------------------------------
// Reducer
// ------------------------------------------------------------
// 記録のバトン(lib/baton.js): 進行中の試合は、バトンを持つ端末だけが変更できる。
// 画面ごとに止めると漏れる(オーダー・試合結果・音声…どこからでも試合は変えられる)ので、
// ここ1か所で止める。バトンの受け渡しと、クラウドからの反映だけは通す。
const BATON_FREE = new Set(['TAKE_BATON', 'RESOLVE_BATON_CONFLICT', 'MERGE_REMOTE', 'SELECT_GAME', 'SET_GAME_CHEERS']);
const GAME_BY_ID = new Set(['FINISH_GAME', 'UPDATE_GAME_META', 'DELETE_GAME']);
function targetGameId(state, action) {
  if (action.gameId) return action.gameId;
  if (GAME_BY_ID.has(action.type)) return action.id;
  if (action.type === 'UNDO') return state.history[state.history.length - 1]?.gameId || null;
  return null;
}
export function reducer(state, action) {
  if (!BATON_FREE.has(action.type)) {
    const gid = targetGameId(state, action);
    if (gid && lockedFor(state.games[gid], deviceId())) return state;
  }
  const next = reduce(state, action);
  return handOff(state, next, action);
}

// 攻守交代で自動的にバトンを渡す(lib/baton.js の batonPlan)。半回が変わったときだけ
function handOff(prev, next, action) {
  if (next === prev || BATON_FREE.has(action.type)) return next;
  const gid = targetGameId(prev, action);
  const a = prev.games[gid];
  const b = next.games[gid];
  if (!a || !b || (a.inning === b.inning && a.isTop === b.isTop)) return next;
  const target = nextRecorderFor(b, isMyTeamBatting(b), deviceId());
  if (!target) return next;
  const g = { ...b, recorder: { id: target.id, name: target.name || '', at: Date.now() }, updatedAt: Date.now() };
  return { ...next, games: { ...next.games, [gid]: g }, history: next.history.filter((h) => h.gameId !== gid) };
}

function reduce(state, action) {
  switch (action.type) {
    // ===== 全体 =====
    case 'HYDRATE': {
      // Firestore等からの全置換(スキーマは同一)
      return { ...state, ...action.payload };
    }
    case 'IMPORT_BACKUP': {
      // バックアップJSONからの全置換。旧スキーマの試合には既定値を補う
      const b = action.payload || {};
      const games = Object.fromEntries(
        Object.entries(b.games || {}).map(([id, g]) => [id, ensureOppFields(g)])
      );
      const settings = { ...state.settings, ...(b.settings || {}) };
      settings.edition = normalizeEdition(settings.edition) || DEFAULT_EDITION;
      return {
        ...state,
        players: Array.isArray(b.players) ? b.players : [],
        members: Array.isArray(b.members) ? b.members : [],
        games,
        currentGameId: b.currentGameId && games[b.currentGameId] ? b.currentGameId : null,
        settings,
        demoLoaded: !!b.demoLoaded,
        pendingDeletes: b.pendingDeletes && typeof b.pendingDeletes === 'object'
          ? { games: b.pendingDeletes.games || [], players: b.pendingDeletes.players || [], crew: b.pendingDeletes.crew || [] }
          : { games: [], players: [], crew: [] },
        history: [], // 別データ由来のUndo履歴は破棄
      };
    }
    case 'SET_CLOUD_STATUS':
      return { ...state, cloudStatus: action.status };
    case 'MERGE_REMOTE': {
      // Firestoreからの差分反映: 試合は updatedAt が新しい方を採用(Last-Write-Wins)
      // 削除待ち(pendingDeletes)のidはクラウド削除が済むまで復活させない
      const pd = state.pendingDeletes || { games: [], players: [], crew: [] };
      const delG = new Set(pd.games || []);
      const delP = new Set(pd.players || []);
      const delC = new Set(pd.crew || []);
      // クラウド上の「削除済みの印」。誰かが消した項目は、こちらに残っていても消す
      // (これが無いと、消した端末以外が持ち続け、次の起動で再アップロードして復活する)。
      const dead = (r) => !!(r && r.deleted);
      const games = { ...state.games };
      let conflicts = state.batonConflicts || {};
      let history = state.history;
      for (const g of action.games || []) {
        if (delG.has(g.id)) continue; // 削除待ちは無視
        const local = games[g.id];
        if (dead(g)) {
          // 削除より後に手元で更新していた場合だけ残す(その更新が再送されて復活する)
          if (!local || (g.deletedAt || 0) >= (local.updatedAt || 0)) delete games[g.id];
          continue;
        }
        // どちらを採るかはバトンで決める(lib/baton.js)。同じ持ち主の間は新しい方
        const pick = chooseRemote(local, g, deviceId());
        if (pick.take !== 'remote') continue;
        // 電波の無い間に付けた記録が、引き継いだ相手の側に無い。黙って捨てずに取っておく
        if (pick.conflict) conflicts = { ...conflicts, [g.id]: local };
        // 別の端末の記録に置き換わったら、この試合の「元に戻す」は捨てる
        // (古い状態へ戻すと、相手が付けた打席ごと消える)
        if (local && (g.updatedAt || 0) > (local.updatedAt || 0)) history = history.filter((h) => h.gameId !== g.id);
        games[g.id] = ensureOppFields(g);
      }
      const pmap = new Map(state.players.map((p) => [p.id, p]));
      for (const p of action.players || []) {
        if (delP.has(p.id)) continue;
        if (dead(p)) pmap.delete(p.id);
        else pmap.set(p.id, p);
      }
      const players = [...pmap.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      // 参加メンバー(公式クラウドではcrewコレクション)も同様にidマージ
      let members = state.members || [];
      if (action.crew) {
        const mmap = new Map(members.map((m) => [m.id, m]));
        for (const m of action.crew) {
          if (delC.has(m.id)) continue;
          if (dead(m)) mmap.delete(m.id);
          else mmap.set(m.id, m);
        }
        members = [...mmap.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      }
      const currentGameId = state.currentGameId && !games[state.currentGameId] ? null : state.currentGameId;
      return { ...state, games, players, members, currentGameId, batonConflicts: conflicts, history };
    }
    // CloudSyncがクラウド削除に成功したらトゥームストーンから外す
    case 'CLEAR_PENDING_DELETE': {
      const pd = state.pendingDeletes || { games: [], players: [], crew: [] };
      const rm = new Set(action.ids || []);
      return { ...state, pendingDeletes: { ...pd, [action.bucket]: (pd[action.bucket] || []).filter((id) => !rm.has(id)) } };
    }
    // 誤削除の復元: 直前に削除した項目を元の位置に戻し、削除待ちも取り消す。
    // クラウド接続時は、pendingDeletesから外れ、項目が復活することで
    // CloudSyncのpushが再アップロードして整合する。
    case 'RESTORE_DELETED': {
      const d = state.lastDeleted;
      if (!d) return state;
      if (d.kind === 'player') {
        const players = [...state.players];
        const at = Math.min(Math.max(d.idx ?? players.length, 0), players.length);
        players.splice(at, 0, d.item);
        return { ...state, players, pendingDeletes: removeTomb(state.pendingDeletes, 'players', d.item.id), lastDeleted: null };
      }
      if (d.kind === 'member') {
        const members = [...(state.members || [])];
        const at = Math.min(Math.max(d.idx ?? members.length, 0), members.length);
        members.splice(at, 0, d.item);
        return { ...state, members, pendingDeletes: removeTomb(state.pendingDeletes, 'crew', d.item.id), lastDeleted: null };
      }
      if (d.kind === 'game') {
        return {
          ...state,
          games: { ...state.games, [d.item.id]: d.item },
          currentGameId: d.prevCurrentGameId ?? state.currentGameId,
          pendingDeletes: removeTomb(state.pendingDeletes, 'games', d.item.id),
          lastDeleted: null,
        };
      }
      return { ...state, lastDeleted: null };
    }
    case 'DISMISS_DELETED':
      return { ...state, lastDeleted: null };
    // IndexedDB から読み出した試合を state へ流し込む。
    // 起動直後は索引から作った仮データ(_stub)しか無いので、それを本体に置き換える。
    // 読み込み中に編集された試合(_stub が外れているもの)は上書きしない。
    case 'HYDRATE_GAMES': {
      // 読み出しに失敗したとき(ok=false)は hydrated を立てない。
      // 立ててしまうと、次の保存で「state に無い試合」として IndexedDB 側が
      // 消される。読めないときは何もしないのが安全。
      if (!action.ok) return state;
      const games = { ...state.games };
      for (const [id, g] of Object.entries(action.games || {})) {
        if (games[id] && !games[id]._stub) continue; // 既に手元のほうが新しい
        games[id] = ensureOppFields(g);
      }
      return { ...state, games, gamesHydrated: true };
    }
    case 'UPDATE_SETTINGS':
      // 言語は端末に1つ持つので、チームのデータとは別に書き出す(lib/langStore.js)
      if (action.patch && action.patch.lang) saveLang(action.patch.lang);
      return { ...state, settings: { ...state.settings, ...action.patch } };

    // ===== 記録員(スコアラー) =====
    // 流れタグは記録員の読みそのものなので、誰が付けた試合かを残さないと
    // 当たったのか外したのかを積み上げられない。
    case 'ADD_SCORER': {
      const name = String(action.name || '').trim();
      if (!name) return state;
      const list = state.settings.scorers || [];
      if (list.some((s) => s.name === name)) return state; // 同じ名前を二重に作らない
      return { ...state, settings: { ...state.settings, scorers: [...list, { id: action.id || uid(), name }] } };
    }
    case 'RENAME_SCORER': {
      const name = String(action.name || '').trim();
      if (!name) return state;
      const list = (state.settings.scorers || []).map((s) => (s.id === action.scorerId ? { ...s, name } : s));
      return { ...state, settings: { ...state.settings, scorers: list } };
    }
    case 'REMOVE_SCORER': {
      // 名簿から外すだけ。試合やタグに焼き込まれた記録員IDは触らない
      // (過去の試合の「誰が付けたか」を後から消すのは記録の書き換えになる)
      const list = (state.settings.scorers || []).filter((s) => s.id !== action.scorerId);
      return { ...state, settings: { ...state.settings, scorers: list } };
    }
    // ===== 記録のバトン =====
    // この端末が記録係になる。at が新しい方が正なので、ほかの端末は届いた時点で見るだけになる
    case 'TAKE_BATON': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      g.recorder = newRecorder(action.name);
      noteRecorder(g, g.recorder);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: state.history.filter((h) => h.gameId !== g.id) };
    }
    // 攻守交代で自動的にバトンを渡す設定(任意)。記録係の端末だけが変えられる
    case 'SET_BATON_PLAN': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      const pl = action.plan;
      g.batonPlan = pl && pl.on
        ? (pl.mode === 'rotate'
          ? { on: true, mode: 'rotate', rotation: (pl.rotation || []).filter((r) => r?.id).slice(0, 3), every: Math.max(1, Math.min(9, Math.round(Number(pl.every) || 1))) }
          : { on: true, mode: 'sides', offense: pl.offense || null, defense: pl.defense || null })
        : { on: false };
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    // 電波の無い間に付けた記録と、その間に引き継いだ相手の記録がぶつかったときの決着。
    // keep: 'mine' = 取っておいた自分の記録でバトンごと取り返す / 'theirs' = 自分の分を捨てる
    case 'RESOLVE_BATON_CONFLICT': {
      const all = { ...(state.batonConflicts || {}) };
      const mine = all[action.gameId];
      delete all[action.gameId];
      if (action.keep !== 'mine' || !mine) return { ...state, batonConflicts: all };
      const g = deep(mine);
      g.recorder = newRecorder(action.name);
      g.updatedAt = Date.now();
      return {
        ...state, batonConflicts: all, games: { ...state.games, [g.id]: g },
        history: state.history.filter((h) => h.gameId !== g.id),
      };
    }
    // 記録のしかたを試合の途中で変える(かんたん ⇄ くわしく)。それまでの記録には触れない
    case 'SET_RECORD_MODE': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      g.recordMode = action.mode === 'simple' ? 'simple' : 'detail';
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    case 'SET_GAME_SCORER': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      g.scorerId = action.scorerId || null;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    // 区間の文章を記録員が書き直したもの。自動の下書きは記録からしか組めないので、
    // 見ていたことを書けるのは記録員だけ。空にしたら下書きへ戻す(消すのではなく戻す)
    case 'SET_FLOW_NOTE': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      if (!g.flowNotes) g.flowNotes = {};
      const text = String(action.text || '').trim();
      if (text) g.flowNotes[action.key] = text;
      else delete g.flowNotes[action.key];
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // 相手との力の差。記録そのものは1つも変わらず、読み方(勝率・流れ)だけが変わる。
    // 途中で気づいて直せるように、試合中でも変更できるようにしてある
    case 'SET_TEAM_GAP': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      g.teamGap = action.gap || 'even';
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // ===== デモデータ =====
    case 'LOAD_DEMO': {
      // 本物の記録の処理(この reducer)で、台本の試合を記録する(lib/demo.js)
      const { players, games } = generateDemoData(reducer, { ...initialState, settings: state.settings });
      const gameMap = { ...state.games };
      for (const g of games) gameMap[g.id] = g;
      const existingIds = new Set(state.players.map((p) => p.id));
      const mergedPlayers = [...state.players, ...players.filter((p) => !existingIds.has(p.id))];
      return { ...state, players: mergedPlayers, games: gameMap, demoLoaded: true };
    }
    case 'CLEAR_DEMO': {
      const games = Object.fromEntries(Object.entries(state.games).filter(([id]) => !id.startsWith('demo-')));
      // デモの選手で始めた試しの試合が残っているなら、そこに出ている選手は消さない(消すと、その試合の名前が分からなくなる)
      const left = JSON.stringify(games);
      const players = state.players.filter((p) => !p.id.startsWith('demo-') || left.includes(`"${p.id}"`));
      const currentGameId = state.currentGameId?.startsWith('demo-') ? null : state.currentGameId;
      // 消した試合の「取消」も残さない(あとで本番の試合で「取消」を押すと、消したはずの試合が戻ってきていた)
      return { ...state, games, players, currentGameId, demoLoaded: false, history: state.history.filter((h) => !String(h.gameId).startsWith('demo-')) };
    }

    // ===== 選手 =====
    case 'ADD_PLAYER': {
      // provisional: 名簿に居ない人をその場で入れる(交代など)。名前が空なら仮の名前を振る
      const name = String(action.name || '').trim()
        || nextProvisionalNames(state.players, 1, state.settings.lang || 'ja')[0];
      const p = newPlayer(name, action.number || '', {
        throws: action.throws || '', bats: action.bats || '', entryYear: action.entryYear ?? null,
        id: action.id || undefined, provisional: !!action.provisional && !String(action.name || '').trim(),
      });
      return { ...state, players: [...state.players, p] };
    }
    // 貼り付けた名簿から選手を登録する(lib/rosterPaste.js)。同じ名前の選手が居ればその人を使う。
    // gameId があり、まだ打席の無い試合なら、その並びで打順と守備位置も組む
    case 'IMPORT_ROSTER': {
      const rows = (action.rows || []).filter((r) => r && String(r.name || '').trim());
      if (!rows.length) return state;
      // 打順の外の先発投手(DH制の「投手 藤田」)。選手の登録はほかの行と同じ
      const outP = action.pitcher && String(action.pitcher.name || '').trim() ? { ...action.pitcher, position: '投' } : null;
      const byName = new Map(state.players.filter((p) => !p.archivedAt).map((p) => [normalizeName(p.name), p]));
      const players = [...state.players];
      const ids = rows.map((r) => {
        const hit = byName.get(normalizeName(r.name));
        if (hit) return hit.id;
        const p = newPlayer(String(r.name).trim(), r.number || '', { position: r.position && r.position !== 'DH' ? r.position : '' });
        players.push(p);
        byName.set(normalizeName(p.name), p);
        return p.id;
      });
      let outPid = null;
      if (outP) {
        const hit = byName.get(normalizeName(outP.name));
        if (hit) outPid = hit.id;
        else { const p = newPlayer(String(outP.name).trim(), outP.number || '', { position: '投' }); players.push(p); outPid = p.id; }
        if (ids.includes(outPid)) outPid = null; // 打順にも居る人なら打順の外ではない
      }
      let next = { ...state, players };
      const g0 = action.gameId ? state.games[action.gameId] : null;
      if (!g0 || (g0.atBats?.length || 0) > 0) return next;
      const pos = lineupPositions(rows);
      const lineup = ids.map((playerId, i) => ({ order: i + 1, playerId, position: pos[i] }));
      if (Array.isArray(g0.attendees)) {
        const g = deep(g0);
        g.attendees = [...new Set([...g.attendees, ...ids, ...(outPid ? [outPid] : [])])];
        next = { ...next, games: { ...next.games, [g.id]: g } };
      }
      next = reduce(next, { type: 'SET_LINEUP', gameId: action.gameId, lineup });
      const pitcherId = lineup.find((l) => l.position === '投')?.playerId || outPid;
      return pitcherId ? reduce(next, { type: 'SET_PITCHER', gameId: action.gameId, playerId: pitcherId, label: action.pitcherLabel }) : next;
    }
    // 選手登録なしで試合を始める。仮の選手を9人作り、打順と守備位置を既定で埋める。
    // 名前はあとから入れられる(記録は選手IDに付いているので、入れた時点で全部その名前になる)
    case 'START_WITH_PLACEHOLDERS': {
      const g0 = state.games[action.gameId];
      if (!g0 || g0.lineup.length) return state;
      const names = nextProvisionalNames(state.players, 9, state.settings.lang || 'ja');
      const added = names.map((nm) => newPlayer(nm, '', { provisional: true }));
      const lineup = added.map((pl, i) => ({ order: i + 1, playerId: pl.id, position: FIELD_POSITIONS[i] }));
      let next = { ...state, players: [...state.players, ...added] };
      if (Array.isArray(g0.attendees)) {
        const g = deep(g0);
        g.attendees = [...g.attendees, ...added.map((pl) => pl.id)];
        next = { ...next, games: { ...next.games, [g.id]: g } };
      }
      next = reduce(next, { type: 'SET_LINEUP', gameId: action.gameId, lineup });
      return reduce(next, { type: 'SET_PITCHER', gameId: action.gameId, playerId: added[0].id, label: action.pitcherLabel });
    }
    case 'UPDATE_PLAYER': {
      const players = state.players.map((p) => (p.id === action.id ? { ...p, ...action.patch } : p));
      return { ...state, players };
    }
    // ===== 主将・副主将 =====
    // 主将は1人だけ。同じ役割を別の選手に付けたら、前の選手からは自動で外す
    // (2人が主将になっている状態を作らせない)。副主将は2人まで許す。
    case 'SET_TEAM_ROLE': {
      const { id, role } = action; // role: 'captain' | 'vice' | ''
      const limit = role === 'captain' ? 1 : role === 'vice' ? 2 : 0;
      const others = state.players.filter((p) => p.id !== id && p.teamRole === role);
      const drop = new Set(others.slice(0, Math.max(0, others.length - (limit - 1))).map((p) => p.id));
      const players = state.players.map((p) => {
        if (p.id === id) return { ...p, teamRole: role };
        if (role && drop.has(p.id)) return { ...p, teamRole: '' };
        return p;
      });
      return { ...state, players };
    }

    // ===== 選手のアーカイブ(卒業・退部) =====
    // 削除ではない。記録は1件も失わず、名簿の前面とオーダー編成の候補から外れるだけ。
    // 通算成績には引き続き含まれ(チームの歴史)、年度スコープでは自動的に外れる。
    // ids で複数人をまとめて処理できる(年度の締めで使う)。
    case 'ARCHIVE_PLAYERS': {
      const ids = new Set(action.ids || (action.id ? [action.id] : []));
      if (!ids.size) return state;
      const at = Date.now();
      const players = state.players.map((p) => (ids.has(p.id)
        ? { ...p, archivedAt: at, archivedYear: action.year ?? null, archiveNote: action.note || '' }
        : p));
      return { ...state, players };
    }
    // アーカイブから戻す(付け間違い・出戻り)。1タップで元に戻せることが誤操作の備えになる。
    case 'UNARCHIVE_PLAYERS': {
      const ids = new Set(action.ids || (action.id ? [action.id] : []));
      if (!ids.size) return state;
      const players = state.players.map((p) => (ids.has(p.id)
        ? { ...p, archivedAt: null, archivedYear: null, archiveNote: '' }
        : p));
      return { ...state, players };
    }
    // ===== 同名で二重登録された選手の統合 =====
    // 同じ人が2件の選手レコードに分かれていると、打順移動の検出や通算成績が分断される
    // (例: 8番の平川と9番の平川が別人扱いになる)。全試合の参照を keepId に付け替え、
    // 重複レコードを削除して1人にまとめる。背番号など空欄の項目は残る側に補完する。
    case 'MERGE_PLAYERS': {
      const { keepId, mergeId } = action;
      if (!keepId || !mergeId || keepId === mergeId) return state;
      const keep = state.players.find((p) => p.id === keepId);
      const dup = state.players.find((p) => p.id === mergeId);
      if (!keep || !dup) return state;

      const games = {};
      for (const [gid, g0] of Object.entries(state.games)) {
        const g = deep(g0);
        remapPlayerInGame(g, mergeId, keepId); // 付け替えが起きた試合は updatedAt も進む
        games[gid] = g;
      }
      const filled = fillPlayerGaps(keep, dup);
      // まとめた側のIDを覚えておく。クラウドの応援コインなど、試合の外にあって
      // 付け替えられない記録を、残す側の選手として読むため
      filled.mergedIds = [...new Set([...(keep.mergedIds || []), mergeId, ...(dup.mergedIds || [])])];
      return {
        ...state,
        games,
        players: state.players.filter((p) => p.id !== mergeId).map((p) => (p.id === keepId ? filled : p)),
        pendingDeletes: mergeId.startsWith('demo-') ? state.pendingDeletes : addTomb(state.pendingDeletes, 'players', [mergeId]),
      };
    }

    case 'DELETE_PLAYER': {
      const idx = state.players.findIndex((p) => p.id === action.id);
      const item = state.players[idx];
      if (!item) return state;
      return {
        ...state,
        players: state.players.filter((p) => p.id !== action.id),
        pendingDeletes: action.id.startsWith('demo-') ? state.pendingDeletes : addTomb(state.pendingDeletes, 'players', [action.id]),
        lastDeleted: { kind: 'player', label: item.name, item, idx },
      };
    }

    // その他(記述式メモ): 判断に迷う不明なプレイを、とりあえず自由記述で残す。
    // 後からAIが正式なスコア記録へ変換・提案する材料にする(payload.memoに原文を保持)。
    case 'ADD_NOTE': {
      const g = deep(state.games[action.gameId]);
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'note',
        text: `📝 メモ: ${action.text}`,
        payload: { memo: action.text, resolved: false },
      }));
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // 臨時代走(courtesy runner): 塁上の走者だけを別選手に差し替え、打順(lineup)は変えない。
    // → 元の選手は次の打席で通常どおり出場でき、ラインナップに"復帰"する。
    // 得点・盗塁などの走塁記録は臨時代走側(runner.playerId)に付く。
    case 'COURTESY_RUNNER': {
      const g = deep(state.games[action.gameId]);
      const r = g.runners[action.base];
      if (!r) return state;
      const origId = r.playerId;
      const nm = (id) => state.players.find((p) => p.id === id)?.name || '走者';
      g.runners[action.base] = { ...r, playerId: action.playerId, courtesyFor: origId };
      g.usedPlayerIds = [...new Set([...g.usedPlayerIds, action.playerId])];
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'runner',
        text: `臨時代走: ${nm(action.playerId)} (${nm(origId)}に代わり)`,
        payload: { moves: [], playerId: action.playerId, courtesyFor: origId },
      }));
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // 左右別split用: 相手投手/相手打者の投打(記号ごと)を記録
    case 'SET_OPP_HAND': {
      const g = deep(state.games[action.gameId]);
      const key = action.which === 'pitcher' ? 'oppPitcherHands' : 'oppBatterHands';
      g[key] = { ...(g[key] || {}), [action.letter]: action.hand };
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // ===== 参加メンバー(マネージャー/応援等) =====
    case 'ADD_MEMBER':
      return { ...state, members: [...(state.members || []), newMember(action.name, action.role)] };
    case 'UPDATE_MEMBER': {
      const members = (state.members || []).map((m) => (m.id === action.id ? { ...m, ...action.patch } : m));
      return { ...state, members };
    }
    case 'DELETE_MEMBER': {
      const members = state.members || [];
      const idx = members.findIndex((m) => m.id === action.id);
      const item = members[idx];
      if (!item) return state;
      return {
        ...state,
        members: members.filter((m) => m.id !== action.id),
        pendingDeletes: addTomb(state.pendingDeletes, 'crew', [action.id]),
        lastDeleted: { kind: 'member', label: item.name, item, idx },
      };
    }

    // ===== 試合 =====
    // 先攻・後攻を決める/入れ替える。まだプレーを記録していない試合だけ
    case 'SET_HOME_AWAY': {
      const g0 = state.games[action.gameId];
      if (!g0 || !gameUntouched(g0)) return state;
      const g = deep(g0);
      const wasUndecided = g.homeUndecided;
      g.isHome = !!action.isHome;
      g.homeUndecided = false;
      // オーダーを前もって組んだ試合は、作った時刻ではなく決まった時刻を試合開始にする(時間制限の判定)
      if (wasUndecided) g.startedAt = Date.now();
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // 守備につくときの守備位置の確認が済んだ(この回の表裏)。試合に持たせて同期するので、
    // 記録係が交代しても、同じ回でもう一度聞かない。取り消しの対象にはしない
    case 'MARK_DEFENSE_CONFIRMED': {
      const g0 = state.games[action.gameId];
      if (!g0 || g0.defConfirmed === action.key) return state;
      const g = { ...g0, defConfirmed: action.key, updatedAt: Date.now() };
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    // 観戦の応援(スタンプ・応援コイン)の結果を試合に残す。クラウドの応援の表から作った要約。
    // 試合結果タブで見られ、試合と一緒に同期される。取り消しの対象にはしない(記録ではないため)
    case 'SET_GAME_CHEERS': {
      const g0 = state.games[action.gameId];
      if (!g0 || !action.cheers) return state;
      if (JSON.stringify(g0.cheers || null) === JSON.stringify(action.cheers)) return state;
      const g = { ...g0, cheers: action.cheers, updatedAt: Date.now() };
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    case 'CREATE_GAME': {
      const { oppRoster, ...rest } = action.payload || {};
      // 作った時点のエディションと区分を焼き込む(画面からは渡さない。設定が正)
      const g = newGame({ ...rest, edition: state.settings.edition || null, kind: kindOf(state.settings) });
      // 作った端末が最初の記録係(lib/baton.js)
      g.recorder = newRecorder();
      noteRecorder(g, g.recorder);
      // 前回の対戦から相手の並びを引き継ぐ。名前を入れる手間が「次に当たるとき」に
      // 返ってくることが、相手選手名を入力し続けてもらえるかどうかの分かれ目になる。
      if (oppRoster) {
        if (oppRoster.lineup?.length) {
          g.oppLineup = oppRoster.lineup.map((l) => ({ order: l.order, letter: l.letter, position: l.position || '' }));
          g.oppUsedLetters = g.oppLineup.map((l) => l.letter);
        }
        g.oppNames = { ...(oppRoster.oppNames || {}) };
        g.oppPositions = { ...(oppRoster.oppPositions || {}) };
        g.oppBatterHands = { ...(oppRoster.oppBatterHands || {}) };
        g.oppPitcherHands = { ...(oppRoster.oppPitcherHands || {}) };
        if (oppRoster.oppPitcherLetter) g.oppPitcherLetter = oppRoster.oppPitcherLetter;
      }
      return { ...state, games: { ...state.games, [g.id]: g }, currentGameId: g.id };
    }
    // ===== 入力の練習(components/Practice.jsx) =====
    // みんなには送らない試合を、チームの選手で、すぐ打席を入れられる形まで作る。
    // id を 'demo-' で始めるので、クラウドには送られず、消しても消した印は残らない。集計にも入らない(realGames)
    case 'START_PRACTICE': {
      const going = Object.values(state.games).find((g) => g.practice && g.status === 'ongoing');
      if (going) return { ...state, currentGameId: going.id };
      const lang = state.settings.lang || 'ja';
      const mine = playablePlayers(state.players).filter((p) => !isDemo(p));
      // 9人に足りないぶんは、デモの選手を借りる(選手一覧には出ない。練習を終えたら返す)
      const guests = mine.length >= 9 ? [] : demoPlayers(lang).slice(0, 9 - mine.length);
      const have = new Set(state.players.map((p) => p.id));
      const g = newGame({
        opponent: translate(lang, 'practice.opponent'), origin: 'demo', edition: state.settings.edition || null, kind: kindOf(state.settings),
        recordMode: state.settings.lastRecordMode || 'simple',
      });
      g.id = `demo-practice-${g.id}`;
      g.practice = true;
      g.recorder = newRecorder();
      // 守備位置を登録していない選手は、空いている位置に名簿の順で入れる(練習なので、まちがっていても困らない)
      const { lineup } = autoLineupFrom([...mine, ...guests], { max: 9 });
      const free = FIELD_POSITIONS.filter((pos) => !lineup.some((l) => l.position === pos));
      const order = lineup.map((l) => (FIELD_POSITIONS.includes(l.position) ? l : { ...l, position: free.shift() }));
      let next = { ...state, players: [...state.players, ...guests.filter((p) => !have.has(p.id))], games: { ...state.games, [g.id]: g }, currentGameId: g.id };
      next = reduce(next, { type: 'SET_LINEUP', gameId: g.id, lineup: order });
      const starter = next.players.find((p) => p.id === order.find((l) => l.position === '投').playerId);
      next = reduce(next, { type: 'SET_PITCHER', gameId: g.id, playerId: starter.id, label: translate(lang, 'pt.starterLog', { name: starter.name }) });
      return { ...next, history: state.history }; // 用意したところまでは、取り消しの対象にしない
    }
    // 練習を終える。keep なら、その試合を本番の記録に変える(まちがって練習のまま付けてしまった試合を救う)
    case 'END_PRACTICE': {
      const g0 = state.games[action.id];
      if (!g0?.practice) return state;
      const { [g0.id]: _gone, ...games } = state.games; // eslint-disable-line no-unused-vars
      let players = state.players;
      let currentGameId = state.currentGameId === g0.id ? null : state.currentGameId;
      if (action.keep) {
        // デモから借りた選手は「名前がまだの選手」に、練習で足した人はその名前のまま、チームの選手にする
        // ('demo-' の id のままだと、ほかの端末に届かない)
        const borrowed = players.filter((p) => isDemo(p) && g0.usedPlayerIds.includes(p.id));
        const blank = nextProvisionalNames(players, borrowed.length, state.settings.lang || 'ja');
        const fresh = borrowed.map((p, i) => (/^demo-p\d+$/.test(p.id) ? newPlayer(blank[i], '', { provisional: true }) : { ...p, id: uid() }));
        const id = g0.id.replace('demo-practice-', '');
        let text = JSON.stringify(g0).split(g0.id).join(id);
        borrowed.forEach((p, i) => { text = text.split(`"${p.id}"`).join(`"${fresh[i].id}"`); });
        const { practice, practiceUndo, ...real } = JSON.parse(text); // eslint-disable-line no-unused-vars
        games[id] = { ...real, origin: 'live', opponent: '', updatedAt: Date.now() };
        noteRecorder(games[id], games[id].recorder);
        players = [...players, ...fresh];
        currentGameId = id;
      }
      if (!state.demoLoaded) {
        const left = JSON.stringify(games);
        players = players.filter((p) => !isDemo(p) || left.includes(`"${p.id}"`));
      }
      return { ...state, games, players, currentGameId, history: state.history.filter((h) => h.gameId !== g0.id) };
    }
    case 'SELECT_GAME':
      return { ...state, currentGameId: action.id };
    case 'IMPORT_BOX_GAME': {
      // 指定フォーマットCSVから作った完成済み試合を挿入。選手は名前照合(なければ新規作成)。
      const { meta, linescore, batters, pitchers } = action.payload;
      let players = [...state.players];
      const findOrCreate = (name, number) => {
        let p = players.find((x) => x.name === name);
        if (!p) { p = newPlayer(name, number || ''); players = [...players, p]; }
        return p.id;
      };
      const importedBatting = (batters || []).map(({ name, number, ...stats }) => ({ playerId: findOrCreate(name, number), ...stats }));
      const importedPitching = (pitchers || []).map(({ name, ...stats }) => ({ playerId: findOrCreate(name), ...stats }));
      let myScore = 0, oppScore = 0;
      const lsKeys = Object.keys(linescore || {});
      if (lsKeys.length) {
        for (const k of lsKeys) { myScore += linescore[k].my || 0; oppScore += linescore[k].opp || 0; }
      } else if (meta.myScore != null || meta.oppScore != null) {
        myScore = meta.myScore || 0; oppScore = meta.oppScore || 0;
      } else {
        myScore = (batters || []).reduce((s, b) => s + (b.runs || 0), 0);
      }
      const g = {
        ...newGame({
          opponent: meta.opponent, date: meta.date || undefined, isHome: meta.isHome, season: meta.season,
          edition: state.settings.edition || null, kind: kindOf(state.settings), origin: 'import',
        }),
        status: 'finished', myScore, oppScore, linescore: linescore || {},
        importedBatting, importedPitching,
        inning: Math.max(1, lsKeys.length), isTop: false,
      };
      return { ...state, players, games: { ...state.games, [g.id]: g } };
    }
    case 'DELETE_GAME': {
      const removed = state.games[action.id];
      const games = { ...state.games };
      delete games[action.id];
      const currentGameId = state.currentGameId === action.id ? null : state.currentGameId;
      const pendingDeletes = action.id.startsWith('demo-') ? state.pendingDeletes : addTomb(state.pendingDeletes, 'games', [action.id]);
      const lastDeleted = removed
        ? { kind: 'game', label: `${removed.date || ''} vs ${removed.opponent || ''}`.trim(), item: removed, prevCurrentGameId: state.currentGameId }
        : state.lastDeleted;
      return { ...state, games, currentGameId, pendingDeletes, lastDeleted, history: state.history.filter((h) => h.gameId !== action.id) };
    }
    case 'DELETE_ALL_GAMES': {
      // 全試合を削除(登録選手・チーム設定は保持)。
      // デモ由来の試合・選手(id が 'demo-' で始まる)も一緒に片付ける
      const players = state.players.filter((p) => !p.id.startsWith('demo-'));
      const gameIds = Object.keys(state.games).filter((id) => !id.startsWith('demo-'));
      const delPlayerIds = state.players.filter((p) => p.id.startsWith('demo-')).map((p) => p.id);
      let pd = addTomb(state.pendingDeletes, 'games', gameIds);
      if (delPlayerIds.length) pd = addTomb(pd, 'players', delPlayerIds);
      return { ...state, games: {}, players, currentGameId: null, demoLoaded: false, pendingDeletes: pd, history: [] };
    }
    case 'RESET_ALL': {
      // 完全初期化: 選手・メンバー・試合をすべて消す。チーム名など設定は保持する
      // クラウド接続時も反映されるよう、消した全idをトゥームストーンに記録
      let pd = addTomb(state.pendingDeletes, 'games', Object.keys(state.games).filter((id) => !id.startsWith('demo-')));
      pd = addTomb(pd, 'players', state.players.map((p) => p.id).filter((id) => !id.startsWith('demo-')));
      pd = addTomb(pd, 'crew', (state.members || []).map((m) => m.id));
      return {
        ...state,
        players: [],
        members: [],
        games: {},
        currentGameId: null,
        demoLoaded: false,
        pendingDeletes: pd,
        history: [],
      };
    }
    case 'FINISH_GAME': {
      const g = deep(state.games[action.id]);
      g.status = 'finished';
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    case 'UPDATE_GAME_META': {
      // 試合の対戦相手・日付・シーズンを後から編集
      const g = deep(state.games[action.id]);
      if (!g) return state;
      Object.assign(g, action.patch); // { opponent, date, season, gameType }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // ===== オーダー =====
    case 'SET_LINEUP': {
      const g = deep(state.games[action.gameId]);
      g.lineup = action.lineup; // [{order, playerId, position}]
      // 試合開始前(まだ打席が無い)のスタメンをスナップショット保存。
      // lineup は交代で書き換わるため、伝統表記(先発の守備位置)の生成にはこれを使う。
      if (!(g.atBats?.length)) g.startingLineup = action.lineup.map((l) => ({ ...l }));
      g.usedPlayerIds = [...new Set([...g.usedPlayerIds, ...action.lineup.map((l) => l.playerId).filter(Boolean)])];
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    case 'SUBSTITUTE': {
      // 代打・代走・守備交代: lineupの1枠を入れ替える
      const g = deep(state.games[action.gameId]);
      const slot = g.lineup.find((l) => l.order === action.order);
      if (!slot) return state;
      // 同じ選手が2つの打順を占めることはない。占めると打席も成績も
      // 二重に付き、打順の追跡も壊れる。
      // 入力シートは打順に居る選手を候補から外しているが、音声は照合に
      // 失敗すると全選手から拾い直すので、ここでも止める
      if (g.lineup.some((l) => l.order !== action.order && l.playerId === action.playerId)) {
        return state;
      }
      const outgoing = slot.playerId;
      slot.playerId = action.playerId;
      clearVacancy(slot);
      if (action.position) slot.position = action.position;
      if (outgoing && !g.retiredPlayerIds.includes(outgoing)) g.retiredPlayerIds.push(outgoing);
      if (!g.usedPlayerIds.includes(action.playerId)) g.usedPlayerIds.push(action.playerId);
      // 代走: 塁上の走者も差し替える
      if (action.asRunner) {
        for (const b of [1, 2, 3]) {
          if (g.runners[b]?.playerId === outgoing) g.runners[b] = { ...g.runners[b], playerId: action.playerId };
        }
      }
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'sub',
        text: action.label || '選手交代',
        // kind(ph/pr/def)とposition を残し、伝統的な位置表記(打/走+守備位置)を後から再現できるようにする
        payload: { order: action.order, in: action.playerId, out: outgoing, kind: action.kind || (action.asRunner ? 'pr' : 'def'), position: action.position || null },
      }));
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // 選手交代をまとめて(交代ボード)。何人でも1回で確定し、1回の取り消しで戻る。
    //   subs:      [{ order, playerId, kind: 'ph'|'pr'|'def', label }]  その打順に入る選手
    //   positions: { [order]: 守備位置 }  確定後の守備位置(書いていない打順は今のまま)
    //   adds:      [{ order, playerId, position, label }]  打順のうしろに加わる(遅れて来た9人目・全員打ち)
    //   leaves:    [打順]  代わりがいないまま抜ける。以後その打順はとばす
    //   returns:   [打順]  抜けていた人が戻る
    //   leaveLabels: { [order]: 記録に残す文 }
    //   pitcherId: 打順の外の投手(DH制)を代えるとき。「投」が打順の中にいれば、その選手が投手になる
    //   say:       確定した内容を読み上げる文(保存はしない) / sayFull: 背番号も入れた、球審に見せる文
    // 途中の形(重なった守備位置など)を作らないよう、最終形を確かめてから一度に当てる
    case 'LINEUP_CHANGES': {
      const g0 = state.games[action.gameId];
      if (!g0) return state;
      const slotAt = (order) => g0.lineup.find((l) => l.order === order);
      const subs = (action.subs || []).filter((x) => x && x.playerId && slotAt(x.order));
      const subbed = new Set(subs.map((x) => x.order));
      const leaves = (action.leaves || []).filter((o) => slotAt(o) && !isVacant(slotAt(o)) && !subbed.has(o));
      const returns = (action.returns || []).filter((o) => isVacant(slotAt(o)) && !subbed.has(o));
      const positions = action.positions || {};
      const final = g0.lineup.map((l) => {
        const x = subs.find((y) => y.order === l.order);
        const gone = leaves.includes(l.order) || (isVacant(l) && !x && !returns.includes(l.order));
        const position = gone ? (l.position === 'DH' ? 'DH' : '控') : (positions[l.order] ?? l.position);
        return { order: l.order, playerId: x ? x.playerId : l.playerId, position, gone };
      });
      const adds = (action.adds || []).filter((x) => x && x.playerId)
        .map((x, i) => ({ order: g0.lineup.length + i + 1, playerId: x.playerId, position: x.position || '控', label: x.label }));
      final.push(...adds.map((x) => ({ order: x.order, playerId: x.playerId, position: x.position, gone: false })));
      if (final.length > 20) return state;
      const staying = final.filter((l) => !l.gone);
      if (!staying.length) return state;
      const ids = final.map((l) => l.playerId).filter(Boolean);
      if (new Set(ids).size !== ids.length) return state;
      for (const p of UNIQUE_POSITIONS) if (final.filter((l) => l.position === p).length > 1) return state;
      const finalDH = final.find((l) => l.position === 'DH');
      const moundSlot = final.find((l) => l.position === '投');
      if (finalDH && moundSlot) return state; // DHがいるのに投手も打順の中、は無い
      let pitcherId = g0.currentPitcherId;
      if (moundSlot) pitcherId = moundSlot.playerId;
      else if (action.pitcherId) pitcherId = action.pitcherId;
      // 打順の外の投手は、打順の中の選手と重ならない(DHと兼ねる大谷ルールだけは別)
      if (!moundSlot && pitcherId && pitcherId !== g0.currentPitcherId
        && final.some((l) => l.playerId === pitcherId && l !== finalDH)) return state;
      if (finalDH && pitcherId && final.some((l) => l.playerId === pitcherId && l !== finalDH && !l.gone)) return state;
      const g = deep(g0);
      const say = Array.isArray(action.say) && action.say.length ? { gameId: g.id, by: action.type, lines: action.say, full: action.sayFull || action.say, at: Date.now() } : null;
      const lastSub = say || state.lastSub || null;
      // 試合に入った人は、今日のメンバーにも入れる(遅れて来た人・名簿にない人)
      if (Array.isArray(g.attendees)) {
        g.attendees = [...new Set([...g.attendees, ...subs.map((x) => x.playerId), ...adds.map((x) => x.playerId), ...(pitcherId ? [pitcherId] : [])])];
      }

      // まだ1球も記録していない試合では、交代ではなくスタメンの直し。
      // 交代として残すと、外した人が「退いた選手」になって、その試合に出られなくなる
      if (gameUntouched(g0)) {
        g.lineup = staying.map((l, i) => ({ order: i + 1, playerId: l.playerId, position: l.position || '控' }));
        g.startingLineup = g.lineup.map((l) => ({ ...l }));
        const before = new Set(g0.lineup.map((l) => l.playerId));
        g.usedPlayerIds = [...new Set([
          ...g.usedPlayerIds.filter((id) => !before.has(id) && id !== g0.currentPitcherId),
          ...g.lineup.map((l) => l.playerId), ...(pitcherId ? [pitcherId] : []),
        ])].filter(Boolean);
        g.retiredPlayerIds = g.retiredPlayerIds.filter((id) => !g.usedPlayerIds.includes(id));
        if (pitcherId && pitcherId !== g0.currentPitcherId) setStarter(g, pitcherId, action.pitcherLabel);
        g.batterIndex = settleIndex(g.lineup, g.batterIndex);
        g.updatedAt = Date.now();
        return { ...state, lastSub, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
      }

      const hadDH = hasDH(g);
      const started = !!(g.atBats?.length) || g.playLogs.some((l) => l.kind === 'defense');
      for (const x of subs) {
        const slot = g.lineup.find((l) => l.order === x.order);
        const outgoing = slot.playerId;
        if (outgoing === x.playerId) continue;
        const to = final.find((l) => l.order === x.order).position;
        slot.playerId = x.playerId;
        slot.position = to;
        clearVacancy(slot);
        if (outgoing && !g.retiredPlayerIds.includes(outgoing)) g.retiredPlayerIds.push(outgoing);
        if (!g.usedPlayerIds.includes(x.playerId)) g.usedPlayerIds.push(x.playerId);
        // 塁上の人が退いたら、入った人がその走者になる(代打・守備と記録されていても同じ)
        if (!final.some((l) => l.playerId === outgoing && !l.gone)) {
          for (const b of [1, 2, 3]) {
            if (g.runners[b]?.playerId === outgoing) g.runners[b] = { ...g.runners[b], playerId: x.playerId };
          }
        }
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'sub', text: x.label || '選手交代',
          payload: { order: x.order, in: x.playerId, out: outgoing, kind: x.kind || 'def', position: to },
        }));
      }
      for (const x of adds) {
        g.lineup.push({ order: x.order, playerId: x.playerId, position: x.position });
        if (!g.usedPlayerIds.includes(x.playerId)) g.usedPlayerIds.push(x.playerId);
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'sub', text: x.label || `${x.order}番に加わる`,
          payload: { order: x.order, in: x.playerId, out: null, kind: 'def', position: x.position },
        }));
      }
      const label = (o) => action.leaveLabels?.[o];
      for (const o of leaves) markLeft(g, true, o, label(o));
      for (const o of returns) markBack(g, true, o, positions[o], label(o));
      for (const l of g.lineup) {
        const f = final.find((x) => x.order === l.order);
        if (f.gone || f.position === l.position) continue;
        const from = l.position;
        l.position = f.position;
        if (started && l.playerId) {
          g.playLogs.push(newPlayLog({
            gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'position',
            text: '', payload: { order: l.order, playerId: l.playerId, position: l.position, from },
          }));
        }
      }
      if (pitcherId && pitcherId !== g.currentPitcherId) {
        const prev = g.currentPitcherId;
        g.currentPitcherId = pitcherId;
        ensurePitchingRecord(g, pitcherId);
        if (prev && !g.lineup.some((l) => l.playerId === prev) && !g.retiredPlayerIds.includes(prev)) g.retiredPlayerIds.push(prev);
        if (!g.usedPlayerIds.includes(pitcherId)) g.usedPlayerIds.push(pitcherId);
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'pitcher',
          text: action.pitcherLabel || '投手交代', payload: { in: pitcherId, out: prev },
        }));
      }
      if (hadDH && !hasDH(g)) g.dhDissolved = { inning: g.inning, isTop: g.isTop };
      clearMound(g);
      settleBatter(g, true);
      g.updatedAt = Date.now();
      return { ...state, lastSub, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // 代わりがいないまま抜けた / 戻った(交代ボードを通さず、その場で1人だけ)。
    //   mine:false は相手チーム。back:true は戻る
    case 'LEAVE_SLOT': {
      const g0 = state.games[action.gameId];
      if (!g0) return state;
      const g = deep(g0);
      const mine = action.mine !== false;
      const done = action.back
        ? markBack(g, mine, action.order, action.position, action.label)
        : markLeft(g, mine, action.order, action.label);
      if (!done) return state;
      if (mine) {
        const slot = g.lineup.find((l) => l.order === action.order);
        if (action.back && slot.position === '投' && !g.currentPitcherId) takeMoundFromLineup(g, slot.playerId, action.label);
        clearMound(g);
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // 確定した交代のお知らせ(取り消し・球審に見せる)を下げる
    case 'DISMISS_SUB':
      return state.lastSub ? { ...state, lastSub: null } : state;
    // 今日のメンバー。遅刻・早退があるので、試合が始まってからも直せる
    case 'SET_ATTENDEES': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      g.attendees = Array.isArray(action.attendees) ? [...action.attendees] : null;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // DH解除(大谷ルール)を1回で。
    //   mode 'fielder': 打順の野手(fielderOrder)が投手になり、DHの選手がその野手の守備位置へ
    //                   (例: ライトのイチローが投手、DHの大谷がライトへ)
    //   mode 'dh'     : DHの選手がそのまま投手になる(前の投手は退く)
    // どちらも、以後は投手が打順で打つ(DH消滅・9人野球)
    case 'DISSOLVE_DH': {
      const g = deep(state.games[action.gameId]);
      if (!g) return state;
      const dh = g.lineup.find((l) => l.position === 'DH');
      if (!dh) return state;
      const log = (s, from) => g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'position',
        text: '', payload: { order: s.order, playerId: s.playerId, position: s.position, from },
      }));
      if (action.mode === 'bench') {
        // 控えの投手が登板し、抜ける選手(outOrder)の打順に入る。残りの守備は positions で丸ごと指定
        //   例: 藤田(先発・打順外)→深町。DHの岩崎が一塁、一塁の千葉が右翼、右翼の清水が退き深町が7番に
        const pid = action.pitcherId;
        const slot = g.lineup.find((l) => l.order === action.outOrder);
        if (!pid || !slot || g.lineup.some((l) => l.playerId === pid)) return state;
        const next = g.lineup.map((l) => ({ ...l, position: l === slot ? '投' : (action.positions?.[l.order] ?? l.position) }));
        const field = next.filter((l) => !['打', '控'].includes(l.position)).map((l) => l.position);
        const need = ['投', '捕', '一', '二', '三', '遊', '左', '中', '右'];
        if (field.includes('DH') || field.length !== need.length || !need.every((x) => field.includes(x))) return state;
        const outgoing = slot.playerId;
        const outPos = slot.position;
        slot.playerId = pid;
        slot.position = '投';
        clearVacancy(slot);
        if (outgoing && !g.retiredPlayerIds.includes(outgoing)) g.retiredPlayerIds.push(outgoing);
        if (!g.usedPlayerIds.includes(pid)) g.usedPlayerIds.push(pid);
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'sub', text: action.label || '選手交代',
          payload: { order: slot.order, in: pid, out: outgoing, kind: 'def', position: '投', from: outPos },
        }));
        for (const l of g.lineup) {
          if (l === slot) continue;
          const to = next.find((x) => x.order === l.order).position;
          if (to !== l.position) { const from = l.position; l.position = to; log(l, from); }
        }
        takeMoundFromLineup(g, pid, 'DH解除・投手交代');
      } else if (action.mode === 'fielder') {
        const f = g.lineup.find((l) => l.order === action.fielderOrder);
        if (!f || f === dh || ['DH', '打', '控'].includes(f.position)) return state;
        const fieldPos = f.position;
        f.position = '投'; log(f, fieldPos);
        dh.position = fieldPos; log(dh, 'DH');
        takeMoundFromLineup(g, f.playerId, 'DH解除・投手交代');
      } else {
        dh.position = '投'; log(dh, 'DH');
        takeMoundFromLineup(g, dh.playerId, 'DH解除・投手交代');
      }
      g.dhDissolved = { inning: g.inning, isTop: g.isTop };
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    case 'SET_POSITION': {
      // 守備位置のみ変更(交代を伴わない)
      const g = deep(state.games[action.gameId]);
      const slot = g.lineup.find((l) => l.order === action.order);
      if (slot && slot.position !== action.position) {
        const prev = slot.position;
        // 位置変更を記録(伝統表記の「中左」のような連結に使う)。試合中(打席発生後)のみ。
        const logMove = (s, from) => {
          if (!(g.atBats?.length) || !s.playerId) return;
          g.playLogs.push(newPlayLog({
            gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'position',
            text: '', payload: { order: s.order, playerId: s.playerId, position: s.position, from },
          }));
        };
        // 守備は1人1か所。移った先に居た選手を、空いた位置へ移す。
        // 片方だけ動かすと必ず「その位置に2人・元の位置が不在」になるため、対で動かす。
        // (swap:false は、呼び出し側が9人ぶんの配置を丸ごと指定する場合に使う)
        if (action.swap !== false && UNIQUE_POSITIONS.has(action.position)) {
          for (const other of g.lineup) {
            if (other.order === action.order || other.position !== action.position) continue;
            const from = other.position;
            other.position = prev || '控';
            logMove(other, from);
          }
        }
        const hadDH = hasDH(g);
        slot.position = action.position;
        logMove(slot, prev);
        // DH制の試合で、DHが無くなり、打順の中の誰かが「投」に就いた → DH解除。
        // その選手が新しい投手になり、以後は投手も打順で打つ(9人野球)
        if (hadDH && !hasDH(g)) {
          const p = g.lineup.find((l) => l.position === '投');
          if (p) { takeMoundFromLineup(g, p.playerId, 'DH解除・投手交代'); g.dhDissolved = { inning: g.inning, isTop: g.isTop }; }
        }
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    case 'SET_BATTER_INDEX': {
      const g = deep(state.games[action.gameId]);
      g.batterIndex = settleIndex(g.lineup, action.index);
      g.pending = null; // 打者が変わるのでバッファをリセット
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // ===== 相手チーム(記号A〜Tで管理・代打/代走/守備交代) =====
    case 'OPP_SUBSTITUTE': {
      const g = deep(state.games[action.gameId]);
      const slot = g.oppLineup.find((l) => l.order === action.order);
      if (!slot) return state;
      const outgoing = slot.letter;
      slot.letter = action.letter;
      clearVacancy(slot);
      if (action.position) slot.position = action.position;
      if (outgoing && !g.oppRetiredLetters.includes(outgoing)) g.oppRetiredLetters.push(outgoing);
      if (!g.oppUsedLetters.includes(action.letter)) g.oppUsedLetters.push(action.letter);
      if (action.name) g.oppNames = { ...(g.oppNames || {}), [action.letter]: action.name };
      // 代走: 塁上の走者も差し替える
      if (action.asRunner) {
        for (const b of [1, 2, 3]) {
          if (g.runners[b]?.letter === outgoing) g.runners[b] = { ...g.runners[b], letter: action.letter };
        }
      }
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'oppsub',
        text: action.label || '相手選手交代', payload: { order: action.order, in: action.letter, out: outgoing, kind: action.kind || (action.asRunner ? 'pr' : null) },
      }));
      g.updatedAt = Date.now();
      const lastSub = action.say?.length ? { gameId: g.id, by: action.type, lines: action.say, at: Date.now() } : state.lastSub || null;
      return { ...state, lastSub, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // 相手選手の名前(任意)。記号(A〜T)のままでも記録は成立するが、分かる範囲で
    // 実名を入れられるようにする。相手は毎試合変わるので、選手マスタではなく試合に持つ。
    case 'SET_OPP_NAME': {
      const g = deep(state.games[action.gameId]);
      if (!action.letter) return state;
      const names = { ...(g.oppNames || {}) };
      const name = (action.name || '').trim();
      if (name) names[action.letter] = name; else delete names[action.letter];
      g.oppNames = names;
      g.updatedAt = Date.now(); // クラウド同期(後勝ち)に載せるため必ず進める
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    // 相手選手の守備位置(任意)。記号ごとに持つので、打順が入れ替わっても付いて回る。
    case 'SET_OPP_POSITION': {
      const g = deep(state.games[action.gameId]);
      if (!action.letter) return state;
      const pos = { ...(g.oppPositions || {}) };
      if (action.position) pos[action.letter] = action.position; else delete pos[action.letter];
      // 守備は1人1か所。同じ位置に居た相手選手からは外す(自軍と同じ考え方)
      if (action.position && UNIQUE_POSITIONS.has(action.position)) {
        for (const [l, p] of Object.entries(pos)) if (l !== action.letter && p === action.position) delete pos[l];
      }
      g.oppPositions = pos;
      const slot = (g.oppLineup || []).find((l) => l.letter === action.letter);
      if (slot) slot.position = action.position || '';
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    // 相手の打順の人数。相手が全員打ち(10人以上)のとき・9人いないときに合わせる。
    // 減らせるのは、まだ記録の無い最後の打順だけ(記録があるなら「抜けた」にする)
    case 'OPP_ORDER_SIZE': {
      const g = deep(state.games[action.gameId]);
      const list = g.oppLineup || [];
      if (action.delta > 0) {
        if (list.length >= 20) return state;
        const used = new Set([...list.map((l) => l.letter), ...(g.oppUsedLetters || []), ...Object.keys(g.oppNames || {}), g.oppPitcherLetter]);
        const letter = OPP_LETTERS.find((l) => !used.has(l)) || OPP_LETTERS.find((l) => !list.some((x) => x.letter === l));
        if (!letter) return state;
        list.push({ order: list.length + 1, letter, position: '' });
        if (!g.oppUsedLetters.includes(letter)) g.oppUsedLetters.push(letter);
      } else {
        if (list.length <= 5) return state;
        const last = list[list.length - 1];
        if ((g.playLogs || []).some((l) => Number(l.payload?.order) === last.order
          && (l.kind === 'defense' || l.kind === 'oppsub' || (l.kind === 'leave' && l.payload?.mine === false)))) return state;
        list.pop();
        g.oppUsedLetters = g.oppUsedLetters.filter((l) => l !== last.letter);
      }
      g.oppLineup = list;
      g.oppBatterIndex = settleIndex(list, Math.min(Number(g.oppBatterIndex) || 0, list.length - 1));
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    case 'OPP_SET_BATTER_INDEX': {
      const g = deep(state.games[action.gameId]);
      g.oppBatterIndex = settleIndex(g.oppLineup, action.index);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    case 'OPP_SET_PITCHER': {
      const g = deep(state.games[action.gameId]);
      const prev = g.oppPitcherLetter;
      // 同じ投手を選び直したときは交代ではない。ログを残すと「自分に交代した」
      // 記録になり、試合経過も取り消し履歴も汚れる。
      // 初回の登録(まだ oppUsedLetters に無い)は素通しする
      if (prev === action.letter && (g.oppUsedLetters || []).includes(action.letter)) return state;
      // 1球も記録していないうちは、先発を選んでいるところ。選び直しても「交代」の行を増やさない
      const first = gameUntouched(g);
      if (first) g.playLogs = g.playLogs.filter((l) => l.kind !== 'opppitcher');
      g.oppPitcherLetter = action.letter;
      if (!g.oppUsedLetters.includes(action.letter)) g.oppUsedLetters.push(action.letter);
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'opppitcher',
        text: action.label || (first ? '相手の先発' : '相手投手交代'),
        payload: { in: action.letter, out: first ? null : prev, ...(first ? { first: true } : {}) },
      }));
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 投手 =====
    case 'SET_PITCHER': {
      const g = deep(state.games[action.gameId]);
      const prev = g.currentPitcherId;
      // 同じ投手を選び直したときは交代ではない(音声の「投手は田中」でも起こる)。
      // 初回の登板登録はまだ投手成績が無いので素通しする
      if (prev === action.playerId && (g.pitchingRecords || []).some((r) => r.playerId === action.playerId)) {
        return state;
      }
      // 試合前の選び直しは継投ではない
      if (prev && prev !== action.playerId && gameUntouched(g)) {
        setStarter(g, action.playerId, action.label);
        g.updatedAt = Date.now();
        return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
      }
      g.currentPitcherId = action.playerId;
      ensurePitchingRecord(g, action.playerId);
      // 打順の外にいた投手(DH制の投手)は、降板したら試合から退く。
      // 打順に残っている投手(大谷ルールで DH を兼ねていた投手など)は、降板しても打者として残る
      if (prev && prev !== action.playerId && !g.lineup.some((l) => l.playerId === prev) && !g.retiredPlayerIds.includes(prev)) {
        g.retiredPlayerIds.push(prev);
      }
      // 継投時: 塁上走者の責任投手は前任のまま残す(自責点帰属ダイアログで使用)
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'pitcher',
        text: action.label || '投手交代', payload: { in: action.playerId, out: prev },
      }));
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    case 'ADJUST_PITCHING': {
      // 自責点等の手動微調整
      const g = deep(state.games[action.gameId]);
      const pr = g.pitchingRecords.find((r) => r.id === action.recordId);
      if (pr) Object.assign(pr, action.patch);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    // 相手投手の成績は打席記録から導いているだけで、実体が無い。
    // 記録に入っていない打席がある場合に人が決めた値を残せるよう、上書きだけを持つ。
    case 'ADJUST_OPP_PITCHING': {
      const g = deep(state.games[action.gameId]);
      if (!action.letter) return state;
      const fix = { ...(g.oppPitchingFix || {}) };
      const patch = action.patch || {};
      if (Object.keys(patch).length) fix[action.letter] = patch;
      else delete fix[action.letter];
      g.oppPitchingFix = fix;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // ===== 流れタグ =====
    // 「いま流れが来た/切れた」をスコアラーが感じた瞬間に1タップで残す。
    // 押した時点の状況(回・アウト・走者・点差)を一緒に持たせるのが肝で、
    // これが無いと後から「動く前に押せたか」を判定できない。
    // 押さなくても何も困らない。記録の本体には一切影響しない。
    case 'FLOW_TAG': {
      const g = deep(state.games[action.gameId]);
      const dir = action.dir === 'down' ? 'down' : 'up';
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'flow',
        text: dir === 'up' ? '▲ 流れ来た' : '▼ 流れ切れた',
        // 押した時点の記録員を焼き込む。途中で記録員が代わっても、
        // そのタグを押した人は変わらない
        payload: { dir, snapshot: makeSnapshot(g), memo: action.memo || '', scorerId: g.scorerId || null },
      }));
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 試合中に変わるルール(タイブレーク・守備人数・全員打ち) =====
    // 試合前に決めた rules は土台として残し、「何回から何を変えたか」を積む。
    // fromInning より前の回の記録には効かないので、終わった回を指定して
    // 「宣言し忘れていた」を後から入れることもできる。
    case 'SET_LIVE_RULES': {
      const g = deep(state.games[action.gameId]);
      const patch = action.patch || {};
      if (!Object.keys(patch).length) return state;
      const from = Math.max(1, Number(action.fromInning) || 1);
      if (action.preGame) {
        // 試合前は土台そのものを書き換える(履歴に積まない)
        g.rules = { ...(g.rules || {}), ...patch };
      } else {
        g.ruleChanges = [...(g.ruleChanges || []), {
          id: uid(), at: Date.now(), fromInning: from, patch, text: action.text || describeRulePatch(patch),
        }];
      }
      // 全員打ちは「来ている人が全員打つ」ルール。宣言しただけで打順が9人のままなら
      // 何も起きていないのと同じなので、来ているのに打順に入っていない人を足す。
      if ('allBat' in patch) extendLineupForAllBat(g, state);
      // タイブレークは自責点の数え方を変えるので、投手成績を振り直す
      if ('tiebreak' in patch) {
        const { records } = rebuildPitchingStats(g);
        if (records.length) g.pitchingRecords = records;
        // 回に入ってから宣言することのほうが多い(延長に入って決まる)。
        // その半回がまだ始まっていなければ、その場で走者を置く。
        // もう打席が記録されている半回には勝手に置けないので、確認をお願いする
        const placed = placeTiebreakRunners(g);
        if (!placed && g.status === 'ongoing' && isTiebreakInning(g, g.inning)
            && !g.runners[1] && !g.runners[2] && !g.runners[3]) {
          g.runnerCheck = true;
        }
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // タイブレークの回で「置いた走者のうち何人還ったか」。
    // 記録からは追えず、置いた走者が塁上でアウトになると見立てが外れるので、
    // 半回ごとに人が実数を入れられるようにしてある。null で見立てに戻す。
    case 'SET_TIEBREAK_SCORED': {
      const g = deep(state.games[action.gameId]);
      const key = halfKeyOf(action.inning, action.isTop);
      const map = { ...(g.tiebreakScored || {}) };
      if (action.count === null || action.count === undefined) delete map[key];
      else map[key] = Math.max(0, Number(action.count) || 0);
      g.tiebreakScored = map;
      const { records } = rebuildPitchingStats(g);
      if (records.length) g.pitchingRecords = records;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // 全員打ちで宣言した人数まで打順を埋める。
    // メンバーを後から足したときなど、宣言のあとで足りなくなった分を入れる。
    case 'FILL_ALL_BAT_LINEUP': {
      const g = deep(state.games[action.gameId]);
      if (!extendLineupForAllBat(g, state)) return state;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    case 'REMOVE_RULE_CHANGE': {
      const g = deep(state.games[action.gameId]);
      const before = (g.ruleChanges || []).length;
      g.ruleChanges = (g.ruleChanges || []).filter((c) => c.id !== action.changeId);
      if (g.ruleChanges.length === before) return state;
      const { records } = rebuildPitchingStats(g);
      if (records.length) g.pitchingRecords = records;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // 走者の確認をお願いする印を下ろす
    case 'CLEAR_RUNNER_CHECK': {
      const g = deep(state.games[action.gameId]);
      if (!g.runnerCheck) return state;
      delete g.runnerCheck;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }
    case 'SET_DECISION': {
      // 勝利投手/セーブ/ホールドの付与 (win/saveは1試合1人=exclusive、holdは複数可)
      const g = deep(state.games[action.gameId]);
      const field = { win: 'win', save: 'save', hold: 'hold' }[action.decision];
      if (!field) return state;
      for (const pr of g.pitchingRecords) {
        if (pr.id === action.recordId) pr[field] = action.value;
        else if (action.exclusive) pr[field] = false;
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // ===== 投球カウンター =====
    case 'ADD_PITCH': {
      // action.pitchType: 'ball' | 'strike' | 'foul' / action.sub: 'looking' | 'swinging'(ストライクのみ)
      const g = deep(state.games[action.gameId]);
      const pending = ensurePending(g);
      pending.pitches.push(newPitch(action.pitchType, action.sub));
      // 守備時は自軍投手、打撃時は相手投手の球数を加算(総数+イニング別)
      if (!isMyTeamBatting(g) && g.currentPitcherId) {
        bumpPitches(g, g.currentPitcherId, +1);
      } else if (isMyTeamBatting(g) && g.oppPitcherLetter) {
        bumpOppPitches(g, g.oppPitcherLetter, +1);
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    case 'REMOVE_LAST_PITCH': {
      const g = deep(state.games[action.gameId]);
      if (g.pending?.pitches.length) {
        const removed = g.pending.pitches.pop();
        if (removed && !isMyTeamBatting(g) && g.currentPitcherId) {
          bumpPitches(g, g.currentPitcherId, -1);
        } else if (removed && isMyTeamBatting(g) && g.oppPitcherLetter) {
          bumpOppPitches(g, g.oppPitcherLetter, -1);
        }
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g } };
    }

    // ===== 走者イベント(打席途中: 盗塁・暴投・捕逸等) =====
    case 'RUNNER_EVENT': {
      // action.event: 'sb'|'cs'|'wp'|'pb'|'pickoff'
      // action.moves: [{ from: 1|2|3, to: 2|3|4|'out' }]
      const g = deep(state.games[action.gameId]);
      ensurePending(g); // スナップショットは打席開始時のまま保持
      const outsBefore = g.outs;
      // 適用後は runners が書き換わるため、動いた走者を塁ごとに先に控える。
      // 自軍の走者は選手ID、相手の走者は記号(A〜T)で識別する。記号を残しておかないと
      // 「相手の誰が走ったか」が消えてしまい、盗塁を選手ごとに積み上げられない。
      const whoByFrom = {};
      for (const mv of action.moves || []) {
        const r = state.games[action.gameId].runners?.[mv.from];
        whoByFrom[mv.from] = { playerId: r?.playerId || null, letter: r?.letter || null };
      }
      const whoOf = (from) => ({ playerId: whoByFrom[from]?.playerId ?? null, letter: whoByFrom[from]?.letter ?? null });
      applyRunnerMoves(g, action.moves, { eventKind: action.event, erChoices: action.erChoices });
      capOuts(g);
      // 守備時: 走塁アウト(盗塁死・牽制死等)も投手のアウト数に加算
      if (!isMyTeamBatting(g) && g.currentPitcherId && g.outs > outsBefore) {
        ensurePitchingRecord(g, g.currentPitcherId).outsRecorded += g.outs - outsBefore;
      }
      const labels = {
        sb: '盗塁', cs: '盗塁死', wp: '暴投', pb: '捕逸', pickoff: '牽制死', pickoffThrow: '牽制', balk: 'ボーク',
        // 打席と関係なく走者が進んだ(記録の修正・説明の付かない進塁)。以前は「暴投」として記録していた
        adv: '進塁',
        // 送球・牽制の悪送球など、守備の失策で進んだ
        error: '悪送球で進塁',
      };
      // 失策で進んだとき、守備についている自チームの選手を引く(守備成績の失策に付ける)。
      // 相手チームの失策は位置だけ残す(相手の選手名は持っていないので)
      const myFielding = !isMyTeamBatting(g);
      const errOf = (pos, kind = 'throw') => {
        if (!pos) return null;
        const pid = myFielding ? ((g.lineup || []).find((l) => l.position === pos)?.playerId || null) : null;
        return { pos, kind, playerId: pid };
      };
      // このイベントで増えたアウト数。後から投手成績を再集計しても投球回が失われないよう、
      // ライブ加算(上)だけで終わらせずログにも残す。
      const outsDelta = g.outs - outsBefore;
      if (action.event === 'sb') {
        // 盗塁は「成功した走者ごと」に1ログ。重盗でも全員の個人成績(盗塁数)に正しく反映される
        const safe = (action.moves || []).filter((mv) => mv.to !== 'out');
        for (const mv of safe) {
          g.playLogs.push(newPlayLog({
            gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'sb',
            text: safe.length > 1 ? '盗塁(重盗)' : '盗塁',
            payload: { moves: [mv], ...whoOf(mv.from) },
          }));
        }
        // 重盗などで刺された走者がいれば、そのアウトを別ログに残す(成功ログと混ざらないように)
        const caught = (action.moves || []).filter((mv) => mv.to === 'out');
        if (caught.length > 0) {
          g.playLogs.push(newPlayLog({
            gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'runner',
            text: labels.cs,
            payload: { moves: caught, ...whoOf(caught[0].from), outs: outsDelta },
          }));
        }
      } else if (action.event === 'sbErr') {
        // 盗塁成功＋送球の失策でもう1つ進んだ。盗塁は1つ分だけ、残りは失策で進んだ分
        const mv = action.moves?.[0];
        if (mv) {
          g.playLogs.push(newPlayLog({
            gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'sb', text: '盗塁',
            payload: { moves: [{ from: mv.from, to: mv.from + 1 }], ...whoOf(mv.from) },
          }));
          g.playLogs.push(newPlayLog({
            gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'runner', text: labels.error,
            payload: { moves: [{ from: mv.from + 1, to: mv.to }], ...whoOf(mv.from), outs: 0, playError: errOf(action.errorPos || '捕'), myFielding },
          }));
        }
      } else if (action.event === 'error') {
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'runner', text: labels.error,
          payload: { moves: action.moves, ...whoOf(action.moves?.[0]?.from), outs: outsDelta, playError: errOf(action.errorPos || '投'), myFielding },
        }));
      } else if ((action.event === 'cs' || action.event === 'pickoff') && (action.moves || []).some((mv) => mv.to !== 'out')
        && (action.moves || []).some((mv) => mv.to === 'out')) {
        // 盗塁死の間に、ほかの走者が進んだ・生還した(一三塁で一塁走者が挟まれ、その間に三塁走者が生還 など)。
        // 盗塁死は刺された走者のもの、進塁・生還は別のログに分ける。1つにすると、盗塁死が
        // 先頭の走者(生還した三塁走者)に付いてしまう。生還した走者に盗塁は付けない
        // (重盗で一人が刺されたら、ほかの走者に盗塁は記録しない: 公認野球規則 9.07(e))
        // 牽制死(挟殺)の間に生還、も同じ形
        const caught = action.moves.filter((mv) => mv.to === 'out');
        const others = action.moves.filter((mv) => mv.to !== 'out');
        const lab = labels[action.event];
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'runner',
          text: lab,
          payload: { moves: caught, ...whoOf(caught[0].from), outs: outsDelta },
        }));
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'runner',
          text: `${lab}の間に${others.some((mv) => mv.to === 4) ? '生還' : '進塁'}`,
          payload: { moves: others, ...whoOf(others[0].from), outs: 0 },
        }));
      } else {
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'runner',
          text: labels[action.event] || '走者イベント',
          payload: { moves: action.moves, ...whoOf(action.moves?.[0]?.from), outs: outsDelta },
        }));
      }
      if (g.outs >= 3) changeHalf(g);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 打席確定(攻撃/守備 共通のメイン処理) =====
    case 'CONFIRM_PLAY': {
      const g = deep(state.games[action.gameId]);
      const p = action.payload;
      // p: { result, outType, direction, moves, batterTo, rbi(自動計算を上書き可), advSuccess,
      //      erChoices, unearnedRuns, extraOuts }
      const pending = ensurePending(g);
      const batter = currentBatter(g);
      const oppBatter = currentOppBatter(g);
      if (!batter && isMyTeamBatting(g)) return state;

      const myBatting = isMyTeamBatting(g);
      const scoreBefore = { my: g.myScore, opp: g.oppScore };
      const outsBefore = g.outs;

      // --- 投球記録を確定 ---
      let pitches = [...pending.pitches];
      const resultDef = RESULTS[p.result];
      // かんたん記録で1球も付けていない打席は、球数を補わない。
      // 「打った1球」「三振の3球」だけを足すと、実際より少ない球数がもっともらしく残る。
      // 付けていないものは 0(未記録)のままにして、球数の集計に混ざらないようにする
      const noPitchRecord = g.recordMode === 'simple' && pitches.length === 0;
      if (!noPitchRecord && resultDef && (resultDef.hit || ['out', 'error', 'sacBunt', 'sacFly', 'interference'].includes(p.result))) {
        pitches.push(newPitch('inplay')); // インプレーの1球を自動加算
        if (!myBatting && g.currentPitcherId) bumpPitches(g, g.currentPitcherId, +1);
        else if (myBatting && g.oppPitcherLetter) bumpOppPitches(g, g.oppPitcherLetter, +1);
      }
      if (!noPitchRecord) pitches = ensureMinimumPitches(pitches, p.result);
      const balls = pitches.filter((pt) => pt.type === 'ball').length;
      const strikes = pitches.filter((pt) => pt.type === 'strike').length;
      const fouls = pitches.filter((pt) => pt.type === 'foul').length;

      // 打者以外の走者の動き(試合経過画面用の説明文): runnersが書き換わる前に確定
      const moveLines = describeRunnerMoves(state, g, p.moves);

      // --- 走者を動かして得点を数える ---
      const runsInfo = applyRunnerMoves(g, p.moves || [], {
        eventKind: 'play', erChoices: p.erChoices, unearnedRuns: p.unearnedRuns,
      });

      // --- 打者自身の進塁 ---
      let batterScored = false;
      if (p.batterTo === 4) {
        batterScored = true;
        addRun(g, { playerId: myBatting ? batter?.playerId : null, viaError: p.result === 'error' && p.unearnedBatter !== false, erChoice: null });
      } else if (p.batterTo === 'out') {
        g.outs += 1; // 明示的な打者アウト(凡打、単打後の走塁死など)
      } else if (typeof p.batterTo !== 'number' && resultDef && !resultDef.onBase) {
        g.outs += 1; // 出塁しない結果(三振・犠打等)のデフォルト
        // ※振り逃げ等で batterTo に塁が指定された場合はアウトにしない
      }
      if (typeof p.batterTo === 'number' && p.batterTo >= 1 && p.batterTo <= 3) {
        g.runners[p.batterTo] = {
          playerId: myBatting ? batter?.playerId : null,
          letter: myBatting ? null : oppBatter?.letter || null,
          pitcherId: myBatting ? null : g.currentPitcherId,
          viaError: p.result === 'error',
        };
      }
      // 併殺の追加アウト: 走者側のアウトが moves に明示されていない場合のみ+1する。
      // (現行UIは併殺打選択時に走者を必ず'out'にするため通常はここを通らない。
      //  movesにアウトがあるのに+1すると打者アウトと合わせて3アウトになる二重計上バグになる)
      if (p.outType === 'dp' && !(p.moves || []).some((m) => m.to === 'out')) g.outs += 1;
      if (p.extraOuts) g.outs += p.extraOuts;
      capOuts(g);

      // このプレイでまとめて取ったアウト数(ダブル/トリプルプレー判定用)。changeHalf前に確定。
      const outsOnPlay = Math.max(0, g.outs - outsBefore);

      const totalRuns = runsInfo.runs + (batterScored ? 1 : 0);

      // --- 自チーム打席なら AtBat レコードを作成 ---
      if (myBatting && batter) {
        const ab = newAtBat({ gameId: g.id, playerId: batter.playerId, order: batter.order, snapshot: pending.snapshot });
        ab.result = p.result;
        ab.outType = p.outType || null;
        ab.soType = p.result === 'so' ? p.soType || null : null;
        ab.intentional = p.result === 'bb' ? !!p.intentional : false;
        ab.direction = p.direction || null;
        // 打球の強さと打点(角度・深さ)。押されていなければ null のまま残す。
        // 「平凡だった」と「記録していない」は別物なので既定値を入れない
        ab.contact = p.contact || null;
        ab.hitAngle = p.hitAngle ?? null;
        ab.hitDepth = p.hitDepth ?? null;
        // 安打と同時に付いた相手の失策。安打かどうかは打球で決まるので result は
        // 触らず、失策だけ別枠で持つ(1つのプレイに両方付くのが記録規則どおり)。
        // 自チームの攻撃なので、守ったのは相手の野手。名前は持っていないので位置だけ
        ab.playError = playErrorOf(p);
        ab.finePlay = finePlayOf(p);
        ab.pitches = pitches;
        ab.pitchCount = pitches.length;
        ab.firstPitch = pitches[0]?.type || null;
        ab.firstPitchHit = pitches.length === 1 && ab.firstPitch === 'inplay' && !!resultDef?.hit;
        // RBI: 自動 = 生還数。失策・併殺打では打点なし(手動上書き可)
        let rbi = p.rbi;
        if (rbi === undefined || rbi === null) {
          rbi = p.result === 'error' || p.outType === 'dp' ? 0 : totalRuns;
        }
        ab.rbi = rbi;
        ab.runsOnPlay = totalRuns;
        ab.outsOnPlay = outsOnPlay;
        ab.vsHand = (g.oppPitcherLetter && g.oppPitcherHands?.[g.oppPitcherLetter]) || null; // 対戦相手投手の左右
        // 進塁打: 走者あり凡打(三振以外のアウト)のみ対象
        const hadRunners = pending.snapshot.runners[1] || pending.snapshot.runners[2] || pending.snapshot.runners[3];
        if (p.result === 'out' && hadRunners) {
          ab.advSuccess = p.advSuccess !== undefined ? p.advSuccess : runsInfo.advanced;
        }
        ab.clutch = judgeClutch(pending.snapshot.scoreDiff, rbi, scoreBefore.my, scoreBefore.opp);
        g.atBats.push(ab);
        const resultLabel = resultLabelOf(p);
        const multiOut = multiOutLabel(outsOnPlay);
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'atbat',
          text: `${action.batterName || ''} ${DIRECTIONS[p.direction] || ''}${resultLabel}` +
            (ab.playError ? ` +${ab.playError.pos}失` : '') +
            (ab.finePlay ? ` ✦${ab.finePlay.pos}好守` : '') +
            (multiOut ? ` ⚡${multiOut}` : '') +
            (totalRuns ? ` (${totalRuns}点)` : '') +
            (p.result === 'so' && p.batterTo === 1 ? ' 振り逃げ' : ''),
          payload: {
            atBatId: ab.id, playerId: batter.playerId, order: batter.order, result: p.result,
            outType: p.outType || null, soType: p.result === 'so' ? p.soType || null : null,
            intentional: p.result === 'bb' ? !!p.intentional : false,
            direction: p.direction, contact: p.contact || null,
            hitAngle: p.hitAngle ?? null, hitDepth: p.hitDepth ?? null,
            playError: ab.playError, finePlay: ab.finePlay,
            rbi, runs: totalRuns, outsOnPlay,
            beforeRunners: pending.snapshot.runners, outsBefore, balls, strikes, fouls, pitchCount: pitches.length,
            moveLines, scoreAfter: { my: g.myScore, opp: g.oppScore },
          },
        }));
        // 生還した打者の得点ログ
        if (batterScored) {
          g.playLogs.push(newPlayLog({
            gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'run',
            text: '得点', payload: { playerId: batter.playerId },
          }));
        }
        g.batterIndex = nextIndex(g.lineup, g.batterIndex);
      }

      // --- 守備時: 投手成績へ反映 ---
      if (!myBatting && g.currentPitcherId) {
        const pr = ensurePitchingRecord(g, g.currentPitcherId);
        if (resultDef?.hit) pr.hitsAllowed += 1;
        if (resultDef?.ab) pr.abFaced = (pr.abFaced || 0) + 1; // 被打数(被打率の分母)
        // 敬遠も与四球。内訳として与故意四球にも足す(公式記録と同じ扱い)
        if (p.result === 'bb') {
          pr.walks += 1;
          if (p.intentional) pr.intentionalWalks = (pr.intentionalWalks || 0) + 1;
        }
        if (p.result === 'hbp') pr.hitByPitch += 1;
        if (p.result === 'so') pr.strikeouts += 1;
        // アウトカウントは下の共通処理後に別途集計する
      }
      // --- 守備時: 相手打者は記号(A〜T)で識別してログに残す ---
      // (投手未選択でも打順表示・履歴は追えるよう、投手成績とは別に常に記録する)
      if (!myBatting && oppBatter) {
        const oppResultLabel = resultLabelOf(p);
        const oppMultiOut = multiOutLabel(outsOnPlay);
        // 相手の安打に自軍の失策が重なった場合。安打は打球で決まるので
        // result はそのまま、失策だけ別枠で持つ。
        // 自チームが守っているので、その位置を守っていた選手まで残す。
        // 位置だけだと、途中で守備を代わったときに誰の記録か分からなくなる
        const atPos = (pos) => g.lineup.find((l) => l.position === pos)?.playerId || null;
        const withWho = (d) => (d ? { ...d, playerId: atPos(d.pos) } : null);
        const oppPlayError = withWho(playErrorOf(p));
        const oppFinePlay = withWho(finePlayOf(p));
        g.playLogs.push(newPlayLog({
          gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'defense',
          text: `相手打者${oppBatter.letter}(${oppBatter.order}番): ${DIRECTIONS[p.direction] || ''}${oppResultLabel}` +
            (oppPlayError ? ` +${oppPlayError.pos}失` : '') +
            (oppFinePlay ? ` ✦${oppFinePlay.pos}好守` : '') +
            (oppMultiOut ? ` ⚡${oppMultiOut}` : '') + (totalRuns ? ` (${totalRuns}失点)` : ''),
          payload: {
            result: p.result, direction: p.direction, outType: p.outType || null,
            contact: p.contact || null, hitAngle: p.hitAngle ?? null, hitDepth: p.hitDepth ?? null,
            playError: oppPlayError, finePlay: oppFinePlay,
            soType: p.result === 'so' ? p.soType || null : null,
            intentional: p.result === 'bb' ? !!p.intentional : false,
            runs: totalRuns, outsOnPlay,
            letter: oppBatter.letter, order: oppBatter.order,
            pitcherId: g.currentPitcherId || null, // どの自軍投手が投げたか(対左右打者split用)
            batterHand: g.oppBatterHands?.[oppBatter.letter] || null, // 相手打者の左右
            beforeRunners: pending.snapshot.runners, outsBefore, balls, strikes, fouls, pitchCount: pitches.length,
            moveLines, scoreAfter: { my: g.myScore, opp: g.oppScore },
          },
        }));
        g.oppBatterIndex = nextIndex(g.oppLineup, g.oppBatterIndex);
      }

      // --- 守備時: このプレイで増えたアウト数を現投手に加算 ---
      if (!myBatting && g.currentPitcherId && g.outs > outsBefore) {
        ensurePitchingRecord(g, g.currentPitcherId).outsRecorded += g.outs - outsBefore;
      }

      g.pending = null;
      if (g.outs >= 3) changeHalf(g);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 手動チェンジ(規定アウト前の攻守交代・修正用) =====
    case 'FORCE_CHANGE_HALF': {
      const g = deep(state.games[action.gameId]);
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'change',
        text: 'チェンジ', payload: {},
      }));
      changeHalf(g);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 「不明」で飛ばす(かんたん記録) =====
    // 誰がどんな結果だったか分からないとき、止まらずに次の打者へ進める。
    // 成績には数えず、アウトも得点も動かさない(分かったら FILL_SKIP で結果を入れる)。
    case 'SKIP_BATTER': {
      const g = deep(state.games[action.gameId]);
      if (!g || g.status !== 'ongoing') return state;
      const mine = isMyTeamBatting(g);
      const b = mine ? currentBatter(g) : currentOppBatter(g);
      if (!b) return state;
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'skip',
        text: '不明(飛ばした打席)',
        payload: {
          mine, order: b.order, playerId: mine ? b.playerId : null, letter: mine ? null : b.letter,
          pitcherId: mine ? null : (g.currentPitcherId || null),
          snapshot: {
            runners: { 1: !!g.runners[1], 2: !!g.runners[2], 3: !!g.runners[3] },
            outs: g.outs, inning: g.inning, isTop: g.isTop, scoreDiff: g.myScore - g.oppScore,
          },
        },
      }));
      if (mine) g.batterIndex = nextIndex(g.lineup, g.batterIndex);
      else g.oppBatterIndex = nextIndex(g.oppLineup, g.oppBatterIndex);
      g.pending = null;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // 飛ばした打席に、あとから結果を入れる。成績(打撃・被安打など)は付くが、
    // アウト・走者・得点は飛ばした時点のまま動かさない(必要なら「得点を直す」で直す)
    case 'FILL_SKIP': {
      const g = deep(state.games[action.gameId]);
      const i = g?.playLogs.findIndex((l) => l.id === action.logId && l.kind === 'skip');
      if (!g || i < 0) return state;
      const old = g.playLogs[i];
      const sp = old.payload;
      const result = RESULTS[action.result] ? action.result : 'out';
      const def = RESULTS[result];
      const direction = action.direction || null;
      const outType = result === 'out' ? (action.outType || 'ground') : null;
      const base = {
        result, direction, outType, soType: null, intentional: false, contact: null, hitAngle: null, hitDepth: null,
        playError: null, finePlay: null, rbi: 0, runs: 0, outsOnPlay: 0,
        beforeRunners: sp.snapshot.runners, outsBefore: sp.snapshot.outs,
        balls: 0, strikes: 0, fouls: 0, pitchCount: 0, moveLines: [],
        scoreAfter: { my: g.myScore, opp: g.oppScore },
      };
      const label = `${DIRECTIONS[direction] || ''}${resultLabelOf({ result })}`;
      if (sp.mine) {
        const ab = newAtBat({ gameId: g.id, playerId: sp.playerId, order: sp.order, snapshot: sp.snapshot });
        Object.assign(ab, { result, direction, outType, pitchCount: 0, rbi: 0, runsOnPlay: 0, outsOnPlay: 0 });
        g.atBats.push(ab);
        g.playLogs[i] = { ...old, kind: 'atbat', text: `${action.batterName || ''} ${label}`.trim(),
          payload: { ...base, atBatId: ab.id, playerId: sp.playerId, order: sp.order, filledLater: true } };
      } else {
        g.playLogs[i] = { ...old, kind: 'defense', text: `相手打者${sp.letter}(${sp.order}番): ${label}`,
          payload: { ...base, letter: sp.letter, order: sp.order, pitcherId: sp.pitcherId, batterHand: g.oppBatterHands?.[sp.letter] || null, filledLater: true } };
        const pr = sp.pitcherId ? (g.pitchingRecords || []).find((r) => r.playerId === sp.pitcherId) : null;
        if (pr) {
          if (def.hit) pr.hitsAllowed += 1;
          if (def.ab) pr.abFaced = (pr.abFaced || 0) + 1;
          if (result === 'bb') pr.walks += 1;
          if (result === 'hbp') pr.hitByPitch += 1;
          if (result === 'so') pr.strikeouts += 1;
        }
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    // その回(半回)は打者ごとに付けず、得点だけ入れて次へ進む(かんたん記録)。
    // 打者の順番は動かさない(誰が打ったか分からないため)
    case 'SCORE_ONLY_HALF': {
      const g = deep(state.games[action.gameId]);
      if (!g || g.status !== 'ongoing') return state;
      const runs = Math.max(0, Math.min(30, Math.round(Number(action.runs) || 0)));
      const key = isMyTeamBatting(g) ? 'my' : 'opp';
      const inn = String(g.inning);
      if (!g.linescore) g.linescore = {};
      if (!g.linescore[inn]) g.linescore[inn] = { my: 0, opp: 0 };
      g.linescore[inn][key] += runs;
      if (key === 'my') g.myScore += runs; else g.oppScore += runs;
      g.playLogs.push(newPlayLog({
        gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'scoreOnly',
        text: `この回は得点だけ記録: ${runs}点`, payload: { runs, team: key },
      }));
      changeHalf(g);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 走者の手動配置/除去(修正用) =====
    case 'SET_RUNNER': {
      const g = deep(state.games[action.gameId]);
      g.runners[action.base] = action.runner; // { playerId, pitcherId } | null
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 過去プレイの事後編集(結果種別・方向・打点を修正し成績を再計算) =====
    case 'EDIT_PLAY_LOG': {
      const g = deep(state.games[action.gameId]);
      const log = g.playLogs.find((l) => l.id === action.logId);
      if (!log) return state;
      const p = action.patch; // { result, direction, outType, soType, rbi, runs } ※未指定の項目は現状維持
      // 「打点だけ直す」のような部分的な修正で、指定の無い項目まで消さないようにする
      const cur = log.payload || {};
      const pick = (k) => (p[k] !== undefined ? p[k] : cur[k]);
      const result = pick('result');
      const direction = pick('direction');
      // 軌道はヒットのときも保持する(アウトだけ既定値ゴロを補う)
      const outType = result === 'out' ? (pick('outType') || 'ground') : (pick('outType') || null);
      const contact = pick('contact') ?? null;
      const hitAngle = pick('hitAngle') ?? null;
      const hitDepth = pick('hitDepth') ?? null;
      const soType = result === 'so' ? (pick('soType') || 'swinging') : null;
      const intentional = result === 'bb' ? !!pick('intentional') : false;
      const label = resultLabelOf({ result, soType, intentional });
      const dir = DIRECTIONS[direction] || '';
      // その打撃で入った得点。打席を入れ替えるときは打点と一緒に移す必要がある
      const newRuns = p.runs !== undefined ? p.runs : log.payload.runs;
      const runsBefore = Number(log.payload?.runs) || 0; // 差分でスコアを動かすため
      // 打者がアウトになる結果かどうかが変われば、その打席のアウト数も変わる。
      // ヒット→凡打なら1つ増え、凡打→ヒットなら1つ減る。
      // 走者が刺された分は打者の結果と無関係なので、差分だけを動かして残す。
      const wasOut = !RESULTS[cur.result]?.onBase;
      const nowOut = !RESULTS[result]?.onBase;
      const outsOnPlay = Math.max(0, (Number(cur.outsOnPlay) || 0) + (nowOut ? 1 : 0) - (wasOut ? 1 : 0));
      if (log.kind === 'atbat') {
        const ab = g.atBats.find((a) => a.id === log.payload.atBatId);
        if (ab) {
          ab.result = result;
          ab.direction = direction || null;
          ab.outType = outType;
          ab.soType = soType;
          ab.intentional = intentional;
          ab.contact = contact;
          ab.hitAngle = hitAngle;
          ab.hitDepth = hitDepth;
          if (p.rbi !== undefined) ab.rbi = p.rbi;
        }
        const name = playerNameOf(state, log.payload.playerId);
        log.text = `${name} ${dir}${label}` + (newRuns ? ` (${newRuns}点)` : '');
      } else if (log.kind === 'defense') {
        log.text = `相手打者${log.payload.letter}(${log.payload.order}番): ${dir}${label}` +
          (newRuns ? ` (${newRuns}失点)` : '');
      }
      // 後から直した打席。直すのは結果の項目だけで、その打席の前後の状況
      // (走者・アウト・得点)は記録した時のまま残るので、読み出す側が区別できるようにする
      log.editedAt = Date.now();
      log.payload = {
        ...log.payload,
        result,
        direction: direction || null,
        outType,
        contact,
        hitAngle,
        hitDepth,
        soType,
        intentional,
        outsOnPlay,
        ...(p.rbi !== undefined ? { rbi: p.rbi } : {}),
        ...(p.runs !== undefined ? { runs: p.runs } : {}),
      };
      // 直した内容をスコア入力画面の状態にも反映する
      applyRunsDelta(g, log.inning, log.kind === 'atbat', (Number(newRuns) || 0) - runsBefore);
      syncLiveAfterEdit(g, log);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }
    case 'DELETE_PLAY_LOG': {
      const g = deep(state.games[action.gameId]);
      const log = g.playLogs.find((l) => l.id === action.logId);
      if (!log) return state;
      if (log.kind === 'atbat' && log.payload.atBatId) {
        g.atBats = g.atBats.filter((a) => a.id !== log.payload.atBatId);
      }
      // 消した打席で入っていた点と、そのアウトも取り消す
      const wasPa = log.kind === 'atbat' || log.kind === 'defense';
      if (wasPa) applyRunsDelta(g, log.inning, log.kind === 'atbat', -(Number(log.payload?.runs) || 0));
      g.playLogs = g.playLogs.filter((l) => l.id !== action.logId);
      if (log.kind === 'leave') syncVacancy(g, log.payload?.mine !== false, log.payload?.order, log.payload?.position);
      // 消した打席の数。消すと前後の打席の状況がつながらなくなることがあるので、
      // 記録の連続性を当てにする集計が、その試合を見分けられるようにする
      if (wasPa) g.paDeletions = (Number(g.paDeletions) || 0) + 1;
      if (wasPa) syncLiveAfterEdit(g, log);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 守備位置の訂正(入力ミスの是正。交代ではないので回を伴わない) =====
    // 先発なら startingLineup を、途中出場ならその交代ログの守備位置を直す。
    // その打順に今もその選手が居るなら現lineupの守備位置も合わせる。
    // startingLineup が無い過去試合は、表示と同じ推定(resolveStarters)で先に実体化する。
    case 'FIX_STARTING_POSITION': {
      const g = deep(state.games[action.gameId]);
      const { playerId, position } = action;
      if (!playerId || !position) return state;
      if (!g.startingLineup || !g.startingLineup.length) g.startingLineup = resolveStarters(g);
      const applyToSlot = (order) => {
        const slot = (g.lineup || []).find((l) => l.order === order);
        if (slot && slot.playerId === playerId) slot.position = position;
      };
      const st = (g.startingLineup || []).find((l) => l.playerId === playerId);
      if (st) {
        st.position = position;
        applyToSlot(st.order);
      } else {
        // 途中出場: その選手が入った交代ログの守備位置を訂正する(最後の登場を対象)
        const subs = (g.playLogs || []).filter((l) => l.kind === 'sub' && l.payload?.in === playerId);
        const log = subs[subs.length - 1];
        if (!log) return state;
        log.payload = { ...log.payload, position };
        applyToSlot(log.payload.order);
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 打者の付け替え(リエントリー等で打者の帰属がズレた打席を、正しい選手へ) =====
    // 打順スロット(order)はそのままに、その打席の選手(playerId)だけを差し替える。
    // AtBatレコード・打席ログ・(直後にあれば)打者自身の得点ログを一括で付け替え、成績を再計算。
    case 'REASSIGN_ATBAT': {
      const g = deep(state.games[action.gameId]);
      const idx = g.playLogs.findIndex((l) => l.id === action.logId);
      if (idx < 0) return state;
      const log = g.playLogs[idx];
      if (log.kind !== 'atbat') return state;
      const oldId = log.payload.playerId;
      const newId = action.newPlayerId;
      if (!newId || newId === oldId) return state;
      const ab = g.atBats.find((a) => a.id === log.payload.atBatId);
      if (ab) ab.playerId = newId;
      log.payload = { ...log.payload, playerId: newId };
      const name = playerNameOf(state, newId);
      const label = resultLabelOf(log.payload);
      const dir = DIRECTIONS[log.payload.direction] || '';
      log.text = `${name} ${dir}${label}` + (log.payload.runs ? ` (${log.payload.runs}点)` : '');
      // 直後の得点ログ(打者自身の生還。CONFIRM_PLAYで打席ログの直後にpushされる)も付け替える
      const nxt = g.playLogs[idx + 1];
      if (nxt && nxt.kind === 'run' && nxt.payload?.playerId === oldId) {
        nxt.payload = { ...nxt.payload, playerId: newId };
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 打順そのものを直す(最初から並びが違っていた) =====
    // 交代とは別物。交代は「途中でその枠の人が代わった」ことで、代わる前の打席は
    // 前の選手のもの。こちらは最初から違っていたので、すでに記録した打席も
    // 本来の選手へ付け替える。交代では直せない(同じ選手が2枠を占める途中の状態を
    // SUBSTITUTE が止めるため)。
    case 'SWAP_ORDER': {
      const g = deep(state.games[action.gameId]);
      const plan = swapOrderPlan(g, action.a, action.b);
      if (!plan) return state;
      // 「抜けた」の記録も、選手と一緒に動かす(記録の打順だけが元のままだと、別の打順をとばしてしまう)
      const seat = new Map(g.lineup.map((l) => [l.playerId, l.order]));
      const moveTo = { [action.a]: Number(action.b), [action.b]: Number(action.a) };
      for (const l of g.playLogs) {
        const o = l.kind === 'leave' && l.payload?.mine !== false ? l.payload.order : null;
        if (o == null || !(o in moveTo) || seat.get(l.payload.out) !== o) continue;
        l.payload = { ...l.payload, order: moveTo[o] };
        l.text = String(l.text || '').replace(/^\d+(?=番)/, String(moveTo[o]));
      }
      g.lineup = plan.lineup;
      if (plan.startingLineup) g.startingLineup = plan.startingLineup;
      // 記録済みの打席を付け替える。AtBat・打席ログ・打者自身の得点ログの3つ。
      for (const r of plan.reassign) {
        const idx = g.playLogs.findIndex((l) => l.id === r.logId);
        if (idx < 0) continue;
        const log = g.playLogs[idx];
        const oldId = log.payload.playerId;
        const ab = g.atBats.find((a) => a.id === log.payload.atBatId);
        if (ab) ab.playerId = r.newPlayerId;
        log.payload = { ...log.payload, playerId: r.newPlayerId };
        const name = playerNameOf(state, r.newPlayerId);
        const label = resultLabelOf(log.payload);
        const dir = DIRECTIONS[log.payload.direction] || '';
        log.text = `${name} ${dir}${label}` + (log.payload.runs ? ` (${log.payload.runs}点)` : '');
        const nxt = g.playLogs[idx + 1];
        if (nxt && nxt.kind === 'run' && nxt.payload?.playerId === oldId) {
          nxt.payload = { ...nxt.payload, playerId: r.newPlayerId };
        }
      }
      settleBatter(g, true);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 回の中の出来事を1つ動かす(交代のタイミングを直す) =====
    // 交代は打席と打席の「間」に起きるので、マス目では表せない。
    // ログの並び順そのものが「どの打席の後か」なので、隣と入れ替えることで直す。
    // 打席同士は動かさない。打順は野球のルールで決まっていて人が並べ替えるものではなく、
    // 動かせるようにすると打順の並びを壊す操作を用意することになる。
    case 'MOVE_PLAY_LOG': {
      const g = deep(state.games[action.gameId]);
      const idx = g.playLogs.findIndex((l) => l.id === action.logId);
      if (idx < 0) return state;
      const me = g.playLogs[idx];
      const to = swapTargetIndex(g.playLogs, action.logId, action.dir);
      if (to < 0) return state;
      g.playLogs[idx] = g.playLogs[to];
      g.playLogs[to] = me;
      // 継投の位置が変わると投球回の割り振りが変わる
      if (me.kind === 'pitcher' || me.kind === 'sub' || g.playLogs[idx].kind === 'pitcher') {
        const { records, lastPitcherId } = rebuildPitchingStats(g);
        if (records.length) {
          g.pitchingRecords = records;
          g.currentPitcherId = lastPitcherId || g.currentPitcherId;
        }
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 記録されていなかった打席をあとから足す =====
    // 打順を飛ばしそびれた・1巡して回ってきた打席を書き漏らした、といった穴を埋める。
    // 走者と得点はこの操作では動かさない(何が起きたかは分からないため)。
    // 打った結果と打点だけを残し、成績は他と同じように再計算に任せる。
    case 'ADD_RETRO_ATBAT': {
      const g = deep(state.games[action.gameId]);
      const inning = Number(action.inning);
      const isTop = !g.isHome;
      const ab = newAtBat({
        gameId: g.id,
        playerId: action.playerId,
        order: action.order ?? null,
        snapshot: { runners: { 1: null, 2: null, 3: null }, outs: 0, inning, isTop, scoreDiff: 0 },
      });
      ab.result = action.result;
      ab.outType = action.outType ?? null;
      ab.soType = action.result === 'so' ? (action.soType || null) : null;
      ab.intentional = action.result === 'bb' ? !!action.intentional : false;
      ab.direction = action.direction ?? null;
      ab.rbi = action.rbi || 0;
      ab.contact = action.contact ?? null;
      ab.hitAngle = action.hitAngle ?? null;
      ab.hitDepth = action.hitDepth ?? null;
      g.atBats.push(ab);
      const label = resultLabelOf({ result: action.result, soType: action.soType, intentional: action.intentional });
      const plog = newPlayLog({
        gameId: g.id, inning, isTop, kind: 'atbat',
        text: `${playerNameOf(state, action.playerId)} ${DIRECTIONS[action.direction] || ''}${label}`,
        payload: {
          atBatId: ab.id, playerId: action.playerId, order: action.order ?? null,
          result: action.result, outType: action.outType ?? null,
          soType: action.result === 'so' ? (action.soType || null) : null,
          intentional: action.result === 'bb' ? !!action.intentional : false,
          direction: action.direction ?? null, contact: action.contact ?? null,
          hitAngle: action.hitAngle ?? null, hitDepth: action.hitDepth ?? null,
          rbi: action.rbi || 0, runs: 0, outsOnPlay: 0,
        },
      });
      // その回の中に入れる(回をまたいで末尾に付くと、流れの並びが崩れる)
      let at = -1;
      for (let i = g.playLogs.length - 1; i >= 0; i--) {
        if (Number(g.playLogs[i].inning) === inning) { at = i + 1; break; }
      }
      if (at < 0) at = g.playLogs.findIndex((l) => Number(l.inning || 0) > inning);
      if (at < 0) g.playLogs.push(plog); else g.playLogs.splice(at, 0, plog);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 文章での守備位置変更(あとから「◯回からこの位置」を差し込む) =====
    // 交代ではなく、既に出場している選手の守備位置だけが変わったケース
    // (例: 7回からショート茂木・サード入交・セカンド宇田川、という内野の組み替え)。
    // その回の守備の頭に position ログを挿入し、現lineupの守備位置も合わせる。
    case 'RETRO_POSITION': {
      const g = deep(state.games[action.gameId]);
      const { order, playerId, position, inning } = action;
      if (order == null || !playerId || !position) return state;
      // その回の守備陣を見て、いま誰がどこを守っているかを起点にする。
      // 打順の指定が実際の枠とズレていても、その回に居る枠へ反映する。
      const align = alignmentByInning(g).get(Number(inning)) || [];
      const mine = align.find((a) => a.order === order && a.playerId === playerId)
        || align.find((a) => a.playerId === playerId) || null;
      const effOrder = mine ? mine.order : order;
      const before = mine ? mine.position : (g.lineup.find((l) => l.order === order)?.position || null);
      // その回に出ていない選手なら、入れ替え相手を動かすと守備が壊れるので位置だけ記録する
      const displaced = (action.swap === false || !UNIQUE_POSITIONS.has(position) || !mine)
        ? [] : align.filter((a) => a.position === position && a.order !== effOrder);
      // 同じ打順・同じ回の位置ログが既にあれば置き換える(重複防止)
      const touched = new Set([effOrder, ...displaced.map((d) => d.order)]);
      g.playLogs = g.playLogs.filter((l) => !(l.kind === 'position' && touched.has(l.payload?.order) && Number(l.inning) === Number(inning)));
      const insert = (payload) => {
        const log = newPlayLog({ gameId: g.id, inning, isTop: !!g.isHome, kind: 'position', text: '', payload });
        // その回の最後に置く。回の先頭に入れると、同じ回の交代より前に評価され、
        // まだ枠に居ない選手への位置指定として無視されてしまう。
        const at = g.playLogs.findIndex((l) => (l.inning || 0) > inning);
        if (at < 0) g.playLogs.push(log); else g.playLogs.splice(at, 0, log);
      };
      // 守備は1人1か所。その位置に居た選手は、空いた位置(移る選手が居た位置)へ移す。
      // 片方だけ動かすと必ず「その位置に2人・元の位置が不在」になるため対で動かす。
      for (const d of displaced) {
        insert({ order: d.order, playerId: d.playerId, position: before || '控', from: d.position });
        const ds = g.lineup.find((l) => l.order === d.order);
        if (ds && ds.playerId === d.playerId) ds.position = before || '控';
      }
      insert({ order: effOrder, playerId, position, from: before });
      const slot = g.lineup.find((l) => l.order === effOrder);
      if (slot && slot.playerId === playerId) slot.position = position;
      // マウンドへ移したなら、それは投手交代でもある。位置ログだけでは
      // 投手成績が分かれない(rebuildPitchingStats は pitcher/sub ログしか見ない)ため、
      // 継投の記録も残す。回の頭に置く=「その回から投げた」の意味。
      if (position === '投') {
        const prevPitcher = displaced.find((d) => d.position === '投')?.playerId
          || (align.find((a) => a.position === '投' && a.playerId !== playerId)?.playerId ?? null);
        if (prevPitcher !== playerId) {
          g.playLogs = g.playLogs.filter((l) => !(l.kind === 'pitcher' && Number(l.inning) === Number(inning)
            && l.payload?.in === playerId));
          const plog = newPlayLog({
            gameId: g.id, inning, isTop: !g.isHome, kind: 'pitcher',
            text: '投手交代', payload: { in: playerId, out: prevPitcher },
          });
          // 回の途中で代わった指定(「8番の後に」)があれば、その相手打者の直後に置く。
          // 回の頭に置くと、前の投手が投げた打者まで新しい投手の記録になってしまう
          let at = -1;
          if (action.afterOppOrder != null) {
            const i = g.playLogs.findIndex((l) => l.kind === 'defense'
              && Number(l.inning || 0) === Number(inning) && l.payload?.order === action.afterOppOrder);
            if (i >= 0) at = i + 1;
          }
          if (at < 0) at = g.playLogs.findIndex((l) => Number(l.inning || 0) >= Number(inning));
          if (at < 0) g.playLogs.push(plog); else g.playLogs.splice(at, 0, plog);
        }
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 文章での交代記録(あとから守備交代・代打・リエントリーを差し込む) =====
    // 指定した回に out→in の交代ログを挿入し、その回より後の当該打順の打席を in へ付け替える。
    // 出場選手ツリー・スコアシートは 'sub' ログから系譜を再構成するため、これで反映される。
    case 'RETRO_SUBSTITUTE': {
      const g = deep(state.games[action.gameId]);
      const { order, inId, outId, position, subKind, inning } = action;
      if (order == null || !inId) return state;
      // 同じ付け替え(out→in)が別の回/種別で既に記録されていれば置き換える(重複防止)。
      // 例: 「代打・山城」を後から「2回の守備交代」に直すケース。
      g.playLogs = g.playLogs.filter((l) => !(l.kind === 'sub' && l.payload?.order === order && l.payload?.in === inId && l.payload?.out === outId));
      // 1人が同時に2つの打順に入ることはあり得ない。別の打順へ入れた記録が残っていれば
      // それを取り消し、その打順を元の選手に戻す(この記録違いが「同じ位置に2人」「守る人が
      // 居ない」という警告を大量に生む元になる)。
      const stale = g.playLogs.filter((l) => l.kind === 'sub' && l.payload?.in === inId && l.payload?.order !== order);
      if (stale.length) {
        g.playLogs = g.playLogs.filter((l) => !stale.includes(l));
        for (const sl of stale) undoSubLog(g, sl, (id) => playerNameOf(state, id));
      }
      // 交代が起きた半回を決める。g.isTop は「今どの半回か」なので、過去の回を直す
      // 事後交代にそのまま使うと、ビジターの代打が「◯回裏」に記録されてしまう。
      // 代打・代走は自チームの攻撃中、守備交代は自チームの守備中に起きる。
      const battingTop = !g.isHome; // ビジターは表に攻撃
      const subLog = newPlayLog({
        gameId: g.id, inning, kind: 'sub',
        isTop: (subKind === 'ph' || subKind === 'pr') ? battingTop : !battingTop,
        text: action.label || '選手交代',
        payload: { order, in: inId, out: outId, kind: subKind || 'def', position: position || null },
      });
      // 時系列の正しい位置へ挿入(投手成績の再集計が正しく分かれるように)。
      //  - afterOppOrder 指定: その回の相手打者(打順)のプレイ直後(回の途中の交代)
      //  - 投手交代: その回の守備の頭(回の先頭)
      //  - それ以外: その回の最後
      let at = -1;
      if (action.afterOppOrder != null) {
        const i = g.playLogs.findIndex((l) => l.kind === 'defense' && (l.inning || 0) === inning && l.payload?.order === action.afterOppOrder);
        if (i >= 0) at = i + 1;
      }
      if (at < 0) {
        at = (position === '投')
          ? g.playLogs.findIndex((l) => (l.inning || 0) >= inning)
          : g.playLogs.findIndex((l) => (l.inning || 0) > inning);
      }
      if (at < 0) g.playLogs.push(subLog); else g.playLogs.splice(at, 0, subLog);
      // 交代した回より後の、その打順の out選手の打席を in選手へ付け替える(以降は交代選手の打席)。
      // ただし in選手がその回に既に打席を持っている場合は付け替えない。1人が同じ回に
      // 2打席持つ状態(例: 7回に「右飛/四球/左飛」)は誤った付け替えの結果でしかないため。
      const inningsOfIn = new Set(
        g.atBats.filter((ab) => ab.playerId === inId).map((ab) => Number(ab.snapshot?.inning || 0))
      );
      const canMove = (inn) => !inningsOfIn.has(Number(inn));
      for (const ab of g.atBats) {
        const inn = ab.snapshot?.inning || 0;
        if (ab.order === order && ab.playerId === outId && inn > inning && canMove(inn)) {
          ab.playerId = inId;
          inningsOfIn.add(Number(inn));
        }
      }
      for (const l of g.playLogs) {
        if (l.kind === 'atbat' && l.payload?.order === order && l.payload?.playerId === outId && (l.inning || 0) > inning
            && !g.atBats.some((ab) => ab.id === l.payload.atBatId && ab.playerId === outId)) {
          const nm = playerNameOf(state, inId);
          const lbl = resultLabelOf(l.payload);
          const dir = DIRECTIONS[l.payload.direction] || '';
          l.payload = { ...l.payload, playerId: inId };
          l.text = `${nm} ${dir}${lbl}` + (l.payload.runs ? ` (${l.payload.runs}点)` : '');
        }
      }
      // 現lineupの該当枠がまだout選手なら差し替え(退場登録)
      const slot = g.lineup.find((l) => l.order === order);
      if (slot && slot.playerId === outId) { slot.playerId = inId; clearVacancy(slot); if (position) slot.position = position; }
      if (outId && !g.retiredPlayerIds.includes(outId)) g.retiredPlayerIds.push(outId);
      if (!g.usedPlayerIds.includes(inId)) g.usedPlayerIds.push(inId);
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 同じ選手が2つの打順に入っている状態の修復 =====
    // 1人が同時に2枠に居ることはあり得ないので、最初に入った枠だけを残し、
    // あとから入れた記録を取り消して、その枠を本来の選手に戻す。
    // (この食い違いが「同じ位置に2人」「守る人が居ない」を大量に生む元になる)
    case 'FIX_DUPLICATE_SLOTS': {
      const g = deep(state.games[action.gameId]);
      const { sameSlots } = findPositionIssues(g);
      if (!sameSlots.length) return state;
      const nameOf = (id) => playerNameOf(state, id);
      let removed = 0;
      for (const pid of new Set(sameSlots.map((s) => s.playerId))) {
        const starterOrder = resolveStarters(g).find((l) => l.playerId === pid)?.order ?? null;
        const subs = g.playLogs
          .filter((l) => l.kind === 'sub' && l.payload?.in === pid)
          .sort((a, b) => Number(a.inning || 0) - Number(b.inning || 0));
        // 先発で入っている枠があればそれを残す。無ければ最初に入った交代の枠を残す。
        const keepOrder = starterOrder ?? subs[0]?.payload?.order ?? null;
        if (keepOrder == null) continue;
        const drop = subs.filter((l) => l.payload.order !== keepOrder);
        if (!drop.length) continue;
        g.playLogs = g.playLogs.filter((l) => !drop.includes(l));
        for (const sl of drop) { undoSubLog(g, sl, nameOf); removed += 1; }
      }
      if (!removed) return state;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 打者の再割り当て(交代の記録から、各打席の打者を振り直す) =====
    // 付け替えを重ねて実際の出場と食い違ったとき(1人が同じ回に2打席ある等)の修復。
    // 打順は動かさず、各打席の「誰が打ったか」だけを交代の記録に合わせ直す。
    case 'REBUILD_BATTERS': {
      const g = deep(state.games[action.gameId]);
      const n = rebuildBatters(g, (id) => playerNameOf(state, id));
      if (!n.total) return state;
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== 投手成績の再集計(交代タイムラインに基づき、守備プレイを正しい投手へ振り直す) =====
    // 実体は純粋関数 rebuildPitchingStats(src/lib/pitchingRebuild.js)。
    // 打席のアウトに加えて走塁アウトも数え、さらに「完了した守備イニング=3アウト」で
    // 照合するため、記録漏れによる投球回のズレが自動で埋まる。勝利/S/Hは保持する。
    case 'RECOMPUTE_PITCHING': {
      const g = deep(state.games[action.gameId]);
      const { records, lastPitcherId } = rebuildPitchingStats(g);
      if (records.length) {
        g.pitchingRecords = records;
        g.currentPitcherId = lastPitcherId || g.currentPitcherId;
      }
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== スコアの手動修正(回を指定して±) =====
    case 'ADJUST_SCORE': {
      const g = deep(state.games[action.gameId]);
      const key = action.team === 'my' ? 'my' : 'opp';
      const inn = String(action.inning);
      if (!g.linescore) g.linescore = {};
      if (!g.linescore[inn]) g.linescore[inn] = { my: 0, opp: 0 };
      const nextInn = g.linescore[inn][key] + action.delta;
      const nextTotal = (key === 'my' ? g.myScore : g.oppScore) + action.delta;
      if (nextInn < 0 || nextTotal < 0) return state;
      g.linescore[inn][key] = nextInn;
      if (key === 'my') g.myScore = nextTotal;
      else g.oppScore = nextTotal;
      g.updatedAt = Date.now();
      return { ...state, games: { ...state.games, [g.id]: g }, history: pushHistory(state, action) };
    }

    // ===== Undo =====
    case 'UNDO': {
      const hist = [...state.history];
      const last = hist.pop();
      if (!last) return state;
      // 練習では「取り消しをためした」ことを覚えて、つぎにやることを進める(components/Practice.jsx)
      const game = last.game?.practice ? { ...last.game, practiceUndo: true } : last.game;
      const games = { ...state.games, [last.gameId]: game };
      return { ...state, games, history: hist, lastSub: null };
    }

    default:
      return state;
  }
}

// 直前状態を履歴に積む(呼び出しはreducer内の変異アクションから)
// DHが消えて、打順の中の選手が投手になったとき(大谷ルールの「DH解除」)。
// 新しい投手に交代し、打順の外にいた前の投手は試合から退く(再出場できない)
function takeMoundFromLineup(g, playerId, label) {
  const prev = g.currentPitcherId;
  if (!playerId || prev === playerId) return;
  g.currentPitcherId = playerId;
  ensurePitchingRecord(g, playerId);
  g.playLogs.push(newPlayLog({
    gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'pitcher',
    text: label || '投手交代', payload: { in: playerId, out: prev },
  }));
  if (prev && !g.lineup.some((l) => l.playerId === prev) && !g.retiredPlayerIds.includes(prev)) g.retiredPlayerIds.push(prev);
}
const hasDH = (g) => (g.lineup || []).some((l) => l.position === 'DH');

// 試合前に先発を選び直したとき、前に選んだ人の「登板」を残さない。
// 残すと、投げていない人が0回の投手として成績と継投の記録に出てしまう
function setStarter(g, playerId, label) {
  g.currentPitcherId = playerId;
  g.pitchingRecords = (g.pitchingRecords || []).filter((r) => r.playerId === playerId);
  ensurePitchingRecord(g, playerId).appearanceOrder = 1;
  g.playLogs = g.playLogs.filter((l) => l.kind !== 'pitcher');
  g.playLogs.push(newPlayLog({
    gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'pitcher',
    text: label || '先発', payload: { in: playerId, out: null },
  }));
}

// ------------------------------------------------------------
// 途中で抜けて、代わりの選手がいない打順(lib/battingOrder.js)
// 枠は残して印だけ立てる。以後の打順の送りは、その打順をとばす
// ------------------------------------------------------------
const sideOf = (g, mine) => (mine ? g.lineup : g.oppLineup) || [];

// 投げていた人が抜けて、代わりの投手がまだ決まっていない。前の投手のままにすると、
// もう居ない人の球数と失点が増え続けるので「未定」にする(次に守るとき、投手を選ぶまで記録を止める)
function clearMound(g) {
  if (g.currentPitcherId && isVacant(g.lineup.find((l) => l.playerId === g.currentPitcherId))) g.currentPitcherId = null;
}

// 抜けた打順に人が入った(または本人が戻った)ので、とばすのをやめる
function clearVacancy(slot) {
  if (slot) delete slot.vacant;
}

// 打者が抜けた打順を指していたら、次に打つ人へ進める
function settleBatter(g, mine) {
  const key = mine ? 'batterIndex' : 'oppBatterIndex';
  const next = settleIndex(sideOf(g, mine), g[key]);
  if (next === g[key]) return;
  g[key] = next;
  if (isMyTeamBatting(g) === mine) g.pending = null; // 打者が変わるので、投げた球の控えも仕切り直す
}

function markLeft(g, mine, order, text) {
  const list = sideOf(g, mine);
  const slot = list.find((l) => l.order === order);
  if (!slot || isVacant(slot) || activeSlots(list).length <= 1) return false;
  const who = mine ? slot.playerId : slot.letter;
  const position = slot.position || '';
  slot.vacant = { inning: g.inning, isTop: g.isTop, position };
  if (mine) {
    // DHの枠だけは残す。消すと「DH解除」と区別が付かず、投手が打順に入ったことになる
    if (position !== 'DH') slot.position = '控';
    if (who && !g.retiredPlayerIds.includes(who)) g.retiredPlayerIds.push(who);
  } else if (who && !g.oppRetiredLetters.includes(who)) g.oppRetiredLetters.push(who);
  g.playLogs.push(newPlayLog({
    gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'leave',
    text: text || `${order}番が抜けた(代わりなし・以後この打順はとばす)`,
    payload: { mine, order, out: who || null, position },
  }));
  settleBatter(g, mine);
  return true;
}

// 記録を消したとき、その打順をとばすかどうかを、残っている記録に合わせる
//   was: 消した記録に残っていた、抜ける前の守備位置
function syncVacancy(g, mine, order, was = '') {
  const slot = sideOf(g, mine).find((l) => l.order === order);
  if (!slot) return;
  let gone = null;
  for (const l of g.playLogs) {
    const q = l.payload || {};
    if (q.order !== order) continue;
    if (l.kind === 'leave' && (q.mine !== false) === mine) gone = q.back ? null : { inning: l.inning, isTop: l.isTop, position: q.position || '' };
    else if (l.kind === (mine ? 'sub' : 'oppsub') && q.in) gone = null;
  }
  if (!!gone === isVacant(slot)) return;
  const retired = mine ? 'retiredPlayerIds' : 'oppRetiredLetters';
  const who = mine ? slot.playerId : slot.letter;
  if (gone) {
    slot.vacant = gone;
    if (mine && slot.position !== 'DH') slot.position = '控';
    if (who && !g[retired].includes(who)) g[retired].push(who);
  } else {
    clearVacancy(slot);
    const free = was && !(UNIQUE_POSITIONS.has(was) && sideOf(g, mine).some((l) => l !== slot && !isVacant(l) && l.position === was));
    if (mine && free) slot.position = was;
    if (mine && slot.position === '投' && !g.currentPitcherId) g.currentPitcherId = who;
    g[retired] = g[retired].filter((x) => x !== who);
  }
  if (mine) clearMound(g);
  settleBatter(g, mine);
}

function markBack(g, mine, order, position, text) {
  const list = sideOf(g, mine);
  const slot = list.find((l) => l.order === order);
  if (!isVacant(slot)) return false;
  const who = mine ? slot.playerId : slot.letter;
  // 抜ける前の位置に戻す。誰かが就いていたら、いまの形を動かさずに控えの扱いにする
  const was = slot.vacant.position || '';
  const taken = (pos) => list.some((l) => l !== slot && !isVacant(l) && l.position === pos);
  const free = (pos) => pos && (!UNIQUE_POSITIONS.has(pos) || !taken(pos));
  clearVacancy(slot);
  if (mine) {
    slot.position = [position, was].find(free) || '控';
    g.retiredPlayerIds = g.retiredPlayerIds.filter((id) => id !== who);
  } else g.oppRetiredLetters = g.oppRetiredLetters.filter((l) => l !== who);
  g.playLogs.push(newPlayLog({
    gameId: g.id, inning: g.inning, isTop: g.isTop, kind: 'leave',
    text: text || `${order}番が戻った`,
    payload: { mine, order, out: who || null, back: true, position: slot.position || '' },
  }));
  return true;
}

function pushHistory(state, action) {
  const gameId = action.gameId;
  const game = state.games[gameId];
  if (!game) return state.history;
  const entry = { gameId, game: deep(game), label: action.type, ts: Date.now() };
  const hist = [...state.history, entry];
  if (hist.length > UNDO_LIMIT) hist.shift();
  return hist;
}

// 走者を塁に置く。既に誰か居たら、その走者を1つ先へ押し出す(押し出しの規則)。
// 素直に代入すると、居た走者が黙って消える。UI から来る move は先頭の走者から
// 順に押し出す形になっているのでここは通らないが、音声・AI修正・取り込みなど
// 別の入口から不揃いな move が来たときに走者が1人失われるのを防ぐ。
// 塁上の走者が消えるのは、気づかれないまま得点も打点も狂う類の壊れ方なので、
// 到達経路が見つからなくても素通しにはしない。
function pushInto(game, base, runner, onForcedHome) {
  if (base >= 4) { onForcedHome(runner); return; } // 三塁から押し出されたら生還
  const occupying = game.runners[base];
  if (occupying) pushInto(game, base + 1, occupying, onForcedHome);
  game.runners[base] = runner;
}

// 走者移動の適用: moves = [{from: 1|2|3, to: 2|3|4|'out'}]
// 戻り値: { runs, advanced, outsFromMoves }
function applyRunnerMoves(game, moves, { eventKind, erChoices = {}, unearnedRuns = {} } = {}) {
  let runs = 0;
  let advanced = false;
  let outsFromMoves = 0;
  // 押し出されて生還した走者(通常は空。不揃いな move が来たときだけ入る)
  const forcedHome = [];
  const onForcedHome = (r) => forcedHome.push(r);
  // 3塁→2塁→1塁の順に処理(前の走者から)
  const sorted = [...(moves || [])].sort((a, b) => b.from - a.from);
  for (const mv of sorted) {
    const runner = game.runners[mv.from];
    if (!runner) continue;
    game.runners[mv.from] = null;
    if (mv.to === 'out') {
      game.outs += 1;
      outsFromMoves += 1;
    } else if (mv.to === 4) {
      runs += 1;
      addRun(game, {
        playerId: runner.playerId || null,
        // 継投跨ぎの自責点帰属: erChoices[from] = pitcherId 指定があれば優先
        erChoice: erChoices[mv.from] || runner.pitcherId || null,
        viaError: !!unearnedRuns[mv.from] || !!runner.viaError,
      });
      if (runner.playerId) {
        game.playLogs.push(newPlayLog({
          gameId: game.id, inning: game.inning, isTop: game.isTop, kind: 'run',
          text: '得点', payload: { playerId: runner.playerId },
        }));
      }
      advanced = true;
    } else if (mv.to > mv.from) {
      pushInto(game, mv.to, runner, onForcedHome);
      advanced = true;
    } else {
      pushInto(game, mv.to, runner, onForcedHome); // 通常は起きないが保険
    }
  }
  // 押し出しで生還した走者を得点として処理する。ここを忘れると、
  // 消えないようにしたつもりが「走者は消えないが点も入らない」になる
  for (const r of forcedHome) {
    runs += 1;
    advanced = true;
    addRun(game, {
      playerId: r.playerId || null,
      erChoice: r.pitcherId || null,
      viaError: !!r.viaError,
    });
    if (r.playerId) {
      game.playLogs.push(newPlayLog({
        gameId: game.id, inning: game.inning, isTop: game.isTop, kind: 'run',
        text: '得点', payload: { playerId: r.playerId },
      }));
    }
  }
  return { runs, advanced, outsFromMoves };
}

// 得点処理: スコア加算 + 回ごとの得点(線分表示用) + (守備時)投手の失点/自責点
function addRun(game, { playerId, erChoice, viaError }) {
  const myBatting = isMyTeamBatting(game);
  const inn = String(game.inning);
  if (!game.linescore) game.linescore = {}; // 旧データ保険
  if (!game.linescore[inn]) game.linescore[inn] = { my: 0, opp: 0 };
  if (myBatting) {
    game.myScore += 1;
    game.linescore[inn].my += 1;
  } else {
    game.oppScore += 1;
    game.linescore[inn].opp += 1;
    // 失点・自責点の帰属先: erChoice(責任投手) > 現投手
    const pid = erChoice || game.currentPitcherId;
    if (pid) {
      const pr = ensurePitchingRecord(game, pid);
      pr.runs += 1;
      if (!viaError) pr.earnedRuns += 1;
    }
  }
}

// ------------------------------------------------------------
// Context
// ------------------------------------------------------------
const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState, (init) => {
    const saved = loadPersisted();
    if (saved) {
      const { games: g0, hydrated } = initialGames(saved);
      const games = Object.fromEntries(Object.entries(g0).map(([id, g]) => [id, ensureOppFields(g)]));
      // 設定は既定値とマージする(保存後に追加された設定キーの欠落を補う)。旧エディション表記も正規化
      const settings = { ...init.settings, ...(saved.settings || {}) };
      settings.edition = normalizeEdition(settings.edition) || init.settings.edition;
      // 言語は端末に1つ(lib/langStore.js)。チームごとの保存値より端末側を優先する。
      // これが無いと、招待リンクで参加して作られたプロフィールが日本語に戻る
      settings.lang = storedLang() || settings.lang || init.settings.lang;
      const { gameIndex: _idx, games: _g, ...rest } = saved;
      return { ...init, ...rest, settings, games, gamesHydrated: hydrated };
    }
    // 新規チーム(まだデータ未保存): チーム切り替え/招待参加で決まったメタ情報を反映
    const meta = listProfiles().find((p) => p.id === getActiveProfileId());
    if (meta) {
      return {
        ...init,
        settings: {
          ...init.settings,
          lang: storedLang() || init.settings.lang,
          teamName: meta.name,
          edition: meta.edition,
          officialTeamId: meta.officialTeamId || null,
          officialRole: meta.officialRole || null, // 招待参加/接続時に決まったロールを初期反映(観戦URLの権限を即時有効化)
        },
      };
    }
    return { ...init, settings: { ...init.settings, lang: storedLang() || init.settings.lang } };
  });

  // 起動直後は localStorage の索引だけで描き、試合の本体は IndexedDB から追いかけて読む。
  // 索引があるのでホームや試合一覧はすぐ出る(白画面にならない)。
  useEffect(() => {
    if (state.gamesHydrated) return;
    let alive = true;
    loadGames(currentStorageKey()).then(async (found) => {
      // 索引にあるのに本体が無い試合は、アプリ専用のファイルから戻す(ストア版だけ)
      const lost = Object.values(state.games).filter((g) => g._stub && !found?.[g.id]).map((g) => g.id);
      const kept = lost.length ? await readGameFiles(openTeamId(), lost) : {};
      const ok = found !== null || Object.keys(kept).length > 0;
      if (alive) dispatch({ type: 'HYDRATE_GAMES', games: { ...kept, ...found }, ok });
    });
    return () => { alive = false; };
  }, [state.gamesHydrated]);

  // 永続化(変更のたび、軽くデバウンス)
  const timer = useRef(null);
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; persist(state); }, 150);
    return () => clearTimeout(timer.current);
  }, [state]);
  // 画面が隠れるとき(ロック・ほかのアプリへ・閉じる)は、待たずに書く。そのまま終わることがある
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      if (timer.current) { clearTimeout(timer.current); timer.current = null; persist(latest.current); }
      mirrorNow();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  // チーム切り替えリストの表示名/エディション/クラウド接続を、設定変更のたびレジストリ側にも同期する
  useEffect(() => {
    const id = openTeamId();
    // ライブ観戦ページ(?live=)では、見ているチームの名前でこの端末のチーム登録を書き換えない
    if (id && !(typeof window !== 'undefined' && window.__AIBSS_NO_PERSIST__)) {
      updateProfileMeta(id, {
        name: state.settings.teamName,
        edition: state.settings.edition,
        officialTeamId: state.settings.officialTeamId || null,
        officialRole: state.settings.officialRole || null, // 管理者だけがチームを外せるように(設定の所属チーム)
      });
    }
  }, [state.settings.teamName, state.settings.edition, state.settings.officialTeamId, state.settings.officialRole]);

  return <StoreContext.Provider value={{ state, dispatch }}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}

// 便利セレクタ
export function usePlayerName() {
  const { state } = useStore();
  const map = Object.fromEntries(state.players.map((p) => [p.id, p.name]));
  // 統合で消えた選手のIDは、残した選手の名前で読む(応援コインなど、付け替えられない記録のため)
  for (const p of state.players) for (const m of p.mergedIds || []) if (!map[m]) map[m] = p.name;
  return (id) => map[id] || '不明';
}

// 統合で消えた選手ID → 残した選手ID
export function playerAliasMap(players = []) {
  const m = new Map();
  for (const p of players) for (const id of p.mergedIds || []) m.set(id, p.id);
  return m;
}

// 表示言語の翻訳フック。t('tab.home') のように使う(辞書は lib/i18n.js)。
// 言語は settings.lang(ja/en)。今後の英語化はこの t() 経由に順次移行する。
export function useT() {
  const { state } = useStore();
  const lang = state.settings.lang || DEFAULT_LANG;
  return (key, params) => translate(lang, key, params);
}

export function useCurrentGame() {
  const { state } = useStore();
  return state.currentGameId ? state.games[state.currentGameId] : null;
}
