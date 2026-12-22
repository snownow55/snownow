-- Development only: snownow-dev (viidjrhaoxcvunbfdbni). Never run on production.
-- Bundled from f8c2e6b. Run the entire file once. New guest posting stays disabled.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $guard$
BEGIN
 IF (SELECT md5(string_agg(id::text,',' ORDER BY id)) FROM auth.users)
      IS DISTINCT FROM '97490a884c853dc23ba53e91dc0cc18e' OR (SELECT count(*) FROM snownow_private.snow_posts) <> 7 THEN
   RAISE EXCEPTION 'DEV_SNAPSHOT_CHANGED_OR_WRONG_PROJECT';
 END IF;
 IF to_regclass('snownow_private.guest_control') IS NOT NULL THEN
   RAISE EXCEPTION 'ALREADY_INSTALLED_RUN_READONLY_AUDIT_ONLY';
 END IF;
END $guard$;
CREATE TEMP TABLE before_guest_change ON COMMIT DROP AS
SELECT
 (SELECT md5(jsonb_agg(to_jsonb(p)-'guest_id' ORDER BY p.id)::text) FROM snownow_private.snow_posts p) AS posts,
 (SELECT md5(jsonb_agg(to_jsonb(l) ORDER BY l.user_id)::text) FROM snownow_private.post_limits l) AS cooldowns,
 (SELECT md5(jsonb_agg(id ORDER BY id)::text) FROM auth.users) AS accounts,
 md5(pg_get_viewdef('public.official_morning_conditions'::regclass)) AS morning;

SET LOCAL lock_timeout = '3s';
-- Only a verified member can use the original insert RPC or its writer policy.
-- Retain ownership of historic Supabase guest posts for edit/delete.
CREATE OR REPLACE FUNCTION snownow_private.posting_user_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT snownow_private.posting_user_verified()
$$;

CREATE TABLE snownow_private.guest_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO snownow_private.guest_control DEFAULT VALUES;
CREATE TABLE snownow_private.guest_identities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 token_hash text UNIQUE NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 last_success_at timestamptz, suspended boolean NOT NULL DEFAULT false
);
CREATE TABLE snownow_private.guest_attempts (
 ip_hash text PRIMARY KEY CHECK(ip_hash ~ '^[0-9a-f]{64}$'),
 started_at timestamptz NOT NULL, attempts integer NOT NULL
);
CREATE INDEX guest_attempt_age ON snownow_private.guest_attempts(started_at);
ALTER TABLE snownow_private.guest_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.guest_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.guest_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.guest_control,snownow_private.guest_identities,snownow_private.guest_attempts
 FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE snownow_private.snow_posts ALTER COLUMN user_id DROP NOT NULL,
 ADD COLUMN guest_id uuid REFERENCES snownow_private.guest_identities(id),
 ADD CONSTRAINT one_post_owner CHECK(num_nonnulls(user_id,guest_id)=1);
CREATE INDEX snow_guest_owner ON snownow_private.snow_posts(guest_id,id) WHERE guest_id IS NOT NULL;
ALTER TABLE snownow_private.user_blocks ALTER COLUMN blocked DROP NOT NULL,
 ADD COLUMN guest_id uuid REFERENCES snownow_private.guest_identities(id),
 ADD CONSTRAINT one_block_target CHECK(num_nonnulls(blocked,guest_id)=1),
 ADD UNIQUE(blocker,guest_id);

-- Server only. No caller-supplied owner UUID. Keep lock through commit.
CREATE FUNCTION public.guest_post_operation(
 op text, token_hash_in text, ip_hash_in text DEFAULT NULL, post_id bigint DEFAULT NULL, payload jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid; last_post timestamptz; paused boolean; enabled_now boolean;
 current_time_at timestamptz := clock_timestamp(); attempts_now int; remaining int;
BEGIN
 IF token_hash_in IS NULL OR token_hash_in !~ '^[0-9a-f]{64}$' THEN RAISE invalid_parameter_value; END IF;
 IF op='create' THEN
   SELECT enabled INTO enabled_now FROM snownow_private.guest_control WHERE singleton FOR SHARE;
 ELSE
   SELECT enabled INTO enabled_now FROM snownow_private.guest_control WHERE singleton;
 END IF;
 IF op IN ('attempt','create') AND enabled_now IS NOT TRUE THEN RETURN '{"disabled":true}'; END IF;
 IF op='attempt' THEN
   IF ip_hash_in IS NULL OR ip_hash_in !~ '^[0-9a-f]{64}$' THEN RAISE invalid_parameter_value; END IF;
   DELETE FROM snownow_private.guest_attempts WHERE ip_hash IN
    (SELECT ip_hash FROM snownow_private.guest_attempts WHERE started_at<current_time_at-interval '1 day' LIMIT 64 FOR UPDATE SKIP LOCKED);
   INSERT INTO snownow_private.guest_attempts AS a VALUES(ip_hash_in,current_time_at,1)
   ON CONFLICT(ip_hash) DO UPDATE SET
    started_at=CASE WHEN a.started_at<=current_time_at-interval '1 hour' THEN current_time_at ELSE a.started_at END,
    attempts=CASE WHEN a.started_at<=current_time_at-interval '1 hour' THEN 1 ELSE least(31,a.attempts+1) END
   RETURNING attempts INTO attempts_now;
   IF attempts_now>30 THEN RETURN '{"limited":true}'; END IF;
 END IF;
 IF op='create' THEN
   INSERT INTO snownow_private.guest_identities(token_hash) VALUES(token_hash_in) ON CONFLICT DO NOTHING;
 END IF;
 SELECT id,last_success_at,suspended INTO actor,last_post,paused FROM snownow_private.guest_identities
  WHERE token_hash=token_hash_in FOR UPDATE;
 current_time_at:=clock_timestamp();
 remaining:=greatest(0,ceil(extract(epoch FROM last_post+interval '1 hour'-current_time_at))::int);
 IF op='status' OR op='attempt' OR (op='create' AND remaining>0) THEN
   RETURN jsonb_build_object('enabled',enabled_now IS TRUE AND paused IS NOT TRUE,
    'allowed',remaining=0,'retryAfterSeconds',remaining,'serverTime',current_time_at,
    'nextAllowedAt',last_post+interval '1 hour','ids',
    coalesce((SELECT jsonb_agg(id) FROM snownow_private.snow_posts WHERE guest_id=actor AND
      created_at>=date_trunc('day',current_time_at AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo'),'[]'::jsonb));
 END IF;
 IF actor IS NULL THEN RETURN 'false'; END IF;
 IF op='delete' THEN
   DELETE FROM snownow_private.snow_posts WHERE guest_id=actor AND id=post_id;
   RETURN to_jsonb(FOUND);
 END IF;
 IF paused THEN RAISE insufficient_privilege; END IF;
 -- The same CHECK constraints and post_content_safety trigger enforce the body.
 IF op='edit' THEN
   UPDATE snownow_private.snow_posts SET area=payload->>'area',snow_type=payload->>'snow_type',
    snowfall=payload->>'snowfall',roughness=payload->>'roughness',crowd=payload->>'crowd',
    comment=payload->>'comment',updated_at=current_time_at WHERE guest_id=actor AND id=post_id;
   RETURN to_jsonb(FOUND);
 END IF;
 IF op IS DISTINCT FROM 'create' OR NOT EXISTS(SELECT 1 FROM public.resorts WHERE name=payload->>'resort' AND is_active)
 THEN RAISE invalid_parameter_value; END IF;
 INSERT INTO snownow_private.snow_posts(guest_id,resort,area,snow_type,snowfall,roughness,crowd,comment,created_at)
 VALUES(actor,payload->>'resort',payload->>'area',payload->>'snow_type',payload->>'snowfall',
   payload->>'roughness',payload->>'crowd',payload->>'comment',current_time_at);
 UPDATE snownow_private.guest_identities SET last_success_at=current_time_at WHERE id=actor;
 RETURN '{"ok":true}';
END $$;
REVOKE ALL ON FUNCTION public.guest_post_operation(text,text,text,bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.guest_post_operation(text,text,text,bigint,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION snownow_private.reader_can_see_post(p_post bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT EXISTS(SELECT 1 FROM snownow_private.snow_posts p WHERE p.id=p_post
 AND NOT EXISTS(SELECT 1 FROM snownow_private.guest_identities g WHERE g.id=p.guest_id AND g.suspended)
 AND NOT EXISTS(SELECT 1 FROM snownow_private.hidden_posts h WHERE h.post_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM snownow_private.suspended_authors s WHERE s.user_id=p.user_id)
 AND NOT EXISTS(SELECT 1 FROM snownow_private.user_blocks b WHERE b.blocker=snownow_private.current_user_id() AND (b.blocked=p.user_id OR b.guest_id=p.guest_id)))
$$;

CREATE OR REPLACE FUNCTION public.report_snow_post(p_post bigint,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE actor uuid:=snownow_private.current_user_id();author uuid;
BEGIN
 IF actor IS NULL OR NOT snownow_private.posting_user_verified() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR p_reason NOT IN('abuse','spam','personal_information','dangerous','other') THEN RAISE EXCEPTION 'Invalid reason' USING ERRCODE='22023'; END IF;
 SELECT user_id INTO author FROM snownow_private.snow_posts WHERE id=p_post;
 IF NOT FOUND OR author=actor OR NOT snownow_private.reader_can_see_post(p_post) THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,241124));
 IF EXISTS(SELECT 1 FROM snownow_private.post_reports WHERE reporter=actor AND post_id=p_post) THEN RETURN true; END IF;
 IF (SELECT count(*) FROM snownow_private.post_reports WHERE reporter=actor AND created_at>=date_trunc('day',clock_timestamp() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo')>=20 THEN RAISE EXCEPTION 'Report limit reached' USING ERRCODE='22023'; END IF;
 INSERT INTO snownow_private.post_reports(reporter,post_id,reason) VALUES(actor,p_post,p_reason);
 RETURN true;
END$$;

CREATE OR REPLACE FUNCTION public.block_snow_post_author(p_post bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE actor uuid:=snownow_private.current_user_id();author uuid; guest uuid;
BEGIN
 IF actor IS NULL OR NOT snownow_private.posting_user_verified() THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT user_id,guest_id INTO author,guest FROM snownow_private.snow_posts WHERE id=p_post;
 IF NOT FOUND OR author=actor THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,241124));
 IF EXISTS(SELECT 1 FROM snownow_private.user_blocks WHERE blocker=actor AND (blocked=author OR guest_id=guest)) THEN RETURN true; END IF;
 IF NOT snownow_private.reader_can_see_post(p_post) OR (SELECT count(*) FROM snownow_private.user_blocks WHERE blocker=actor)>=500 THEN RAISE EXCEPTION 'Block unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO snownow_private.user_blocks(blocker,blocked,guest_id) VALUES(actor,author,guest);
 RETURN true;
END$$;

CREATE OR REPLACE FUNCTION public.snow_post_reactions(p_ids bigint[])
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
 SELECT p.id, count(l.post_id), coalesce(bool_or(l.user_id=actor.id),false),
   actor.id IS NOT NULL AND actor.id IS DISTINCT FROM p.user_id
 FROM (SELECT snownow_private.my_page_user() AS id) actor
 CROSS JOIN snownow_private.snow_posts p
 LEFT JOIN snownow_private.snow_post_likes l ON l.post_id=p.id
 WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids) AND snownow_private.like_post_visible(p.id,p.created_at)
 GROUP BY p.id,p.user_id,actor.id
$$;

CREATE OR REPLACE FUNCTION public.set_snow_post_like(p_post bigint,p_liked boolean)
RETURNS TABLE(post_id bigint,like_count bigint,liked boolean,can_like boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET row_security=off AS $$
DECLARE
  actor uuid := snownow_private.my_page_user();
  author uuid;
  posted timestamptz;
BEGIN
  IF actor IS NULL OR p_liked IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  SELECT p.user_id,p.created_at INTO author,posted FROM snownow_private.snow_posts p WHERE p.id=p_post FOR KEY SHARE;
  IF NOT FOUND OR actor=author OR NOT snownow_private.like_post_visible(p_post,posted)
    THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='42501'; END IF;
  IF p_liked THEN
    INSERT INTO snownow_private.snow_post_likes VALUES(p_post,actor) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM snownow_private.snow_post_likes l WHERE l.post_id=p_post AND l.user_id=actor;
  END IF;
  RETURN QUERY SELECT * FROM public.snow_post_reactions(ARRAY[p_post]);
END $$;

CREATE OR REPLACE FUNCTION public.snow_post_authors(p_ids bigint[])
RETURNS TABLE(post_id bigint, is_guest boolean, profile_id uuid, nickname text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET row_security=off AS $$
  SELECT p.id, p.guest_id IS NOT NULL OR u.is_anonymous IS TRUE, profile.public_id, profile.nickname
  FROM snownow_private.snow_posts p
  LEFT JOIN auth.users u ON u.id=p.user_id
  LEFT JOIN public.user_profiles profile ON profile.user_id=p.user_id
    AND snownow_private.follow_profile_visible(snownow_private.my_page_user(),profile.user_id)
  WHERE cardinality(p_ids)<=100 AND p.id=ANY(p_ids)
    AND snownow_private.like_post_visible(p.id,p.created_at)
$$;

CREATE TEMP TABLE guest_audit ON COMMIT DROP AS
SELECT checks.*,
 (SELECT ROW(b.*) IS NOT DISTINCT FROM ROW(n.*)
    FROM before_guest_change b CROSS JOIN (
SELECT
 (SELECT md5(jsonb_agg(to_jsonb(p)-'guest_id' ORDER BY p.id)::text) FROM snownow_private.snow_posts p) AS posts,
 (SELECT md5(jsonb_agg(to_jsonb(l) ORDER BY l.user_id)::text) FROM snownow_private.post_limits l) AS cooldowns,
 (SELECT md5(jsonb_agg(id ORDER BY id)::text) FROM auth.users) AS accounts,
 md5(pg_get_viewdef('public.official_morning_conditions'::regclass)) AS morning
    ) n) AS data_and_morning_unchanged
FROM (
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
FROM permissions
) checks;
DO $verify$
BEGIN
 IF (SELECT count(*) FROM guest_audit) <> 1 OR EXISTS (
   SELECT FROM guest_audit a, LATERAL jsonb_each(to_jsonb(a)) v
   WHERE v.value IS DISTINCT FROM 'true'::jsonb
 ) THEN RAISE EXCEPTION 'GUEST_ROLLOUT_AUDIT_FAILED'; END IF;
END $verify$;
SELECT * FROM guest_audit;
COMMIT;
