# Web Portal Guide

The Mimosa C6x PtP Setup Portal is a static three-file web app plus an
optional read-only diagnostics backend. It is designed for a trusted LAN and
never asks for, stores, or transmits passwords, PSKs, WireGuard private keys,
or raw radio configs.

## 1. No-manual-start mode (recommended): router-hosted

OpenWrt `uhttpd` already serves `/www` on the router LAN and supports CGI under
`/cgi-bin`. Deploy the portal once and use it from either side of the PtP
link:

```bash
./scripts/deploy_router_portal.sh <router-ip> [ssh-user]
```

- Copies `website/public/` to `/www/ptp/` on the router's persistent overlay.
- Installs [`scripts/router/ptp-check.cgi`](../scripts/router/ptp-check.cgi) as
  `/www/cgi-bin/ptp-check` (mode 0755).
- Reloads `uhttpd`; LuCI, `/www/index.html`, and router UCI config remain
  untouched.
- Prompts for SSH authentication via normal SSH mechanisms (keys/password).
  Credentials are never stored in the script or repo. If a non-default SSH
  host-key policy is needed, pass standard SSH options through
  `ROUTER_SSH_KNOWN_HOSTS` and `ROUTER_SSH_STRICT_HOST_KEY_CHECKING`.

Open:

```text
http://<router-lan-ip>/ptp/
```

In the verified lab the portal was installed on both the TX and RX OpenWrt
routers and opened from the receiver side. The UI auto-detects:
- local Python server mode (`/api/*`) when served by `website/server.py`,
- router CGI mode (`/cgi-bin/ptp-check?action=*`) when served by `uhttpd`,
- static mode (planning only, live checks disabled) on GitHub Pages or any
  other static host.

### Router CGI endpoints (read-only, GET only)

Base URL: `/cgi-bin/ptp-check`

| Query | Purpose |
| --- | --- |
| `?action=health` | `{"ok":true,"status":"ok",...,"backend_kind":"router-cgi"}` |
| `?action=info` | Service version and detected portal URL |
| `?action=check&host=<ip-or-host>&ports=80,443` | Ping (2 packets), up to 6 TCP connect probes via `curl`, and `ip route get` |

Security properties of the CGI:

- GET/HEAD only; non-GET returns HTTP 405 JSON error.
- `host` must be a valid IPv4 address or DNS hostname; leading `-`, spaces,
  shell metacharacters, `..`, and overlong names are rejected.
- `ports` must be 1–65535, comma-separated, at most six entries.
- No shell evaluation of request data; commands are fixed (`ping`, `curl`,
  `ip route get`).
- JSON-only output with `Cache-Control: no-store`, `nosniff`, and
  `Referrer-Policy: no-referrer`.
- No writes, no credentials, no configuration changes, no LuCI modification.

The CGI requires tools present on standard OpenWrt images: `sh`, `ping`,
`curl`, `ip`, `sed`, `awk`, `grep`. The verified routers had all of them.

### Test the router-hosted copy

```bash
curl -s http://<router-lan-ip>/cgi-bin/ptp-check?action=health
curl -s 'http://<router-lan-ip>/cgi-bin/ptp-check?action=info'
curl -s 'http://<router-lan-ip>/cgi-bin/ptp-check?action=check&host=192.0.2.240&ports=443'
curl -s -o /dev/null -w '%{http_code}\n' http://<router-lan-ip>/ptp/
# Confirm LuCI still works at its normal path:
curl -s -o /dev/null -w '%{http_code}\n' http://<router-lan-ip>/cgi-bin/luci/
```

Replace `192.0.2.240` with a target from your local notes.

## 2. Static hosted mode (GitHub Pages)

The GitHub Actions workflow at
[`.github/workflows/pages.yml`](../.github/workflows/pages.yml) publishes
`website/public/` to GitHub Pages. The static copy supports:

- overview and field guide,
- setup wizard and IP-plan validation,
- generated Markdown and JSON plan download,
- local WPA2 passphrase generator (browser only; never stored/sent).

Live ping/TCP/route checks are intentionally unavailable on a static host. When
the page is served from Pages, the portal shows **“Static mode — live checks
offline”** and keeps the planning tools usable. For live checks use the
router-hosted copy above or the optional local Python backend.

## 3. Optional local Python server

The local backend is zero-dependency Python 3 and serves the same static files
plus `/api/health`, `/api/info`, and `/api/check`:

```bash
./scripts/run_portal.sh
# or
python3 website/server.py --host 0.0.0.0 --port 8080
```

Open the printed `http://<host-ip>:8080/` URL from either side of the PtP path.
Use `--host 127.0.0.1` for local-only access. It is read-only and shows
interfaces/URLs detected on the chosen host.

Example API calls (replace target with your local address; documentation
address shown):

```bash
curl -s http://127.0.0.1:8080/api/health
curl -s 'http://127.0.0.1:8080/api/check?host=192.0.2.240&ports=80,443'
```

Responses include `ping`, `tcp`, and `route` sections; POST to `/api/*`
returns HTTP 405 because the API is read-only.

## 4. Portal features

- **Wizard:** site name, router type (OpenWrt/generic/direct host), TX LAN
  plan, DHCP pool, radio management IPs (placeholders; MACs optional), safe RF
  defaults (`20 MHz`, `5520 MHz`, ch `104`, `-10 dBm`, country `IN`), optional
  WireGuard placeholders.
- **Validation:** catches subnet mismatch, duplicate IPs, statics inside DHCP
  pool, invalid MAC format, unsafe TX power, bad ports/endpoints.
- **Plan output:** Markdown and JSON with **no secrets**; includes both TX and
  RX router steps, physical wiring, radio steps, verification, and
  troubleshooting.
- **Live checks:** pings and TCP-probes router, both radios, receiver-side
  host, and internet (from the router CGI or local server).
- **PSK helper:** generates a random passphrase in the browser tab only; not
  saved to `localStorage`, not sent to any backend, not included in plans.

Defaults in the public repo use RFC 5737 documentation addresses
(`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`) and no real MACs. Real
wizard values are saved only in the browser's local storage on the trusted
device.

## 5. Security notes

- Trusted LAN only; never expose the portal, CGI, LuCI, or SSH to the WAN.
- Credentials/PSKs/private keys are never requested or stored.
- Only placeholder MAC `AA:BB:CC:DD:EE:FF` appears in public examples.
- The router-hosted copy does not modify LuCI or router configuration.
- The CGI diagnostics endpoint is read-only and validates all input.
- Sanitize any logs before sharing; do not commit raw radio/router exports.

## 6. Tests

```bash
python3 -m unittest discover -s tests -v
./scripts/check_public_repo.sh
```

The test suite covers validation, static serving, API behavior, security
headers, router CGI behavior, and public-repo hygiene (no RFC 1918 IP literals,
only placeholder MACs, no private keys, required assets present).
