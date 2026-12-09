BEGIN;

CREATE TABLE snownow_private.member_follows (
  follower uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  followed uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (follower,followed),
  CONSTRAINT member_follows_distinct CHECK (follower<>followed)
);
CREATE INDEX member_follows_reverse ON snownow_private.member_follows(followed,follower);
ALTER TABLE snownow_private.member_follows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.member_follows FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION snownow_private.follow_profile_visible(p_viewer uuid,p_author uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p_viewer IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_profiles p JOIN auth.users u ON u.id=p.user_id
    WHERE p.user_id=p_author AND p.is_public AND u.is_anonymous IS FALSE
    AND NOT EXISTS (SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p_author)
    AND NOT EXISTS (SELECT 1 FROM snownow_private.user_blocks b
      WHERE (b.blocker=p_viewer AND b.blocked=p_author) OR (b.blocker=p_author AND b.blocked=p_viewer))
  )
$$;
REVOKE ALL ON FUNCTION snownow_private.follow_profile_visible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Serialize changes to the same pair even when opposite accounts act concurrently.
CREATE FUNCTION snownow_private.lock_follow_pair(p_one uuid,p_two uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(least(p_one,p_two)::text || ':' || greatest(p_one,p_two)::text,20261208000400))
$$;
REVOKE ALL ON FUNCTION snownow_private.lock_follow_pair(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION snownow_private.clear_blocked_follows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
BEGIN
  PERFORM snownow_private.lock_follow_pair(NEW.blocker,NEW.blocked);
  DELETE FROM snownow_private.member_follows
  WHERE (follower=NEW.blocker AND followed=NEW.blocked) OR (follower=NEW.blocked AND followed=NEW.blocker);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION snownow_private.clear_blocked_follows() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER clear_blocked_follows BEFORE INSERT ON snownow_private.user_blocks
  FOR EACH ROW EXECUTE FUNCTION snownow_private.clear_blocked_follows();

CREATE OR REPLACE FUNCTION public.public_snow_profile(p_profile uuid)
RETURNS TABLE(nickname text, avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.nickname,p.avatar_jpeg FROM public.user_profiles p
  WHERE p.public_id=p_profile AND snownow_private.follow_profile_visible(snownow_private.my_page_user(),p.user_id)
$$;

CREATE OR REPLACE FUNCTION public.snow_post_authors(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.id, u.is_anonymous IS TRUE, profile.public_id, profile.nickname
  FROM snownow_private.snow_posts p
  LEFT JOIN auth.users u ON u.id=p.user_id
  LEFT JOIN public.user_profiles profile ON profile.user_id=p.user_id
    AND snownow_private.follow_profile_visible(snownow_private.my_page_user(),profile.user_id)
  WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids)
    AND snownow_private.like_post_visible(p.id,p.created_at)
$$;

CREATE FUNCTION public.snow_follow_status(p_profile uuid DEFAULT NULL)
RETURNS TABLE(following_count bigint,follower_count bigint,is_following boolean,can_follow boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH me AS (SELECT snownow_private.my_page_user() AS viewer),
  target AS (
    SELECT viewer,viewer AS author FROM me WHERE p_profile IS NULL AND viewer IS NOT NULL
    UNION ALL
    SELECT me.viewer,p.user_id FROM me JOIN public.user_profiles p ON p.public_id=p_profile
      WHERE snownow_private.follow_profile_visible(me.viewer,p.user_id)
  )
  SELECT
    (SELECT count(*) FROM snownow_private.member_follows f WHERE f.follower=t.author),
    (SELECT count(*) FROM snownow_private.member_follows f WHERE f.followed=t.author),
    EXISTS(SELECT 1 FROM snownow_private.member_follows f WHERE f.follower=t.viewer AND f.followed=t.author),
    t.viewer<>t.author
  FROM target t
$$;

CREATE FUNCTION public.set_snow_follow(p_profile uuid,p_follow boolean)
RETURNS TABLE(following_count bigint,follower_count bigint,is_following boolean,can_follow boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE actor uuid:=snownow_private.my_page_user(); target uuid;
BEGIN
  IF actor IS NULL OR p_profile IS NULL OR p_follow IS NULL THEN
    RAISE EXCEPTION 'Member profile required' USING ERRCODE='42501';
  END IF;
  SELECT p.user_id INTO target FROM public.user_profiles p WHERE p.public_id=p_profile AND p.is_public;
  IF target IS NULL OR actor=target THEN
    RAISE EXCEPTION 'Profile unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM snownow_private.lock_follow_pair(actor,target);
  PERFORM 1 FROM public.user_profiles p WHERE p.user_id=target FOR SHARE;
  IF NOT snownow_private.follow_profile_visible(actor,target) THEN
    RAISE EXCEPTION 'Profile unavailable' USING ERRCODE='42501';
  END IF;
  IF p_follow THEN
    INSERT INTO snownow_private.member_follows(follower,followed) VALUES(actor,target) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM snownow_private.member_follows WHERE follower=actor AND followed=target;
  END IF;
  RETURN QUERY SELECT * FROM public.snow_follow_status(p_profile);
END $$;

CREATE FUNCTION public.my_snow_follows(p_direction text,p_offset integer DEFAULT 0)
RETURNS TABLE(profile_id uuid,nickname text,avatar_jpeg text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH me AS (SELECT snownow_private.my_page_user() AS viewer),
  peers AS (
    SELECT f.followed AS peer,f.created_at,me.viewer
    FROM me JOIN snownow_private.member_follows f ON f.follower=me.viewer WHERE p_direction='following'
    UNION ALL
    SELECT f.follower,f.created_at,me.viewer
    FROM me JOIN snownow_private.member_follows f ON f.followed=me.viewer WHERE p_direction='followers'
  )
  SELECT p.public_id,p.nickname,p.avatar_jpeg FROM peers
  JOIN public.user_profiles p ON p.user_id=peers.peer
  WHERE snownow_private.follow_profile_visible(peers.viewer,peers.peer)
  ORDER BY peers.created_at DESC,p.public_id OFFSET greatest(0,p_offset) LIMIT 21
$$;

CREATE FUNCTION public.snow_post_follow_details(p_ids bigint[])
RETURNS TABLE(post_id bigint,is_guest boolean,profile_id uuid,nickname text,avatar_jpeg text,is_following boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT a.post_id,a.is_guest,a.profile_id,a.nickname,a.avatar_jpeg,
    EXISTS(SELECT 1 FROM public.user_profiles p JOIN snownow_private.member_follows f ON f.followed=p.user_id
      WHERE p.public_id=a.profile_id AND f.follower=snownow_private.my_page_user())
  FROM public.snow_post_author_details(p_ids) a
$$;

CREATE FUNCTION public.followed_snow_post_summaries(p_resort_ids integer[],p_day_start timestamptz)
RETURNS TABLE(resort text,latest jsonb,post_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  WITH mine AS (SELECT snownow_private.my_page_user() AS viewer), ranked AS (
    SELECT p.id,p.resort,p.area,p.snow_type,p.snowfall,p.roughness,p.crowd,p.comment,p.created_at,p.updated_at,
      count(*) OVER (PARTITION BY p.resort) AS post_count,
      row_number() OVER (PARTITION BY p.resort ORDER BY p.created_at DESC,p.id DESC) AS report_rank
    FROM mine
    JOIN snownow_private.member_follows f ON f.follower=mine.viewer
    JOIN snownow_private.snow_posts p ON p.user_id=f.followed
    JOIN public.resorts r ON r.name=p.resort
    WHERE cardinality(p_resort_ids)<=100 AND r.id=ANY(p_resort_ids) AND r.is_active
      AND p_day_start=(date_trunc('day',statement_timestamp() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo')
      AND p.created_at>=p_day_start AND p.created_at<p_day_start+interval '24 hours'
      AND snownow_private.follow_profile_visible(mine.viewer,f.followed)
      AND snownow_private.like_post_visible(p.id,p.created_at)
  )
  SELECT ranked.resort,to_jsonb(ranked)-'post_count'-'report_rank',ranked.post_count
  FROM ranked WHERE ranked.report_rank=1
$$;

REVOKE ALL ON FUNCTION public.snow_follow_status(uuid),public.set_snow_follow(uuid,boolean),
  public.my_snow_follows(text,integer),public.snow_post_follow_details(bigint[]),
  public.followed_snow_post_summaries(integer[],timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.snow_follow_status(uuid),public.set_snow_follow(uuid,boolean),
  public.my_snow_follows(text,integer),public.followed_snow_post_summaries(integer[],timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.snow_post_follow_details(bigint[]) TO anon,authenticated;
NOTIFY pgrst,'reload schema';

COMMIT;
