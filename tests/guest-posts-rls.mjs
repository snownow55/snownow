import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const { PGlite } = await import(process.env.OWNER_PGLITE_MODULE);
const db = new PGlite();
const migrations = ["20261115000100", "20261120000100", "20261121000300", "20261121000400", "20261122000100",
  "20261122000200", "20261124000200", "20261207000100", "20261208000100", "20261208000200", "20261208000300", "20261208000400"];
const guest = "11111111-1111-4111-8111-111111111111";
const member = "22222222-2222-4222-8222-222222222222";
const reader = "44444444-4444-4444-8444-444444444444";
const unconfirmed = "33333333-3333-4333-8333-333333333333";
const role = (name, id = "") => db.exec(`RESET ROLE; SET ROLE ${name}; SET request.jwt.claim.sub='${id}';`);
const sample = { resort: "", area: "山頂・上部", snow_type: "湿雪", snowfall: "ほぼ無し", roughness: "きれい", crowd: "普通", comment: "local test" };
const post = async (payload = sample) => (await db.query("SELECT public.submit_snow_post($1::jsonb) AS result", [JSON.stringify(payload)])).rows[0].result;

try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE ROLE supabase_auth_admin; CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,is_anonymous boolean);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated,anon;
    INSERT INTO auth.users VALUES
      ('${guest}',NULL,NULL,true),
      ('${member}','member@example.test',now(),false),
      ('${reader}','reader@example.test',now(),false),
      ('${unconfirmed}','unconfirmed@example.test',NULL,false);`);
  for (const file of readdirSync("supabase/migrations").sort().filter((name) => migrations.some((id) => name.startsWith(id)))) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }
  const { rows: audit } = await db.query(readFileSync("supabase/audit/guest-posts-development-readonly.sql", "utf8"));
  assert.ok(audit.every((row) => row.ok), JSON.stringify(audit));
  const profileAudit = await db.query(readFileSync("supabase/audit/public-profile-development-readonly.sql", "utf8"));
  assert.ok(profileAudit.rows.every((row) => row.ok), JSON.stringify(profileAudit.rows));
  const bioAudit = await db.query(readFileSync("supabase/audit/profile-bio-development-readonly.sql", "utf8"));
  assert.ok(bioAudit.rows.every((row) => row.ok), JSON.stringify(bioAudit.rows));
  const followAudit = await db.query(readFileSync("supabase/audit/member-follows-development-readonly.sql", "utf8"));
  assert.ok(followAudit.rows.every((row) => row.ok), JSON.stringify(followAudit.rows));
  const { rows: [resort] } = await db.query("SELECT id,name FROM public.resorts WHERE is_active ORDER BY id LIMIT 1");
  sample.resort = resort.name;

  await role("anon");
  await assert.rejects(post(), { code: "42501" });
  await role("authenticated", unconfirmed);
  await assert.rejects(post(), { code: "42501" });

  await role("authenticated", guest);
  await assert.rejects(post({ ...sample, comment: "死ね" }), { code: "22023" });
  assert.equal((await post()).allowed, true);
  assert.equal((await post()).allowed, false);
  assert.equal((await db.query("SELECT my_snow_season() AS result")).rows[0].result, null);
  assert.equal((await db.query("SELECT * FROM my_snow_posts()")).rows.length, 0);
  await assert.rejects(db.exec("INSERT INTO user_profiles(nickname) VALUES ('guest')"), { code: "42501" });
  await assert.rejects(db.exec(`INSERT INTO user_favorite_resorts(resort_id) VALUES (${resort.id})`), { code: "42501" });
  await assert.rejects(db.exec("INSERT INTO user_region_preferences(region_codes) VALUES ('{}')"), { code: "42501" });

  // Upgrade with a historic guest post. The old JWT must no longer create posts.
  await db.exec("RESET ROLE");
  await db.exec(readFileSync("supabase/migrations/20261221000100_isolated_guest_posts.sql", "utf8"));
  const auditGuest = await db.query(readFileSync("supabase/audit/isolated-guest-posts-readonly.sql", "utf8"));
  assert.ok(Object.values(auditGuest.rows[0]).every(value => value === true));
  const operation = async (op, hash = "a".repeat(64), id = null, payload = sample) =>
    (await db.query("SELECT public.guest_post_operation($1,$2,$3,$4,$5) AS result",
      [op, hash, "c".repeat(64), id, JSON.stringify(payload)])).rows[0].result;
  for (const [name, actor] of [["anon", ""], ["authenticated", guest], ["authenticated", member]]) {
    await role(name,actor);
    await assert.rejects(operation("create"), {code:"42501"});
  }
  await role("authenticated", guest);
  await assert.rejects(post(), {code:"42501"});
  assert.equal((await db.query("SELECT cardinality(my_post_ids()) AS n")).rows[0].n,1);
  await role("service_role");
  assert.equal((await operation("create")).disabled,true);
  await db.exec("RESET ROLE; UPDATE snownow_private.guest_control SET enabled=true");
  await role("service_role");
  for(let i=0;i<30;i++) assert.equal((await operation("attempt")).allowed,true);
  assert.equal((await operation("attempt")).limited,true);
  await assert.rejects(operation("create",undefined,null,{...sample,comment:"死ね"}),{code:"22023"});
  await assert.rejects(operation("create",undefined,null,{...sample,resort:"missing"}),{code:"22023"});
  assert.equal((await operation("create")).ok,true);
  const status = await operation("status");
  assert.equal(status.ids.length,1);
  const [id] = status.ids;
  assert.equal((await operation("create")).allowed,false);
  assert.equal(await operation("edit","d".repeat(64),id),false);
  assert.equal(await operation("delete","d".repeat(64),id),false);
  assert.equal(await operation("edit",undefined,id,{...sample,comment:"edited"}),true);
  await role("anon");
  assert.equal((await db.query("SELECT comment FROM public.snow_posts WHERE id=$1",[id])).rows[0].comment,"edited");
  assert.equal((await db.query("SELECT * FROM public.snow_post_follow_details(ARRAY[$1]::bigint[])",[id])).rows[0].is_guest,true);
  await role("authenticated",reader);
  await db.query("SELECT * FROM public.set_snow_post_like($1,true)",[id]);
  await db.query("SELECT public.report_snow_post($1,'spam')",[id]);
  await db.query("SELECT public.block_snow_post_author($1)",[id]);
  assert.equal((await db.query("SELECT id FROM public.snow_posts WHERE id=$1",[id])).rows.length,0);
  await db.exec("RESET ROLE; UPDATE snownow_private.guest_control SET enabled=false");
  await role("service_role");
  assert.equal(await operation("delete",undefined,id),true);
  assert.equal((await operation("status")).allowed,false);
  assert.equal((await operation("create")).disabled,true);
  console.log("PASS: isolation, flag, abuse, ownership, cooldown after deletion, visibility, like, report, block.");
  await role("authenticated", member);
  assert.equal((await post()).allowed, true);
  const profile = (await db.query("INSERT INTO user_profiles(nickname,is_public) VALUES ('Skier',true) RETURNING public_id")).rows[0];
  assert.notEqual(profile.public_id, member);
  const avatar = "data:image/jpeg;base64,/9j/AA==";
  const saved = (await db.query(`INSERT INTO user_profiles (user_id,nickname,avatar_jpeg,is_public)
    VALUES ($1,'Skier',$2,true) ON CONFLICT (user_id) DO UPDATE
    SET nickname=excluded.nickname,avatar_jpeg=excluded.avatar_jpeg,is_public=excluded.is_public
    RETURNING is_public,public_id,avatar_jpeg`, [member, avatar])).rows[0];
  assert.deepEqual(saved, { is_public: true, public_id: profile.public_id, avatar_jpeg: avatar });
  const bio = "雪の日 ☃️\n<script>plain text</script>";
  const updateBio = (value) => db.query("UPDATE user_profiles SET bio=$1 WHERE user_id=$2", [value, member]);
  await updateBio("🏂".repeat(200));
  await assert.rejects(updateBio("🏂".repeat(201)), { code: "23514" });
  await assert.rejects(updateBio("死\nね"), { code: "22023" });
  await updateBio(bio);
  const saveVisibility = (value) => db.query(`INSERT INTO user_profiles(user_id,is_public) VALUES ($1,$2)
    ON CONFLICT (user_id) DO UPDATE SET is_public=excluded.is_public
    RETURNING public_id,bio,avatar_jpeg,is_public`, [member, value]);
  const details = () => db.query("SELECT * FROM public.public_snow_profile_details($1)", [profile.public_id]);
  const summary = () => db.query("SELECT * FROM public.public_snow_profile_summary($1)", [profile.public_id]);
  const publicProfile = () => db.query("SELECT * FROM public.public_snow_profile($1)", [profile.public_id]);
  assert.deepEqual((await publicProfile()).rows[0], { nickname: "Skier", avatar_jpeg: avatar });

  await db.exec("RESET ROLE");
  const { rows: [guestPost] } = await db.query("SELECT id FROM snownow_private.snow_posts WHERE user_id=$1", [guest]);
  const { rows: [memberPost] } = await db.query("SELECT id FROM snownow_private.snow_posts WHERE user_id=$1", [member]);
  // A second report on the same day must not increment ski days.
  await db.query(`INSERT INTO snownow_private.snow_posts
    (user_id,resort,area,snow_type,snowfall,roughness,crowd,comment,created_at)
    VALUES ($1,$2,'山頂・上部','パウダー','ほぼ無し','きれい','普通','same day',statement_timestamp())`, [member, resort.name]);
  const dates = (await db.query(`SELECT (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today,
    snownow_private.snow_season_start((statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date) AS season_start`)).rows[0];
  const insertReport = (date) => db.query(`INSERT INTO snownow_private.snow_posts
    (user_id,resort,area,snow_type,snowfall,roughness,crowd,comment,created_at)
    VALUES ($1,$2,'中腹','パウダー','ほぼ無し','きれい','普通','historical private text',
      $3::date::timestamp AT TIME ZONE 'Asia/Tokyo') RETURNING id`, [member, resort.name, date]);
  const minusDay = (day) => new Date(new Date(day).getTime() - 86_400_000).toISOString().slice(0, 10);
  const yesterday = minusDay(dates.today);
  const yesterdayInSeason = yesterday >= new Date(dates.season_start).toISOString().slice(0, 10);
  const previous = (await insertReport(yesterday)).rows[0];
  await insertReport(minusDay(dates.season_start));
  await db.query("INSERT INTO snownow_private.snow_post_likes VALUES ($1,$2)", [previous.id, reader]);
  await role("authenticated", reader);
  assert.deepEqual((await publicProfile()).rows[0], { nickname: "Skier", avatar_jpeg: avatar });
  await db.query("SELECT public.set_snow_post_like($1,true)", [memberPost.id]);
  const viewerRows = await db.query("SELECT * FROM public.snow_post_author_details($1::bigint[])", [[memberPost.id]]);
  assert.deepEqual(viewerRows.rows[0], { post_id: memberPost.id, is_guest: false, profile_id: profile.public_id, nickname: "Skier", avatar_jpeg: avatar });
  const publicTotals = { day_count: yesterdayInSeason ? 2 : 1, post_count: yesterdayInSeason ? 3 : 2, like_count: yesterdayInSeason ? 2 : 1 };
  assert.deepEqual((await details()).rows[0], { nickname: "Skier", avatar_jpeg: avatar, ...publicTotals, bio });
  await role("authenticated", member);
  const ownTotals = (await db.query("SELECT public.my_snow_season() AS totals")).rows[0].totals;
  for (const key of Object.keys(publicTotals)) assert.equal(ownTotals[key], publicTotals[key]);
  assert.deepEqual((await saveVisibility(false)).rows[0], {
    public_id: profile.public_id, bio, avatar_jpeg: avatar, is_public: false,
  });
  await role("authenticated", reader);
  assert.equal((await details()).rows.length, 0);
  await role("authenticated", member);
  await saveVisibility(true);
  const setFollow = (id, enabled) => db.query("SELECT * FROM public.set_snow_follow($1,$2)", [id,enabled]);
  const followStatus = (id = null) => db.query("SELECT * FROM public.snow_follow_status($1)", [id]);
  const followList = (direction) => db.query("SELECT * FROM public.my_snow_follows($1)", [direction]);
  const followedReports = () => db.query(`SELECT * FROM public.followed_snow_post_summaries($1::int[],
    date_trunc('day',statement_timestamp() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo')`, [[resort.id]]);
  const followDetails = () => db.query("SELECT * FROM public.snow_post_follow_details($1::bigint[])", [[memberPost.id]]);

  await assert.rejects(setFollow(profile.public_id,true), { code: "42501" });
  assert.equal((await followStatus(profile.public_id)).rows[0].can_follow, false);
  await role("authenticated", reader);
  assert.equal((await setFollow(profile.public_id,true)).rows[0].follower_count, 1);
  assert.equal((await setFollow(profile.public_id,true)).rows[0].follower_count, 1);
  assert.equal((await followStatus()).rows[0].following_count, 1);
  assert.equal((await followDetails()).rows[0].is_following, true);
  assert.deepEqual((await followList("following")).rows, [{ profile_id: profile.public_id, nickname: "Skier", avatar_jpeg: avatar }]);
  assert.equal((await setFollow(profile.public_id,false)).rows[0].is_following, false);
  assert.equal((await followedReports()).rows.length, 0);
  await setFollow(profile.public_id,true);
  await assert.rejects(db.exec("SELECT * FROM snownow_private.member_follows"), { code: "42501" });
  await db.exec("RESET ROLE");
  const newerGuest = (await db.query(`INSERT INTO snownow_private.snow_posts
    (user_id,resort,area,snow_type,snowfall,roughness,crowd,comment,created_at)
    VALUES ($1,$2,'山頂・上部','パウダー','ほぼ無し','きれい','普通','newer guest',statement_timestamp()) RETURNING id`, [guest,resort.name])).rows[0];
  await role("authenticated", reader);
  const followingFeed = (await followedReports()).rows[0];
  assert.equal(followingFeed.post_count, 2);
  assert.notEqual(followingFeed.latest.id, newerGuest.id);
  assert.equal("user_id" in followingFeed.latest, false);
  assert.equal((await db.query("SELECT * FROM public.followed_snow_post_summaries(ARRAY[-1],current_date::timestamptz)")).rows.length, 0);
  await role("authenticated", member);
  assert.equal((await followStatus()).rows[0].follower_count, 1);
  assert.equal((await followList("followers")).rows.length, 0); // Reader has not opted into profile visibility.
  await saveVisibility(false);
  await role("authenticated", reader);
  assert.equal((await followStatus(profile.public_id)).rows.length, 0);
  assert.equal((await followList("following")).rows.length, 0);
  assert.equal((await followedReports()).rows.length, 0);
  assert.equal((await followDetails()).rows[0].profile_id, null);
  await assert.rejects(setFollow(profile.public_id,true), { code: "42501" });
  const readerProfile = (await db.query("INSERT INTO user_profiles(nickname,is_public) VALUES ('Reader',true) RETURNING public_id")).rows[0];
  await role("authenticated", member);
  await saveVisibility(true);
  assert.equal((await followList("followers")).rows[0].profile_id, readerProfile.public_id);
  await setFollow(readerProfile.public_id,true);

  await role("anon");
  const authors = await db.query("SELECT * FROM public.snow_post_authors($1::bigint[]) ORDER BY post_id", [[guestPost.id, memberPost.id]]);
  assert.deepEqual(authors.rows.map(({ is_guest, profile_id }) => [is_guest, profile_id]), [[true, null], [false, null]]);
  await assert.rejects(publicProfile(), { code: "42501" });
  await assert.rejects(summary(), { code: "42501" });
  await assert.rejects(details(), { code: "42501" });
  await assert.rejects(setFollow(profile.public_id,true), { code: "42501" });
  await assert.rejects(followedReports(), { code: "42501" });
  const anonymousAuthors = await db.query("SELECT * FROM public.snow_post_author_details($1::bigint[]) ORDER BY post_id", [[guestPost.id, memberPost.id]]);
  assert.ok(anonymousAuthors.rows.every(({ avatar_jpeg, profile_id }) => avatar_jpeg === null && profile_id === null));

  await role("authenticated", guest);
  assert.equal((await publicProfile()).rows.length, 0);
  assert.equal((await summary()).rows.length, 0);
  assert.equal((await details()).rows.length, 0);
  assert.equal((await followedReports()).rows.length, 0);
  assert.equal((await followStatus()).rows.length, 0);
  await assert.rejects(setFollow(profile.public_id,true), { code: "42501" });
  await assert.rejects(db.query("SELECT public.set_snow_post_like($1,true)", [memberPost.id]), { code: "42501" });
  await assert.rejects(db.query("SELECT public.report_snow_post($1,'spam')", [memberPost.id]), { code: "42501" });
  await role("authenticated", member);
  assert.equal((await db.query("SELECT public.report_snow_post($1,'spam') AS ok", [guestPost.id])).rows[0].ok, true);
  await db.query("SELECT public.block_snow_post_author($1)", [guestPost.id]);
  assert.equal((await db.query("SELECT * FROM public.snow_post_authors($1::bigint[])", [[guestPost.id]])).rows.length, 0);

  await role("authenticated", reader);
  await db.query("SELECT public.block_snow_post_author($1)", [memberPost.id]);
  assert.equal((await summary()).rows.length, 0);
  assert.equal((await followedReports()).rows.length, 0);
  assert.equal((await followStatus()).rows[0].following_count, 0);
  await role("authenticated", member);
  assert.equal((await followStatus()).rows[0].following_count, 0);
  assert.equal((await followStatus()).rows[0].follower_count, 0);
  assert.equal((await db.query("SELECT * FROM public.public_snow_profile($1)", [readerProfile.public_id])).rows.length, 0);
  await assert.rejects(setFollow(readerProfile.public_id,true), { code: "42501" });
  await db.exec("UPDATE user_profiles SET is_public=false");
  assert.equal((await publicProfile()).rows.length, 0);
  assert.equal((await summary()).rows.length, 0);
  // Both directional edges must cascade when the same account is removed.
  await db.exec("RESET ROLE");
  await db.query("INSERT INTO snownow_private.member_follows(follower,followed) VALUES ($1,$2),($2,$1)", [member,unconfirmed]);
  await db.query("DELETE FROM auth.users WHERE id=$1", [unconfirmed]);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM snownow_private.member_follows")).rows[0].count, 0);
  console.log("PASS: guest posting and restrictions, profile upsert, separate member access, post author images, matching historical season totals, bio privacy, follow/unfollow, followed feed, two-way block cleanup and member-only access.");
} finally {
  await db.close();
}
