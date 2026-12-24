// クラウドのチームを、この端末で開く。
//
// クラウドのチームは「この端末のチーム(プロフィール)」と1対1で対応させる。1つのプロフィールに
// 複数のクラウドのチームを付け替えると、選手と試合が混ざり、混ざったまま各チームへ書き戻してしまう。
//   1) そのチームが、もうこの端末にあれば、それを開く
//   2) いま開いているチームが空なら、それをこのチームにする
//      (前は、参加すると空の「マイチーム」が横に残り、そちらで試合を付けてしまう事故があった)
//   3) それ以外は、このチーム専用に1つ作って切り替える
import { persist } from './store.jsx';
import { getActiveProfileId, findProfileByOfficialTeamId, updateProfileMeta, addProfile, switchActiveProfile } from '../lib/profiles.js';

const demo = (id) => String(id).startsWith('demo-');

// 何も記録していない、どこともつないでいないチームか(デモだけを見ていた端末も「空」)。
// 試合を読み終えていない(gamesHydrated でない)うちは、空と決めつけない
export const isBlankTeam = (state) => state.gamesHydrated && !state.settings.officialTeamId && !state.settings.cloudEnabled
  && !(state.players || []).some((p) => !demo(p.id))
  && !Object.keys(state.games || {}).some((id) => !demo(id));

export function openCloudTeam(state, dispatch, { teamId, name, edition, role }) {
  const active = getActiveProfileId();
  const had = findProfileByOfficialTeamId(teamId);
  if (had?.id === active) {
    dispatch({ type: 'UPDATE_SETTINGS', patch: { officialRole: role || state.settings.officialRole } });
    return;
  }
  if (!had && isBlankTeam(state)) {
    // デモと、参加する前にした練習を片づける(残すと、チームの画面に、借りた選手や練習の試合が出てしまう)
    if (state.demoLoaded || Object.keys(state.games).some(demo) || state.players.some((p) => demo(p.id))) dispatch({ type: 'CLEAR_DEMO' });
    // 役割も一緒に入れる(クラウドに聞き終わるまで「見るだけ」になるのを避ける)
    dispatch({ type: 'UPDATE_SETTINGS', patch: { officialTeamId: teamId, officialRole: role || null, teamEdited: false, teamName: name || state.settings.teamName, edition: edition || state.settings.edition } });
    return;
  }
  persist(state); // 切り替える前に、いまのチームを保存する
  if (had) updateProfileMeta(had.id, { officialRole: role || had.officialRole || null });
  const id = had?.id || addProfile(name, edition || state.settings.edition, { officialTeamId: teamId, officialRole: role || null }).id;
  switchActiveProfile(id);
  window.location.reload();
}
