# 大雪山黒岳スキー場の公式情報取得

取得先は `https://www.rinyu.co.jp/kurodake/`、登録キーは `kurodake-html`。
公式ページの「本日の運行状況」内で、天気情報の温度と運行情報の更新日時、
「季節情報」に掲載された降雪、積雪、雪質と観測日時を読む。SNSや自由記述の営業案内は対象外。

運行情報の更新日時と、季節情報独自の発表日時・観測日時は別に扱う。
同じ日時の気温と雪は一つの行に保存できるが、運行情報の更新時刻を雪の発表時刻には使わない。異なる日なら新しい日の
情報を優先する。同じ日で日時が異なる場合は観測日時が明記された雪の情報を優先し、
温度と運行情報の更新日時は混ぜない。雪の発表日時が明記されていなければ欠測。
降雪は数値が明示されたときだけ保存し、「昨日から」、24時間、期間未発表を区別する。
旧情報の非表示と重複判定には既存のコレクター、保存RPC、公開ビューを利用する。
アダプターから返す観測時刻はDBに保存され、既存画面は観測日・発表時刻・取得時刻の表示を維持する。

## 許可原文の照合（2026-10-29）

りんゆう観光層雲峡事業所から「いただいた内容であれば転載していただくことは問題ありません。」
との返信を受領。依頼メールの添付PDF（2ページ目、05節）は公式サイトまたはSNSからの
定期取得（自動取得を含む）を明記。無料掲載は新雪量・積雪量・雪質・気温に限り、
施設名・出典・発表日時を明記する。返信は転載可の明文で、具体的な自動取得頻度、
有料掲載、発表日時のない観測値の扱いには個別回答がない。
63施設台帳の「個別許可申告・範囲未確認」に対する照合結果。台帳原本やメールは変更しない。

## 開発Supabaseでの単発検証

開発プロジェクト `viidjrhaoxcvunbfdbni` の公開マスターで施設ID `25` を確認済み。
公開ビューに対象レコードがないことは、非公開の情報源がないことを証明しない。
開発のSQL Editorで以下を読み、既存行がある場合は設定を確認して再利用する。

```sql
select id, resort_id, source_url, adapter_key, enabled, access_permission, publication_permission
from snownow_private.official_sources where resort_id = 25;
```

未登録なら開発接続先を確認し、必要な検証時間だけ使用する情報源1件を用意する。
開発の公開ゲートを有効にする場合、開発の公開APIを読める利用者に値が見える。
運用担当者が検証中の公開範囲を確認した後、必要なら以下の開発専用SQLを1回実行する。
既存行がある場合は挿入せず、別URLや他施設の設定は更新しない。

```sql
insert into snownow_private.official_sources
  (resort_id, source_url, adapter_key, enabled, access_permission, publication_permission, permission_scope)
select id, 'https://www.rinyu.co.jp/kurodake/', 'kurodake-html', true, 'allowed', 'allowed',
       '開発Supabaseの単発検証専用。運用許可を示すものではない。'
from public.resorts r
where r.id = 25 and r.name = '大雪山黒岳スキー場' and r.is_active
  and not exists (select 1 from snownow_private.official_sources s where s.resort_id = r.id)
returning id, resort_id, source_url;
```

この試験用に新規登録した行は、検証後にそのIDを照合して無効にする。
開発用管理キーはサーバーまたは実行端末の環境変数だけで扱う。
`OFFICIAL_SUPABASE_URL` を開発URLに、`OFFICIAL_APPROVED_SOURCES` を
`{"<開発の情報源ID>":"https://www.rinyu.co.jp/kurodake/"}` に設定し、
`OFFICIAL_SUPABASE_SERVICE_KEY` に既存の開発用管理キーを安全に渡す。

```sh
node scripts/official-kurodake-preflight.ts development && npm run collect:official
```

公開APIの開発用 `official_morning_conditions?resort_id=eq.25` と開発URL上の一覧・詳細で
照合する。公開画面を使うために必要な開発の公開ゲートは、試験データの扱いを確認してから設定する。

## 本番反映は承認後

1. 無料掲載と出典・発表日時の条件を維持する。同日の観測日時だけが公表され、
   発表日時がない値の公開方法と、自動取得の頻度を運営者と確認する。
2. 本番の公開マスターで黒岳ID `26`（有効、旭川・富良野）、札幌国際ID `11` を照合済み。
   本番管理者が黒岳の既存情報源を別途確認し、既存テーブルに対象1件だけを登録または再利用する。
   許諾根拠と確認日時を記録し、自動取得と公開の両方が確認できてから有効化する。
3. 承認後にコードを反映し、GitHubの `official-production-kurodake` 環境をmainブランチに限定する。
   同環境に `OFFICIAL_SUPABASE_URL`、黒岳ID1件だけの `OFFICIAL_APPROVED_SOURCES`、
   サーバー用Secret `OFFICIAL_SUPABASE_SERVICE_KEY` を設定する。
   準備済みの `collect-official-kurodake.yml` を手動で1回実行する。
4. 公開ビュー、一覧、詳細を確認後、許可された頻度内で黒岳のcronを別途承認する。
   札幌国際のworkflow、環境変数、事前確認は独立したまま維持する。
   DBマイグレーションは不要。

## 定期実行の設定案（承認後）

公式HPを対象に1日3回。手動ワークフローにはまだ schedule を追加しない。

| 日本時間 | GitHub Actions用UTC cron |
| --- | --- |
| 07:35 | `35 22 * * *`（前日UTC） |
| 08:15 | `15 23 * * *`（前日UTC） |
| 08:45 | `45 23 * * *`（前日UTC） |

9時の観測値は、08:45までの枠には入らない。翌日以降の取得で当日分に繰り越さない。
発表日時がない値は、別途了承を得るまでは公開対象に含めない。現在の開発用解析は抽出確認のため
観測日時だけの値も返すため、本番公開前に対象を絞る必要がある。
