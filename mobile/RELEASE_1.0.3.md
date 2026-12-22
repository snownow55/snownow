# SNOW VIKING iOS 1.0.3

## 匿名投稿の統合と公開順

会員のログイン、登録、再設定、退会時の再認証には CAPTCHA を要求しない。Supabase Auth の CAPTCHA と匿名認証は OFF を維持。ネイティブ hCaptcha は匿名投稿だけに使用する。

本番Web 80fa8a4 でネイティブ経路を有効化済み。ビルド前に再度、下記の読み取り専用検査を実行する。開発時は開発用 API の接続先と Preview 保護を確認し、本番サービスキーや Vercel 共有コードを IPA に同梱しない。開発用の直接投稿アダプターは匿名投稿を処理しない。

アプリは環境別の Keychain にランダムな鍵を保持する。専用 API は Capacitor の送信元と Guest 方式の認証ヘッダーを確認し、Web Cookie と分けて所有権を照合する。ログ、テスト録画、エラーには鍵と CAPTCHA トークンを含めない。初回投稿後にアプリを終了して開き直し、制限の継続、本人編集・削除、他端末での操作拒否、会員への切り替えを確認する。サーバー側の匿名投稿停止は Web と共通。

## 承認前にできる確認

- 対象ブランチは `release/ios-1.0.3`。配布用の `ios-testflight` は手動起動。ビルド実行、TestFlight への送信、審査提出にはそれぞれ承認が必要。
- App Store Connect 連携は SNOW_VIKING、Bundle ID は jp.snowviking.app、表示名は SNOW VIKING。バージョンは 1.0.3。Codemagic の snowviking-ios では本番 Supabase の URL・ref・公開キーと本番 hCaptcha Sitekey を使い、開発用の VITE_AUTH_E2E_DEV を有効にしない。サーバー用キーをアプリに含めない。
- リポジトリのルートで次を実行する。最後の検査は会員向けの OPTIONS と匿名投稿の GET のみ。認証情報なしで403、端末用の一時鍵で200、Cookie 発行なし、受付中かつ所有投稿なしを確認する。失敗時は自動的に設定を変えず原因を確認する。

```sh
node --test mobile/scripts/check-native-api.test.mjs tests/native-api.test.ts tests/guest-captcha.test.ts
VITE_API_BASE_URL=https://snowviking.jp node mobile/scripts/check-native-api.mjs
```

## 承認後の実機テスト手順

1. 最初に署名済み IPA のバージョン、ビルド番号、接続先、4言語、署名リソースの検査結果を保存する。BrowserStack は無料残量・超過課金なしを確認し、同じ IPA を実機1台で使用。認証画面の録画、画面保存、通信本文や端末鍵のログ収集を無効にする。
2. 本番候補で未ログインのまま起動。朝の一覧と朝里川温泉の詳細を公式公開値と照合。運行情報は黒岳で当日更新がある場合に確認する。ゲレンデの今を開き、日本語・中国語変換の確定後に検索が絞られることを確認する。
3. 端末言語での自動選択、手動で4言語に切り替えた表示、再起動後の設定保持を確認する。
4. 投稿フォームで本人確認を開き、チャレンジが出ればキャンセル後の復帰と再試行を確認。確認完了後に投稿ボタンが使えることを確認し、本番に架空情報を送らず画面を閉じる。チャレンジなしで成功した場合、キャンセル操作は未検証と記録する。
5. テスト会員でログイン。hCaptcha が呼ばれず、マイページ、履歴、投稿フォームが開くこと、再起動してもログインが維持されること、ログアウトと再ログインを確認する。退会操作は実行しない。
6. 保存から削除までの試験は開発環境で行う。下記の開発用 Preview 接続手順を使う。開発専用環境で匿名投稿後、一覧・詳細、再起動後の所有権、他端末の編集削除不可、本人編集・削除、削除後の60分制限を確認する。
7. 401・403や保存失敗時は発生時刻、OS、接続先、HTTPステータス、どの手順で止まったかを記録。未確認項目を明示し、配信判断前に確認する。提出や配信操作は行わない。

## 開発用 Preview への接続

- 対象は ios-auth-e2e の SNOW VIKING DEV のみ。会員用の開発アダプターは従来どおり。匿名投稿は端末別の鍵を使う。配布用には SV_DEV_PREVIEW を指定しない。
- [Vercel のデプロイ一覧](https://vercel.com/snownow2/snownow/deployments) で feat/guest-post-isolation の Ready、コミット、開発 DB 接続を確認する。対象の別名は snownow-git-feat-guest-post-isolation-snownow2.vercel.app のみ。通常のアクセスが Vercel 認証へ転送されることを確認する。
- テスト直前に管理者が対象の別名だけに Vercel Shareable Link を発行する。Vercel API では PATCH /aliases/{id}/protection-bypass で ttl を秒指定する。例は 900 秒。共有権限はこの別名の全ページに及ぶため、テスター本人だけが扱い、チャット・ログ・録画・ビルド変数に残さない。全プロジェクト用の鍵は使わない。
- 未ログインで投稿画面を開き、DEV の入力欄にリンク中の _vercel_share の値だけを貼る。URL 全体は入力しない。空の GET で認証し、307 と Secure Cookie を受け取ったときだけ固定先の /api/guest/posts に接続する。自動転送と書き込みの自動再送はしない。アクセス権限はメモリ内で最長15分。アプリ終了時に消える。期限切れの場合は再度開いて入力する。
- hCaptcha を完了し、開発用テスト投稿を作成。HTTP 201、一覧・詳細を確認して編集。アプリを終了して再起動し、再度共有コードを入力しても投稿所有権が維持されることを確認。別端末からの操作拒否、本人削除、削除後の投稿制限、保存から60分後の受付再開を確認する。
- 終了後は共有リンクを失効させてアプリを終了し、未認証の接続が302であることを確認する。テスト途中でも Preview 保護を解除しない。配布用の本番 API へ切り替えてテスト投稿しない。

## ビルドと実機確認

- Web の基準は main の 80fa8a4。1.0.2 の 37a8ae2 から iOS 部分を引き継ぎ、利用規約・プライバシーポリシーを含む共通画面をアプリに同梱する。アプリ内の投稿本文・ニックネームは翻訳しない。
- Codemagic の snownow で無料残時間を確認し、ブランチ `release/ios-1.0.3` の `ios-testflight`（App Store candidate）を単独で起動する。既存の SNOW_VIKING 連携と snowviking-ios グループを使う。過去の 1.0.2 手順の自動送信部分は適用しない。
- App Store Connect に登録された全バージョンの iOS ビルド番号の最大値に 1 を加える。取得不可や 8 未満なら停止。未送信の候補同士は同番号になり得るため、並行ビルドは避ける。ビルドログの番号、コミット、IPA 検査結果を記録する。
- 署名済み IPA を成果物として保持する。Apple への自動送信は両ワークフローで停止。開発用 ios-auth-e2e は審査に使用しない。台湾、香港、中国本土の配信設定は触らない。
- BrowserStack App Automate の無料残時間を確認し、配布候補の App.ipa をアップロードする。1.0.2 の App URL は再利用しない。実機で各言語、端末の優先言語、言語の再起動後保持、hCaptcha のキャンセル・再試行、ログインと再起動、日中のキーボード変換、匿名・会員の投稿フォームを確認する。録画やログに認証情報を残さず、本番へのテスト投稿は行わない。
- BrowserStack 再署名端末だけでは App Store 版の上書き更新と Keychain 継承を保証できない。必要なら別途承認後、配信版を削除せず同じ端末に TestFlight 候補を上書きし、ログイン状態と保存言語を確認する。
- 1.0.2 から mobile/package-lock.json とネイティブ SDK の指定は維持。署名済み成果物と暗号化の使用状況を照合してから輸出申告を判断する。

## オフライン画面テスト

ルートと mobile で npm ci を実施し、配布構成の環境変数を設定した状態で npm run ios:prepare --prefix mobile を実行する。Node 22.18 以降と Playwright Chromium を使用。公開 REST の同一日付の配列を resorts.json、regions.json、official_morning_conditions.json（9施設）として作業用ディレクトリに用意し、ルートから次を実行する。

```sh
node mobile/scripts/check-bundled-ui.cjs /path/to/snapshots
```

検査対象は同期済みのアプリ内画面。Supabase Auth、投稿 API、ネイティブ hCaptcha、ストレージは模擬応答。実機での認証成功、OS の文字変換、DB 書き込みはこの結果に含まれない。

## App Store 掲載原稿

### English

**Description**

Choosing where to ski or snowboard in Hokkaido? Compare morning conditions from participating resorts and see what people on the slopes are reporting today.

Search by resort name or area. Check available snow depth, new snow, temperature and snow conditions, then follow the source link for details. The information and update times vary by resort.

Share a report without creating an account. With a free account, save favorite resorts, follow riders and look back on your days on the snow.

**What’s New**

SNOW VIKING now supports Simplified and Traditional Chinese alongside Japanese and English. Search for resorts in multiple languages or switch languages in the app. Your selection is saved.

### 简体中文

**描述**

去北海道滑雪，今天去哪座滑雪场？在 SNOW VIKING 对比部分雪场公布的早间雪况，看看雪友今天在现场分享的体验。

可按名称或地区查找雪场，查看积雪深度、新增降雪量、气温和雪质，并通过来源链接查阅官方信息。各雪场公布的项目和更新时间可能不同。

无需注册即可分享雪况。免费注册后，还可以收藏雪场、关注雪友，回顾自己的滑雪记录。

**本次更新**

在日语和英语的基础上新增简体中文和繁体中文。支持多语言搜索雪场。可在应用内切换语言，系统会记住你的选择。

### 繁體中文

**描述**

到北海道滑雪，今天該去哪座滑雪場？用 SNOW VIKING 比較部分雪場公布的早晨雪況，看看雪友今天在現場分享的心得。

依名稱或地區尋找雪場，查看積雪深度、新增降雪量、氣溫與雪質，也能透過來源連結查閱官方資訊。各雪場公布的項目與更新時間可能不同。

無須註冊即可分享雪況。免費註冊後，還能收藏雪場、追蹤雪友，回顧自己的滑雪紀錄。

**本次更新**

除了日文與英文，現在也支援簡體中文和繁體中文。可使用多種語言搜尋雪場，在 App 內切換語言後，系統會記住你的選擇。

## スクリーンショット

[Apple の提出仕様](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) に従う。現行は iPhone 専用。Dynamic Island 搭載 iPhone の中サイズで最低 1 枚、各サイズ最大 10 枚。言語ごとに個別画像を用意する場合は各 1〜10 枚。全言語で同じ枚数は必須ではない。

1. iPhone 15 または 16 の実機か同機種のシミュレータで、縦 1179 × 2556 px の等倍撮影を行う。BrowserStack の縮小プレビューを切り抜かず、元のピクセル寸法を確認する。
2. 各言語に切り替え、朝の一覧、施設詳細、ゲレンデの今、投稿フォームの順に撮影する。新規 3 言語で 12 枚、日本語も更新するなら計 16 枚を推奨。
3. 第三者の個人情報、ログイン情報、開発ラベル、ブラウザ枠を含めない。透明度とアルファチャンネルのない PNG または JPEG で保存し、提出時に Apple の最新仕様を再確認する。
