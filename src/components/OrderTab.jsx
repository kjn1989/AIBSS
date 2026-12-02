import React, { useState } from 'react';
import { useStore, useT, useCurrentGame, usePlayerName } from '../state/store.jsx';
import { POSITIONS, positionLabel, attendeesOf } from '../lib/model.js';
import { isArchived } from '../lib/year.js';
import { canWriteCloud } from '../lib/officialCloud.js';
import { allBatSize } from '../lib/rules.js';
import { swapOrderPlan } from '../lib/lineupOrder.js';
import Sheet from './Sheet.jsx';
import { MiniField, FitMark, PosChip } from './PosBadge.jsx';
import { posGroup } from '../lib/posFit.js';
import LineupChangeSheet from './LineupChangeSheet.jsx';
import LineupWizard from './LineupWizard.jsx';
import OppOrderCard, { OppSubstituteSheet } from './OppOrderCard.jsx';
import HeadCoachView from './HeadCoachView.jsx';
import AttendanceSheet from './AttendanceSheet.jsx';
import { BatonLocked } from './BatonPanel.jsx';
import { NameButton } from './ProvisionalNames.jsx';
import RosterPasteSheet from './RosterPasteSheet.jsx';
import { uid, nextProvisionalNames } from '../lib/model.js';

// ---- 交代シート(代打・代走・守備交代) ----
// スコア入力タブ(打者カード/走者タップ)からも再利用するため export する
export function SubstituteSheet({ game, slot, onClose, initialKind = 'ph' }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const nameOf = usePlayerName();
  const [kind, setKind] = useState(initialKind); // ph=代打 pr=代走 def=守備交代
  const [playerId, setPlayerId] = useState('');
  const [position, setPosition] = useState(slot.position);
  // 名簿に居ない人をその場で入れる。名前は空でもよい(仮の名前で入り、あとで入れられる)
  const NEW = '__new__';
  const [newName, setNewName] = useState('');

  const inLineup = new Set(game.lineup.map((l) => l.playerId));
  const candidates = state.players.filter((p) => !inLineup.has(p.id));
  // リエントリーを認めている試合では、再出場は正常なので警告しない
  const isRetired = playerId && game.retiredPlayerIds.includes(playerId) && !game.allowReentry;
  const kindLabel = t(`order.sub.${kind}`);

  const runnerBase = [1, 2, 3].find((b) => game.runners[b]?.playerId === slot.playerId);

  return (
    <Sheet title={t('order.sub.title', { order: slot.order, name: nameOf(slot.playerId) })} onClose={onClose}>
      <div className="grid3">
        {['ph', 'pr', 'def'].map((k) => (
          <button key={k} className={kind === k ? 'primary' : ''} onClick={() => setKind(k)}>
            {t(`order.sub.${k}`)}
          </button>
        ))}
      </div>

      {kind === 'pr' && !runnerBase && (
        <div className="warn-box mt8">{t('order.sub.prNoRunner')}</div>
      )}

      <div className="section-title">{t('order.sub.playerIn')}</div>
      <select value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
        <option value="">{t('order.sub.selectPlayer')}</option>
        {candidates.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}{game.retiredPlayerIds.includes(p.id) ? t('order.sub.usedMark') : ''}
          </option>
        ))}
        <option value={NEW}>{t('prov.subNew')}</option>
      </select>
      {playerId === NEW && (
        <>
          <input className="mt8" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t('prov.subNewPh')} />
          <p className="small dim mt8">{t('prov.subNewNote')}</p>
        </>
      )}

      {isRetired && (
        <div className="warn-box">
          {t('order.sub.retiredWarn', { name: nameOf(playerId) })}
        </div>
      )}

      <div className="section-title">{t('order.sub.position')}</div>
      <select value={position} onChange={(e) => setPosition(e.target.value)}>
        {POSITIONS.map((pos) => (
          <option key={pos} value={pos}>{positionLabel(pos, lang)}</option>
        ))}
      </select>

      <div className="sheet-actions">
        <button className="ghost" onClick={onClose}>{t('action.cancel')}</button>
        <button
          className="primary"
          disabled={!playerId || (kind === 'pr' && !runnerBase)}
          onClick={() => {
            let inId = playerId;
            let inName = nameOf(playerId);
            if (playerId === NEW) {
              // 先に選手を作ってから交代させる(名前が空なら仮の名前)
              inId = uid();
              inName = newName.trim() || nextProvisionalNames(state.players, 1, lang)[0];
              dispatch({ type: 'ADD_PLAYER', id: inId, name: newName.trim(), provisional: true });
            }
            dispatch({
              type: 'SUBSTITUTE',
              gameId: game.id,
              order: slot.order,
              playerId: inId,
              position,
              kind, // ph=代打 / pr=代走 / def=守備交代(伝統表記の生成に使う)
              asRunner: kind === 'pr',
              label: t('order.sub.log', {
                kind: kindLabel, inName, order: slot.order, outName: nameOf(slot.playerId),
              }),
            });
            onClose();
          }}
        >
          {t('order.sub.enter', { kind: kindLabel })}
        </button>
      </div>
    </Sheet>
  );
}

// 控え(今日のメンバーで打順に入っていない人)。本来のポジションを色とアイコンで並べ、
// 交代のときに「誰がどこを守れるか」を先に見ておけるようにする
function BenchCard({ game }) {
  const { state } = useStore();
  const t = useT();
  const inLineup = new Set([...(game.lineup || []).map((l) => l.playerId), game.currentPitcherId]);
  const bench = attendeesOf(game, state.players.filter((p) => !isArchived(p)))
    .filter((p) => !inLineup.has(p.id) && !game.retiredPlayerIds.includes(p.id));
  if (!bench.length) return null;
  return (
    <div className="card bench-card">
      <h2>{t('order.benchTitle', { n: bench.length })}</h2>
      <div className="bench-grid">
        {bench.map((p) => (
          <div className="bench-item" key={p.id}>
            <MiniField player={p} />
            <span className="grow">{p.name}</span>
            {p.position && <PosChip pos={p.position} />}
          </div>
        ))}
      </div>
      <p className="small dim" style={{ margin: '6px 0 0' }}>{t('order.benchHint')}</p>
    </div>
  );
}

// ---- メイン ----
// DH制(大谷ルール)の状態と、DH解除。DH制の試合でだけ出す
//   ・投手がDHを兼ねている(大谷ルール)ことを見せる
//   ・DH解除: 打順の野手が投手になり DHの選手がその守備位置へ / DHの選手がそのまま投手に
function DhCard({ game }) {
  const { dispatch } = useStore();
  const t = useT();
  const nameOf = usePlayerName();
  const [open, setOpen] = useState(false);
  const [bench, setBench] = useState(false);
  const dh = game.lineup.find((l) => l.position === 'DH');
  if (!dh) {
    if (!game.dhDissolved) return null;
    return (
      <div className="card">
        <h2>{t('dh.title')}</h2>
        <p className="small dim" style={{ margin: 0 }}>{t('dh.dissolved', { inning: game.dhDissolved.inning, half: t(game.dhDissolved.isTop ? 'half.top' : 'half.bottom') })}</p>
      </div>
    );
  }
  const twoWay = game.currentPitcherId && game.currentPitcherId === dh.playerId;
  const fielders = game.lineup.filter((l) => l !== dh && !['DH', '打', '控', '投'].includes(l.position));
  const fire = (a) => { dispatch({ type: 'DISSOLVE_DH', gameId: game.id, ...a }); setOpen(false); };
  return (
    <div className="card dh-card">
      <h2>{t('dh.title')}</h2>
      <p className="small" style={{ marginTop: 0 }}>
        {twoWay
          ? t('dh.twoWayNow', { name: nameOf(dh.playerId) })
          : t('dh.normalNow', { dh: nameOf(dh.playerId), p: game.currentPitcherId ? nameOf(game.currentPitcherId) : '—' })}
      </p>
      <p className="small dim">{t('dh.rule')}</p>
      <button style={{ width: '100%' }} onClick={() => setOpen(true)}>{t('dh.dissolveBtn')}</button>
      {open && (
        <Sheet title={t('dh.dissolveTitle')} onClose={() => setOpen(false)}>
          <p className="small dim" style={{ marginTop: 0 }}>{t('dh.dissolveDesc')}</p>
          <div className="section-title">{t('dh.byBench')}</div>
          <div className="dh-opts">
            <button className="primary" onClick={() => { setOpen(false); setBench(true); }}>
              <b>{t('dh.benchBtn')}</b>
              <span className="small">{t('dh.benchBtnSub', { dh: nameOf(dh.playerId) })}</span>
            </button>
          </div>
          <div className="section-title">{t('dh.byDh')}</div>
          <div className="dh-opts">
            <button onClick={() => fire({ mode: 'dh' })}>
              <b>{t('dh.dhPitches', { dh: nameOf(dh.playerId) })}</b>
              <span className="small dim">{t('dh.dhPitchesSub')}</span>
            </button>
          </div>
          <div className="section-title">{t('dh.byFielder', { dh: nameOf(dh.playerId) })}</div>
          <div className="dh-opts">
            {fielders.map((f) => (
              <button key={f.order} onClick={() => fire({ mode: 'fielder', fielderOrder: f.order })}>
                <b>{t('dh.fielderPitches', { name: nameOf(f.playerId) })}</b>
                <span className="small dim">{t('dh.dhMoves', { dh: nameOf(dh.playerId), pos: t(`posFull.${f.position}`) })}</span>
              </button>
            ))}
          </div>
          <div className="sheet-actions"><button onClick={() => setOpen(false)}>{t('action.cancel')}</button></div>
        </Sheet>
      )}
      {bench && <BenchDissolveSheet game={game} dh={dh} onClose={() => setBench(false)} />}
    </div>
  );
}

// 控えの投手が登板して、DHを解除する(先発はDHを兼ねない、いちばんよくある形)
//   1. 登板する投手  2. その投手が入る打順(退く選手)  3. 残りの守備位置
//   守備位置は、選ぶと元の持ち主と入れ替わる。DHの選手は最初、退く選手の守備位置に入れておく
const FIELD9 = ['投', '捕', '一', '二', '三', '遊', '左', '中', '右'];
function BenchDissolveSheet({ game, dh, onClose }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const nameOf = usePlayerName();
  const [pid, setPid] = useState('');
  const [outOrder, setOutOrder] = useState(null);
  const [pos, setPos] = useState({});
  const inLineup = new Set(game.lineup.map((l) => l.playerId));
  const candidates = state.players.filter((p) => !p.archived && !inLineup.has(p.id) && p.id !== game.currentPitcherId
    && (game.allowReentry || !game.retiredPlayerIds.includes(p.id)));
  const chooseOut = (order) => {
    setOutOrder(order);
    const out = game.lineup.find((l) => l.order === order);
    const m = {};
    for (const l of game.lineup) if (l.order !== order) m[l.order] = l.position;
    // DHの選手は、ひとまず退く選手の守備位置へ(DHの選手自身が退くなら何も動かない)
    if (out !== dh) m[dh.order] = FIELD9.includes(out.position) && out.position !== '投' ? out.position : '';
    setPos(m);
  };
  const setOne = (order, to) => setPos((prev) => {
    const m = { ...prev };
    const from = m[order];
    const other = Object.keys(m).find((o) => Number(o) !== order && m[o] === to);
    if (other && FIELD9.includes(to)) m[other] = from;
    m[order] = to;
    return m;
  });
  const rest = game.lineup.filter((l) => l.order !== outOrder);
  const field = rest.map((l) => pos[l.order]).filter((x) => !['打', '控'].includes(x));
  const missing = FIELD9.filter((x) => x !== '投' && !field.includes(x));
  const dup = field.filter((x, i) => field.indexOf(x) !== i);
  const ok = pid && outOrder != null && !missing.length && !dup.length && !field.includes('DH') && !field.includes('');
  const go = () => {
    dispatch({ type: 'DISSOLVE_DH', gameId: game.id, mode: 'bench', pitcherId: pid, outOrder, positions: pos,
      label: t('dh.benchLog', { name: nameOf(pid), out: nameOf(game.lineup.find((l) => l.order === outOrder).playerId) }) });
    onClose();
  };
  return (
    <Sheet title={t('dh.benchTitle')} onClose={onClose}>
      <div className="section-title">{t('dh.benchStep1')}</div>
      <select value={pid} onChange={(e) => setPid(e.target.value)}>
        <option value="">{t('score.selectPitcher')}</option>
        {candidates.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <div className="section-title">{t('dh.benchStep2', { name: pid ? nameOf(pid) : t('dh.newPitcher') })}</div>
      <div className="dh-out-grid">
        {game.lineup.map((l) => (
          <button key={l.order} className={outOrder === l.order ? 'primary' : ''} onClick={() => chooseOut(l.order)}>
            {l.order} {nameOf(l.playerId)} <span className="small dim">{l.position === 'DH' ? 'DH' : l.position}</span>
          </button>
        ))}
      </div>
      {outOrder != null && (
        <>
          <div className="section-title">{t('dh.benchStep3')}</div>
          <div className="dh-pos-list">
            <div className="dh-pos-row">
              <span>{outOrder} {pid ? nameOf(pid) : t('dh.newPitcher')}</span><b>{t('posFull.投')}</b>
            </div>
            {rest.map((l) => (
              <div key={l.order} className={`dh-pos-row${pos[l.order] !== l.position ? ' moved' : ''}`}>
                <span>{l.order} {nameOf(l.playerId)}{l.position !== pos[l.order] && <span className="small dim"> ({l.position}→)</span>}</span>
                <select value={pos[l.order] || ''} onChange={(e) => setOne(l.order, e.target.value)}>
                  {!pos[l.order] && <option value="">—</option>}
                  {['捕', '一', '二', '三', '遊', '左', '中', '右', '打'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
            ))}
          </div>
          {!ok && pid && <p className="small warn-text">{t('dh.benchInvalid', { list: [...missing, ...new Set(dup)].join('・') || '—' })}</p>}
        </>
      )}
      <div className="sheet-actions">
        <button onClick={onClose}>{t('action.cancel')}</button>
        <button className="primary" disabled={!ok} onClick={go}>{t('dh.benchGo')}</button>
      </div>
    </Sheet>
  );
}

export default function OrderTab() {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const game = useCurrentGame();
  const nameOf = usePlayerName();
  const [subSlot, setSubSlot] = useState(null);
  const playerById = (id) => state.players.find((p) => p.id === id);
  // 選手交代(まとめて)。行を押したときは、その打順の控えを広げて開く
  const [change, setChange] = useState(null); // { focus: 打順 | null }
  // 打順は▲▼でその場で入れ替える(確認の画面は出さない)。すでに記録した打席も動くので、
  // 何件動いたかを知らせて「取り消す」を数秒出す
  const [swapMsg, setSwapMsg] = useState(null);
  const swapTimer = React.useRef(null);
  const swapNow = (a, b) => {
    const plan = swapOrderPlan(game, a, b);
    if (!plan) return;
    dispatch({ type: 'SWAP_ORDER', gameId: game.id, a, b });
    setSwapMsg({ a, b, moved: plan.reassign.length });
    clearTimeout(swapTimer.current);
    swapTimer.current = setTimeout(() => setSwapMsg(null), 7000);
  };
  const [attOpen, setAttOpen] = useState(false); // 今日のメンバーを直す
  const [pasteOpen, setPasteOpen] = useState(false); // 名簿を貼り付けて打順を組む
  const [oppSlot, setOppSlot] = useState(null); // 相手の交代シート
  const [team, setTeam] = useState('mine'); // 'mine' | 'opp'
  const [coachOpen, setCoachOpen] = useState(false);
  // AIスタメン提案は「草野球」エディション限定の機能
  const aiCoachEnabled = state.settings.edition === '草野球';

  // 公式クラウド接続中で書き込み権限が無い場合は編集不可(観戦、ロール未取得も安全側に閲覧専用)
  if (state.settings.officialTeamId && !canWriteCloud(state.settings)) {
    return <div className="big-note">{state.settings.officialRole === 'viewer' ? t('order.viewerOnly') : t('occ.permChecking')}</div>;
  }

  if (!game || game.status === 'finished') {
    return <div className="big-note">{t('order.noGame')}</div>;
  }

  // 試合が始まっているか(打席が記録されている or プレイログがある)
  const gameStarted = game.atBats.length > 0 ||
    game.playLogs.some((l) => ['atbat', 'defense', 'run', 'sb'].includes(l.kind));

  const coachBtn = aiCoachEnabled && <button className="small" onClick={() => setCoachOpen(true)}>{t('order.aiSuggest')}</button>;
  const coachView = aiCoachEnabled && coachOpen && (
    <HeadCoachView game={game} canApply={!gameStarted} onClose={() => setCoachOpen(false)} />
  );

  if (game.lineup.length === 0) {
    return (
      <div>
        <BatonLocked game={game} compact />
        {aiCoachEnabled && (
          <div className="card">
            <div className="flex">
              <span className="grow small dim">{t('order.aiHint')}</span>
              {coachBtn}
            </div>
          </div>
        )}
        <button className="primary" style={{ width: '100%', marginBottom: 10 }} onClick={() => setPasteOpen(true)}>
          {t('paste.openLineup')}
        </button>
        {pasteOpen && <RosterPasteSheet game={game} onClose={() => setPasteOpen(false)} />}
        <LineupWizard game={game} />
        {coachView}
      </div>
    );
  }

  // 全員打ちで宣言した人数に対し、打順に何人足りないか
  const abHere = attendeesOf(game, state.players.filter((p) => !p.archived));
  const abIn = new Set(game.lineup.map((l) => l.playerId).filter(Boolean));
  const abShort = allBatSize(game) > 9
    ? Math.max(0, Math.min(allBatSize(game) - game.lineup.length, abHere.filter((p) => !abIn.has(p.id)).length))
    : 0;

  const rebuildLineup = () => {
    if (!window.confirm(t('order.rebuildConfirm'))) return;
    dispatch({ type: 'SET_LINEUP', gameId: game.id, lineup: [] });
  };

  const teamName = state.settings.teamName || t('box.myTeam');
  const oppName = game.opponent || t('restab.opponentFallback');
  const seg = (
    <div className="seg-control" role="tablist" aria-label={t('box.teamSwitch')}>
      <button role="tab" aria-selected={team === 'mine'} className={team === 'mine' ? 'on' : ''} onClick={() => setTeam('mine')}>{teamName}</button>
      <button role="tab" aria-selected={team === 'opp'} className={team === 'opp' ? 'on' : ''} onClick={() => setTeam('opp')}>{oppName}</button>
    </div>
  );

  if (team === 'opp') {
    return (
      <div>
        <BatonLocked game={game} compact />
        {seg}
        <OppOrderCard game={game} onSubstitute={setOppSlot} />
        {oppSlot && <OppSubstituteSheet game={game} slot={oppSlot} initialKind="def" onClose={() => setOppSlot(null)} />}
      </div>
    );
  }

  return (
    <div>
      <BatonLocked game={game} compact />
      {seg}
      <div className="card">
        <div className="flex" style={{ marginBottom: 8 }}>
          <h2 className="grow" style={{ marginBottom: 0 }}>
            {t('order.title', { inning: game.inning, half: t(game.isTop ? 'half.top' : 'half.bottom') })}
          </h2>
          {coachBtn}
          {!gameStarted && <button className="small" onClick={rebuildLineup}>{t('order.rebuild')}</button>}
        </div>
        {/* 参加メンバーは試合開始のときに決めるが、遅刻・早退があるので直せる必要がある。
            ここを直すと打順の自動セットとAIスタメン提案の対象も変わる */}
        {/* まだ打席が無いうちは、名簿を貼り付けて打順ごと組み直せる */}
        {!gameStarted && (
          <button className="small att-edit" style={{ marginBottom: 6 }} onClick={() => setPasteOpen(true)}>
            {t('paste.openLineup')}
          </button>
        )}
        {pasteOpen && <RosterPasteSheet game={game} onClose={() => setPasteOpen(false)} />}
        <button className="primary lc-open" onClick={() => setChange({ focus: null })}>
          {t('lc.open')}<span className="small">{t('lc.openSub')}</span>
        </button>
        <button className="small ghost att-edit" onClick={() => setAttOpen(true)}>
          {t('att.edit', { n: attendeesOf(game, state.players.filter((p) => !isArchived(p))).length })}
        </button>
        {attOpen && (
          <AttendanceSheet
            initial={game.attendees}
            confirmKey="att.save"
            onDone={(ids) => { dispatch({ type: 'SET_ATTENDEES', gameId: game.id, attendees: ids }); setAttOpen(false); }}
            onClose={() => setAttOpen(false)}
          />
        )}
        {/* 全員打ちを宣言したのに打順が足りていないとき。
            メンバーを後から足した・宣言より打順が短いままだった場合に効く */}
        {abShort > 0 && (
          <div className="warn-box mt8">
            {t('order.allBatShort', { n: abShort, size: allBatSize(game) })}
            <button
              className="small mt8"
              onClick={() => dispatch({ type: 'FILL_ALL_BAT_LINEUP', gameId: game.id })}
            >
              {t('order.allBatFill', { n: abShort })}
            </button>
          </div>
        )}
        {game.lineup.map((slot, i) => (
          <div className="row" key={slot.order}>
            <span className="rank-badge">{slot.order}</span>
            <MiniField player={playerById(slot.playerId)} />
            <div className="grow" onClick={() => setChange({ focus: slot.order })} role="button">
              <b>{nameOf(slot.playerId)}</b>
              <FitMark player={playerById(slot.playerId)} pos={slot.position} />
              <NameButton playerId={slot.playerId} game={game} className="pill" />
              {i === game.batterIndex && <span className="pill blue" style={{ marginLeft: 6 }}>{t('order.nextBatter')}</span>}
              {game.retiredPlayerIds.includes(slot.playerId) && <span className="pill amber" style={{ marginLeft: 6 }}>{t('order.reentry')}</span>}
            </div>
            {/* 隣と入れ替える。離れた枠へ動かすと間の枠が全部ずれるので、隣どうしだけ(繰り返せば届く) */}
            <div className="ord-move">
              <button className="small" disabled={i === 0} aria-label={t('order.up')} onClick={() => swapNow(slot.order, slot.order - 1)}>▲</button>
              <button className="small" disabled={i === game.lineup.length - 1} aria-label={t('order.down')} onClick={() => swapNow(slot.order, slot.order + 1)}>▼</button>
            </div>
            <select
              className={`small pg pg-${posGroup(slot.position)}`}
              style={{ width: 72 }}
              value={slot.position}
              onChange={(e) => dispatch({ type: 'SET_POSITION', gameId: game.id, order: slot.order, position: e.target.value })}
            >
              {POSITIONS.map((pos) => (
                <option key={pos} value={pos}>{positionLabel(pos, lang)}</option>
              ))}
            </select>
          </div>
        ))}
        <p className="small dim mt8">{t('order.rowHint')}</p>
        {swapMsg && (
          <div className="quick-toast" style={{ marginTop: 10 }}>
            <span>{t(swapMsg.moved ? 'order.swapped.moved' : 'order.swapped', { a: swapMsg.a, b: swapMsg.b, n: swapMsg.moved })}</span>
            <button className="small" onClick={() => { dispatch({ type: 'UNDO' }); setSwapMsg(null); }}>{t('simple.undo')}</button>
          </div>
        )}
      </div>

      <BenchCard game={game} />

      <DhCard game={game} />

      {game.retiredPlayerIds.length > 0 && (
        <div className="card">
          <h2>{t('order.retiredPlayers')}</h2>
          <div className="flex" style={{ flexWrap: 'wrap' }}>
            {game.retiredPlayerIds.map((id) => (
              <span key={id} className="pill">{nameOf(id)}</span>
            ))}
          </div>
        </div>
      )}

      {subSlot && <SubstituteSheet game={game} slot={subSlot} onClose={() => setSubSlot(null)} />}
      {change && <LineupChangeSheet game={game} focusOrder={change.focus} onClose={() => setChange(null)} />}
      {coachView}
    </div>
  );
}
