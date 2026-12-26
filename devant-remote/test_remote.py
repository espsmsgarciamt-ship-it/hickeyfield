"""Runs the remote against a fake VIDAA TV: python3 -m unittest"""
import json
import socket
import ssl
import struct
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import remote


class FakeTv:
    """Speaks the TV's side: TLS, login check, PIN, tokens, sources."""

    def __init__(self, folder, profile="modern", tls=True, need_cert=False, renew=True):
        self.profile, self.context, self.renew = profile, None, renew
        self.seen, self.logins, self.socks = [], [], []
        self.tokens, self.count = set(), 0
        if tls:
            self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            self.context.load_cert_chain(folder / "c.pem", folder / "k.pem")
            if need_cert:
                self.context.verify_mode = ssl.CERT_REQUIRED
                self.context.load_verify_locations(folder / "c.pem")
        self.server = socket.create_server(("127.0.0.1", 0))
        self.port = self.server.getsockname()[1]
        threading.Thread(target=self.accept, daemon=True).start()

    def accept(self):
        while True:
            try:
                sock, _ = self.server.accept()
            except OSError:
                return
            threading.Thread(target=self.serve, args=(sock,), daemon=True).start()

    def serve(self, sock):
        try:
            if self.context:
                sock = self.context.wrap_socket(sock, server_side=True)
            self.socks.append(sock)
            stream = sock.makefile("rb")
            _, body = remote.read_packet(stream)
            if body[:8] != b"\x00\x04MQTT\x04\xc2":
                return
            fields, at = [], 10
            while at < len(body):
                size = struct.unpack("!H", body[at:at + 2])[0]
                fields.append(body[at + 2:at + 2 + size].decode())
                at += 2 + size
            client, user, password = fields
            ok = self.check(client, user, password)
            self.logins.append((password, ok))
            sock.sendall(remote.packet(0x20, bytes([0, 0 if ok else 5])))
            while ok:
                kind, body = remote.read_packet(stream)
                if kind >> 4 == 3:
                    size = struct.unpack("!H", body[:2])[0]
                    self.handle(sock, client, body[2:2 + size].decode(), body[2 + size:].decode())
                elif kind == 0xC0:
                    sock.sendall(remote.packet(0xD0))
        except (OSError, ValueError):
            pass
        finally:
            sock.close()

    def check(self, client, user, password):
        if password in self.tokens:
            return True
        now = int(time.time())
        return any(remote.login(client.split("$")[0], self.profile, t)[1:] == (user, password)
                   for t in range(now - 3, now + 2)) if self.profile != "static" else (
            (user, password) == ("hisenseservice", "multimqttservice"))

    def handle(self, sock, client, topic, payload):
        name = topic.rsplit("/", 1)[1]
        self.seen.append((topic.replace(client, "ID"), payload))

        def say(service, leaf, value):
            sock.sendall(remote.packet(0x30, remote._text(
                f"/remoteapp/mobile/{client}/{service}/data/{leaf}") + value.encode()))
        if name == "vidaa_app_connect" or name == "gettvstate":
            say("ui_service", "authentication", "")
        elif name == "authenticationcode":
            good = json.loads(payload) == {"authNum": 412}
            say("ui_service", name, json.dumps({"result": 1 if good else 100}))
        elif name == "gettoken" and self.renew:
            self.count += 1
            pair = {"accesstoken": f"A{self.count}", "refreshtoken": f"R{self.count}"}
            self.tokens |= set(pair.values())
            say("platform_service", "tokenissuance", json.dumps(pair))
        elif name == "sourcelist":
            say("ui_service", name, json.dumps([{"sourceid": "3", "sourcename": "HDMI1", "displayname": "HDMI 1"}]))

    def drop(self):
        for sock in self.socks:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def until(check):
    end = time.monotonic() + 3
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.02)
    return False


class RemoteTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=tv",
                        "-keyout", self.folder / "k.pem", "-out", self.folder / "c.pem"],
                       check=True, capture_output=True)
        clock = remote.tv_clock
        remote.tv_clock = lambda host: int(time.time())
        self.addCleanup(setattr, remote, "tv_clock", clock)

    def start(self, **options):
        self.fake = FakeTv(self.folder, **options)
        self.addCleanup(self.fake.server.close)
        self.addCleanup(self.fake.drop)
        return self.tv()

    def tv(self):
        return remote.Tv(self.folder, "127.0.0.1", self.fake.port)

    def pair(self, **options):
        tv = self.start(**options)
        tv.connect()
        self.assertEqual(tv.status, "pin", tv.message)
        tv.enter_pin("0412")
        self.assertEqual(tv.status, "ready", tv.message)
        return tv

    def test_known_login(self):
        # Checked against vidaa-toolkit's derive_credentials for the same input.
        self.assertEqual(remote.login("02:11:22:33:44:55", "modern", 1700000000), EXPECTED)

    def test_every_software_generation_pairs(self):
        for profile in remote.PROFILES:
            with self.subTest(profile):
                (self.folder / "remote-data.json").unlink(missing_ok=True)
                self.pair(profile=profile)

    def test_unencrypted_tv(self):
        self.pair(profile="static", tls=False)

    def test_buttons_reach_the_tv(self):
        tv = self.pair()
        for name in remote.KEYS:
            tv.press(name)
        tv.open_app("netflix")
        tv.pick_source(tv.sources()[0]["id"])
        self.assertTrue(until(lambda: self.fake.seen[-1][0].endswith("changesource")))
        sent = [p for t, p in self.fake.seen if t == "/remoteapp/tv/remote_service/ID/actions/sendkey"]
        self.assertEqual(sent, list(remote.KEYS.values()))
        self.assertEqual(json.loads(self.fake.seen[-1][1]), {"sourceid": "3"})
        self.assertIn(("/remoteapp/tv/ui_service/ID/actions/launchapp",
                       json.dumps(remote.APPS["netflix"])), self.fake.seen)

    def test_wrong_pin_then_right_pin(self):
        tv = self.start()
        tv.connect()
        tv.enter_pin("9999")
        self.assertEqual(tv.status, "error")
        tv.connect()
        tv.enter_pin("0412")
        self.assertEqual(tv.status, "ready")

    def test_stays_paired_after_restart_and_dropped_connection(self):
        self.pair()
        tv = self.tv()
        tv.press("ok")
        self.assertEqual(self.fake.logins[-1], ("A1", True))
        self.fake.drop()
        self.assertTrue(until(lambda: not tv.mqtt.alive))
        tv.press("mute")
        self.assertTrue(until(lambda: self.fake.seen[-1][1] == "KEY_MUTE"))

    def test_login_is_renewed_and_refresh_token_works(self):
        tv = self.pair()
        tv.data["renewed"] = 0
        tv.save()
        self.fake.tokens.discard("A1")
        tv = self.tv()
        tv.connect()
        self.assertEqual((tv.status, tv.data["access"]), ("ready", "A2"))

    def test_expired_login_asks_for_a_new_code(self):
        self.pair()
        self.fake.tokens.clear()
        tv = self.tv()
        tv.connect()
        self.assertEqual(tv.status, "pin")

    def test_certificate(self):
        tv = self.start(need_cert=True)
        tv.connect()
        self.assertEqual(tv.status, "certificate", tv.message)
        (self.folder / "vidaa_cert.pem").write_bytes((self.folder / "c.pem").read_bytes())
        (self.folder / "vidaa_key.pem").write_bytes((self.folder / "k.pem").read_bytes())
        tv.connect()
        self.assertEqual(tv.status, "pin", tv.message)

    def test_tv_off(self):
        tv = self.start()
        self.fake.server.shutdown(socket.SHUT_RDWR)
        self.fake.server.close()
        tv.connect()
        self.assertEqual(tv.status, "offline")

    def test_page_needs_its_key(self):
        tv = self.pair()
        server = remote.make_server(tv, 0)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

        def post(path, body, key):
            request = urllib.request.Request(base + path, json.dumps(body).encode(), {"X-Key": key})
            try:
                with opener.open(request) as reply:
                    return reply.status
            except urllib.error.HTTPError as error:
                error.close()
                return error.code
        key = tv.data["page_key"]
        with opener.open(f"{base}/{key}") as page:
            self.assertIn(b"Vol +", page.read())
        self.assertEqual(post("/api/key", {"name": "ok"}, "wrong"), 403)
        self.assertEqual(post("/api/key", {"name": "ok"}, key), 200)
        self.assertEqual(post("/api/key", {"name": "nope"}, key), 400)


EXPECTED = (
    "02:11:22:33:44:55$his$363E21_vidaacommon_001",
    "his$6239759786369374312",
    "E4B16BE39DA56468522CACF7411FB50F",
)

if __name__ == "__main__":
    unittest.main()
