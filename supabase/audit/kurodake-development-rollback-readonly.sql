-- Run in a fresh snownow-dev SQL Editor query (viidjrhaoxcvunbfdbni).
-- SELECT only. This checks for remnants of the three migrations and the disabled source seed.
WITH checked AS (
  SELECT
    EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active)
      AND NOT EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場') AS master_ok,
    EXISTS (SELECT FROM supabase_migrations.schema_migrations WHERE version = '20261120000200')
      AS foundation_recorded,
    ARRAY(SELECT version FROM supabase_migrations.schema_migrations
      WHERE version IN ('20261121000100','20261121000200','20261202000100') ORDER BY version) AS target_history,
    ARRAY(SELECT (p.oid::regprocedure)::text FROM pg_proc p WHERE p.proname IN
      ('get_official_collection_source','store_official_observation','claim_official_x_slot',
       'finish_official_x_slot','revoke_official_x_post') ORDER BY (p.oid::regprocedure)::text) AS target_rpcs,
    EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'snownow_private.official_observations'::regclass
      AND attname = 'reference_url' AND attnum > 0 AND NOT attisdropped) AS reference_url_present,
    ARRAY(SELECT name FROM (VALUES
      ('snownow_private.official_x_sources'), ('snownow_private.official_x_attempts'),
      ('snownow_private.official_x_attempts_day_idx'), ('public.official_x_snowfall')
    ) AS x(name) WHERE to_regclass(name) IS NOT NULL ORDER BY name) AS x_objects,
    (SELECT count(*) FROM snownow_private.official_sources WHERE resort_id = 25) AS kurodake_source_count,
    (SELECT count(*) FROM snownow_private.official_observations WHERE resort_id = 25) AS kurodake_observation_count,
    EXISTS (SELECT FROM pg_class WHERE oid = to_regclass('public.official_morning_conditions')
      AND relowner = 'postgres'::regrole
      AND COALESCE('security_barrier=true' = ANY(reloptions), false)
      AND NOT COALESCE('security_invoker=true' = ANY(reloptions), false)
      AND pg_get_viewdef(oid, false) NOT LIKE '%reference_url%'
      AND pg_get_viewdef(oid, false) NOT LIKE '%access_permission%') AS hp_view_has_baseline_properties
)
SELECT CASE
  WHEN NOT master_ok OR NOT foundation_recorded THEN 'BASELINE_MISMATCH'
  WHEN cardinality(target_history) > 0 OR cardinality(target_rpcs) > 0
    OR reference_url_present OR cardinality(x_objects) > 0
    OR kurodake_source_count > 0 OR kurodake_observation_count > 0 OR NOT hp_view_has_baseline_properties
    THEN 'PARTIAL_OR_ALREADY_APPLIED'
  ELSE 'NO_PARTIAL_APPLY_DETECTED'
END AS status, checked.*
FROM checked;
