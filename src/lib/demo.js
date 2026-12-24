// ============================================================
// デモの試合(ホームと設定画面から入れる。消すのも設定画面から)
//
// はじめての人が最初に見るもの。乱数で作った「23対3」の試合では、このアプリが何をするものか
// 伝わらない。ここには3試合の台本を書いておき、**本物の記録の処理(reducer)をそのまま動かして**
// 記録する。イニングの得点も、投手の自責点も、守備の記録も、勝つ確率の線も、人が付けた試合と
// まったく同じ形になる(記録の形が変わったとき、デモだけ古い形で残ることもない)。
// ============================================================
import { newPlayer, newPitch, FIELD_POSITIONS } from './model.js';
import { translate } from './i18n.js';
import { proposeMoves } from './plays.js';
import { POS_BALL } from './battedBall.js';
import { cheerSummary } from './cheerSummary.js';
import { draftFrom, pair, commitOf } from './subBoard.js';
import { lastOnMound } from './pitchingRebuild.js';
import { oppPitcherLabel } from './oppBox.js';

// デモは「アプリが何をするか」を見せるための入口なので、表示言語に合わせる。
// 英語の端末で日本語の名前が並ぶと、そこが最初の印象になってしまう。
// 並びは、スタメンの1〜9番と控えの3人(投手・外野手・内野手)
const NAMES = {
  ja: ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田'],
  en: ['Cruz', 'Santos', 'Reyes', 'Garcia', 'Mendoza', 'Torres', 'Flores', 'Ramos', 'Castillo', 'Aquino', 'Navarro', 'Bautista'],
};
// 背番号・守備位置(いつもの位置 / ほかに守れる位置)・投打
const PEOPLE = [
  ['8', '中', ['左', '右'], 'R', 'L'], ['4', '二', ['遊'], 'R', 'R'], ['6', '遊', ['二', '三'], 'R', 'R'],
  ['3', '一', ['三'], 'R', 'R'], ['5', '三', ['一'], 'R', 'R'], ['7', '左', ['中'], 'L', 'L'],
  ['9', '右', ['中'], 'R', 'R'], ['2', '捕', [], 'R', 'R'], ['18', '投', [], 'R', 'R'],
  ['11', '投', [], 'L', 'L'], ['24', '左', ['右'], 'R', 'R'], ['10', '二', ['遊', '三'], 'R', 'L'],
];
const OPP = { ja: ['レッドスターズ', 'ブルーウェーブス', 'グリーンホークス'], en: ['Red Stars', 'Blue Waves', 'Green Hawks'] };
const OPP_NAMES = {
  ja: ['石井', '清水', '林', '斎藤', '坂本', '福田', '太田', '藤井', '岡本', '松田'],
  en: ['Miller', 'Davis', 'Wilson', 'Moore', 'Taylor', 'Clark', 'Lewis', 'Walker', 'Young', 'King'],
};

// ---- 台本 ----
// 半イニングを1行(表, 裏)。打席は空白で区切る。
//   結果  1 2 3 H = 単打〜本塁打 / G F L = ゴロ・フライ・ライナー / DP = 併殺 / K KL = 三振(空振り・見逃し)
//         W = 四球 / HB = 死球 / E = 失策 / BT = 犠打 / SF = 犠飛
//   -CF   打球の方向     ! 強い当たり     *中 その位置の好守
//   :13   走者(一塁→三塁)。:14 生還、:1x アウト。書かなければ普通の進み方
//   sb12  盗塁(一塁→二塁)     up / down 流れタグ
//   P=9   こちらの投手が9番目の人に交代 / PH=10 代打 / PR1=11 一塁走者に代走 / OP=J 相手の投手が交代
const GAMES = [
  { // ビジター。6-2 で勝つ
    home: false, week: 4, win: 8,
    half: [
      ['1-CF BT-1B 1-RF F-CF K', 'G-SS 1-LF F-RF K'],
      ['W G-2B:12 1-LF SF-CF:34 G-3B', 'K F-LF W K'],
      ['G-P 2-LF! 2-RF! 1-CF DP-2B', '1-RF BT-P G-1B:23 1-CF F-LF'],
      ['K F-LF G-SS', '1-CF F-CF K G-3B'],
      ['HB sb12 G-2B:23 F-2B 1-CF K', 'F-CF 1-LF F-1B K'],
      ['H-RF! 1-LF K F-2B G-2B', 'W 2-CF:14 G-SS F-RF K'],
      ['1-LF F-CF DP-SS', 'P=9 G-2B K F-LF'],
    ],
  },
  { // ホーム。中盤に大きな回を作られて 3-7 で負ける
    home: true, week: 2, win: null,
    half: [
      ['1-LF sb12 G-2B:23 SF-RF K', 'K G-SS F-CF'],
      ['F-CF 1-RF K G-3B', 'W 1-RF BT-3B G-SS:34 K'],
      ['W BT-1B 1-CF DP-SS', 'G-1B 2-LF F-SS 1-RF K'],
      ['F-RF K G-P', 'F-LF K F-RF'],
      ['1-CF E-SS BT-P 1-LF W 2-CF! P=9 SF-CF:34 G-2B', '1-LF BT-1B F-CF G-2B'],
      ['F-LF 1-SS F-3B K', 'H-LF! G-3B 1-LF F-CF K'],
      ['2-RF BT-3B F-SS 1-CF G-1B', 'PH=10 W PH=11 F-RF K F-2B'],
    ],
  },
  { // ホーム。追いかけて、7回裏にひっくり返す(5-4 サヨナラ)
    home: true, week: 0, win: 9, cheers: true,
    half: [
      ['G-SS K F-CF', '1-LF sb12 G-2B:23 SF-CF F-LF'],
      ['1-CF K F-RF G-2B', 'K 1-CF F-CF G-SS'],
      ['K 1-RF 1-LF down 2-CF! SF-LF:34 F-1B', 'G-P W DP-SS'],
      ['F-SS W DP-2B', '2-RF! up 1-CF F-RF K G-1B'],
      ['G-1B W sb12 1-CF F-CF*中 K', 'F-3B KL 1-RF G-SS'],
      ['P=9 1-RF BT-1B 2-LF K F-CF', 'HB F-CF 1-LF 1-CF! OP=J up K F-RF'],
      ['K W DP-SS*遊', 'PH=10 W PR1=11 sb12 BT-3B 1-RF! up W 1-CF!'],
    ],
  },
];

const RESULT = { 1: 'single', 2: 'double', 3: 'triple', H: 'hr', G: 'out', F: 'out', L: 'out', DP: 'out', K: 'so', KL: 'so', W: 'bb', HB: 'hbp', E: 'error', BT: 'sacBunt', SF: 'sacFly' };
const OUT = { G: 'ground', F: 'fly', L: 'liner', DP: 'dp' };
const PLAY = /^(DP|KL|HB|BT|SF|[123HGFLKWE])(?:-([A-Z0-9]+))?(!)?(?:\*(.))?((?::[123][1234x])*)$/;

// シード付き乱数(いつ入れても同じデモになるように。球数と打球のばらつきにだけ使う)
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 結果に合う球数。最後の1球(打った球・四球の4球目・三振の3球目)は、確定のときに足される
function pitchesFor(result, rand) {
  const out = [];
  const put = (n, type) => { for (let i = 0; i < n; i++) out.push(newPitch(type, type === 'strike' ? (rand() < 0.5 ? 'looking' : 'swinging') : undefined)); };
  if (result === 'bb') { put(3, 'ball'); put(Math.floor(rand() * 3), 'strike'); }
  else if (result === 'so') { put(Math.floor(rand() * 3), 'ball'); put(1, 'strike'); put(1 + Math.floor(rand() * 2), 'foul'); }
  else { put(Math.floor(rand() * 3), 'ball'); put(Math.floor(rand() * 2), 'strike'); if (rand() < 0.3) put(1, 'foul'); }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// 台本の1打席を、確定シートが渡すのと同じ形にする
function playOf(token, runners, rand) {
  const m = PLAY.exec(token);
  if (!m) throw new Error(`demo: ${token}`);
  const [, code, dir = null, hard, fine, moved] = m;
  const result = RESULT[code];
  const base = proposeMoves(result, runners, dir);
  const moves = code === 'DP' ? [{ from: 1, to: 'out' }] : [...base.moves];
  for (const [, from, to] of moved.matchAll(/:([123])([1234x])/g)) {
    const at = moves.findIndex((x) => x.from === Number(from));
    const mv = { from: Number(from), to: to === 'x' ? 'out' : Number(to) };
    if (at >= 0) moves[at] = mv; else moves.push(mv);
  }
  // 走者の行き先を書いた打席では、書いていない走者は動かさない
  const said = moved ? moves.filter((x) => moved.includes(`:${x.from}`)) : moves;
  const spot = dir ? POS_BALL[dir] : null;
  const far = { 1: 0.02, 2: 0.14, 3: 0.17, H: 0.32 }[code] || 0;
  return {
    result, outType: OUT[code] || null, soType: result === 'so' ? (code === 'KL' ? 'looking' : 'swinging') : null,
    direction: dir, moves: said, batterTo: base.batterTo,
    contact: spot ? (hard ? 'hard' : 'normal') : null,
    hitAngle: spot ? Math.round((spot.angle + (rand() - 0.5) * 9) * 10) / 10 : null,
    hitDepth: spot ? Math.round((spot.depth + far + (rand() - 0.5) * 0.06) * 1000) / 1000 : null,
    finePlay: fine && FIELD_POSITIONS.includes(fine) ? { pos: fine } : null,
  };
}

// デモの選手。入力の練習で、チームの選手が9人に足りないときにも借りる
export const demoPlayers = (lang) => NAMES[lang === 'en' ? 'en' : 'ja'].map((name, i) => ({
  ...newPlayer(name, PEOPLE[i][0], { position: PEOPLE[i][1], subPositions: PEOPLE[i][2], throws: PEOPLE[i][3], bats: PEOPLE[i][4] }),
  id: `demo-p${i}`,
}));

// reducer: src/state/store.jsx の reducer(循環する import を避けるため、呼ぶ側が渡す)
// base:    その画面のいまの設定を持った、試合の無い状態
export function generateDemoData(reducer, base, now = new Date()) {
  const lang = base.settings.lang === 'en' ? 'en' : 'ja';
  const t = (k, v) => translate(lang, k, v);
  const rand = mulberry32(20260702);
  const players = demoPlayers(lang);
  const nameOf = (id) => players.find((p) => p.id === id)?.name || '';
  // 日付はいちばん近い日曜から、2週間おき。いつ入れても「この前の試合」に見える
  const sunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() || 7));

  let s = { ...base, players, games: {}, currentGameId: null, history: [] };
  const games = GAMES.map((script, gi) => {
    const send = (a) => { s = { ...reducer(s, { gameId: s.currentGameId, ...a }), history: [] }; };
    const game = () => s.games[s.currentGameId];
    const date = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() - script.week * 7, 9, 0);
    send({ type: 'CREATE_GAME', payload: {
      opponent: OPP[lang][gi], isHome: script.home, date: day(date), origin: 'demo', recordMode: 'detail', attendees: players.map((p) => p.id),
      rules: { innings: 7, mercy: [], pitchLimit: null, timeLimitMin: null, tiebreak: null, fieldCount: 9, allBat: null },
    } });
    send({ type: 'SET_LINEUP', lineup: players.slice(0, 9).map((p, i) => ({ order: i + 1, playerId: p.id, position: PEOPLE[i][1] })) });
    OPP_NAMES[lang].forEach((name, i) => send({ type: 'SET_OPP_NAME', letter: 'ABCDEFGHIJ'[i], name }));
    send({ type: 'SET_PITCHER', playerId: 'demo-p8', label: t('pt.starterLog', { name: nameOf('demo-p8') }) });
    send({ type: 'OPP_SET_PITCHER', letter: 'I', label: t('opp.startLog', { who: game().oppNames.I }) });

    // 交代は、交代ボードと同じ組み立て(lib/subBoard.js)で
    const change = (from, to, kind) => {
      const { draft } = pair(draftFrom(game()), from, { bench: `demo-p${to}` }, { kindFor: () => kind });
      send({ type: 'LINEUP_CHANGES', ...commitOf(draft, { t, nameOf, runners: game().runners, from: lastOnMound(game()) }) });
    };
    const act = (token) => {
      const g = game();
      let m;
      if (token === 'up' || token === 'down') return send({ type: 'FLOW_TAG', dir: token });
      if ((m = /^sb([12])([23])$/.exec(token))) return send({ type: 'RUNNER_EVENT', event: 'sb', moves: [{ from: Number(m[1]), to: Number(m[2]) }] });
      if ((m = /^P=(\d+)$/.exec(token))) return change({ pos: '投' }, m[1], 'def');
      if ((m = /^PH=(\d+)$/.exec(token))) return change({ slot: g.lineup[g.batterIndex].order }, m[1], 'ph');
      if ((m = /^PR([123])=(\d+)$/.exec(token))) return change({ slot: g.lineup.find((l) => l.playerId === g.runners[m[1]].playerId).order }, m[2], 'pr');
      if ((m = /^OP=([A-T])$/.exec(token))) return send({ type: 'OPP_SET_PITCHER', letter: m[1], label: t('opp.pitchLog', { who: oppPitcherLabel(g, m[1], lang) }) });
      const payload = playOf(token, g.runners, rand);
      for (const x of pitchesFor(payload.result, rand)) send({ type: 'ADD_PITCH', pitchType: x.type, sub: x.sub });
      const mine = game().isTop !== !!script.home;
      return send({ type: 'CONFIRM_PLAY', payload, batterName: mine ? nameOf(game().lineup[game().batterIndex].playerId) : '' });
    };
    for (const [top, bottom] of script.half) for (const token of `${top} ${bottom}`.split(' ')) act(token);

    if (script.win != null) {
      const rec = game().pitchingRecords.find((r) => r.playerId === `demo-p${script.win}`);
      send({ type: 'SET_DECISION', decision: 'win', recordId: rec.id, value: true, exclusive: true });
    }
    send({ type: 'FINISH_GAME', id: s.currentGameId });

    // デモだと分かる番号に付け替え、記録した時刻を試合の日の進みにそろえる
    const id = `demo-g${gi}`;
    const { recorder, recorders, ...g } = game(); // eslint-disable-line no-unused-vars
    const start = date.getTime();
    const own = (x) => ({ ...x, gameId: id });
    const done = {
      ...g, id, startedAt: start, updatedAt: start + 7200000,
      atBats: g.atBats.map(own), pitchingRecords: g.pitchingRecords.map(own),
      playLogs: g.playLogs.map((l, i) => ({ ...own(l), ts: start + i * 75000 })),
    };
    if (script.cheers) done.cheers = demoCheers(done);
    return done;
  });
  return { players, games };
}

// 観戦の人から届いた応援。サヨナラ打と、その前の同点打・反撃の一打・好守に集まる
function demoCheers(game) {
  const mine = game.playLogs.filter((l) => l.kind === 'atbat');
  const last = mine[mine.length - 1];
  const tie = mine[mine.length - 3];
  const rally = mine.filter((l) => l.inning === 6 && l.payload.runs).pop();
  const catches = game.playLogs.filter((l) => l.payload?.finePlay);
  const cheers = [
    [last, { clap: 31, fire: 14, mvp: 2 }], [tie, { clap: 24, fire: 9 }], [rally, { clap: 12, fire: 5 }],
    [catches[0], { clap: 9, wow: 6 }], [catches[catches.length - 1], { clap: 8, ball: 2 }],
  ].flatMap(([l, m]) => Object.entries(m).map(([stamp, n]) => ({ log: l.id, stamp, n })));
  const total = cheers.reduce((a, c) => a + c.n, 0);
  const { byStamp, byLog, top, players } = cheerSummary({ cheers, total }, null, game);
  return { total, byStamp, byLog, top, players };
}
