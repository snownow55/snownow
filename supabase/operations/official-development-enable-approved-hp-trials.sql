-- Approved single HP trials only. Use the snownow-dev Dashboard (viidjrhaoxcvunbfdbni).
-- Confirm the Dashboard project before running this entire file.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE snownow_private.official_sources IN SHARE ROW EXCLUSIVE MODE;

DO $trial$
BEGIN
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR NOT EXISTS (SELECT FROM public.resorts WHERE id = 11 AND name = 'マウントレースイ' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'DEV_MASTER_MISMATCH';
  END IF;
  IF to_regprocedure('public.get_official_collection_source(bigint)') IS NULL
    OR to_regprocedure('public.store_official_observation(bigint,integer,text,text,jsonb)') IS NULL
    OR to_regclass('public.official_morning_conditions') IS NULL THEN
    RAISE EXCEPTION 'OFFICIAL_HP_FOUNDATION_NOT_READY';
  END IF;
  IF (SELECT count(*) FROM snownow_private.official_sources WHERE resort_id = 25) <> 1
     OR EXISTS (SELECT FROM snownow_private.official_sources WHERE resort_id = 11)
     OR EXISTS (SELECT FROM snownow_private.official_observations WHERE resort_id IN (11, 25)) THEN
    RAISE EXCEPTION 'DEV_SOURCE_STATE_REQUIRES_REVIEW';
  END IF;
  UPDATE snownow_private.official_sources
    SET enabled = true, access_permission = 'allowed', publication_permission = 'allowed',
        permission_scope = 'snownow-dev: approved Kurodake HP trial only; temporary.',
        permission_checked_at = statement_timestamp()
    WHERE id = 1 AND resort_id = 25 AND source_url = 'https://www.rinyu.co.jp/kurodake/'
      AND adapter_key = 'kurodake-html' AND NOT enabled
      AND access_permission = 'unconfirmed' AND publication_permission = 'unconfirmed'
      AND permission_checked_at IS NULL
      AND permission_scope = 'snownow-dev only. Prepared for review; live collection and publication not enabled.';
  IF NOT FOUND THEN RAISE EXCEPTION 'KURODAKE_INITIAL_TRIAL_STATE_MISMATCH'; END IF;
  INSERT INTO snownow_private.official_sources
    (resort_id, source_url, adapter_key, enabled, access_permission, publication_permission, permission_scope, permission_checked_at)
  VALUES (11, 'https://suntec.yubari-mountracey.com/weather_traffic_test/', 'mount-racey-html', true, 'allowed', 'allowed',
          'snownow-dev: approved Mount Racey HP trial only; no scheduled or production collection.', statement_timestamp());
END
$trial$;
COMMIT;

SELECT id AS source_id, resort_id, source_url, enabled
FROM snownow_private.official_sources
WHERE (resort_id = 25 AND adapter_key = 'kurodake-html')
   OR (resort_id = 11 AND adapter_key = 'mount-racey-html')
ORDER BY resort_id;
