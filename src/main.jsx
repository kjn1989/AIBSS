import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import WatchView from './components/WatchView.jsx';
import LiveWatch from './components/LiveWatch.jsx';
import { StoreProvider } from './state/store.jsx';
import { recoverIfNeeded, requestPersistentStorage } from './lib/durableStore.js';
import { ensureRegistry, getActiveProfileId, profileStorageKey, LEGACY_DATA_KEY, REGISTRY_KEY } from './lib/profiles.js';
import { readRegistryFile, readTeamFile, mirrorRegistry } from './lib/fileMirror.js';
import { initNativeChrome, isNative } from './lib/nativeBridge.js';
import { applyDocumentLang } from './lib/documentLang.js';
import { resolveLang, storedLang, langFromUrl, saveLang } from './lib/langStore.js';
import { keepAlivePing } from './lib/officialCloud.js';
import './styles.css';

// ?watch=1 が付いたリンクは観戦専用ページ(読み取り専用)を表示する
const isWatchMode = new URLSearchParams(window.location.search).get('watch') === '1';
// ?live=<トークン> は、ログイン不要のライブ観戦ページ(読み取り専用)。
// この端末に自分のチームのデータがあっても書き換えないよう、保存を止めてから始める
const liveToken = new URLSearchParams(window.location.search).get('live');
if (liveToken) window.__AIBSS_NO_PERSIST__ = true;

// 表示言語を決めて保存し、文書側(lang/title/manifest)へ反映する。
// 判断の順番は lib/langStore.js に書いてある。プロフィールの settings.lang を
// 見るのは、端末単位へ移す前に選んでいた人の引き継ぎのため(1回で端末側へ移る)。
function applyLang(storageKey) {
  let profile = null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) profile = JSON.parse(raw)?.settings?.lang || null;
  } catch {
    /* 壊れていても推定へ落ちる */
  }
  const lang = resolveLang({ url: langFromUrl(), stored: storedLang(), profile });
  saveLang(lang);
  applyDocumentLang(lang);
}



function mount() {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      {/* いちばん外側の受け皿。ヘッダーやタブバー、ストア自体が落ちたときは
          タブ単位の境界では受けきれないので、ここでも受ける */}
      <ErrorBoundary>
        <StoreProvider>
          {liveToken ? <LiveWatch token={liveToken} /> : isWatchMode ? <WatchView /> : <App />}
        </StoreProvider>
      </ErrorBoundary>
    </React.StrictMode>
  );
}

// localStorage に無いものを、控えから戻す。IndexedDB → (ストア版だけ)アプリ専用のファイル の順に探す
async function recover(key, readFile) {
  await recoverIfNeeded(key);
  if (!readFile || localStorage.getItem(key)) return;
  const raw = await readFile();
  if (!raw) return;
  localStorage.setItem(key, raw);
  await recoverIfNeeded(key); // IndexedDB の控えも作り直す
}

// データ消失対策 + 複数チーム対応: 描画前に
//  1. チームの一覧を控えから復旧
//  2. 一覧がどこにも無ければ、旧(単一チーム時代)データを復旧し、最初のチームとして移行
//  3. いま開いているチームの選手・設定を控えから復旧(試合の本体は、描画してから store.jsx が読む)
async function prepare() {
  await recover(REGISTRY_KEY, readRegistryFile);
  if (!getActiveProfileId()) await recoverIfNeeded(LEGACY_DATA_KEY);
  ensureRegistry();
  const activeId = getActiveProfileId();
  if (activeId) await recover(profileStorageKey(activeId), () => readTeamFile(activeId));
}

// 控えの読み出しが返ってこない・使えない環境でも、必ず画面は出す
const atMost = (ms, p) => Promise.race([p, new Promise((r) => { setTimeout(r, ms); })]);
atMost(isNative() ? 8000 : 5000, prepare())
  .catch(() => {})
  .finally(() => {
    ensureRegistry();
    // 表示言語を決めて端末に残す。描画前にやる理由は2つ:
    //  ・<html lang> とタイトルが最初の1フレームから正しくなる
    //  ・ストアの初期化(settings.lang)がこの結果を読む
    const activeId = getActiveProfileId();
    applyLang(activeId ? profileStorageKey(activeId) : LEGACY_DATA_KEY);
    mount();
    mirrorRegistry(localStorage.getItem(REGISTRY_KEY));
    requestPersistentStorage();
    initNativeChrome(); // ネイティブ(Capacitor)ラップ時のみステータスバー/スプラッシュを制御
    keepAlivePing(); // Supabase休止防止の二重化(20時間に1回まで間引き)。失敗しても無視
  });

// PWA: Service Worker 登録(本番ビルドのみ)
// 新しいSWが有効化されたら自動で1回リロードして最新版へ切り替える
// (これまで「直したのに反映されない=古いキャッシュ表示」が頻発していた対策)。
// ストア版は、ファイルが最初からアプリの中に入っていて更新もストア経由なので、登録しない
if ('serviceWorker' in navigator && import.meta.env.PROD && !isNative()) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded || !hadController) return; // 初回インストール時は再読込しない
    reloaded = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => reg.update?.()).catch(() => {});
  });
  // 復帰時にも更新チェック(バックグラウンド滞在後に最新へ)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      navigator.serviceWorker.getRegistration().then((reg) => reg?.update?.()).catch(() => {});
    }
  });
}
