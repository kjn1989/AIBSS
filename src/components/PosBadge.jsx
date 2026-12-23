import React from 'react';
import { posGroup, GROUP_COLOR, MINI_SPOTS, fitOf, FIT_MARK } from '../lib/posFit.js';
import { positionLabel } from '../lib/model.js';
import { useStore } from '../state/store.jsx';

// 選手の横に置く小さな守備位置アイコン。本来のポジションだけが球場の色で光り、
// サブで守れる位置は輪で出る。「この人はどこの人か」が文字を読まなくても分かる
export function MiniField({ player, size = 22, title }) {
  const lang = useStore().state.settings.lang || 'ja';
  const main = player?.position;
  const subs = player?.subPositions || [];
  if (!main && !subs.length) return <span className="mini-field none" style={{ width: size, height: size }} aria-hidden />;
  return (
    <svg className="mini-field" width={size} height={size} viewBox="0 0 40 40" role="img" aria-label={title || positionLabel(main, lang) || ''}>
      <path d="M2 14 Q20 -6 38 14 L20 38 Z" className="mf-grass" />
      <path d="M20 36 L29 25 L20 15 L11 25 Z" className="mf-dirt" />
      {Object.entries(MINI_SPOTS).map(([pos, [x, y]]) => {
        const c = GROUP_COLOR[posGroup(pos)];
        if (pos === main) return <circle key={pos} cx={x} cy={y} r={4.6} fill={c} stroke="#111" strokeWidth={1.2} />;
        if (subs.includes(pos)) return <circle key={pos} cx={x} cy={y} r={3.2} fill="none" stroke={c} strokeWidth={1.6} />;
        return <circle key={pos} cx={x} cy={y} r={1.2} className="mf-dot" />;
      })}
    </svg>
  );
}

// 置いた位置への適性の印(◎ 本来 / ○ サブ / △ それ以外)
export function FitMark({ player, pos }) {
  const f = fitOf(player, pos);
  if (!f) return null;
  return <span className={`fit-mark fit-${f}`} title={f}>{FIT_MARK[f]}</span>;
}

// 守備位置の札(球場の色)
export function PosChip({ pos, label, className = '' }) {
  const lang = useStore().state.settings.lang || 'ja';
  return <span className={`pos-g pg-${posGroup(pos)} ${className}`}>{label ?? positionLabel(pos, lang)}</span>;
}
