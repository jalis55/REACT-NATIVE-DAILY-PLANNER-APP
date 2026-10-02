#!/usr/bin/env bash
# Phase 3 migration validation harness (no Supabase CLI / hosted project needed).
#
# Spins up a throwaway Postgres 17 container with wal_level=logical (required by
# `alter publication ... add table`), stubs the Supabase-only pieces
# (auth.users, auth.uid(), vault, pg_net), then applies migrations 001-005 and
# runs 41 RLS / functional / push-fan-out assertions.
#
#   ./supabase/qa/run.sh            # uses the local postgres:17-alpine image
#   KEEP=1 ./supabase/qa/run.sh     # leave the container running for poking
#
# Expected final line: `passed | failed` => 41 | 0.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIG="$REPO/supabase/migrations"
QA="$REPO/supabase/qa"
CONTAINER=p3qa

cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    docker rm -f "$CONTAINER" >/dev/null 2>&1
  fi
}
trap cleanup EXIT

docker rm -f "$CONTAINER" >/dev/null 2>&1
docker run -d --name "$CONTAINER" \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=qa \
  postgres:17-alpine -c wal_level=logical >/dev/null || exit 1

echo "waiting for postgres..."
for _ in $(seq 1 60); do
  docker exec "$CONTAINER" pg_isready -U postgres -d qa >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$CONTAINER" pg_isready -U postgres -d qa >/dev/null 2>&1 || {
  echo "postgres did not become ready"; exit 1
}

PSQL=(docker exec -i "$CONTAINER" psql -U postgres -d qa -v ON_ERROR_STOP=1)

run() {
  echo "=========== $1 ==========="
  "${PSQL[@]}" < "$2" 2>&1
  echo "exit=$?"
}

run "stub (auth/vault/net stand-ins)"  "$QA/00_stub.sql"
run "001_init_schema.sql"             "$MIG/001_init_schema.sql"
run "002_add_is_deleted.sql"          "$MIG/002_add_is_deleted.sql"
run "003 phase3_collab.sql"           "$MIG/20261001190000_phase3_collab.sql"
run "004 phase3_get_my_tasks.sql"     "$MIG/20261001190500_phase3_get_my_tasks.sql"
run "005 phase3_notify.sql"           "$MIG/20261001191000_phase3_notify.sql"
run "re-run 003 (idempotency)"        "$MIG/20261001190000_phase3_collab.sql"
run "re-run 004 (idempotency)"        "$MIG/20261001190500_phase3_get_my_tasks.sql"
run "re-run 005 (idempotency)"        "$MIG/20261001191000_phase3_notify.sql"
run "QA checks"                       "$QA/90_checks.sql"

echo "=========== DONE ==========="