-- Production Dashboard only: rtgqyctqjfoercdymssd (snowviking.jp).
-- A single SELECT and result grid. Does not call collector RPCs.
WITH target(resort_name, expected_resort_id, expected_adapter, expected_url) AS (
  VALUES
    ('札幌国際スキー場', 11, 'sapporo-kokusai-html', 'https://www.sapporo-kokusai.jp/'),
    ('大雪山黒岳スキー場', 26, 'kurodake-published-html', 'https://www.rinyu.co.jp/kurodake/'),
    ('マウントレースイ', 4, 'mount-racey-html', 'https://suntec.yubari-mountracey.com/weather_traffic_test/')
), rpc_names(signature, name) AS (
  VALUES
    ('public.get_official_collection_source(bigint)', 'get_official_collection_source'),
    ('public.store_official_observation(bigint,integer,text,text,jsonb)', 'store_official_observation')
), relations(qualified_name) AS (
  VALUES
    ('public.official_morning_conditions'), ('snownow_private.official_sources'),
    ('snownow_private.official_observations'), ('snownow_private.official_observations_id_seq')
), expected_versions(version, scope) AS (
  VALUES ('20261120000200', 'hp_foundation'), ('20261121000100', 'hp_collection'),
    ('20261121000200', 'hp_facility_adapters'), ('20261202000100', 'x_excluded_from_hp_rollout')
), results AS (
  SELECT 1 AS sort_order, 'production_master_check' AS check_name,
    jsonb_agg(jsonb_build_object('facility', t.resort_name, 'expected_id', t.expected_resort_id,
      'id', r.id, 'is_active', r.is_active, 'matches', COALESCE(r.id = t.expected_resort_id AND r.is_active, false))
      ORDER BY t.expected_resort_id) AS result
  FROM target t LEFT JOIN public.resorts r ON r.name = t.resort_name
  UNION ALL
  SELECT 2, 'facility_sources_and_latest_saved',
    jsonb_agg(jsonb_build_object('facility', t.resort_name, 'resort_id', r.id, 'sources', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('source_id', s.id, 'source_url', s.source_url, 'adapter_key', s.adapter_key,
        'matches_adapter_url', s.adapter_key = t.expected_adapter AND s.source_url = t.expected_url,
        'enabled', s.enabled, 'access_permission', s.access_permission,
        'publication_permission', s.publication_permission, 'permission_checked_at', s.permission_checked_at,
        'permission_scope_recorded', btrim(s.permission_scope) <> '',
        'latest', (
          SELECT jsonb_build_object('status', o.status, 'observation_date', o.observation_date,
            'observed_at', o.observed_at, 'published_at', o.published_at, 'fetched_at', o.fetched_at,
            'new_snow_cm', o.new_snow_cm, 'snow_depth_cm', o.snow_depth_cm, 'temperature_c', o.temperature_c,
            'official_snow_quality', o.official_snow_quality, 'failure_code', o.failure_code)
          FROM snownow_private.official_observations o
          WHERE o.source_id = s.id ORDER BY o.fetched_at DESC, o.id DESC LIMIT 1
        )) ORDER BY s.id) FROM snownow_private.official_sources s WHERE s.resort_id = r.id
    ), '[]'::jsonb)) ORDER BY t.expected_resort_id)
  FROM target t LEFT JOIN public.resorts r ON r.name = t.resort_name
  UNION ALL
  SELECT 3, 'public_hp_rows', COALESCE(jsonb_agg(to_jsonb(v) ORDER BY v.resort_id), '[]'::jsonb)
  FROM public.official_morning_conditions v
  JOIN public.resorts r ON r.id = v.resort_id JOIN target t ON t.resort_name = r.name
  UNION ALL
  SELECT 4, 'migration_history',
    jsonb_build_object('recorded_versions', (SELECT jsonb_agg(h.version ORDER BY h.version)
      FROM supabase_migrations.schema_migrations h), 'official', jsonb_agg(jsonb_build_object(
        'version', e.version, 'scope', e.scope, 'recorded', h.version IS NOT NULL, 'name', h.name,
        'statement_count', cardinality(h.statements),
        'recorded_text_sha256', encode(sha256(convert_to(array_to_string(h.statements, E'\n'), 'UTF8')), 'hex'))
      ORDER BY e.version))
  FROM expected_versions e LEFT JOIN supabase_migrations.schema_migrations h ON h.version = e.version
  UNION ALL
  SELECT 5, 'collector_rpcs', jsonb_agg(jsonb_build_object('expected_signature', q.signature,
    'actual_signature', p.oid::regprocedure::text, 'expected_signature_present', COALESCE(p.oid = to_regprocedure(q.signature), false),
    'schema', n.nspname, 'owner', pg_get_userbyid(p.proowner), 'security_definer', p.prosecdef,
    'config', p.proconfig, 'definition_md5', md5(pg_get_functiondef(p.oid)),
    'returns_resort_name', CASE WHEN p.proname = 'get_official_collection_source'
      THEN strpos(p.prosrc, 'resort_name') > 0 END,
    'execute', jsonb_build_object('anon', has_function_privilege('anon', p.oid, 'EXECUTE'),
      'authenticated', has_function_privilege('authenticated', p.oid, 'EXECUTE'),
      'service_role', has_function_privilege('service_role', p.oid, 'EXECUTE')))
    ORDER BY q.signature, n.nspname, p.oid::regprocedure::text)
  FROM rpc_names q LEFT JOIN pg_proc p ON p.proname = q.name AND p.prokind = 'f'
  LEFT JOIN pg_namespace n ON n.oid = p.pronamespace
  UNION ALL
  SELECT 6, 'relations_permissions_rls', jsonb_agg(jsonb_build_object('relation', r.qualified_name,
    'present', c.oid IS NOT NULL, 'owner', pg_get_userbyid(c.relowner), 'options', c.reloptions,
    'rls', c.relrowsecurity, 'force_rls', c.relforcerowsecurity,
    'view_definition_md5', CASE WHEN c.relkind = 'v' THEN md5(pg_get_viewdef(c.oid, false)) END,
    'acl', c.relacl::text[],
    'effective_privileges', CASE WHEN c.relkind <> 'S' THEN (
      SELECT jsonb_object_agg(g.role_name, jsonb_build_object(
        'select', has_table_privilege(g.role_name, c.oid, 'SELECT'),
        'insert', has_table_privilege(g.role_name, c.oid, 'INSERT'),
        'update', has_table_privilege(g.role_name, c.oid, 'UPDATE'),
        'delete', has_table_privilege(g.role_name, c.oid, 'DELETE')))
      FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS g(role_name)
    ) WHEN c.relkind = 'S' THEN jsonb_build_object(
      'service_role_usage', has_sequence_privilege('service_role', c.oid, 'USAGE'),
      'anon_usage', has_sequence_privilege('anon', c.oid, 'USAGE'),
      'authenticated_usage', has_sequence_privilege('authenticated', c.oid, 'USAGE')) END,
    'policies', (SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.policyname), '[]'::jsonb)
      FROM pg_policies p WHERE p.schemaname || '.' || p.tablename = r.qualified_name))
    ORDER BY r.qualified_name)
  FROM relations r LEFT JOIN pg_class c ON c.oid = to_regclass(r.qualified_name)
  UNION ALL
  SELECT 7, 'hp_schema_and_role_indicators', jsonb_build_object(
    'reference_url_present', EXISTS (SELECT FROM pg_attribute
      WHERE attrelid = 'snownow_private.official_observations'::regclass
        AND attname = 'reference_url' AND attnum > 0 AND NOT attisdropped),
    'source_resort_composite_key', EXISTS (SELECT FROM pg_constraint
      WHERE conrelid = 'snownow_private.official_sources'::regclass AND contype IN ('u','p')
        AND pg_get_constraintdef(oid) = 'UNIQUE (id, resort_id)'),
    'private_schema_service_usage', has_schema_privilege('service_role', 'snownow_private', 'USAGE'),
    'private_schema_anon_usage', has_schema_privilege('anon', 'snownow_private', 'USAGE'),
    'private_schema_authenticated_usage', has_schema_privilege('authenticated', 'snownow_private', 'USAGE'),
    'service_can_read_resort_identity', has_column_privilege('service_role','public.resorts','id','SELECT')
      AND has_column_privilege('service_role','public.resorts','name','SELECT')
      AND has_column_privilege('service_role','public.resorts','is_active','SELECT'),
    'service_bypasses_rls', (SELECT rolbypassrls FROM pg_roles WHERE rolname = 'service_role'),
    'x_view_present', to_regclass('public.official_x_snowfall') IS NOT NULL)
  UNION ALL
  SELECT 8, 'event_triggers', COALESCE(jsonb_agg(jsonb_build_object('name', e.evtname, 'event', e.evtevent,
    'enabled', e.evtenabled, 'tags', e.evttags, 'owner', pg_get_userbyid(e.evtowner),
    'handler', e.evtfoid::regprocedure::text, 'handler_owner', pg_get_userbyid(p.proowner),
    'handler_definition_md5', md5(pg_get_functiondef(e.evtfoid))) ORDER BY e.evtname), '[]'::jsonb)
  FROM pg_event_trigger e JOIN pg_proc p ON p.oid = e.evtfoid
)
SELECT check_name, result FROM results ORDER BY sort_order;
