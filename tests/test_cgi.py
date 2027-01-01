#!/usr/bin/env python3
"""Offline tests for the router-hosted read-only diagnostics CGI."""

from __future__ import annotations

import json
import os
import subprocess
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
CGI = REPO_ROOT / "scripts" / "router" / "ptp-check.cgi"


def run_cgi(query: str, *, method: str = "GET", host: str = "192.0.2.1"):
    env = {
        **os.environ,
        "REQUEST_METHOD": method,
        "QUERY_STRING": query,
        "HTTP_HOST": host,
    }
    completed = subprocess.run(
        ["sh", str(CGI)],
        capture_output=True,
        text=True,
        env=env,
        timeout=15,
        check=False,
    )
    body = completed.stdout
    headers, _, payload = body.partition("\n\n")
    return completed.returncode, headers, payload.strip()


class RouterCgiTests(unittest.TestCase):
    def test_health(self) -> None:
        rc, headers, payload = run_cgi("action=health")
        self.assertEqual(rc, 0)
        self.assertIn("Content-Type: application/json", headers)
        self.assertIn("Cache-Control: no-store", headers)
        data = json.loads(payload)
        self.assertTrue(data["ok"])
        self.assertEqual(data["backend_kind"], "router-cgi")
        self.assertEqual(data["version"], "1.1.0")

    def test_info_only_reflects_valid_allowed_host(self) -> None:
        rc, _headers, payload = run_cgi("action=info", host="router.lan:80")
        self.assertEqual(rc, 0)
        data = json.loads(payload)
        self.assertEqual(data["urls"], ["http://router.lan:80/ptp/"])

        rc, _headers, payload = run_cgi("action=info", host="bad host")
        self.assertEqual(rc, 0)
        self.assertEqual(json.loads(payload)["urls"], [])

    def test_rejects_injection_and_oversized_port_lists(self) -> None:
        for query in [
            "action=check&host=bad%20host",
            "action=check&host=-rf",
            "action=check&host=192.0.2.240&ports=1,2,3,4,5,6,7",
            "action=check&host=192.0.2.240&ports=99999",
            "action=unknown",
        ]:
            with self.subTest(query=query):
                rc, _headers, payload = run_cgi(query)
                self.assertEqual(rc, 0)
                data = json.loads(payload)
                self.assertFalse(data["ok"])
                self.assertIn("error", data)

    def test_post_is_rejected(self) -> None:
        rc, headers, payload = run_cgi("action=health", method="POST")
        self.assertEqual(rc, 0)
        self.assertIn("Status: 405 Method Not Allowed", headers)
        self.assertFalse(json.loads(payload)["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
