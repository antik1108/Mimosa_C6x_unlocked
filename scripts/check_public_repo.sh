#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# check_public_repo.sh — Local hygiene scan before committing/publishing.
#
# Fails if text files contain RFC 1918 addresses, a non-placeholder MAC address,
# or obvious private-key material. Also runs the Python test suite when
# available. Read-only: changes nothing.
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

python3 - "${REPO_ROOT}" <<'PY'
from pathlib import Path
import re
import sys

root = Path(sys.argv[1]).resolve()
skip_dirs = {".git", "__pycache__", ".venv", "node_modules", "tmp"}
text_suffixes = {
    "", ".md", ".txt", ".py", ".js", ".css", ".html", ".svg", ".json",
    ".yml", ".yaml", ".sh", ".cgi", ".conf",
}

# Build the private-range pattern from parts so this file itself never holds
# a literal RFC 1918 address.
p10, p192, p168, p172 = "10", "192", "168", "172"
octet = r"[0-9]{1,3}"
rfc1918 = re.compile(
    r"(?<![0-9.])(?:"
    + p10 + r"\." + octet + r"\." + octet + r"\." + octet
    + r"|" + p192 + r"\." + p168 + r"\." + octet + r"\." + octet
    + r"|" + p172 + r"\.(?:1[6-9]|2[0-9]|3[01])\." + octet + r"\." + octet
    + r")(?![0-9.])"
)
mac_re = re.compile(r"(?i)(?<![0-9a-f])(?:[0-9a-f]{2}:){5}[0-9a-f]{2}(?![0-9a-f])")
allowed_mac = "aa:bb:cc:dd:ee:ff"
private_key_re = re.compile(
    r"-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|[Pp]rivateKey\s*=\s*[A-Za-z0-9+/]{20,}"
)

problems = []
checked = 0
for path in sorted(root.rglob("*")):
    if not path.is_file():
        continue
    rel_parts = path.relative_to(root).parts
    if any(part in skip_dirs for part in rel_parts):
        continue
    if path.suffix.lower() not in text_suffixes:
        continue
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        continue
    checked += 1
    rel = path.relative_to(root)
    for number, line in enumerate(text.splitlines(), 1):
        for match in rfc1918.finditer(line):
            problems.append(f"RFC1918 address: {rel}:{number}: {match.group(0)}")
        for match in mac_re.finditer(line):
            if match.group(0).lower() != allowed_mac:
                problems.append(f"non-placeholder MAC: {rel}:{number}: {match.group(0)}")
        if private_key_re.search(line):
            problems.append(f"private key material: {rel}:{number}")

forbidden_names = (
    ".pcap", ".pcapng", ".key", ".pem", ".p12", ".pfx",
)
for path in sorted(root.rglob("*")):
    if not path.is_file():
        continue
    rel_parts = path.relative_to(root).parts
    if any(part in skip_dirs for part in rel_parts):
        continue
    name = path.name.lower()
    if name.endswith(forbidden_names) or name.startswith("wpa_passphrase") or "credentials" in name:
        problems.append(f"forbidden file name: {path.relative_to(root)}")

if problems:
    print("Public-repository hygiene check FAILED:")
    for problem in problems:
        print(f"  - {problem}")
    sys.exit(1)

print(f"Public-repository hygiene check OK ({checked} text files scanned; only placeholder MACs/allowed docs addresses).")
PY

cd "${REPO_ROOT}"
python3 -m unittest discover -s tests -v
