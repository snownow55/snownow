# Compatible with Windows PowerShell 5.1. The file intentionally contains only ASCII.
# Based on the development restore verifier validated at 16eb4cc.
[CmdletBinding()]
param(
    [ValidatePattern('^prod-[0-9]{8}-[0-9]{6}-[a-f0-9]{8}$')][string]$BackupName,
    [string]$Image,
    [switch]$FindSupabaseImage,
    [switch]$DiagnoseLegacyMount
)

$ErrorActionPreference = 'Stop'
$result = [ordered]@{ Status = 'FAILED'; Stage = 'Docker'; ErrorCode = $null }
$work = $null
$restoreInputs = @('db-full.dump', 'roles-reference.sql', 'schema-reference.sql', 'manifest.sql')
$container = 'snownow-restore-' + [guid]::NewGuid().ToString('N')
$containerInvoked = $false
$exitCode = 1

try {
    $docker = (Get-Command docker.exe -CommandType Application).Source
    $dockerEndpoint = $env:DOCKER_HOST
    if ($env:DOCKER_CONTEXT -or -not $dockerEndpoint) {
        $dockerEndpoint = & $docker context inspect --format '{{.Endpoints.docker.Host}}' 2>$null
        if ($LASTEXITCODE -ne 0) { throw 'LOCAL_DOCKER_REQUIRED' }
    }
    if ($dockerEndpoint -cnotmatch '^npipe:/{4}\.(/|\\)pipe(/|\\)') { throw 'LOCAL_DOCKER_REQUIRED' }
    $os = & $docker info --format '{{.OSType}}' 2>$null
    if ($LASTEXITCODE -ne 0 -or $os -cne 'linux') { throw 'DOCKER_LINUX_REQUIRED' }

    $result.Stage = 'BackupDiscovery'
    $root = Get-Item -LiteralPath (Join-Path (Join-Path $env:LOCALAPPDATA 'SNOWVIKING-production-backups') 'rtgqyctqjfoercdymssd') -Force
    if ($root.FullName -notmatch '^[a-zA-Z]:\\' -or $root.FullName.Contains(',')) {
        throw 'LOCAL_BACKUP_PATH_REQUIRED'
    }
    for ($parent = $root; $parent; $parent = $parent.Parent) {
        if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'LOCAL_BACKUP_PATH_REQUIRED' }
    }
    $backup = Get-ChildItem -LiteralPath $root.FullName -Directory -Filter 'prod-*' |
        Where-Object {
            (-not $BackupName -or $_.Name -ceq $BackupName) -and
                -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
                (Test-Path -LiteralPath (Join-Path $_.FullName 'SUCCESS-summary.json') -PathType Leaf)
        } | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $backup) { throw 'COMPLETED_BACKUP_NOT_FOUND' }

    $result.Stage = 'BackupIntegrity'
    $required = @('SUCCESS-summary.json', 'SHA256SUMS.txt', 'before.json', 'after.json') + $restoreInputs
    foreach ($name in $required) {
        $file = Get-Item -LiteralPath (Join-Path $backup.FullName $name)
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'INVALID_BACKUP_FILE'
        }
    }
    $summary = Get-Content -LiteralPath (Join-Path $backup.FullName 'SUCCESS-summary.json') -Raw -Encoding UTF8 |
        ConvertFrom-Json
    if ($summary.status -cne 'ACQUIRED_NOT_RESTORE_TESTED' -or $summary.production_masters_ok -ne $true -or
        $summary.project_ref -cne 'rtgqyctqjfoercdymssd' -or $summary.image_id -cnotmatch '^sha256:[0-9a-f]{64}$') {
        throw 'UNEXPECTED_BACKUP_SOURCE'
    }
    $hashes = @{}
    foreach ($line in (Get-Content -LiteralPath (Join-Path $backup.FullName 'SHA256SUMS.txt') -Encoding UTF8)) {
        if ($line -cnotmatch '^([0-9a-fA-F]{64})  ([a-zA-Z0-9_.-]+)$' -or $hashes.ContainsKey($Matches[2])) {
            throw 'INVALID_HASH_LIST'
        }
        $hashes[$Matches[2]] = $Matches[1]
    }
    foreach ($name in ($required | Where-Object { $_ -notin @('SUCCESS-summary.json', 'SHA256SUMS.txt') })) {
        $actual = (Get-FileHash -LiteralPath (Join-Path $backup.FullName $name) -Algorithm SHA256).Hash
        if ($hashes[$name] -ne $actual) { throw 'BACKUP_CHECKSUM_MISMATCH' }
    }
    if ($hashes['before.json'] -ne $hashes['after.json']) { throw 'BACKUP_INVENTORY_MISMATCH' }
    $result.BackupChecksumsMatch = $true

    $result.Stage = 'PostgreSQLImage'
    $reference = Get-Content -LiteralPath (Join-Path $backup.FullName 'before.json') -Encoding UTF8 -Raw |
        ConvertFrom-Json
    if ($reference.current_user -cne 'postgres' -or $reference.production_masters_ok -ne $true -or
        $reference.server_version -notmatch '^(1[4-8])\.[0-9]+(?:\s|$)') {
        throw 'UNEXPECTED_BACKUP_SOURCE'
    }
    $major = $Matches[1]
    $extensions = @($reference.extensions | ForEach-Object { $_.name })
    foreach ($ext in $extensions) {
        if ($ext -cnotmatch '^[a-zA-Z0-9_-]+$') { throw 'INVALID_EXTENSION_NAME' }
    }
    $extensionSpecs = @($reference.extensions | ForEach-Object {
        if ($_.version -cnotmatch '^[a-zA-Z0-9_.+~-]+$') { throw 'INVALID_EXTENSION_VERSION' }
        $_.name + '=' + $_.version
    })
    if ($FindSupabaseImage -and -not $Image) {
        $probe = 'set -eu; shared=$(pg_config --sharedir); for ext do test -f $shared/extension/$ext.control; done; postgres --version; pg_restore --version'
        $images = & $docker image ls --no-trunc --format '{{.Repository}} {{.ID}}' 2>$null
        if ($LASTEXITCODE -ne 0) { throw 'LOCAL_IMAGE_NOT_FOUND' }
        $candidates = @($images | ForEach-Object {
            if ($_ -cmatch '^(?:[a-zA-Z0-9.:-]+/)?supabase/postgres (sha256:[0-9a-f]{64})$') { $Matches[1] }
        } | Select-Object -Unique)
        $versionPattern = '\(PostgreSQL\) ' + [regex]::Escape($major) + '\.'
        foreach ($candidate in $candidates) {
            $versions = @(& $docker run --rm --pull=never --name $container --network=none --read-only --cap-drop=ALL `
                --security-opt=no-new-privileges --user postgres --entrypoint sh `
                $candidate -c $probe probe @extensions 2>$null)
            if ($LASTEXITCODE -eq 0 -and @($versions -cmatch $versionPattern).Count -eq 2) {
                $Image = $candidate
                break
            }
        }
        if (-not $Image) { throw 'COMPATIBLE_SUPABASE_IMAGE_NOT_FOUND' }
    }
    if (-not $Image) { $Image = $summary.image_id }
    if ($Image -cnotmatch '^[a-zA-Z0-9][a-zA-Z0-9_./:@-]*$') { throw 'INVALID_LOCAL_IMAGE' }
    $imageId = & $docker image inspect --format '{{.Id}}' $Image 2>$null
    if ($LASTEXITCODE -ne 0 -or $imageId -cnotmatch '^sha256:[0-9a-f]{64}$') { throw 'LOCAL_IMAGE_NOT_FOUND' }

    $work = Join-Path ([IO.Path]::GetTempPath()) $container
    $null = New-Item -ItemType Directory -Path $work
    $runner = @'
#!/bin/sh
set -eu
umask 077
cd /tmp
mkdir -m 700 restore-check
cd restore-check
exec 2>private.log
unset PGSERVICE PGSERVICEFILE PGOPTIONS PGHOSTADDR
export PGHOST="$PWD" PGDATABASE=postgres PGPORT=5432 PGCLIENTENCODING=UTF8
export PGTZ=UTC LC_ALL=C
# The wrapper reports only allowlisted stage names. SQL errors stay in the container.
exec 3>&1
stage() { printf 'STAGE:%s\n' "$1"; }
stage VerifyStagedInputs
for file in db-full.dump roles-reference.sql schema-reference.sql manifest.sql; do
  if [ ! -f "/tmp/snownow-input/$file" ] || [ ! -r "/tmp/snownow-input/$file" ]; then
    printf 'STAGED_UNREADABLE:%s\n' "$file"
    exit 1
  fi
done
(cd /tmp/snownow-input && sha256sum -c restore-sha256.txt >/dev/null)
printf 'STAGED_OK:true\n'
if [ "$(pg_restore --version | sed -E 's/.* ([0-9]+)\..*/\1/')" != "$1" ]; then
  stage ServerMajorMismatch
  exit 1
fi
shift
shared=$(pg_config --sharedir)
missing=0
for spec do
  ext=${spec%%=*}
  if [ ! -f "$shared/extension/$ext.control" ]; then
    printf 'MISSING:%s\n' "$ext"
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  stage ImageExtensionsMissing
  exit 1
fi
stage IdentifyBootstrapRole
# initdb gives its first role PostgreSQL's implicit grantor identity. Reuse
# the supported original bootstrap role instead of adding an unrelated superuser.
original_roles=/tmp/snownow-input/roles-reference.sql
bootstrap_role=''
for role in supabase_admin postgres; do
  if grep -Eq "^ALTER ROLE ($role|\"$role\") WITH SUPERUSER([[:space:]]|;)" "$original_roles"; then
    bootstrap_role=$role
    break
  fi
done
if [ -z "$bootstrap_role" ]; then exit 1; fi
awk -v role="$bootstrap_role" '
  $0 == "CREATE ROLE " role ";" || $0 == "CREATE ROLE \"" role "\";" {
    print "-- Role already created by initdb."
    replaced++
    next
  }
  { print }
  END { if (replaced != 1) exit 1 }
' "$original_roles" > roles-for-restore.sql
export PGUSER="$bootstrap_role"
printf 'BOOTSTRAP_REUSED:true\n'
preload=''
for spec do
  ext=${spec%%=*}
  case "$ext" in pg_cron|pg_net|pg_stat_statements|pgsodium)
    preload="${preload:+$preload,}$ext"
  esac
done
pg() { psql -X -qAt -w -v ON_ERROR_STOP=1 "$@"; }
start_cluster() {
  initdb -D "$1" --encoding=UTF8 --locale=C --auth=trust -U "$PGUSER" >init.log || return
  printf "listen_addresses = ''\nunix_socket_directories = '%s'\nshared_preload_libraries = '%s'\ncron.launch_active_jobs = off\nlc_messages = 'C'\nlog_line_prefix = '%%p '\nlog_error_verbosity = verbose\nlog_min_error_statement = panic\n" "$PGHOST" "$preload" >> "$1/postgresql.conf" || return
  pg_ctl -D "$1" -l "$PWD/server.log" -w start > /dev/null
}
check_extension_versions() {
  pg -c "SELECT name || '=' || version FROM pg_catalog.pg_available_extension_versions" > available-versions || return
  pg -c "SELECT name || '=' || default_version FROM pg_catalog.pg_available_extensions" > default-versions || return
  incompatible=0
  for spec do
    if ! grep -Fxq -- "$spec" available-versions; then
      printf 'EXT_VERSION_MISSING:%s\n' "${spec%%=*}"
      incompatible=1
    elif ! grep -Fxq -- "$spec" default-versions; then
      printf 'EXT_DEFAULT_DIFFERS:%s\n' "${spec%%=*}"
    fi
  done
  test "$incompatible" -eq 0
}
check_step() {
  offset=0
  if [ -f server.log ]; then offset=$(wc -l < server.log); fi
  if "$@" 2>step-error; then return 0; else failure=$?; fi
  printf 'CHECK_EXIT:%s\n' "$failure" >&3
  if [ -f server.log ]; then
    # PostgreSQL emits a numeric code on its first error line with verbose logging.
    sed -n "$((offset + 1)),\$p" server.log | awk '
      /^[0-9]+ (ERROR|FATAL|PANIC):  [0-9A-Z][0-9A-Z][0-9A-Z][0-9A-Z][0-9A-Z]:/ {
        code=$3; sub(/:$/, "", code); print "CHECK_SQLSTATE:" code; exit
      }' >&3
  fi
  awk '
    /^pg_restore: from TOC entry [0-9]+;/ { toc=$5; sub(/;$/, "", toc) }
    /^Command was: CREATE EXTENSION/ { kind="CreateExtension" }
    /^Command was: CREATE POLICY/ { kind="CreatePolicy" }
    /^Command was: CREATE EVENT TRIGGER/ { kind="CreateEventTrigger" }
    /^Command was: CREATE SCHEMA/ { kind="CreateSchema" }
    /^Command was: CREATE (TABLE|FOREIGN TABLE)/ { kind="CreateTable" }
    /^Command was: CREATE (VIEW|MATERIALIZED VIEW)/ { kind="CreateView" }
    /^Command was: CREATE (FUNCTION|PROCEDURE|OR REPLACE FUNCTION)/ { kind="CreateRoutine" }
    /^Command was: (GRANT|REVOKE|ALTER DEFAULT PRIVILEGES)/ { kind="Privileges" }
    /^Command was: ALTER [A-Z ]+.*OWNER TO/ {
      kind="Ownership"
      if ($0 ~ /^Command was: ALTER EVENT TRIGGER /) owner_type="EventTrigger"
      else if ($0 ~ /^Command was: ALTER FOREIGN DATA WRAPPER /) owner_type="ForeignDataWrapper"
      else if ($0 ~ /^Command was: ALTER SUBSCRIPTION /) owner_type="Subscription"
      else if ($0 ~ /^Command was: ALTER (TABLE|FOREIGN TABLE|VIEW|MATERIALIZED VIEW) /) owner_type="Relation"
      else if ($0 ~ /^Command was: ALTER (FUNCTION|PROCEDURE|AGGREGATE) /) owner_type="Routine"
      else if ($0 ~ /^Command was: ALTER SCHEMA /) owner_type="Schema"
    }
    /owner of (an?|the) (event trigger|foreign-data wrapper|foreign data wrapper|subscription).*must be a superuser/ {
      owner_reason="OwnerMustBeSuperuser"
    }
    /must be able to SET ROLE/ { owner_reason="SetRoleRequired" }
    /must be owner of/ { owner_reason="ExecutorMustOwnObject" }
    /^Command was: (COPY|INSERT INTO)/ { kind="LoadData" }
    /^pg_restore: error: COPY failed/ { kind="LoadData" }
    /^Command was: SET/ { kind="SessionSetting" }
    /^pg_restore: error: .*unsupported version.*file header/ { client="UnsupportedArchiveVersion" }
    /^pg_restore: error: .*(could not open input file|could not read from input file|did not find magic string)/ { client="ArchiveReadError" }
    /invalid command \\(un)?restrict([[:space:]]|$)/ { client="PsqlRestrictUnsupported" }
    /^psql:[^:]+:[0-9]+: (ERROR|error):/ {
      split($0, fields, ":"); if (line == "") line=fields[3]
    }
    END {
      if (toc != "") print "CHECK_TOC:" toc
      if (kind != "") print "CHECK_KIND:" kind
      if (client != "") print "CHECK_CLIENT:" client
      if (line != "") print "CHECK_LINE:" line
      if (owner_type != "") print "OWNERSHIP_TYPE:" owner_type
      if (owner_reason != "") print "OWNERSHIP_REASON:" owner_reason
    }' step-error >&3
  return "$failure"
}
restore_roles() {
  roles_sql="$PWD/roles-for-restore.sql"
  psql --version | sed -nE 's/^psql \(PostgreSQL\) ([0-9]+\.[0-9]+)([[:space:]].*)?$/ROLE_PSQL_VERSION:\1/p'
  # Compare the dump's CREATE ROLE statements with built-in and pre-existing roles.
  # Keep role names, statements and diagnostic text inside the disposable container.
  if [ ! -r "$roles_sql" ]; then printf 'ROLE_ERROR:FileUnreadable\n'; return 1; fi
  if ! pg -c "SELECT 'CREATE ROLE ' || pg_catalog.quote_ident(rolname) || ';' FROM pg_catalog.pg_roles" > existing-roles; then
    printf 'ROLE_ERROR:CatalogQueryFailed\n'
    return 1
  fi
  sed -n '/^CREATE ROLE .*;$/p' "$roles_sql" | sort -u > backup-role-creates
  sort -u existing-roles > existing-role-creates
  conflicts=$(comm -12 backup-role-creates existing-role-creates | awk 'END {print NR + 0}')
  printf 'ROLE_CONFLICTS:%s\n' "$conflicts"

  if pg --single-transaction -v VERBOSITY=verbose -f "$roles_sql" >/dev/null 2>roles-error; then
    return 0
  fi
  # Only controlled diagnostics leave the container.
  awk '
    /^psql:.*: ERROR:  [0-9A-Z][0-9A-Z][0-9A-Z][0-9A-Z][0-9A-Z]:/ {
      state = substr($0, index($0, "ERROR:  ") + 8, 5)
      print "ROLE_SQLSTATE:" state
      if (state == "42710") print "ROLE_ERROR:DuplicateObject"
      else if (state == "42501") print "ROLE_ERROR:InsufficientPrivilege"
      else if (state == "42704") print "ROLE_ERROR:UndefinedObject"
      else if (state == "42601") print "ROLE_ERROR:SqlSyntax"
      else if (state == "0LP01") print "ROLE_ERROR:InvalidGrant"
      else print "ROLE_ERROR:ServerError"
      exit
    }
    /invalid command \\(un)?restrict([[:space:]]|$)/ {
      print "ROLE_ERROR:PsqlRestrictUnsupported"
      exit
    }
    /(^psql:.*: error:|^psql: error:)/ { print "ROLE_ERROR:PsqlClientError"; exit }
  ' roles-error
  line_number=$(sed -n 's|^psql:.*[/]roles-for-restore\.sql:\([0-9][0-9]*\):.*|\1|p' roles-error | head -n 1)
  if [ -n "$line_number" ]; then
    printf 'ROLE_LINE:%s\n' "$line_number"
    case "$(sed -n "${line_number}p" "$roles_sql")" in
      'CREATE ROLE '*) printf 'ROLE_STATEMENT:CreateRole\n';;
      'ALTER ROLE '*) printf 'ROLE_STATEMENT:AlterRole\n';;
      'GRANT '*) printf 'ROLE_STATEMENT:Grant\n';;
      'REVOKE '*) printf 'ROLE_STATEMENT:Revoke\n';;
      'SET '*) printf 'ROLE_STATEMENT:Set\n';;
    esac
  fi
  return 1
}
role_catalog() {
  pg <<'SQL'
SELECT jsonb_build_object(
 'roles', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'oid' - 'rolpassword' ORDER BY rolname)
    FROM pg_catalog.pg_roles r), '[]'::jsonb),
 'memberships', coalesce((SELECT jsonb_agg(jsonb_build_array(granted.rolname, member.rolname,
    grantor.rolname, m.admin_option, to_jsonb(m)->'inherit_option', to_jsonb(m)->'set_option')
    ORDER BY granted.rolname, member.rolname, grantor.rolname)
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles granted ON granted.oid=m.roleid
    JOIN pg_catalog.pg_roles member ON member.oid=m.member
    JOIN pg_catalog.pg_roles grantor ON grantor.oid=m.grantor), '[]'::jsonb)
);
SQL
}
find_restricted_owners() {
  # Use only the matching archive TOC entries, not strings in arbitrary function bodies.
  awk '/^[0-9]+; [0-9]+ [0-9]+ (EVENT TRIGGER|FOREIGN DATA WRAPPER) - /' \
    archive-catalog > restricted-ownership.toc || return
  pg_restore --schema-only --use-list=restricted-ownership.toc --file=restricted-ownership.sql \
    /tmp/snownow-input/db-full.dump || return
  sed -nE 's/^ALTER (EVENT TRIGGER|FOREIGN DATA WRAPPER) ("([^"]|"")*"|[^ ]+) OWNER TO (.*);$/\4/p' \
    restricted-ownership.sql | sort -u > restricted-owners
}
init_owner_permissions() {
  role_catalog > roles-baseline || return
  : > elevate-owners.sql
  : > revert-owners.sql
  while IFS= read -r owner; do
    target=$(pg -v "owner=$owner" <<'SQL'
WITH candidate AS (SELECT pg_catalog.parse_ident(:'owner') AS parts)
SELECT pg_catalog.format('%I', rolname)
FROM pg_catalog.pg_roles, candidate
WHERE cardinality(parts) = 1 AND rolname = parts[1] AND NOT rolsuper;
SQL
    ) || return
    if [ -n "$target" ]; then
      printf 'ALTER ROLE %s SUPERUSER;\n' "$target" >> elevate-owners.sql
      printf 'ALTER ROLE %s NOSUPERUSER;\n' "$target" >> revert-owners.sql
    fi
  done < restricted-owners
  printf 'OWNERSHIP_ROLES:%s\n' "$(awk 'END {print NR + 0}' elevate-owners.sql)" >&3
  pg --single-transaction -f elevate-owners.sql >/dev/null
}
restore_owner_permissions() {
  pg --single-transaction -f revert-owners.sql >/dev/null || return
  role_catalog > roles-after-ownership || return
  cmp -s roles-baseline roles-after-ownership || return
  printf 'OWNERSHIP_ROLES_RESTORED:true\n' >&3
}
inventory() {
  pg -f /tmp/snownow-input/manifest.sql
}
schema() {
  pg_dump -w --schema-only --quote-all-identifiers --file="$1.raw" || return
  # pg_dump emits random psql safety tokens. Keep all schema statements and privileges.
  sed -e '/^\\restrict [a-zA-Z0-9][a-zA-Z0-9]*$/d' -e '/^\\unrestrict [a-zA-Z0-9][a-zA-Z0-9]*$/d' "$1.raw" > "$1"
}
rls() {
  pg <<'SQL'
SELECT jsonb_build_object(
 'tables', coalesce((SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity)
    ORDER BY n.nspname,c.relname)
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'), '[]'::jsonb),
 'policies', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY schemaname,tablename,policyname)
    FROM pg_policies p), '[]'::jsonb)
);
SQL
}

stage StartRestoreServer
check_step start_cluster full
stage CheckExtensionVersions
check_step check_extension_versions "$@"
stage ReadArchiveCatalog
check_step pg_restore --list /tmp/snownow-input/db-full.dump > archive-catalog
sed -nE 's/^;[[:space:]]*Dumped from database version: ([0-9]+\.[0-9]+)([[:space:]].*)?$/ARCHIVE_SERVER:\1/p;
  s/^;[[:space:]]*Dumped by pg_dump version: ([0-9]+\.[0-9]+)([[:space:]].*)?$/ARCHIVE_CLIENT:\1/p' archive-catalog
stage RestoreRoles
restore_roles
stage PrepareArchiveOwnership
check_step find_restricted_owners
check_step init_owner_permissions
stage RestoreArchive
check_step pg_restore -w --verbose --exit-on-error --single-transaction --dbname=postgres /tmp/snownow-input/db-full.dump
printf 'ARCHIVE:ok\n'
stage RestoreArchiveRolePrivileges
check_step restore_owner_permissions
stage ReadRestoredInventory
check_step inventory > actual.json
stage DumpRestoredSchema
check_step schema full-schema
stage InspectRestoredRls
check_step rls > full-rls
check_step role_catalog > full-roles
pg_ctl -D full -m fast -w stop >/dev/null
rm -rf full

stage StartReferenceServer
check_step start_cluster reference
stage RestoreReferenceRoles
restore_roles
stage PrepareReferenceOwnership
check_step init_owner_permissions
stage RestoreReferenceSchema
check_step pg --single-transaction -v VERBOSITY=verbose -f /tmp/snownow-input/schema-reference.sql >/dev/null
stage RestoreReferenceRolePrivileges
check_step restore_owner_permissions
stage CompareSchemaAndRls
check_step schema reference-schema
check_step rls > reference-rls
check_step role_catalog > reference-roles
if cmp -s full-schema reference-schema; then printf 'SCHEMA:true\n'; else printf 'SCHEMA:false\n'; fi
if cmp -s full-rls reference-rls; then printf 'RLS:true\n'; else printf 'RLS:false\n'; fi
if cmp -s full-roles reference-roles; then printf 'ROLES:true\n'; else printf 'ROLES:false\n'; fi
# Inventory is parsed by the wrapper and filtered before emission to the user.
printf 'INVENTORY:'
cat actual.json
pg_ctl -D reference -m fast -w stop >/dev/null
stage Complete
'@
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $work 'verify.sh'), ($runner -replace "`r`n", "`n"), $utf8)

    $stagedChecksums = @($restoreInputs | ForEach-Object {
        $hashes[$_].ToLowerInvariant() + '  ' + $_
    })
    [IO.File]::WriteAllText((Join-Path $work 'restore-sha256.txt'), (($stagedChecksums -join "`n") + "`n"), $utf8)

    $dockerIsolation = @('--rm', '--pull=never', '--name', $container, '--network=none', '--log-driver=none',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user', 'postgres', '--entrypoint', 'sh')
    $containerInvoked = $true
    if ($DiagnoseLegacyMount) {
        # Inspect the old bind mount as the same postgres user without reading file contents.
        $result.Stage = 'InspectLegacyMount'
        $legacyProbe = @(
            'if test ! -d /legacy; then echo mount:Unavailable; exit 0; fi;'
            'if test ! -x /legacy; then echo mount:NotTraversable; exit 0; fi;'
            'echo mount:Traversable;'
            'for f do p=/legacy/$f;'
            'if test ! -f $p; then echo $f:Missing;'
            'elif test -r $p; then echo $f:Readable;'
            'elif test $(stat -c %u $p) != $(id -u) && test $(stat -c %a $p) = 600; then echo $f:OwnerOnlyDifferentUid;'
            'else echo $f:Denied; fi; done'
        ) -join ' '
        $legacyOutput = @(& $docker run @dockerIsolation --read-only `
            --mount "type=bind,source=$($backup.FullName),target=/legacy,readonly" `
            $imageId -c $legacyProbe probe @restoreInputs 2>$null)
        $legacy = [ordered]@{ Mount = 'ProbeFailed' }
        foreach ($line in $legacyOutput) {
            if ($line -cmatch '^mount:(Unavailable|NotTraversable|Traversable)$') {
                $legacy.Mount = $Matches[1]
            } elseif ($line -cmatch '^([a-z.-]+):(Missing|Readable|OwnerOnlyDifferentUid|Denied)$' -and
                      $Matches[1] -cin $restoreInputs) {
                $legacy[$Matches[1]] = $Matches[2]
            }
        }
        $result.LegacyBindMount = $legacy

    }

    # Use only private copies and Linux permissions inside the disposable container.
    $result.Stage = 'StartIsolatedContainer'
    & $docker run -d @dockerIsolation $imageId -c 'exec sleep 86400' 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'ISOLATED_CONTAINER_START_FAILED' }

    $result.Stage = 'StageRestoreInputs'
    $inputDir = '/tmp/snownow-input'
    & $docker exec --user postgres $container mkdir -m 0700 $inputDir 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'STAGED_DIRECTORY_FAILED' }
    foreach ($name in ($restoreInputs + @('verify.sh', 'restore-sha256.txt'))) {
        $source = $backup.FullName
        if ($name -cin @('verify.sh', 'restore-sha256.txt')) { $source = $work }
        $stream = $null
        $copy = New-Object System.Diagnostics.Process
        $copy.StartInfo.FileName = $docker
        # Only fixed ASCII paths and the generated container name appear in native arguments.
        # Use a binary stream so PowerShell 5.1 never decodes SQL or archive bytes.
        $copy.StartInfo.Arguments = 'exec -i --user postgres ' + $container +
            ' sh -c "umask 077; cat > ' + $inputDir + '/' + $name + '"'
        $copy.StartInfo.UseShellExecute = $false
        $copy.StartInfo.CreateNoWindow = $true
        $copy.StartInfo.RedirectStandardInput = $true
        $copy.StartInfo.RedirectStandardError = $true
        try {
            $stream = [IO.File]::OpenRead((Join-Path $source $name))
            if (-not $copy.Start()) { throw 'Unable to start Docker exec.' }
            $copyError = $copy.StandardError.ReadToEndAsync()
            try {
                $stream.CopyTo($copy.StandardInput.BaseStream)
            } finally {
                $copy.StandardInput.BaseStream.Dispose()
            }
            $copy.WaitForExit()
            $null = $copyError.GetAwaiter().GetResult()
            if ($copy.ExitCode -ne 0) { throw 'Docker exec copy failed.' }
        } catch {
            $result.StagingFile = $name
            throw 'STAGED_COPY_FAILED'
        } finally {
            if ($stream) { $stream.Dispose() }
            $copy.Dispose()
        }
    }
    & $docker exec --user postgres $container sh -c 'chmod 0400 /tmp/snownow-input/* && chmod 0500 /tmp/snownow-input' `
        2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'STAGED_PERMISSIONS_FAILED' }

    $result.Stage = 'RunIsolatedContainer'
    $output = @(& $docker exec --user postgres $container sh "$inputDir/verify.sh" $major @extensionSpecs 2>$null)
    $dockerExit = $LASTEXITCODE

    $stages = @('VerifyStagedInputs', 'ServerMajorMismatch', 'ImageExtensionsMissing', 'IdentifyBootstrapRole', 'StartRestoreServer', 'RestoreRoles',
        'CheckExtensionVersions', 'ReadArchiveCatalog', 'PrepareArchiveOwnership', 'RestoreArchive', 'RestoreArchiveRolePrivileges', 'ReadRestoredInventory', 'DumpRestoredSchema', 'InspectRestoredRls', 'StartReferenceServer', 'RestoreReferenceRoles',
        'PrepareReferenceOwnership', 'RestoreReferenceSchema', 'RestoreReferenceRolePrivileges', 'CompareSchemaAndRls', 'Complete')
    $missing = @()
    foreach ($line in $output) {
        if ($line -cmatch '^STAGE:([A-Za-z]+)$' -and $Matches[1] -cin $stages) {
            $result.Stage = $Matches[1]
            if ($result.Stage -ceq 'PrepareReferenceOwnership') { $result.RolePrivilegesRestored = $false }
        } elseif ($line -ceq 'STAGED_OK:true') {
            $result.StagedInputChecksumsMatch = $true
        } elseif ($line -cmatch '^STAGED_UNREADABLE:([a-z.-]+)$' -and $Matches[1] -cin $restoreInputs) {
            $result.StagingFile = $Matches[1]
        } elseif ($line -ceq 'BOOTSTRAP_REUSED:true') {
            $result.BootstrapRoleReused = $true
        } elseif ($line -cmatch '^ARCHIVE_SERVER:([0-9]{1,3}\.[0-9]{1,3})$') {
            $result.ArchiveSourceServerVersion = $Matches[1]
        } elseif ($line -cmatch '^ARCHIVE_CLIENT:([0-9]{1,3}\.[0-9]{1,3})$') {
            $result.ArchivePgDumpVersion = $Matches[1]
        } elseif ($line -ceq 'ARCHIVE:ok') {
            $result.ArchiveRestoredWithoutErrors = $true
        } elseif ($line -cmatch '^SCHEMA:(true|false)$') {
            $result.SchemaMatches = ($Matches[1] -ceq 'true')
        } elseif ($line -cmatch '^RLS:(true|false)$') {
            $result.RlsMatches = ($Matches[1] -ceq 'true')
        } elseif ($line -cmatch '^ROLES:(true|false)$') {
            $result.RoleCatalogMatches = ($Matches[1] -ceq 'true')
        } elseif ($line -cmatch '^ROLE_CONFLICTS:([0-9]{1,9})$') {
            $result.ExistingRoleCreateConflicts = [int]$Matches[1]
        } elseif ($line -cmatch '^ROLE_ERROR:(FileUnreadable|CatalogQueryFailed|DuplicateObject|InsufficientPrivilege|UndefinedObject|SqlSyntax|InvalidGrant|ServerError|PsqlRestrictUnsupported|PsqlClientError)$') {
            $result.RoleError = $Matches[1]
        } elseif ($line -cmatch '^ROLE_SQLSTATE:([0-9A-Z]{5})$') {
            $result.RoleSqlState = $Matches[1]
        } elseif ($line -cmatch '^ROLE_STATEMENT:(CreateRole|AlterRole|Grant|Revoke|Set)$') {
            $result.RoleStatement = $Matches[1]
        } elseif ($line -cmatch '^ROLE_PSQL_VERSION:([0-9]{1,3}\.[0-9]{1,3})$') {
            $result.RolePsqlVersion = $Matches[1]
        } elseif ($line -cmatch '^ROLE_LINE:([0-9]{1,9})$') {
            $result.RoleSqlLine = [int]$Matches[1]
        } elseif ($line -cmatch '^OWNERSHIP_ROLES:([0-9]{1,9})$') {
            $result.TemporaryOwnershipRoleCount = [int]$Matches[1]
        } elseif ($line -ceq 'OWNERSHIP_ROLES_RESTORED:true') {
            $result.RolePrivilegesRestored = $true
        } elseif ($line -cmatch '^OWNERSHIP_TYPE:(EventTrigger|ForeignDataWrapper|Subscription|Relation|Routine|Schema)$') {
            $result.FailureOwnershipType = $Matches[1]
        } elseif ($line -cmatch '^OWNERSHIP_REASON:(OwnerMustBeSuperuser|SetRoleRequired|ExecutorMustOwnObject)$') {
            $result.FailureOwnershipReason = $Matches[1]
        } elseif ($line -cmatch '^CHECK_EXIT:([0-9]{1,3})$') {
            $result.FailureExitCode = [int]$Matches[1]
        } elseif ($line -cmatch '^CHECK_SQLSTATE:([0-9A-Z]{5})$') {
            $result.FailureSqlState = $Matches[1]
        } elseif ($line -cmatch '^CHECK_TOC:([0-9]{1,9})$') {
            $result.FailureTocEntry = [int]$Matches[1]
        } elseif ($line -cmatch '^CHECK_LINE:([0-9]{1,9})$') {
            $result.FailureSqlLine = [int]$Matches[1]
        } elseif ($line -cmatch '^CHECK_KIND:(CreateExtension|CreatePolicy|CreateEventTrigger|CreateSchema|CreateTable|CreateView|CreateRoutine|Privileges|Ownership|LoadData|SessionSetting)$') {
            $result.FailureOperation = $Matches[1]
        } elseif ($line -cmatch '^CHECK_CLIENT:(UnsupportedArchiveVersion|ArchiveReadError|PsqlRestrictUnsupported)$') {
            $result.FailureClientCategory = $Matches[1]
        } elseif ($line -cmatch '^EXT_VERSION_MISSING:([a-zA-Z0-9_-]+)$' -and $Matches[1] -cin $extensions) {
            $result.MissingExtensionVersions = @($result.MissingExtensionVersions | Where-Object { $_ }) + @($Matches[1])
        } elseif ($line -cmatch '^EXT_DEFAULT_DIFFERS:([a-zA-Z0-9_-]+)$' -and $Matches[1] -cin $extensions) {
            $result.ExtensionDefaultVersionDiffers = @($result.ExtensionDefaultVersionDiffers | Where-Object { $_ }) + @($Matches[1])
        } elseif ($line -cmatch '^MISSING:([a-zA-Z0-9_-]+)$' -and $Matches[1] -cin $extensions) {
            $missing += $Matches[1]
        } elseif ($line.StartsWith('INVENTORY:', [StringComparison]::Ordinal)) {
            $restored = $line.Substring(10) | ConvertFrom-Json
        }
    }
    if ($missing.Count) { $result.MissingImageExtensions = $missing }
    if ($result.Stage -ceq 'IdentifyBootstrapRole') { throw 'BOOTSTRAP_ROLE_UNDETERMINED' }
    if ($result.Stage -ceq 'VerifyStagedInputs') { throw 'STAGED_INPUT_VERIFICATION_FAILED' }
    if ($result.Stage -ceq 'RestoreArchive') { $result.ArchiveRestoredWithoutErrors = $false }
    if ($dockerExit -ne 0 -or $result.Stage -cne 'Complete') { throw 'ISOLATED_RESTORE_STOPPED' }

    $result.Stage = 'CompareInventory'
    $counts = [ordered]@{}
    foreach ($name in @('regions', 'resorts', 'posts', 'wet_posts', 'auth_users', 'official_sources', 'official_observations')) {
        $counts[$name] = $null -ne $restored.$name -and $null -ne $reference.$name -and
            $reference.$name -eq $restored.$name
    }
    $rowHashes = [ordered]@{}
    foreach ($name in @('regions', 'resorts', 'posts', 'auth_users', 'migration_history',
            'official_sources', 'official_observations', 'auth_identities')) {
        $expectedHash = $reference.row_hashes.$name
        $rowHashes[$name] = ($expectedHash -cmatch '^[a-f0-9]{32}$' -and $expectedHash -ceq $restored.row_hashes.$name)
    }
    $result.CountsMatch = $counts
    $result.RowHashesMatch = $rowHashes
    $result.ProductionMastersMatch = ($restored.production_masters_ok -eq $true)
    $result.ExtensionsMatch = (($reference.extensions | ConvertTo-Json -Depth 10 -Compress) -ceq
        ($restored.extensions | ConvertTo-Json -Depth 10 -Compress))
    $result.EventTriggersMatch = (($reference.event_triggers | ConvertTo-Json -Depth 10 -Compress) -ceq
        ($restored.event_triggers | ConvertTo-Json -Depth 10 -Compress))
    if ($false -in $counts.Values -or $false -in $rowHashes.Values -or
        -not ($result.StagedInputChecksumsMatch -and $result.ArchiveRestoredWithoutErrors -and $result.SchemaMatches -and $result.RlsMatches -and $result.RoleCatalogMatches -and $result.RolePrivilegesRestored -and
              $result.ProductionMastersMatch -and $result.ExtensionsMatch -and $result.EventTriggersMatch)) {
        throw 'RESTORED_INVENTORY_OR_SCHEMA_MISMATCH'
    }
    $result.Status = 'PASSED'
    $result.Stage = 'Complete'
    $exitCode = 0
} catch {
    $safeCodes = @('DOCKER_LINUX_REQUIRED','LOCAL_DOCKER_REQUIRED','LOCAL_BACKUP_PATH_REQUIRED','COMPLETED_BACKUP_NOT_FOUND',
        'INVALID_BACKUP_FILE','UNEXPECTED_BACKUP_SOURCE','INVALID_HASH_LIST','BACKUP_CHECKSUM_MISMATCH',
        'BACKUP_INVENTORY_MISMATCH','INVALID_LOCAL_IMAGE','LOCAL_IMAGE_NOT_FOUND','COMPATIBLE_SUPABASE_IMAGE_NOT_FOUND','INVALID_EXTENSION_NAME','INVALID_EXTENSION_VERSION',
        'ISOLATED_CONTAINER_START_FAILED','STAGED_DIRECTORY_FAILED','STAGED_COPY_FAILED','STAGED_PERMISSIONS_FAILED',
        'STAGED_INPUT_VERIFICATION_FAILED','BOOTSTRAP_ROLE_UNDETERMINED','ISOLATED_RESTORE_STOPPED','RESTORED_INVENTORY_OR_SCHEMA_MISMATCH')
    $result.ErrorCode = 'LOCAL_OPERATION_FAILED'
    if ($_.Exception.Message -cin $safeCodes) { $result.ErrorCode = $_.Exception.Message }
} finally {
    if ($containerInvoked) {
        & $docker rm -f -v $container 2>$null | Out-Null
    }
    if ($work -and (Test-Path -LiteralPath $work)) {
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }
}

$result | ConvertTo-Json -Depth 8
exit $exitCode
