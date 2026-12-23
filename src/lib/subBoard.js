// ============================================================
// 交代ボードの中身(画面に依らない部分)
//
// 交代は「2人を順に押すと入れ替わる」だけで表す。覚える操作は1つ。
//   打順の選手 + 控えの選手     … 交代(守備位置は引き継ぐ)
//   打順の選手 + 打順の選手     … 守備位置の入れ替え(打順は変わらない)
//   打順の外の投手 + 控えの選手 … 投手交代(DH制)
//   打順の外の投手 + 打順の選手 … DH解除(以後は投手も打つ)
//   空いている守備位置 + 選手   … そこに就く
// どの順に押しても同じ。入れ替えしか無いので「同じ守備位置に2人」
// 「同じ人が2つの打順に」という形は、そもそも作れない。
//
// 確定するまで試合のデータは変えない。できた形は actionOf() で LINEUP_CHANGES
// 1回にまとめる(取り消しも1回で全部戻る)。
// ============================================================
import { isVacant } from './battingOrder.js';
import { fitOf } from './posFit.js';

export const FIELD9 = ['投', '捕', '一', '二', '三', '遊', '左', '中', '右'];
const isField = (pos) => FIELD9.includes(pos);

// 試合のいまの形から、下書きを作る。
//   slots: 打順ごとの { order, playerId, position, gone(抜けて代わりがいない), wasAt(抜ける前の位置), kind }
//   mound: 打順の外の投手(DH制)。投手が打順の中にいれば空
//          DHが投手を兼ねているとき(大谷ルール)は、その選手が打順にも mound にも出る
export function draftFrom(game) {
  const slots = [...(game?.lineup || [])].sort((a, b) => a.order - b.order).map((l) => ({
    order: l.order, playerId: l.playerId, position: l.position || '', kind: null,
    gone: isVacant(l), wasAt: isVacant(l) ? l.vacant.position || '' : '',
  }));
  const cur = game?.currentPitcherId || '';
  const mine = slots.find((s) => s.playerId === cur);
  const inOrder = slots.some((s) => !s.gone && s.position === '投');
  const mound = inOrder || (mine && (mine.gone || mine.position !== 'DH')) ? '' : cur;
  return { slots, mound, base: { slots: slots.map((s) => ({ ...s })), mound, pitcherId: cur } };
}

const copy = (d) => ({ ...d, slots: d.slots.map((s) => ({ ...s })) });
export const slotOf = (d, order) => d.slots.find((s) => s.order === order) || null;
export const baseOf = (d, order) => d.base.slots.find((s) => s.order === order) || null;
export const activeOf = (d) => d.slots.filter((s) => !s.gone);
// その位置にいる打順の選手
export const holderOf = (d, pos) => d.slots.find((s) => !s.gone && s.position === pos) || null;
export const pitcherOf = (d) => holderOf(d, '投')?.playerId || d.mound || '';
export const hasDH = (d) => d.slots.some((s) => s.position === 'DH');

// 図の守備位置を押したときは、そこにいる人を押したのと同じにする。
// 戻り値: { slot } | { bench } | { mound:true } | { empty:位置 } | { add:true }(打順のうしろに加わる) | null
export function targetOf(d, sel) {
  if (!sel) return null;
  if (!sel.pos) return sel;
  const s = holderOf(d, sel.pos);
  if (s) return { slot: s.order };
  if (sel.pos === '投' && d.mound) return { mound: true };
  return { empty: sel.pos };
}
export const sameTarget = (a, b) => !!a && !!b && a.slot === b.slot && a.bench === b.bench
  && !!a.mound === !!b.mound && a.empty === b.empty && !!a.add === !!b.add;

// 守る人がいない位置
export const missingOf = (d) => FIELD9.filter((p) => !holderOf(d, p) && !(p === '投' && d.mound));

// 全員打ちの形か(9人より多く打つ・打つだけの人がいる)
export const allBat = (d) => d.slots.length > 9 || d.base.slots.some((s) => s.position === '打');
// 守備についていない人の位置。全員打ちでは打つので「打」、ふつうは「控」
const benchPos = (d) => (allBat(d) ? '打' : '控');

// 打順のうしろに1人加えられるか。9人に足りないとき(遅れて来た9人目)と、
// 全員打ちの試合(10人目から先)。DHを使う試合の打順は9人と決まっている
export const canAdd = (d) => d.slots.length < (hasDH(d) ? 9 : 20) && !d.slots.some((s) => s.gone);

// 抜けた打順に入る(戻る)人の守備位置: 抜ける前の位置 → 空いている位置 → 守らない
function openPosition(d, slot) {
  const missing = missingOf(d);
  if (slot.wasAt && (missing.includes(slot.wasAt) || slot.wasAt === 'DH')) return slot.wasAt;
  return missing[0] || benchPos(d);
}

function enter(d, slot, id, position, kindFor) {
  if (slot.gone) {
    const pos = position || openPosition(d, slot);
    slot.gone = false;
    slot.position = pos;
  } else if (position) slot.position = position;
  slot.playerId = id;
  slot.kind = id === baseOf(d, slot.order)?.playerId ? null : (slot.kind || kindFor(slot.order));
}

function append(d, id, position) {
  const order = Math.max(0, ...d.slots.map((s) => s.order)) + 1;
  const spare = d.slots.length >= 9 ? '打' : benchPos(d); // 10人目からは、守らずに打つ人
  d.slots.push({ order, playerId: id, position: position || missingOf(d)[0] || spare, kind: 'def', gone: false, wasAt: '', added: true });
  return order;
}

// 投手を兼ねていたDHが守備についたら、マウンドは空く(1人が2か所は守れない)
function settleMound(d) {
  if (d.mound && d.slots.some((s) => s.playerId === d.mound && (s.gone || s.position !== 'DH'))) d.mound = '';
  if (holderOf(d, '投')) d.mound = '';
  return d;
}

// 2人(または空いた位置)を入れ替えた下書きを返す。
// 戻り値: { draft, touched:[打順], kept:打順? } | { why }(入れ替わらない理由)
//   why: 'same' 同じものを押した / 'bench' どちらも控え / 'gone' 抜けた打順の選手 /
//        'idle' どちらも守備についていない / 'needSlot' だれの打順に入るかが決まらない
//   kept: 先に出ていた選手の打順を守るために、入る打順を直した(下の「打順は変えられない」)
export function pair(d0, x, y, { kindFor = () => 'def' } = {}) {
  const a = targetOf(d0, x);
  const b = targetOf(d0, y);
  if (!a || !b || sameTarget(a, b)) return { why: 'same' };
  const d = copy(d0);
  const pick = (k) => [a, b].find((t) => t[k] !== undefined && t[k] !== false);
  const slots = [a, b].filter((t) => t.slot !== undefined).map((t) => slotOf(d, t.slot));
  const bench = pick('bench')?.bench;
  const empty = pick('empty')?.empty;
  const mound = !!pick('mound');
  const add = !!pick('add');
  const done = (touched, more) => ({ draft: settleMound(d), touched, ...more });

  if (slots.length === 2) {
    const [s, r] = slots;
    if (s.gone || r.gone) return { why: 'gone' };
    if (s.position === r.position) return { why: 'idle' };
    [s.position, r.position] = [r.position, s.position];
    return done([s.order, r.order]);
  }
  if (slots.length === 1) {
    const s = slots[0];
    if (bench) {
      // 試合に出ていた選手の打順は変えられない(公認野球規則5.10)。
      // 例: 9番の投手に代えて新しい投手を入れたあと「前の投手をレフトへ」と押したら、
      //     前の投手は9番のままレフトに回り、新しい投手が、退くレフトの打順に入る
      const home = d.slots.find((h) => h !== s && !h.gone && baseOf(d, h.order)?.playerId === bench && h.playerId !== bench);
      if (home && !s.gone) {
        const newcomer = { playerId: home.playerId, position: home.position };
        home.playerId = bench;
        home.position = s.position;
        home.kind = null;
        s.playerId = newcomer.playerId;
        s.position = newcomer.position;
        s.kind = s.playerId === baseOf(d, s.order)?.playerId ? null : kindFor(s.order);
        return done([s.order, home.order], { kept: home.order });
      }
      enter(d, s, bench, null, kindFor);
      return done([s.order]);
    }
    if (s.gone || add) return { why: s.gone ? 'gone' : 'same' };
    if (empty) {
      const wasDH = s.position === 'DH';
      s.position = empty;
      // DHが守備につくとDHは無くなり、打順の外の投手は、抜けた選手の打順に入って打つ
      const gone = d.slots.find((v) => v.gone);
      if (wasDH && gone && d.mound && d.mound !== s.playerId) {
        enter(d, gone, d.mound, '投', () => 'def');
        return done([s.order, gone.order]);
      }
      return done([s.order]);
    }
    // 打順の外の投手と、打順の選手: DH解除。
    // 打順の選手が投手になり、DHの選手がその守備位置へ(DHの選手自身なら、そのまま投手になる)
    const dh = holderOf(d, 'DH');
    const from = s.position;
    s.position = '投';
    if (dh && dh !== s) dh.position = isField(from) ? from : benchPos(d);
    d.mound = '';
    return done([s.order, ...(dh && dh !== s ? [dh.order] : [])]);
  }
  if (bench && mound) { d.mound = bench; return done([]); }
  if (bench && add) return done([append(d, bench)]);
  if (bench && empty) {
    // 空いた位置に控えが入るには、打順の枠が要る。
    // 抜けた打順があればそこに、9人に足りなければ打順のうしろに入る
    const gone = d.slots.find((s) => s.gone);
    if (gone) { enter(d, gone, bench, empty, kindFor); return done([gone.order]); }
    if (empty === '投' && !d.slots.length) { d.mound = bench; return done([]); }
    if (canAdd(d) && d.slots.length < 9 && !hasDH(d)) return done([append(d, bench, empty)]);
    if (empty === '投') { d.mound = bench; return done([]); }
    return { why: 'needSlot' };
  }
  return { why: 'bench' };
}

// その打順だけ、いまの試合の形に戻す(人が代わっていれば元の人に、動いただけなら元の位置に)
export function revert(d0, order) {
  const s = slotOf(d0, order);
  const b = baseOf(d0, order);
  if (!s) return null;
  if (!b) return { ...copy(d0), slots: copy(d0).slots.filter((x) => x.order !== order) }; // 加えた打順
  if (b.gone) {
    if (s.gone) return null;
    const d = copy(d0);
    Object.assign(slotOf(d, order), b);
    return settleMound(d);
  }
  if (s.gone) return comeBack(d0, order);
  if (s.playerId !== b.playerId) return pair(d0, { slot: order }, { bench: b.playerId }).draft || null;
  if (s.position !== b.position && isField(b.position)) return pair(d0, { slot: order }, { pos: b.position }).draft || null;
  return null;
}
export function setKind(d0, order, kind) {
  const d = copy(d0);
  const s = slotOf(d, order);
  if (!s || s.kind == null) return null;
  s.kind = kind;
  return d;
}

// 代わりがいないまま抜ける(その打順は以後とばす)
export function leave(d0, order) {
  if (activeOf(d0).length <= 1) return null;
  const d = copy(d0);
  const s = slotOf(d, order);
  const b = baseOf(d, order);
  if (!s || s.gone || !b) return null;
  s.playerId = b.playerId; // 下書きで入れた人ではなく、いま出ている人が抜ける
  s.kind = null;
  s.wasAt = s.position;
  s.gone = true;
  // DHの枠だけは残す。消すと「DH解除」になり、投手が打順に入ったことになってしまう
  if (s.position !== 'DH') s.position = '控';
  return settleMound(d);
}
// 抜けた人が戻る
export function comeBack(d0, order) {
  const d = copy(d0);
  const s = slotOf(d, order);
  if (!s?.gone) return null;
  const pos = openPosition(d, s);
  s.gone = false;
  s.playerId = baseOf(d, order).playerId;
  s.kind = null;
  s.position = pos;
  return settleMound(d);
}

// DHのまま続けると、公認野球規則(5.11)では成り立たない形か。
//   ・DHの選手が守備についた → 退いた野手の打順に、投手が入る
//   ・打順の外の投手が守備についた → DHの打順に、投手が入る
// 草野球では認めることもあるので止めはせず、知らせて1回で直せるようにする。戻り値: 投手が入る打順 | null
export function dhRuleOf(d) {
  const dh = holderOf(d, 'DH');
  if (!dh || !d.mound || d.mound === dh.playerId) return null;
  const was = d.base.slots.find((s) => s.position === 'DH' && !s.gone);
  if (!was) return null;
  const playing = (id) => d.slots.some((s) => !s.gone && s.playerId === id && isField(s.position));
  if (playing(was.playerId)) return dh.order;
  if (d.base.mound && d.base.mound !== was.playerId && playing(d.base.mound)) return dh.order;
  return null;
}
// 打順の外の投手が、その打順に入って打つ(DH解除)。その打順の人は退く
export function pitcherBats(d0, order) {
  if (!d0.mound) return null;
  const d = copy(d0);
  const s = slotOf(d, order);
  if (!s || s.gone || d.slots.some((x) => x.playerId === d.mound)) return null;
  const from = s.position;
  const dh = holderOf(d, 'DH');
  s.playerId = d.mound;
  s.kind = s.playerId === baseOf(d, order)?.playerId ? null : 'def';
  s.position = '投';
  if (dh && dh !== s) dh.position = isField(from) ? from : benchPos(d);
  d.mound = '';
  return { draft: settleMound(d), touched: [s.order, ...(dh && dh !== s ? [dh.order] : [])] };
}

// いまの下書きで気をつけること
//   short: 人が足りずに空くのが正常な位置の数 / open: 空いている位置 /
//   needFill: 足りているのに空いている(守る人の決め忘れ)。投手だけは、何人でも空けられない /
//   dup: 2人いる位置(古い記録の食い違い)
export function checksOf(d) {
  const open = missingOf(d);
  const act = activeOf(d).filter((s) => s.position !== 'DH');
  const outside = d.mound && !act.some((s) => s.playerId === d.mound) ? 1 : 0;
  const short = Math.max(0, 9 - act.length - outside);
  const dup = FIELD9.concat('DH').filter((p) => d.slots.filter((s) => !s.gone && s.position === p).length > 1);
  return { open, short, needFill: open.length > short || open.includes('投'), dup };
}

// 変わったところ
export function changesOf(d) {
  const out = [];
  for (const s of d.slots) {
    const b = baseOf(d, s.order);
    if (!b) out.push({ type: 'join', order: s.order, in: s.playerId, to: s.position });
    else if (s.gone) {
      if (!b.gone) out.push({ type: 'leave', order: s.order, id: b.playerId, from: b.position });
    } else if (s.playerId !== b.playerId) {
      out.push({ type: b.gone ? 'fill' : 'sub', order: s.order, out: b.playerId, in: s.playerId, kind: s.kind || 'def', from: b.position, to: s.position });
    } else if (b.gone) out.push({ type: 'back', order: s.order, id: s.playerId, to: s.position });
    else if (s.position !== b.position) out.push({ type: 'move', order: s.order, id: s.playerId, from: b.position, to: s.position });
  }
  const p = pitcherOf(d);
  // 打順の中の交代・入れ替えで投手が代わるときは、上の行がそれを言っている
  if (p && p !== d.base.pitcherId && !out.some((c) => c.to === '投')) {
    out.push({ type: 'pitcher', out: d.base.pitcherId, in: p });
  }
  return out;
}
export const dhEnds = (d) => d.base.slots.some((s) => s.position === 'DH') && !hasDH(d);

// LINEUP_CHANGES に渡す形
export function actionOf(d) {
  const moved = d.slots.filter((s) => !s.gone && baseOf(d, s.order) && s.position !== baseOf(d, s.order).position);
  const list = changesOf(d);
  return {
    subs: list.filter((c) => c.type === 'sub' || c.type === 'fill').map((c) => ({ order: c.order, playerId: c.in, kind: c.kind })),
    adds: list.filter((c) => c.type === 'join').map((c) => ({ order: c.order, playerId: c.in, position: c.to })),
    positions: Object.fromEntries(moved.map((s) => [s.order, s.position || '控'])),
    leaves: list.filter((c) => c.type === 'leave').map((c) => c.order),
    returns: list.filter((c) => c.type === 'back').map((c) => c.order),
    pitcherId: d.mound || undefined,
  };
}

// ------------------------------------------------------------
// 守備をおまかせで組む
//
// 代打のあとなど「入った人が、その位置を守れない」ときに、登録してある
// 守備位置(本来・サブ)から、いちばん無理のない組み方を出す。
//   ・もともと守っていた人は、必要なときだけ動かす
//   ・投手は動かさない(だれが投げるかは作戦で、機械が決めることではない)。
//     ただしマウンドに残ったのが投手でない人のときだけ、投げられる人を探す
//   ・人が足りないときは、外野から空ける
// 良くならないときは null(ボタンも出さない)。
// ------------------------------------------------------------
const EMPTY_COST = { 投: 1000, 捕: 900, 一: 500, 遊: 480, 二: 470, 三: 460, 中: 300, 左: 200, 右: 150 };
const MOVE_COST = 10;

export function arrange(d0, playerOf) {
  const fitCost = (player, pos) => {
    const f = fitOf(player, pos);
    if (f === 'main') return 0;
    if (f === 'sub') return 8 + (player.subPositions || []).indexOf(pos);
    return f === null ? 14 : 60;
  };
  const stayedAt = (s) => {
    const b = baseOf(d0, s.order);
    return b && !b.gone && b.playerId === s.playerId && isField(b.position) ? b.position : null;
  };
  const fitsMound = (s) => ['main', 'sub'].includes(fitOf(playerOf(s.playerId), '投'));
  const pitcher = holderOf(d0, '投');
  const keepPitcher = !!d0.mound || (pitcher && (stayedAt(pitcher) === '投' || fitsMound(pitcher)));
  const people = d0.slots.filter((s) => !s.gone && s.position !== 'DH' && !(keepPitcher && s === pitcher));
  const spots = FIELD9.filter((p) => !(p === '投' && keepPitcher));
  if (!people.length) return null;

  const cost = (s, pos) => {
    const was = stayedAt(s);
    if (!pos) return was ? MOVE_COST : 0; // 守りから外れる
    if (pos === '投' && s !== pitcher && !fitsMound(s)) return Infinity;
    const c = fitCost(playerOf(s.playerId), pos);
    if (was === pos) return Math.min(c, 12); // もともとそこを守っていた人は、登録に無くても任せられる
    return c + (was ? MOVE_COST : 0) + (pos === s.position ? 0 : 1);
  };
  const emptyCost = (mask) => spots.reduce((n, p, i) => (mask & (1 << i) ? n : n + EMPTY_COST[p]), 0);

  // 人を1人ずつ「どこか1か所」か「守らない」に割り当てる(埋まった位置の組で覚える)
  const full = 1 << spots.length;
  let best = new Array(full).fill(Infinity);
  best[0] = 0;
  const trail = [];
  for (const s of people) {
    const next = new Array(full).fill(Infinity);
    const from = new Array(full).fill(null);
    for (let m = 0; m < full; m += 1) {
      if (best[m] === Infinity) continue;
      const put = (to, c, pos) => { if (c < next[to]) { next[to] = c; from[to] = [m, pos]; } };
      put(m, best[m] + cost(s, null), null);
      for (let i = 0; i < spots.length; i += 1) if (!(m & (1 << i))) put(m | (1 << i), best[m] + cost(s, spots[i]), spots[i]);
    }
    trail.push(from);
    best = next;
  }
  let end = -1;
  let low = Infinity;
  for (let m = 0; m < full; m += 1) {
    const c = best[m] + emptyCost(m);
    if (c < low) { low = c; end = m; }
  }
  let now = 0;
  let mask = 0;
  for (const s of people) {
    const i = spots.indexOf(s.position);
    now += cost(s, i >= 0 ? s.position : null);
    if (i >= 0) mask |= 1 << i;
  }
  now += emptyCost(mask);
  if (end < 0 || now - low < MOVE_COST) return null;

  const d = copy(d0);
  let m = end;
  const touched = [];
  for (let k = people.length - 1; k >= 0; k -= 1) {
    const [prev, pos] = trail[k][m];
    const s = slotOf(d, people[k].order);
    const to = pos || (isField(s.position) ? benchPos(d) : s.position);
    if (to !== s.position) { s.position = to; touched.push(s.order); }
    m = prev;
  }
  return touched.length ? { draft: settleMound(d), touched } : null;
}

// ------------------------------------------------------------
// 入れ替えたときの守備の合い方。片方だけ合っていても、もう片方が守れなければ勧めない。
// 戻り値: 'main'(どちらも本来の位置) | 'sub' | 'off' | null(登録が無くて分からない)
// at / to が守備でない役割(DH・控・打)なら、そちら側は問わない
// ------------------------------------------------------------
export function swapFit(a, aTo, b, bTo) {
  const one = (player, pos) => (isField(pos) ? fitOf(player, pos) : 'any');
  const f = [one(a, aTo), one(b, bTo)];
  if (f.includes(null) || f.every((x) => x === 'any')) return null;
  return f.includes('off') ? 'off' : f.includes('sub') ? 'sub' : 'main';
}

// ------------------------------------------------------------
// 変更を、口に出して読める文にする。
// 確定する前に読み返すため(思ったとおりになっているか)と、確定したあとに
// 球審・相手チームへ伝えるため。球場の放送と同じ言い方にそろえる
// ------------------------------------------------------------
export function sayLines(d, { t, nameOf, runners = {}, pre = false }) {
  const real = (p) => isField(p) || p === 'DH';
  const pos = (p) => t(`say.pos.${p}`);
  const who = (p, id) => (real(p) ? t('say.who', { pos: pos(p), name: nameOf(id) }) : nameOf(id));
  const goes = (p) => (real(p) ? t('say.goes', { to: pos(p) }) : '');
  const list = changesOf(d);
  const lines = [];
  for (const c of list) {
    if (c.type === 'sub') {
      const v = { order: c.order, out: nameOf(c.out), in: nameOf(c.in) };
      const base = [1, 2, 3].find((b) => runners[b]?.playerId === c.out);
      if (pre) lines.push(t('say.def', { ...v, out: who(c.from, c.out) }) + (c.from === c.to ? '' : goes(c.to)));
      else if (c.kind === 'ph') lines.push(t('say.ph', v));
      else if (c.kind === 'pr') lines.push(base ? t('say.pr', { ...v, base: t(`say.base${base}`) }) : t('say.prNoBase', v));
      else lines.push(t('say.def', { ...v, out: who(c.from, c.out) }) + (c.from === c.to ? '' : goes(c.to)));
      if (!pre && c.kind !== 'def' && c.from !== c.to && real(c.to)) lines.push(t('say.nextDef', { in: v.in, to: pos(c.to) }));
    } else if (c.type === 'fill') lines.push(t('say.fill', { order: c.order, in: nameOf(c.in) }) + goes(c.to));
    else if (c.type === 'join') lines.push(t('say.join', { order: c.order, in: nameOf(c.in) }) + goes(c.to));
  }
  const moved = list.filter((c) => c.type === 'move');
  const into = moved.filter((c) => real(c.to));
  if (into.length) {
    lines.push(t('say.moves', {
      list: into.map((c) => (real(c.from)
        ? t('say.move', { name: nameOf(c.id), from: pos(c.from), to: pos(c.to) })
        : t('say.moveIn', { name: nameOf(c.id), to: pos(c.to) }))).join(t('say.sep')),
    }));
  }
  for (const c of moved) if (!real(c.to)) lines.push(t('say.moveOut', { name: who(c.from, c.id) }));
  for (const c of list) {
    if (c.type === 'pitcher') lines.push(c.out && !pre ? t('say.pitcher', { out: nameOf(c.out), in: nameOf(c.in) }) : t('say.starter', { in: nameOf(c.in) }));
  }
  if (dhEnds(d)) lines.push(t('say.dhEnds'));
  for (const c of list) {
    if (c.type === 'leave') lines.push(t(pre ? 'say.preLeave' : 'say.leave', { order: c.order, name: nameOf(c.id), n: activeOf(d).length }));
    if (c.type === 'back') lines.push(t('say.back', { order: c.order, name: nameOf(c.id) }) + goes(c.to));
  }
  // どの文にも出てこないまま退く人(DH解除のときの前の投手など)。球審が知りたいのは「だれが出られなくなるか」
  if (!pre) {
    const named = new Set(list.flatMap((c) => [c.out, c.type === 'leave' ? c.id : null]));
    const now = new Set([...activeOf(d).map((s) => s.playerId), d.mound]);
    const off = [...d.base.slots.filter((s) => !s.gone).map((s) => s.playerId), d.base.mound].filter((id) => id && !now.has(id) && !named.has(id));
    if (off.length) lines.push(t('say.off', { list: off.map(nameOf).join(t('say.sep')) }));
  }
  return lines;
}

// 確定(LINEUP_CHANGES)に渡す、文まで添えた形。試合経過のログ・交代のあとの読み上げ・球審に見せる文。
//   nameOf: 選手の名前 / numberOf: 背番号(交代の届け出は背番号で行うため、球審に見せる文に入れる)
//   from:   いままでマウンドにいた投手(lib/pitchingRebuild.js の lastOnMound)
export function commitOf(d, { t, nameOf, numberOf = () => '', runners = {}, pre = false, from = d.base.pitcherId }) {
  const a = actionOf(d);
  const outOf = (order) => nameOf(baseOf(d, order).playerId);
  const next = nameOf(pitcherOf(d));
  return {
    ...a,
    subs: a.subs.map((x) => ({ ...x, label: t('order.sub.log', { kind: t(`order.sub.${x.kind}`), inName: nameOf(x.playerId), order: x.order, outName: outOf(x.order) }) })),
    adds: a.adds.map((x) => ({ ...x, label: t('sb.joinLog', { order: x.order, name: nameOf(x.playerId) }) })),
    leaveLabels: Object.fromEntries([
      ...a.leaves.map((o) => [o, t('sb.leaveLog', { order: o, name: outOf(o) })]),
      ...a.returns.map((o) => [o, t('sb.backLog', { order: o, name: outOf(o) })]),
    ]),
    pitcherLabel: from ? t('pt.relievedLog', { name: next, prev: nameOf(from) }) : t('pt.starterLog', { name: next }),
    say: sayLines(d, { t, nameOf, runners, pre }),
    sayFull: sayLines(d, { t, nameOf: (id) => { const no = numberOf(id); return no ? t('say.withNo', { name: nameOf(id), no }) : nameOf(id); }, runners, pre }),
  };
}
