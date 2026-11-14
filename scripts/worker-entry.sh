#!/usr/bin/env bash
# Wrapper: run the worker command AND keep /workspace/.factory/heartbeat fresh.
# Watchdog keys off heartbeat mtime; source-file pauses must not look like a stall
# while the agent is still alive. Never used as an idle PID 1.
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Fatal: worker-entry.sh requires a worker command (idle bash / tail -f /dev/null refused)." >&2
  exit 1
fi

if [[ "${1:-}" == "tail" && "${2:-}" == "-f" && "${3:-}" == "/dev/null" ]]; then
  echo "Fatal: idle tail-of-dev-null command refused." >&2
  exit 1
fi
if [[ $# -eq 1 && ( "$1" == "bash" || "$1" == "sh" || "$1" == "/bin/bash" || "$1" == "/bin/sh" ) ]]; then
  echo "Fatal: bare ${1} refused — pass the real worker command." >&2
  exit 1
fi

if [ ! -d /workspace ]; then
  echo "Fatal: /workspace is missing; worker-entry only runs inside the factory container." >&2
  exit 1
fi

STALL_TIMEOUT_SEC="${STALL_TIMEOUT_SEC:-1200}"
HEARTBEAT_INTERVAL="$((STALL_TIMEOUT_SEC / 2))"
if [ "${HEARTBEAT_INTERVAL}" -lt 1 ]; then
  HEARTBEAT_INTERVAL=1
fi

HB_DIR="/workspace/.factory"
HB_PATH="${HB_DIR}/heartbeat"
mkdir -p "${HB_DIR}"
touch "${HB_PATH}"

heartbeat_loop() {
  while true; do
    touch "${HB_PATH}"
    sleep "${HEARTBEAT_INTERVAL}"
  done
}

heartbeat_loop &
HB_PID=$!

cleanup() {
  kill "${HB_PID}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

"$@"
status=$?
exit "${status}"
