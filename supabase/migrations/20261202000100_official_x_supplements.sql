-- Optional supplement. No facility seeds, existing-view replacements, grants to writes by public roles, or cron.
BEGIN;

CREATE TABLE snownow_private.official_x_sources (
  resort_id integer PRIMARY KEY,
  hp_source_id bigint NOT NULL,
  x_user_id text NOT NULL CHECK (x_user_id ~ '^[1-9][0-9]{0,18}$'),
  x_handle text NOT NULL CHECK (x_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  allowed_fields text[] NOT NULL DEFAULT '{}' CHECK (allowed_fields <@ ARRAY['new_snow_cm']::text[]),
  access_allowed boolean NOT NULL DEFAULT false,
  publication_allowed boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT false,
  permission_note text NOT NULL DEFAULT '',
  FOREIGN KEY (hp_source_id, resort_id) REFERENCES snownow_private.official_sources(id, resort_id),
  CHECK (NOT enabled OR length(btrim(permission_note)) > 0)
);

CREATE TABLE snownow_private.official_x_attempts (
  resort_id integer NOT NULL REFERENCES snownow_private.official_x_sources(resort_id),
  day date NOT NULL,
  slot time NOT NULL CHECK (slot IN ('07:35','08:15','08:45')),
  claimed_at timestamptz NOT NULL,
  claimed_hp_source_id bigint NOT NULL,
  claimed_x_user_id text NOT NULL,
  claimed_x_handle text NOT NULL,
  finished_at timestamptz,
  accepted_publication_at timestamptz,
  revoked boolean NOT NULL DEFAULT false,
  post_id text CHECK (post_id ~ '^[1-9][0-9]{0,18}$'),
  published_at timestamptz,
  value_cm numeric(6,2) CHECK (value_cm BETWEEN 0 AND 1000),
  PRIMARY KEY (resort_id, day, slot),
  CHECK ((post_id IS NULL AND published_at IS NULL AND value_cm IS NULL)
      OR (post_id IS NOT NULL AND published_at IS NOT NULL AND value_cm IS NOT NULL AND finished_at IS NOT NULL)),
  CHECK ((claimed_at AT TIME ZONE 'Asia/Tokyo')::date = day),
  CHECK (published_at IS NULL OR ((published_at AT TIME ZONE 'Asia/Tokyo')::date = day AND published_at <= finished_at))
);
CREATE INDEX official_x_attempts_day_idx ON snownow_private.official_x_attempts(day);
ALTER TABLE snownow_private.official_x_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE snownow_private.official_x_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON snownow_private.official_x_sources, snownow_private.official_x_attempts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_official_x_slot(p_resort_id integer, p_hp_source_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_at timestamptz := statement_timestamp();
  jst timestamp := current_at AT TIME ZONE 'Asia/Tokyo';
  allowed_slot time;
  cfg snownow_private.official_x_sources%ROWTYPE;
  previous_at timestamptz;
  revoked_through timestamptz;
BEGIN
  SELECT slot INTO allowed_slot FROM unnest(ARRAY['07:35','08:15','08:45']::time[]) slot
  WHERE jst::time >= slot AND jst::time < slot + interval '20 minutes';
  IF allowed_slot IS NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO cfg FROM snownow_private.official_x_sources x
    JOIN snownow_private.official_sources s ON s.id = x.hp_source_id AND s.resort_id = x.resort_id
    JOIN public.official_morning_conditions b ON b.resort_id = x.resort_id AND b.source_url = s.source_url
    WHERE x.resort_id = p_resort_id AND x.hp_source_id = p_hp_source_id
      AND x.enabled AND x.access_allowed AND x.publication_allowed AND 'new_snow_cm' = ANY(x.allowed_fields)
      AND s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
      AND b.status IN ('success','missing') AND b.new_snow_cm IS NULL
    FOR UPDATE OF x;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Serialize the global budget check. The unique key also prevents per-facility replays.
  PERFORM pg_advisory_xact_lock(20261202, 1);
  IF (SELECT count(*) FROM snownow_private.official_x_attempts WHERE day = jst::date) >= 12 THEN RETURN NULL; END IF;
  INSERT INTO snownow_private.official_x_attempts
    (resort_id, day, slot, claimed_at, claimed_hp_source_id, claimed_x_user_id, claimed_x_handle)
    VALUES (cfg.resort_id, jst::date, allowed_slot, current_at, cfg.hp_source_id, cfg.x_user_id, cfg.x_handle)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT max(a.accepted_publication_at), max(a.accepted_publication_at) FILTER (WHERE a.revoked)
  INTO previous_at, revoked_through FROM snownow_private.official_x_attempts a
  WHERE a.resort_id = cfg.resort_id AND a.day = jst::date AND a.claimed_x_user_id = cfg.x_user_id;
  RETURN jsonb_build_object('user_id',cfg.x_user_id,'day',jst::date,'slot',to_char(allowed_slot, 'HH24:MI'),
    'claimed_at',current_at,'previous_at',previous_at,'revoked_through',revoked_through);
END $$;

CREATE FUNCTION public.finish_official_x_slot(
  p_resort_id integer, p_claimed_at timestamptz, p_post_id text, p_published_at timestamptz, p_value_cm numeric
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE completion timestamptz := statement_timestamp();
BEGIN
  IF p_claimed_at IS NULL OR p_claimed_at > completion OR completion - p_claimed_at > interval '5 minutes'
    OR ((p_post_id IS NULL OR p_published_at IS NULL OR p_value_cm IS NULL)
       AND (p_post_id IS NOT NULL OR p_published_at IS NOT NULL OR p_value_cm IS NOT NULL)) THEN RETURN false;
  END IF;
  UPDATE snownow_private.official_x_attempts a SET
    finished_at = completion, post_id = p_post_id, published_at = p_published_at, value_cm = p_value_cm,
    accepted_publication_at = p_published_at
  FROM snownow_private.official_x_sources s
  WHERE a.resort_id = p_resort_id AND a.claimed_at = p_claimed_at AND a.finished_at IS NULL
    AND s.resort_id = a.resort_id AND s.enabled AND s.access_allowed AND s.publication_allowed
    AND 'new_snow_cm' = ANY(s.allowed_fields)
    AND s.hp_source_id = a.claimed_hp_source_id AND s.x_user_id = a.claimed_x_user_id AND s.x_handle = a.claimed_x_handle
    AND (p_published_at IS NULL OR NOT EXISTS (
      SELECT 1 FROM snownow_private.official_x_attempts previous
      WHERE previous.resort_id = a.resort_id AND previous.day = a.day AND previous.claimed_x_user_id = a.claimed_x_user_id
        AND (previous.accepted_publication_at > p_published_at
          OR (previous.revoked AND previous.accepted_publication_at = p_published_at))
    ));
  RETURN FOUND;
END $$;

-- Retain attempts for quotas. Clear the measurement and reference on notification.
CREATE FUNCTION public.revoke_official_x_post(p_resort_id integer, p_post_id text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE changed bigint;
BEGIN
  -- Serialize against writes for this source and reserve any unfinished slot for the day.
  PERFORM 1 FROM snownow_private.official_x_sources s WHERE s.resort_id = p_resort_id FOR UPDATE;
  UPDATE snownow_private.official_x_attempts
    SET post_id = NULL, published_at = NULL, value_cm = NULL, revoked = true, finished_at = coalesce(finished_at, statement_timestamp())
  WHERE resort_id = p_resort_id AND (post_id = p_post_id OR
    (finished_at IS NULL AND day = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END $$;

REVOKE ALL ON FUNCTION public.claim_official_x_slot(integer,bigint),
  public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric),
  public.revoke_official_x_post(integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_official_x_slot(integer,bigint),
  public.finish_official_x_slot(integer,timestamptz,text,timestamptz,numeric),
  public.revoke_official_x_post(integer,text) TO service_role;

CREATE VIEW public.official_x_snowfall WITH (security_barrier = true) AS
SELECT x.resort_id, a.value_cm, '昨日から'::text AS period, a.day AS information_date,
       a.published_at, a.finished_at AS fetched_at, a.finished_at + interval '2 hours' AS expires_at,
       'https://x.com/' || x.x_handle || '/status/' || a.post_id AS source_url
FROM snownow_private.official_x_sources x
JOIN snownow_private.official_sources s ON s.id = x.hp_source_id AND s.resort_id = x.resort_id
JOIN public.official_morning_conditions b ON b.resort_id = x.resort_id AND b.source_url = s.source_url
CROSS JOIN LATERAL (
  SELECT * FROM snownow_private.official_x_attempts a
  WHERE a.resort_id = x.resort_id AND a.day = (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date
  ORDER BY a.slot DESC LIMIT 1
) a
WHERE x.enabled AND x.access_allowed AND x.publication_allowed AND 'new_snow_cm' = ANY(x.allowed_fields)
  AND s.enabled AND s.access_permission = 'allowed' AND s.publication_permission = 'allowed'
  AND b.status IN ('success','missing') AND b.new_snow_cm IS NULL
  AND a.claimed_hp_source_id = x.hp_source_id AND a.claimed_x_user_id = x.x_user_id AND a.claimed_x_handle = x.x_handle
  AND a.post_id IS NOT NULL AND a.finished_at <= statement_timestamp() AND statement_timestamp() < a.finished_at + interval '2 hours';
REVOKE ALL ON public.official_x_snowfall FROM PUBLIC;
GRANT SELECT ON public.official_x_snowfall TO anon, authenticated;
COMMIT;
