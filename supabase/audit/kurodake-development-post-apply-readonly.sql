-- Run only after approved application in snownow-dev (viidjrhaoxcvunbfdbni).
-- One read-only result grid. The actual collectors are not called here.
WITH expected_versions(version) AS (
  VALUES ('20261120000200'), ('20261121000100'), ('20261121000200'), ('20261202000100')
), expected_functions(signature) AS (
  VALUES ('public.get_official_collection_source(bigint)'),
    ('public.store_official_observation(bigint,integer,text,text,jsonb)'),
    ('public.claim_official_x_slot(integer,bigint)'),
    ('public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric)'),
    ('public.revoke_official_x_post(integer,text)')
), rpc AS (
  SELECT signature, to_regprocedure(signature)::oid AS id FROM expected_functions
), hp AS (
  SELECT id, source_url, adapter_key, enabled, access_permission, publication_permission
  FROM snownow_private.official_sources WHERE resort_id = 25
), kokusai AS (
  SELECT r.id
  FROM public.resorts r
  WHERE r.name = '札幌国際スキー場' AND r.is_active
), checks AS (
  SELECT 1 AS sort_order, 'migration_history' AS check_name,
    NOT EXISTS (SELECT FROM expected_versions e
      WHERE NOT EXISTS (SELECT FROM supabase_migrations.schema_migrations h WHERE h.version = e.version))
    AS passed, NULL::jsonb AS detail
  UNION ALL
  SELECT 2, 'kurodake_hp_source_disabled',
    (SELECT count(*) FROM hp) = 1 AND EXISTS (SELECT FROM hp
      WHERE source_url = 'https://www.rinyu.co.jp/kurodake/' AND adapter_key = 'kurodake-html'
        AND NOT enabled AND access_permission = 'unconfirmed' AND publication_permission = 'unconfirmed'),
    (SELECT jsonb_agg(jsonb_build_object('source_id', id, 'enabled', enabled) ORDER BY id) FROM hp)
  UNION ALL
  SELECT 3, 'rpc_service_only', COALESCE(bool_and(
    id IS NOT NULL AND has_function_privilege('service_role', id, 'EXECUTE')
      AND NOT has_function_privilege('anon', id, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', id, 'EXECUTE')), false), NULL::jsonb
  FROM rpc
  UNION ALL
  SELECT 4, 'x_tables_private_rls_empty',
    (SELECT count(*) = 2 AND bool_and(c.relrowsecurity)
      FROM pg_class c WHERE c.oid IN ('snownow_private.official_x_sources'::regclass,
                                       'snownow_private.official_x_attempts'::regclass))
    AND NOT EXISTS (
      SELECT FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role_name)
      CROSS JOIN (VALUES ('snownow_private.official_x_sources'),
                         ('snownow_private.official_x_attempts')) AS t(table_name)
      WHERE has_table_privilege(r.role_name, t.table_name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'))
    AND NOT EXISTS (SELECT FROM snownow_private.official_x_sources)
    AND NOT EXISTS (SELECT FROM snownow_private.official_x_attempts), NULL::jsonb
  UNION ALL
  SELECT 5, 'public_views_available_and_kurodake_hidden',
    has_table_privilege('anon','public.official_morning_conditions','SELECT')
    AND has_table_privilege('authenticated','public.official_morning_conditions','SELECT')
    AND has_table_privilege('anon','public.official_x_snowfall','SELECT')
    AND has_table_privilege('authenticated','public.official_x_snowfall','SELECT')
    AND NOT EXISTS (SELECT FROM public.official_morning_conditions WHERE resort_id = 25)
    AND NOT EXISTS (SELECT FROM public.official_x_snowfall WHERE resort_id = 25), NULL::jsonb
  UNION ALL
  SELECT 6, 'sapporo_kokusai_source_and_public_status', NULL::boolean,
    jsonb_build_object(
      'source_count', (SELECT count(*) FROM snownow_private.official_sources s JOIN kokusai k ON k.id = s.resort_id),
      'eligible_source_count', (SELECT count(*) FROM snownow_private.official_sources s JOIN kokusai k ON k.id = s.resort_id
        WHERE s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'),
      'public_statuses', (SELECT jsonb_agg(v.status ORDER BY v.status)
        FROM public.official_morning_conditions v JOIN kokusai k ON k.id = v.resort_id))
)
SELECT check_name, passed, detail FROM checks ORDER BY sort_order;
