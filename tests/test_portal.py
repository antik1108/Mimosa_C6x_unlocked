#!/usr/bin/env python3
"""Tests for the Mimosa C6x PtP Setup Portal (stdlib only)."""

from __future__ import annotations

import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "website"))

import server as portal  # noqa: E402


class ValidationTests(unittest.TestCase):
    def test_accepts_ipv4_ipv6_and_hostnames(self) -> None:
        self.assertEqual(portal.validate_target("192.0.2.240"), "192.0.2.240")
        self.assertEqual(portal.validate_target("::1"), "::1")
        self.assertEqual(portal.validate_target("router.lan"), "router.lan")
        self.assertEqual(portal.validate_target(" 192.0.2.1 "), "192.0.2.1")

    def test_rejects_injection_and_invalid_targets(self) -> None:
        for value in ["", " ", "-rf", "192.0.2.1;id", "host name", "a..b", "../etc", "a" * 300]:
            with self.subTest(value=value):
                with self.assertRaises(portal.ValidationError):
                    portal.validate_target(value)

    def test_port_validation(self) -> None:
        self.assertEqual(portal.validate_port("443"), 443)
        self.assertEqual(portal.validate_port(1), 1)
        self.assertEqual(portal.validate_port(65535), 65535)
        for value in ["0", "65536", "-1", "abc", "", None, True]:
            with self.subTest(value=value):
                with self.assertRaises(portal.ValidationError):
                    portal.validate_port(value)

    def test_ports_list_validation(self) -> None:
        self.assertEqual(portal.validate_ports(["443", "80", "443"]), [443, 80])
        with self.assertRaises(portal.ValidationError):
            portal.validate_ports([str(port) for port in range(1, 8)])

    def test_mac_validation(self) -> None:
        self.assertEqual(portal.validate_mac("AA:BB:CC:DD:EE:FF"), "AA:BB:CC:DD:EE:FF")
        for value in ["", "AA-BB-CC-DD-EE-FF", "AA:BB:CC:DD:EE", "ZZ:BB:CC:DD:EE:FF"]:
            with self.subTest(value=value):
                with self.assertRaises(portal.ValidationError):
                    portal.validate_mac(value)


class PortalServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = portal.PortalServer(("127.0.0.1", 0), portal.PortalHandler)
        cls.port = cls.server.server_address[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(
            target=cls.server.serve_forever,
            kwargs={"poll_interval": 0.05},
            daemon=True,
        )
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)

    def fetch(self, path: str, *, method: str = "GET") -> tuple[int, dict, bytes]:
        request = urllib.request.Request(f"{self.base}{path}", method=method)
        try:
            with urllib.request.urlopen(request, timeout=15) as response:
                return response.status, dict(response.headers.items()), response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, dict(exc.headers.items()), exc.read()

    @staticmethod
    def header(headers: dict, name: str) -> str:
        for key, value in headers.items():
            if key.lower() == name.lower():
                return value
        return ""

    def fetch_json(self, path: str) -> tuple[int, dict]:
        status, _headers, body = self.fetch(path)
        return status, json.loads(body.decode("utf-8"))

    def test_health_endpoint(self) -> None:
        status, payload = self.fetch_json("/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["service"], "mimosa-c6x-portal")
        self.assertEqual(payload["version"], "1.1.0")
        self.assertTrue(payload["backend"])

    def test_info_endpoint(self) -> None:
        status, payload = self.fetch_json("/api/info")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["portal_port"], self.port)
        self.assertIsInstance(payload["urls"], list)
        self.assertIsInstance(payload["interfaces"], list)

    def test_index_page_and_security_headers(self) -> None:
        status, headers, body = self.fetch("/")
        self.assertEqual(status, 200)
        html = body.decode("utf-8")
        self.assertIn("Mimosa C6x PtP Setup Portal", html)
        self.assertIn("default-src 'self'", self.header(headers, "Content-Security-Policy"))
        self.assertEqual(self.header(headers, "X-Content-Type-Options"), "nosniff")
        self.assertEqual(self.header(headers, "X-Frame-Options"), "DENY")
        self.assertEqual(self.header(headers, "Cache-Control"), "no-cache")

    def test_static_assets(self) -> None:
        for path, expected_type in [
            ("/styles.css", "text/css"),
            ("/app.js", "text/javascript"),
            ("/favicon.svg", "image/svg+xml"),
        ]:
            with self.subTest(path=path):
                status, headers, body = self.fetch(path)
                self.assertEqual(status, 200)
                self.assertIn(expected_type, self.header(headers, "Content-Type"))
                self.assertGreater(len(body), 10)

    def test_check_loopback_and_open_port(self) -> None:
        status, payload = self.fetch_json(
            f"/api/check?host=127.0.0.1&ports=22,{self.port}"
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["target"], "127.0.0.1")
        self.assertIn("ping", payload)
        self.assertIn("tcp", payload)
        self.assertIn("route", payload)
        open_ports = {item["port"]: item["open"] for item in payload["tcp"]}
        self.assertTrue(open_ports[self.port])
        self.assertIn(22, open_ports)
        if payload["ping"].get("error") != "ping command not found":
            self.assertTrue(payload["ping"]["ok"], payload["ping"])

    def test_check_accepts_single_port_alias(self) -> None:
        status, payload = self.fetch_json(
            f"/api/check?host=127.0.0.1&port={self.port}"
        )
        self.assertEqual(status, 200)
        self.assertEqual([item["port"] for item in payload["tcp"]], [self.port])

    def test_check_rejects_invalid_parameters(self) -> None:
        for path in [
            "/api/check?host=bad%20host",
            "/api/check?host=127.0.0.1&ports=99999",
            "/api/check?host=-rf",
            "/api/check",
            "/api/check?host=127.0.0.1&ports=1,2,3,4,5,6,7",
        ]:
            with self.subTest(path=path):
                status, payload = self.fetch_json(path)
                self.assertEqual(status, 400)
                self.assertFalse(payload["ok"])
                self.assertIn("error", payload)

    def test_unknown_api_and_post_method(self) -> None:
        status, payload = self.fetch_json("/api/does-not-exist")
        self.assertEqual(status, 404)
        self.assertFalse(payload["ok"])

        status, headers, _body = self.fetch("/api/check", method="POST")
        self.assertEqual(status, 405)
        self.assertEqual(self.header(headers, "Cache-Control"), "no-store")

    def test_api_cache_header(self) -> None:
        status, headers, _body = self.fetch("/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(self.header(headers, "Cache-Control"), "no-store")


if __name__ == "__main__":
    unittest.main(verbosity=2)
