# Security and Public-Release Checklist

This repository is intended to be safe to publish publicly. Real deployment
values stay on the devices or in the owner's private local notes outside Git.

## 1. Never commit

- [ ] Passwords, SSH credentials, or router/radio login secrets.
- [ ] Wi-Fi or PtP WPA/WPA2/WPA3 passphrases or PSKs.
- [ ] WireGuard private keys or real endpoint keys.
- [ ] Raw radio configuration exports, firmware config backups, `uci export`,
      `wifi config`, or router backup archives.
- [ ] Real MAC addresses (use only `AA:BB:CC:DD:EE:FF` in public examples).
- [ ] RFC 1918 private IPv4 addresses or real public endpoint addresses. Use
      RFC 5737 documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`,
      `203.0.113.0/24`) or placeholders.
- [ ] Raw packet captures (`*.pcap`, `*.pcapng`) or unsanitized logs with real
      hosts/interfaces/MACs/addresses.
- [ ] Real Wi-Fi SSIDs if your privacy policy treats them as private
      identifiers (use `<TX_WIFI_2G_SSID>` style placeholders in public docs).

`.gitignore` excludes common secret/backup/capture patterns, but `.gitignore`
is not a substitute for review.

## 2. Device-side safety

- [ ] Antennas are attached to both C6x radios before transmitting.
- [ ] PtP RF baseline remains fixed/safe: `-10 dBm` conducted, `20 MHz`,
      `5520 MHz` / channel `104`, country `IN`.
- [ ] TX is PtP AP/Sender; RX is PtP Client/STA and follows the AP channel.
- [ ] Radios use WPA2 with a strong passphrase generated/stored outside Git.
- [ ] Radio management has no default gateway (local management only).
- [ ] LuCI, SSH, uhttpd, and the portal are reachable from the trusted LAN
      only; no WAN administration or port-forwarding rules expose them.
- [ ] WAN zones reject input; NAT/masquerade and `lan → wan` forwarding are
      enabled only on the intended router LANs.
- [ ] RX LAN and TX LAN are on different subnets; no Layer-2 loop between
      them while the PtP link is associated.
- [ ] Only owner-provided credentials and legitimate device interfaces are
      used; no credential guessing or exploit attempts.
- [ ] WireGuard private keys are generated locally on the devices with
      `wg genkey`, configs are mode `600`, and keys stay out of Git. Remote
      exposure requires an explicit upstream port-forward path; LAN endpoint
      is the default verified mode.

## 3. Portal and scripts

- [ ] Router-hosted portal deployed without touching LuCI or router UCI
      configuration (`/www/ptp`, `/www/cgi-bin/ptp-check` only).
- [ ] CGI diagnostics are read-only (GET/HEAD only), validate host/ports
      strictly, and never evaluate request data in a shell.
- [ ] Portal contains no secrets and does not write credentials to
      `localStorage`; only non-secret wizard fields are stored locally.
- [ ] Static/GitHub Pages mode is planning-only and clearly marks live checks
      offline.
- [ ] Preflight/preflight scripts remain read-only; no configuration changes
      or login attempts.
- [ ] Scripts require target addresses locally instead of embedding private
      lab addresses.

## 4. Sanitized templates and docs

- [ ] UCI templates contain only `__PLACEHOLDER__` values and variable-free
      examples; no real IPs/MACs/keys/SSIDs.
- [ ] Port names/devices in templates are clearly marked for adjustment.
- [ ] README/docs use placeholders or RFC 5737 ranges only.
- [ ] Docs describe the final verified topology (two OpenWrt routers, two PoE
      injectors, two C6x radios) and correct TX/RX Wi-Fi state.
- [ ] Logs tracked in Git are sanitized examples only; no raw private captures.

## 5. Pre-publication verification commands

Run from the repository root:

```bash
python3 -m unittest discover -s tests -v
./scripts/check_public_repo.sh
git status --short
git ls-files
```

Manual searches to review:

```bash
./scripts/check_public_repo.sh
# Review references to credential/key wording manually (docs are expected):
git grep -nE 'pass(word|wd|phrase)|secret|private.?key|psk|pre-shared|wpa' -- . ':!docs/security-checklist.md'
```

`scripts/check_public_repo.sh` scans every text file for RFC 1918 literals,
non-placeholder MAC addresses, private-key material, and forbidden file names,
then runs the test suite.

Expected:
- no production secrets, keys, real MACs, or RFC 1918 literals;
- only `AA:BB:CC:DD:EE:FF` placeholder MAC (if any);
- tests and hygiene check pass.

## 6. Git history and release

Rewriting current files is not enough if earlier commits contain private
addresses/MACs. Before making a repository public:

1. Audit every reachable commit and file; do not rely only on current HEAD.
2. Replace history with a clean orphan commit/branch containing the sanitized
   tree, force-push, and verify only the clean history remains.
3. Confirm all required assets/tests pass in the clean tree.
4. Only then switch repository visibility to public.
5. Verify the public default branch and GitHub Pages deployment (if enabled)
   contain no sensitive data; inspect remote refs and recent commits.

## 7. Post-release operation

- Keep real IPs/SSIDs/MACs/PSKs/keys in private local notes or device config.
- Re-run the hygiene scan and tests before every public push.
- Rotate a credential immediately if it was ever accidentally committed; do
  not assume deletion/history rewrite makes an exposed secret safe again.
- Treat screenshots, logs, exported configs, and terminal captures as
  potentially sensitive; sanitize before sharing.
