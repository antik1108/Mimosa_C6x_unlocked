# Sanitized OpenWrt configuration templates

These files are **templates, not drop-in production configs**. Every value that
could identify or secure your deployment is a `__PLACEHOLDER__`. No real IP,
MAC, SSID passphrase, WireGuard private key, or radio export is stored here.

| Path | Purpose |
| --- | --- |
| `openwrt/tx/network` | TX (sender-side) OpenWrt router: LAN static gateway, WAN DHCP |
| `openwrt/tx/dhcp` | TX router dnsmasq + DHCP pool + static reservations |
| `openwrt/tx/wireless` | TX router WPA2 Wi-Fi APs (separate from the Mimosa PtP radio) |
| `openwrt/tx/firewall` | TX router zones, `lan → wan` forwarding, WAN masquerade |
| `openwrt/rx/network` | RX (receiver-side) OpenWrt router: separate LAN subnet, WAN DHCP |
| `openwrt/rx/dhcp` | RX router DHCP pool |
| `openwrt/rx/wireless` | RX router WPA2 Wi-Fi APs |
| `openwrt/rx/firewall` | RX router zones, `lan → wan` forwarding, WAN masquerade |

## Usage

1. Back up the router first:
   ```sh
   cp /etc/config/network /root/network.backup
   cp /etc/config/dhcp /root/dhcp.backup
   cp /etc/config/wireless /root/wireless.backup
   cp /etc/config/firewall /root/firewall.backup
   ```
2. Open the matching template (for example, `/etc/config/network` on the TX
   router) and replace every `__PLACEHOLDER__` with your own local value.
3. Keep the real values on the device or in a private local file ignored by
   Git. Do **not** commit the filled-in files, `uci export`, `wifi config`,
   radio config exports, or backups.
4. Validate and apply carefully. Changing the LAN IP moves your SSH/LuCI
   session; reconnect on the new address.

```sh
uci show network
uci show dhcp
uci commit network
uci commit dhcp
/etc/init.d/network reload
/etc/init.d/dnsmasq restart
```

## Placeholder groups

- **TX LAN**: `__TX_LAN_IP__`, `__TX_LAN_NETMASK__` (use a private subnet that
  does not collide with your upstream WAN or the RX LAN).
- **RX LAN**: `__RX_LAN_IP__`, `__RX_LAN_NETMASK__` (must be a different subnet
  from the TX LAN).
- **Radio management**: `__TX_RADIO_IP__`, `__TX_RADIO_MAC__`,
  `__RX_RADIO_IP__`, `__RX_RADIO_MAC__`.
- **Wi-Fi**: `__TX_WIFI_2G_SSID__`, `__TX_WIFI_5G_SSID__`, `__TX_WIFI_KEY__`,
  `__RX_WIFI_2G_SSID__`, `__RX_WIFI_5G_SSID__`, `__RX_WIFI_KEY__`.
- **Ports**: adjust `list ports` entries in `network` to your board's actual
  LAN bridge ports. These templates use common OpenWrt DSA names.
- **WireGuard** (optional): generate keys locally with `wg genkey`; never put
  private keys in Git. See the portal-generated plan or `docs/setup-runbook.md`.

## RF safety reminder

The Mimosa C6x radios are configured separately from the OpenWrt router Wi-Fi.
Keep antennas attached, use the fixed safe bench baseline (`-10 dBm`, 20 MHz,
channel 104 / 5520 MHz, country `IN`) unless you have verified regulatory and
safety clearance for a change. Never connect both routers' LAN segments
together while the PtP link is associated.
