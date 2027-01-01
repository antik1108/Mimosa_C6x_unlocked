#!/usr/bin/env bash
# Start the local Mimosa C6x PtP Setup Portal.
#
# Defaults: bind 0.0.0.0 (reachable on the LAN) on TCP port 8080.
# Override with environment variables or extra CLI arguments:
#   PORTAL_HOST=127.0.0.1 PORTAL_PORT=9000 ./scripts/run_portal.sh
#   ./scripts/run_portal.sh --host 0.0.0.0 --port 8080
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

HOST="${PORTAL_HOST:-0.0.0.0}"
PORT="${PORTAL_PORT:-8080}"

exec python3 "${REPO_ROOT}/website/server.py" --host "${HOST}" --port "${PORT}" "$@"
