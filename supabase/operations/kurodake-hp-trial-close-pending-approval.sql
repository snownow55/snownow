-- After the approved development trial. Check the Dashboard is snownow-dev (viidjrhaoxcvunbfdbni).
-- Retains observations for internal verification while closing the public and acquisition gates.
DO $trial$
BEGIN
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'DEV_KURODAKE_MASTER_MISMATCH';
  END IF;
  UPDATE snownow_private.official_sources
  SET enabled = false, access_permission = 'unconfirmed', publication_permission = 'unconfirmed',
      permission_checked_at = NULL,
      permission_scope = 'snownow-dev only. Prepared for review; live collection and publication not enabled.'
  WHERE id = 1 AND resort_id = 25 AND adapter_key = 'kurodake-html'
    AND source_url = 'https://www.rinyu.co.jp/kurodake/'
    AND enabled AND access_permission = 'allowed' AND publication_permission = 'allowed'
    AND permission_scope = 'snownow-dev: approved Kurodake HP trial only; temporary.';
  IF NOT FOUND THEN RAISE EXCEPTION 'KURODAKE_TRIAL_STATE_MISMATCH'; END IF;
END
$trial$;
