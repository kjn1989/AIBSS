import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useStore, useT, useCurrentGame, usePlayerName, isMyTeamBatting, currentBatter, currentOppBatter } from '../state/store.jsx';
import GameTypeToggle from './GameTypeToggle.jsx';
import { BatonLocked, BatonConflict, BatonMine } from './BatonPanel.jsx';
import { NameButton } from './ProvisionalNames.jsx';
import RosterPasteSheet from './RosterPasteSheet.jsx';
import Hint from './Hint.jsx';
import SimpleExtras, { ScoreOnlySheet } from './SimpleExtras.jsx';
import { proposeMoves } from '../lib/plays.js';
import { lockedFor, recorderName, saveRecorderName } from '../lib/baton.js';
import Scoreboard from './Scoreboard.jsx';
import Diamond from './Diamond.jsx';
import LockedView from './LockedView.jsx';
import LiveGameCard from './LiveGameCard.jsx';
import ShareStatus from './ShareStatus.jsx';
import { PracticeBand } from './Practice.jsx';
import { CheerStrip, CheerCounts, useCheerByLog } from './Cheer.jsx';
import { BatterStats, PitcherStats } from './CurrentBatter.jsx';
import PitchCounter from './PitchCounter.jsx';
import ResultPad from './ResultPad.jsx';
import PlaySheet from './PlaySheet.jsx';
import RunnerEventSheet from './RunnerEventSheet.jsx';
import { opponentTeams, lastOppRoster, normalizeName } from '../lib/matchup.js';
import Sheet from './Sheet.jsx';
import AttendanceSheet from './AttendanceSheet.jsx';
import HighlightSheet from './HighlightSheet.jsx';
import SubBoard from './SubBoard.jsx';
import { isVacant } from '../lib/battingOrder.js';
import DefenseConfirmSheet from './DefenseConfirmSheet.jsx';
import OppPitcherSheet from './OppPitcherSheet.jsx';
import { OppSubstituteSheet } from './OppOrderCard.jsx';
import { oppNameOf, oppPositionOf, oppHasName, oppPitcherLabel } from '../lib/oppBox.js';
import { renderPlayLog, shownLogs } from '../lib/playLogText.js';
import GameProgressView from './GameProgressView.jsx';
import { POSITIONS, OPP_LETTERS, resultCategory, multiOutLabel, positionLabel, attendeesOf, playablePlayers, autoLineupFrom, isSimpleGame, gameUntouched, realGames } from '../lib/model.js';
import { playLabel } from '../lib/voiceParser.js';
import { batterDrift } from '../lib/battersRebuild.js';
import { convertMemoToPlay, guessPlayFromMemo } from '../lib/gemini.js';
import { namesInGame } from '../lib/nameCloak.js';
import { canWriteCloud } from '../lib/officialCloud.js';
import { kindOf } from '../lib/editionKind.js';
import { presetById, presetGroups, presetLabel, rulesRegion, liveFromRules, describeRules, initialPresetIdFor, gameEndCheck, pitchLimitCheck, timeLimitCheck, lineupSlotsFor } from '../lib/rules.js';
import LiveRulesSheet from './LiveRulesSheet.jsx';
import FlowView from './FlowView.jsx';
import ScorerPicker from './ScorerPicker.jsx';
import TeamGapPicker from './TeamGapPicker.jsx';
import InningFlowSheet from './InningFlowSheet.jsx';
import EditPlaySheet from './EditPlaySheet.jsx';

// 投手名は6文字までを基準サイズで、長い名前(カタカナ等)はフォントを縮めて枠内に収める
function pitcherFont(name) {
  const len = [...(name || '')].length;
  if (len <= 6) return 16;
  if (len <= 8) return 13.5;
  if (len <= 10) return 12;
  return 10.5;
}

// ---- 直近の打席結果を「1. 左翼単打 2. 見逃し三振」のように並べる小さな履歴表示 ----
// 打者カードの小さなダイヤを押すと開く「どの塁？」。
// 小さいダイヤの塁は指より小さいので、大きな図で塁を選び直してもらう(打者カードの大きさは変えない)
function BasePickSheet({ game, onPick, onClose }) {
  const t = useT();
  const any = [1, 2, 3].some((b) => game.runners?.[b]);
  return (
    <Sheet title={t('basePick.title')} onClose={onClose}>
      <p className="small dim" style={{ marginTop: 0 }}>{t(any ? 'basePick.hint' : 'basePick.hintEmpty')}</p>
      <div className="base-pick">
        <Diamond game={game} onBaseTap={(b) => onPick(b)} />
      </div>
      <div className="sheet-actions"><button onClick={onClose}>{t('action.close')}</button></div>
    </Sheet>
  );
}

function AtBatHistory({ items, edition, lang }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="atbat-history">
      {items.map((it, i) => (
        <span className={`hist-chip ${resultCategory(it.result)}`} key={it.id}>
          {i + 1}. {playLabel(it.result, it.direction, it.outType, it.soType, edition, lang, { hitAngle: it.hitAngle, intentional: it.intentional })}
          {multiOutLabel(it.outsOnPlay || 0) && <span className="mini-badge"> ⚡</span>}
        </span>
      ))}
    </div>
  );
}

// ---- 相手投手/相手打者の左右を任意入力する小さなトグル(左右別スタッツ用) ----
// 記号(letter)ごとに R/L(打者は両=S)を game に保存。空=未設定は集計対象外。
function OppHandToggle({ game, which, letter, allowSwitch = false, compact = false }) {
  const { dispatch } = useStore();
  const t = useT();
  if (!letter) return null;
  const cur = (which === 'pitcher' ? game.oppPitcherHands : game.oppBatterHands)?.[letter] || '';
  const opts = allowSwitch ? ['R', 'L', 'S'] : ['R', 'L'];
  const set = (h) => dispatch({ type: 'SET_OPP_HAND', gameId: game.id, which, letter, hand: cur === h ? '' : h });
  const label = which === 'pitcher' ? t('score.handP') : t('score.handB');
  // compact: 打者名の幅を確保するため「打」の見出しを省いて詰める。
  // 選択式(3つ並べ)は初見でも分かるので形は変えない。
  return (
    <div className={`hand-inline${compact ? ' tight' : ''}`}>
      {!compact && <span className="small dim">{label}</span>}
      {opts.map((h) => (
        <button
          key={h}
          className={`hl-btn ${cur === h ? 'on' : ''}`}
          aria-label={t('score.handPick', { label, hand: t(`hand.${h}`) })}
          onClick={(e) => { e.stopPropagation(); set(h); }}
        >
          {t(`hand.${h}`)}
        </button>
      ))}
    </div>
  );
}

// ---- ルール選択の共有ロジック(試合作成/進行中の変更で共用) ----
const EMPTY_CUSTOM = { innings: '7', mercyAfter: '', mercyDiff: '', pitchPerGame: '', timeLimitMin: '' };

// presetId + customフォーム → rulesオブジェクト(またはnull)
function resolveRulesFrom(presetId, custom) {
  if (presetId === 'none') return null;
  if (presetId === 'custom') {
    const innings = Math.max(1, parseInt(custom.innings, 10) || 7);
    const after = parseInt(custom.mercyAfter, 10);
    const diff = parseInt(custom.mercyDiff, 10);
    const mercy = Number.isFinite(after) && Number.isFinite(diff) && after > 0 && diff > 0 ? [{ after, diff }] : [];
    const perGame = parseInt(custom.pitchPerGame, 10);
    const pitchLimit = Number.isFinite(perGame) && perGame > 0 ? { perGame, warnAt: Math.max(1, perGame - 10) } : null;
    const tl = parseInt(custom.timeLimitMin, 10);
    const timeLimitMin = Number.isFinite(tl) && tl > 0 ? tl : null;
    return { innings, mercy, pitchLimit, timeLimitMin };
  }
  return presetById(presetId)?.rules || null;
}

// rulesオブジェクト → カスタムフォームの初期値
function customFromRules(rules) {
  const base = rules || { innings: 7, mercy: [], pitchLimit: null, timeLimitMin: null };
  return {
    innings: String(base.innings || 7),
    mercyAfter: base.mercy?.[0] ? String(base.mercy[0].after) : '',
    mercyDiff: base.mercy?.[0] ? String(base.mercy[0].diff) : '',
    pitchPerGame: base.pitchLimit?.perGame ? String(base.pitchLimit.perGame) : '',
    timeLimitMin: base.timeLimitMin ? String(base.timeLimitMin) : '',
  };
}

// タイブレーク・守備人数・全員打ちを決めたかどうかの1行。何も決めていなければ空。
function liveSummary(live, t) {
  const parts = [];
  if (live.tiebreak) parts.push(t('lr.sum.tbOn', { n: live.tiebreak.fromInning, r: t(`lr.runner.${live.tiebreak.runners}`), o: t(`lr.order.${live.tiebreak.order}`) }));
  if (live.fieldCount && live.fieldCount !== 9) parts.push(t('lr.fc.title') + ' ' + t('lr.peopleN', { n: live.fieldCount }));
  if (live.allBat) parts.push(t('lr.ab.title') + ' ' + t('lr.peopleN', { n: live.allBat.size }));
  return parts.join(t('sep.meta'));
}

// ルール選択UI(プリセット選択+カスタム入力+説明)。作成時・変更時で共用。
function RulePicker({ presetId, custom, live, edition, onPresetChange, setCustom, allowReentry, setAllowReentry }) {
  const t = useT();
  const { state } = useStore();
  const lang = state.settings.lang || 'ja';
  const rules = resolveRulesFrom(presetId, custom);
  return (
    <>
      {setAllowReentry && (
        <>
          <label className="small dim" style={{ display: 'block' }}>{t('score.reentry')} <Hint>{t('score.reentryHint')}</Hint></label>
          <div className="toggle-row" style={{ marginBottom: 10 }}>
            <button className={!allowReentry ? 'active' : ''} onClick={() => setAllowReentry(false)}>{t('score.reentryOff')}</button>
            <button className={allowReentry ? 'active' : ''} onClick={() => setAllowReentry(true)}>{t('score.reentryOn')}</button>
          </div>
        </>
      )}
      <label className="small dim" style={{ display: 'block' }}>{t('score.rules')}</label>
      <select value={presetId} onChange={(e) => onPresetChange(e.target.value)}>
        {presetGroups(rulesRegion(lang)).map((g) => (
          <optgroup key={g.key} label={t(`score.rulesGroup.${g.key}`)}>
            {g.presets.map((p) => (
              <option key={p.id} value={p.id}>{presetLabel(p, lang)}{g.key !== 'jp' || p.edition === edition ? '' : ` (${t(`edition.${p.edition}`)})`}</option>
            ))}
          </optgroup>
        ))}
        <option value="custom">{t('score.rulesCustom')}</option>
        <option value="none">{t('score.rulesNone')}</option>
      </select>
      {presetId === 'custom' && (
        <div className="mt8">
          <div className="grid3">
            <div>
              <label className="small dim">{t('score.innings')}</label>
              <input type="number" inputMode="numeric" value={custom.innings} onChange={(e) => setCustom({ ...custom, innings: e.target.value })} />
            </div>
            <div>
              <label className="small dim">{t('score.mercyAfter')}</label>
              <input type="number" inputMode="numeric" placeholder={t('score.none')} value={custom.mercyAfter} onChange={(e) => setCustom({ ...custom, mercyAfter: e.target.value })} />
            </div>
            <div>
              <label className="small dim">{t('score.mercyDiff')}</label>
              <input type="number" inputMode="numeric" placeholder={t('score.none')} value={custom.mercyDiff} onChange={(e) => setCustom({ ...custom, mercyDiff: e.target.value })} />
            </div>
          </div>
          <div className="grid2 mt8">
            <div>
              <label className="small dim">{t('score.pitchLimitField')}</label>
              <input type="number" inputMode="numeric" placeholder={t('score.egPitch')} value={custom.pitchPerGame} onChange={(e) => setCustom({ ...custom, pitchPerGame: e.target.value })} />
            </div>
            <div>
              <label className="small dim">{t('score.timeLimitField')}</label>
              <input type="number" inputMode="numeric" placeholder={t('score.egTime')} value={custom.timeLimitMin} onChange={(e) => setCustom({ ...custom, timeLimitMin: e.target.value })} />
            </div>
          </div>
        </div>
      )}
      <p className="small dim mt8">
        {describeRules(rules ? { ...rules, ...live } : null, lang)}
        {presetId !== 'none' && <Hint>{t('score.rulesNote')}</Hint>}
      </p>
    </>
  );
}

// ---- 試合セットアップ(試合がない/選択されていないとき) ----
function GameSetup() {
  const { state, dispatch } = useStore();
  const t = useT();
  const [opponent, setOpponent] = useState('');
  const [isHome, setIsHome] = useState(false);
  const [homeLater, setHomeLater] = useState(false); // 先攻・後攻は試合直前に決める
  const [season, setSeason] = useState('');
  const [gameType, setGameType] = useState(null); // 公式戦/練習試合。既定は未指定
  const edition = state.settings.edition || '草野球';
  // ルール選択: 前回の選択を記憶(ただしエディションが一致する場合のみ)。初回はエディションの既定プリセット
  const [presetId, setPresetId] = useState(() => initialPresetIdFor(
    state.settings.lastRulePresetId, edition, kindOf(state.settings), rulesRegion(state.settings.lang || 'ja'),
  ));
  const [custom, setCustom] = useState(EMPTY_CUSTOM);
  // リエントリー(再出場)を認める試合か。前回の選択を初期値にする
  const [allowReentry, setAllowReentry] = useState(!!state.settings.lastAllowReentry);
  // 記録員(スコアラー)。流れタグの読みを積み上げる相手なので、試合ごとに決める。
  // 前回と同じ人が付けることがほとんどなので、前回の人を初期値にする
  const [scorerId, setScorerId] = useState(state.settings.lastScorerId || null);
  // 相手との力の差。既定は互角で、そのときは何も変わらない
  const [teamGap, setTeamGap] = useState('even');
  // 記録のしかた(かんたん/くわしく)。前回の選択を覚える
  // どちらが合うかはチームと試合で違うので、最初は決めつけずに選んでもらう(null = まだ選んでいない)
  const [recordMode, setRecordMode] = useState(state.settings.lastRecordMode || null);
  const simple = recordMode === 'simple';
  // 選ばずに「試合開始」を押した人を、選ぶ所まで連れて行く。押せないボタンにしておくと、理由を書いた文は
  // 画面の外にあって、何が足りないのか分からないまま止まってしまう
  const modeRef = useRef(null);
  const [askMode, setAskMode] = useState(false);
  const pressStart = () => {
    if (!recordMode) {
      setAskMode(true);
      modeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    // 選手が1人も登録されていなければ「今日のメンバー」を選ぶ意味が無いので、通さずに始める
    if (state.players.length > 0) setAtt(true); else startGame(null);
  };
  // クラウドでほかの端末とつながっているチームでは、記録係の名前が相手の画面に出る(lib/baton.js)
  const cloudLinked = !!state.cloudStatus && state.cloudStatus !== 'off';
  const [myName, setMyName] = useState(recorderName());
  const ongoing = realGames(state.games).filter((g) => g.status === 'ongoing' && !g.id.startsWith('demo-')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  // 既存試合で使われたシーズン名(サジェスト用)
  const knownSeasons = [...new Set(realGames(state.games).map((g) => g.season).filter(Boolean))];
  // 過去の対戦相手。自由入力の表記ゆれで対戦成績が分断されるので、入口で選ばせる
  const allGames = realGames(state.games);
  const pastOpponents = opponentTeams(allGames);
  const recall = lastOppRoster(allGames, opponent);
  const [carryOver, setCarryOver] = useState(true);
  const [att, setAtt] = useState(false); // 「今日のメンバー」を開いているか
  // タイブレーク・守備人数・全員打ちは試合前に決めておける(当日その場で変わったら試合中にも変えられる)
  // ソフトボールの型は、延長のタイブレークまで決まっているので、選んだ型の中身から始める
  const [live, setLive] = useState(() => liveFromRules(presetById(presetId)?.rules));
  const [liveOpen, setLiveOpen] = useState(false);
  const matched = pastOpponents.find((o) => o.key === normalizeName(opponent));

  const onPresetChange = (id) => {
    setPresetId(id);
    // カスタム選択時は、直前のプリセット内容を初期値として引き継ぐ
    if (id === 'custom') setCustom(customFromRules(presetById(presetId)?.rules));
    else setLive(liveFromRules(presetById(id)?.rules));
  };

  // 参加メンバーを決めてから試合を作る。ここを通らないと開始しない。
  // 登録選手が全員来るわけではないので、居ない人を含んだまま打順を組むと
  // 自動セットにもAIスタメン提案にも欠席者が出てくる
  const startGame = (attendees) => {
    saveRecorderName(myName); // CREATE_GAME がこの名前で最初の記録係を決める
    dispatch({
      type: 'CREATE_GAME',
      payload: {
        // 表記ゆれを入口で止める: 過去に対戦した相手なら、その書き方に揃える
        opponent: matched ? matched.name : opponent.trim(),
        isHome: homeLater ? false : isHome, homeUndecided: homeLater, season: season.trim(), rules: { ...resolveRulesFrom(presetId, custom), ...live }, allowReentry,
        attendees, gameType, recordMode,
        // かんたん記録では画面に出していない項目。前回の値が黙って入らないよう既定に戻す
        scorerId: simple ? null : scorerId, teamGap: simple ? 'even' : teamGap,
        oppRoster: carryOver && recall ? recall : null,
      },
    });
    // 次の試合でも同じ設定から始められるよう、選択を覚えておく
    dispatch({ type: 'UPDATE_SETTINGS', patch: { lastRulePresetId: presetId, lastAllowReentry: allowReentry, lastRecordMode: recordMode, ...(simple ? {} : { lastScorerId: scorerId }) } });
  };

  return (
    <div>
      {ongoing.length > 0 && <LiveGameCard game={ongoing[0]} onOpen={() => dispatch({ type: 'SELECT_GAME', id: ongoing[0].id })} />}
      {ongoing.length > 1 && (
        <div className="card">
          <h2>{t('gamesetup.resume.title')}</h2>
          {ongoing.slice(1).map((g) => (
            <div className="row" key={g.id}>
              <div className="grow">
                <div>{g.date} {t('gamesetup.resume.vs')} {g.opponent || t('gamesetup.opponent.fallback')}</div>
                <div className="dim">{g.myScore}-{g.oppScore} {t(g.isTop ? 'scoreboard.top' : 'scoreboard.bottom', { n: g.inning })}</div>
              </div>
              <button className="small primary" onClick={() => dispatch({ type: 'SELECT_GAME', id: g.id })}>{t('gamesetup.resume.button')}</button>
            </div>
          ))}
        </div>
      )}
      <div className="card">
        <h2>{t('gamesetup.title')}</h2>
        <label className="small dim">{t('mode.label')}</label>
        <div className={`mode-pick${askMode && !recordMode ? ' ask' : ''}`} ref={modeRef}>
          {['simple', 'detail'].map((m) => (
            <button
              key={m}
              type="button"
              className={`mode-opt${recordMode === m ? ' sel' : ''}`}
              aria-pressed={recordMode === m}
              onClick={() => setRecordMode(m)}
            >
              <b>{t(`mode.${m}`)}</b>
              <span>{t(`mode.${m}Hint`)}</span>
            </button>
          ))}
        </div>
        {askMode && !recordMode && <p className="mode-ask" role="alert">{t('mode.ask')}</p>}
        <p className="small dim" style={{ marginTop: 0 }}>{t('mode.pickHint')}</p>
        <label className="small dim">{t('gamesetup.opponent')}</label>
        <input value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder={t('gamesetup.opponent.placeholder')} />
        {pastOpponents.length > 0 && !matched && (
          <div className="opp-chips">
            <span className="small dim">{t('opp.recent')}</span>
            {pastOpponents.slice(0, 6).map((o) => (
              <button key={o.key} className="small ghost" onClick={() => setOpponent(o.name)}>{o.name}</button>
            ))}
          </div>
        )}
        {matched && (
          <div className="opp-recall">
            <b>{t('opp.known', { name: matched.name, n: matched.games + 1 })}</b>
            {recall ? (
              <label className="opp-recall-row">
                <input type="checkbox" checked={carryOver} onChange={(e) => setCarryOver(e.target.checked)} />
                <span>
                  {t('opp.recall', { date: recall.fromDate })}
                  <i>
                    {recall.namedCount > 0 ? t('opp.recallNames', { n: recall.namedCount }) : t('opp.recallNone')}
                  </i>
                </span>
              </label>
            ) : null}
            {recall && carryOver && <p className="small dim" style={{ margin: '6px 0 0' }}>{t('opp.recallHint')}</p>}
          </div>
        )}
        <label className="small dim mt8" style={{ display: 'block' }}>{t('gamesetup.season')}</label>
        <input
          value={season}
          onChange={(e) => setSeason(e.target.value)}
          placeholder={t('gamesetup.season.placeholder')}
          list="season-suggest"
        />
        {knownSeasons.length > 0 && (
          <datalist id="season-suggest">
            {knownSeasons.map((s) => <option key={s} value={s} />)}
          </datalist>
        )}
        <GameTypeToggle value={gameType} onChange={setGameType} />
        <div className="toggle-row mt12">
          <button className={!homeLater && !isHome ? 'active' : ''} onClick={() => { setIsHome(false); setHomeLater(false); }}>{t('gamesetup.first')}</button>
          <button className={!homeLater && isHome ? 'active' : ''} onClick={() => { setIsHome(true); setHomeLater(false); }}>{t('gamesetup.second')}</button>
          <button className={homeLater ? 'active' : ''} onClick={() => setHomeLater(true)}>{t('gamesetup.homeLater')}</button>
        </div>
        {homeLater && <p className="small dim" style={{ margin: '-6px 0 12px' }}>{t('gamesetup.homeLaterHint')}</p>}

        <RulePicker
          presetId={presetId} custom={custom} edition={edition}
          // くわしく付けるときは、すぐ下の「試合中のルール」に同じことが出るので、ここでは繰り返さない
          live={recordMode === 'detail' ? liveFromRules(null) : live}
          onPresetChange={onPresetChange} setCustom={setCustom}
          allowReentry={allowReentry} setAllowReentry={recordMode === 'detail' ? setAllowReentry : null}
        />

        {/* かんたん記録では、決めなくても試合が成り立つものは出さない
            (タイブレーク等は試合中の「ルールを決める」からいつでも決められる) */}
        {recordMode === 'detail' && (
          <>
            <button className="mt8" style={{ width: '100%' }} onClick={() => setLiveOpen(true)}>
              {t('lr.open')}
            </button>
            <p className="small dim mt8">{liveSummary(live, t)}</p>

            <label className="small dim mt12" style={{ display: 'block' }}>{t('scorer.label')}</label>
            <ScorerPicker value={scorerId} onChange={setScorerId} />

            <label className="small dim mt12" style={{ display: 'block' }}>{t('gap.label')}</label>
            <TeamGapPicker value={teamGap} onChange={setTeamGap} />
          </>
        )}

        {cloudLinked && (
          <>
            <label className="small dim mt12" style={{ display: 'block' }}>{t('baton.yourName')}</label>
            <input value={myName} onChange={(e) => setMyName(e.target.value)} placeholder={t('baton.yourNamePh')} maxLength={20} />
            <p className="small dim mt8">{t('baton.setupHint')}</p>
          </>
        )}

        <button className="primary" style={{ width: '100%' }} onClick={pressStart}>
          {t('gamesetup.start')}
        </button>
        {!recordMode && <p className="small dim mt8" style={{ textAlign: 'center' }}>{t('mode.needPick')}</p>}
      </div>

      {liveOpen && (
        <LiveRulesSheet
          draft={live}
          regulationInnings={resolveRulesFrom(presetId, custom)?.innings}
          onDraft={(next) => setLive({ tiebreak: next.tiebreak, fieldCount: next.fieldCount, allBat: next.allBat })}
          onClose={() => setLiveOpen(false)}
        />
      )}

      {att && (
        <AttendanceSheet
          onDone={(ids) => { setAtt(false); startGame(ids); }}
          onClose={() => setAtt(false)}
        />
      )}
    </div>
  );
}

// ---- 打者変更シート ----
function BatterSheet({ game, onClose, onPinchHitter }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const nameOf = usePlayerName();
  return (
    // 「代打を送る」と「実際の打者に合わせる」は、やることも記録への影響も別物。
    // 混ぜて並べると、打者を合わせたいだけの人が交代を記録してしまう。
    <Sheet title={t('sheet.batterTitle')} onClose={onClose}>
      <div className="section-title">{t('sheet.subSection')}</div>
      <button className="primary" style={{ width: '100%' }} onClick={onPinchHitter}>
        {t('sheet.pinchHitter', { name: nameOf(currentBatter(game)?.playerId) })}
      </button>
      <p className="small dim mt8">{t('sheet.subNote')}</p>

      <div className="section-title">{t('sheet.alignSection')}</div>
      <p className="small dim" style={{ marginTop: -4 }}>{t('sheet.alignNote')}</p>
      {game.lineup.map((slot, i) => (
        <div className="row" key={slot.order}>
          <span className="rank-badge">{slot.order}</span>
          <span className="grow">{isVacant(slot) ? <s className="dim">{nameOf(slot.playerId)}</s> : nameOf(slot.playerId)} <span className="dim small">{isVacant(slot) ? t('sb.tag.skip') : positionLabel(slot.position, lang)}</span></span>
          <button
            disabled={isVacant(slot)}
            className={`small ${i === game.batterIndex ? 'primary' : ''}`}
            onClick={() => {
              dispatch({ type: 'SET_BATTER_INDEX', gameId: game.id, index: i });
              onClose();
            }}
          >
            {i === game.batterIndex ? t('score.atBatNow') : t('score.thisBatter')}
          </button>
        </div>
      ))}
    </Sheet>
  );
}

// ---- 相手打者変更シート(記号A〜Zで管理) ----
function OppBatterSheet({ game, onClose, onPinchHitter }) {
  const { dispatch } = useStore();
  const t = useT();
  const current = currentOppBatter(game);
  return (
    <Sheet title={t('sheet.batterTitle')} onClose={onClose}>
      <div className="section-title">{t('sheet.subSection')}</div>
      <button className="primary" style={{ width: '100%' }} onClick={onPinchHitter}>
        {t('score.oppPinchHit', { letter: current?.letter })}
      </button>
      <p className="small dim mt8">{t('sheet.subNote')}</p>

      <div className="section-title">{t('sheet.alignSection')}</div>
      <p className="small dim" style={{ marginTop: -4 }}>{t('sheet.alignNote')}</p>
      {game.oppLineup.map((slot, i) => (
        <div className="row" key={slot.order}>
          <span className="rank-badge">{slot.order}</span>
          <span className="grow">
            {oppNameOf(game, slot.letter)}
            {oppHasName(game, slot.letter) && <span className="dim small"> {slot.letter}</span>}
            {isVacant(slot) ? <span className="dim small"> {t('sb.tag.skip')}</span>
              : oppPositionOf(game, slot.letter) && <span className="dim small"> {oppPositionOf(game, slot.letter)}</span>}
          </span>
          <button
            disabled={isVacant(slot)}
            className={`small ${i === game.oppBatterIndex ? 'primary' : ''}`}
            onClick={() => {
              dispatch({ type: 'OPP_SET_BATTER_INDEX', gameId: game.id, index: i });
              onClose();
            }}
          >
            {i === game.oppBatterIndex ? t('score.atBatNow') : t('score.thisBatter')}
          </button>
        </div>
      ))}
    </Sheet>
  );
}

// ---- スコア手動修正シート(回を指定して±。事後編集で点差が狂ったときの帳尻合わせ用) ----
// スコア入力中の修正。得点の増減だけでなく、打席の記録そのものも直せるようにする。
// 打席の直し方はスコアシート側で既に決めてある(回の流れ → その打席を直す)ので、
// ここでは同じ画面を開く。修正のやり方を2通り作らない。
function ScoreAdjustSheet({ game, onClose, onOpenFlow }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const [inning, setInning] = useState(game.inning);
  const myName = state.settings.teamName || t('restab.teamFallback');
  const oppName = game.opponent || t('restab.opponentFallback');
  const ls = game.linescore?.[String(inning)] || { my: 0, opp: 0 };

  const adjust = (team, delta) => dispatch({ type: 'ADJUST_SCORE', gameId: game.id, team, inning, delta });

  return (
    <Sheet title={t('score.adjustTitle')} onClose={onClose}>
      <p className="small dim">{t('score.adjustHint')}</p>
      <div className="section-title">{t('score.targetInning')}</div>
      <div className="grid3">
        {Array.from({ length: Math.max(9, game.inning) }, (_, i) => i + 1).map((i) => (
          <button key={i} className={`small ${inning === i ? 'primary' : ''}`} onClick={() => setInning(i)}>
            {t('score.inningN', { n: i })}
          </button>
        ))}
      </div>
      {/* 打席の記録を直す。回の流れには打席も交代も起きた順に並んでいる */}
      <button className="mt12" style={{ width: '100%' }} onClick={() => onOpenFlow(inning)}>
        {t('score.fixPlays', { n: inning })}
      </button>
      <p className="small dim mt8">{t('score.fixPlaysHint')}</p>

      <div className="section-title">{t('score.adjustRuns')}</div>
      {[['my', myName, ls.my, game.myScore], ['opp', oppName, ls.opp, game.oppScore]].map(([team, name, innScore, total]) => (
        <div className="flex mt12" key={team}>
          <span className="grow">{name} <span className="dim small">{t('score.adjustDetail', { inning, runs: innScore, total })}</span></span>
          <div className="stepper">
            <button onClick={() => adjust(team, -1)}>−</button>
            <span className="val">{innScore}</span>
            <button onClick={() => adjust(team, +1)}>＋</button>
          </div>
        </div>
      ))}
      <div className="sheet-actions">
        <button className="primary" onClick={onClose} style={{ width: '100%' }}>{t('action.close')}</button>
      </div>
    </Sheet>
  );
}

// ---- その他(記述式メモ)シート: 判断に迷うプレイを文章で残す / AIで正式記録へ変換 ----
// #5: Geminiがメモを解釈して CONFIRM_PLAY の候補(result/direction/outType/batterTo)を返し、
// onConvert経由でPlaySheetに下書きとして流し込む。最終確定は必ず人間が行う。
// APIキー未設定/オフライン時はキーワード規則(guessPlayFromMemo)でフォールバック。
function NoteSheet({ game, onClose, onConvert }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const nameOf = usePlayerName();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [cands, setCands] = useState(null);
  const [err, setErr] = useState('');
  const apiKey = state.settings.geminiApiKey;

  // 状況は塁の在/不在のみ(名前を送らない)。走者の動きは塁番号で返るため十分。
  const situation = () => {
    const r = (b) => (game.runners[b] ? 'あり' : 'なし');
    return `${game.inning}回${game.isTop ? '表' : '裏'} / アウト${game.outs} / 走者: 一塁=${r(1)}, 二塁=${r(2)}, 三塁=${r(3)}`;
  };

  const convert = async () => {
    setErr(''); setBusy(true);
    try {
      if (apiKey && navigator.onLine) {
        const res = await convertMemoToPlay({ apiKey, memo: text.trim(), situation: situation(), names: namesInGame(state.players, game) });
        if (res?.error) { setErr(res.error + t('score.noteErrFallback')); const g = guessPlayFromMemo(text); setCands(g ? [g] : []); }
        else setCands(res?.candidates || []);
      } else {
        const g = guessPlayFromMemo(text);
        setCands(g ? [g] : []);
        if (!g) setErr(t('score.noteErrNoGuess'));
      }
    } catch (e) {
      setErr(t('score.noteErrFail') + (e?.message || ''));
    } finally { setBusy(false); }
  };

  return (
    <Sheet title={t('score.noteTitle')} onClose={onClose}>
      <p className="small dim">
        {t('score.noteDesc')}
      </p>
      <textarea
        className="note-input" rows={3} value={text}
        onChange={(e) => { setText(e.target.value); setCands(null); }}
        placeholder={t('score.notePlaceholder')} autoFocus
      />
      {err && <div className="warn-box mt8">{err}</div>}
      {cands && cands.length > 0 && (
        <div className="mt8">
          <div className="section-title">{t('score.noteCandidates')}</div>
          {cands.map((c, i) => (
            <button key={i} className="cand-row" onClick={() => onConvert(c)}>
              <b>{playLabel(c.result, c.direction, c.outType, c.soType, state.settings.edition, state.settings.lang || 'ja', { hitAngle: c.hitAngle, intentional: c.intentional })}</b>
              {typeof c.confidence === 'number' && <span className="pill small">{Math.round(c.confidence * 100)}%</span>}
              {c.why && <span className="small dim">{c.why}</span>}
            </button>
          ))}
        </div>
      )}
      {cands && cands.length === 0 && !err && <div className="small dim mt8">{t('score.noteNoCandidates')}</div>}
      <div className="sheet-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
        <button className="ghost" onClick={onClose}>{t('action.close')}</button>
        <button disabled={!text.trim()} onClick={() => { dispatch({ type: 'ADD_NOTE', gameId: game.id, text: text.trim() }); onClose(); }}>
          {t('score.noteSaveOnly')}
        </button>
        <button className="primary" disabled={!text.trim() || busy} onClick={convert}>
          {busy ? t('score.noteConverting') : t('score.noteConvert', { simple: apiKey ? '' : t('score.noteSimpleSuffix') })}
        </button>
      </div>
    </Sheet>
  );
}

// ---- 三振確認カード(2ストライク後のストライクで自動表示) ----
function StrikeoutSheet({ game, batterName, initialSoType, onClose, onFurinige }) {
  const { dispatch } = useStore();
  const t = useT();
  const [soType, setSoType] = useState(initialSoType || 'swinging');

  const confirmOut = () => {
    dispatch({
      type: 'CONFIRM_PLAY',
      gameId: game.id,
      batterName: batterName || '',
      payload: { result: 'so', soType, moves: [], batterTo: 'out' },
    });
    onClose();
  };

  const undoPitch = () => {
    dispatch({ type: 'REMOVE_LAST_PITCH', gameId: game.id });
    onClose();
  };

  return (
    <Sheet title={t('score.soTitle')} onClose={onClose}>
      <div className="confirm-card" style={{ marginBottom: 0, border: 'none', padding: 6 }}>
        <div className="q">{batterName ? t('score.soConfirmYou', { name: batterName }) : t('score.soConfirmOpp')}</div>
        <div className="grid2">
          <button className={soType === 'swinging' ? 'primary' : ''} onClick={() => setSoType('swinging')}>
            {t('soType.swinging')}
          </button>
          <button className={soType === 'looking' ? 'primary' : ''} onClick={() => setSoType('looking')}>
            {t('soType.looking')}
          </button>
        </div>
        <button className="mt12" style={{ width: '100%' }} onClick={() => onFurinige(soType)}>
          {t('score.dropThirdBtn')}
        </button>
      </div>
      <div className="sheet-actions">
        <button className="ghost" onClick={undoPitch}>{t('score.undoMistap')}</button>
        <button className="primary" onClick={confirmOut}>{t('score.soConfirmBtn')}</button>
      </div>
    </Sheet>
  );
}

// ---- Undo(履歴スタック方式: 直前のプレイ入力を1タップ取り消し) ----
// 旧・左下フローティングバーは廃止し、「試合操作」カード内のボタンへ集約(投球カードの
// 「1球取り消し」との二重表示・パッドとの重なりを解消)。ラベルは score.undo.<action> で翻訳。
// 先攻・後攻がまだ決まっていなければ、目立たせて決めてもらう(試合直前のじゃんけん待ち)
function HomeAwayPicker({ game }) {
  const { dispatch } = useStore();
  const t = useT();
  // 決まったあとは出さない(スコア画面を縦に伸ばさない)。入れ間違いは「取り消し」で戻せる
  if (!game.homeUndecided || !gameUntouched(game)) return null;
  const set = (isHome) => dispatch({ type: 'SET_HOME_AWAY', gameId: game.id, isHome });
  return (
    <div className="card home-away undecided">
      <b>{t('ha.undecided')}</b>
      <p className="small dim" style={{ margin: '2px 0 8px' }}>{t('ha.undecidedHint')}</p>
      <div className="toggle-row">
        <button onClick={() => set(false)}>{t('gamesetup.first')}</button>
        <button onClick={() => set(true)}>{t('gamesetup.second')}</button>
      </div>
    </div>
  );
}

const UNDO_ACTIONS = new Set([
  'CONFIRM_PLAY', 'ADD_PITCH', 'RUNNER_EVENT', 'SUBSTITUTE', 'SET_PITCHER',
  'FORCE_CHANGE_HALF', 'SET_RUNNER', 'OPP_SUBSTITUTE', 'OPP_SET_PITCHER', 'FLOW_TAG',
  'DISSOLVE_DH', 'SET_POSITION', 'SET_HOME_AWAY', 'LINEUP_CHANGES', 'LEAVE_SLOT', 'OPP_ORDER_SIZE',
]);

// ---- ルールエンジンの提案バナー(試合終了条件・時間制限・球数警告) ----
// 判定はlib/rules.jsの純関数。成立しても強制終了はせず、提案として表示するだけ。
function RuleBanners({ game, onFinish }) {
  const { state } = useStore();
  const lang = state.settings.lang || 'ja';
  const nameOf = usePlayerName();
  const t = useT();
  const [dismissed, setDismissed] = useState(''); // 「続行」を押した提案文(同じ状況の再表示を防ぐ)
  const [timeDismissed, setTimeDismissed] = useState(false);
  const [, setTick] = useState(0); // 時間制限は操作がなくても表示されるよう1分ごとに再描画
  useEffect(() => {
    if (!game.rules?.timeLimitMin) return;
    const t = setInterval(() => setTick((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, [game.rules?.timeLimitMin]);

  const end = gameEndCheck(game, lang);
  const time = timeLimitCheck(game);
  // 球数警告は自チーム守備時(=自チーム投手が投げている間)のみ
  const pitch = !isMyTeamBatting(game) ? pitchLimitCheck(game) : null;

  return (
    <>
      {end && dismissed !== end.text && (
        <div className="card" style={{ borderColor: 'var(--gold)' }}>
          <p style={{ fontWeight: 700, marginBottom: 8 }}>🏁 {end.text}</p>
          <div className="grid2">
            <button className="ghost" onClick={() => setDismissed(end.text)}>{t('score.continue')}</button>
            <button className="primary" onClick={onFinish}>{t('score.finishGame')}</button>
          </div>
        </div>
      )}
      {!end && time && !timeDismissed && (
        <div className="card" style={{ borderColor: 'var(--gold)' }}>
          <p style={{ fontWeight: 700, marginBottom: 8 }}>
            {t('score.timeUp', { min: time.elapsedMin, limit: time.limit })}
          </p>
          <div className="grid2">
            <button className="ghost" onClick={() => setTimeDismissed(true)}>{t('score.continue')}</button>
            <button className="primary" onClick={onFinish}>{t('score.finishGame')}</button>
          </div>
        </div>
      )}
      {pitch && (
        <div className="warn-box" style={pitch.level === 'over' ? { borderColor: 'var(--red)', color: 'var(--red)' } : {}}>
          {pitch.level === 'over'
            ? t('score.pitchOver', { name: nameOf(game.currentPitcherId), n: pitch.pitches, limit: pitch.limit })
            : t('score.pitchWarn', { name: nameOf(game.currentPitcherId), n: pitch.pitches, limit: pitch.limit })}
        </div>
      )}
    </>
  );
}

// ---- メイン ----
export default function ScoreTab({ onNavigate }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const game = useCurrentGame();
  const nameOf = usePlayerName();
  // 観戦の人から届いた応援(CheerStrip が取りに行ったもの)を、試合経過の行にも出す
  const cheerByLog = useCheerByLog(game?.id);
  const [sheet, setSheet] = useState(null); // {kind:'play',result} | {kind:'runner',base} | {kind:'batter'}
  // かんたん記録で1タップ確定した直後の「取り消す」(数秒だけ出す)
  const [quick, setQuick] = useState(null);
  const quickTimer = useRef(null);
  // そのあとに別の記録が入ったら、すぐ消す。残っていると、「佐藤 三振」と出ているのに、
  // 押すと、あとから付けた別の打席のほうが取り消される
  const quickOf = useRef(null);
  const lastEntry = state.history[state.history.length - 1];
  useEffect(() => {
    if (!quick) return;
    if (!quickOf.current) quickOf.current = lastEntry;
    else if (quickOf.current !== lastEntry) setQuick(null);
  }, [quick, lastEntry]);
  const [showProgress, setShowProgress] = useState(false);
  const [flowMsg, setFlowMsg] = useState(null); // 流れタグを押した直後の手応え表示
  const [flowInn, setFlowInn] = useState(null); // 回の流れ(打席・交代を直す)
  const [editLog, setEditLog] = useState(null); // その打席を直す
  // 交代ボード(SubBoard)。どこから入っても同じ1枚で、最初に選んである人だけが違う
  //   { focus:{slot:打順}|{pos:'投'}, soft:選び直せる, fresh:[今入った人], half:守備につく前の確認 }
  // 代打・代走を出した攻撃が終わったら、守備につく前にこの画面を開く。
  // 代打がそのまま元の位置に入るとは限らず、他の選手も含めて組み替えることが多いため。
  const [board, setBoard] = useState(null);
  const [defConfirm, setDefConfirm] = useState(false); // 守備につくときの「いまの守備位置」
  const halfKey = game ? `${game.inning}|${game.isTop ? 'T' : 'B'}` : '';
  // 試合を始めた・別の試合を開いたら、上から見せる。「試合開始」は長い設定画面のいちばん下にあるので、
  // そのままだと始まったばかりの試合が「試合終了」のあたりから開く
  const gameId = game?.id;
  useLayoutEffect(() => { document.querySelector('.main')?.scrollTo(0, 0); }, [gameId]);
  // 打順が決まったときも同じ。打順を組むボタンを押すために下へ送ったままだと、
  // 記録を始める画面が途中から始まり、スコアボードが見えない
  const ready = !!game?.lineup?.length;
  const wasReady = useRef(ready);
  useEffect(() => {
    if (ready && !wasReady.current) document.querySelector('.main')?.scrollTo(0, 0);
    wasReady.current = ready;
  }, [ready]);
  // 押した手応えは少ししたら消す。フックは早期returnより前に置く必要がある
  useEffect(() => {
    if (!flowMsg) return undefined;
    const id = setTimeout(() => setFlowMsg(null), 2200);
    return () => clearTimeout(id);
  }, [flowMsg]);
  // 守備につくときの確認。以前は「表裏が切り替わった瞬間」に、この画面が開いていたときだけ
  // 出していたので、別のタブにいた・アプリを開き直した・記録係が交代した、で出なくなっていた。
  // いまは状態で決める: 自チームの守備で、この回はまだプレーが無く、確認も済んでいなければ出す。
  //   直前の自チームの攻撃で代打・代走を出していれば → 組み替えの図(必ず通す)
  //   そうでなければ → いまの守備位置の確認(設定で止められる)
  // 自動テストのブラウザでは、確認(任意のもの)を出さない。古いテストの操作を止めないため。
  // 確認そのもののテストは window.__AIBSS_TEST_DEFCONFIRM__ = true で出す
  const autoTestQuiet = () => typeof navigator !== 'undefined' && navigator.webdriver && !window.__AIBSS_TEST_DEFCONFIRM__;
  const laterRef = useRef(''); // 「あとで」を押した回(その回のうちは自分からは開き直さない)
  const defStarted = !!game && ((game.outs || 0) > 0 || (game.playLogs || []).some((l) => l.kind === 'defense'
    && Number(l.inning) === Number(game.inning) && !!l.isTop === !!game.isTop));
  useEffect(() => {
    if (!game || game.status !== 'ongoing' || !halfKey || !game.lineup.length) return;
    if (isMyTeamBatting(game) || defStarted) return;
    if (game.defConfirmed === halfKey || laterRef.current === halfKey) return;
    // 直前の半イニング(自チームの攻撃)
    const prevTop = !game.isTop;
    const prevInn = game.isTop ? game.inning - 1 : game.inning;
    const entered = (game.playLogs || [])
      .filter((l) => l.kind === 'sub' && ['ph', 'pr'].includes(l.payload?.kind)
        && Number(l.inning) === Number(prevInn) && !!l.isTop === prevTop)
      .map((l) => l.payload.in)
      .filter((id) => id && game.lineup.some((x) => x.playerId === id));
    if (entered.length) setBoard({ fresh: [...new Set(entered)], half: true });
    else if (state.settings.defenseConfirm !== false && !autoTestQuiet()) setDefConfirm(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [halfKey, game?.id, game?.defConfirmed, game?.lineup?.length, defStarted]);
  const markDefense = () => dispatch({ type: 'MARK_DEFENSE_CONFIRMED', gameId: game.id, key: halfKey });
  const logInning = (l) => t('score.logInning', { inning: l.inning, half: t(l.isTop ? 'half.top' : 'half.bottom') });

  // 公式クラウド接続中で書き込み権限が無い場合は入力UIを出さず閲覧専用にする。
  // フェイルセーフ: owner/scorer と確定するまで(観戦URL参加直後やロール未取得の間も)閲覧専用。
  if (state.settings.officialTeamId && !canWriteCloud(state.settings)) {
    return (
      <div>
        {game && <Scoreboard game={game} />}
        <div className="big-note">
          {state.settings.officialRole === 'viewer' ? t('score.viewerNote') : t('occ.permChecking')}
        </div>
        {game && (
          <div className="card">
            <h2>{t('restab.progress')}</h2>
            {shownLogs(game).slice(-10).reverse().map((l) => (
              <div className="log-line" key={l.id}>
                <b>{logInning(l)}</b> {renderPlayLog(game, l, { lang, t, nameOf, edition: state.settings.edition })}
              </div>
            ))}
            {game.playLogs.length === 0 && <div className="dim small">{t('score.noPlays')}</div>}
          </div>
        )}
      </div>
    );
  }

  // 別の端末が記録中(lib/baton.js)。入力は出さず、いまの状況と交代のボタンだけ出す
  if (game && lockedFor(game)) return <LockedView game={game} />;

  // 試合終了直後もハイライト/試合経過だけは表示し続ける(閉じたらGameSetupに戻る)
  if (!game || (game.status === 'finished' && sheet?.kind !== 'highlight' && !showProgress)) return <GameSetup />;

  const myBatting = isMyTeamBatting(game);
  const batter = currentBatter(game);
  const oppBatter = currentOppBatter(game);
  const noLineup = game.lineup.length === 0;

  // 直前操作の取り消し(旧・左下フローティングバーは廃止し「試合操作」カードへ集約)
  const lastAction = state.history[state.history.length - 1];
  const canUndo = !!lastAction && lastAction.gameId === game.id;
  const undoLabel = canUndo ? (UNDO_ACTIONS.has(lastAction.label) ? t(`score.undo.${lastAction.label}`) : lastAction.label) : '';

  // 守備側(攻撃中は相手投手/守備中は自軍投手)が未設定だと球数が記録されない。
  // 選ぶまで投球・結果入力をロックして、球数の記録漏れを防ぐ。
  const simple = isSimpleGame(game);
  // かんたん記録: 確認することが無い打席(三振・四球・死球で、誰も生還しない)は押した時点で記録する。
  // 間違えたらすぐ取り消せる。走者が還るときは、誰の失点かの確認があるので従来のシートで開く
  const quickConfirm = (result) => {
    if (!simple || !['so', 'bb', 'hbp'].includes(result)) return false;
    if (game.runners && game.status !== 'ongoing') return false;
    const runnersOn = { 1: !!game.runners[1], 2: !!game.runners[2], 3: !!game.runners[3] };
    const proposal = result === 'so' ? { moves: [], batterTo: 'out' } : proposeMoves(result, runnersOn);
    if (proposal.moves.some((m) => m.to === 4)) return false;
    dispatch({
      type: 'CONFIRM_PLAY', gameId: game.id, batterName: myBatting && batter ? nameOf(batter.playerId) : '',
      payload: { result, direction: null, moves: proposal.moves, batterTo: proposal.batterTo,
        ...(result === 'so' ? {} : { intentional: false }) },
    });
    const who = myBatting && batter ? nameOf(batter.playerId) : t('playsheet.oppBatter');
    quickOf.current = null; // この打席のものとして、出し直す
    setQuick(`${who} ${t(`result.${result}`)}`);
    clearTimeout(quickTimer.current);
    quickTimer.current = setTimeout(() => setQuick(null), 6000);
    return true;
  };
  const needsPitcher = !noLineup && ((myBatting && !game.oppPitcherLetter) || (!myBatting && !game.currentPitcherId));

  // 画面の打者と記録がずれていないか。ずれていればその場で直せるようにする
  const drift = batterDrift(game, myBatting);
  const driftLineup = myBatting ? (game.lineup || []) : (game.oppLineup || []);
  const slotLabel = (i) => {
    const slot = driftLineup[i];
    if (!slot) return '';
    const who = myBatting ? nameOf(slot.playerId) : oppNameOf(game, slot.letter);
    return t('score.batterSlot', { order: slot.order, name: who });
  };
  const driftShown = drift != null ? slotLabel(Number(myBatting ? game.batterIndex : game.oppBatterIndex) || 0) : '';
  const driftShould = drift != null ? slotLabel(drift) : '';

  // 流れタグ: 押した数と、押した時点の状況(手応え表示に使う)
  const flowCount = (game.playLogs || []).filter((l) => l.kind === 'flow').length;
  const flowSit = t(game.isTop ? 'scoreboard.top' : 'scoreboard.bottom', { n: game.inning });

  // 今日来ているメンバーから組む。登録順に 投捕一二三遊左中右 を当てていた頃は、
  // 誰がどこを守れるかを見ていなかったので位置がばらばらになっていた
  // 前回の打順と守備位置のままで始める(いちばん多い使い方)。出席していない人は外して詰める
  const lastLineupGame = Object.values(state.games)
    .filter((g) => g.id !== game.id && !g.id.startsWith('demo-') && (g.startingLineup || g.lineup)?.length >= 1)
    .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0];
  const here = new Set(attendeesOf(game, state.players).map((x) => (typeof x === 'string' ? x : x.id)));
  const lastLineupIds = lastLineupGame
    ? (lastLineupGame.startingLineup || lastLineupGame.lineup).filter((l) => here.has(l.playerId) && state.players.some((p) => p.id === l.playerId))
    : [];
  const sameAsLast = () => {
    const lineup = [...lastLineupIds]
      .sort((a, b) => a.order - b.order)
      .map((l, i) => ({ order: i + 1, playerId: l.playerId, position: l.position || '控' }));
    dispatch({ type: 'SET_LINEUP', gameId: game.id, lineup });
    const pid = lineup.find((l) => l.position === '投')?.playerId;
    if (pid) dispatch({ type: 'SET_PITCHER', gameId: game.id, playerId: pid, label: t('pt.starterLog', { name: nameOf(pid) }) });
  };
  const quickLineup = () => {
    const roster = playablePlayers(state.players);
    const here = attendeesOf(game, roster);
    const pool = here.length ? here : roster;
    // 全員打ちなら打順は9人より多い。守備に付かない人は「控」ではなく「打」
    const max = lineupSlotsFor(game, pool.length);
    const { lineup } = autoLineupFrom(pool, { max, benchPosition: max > 9 ? '打' : '控' });
    if (!lineup.length) return;
    dispatch({ type: 'SET_LINEUP', gameId: game.id, lineup });
  };

  return (
    <div className="scoretab">
      <Scoreboard game={game} />
      <HomeAwayPicker game={game} />
      <BatonConflict game={game} />
      <BatonMine game={game} />
      <PracticeBand game={game} onEnded={() => onNavigate?.('home')} />
      <ShareStatus game={game} />
      <RuleBanners
        game={game}
        onFinish={() => {
          dispatch({ type: 'FINISH_GAME', id: game.id });
          setSheet({ kind: 'highlight' });
        }}
      />
      {/* 走者は小型3塁ダイヤを打者行に横並び(本塁は操作しないため省略・拡大表示は廃止)。 */}
      {myBatting ? (
        noLineup ? (
          <div className="card">
            <div className="warn-box">{t('score.noLineup')}</div>
            {/* 上ほど、本番でよく使う順。前の試合があればその続き、無ければ打順を決めるのが先 */}
            {lastLineupIds.length > 0 && (
              <button className="primary" style={{ width: '100%' }} onClick={sameAsLast}>
                {t('score.sameLineup', { n: lastLineupIds.length })}
              </button>
            )}
            {state.players.length > 0 && (
              <button className={`set-order mt8${lastLineupIds.length > 0 ? '' : ' primary'}`} onClick={() => onNavigate?.('order')}>
                {t('score.setOrder')}<span className="small">{t('score.setOrderSub')}</span>
              </button>
            )}
            {/* 選手を登録していなくても始められる。名前は試合中でも試合後でも入れられる */}
            {state.players.length === 0 && (
              <button className="primary" style={{ width: '100%' }} onClick={() => dispatch({ type: 'START_WITH_PLACEHOLDERS', gameId: game.id })}>
                {t('prov.start')}
              </button>
            )}
            <button className="mt8" style={{ width: '100%' }} onClick={() => setSheet({ kind: 'paste' })}>
              {t('paste.openLineup')}
            </button>
            {state.players.length > 0 && (
              <>
                <p className="small dim" style={{ margin: '14px 0 6px' }}>{t('score.quickStart')}</p>
                <div className="grid2">
                  <button className="small" onClick={quickLineup}>{t('score.autoLineup')}</button>
                  <button className="small" onClick={() => dispatch({ type: 'START_WITH_PLACEHOLDERS', gameId: game.id })}>{t('prov.start')}</button>
                </div>
              </>
            )}
            <p className="small dim mt8">{t(state.players.length > 0 ? 'score.quickHint' : 'prov.startHint')}</p>
          </div>
        ) : (
          <div className="card sit-card">
            <div className="sit-row">
              <Diamond game={game} mini onBaseTap={() => setSheet({ kind: 'basePick' })} />
              <span className="rank-badge">{batter.order}</span>
              <div className="sit-batter">
                <div className="sit-main">
                  {/* 名前を押すと、実際の打者に合わせる(交代ではない)。右の「交代」は代打・代走ほか */}
                  <button className="nm-btn" aria-label={`${nameOf(batter.playerId)} — ${t('sheet.batterTitle')}`} onClick={() => setSheet({ kind: 'batter' })}><span className="nm">{nameOf(batter.playerId)}</span><i aria-hidden>▾</i></button>
                  {/* 守備位置を決めていない人は '控'。打席に立っている人に出すと、控えの選手に見える */}
                  {batter.position && batter.position !== '控' && <span className="pos">{positionLabel(batter.position, lang)}</span>}
                  <NameButton playerId={batter.playerId} game={game} className="pill" />
                </div>
              </div>
              <button className="pill blue sit-changebtn" onClick={() => setBoard({ focus: { slot: batter.order }, soft: true })}>{t('score.changeBatter')}</button>
            </div>
            <BatterStats game={game} playerId={batter.playerId} />
            <AtBatHistory items={game.atBats.filter((ab) => ab.playerId === batter.playerId)} edition={state.settings.edition} lang={lang} />
            <div className="sit-pitcher">
              <span className="small dim">{t('score.oppPitcher')}</span>
              {/* 相手投手は「先発」「2番手」…で呼ぶ。交代はボタン1つ(記号のA〜Zは出さない) */}
              <button className="opp-pitch-btn" onClick={() => setSheet({ kind: 'oppPitcher' })}>
                <b>{game.oppPitcherLetter ? oppPitcherLabel(game, game.oppPitcherLetter, lang) : t('score.selectPitcher')}</b>
                <span className="small">{t('opp.pitchChange')}</span>
              </button>
              {game.oppPitcherLetter && <OppHandToggle game={game} which="pitcher" letter={game.oppPitcherLetter} />}
            </div>
          </div>
        )
      ) : (
        <div className="card sit-card">
          <div className="sit-row">
            <Diamond game={game} mini onBaseTap={() => setSheet({ kind: 'basePick' })} />
            {oppBatter ? <span className="rank-badge">{oppBatter.order}</span> : null}
            <div className="sit-batter">
              {oppBatter
                ? (
                  <div className="sit-main">
                    <button className="nm-btn" aria-label={`${oppNameOf(game, oppBatter.letter)} — ${t('sheet.batterTitle')}`} onClick={() => setSheet({ kind: 'oppBatter' })}><span className="nm">{oppNameOf(game, oppBatter.letter)}</span><i aria-hidden>▾</i></button>
                    {oppPositionOf(game, oppBatter.letter) && <span className="pos">{oppPositionOf(game, oppBatter.letter)}</span>}
                  </div>
                )
                : <div className="sit-eye">{t('score.oppBatterMeta', { order: '-' })}</div>}
            </div>
            {oppBatter && <OppHandToggle game={game} which="batter" letter={oppBatter.letter} allowSwitch compact />}
            {oppBatter && <button className="pill blue sit-changebtn" onClick={() => setSheet({ kind: 'oppSub', slot: oppBatter, subKind: 'ph' })}>{t('score.oppChange')}</button>}
          </div>
          {oppBatter && (
            <AtBatHistory
              items={game.playLogs
                .filter((l) => l.kind === 'defense' && l.payload.letter === oppBatter.letter)
                .map((l) => ({ id: l.id, ...l.payload }))}
              edition={state.settings.edition}
              lang={lang}
            />
          )}
          <div className="sit-pitcher">
            <span className="small dim">{t('score.pitcher')}</span>
            {/* 投手交代も交代ボードで(投手を選んだ形で開く) */}
            <button className="opp-pitch-btn my-pitch-btn" onClick={() => setBoard({ focus: { pos: '投' } })}>
              <b style={{ fontSize: pitcherFont(game.currentPitcherId ? nameOf(game.currentPitcherId) : '') }}>
                {game.currentPitcherId ? nameOf(game.currentPitcherId) : t('score.selectPitcher')}
              </b>
              <span className="small">{t('opp.pitchChange')}</span>
            </button>
            {/* 守備の交代はここから(図で組む)。スコア画面の縦は増やさない */}
            <button className="pill blue def-change-btn" onClick={() => setBoard({})}>{t('score.defChange')}</button>
          </div>
          <PitcherStats game={game} playerId={game.currentPitcherId} />
        </div>
      )}

      {needsPitcher && (
        <div className="warn-box needs-pitcher">
          {t(simple ? 'score.needPitcherSimple' : 'score.needPitcher')}
          <button className="primary small" style={{ marginLeft: 8 }} onClick={() => (myBatting ? setSheet({ kind: 'oppPitcher' }) : setBoard({ focus: { pos: '投' } }))}>
            {t('score.pickPitcherBtn')}
          </button>
        </div>
      )}

      <div className={needsPitcher ? 'input-locked' : ''} aria-disabled={needsPitcher}>
        {/* かんたん記録: 1球ごとのボタンは出さず、打席の結果だけを付ける */}
        {!simple && (
          <PitchCounter
            game={game}
            onAutoEvent={(kind, soType) =>
              setSheet(kind === 'so' ? { kind: 'strikeout', soType } : { kind: 'play', result: 'bb' })
            }
          />
        )}

        {(!myBatting || !noLineup) && (
          <div className="card rp-card">
            <h2>{myBatting ? t('score.battingResult') : t('score.oppResult')}</h2>
            <ResultPad
              onSelect={(result) => (quickConfirm(result) ? null : setSheet({ kind: 'play', result }))}
              simple={simple}
            />
            {quick && (
              <div className="quick-toast">
                <span>{t('simple.recorded', { text: quick })}</span>
                <button className="small" onClick={() => { dispatch({ type: 'UNDO' }); setQuick(null); }}>{t('simple.undo')}</button>
              </div>
            )}
          </div>
        )}
      </div>
      {/* 「不明」「得点だけ」は投手が未選択でも使える(相手の回を得点だけで済ませたいときに、
          投手を選ばないと押せないのでは意味が無い) */}
      {/* くわしく記録でも、分からない打席で止まらないように「不明（飛ばす）」「得点だけ」を出す */}
      {!noLineup && game.status === 'ongoing' && (
        <SimpleExtras game={game} detail={!simple} onScoreOnly={() => setSheet({ kind: 'scoreOnly' })} />
      )}

      {/* 打席を直したり消したりすると、次の打者のポインタが記録とずれる。
          ずれたまま進むと「実際の打者とアプリの打者が1人違う」事故になるので、
          記録から導いた「次に来るはずの打者」と食い違ったらその場で直せるようにする */}
      {drift != null && (
        <div className="warn-box mt8">
          {t('score.batterDrift', {
            shown: driftShown,
            should: driftShould,
          })}
          <div className="grid2 mt8">
            <button
              className="primary"
              onClick={() => dispatch({
                type: myBatting ? 'SET_BATTER_INDEX' : 'OPP_SET_BATTER_INDEX',
                gameId: game.id,
                index: drift,
              })}
            >
              {t('score.batterDriftFix', { name: driftShould })}
            </button>
            <button onClick={() => setSheet({ kind: myBatting ? 'batter' : 'oppBatter' })}>
              {t('score.batterDriftPick')}
            </button>
          </div>
        </div>
      )}

      {/* 記録を直したあと。アウトと得点は足し直せるが、塁上の走者は作り直せない
          (どの走者がどこまで進んだかは打席ごとに人が選んでいて、保存していない) */}
      {game.runnerCheck && (
        <div className="warn-box mt8">
          {t('score.runnerCheck')}
          <button
            className="small mt8"
            onClick={() => dispatch({ type: 'CLEAR_RUNNER_CHECK', gameId: game.id })}
          >
            {t('score.runnerCheckOk')}
          </button>
        </div>
      )}

      {/* 流れタグ: 感じた瞬間に押す。記録の本体には影響しないので、いつでも押せる。
          かんたん記録では出さない */}
      {!simple && <div className="card flow-card">
        <div className="flex">
          <h2 className="grow" style={{ marginBottom: 0 }}>{t('flowtag.title')}</h2>
          <span className="small dim">{t('flowtag.hint')}</span>
        </div>
        <div className="flow-tap">
          <button
            className="ft-up"
            onClick={() => { dispatch({ type: 'FLOW_TAG', gameId: game.id, dir: 'up' }); setFlowMsg('up'); }}
          >
            {t('flowtag.up')}<span>{t('flowtag.upSub')}</span>
          </button>
          <button
            className="ft-down"
            onClick={() => { dispatch({ type: 'FLOW_TAG', gameId: game.id, dir: 'down' }); setFlowMsg('down'); }}
          >
            {t('flowtag.down')}<span>{t('flowtag.downSub')}</span>
          </button>
        </div>
        {/* 押したらすぐ確かめられるよう、流れタグのボタンのすぐ下に置く */}
        <button className="flow-view-btn" onClick={() => setSheet({ kind: 'flowView' })}>
          📈 {t('fv.open')}
        </button>
        {flowMsg && <div className={`ft-flash ${flowMsg}`}>{t(`flowtag.saved.${flowMsg}`, { sit: flowSit })}</div>}
        {flowCount > 0 && <div className="small dim mt8">{t('flowtag.count', { n: flowCount })}</div>}
        {/* 押しているのが誰かは、押している場所で決められないと後から埋まらない。
            記録員が決まっていない試合は読みの実績に積み上がらないので、ここで言う */}
        <div className="ft-scorer">
          <span className="small dim">{t('scorer.label')}</span>
          <ScorerPicker
            compact
            value={game.scorerId || null}
            onChange={(id) => dispatch({ type: 'SET_GAME_SCORER', gameId: game.id, scorerId: id })}
          />
          {!game.scorerId && <p className="small dim mt8">{t('scorer.unsetHint')}</p>}
        </div>
      </div>}
      {/* 観戦の人から届いた応援。記録の操作(スコア・結果・流れ)より下に置き、入力の邪魔をしない */}
      <CheerStrip game={game} />

      <div className="card">
        <h2>{t('score.gameOps')}</h2>
        <div className="grid2">
          {/* 投球は投球カードの「1球取り消し」が担うため、ここでは投球以外(打撃結果・走者・交代等)のみ表示 */}
          {/* 打順を決めただけのうちは出さない(先発を決めたのが「取消: 投手交代」と出て、交代したように見える) */}
          {canUndo && lastAction.label !== 'ADD_PITCH' && !(lastAction.label === 'SET_PITCHER' && gameUntouched(game)) && (
            <button className="undo-op" style={{ gridColumn: '1 / -1' }} onClick={() => dispatch({ type: 'UNDO' })}>
              {t('score.undoPrefix', { label: undoLabel })}
            </button>
          )}
          <button onClick={() => window.confirm(t('score.changeConfirm')) && dispatch({ type: 'FORCE_CHANGE_HALF', gameId: game.id })}>
            {t('score.manualChange')}
          </button>
          <button onClick={() => setSheet({ kind: 'scoreAdjust' })}>{t('score.adjustScore')}</button>
          {/* 「人が帰って8人になった」「延長はタイブレークで」は入力している最中に決まる。
              スコアシートまで辿らせず、その場で宣言できるようにする */}
          <button style={{ gridColumn: '1 / -1' }} onClick={() => setSheet({ kind: 'liveRules' })}>
            {t('lr.open')}
          </button>
          <button style={{ gridColumn: '1 / -1' }} onClick={() => setSheet({ kind: 'note' })}>
            {t('score.noteBtn')}
          </button>
          {/* 途中からでも切り替えられる(「やっぱり球数も付けたい」「人手が足りなくなった」) */}
          <button
            style={{ gridColumn: '1 / -1' }}
            onClick={() => window.confirm(t(simple ? 'mode.toDetailConfirm' : 'mode.toSimpleConfirm'))
              && dispatch({ type: 'SET_RECORD_MODE', gameId: game.id, mode: simple ? 'detail' : 'simple' })}
          >
            {t(simple ? 'mode.toDetail' : 'mode.toSimple')}
          </button>
          <button
            className="danger"
            style={{ gridColumn: '1 / -1' }}
            onClick={() => {
              if (!window.confirm(t('score.finishConfirm'))) return;
              dispatch({ type: 'FINISH_GAME', id: game.id });
              setSheet({ kind: 'highlight' });
            }}
          >
            {t('score.finish')}
          </button>
        </div>
      </div>

      <div className="card" onClick={() => setShowProgress(true)} role="button">
        <div className="flex">
          <h2 className="grow" style={{ marginBottom: 0 }}>{t('restab.progress')}</h2>
          <span className="pill blue">{t('score.seeAll')}</span>
        </div>
        {shownLogs(game).slice(-3).reverse().map((l) => (
          <div className="log-line" key={l.id}>
            <b>{logInning(l)}</b> {renderPlayLog(game, l, { lang, t, nameOf, edition: state.settings.edition })}
            <CheerCounts m={cheerByLog?.[l.id]} />
          </div>
        ))}
        {game.playLogs.length === 0 && <div className="dim small">{t('score.noPlays')}</div>}
      </div>

      {showProgress && <GameProgressView game={game} onClose={() => setShowProgress(false)} />}
      {sheet?.kind === 'liveRules' && <LiveRulesSheet game={game} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'flowView' && <FlowView game={game} onClose={() => setSheet(null)} />}
      {/* 打席の修正はスコアシートと同じ画面を使う(やり方を2通り作らない) */}
      {flowInn != null && (
        <InningFlowSheet
          game={game}
          inning={flowInn}
          onClose={() => setFlowInn(null)}
          onEditLog={(l) => { setFlowInn(null); setEditLog(l); }}
        />
      )}
      {editLog && <EditPlaySheet game={game} log={editLog} onClose={() => setEditLog(null)} />}
      {defConfirm && !board && (
        <DefenseConfirmSheet
          game={game}
          onOk={() => { setDefConfirm(false); markDefense(); }}
          onChange={() => { setDefConfirm(false); setBoard({ half: true }); }}
          onNever={() => { setDefConfirm(false); markDefense(); dispatch({ type: 'UPDATE_SETTINGS', patch: { defenseConfirm: false } }); }}
        />
      )}
      {board && (
        <SubBoard
          game={game}
          focus={board.focus}
          soft={board.soft}
          fresh={board.fresh}
          half={board.half}
          onSaved={() => { if (!isMyTeamBatting(game)) markDefense(); }}
          onClose={() => { if (!isMyTeamBatting(game)) laterRef.current = halfKey; setBoard(null); }}
          onAlign={() => { setBoard(null); setSheet({ kind: 'batter' }); }}
        />
      )}

      {sheet?.kind === 'play' && (
        <PlaySheet
          game={game}
          initial={{ result: sheet.result, soType: sheet.soType, batterTo: sheet.batterTo, direction: sheet.direction, outType: sheet.outType, contact: sheet.contact }}
          batterName={myBatting && batter ? nameOf(batter.playerId) : null}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'strikeout' && (
        <StrikeoutSheet
          game={game}
          batterName={myBatting && batter ? nameOf(batter.playerId) : null}
          initialSoType={sheet.soType}
          onClose={() => setSheet(null)}
          onFurinige={(soType) => setSheet({ kind: 'play', result: 'so', soType, batterTo: 1 })}
        />
      )}
      {sheet?.kind === 'basePick' && (
        <BasePickSheet game={game} onPick={(b) => setSheet({ kind: 'runner', base: b })} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'runner' && (
        <RunnerEventSheet
          game={game}
          base={sheet.base}
          onClose={() => setSheet(null)}
          onPinchRunner={(slot) => { setSheet(null); setBoard({ focus: { slot: slot.order } }); }}
          onPinchRunnerOpp={(slot) => setSheet({ kind: 'oppSub', slot, subKind: 'pr' })}
        />
      )}
      {sheet?.kind === 'batter' && (
        <BatterSheet
          game={game}
          onClose={() => setSheet(null)}
          onPinchHitter={() => {
            const slot = currentBatter(game);
            setSheet(null);
            if (slot) setBoard({ focus: { slot: slot.order } });
          }}
        />
      )}
      {sheet?.kind === 'oppBatter' && (
        <OppBatterSheet
          game={game}
          onClose={() => setSheet(null)}
          onPinchHitter={() => {
            const slot = currentOppBatter(game);
            if (slot) setSheet({ kind: 'oppSub', slot, subKind: 'ph' });
          }}
        />
      )}
      {sheet?.kind === 'oppSub' && (
        <OppSubstituteSheet
          game={game}
          slot={sheet.slot}
          initialKind={sheet.subKind}
          onClose={() => setSheet(null)}
          onAlign={myBatting ? undefined : () => setSheet({ kind: 'oppBatter' })}
        />
      )}
      {sheet?.kind === 'oppPitcher' && <OppPitcherSheet game={game} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'highlight' && (
        <HighlightSheet game={game} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'scoreAdjust' && (
        <ScoreAdjustSheet
          game={game}
          onClose={() => setSheet(null)}
          onOpenFlow={(n) => { setSheet(null); setFlowInn(n); }}
        />
      )}
      {sheet?.kind === 'scoreOnly' && <ScoreOnlySheet game={game} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'paste' && <RosterPasteSheet game={game} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'note' && (
        <NoteSheet
          game={game}
          onClose={() => setSheet(null)}
          onConvert={(c) => setSheet({
            kind: 'play', result: c.result, direction: c.direction || undefined,
            outType: c.outType || undefined, soType: c.soType || undefined,
            intentional: c.intentional || undefined,
            batterTo: c.batterTo === 'out' ? 'out' : (c.batterTo != null ? Number(c.batterTo) : undefined),
          })}
        />
      )}
    </div>
  );
}
