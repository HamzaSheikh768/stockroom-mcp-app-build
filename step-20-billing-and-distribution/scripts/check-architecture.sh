#!/usr/bin/env bash
# Checks recognizable source patterns in Step 20 runtime TypeScript.
# This is not a TypeScript or SQL parser. It cannot reliably follow aliases,
# re-exports, computed bindings, multiline or dynamic code, or composed schemas.
# It cannot verify the value behind a tenant predicate, runtime authorization,
# output isolation, or secrets assembled across expressions. Tests and review
# cover those limits. Generated widget bundles, scripts and tests are out of scope.
set -uo pipefail

error() { printf 'ARCHITECTURE CHECK ERROR: %s\n' "$*" >&2; exit 2; }

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)" || error "cannot resolve step folder"
cd -- "$root" || error "cannot enter step folder"
for folder in src src/widgets src/pages src/skills; do
  [[ -d "$folder" ]] || error "required folder '$folder' is missing"
done
for file in src/postgres.ts src/tenant.ts src/auth.ts src/index.ts src/company.ts src/order-import.ts src/tool-ui-config.ts; do
  [[ -f "$file" ]] || error "required source file '$file' is missing"
done

if command -v rg >/dev/null 2>&1; then
  search() { rg --no-config --no-ignore --hidden --line-number --with-filename --no-heading --color never -g '*.ts' -g '*.tsx' -g '!src/widgets/generated.ts' -- "$1" "$2"; }
elif command -v grep >/dev/null 2>&1; then
  search() { grep -rInHE --include='*.ts' --include='*.tsx' --exclude='generated.ts' -- "$1" "$2"; }
else
  error "install ripgrep or grep"
fi

failed=0
checked=0

# The optional predicate recognizes only the documented exception for this rule.
check_rule() {
  local rule="$1" description="$2" pattern="$3" scope="$4" allows="$5"
  local hits rc=0 record file rest line source violations=0
  checked=$((checked + 1))
  hits="$(search "$pattern" "$scope" 2>&1)" || rc=$?
  if (( rc > 1 )); then error "search failed for $rule (exit $rc): $hits"; fi
  while IFS= read -r record; do
    [[ -n "$record" ]] || continue
    file="${record%%:*}"
    file="${file//\\//}"
    rest="${record#*:}"
    line="${rest%%:*}"
    source="${rest#*:}"
    [[ "$line" =~ ^[0-9]+$ && -f "$file" ]] || error "unexpected search output for $rule"
    if "$allows" "$file" "$source" "$line"; then continue; fi
    printf 'ARCHITECTURE VIOLATION [%s] %s\n  %s:%s\n' "$rule" "$description" "$file" "$line" >&2
    violations=$((violations + 1))
  done <<< "$hits"
  if (( violations == 0 )); then
    printf 'ok [%s] %s\n' "$rule" "$description"
  else
    failed=1
  fi
}

allow_none() { return 1; }
driver_import="(from[[:space:]]+|import[[:space:]]+|(import|require)[[:space:]]*\([[:space:]]*)[\"']pg[\"']"
type_import='^[[:space:]]*import[[:space:]]+type[[:space:]]'
inline_pg_type="(^|[:(<|&,])[[:space:]]*import\([[:space:]]*[\"']pg[\"'][[:space:]]*\)[[:space:]]*\.[A-Z][[:alnum:]_]*"
allow_pg() {
  [[ "$1" == src/postgres.ts || "$2" =~ $type_import || "$2" =~ $inline_pg_type ]]
}

allow_transaction() {
  [[ "$1" == src/postgres.ts ]] && return 0
  local savepoint='\.query[[:space:]]*\([[:space:]]*["'"'"'`](ROLLBACK[[:space:]]+TO[[:space:]]+SAVEPOINT|RELEASE[[:space:]]+SAVEPOINT|SAVEPOINT)[[:space:]]'
  [[ "$1" == src/order-import.ts && "$2" =~ $savepoint ]]
}

allow_tenant_naming() { [[ "$1" == src/tenant.ts ]]; }
allow_settings() {
  local company='\.SETTINGS_KV[[:space:]]*\.(get|put|delete)[[:space:]]*\([[:space:]]*cacheKey([[:space:]]*[,)]|$)'
  local cursor="\.SETTINGS_KV[[:space:]]*\.(get|put)[[:space:]]*\([[:space:]]*[\"']order-import-recovery-cursor[\"'][[:space:]]*[,)]"
  [[ ( "$1" == src/company.ts && "$2" =~ $company ) ||
     ( "$1" == src/order-import.ts && "$2" =~ $cursor ) ]]
}

# These strings are ownership checks and operational log labels. The allowed
# lines cannot use their prefix as a direct binding key or Durable Object name.
allow_org_prefix() {
  [[ "$1" == src/tenant.ts ]] && return 0
  case "$1" in
    src/company-events.ts|src/events-extension.ts) [[ "$2" == *'ownerPrefix'* && "$2" == *':user:'* ]] ;;
    src/events-queue.ts|src/order-import.ts) [[ "$2" == 'const logTenant = '* && "$2" == *'pseudonym(orgId)'* ]] ;;
    src/order-integrity.ts) [[ "$2" == *'orgId: typeof event.orgId'* ]] ;;
    *) return 1 ;;
  esac
}

allow_auth() { [[ "$1" == src/auth.ts ]]; }
allow_entry() { [[ "$1" == src/index.ts ]]; }
allow_auth_and_entry() { [[ "$1" == src/auth.ts || "$1" == src/index.ts ]]; }
secret_access() {
  local binding="$1"
  printf '%s' "[.]($binding)\b|\[[[:space:]]*[\"']($binding)[\"'][[:space:]]*\]|\{[^}]*\b($binding)\b[^}]*\}[[:space:]]*=[[:space:]]*env\b"
}

# Scan recognizable import/re-export forms. Apply the package and path
# allowlists to literal specifiers, including literal require/import calls.
module_literal="(from[[:space:]]+|import[[:space:]]+|(import|require)[[:space:]]*\([[:space:]]*)[\"']([^\"']+)[\"']"
has_local_path() {
  case "$1" in
    */../*|*/..) return 1 ;;
    ./*) return 0 ;;
    *) return 1 ;;
  esac
}
allow_widget_import() {
  [[ "$1" == src/widgets/sales-dashboard.tsx && "$2" =~ ^[[:space:]]*import[[:space:]]+type[[:space:]]+.*from[[:space:]]+[\"\x27]\.\./dashboard-data[\"\x27] ]] && return 0
  [[ "$2" =~ $module_literal ]] || return 1
  local spec="${BASH_REMATCH[3]}"
  case "$spec" in
    react|react/*|react-dom|react-dom/*|@modelcontextprotocol/ext-apps|@modelcontextprotocol/ext-apps/*|../tool-ui-config|../tool-ui-config.ts) return 0 ;;
    *) has_local_path "$spec" ;;
  esac
}
allow_page_import() {
  [[ "$2" =~ $module_literal ]] || return 1
  local spec="${BASH_REMATCH[3]}"
  case "$spec" in
    cloudflare:workers|../auth|../auth.ts|../sso-provider-config|../sso-provider-config.ts) return 0 ;;
    *) has_local_path "$spec" ;;
  esac
}

line_in_schema() {
  local file="$1" target="$2" names="$3" content n=0 inside=0
  local start="^(export[[:space:]]+)?const[[:space:]]+($names)[[:space:]]*="
  while IFS= read -r content || [[ -n "$content" ]]; do
    n=$((n + 1))
    if [[ "$content" =~ $start ]]; then inside=1; fi
    if (( n == target )); then (( inside == 1 )); return; fi
    if [[ "$content" == '});'* ]]; then inside=0; fi
  done < "$file"
  return 1
}
allow_internal_identity_schema() {
  case "$1" in
    src/index.ts) line_in_schema "$1" "$3" companyMembersOutput ;;
    src/order-import.ts) line_in_schema "$1" "$3" messageSchema ;;
    src/events.ts) line_in_schema "$1" "$3" 'eventPublishMessageSchema|eventRetryMessageSchema' ;;
    *) return 1 ;;
  esac
}

check_rule R1 'runtime pg imports belong in src/postgres.ts' "$driver_import" src allow_pg

backtick="$(printf '\x60')"
transaction_pattern="(withPostgres|postgresClient)[[:space:]]*(\(|[,}])|set_config[[:space:]]*\(|[\"'$backtick][[:space:]]*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE[[:space:]]+SAVEPOINT)\b"
check_rule R2 'src/postgres.ts owns business transactions and tenant setup; imports may use savepoints' "$transaction_pattern" src allow_transaction

check_rule R3 'only src/tenant.ts names Durable Objects' '\.(idFromName|getByName)\b' src allow_tenant_naming
check_rule R4a 'settings KV uses tenantKey; imports may use the fixed recovery cursor' '\.SETTINGS_KV[[:space:]]*(\.|\[)' src allow_settings
check_rule R4b 'src/tenant.ts builds raw tenant key and object prefixes' "[$backtick\"']org:" src allow_org_prefix

check_rule R5a 'src/auth.ts owns Google credentials and the SSO keyring' \
  "$(secret_access 'GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|SSO_ENCRYPTION_KEYRING')" src allow_auth
check_rule R5b 'src/index.ts owns the order-integrity keyring' \
  "$(secret_access 'ORDER_INTEGRITY_KEYRING')" src allow_entry
check_rule R5c 'only src/auth.ts and src/index.ts read the Better Auth secret' \
  "$(secret_access 'BETTER_AUTH_SECRET')" src allow_auth_and_entry
check_rule R5d 'console calls omit secret bindings and Authorization' \
  'console\.(log|info|warn|error|debug|trace)[[:space:]]*\(.*(BETTER_AUTH_SECRET|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|SSO_ENCRYPTION_KEYRING|ORDER_INTEGRITY_KEYRING|[Aa]uthorization)' src allow_none

check_rule R6a 'widgets import only React, MCP Apps, local UI and tool UI config' "$module_literal" src/widgets allow_widget_import
check_rule R6b 'pages import only auth, SSO provider config, Workers and local page helpers' "$module_literal" src/pages allow_page_import
check_rule R6c 'widgets have no server bindings' \
  '\b(AUTH_DB|SETTINGS_KV|HYPERDRIVE|ENTERPRISE_HYPERDRIVE|USER_STATE|COMPANY_EVENTS|ORDER_IMPORT_QUEUE|EVENT_PUBLISH_QUEUE|EVENT_WEBHOOK_RETRY_QUEUE|SALES_REPORT_WORKFLOW|BETTER_AUTH_URL|BETTER_AUTH_SECRET|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|SSO_ENCRYPTION_KEYRING|ORDER_INTEGRITY_KEYRING)\b' src/widgets allow_none
check_rule R6d 'pages have no business bindings' \
  '\b(SETTINGS_KV|HYPERDRIVE|ENTERPRISE_HYPERDRIVE|USER_STATE|COMPANY_EVENTS|ORDER_IMPORT_QUEUE|EVENT_PUBLISH_QUEUE|EVENT_WEBHOOK_RETRY_QUEUE|SALES_REPORT_WORKFLOW)\b' src/pages allow_none

check_rule R7 'tool inputs omit orgId, companyId and userId' \
  "(^|[^A-Za-z0-9_])[\"']?(orgId|companyId|userId)[\"']?[[:space:]]*:[[:space:]]*z\." src allow_internal_identity_schema

if (( failed )); then
  printf 'Architecture check failed (%s rule checks).\n' "$checked" >&2
  exit 1
fi
printf 'Architecture check passed (%s rule checks).\n' "$checked"
