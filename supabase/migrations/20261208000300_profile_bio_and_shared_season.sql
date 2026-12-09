BEGIN;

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
