-- Read-only. One result table. Execute after the release bundle.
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
ORDER BY check_name;
