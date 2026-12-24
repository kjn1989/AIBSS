// ============================================================
// チームに送る文(LINEにそのまま貼れる)
//
// 送る相手で2つに分ける:
//   ・全員に         … 見るだけのリンク(ログイン不要)
//   ・記録係の人だけ … 参加リンク(joinKey.js)。押して名前を入れるだけ
// 記録係のほうは、文を消さずに残してもらう。スマホを替えたとき、ホーム画面に置いたとき、
// アプリ版に移るときに、同じ文を貼り付ければ続きから使えるので、代表の人が送り直さずに済む。
// ============================================================

import { PUBLIC_WEB_URL } from './webOrigin.js';

const L = {
  ja: {
    team: 'チーム',
    all: [
      '【{team}】試合をスマホで見られます📺',
      '',
      '▼押すだけ(ログインもアプリも不要)',
      '{url}',
      '',
      '試合中のスコアと打席が、リアルタイムで出ます。',
      '次の試合も同じリンクです。家族にも送れます。',
      '※リンクを知っている人は見られます。SNSには載せないでください。',
    ],
    scorer: [
      '【{team}】スコア記録係の方へ✏️',
      '(記録係の人だけに送っています)',
      '',
      '▼押して、名前を入れるだけで参加できます',
      '{url}',
      '',
      '▼はじめての方へ(写真つきの説明)',
      '{start}',
      '',
      '※この文は消さずに残してください。スマホを替えたときや、ホーム画面に置いたときは、この文をまるごとコピーして「チームの案内が届いた方はこちら」に貼り付ければ、続きから使えます。',
      '※リンクを知っている人は記録を書き換えられます。ほかの人には送らないでください。',
    ],
    start: 'start.html?openExternalBrowser=1',
  },
  en: {
    team: 'Our team',
    all: [
      '[{team}] Follow our games on your phone 📺',
      '',
      '▼ Just tap (no login, no app)',
      '{url}',
      '',
      'The score and every at-bat show up live.',
      'The same link works for every game. Feel free to send it to family.',
      'Anyone with the link can watch, so please do not post it on social media.',
    ],
    scorer: [
      '[{team}] For our scorers ✏️',
      '(sent to scorers only)',
      '',
      '▼ Tap, enter your name, and you are in',
      '{url}',
      '',
      '▼ How to keep score',
      '{start}',
      '',
      'Please keep this message. If you change phones or add the app to your Home Screen, copy this whole message and paste it under “Got a message from your team?” to carry on.',
      'Anyone with this link can change the records. Please do not forward it.',
    ],
    start: 'guide-en.html',
  },
};

const fill = (lines, v) => lines.join('\n').replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

// 送る文を2通り作る。リンクが無い側は '' を返す
export function buildTeamKit({ team = '', liveUrl = '', joinUrl = '', lang = 'ja' } = {}) {
  const T = L[lang] || L.ja;
  const v = { team: team || T.team, start: PUBLIC_WEB_URL + T.start };
  return {
    all: liveUrl ? fill(T.all, { ...v, url: liveUrl }) : '',
    scorer: joinUrl ? fill(T.scorer, { ...v, url: joinUrl }) : '',
  };
}
