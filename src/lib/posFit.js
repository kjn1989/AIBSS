// ============================================================
// 守備位置のグループ・色・適性
//
// 交代で迷わないために、選手ごとに「本来どこの人か」と「そこに置いて合っているか」を
// 文字を読まなくても分かるようにする。
//   ・色は「球場のその場所の色」: 投手=マウンドの赤土 / 捕手=ホームベースの白 /
//     内野=内野の土 / 外野=芝 / DH・控え=グレー
//   ・適性: 本来のポジション ◎ / サブで守れる ○ / それ以外 △(置けるが知らせる)
// 本来のポジションとサブは、選手登録の position / subPositions(lib/model.js)
// ============================================================

export const POS_GROUP = {
  投: 'p', 捕: 'c', 一: 'if', 二: 'if', 三: 'if', 遊: 'if', 左: 'of', 中: 'of', 右: 'of',
};
export const posGroup = (pos) => POS_GROUP[pos] || 'x';

// 図(SVG)で使う色。CSS の .pg-* と同じ
export const GROUP_COLOR = { p: '#d9773a', c: '#eef1f5', if: '#d8b46a', of: '#4caf50', x: '#8b949e' };

// 適性。登録が無い選手・守備位置でない役割(DH・打・控)は null(印を出さない)
export function fitOf(player, pos) {
  if (!player || !POS_GROUP[pos]) return null;
  if (!player.position && !(player.subPositions || []).length) return null;
  if (player.position === pos) return 'main';
  if ((player.subPositions || []).includes(pos)) return 'sub';
  return 'off';
}
export const FIT_MARK = { main: '◎', sub: '○', off: '△' };

// その位置に向いている順(本来 → サブ(優先順) → 登録なし → それ以外)。同じなら元の順
export function sortByFit(players, pos) {
  const rank = (p) => {
    const f = fitOf(p, pos);
    if (f === 'main') return 0;
    if (f === 'sub') return 1 + (p.subPositions || []).indexOf(pos) / 100;
    if (f === null) return 2;
    return 3;
  };
  return players.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
}

// 小さな守備位置アイコン(ダイヤモンド)での各位置の座標(viewBox 0 0 40 40)
export const MINI_SPOTS = {
  投: [20, 25], 捕: [20, 35.5], 一: [28.5, 24], 二: [25, 16.5], 三: [11.5, 24], 遊: [15, 16.5],
  左: [8, 9], 中: [20, 5], 右: [32, 9],
};
