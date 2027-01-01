#!/usr/bin/env python3
"""Mimosa C6x PtP Setup Portal.

A zero-dependency local web server that serves the setup wizard website and
provides read-only network diagnostics (ping, TCP connect, route lookup) from
the machine running the portal. It never asks for, stores, or logs radio,
router, Wi-Fi, or WireGuard credentials.

Run:
    python3 website/server.py --host 0.0.0.0 --port 8080
"""

from __future__ import annotations

import argparse
import concurrent.futures
import ipaddress
import json
import os
import re
import socket
import subprocess
import sys
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

APP_NAME = "mimosa-c6x-portal"
APP_VERSION = "1.1.0"
ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT_DIR / "public"

MAX_TARGET_LENGTH = 253
MAX_PORTS_PER_CHECK = 6
PING_TIMEOUT_SECONDS = 6
TCP_TIMEOUT_SECONDS = 1.5
ROUTE_TIMEOUT_SECONDS = 2

_HOSTNAME_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
_MAC_RE = re.compile(r"^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$")


class ValidationError(ValueError):
    """Raised when a user-supplied diagnostic parameter is invalid."""


def validate_target(value: object) -> str:
    """Validate an IPv4/IPv6 address or DNS hostname without shell metacharacters."""
    if not isinstance(value, str):
        raise ValidationError("Target must be text.")
    target = value.strip()
    if not target:
        raise ValidationError("Target is required.")
    if len(target) > MAX_TARGET_LENGTH:
        raise ValidationError("Target is too long.")
    if target.startswith("-") or any(ch.isspace() for ch in target):
        raise ValidationError("Target contains invalid characters.")

    try:
        ipaddress.ip_address(target)
        return target
    except ValueError:
        pass

    if target.endswith(".") or ".." in target:
        raise ValidationError("Target is not a valid IP address or hostname.")
    labels = target.split(".")
    if any(not _HOSTNAME_LABEL_RE.fullmatch(label) for label in labels):
        raise ValidationError("Target is not a valid IP address or hostname.")
    return target


def validate_port(value: object) -> int:
    """Validate a TCP/UDP port number."""
    if isinstance(value, bool):
        raise ValidationError("Port must be a number between 1 and 65535.")
    try:
        port = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError) as exc:
        raise ValidationError("Port must be a number between 1 and 65535.") from exc
    if not 1 <= port <= 65535:
        raise ValidationError("Port must be a number between 1 and 65535.")
    return port


def validate_ports(values: list[str]) -> list[int]:
    """Validate and de-duplicate a list of port strings."""
    if len(values) > MAX_PORTS_PER_CHECK:
        raise ValidationError(f"At most {MAX_PORTS_PER_CHECK} ports can be checked at once.")
    ports: list[int] = []
    for value in values:
        port = validate_port(value)
        if port not in ports:
            ports.append(port)
    return ports


def validate_mac(value: object) -> str:
    """Validate a colon-separated MAC address."""
    if not isinstance(value, str) or not _MAC_RE.fullmatch(value.strip()):
        raise ValidationError("MAC address must look like AA:BB:CC:DD:EE:FF.")
    return value.strip()


def _run_command(args: list[str], timeout: float) -> tuple[int, str, str]:
    try:
        completed = subprocess.run(
            args,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        return completed.returncode, completed.stdout or "", completed.stderr or ""
    except FileNotFoundError:
        return 127, "", f"{args[0]} command not found"
    except subprocess.TimeoutExpired:
        return 124, "", f"{args[0]} timed out"


def ping_target(target: str) -> dict:
    """Run a short, fixed, non-shell ping and return structured results."""
    transmitted = 2
    result = {
        "ok": False,
        "transmitted": transmitted,
        "received": 0,
        "loss_percent": 100.0,
        "rtt_ms": [],
        "avg_rtt_ms": None,
        "error": None,
    }

    if sys.platform == "darwin":
        args = ["ping", "-c", str(transmitted), "-W", "2000", target]
    else:
        args = ["ping", "-c", str(transmitted), "-W", "2", target]

    returncode, stdout, stderr = _run_command(args, PING_TIMEOUT_SECONDS)
    output = f"{stdout}\n{stderr}"

    rtts = [float(match) for match in re.findall(r"time[=<]\s*([0-9.]+)\s*ms", output)]
    loss_match = re.search(r"([0-9.]+)%\s+packet loss", output)
    received_match = re.search(r"(\d+)\s+received", output)

    if rtts:
        result["rtt_ms"] = rtts
        result["avg_rtt_ms"] = round(sum(rtts) / len(rtts), 2)
    if loss_match:
        result["loss_percent"] = float(loss_match.group(1))
    if received_match:
        result["received"] = int(received_match.group(1))
    elif returncode == 0:
        result["received"] = transmitted
        result["loss_percent"] = 0.0

    result["ok"] = returncode == 0 and result["received"] > 0
    if not result["ok"]:
        detail = (stderr or stdout).strip().splitlines()
        result["error"] = detail[-1][:200] if detail else "No reply"
    return result


def check_tcp(target: str, port: int) -> dict:
    """Attempt a TCP connection and return structured result."""
    result = {
        "port": port,
        "open": False,
        "latency_ms": None,
        "error": None,
    }
    started = time.monotonic()
    try:
        with socket.create_connection((target, port), timeout=TCP_TIMEOUT_SECONDS):
            result["latency_ms"] = round((time.monotonic() - started) * 1000, 2)
            result["open"] = True
    except OSError as exc:
        result["error"] = (exc.strerror or str(exc) or exc.__class__.__name__)[:160]
    return result


def route_to(target: str) -> dict:
    """Return the local route selected for a target, when the OS tool is available."""
    result = {"output": None, "error": None}
    if sys.platform == "darwin":
        args = ["route", "-n", "get", target]
    else:
        args = ["ip", "route", "get", target]
    returncode, stdout, stderr = _run_command(args, ROUTE_TIMEOUT_SECONDS)
    if returncode == 0 and stdout.strip():
        result["output"] = stdout.strip().splitlines()[0][:300]
    else:
        result["error"] = (stderr.strip() or "Route lookup failed")[:160]
    return result


def discover_interfaces() -> list[dict]:
    """List non-loopback IPv4 interfaces and addresses (best effort)."""
    interfaces: list[dict] = []
    try:
        completed = subprocess.run(
            ["ip", "-j", "-4", "addr", "show"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        if completed.returncode == 0 and completed.stdout.strip():
            for item in json.loads(completed.stdout):
                ifname = item.get("ifname")
                if not ifname or ifname == "lo":
                    continue
                for addr in item.get("addr_info", []):
                    if addr.get("family") == "inet" and addr.get("local"):
                        interfaces.append(
                            {
                                "name": ifname,
                                "address": addr["local"],
                                "prefixlen": addr.get("prefixlen"),
                                "state": item.get("operstate", "UNKNOWN"),
                            }
                        )
    except (OSError, ValueError, subprocess.SubprocessError):
        pass

    if not interfaces:
        try:
            for address in socket.gethostbyname_ex(socket.gethostname())[2]:
                if not address.startswith("127."):
                    interfaces.append(
                        {
                            "name": "hostname",
                            "address": address,
                            "prefixlen": None,
                            "state": "UNKNOWN",
                        }
                    )
        except OSError:
            pass

    # Remove duplicates and show likely LAN addresses first.
    seen: set[str] = set()
    unique: list[dict] = []
    for iface in interfaces:
        if iface["address"] not in seen:
            seen.add(iface["address"])
            unique.append(iface)

    def priority(iface: dict) -> tuple[int, int, str]:
        try:
            address = ipaddress.ip_address(iface["address"])
        except ValueError:
            return (7, 0, iface["address"])
        if address.is_loopback:
            return (6, 0, iface["address"])
        if address.is_link_local:
            return (5, 0, iface["address"])
        if not address.is_global:
            # Prefer non-public LAN/CGNAT addresses without hardcoding any
            # private subnet literal in this public repository.
            return (0, int(address), iface["address"])
        return (4, int(address), iface["address"])

    unique.sort(key=priority)
    return unique


def check_target(target: str, ports: list[int]) -> dict:
    """Run ping, optional TCP checks, and route lookup in parallel."""
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(1 + len(ports) + 1, 8)) as pool:
        ping_future = pool.submit(ping_target, target)
        route_future = pool.submit(route_to, target)
        tcp_futures = [(port, pool.submit(check_tcp, target, port)) for port in ports]

        ping_result = ping_future.result()
        route_result = route_future.result()
        tcp_results = [future.result() for _, future in tcp_futures]

    return {
        "ok": ping_result["ok"],
        "target": target,
        "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "ping": ping_result,
        "tcp": tcp_results,
        "route": route_result,
    }


class PortalServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class PortalHandler(SimpleHTTPRequestHandler):
    server_version = f"MimosaPtPPortal/{APP_VERSION}"
    sys_version = ""
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Permissions-Policy",
            "geolocation=(), microphone=(), camera=(), payment=()",
        )
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self'; "
            "img-src 'self' data:; connect-src 'self'; base-uri 'none'; "
            "frame-ancestors 'none'; form-action 'none'",
        )
        if urlparse(self.path).path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def _send_json(self, payload: dict, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def list_directory(self, path: str):  # noqa: ANN001 - match base signature
        self.send_error(HTTPStatus.NOT_FOUND, "File not found")
        return None

    def do_GET(self) -> None:  # noqa: N802 - stdlib naming
        parsed = urlparse(self.path)

        if parsed.path.startswith("/api/"):
            self._handle_api(parsed)
            return

        if parsed.path.startswith("/."):
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        super().do_GET()

    def do_HEAD(self) -> None:  # noqa: N802 - stdlib naming
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self._handle_api(parsed)
            return
        super().do_HEAD()

    def do_POST(self) -> None:  # noqa: N802 - stdlib naming
        if urlparse(self.path).path.startswith("/api/"):
            self._send_json(
                {"ok": False, "error": "This API is read-only; use GET requests."},
                HTTPStatus.METHOD_NOT_ALLOWED,
            )
            return
        self.send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Method not allowed")

    def _handle_api(self, parsed) -> None:  # noqa: ANN001
        path = parsed.path
        try:
            if path == "/api/health":
                self._send_json(
                    {
                        "ok": True,
                        "status": "ok",
                        "service": APP_NAME,
                        "version": APP_VERSION,
                        "backend": True,
                    }
                )
                return

            if path == "/api/info":
                port = self.server.server_address[1]
                interfaces = discover_interfaces()
                urls = [f"http://{iface['address']}:{port}/" for iface in interfaces]
                self._send_json(
                    {
                        "ok": True,
                        "service": APP_NAME,
                        "version": APP_VERSION,
                        "portal_port": port,
                        "interfaces": interfaces,
                        "urls": urls,
                    }
                )
                return

            if path == "/api/check":
                query = parse_qs(parsed.query, keep_blank_values=True)
                target = validate_target(query.get("host", [""])[0])
                raw_ports = []
                for value in query.get("ports", []):
                    raw_ports.extend(part.strip() for part in value.split(",") if part.strip())
                if not raw_ports and query.get("port"):
                    for value in query.get("port", []):
                        raw_ports.extend(
                            part.strip() for part in value.split(",") if part.strip()
                        )
                ports = validate_ports(raw_ports)
                result = check_target(target, ports)
                self._send_json(result)
                return

            self._send_json(
                {"ok": False, "error": "Unknown API endpoint."},
                HTTPStatus.NOT_FOUND,
            )
        except ValidationError as exc:
            self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
        except Exception as exc:  # pragma: no cover - defensive API guard
            self.log_error("API error: %s", exc)
            self._send_json(
                {"ok": False, "error": "Internal diagnostics error."},
                HTTPStatus.INTERNAL_SERVER_ERROR,
            )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Serve the Mimosa C6x PtP Setup Portal on a local IP and port.",
    )
    parser.add_argument(
        "--host",
        default=os.environ.get("PORTAL_HOST", "0.0.0.0"),
        help="Bind address (default: 0.0.0.0, reachable on the LAN). Use 127.0.0.1 for local only.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("PORTAL_PORT", "8080")),
        help="TCP port to listen on (default: 8080).",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {APP_VERSION}")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not 1 <= args.port <= 65535:
        print("error: --port must be between 1 and 65535", file=sys.stderr)
        return 2
    if not PUBLIC_DIR.is_dir():
        print(f"error: web assets directory not found: {PUBLIC_DIR}", file=sys.stderr)
        return 2
    if not (PUBLIC_DIR / "index.html").is_file():
        print(f"error: website index not found: {PUBLIC_DIR / 'index.html'}", file=sys.stderr)
        return 2

    try:
        server = PortalServer((args.host, args.port), PortalHandler)
    except OSError as exc:
        print(f"error: could not bind {args.host}:{args.port}: {exc}", file=sys.stderr)
        return 1

    actual_port = server.server_address[1]
    print("Mimosa C6x PtP Setup Portal")
    print(f"  Local:   http://127.0.0.1:{actual_port}/")
    for iface in discover_interfaces():
        print(f"  Network: http://{iface['address']}:{actual_port}/  ({iface['name']})")
    if args.host in ("0.0.0.0", "::"):
        print("  Open the Network URL from either side of the PtP link (trusted LAN only).")
    print("  Press Ctrl+C to stop.")
    sys.stdout.flush()

    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        print("\nStopping portal.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
