// ============================================================
// 端末の中のデータベース(IndexedDB)の開き方
//
// 「試合の本体」(gameStore.js)と「選手・設定の控え」(durableStore.js)は、同じデータベースに入っている。
// 開き方(版の番号と、中の棚)を2か所に書いていたら、片方の番号を上げたときに、もう片方が
// 「古い番号では開けない(VersionError)」で、だまって何も保存しなくなっていた。
// 控えが空のままで、localStorage が消えても戻せない状態だった。開くのはここだけにする。
// ============================================================
const DB_NAME = 'aibss';
const DB_VERSION = 2; // v1: kv(控え) / v2: games(試合の本体)を追加。棚を増やすときは、ここだけを上げる
export const KV = 'kv';
export const GAMES = 'games';

let opening = null;

export function openDB() {
  if (opening) return opening;
  const p = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no-idb')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
      // key は `${プロフィールキー}::${試合ID}`。チームごとに独立させる
      if (!db.objectStoreNames.contains(GAMES)) db.createObjectStore(GAMES).createIndex('profile', 'profileKey', { unique: false });
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => { if (opening === p) opening = null; };
      db.onversionchange = () => { db.close(); forget(); }; // 別の画面が、新しい版で開こうとしている
      db.onclose = forget; // OSが裏で閉じた。次に使うときに開き直す
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  opening = p;
  p.catch(() => { if (opening === p) opening = null; }); // 一度の失敗を、開いている間ずっと引きずらない
  return p;
}

// 1回の読み書き。work(棚, 返す値を決める関数) を1つのまとまりとして行い、全部書けたら返す。
// 裏で閉じられた接続をつかんでいたら、開き直して1回だけやり直す
export async function withStore(name, mode, work) {
  for (let again = false; ; again = true) {
    const db = await openDB();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(name, mode);
        let out;
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
        work(tx.objectStore(name), (v) => { out = v; });
      });
    } catch (e) {
      if (again || !['InvalidStateError', 'UnknownError'].includes(e?.name)) throw e;
      opening = null;
      try { db.close(); } catch { /* もう閉じている */ }
    }
  }
}
