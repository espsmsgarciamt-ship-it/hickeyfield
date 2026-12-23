package io.github.sarisaripos;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.ClipData;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;

/** Shows the web app from inside the APK, with the camera, printing and file saving it needs. */
public class MainActivity extends Activity {
    // The files are served under a made-up https address: the camera only works on https.
    private static final String HOST = "appassets.androidplatform.net";
    private static final int CAMERA = 1, PICK_FILE = 2, SAVE_FILE = 3;

    private WebView web;
    private PermissionRequest cameraRequest;
    private ValueCallback<Uri[]> filePicked;
    private byte[] pendingSave;
    private TextToSpeech voice;
    private boolean voiceReady;
    private BluetoothSync bluetooth;
    private boolean safeMode; // the last start failed: leave out voice and Bluetooth

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        CrashReport.install(this);
        int failures = CrashReport.begin(this);
        if (failures >= 2) {
            // It fails even without the extras. Show why, and do nothing that could close the app.
            CrashReport.showScreen(this);
            return;
        }
        safeMode = failures == 1;
        web = new WebView(this);
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");

        if (!safeMode) {
            voice = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
                @Override
                public void onInit(int status) {
                    voiceReady = status == TextToSpeech.SUCCESS;
                    if (voiceReady) voice.setLanguage(Locale.US);
                }
            });

            bluetooth = new BluetoothSync(this, new BluetoothSync.Page() {
                @Override
                public void send(final String message) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            web.evaluateJavascript("window.onBluetooth && window.onBluetooth(" + message + ")", null);
                        }
                    });
                }
            });
        }

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Without this Android closes the whole app.
                CrashReport.note(MainActivity.this, "Android System WebView stopped. crashed=" + detail.didCrash());
                CrashReport.showScreen(MainActivity.this);
                web = null;
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                return HOST.equals(url.getHost()) ? asset(url.getPath()) : null;
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                // Never leave the app's own pages, so no other site can reach the bridge.
                return !HOST.equals(Uri.parse(url).getHost());
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (!HOST.equals(request.getOrigin().getHost())) {
                    request.deny();
                } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    grantCamera(request);
                } else {
                    cameraRequest = request;
                    requestPermissions(new String[] {Manifest.permission.CAMERA}, CAMERA);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePicked != null) filePicked.onReceiveValue(null);
                filePicked = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*");
                try {
                    startActivityForResult(pick, PICK_FILE);
                } catch (Exception e) {
                    filePicked = null;
                    return false;
                }
                return true;
            }
        });

        web.loadUrl("https://" + HOST + "/index.html");
        CrashReport.showLast(this);
        if (safeMode) {
            Toast.makeText(this, "Safe mode: voice and Bluetooth are off.", Toast.LENGTH_LONG).show();
        }
        web.postDelayed(new Runnable() {
            @Override
            public void run() {
                CrashReport.started(MainActivity.this);
            }
        }, 8000);
    }

    private void grantCamera(PermissionRequest request) {
        request.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
    }

    private WebResourceResponse asset(String path) {
        String name = path.startsWith("/") ? path.substring(1) : path;
        String type = name.endsWith(".js") ? "text/javascript"
                : name.endsWith(".css") ? "text/css"
                : name.endsWith(".html") ? "text/html"
                : name.endsWith(".gz") ? "application/gzip" : "text/plain";
        try {
            return new WebResourceResponse(type, "utf-8", getAssets().open(name));
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null,
                    new ByteArrayInputStream(new byte[0]));
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code == BluetoothSync.PERMISSION && bluetooth != null) {
            bluetooth.permissionResult(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
            return;
        }
        if (code != CAMERA || cameraRequest == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) grantCamera(cameraRequest);
        else cameraRequest.deny();
        cameraRequest = null;
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == BluetoothSync.ENABLE && bluetooth != null) {
            bluetooth.permissionResult(result == RESULT_OK);
            return;
        }
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (code == PICK_FILE && filePicked != null) {
            filePicked.onReceiveValue(uri == null ? null : new Uri[] {uri});
            filePicked = null;
        } else if (code == SAVE_FILE) {
            if (uri != null && pendingSave != null) {
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    out.write(pendingSave);
                    Toast.makeText(this, "Saved", Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(this, "Could not save the file", Toast.LENGTH_LONG).show();
                }
            }
            pendingSave = null;
        }
    }

    @Override
    protected void onStop() {
        // A crash never gets here, so leaving the app normally is not counted as a failure.
        CrashReport.started(this);
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        if (voice != null) voice.shutdown();
        if (bluetooth != null) bluetooth.stop();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("window.androidBack ? window.androidBack() : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) finish();
            }
        });
    }

    private class Bridge {
        @JavascriptInterface
        public void print(String title) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                PrintManager printer = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                printer.print(title, web.createPrintDocumentAdapter(title), new PrintAttributes.Builder().build());
                }
            });
        }

        @JavascriptInterface
        public boolean safeMode() {
            return safeMode;
        }

        @JavascriptInterface
        public void bluetoothStart() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bluetooth != null) bluetooth.start();
                }
            });
        }

        @JavascriptInterface
        public void bluetoothStop() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bluetooth != null) bluetooth.stop();
                }
            });
        }

        @JavascriptInterface
        public void bluetoothDevices() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bluetooth != null) bluetooth.devices();
                }
            });
        }

        @JavascriptInterface
        public void bluetoothSync(String address, String request) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bluetooth != null) bluetooth.sync(address, request);
                }
            });
        }

        @JavascriptInterface
        public void bluetoothReply(int requestId, String reply) {
            if (bluetooth != null) bluetooth.reply(requestId, reply);
        }

        @JavascriptInterface
        public void speak(String sentence, String lang) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                if (voiceReady) {
                    if (!"fil".equals(lang)) {
                        voice.setLanguage(Locale.US);
                    } else if (voice.setLanguage(new Locale("fil", "PH")) < TextToSpeech.LANG_AVAILABLE
                            && voice.setLanguage(new Locale("tl", "PH")) < TextToSpeech.LANG_AVAILABLE) {
                        // Still speak, with whatever voice there is, and say how to get a better one.
                        voice.setLanguage(Locale.US);
                        Toast.makeText(MainActivity.this, "No Filipino voice on this phone. Download it in Text-to-speech settings.",
                                Toast.LENGTH_LONG).show();
                    }
                    if (voice.speak(sentence, TextToSpeech.QUEUE_FLUSH, null, "total") == TextToSpeech.SUCCESS) return;
                }
                Toast.makeText(MainActivity.this, "No voice on this phone. Check Text-to-speech in Settings.",
                        Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void setColor(String hex) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    getWindow().setStatusBarColor(Color.parseColor(hex));
                }
            });
        }

        @JavascriptInterface
        public void shareFile(String name, String base64) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                try {
                    File file = ShareProvider.file(MainActivity.this, name);
                    try (OutputStream out = new FileOutputStream(file)) {
                        out.write(Base64.decode(base64, Base64.DEFAULT));
                    }
                    Uri uri = ShareProvider.uri(file);
                    Intent send = new Intent(Intent.ACTION_SEND)
                            .setType("text/plain")
                            .putExtra(Intent.EXTRA_STREAM, uri)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    send.setClipData(ClipData.newRawUri(file.getName(), uri));
                    startActivity(Intent.createChooser(send, "Send " + file.getName()));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Could not share the file", Toast.LENGTH_LONG).show();
                }
                }
            });
        }

        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                pendingSave = Base64.decode(base64, Base64.DEFAULT);
                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(mime)
                        .putExtra(Intent.EXTRA_TITLE, name);
                startActivityForResult(save, SAVE_FILE);
                }
            });
        }
    }
}
