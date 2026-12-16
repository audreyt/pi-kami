#!/bin/sh
set -u

default_managed_by() {
  case "${1:-}" in
    */splash|*/splash/) printf '%s\n' "pi-kami-splash" ;;
    */yasakani|*/yasakani/) printf '%s\n' "pi-kami-yasakani" ;;
    *) printf '%s\n' "pi-kami-ds4" ;;
  esac
}

server_dir=${1:-${PI_KAMI_SERVER_DIR:-${PI_KAMI_SPLASH_DIR:-}}}

if [ -z "$server_dir" ]; then
  echo "kami-watchdog: missing server directory" >&2
  exit 0
fi

managed_by=${PI_KAMI_MANAGED_BY:-$(default_managed_by "$server_dir")}
client_dir=${PI_KAMI_SERVER_CLIENT_DIR:-${PI_KAMI_SPLASH_CLIENT_DIR:-$server_dir/clients}}
state_file=${PI_KAMI_SERVER_STATE_FILE:-${PI_KAMI_SPLASH_STATE_FILE:-$server_dir/server.json}}
log_file=${PI_KAMI_SERVER_LOG_FILE:-${PI_KAMI_SPLASH_LOG_FILE:-$server_dir/server.log}}
server_port=${PI_KAMI_SERVER_PORT:-${PI_KAMI_YASAKANI_PORT:-${PI_KAMI_DS4_PORT:-${PI_KAMI_SPLASH_PORT:-11508}}}}
base_url=${PI_KAMI_SERVER_BASE_URL:-${PI_KAMI_SPLASH_BASE_URL:-http://127.0.0.1:${server_port}/v1}}
lease_ttl_s=${PI_KAMI_LEASE_TTL_S:-45}
poll_s=${PI_KAMI_WATCHDOG_POLL_S:-2}
shutdown_grace_s=${PI_KAMI_SHUTDOWN_GRACE_S:-30}

log() {
  mkdir -p "$server_dir" 2>/dev/null || true
  printf '[%s] kami-watchdog: %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >> "$log_file" 2>/dev/null || true
}

pid_alive() {
  [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null
}

mtime_sec() {
  # GNU stat also accepts -f, but gives filesystem information, not the lease mtime.
  stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || echo 0
}

process_args() {
  ps -p "$1" -o args= 2>/dev/null || true
}

process_start() {
  LC_ALL=C ps -p "$1" -o lstart= 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' || true
}

json_string_field() {
  key=$1
  file=$2
  sed -n "s/.*\"$key\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$file" 2>/dev/null | head -1
}

looks_like_kami_server() {
  process_args "$1" | grep -Eq '(^|[/[:space:]])ds4-server([[:space:]]|$)|(^|[/[:space:]])(yasakani|splash|launcher\.py)([[:space:]]|$).*serve([[:space:]]|$)|(^|[/[:space:]])splash([[:space:]]|$)'
}

looks_like_splash_server() {
  looks_like_kami_server "$1"
}

state_pid() {
  sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$state_file" 2>/dev/null | head -1
}

state_matches_pid() {
  pid=$1
  [ -n "$pid" ] && pid_alive "$pid" || return 1
  rec_start=$(json_string_field processStart "$state_file")
  if [ -n "$rec_start" ]; then
    cur_start=$(process_start "$pid")
    [ "$cur_start" = "$rec_start" ] && return 0
    return 1
  fi
  looks_like_splash_server "$pid"
}

active_lease_count() {
  mkdir -p "$client_dir" 2>/dev/null || true
  count=0
  now=$(date +%s)

  for file in "$client_dir"/*.json; do
    [ -e "$file" ] || continue
    name=${file##*/}
    pid=${name%.json}
    stale=0

    grep -q "\"managedBy\"[[:space:]]*:[[:space:]]*\"$managed_by\"" "$file" 2>/dev/null || stale=1
    grep -Eq '"uses(Server|Splash)"[[:space:]]*:[[:space:]]*true' "$file" 2>/dev/null || stale=1
    pid_alive "$pid" || stale=1

    lease_start=$(json_string_field processStart "$file")
    proc_start=$(process_start "$pid")
    [ -n "$lease_start" ] || stale=1
    [ -n "$proc_start" ] || stale=1
    [ "$lease_start" = "$proc_start" ] || stale=1

    mt=$(mtime_sec "$file")
    if [ $((now - mt)) -gt "$lease_ttl_s" ]; then
      stale=1
    fi

    if [ "$stale" -eq 1 ]; then
      rm -f "$file" 2>/dev/null || true
    else
      count=$((count + 1))
    fi
  done

  echo "$count"
}

mark_stopping() {
  pid=$1
  rec_start=$(json_string_field processStart "$state_file")
  mkdir -p "$server_dir" 2>/dev/null || true
  cat > "$state_file" <<EOF
{
  "managedBy": "$managed_by",
  "pid": $pid,
  "processStart": "$rec_start",
  "baseUrl": "$base_url",
  "stopping": true,
  "stoppingAt": $(date +%s)000,
  "stoppingAtIso": "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
}
EOF
}

clear_state_if_dead() {
  pid=$1
  if ! pid_alive "$pid"; then
    rm -f "$state_file" 2>/dev/null || true
  fi
}

managed_server_pid() {
  [ -r "$state_file" ] || return 1
  pid=$(state_pid)
  if state_matches_pid "$pid"; then
    echo "$pid"
    return 0
  fi
  return 1
}

server_has_clients() {
  pid=$(managed_server_pid || true)
  [ -n "$pid" ] || return 1
  command -v lsof >/dev/null 2>&1 || return 1
  lsof -nP -a -p "$pid" -iTCP -sTCP:ESTABLISHED 2>/dev/null | awk 'NR > 1 { found = 1 } END { exit found ? 0 : 1 }'
}

stop_server() {
  pid=$(managed_server_pid || true)

  if [ -z "$pid" ]; then
    rm -f "$state_file" 2>/dev/null || true
    log "no active managed server"
    return 0
  fi

  mark_stopping "$pid"
  if kill -TERM "$pid" 2>/dev/null; then
    log "sent SIGTERM to server pid=$pid"
  else
    log "SIGTERM failed for server pid=$pid"
    clear_state_if_dead "$pid"
    return 0
  fi

  waited=0
  while pid_alive "$pid" && [ "$waited" -lt "$shutdown_grace_s" ]; do
    sleep 1
    waited=$((waited + 1))
  done

  if pid_alive "$pid"; then
    log "server pid=$pid still alive after ${shutdown_grace_s}s; sending SIGKILL"
    kill -KILL "$pid" 2>/dev/null || true
    sleep 1
  fi

  clear_state_if_dead "$pid"
  log "server pid=$pid stopped"
}

log "started for $server_dir ($managed_by)"
waiting_for_clients=0
while :; do
  if [ "$(active_lease_count)" -eq 0 ]; then
    if server_has_clients; then
      if [ "$waiting_for_clients" -eq 0 ]; then
        log "no active pi-kami leases, but server still has clients; waiting"
        waiting_for_clients=1
      fi
      sleep "$poll_s"
      continue
    fi

    log "no active pi-kami leases; stopping server"
    stop_server
    log "exiting"
    exit 0
  fi
  waiting_for_clients=0
  sleep "$poll_s"
done
