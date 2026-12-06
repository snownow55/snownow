# 本番の公式HP情報源を無効状態で登録する手順

2026年12月6日20:14（JST）、本番バックアップの隔離復元が `PASSED / Complete`。本番のHP基盤には追加DDL不要。

## 適用直前の差分確認

成功済みの本番バックアップをそのまま使う。以前ダウンロードした `backup-snownow-production-hp.ps1` の所在と、実際に検証した `BackupName` を指定する。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '<取得済みのバックアップスクリプトのパス>' -CheckExistingBackup -BackupName '<検証済みのprod-…>'
```

`CHECKED_NO_DRIFT_IN_VERIFIED_SCOPE` を確認する。差分が出た場合は、札幌国際の定期取得などに伴う観測の変化かを確認し、内容をレビューしてから適用可否を判断する。差分を理由に再取得を自動では行わない。比較中の変動で停止した場合は、定期取得から外れた時間に差分確認を再実行する。

## 承認後にSQL Editorで登録と監査

1. Supabase Dashboardが本番プロジェクト `rtgqyctqjfoercdymssd` であることを確認し、[登録SQL](../supabase/operations/official-production-register-disabled-hp-sources.sql) の全文を1回だけ実行する。新しい2件の `source_id` を控える。既存行や施設マスターが想定と異なる場合、トランザクションが停止する。成功の表示が不明な場合は次の監査を先に行う。
2. [既存の読み取り専用監査SQL](../supabase/audit/official-hp-production-readonly.sql) を1回実行する。施設4・26に各1件、`matches_adapter_url=true`、`enabled=false`、取得・公開許可がともに `unconfirmed`、`latest=null` であることを確認する。公開ビューの結果に両施設がなく、札幌国際が情報源ID1・有効・取得公開許可済みのままであることも確認する。札幌国際の観測値は定期運用で更新される。

黒岳の本番登録キーは発表時刻必須の `kurodake-published-html`。実際の取得は対応コードの反映と別途承認の後に行う。登録段階では取得・公開・定期実行を有効にしない。
