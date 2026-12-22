package io.github.marioundmb.sonocrate;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.media.app.NotificationCompat.MediaStyle;
import androidx.media.session.MediaButtonReceiver;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Zeigt den Song auf dem Sperrbildschirm und verhindert, dass Android die App beim Hören beendet.
 * Den Ton macht weiterhin die Oberfläche.
 */
public class PlaybackService extends Service {

    private static final String CHANNEL = "playback";
    private static final int ID = 1;
    private static PlaybackService running;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService loader = Executors.newSingleThreadExecutor();
    private MediaSessionCompat session;
    private PowerManager.WakeLock awake;
    private String coverUrl = "";
    private Bitmap cover;
    private int lastStart;

    /** Falsch, wenn der Dienst noch nicht läuft. */
    static boolean refresh() {
        PlaybackService service = running;
        if (service == null) return false;
        service.main.post(service::show);
        return true;
    }

    /**
     * Beendet den Dienst. Läuft er gerade erst an, tut er es selbst, sobald er sich bei Android gemeldet hat.
     * Ihn vorher von außen zu stoppen, lässt Android die ganze App abstürzen.
     */
    static void finish() {
        PlaybackService service = running;
        if (service != null) service.main.post(() -> {
            if (PlaybackPlugin.now == null && service.lastStart > 0) service.stopSelf(service.lastStart);
        });
    }

    @Override
    public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, Words.of("Wiedergabe", "Playback"), NotificationManager.IMPORTANCE_LOW)
        );
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonocrate:playback");
        awake.setReferenceCounted(false);
        session = new MediaSessionCompat(this, "Sonocrate");
        session.setCallback(
            new MediaSessionCompat.Callback() {
                @Override
                public void onPlay() {
                    PlaybackPlugin.send("play", -1);
                }

                @Override
                public void onPause() {
                    PlaybackPlugin.send("pause", -1);
                }

                @Override
                public void onStop() {
                    PlaybackPlugin.send("pause", -1);
                }

                @Override
                public void onSkipToNext() {
                    PlaybackPlugin.send("next", -1);
                }

                @Override
                public void onSkipToPrevious() {
                    PlaybackPlugin.send("prev", -1);
                }

                @Override
                public void onSeekTo(long position) {
                    PlaybackPlugin.send("seek", position);
                }
            }
        );
        session.setActive(true);
        running = this;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        lastStart = startId;
        show();
        if (PlaybackPlugin.now == null) stopSelf(startId);
        else MediaButtonReceiver.handleIntent(session, intent);
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Mit Nummer: Startet die App gerade schon wieder, bleibt der Dienst für den neuen Start am Leben.
        stopSelf(lastStart);
    }

    @Override
    public void onDestroy() {
        running = null;
        if (awake.isHeld()) awake.release();
        session.release();
        loader.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void show() {
        // Zwischen Anstoßen und Ausführen kann der Dienst schon beendet worden sein.
        if (running != this) return;
        PlaybackPlugin.Now now = PlaybackPlugin.now;
        if (now != null) {
            loadCover(now.artwork);
            session.setMetadata(
                new MediaMetadataCompat.Builder()
                    .putString(MediaMetadataCompat.METADATA_KEY_TITLE, now.title)
                    .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, now.artist)
                    .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, now.album)
                    .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, now.duration)
                    .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, cover)
                    .build()
            );
            session.setPlaybackState(
                new PlaybackStateCompat.Builder()
                    .setActions(
                        PlaybackStateCompat.ACTION_PLAY |
                            PlaybackStateCompat.ACTION_PAUSE |
                            PlaybackStateCompat.ACTION_PLAY_PAUSE |
                            PlaybackStateCompat.ACTION_SKIP_TO_NEXT |
                            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
                            PlaybackStateCompat.ACTION_SEEK_TO
                    )
                    .setState(
                        now.playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                        now.position,
                        now.playing ? 1f : 0f
                    )
                    .build()
            );
            if (now.playing) awake.acquire(6 * 60 * 60_000L);
            else if (awake.isHeld()) awake.release();
        }
        try {
            ServiceCompat.startForeground(this, ID, notification(now), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } catch (IllegalStateException | SecurityException e) {
            // Android erlaubt das aus dem Hintergrund nicht immer. Ohne Anzeige weiterspielen ist besser als abstürzen.
            stopSelf();
        }
    }

    private Notification notification(PlaybackPlugin.Now now) {
        PendingIntent open = PendingIntent.getActivity(
            this,
            0,
            new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_note)
            .setContentIntent(open)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setSilent(true);
        if (now == null) return builder.build();
        return builder
            .setContentTitle(now.title)
            .setContentText(now.artist)
            .setLargeIcon(cover)
            .setOngoing(now.playing)
            .addAction(android.R.drawable.ic_media_previous, Words.of("Zurück", "Back"), button(PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS))
            .addAction(
                now.playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                now.playing ? "Pause" : Words.of("Abspielen", "Play"),
                button(PlaybackStateCompat.ACTION_PLAY_PAUSE)
            )
            .addAction(android.R.drawable.ic_media_next, Words.of("Weiter", "Next"), button(PlaybackStateCompat.ACTION_SKIP_TO_NEXT))
            .setStyle(new MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
            .build();
    }

    private PendingIntent button(long action) {
        return MediaButtonReceiver.buildMediaButtonPendingIntent(this, action);
    }

    private void loadCover(String url) {
        if (url.equals(coverUrl)) return;
        coverUrl = url;
        cover = null;
        if (url.isEmpty()) return;
        loader.execute(() -> {
            Bitmap bitmap = null;
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(10_000);
                try (InputStream in = connection.getInputStream()) {
                    bitmap = BitmapFactory.decodeStream(in);
                } finally {
                    connection.disconnect();
                }
            } catch (Exception | OutOfMemoryError e) {
                // Dann eben ohne Bild.
            }
            Bitmap loaded = bitmap;
            main.post(() -> {
                if (loaded == null || running != this || !url.equals(coverUrl)) return;
                cover = loaded;
                show();
            });
        });
    }
}
