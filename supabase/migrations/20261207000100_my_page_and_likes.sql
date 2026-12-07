-- Account-owned additions. Existing public posts, collection, and Auth contracts are preserved.
BEGIN;

CREATE FUNCTION snownow_private.my_page_user() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT id FROM auth.users WHERE id=auth.uid() AND is_anonymous IS FALSE
$$;
REVOKE ALL ON FUNCTION snownow_private.my_page_user() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION snownow_private.my_page_user() TO authenticated;

CREATE TABLE public.user_profiles (
  user_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL DEFAULT '' CHECK (char_length(nickname)<=30),
  avatar_jpeg text CHECK (length(avatar_jpeg)<=65536 AND avatar_jpeg ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$')
);
CREATE TABLE public.user_favorite_resorts (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  resort_id integer NOT NULL REFERENCES public.resorts(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id,resort_id)
);
CREATE TABLE snownow_private.snow_post_likes (
  post_id bigint NOT NULL REFERENCES snownow_private.snow_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id,user_id)
);
CREATE INDEX snow_post_likes_user ON snownow_private.snow_post_likes(user_id);
CREATE INDEX snow_posts_author_history ON snownow_private.snow_posts(user_id,created_at DESC,id DESC);
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_favorite_resorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.snow_post_likes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_profiles,public.user_favorite_resorts,snownow_private.snow_post_likes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.user_profiles TO authenticated;
GRANT SELECT,INSERT,DELETE ON public.user_favorite_resorts TO authenticated;
CREATE POLICY own_profile ON public.user_profiles TO authenticated
  USING (user_id=(SELECT snownow_private.my_page_user()))
  WITH CHECK (user_id=(SELECT snownow_private.my_page_user()));
CREATE POLICY own_favorites ON public.user_favorite_resorts TO authenticated
  USING (user_id=(SELECT snownow_private.my_page_user()))
  WITH CHECK (user_id=(SELECT snownow_private.my_page_user()));

CREATE FUNCTION snownow_private.like_post_visible(p_id bigint,p_created timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT (p_created AT TIME ZONE 'Asia/Tokyo')::date =
   (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
   AND p_created<=statement_timestamp() AND snownow_private.reader_can_see_post(p_id)
$$;
REVOKE ALL ON FUNCTION snownow_private.like_post_visible(bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.snow_post_reactions(p_ids bigint[])
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT p.id, count(l.post_id), coalesce(bool_or(l.user_id=actor.id),false),
   actor.id IS NOT NULL AND actor.id<>p.user_id
 FROM (SELECT snownow_private.my_page_user() AS id) actor
 CROSS JOIN snownow_private.snow_posts p
 LEFT JOIN snownow_private.snow_post_likes l ON l.post_id=p.id
 WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids) AND snownow_private.like_post_visible(p.id,p.created_at)
 GROUP BY p.id,p.user_id,actor.id
$$;

CREATE FUNCTION public.set_snow_post_like(p_post bigint,p_liked boolean)
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE
  actor uuid := snownow_private.my_page_user();
  author uuid;
  posted timestamptz;
BEGIN
  IF actor IS NULL OR p_liked IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  SELECT p.user_id,p.created_at INTO author,posted FROM snownow_private.snow_posts p WHERE p.id=p_post FOR KEY SHARE;
  IF author IS NULL OR actor=author OR NOT snownow_private.like_post_visible(p_post,posted)
    THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='42501'; END IF;
  IF p_liked THEN
    INSERT INTO snownow_private.snow_post_likes VALUES(p_post,actor) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM snownow_private.snow_post_likes l WHERE l.post_id=p_post AND l.user_id=actor;
  END IF;
  RETURN QUERY SELECT * FROM public.snow_post_reactions(ARRAY[p_post]);
END $$;

CREATE FUNCTION snownow_private.snow_season_start(p_day date) RETURNS date
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT make_date(extract(year FROM p_day)::int - CASE WHEN extract(month FROM p_day)<11 THEN 1 ELSE 0 END,11,1)
$$;
REVOKE ALL ON FUNCTION snownow_private.snow_season_start(date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.my_snow_season()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 WITH local_now AS (SELECT (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today),
 start_date AS (
   SELECT snownow_private.snow_season_start(today) AS day,
          today FROM local_now
 ), posts AS (
   SELECT p.id,p.resort,(p.created_at AT TIME ZONE 'Asia/Tokyo')::date AS day
   FROM snownow_private.snow_posts p CROSS JOIN start_date s
   WHERE p.user_id=snownow_private.my_page_user()
     AND p.created_at>=s.day::timestamp AT TIME ZONE 'Asia/Tokyo'
     AND p.created_at<=statement_timestamp()
 ), visits AS (
   SELECT resort,count(*) AS post_count,count(DISTINCT day) AS day_count FROM posts GROUP BY resort
 )
 SELECT jsonb_build_object(
   'start',s.day,'today',s.today,'post_count',(SELECT count(*) FROM posts),
   'day_count',(SELECT count(DISTINCT day) FROM posts),
   'like_count',(SELECT count(*) FROM snownow_private.snow_post_likes l JOIN posts p ON p.id=l.post_id),
   'days',coalesce((SELECT jsonb_agg(DISTINCT day ORDER BY day) FROM posts),'[]'::jsonb),
   'visits',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.post_count DESC,v.resort) FROM visits v),'[]'::jsonb)
 ) FROM start_date s WHERE snownow_private.my_page_user() IS NOT NULL
$$;

CREATE FUNCTION public.my_snow_posts(p_day date DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS TABLE(id bigint,resort text,area text,snow_type text,snowfall text,roughness text,crowd text,comment text,
  created_at timestamptz,updated_at timestamptz,like_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT p.id,p.resort,p.area,p.snow_type,p.snowfall,p.roughness,p.crowd,p.comment,p.created_at,p.updated_at,
   (SELECT count(*) FROM snownow_private.snow_post_likes l WHERE l.post_id=p.id)
 FROM snownow_private.snow_posts p WHERE p.user_id=snownow_private.my_page_user()
 AND (p_day IS NULL OR (p.created_at>=p_day::timestamp AT TIME ZONE 'Asia/Tokyo'
   AND p.created_at<(p_day+1)::timestamp AT TIME ZONE 'Asia/Tokyo'))
 ORDER BY p.created_at DESC,p.id DESC OFFSET greatest(0,p_offset) LIMIT 21
$$;
REVOKE ALL ON FUNCTION public.snow_post_reactions(bigint[]),public.set_snow_post_like(bigint,boolean),
  public.my_snow_season(),public.my_snow_posts(date,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_post_reactions(bigint[]) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_snow_post_like(bigint,boolean),public.my_snow_season(),
  public.my_snow_posts(date,integer) TO authenticated;

COMMIT;
