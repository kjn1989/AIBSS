import React, { useEffect, useMemo, useState } from 'react';
import { teamCheerTotals } from '../lib/officialCloud.js';
import { playersFromLogs } from '../lib/cheerSummary.js';
import { useStore, useT, playerAliasMap } from '../state/store.jsx';
import { aggregateBatting, aggregatePitching } from '../lib/stats.js';
import { isArchived } from '../lib/year.js';
import { teamSalaries, participation, formatSalary, clampTop, SALARY_TOP_DEFAULT, SALARY_TOP_MIN, SALARY_TOP_MAX } from '../lib/salary.js';
import { realGames } from '../lib/model.js';

// 推定年俸は、そのチームの全試合の成績から出す(名鑑とランキングで同じ数字にするため)
export function useTeamSalaries() {
  const { state } = useStore();
  const games = useMemo(() => realGames(state.games), [state.games]);
  const batting = useMemo(() => aggregateBatting(games), [games]);
  const pitching = useMemo(() => aggregatePitching(games), [games]);
  const fan = useFanCoins(state);
  const extra = useMemo(() => {
    const x = participation(games);
    // 応援コイン。試合結果に残した応援があれば、そのプレーから数え直す(統合した選手も正しく足される)。
    // まだ1試合も残していないチームだけ、クラウドの通算(贈った時点の選手ID)を使う
    const add = (id, coins) => {
      const e = (x[id] ||= { innings: 0, chances: 0, fine: 0 });
      e.fan = (e.fan || 0) + (Number(coins) || 0);
    };
    const saved = games.filter((g) => g.cheers?.byLog);
    if (saved.length) {
      for (const g of saved) for (const p of playersFromLogs(g, g.cheers.byLog) || []) add(p.id, p.coins);
    } else {
      const alias = playerAliasMap(state.players);
      for (const [id0, coins] of Object.entries(fan || {})) add(alias.get(id0) || id0, coins);
    }
    return x;
  }, [games, fan, state.players]);
  const top = clampTop(state.settings.salaryTopOku ?? SALARY_TOP_DEFAULT);
  const players = useMemo(() => state.players.filter((p) => !isArchived(p)), [state.players]);
  return { rows: useMemo(() => teamSalaries(players, batting, pitching, top, extra), [players, batting, pitching, top, extra]), top };
}

// 観戦ページで贈られた応援コイン(選手ごとの通算)。名鑑とランキングで何度も取りに行かないよう、
// チームごとに1分だけ覚えておく
const fanCache = new Map(); // teamId -> { at, data }
function useFanCoins(state) {
  const teamId = state.settings.officialTeamId;
  const on = !!teamId && state.cloudStatus === 'on';
  const [data, setData] = useState(() => (teamId && fanCache.get(teamId)?.data) || null);
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    const c = fanCache.get(teamId);
    if (c && Date.now() - c.at < 60000) { setData(c.data); return undefined; }
    teamCheerTotals(teamId).then((d) => {
      if (!alive || !d) return;
      fanCache.set(teamId, { at: Date.now(), data: d });
      setData(d);
    }).catch(() => {});
    return () => { alive = false; };
  }, [on, teamId]);
  return on ? data : null;
}

const PRESETS = [1, 3, 5, 10, 30, 100];

const inDollars = (settings) => settings.lang === 'en' && !!settings.abroad;

// 成績タブの下のほうに、たたんで置く「チーム推定年俸ランキング」
export default function SalaryRanking({ nameOf, onOpenPlayer }) {
  const { state, dispatch } = useStore();
  const t = useT();
  const usd = inDollars(state.settings);
  const money = (man) => formatSalary(man, state.settings.lang || 'ja', usd);
  const { rows, top } = useTeamSalaries();
  if (!rows.length) return null;
  const total = rows.reduce((s, r) => s + r.man, 0);
  const setTop = (v) => dispatch({ type: 'UPDATE_SETTINGS', patch: { salaryTopOku: clampTop(v) } });
  return (
    <details className="card salary-card">
      <summary><b>{t('salary.rankTitle')}</b> <span className="small dim">{t('salary.total', { total: money(total) })}</span></summary>
      <table className="mt8">
        <tbody>
          {rows.map((r) => (
            <tr key={r.playerId} onClick={() => onOpenPlayer?.(r.playerId)} style={{ cursor: onOpenPlayer ? 'pointer' : undefined }}>
              <td className="num" style={{ width: 28 }}>{r.rank}</td>
              <td>{nameOf(r.playerId)}<div className="dim small">{t('salary.points', { pt: r.points })}</div></td>
              <td className="num"><b>{money(r.man)}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt12">
        <label className="small"><b>{t('salary.topLabel')}</b></label>
        <div className="flex" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="number" min="0.1" max={SALARY_TOP_MAX} step="0.1" style={{ width: 90 }}
            value={top} onChange={(e) => e.target.value !== '' && setTop(e.target.value)}
            aria-label={t('salary.topLabel')}
          />
          <span className="small">{t(usd ? 'salary.usdUnit' : 'salary.okuUnit')}</span>
          {PRESETS.map((v) => (
            <button key={v} type="button" className={`small ${top === v ? 'primary' : ''}`} onClick={() => setTop(v)}>{t('salary.preset', { v })}</button>
          ))}
        </div>
      </div>
      <p className="small dim mt8">{t('salary.how', { min: money(SALARY_TOP_MIN * 10000), max: money(SALARY_TOP_MAX * 10000) })}</p>
    </details>
  );
}

// 名鑑に出す「推定年俸」。選手として登録されていない人(マネージャー等)には出さない
export function SalaryBadge({ playerId }) {
  const { state } = useStore();
  const t = useT();
  const { rows } = useTeamSalaries();
  const r = rows.find((x) => x.playerId === playerId);
  if (!r) return null;
  return (
    <div className="scout-salary">
      <span>{t('salary.label')}</span> <b>{formatSalary(r.man, state.settings.lang || 'ja', inDollars(state.settings))}</b>
      <span className="small"> {t('salary.rankOf', { rank: r.rank, n: rows.length })}</span>
    </div>
  );
}
