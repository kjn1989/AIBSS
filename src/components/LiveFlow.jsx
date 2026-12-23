import React, { useMemo, useState } from 'react';
import { useStore, useT, usePlayerName } from '../state/store.jsx';
import { buildRunExpectancy, weSeries } from '../lib/flow.js';
import { buildRunDists } from '../lib/winExp.js';
import { buildGapModel } from '../lib/teamGap.js';
import { currentRules } from '../lib/rules.js';
import { halfStartKeyOf } from '../lib/tiebreak.js';
import { oppNameOf } from '../lib/oppBox.js';
import { playLabel } from '../lib/voiceParser.js';
import { CHEER_EMOJI, CHEER_STAMPS } from '../lib/cheerSummary.js';

// ============================================================
// 観戦ページの「試合の流れ」
//
// 見ている人が知りたいのは「いま、どっちが優勢か」と「さっきの一打で、どれだけ動いたか」。
// スコアだけでは分からないので、勝つ確率の目安を1本の帯で、スコアボードのすぐ下に出す(FlowNow)。
// 下には、始まってからの動きを1本の線で残す(FlowLine)。応援スタンプが集まった打席は、線の上に
// 印を置く(スタンドが沸いた瞬間が残る)。試合が終わったら、帯は出さず「この試合のヤマ場」を並べる。
//
// 計算の土台は一般的な基準の表だけ(lib/flow.js)。この端末には、そのチームの過去の試合が無い。
// 数字の根拠は、必ず画面の中で読めるようにする。
// ============================================================
const W = 320;
const H = 74;
const PAD = 6;
const PADB = 13; // 回の数字
const BIG = 0.08; // 1打席でこれ以上動いたら「ヤマ場」

const pct = (v) => Math.round(v * 100);
// 試合中は、どれだけ離れていても 99% まで。終わるまで決まりではない
const livePct = (v) => Math.min(99, Math.max(1, pct(v)));
const move = (d) => `${d >= 0 ? '▲' : '▼'}${Math.abs(pct(d))}%`;

// 試合の打席ごとの、勝つ確率の目安。まだ1打席も無ければ null
export function useGameFlow(game) {
  const { state } = useStore();
  const edition = state.settings.edition || '草野球';
  // 土台の表は、区分が同じなら変わらない。打席が増えるたびに作り直さない
  const dists = useMemo(() => buildRunDists([], edition, buildRunExpectancy([], edition).re).dists, [edition]);
  return useMemo(() => {
    if (!game) return null;
    const { we, opening } = buildGapModel({
      dists,
      isHome: !!game.isHome,
      regulation: currentRules(game)?.innings || 7,
      halfStartKey: (inn) => halfStartKeyOf(game, inn),
      gap: game.teamGap || 'even',
    });
    const series = weSeries(game, we);
    return series.length ? { series, opening, edition } : null;
  }, [dists, game]); // eslint-disable-line react-hooks/exhaustive-deps
}

// だれが・何をしたか。1打席を1行で言う
function usePlayText(game, edition) {
  const t = useT();
  const nameOf = usePlayerName();
  const lang = useStore().state.settings.lang || 'ja';
  return (s) => {
    const p = s.log?.payload;
    if (!p?.result) return '';
    const who = s.mine ? nameOf(p.playerId) : oppNameOf(game, p.letter);
    const label = playLabel(p.result, p.direction, p.outType, p.soType, edition, lang, { hitAngle: p.hitAngle, intentional: p.intentional });
    return t('lf.play', { who, what: label }) + (s.runs ? t('lf.runs', { n: s.runs }) : '');
  };
}

function Why({ edition }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="lf-why" aria-expanded={open} onClick={() => setOpen(!open)}>{t('lf.whyBtn')}</button>
      {open && <p className="lf-whybox small dim">{t(edition === 'ブカツ(中高大)' ? 'lf.whyKoshien' : 'lf.why')}</p>}
    </>
  );
}

// いま、どっちが優勢か。スコアボードのすぐ下に置く(終わった試合では出さない)
export function FlowNow({ game, flow }) {
  const { state } = useStore();
  const t = useT();
  const playText = usePlayText(game, flow?.edition);
  if (!flow || game.status === 'finished') return null;
  const last = flow.series[flow.series.length - 1];
  const now = livePct(last.we);
  const my = state.settings.teamName || t('app.teamFallback');
  const opp = game.opponent || t('restab.opponentFallback');
  const said = playText(last);
  return (
    <section className="card lf-now" aria-label={t('lf.now')}>
      <div className="lf-names"><b>{my}</b><span>{t('lf.now')}</span><b>{opp}</b></div>
      <div className="lf-bar" role="img" aria-label={t('lf.barAlt', { my, a: now, opp, b: 100 - now })}>
        <span className="mine" style={{ width: `${Math.max(14, Math.min(86, now))}%` }}>{now}%</span>
        <span className="theirs">{100 - now}%</span>
      </div>
      <div className="lf-foot">
        <p className="lf-last">
          {Math.abs(pct(last.delta)) >= 1 && said && <><em className={last.delta >= 0 ? 'up' : 'down'}>{move(last.delta)}</em>{said}</>}
        </p>
        <Why edition={flow.edition} />
      </div>
    </section>
  );
}

// 始まってからの動き。応援が集まった打席に印。終わった試合は「この試合のヤマ場」
export default function FlowLine({ game, flow, byLog = null }) {
  const { state } = useStore();
  const t = useT();
  const playText = usePlayText(game, flow?.edition);
  if (!flow) return null;
  const { series, opening, edition } = flow;
  const over = game.status === 'finished';
  const my = state.settings.teamName || t('app.teamFallback');
  const peaks = !over ? [] : [...series].filter((s) => Math.abs(s.delta) >= BIG)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 3);

  const n = series.length;
  const x = (i) => PAD + (i / Math.max(n, 12)) * (W - PAD * 2); // はじめは左に寄せて、試合が進むほど右へ伸ばす
  const y = (v) => PAD + (1 - v) * (H - PAD * 2);
  const pts = [[x(0), y(opening)], ...series.map((s, i) => [x(i + 1), y(s.we)])];
  const end = pts[pts.length - 1];
  const line = pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('');
  const starts = [];
  series.forEach((s, i) => { if (!i || series[i - 1].inning !== s.inning) starts.push({ i, inning: s.inning }); });
  // 応援が集まった打席(多い順に5つまで)。いちばん多いスタンプの絵文字を置く
  const cheers = byLog ? series.map((s, i) => {
    const m = byLog[s.id];
    if (!m) return null;
    const list = CHEER_STAMPS.map((k) => [k, Number(m[k]) || 0]).filter(([, c]) => c > 0);
    const sum = list.reduce((a, [, c]) => a + c, 0);
    return sum ? { i, sum, e: CHEER_EMOJI[list.sort((a, b) => b[1] - a[1])[0][0]] } : null;
  }).filter(Boolean).sort((a, b) => b.sum - a.sum).slice(0, 5) : [];

  return (
    <section className="card live-flow" aria-label={t('lf.title')}>
      <div className="lf-head"><h2>{t(peaks.length ? 'lf.titleOver' : 'lf.title')}</h2><span>{t('lf.axis', { team: my })}</span></div>
      <svg className="lf-line" viewBox={`0 0 ${W} ${H + PADB}`} role="img" aria-label={t('lf.lineAlt')}>
        <line className="mid" x1={PAD} x2={W - PAD} y1={y(0.5)} y2={y(0.5)} />
        {starts.map((s) => (
          <g key={s.inning}>
            {s.i > 0 && <line className="inn" x1={x(s.i)} x2={x(s.i)} y1={PAD} y2={H - PAD} />}
            <text x={x(s.i) + 2} y={H + PADB - 3}>{s.inning}</text>
          </g>
        ))}
        <path className="fill" d={`${line}L${end[0].toFixed(1)} ${y(0.5).toFixed(1)}L${x(0).toFixed(1)} ${y(0.5).toFixed(1)}Z`} />
        <path className="run" d={line} />
        {cheers.map((c) => (
          <text key={c.i} className="cheer" x={x(c.i + 1)} y={Math.max(11, y(series[c.i].we) - 5)}>{c.e}</text>
        ))}
        <circle cx={end[0]} cy={end[1]} r="3.2" />
      </svg>
      {peaks.length > 0 && (
        <>
          <ol className="lf-peaks">
            {peaks.map((s) => (
              <li key={s.id}>
                <b>{t(s.isTop ? 'scoreboard.top' : 'scoreboard.bottom', { n: s.inning })}</b>
                <span>{playText(s)}</span>
                <em className={s.delta >= 0 ? 'up' : 'down'}>{move(s.delta)}</em>
              </li>
            ))}
          </ol>
          <Why edition={edition} />
        </>
      )}
    </section>
  );
}
