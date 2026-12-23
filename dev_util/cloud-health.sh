#!/usr/bin/env bash
# Exit 0 when Ring cloud dev stack is ready for browser testing.
set -euo pipefail

errors=0

EMAIL="${CLOUD_TEST_EMAIL:-test@example.com}"
PASSWORD="${CLOUD_TEST_PASSWORD:-testpassword123}"

check() {
  local label="$1"
  shift
  if "$@"; then
    echo "OK  ${label}"
  else
    echo "FAIL ${label}" >&2
    errors=$((errors + 1))
  fi
}

check_cockroach() {
  sudo docker exec ring-cockroach ./cockroach sql \
    --certs-dir=/root/.cockroach-certs \
    -d ring \
    -e "SELECT 1" >/dev/null 2>&1
}

check_api() {
  curl -sf "http://localhost:8001/api/v1/openapi.json" >/dev/null
}

check_vite() {
  curl -sf "http://localhost:5173/" >/dev/null
}

# Vite must proxy /api/v1 to the API. An empty HTML 200 from :5173 is not enough —
# mixed-content / wrong VITE_API_URL setups break login in the browser while this
# check still would pass without the proxy probe.
check_vite_api_proxy() {
  curl -sf "http://localhost:5173/api/v1/openapi.json" >/dev/null
}

check_nginx_api() {
  curl -skf "https://localhost/api/v1/openapi.json" >/dev/null
}

# Assert the seeded cloud user can obtain a bearer token without printing it.
# Failure usually means seed was skipped or credentials were overridden.
check_seeded_login() {
  local response status body token
  response="$(
    curl -s -w "\n%{http_code}" -X POST \
      "http://localhost:8001/api/v1/login/access-token" \
      -H "Content-Type: application/x-www-form-urlencoded" \
      --data-urlencode "username=${EMAIL}" \
      --data-urlencode "password=${PASSWORD}"
  )"
  status="${response##*$'\n'}"
  body="${response%$'\n'*}"

  if [[ "$status" != "200" ]]; then
    echo "     hint: bash dev_util/cloud-seed.sh  (login ${status} for ${EMAIL})" >&2
    return 1
  fi

  token="$(
    python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token") or "")' <<<"$body"
  )"
  if [[ -z "$token" ]]; then
    echo "     hint: login response missing access_token; try bash dev_util/cloud-seed.sh" >&2
    return 1
  fi
  return 0
}

MODE_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.ring-cloud-prod-db/mode"
prod_db_mode=0
if [[ -f "$MODE_FILE" ]]; then
  prod_db_mode=1
  mode="$(cat "$MODE_FILE")"
  echo "NOTE cloud-prod-db mode active (${mode}) — skipping local Cockroach check"
  echo "     skipping seeded login (local seed user is not in the cloud DB)"
  echo "     use: ring cloud prod-db health"
else
  check "CockroachDB" check_cockroach
fi
check "API :8001" check_api
check "Vite :5173" check_vite
check "Vite→API proxy" check_vite_api_proxy
check "Nginx API :443" check_nginx_api
if [[ "$prod_db_mode" -eq 0 ]]; then
  check "Seeded login (${EMAIL})" check_seeded_login
fi

if [[ "$errors" -eq 0 ]]; then
  echo "Ring cloud stack is healthy"
  exit 0
fi

echo "${errors} check(s) failed" >&2
exit 1
