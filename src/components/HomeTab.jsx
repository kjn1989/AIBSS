import React, { useState } from 'react';
import { useStore, useT } from '../state/store.jsx';
import { currentYear, labelOfYear, overseasSeasonStart, DEFAULT_YEAR_START_MONTH } from '../lib/year.js';
import { yearSummary } from '../lib/yearArchive.js';
import { kindOf, kindPatch, DEFAULT_ADULT_TYPE } from '../lib/editionKind.js';
import { rulesRegion, US_STARTS, presetById } from '../lib/rules.js';
import { guidePage } from '../lib/webOrigin.js';
import YearCloseView from './YearCloseView.jsx';
import HomeScreenCard from './HomeScreenCard.jsx';
import TeamSetupChecklist from './TeamSetupChecklist.jsx';
import { openPaste } from './JoinCard.jsx';
import { PracticeButton } from './Practice.jsx';
import ProvisionalNames from './ProvisionalNames.jsx';
import { realGames } from '../lib/model.js';

// ホーム: 「いま何をすればいいか」が一目で分かる入口に徹する。
// - 進行中の試合があれば最優先で「試合に戻る」
// - なければ「新しい試合を開始」
// - 直近の結果と通算成績をひと目で、詳細は各タブへの大きな導線で
// ランキング(タイトル)は成績タブへ、CSV取り込みは試合結果タブへ移設した。
export default function HomeTab({ onNavigate }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const [closingYear, setClosingYear] = useState(null);
  const games = realGames(state.games);
  const ongoing = games
    .filter((g) => g.status === 'ongoing')
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const finished = games
    .filter((g) => g.status === 'finished')
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.updatedAt || 0) - (a.updatedAt || 0));
  const firstRun = state.players.length === 0 && games.length === 0;
  // 既定は日本のアマチュア野球(草野球エディション=7回制90分)。日本語以外で
  // 開いている人には、そのままだと7回制で始まることが画面のどこにも出ていなかった。
  // ここで直せるようにして、直したら消える(押すまでは出続ける)。
  const lang = state.settings.lang || 'ja';
  // 7回制のまま進むのも正解なので、「7回でよい」を押したときは
  // 値が変わらない。押したことを別に覚えておかないとカードが消えない。
  const needsRegionSetup = lang !== 'ja'
    && !state.settings.regionSetupDone
    && state.settings.edition === '草野球'
    && kindOf(state.settings) === DEFAULT_ADULT_TYPE;
  const live = ongoing[0];

  // 年度が変わり、前年度に記録があって、まだ締めていなければ案内を出す。
  // 卒業フラグを立てる場所を「年に一度必ず通る所」に固定するための導線。
  const startMonth = state.settings.yearStartMonth || DEFAULT_YEAR_START_MONTH;
  const thisYear = currentYear(startMonth);
  const prevYear = thisYear - 1;
  const prevSummary = yearSummary(state.games, prevYear, startMonth);
  const showClose = prevSummary.games > 0
    && (state.settings.lastClosedYear ?? -1) < prevYear
    && state.settings.dismissedCloseYear !== prevYear;

  let w = 0, l = 0, d = 0;
  for (const g of finished) {
    if (g.myScore > g.oppScore) w += 1;
    else if (g.myScore < g.oppScore) l += 1;
    else d += 1;
  }

  const closeBanner = showClose && (
    <div className="year-banner">
      <b>{t('yc.banner', { year: labelOfYear(prevYear, state.settings) })}</b>
      <p>{t('yc.bannerDesc', {
        n: prevSummary.games, w: prevSummary.win, l: prevSummary.lose,
        next: labelOfYear(thisYear, state.settings),
      })}</p>
      <div className="flex">
        <button className="primary grow" onClick={() => setClosingYear(prevYear)}>{t('yc.open')}</button>
        <button className="grow" onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { dismissedCloseYear: prevYear } })}>
          {t('yc.dismiss')}
        </button>
      </div>
    </div>
  );

  const resultPill = (g) =>
    g.myScore > g.oppScore ? <span className="pill green">{t('home.w')}</span>
      : g.myScore < g.oppScore ? <span className="pill red">{t('home.l')}</span>
        : <span className="pill">{t('home.d')}</span>;

  const openGame = (g, tab) => {
    dispatch({ type: 'SELECT_GAME', id: g.id });
    onNavigate?.(tab);
  };

  return (
    <div>
      {closeBanner}
      {closingYear != null && <YearCloseView year={closingYear} onClose={() => setClosingYear(null)} />}
      {/* 最優先アクション: 試合に戻る or 試合を始める */}
      {live ? (
        <div className="card" style={{ borderColor: 'var(--accent)' }}>
          <div className="flex">
            <span className="pill blue">{t('home.live')}</span>
            <span className="grow small dim">{live.date} vs {live.opponent || t('restab.opponentFallback')}</span>
          </div>
          <div className="hl-final" style={{ fontSize: 34, textAlign: 'center', margin: '8px 0' }}>
            {live.myScore} - {live.oppScore}
            <span className="small dim" style={{ marginLeft: 10 }}>
              {live.rules && live.inning > live.rules.innings ? t('home.extra') : ''}{t(live.isTop ? 'scoreboard.top' : 'scoreboard.bottom', { n: live.inning })}
            </span>
          </div>
          <button
            className="primary"
            style={{ width: '100%', minHeight: 56, fontSize: 18 }}
            onClick={() => openGame(live, 'score')}
          >
            {t('home.resume')}
          </button>
        </div>
      ) : (
        <div className="card">
          <button
            className="primary"
            style={{ width: '100%', minHeight: 64, fontSize: 19 }}
            // 練習の途中で押したときは、練習の画面ではなく、新しい試合の画面を出す
            onClick={() => { if (state.games[state.currentGameId]?.practice) dispatch({ type: 'SELECT_GAME', id: null }); onNavigate?.('score'); }}
          >
            {t('home.newGame')}
          </button>
          <PracticeButton onStart={() => onNavigate?.('score')} />
          {state.players.length === 0 && (
            <div className="small dim mt8" style={{ textAlign: 'center' }}>
              <p>{t('home.registerHint')}</p>
              <button className="small mt8" onClick={() => onNavigate?.('settings')}>{t('home.registerBtn')}</button>
            </div>
          )}
        </div>
      )}

      {/* 代表の人から届いた文で参加する人の入口。ホーム画面に置いた Web版 と アプリ版 では、LINE のリンクを
          押してもブラウザのほうが開くので、最初の画面から貼り付けられるようにする */}
      {firstRun && !state.settings.officialTeamId && (
        <button className="paste-entry" style={{ width: '100%', marginBottom: 12 }} onClick={openPaste}>{t('notice.entry')}</button>
      )}
      {/* クラウドに登録したばかりの代表の人には、残りの準備(選手・送る文)をここにも出す */}
      {state.settings.officialTeamId && state.settings.officialRole === 'owner' && finished.length === 0 && (
        <TeamSetupChecklist teamId={state.settings.officialTeamId} home />
      )}
      <HomeScreenCard />

      {/* 名前がまだの選手(登録なしで始めた・交代でその場で入れた)。入れ忘れを残さない */}
      <ProvisionalNames game={live || null} />

      {/* 日本の既定のまま始めようとしている海外のチームに、1回だけ選ばせる。
          「設定を見に行け」ではなく、ここで押せば終わる形にする */}
      {needsRegionSetup && rulesRegion(lang) === 'us' && (
        <div className="card region-setup">
          <h2>{t('region.usTitle')}</h2>
          <p className="small">{t('region.usBody')}</p>
          <div className="region-pick">
            {US_STARTS.map((s) => (
              <button key={s.key} onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { ...s.patch, lastRulePresetId: s.preset, yearStartMonth: overseasSeasonStart(), abroad: true, regionSetupDone: true } })}>
                <b>{t(`region.us.${s.key}`)}</b>
                <span>{t('region.inn', { n: presetById(s.preset).rules.innings })}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {/* 英語の画面でも、日本にいるチームは日本のルールのまま。回数だけを聞く */}
      {needsRegionSetup && rulesRegion(lang) !== 'us' && (
        <div className="card region-setup">
          <h2>{t('region.title')}</h2>
          <p className="small">{t('region.body')}</p>
          <div className="grid2 mt8">
            <button
              className="primary"
              onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: kindPatch('草野球', 'shakaijin') })}
            >
              {t('region.nine')}
            </button>
            <button onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { adultType: DEFAULT_ADULT_TYPE, regionSetupDone: true } })}>
              {t('region.seven')}
            </button>
          </div>
          <p className="small dim mt8">{t('region.hint')}</p>
        </div>
      )}

      {/* はじめての方向け: 3ステップ+デモ */}
      {firstRun && (
        <div className="card">
          <h2>{t('home.firstTime')}</h2>
          <div className="row"><span className="rank-badge">1</span><span className="grow">{t('home.step1pre')}<b>{t('home.step1b')}</b>{t('home.step1post')}</span></div>
          <div className="row"><span className="rank-badge">2</span><span className="grow">{t('home.step2pre')}<b>{t('home.step2b')}</b>{t('home.step2post')}</span></div>
          <div className="row"><span className="rank-badge">3</span><span className="grow">{t('home.step3pre')}<b>{t('home.step3b')}</b>{t('home.step3post')}</span></div>
          <button className="mt12" style={{ width: '100%' }} onClick={() => dispatch({ type: 'LOAD_DEMO' })}>
            {t('home.demo')}
          </button>
          <p style={{ textAlign: 'center', margin: '6px 0 -8px' }}>
            <a className="text-link" href={`./${guidePage(lang)}`}>{t('app.guide')}</a>
          </p>
        </div>
      )}

      {/* 通算成績サマリー */}
      {finished.length > 0 && (
        <div className="card">
          <div className="flex">
            <h2 className="grow" style={{ marginBottom: 0 }}>{t('home.record')}</h2>
            <span style={{ fontSize: 22, fontWeight: 800 }}>
              {w}<span className="small dim">{t('home.w')}</span> {l}<span className="small dim">{t('home.l')}</span>{d > 0 && <> {d}<span className="small dim">{t('home.d')}</span></>}
            </span>
          </div>
        </div>
      )}

      {/* 直近の試合 */}
      {finished.length > 0 && (
        <div className="card">
          <h2>{t('home.recent')}</h2>
          {finished.slice(0, 3).map((g) => (
            <div className="row" key={g.id} role="button" onClick={() => openGame(g, 'result')}>
              <div className="grow">
                <b>vs {g.opponent || t('restab.opponentFallback')}</b>
                <div className="dim small">{g.date}{g.season ? `${t('sep.meta')}${g.season}` : ''}</div>
              </div>
              <span style={{ fontWeight: 800, marginRight: 6 }}>{g.myScore} - {g.oppScore}</span>
              {resultPill(g)}
            </div>
          ))}
        </div>
      )}

      {/* 主要機能への大きな導線 */}
      {games.length > 0 && (
        <div className="grid2">
          <button style={{ minHeight: 56 }} onClick={() => onNavigate?.('stats')}>{t('home.navStats')}</button>
          <button style={{ minHeight: 56 }} onClick={() => onNavigate?.('result')}>{t('home.navResults')}</button>
        </div>
      )}
    </div>
  );
}
