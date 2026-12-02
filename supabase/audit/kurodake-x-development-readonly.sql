-- Run in snownow-dev only. Verify the dashboard project ref viidjrhaoxcvunbfdbni first.
BEGIN TRANSACTION READ ONLY;
SHOW transaction_read_only;

SELECT id AS resort_id, name, is_active
FROM public.resorts
WHERE id = 25 AND name = '大雪山黒岳スキー場';

SELECT id AS source_id, resort_id, source_url, adapter_key,
       enabled, access_permission, publication_permission
FROM snownow_private.official_sources
WHERE resort_id = 25
ORDER BY id;

WITH matched AS (
  SELECT s.id, s.source_url, s.enabled, s.access_permission, s.publication_permission
  FROM snownow_private.official_sources s
  JOIN public.resorts r ON r.id = s.resort_id
  WHERE r.id = 25 AND r.name = '大雪山黒岳スキー場' AND r.is_active
    AND s.source_url = 'https://www.rinyu.co.jp/kurodake/'
    AND s.adapter_key = 'kurodake-html'
)
SELECT count(*) AS exact_matches,
       CASE WHEN count(*) = 1 THEN jsonb_object_agg(id::text, source_url)::text END
         AS "OFFICIAL_APPROVED_SOURCES",
       coalesce(bool_and(enabled AND access_permission = 'allowed'
                                AND publication_permission = 'allowed'), false)
         AND count(*) = 1 AS source_ready
FROM matched;

SELECT to_regclass('public.official_morning_conditions') IS NOT NULL AS hp_view_present,
       to_regprocedure('public.get_official_collection_source(bigint)') IS NOT NULL AS hp_read_rpc_present,
       to_regprocedure('public.store_official_observation(bigint,integer,text,text,jsonb)') IS NOT NULL AS hp_write_rpc_present,
       EXISTS (
         SELECT FROM pg_constraint
         WHERE conrelid = 'snownow_private.official_sources'::regclass
           AND contype IN ('u','p') AND pg_get_constraintdef(oid) = 'UNIQUE (id, resort_id)'
       ) AS hp_composite_key_present,
       to_regclass('snownow_private.official_x_sources') IS NOT NULL AS x_sources_already_exists,
       to_regclass('snownow_private.official_x_attempts') IS NOT NULL AS x_attempts_already_exists,
       to_regclass('public.official_x_snowfall') IS NOT NULL AS x_view_already_exists,
       to_regprocedure('public.claim_official_x_slot(integer,bigint)') IS NOT NULL AS x_claim_rpc_already_exists,
       to_regprocedure('public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric)') IS NOT NULL AS x_finish_rpc_already_exists,
       to_regprocedure('public.revoke_official_x_post(integer,text)') IS NOT NULL AS x_revoke_rpc_already_exists;

ROLLBACK;
