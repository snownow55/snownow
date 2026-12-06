-- SNOWNOW-DEV ONLY: viidjrhaoxcvunbfdbni. Confirm the Dashboard URL before running.
-- Run the whole file only after approval. SQL cannot independently attest to the hosted project ref.
-- Assumes the original HP foundation is present and the two HP RPC migrations are absent.
-- Execute DDL as top-level statements inside this one transaction.
-- The X migration's own BEGIN/COMMIT exist only in its canonical history text.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $preflight$
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.resorts WHERE id = 25 AND name = '大雪山黒岳スキー場' AND is_active
  ) OR EXISTS (
    SELECT FROM public.resorts WHERE id = 26 AND name = '大雪山黒岳スキー場'
  ) THEN RAISE EXCEPTION 'DEV_KURODAKE_MASTER_MISMATCH'; END IF;
  IF to_regclass('supabase_migrations.schema_migrations') IS NULL
    OR to_regclass('snownow_private.official_sources') IS NULL
    OR to_regclass('snownow_private.official_observations') IS NULL
    OR to_regclass('public.official_morning_conditions') IS NULL THEN
    RAISE EXCEPTION 'OFFICIAL_FOUNDATION_OBJECTS_MISSING';
  END IF;
END
$preflight$;

LOCK TABLE supabase_migrations.schema_migrations, snownow_private.official_sources,
  snownow_private.official_observations IN SHARE ROW EXCLUSIVE MODE;

DO $guards$
BEGIN
  IF NOT EXISTS (SELECT FROM supabase_migrations.schema_migrations WHERE version = '20261120000200') THEN
    RAISE EXCEPTION 'FOUNDATION_HISTORY_UNCONFIRMED';
  END IF;
  IF EXISTS (SELECT FROM supabase_migrations.schema_migrations
    WHERE version IN ('20261121000100','20261121000200','20261202000100')) THEN
    RAISE EXCEPTION 'OFFICIAL_TARGET_HISTORY_ALREADY_EXISTS';
  END IF;
  -- Inspect by name, including overloads and unexpected schemas; never overwrite them.
  IF EXISTS (SELECT FROM pg_proc WHERE proname IN ('get_official_collection_source',
    'store_official_observation','claim_official_x_slot','finish_official_x_slot','revoke_official_x_post')) THEN
    RAISE EXCEPTION 'OFFICIAL_RPC_NAME_ALREADY_EXISTS';
  END IF;
  IF to_regclass('snownow_private.official_x_sources') IS NOT NULL
    OR to_regclass('snownow_private.official_x_attempts') IS NOT NULL
    OR to_regclass('snownow_private.official_x_attempts_day_idx') IS NOT NULL
    OR to_regclass('public.official_x_snowfall') IS NOT NULL
    OR EXISTS (SELECT FROM pg_attribute
      WHERE attrelid = 'snownow_private.official_observations'::regclass
        AND attname = 'reference_url' AND attnum > 0 AND NOT attisdropped) THEN
    RAISE EXCEPTION 'OFFICIAL_TARGET_SCHEMA_ALREADY_EXISTS';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint
    WHERE conrelid = 'snownow_private.official_sources'::regclass AND contype IN ('u','p')
      AND pg_get_constraintdef(oid) = 'UNIQUE (id, resort_id)')
    OR EXISTS (SELECT FROM pg_class WHERE oid IN ('snownow_private.official_sources'::regclass,
      'snownow_private.official_observations'::regclass) AND NOT relrowsecurity)
    OR NOT has_schema_privilege('service_role', 'snownow_private', 'USAGE')
    OR NOT has_table_privilege('service_role', 'snownow_private.official_sources', 'SELECT')
    OR NOT has_table_privilege('service_role', 'snownow_private.official_sources', 'UPDATE')
    OR NOT has_table_privilege('service_role', 'snownow_private.official_observations', 'SELECT')
    OR NOT has_table_privilege('service_role', 'snownow_private.official_observations', 'INSERT')
    OR NOT has_sequence_privilege('service_role', 'snownow_private.official_observations_id_seq', 'USAGE')
    OR NOT has_table_privilege('anon', 'public.official_morning_conditions', 'SELECT')
    OR NOT has_table_privilege('authenticated', 'public.official_morning_conditions', 'SELECT') THEN
    RAISE EXCEPTION 'OFFICIAL_FOUNDATION_CONSTRAINT_OR_GRANTS_MISMATCH';
  END IF;
  IF EXISTS (SELECT FROM snownow_private.official_sources WHERE resort_id = 25) THEN
    RAISE EXCEPTION 'KURODAKE_SOURCE_ALREADY_EXISTS';
  END IF;
END
$guards$;

-- Parse the original canonical SELECT on this PostgreSQL server before comparing definitions.
CREATE TEMP VIEW kurodake_expected_hp_baseline AS
WITH candidates AS (
 SELECT s.resort_id, o.id, o.observation_date, o.observed_at, o.published_at,
   o.fetched_at, o.location_kind, o.location_name, o.source_url, o.snowfall_period,
   o.status, o.new_snow_cm, o.snow_depth_cm, o.temperature_c, o.official_snow_quality,
   s.source_url AS fallback_url,
   CASE
     WHEN o.id IS NULL THEN 'missing'
     WHEN o.observation_date <> (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
       OR (o.fetched_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
       OR o.fetched_at > statement_timestamp()
       OR o.observed_at > statement_timestamp()
       OR (o.published_at IS NOT NULL AND (
         (o.published_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
         OR o.published_at > statement_timestamp())) THEN 'stale'
     ELSE o.status
   END AS effective_status
 FROM snownow_private.official_sources s
 JOIN public.resorts r ON r.id = s.resort_id AND r.is_active
 LEFT JOIN LATERAL (
   SELECT ob.* FROM snownow_private.official_observations ob
   WHERE ob.source_id = s.id ORDER BY ob.fetched_at DESC, ob.id DESC LIMIT 1
 ) o ON true
 WHERE s.enabled AND s.publication_permission = 'allowed'
   AND r.name <> '和寒東山スキー場'
), chosen AS (
 SELECT DISTINCT ON (resort_id) * FROM candidates
 ORDER BY resort_id,
   CASE WHEN effective_status = 'success' THEN 0 ELSE 1 END,
   CASE location_kind WHEN 'summit' THEN 0 WHEN 'base' THEN 1 ELSE 2 END,
   fetched_at DESC NULLS LAST, id DESC NULLS LAST
)
SELECT resort_id, effective_status AS status,
 CASE WHEN effective_status = 'success' THEN observation_date END AS observation_date,
 CASE WHEN effective_status = 'success' THEN observed_at END AS observed_at,
 CASE WHEN effective_status = 'success' THEN published_at END AS published_at,
 CASE WHEN effective_status = 'success' THEN fetched_at END AS fetched_at,
 CASE WHEN effective_status = 'success' THEN location_kind END AS location_kind,
 CASE WHEN effective_status = 'success' THEN location_name END AS location_name,
 coalesce(source_url, fallback_url) AS source_url,
 CASE WHEN effective_status = 'success' THEN snowfall_period END AS snowfall_period,
 CASE WHEN effective_status = 'success' THEN new_snow_cm END AS new_snow_cm,
 CASE WHEN effective_status = 'success' THEN snow_depth_cm END AS snow_depth_cm,
 CASE WHEN effective_status = 'success' THEN temperature_c END AS temperature_c,
 CASE WHEN effective_status = 'success' THEN official_snow_quality END AS official_snow_quality
FROM chosen;

DO $baseline$
BEGIN
  IF pg_get_viewdef('public.official_morning_conditions'::regclass, false)
     IS DISTINCT FROM pg_get_viewdef('pg_temp.kurodake_expected_hp_baseline'::regclass, false)
     OR NOT EXISTS (SELECT FROM pg_class
       WHERE oid = 'public.official_morning_conditions'::regclass
         AND 'security_barrier=true' = ANY(reloptions)
         AND NOT ('security_invoker=true' = ANY(reloptions))) THEN
    RAISE EXCEPTION 'HP_VIEW_BASELINE_MISMATCH';
  END IF;
END
$baseline$;
DROP VIEW pg_temp.kurodake_expected_hp_baseline;

-- 20261121000100_official_collection.sql SHA-256 56bdd65f00ecf9bb15352d3bb3c3c1e7a5fe031a3320b53fb8a024011d1dfa51
-- Service-only collection against the existing source and observation tables.
CREATE FUNCTION public.get_official_collection_source(p_source_id bigint)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', s.id, 'resort_id', s.resort_id, 'source_url', s.source_url, 'adapter_key', s.adapter_key,
    'enabled', s.enabled, 'access_permission', s.access_permission, 'publication_permission', s.publication_permission
  )
  FROM snownow_private.official_sources s
  WHERE s.id = p_source_id;
$$;

CREATE FUNCTION public.store_official_observation(
  p_source_id bigint, p_resort_id integer, p_source_url text, p_adapter_key text, p_observation jsonb
)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  source snownow_private.official_sources%ROWTYPE;
  incoming snownow_private.official_observations%ROWTYPE;
  latest snownow_private.official_observations%ROWTYPE;
BEGIN
  -- Serialize writes and permission edits for this source. The source configuration
  -- must still match the snapshot taken just before the HTTP request.
  SELECT * INTO source FROM snownow_private.official_sources WHERE id = p_source_id FOR UPDATE;
  IF NOT FOUND OR NOT source.enabled OR source.access_permission <> 'allowed'
      OR source.publication_permission <> 'allowed'
      OR source.resort_id IS DISTINCT FROM p_resort_id
      OR source.source_url IS DISTINCT FROM p_source_url
      OR source.adapter_key IS NULL OR source.adapter_key IS DISTINCT FROM p_adapter_key THEN
    RETURN 'permission_changed';
  END IF;

  incoming := jsonb_populate_record(NULL::snownow_private.official_observations, p_observation);
  incoming.id := NULL;
  incoming.source_id := source.id;
  incoming.resort_id := source.resort_id;
  incoming.source_url := source.source_url;
  IF incoming.fetched_at IS NULL OR incoming.fetched_at > clock_timestamp() + interval '30 seconds'
      OR incoming.observed_at > incoming.fetched_at OR incoming.published_at > incoming.fetched_at
      OR incoming.observation_date IS NULL
      OR incoming.observation_date > (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
      OR (incoming.status = 'success' AND (
        incoming.observation_date <> (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
        OR (incoming.published_at AT TIME ZONE 'Asia/Tokyo')::date <> incoming.observation_date
        OR num_nonnulls(incoming.new_snow_cm, incoming.snow_depth_cm, incoming.temperature_c, incoming.official_snow_quality) = 0
      )) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid official observation';
  END IF;

  SELECT * INTO latest FROM snownow_private.official_observations
  WHERE source_id = source.id AND source_url = source.source_url
  ORDER BY fetched_at DESC, id DESC LIMIT 1;
  IF FOUND THEN
    IF latest.fetched_at > incoming.fetched_at THEN
      RETURN 'superseded';
    END IF;
    IF latest.status = 'success' AND incoming.status = 'success'
        AND coalesce(latest.observed_at, latest.published_at) > coalesce(incoming.observed_at, incoming.published_at) THEN
      RETURN 'superseded';
    END IF;
    IF (to_jsonb(latest) - ARRAY['id', 'fetched_at']) = (to_jsonb(incoming) - ARRAY['id', 'fetched_at']) THEN
      RETURN 'duplicate';
    END IF;
  END IF;

  INSERT INTO snownow_private.official_observations (
    source_id, resort_id, observation_date, observed_at, published_at, fetched_at,
    location_kind, location_name, source_url, snowfall_period, status, new_snow_cm, snow_depth_cm,
    temperature_c, official_snow_quality, failure_code
  ) VALUES (
    incoming.source_id, incoming.resort_id, incoming.observation_date, incoming.observed_at,
    incoming.published_at, incoming.fetched_at, incoming.location_kind, incoming.location_name, incoming.source_url,
    incoming.snowfall_period, incoming.status, incoming.new_snow_cm, incoming.snow_depth_cm,
    incoming.temperature_c, incoming.official_snow_quality, incoming.failure_code
  );
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.get_official_collection_source(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_official_collection_source(bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) TO service_role;

-- Drop neither the existing view nor its ACL. Hide revoked sources and observations
-- from a URL that is no longer registered for that source.
CREATE OR REPLACE VIEW public.official_morning_conditions WITH (security_barrier = true) AS
WITH candidates AS (
 SELECT s.resort_id, o.id, o.observation_date, o.observed_at, o.published_at,
   o.fetched_at, o.location_kind, o.location_name, o.source_url, o.snowfall_period,
   o.status, o.new_snow_cm, o.snow_depth_cm, o.temperature_c, o.official_snow_quality,
   s.source_url AS fallback_url,
   CASE
     WHEN o.id IS NULL THEN 'missing'
     WHEN o.observation_date <> (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
       OR (o.fetched_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
       OR o.fetched_at > statement_timestamp()
       OR o.observed_at > statement_timestamp()
       OR (o.published_at IS NOT NULL AND (
         (o.published_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
         OR o.published_at > statement_timestamp())) THEN 'stale'
     ELSE o.status
   END AS effective_status
 FROM snownow_private.official_sources s
 JOIN public.resorts r ON r.id = s.resort_id AND r.is_active
 LEFT JOIN LATERAL (
   SELECT ob.* FROM snownow_private.official_observations ob
   WHERE ob.source_id = s.id AND ob.source_url = s.source_url ORDER BY ob.fetched_at DESC, ob.id DESC LIMIT 1
 ) o ON true
 WHERE s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
   AND r.name <> '和寒東山スキー場'
), chosen AS (
 SELECT DISTINCT ON (resort_id) * FROM candidates
 ORDER BY resort_id,
   CASE WHEN effective_status = 'success' THEN 0 ELSE 1 END,
   CASE location_kind WHEN 'summit' THEN 0 WHEN 'base' THEN 1 ELSE 2 END,
   fetched_at DESC NULLS LAST, id DESC NULLS LAST
)
SELECT resort_id, effective_status AS status,
 CASE WHEN effective_status = 'success' THEN observation_date END AS observation_date,
 CASE WHEN effective_status = 'success' THEN observed_at END AS observed_at,
 CASE WHEN effective_status = 'success' THEN published_at END AS published_at,
 CASE WHEN effective_status = 'success' THEN fetched_at END AS fetched_at,
 CASE WHEN effective_status = 'success' THEN location_kind END AS location_kind,
 CASE WHEN effective_status = 'success' THEN location_name END AS location_name,
 coalesce(source_url, fallback_url) AS source_url,
 CASE WHEN effective_status = 'success' THEN snowfall_period END AS snowfall_period,
 CASE WHEN effective_status = 'success' THEN new_snow_cm END AS new_snow_cm,
 CASE WHEN effective_status = 'success' THEN snow_depth_cm END AS snow_depth_cm,
 CASE WHEN effective_status = 'success' THEN temperature_c END AS temperature_c,
 CASE WHEN effective_status = 'success' THEN official_snow_quality END AS official_snow_quality
FROM chosen;

-- Keep the canonical migration text in history. Only normalize the transport line endings.
INSERT INTO supabase_migrations.schema_migrations(version, name, statements)
VALUES ('20261121000100', 'official_collection', ARRAY[
  replace($migration_history$-- Service-only collection against the existing source and observation tables.
CREATE FUNCTION public.get_official_collection_source(p_source_id bigint)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', s.id, 'resort_id', s.resort_id, 'source_url', s.source_url, 'adapter_key', s.adapter_key,
    'enabled', s.enabled, 'access_permission', s.access_permission, 'publication_permission', s.publication_permission
  )
  FROM snownow_private.official_sources s
  WHERE s.id = p_source_id;
$$;

CREATE FUNCTION public.store_official_observation(
  p_source_id bigint, p_resort_id integer, p_source_url text, p_adapter_key text, p_observation jsonb
)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  source snownow_private.official_sources%ROWTYPE;
  incoming snownow_private.official_observations%ROWTYPE;
  latest snownow_private.official_observations%ROWTYPE;
BEGIN
  -- Serialize writes and permission edits for this source. The source configuration
  -- must still match the snapshot taken just before the HTTP request.
  SELECT * INTO source FROM snownow_private.official_sources WHERE id = p_source_id FOR UPDATE;
  IF NOT FOUND OR NOT source.enabled OR source.access_permission <> 'allowed'
      OR source.publication_permission <> 'allowed'
      OR source.resort_id IS DISTINCT FROM p_resort_id
      OR source.source_url IS DISTINCT FROM p_source_url
      OR source.adapter_key IS NULL OR source.adapter_key IS DISTINCT FROM p_adapter_key THEN
    RETURN 'permission_changed';
  END IF;

  incoming := jsonb_populate_record(NULL::snownow_private.official_observations, p_observation);
  incoming.id := NULL;
  incoming.source_id := source.id;
  incoming.resort_id := source.resort_id;
  incoming.source_url := source.source_url;
  IF incoming.fetched_at IS NULL OR incoming.fetched_at > clock_timestamp() + interval '30 seconds'
      OR incoming.observed_at > incoming.fetched_at OR incoming.published_at > incoming.fetched_at
      OR incoming.observation_date IS NULL
      OR incoming.observation_date > (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
      OR (incoming.status = 'success' AND (
        incoming.observation_date <> (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
        OR (incoming.published_at AT TIME ZONE 'Asia/Tokyo')::date <> incoming.observation_date
        OR num_nonnulls(incoming.new_snow_cm, incoming.snow_depth_cm, incoming.temperature_c, incoming.official_snow_quality) = 0
      )) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid official observation';
  END IF;

  SELECT * INTO latest FROM snownow_private.official_observations
  WHERE source_id = source.id AND source_url = source.source_url
  ORDER BY fetched_at DESC, id DESC LIMIT 1;
  IF FOUND THEN
    IF latest.fetched_at > incoming.fetched_at THEN
      RETURN 'superseded';
    END IF;
    IF latest.status = 'success' AND incoming.status = 'success'
        AND coalesce(latest.observed_at, latest.published_at) > coalesce(incoming.observed_at, incoming.published_at) THEN
      RETURN 'superseded';
    END IF;
    IF (to_jsonb(latest) - ARRAY['id', 'fetched_at']) = (to_jsonb(incoming) - ARRAY['id', 'fetched_at']) THEN
      RETURN 'duplicate';
    END IF;
  END IF;

  INSERT INTO snownow_private.official_observations (
    source_id, resort_id, observation_date, observed_at, published_at, fetched_at,
    location_kind, location_name, source_url, snowfall_period, status, new_snow_cm, snow_depth_cm,
    temperature_c, official_snow_quality, failure_code
  ) VALUES (
    incoming.source_id, incoming.resort_id, incoming.observation_date, incoming.observed_at,
    incoming.published_at, incoming.fetched_at, incoming.location_kind, incoming.location_name, incoming.source_url,
    incoming.snowfall_period, incoming.status, incoming.new_snow_cm, incoming.snow_depth_cm,
    incoming.temperature_c, incoming.official_snow_quality, incoming.failure_code
  );
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.get_official_collection_source(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_official_collection_source(bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) TO service_role;

-- Drop neither the existing view nor its ACL. Hide revoked sources and observations
-- from a URL that is no longer registered for that source.
CREATE OR REPLACE VIEW public.official_morning_conditions WITH (security_barrier = true) AS
WITH candidates AS (
 SELECT s.resort_id, o.id, o.observation_date, o.observed_at, o.published_at,
   o.fetched_at, o.location_kind, o.location_name, o.source_url, o.snowfall_period,
   o.status, o.new_snow_cm, o.snow_depth_cm, o.temperature_c, o.official_snow_quality,
   s.source_url AS fallback_url,
   CASE
     WHEN o.id IS NULL THEN 'missing'
     WHEN o.observation_date <> (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
       OR (o.fetched_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
       OR o.fetched_at > statement_timestamp()
       OR o.observed_at > statement_timestamp()
       OR (o.published_at IS NOT NULL AND (
         (o.published_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
         OR o.published_at > statement_timestamp())) THEN 'stale'
     ELSE o.status
   END AS effective_status
 FROM snownow_private.official_sources s
 JOIN public.resorts r ON r.id = s.resort_id AND r.is_active
 LEFT JOIN LATERAL (
   SELECT ob.* FROM snownow_private.official_observations ob
   WHERE ob.source_id = s.id AND ob.source_url = s.source_url ORDER BY ob.fetched_at DESC, ob.id DESC LIMIT 1
 ) o ON true
 WHERE s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
   AND r.name <> '和寒東山スキー場'
), chosen AS (
 SELECT DISTINCT ON (resort_id) * FROM candidates
 ORDER BY resort_id,
   CASE WHEN effective_status = 'success' THEN 0 ELSE 1 END,
   CASE location_kind WHEN 'summit' THEN 0 WHEN 'base' THEN 1 ELSE 2 END,
   fetched_at DESC NULLS LAST, id DESC NULLS LAST
)
SELECT resort_id, effective_status AS status,
 CASE WHEN effective_status = 'success' THEN observation_date END AS observation_date,
 CASE WHEN effective_status = 'success' THEN observed_at END AS observed_at,
 CASE WHEN effective_status = 'success' THEN published_at END AS published_at,
 CASE WHEN effective_status = 'success' THEN fetched_at END AS fetched_at,
 CASE WHEN effective_status = 'success' THEN location_kind END AS location_kind,
 CASE WHEN effective_status = 'success' THEN location_name END AS location_name,
 coalesce(source_url, fallback_url) AS source_url,
 CASE WHEN effective_status = 'success' THEN snowfall_period END AS snowfall_period,
 CASE WHEN effective_status = 'success' THEN new_snow_cm END AS new_snow_cm,
 CASE WHEN effective_status = 'success' THEN snow_depth_cm END AS snow_depth_cm,
 CASE WHEN effective_status = 'success' THEN temperature_c END AS temperature_c,
 CASE WHEN effective_status = 'success' THEN official_snow_quality END AS official_snow_quality
FROM chosen;
$migration_history$, chr(13) || chr(10), chr(10))
]);

-- 20261121000200_official_facility_adapters.sql SHA-256 50dcade4b214823bd7fd9c57278386f11bbb72cfd24ef1ae37a938ff38acfd44
-- Preserve the approved fetch endpoint separately from an RSS item permalink.
ALTER TABLE snownow_private.official_observations ADD COLUMN reference_url text;

-- Resolve existing facility IDs via the active master. The grant is read-only.
GRANT SELECT (id, name, is_active) ON public.resorts TO service_role;

CREATE OR REPLACE FUNCTION public.get_official_collection_source(p_source_id bigint)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', s.id, 'resort_id', s.resort_id, 'resort_name', r.name, 'source_url', s.source_url, 'adapter_key', s.adapter_key,
    'enabled', s.enabled, 'access_permission', s.access_permission, 'publication_permission', s.publication_permission
  )
  FROM snownow_private.official_sources s
  JOIN public.resorts r ON r.id = s.resort_id AND r.is_active
  WHERE s.id = p_source_id;
$$;

CREATE OR REPLACE FUNCTION public.store_official_observation(
  p_source_id bigint, p_resort_id integer, p_source_url text, p_adapter_key text, p_observation jsonb
)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  source snownow_private.official_sources%ROWTYPE;
  incoming snownow_private.official_observations%ROWTYPE;
  latest snownow_private.official_observations%ROWTYPE;
BEGIN
  -- Serialize writes and permission edits for this source. The source configuration
  -- must still match the snapshot taken just before the HTTP request.
  SELECT * INTO source FROM snownow_private.official_sources WHERE id = p_source_id FOR UPDATE;
  IF NOT FOUND OR NOT source.enabled OR source.access_permission <> 'allowed'
      OR source.publication_permission <> 'allowed'
      OR source.resort_id IS DISTINCT FROM p_resort_id
      OR source.source_url IS DISTINCT FROM p_source_url
      OR source.adapter_key IS NULL OR source.adapter_key IS DISTINCT FROM p_adapter_key THEN
    RETURN 'permission_changed';
  END IF;

  incoming := jsonb_populate_record(NULL::snownow_private.official_observations, p_observation);
  incoming.id := NULL;
  IF incoming.reference_url IS NOT NULL AND (
    source.adapter_key NOT IN ('kitanaganuma-rss', 'horotachi-rss')
    OR incoming.status IS DISTINCT FROM 'success'
    OR length(incoming.reference_url) > 2048
    OR incoming.reference_url !~ '^https://[^[:space:]#]+$'
    OR substring(incoming.reference_url FROM '^https://[^/?#]+') IS DISTINCT FROM
       substring(source.source_url FROM '^https://[^/?#]+')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid official article reference';
  END IF;
  incoming.source_id := source.id;
  incoming.resort_id := source.resort_id;
  incoming.source_url := source.source_url;
  IF incoming.fetched_at IS NULL OR incoming.fetched_at > clock_timestamp() + interval '30 seconds'
      OR incoming.observed_at > incoming.fetched_at OR incoming.published_at > incoming.fetched_at
      OR incoming.observation_date IS NULL
      OR incoming.observation_date > (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
      OR (incoming.status = 'success' AND (
        incoming.observation_date <> (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
        OR (incoming.published_at AT TIME ZONE 'Asia/Tokyo')::date <> incoming.observation_date
        OR num_nonnulls(incoming.new_snow_cm, incoming.snow_depth_cm, incoming.temperature_c, incoming.official_snow_quality) = 0
      )) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid official observation';
  END IF;

  SELECT * INTO latest FROM snownow_private.official_observations
  WHERE source_id = source.id AND source_url = source.source_url
  ORDER BY fetched_at DESC, id DESC LIMIT 1;
  IF FOUND THEN
    IF latest.fetched_at > incoming.fetched_at THEN
      RETURN 'superseded';
    END IF;
    IF latest.status = 'success' AND incoming.status = 'success'
        AND coalesce(latest.observed_at, latest.published_at) > coalesce(incoming.observed_at, incoming.published_at) THEN
      RETURN 'superseded';
    END IF;
    IF (to_jsonb(latest) - ARRAY['id', 'fetched_at']) = (to_jsonb(incoming) - ARRAY['id', 'fetched_at']) THEN
      RETURN 'duplicate';
    END IF;
  END IF;

  INSERT INTO snownow_private.official_observations (
    source_id, resort_id, observation_date, observed_at, published_at, fetched_at,
    location_kind, location_name, source_url, snowfall_period, status, new_snow_cm, snow_depth_cm,
    temperature_c, official_snow_quality, failure_code, reference_url
  ) VALUES (
    incoming.source_id, incoming.resort_id, incoming.observation_date, incoming.observed_at,
    incoming.published_at, incoming.fetched_at, incoming.location_kind, incoming.location_name, incoming.source_url,
    incoming.snowfall_period, incoming.status, incoming.new_snow_cm, incoming.snow_depth_cm,
    incoming.temperature_c, incoming.official_snow_quality, incoming.failure_code, incoming.reference_url
  );
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.get_official_collection_source(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_official_collection_source(bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) TO service_role;

-- Drop neither the existing view nor its ACL. Hide revoked sources and observations
-- from a URL that is no longer registered for that source.
CREATE OR REPLACE VIEW public.official_morning_conditions WITH (security_barrier = true) AS
WITH candidates AS (
 SELECT s.resort_id, o.id, o.observation_date, o.observed_at, o.published_at,
   o.fetched_at, o.location_kind, o.location_name, o.source_url, o.reference_url, o.snowfall_period,
   o.status, o.new_snow_cm, o.snow_depth_cm, o.temperature_c, o.official_snow_quality,
   s.source_url AS fallback_url,
   CASE
     WHEN o.id IS NULL THEN 'missing'
     WHEN o.observation_date <> (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
       OR (o.fetched_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
       OR o.fetched_at > statement_timestamp()
       OR o.observed_at > statement_timestamp()
       OR (o.published_at IS NOT NULL AND (
         (o.published_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
         OR o.published_at > statement_timestamp())) THEN 'stale'
     ELSE o.status
   END AS effective_status
 FROM snownow_private.official_sources s
 JOIN public.resorts r ON r.id = s.resort_id AND r.is_active
 LEFT JOIN LATERAL (
   SELECT ob.* FROM snownow_private.official_observations ob
   WHERE ob.source_id = s.id AND ob.source_url = s.source_url ORDER BY ob.fetched_at DESC, ob.id DESC LIMIT 1
 ) o ON true
 WHERE s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
   AND r.name <> '和寒東山スキー場'
), chosen AS (
 SELECT DISTINCT ON (resort_id) * FROM candidates
 ORDER BY resort_id,
   CASE WHEN effective_status = 'success' THEN 0 ELSE 1 END,
   CASE location_kind WHEN 'summit' THEN 0 WHEN 'base' THEN 1 ELSE 2 END,
   fetched_at DESC NULLS LAST, id DESC NULLS LAST
)
SELECT resort_id, effective_status AS status,
 CASE WHEN effective_status = 'success' THEN observation_date END AS observation_date,
 CASE WHEN effective_status = 'success' THEN observed_at END AS observed_at,
 CASE WHEN effective_status = 'success' THEN published_at END AS published_at,
 CASE WHEN effective_status = 'success' THEN fetched_at END AS fetched_at,
 CASE WHEN effective_status = 'success' THEN location_kind END AS location_kind,
 CASE WHEN effective_status = 'success' THEN location_name END AS location_name,
 coalesce(CASE WHEN effective_status = 'success' THEN reference_url END, source_url, fallback_url) AS source_url,
 CASE WHEN effective_status = 'success' THEN snowfall_period END AS snowfall_period,
 CASE WHEN effective_status = 'success' THEN new_snow_cm END AS new_snow_cm,
 CASE WHEN effective_status = 'success' THEN snow_depth_cm END AS snow_depth_cm,
 CASE WHEN effective_status = 'success' THEN temperature_c END AS temperature_c,
 CASE WHEN effective_status = 'success' THEN official_snow_quality END AS official_snow_quality
FROM chosen;

-- Keep the canonical migration text in history. Only normalize the transport line endings.
INSERT INTO supabase_migrations.schema_migrations(version, name, statements)
VALUES ('20261121000200', 'official_facility_adapters', ARRAY[
  replace($migration_history$-- Preserve the approved fetch endpoint separately from an RSS item permalink.
ALTER TABLE snownow_private.official_observations ADD COLUMN reference_url text;

-- Resolve existing facility IDs via the active master. The grant is read-only.
GRANT SELECT (id, name, is_active) ON public.resorts TO service_role;

CREATE OR REPLACE FUNCTION public.get_official_collection_source(p_source_id bigint)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', s.id, 'resort_id', s.resort_id, 'resort_name', r.name, 'source_url', s.source_url, 'adapter_key', s.adapter_key,
    'enabled', s.enabled, 'access_permission', s.access_permission, 'publication_permission', s.publication_permission
  )
  FROM snownow_private.official_sources s
  JOIN public.resorts r ON r.id = s.resort_id AND r.is_active
  WHERE s.id = p_source_id;
$$;

CREATE OR REPLACE FUNCTION public.store_official_observation(
  p_source_id bigint, p_resort_id integer, p_source_url text, p_adapter_key text, p_observation jsonb
)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  source snownow_private.official_sources%ROWTYPE;
  incoming snownow_private.official_observations%ROWTYPE;
  latest snownow_private.official_observations%ROWTYPE;
BEGIN
  -- Serialize writes and permission edits for this source. The source configuration
  -- must still match the snapshot taken just before the HTTP request.
  SELECT * INTO source FROM snownow_private.official_sources WHERE id = p_source_id FOR UPDATE;
  IF NOT FOUND OR NOT source.enabled OR source.access_permission <> 'allowed'
      OR source.publication_permission <> 'allowed'
      OR source.resort_id IS DISTINCT FROM p_resort_id
      OR source.source_url IS DISTINCT FROM p_source_url
      OR source.adapter_key IS NULL OR source.adapter_key IS DISTINCT FROM p_adapter_key THEN
    RETURN 'permission_changed';
  END IF;

  incoming := jsonb_populate_record(NULL::snownow_private.official_observations, p_observation);
  incoming.id := NULL;
  IF incoming.reference_url IS NOT NULL AND (
    source.adapter_key NOT IN ('kitanaganuma-rss', 'horotachi-rss')
    OR incoming.status IS DISTINCT FROM 'success'
    OR length(incoming.reference_url) > 2048
    OR incoming.reference_url !~ '^https://[^[:space:]#]+$'
    OR substring(incoming.reference_url FROM '^https://[^/?#]+') IS DISTINCT FROM
       substring(source.source_url FROM '^https://[^/?#]+')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid official article reference';
  END IF;
  incoming.source_id := source.id;
  incoming.resort_id := source.resort_id;
  incoming.source_url := source.source_url;
  IF incoming.fetched_at IS NULL OR incoming.fetched_at > clock_timestamp() + interval '30 seconds'
      OR incoming.observed_at > incoming.fetched_at OR incoming.published_at > incoming.fetched_at
      OR incoming.observation_date IS NULL
      OR incoming.observation_date > (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
      OR (incoming.status = 'success' AND (
        incoming.observation_date <> (incoming.fetched_at AT TIME ZONE 'Asia/Tokyo')::date
        OR (incoming.published_at AT TIME ZONE 'Asia/Tokyo')::date <> incoming.observation_date
        OR num_nonnulls(incoming.new_snow_cm, incoming.snow_depth_cm, incoming.temperature_c, incoming.official_snow_quality) = 0
      )) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid official observation';
  END IF;

  SELECT * INTO latest FROM snownow_private.official_observations
  WHERE source_id = source.id AND source_url = source.source_url
  ORDER BY fetched_at DESC, id DESC LIMIT 1;
  IF FOUND THEN
    IF latest.fetched_at > incoming.fetched_at THEN
      RETURN 'superseded';
    END IF;
    IF latest.status = 'success' AND incoming.status = 'success'
        AND coalesce(latest.observed_at, latest.published_at) > coalesce(incoming.observed_at, incoming.published_at) THEN
      RETURN 'superseded';
    END IF;
    IF (to_jsonb(latest) - ARRAY['id', 'fetched_at']) = (to_jsonb(incoming) - ARRAY['id', 'fetched_at']) THEN
      RETURN 'duplicate';
    END IF;
  END IF;

  INSERT INTO snownow_private.official_observations (
    source_id, resort_id, observation_date, observed_at, published_at, fetched_at,
    location_kind, location_name, source_url, snowfall_period, status, new_snow_cm, snow_depth_cm,
    temperature_c, official_snow_quality, failure_code, reference_url
  ) VALUES (
    incoming.source_id, incoming.resort_id, incoming.observation_date, incoming.observed_at,
    incoming.published_at, incoming.fetched_at, incoming.location_kind, incoming.location_name, incoming.source_url,
    incoming.snowfall_period, incoming.status, incoming.new_snow_cm, incoming.snow_depth_cm,
    incoming.temperature_c, incoming.official_snow_quality, incoming.failure_code, incoming.reference_url
  );
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.get_official_collection_source(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_official_collection_source(bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.store_official_observation(bigint, integer, text, text, jsonb) TO service_role;

-- Drop neither the existing view nor its ACL. Hide revoked sources and observations
-- from a URL that is no longer registered for that source.
CREATE OR REPLACE VIEW public.official_morning_conditions WITH (security_barrier = true) AS
WITH candidates AS (
 SELECT s.resort_id, o.id, o.observation_date, o.observed_at, o.published_at,
   o.fetched_at, o.location_kind, o.location_name, o.source_url, o.reference_url, o.snowfall_period,
   o.status, o.new_snow_cm, o.snow_depth_cm, o.temperature_c, o.official_snow_quality,
   s.source_url AS fallback_url,
   CASE
     WHEN o.id IS NULL THEN 'missing'
     WHEN o.observation_date <> (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
       OR (o.fetched_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
       OR o.fetched_at > statement_timestamp()
       OR o.observed_at > statement_timestamp()
       OR (o.published_at IS NOT NULL AND (
         (o.published_at AT TIME ZONE 'Asia/Tokyo')::date <> o.observation_date
         OR o.published_at > statement_timestamp())) THEN 'stale'
     ELSE o.status
   END AS effective_status
 FROM snownow_private.official_sources s
 JOIN public.resorts r ON r.id = s.resort_id AND r.is_active
 LEFT JOIN LATERAL (
   SELECT ob.* FROM snownow_private.official_observations ob
   WHERE ob.source_id = s.id AND ob.source_url = s.source_url ORDER BY ob.fetched_at DESC, ob.id DESC LIMIT 1
 ) o ON true
 WHERE s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
   AND r.name <> '和寒東山スキー場'
), chosen AS (
 SELECT DISTINCT ON (resort_id) * FROM candidates
 ORDER BY resort_id,
   CASE WHEN effective_status = 'success' THEN 0 ELSE 1 END,
   CASE location_kind WHEN 'summit' THEN 0 WHEN 'base' THEN 1 ELSE 2 END,
   fetched_at DESC NULLS LAST, id DESC NULLS LAST
)
SELECT resort_id, effective_status AS status,
 CASE WHEN effective_status = 'success' THEN observation_date END AS observation_date,
 CASE WHEN effective_status = 'success' THEN observed_at END AS observed_at,
 CASE WHEN effective_status = 'success' THEN published_at END AS published_at,
 CASE WHEN effective_status = 'success' THEN fetched_at END AS fetched_at,
 CASE WHEN effective_status = 'success' THEN location_kind END AS location_kind,
 CASE WHEN effective_status = 'success' THEN location_name END AS location_name,
 coalesce(CASE WHEN effective_status = 'success' THEN reference_url END, source_url, fallback_url) AS source_url,
 CASE WHEN effective_status = 'success' THEN snowfall_period END AS snowfall_period,
 CASE WHEN effective_status = 'success' THEN new_snow_cm END AS new_snow_cm,
 CASE WHEN effective_status = 'success' THEN snow_depth_cm END AS snow_depth_cm,
 CASE WHEN effective_status = 'success' THEN temperature_c END AS temperature_c,
 CASE WHEN effective_status = 'success' THEN official_snow_quality END AS official_snow_quality
FROM chosen;
$migration_history$, chr(13) || chr(10), chr(10))
]);

-- 20261202000100_official_x_supplements.sql SHA-256 02cc25dd41330db995ffac369b49a2ea7c43caeb7b9a5dd720a0ce19ac11dd8f
-- Optional supplement. No facility seeds, existing-view replacements, grants to writes by public roles, or cron.

CREATE TABLE snownow_private.official_x_sources (
  resort_id integer PRIMARY KEY,
  hp_source_id bigint NOT NULL,
  x_user_id text NOT NULL CHECK (x_user_id ~ '^[1-9][0-9]{0,18}$'),
  x_handle text NOT NULL CHECK (x_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  allowed_fields text[] NOT NULL DEFAULT '{}' CHECK (allowed_fields <@ ARRAY['new_snow_cm']::text[]),
  access_allowed boolean NOT NULL DEFAULT false,
  publication_allowed boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT false,
  permission_note text NOT NULL DEFAULT '',
  FOREIGN KEY (hp_source_id, resort_id) REFERENCES snownow_private.official_sources(id, resort_id),
  CHECK (NOT enabled OR length(btrim(permission_note)) > 0)
);

CREATE TABLE snownow_private.official_x_attempts (
  resort_id integer NOT NULL REFERENCES snownow_private.official_x_sources(resort_id),
  day date NOT NULL,
  slot time NOT NULL CHECK (slot IN ('07:35','08:15','08:45')),
  claimed_at timestamptz NOT NULL,
  claimed_hp_source_id bigint NOT NULL,
  claimed_x_user_id text NOT NULL,
  claimed_x_handle text NOT NULL,
  finished_at timestamptz,
  accepted_publication_at timestamptz,
  revoked boolean NOT NULL DEFAULT false,
  post_id text CHECK (post_id ~ '^[1-9][0-9]{0,18}$'),
  published_at timestamptz,
  value_cm numeric(6,2) CHECK (value_cm BETWEEN 0 AND 1000),
  PRIMARY KEY (resort_id, day, slot),
  CHECK ((post_id IS NULL AND published_at IS NULL AND value_cm IS NULL)
      OR (post_id IS NOT NULL AND published_at IS NOT NULL AND value_cm IS NOT NULL AND finished_at IS NOT NULL)),
  CHECK ((claimed_at AT TIME ZONE 'Asia/Tokyo')::date = day),
  CHECK (published_at IS NULL OR ((published_at AT TIME ZONE 'Asia/Tokyo')::date = day AND published_at <= finished_at))
);
CREATE INDEX official_x_attempts_day_idx ON snownow_private.official_x_attempts(day);
ALTER TABLE snownow_private.official_x_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.official_x_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.official_x_sources, snownow_private.official_x_attempts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_official_x_slot(p_resort_id integer, p_hp_source_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_at timestamptz := statement_timestamp();
  jst timestamp := current_at AT TIME ZONE 'Asia/Tokyo';
  allowed_slot time;
  cfg snownow_private.official_x_sources%ROWTYPE;
  previous_at timestamptz;
  revoked_through timestamptz;
BEGIN
  SELECT slot INTO allowed_slot FROM unnest(ARRAY['07:35','08:15','08:45']::time[]) slot
  WHERE jst::time >= slot AND jst::time < slot + interval '20 minutes';
  IF allowed_slot IS NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO cfg FROM snownow_private.official_x_sources x
    JOIN snownow_private.official_sources s ON s.id = x.hp_source_id AND s.resort_id = x.resort_id
    JOIN public.official_morning_conditions b ON b.resort_id = x.resort_id AND b.source_url = s.source_url
    WHERE x.resort_id = p_resort_id AND x.hp_source_id = p_hp_source_id
      AND x.enabled AND x.access_allowed AND x.publication_allowed AND 'new_snow_cm' = ANY(x.allowed_fields)
      AND s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
      AND b.status IN ('success','missing') AND b.new_snow_cm IS NULL
    FOR UPDATE OF x;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Serialize the global budget check. The unique key also prevents per-facility replays.
  PERFORM pg_advisory_xact_lock(20261202, 1);
  IF (SELECT count(*) FROM snownow_private.official_x_attempts WHERE day = jst::date) >= 12 THEN RETURN NULL; END IF;
  INSERT INTO snownow_private.official_x_attempts
    (resort_id, day, slot, claimed_at, claimed_hp_source_id, claimed_x_user_id, claimed_x_handle)
    VALUES (cfg.resort_id, jst::date, allowed_slot, current_at, cfg.hp_source_id, cfg.x_user_id, cfg.x_handle)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT max(a.accepted_publication_at), max(a.accepted_publication_at) FILTER (WHERE a.revoked)
  INTO previous_at, revoked_through FROM snownow_private.official_x_attempts a
  WHERE a.resort_id = cfg.resort_id AND a.day = jst::date AND a.claimed_x_user_id = cfg.x_user_id;
  RETURN jsonb_build_object('user_id',cfg.x_user_id,'day',jst::date,'slot',to_char(allowed_slot, 'HH24:MI'),
    'claimed_at',current_at,'previous_at',previous_at,'revoked_through',revoked_through);
END $$;

CREATE FUNCTION public.finish_official_x_slot(
  p_resort_id integer, p_claimed_at timestamptz, p_post_id text, p_published_at timestamptz, p_value_cm numeric
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE completion timestamptz := statement_timestamp();
BEGIN
  IF p_claimed_at IS NULL OR p_claimed_at > completion OR completion - p_claimed_at > interval '5 minutes'
    OR ((p_post_id IS NULL OR p_published_at IS NULL OR p_value_cm IS NULL)
       AND (p_post_id IS NOT NULL OR p_published_at IS NOT NULL OR p_value_cm IS NOT NULL)) THEN RETURN false;
  END IF;
  UPDATE snownow_private.official_x_attempts a SET
    finished_at = completion, post_id = p_post_id, published_at = p_published_at, value_cm = p_value_cm,
    accepted_publication_at = p_published_at
  FROM snownow_private.official_x_sources s
  WHERE a.resort_id = p_resort_id AND a.claimed_at = p_claimed_at AND a.finished_at IS NULL
    AND s.resort_id = a.resort_id AND s.enabled AND s.access_allowed AND s.publication_allowed
    AND 'new_snow_cm' = ANY(s.allowed_fields)
    AND s.hp_source_id = a.claimed_hp_source_id AND s.x_user_id = a.claimed_x_user_id AND s.x_handle = a.claimed_x_handle
    AND (p_published_at IS NULL OR NOT EXISTS (
      SELECT 1 FROM snownow_private.official_x_attempts previous
      WHERE previous.resort_id = a.resort_id AND previous.day = a.day AND previous.claimed_x_user_id = a.claimed_x_user_id
        AND (previous.accepted_publication_at > p_published_at
          OR (previous.revoked AND previous.accepted_publication_at = p_published_at))
    ));
  RETURN FOUND;
END $$;

-- Retain attempts for quotas. Clear the measurement and reference on notification.
CREATE FUNCTION public.revoke_official_x_post(p_resort_id integer, p_post_id text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE changed bigint;
BEGIN
  -- Serialize against writes for this source and reserve any unfinished slot for the day.
  PERFORM 1 FROM snownow_private.official_x_sources s WHERE s.resort_id = p_resort_id FOR UPDATE;
  UPDATE snownow_private.official_x_attempts
    SET post_id = NULL, published_at = NULL, value_cm = NULL, revoked = true, finished_at = coalesce(finished_at, statement_timestamp())
  WHERE resort_id = p_resort_id AND (post_id = p_post_id OR
    (finished_at IS NULL AND day = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END $$;

REVOKE ALL ON FUNCTION public.claim_official_x_slot(integer,bigint),
  public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric),
  public.revoke_official_x_post(integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_official_x_slot(integer,bigint),
  public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric),
  public.revoke_official_x_post(integer,text) TO service_role;

CREATE VIEW public.official_x_snowfall WITH (security_barrier = true) AS
SELECT x.resort_id, a.value_cm, '昨日から'::text AS period, a.day AS information_date,
       a.published_at, a.finished_at AS fetched_at, a.finished_at + interval '2 hours' AS expires_at,
       'https://x.com/' || x.x_handle || '/status/' || a.post_id AS source_url
FROM snownow_private.official_x_sources x
JOIN snownow_private.official_sources s ON s.id = x.hp_source_id AND s.resort_id = x.resort_id
JOIN public.official_morning_conditions b ON b.resort_id = x.resort_id AND b.source_url = s.source_url
CROSS JOIN LATERAL (
  SELECT * FROM snownow_private.official_x_attempts a
  WHERE a.resort_id = x.resort_id AND a.day = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
  ORDER BY a.slot DESC LIMIT 1
) a
WHERE x.enabled AND x.access_allowed AND x.publication_allowed AND 'new_snow_cm' = ANY(x.allowed_fields)
  AND s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
  AND b.status IN ('success','missing') AND b.new_snow_cm IS NULL
  AND a.claimed_hp_source_id = x.hp_source_id AND a.claimed_x_user_id = x.x_user_id AND a.claimed_x_handle = x.x_handle
  AND a.post_id IS NOT NULL AND a.finished_at <= statement_timestamp() AND statement_timestamp() < a.finished_at + interval '2 hours';
REVOKE ALL ON public.official_x_snowfall FROM PUBLIC;
GRANT SELECT ON public.official_x_snowfall TO anon, authenticated;

-- Keep the canonical migration text in history. Only normalize the transport line endings.
INSERT INTO supabase_migrations.schema_migrations(version, name, statements)
VALUES ('20261202000100', 'official_x_supplements', ARRAY[
  replace($migration_history$-- Optional supplement. No facility seeds, existing-view replacements, grants to writes by public roles, or cron.
BEGIN;

CREATE TABLE snownow_private.official_x_sources (
  resort_id integer PRIMARY KEY,
  hp_source_id bigint NOT NULL,
  x_user_id text NOT NULL CHECK (x_user_id ~ '^[1-9][0-9]{0,18}$'),
  x_handle text NOT NULL CHECK (x_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  allowed_fields text[] NOT NULL DEFAULT '{}' CHECK (allowed_fields <@ ARRAY['new_snow_cm']::text[]),
  access_allowed boolean NOT NULL DEFAULT false,
  publication_allowed boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT false,
  permission_note text NOT NULL DEFAULT '',
  FOREIGN KEY (hp_source_id, resort_id) REFERENCES snownow_private.official_sources(id, resort_id),
  CHECK (NOT enabled OR length(btrim(permission_note)) > 0)
);

CREATE TABLE snownow_private.official_x_attempts (
  resort_id integer NOT NULL REFERENCES snownow_private.official_x_sources(resort_id),
  day date NOT NULL,
  slot time NOT NULL CHECK (slot IN ('07:35','08:15','08:45')),
  claimed_at timestamptz NOT NULL,
  claimed_hp_source_id bigint NOT NULL,
  claimed_x_user_id text NOT NULL,
  claimed_x_handle text NOT NULL,
  finished_at timestamptz,
  accepted_publication_at timestamptz,
  revoked boolean NOT NULL DEFAULT false,
  post_id text CHECK (post_id ~ '^[1-9][0-9]{0,18}$'),
  published_at timestamptz,
  value_cm numeric(6,2) CHECK (value_cm BETWEEN 0 AND 1000),
  PRIMARY KEY (resort_id, day, slot),
  CHECK ((post_id IS NULL AND published_at IS NULL AND value_cm IS NULL)
      OR (post_id IS NOT NULL AND published_at IS NOT NULL AND value_cm IS NOT NULL AND finished_at IS NOT NULL)),
  CHECK ((claimed_at AT TIME ZONE 'Asia/Tokyo')::date = day),
  CHECK (published_at IS NULL OR ((published_at AT TIME ZONE 'Asia/Tokyo')::date = day AND published_at <= finished_at))
);
CREATE INDEX official_x_attempts_day_idx ON snownow_private.official_x_attempts(day);
ALTER TABLE snownow_private.official_x_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.official_x_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.official_x_sources, snownow_private.official_x_attempts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_official_x_slot(p_resort_id integer, p_hp_source_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_at timestamptz := statement_timestamp();
  jst timestamp := current_at AT TIME ZONE 'Asia/Tokyo';
  allowed_slot time;
  cfg snownow_private.official_x_sources%ROWTYPE;
  previous_at timestamptz;
  revoked_through timestamptz;
BEGIN
  SELECT slot INTO allowed_slot FROM unnest(ARRAY['07:35','08:15','08:45']::time[]) slot
  WHERE jst::time >= slot AND jst::time < slot + interval '20 minutes';
  IF allowed_slot IS NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO cfg FROM snownow_private.official_x_sources x
    JOIN snownow_private.official_sources s ON s.id = x.hp_source_id AND s.resort_id = x.resort_id
    JOIN public.official_morning_conditions b ON b.resort_id = x.resort_id AND b.source_url = s.source_url
    WHERE x.resort_id = p_resort_id AND x.hp_source_id = p_hp_source_id
      AND x.enabled AND x.access_allowed AND x.publication_allowed AND 'new_snow_cm' = ANY(x.allowed_fields)
      AND s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
      AND b.status IN ('success','missing') AND b.new_snow_cm IS NULL
    FOR UPDATE OF x;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Serialize the global budget check. The unique key also prevents per-facility replays.
  PERFORM pg_advisory_xact_lock(20261202, 1);
  IF (SELECT count(*) FROM snownow_private.official_x_attempts WHERE day = jst::date) >= 12 THEN RETURN NULL; END IF;
  INSERT INTO snownow_private.official_x_attempts
    (resort_id, day, slot, claimed_at, claimed_hp_source_id, claimed_x_user_id, claimed_x_handle)
    VALUES (cfg.resort_id, jst::date, allowed_slot, current_at, cfg.hp_source_id, cfg.x_user_id, cfg.x_handle)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT max(a.accepted_publication_at), max(a.accepted_publication_at) FILTER (WHERE a.revoked)
  INTO previous_at, revoked_through FROM snownow_private.official_x_attempts a
  WHERE a.resort_id = cfg.resort_id AND a.day = jst::date AND a.claimed_x_user_id = cfg.x_user_id;
  RETURN jsonb_build_object('user_id',cfg.x_user_id,'day',jst::date,'slot',to_char(allowed_slot, 'HH24:MI'),
    'claimed_at',current_at,'previous_at',previous_at,'revoked_through',revoked_through);
END $$;

CREATE FUNCTION public.finish_official_x_slot(
  p_resort_id integer, p_claimed_at timestamptz, p_post_id text, p_published_at timestamptz, p_value_cm numeric
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE completion timestamptz := statement_timestamp();
BEGIN
  IF p_claimed_at IS NULL OR p_claimed_at > completion OR completion - p_claimed_at > interval '5 minutes'
    OR ((p_post_id IS NULL OR p_published_at IS NULL OR p_value_cm IS NULL)
       AND (p_post_id IS NOT NULL OR p_published_at IS NOT NULL OR p_value_cm IS NOT NULL)) THEN RETURN false;
  END IF;
  UPDATE snownow_private.official_x_attempts a SET
    finished_at = completion, post_id = p_post_id, published_at = p_published_at, value_cm = p_value_cm,
    accepted_publication_at = p_published_at
  FROM snownow_private.official_x_sources s
  WHERE a.resort_id = p_resort_id AND a.claimed_at = p_claimed_at AND a.finished_at IS NULL
    AND s.resort_id = a.resort_id AND s.enabled AND s.access_allowed AND s.publication_allowed
    AND 'new_snow_cm' = ANY(s.allowed_fields)
    AND s.hp_source_id = a.claimed_hp_source_id AND s.x_user_id = a.claimed_x_user_id AND s.x_handle = a.claimed_x_handle
    AND (p_published_at IS NULL OR NOT EXISTS (
      SELECT 1 FROM snownow_private.official_x_attempts previous
      WHERE previous.resort_id = a.resort_id AND previous.day = a.day AND previous.claimed_x_user_id = a.claimed_x_user_id
        AND (previous.accepted_publication_at > p_published_at
          OR (previous.revoked AND previous.accepted_publication_at = p_published_at))
    ));
  RETURN FOUND;
END $$;

-- Retain attempts for quotas. Clear the measurement and reference on notification.
CREATE FUNCTION public.revoke_official_x_post(p_resort_id integer, p_post_id text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE changed bigint;
BEGIN
  -- Serialize against writes for this source and reserve any unfinished slot for the day.
  PERFORM 1 FROM snownow_private.official_x_sources s WHERE s.resort_id = p_resort_id FOR UPDATE;
  UPDATE snownow_private.official_x_attempts
    SET post_id = NULL, published_at = NULL, value_cm = NULL, revoked = true, finished_at = coalesce(finished_at, statement_timestamp())
  WHERE resort_id = p_resort_id AND (post_id = p_post_id OR
    (finished_at IS NULL AND day = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END $$;

REVOKE ALL ON FUNCTION public.claim_official_x_slot(integer,bigint),
  public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric),
  public.revoke_official_x_post(integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_official_x_slot(integer,bigint),
  public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric),
  public.revoke_official_x_post(integer,text) TO service_role;

CREATE VIEW public.official_x_snowfall WITH (security_barrier = true) AS
SELECT x.resort_id, a.value_cm, '昨日から'::text AS period, a.day AS information_date,
       a.published_at, a.finished_at AS fetched_at, a.finished_at + interval '2 hours' AS expires_at,
       'https://x.com/' || x.x_handle || '/status/' || a.post_id AS source_url
FROM snownow_private.official_x_sources x
JOIN snownow_private.official_sources s ON s.id = x.hp_source_id AND s.resort_id = x.resort_id
JOIN public.official_morning_conditions b ON b.resort_id = x.resort_id AND b.source_url = s.source_url
CROSS JOIN LATERAL (
  SELECT * FROM snownow_private.official_x_attempts a
  WHERE a.resort_id = x.resort_id AND a.day = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
  ORDER BY a.slot DESC LIMIT 1
) a
WHERE x.enabled AND x.access_allowed AND x.publication_allowed AND 'new_snow_cm' = ANY(x.allowed_fields)
  AND s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
  AND b.status IN ('success','missing') AND b.new_snow_cm IS NULL
  AND a.claimed_hp_source_id = x.hp_source_id AND a.claimed_x_user_id = x.x_user_id AND a.claimed_x_handle = x.x_handle
  AND a.post_id IS NOT NULL AND a.finished_at <= statement_timestamp() AND statement_timestamp() < a.finished_at + interval '2 hours';
REVOKE ALL ON public.official_x_snowfall FROM PUBLIC;
GRANT SELECT ON public.official_x_snowfall TO anon, authenticated;
COMMIT;
$migration_history$, chr(13) || chr(10), chr(10))
]);

-- Do not enable collection or publication until a separate approval explicitly permits it.
INSERT INTO snownow_private.official_sources
  (resort_id, source_url, adapter_key, enabled, access_permission, publication_permission, permission_scope)
VALUES (25, 'https://www.rinyu.co.jp/kurodake/', 'kurodake-html', false, 'unconfirmed', 'unconfirmed',
        'snownow-dev only. Prepared for review; live collection and publication not enabled.');

DO $verify$
BEGIN
  IF EXISTS (
    SELECT FROM (VALUES
      ('public.get_official_collection_source(bigint)'),
      ('public.store_official_observation(bigint,integer,text,text,jsonb)'),
      ('public.claim_official_x_slot(integer,bigint)'),
      ('public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric)'),
      ('public.revoke_official_x_post(integer,text)')
    ) AS f(signature)
    WHERE to_regprocedure(f.signature) IS NULL
       OR NOT has_function_privilege('service_role', to_regprocedure(f.signature), 'EXECUTE')
       OR has_function_privilege('anon', to_regprocedure(f.signature), 'EXECUTE')
       OR has_function_privilege('authenticated', to_regprocedure(f.signature), 'EXECUTE')
  ) OR (
    SELECT count(*) FROM pg_class
    WHERE oid IN ('snownow_private.official_x_sources'::regclass,
                  'snownow_private.official_x_attempts'::regclass)
      AND relrowsecurity
  ) <> 2 OR EXISTS (
    SELECT FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role_name)
    CROSS JOIN (VALUES ('snownow_private.official_x_sources'),
                       ('snownow_private.official_x_attempts')) AS t(table_name)
    WHERE has_table_privilege(r.role_name, t.table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
  ) OR EXISTS (
    SELECT FROM (VALUES ('anon'), ('authenticated')) AS r(role_name)
    CROSS JOIN (VALUES ('public.official_morning_conditions'), ('public.official_x_snowfall')) AS v(view_name)
    WHERE NOT has_table_privilege(r.role_name, v.view_name, 'SELECT')
  ) OR (SELECT count(*) FROM snownow_private.official_sources WHERE resort_id = 25 AND NOT enabled
      AND access_permission = 'unconfirmed' AND publication_permission = 'unconfirmed') <> 1
    OR EXISTS (SELECT FROM snownow_private.official_x_sources)
    OR EXISTS (SELECT FROM snownow_private.official_x_attempts)
    OR EXISTS (SELECT FROM public.official_morning_conditions WHERE resort_id = 25)
    OR EXISTS (SELECT FROM public.official_x_snowfall WHERE resort_id = 25) THEN
    RAISE EXCEPTION 'KURODAKE_DEV_VERIFY_FAILED';
  END IF;
END
$verify$;

COMMIT;

-- Return the value only after the entire transaction commits.
SELECT 'KURODAKE_DEV_PREPARED_DISABLED' AS status, id AS source_id, resort_id, enabled,
       jsonb_build_object(id::text, source_url)::text AS "OFFICIAL_APPROVED_SOURCES"
FROM snownow_private.official_sources
WHERE resort_id = 25 AND source_url = 'https://www.rinyu.co.jp/kurodake/' AND adapter_key = 'kurodake-html';
