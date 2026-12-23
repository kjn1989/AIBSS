// AIへ選手の本名を送らないこと(lib/nameCloak.js と、それを使う各機能)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCloak, namesInGame } from '../src/lib/nameCloak.js';

globalThis.localStorage = globalThis.localStorage || (() => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; })();
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, language: 'ja' }, configurable: true });
const { generateNewspaper, generateScoutReport, generateLineup, interpretCorrection, completeBoxScore, convertMemoToPlay } = await import('../src/lib/gemini.js');
localStorage.setItem('bbscorer.aiConsent.v1', 'yes');

// Googleの代わり。送られた文章を控え、reply(送られた文章) の返事を返す
async function withAi(reply, run) {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    if (!opt?.body) return new Response(JSON.stringify({ models: [] }), { status: 200 });
    const prompt = JSON.parse(opt.body).contents[0].parts[0].text;
    sent.push(prompt);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply(prompt)) }] } }] }), { status: 200 });
  };
  try { return { out: await run(), sent: sent.join('\n') }; } finally { globalThis.fetch = real; }
}

test('仮の名字に置きかえて、元に戻せる', () => {
  const c = makeCloak(['高橋', '大槻 康太', '林', 'Cruz Santos']);
  const text = '高橋が二塁打、続く大槻も中前打。林(3安打)が決めた。Cruzは四球';
  const hidden = c.hide(text);
  for (const n of ['高橋', '大槻', '林', 'Cruz']) assert.ok(!hidden.includes(n), `${n} が残っている: ${hidden}`);
  assert.equal(c.show(hidden), '高橋が二塁打、続く大槻 康太も中前打。林(3安打)が決めた。Cruz Santosは四球');
});

test('1文字の名字は、熟語の一部を壊さない', () => {
  const c = makeCloak(['中', '東', '林']);
  assert.equal(c.hide('東京の中堅手が中前打、松林も続く'), '東京の中堅手が中前打、松林も続く');
  assert.ok(!c.hide('最後は東、林の順').includes('東'));
  // 名前だけの欄は確実に当てる
  assert.notEqual(c.alias('中'), '中');
});

test('英字の名前は、別の単語の一部に当てない', () => {
  const c = makeCloak(['Al', 'Ray']);
  assert.equal(c.hide('Also an array of plays'), 'Also an array of plays');
  assert.ok(!/\bAl\b/.test(c.hide('Al hit a double')));
});

test('異体字で書かれていても同じ人として置きかえる(髙島と高島)', () => {
  const c = makeCloak(['髙島', '𠮷田']);
  assert.equal(c.hide('高島の打席'), c.hide('髙島の打席'));
  assert.equal(c.show(c.hide('吉田が代打')), '𠮷田が代打');
});

test('名字だけの書き方は、1人に決まるときだけ置きかえる', () => {
  const one = makeCloak(['佐藤健太', '鈴木一郎']);
  assert.equal(one.show(one.hide('佐藤が盗塁')), '佐藤健太が盗塁');
  const two = makeCloak(['佐藤健太', '佐藤翔']);
  assert.equal(two.hide('佐藤が盗塁'), '佐藤が盗塁'); // どちらか分からない → そのまま(AIが聞き返す)
  assert.ok(!two.hide('佐藤健太が盗塁').includes('佐藤'));
});

test('仮の名字は、本物の名前や一緒に送る文章と重ならない', () => {
  const real = ['綾小路', '有栖川', '阿久津 誠'];
  const c = makeCloak(real, '阿波野クラブ戦');
  const used = real.map((n) => c.alias(n));
  for (const a of used) assert.ok(!['綾小路', '有栖川', '阿久津', '阿波野'].includes(a), a);
  assert.equal(new Set(used).size, 3);
});

test('100人の名簿でも、全員が別の仮の名前になる', () => {
  const names = Array.from({ length: 100 }, (_, i) => `選手名${String.fromCharCode(0x4e00 + i * 7)}`);
  const c = makeCloak(names);
  const used = names.map((n) => c.alias(n));
  assert.equal(new Set(used).size, 100);
  assert.deepEqual(used.map(c.show), names);
});

test('英語の文章でローマ字になって返ってきても、元の名前へ戻る', () => {
  const c = makeCloak(['高橋']);
  const alias = c.alias('高橋');
  const roman = { 綾小路: 'Ayanokoji' }[alias];
  assert.ok(roman, alias);
  assert.equal(c.show(`${roman}’s double won it`), '高橋’s double won it');
});

const REAL = ['高橋', '大槻', '山田', '石井'];
const none = (sent) => { for (const n of REAL) assert.ok(!sent.includes(n), `本名「${n}」が送られている`); };

test('AI新聞: 本名は送らず、記事には本名が載る', async () => {
  const { out, sent } = await withAi(
    (p) => { const m = p.match(/MVP: (\S+?)\(/)[1]; return { headline: `${m}が決めた`, subhead: '逆転', body: `${m}の一打で勝った。`, comment: `${m}、最高` }; },
    () => generateNewspaper({ apiKey: 'k', summary: '港ベアーズ 5-4 グリーンホークス\nMVP: 高橋(3安打) 相手の石井も好投', names: namesInGame([{ name: '高橋' }, { name: '山田' }], { oppNames: { A: '石井' } }) }),
  );
  none(sent);
  assert.equal(out.headline, '高橋が決めた');
  assert.equal(out.body, '高橋の一打で勝った。');
});

test('AI名鑑: 本人とチームメイトの名前を送らない', async () => {
  const { out, sent } = await withAi(
    (p) => ({ catchphrase: '頼れる主砲', report: `${p.match(/選手名: (\S+)/)[1]}さんは勝負強いです。`, nextGameTip: 'a', practiceTip: 'b' }),
    () => generateScoutReport({ apiKey: 'k', name: '大槻', number: '6', tags: [{ label: '山田キラー', type: 'joke' }], statsSummary: '打率.400', uniqueFacts: ['大槻は打点1位'], names: ['大槻', '山田'] }),
  );
  none(sent);
  assert.equal(out.report, '大槻さんは勝負強いです。');
});

test('AIスタメン: 本名を送らず、返ってきた打順は本名で選手と結びつく', async () => {
  const players = [{ name: '高橋', statsLine: '打率.300', mainPos: '遊' }, { name: '大槻', statsLine: '打率.250', mainPos: '捕' }];
  const { out, sent } = await withAi(
    (p) => { const n = [...p.matchAll(/^- (\S+?)（メイン/gm)].map((m) => m[1]); return { lineup: n.map((name, i) => ({ name, position: i ? '捕' : '遊', fit: 'main', reason: `${name}は好調` })), strategy: `${n[0]}で先制` }; },
    () => generateLineup({ apiKey: 'k', players }),
  );
  none(sent);
  assert.deepEqual(out.lineup.map((x) => x.name), ['高橋', '大槻']);
  assert.equal(out.lineup[0].reason, '高橋は好調');
  assert.equal(out.strategy, '高橋で先制');
});

test('文章で直す: 名簿・打席・文章のどれにも本名を出さず、操作は本名で返る', async () => {
  const { out, sent } = await withAi(
    (p) => { const [, a, b] = p.match(/【文章】(\S+?)の打席は(\S+?)でした/); return { operations: [{ type: 'reassign', inning: 3, from: a, to: b, ordinal: null }], questions: [{ text: `${b}は代打ですか?`, options: [`3回に${a}の代打で${b}`] }] }; },
    () => interpretCorrection({
      apiKey: 'k', text: '大槻の打席は山田でした。',
      players: [{ name: '大槻', number: '6' }, { name: '山田' }], lineup: [{ order: 1, name: '大槻', position: '捕' }],
      atbats: [{ inning: 3, order: 1, batter: '大槻', result: '左安' }],
    }),
  );
  for (const n of ['大槻', '山田']) assert.ok(!sent.includes(n), `本名「${n}」が送られている`);
  assert.deepEqual([out.ops[0].from, out.ops[0].to], ['大槻', '山田']);
  assert.equal(out.questions[0].text, '山田は代打ですか?');
  assert.deepEqual(out.questions[0].options, ['3回に大槻の代打で山田']);
});

test('取り込みの補完: 名前もメモも伏せ、同じ人に戻る', async () => {
  const { out, sent } = await withAi(
    (p) => ({ batters: JSON.parse(p.match(/打者データ[^\n]*\n(\[.*\])/)[1]).map((b) => ({ ...b, hr: 1 })), pitchers: [] }),
    () => completeBoxScore({
      apiKey: 'k', meta: { myTeam: '港ベアーズ', opponent: 'グリーンホークス', memo: '高橋の満塁弾で逆転' }, linescore: { 1: { my: 4, opp: 0 } },
      batters: [{ name: '高橋', memo: '3回に満塁弾。山田を還す', position: '遊' }, { name: '山田', memo: '' }], pitchers: [{ name: '大槻', memo: '石井に被弾' }],
    }),
  );
  for (const n of ['高橋', '大槻', '山田']) assert.ok(!sent.includes(n), `本名「${n}」が送られている`);
  assert.deepEqual(out.batters.map((b) => [b.name, b.hr]), [['高橋', 1], ['山田', 1]]);
  assert.equal(out.batters[0].memo, '3回に満塁弾。山田を還す');
  assert.equal(out.batters[0].position, '遊');
});

test('メモの変換: 本名を送らず、理由の文では本名に戻る', async () => {
  const { out, sent } = await withAi(
    (p) => ({ candidates: [{ result: 'error', direction: 'SS', why: `${p.match(/# メモ\(記録員の自由記述\)\n(\S+?)の/)[1]}が弾いた` }] }),
    () => convertMemoToPlay({ apiKey: 'k', memo: '高橋のところで弾いた', situation: '1回表', names: ['高橋', '山田'] }),
  );
  none(sent);
  assert.equal(out.candidates[0].why, '高橋が弾いた');
});
