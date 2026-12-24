# iPhone版をAppleへ送るまで

Macで開いてから申請を出すまでを、順番に書いてあります。
ストアに貼る文面・画像・質問への答えは [app-store-listing.md](app-store-listing.md) にあります。

最終確認: 2026-12-24

## いまの状態

| 項目 | 状態 |
|---|---|
| 組み立て | ✓ GitHub の Mac で、申請と同じ形に組み立てられる(Xcode 26.6 / iOS 26.5 SDK、署名なし) |
| 起動 | ✓ iPhone のシミュレータで起動し、最初の画面が正しく出る |
| 本物の iPhone | まだ。下の「3」で確かめる |
| 署名とアップロード | まだ。Apple の開発者登録が要る |
| Android | 年明けから(最後の「Android」) |

| アプリの決まりごと | 値 |
|---|---|
| バンドルID | `app.aibase.diamond`(**一度送ると変えられない**) |
| ホーム画面の名前 | AI-BASE |
| 版 | バージョン 1.0・ビルド 1 |
| 対応 | iPhone だけ・縦向きだけ・iOS 15.0 から |

---

## 1. 先に済ませること

時間がかかる順です。

1. **Apple Developer Program に登録する**(年99ドル)。https://developer.apple.com/jp/programs/enroll/
   - いちばん早いのは、iPhone の **Apple Developer アプリ**から**個人**で登録する方法です。個人は、その場で契約の確認と支払いまで進めます。
   - 用意するもの: 2ファクタ認証が有効な Apple Account、写真付きの身分証(パスポートか運転免許証。その場で撮影)、支払い方法。
     手順の全文は [Apple の案内](https://developer.apple.com/jp/support/app-account/)。
   - 姓名は**本名をローマ字で**。ニックネームや会社名だと、承認が遅れます。
   - 支払ってから24時間たっても確認のメールが来なければ、Apple に問い合わせます([Apple の案内](https://developer.apple.com/jp/support/enrollment/))。
   - 個人で登録すると、ストアの販売元の欄に本名が出ます。会社の名前で出すには、法人として登録し、D-U-N-S 番号(企業につく9桁の番号)が要ります。
2. **問い合わせ先を入れる**。無いと審査で却下されます。
   ```bash
   npm run store:contact -- 問い合わせ用のメールアドレス "ストアに出す名前"
   ```
   このリポジトリは誰でも読めます。ふだんのメールではなく、問い合わせ専用のものを入れてください。
3. **Supabase の関数がそろっているか見る**。SQL Editor で次を実行し、4行出れば大丈夫です。
   ```sql
   select proname from pg_proc
   where proname in ('delete_my_account', 'live_share_create', 'live_view', 'live_cheer') order by 1;
   ```
   - `delete_my_account` が無い → `supabase/schema.sql` の `create or replace function public.delete_my_account()` から、
     その下の `grant execute …` の行までを貼って実行。アカウント削除のボタンに要り、審査でも見られます
   - `live_…` が無い → [supabase-setup.md](supabase-setup.md) の 4.5 と 4.6
4. **審査用のアカウントと観戦リンクを作る**。手順は app-store-listing.md の「3」。

`npm run store:check` で、足りないものが一覧で出ます。

---

## 2. Mac で開く

要るもの: Mac、**Xcode 26 以上**(Mac の App Store から。無料)、Node.js 22 以上。CocoaPods は要りません。

```bash
git clone https://github.com/kjn1989/AIBSS.git
cd AIBSS
npm ci
npm run cap:open:ios      # 組み立てて、Xcode で開く
```

Xcode が開いたら

1. 左の一覧で青い「App」→ **Signing & Capabilities** → **Team** に、登録した自分の名前を選ぶ
2. iPhone をケーブルでつなぎ、上の機種の欄で自分の iPhone を選ぶ
3. ▶ を押す。初めてのときは、iPhone の 設定 → プライバシーとセキュリティ → **デベロッパモード** をオンにする

アプリの中身(`src/`)を直したら、もう一度 `npm run cap:open:ios`。`ios/` の中は、ふだん触りません。

---

## 3. 自分の iPhone で確かめる

本物の iPhone でしか確かめられないことだけを並べました。1つでもおかしければ、申請の前に直します。

**画面**
- [ ] アイコンと起動画面が出て、白く光らずに最初の画面へつながる
- [ ] 上のカメラの穴と、下の横線に、ボタンや文字がかからない
- [ ] ☀️ を押すと、日なたで読める明るさになる

**記録**
- [ ] 機内モードのまま、1試合を最後まで付けられる
- [ ] 途中で電話を受ける・画面を消す・別のアプリを開く。戻っても、記録がそのまま残っている
- [ ] アプリを上へはじいて終わらせ、開き直しても残っている
- [ ] 交代ボードで、押したい人をまちがえずに押せる

**写真と共有**(初めて押したときに、許可を聞く文が出る)
- [ ] 選手の顔写真を、撮る・選ぶ
- [ ] 試合結果の画像を、写真に保存する
- [ ] スコアシートのPDF、成績のCSV、バックアップを、共有の画面から送る

**ネット**(審査用のアカウントで)
- [ ] ログインして、チームの記録が2台で同じになる
- [ ] 観戦リンクを別のスマホで開き、応援を送ると、試合結果に残る
- [ ] プライバシーポリシーとサポートのページが開く
- [ ] アカウントの削除ができる(**消してよいアカウントで**)

**英語**
- [ ] iPhone の言語を英語にして開くと、英語で出る。写真の許可を聞く文も読める

---

## 4. Apple へ送る

1. App Store Connect で新しいアプリを作る(名前・バンドルID・SKU は app-store-listing.md の「1」)
2. Xcode の機種の欄を **Any iOS Device** にして、メニューの **Product → Archive**
3. 終わると出る画面で **Distribute App → App Store Connect → Upload**
4. しばらくすると、App Store Connect の **TestFlight** に出る。自分を内部テスターに入れると、iPhone の TestFlight アプリから入れられる
   ([内部テスターは100人まで、1つのビルドは90日](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/))
5. 問題が無ければ、app-store-listing.md の順に文面と画像を入れて、**審査へ提出**

**送り直すとき**は、同じ番号では受け付けられません。Xcode の App → General → **Build** を1つ増やします。

### Mac が無いとき

組み立ては GitHub の Mac でできます(下の「自動の確認」)。ただし、署名して Apple へ送る所は、まだ作っていません。
作るには、App Store Connect で発行する鍵を、GitHub の Secrets に入れる必要があります。
**鍵を、チャットやこのリポジトリに貼らないでください。**

---

## 自動の確認

`.github/workflows/ios-check.yml` が、GitHub の Mac で組み立てて、シミュレータで起動し、画面を撮ります。
`ios/`・`capacitor.config.json`・`package-lock.json` を変えて、`claude/` で始まる枝へ送ると動きます。
Actions の画面から手でも動かせます。

---

## 直すときに要ること

**アイコンと起動画面**: ロゴ(`public/favicon.svg`、`public/brand/icon-lockup.svg`)を変えたら
```bash
node scripts/make-native-assets.mjs
```
iPhone のアイコンは、透明の情報が入っていると弾かれます。この道具は、入らないように書き出します。

**プラグインを足したとき**
- `ios/App/CapApp-SPM/Package.swift` に入ったかを見る。Swift Package Manager に対応していないものは、警告だけ出て黙って抜ける
- `ios/App/App/PrivacyInfo.xcprivacy` に、そのプラグインが使う機能の申告が要るかを見る。
  いまは UserDefaults(CA92.1)と、ファイルの日時(C617.1。`@capacitor/filesystem` が求めている)
- カメラや位置情報などを使うなら、`Info.plist` に理由の文を足す。**無いと、押した瞬間に落ちる**

**集めるデータが増えたとき**: `PrivacyInfo.xcprivacy`(いまは5項目)、`public/privacy.html`、
app-store-listing.md の「4」の3つを、同じ内容にそろえる。

**ストア画像**: `npm run store:shots` で、アプリの実物から作り直せる。
折りたたみの iPhone Duo 用の画像は、2027年4月から、iOS 27.1 SDK 以上で作るアプリに必須になる
([Apple の決まり](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/))。
大きさは、外側 1398×2034、内側 2007×2853。

---

## Android

組み立てる準備はできています(`npm run cap:open:android`。Android Studio が要る)。minSdk 24、targetSdk 36。

個人の開発者アカウントを新しく作ると、公開の前に**12人のテスターが14日間続けて参加する**必要があります
([Google の決まり](https://support.google.com/googleplay/android-developer/answer/14151465))。

---

## 音声入力について

v1.0 で外しました。試合では記録係が手で押していたこと、騒がしいグラウンドでは聞き取りにくいこと、
マイクの許可で審査の手間が増えることが理由です。

コードは残してあります(`src/components/VoiceControl.jsx`、`src/lib/` の `speech.js`・`nativeSpeech.js`・`continuousSpeech.js`・`tts.js`・`voiceParser.js`)。
`voiceParser.js` の `playLabel` などは、いまも記録の表示で使っています。
戻すときは、プラグイン(`@capgo/capacitor-speech-recognition`)、マイクと音声認識の許可の文、プライバシーポリシーの3つを必ずそろえてください。
**プラグインだけ戻すと、送ったときの自動点検で差し戻されます。**
