#!/usr/bin/env bash
# ==============================================================================
# Phase 2: Token-Capped Watchdog & Health Audit Daemon
# File: watchdog_daemon.sh
# ==============================================================================
set -euo pipefail

FACTORY_ROOT="${FACTORY_ROOT:-/home/themachinist/factory_runtime}"
# shellcheck source=scripts/lib/factory-root.sh
source "${FACTORY_ROOT}/scripts/lib/factory-root.sh"
assert_factory_root

POLL_INTERVAL_SEC="${POLL_INTERVAL_SEC:-600}"   # 10 minutes between heartbeat audits
STALL_TIMEOUT_SEC="${STALL_TIMEOUT_SEC:-1200}"  # 20 minutes of inactivity = stall
CONTAINER_PREFIX="agent-worker"
WORKSPACE_ROOT="${FACTORY_ROOT}/worktrees"
INCIDENTS_DIR="${FACTORY_ROOT}/factory/incidents"
ROUTING_DIR="${FACTORY_ROOT}/factory/01_routing"
PID_FILE="${FACTORY_ROOT}/watchdog.pid"

mkdir -p "${INCIDENTS_DIR}" "${ROUTING_DIR}"

log_watchdog() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] [WATCHDOG] $*"
}

if [ -f "${PID_FILE}" ]; then
  existing_pid="$(cat "${PID_FILE}" 2>/dev/null || true)"
  if [ -n "${existing_pid}" ] && kill -0 "${existing_pid}" 2>/dev/null; then
    log_watchdog "Watchdog already running (PID ${existing_pid}). Exiting duplicate launch."
    exit 0
  fi
fi

echo "$$" > "${PID_FILE}"
trap 'rm -f "${PID_FILE}"' EXIT INT TERM

terminate_worker() {
  local container_id="$1"
  local ticket_id="$2"
  local reason="$3"
  local timestamp
  timestamp=$(date '+%Y%m%d_%H%M%S')
  local incident_log="${INCIDENTS_DIR}/incident_${ticket_id}_${timestamp}.log"

  log_watchdog "TERMINATING: Dumping logs to ${incident_log}..."
  docker logs "${container_id}" > "${incident_log}" 2>&1 || true

  cat << INC_EOF >> "${incident_log}"

=======================================================
WATCHDOG AUDIT RECORD: TERMINATION ENFORCED
=======================================================
Reason: ${reason}
Timestamp: $(date '+%Y-%m-%d %H:%M:%S')
Container ID: ${container_id}
Ticket ID: ${ticket_id}
Status: Worker force-terminated. Evals and code require re-triaging.
INC_EOF

  docker stop -t 10 "${container_id}" >/dev/null 2>&1 || true

  local alert_file="${ROUTING_DIR}/ALERT_${ticket_id}.md"
  cat << ALT_EOF > "${alert_file}"
# Watchdog Fault Notification: ${ticket_id}
- **Timestamp:** $(date '+%Y-%m-%d %H:%M:%S')
- **Termination Reason:** ${reason}
- **Action Required:** Router must review incident log at \`factory/incidents/incident_${ticket_id}_${timestamp}.log\`. Refine ticket criteria before respawning.
ALT_EOF

  log_watchdog "Worker ${ticket_id} terminated. Alert logged at ${alert_file}."
}

is_idle_container_cmd() {
  local container_id="$1"
  local cmd path_bin
  cmd="$(docker inspect -f '{{join .Config.Cmd " "}}' "${container_id}" 2>/dev/null || true)"
  path_bin="$(docker inspect -f '{{.Path}}' "${container_id}" 2>/dev/null || true)"
  local combined="${path_bin} ${cmd}"
  if [[ "${combined}" == *"tail -f /dev/null"* ]]; then
    return 0
  fi
  # bare bash/sh as the effective command with no heartbeat-capable wrapper
  if [[ "${cmd}" == "bash" || "${cmd}" == "sh" || "${cmd}" == "/bin/bash" || "${cmd}" == "/bin/sh" ]]; then
    return 0
  fi
  if [[ "${path_bin}" == "bash" || "${path_bin}" == "sh" || "${path_bin}" == "/bin/bash" || "${path_bin}" == "/bin/sh" ]]; then
    if [[ -z "${cmd}" || "${cmd}" == "bash" || "${cmd}" == "sh" ]]; then
      return 0
    fi
  fi
  return 1
}

audit_worker() {
  local container_id="$1"
  local container_name="$2"
  local ticket_id="${container_name#${CONTAINER_PREFIX}-}"
  local worktree_path="${WORKSPACE_ROOT}/${ticket_id}"
  local heartbeat_path="${worktree_path}/.factory/heartbeat"

  log_watchdog "Auditing container: ${container_name} (Ticket: ${ticket_id})"

  if is_idle_container_cmd "${container_id}"; then
    log_watchdog "IDLE COMMAND: ${container_name} is tail/bash with no worker. Terminating on this poll."
    terminate_worker "${container_id}" "${ticket_id}" "Idle container command (tail -f /dev/null or bare bash) detected on poll"
    return
  fi

  if [ ! -f "${heartbeat_path}" ]; then
    log_watchdog "NO HEARTBEAT: ${heartbeat_path} missing after poll. Terminating."
    terminate_worker "${container_id}" "${ticket_id}" "No /workspace/.factory/heartbeat after one poll"
    return
  fi

  local current_epoch
  current_epoch=$(date +%s)
  local last_modified_epoch=""

  last_modified_epoch=$(stat -c '%Y' "${heartbeat_path}" 2>/dev/null || true)

  if [ -z "${last_modified_epoch}" ] && [ -d "${worktree_path}" ]; then
    last_modified_epoch=$(find "${worktree_path}" -not -path '*/.*' -type f -printf '%T@\n' 2>/dev/null | sort -n | tail -1 || true)
  fi

  if [ -z "${last_modified_epoch}" ]; then
    local started_at
    started_at=$(docker inspect -f '{{.State.StartedAt}}' "${container_id}" 2>/dev/null || true)
    if [ -n "${started_at}" ]; then
      last_modified_epoch=$(date -d "${started_at}" +%s 2>/dev/null || true)
    fi
  fi

  if [ -n "${last_modified_epoch}" ]; then
    local elapsed_sec
    elapsed_sec=$(awk -v now="${current_epoch}" -v last="${last_modified_epoch}" 'BEGIN { d = now - last; printf "%.0f", (d < 0 ? 0 : d) }')
    log_watchdog "Ticket ${ticket_id}: Last heartbeat/activity ${elapsed_sec}s ago (ceiling: ${STALL_TIMEOUT_SEC}s)."

    if [ "${elapsed_sec}" -gt "${STALL_TIMEOUT_SEC}" ]; then
      log_watchdog "STALL DETECTED: Ticket ${ticket_id} inactive for >${STALL_TIMEOUT_SEC}s. Terminating container."
      terminate_worker "${container_id}" "${ticket_id}" "Filesystem inactivity timeout (${elapsed_sec}s elapsed)"
      return
    fi
  fi

  local mem_usage
  mem_usage=$(docker stats --no-stream --format "{{.MemUsage}}" "${container_id}" 2>/dev/null | awk '{print $1}' || echo "unknown")
  log_watchdog "Ticket ${ticket_id}: Current memory footprint: ${mem_usage}"
}

log_watchdog "Starting Watchdog Audit Daemon (PID: $$, Poll: ${POLL_INTERVAL_SEC}s, Stall cap: ${STALL_TIMEOUT_SEC}s)..."

while true; do
  running_workers=$(docker ps --filter "name=^/${CONTAINER_PREFIX}" --format "{{.ID}} {{.Names}}" || true)

  if [ -z "${running_workers}" ]; then
    log_watchdog "No active worker containers detected. Next poll in ${POLL_INTERVAL_SEC}s."
  else
    while read -r container_id container_name; do
      [ -z "${container_id}" ] && continue
      audit_worker "${container_id}" "${container_name}"
    done <<< "${running_workers}"
  fi

  sleep "${POLL_INTERVAL_SEC}"
done
