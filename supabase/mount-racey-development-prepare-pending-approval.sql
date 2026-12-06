-- Run only after registration approval in snownow-dev (viidjrhaoxcvunbfdbni).
-- Confirm the Dashboard project separately. The facility master is a secondary guard.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

LOCK TABLE snownow_private.official_sources IN SHARE ROW EXCLUSIVE MODE;

DO $preflight$
BEGIN
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 11 AND name = 'マウントレースイ' AND is_active)
    OR NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'MOUNT_RACEY_DEV_MASTER_MISMATCH';
  END IF;
  IF to_regprocedure('public.get_official_collection_source(bigint)') IS NULL
    OR to_regprocedure('public.store_official_observation(bigint,integer,text,text,jsonb)') IS NULL
    OR to_regclass('public.official_morning_conditions') IS NULL THEN
    RAISE EXCEPTION 'OFFICIAL_HP_FOUNDATION_NOT_READY';
  END IF;
  IF (SELECT count(*) FROM snownow_private.official_sources WHERE resort_id = 11) > 1
    OR EXISTS (
      SELECT FROM snownow_private.official_sources WHERE resort_id = 11
        AND (source_url IS DISTINCT FROM 'https://suntec.yubari-mountracey.com/weather_traffic_test/'
          OR adapter_key IS DISTINCT FROM 'mount-racey-html'
          OR enabled OR access_permission <> 'unconfirmed' OR publication_permission <> 'unconfirmed')
    ) THEN
    RAISE EXCEPTION 'MOUNT_RACEY_EXISTING_SOURCE_REQUIRES_REVIEW';
  END IF;
END
$preflight$;

INSERT INTO snownow_private.official_sources
  (resort_id, source_url, adapter_key, enabled, access_permission, publication_permission)
SELECT 11, 'https://suntec.yubari-mountracey.com/weather_traffic_test/', 'mount-racey-html',
  false, 'unconfirmed', 'unconfirmed'
WHERE NOT EXISTS (SELECT FROM snownow_private.official_sources WHERE resort_id = 11);

COMMIT;

SELECT 'MOUNT_RACEY_DEV_PREPARED_DISABLED' AS status, id AS source_id, enabled,
  jsonb_build_object(id::text, source_url) AS "OFFICIAL_APPROVED_SOURCES"
FROM snownow_private.official_sources
WHERE resort_id = 11 AND adapter_key = 'mount-racey-html'
  AND source_url = 'https://suntec.yubari-mountracey.com/weather_traffic_test/'
  AND NOT enabled AND access_permission = 'unconfirmed' AND publication_permission = 'unconfirmed';
