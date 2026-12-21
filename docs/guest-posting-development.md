# 未登録投稿と公開プロフィールの開発Preview

> 旧方式の記録です。匿名投稿分離後は以下の有効化手順を実行せず、[新しい開発手順](guest-post-isolation.md) を参照してください。

対象は `feat/my-page-and-likes` のVercel Previewと、開発Supabase `snownow-dev`（`viidjrhaoxcvunbfdbni`）。

## 適用順

1. 既存手順で開発DBの復元可能なバックアップを確保する。開発DBに [マイページの基礎SQL](../supabase/migrations/20261207000100_my_page_and_likes.sql) が適用済みであることを確認し、[匿名投稿・公開プロフィールのSQL](../supabase/migrations/20261208000100_guest_posts_and_public_profiles.sql) をSQL Editorで全文1回実行する。続けて [読み取り専用監査SQL](../supabase/audit/guest-posts-development-readonly.sql) の全行が `true` になることを確認する。SQL Editorで適用した旨を記録し、CLIで二重適用しない。
2. hCaptchaで安定したPreviewホスト `snownow-git-feat-my-page-and-likes-snownow2.vercel.app` を対象にサイトキーを用意する。Vercelでは対象ブランチの **Preview** だけに公開サイトキーを `NEXT_PUBLIC_HCAPTCHA_SITE_KEY` として登録し、再デプロイする。リンク共有には安定したブランチURLを使う。
3. **snownow-dev** の Supabase Authentication 設定で CAPTCHA protection を有効にし、プロバイダーを **hCaptcha** にしてサーバー用Secretを入力する。次に **Anonymous Sign-Ins** を有効にする。匿名サインインのIP単位レート制限（通常は既定の30回/時）が有効であることを確認する。プレビュー用のサイトキーとSupabaseのSecretは同じhCaptcha構成を使う。SecretはVercelの公開変数に設定しない。メール認証と既存のSite URL・Redirect URLsは維持する。
4. Previewで未ログインのまま両コンディション画面を開き、CAPTCHAを完了して投稿する。投稿一覧と詳細で「匿名ユーザー」を確認し、再投稿が1時間の制限を受けることと、マイページが会員案内になることを確認する。会員でログインし、プロフィールの公開・非公開、いいね、地域設定、通報・ブロック、既存のメール認証・再設定を確認する。

SupabaseのCAPTCHAはプロジェクト単位で適用される。開発DBを使う別のWeb・ネイティブクライアントから認証操作も試す場合、そのクライアントもCAPTCHAトークンを渡す必要がある。このPreviewでは登録・ログイン・確認メール再送・パスワード再設定メール・退会時の再認証に対応する。実際のhCaptchaとHosted Authを通した試験は手順3の後に行う。本番の認証設定、Cloudflareのスケジューラー、公式情報連携は今回の対象外。

## 投稿と会員資格

- 初回の投稿操作でだけSupabaseの匿名セッションを作る。閲覧や投稿フォームを開くだけでは作らない。2回目以降は同じ端末のセッションを利用する。
- 既存の投稿RPCのトランザクション、アカウント単位の1時間制限、投稿内容の検査とブロック・通報を維持する。CAPTCHAとAuthのIP単位レート制限は新規の匿名セッションを保護する。共用回線の利用を考慮して、IP制限を引き下げる場合は現地利用への影響を確認する。
- いいね操作、プロフィールの設定・公開プロフィールの閲覧、履歴・集計、お気に入り、優先表示エリアはDBで会員に制限する。いいね数は既存どおり閲覧可能。公開プロフィールは本人が選んだ場合にのみ会員へニックネーム・画像を表示し、認証ID・メールアドレスは返さない。
- 匿名セッションで投稿した履歴の移行は今回保留。安全な案は、同じ匿名セッションに新しいメールアドレスを紐付け、確認後にパスワードを設定して `auth.users.id` を維持する方法。メール確認前の会員機能、過去の匿名表示、既存メールとの衝突を開発環境で検証してから導入する。別の既存アカウントへの移管は両方の所有権を確認できる手順が必要。クライアントが指定したIDで投稿所有者を移す処理は設けない。
- 停止するときは開発Supabaseで新規のAnonymous Sign-Insを停止する。既に発行済みの匿名セッションの投稿も止める場合は、既存投稿のデータを変更せず、投稿RPCとINSERTポリシーの許可条件を会員用に戻す。
