-- Approved HP trial closeout only. Verify snownow-dev (viidjrhaoxcvunbfdbni) in the Dashboard.
-- Retain both information-source records and observations. Restore the temporary permissions.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE snownow_private.official_sources IN SHARE ROW EXCLUSIVE MODE;

DO $trial$
DECLARE
  changed integer;
BEGIN
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR NOT EXISTS (SELECT FROM public.resorts WHERE id = 11 AND name = 'マウントレースイ' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'DEV_MASTER_MISMATCH';
  END IF;
  UPDATE snownow_private.official_sources
    SET enabled = false, access_permission = 'unconfirmed', publication_permission = 'unconfirmed',
        permission_checked_at = NULL,
        permission_scope = CASE WHEN resort_id = 25
          THEN 'snownow-dev only. Prepared for review; live collection and publication not enabled.'
          ELSE 'snownow-dev only. Mount Racey HP trial completed; retained disabled for review.'
        END
    WHERE enabled AND access_permission = 'allowed' AND publication_permission = 'allowed'
      AND (
        (id = 1 AND resort_id = 25 AND adapter_key = 'kurodake-html'
          AND source_url = 'https://www.rinyu.co.jp/kurodake/'
          AND permission_scope = 'snownow-dev: approved Kurodake HP trial only; temporary.')
        OR
        (id = 2 AND resort_id = 11 AND adapter_key = 'mount-racey-html'
          AND source_url = 'https://suntec.yubari-mountracey.com/weather_traffic_test/'
          AND permission_scope = 'snownow-dev: approved Mount Racey HP trial only; no scheduled or production collection.')
      );
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 2 THEN RAISE EXCEPTION 'HP_TRIAL_CLOSE_STATE_MISMATCH'; END IF;
END
$trial$;

COMMIT;

SELECT id AS source_id, resort_id, enabled, access_permission, publication_permission
FROM snownow_private.official_sources
WHERE (id = 1 AND resort_id = 25) OR (id = 2 AND resort_id = 11)
ORDER BY resort_id;
