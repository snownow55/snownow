# SNOW VIKING本番DBのバックアップと隔離復元

対象は `snowviking.jp` のSupabaseプロジェクト `rtgqyctqjfoercdymssd`。
本番DBへの接続は読み取り専用。復元の書き込み先はネットワークを切った一時Dockerコンテナ。

## 1回の起動で取得と検証

1. Docker DesktopをLinuxコンテナモードで起動する。開発で復元に使用したローカルSupabase PostgreSQLイメージを使用できる。イメージ選択時に本番バックアップと同じPostgreSQLメジャーと必要な拡張を検査する。不足時は復元を停止し、取得済みバックアップを保持する。
2. 同梱の2つのPS1を、ダウンロードフォルダ内の `SNOW-VIKING-production-hp-backup` フォルダに展開する。
3. Windows PowerShell 5.1で次を1回実行する。

   ```powershell
   $SnowBackupTool = Join-Path $env:USERPROFILE 'Downloads\SNOW-VIKING-production-hp-backup\backup-snownow-production-hp.ps1'
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File $SnowBackupTool
   ```

4. 本番のSupabase Dashboardで確認したプロジェクトref、**Connect → Session pooler** のホスト名、本番のCA証明書のローカルパス、既存のDBパスワードを順に入力する。パスワードは非表示。スクリプトは `postgres.<本番ref>:5432` とTLSのホスト名検証を使用する。その接続でマウントレースイ（4）、札幌国際（11）、黒岳（26）の施設名と有効状態を照合する。

バックアップは `%LOCALAPPDATA%\SNOWVIKING-production-backups\rtgqyctqjfoercdymssd\prod-…` に保存される。
スクリプトが表示する `BackupName` を控える。復元は今回の実行で保存したバックアップを指定して自動で開始する。
完了条件はJSONの `Status: PASSED`、`Stage: Complete`。主要テーブルに加え、公式HPの情報源・観測テーブルの件数と行ハッシュも照合する。
ダンプ、ログ、秘密情報、証明書はローカルで保管し、共有する場合は復元結果JSONだけを使用する。

## 取得済みバックアップで復元だけ再試行

復元段階でイメージ不足などにより停止した場合は、表示された `BackupName` を指定する。DB再接続・再取得は発生しない。

```powershell
$SnowRestoreTool = Join-Path $env:USERPROFILE 'Downloads\SNOW-VIKING-production-hp-backup\verify-snownow-production-hp-restore.ps1'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $SnowRestoreTool -FindSupabaseImage -BackupName 'prod-YYYYMMDD-HHMMSS-xxxxxxxx'
```

## 適用直前の読み取り専用差分確認

```powershell
$SnowBackupTool = Join-Path $env:USERPROFILE 'Downloads\SNOW-VIKING-production-hp-backup\backup-snownow-production-hp.ps1'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $SnowBackupTool -CheckExistingBackup -BackupName 'prod-YYYYMMDD-HHMMSS-xxxxxxxx'
```

既存バックアップのCAを使い、データを再取得せず、スキーマ・ロール・拡張・イベントトリガー・件数・行ハッシュを比較する。
`CHECKED_NO_DRIFT_IN_VERIFIED_SCOPE` は検証範囲内で差分がなかったことを示す。`DRIFT_DETECTED` や `LIVE_INVENTORY_CHANGED_DURING_CHECK` の場合は、変更項目を先に照合する。札幌国際の定期ジョブなどで観測が増えた場合も差分になる。
