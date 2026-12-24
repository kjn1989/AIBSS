# App Store に貼る文面と、質問への答え

App Store Connect(申請の画面)の順番どおりに並べてあります。灰色の枠の中を、そのまま貼ってください。
枠の右上の `ja.name max=30` のような札は、`npm run store:check` が文字数を数えるためのものです(貼るのは中身だけ)。

- 〔 〕の中は、**申請の画面で**あなたが書き入れる所です。このファイルには書かないでください
  (GitHub に残ります。とくに審査用のパスワード)。
- 文面に書いてある機能は、すべて実際のアプリにあるものだけです。機能を外したら、文面も直してください。
- 最終確認: 2026-12-24。Apple の決まりは [App information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information) と
  [Platform version information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information) で確かめました。

---

## 1. アプリの情報

| 欄 | 入れるもの |
|---|---|
| 主言語 | 日本語 |
| バンドルID | `app.aibase.diamond`(**一度送ると変えられません**) |
| SKU | `aibase-diamond-ios`(自分だけが見る番号。何でもよい) |
| 主カテゴリ | スポーツ |
| 副カテゴリ | なし(空欄のまま) |
| コンテンツの権利 | 「他社のコンテンツを含まない」 |
| 使用許諾 | Apple 標準のまま |
| プライバシーポリシーURL | `https://aibss.vercel.app/privacy.html` |

### 名前(30文字まで)

```text ja.name max=30
AI-BASE DIAMOND 野球スコア
```

```text en.name max=30
AI-BASE DIAMOND Baseball Score
```

### サブタイトル(30文字まで)

検索の対象になるので、名前に無い言葉(草野球・記録・成績・速報・交代)を入れてあります。

```text ja.subtitle max=30
草野球の記録・成績・速報。交代は2人を押すだけ
```

```text en.subtitle max=30
Tap two players to swap them
```

---

## 2. バージョンの情報

### スクリーンショット

`store/ja/` と `store/en/` にあります(アプリの実物から作った画像。作り直すときは `npm run store:shots`)。

| 欄 | 入れる画像 |
|---|---|
| iPhone 6.9インチ | `6.9-1` 〜 `6.9-6`(1320×2868) |
| iPhone 6.3インチ | `6.3-1` 〜 `6.3-6`(1206×2622) |

番号の順に並べます。検索結果に出るのは最初の3枚です(何のアプリか → 選手交代 → 観戦と応援)。

### プロモーション用テキスト(170文字まで。審査なしでいつでも変えられる)

```text ja.promo max=170
代打も、投手交代も、押すのは3回。入れ替えたい2人を順に押すだけの「交代ボード」で、選手がよく入れ替わる草野球でも記録が止まりません。来られない人には観戦リンクを。アプリも登録もなしで、その場から応援できます。
```

```text en.promo max=170
A pinch hitter or a new pitcher takes three taps: pick two players, confirm. Send a watch link and friends can follow and cheer live. No app or sign-up needed.
```

### 説明(4000文字まで)

最初の3行だけが、「さらに表示」を押す前に見えます。

```text ja.description max=4000
選手交代は、入れ替えたい2人を順に押すだけ。代打も投手交代も、3回押せば終わります。
来られない人は、リンクを開くだけで、その場から応援。
試合が終われば、成績もスコアシートもできています。

草野球・部活・少年野球のチームのための、スコア記録アプリです。


■ 選手交代が速く、まちがえにくい
守備の図に、グラウンドの9人とベンチの控えが並びます。入れ替えたい2人を順に押すと、その場で入れ替わります。
・代打、代走、投手交代、守備の変更を、何人分でもまとめて決定
・決める前に、交代の内容を文章で確認。まちがえたら「1つ戻す」
・「球審に見せる」で、交代の内容を大きく表示
・守備につくたびに、いまの守備位置を確認
・全員打ち、指名打者(DH)、投手兼DH、試合の途中のDH解除に対応
・途中で帰る人、遅れて来る人、9人そろわない試合にも対応


■ 来られない人も、その場で応援
・観戦リンクを送るだけ。見る人は、アプリも登録もいりません
・得点、走者、打席の結果、試合の流れが、記録に合わせて画面に出ます
・両チーム全員の成績、1回からの全プレー、スコアシートも見られます
・応援スタンプは、その選手への応援として、試合結果に残ります


■ どこで試合が動いたか、ひと目で分かる
・打席ごとの「勝つ確率」を線にして、ヤマ場をふり返れます
・計算のもとにした数字と考え方は、アプリの中で説明しています
・記録係が「流れが来た」と感じた瞬間に印を付け、あとで答え合わせができます


■ 成績もスコアシートも自動
・打率、出塁率、OPS、防御率、守備の成績、チーム内のタイトル争い
・大会ごと、年度ごとの集計
・スコアシートは、PDFにして送信や印刷
・これまでの記録は、CSVで取り込めます


■ グラウンドで困らないように
・電波がなくても記録できます
・名簿は、連絡用の文章を貼り付けるだけ。打順と守備位置を読み取ります
・1球ずつ付ける「くわしく」と、結果だけを付ける「かんたん」を選べます
・野球とソフトボールのルールの型を用意（回数、コールド、タイブレーク、球数と時間の制限）。試合ごとに変えられます
・日なたで見やすい明るい画面に、1回押すだけで切り替わります


■ チームで引き継ぐ
・代表の人がチームを登録すると、記録係の人は、名前を入れるだけで参加できます
・記録係は、試合の途中でも交代できます


■ 安心して使えるように
・広告はありません。行動の追跡もしていません
・使いはじめるのに登録はいりません。記録は、ご自分の端末に保存されます
・アカウントは、アプリの中でいつでも削除できます
・日本語と英語に対応


■ AI(使いたい方だけ)
ご自分の Google Gemini の APIキーを設定すると、試合の記事や選手紹介の文章を作れます。登録した選手名は、仮の名前に置きかえてから送ります。APIキーの利用には、18歳以上であることなど、Google の条件があります。
```

```text en.description max=4000
To make a substitution, tap the two players you want to swap. A pinch hitter or a new pitcher takes three taps.
Friends who can’t come can open a link and cheer live.
When the game ends, the stats and the score sheet are already done.

A scorekeeping app for amateur, school and youth baseball teams.


SUBSTITUTIONS, FAST AND HARD TO GET WRONG
The nine players in the field and everyone on the bench are on one screen. Tap two players and they trade places.
• Pinch hitters, pinch runners, pitching changes and defensive moves, all confirmed together
• Read the changes in plain words before you confirm, and step back one move at a time
• Show the change to the umpire in large text
• Check who is playing where each time you take the field
• Bat-everyone lineups, DH, a pitcher who is also the DH, and losing the DH mid-game
• Players who leave early, players who arrive late, and games with fewer than nine


FRIENDS CAN CHEER FROM ANYWHERE
• Just send a watch link. No app or sign-up needed to watch
• The score, runners, results and the flow of the game appear as you record them
• The box score for both teams, every play and the score sheet are there too
• Cheers are saved with the game, player by player


SEE WHERE THE GAME TURNED
• A win-chance line shows the big moments, plate appearance by plate appearance
• The app explains where its numbers come from
• Mark the moments when you feel the game shift, then check yourself afterwards


STATS AND SCORE SHEETS, DONE FOR YOU
• AVG, OBP, OPS, ERA, fielding and team leaders
• Totals by tournament and by season
• Share or print the score sheet as a PDF
• Import past records from a CSV file


BUILT FOR THE BALLPARK
• Works with no signal
• Paste a roster message and the app reads the batting order and positions
• Score every pitch, or only the results
• Rule presets for baseball and softball: innings, run rule, extra-inning runner, pitch and time limits. Change them for any game
• One tap switches to a bright screen for sunlight


SHARE THE JOB
• Register your team once. Scorers join by typing their name, with no account of their own
• Hand over scorekeeping in the middle of a game


PEACE OF MIND
• No ads and no tracking
• No sign-up to get started. Your records stay on your device
• Delete your account at any time inside the app
• English and Japanese


AI (ONLY IF YOU WANT IT)
Add your own Google Gemini API key to write game stories and player profiles. Registered player names are replaced with made-up names before anything is sent. Google’s terms apply, including a minimum age of 18.
```

### キーワード

Apple の説明では「**100バイト**まで・1語は**3文字以上**・ほかのアプリや会社の名前は不可」です。日本語は1文字3バイトなので、
33文字ほどしか入りません。名前とサブタイトルの言葉は入れません(もともと検索されます)。

```text ja.keywords maxbytes=100
スコアブック,スコアシート,スコアラー,防御率,オーダー,少年野球,OPS
```

```text en.keywords maxbytes=100
scorebook,scorekeeper,box score,lineup,batting,pitching,stats,amateur,youth,league,live,umpire
```

### URL と著作権

| 欄 | 入れるもの |
|---|---|
| サポートURL | `https://aibss.vercel.app/support.html`(**本物の連絡先が載っていないと却下されます**) |
| マーケティングURL | `https://aibss.vercel.app/`(任意) |
| バージョン | `1.0` |
| 著作権 | `2026 `のあとに 〔あなたの名前か、会社の名前〕 |
| 公開のしかた | 「手動でリリース」(通ったあと、自分の好きな日に公開できる) |

---

## 3. 審査担当への説明

「サインインが必要」は**オフ**。連絡先(名前・メール・電話 `+81…`)は、あなたのものを入れます。
メモ欄には下を貼り、〔 〕を3か所書きかえます(4000バイトまで。日本語でもよいが、英語のほうが確実)。
1〜6の手順は、`tests/review.e2e.mjs` が書いてあるとおりに最後まで通して確かめています。

審査用のアカウントは、先に作っておきます(5分ほど)。
1. ブラウザのシークレットウィンドウで https://aibss.vercel.app を開く(ふだんのチームと混ざらないように)
2. ⚙️ →「詳しい設定（AI・クラウド・バックアップ・データ）」を開く →「☁️ AI-BASE公式クラウド」→「初めての方: 新しくアカウントを作る」。
   審査専用のメールアドレスと、ほかで使っていないパスワードで
3. 選手を何人か登録し、試合を1つ始めて、数打席だけ記録する
4. スコア入力の「📺 観戦リンク」でリンクを作り、控えておく
審査が終わったら、リンクを止めて、パスワードも変えておくと安心です。

```text en.review maxbytes=4000
AI-BASE DIAMOND is a scorekeeping app for amateur baseball teams. It works offline and without an account. No purchases, no ads, no tracking.

TRY IT WITHOUT SIGNING IN (about 3 minutes)
1. If the first screen asks "What do you play?", tap any answer (it only sets the default rules). Then tap "まずはデモデータで試してみる" / "Try it with demo data first". Three finished sample games are added.
2. Results tab (試合結果) > "スコアシートを開く・直す" / "Open & edit score sheet" > "PDF" at the top. The PDF is created on the device and opens in the share sheet.
3. Results tab > "試合の流れを見る" / "See the game flow". This shows the win-chance line.
4. Score tab (スコア入力) > choose "くわしく" / "Detailed" > type any opponent > Start Game > Start with these 12 > "登録選手から打順を自動セット" / "Auto-set lineup from players".
5. Substitution board (our main feature): tap "交代" / "Sub" next to the batter, tap a player on the bench, then tap the blue button at the bottom.
6. To remove the sample data: gear icon at the top right > "デモデータを削除" / "Delete demo data".
The app follows the device language (Japanese or English). It can also be changed in the settings.

OPTIONAL ACCOUNT (only to share records with teammates)
Gear icon > "詳しい設定" / "More settings" > "AI-BASE公式クラウド" / "AI-BASE Official Cloud" > "ログイン" / "Sign in".
Demo account: 〔審査用のメールアドレス〕 / 〔審査用のパスワード〕
Delete the account in the app: the same card, at the bottom: "アカウントを削除する" / "Delete your account".

LIVE WATCH PAGE (public, read only, opens in a browser)
〔審査用の観戦リンク〕
Viewers can send one of five fixed cheer stamps. They cannot write text, and users cannot message each other.

OPTIONAL AI
Writing help works only if the user enters their own Google Gemini API key. Before the first request, the app shows what is sent and to whom (Google), and asks for consent. Registered player names are replaced with made-up names on the device before sending. Consent can be withdrawn in the settings. Without a key, the same screens produce simple text on the device.

PERMISSIONS
Photos and camera are used only when the user adds a player photo or a picture for a game story.
```

---

## 4. App のプライバシー(「データの使用状況」の質問)

「データを収集しますか?」→ **はい**(クラウド共有を自分で有効にした人の分だけだが、「はい」が正しい)。
下の5つだけを選び、どれも同じ答えにします。アプリに入れてある申告(`ios/App/App/PrivacyInfo.xcprivacy`)と同じ内容です。

| 選ぶ項目 | 中身 |
|---|---|
| 連絡先情報 → メールアドレス | ログイン用 |
| 連絡先情報 → 名前 | 名簿の選手名、記録係の表示名 |
| ユーザコンテンツ → 写真またはビデオ | 選手の顔写真(登録した場合) |
| ユーザコンテンツ → その他のユーザコンテンツ | 試合の記録、紹介文 |
| 識別子 → ユーザID | アカウントの番号 |

| 質問 | 答え |
|---|---|
| 何に使うか | **アプリの機能** だけ |
| 本人に結び付くか | はい |
| 追跡(トラッキング)に使うか | いいえ |

AI に送る内容は、利用者が自分のキーで Google に送るもので、こちらは受け取りません。上の5つに足すものはありません。

---

## 5. 年齢制限の質問

すべて「いいえ/なし」で、**4+** になります。迷いやすいものだけ書きます。

| 質問 | 答え | 理由 |
|---|---|---|
| ペアレンタルコントロール / 年齢確認 | いいえ | 付けていない |
| 制限のないウェブ閲覧 | いいえ | 開くのは自分のページだけ |
| ユーザ生成コンテンツ | いいえ | 記録を見るのは、同じチームの人と、リンクを渡された人だけ |
| SNSの機能 | いいえ | 知らない人に広がる仕組みは無い |
| メッセージ・チャット | いいえ | 送れるのは決まった5種類のスタンプだけ。文章は送れない |
| 位置情報の共有(Shared Location) | いいえ | 位置情報は使っていない。2026年11月16日に増えた質問([Apple の告知](https://developer.apple.com/news/?id=yxkh08us)) |
| 出会い・恋愛(Dating and Relationships) | いいえ | 同じく、増えた質問 |
| 広告 | いいえ | |
| 賞金・賭け・ルートボックス | いいえ | 応援コインは、見る人に試合ごとに無料で配られる点数。応援に使うだけで、お金では買えず、景品も無い |
| 子ども向けカテゴリ | 選ばない | 使うのは監督・マネージャー・保護者 |

---

## 6. 価格と配信する国

| 欄 | 入れるもの |
|---|---|
| 価格 | 無料(App 内課金なし) |
| 配信する国・地域 | 日本 |
| | アジア: フィリピン、タイ、ベトナム、台湾、香港、シンガポール、マレーシア、カンボジア、ミャンマー、韓国 |
| | カナダ、オーストラリア、ニュージーランド |

評価は国ごとに別なので、日本の評価に響かずに英語版を試せます。英語が通じて、野球のスコアアプリがまだ広まっていないフィリピンが、海外の最初の目標です。

最初の版では外しておく所と、その理由。どこも、あとからいつでも足せます。

| 外す所 | いつ足すか | 理由 |
|---|---|---|
| 米国 | 2027年2月末まで(春のシーズン前) | 年齢の区分を受け取って扱う決まりが、テキサス州では2026年6月4日に始まり、**カリフォルニア州では2027年1月1日に始まる**。ユタ・ルイジアナ・アラバマの3州は準備中([Apple 12/23のまとめ](https://developer.apple.com/support/age-assurance/))。ストアは州ごとには分けられないので、この対応と、観戦ページで子どもの名前を隠す設定を入れてから、国ごと開く |
| 中南米(メキシコ、ドミニカ共和国など) | スペイン語を足すとき | 首位のアプリも英語だけなので、言葉をそろえてから出すほうが勝てる |
| ブラジル | 米国と同じ対応のあと | 年齢の確認([2/24の告知](https://developer.apple.com/news/?id=f5zj08ey)) |
| インドネシア | 中身が分かってから | 年齢の新しい決まりが「近く始まる」と予告されている([Apple 12/23のまとめ](https://developer.apple.com/support/age-assurance/)) |
| EU・EEA・英国・スイス | 未定 | Gemini の無料のキーが使えない地域([Google の規約](https://ai.google.dev/gemini-api/terms))。EU では、さらに「取引業者かどうか」の届け出が要り、業者に当たると住所や電話がストアに出る |
| 中国本土 | 未定 | 現地の届け出番号(ICP)が要る |

年齢の確認は、上の国にもあります。ただし対象は大人向けのアプリだけなので、このアプリには当たりません。オーストラリアとシンガポールは18歳以上向け([Apple 2/24の告知](https://developer.apple.com/news/?id=f5zj08ey))、韓国は19歳以上向け([Apple の案内](https://support.apple.com/en-us/126787))です。

韓国の追加情報(事業者番号など)は、韓国に拠点がある開発者だけが対象です([Apple の説明](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-korea-compliance-information/))。

---

## 7. 説明文に書かないと決めたこと

- **「ずっと無料」とは書かない**。のちに一部を有料にするとき、「急に有料になった」という低評価の元になる
  (ほかの野球アプリのレビューに、実際に多い)。
- ほかのアプリやサービスの名前、選手個人の名前、球団名は書かない。
- 「早稲田式」には対応していないので、書かない。
- **ソフトボールは「ルールの型」まで**。投手以外に付くDH(DP/FLEX)と、10人目の守備位置の名前がまだ無い。それ以上に対応していると読める書き方はしない
  (検索キーワードにも入れない)。
