import React, { useState } from 'react';
import { useStore, usePlayerName, useT } from '../state/store.jsx';
import { isDemo } from '../lib/model.js';
import GameTypeToggle from './GameTypeToggle.jsx';
import { computeHighlights, highlightShareText } from '../lib/highlights.js';
import { shareHighlightImage } from '../lib/shareImage.js';
import { GameProgressContent, LinescoreTable } from './GameProgressView.jsx';
import GameBoxScore from './GameBoxScore.jsx';
import OppNamePrompt from './OppNamePrompt.jsx';
import ProvisionalNames from './ProvisionalNames.jsx';
import OppPlayerView from './OppPlayerView.jsx';
import { PitchingGameManagement } from './PitchingTab.jsx';
import ScoreSheetView from './ScoreSheetView.jsx';
import FlowView from './FlowView.jsx';
import NewspaperView from './NewspaperView.jsx';
import ImportCsvView from './ImportCsvView.jsx';
import TournamentSummary from './TournamentSummary.jsx';
import CheerResult, { useCheerBackfill } from './CheerResult.jsx';
import { tournamentOf } from '../lib/tournament.js';
import { canShare, shareText, copyText } from '../lib/share.js';

// 過去試合のCSV取り込み(ホームから移設): 紙のスコアブック等を成績に取り込む入口
function ImportCard() {
  const t = useT();
  const [showImport, setShowImport] = useState(false);
  return (
    <div className="card">
      <h2>{t('restab.importTitle')}</h2>
      <p className="small dim" style={{ marginBottom: 8 }}>
        {t('restab.importDesc')}
      </p>
      <button style={{ width: '100%' }} onClick={() => setShowImport(true)}>
        {t('restab.importBtn')}
      </button>
      {showImport && <ImportCsvView onClose={() => setShowImport(false)} />}
    </div>
  );
}

// 試合レポート(ハイライト)カード。HighlightSheetと同じ内容をタブ内に埋め込む形で表示
function HighlightCard({ game }) {
  const { state } = useStore();
  const t = useT();
  const nameOf = usePlayerName();
  const lang = state.settings.lang || 'ja';
  const h = computeHighlights(game, nameOf, lang);
  const resultText = highlightShareText(game, h, lang);
  const teamName = state.settings.teamName || t('restab.teamFallback');
  const empty = !h.clutch && !h.topBatter && !h.topPitcher && h.extraBaseHits.length === 0;


  const share = async () => {
    if (canShare()) { await shareText({ title: t('restab.shareTitle'), text: resultText }); return; }
    if (await copyText(resultText)) window.alert(t('restab.copied'));
    else window.prompt(t('restab.copyPrompt'), resultText);
  };

  return (
    <div className="highlight-card">
      <div className="hl-score">
        <span className="hl-vs">{game.date} vs {game.opponent || t('restab.opponentFallback')}</span>
        <div className="hl-final">{game.myScore} - {game.oppScore}</div>
        <span className={`pill ${h.resultKey === 'win' ? 'green' : h.resultKey === 'lose' ? 'red' : ''}`}>
          {h.resultLabel}
        </span>
      </div>

      {/* スコアの直下に線分スコア(小型)。試合結果ページだけで流れが掴めるようにする */}
      <div className="hl-linescore"><LinescoreTable game={game} compact /></div>

      {h.clutch && (
        <div className="hl-row">
          <div className="hl-label">{t('restab.clutchLabel')}</div>
          <div className="hl-body">{h.clutch.label}</div>
        </div>
      )}
      {h.topBatter && (
        <div className="hl-row">
          <div className="hl-label">{t('restab.mvp')}</div>
          <div className="hl-body">
            {t('restab.mvpLine', {
              name: h.topBatter.name, h: h.topBatter.h, rbi: h.topBatter.rbi,
              hr: h.topBatter.hr ? t('restab.mvpHr', { hr: h.topBatter.hr }) : '',
            })}
          </div>
        </div>
      )}
      {h.topPitcher && (
        <div className="hl-row">
          <div className="hl-label">💪 {h.topPitcher.tag}</div>
          <div className="hl-body">{h.topPitcher.name} {h.topPitcher.line}</div>
        </div>
      )}
      {h.extraBaseHits.length > 0 && (
        <div className="hl-row">
          <div className="hl-label">{t('restab.highlights')}</div>
          {h.extraBaseHits.map((x, i) => <div className="hl-body" key={i}>{x}</div>)}
        </div>
      )}
      {empty && <p className="small dim">{t('restab.noHighlights')}</p>}

      <div className="grid2 mt12">
        <button className="primary" onClick={share}>{t('restab.shareText')}</button>
        <button onClick={() => shareHighlightImage(game, h, teamName)}>{t('restab.shareImage')}</button>
      </div>
    </div>
  );
}

// 一覧の日付。今年の試合は「12/20」だけにする(年まで書くと、相手の名前と点数が切れて読めない)
const shortDate = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || '');
  if (!m) return d || '';
  return `${Number(m[1]) === new Date().getFullYear() ? '' : `${m[1]}/`}${Number(m[2])}/${Number(m[3])}`;
};

export default function ResultTab() {
  const [oppKey, setOppKey] = useState(null); // 相手選手ページ(打球分布)
  const { state, dispatch } = useStore();
  const t = useT();
  const [showSheet, setShowSheet] = useState(false);
  // 試合の流れは、試合が終わってから振り返るもののほうが多い。
  // スコアシートを開かなくても、試合を選んだこの場所から直接見られるようにする
  const [showFlow, setShowFlow] = useState(false);
  const [showNewspaper, setShowNewspaper] = useState(false);
  const [editMeta, setEditMeta] = useState(false);
  // デモの試合は、本物のうしろに並べる(「デモ」と付く)。
  // 以前はここに出していなかったので、デモを入れても、流れの線も新聞もスコアシートも見られなかった
  const games = Object.values(state.games)
    .sort((a, b) => Number(isDemo(a)) - Number(isDemo(b)) || (b.updatedAt || 0) - (a.updatedAt || 0));
  const [gameId, setGameId] = useState(state.currentGameId || games[0]?.id || '');
  const game = state.games[gameId] || games[0];
  const knownSeasons = [...new Set(games.map((g) => g.season).filter(Boolean))];
  // 終わった試合の観戦の応援を、試合結果に残す(まだ残していない試合だけ)
  useCheerBackfill();

  if (!game) {
    return (
      <div>
        <div className="big-note">{t('restab.noGames')}</div>
        <ImportCard />
      </div>
    );
  }

  return (
    <div>
      <div className="card">
        <label className="small dim">{t('restab.selectGame')}</label>
        <select value={game.id} onChange={(e) => setGameId(e.target.value)}>
          {games.map((g) => (
            <option key={g.id} value={g.id}>
              {shortDate(g.date)} vs {g.opponent || t('restab.opponentFallback')} ({g.myScore}-{g.oppScore}){g.season ? ` [${g.season}]` : ''}{g.status === 'ongoing' ? t('restab.ongoing') : ''}{g.practice ? t('practice.label') : isDemo(g) ? t('restab.demo') : ''}
            </option>
          ))}
        </select>
        <div className="flex mt8">
          <span className="grow small dim">
            {game.season ? `📅 ${game.season}` : t('restab.seasonUnset')}
          </span>
          <button className="small" onClick={() => setEditMeta((v) => !v)}>{editMeta ? t('action.close') : t('restab.editMeta')}</button>
        </div>
        {editMeta && (
          <div className="mt8">
            <label className="small dim">{t('gamesetup.opponent')}</label>
            <input
              value={game.opponent || ''}
              onChange={(e) => dispatch({ type: 'UPDATE_GAME_META', id: game.id, patch: { opponent: e.target.value } })}
            />
            <label className="small dim mt8" style={{ display: 'block' }}>{t('score.reentry')}</label>
            <div className="toggle-row" style={{ marginBottom: 4 }}>
              <button
                className={!game.allowReentry ? 'active' : ''}
                onClick={() => dispatch({ type: 'UPDATE_GAME_META', id: game.id, patch: { allowReentry: false } })}
              >{t('score.reentryOff')}</button>
              <button
                className={game.allowReentry ? 'active' : ''}
                onClick={() => dispatch({ type: 'UPDATE_GAME_META', id: game.id, patch: { allowReentry: true } })}
              >{t('score.reentryOn')}</button>
            </div>
            <p className="small dim" style={{ marginTop: 0 }}>{t('score.reentryHint')}</p>
            <label className="small dim mt8" style={{ display: 'block' }}>{t('restab.date')}</label>
            <input
              type="date"
              value={game.date || ''}
              onChange={(e) => dispatch({ type: 'UPDATE_GAME_META', id: game.id, patch: { date: e.target.value } })}
            />
            <label className="small dim mt8" style={{ display: 'block' }}>{t('restab.seasonName')}</label>
            <input
              value={game.season || ''}
              onChange={(e) => dispatch({ type: 'UPDATE_GAME_META', id: game.id, patch: { season: e.target.value } })}
              placeholder={t('gamesetup.season.placeholder')}
              list="season-suggest-result"
            />
            {knownSeasons.length > 0 && (
              <datalist id="season-suggest-result">
                {knownSeasons.map((s) => <option key={s} value={s} />)}
              </datalist>
            )}
            {/* 既存の試合にも後から付けられるようにする。付けないまま貯まった試合を
                遡って仕分けられないと、種別を持たせた意味が半分になる */}
            <GameTypeToggle
              value={game.gameType || null}
              onChange={(v) => dispatch({ type: 'UPDATE_GAME_META', id: game.id, patch: { gameType: v } })}
            />
            <button
              className="ghost danger mt12"
              style={{ width: '100%' }}
              onClick={() => {
                if (!window.confirm(t('restab.deleteGameConfirm', { date: game.date, opp: game.opponent || t('restab.opponentFallback') }))) return;
                dispatch({ type: 'DELETE_GAME', id: game.id });
                setEditMeta(false);
                setGameId(games.find((g) => g.id !== game.id)?.id || '');
              }}
            >
              {t('restab.deleteGame')}
            </button>
          </div>
        )}
        <button className="mt8" style={{ width: '100%' }} onClick={() => setShowSheet(true)}>
          {t('restab.openSheet')}
        </button>
        <button className="mt8" style={{ width: '100%' }} onClick={() => setShowFlow(true)}>
          {t('ss.openFlow')}
        </button>
      </div>

      {/* この試合の大会(「AABC2026 第2戦」なら AABC2026)に2試合以上あれば、大会のまとめを出す */}
      {(() => {
        const name = tournamentOf(game.season);
        const list = name ? games.filter((g) => tournamentOf(g.season) === name)
          .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.startedAt || 0) - (b.startedAt || 0)) : [];
        if (list.length < 2) return null;
        return (
          <div className="card">
            <TournamentSummary games={list} title={name} onPick={setGameId} currentId={game.id} />
            <p className="small dim" style={{ margin: '8px 0 0' }}>{t('tour.statsHint')}</p>
          </div>
        );
      })()}

      <div className="section-title">{t('restab.report')}</div>
      <HighlightCard game={game} />
      <CheerResult game={game} />
      <button className="mt12" style={{ width: '100%', marginBottom: 12 }} onClick={() => setShowNewspaper(true)}>
        {t('restab.makeNewspaper')}
      </button>

      {/* 成績が目の前にあるこの場所で、相手選手名を聞く(入力の動機が最大になる場所) */}
      <ProvisionalNames game={game} />
      <OppNamePrompt game={game} />
      <GameBoxScore game={game} onOpenOpp={setOppKey} />
      {oppKey && <OppPlayerView oppKey={oppKey} onClose={() => setOppKey(null)} />}

      <div className="section-title">{t('restab.progress')}</div>
      {/* 線分スコアは上の試合レポートに出しているのでここでは省く */}
      <GameProgressContent game={game} editable showLinescore={false} />

      {(() => {
        const isCurrentOngoing = game.status === 'ongoing' && game.id === state.currentGameId;
        // 進行中: 継投UIつき。終了後でも登板記録があれば成績調整だけ出す。
        if (!isCurrentOngoing && game.pitchingRecords.length === 0) return null;
        return (
          <>
            <div className="section-title">{t('restab.pitching')}</div>
            <PitchingGameManagement game={game} manage={isCurrentOngoing} />
          </>
        );
      })()}

      <ImportCard />

      {showSheet && <ScoreSheetView game={game} onClose={() => setShowSheet(false)} />}
      {showFlow && <FlowView game={game} onClose={() => setShowFlow(false)} />}
      {showNewspaper && <NewspaperView game={game} onClose={() => setShowNewspaper(false)} />}
    </div>
  );
}
