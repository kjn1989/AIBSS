import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { connectCloud } from '../lib/cloud.js';
import { connectOfficial, watchAuth, officialAvailable, listMyTeams, updateCloudTeam, canWriteCloud } from '../lib/officialCloud.js';
import { chooseRemote } from '../lib/baton.js';

// ヘッドレス同期コンポーネント: 設定に応じて Firestore と双方向同期する。
// 接続先は2系統(公式クラウドを優先):
//  1. 公式クラウド(officialTeamId + ログイン) … teams/{id}/games|players|crew
//  2. 旧方式(自前Firebase config + チームコード) … 上級者向けに併存
// - 受信: onSnapshot → MERGE_REMOTE (updatedAt の新しい方を採用)
// - 送信: state.games/players/members の変更をデバウンスして push
//   (受信済み updatedAt と同じものは再送しないためループしない)
export default function CloudSync() {
  const { state, dispatch } = useStore();
  const connRef = useRef(null);
  const remoteVersions = useRef({}); // gameId -> updatedAt (リモートで確認済み)
  const playerCache = useRef({}); // playerId -> JSON (送信済み)
  const crewCache = useRef({}); // memberId -> JSON (送信済み)
  const [officialUser, setOfficialUser] = useState(null);

  // 届いた試合を「クラウドにある版」として覚える。ただし手元の方を採る場合
  // (自分が後から記録を引き継いでいて、届いたのは前の記録係の版)は覚えない。
  // 覚えてしまうと「もう送ってある」と見なして、引き継いだ版が二度と送られない
  const gamesRef = useRef(state.games);
  gamesRef.current = state.games;
  const noteRemote = (games) => {
    for (const g of games) {
      const keepLocal = !g.deleted && chooseRemote(gamesRef.current[g.id], g).take === 'local';
      remoteVersions.current[g.id] = keepLocal ? 0 : (g.updatedAt || 0);
    }
  };

  const { cloudEnabled, firebaseConfigText, teamCode, officialTeamId } = state.settings;
  const useOfficial = !!(officialTeamId && officialAvailable());

  // 公式クラウドのログイン状態を監視(接続はログイン後に確立)
  useEffect(() => {
    if (!useOfficial) return;
    const unsub = watchAuth((u) => setOfficialUser(u));
    return unsub;
  }, [useOfficial]);

  // 接続の確立/解除
  useEffect(() => {
    const teardown = () => {
      connRef.current?.teardown();
      connRef.current = null;
    };

    // テスト用の差し込み口。e2e が window.__AIBSS_TEST_CLOUD__ を置いたときだけ、
    // 本物のクラウドの代わりにそれへつなぐ(2台の端末の受け渡しを本番と同じ経路で確かめるため)
    const testCloud = typeof window !== 'undefined' ? window.__AIBSS_TEST_CLOUD__ : null;
    if (testCloud) {
      if (testCloud.settings) dispatch({ type: 'UPDATE_SETTINGS', patch: testCloud.settings });
      const conn = testCloud.connect({
        onStatus: (status) => dispatch({ type: 'SET_CLOUD_STATUS', status }),
        onGames: (games) => {
          noteRemote(games);
          dispatch({ type: 'MERGE_REMOTE', games });
        },
        onPlayers: (players) => {
          for (const p of players) playerCache.current[p.id] = JSON.stringify(p);
          dispatch({ type: 'MERGE_REMOTE', players });
        },
      });
      connRef.current = conn;
      return teardown;
    }

    if (useOfficial) {
      if (!officialUser) {
        teardown();
        dispatch({ type: 'SET_CLOUD_STATUS', status: 'off' });
        return;
      }
      const conn = connectOfficial({
        teamId: officialTeamId,
        onStatus: (status) => dispatch({ type: 'SET_CLOUD_STATUS', status }),
        onGames: (games) => {
          noteRemote(games);
          dispatch({ type: 'MERGE_REMOTE', games });
        },
        onPlayers: (players) => {
          for (const p of players) playerCache.current[p.id] = JSON.stringify(p);
          dispatch({ type: 'MERGE_REMOTE', players });
        },
        onCrew: (crew) => {
          for (const m of crew) crewCache.current[m.id] = JSON.stringify(m);
          dispatch({ type: 'MERGE_REMOTE', crew });
        },
      });
      connRef.current = conn;
      return teardown;
    }

    if (!cloudEnabled || !firebaseConfigText || !teamCode) {
      teardown();
      dispatch({ type: 'SET_CLOUD_STATUS', status: 'off' });
      return;
    }
    const conn = connectCloud({
      configText: firebaseConfigText,
      teamCode,
      onStatus: (status) => dispatch({ type: 'SET_CLOUD_STATUS', status }),
      onGames: (games) => {
        noteRemote(games);
        dispatch({ type: 'MERGE_REMOTE', games });
      },
      onPlayers: (players) => {
        for (const p of players) playerCache.current[p.id] = JSON.stringify(p);
        dispatch({ type: 'MERGE_REMOTE', players });
      },
    });
    connRef.current = conn;
    return teardown;
  }, [useOfficial, officialUser, officialTeamId, cloudEnabled, firebaseConfigText, teamCode]);

  // 自分のロール(owner/scorer/viewer)とチーム名を、クラウドとつながるたびに取り直す。
  // クラウド接続中のプロフィールでは、クラウド側のチーム名が正(オーナーが設定した名前)。
  // 起動時だけ取りに行っていた頃は、電波の無いところで開くと取れず、あとでつながっても
  // ヘッダーが古い名前(自動入力で入ったメールアドレス等)のままだった
  const cloudOnline = state.cloudStatus === 'on';
  const settingsRef = useRef(state.settings);
  settingsRef.current = state.settings;
  useEffect(() => {
    if (!useOfficial || !officialUser || !officialTeamId || !cloudOnline) return;
    listMyTeams().then((teams) => {
      const mine = teams.find((t) => t.teamId === officialTeamId);
      const role = mine?.role || null;
      const cur = settingsRef.current; // 返事を待っている間に直した名前を、古い名前で上書きしない
      const patch = {};
      if (role !== cur.officialRole) patch.officialRole = role;
      if (mine?.teamName && !cur.teamEdited && mine.teamName !== cur.teamName) patch.teamName = mine.teamName;
      if (Object.keys(patch).length) dispatch({ type: 'UPDATE_SETTINGS', patch });
    }).catch(() => {});
  }, [useOfficial, officialUser, officialTeamId, cloudOnline, dispatch]);

  // 管理者が直したチーム名と種別を、クラウドへ届ける。
  // 前は、登録したときの名前がクラウドに残ったままで、あとから直しても、次に開くと元の名前に戻っていた
  // (観戦ページと案内の文も、元の名前のままだった)
  const { teamEdited, teamName, edition, officialRole } = state.settings;
  useEffect(() => {
    const name = String(teamName || '').trim();
    if (!teamEdited || !name || !useOfficial || !officialUser || !cloudOnline || officialRole !== 'owner') return undefined;
    const timer = setTimeout(() => {
      updateCloudTeam(officialTeamId, { name, edition }).then(() => {
        const cur = settingsRef.current;
        // 送っている間に、また直していたら、印を残して次の回で送る
        if (cur.teamName === teamName && cur.edition === edition) dispatch({ type: 'UPDATE_SETTINGS', patch: { teamEdited: false } });
      }).catch(() => { /* 印が残っているので、次につながったときに送り直す */ });
    }, 1000);
    return () => clearTimeout(timer);
  }, [teamEdited, teamName, edition, officialRole, useOfficial, officialUser, officialTeamId, cloudOnline, dispatch]);

  // 削除のクラウド伝播: ローカルで削除した項目(pendingDeletes)をクラウドからも消す。
  // 成功したらトゥームストーンを外す。これが無いと全取得で削除項目が復活する。
  useEffect(() => {
    if (!connRef.current) return;
    if (useOfficial && !canWriteCloud(state.settings)) return; // 書き込み権限が無い(観戦/ロール未確定)ならクラウドを変更しない
    const pd = state.pendingDeletes || { games: [], players: [], crew: [] };
    if (!(pd.games?.length || pd.players?.length || pd.crew?.length)) return;
    const conn = connRef.current;
    const jobs = [
      { bucket: 'games', ids: pd.games || [], fn: conn.deleteGame, cache: remoteVersions.current },
      { bucket: 'players', ids: pd.players || [], fn: conn.deletePlayer, cache: playerCache.current },
      { bucket: 'crew', ids: pd.crew || [], fn: conn.deleteCrew, cache: crewCache.current },
    ];
    (async () => {
      for (const job of jobs) {
        if (!job.ids.length) continue;
        if (!job.fn) { dispatch({ type: 'CLEAR_PENDING_DELETE', bucket: job.bucket, ids: job.ids }); continue; }
        const done = [];
        for (const id of job.ids) {
          try {
            await job.fn(id);
            delete job.cache[id]; // 再送キャッシュからも除去
            done.push(id);
          } catch {
            /* 失敗したidは残し、次回の接続/変更時に再試行 */
          }
        }
        if (done.length) dispatch({ type: 'CLEAR_PENDING_DELETE', bucket: job.bucket, ids: done });
      }
    })();
  }, [useOfficial, officialUser, state.pendingDeletes, connRef.current]);

  // ローカル変更のプッシュ(デバウンス)
  useEffect(() => {
    if (!connRef.current) return;
    // 書き込み権限が無い(観戦、またはロール未確定)場合はpushしない。owner/scorer確定時のみ送信。
    if (useOfficial && !canWriteCloud(state.settings)) return;
    const t = setTimeout(async () => {
      const conn = connRef.current;
      if (!conn) return;
      // 初回の全取得が終わるまで送らない。先に送ると、他端末が消した項目を
      // 「手元にある」という理由だけで再アップロードして復活させてしまう。
      if (conn.ready && (await conn.ready) !== true) return;
      if (connRef.current !== conn) return; // 待っている間に接続が張り替わったら中止
      try {
        for (const g of Object.values(state.games)) {
          if (g.id.startsWith('demo-')) continue; // デモデータは共有しない
          if (g._stub) continue; // まだ中身を読み込んでいない仮の試合。送ると、空の試合でみんなの記録を上書きする
          if ((g.updatedAt || 0) > (remoteVersions.current[g.id] || 0)) {
            await conn.pushGame(g);
            remoteVersions.current[g.id] = g.updatedAt || 0;
          }
        }
        for (const p of state.players) {
          if (p.id.startsWith('demo-')) continue;
          const json = JSON.stringify(p);
          if (playerCache.current[p.id] !== json) {
            await conn.pushPlayer(p);
            playerCache.current[p.id] = json;
          }
        }
        // 参加メンバー(公式クラウドのみ対応。旧方式にはpushCrewが無い)
        if (conn.pushCrew) {
          for (const m of state.members || []) {
            const json = JSON.stringify(m);
            if (crewCache.current[m.id] !== json) {
              await conn.pushCrew(m);
              crewCache.current[m.id] = json;
            }
          }
        }
      } catch {
        dispatch({ type: 'SET_CLOUD_STATUS', status: 'error' });
      }
    }, 800);
    return () => clearTimeout(t);
  // ロールが確定した・つながった時点でも送る(それまでの変更が、次の入力まで送られずに残らないように)
  }, [state.games, state.players, state.members, state.settings.officialRole, state.cloudStatus]);

  return null;
}
