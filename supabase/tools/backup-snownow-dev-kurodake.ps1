# Windows PowerShell 5.1. Only remote reads; never restores or migrates.
& {
    $ErrorActionPreference = 'Stop'
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $secret = $null
    $secret64 = $null
    $secretBytes = $null
    $folder = $null
    try {
        if (-not (Get-Command docker.exe -ErrorAction SilentlyContinue)) {
            throw 'Docker CLI not found. Open a new PowerShell window.'
        }
        $os = & docker.exe info --format '{{.OSType}}' 2>$null
        if ($LASTEXITCODE -ne 0 -or "$os".Trim() -ne 'linux') {
            throw 'Start Docker Desktop in Linux containers mode.'
        }
        if ((Read-Host 'Open the snownow-dev Dashboard; type snownow-dev to confirm') -cne 'snownow-dev') {
            throw 'Cancelled before any DB connection.'
        }
        $ref = 'viidjrhaoxcvunbfdbni'
        if ((Read-Host "Confirm Dashboard project ref $ref; type the exact ref").Trim() -cne $ref) {
            throw 'Development project ref mismatch. Cancelled before any DB connection.'
        }
        $dbHost = (Read-Host 'snownow-dev Connect > Session pooler > Host only').Trim()
        if ($dbHost -cnotmatch '^[a-z0-9-]+\.pooler\.supabase\.com$') {
            throw 'Use the Session pooler hostname only; no URL, password or port.'
        }
        $cert = (Read-Host 'Full path to the Supabase CA certificate downloaded from snownow-dev').Trim().Trim('"')
        if (-not (Test-Path -LiteralPath $cert -PathType Leaf)) { throw 'Certificate file not found.' }
        if ([IO.File]::ReadAllText($cert) -notmatch '-----BEGIN CERTIFICATE-----') {
            throw 'A PEM format CA certificate is required.'
        }
        $defaultRoot = Join-Path $env:USERPROFILE 'SNOWVIKING-private-backups'
        $root = Read-Host "Backup parent folder; Enter = $defaultRoot"
        if ([string]::IsNullOrWhiteSpace($root)) { $root = $defaultRoot }
        $root = [IO.Path]::GetFullPath($root.Trim().Trim('"'))
        if ($root.Contains(',') -or $root.StartsWith('\\')) { throw 'Use a local folder without commas.' }
        $leaf = 'dev-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
        $folder = Join-Path $root $leaf
        New-Item -ItemType Directory -Path $folder | Out-Null
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        & icacls.exe $folder /inheritance:r /grant:r ("*${sid}:(OI)(CI)F") '*S-1-5-18:(OI)(CI)F' | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Cannot protect the backup folder with Windows ACLs.' }
        Copy-Item -LiteralPath $cert -Destination (Join-Path $folder 'root.crt')

        $manifest = @'
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL row_security = off;
-- Keep these SQL literals ASCII so Windows PowerShell file decoding cannot alter them.
WITH expected AS (
  SELECT U&'\5927\96EA\5C71\9ED2\5CB3\30B9\30AD\30FC\5834' AS name
), master AS (
  SELECT
    EXISTS (SELECT FROM public.resorts WHERE id = 25) AS id_25_exists,
    EXISTS (SELECT FROM public.resorts WHERE id = 25 AND name = expected.name) AS id_25_name_matches,
    EXISTS (SELECT FROM public.resorts WHERE id = 25 AND is_active) AS id_25_active,
    EXISTS (SELECT FROM public.resorts WHERE id = 26 AND name = expected.name) AS id_26_name_matches
  FROM expected
)
SELECT pg_catalog.jsonb_build_object(
 'current_user',current_user,
 'kurodake_master_ok', master.id_25_name_matches AND master.id_25_active AND NOT master.id_26_name_matches,
 'kurodake_master_checks', pg_catalog.to_jsonb(master),
 'server_version',pg_catalog.current_setting('server_version'),
 'regions',(SELECT count(*) FROM public.regions),
 'resorts',(SELECT count(*) FROM public.resorts),
 'posts',(SELECT count(*) FROM snownow_private.snow_posts),
 'wet_posts',(SELECT count(*) FROM snownow_private.snow_posts WHERE snow_type=U&'\6E7F\96EA'),
 'auth_users',(SELECT count(*) FROM auth.users),
 'row_hashes',pg_catalog.jsonb_build_object(
   'regions',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY pg_catalog.to_jsonb(t)::text)::text,'[]')) FROM public.regions t),
   'resorts',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY pg_catalog.to_jsonb(t)::text)::text,'[]')) FROM public.resorts t),
   'posts',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY pg_catalog.to_jsonb(t)::text)::text,'[]')) FROM snownow_private.snow_posts t),
   'auth_users',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY pg_catalog.to_jsonb(t)::text)::text,'[]')) FROM auth.users t),
   'migration_history',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY t.version)::text,'[]')) FROM supabase_migrations.schema_migrations t),
   'official_sources',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY t.id)::text,'[]')) FROM snownow_private.official_sources t),
   'official_observations',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY t.id)::text,'[]')) FROM snownow_private.official_observations t),
   'auth_identities',(SELECT pg_catalog.md5(coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) ORDER BY pg_catalog.to_jsonb(t)::text)::text,'[]')) FROM auth.identities t)),
 'extensions',(SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name',extname,'version',extversion) ORDER BY extname) FROM pg_catalog.pg_extension),
 'event_triggers',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
   'name',e.evtname,'event',e.evtevent,'enabled',e.evtenabled,'tags',e.evttags,
   'owner',pg_catalog.pg_get_userbyid(e.evtowner),'function',p.oid::regprocedure::text,
   'function_owner',pg_catalog.pg_get_userbyid(p.proowner),'security_definer',p.prosecdef,
   'definition_hash',pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))) ORDER BY e.evtname)
   FROM pg_catalog.pg_event_trigger e JOIN pg_catalog.pg_proc p ON p.oid=e.evtfoid),'[]'::jsonb)
) FROM master;
ROLLBACK;
'@
        [IO.File]::WriteAllText((Join-Path $folder 'manifest.sql'), ($manifest -replace "`r`n","`n"), $utf8)
        $runner = @'
#!/bin/sh
set -eu
umask 077
exec 2>>/backup/private.log
IFS= read -r secret64
PGPASSWORD=$(printf '%s' "$secret64" | tr -d '\r' | base64 -d)
unset secret64
export PGPASSWORD
psql -X -qAt -v ON_ERROR_STOP=1 -w -c "SELECT pg_catalog.current_setting('server_version_num')::int / 10000" > /backup/server-major.txt
server_major=$(tr -d '\r\n' </backup/server-major.txt)
client_major=$(pg_dump --version | sed -E 's/.* ([0-9]+)\..*/\1/')
if [ "$server_major" != "$client_major" ]; then exit 42; fi
psql -X -qAt -v ON_ERROR_STOP=1 -w -f /backup/manifest.sql -o /backup/before.json
'@
        [IO.File]::WriteAllText((Join-Path $folder 'probe.sh'), ($runner -replace "`r`n","`n"), $utf8)
        $backupRunner = @'
#!/bin/sh
set -eu
umask 077
exec 2>>/backup/private.log
IFS= read -r secret64
PGPASSWORD=$(printf '%s' "$secret64" | tr -d '\r' | base64 -d)
unset secret64
export PGPASSWORD
pg_dump -w --format=custom --lock-wait-timeout=30s --file=/backup/db-full.dump.partial
pg_dumpall -w --database=postgres --roles-only --no-role-passwords --file=/backup/roles-reference.sql
pg_restore --list --file=/backup/archive-list.txt /backup/db-full.dump.partial
pg_restore --schema-only --file=/backup/schema-reference.sql /backup/db-full.dump.partial
pg_restore --file=/dev/null /backup/db-full.dump.partial
psql -X -qAt -v ON_ERROR_STOP=1 -w -c "SELECT e.evtname, pg_catalog.pg_get_functiondef(e.evtfoid) FROM pg_catalog.pg_event_trigger e WHERE e.evtname IN ('ensure_rls','pgrst_ddl_watch','pgrst_drop_watch') ORDER BY e.evtname" > /backup/official-trigger-functions-reference.txt
psql -X -qAt -v ON_ERROR_STOP=1 -w -f /backup/manifest.sql -o /backup/after.json
cmp -s /backup/before.json /backup/after.json
'@
        [IO.File]::WriteAllText((Join-Path $folder 'backup.sh'), ($backupRunner -replace "`r`n","`n"), $utf8)

        $secret = Read-Host 'Existing snownow-dev DATABASE password (hidden; not an API key)' -AsSecureString
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try {
            $secretBytes = [Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))
            $secret64 = [Convert]::ToBase64String($secretBytes)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
            if ($secretBytes) { [Array]::Clear($secretBytes,0,$secretBytes.Length) }
        }
        $image = 'postgres:17-alpine'
        $dockerBase = @(
            'run','--rm','-i','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
            '--tmpfs','/tmp:rw,noexec,nosuid,size=16m',
            '--mount',"type=bind,source=$folder,target=/backup",
            '-e',"PGHOST=$dbHost",'-e',"PGUSER=postgres.$ref",'-e','PGPORT=5432',
            '-e','PGDATABASE=postgres','-e','PGSSLMODE=verify-full','-e','PGSSLROOTCERT=/backup/root.crt',
            '-e','PGCLIENTENCODING=UTF8','-e','PGCONNECT_TIMEOUT=20','-e','PGAPPNAME=snownow-dev-readonly-backup',
            '-e','PGOPTIONS=-c default_transaction_read_only=on',
            '--entrypoint','sh'
        )
        $secret64 | & docker.exe @dockerBase $image /backup/probe.sh
        $code = $LASTEXITCODE
        if ($code -eq 42) {
            $major = [IO.File]::ReadAllText((Join-Path $folder 'server-major.txt')).Trim()
            if ($major -notmatch '^(14|15|16|17|18)$') { throw 'Server major version needs a reviewed client image.' }
            $image = "postgres:${major}-alpine"
            $secret64 | & docker.exe @dockerBase $image /backup/probe.sh
            $code = $LASTEXITCODE
        }
        if ($code -ne 0) { throw 'Read-only connection / source inventory failed.' }
        $before = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $folder 'before.json') | ConvertFrom-Json
        if ($before.current_user -ne 'postgres' -or $before.kurodake_master_ok -ne $true) {
            $checks = $before.kurodake_master_checks
            [ordered]@{
                DbRoleIsPostgres = ($before.current_user -ceq 'postgres')
                Id25Exists = $checks.id_25_exists
                Id25NameMatches = $checks.id_25_name_matches
                Id25IsActive = $checks.id_25_active
                Id26NameMatches = $checks.id_26_name_matches
            } | ConvertTo-Json -Compress
            throw 'Source does not match the reviewed snownow-dev project and Kurodake master. Stopped before dump.'
        }
        $secret64 | & docker.exe @dockerBase $image /backup/backup.sh
        if ($LASTEXITCODE -ne 0) { throw 'Backup, archive inspection, or before/after inventory comparison failed.' }
        $toc = [IO.File]::ReadAllText((Join-Path $folder 'archive-list.txt'))
        foreach ($required in @('TABLE DATA auth users ', 'TABLE DATA auth identities ',
            'TABLE DATA public regions ', 'TABLE DATA public resorts ', 'TABLE DATA snownow_private snow_posts ',
            'TABLE DATA supabase_migrations schema_migrations ', 'TABLE DATA snownow_private official_sources ',
            'TABLE DATA snownow_private official_observations ')) {
            if (-not $toc.Contains($required)) { throw 'Required table data entry is missing from the archive.' }
        }
        Move-Item -LiteralPath (Join-Path $folder 'db-full.dump.partial') -Destination (Join-Path $folder 'db-full.dump')
        $digests = @(Get-ChildItem -LiteralPath $folder -File | ForEach-Object {
            (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash + '  ' + $_.Name
        })
        [IO.File]::WriteAllLines((Join-Path $folder 'SHA256SUMS.txt'),[string[]]$digests,$utf8)
        $result = [ordered]@{
            status='ACQUIRED_NOT_RESTORE_TESTED'; project_ref=$ref; kurodake_master_ok=$before.kurodake_master_ok; image=$image;
            image_id=((& docker.exe image inspect --format '{{.Id}}' $image) -join '').Trim();
            regions=$before.regions; resorts=$before.resorts; posts=$before.posts;
            wet_posts=$before.wet_posts; auth_users=$before.auth_users;
            event_trigger_count=@($before.event_triggers).Count;
            created_utc=[DateTime]::UtcNow.ToString('o')
        }
        if ($LASTEXITCODE -ne 0) { throw 'Cannot record the client image identity.' }
        [IO.File]::WriteAllText((Join-Path $folder 'SUCCESS-summary.json'),($result | ConvertTo-Json),$utf8)
        'BACKUP ACQUIRED; RESTORE HAS NOT BEEN TESTED.'
        "regions=$($before.regions); resorts=$($before.resorts); posts=$($before.posts); wet_posts=$($before.wet_posts); auth_users=$($before.auth_users)"
        "Saved locally: $folder"
        'Share only SUCCESS-summary.json contents; never share the dump, SQL, or private.log.'
    } catch {
        'BACKUP NOT COMPLETE. No restore or migration was run.'
        $_.Exception.Message
        if ($folder) { "Partial files retained privately: $folder" }
        throw "Backup not complete. No restore or migration was run."
    } finally {
        $secret64 = $null
        if ($secret) { $secret.Dispose() }
    }
}
