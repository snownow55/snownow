# Web 匿名投稿の切り離し

対象ブランチは feat/guest-post-isolation。旧 guest-posting-development.md の匿名ログイン有効化手順は使わない。既存 iOS 1.0.2 の会員向け API 契約は維持する。新しい匿名 API はブラウザー専用。ネイティブの本人識別・端末内保管と認証画面の CAPTCHA 依存解消は 1.0.3 の統合時に扱う。

## 開発版の適用順

1. snownow-dev (viidjrhaoxcvunbfdbni) の接続先・既存マイグレーションと復元可能なバックアップを確認する。対象の投稿・利用者・制限履歴を適用前後で照合する。既存の投稿処理が今後変わった場合、置き換える関数の差分を先に確認する。
2. supabase/migrations/20261221000100_isolated_guest_posts.sql を一度だけ実行。既存投稿の所有者・外部キーは維持。旧 JWT では新規投稿を許可しない。旧投稿の編集・削除は従来の所有者 RPC を残す。新方式は初期停止。supabase/audit/isolated-guest-posts-readonly.sql の6項目を確認。
3. 開発 Auth で Anonymous Sign-Ins を先に OFF にし、確認後に CAPTCHA protection を OFF にする。開発プロジェクトを共有する旧 Preview への影響に注意。本番 Auth は両方 OFF を継続。
4. 開発用 hCaptcha に対象 Preview の固定ホストだけを許可。Vercel の当該 Preview ブランチに限り NEXT_PUBLIC_SUPABASE_URL、NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY、NEXT_PUBLIC_SITE_URL、NEXT_PUBLIC_HCAPTCHA_SITE_KEY を設定。GUEST_HCAPTCHA_SECRET と GUEST_SUPABASE_SERVICE_KEY は Sensitive で登録。後者は開発 Supabase のサーバー専用 secret key。どちらも公開変数・Git・ログ・チャットに入れない。サービスキーは強い権限を持つため信頼するブランチのみに限定する。登録後 Preview を再デプロイ。
5. 停止時の会員登録、確認メール、ログイン、パスワード再設定、投稿をテスト。開発 DB でのみ以下を実行する。

```sql
UPDATE snownow_private.guest_control SET enabled=true WHERE singleton RETURNING enabled;
```

6. 未ログインの新規ブラウザーで実チャレンジを完了し、識別可能な開発用投稿を作る。公開ビュー、一覧、詳細、本人編集、別ブラウザーの拒否、1時間以内の他施設への投稿拒否を確認。テスト投稿を削除し、削除後の制限も確認。Cookie は最長365日で、紛失すると本人確認できない。IP 別の試行上限は開始から1時間30回。成功の制限は Cookie の匿名ID別。端末変更・Cookie 削除をまたぐ同一人物の保証はない。IP の鍵付きハッシュは新たな試行時に24時間超の古い行を最大64件ずつ整理する。
7. 検証環境で CAPTCHA の通信を遮断。匿名投稿は失敗し、会員認証と会員投稿は成功することを確認。外部メールと実トークン検証の合格前に本番化しない。

## 緊急停止と切り戻し

```sql
UPDATE snownow_private.guest_control SET enabled=false WHERE singleton RETURNING enabled;
```

停止中は新規受付と保存時の双方で拒否。既存投稿の本人編集・削除は継続。停止した状態で必要なら Web を直前の正常デプロイへ戻す。旧版に戻す場合、旧版の会員認証に CAPTCHA が出ないよう旧ビルドの公開 Sitekey 設定を確認する。匿名認証は再開しない。新方式の投稿を持つ場合は専用の管理 API も残すため、原則フラグ停止を優先する。DB は追加列、制約、権限と所有者 ID を保持し、データを削除する逆マイグレーションは行わない。再開は原因解消・再検証後のみ。

## ローカル検証

- npm test、npx next typegen、npm run typecheck
- OWNER_PGLITE_MODULE に既存の PGlite モジュールを設定し node tests/guest-posts-rls.mjs
- NEXT_PUBLIC_HCAPTCHA_SITE_KEY=guest-fixture-site npx playwright test guest-posting four-languages auth.spec
- Playwright はローカルの疑似 Supabase と hCaptcha を使う。実メール配信、実サイトキー、Vercel の接続元 IP は別途検証する。

## 12月22日確認時点の開発DB用一括手順

手順2の適用と監査は [開発用一括SQL](../supabase/operations/guest/dev-apply-and-check.sql) でまとめて実行できる。個別の適用SQLと二重に実行しない。接続先の画面表示が snownow-dev であることを確認する。既存ユーザーID集合の照合と投稿件数の確認は誤操作防止の補助。環境コピー等で同じデータを持つプロジェクトを識別する機能はない。

実行結果は従来の6項目と data_and_morning_unchanged の計7項目。すべて true で停止状態。監査項目に false または NULL があればコミット前に例外を発生させる。DEV_SNAPSHOT_CHANGED_OR_WRONG_PROJECT は接続先とデータ変動を再照合する。ALREADY_INSTALLED の場合は再適用せず読み取り専用監査を使う。保護条件を削除して続行しない。
