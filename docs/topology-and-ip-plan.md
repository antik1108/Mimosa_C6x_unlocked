# Topology and IP Plan

> Sanitized public documentation. Live management addresses, SSIDs, MACs,
> and keys are intentionally kept out of this repository. Examples below use
> RFC 5737 documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`,
> `203.0.113.0/24`) and the placeholder MAC `AA:BB:CC:DD:EE:FF`.

## 1. Verified architecture

The C6x pair is a transparent Layer-2 PtP bridge. The **TX OpenWrt router**
provides the internet-facing LAN/DHCP/DNS/NAT services. The **RX OpenWrt
router** connects its WAN port to the RX PoE injector and runs its own LAN
subnet, DHCP, NAT, and Wi-Fi. This avoids duplicate router gateway addresses on overlapping
subnets: only the TX router and RX router have `.1` addresses, and they are on
**different subnets**.

```mermaid
graph LR
  subgraph Internet["Upstream"]
    U["Upstream router / internet"]
  end

  subgraph TX["TX / Sender side"]
    TXR["TX OpenWrt router<br/>LAN subnet A · WAN DHCP · NAT · DHCP/DNS<br/>Wi-Fi APs (WPA2)"]
    TXP["TX PoE injector<br/>DATA/LAN port ← TX router<br/>PoE port → TX C6x"]
    TXRADIO["TX Mimosa C6x<br/>PtP AP / Sender<br/>RF: 20 MHz · 5520 MHz / ch 104 · -10 dBm · IN"]
    TXCLIENTS["TX Wi-Fi / LAN clients"]
  end

  subgraph RX["RX / Receiver side"]
    RXP["RX PoE injector<br/>PoE port → RX C6x<br/>DATA/LAN port → RX router WAN"]
    RXR["RX OpenWrt router<br/>WAN DHCP from TX · LAN subnet B<br/>NAT · DHCP/DNS · Wi-Fi APs (WPA2)"]
    RXRADIO["RX Mimosa C6x<br/>PtP Client / Receiver<br/>RF: 20 MHz · 5520 MHz / ch 104 · -10 dBm · IN"]
    HOST["Receiver-side workstation<br/>wired + Wi-Fi clients"]
  end

  U ---|"Ethernet 1: upstream LAN → TX router WAN"| TXR
  TXR ---|"Ethernet 2: TX LAN → TX injector DATA/LAN"| TXP
  TXP ---|"Ethernet 3 + PoE: TX injector PoE → TX C6x"| TXRADIO
  TXRADIO -.->|"PtP RF link (transparent L2)"| RXRADIO
  RXRADIO ---|"Ethernet 4 + PoE: RX C6x → RX injector PoE"| RXP
  RXP ---|"Ethernet 5: RX injector DATA/LAN → RX router WAN"| RXR
  RXR ---|"Ethernet 6: RX LAN → workstation"| HOST
  TXR -.->|"TX router Wi-Fi (2.4/5 GHz WPA2)"| TXCLIENTS
  RXR -.->|"RX router Wi-Fi (2.4/5 GHz WPA2)"| HOST
```

Static vector and raster versions of the diagram:

- [`architecture.svg`](architecture.svg)
- [`architecture.png`](architecture.png)

## 2. Port map and all Ethernet runs

| # | From device / port | To device / port | Link / purpose |
| --- | --- | --- | --- |
| E1 | Upstream router LAN | TX OpenWrt router **WAN** | Internet uplink; TX WAN DHCP/static, NAT/masquerade |
| E2 | TX OpenWrt router **LAN** | TX PoE injector **DATA/LAN** | TX LAN: gateway, DHCP/DNS, internet, radio management |
| E3 | TX PoE injector **PoE** | TX C6x **Ethernet/PoE** | Power + data to TX radio |
| RF | TX C6x AP | RX C6x client | 5 GHz PtP bridge; `20 MHz`, `5520 MHz`, ch `104`, `-10 dBm`, `IN` |
| E4 | RX PoE injector **PoE** | RX C6x **Ethernet/PoE** | Power + data to RX radio |
| E5 | RX PoE injector **DATA/LAN** | RX OpenWrt router **WAN** | RX router WAN DHCP from TX router across the PtP link |
| E6 | RX OpenWrt router **LAN** | Receiver-side workstation / switch | RX LAN clients; separate subnet with RX DHCP/NAT/Wi-Fi |
| W1 | TX router 2.4 GHz Wi-Fi AP | TX wireless clients | WPA2, bridged to TX LAN |
| W2 | TX router 5 GHz Wi-Fi AP | TX wireless clients | WPA2, bridged to TX LAN |
| W3 | RX router 2.4 GHz Wi-Fi AP | RX wireless clients | WPA2, bridged to RX LAN |
| W4 | RX router 5 GHz Wi-Fi AP | RX wireless clients | WPA2, bridged to RX LAN |

The PoE injector has two RJ45 ports: **DATA/LAN** (to the router/switch) and
**PoE** (to the radio). Do not swap them, and do not connect the RX LAN side
back into the TX LAN side while the PtP link is associated.

## 3. IP plan (sanitized example)

| Device / interface | Example placeholder | Source | Notes |
| --- | --- | --- | --- |
| TX router LAN (`br-lan`) | `192.0.2.1/24` | Static | TX LAN subnet A gateway; DHCP/DNS |
| TX router WAN | Upstream DHCP/static | Upstream | Private/CGNAT upstream range must not overlap subnet A or B |
| TX DHCP pool | `192.0.2.100–192.0.2.239` | TX dnsmasq | Reserve/exclude statics; 12 h lease |
| TX C6x management | `192.0.2.240/24` | Static on radio `br0` | No default gateway on radio; local management only |
| RX C6x management | `192.0.2.241/24` | Static on radio `br0` | On TX LAN management plane, reachable across PtP |
| RX router WAN | DHCP from TX router | RX `udp`/`dhcp` | Transparent PtP bridge carries DHCP from TX LAN |
| RX router LAN (`br-lan`) | `203.0.113.1/24` | Static | RX LAN subnet B gateway; must differ from TX LAN |
| RX DHCP pool | `203.0.113.100–203.0.113.249` | RX dnsmasq | Wired/Wi-Fi clients on RX side |
| Receiver-side workstation | `203.0.113.250/24` | Static/reservation | Gateway = RX router LAN IP |
| Optional WireGuard overlay | `198.51.100.1/24` ↔ `198.51.100.2/24` | Local keys | Private keys never committed |

### Shared constants

- **PtP SSID:** placeholder `<PTP_SSID>` (owner-configured; not in repo).
- **PtP security:** WPA2-PSK, same strong key on both radios (not in repo).
- **PtP RF:** 20 MHz, 5520 MHz / channel 104, -10 dBm conducted, country `IN`.
- **TX router Wi-Fi:** two owner-configured WPA2 SSIDs (2.4 GHz + 5 GHz),
  bridged to TX LAN; SSIDs/keys not in repo.
- **RX router Wi-Fi:** two owner-configured WPA2 SSIDs (2.4 GHz + 5 GHz),
  bridged to RX LAN; SSIDs/keys not in repo.

### Management IP design (verified live)

In the verified deployment:

- The **TX router LAN gateway** is the private address at `.1` of the TX LAN
  subnet. The TX C6x and RX C6x management addresses are static, unique
  addresses in that same TX LAN subnet, outside the DHCP pool.
- The **RX router WAN** gets an address by DHCP from the TX router over the
  transparent PtP bridge. The RX router **LAN gateway** is `.1` of a different
  private `/24` subnet; RX clients (wired and wireless) receive DHCP from the
  RX router.
- **Actual TX/RX management IPs** are recorded in the owner's private local
  notes and are intentionally excluded from this public repository. The
  addresses described above were verified live on 2027-01-02; no duplicate
  `.1` subnets, IP conflicts, or Layer-2 loops were present.

## 4. Subnet-collision and loop-prevention checklist

- [ ] TX LAN subnet does **not** overlap the upstream WAN subnet.
- [ ] RX LAN subnet does **not** overlap TX LAN or the upstream WAN subnet.
- [ ] Both C6x management addresses are static, unique, and outside the DHCP
      pool; neither uses the router gateway address.
- [ ] DHCP reservations exist for the two C6x management addresses and any
      fixed receiver-side host.
- [ ] TX router and RX router have `.1` only on their **own, different** LAN
      subnets.
- [ ] The RX router WAN port (not the RX LAN) connects to the RX PoE injector.
- [ ] No cable connects RX LAN back into TX LAN while PtP is associated.
- [ ] LuCI/uhttpd/SSH/portal services are bound to trusted LAN only; no WAN
      administration rule exists.

## 5. RF and safety baseline

| Setting | Value |
| --- | --- |
| Antennas | Attached before transmitting on both radios |
| Frequency band | 5 GHz |
| Channel width | 20 MHz |
| Center frequency / primary channel | 5520 MHz / channel 104 |
| TX power | -10 dBm conducted, manual, auto-power off |
| Country / regulatory region | `IN` |
| TX mode | Point-to-Point AP / Sender |
| RX mode | Point-to-Point Client / STA; channel follows AP |
| Management | Static on TX LAN, no default gateway configured on radio |

Keep the bench setup at the low power baseline and keep antennas attached.
Never raise power or change country/channel width without checking local
regulatory limits and antenna isolation.

## 6. Physical and logical rules

1. The TX router is the only internet gateway on the TX side.
2. The RX router is a separate routed/NAT gateway on the RX side; the RX LAN
   must remain isolated from the TX LAN at Layer 2 except through the RX router
   WAN path.
3. The C6x radios bridge Ethernet frames over the air. They do not provide
   routing, NAT, or DHCP.
4. Connect only one side at a time while changing radio management IPs to
   avoid creating temporary duplicate-address or loop conditions.
5. Keep all sensitive values (PSKs, keys, real MACs, private addresses) in
   local device configuration or private local notes, not in Git.
