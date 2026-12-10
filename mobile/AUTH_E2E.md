# 開発環境でのiOS Auth E2E

この手順はブランチ `test/ios-auth-e2e` の開発検証用です。配布用の `ios-testflight` は従来どおりです。

## 初回のみの設定

1. Codemagicでグループ `snowviking-ios-auth-dev` を作成し、開発Supabase `snownow-dev` の公開キーを `VITE_SUPABASE_PUBLISHABLE_KEY`、開発用hCaptchaの公開サイトキーを `VITE_HCAPTCHA_SITE_KEY` に登録します。開発サイトキーの許可ホストには `snownow-git-feat-my-page-and-likes-snownow2.vercel.app` が必要です。hCaptchaのSecretは開発Supabase側にだけ保管します。
2. GitHub Repository secretsにCodemagicのAPIトークンを `CODEMAGIC_API_TOKEN` として登録します。BrowserStackの既存Secret `BROWSERSTACK_USERNAME` と `BROWSERSTACK_ACCESS_KEY` を再利用します。
3. 実機認証用に、開発Supabaseの公開キーを `DEV_SUPABASE_PUBLISHABLE_KEY`、メール確認済みの専用テスト会員を `DEV_TEST_EMAIL` と `DEV_TEST_PASSWORD` に登録します。開発Previewの認証が必要な場合、既存のVercelテスト自動化用Secretを `DEV_WEB_VERCEL_BYPASS` に登録します。Webテストでは該当Previewのリクエストだけにその値を送ります。

## 各リリースでの実行

1. Codemagicで無料のmacOS M2残量を確認します。ビルドの上限は20分です。無料残量と有料利用契約の有無を確認したうえで `test/ios-auth-e2e` の `ios-auth-e2e` を手動起動します。成果物は既存の署名設定で作成し、Codemagicの非公開Artifactsに保管します。TestFlightやApp Storeへの送信設定はこのワークフローにありません。
2. 完了したビルドのIDを控えます。Actionsの開発専用ディスパッチを実行します。ActionsはAPIトークンで非公開IPAを取得し、IPAに同梱された開発Auth URLと署名リソースを検査してからBrowserStackへ直接転送します。
3. BrowserStackの無料残量と有料契約がないことを確認し、`mode=native` を選びます。1台・1セッションのみ、テスト上限130秒。Appiumで失敗したログインからの再試行を確認します。人の操作が必要なチャレンジが表示された場合はキャンセルし、ログイン成功とは別に記録します。セッションは終了処理で閉じます。

```sh
gh workflow run 438376532 -R snownow55/snownow --ref test/ios-auth-e2e \
  -f mode=native -f codemagic_build_id='<完了したビルドID>' -f confirmed_free_minutes=100
gh workflow run 438376532 -R snownow55/snownow --ref test/ios-auth-e2e -f mode=web
```

`mode=preflight` はSecretの有無だけを表示します。`mode=transfer` はIPA確認と転送だけを行います。`mode=web` は既存の開発Previewで実際の匿名認証を確認し、投稿保存要求を遮断します。

開発専用IPAのAuth通信先は開発Supabaseに固定しています。アプリ側の投稿・退会APIもこのIPAでは遮断します。有効CAPTCHAを送ったネイティブログインの成功、可視チャレンジのキャンセル、Webの匿名認証成功はそれぞれ独立した確認項目です。
