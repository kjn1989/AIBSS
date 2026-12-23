// ============================================================
// ストア版だけ: 記録の控えを、アプリ専用のファイルにも残す(3つめの控え)
//
// 画面の中の記憶(localStorage / IndexedDB)は、端末の空きが足りなくなると、OSが断りなく消すことがある。
// アプリのファイルは勝手には消されず、iPhoneのバックアップ(iCloud・パソコン)にも入る。
// 書くのは、変わったものだけ。読むのは、画面の中の記憶が両方とも空だったとき・試合の中身が欠けていたときだけ。
//
//   aibase/registry.json             チームの一覧と、いま開いているチーム(localStorage と同じ文字列)
//   aibase/<チーム>/team.json        選手・設定・試合の索引(同上)
//   aibase/<チーム>/games/<試合>.json  試合の本体
//   aibase/<チーム>/index.json       書き終えた試合 { 試合ID: updatedAt }。試合のファイルのあとに書く
//                                    (途中でアプリが終わったら、次に開いたときに書き直す目印になる)
// ============================================================
import { isNative } from './nativeBridge.js';

const ROOT = 'aibase';
const WAIT = 4000; // 最後にまとめて書くまでの間。試合中は1球ごとに変わるので、毎回は書かない

let opened = null;
const files = () => {
  opened ||= import('@capacitor/filesystem').then(({ Filesystem, Directory, Encoding }) => {
    // Library は、ほかのアプリや「ファイル」アプリからは見えない置き場
    const at = (path) => ({ path: `${ROOT}/${path}`, directory: Directory.Library });
    return {
      write: (path, data) => Filesystem.writeFile({ ...at(path), data, encoding: Encoding.UTF8, recursive: true }),
      read: async (path) => (await Filesystem.readFile({ ...at(path), encoding: Encoding.UTF8 })).data,
      remove: (path) => Filesystem.deleteFile(at(path)),
    };
  });
  return opened;
};
const readJSON = async (fs, path) => { try { return JSON.parse(await fs.read(path)); } catch { return null; } };
const gameFile = (id, gameId) => `${id}/games/${encodeURIComponent(gameId)}.json`;

// ---- 書く ----
const waiting = new Map(); // チーム -> { team, games }
const wrote = new Map(); // チーム -> { team, index }(ファイルにある内容)
const known = new Map(); // チーム -> 開いてから手元にあった試合。消した試合を見分けるため
let registry = { next: null, wrote: null };
let timer = null;
let running = null;

const later = () => { if (!timer) timer = setTimeout(mirrorNow, WAIT); };

// id: チーム(プロフィール)のID / team: localStorage に入れたのと同じ文字列
// games: 試合。まだ読み込んでいないときは null(試合のファイルには触らない)
export function mirrorTeam(id, team, games) {
  if (!isNative() || !id) return;
  waiting.set(id, { team, games: games || waiting.get(id)?.games || null });
  if (!known.has(id)) known.set(id, new Set());
  for (const gid of Object.keys(games || {})) known.get(id).add(gid);
  later();
}

export function mirrorRegistry(json) {
  if (!isNative()) return;
  registry.next = json;
  later();
}

async function writeTeam(fs, id, { team, games }) {
  const seen = wrote.get(id) || { team: null, index: await readJSON(fs, `${id}/index.json`) || {} };
  wrote.set(id, seen);
  if (seen.team !== team) { await fs.write(`${id}/team.json`, team); seen.team = team; }
  if (!games) return;
  const index = { ...seen.index };
  let changed = false;
  for (const g of Object.values(games)) {
    if (!g?.id || g._stub || index[g.id] === (g.updatedAt || 0)) continue;
    await fs.write(gameFile(id, g.id), JSON.stringify(g));
    index[g.id] = g.updatedAt || 0;
    changed = true;
  }
  for (const gid of Object.keys(index)) {
    // 消した試合は、控えからも消す。手元に一度も現れていない試合は、読めていないだけかもしれないので残す
    if (games[gid] || !known.get(id)?.has(gid)) continue;
    await fs.remove(gameFile(id, gid)).catch(() => {});
    delete index[gid];
    changed = true;
  }
  if (changed) { await fs.write(`${id}/index.json`, JSON.stringify(index)); seen.index = index; }
}

// たまっている分を、いますぐ書く(アプリが裏に回るとき・テスト)
export function mirrorNow() {
  clearTimeout(timer);
  timer = null;
  if (!isNative()) return Promise.resolve();
  running = (running || Promise.resolve()).then(async () => {
    const jobs = [...waiting];
    waiting.clear();
    const reg = registry.next;
    if (!jobs.length && (!reg || reg === registry.wrote)) return;
    try {
      const fs = await files();
      for (const [id, job] of jobs) await writeTeam(fs, id, job);
      if (reg && reg !== registry.wrote) { await fs.write('registry.json', reg); registry.wrote = reg; }
    } catch {
      /* 書けなくても、画面の中の記憶には残っている。次に変わったときに、また書く */
    }
  });
  return running;
}

// ---- 読む ----
// チームの一覧(文字列)。無ければ null
export async function readRegistryFile() {
  if (!isNative()) return null;
  try {
    const raw = await (await files()).read('registry.json');
    const reg = JSON.parse(raw);
    return Array.isArray(reg?.profiles) && reg.profiles.length && reg.activeId ? raw : null;
  } catch {
    return null;
  }
}

// 1チームぶんの、選手・設定・試合の索引(文字列)。無ければ null
export async function readTeamFile(id) {
  if (!isNative()) return null;
  try {
    const raw = await (await files()).read(`${id}/team.json`);
    return JSON.parse(raw) ? raw : null;
  } catch {
    return null;
  }
}

// 試合の本体。戻り値: { [id]: game }(読めたものだけ)
export async function readGameFiles(id, ids) {
  const out = {};
  if (!isNative() || !id) return out;
  try {
    const fs = await files();
    for (const gid of ids) {
      const g = await readJSON(fs, gameFile(id, gid));
      if (g?.id === gid && !g._stub) out[gid] = g;
    }
  } catch {
    /* 読めた分だけ返す */
  }
  return out;
}
