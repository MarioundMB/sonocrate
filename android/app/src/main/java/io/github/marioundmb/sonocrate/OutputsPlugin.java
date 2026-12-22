package io.github.marioundmb.sonocrate;

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.MediaRouter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.mediarouter.app.SystemOutputSwitcherDialogController;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Zeigt, worüber das Handy gerade klingt: eingebauter Lautsprecher, Kabel oder Bluetooth. */
@CapacitorPlugin(name = "Outputs")
public class OutputsPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager audio;
    private MediaRouter router;

    private final AudioDeviceCallback devices = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
            tell();
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            tell();
        }
    };
    private final MediaRouter.SimpleCallback routes = new MediaRouter.SimpleCallback() {
        @Override
        public void onRouteSelected(MediaRouter router, int type, MediaRouter.RouteInfo info) {
            tell();
        }

        @Override
        public void onRouteChanged(MediaRouter router, MediaRouter.RouteInfo info) {
            tell();
        }
    };
    /** Beim Umschalten kommen mehrere Meldungen kurz nacheinander. Es zählt die letzte. */
    private final Runnable send = () -> notifyListeners("change", state());

    @Override
    public void load() {
        audio = getContext().getSystemService(AudioManager.class);
        router = getContext().getSystemService(MediaRouter.class);
        audio.registerAudioDeviceCallback(devices, main);
        main.post(() -> router.addCallback(MediaRouter.ROUTE_TYPE_LIVE_AUDIO, routes));
    }

    @Override
    protected void handleOnDestroy() {
        audio.unregisterAudioDeviceCallback(devices);
        router.removeCallback(routes);
        main.removeCallbacks(send);
    }

    private void tell() {
        main.removeCallbacks(send);
        main.postDelayed(send, 400);
    }

    @PluginMethod
    public void list(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void open(PluginCall call) {
        main.post(() -> {
            Context context = getActivity() != null ? getActivity() : getContext();
            boolean shown = false;
            try {
                shown = SystemOutputSwitcherDialogController.showDialog(context);
            } catch (RuntimeException e) {
                // Manche Hersteller haben diese Auswahl entfernt.
            }
            if (!shown) context.startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        });
    }

    private static String type(AudioDeviceInfo device) {
        switch (device.getType()) {
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_BLE_SPEAKER:
            case AudioDeviceInfo.TYPE_BLE_BROADCAST:
            case AudioDeviceInfo.TYPE_HEARING_AID:
                return "bluetooth";
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_USB_HEADSET:
            case AudioDeviceInfo.TYPE_USB_DEVICE:
            case AudioDeviceInfo.TYPE_LINE_ANALOG:
            case AudioDeviceInfo.TYPE_HDMI:
                return "kabel";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
                return "geraet";
            default:
                return null;
        }
    }

    private String name(AudioDeviceInfo device, String type) {
        if (type.equals("geraet")) return Words.of("Lautsprecher am Handy", "Phone speaker");
        CharSequence product = device.getProductName();
        // Ohne eigenen Namen steht hier der des Handys.
        boolean own = product != null && product.length() > 0 && !product.toString().equals(Build.MODEL);
        return own ? product.toString() : type.equals("kabel") ? Words.of("Kabel", "Cable") : "Bluetooth";
    }

    /** Seit Android 13 verrät das System, wohin Musik geht. Davor gilt die übliche Reihenfolge. */
    private String active() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            AudioAttributes music = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
            List<AudioDeviceInfo> used = audio.getAudioDevicesForAttributes(music);
            for (AudioDeviceInfo device : used) if (type(device) != null) return type(device);
        }
        String best = "geraet";
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            String type = type(device);
            if ("bluetooth".equals(type)) return type;
            if ("kabel".equals(type)) best = type;
        }
        return best;
    }

    private JSObject state() {
        Map<String, String> found = new LinkedHashMap<>();
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            String type = type(device);
            if (type != null) found.putIfAbsent(name(device, type), type);
        }
        String active = active();
        JSArray items = new JSArray();
        boolean taken = false;
        for (Map.Entry<String, String> entry : found.entrySet()) {
            boolean on = !taken && entry.getValue().equals(active);
            taken |= on;
            JSObject item = new JSObject();
            item.put("name", entry.getKey());
            item.put("type", entry.getValue());
            item.put("active", on);
            items.put(item);
        }
        JSObject result = new JSObject();
        String device = Settings.Global.getString(getContext().getContentResolver(), Settings.Global.DEVICE_NAME);
        result.put("device", device == null || device.isEmpty() ? Build.MODEL : device);
        result.put("items", items);
        return result;
    }
}
