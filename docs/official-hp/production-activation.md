# 黒岳・マウントレースイの本番HP稼働手順

登録後監査の8項目は利用者確認済み。札幌国際 11/1、黒岳 26/2、マウントレースイ 4/3（施設ID/情報源ID）。
**登録前の差分確認結果は未確認。** 登録後監査は登録前差分確認の代替にはならない。
適用前には必要に応じて復元検証済みの同じバックアップで `-CheckExistingBackup` を再利用する。
今回の2行の登録と通常の観測追加を想定差として照合し、説明できない差分は調査する。バックアップを再取得する手順は含めない。

## コード反映と共通設定

既存の `official-production` Environment（main限定）と、その `OFFICIAL_SUPABASE_URL`、`OFFICIAL_SUPABASE_SERVICE_KEY`、`OFFICIAL_APPROVED_SOURCES` を再利用する。
既存変数は札幌国際のID 1のまま維持する。既存変数を検証したうえで、コード側の追加許可リストからジョブごとに1件だけを選択する。

| 施設 | 情報源ID | 追加許可リスト |
| --- | ---: | --- |
| 黒岳 | 2 | https://www.rinyu.co.jp/kurodake/ |
| マウントレースイ | 3 | https://suntec.yubari-mountracey.com/weather_traffic_test/ |

GitHubのEnvironment、Secret、変数を新設・更新する必要はない。施設ごとの取得・公開状態は本番DBの対象情報源で管理する。

## 承認2　施設許諾と本番単発試験

- 黒岳。2026年10月29日の回答と10月26日の提案を根拠に、HPからの取得・無料掲載、施設名・出典・発表時刻の表示を確認する。発表時刻を確定できない値は公開しない。
- マウントレースイ。2026年11月9日の回答を踏まえ、掲載開始前に開発試験画面、元の日本語公式ページと取得パネル、表示項目、予定時刻を施設へ連絡し、本番での取得・掲載の扱いを記録する。気温・積雪量・情報時刻のみ扱い、新雪量・公式雪質は欠損とする。

承認された施設だけで、次の手順を1回ずつ実行する。

1. [有効化SQL](../../supabase/operations/official-production-enable-hp-source.sql) の `target_source_id` と `approval_reference`（機密情報を含まない許諾記録の識別情報）を設定して、本番SQL Editorで実行する。有効化すると公開ビューの対象になり、保存前は欠測表示が出る場合がある。
2. Actionsの **Collect official HP conditions manually** をmainで対象施設を選んで1回実行する。
3. `saved` または当日同一データの `duplicate` を確認し、[監査SQL](../../supabase/audit/official-hp-production-readonly.sql) の保存値・公開値と、公式HPの値・時刻・出典、一覧と詳細の表示を照合する。`withheld`、スキップ、当日値なしは単発試験の成功に含めない。札幌国際の情報源・公開状態と直近の定期ジョブも確認する。

## 承認3　定期取得

単発試験の成功後、承認された場合に限り[定期ワークフロー案](collect-official-hp-schedule.yml) を
`.github/workflows/collect-official-hp-schedule.yml` に配置してmainへ反映する。手動と定期は施設単位の同時実行グループを共有する。

| 施設 | JST | UTC cron |
| --- | --- | --- |
| 黒岳 | 07:35／08:15／08:45 | `35 22 * * *`／`15 23 * * *`／`45 23 * * *` |
| マウントレースイ | 07:00／08:00／08:45 | `0 22 * * *`／`0 23 * * *`／`45 23 * * *` |

GitHub Actionsは起動が遅れる場合がある。前日の情報を当日値として表示しない。札幌国際の時刻設定は変更対象外。

## 異常時の停止

[停止SQL](../../supabase/operations/official-production-stop-hp-source.sql)で対象IDを指定し、取得・公開を無効にする。対象施設の待機中・実行中のジョブもキャンセルする。
監査SQLで対象の公開行が消え、札幌国際の行・定期ジョブが正常なことを確認する。保存済み観測は保持する。
