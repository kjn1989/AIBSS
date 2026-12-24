import React from 'react';
import { useT } from '../state/store.jsx';
import { lockedFor } from '../lib/baton.js';

// 進行中の試合の札。ホームと「スコア入力」のいちばん上に、同じ物を出す。
// 記録を引き継ぎに来た人は「スコア入力」から入る。新しい試合の長い入力欄の下に置いていたころは、
// 進行中の試合に気づかず、同じ試合をもう1つ作れてしまった
export default function LiveGameCard({ game, onOpen }) {
  const t = useT();
  const other = lockedFor(game); // ほかの端末が記録している
  return (
    <div className="card live-game-card" style={{ borderColor: 'var(--accent)' }}>
      <div className="flex">
        <span className="pill blue">{t('home.live')}</span>
        <span className="grow small dim">{game.date} vs {game.opponent || t('restab.opponentFallback')}</span>
      </div>
      <div className="hl-final" style={{ fontSize: 34, textAlign: 'center', margin: '8px 0' }}>
        {game.myScore} - {game.oppScore}
        <span className="small dim" style={{ marginLeft: 10 }}>
          {game.rules && game.inning > game.rules.innings ? t('home.extra') : ''}{t(game.isTop ? 'scoreboard.top' : 'scoreboard.bottom', { n: game.inning })}
        </span>
      </div>
      {other && <p className="small" style={{ textAlign: 'center', margin: '0 0 8px' }}>{t('baton.lockedTitle', { name: game.recorder?.name || t('baton.otherDevice') })}</p>}
      <button className="primary" style={{ width: '100%', minHeight: 56, fontSize: 18 }} onClick={onOpen}>
        {t(other ? 'home.openLive' : 'home.resume')}
      </button>
    </div>
  );
}
