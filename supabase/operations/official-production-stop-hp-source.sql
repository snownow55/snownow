-- Production only: project rtgqyctqjfoercdymssd (snowviking.jp).
-- Set target_source_id to 2 (Kurodake) or 3 (Mount Racey).
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';

DO $operation$
DECLARE
  target_source_id bigint := NULL;
  affected integer;
BEGIN
  IF target_source_id IS NULL OR target_source_id NOT IN (2, 3) THEN
    RAISE EXCEPTION 'SELECT_SOURCE_2_OR_3';
  END IF;

  UPDATE snownow_private.official_sources AS s
  SET enabled = false, access_permission = 'unconfirmed',
      publication_permission = 'unconfirmed'
  FROM public.resorts AS r
  WHERE s.id = target_source_id AND s.resort_id = r.id
    AND (
      (s.id = 2 AND r.id = 26 AND r.name = '大雪山黒岳スキー場'
        AND s.adapter_key = 'kurodake-published-html' AND s.source_url = 'https://www.rinyu.co.jp/kurodake/')
      OR
      (s.id = 3 AND r.id = 4 AND r.name = 'マウントレースイ'
        AND s.adapter_key = 'mount-racey-html'
        AND s.source_url = 'https://suntec.yubari-mountracey.com/weather_traffic_test/')
    );
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'PRODUCTION_SOURCE_MISMATCH';
  END IF;
  IF EXISTS (SELECT FROM public.official_morning_conditions
             WHERE resort_id = CASE target_source_id WHEN 2 THEN 26 ELSE 4 END) THEN
    RAISE EXCEPTION 'SOURCE_STILL_PUBLIC';
  END IF;
END
$operation$;

COMMIT;
