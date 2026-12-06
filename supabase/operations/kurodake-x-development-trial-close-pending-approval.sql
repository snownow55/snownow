-- After an approved X trial only. Use snownow-dev (viidjrhaoxcvunbfdbni).
-- Retain the source and attempt history. Close the HP trial separately if it was temporarily opened.
DO $trial$
BEGIN
  IF NOT EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
    OR EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') THEN
    RAISE EXCEPTION 'DEV_KURODAKE_MASTER_MISMATCH';
  END IF;
  UPDATE snownow_private.official_x_sources
    SET enabled = false, access_allowed = false, publication_allowed = false
    WHERE resort_id = 25 AND hp_source_id = 1 AND x_handle = 'rinyu_kurodake'
      AND permission_note = 'snownow-dev: approved Kurodake X single trial only; temporary.'
      AND enabled AND access_allowed AND publication_allowed;
  IF NOT FOUND THEN RAISE EXCEPTION 'X_TRIAL_STATE_MISMATCH'; END IF;
END
$trial$;
