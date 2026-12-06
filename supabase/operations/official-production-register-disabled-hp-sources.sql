-- Run only after explicit approval in the production SQL Editor.
-- Dashboard project ref: rtgqyctqjfoercdymssd (snowviking.jp).
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- Serialize source registration while checking for duplicates. Ordinary reads
-- and the collector's row locks remain compatible with this table lock.
LOCK TABLE snownow_private.official_sources IN SHARE ROW EXCLUSIVE MODE;

DO $register$
DECLARE
  inserted_count integer;
BEGIN
  PERFORM id FROM public.resorts WHERE id IN (4, 11, 26) ORDER BY id FOR SHARE;
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 4 AND name = 'マウントレースイ' AND is_active)
    OR NOT EXISTS (SELECT FROM public.resorts WHERE id = 11 AND name = '札幌国際スキー場' AND is_active)
    OR NOT EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場' AND is_active)
  THEN
    RAISE EXCEPTION 'PRODUCTION_FACILITY_MASTER_MISMATCH';
  END IF;

  IF NOT EXISTS (
    SELECT FROM snownow_private.official_sources
    WHERE id = 1 AND resort_id = 11 AND adapter_key = 'sapporo-kokusai-html'
      AND source_url = 'https://www.sapporo-kokusai.jp/'
      AND enabled AND access_permission = 'allowed' AND publication_permission = 'allowed'
  ) THEN
    RAISE EXCEPTION 'SAPPORO_KOKUSAI_SOURCE_MISMATCH';
  END IF;

  IF EXISTS (SELECT FROM snownow_private.official_sources WHERE resort_id IN (4, 26))
    OR EXISTS (SELECT FROM snownow_private.official_observations WHERE resort_id IN (4, 26))
    OR EXISTS (SELECT FROM public.official_morning_conditions WHERE resort_id IN (4, 26))
  THEN
    RAISE EXCEPTION 'TARGET_STATE_REQUIRES_REVIEW';
  END IF;

  INSERT INTO snownow_private.official_sources
    (resort_id, source_url, adapter_key, enabled, access_permission, publication_permission)
  VALUES
    (26, 'https://www.rinyu.co.jp/kurodake/', 'kurodake-published-html', false, 'unconfirmed', 'unconfirmed'),
    (4, 'https://suntec.yubari-mountracey.com/weather_traffic_test/', 'mount-racey-html', false, 'unconfirmed', 'unconfirmed');

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count <> 2 OR
    (SELECT count(*) FROM snownow_private.official_sources
     WHERE NOT enabled AND access_permission = 'unconfirmed' AND publication_permission = 'unconfirmed'
       AND ((resort_id = 26 AND adapter_key = 'kurodake-published-html' AND source_url = 'https://www.rinyu.co.jp/kurodake/')
         OR (resort_id = 4 AND adapter_key = 'mount-racey-html'
             AND source_url = 'https://suntec.yubari-mountracey.com/weather_traffic_test/'))) <> 2
    OR EXISTS (SELECT FROM public.official_morning_conditions WHERE resort_id IN (4, 26))
  THEN
    RAISE EXCEPTION 'REGISTRATION_VERIFICATION_FAILED';
  END IF;
END
$register$;

COMMIT;

SELECT id AS source_id, resort_id, adapter_key, enabled, access_permission, publication_permission
FROM snownow_private.official_sources
WHERE resort_id IN (4, 26)
ORDER BY resort_id;
