# 開発DBの変更前バックアップと復元検証

対象は Supabase の `snownow-dev`（`viidjrhaoxcvunbfdbni`）。現在のスクリプトには、接続先の照合として黒岳の施設ID 25も組み込まれている。同じ開発プロジェクトのDB変更前に再利用できる。別プロジェクトに転用する場合は、プロジェクト参照と施設マスターの条件を個別にレビューする。

2026年12月5日に取得したバックアップは、Windows PowerShell 5.1とローカルのSupabase PostgreSQLイメージを用いて、復元スクリプト `16eb4cc` で `PASSED / Complete` を確認した。アーカイブ、ロール属性とメンバーシップ、スキーマと権限、RLS、件数、行ハッシュ、黒岳マスター、拡張、イベントトリガーの各チェックが通過した。

## 1. 変更前に保全コピーを取得する

既に取得・復元検証済みのバックアップを使う場合は手順3へ進む。

1. Docker DesktopをLinuxコンテナモードで起動する。Supabase Dashboardで開発プロジェクトを開き、接続画面のSession poolerのホスト名、開発用CA証明書、既存のDBパスワードを用意する。
2. [バックアップスクリプト](../supabase/tools/backup-snownow-dev-kurodake.ps1)をダウンロードし、Windows PowerShellから実行する。

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\backup-snownow-dev-kurodake.ps1"
   ```

   パスワードは非表示の専用プロンプトに入力する。スクリプトは開発プロジェクトに固定したpoolerユーザー、TLSのホスト名検証、読み取り専用接続を使用する。
3. `BACKUP ACQUIRED` と `ACQUIRED_NOT_RESTORE_TESTED` を確認する。標準の保存先は `%USERPROFILE%\SNOWVIKING-private-backups\dev-…`。ダンプ、ロール・スキーマSQL、CA証明書、詳細ログ、照合ファイルはアクセスを制限したローカルフォルダ内で保管する。共有する結果はサマリーに限定する。

## 2. 開発DBから隔離したコンテナで復元する

1. [復元検証スクリプトの実績版](https://github.com/snownow55/snownow/blob/16eb4ccc60dff600f4f500dc3688935c6b779470/supabase/tools/verify-snownow-dev-kurodake-restore.ps1)をダウンロードする。対応するSupabase PostgreSQLイメージをDocker Desktopのローカルキャッシュに用意する。今回の検証は、既にPCにあったイメージで通過した。
2. Windows PowerShellで実行する。標準フォルダから最新の正常完了バックアップと対応するローカルイメージを選ぶ。保存先を変えた場合は `-BackupRoot` で指定できる。

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\verify-snownow-dev-kurodake-restore.ps1" -FindSupabaseImage
   ```

3. `PASSED / Complete` と全チェックの一致を記録する。失敗した場合は表示された結果JSONを共有する。スクリプトはネットワーク隔離した一時コンテナ内で所有権・ACL・ロールメンバーシップも復元する。特定の所有権移譲に必要な一時昇格は同コンテナ内に限定し、解除後のロール属性を照合する。

## 3. 変更直前に、取得済みバックアップと開発DBを照合する

[バックアップスクリプト](../supabase/tools/backup-snownow-dev-kurodake.ps1)の `-CheckExistingBackup` モードを使う。標準の保存先から最新の完了済みバックアップを選び、記録済みCAとクライアントイメージを再利用する。入力するのは開発プロジェクトref、Session poolerのホスト名、非表示のDBパスワード。別の保存先を使った場合は `-BackupRoot` を指定する。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\backup-snownow-dev-kurodake.ps1" -CheckExistingBackup
```

このモードは行データの再ダンプを行わず、件数、選定した主要テーブルの行ハッシュ、マイグレーション履歴、スキーマ、ロール定義、拡張、イベントトリガーを比較する。比較用スキーマ・ロール出力はローカルの一時フォルダに置き、結果には差の有無と変化を検知した項目名だけを出す。比較中に監視対象が変化した場合は `LIVE_INVENTORY_CHANGED_DURING_CHECK` になる。

- `CHECKED_NO_DRIFT_IN_VERIFIED_SCOPE` は、比較対象の範囲で差が検出されなかったことを示す。全テーブルのデータ変更履歴やシーケンス値まで証明するものではない。
- `DRIFT_DETECTED` は、差の内容を確認してから適用可否を判断する。公式情報の基盤・履歴・権限に差がある場合は、適用前提と復元方針を見直す。
- 復元成功と差分確認は実行承認とは別。対象SQLと影響範囲の承認を得てから変更に進む。
