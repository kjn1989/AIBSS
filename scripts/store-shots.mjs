// ストア(App Store / Google Play)に載せる画像を、アプリの実画面から作り直す。
//   npm run build && node scripts/store-shots.mjs            … 全部
//   node scripts/store-shots.mjs ja board                    … 日本語の「交代」だけ
// できる場所: store/<言語>/<画面の大きさ>-<順番>-<名前>.jpg
//
// 画面に映る試合は、デモの台本(src/lib/demo.js)を途中で止めたもの。記録の処理は本物なので、
// アプリの見た目や記録の形が変わったら、これを実行し直すだけで画像も新しくなる。
// ストア版だけで違う所(印刷→PDF など)が画像と食い違わないよう、アプリの中で動いているのと
// 同じ状態にして撮る(tests/helpers/native.mjs)。観戦ページだけは、見る人のブラウザの画面。
//
// 大きさは、App Store Connect が求めるもの(2026-12 時点)。
//   6.3  1206×2622 … 必須(iPhone with Dynamic Island, medium display)
//   6.9  1320×2868 … 大きい画面用(無ければ小さい方から作られるが、文字がぼやける)
// 透明の情報を持つ画像は受け付けてもらえないので、JPEG で書き出す。
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStore } from '../tests/helpers/store.mjs';
import { nativeInit } from '../tests/helpers/native.mjs';
import { generateDemoData } from '../src/lib/demo.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [onlyLang, onlyName] = process.argv.slice(2);
// 空いている番号を使う(決め打ちだと、動いたままの別のサーバーの、古い画面を撮ってしまう)
const PORT = await new Promise((res) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)); }); });
const URL_ = `http://localhost:${PORT}/`;
const TEAM = { ja: '港ベアーズ', en: 'Bay Bears' };

// ---- 映す試合 ----
const { reducer, initialState } = await loadStore();
const strip = (x) => JSON.parse(JSON.stringify(x).replaceAll('demo-', 'x').replaceAll('"origin":"demo"', '"origin":"live"'));
function stateAt(lang, plays) { // 3試合目を、plays 打席まで進めたところで止める(null なら最後まで)
  // 英語の画像は、海外のチーム(シーズンは1月から)として撮る
  const base = { ...initialState, settings: { ...initialState.settings, lang, teamName: TEAM[lang], ...(lang === 'en' ? { abroad: true, yearStartMonth: 1 } : {}) } };
  let g = 0; let n = 0;
  const watch = (s, a) => {
    if (a.type === 'CREATE_GAME') g += 1;
    const next = reducer(s, a);
    if (g === 3 && a.type === 'CONFIRM_PLAY') { n += 1; if (n === plays) throw Object.assign(new Error('stop'), { state: next }); }
    return next;
  };
  const past = generateDemoData(reducer, base);
  if (plays == null) return strip({ players: past.players, settings: base.settings, games: Object.fromEntries(past.games.map((x) => [x.id, x])), currentGameId: past.games[2].id });
  try { generateDemoData(watch, base); } catch (e) {
    if (!e.state) throw e;
    // 記録係の札(この端末ではない人が記録中)は外す。付いていると、入力の画面ではなく観戦の画面になる
    const { recorder, recorders, ...live } = e.state.games[e.state.currentGameId]; // eslint-disable-line no-unused-vars
    return strip({ players: past.players, settings: base.settings, games: { ...Object.fromEntries(past.games.slice(0, 2).map((x) => [x.id, x])), [live.id]: { ...live, updatedAt: Date.now() } }, currentGameId: live.id });
  }
  throw new Error(`${plays} 打席までありません`);
}

// ---- 見せる画面 ----
const PH = { ja: '吉田', en: 'Navarro' };
const SCENES = [
  {
    name: 'score', plays: 59,
    ja: ['草野球のスコアを、\n**スマホひとつで。**', '結果を押すだけ。成績もスコアシートも自動'],
    en: ['Keep score\n**on your phone.**', 'Tap the result. Stats and the score sheet fill in'],
    go: async (p) => { await p.locator('nav button').nth(1).click(); },
  },
  {
    name: 'board', plays: 55,
    ja: ['選手交代は、\n**2人を押すだけ。**', '代打・継投・守備の入れ替えを、1枚の画面で'],
    en: ['Substitutions:\n**just tap two players.**', 'Hitters, relievers and fielders on one board'],
    go: async (p, lang) => {
      await p.locator('nav button').nth(1).click(); await p.waitForTimeout(500);
      await p.click('.sit-changebtn'); await p.waitForTimeout(600);
      await p.click(`.sb-seat:has-text("${PH[lang]}")`); await p.waitForTimeout(900);
    },
  },
  {
    name: 'watch', plays: 58, live: true,
    ja: ['来られない人も、\n**その場で応援。**', 'リンクを送るだけ。見る人は登録もアプリも不要'],
    en: ['Friends can cheer\n**from anywhere.**', 'Just send a link. No app, no sign-up to watch'],
  },
  {
    name: 'flow', plays: null,
    ja: ['どこで試合が動いたか、\n**ひと目で分かる。**', '勝つ確率の線で、ヤマ場をふり返る'],
    en: ['See exactly where\n**the game turned.**', 'A win-chance line shows the big moments'],
    go: async (p, lang) => {
      await p.locator('nav button').nth(4).click(); await p.waitForTimeout(500);
      await p.locator('.card button', { hasText: lang === 'ja' ? '流れ' : /flow/i }).first().click(); await p.waitForTimeout(700);
    },
  },
  {
    name: 'stats', plays: null,
    ja: ['打率も防御率も、\n**記録すれば自動で。**', 'チームのタイトル争いと、一人ひとりの成績'],
    en: ['Stats and rankings,\n**done for you.**', 'Team leaders and every player’s numbers'],
    go: async (p) => { await p.locator('nav button').nth(3).click(); },
  },
  {
    name: 'sheet', plays: null,
    ja: ['スコアシートは、\n**PDFで送る・印刷する。**', '全員打ち・途中で抜けた人・DH解除にも対応'],
    en: ['A full score sheet,\n**as a PDF to share.**', 'Covers bat-everyone, early leavers, DH changes'],
    go: async (p, lang) => {
      await p.locator('nav button').nth(4).click(); await p.waitForTimeout(500);
      await p.locator('.card button', { hasText: lang === 'ja' ? 'スコアシート' : 'score sheet' }).first().click();
    },
  },
];
const SIZES = [['6.9', 440, 956, 390], ['6.3', 402, 874, 356]]; // 名前・画像の幅と高さ(3倍で書き出す)・中に置く画面の幅
const CAP = 0.2; // 上の見出しに使う高さの割合
const VIEW = 390; // アプリを開く幅。どの大きさの画像でも、同じ並びの画面を映す

// 観戦ページに届いている応援(見本)
function presence(game) {
  const mine = game.playLogs.filter((l) => l.kind === 'atbat');
  const last = mine[mine.length - 1];
  const scored = mine.filter((l) => l.payload.runs);
  const cheers = [...new Set([last, ...scored.slice(-3)])].flatMap((l, i) => [{ log: l.id, stamp: 'clap', n: 14 - i * 3 }, { log: l.id, stamp: 'fire', n: 6 - i }]);
  return { viewers: 23, cheers, recent: [], total: cheers.reduce((a, c) => a + c.n, 0), players: [], wallet: 38 };
}

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-server.pid); } catch { /* もう終わっている */ } };
let bad = 0;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(URL_)).ok) break; } catch { /* 起動待ち */ } await new Promise((r) => setTimeout(r, 200)); }
  const browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : { channel: 'chrome' });
  const jobs = [];
  for (const lang of ['ja', 'en']) for (const [i, scene] of SCENES.entries()) for (const size of SIZES) {
    if ((onlyLang && onlyLang !== lang) || (onlyName && onlyName !== scene.name)) continue;
    jobs.push({ lang, i, scene, size });
  }
  const run = async ({ lang, i, scene, size: [label, W, H, w] }) => {
    const capH = Math.round(H * CAP);
    const h = H - capH - Math.round(H * 0.022);
    const ctx = await browser.newContext({ viewport: { width: VIEW, height: Math.round((h * VIEW) / w) }, deviceScaleFactor: (3 * w) / VIEW, locale: lang === 'en' ? 'en-US' : 'ja-JP' });
    await ctx.route(/supabase\.co/, (r) => r.abort());
    const p = await ctx.newPage(); p.on('dialog', (d) => d.accept());
    p.on('pageerror', (e) => { bad += 1; console.log('✗', lang, scene.name, e.message); });
    const state = stateAt(lang, scene.plays);
    const game = state.games[state.currentGameId];
    await p.goto(`${URL_}privacy.html`); // アプリの動いていないページで、保存データだけを置く
    await p.evaluate(({ state, team, lang }) => {
      localStorage.clear();
      localStorage.setItem('bbscorer.profiles.v1', JSON.stringify({ activeId: 'shots', profiles: [{ id: 'shots', name: team, edition: '草野球' }] }));
      localStorage.setItem('bbscorer.v1.profile.shots', JSON.stringify(state));
      localStorage.setItem('bbscorer.lang', lang);
    }, { state, team: TEAM[lang], lang });
    if (!scene.live) await ctx.addInitScript(nativeInit);
    if (scene.live) {
      await ctx.addInitScript(({ team, game, players, seen }) => {
        window.__AIBSS_TEST_LIVE__ = {
          get: () => 'T', create: () => 'T', revoke: () => {},
          view: () => Promise.resolve({ teamName: team, edition: '草野球', gameId: game.id, updatedAt: game.updatedAt, game, players, list: [{ id: game.id, date: game.date, opponent: game.opponent, status: game.status, myScore: game.myScore, oppScore: game.oppScore }] }),
          presence: () => Promise.resolve({ ...seen, now: Date.now() }), cheer: () => Promise.resolve({ ok: true }), stats: () => Promise.resolve({}),
        };
      }, { team: TEAM[lang], game, players: state.players, seen: presence(game) });
    }
    await p.goto(`${URL_}?lang=${lang}${scene.live ? '&live=T' : ''}`, { waitUntil: 'load' }); await p.waitForTimeout(1600);
    await scene.go?.(p, lang); await p.waitForTimeout(900);
    const screen = (await p.screenshot({ type: 'png' })).toString('base64');
    if (process.env.RAW) fs.writeFileSync(path.join(root, 'store', `raw-${lang}-${scene.name}-${label}.png`), Buffer.from(screen, 'base64'));
    await ctx.close();

    // 見出しを付けて、1枚の画像にする
    const c2 = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3 });
    const q = await c2.newPage();
    const [head, sub] = scene[lang];
    const html = head.split('\n').map((l) => l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')).join('<br>');
    await q.setContent(`<!doctype html><meta charset="utf-8"><style>
      *{margin:0;box-sizing:border-box}
      body{width:${W}px;height:${H}px;overflow:hidden;background:radial-gradient(120% 46% at 50% 0,#1b3a63 0,#101a2b 52%,#0a0e15 100%);font-family:Inter,'Noto Sans CJK JP','Noto Sans JP','Hiragino Sans',sans-serif;color:#fff}
      .cap{height:${capH}px;display:flex;flex-direction:column;justify-content:center;text-align:center;padding:${Math.round(H * 0.012)}px 14px 0}
      h1{font-size:${Math.round(W * (lang === 'ja' ? 0.079 : 0.081))}px;line-height:1.24;font-weight:800;letter-spacing:${lang === 'ja' ? '.01em' : '-.02em'}}
      h1 b{color:#ffcf5a;font-weight:900}
      p{margin-top:${Math.round(H * 0.011)}px;font-size:${Math.round(W * 0.0355)}px;color:#c6d3e4;font-weight:600;letter-spacing:.01em}
      img{display:block;width:${w}px;height:${h}px;margin:0 auto;border-radius:26px;box-shadow:0 0 0 2px #2d3b50,0 0 0 7px #05070b,0 14px 50px rgba(0,0,0,.6)}
    </style><div class="cap"><h1>${html}</h1><p>${sub}</p></div><img src="data:image/png;base64,${screen}">`);
    await q.evaluate(() => Promise.all([...document.images].map((x) => x.decode())).then(() => document.fonts.ready));
    const over = await q.evaluate(() => [...document.querySelectorAll('h1,p')].some((e) => e.scrollWidth > e.clientWidth + 1));
    const lines = await q.evaluate(() => Math.round(document.querySelector('h1').offsetHeight / parseFloat(getComputedStyle(document.querySelector('h1')).lineHeight)));
    const subLines = await q.evaluate(() => { const e = document.querySelector('p'); return Math.round(e.offsetHeight / (parseFloat(getComputedStyle(e).fontSize) * 1.2)); });
    if (over || lines !== 2 || subLines > 1) { bad += 1; console.log('✗ 見出しが収まっていません', lang, scene.name, label, { over, lines, subLines }); }
    const dir = path.join(root, 'store', lang); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${label}-${i + 1}-${scene.name}.jpg`);
    await q.screenshot({ path: file, type: 'jpeg', quality: 92 });
    await c2.close();
    console.log('✓', path.relative(root, file), `${W * 3}×${H * 3}`, `${Math.round(fs.statSync(file).size / 1024)}KB`);
  };
  // 4つずつ並べて作る
  await Promise.all(Array.from({ length: Number(process.env.JOBS || 4) }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await run(j); }));
  await browser.close();
} finally { stop(); }
if (bad) process.exit(1);
