WITH permissions AS (
 SELECT 'public.guest_post_operation(text,text,text,bigint,jsonb)'::regprocedure AS rpc
)
SELECT
 (SELECT count(*)=1 AND bool_and(NOT enabled) FROM snownow_private.guest_control) AS stopped,
 NOT has_function_privilege('anon',rpc,'EXECUTE') AND
 NOT has_function_privilege('authenticated',rpc,'EXECUTE') AND
 has_function_privilege('service_role',rpc,'EXECUTE') AS server_only,
 (SELECT count(*)=3 AND bool_and(relrowsecurity) FROM pg_class
  WHERE relnamespace='snownow_private'::regnamespace AND relname IN ('guest_control','guest_identities','guest_attempts')) AS rls,
 (SELECT prosrc LIKE '%posting_user_verified()%' AND prosrc NOT LIKE '%is_anonymous%'
  FROM pg_proc WHERE oid='snownow_private.posting_user_allowed()'::regprocedure) AS member_only,
 NOT EXISTS(SELECT FROM snownow_private.snow_posts WHERE num_nonnulls(user_id,guest_id)<>1) AS single_owner,
 NOT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='snow_posts'
  AND column_name IN ('guest_id','user_id','token_hash')) AS no_public_identity
FROM permissions;
