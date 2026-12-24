// 公式クラウド(Supabase)のまね。本物につながずに、登録・招待・参加・同期・観戦を最初から最後まで通すため。
// アプリは window.localStorage の 'bbscorer.officialConfig' で接続先を差し替えられるので、ここへ向けると、
// supabase-js も含めて本番と同じ通り道を動く。だれが読めて書けるかは supabase/schema.sql の決まりに合わせてある。
import http from 'node:http';
import crypto from 'node:crypto';

const now = () => Date.now();
const id = () => crypto.randomUUID();
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS,HEAD',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type,prefer,x-client-info,accept-profile,content-profile,x-supabase-api-version,range,x-retry-count',
  'Access-Control-Expose-Headers': 'content-range,x-supabase-api-version',
};

export async function startCloud(port) {
  const db = { users: [], teams: [], team_members: [], invites: [], team_games: [], team_players: [], team_crew: [], live_shares: [], live_viewers: [], live_cheers: [] };
  const tokens = new Map(); // アクセストークン → uid
  const sessions = []; // ログインしている端末 { uid, access, refresh }。ログアウトすると消える
  const sockets = new Set();
  const log = []; // 呼ばれた順の記録(テストから見る)
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const session = (u) => {
    const exp = Math.floor(now() / 1000) + 3600;
    const t = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', exp, jti: id() })}.${b64({ x: 1 })}`;
    tokens.set(t, u.id);
    const refresh = `r-${u.id}-${id()}`;
    sessions.push({ uid: u.id, access: t, refresh });
    return { access_token: t, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: refresh, user: publicUser(u) };
  };
  const publicUser = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: new Date().toISOString(), app_metadata: { provider: 'email' }, user_metadata: {}, identities: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  const roleOf = (team, uid) => db.team_members.find((m) => m.team_id === team && m.uid === uid)?.role || null;
  const writer = (team, uid) => ['owner', 'scorer'].includes(roleOf(team, uid));

  // 読めるか・足せるか・直せるか・消せるか(schema.sql のポリシーと同じ)
  const can = {
    teams: { read: (r, u) => !!roleOf(r.id, u), add: (r, u) => r.owner_uid === u, edit: (r, u) => roleOf(r.id, u) === 'owner', del: (r, u) => roleOf(r.id, u) === 'owner' },
    team_members: {
      read: (r, u) => !!roleOf(r.team_id, u),
      add: (r, u) => r.uid === u && ((r.role === 'owner' && db.teams.some((t) => t.id === r.team_id && t.owner_uid === u))
        || db.invites.some((i) => i.token === r.invite && i.team_id === r.team_id && i.role === r.role && i.expires_at > now())),
      edit: (r, u) => roleOf(r.team_id, u) === 'owner', del: (r, u) => roleOf(r.team_id, u) === 'owner' || r.uid === u,
    },
    invites: { read: (r, u) => roleOf(r.team_id, u) === 'owner', add: (r, u) => roleOf(r.team_id, u) === 'owner' && r.created_by === u, edit: () => false, del: (r, u) => roleOf(r.team_id, u) === 'owner' },
  };
  for (const t of ['team_games', 'team_players', 'team_crew']) can[t] = { read: (r, u) => !!roleOf(r.team_id, u), add: (r, u) => writer(r.team_id, u), edit: (r, u) => writer(r.team_id, u), del: (r, u) => writer(r.team_id, u) };
  const KEYS = { teams: ['id'], team_members: ['team_id', 'uid'], invites: ['token'], team_games: ['team_id', 'id'], team_players: ['team_id', 'id'], team_crew: ['team_id', 'id'] };

  const liveGames = (team) => db.team_games.filter((g) => g.team_id === team && !g.data?.deleted && !g.id.startsWith('demo-')).sort((a, b) => b.updated_at - a.updated_at);
  const cheerSummary = (team, token, game, since, viewer) => {
    const c = db.live_cheers.filter((x) => x.team_id === team && x.game_id === game);
    const group = (key, make) => [...c.reduce((m, x) => { const k = key(x); if (k != null) m.set(k, [...(m.get(k) || []), x]); return m; }, new Map())].map(([, l]) => make(l));
    return {
      viewers: db.live_viewers.filter((v) => v.token === token && v.seen > now() - 20000).length,
      cheers: group((x) => `${x.log_id}|${x.stamp}`, (l) => ({ log: l[0].log_id, stamp: l[0].stamp, n: l.length })),
      players: group((x) => x.player_id, (l) => ({ player: l[0].player_id, coins: l.reduce((s, x) => s + x.coins, 0), n: l.length })),
      recent: c.filter((x) => x.at > (since || 0)).map((x) => ({ stamp: x.stamp, at: x.at, viewer: x.viewer, player: x.player_id })),
      total: c.length, wallet: viewer ? 50 - c.filter((x) => x.viewer === viewer).reduce((s, x) => s + x.coins, 0) : null, now: now(),
    };
  };
  const err = (status, message) => Object.assign(new Error(message), { status });
  const rpc = {
    get_invite: ({ tok }) => db.invites.filter((i) => i.token === tok).map((i) => { const t = db.teams.find((x) => x.id === i.team_id); return { team_id: i.team_id, role: i.role, expires_at: i.expires_at, team_name: t.name, team_edition: t.edition }; }),
    live_share_get: ({ p_team }, u) => (roleOf(p_team, u) ? db.live_shares.find((s) => s.team_id === p_team)?.token || null : null),
    live_share_create: ({ p_team }, u) => {
      if (!writer(p_team, u)) throw err(400, 'not allowed');
      const had = db.live_shares.find((s) => s.team_id === p_team); if (had) return had.token;
      const token = `${id()}${id()}`.replaceAll('-', ''); db.live_shares.push({ token, team_id: p_team, created_by: u, created_at: now() }); return token;
    },
    live_share_revoke: ({ p_team }, u) => { if (!writer(p_team, u)) throw err(400, 'not allowed'); db.live_shares = db.live_shares.filter((s) => s.team_id !== p_team); return null; },
    live_view: ({ p_token, p_game, p_last, p_since }) => {
      const s = db.live_shares.find((x) => x.token === p_token); if (!s) return { error: 'not_found' };
      const t = db.teams.find((x) => x.id === s.team_id); const list = liveGames(s.team_id);
      const g = p_game ? list.find((x) => x.id === p_game) : list.find((x) => x.data.status === 'ongoing') || list[0];
      const send = !!g && (g.id !== p_last || g.updated_at > (p_since || 0));
      return {
        teamName: t.name, edition: t.edition,
        list: list.slice(0, 20).map((x) => ({ id: x.id, date: x.data.date, opponent: x.data.opponent, status: x.data.status, myScore: x.data.myScore, oppScore: x.data.oppScore, isHome: x.data.isHome, inning: x.data.inning, isTop: x.data.isTop, updatedAt: x.updated_at })),
        gameId: g?.id || null, updatedAt: g?.updated_at || null, game: send ? g.data : null,
        players: send ? db.team_players.filter((p) => p.team_id === s.team_id && !p.data?.deleted).map((p) => ({ id: p.id, name: p.data.name, number: p.data.number })) : null,
      };
    },
    live_presence: ({ p_token, p_viewer, p_game, p_since }) => {
      const s = db.live_shares.find((x) => x.token === p_token); if (!s) return { error: 'not_found' };
      if (p_viewer) { db.live_viewers = db.live_viewers.filter((v) => !(v.token === p_token && v.viewer === p_viewer)); db.live_viewers.push({ token: p_token, viewer: p_viewer, game_id: p_game, seen: now() }); }
      return cheerSummary(s.team_id, p_token, p_game, p_since, p_viewer);
    },
    live_cheer: ({ p_token, p_viewer, p_game, p_log, p_stamp, p_player }) => {
      const s = db.live_shares.find((x) => x.token === p_token); if (!s) return { error: 'not_found' };
      const cost = { clap: 0, wow: 0, fire: 1, ball: 3, mvp: 10 }[p_stamp]; if (cost == null) return { error: 'bad_stamp' };
      db.live_cheers.push({ team_id: s.team_id, game_id: p_game, log_id: p_log, stamp: p_stamp, viewer: p_viewer, at: now(), player_id: p_player, coins: cost });
      return { ok: true, wallet: cheerSummary(s.team_id, p_token, p_game, 0, p_viewer).wallet };
    },
    team_live_stats: ({ p_team, p_game, p_since }, u) => { if (!roleOf(p_team, u)) throw err(400, 'not allowed'); return cheerSummary(p_team, db.live_shares.find((s) => s.team_id === p_team)?.token, p_game, p_since, null); },
    team_cheer_totals: ({ p_team }, u) => { if (!roleOf(p_team, u)) throw err(400, 'not allowed'); const o = {}; for (const c of db.live_cheers) if (c.team_id === p_team && c.player_id) o[c.player_id] = (o[c.player_id] || 0) + c.coins; return o; },
    delete_my_account: (_a, u) => { if (!u) throw err(400, 'not authenticated'); const mine = db.teams.filter((t) => t.owner_uid === u).map((t) => t.id); for (const k of Object.keys(KEYS)) db[k] = db[k].filter((r) => !mine.includes(k === 'teams' ? r.id : r.team_id)); db.team_members = db.team_members.filter((m) => m.uid !== u); db.users = db.users.filter((x) => x.id !== u); return null; },
  };

  const auth = {
    signup: ({ email, password }) => {
      if (db.users.some((u) => u.email === email.toLowerCase())) throw Object.assign(err(422, 'User already registered'), { code: 'user_already_exists' });
      if (password.length < 6) throw Object.assign(err(422, 'Password should be at least 6 characters'), { code: 'weak_password' });
      const u = { id: id(), email: email.toLowerCase(), password }; db.users.push(u); return session(u);
    },
    token: ({ email, password, refresh_token }) => {
      if (refresh_token) {
        const i = sessions.findIndex((s) => s.refresh === refresh_token);
        if (i < 0) throw Object.assign(err(400, 'Invalid Refresh Token: Refresh Token Not Found'), { code: 'refresh_token_not_found' });
        return session(db.users.find((x) => x.id === sessions.splice(i, 1)[0].uid));
      }
      const u = db.users.find((x) => x.email === String(email).toLowerCase() && x.password === password);
      if (!u) throw Object.assign(err(400, 'Invalid login credentials'), { code: 'invalid_credentials' });
      return session(u);
    },
  };

  const body = async (req) => { const l = []; for await (const c of req) l.push(c); const s = Buffer.concat(l).toString(); return s ? JSON.parse(s) : {}; };
  const server = http.createServer(async (req, res) => {
    const out = (status, o) => { res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
    try {
      const url = new URL(req.url, `http://localhost:${port}`);
      const uid = tokens.get((req.headers.authorization || '').replace(/^Bearer /, '')) || null;
      const [, area, , ...rest] = url.pathname.split('/');
      const name = rest.join('/');
      if (api.down) { req.socket.destroy(); return; }
      log.push(`${req.method} ${area}/${name}${url.search}`);
      if (area === 'auth') {
        if (name === 'user') { const u = db.users.find((x) => x.id === uid); out(u ? 200 : 401, u ? publicUser(u) : { message: 'no user' }); return; }
        if (name === 'logout') { // 本物と同じく、scope を書かなければ、そのアカウントの全部の端末がログアウトされる
          const here = (req.headers.authorization || '').replace(/^Bearer /, '');
          const scope = url.searchParams.get('scope') || 'global';
          for (let i = sessions.length - 1; i >= 0; i--) {
            const s = sessions[i];
            if (s.uid === uid && (scope === 'global' || (s.access === here) === (scope === 'local'))) sessions.splice(i, 1);
          }
          out(204); return;
        }
        if (!auth[name]) { out(404, { message: name }); return; }
        out(200, auth[name](await body(req))); return;
      }
      if (name.startsWith('rpc/')) { const f = rpc[name.slice(4)]; if (!f) { out(404, { code: 'PGRST202', message: `Could not find the function ${name}` }); return; } out(200, f(await body(req), uid)); return; }
      if (!KEYS[name]) { out(404, { message: `no table ${name}` }); return; }
      const filters = [...url.searchParams].filter(([, v]) => v.startsWith('eq.')).map(([k, v]) => [k, v.slice(3)]);
      const hit = (r) => filters.every(([k, v]) => String(r[k]) === v);
      if (req.method === 'GET') {
        let rows = db[name].filter((r) => hit(r) && can[name].read(r, uid));
        const order = url.searchParams.get('order'); if (order) { const k = order.split('.')[0]; rows = [...rows].sort((a, b) => (a[k] > b[k] ? 1 : -1)); }
        if (/teams\(/.test(url.searchParams.get('select') || '')) rows = rows.map((r) => ({ ...r, teams: db.teams.find((t) => t.id === r.team_id) || null }));
        out(200, rows); return;
      }
      if (req.method === 'POST') {
        const list = [].concat(await body(req)); const merge = /merge-duplicates/.test(req.headers.prefer || '');
        for (const r of list) {
          const old = db[name].findIndex((x) => KEYS[name].every((k) => x[k] === r[k]));
          if (old >= 0 && !merge) throw Object.assign(err(409, 'duplicate key value violates unique constraint'), { code: '23505' });
          if (!can[name][old >= 0 ? 'edit' : 'add'](r, uid)) throw Object.assign(err(403, `new row violates row-level security policy for table "${name}"`), { code: '42501' });
          if (old >= 0) db[name][old] = { ...db[name][old], ...r }; else db[name].push(r);
          tell(name, r);
        }
        out(201); return;
      }
      if (req.method === 'PATCH') { const patch = await body(req); const rows = db[name].filter((r) => hit(r) && can[name].edit(r, uid)); rows.forEach((r) => Object.assign(r, patch)); out(/return=representation/.test(req.headers.prefer || '') ? 200 : 204, /return=representation/.test(req.headers.prefer || '') ? rows : undefined); return; }
      if (req.method === 'DELETE') {
        const gone = db[name].filter((r) => hit(r) && can[name].del(r, uid)); db[name] = db[name].filter((r) => !gone.includes(r));
        if (name === 'teams') for (const t of gone) for (const k of [...Object.keys(KEYS), 'live_shares']) if (k !== 'teams') db[k] = db[k].filter((r) => r.team_id !== t.id);
        out(200, gone); return;
      }
      out(405, { message: 'method' });
    } catch (e) { out(e.status || 500, { code: e.code || String(e.status || 500), error_code: e.code, message: e.message, msg: e.message }); }
  });

  // ---- 変更の配信(realtime)。使っている分だけの、いちばん小さい WebSocket ----
  const frame = (s) => { const b = Buffer.from(s); const h = b.length < 126 ? Buffer.from([0x81, b.length]) : b.length < 65536 ? Buffer.from([0x81, 126, b.length >> 8, b.length & 255]) : (() => { const x = Buffer.alloc(10); x[0] = 0x81; x[1] = 127; x.writeBigUInt64BE(BigInt(b.length), 2); return x; })(); return Buffer.concat([h, b]); };
  server.on('upgrade', (req, sock) => {
    const key = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    const me = { sock, topics: new Map(), arr: false }; sockets.add(me);
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length > 2) {
        const op = buf[0] & 15; let len = buf[1] & 127; let at = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
        if (buf.length < at + 4 + len) return;
        const mask = buf.subarray(at, at + 4); const data = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((x, i) => x ^ mask[i % 4]); buf = buf.subarray(at + 4 + len);
        if (op === 8) { sock.end(); return; } if (op !== 1) continue;
        let m = JSON.parse(Buffer.from(data).toString()); if (Array.isArray(m)) { me.arr = true; m = { join_ref: m[0], ref: m[1], topic: m[2], event: m[3], payload: m[4] }; }
        const reply = (response) => send(me, { topic: m.topic, event: 'phx_reply', payload: { status: 'ok', response }, ref: m.ref, join_ref: m.join_ref });
        if (m.event === 'phx_join') { const ch = (m.payload?.config?.postgres_changes || []).map((c, i) => ({ ...c, id: i + 1 })); me.topics.set(m.topic, { ch, join_ref: m.join_ref }); reply({ postgres_changes: ch }); } else reply({});
      }
    });
    const bye = () => sockets.delete(me); sock.on('close', bye); sock.on('error', bye);
  });
  const send = (me, m) => { try { me.sock.write(frame(JSON.stringify(me.arr ? [m.join_ref ?? null, m.ref ?? null, m.topic, m.event, m.payload] : m))); } catch { /* 切れた相手 */ } };
  const tell = (table, r) => {
    for (const me of sockets) for (const [topic, t] of me.topics) {
      const c = t.ch.filter((x) => x.table === table && (!x.filter || x.filter === `team_id=eq.${r.team_id}`)); if (!c.length) continue;
      send(me, { topic, event: 'postgres_changes', payload: { ids: c.map((x) => x.id), data: { schema: 'public', table, type: 'UPDATE', commit_timestamp: new Date().toISOString(), columns: [{ name: 'team_id', type: 'text' }, { name: 'id', type: 'text' }, { name: 'data', type: 'jsonb' }, { name: 'updated_at', type: 'int8' }], record: r, old_record: {}, errors: null } }, ref: null, join_ref: t.join_ref });
    }
  };
  await new Promise((r) => { server.listen(port, r); });
  const api = { db, log, sessions, down: false, url: `http://localhost:${port}`, config: JSON.stringify({ url: `http://localhost:${port}`, anonKey: 'test-anon' }), stop: () => { for (const s of sockets) s.sock.destroy(); server.close(); server.closeAllConnections?.(); } };
  return api;
}
