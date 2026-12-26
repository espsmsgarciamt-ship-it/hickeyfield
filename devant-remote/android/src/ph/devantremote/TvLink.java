package ph.devantremote;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.NoRouteToHostException;
import java.net.Proxy;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.net.ssl.X509ExtendedTrustManager;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The connection to a VIDAA TV. Same behaviour as ../remote.py; no Android classes, so it runs in tests. */
final class TvLink {
    static final int TV_PORT = 36669;
    private static final long DAY = 86400_000L;
    private static final String[] PROFILES = {"modern", "middle", "older", "static"};
    private static final Map<String, String> KEYS = new HashMap<>();

    static {
        String[] keys = {"power", "POWER", "up", "UP", "down", "DOWN", "left", "LEFT", "right", "RIGHT",
            "ok", "OK", "back", "RETURNS", "home", "HOME", "menu", "MENU", "volup", "VOLUMEUP",
            "voldown", "VOLUMEDOWN", "mute", "MUTE"};
        for (int i = 0; i < keys.length; i += 2) KEYS.put(keys[i], "KEY_" + keys[i + 1]);
    }

    /** The TV answered but did not accept this login. */
    private static final class Refused extends Exception { }

    /** The TV wants the VIDAA app's client certificate. */
    private static final class CertificateNeeded extends Exception { }

    private final File folder;
    private final String fixedHost;
    private final int port;
    private final JSONObject data;
    private Mqtt mqtt;
    private String clientId = "";
    private volatile String[] state = {"connecting", "Looking for your TV…"};

    TvLink(File folder, String fixedHost, int port) throws IOException {
        this.folder = folder;
        this.fixedHost = fixedHost;
        this.port = port;
        JSONObject saved = new JSONObject();
        try {
            saved = new JSONObject(new String(Files.readAllBytes(file("remote-data.json").toPath()),
                StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            // First run.
        }
        data = saved;
        if (!data.has("device_id")) {
            byte[] raw = new byte[6];
            new SecureRandom().nextBytes(raw);
            raw[0] = (byte) (raw[0] & 0xFE | 2);
            StringBuilder id = new StringBuilder();
            for (byte b : raw) id.append(id.length() > 0 ? ":" : "").append(String.format("%02x", b));
            put("device_id", id.toString());
            save();
        }
    }

    private File file(String name) {
        return new File(folder, name);
    }

    private void put(String key, Object value) {
        try {
            data.put(key, value);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private void save() throws IOException {
        File temp = file("remote-data.tmp");
        try (OutputStream out = new FileOutputStream(temp)) {
            out.write(data.toString().getBytes(StandardCharsets.UTF_8));
        }
        if (!temp.renameTo(file("remote-data.json"))) throw new IOException("Couldn't save the pairing");
    }

    private void set(String status, String message) {
        state = new String[] {status, message};
    }

    JSONObject status() {
        String[] now = state;
        return object("status", now[0], "message", now[1]);
    }

    static JSONObject object(Object... pairs) {
        try {
            JSONObject o = new JSONObject();
            for (int i = 0; i < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]);
            return o;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    // MQTT 3.1.1, only the parts the TV needs

    private static final class Mqtt {
        final Socket socket;
        final OutputStream out;
        final LinkedBlockingQueue<String[]> messages = new LinkedBlockingQueue<>(500);
        volatile boolean alive = true;

        Mqtt(String host, int port, String[] login, SSLContext tls) throws IOException, Refused {
            Socket s = new Socket();
            try {
                s.connect(new InetSocketAddress(host, port), 5000);
                s.setSoTimeout(5000);
                s.setTcpNoDelay(true);
                if (tls != null) {
                    SSLSocket secure = (SSLSocket) tls.getSocketFactory().createSocket(s, host, port, true);
                    s = secure;
                    allowOldEncryption(secure);
                    secure.startHandshake();
                }
                socket = s;
                out = s.getOutputStream();
                DataInputStream in = new DataInputStream(s.getInputStream());
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                text(body, "MQTT");
                body.write(new byte[] {4, (byte) 0xC2, 0, 30});
                for (String part : login) text(body, part);
                send(0x10, body.toByteArray());
                int[] kind = new int[1];
                byte[] answer = read(in, kind);
                if (kind[0] != 0x20 || answer.length != 2) throw new EOFException("unexpected answer from the TV");
                if (answer[1] != 0) throw new Refused();
                s.setSoTimeout(60000); // longer than two pings: the TV is gone
                start(() -> listen(in));
                start(this::ping);
            } catch (IOException | Refused | RuntimeException e) {
                s.close();
                throw e;
            }
        }

        private static void start(Runnable work) {
            Thread t = new Thread(work);
            t.setDaemon(true);
            t.start();
        }

        /** TVs keep old encryption for years, so accept what the phone still can do. */
        private static void allowOldEncryption(SSLSocket s) {
            List<String> versions = new ArrayList<>();
            for (String v : s.getSupportedProtocols()) if (v.startsWith("TLS")) versions.add(v);
            s.setEnabledProtocols(versions.toArray(new String[0]));
            List<String> ciphers = new ArrayList<>();
            for (String c : s.getSupportedCipherSuites()) {
                if (!c.contains("_anon_") && !c.contains("NULL") && !c.contains("EXPORT") && !c.contains("FALLBACK")
                    && !c.contains("PSK")) ciphers.add(c);
            }
            s.setEnabledCipherSuites(ciphers.toArray(new String[0]));
        }

        private static void text(ByteArrayOutputStream out, String value) {
            byte[] raw = value.getBytes(StandardCharsets.UTF_8);
            out.write(raw.length >> 8);
            out.write(raw.length);
            out.write(raw, 0, raw.length);
        }

        private synchronized void send(int kind, byte[] body) throws IOException {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            all.write(kind);
            int size = body.length;
            do {
                int digit = size % 128;
                size /= 128;
                all.write(size > 0 ? digit | 0x80 : digit);
            } while (size > 0);
            all.write(body, 0, body.length);
            try {
                out.write(all.toByteArray());
                out.flush();
            } catch (IOException e) {
                close();
                throw e;
            }
        }

        private static byte[] read(DataInputStream in, int[] kind) throws IOException {
            kind[0] = in.readUnsignedByte();
            int size = 0;
            for (int shift = 0; ; shift += 7) {
                int b = in.readUnsignedByte();
                size |= (b & 127) << shift;
                if (b < 128) break;
                if (shift == 21) throw new IOException("unexpected answer from the TV");
            }
            if (size > 4_000_000) throw new IOException("unexpected answer from the TV");
            byte[] body = new byte[size];
            in.readFully(body);
            return body;
        }

        private void listen(DataInputStream in) {
            int[] kind = new int[1];
            try {
                while (alive) {
                    byte[] b = read(in, kind);
                    if (kind[0] >> 4 != 3) continue;
                    int size = (b[0] & 255) << 8 | b[1] & 255;
                    int start = 2 + size + ((kind[0] & 6) != 0 ? 2 : 0);
                    String[] message = {new String(b, 2, size, StandardCharsets.UTF_8),
                        new String(b, start, b.length - start, StandardCharsets.UTF_8)};
                    while (!messages.offer(message)) messages.poll();
                }
            } catch (IOException | IndexOutOfBoundsException e) {
                // Closed; the next button press reconnects.
            }
            close();
        }

        private void ping() {
            while (alive) {
                try {
                    Thread.sleep(15000);
                    if (alive) send(0xC0, new byte[0]);
                } catch (IOException | InterruptedException e) {
                    return;
                }
            }
        }

        void subscribe(List<String> topics) throws IOException {
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            body.write(0);
            body.write(1);
            for (String t : topics) {
                text(body, t);
                body.write(0);
            }
            send(0x82, body.toByteArray());
        }

        void publish(String topic, String payload) throws IOException {
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            text(body, topic);
            byte[] raw = payload.getBytes(StandardCharsets.UTF_8);
            body.write(raw, 0, raw.length);
            send(0x30, body.toByteArray());
        }

        /** The next message whose topic has one of these endings, or null. */
        String[] await(int seconds, String... endings) {
            long end = System.nanoTime() + seconds * 1_000_000_000L;
            while (alive && System.nanoTime() < end) {
                try {
                    String[] m = messages.poll(200, TimeUnit.MILLISECONDS);
                    if (m != null) for (String e : endings) if (m[0].endsWith(e)) return m;
                } catch (InterruptedException e) {
                    return null;
                }
            }
            return null;
        }

        void close() {
            alive = false;
            try {
                socket.close();
            } catch (IOException e) {
                // Already gone.
            }
        }
    }

    // Login

    private static String md5(String value) {
        try {
            StringBuilder hex = new StringBuilder();
            for (byte b : MessageDigest.getInstance("MD5").digest(value.getBytes(StandardCharsets.UTF_8))) {
                hex.append(String.format("%02X", b));
            }
            return hex.toString();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** {client id, user name, password} for one generation of VIDAA software. */
    static String[] login(String device, String profile, long now) {
        if (profile.equals("static")) {
            return new String[] {device.replace(":", "") + "$normal", "hisenseservice", "multimqttservice"};
        }
        String id = device + "$his$" + md5("38D65DC30F45109A369A86FCE866A85B$" + device).substring(0, 6)
            + "_vidaacommon_001";
        String salt = profile.equals("modern") ? "h!i@s#$v%i^d&a*a" : "h*i&s%e!r^v0i1c9";
        long user = profile.equals("older") ? now : now ^ 6239759785777146216L;
        int check = 0;
        for (char c : Long.toString(now).toCharArray()) check += c - '0';
        return new String[] {id, "his$" + user,
            md5(now + "$" + md5("his" + check % 10 + salt).substring(0, 6))};
    }

    /** The login depends on the time, so use the TV's own clock if it shares it. */
    private static long tvClock(String host) {
        for (int p : new int[] {18400, 38400}) {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL("http", host, p,
                    "/MediaServer/rendererdevicedesc.xml").openConnection(Proxy.NO_PROXY);
                c.setConnectTimeout(2000);
                c.setReadTimeout(2000);
                long date = c.getDate();
                c.disconnect();
                if (date > 0) return date / 1000;
            } catch (IOException e) {
                // Not shared on this port.
            }
        }
        return System.currentTimeMillis() / 1000;
    }

    private boolean hasCertificate() {
        return file("vidaa.p12").exists();
    }

    private static KeyStore open(byte[] p12, String password) throws IOException, GeneralSecurityException {
        KeyStore store = KeyStore.getInstance("PKCS12");
        store.load(new java.io.ByteArrayInputStream(p12), password.toCharArray());
        return store;
    }

    /** Keep the VIDAA certificate the owner picked. */
    synchronized void useCertificate(byte[] p12, String password) throws IOException {
        try {
            new OnlyKey(open(p12, password), password);
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            throw new IOException("That file or password didn't work.");
        }
        try (OutputStream out = new FileOutputStream(file("vidaa.p12"))) {
            out.write(p12);
        }
        put("p12_password", password);
        save();
        connect();
    }

    private SSLContext tls() throws IOException {
        try {
            KeyManager[] keys = null;
            if (hasCertificate()) {
                String password = data.optString("p12_password");
                keys = new KeyManager[] {new OnlyKey(
                    open(Files.readAllBytes(file("vidaa.p12").toPath()), password), password)};
            }
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(keys, new TrustManager[] {new AnyTv()}, null);
            return context;
        } catch (GeneralSecurityException e) {
            throw new IOException("The certificate couldn't be used", e);
        }
    }

    /** Offers its certificate even if the TV's list of accepted issuers is incomplete. */
    private static final class OnlyKey extends X509ExtendedKeyManager {
        private final PrivateKey key;
        private final X509Certificate[] chain;

        OnlyKey(KeyStore store, String password) throws GeneralSecurityException {
            for (String alias : Collections.list(store.aliases())) {
                if (!store.isKeyEntry(alias)) continue;
                key = (PrivateKey) store.getKey(alias, password.toCharArray());
                Certificate[] certs = store.getCertificateChain(alias);
                chain = new X509Certificate[certs.length];
                for (int i = 0; i < certs.length; i++) chain[i] = (X509Certificate) certs[i];
                return;
            }
            throw new GeneralSecurityException("no key in the file");
        }

        @Override public String chooseClientAlias(String[] types, Principal[] issuers, Socket s) { return "tv"; }
        @Override public String chooseEngineClientAlias(String[] types, Principal[] issuers, SSLEngine e) { return "tv"; }
        @Override public String[] getClientAliases(String type, Principal[] issuers) { return new String[] {"tv"}; }
        @Override public String[] getServerAliases(String type, Principal[] issuers) { return null; }
        @Override public String chooseServerAlias(String type, Principal[] issuers, Socket s) { return null; }
        @Override public X509Certificate[] getCertificateChain(String alias) { return chain; }
        @Override public PrivateKey getPrivateKey(String alias) { return key; }
    }

    /** TVs use self-signed certificates, so there is nothing to check them against. Home network only. */
    private static final class AnyTv extends X509ExtendedTrustManager {
        @Override public void checkClientTrusted(X509Certificate[] c, String a) { }
        @Override public void checkServerTrusted(X509Certificate[] c, String a) { }
        @Override public void checkClientTrusted(X509Certificate[] c, String a, Socket s) { }
        @Override public void checkServerTrusted(X509Certificate[] c, String a, Socket s) { }
        @Override public void checkClientTrusted(X509Certificate[] c, String a, SSLEngine e) { }
        @Override public void checkServerTrusted(X509Certificate[] c, String a, SSLEngine e) { }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }

    // Connecting

    /** This phone's address on the Wi-Fi, or null. */
    private static String myAddress() throws IOException {
        String found = null;
        for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!n.isUp() || n.isLoopback()) continue;
            for (InetAddress a : Collections.list(n.getInetAddresses())) {
                if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                if (n.getName().startsWith("wlan")) return a.getHostAddress();
                if (found == null) found = a.getHostAddress();
            }
        }
        return found;
    }

    private static boolean answers(String host, int port, int millis) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, port), millis);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    /** Look for the VIDAA port on every address of the home network. */
    private String findTv() throws IOException {
        String me = myAddress();
        if (me == null) return null;
        String base = me.substring(0, me.lastIndexOf('.') + 1);
        ExecutorService pool = Executors.newFixedThreadPool(64);
        try {
            List<Future<String>> tries = new ArrayList<>();
            for (int n = 1; n < 255; n++) {
                String host = base + n;
                tries.add(pool.submit(() -> answers(host, port, 1000) ? host : null));
            }
            for (Future<String> t : tries) if (t.get() != null) return t.get();
        } catch (InterruptedException | java.util.concurrent.ExecutionException e) {
            throw new IOException(e);
        } finally {
            pool.shutdownNow();
        }
        return null;
    }

    private Mqtt open(String host, String profile, String password) throws IOException, Refused, CertificateNeeded {
        String[] login = login(data.optString("device_id"), profile, tvClock(host));
        if (password != null) login[2] = password;
        Mqtt link = null;
        try {
            link = new Mqtt(host, port, login, tls());
        } catch (ConnectException | NoRouteToHostException | SocketTimeoutException e) {
            throw e;
        } catch (IOException e) {
            // An alert means the TV does use encryption; early models have none.
            if (!String.valueOf(e.getMessage()).toLowerCase(java.util.Locale.ROOT).contains("alert")) {
                try {
                    link = new Mqtt(host, port, login, null);
                } catch (IOException ignored) {
                    // Report the first problem.
                }
            }
            if (link == null) {
                if (hasCertificate()) throw new IOException("secure connection failed: " + e.getMessage(), e);
                throw new CertificateNeeded();
            }
        }
        clientId = login[0];
        String mine = "/remoteapp/mobile/" + clientId + "/";
        List<String> topics = new ArrayList<>();
        for (String n : new String[] {"authentication", "authenticationcode", "tokenissuance", "state",
            "gettvstate", "sourcelist", "vidaa_app_connect"}) topics.add(mine + "ui_service/data/" + n);
        topics.add(mine + "platform_service/data/tokenissuance");
        topics.add("/remoteapp/mobile/broadcast/ui_service/state");
        link.subscribe(topics);
        return link;
    }

    private void tell(String service, String name, String payload) throws IOException {
        String kind = name.equals("gettoken") ? "data" : "actions";
        mqtt.publish("/remoteapp/tv/" + service + "/" + clientId + "/" + kind + "/" + name, payload);
    }

    private boolean linked() {
        return mqtt != null && mqtt.alive;
    }

    synchronized void connect() {
        if (linked()) return;
        try {
            tryConnect();
        } catch (CertificateNeeded e) {
            set("certificate", "This TV only accepts remotes that have the VIDAA app's certificate.");
        } catch (Refused e) {
            set("error", "The TV refused the connection.");
        } catch (IOException e) {
            set("offline", "Can't reach the TV. Is it on? (" + e.getMessage() + ")");
        }
    }

    private void tryConnect() throws IOException, Refused, CertificateNeeded {
        String host = fixedHost;
        if (host == null) {
            host = data.optString("host");
            if (host.isEmpty() || !answers(host, port, 2000)) host = findTv();
        }
        if (host == null) {
            set("offline", "TV not found. Turn it on and check that your phone is on the same Wi-Fi.");
            return;
        }
        if (data.optBoolean("paired") && reconnect(host)) return;
        set("connecting", "Connecting…");
        for (String profile : PROFILES) {
            try {
                mqtt = open(host, profile, null);
            } catch (Refused e) {
                continue;
            }
            put("host", host);
            put("profile", profile);
            save();
            askForPin();
            return;
        }
        if (!hasCertificate()) throw new CertificateNeeded();
        throw new Refused();
    }

    /** Log in with what pairing gave us. False means we must pair again. */
    private boolean reconnect(String host) throws IOException, CertificateNeeded {
        String profile = data.optString("profile");
        // The TV also takes the longer-lived refresh token as a password.
        String[] passwords = profile.equals("static") ? new String[] {null}
            : new String[] {data.optString("access"), data.optString("refresh")};
        for (String password : passwords) {
            try {
                mqtt = open(host, profile, password);
            } catch (Refused e) {
                continue;
            }
            put("host", host);
            save();
            set("ready", "");
            renew();
            return true;
        }
        put("paired", false);
        save();
        return false;
    }

    // Pairing

    private void askForPin() throws IOException {
        boolean fixed = data.optString("profile").equals("static");
        if (fixed) tell("ui_service", "gettvstate", "");
        else tell("ui_service", "vidaa_app_connect",
            "{\"app_version\":2,\"connect_result\":0,\"device_type\":\"Mobile App\"}");
        String[] answer = mqtt.await(8, "ui_service/data/authentication", "data/tokenissuance",
            "ui_service/data/gettvstate", "ui_service/data/state");
        if (answer != null && answer[0].endsWith("authentication")) {
            set("pin", "Enter the 4-digit code shown on the TV");
        } else if (answer != null && (keepToken(answer) || fixed)) {
            paired();
        } else {
            mqtt.close();
            set("error", "The TV didn't show a code. Make sure it's on, then try again.");
        }
    }

    synchronized void enterPin(String pin) throws IOException {
        if (!state[0].equals("pin") || !linked()) {
            connect();
            return;
        }
        tell("ui_service", "authenticationcode", "{\"authNum\": " + Integer.parseInt(pin) + "}");
        String[] answer = mqtt.await(6, "ui_service/data/authenticationcode");
        boolean accepted = false;
        try {
            accepted = answer != null && new JSONObject(answer[1]).optInt("result") == 1;
        } catch (JSONException e) {
            // Not accepted.
        }
        if (!accepted) {
            mqtt.close();
            set("error", "That code didn't work. Try again for a new one.");
            return;
        }
        if (data.optString("profile").equals("static")) {
            paired();
            return;
        }
        tell("platform_service", "gettoken", "{\"refreshtoken\": \"\"}");
        if (!keepToken(mqtt.await(10, "data/tokenissuance"))) {
            mqtt.close();
            set("error", "The TV accepted the code but didn't finish pairing. Try again.");
            return;
        }
        paired();
        // The paired login replaces the first one.
        mqtt.close();
        connect();
    }

    private void paired() throws IOException {
        put("paired", true);
        save();
        set("ready", "");
    }

    private boolean keepToken(String[] answer) throws IOException {
        if (answer == null) return false;
        try {
            JSONObject token = new JSONObject(answer[1]);
            put("access", token.getString("accesstoken"));
            if (!token.optString("refreshtoken").isEmpty()) put("refresh", token.getString("refreshtoken"));
        } catch (JSONException e) {
            return false;
        }
        put("renewed", System.currentTimeMillis());
        save();
        return true;
    }

    /** Logins last about two days, so get a new one daily. */
    private void renew() throws IOException {
        if (data.optString("profile").equals("static")
            || System.currentTimeMillis() - data.optLong("renewed") < DAY) return;
        tell("platform_service", "gettoken", object("refreshtoken", data.optString("refresh")).toString());
        keepToken(mqtt.await(6, "data/tokenissuance"));
    }

    /** Called every few seconds while the app is open. */
    synchronized void watch() {
        try {
            if (linked()) {
                if (state[0].equals("ready")) renew();
            } else if (data.optBoolean("paired") || state[0].equals("connecting") || state[0].equals("offline")) {
                connect();
            } else if (state[0].equals("pin")) {
                set("error", "The code timed out. Try again for a new one.");
            }
        } catch (IOException e) {
            // Tried again next time.
        }
    }

    // Using the remote

    /** Answers the page's requests; the names match remote.py's web addresses. */
    synchronized JSONObject handle(String action, JSONObject body) throws IOException {
        String name = body.optString("name");
        switch (action) {
            case "key":
                if (!KEYS.containsKey(name)) throw new IOException("Unknown button");
                ready();
                tell("remote_service", "sendkey", KEYS.get(name));
                break;
            case "app":
                ready();
                tell("ui_service", "launchapp", object("name", name.equals("netflix") ? "Netflix" : "YouTube",
                    "urlType", 37, "storeType", 0, "url", name).toString());
                break;
            case "sources":
                return object("sources", sources());
            case "source":
                ready();
                tell("ui_service", "changesource", object("sourceid", body.optString("id")).toString());
                break;
            case "pin":
                if (!body.optString("pin").matches("[0-9]{4}")) throw new IOException("The code is 4 digits.");
                enterPin(body.optString("pin"));
                break;
            case "retry":
                connect();
                break;
            default:
                throw new IOException("Unknown action");
        }
        return status();
    }

    private void ready() throws IOException {
        connect();
        if (!state[0].equals("ready")) throw new IOException(state[1]);
    }

    private JSONArray sources() throws IOException {
        ready();
        tell("ui_service", "sourcelist", "");
        String[] answer = mqtt.await(6, "ui_service/data/sourcelist");
        try {
            if (answer == null) throw new JSONException("no answer");
            String text = answer[1].trim();
            JSONArray rows = text.startsWith("[") ? new JSONArray(text) : new JSONObject(text).getJSONArray("sourcelist");
            JSONArray list = new JSONArray();
            for (int i = 0; i < rows.length(); i++) {
                JSONObject r = rows.getJSONObject(i);
                String id = r.getString("sourceid");
                String label = r.optString("displayname");
                if (label.isEmpty()) label = r.optString("sourcename");
                list.put(object("id", id, "name", label.isEmpty() ? id : label));
            }
            return list;
        } catch (JSONException e) {
            throw new IOException("The TV didn't list its inputs.");
        }
    }
}
