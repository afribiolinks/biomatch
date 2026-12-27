#!/usr/bin/env bash
# Usage: team-tracker/tests/run.sh   (needs a local Postgres at $PGHOST, default /tmp)
set -euo pipefail
cd "$(dirname "$0")/../.."
export PGHOST=${PGHOST:-/tmp} PGUSER=${PGUSER:-postgres}
psql -q -c "drop database if exists tracker_test" -c "create database tracker_test" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d tracker_test -f tests/sql/00_supabase_stub.sql \
  -c "create table auth.sessions (user_id uuid)" -f team-tracker/supabase/schema.sql >/dev/null
# Like a real project: the server role may use the tables.
psql -q -d tracker_test -c "grant all on all tables in schema public to service_role" >/dev/null
psql -q -d tracker_test -f team-tracker/tests/access_test.sql 2>&1 | grep -E 'PASS|FAIL|ERROR|ALL ACCESS'
