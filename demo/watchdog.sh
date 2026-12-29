#!/usr/bin/env bash
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${DEMO_PORT:-8787}"
LOG_DIR="$ROOT_DIR/logs"
RUNTIME_DIR="$ROOT_DIR/runtime"
SERVER_LOG="$LOG_DIR/server.log"
TUNNEL_LOG="$LOG_DIR/tunnel.log"
mkdir -p "$LOG_DIR" "$RUNTIME_DIR"

rotate() {
  local file="$1"
  if [[ -f "$file" && $(wc -c < "$file") -gt 5242880 ]]; then
    mv "$file" "$file.$(date +%Y%m%d-%H%M%S)"
  fi
}
restart_for_log_rotation() {
  local session="$1" pid_file="$2" log_file="$3"
  [[ -f "$log_file" ]] || return 0
  [[ $(wc -c < "$log_file") -gt 5242880 ]] || return 0
  if command -v tmux >/dev/null 2>&1 && tmux has-session -t "$session" 2>/dev/null; then
    tmux kill-session -t "$session"
  elif [[ -f "$pid_file" ]] && kill -0 "$(cat "$pid_file")" 2>/dev/null; then
    kill "$(cat "$pid_file")" || true
  fi
  rotate "$log_file"
}
start_server_if_needed() {
  if curl -fsS --max-time 5 "http://127.0.0.1:$PORT/health/live" >/dev/null 2>&1; then return 0; fi
  rotate "$SERVER_LOG"
  if command -v tmux >/dev/null 2>&1; then
    if ! tmux has-session -t exam-review-demo 2>/dev/null; then
      tmux new-session -d -s exam-review-demo "env DEMO_PORT='$PORT' python3 '$ROOT_DIR/serve.py' >> '$SERVER_LOG' 2>&1"
    fi
  elif [[ ! -f "$RUNTIME_DIR/server.pid" ]] || ! kill -0 "$(cat "$RUNTIME_DIR/server.pid")" 2>/dev/null; then
    nohup env DEMO_PORT="$PORT" python3 "$ROOT_DIR/serve.py" >> "$SERVER_LOG" 2>&1 &
    echo $! > "$RUNTIME_DIR/server.pid"
  fi
}
start_tunnel_if_needed() {
  command -v cloudflared >/dev/null 2>&1 || return 0
  if pgrep -f "cloudflared tunnel.*127.0.0.1:$PORT" >/dev/null 2>&1; then return 0; fi
  rotate "$TUNNEL_LOG"
  if command -v tmux >/dev/null 2>&1; then
    if ! tmux has-session -t exam-review-demo-tunnel 2>/dev/null; then
      tmux new-session -d -s exam-review-demo-tunnel "cloudflared tunnel --no-autoupdate --url http://127.0.0.1:$PORT >> '$TUNNEL_LOG' 2>&1"
    fi
  else
    nohup cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$PORT" >> "$TUNNEL_LOG" 2>&1 &
    echo $! > "$RUNTIME_DIR/tunnel.pid"
  fi
}
trap 'exit 0' INT TERM
while true; do
  # Stop a process before moving its active log descriptor, then the regular
  # health checks below start it again and open a fresh file.
  restart_for_log_rotation exam-review-demo "$RUNTIME_DIR/server.pid" "$SERVER_LOG"
  restart_for_log_rotation exam-review-demo-tunnel "$RUNTIME_DIR/tunnel.pid" "$TUNNEL_LOG"
  start_server_if_needed
  start_tunnel_if_needed
  sleep 30
done
