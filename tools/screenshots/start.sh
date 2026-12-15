#!/usr/bin/env bash
# Start data-service, the Next frontend and Expo web from a checkout, against
# the ${PG_CONTAINER:-fortuna-shots-pg} Postgres container. PIDs and logs go to $RUN_DIR.
#   start.sh <checkout-dir>        e.g. /home/delishad21/Projects/.worktrees/fortuna/fortu-640b
# Stop with stop.sh.
set -euo pipefail
CHECKOUT="$(cd "${1:?usage: start.sh <checkout-dir>}" && pwd)"
PG_PORT="${PG_PORT:-55678}"
DS_PORT="${DS_PORT:-4678}"
WEB_PORT="${WEB_PORT:-3678}"
EXPO_PORT="${EXPO_PORT:-8678}"
RUN_DIR="${RUN_DIR:-$(cd "$(dirname "$0")" && pwd)/run}"
DB="postgresql://financeuser:financepass@127.0.0.1:${PG_PORT}/personal_finance?schema=public"
TOKEN=development-only-internal-service-token
mkdir -p "$RUN_DIR/statements" "$RUN_DIR/images"

PG="${PG_CONTAINER:-fortuna-shots-pg}"
docker start "$PG" >/dev/null 2>&1 || docker run -d --name "$PG" -p "127.0.0.1:${PG_PORT}:5432" \
  -e POSTGRES_USER=financeuser -e POSTGRES_PASSWORD=financepass -e POSTGRES_DB=personal_finance postgres:16-alpine >/dev/null
until docker exec "$PG" pg_isready -U financeuser -d personal_finance >/dev/null 2>&1; do sleep 1; done

# Migrations (no-op when already applied).
(cd "$CHECKOUT/services/data-service" && DATABASE_URL="$DB" npx prisma migrate deploy >"$RUN_DIR/migrate.log" 2>&1)

cd "$CHECKOUT/services/data-service"
PORT=$DS_PORT DATABASE_URL="$DB" NODE_ENV=development PARSER_SERVICE_URL=http://127.0.0.1:9 \
  CHAT_ENABLED=false STATEMENT_STORAGE_DIR="$RUN_DIR/statements" IMAGE_STORAGE_DIR="$RUN_DIR/images" \
  COMMIT_TOKEN_SECRET=development-only-commit-token-secret-change-me INTERNAL_SERVICE_TOKEN=$TOKEN \
  MERCHANT_LOGOS=off EMAIL_INGEST=off SIMPLYGO=off \
  setsid nohup node node_modules/.bin/tsx src/index.ts >"$RUN_DIR/data-service.log" 2>&1 &
echo $! >"$RUN_DIR/data-service.pid"

# --webpack: Turbopack refuses a node_modules symlinked from another checkout.
# next dev rewrites tsconfig.json ("jsx") and writes CLAUDE.md on start; both
# are put back once it is up so the checkout stays clean.
cd "$CHECKOUT/frontend"
cp tsconfig.json "$RUN_DIR/tsconfig.json.orig"
HAD_CLAUDE_MD=0; [ -e CLAUDE.md ] && HAD_CLAUDE_MD=1
echo "$CHECKOUT" >"$RUN_DIR/checkout"; echo "$HAD_CLAUDE_MD" >"$RUN_DIR/had-claude-md"
DATABASE_URL="$DB" NEXTAUTH_URL="http://localhost:${WEB_PORT}" \
  NEXTAUTH_SECRET=screenshot-only-secret-at-least-32-characters-long AUTH_TRUST_HOST=true \
  PARSER_SERVICE_URL=http://127.0.0.1:9 DATA_SERVICE_URL="http://127.0.0.1:${DS_PORT}" \
  INTERNAL_SERVICE_TOKEN=$TOKEN NODE_ENV=development \
  setsid nohup node node_modules/.bin/next dev --webpack --hostname 127.0.0.1 --port "$WEB_PORT" \
  >"$RUN_DIR/frontend.log" 2>&1 &
echo $! >"$RUN_DIR/frontend.pid"

cd "$CHECKOUT/mobile"
CI=1 BROWSER=none setsid nohup node node_modules/.bin/expo start --web --port "$EXPO_PORT" \
  >"$RUN_DIR/expo.log" 2>&1 &
echo $! >"$RUN_DIR/expo.pid"

wait_for() { for _ in $(seq 1 180); do curl -sf -o /dev/null -m 5 "$1" && return 0; sleep 1; done; echo "timeout: $1" >&2; return 1; }
wait_for "http://127.0.0.1:${DS_PORT}/health"
wait_for "http://127.0.0.1:${WEB_PORT}/login"
cp "$RUN_DIR/tsconfig.json.orig" "$CHECKOUT/frontend/tsconfig.json"
[ "$HAD_CLAUDE_MD" = 1 ] || rm -f "$CHECKOUT/frontend/CLAUDE.md"
wait_for "http://127.0.0.1:${EXPO_PORT}/"
echo "data-service :$DS_PORT  web :$WEB_PORT  expo :$EXPO_PORT  (logs in $RUN_DIR)"
