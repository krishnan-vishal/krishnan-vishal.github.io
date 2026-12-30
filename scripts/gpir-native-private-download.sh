#!/usr/bin/env bash
# Source only in an isolated, private release directory. Never emit raw CLI output.
gpir_download_error() {
 local log="$1"
 if grep -Eiq '(^|[^0-9])(401|403|404)([^0-9]|$)|unauthoriz|forbidden|permission denied|access denied|does not exist on the Supabase project|invalid access token' "$log"; then
  printf '%s\n' ACCESS_OR_MISSING
 elif grep -Eiq 'refusing to extract|unsafe.*path|outside.*functions|symlink' "$log"; then
  printf '%s\n' UNSAFE_PATH
 elif grep -Eiq 'unknown flag|unknown command|config\.toml|project ref|project-ref' "$log"; then
  printf '%s\n' CLI_CONFIG
 elif grep -Eiq 'expected multipart response|failed to parse content type|failed to read form|failed to unmarshal metadata|failed to parse content disposition|[Ee][Ss][Zz][Ii][Pp]|unbundl|error status (500|502|503|504)|unexpected status (500|502|503|504)|connection reset|timed out|timeout' "$log"; then
  printf '%s\n' SOURCE_TRANSPORT
 else
  printf '%s\n' UNCLASSIFIED
 fi
}
gpir_download_private() {
 local slug="$1" project="$2" category
 # v2.121.0 uses --project-ref. No help/grep heuristic or v3 upgrade.
 if ! supabase init >init.log 2>&1; then
  echo "MCP_PRIVATE_INIT_FAILED: $slug"
  return 1
 fi
 if supabase functions download "$slug" --project-ref "$project" --use-api >download.log 2>&1; then
  echo "MCP_PRIVATE_DOWNLOAD_OK: $slug API"
  return 0
 fi
 category="$(gpir_download_error download.log)"
 echo "MCP_PRIVATE_DOWNLOAD_API_FAILED: $slug $category"
 # The pinned CLI also supports local Docker unbundling of the same authorized
 # Management API bundle. Never retry an authorization, missing, unsafe or unknown
 # response, and never use alternate credentials. Discard any partial source.
 if [ "$category" != SOURCE_TRANSPORT ]; then return 1; fi
 if ! docker info >/dev/null 2>&1; then
  echo "MCP_PRIVATE_DOWNLOAD_FALLBACK_UNAVAILABLE: $slug"
  return 1
 fi
 rm -rf -- supabase/functions || return 1
 if supabase functions download "$slug" --project-ref "$project" --use-docker >download-docker.log 2>&1; then
  echo "MCP_PRIVATE_DOWNLOAD_OK: $slug DOCKER"
  return 0
 fi
 category="$(gpir_download_error download-docker.log)"
 echo "MCP_PRIVATE_DOWNLOAD_DOCKER_FAILED: $slug $category"
 return 1
}
