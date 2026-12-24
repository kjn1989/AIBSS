import React, { useEffect, useRef, useState } from 'react';
import { useStore, useT } from '../state/store.jsx';
import { officialAvailable, currentUserAsync, loginWithPassword, joinByInvite, joinWithKey, meInTeam, logout } from '../lib/officialCloud.js';
import { joinUrl, readNotice, isSharedLogin } from '../lib/joinKey.js';
import { recorderName, saveRecorderName } from '../lib/baton.js';
import { openCloudTeam } from '../state/openTeam.js';
import { inLine, wantsHomeScreen } from '../lib/homeScreen.js';
import { rememberNotice } from './HomeScreenCard.jsx';
import { offerPractice } from '../lib/practice.js';
import Sheet from './Sheet.jsx';

// 「チームの案内が届いた方はこちら」を押したときに呼ぶ
export const openPaste = () => window.dispatchEvent(new Event('aibss:paste'));

// 届いた文を貼り付けて参加する。
// ホーム画面に置いた Web版 と アプリ版 では、LINE のリンクを押すとブラウザのほうが開いてしまうので、
// アプリの中で参加するには、ここに貼る。リンクだけを選ばせず、文をまるごと貼ってもらう
function PasteSheet({ onRead, onClose }) {
  const t = useT();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const read = (s) => {
    const n = readNotice(s);
    if (n && n.kind !== 'broken') onRead(n); else setMsg(t(n ? 'notice.broken' : 'notice.bad'));
  };
  const paste = async () => {
    setMsg('');
    let s;
    try { s = await navigator.clipboard.readText(); } catch { setMsg(t('notice.denied')); return; }
    setText(s);
    read(s);
  };
  return (
    <Sheet title={t('notice.title')} onClose={onClose}>
      <p className="small" style={{ marginTop: 0 }}>{t('notice.desc')}</p>
      <button className="primary mt8" style={{ width: '100%', minHeight: 56 }} onClick={paste}>{t('notice.btn')}</button>
      <textarea
        className="kit-text mt8" rows={5} placeholder={t('notice.ph')} aria-label={t('notice.ph')}
        value={text} onChange={(e) => { setText(e.target.value); setMsg(''); }}
      />
      {msg && <div className="warn-box mt8">{msg}</div>}
      <div className="sheet-actions">
        <button className="ghost" onClick={onClose}>{t('action.cancel')}</button>
        <button className="primary" disabled={!text.trim()} onClick={() => read(text)}>{t('notice.go')}</button>
      </div>
    </Sheet>
  );
}

// チームに参加する画面。入口は3つ
//   ・参加リンク(#join=)を押した … 名前を入れるだけ
//   ・招待リンク(?ct=)を押した   … 自分のアカウントでログインして入る
//   ・届いた文を、アプリの中で貼り付けた
export default function JoinCard() {
  const { state, dispatch } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const now = useRef(state); // 参加の通信を待っている間に変わった分も、保存できるように
  now.current = state;
  const [notice, setNotice] = useState(null);
  const [pasting, setPasting] = useState(false);
  const [me, setMe] = useState(undefined); // undefined=確認中 / null=ログインしていない / { email, member }
  const [name, setName] = useState(recorderName());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const begin = (n) => {
    setPasting(false);
    if (n.kind === 'live') { window.location.href = `./?live=${n.token}&from=app`; return; } // 見るだけのリンクだった
    setError('');
    setMe(undefined);
    setNotice(n);
    if (n.kind === 'broken' || !officialAvailable()) { setMe(null); return; }
    // 招待リンクは、自分のアカウントで入る人のもの。みんなで使う記録係のログインのままでは参加させない
    // (押しても何も起きず、代表を引き継いだつもりになってしまう)
    const ask = n.kind === 'join' ? meInTeam(n.teamId) : currentUserAsync().then((u) => (u && !isSharedLogin(u.email) ? { email: u.email } : null));
    // 確かめられなくても先へ進ませる(参加を押したときに、もう一度確かめる)
    ask.then(setMe, () => setMe(null));
  };

  useEffect(() => {
    const fromUrl = () => {
      const n = readNotice(window.location.href);
      if (!n || n.kind === 'live') return;
      // 合言葉を、住所の欄と履歴に残さない
      window.history.replaceState({}, '', window.location.pathname);
      begin(n);
    };
    const onPaste = () => setPasting(true);
    fromUrl();
    window.addEventListener('hashchange', fromUrl); // もう開いている画面で、もう一度リンクを押したとき
    window.addEventListener('aibss:paste', onPaste);
    return () => { window.removeEventListener('hashchange', fromUrl); window.removeEventListener('aibss:paste', onPaste); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = (fn) => async () => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(e?.message || String(e)); }
    setBusy(false);
  };
  const open = (team) => {
    setNotice(null);
    openCloudTeam(now.current, dispatch, team);
  };
  const joinKey = run(async () => {
    if (!name.trim()) throw new Error(t('join.needName'));
    saveRecorderName(name); // ログインはみんなで共通なので、だれの端末かは名前で見分ける
    const team = await joinWithKey(notice);
    if (wantsHomeScreen()) rememberNotice(joinUrl({ ...notice, lang }));
    offerPractice();
    open(team);
  });
  const joinOwn = run(async () => {
    const user = await currentUserAsync();
    if (!user || isSharedLogin(user.email)) {
      if (!email.includes('@') || password.length < 6) throw new Error(t('join.errFields'));
      // ここではログインだけ。アカウントは作らない(作るのは、設定の「公式クラウド」で本人が選んだときだけ)
      await loginWithPassword(email.trim(), password);
    }
    if (name.trim()) saveRecorderName(name);
    open(await joinByInvite(notice.token));
  });
  const otherAccount = run(async () => { await logout(); setMe(null); });

  if (pasting) return <PasteSheet onRead={begin} onClose={() => setPasting(false)} />;
  if (!notice) return null;

  const key = notice.kind === 'join';
  const nameField = (
    <>
      <input
        className="mt8" maxLength={20} placeholder={t('join.namePh')} aria-label={t('join.namePh')}
        value={name} onChange={(e) => setName(e.target.value)}
      />
      <p className="small dim">{t('join.nameHint')}</p>
    </>
  );
  return (
    <div className="invite-overlay">
      <div className="invite-card">
        {notice.kind === 'broken' && (
          <>
            <h2>{t('join.title')}</h2>
            <p className="small">{t('notice.broken')}</p>
          </>
        )}
        {key && (
          <>
            <h2>{t('join.keyTitle', { team: notice.team || t('app.teamFallback') })}</h2>
            {me?.member ? <p className="small">{t('join.already')}</p> : (
              <>
                <p className="small dim">{t('join.keyDesc')}</p>
                {/* LINE の中の画面だと、次に開いたときに参加していないことになる */}
                {inLine() && (
                  <div className="warn-box mt8">
                    {t('join.inLine')}
                    <a className="btn-link" href={joinUrl({ ...notice, lang })}>{t('join.openBrowser')}</a>
                  </div>
                )}
                {nameField}
                {me && <div className="warn-box mt8">{t('join.switchNote', { who: isSharedLogin(me.email) ? t('join.otherTeam') : me.email, team: notice.team })}</div>}
              </>
            )}
          </>
        )}
        {notice.kind === 'invite' && (
          <>
            <h2>{t('join.officialTitle')}</h2>
            <p className="small dim">{t('join.officialDesc')}</p>
            {me === null && (
              <>
                <p className="small dim mt8">{t('join.sharedHint')}</p>
                <input
                  type="email" autoComplete="username" name="email" placeholder={t('join.email')}
                  value={email} onChange={(e) => setEmail(e.target.value)}
                />
                <input
                  type="password" autoComplete="current-password" name="password" placeholder={t('join.password')} className="mt8"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                />
              </>
            )}
            {me && (
              <div className="mt8">
                <p className="small">{t('join.signedAs', { email: me.email })}</p>
                <button className="small" disabled={busy} onClick={otherAccount}>{t('join.otherAccount')}</button>
              </div>
            )}
            {nameField}
          </>
        )}
        {error && <div className="warn-box mt8">⚠️ {error}</div>}
        <div className="sheet-actions">
          <button className="ghost" onClick={() => setNotice(null)} disabled={busy}>{t('join.notNow')}</button>
          {notice.kind === 'broken' && <button className="primary" onClick={() => { setNotice(null); setPasting(true); }}>{t('notice.again')}</button>}
          {key && me?.member && <button className="primary" onClick={() => open(me.member)}>{t('join.open')}</button>}
          {key && !me?.member && (
            <button className="primary" onClick={joinKey} disabled={busy || me === undefined}>
              {busy ? t('join.joining') : me ? t('join.switchJoin') : t('join.join')}
            </button>
          )}
          {notice.kind === 'invite' && (
            <button className="primary" onClick={joinOwn} disabled={busy || me === undefined}>
              {busy ? t('join.joining') : me === null ? t('join.signInAndJoin') : t('join.join')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
