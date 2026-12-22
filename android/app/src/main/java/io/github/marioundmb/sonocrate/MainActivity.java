package io.github.marioundmb.sonocrate;

import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    /** Übersteht das Neuaufbauen der Ansicht, denn der Prozess lebt ja weiter. */
    private static long lastRescue;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        CrashLog.watch(this);
        registerPlugin(PlaybackPlugin.class);
        registerPlugin(OutputsPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getBridge().addWebViewListener(
            new WebViewListener() {
                /**
                 * Die Oberfläche läuft in einem eigenen Prozess. Bricht der ab oder braucht Android seinen Speicher,
                 * würde ohne das hier die ganze App verschwinden. So baut sie sich neu auf.
                 */
                @Override
                public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                    CrashLog.write(
                        MainActivity.this,
                        detail.didCrash() ? "Oberfläche abgestürzt" : "Oberfläche von Android beendet: zu wenig Speicher",
                        "Priorität " + detail.rendererPriorityAtExit()
                    );
                    long now = System.currentTimeMillis();
                    // Gleich noch einmal? Dann hilft Neuaufbauen nicht, und es darf keine Schleife werden.
                    if (now - lastRescue < 10_000) return false;
                    lastRescue = now;
                    getWindow().getDecorView().post(MainActivity.this::recreate);
                    return true;
                }
            }
        );
    }
}
