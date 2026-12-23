import React, { useState } from 'react';
import { useStore, useT, currentOppBatter } from '../state/store.jsx';
import { POSITIONS, positionLabel, OPP_LETTERS } from '../lib/model.js';
import { oppNameOf, oppPositionOf, oppHasName } from '../lib/oppBox.js';
import { isVacant, activeSlots } from '../lib/battingOrder.js';
import Sheet from './Sheet.jsx';

// 相手チームのオーダー(記号A〜Zで管理)。名前と守備位置は任意で入れられる。
// 自軍のオーダーと同じ並び(打順・名前・守備位置・交代)にして、迷わず使えるようにする。
const FIELD_POSITIONS = POSITIONS.filter((p) => p !== '打' && p !== '控');

export default function OppOrderCard({ game, onSubstitute }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const [editing, setEditing] = useState(null); // 名前を編集中の記号
  const lineup = [...(game.oppLineup || [])].sort((a, b) => a.order - b.order);

  return (
    <div className="card">
      <div className="flex" style={{ marginBottom: 8 }}>
        <h2 className="grow" style={{ marginBottom: 0 }}>{game.opponent || t('restab.opponentFallback')}</h2>
      </div>
      <p className="small dim" style={{ marginTop: 0 }}>{t('order.oppHint')}</p>
      {lineup.map((slot, i) => (isVacant(slot) ? (
        <div className="row opp-gone" key={slot.order}>
          <span className="rank-badge">{slot.order}</span>
          <span className="grow"><s>{oppNameOf(game, slot.letter)}</s> <span className="sb-tag skip">{t('sb.tag.skip')}</span></span>
          <button
            className="small"
            onClick={() => dispatch({ type: 'LEAVE_SLOT', gameId: game.id, order: slot.order, mine: false, back: true, label: t('sb.backLog', { order: slot.order, name: oppNameOf(game, slot.letter) }) })}
          >{t('opp.cameBack')}</button>
          <button className="small" onClick={() => onSubstitute(slot)}>{t('order.change')}</button>
        </div>
      ) : (
        <div className="row" key={slot.order}>
          <span className="rank-badge">{slot.order}</span>
          <button className="grow opp-row-name" onClick={() => setEditing(slot.letter)}>
            <b>{oppNameOf(game, slot.letter)}</b>
            {oppHasName(game, slot.letter) && <span className="dim small"> {slot.letter}</span>}
            <span className="dim small" aria-hidden> ✎</span>
            {i === game.oppBatterIndex && <span className="pill blue" style={{ marginLeft: 6 }}>{t('order.nextBatter')}</span>}
            {game.oppPitcherLetter === slot.letter && <span className="pill amber" style={{ marginLeft: 6 }}>{t('box.oppPitcher')}</span>}
          </button>
          <select
            className="small"
            style={{ width: 78 }}
            aria-label={t('order.oppPosAria', { order: slot.order })}
            value={oppPositionOf(game, slot.letter) || ''}
            onChange={(e) => dispatch({ type: 'SET_OPP_POSITION', gameId: game.id, letter: slot.letter, position: e.target.value })}
          >
            <option value="">—</option>
            {FIELD_POSITIONS.map((pos) => (
              <option key={pos} value={pos}>{positionLabel(pos, lang)}</option>
            ))}
          </select>
          <button className="small" onClick={() => onSubstitute(slot)}>{t('order.change')}</button>
        </div>
      )))}
      {/* 全員打ちの相手(10人以上)や、9人そろわない相手に合わせる */}
      {game.status !== 'finished' && (
        <div className="opp-size">
          <span className="grow small">{t('opp.size', { n: lineup.length })}</span>
          <button className="small" aria-label={t('opp.sizeLess')} disabled={lineup.length <= 5} onClick={() => dispatch({ type: 'OPP_ORDER_SIZE', gameId: game.id, delta: -1 })}>−</button>
          <button className="small" aria-label={t('opp.sizeMore')} disabled={lineup.length >= 20} onClick={() => dispatch({ type: 'OPP_ORDER_SIZE', gameId: game.id, delta: 1 })}>＋</button>
        </div>
      )}
      <OppBench game={game} onEdit={setEditing} />

      {editing && <OppNameSheet game={game} letter={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---- 相手の控え選手 ----
// これまでは交代のときに「まだ使っていない記号(J,K…)」を選んでから名前を直していた。
// 記号を選ぶのは記録の都合であって、人がやりたいことではない。
// ここで先に名前だけ入れておけば、記号は空いている順に自動で割り当てられ、
// 交代のときは名前を選ぶだけで済む。
function OppBench({ game, onEdit }) {
  const { dispatch } = useStore();
  const t = useT();
  const [name, setName] = useState('');

  const inLineup = new Set((game.oppLineup || []).map((l) => l.letter));
  const free = OPP_LETTERS.filter((l) => !inLineup.has(l));
  // 打順に入っていないのに名前が付いている = 控えとして登録済み
  const bench = free.filter((l) => oppHasName(game, l));
  const nextLetter = free.find((l) => !oppHasName(game, l)) || null;

  const add = () => {
    const v = name.trim();
    if (!v || !nextLetter) return;
    dispatch({ type: 'SET_OPP_NAME', gameId: game.id, letter: nextLetter, name: v });
    setName('');
  };

  return (
    <div className="opp-bench">
      <div className="section-title">{t('order.oppBench')}</div>
      <p className="small dim" style={{ marginTop: -4 }}>{t('order.oppBenchHint')}</p>

      {bench.map((l) => (
        <div className="row" key={l}>
          <button className="grow opp-row-name" onClick={() => onEdit(l)}>
            <b>{oppNameOf(game, l)}</b>
            <span className="dim small"> {l}</span>
            <span className="dim small" aria-hidden> ✎</span>
            {game.oppUsedLetters?.includes(l) && (
              <span className="pill amber" style={{ marginLeft: 6 }}>{t('order.oppBenchUsed')}</span>
            )}
          </button>
          <button
            className="small ghost"
            aria-label={t('order.oppBenchRemove', { name: oppNameOf(game, l) })}
            onClick={() => dispatch({ type: 'SET_OPP_NAME', gameId: game.id, letter: l, name: '' })}
          >
            {t('action.delete')}
          </button>
        </div>
      ))}

      {nextLetter ? (
        <div className="flex mt8" style={{ gap: 8 }}>
          <input
            className="grow"
            value={name}
            placeholder={t('order.oppBenchPlaceholder')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
            aria-label={t('order.oppBench')}
          />
          <button className="small primary" disabled={!name.trim()} onClick={add}>{t('order.oppBenchAdd')}</button>
        </div>
      ) : (
        <p className="small dim">{t('order.oppBenchFull')}</p>
      )}
    </div>
  );
}

// 相手選手の名前を書き換えるシート。開いたらすぐ入力でき、Enter か「保存」で閉じる。
export function OppNameSheet({ game, letter, onClose }) {
  const { dispatch } = useStore();
  const t = useT();
  const [name, setName] = useState((game.oppNames || {})[letter] || '');
  const save = () => {
    dispatch({ type: 'SET_OPP_NAME', gameId: game.id, letter, name });
    onClose();
  };
  return (
    <Sheet title={t('box.oppNameTitle', { letter })} onClose={onClose}>
      <p className="small dim" style={{ marginTop: 0 }}>{t('box.oppNameHint')}</p>
      <input
        autoFocus
        value={name}
        placeholder={t('box.oppNamePlaceholder', { letter })}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
        style={{ width: '100%' }}
        aria-label={t('box.oppNameTitle', { letter })}
      />
      <div className="sheet-actions">
        <button className="ghost" onClick={onClose}>{t('action.cancel')}</button>
        <button className="primary" onClick={save}>{t('action.save')}</button>
      </div>
    </Sheet>
  );
}

// ---- 相手選手の交代 ----
// 相手の控えは、だれが居るか分からないのがふつう。以前は「記号(J,K…)を選ぶ → 登録」の
// 2段で、記号を選ぶ意味を毎回考えさせていた。いまは「新しい選手」を1回押せば済む。
// 記号は空いている順に自動で付き、名前は分かったときに入れればよい。
//   種類(代打・代走・守備)は、塁にいる人なら代走、打席の人なら代打、と先に決めておく
export function OppSubstituteSheet({ game, slot, onClose, onAlign, initialKind = null }) {
  const { dispatch } = useStore();
  const t = useT();
  const onBase = [1, 2, 3].some((b) => game.runners?.[b]?.letter && game.runners[b].letter === slot.letter);
  const [kind, setKind] = useState(() => {
    if (initialKind === 'def') return 'def';
    if (onBase) return 'pr';
    return initialKind || (currentOppBatter(game)?.order === slot.order ? 'ph' : 'def');
  });
  const [name, setName] = useState('');
  const who = oppNameOf(game, slot.letter);

  const inLineup = new Set(game.oppLineup.map((l) => l.letter));
  const retired = new Set(game.oppRetiredLetters || []);
  const free = OPP_LETTERS.filter((l) => !inLineup.has(l) && l !== game.oppPitcherLetter);
  const fresh = free.filter((l) => !retired.has(l) && !(game.oppUsedLetters || []).includes(l));
  const bench = fresh.filter((l) => oppHasName(game, l));   // 先に名前を入れておいた控え
  const next = fresh.find((l) => !oppHasName(game, l)) || null; // 新しい選手に付く記号
  const played = free.filter((l) => retired.has(l));

  const enter = (letter, newName) => {
    if (!letter) return;
    const inName = newName || oppNameOf(game, letter);
    const kindName = t(`order.sub.${kind}`);
    dispatch({
      type: 'OPP_SUBSTITUTE',
      gameId: game.id,
      order: slot.order,
      letter,
      name: newName || undefined,
      asRunner: kind === 'pr',
      kind,
      label: t('score.oppSubLog', { kind: kindName, letter, order: slot.order, outLetter: slot.letter }),
      say: [t('opp.subSaid', { order: slot.order, out: who, in: inName, kind: kindName })],
    });
    onClose();
  };
  const skip = () => {
    dispatch({ type: 'LEAVE_SLOT', gameId: game.id, order: slot.order, mine: false, label: t('sb.leaveLog', { order: slot.order, name: who }) });
    onClose();
  };

  return (
    <Sheet title={t('opp.subTitle', { order: slot.order, name: who })} onClose={onClose}>
      <div className="grid3">
        {['ph', 'pr', 'def'].map((k) => (
          <button key={k} className={kind === k ? 'primary' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {t(`order.sub.${k}`)}
          </button>
        ))}
      </div>
      {kind === 'pr' && !onBase && <div className="warn-box mt8">{t('order.sub.prNoRunner')}</div>}

      {next && (
        <div className="opp-next mt12">
          <button className="primary big-btn" onClick={() => enter(next, name.trim())}>
            {name.trim() ? t('opp.subEnterName', { name: name.trim() }) : t('opp.subNew')}
          </button>
          <input value={name} maxLength={20} placeholder={t('opp.subNamePh')} aria-label={t('opp.subNamePh')} onChange={(e) => setName(e.target.value)} />
        </div>
      )}
      {bench.length > 0 && (
        <>
          <div className="section-title">{t('order.oppBench')}</div>
          <div className="opp-lineup-grid">
            {bench.map((l) => <button key={l} onClick={() => enter(l)}>{oppNameOf(game, l)}</button>)}
          </div>
        </>
      )}
      {played.length > 0 && (
        <details className="opp-from-lineup mt12">
          <summary className="small">{t('opp.subPlayed')}</summary>
          <div className="opp-lineup-grid">
            {played.map((l) => <button key={l} onClick={() => enter(l)}>{oppNameOf(game, l)}</button>)}
          </div>
        </details>
      )}
      <div className="opp-sub-other">
        {activeSlots(game.oppLineup).length > 1 && <button className="warn" onClick={skip}>{t('sb.a.leave')}</button>}
        {onAlign && <button onClick={onAlign}>{t('sb.a.align')}</button>}
      </div>
    </Sheet>
  );
}
