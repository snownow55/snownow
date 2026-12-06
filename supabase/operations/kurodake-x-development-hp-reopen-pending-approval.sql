-- Only after HP refresh / temporary publication for the X trial is approved.
-- Check the Dashboard is snownow-dev (viidjrhaoxcvunbfdbni).
DO $trial$
BEGIN
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'DEV_KURODAKE_MASTER_MISMATCH';
  END IF;
  IF EXISTS (
    SELECT FROM snownow_private.official_observations o
    WHERE o.source_id = 1 AND o.resort_id = 25 AND o.status = 'success'
      AND o.observation_date = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
      AND o.published_at IS NULL
  ) THEN
    RAISE EXCEPTION 'CURRENT_HP_WITH_UNCONFIRMED_PUBLICATION_REQUIRES_REVIEW';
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
END
$trial$;
