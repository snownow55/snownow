-- Operational rollback. Production project rtgqyctqjfoercdymssd only.
-- Use with Anonymous Sign-Ins OFF. Blocks writes by already issued guest sessions.
-- Keeps existing posts, profiles, follows, migration history and official data.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $check_production$
BEGIN
  IF current_user <> 'postgres' OR current_database() <> 'postgres'
     OR (SELECT count(*) FROM public.resorts WHERE is_active
          AND (id,name) IN ((4,'マウントレースイ'),(11,'札幌国際スキー場'),(26,'大雪山黒岳スキー場')))<>3
     OR NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261208000100')
  THEN RAISE EXCEPTION 'Production release state mismatch'; END IF;
END
$check_production$;
ALTER POLICY writer_insert ON snownow_private.snow_posts
  WITH CHECK (user_id=snownow_private.current_user_id()
    AND snownow_private.posting_user_verified()
    AND EXISTS(SELECT 1 FROM public.resorts r WHERE r.name=resort AND r.is_active));
GRANT CREATE ON SCHEMA public TO snownow_post_writer;
SET LOCAL ROLE snownow_post_writer;
DO $restore_verified_only$
DECLARE signature text; definition text;
  guest_predicate constant text := 'snownow_private.posting_user_allowed()';
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.posting_status()', 'public.submit_snow_post(jsonb)'] LOOP
    SELECT pg_get_functiondef(to_regprocedure(signature)) INTO definition;
    IF definition IS NULL OR length(definition)-length(replace(definition,guest_predicate,''))<>length(guest_predicate) THEN
      RAISE EXCEPTION 'Unexpected posting predicate in %',signature;
    END IF;
    EXECUTE replace(definition,guest_predicate,'snownow_private.posting_user_verified()');
  END LOOP;
END
$restore_verified_only$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM snownow_post_writer;
NOTIFY pgrst,'reload schema';
COMMIT;
