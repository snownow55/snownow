-- Verify snownow-dev project ref viidjrhaoxcvunbfdbni in the dashboard first.
-- One SELECT so SQL Editor displays every check in a single result grid.
WITH rpc_names AS (
  SELECT n.nspname AS schema_name, p.proname AS name,
         pg_get_function_identity_arguments(p.oid) AS arguments,
         pg_get_function_result(p.oid) AS result_type, p.prosecdef AS security_definer
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.proname IN ('get_official_collection_source','store_official_observation',
                      'claim_official_x_slot','finish_official_x_slot','revoke_official_x_post')
), versions(version) AS (
  VALUES ('20261120000200'), ('20261121000100'), ('20261121000200'), ('20261202000100')
), history AS (
  SELECT v.version, h.name, h.version IS NOT NULL AS recorded
  FROM versions v LEFT JOIN supabase_migrations.schema_migrations h ON h.version = v.version
), sources AS (
  SELECT id AS source_id, resort_id, source_url, adapter_key, enabled,
         access_permission, publication_permission
  FROM snownow_private.official_sources
  WHERE resort_id = 25
), matching AS (
  SELECT source_id, source_url FROM sources
  WHERE source_url = 'https://www.rinyu.co.jp/kurodake/' AND adapter_key = 'kurodake-html'
), checks AS (
  SELECT 1 AS sort_order, 'kurodake_resort' AS check_name, coalesce(
    (SELECT jsonb_agg(jsonb_build_object('resort_id', id, 'name', name, 'is_active', is_active) ORDER BY id)
     FROM public.resorts WHERE name = '大雪山黒岳スキー場'), '[]'::jsonb) AS result
  UNION ALL
  SELECT 2, 'kurodake_sources', coalesce(
    (SELECT jsonb_agg(to_jsonb(s) ORDER BY source_id) FROM sources s), '[]'::jsonb)
  UNION ALL
  SELECT 3, 'approved_sources_candidate',
    (SELECT jsonb_build_object('exact_matches', count(*), 'OFFICIAL_APPROVED_SOURCES',
              CASE WHEN count(*) = 1 THEN jsonb_object_agg(source_id::text, source_url) END)
     FROM matching)
  UNION ALL
  SELECT 4, 'rpc_signatures', coalesce(
    (SELECT jsonb_agg(to_jsonb(r) ORDER BY schema_name, name, arguments) FROM rpc_names r), '[]'::jsonb)
  UNION ALL
  SELECT 5, 'migration_history', (SELECT jsonb_agg(to_jsonb(h) ORDER BY version) FROM history h)
  UNION ALL
  SELECT 6, 'hp_observations_reference_url', coalesce(
    (SELECT jsonb_build_object('exists', true, 'type', format_type(atttypid, atttypmod))
     FROM pg_attribute
     WHERE attrelid = to_regclass('snownow_private.official_observations')
       AND attname = 'reference_url' AND attnum > 0 AND NOT attisdropped),
    jsonb_build_object('exists', false))
  UNION ALL
  SELECT 7, 'hp_view', coalesce(
    (SELECT jsonb_build_object('exists', true, 'owner', relowner::regrole::text, 'options', reloptions)
     FROM pg_class WHERE oid = to_regclass('public.official_morning_conditions')),
    jsonb_build_object('exists', false))
  UNION ALL
  SELECT 8, 'hp_composite_key', to_jsonb(EXISTS (
    SELECT FROM pg_constraint WHERE conrelid = to_regclass('snownow_private.official_sources')
      AND contype IN ('u','p') AND pg_get_constraintdef(oid) = 'UNIQUE (id, resort_id)'))
  UNION ALL
  SELECT 9, 'x_objects', jsonb_build_object(
    'sources', to_regclass('snownow_private.official_x_sources') IS NOT NULL,
    'attempts', to_regclass('snownow_private.official_x_attempts') IS NOT NULL,
    'attempts_day_index', to_regclass('snownow_private.official_x_attempts_day_idx') IS NOT NULL,
    'view', to_regclass('public.official_x_snowfall') IS NOT NULL)
  UNION ALL
  SELECT 10, 'active_event_triggers', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'name', evtname, 'event', evtevent, 'enabled', evtenabled, 'tags', evttags) ORDER BY evtname)
    FROM pg_event_trigger WHERE evtenabled <> 'D'), '[]'::jsonb)
)
SELECT check_name, result FROM checks ORDER BY sort_order;
