// 記録が消えない(2つの控え・まちがった場所へ書かない)のe2e
// 他社アプリの口コミでいちばん重い不満が「データが全部消えた」。ここが守られているかを、本当に消して確かめる。
// 守りたいこと:
//  - 選手・設定・チームの一覧は、localStorage と IndexedDB の両方に書かれている
//    (IndexedDB の開き方が2か所で食い違い、控えが書かれていなかったことがある)
//  - localStorage が丸ごと消えても、開き直せば、チーム・選手・試合が戻る
//  - 消したチームは、設定から元に戻せる
//  - 別のタブでチームを切り替えても、このタブの記録が、別のチームへ混ざらない
//  - 試合の中身だけが消えたとき、空の試合を保存・送信しない。クラウドにあれば、そこから戻る
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function resolveChromium() {
  const base = '/opt/pw-browsers';
  const candidates = [path.join(base, 'chromium')];
  for (const d of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    if (d.startsWith('chromium-')) candidates.push(path.join(base, d, 'chrome-linux', 'chrome'));
  }
  for (const c of candidates) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return undefined;
}
const PORT = 4218;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 500)); }

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + d}`); if (!c) fail++; };
const b = await chromium.launch({ executablePath: resolveChromium() });

// 端末の中の記憶を、そのまま読む
const inside = (p) => p.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('aibss'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = (st) => new Promise((res) => {
    const t = db.transaction(st); const k = t.objectStore(st).getAllKeys(); const v = t.objectStore(st).getAll();
    t.oncomplete = () => res(k.result.map((key, i) => [key, v.result[i]]));
  });
  const kv = Object.fromEntries((await all('kv')).map(([k, v]) => [k, JSON.parse(v)]));
  const games = (await all('games')).map(([k, v]) => ({ key: k, id: v.gameId, stub: !!v.game._stub, logs: (v.game.playLogs || []).length }));
  db.close();
  const reg = JSON.parse(localStorage.getItem('bbscorer.profiles.v1') || 'null');
  const team = (id) => { const s = JSON.parse(localStorage.getItem(`bbscorer.v1.profile.${id}`) || 'null'); return s && { name: s.settings.teamName, players: s.players.map((x) => x.name), games: (s.gameIndex || []).map((g) => g.id) }; };
  return { kv, games, reg, teams: Object.fromEntries((reg?.profiles || []).map((x) => [x.id, team(x.id)])) };
});
const wait = (p, ms) => p.waitForTimeout(ms);
const openSettings = async (p) => { await p.click('button[aria-label="設定"]'); await wait(p, 400); };

try {
  // ---- localStorage が丸ごと消えても戻る ----
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
    const p = await ctx.newPage(); p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
    p.on('dialog', (d) => d.accept());
    await p.goto(URL_, { waitUntil: 'load' }); await wait(p, 900);
    await openSettings(p);
    await p.locator('label:has-text("チーム名") + input').first().fill('消えないチーム'); await wait(p, 200);
    await p.click('button:has-text("デモデータを投入")'); await wait(p, 900);
    const a = await inside(p);
    const id = a.reg.activeId; const key = `bbscorer.v1.profile.${id}`;
    ok('選手と設定の控えが、IndexedDB にもある', a.kv[key]?.players?.length === a.teams[id].players.length && a.teams[id].players.length > 0, `${a.kv[key]?.players?.length} / ${a.teams[id].players.length}`);
    ok('チームの一覧の控えも、IndexedDB にある', a.kv['bbscorer.profiles.v1']?.activeId === id && a.kv['bbscorer.profiles.v1'].profiles[0].name === '消えないチーム', JSON.stringify(a.kv['bbscorer.profiles.v1']));

    await p.evaluate(() => localStorage.clear());
    await p.reload({ waitUntil: 'load' }); await wait(p, 1200);
    const c = await inside(p);
    ok('localStorage が消えても、同じチームで開く', c.reg?.activeId === id && c.teams[id]?.name === '消えないチーム', JSON.stringify(c.reg));
    ok('選手が全員戻る', JSON.stringify(c.teams[id]?.players) === JSON.stringify(a.teams[id].players), JSON.stringify(c.teams[id]?.players));
    ok('試合も、中身ごと戻る', c.teams[id]?.games.length === a.teams[id].games.length && c.games.length === a.games.length && c.games.every((g) => !g.stub && g.logs > 0), JSON.stringify(c.games));

    // ---- 消したチームを元に戻す ----
    await openSettings(p).catch(() => {});
    await p.locator('button:has-text("＋ チームを追加")').first().click(); await wait(p, 300);
    await p.locator('input[name="new-team-name"]').fill('もう1つのチーム');
    await p.locator('.card:has(input[name="new-team-name"]) button.primary').first().click(); await wait(p, 1400);
    const d = await inside(p);
    ok('チームを足しても、前のチームはそのまま', d.reg.profiles.length === 2 && d.teams[id]?.players.length === a.teams[id].players.length && d.reg.activeId !== id, JSON.stringify(d.reg));
    await openSettings(p).catch(() => {});
    await p.locator('.row:has-text("消えないチーム") button:has-text("削除")').first().click(); await wait(p, 600);
    ok('消したチームが「元に戻す」に出る(選手と試合の数つき)', /消えないチーム[\s\S]*選手[\s\S]*試合/.test(await p.locator('.card:has-text("消えないチーム")').first().innerText().catch(() => '')), (await p.locator('.main').innerText()).slice(0, 300));
    await p.locator('.row:has-text("消えないチーム") button.primary').first().click(); await wait(p, 1500);
    const e = await inside(p);
    ok('押すと、選手も試合も元どおり', e.reg.activeId === id && e.teams[id]?.players.length === a.teams[id].players.length && e.teams[id]?.games.length === a.teams[id].games.length, JSON.stringify(e.teams[id]));

    // ---- 別のタブで切り替えても、混ざらない ----
    const q = await ctx.newPage(); q.setDefaultTimeout(8000); q.on('dialog', (x) => x.accept());
    await q.goto(URL_, { waitUntil: 'load' }); await wait(q, 900);
    const other = e.reg.profiles.find((x) => x.id !== id);
    await openSettings(q);
    await q.locator(`[role="button"]:has-text("${other.name}")`).first().click(); await wait(q, 1400);
    const f = await inside(q);
    ok('別のタブで、もう1つのチームに切り替えた', f.reg.activeId === other.id, f.reg.activeId);
    // はじめのタブは「消えないチーム」を開いたまま。ここで変更する
    await openSettings(p).catch(() => {});
    await p.locator('label:has-text("チーム名") + input').first().fill('消えないチーム2'); await wait(p, 700);
    const g = await inside(p);
    ok('はじめのタブの変更は、開いていたチームに入る', g.teams[id]?.name === '消えないチーム2' && g.reg.profiles.find((x) => x.id === id).name === '消えないチーム2', JSON.stringify(g.teams[id]));
    ok('切り替えた先のチームには、混ざらない', g.teams[other.id]?.name === other.name && g.teams[other.id]?.players.length === 0 && g.reg.profiles.find((x) => x.id === other.id).name === other.name, JSON.stringify(g.teams[other.id]));
    await ctx.close();
  }

  // ---- 試合の中身だけが消えた ----
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' });
    const pushed = [];
    let remote = [];
    await ctx.exposeFunction('__push', (g) => { pushed.push(g); });
    await ctx.exposeFunction('__remote', () => remote);
    await ctx.addInitScript(() => {
      window.__AIBSS_TEST_CLOUD__ = {
        settings: { officialTeamId: 'T1', officialRole: 'owner' },
        connect(cb) {
          cb.onStatus('on'); cb.onPlayers([]);
          const ready = window.__remote().then((games) => { cb.onGames(games); return true; });
          return { ready, pushGame(g) { window.__push({ id: g.id, stub: !!g._stub, logs: (g.playLogs || []).length }); }, pushPlayer() {}, teardown() {} };
        },
      };
    });
    const p = await ctx.newPage(); p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => { console.log('EXC:', e.message); fail++; });
    p.on('dialog', (d) => d.accept());
    await p.goto(URL_, { waitUntil: 'load' }); await wait(p, 900);
    await openSettings(p);
    await p.click('button:has-text("デモデータを投入")'); await wait(p, 600);
    await p.click('nav button:has-text("スコア入力")'); await wait(p, 400);
    await p.click('button:has-text("くわしく")').catch(() => {});
    await p.fill('input[placeholder="対戦相手名"]', '中身が消える試合');
    await p.click('button:has-text("試合開始")'); await wait(p, 500);
    if (await p.locator('.sheet').filter({ hasText: '今日のメンバー' }).count()) { await p.click('.sheet-actions button.primary'); await wait(p, 500); }
    const autoSet = p.locator('button:has-text("登録選手から打順を自動セット")');
    if (await autoSet.count()) { await autoSet.click(); await wait(p, 400); }
    for (let i = 0; i < 2; i++) { await p.locator('button:has-text("ボール")').first().click().catch(() => {}); await wait(p, 200); }
    await wait(p, 1500);
    const mine = (await inside(p)).games.find((g) => !g.id.startsWith('demo-'));
    ok('試合がクラウドへ送られている', pushed.some((x) => x.id === mine?.id && !x.stub), JSON.stringify(pushed));
    // クラウドにある中身を控えておき、手元の試合の中身だけを消す
    const full = await p.evaluate((k) => new Promise((res) => { const r = indexedDB.open('aibss'); r.onsuccess = () => { const db = r.result; const q = db.transaction('games').objectStore('games').get(k); q.onsuccess = () => { db.close(); res(q.result.game); }; }; }), mine.key);
    const wipe = () => p.evaluate(() => new Promise((res) => { const r = indexedDB.deleteDatabase('aibss'); r.onsuccess = () => res('消した'); r.onblocked = () => res('消せない'); r.onerror = () => res('失敗'); }));
    ok('(準備)試合の置き場だけを消す', (await wipe()) === '消した');
    pushed.length = 0;
    await p.reload({ waitUntil: 'load' }); await wait(p, 2200);
    const h = await inside(p);
    ok('中身の無い試合を、手元に保存しない', h.games.every((g) => !g.stub), JSON.stringify(h.games));
    ok('中身の無い試合を、クラウドへ送らない(みんなの記録を空で上書きしない)', pushed.length === 0, JSON.stringify(pushed));
    // 同じ試合がクラウドにあれば、そこから戻る(手元の時刻のほうが新しくても)
    remote = [{ ...full, updatedAt: (full.updatedAt || 0) - 1000 }];
    await p.reload({ waitUntil: 'load' }); await wait(p, 2200);
    const j = await inside(p);
    const back = j.games.find((g) => g.id === mine.id);
    ok('クラウドにあれば、中身が戻る', !!back && !back.stub && back.logs === (full.playLogs || []).length, JSON.stringify(j.games));
    await ctx.close();
  }
} catch (e) {
  console.log('ERROR:', e.message); fail++;
} finally {
  await b.close(); server.kill();
}
console.log(fail === 0 ? '\n✓ keep PASS' : `\n✗ keep FAIL (${fail})`);
process.exit(fail ? 1 : 0);
