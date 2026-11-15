#!/usr/bin/env bash
# Phase 3 migration validation harness (no Supabase CLI / hosted project needed).
#
# Spins up a throwaway Postgres 17 container with wal_level=logical (required by
# `alter publication ... add table`), stubs the Supabase-only pieces
# (auth.users, auth.uid(), vault), then applies migrations 001-007 and
# runs RLS + collaboration assertions.
#
#   ./supabase/qa/run.sh            # uses the local postgres:17-alpine image
#   KEEP=1 ./supabase/qa/run.sh     # leave the container running for poking
#
# Expected final line: `passed | failed` => 42 | 0.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIG="$REPO/supabase/migrations"
QA="$REPO/supabase/qa"
CONTAINER="p3qa-$$"

cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    docker rm -f "$CONTAINER" >/dev/null 2>&1
  fi
}
trap cleanup EXIT

docker run -d --name "$CONTAINER" \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=qa \
  postgres:17-alpine -c wal_level=logical 2>&1 || exit 1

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
}

run "stub (auth/vault stand-ins)"       "$QA/00_stub.sql"
run "001_init_schema.sql"               "$MIG/001_init_schema.sql"
run "002_add_is_deleted.sql"            "$MIG/002_add_is_deleted.sql"
run "003 phase3_collab.sql"             "$MIG/20261001190000_phase3_collab.sql"
run "004 phase3_get_my_tasks.sql"       "$MIG/20261001190500_phase3_get_my_tasks.sql"
run "005 repair_reject_and_delete"      "$MIG/20261004000000_repair_reject_and_delete_propagation.sql"
run "006 ensure_realtime_publication"   "$MIG/20261014000000_ensure_realtime_publication.sql"
run "007 friendships"                  "$MIG/20261014200000_friendships.sql"
run "re-run 003 (idempotency)"          "$MIG/20261001190000_phase3_collab.sql"
run "re-run 004 (idempotency)"          "$MIG/20261001190500_phase3_get_my_tasks.sql"
run "re-run 006 (idempotency)"          "$MIG/20261014000000_ensure_realtime_publication.sql"
run "re-run 007 (idempotency)"          "$MIG/20261014200000_friendships.sql"
run "008 social request guards"        "$MIG/20261110000000_guard_social_requests.sql"
run "re-run 008 (idempotency)"         "$MIG/20261110000000_guard_social_requests.sql"
run "QA checks"                         "$QA/90_checks.sql"

echo "=========== DONE ==========="
