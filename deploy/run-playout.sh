#!/usr/bin/env bash
# Launcher behind the PlayoutServer desktop icon.
# Starts the playout server if it is not already running, then opens the dashboard.
set -u

APP_DIR="/home/playout/channels-uploade"
PORT="${PORT:-3000}"
URL="http://localhost:${PORT}/"
NODE_BIN="/home/playout/.nvm/versions/node/v26.13.1/bin/node"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*" >> "$APP_DIR/.launcher.log"; }

is_up() { curl -fsS -o /dev/null --max-time 2 "$URL" 2>/dev/null; }

wait_for_up() {
  local tries="$1"
  for _ in $(seq 1 "$tries"); do
    is_up && return 0
    sleep 0.5
  done
  return 1
}

if is_up; then
  log "Server already running on port ${PORT}"
else
  log "Server is down — starting it"
  # Preferred path: the user systemd unit (Restart=always, absolute node path).
  if systemctl --user start playout >/dev/null 2>&1; then
    log "Started systemd unit playout"
  fi
  wait_for_up 60 || {
    # Fallback: run the production bundle directly.
    log "Unit did not answer — launching dist/index.js directly"
    if [ -f "$APP_DIR/dist/index.js" ]; then
      command -v "$NODE_BIN" >/dev/null 2>&1 || NODE_BIN="$(command -v node)"
      ( cd "$APP_DIR" && nohup env NODE_ENV=production PORT="$PORT" "$NODE_BIN" dist/index.js \
          >> "$APP_DIR/.prod.log" 2>&1 & )
      wait_for_up 40 || true
    fi
  }
fi

if is_up; then
  log "Dashboard ready at ${URL}"
  xdg-open "$URL" >/dev/null 2>&1 &
  exit 0
fi

log "Server failed to start — see .prod.log"
notify-send -i dialog-error "PlayoutServer" "The server did not start. Check .prod.log in $APP_DIR." 2>/dev/null
exit 1
