# Sanitized example logs

This directory intentionally contains **only sanitized examples**. Raw
preflight, iperf3, DHCP, radio, or router captures can contain real MAC
addresses, private IP addresses, interface names, or other local identifiers;
they are not tracked here. Keep raw logs outside Git and sanitize before
sharing.

- [`example-preflight.txt`](example-preflight.txt) — sample read-only preflight output using RFC 5737 documentation addresses (`192.0.2.0/24`) and placeholder MAC `AA:BB:CC:DD:EE:FF`.
- [`example-verification.md`](example-verification.md) — sanitized summary of the verified two-router PtP deployment.
- [`example-iperf3.txt`](example-iperf3.txt) — reference low-power bench throughput numbers only, no real hosts.
