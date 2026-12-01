#!/usr/bin/env bash
# Verifies the migrations against a throwaway PostgreSQL:
#   1. apply every "goose Up" section in order
#   2. run the schema integrity tests (db/tests/schema_test.sql)
#   3. apply every "goose Down" section in reverse order and check the schema is empty
#   4. apply "Up" again (migrations are re-runnable after a full rollback)
#
# Modes:
#   docker   (default when Docker is available) a disposable container: PG_IMAGE=postgres:18-alpine to change version
#   external (when PMS_TEST_DATABASE_URL is set and Docker is not available, e.g. cloud sandboxes):
#            a temporary database on that server, dropped afterwards (needs psql and the CREATEDB privilege)
# Force a mode with DB_TEST_MODE=docker|external.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Sandboxes (scripts/cloud-setup.sh) record the test server in the repository's .env.
if [ -z "${PMS_TEST_DATABASE_URL:-}" ] && [ -f "$ROOT/.env" ]; then
  PMS_TEST_DATABASE_URL="$(sed -n 's/^PMS_TEST_DATABASE_URL=//p' "$ROOT/.env" | tail -1)"
fi
MODE="${DB_TEST_MODE:-}"
if [ -z "$MODE" ]; then
  if docker info >/dev/null 2>&1; then MODE=docker
  elif [ -n "${PMS_TEST_DATABASE_URL:-}" ]; then MODE=external
  else echo "db-test: Docker is not available and PMS_TEST_DATABASE_URL is not set" >&2; exit 1
  fi
fi

if [ "$MODE" = docker ]; then
  IMAGE="${PG_IMAGE:-postgres:16-alpine}"
  NAME="kamara-pms-dbtest-$$"
  cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "==> starting $IMAGE"
  docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test -e POSTGRES_DB=pms "$IMAGE" >/dev/null
  # Probe over TCP: the image's init-time server only listens on the unix socket.
  until docker exec "$NAME" pg_isready -h 127.0.0.1 -U postgres -d pms >/dev/null 2>&1; do sleep 1; done
  psql_run() { docker exec -i "$NAME" psql -X -q -U postgres -d pms -v ON_ERROR_STOP=1 "$@"; }
  TARGET_DESC="$IMAGE (docker)"
else
  : "${PMS_TEST_DATABASE_URL:?PMS_TEST_DATABASE_URL is required in external mode}"
  DBNAME="pms_schema_test_$$"
  base="${PMS_TEST_DATABASE_URL%%\?*}"          # postgres://user:pw@host:port/db
  query="${PMS_TEST_DATABASE_URL#"$base"}"      # ?sslmode=... (may be empty)
  TARGET="${base%/*}/$DBNAME$query"
  psql -X -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DBNAME" "$PMS_TEST_DATABASE_URL" >/dev/null
  cleanup() { psql -X -q -c "DROP DATABASE IF EXISTS $DBNAME WITH (FORCE)" "$PMS_TEST_DATABASE_URL" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  psql_run() { psql -X -q -v ON_ERROR_STOP=1 "$@" "$TARGET"; }  # the database last: the Windows psql ignores options after it
  TARGET_DESC="PostgreSQL $(psql -X -tA -c "SHOW server_version" "$TARGET" | cut -d' ' -f1) (external server)"
fi

section() { awk -v want="$1" '/^-- \+goose Up/{s="up";next} /^-- \+goose Down/{s="down";next} s==want' "$2"; }

apply_up() {
  for f in "$ROOT"/migrations/*.sql; do
    echo "    up   $(basename "$f")"
    section up "$f" | psql_run
  done
}

echo "==> migrate up"
apply_up

echo "==> schema tests"
psql_run < "$ROOT/db/tests/schema_test.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
psql_run -c "SET client_min_messages = warning; DROP SCHEMA pms_test CASCADE" >/dev/null

echo "==> migration 00069 on duplicate tasks"
psql_run < "$ROOT/db/tests/migration_00069_pre.sql"
section up "$(ls "$ROOT"/migrations/00069_*.sql)" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00069_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'

echo "==> migration 00071 (QRIS) on properties with and without the account 1155"
M71="$(ls "$ROOT"/migrations/00071_*.sql)"
section down "$M71" | psql_run
psql_run < "$ROOT/db/tests/migration_00071_pre.sql"
section up "$M71" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00071_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the data step of the Up can run again: a property that has the key is left as it is
accounts_before=$(psql_run -tA -c "SELECT count(*) FROM gl_accounts")
section up "$M71" | awk '/^DO \$\$/,/^\$\$;/' | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    again: /p'
accounts_after=$(psql_run -tA -c "SELECT count(*) FROM gl_accounts")
if [ "$accounts_before" != "$accounts_after" ]; then echo "FAIL: running the data step of 00071 again added accounts ($accounts_before -> $accounts_after)" >&2; exit 1; fi
# the Down is refused while a property allows refunds by QRIS, and changes nothing
psql_run -c "UPDATE properties SET refund_methods = ARRAY['CASH', 'QRIS'] WHERE code = 'Q1'"
if section down "$M71" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m71-down.err"; then echo "FAIL: the Down of 00071 ran while QRIS was in use" >&2; exit 1; fi
grep -q "cannot roll back 00071" "${TMPDIR:-/tmp}/m71-down.err" || { echo "FAIL: the Down of 00071 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m71-down.err" >&2; exit 1; }
echo "    down refused while QRIS is in use"
psql_run -c "UPDATE properties SET refund_methods = ARRAY['CASH'] WHERE code = 'Q1'"
# an account its user changed is not deleted by the Down
psql_run -c "UPDATE gl_accounts SET name = 'Akun e-money (diubah pengguna)' WHERE id = (SELECT account_id FROM gl_account_map WHERE map_key = 'QRIS' AND property_id = (SELECT id FROM properties WHERE code = 'Q4'))"
section down "$M71" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00071_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M71" | psql_run >/dev/null

echo "==> migration 00076 (rights of the master folio) on roles with and without the rights it follows"
psql_run < "$ROOT/db/tests/migration_00076_pre.sql"
section up "$(ls "$ROOT"/migrations/00076_*.sql)" | psql_run
psql_run < "$ROOT/db/tests/migration_00076_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# running the Up again changes nothing (ON CONFLICT DO NOTHING)
rp_before=$(psql_run -tA -c "SELECT count(*) FROM role_permissions")
section up "$(ls "$ROOT"/migrations/00076_*.sql)" | psql_run
rp_after=$(psql_run -tA -c "SELECT count(*) FROM role_permissions")
if [ "$rp_before" != "$rp_after" ]; then echo "FAIL: running 00076 again changed the rights ($rp_before -> $rp_after)" >&2; exit 1; fi

echo "==> migration 00077 (the right to cancel a whole group) on roles with and without the right it follows"
psql_run < "$ROOT/db/tests/migration_00077_pre.sql"
section up "$(ls "$ROOT"/migrations/00077_*.sql)" | psql_run
psql_run < "$ROOT/db/tests/migration_00077_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
rp_before=$(psql_run -tA -c "SELECT count(*) FROM role_permissions")
section up "$(ls "$ROOT"/migrations/00077_*.sql)" | psql_run
rp_after=$(psql_run -tA -c "SELECT count(*) FROM role_permissions")
if [ "$rp_before" != "$rp_after" ]; then echo "FAIL: running 00077 again changed the rights ($rp_before -> $rp_after)" >&2; exit 1; fi

echo "==> migration 00084 (inventory) on properties with and without the accounts it adds"
M84="$(ls "$ROOT"/migrations/00084_*.sql)"
M85="$(ls "$ROOT"/migrations/00085_*.sql)"
M86="$(ls "$ROOT"/migrations/00086_*.sql)"
M87="$(ls "$ROOT"/migrations/00087_*.sql)"
M88="$(ls "$ROOT"/migrations/00088_*.sql)"
M92="$(ls "$ROOT"/migrations/00092_*.sql)"
M93="$(ls "$ROOT"/migrations/00093_*.sql)"
M94="$(ls "$ROOT"/migrations/00094_*.sql)"
M95="$(ls "$ROOT"/migrations/00095_*.sql)"
M96="$(ls "$ROOT"/migrations/00096_*.sql)"
# 00092 (the stock of the banquet) stands on the inventory tables of 00084, 00087 and 00088, so it goes first and comes back after 00088 does
# 00088 stands on 00087, 00087 on 00086, 00086 on 00085 and 00085 on 00084: they go first, and come back after 00084 does
# 00093 (the fixed assets) has a foreign key to the warehouses of 00084, so it goes first of all and comes back last, and 00094 (their acquisition and depreciation) stands on 00093: it goes before it, and 00095 (their changes) on 00094, and 00096 (their stock-take) on 00095
section down "$M96" | psql_run
section down "$M95" | psql_run
section down "$M94" | psql_run
section down "$M93" | psql_run
section down "$M92" | psql_run
section down "$M88" | psql_run
section down "$M87" | psql_run
section down "$M86" | psql_run
section down "$M85" | psql_run
section down "$M84" | psql_run
psql_run < "$ROOT/db/tests/migration_00084_pre.sql"
section up "$M84" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00084_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the data step of the Up can run again: a property that has the key is left as it is
accounts_before=$(psql_run -tA -c "SELECT count(*) FROM gl_accounts")
section up "$M84" | awk '/^DO \$\$/,/^\$\$;/' | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    again: /p'
accounts_after=$(psql_run -tA -c "SELECT count(*) FROM gl_accounts")
if [ "$accounts_before" != "$accounts_after" ]; then echo "FAIL: running the data step of 00084 again added accounts ($accounts_before -> $accounts_after)" >&2; exit 1; fi
# the Down is refused while the module holds anything, and changes nothing
psql_run -c "INSERT INTO inventory_settings (tenant_id, property_id) SELECT tenant_id, id FROM properties WHERE code = 'I1'"
if section down "$M84" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m84-down.err"; then echo "FAIL: the Down of 00084 ran while the inventory held data" >&2; exit 1; fi
grep -q "cannot roll back 00084" "${TMPDIR:-/tmp}/m84-down.err" || { echo "FAIL: the Down of 00084 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m84-down.err" >&2; exit 1; }
echo "    down refused while the inventory holds data"
psql_run -c "DELETE FROM inventory_settings"
# an account its user changed is not deleted by the Down
psql_run -c "UPDATE gl_accounts SET name = 'Beban susut (diubah pengguna)' WHERE id = (SELECT account_id FROM gl_account_map WHERE map_key = 'INV_WASTE' AND property_id = (SELECT id FROM properties WHERE code = 'I2'))"
section down "$M84" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00084_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M84" | psql_run >/dev/null

echo "==> migration 00085 (purchasing) on the properties that exist"
section up "$M85" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00085_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the Down is refused while purchasing holds anything (a chain setting is enough), and changes nothing
psql_run -c "INSERT INTO inv_approval_settings (tenant_id, property_id, doc_type) SELECT tenant_id, id, 'PR' FROM properties WHERE code = 'I1'"
if section down "$M85" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m85-down.err"; then echo "FAIL: the Down of 00085 ran while purchasing held data" >&2; exit 1; fi
grep -q "cannot roll back 00085" "${TMPDIR:-/tmp}/m85-down.err" || { echo "FAIL: the Down of 00085 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m85-down.err" >&2; exit 1; }
echo "    down refused while purchasing holds data"
psql_run -c "DELETE FROM inv_approval_settings"
section down "$M85" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00085_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M85" | psql_run >/dev/null

echo "==> migration 00086 (movements) on the properties that exist"
section up "$M86" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00086_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the Down is refused while the movements hold anything (an amenities plan is enough), and changes nothing
psql_run -c "INSERT INTO inv_amenity_plans (tenant_id, property_id, version_no, effective_from, is_enabled) SELECT p.tenant_id, p.id, 1, current_date, false FROM properties p WHERE p.code = 'I1'"
if section down "$M86" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m86-down.err"; then echo "FAIL: the Down of 00086 ran while the movements held data" >&2; exit 1; fi
grep -q "cannot roll back 00086" "${TMPDIR:-/tmp}/m86-down.err" || { echo "FAIL: the Down of 00086 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m86-down.err" >&2; exit 1; }
echo "    down refused while the movements hold data"
# an amenities plan is immutable, so the test clears the table the way the schema tests do: by truncating after switching the trigger off
psql_run -c "ALTER TABLE inv_amenity_plans DISABLE TRIGGER inv_amenity_plans_append_only" -c "DELETE FROM inv_amenity_plans" -c "ALTER TABLE inv_amenity_plans ENABLE TRIGGER inv_amenity_plans_append_only"
section down "$M86" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00086_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M86" | psql_run >/dev/null

echo "==> migration 00087 (recipes and the POS deduction) on the properties that exist"
section up "$M87" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00087_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the Down is refused while the POS deduction holds anything (a category with a class is enough), and changes nothing
psql_run -c "INSERT INTO pos_categories (tenant_id, property_id, code, name, fb_class) SELECT p.tenant_id, p.id, 'M87', 'Migration 87', 'FOOD' FROM properties p WHERE p.code = 'I1'"
if section down "$M87" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m87-down.err"; then echo "FAIL: the Down of 00087 ran while the POS deduction held data" >&2; exit 1; fi
grep -q "cannot roll back 00087" "${TMPDIR:-/tmp}/m87-down.err" || { echo "FAIL: the Down of 00087 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m87-down.err" >&2; exit 1; }
echo "    down refused while the POS deduction holds data"
psql_run -c "DELETE FROM pos_categories WHERE code = 'M87'"
section down "$M87" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00087_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M87" | psql_run >/dev/null

echo "==> migration 00088 (reports and snapshots) on the properties that exist"
section up "$M88" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00088_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the Down is refused while a target is set, and changes nothing
psql_run -c "INSERT INTO inv_cost_targets (tenant_id, property_id, class, target_pct) SELECT p.tenant_id, p.id, 'FOOD', 30 FROM properties p WHERE p.code = 'I1'"
if section down "$M88" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m88-down.err"; then echo "FAIL: the Down of 00088 ran while the reports held data" >&2; exit 1; fi
grep -q "cannot roll back 00088" "${TMPDIR:-/tmp}/m88-down.err" || { echo "FAIL: the Down of 00088 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m88-down.err" >&2; exit 1; }
echo "    down refused while the reports hold data"
psql_run -c "DELETE FROM inv_cost_targets"
section down "$M88" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00088_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M88" | psql_run >/dev/null

echo "==> migration 00092 (the stock and the reports of the banquet) comes back on the inventory it stands on"
section up "$M92" | psql_run >/dev/null

echo "==> migration 00093 (fixed assets) on properties with 1590 unused, posted to, taken codes and no chart"
psql_run < "$ROOT/db/tests/migration_00093_pre.sql"
section up "$M93" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00093_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the data step of the Up can run again: a property that has the accounts is left as it is
accounts_before=$(psql_run -tA -c "SELECT count(*) FROM gl_accounts")
section up "$M93" | awk '/^DO \$\$/,/^\$\$;/' | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    again: /p'
accounts_after=$(psql_run -tA -c "SELECT count(*) FROM gl_accounts")
if [ "$accounts_before" != "$accounts_after" ]; then echo "FAIL: running the data step of 00093 again added accounts ($accounts_before -> $accounts_after)" >&2; exit 1; fi
# the Down is refused while the register holds anything (an opening import is enough), and changes nothing
psql_run -c "INSERT INTO fa_opening_imports (tenant_id, property_id, number, as_of, mode, asset_count, total_cost, total_accum) SELECT tenant_id, id, 'FAI-000001', DATE '2026-09-30', 'REGISTER_ONLY', 1, 100, 0 FROM properties WHERE code = 'FA1'"
if section down "$M93" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m93-down.err"; then echo "FAIL: the Down of 00093 ran while the register held data" >&2; exit 1; fi
grep -q "cannot roll back 00093" "${TMPDIR:-/tmp}/m93-down.err" || { echo "FAIL: the Down of 00093 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m93-down.err" >&2; exit 1; }
echo "    down refused while the register holds data"
psql_run -c "DELETE FROM fa_opening_imports"
section down "$M93" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00093_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M93" | psql_run >/dev/null

echo "==> migration 00094 (acquisition and depreciation) on bills posted before it: the line numbers of their journals"
psql_run < "$ROOT/db/tests/migration_00094_pre.sql"
section up "$M94" | psql_run 2>&1 | sed -E -n 's/^(psql:[^ ]* )?NOTICE:  /    /p'
psql_run < "$ROOT/db/tests/migration_00094_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
# the Down is refused while the register holds a dismissal, and changes nothing
psql_run -c "INSERT INTO fa_source_dismissals (tenant_id, property_id, journal_line_id, reason) SELECT l.tenant_id, l.property_id, l.id, 'test' FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.journal_number = 'JV-94A' AND l.line_no = 1"
if section down "$M94" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m94-down.err"; then echo "FAIL: the Down of 00094 ran while the register held a dismissal" >&2; exit 1; fi
grep -q "cannot roll back 00094" "${TMPDIR:-/tmp}/m94-down.err" || { echo "FAIL: the Down of 00094 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m94-down.err" >&2; exit 1; }
echo "    down refused while the register holds data"
psql_run -c "DELETE FROM fa_source_dismissals"
section down "$M94" | psql_run
psql_run < "$ROOT/db/tests/migration_00094_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M94" | psql_run >/dev/null
# the bills of the test are removed (the journals are append-only, so the triggers are switched off for this one clean-up): the Down of an earlier migration would refuse their journal type
psql_run -c "SET session_replication_role = replica; DELETE FROM supplier_bill_lines; DELETE FROM supplier_bills; DELETE FROM gl_journal_lines WHERE journal_id IN (SELECT id FROM gl_journals WHERE journal_number IN ('JV-94A', 'JV-94B', 'JV-94M')); DELETE FROM gl_journals WHERE journal_number IN ('JV-94A', 'JV-94B', 'JV-94M'); DELETE FROM suppliers WHERE code = 'SUP94'"

echo "==> migration 00095 (changes, moves, disposals): the sequence and the account of the gain or loss"
section up "$M95" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00095_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section down "$M95" | psql_run
psql_run < "$ROOT/db/tests/migration_00095_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M95" | psql_run >/dev/null

echo "==> migration 00096 (stock-take, Maintenance): the sequence and the asset of a request"
section up "$M96" | psql_run >/dev/null
psql_run < "$ROOT/db/tests/migration_00096_post.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section down "$M96" | psql_run
psql_run < "$ROOT/db/tests/migration_00096_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M96" | psql_run >/dev/null

echo "==> migration 00098 (night audit packs): the Down is refused while a pack exists"
M98="$(ls "$ROOT"/migrations/00098_*.sql)"
psql_run -c "INSERT INTO nap_packs (tenant_id, property_id, business_date, format_version, status, built_at, build_ms) SELECT tenant_id, property_id, business_date, 1, 'COMPLETE', now(), 5 FROM business_days WHERE status = 'CLOSED' ORDER BY id LIMIT 1"
if section down "$M98" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m98-down.err"; then echo "FAIL: the Down of 00098 ran while a pack existed" >&2; exit 1; fi
grep -q "cannot roll back 00098" "${TMPDIR:-/tmp}/m98-down.err" || { echo "FAIL: the Down of 00098 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m98-down.err" >&2; exit 1; }
echo "    down refused while a pack exists"
# a pack is never deleted, so the test clears the table the way the schema tests do: with the trigger switched off for this one clean-up
psql_run -c "ALTER TABLE nap_packs DISABLE TRIGGER nap_packs_no_delete" -c "DELETE FROM nap_packs" -c "ALTER TABLE nap_packs ENABLE TRIGGER nap_packs_no_delete"
# 00099 (the recipients and the e-mail of the pack) has a foreign key to the packs of 00098: it goes first and comes back after it
M99="$(ls "$ROOT"/migrations/00099_*.sql)"
section down "$M99" | psql_run
section down "$M98" | psql_run
psql_run < "$ROOT/db/tests/migration_00098_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M98" | psql_run >/dev/null
section up "$M99" | psql_run >/dev/null

echo "==> migration 00099 (recipients and e-mail of the night audit pack): the Down is refused while a recipient or a pack e-mail exists"
psql_run -c "INSERT INTO nap_recipients (tenant_id, property_id, email, sections) SELECT tenant_id, id, 'gm@example.test', ARRAY['SUMMARY'] FROM properties ORDER BY id LIMIT 1"
if section down "$M99" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m99-down.err"; then echo "FAIL: the Down of 00099 ran while a recipient existed" >&2; exit 1; fi
grep -q "cannot roll back 00099" "${TMPDIR:-/tmp}/m99-down.err" || { echo "FAIL: the Down of 00099 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m99-down.err" >&2; exit 1; }
echo "    down refused while a recipient exists"
psql_run -c "DELETE FROM nap_recipients"
psql_run -c "INSERT INTO nap_packs (tenant_id, property_id, business_date, format_version, status, built_at, build_ms) SELECT tenant_id, property_id, business_date, 1, 'COMPLETE', now(), 5 FROM business_days WHERE status = 'CLOSED' ORDER BY id LIMIT 1"   -c "INSERT INTO email_outbox (tenant_id, property_id, kind, to_address, language, nap_pack_id, nap_sections, nap_part, nap_parts) SELECT tenant_id, property_id, 'NIGHT_AUDIT_PACK', 'gm@example.test', 'en', id, ARRAY['SUMMARY'], 1, 1 FROM nap_packs"
if section down "$M99" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m99-down.err"; then echo "FAIL: the Down of 00099 ran while a pack e-mail existed" >&2; exit 1; fi
grep -q "cannot roll back 00099" "${TMPDIR:-/tmp}/m99-down.err" || { echo "FAIL: the Down of 00099 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m99-down.err" >&2; exit 1; }
echo "    down refused while a pack e-mail exists"
psql_run -c "DELETE FROM email_outbox WHERE kind = 'NIGHT_AUDIT_PACK'" -c "ALTER TABLE nap_packs DISABLE TRIGGER nap_packs_no_delete" -c "DELETE FROM nap_packs" -c "ALTER TABLE nap_packs ENABLE TRIGGER nap_packs_no_delete"
section down "$M99" | psql_run
psql_run < "$ROOT/db/tests/migration_00099_down.sql" 2>&1 | sed -E -n -e 's/^(psql:[^ ]* )?NOTICE:  /    /p' -e '/ERROR/p'
section up "$M99" | psql_run >/dev/null

echo "==> migration 00102 (allocating a receipt later): the back-fill of the date, and the Down is refused while a release or a second allocation exists"
M102="$(ls "$ROOT"/migrations/00102_*.sql)"
ALLOC_COLS="tenant_id, property_id, receipt_id, invoice_id, company_id, amount"
ALLOC_ROW="SELECT r.tenant_id, r.property_id, r.id, i.id, r.company_id, 10 FROM city_ledger_receipts r JOIN city_ledger_invoices i ON i.property_id = r.property_id AND i.company_id = r.company_id AND i.status = 'ISSUED' ORDER BY r.id, i.id LIMIT 1"
section down "$M102" | psql_run
psql_run -c "INSERT INTO city_ledger_receipt_allocations ($ALLOC_COLS) $ALLOC_ROW"
section up "$M102" | psql_run >/dev/null
bad=$(psql_run -tA -c "SELECT count(*) FROM city_ledger_receipt_allocations a JOIN city_ledger_receipts r ON r.id = a.receipt_id WHERE a.allocated_on IS DISTINCT FROM r.business_date OR a.created_by IS DISTINCT FROM r.created_by")
[ "$bad" = "0" ] || { echo "FAIL: 00102 did not date $bad allocation(s) by their receipt" >&2; exit 1; }
echo "    an allocation made before 00102 is dated by its receipt"
# the day of the fixture's receipt is closed by now: the business-day guards are not what this checks
psql_run -c "ALTER TABLE city_ledger_receipt_allocations DISABLE TRIGGER city_ledger_receipt_allocations_business_day_open" -c "ALTER TABLE city_ledger_receipt_allocations DISABLE TRIGGER city_ledger_receipt_allocations_released_business_day_open"
psql_run -c "INSERT INTO city_ledger_receipt_allocations ($ALLOC_COLS, allocated_on) SELECT a.tenant_id, a.property_id, a.receipt_id, a.invoice_id, a.company_id, 1, a.allocated_on FROM city_ledger_receipt_allocations a ORDER BY a.id LIMIT 1"
if section down "$M102" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m102-down.err"; then echo "FAIL: the Down of 00102 ran while a receipt paid an invoice twice" >&2; exit 1; fi
grep -q "00102 cannot be rolled back" "${TMPDIR:-/tmp}/m102-down.err" || { echo "FAIL: the Down of 00102 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m102-down.err" >&2; exit 1; }
echo "    down refused while a receipt pays an invoice in two allocations"
psql_run -c "ALTER TABLE city_ledger_receipt_allocations DISABLE TRIGGER city_ledger_receipt_allocations_guard" -c "DELETE FROM city_ledger_receipt_allocations WHERE amount = 1" -c "ALTER TABLE city_ledger_receipt_allocations ENABLE TRIGGER city_ledger_receipt_allocations_guard"
psql_run -c "UPDATE city_ledger_receipt_allocations SET released_at = now(), released_on = allocated_on, released_by = created_by, release_reason = 'wrong', release_approved_by = created_by WHERE created_by IS NOT NULL"          -c "UPDATE city_ledger_receipt_allocations SET released_at = now(), released_on = allocated_on, released_by = (SELECT min(id) FROM users), release_reason = 'wrong', release_approved_by = (SELECT min(id) FROM users) WHERE released_at IS NULL"
if section down "$M102" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m102-down.err"; then echo "FAIL: the Down of 00102 ran while an allocation was released" >&2; exit 1; fi
grep -q "00102 cannot be rolled back" "${TMPDIR:-/tmp}/m102-down.err" || { echo "FAIL: the Down of 00102 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m102-down.err" >&2; exit 1; }
echo "    down refused while an allocation is released"
psql_run -c "ALTER TABLE city_ledger_receipt_allocations DISABLE TRIGGER city_ledger_receipt_allocations_guard" -c "DELETE FROM city_ledger_receipt_allocations" -c "ALTER TABLE city_ledger_receipt_allocations ENABLE TRIGGER city_ledger_receipt_allocations_guard"
psql_run -c "ALTER TABLE city_ledger_receipt_allocations ENABLE TRIGGER city_ledger_receipt_allocations_business_day_open" -c "ALTER TABLE city_ledger_receipt_allocations ENABLE TRIGGER city_ledger_receipt_allocations_released_business_day_open"

echo "==> migration 00103 (a closed folio is balanced): the check of the folios closed so far, and the Down"
M103="$(ls "$ROOT"/migrations/00103_*.sql)"
section down "$M103" | psql_run
# before 00103 nothing stops a folio closing off zero: the migration finds it, names it, and stops
OFF=$(psql_run -tA -c "SELECT f.id FROM folios f JOIN folio_items i ON i.property_id = f.property_id AND i.folio_id = f.id WHERE f.status = 'OPEN' GROUP BY f.id HAVING sum(i.debit - i.credit) <> 0 ORDER BY f.id LIMIT 1")
[ -n "$OFF" ] || { echo "FAIL: the fixture has no open folio with a balance to close" >&2; exit 1; }
psql_run -c "UPDATE folios SET status = 'CLOSED', closed_at = now() WHERE id = $OFF" >/dev/null
if section up "$M103" | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m103-up.err"; then echo "FAIL: 00103 went up over a closed folio off zero" >&2; exit 1; fi
grep -q "00103: closed folios that do not balance" "${TMPDIR:-/tmp}/m103-up.err" || { echo "FAIL: 00103 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m103-up.err" >&2; exit 1; }
echo "    up refused while a closed folio is off zero, and it names the folio"
psql_run -c "UPDATE folios SET status = 'OPEN', closed_at = NULL, closed_on = NULL WHERE id = $OFF" >/dev/null
section up "$M103" | psql_run >/dev/null
[ "$(psql_run -tA -c "SELECT count(*) FROM pg_trigger WHERE tgname = 'folios_closed_balanced' AND NOT tgisinternal")" = "2" ] || { echo "FAIL: 00103 did not create its two triggers" >&2; exit 1; }
if psql_run -c "UPDATE folios SET status = 'CLOSED', closed_at = now() WHERE id = $OFF" >/dev/null 2>&1; then echo "FAIL: a folio off zero closed after 00103" >&2; exit 1; fi
echo "    up with the folios balanced; a folio off zero does not close any more"

echo "==> migration 00104 (the reversal of a claim, and who voided a settlement): the Up stops on a void without its author or a reversal of another credit note line, and the checks after it"
M104="$(ls "$ROOT"/migrations/00104_*.sql)"
section down "$M104" | psql_run
SID=$(psql_run -tA -c "SELECT max(id) FROM card_settlements WHERE property_id = (SELECT id FROM properties WHERE code = 'BALI')")
[ -n "$SID" ] || { echo "FAIL: the fixture has no card settlement" >&2; exit 1; }
VOID_NO_AUTHOR="UPDATE card_settlements SET status = 'VOIDED', voided_at = now(), void_reason = 'wrong', void_journal_id = journal_id WHERE id = $SID;"
# in one transaction that never commits: a voided settlement cannot be put back, and the Down of 00101 refuses to run over one
if { echo "BEGIN;"; echo "$VOID_NO_AUTHOR"; section up "$M104"; } | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m104-up.err"; then echo "FAIL: 00104 went up over a voided settlement that does not say who voided it" >&2; exit 1; fi
grep -q "migration 00104 stopped: 1 voided card settlement(s) do not say who voided them" "${TMPDIR:-/tmp}/m104-up.err" || { echo "FAIL: 00104 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m104-up.err" >&2; exit 1; }
echo "    up refused while a voided settlement does not say who voided it, with what to do"
section up "$M104" | psql_run >/dev/null
if { echo "BEGIN;"; echo "$VOID_NO_AUTHOR"; echo "ROLLBACK;"; } | psql_run >/dev/null 2>&1; then echo "FAIL: a settlement was voided without its author after 00104" >&2; exit 1; fi
echo "    up; a void without its author is refused after it"
# a live reversal that names another credit note line than the claim it reverses (KD-31): the Down of 00104 lets it in, the Up stops on it
section down "$M104" | psql_run
CLAIM_TO="tax_return_input_claims (tenant_id, property_id, return_id, credit_id, credit_line_no, amount, reverses_claim_id) SELECT p.tenant_id, p.id, (SELECT id FROM tax_returns WHERE property_id = p.id AND return_number = 'TXR9001')"
CREDIT_OF="(SELECT id FROM supplier_credit_notes WHERE property_id = p.id AND credit_number"
WRONG_REVERSAL="INSERT INTO $CLAIM_TO, $CREDIT_OF = 'CR9101'), 1, -5, NULL FROM properties p WHERE p.code = 'BALI';
INSERT INTO $CLAIM_TO, $CREDIT_OF = 'CR9102'), 1, 5, (SELECT max(id) FROM tax_return_input_claims) FROM properties p WHERE p.code = 'BALI';"
if { echo "BEGIN;"; echo "$WRONG_REVERSAL"; section up "$M104"; } | psql_run >/dev/null 2>"${TMPDIR:-/tmp}/m104-up.err"; then echo "FAIL: 00104 went up over a reversal of another credit note line" >&2; exit 1; fi
grep -Eq "migration 00104 stopped: a reversal of an input VAT claim names another credit note line than the claim it reverses \(claim [0-9]+ on return TXR9001\)" "${TMPDIR:-/tmp}/m104-up.err" || { echo "FAIL: 00104 was refused for another reason:" >&2; cat "${TMPDIR:-/tmp}/m104-up.err" >&2; exit 1; }
echo "    up refused while a reversal names another credit note line than its claim, with the claim and the return"
section up "$M104" | psql_run >/dev/null
if { echo "BEGIN;"; echo "$WRONG_REVERSAL"; echo "ROLLBACK;"; } | psql_run >/dev/null 2>&1; then echo "FAIL: a reversal of another credit note line went in after 00104" >&2; exit 1; fi
echo "    up; a reversal of another credit note line is refused after it"

echo "==> migrate down"
for f in $(ls "$ROOT"/migrations/*.sql | sort -r); do
  echo "    down $(basename "$f")"
  section down "$f" | psql_run
done
left=$(psql_run -tA -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
funcs=$(psql_run -tA -c "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                         WHERE n.nspname = 'public' AND p.prokind = 'f'
                           AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')")
if [ "$left" != "0" ] || [ "$funcs" != "0" ]; then
  echo "FAIL: down migrations left $left tables and $funcs functions" >&2
  exit 1
fi
echo "    schema empty after down"

echo "==> migrate up again"
apply_up

echo "==> OK: migrations up/down/up and schema tests passed on $TARGET_DESC"
