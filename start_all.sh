#!/usr/bin/env bash
# Start the four project services and record only their own process IDs.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

# .env uses shell-compatible KEY=value assignments, as in .env.example.
if [[ -f "$DIR/.env" ]]; then
    set -a
    source "$DIR/.env"
    set +a
fi
PYTHON_BIN="${PYTHON_BIN:-$DIR/.venv/bin/python}"
NODE_BIN="${NODE_BIN:-node}"
JAVA_BIN="${JAVA_HOME:+$JAVA_HOME/bin/}java"
PID_DIR="$DIR/logs/pids"

[[ -x "$PYTHON_BIN" ]] || { echo "Create .venv and install the Python requirements first." >&2; exit 1; }
"$NODE_BIN" --version >/dev/null
"$JAVA_BIN" -version
[[ -f "$DIR/frontend/node_modules/vite/bin/vite.js" ]] || { echo "Run npm ci in frontend first." >&2; exit 1; }
for port in 8000 8100 8080 5173; do
    if command -v lsof >/dev/null && lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
        echo "Port $port is occupied. Stop that service before starting the project." >&2
        exit 1
    fi
done

# A fresh checkout has no gateway JAR; rebuild it before starting any services.
(cd "$DIR/gateway" && ./mvnw -q -DskipTests package)
mkdir -p "$PID_DIR"
trap '"$DIR/stop_all.sh"' ERR INT TERM

start_service() {
    local service="$1"
    shift
    nohup "$@" </dev/null >"$DIR/logs/$service.log" 2>&1 &
    echo "$!" >"$PID_DIR/$service.pid"
}
start_service vision env VISION_MODE="${VISION_MODE:-stub}" "$PYTHON_BIN" -m vision_service.app
(cd "$DIR/xai_narrative" && start_service xai "$PYTHON_BIN" -m fatigue_xai.api)
start_service gateway "$JAVA_BIN" -jar "$DIR/gateway/target/gateway-0.1.0-SNAPSHOT.jar"
start_service frontend "$NODE_BIN" "$DIR/frontend/node_modules/vite/bin/vite.js" --host 127.0.0.1 --port 5173 --strictPort

sleep 3
for service in vision xai gateway frontend; do
    pid="$(cat "$PID_DIR/$service.pid")"
    kill -0 "$pid" 2>/dev/null || { echo "$service failed to start; see logs/$service.log." >&2; exit 1; }
done
trap - ERR INT TERM
printf 'Services started: http://localhost:5173\nLogs: %s/logs/\nStop: ./stop_all.sh\n' "$DIR"
