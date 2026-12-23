// ============================================================
// プレイログの文を、出すときに組み立てる
//
// ログの text は記録した時点の日本語で保存されている。これは表示用の文である
// と同時に、集計の内部キーでもある(matchup.js / ownScout.js が
// l.text === '盗塁死' のように数えている)。だから保存を翻訳してはいけない。
// 翻訳した瞬間、英語で記録した試合の相手スカウティングが静かに空になる。
//
// 代わりに、出すときに payload から組み直す。payload には result・direction・
// outType・失策・好守・得点まで入っているので、記録した言語に関係なく
// 読み手の言語で書き直せる。
//
// payload に材料が無いログ(古い記録・交代ログなど)は、保存された文を
// そのまま出す。訳せないものを訳したふりはしない。
// ============================================================
import { playLabel } from './voiceParser.js';
import { positionLabel } from './model.js';
import { logTextOf, oppNameOf, oppPitcherLabel } from './oppBox.js';
import { ghostPitchers } from './pitchingRebuild.js';

// 保存されている文の言語。これと同じ言語で読むなら、組み直す必要は無い。
// 組み直すと「遊撃凡打(アウト)」が「遊撃ゴロ・アウト」に変わるなど、
// 困っていない読み手の画面まで動いてしまう。
const STORED_LANG = 'ja';

// 走者イベントの text は内部キーそのもの。読み替え表だけ持つ
const RUNNER_KEY = {
  盗塁死: 'cs', 暴投: 'wp', 捕逸: 'pb', 牽制死: 'pickoff', 牽制: 'pickoffSafe', ボーク: 'balk',
  盗塁死の間に生還: 'csScore', 盗塁死の間に進塁: 'csAdvance',
  牽制死の間に生還: 'poScore', 牽制死の間に進塁: 'poAdvance', 進塁: 'adv', 悪送球で進塁: 'errAdv',
};
const SB_DOUBLE = '盗塁(重盗)';
const COURTESY = /^臨時代走:/;

export const multiOutKey = (n) => (n >= 3 ? 'log.tp' : n === 2 ? 'log.dp' : null);
// 結果の札がもう「ダブルプレー」と言っている打席。⚡の札を重ねない
export const saysDouble = (p) => p?.outType === 'dp' && p.outsOnPlay === 2;

// 試合経過に並べる行。得点(run)は打席の行が言っていて、守備位置の入れ替え(position)は文を持たない。
// 投手の所に出た代打・代走は、書類の上で「投手」になるが、投げていない。その「継投」も並べない
export function shownLogs(game) {
  const ghosts = ghostPitchers(game);
  return (game?.playLogs || []).filter((l) => l.kind !== 'run' && l.kind !== 'position'
    && !(l.kind === 'pitcher' && ghosts.has(l.payload?.in)));
}

// 継投の「誰から」。投手の所に代打が出ていたときは、その人ではなく、投げていた人までさかのぼる
function relievedOf(game, log) {
  const ghosts = ghostPitchers(game);
  const logs = (game?.playLogs || []).filter((l) => l.kind === 'pitcher');
  let { out } = log.payload;
  for (let i = logs.findIndex((l) => l.id === log.id) - 1; i >= 0 && ghosts.has(out); i--) {
    if (logs[i].payload?.in === out) out = logs[i].payload.out;
  }
  return out;
}

// 走者の出来事(盗塁・暴投など)。保存された文は「盗塁」だけなので、読むときに、誰がどこへ動いたかを添える。
// 走者の分からない古い記録と、何人も一度に動いた出来事は、もとの短い文のまま
function runnerLine(game, log, what, { t, nameOf }) {
  const p = log.payload || {};
  if (p.moves?.length !== 1) return what;
  const who = p.playerId ? nameOf && nameOf(p.playerId) : p.letter && oppNameOf(game, p.letter);
  if (!who) return what;
  const { to } = p.moves[0];
  const base = [2, 3, 4].includes(to) ? t(`log.base${to}`) : '';
  if (log.kind === 'sb') return base ? t(log.text === SB_DOUBLE ? 'log.sbDblTo' : 'log.sbTo', { who, base }) : what;
  // 「盗塁死の間に生還」のように、動いた先まで言っている文には、名前だけを付ける
  if (!base || /(生還|進塁)$/.test(log.text)) return t('log.evWho', { who, what });
  return t(to === 4 ? 'log.evRun' : 'log.evTo', { who, what, base });
}

// 打者のほかの走者の動き(payload.moveLines)。保存してあるのは記録したときの日本語の文なので、
// 読む人の言語で組み直す。相手の走者は記号で残っている。名前が分かっていれば名前で出す
const MOVE_LINE = /^([一二三])塁走者 (.+)、(アウト|得点|([一二三])塁へ進塁)$/;
const BASE_NO = { 一: 1, 二: 2, 三: 3 };
export function renderMoveLines(game, log, t) {
  return (log?.payload?.moveLines || []).map((line) => {
    const m = MOVE_LINE.exec(line);
    if (!m) return line;
    const who = m[2] === '走者' ? t('log.mvRunner') : (/^[A-Z]$/.test(m[2]) && game?.oppNames?.[m[2]]) || m[2];
    const base = t(`log.base${BASE_NO[m[1]]}`);
    if (m[4]) return t('log.mvTo', { base, who, to: t(`log.base${BASE_NO[m[4]]}`) });
    return t(m[3] === 'アウト' ? 'log.mvOut' : 'log.mvRun', { base, who });
  });
}

// 打席・守備に共通の後置き(失策 / 好守 / 併殺 / 得点)
function suffixes(p, { t, lang, runsKey }) {
  const out = [];
  if (p.playError) out.push(t('log.err', { pos: positionLabel(p.playError.pos, lang) }));
  if (p.finePlay) out.push(t('log.fine', { pos: positionLabel(p.finePlay.pos, lang) }));
  const mo = multiOutKey(p.outsOnPlay || 0);
  if (mo && !saysDouble(p)) out.push(t(mo));
  if (p.runs) out.push(t(runsKey, { n: p.runs }));
  return out.length ? ' ' + out.join(' ') : '';
}

/**
 * @param game  試合(相手の名前を引くのに使う)
 * @param log   playLog
 * @param ctx   { lang, t, nameOf, edition, omitWho }
 *              omitWho: 打者名・相手打者の見出しを付けない(名前を別の欄に出す画面用)
 * @returns     表示用の文
 */
export function renderPlayLog(game, log, ctx = {}) {
  const { lang = 'ja', t, nameOf, edition, omitWho = false } = ctx;
  const text = log?.text || '';
  // t が無ければ何もできない。保存された文をそのまま返す
  if (!t) return text;
  // 保存と同じ言語なら、保存された文がそのまま正しい(相手名の差し替えと、走者の名前だけ足す)
  if (lang === STORED_LANG) {
    const stored = logTextOf(game, log);
    return log.kind === 'sb' || (log.kind === 'runner' && RUNNER_KEY[text]) ? runnerLine(game, log, stored, ctx) : stored;
  }
  const p = log?.payload || {};

  switch (log?.kind) {
    case 'atbat': {
      if (!p.result) return text;
      const label = playLabel(p.result, p.direction, p.outType, p.soType, edition, lang,
        { hitAngle: p.hitAngle, intentional: p.intentional });
      const name = omitWho ? '' : (nameOf && nameOf(p.playerId)) || '';
      // batterTo は payload に無いので、保存された文の固定語から拾う
      const d3k = text.includes('振り逃げ') ? ' ' + t('log.dropped3') : '';
      return `${name ? name + ' ' : ''}${label}${suffixes(p, { t, lang, runsKey: 'log.runsFor' })}${d3k}`;
    }
    case 'defense': {
      // payload が無い古い守備ログ。記号→名前の差し替えだけは効かせる
      if (!p.result) return logTextOf(game, log);
      const label = playLabel(p.result, p.direction, p.outType, p.soType, edition, lang,
        { hitAngle: p.hitAngle, intentional: p.intentional });
      const who = omitWho ? '' : oppHead(game, p.letter, p.order, { t }) + ': ';
      return `${who}${label}${suffixes(p, { t, lang, runsKey: 'log.runsAgainst' })}`;
    }
    case 'sb':
      return runnerLine(game, log, t(text === SB_DOUBLE ? 'log.sbDouble' : 'log.sb'), ctx);
    case 'runner': {
      const key = RUNNER_KEY[text];
      if (key) return runnerLine(game, log, t(`log.${key}`), ctx);
      // 臨時代走は名前が文に焼き込まれているので、payload から組み直す
      if (COURTESY.test(text) && p.playerId && p.courtesyFor && nameOf) {
        return t('log.courtesy', { name: nameOf(p.playerId), for: nameOf(p.courtesyFor) });
      }
      return text;
    }
    case 'run':
      return t('log.run');
    case 'change':
      return t('log.change');
    case 'leave':
      return t(p.back ? 'sb.backLog' : 'sb.leaveLog', {
        order: p.order,
        name: p.mine === false ? oppNameOf(game, p.out) : (nameOf && nameOf(p.out)) || '',
      });
    // 交代。文は記録した人の言語で保存してあるので、読む人の言語で組み直す
    case 'sub': {
      if (!nameOf || !p.in) return text;
      if (!p.out) return t('sb.joinLog', { order: p.order, name: nameOf(p.in) });
      return t('order.sub.log', { kind: t(`order.sub.${['ph', 'pr'].includes(p.kind) ? p.kind : 'def'}`), inName: nameOf(p.in), order: p.order, outName: nameOf(p.out) });
    }
    case 'pitcher':
      if (!nameOf || !p.in) return text;
      return p.out ? t('pt.relievedLog', { name: nameOf(p.in), prev: nameOf(relievedOf(game, log)) }) : t('pt.starterLog', { name: nameOf(p.in) });
    case 'opppitcher':
      return p.in ? t(p.first ? 'opp.startLog' : 'opp.pitchLog', { who: oppPitcherLabel(game, p.in, lang) }) : text;
    case 'oppsub':
      if (!p.in || !p.kind) return text;
      return t('score.oppSubLog', { kind: t(`order.sub.${p.kind}`), letter: p.in, order: p.order, outLetter: p.out });
    case 'skip':
      return t('log.skip');
    case 'scoreOnly':
      return t('log.scoreOnly', { n: p.runs ?? 0 });
    case 'flow':
      return t(p.dir === 'down' ? 'log.flowDown' : 'log.flowUp');
    case 'note':
      return p.memo ? `📝 ${t('log.memo')}: ${p.memo}` : text;
    default:
      return text;
  }
}

// 相手打者の見出し。名前が入っていればそちらを使う
function oppHead(game, letter, order, { t }) {
  const name = letter && game?.oppNames?.[letter];
  return name ? t('log.oppNamed', { name, order }) : t('log.oppBatter', { letter, order });
}

