BEGIN;
CREATE TABLE snownow_private.bankei_official_sample (
  source_id bigint PRIMARY KEY REFERENCES snownow_private.official_sources(id) ON DELETE CASCADE,
  fetched_at timestamptz NOT NULL,
  temperature numeric,
  depth numeric,
  temperature_current boolean NOT NULL,
  snow_depth_current boolean NOT NULL
);
ALTER TABLE snownow_private.bankei_official_sample ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.bankei_official_sample FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON snownow_private.bankei_official_sample TO service_role;

CREATE FUNCTION public.confirm_bankei_official_sample(
  p_source_id bigint, p_fetched_at timestamptz, p_temperature numeric, p_depth numeric
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE prior snownow_private.bankei_official_sample%ROWTYPE;
DECLARE temperature_current boolean := false;
DECLARE depth_current boolean := false;
BEGIN
  IF p_fetched_at IS NULL OR p_fetched_at > statement_timestamp()
    OR (p_fetched_at AT TIME ZONE 'Asia/Tokyo')::date <> (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
    OR (p_temperature IS NULL AND p_depth IS NULL)
    OR (p_temperature IS NOT NULL AND p_temperature NOT BETWEEN -90 AND 65)
    OR (p_depth IS NOT NULL AND p_depth NOT BETWEEN 0 AND 3000)
  THEN RAISE EXCEPTION 'Invalid Bankei observation'; END IF;

  PERFORM 1 FROM snownow_private.official_sources s
    JOIN public.resorts r ON r.id=s.resort_id
    WHERE s.id=p_source_id AND s.adapter_key='bankei-html' AND s.source_url='https://www.bankei.co.jp/'
      AND r.name='さっぽろばんけい' AND r.is_active
      AND s.enabled AND s.access_permission='allowed' AND s.publication_permission='allowed'
    FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bankei source unavailable'; END IF;

  SELECT * INTO prior FROM snownow_private.bankei_official_sample WHERE source_id=p_source_id;
  IF FOUND AND prior.fetched_at > p_fetched_at THEN
    RETURN jsonb_build_object('temperature_current',false,'snow_depth_current',false);
  END IF;
  IF (prior.fetched_at AT TIME ZONE 'Asia/Tokyo')::date = (p_fetched_at AT TIME ZONE 'Asia/Tokyo')::date THEN
    temperature_current := prior.temperature_current OR coalesce(prior.temperature <> p_temperature, false);
    depth_current := prior.snow_depth_current OR coalesce(prior.depth <> p_depth, false);
    p_temperature := coalesce(p_temperature, prior.temperature);
    p_depth := coalesce(p_depth, prior.depth);
  END IF;
  INSERT INTO snownow_private.bankei_official_sample
  VALUES (p_source_id,p_fetched_at,p_temperature,p_depth,temperature_current,depth_current)
  ON CONFLICT (source_id) DO UPDATE SET fetched_at=excluded.fetched_at,temperature=excluded.temperature,
    depth=excluded.depth,temperature_current=excluded.temperature_current,snow_depth_current=excluded.snow_depth_current;
  RETURN jsonb_build_object('temperature_current',temperature_current,'snow_depth_current',depth_current);
END $$;
REVOKE ALL ON FUNCTION public.confirm_bankei_official_sample(bigint,timestamptz,numeric,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_bankei_official_sample(bigint,timestamptz,numeric,numeric) TO service_role;
COMMIT;
