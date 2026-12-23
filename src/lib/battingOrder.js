// ============================================================
// 打順の送り(次の打者は誰か)
//
// 草野球・少年野球では「途中で帰った」「けがで抜けた」選手に代わりがいないことがある。
// そのとき、その打順は以後とばして次の打者へ進む。相手チームにも同じことが起きる。
//
// 抜けた打順は lineup / oppLineup の枠に vacant を立てて表す。枠そのものは消さない。
//   ・枠を消すと、すでに記録した打席の打順とずれ、スコアシートからもその選手が消える
//   ・遅れて来た人がその打順に入る(または本人が戻る)と、vacant を外すだけで元に戻る
//
// 打順の送り・画面と記録のずれの検知・打順の振り直し・タイブレークの走者は、
// どれも「次は誰か」を知っている必要がある。別々に書くと必ず食い違うので、ここに集める。
// ============================================================

export const isVacant = (slot) => !!slot?.vacant;

// とばさない打順(実際に打つ人)だけ
export const activeSlots = (lineup) => (lineup || []).filter((l) => !isVacant(l));

// i が抜けた打順を指していたら、次に打つ人の番号へ進める。全部抜けていれば i のまま
export function settleIndex(lineup, i) {
  const n = lineup?.length || 0;
  if (!n) return 0;
  const start = (((Number(i) || 0) % n) + n) % n;
  let k = start;
  for (let c = 0; c < n; c += 1) {
    if (!isVacant(lineup[k])) return k;
    k = (k + 1) % n;
  }
  return start;
}

// 打席が終わったあと、次に打つ人の番号
export function nextIndex(lineup, i) {
  const n = lineup?.length || 0;
  if (!n) return 0;
  return settleIndex(lineup, settleIndex(lineup, i) + 1);
}

// 打順のうしろへ n 人ぶん戻った枠(タイブレークで置く走者)。抜けた打順は数えない
export function slotBefore(lineup, i, n) {
  const list = lineup || [];
  const len = list.length;
  if (!len || !activeSlots(list).length) return null;
  let k = (((Number(i) || 0) % len) + len) % len;
  let left = Number(n) || 0;
  while (left > 0) {
    k = (k - 1 + len) % len;
    if (!isVacant(list[k])) left -= 1;
  }
  return list[k] || null;
}

// 打順の番号(1〜n)で「次」を引く。vacant は打順の番号の集合
export function nextOrder(order, n, vacant = new Set()) {
  let o = Number(order);
  for (let c = 0; c < n; c += 1) {
    o = (o % n) + 1;
    if (!vacant.has(o)) return o;
  }
  return (Number(order) % n) + 1;
}

// 記録を先頭から辿りながら、その時点で「とばす」自チームの打順を保つ。
// 'leave' のログ(抜けた / 戻った)と、抜けた打順への交代で変わる。
// 途中から加わった打順(遅れて来た9人目など。退いた人がいない交代の記録で分かる)は、その人が入るまでとばす。
// 戻り値は step(log) を呼ぶたびに更新される Set
export function vacancyTracker(game) {
  const start = new Set((game?.startingLineup || []).map((l) => Number(l.order)));
  const vacant = new Set();
  if (start.size) {
    for (const l of game.playLogs || []) {
      const p = l.kind === 'sub' ? l.payload || {} : {};
      if (p.in && p.out == null && p.order != null && !start.has(Number(p.order))) vacant.add(Number(p.order));
    }
  }
  const step = (log) => {
    const p = log?.payload || {};
    if (log?.kind === 'leave' && p.mine !== false && p.order != null) {
      if (p.back) vacant.delete(Number(p.order)); else vacant.add(Number(p.order));
    } else if (log?.kind === 'sub' && p.order != null && p.in) {
      vacant.delete(Number(p.order));
    }
    return vacant;
  };
  return { vacant, step };
}

// いま守れる人数。打順に残っている人(+DH制なら打順の外の投手)より多くは守れない。
// 9人に足りなければ「守る人がいない位置」があるのは間違いではない
export function fieldersAvailable(lineup) {
  const dh = (lineup || []).some((l) => l.position === 'DH'); // 抜けた枠がDHでも、投手は打順の外にいる
  const batters = activeSlots(lineup).length;
  return Math.min(9, dh ? batters + 1 : batters);
}
