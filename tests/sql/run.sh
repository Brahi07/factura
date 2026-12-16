#!/usr/bin/env bash
# Lance un PostgreSQL temporaire, applique le stub Supabase + la migration, puis les tests de sécurité.
# Usage : tests/sql/run.sh        (nécessite les binaires PostgreSQL ; exécute sous l'utilisateur "postgres")
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
WORK="$(mktemp -d /tmp/factura-pg.XXXXXX)"
PORT=54329

chown postgres "$WORK" 2>/dev/null || true
cleanup() { su postgres -c "$PGBIN/pg_ctl -D $WORK/data stop -m immediate" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

# Fichiers lisibles par l'utilisateur postgres
cp "$HERE/supabase_stub.sql" "$HERE/security_tests.sql" "$ROOT/supabase/migrations/0001_init.sql" "$ROOT/supabase/migrations/0002_signup_full_name.sql" "$ROOT/supabase/migrations/0003_user_products.sql" "$ROOT/supabase/migrations/0004_admin_theme.sql" "$WORK/"
chmod -R a+rX "$WORK"

su postgres -c "$PGBIN/initdb -D $WORK/data -A trust -U postgres" >/dev/null
su postgres -c "$PGBIN/pg_ctl -D $WORK/data -o '-p $PORT -k $WORK' -l $WORK/log -w start" >/dev/null

PSQL="su postgres -c"
run() { su postgres -c "$PGBIN/psql -h $WORK -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -o /dev/null $*"; }

run "-c 'create database factura'"
run "-d factura -f $WORK/supabase_stub.sql"
echo "→ Application de la migration…"
run "-d factura -f $WORK/0001_init.sql"
run "-d factura -f $WORK/0002_signup_full_name.sql"
run "-d factura -f $WORK/0003_user_products.sql"
run "-d factura -f $WORK/0004_admin_theme.sql"
echo "→ Migrations rejouées (idempotence)…"
run "-d factura -f $WORK/0001_init.sql"
run "-d factura -f $WORK/0002_signup_full_name.sql"
run "-d factura -f $WORK/0003_user_products.sql"
run "-d factura -f $WORK/0004_admin_theme.sql"
echo "→ Tests de sécurité…"
run "-d factura -f $WORK/security_tests.sql"
