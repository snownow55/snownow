BEGIN;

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
