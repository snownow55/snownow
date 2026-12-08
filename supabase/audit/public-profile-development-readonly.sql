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
WHERE p.is_public AND snownow_private.like_post_visible(s.id,s.created_at);
