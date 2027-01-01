#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# preflight_check.sh — Safe, read-only network preflight for Mimosa C6x lab
#
# Usage:
#   ./scripts/preflight_check.sh <TARGET_IP>
#
# TARGET_IP is required. Use your radio/router management address from your
# local notes or device documentation; this public repository never stores a
# live device address or private subnet. The example uses an RFC 5737
# documentation address (192.0.2.20) only.
#
# What it does (read-only):
#   * Prints OS interfaces, routing table and ARP/neighbor cache
#   * Shows the route the OS would use to reach TARGET_IP
#   * Sends 3 ICMP echo requests
#   * Tests TCP reachability on ports 22, 80 and 443
#   * Optionally probes HTTP/HTTPS with curl (GET of the login page only)
#
# What it does NOT do:
#   * No configuration changes, no logins, no credential guessing, no scans
#
# Exit codes: 0 = reachable, 1 = unreachable, 2 = usage error
# ---------------------------------------------------------------------------
set -u -o pipefail

if [ "$#" -lt 1 ] && [ "${1:-}" != "-h" ] && [ "${1:-}" != "--help" ]; then
  echo "ERROR: TARGET_IP is required. Usage: $0 <TARGET_IP>" >&2
  exit 2
fi

TARGET="${1:-}"

case "${TARGET}" in
  -h|--help)
    cat <<'EOF'
Usage: ./scripts/preflight_check.sh <TARGET_IP>

Safe, read-only network preflight for a radio/router management address.
Logs interfaces, routes, neighbors, ping, TCP 22/80/443 and HTTP(S) probes.
Use your own local management address; it is never stored in this repo.

Exit codes: 0 reachable, 1 unreachable, 2 usage error
EOF
    exit 0
    ;;
esac

if [ "$#" -gt 1 ]; then
  echo "ERROR: too many arguments. Usage: $0 <TARGET_IP>" >&2
  exit 2
fi

# Validate dotted-quad IPv4 (prevents accidental option/hostname injection).
if ! [[ "${TARGET}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  echo "ERROR: TARGET must be an IPv4 address, got: ${TARGET}" >&2
  exit 2
fi
IFS='.' read -r -a OCTETS <<< "${TARGET}"
for octet in "${OCTETS[@]}"; do
  if [ "${octet}" -gt 255 ]; then
    echo "ERROR: invalid IPv4 address: ${TARGET}" >&2
    exit 2
  fi
done

OS="$(uname -s)"
REACHABLE=0
TCP_OPEN_PORTS=""

section() {
  printf '\n===== %s =====\n' "$1"
}

section "Header"
echo "Mimosa C6x preflight (READ-ONLY; no configuration or login attempts)"
echo "Timestamp (UTC):   $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
echo "Timestamp (local): $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "Host: $(hostname 2>/dev/null || echo unknown)"
echo "OS:   ${OS} $(uname -r)"
echo "Target: ${TARGET}"

section "OS interfaces"
if command -v ip >/dev/null 2>&1; then
  ip -br addr 2>&1 || true
elif command -v ifconfig >/dev/null 2>&1; then
  ifconfig -a 2>&1 || true
else
  echo "Neither 'ip' nor 'ifconfig' is available."
fi

section "Routing table"
if command -v ip >/dev/null 2>&1; then
  ip route 2>&1 || true
elif command -v netstat >/dev/null 2>&1; then
  netstat -rn 2>&1 || true
else
  echo "No route listing tool available."
fi

section "Route to target"
if command -v ip >/dev/null 2>&1; then
  ip route get "${TARGET}" 2>&1 || true
elif command -v route >/dev/null 2>&1; then
  route -n get "${TARGET}" 2>&1 || true
else
  echo "No route lookup tool available."
fi

section "ARP / neighbor cache"
if command -v ip >/dev/null 2>&1; then
  ip neigh 2>&1 || true
else
  arp -an 2>&1 || true
fi

section "Neighbor entry for target"
NEIGHBOR_ENTRY=""
if command -v ip >/dev/null 2>&1; then
  NEIGHBOR_ENTRY="$(ip neigh show "${TARGET}" 2>/dev/null || true)"
else
  NEIGHBOR_ENTRY="$(arp -n "${TARGET}" 2>/dev/null || true)"
fi
if [ -n "${NEIGHBOR_ENTRY}" ]; then
  echo "${NEIGHBOR_ENTRY}"
else
  echo "No ARP/neighbor entry for ${TARGET} (may appear after the ping below)."
fi

section "ICMP ping (3 packets)"
PING_OK=0
if [ "${OS}" = "Darwin" ]; then
  # macOS/BSD ping: -W is wait time in ms, -t is overall timeout in seconds.
  if ping -c 3 -W 2000 -t 6 "${TARGET}"; then
    PING_OK=1
  fi
else
  # Linux iputils ping: -W is per-packet wait in seconds, -w is deadline.
  if ping -c 3 -W 2 -w 6 "${TARGET}"; then
    PING_OK=1
  fi
fi
if [ "${PING_OK}" -eq 1 ]; then
  echo "ICMP result: reply received"
  REACHABLE=1
else
  echo "ICMP result: no reply (host may be down, unrouted, or blocking ICMP)"
fi

# Refresh target neighbor entry after ping attempt.
if command -v ip >/dev/null 2>&1; then
  NEIGHBOR_ENTRY="$(ip neigh show "${TARGET}" 2>/dev/null || true)"
else
  NEIGHBOR_ENTRY="$(arp -n "${TARGET}" 2>/dev/null || true)"
fi

tcp_check() {
  local port="$1"
  if command -v nc >/dev/null 2>&1; then
    if [ "${OS}" = "Darwin" ]; then
      nc -z -G 2 -w 3 "${TARGET}" "${port}" >/dev/null 2>&1
    else
      nc -z -w 3 "${TARGET}" "${port}" >/dev/null 2>&1
    fi
    return $?
  fi
  if command -v timeout >/dev/null 2>&1; then
    timeout 3 bash -c "exec 3<>/dev/tcp/${TARGET}/${port}" >/dev/null 2>&1
    return $?
  fi
  return 2
}

section "TCP port reachability (22, 80, 443)"
for port in 22 80 443; do
  tcp_check "${port}"
  rc=$?
  if [ "${rc}" -eq 0 ]; then
    echo "TCP ${port}: OPEN (SYN-ACK received)"
    TCP_OPEN_PORTS="${TCP_OPEN_PORTS} ${port}"
    REACHABLE=1
  elif [ "${rc}" -eq 2 ]; then
    echo "TCP ${port}: SKIPPED (neither nc nor timeout+/dev/tcp available)"
  else
    echo "TCP ${port}: closed or filtered (no TCP handshake)"
  fi
done

section "HTTP/HTTPS reachability (read-only probe)"
if command -v curl >/dev/null 2>&1; then
  for url in "http://${TARGET}/" "https://${TARGET}/"; do
    code="$(curl -k -s -o /dev/null --connect-timeout 3 --max-time 6 \
      -w '%{http_code}' "${url}" 2>/dev/null || true)"
    [ -n "${code}" ] || code="000"
    case "${url}" in
      https://*) note=" (TLS certificate not verified; reachability only)" ;;
      *)         note="" ;;
    esac
    if [ "${code}" = "000" ]; then
      echo "GET ${url} -> no HTTP response${note}"
    else
      echo "GET ${url} -> HTTP ${code}${note}"
      REACHABLE=1
    fi
  done
else
  echo "curl not found; skipping HTTP(S) probe."
fi

# Final neighbor state (after ping/ARP resolution attempts).
if command -v ip >/dev/null 2>&1; then
  NEIGHBOR_ENTRY="$(ip neigh show "${TARGET}" 2>/dev/null || true)"
else
  NEIGHBOR_ENTRY="$(arp -n "${TARGET}" 2>/dev/null || true)"
fi

section "Summary"
echo "Target:          ${TARGET}"
if [ "${PING_OK}" -eq 1 ]; then
  echo "ICMP ping:       reachable"
else
  echo "ICMP ping:       no reply"
fi
if [ -n "${TCP_OPEN_PORTS}" ]; then
  echo "Open TCP ports: ${TCP_OPEN_PORTS# } (checked: 22, 80, 443)"
else
  echo "Open TCP ports: none of 22, 80, 443"
fi
if [ -n "${NEIGHBOR_ENTRY}" ]; then
  echo "Neighbor entry:  ${NEIGHBOR_ENTRY}"
else
  echo "Neighbor entry:  none"
fi
if [ "${REACHABLE}" -eq 1 ]; then
  echo "Result:          REACHABLE (ICMP reply or TCP/HTTP response observed)"
  exit 0
else
  echo "Result:          UNREACHABLE (no ICMP reply and no TCP/HTTP response)"
  echo "Hint:            ICMP may be blocked by a host that is otherwise online."
  echo "                 Verify PoE/LAN wiring, link LEDs, workstation IP/subnet"
  echo "                 and whether the radio is still on a different/default IP."
  exit 1
fi
