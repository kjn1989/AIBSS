import React, { useEffect, useState } from 'react';
import { useStore, useT } from '../state/store.jsx';
import { makeScorerLogin, listMembers, removeMember } from '../lib/officialCloud.js';
import { joinUrl, savedScorerLogin, saveScorerLogin, forgetScorerLogin } from '../lib/joinKey.js';

// 記録係の参加リンク(管理者の端末だけ)。案内の文(TeamKitSheet)と、試合中のQR(ScorerInviteSheet)で使う。
//   login … undefined=確認中 / null=まだ無い / { email, password, uid }
export function useScorerLink(teamId) {
  const { state } = useStore();
  const t = useT();
  const lang = state.settings.lang || 'ja';
  const [login, setLogin] = useState(undefined);

  useEffect(() => {
    let alive = true;
    const saved = savedScorerLogin(teamId);
    if (!saved) { setLogin(null); return undefined; }
    // メンバー一覧から外されていたら、もう使えない。電波が無くて確かめられないとき(空で返る)は、そのまま使う
    listMembers(teamId).then((list) => {
      if (!alive) return;
      const gone = list?.length > 0 && !list.some((m) => m.uid === saved.uid);
      if (gone) forgetScorerLogin(teamId);
      setLogin(gone ? null : saved);
    }, () => alive && setLogin(saved));
    return () => { alive = false; };
  }, [teamId]);

  const make = async () => {
    const l = await makeScorerLogin(teamId);
    saveScorerLogin(teamId, l);
    setLogin(l);
  };
  // 人が決めたパスワードは、覚えない(この画面を閉じるまで)
  const adopt = async (own) => { setLogin({ ...(await makeScorerLogin(teamId, own)), own: true }); };
  // 前のリンクを止めて、作り直す
  const remake = async () => {
    await removeMember(teamId, login.uid);
    forgetScorerLogin(teamId);
    setLogin(null);
    await make();
  };
  const url = login ? joinUrl({ teamId, team: state.settings.teamName || t('app.teamFallback'), email: login.email, password: login.password, lang }) : '';
  return { login, url, make, adopt, remake };
}
