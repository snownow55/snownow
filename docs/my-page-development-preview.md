# マイページ・いいねの開発DB適用とスマートフォン確認

対象は `snownow-dev`（`viidjrhaoxcvunbfdbni`）と既存VercelプロジェクトのPreview。
このブランチのPreviewビルドは、接続先が開発プロジェクトの場合のみ通過する。
試験には開発DBの既存テストアカウントを使用する。

## 1. 既存バックアップの差分確認

[実績版のバックアップスクリプト](https://github.com/snownow55/snownow/blob/5e29845e77cb44e00edb9dbf7a25007ff6e4610d/supabase/tools/backup-snownow-dev-kurodake.ps1)
の `-CheckExistingBackup` をWindows PowerShellで実行する。既に取得したダンプは変更しない。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\backup-snownow-dev-kurodake.ps1" -CheckExistingBackup
```

- `CHECKED_NO_DRIFT_IN_VERIFIED_SCOPE` で、そのバックアップが隔離復元済みなら、そのまま使用する。
- 12月5日のバックアップには、後日適用した黒岳・X補完マイグレーション等が含まれない。これしかない場合は現状の復元基準として再取得し、[検証済みの隔離復元スクリプト](https://github.com/snownow55/snownow/blob/16eb4ccc60dff600f4f500dc3688935c6b779470/supabase/tools/verify-snownow-dev-kurodake-restore.ps1)で検証する。
- `DRIFT_DETECTED` の場合は差分項目を確認する。スキーマ、権限、保存データなどが変更され、現状に対応する復元済みバックアップがなければ、現状をバックアップする。`LIVE_INVENTORY_CHANGED_DURING_CHECK` は競合した取得ジョブ等を確認して差分確認だけをやり直す。

## 2. 承認後、開発SQL Editorで一括適用

1. Dashboardのプロジェクトが `viidjrhaoxcvunbfdbni` であることを確認する。
2. [マイグレーションSQL](../supabase/migrations/20261207000100_my_page_and_likes.sql) 全文を1回実行する。トランザクションで適用する。SQL Editorで適用した旨を記録し、後日CLIで同じバージョンを二重適用しない。
3. [読み取り専用の適用後監査](../supabase/audit/my-page-development-readonly.sql) を1回実行し、すべての確認行が `true` であることを確認する。SQLが失敗した場合はエラーを確認する。再実行前に監査で適用状態を確認する。
4. VercelにログインしてPreviewを開き、開発アカウントで `/me` と当日投稿のあるスキー場詳細を確認する。日本語・英語、プロフィール、いいねと取り消し、投稿削除後の再集計を試験する。

## プロフィール画像の扱い

- JPEG・PNG・WebPを最大5 MiBまで選択できる。端末側で正方形128×128のJPEGに変換する。
- DB上の上限はデータURL全体で65,536文字。ASCIIなので最大64 KiBで、JPEG本体の理論上限は49,134バイト。JSONやHTTPヘッダーの分は別。プロフィール画像は本人のマイページを開いた時だけ読み込まれ、一覧、施設詳細、他の利用者へのレスポンスには含まれない。
- 退会で `auth.users` が削除されると、外部キーの `ON DELETE CASCADE` で画像を含むプロフィール行も削除される。既存バックアップ内のコピーは、そのバックアップの保管方針に従う。
