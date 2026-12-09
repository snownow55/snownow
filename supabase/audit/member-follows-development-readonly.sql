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
  to_regprocedure('public.snow_post_authors(bigint[])'));
