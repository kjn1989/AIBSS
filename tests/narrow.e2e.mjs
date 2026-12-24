// 幅320の画面(iPhone SE の第1世代と、iPhone の「拡大表示」)で、主な画面が崩れていないか。
// 拡大表示は、字を大きくしたい人が使う設定。ここで「ホームラン」が画面の外へ出ていた(2026-12-24)。
// 日本語と英語、ふつうの画面と屋外モードで、上から下まで送りながら測る。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStore } from './helpers/store.mjs';
import { generateDemoData } from '../src/lib/demo.js';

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
const PORT = 4238;
const URL_ = process.env.NARROW_URL || `http://localhost:${PORT}/`;
const SHOTS = process.env.NARROW_SHOTS; // 目で見たいとき: 画面を残す場所
const server = process.env.NARROW_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => { setTimeout(r, 500); }); }

let fail = 0;
const ok = (n, c, d = '') => { console.log(`${c ? 'ok' : 'NG'} - ${n}${c ? '' : ' :: ' + d}`); if (!c) fail++; };

// ---- 映す試合: デモの3試合目を、55打席まで進めたところ ----
const { reducer, initialState } = await loadStore();
const strip = (x) => JSON.parse(JSON.stringify(x).replaceAll('demo-', 'x').replaceAll('"origin":"demo"', '"origin":"live"'));
function running(lang) {
  const base = { ...initialState, settings: { ...initialState.settings, lang, teamName: lang === 'ja' ? '湾岸ベアーズ' : 'Bay Bears' } };
  let g = 0; let n = 0;
  const watch = (s, a) => {
    if (a.type === 'CREATE_GAME') g += 1;
    const next = reducer(s, a);
    if (g === 3 && a.type === 'CONFIRM_PLAY') { n += 1; if (n === 55) throw Object.assign(new Error('stop'), { state: next }); }
    return next;
  };
  const past = generateDemoData(reducer, base);
  try { generateDemoData(watch, base); } catch (e) {
    if (!e.state) throw e;
    const { recorder, recorders, ...live } = e.state.games[e.state.currentGameId]; // eslint-disable-line no-unused-vars
    return strip({ players: past.players, settings: base.settings, games: { ...Object.fromEntries(past.games.slice(0, 2).map((x) => [x.id, x])), [live.id]: { ...live, updatedAt: Date.now() } }, currentGameId: live.id });
  }
  throw new Error('55打席まで進みませんでした');
}
const STATE = { ja: running('ja'), en: running('en') };

// ---- 画面の中で測る ----
const measure = () => {
  const out = [];
  const cls = (e) => String(e.closest('[class]')?.className?.baseVal ?? e.closest('[class]')?.className ?? '').slice(0, 30);
  const main = document.querySelector('.main');
  const sideways = (e) => { for (let q = e; q && q !== document.body; q = q.parentElement) if (q !== main && /auto|scroll/.test(getComputedStyle(q).overflowX) && q.scrollWidth > q.clientWidth + 1) return true; return false; };
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`ページが横に動く ${document.documentElement.scrollWidth}`);
  if (main && main.scrollWidth > main.clientWidth + 1) out.push(`中身が横に動く ${main.scrollWidth}/${main.clientWidth}`);
  // 「…」で切っている分は、見えている所までを文字の範囲とする
  const shown = (e, r) => { let { left, right } = r; for (let q = e; q && q !== document.body; q = q.parentElement) if (getComputedStyle(q).overflowX !== 'visible') { const c = q.getBoundingClientRect(); left = Math.max(left, c.left); right = Math.min(right, c.right); } return { left, right, top: r.top, bottom: r.bottom }; };
  const texts = [];
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const s = n.textContent.trim(); const e = n.parentElement;
    if (!s || !e || e.closest('script,style,.sr-only,svg,option,noscript') || getComputedStyle(e).visibility === 'hidden') continue;
    const g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const v = shown(e, r); if (v.right - v.left < 1) continue;
    if (!sideways(e) && (v.right > innerWidth + 1 || v.left < -1)) out.push(`画面の外へ出る「${s.slice(0, 16)}」.${cls(e)} ${Math.round(v.left)}〜${Math.round(v.right)}`);
    const lines = new Set([...g.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top / 4))).size;
    const chars = [...s.replace(/\s/g, '')].length;
    // スコアシートの日本語の欄は、もともと1文字ずつ縦に並べている
    if (lines >= 3 && chars / lines <= 2.2 && !(e.closest('.ss-cell') && /[^\x00-\x7f]/.test(s))) out.push(`縦に割れる「${s.slice(0, 16)}」.${cls(e)} ${chars}字を${lines}行`);
    texts.push({ s, e, v });
  }
  for (const x of document.querySelectorAll('button, .pill')) {
    const c = x.getBoundingClientRect(); if (c.width < 2 || c.height < 2 || x.closest('.sr-only')) continue;
    const cut = getComputedStyle(x).textOverflow === 'ellipsis';
    const g = document.createRange(); g.selectNodeContents(x); const t = g.getBoundingClientRect();
    if (!cut && (t.width > c.width + 1 || t.height > c.height + 1)) out.push(`枠からあふれる「${x.innerText.replace(/\s+/g, ' ').slice(0, 16)}」.${cls(x)} 文字${Math.round(t.width)}×${Math.round(t.height)} 枠${Math.round(c.width)}×${Math.round(c.height)}`);
    if (!sideways(x) && (c.right > innerWidth + 1 || c.left < -1)) out.push(`ボタンが画面の外「${x.innerText.slice(0, 16)}」${Math.round(c.left)}〜${Math.round(c.right)}`);
  }
  // 同じ行に並ぶものどうしの重なり(名前が、となりのボタンの下へもぐる)
  for (const row of document.querySelectorAll('.app-header, .fullscreen-header, .watch-header, .row, .sb-head')) {
    const bs = [...row.querySelectorAll('button, select')];
    for (const t of texts) {
      if (!row.contains(t.e)) continue;
      for (const x of bs) {
        if (x.contains(t.e) || t.e.contains(x)) continue;
        const r = x.getBoundingClientRect();
        if (Math.min(t.v.right, r.right) - Math.max(t.v.left, r.left) > 2 && Math.min(t.v.bottom, r.bottom) - Math.max(t.v.top, r.top) > 2) out.push(`重なる「${t.s.slice(0, 12)}」と「${(x.innerText || x.value || '').replace(/\s+/g, ' ').slice(0, 8)}」.${cls(t.e)}`);
      }
    }
  }
  return out;
};

// ---- 見る画面 ----
const L = { ja: { flow: '流れ', sheet: 'スコアシート', start: '試合開始', twelve: 'この12人', detail: 'くわしく' }, en: { flow: 'game flow', sheet: 'score sheet', start: 'Start Game', twelve: 'Start with these', detail: 'Detailed' } };
const tab = (n) => async (p) => { await p.locator('nav.tabbar button').nth(n).click(); await p.waitForTimeout(350); };
const VIEWS = [
  { v: '最初の画面', empty: true },
  { v: '試合の準備', noGame: true, go: tab(1) },
  { v: '今日のメンバー', noGame: true, go: async (p, l) => { await tab(1)(p); await p.locator('.mode-opt', { hasText: l.detail }).click(); await p.locator('.main input[placeholder]').first().fill('Rivals'); await p.locator('button', { hasText: l.start }).first().click(); await p.waitForTimeout(600); }, scroll: '.sheet' },
  { v: 'ホーム' },
  { v: 'スコア入力', go: tab(1) },
  { v: '打球の方向', go: async (p) => { await tab(1)(p); await p.locator('.result-pad button').first().click(); await p.waitForTimeout(500); } },
  { v: 'オーダー', go: tab(2) },
  { v: '成績', go: tab(3) },
  { v: '選手のページ', go: async (p) => { await tab(3)(p); await p.locator('.main tbody tr td, .main .row').first().click(); await p.waitForTimeout(500); }, scroll: '.fullscreen-body' },
  { v: '試合結果', go: tab(4) },
  { v: '流れ', go: async (p, l) => { await tab(4)(p); await p.locator('.card button', { hasText: l.flow }).first().click(); await p.waitForTimeout(600); }, scroll: '.sheet' },
  { v: 'スコアシート', go: async (p, l) => { await tab(4)(p); await p.locator('.card button', { hasText: l.sheet }).first().click(); await p.waitForTimeout(600); }, scroll: '.fullscreen-body' },
  { v: '設定', go: async (p) => { await p.click('button.header-gear:not(.outdoor-toggle)'); await p.waitForTimeout(350); await p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await p.waitForTimeout(250); } },
  { v: '交代ボード', go: async (p) => { await tab(1)(p); await p.click('.sit-changebtn'); await p.waitForTimeout(450); }, scroll: '.sb-order' },
  { v: '観戦ページ', live: true, scroll: 'html' },
];

const b = await chromium.launch({ executablePath: resolveChromium() });
const bad = []; const seen = [];
const look = async ({ lang, outdoor, view }) => {
  const name = `${lang === 'ja' ? '日本語' : '英語'}・${outdoor ? '屋外' : 'ふつう'}・${view.v}`;
  const ctx = await b.newContext({ viewport: { width: 320, height: 568 }, locale: lang === 'ja' ? 'ja-JP' : 'en-US', timezoneId: lang === 'ja' ? 'Asia/Tokyo' : 'America/Los_Angeles', serviceWorkers: 'block' });
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => bad.push(`${name}: ${e.message}`)); p.on('dialog', (d) => d.accept());
  try {
    const state = structuredClone(STATE[lang]); state.settings.outdoor = outdoor;
    if (view.noGame) { delete state.games[state.currentGameId]; state.currentGameId = null; }
    await p.goto(`${URL_}privacy.html`);
    await p.evaluate(({ s, lang: l, empty }) => {
      localStorage.clear(); localStorage.setItem('bbscorer.lang', l);
      if (empty) return;
      localStorage.setItem('bbscorer.profiles.v1', JSON.stringify({ activeId: 'n', profiles: [{ id: 'n', name: s.settings.teamName, edition: '草野球' }] }));
      localStorage.setItem('bbscorer.v1.profile.n', JSON.stringify(s));
    }, { s: state, lang, empty: !!view.empty || !!view.live });
    if (view.live) {
      const g = STATE[lang].games[STATE[lang].currentGameId];
      await ctx.addInitScript(({ team, game, players }) => {
        window.__AIBSS_TEST_LIVE__ = {
          get: () => 'T', create: () => 'T', revoke: () => {},
          view: () => Promise.resolve({ teamName: team, edition: '草野球', gameId: game.id, updatedAt: game.updatedAt, game, players, list: [{ id: game.id, date: game.date, opponent: game.opponent, status: game.status, myScore: game.myScore, oppScore: game.oppScore }] }),
          presence: () => Promise.resolve({ viewers: 12, cheers: [], now: Date.now() }), cheer: () => Promise.resolve({ ok: true }), stats: () => Promise.resolve({}),
        };
      }, { team: STATE[lang].settings.teamName, game: g, players: STATE[lang].players });
    }
    await p.goto(`${URL_}?lang=${lang}${view.live ? '&live=T' : ''}`);
    await p.waitForSelector(view.live ? '.watch-header' : 'nav.tabbar'); await p.waitForTimeout(view.live ? 1100 : 550);
    if (view.empty && outdoor) { await p.click('.outdoor-toggle'); await p.waitForTimeout(150); }
    await view.go?.(p, L[lang]);
    const at = (move) => p.evaluate(({ q, m }) => { const e = q === 'html' ? document.scrollingElement : document.querySelector(q); if (!e) return -1; if (m) e.scrollTop += Math.round(e.clientHeight * 0.85); return e.scrollTop; }, { q: view.scroll || '.main', m: move });
    const found = new Set();
    for (let i = 0; i < 20; i += 1) {
      for (const x of await p.evaluate(measure)) found.add(x);
      if (SHOTS && i < 3) await p.screenshot({ path: path.join(SHOTS, `${name}-${i}.png`) });
      const before = await at(false); await at(true); await p.waitForTimeout(120);
      if (await at(false) === before) break;
    }
    seen.push(name); for (const x of found) bad.push(`${name}: ${x}`);
  } catch (e) { bad.push(`${name}: 開けません ${e.message.split('\n')[0]}`); }
  await ctx.close();
};
const jobs = ['ja', 'en'].flatMap((lang) => [false, true].flatMap((outdoor) => VIEWS.map((view) => ({ lang, outdoor, view }))));
const total = jobs.length;
await Promise.all(Array.from({ length: 2 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await look(j); }));
await b.close();
ok(`幅320で、${total}画面(${VIEWS.length}種類×日英×屋外)を開けた`, seen.length === total, `${seen.length}/${total}`);
for (const [n, re] of [['横にはみ出さない', /横に動く|画面の外/], ['文字が縦に割れない', /縦に割れる/], ['文字がボタンの枠に収まる', /枠からあふれる/], ['名前がとなりのボタンの下へもぐらない', /重なる/]]) {
  const l = bad.filter((x) => re.test(x)); ok(n, !l.length, `${l.length}か所\n      ${l.slice(0, 30).join('\n      ')}`);
}
const rest = bad.filter((x) => !/横に動く|画面の外|縦に割れる|枠からあふれる|重なる/.test(x));
ok('途中でエラーが出ない', !rest.length, rest.slice(0, 10).join(' / '));
server?.kill();
console.log(fail ? `\n${fail}件 失敗` : '\n全部通りました');
process.exit(fail ? 1 : 0);
