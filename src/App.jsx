import React, { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { useStore, useT } from './state/store.jsx';
import ErrorBoundary, { CrashProbe } from './components/ErrorBoundary.jsx';
import HomeTab from './components/HomeTab.jsx';
import ScoreTab from './components/ScoreTab.jsx';
import OrderTab from './components/OrderTab.jsx';
import StatsTab from './components/StatsTab.jsx';
import ResultTab from './components/ResultTab.jsx';
import SettingsTab from './components/SettingsTab.jsx';
import CloudSync from './components/CloudSync.jsx';
import PersistWarning from './components/PersistWarning.jsx';
import UndoSnackbar from './components/UndoSnackbar.jsx';
import SubToast from './components/SubToast.jsx';
import { decodeConfig } from './components/WatchView.jsx';
import JoinCard from './components/JoinCard.jsx';
import { DiamondIcon, LedWordmark } from './components/BrandMark.jsx';
import EditionText from './components/EditionText.jsx';
import { registerBackButtonHandler } from './lib/nativeBridge.js';
import { applyDocumentLang } from './lib/documentLang.js';

// ラベルは i18n キー(lib/i18n.js)。表示時に useT() で現在の言語に解決する
const TABS = [
  { id: 'home', labelKey: 'tab.home', icon: '🏆' },
  { id: 'score', labelKey: 'tab.score', icon: '⚾' },
  { id: 'order', labelKey: 'tab.order', icon: '📋' },
  { id: 'stats', labelKey: 'tab.stats', icon: '📊' },
  { id: 'result', labelKey: 'tab.result', icon: '🏟️' },
];

// 招待リンク(?invite=1&team=...&cfg=...)で開かれたら、同期設定を取り込むか確認する
function useInvite(dispatch) {
  const [invite, setInvite] = useState(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('invite') !== '1') return;
    const team = params.get('team') || '';
    const configText = decodeConfig(params.get('cfg') || '');
    if (team && configText) setInvite({ team, configText });
    // URLからクエリを消して、リロード時に再度出ないようにする
    const clean = new URL(window.location.href);
    clean.search = '';
    window.history.replaceState({}, '', clean.toString());
  }, []);

  const accept = () => {
    dispatch({
      type: 'UPDATE_SETTINGS',
      patch: { firebaseConfigText: invite.configText, teamCode: invite.team, cloudEnabled: true },
    });
    setInvite(null);
  };
  return { invite, accept, dismiss: () => setInvite(null) };
}

export default function App() {
  const [tab, setTab] = useState('home');
  const { state, dispatch } = useStore();
  // 屋外モード(明るい配色・大きい文字)。html に印を付けて CSS が切り替える
  useEffect(() => {
    document.documentElement.toggleAttribute('data-outdoor', !!state.settings.outdoor);
  }, [state.settings.outdoor]);
  const t = useT();
  const { invite, accept, dismiss } = useInvite(dispatch);

  // Android物理/ジェスチャー「戻る」: ホーム以外ならホームタブへ、ホームなら最小化(Webでは無効)
  const tabRef = useRef(tab);
  tabRef.current = tab;
  // タブを移ったら、いつも上から見せる。どのタブも同じ入れ物(.main)に描くので、何もしないと
  // 前のタブで下へ送った位置のまま開き、スコア入力でスコアボードが隠れていることがあった。
  // いま開いているタブをもう一度押したら、上へ戻る(iPhone のアプリの作法)
  const mainRef = useRef(null);
  useLayoutEffect(() => { mainRef.current?.scrollTo(0, 0); }, [tab]);
  const pressTab = (id) => (id === tab ? mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' }) : setTab(id));
  // 落ちた画面からバックアップを書き出すために、いまの状態を参照で渡す。
  // ErrorBoundary はクラスなので useStore を呼べない
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    return registerBackButtonHandler(() => tabRef.current === 'home', () => setTab('home'));
  }, []);

  // 言語を切り替えた瞬間に、タブの名前と <html lang> も追いつかせる。
  // 起動時(main.jsx)だけだと、切り替えても次に開くまで古いままになる
  const lang = state.settings.lang || 'ja';
  useEffect(() => { applyDocumentLang(lang); }, [lang]);

  return (
    <div className="app" data-edition={state.settings.edition || '草野球'}>
      <CloudSync />
      <PersistWarning />
      <JoinCard />
      {invite && (
        <div className="invite-overlay">
          <div className="invite-card">
            <h2>{t('join.title')}</h2>
            <p className="small dim">{t('join.desc', { team: invite.team })}</p>
            <div className="sheet-actions">
              <button className="ghost" onClick={dismiss}>{t('join.notNow')}</button>
              <button className="primary" onClick={accept}>{t('join.join')}</button>
            </div>
          </div>
        </div>
      )}
      <header className="app-header">
        {/* ロゴ(アイコン+LEDワードマーク+DIAMOND)の右隣にチーム情報を寄せてひとまとまりにし、
            設定歯車だけを右上角に固定。下部の余白を詰めてコンパクトに見せる。
            LEDドットマトリクスは装飾(aria-hidden)、実テキストはsr-onlyで併記。 */}
        <div className="header-brand">
          <h1 className="brand-row">
            <DiamondIcon size={31} className="brand-mark" />
            <div className="brand-text" aria-hidden="true">
              <LedWordmark dot={3.4} gap={0.5} letterGap={2.3} sepGap={2.55} glow />
              <div className="brand-diamond-sub">DIAMOND</div>
            </div>
            <span className="sr-only">AI-BASE DIAMOND</span>
          </h1>
          <div className="header-team">
            <div className="brand-for"><EditionText edition={state.settings.edition || '草野球'} withFor withLevel /></div>
            <div className="brand-team">{state.settings.teamName || t('app.teamFallback')}</div>
          </div>
        </div>
        {/* 屋外モード: 日なたで見えないときに1タップで切り替える */}
        <button
          className={`ghost small header-gear outdoor-toggle${state.settings.outdoor ? ' on' : ''}`}
          onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { outdoor: !state.settings.outdoor } })}
          aria-pressed={!!state.settings.outdoor}
          aria-label={t('outdoor.aria')}
        >
          ☀️
        </button>
        <button className="ghost small header-gear" onClick={() => setTab('settings')} aria-label={t('tab.settings')}>
          ⚙️
        </button>
      </header>

      {/* 1つのタブが落ちても下のタブバーは生きている。別のタブへ移れば記録は続く。
          resetKey にタブを渡してあるので、移った先ではもう一度描画を試す */}
      <main className="main" ref={mainRef}>
        <ErrorBoundary resetKey={tab} lang={state.settings.lang || 'ja'} stateRef={stateRef}>
          <CrashProbe tab={tab} />
          {tab === 'home' && <HomeTab onNavigate={setTab} />}
          {tab === 'score' && <ScoreTab onNavigate={setTab} />}
          {tab === 'order' && <OrderTab onNavigate={setTab} />}
          {tab === 'stats' && <StatsTab />}
          {tab === 'result' && <ResultTab />}
          {tab === 'settings' && <SettingsTab onNavigate={setTab} />}
        </ErrorBoundary>
      </main>

      <nav className="tabbar">
        {TABS.map((tb) => (
          <button key={tb.id} className={tab === tb.id ? 'active' : ''} onClick={() => pressTab(tb.id)}>
            <span className="tab-icon">{tb.icon}</span>
            {t(tb.labelKey)}
          </button>
        ))}
      </nav>

      <UndoSnackbar />
      <SubToast />
    </div>
  );
}
