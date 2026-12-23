package io.github.sarisaripos;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import android.widget.TextView;

/** If the app closes by itself, keeps the reason and shows it next time, so it can be reported. */
class CrashReport {
    private static final String KEY = "last";
    private static boolean installed;

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("crash", Context.MODE_PRIVATE);
    }

    static void install(Context context) {
        if (installed) return;
        installed = true;
        final Context app = context.getApplicationContext();
        final Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable error) {
                String report = device() + "\n" + Log.getStackTraceString(error);
                store(app).edit().putString(KEY, report.substring(0, Math.min(report.length(), 3000))).commit();
                if (before != null) before.uncaughtException(thread, error);
            }
        });
    }

    /** Counts this start as failed until started() says otherwise. Returns earlier failures in a row. */
    static int begin(Context context) {
        SharedPreferences store = store(context);
        int version = 0;
        try {
            version = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode;
        } catch (android.content.pm.PackageManager.NameNotFoundException ignored) {
            // Our own package is always there.
        }
        // An update gets a fresh chance.
        int failures = store.getInt("version", 0) == version ? store.getInt("failures", 0) : 0;
        if (store.getInt("version", 0) == version && store.getBoolean("running", false)) failures++;
        store.edit().putInt("version", version).putInt("failures", failures).putBoolean("running", true).commit();
        return failures;
    }

    static void started(Context context) {
        store(context).edit().putBoolean("running", false).apply();
    }

    static void note(Context context, String what) {
        store(context).edit().putString(KEY, device() + "\n" + what).commit();
    }

    private static String device() {
        return "Android " + Build.VERSION.RELEASE + ", " + Build.MANUFACTURER + " " + Build.MODEL;
    }

    /** A plain screen with the reason, for when the app itself cannot be shown. */
    static void showScreen(final Activity activity) {
        String report = store(activity).getString(KEY, device() + "\nNo details were recorded.");
        TextView text = new TextView(activity);
        text.setText("The app cannot start. Take a screenshot of this.\n"
                + "Your products and sales are still saved. Do not uninstall.\n\n" + report);
        text.setTextIsSelectable(true);
        text.setPadding(40, 80, 40, 40);
        android.widget.Button again = new android.widget.Button(activity);
        again.setText("Try again");
        again.setOnClickListener(new android.view.View.OnClickListener() {
            @Override
            public void onClick(android.view.View view) {
                store(activity).edit().putInt("failures", 0).putBoolean("running", false).commit();
                activity.recreate();
            }
        });
        android.widget.LinearLayout column = new android.widget.LinearLayout(activity);
        column.setOrientation(android.widget.LinearLayout.VERTICAL);
        column.addView(text);
        column.addView(again);
        android.widget.ScrollView scroll = new android.widget.ScrollView(activity);
        scroll.addView(column);
        activity.setContentView(scroll);
    }

    static void showLast(Activity activity) {
        String report = store(activity).getString(KEY, null);
        if (report == null) return;
        store(activity).edit().remove(KEY).apply();
        TextView text = new TextView(activity);
        text.setText(report);
        text.setTextIsSelectable(true);
        text.setPadding(40, 20, 40, 20);
        android.widget.ScrollView scroll = new android.widget.ScrollView(activity);
        scroll.addView(text);
        new AlertDialog.Builder(activity)
                .setTitle("The app closed. Take a screenshot of this.")
                .setView(scroll)
                .setPositiveButton("OK", null)
                .show();
    }
}
