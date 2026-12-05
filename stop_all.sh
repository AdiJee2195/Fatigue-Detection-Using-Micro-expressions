#!/usr/bin/env bash
# Stop only processes started by this checkout's start_all.sh.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_DIR="$DIR/logs/pids"
for service in vision xai gateway frontend; do
    pid_file="$PID_DIR/$service.pid"
    [[ -f "$pid_file" ]] || continue
    pid="$(cat "$pid_file")"
    case "$pid" in ''|*[!0-9]*) echo "Invalid PID file: $service" >&2; continue ;; esac
    args="$(ps -p "$pid" -o args= 2>/dev/null || true)"
    case "$args" in
        *"$DIR"*) kill "$pid" 2>/dev/null || true ;;
        '') ;;
        *) echo "Skipping $service: PID $pid belongs to another process." >&2 ;;
    esac
    rm -f "$pid_file"
done
echo "Project services stopped."
