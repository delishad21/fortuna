#!/usr/bin/env bash
# The UI dev stack for this worktree (docs/UI_DEV.md): a hot-reload copy of
# the app with its own database, reachable over Tailscale.
#
#   scripts/ui-dev.sh up              build and start it, seed on first start
#   scripts/ui-dev.sh down            stop it (data is kept)
#   scripts/ui-dev.sh reset           wipe its database and start again seeded
#   scripts/ui-dev.sh seed            add the demo data again (idempotent)
#   scripts/ui-dev.sh restore <file>  load a pg_dump -Fc snapshot, then seed staging and review on top
#   scripts/ui-dev.sh password        set the dev sign-in password (hidden prompt)
#   scripts/ui-dev.sh status          containers, URLs and the sign-in
#   scripts/ui-dev.sh logs [service]  follow the logs
#   scripts/ui-dev.sh expo            start Expo for the phone app against this stack
#
# Dev-only secrets live in .ui-dev/stack.conf (git-ignored), made on first
# run. Nothing here reads or copies prod secrets.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ENV_FILE="$ROOT/.ui-dev/stack.conf"
PROJECT="${UI_DEV_PROJECT:-fortuna-ui}"
DEV_USER="${UI_DEV_USER:-johan}"

# devbot's task preview runs this stack itself and calls `seed` with
# COMPOSE_PROJECT_NAME (prev-<task>) and COMPOSE_FILE (its copy of the compose
# file) set. Then dc() follows those, and nothing reads or writes stack.conf.
PREVIEW=""
case "${COMPOSE_PROJECT_NAME:-}" in prev-*) [ -n "${COMPOSE_FILE:-}" ] && PREVIEW=1 ;; esac

die() { echo "ui-dev: $*" >&2; exit 1; }
rand() { openssl rand -hex "${1:-24}"; }

ensure_env() {
  command -v docker >/dev/null || die "docker isn't installed"
  if [ -n "$PREVIEW" ]; then
    UI_DEV_PASSWORD="${UI_DEV_PASSWORD:-fortuna-preview}"
    UI_DEV_ORIGIN="${PREVIEW_URL:-}"
    return
  fi
  command -v openssl >/dev/null || die "openssl isn't installed"
  mkdir -p "$ROOT/.ui-dev"
  if [ ! -f "$ENV_FILE" ]; then
    local ip
    ip="$(ip -4 -o addr show tailscale0 2>/dev/null | awk '{print $4}' | cut -d/ -f1 || true)"
    ip="${ip:-100.118.118.42}"
    umask 077
    cat >"$ENV_FILE" <<EOF
# UI dev stack only (scripts/ui-dev.sh). Generated $(date -I); dev values, never prod.
UI_DEV_BIND=$ip
UI_DEV_PORT=5300
UI_DEV_DB_PORT=5310
UI_DEV_EXPO_PORT=5301
UI_DEV_ORIGIN=http://$ip:5300
UI_DEV_USER=$DEV_USER
UI_DEV_PASSWORD=$(rand 9)
UI_DEV_DB_PASSWORD=$(rand)
NEXTAUTH_SECRET=$(rand 32)
INTERNAL_SERVICE_TOKEN=$(rand 32)
COMMIT_TOKEN_SECRET=$(rand 32)
CHAT_ENCRYPTION_KEY_V1=$(openssl rand -base64 32)
EOF
    echo "ui-dev: made $ENV_FILE with fresh dev-only secrets"
  fi
  # shellcheck disable=SC1090
  set -a; . "$ENV_FILE"; set +a
  DEV_USER="${UI_DEV_USER:-$DEV_USER}"
}

dc() {
  if [ -n "$PREVIEW" ]; then docker compose "$@"
  else docker compose -p "$PROJECT" -f "$ROOT/docker-compose.ui-dev.yml" --env-file "$ENV_FILE" "$@"; fi
}

wait_healthy() {
  local svc="$1" tries=0 id state
  while :; do
    id="$(dc ps -q "$svc" 2>/dev/null || true)"
    state="$( [ -n "$id" ] && docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null || echo starting)"
    [ "$state" = healthy ] && return 0
    tries=$((tries + 1))
    [ "$tries" -gt 120 ] && die "$svc didn't become healthy (see: scripts/ui-dev.sh logs $svc)"
    sleep 3
  done
}

# bcryptjs lives in the frontend; the hash goes to the seed through the environment.
password_hash() {
  dc exec -T -e PW="$1" frontend node -e 'console.log(require("bcryptjs").hashSync(process.env.PW, 12))'
}

run_seed() {
  echo "ui-dev: seeding (user $DEV_USER)…"
  local hash
  hash="$(password_hash "$UI_DEV_PASSWORD")"
  dc exec -T -e UI_DEV_PASSWORD_HASH="$hash" data-service \
    npx tsx prisma/seed-ui-dev.ts --user "$DEV_USER" "$@"
}

psql_db() { dc exec -T postgres psql -v ON_ERROR_STOP=1 -U financeuser -d "${1:-personal_finance}" -q; }

print_status() {
  echo
  dc ps --format 'table {{.Service}}\t{{.Status}}'
  echo
  if [ -n "$PREVIEW" ]; then
    echo "Preview:    ${UI_DEV_ORIGIN:-(devbot shows its address)}"
    echo "Sign in:    username $DEV_USER, password $UI_DEV_PASSWORD (preview only)"
    return
  fi
  echo "Web app:    $UI_DEV_ORIGIN   (also http://127.0.0.1:$UI_DEV_PORT on the Zenbook)"
  echo "Database:   postgresql://financeuser:<UI_DEV_DB_PASSWORD>@127.0.0.1:$UI_DEV_DB_PORT/personal_finance (Zenbook only)"
  echo "Sign in:    username $DEV_USER, password $UI_DEV_PASSWORD (dev only; change it with: scripts/ui-dev.sh password)"
}

cmd="${1:-status}"
shift || true
if [ -n "$PREVIEW" ]; then
  case "$cmd" in
    seed|status|logs) ;;
    *) die "this is a devbot preview ($COMPOSE_PROJECT_NAME): only seed, status and logs work here" ;;
  esac
fi
case "$cmd" in
  up)
    ensure_env
    dc up -d --build
    wait_healthy data-service
    wait_healthy frontend
    if ! dc exec -T postgres psql -U financeuser -d personal_finance -tAc \
      "select 1 from users where username = '$DEV_USER'" | grep -q 1; then
      run_seed
    fi
    print_status
    ;;
  down)
    ensure_env
    dc down
    ;;
  reset)
    ensure_env
    dc down -v
    "$0" up
    ;;
  seed)
    ensure_env
    wait_healthy data-service
    wait_healthy frontend
    run_seed "$@"
    ;;
  restore)
    ensure_env
    file="${1:-}"
    [ -n "$file" ] && [ -f "$file" ] || die "usage: scripts/ui-dev.sh restore <pg_dump -Fc file>"
    head -c 5 "$file" | grep -q PGDMP || die "$file isn't a pg_dump custom-format file (pg_dump -Fc)"
    dc up -d postgres
    wait_healthy postgres
    echo "ui-dev: stopping the app while the database is replaced…"
    dc stop frontend data-service edge >/dev/null 2>&1 || true
    psql_db postgres <<'SQL'
select pg_terminate_backend(pid) from pg_stat_activity where datname = 'personal_finance' and pid <> pg_backend_pid();
drop database if exists personal_finance;
create database personal_finance owner financeuser;
SQL
    echo "ui-dev: restoring $(basename "$file") into the dev database (never prod)…"
    # --no-owner/--no-acl: the snapshot's roles don't exist here. Errors from
    # objects the dev role can't make (extensions, comments) are reported but
    # don't stop the restore.
    dc exec -T postgres pg_restore --no-owner --no-acl -U financeuser -d personal_finance <"$file" || \
      echo "ui-dev: pg_restore reported errors above (usually harmless ownership/extension notices)"
    echo "ui-dev: running migrations…"
    dc up -d
    wait_healthy data-service
    wait_healthy frontend
    run_seed --after-restore
    # The snapshot's users.password is NULL; without the dev one nobody can sign in.
    [ "$(dc exec -T postgres psql -U financeuser -d personal_finance -tAc \
      "select count(*) from users where username = '$DEV_USER' and password like '\$2%'")" = 1 ] || \
      die "the restored user $DEV_USER has no dev password (run: scripts/ui-dev.sh password)"
    echo "ui-dev: mail, chat and SimplyGo connections aren't in the snapshot; connect them again in this dev app if you need them"
    print_status
    ;;
  password)
    ensure_env
    read -rsp "New dev password for $DEV_USER: " pw; echo
    [ "${#pw}" -ge 8 ] || die "use at least 8 characters"
    tmp="$(mktemp)"; grep -v '^UI_DEV_PASSWORD=' "$ENV_FILE" >"$tmp"
    echo "UI_DEV_PASSWORD=$pw" >>"$tmp"; mv "$tmp" "$ENV_FILE"; chmod 600 "$ENV_FILE"
    UI_DEV_PASSWORD="$pw"
    dc exec -T -e UI_DEV_PASSWORD_HASH="$(password_hash "$pw")" data-service \
      npx tsx prisma/seed-ui-dev.ts --user "$DEV_USER" --password-only
    echo "ui-dev: password updated"
    ;;
  status)
    ensure_env
    print_status
    ;;
  logs)
    ensure_env
    dc logs -f --tail 100 "$@"
    ;;
  expo)
    ensure_env
    cd "$ROOT/mobile"
    [ -d node_modules ] || npm install
    EXPO_PUBLIC_API_URL="$UI_DEV_ORIGIN" REACT_NATIVE_PACKAGER_HOSTNAME="$UI_DEV_BIND" \
      exec npx expo start --go --port "${UI_DEV_EXPO_PORT:-5301}" "$@"
    ;;
  *)
    sed -n '2,15p' "$0"
    exit 1
    ;;
esac
