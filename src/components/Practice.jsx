import React, { useState } from 'react';
import { useStore, useT } from '../state/store.jsx';
import { practiceGame, practiceStep, wantsPractice, offerPractice } from '../lib/practice.js';
import Sheet from './Sheet.jsx';

// 練習を始める(途中の練習があれば、その続き)。always は、設定のようにいつでも出しておく所
export function PracticeButton({ onStart, always = false }) {
  const { state, dispatch } = useStore();
  const t = useT();
  if (!always && !wantsPractice(state)) return null;
  const going = !!practiceGame(state.games);
  return (
    <button className="practice-btn" onClick={() => { dispatch({ type: 'START_PRACTICE' }); onStart?.(); }}>
      {t(going ? 'practice.resume' : 'practice.start')}<span className="small">{t('practice.private')}</span>
    </button>
  );
}

function EndSheet({ game, onClose, onEnded }) {
  const { dispatch } = useStore();
  const t = useT();
  const end = (keep) => {
    if (keep && !window.confirm(t('practice.keepConfirm'))) return;
    offerPractice(false);
    dispatch({ type: 'END_PRACTICE', id: game.id, keep });
    if (keep) onClose(); else onEnded?.(); // 消したあとに「新しい試合」の画面が出ると、いま何かを始めるのかと迷う。ホームへ戻す
  };
  return (
    <Sheet title={t('practice.endTitle')} onClose={onClose}>
      <p>{t('practice.endBody')}</p>
      <button className="primary mt12" style={{ width: '100%', minHeight: 56 }} onClick={() => end(false)}>{t('practice.endDelete')}</button>
      <button className="mt8" style={{ width: '100%' }} onClick={() => end(true)}>{t('practice.endKeep')}</button>
      <div className="sheet-actions"><button onClick={onClose}>{t('practice.endCancel')}</button></div>
    </Sheet>
  );
}

// 練習の間、スコア画面の上に出す帯。「あなたが記録係です」の行の代わりに同じ場所へ出すので、縦には伸びない
export function PracticeBand({ game, onEnded }) {
  const t = useT();
  const [ending, setEnding] = useState(false);
  if (!game?.practice) return null;
  const step = practiceStep(game);
  return (
    <div className="practice-band">
      <div className="grow">
        <b>{t('practice.band')}</b>
        <span>{step ? t('practice.step', { n: step.n, of: step.of, what: t(`practice.do.${step.key}`) }) : t('practice.done')}</span>
      </div>
      <button className="small" onClick={() => setEnding(true)}>{t('practice.end')}</button>
      {ending && <EndSheet game={game} onClose={() => setEnding(false)} onEnded={onEnded} />}
    </div>
  );
}
