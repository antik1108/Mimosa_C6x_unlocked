#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# bench_iperf3.sh — Repeatable iperf3 wrapper for the Mimosa C6x PtP link
#
# Runs iperf3 in client or server mode and writes a timestamped JSON log to
# logs/ (override directory with IPERF3_LOG_DIR).
#
# iperf3 runs on the HOSTS at each end of the wireless link, not on the
# Mimosa radios themselves (they bridge traffic over the air).
#
# Usage:
#   ./scripts/bench_iperf3.sh client <SERVER_IP> [options]
#   ./scripts/bench_iperf3.sh server [options]
#   ./scripts/bench_iperf3.sh --help
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOG_DIR="${IPERF3_LOG_DIR:-${REPO_ROOT}/logs}"

usage() {
  cat <<'EOF'
Usage:
  ./scripts/bench_iperf3.sh client <SERVER_IP> [options]
  ./scripts/bench_iperf3.sh server [options]
  ./scripts/bench_iperf3.sh --help

iperf3 runs on endpoint HOSTS on each side of the wireless link, not on the
Mimosa radios. Logs are written as timestamped JSON files under logs/.

Client mode options (traffic source is the client by default):
  TARGET_IP             IP/hostname of the iperf3 server (must be first arg)
  --role ROLE           Log label: sender|receiver (default: sender)
  --port PORT           TCP/UDP port (default: 5201)
  --duration SECONDS    Test duration in seconds (default: 10)
  --parallel N          Number of parallel streams (default: 1)
  --omit SECONDS        Omit initial seconds (default: 0)
  --reverse             Reverse direction (server sends to client)
  --udp                 Use UDP instead of TCP
  --bitrate RATE        UDP target bitrate, e.g. 100M, 500M, 1G
  --tag LABEL           Optional label added to the log filename

Server mode options (one test per run, then exits):
  --bind IP             Bind to a specific local IP
  --role ROLE           Log label: receiver|sender (default: receiver)
  --port PORT           TCP/UDP port (default: 5201)
  --tag LABEL           Optional label added to the log filename

Examples:
  # Receiver side (server):
  ./scripts/bench_iperf3.sh server --role receiver

  # Sender side (client), forward direction sender -> receiver:
  ./scripts/bench_iperf3.sh client 192.0.2.50 --role sender --duration 10

  # Reverse direction, TCP:
  ./scripts/bench_iperf3.sh client 192.0.2.50 --role sender --duration 10 --reverse

  # UDP test at 100 Mbps:
  ./scripts/bench_iperf3.sh client 192.0.2.50 --role sender --udp --bitrate 100M --duration 10

Notes:
  * The server exits after one test (--one-off) so each run produces one
    clean JSON file. Start it again for the next test.
  * JSON logs are intentionally kept in logs/; review them before sharing
    publicly. Raw captures (*.pcap etc.) are ignored by Git.
EOF
}

die() {
  echo "ERROR: $*" >&2
  exit 1
}

need_value() {
  # need_value <arg_count_remaining> <option_name>
  if [ "$1" -lt 2 ]; then
    die "Option $2 requires a value. Run with --help for usage."
  fi
}

validate_uint() {
  local value="$1" name="$2" min="$3" max="$4"
  [[ "${value}" =~ ^[0-9]+$ ]] || die "Invalid ${name}: '${value}' (must be an integer)"
  [ "${value}" -ge "${min}" ] || die "Invalid ${name}: ${value} (minimum ${min})"
  if [ -n "${max}" ] && [ "${value}" -gt "${max}" ]; then
    die "Invalid ${name}: ${value} (maximum ${max})"
  fi
}

if [ "$#" -lt 1 ]; then
  usage
  exit 2
fi

MODE="$1"
case "${MODE}" in
  -h|--help|help)
    usage
    exit 0
    ;;
  client|server)
    shift
    ;;
  *)
    die "Unknown mode '${MODE}'. Use 'client', 'server', or '--help'."
    ;;
esac

PORT=5201
DURATION=10
PARALLEL=1
OMIT=0
REVERSE=0
UDP=0
BITRATE=""
BIND=""
TAG=""
TARGET=""

if [ "${MODE}" = "client" ]; then
  if [ "$#" -lt 1 ]; then
    die "client mode requires TARGET_IP. Run with --help for usage."
  fi
  case "$1" in
    -*) die "TARGET_IP must not start with '-'." ;;
  esac
  TARGET="$1"
  shift
  ROLE="sender"
else
  ROLE="receiver"
fi

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --port)
      need_value "$#" "$1"; PORT="$2"; shift 2 ;;
    --bind)
      [ "${MODE}" = "server" ] || die "--bind is only valid in server mode."
      need_value "$#" "$1"; BIND="$2"; shift 2 ;;
    --duration)
      [ "${MODE}" = "client" ] || die "--duration is only valid in client mode."
      need_value "$#" "$1"; DURATION="$2"; shift 2 ;;
    --parallel)
      [ "${MODE}" = "client" ] || die "--parallel is only valid in client mode."
      need_value "$#" "$1"; PARALLEL="$2"; shift 2 ;;
    --omit)
      [ "${MODE}" = "client" ] || die "--omit is only valid in client mode."
      need_value "$#" "$1"; OMIT="$2"; shift 2 ;;
    --reverse)
      [ "${MODE}" = "client" ] || die "--reverse is only valid in client mode."
      REVERSE=1; shift ;;
    --udp)
      [ "${MODE}" = "client" ] || die "--udp is only valid in client mode."
      UDP=1; shift ;;
    --bitrate)
      [ "${MODE}" = "client" ] || die "--bitrate is only valid in client mode."
      need_value "$#" "$1"; BITRATE="$2"; shift 2 ;;
    --role)
      need_value "$#" "$1"; ROLE="$2"; shift 2
      case "${ROLE}" in
        sender|receiver) ;;
        *) die "--role must be 'sender' or 'receiver'." ;;
      esac
      ;;
    --tag)
      need_value "$#" "$1"; TAG="$2"; shift 2 ;;
    *)
      die "Unknown option or argument: '$1'. Run with --help for usage."
      ;;
  esac
done

validate_uint "${PORT}" "--port" 1 65535
if [ "${MODE}" = "client" ]; then
  validate_uint "${DURATION}" "--duration" 1 86400
  validate_uint "${PARALLEL}" "--parallel" 1 128
  validate_uint "${OMIT}" "--omit" 0 86399
  if [ "${OMIT}" -ge "${DURATION}" ]; then
    die "--omit (${OMIT}) must be less than --duration (${DURATION})."
  fi
  if [ -n "${BITRATE}" ]; then
    [[ "${BITRATE}" =~ ^[0-9]+([KMG])?$ ]] || die "Invalid --bitrate '${BITRATE}'. Use e.g. 10M, 100M, 1G."
  fi
fi

# Sanitize optional filename tag.
TAG="$(printf '%s' "${TAG}" | tr -cd 'A-Za-z0-9._-')"

if ! command -v iperf3 >/dev/null 2>&1; then
  die "iperf3 is not installed. Install it first (e.g. 'sudo apt install iperf3' on Debian/Ubuntu or 'brew install iperf3' on macOS)."
fi

mkdir -p "${LOG_DIR}"
TS="$(date '+%Y%m%d-%H%M%S')"

summarize_json() {
  local file="$1"
  if [ ! -s "${file}" ]; then
    echo "No JSON output captured at ${file}"
    return 0
  fi
  echo "Saved JSON log: ${file}"
  if ! command -v jq >/dev/null 2>&1; then
    echo "jq not installed; skipping throughput summary."
    return 0
  fi
  local sent recv mbps_sent mbps_recv retrans
  sent="$(jq -r '.end.sum_sent.bits_per_second? // empty' "${file}" 2>/dev/null || true)"
  recv="$(jq -r '.end.sum_received.bits_per_second? // empty' "${file}" 2>/dev/null || true)"
  retrans="$(jq -r '.end.sum_sent.retransmits? // empty' "${file}" 2>/dev/null || true)"
  if [ -n "${sent}" ]; then
    mbps_sent="$(awk -v bps="${sent}" 'BEGIN { printf "%.3f", bps / 1000000 }')"
    echo "Throughput (sender->receiver path as reported, sent): ${mbps_sent} Mbps"
  fi
  if [ -n "${recv}" ]; then
    mbps_recv="$(awk -v bps="${recv}" 'BEGIN { printf "%.3f", bps / 1000000 }')"
    echo "Throughput (receiver side, received):                 ${mbps_recv} Mbps"
  fi
  if [ -n "${retrans}" ]; then
    echo "TCP retransmits: ${retrans}"
  fi
}

if [ "${MODE}" = "server" ]; then
  tag_suffix=""
  [ -n "${TAG}" ] && tag_suffix="-${TAG}"
  out="${LOG_DIR}/iperf3-${ROLE}-server${tag_suffix}-${TS}.json"
  [ -e "${out}" ] && out="${out%.json}-$$.json"

  args=(--server --one-off --json --port "${PORT}" --logfile "${out}")
  if [ -n "${BIND}" ]; then
    args+=(--bind "${BIND}")
  fi

  echo "Starting iperf3 server on port ${PORT} (one test, then exits)..."
  echo "Waiting for a client connection. Press Ctrl-C to abort."
  set +e
  iperf3 "${args[@]}"
  rc=$?
  set -e
  summarize_json "${out}"
  exit "${rc}"
fi

# Client mode
direction="forward"
proto="tcp"
tag_suffix=""
[ -n "${TAG}" ] && tag_suffix="-${TAG}"

args=(--client "${TARGET}" --json --port "${PORT}" --time "${DURATION}" --parallel "${PARALLEL}" --omit "${OMIT}")

if [ "${REVERSE}" -eq 1 ]; then
  direction="reverse"
  args+=(--reverse)
fi
if [ "${UDP}" -eq 1 ]; then
  proto="udp"
  args+=(--udp)
  if [ -n "${BITRATE}" ]; then
    args+=(--bitrate "${BITRATE}")
  fi
fi

out="${LOG_DIR}/iperf3-${ROLE}-client-${direction}-${proto}${tag_suffix}-${TS}.json"
[ -e "${out}" ] && out="${out%.json}-$$.json"
args+=(--logfile "${out}")

echo "Running iperf3 client: target=${TARGET} port=${PORT} duration=${DURATION}s parallel=${PARALLEL} direction=${direction} proto=${proto}"
set +e
iperf3 "${args[@]}"
rc=$?
set -e
summarize_json "${out}"
exit "${rc}"
