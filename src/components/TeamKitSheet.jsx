import React, { useEffect, useState } from 'react';
import { useStore, useT } from '../state/store.jsx';
import { liveShareGet, liveShareCreate, liveUrl } from '../lib/officialCloud.js';
import { buildTeamKit } from '../lib/teamKit.js';
import { useScorerLink } from './ScorerLink.jsx';
import Sheet from './Sheet.jsx';
import { canShare, shareText, copyText } from '../lib/share.js';
import { isNative } from '../lib/nativeBridge.js';

// 記録係用のメールアドレスを、もう持っているチーム向け(ふだんは畳んでおく)。
// 渡す前に、そのログインで本当に入れるかを確かめる(打ち間違えた文を、みんなに配らないため)
function OwnLogin({ busy, onUse }) {
  const t = useT();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const ready = email.includes('@') && password.length >= 6 && !busy;
  const go = (create) => onUse({ email: email.trim(), password, create });
  return (
    <>
      <p className="small dim" style={{ margin: '6px 0' }}>{t('kit.ownDesc')}</p>
      <input type="email" autoComplete="off" placeholder={t('kit.emailPh')} value={email} onChange={(e) => setEmail(e.target.value)} />
      <input type="text" autoComplete="off" className="mt8" placeholder={t('kit.passwordPh')} value={password} onChange={(e) => setPassword(e.target.value)} />
      <div className="grid2 mt8">
        <button disabled={!ready} onClick={() => go(false)}>{t('kit.ownUse')}</button>
        <button disabled={!ready} onClick={() => go(true)}>{t('kit.ownCreate')}</button>
      </div>
      <p className="small dim" style={{ margin: '4px 0 0' }}>{t('kit.passwordNote')}</p>
    </>
  );
}

// チームに送る文を作る(管理者だけ)。ボタンを1回押すと、全員に送る文と、記録係の人だけに送る文ができる
export default function TeamKitSheet({ teamId, onClose, onSent }) {
  const { state } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const [live, setLive] = useState(undefined); // undefined=確認中 / null=まだ無い
  const link = useScorerLink(teamId);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState(false);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    let alive = true;
    liveShareGet(teamId).then((tk) => alive && setLive(tk || null), () => alive && setLive(null));
    return () => { alive = false; };
  }, [teamId]);

  const run = (fn) => async () => {
    setBusy(true); setErr('');
    try { await fn(); } catch (e) { setErr(e.message || String(e)); } finally { setBusy(false); }
  };
  // 片方がうまくいかなくても、できたほうは使えるようにする
  const make = run(async () => {
    let bad = null;
    if (!live) try { setLive(await liveShareCreate(teamId)); } catch (e) { bad = e; }
    if (!link.login) try { await link.make(); } catch (e) { setOwn(true); bad = new Error(t('kit.makeFailed', { why: e.message || String(e) })); }
    if (bad) throw bad;
  });
  const kit = buildTeamKit({ team: state.settings.teamName, lang, liveUrl: live ? liveUrl(live, lang) : '', joinUrl: link.url });

  const copy = async (key, text) => {
    if (await copyText(text)) { setCopied(key); onSent?.(); setTimeout(() => setCopied(''), 1800); }
  };
  const share = async (text) => { if (await shareText({ text })) onSent?.(); };
  const block = (key, text) => (
    <div className={`kit-block ${key}`}>
      <div className="kit-title">{t(`kit.${key}Title`)}</div>
      <p className="small dim" style={{ margin: '0 0 6px' }}>{t(`kit.${key}Desc`)}</p>
      <textarea className="kit-text" readOnly value={text} rows={7} aria-label={t(`kit.${key}Title`)} onFocus={(e) => e.target.select()} />
      <div className="grid2 mt8">
        <button className="primary" onClick={() => copy(key, text)}>{copied === key ? t('livelink.copied') : t('kit.copy')}</button>
        {canShare() ? <button onClick={() => share(text)}>{t('kit.share')}</button> : <span />}
      </div>
      {key === 'scorer' && <div className="warn-box mt8">{t('kit.scorerWarn')}</div>}
    </div>
  );
  const checking = live === undefined || link.login === undefined;
  const missing = !checking && (!live || !link.login);

  return (
    <Sheet title={t('kit.title')} onClose={onClose}>
      <p className="small dim" style={{ marginTop: 0 }}>{t(missing ? 'kit.makeDesc' : 'kit.desc')}</p>
      {checking && <p className="small dim">{t('occ.busy')}</p>}
      {missing && (
        <button className="primary mt8" style={{ width: '100%', minHeight: 56 }} disabled={busy} onClick={make}>{busy ? t('occ.busy') : t('kit.make')}</button>
      )}
      {kit.all && block('all', kit.all)}
      {kit.scorer && block('scorer', kit.scorer)}
      {err && <div className="warn-box mt8">{err}</div>}
      {/* ② の文からも開くページ。印刷してベンチに置ける(いまは日本語だけ) */}
      {lang === 'ja' && <p style={{ margin: '14px 0 0' }}><a className="text-link" href="./start.html" {...(isNative() ? {} : { target: '_blank', rel: 'noopener' })}>{t('kit.printable')}</a></p>}
      {!checking && (
        <details className="kit-more mt8" open={own} onToggle={(e) => setOwn(e.currentTarget.open)}>
          <summary>{t('kit.more')}</summary>
          {link.login?.uid && !link.login.own && (
            <button className="small mt8" style={{ width: '100%' }} disabled={busy} onClick={() => window.confirm(t('kit.remakeConfirm')) && run(link.remake)()}>
              {t('kit.remake')}
            </button>
          )}
          <OwnLogin busy={busy} onUse={(o) => run(() => link.adopt(o))()} />
        </details>
      )}
      <div className="sheet-actions"><button onClick={onClose}>{t('action.close')}</button></div>
    </Sheet>
  );
}
