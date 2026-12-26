package ph.devantremote;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Bundle;
import android.text.InputType;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.EditText;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    // One worker keeps button presses in order. It outlives the screen, as the connection does.
    private static final ScheduledExecutorService WORK = Executors.newSingleThreadScheduledExecutor();
    private static TvLink tv;
    private volatile boolean visible;
    private WebView page;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        try {
            if (tv == null) tv = new TvLink(getFilesDir(), null, TvLink.TV_PORT);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        page = new WebView(this);
        page.setBackgroundColor(getColor(R.color.back));
        page.getSettings().setJavaScriptEnabled(true); // only ever shows the page inside the app
        page.addJavascriptInterface(this, "Phone");
        page.loadUrl("file:///android_asset/page.html");
        setContentView(page);
    }

    @Override protected void onResume() {
        super.onResume();
        visible = true;
        WORK.execute(this::watch);
    }

    @Override protected void onPause() {
        visible = false;
        super.onPause();
    }

    @Override protected void onDestroy() {
        page.destroy();
        super.onDestroy();
    }

    private void watch() {
        if (!visible) return;
        tv.watch();
        WORK.schedule(this::watch, 5, TimeUnit.SECONDS);
    }

    @JavascriptInterface public void call(int id, String action, String body) {
        if (action.equals("status")) {
            reply(id, true, tv.status());
            return;
        }
        WORK.execute(() -> {
            try {
                reply(id, true, tv.handle(action, new JSONObject(body)));
            } catch (IOException | JSONException e) {
                reply(id, false, TvLink.object("message", String.valueOf(e.getMessage())));
            }
        });
    }

    private void reply(int id, boolean ok, JSONObject answer) {
        runOnUiThread(() -> {
            if (!isDestroyed()) page.evaluateJavascript("reply(" + id + "," + ok + "," + answer + ")", null);
        });
    }

    @JavascriptInterface public void pickCertificate() {
        runOnUiThread(() -> {
            try {
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 1);
            } catch (ActivityNotFoundException e) {
                tell("This phone has no file picker.");
            }
        });
    }

    @Override protected void onActivityResult(int request, int result, Intent picked) {
        if (result != RESULT_OK || picked == null || picked.getData() == null) return;
        ByteArrayOutputStream file = new ByteArrayOutputStream();
        try (InputStream in = getContentResolver().openInputStream(picked.getData())) {
            byte[] part = new byte[8192];
            for (int n; (n = in.read(part)) > 0 && file.size() < 1_000_000; ) file.write(part, 0, n);
        } catch (IOException | RuntimeException e) {
            tell("That file couldn't be opened.");
            return;
        }
        EditText password = new EditText(this);
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        new AlertDialog.Builder(this).setTitle("Password for the .p12 file").setView(password)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Use file", (d, w) -> WORK.execute(() -> {
                try {
                    tv.useCertificate(file.toByteArray(), password.getText().toString());
                } catch (IOException e) {
                    runOnUiThread(() -> tell(e.getMessage()));
                }
            })).show();
    }

    private void tell(String message) {
        if (!isDestroyed()) new AlertDialog.Builder(this).setMessage(message).setPositiveButton("OK", null).show();
    }
}
