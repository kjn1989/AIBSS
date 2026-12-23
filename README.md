# AI-BASE DIAMOND

草野球・部活・少年野球のチームのための、スコア記録アプリです。

**選手交代は、入れ替えたい2人を順に押すだけ。** 来られない人は、リンクを開くだけで試合を見て応援できます。
試合が終わると、成績もスコアシートもできています。日本語と英語に対応しています。

ブラウザで使う: https://aibss.vercel.app(スマホで開いて「ホーム画面に追加」すると、アプリのように使えます)

使い方ガイド: [日本語](https://aibss.vercel.app/guide.html) ・ [English](https://aibss.vercel.app/guide-en.html)

iPhone 版は App Store への申請を準備しています。

---

## できること

- **交代ボード** — 守備の図の9人とベンチの控えを、順に押すと入れ替わる。代打・代走・投手交代・守備の変更を、何人分でもまとめて決定
- **観戦リンク** — 登録もアプリも要らない。得点、走者、打席ごとの速報、両チームの成績、スコアシート、試合の流れ。応援も送れる
- **流れ** — 打席ごとの勝つ確率を線にする。計算のもとにした数字と考え方は、アプリの中で説明している
- **成績とスコアシート** — 打撃・投手・守備・チーム内のタイトル・大会ごとの集計。PDF・画像・CSV で書き出せる
- **2通りの付け方** — 1球ずつ付ける「くわしく」と、結果だけの「かんたん」
- **ルール** — 回数、コールド、タイブレーク、球数、時間、全員打ち、DH(試合中の解除、投手兼DHも)、守備の人数。野球とソフトボールの型から選ぶ
- **電波がなくても記録できる** — 記録は端末に保存する。チームでの共有は、使いたいときだけ

## 動かす

Node.js 22 以上。

```bash
npm ci
npm run dev        # http://localhost:5173
npm run build      # dist/ に書き出す
npm test           # すべてのテスト(ユニット、日英の文言、画面)
```

画面のテストには Chromium が要ります(`/opt/pw-browsers/chromium` を使います)。

`main` へ送ると、Vercel が自動で公開します。

## 作り

React 18 と Vite。状態は `useReducer` と Context だけで持ち、端末の localStorage に保存します(IndexedDB に控え)。
クラウドの共有は Supabase で、任意です。iPhone と Android は Capacitor で包みます。

| 場所 | 中身 |
|---|---|
| `src/state/store.jsx` | 記録のすべての動き。打席の確定、交代、チェンジ、取り消し |
| `src/lib/` | 計算と決まり。成績、ルール、勝つ確率、交代、文言(`i18n.js`) |
| `src/components/` | 画面 |
| `supabase/` | クラウドの表と権限 |
| `ios/`・`android/` | ストア版の入れ物 |
| `tests/` | テスト |

## くわしく

- [AIBSS_KNOWLEDGE.md](AIBSS_KNOWLEDGE.md) — 仕様、計算の決まり、なぜそうしたか。**直す前に読む**
- [docs/mobile-build.md](docs/mobile-build.md) — iPhone 版を Apple へ送るまで
- [docs/app-store-listing.md](docs/app-store-listing.md) — ストアの文面と、質問への答え
- [docs/supabase-setup.md](docs/supabase-setup.md) — クラウドの用意
- [docs/ROLLBACK.md](docs/ROLLBACK.md) — 困ったときに前の版へ戻す
