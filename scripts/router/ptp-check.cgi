#!/bin/sh
# Read-only diagnostics CGI for the Mimosa C6x PtP Setup Portal.
#
# Install on OpenWrt as /www/cgi-bin/ptp-check (mode 0755); uhttpd serves it
# under /cgi-bin/ptp-check. LuCI and its configuration are not touched.
#
# Endpoints (GET only):
#   /cgi-bin/ptp-check?action=health
#   /cgi-bin/ptp-check?action=info
#   /cgi-bin/ptp-check?action=check&host=<ip-or-hostname>&ports=80,443
#
# Security:
#   * read-only: ping, TCP connect probe (curl), and ip route lookup only
#   * strict allow-list validation of host and up to six TCP ports
#   * no credentials, no writes, no shell evaluation of request data
#   * outputs JSON only; suitable for a trusted LAN, never expose to WAN

PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
LC_ALL=C
export LC_ALL
set -u

APP_NAME="mimosa-c6x-portal"
APP_VERSION="1.1.0"

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n\r\t' '   '
}

send_headers() {
  printf 'Content-Type: application/json; charset=utf-8\n'
  printf 'Cache-Control: no-store\n'
  printf 'X-Content-Type-Options: nosniff\n'
  printf 'Referrer-Policy: no-referrer\n'
  printf '\n'
}

send_error() {
  code="$1"
  message="$2"
  printf 'Status: %s\n' "$code"
  send_headers
  printf '{"ok":false,"error":"%s"}\n' "$(json_escape "$message")"
  exit 0
}

valid_host() {
  candidate="$1"
  [ -n "$candidate" ] || return 1
  [ "${#candidate}" -le 253 ] || return 1
  case "$candidate" in
    -*|*..*|*.) return 1 ;;
  esac
  printf '%s' "$candidate" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$' || return 1
  # If the value contains only digits and dots it must be a valid IPv4 address.
  case "$candidate" in
    *[!0-9.]*) return 0 ;;
  esac
  old_ifs=$IFS
  IFS=.
  # shellcheck disable=SC2086
  set -- $candidate
  IFS=$old_ifs
  [ "$#" -eq 4 ] || return 1
  for octet in "$@"; do
    case "$octet" in ''|*[!0-9]*) return 1 ;; esac
    [ "${#octet}" -le 3 ] || return 1
    [ "$octet" -le 255 ] 2>/dev/null || return 1
  done
  return 0
}

valid_ports() {
  raw="$1"
  [ -n "$raw" ] || return 0
  case "$raw" in
    *[!0-9,]*|,*|*,,*) return 1 ;;
  esac
  old_ifs=$IFS
  IFS=,
  set -f
  # shellcheck disable=SC2086
  set -- $raw
  set +f
  IFS=$old_ifs
  [ "$#" -le 6 ] || return 1
  for candidate in "$@"; do
    [ -n "$candidate" ] || return 1
    [ "${#candidate}" -le 5 ] || return 1
    [ "$candidate" -ge 1 ] 2>/dev/null && [ "$candidate" -le 65535 ] 2>/dev/null || return 1
  done
  return 0
}

parse_query() {
  ACTION=""
  HOST=""
  PORTS=""
  rest="${QUERY_STRING:-}"
  while [ -n "$rest" ]; do
    case "$rest" in
      *'&'*) pair="${rest%%&*}"; rest="${rest#*&}" ;;
      *) pair="$rest"; rest="" ;;
    esac
    [ -n "$pair" ] || continue
    key="${pair%%=*}"
    case "$pair" in
      *=*) value="${pair#*=}" ;;
      *) value="" ;;
    esac
    # Only decode the percent-encoding URLSearchParams emits for values we use.
    value=$(printf '%s' "$value" | sed 's/%2C/,/g; s/%2c/,/g; s/%20/ /g')
    case "$key" in
      action) ACTION="$value" ;;
      host) HOST="$value" ;;
      ports) PORTS="$value" ;;
    esac
  done
}

json_number_or_null() {
  value="$1"
  if [ -n "$value" ]; then
    printf '%s' "$value"
  else
    printf 'null'
  fi
}

ping_json() {
  target="$1"
  out=$(ping -c 2 -W 2 "$target" 2>&1)
  rc=$?
  rtts=$(printf '%s\n' "$out" | sed -n 's/.*time[=<][[:space:]]*\([0-9][0-9.]*\)[[:space:]]*ms.*/\1/p')
  received=$(printf '%s\n' "$out" | sed -n 's/.*, \([0-9][0-9]*\) packets received.*/\1/p' | head -n 1)
  loss=$(printf '%s\n' "$out" | sed -n 's/.*received, \([0-9][0-9.]*\)% packet loss.*/\1/p' | head -n 1)
  if [ -z "$received" ]; then
    if [ "$rc" -eq 0 ]; then
      received=2
    else
      received=0
    fi
  fi
  if [ -z "$loss" ]; then
    if [ "$received" -ge 2 ]; then
      loss="0.0"
    else
      loss="100.0"
    fi
  fi
  count=0
  sum=0
  rtt_json=""
  for rtt in $rtts; do
    count=$((count + 1))
    sum=$(awk -v s="$sum" -v r="$rtt" 'BEGIN { printf "%.6f", s + r }')
    if [ -z "$rtt_json" ]; then
      rtt_json="$rtt"
    else
      rtt_json="$rtt_json,$rtt"
    fi
  done
  avg=""
  if [ "$count" -gt 0 ]; then
    avg=$(awk -v s="$sum" -v n="$count" 'BEGIN { printf "%.2f", s / n }')
  fi
  ok=false
  if [ "$rc" -eq 0 ] && [ "$received" -gt 0 ]; then
    ok=true
  fi
  error_json="null"
  if [ "$ok" = "false" ]; then
    error_json="\"$(json_escape "No reply")\""
  fi
  printf '{"ok":%s,"transmitted":2,"received":%s,"loss_percent":%s,"rtt_ms":[%s],"avg_rtt_ms":%s,"error":%s}' \
    "$ok" "$received" "$loss" "$rtt_json" "$(json_number_or_null "$avg")" "$error_json"
}

tcp_json() {
  target="$1"
  ports="$2"
  [ -n "$ports" ] || { printf '[]'; return 0; }
  old_ifs=$IFS
  IFS=,
  set -f
  # shellcheck disable=SC2086
  set -- $ports
  set +f
  IFS=$old_ifs
  result=""
  for port in "$@"; do
    connect_time=$(curl -sS --connect-timeout 2 --max-time 2 -o /dev/null \
      -w '%{time_connect}' "http://${target}:${port}/" 2>/dev/null || true)
    open=false
    latency="null"
    error_json="\"Connection failed\""
    if [ -n "$connect_time" ] && awk -v t="$connect_time" 'BEGIN { exit !(t + 0 > 0) }'; then
      open=true
      latency=$(awk -v t="$connect_time" 'BEGIN { printf "%.2f", t * 1000 }')
      error_json="null"
    fi
    item=$(printf '{"port":%s,"open":%s,"latency_ms":%s,"error":%s}' \
      "$port" "$open" "$latency" "$error_json")
    if [ -z "$result" ]; then
      result="$item"
    else
      result="$result,$item"
    fi
  done
  printf '[%s]' "$result"
}

route_json() {
  target="$1"
  if route_line=$(ip route get "$target" 2>&1); then
    first_line=$(printf '%s\n' "$route_line" | head -n 1)
    printf '{"output":"%s","error":null}' "$(json_escape "$first_line")"
  else
    first_line=$(printf '%s\n' "$route_line" | head -n 1)
    printf '{"output":null,"error":"%s"}' "$(json_escape "${first_line:-Route lookup failed}")"
  fi
}

request_method="${REQUEST_METHOD:-GET}"
if [ "$request_method" != "GET" ] && [ "$request_method" != "HEAD" ]; then
  send_error "405 Method Not Allowed" "This diagnostics endpoint is read-only; use GET."
fi

parse_query

case "$ACTION" in
  health)
    send_headers
    printf '{"ok":true,"status":"ok","service":"%s","version":"%s","backend":true,"backend_kind":"router-cgi"}\n' \
      "$APP_NAME" "$APP_VERSION"
    exit 0
    ;;
  info)
    host_header="${HTTP_HOST:-}"
    if ! printf '%s' "$host_header" | grep -Eq '^[A-Za-z0-9.-]+(:[0-9]{1,5})?$'; then
      host_header=""
    fi
    if [ -n "$host_header" ]; then
      urls="[\"http://$(json_escape "$host_header")/ptp/\"]"
    else
      urls="[]"
    fi
    send_headers
    printf '{"ok":true,"service":"%s","version":"%s","portal_port":80,"mode":"router-cgi","interfaces":[],"urls":%s}\n' \
      "$APP_NAME" "$APP_VERSION" "$urls"
    exit 0
    ;;
  check)
    valid_host "$HOST" || send_error "400 Bad Request" "Target must be a valid IPv4 address or hostname."
    valid_ports "$PORTS" || send_error "400 Bad Request" "Ports must be 1-65535, comma-separated, at most 6."
    checked_at=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
    ping_result=$(ping_json "$HOST")
    tcp_result=$(tcp_json "$HOST" "$PORTS")
    route_result=$(route_json "$HOST")
    ping_ok=false
    case "$ping_result" in
      '{"ok":true,'*) ping_ok=true ;;
    esac
    send_headers
    printf '{"ok":%s,"target":"%s","checked_at":"%s","ping":%s,"tcp":%s,"route":%s,"backend_kind":"router-cgi"}\n' \
      "$ping_ok" "$(json_escape "$HOST")" "$checked_at" "$ping_result" "$tcp_result" "$route_result"
    exit 0
    ;;
  *)
    send_error "400 Bad Request" "Unknown or missing action. Use health, info, or check."
    ;;
esac
