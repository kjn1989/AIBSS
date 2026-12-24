import React, { useState } from 'react';
import { useStore, useT } from '../state/store.jsx';
import { isArchived } from '../lib/year.js';
import RosterPasteSheet from './RosterPasteSheet.jsx';
import TeamKitSheet from './TeamKitSheet.jsx';

// 新しいチームの立ち上げ(管理者だけ)。登録 → 選手 → 文を送る、の3つだけ。
// 済んだものに ✓ を付け、全部済むか、閉じると出なくなる。済んだかどうかはアプリが見て判断する。
// 設定の共有の欄のほか、ホームにも出す(home)。途中でアプリを閉じても、続きから迷わず進められるように
const key = (teamId, what) => `teamSetup:${what}:${teamId}`;
const readFlag = (k) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const writeFlag = (k) => { try { localStorage.setItem(k, '1'); } catch { /* 保存できなくても動く */ } };

export default function TeamSetupChecklist({ teamId, onKitClosed, home = false }) {
  const { state } = useStore();
  const t = useT();
  const [sent, setSent] = useState(() => readFlag(key(teamId, 'sent')));
  const [hidden, setHidden] = useState(() => readFlag(key(teamId, 'hidden')));
  const [paste, setPaste] = useState(false);
  const [kit, setKit] = useState(false);

  const players = state.players.filter((p) => !isArchived(p) && !String(p.id).startsWith('demo-')).length;
  const steps = [
    { k: 'team', done: true, label: t('setup.team') },
    { k: 'players', done: players > 0, label: players > 0 ? t('setup.playersN', { n: players }) : t('setup.players'),
      act: { label: t('setup.playersBtn'), on: () => setPaste(true) } },
    { k: 'kit', done: sent, label: t('setup.kit'), act: { label: t('setup.kitBtn'), on: () => setKit(true) } },
  ];
  const allDone = steps.every((s) => s.done);
  const markSent = () => { writeFlag(key(teamId, 'sent')); setSent(true); };

  return (
    <>
      {!hidden && !allDone && (
        <div className="setup-list">
          <div className="setup-head">
            <b>{t('setup.title')}</b>
            <button className="small ghost" onClick={() => { writeFlag(key(teamId, 'hidden')); setHidden(true); }}>{t('setup.hide')}</button>
          </div>
          {steps.map((s, i) => (
            <div key={s.k} className={`setup-step${s.done ? ' done' : ''}`}>
              <span className="setup-n">{s.done ? '✓' : i + 1}</span>
              <span className="grow">{s.label}</span>
              {s.act && !s.done && <button className="small primary" onClick={s.act.on}>{s.act.label}</button>}
            </div>
          ))}
          <p className="small dim" style={{ margin: '6px 0 0' }}>{t('setup.note')}</p>
        </div>
      )}
      {/* 済んでからも、同じ文をいつでも送り直せる(新しい人が増えたとき・文を消してしまった人がいたとき) */}
      {!home && (hidden || allDone) && (
        <button className="primary mt8 kit-open" style={{ width: '100%' }} onClick={() => setKit(true)}>
          {t('kit.open')}<span className="small">{t('kit.openSub')}</span>
        </button>
      )}
      {paste && <RosterPasteSheet onClose={() => setPaste(false)} />}
      {kit && <TeamKitSheet teamId={teamId} onClose={() => { setKit(false); onKitClosed?.(); }} onSent={markSent} />}
    </>
  );
}
