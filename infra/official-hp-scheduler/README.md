# 公式HP定期取得のCloudflareスケジューラー

Cloudflareから既存のGitHub手動ワークフローを起動する。Supabaseへの接続・取得・保存・公開は既存ジョブが行う。
時刻表は [schedule.mjs](./schedule.mjs) に集約した。札幌国際は07:12・08:18・09:12、黒岳は07:35・08:15・08:45、
マウントレースイは07:00・08:00・08:45（JST）。名寄は07:00、サンライバは07:25に開始し、
未発表だった場合のみ後続枠で再確認する。新規施設は同じ手動ワークフローを使い、
時刻表と既存コレクターの施設定義・許可リストに登録する。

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

1分トリガーは1,440起動/日。59施設×3回は177枠/日。1起動最大8枠・同時処理最大4枠とし、
同時刻に集中した場合は複数分に分ける。予定から10分を超えた未送信枠は期限切れとする。
無料枠の利用はアカウント内の既存使用量とGitHubランナー待ちを含め、shadowと試験実行で確認する。

朝里川の初回は07:20、未発表なら08:00・08:35。公式トップの当日ファイル名のPDFだけを読み、画像の見出しと日時を照合して山頂の気温・積雪を取得する。画面に日報記載時刻を表示する。ばんけいは06:50に初回確認、未確認時は07:20・08:30・10:30に再確認する。公式時刻のない値は同じJST日に変化を確認した項目だけを掲載し、「公式HP確認時刻」を表示する。最初の値は非公開の比較用データとして保持し、翌日に持ち越さない。

この2施設は既存の `LIVE_FACILITIES_ADDITIONAL` へ追加する。施設単位で止める場合は、該当する本番情報源を停止後、時刻表と追加リストから対象施設を外す。ばんけいの比較用RPCの本番適用記録は `20261212130851`。同じDDLがすでに適用された環境では再適用しない。

カムイは07:00初回、未発表時のみ07:25・08:20。公式トップに並ぶ当日の日付と更新時刻が一致する場合に限り、気温・新雪量・総積雪量を出典付きで掲載する。
