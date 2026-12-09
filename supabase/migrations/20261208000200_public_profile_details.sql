-- Additive RPCs. Existing app versions can still use the original contracts.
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
