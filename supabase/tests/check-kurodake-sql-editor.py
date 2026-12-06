#!/usr/bin/env python3
"""Run the Kurodake SQL Editor bundle against a synthetic, offline PostgreSQL cluster."""

from hashlib import sha256
from pathlib import Path
import subprocess
from uuid import uuid4

SUPABASE = Path(__file__).resolve().parents[1]
MIGRATIONS = SUPABASE / "migrations"
BUNDLE = (SUPABASE / "kurodake-development-apply-pending-approval.sql").read_bytes()
AUDIT = (SUPABASE / "audit/kurodake-development-rollback-readonly.sql").read_text()
POSTFLIGHT = (SUPABASE / "audit/kurodake-development-post-apply-readonly.sql").read_text()
FOUNDATION = (MIGRATIONS / "20261120000200_official_conditions_foundation.sql").read_text()
SETUP = """
SET ROLE postgres;
CREATE SCHEMA snownow_private;
CREATE SCHEMA supabase_migrations;
CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY, name text, statements text[]);
CREATE TABLE public.resorts(id integer PRIMARY KEY, name text, is_active boolean);
INSERT INTO public.resorts VALUES (25, '大雪山黒岳スキー場', true), (11, '札幌国際スキー場', true);
INSERT INTO supabase_migrations.schema_migrations(version) VALUES ('20261120000200');
""" + FOUNDATION + """
INSERT INTO snownow_private.official_sources
  (resort_id, source_url, adapter_key, enabled, access_permission, publication_permission)
VALUES (11, 'https://www.sapporo-kokusai.jp/', 'sapporo-kokusai-html', true, 'allowed', 'allowed');
RESET ROLE;
CREATE FUNCTION public.fixture_ensure_rls() RETURNS event_trigger LANGUAGE plpgsql AS $$
DECLARE entry record;
BEGIN
  FOR entry IN SELECT * FROM pg_event_trigger_ddl_commands() WHERE command_tag = 'CREATE TABLE' LOOP
    EXECUTE 'ALTER TABLE ' || entry.object_identity || ' ENABLE ROW LEVEL SECURITY';
  END LOOP;
END $$;
CREATE EVENT TRIGGER ensure_rls ON ddl_command_end WHEN TAG IN ('CREATE TABLE')
  EXECUTE FUNCTION public.fixture_ensure_rls();
CREATE FUNCTION public.fixture_pgrst() RETURNS event_trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_notify('pgrst', 'reload schema'); END $$;
CREATE EVENT TRIGGER pgrst_ddl_watch ON ddl_command_end EXECUTE FUNCTION public.fixture_pgrst();
CREATE EVENT TRIGGER pgrst_drop_watch ON sql_drop EXECUTE FUNCTION public.fixture_pgrst();
"""


def main():
    name = "snownow-editor-" + uuid4().hex
    docker = ["docker", "exec", "-i", name]
    subprocess.run(["docker", "run", "-d", "--rm", "--pull=never", "--name", name,
                    "--network=none", "--user", "postgres", "--cap-drop=ALL",
                    "--security-opt=no-new-privileges", "--entrypoint", "sh",
                    "postgres:17-alpine", "-c", "exec sleep 300"], check=True, stdout=subprocess.DEVNULL)
    try:
        subprocess.run(docker + ["sh", "-ec",
            'initdb -D /tmp/fixture -A trust -U cluster_admin >/dev/null; '
            'pg_ctl -D /tmp/fixture -o "-c listen_addresses= -k /tmp" -w start >/dev/null'], check=True)

        def query(sql, database="fixture", role="postgres", error=None):
            # psql -c sends the entire string in one request and preserves CRLF.
            cmd = 'query=$(cat); exec psql -X -h /tmp -d "$1" -U "$2" -v ON_ERROR_STOP=1 -qAt -c "$query"'
            result = subprocess.run(docker + ["sh", "-ec", cmd, "sh", database, role],
                                    input=sql if isinstance(sql, bytes) else sql.encode(),
                                    capture_output=True, timeout=90)
            if error:
                assert result.returncode and error in result.stderr.decode(), result.stderr.decode()
            else:
                assert result.returncode == 0, result.stderr.decode()
            return result.stdout.decode()

        query("CREATE ROLE postgres LOGIN NOSUPERUSER BYPASSRLS; CREATE ROLE anon; "
              "CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;",
              database="postgres", role="cluster_admin")
        for database, payload in [("fixture", BUNDLE.replace(b"\n", b"\r\n")), ("lf_fixture", BUNDLE)]:
            query(f"CREATE DATABASE {database} OWNER postgres", database="postgres", role="cluster_admin")
            query(SETUP, database, role="cluster_admin")
            assert "NO_PARTIAL_APPLY_DETECTED" in query(AUDIT, database)
            source_before = query("SELECT to_jsonb(s) FROM snownow_private.official_sources s WHERE resort_id = 11", database)
            if database == "fixture":
                marker = b"\r\nCOMMIT;\r\n\r\n-- Return"
                assert payload.count(marker) == 1
                query(payload.replace(marker, b"\r\nSELECT 1/0;" + marker), database, error="division by zero")
                assert "NO_PARTIAL_APPLY_DETECTED" in query(AUDIT, database)
            assert "KURODAKE_DEV_PREPARED_DISABLED" in query(payload, database)
            for version in ("20261121000100", "20261121000200", "20261202000100"):
                path = next(MIGRATIONS.glob(version + "_*.sql"))
                actual = query("SELECT encode(sha256(convert_to(statements[1], 'UTF8')), 'hex') "
                               f"FROM supabase_migrations.schema_migrations WHERE version = '{version}'", database)
                assert actual.strip() == sha256(path.read_bytes()).hexdigest(), path
            assert query("SELECT to_jsonb(s) FROM snownow_private.official_sources s WHERE resort_id = 11", database) == source_before
            postflight = query(POSTFLIGHT, database)
            assert sum("|t|" in row for row in postflight.splitlines()) == 5, postflight
            assert "PARTIAL_OR_ALREADY_APPLIED" in query(AUDIT, database)
            query(payload, database, error="OFFICIAL_TARGET_HISTORY_ALREADY_EXISTS")
        print("PASS SQL Editor-style LF and CRLF, history, Kokusai, RLS, privileges, late rollback, and replay guard")
    finally:
        subprocess.run(["docker", "rm", "-f", "-v", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    main()
