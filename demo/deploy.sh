#!/usr/bin/env bash
set -Eeuo pipefail

# Altare deployment helper. It intentionally uses no Docker or systemd.
# Optional generation token must be exported in the shell before running this
# script. It is never written to disk.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${DEMO_PORT:-8787}"
HOST="${DEMO_HOST:-127.0.0.1}"
LOG_DIR="$ROOT_DIR/logs"
RUNTIME_DIR="$ROOT_DIR/runtime"
SERVER_LOG="$LOG_DIR/server.log"
TUNNEL_LOG="$LOG_DIR/tunnel.log"
WATCHDOG_LOG="$LOG_DIR/watchdog.log"
SESSION="${DEMO_TMUX_SESSION:-exam-review-demo}"

mkdir -p "$LOG_DIR" "$RUNTIME_DIR"
rotate_log() {
  local file="$1"
  if [[ -f "$file" && $(wc -c < "$file") -gt 5242880 ]]; then
    mv "$file" "$file.$(date +%Y%m%d-%H%M%S)"
  fi
}
rotate_log "$SERVER_LOG"
rotate_log "$TUNNEL_LOG"
rotate_log "$WATCHDOG_LOG"

if ! command -v python3 >/dev/null 2>&1; then
  echo "需要 python3。Altare Debian 13 应自带 Python 3.13。" >&2
  exit 1
fi

export DEMO_PORT="$PORT"
export DEMO_HOST="$HOST"

start_with_tmux() {
  local name="$1"; shift
  if tmux has-session -t "$name" 2>/dev/null; then
    echo "tmux 会话已存在：$name"
    return 0
  fi
  tmux new-session -d -s "$name" "$*"
}

start_server() {
  local command="cd '$ROOT_DIR' && exec python3 serve.py >> '$SERVER_LOG' 2>&1"
  if command -v tmux >/dev/null 2>&1; then
    start_with_tmux "$SESSION" "env DEMO_PORT='$PORT' DEMO_HOST='$HOST' python3 '$ROOT_DIR/serve.py' >> '$SERVER_LOG' 2>&1"
  else
    if [[ -f "$RUNTIME_DIR/server.pid" ]] && kill -0 "$(cat "$RUNTIME_DIR/server.pid")" 2>/dev/null; then
      echo "服务已在运行，PID $(cat "$RUNTIME_DIR/server.pid")"
    else
      nohup bash -c "$command" >/dev/null 2>&1 &
      echo $! > "$RUNTIME_DIR/server.pid"
    fi
  fi
}

start_tunnel() {
  if ! command -v cloudflared >/dev/null 2>&1; then
    echo "未找到 cloudflared。请先安装 cloudflared，再重新运行本脚本。"
    echo "选择的隧道方案是 cloudflared quick tunnel，无需注册，命令为："
    echo "  cloudflared tunnel --url http://127.0.0.1:$PORT"
    return 0
  fi
  if command -v tmux >/dev/null 2>&1; then
    start_with_tmux "$SESSION-tunnel" "cloudflared tunnel --no-autoupdate --url http://127.0.0.1:$PORT >> '$TUNNEL_LOG' 2>&1"
  elif [[ -f "$RUNTIME_DIR/tunnel.pid" ]] && kill -0 "$(cat "$RUNTIME_DIR/tunnel.pid")" 2>/dev/null; then
    echo "隧道已在运行，PID $(cat "$RUNTIME_DIR/tunnel.pid")"
  else
    nohup cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$PORT" >> "$TUNNEL_LOG" 2>&1 &
    echo $! > "$RUNTIME_DIR/tunnel.pid"
  fi
  echo "隧道日志：$TUNNEL_LOG"
  echo "从日志中查找 https://*.trycloudflare.com 地址：grep -Eo 'https://[^ ]+trycloudflare.com' '$TUNNEL_LOG' | tail -1"
}

start_watchdog() {
  if command -v tmux >/dev/null 2>&1; then
    start_with_tmux "$SESSION-watchdog" "bash '$ROOT_DIR/watchdog.sh' >> '$WATCHDOG_LOG' 2>&1"
  elif [[ -f "$RUNTIME_DIR/watchdog.pid" ]] && kill -0 "$(cat "$RUNTIME_DIR/watchdog.pid")" 2>/dev/null; then
    echo "watchdog 已在运行，PID $(cat "$RUNTIME_DIR/watchdog.pid")"
  else
    nohup bash "$ROOT_DIR/watchdog.sh" >> "$WATCHDOG_LOG" 2>&1 &
    echo $! > "$RUNTIME_DIR/watchdog.pid"
  fi
}

start_server
sleep 1
if curl -fsS --max-time 5 "http://127.0.0.1:$PORT/health/live" >/dev/null; then
  echo "服务健康：http://127.0.0.1:$PORT"
else
  echo "服务尚未通过健康检查，请查看 $SERVER_LOG" >&2
  exit 1
fi
start_tunnel
start_watchdog
cat <<EOF
部署进程已启动。
- 服务：Python 标准库 ThreadingHTTPServer，端口 $PORT
- 保活：tmux（无 tmux 时使用 nohup）
- 日志：$LOG_DIR，watchdog 超过 5 MiB 会轮转
- 健康检查：watchdog 每 30 秒检查 /health/live
- 隧道：cloudflared quick tunnel，出站 HTTPS，不需要注册
- 查看会话：tmux ls；查看服务日志：tail -f $SERVER_LOG
EOF
