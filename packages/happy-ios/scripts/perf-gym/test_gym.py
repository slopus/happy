"""Offline contract tests for the iOS performance driver. No simulator or installed daemon required."""
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch


HERE = Path(__file__).resolve().parent

# A local executable in place of the pinned binary. Exercise its actual launch,
# private files, authenticated HTTP, pair/handshake/confirm sequence and teardown.
AGENT = '''#!/usr/bin/env python3
import json, os, secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

root = Path(os.environ["PERF_SCRATCH"])
assert all(os.environ[key] == str(root) for key in ("TMPDIR", "TMP", "TEMP"))
assert Path(os.environ["HOME"]) == root.parent
assert Path(os.environ["HAPPY_HOME_DIR"]).parent == root.parent
assert (root.parent / "Happy/Config/happy.toml").is_file()
bearer = secrets.token_urlsafe(32)
pair = {"id": "fixture", "status": "waiting", "qr": "happy://fixture"}

class Handler(BaseHTTPRequestHandler):
    def handle_request(self):
        data = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if self.path == "/v0/mobile-connector/handshake":
            assert self.command == "POST" and json.loads(data) == {"qr": pair["qr"]}
            pair["status"] = "verifying"
        elif self.headers.get("Authorization") != "Bearer " + bearer:
            self.send_error(401)
            return
        elif self.path == "/v0/mobile-connector/pairing":
            assert self.command == "POST" and not data
        elif self.path == "/v0/mobile-connector/pairing/confirm":
            assert self.command == "POST" and pair["status"] == "verifying"
            assert json.loads(data) == {"pairingId": pair["id"]}
            (root / "confirmed").touch()
        elif self.path not in ("/v0/health", "/v0/mobile-connector") or self.command != "GET":
            self.send_error(404)
            return
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({"ready": True, "version": {"protocol": 36}, "mobileConnector": {"pairing": pair}}).encode())

    do_GET = do_POST = handle_request

with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    os.umask(0o077)
    token = root / "token"
    token.write_text(bearer + "\\n")
    pending = root / "pending"
    pending.write_text(json.dumps({"httpUrl": f"http://127.0.0.1:{server.server_port}", "tokenPath": str(token), "readyMs": 0}))
    pending.replace(root / "daemon.json")
    server.serve_forever()
'''


class GymTests(unittest.TestCase):
    def setUp(self):
        base = HERE.parents[1] / ".context"
        base.mkdir(exist_ok=True)
        scratch = tempfile.TemporaryDirectory(dir=base, prefix="gym-")
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        spec = importlib.util.spec_from_file_location("gym", HERE / "gym.py")
        self.gym = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, GYM_WORK=str(self.root)):
            spec.loader.exec_module(self.gym)
        self.gym.SESSION.mkdir(mode=0o700)
        (self.gym.SESSION / "owned").touch()
        self.addCleanup(self.gym.cmd_down, None)

    def test_private_agent_and_model_pair_over_assigned_ports(self):
        gym = self.gym
        binary = self.root / "fixture"
        binary.write_text(AGENT)
        binary.chmod(0o700)
        model = http.client.HTTPConnection("127.0.0.1", gym.start_fake(), timeout=5)
        try:
            model.request("GET", "/v1/models")
            self.assertEqual(model.getresponse().status, 200)
        finally:
            model.close()
        gym.start_daemon(SimpleNamespace(agent=str(binary)))
        self.assertTrue(gym.healthy())
        port, bearer = gym.endpoint(gym.MANIFEST)
        self.assertTrue(bearer)

        def phone(command, check):
            self.assertEqual(command, ["xcrun", "simctl", "openurl", "phone", "happy://fixture"])
            self.assertTrue(check)
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                connection.request("POST", "/v0/mobile-connector/handshake", json.dumps({"qr": command[-1]}))
                self.assertEqual(connection.getresponse().status, 200)
            finally:
                connection.close()

        log = io.StringIO()
        with patch.object(gym.subprocess, "run", side_effect=phone):
            gym.pair("phone", log)
        self.assertTrue((gym.SESSION / "confirmed").exists())
        self.assertIn("paired", log.getvalue())
        (gym.SESSION / "token").write_text("wrong")
        self.assertFalse(gym.healthy())
        gym.cmd_down(None)
        self.assertFalse(gym.SESSION.exists())

    def test_rejects_unsafe_addresses_before_reading_a_bearer(self):
        for host in ("localhost:24", "127.0.0.1:0", "127.0.0.1:65536", "127.0.0.1:24@other", "127.0.0.1:24/path", "203.0.113.1:24"):
            with self.subTest(host=host):
                self.gym.MANIFEST.write_text(json.dumps({"httpUrl": "http://" + host, "tokenPath": str(self.root / "absent")}))
                with self.assertRaisesRegex(ValueError, "127.0.0.1"):
                    self.gym.endpoint(self.gym.MANIFEST)

    def test_incompatible_agent_reports_the_required_contract_and_cleans_up(self):
        self.gym.cmd_down(None)
        broken = self.root / "legacy"
        broken.write_text("#!/bin/sh\nexit 2\n")
        broken.chmod(0o700)
        with self.assertRaisesRegex(SystemExit, "PERF_SCRATCH/daemon.json"):
            self.gym.cmd_up(SimpleNamespace(agent=str(broken), fixtures=str(self.root)))
        self.assertFalse(self.gym.SESSION.exists())
