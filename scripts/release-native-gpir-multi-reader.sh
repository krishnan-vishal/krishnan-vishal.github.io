#!/usr/bin/env bash
# Runs only after reviewed main merge in the existing protected release job.
# No private source or credentials may be uploaded, logged or committed.
set -euo pipefail
umask 077
root="$PWD"
project=qlnvhfapctcpzqyuhhth
work="$(mktemp -d "${RUNNER_TEMP}/gpir-native-multi.XXXXXX")"
trap 'rm -rf "$work"' EXIT
: "${SUPABASE_ACCESS_TOKEN:?existing governed deployment credential required}"
targets=(
 gpir-public-intelligence:false gpir-onetime-capture-order:true gpir-onetime-webhook:false
 gpir-paid-publication:false gpir-source-directory:false gpir-mcp:false
 gpir-paypal-webhook:false gpir-onetime-create-order:true gpir-paypal-verify-subscription:true
 gpir-reader-summary:true gpir-paypal-create-subscription:true gpir-sep01-owner-command:true
 gpir-protected-publication:false gpir-mcp-parallel:false
)
source "$root/scripts/gpir-native-private-download.sh"
# Prepare and type-check EVERY private source before making a live change.
for target in "${targets[@]}"; do
 slug="${target%%:*}"
 mkdir -p "$work/$slug"
 cd "$work/$slug"
 # Exact deployed fingerprints and reviewed repository bytes; no extraction.
 case "$slug" in
  gpir-public-intelligence|gpir-source-directory|gpir-onetime-webhook|gpir-onetime-create-order|gpir-sep01-owner-command|gpir-reader-summary)
   supabase init >init.log 2>&1 || { echo "MCP_PRIVATE_INIT_FAILED: $slug"; exit 1; }
   python3 "$root/scripts/gpir-native-reconstruct.py" --stage "$root" "$project" "$slug" || { echo "MCP_PRIVATE_DOWNLOAD_FAILED: $slug"; exit 1; }
   ;;
  *) gpir_download_private "$slug" "$project" || { echo "MCP_PRIVATE_DOWNLOAD_FAILED: $slug"; exit 1; };;
 esac
 test -f "supabase/functions/$slug/index.ts" || { echo "MCP_PRIVATE_ENTRYPOINT_MISSING: $slug"; exit 1; }
 if [ "$slug" = gpir-mcp-parallel ]; then
  node "$root/scripts/patch-native-gpir-multi-reader.mjs" gateway "supabase/functions/$slug/index.ts" f140fdfe54ada8cae98ceabe8d8191ca61f3e48ace1cc25e1de5e9b9e3fef377 23906e7f726603bac4815007f9a35a0197572e1ae91d81f3db7eaf8a395bd3e5 >patch.log
 else
  mapfile -t guards < <(find supabase/functions -type f -name gpir-mcp-oauth.mjs)
  test "${#guards[@]}" = 1 || { echo "MCP_PRIVATE_GUARD_MISSING: $slug"; exit 1; }
  if [ "$slug" = gpir-mcp ]; then
   old=c963a99c16e691a720d58922203341228fbf0c8ad5bc5b6835eb961c7351ef04
   new=0ad45c645eba9855518e91772ca6d31a0bcd75d9d319338d67b8d9a72d3cc97a
  else
   old=d07f3b3197960fbdac650d45f3464ccd6497b0a0201d84f6933ec9f1646ec300
   new=6f6e2a5c700914be5df5922d3962955bb6741661dac12d6028292de59353478d
  fi
  node "$root/scripts/patch-native-gpir-multi-reader.mjs" guard "${guards[0]}" "$old" "$new" >patch.log
  node --check "${guards[0]}"
 fi
 if grep -q MCP_PATCH_RETAINED patch.log && [ ! -f reconstructed-needs-deploy ]; then touch retained; fi
 npx --yes deno@2.9.6 check --no-lock --node-modules-dir=none "supabase/functions/$slug/index.ts" >check.log 2>&1 || { echo "MCP_PRIVATE_TYPECHECK_FAILED: $slug"; exit 1; }
done
sql() {
 jq -Rs '{query: .}' "$1" > "$work/query.json"
 curl --fail-with-body --silent --show-error --max-time 60 -X POST \
   -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H 'Content-Type: application/json' \
   --data-binary @"$work/query.json" "https://api.supabase.com/v1/projects/$project/database/query" > "$work/sql-response.json" 2>&1 || { echo 'MCP_REGISTRY_SQL_FAILED'; exit 1; }
}
ask_migration_path="supabase/migrations/20270102140000_gpir_research_drafts.sql"
ask_migration="$root/$ask_migration_path"
# Registry starts disabled. Incomplete releases cannot grant any new Reader.
# Recheck the pinned reconstructed bundles immediately before the first live write.
for slug in gpir-public-intelligence gpir-source-directory gpir-onetime-webhook gpir-onetime-create-order gpir-sep01-owner-command gpir-reader-summary; do
 python3 "$root/scripts/gpir-native-reconstruct.py" --recheck "$root" "$project" "$slug"
done
if git diff --name-only HEAD^ HEAD -- "$ask_migration_path" | grep -q .; then
 test -s "$ask_migration" || { echo 'ASK_RESEARCH_MIGRATION_MISSING'; exit 1; }
 sql "$ask_migration" || { echo 'ASK_RESEARCH_MIGRATION_FAILED'; exit 1; }
 cat > "$work/ask-research-postflight.sql" <<'SQL'
do $$
begin
 if not exists (select 1 from pg_catalog.pg_extension where extname='vector') or
   pg_catalog.to_regclass('public.gpir_research_drafts') is null or
   pg_catalog.to_regclass('public.gpir_research_draft_chunks') is null or
   not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
               where n.nspname='public' and p.proname='gpir_persist_research_draft') or
   not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
               where n.nspname='public' and p.proname='gpir_hybrid_research_drafts') then
   raise exception 'ASK_RESEARCH_POSTFLIGHT_FAILED';
 end if;
end
$$;
SQL
 sql "$work/ask-research-postflight.sql" || { echo 'ASK_RESEARCH_POSTFLIGHT_FAILED'; exit 1; }
 echo 'ASK_RESEARCH_SCHEMA_APPLIED_AND_VERIFIED'
fi
sql "$root/supabase/release/gpir-mcp-multi-reader.sql"
# Denial-only guards first; the one existing native gateway last.
for target in "${targets[@]}"; do
 slug="${target%%:*}"; jwt="${target##*:}"
 cd "$work/$slug"
 if [ -f retained ]; then echo "MCP_PRIVATE_PATCH_RETAINED: $slug"; continue; fi
 args=(functions deploy "$slug" --project-ref "$project" --use-api)
 if [ "$jwt" = false ]; then args+=(--no-verify-jwt); fi
 supabase "${args[@]}" >deploy.log 2>&1 || { echo "MCP_PRIVATE_DEPLOY_FAILED: $slug"; exit 1; }
 echo "MCP_PRIVATE_DEPLOYED: $slug"
done
code="$(curl --silent --show-error --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "https://$project.supabase.co/functions/v1/gpir-mcp-parallel")"
test "$code" = 401
# Do not activate or provision any Reader automatically. The owner is the
# sole grant authority; release acceptance requires authorized Reader tests.
echo 'MCP_MULTI_READER_DEPLOYED_WITH_NEW_GRANTS_DISABLED'
