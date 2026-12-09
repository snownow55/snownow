-- Run with a disposable database containing the application migrations.
BEGIN;
DO $$BEGIN
 IF snownow_private.snow_season_start('2026-10-31')<>'2025-11-01'
   OR snownow_private.snow_season_start('2026-11-01')<>'2026-11-01'
 THEN RAISE EXCEPTION 'season boundary regression'; END IF;
END$$;
INSERT INTO auth.users(id,email,email_confirmed_at,is_anonymous) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000001','author@example.invalid',now(),false),
 ('aaaaaaaa-0000-0000-0000-000000000002','reader@example.invalid',now(),false);
ALTER TABLE snownow_private.snow_posts DISABLE TRIGGER USER;
INSERT INTO snownow_private.snow_posts(id,user_id,resort,area,snow_type,snowfall,roughness,crowd,comment,created_at)
OVERRIDING SYSTEM VALUE
SELECT f.id,'aaaaaaaa-0000-0000-0000-000000000001',r.name,'中腹','パウダー','ほぼ無し','きれい','普通','fixture',
  f.day::timestamp AT TIME ZONE 'Asia/Tokyo'
FROM (
  SELECT 900001 AS id, (now() AT TIME ZONE 'Asia/Tokyo')::date AS day, 1 AS resort
  UNION ALL SELECT 900002,(now() AT TIME ZONE 'Asia/Tokyo')::date,2
  UNION ALL SELECT 900003,(now() AT TIME ZONE 'Asia/Tokyo')::date-1,1
  UNION ALL SELECT 900004,(now() AT TIME ZONE 'Asia/Tokyo')::date,1
) f CROSS JOIN LATERAL (SELECT name FROM public.resorts ORDER BY id OFFSET f.resort-1 LIMIT 1) r;
ALTER TABLE snownow_private.snow_posts ENABLE TRIGGER USER;
INSERT INTO snownow_private.hidden_posts(post_id) VALUES(900004);
INSERT INTO snownow_private.snow_post_likes VALUES(900003,'aaaaaaaa-0000-0000-0000-000000000002');

SET LOCAL ROLE anon;
DO $$BEGIN
  IF (SELECT count(*) FROM public.snow_post_reactions(ARRAY[900001,900003]::bigint[]))<>1 THEN
    RAISE EXCEPTION 'guest counts missing or archived posts exposed';
  END IF;
  BEGIN PERFORM public.set_snow_post_like(900001,true); RAISE EXCEPTION 'guest like allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000002',true);
DO $$BEGIN
  IF (SELECT count(*) FROM public.snow_post_reactions(ARRAY[900001,900002,900003,900004]::bigint[]))<>2 THEN
    RAISE EXCEPTION 'private or old reactions leaked';
  END IF;
  PERFORM public.set_snow_post_like(900001,true);
  PERFORM public.set_snow_post_like(900001,true);
  IF (SELECT like_count FROM public.snow_post_reactions(ARRAY[900001]::bigint[]))<>1 THEN RAISE EXCEPTION 'duplicate'; END IF;
  PERFORM public.set_snow_post_like(900001,false);
  IF (SELECT like_count FROM public.snow_post_reactions(ARRAY[900001]::bigint[]))<>0 THEN RAISE EXCEPTION 'unlike'; END IF;
  PERFORM public.set_snow_post_like(900001,true);
  BEGIN PERFORM public.set_snow_post_like(900003,false); RAISE EXCEPTION 'old unlike allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.set_snow_post_like(900004,true); RAISE EXCEPTION 'hidden like allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO snownow_private.snow_post_likes VALUES(900002,auth.uid()); RAISE EXCEPTION 'direct insert allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS(SELECT FROM public.my_snow_posts()) THEN RAISE EXCEPTION 'other history leaked'; END IF;
  BEGIN INSERT INTO public.user_profiles(user_id,nickname) VALUES('aaaaaaaa-0000-0000-0000-000000000001','forged');
    RAISE EXCEPTION 'profile ownership bypassed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
INSERT INTO public.user_profiles(nickname) VALUES('Reader');
INSERT INTO public.user_favorite_resorts(resort_id) SELECT id FROM public.resorts ORDER BY id LIMIT 1;
SELECT public.block_snow_post_author(900001);
DO $$BEGIN
  IF EXISTS(SELECT FROM public.snow_post_reactions(ARRAY[900001]::bigint[])) THEN RAISE EXCEPTION 'blocked reactions leaked'; END IF;
  BEGIN PERFORM public.set_snow_post_like(900001,false); RAISE EXCEPTION 'blocked unlike allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;

SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
DO $$DECLARE s jsonb; BEGIN
  BEGIN PERFORM public.set_snow_post_like(900002,true); RAISE EXCEPTION 'self like allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS(SELECT FROM public.user_profiles) OR EXISTS(SELECT FROM public.user_favorite_resorts) THEN RAISE EXCEPTION 'private preferences leaked'; END IF;
  IF (SELECT count(*) FROM public.my_snow_posts())<>4 THEN RAISE EXCEPTION 'missing owner history'; END IF;
  s:=public.my_snow_season();
  IF (s->>'today')::date<>(now() AT TIME ZONE 'Asia/Tokyo')::date OR right(s->>'start',5)<>'11-01' THEN
    RAISE EXCEPTION 'incorrect JST season';
  END IF;
  IF (s->>'day_count')::int<>(SELECT count(DISTINCT day) FROM
      (VALUES ((s->>'today')::date),((s->>'today')::date-1)) d(day) WHERE day >= (s->>'start')::date)
    OR (s->>'like_count')::int<>1+(((s->>'today')::date>(s->>'start')::date)::int)
    THEN RAISE EXCEPTION 'incorrect deduplicated days or archived likes'; END IF;
  IF NOT public.delete_snow_post(900001) THEN RAISE EXCEPTION 'existing owner delete failed'; END IF;
  IF (public.my_snow_season()->>'post_count')::int <> (s->>'post_count')::int-1 THEN RAISE EXCEPTION 'stale post count'; END IF;
  IF NOT public.delete_snow_post(900002) OR NOT public.delete_snow_post(900004) THEN RAISE EXCEPTION 'owner delete failed'; END IF;
  IF (public.my_snow_season()->>'day_count')::int<>(s->>'day_count')::int-1 THEN RAISE EXCEPTION 'stale day count'; END IF;
END$$;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$BEGIN
  IF EXISTS(SELECT FROM public.snow_post_reactions(ARRAY[900003]::bigint[])) THEN RAISE EXCEPTION 'guest old counts leaked'; END IF;
  BEGIN PERFORM public.my_snow_posts(); RAISE EXCEPTION 'guest history allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
DELETE FROM auth.users WHERE id='aaaaaaaa-0000-0000-0000-000000000002';
DO $$BEGIN
  IF EXISTS(SELECT FROM public.user_profiles) OR EXISTS(SELECT FROM public.user_favorite_resorts)
    OR EXISTS(SELECT FROM snownow_private.snow_post_likes WHERE post_id BETWEEN 900001 AND 900004)
  THEN RAISE EXCEPTION 'account cascade incomplete'; END IF;
END$$;
ROLLBACK;
