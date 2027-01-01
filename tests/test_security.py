#!/usr/bin/env python3
"""Public-repository hygiene checks (no network access, stdlib only).

The repository is intended to be safe to publish. These tests fail if a
tracked text file contains RFC 1918 IPv4 literals, a non-placeholder MAC
address, or obvious private-key material. They are not a replacement for a
human review, but they catch accidental regressions in examples and templates.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

# Build IPv4 private-range patterns from pieces so this test file itself does
# not contain an RFC 1918 literal that other scanners could flag.
RFC1918_RE = re.compile(
    r"(?<![0-9.])(?:"
    + r"10" + r"\.\d{1,3}\.\d{1,3}\.\d{1,3}"
    + r"|192" + r"\.168\.\d{1,3}\.\d{1,3}"
    + r"|172" + r"\.(?:1[6-9]|2[0-9]|3[01])\.\d{1,3}\.\d{1,3}"
    + r")(?![0-9.])"
)
MAC_RE = re.compile(r"(?i)(?<![0-9a-f])(?:[0-9a-f]{2}:){5}[0-9a-f]{2}(?![0-9a-f])")
ALLOWED_MACS = {"aa:bb:cc:dd:ee:ff", "aa-bb-cc-dd-ee-ff"}
PRIVATE_KEY_RE = re.compile(r"-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|PrivateKey\s*=\s*[A-Za-z0-9+/]{20,}")

SKIP_DIRS = {".git", "__pycache__", ".venv", "node_modules", "tmp"}
TEXT_SUFFIXES = {
    "",
    ".md",
    ".txt",
    ".py",
    ".js",
    ".css",
    ".html",
    ".svg",
    ".json",
    ".yml",
    ".yaml",
    ".sh",
    ".cgi",
    ".conf",
}


def iter_text_files():
    for path in sorted(REPO_ROOT.rglob("*")):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.relative_to(REPO_ROOT).parts):
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        try:
            yield path, path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue


class PublicHygieneTests(unittest.TestCase):
    def test_no_rfc1918_ip_literals(self) -> None:
        hits = []
        for path, text in iter_text_files():
            for number, line in enumerate(text.splitlines(), 1):
                for match in RFC1918_RE.finditer(line):
                    hits.append(f"{path.relative_to(REPO_ROOT)}:{number}: {match.group(0)}")
        self.assertEqual(hits, [], "RFC 1918 literals must not be committed:\n" + "\n".join(hits))

    def test_only_placeholder_mac_addresses(self) -> None:
        hits = []
        for path, text in iter_text_files():
            for number, line in enumerate(text.splitlines(), 1):
                for match in MAC_RE.finditer(line):
                    if match.group(0).lower() not in ALLOWED_MACS:
                        hits.append(
                            f"{path.relative_to(REPO_ROOT)}:{number}: {match.group(0)}"
                        )
        self.assertEqual(
            hits,
            [],
            "Only placeholder MAC AA:BB:CC:DD:EE:FF is allowed in this repo:\n" + "\n".join(hits),
        )

    def test_no_private_key_material(self) -> None:
        hits = []
        for path, text in iter_text_files():
            for number, line in enumerate(text.splitlines(), 1):
                if PRIVATE_KEY_RE.search(line):
                    hits.append(f"{path.relative_to(REPO_ROOT)}:{number}")
        self.assertEqual(hits, [], "Private key material must not be committed:\n" + "\n".join(hits))

    def test_required_public_assets_exist(self) -> None:
        for relative in [
            "README.md",
            "docs/topology-and-ip-plan.md",
            "docs/security-checklist.md",
            "docs/architecture.svg",
            "docs/architecture.png",
            "templates/README.md",
            "templates/openwrt/tx/network",
            "templates/openwrt/tx/dhcp",
            "templates/openwrt/tx/wireless",
            "templates/openwrt/tx/firewall",
            "templates/openwrt/rx/network",
            "templates/openwrt/rx/dhcp",
            "templates/openwrt/rx/wireless",
            "templates/openwrt/rx/firewall",
            "scripts/deploy_router_portal.sh",
            "scripts/router/ptp-check.cgi",
            ".github/workflows/pages.yml",
        ]:
            with self.subTest(relative=relative):
                self.assertTrue((REPO_ROOT / relative).is_file(), f"missing {relative}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
