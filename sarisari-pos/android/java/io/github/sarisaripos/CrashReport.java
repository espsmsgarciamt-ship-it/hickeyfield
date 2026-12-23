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
                String report = "Android " + Build.VERSION.RELEASE + ", " + Build.MANUFACTURER + " " + Build.MODEL
                        + "\n" + Log.getStackTraceString(error);
                store(app).edit().putString(KEY, report.substring(0, Math.min(report.length(), 3000))).commit();
                if (before != null) before.uncaughtException(thread, error);
            }
        });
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
