import React, { useEffect, useRef, useState } from 'react';
import { useStore, useT, usePlayerName } from '../state/store.jsx';
import { fetchLive, LIVE_LIMIT_MS } from '../lib/officialCloud.js';
import Scoreboard from './Scoreboard.jsx';
import Diamond from './Diamond.jsx';
import CurrentBatter from './CurrentBatter.jsx';
import FlowLine, { FlowNow, useGameFlow } from './LiveFlow.jsx';
import { useViewerCheer, CheerBar, CheerOverlay, CheerCounts, CheerTop, CheerPlayers, ViewerCount, playersFromLogs } from './Cheer.jsx';
import ScoreSheetView from './ScoreSheetView.jsx';
import GameBoxScore from './GameBoxScore.jsx';
import Sheet from './Sheet.jsx';
import { renderPlayLog, shownLogs } from '../lib/playLogText.js';
import { webBaseUrl } from '../lib/webOrigin.js';

// ログイン不要のライブ観戦ページ(?live=<トークン>)。読み取り専用。
// 数秒おきに live_view(supabase/live_share.sql) を呼んで、試合の最新の状態を表示する。
// 受け取った試合と選手はこのページのメモリにだけ置き、端末には保存しない(main.jsx で保存を止めている)。
const POLL_MS = 4000;
const RECENT = 15; // 最初に出すプレーの数。残りは押したら全部出る

// アプリの中で観戦の文を貼り付けて開いたとき(JoinCard.jsx)は、アプリへ戻る道を出す。
// ホーム画面に置いた Web版 と アプリ版 には、ブラウザの「戻る」が無い
const fromApp = () => new URLSearchParams(window.location.search).get('from') === 'app';
function BackToApp() {
  const t = useT();
  return fromApp() ? <button className="small" onClick={() => { window.location.href = './'; }}>{t('live.back')}</button> : null;
}

export default function LiveWatch({ token }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const nameOf = usePlayerName();
  const [info, setInfo] = useState(null); // { teamName, list, gameId }
  const [pick, setPick] = useState(null); // 見たい試合のid。null = 自動(進行中の最新)
  const [status, setStatus] = useState('connecting'); // connecting | on | error | stopped
  const [at, setAt] = useState(null);
  const [sheetOpen, setSheetOpen] = useState(false); // スコアシート(読み取り専用)
  const [boxOpen, setBoxOpen] = useState(false); // 両チームの成績(読み取り専用)
  const [allPlays, setAllPlays] = useState(false); // 1回からの全プレーを出しているか
  const last = useRef({ gameId: null, since: 0 });
  const pickRef = useRef(null);
  const missed = useRef(0); // 続けて失敗した回数
  const [weak, setWeak] = useState(false);
  pickRef.current = pick;

  // 2回ためしてもつながらないころに、リンクが壊れているのではなく電波のせいだと伝える
  useEffect(() => { const id = setTimeout(() => setWeak(true), POLL_MS * 2); return () => clearTimeout(id); }, []);

  useEffect(() => {
    let alive = true;
    let timer = null;
    const tick = async () => {
      try {
        const sel = pickRef.current;
        // とても遅い電波でもいつかは届くように、失敗するたびに待つ上限を延ばす(10秒 → 20秒 → 40秒)
        const limit = LIVE_LIMIT_MS * 2 ** Math.min(missed.current, 2);
        const res = await fetchLive(token, { game: sel, last: last.current.gameId, since: last.current.since }, limit);
        if (!alive) return;
        missed.current = 0;
        if (res?.error === 'not_found') { setStatus('stopped'); return; } // リンクが止められた。再試行しない
        setStatus('on');
        setAt(new Date());
        setInfo({ teamName: res.teamName, list: res.list || [], gameId: res.gameId });
        if (res.game) {
          last.current = { gameId: res.gameId, since: res.updatedAt || 0 };
          dispatch({ type: 'UPDATE_SETTINGS', patch: { teamName: res.teamName, edition: res.edition || state.settings.edition } });
          dispatch({ type: 'MERGE_REMOTE', games: [res.game], players: res.players || [] });
        }
      } catch {
        missed.current += 1;
        if (alive) setStatus((s) => (s === 'on' ? 'error' : s === 'connecting' ? 'connecting' : 'error'));
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // 別の試合を選んだら、すぐ取りに行く(次の周期を待たない)
  const choose = async (id) => {
    setPick(id);
    pickRef.current = id;
    last.current = { gameId: null, since: 0 };
    try {
      const res = await fetchLive(token, { game: id, last: null, since: 0 });
      if (res?.game) {
        last.current = { gameId: res.gameId, since: res.updatedAt || 0 };
        dispatch({ type: 'MERGE_REMOTE', games: [res.game], players: res.players || [] });
        setInfo({ teamName: res.teamName, list: res.list || [], gameId: res.gameId });
      }
    } catch { /* 次の周期で再試行される */ }
  };

  const liveGame = info?.gameId ? state.games[info.gameId] : null;
  const cheer = useViewerCheer(status === 'stopped' ? null : token, liveGame);
  const flow = useGameFlow(liveGame);

  if (status === 'stopped') {
    return (
      <div className="watch-view">
        <p className="big-note">{t('live.stopped')}</p>
        <BackToApp />
      </div>
    );
  }

  const game = info?.gameId ? state.games[info.gameId] : null;
  const ongoing = game?.status === 'ongoing';
  const others = (info?.list || []).filter((g) => g.id !== info?.gameId);
  const plays = game ? shownLogs(game) : [];

  return (
    <div className="watch-view">
      <header className="watch-header">
        <BackToApp />
        <h1>{info?.teamName ? `${info.teamName}${game?.opponent ? ` vs ${game.opponent}` : ''}` : t('live.title')}</h1>
        {/* 「ライブ」と観戦中の人数は縦に積む。横に並べると、チーム名が長いときに「ラ/イブ」と折れていた */}
        <div className="watch-badges">
          <span className={`pill ${status === 'on' ? (ongoing ? 'green' : '') : 'amber'}`}>
            {status !== 'on' ? t(status === 'error' ? 'live.reconnecting' : 'watch.connecting') : ongoing ? t('watch.live') : t('live.finished')}
          </span>
          <ViewerCount n={cheer.feed?.viewers} />
        </div>
      </header>

      {!game && (
        <p className="big-note">{t(status === 'on' ? 'watch.waitingData' : weak ? 'watch.weak' : 'watch.connecting')}</p>
      )}

      {game && (
        <>
          <Scoreboard game={game} />
          <FlowNow game={game} flow={flow} />
          <Diamond game={game} onBaseTap={() => {}} />
          <CurrentBatter game={game} />
          <FlowLine game={game} flow={flow} byLog={cheer.feed?.byLog || game.cheers?.byLog || null} />
          {/* 全プレー・全員の成績・スコアシートは、観戦する人にそのまま見せる(お金もログインも要らない) */}
          <div className="live-btns">
            <button className="live-sheet-btn" onClick={() => setBoxOpen(true)}>{t('live.box')}</button>
            <button className="live-sheet-btn" onClick={() => setSheetOpen(true)}>{t('live.scoresheet')}</button>
          </div>
          <div className="card">
            <h2>{t('watch.playLog')}</h2>
            {(allPlays ? [...plays] : plays.slice(-RECENT)).reverse().map((l) => (
              <div className="log-line" key={l.id}>
                <b>{t('score.logInning', { inning: l.inning, half: t(l.isTop ? 'half.top' : 'half.bottom') })}</b>{' '}
                {renderPlayLog(game, l, { lang, t, nameOf, edition: state.settings.edition })}
                <CheerCounts m={cheer.feed?.byLog[l.id]} />
              </div>
            ))}
            {game.playLogs.length === 0 && <div className="dim small">{t('score.noPlays')}</div>}
            {plays.length > RECENT && (
              <button className="small live-all" onClick={() => setAllPlays((v) => !v)}>
                {allPlays ? t('live.playsLess') : t('live.playsAll', { n: plays.length })}
              </button>
            )}
          </div>
        </>
      )}

      {/* 終わった試合は、記録係の端末が残した要約(統合した選手の名前にそろえてある)を優先する */}
      {/* 選手ごとのコインは、スタンプが付いたプレーから数え直す(統合した選手も、いまの名前で出る)。
          終わった試合は、記録係の端末が残した要約を使う */}
      {game && <CheerPlayers players={
        playersFromLogs(game, cheer.feed?.byLog)
        || (game.status === 'finished' && game.cheers && playersFromLogs(game, game.cheers.byLog))
        || cheer.feed?.players
      } />}
      {game && <CheerTop game={game} top={(game.status === 'finished' && game.cheers?.top) || cheer.feed?.top} />}
      {game && cheer.feed && ongoing && (
        <CheerBar token={token} game={game} wallet={cheer.feed.wallet} onSent={(s, cost) => { cheer.pushFloats([s]); if (cost) cheer.spend(cost); }} />
      )}
      <CheerOverlay floats={cheer.floats} hype={cheer.hype} />

      {sheetOpen && game && <ScoreSheetView game={game} readOnly onClose={() => setSheetOpen(false)} />}
      {boxOpen && game && (
        <Sheet title={t('live.boxTitle')} onClose={() => setBoxOpen(false)}>
          <GameBoxScore game={game} readOnly />
          <div className="sheet-actions">
            <button className="primary" onClick={() => setBoxOpen(false)}>{t('action.close')}</button>
          </div>
        </Sheet>
      )}

      {others.length > 0 && (
        <div className="card">
          <h2>{t('live.otherGames')}</h2>
          {others.map((g) => (
            <button key={g.id} className="live-game-row" onClick={() => choose(g.id)}>
              <span className="grow">
                <b>{g.date}</b> vs {g.opponent || '—'}
              </span>
              <span className="live-score">{g.myScore}-{g.oppScore}</span>
              <span className={`pill ${g.status === 'ongoing' ? 'green' : ''}`}>{g.status === 'ongoing' ? t('watch.live') : t('live.finished')}</span>
            </button>
          ))}
          {pick && (
            <button className="small mt8" onClick={() => { setPick(null); pickRef.current = null; last.current = { gameId: null, since: 0 }; }}>
              {t('live.backToLatest')}
            </button>
          )}
        </div>
      )}

      {/* 見ている人の中には、相手チームの人や、別のチームの人もいる。ここから自分のチームで始められる */}
      <section className="card live-cta">
        <b>{t('live.ctaTitle')}</b>
        <p className="small dim">{t('live.ctaBody')}</p>
        <a href={`${webBaseUrl()}?lang=${lang}`}>{t('live.ctaBtn')}</a>
      </section>

      <p className="small dim" style={{ textAlign: 'center', marginTop: 12 }}>
        {at ? t('live.updated', { time: at.toLocaleTimeString() }) : ''} {t('live.footer')}
      </p>
    </div>
  );
}
