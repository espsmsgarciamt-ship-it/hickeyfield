package io.github.sarisaripos;

import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.view.WindowManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Timer;
import java.util.TimerTask;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Carries one question and one answer between two paired phones. The manager's phone listens,
 * a clerk's phone connects. What the messages mean is decided in the web app (sync.js).
 */
class BluetoothSync {
    static final int PERMISSION = 10, ENABLE = 11;

    interface Page {
        void send(String json);
    }

    private static final UUID SERVICE = UUID.fromString("6f1b7a52-3c1e-4d8a-9b57-2f0a7c4e9d31");
    private static final int LARGEST = 4 * 1024 * 1024;

    private final Activity activity;
    private final Page page;
    private final Map<Integer, SynchronousQueue<String>> waiting = new ConcurrentHashMap<>();
    private final AtomicInteger ids = new AtomicInteger();
    private final List<Runnable> pending = new ArrayList<>();
    private volatile BluetoothServerSocket server;

    BluetoothSync(Activity activity, Page page) {
        this.activity = activity;
        this.page = page;
    }

    /** Runs the action once Bluetooth is allowed and switched on, asking for both if needed. */
    private void ready(Runnable action) {
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) {
            failed("This phone has no Bluetooth.");
            return;
        }
        if (Build.VERSION.SDK_INT >= 31
                && activity.checkSelfPermission("android.permission.BLUETOOTH_CONNECT") != PackageManager.PERMISSION_GRANTED) {
            pending.add(action);
            if (pending.size() == 1) {
                activity.requestPermissions(new String[] {"android.permission.BLUETOOTH_CONNECT"}, PERMISSION);
            }
            return;
        }
        if (!adapter.isEnabled()) {
            pending.add(action);
            if (pending.size() == 1) {
                activity.startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), ENABLE);
            }
            return;
        }
        action.run();
    }

    /** The person answered the permission or "turn Bluetooth on" question. */
    void permissionResult(boolean yes) {
        List<Runnable> actions = new ArrayList<>(pending);
        pending.clear();
        if (!yes) {
            failed("Bluetooth is not allowed or is off.");
            return;
        }
        for (Runnable action : actions) ready(action);
    }

    void start() {
        ready(new Runnable() {
            @Override
            public void run() {
            if (server != null) {
                state(true, null);
                return;
            }
            try {
                // The "secure" kind: only phones that have been paired can connect.
                server = BluetoothAdapter.getDefaultAdapter().listenUsingRfcommWithServiceRecord("SariSariPOS", SERVICE);
            } catch (IOException | SecurityException e) {
                state(false, "Could not start Bluetooth receiving.");
                return;
            }
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            BluetoothServerSocket listening = server;
            new Thread(new Runnable() {
                @Override
                public void run() {
                while (server == listening) {
                    try {
                        BluetoothSocket socket = listening.accept();
                        new Thread(new Runnable() {
                            @Override
                            public void run() {
                                answer(socket);
                            }
                        }).start();
                    } catch (IOException e) {
                        break;
                    }
                }
                if (server == listening) {
                    server = null;
                    state(false, "Bluetooth receiving stopped. Turn it on again.");
                }
                }
            }).start();
            state(true, null);
            }
        });
    }

    void stop() {
        BluetoothServerSocket old = server;
        server = null;
        pending.clear();
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (old != null) close(old);
        state(false, null);
    }

    void devices() {
        ready(new Runnable() {
            @Override
            public void run() {
            try {
                JSONArray list = new JSONArray();
                for (BluetoothDevice device : BluetoothAdapter.getDefaultAdapter().getBondedDevices()) {
                    list.put(new JSONObject().put("name", String.valueOf(device.getName())).put("address", device.getAddress()));
                }
                page.send(new JSONObject().put("type", "devices").put("list", list).toString());
            } catch (JSONException | SecurityException e) {
                failed("Could not read the paired phones.");
            }
            }
        });
    }

    /** Clerk: connect, send the request, wait for the answer. */
    void sync(String address, String request) {
        ready(new Runnable() {
            @Override
            public void run() {
                new Thread(new Runnable() {
                    @Override
                    public void run() {
            BluetoothSocket socket = null;
            Timer limit = new Timer();
            try {
                BluetoothDevice device = BluetoothAdapter.getDefaultAdapter().getRemoteDevice(address);
                socket = device.createRfcommSocketToServiceRecord(SERVICE);
                closeAfter(limit, socket);
                socket.connect();
                write(socket, request);
                result(true, read(socket), null);
            } catch (IOException | SecurityException | IllegalArgumentException e) {
                result(false, null, "Cannot reach the manager's phone. Is it near, with receiving on?");
            } finally {
                limit.cancel();
                if (socket != null) close(socket);
            }
                    }
                }).start();
            }
        });
    }

    /** Manager: one clerk has connected. Hand the request to the web app and send back its answer. */
    private void answer(BluetoothSocket socket) {
        int id = ids.incrementAndGet();
        Timer limit = new Timer();
        try {
            closeAfter(limit, socket);
            String request = read(socket);
            SynchronousQueue<String> queue = new SynchronousQueue<>();
            waiting.put(id, queue);
            page.send(new JSONObject()
                    .put("type", "request")
                    .put("requestId", id)
                    .put("address", socket.getRemoteDevice().getAddress())
                    .put("data", request)
                    .toString());
            String reply = queue.poll(10, TimeUnit.SECONDS);
            if (reply != null) {
                write(socket, reply);
                // Wait for the clerk to hang up, so the answer is not cut off.
                socket.getInputStream().read();
            }
        } catch (IOException | JSONException | InterruptedException | SecurityException e) {
            // The clerk's phone tries again shortly.
        } finally {
            waiting.remove(id);
            limit.cancel();
            close(socket);
        }
    }

    void reply(int id, String reply) {
        SynchronousQueue<String> queue = waiting.get(id);
        if (queue == null) return;
        new Thread(new Runnable() {
            @Override
            public void run() {
            try {
                queue.offer(reply, 5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            }
        }).start();
    }

    private static void write(BluetoothSocket socket, String text) throws IOException {
        byte[] bytes = text.getBytes("UTF-8");
        DataOutputStream out = new DataOutputStream(socket.getOutputStream());
        out.writeInt(bytes.length);
        out.write(bytes);
        out.flush();
    }

    private static String read(BluetoothSocket socket) throws IOException {
        DataInputStream in = new DataInputStream(socket.getInputStream());
        int length = in.readInt();
        if (length < 0 || length > LARGEST) throw new IOException("Message too large");
        byte[] bytes = new byte[length];
        in.readFully(bytes);
        return new String(bytes, "UTF-8");
    }

    /** Bluetooth sockets have no timeout of their own. */
    private static void closeAfter(Timer timer, BluetoothSocket socket) {
        timer.schedule(new TimerTask() {
            @Override
            public void run() {
                close(socket);
            }
        }, 20000);
    }

    private static void close(java.io.Closeable thing) {
        try {
            thing.close();
        } catch (IOException ignored) {
            // Already closed.
        }
    }

    private void state(boolean on, String error) {
        try {
            page.send(new JSONObject().put("type", "state").put("on", on).put("error", error).toString());
        } catch (JSONException ignored) {
            // Cannot happen with these values.
        }
    }

    private void result(boolean ok, String data, String error) {
        try {
            page.send(new JSONObject().put("type", "reply").put("ok", ok).put("data", data).put("error", error).toString());
        } catch (JSONException ignored) {
            // Cannot happen with these values.
        }
    }

    /** Something stopped both listening and connecting: tell whichever screen is waiting. */
    private void failed(String why) {
        state(server != null, why);
        result(false, null, null);
    }
}
