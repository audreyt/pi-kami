#!/bin/sh
# not Bend: POSIX shell watchdog wrapper for process signalling and socket inspection; server identity, lease validity and stop decisions delegate to policy/kernel.mjs (compiled from policy/kernel.bend).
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

case "$0" in
  */*) script_parent=${0%/*}; [ -n "$script_parent" ] || script_parent=/ ;;
  *) script_parent=. ;;
esac
script_dir=$(CDPATH= cd -- "$script_parent" && pwd)
kernel_mjs="$script_dir/policy/kernel.mjs"
js_runtime=""
for candidate in "${PI_KAMI_JS_RUNTIME:-}" "$(command -v bun 2>/dev/null || true)" "$(command -v node 2>/dev/null || true)"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    js_runtime=$candidate
    break
  fi
done

read_json_record() {
  kind=$1
  file=$2
  [ -r "$file" ] || { echo "INVALID"; return 0; }
  if [ -n "$js_runtime" ]; then
    "$js_runtime" -e '
      const kind = process.argv[1];
      const path = process.argv[2];
      import("node:fs").then(({ readFileSync }) => {
        let data;
        try {
          data = JSON.parse(readFileSync(path, "utf8"));
        } catch {
          process.stdout.write("INVALID\n");
          return;
        }
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          process.stdout.write("INVALID\n");
          return;
        }
        const pid = typeof data.pid === "number" && Number.isSafeInteger(data.pid) && data.pid > 0 ? String(data.pid) : "";
        const clean = (v) => (typeof v === "string" ? v.replace(/[\r\n]/g, "") : "");
        const mb = clean(data.managedBy);
        const ps = clean(data.processStart);
        if (kind === "server") {
          process.stdout.write(["OK", pid, mb, ps].join("\n") + "\n");
        } else {
          const uses = data.usesServer === true || data.usesSplash === true ? "1" : "0";
          process.stdout.write(["OK", pid, mb, uses, ps].join("\n") + "\n");
        }
      });
    ' -- "$kind" "$file" 2>/dev/null || echo "INVALID"
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$kind" "$file" 2>/dev/null <<'PY' || echo "INVALID"
import json, sys
kind, path = sys.argv[1], sys.argv[2]
try:
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
except Exception:
    print("INVALID")
    raise SystemExit(0)
if not isinstance(data, dict):
    print("INVALID")
    raise SystemExit(0)
pid = data.get("pid")
pid_s = str(pid) if isinstance(pid, int) and not isinstance(pid, bool) and pid > 0 else ""
def clean(v):
    return v.replace("\r", "").replace("\n", "") if isinstance(v, str) else ""
mb = clean(data.get("managedBy"))
ps = clean(data.get("processStart"))
if kind == "server":
    print("OK\n" + pid_s + "\n" + mb + "\n" + ps)
else:
    uses = "1" if (data.get("usesServer") is True or data.get("usesSplash") is True) else "0"
    print("OK\n" + pid_s + "\n" + mb + "\n" + uses + "\n" + ps)
PY
    return 0
  fi
  if command -v jq >/dev/null 2>&1; then
    jq -r --arg kind "$kind" '
      if type != "object" then "INVALID"
      else
        "OK",
        (if (.pid | type == "number" and floor == . and . > 0) then (.pid | tostring) else "" end),
        (if (.managedBy | type == "string") then (.managedBy | gsub("[\\r\\n]"; "")) else "" end),
        (if $kind == "lease" then (if (.usesServer == true or .usesSplash == true) then "1" else "0" end) else empty end),
        (if (.processStart | type == "string") then (.processStart | gsub("[\\r\\n]"; "")) else "" end)
      end
    ' "$file" 2>/dev/null || echo "INVALID"
    return 0
  fi
  echo "NO_PARSER"
}

is_known_start() {
  [ -n "${1:-}" ] && [ "$1" != "unknown" ]
}

kernel_watchdog_server_matches() {
  pid_ok=$1
  managed_ok=$2
  rec_known=$3
  live_known=$4
  starts_eq=$5
  if [ -n "$js_runtime" ] && [ -r "$kernel_mjs" ]; then
    out=$("$js_runtime" -e '
      const b = (v) => v === "1";
      import("node:url")
        .then(({ pathToFileURL }) => import(pathToFileURL(process.argv[1]).href))
        .then(({ default: k }) => {
          process.stdout.write(k.watchdog_server_matches(b(process.argv[2]), b(process.argv[3]), b(process.argv[4]), b(process.argv[5]), b(process.argv[6]), false) ? "1" : "0");
        });
    ' -- "$kernel_mjs" "$pid_ok" "$managed_ok" "$rec_known" "$live_known" "$starts_eq" 2>/dev/null || true)
    if [ "$out" = "1" ]; then return 0; fi
    if [ "$out" = "0" ]; then return 1; fi
  fi
  [ "$pid_ok" = "1" ] && [ "$managed_ok" = "1" ] && [ "$rec_known" = "1" ] && [ "$live_known" = "1" ] && [ "$starts_eq" = "1" ]
}

kernel_lease_entry_valid() {
  json_ok=$1
  fn_pid_ok=$2
  uses_ok=$3
  fresh_ok=$4
  id_ok=$5
  if [ -n "$js_runtime" ] && [ -r "$kernel_mjs" ]; then
    out=$("$js_runtime" -e '
      const b = (v) => v === "1";
      import("node:url")
        .then(({ pathToFileURL }) => import(pathToFileURL(process.argv[1]).href))
        .then(({ default: k }) => {
          process.stdout.write(k.lease_entry_valid(b(process.argv[2]), b(process.argv[3]), b(process.argv[4]), b(process.argv[5]), b(process.argv[6])) ? "1" : "0");
        });
    ' -- "$kernel_mjs" "$json_ok" "$fn_pid_ok" "$uses_ok" "$fresh_ok" "$id_ok" 2>/dev/null || true)
    if [ "$out" = "1" ]; then return 0; fi
    if [ "$out" = "0" ]; then return 1; fi
  fi
  [ "$json_ok" = "1" ] && [ "$fn_pid_ok" = "1" ] && [ "$uses_ok" = "1" ] && [ "$fresh_ok" = "1" ] && [ "$id_ok" = "1" ]
}

inspect_server_state() {
  [ -r "$state_file" ] || { echo "NONE"; return 0; }
  parsed=$(read_json_record server "$state_file")
  status=$(printf '%s\n' "$parsed" | sed -n '1p')
  if [ "$status" = "NO_PARSER" ]; then
    echo "UNDECIDABLE"
    return 0
  fi
  if [ "$status" != "OK" ]; then
    echo "NONE"
    return 0
  fi
  pid=$(printf '%s\n' "$parsed" | sed -n '2p')
  rec_managed=$(printf '%s\n' "$parsed" | sed -n '3p')
  rec_start=$(printf '%s\n' "$parsed" | sed -n '4p')

  pid_ok=0
  case "$pid" in
    ''|*[!0-9]*) pid_ok=0 ;;
    *) pid_alive "$pid" && pid_ok=1 || pid_ok=0 ;;
  esac
  managed_ok=1
  if [ -n "$rec_managed" ] && [ "$rec_managed" != "$managed_by" ]; then
    managed_ok=0
  fi
  rec_known=0
  is_known_start "$rec_start" && rec_known=1 || rec_known=0
  cur_start=""
  live_known=0
  if [ "$pid_ok" = "1" ] && [ "$rec_known" = "1" ]; then
    cur_start=$(process_start "$pid")
    if [ -z "$cur_start" ]; then
      if pid_alive "$pid"; then
        echo "UNDECIDABLE"
        return 0
      fi
      pid_ok=0
    else
      is_known_start "$cur_start" && live_known=1 || live_known=0
    fi
  fi
  starts_eq=0
  if [ "$rec_known" = "1" ] && [ "$live_known" = "1" ] && [ "$cur_start" = "$rec_start" ]; then
    starts_eq=1
  fi
  if kernel_watchdog_server_matches "$pid_ok" "$managed_ok" "$rec_known" "$live_known" "$starts_eq"; then
    printf 'VERIFIED\n%s\n%s\n' "$pid" "$rec_start"
  else
    echo "NONE"
  fi
}

active_lease_count() {
  mkdir -p "$client_dir" 2>/dev/null || true
  count=0
  now=$(date +%s)

  for file in "$client_dir"/*.json; do
    [ -e "$file" ] || continue
    name=${file##*/}
    file_pid=${name%.json}

    parsed=$(read_json_record lease "$file")
    status=$(printf '%s\n' "$parsed" | sed -n '1p')
    if [ "$status" = "NO_PARSER" ]; then
      echo "unknown"
      return 0
    fi
    if [ "$status" != "OK" ]; then
      # Match parent otherLiveLeases(): skip invalid non-JSON files without counting or deleting them.
      continue
    fi

    lease_pid=$(printf '%s\n' "$parsed" | sed -n '2p')
    lease_managed=$(printf '%s\n' "$parsed" | sed -n '3p')
    lease_uses=$(printf '%s\n' "$parsed" | sed -n '4p')
    lease_start=$(printf '%s\n' "$parsed" | sed -n '5p')

    fn_pid_ok=0
    case "$file_pid" in
      ''|*[!0-9]*) fn_pid_ok=0 ;;
      *) [ -n "$lease_pid" ] && [ "$file_pid" = "$lease_pid" ] && fn_pid_ok=1 || fn_pid_ok=0 ;;
    esac

    pid_ok=0
    if [ -n "$lease_pid" ] && pid_alive "$lease_pid"; then
      pid_ok=1
    fi
    managed_ok=0
    [ "$lease_managed" = "$managed_by" ] && managed_ok=1 || managed_ok=0
    rec_known=0
    is_known_start "$lease_start" && rec_known=1 || rec_known=0
    proc_start=""
    live_known=0
    if [ "$pid_ok" = "1" ] && [ "$rec_known" = "1" ]; then
      proc_start=$(process_start "$lease_pid")
      if [ -z "$proc_start" ]; then
        if pid_alive "$lease_pid"; then
          echo "unknown"
          return 0
        fi
        pid_ok=0
      else
        is_known_start "$proc_start" && live_known=1 || live_known=0
      fi
    fi
    starts_eq=0
    if [ "$rec_known" = "1" ] && [ "$live_known" = "1" ] && [ "$lease_start" = "$proc_start" ]; then
      starts_eq=1
    fi

    id_ok=0
    if kernel_watchdog_server_matches "$pid_ok" "$managed_ok" "$rec_known" "$live_known" "$starts_eq"; then
      id_ok=1
    fi

    mt=$(mtime_sec "$file")
    fresh_ok=1
    if [ $((now - mt)) -gt "$lease_ttl_s" ]; then
      fresh_ok=0
    fi

    if kernel_lease_entry_valid 1 "$fn_pid_ok" "$lease_uses" "$fresh_ok" "$id_ok"; then
      count=$((count + 1))
    else
      rm -f "$file" 2>/dev/null || true
    fi
  done

  echo "$count"
}

mark_stopping() {
  pid=$1
  rec_start=$2
  safe_start=$(printf '%s' "$rec_start" | tr -d '"\\')
  mkdir -p "$server_dir" 2>/dev/null || true
  printf '{\n  "managedBy": "%s",\n  "pid": %s,\n  "processStart": "%s",\n  "baseUrl": "%s",\n  "stopping": true,\n  "stoppingAt": %s000,\n  "stoppingAtIso": "%s"\n}\n' \
    "$managed_by" "$pid" "$safe_start" "$base_url" "$(date +%s)" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" > "$state_file"
}

clear_state_if_dead() {
  pid=$1
  if ! pid_alive "$pid"; then
    rm -f "$state_file" 2>/dev/null || true
  fi
}

managed_server_pid() {
  inspected=$(inspect_server_state)
  st=$(printf '%s\n' "$inspected" | sed -n '1p')
  if [ "$st" = "VERIFIED" ]; then
    printf '%s\n' "$inspected" | sed -n '2p'
    return 0
  fi
  return 1
}

procfs_server_clients() {
  p=$1
  [ -d "/proc/$p/fd" ] || return 2
  tables=""
  [ -r "/proc/net/tcp" ] && tables="/proc/net/tcp"
  [ -r "/proc/net/tcp6" ] && tables="$tables /proc/net/tcp6"
  [ -n "$tables" ] || return 2

  inodes=""
  for fd in "/proc/$p/fd"/*; do
    [ -L "$fd" ] || continue
    target=$(readlink "$fd" 2>/dev/null || true)
    case "$target" in
      socket:\[*\])
        ino=${target#socket:[}
        ino=${ino%]}
        [ -n "$ino" ] && inodes="$inodes $ino"
        ;;
    esac
  done
  [ -n "$inodes" ] || return 1

  # shellcheck disable=SC2086
  awk -v list="$inodes" '
    BEGIN {
      n = split(list, a, " ")
      for (i = 1; i <= n; i++) if (a[i] != "") want[a[i]] = 1
      found = 0
    }
    FNR > 1 && $4 == "01" && ($10 in want) { found = 1; exit 0 }
    END { exit found ? 0 : 1 }
  ' $tables 2>/dev/null
}

capture_lsof() {
  {
    {
      {
        "$@" 3>&- 4>&-
        printf 'R:%d\n' "$?" >&3
      } 2>&1 1>&4 | sed 's/^/E:/' >&3
    } 4>&1 | sed 's/^/O:/'
  } 3>&1
}

classify_lsof_stdout() {
  printf '%s\n' "$1" | awk '
    /^O:/ {
      line = substr($0, 3)
      if (line ~ /^[[:space:]]*$/) next
      n++
      if (n == 1) {
        if (line ~ /^COMMAND[[:space:]]/) header = 1
        else { bad = 1; exit 0 }
      }
    }
    END {
      if (bad) print "invalid"
      else if (n == 0) print "empty"
      else if (n == 1 && header) print "empty"
      else print "entries"
    }
  '
}

classify_lsof_stderr() {
  printf '%s\n' "$1" | awk '
    /^E:/ {
      line = substr($0, 3)
      if (line ~ /^[[:space:]]*$/) next
      seen = 1
      if (line ~ /^lsof: WARNING:/) { in_warn = 1; next }
      if (in_warn && line ~ /^[[:space:]]+/) { next }
      bad = 1; exit 0
    }
    END {
      if (bad) print "error"
      else if (seen) print "warning"
      else print "clean"
    }
  '
}

kernel_lsof_client_probe() {
  code_cls=$1
  out_cls=$2
  err_cls=$3
  if [ -n "$js_runtime" ] && [ -r "$kernel_mjs" ]; then
    out=$("$js_runtime" -e '
      const exitMap = { zero: { $: "LeZero" }, one: { $: "LeOne" }, other: { $: "LeOther" } };
      const outMap = { empty: { $: "LoEmpty" }, entries: { $: "LoEntries" }, invalid: { $: "LoInvalid" } };
      const errMap = { clean: { $: "LsClean" }, warning: { $: "LsWarningOnly" }, error: { $: "LsError" } };
      import("node:url")
        .then(({ pathToFileURL }) => import(pathToFileURL(process.argv[1]).href))
        .then(({ default: k }) => {
          const r = k.lsof_client_probe(
            exitMap[process.argv[2]] ?? { $: "LeOther" },
            outMap[process.argv[3]] ?? { $: "LoInvalid" },
            errMap[process.argv[4]] ?? { $: "LsError" },
          );
          const tag = r && r.$;
          process.stdout.write(tag === "CpActive" ? "active" : tag === "CpNone" ? "none" : "unknown");
        });
    ' -- "$kernel_mjs" "$code_cls" "$out_cls" "$err_cls" 2>/dev/null || true)
    case "$out" in
      active|none|unknown) printf '%s\n' "$out"; return 0 ;;
    esac
  fi
  if [ "$code_cls" != "zero" ] && [ "$code_cls" != "one" ]; then
    echo "unknown"
  elif [ "$err_cls" != "clean" ] && [ "$err_cls" != "warning" ]; then
    echo "unknown"
  elif [ "$out_cls" = "entries" ]; then
    echo "active"
  elif [ "$out_cls" = "empty" ]; then
    echo "none"
  else
    echo "unknown"
  fi
}

probe_server_clients() {
  pid=$1
  lsof_bin=$(command -v lsof 2>/dev/null || true)
  os_name=$(uname -s 2>/dev/null || /usr/bin/uname -s 2>/dev/null || true)
  if [ -z "$lsof_bin" ] && [ "$os_name" = "Darwin" ] && [ -x /usr/sbin/lsof ]; then
    lsof_bin=/usr/sbin/lsof
  fi
  if [ -n "$lsof_bin" ]; then
    lsof_raw=$(capture_lsof "$lsof_bin" -w -nP -a -p "$pid" -iTCP -sTCP:ESTABLISHED)
    lsof_rc=$(printf '%s\n' "$lsof_raw" | sed -n 's/^R://p' | sed -n '$p')
    case "$lsof_rc" in
      0) lsof_code="zero" ;;
      1) lsof_code="one" ;;
      *) lsof_code="other" ;;
    esac
    lsof_out_cls=$(classify_lsof_stdout "$lsof_raw")
    lsof_err_cls=$(classify_lsof_stderr "$lsof_raw")
    lsof_res=$(kernel_lsof_client_probe "$lsof_code" "$lsof_out_cls" "$lsof_err_cls")
    if [ "$lsof_res" = "active" ] || [ "$lsof_res" = "none" ]; then
      echo "$lsof_res"
      return 0
    fi
  fi

  if command -v ss >/dev/null 2>&1; then
    ss_out=$(ss -Htnp state established 2>/dev/null)
    ss_rc=$?
    if [ "$ss_rc" -eq 0 ]; then
      if printf '%s\n' "$ss_out" | grep -Eq "pid=${pid}([,)]|$)"; then
        echo "active"
        return 0
      fi
      procfs_rc=0
      procfs_server_clients "$pid" || procfs_rc=$?
      if [ "$procfs_rc" -eq 0 ]; then
        echo "active"
      else
        echo "none"
      fi
      return 0
    fi
  fi

  procfs_rc=0
  procfs_server_clients "$pid" || procfs_rc=$?
  if [ "$procfs_rc" -eq 0 ]; then
    echo "active"
    return 0
  elif [ "$procfs_rc" -eq 1 ]; then
    echo "none"
    return 0
  fi

  echo "unknown"
  return 0
}

kernel_watchdog_should_stop() {
  srv_ok=$1
  lease_state=$2
  client_state=$3
  if [ -n "$js_runtime" ] && [ -r "$kernel_mjs" ]; then
    out=$("$js_runtime" -e '
      const leaseMap = { zero: { $: "LspZero" }, active: { $: "LspActive" }, unknown: { $: "LspUnknown" } };
      const clientMap = { none: { $: "CpNone" }, active: { $: "CpActive" }, unknown: { $: "CpUnknown" } };
      import("node:url")
        .then(({ pathToFileURL }) => import(pathToFileURL(process.argv[1]).href))
        .then(({ default: k }) => {
          const ok = k.watchdog_should_stop(
            process.argv[2] === "1",
            leaseMap[process.argv[3]] ?? { $: "LspUnknown" },
            clientMap[process.argv[4]] ?? { $: "CpUnknown" },
          );
          process.stdout.write(ok ? "1" : "0");
        });
    ' -- "$kernel_mjs" "$srv_ok" "$lease_state" "$client_state" 2>/dev/null || true)
    if [ "$out" = "1" ]; then return 0; fi
    if [ "$out" = "0" ]; then return 1; fi
  fi
  [ "$srv_ok" = "1" ] && [ "$lease_state" = "zero" ] && [ "$client_state" = "none" ]
}

stop_server() {
  inspected=$(inspect_server_state)
  st=$(printf '%s\n' "$inspected" | sed -n '1p')
  if [ "$st" = "UNDECIDABLE" ]; then
    log "cannot verify managed server state; leaving server alone"
    return 1
  fi
  if [ "$st" != "VERIFIED" ]; then
    rm -f "$state_file" 2>/dev/null || true
    log "no active managed server"
    return 0
  fi
  pid=$(printf '%s\n' "$inspected" | sed -n '2p')
  rec_start=$(printf '%s\n' "$inspected" | sed -n '3p')

  mark_stopping "$pid" "$rec_start"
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
waiting_unknown=0
while :; do
  lease_count=$(active_lease_count)
  case "$lease_count" in
    unknown) lease_state="unknown" ;;
    0) lease_state="zero" ;;
    ''|*[!0-9]*) lease_state="unknown" ;;
    *) lease_state="active" ;;
  esac

  if [ "$lease_state" = "active" ]; then
    waiting_for_clients=0
    waiting_unknown=0
    sleep "$poll_s"
    continue
  fi

  if [ "$lease_state" = "unknown" ]; then
    if [ "$waiting_unknown" -eq 0 ]; then
      log "cannot verify pi-kami leases; leaving server alone"
      waiting_unknown=1
    fi
    sleep "$poll_s"
    continue
  fi

  inspected=$(inspect_server_state)
  srv_status=$(printf '%s\n' "$inspected" | sed -n '1p')
  if [ "$srv_status" = "UNDECIDABLE" ]; then
    if [ "$waiting_unknown" -eq 0 ]; then
      log "cannot verify server state; leaving server alone"
      waiting_unknown=1
    fi
    sleep "$poll_s"
    continue
  fi
  if [ "$srv_status" != "VERIFIED" ]; then
    rm -f "$state_file" 2>/dev/null || true
    log "no active managed server"
    log "exiting"
    exit 0
  fi
  pid=$(printf '%s\n' "$inspected" | sed -n '2p')

  client_state=$(probe_server_clients "$pid")
  if kernel_watchdog_should_stop 1 "$lease_state" "$client_state"; then
    log "no active pi-kami leases; stopping server"
    if stop_server; then
      log "exiting"
      exit 0
    fi
    sleep "$poll_s"
    continue
  fi

  if [ "$client_state" = "active" ]; then
    if [ "$waiting_for_clients" -eq 0 ]; then
      log "no active pi-kami leases, but server still has clients; waiting"
      waiting_for_clients=1
    fi
    waiting_unknown=0
  else
    if [ "$waiting_unknown" -eq 0 ]; then
      log "no active pi-kami leases, but cannot inspect TCP clients; leaving server pid=$pid alone"
      waiting_unknown=1
    fi
    waiting_for_clients=0
  fi
  sleep "$poll_s"
done
