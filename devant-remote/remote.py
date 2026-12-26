#!/usr/bin/env python3
"""A simple phone remote for Devant (VIDAA) smart TVs.

Run it on a computer on the same Wi-Fi as the TV, then open the address it
prints in your phone's browser. Needs Python 3.9+ and nothing else.

    python3 remote.py                    find the TV by itself
    python3 remote.py --tv 192.168.1.50  use this TV address

Unofficial. The VIDAA protocol details come from public MIT-licensed research:
github.com/Akhilgovind02/vidaa-toolkit and github.com/Svonja06/vidaa-remote.
"""
import argparse
import concurrent.futures
import email.utils
import hashlib
import json
import os
import queue
import secrets
import socket
import ssl
import struct
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
TV_PORT = 36669
DAY = 86400

KEYS = {
    "power": "KEY_POWER", "up": "KEY_UP", "down": "KEY_DOWN", "left": "KEY_LEFT",
    "right": "KEY_RIGHT", "ok": "KEY_OK", "back": "KEY_RETURNS", "home": "KEY_HOME",
    "menu": "KEY_MENU", "volup": "KEY_VOLUMEUP", "voldown": "KEY_VOLUMEDOWN",
    "mute": "KEY_MUTE",
}
APPS = {
    "netflix": {"name": "Netflix", "urlType": 37, "storeType": 0, "url": "netflix"},
    "youtube": {"name": "YouTube", "urlType": 37, "storeType": 0, "url": "youtube"},
}


class Refused(Exception):
    """The TV answered but did not accept this login."""


class CertificateNeeded(Exception):
    """The TV wants the VIDAA app's client certificate."""


# --- MQTT 3.1.1, only the parts the TV needs ---------------------------------

def _text(value):
    raw = value.encode()
    return struct.pack("!H", len(raw)) + raw


def packet(kind, body=b""):
    size, length = len(body), b""
    while True:
        size, digit = divmod(size, 128)
        length += bytes([digit | (0x80 if size else 0)])
        if not size:
            return bytes([kind]) + length + body


def read_packet(stream):
    head = stream.read(1)
    if not head:
        raise ConnectionError("the TV closed the connection")
    size = shift = 0
    while True:
        byte = stream.read(1)
        if not byte:
            raise ConnectionError("the TV closed the connection")
        size |= (byte[0] & 127) << shift
        shift += 7
        if byte[0] < 128:
            break
    body = stream.read(size)
    if len(body) != size:
        raise ConnectionError("the TV closed the connection")
    return head[0], body


class Mqtt:
    KEEPALIVE = 30

    def __init__(self, host, port, client_id, user, password, context):
        raw = socket.create_connection((host, port), timeout=5)
        try:
            self.sock = context.wrap_socket(raw) if context else raw
        except BaseException:
            raw.close()
            raise
        try:
            self.stream = self.sock.makefile("rb")
            self.sock.sendall(packet(0x10, _text("MQTT") + b"\x04\xc2" + struct.pack(
                "!H", self.KEEPALIVE) + _text(client_id) + _text(user) + _text(password)))
            kind, body = read_packet(self.stream)
            if kind != 0x20 or len(body) != 2:
                raise ConnectionError("unexpected answer from the TV")
            if body[1]:
                raise Refused(f"code {body[1]}")
        except BaseException:
            self.sock.close()
            raise
        # Silence for longer than two pings means the TV is gone.
        self.sock.settimeout(self.KEEPALIVE * 2)
        self.messages = queue.Queue(maxsize=500)
        self.alive = True
        self._lock = threading.Lock()
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._ping, daemon=True).start()

    def _send(self, data):
        try:
            with self._lock:
                self.sock.sendall(data)
        except OSError:
            self.close()
            raise

    def _read(self):
        try:
            while self.alive:
                kind, body = read_packet(self.stream)
                if kind >> 4 != 3:
                    continue
                size = struct.unpack("!H", body[:2])[0]
                topic = body[2:2 + size].decode("utf-8", "replace")
                start = 2 + size + (2 if kind & 6 else 0)
                if self.messages.full():
                    self.messages.get_nowait()
                self.messages.put((topic, body[start:].decode("utf-8", "replace")))
        except (OSError, ValueError, struct.error):
            pass
        self.close()

    def _ping(self):
        while self.alive:
            time.sleep(self.KEEPALIVE / 2)
            try:
                if self.alive:
                    self._send(packet(0xC0))
            except OSError:
                return

    def subscribe(self, topics):
        self._send(packet(0x82, b"\x00\x01" + b"".join(_text(t) + b"\x00" for t in topics)))

    def publish(self, topic, payload=""):
        self._send(packet(0x30, _text(topic) + payload.encode()))

    def wait(self, *endings, timeout=6):
        """The next message whose topic has one of these endings, or None."""
        end = time.monotonic() + timeout
        while self.alive and time.monotonic() < end:
            try:
                topic, payload = self.messages.get(timeout=0.2)
            except queue.Empty:
                continue
            if topic.endswith(endings):
                return topic, payload
        return None

    def close(self):
        self.alive = False
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.sock.close()


# --- VIDAA login -------------------------------------------------------------

def _md5(value):
    return hashlib.md5(value.encode()).hexdigest().upper()


def login(device_id, profile, now):
    """(client id, user name, password) for one generation of VIDAA software."""
    if profile == "static":
        return device_id.replace(":", "") + "$normal", "hisenseservice", "multimqttservice"
    client_id = "{}$his${}_vidaacommon_001".format(
        device_id, _md5("38D65DC30F45109A369A86FCE866A85B$" + device_id)[:6])
    salt = "h!i@s#$v%i^d&a*a" if profile == "modern" else "h*i&s%e!r^v0i1c9"
    user = now if profile == "older" else now ^ 6239759785777146216
    check = sum(int(d) for d in str(now)) % 10
    return client_id, f"his${user}", _md5(f"{now}${_md5(f'his{check}{salt}')[:6]}")


PROFILES = ("modern", "middle", "older", "static")


def tv_clock(host):
    """The login depends on the time, so use the TV's own clock if it shares it."""
    for port in (18400, 38400):
        try:
            url = f"http://{host}:{port}/MediaServer/rendererdevicedesc.xml"
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(url, timeout=2) as reply:
                return int(email.utils.parsedate_to_datetime(reply.headers["Date"]).timestamp())
        except (OSError, TypeError, ValueError):
            pass
    return int(time.time())


def my_address():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # sends nothing; just picks the right network
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def find_tv(port=TV_PORT):
    """Look for the VIDAA port on every address of the home network."""
    base = my_address().rsplit(".", 1)[0]

    def probe(host):
        try:
            socket.create_connection((host, port), timeout=1).close()
            return host
        except OSError:
            return None

    with concurrent.futures.ThreadPoolExecutor(64) as pool:
        return next((h for h in pool.map(probe, (f"{base}.{n}" for n in range(1, 255))) if h), None)


class Tv:
    """Keeps one connection to the TV and knows what the phone should show."""

    def __init__(self, folder=HERE, host=None, port=TV_PORT):
        self.folder, self.fixed_host, self.port = Path(folder), host, port
        self.file = self.folder / "remote-data.json"
        try:
            self.data = json.loads(self.file.read_text())
        except (OSError, ValueError):
            self.data = {}
        if "device_id" not in self.data:
            raw = bytearray(secrets.token_bytes(6))
            raw[0] = raw[0] & 0xFE | 2
            self.data["device_id"] = ":".join(f"{b:02x}" for b in raw)
        self.data.setdefault("page_key", secrets.token_hex(4))
        self.save()
        self.mqtt, self.client_id = None, ""
        self.status, self.message = "connecting", "Looking for your TV…"
        self.lock = threading.RLock()

    def save(self):
        # Holds the TV's login, so keep it readable by this user only.
        temp = self.file.with_suffix(".tmp")
        with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
            json.dump(self.data, f, indent=2)
        os.replace(temp, self.file)

    def _set(self, status, message=""):
        self.status, self.message = status, message

    # Connecting

    def _context(self):
        # The TV uses a self-signed certificate and old encryption settings.
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.set_ciphers("DEFAULT:@SECLEVEL=0")
        cert, key = self.folder / "vidaa_cert.pem", self.folder / "vidaa_key.pem"
        has_cert = cert.exists() and key.exists()
        if has_cert:
            context.load_cert_chain(cert, key)
        return context, has_cert

    def _open(self, host, profile, password=None):
        context, has_cert = self._context()
        client_id, user, first_password = login(self.data["device_id"], profile, tv_clock(host))
        args = (host, self.port, client_id, user, password or first_password)
        try:
            mqtt = Mqtt(*args, context)
        except (ConnectionRefusedError, TimeoutError):
            raise
        except (ssl.SSLError, ConnectionError) as error:
            mqtt = None
            if "ALERT" not in str(error).upper():  # an alert means the TV does use encryption
                try:
                    mqtt = Mqtt(*args, None)  # early models have none
                except OSError:
                    pass
            if not mqtt:
                if has_cert:
                    raise ConnectionError(f"secure connection failed: {error}") from error
                raise CertificateNeeded from error
        self.client_id = client_id
        mine = f"/remoteapp/mobile/{client_id}/"
        mqtt.subscribe(
            [mine + "ui_service/data/" + n for n in (
                "authentication", "authenticationcode", "tokenissuance", "state",
                "gettvstate", "sourcelist", "vidaa_app_connect")]
            + [mine + "platform_service/data/tokenissuance",
               "/remoteapp/mobile/broadcast/ui_service/state"])
        return mqtt

    def _tell(self, service, name, payload="", kind="actions"):
        if not isinstance(payload, str):
            payload = json.dumps(payload)
        self.mqtt.publish(f"/remoteapp/tv/{service}/{self.client_id}/{kind}/{name}", payload)

    def connect(self):
        with self.lock:
            if self.mqtt and self.mqtt.alive:
                return
            try:
                self._connect()
            except CertificateNeeded:
                self._set("certificate", "This TV wants the VIDAA app's certificate. "
                          "See “If the TV asks for a certificate” in the README.")
            except Refused:
                self._set("error", "The TV refused the connection. See the README.")
            except OSError as error:
                self._set("offline", f"Can't reach the TV. Is it on? ({error})")

    def _connect(self):
        host = self.fixed_host or self.data.get("host")
        if host and not self.fixed_host:
            try:
                socket.create_connection((host, self.port), timeout=2).close()
            except OSError:
                host = None  # the TV may have a new address
        host = host or find_tv(self.port)
        if not host:
            return self._set("offline", "TV not found. Turn it on and check that it's on the same Wi-Fi.")
        if self.data.get("paired") and self._reconnect(host):
            return
        self._set("connecting", "Connecting…")
        refused = None
        for profile in PROFILES:
            try:
                self.mqtt = self._open(host, profile)
            except Refused as error:
                refused = error
                continue
            self.data.update(host=host, profile=profile)
            self.save()
            return self._ask_for_pin()
        if not self._context()[1]:
            raise CertificateNeeded
        raise refused

    def _reconnect(self, host):
        """Log in with what pairing gave us. False means we must pair again."""
        profile = self.data["profile"]
        # The TV also takes the longer-lived refresh token as a password.
        passwords = [None] if profile == "static" else [
            self.data.get("access"), self.data.get("refresh")]
        for password in passwords:
            try:
                self.mqtt = self._open(host, profile, password)
            except Refused:
                continue
            self.data["host"] = host
            self.save()
            self._set("ready")
            self.renew()
            return True
        self.data["paired"] = False
        self.save()
        return False

    # Pairing

    def _ask_for_pin(self):
        if self.data["profile"] == "static":
            self._tell("ui_service", "gettvstate")
        else:
            self._tell("ui_service", "vidaa_app_connect",
                       {"app_version": 2, "connect_result": 0, "device_type": "Mobile App"})
        answer = self.mqtt.wait("ui_service/data/authentication", "data/tokenissuance",
                                "ui_service/data/gettvstate", "ui_service/data/state", timeout=8)
        if answer and answer[0].endswith("authentication"):
            return self._set("pin", "Enter the 4-digit code shown on the TV")
        if answer and self._keep_token(answer) or answer and self.data["profile"] == "static":
            return self._paired()
        self.mqtt.close()
        self._set("error", "The TV didn't show a code. Make sure it's on, then try again.")

    def enter_pin(self, pin):
        with self.lock:
            if self.status != "pin" or not self.mqtt or not self.mqtt.alive:
                self.connect()
                return
            self._tell("ui_service", "authenticationcode", {"authNum": int(pin)})
            answer = self.mqtt.wait("ui_service/data/authenticationcode")
            try:
                accepted = answer and int(json.loads(answer[1])["result"]) == 1
            except (ValueError, KeyError, TypeError):
                accepted = False
            if not accepted:
                self.mqtt.close()
                self._set("error", "That code didn't work. Try again for a new one.")
                return
            if self.data["profile"] == "static":
                return self._paired()
            self._tell("platform_service", "gettoken", {"refreshtoken": ""}, "data")
            if not self._keep_token(self.mqtt.wait("data/tokenissuance", timeout=10)):
                self.mqtt.close()
                self._set("error", "The TV accepted the code but didn't finish pairing. Try again.")
                return
            self._paired()
            # The paired login replaces the first one.
            self.mqtt.close()
            self.connect()

    def _paired(self):
        self.data["paired"] = True
        self.save()
        self._set("ready")

    def _keep_token(self, answer):
        try:
            token = json.loads(answer[1])
            self.data.update(access=token["accesstoken"],
                             refresh=token.get("refreshtoken") or self.data.get("refresh"),
                             renewed=time.time())
        except (ValueError, KeyError, TypeError):
            return False
        self.save()
        return True

    def renew(self):
        """Logins last about two days, so get a new one daily."""
        if self.data["profile"] == "static" or time.time() - self.data.get("renewed", 0) < DAY:
            return
        self._tell("platform_service", "gettoken", {"refreshtoken": self.data.get("refresh", "")}, "data")
        self._keep_token(self.mqtt.wait("data/tokenissuance"))

    # Using the remote

    def _ready(self):
        self.connect()
        if self.status != "ready":
            raise ConnectionError(self.message)

    def press(self, name):
        with self.lock:
            self._ready()
            self._tell("remote_service", "sendkey", KEYS[name])

    def open_app(self, name):
        with self.lock:
            self._ready()
            self._tell("ui_service", "launchapp", APPS[name])

    def sources(self):
        with self.lock:
            self._ready()
            self._tell("ui_service", "sourcelist")
            answer = self.mqtt.wait("ui_service/data/sourcelist")
        try:
            rows = json.loads(answer[1])
            if isinstance(rows, dict):
                rows = rows.get("sourcelist") or list(rows.values())
            return [{"id": str(r["sourceid"]),
                     "name": r.get("displayname") or r.get("sourcename") or str(r["sourceid"])}
                    for r in rows]
        except (ValueError, KeyError, TypeError, AttributeError):
            raise ConnectionError("The TV didn't list its inputs.") from None

    def pick_source(self, source_id):
        with self.lock:
            self._ready()
            self._tell("ui_service", "changesource", {"sourceid": source_id})

    def watch(self):
        """Stay connected in the background and keep the login fresh."""
        while True:
            try:
                with self.lock:
                    if self.mqtt and self.mqtt.alive:
                        if self.status == "ready":
                            self.renew()
                    # Don't make the TV pop up codes on its own once something failed.
                    elif self.data.get("paired") or self.status in ("connecting", "offline"):
                        self.connect()
                    elif self.status == "pin":
                        self._set("error", "The code timed out. Try again for a new one.")
            except OSError:
                pass
            time.sleep(10)


# --- The page your phone opens -----------------------------------------------

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>TV Remote</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="mobile-web-app-capable" content="yes">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;min-height:100dvh;background:#15171c;color:#f2f3f5;font:17px system-ui,sans-serif;
 display:flex;justify-content:center;touch-action:manipulation;-webkit-user-select:none;user-select:none}
main{width:100%;max-width:380px;padding:20px 20px calc(20px + env(safe-area-inset-bottom));
 display:flex;flex-direction:column;gap:18px}
#status{min-height:1.4em;text-align:center;color:#b4b9c4;margin:0}
#status.bad{color:#ffb3a8}
button{font:inherit;font-weight:600;color:inherit;background:#2a2e37;border:0;border-radius:16px;
 min-height:60px;padding:8px;cursor:pointer;touch-action:manipulation}
button:active{background:#454b59}
button:focus-visible,input:focus-visible{outline:3px solid #8ab4ff;outline-offset:2px}
.row{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.two{grid-template-columns:1fr 1fr}
.power{background:#a3271f}
.pad{display:grid;grid-template:repeat(3,84px)/repeat(3,1fr);gap:8px;background:#1e2128;
 border-radius:32px;padding:12px}
.pad button{font-size:24px}
.pad .ok{background:#f2f3f5;color:#15171c;font-size:20px}
#netflix{background:#b20710}#youtube{background:#f2f3f5;color:#15171c}
form,#inputs{display:flex;flex-direction:column;gap:12px}
input{font:600 32px system-ui;letter-spacing:.4em;text-align:center;padding:14px;border-radius:16px;
 border:2px solid #69707f;background:#1e2128;color:inherit;width:100%}
.go{background:#8ab4ff;color:#10131a}
[hidden]{display:none!important}
</style></head><body><main>
<p id="status" role="status">Connecting…</p>
<button id="retry" class="go" hidden>Try again</button>
<form id="pin" hidden><input id="code" inputmode="numeric" autocomplete="off" maxlength="4"
 pattern="[0-9]{4}" required aria-label="4-digit code on the TV"><button class="go">Connect</button></form>
<div id="inputs" hidden></div>
<div id="remote" style="display:flex;flex-direction:column;gap:18px" hidden>
<div class="row two"><button class="power" data-key="power">Power</button><button id="source">Source</button></div>
<div class="pad">
<span></span><button data-key="up" data-hold aria-label="Up">▲</button><span></span>
<button data-key="left" data-hold aria-label="Left">◀</button><button class="ok" data-key="ok">OK</button>
<button data-key="right" data-hold aria-label="Right">▶</button>
<span></span><button data-key="down" data-hold aria-label="Down">▼</button><span></span></div>
<div class="row"><button data-key="back">Back</button><button data-key="home">Home</button><button data-key="menu">Menu</button></div>
<div class="row"><button data-key="voldown" data-hold aria-label="Volume down">Vol −</button><button data-key="mute">Mute</button>
<button data-key="volup" data-hold aria-label="Volume up">Vol +</button></div>
<div class="row two"><button id="netflix" data-app="netflix">Netflix</button><button id="youtube" data-app="youtube">YouTube</button></div>
</div></main><script>
const $=id=>document.getElementById(id), key=location.pathname.slice(1);
let busy=false, noteUntil=0;
async function call(path,body){
  const r=await fetch('/api/'+path,{method:'POST',headers:{'X-Key':key},body:JSON.stringify(body||{})});
  const d=await r.json(); if(!r.ok) throw Error(d.message||'Something went wrong'); return d}
function note(text,bad){$('status').textContent=text;$('status').className=bad?'bad':''}
function fail(e){note(e instanceof TypeError?"Can't reach the remote program. Is the computer on?":e.message,true);
  noteUntil=Date.now()+4000}
function show(d){
  $('remote').hidden=d.status!=='ready'; if(d.status!=='ready') $('inputs').hidden=true;
  const wasPin=!$('pin').hidden; $('pin').hidden=d.status!=='pin';
  if(d.status==='pin'&&!wasPin){$('code').value='';$('code').focus()}
  $('retry').hidden=!['error','certificate','offline'].includes(d.status);
  if(Date.now()>noteUntil) note(d.status==='ready'?'Connected':d.message,!$('retry').hidden)}
async function poll(){if(!busy&&!document.hidden){try{show(await call('status'))}catch(e){fail(e)}}}
async function wait(text,path,body){busy=true;note(text);try{const d=await call(path,body);noteUntil=0;show(d)}catch(e){fail(e)}busy=false}
const press=k=>call('key',{name:k}).catch(fail);
document.querySelectorAll('[data-key]').forEach(b=>{
  let timer, sent=false;
  const stop=()=>clearTimeout(timer);
  if('hold' in b.dataset){
    b.addEventListener('pointerdown',e=>{if(e.button)return;sent=true;press(b.dataset.key);
      const again=async()=>{await press(b.dataset.key);if(timer)timer=setTimeout(again,150)};
      timer=setTimeout(again,450)});
    for(const n of ['pointerup','pointerleave','pointercancel'])b.addEventListener(n,()=>{stop();timer=0});
    b.addEventListener('contextmenu',e=>e.preventDefault());
  }
  b.addEventListener('click',()=>{if(!sent)press(b.dataset.key);sent=false})});
document.querySelectorAll('[data-app]').forEach(b=>b.onclick=()=>call('app',{name:b.dataset.app}).catch(fail));
$('source').onclick=async()=>{const box=$('inputs');if(!box.hidden){box.hidden=true;return}
  try{const d=await call('sources');box.textContent='';box.append(...d.sources.map(s=>{const b=document.createElement('button');
    b.textContent=s.name;b.onclick=()=>{box.hidden=true;call('source',{id:s.id}).catch(fail)};return b}));box.hidden=false}
  catch(e){fail(e)}};
$('pin').onsubmit=e=>{e.preventDefault();wait('Checking…','pin',{pin:$('code').value})};
$('retry').onclick=()=>wait('Looking for your TV…','retry');
poll();setInterval(poll,2000);
</script></body></html>"""


def make_server(tv, port):
    class Handler(BaseHTTPRequestHandler):
        timeout = 30

        def _reply(self, code, body, kind="application/json"):
            body = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(body)

        def _allowed(self, given):
            # The key keeps other websites and guests on the Wi-Fi off the remote.
            return secrets.compare_digest(given.encode(), tv.data["page_key"].encode())

        def do_GET(self):
            if self._allowed(self.path.split("?")[0][1:]):
                self._reply(200, PAGE.encode(), "text/html")
            else:
                self._reply(404, b"Open the full address shown on your computer.", "text/plain")

        def do_POST(self):
            if not self._allowed(self.headers.get("X-Key", "")):
                return self._reply(403, {"message": "Open the full address shown on your computer."})
            try:
                size = int(self.headers.get("Content-Length", 0))
                if not 0 <= size <= 1000:
                    raise ValueError
                body = json.loads(self.rfile.read(size) or b"{}")
                action = self.path
                if action == "/api/key":
                    tv.press(body["name"])
                elif action == "/api/app":
                    tv.open_app(body["name"])
                elif action == "/api/sources":
                    return self._reply(200, {"sources": tv.sources()})
                elif action == "/api/source":
                    tv.pick_source(str(body["id"]))
                elif action == "/api/pin":
                    pin = str(body["pin"])
                    if not (len(pin) == 4 and pin.isascii() and pin.isdigit()):
                        return self._reply(400, {"message": "The code is 4 digits."})
                    tv.enter_pin(pin)
                elif action == "/api/retry":
                    tv.connect()
                elif action != "/api/status":
                    return self._reply(404, {"message": "Unknown action"})
                self._reply(200, {"status": tv.status, "message": tv.message})
            except (ValueError, KeyError, TypeError, AttributeError):
                self._reply(400, {"message": "Bad request"})
            except OSError as error:
                self._reply(503, {"message": str(error)})

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("0.0.0.0", port), Handler)


def main():
    options = argparse.ArgumentParser(description="Phone remote for Devant (VIDAA) TVs")
    options.add_argument("--tv", metavar="ADDRESS", help="the TV's IP address, if it isn't found")
    options.add_argument("--port", type=int, default=8765, help="port for the phone page")
    args = options.parse_args()
    tv = Tv(host=args.tv)
    server = make_server(tv, args.port)
    threading.Thread(target=tv.watch, daemon=True).start()
    print("\nOpen this on your phone (same Wi-Fi):\n")
    print(f"    http://{my_address()}:{args.port}/{tv.data['page_key']}\n")
    print("Keep this window open while you use the remote. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
