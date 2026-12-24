/* Web版を、圏外や電波の弱い球場でも開くための Service Worker。
 * (ストア版は、ファイルが最初からアプリの中にあるので使わない)
 *
 * 守ること
 *  1. 1回でも開いた端末では、圏外でも開く。アプリの HTML と、それが指す JS/CSS を必ず1組でしまう。
 *     HTML だけがあって JS が無いと、真っ白になる(前は、1回しか開いていない端末でそうなっていた)
 *  2. 電波があれば、いつも新しい版で開く。先にネットへ聞く(「直したのに反映されない」を防ぐ)
 *  3. 電波が弱くても待たせない。WAIT のうちに新しい版が全部そろわなければ、しまってある版で開く。
 *     続きは裏で取り、次に開いたときに新しくなる
 *  4. クラウドや AI への通信(別の住所)には触らない
 */
const CACHE = 'aibss-v4'; // 変えると、しまってある物が全部消える。版の入れ替えは keepApp がするので、ふだんは変えない
// 新しい版を待つ時間(ミリ秒)。遅い3Gでも最初の返事は約2秒(Chrome の「Slow 3G」の設定値)なので、その2倍
const WAIT = 4000;
const APP = './';
const EXTRA = [
  './manifest.webmanifest', './manifest.en.webmanifest', './favicon.svg', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  './guide.html', './guide-en.html', './support.html', './privacy.html', // アプリの中から開く読みもの
  './start.html', './start-join.webp', './start-practice.webp', './start-order.webp', './start-score.webp', './start-watch.webp', // はじめかた(チームに渡す1枚)
];
const ANY = { ignoreVary: true };

const filesOf = (html) => [...html.matchAll(/"(\.\/assets\/[^"]+)"/g)].map((m) => new URL(m[1], self.location).href);

// アプリを1組でしまう。JS/CSS を最後まで取り終えてから、HTML を差し替える。
// 途中で切れたら失敗にする(呼んだ側は、しまってある前の版で開く)。版が変わったら true
async function keepApp(res) {
  const html = await res.text();
  const files = filesOf(html);
  if (!files.length) return false; // アプリの HTML ではない
  const cache = await caches.open(CACHE);
  const have = await Promise.all(files.map((f) => cache.match(f, ANY)));
  const got = await Promise.all(files.filter((f, i) => !have[i]).map(async (f) => {
    const r = await fetch(f);
    if (!r.ok) throw new Error(`${r.status} ${f}`);
    const copy = r.clone();
    await r.arrayBuffer(); // 最後まで届いたのを確かめてから、しまう
    return [f, copy];
  }));
  const old = await cache.match(APP, ANY);
  const before = old ? await old.text() : '';
  try {
    for (const [f, r] of got) await cache.put(f, r);
    if (before === html) return false;
    // 届いた返事のまましまうと、観戦リンクなどの住所(?付き)まで覚えてしまうので、中身だけをしまう
    await cache.put(APP, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    // 1つ前の版までは残す(まだ開いている画面が使うかもしれない)。それより古い JS/CSS は、
    // 置きっぱなしだと更新のたびに約1.4MBずつ増えるので捨てる
    const keep = new Set([...files, ...filesOf(before)]);
    for (const r of await cache.keys()) if (r.url.includes('/assets/') && !keep.has(r.url)) await cache.delete(r);
    return true;
  } catch {
    return false; // 端末に空きが無い。今回はネットの版のまま開ける
  }
}

// アイコンと読みもの。まだ無いときと、アプリの版が変わったときに取る。失敗しても、アプリ本体には響かせない
async function keepExtra(fresh) {
  const cache = await caches.open(CACHE);
  await Promise.allSettled(EXTRA.map(async (p) => (!fresh && (await cache.match(p, ANY))) || cache.add(p)));
}

async function fromNet(req, isApp, key) {
  const res = await fetch(req, { cache: 'no-store' });
  if (!res.ok) return { res };
  const copy = res.clone();
  if (isApp) return { res, changed: await keepApp(copy) };
  await caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
  return { res };
}

async function answer(net, key) {
  const saved = () => caches.match(key, ANY);
  const late = new Promise((r) => { setTimeout(r, WAIT); }).then(saved).then((r) => r || net.then((n) => n.res));
  try {
    const res = await Promise.race([net.then((n) => n.res), late]);
    return res.ok ? res : (await saved()) || res;
  } catch {
    // 読みものがまだしまわれていなければ、行き止まりにせずアプリを出す
    return (await saved()) || (await caches.match(APP, ANY)) || Response.error();
  }
}

async function fetchAndKeep(req) {
  const res = await fetch(req);
  if (res.status === 200) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
  }
  return res;
}

self.addEventListener('install', (e) => {
  e.waitUntil(fetch(APP, { cache: 'no-store' }).then(keepApp).then(() => keepExtra(true)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    // 前の作りは、観戦リンクなど ? の付いた住所ごとに HTML をしまっていた。もう使わないので片づける
    const cache = await caches.open(CACHE);
    for (const r of await cache.keys()) if (new URL(r.url).search || r.url.endsWith('/index.html')) await cache.delete(r);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return; // 設定の「読み直す」が、ネットにつながるかを確かめるのに使う

  if (e.request.mode === 'navigate' || /(\/|\.html)$/.test(url.pathname)) {
    const isApp = !url.pathname.endsWith('.html') || url.pathname.endsWith('/index.html');
    const key = isApp ? APP : url.pathname; // ? が付いた住所(観戦・参加のリンク)でも、しまう所は1つ
    const net = fromNet(e.request, isApp, key);
    e.waitUntil(net.then((n) => isApp && n.res.ok && keepExtra(n.changed)).catch(() => {}));
    e.respondWith(answer(net, key));
    return;
  }

  if (url.pathname.includes('/assets/')) {
    // 名前に中身の印が付いているので、しまってある物が古くなることはない。弱い電波を使って聞き直さない
    e.respondWith(caches.match(e.request, ANY).then((hit) => hit || fetchAndKeep(e.request)));
    return;
  }

  // アイコンなど。しまってある物をすぐ出し、裏で新しくしておく
  e.respondWith(caches.match(e.request, ANY).then((hit) => {
    const fresh = fetchAndKeep(e.request);
    if (!hit) return fresh;
    fresh.catch(() => {});
    return hit;
  }));
});
