import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore, useT } from '../state/store.jsx';

// 交代を決めた直後の知らせ。読み返して違っていたら、その場で取り消せる。
// 草野球では交代を球審と相手チームに口頭で伝えるので、大きく見せる(読み上げる)画面も出せる。
const SHOW_MS = 12000;

export default function SubToast() {
  const { state, dispatch } = useStore();
  const t = useT();
  const [big, setBig] = useState(false);
  const sub = state.lastSub;
  const last = state.history[state.history.length - 1];
  // 次の操作(投球・打席…)をしたら下げる。そのあとの「取り消す」は別の操作を戻してしまう
  const live = !!sub && !!last && last.label === sub.by && last.gameId === sub.gameId;

  useEffect(() => { setBig(false); }, [sub?.at]);
  useEffect(() => {
    if (!sub || big) return undefined;
    if (!live) { dispatch({ type: 'DISMISS_SUB' }); return undefined; }
    const id = setTimeout(() => dispatch({ type: 'DISMISS_SUB' }), SHOW_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sub?.at, live, big]);

  if (!sub || (!live && !big)) return null;
  const game = state.games[sub.gameId];
  if (big) {
    return createPortal(
      <div className="sub-big" role="dialog" aria-label={t('sub.bigTitle')} onClick={() => { setBig(false); dispatch({ type: 'DISMISS_SUB' }); }}>
        <h2>{t('sub.bigTitle')}<small>{[state.settings.teamName, game && t(game.isTop ? 'scoreboard.top' : 'scoreboard.bottom', { n: game.inning })].filter(Boolean).join(t('sep.meta'))}</small></h2>
        {(sub.full || sub.lines).map((s, i) => <p key={i}>{s}</p>)}
        <span className="hint">{t('sub.bigHint')}</span>
      </div>,
      document.body,
    );
  }
  return (
    <div className="sub-toast" role="status">
      <div className="st-lines">{sub.lines.map((s, i) => <p key={i}>{s}</p>)}</div>
      <div className="st-row">
        <button onClick={() => dispatch({ type: 'UNDO' })}>{t('sub.undo')}</button>
        {/* 相手チームの交代は、こちらから球審に伝えるものではない */}
        {sub.full && <button onClick={() => setBig(true)}>{t('sub.show')}</button>}
        <button className="x" onClick={() => dispatch({ type: 'DISMISS_SUB' })}>{t('sub.close')}</button>
      </div>
    </div>
  );
}
