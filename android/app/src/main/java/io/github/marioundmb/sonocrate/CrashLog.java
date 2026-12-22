package io.github.marioundmb.sonocrate;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.util.Log;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** Merkt sich, warum die App zuletzt abgestürzt ist. Bleibt auf dem Gerät, bis jemand es selbst weitergibt. */
final class CrashLog {

    private static final int MAX = 6000;

    private CrashLog() {}

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("absturz", Context.MODE_PRIVATE);
    }

    /** Fehler im Java-Teil. Danach läuft alles wie sonst, Android beendet die App also trotzdem. */
    static void watch(Context context) {
        Context app = context.getApplicationContext();
        Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        if (before instanceof Handler) return;
        Thread.setDefaultUncaughtExceptionHandler(new Handler(app, before));
    }

    private static final class Handler implements Thread.UncaughtExceptionHandler {

        private final Context app;
        private final Thread.UncaughtExceptionHandler before;

        Handler(Context app, Thread.UncaughtExceptionHandler before) {
            this.app = app;
            this.before = before;
        }

        @Override
        public void uncaughtException(Thread thread, Throwable error) {
            try {
                write(app, "Fehler in der App", Log.getStackTraceString(error));
            } catch (Throwable ignored) {
                // Beim Abstürzen nicht noch einmal abstürzen.
            }
            if (before != null) before.uncaughtException(thread, error);
        }
    }

    /** Sofort auf die Platte, denn gleich ist der Prozess weg. */
    static void write(Context context, String reason, String details) {
        store(context).edit().putString("grund", reason).putString("details", clean(details)).putLong("zeit", System.currentTimeMillis()).commit();
    }

    /** Adressen können eine Anmeldung enthalten. Die hat hier nichts verloren. */
    private static String clean(String text) {
        String safe = text == null ? "" : text.replaceAll("(?i)(auth=|bearer\\s+)[^\\s&\"']+", "$1…");
        return safe.length() > MAX ? safe.substring(0, MAX) : safe;
    }

    /** Der letzte Absturz oder `null`. Fragt auch Android, das kennt selbst Abstürze aus der vorigen Version der App. */
    static JSObject last(Context context) {
        SharedPreferences store = store(context);
        long time = store.getLong("zeit", 0);
        String reason = store.getString("grund", "");
        String details = store.getString("details", "");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            List<ApplicationExitInfo> exits = context.getSystemService(ActivityManager.class).getHistoricalProcessExitReasons(null, 0, 10);
            for (ApplicationExitInfo exit : exits) {
                String name = name(exit);
                if (name == null) continue;
                // Unser eigener Eintrag zum selben Absturz ist genauer.
                if (exit.getTimestamp() <= time + 10_000) break;
                time = exit.getTimestamp();
                reason = name;
                details = clean(exit.getDescription() + "\nStatus " + exit.getStatus() + ", Speicher " + exit.getPss() / 1024 + " MB\n" + trace(exit));
                break;
            }
        }
        if (time == 0) return null;
        JSObject result = new JSObject();
        result.put("time", time);
        result.put("reason", reason);
        result.put("details", details);
        result.put("device", Build.MANUFACTURER + " " + Build.MODEL + ", Android " + Build.VERSION.RELEASE);
        PackageInfo web = WebView.getCurrentWebViewPackage();
        result.put("webview", web == null ? "" : web.versionName);
        return result;
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.R)
    private static String name(ApplicationExitInfo exit) {
        switch (exit.getReason()) {
            case ApplicationExitInfo.REASON_CRASH:
                return "Fehler in der App";
            case ApplicationExitInfo.REASON_CRASH_NATIVE:
                return "Absturz in Android oder der Web-Ansicht";
            case ApplicationExitInfo.REASON_ANR:
                return "App hat nicht mehr reagiert";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE:
                return "Von Android beendet: zu viel Verbrauch";
            case ApplicationExitInfo.REASON_LOW_MEMORY:
            case ApplicationExitInfo.REASON_SIGNALED:
                // Im Hintergrund räumt Android ständig auf. Das merkt niemand und ist kein Absturz.
                return exit.getImportance() <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE ? "Von Android beendet: zu wenig Speicher" : null;
            default:
                return null;
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.R)
    private static String trace(ApplicationExitInfo exit) {
        // Nur bei „reagiert nicht“ ist das lesbarer Text.
        if (exit.getReason() != ApplicationExitInfo.REASON_ANR) return "";
        StringBuilder text = new StringBuilder();
        try (InputStream in = exit.getTraceInputStream()) {
            if (in == null) return "";
            BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
            boolean main = false;
            for (String line = reader.readLine(); line != null && text.length() < MAX; line = reader.readLine()) {
                if (line.startsWith("\"main\"")) main = true;
                else if (main && line.isEmpty()) break;
                if (main) text.append(line).append('\n');
            }
        } catch (Exception e) {
            // Dann eben ohne.
        }
        return text.toString();
    }
}
