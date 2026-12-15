#!/usr/bin/env bash
# Stop what start.sh started (each was started with setsid, so its PID is the
# process-group id). Leaves the ${PG_CONTAINER:-fortuna-shots-pg} container running.
RUN_DIR="${RUN_DIR:-$(cd "$(dirname "$0")" && pwd)/run}"
for name in expo frontend data-service; do
  f="$RUN_DIR/$name.pid"
  [ -f "$f" ] || continue
  pid="$(cat "$f")"
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid"
    for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$pid" 2>/dev/null && kill -KILL -- "-$pid" 2>/dev/null
  fi
  rm -f "$f"
  echo "stopped $name ($pid)"
done

# next dev may rewrite tsconfig.json again while running: put it back.
if [ -f "$RUN_DIR/checkout" ] && [ -f "$RUN_DIR/tsconfig.json.orig" ]; then
  CHECKOUT="$(cat "$RUN_DIR/checkout")"
  cp "$RUN_DIR/tsconfig.json.orig" "$CHECKOUT/frontend/tsconfig.json"
  [ "$(cat "$RUN_DIR/had-claude-md" 2>/dev/null)" = 1 ] || rm -f "$CHECKOUT/frontend/CLAUDE.md"
  echo "restored $CHECKOUT/frontend/tsconfig.json"
fi
