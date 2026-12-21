#!/usr/bin/env bash
# Usage: tests/sql/run.sh   (needs a local Postgres at $PGHOST, default /tmp)
set -euo pipefail
cd "$(dirname "$0")/../.."
export PGHOST=${PGHOST:-/tmp} PGUSER=${PGUSER:-postgres}
psql -q -c "drop database if exists biomatch_test" -c "create database biomatch_test" >/dev/null
for f in tests/sql/00_supabase_stub.sql supabase/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -d biomatch_test -f "$f" >/dev/null
done
psql -q -d biomatch_test -f tests/sql/10_gate_test.sql 2>&1 | grep -E 'PASS|FAIL|ERROR|ALL GATE'
