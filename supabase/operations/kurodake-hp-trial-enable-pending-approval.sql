-- After explicit approval only. Check the Dashboard is snownow-dev (viidjrhaoxcvunbfdbni).
-- Enables the development public view for this source during the approved test.
DO $trial$
BEGIN
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'DEV_KURODAKE_MASTER_MISMATCH';
  END IF;
  UPDATE snownow_private.official_sources s
  SET enabled = true, access_permission = 'allowed', publication_permission = 'allowed',
      permission_scope = 'snownow-dev: approved Kurodake HP trial only; temporary.',
      permission_checked_at = statement_timestamp()
  WHERE s.id = 1 AND s.resort_id = 25 AND s.adapter_key = 'kurodake-html'
    AND s.source_url = 'https://www.rinyu.co.jp/kurodake/'
    AND NOT s.enabled AND s.access_permission = 'unconfirmed' AND s.publication_permission = 'unconfirmed'
    AND s.permission_checked_at IS NULL
    AND s.permission_scope = 'snownow-dev only. Prepared for review; live collection and publication not enabled.'
    AND NOT EXISTS (SELECT FROM snownow_private.official_observations o WHERE o.resort_id = 25);
  IF NOT FOUND THEN RAISE EXCEPTION 'KURODAKE_INITIAL_TRIAL_STATE_MISMATCH'; END IF;
END
$trial$;
