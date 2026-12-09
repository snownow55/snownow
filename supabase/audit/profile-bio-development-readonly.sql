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
  AND coalesce(NOT has_function_privilege('anon',to_regprocedure('snownow_private.snow_season_reports(uuid)'),'EXECUTE'),false);
