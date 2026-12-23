// ============================================================
// データ消失対策: IndexedDB を localStorage のミラーにして二重化する。
//
// iOS Safari は「ホーム画面に未追加のサイト」のストレージを、一定期間
// 未操作だと自動削除することがある(ITP)。有料ユーザーが1シーズン分の
// データを失うのは「恒久的に売れる」の最大の敵なので、次の3段で守る:
//   1. localStorage と IndexedDB の2系統に保存(片方が消えても復旧)
//   2. 起動時、localStorageが空でIndexedDBに残っていれば自動復旧
//   3. navigator.storage.persist() で消去対象からの除外を要求(対応環境)
//
// ストア版(iPhone / Android)は、これに加えてアプリ専用のファイルにも控えを書く
// (lib/fileMirror.js)。画面の中の記憶は、端末の空きが足りないとOSが消すことがあるため。
// ============================================================

import { KV, withStore } from './db.js';

// 複数チーム対応前(〜v1系)は固定キー'snapshot'に1件だけ保存していた。
// 後方互換のため、旧データのIDB復旧時のみこのキーもフォールバック参照する。
const LEGACY_SNAPSHOT_KEY = 'snapshot';
const LEGACY_STORAGE_KEY = 'bbscorer.v1';

// スナップショット文字列(persist()が作るJSON)をIndexedDBへ保存。失敗は無視。
// key: localStorageキーと同じ文字列(チームごとに独立させるため)。書けたら true
export async function idbSave(key, snapshotString) {
  try {
    await withStore(KV, 'readwrite', (store) => store.put(snapshotString, key));
    return true;
  } catch {
    return false; // IndexedDB不可の環境でもlocalStorage側で継続
  }
}

// kvストア内の全キーを取得(削除済みチームの復元に使う)。失敗時は空配列。
export async function idbAllKeys() {
  try {
    return (await withStore(KV, 'readonly', (store, done) => { const r = store.getAllKeys(); r.onsuccess = () => done(r.result); })) || [];
  } catch {
    return [];
  }
}

export async function idbLoad(key) {
  try {
    return (await withStore(KV, 'readonly', (store, done) => { const r = store.get(key); r.onsuccess = () => done(r.result); })) || null;
  } catch {
    return null;
  }
}

// 起動時の復旧/移行。React描画前(同期的なloadPersistedが読む前)に呼ぶこと。
// 戻り値: 'recovered'(IDB→localStorage復旧) | 'seeded'(localStorage→IDB初回複製) | 'ok' | 'error'
export async function recoverIfNeeded(storageKey) {
  try {
    const ls = localStorage.getItem(storageKey);
    const hasLS = !!ls && ls !== 'null';
    let idb = await idbLoad(storageKey);
    if (!idb && storageKey === LEGACY_STORAGE_KEY) idb = await idbLoad(LEGACY_SNAPSHOT_KEY); // 旧固定キーからの後方互換復旧
    if (!hasLS && idb) {
      localStorage.setItem(storageKey, idb); // localStorageが消えていた → IDBから復旧
      return 'recovered';
    }
    if (hasLS && !idb) {
      await idbSave(storageKey, ls); // 既存ユーザーの初回: IDBにも複製しておく
      return 'seeded';
    }
    return 'ok';
  } catch {
    return 'error';
  }
}

// 恒久ストレージ(消去対象からの除外)を要求。対応ブラウザでのみ有効。失敗は無視。
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (navigator.storage.persisted && (await navigator.storage.persisted())) return true;
      return await navigator.storage.persist();
    }
  } catch {
    /* noop */
  }
  return false;
}
