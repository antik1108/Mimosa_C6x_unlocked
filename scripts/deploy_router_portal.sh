#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# deploy_router_portal.sh — Install the static portal + read-only CGI on an
# existing OpenWrt router (SSH required; credentials are never stored here).
#
# Usage:
#   ./scripts/deploy_router_portal.sh <ROUTER_IP> [SSH_USER]
#   SSH_USER defaults to root. The script prompts for SSH authentication.
#
# What it does:
#   * Copies website/public/ to /www/ptp/ on the router
#   * Installs scripts/router/ptp-check.cgi as /www/cgi-bin/ptp-check
#   * Leaves LuCI, /www/index.html, and router UCI configuration untouched
#   * Persists across reboots (stored in the router's overlay filesystem)
#
# After deployment open:  http://<ROUTER_IP>/ptp/
# ---------------------------------------------------------------------------
set -euo pipefail

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  cat <<'EOF'
Usage: ./scripts/deploy_router_portal.sh <ROUTER_IP> [SSH_USER]

Installs the static portal at /www/ptp and the read-only diagnostics CGI at
/www/cgi-bin/ptp-check on an OpenWrt router. LuCI is not modified.
SSH_USER defaults to root. You will be prompted for the SSH password/key.
EOF
  exit 0
fi
if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "ERROR: usage: $0 <ROUTER_IP> [SSH_USER]" >&2
  exit 2
fi

ROUTER_IP="$1"
SSH_USER="${2:-root}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
PUBLIC_DIR="${REPO_ROOT}/website/public"
CGI_SOURCE="${SCRIPT_DIR}/router/ptp-check.cgi"

for file in "${PUBLIC_DIR}/index.html" "${PUBLIC_DIR}/app.js" "${CGI_SOURCE}"; do
  if [ ! -f "${file}" ]; then
    echo "ERROR: required file not found: ${file}" >&2
    exit 1
  fi
done

if ! [[ "${ROUTER_IP}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  echo "ERROR: ROUTER_IP must be an IPv4 address." >&2
  exit 1
fi
if ! [[ "${SSH_USER}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "ERROR: SSH_USER contains invalid characters." >&2
  exit 1
fi

TARGET="${SSH_USER}@${ROUTER_IP}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT
chmod 700 "${TMP_DIR}"

SSH_EXTRA=()
if [ -n "${ROUTER_SSH_KNOWN_HOSTS:-}" ]; then
  SSH_EXTRA+=(-o "UserKnownHostsFile=${ROUTER_SSH_KNOWN_HOSTS}")
fi
if [ -n "${ROUTER_SSH_STRICT_HOST_KEY_CHECKING:-}" ]; then
  SSH_EXTRA+=(-o "StrictHostKeyChecking=${ROUTER_SSH_STRICT_HOST_KEY_CHECKING}")
fi

mkdir -p "${TMP_DIR}/portal"
cp -a "${PUBLIC_DIR}/." "${TMP_DIR}/portal/"
cp "${CGI_SOURCE}" "${TMP_DIR}/ptp-check.cgi"

echo "Uploading portal files to ${TARGET} over SSH (authentication may be prompted)..."
tar -C "${TMP_DIR}" -czf - portal ptp-check.cgi | ssh "${SSH_EXTRA[@]}" "${TARGET}" '
set -eu
STAGE=/tmp/ptp-portal-stage
rm -rf "$STAGE"
mkdir -p "$STAGE"
tar -xzf - -C "$STAGE"
mkdir -p /www/ptp /www/cgi-bin
rm -rf /www/ptp/* /www/ptp/.[!.]* /www/ptp/..?* 2>/dev/null || true
cp -a "$STAGE/portal/." /www/ptp/
chmod 755 /www/ptp
cp "$STAGE/ptp-check.cgi" /www/cgi-bin/ptp-check
chmod 755 /www/cgi-bin/ptp-check
rm -rf "$STAGE"
# uhttpd picks up new files from /www automatically; reload is harmless.
/etc/init.d/uhttpd reload >/dev/null 2>&1 || true
echo "Installed. Open http://'"${ROUTER_IP}"'/ptp/ and verify /cgi-bin/ptp-check?action=health"
'

echo "Done. Router-hosted portal: http://${ROUTER_IP}/ptp/"
echo "LuCI remains at its normal address; no router configuration was changed."
