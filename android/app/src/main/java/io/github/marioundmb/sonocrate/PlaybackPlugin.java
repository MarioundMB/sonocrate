package io.github.marioundmb.sonocrate;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Brücke zwischen der Oberfläche und dem Dienst, der die Wiedergabe im Hintergrund am Leben hält. */
@CapacitorPlugin(name = "Playback")
public class PlaybackPlugin extends Plugin {

    /** Was gerade läuft. Der Dienst liest es, sobald er angestoßen wird. */
    static volatile Now now;
    private static volatile PlaybackPlugin instance;

    static class Now {

        String title;
        String artist;
        String album;
        String artwork;
        boolean playing;
        long position;
        long duration;
    }

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        // Ohne die Oberfläche gibt es keinen Ton mehr, also auch keinen Dienst.
        if (instance == this) instance = null;
        now = null;
        PlaybackService.finish();
    }

    @PluginMethod
    public void update(PluginCall call) {
        Now next = new Now();
        next.title = call.getString("title", "");
        next.artist = call.getString("artist", "");
        next.album = call.getString("album", "");
        next.artwork = call.getString("artwork", "");
        next.playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        next.position = Math.round(call.getDouble("position", 0.0) * 1000);
        next.duration = Math.round(call.getDouble("duration", 0.0) * 1000);
        now = next;
        Context context = getContext();
        try {
            if (!PlaybackService.refresh()) ContextCompat.startForegroundService(context, new Intent(context, PlaybackService.class));
            call.resolve();
        } catch (IllegalStateException e) {
            // Android verbietet den Start aus dem Hintergrund. Die Musik läuft trotzdem weiter.
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        now = null;
        PlaybackService.finish();
        call.resolve();
    }

    /** Warum die App zuletzt abgestürzt ist */
    @PluginMethod
    public void crash(PluginCall call) {
        JSObject last = CrashLog.last(getContext());
        call.resolve(last == null ? new JSObject() : last);
    }

    @PluginMethod
    public void remember(PluginCall call) {
        String key = call.getString("key");
        if (key != null) store().edit().putString(key, call.getString("value", "")).apply();
        call.resolve();
    }

    @PluginMethod
    public void recall(PluginCall call) {
        String key = call.getString("key");
        String value = key == null ? null : store().getString(key, null);
        JSObject result = new JSObject();
        if (value != null) result.put("value", value);
        call.resolve(result);
    }

    private SharedPreferences store() {
        return getContext().getSharedPreferences("sonocrate", Context.MODE_PRIVATE);
    }

    /** Tasten vom Sperrbildschirm, vom Kopfhörer oder aus dem Auto. */
    static void send(String action, long positionMs) {
        new Handler(Looper.getMainLooper()).post(() -> {
            PlaybackPlugin plugin = instance;
            if (plugin == null) return;
            JSObject data = new JSObject();
            data.put("action", action);
            if (positionMs >= 0) data.put("position", positionMs / 1000.0);
            plugin.notifyListeners("action", data);
        });
    }
}
