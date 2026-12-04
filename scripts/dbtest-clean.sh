#!/usr/bin/env bash
# Lists the temporary databases that Go tests left behind on the server of PMS_TEST_DATABASE_URL, and drops them only when asked.
#
#   scripts/dbtest-clean.sh          # list them with their sizes; drops nothing
#   scripts/dbtest-clean.sh --yes    # drop the listed databases that nobody is connected to
#
# internal/platform/dbtest creates one database per test binary, named pms_test_<12 hex digits>, and drops it when the binary ends. A run that
# is killed (low memory, Ctrl+C, a timeout) never reaches that point and leaves its database behind.
#
# Only a name that is exactly pms_test_ followed by 12 lowercase hex digits is ever listed or dropped (checked in SQL and again here): pms,
# pms_e2e, pms_test, pms_t6 and any other name are never touched. A database with a connection (a test binary that is still running) is
# listed as in use and never dropped; DROP DATABASE runs without FORCE, so a connection that opens in between makes it fail rather than cut it.
#
# Server: PMS_TEST_DATABASE_URL from the environment, else an uncommented line of the repository's .env (the database in the URL is only used
# to connect; postgres is the usual one). psql is used when it is on PATH; otherwise it runs from the image postgres:16-alpine against the
# same server (Windows without psql; localhost in the URL becomes host.docker.internal).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME_RE='^pms_test_[0-9a-f]{12}$'

yes=0
for arg in "$@"; do
  case "$arg" in
    --yes) yes=1 ;;
    -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "dbtest-clean: unknown argument $arg (only --yes)" >&2; exit 2 ;;
  esac
done

url="${PMS_TEST_DATABASE_URL:-}"
if [[ -z "$url" && -f "$ROOT/.env" ]]; then
  url="$(grep -E '^PMS_TEST_DATABASE_URL=' "$ROOT/.env" | tail -n 1 | cut -d= -f2- || true)"
fi
if [[ -z "$url" ]]; then
  echo "dbtest-clean: set PMS_TEST_DATABASE_URL (the server the Go tests create their databases on)" >&2
  exit 2
fi
shown="$(printf '%s' "$url" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#')" # never print the password

sql() {
  if command -v psql >/dev/null 2>&1; then
    psql -X -q -At -F '|' -v ON_ERROR_STOP=1 -c "$1" "$url"
  else
    local in_docker
    in_docker="$(printf '%s' "$url" | sed -E 's#@(localhost|127\.0\.0\.1)([:/])#@host.docker.internal\2#')"
    MSYS_NO_PATHCONV=1 docker run --rm -i postgres:16-alpine psql -X -q -At -F '|' -v ON_ERROR_STOP=1 -c "$1" "$in_docker"
  fi
}

echo "Server: $shown"
rows="$(sql "SELECT d.datname, pg_database_size(d.datname), pg_size_pretty(pg_database_size(d.datname)), COALESCE(s.numbackends, 0)
             FROM pg_database d LEFT JOIN pg_stat_database s ON s.datname = d.datname
             WHERE d.datname ~ '$NAME_RE' ORDER BY d.datname")"

names=()
total=0
in_use=0
printf '%-22s %10s  %s\n' "DATABASE" "SIZE" "STATE"
while IFS='|' read -r name bytes pretty conns; do
  [[ -z "$name" ]] && continue
  [[ "$name" =~ $NAME_RE ]] || continue # the SQL already filtered: a second look before anything is dropped
  state="left behind"
  if (( conns > 0 )); then
    state="in use ($conns connection(s)): kept"
    in_use=$((in_use + 1))
  else
    names+=("$name")
  fi
  total=$((total + bytes))
  printf '%-22s %10s  %s\n' "$name" "$pretty" "$state"
done <<< "$rows"

count=$(( ${#names[@]} + in_use ))
echo "$count database(s), $(awk -v b="$total" 'BEGIN { printf "%.1f MB", b / 1048576 }') in all; $in_use in use."

if (( yes == 0 )); then
  echo "Nothing was dropped. Run with --yes to drop the ${#names[@]} database(s) above that are not in use."
  exit 0
fi

dropped=0
for name in "${names[@]}"; do
  [[ "$name" =~ $NAME_RE ]] || { echo "dbtest-clean: refusing $name" >&2; exit 1; }
  if sql "DROP DATABASE IF EXISTS \"$name\""; then
    echo "dropped $name"
    dropped=$((dropped + 1))
  else
    echo "dbtest-clean: $name not dropped (somebody connected to it?)" >&2
  fi
done
echo "$dropped database(s) dropped."
