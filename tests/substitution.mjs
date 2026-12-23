// 選手交代のテスト(交代ボードの規則 / 途中で抜けた打順 / 確定と取り消し)
// 画面を使わず、実際の reducer をそのまま動かす。実行: npm run test:unit
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadStore } from './helpers/store.mjs';
import { translate } from '../src/lib/i18n.js';
import {
  draftFrom, pair, revert, setKind, leave, comeBack, pitcherBats, dhRuleOf, arrange, swapFit, checksOf, changesOf, actionOf,
  sayLines, slotOf, activeOf, missingOf, canAdd, pitcherOf, hasDH, targetOf,
} from '../src/lib/subBoard.js';
import { settleIndex, nextIndex, nextOrder, slotBefore, vacancyTracker, fieldersAvailable, activeSlots } from '../src/lib/battingOrder.js';
import { expectedBatterIndex, findOrderBreaks, batterDrift } from '../src/lib/battersRebuild.js';
import { alignmentByInning, findPositionIssues } from '../src/lib/lineupBox.js';
import { gameUntouched } from '../src/lib/model.js';

const { reducer, initialState, currentBatter, currentOppBatter } = await loadStore();
const t = (k, v) => translate('ja', k, v);
const POS = ['中', '二', '一', '三', '遊', '左', '右', '捕', '投'];
// 選手: a〜i がスタメン(1〜9番)、x y z w v は控え
const PEOPLE = {
  a: ['青木', '中'], b: ['井上', '二'], c: ['上田', '一'], d: ['江口', '三'], e: ['大野', '遊'], f: ['加藤', '左'], g: ['木村', '右'], h: ['工藤', '捕'], i: ['藤田', '投'],
  x: ['深町', '投'], y: ['山田', '左'], z: ['佐々木', '一'], w: ['長谷川', '中'], v: ['守備職人', '二'],
};
const nameOf = (id) => PEOPLE[id]?.[0] || id;
const playerOf = (id) => (PEOPLE[id] ? { id, name: PEOPLE[id][0], position: PEOPLE[id][1], subPositions: id === 'f' ? ['中'] : id === 'a' ? ['左'] : [] } : null);

const run = (s, ...actions) => actions.reduce((st, a) => reducer(st, { gameId: st.currentGameId, ...a }), s);
const G = (s) => s.games[s.currentGameId];
const at = (s, order) => G(s).lineup.find((l) => l.order === order);
const start = ({ size = 9, dh = false, home = false } = {}) => {
  let s = initialState;
  for (const id of Object.keys(PEOPLE)) s = reducer(s, { type: 'ADD_PLAYER', id, name: PEOPLE[id][0] });
  s = reducer(s, { type: 'CREATE_GAME', payload: { opponent: '相手', isHome: home, date: '2026-12-23' } });
  const ids = Object.keys(PEOPLE).slice(0, size);
  const lineup = ids.map((id, k) => ({ order: k + 1, playerId: id, position: dh && k === 8 ? 'DH' : POS[k] }));
  if (dh) lineup[8].playerId = 'z';
  if (size === 8) lineup[7].position = '投'; // 8人なら8番の工藤が投げ、捕手が空く
  s = run(s, { type: 'SET_LINEUP', lineup }, { type: 'SET_PITCHER', playerId: size === 8 ? 'h' : 'i' }, { type: 'OPP_SET_PITCHER', letter: 'J' });
  return s;
};
const walk = { type: 'CONFIRM_PLAY', payload: { result: 'bb', moves: [], batterTo: 1 } };
const out = { type: 'CONFIRM_PLAY', payload: { result: 'so', moves: [], batterTo: 'out' } };
// 交代ボードで組んだ下書きを、画面と同じ形で確定する
const commit = (s, d) => run(s, { type: 'LINEUP_CHANGES', ...actionOf(d), say: sayLines(d, { t, nameOf }) });
const ok = (r) => { assert.ok(r.draft, `入れ替わるはず: ${JSON.stringify(r)}`); return r.draft; };

// ------------------------------------------------------------ 打順の送り
test('打順の送り: 抜けた打順をとばす・全部つながる', () => {
  const L = [{ order: 1 }, { order: 2, vacant: {} }, { order: 3 }, { order: 4, vacant: {} }];
  assert.equal(settleIndex(L, 1), 2);
  assert.equal(nextIndex(L, 0), 2);
  assert.equal(nextIndex(L, 2), 0);
  assert.equal(settleIndex(L, 7), 0);
  assert.equal(settleIndex([{ vacant: {} }], 0), 0);
  assert.equal(nextOrder(9, 9), 1);
  assert.equal(nextOrder(1, 4, new Set([2, 3])), 4);
  assert.equal(slotBefore(L, 0, 1).order, 3, 'タイブレークの走者も、抜けた打順は数えない');
  assert.equal(slotBefore(L, 0, 2).order, 1);
  assert.equal(activeSlots(L).length, 2);
  assert.equal(fieldersAvailable(L), 2);
});

// ------------------------------------------------------------ 交代ボードの規則
test('交代ボード: 打順の人と控え → 交代(守備位置は引き継ぐ)。押す順は問わない', () => {
  const d = draftFrom(G(start()));
  for (const [p, q] of [[{ slot: 2 }, { bench: 'v' }], [{ bench: 'v' }, { slot: 2 }], [{ pos: '二' }, { bench: 'v' }]]) {
    const n = ok(pair(d, p, q));
    assert.deepEqual([slotOf(n, 2).playerId, slotOf(n, 2).position], ['v', '二']);
    assert.deepEqual(changesOf(n).map((c) => c.type), ['sub']);
  }
  assert.equal(slotOf(d, 2).playerId, 'b', '元の下書きは変えない');
});
test('交代ボード: 打順の2人 → 守備位置だけが入れ替わり、打順は変わらない', () => {
  const n = ok(pair(draftFrom(G(start())), { slot: 1 }, { slot: 6 }));
  assert.deepEqual([slotOf(n, 1).playerId, slotOf(n, 1).position, slotOf(n, 6).playerId, slotOf(n, 6).position], ['a', '左', 'f', '中']);
  assert.deepEqual(actionOf(n).positions, { 1: '左', 6: '中' });
  assert.equal(pair(n, { bench: 'x' }, { bench: 'y' }).why, 'bench');
  assert.equal(pair(n, { slot: 1 }, { slot: 1 }).why, 'same');
});
test('交代ボード: 前の投手を野手に回すと、前の投手の打順はそのまま(公認野球規則5.10)', () => {
  let d = draftFrom(G(start()));
  d = ok(pair(d, { pos: '投' }, { bench: 'x' }));
  const r = pair(d, { bench: 'i' }, { slot: 6 });
  assert.equal(r.kept, 9);
  assert.deepEqual([slotOf(r.draft, 9).playerId, slotOf(r.draft, 9).position], ['i', '左']);
  assert.deepEqual([slotOf(r.draft, 6).playerId, slotOf(r.draft, 6).position], ['x', '投']);
  assert.deepEqual(sayLines(r.draft, { t, nameOf }), ['6番 レフト 加藤 に代わりまして、深町。ピッチャーに入ります。', 'ピッチャーの 藤田 がレフトに入ります。']);
});
test('交代ボード: その打順だけ元に戻す・種類を変える', () => {
  let d = ok(pair(draftFrom(G(start())), { slot: 2 }, { bench: 'v' }, { kindFor: () => 'ph' }));
  assert.equal(slotOf(d, 2).kind, 'ph');
  assert.equal(slotOf(setKind(d, 2, 'def'), 2).kind, 'def');
  d = revert(d, 2);
  assert.equal(changesOf(d).length, 0);
  const moved = ok(pair(draftFrom(G(start())), { slot: 1 }, { slot: 6 }));
  assert.equal(changesOf(revert(moved, 1)).length, 0, '入れ替えた相手も元に戻る');
});
test('交代ボード: DH制。投手交代・DH解除・DHの選手が守りにつく', () => {
  const d = draftFrom(G(start({ dh: true })));
  assert.equal(d.mound, 'i');
  assert.equal(hasDH(d), true);
  assert.deepEqual(targetOf(d, { pos: '投' }), { mound: true });
  // 打順の外の投手と控え → 投手交代
  const p = ok(pair(d, { pos: '投' }, { bench: 'x' }));
  assert.equal(pitcherOf(p), 'x');
  assert.deepEqual(sayLines(p, { t, nameOf }), ['ピッチャー 藤田 に代わりまして、深町。']);
  // 新しい投手がレフトの打順に入る。DHの選手がレフトへ
  const e = pitcherBats(p, 6).draft;
  assert.equal(hasDH(e), false);
  assert.deepEqual([slotOf(e, 6).playerId, slotOf(e, 6).position, slotOf(e, 9).playerId, slotOf(e, 9).position], ['x', '投', 'z', '左']);
  assert.deepEqual(sayLines(e, { t, nameOf }), [
    '6番 レフト 加藤 に代わりまして、深町。ピッチャーに入ります。', '指名打者の 佐々木 がレフトに入ります。',
    '指名打者はなくなり、以後はピッチャーも打ちます。', '藤田 は退きます。',
  ]);
  // 打順の選手がそのまま投げる(DHの選手がその位置へ) / DHの選手自身が投げる
  const f = ok(pair(d, { pos: '投' }, { slot: 5 }));
  assert.deepEqual([slotOf(f, 5).position, slotOf(f, 9).position, pitcherOf(f)], ['投', '遊', 'e']);
  const z = ok(pair(d, { mound: true }, { slot: 9 }));
  assert.deepEqual([slotOf(z, 9).position, pitcherOf(z), hasDH(z)], ['投', 'z', false]);
});
test('交代ボード: DHのまま続けられない形を知らせる(公認野球規則5.11)', () => {
  const d = draftFrom(G(start({ dh: true })));
  assert.equal(dhRuleOf(d), null);
  const moved = ok(pair(d, { slot: 9 }, { slot: 3 })); // DHの佐々木が一塁へ、上田がDHへ
  assert.equal(dhRuleOf(moved), 3);
  assert.equal(slotOf(pitcherBats(moved, 3).draft, 3).playerId, 'i');
  assert.equal(dhRuleOf(ok(pair(d, { pos: '投' }, { bench: 'x' }))), null, 'ふつうの継投では出さない');
});
test('交代ボード: 代わりなしで抜ける・戻る・控えが空いた打順に入る', () => {
  const d = leave(draftFrom(G(start())), 7);
  assert.equal(slotOf(d, 7).gone, true);
  assert.deepEqual(missingOf(d), ['右']);
  assert.deepEqual(checksOf(d), { open: ['右'], short: 1, needFill: false, dup: [] }, '8人なら1つ空くのは正常');
  assert.deepEqual(actionOf(d).leaves, [7]);
  assert.equal(slotOf(comeBack(d, 7), 7).position, '右');
  const filled = ok(pair(d, { slot: 7 }, { bench: 'y' }));
  assert.deepEqual([slotOf(filled, 7).playerId, slotOf(filled, 7).position, slotOf(filled, 7).gone], ['y', '右', false]);
  assert.equal(pair(d, { slot: 7 }, { slot: 1 }).why, 'gone');
  assert.equal(checksOf(leave(draftFrom(G(start())), 9)).needFill, true, '投手だけは空けたままにできない');
});
test('交代ボード: 9人目・10人目が打順のうしろに加わる', () => {
  const d8 = draftFrom(G(start({ size: 8 })));
  assert.equal(canAdd(d8), true);
  const n = ok(pair(d8, { bench: 'y' }, { add: true }));
  assert.deepEqual([slotOf(n, 9).playerId, slotOf(n, 9).position], ['y', '捕'], '空いている守備位置に就く');
  assert.deepEqual(actionOf(n).adds, [{ order: 9, playerId: 'y', position: '捕' }]);
  const d9 = draftFrom(G(start()));
  assert.equal(slotOf(ok(pair(d9, { bench: 'y' }, { add: true })), 10).position, '打', '10人目は守らずに打つ');
  assert.equal(canAdd(draftFrom(G(start({ dh: true })))), false, 'DHを使う試合は9人まで');
});
test('交代ボード: 空いた位置と控えは、だれの打順に入るかを聞く', () => {
  const d = draftFrom(G(start()));
  slotOf(d, 6).position = '控';
  assert.equal(pair(d, { pos: '左' }, { bench: 'y' }).why, 'needSlot');
  assert.equal(slotOf(ok(pair(d, { pos: '左' }, { slot: 6 })), 6).position, '左');
});
test('交代ボード: ◎○の印は、入れ替わる2人とも守れるときだけ', () => {
  assert.equal(swapFit(playerOf('a'), '左', playerOf('f'), '中'), 'sub');
  assert.equal(swapFit(playerOf('a'), '一', playerOf('c'), '中'), 'off');
  assert.equal(swapFit(playerOf('z'), '一', playerOf('c'), 'DH'), 'main');
  assert.equal(swapFit({ id: 'q' }, '一', playerOf('c'), 'DH'), null);
});
test('守備をおまかせで組む: 入った人が守れる所へ寄せ、投手は動かさない', () => {
  let d = draftFrom(G(start()));
  d = ok(pair(d, { slot: 2 }, { bench: 'z' })); // 一塁の佐々木が二塁の上田…ではなく井上の打順に入った
  d = ok(pair(d, { slot: 3 }, { bench: 'v' })); // 二塁の守備職人が一塁に入った
  const r = arrange(d, playerOf);
  assert.deepEqual([slotOf(r.draft, 2).position, slotOf(r.draft, 3).position], ['一', '二']);
  assert.equal(slotOf(r.draft, 9).position, '投');
  assert.equal(arrange(draftFrom(G(start())), playerOf), null, '直す所が無ければ出さない');
});

// ------------------------------------------------------------ 確定・取り消し
test('確定: 代打。打順・退いた選手・読み上げ文が残り、1回の取り消しで全部戻る', () => {
  const s0 = run(start(), walk);
  const d = ok(pair(draftFrom(G(s0)), { slot: 2 }, { bench: 'v' }, { kindFor: () => 'ph' }));
  const s = commit(s0, d);
  assert.equal(currentBatter(G(s)).playerId, 'v');
  assert.deepEqual(G(s).retiredPlayerIds, ['b']);
  assert.deepEqual(s.lastSub.lines, ['2番 井上 に代わりまして、バッター 守備職人。']);
  assert.equal(s.lastSub.by, 'LINEUP_CHANGES');
  assert.equal(G(s).playLogs.at(-1).payload.kind, 'ph');
  const u = run(s, { type: 'UNDO' });
  assert.equal(currentBatter(G(u)).playerId, 'b');
  assert.deepEqual(G(u).retiredPlayerIds, []);
  assert.equal(u.lastSub, null);
});
test('確定: 塁上の人が退いたら、入った人が走者になる(種類の選び方に依らない)', () => {
  const s0 = run(start(), walk);
  assert.equal(G(s0).runners[1].playerId, 'a');
  for (const kind of ['pr', 'def']) {
    const s = commit(s0, ok(pair(draftFrom(G(s0)), { slot: 1 }, { bench: 'w' }, { kindFor: () => kind })));
    assert.equal(G(s).runners[1].playerId, 'w', kind);
  }
});
test('確定: 投手交代と守備の入れ替えを1回で。球数は新しい投手に付く', () => {
  let s = run(start(), { type: 'FORCE_CHANGE_HALF' });
  let d = ok(pair(draftFrom(G(s)), { pos: '投' }, { bench: 'x' }));
  d = ok(pair(d, { bench: 'i' }, { slot: 6 }));
  s = commit(s, d);
  assert.equal(G(s).currentPitcherId, 'x');
  assert.deepEqual([at(s, 9).playerId, at(s, 9).position, at(s, 6).playerId, at(s, 6).position], ['i', '左', 'x', '投']);
  assert.deepEqual(G(s).retiredPlayerIds, ['f']);
  s = run(s, { type: 'ADD_PITCH', pitchType: 'ball' });
  assert.equal(G(s).pitchingRecords.find((r) => r.playerId === 'x').pitches >= 0, true);
  assert.deepEqual(findPositionIssues(G(s)).duplicates, []);
});
test('途中で抜けた: 以後その打順をとばし、戻れば続きから打つ', () => {
  let s = run(start(), out); // 1番が打って、次は2番
  s = commit(s, leave(draftFrom(G(s)), 2));
  assert.equal(currentBatter(G(s)).order, 3, '打席にいた2番が抜けたら3番');
  assert.deepEqual(G(s).retiredPlayerIds, ['b']);
  assert.match(G(s).playLogs.at(-1).text, /2番/);
  assert.equal(expectedBatterIndex(G(s)), 2, '記録から数えても、次は3番');
  s = run(s, out);
  assert.equal(currentBatter(G(s)).order, 4);
  assert.equal(findOrderBreaks(G(s)), 0, '1番→3番は打順の抜けと数えない');
  assert.equal(batterDrift(G(s), true), null);
  s = run(s, { type: 'LEAVE_SLOT', order: 2, back: true });
  assert.equal(at(s, 2).position, '二');
  assert.deepEqual(G(s).retiredPlayerIds, []);
  assert.equal(currentBatter(G(s)).order, 4);
});
test('途中で抜けた: 投手が抜けたら「投手未定」になり、別の投手が投げられる', () => {
  let s = run(start(), out);
  s = commit(s, leave(draftFrom(G(s)), 9));
  assert.equal(G(s).currentPitcherId, null);
  const d = ok(pair(draftFrom(G(s)), { pos: '投' }, { slot: 6 }));
  s = commit(s, d);
  assert.equal(G(s).currentPitcherId, 'f');
  assert.equal(activeOf(draftFrom(G(s))).length, 8);
});
test('途中で抜けた: 控えが入ると打順に戻る。抜けた記録を消すと、とばすのもやめる', () => {
  let s = run(start(), out);
  s = commit(s, leave(draftFrom(G(s)), 7));
  const left = G(s).playLogs.find((l) => l.kind === 'leave');
  const filled = commit(s, ok(pair(draftFrom(G(s)), { slot: 7 }, { bench: 'y' })));
  assert.equal(at(filled, 7).vacant, undefined);
  assert.deepEqual([at(filled, 7).playerId, at(filled, 7).position], ['y', '右']);
  const back = run(s, { type: 'DELETE_PLAY_LOG', logId: left.id });
  assert.equal(at(back, 7).vacant, undefined);
  assert.equal(at(back, 7).position, '右');
  assert.deepEqual(G(back).retiredPlayerIds, []);
});
test('回ごとの守備: 抜けた人を「守っている」と数えない', () => {
  let s = run(start(), out);
  s = commit(s, leave(draftFrom(G(s)), 7));
  const last = [...alignmentByInning(G(s)).values()].at(-1);
  assert.equal(last.some((x) => x.playerId === 'g'), false);
});
test('遅れて来た人: 8人で始めて9番に加わる。取り消すと8人に戻る', () => {
  let s = run(start({ size: 8 }), out);
  const d = ok(pair(draftFrom(G(s)), { bench: 'y' }, { add: true }));
  const n = commit(s, d);
  assert.equal(G(n).lineup.length, 9);
  assert.equal(at(n, 9).playerId, 'y');
  assert.equal(G(n).startingLineup.length, 8, 'スタメンは8人のまま');
  assert.equal(vacancyTracker(G(n)).vacant.has(9), true, '加わる前の打席では、9番は居ないものとして数える');
  assert.equal(G(run(n, { type: 'UNDO' })).lineup.length, 8);
});
test('試合前の入れ替えは「スタメンの直し」。外した人も、その試合に出られる', () => {
  const s0 = start();
  assert.equal(gameUntouched(G(s0)), true);
  const s = commit(s0, ok(pair(draftFrom(G(s0)), { slot: 2 }, { bench: 'v' })));
  assert.equal(G(s).startingLineup[1].playerId, 'v');
  assert.deepEqual(G(s).retiredPlayerIds, []);
  assert.equal(G(s).playLogs.some((l) => l.kind === 'sub'), false);
  const p = commit(s, ok(pair(draftFrom(G(s)), { slot: 9 }, { bench: 'x' })));
  assert.equal(G(p).currentPitcherId, 'x');
  assert.deepEqual(G(p).pitchingRecords.map((r) => r.playerId), ['x'], '投げていない人の登板は残らない');
  const fewer = commit(p, leave(draftFrom(G(p)), 4));
  assert.deepEqual(G(fewer).lineup.map((l) => l.order), [1, 2, 3, 4, 5, 6, 7, 8], '試合前に外したら打順を詰める');
});
test('まちがった形は受け付けない(同じ人が2つの打順・同じ守備位置に2人)', () => {
  const s = run(start(), out);
  assert.equal(run(s, { type: 'LINEUP_CHANGES', subs: [{ order: 2, playerId: 'a' }] }), s);
  assert.equal(run(s, { type: 'LINEUP_CHANGES', positions: { 1: '二' } }), s);
  assert.equal(run(s, { type: 'LINEUP_CHANGES', subs: [], leaves: [1, 2, 3, 4, 5, 6, 7, 8, 9] }), s, '全員が抜けることはできない');
});

// ------------------------------------------------------------ 相手チーム
test('相手の交代: 新しい選手は名前なしでも1回で。名前も一緒に入る', () => {
  let s = run(start(), { type: 'FORCE_CHANGE_HALF' });
  s = run(s, { type: 'OPP_SUBSTITUTE', order: 1, letter: 'K', name: '田中', say: ['相手 1番 A に代わって 田中（代打）'] });
  assert.equal(currentOppBatter(G(s)).letter, 'K');
  assert.equal(G(s).oppNames.K, '田中');
  assert.equal(s.lastSub.by, 'OPP_SUBSTITUTE');
  assert.equal(s.lastSub.full, undefined, '相手の交代は、球審に見せるものではない');
  s = run(s, { type: 'UNDO' });
  assert.equal(currentOppBatter(G(s)).letter, 'A');
});
test('相手の打順: 途中で抜けた打順をとばす・人数を変える', () => {
  let s = run(start(), { type: 'FORCE_CHANGE_HALF' });
  s = run(s, { type: 'LEAVE_SLOT', order: 1, mine: false });
  assert.equal(currentOppBatter(G(s)).order, 2);
  s = run(s, { type: 'LEAVE_SLOT', order: 1, mine: false, back: true });
  assert.equal(G(s).oppLineup[0].vacant, undefined);
  s = run(s, { type: 'OPP_ORDER_SIZE', delta: 1 });
  assert.equal(G(s).oppLineup.length, 10);
  assert.equal(new Set(G(s).oppLineup.map((l) => l.letter)).size, 10, '記号は重ならない');
  assert.notEqual(G(s).oppLineup[9].letter, 'J', '投手に使っている記号は使わない');
  s = run(s, { type: 'OPP_ORDER_SIZE', delta: -1 });
  assert.equal(G(s).oppLineup.length, 9);
});

test('全員打ち: 卒業・退部した人を、打順の後ろに足さない', () => {
  const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
  let s = { ...initialState, players: ids.map((id, i) => ({ id, name: id, archivedAt: i >= 10 ? 1700000000000 : null })) };
  s = reducer(s, { type: 'CREATE_GAME', payload: { opponent: 'X', isHome: false, attendees: null } });
  const gid = s.currentGameId;
  s = reducer(s, { type: 'SET_LINEUP', gameId: gid, lineup: ids.slice(0, 9).map((playerId, i) => ({ order: i + 1, playerId, position: '投捕一二三遊左中右'[i] })) });
  s = reducer(s, { type: 'SET_LIVE_RULES', gameId: gid, fromInning: 1, patch: { allBat: { size: 12 } } });
  assert.deepEqual(s.games[gid].lineup.map((l) => l.playerId), ids.slice(0, 10), '来られるのは10人。11人目と12人目は退部している');
});
