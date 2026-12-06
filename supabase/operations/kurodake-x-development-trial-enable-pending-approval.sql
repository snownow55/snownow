-- FOR FUTURE APPROVAL ONLY. Use snownow-dev (viidjrhaoxcvunbfdbni).
-- Replace only the NULL below after independently verifying @rinyu_kurodake's numeric X ID.
-- A separately approved HP trial must already have saved today's public reading.
DO $trial$
DECLARE
  verified_x_user_id constant text := NULL;
BEGIN
  IF verified_x_user_id IS NULL OR verified_x_user_id !~ '^[1-9][0-9]{0,18}$' THEN
    RAISE EXCEPTION 'VERIFIED_X_USER_ID_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'DEV_KURODAKE_MASTER_MISMATCH';
  END IF;
  PERFORM FROM snownow_private.official_sources
    WHERE id = 1 AND resort_id = 25 AND adapter_key = 'kurodake-html'
      AND source_url = 'https://www.rinyu.co.jp/kurodake/'
      AND enabled AND access_permission = 'allowed' AND publication_permission = 'allowed'
    FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT FROM public.official_morning_conditions v
    WHERE v.resort_id = 25 AND v.source_url = 'https://www.rinyu.co.jp/kurodake/'
      AND v.status = 'success' AND v.new_snow_cm IS NULL AND v.published_at IS NOT NULL
      AND v.observation_date = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
  ) THEN
    RAISE EXCEPTION 'CURRENT_PUBLISHED_HP_WITH_MISSING_SNOW_REQUIRED';
  END IF;
  IF EXISTS (SELECT FROM snownow_private.official_x_sources WHERE resort_id = 25)
    OR EXISTS (SELECT FROM snownow_private.official_x_attempts WHERE resort_id = 25) THEN
    RAISE EXCEPTION 'EXISTING_X_TRIAL_STATE_REQUIRES_REVIEW';
  END IF;
  INSERT INTO snownow_private.official_x_sources
    (resort_id, hp_source_id, x_user_id, x_handle, allowed_fields, access_allowed, publication_allowed, enabled, permission_note)
  VALUES (25, 1, verified_x_user_id, 'rinyu_kurodake', ARRAY['new_snow_cm'], true, true, true,
    'snownow-dev: approved Kurodake X single trial only; temporary.');
END
$trial$;
