// ============================================================
// AIへ、選手の本名を送らない
//
// AIの機能は Google の Gemini に文章を送る。無料のキーで送った文章は、Googleが
// サービスの改善に使い、担当者が読むこともある(Google自身が「個人の情報は送らないで」
// と書いている)。部活や少年野球の名簿には子どもの名前も入る。
//
// だから名前は、送る直前にこの端末の中で**仮の名字**へ置きかえ、返ってきた文章の中で
// 元の名前へ戻す。Google に届くのは仮の名字だけになる。
//
// 「選手A」のような記号にしないのは、記事や寸評の日本語が不自然になるから。
// AIから見れば、ただの別の名字の選手なので、書く文章の質は変わらない。
//
// できないこと: 名簿に無い呼び名(あだ名・書きまちがい)は見分けられず、そのまま送られる。
// 画面の説明も「登録した選手名は」と書いている。
// ============================================================
import { foldVariants } from './mergePlayers.js';

// 仮の名字と、その別の書き方(英語の文章ではローマ字で返ることがある)。
// 3文字以上の名字だけにしてある。短いと、ふつうの言葉の一部と見分けがつかない。
// 守備位置や数字の字(投捕一二三遊左中右…)を含むものと、有名選手が思い浮かぶものは入れない。
const JA_POOL = [
  ['綾小路', 'Ayanokoji'], ['有栖川', 'Arisugawa'], ['阿久津', 'Akutsu'], ['阿波野', 'Awano'], ['伊集院', 'Ijuin'],
  ['伊勢谷', 'Iseya'], ['伊佐山', 'Isayama'], ['宇都宮', 'Utsunomiya'], ['宇佐美', 'Usami'], ['江波戸', 'Ebato'],
  ['大河原', 'Okawara'], ['大河内', 'Okochi'], ['小田切', 'Odagiri'], ['小田島', 'Odajima'], ['小野寺', 'Onodera'],
  ['小野田', 'Onoda'], ['加賀美', 'Kagami'], ['喜多川', 'Kitagawa'], ['喜多見', 'Kitami'], ['北大路', 'Kitaoji'],
  ['木佐貫', 'Kisanuki'], ['久保寺', 'Kubodera'], ['久我山', 'Kugayama'], ['来栖川', 'Kurusugawa'], ['日下部', 'Kusakabe'],
  ['小早川', 'Kobayakawa'], ['佐久間', 'Sakuma'], ['早乙女', 'Saotome'], ['西園寺', 'Saionji'], ['獅子堂', 'Shishido'],
  ['東海林', 'Shoji'], ['神宮寺', 'Jinguji'], ['須賀川', 'Sukagawa'], ['瀬戸口', 'Setoguchi'], ['瀬戸山', 'Setoyama'],
  ['曽我部', 'Sogabe'], ['曽根田', 'Soneda'], ['高見沢', 'Takamizawa'], ['多治見', 'Tajimi'], ['田名部', 'Tanabe'],
  ['勅使河原', 'Teshigawara'], ['津久井', 'Tsukui'], ['土佐林', 'Tosabayashi'], ['鳥居塚', 'Toriizuka'], ['那須川', 'Nasukawa'],
  ['奈良岡', 'Naraoka'], ['奈良橋', 'Narahashi'], ['野々宮', 'Nonomiya'], ['野々村', 'Nonomura'], ['蜂須賀', 'Hachisuka'],
  ['波多野', 'Hatano'], ['羽生田', 'Hanyuda'], ['日比野', 'Hibino'], ['比留間', 'Hiruma'], ['御子柴', 'Mikoshiba'],
  ['水無瀬', 'Minase'], ['美濃部', 'Minobe'], ['矢田部', 'Yatabe'], ['山之内', 'Yamanouchi'], ['若王子', 'Wakaoji'],
  ['和久井', 'Wakui'],
];
const LATIN_POOL = [
  ['Abernathy', 'アバナシー'], ['Ainsworth', 'エインズワース'], ['Ashford', 'アシュフォード'], ['Bancroft', 'バンクロフト'],
  ['Blackwell', 'ブラックウェル'], ['Calloway', 'キャロウェイ'], ['Carrigan', 'キャリガン'], ['Cavendish', 'キャベンディッシュ'],
  ['Chadwick', 'チャドウィック'], ['Davenport', 'ダベンポート'], ['Denholm', 'デンホルム'], ['Drummond', 'ドラモンド'],
  ['Ellsworth', 'エルズワース'], ['Fairfax', 'フェアファックス'], ['Fenwick', 'フェンウィック'], ['Fitzroy', 'フィッツロイ'],
  ['Garrick', 'ギャリック'], ['Granger', 'グレンジャー'], ['Halloran', 'ハロラン'], ['Hargrove', 'ハーグローブ'],
  ['Hawthorne', 'ホーソーン'], ['Holloway', 'ホロウェイ'], ['Ingram', 'イングラム'], ['Jarrett', 'ジャレット'],
  ['Kensington', 'ケンジントン'], ['Kimball', 'キンボール'], ['Kirkland', 'カークランド'], ['Lancaster', 'ランカスター'],
  ['Langley', 'ラングレー'], ['Lockhart', 'ロックハート'], ['Montague', 'モンタギュー'], ['Norwood', 'ノーウッド'],
  ['Pemberton', 'ペンバートン'], ['Pendleton', 'ペンドルトン'], ['Prescott', 'プレスコット'], ['Radcliffe', 'ラドクリフ'],
  ['Redmond', 'レドモンド'], ['Rutherford', 'ラザフォード'], ['Sheffield', 'シェフィールド'], ['Sinclair', 'シンクレア'],
  ['Somerset', 'サマセット'], ['Stanhope', 'スタンホープ'], ['Templeton', 'テンプルトン'], ['Thornton', 'ソーントン'],
  ['Underwood', 'アンダーウッド'], ['Wetherby', 'ウェザビー'], ['Whitaker', 'ウィテカー'], ['Winthrop', 'ウィンスロップ'],
  ['Wolcott', 'ウォルコット'], ['Yardley', 'ヤードリー'],
];

const KANJI = /[々〆ヶ㐀-鿿豈-﫿]/;
const LETTER = /[A-Za-zÀ-ɏ]/;
const PARTS = /[\s　･・]+/;
const isLatin = (s) => LETTER.test(s) && !/[^\s.'’\-A-Za-zÀ-ɏ0-9]/.test(s);
const chars = (s) => Array.from(String(s ?? ''));
const fold = (s) => chars(s).map((c) => foldVariants(c).toLowerCase());

// 名簿の名前から、文章の中で探す書き方を作る。長いものから順に当てる。
//   「大槻 康太」 → 大槻 康太 / 大槻康太 / 大槻 / 康太
//   「大槻康太」  → 大槻康太 / 大槻康 / 大槻
// 名字だけ・名前だけの書き方は、同じものが2人以上に当てはまるなら使わない(取り違えるより、
// そのまま送ってAIに聞き返させる方がよい)。
function needlesOf(name) {
  const full = [name, name.replace(new RegExp(PARTS.source, 'g'), '')];
  const parts = name.split(PARTS).filter(Boolean);
  const partial = [];
  if (parts.length > 1) {
    for (const p of parts) if (chars(p).length >= (isLatin(p) ? 3 : 2)) partial.push(p);
  } else if (!isLatin(name)) {
    const cs = chars(name);
    if (cs.length >= 4 && KANJI.test(cs[0]) && KANJI.test(cs[1])) {
      for (let n = cs.length - 1; n >= 2; n--) partial.push(cs.slice(0, n).join(''));
    }
  }
  return { full, partial };
}

// その試合の文章に出てきうる名前(自チームの名簿と、名前の分かっている相手の選手)
export const namesInGame = (players = [], game = null) => [
  ...(players || []).map((p) => p.name),
  ...Object.values(game?.oppNames || {}),
];

/**
 * @param {string[]} names  送る文章に出てくるかもしれない名前(自チーム・相手)
 * @param {string} context  一緒に送る文章。ここに出てくる名字は、仮の名字に使わない
 */
export function makeCloak(names = [], context = '') {
  const real = [...new Set((names || []).map((n) => String(n ?? '').trim()).filter((n) => n && !/^[A-Za-z]$/.test(n)))];
  const around = `${context}\n${real.join('\n')}`;
  const free = (pool) => pool.filter(([a]) => !around.includes(a) && !real.some((n) => a.includes(n)));
  const pools = { ja: free(JA_POOL), latin: free(LATIN_POOL) };
  const pairs = real.map((name, i) => {
    const latin = isLatin(name);
    const next = pools[latin ? 'latin' : 'ja'].shift();
    // 仮の名字を使い切ったら番号にする(名簿が60人を超えるとき)
    const [alias, alt] = next || (latin ? [`Player${i + 1001}`, ''] : [`選手${i + 1001}`, '']);
    return { name, alias, alt };
  });

  // 書き方 → その人。名前そのものを先に決め、名字だけ・名前だけの書き方は、ほかの人に当てはまらないときだけ使う
  const owners = new Map();
  for (const p of pairs) for (const w of needlesOf(p.name).full) { const k = fold(w).join(''); if (!owners.has(k)) owners.set(k, p); }
  const belongsTo = (name, key) => fold(name).join('').startsWith(key) || name.split(PARTS).some((x) => fold(x).join('') === key);
  for (const p of pairs) {
    for (const w of needlesOf(p.name).partial) {
      const k = fold(w).join('');
      if (!owners.has(k) && !pairs.some((q) => q !== p && belongsTo(q.name, k))) owners.set(k, p);
    }
  }
  const needles = [...owners].map(([k, who]) => ({ word: chars(k), who })).sort((a, b) => b.word.length - a.word.length);

  const fits = (src, low, i, w) => {
    for (let k = 0; k < w.length; k++) if (low[i + k] !== w[k]) return false;
    const before = src[i - 1] || '';
    const after = src[i + w.length] || '';
    // 英字の名前は、別の単語の一部には当てない(Al を Also に当てない)
    if (LETTER.test(w[0]) && (LETTER.test(before) || LETTER.test(after))) return false;
    // 1文字の名字(林・中・東)は、熟語の一部には当てない(中堅・東京)
    if (w.length === 1 && (KANJI.test(before) || KANJI.test(after))) return false;
    return true;
  };

  const hide = (text) => {
    if (typeof text !== 'string' || !text || !needles.length) return text;
    const src = chars(text);
    const low = src.map((c) => foldVariants(c).toLowerCase());
    let out = '';
    for (let i = 0; i < src.length;) {
      const hit = needles.find((x) => fits(src, low, i, x.word));
      if (hit) { out += hit.who.alias; i += hit.word.length; } else { out += src[i]; i += 1; }
    }
    return out;
  };

  // 戻すとき: 仮の名字(と、そのローマ字・カタカナ)を元の名前へ。JSONなら中の文字列すべて
  const back = pairs
    .flatMap((p) => [[p.alias, p.name], ...(p.alt ? [[p.alt, p.name]] : [])])
    .sort((a, b) => b[0].length - a[0].length)
    .map(([a, name]) => [new RegExp(LETTER.test(a) ? `\\b${a}\\b` : a, LETTER.test(a) ? 'gi' : 'g'), name]);
  const show = (v) => {
    if (typeof v === 'string') return back.reduce((s, [re, name]) => s.replace(re, () => name), v);
    if (Array.isArray(v)) return v.map(show);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, show(x)]));
    return v;
  };

  const byName = new Map(pairs.map((p) => [p.name, p.alias]));
  // 名前だけの欄は、丸ごと置きかえる(1文字の名字も確実に当てる)
  const alias = (name) => byName.get(String(name ?? '').trim()) || hide(name);

  return { hide, show, alias };
}
