// デモの試合のテスト。台本を本物の reducer で記録しているので、記録の処理そのものの通しの確認にもなる。
// 実行: npm run test:unit
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadStore } from './helpers/store.mjs';
import { generateDemoData } from '../src/lib/demo.js';
import { computeBoxScore } from '../src/lib/boxscore.js';
import { batterDrift, findOrderBreaks } from '../src/lib/battersRebuild.js';
import { rebuildPitchingStats, outingsOf } from '../src/lib/pitchingRebuild.js';
import { aggregateBatting, aggregatePitching, battingMetrics } from '../src/lib/stats.js';
import { extractGameDataset } from '../src/lib/datasetExtract.js';
import { findPositionIssues, buildLineupRows } from '../src/lib/lineupBox.js';
import { renderPlayLog, renderMoveLines, shownLogs } from '../src/lib/playLogText.js';
import { translate } from '../src/lib/i18n.js';
import { countedGames, isDemo } from '../src/lib/model.js';
import { teamPower } from '../src/lib/teamPower.js';
import { buildRunExpectancy } from '../src/lib/flow.js';

const { reducer, initialState } = await loadStore();
const base = (lang = 'ja') => ({ ...initialState, settings: { ...initialState.settings, lang } });
const NOW = new Date(2026, 11, 23, 12);
const ja = generateDemoData(reducer, base(), NOW);
const en = generateDemoData(reducer, base('en'), NOW);
const pas = (g) => g.playLogs.filter((l) => l.kind === 'atbat' || l.kind === 'defense');

test('デモ: 台本どおりの3試合になる(6-2・3-7・5-4サヨナラ)。日英で中身は同じ', () => {
  for (const d of [ja, en]) {
    assert.deepEqual(d.games.map((g) => `${g.myScore}-${g.oppScore}`), ['6-2', '3-7', '5-4']);
    assert.ok(d.games.every((g) => g.status === 'finished' && g.origin === 'demo' && g.id.startsWith('demo-')));
    assert.ok(d.players.every((p) => p.id.startsWith('demo-')));
  }
  assert.deepEqual(pas(ja.games[2]).map((l) => l.payload.result), pas(en.games[2]).map((l) => l.payload.result));
  assert.deepEqual(ja.players.map((p) => p.name).slice(0, 3), ['佐藤', '鈴木', '高橋']);
  assert.ok(en.players.every((p) => /^[A-Za-z]+$/.test(p.name)));
});

test('デモ: どの半イニングも3アウト(サヨナラの回だけ途中)で、打順のずれも守備の重なりも無い', () => {
  for (const g of ja.games) {
    const outs = {};
    for (const l of g.playLogs) if (l.payload?.outsOnPlay || l.payload?.outs) outs[`${l.inning}${l.isTop}`] = (outs[`${l.inning}${l.isTop}`] || 0) + (l.payload.outsOnPlay || l.payload.outs);
    const halves = Object.values(outs);
    assert.equal(halves.length, 14, g.opponent);
    assert.equal(halves.filter((n) => n !== 3).length, g.myScore === 5 ? 1 : 0, JSON.stringify(outs));
    assert.equal(findOrderBreaks(g), 0);
    assert.equal(batterDrift(g, true), null);
    assert.equal(batterDrift(g, false), null);
    assert.deepEqual(findPositionIssues(g), { duplicates: [], missing: [], sameSlots: [] });
    // 打席の行に付いた得点を足すと、スコアになる
    const sum = (kind) => g.playLogs.filter((l) => l.kind === kind).reduce((a, l) => a + (l.payload.runs || 0), 0);
    assert.deepEqual([sum('atbat'), sum('defense')], [g.myScore, g.oppScore]);
    const box = computeBoxScore(g);
    assert.deepEqual([box.my.r, box.opp.r], [g.myScore, g.oppScore], JSON.stringify(box).slice(0, 300));
  }
});

test('デモ: 日付はいちばん近い日曜から2週間おき。いつ入れても「この前の試合」になる', () => {
  assert.deepEqual(ja.games.map((g) => g.date), ['2026-11-22', '2026-12-06', '2026-12-20']);
  const sun = generateDemoData(reducer, base(), new Date(2027, 0, 3, 9)); // 日曜に入れたら、その前の日曜
  assert.equal(sun.games[2].date, '2026-12-27');
});

test('デモ: 打率は草野球らしい範囲で、記録した時刻は試合の中で進む', () => {
  const bat = aggregateBatting(ja.games);
  for (const p of ja.players.slice(0, 9)) {
    const m = battingMetrics(bat[p.id]);
    assert.ok(m.ba <= 0.65, `${p.name} ${m.ba}`);
  }
  for (const g of ja.games) for (let i = 1; i < g.playLogs.length; i++) assert.ok(g.playLogs[i].ts > g.playLogs[i - 1].ts);
});

test('デモ: 英語の画面に、日本語のログが残らない(名前も英語)', () => {
  const nameOf = (id) => en.players.find((p) => p.id === id)?.name || '';
  const t = (k, v) => translate('en', k, v);
  for (const g of en.games) for (const l of g.playLogs) {
    const text = renderPlayLog(g, l, { lang: 'en', t, nameOf, edition: '草野球' });
    assert.ok(!/[ぁ-んァ-ヶ一-龠]/.test(text), `${l.kind}: ${text}`);
  }
  for (const g of en.games) for (const l of g.playLogs) for (const x of renderMoveLines(g, l, t)) assert.ok(!/[ぁ-んァ-ヶ一-龠]/.test(x), x);
  // 相手の走者は、名前が分かっていれば名前で出る。日本語の文の形は変わらない
  const tj = (k, v) => translate('ja', k, v);
  const lines = ja.games[2].playLogs.flatMap((l) => renderMoveLines(ja.games[2], l, tj));
  assert.ok(lines.includes('二塁走者 岡本、得点') && lines.includes('三塁走者 佐藤、得点') && !lines.some((x) => /走者 [A-Z]、/.test(x)), lines.join('/'));
  // 日本語で記録した試合を英語で読んでも、交代の行まで英語になる(名前だけは記録のまま)
  const jaName = () => 'NAME';
  for (const l of ja.games[2].playLogs.filter((x) => x.kind === 'sub' || x.kind === 'pitcher')) {
    assert.ok(!/[ぁ-んァ-ヶ一-龠]/.test(renderPlayLog(ja.games[2], l, { lang: 'en', t, nameOf: jaName, edition: '草野球' })), l.text);
  }
});

test('登板: 投手の打順に代打を出しただけの人は、登板に数えない(記録は残したまま、読むときに外す)', () => {
  const g = ja.games[2]; // 7回裏に、投手の加藤の所で代打 吉田 → 代走 山田。そのままサヨナラ
  assert.equal(g.pitchingRecords.length, 4);
  assert.deepEqual(outingsOf(g).map((r) => r.playerId), ['demo-p8', 'demo-p9']);
  const pit = aggregatePitching([g]);
  assert.equal(pit['demo-p10']?.games || 0, 0);
  assert.equal(pit['demo-p9'].games, 1);
  // 試合経過にも「継投: 吉田」は出さない。代打・代走の行は出す
  const lines = shownLogs(g).map((l) => l.text);
  assert.ok(!lines.some((x) => /継投: (吉田|山田)/.test(x)), lines.join('/'));
  assert.ok(lines.includes('代打: 吉田 (9番 加藤に代わり)') && lines.includes('代走: 山田 (9番 吉田に代わり)'), lines.join('/'));
  assert.ok(lines.includes('継投: 加藤 (← 小林)') && lines.includes('相手の先発: 岡本') && lines.includes('相手投手交代: 松田'), lines.join('/'));
  // 代打のあとに次の投手が出ると、代わった相手は「代打の人」ではなく、投げていた人
  const next = structuredClone(g);
  next.playLogs.push({ id: 'n1', kind: 'pitcher', inning: 8, isTop: true, text: '投手交代', payload: { in: 'demo-p0', out: 'demo-p11' } }, { id: 'n2', kind: 'defense', inning: 8, isTop: true, payload: { pitcherId: 'demo-p0' } });
  next.pitchingRecords.push({ ...g.pitchingRecords[0], playerId: 'demo-p0', appearanceOrder: 5 });
  const who = (id) => en.players.find((x) => x.id === id).name;
  assert.equal(renderPlayLog(next, next.playLogs.at(-2), { lang: 'en', t: (k, v) => translate('en', k, v), nameOf: who }), translate('en', 'pt.relievedLog', { name: 'Cruz', prev: 'Aquino' }));
  // 作り直しても同じ
  const { records } = rebuildPitchingStats(structuredClone(g));
  assert.deepEqual(outingsOf({ ...g, pitchingRecords: records }).map((r) => r.playerId), ['demo-p8', 'demo-p9']);
  // その人がそのまま次の回のマウンドに立てば、1球も投げていなくても、いまの投手として出る
  const on = { ...g, status: 'ongoing', isTop: true, inning: 8, currentPitcherId: 'demo-p11' };
  assert.ok(outingsOf(on).some((r) => r.playerId === 'demo-p11'));
  // 先発しか記録していない試合(相手の打席を付けていない)では、先発は残る
  const only = { ...g, playLogs: g.playLogs.filter((l) => l.kind === 'pitcher').slice(0, 1), pitchingRecords: [{ ...g.pitchingRecords[3], playerId: 'demo-p8', appearanceOrder: 1 }] };
  assert.equal(outingsOf(only).length, 1);
});

test('出場選手: 代打・代走のまま終わった人に守備位置を付けない。守った人には付ける', () => {
  const note = (g, order, lang) => buildLineupRows(g, lang).find((r) => r.order === order).players.map((p) => `${p.notation}/${p.posCode || ''}`);
  assert.deepEqual(note(ja.games[2], 9), ['(投)/投', '投/投', '打/', '走/']); // 投手の所の代打・代走。サヨナラで終わったので投げていない
  assert.deepEqual(note(en.games[2], 9, 'en'), ['(P)/投', 'P/投', 'PH/', 'PR/']);
  assert.deepEqual(note(ja.games[1], 8), ['(捕)/捕', '打/']);
  // 5回表の代打。裏の守備に1球でもついたら「打左」、つく前に守備固めへ代わったら「打」
  const sub = (over, payload) => ({ kind: 'sub', inning: 5, isTop: true, ...over, payload: { order: 6, position: '左', ...payload } });
  const g = (logs, more) => ({
    isHome: false, status: 'finished', inning: 7, isTop: false, startingLineup: [{ order: 6, playerId: 'a', position: '左' }],
    lineup: [{ order: 6, playerId: 'b', position: '左' }], playLogs: [{ kind: 'atbat', inning: 5, isTop: true, payload: {} }, sub({}, { in: 'b', out: 'a', kind: 'ph' }), ...logs], ...more,
  });
  const guard = [sub({ isTop: false }, { in: 'c', out: 'b', kind: 'def' })];
  const faced = { kind: 'defense', inning: 5, isTop: false, payload: {} };
  assert.deepEqual(note(g([faced]), 6), ['(左)/左', '打左/左']);
  assert.deepEqual(note(g([]), 6), ['(左)/左', '打/']);
  assert.deepEqual(note(g(guard, { lineup: [{ order: 6, playerId: 'c', position: '左' }] }), 6), ['(左)/左', '打/', '左/左']);
  assert.deepEqual(note(g([faced, ...guard], { lineup: [{ order: 6, playerId: 'c', position: '左' }] }), 6), ['(左)/左', '打左/左', '左/左']);
  // 試合中は、守備の回に入った時点で付く。相手の打席を付けていない試合でも、回が進んでいれば付く
  assert.deepEqual(note(g([], { status: 'ongoing', inning: 5, isTop: true }), 6), ['(左)/左', '打/']);
  assert.deepEqual(note(g([], { status: 'ongoing', inning: 5, isTop: false }), 6), ['(左)/左', '打左/左']);
  assert.deepEqual(note(g([{ kind: 'atbat', inning: 6, isTop: true, payload: {} }]), 6), ['(左)/左', '打左/左']);
  // 表裏の残っていない古い記録は、いままでどおり
  assert.deepEqual(note({ ...g([]), playLogs: [{ kind: 'sub', inning: 5, payload: { order: 6, in: 'b', out: 'a', kind: 'ph', position: '左' } }] }, 6), ['(左)/左', '打左/左']);
});

test('試合経過: 盗塁・暴投に、誰がどこへ動いたかが出る(保存してある文は変えない)', () => {
  const T = { ja: (k, v) => translate('ja', k, v), en: (k, v) => translate('en', k, v) };
  const g = { oppNames: { B: '清水' } };
  const nameOf = (id) => ({ p1: '山田' })[id] || '';
  const line = (log, lang = 'ja') => renderPlayLog(g, log, { lang, t: T[lang], nameOf });
  const ev = (kind, text, payload) => ({ kind, text, payload });
  const sb = ev('sb', '盗塁', { moves: [{ from: 1, to: 2 }], playerId: 'p1' });
  assert.deepEqual([line(sb), line(sb, 'en')], ['山田 盗塁（二塁）', '山田 steals 2nd']);
  assert.equal(line(ev('sb', '盗塁(重盗)', { moves: [{ from: 3, to: 4 }], letter: 'B' })), '清水 重盗（本塁）');
  assert.equal(line(ev('sb', '盗塁', { moves: [{ from: 1, to: 2 }], letter: 'C' })), 'C 盗塁（二塁）');
  assert.equal(line(ev('runner', '盗塁死', { moves: [{ from: 1, to: 'out' }], playerId: 'p1' })), '山田 盗塁死');
  assert.equal(line(ev('runner', '暴投', { moves: [{ from: 2, to: 3 }], playerId: 'p1' })), '暴投（山田 三塁へ）');
  assert.equal(line(ev('runner', '捕逸', { moves: [{ from: 3, to: 4 }], playerId: 'p1' }), 'en'), 'Passed ball (山田 scores)');
  assert.equal(line(ev('runner', '盗塁死の間に生還', { moves: [{ from: 3, to: 4 }], playerId: 'p1' })), '山田 盗塁死の間に生還');
  // 何人も動いた・誰か分からない・牽制だけ、は短い文のまま
  assert.equal(line(ev('runner', '暴投', { moves: [{ from: 1, to: 2 }, { from: 2, to: 3 }], playerId: 'p1' })), '暴投');
  assert.equal(line(ev('sb', '盗塁', { moves: [{ from: 1, to: 2 }] })), '盗塁');
  assert.equal(line(ev('runner', '牽制', { moves: [] })), '牽制');
  assert.equal(sb.text, '盗塁');
});

test('集計: デモは本物の試合と混ぜない。本物が1つも無いときだけ、デモを材料にする', () => {
  const real = { id: 'r1' };
  assert.deepEqual(countedGames([ja.games[0], real, null]), [real]);
  assert.deepEqual(countedGames(ja.games), ja.games);
  assert.ok(isDemo(ja.games[0]) && !isDemo(real) && !isDemo(null));
  // 「二死からの得点」が両チームとも0ではない(見本として不自然にならない)
  const rows = teamPower(ja.games, buildRunExpectancy(ja.games, '草野球').re).filter((r) => r.pair === 'twoout');
  assert.ok(rows.length === 2 && rows.every((r) => r.value > 0 && r.value < 1), JSON.stringify(rows));
});

test('集計用データ: デモの試合から作った記録でも名前が漏れない', () => {
  const { players, games } = ja;
  for (const dg of games) {
    const out = extractGameDataset({ ...dg, id: 'x-' + dg.id, origin: 'live' });
    assert.ok(out && out.plays.length > 0);
    const json = JSON.stringify(out);
    for (const p of players) assert.ok(!json.includes(p.name) && !json.includes(p.id), p.name);
    assert.ok(!json.includes(dg.opponent));
    for (const n of Object.values(dg.oppNames)) assert.ok(!json.includes(n), n);
  }
});

test('デモを片づける: 試しの試合に出ている選手だけは残し、その試合の名前が分からなくならない', () => {
  const loaded = reducer(base(), { type: 'LOAD_DEMO' });
  const clean = reducer(loaded, { type: 'CLEAR_DEMO' });
  assert.deepEqual([clean.players.length, Object.keys(clean.games).length], [0, 0], '試しの試合が無ければ、全部消える');
  let s = reducer(loaded, { type: 'CREATE_GAME', payload: { opponent: 'ためし', isHome: true, date: '2026-12-24' } });
  const gameId = s.currentGameId;
  const nine = s.players.slice(0, 9).map((p) => p.id);
  s = reducer(s, { type: 'SET_LINEUP', gameId, lineup: nine.map((playerId, i) => ({ order: i + 1, playerId, position: '投捕一二三遊左中右'[i] })) });
  s = reducer(s, { type: 'CLEAR_DEMO' });
  assert.deepEqual(Object.keys(s.games), [gameId]);
  assert.equal(s.currentGameId, gameId);
  const names = new Map(s.players.map((p) => [p.id, p.name]));
  assert.ok(s.games[gameId].lineup.every((l) => names.get(l.playerId)), '打順の全員に名前がある');
  assert.ok(s.players.length >= 9 && s.players.every((p) => JSON.stringify(s.games).includes(`"${p.id}"`)), '出ていない人は残さない');
});
