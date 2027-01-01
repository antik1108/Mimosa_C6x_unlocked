# Mimosa C6x PtP + OpenWrt

Beginner-friendly field guide, sanitized configuration templates, and a
no-manual-start setup portal for a **Mimosa C6x point-to-point (PtP) link**
between two **OpenWrt routers**.

> **Public-repository rule:** this repository contains **no** passwords,
> WPA/WPA2 passphrases, WireGuard private keys, raw radio exports, real MAC
> addresses, or RFC 1918 private IP addresses. Examples use placeholders or
> RFC 5737 documentation addresses (`192.0.2.0/24`, `198.51.100.0/24`,
> `203.0.113.0/24`). Put your real values in local notes or on the devices.

---

## 1. What is in this repository

- **Router-embedded setup portal** served directly by OpenWrt (`uhttpd`) at
  `http://<router-lan-ip>/ptp/` — no laptop server needed. LuCI is left
  untouched.
- **Optional static/GitHub Pages copy** of the same portal for planning and
  config generation without any server.
- **Sanitized OpenWrt UCI templates** for both TX (sender-side) and RX
  (receiver-side) routers in [`templates/openwrt/`](templates/openwrt/).
- **Topology diagrams**: Mermaid diagram in Markdown plus
  [`docs/architecture.svg`](docs/architecture.svg) and
  [`docs/architecture.png`](docs/architecture.png).
- **Field guides**:
  - [`docs/topology-and-ip-plan.md`](docs/topology-and-ip-plan.md) — wiring, port map, IP plan, RF settings.
  - [`docs/setup-runbook.md`](docs/setup-runbook.md) — step-by-step commissioning and verification.
  - [`docs/web-portal.md`](docs/web-portal.md) — router-hosted and static portal guide.
  - [`docs/security-checklist.md`](docs/security-checklist.md) — pre-commit and public-release audit.
- **Read-only helper scripts**:
  - [`scripts/preflight_check.sh`](scripts/preflight_check.sh) — ping/TCP/HTTP preflight.
  - [`scripts/bench_iperf3.sh`](scripts/bench_iperf3.sh) — repeatable iperf3 wrapper.
  - [`scripts/deploy_router_portal.sh`](scripts/deploy_router_portal.sh) — installs the portal and CGI diagnostics on OpenWrt.
  - [`scripts/check_public_repo.sh`](scripts/check_public_repo.sh) — local hygiene scan.

---

## 2. Verified owner-lab state (2027-01-02)

The deployment was validated live end-to-end. Live management addresses,
SSIDs, MACs, and keys are intentionally **not** written into this public
repository; a separate private local note records the exact values.

| Device / endpoint | Role | Verified state |
| --- | --- | --- |
| **TX OpenWrt router** (sender side) | Internet gateway, TX LAN DHCP/DNS/NAT, router Wi-Fi AP | OpenWrt 25.12.7; WAN DHCP behind the upstream router; LAN is a private `/24`; `lan → wan` forwarding + WAN masquerade active; router Wi-Fi **restored** to its owner-provided 2.4 GHz and 5 GHz WPA2 SSIDs (both bands joined, DHCP/DNS/internet/PtP reachable); router-hosted portal + CGI live; LuCI untouched |
| **TX Mimosa C6x** | PtP AP / Sender | Static management IP on the TX LAN; RF-associated; fixed safe RF baseline; management HTTPS reachable over the PtP link |
| **RX Mimosa C6x** | PtP Client / Receiver | Static management IP on the TX LAN management plane (reachable through the transparent PtP bridge and RX router); associated to the TX radio; fixed safe RF baseline |
| **RX OpenWrt router** (receiver side) | Client gateway/NAT/DHCP/Wi-Fi AP | OpenWrt 25.12.7 (JioRouter AX6000 class); WAN is DHCP from the TX router across the PtP link; LAN is a **different** private `/24`; DHCP pool, NAT/masquerade, `lan → wan` forwarding active; two owner-provided WPA2 SSIDs enabled (2.4 GHz & 5 GHz); router-hosted portal + CGI live |
| **TX PoE injector** | Powers/data to TX C6x | PoE port → TX C6x; DATA/LAN port → TX router LAN |
| **RX PoE injector** | Powers/data to RX C6x | PoE port → RX C6x; DATA/LAN port → RX router WAN |
| **Receiver-side workstation** | Wired/Wi-Fi client on RX LAN | Received DHCP from RX router over wired Ethernet; both RX router Wi-Fi bands verified with DHCP, DNS, internet HTTPS, and reachability to TX router and both C6x radios |
| **PtP RF link** | Transparent Layer-2 bridge | SSID/WPA2 shared by both radios (key outside repo); **20 MHz**, **5520 MHz / channel 104**, **-10 dBm**, country **`IN`**, antennas attached |

**Actual TX/RX management IP addresses** are verified and stored only in the
owner's private local notes, not in Git. In the rest of this guide they are
written as `<TX_LAN_IP>`, `<RX_LAN_IP>`, `<TX_RADIO_IP>`, and `<RX_RADIO_IP>`.
The lab design is:

- TX router LAN gateway: `<TX_LAN_IP>` (private `/24`).
- TX C6x management: `<TX_RADIO_IP>` on the TX LAN, outside the DHCP pool.
- RX C6x management: `<RX_RADIO_IP>` on the TX LAN, outside the DHCP pool.
- RX router WAN: DHCP client of the TX router (same L2 path as the RX C6x).
- RX router LAN gateway: `<RX_LAN_IP>` (a **separate** private `/24`, `.1` as gateway).
- Receiver-side clients: DHCP from the RX router LAN pool.

> **Correction to older notes:** the sender-side router Wi-Fi was restored to
> its owner-provided SSIDs (not receiver-style SSID names). The receiver side
> has its **own** OpenWrt router; the two routers must never share the same
> LAN subnet or be bridged into one Layer-2 domain while the PtP link is
> associated.

---

## 3. Quick start — open the portal with no manual server

Once installed on a router, the portal is always available at:

```text
http://<router-lan-ip>/ptp/
```

Deploy it once from a machine that can reach the router over SSH (the script
prompts for SSH authentication and never stores credentials):

```bash
./scripts/deploy_router_portal.sh <router-ip>
# Example with a documentation address (replace with your router):
# ./scripts/deploy_router_portal.sh 192.0.2.1
```

What it installs:

- `/www/ptp/` — static portal (`index.html`, `app.js`, `styles.css`, favicon).
- `/www/cgi-bin/ptp-check` — read-only diagnostics CGI (`health`, `info`, `check`).

It does **not** modify LuCI, `/www/index.html`, or router UCI configuration.
The portal works from either side of the PtP link. The same deployment was
applied to both the TX and RX OpenWrt routers in the verified lab.

**Static / GitHub Pages mode:** the repository includes a Pages workflow that
publishes `website/public/`. The hosted copy is fully usable for planning,
validation, and downloading the setup plan; live ping/TCP/route checks need
the router-hosted CGI or the optional local Python server.

**Optional local server** (not required):

```bash
python3 website/server.py --host 0.0.0.0 --port 8080
# or
./scripts/run_portal.sh
```

Open the printed `http://<host-ip>:8080/` URL from either side of the link.
Use a trusted LAN only; never expose the portal or LuCI to the internet.

---

## 4. Architecture and cabling

```mermaid
graph LR
  U["Upstream router / internet"] ---|"Ethernet 1: upstream LAN → TX router WAN"| TXR["TX OpenWrt router<br/>LAN subnet A · WAN DHCP · NAT · Wi-Fi AP"]
  TXR ---|"Ethernet 2: TX router LAN → TX PoE DATA/LAN"| TXP["TX PoE injector"]
  TXP ---|"Ethernet 3 + PoE: PoE → TX C6x Ethernet/PoE"| TXRADIO["TX Mimosa C6x<br/>PtP AP / Sender"]
  TXRADIO -.->|"5 GHz PtP RF<br/>20 MHz · ch 104 / 5520 MHz · -10 dBm · IN"| RXRADIO["RX Mimosa C6x<br/>PtP Client / Receiver"]
  RXRADIO ---|"Ethernet 4 + PoE: RX C6x Ethernet/PoE → RX PoE PoE"| RXP["RX PoE injector"]
  RXP ---|"Ethernet 5: RX PoE DATA/LAN → RX router WAN"| RXR["RX OpenWrt router<br/>LAN subnet B · WAN DHCP from TX · NAT · Wi-Fi AP"]
  RXR ---|"Ethernet 6: RX router LAN → workstation"| HOST["Receiver-side workstation / clients"]
  TXR -.->|"TX router Wi-Fi (WPA2)"| TXCLIENT["TX-side wireless clients"]
  RXR -.->|"RX router Wi-Fi (WPA2)"| RXCLIENT["RX-side wireless clients"]
```

See the full-resolution SVG/PNG in [`docs/`](docs/) and the detailed port map
in [`docs/topology-and-ip-plan.md`](docs/topology-and-ip-plan.md).

### Port map (all Ethernet runs)

| Link | From (port) | To (port) | Purpose |
| --- | --- | --- | --- |
| E1 | Upstream router LAN | TX OpenWrt router **WAN** | Internet uplink; TX WAN uses DHCP/static as required, NAT enabled |
| E2 | TX router **LAN** | TX PoE injector **DATA/LAN** | TX LAN, DHCP/DNS, radio management, internet |
| E3 | TX PoE injector **PoE** | TX C6x **Ethernet/PoE** | Data + power to TX radio |
| RF | TX C6x AP | RX C6x client | Transparent 5 GHz PtP bridge (fixed safe RF baseline) |
| E4 | RX PoE injector **PoE** | RX C6x **Ethernet/PoE** | Data + power to RX radio |
| E5 | RX PoE injector **DATA/LAN** | RX OpenWrt router **WAN** | RX router uplink over PtP; WAN gets DHCP from TX router |
| E6 | RX router **LAN** | Workstation / switch | RX LAN clients; separate subnet, RX router DHCP/NAT |
| W1/W2 | TX router Wi-Fi 2.4/5 GHz | TX wireless clients | WPA2 SSIDs bridged to TX LAN |
| W3/W4 | RX router Wi-Fi 2.4/5 GHz | RX wireless clients | WPA2 SSIDs bridged to RX LAN |

> **No Layer-2 loop:** never connect the RX LAN segment back into the TX LAN
> switch/router while the PtP link is associated. Keep TX LAN and RX LAN on
> different subnets and keep both routers' WAN/LAN roles correct.

---

## 5. IP plan (sanitized example)

Use RFC 5737 documentation ranges only as illustrative placeholders in this
public repo. Replace them with your own planned private subnets locally and
keep the actual values out of Git.

| Item | Example placeholder | Notes |
| --- | --- | --- |
| TX router LAN gateway | `192.0.2.1/24` | TX LAN subnet **A**; mask `255.255.255.0` |
| TX DHCP pool | `192.0.2.100–192.0.2.239` | Statics/reservations outside pool |
| TX C6x management | `192.0.2.240/24` | Static on TX LAN; reachable over PtP |
| RX C6x management | `192.0.2.241/24` | Static on TX LAN; outside DHCP pool |
| RX router WAN | DHCP from TX router | Same L2 segment as RX C6x over PtP; no static collision |
| RX router LAN gateway | `203.0.113.1/24` | **Different** subnet **B**; RX DHCP/NAT/Wi-Fi |
| RX DHCP pool | `203.0.113.100–203.0.113.249` | RX clients get DHCP here |
| RX workstation | `203.0.113.250/24` (static or reservation) | Gateway = RX router LAN IP |
| Optional WireGuard overlay | `198.51.100.1/24` ↔ `198.51.100.2/24` | Private keys generated locally, never committed |

Planning rules:

1. TX LAN and RX LAN must **not** overlap each other or the upstream WAN.
2. Keep router `.1` and radio/client statics outside the DHCP pool.
3. Add DHCP reservations for the two C6x radios and any fixed workstation.
4. Never assign the router gateway address to a radio.
5. Do not expose LuCI, uhttpd, SSH, or the portal to the WAN/internet.

For the exact verified lab addresses, see the owner's private local notes
outside the repository; they are intentionally excluded under the security
policy.

---

## 6. Fixed safe RF baseline (Mimosa C6x)

| Setting | Verified safe value |
| --- | --- |
| Antennas | Attached to both radios before enabling RF |
| Band / channel width | 5 GHz, **20 MHz** |
| Center frequency / primary channel | **5520 MHz / channel 104** |
| TX power | **-10 dBm** conducted (manual; auto-power off) |
| Country / regulatory region | **IN** (India) |
| Radio modes | TX = PtP AP/Sender; RX = PtP Client/STA |
| Security | WPA2-PSK, same strong passphrase on both radios (not in repo) |
| Management | Static IP on TX LAN, local management only, no default gateway on radio |

Do not raise power or change channel width/country without confirming local
regulatory limits and antenna isolation. The router Wi-Fi (2.4/5 GHz WPA2) is
separate from the Mimosa PtP radio and can use normal local SSIDs.

---

## 7. Configure the routers

Sanitized UCI templates live in [`templates/openwrt/`](templates/openwrt/) and
use only `__PLACEHOLDER__` values:

- **TX router:** static LAN gateway/subnet, DHCP pool + radio reservations,
  WAN DHCP/static behind the upstream router, NAT/masquerade, `lan → wan`
  forwarding, and optional WPA2 router Wi-Fi.
- **RX router:** WAN DHCP from the TX router over the PtP link, **different**
  LAN subnet with its own DHCP, NAT/masquerade, `lan → wan` forwarding, and
  optional 2.4/5 GHz WPA2 Wi-Fi SSIDs.

Read [`templates/README.md`](templates/README.md) before applying anything.
Back up `/etc/config/*` first; never commit backups, `uci export`, or filled
templates. The live routers can continue to be managed through LuCI or SSH;
the portal deployment leaves LuCI and its configuration untouched.

---

## 8. Verification checklist

- [ ] Antennas attached; both radios report the safe RF baseline
      (`20 MHz`, `5520 MHz`/ch `104`, `-10 dBm`, `IN`, WPA2).
- [ ] TX radio shows **1 associated client**; RX radio reports the TX peer.
- [ ] TX router: LAN, DHCP, DNS, WAN internet, NAT/forwarding working.
- [ ] TX router Wi-Fi: both owner-configured 2.4 GHz and 5 GHz WPA2 bands
      join, get DHCP/DNS/internet, and reach both C6x radios.
- [ ] RX router: WAN gets DHCP from the TX router across the PtP link; LAN is
      a separate subnet; its DHCP, NAT/forwarding, and both WPA2 Wi-Fi bands
      work for wired and wireless clients.
- [ ] No duplicate `.1` subnet / no IP conflicts / no Layer-2 loop.
- [ ] Portal is reachable at `http://<router-lan-ip>/ptp/` from both sides,
      and `/cgi-bin/ptp-check?action=health` returns `ok: true`.
- [ ] LuCI still opens normally and was not modified by portal deployment.
- [ ] Actual management IPs, SSIDs, MACs, and keys are recorded only in the
      owner's private local notes, **not** in Git.

Useful commands (placeholders; replace `<target>` locally):

```bash
./scripts/preflight_check.sh <target>
# Example with an RFC 5737 documentation address:
# ./scripts/preflight_check.sh 192.0.2.240

# Optional throughput test (iperf3 on endpoint hosts, not on the radios):
./scripts/bench_iperf3.sh server --role receiver
./scripts/bench_iperf3.sh client 192.0.2.250 --role sender --duration 10
./scripts/bench_iperf3.sh client 192.0.2.250 --role sender --duration 10 --reverse
```

Sanitized benchmark summary: forward TCP throughput was approximately
`20.7 Mbit/s`, reverse approximately `10.9 Mbit/s` in the verified low-power
bench setup (results vary with distance/alignment).

---

## 9. Troubleshooting

| Symptom | Check / fix |
| --- | --- |
| Portal not reachable | Confirm `uhttpd` is running, `/www/ptp/index.html` and `/www/cgi-bin/ptp-check` exist, and you are on the correct LAN. For static pages, open the Pages URL; live checks remain offline there by design. |
| Live checks offline | Use the router-hosted copy (`/ptp/` + `/cgi-bin/ptp-check`) or `website/server.py`; GitHub Pages is static-only. |
| Radio Web UI unreachable | Verify management IP/mask and that the host is on the correct subnet/route; check PoE injector **DATA/LAN** vs **PoE** ports; use `preflight_check.sh <target>`. |
| PtP won't associate | Verify identical SSID/WPA2 passphrase on both radios, AP vs client PtP mode, country `IN`, `20 MHz`, ch `104`/5520 MHz, and attached antennas. |
| RX clients have no internet | Check RX router WAN DHCP, WAN masquerade, `lan → wan` forwarding, DNS, and that the RX client gateway is `<RX_LAN_IP>`. Verify TX router WAN internet first. |
| Duplicate IP / intermittent management | Two devices share an address or the two routers use overlapping LAN subnets. Use TX LAN and RX LAN on **different** subnets; keep statics outside the DHCP pool. |
| Broadcast storm / link outage | Immediately disconnect the RX LAN from the TX LAN/switch; that is a Layer-2 loop. Reconnect via RX router WAN only. |
| Slow / asymmetric throughput | Confirm RF baseline (`-10 dBm`, 20 MHz, ch 104), antenna alignment, short bench distance, and compare forward/reverse iperf3 runs. |

---

## 10. Repository layout

```text
.
├── README.md
├── docs/
│   ├── architecture.svg / architecture.png
│   ├── security-checklist.md
│   ├── setup-runbook.md
│   ├── topology-and-ip-plan.md
│   └── web-portal.md
├── logs/                    # sanitized examples only; no raw private captures
├── scripts/
│   ├── bench_iperf3.sh
│   ├── check_public_repo.sh
│   ├── deploy_router_portal.sh
│   ├── preflight_check.sh
│   ├── run_portal.sh
│   └── router/ptp-check.cgi
├── templates/openwrt/{tx,rx}/{network,dhcp,wireless,firewall}
├── tests/
├── website/
│   ├── public/              # portal UI (sanitized defaults)
│   ├── server.py            # optional local backend
│   └── README.md
└── .github/workflows/pages.yml
```

---

## 11. Security and public-release hygiene

Before sharing or publishing, run:

```bash
python3 -m unittest discover -s tests -v
./scripts/check_public_repo.sh
```

Never commit: passwords, SSH credentials, Wi-Fi PSKs, WireGuard private keys,
raw radio configs/exports, MAC addresses, RFC 1918 IP literals, or raw logs
with private data. See [`docs/security-checklist.md`](docs/security-checklist.md)
for the full checklist.
