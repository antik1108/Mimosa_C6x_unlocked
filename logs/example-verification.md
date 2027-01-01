# Verified Deployment Summary (Sanitized)

Date: 2027-01-02. Real addresses, MACs, SSIDs, and keys are intentionally not
stored in this public repository.

## Root result

- TX OpenWrt router: LAN subnet A active; WAN DHCP behind upstream; NAT and
  `lan → wan` forwarding working; owner-provided 2.4 GHz and 5 GHz Wi-Fi SSIDs
  restored, WPA2, both bands verified with DHCP/DNS/internet/PtP reachability.
- TX Mimosa C6x: PtP AP, RF-associated, management IP on TX LAN, safe RF
  baseline (`-10 dBm`, `20 MHz`, `5520 MHz` / ch `104`, country `IN`).
- RX Mimosa C6x: PtP client associated to TX, management IP on TX LAN,
  safe RF baseline; both radios persist across reboot.
- RX OpenWrt router: WAN DHCP from TX router across PtP; separate LAN subnet
  with DHCP, NAT/forwarding; owner-provided 2.4 GHz and 5 GHz WPA2 Wi-Fi SSIDs
  enabled and verified from a client.
- Receiver-side wired workstation: DHCP from RX router; DNS/internet HTTPS and
  reachability to both C6x radios and TX router verified.
- Router-embedded portal + read-only CGI: deployed on TX and RX routers,
  verified from RX side; LuCI unchanged.

## Expected checks (placeholders)

```text
TX router LAN gateway:      <TX_LAN_IP>
TX C6x management:          <TX_RADIO_IP>
RX C6x management:          <RX_RADIO_IP>
RX router WAN:              DHCP from TX router
RX router LAN gateway:      <RX_LAN_IP>
Receiver-side client:       DHCP from RX router
```

## Safety and hygiene

- No RFC 1918 literals, real MACs, PSKs, passwords, keys, or raw radio configs
  in this repository.
- Actual lab management addresses are recorded only in owner private notes
  outside Git.
