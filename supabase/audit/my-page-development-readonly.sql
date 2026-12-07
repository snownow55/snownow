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
SELECT 'kurodake_development_master', EXISTS (
 SELECT 1 FROM public.resorts WHERE id=25 AND name='大雪山黒岳スキー場' AND is_active
)
ORDER BY check_name;
