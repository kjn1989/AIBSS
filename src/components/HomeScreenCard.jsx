import React, { useState } from 'react';
import { useStore, useT } from '../state/store.jsx';
import { wantsHomeScreen } from '../lib/homeScreen.js';
import { copyText } from '../lib/share.js';

// iPhone のブラウザで使っている人に、ホーム画面に置くことをすすめる(1回閉じたら、もう出さない)。
// 置いたほうは別の入れ物なので、もう一度だけ参加がいる。そのとき貼る文を、ここでコピーできるようにする
const HIDE = 'aibss.homeScreenCard';
const NOTICE = 'aibss.joinedWith'; // 参加に使ったリンク。この画面を閉じるまでの間だけ覚える

export const rememberNotice = (url) => { try { sessionStorage.setItem(NOTICE, url); } catch { /* 無くても、LINEの文から貼れる */ } };
const noticeText = () => { try { return sessionStorage.getItem(NOTICE) || ''; } catch { return ''; } };
const wasHidden = () => { try { return localStorage.getItem(HIDE) === '1'; } catch { return false; } };

// 文の中の {icon} を、iPhone の共有ボタンの絵にする(「□↑」と書くより、本物と見比べて探せる)
const withIcon = (text) => {
  const [before, after] = text.split('{icon}');
  if (after == null) return text;
  return (
    <>
      {before}
      <svg className="share-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M8 10H5v11h14V10h-3" /></svg>
      {after}
    </>
  );
};

export default function HomeScreenCard() {
  const { state } = useStore();
  const t = useT();
  const [hidden, setHidden] = useState(wasHidden);
  const [copied, setCopied] = useState(false);
  if (hidden || !state.settings.officialTeamId || !wantsHomeScreen()) return null;
  const owner = state.settings.officialRole === 'owner';
  const text = owner ? '' : noticeText();
  const hide = () => { try { localStorage.setItem(HIDE, '1'); } catch { /* ignore */ } setHidden(true); };
  const steps = ['hs.step1', 'hs.step2', owner ? 'hs.step3owner' : 'hs.step3'].map((k) => ({ k }));
  if (text) steps.unshift({ k: 'hs.copyStep', copy: true });
  return (
    <div className="card home-screen-card">
      <h2>{t('hs.title')}</h2>
      <p className="small dim">{t('hs.why')}</p>
      {steps.map((s, i) => (
        <div className="row" key={s.k}>
          <span className="rank-badge">{i + 1}</span><span className="grow">{withIcon(t(s.k))}</span>
          {s.copy && <button className="small primary" onClick={async () => setCopied(await copyText(text))}>{copied ? t('livelink.copied') : t('hs.copy')}</button>}
        </div>
      ))}
      <button className="small ghost mt8" style={{ width: '100%' }} onClick={hide}>{t('hs.hide')}</button>
    </div>
  );
}
