# iOS 1.0.2 統合リリース

## リリース対象と必須条件

- 開発用IPA・配布用IPAとも、`release/ios-1.0.2-integrated` の同じ確認済みコミットを対象とする。
- TestFlightの旧1.0.2（ビルド6）は審査に選択しない。次候補はApp Store Connectの全バージョンの履歴から決まる新しいビルド番号を使用する。
- 5項目の確認結果を同じリリース候補にひも付ける。確認済みの一般的な回帰テストは、対象箇所に差分がある場合に絞って再実施する。

| 必須要件 | 合格条件 |
| --- | --- |
| 匿名投稿 | 開発環境の実認証と保存を確認し、一覧・詳細に反映。会員登録なしで閲覧に戻れ、連続投稿と不正入力を拒否。テスト投稿の削除まで確認 |
| マイページ | 会員で開け、本人の履歴とシーズン集計が表示される |
| いいね | 閲覧可能な当日の他者投稿で追加・件数反映・取消を確認し原状復帰 |
| hCaptcha | 既存iOSのネイティブSDKで実トークンを取得し、CAPTCHAを有効にした開発Supabaseが受理。会員ログインも成功 |
| 日本語IME修正 | 変換中に検索が確定されず、変換確定後に施設が絞り込まれる |

## 開発Previewのアクセス

既存のVercelプロジェクト `snownow` の **Settings → Deployment Protection → Protection Bypass for Automation** で、自動テストに使用済みのSecretを確認する。GitHub `snownow55/snownow` の **Settings → Secrets and variables → Actions → New repository secret** に `DEV_WEB_VERCEL_BYPASS` として登録する。既存のキーを使う場合に設定更新や再デプロイは不要。ワークフローは開発ブランチの固定Previewにだけこの値を送信する。チャットへ値を貼り付けない。既存キーが使えない場合は対象の開発デプロイだけのShareable Linkを選択肢とし、プロジェクト全体の保護設定を緩めない。hCaptchaの許可ホストと実際に開くホストが一致することを確認する。

## Codemagic

| 成果物 | ワークフロー | 構成 | 実行上限 |
| --- | --- | --- | --- |
| 開発用IPA | `ios-auth-e2e` | 既存の `snowviking-ios-auth-dev` に開発Supabaseの公開キーと開発hCaptchaの公開サイトキー。統合ブランチ上で開発ref・URL・Previewを固定し、既存署名で非公開Artifactsへ保存 | 20分 |
| 配布用IPA | `ios-testflight` | 既存の `snowviking-ios`、本番の公開キーとサイトキー、App Store Connect署名連携 `SNOW_VIKING` を再利用。TestFlightまで | 60分 |

- どちらもMac mini M2。公式料金では個人枠は月500分。実際のアプリ所有アカウントのプラン・残量は **Billing / Usage** で確認する。両方1回ずつのビルド上限は計80分。開始前にこの残量と追加課金が発生しないことを確認し、決済手段の追加やプラン変更は行わない。
- 両ワークフローを統合ブランチから手動起動する。既存のAPIトークンが利用できる場合は権限の範囲内で起動・監視を自動化できる。なければ初回は各ワークフローの起動をアカウント所有者が行う。ビルド枠とTestFlight側の処理時間は別。
- 開発用の `VITE_SUPABASE_PUBLISHABLE_KEY` と `VITE_HCAPTCHA_SITE_KEY` は公開値のみ。管理キー・hCaptcha Secret・Vercelのアクセス用SecretをIPAへ含めない。Web CIのPreviewアクセスはiOSのAPIアクセスと独立している。ネイティブ匿名投稿の通し試験には、開発用APIがPreview保護とネイティブAPIの許可を満たしていることを別途確認する。

## 比較対象

- 公開版1.0.1のソースは `feat/ios-native-icons` の `1d26fdb`。Appleの公開バージョンは1.0.1。署名済み公開版のバイナリは未比較。
- TestFlight 1.0.2（ビルド6）のソースは `fix/ios-hcaptcha` の `8f79fa2`。ネイティブhCaptchaを含む。既存会員のログイン・ログアウト・再起動は実機で確認済み。
- Web本番は `e9c4e20`。Web会員機能の `69179ce` は `119a29c` でmainに反映済み。会員向けDB移行は適用済みと報告されている。
- iOSとWebの共通祖先は `f82cadd`。会員機能がiOS候補へ入っておらず、ネイティブのルート表にもマイページと公開プロフィールがなかった。統合ではWebの会員画面、既存DB/RPC、投稿導線、IME処理を使い、CapacitorのルーティングとhCaptchaだけを接続する。

## 承認後の順序

1. 開発WebのVercel保護には既存のアクセス手段を利用する。実hCaptcha、匿名認証、投稿と一覧・詳細表示、会員登録せず閲覧に戻れること、再投稿と不正入力の拒否、既存会員のログインと投稿、テストデータ削除を一連で確認する。
2. 署名付きビルドを承認後、可能なら開発専用の既存設定で、この統合コミットからiOSを検証する。開発用公開キー・サイトキー・Supabase refを使用する。開発用APIは固定Previewに接続するため、Vercel保護とネイティブAPIの許可を開発側で事前に確認する。Vercelの認証情報をIPAに入れない。既存のBrowserStackスクリプトが確認するのは会員認証まで。投稿APIの実試験には開発Previewへの有効なネイティブ接続が別途必要。
3. 本番用は既存Codemagic `ios-testflight` を手動実行する。App Store Connectの全バージョンの履歴から次のビルド番号が付く。公開用IPAをTestFlightで1回確認し、プロジェクト・サイトキー・署名済みIPAの依存関係と輸出コンプライアンスを照合する。提出は別承認。
4. 公開より先に本番SupabaseのCAPTCHAを有効にすると、トークン未対応の1.0.1の認証に影響する。Web・新iOSが利用可能になってから、旧版利用者の更新方針を決める。旧版の利用を維持する必要がある間は本番CAPTCHA・匿名認証とも保留する。
5. 本番有効化の承認後、WebのhCaptchaサイトキーとSupabaseの同じ構成を照合する。CAPTCHAを有効にし既存会員の認証を確認してから、匿名認証を有効にする。問題時はまず匿名認証を停止し、発行済みの匿名セッションによる投稿を止める必要があれば既存の緊急停止SQLを別途承認の上で適用する。予定している追加マイグレーションはない。
