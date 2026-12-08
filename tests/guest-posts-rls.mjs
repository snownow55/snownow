import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const { PGlite } = await import(process.env.OWNER_PGLITE_MODULE);
const db = new PGlite();
const migrations = ["20261115000100", "20261120000100", "20261121000300", "20261121000400", "20261122000100",
  "20261122000200", "20261124000200", "20261207000100", "20261208000100"];
const guest = "11111111-1111-4111-8111-111111111111";
const member = "22222222-2222-4222-8222-222222222222";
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
      ('${unconfirmed}','unconfirmed@example.test',NULL,false);`);
  for (const file of readdirSync("supabase/migrations").sort().filter((name) => migrations.some((id) => name.startsWith(id)))) {
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  }
  const { rows: audit } = await db.query(readFileSync("supabase/audit/guest-posts-development-readonly.sql", "utf8"));
  assert.ok(audit.every((row) => row.ok), JSON.stringify(audit));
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

  await role("authenticated", member);
  assert.equal((await post()).allowed, true);
  const profile = (await db.query("INSERT INTO user_profiles(nickname,is_public) VALUES ('Skier',true) RETURNING public_id")).rows[0];
  assert.notEqual(profile.public_id, member);
  const publicProfile = () => db.query("SELECT * FROM public.public_snow_profile($1)", [profile.public_id]);
  assert.deepEqual((await publicProfile()).rows[0], { nickname: "Skier", avatar_jpeg: null });

  await db.exec("RESET ROLE");
  const { rows: [guestPost] } = await db.query("SELECT id FROM snownow_private.snow_posts WHERE user_id=$1", [guest]);
  const { rows: [memberPost] } = await db.query("SELECT id FROM snownow_private.snow_posts WHERE user_id=$1", [member]);
  await role("anon");
  const authors = await db.query("SELECT * FROM public.snow_post_authors($1::bigint[]) ORDER BY post_id", [[guestPost.id, memberPost.id]]);
  assert.deepEqual(authors.rows.map(({ is_guest, profile_id }) => [is_guest, profile_id]), [[true, null], [false, null]]);
  await assert.rejects(publicProfile(), { code: "42501" });

  await role("authenticated", guest);
  assert.equal((await publicProfile()).rows.length, 0);
  await assert.rejects(db.query("SELECT public.set_snow_post_like($1,true)", [memberPost.id]), { code: "42501" });
  await assert.rejects(db.query("SELECT public.report_snow_post($1,'spam')", [memberPost.id]), { code: "42501" });
  await role("authenticated", member);
  assert.equal((await db.query("SELECT public.report_snow_post($1,'spam') AS ok", [guestPost.id])).rows[0].ok, true);
  await db.query("SELECT public.block_snow_post_author($1)", [guestPost.id]);
  assert.equal((await db.query("SELECT * FROM public.snow_post_authors($1::bigint[])", [[guestPost.id]])).rows.length, 0);

  await db.exec("UPDATE user_profiles SET is_public=false");
  assert.equal((await publicProfile()).rows.length, 0);
  console.log("PASS: 5 audit checks, guest posting/cooldown, moderation, member-only features and profile opt-in.");
} finally {
  await db.close();
}
