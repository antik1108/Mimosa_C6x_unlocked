# Mimosa C6x PtP Setup Portal (`website/`)

Static setup portal plus optional zero-dependency Python diagnostics backend
for planning, configuring, and checking a Mimosa C6x point-to-point link from
either side.

## Use it without a manual server (recommended)

Deploy the static files and read-only CGI to an OpenWrt router; LuCI is not
modified:

```bash
./scripts/deploy_router_portal.sh <router-ip>
```

Then open:

```text
http://<router-lan-ip>/ptp/
```

The router's existing `uhttpd` serves `/www/ptp/` and executes
`/cgi-bin/ptp-check` for live ping/TCP/route checks. See
[`../docs/web-portal.md`](../docs/web-portal.md) for endpoints, security, and
troubleshooting.

## Static hosted mode

GitHub Pages publishes `website/public/` via
[`../.github/workflows/pages.yml`](../.github/workflows/pages.yml). Planning,
validation, and plan downloads work; live checks show offline by design.

## Optional local server

```bash
./scripts/run_portal.sh
# or
python3 website/server.py --host 0.0.0.0 --port 8080
```

Open the printed `http://<host-ip>:8080/` URL on a trusted LAN only. The portal
never asks for, stores, or transmits passwords, PSKs, or private keys. Default
values use RFC 5737 documentation addresses and contain no real MACs.

## Test

```bash
python3 -m unittest discover -s tests -v
./scripts/check_public_repo.sh
```
