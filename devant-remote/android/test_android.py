"""Runs the app's TV connection against the fake TV from ../test_remote.py.

Needs a JDK and the org.json jar: JSON_JAR=json.jar python3 -m unittest test_android
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import remote  # noqa: E402
import test_remote  # noqa: E402


class AndroidTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.path = f"{temp.name}{os.pathsep}{os.environ['JSON_JAR']}"
        subprocess.run(["javac", "-nowarn", "-cp", cls.path, "-d", temp.name,
                        HERE / "src/ph/devantremote/TvLink.java", HERE / "test/Harness.java"],
                       check=True, capture_output=True)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=tv",
                        "-keyout", self.folder / "k.pem", "-out", self.folder / "c.pem"],
                       check=True, capture_output=True)

    def tv(self, **options):
        self.fake = test_remote.FakeTv(self.folder, **options)
        self.addCleanup(self.fake.server.close)
        self.addCleanup(self.fake.drop)

    def app(self):
        app = subprocess.Popen(["java", "-cp", self.path, "ph.devantremote.Harness", self.folder,
                                str(self.fake.port)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, text=True, encoding="utf-8")

        def stop():
            app.kill()
            app.communicate()
        self.addCleanup(stop)

        def ask(action, **body):
            app.stdin.write(f"{action} {json.dumps(body)}\n")
            app.stdin.flush()
            return json.loads(app.stdout.readline())
        return ask

    def pair(self, **options):
        self.tv(**options)
        ask = self.app()
        self.assertEqual(ask("retry")["status"], "pin")
        self.assertEqual(ask("pin", pin="0412")["status"], "ready")
        return ask

    def test_every_software_generation_pairs(self):
        for profile in remote.PROFILES:
            with self.subTest(profile):
                (self.folder / "remote-data.json").unlink(missing_ok=True)
                self.pair(profile=profile)

    def test_unencrypted_tv(self):
        self.pair(profile="static", tls=False)

    def test_buttons(self):
        ask = self.pair()
        for name in remote.KEYS:
            ask("key", name=name)
        for name in remote.APPS:
            ask("app", name=name)
        self.assertEqual(ask("sources"), {"sources": [{"id": "3", "name": "HDMI 1"}]})
        ask("source", id="3")
        self.assertTrue(test_remote.until(lambda: self.fake.seen[-1][0].endswith("changesource")))
        self.assertEqual(json.loads(self.fake.seen[-1][1]), {"sourceid": "3"})
        sent = [p for t, p in self.fake.seen if t == "/remoteapp/tv/remote_service/ID/actions/sendkey"]
        self.assertEqual(sent, list(remote.KEYS.values()))
        apps = [json.loads(p) for t, p in self.fake.seen if t.endswith("launchapp")]
        self.assertEqual(apps, list(remote.APPS.values()))

    def test_wrong_pin(self):
        self.tv()
        ask = self.app()
        ask("retry")
        self.assertEqual(ask("pin", pin="9999")["status"], "error")
        ask("retry")
        self.assertEqual(ask("pin", pin="0412")["status"], "ready")

    def test_stays_paired_after_restart_and_dropped_connection(self):
        self.pair()
        ask = self.app()
        ask("key", name="ok")
        self.assertEqual(self.fake.logins[-1], ("A1", True))
        self.fake.drop()
        for _ in range(3):  # the first press can land on the closing connection
            ask("key", name="mute")
        self.assertTrue(test_remote.until(lambda: self.fake.seen[-1][1] == "KEY_MUTE"))

    def test_old_login_is_renewed(self):
        self.pair()
        file = self.folder / "remote-data.json"
        file.write_text(json.dumps({**json.loads(file.read_text()), "renewed": 0}))
        self.fake.tokens.discard("A1")
        self.assertEqual(self.app()("retry")["status"], "ready")
        self.assertEqual(json.loads(file.read_text())["access"], "A2")

    def test_certificate(self):
        self.tv(need_cert=True)
        ask = self.app()
        self.assertEqual(ask("retry")["status"], "certificate")
        p12 = str(self.folder / "app.p12")
        subprocess.run(["openssl", "pkcs12", "-export", "-in", self.folder / "c.pem", "-inkey",
                        self.folder / "k.pem", "-out", p12, "-passout", "pass:abc"], check=True, capture_output=True)
        self.assertIn("failed", ask("cert", file=p12, password="wrong"))
        self.assertEqual(ask("cert", file=p12, password="abc")["status"], "pin")

    def test_tv_off(self):
        self.tv()
        self.fake.server.shutdown(2)
        self.fake.server.close()
        self.assertEqual(self.app()("retry")["status"], "offline")


if __name__ == "__main__":
    unittest.main()
