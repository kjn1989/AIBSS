import React, { useState, useEffect } from 'react';
import { useStore, useT, persist } from '../state/store.jsx';
import {
  officialAvailable, watchAuth, loginWithPassword, signUpWithPassword, logout,
  createCloudTeam, createInvite, inviteUrl, inviteTokenFrom, listMyTeams, listMembers, setMemberRole, removeMember, deleteCloudTeam,
  sendLoginLink, transferOwnership, teamOwnerUid,
  deleteMyAccount,
} from '../lib/officialCloud.js';
import { getActiveProfileId, findProfileByOfficialTeamId, addProfile, switchActiveProfile } from '../lib/profiles.js';
import QRCode from './QRCode.jsx';
import LiveLinkPanel from './LiveLinkPanel.jsx';
import TeamSetupChecklist from './TeamSetupChecklist.jsx';
import { recorderName, saveRecorderName } from '../lib/baton.js';
import { canShare, shareText, copyText } from '../lib/share.js';
import { isNative } from '../lib/nativeBridge.js';

const ROLE_KEYS = ['owner', 'scorer', 'viewer'];

// 招待リンクを貼って参加する。アプリ版(と、ホーム画面に追加したWeb版)では、届いたリンクを
// 押すとブラウザの方が開いてしまうので、アプリの中で参加するにはここに貼る
function JoinByLink() {
  const t = useT();
  const [link, setLink] = useState('');
  const token = inviteTokenFrom(link);
  return (
    <details className="join-link mt8">
      <summary>{t('occ.joinSummary')}</summary>
      <p className="small dim" style={{ marginTop: 6 }}>{t('occ.joinHint')}</p>
      <input type="text" inputMode="url" autoComplete="off" placeholder={t('occ.joinPh')} value={link} onChange={(e) => setLink(e.target.value)} />
      {link.trim() && !token && <p className="small" style={{ color: 'var(--red)' }}>{t('occ.joinBad')}</p>}
      <button
        className="mt8" style={{ width: '100%' }} disabled={!token}
        onClick={() => window.dispatchEvent(new CustomEvent('aibss:join', { detail: token }))}
      >
        {t('occ.joinBtn')}
      </button>
    </details>
  );
}

// AI-BASE公式クラウド(Supabase): ログイン+チーム登録+招待+メンバー管理。
// 旧方式(自前Firebase)のCloudCardとは独立(公式が設定されていれば同期はこちらを優先)。
export default function OfficialCloudCard() {
  const { state, dispatch } = useStore();
  const t = useT();
  const roleLabel = (k) => t(`occ.role.${k}`);
  const [myName, setMyName] = useState(recorderName());
  const [user, setUser] = useState(undefined); // undefined=確認中 / null=未ログイン
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signup, setSignup] = useState(false); // 新規登録は本人が選んだときだけ
  const [password2, setPassword2] = useState('');
  const [linkSent, setLinkSent] = useState(false);
  const [ownerUid, setOwnerUid] = useState(null); // 退会でチームが消えるアカウント
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [invite, setInvite] = useState(null); // { url, role }
  const [showQr, setShowQr] = useState(false);
  const [members, setMembers] = useState(null);
  const [myRole, setMyRole] = useState('');
  const [myTeams, setMyTeams] = useState(null); // このアカウントが参加済みのクラウドのチーム
  const [delText, setDelText] = useState(''); // アカウント削除の確認入力(メールアドレスの一致を求める)
  const lang = state.settings.lang || 'ja';
  const teamId = state.settings.officialTeamId;
  const available = officialAvailable();

  useEffect(() => {
    if (!available) return undefined;
    return watchAuth((u) => setUser(u));
  }, [available]);

  // ログイン中は、このアカウントが参加済みのチーム一覧を取得(別端末での再接続・切替に使う)
  useEffect(() => {
    if (!user) { setMyTeams(null); return; }
    listMyTeams().then(setMyTeams).catch(() => setMyTeams([]));
  }, [user, teamId]);

  // クラウドのチームへ接続する。重要: クラウドのチームは「ローカルのチーム(プロフィール)」と
  // 1対1で対応させる。1つのプロフィールに複数のクラウドチームを付け替えると、各チームの
  // 選手・試合が同じプロフィールに流れ込んで混ざり(ヘッダー名も変わらない)、さらに送信側が
  // 混ざった選手を各チームへ書き戻してクラウドまで汚染される。これを防ぐため:
  //   1) そのチームに紐付いた既存プロフィールがあれば、それへ切り替える
  //   2) 現プロフィールが空(未接続・選手/試合ゼロ)なら、その場で紐付ける
  //   3) それ以外は、そのチーム専用の新規プロフィールを作って切り替える(空から同期)
  const connectTeam = (tid, teamName, role) => () => {
    const activeId = getActiveProfileId();
    const existing = findProfileByOfficialTeamId(tid);
    if (existing) {
      if (existing.id === activeId) return; // すでにこのチームに接続中
      persist(state); // 切り替え前に現在のチームの最新データを保存
      switchActiveProfile(existing.id);
      window.location.reload();
      return;
    }
    const currentEmpty = !state.settings.officialTeamId
      && (state.players?.length || 0) === 0
      && Object.keys(state.games || {}).length === 0;
    if (currentEmpty) {
      // まっさらな現プロフィールをこのチーム専用にする(ヘッダー名もチーム名へ)。
      // ロールも即時に反映し、権限が確定するまでの閲覧専用フラッシュを避ける。
      dispatch({ type: 'UPDATE_SETTINGS', patch: { officialTeamId: tid, teamName: teamName || state.settings.teamName, officialRole: role || null } });
      return;
    }
    // 専用の新規プロフィールを作成して切り替え。空データから当該チームのみを同期する
    persist(state);
    const p = addProfile(teamName || t('app.teamFallback'), state.settings.edition || '草野球', { officialTeamId: tid, officialRole: role || null });
    switchActiveProfile(p.id);
    window.location.reload();
  };

  // クラウドからチームを完全削除(owner専用)。ローカルデータは残す。
  const deleteTeam = (tid, name) => () => {
    if (!window.confirm(t('occ.deleteTeamConfirm', { name }))) return;
    run(async () => {
      await deleteCloudTeam(tid);
      if (teamId === tid) dispatch({ type: 'UPDATE_SETTINGS', patch: { officialTeamId: null } });
      setMyTeams((prev) => (prev || []).filter((x) => x.teamId !== tid));
    })();
  };

  // 接続中チームの自分のロールとメンバー一覧を取得
  useEffect(() => {
    if (!user || !teamId) { setMembers(null); setMyRole(''); setOwnerUid(null); return; }
    (async () => {
      try {
        const mine = (await listMyTeams()).find((t) => t.teamId === teamId);
        setMyRole(mine?.role || '');
        setMembers(await listMembers(teamId));
        setOwnerUid(await teamOwnerUid(teamId));
      } catch (e) {
        setErr(e?.message || t('occ.membersError'));
      }
    })();
  }, [user, teamId]);

  const run = (fn) => async () => {
    setErr('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  // アカウントを完全に削除する。クラウド側だけが消え、端末のローカルデータは残るので、
  // 削除後もオフラインのスコアラーとしてそのまま使える。
  const deleteAccount = run(async () => {
    if (!window.confirm(t('occ.delAccountConfirm', { email: user?.email || '' }))) return;
    await deleteMyAccount();
    // クラウドのチームはもう存在しないので、ローカル運用へ戻す
    dispatch({ type: 'UPDATE_SETTINGS', patch: { officialTeamId: null, officialRole: null } });
    setDelText('');
    setMyTeams(null);
    setMembers(null);
    setMyRole('');
  });

  const registerTeam = run(async () => {
    const id = await createCloudTeam({ name: state.settings.teamName || t('app.teamFallback'), edition: state.settings.edition || '草野球' });
    // officialTeamIdを設定するとCloudSyncが接続し、既存の選手・試合・参加メンバーを自動アップロードする。
    // 登録者はowner。ロールも即時に設定して入力を許可する(取得待ちの閲覧専用フラッシュを避ける)。
    dispatch({ type: 'UPDATE_SETTINGS', patch: { officialTeamId: id, officialRole: 'owner' } });
  });

  const makeInvite = (role) => run(async () => {
    const token = await createInvite(teamId, role);
    // リンクには招待した人の言語を載せる。招かれた側はまだ設定を持っていない
    const url = inviteUrl(token, lang);
    setInvite({ url, role });
    setShowQr(false);
    await copyText(url); // できなくても、URLは画面に出す
  })();

  const statusLabel = {
    off: t('occ.status.off'), connecting: t('occ.status.connecting'), on: t('occ.status.on'), error: t('occ.status.error'),
  }[state.cloudStatus];

  if (!available) {
    return (
      <div className="card">
        <h2>{t('occ.title')}</h2>
        <p className="small dim">
          {t('occ.unavailableDesc')}
        </p>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>{t('occ.title')}</h2>

      {user === undefined && <p className="small dim">{t('occ.checkingAuth')}</p>}

      {user === null && (
        <>
          <p className="small dim" style={{ marginBottom: 10 }}>
            {t('occ.loginDesc')}
          </p>
          {/* 新しいチームの代表の人向け。ここから何を順にやればいいかを先に見せる */}
          <details className="new-team-help" style={{ marginBottom: 10 }}>
            <summary>{t('setup.newTeamSummary')}</summary>
            <ol className="small" style={{ margin: '6px 0 0', paddingLeft: 20 }}>
              <li>{t('setup.newTeam1')}</li>
              <li>{t('setup.newTeam2')}</li>
              <li>{t('setup.newTeam3')}</li>
            </ol>
            <p className="small dim" style={{ margin: '6px 0 0' }}>{t('setup.newTeamMember')}</p>
          </details>
          {signup && <p className="small" style={{ marginBottom: 6 }}><b>{t('auth.signupTitle')}</b></p>}
          <input type="email" autoComplete="username" name="email" placeholder={t('occ.email')} value={email} onChange={(e) => setEmail(e.target.value)} />
          <input
            type="password" autoComplete={signup ? 'new-password' : 'current-password'} name="password" placeholder={t('occ.password')} className="mt8"
            value={password} onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !signup && email.includes('@') && password.length >= 6 && run(() => loginWithPassword(email.trim(), password))()}
          />
          {signup && (
            <input
              type="password" autoComplete="new-password" name="password2" placeholder={t('auth.password2')} className="mt8"
              value={password2} onChange={(e) => setPassword2(e.target.value)}
            />
          )}
          {signup && password2 && password2 !== password && <p className="small" style={{ color: 'var(--red)' }}>{t('auth.mismatch')}</p>}
          <button
            className="primary mt8" style={{ width: '100%' }}
            disabled={busy || !email.includes('@') || password.length < 6 || (signup && password2 !== password)}
            onClick={run(() => (signup ? signUpWithPassword(email.trim(), password) : loginWithPassword(email.trim(), password)))}
          >
            {busy ? t('occ.busy') : t(signup ? 'auth.signupBtn' : 'occ.loginBtn')}
          </button>
          <button className="small ghost mt8" style={{ width: '100%' }} onClick={() => { setSignup(!signup); setPassword2(''); setErr(''); }}>
            {t(signup ? 'auth.toLogin' : 'auth.toSignup')}
          </button>
          <details className="forgot-help mt8">
            <summary>{t('occ.forgotSummary')}</summary>
            {/* 以前はここが読み物だけで、オーナーには「管理者に連絡」としか書いておらず
                (本人が管理者なので堂々巡り)、実際に復旧する手段が画面に無かった。
                サインインリンクの送信は前からライブラリにあったので、出口を付ける */}
            {isNative() ? (
              // メールのリンクはブラウザで開くので、アプリの中には入れない
              <p className="small dim" style={{ marginTop: 6 }}>{t('occ.forgotApp')}</p>
            ) : (
              <>
                <p className="small dim" style={{ whiteSpace: 'pre-line', marginTop: 6 }}>{t('occ.forgotBody')}</p>
                <button
                  className="mt8" style={{ width: '100%' }}
                  disabled={busy || !email.includes('@')}
                  onClick={run(async () => {
                    await sendLoginLink(email.trim());
                    setLinkSent(true);
                  })}
                >
                  {t('occ.sendLinkBtn')}
                </button>
                <p className="small dim" style={{ marginTop: 6 }}>
                  {linkSent ? t('occ.linkSent') : t('occ.sendLinkHint')}
                </p>
              </>
            )}
          </details>
          <JoinByLink />
        </>
      )}

      {user && !teamId && (
        <>
          <p className="small" style={{ marginBottom: 8 }}>
            {t('occ.loggedInAs')}<b>{user.email}</b>
            <button className="small ghost" style={{ marginLeft: 8 }} onClick={run(logout)}>{t('occ.logout')}</button>
          </p>

          {myTeams === null && <p className="small dim">{t('occ.checkingTeams')}</p>}
          {myTeams && myTeams.length > 0 && (
            <>
              <div className="section-title" style={{ marginTop: 0 }}>{t('occ.yourTeamsTitle')}</div>
              <p className="small dim" style={{ marginBottom: 8 }}>{t('occ.connectDesc')}</p>
              {myTeams.map((tm) => (
                <div className="row" key={tm.teamId}>
                  <div className="grow">
                    <b>{tm.teamName}</b> <span className="pill">{roleLabel(tm.role)}</span>
                  </div>
                  <button className="primary small" disabled={busy} onClick={connectTeam(tm.teamId, tm.teamName, tm.role)}>
                    {t('occ.connectTeam')}
                  </button>
                  {tm.role === 'owner' && (
                    <button className="small ghost" style={{ color: 'var(--red)' }} disabled={busy} onClick={deleteTeam(tm.teamId, tm.teamName)}>
                      {t('occ.deleteTeamShort')}
                    </button>
                  )}
                </div>
              ))}
              <div className="section-title">{t('occ.orRegisterTitle')}</div>
            </>
          )}

          <p className="small dim" style={{ marginBottom: 10 }}>
            {t('occ.registerDesc')}
          </p>
          <button
            className={myTeams && myTeams.length ? 'ghost' : 'primary'}
            style={{ width: '100%' }}
            disabled={busy}
            onClick={registerTeam}
          >
            {t('occ.registerBtn')}
          </button>
          <JoinByLink />
        </>
      )}

      {user && teamId && (
        <>
          <div className="flex" style={{ marginBottom: 8 }}>
            <span className="grow small">
              {t('occ.stateYou', { status: statusLabel })}<b>{myRole ? roleLabel(myRole) : t('occ.roleChecking')}</b>
            </span>
            <button className="small ghost" onClick={run(logout)}>{t('occ.logout')}</button>
          </div>

          {(myRole === 'owner' || myRole === 'scorer') && (
            <div className="mt8" style={{ marginBottom: 8 }}>
              <label className="small"><b>{t('occ.myNameTitle')}</b></label>
              <input
                value={myName}
                maxLength={20}
                placeholder={t('occ.myNamePh')}
                onChange={(e) => { setMyName(e.target.value); saveRecorderName(e.target.value); }}
                style={!myName.trim() ? { borderColor: 'var(--accent, #e67e22)' } : undefined}
              />
              <p className="small dim">{t('occ.myNameHint')}</p>
            </div>
          )}

          {/* 新しいチームの立ち上げ: 次にやることの一覧と、チームに配る案内づくり */}
          {myRole === 'owner' && <TeamSetupChecklist teamId={teamId} members={members} />}

          {(myRole === 'owner') && (
            <>
              <div className="section-title">{t('occ.inviteTitle')}</div>
              <div className="grid2">
                <button disabled={busy} onClick={() => makeInvite('scorer')}>{t('occ.inviteScorer')}</button>
                <button disabled={busy} onClick={() => makeInvite('viewer')}>{t('occ.inviteViewer')}</button>
              </div>
              {invite && (
                <div className="mt8">
                  <p className="small" style={{ color: 'var(--green)' }}>
                    {t('occ.inviteCreated', { role: roleLabel(invite.role) })}
                  </p>
                  <input readOnly value={invite.url} onFocus={(e) => e.target.select()} aria-label={t('occ.inviteTitle')} />
                  <div className="row mt8">
                    {canShare() && (
                      <button
                        className="small primary"
                        onClick={() => shareText({
                          title: t('occ.inviteTitle'),
                          text: t('occ.inviteShare', { team: state.settings.teamName || t('app.teamFallback'), role: roleLabel(invite.role) }),
                          url: invite.url,
                        })}
                      >{t('livelink.share')}</button>
                    )}
                    <button className="small" onClick={() => setShowQr(!showQr)}>{showQr ? t('occ.hideQr') : t('occ.showQr')}</button>
                  </div>
                  {showQr && (
                    <div className="qr-box"><QRCode text={invite.url} /><span className="small dim">{t('set.qrHint')}</span></div>
                  )}
                </div>
              )}
            </>
          )}

          {(myRole === 'owner' || myRole === 'scorer') && (
            <>
              <div className="section-title">{t('livelink.title')}</div>
              <LiveLinkPanel teamId={teamId} />
            </>
          )}

          {members && (
            <>
              <div className="section-title">{t('occ.membersCount', { n: members.length })}</div>
              {/* 「owner ロール」と「チームを所有するアカウント」は別物。後者は1つだけで、
                  そのアカウントが退会するとチームごと消える。区別が付かないと危ない */}
              {ownerUid && <p className="small dim" style={{ marginBottom: 8 }}>{t('occ.ownerExplain')}</p>}
              {members.map((m) => (
                // 長いメールアドレスに役割の選択やボタンが重なっていたので、操作は名前の下の行に回す
                <div className="row member-row" key={m.uid} style={{ flexWrap: 'wrap', gap: 6 }}>
                  <div className="grow" style={{ flex: '1 1 100%', minWidth: 0, overflowWrap: 'anywhere' }}>
                    <b>{m.name || m.email}</b>
                    {m.uid === ownerUid && <span className="owner-chip">{t('occ.ownerChip')}</span>}
                    <div className="dim small">{m.email}</div>
                  </div>
                  {myRole === 'owner' && m.uid !== user.uid ? (
                    <>
                      <select
                        className="small"
                        style={{ width: 90 }}
                        value={m.role}
                        onChange={(e) => run(async () => {
                          await setMemberRole(teamId, m.uid, e.target.value);
                          setMembers(await listMembers(teamId));
                        })()}
                      >
                        {ROLE_KEYS.map((k) => <option key={k} value={k}>{roleLabel(k)}</option>)}
                      </select>
                      {/* 所有アカウントを持っている本人だけが渡せる。渡すと自分は渡せなくなる */}
                      {user.uid === ownerUid && m.uid !== ownerUid && (
                        <button
                          className="small ghost"
                          onClick={() => window.confirm(t('occ.transferConfirm', { name: m.name || m.email })) && run(async () => {
                            await transferOwnership(teamId, m.uid);
                            setOwnerUid(m.uid);
                            setMembers(await listMembers(teamId));
                          })()}
                        >
                          {t('occ.transfer')}
                        </button>
                      )}
                      <button
                        className="small ghost"
                        style={{ color: 'var(--red)' }}
                        onClick={() => window.confirm(t('occ.removeConfirm', { name: m.name || m.email })) && run(async () => {
                          await removeMember(teamId, m.uid);
                          setMembers(await listMembers(teamId));
                        })()}
                      >
                        {t('occ.remove')}
                      </button>
                    </>
                  ) : (
                    <span className="pill">{roleLabel(m.role)}</span>
                  )}
                </div>
              ))}
            </>
          )}

          {myTeams && myTeams.filter((tm) => tm.teamId !== teamId).length > 0 && (
            <>
              <div className="section-title">{t('occ.switchTeamTitle')}</div>
              {myTeams.filter((tm) => tm.teamId !== teamId).map((tm) => (
                <div className="row" key={tm.teamId}>
                  <div className="grow"><b>{tm.teamName}</b> <span className="pill">{roleLabel(tm.role)}</span></div>
                  <button className="primary small" disabled={busy} onClick={connectTeam(tm.teamId, tm.teamName, tm.role)}>{t('occ.connectTeam')}</button>
                  {tm.role === 'owner' && (
                    <button className="small ghost" style={{ color: 'var(--red)' }} disabled={busy} onClick={deleteTeam(tm.teamId, tm.teamName)}>
                      {t('occ.deleteTeamShort')}
                    </button>
                  )}
                </div>
              ))}
            </>
          )}

          <div className="flex mt12" style={{ gap: 8 }}>
            <button
              className="ghost small grow"
              onClick={() => {
                if (!window.confirm(t('occ.disconnectConfirm'))) return;
                dispatch({ type: 'UPDATE_SETTINGS', patch: { officialTeamId: null } });
              }}
            >
              {t('occ.disconnect')}
            </button>
            {myRole === 'owner' && (
              <button
                className="ghost small grow"
                style={{ color: 'var(--red)', borderColor: 'var(--red)' }}
                disabled={busy}
                onClick={deleteTeam(teamId, myTeams?.find((tm) => tm.teamId === teamId)?.teamName || state.settings.teamName)}
              >
                {t('occ.deleteTeamCurrent')}
              </button>
            )}
          </div>
        </>
      )}

      {/* アカウント削除。接続の有無にかかわらず、ログイン中は常に出す
          (ストアの要件は「アプリ内から辿り着けること」なので、チーム未接続の
          状態で埋もれてはいけない) */}
      {/* チームに記録係・観戦で接続しているときは出さない。記録係はチームで1つのアカウントを
          共有していることがあり、1人が消すと全員が入れなくなる。チームから外れれば(未接続なら)出る */}
      {user && teamId && myRole && myRole !== 'owner' && (
        <p className="small dim mt12">{t('occ.delAccountMemberNote')}</p>
      )}
      {user && !(teamId && myRole !== 'owner') && (
        <details className="mt12" onToggle={(e) => { if (!e.currentTarget.open) setDelText(''); }}>
          <summary className="small" style={{ color: 'var(--red)' }}>{t('occ.delAccountTitle')}</summary>
          <p className="small dim" style={{ whiteSpace: 'pre-line', margin: '6px 0 8px' }}>
            {t('occ.delAccountDesc')}
          </p>
          <input
            className="mt8"
            style={{ width: '100%' }}
            value={delText}
            onChange={(e) => setDelText(e.target.value)}
            placeholder={user.email}
            aria-label={t('occ.delAccountConfirmLabel')}
          />
          <button
            className="small mt8"
            style={{ width: '100%', color: 'var(--red)', borderColor: 'var(--red)' }}
            disabled={busy || delText.trim().toLowerCase() !== (user.email || '').toLowerCase()}
            onClick={deleteAccount}
          >
            {t('occ.delAccountBtn')}
          </button>
        </details>
      )}

      {err && <div className="warn-box mt8">⚠️ {err}</div>}
    </div>
  );
}
