# Setup Runbook — Mimosa C6x + Two OpenWrt Routers

This runbook describes the verified TX/RX design:

- **TX side (sender):** upstream router → TX OpenWrt router → TX PoE
  injector → TX C6x (PtP AP).
- **RX side (receiver):** RX C6x (PtP client) → RX PoE injector → RX OpenWrt
  router WAN; RX router LAN serves receiver-side wired and Wi-Fi clients.

> **Secrets and private data:** never paste passwords, WPA2 PSKs, WireGuard
> private keys, raw radio config exports, real MACs, or private/runtime IP
> addresses into this repository. Use your own local notes outside Git. The
> examples below use placeholders or RFC 5737 documentation addresses only.

## 1. Prerequisites

- Two Mimosa C6x radios with antennas attached, PoE injectors, and Ethernet
  cables.
- Two OpenWrt routers (the verified lab used OpenWrt 25.12.7):
  - TX router: LAN + WAN + optional Wi-Fi.
  - RX router: WAN + LAN + optional 2.4/5 GHz Wi-Fi.
- Owner-provided credentials for:
  - both Mimosa radio Web UIs (HTTPS; self-signed certificate expected),
  - both OpenWrt routers (SSH/LuCI),
  - upstream network access,
  - each router's Wi-Fi SSID/passphrase, and
  - the PtP SSID/passphrase (same on both C6x radios).
- A workstation with `bash`, `curl`, `ip`, `ping`, and optionally `iperf3`.
- A trusted LAN only. Do not expose management services to the WAN/internet.

## 2. Safety and wiring first

1. Attach antennas to both C6x radios **before** applying power or enabling RF.
2. Keep the RF bench baseline fixed:
   - 5 GHz, **20 MHz**, **5520 MHz**, primary channel **104**,
   - TX power **-10 dBm** conducted, auto-power off,
   - country/regulatory region **`IN`**.
3. Wire the Ethernet path exactly as below (see
   [`topology-and-ip-plan.md`](topology-and-ip-plan.md) for the diagram):

```text
Upstream router LAN ── Ethernet ── TX OpenWrt router WAN
TX OpenWrt router LAN ── Ethernet ── TX PoE injector DATA/LAN
TX PoE injector PoE ── Ethernet+PoE ── TX C6x Ethernet/PoE
TX C6x AP ))) 5 GHz PtP RF ((( RX C6x client
RX PoE injector PoE ── Ethernet+PoE ── RX C6x Ethernet/PoE
RX PoE injector DATA/LAN ── Ethernet ── RX OpenWrt router WAN
RX OpenWrt router LAN ── Ethernet ── receiver-side workstation/clients
```

4. Never connect the RX LAN segment back into the TX LAN switch/router while
   the PtP link is associated; that creates a Layer-2 loop.

## 3. Plan the IP addresses (local notes only)

Work out and keep these in private local notes; use placeholders in shared
docs.

| Purpose | Placeholder | Planning rule |
| --- | --- | --- |
| TX router LAN gateway | `<TX_LAN_IP>` | Unique private subnet A; router uses `.1` |
| TX DHCP pool | `<TX_DHCP_START>`–`<TX_DHCP_END>` | Statics/reservations outside the pool |
| TX C6x management | `<TX_RADIO_IP>` | Static in subnet A |
| RX C6x management | `<RX_RADIO_IP>` | Static in subnet A, unique, outside pool |
| RX router WAN | `<RX_ROUTER_WAN_IP>` | DHCP from TX router over PtP |
| RX router LAN gateway | `<RX_LAN_IP>` | Different private subnet B; router uses `.1` |
| RX DHCP pool | `<RX_DHCP_START>`–`<RX_DHCP_END>` | Serves RX wired/Wi-Fi clients |
| Optional WireGuard | `<WG_ROUTER_IP>` ↔ `<WG_CLIENT_IP>` | Overlay private subnet; local keys only |

Rules:

- Subnet A (TX) and subnet B (RX) must not overlap.
- Both C6x management addresses live on subnet A (the PtP link bridges L2 to
  the RX radio side). Do not give a radio the router gateway address.
- RX router WAN receives DHCP from the TX router; do not assign a static
  address that collides with the TX pool or radio statics.
- Keep all radio/router management on LAN; no WAN admin exposure.

## 4. Configure the Mimosa C6x radios

Perform one radio at a time. At first, connect only the radio being configured
(or isolate the two sides) to avoid duplicate management addresses.

### 4.1 TX C6x (PtP AP / Sender)

1. Connect a laptop to the TX PoE injector **DATA/LAN** port (or through the
   TX router LAN once it is ready). Confirm link and PoE to the radio.
2. Open the radio HTTPS Web UI using the owner-provided management address and
   credentials. Accept/verify the self-signed certificate only on the trusted
   LAN.
3. Set the management address to `<TX_RADIO_IP>` with the subnet A mask. Do
   not configure a default gateway on the radio (local management only).
   If the firmware supports add-new-address-then-remove-old, use that order so
   you do not lock yourself out. Reconnect to the new address and confirm the
   old/default address no longer answers.
4. Set wireless/PtP settings:
   - device mode: AP / Sender,
   - link mode: point-to-point,
   - SSID/PtP passphrase: owner-provided values (same on both radios),
   - WPA2 security,
   - country `IN`,
   - channel width `20 MHz`, frequency `5520 MHz`, primary channel `104`,
   - manual TX power `-10 dBm`, auto-power off.
5. Save/apply and reboot the radio. Reconnect to `<TX_RADIO_IP>` and confirm
   the settings persisted.

### 4.2 RX C6x (PtP Client / Receiver)

1. Connect a laptop to the RX PoE injector **DATA/LAN** port only.
2. Open the RX radio HTTPS Web UI using its owner-provided management address.
3. Set management address to `<RX_RADIO_IP>` with the subnet A mask; no
   default gateway on the radio. Confirm the new address responds and the old
   address is gone.
4. Set wireless/PtP settings:
   - device mode: client / STA,
   - link mode: point-to-point,
   - SSID and WPA2 passphrase: identical to TX,
   - channel: follow the TX AP (do not force a conflicting channel),
   - country `IN`, `20 MHz`, TX power `-10 dBm`, antennas attached.
5. Save/apply and reboot. Reconnect and verify association:
   - TX radio UI reports **1 associated client**,
   - RX radio UI shows the TX peer / association,
   - live channel is `20 MHz`, `5520 MHz`, ch `104` on both sides,
   - TX power remains at the safe `-10 dBm` baseline.

## 5. Configure the TX OpenWrt router

Use [`templates/openwrt/tx/`](../templates/openwrt/tx/) as a starting point;
replace all placeholders locally and never commit the filled files.

1. Back up `/etc/config/network`, `/etc/config/dhcp`, `/etc/config/wireless`,
   and `/etc/config/firewall` on the router.
2. **WAN:** connect the upstream router/network. Configure DHCP (or static if
   required), verify default route/DNS/internet works. Keep NAT/masquerade
   enabled on WAN and `lan → wan` forwarding active.
3. **LAN:** set static gateway `<TX_LAN_IP>` with the subnet A mask.
4. **DHCP/DNS:** enable the DHCP pool `<TX_DHCP_START>`–`<TX_DHCP_END>` and add
   reservations:
   - `<TX_RADIO_IP>` ↔ TX C6x MAC,
   - `<RX_RADIO_IP>` ↔ RX C6x MAC,
   - plus any fixed TX-side workstation.
   Use 12 h leases if consistent with your setup.
5. **Wi-Fi (optional but verified):** configure 2.4 GHz and 5 GHz WPA2 SSIDs
   (owner-provided names and passphrase, not committed), bridged to `lan`.
   The verified lab restored the TX router Wi-Fi to its owner-provided 2.4 GHz
   and 5 GHz WPA2 SSIDs and confirmed both bands join with DHCP, DNS, internet,
   and PtP reachability.
6. Apply/reboot. Reconnect on the new LAN address and verify WAN internet,
   LAN/DHCP, and both radios respond.

## 6. Configure the RX OpenWrt router

Use [`templates/openwrt/rx/`](../templates/openwrt/rx/) as a starting point.
The RX router is a separate routed/NAT gateway; it must not share the TX LAN
subnet.

1. Connect a laptop to the RX router **LAN** port (not the WAN port) for
   initial setup. Back up its `/etc/config/*`.
2. **WAN:** connect the RX router WAN port to the RX PoE injector **DATA/LAN**
   port. Configure WAN as DHCP client. It should receive an address from the
   TX router through the transparent PtP bridge.
3. **LAN:** set static gateway `<RX_LAN_IP>` with subnet B mask (different from
   subnet A). Keep this `.1` unique to the RX LAN.
4. **DHCP/DNS:** enable the RX DHCP pool `<RX_DHCP_START>`–`<RX_DHCP_END>` with
   a suitable lease time (for example 12 h). Optionally reserve a fixed IP for
   the wired workstation.
5. **Firewall/NAT:** enable WAN masquerade and `lan → wan` forwarding. Default
   WAN input reject; keep SSH/LuCI/portal on LAN only.
6. **Wi-Fi:** configure 2.4 GHz and 5 GHz WPA2 SSIDs (owner-provided names and
   key, not committed), bridged to RX `lan`. The verified lab enabled both
   bands and validated them from a client.
7. Apply/reboot. Reconnect from the RX LAN side.

## 7. Deploy the no-manual-start portal

The portal is embedded in OpenWrt `uhttpd` so no laptop server is required:

```bash
./scripts/deploy_router_portal.sh <router-ip>
```

Run it for the TX router (recommended) and optionally the RX router. It:

- copies `website/public/` to `/www/ptp/`,
- installs the read-only CGI at `/www/cgi-bin/ptp-check`,
- reloads `uhttpd`,
- leaves LuCI, `/www/index.html`, and UCI configuration untouched.

Open from either side of the link:

```text
http://<TX_LAN_IP>/ptp/
http://<RX_LAN_IP>/ptp/
```

Confirm from a browser and shell:

- the portal loads and live-checks/custom-checks are enabled;
- `/cgi-bin/ptp-check?action=health` returns `"ok": true`;
- `/cgi-bin/ptp-check?action=check&host=<target>&ports=443` returns JSON;
- LuCI still opens normally at `/cgi-bin/luci/` and `/` is unchanged.

See [`web-portal.md`](web-portal.md) for endpoints, static/GitHub Pages mode,
and the local server option.

## 8. Verify end-to-end

Run these checks and store only sanitized results in Git.

### 8.1 On the RX wired workstation

1. Confirm the workstation got a lease from the RX router pool and its gateway
   is `<RX_LAN_IP>`.
2. `ping <RX_LAN_IP>` (RX router LAN), `<TX_RADIO_IP>`, `<RX_RADIO_IP>`, and
   `<TX_LAN_IP>`.
3. `curl -kI https://<TX_RADIO_IP>/` and `curl -kI https://<RX_RADIO_IP>/`
   (self-signed radios; verify HTTP 200/reachability only).
4. Confirm DNS and internet (for example `ping 1.1.1.1` and an HTTPS request).
5. Run preflight with your local targets:

```bash
./scripts/preflight_check.sh <target-ip>
```

### 8.2 On both RX router Wi-Fi bands

1. Join the RX router 2.4 GHz SSID; verify DHCP from RX router, DNS,
   internet HTTPS, and reachability to both C6x radios and TX router.
2. Repeat for the 5 GHz RX SSID.

### 8.3 On both TX router Wi-Fi bands

1. Join the TX router 2.4 GHz SSID; verify DHCP from TX router, gateway/DNS,
   internet, and reachability across the PtP link to both C6x radios and the RX
   side as expected.
2. Repeat for the 5 GHz TX SSID.

### 8.4 RF and throughput

1. On both radio UIs, confirm association, `20 MHz`, `5520 MHz`/ch `104`,
   `-10 dBm`, country `IN`, antennas present.
2. Optional iperf3 (run on hosts, not on the radios):

```bash
# Receiver-side host:
./scripts/bench_iperf3.sh server --role receiver

# Sender-side host/router:
./scripts/bench_iperf3.sh client <rx-host-ip> --role sender --duration 10
./scripts/bench_iperf3.sh client <rx-host-ip> --role sender --duration 10 --reverse
```

In the verified low-power bench setup, TCP throughput was roughly
`20.7 Mbit/s` forward and `10.9 Mbit/s` reverse. Treat these as reference
numbers, not guarantees.

## 9. Verified lab result summary (sanitized)

- TX router Wi-Fi restored to its owner-provided 2.4 GHz and 5 GHz WPA2 SSIDs;
  both bands verified with DHCP/DNS/internet/PtP reachability.
- RX OpenWrt router configured with WAN DHCP from TX router, separate LAN
  subnet, DHCP/NAT/forwarding, and both owner-provided WPA2 SSIDs enabled.
- RX wired workstation received DHCP from RX router; RX Wi-Fi clients received
  DHCP from RX router and reached internet/DNS plus both C6x radios and the TX
  router across the PtP path.
- Router-embedded portal + read-only CGI deployed on TX and RX routers;
  verified from the RX side, with LuCI untouched.
- See [`logs/example-preflight.txt`](../logs/example-preflight.txt) and
  [`logs/example-verification.md`](../logs/example-verification.md) for
  sanitized example captures (placeholders only).

## 10. Rollback and recovery

- **Router misconfiguration:** restore the pre-change backup from
  `/root/*.backup` or use OpenWrt failsafe; reconnect on a known LAN port.
- **Radio management IP mistake:** connect a laptop directly to that radio's
  PoE injector DATA/LAN port, set a temporary laptop IP in the same subnet,
  and use the radio's recovery/reset procedure if needed. Never guess
  credentials; use owner-provided access.
- **Loop/outage:** disconnect the RX LAN from any TX-side switch immediately,
  restore the proper RX router WAN-only connection, then re-test.
- **Portal issue:** remove `/www/ptp` and `/www/cgi-bin/ptp-check` to return
  `uhttpd` to its previous state. LuCI and router config are untouched by the
  portal deployment.

## 11. Troubleshooting quick table

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| TX/RX radio not reachable | Wrong management IP/mask, wrong injector port, or host on wrong subnet | Check wiring (`DATA/LAN` vs `PoE`), set local host in correct subnet, run `preflight_check.sh <target>` |
| Radios won't associate | Mismatched SSID/PSK, AP vs client mode, channel width/frequency, or country | Use identical WPA2 PSK/SSID, AP mode on TX, client mode on RX, `20 MHz`/`5520`/ch `104`/`IN`, antennas attached |
| RX router WAN has no address | RX router WAN not connected to RX injector DATA/LAN, or TX DHCP/radio link down | Verify E4/E5 path, TX DHCP pool, PtP association, and TX router WAN |
| RX clients lack internet | RX router NAT/masquerade or forwarding missing, DNS wrong, or client gateway wrong | Enable WAN masquerade + `lan → wan`, verify DNS and DHCP gateway = `<RX_LAN_IP>` |
| Duplicate/subnet conflict | TX LAN and RX LAN overlap or `.1` used twice | Use distinct subnets A and B; keep `br-lan` `.1` only on each router's own LAN |
| Intermittent/broadcast storm | Layer-2 loop between TX/RX LAN | Disconnect RX LAN from TX switch; connect only via RX router WAN |
| Portal live checks offline | Opened static Pages copy, or portal/CGI missing | Use router-hosted `/ptp/` or local server; confirm `/www/cgi-bin/ptp-check` |
| Slow throughput | High TX power/bench overload, wrong channel, poor alignment, or direction asymmetry | Keep `-10 dBm`, `20 MHz`, ch `104`; check antennas; compare forward/reverse iperf3 |
