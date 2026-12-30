#!/usr/bin/env bash
# Invoked by the protected G1 main push. No grant provisioning.
set -euo pipefail
umask 077
root="$PWD"
project=qlnvhfapctcpzqyuhhth
slug=gpir-mcp-parallel
work="$(mktemp -d "${RUNNER_TEMP}/gpir-access.XXXXXX")"
trap 'rm -rf "$work"' EXIT
source "$root/scripts/gpir-native-private-download.sh"
cd "$work"
gpir_download_private "$slug" "$project"
file="supabase/functions/$slug/index.ts"
node "$root/scripts/patch-gpir-operator.mjs" "$file" >receipt
npx --yes deno@2.9.6 check --no-lock --node-modules-dir=none "$file" >check.log 2>&1 || { echo MCP_TYPECHECK_FAILED; exit 1; }
jq -Rs '{query:.}' "$root/supabase/release/gpir-admin-operations.sql" >query.json
curl --silent --show-error --fail --max-time 60 -X POST \
 -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H 'Content-Type: application/json' \
 --data-binary @query.json "https://api.supabase.com/v1/projects/$project/database/query" >response
echo CORE_POLICY_INSTALLED
jq -c '.[] | {confirmed_operators,managed_admins,managed_onboarding,publisher_active}' response
if ! grep -qx RETAINED receipt; then
 supabase functions deploy "$slug" --project-ref "$project" --use-api --no-verify-jwt >deploy.log 2>&1 || { echo MCP_DEPLOY_FAILED; exit 1; }
 echo CORE_GATEWAY_DEPLOYED
fi
code=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "https://$project.supabase.co/functions/v1/$slug")
test "$code" = 401
echo CORE_ANONYMOUS_DENIED
