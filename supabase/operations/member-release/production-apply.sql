-- PREPARED ONLY. Production project rtgqyctqjfoercdymssd. Feature 8953dedeb7afb9f00c4163ea29457412a5a4afa1.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';
DO $member_release_precheck$
DECLARE finding record;
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Use the reviewed production SQL Editor role and database';
  END IF;
  FOR finding IN
WITH planned(version) AS (VALUES ('20261207000100'),('20261208000100'),('20261208000200'),('20261208000300'),('20261208000400')),
migration_state AS (
  SELECT p.version,m.version IS NOT NULL AS recorded FROM planned p
  LEFT JOIN supabase_migrations.schema_migrations m USING (version)
), production_resorts AS (
  SELECT * FROM (VALUES (4,'マウントレースイ'),(11,'札幌国際スキー場'),(26,'大雪山黒岳スキー場')) AS expected(id,name)
)
SELECT 'production_resort_identity' AS check_name,
  (SELECT count(*)=3 FROM production_resorts e JOIN public.resorts r USING (id,name) WHERE r.is_active) AS ok,
  '{}'::jsonb AS detail
UNION ALL
SELECT 'planned_versions_not_applied',NOT bool_or(recorded),jsonb_object_agg(version,recorded) FROM migration_state
UNION ALL
SELECT 'release_tables_absent',
  to_regclass('public.user_profiles') IS NULL AND to_regclass('public.user_favorite_resorts') IS NULL
    AND to_regclass('snownow_private.snow_post_likes') IS NULL AND to_regclass('snownow_private.member_follows') IS NULL,
  '{}'::jsonb
UNION ALL
SELECT 'existing_posting_contract',
  count(*)=2 AND bool_and(p.prosecdef AND p.prosrc LIKE '%posting_user_verified()%' AND p.prosrc LIKE '%60 minutes%'
    AND o.rolname='snownow_post_writer'),
  '{}'::jsonb
FROM pg_proc p JOIN pg_roles o ON o.oid=p.proowner
WHERE p.oid IN (to_regprocedure('public.posting_status()'),to_regprocedure('public.submit_snow_post(jsonb)'))
UNION ALL
SELECT 'existing_owner_and_moderation_contract',
  to_regprocedure('public.edit_snow_post(bigint,jsonb)') IS NOT NULL
  AND to_regprocedure('public.delete_snow_post(bigint)') IS NOT NULL
  AND to_regprocedure('public.block_snow_post_author(bigint)') IS NOT NULL
  AND to_regprocedure('snownow_private.reader_can_see_post(bigint)') IS NOT NULL
  AND to_regclass('public.user_region_preferences') IS NOT NULL
  AND to_regclass('snownow_private.content_filter_terms') IS NOT NULL,
  '{}'::jsonb
UNION ALL
SELECT 'official_source_mapping',
  count(*)=3 AND bool_and(enabled AND access_permission='allowed' AND publication_permission='allowed'),
  coalesce(jsonb_agg(jsonb_build_object('source_id',id,'resort_id',resort_id,'enabled',enabled,
    'access_permission',access_permission,'publication_permission',publication_permission) ORDER BY id),'[]'::jsonb)
FROM snownow_private.official_sources WHERE (id,resort_id) IN ((1,11),(2,26),(3,4))
UNION ALL
SELECT 'official_collection_contract',
  to_regprocedure('public.get_official_collection_source(bigint)') IS NOT NULL
    AND to_regprocedure('public.store_official_observation(bigint,integer,text,text,jsonb)') IS NOT NULL
    AND to_regclass('public.official_morning_conditions') IS NOT NULL,
  '{}'::jsonb
  LOOP
    IF finding.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Release precheck failed: %',finding.check_name; END IF;
  END LOOP;
END
$member_release_precheck$;

-- 20261207000100_my_page_and_likes
-- Account-owned additions. Existing public posts, collection, and Auth contracts are preserved.

CREATE FUNCTION snownow_private.my_page_user() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT id FROM auth.users WHERE id=auth.uid() AND is_anonymous IS FALSE
$$;
REVOKE ALL ON FUNCTION snownow_private.my_page_user() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION snownow_private.my_page_user() TO authenticated;

CREATE TABLE public.user_profiles (
  user_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL DEFAULT '' CHECK (char_length(nickname)<=30),
  avatar_jpeg text CHECK (length(avatar_jpeg)<=65536 AND avatar_jpeg ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$')
);
CREATE TABLE public.user_favorite_resorts (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  resort_id integer NOT NULL REFERENCES public.resorts(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id,resort_id)
);
CREATE TABLE snownow_private.snow_post_likes (
  post_id bigint NOT NULL REFERENCES snownow_private.snow_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id,user_id)
);
CREATE INDEX snow_post_likes_user ON snownow_private.snow_post_likes(user_id);
CREATE INDEX snow_posts_author_history ON snownow_private.snow_posts(user_id,created_at DESC,id DESC);
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_favorite_resorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.snow_post_likes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_profiles,public.user_favorite_resorts,snownow_private.snow_post_likes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.user_profiles TO authenticated;
GRANT SELECT,INSERT,DELETE ON public.user_favorite_resorts TO authenticated;
CREATE POLICY own_profile ON public.user_profiles TO authenticated
  USING (user_id=(SELECT snownow_private.my_page_user()))
  WITH CHECK (user_id=(SELECT snownow_private.my_page_user()));
CREATE POLICY own_favorites ON public.user_favorite_resorts TO authenticated
  USING (user_id=(SELECT snownow_private.my_page_user()))
  WITH CHECK (user_id=(SELECT snownow_private.my_page_user()));

CREATE FUNCTION snownow_private.like_post_visible(p_id bigint,p_created timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT (p_created AT TIME ZONE 'Asia/Tokyo')::date =
   (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
   AND p_created<=statement_timestamp() AND snownow_private.reader_can_see_post(p_id)
$$;
REVOKE ALL ON FUNCTION snownow_private.like_post_visible(bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.snow_post_reactions(p_ids bigint[])
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT p.id, count(l.post_id), coalesce(bool_or(l.user_id=actor.id),false),
   actor.id IS NOT NULL AND actor.id<>p.user_id
 FROM (SELECT snownow_private.my_page_user() AS id) actor
 CROSS JOIN snownow_private.snow_posts p
 LEFT JOIN snownow_private.snow_post_likes l ON l.post_id=p.id
 WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids) AND snownow_private.like_post_visible(p.id,p.created_at)
 GROUP BY p.id,p.user_id,actor.id
$$;

CREATE FUNCTION public.set_snow_post_like(p_post bigint,p_liked boolean)
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE
  actor uuid := snownow_private.my_page_user();
  author uuid;
  posted timestamptz;
BEGIN
  IF actor IS NULL OR p_liked IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  SELECT p.user_id,p.created_at INTO author,posted FROM snownow_private.snow_posts p WHERE p.id=p_post FOR KEY SHARE;
  IF author IS NULL OR actor=author OR NOT snownow_private.like_post_visible(p_post,posted)
    THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='42501'; END IF;
  IF p_liked THEN
    INSERT INTO snownow_private.snow_post_likes VALUES(p_post,actor) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM snownow_private.snow_post_likes l WHERE l.post_id=p_post AND l.user_id=actor;
  END IF;
  RETURN QUERY SELECT * FROM public.snow_post_reactions(ARRAY[p_post]);
END $$;

CREATE FUNCTION snownow_private.snow_season_start(p_day date) RETURNS date
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT make_date(extract(year FROM p_day)::int - CASE WHEN extract(month FROM p_day)<11 THEN 1 ELSE 0 END,11,1)
$$;
REVOKE ALL ON FUNCTION snownow_private.snow_season_start(date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.my_snow_season()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 WITH local_now AS (SELECT (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today),
 start_date AS (
   SELECT snownow_private.snow_season_start(today) AS day,
          today FROM local_now
 ), posts AS (
   SELECT p.id,p.resort,(p.created_at AT TIME ZONE 'Asia/Tokyo')::date AS day
   FROM snownow_private.snow_posts p CROSS JOIN start_date s
   WHERE p.user_id=snownow_private.my_page_user()
     AND p.created_at>=s.day::timestamp AT TIME ZONE 'Asia/Tokyo'
     AND p.created_at<=statement_timestamp()
 ), visits AS (
   SELECT resort,count(*) AS post_count,count(DISTINCT day) AS day_count FROM posts GROUP BY resort
 )
 SELECT jsonb_build_object(
   'start',s.day,'today',s.today,'post_count',(SELECT count(*) FROM posts),
   'day_count',(SELECT count(DISTINCT day) FROM posts),
   'like_count',(SELECT count(*) FROM snownow_private.snow_post_likes l JOIN posts p ON p.id=l.post_id),
   'days',coalesce((SELECT jsonb_agg(DISTINCT day ORDER BY day) FROM posts),'[]'::jsonb),
   'visits',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.post_count DESC,v.resort) FROM visits v),'[]'::jsonb)
 ) FROM start_date s WHERE snownow_private.my_page_user() IS NOT NULL
$$;

CREATE FUNCTION public.my_snow_posts(p_day date DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS TABLE(id bigint,resort text,area text,snow_type text,snowfall text,roughness text,crowd text,comment text,
  created_at timestamptz,updated_at timestamptz,like_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT p.id,p.resort,p.area,p.snow_type,p.snowfall,p.roughness,p.crowd,p.comment,p.created_at,p.updated_at,
   (SELECT count(*) FROM snownow_private.snow_post_likes l WHERE l.post_id=p.id)
 FROM snownow_private.snow_posts p WHERE p.user_id=snownow_private.my_page_user()
 AND (p_day IS NULL OR (p.created_at>=p_day::timestamp AT TIME ZONE 'Asia/Tokyo'
   AND p.created_at<(p_day+1)::timestamp AT TIME ZONE 'Asia/Tokyo'))
 ORDER BY p.created_at DESC,p.id DESC OFFSET greatest(0,p_offset) LIMIT 21
$$;
REVOKE ALL ON FUNCTION public.snow_post_reactions(bigint[]),public.set_snow_post_like(bigint,boolean),
  public.my_snow_season(),public.my_snow_posts(date,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_post_reactions(bigint[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_snow_post_like(bigint,boolean),public.my_snow_season(),
  public.my_snow_posts(date,integer) TO authenticated;


INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES ('20261207000100','my_page_and_likes',ARRAY[$migration_20261207000100$-- Account-owned additions. Existing public posts, collection, and Auth contracts are preserved.
BEGIN;

CREATE FUNCTION snownow_private.my_page_user() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT id FROM auth.users WHERE id=auth.uid() AND is_anonymous IS FALSE
$$;
REVOKE ALL ON FUNCTION snownow_private.my_page_user() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION snownow_private.my_page_user() TO authenticated;

CREATE TABLE public.user_profiles (
  user_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL DEFAULT '' CHECK (char_length(nickname)<=30),
  avatar_jpeg text CHECK (length(avatar_jpeg)<=65536 AND avatar_jpeg ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$')
);
CREATE TABLE public.user_favorite_resorts (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  resort_id integer NOT NULL REFERENCES public.resorts(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id,resort_id)
);
CREATE TABLE snownow_private.snow_post_likes (
  post_id bigint NOT NULL REFERENCES snownow_private.snow_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id,user_id)
);
CREATE INDEX snow_post_likes_user ON snownow_private.snow_post_likes(user_id);
CREATE INDEX snow_posts_author_history ON snownow_private.snow_posts(user_id,created_at DESC,id DESC);
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_favorite_resorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.snow_post_likes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_profiles,public.user_favorite_resorts,snownow_private.snow_post_likes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.user_profiles TO authenticated;
GRANT SELECT,INSERT,DELETE ON public.user_favorite_resorts TO authenticated;
CREATE POLICY own_profile ON public.user_profiles TO authenticated
  USING (user_id=(SELECT snownow_private.my_page_user()))
  WITH CHECK (user_id=(SELECT snownow_private.my_page_user()));
CREATE POLICY own_favorites ON public.user_favorite_resorts TO authenticated
  USING (user_id=(SELECT snownow_private.my_page_user()))
  WITH CHECK (user_id=(SELECT snownow_private.my_page_user()));

CREATE FUNCTION snownow_private.like_post_visible(p_id bigint,p_created timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT (p_created AT TIME ZONE 'Asia/Tokyo')::date =
   (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
   AND p_created<=statement_timestamp() AND snownow_private.reader_can_see_post(p_id)
$$;
REVOKE ALL ON FUNCTION snownow_private.like_post_visible(bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.snow_post_reactions(p_ids bigint[])
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT p.id, count(l.post_id), coalesce(bool_or(l.user_id=actor.id),false),
   actor.id IS NOT NULL AND actor.id<>p.user_id
 FROM (SELECT snownow_private.my_page_user() AS id) actor
 CROSS JOIN snownow_private.snow_posts p
 LEFT JOIN snownow_private.snow_post_likes l ON l.post_id=p.id
 WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids) AND snownow_private.like_post_visible(p.id,p.created_at)
 GROUP BY p.id,p.user_id,actor.id
$$;

CREATE FUNCTION public.set_snow_post_like(p_post bigint,p_liked boolean)
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE
  actor uuid := snownow_private.my_page_user();
  author uuid;
  posted timestamptz;
BEGIN
  IF actor IS NULL OR p_liked IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  SELECT p.user_id,p.created_at INTO author,posted FROM snownow_private.snow_posts p WHERE p.id=p_post FOR KEY SHARE;
  IF author IS NULL OR actor=author OR NOT snownow_private.like_post_visible(p_post,posted)
    THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='42501'; END IF;
  IF p_liked THEN
    INSERT INTO snownow_private.snow_post_likes VALUES(p_post,actor) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM snownow_private.snow_post_likes l WHERE l.post_id=p_post AND l.user_id=actor;
  END IF;
  RETURN QUERY SELECT * FROM public.snow_post_reactions(ARRAY[p_post]);
END $$;

CREATE FUNCTION snownow_private.snow_season_start(p_day date) RETURNS date
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT make_date(extract(year FROM p_day)::int - CASE WHEN extract(month FROM p_day)<11 THEN 1 ELSE 0 END,11,1)
$$;
REVOKE ALL ON FUNCTION snownow_private.snow_season_start(date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.my_snow_season()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 WITH local_now AS (SELECT (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today),
 start_date AS (
   SELECT snownow_private.snow_season_start(today) AS day,
          today FROM local_now
 ), posts AS (
   SELECT p.id,p.resort,(p.created_at AT TIME ZONE 'Asia/Tokyo')::date AS day
   FROM snownow_private.snow_posts p CROSS JOIN start_date s
   WHERE p.user_id=snownow_private.my_page_user()
     AND p.created_at>=s.day::timestamp AT TIME ZONE 'Asia/Tokyo'
     AND p.created_at<=statement_timestamp()
 ), visits AS (
   SELECT resort,count(*) AS post_count,count(DISTINCT day) AS day_count FROM posts GROUP BY resort
 )
 SELECT jsonb_build_object(
   'start',s.day,'today',s.today,'post_count',(SELECT count(*) FROM posts),
   'day_count',(SELECT count(DISTINCT day) FROM posts),
   'like_count',(SELECT count(*) FROM snownow_private.snow_post_likes l JOIN posts p ON p.id=l.post_id),
   'days',coalesce((SELECT jsonb_agg(DISTINCT day ORDER BY day) FROM posts),'[]'::jsonb),
   'visits',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.post_count DESC,v.resort) FROM visits v),'[]'::jsonb)
 ) FROM start_date s WHERE snownow_private.my_page_user() IS NOT NULL
$$;

CREATE FUNCTION public.my_snow_posts(p_day date DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS TABLE(id bigint,resort text,area text,snow_type text,snowfall text,roughness text,crowd text,comment text,
  created_at timestamptz,updated_at timestamptz,like_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT p.id,p.resort,p.area,p.snow_type,p.snowfall,p.roughness,p.crowd,p.comment,p.created_at,p.updated_at,
   (SELECT count(*) FROM snownow_private.snow_post_likes l WHERE l.post_id=p.id)
 FROM snownow_private.snow_posts p WHERE p.user_id=snownow_private.my_page_user()
 AND (p_day IS NULL OR (p.created_at>=p_day::timestamp AT TIME ZONE 'Asia/Tokyo'
   AND p.created_at<(p_day+1)::timestamp AT TIME ZONE 'Asia/Tokyo'))
 ORDER BY p.created_at DESC,p.id DESC OFFSET greatest(0,p_offset) LIMIT 21
$$;
REVOKE ALL ON FUNCTION public.snow_post_reactions(bigint[]),public.set_snow_post_like(bigint,boolean),
  public.my_snow_season(),public.my_snow_posts(date,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_post_reactions(bigint[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_snow_post_like(bigint,boolean),public.my_snow_season(),
  public.my_snow_posts(date,integer) TO authenticated;

COMMIT;
$migration_20261207000100$]);

-- 20261208000100_guest_posts_and_public_profiles

-- Preserve the existing verified-member predicate used by moderation and all
-- existing validation, locks, cooldowns and RPC ownership for posting.
CREATE FUNCTION snownow_private.posting_user_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT snownow_private.posting_user_verified() OR EXISTS(
    SELECT 1 FROM auth.users
    WHERE id=snownow_private.current_user_id() AND is_anonymous IS TRUE
  )
$$;
REVOKE ALL ON FUNCTION snownow_private.posting_user_allowed() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION snownow_private.posting_user_allowed() TO snownow_post_writer;

ALTER POLICY writer_insert ON snownow_private.snow_posts
  WITH CHECK (user_id=snownow_private.current_user_id()
    AND snownow_private.posting_user_allowed()
    AND EXISTS(SELECT 1 FROM public.resorts r WHERE r.name=resort AND r.is_active));

GRANT CREATE ON SCHEMA public TO snownow_post_writer;
SET LOCAL ROLE snownow_post_writer;
DO $$
DECLARE signature text; definition text;
  before_check constant text := 'snownow_private.posting_user_verified()';
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.posting_status()', 'public.submit_snow_post(jsonb)'] LOOP
    SELECT pg_get_functiondef(to_regprocedure(signature)) INTO definition;
    IF definition IS NULL OR length(definition)-length(replace(definition,before_check,''))<>length(before_check) THEN
      RAISE EXCEPTION 'Unexpected posting predicate in %',signature;
    END IF;
    EXECUTE replace(definition,before_check,'snownow_private.posting_user_allowed()');
  END LOOP;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM snownow_post_writer;

-- Supabase anonymous sessions use the authenticated role. The existing
-- My Page policies already use this DB-owned member predicate.
ALTER POLICY own_region_preferences_select ON public.user_region_preferences
  USING ((SELECT snownow_private.my_page_user()) = user_id);
ALTER POLICY own_region_preferences_insert ON public.user_region_preferences
  WITH CHECK ((SELECT snownow_private.my_page_user()) = user_id);
ALTER POLICY own_region_preferences_update ON public.user_region_preferences
  USING ((SELECT snownow_private.my_page_user()) = user_id)
  WITH CHECK ((SELECT snownow_private.my_page_user()) = user_id);

-- Profiles are opt-in. Use an opaque public identifier distinct from auth.uid().
ALTER TABLE public.user_profiles
  ADD COLUMN is_public boolean NOT NULL DEFAULT false,
  ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
REVOKE UPDATE ON public.user_profiles FROM authenticated;
GRANT UPDATE (user_id, nickname, avatar_jpeg, is_public) ON public.user_profiles TO authenticated;
-- Profile upsert still uses INSERT for the member's usual columns.
REVOKE INSERT ON public.user_profiles FROM authenticated;
GRANT INSERT (user_id, nickname, avatar_jpeg, is_public) ON public.user_profiles TO authenticated;

CREATE FUNCTION public.snow_post_authors(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.id, u.is_anonymous IS TRUE, profile.public_id, profile.nickname
  FROM snownow_private.snow_posts p
  LEFT JOIN auth.users u ON u.id=p.user_id
  LEFT JOIN public.user_profiles profile ON profile.user_id=p.user_id AND profile.is_public
    AND u.is_anonymous IS FALSE AND snownow_private.my_page_user() IS NOT NULL
  WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids)
    AND snownow_private.like_post_visible(p.id,p.created_at)
$$;

CREATE FUNCTION public.public_snow_profile(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.nickname,p.avatar_jpeg
  FROM public.user_profiles p JOIN auth.users u ON u.id=p.user_id
  WHERE p.public_id=p_profile AND p.is_public
    AND u.is_anonymous IS FALSE
    AND snownow_private.my_page_user() IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p.user_id)
    AND NOT EXISTS(SELECT 1 FROM snownow_private.user_blocks b
      WHERE b.blocker=snownow_private.my_page_user() AND b.blocked=p.user_id)
$$;

REVOKE ALL ON FUNCTION public.snow_post_authors(bigint[]),public.public_snow_profile(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_post_authors(bigint[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.public_snow_profile(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';


INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES ('20261208000100','guest_posts_and_public_profiles',ARRAY[$migration_20261208000100$BEGIN;

-- Preserve the existing verified-member predicate used by moderation and all
-- existing validation, locks, cooldowns and RPC ownership for posting.
CREATE FUNCTION snownow_private.posting_user_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT snownow_private.posting_user_verified() OR EXISTS(
    SELECT 1 FROM auth.users
    WHERE id=snownow_private.current_user_id() AND is_anonymous IS TRUE
  )
$$;
REVOKE ALL ON FUNCTION snownow_private.posting_user_allowed() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION snownow_private.posting_user_allowed() TO snownow_post_writer;

ALTER POLICY writer_insert ON snownow_private.snow_posts
  WITH CHECK (user_id=snownow_private.current_user_id()
    AND snownow_private.posting_user_allowed()
    AND EXISTS(SELECT 1 FROM public.resorts r WHERE r.name=resort AND r.is_active));

GRANT CREATE ON SCHEMA public TO snownow_post_writer;
SET LOCAL ROLE snownow_post_writer;
DO $$
DECLARE signature text; definition text;
  before_check constant text := 'snownow_private.posting_user_verified()';
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.posting_status()', 'public.submit_snow_post(jsonb)'] LOOP
    SELECT pg_get_functiondef(to_regprocedure(signature)) INTO definition;
    IF definition IS NULL OR length(definition)-length(replace(definition,before_check,''))<>length(before_check) THEN
      RAISE EXCEPTION 'Unexpected posting predicate in %',signature;
    END IF;
    EXECUTE replace(definition,before_check,'snownow_private.posting_user_allowed()');
  END LOOP;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM snownow_post_writer;

-- Supabase anonymous sessions use the authenticated role. The existing
-- My Page policies already use this DB-owned member predicate.
ALTER POLICY own_region_preferences_select ON public.user_region_preferences
  USING ((SELECT snownow_private.my_page_user()) = user_id);
ALTER POLICY own_region_preferences_insert ON public.user_region_preferences
  WITH CHECK ((SELECT snownow_private.my_page_user()) = user_id);
ALTER POLICY own_region_preferences_update ON public.user_region_preferences
  USING ((SELECT snownow_private.my_page_user()) = user_id)
  WITH CHECK ((SELECT snownow_private.my_page_user()) = user_id);

-- Profiles are opt-in. Use an opaque public identifier distinct from auth.uid().
ALTER TABLE public.user_profiles
  ADD COLUMN is_public boolean NOT NULL DEFAULT false,
  ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
REVOKE UPDATE ON public.user_profiles FROM authenticated;
GRANT UPDATE (user_id, nickname, avatar_jpeg, is_public) ON public.user_profiles TO authenticated;
-- Profile upsert still uses INSERT for the member's usual columns.
REVOKE INSERT ON public.user_profiles FROM authenticated;
GRANT INSERT (user_id, nickname, avatar_jpeg, is_public) ON public.user_profiles TO authenticated;

CREATE FUNCTION public.snow_post_authors(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.id, u.is_anonymous IS TRUE, profile.public_id, profile.nickname
  FROM snownow_private.snow_posts p
  LEFT JOIN auth.users u ON u.id=p.user_id
  LEFT JOIN public.user_profiles profile ON profile.user_id=p.user_id AND profile.is_public
    AND u.is_anonymous IS FALSE AND snownow_private.my_page_user() IS NOT NULL
  WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids)
    AND snownow_private.like_post_visible(p.id,p.created_at)
$$;

CREATE FUNCTION public.public_snow_profile(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.nickname,p.avatar_jpeg
  FROM public.user_profiles p JOIN auth.users u ON u.id=p.user_id
  WHERE p.public_id=p_profile AND p.is_public
    AND u.is_anonymous IS FALSE
    AND snownow_private.my_page_user() IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p.user_id)
    AND NOT EXISTS(SELECT 1 FROM snownow_private.user_blocks b
      WHERE b.blocker=snownow_private.my_page_user() AND b.blocked=p.user_id)
$$;

REVOKE ALL ON FUNCTION public.snow_post_authors(bigint[]),public.public_snow_profile(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_post_authors(bigint[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.public_snow_profile(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';

COMMIT;
$migration_20261208000100$]);

-- 20261208000200_public_profile_details
-- Additive RPCs. Existing app versions can still use the original contracts.

CREATE FUNCTION public.snow_post_author_details(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text, avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT a.post_id, a.is_guest, a.profile_id, a.nickname, p.avatar_jpeg
  FROM public.snow_post_authors(p_ids) a
  LEFT JOIN public.user_profiles p ON p.public_id=a.profile_id AND p.is_public
$$;

CREATE FUNCTION public.public_snow_profile_summary(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text, day_count bigint, post_count bigint, like_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  -- The original profile RPC remains the visibility gate for the entire result.
  WITH visible_profile AS (
    SELECT owner.user_id, profile.nickname, profile.avatar_jpeg
    FROM public.public_snow_profile(p_profile) profile
    JOIN public.user_profiles owner ON owner.public_id=p_profile
  ), season_posts AS (
    SELECT post.id, (post.created_at AT TIME ZONE 'Asia/Tokyo')::date AS ski_day
    FROM visible_profile profile
    JOIN snownow_private.snow_posts post ON post.user_id=profile.user_id
    WHERE post.created_at >= (
      snownow_private.snow_season_start((statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)::timestamp
        AT TIME ZONE 'Asia/Tokyo'
    )
      AND post.created_at <= statement_timestamp()
      AND snownow_private.reader_can_see_post(post.id)
  )
  SELECT profile.nickname, profile.avatar_jpeg,
    (SELECT count(DISTINCT ski_day) FROM season_posts),
    (SELECT count(*) FROM season_posts),
    (SELECT count(*) FROM snownow_private.snow_post_likes l JOIN season_posts p ON p.id=l.post_id)
  FROM visible_profile profile
$$;

REVOKE ALL ON FUNCTION public.snow_post_author_details(bigint[]),public.public_snow_profile_summary(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_post_author_details(bigint[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.public_snow_profile_summary(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';


INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES ('20261208000200','public_profile_details',ARRAY[$migration_20261208000200$-- Additive RPCs. Existing app versions can still use the original contracts.
BEGIN;

CREATE FUNCTION public.snow_post_author_details(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text, avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT a.post_id, a.is_guest, a.profile_id, a.nickname, p.avatar_jpeg
  FROM public.snow_post_authors(p_ids) a
  LEFT JOIN public.user_profiles p ON p.public_id=a.profile_id AND p.is_public
$$;

CREATE FUNCTION public.public_snow_profile_summary(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text, day_count bigint, post_count bigint, like_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  -- The original profile RPC remains the visibility gate for the entire result.
  WITH visible_profile AS (
    SELECT owner.user_id, profile.nickname, profile.avatar_jpeg
    FROM public.public_snow_profile(p_profile) profile
    JOIN public.user_profiles owner ON owner.public_id=p_profile
  ), season_posts AS (
    SELECT post.id, (post.created_at AT TIME ZONE 'Asia/Tokyo')::date AS ski_day
    FROM visible_profile profile
    JOIN snownow_private.snow_posts post ON post.user_id=profile.user_id
    WHERE post.created_at >= (
      snownow_private.snow_season_start((statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)::timestamp
        AT TIME ZONE 'Asia/Tokyo'
    )
      AND post.created_at <= statement_timestamp()
      AND snownow_private.reader_can_see_post(post.id)
  )
  SELECT profile.nickname, profile.avatar_jpeg,
    (SELECT count(DISTINCT ski_day) FROM season_posts),
    (SELECT count(*) FROM season_posts),
    (SELECT count(*) FROM snownow_private.snow_post_likes l JOIN season_posts p ON p.id=l.post_id)
  FROM visible_profile profile
$$;

REVOKE ALL ON FUNCTION public.snow_post_author_details(bigint[]),public.public_snow_profile_summary(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_post_author_details(bigint[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.public_snow_profile_summary(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';

COMMIT;
$migration_20261208000200$]);

-- 20261208000300_profile_bio_and_shared_season

ALTER TABLE public.user_profiles
  ADD COLUMN bio text NOT NULL DEFAULT '',
  ADD CONSTRAINT user_profiles_bio_length CHECK (char_length(bio) <= 200);
GRANT INSERT (bio), UPDATE (bio) ON public.user_profiles TO authenticated;

CREATE FUNCTION snownow_private.enforce_profile_bio_safety() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.bio IS NOT DISTINCT FROM OLD.bio THEN RETURN NEW; END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM snownow_private.content_filter_terms
    WHERE position(term IN regexp_replace(lower(NEW.bio),'[[:space:][:punct:]]','','g'))>0
  ) THEN
    RAISE EXCEPTION 'Profile bio requires revision' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION snownow_private.enforce_profile_bio_safety() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER profile_bio_safety BEFORE INSERT OR UPDATE OF bio ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION snownow_private.enforce_profile_bio_safety();

-- Both profile screens use the same eligible reports, including earlier days
-- in the season. The existing private post history keeps its own access policy.
CREATE FUNCTION snownow_private.snow_season_reports(p_author uuid)
RETURNS TABLE(post_id bigint, resort text, ski_day date)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p.id, p.resort, (p.created_at AT TIME ZONE 'Asia/Tokyo')::date
  FROM snownow_private.snow_posts p
  WHERE p.user_id=p_author
    AND p.created_at >= (
      snownow_private.snow_season_start((statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)::timestamp
        AT TIME ZONE 'Asia/Tokyo'
    )
    AND p.created_at <= statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM snownow_private.hidden_posts h WHERE h.post_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p.user_id)
$$;
REVOKE ALL ON FUNCTION snownow_private.snow_season_reports(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.my_snow_season()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH local_now AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today, snownow_private.my_page_user() AS author
  ), posts AS (
    SELECT * FROM snownow_private.snow_season_reports((SELECT author FROM local_now))
  ), visits AS (
    SELECT resort,count(*) AS post_count,count(DISTINCT ski_day) AS day_count FROM posts GROUP BY resort
  )
  SELECT jsonb_build_object(
    'start',snownow_private.snow_season_start(n.today),'today',n.today,
    'post_count',(SELECT count(*) FROM posts),
    'day_count',(SELECT count(DISTINCT ski_day) FROM posts),
    'like_count',(SELECT count(*) FROM snownow_private.snow_post_likes l JOIN posts p ON p.post_id=l.post_id),
    'days',coalesce((SELECT jsonb_agg(DISTINCT ski_day ORDER BY ski_day) FROM posts),'[]'::jsonb),
    'visits',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.post_count DESC,v.resort) FROM visits v),'[]'::jsonb)
  ) FROM local_now n WHERE n.author IS NOT NULL
$$;

-- A new result shape keeps existing Preview and RPC clients compatible.
CREATE FUNCTION public.public_snow_profile_details(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text, day_count bigint, post_count bigint, like_count bigint, bio text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH visible_profile AS (
    SELECT owner.user_id, profile.nickname, profile.avatar_jpeg, owner.bio
    FROM public.public_snow_profile(p_profile) profile
    JOIN public.user_profiles owner ON owner.public_id=p_profile
  ), posts AS (
    SELECT p.* FROM visible_profile profile
    CROSS JOIN LATERAL snownow_private.snow_season_reports(profile.user_id) p
  )
  SELECT profile.nickname, profile.avatar_jpeg,
    (SELECT count(DISTINCT ski_day) FROM posts),
    (SELECT count(*) FROM posts),
    (SELECT count(*) FROM snownow_private.snow_post_likes l JOIN posts p ON p.post_id=l.post_id),
    profile.bio
  FROM visible_profile profile
$$;
REVOKE ALL ON FUNCTION public.public_snow_profile_details(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.public_snow_profile_details(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';


INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES ('20261208000300','profile_bio_and_shared_season',ARRAY[$migration_20261208000300$BEGIN;

ALTER TABLE public.user_profiles
  ADD COLUMN bio text NOT NULL DEFAULT '',
  ADD CONSTRAINT user_profiles_bio_length CHECK (char_length(bio) <= 200);
GRANT INSERT (bio), UPDATE (bio) ON public.user_profiles TO authenticated;

CREATE FUNCTION snownow_private.enforce_profile_bio_safety() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.bio IS NOT DISTINCT FROM OLD.bio THEN RETURN NEW; END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM snownow_private.content_filter_terms
    WHERE position(term IN regexp_replace(lower(NEW.bio),'[[:space:][:punct:]]','','g'))>0
  ) THEN
    RAISE EXCEPTION 'Profile bio requires revision' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION snownow_private.enforce_profile_bio_safety() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER profile_bio_safety BEFORE INSERT OR UPDATE OF bio ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION snownow_private.enforce_profile_bio_safety();

-- Both profile screens use the same eligible reports, including earlier days
-- in the season. The existing private post history keeps its own access policy.
CREATE FUNCTION snownow_private.snow_season_reports(p_author uuid)
RETURNS TABLE(post_id bigint, resort text, ski_day date)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p.id, p.resort, (p.created_at AT TIME ZONE 'Asia/Tokyo')::date
  FROM snownow_private.snow_posts p
  WHERE p.user_id=p_author
    AND p.created_at >= (
      snownow_private.snow_season_start((statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)::timestamp
        AT TIME ZONE 'Asia/Tokyo'
    )
    AND p.created_at <= statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM snownow_private.hidden_posts h WHERE h.post_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p.user_id)
$$;
REVOKE ALL ON FUNCTION snownow_private.snow_season_reports(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.my_snow_season()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH local_now AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today, snownow_private.my_page_user() AS author
  ), posts AS (
    SELECT * FROM snownow_private.snow_season_reports((SELECT author FROM local_now))
  ), visits AS (
    SELECT resort,count(*) AS post_count,count(DISTINCT ski_day) AS day_count FROM posts GROUP BY resort
  )
  SELECT jsonb_build_object(
    'start',snownow_private.snow_season_start(n.today),'today',n.today,
    'post_count',(SELECT count(*) FROM posts),
    'day_count',(SELECT count(DISTINCT ski_day) FROM posts),
    'like_count',(SELECT count(*) FROM snownow_private.snow_post_likes l JOIN posts p ON p.post_id=l.post_id),
    'days',coalesce((SELECT jsonb_agg(DISTINCT ski_day ORDER BY ski_day) FROM posts),'[]'::jsonb),
    'visits',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.post_count DESC,v.resort) FROM visits v),'[]'::jsonb)
  ) FROM local_now n WHERE n.author IS NOT NULL
$$;

-- A new result shape keeps existing Preview and RPC clients compatible.
CREATE FUNCTION public.public_snow_profile_details(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text, day_count bigint, post_count bigint, like_count bigint, bio text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH visible_profile AS (
    SELECT owner.user_id, profile.nickname, profile.avatar_jpeg, owner.bio
    FROM public.public_snow_profile(p_profile) profile
    JOIN public.user_profiles owner ON owner.public_id=p_profile
  ), posts AS (
    SELECT p.* FROM visible_profile profile
    CROSS JOIN LATERAL snownow_private.snow_season_reports(profile.user_id) p
  )
  SELECT profile.nickname, profile.avatar_jpeg,
    (SELECT count(DISTINCT ski_day) FROM posts),
    (SELECT count(*) FROM posts),
    (SELECT count(*) FROM snownow_private.snow_post_likes l JOIN posts p ON p.post_id=l.post_id),
    profile.bio
  FROM visible_profile profile
$$;
REVOKE ALL ON FUNCTION public.public_snow_profile_details(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.public_snow_profile_details(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';

COMMIT;
$migration_20261208000300$]);

-- 20261208000400_member_follows

CREATE TABLE snownow_private.member_follows (
  follower uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  followed uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (follower,followed),
  CONSTRAINT member_follows_distinct CHECK (follower<>followed)
);
CREATE INDEX member_follows_reverse ON snownow_private.member_follows(followed,follower);
ALTER TABLE snownow_private.member_follows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.member_follows FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION snownow_private.follow_profile_visible(p_viewer uuid,p_author uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p_viewer IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_profiles p JOIN auth.users u ON u.id=p.user_id
    WHERE p.user_id=p_author AND p.is_public AND u.is_anonymous IS FALSE
    AND NOT EXISTS (SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p_author)
    AND NOT EXISTS (SELECT 1 FROM snownow_private.user_blocks b
      WHERE (b.blocker=p_viewer AND b.blocked=p_author) OR (b.blocker=p_author AND b.blocked=p_viewer))
  )
$$;
REVOKE ALL ON FUNCTION snownow_private.follow_profile_visible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Serialize changes to the same pair even when opposite accounts act concurrently.
CREATE FUNCTION snownow_private.lock_follow_pair(p_one uuid,p_two uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(least(p_one,p_two)::text || ':' || greatest(p_one,p_two)::text,20261208000400))
$$;
REVOKE ALL ON FUNCTION snownow_private.lock_follow_pair(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION snownow_private.clear_blocked_follows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
BEGIN
  PERFORM snownow_private.lock_follow_pair(NEW.blocker,NEW.blocked);
  DELETE FROM snownow_private.member_follows
  WHERE (follower=NEW.blocker AND followed=NEW.blocked) OR (follower=NEW.blocked AND followed=NEW.blocker);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION snownow_private.clear_blocked_follows() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER clear_blocked_follows BEFORE INSERT ON snownow_private.user_blocks
  FOR EACH ROW EXECUTE FUNCTION snownow_private.clear_blocked_follows();

CREATE OR REPLACE FUNCTION public.public_snow_profile(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.nickname,p.avatar_jpeg FROM public.user_profiles p
  WHERE p.public_id=p_profile AND snownow_private.follow_profile_visible(snownow_private.my_page_user(),p.user_id)
$$;

CREATE OR REPLACE FUNCTION public.snow_post_authors(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.id, u.is_anonymous IS TRUE, profile.public_id, profile.nickname
  FROM snownow_private.snow_posts p
  LEFT JOIN auth.users u ON u.id=p.user_id
  LEFT JOIN public.user_profiles profile ON profile.user_id=p.user_id
    AND snownow_private.follow_profile_visible(snownow_private.my_page_user(),profile.user_id)
  WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids)
    AND snownow_private.like_post_visible(p.id,p.created_at)
$$;

CREATE FUNCTION public.snow_follow_status(p_profile uuid DEFAULT NULL)
RETURNS TABLE(following_count bigint,follower_count bigint,is_following boolean,can_follow boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH me AS (SELECT snownow_private.my_page_user() AS viewer),
  target AS (
    SELECT viewer,viewer AS author FROM me WHERE p_profile IS NULL AND viewer IS NOT NULL
    UNION ALL
    SELECT me.viewer,p.user_id FROM me JOIN public.user_profiles p ON p.public_id=p_profile
      WHERE snownow_private.follow_profile_visible(me.viewer,p.user_id)
  )
  SELECT
    (SELECT count(*) FROM snownow_private.member_follows f WHERE f.follower=t.author),
    (SELECT count(*) FROM snownow_private.member_follows f WHERE f.followed=t.author),
    EXISTS(SELECT 1 FROM snownow_private.member_follows f WHERE f.follower=t.viewer AND f.followed=t.author),
    t.viewer<>t.author
  FROM target t
$$;

CREATE FUNCTION public.set_snow_follow(p_profile uuid,p_follow boolean)
RETURNS TABLE(following_count bigint,follower_count bigint,is_following boolean,can_follow boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE actor uuid:=snownow_private.my_page_user(); target uuid;
BEGIN
  IF actor IS NULL OR p_profile IS NULL OR p_follow IS NULL THEN
    RAISE EXCEPTION 'Member profile required' USING ERRCODE='42501';
  END IF;
  SELECT p.user_id INTO target FROM public.user_profiles p WHERE p.public_id=p_profile AND p.is_public;
  IF target IS NULL OR actor=target THEN
    RAISE EXCEPTION 'Profile unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM snownow_private.lock_follow_pair(actor,target);
  PERFORM 1 FROM public.user_profiles p WHERE p.user_id=target FOR SHARE;
  IF NOT snownow_private.follow_profile_visible(actor,target) THEN
    RAISE EXCEPTION 'Profile unavailable' USING ERRCODE='42501';
  END IF;
  IF p_follow THEN
    INSERT INTO snownow_private.member_follows(follower,followed) VALUES(actor,target) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM snownow_private.member_follows WHERE follower=actor AND followed=target;
  END IF;
  RETURN QUERY SELECT * FROM public.snow_follow_status(p_profile);
END $$;

CREATE FUNCTION public.my_snow_follows(p_direction text,p_offset integer DEFAULT 0)
RETURNS TABLE(profile_id uuid,nickname text,avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH me AS (SELECT snownow_private.my_page_user() AS viewer),
  peers AS (
    SELECT f.followed AS peer,f.created_at,me.viewer
    FROM me JOIN snownow_private.member_follows f ON f.follower=me.viewer WHERE p_direction='following'
    UNION ALL
    SELECT f.follower,f.created_at,me.viewer
    FROM me JOIN snownow_private.member_follows f ON f.followed=me.viewer WHERE p_direction='followers'
  )
  SELECT p.public_id,p.nickname,p.avatar_jpeg FROM peers
  JOIN public.user_profiles p ON p.user_id=peers.peer
  WHERE snownow_private.follow_profile_visible(peers.viewer,peers.peer)
  ORDER BY peers.created_at DESC,p.public_id OFFSET greatest(0,p_offset) LIMIT 21
$$;

CREATE FUNCTION public.snow_post_follow_details(p_ids bigint[])
RETURNS TABLE(post_id bigint,is_guest boolean,profile_id uuid,nickname text,avatar_jpeg text,is_following boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT a.post_id,a.is_guest,a.profile_id,a.nickname,a.avatar_jpeg,
    EXISTS(SELECT 1 FROM public.user_profiles p JOIN snownow_private.member_follows f ON f.followed=p.user_id
      WHERE p.public_id=a.profile_id AND f.follower=snownow_private.my_page_user())
  FROM public.snow_post_author_details(p_ids) a
$$;

CREATE FUNCTION public.followed_snow_post_summaries(p_resort_ids integer[],p_day_start timestamptz)
RETURNS TABLE(resort text,latest jsonb,post_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH mine AS (SELECT snownow_private.my_page_user() AS viewer), ranked AS (
    SELECT p.id,p.resort,p.area,p.snow_type,p.snowfall,p.roughness,p.crowd,p.comment,p.created_at,p.updated_at,
      count(*) OVER (PARTITION BY p.resort) AS post_count,
      row_number() OVER (PARTITION BY p.resort ORDER BY p.created_at DESC,p.id DESC) AS report_rank
    FROM mine
    JOIN snownow_private.member_follows f ON f.follower=mine.viewer
    JOIN snownow_private.snow_posts p ON p.user_id=f.followed
    JOIN public.resorts r ON r.name=p.resort
    WHERE cardinality(p_resort_ids)<=100 AND r.id=ANY(p_resort_ids) AND r.is_active
      AND p_day_start=(date_trunc('day',statement_timestamp() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo')
      AND p.created_at>=p_day_start AND p.created_at<p_day_start+interval '24 hours'
      AND snownow_private.follow_profile_visible(mine.viewer,f.followed)
      AND snownow_private.like_post_visible(p.id,p.created_at)
  )
  SELECT ranked.resort,to_jsonb(ranked)-'post_count'-'report_rank',ranked.post_count
  FROM ranked WHERE ranked.report_rank=1
$$;

REVOKE ALL ON FUNCTION public.snow_follow_status(uuid),public.set_snow_follow(uuid,boolean),
  public.my_snow_follows(text,integer),public.snow_post_follow_details(bigint[]),
  public.followed_snow_post_summaries(integer[],timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_follow_status(uuid),public.set_snow_follow(uuid,boolean),
  public.my_snow_follows(text,integer),public.followed_snow_post_summaries(integer[],timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.snow_post_follow_details(bigint[]) TO anon,authenticated;
NOTIFY pgrst,'reload schema';


INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES ('20261208000400','member_follows',ARRAY[$migration_20261208000400$BEGIN;

CREATE TABLE snownow_private.member_follows (
  follower uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  followed uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (follower,followed),
  CONSTRAINT member_follows_distinct CHECK (follower<>followed)
);
CREATE INDEX member_follows_reverse ON snownow_private.member_follows(followed,follower);
ALTER TABLE snownow_private.member_follows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.member_follows FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION snownow_private.follow_profile_visible(p_viewer uuid,p_author uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p_viewer IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_profiles p JOIN auth.users u ON u.id=p.user_id
    WHERE p.user_id=p_author AND p.is_public AND u.is_anonymous IS FALSE
    AND NOT EXISTS (SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p_author)
    AND NOT EXISTS (SELECT 1 FROM snownow_private.user_blocks b
      WHERE (b.blocker=p_viewer AND b.blocked=p_author) OR (b.blocker=p_author AND b.blocked=p_viewer))
  )
$$;
REVOKE ALL ON FUNCTION snownow_private.follow_profile_visible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Serialize changes to the same pair even when opposite accounts act concurrently.
CREATE FUNCTION snownow_private.lock_follow_pair(p_one uuid,p_two uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(least(p_one,p_two)::text || ':' || greatest(p_one,p_two)::text,20261208000400))
$$;
REVOKE ALL ON FUNCTION snownow_private.lock_follow_pair(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION snownow_private.clear_blocked_follows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
BEGIN
  PERFORM snownow_private.lock_follow_pair(NEW.blocker,NEW.blocked);
  DELETE FROM snownow_private.member_follows
  WHERE (follower=NEW.blocker AND followed=NEW.blocked) OR (follower=NEW.blocked AND followed=NEW.blocker);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION snownow_private.clear_blocked_follows() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER clear_blocked_follows BEFORE INSERT ON snownow_private.user_blocks
  FOR EACH ROW EXECUTE FUNCTION snownow_private.clear_blocked_follows();

CREATE OR REPLACE FUNCTION public.public_snow_profile(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.nickname,p.avatar_jpeg FROM public.user_profiles p
  WHERE p.public_id=p_profile AND snownow_private.follow_profile_visible(snownow_private.my_page_user(),p.user_id)
$$;

CREATE OR REPLACE FUNCTION public.snow_post_authors(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.id, u.is_anonymous IS TRUE, profile.public_id, profile.nickname
  FROM snownow_private.snow_posts p
  LEFT JOIN auth.users u ON u.id=p.user_id
  LEFT JOIN public.user_profiles profile ON profile.user_id=p.user_id
    AND snownow_private.follow_profile_visible(snownow_private.my_page_user(),profile.user_id)
  WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids)
    AND snownow_private.like_post_visible(p.id,p.created_at)
$$;

CREATE FUNCTION public.snow_follow_status(p_profile uuid DEFAULT NULL)
RETURNS TABLE(following_count bigint,follower_count bigint,is_following boolean,can_follow boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH me AS (SELECT snownow_private.my_page_user() AS viewer),
  target AS (
    SELECT viewer,viewer AS author FROM me WHERE p_profile IS NULL AND viewer IS NOT NULL
    UNION ALL
    SELECT me.viewer,p.user_id FROM me JOIN public.user_profiles p ON p.public_id=p_profile
      WHERE snownow_private.follow_profile_visible(me.viewer,p.user_id)
  )
  SELECT
    (SELECT count(*) FROM snownow_private.member_follows f WHERE f.follower=t.author),
    (SELECT count(*) FROM snownow_private.member_follows f WHERE f.followed=t.author),
    EXISTS(SELECT 1 FROM snownow_private.member_follows f WHERE f.follower=t.viewer AND f.followed=t.author),
    t.viewer<>t.author
  FROM target t
$$;

CREATE FUNCTION public.set_snow_follow(p_profile uuid,p_follow boolean)
RETURNS TABLE(following_count bigint,follower_count bigint,is_following boolean,can_follow boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE actor uuid:=snownow_private.my_page_user(); target uuid;
BEGIN
  IF actor IS NULL OR p_profile IS NULL OR p_follow IS NULL THEN
    RAISE EXCEPTION 'Member profile required' USING ERRCODE='42501';
  END IF;
  SELECT p.user_id INTO target FROM public.user_profiles p WHERE p.public_id=p_profile AND p.is_public;
  IF target IS NULL OR actor=target THEN
    RAISE EXCEPTION 'Profile unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM snownow_private.lock_follow_pair(actor,target);
  PERFORM 1 FROM public.user_profiles p WHERE p.user_id=target FOR SHARE;
  IF NOT snownow_private.follow_profile_visible(actor,target) THEN
    RAISE EXCEPTION 'Profile unavailable' USING ERRCODE='42501';
  END IF;
  IF p_follow THEN
    INSERT INTO snownow_private.member_follows(follower,followed) VALUES(actor,target) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM snownow_private.member_follows WHERE follower=actor AND followed=target;
  END IF;
  RETURN QUERY SELECT * FROM public.snow_follow_status(p_profile);
END $$;

CREATE FUNCTION public.my_snow_follows(p_direction text,p_offset integer DEFAULT 0)
RETURNS TABLE(profile_id uuid,nickname text,avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH me AS (SELECT snownow_private.my_page_user() AS viewer),
  peers AS (
    SELECT f.followed AS peer,f.created_at,me.viewer
    FROM me JOIN snownow_private.member_follows f ON f.follower=me.viewer WHERE p_direction='following'
    UNION ALL
    SELECT f.follower,f.created_at,me.viewer
    FROM me JOIN snownow_private.member_follows f ON f.followed=me.viewer WHERE p_direction='followers'
  )
  SELECT p.public_id,p.nickname,p.avatar_jpeg FROM peers
  JOIN public.user_profiles p ON p.user_id=peers.peer
  WHERE snownow_private.follow_profile_visible(peers.viewer,peers.peer)
  ORDER BY peers.created_at DESC,p.public_id OFFSET greatest(0,p_offset) LIMIT 21
$$;

CREATE FUNCTION public.snow_post_follow_details(p_ids bigint[])
RETURNS TABLE(post_id bigint,is_guest boolean,profile_id uuid,nickname text,avatar_jpeg text,is_following boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT a.post_id,a.is_guest,a.profile_id,a.nickname,a.avatar_jpeg,
    EXISTS(SELECT 1 FROM public.user_profiles p JOIN snownow_private.member_follows f ON f.followed=p.user_id
      WHERE p.public_id=a.profile_id AND f.follower=snownow_private.my_page_user())
  FROM public.snow_post_author_details(p_ids) a
$$;

CREATE FUNCTION public.followed_snow_post_summaries(p_resort_ids integer[],p_day_start timestamptz)
RETURNS TABLE(resort text,latest jsonb,post_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH mine AS (SELECT snownow_private.my_page_user() AS viewer), ranked AS (
    SELECT p.id,p.resort,p.area,p.snow_type,p.snowfall,p.roughness,p.crowd,p.comment,p.created_at,p.updated_at,
      count(*) OVER (PARTITION BY p.resort) AS post_count,
      row_number() OVER (PARTITION BY p.resort ORDER BY p.created_at DESC,p.id DESC) AS report_rank
    FROM mine
    JOIN snownow_private.member_follows f ON f.follower=mine.viewer
    JOIN snownow_private.snow_posts p ON p.user_id=f.followed
    JOIN public.resorts r ON r.name=p.resort
    WHERE cardinality(p_resort_ids)<=100 AND r.id=ANY(p_resort_ids) AND r.is_active
      AND p_day_start=(date_trunc('day',statement_timestamp() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo')
      AND p.created_at>=p_day_start AND p.created_at<p_day_start+interval '24 hours'
      AND snownow_private.follow_profile_visible(mine.viewer,f.followed)
      AND snownow_private.like_post_visible(p.id,p.created_at)
  )
  SELECT ranked.resort,to_jsonb(ranked)-'post_count'-'report_rank',ranked.post_count
  FROM ranked WHERE ranked.report_rank=1
$$;

REVOKE ALL ON FUNCTION public.snow_follow_status(uuid),public.set_snow_follow(uuid,boolean),
  public.my_snow_follows(text,integer),public.snow_post_follow_details(bigint[]),
  public.followed_snow_post_summaries(integer[],timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_follow_status(uuid),public.set_snow_follow(uuid,boolean),
  public.my_snow_follows(text,integer),public.followed_snow_post_summaries(integer[],timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.snow_post_follow_details(bigint[]) TO anon,authenticated;
NOTIFY pgrst,'reload schema';

COMMIT;
$migration_20261208000400$]);

-- Verify the installed contracts before committing.
DO $member_release_verify$
DECLARE finding record;
BEGIN
  FOR finding IN
WITH my_page AS (
-- Read-only. One result grid. Use from snownow-dev, ref viidjrhaoxcvunbfdbni.
WITH expected_relation(name) AS (VALUES
  ('public.user_profiles'), ('public.user_favorite_resorts'), ('snownow_private.snow_post_likes')
), expected_rpc(signature, guest) AS (VALUES
  ('public.snow_post_reactions(bigint[])', true),
  ('public.set_snow_post_like(bigint,boolean)', false),
  ('public.my_snow_season()', false),
  ('public.my_snow_posts(date,integer)', false)
)
SELECT name AS check_name,
  coalesce((SELECT c.relrowsecurity FROM pg_class c WHERE c.oid=to_regclass(name)),false) AS ok
FROM expected_relation
UNION ALL
SELECT signature, coalesce(
  has_function_privilege('authenticated',to_regprocedure(signature)::oid,'EXECUTE')
  AND has_function_privilege('anon',to_regprocedure(signature)::oid,'EXECUTE')=guest,false)
FROM expected_rpc
UNION ALL
SELECT 'profile_auth_delete_cascade', EXISTS (
   SELECT 1 FROM pg_constraint WHERE contype='f' AND confdeltype='c'
     AND conrelid=to_regclass('public.user_profiles') AND confrelid=to_regclass('auth.users')
)
UNION ALL
SELECT 'likes_primary_key', EXISTS (
   SELECT 1 FROM pg_constraint WHERE contype='p' AND conrelid=to_regclass('snownow_private.snow_post_likes')
     AND pg_get_constraintdef(oid)='PRIMARY KEY (post_id, user_id)'
)
UNION ALL
SELECT 'kurodake_production_master', EXISTS (
 SELECT 1 FROM public.resorts WHERE id=26 AND name='大雪山黒岳スキー場' AND is_active
)
ORDER BY check_name
),
guest AS (
-- Run as one query in the snownow-dev SQL Editor.
SELECT 'guest_posting_preserves_writer_and_cooldown' AS check_name,
       (count(*)=2 AND bool_and(p.proowner=(SELECT oid FROM pg_roles WHERE rolname='snownow_post_writer')
        AND p.prosecdef AND p.prosrc LIKE '%posting_user_allowed()%'
        AND p.prosrc LIKE '%60 minutes%'
        AND NOT has_function_privilege('anon',p.oid,'EXECUTE'))) AS ok
FROM pg_proc p WHERE p.oid IN (to_regprocedure('public.posting_status()'),to_regprocedure('public.submit_snow_post(jsonb)'))
UNION ALL
SELECT 'moderation_remains_verified_member_only',
       coalesce((SELECT count(*)=2 AND bool_and(p.prosrc LIKE '%posting_user_verified()%')
       FROM pg_proc p WHERE p.oid IN (to_regprocedure('public.report_snow_post(bigint,text)'),to_regprocedure('public.block_snow_post_author(bigint)'))),false)
UNION ALL
SELECT 'profile_favorites_region_member_policies',
       count(*)=5 AND bool_and(concat(qual,with_check) LIKE '%my_page_user()%')
FROM pg_policies
WHERE schemaname='public' AND (policyname IN ('own_profile','own_favorites') OR
      (tablename='user_region_preferences' AND policyname LIKE 'own_region_preferences_%'))
UNION ALL
SELECT 'profile_identifiers_and_public_access',
       coalesce(has_function_privilege('authenticated',to_regprocedure('public.public_snow_profile(uuid)'),'EXECUTE'),false)
       AND NOT coalesce(has_function_privilege('anon',to_regprocedure('public.public_snow_profile(uuid)'),'EXECUTE'),true)
       AND NOT has_column_privilege('authenticated','public.user_profiles','public_id','UPDATE')
       AND NOT has_column_privilege('authenticated','public.user_profiles','public_id','INSERT')
UNION ALL
SELECT 'public_guest_label_and_safety_trigger',
       coalesce(has_function_privilege('anon',to_regprocedure('public.snow_post_authors(bigint[])'),'EXECUTE'),false)
       AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='snownow_private.snow_posts'::regclass
                  AND tgname='post_content_safety' AND tgenabled <> 'D')
),
profile AS (
-- One result table, no names, identifiers or image data.
SELECT 'author_details_rpc' AS check_name,
       (coalesce(has_function_privilege('anon',to_regprocedure('public.snow_post_author_details(bigint[])'),'EXECUTE'),false)
        AND coalesce(has_function_privilege('authenticated',to_regprocedure('public.snow_post_author_details(bigint[])'),'EXECUTE'),false)) AS ok,
       NULL::bigint AS item_count
UNION ALL
SELECT 'summary_rpc_members_only',
       coalesce(has_function_privilege('authenticated',to_regprocedure('public.public_snow_profile_summary(uuid)'),'EXECUTE'),false)
       AND NOT coalesce(has_function_privilege('anon',to_regprocedure('public.public_snow_profile_summary(uuid)'),'EXECUTE'),true),
       NULL::bigint
UNION ALL
SELECT 'profiles_saved_public', true, count(*)
FROM public.user_profiles WHERE is_public
UNION ALL
SELECT 'public_profiles_with_image', true, count(*)
FROM public.user_profiles WHERE is_public AND avatar_jpeg IS NOT NULL
UNION ALL
SELECT 'public_profiles_with_visible_report_today', true, count(DISTINCT p.public_id)
FROM public.user_profiles p
JOIN snownow_private.snow_posts s ON s.user_id=p.user_id
WHERE p.is_public AND snownow_private.like_post_visible(s.id,s.created_at)
),
bio AS (
-- Read-only catalog checks. No profile content or identifiers are returned.
SELECT 'bio_column_and_length' AS check_name,
  EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='user_profiles' AND column_name='bio' AND is_nullable='NO')
  AND EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.user_profiles'::regclass
    AND conname='user_profiles_bio_length' AND convalidated) AS ok
UNION ALL
SELECT 'bio_safety_uses_existing_filter',
  EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public.user_profiles'::regclass AND t.tgname='profile_bio_safety'
    AND t.tgenabled <> 'D' AND p.prosrc LIKE '%content_filter_terms%')
UNION ALL
SELECT 'public_details_member_only',
  coalesce(has_function_privilege('authenticated',to_regprocedure('public.public_snow_profile_details(uuid)'),'EXECUTE'),false)
  AND NOT coalesce(has_function_privilege('anon',to_regprocedure('public.public_snow_profile_details(uuid)'),'EXECUTE'),true)
  AND EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.public_snow_profile_details(uuid)')
    AND prosrc LIKE '%public.public_snow_profile(p_profile)%')
UNION ALL
SELECT 'both_profiles_share_season_reports',
  count(*)=2 AND bool_and(prosrc LIKE '%snownow_private.snow_season_reports(%')
FROM pg_proc
WHERE oid IN (to_regprocedure('public.public_snow_profile_details(uuid)'),to_regprocedure('public.my_snow_season()'))
UNION ALL
SELECT 'season_reports_helper_is_private',
  coalesce(NOT has_function_privilege('authenticated',to_regprocedure('snownow_private.snow_season_reports(uuid)'),'EXECUTE'),false)
  AND coalesce(NOT has_function_privilege('anon',to_regprocedure('snownow_private.snow_season_reports(uuid)'),'EXECUTE'),false)
),
follows AS (
-- Returns only checks and their result. No follower identifiers or user data.
SELECT 'private_follow_table_and_unique_pairs' AS check_name,
  (SELECT relrowsecurity FROM pg_class WHERE oid='snownow_private.member_follows'::regclass)
  AND NOT has_table_privilege('anon','snownow_private.member_follows','SELECT')
  AND NOT has_table_privilege('authenticated','snownow_private.member_follows','SELECT,INSERT,UPDATE,DELETE')
  AND (SELECT count(*)=2 FROM pg_constraint WHERE conrelid='snownow_private.member_follows'::regclass
    AND conname IN ('member_follows_pkey','member_follows_distinct') AND convalidated) AS ok
UNION ALL
SELECT 'account_deletion_cascades_both_sides',
  count(*)=2 AND bool_and(confdeltype='c' AND confrelid='auth.users'::regclass)
FROM pg_constraint WHERE conrelid='snownow_private.member_follows'::regclass AND contype='f'
UNION ALL
SELECT 'block_trigger_and_no_blocked_pairs',
  EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='snownow_private.user_blocks'::regclass
    AND tgname='clear_blocked_follows' AND tgenabled<>'D')
  AND NOT EXISTS(SELECT 1 FROM snownow_private.member_follows f JOIN snownow_private.user_blocks b
    ON (b.blocker=f.follower AND b.blocked=f.followed) OR (b.blocker=f.followed AND b.blocked=f.follower))
UNION ALL
SELECT 'follow_rpcs_member_only',
  count(*)=4 AND bool_and(prosecdef AND NOT has_function_privilege('anon',oid,'EXECUTE')
    AND has_function_privilege('authenticated',oid,'EXECUTE') AND prosrc LIKE '%my_page_user()%')
FROM pg_proc WHERE oid IN (to_regprocedure('public.snow_follow_status(uuid)'),
  to_regprocedure('public.set_snow_follow(uuid,boolean)'),to_regprocedure('public.my_snow_follows(text,integer)'),
  to_regprocedure('public.followed_snow_post_summaries(integer[],timestamptz)'))
UNION ALL
SELECT 'public_profile_and_authors_keep_visibility_gate',
  count(*)=2 AND bool_and(prosrc LIKE '%follow_profile_visible(%')
FROM pg_proc WHERE oid IN (to_regprocedure('public.public_snow_profile(uuid)'),
  to_regprocedure('public.snow_post_authors(bigint[])'))
)
SELECT 'my_page.' || check_name AS check_name,ok FROM my_page
UNION ALL
SELECT 'guest.' || check_name AS check_name,ok FROM guest
UNION ALL
SELECT 'profile.' || check_name AS check_name,ok FROM profile
UNION ALL
SELECT 'bio.' || check_name AS check_name,ok FROM bio
UNION ALL
SELECT 'follows.' || check_name AS check_name,ok FROM follows
UNION ALL
SELECT 'migration_history',count(*)=5 FROM supabase_migrations.schema_migrations WHERE version IN ('20261207000100', '20261208000100', '20261208000200', '20261208000300', '20261208000400')
UNION ALL
SELECT 'official_collection_contract',to_regprocedure('public.get_official_collection_source(bigint)') IS NOT NULL AND to_regprocedure('public.store_official_observation(bigint,integer,text,text,jsonb)') IS NOT NULL AND to_regclass('public.official_morning_conditions') IS NOT NULL
UNION ALL
SELECT 'official_source_mapping',count(*)=3 AND bool_and(enabled AND access_permission='allowed' AND publication_permission='allowed')
FROM snownow_private.official_sources WHERE (id,resort_id) IN ((1,11),(2,26),(3,4))
  LOOP
    IF finding.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Release verification failed: %',finding.check_name; END IF;
  END LOOP;
END
$member_release_verify$;
COMMIT;
