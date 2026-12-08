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
                  AND tgname='post_content_safety' AND tgenabled <> 'D');
