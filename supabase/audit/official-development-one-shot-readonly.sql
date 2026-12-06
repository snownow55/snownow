-- One read-only result grid for snownow-dev (viidjrhaoxcvunbfdbni).
-- Run before or after an independently approved single collection.
WITH target(resort_id, resort_name, adapter_key, source_url) AS (
  VALUES
    (25, '大雪山黒岳スキー場', 'kurodake-html', 'https://www.rinyu.co.jp/kurodake/'),
    (11, 'マウントレースイ', 'mount-racey-html', 'https://suntec.yubari-mountracey.com/weather_traffic_test/')
), sources AS (
  SELECT t.*, r.id IS NOT NULL AS master_matches,
    s.id AS source_id, s.enabled, s.access_permission, s.publication_permission,
    (SELECT count(*) FROM snownow_private.official_sources WHERE resort_id = t.resort_id) AS facility_source_count
  FROM target t
  LEFT JOIN public.resorts r ON r.id = t.resort_id AND r.name = t.resort_name AND r.is_active
  LEFT JOIN snownow_private.official_sources s ON s.resort_id = t.resort_id
    AND s.source_url = t.source_url AND s.adapter_key = t.adapter_key
)
SELECT s.resort_name, s.master_matches, s.facility_source_count, s.source_id,
  CASE WHEN s.master_matches AND s.facility_source_count = 1 AND s.source_id IS NOT NULL
    THEN jsonb_build_object(s.source_id::text, s.source_url) END AS approved_sources_candidate,
  s.enabled, s.access_permission, s.publication_permission,
  (SELECT to_jsonb(p) - 'resort_id' FROM public.official_morning_conditions p
    WHERE p.resort_id = s.resort_id) AS hp_public,
  (SELECT jsonb_build_object('status', o.status, 'failure_code', o.failure_code,
      'observation_date', o.observation_date, 'observed_at', o.observed_at, 'published_at', o.published_at,
      'fetched_at', o.fetched_at, 'new_snow_cm', o.new_snow_cm, 'snow_depth_cm', o.snow_depth_cm,
      'temperature_c', o.temperature_c, 'official_snow_quality', o.official_snow_quality)
    FROM snownow_private.official_observations o WHERE o.source_id = s.source_id
    ORDER BY o.fetched_at DESC, o.id DESC LIMIT 1) AS hp_latest,
  CASE WHEN s.resort_id = 25 THEN
    (SELECT jsonb_build_object('handle_matches', lower(x.x_handle) = 'rinyu_kurodake',
        'hp_source_matches', x.hp_source_id = s.source_id,
        'enabled', x.enabled, 'access_allowed', x.access_allowed, 'publication_allowed', x.publication_allowed,
        'fields_match', x.allowed_fields = ARRAY['new_snow_cm']::text[])
      FROM snownow_private.official_x_sources x WHERE x.resort_id = s.resort_id)
  END AS x_configuration,
  CASE WHEN s.resort_id = 25 THEN
    (SELECT count(*) FROM snownow_private.official_x_attempts a
      WHERE a.resort_id = s.resort_id AND a.day = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)
  END AS x_attempts_today,
  CASE WHEN s.resort_id = 25 THEN
    (SELECT to_jsonb(x) - 'resort_id' FROM public.official_x_snowfall x WHERE x.resort_id = s.resort_id)
  END AS x_public
FROM sources s
ORDER BY s.resort_id, s.source_id;
