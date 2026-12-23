import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore, useT, usePlayerName, isMyTeamBatting, currentBatter } from '../state/store.jsx';
import { positionLabel, attendeesOf, uid, nextProvisionalNames, gameUntouched } from '../lib/model.js';
import { isArchived, yearOfGame, scopedGames } from '../lib/year.js';
import { aggregateBatting } from '../lib/stats.js';
import { posGroup, fitOf, sortByFit, FIT_MARK } from '../lib/posFit.js';
import {
  draftFrom, targetOf, sameTarget, pair, revert, setKind, leave, comeBack, pitcherBats, dhRuleOf, arrange,
  slotOf, baseOf, holderOf, activeOf, missingOf, canAdd, hasDH, pitcherOf, checksOf, changesOf, actionOf, swapFit, sayLines, FIELD9,
} from '../lib/subBoard.js';

// ============================================================
// 交代ボード
//
// 代打・代走・守備の入れ替え・投手交代・DH解除・途中で抜けた、を1枚で済ませる。
// 覚える操作は「代えたい2人を順に押すと、名札が入れ替わる」だけ。
// 以前は5つの画面(代打/投手交代/守備交代/まとめて交代/DH解除)が別々の操作で、
// どこから入るか・何を選ぶかを毎回考える必要があった。
//
//   上: 電光掲示板(次に何を押すか) と 球場の図   下: 打順の名札 と ベンチの名札
//   人を押すと、代われる相手が ◎(本来の守備位置) ○(守れる) で光る。
//   置いたあとに合っていない所だけ △ が残る
//   決定の前に、変わったところを場内アナウンスの言い方で読み返せる
//
// 入れ替えの規則は lib/subBoard.js。確定は LINEUP_CHANGES 1回、取り消しも1回。
// ============================================================

// 図の中の位置(左から%・上から%)
const SPOT = {
  左: [17, 27], 中: [50, 13], 右: [83, 27], 遊: [32, 45], 二: [68, 45],
  三: [15, 67], 一: [85, 67], 投: [50, 62], 捕: [50, 89], DH: [85, 88],
};
const KINDS = ['ph', 'pr', 'def'];
const GROUP_RANK = { p: 0, c: 1, if: 2, of: 3, x: 4 };

const Field = React.memo(() => (
  <svg className="sb-ground" viewBox="0 0 100 50" preserveAspectRatio="none" aria-hidden>
    <rect width="100" height="50" className="sbg-out" />
    <path d="M50 49 L1 15 Q50 -13 99 15 Z" className="sbg-grass" />
    <path d="M50 49 L1 15 Q50 -13 99 15 Z" className="sbg-fence" />
    <path d="M50 48 L26 31 Q50 8 74 31 Z" className="sbg-dirt" />
    <path d="M50 44.5 L34 33 L50 21.5 L66 33 Z" className="sbg-infield" />
    <path d="M50 49 L1 15 M50 49 L99 15" className="sbg-line" />
    <ellipse cx="50" cy="32.5" rx="4" ry="2.6" className="sbg-dirt" />
    {[[34, 33], [50, 21.5], [66, 33], [50, 45]].map(([x, y]) => (
      <path key={x + y} d={`M${x} ${y - 1.3} l1.2 1.3 l-1.2 1.3 l-1.2 -1.3 Z`} className="sbg-base" />
    ))}
  </svg>
));

export default function SubBoard({ game, focus = null, fresh = [], soft = false, half = false, onClose, onSaved, onAlign }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const regName = usePlayerName();
  const batting = isMyTeamBatting(game);
  const pre = gameUntouched(game);
  const [people, setPeople] = useState({}); // 名簿にない人 { 仮ID: 名前 }
  const nameOf = (id) => (id in people ? (people[id] || t('sb.newOne')) : regName(id));
  const playerOf = (id) => state.players.find((p) => p.id === id);
  const pos1 = (p) => (p === 'DH' ? 'DH' : p ? positionLabel(p, lang) : '—');

  const [steps, setSteps] = useState(() => [draftFrom(game)]); // 1つ戻す、のための控え
  const d = steps[steps.length - 1];
  const [sel, setSel] = useState(() => {
    const s = targetOf(steps[0], focus);
    return s && soft ? { ...s, soft: true } : s;
  });
  const [msg, setMsg] = useState(null); // 掲示板に一時的に出す文(次に何か押すまで)
  const [flash, setFlash] = useState({ n: 0, orders: [] });
  const [wantPos, setWantPos] = useState(null); // 空いた位置に入る控えの、打順待ち
  const [showOthers, setShowOthers] = useState(false);
  const [newName, setNewName] = useState(null);

  const kindFor = (order) => {
    const b = baseOf(d, order);
    if (!b || pre || !batting) return 'def';
    if ([1, 2, 3].some((n) => game.runners?.[n]?.playerId === b.playerId)) return 'pr';
    return currentBatter(game)?.order === order ? 'ph' : 'def';
  };

  const push = (draft, touched = []) => {
    setSteps((v) => [...v, draft]);
    setFlash((f) => ({ n: f.n + 1, orders: touched }));
    setSel(null);
    setWantPos(null);
  };

  // 名札・守備位置・ベンチのどれを押しても、ここを通る
  const tap = (raw) => {
    const target = targetOf(d, raw);
    if (!target) return;
    setMsg(null);
    if (!sel || sel.soft) {
      // おまかせで選んであった打者は、打順のほかの人を押したら選び直しにする
      // (代走を出したいのに、打者と守備位置が入れ替わってしまわないように)
      if (sel?.soft && target.bench) { apply(sel, target); return; }
      if (sel && sameTarget(sel, target)) { setSel(null); return; }
      if (!sel && target.slot && slotOf(d, target.slot)?.gone) setMsg(t('sb.why.gone'));
      setSel(target.add ? null : target);
      return;
    }
    apply(sel, target);
  };
  const apply = (a, b) => {
    if (sameTarget(a, b)) { setSel(null); setWantPos(null); return; }
    let r = pair(d, a, b, { kindFor });
    if (r.draft && wantPos && b.slot) {
      // 空いた位置に入る控え: 選んだ打順の人と代わり、空いていた位置に就く
      const next = r.draft;
      const s = slotOf(next, b.slot);
      s.position = wantPos;
      r = { ...r, draft: next };
    }
    if (r.draft) {
      push(r.draft, r.touched);
      if (r.kept) setMsg(t('sb.g.kept', { name: nameOf(slotOf(r.draft, r.kept).playerId), order: r.kept }));
      return;
    }
    if (r.why === 'bench') { setSel(b); setWantPos(null); return; }
    if (r.why === 'needSlot') {
      const who = a.bench ? a : b;
      setSel(who);
      setWantPos((a.empty || b.empty));
      setMsg(t('sb.why.needSlot', { name: nameOf(who.bench) }));
      return;
    }
    if (r.why === 'gone') { setMsg(t('sb.why.gone')); setSel(slotOf(d, b.slot)?.gone ? b : a); return; }
    if (r.why === 'idle') { setMsg(t('sb.why.idle')); setSel(b); return; }
    setSel(null);
  };
  const back = () => {
    if (steps.length < 2) return;
    setSteps((v) => v.slice(0, -1));
    setSel(null); setMsg(null); setWantPos(null);
  };
  const act = (r) => { // 1人への操作(抜けた・戻す・DH解除…)
    if (!r) return;
    if (r.draft) push(r.draft, r.touched); else push(r, sel?.slot ? [sel.slot] : []);
    setMsg(null);
  };

  // ---- ベンチ ----
  const roster = state.players.filter((p) => !isArchived(p));
  const here = new Set(attendeesOf(game, roster).map((p) => p.id));
  const inUse = new Set([...d.slots.map((s) => s.playerId), d.mound].filter(Boolean));
  const baseIds = new Set([...d.base.slots.filter((s) => !s.gone).map((s) => s.playerId), d.base.mound].filter(Boolean));
  const outNow = [...baseIds].filter((id) => !inUse.has(id)); // この画面で退くことにした人
  const retired = new Set(game.retiredPlayerIds || []);
  // 並びは、この画面を開いたときに決めたら動かさない(押すたびに動くと、見ていた人を見失う)
  const seatOrder = useMemo(() => {
    const at = focus?.mound || focus?.pos === '投' ? '投' : focus?.slot ? slotOf(d, focus.slot)?.position : null;
    const byGroup = [...roster].map((p, i) => ({ p, i }))
      .sort((a, b) => GROUP_RANK[posGroup(a.p.position)] - GROUP_RANK[posGroup(b.p.position)] || a.i - b.i).map((x) => x.p);
    return (at && FIELD9.includes(at) ? sortByFit(byGroup, at) : byGroup).map((p) => p.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rank = (id) => { const i = seatOrder.indexOf(id); return i < 0 ? 999 : i; };
  const free = roster.filter((p) => !inUse.has(p.id) && !baseIds.has(p.id)).sort((a, b) => rank(a.id) - rank(b.id));
  const canPlay = (p) => game.allowReentry || !retired.has(p.id);
  const benchList = [
    ...outNow.map((id) => ({ id, out: true })),
    ...Object.keys(people).filter((id) => !inUse.has(id)).map((id) => ({ id })),
    ...free.filter((p) => here.has(p.id) && canPlay(p)).map((p) => ({ id: p.id, re: retired.has(p.id) })),
    ...free.filter((p) => retired.has(p.id) && !canPlay(p)).map((p) => ({ id: p.id, used: true })),
  ];
  const others = free.filter((p) => !here.has(p.id) && canPlay(p) && !retired.has(p.id));

  // 攻撃中は、代打を選ぶ手がかりに今季の打率を添える(10打数に満たなければ「打数-安打」)
  const avgOf = useMemo(() => {
    if (!batting || pre) return () => '';
    const year = yearOfGame(game, state.settings.yearStartMonth || undefined);
    const by = aggregateBatting(scopedGames(state, { scope: 'year', year }).filter((g) => !String(g.id).startsWith('demo-') || String(game.id).startsWith('demo-')));
    return (id) => {
      const { ab = 0, h = 0 } = by[id] || {};
      if (!ab) return '';
      return ab >= 10 ? (h / ab).toFixed(3).replace(/^0/, '') : `${ab}-${h}`;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- 光らせる: 選んだ人が、そこを守れるか ----
  const selSlot = sel?.slot ? slotOf(d, sel.slot) : null;
  const selPerson = selSlot && !selSlot.gone ? selSlot.playerId : sel?.bench || (sel?.mound ? d.mound : null);
  const selPos = selSlot ? (selSlot.gone ? selSlot.wasAt : selSlot.position) : sel?.mound ? '投' : sel?.empty || wantPos || null;
  const fitFor = (id, pos) => (id && pos ? fitOf(playerOf(id), pos) : null);
  // 選んでいる間は「代われる相手」(◎○)だけを光らせる。全員に△が付くと、かえって探しにくい。
  // 選んでいないときは、合っていない所(△)だけを知らせる
  const good = (f) => (f === 'main' || f === 'sub' ? f : null);
  const isSel = (target) => !!sel && sameTarget(sel, target);
  const markAt = (target, occupant, pos) => {
    if (!sel) return fitFor(occupant, pos) === 'off' ? 'off' : null;
    if (isSel(target)) return null;
    if (sel.bench) return good(fitFor(sel.bench, pos));
    if (sel.empty) return good(fitFor(occupant, sel.empty));
    return selPerson ? good(swapFit(playerOf(selPerson), pos, playerOf(occupant), selPos)) : null;
  };
  const benchMark = (id) => (sel && !sel.bench && FIELD9.includes(selPos) ? good(fitFor(id, selPos)) : null);

  const changes = changesOf(d);
  const checks = checksOf(d);
  const lines = sayLines(d, { t, nameOf, runners: batting ? game.runners : {}, pre });
  const dhFix = dhRuleOf(d);
  const auto = !sel && (checks.needFill || d.slots.some((s) => !s.gone && fitFor(s.playerId, s.position) === 'off')) ? arrange(d, playerOf) : null;
  const short = checks.open.length > 0 && !checks.needFill;
  const blocked = checks.dup.length > 0;

  // ---- 掲示板 ----
  const pitches = (id) => (game.pitchingRecords || []).find((r) => r.playerId === id)?.pitches || 0;
  const openNames = checks.open.map((p) => pos1(p)).join('・');
  const guide = () => {
    if (msg) return msg;
    if (selSlot?.gone) return t('sb.why.gone');
    if (selSlot) {
      const k = !baseOf(d, selSlot.order) || selSlot.playerId !== baseOf(d, selSlot.order).playerId ? null : kindFor(selSlot.order);
      if (k === 'ph') return t('sb.g.ph', { name: nameOf(selSlot.playerId) });
      if (k === 'pr') return t('sb.g.pr', { name: nameOf(selSlot.playerId) });
      if (selSlot.position === '投') return t(pitches(selSlot.playerId) ? 'sb.g.pitcherN' : 'sb.g.pitcher', { name: nameOf(selSlot.playerId), n: pitches(selSlot.playerId) });
      return t('sb.g.slot', { name: nameOf(selSlot.playerId), pos: FIELD9.includes(selSlot.position) || selSlot.position === 'DH' ? t(`say.pos.${selSlot.position}`) : '' }).trim();
    }
    if (sel?.mound) return t(pitches(d.mound) ? 'sb.g.pitcherN' : 'sb.g.pitcher', { name: nameOf(d.mound), n: pitches(d.mound) });
    if (sel?.bench) return t('sb.g.bench', { name: nameOf(sel.bench) });
    if (sel?.empty) return t(sel.empty === '投' && !game.currentPitcherId ? 'sb.g.starter' : 'sb.g.empty', { pos: t(`say.pos.${sel.empty}`) });
    if (checks.dup.length) return t('sb.dup', { list: checks.dup.map(pos1).join('・') });
    if (checks.needFill) return t('sb.open', { list: openNames });
    if (changes.length) return t('sb.g.more');
    if (fresh.length) return t('sb.g.fresh');
    return t(d.slots.length ? 'sb.g.start' : 'sb.g.starter');
  };
  const alertTone = !msg && !sel && (checks.needFill || checks.dup.length > 0);

  // ---- 確定 ----
  const confirm = () => {
    if (!changes.length) { onSaved?.(); onClose(); return; }
    // 名簿にない人は、使ったぶんだけここで登録する(名前が空なら仮の名前)
    const used = new Set([...d.slots.map((s) => s.playerId), d.mound]);
    const blank = nextProvisionalNames(state.players, Object.keys(people).length, lang);
    const made = {};
    for (const [id, name] of Object.entries(people)) {
      if (!used.has(id)) continue;
      made[id] = name || blank.shift();
      // 名前が空のまま渡すと「名前がまだの選手」として登録され、あとで名前を入れ忘れない(仮の名前は同じ順で付く)
      dispatch({ type: 'ADD_PLAYER', id, name, provisional: true });
    }
    const nm = (id) => made[id] || regName(id);
    const a = actionOf(d);
    const next = pitcherOf(d);
    const cur = game.currentPitcherId;
    const pitcherLabel = cur ? t('pt.relievedLog', { name: nm(next), prev: nm(cur) }) : t('pt.starterLog', { name: nm(next) });
    if (!game.lineup.length) {
      dispatch({ type: 'SET_PITCHER', gameId: game.id, playerId: next, label: pitcherLabel });
    } else {
      dispatch({
        type: 'LINEUP_CHANGES',
        gameId: game.id,
        ...a,
        subs: a.subs.map((x) => ({
          ...x,
          label: t('order.sub.log', { kind: t(`order.sub.${x.kind}`), inName: nm(x.playerId), order: x.order, outName: nm(baseOf(d, x.order).playerId) }),
        })),
        adds: a.adds.map((x) => ({ ...x, label: t('sb.joinLog', { order: x.order, name: nm(x.playerId) }) })),
        leaveLabels: Object.fromEntries([
          ...a.leaves.map((o) => [o, t('sb.leaveLog', { order: o, name: nm(baseOf(d, o).playerId) })]),
          ...a.returns.map((o) => [o, t('sb.backLog', { order: o, name: nm(baseOf(d, o).playerId) })]),
        ]),
        pitcherLabel,
        say: sayLines(d, { t, nameOf: nm, runners: batting ? game.runners : {}, pre }),
        // 球審に見せる文には、登録してある背番号も入れる(交代の届け出は背番号で行うため)
        sayFull: sayLines(d, {
          t,
          nameOf: (id) => { const no = playerOf(id)?.number; return no ? t('say.withNo', { name: nm(id), no }) : nm(id); },
          runners: batting ? game.runners : {},
          pre,
        }),
      });
    }
    onSaved?.();
    onClose();
  };
  const close = () => {
    if (changes.length && !window.confirm(t('sb.discard', { n: changes.length }))) return;
    onClose();
  };

  // 読み返しの文が増えたら、増えた文を一瞬光らせ、見えるところまで送る
  const sayRef = useRef(null);
  const said = useRef([]);
  const isNew = (s) => !said.current.includes(s);
  useEffect(() => {
    const box = sayRef.current;
    const p = box?.querySelector('p.new');
    if (p) box.scrollTop = Math.max(0, p.offsetTop - 2);
    said.current = lines;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.join('|')]);
  // 開いたとき、選んである打順が見えるところまで送る
  const rootRef = useRef(null);
  useEffect(() => {
    document.body.classList.add('sheet-open');
    rootRef.current?.querySelector('.sb-plate.sel')?.scrollIntoView({ block: 'nearest' });
    return () => document.body.classList.remove('sheet-open');
  }, []);

  const addPerson = () => {
    const id = uid();
    setPeople((v) => ({ ...v, [id]: (newName || '').trim() }));
    setNewName(null);
    if (sel && !sel.bench) apply(sel, { bench: id }); else setSel({ bench: id });
  };

  // ---- 部品 ----
  const Mark = ({ f }) => (f ? <em className={`sb-mark fit-${f}`} aria-label={t(`sb.fit.${f}`)}>{FIT_MARK[f]}</em> : null);
  const flashing = (order) => (flash.orders.includes(order) ? ` flip${flash.n % 2}` : '');
  const family = (id) => {
    const full = nameOf(id);
    const f = full.split(/[\s\u3000]+/)[0];
    if (lang !== 'ja' || !f || f === full) return full;
    return [...inUse].filter((x) => nameOf(x).split(/[\s\u3000]+/)[0] === f).length > 1 ? full : f;
  };
  const tagOf = (s) => {
    const b = baseOf(d, s.order);
    if (s.gone) return <span className="sb-tag skip">{t('sb.tag.skip')}</span>;
    if (!b) return <span className="sb-tag new">{t('sb.tag.join')}</span>;
    if (s.playerId !== b.playerId) {
      const k = s.kind || 'def';
      return <span className="sb-tag new">{pre ? t('sb.tag.in') : k === 'def' && s.position === '投' ? t('sb.tag.pitch') : t(`sb.kind.${k}`)}</span>;
    }
    if (fresh.includes(s.playerId)) return <span className="sb-tag new">{t('sb.tag.fresh')}</span>;
    if (batting && !pre) {
      const base = [1, 2, 3].find((n) => game.runners?.[n]?.playerId === s.playerId);
      if (base) return <span className="sb-tag on">{t(`sb.tag.r${base}`)}</span>;
      if (currentBatter(game)?.order === s.order) return <span className="sb-tag now">{t('sb.tag.now')}</span>;
    }
    if (s.position !== b.position) return <span className="sb-tag mv">{pos1(b.position)}→</span>;
    return null;
  };

  const plate = (s) => {
    const target = { slot: s.order };
    const b = baseOf(d, s.order);
    const f = s.gone ? null : markAt(target, s.playerId, s.position);
    const changed = !b || s.gone !== b.gone || s.playerId !== b.playerId || s.position !== b.position;
    return (
      <button
        key={s.order}
        type="button"
        className={`sb-plate${isSel(target) ? ` sel${sel.soft ? ' soft' : ''}` : ''}${changed ? ' chg' : ''}${s.gone ? ' gone' : ''}${sel && f ? ` can-${f}` : ''}${flashing(s.order)}`}
        data-order={s.order}
        aria-pressed={isSel(target)}
        onClick={() => tap(target)}
      >
        <i className="sb-no">{s.order}</i>
        <i className={`sb-pos pg-${posGroup(s.position)}`}>{s.gone ? '—' : pos1(s.position)}</i>
        <span className="sb-nm">{family(s.playerId)}</span>
        <Mark f={f} />
        {tagOf(s)}
      </button>
    );
  };
  const seat = ({ id, out, re, used, dim }) => {
    const target = { bench: id };
    const f = used ? null : benchMark(id);
    const n = pitches(id);
    const p = playerOf(id);
    return (
      <button
        key={id}
        type="button"
        className={`sb-seat${isSel(target) ? ' sel' : ''}${out ? ' out' : ''}${used ? ' used' : ''}${dim ? ' dim' : ''}${f ? ` can-${f}` : ''}`}
        data-player={id}
        aria-pressed={isSel(target)}
        disabled={used}
        onClick={() => tap(target)}
      >
        <i className={`sb-pos own pg-${posGroup(p?.position)}`}>{pos1(p?.position)}</i>
        <span className="sb-nm">{family(id)}</span>
        <Mark f={f} />
        {out ? <span className="sb-tag out">{t('sb.tag.out')}</span>
          : used ? <span className="sb-tag used">{t('sb.tag.used')}</span>
            : re ? <span className="sb-tag re">{t('sb.tag.re')}</span>
              : n && selPos === '投' ? <small>{t('sb.pitchN', { n })}</small>
                : avgOf(id) ? <small>{avgOf(id)}</small>
                  : !f && p?.subPositions?.length ? <small className="subs">{p.subPositions.slice(0, 3).map(pos1).join('')}</small> : null}
      </button>
    );
  };
  const spots = [
    ...d.slots.filter((s) => !s.gone && SPOT[s.position]).map((s) => ({ key: s.playerId, id: s.playerId, pos: s.position, target: { slot: s.order }, order: s.order })),
    ...(d.mound && !d.slots.some((s) => s.playerId === d.mound && s.position !== 'DH')
      ? [{ key: `m${d.mound}`, id: d.mound, pos: '投', target: { mound: true }, changed: d.mound !== d.base.mound }] : []),
  ].sort((a, b) => (a.key < b.key ? -1 : 1));

  const wasPlayer = (s) => baseOf(d, s.order)?.playerId;
  const acts = [];
  if (selSlot) {
    const s = selSlot;
    const b = baseOf(d, s.order);
    const touched = !b || s.gone !== b.gone || s.playerId !== b.playerId || s.position !== b.position;
    if (s.gone && b?.gone) acts.push(<button key="back" type="button" onClick={() => act(comeBack(d, s.order))}>{t('sb.a.back', { name: family(wasPlayer(s)) })}</button>);
    if (s.kind && batting && !pre) {
      acts.push(
        <span className="sb-kinds" key="kinds" role="group" aria-label={t('sb.kindAria')}>
          {KINDS.map((k) => (
            <button key={k} type="button" className={s.kind === k ? 'on' : ''} onClick={() => setSteps((v) => [...v.slice(0, -1), setKind(d, s.order, k)])}>{t(`sb.kind.${k}`)}</button>
          ))}
        </span>,
      );
    }
    if (touched && revert(d, s.order)) acts.push(<button key="rev" type="button" onClick={() => act(revert(d, s.order))}>{t('sb.a.revert')}</button>);
    if (!s.gone && !pre && hasDH(d) && d.mound && d.mound !== s.playerId) {
      acts.push(<button key="dh" type="button" onClick={() => act(pitcherBats(d, s.order))}>{t('sb.a.dh', { order: s.order })}</button>);
    }
    if (!s.gone && b && activeOf(d).length > 1) {
      acts.push(<button key="leave" type="button" className="warn" onClick={() => act(leave(d, s.order))}>{t(pre ? 'sb.a.drop' : 'sb.a.leave')}</button>);
    }
    if (sel.soft && onAlign) acts.push(<button key="align" type="button" onClick={onAlign}>{t('sb.a.align')}</button>);
  }

  const heading = pre && !half ? t('sb.titlePre') : half ? t('sb.titleHalf') : t('sb.title');

  return createPortal(
    <div className="fullscreen-view sb" data-edition={state.settings.edition} ref={rootRef}>
      <header className="sb-head">
        <button type="button" className="sb-x" onClick={close}>{t(half ? 'sb.later' : 'sb.close')}</button>
        <h2>{heading}<small>{t('sb.when', { inning: game.inning, half: t(game.isTop ? 'half.top' : 'half.bottom'), side: t(batting ? 'sb.offense' : 'sb.defense') })}</small></h2>
        <button type="button" className="sb-undo" disabled={steps.length < 2} onClick={back}>{t('sb.undo')}</button>
      </header>

      <div className="sb-in">
        <div className={`sb-led${alertTone ? ' alert' : ''}`} role="status" aria-live="polite">{guide()}</div>
        <div className={`sb-field${sel ? ' picking' : ''}`}>
          <Field />
          {missingOf(d).map((p) => (
            <button
              key={`e${p}`} type="button" data-pos={p}
              className={`sb-spot empty${isSel({ empty: p }) || wantPos === p ? ' sel' : ''}${sel && selPerson && good(fitFor(selPerson, p)) ? ` can-${fitFor(selPerson, p)}` : ''}${short ? ' ok' : ''}`}
              style={{ left: `${SPOT[p][0]}%`, top: `${SPOT[p][1]}%` }}
              onClick={() => tap({ pos: p })}
              aria-label={t('sb.spotEmpty', { pos: t(`say.pos.${p}`) })}
            >
              <i className={`pg-${posGroup(p)}`}>{pos1(p)}</i><b>{t('sb.empty')}</b>
              {sel && selPerson && <Mark f={good(fitFor(selPerson, p))} />}
            </button>
          ))}
          {spots.map((x) => {
            const f = markAt(x.target, x.id, x.pos);
            const s = x.order ? slotOf(d, x.order) : null;
            const b = s ? baseOf(d, s.order) : null;
            const changed = x.changed || (s && (!b || b.playerId !== s.playerId || b.position !== s.position));
            const at = x.pos === '投' || !holderOf(d, x.pos) || holderOf(d, x.pos).order === x.order ? 0 : 6; // 古い記録で重なっている位置は、ずらして両方見せる
            return (
              <button
                key={x.key} type="button" data-pos={x.pos}
                className={`sb-spot${isSel(x.target) ? ' sel' : ''}${changed ? ' chg' : ''}${fresh.includes(x.id) ? ' fresh' : ''}${sel && f ? ` can-${f}` : ''}`}
                style={{ left: `${SPOT[x.pos][0]}%`, top: `${SPOT[x.pos][1] + at}%` }}
                onClick={() => tap(x.target)}
                aria-label={`${t(`say.pos.${x.pos}`)} ${nameOf(x.id)}`}
              >
                <i className={`pg-${posGroup(x.pos)}`}>{pos1(x.pos)}</i><b>{family(x.id)}</b><Mark f={f} />
              </button>
            );
          })}
        </div>

        <div className="sb-cols">
          <section className="sb-col sb-order" aria-label={t('sb.order')}>
            <h3>{t('sb.order')}{pre ? '' : <small>{t('sb.people', { n: activeOf(d).length })}</small>}</h3>
            {d.slots.map(plate)}
            {canAdd(d) && d.slots.length > 0 && sel?.bench && (
              <button type="button" className={`sb-plate add${d.slots.length < 9 ? '' : ' more'}`} onClick={() => tap({ add: true })}>
                <i className="sb-no">{d.slots.length + 1}</i><span className="sb-nm">{t(d.slots.length < 9 ? 'sb.add' : 'sb.addAll')}</span>
              </button>
            )}
            {d.mound && !d.slots.some((s) => s.playerId === d.mound) && (
              <button
                type="button"
                className={`sb-plate mound${isSel({ mound: true }) ? ' sel' : ''}${d.mound !== d.base.mound ? ' chg' : ''}`}
                aria-pressed={isSel({ mound: true })}
                onClick={() => tap({ mound: true })}
              >
                <i className="sb-no">P</i>
                <i className="sb-pos pg-p">{pos1('投')}</i>
                <span className="sb-nm">{family(d.mound)}</span>
                <Mark f={markAt({ mound: true }, d.mound, '投')} />
                <span className="sb-tag">{t('sb.outside')}</span>
              </button>
            )}
            {!d.slots.length && <p className="sb-none">{t('sb.noOrder')}</p>}
          </section>
          <section className="sb-col sb-bench" aria-label={t('sb.bench')}>
            <h3>{t('sb.bench')}{benchList.some((x) => avgOf(x.id)) ? <small>{t('sb.benchAvg')}</small> : null}</h3>
            {benchList.map(seat)}
            {!benchList.length && !others.length && <p className="sb-none">{t('sb.noBench')}</p>}
            {others.length > 0 && (showOthers
              ? others.map((p) => seat({ id: p.id, dim: true }))
              : <button type="button" className="sb-more" onClick={() => setShowOthers(true)}>{t('sb.others', { n: others.length })}</button>)}
            {newName == null
              ? <button type="button" className="sb-more new" onClick={() => setNewName('')}>{t('sb.new')}</button>
              : (
                <form className="sb-newform" onSubmit={(e) => { e.preventDefault(); addPerson(); }}>
                  <input autoFocus value={newName} maxLength={20} placeholder={t('sb.newPh')} aria-label={t('sb.new')} onChange={(e) => setNewName(e.target.value)} />
                  <button type="submit">{t('sb.newAdd')}</button>
                </form>
              )}
          </section>
        </div>

        <footer className="sb-foot">
          {acts.length > 0 && <div className="sb-acts">{acts}</div>}
          {!sel && (auto || dhFix) && (
            <div className="sb-acts">
              {auto && <button type="button" className={`auto${checks.needFill ? ' need' : ''}`} onClick={() => act(auto)}>{t('sb.a.auto')}</button>}
              {dhFix && <button type="button" className="rule" onClick={() => act(pitcherBats(d, dhFix))}>{t('sb.a.dhRule', { order: dhFix, name: family(d.mound) })}</button>}
            </div>
          )}
          {lines.length > 0 && (
            <div className="sb-say" ref={sayRef}>
              {lines.map((s) => <p key={s} className={isNew(s) ? 'new' : ''}>{s}</p>)}
              {!pre && changes.some((c) => c.type === 'leave')
                ? <p className="note">{t('sb.leaveNote')}</p>
                : short && <p className="note">{t('sb.short', { n: activeOf(d).length, list: openNames })}</p>}
            </div>
          )}
          <button type="button" className="primary sb-go" disabled={blocked || (!changes.length && !half)} onClick={confirm}>
            {changes.length ? t('sb.go', { n: changes.length }) : t(half ? 'sb.goSame' : 'sb.goNone')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
