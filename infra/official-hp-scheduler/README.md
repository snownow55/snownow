# 公式HP定期取得のCloudflareスケジューラー

Cloudflareから既存のGitHub手動ワークフローを起動する。Supabaseへの接続・取得・保存・公開は既存ジョブが行う。
時刻表は [schedule.mjs](./schedule.mjs) に集約した。全8施設を06:45に確認し、当日値が未発表・未確認の場合は
07:00から08:30まで15分間隔で再確認する。取得・保存を確認した施設には通常の再確認を送らない。
直前の取得中は重複起動を避け、受付を確認できなかった枠は記録を残す。

当日値を保存済みでも以下の枠で新しい公式発表を確認する（JST）。

| 施設 | 更新確認 |
| --- | --- |
| 札幌国際 | 08:15・09:15 |
| 黒岳 | 08:15・08:45 |
| マウントレースイ | 08:15・09:00・09:30 |
| 名寄ピヤシリ | 09:00・09:30 |
| ばんけい | 00:05は非公開の比較用。未確認項目が残る場合のみ09:30 |

新規施設は同じ手動ワークフローを使い、時刻表と既存コレクターの施設定義・許可リストに登録する。

## 検証と段階移行

1. `node --test infra/official-hp-scheduler/worker.test.mjs` でJST、shadowの無送信、一意キー、
   再試行、曖昧な受付の照合、完了時刻を検証する。
2. Wrangler認証済みの端末で、このディレクトリから `npx wrangler deploy --keep-vars` を実行する。
   新規Workerで `MODE` が未設定の場合、候補枠を記録する。GitHub資格情報は不要。
   CloudflareのObservabilityで候補枠と遅延を確認する。この段階ではGitHubに起動を送らない。
   現行のGitHub cronはそのまま稼働させる。
3. 既存手動ワークフローのオプション入力と結果マーカーをmainに反映する。
   外部起動には対象リポジトリだけのActions Read and writeを持つ期限付きfine-grained tokenを使用し、
   `npx wrangler secret put GITHUB_DISPATCH_TOKEN` の非表示入力で登録する。Supabaseのキーは従来どおり
   GitHubの `official-production` に保管する。GitHub App方式を用いる場合は短命トークンの発行処理を別途追加する。
4. 実取得試験は通常のcron枠を避け、対象施設の保留中・実行中ジョブがないことを確認してから行う。
   本実装には本番向けの常設テスト時刻や公開HTTP起動エンドポイントを設けていない。試験用の単一枠を
   一時的な時刻表に設定し、それ以外のライブ枠を含めずに試験する。完了後はshadow設定に戻す。
5. 3施設の保存・公開確認後、切替時刻を決める。対応するGitHubのscheduleだけを外し、旧枠の保留ジョブを
   確認してからWorkerを `MODE=live`、`LIVE_FACILITIES=kokusai,kurodake,mount-racey` にする。
   朝の途中で移行するときは `LIVE_START_DATE` に翌日のJST日付（YYYY-MM-DD）を指定し、
   切替当日の残り枠をshadowにする。旧cronとWorkerのライブ配信を並行させない。手動起動・既存資格情報・収集コードは維持する。
   復旧はWorkerをshadowに戻して保留ジョブを確認してから、元のcronを戻す。

## Git連携による本番更新

既存Workerの `MODE`、`LIVE_FACILITIES`、`LIVE_START_DATE` はダッシュボードの値を引き継ぐ。Git連携は `main` の `infra/official-hp-scheduler` をルートに `npx wrangler deploy --keep-vars` を実行する。名寄とサンライバは `LIVE_FACILITIES_ADDITIONAL` で既存の一覧に追加する。これらも `MODE=live` と既存の開始日を適用する。

CloudflareのBuildsで対象コミットの成功を確認し、DeploymentsでActive versionを照合する。設定画面では毎分Cron、`SCHEDULER`、シークレットの存在と既存の稼働変数を確認する。翌朝はObservabilityの初回枠とGitHub Actions上の受付・保存結果を照合する。

## 確認できる記録

実行枠は `JST日付/施設/予定時刻` で一意。SQLite Durable Objectに状態を7日保管し、
Observabilityに予定時刻（`plannedAt`）、Cron起動（`cronStartedAt`）、GitHub送信（`dispatchAt`）、
ジョブ開始（`startedAt`）、取得ステップ完了（`completedAt`）と成否を構造化ログで出す。
時刻の数値はUnixミリ秒。受付後のポーリングは最大45分。`withheld` は取得値を公開できなかった状態で、
`saved_or_duplicate` と区別される。

429およびRetry-After付きの403は、Retry-Afterを尊重し、同日かつ予定から10分以内で最大3回再試行する。
5xx・通信切断・タイムアウトは受付済みの可能性があるため、run IDまたは枠キー入りrun名で照合する。
受付を確認できない場合は `unverified` として扱い、無条件に再送しない。送信直前の状態は永続化しており、
プロセスの再起動後も照合から再開する。手動起動との重なりには既存の施設別concurrencyとDBの重複判定も適用される。

1分トリガーは1,440起動/日。8施設で全枠を起動した場合は72ジョブ/日、全施設が初回で確認できれば17ジョブ/日。
1起動最大8枠・同時処理最大4枠。予定から10分を超えた未送信枠は期限切れとする。
公開リポジトリの標準GitHubホストランナーを引き続き使用する。WorkerはSupabaseを直接照会せず、
収集ジョブで既存の保存RPCと重複判定を利用する。無料枠はアカウント全体の使用量と合わせて確認する。

朝里川は公式トップの当日ファイル名のPDFだけを読み、画像の見出しと日時を照合して山頂の気温・積雪を取得する。
ばんけいは公式時刻がない場合、取得した同日の値を項目ごとに比較する。積雪・気温は互いの変化を根拠にせず、
独立に確認できた値だけを「公式HP確認時刻」付きで表示する。00:05の値を比較用に非公開で保持し、06:45以降に同日内の変化を判定する。比較用の取得に失敗した場合、当日の最初の有効値を基準とする。前日の値は持ち越さない。
いずれかの値が未確認の場合、取得ジョブは `Bankei readings still pending` を記録する。
カムイは公式トップの更新欄が対象JST日付と一致する場合に限り、気温・新雪量・総積雪量を掲載する。
