// ============================================================
// AI-BASE公式クラウド(Supabase)
//  - 認証: メール+パスワード(確認メール不要設定を推奨) / マジックリンク(任意)
//  - チーム管理: teams + team_members(権限: owner/scorer/viewer) + invites(招待トークン)
//  - 同期: team_games|team_players|team_crew を初回全取得+Realtime購読、push=upsert
// アクセス制御はサーバ側のRLS(supabase/schema.sql)が強制する。
// Supabaseを選んだ理由: 無料プランはカード登録不要で、上限到達時は停止するだけ
// (従量課金が構造的に発生しない)。旧方式(自前Firebase / lib/cloud.js)とは独立して併存。
// ============================================================
import { webBaseUrl } from './webOrigin.js';
import { createClient } from '@supabase/supabase-js';
import { getOfficialConfig, officialAvailable } from './officialConfig.js';
import { uid as newId } from './model.js';
import { translate, DEFAULT_LANG } from './i18n.js';
import { storedLang, detectLang } from './langStore.js';
import { newScorerLogin, forgetScorerLogin } from './joinKey.js';

// ここが throw する文は、そのまま画面に出る(招待リンクを開いた直後の参加画面を含む)。
// 参加は全員が通る導線なので、失敗したときだけ日本語に戻ってはいけない。
// React の外なので、言語は端末に保存されたもの(main.jsx が起動時に必ず書く)から引く。
const tc = (key, params) => translate(storedLang() || detectLang() || DEFAULT_LANG, key, params);

export { officialAvailable };

// 公式クラウドに接続中、書き込み(スコア入力・オーダー編集・同期push)を許可してよいか。
// フェイルセーフ: owner/scorer と「確定」している場合のみ許可。ロール取得前(null)や
// 観戦(viewer)は不可。これにより観戦URLで参加した直後(ロール未取得の一瞬)や、
// ロール取得に失敗したときでも、閲覧専用として安全側に倒れる。
// 非接続(officialTeamId無し=ローカル運用)は常に書き込み可。
export function canWriteCloud(settings) {
  if (!settings || !settings.officialTeamId) return true;
  return settings.officialRole === 'owner' || settings.officialRole === 'scorer';
}

let client = null;

function ensureClient() {
  if (client) return client;
  const cfg = getOfficialConfig();
  if (!cfg?.url || !cfg?.anonKey) return null;
  client = createClient(cfg.url, cfg.anonKey);
  return client;
}

// この端末のログインに触らない、別の接続。記録係のログインを作る・確かめるときに使う。
// いつもの接続で行うと、管理者(や、別のチームの人)のログインが、そのアカウントに切り替わってしまう
function sideClient() {
  const cfg = getOfficialConfig();
  if (!cfg?.url || !cfg?.anonKey) throw new Error(tc('cloud.notConfigured'));
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'aibss-side' },
  });
}

// Supabaseのuserをアプリ内の共通形( uid / email / displayName )へ
function toUser(u) {
  if (!u) return null;
  return { uid: u.id, email: u.email || '', displayName: u.user_metadata?.name || u.email || tc('cloud.userFallback') };
}

// fetch自体が失敗(サーバー未到達)かどうか。WebKitは"Load failed"、Chromeは"Failed to fetch"を投げる。
// supabase-jsはネットワーク失敗を AuthRetryableFetchError(status:0) として返すことが多い。
function isNetworkError(error) {
  const m = error?.message || String(error || '');
  return (
    error?.name === 'AuthRetryableFetchError'
    || error?.status === 0
    || /load failed|failed to fetch|networkerror|network request failed|fetch failed|typeerror/i.test(m)
  );
}

// Supabaseが返す英語の生メッセージを、読み手の言語の文に置き換える。
// 当てはまらないものは生のまま返す(訳せないものを訳したふりはしない)。
function authError(error) {
  const m = error?.message || String(error);
  // 通信不達は認証エラーより先に判定(生の"Load failed"を出さない)
  if (isNetworkError(error)) return tc('cloud.netFail');
  if (/Invalid login credentials/i.test(m)) return tc('cloud.badCredentials');
  if (/Password should be at least/i.test(m)) return tc('cloud.pwTooShort');
  if (/rate limit/i.test(m)) return tc('cloud.rateLimit');
  if (/already registered/i.test(m)) return tc('cloud.alreadyRegistered');
  return m;
}

// ---------------- 休止防止(keep-alive) ----------------
// GitHub Actionsの定期ping(.github/workflows/supabase-keepalive.yml)の二重化。
// アプリが開かれるたびに軽量クエリを1本投げ「API活動」を作る。GitHub側が万一
// 止まっても、誰かがアプリを開いていれば7日休止条件は成立しない。
// localStorageで20時間に1回までに間引き、通常利用の負荷はほぼゼロ。
export async function keepAlivePing() {
  const sb = ensureClient();
  if (!sb) return;
  try {
    const KEY = 'bbscorer.lastKeepAlive';
    const last = Number(localStorage.getItem(KEY) || 0);
    if (Date.now() - last < 20 * 3600 * 1000) return; // 20時間に1回まで
    localStorage.setItem(KEY, String(Date.now()));
    await sb.from('teams').select('id').limit(1); // RLSで空でも「活動」としてカウント
  } catch {
    /* 失敗しても致命的でないため無視 */
  }
}

// テスト用の差し込み口(認証とチームのメンバー): window.__AIBSS_TEST_AUTH__ があれば、本物の代わりにそれを使う。
// 管理者の画面(チームの立ち上げ・案内づくり)を、本物のクラウド無しで確かめるため
const testAuth = () => (typeof window !== 'undefined' ? window.__AIBSS_TEST_AUTH__ : null);

// ---------------- 認証 ----------------
export function watchAuth(cb) {
  const ta = testAuth();
  if (ta) { setTimeout(() => cb(ta.user), 0); return () => {}; }
  const sb = ensureClient();
  if (!sb) return () => {};
  const { data: { subscription } } = sb.auth.onAuthStateChange((_event, session) => {
    cb(toUser(session?.user || null));
  });
  return () => subscription.unsubscribe();
}

export function currentUserAsync() {
  if (testAuth()) return Promise.resolve(testAuth().user);
  const sb = ensureClient();
  if (!sb) return Promise.resolve(null);
  return sb.auth.getSession().then(({ data }) => toUser(data?.session?.user || null));
}

// ログイン。未登録なら自動で新規登録も試す(確認メール設定がONの場合はメール確認を促す)
// ログインだけをする。アカウントは作らない。
// 以前は、ログインに失敗すると黙って新規登録を試していたので、メールアドレスを打ち間違えると
// 知らないうちに別のアカウントが作られていた。登録は signUpWithPassword で、本人が選んだときだけ
export async function loginWithPassword(email, password) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (!error) return;
  if (/Invalid login credentials/i.test(error.message)) throw new Error(tc('cloud.wrongLogin'));
  if (/not confirmed/i.test(error.message)) throw new Error(tc('cloud.confirmSent'));
  throw new Error(authError(error));
}

// 新しくアカウントを作る(本人が「新規登録」を選んだときだけ)。すでにあるアカウントは上書きしない
export async function signUpWithPassword(email, password) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) {
    if (/already registered|already exists/i.test(error.message)) throw new Error(tc('cloud.alreadyRegistered'));
    throw new Error(authError(error));
  }
  if (data.session) return;
  // 確認メール設定がONでも、DB側でauto-confirm(トリガ)している場合は即ログインできる
  const { error: e2 } = await sb.auth.signInWithPassword({ email, password });
  if (!e2) return;
  if (/not confirmed/i.test(e2.message)) throw new Error(tc('cloud.confirmSent'));
  // 既存のアカウントのメールアドレスだった(重複を隠す設定のときは、エラーにならずここに来る)
  throw new Error(tc('cloud.alreadyRegistered'));
}

// マジックリンク(パスワード不要)。Supabase既定のメール送信は頻度制限があるため補助扱い
export async function sendLoginLink(email) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: webBaseUrl() },
  });
  if (error) throw new Error(authError(error));
}

export async function logout() {
  const sb = ensureClient();
  // この端末だけログアウトする。何も書かないと、そのアカウントを使っている端末が全部ログアウトされる
  // (記録係のログインは何人もで使うので、1人が押すと、試合中の人まで外れてしまう)
  if (sb) await sb.auth.signOut({ scope: 'local' });
  forgetScorerLogin(); // 管理者がログアウトした端末に、記録係のログインを残さない
}

// アカウントを完全に削除する。App Store 5.1.1(v)・Google Playのデータ削除要件で、
// アカウントを作れるアプリはアプリ内から削除できることが必須。
//
// 消えるのはクラウド側だけ: 自分がownerのチーム(その試合・選手・参加メンバーごと)、
// 他チームへの自分の参加、ログイン情報。端末のローカルデータ(localStorage)には
// 手を付けないので、削除後もオフラインのスコアラーとしてそのまま使い続けられる。
// 実際の削除はサーバのRPC(delete_my_account)が行う。クライアントのキーでは
// auth.usersを触れないため。
export async function deleteMyAccount() {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { error } = await sb.rpc('delete_my_account');
  if (error) throw new Error(authError(error));
  // 消えたユーザーのトークンを持ったままだと以降のリクエストが401で滑る。
  // サインアウト自体の失敗は握りつぶす(削除はもう済んでいる)
  try {
    await sb.auth.signOut();
  } catch {
    /* ignore */
  }
}

// ---------------- チーム管理 ----------------
async function requireUser() {
  const u = await currentUserAsync();
  if (!u) throw new Error(tc('cloud.needLogin'));
  return u;
}

export async function createCloudTeam({ name, edition }) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const u = await requireUser();
  const teamId = newId();
  const { error: e1 } = await sb.from('teams').insert({
    id: teamId, name, edition, owner_uid: u.uid, plan: 'free', created_at: Date.now(),
  });
  if (e1) throw new Error(e1.message);
  const { error: e2 } = await sb.from('team_members').insert({
    team_id: teamId, uid: u.uid, role: 'owner', name: u.displayName, email: u.email, joined_at: Date.now(),
  });
  if (e2) throw new Error(e2.message);
  return teamId;
}

// 管理者が直したチーム名と種別を、クラウドへ届ける(teams_update は管理者だけに許されている)。
// 観戦ページと案内の文に出るのは、クラウドにあるチーム名
export async function updateCloudTeam(teamId, { name, edition }) {
  if (testAuth()) return;
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { data, error } = await sb.from('teams').update({ name, edition }).eq('id', teamId).select('id');
  if (error) throw new Error(authError(error));
  if (!data?.length) throw new Error(tc('cloud.notAdmin')); // 権限が無いときは、エラーにならず0行になる
}

// 招待トークンを発行(URLに埋め込む。トークンを知っていること自体が参加権)
export async function createInvite(teamId, role = 'scorer') {
  if (testAuth()) return testAuth().invite(teamId, role);
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const u = await requireUser();
  const token = newId() + newId();
  const { error } = await sb.from('invites').insert({
    token, team_id: teamId, role,
    created_by: u.uid, created_at: Date.now(),
    expires_at: Date.now() + 14 * 86400000, // 14日で失効
  });
  if (error) throw new Error(error.message);
  return token;
}

export function inviteUrl(token, lang) {
  const url = new URL(webBaseUrl());
  url.searchParams.set('ct', token);
  // 招待した人の言語で開かせる。招かれた側はまだ設定を持っていないので、
  // これが無いと参加の画面が全員日本語になる
  if (lang) url.searchParams.set('lang', lang);
  return url.toString();
}

// 招待の合言葉で、チームに入る(すでに入っていれば、そのまま)
async function acceptInvite(sb, u, token) {
  const { data, error } = await sb.rpc('get_invite', { tok: token });
  if (error) throw new Error(authError(error));
  const inv = data?.[0];
  if (!inv) throw new Error(tc('cloud.inviteNotFound'));
  if (inv.expires_at < Date.now()) throw new Error(tc('cloud.inviteExpired'));
  const { error: e2 } = await sb.from('team_members').insert({
    team_id: inv.team_id, uid: u.uid, role: inv.role,
    name: u.displayName, email: u.email, invite: token, joined_at: Date.now(),
  });
  // 既に参加済み(重複キー)はエラーにしない
  if (e2 && !/duplicate key/i.test(e2.message)) throw new Error(authError(e2));
  return { teamId: inv.team_id, role: inv.role, name: inv.team_name, edition: inv.team_edition };
}

export async function joinByInvite(token) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  return acceptInvite(sb, await requireUser(), token);
}

// そのアカウントが、このチームに入っているか。つながらなかったときは「入っていない」にせず、失敗にする
// (電波が悪いだけの人に「この案内は使えません」と言わないため)
async function membership(sb, uid, teamId) {
  const { data, error } = await sb.from('team_members').select('role, teams(name, edition)').eq('team_id', teamId).eq('uid', uid);
  if (error) throw new Error(authError(error));
  const r = data?.[0];
  return r ? { teamId, role: r.role, name: r.teams?.name || '', edition: r.teams?.edition || null } : null;
}

// いまログインしている人と、このチームでの役割。{ email, member } 。ログインしていなければ null
export async function meInTeam(teamId) {
  const u = await currentUserAsync();
  if (!u) return null;
  const sb = ensureClient();
  return { email: u.email, member: testAuth() ? null : await membership(sb, u.uid, teamId) };
}

// 参加リンク(joinKey.js)で入る。もう入っているアカウントなら、ログインを切り替えずにそのまま使う
export async function joinWithKey({ teamId, email, password }) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const now = await meInTeam(teamId);
  if (now?.member) return now.member;
  // 先に別の接続で確かめる。止められた案内を押しただけで、いまのログインが切れないように
  const side = sideClient();
  const { data, error } = await side.auth.signInWithPassword({ email, password });
  if (error) throw new Error(/Invalid login credentials/i.test(error.message) ? tc('cloud.keyStopped') : authError(error));
  const team = await membership(side, data.user.id, teamId);
  if (!team) throw new Error(tc('cloud.keyStopped'));
  const { error: e2 } = await sb.auth.signInWithPassword({ email, password });
  if (e2) throw new Error(authError(e2));
  return team;
}

// 記録係みんなで使うログインを作って、チームに入れておく(管理者がボタンを押したときだけ)。
// メールアドレスもパスワードもアプリが決めるので、管理者は考えなくてよく、記録係は打たなくてよい。
// own を渡すと、管理者が決めたメールアドレスとパスワードを使う(create: true なら新しく作る)
export async function makeScorerLogin(teamId, own = null) {
  if (testAuth()?.scorerLogin) return testAuth().scorerLogin(teamId, own);
  // 管理者のログインを配ると、記録係がチームを消すこともできてしまう
  if (own && own.email.toLowerCase() === (await requireUser()).email.toLowerCase()) throw new Error(tc('cloud.notOwnLogin'));
  const invite = await createInvite(teamId, 'scorer'); // 作れるのは管理者だけ(サーバーが確かめる)
  const login = own ? { email: own.email, password: own.password } : newScorerLogin();
  const side = sideClient();
  let user = null;
  if (!own || own.create) {
    const { data, error } = await side.auth.signUp(login);
    if (error) throw new Error(authError(error));
    user = data.session ? data.user : null;
  }
  if (!user) {
    const { data, error } = await side.auth.signInWithPassword(login);
    if (error) throw new Error(/Invalid login credentials/i.test(error.message) ? tc('cloud.badCredentials') : authError(error));
    user = data.user;
  }
  await acceptInvite(side, { ...toUser(user), displayName: tc('cloud.sharedScorer') }, invite);
  return { ...login, uid: user.id };
}

export async function listMyTeams() {
  if (testAuth()) return testAuth().teams;
  const sb = ensureClient();
  if (!sb) return [];
  const u = await currentUserAsync();
  if (!u) return [];
  const { data, error } = await sb
    .from('team_members')
    .select('team_id, role, teams(name, edition)')
    .eq('uid', u.uid);
  if (error) return [];
  return (data || []).map((r) => ({ teamId: r.team_id, role: r.role, teamName: r.teams?.name || tc('cloud.teamFallback'), edition: r.teams?.edition || null }));
}

export async function listMembers(teamId) {
  if (testAuth()) return testAuth().members;
  const sb = ensureClient();
  if (!sb) return [];
  const { data, error } = await sb.from('team_members').select('*').eq('team_id', teamId).order('joined_at');
  if (error) return [];
  return data || [];
}

// チームの所有者を別のアカウントへ移す。
//
// これが無いと、チームを作ったアカウントが永久にそのチームを握り続ける。
// delete_my_account() は「自分が owner_uid のチーム」を消すので、作った人が
// 退会した時点で、参加している全員のチームが消える。代替わりのある組織では
// これが効いてくる(作った人が抜けられない)。
//
// RLS 側は前から teams の更新を owner に許しているので、足りないのは入口だけだった。
// 先に相手を owner ロールにしてから owner_uid を移す。途中で失敗しても
// 「owner が2人」で止まり、誰も触れない状態にはならない。
export async function transferOwnership(teamId, uid) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  await requireUser();
  const { error: e1 } = await sb.from('team_members').update({ role: 'owner' }).eq('team_id', teamId).eq('uid', uid);
  if (e1) throw new Error(e1.message);
  const { error: e2 } = await sb.from('teams').update({ owner_uid: uid }).eq('id', teamId);
  if (e2) throw new Error(e2.message);
}

// いま teams.owner_uid が誰か。「退会するとチームが消えるアカウント」はこれ1つだけで、
// メンバー一覧の owner ロールとは別物。画面で区別できるように読めるようにする
export async function teamOwnerUid(teamId) {
  if (testAuth()) return testAuth().user?.uid || null;
  const sb = ensureClient();
  if (!sb) return null;
  const { data, error } = await sb.from('teams').select('owner_uid').eq('id', teamId).maybeSingle();
  if (error) return null;
  return data?.owner_uid || null;
}

export async function setMemberRole(teamId, uid, role) {
  const sb = ensureClient();
  const { error } = await sb.from('team_members').update({ role }).eq('team_id', teamId).eq('uid', uid);
  if (error) throw new Error(error.message);
}

export async function removeMember(teamId, uid) {
  const sb = ensureClient();
  const { error } = await sb.from('team_members').delete().eq('team_id', teamId).eq('uid', uid);
  if (error) throw new Error(error.message);
}

// チームをクラウドから完全に削除(owner専用)。関連する試合/選手/メンバー/招待は
// FKのON DELETE CASCADEで一緒に削除される。teamsのDELETEはRLSポリシーで許可が必要。
export async function deleteCloudTeam(teamId) {
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { data, error } = await sb.from('teams').delete().eq('id', teamId).select();
  if (error) throw new Error(error.message);
  // RLSのDELETEポリシー未設定だと0行(エラー無し)で消えないため明示的に検知
  if (!data || data.length === 0) {
    throw new Error(tc('cloud.deleteFailed'));
  }
  forgetScorerLogin(teamId);
}

// ---------------- 同期接続(lib/cloud.jsのconnectCloudと同じ呼び出し形) ----------------
// undefinedはjsonbに入らないため除去(JSON往復でスキーマ同一性も担保)
function sanitize(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function connectOfficial({ teamId, onGames, onPlayers, onCrew, onStatus }) {
  const sb = ensureClient();
  if (!sb || !teamId) {
    onStatus?.('error');
    return null;
  }
  onStatus?.('connecting');

  const load = async (table, cb) => {
    const { data, error } = await sb.from(table).select('data').eq('team_id', teamId);
    if (error) throw error;
    cb?.((data || []).map((r) => r.data));
  };
  // 初回の全取得が終わるまで push しない。終わる前に送ると、他端末が消した項目を
  // 「まだ手元にある」という理由だけで復活させてしまう(削除の取り消し合戦になる)。
  const ready = Promise.all([load('team_games', onGames), load('team_players', onPlayers), load('team_crew', onCrew)])
    .then(() => { onStatus?.('on'); return true; })
    .catch(() => { onStatus?.('error'); return false; });

  const onRow = (cb) => (payload) => {
    const row = payload.new;
    if (row?.data) cb?.([row.data]);
  };
  const channel = sb
    .channel(`team-${teamId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_games', filter: `team_id=eq.${teamId}` }, onRow(onGames))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_players', filter: `team_id=eq.${teamId}` }, onRow(onPlayers))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_crew', filter: `team_id=eq.${teamId}` }, onRow(onCrew))
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') onStatus?.('on');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onStatus?.('error');
    });

  const push = (table) => async (obj) => {
    const { error } = await sb.from(table).upsert({
      team_id: teamId, id: obj.id, data: sanitize(obj), updated_at: obj.updatedAt || 0,
    });
    if (error) throw error;
  };
  // 削除は行を消さず「削除済みの印(トゥームストーン)」を残す。
  // 行ごと消すと、その項目をまだ手元に持っている別の端末が次回起動時に
  // 「クラウドに無い＝未送信」と判断して再アップロードし、削除が何度でも復活する。
  // 印を残せば、どの端末も「これは消された」と分かるため復活しない。
  const del = (table) => async (id) => {
    const now = Date.now();
    const { error } = await sb.from(table).upsert({
      team_id: teamId, id, data: { id, deleted: true, deletedAt: now, updatedAt: now }, updated_at: now,
    });
    if (error) throw error;
  };
  return {
    teamId,
    ready,
    pushGame: push('team_games'),
    pushPlayer: push('team_players'),
    pushCrew: push('team_crew'),
    deleteGame: del('team_games'),
    deletePlayer: del('team_players'),
    deleteCrew: del('team_crew'),
    teardown() {
      sb.removeChannel(channel);
    },
  };
}

// ---------------- ライブ観戦リンク(ログイン不要・読み取り専用) ----------------
// supabase/live_share.sql の関数を呼ぶ。トークンを知っている人は、ログインなしで
// そのチームの試合のスコアと打席だけ読める(テーブルは直接読めないまま)。
// テスト用の差し込み口: window.__AIBSS_TEST_LIVE__ があれば、本物の代わりにそれを使う
const testLive = () => (typeof window !== 'undefined' ? window.__AIBSS_TEST_LIVE__ : null);

// SQLを流し込む前は関数が無い。原因が分かる文にして返す
function liveError(error) {
  const m = error?.message || String(error || '');
  if (/could not find the function|live_share|live_view|schema cache/i.test(m)) return new Error(tc('cloud.liveNotReady'));
  if (/not allowed/i.test(m)) return new Error(tc('cloud.liveNotAllowed'));
  return new Error(m);
}

export async function liveShareGet(teamId) {
  const t = testLive();
  if (t) return t.get(teamId);
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { data, error } = await sb.rpc('live_share_get', { p_team: teamId });
  if (error) throw liveError(error);
  return data || null;
}

export async function liveShareCreate(teamId) {
  const t = testLive();
  if (t) return t.create(teamId);
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { data, error } = await sb.rpc('live_share_create', { p_team: teamId });
  if (error) throw liveError(error);
  return data;
}

export async function liveShareRevoke(teamId) {
  const t = testLive();
  if (t) return t.revoke(teamId);
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const { error } = await sb.rpc('live_share_revoke', { p_team: teamId });
  if (error) throw liveError(error);
}

export function liveUrl(token, lang) {
  const url = new URL(webBaseUrl());
  url.searchParams.set('live', token);
  if (lang) url.searchParams.set('lang', lang);
  return url.toString();
}

// 観戦の返事を待つ上限。無いと、弱い電波で返事が消えたとき、端末があきらめるまで(iPhone で1分)止まったままになる。
// 試合1つぶんは約60KB(圧縮して7KB)で、遅い3G(毎秒50KB、最初の返事まで2秒)でも3秒ほどなので、その3倍
export const LIVE_LIMIT_MS = 10000;

// 観戦ページが数秒おきに呼ぶ。ログインは要らない
export async function fetchLive(token, { game = null, last = null, since = 0 } = {}, limit = LIVE_LIMIT_MS) {
  const t = testLive();
  if (t) return t.view(token, { game, last, since });
  const sb = ensureClient();
  if (!sb) throw new Error(tc('cloud.notConfigured'));
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), limit);
  try {
    const { data, error } = await sb.rpc('live_view', { p_token: token, p_game: game, p_last: last, p_since: since }).abortSignal(stop.signal);
    if (error) throw liveError(error);
    return data;
  } finally { clearTimeout(timer); }
}

// ---------------- 観戦中の人数と応援スタンプ(supabase/live_cheer.sql) ----------------
// SQLをまだ流していないチームでは関数が無い。そのときは null を返し、画面は何も出さない
// (人数やスタンプが無くても、観戦そのものは今までどおり動く)
const cheerMissing = (error) => /could not find the function|schema cache|live_presence|live_cheer|team_live_stats|team_cheer_totals/i.test(error?.message || '');

// 👏😱 は無料で何度でも。🔥⚾🏆 は応援コイン(1試合50枚)を使って、そのプレーの選手に贈る。
// お金は動かない(アプリの中だけの点数)。supabase/live_cheer.sql の live_stamp_cost と同じ値
export { CHEER_STAMPS, CHEER_EMOJI, CHEER_COST, CHEER_WALLET } from './cheerSummary.js';

// 観戦ページが数秒おきに呼ぶ。「見ています」を知らせ、人数とスタンプを受け取る
export async function livePresence(token, viewer, game, since = 0) {
  const t = testLive();
  if (t) return t.presence ? t.presence(token, viewer, game, since) : null;
  const sb = ensureClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc('live_presence', { p_token: token, p_viewer: viewer, p_game: game, p_since: since });
  if (error) { if (cheerMissing(error)) return null; throw error; }
  return data;
}

// 応援スタンプを送る。そのとき最新の打席(logId)に付く
export async function liveCheer(token, viewer, game, logId, stamp, playerId = null) {
  const t = testLive();
  if (t) return t.cheer ? t.cheer(token, viewer, game, logId, stamp, playerId) : null;
  const sb = ensureClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc('live_cheer', { p_token: token, p_viewer: viewer, p_game: game, p_log: logId, p_stamp: stamp, p_player: playerId });
  if (error) { if (cheerMissing(error)) return null; throw error; }
  return data;
}

// 記録係の画面用。チームのメンバーだけが読める
export async function teamLiveStats(teamId, game, since = 0) {
  const t = testLive();
  if (t) return t.stats ? t.stats(teamId, game, since) : null;
  const sb = ensureClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc('team_live_stats', { p_team: teamId, p_game: game, p_since: since });
  if (error) { if (cheerMissing(error)) return null; throw error; }
  return data;
}

// 選手ごとの通算の応援コイン { playerId: coins }(推定年俸のボーナス)。チームのメンバーだけ
export async function teamCheerTotals(teamId) {
  const t = testLive();
  if (t) return t.totals ? t.totals(teamId) : null;
  const sb = ensureClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc('team_cheer_totals', { p_team: teamId });
  if (error) { if (cheerMissing(error)) return null; throw error; }
  return data || {};
}
