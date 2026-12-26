package com.viola.app;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Arka planda çalışan oynatma durumu göndericisi (PRESENCE_SPEC.md).
 * PlaybackService'teki ExoPlayer olaylarını dinler; yalnız transport="phoneix" ve ayar açıkken
 * Phoneix App Bridge (send) ile bilgisayara durum bildirir.
 * v2: sıradaki şarkılar, ses düzeyi ve çalma kimliği (PlaybackClaim) de bildirilir.
 * Kurallar: değişimde ve çalarken 10 sn'de bir, en çok 1 mesaj/sn, hata sonrası 60 sn bekleme, servis kapanırken idle:true.
 */
final class PresenceSender {
    private static final long MIN_INTERVAL_MS = 1000L;
    private static final long HEARTBEAT_MS = 10_000L;
    private static final long BACKOFF_MS = 60_000L;
    private static final int VERSION = 2;
    static final int QUEUE_MAX = 20;

    private static volatile PresenceSender active;

    private final Context app;
    private final Player player;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private volatile boolean released;
    private volatile long backoffUntil;

    // Ana iş parçacığında okunan/yazılan son gönderim durumu
    private long lastSentElapsed;
    private boolean hasSent;
    private boolean lastIdle = true;
    private boolean lastPlaying;
    private String lastTrackKey = "";
    private long lastPosMs;
    private long lastDurMs;
    private String lastQueue = "";
    private double lastVolume = -1;
    private long silentSince; // çalma isteğinin kapandığı an (elapsedRealtime)

    private boolean pendingForce;
    private final Runnable sendTask = () -> {
        boolean force = pendingForce;
        pendingForce = false;
        emitNow(force, false);
    };

    private final Runnable heartbeatTask = new Runnable() {
        @Override
        public void run() {
            if (released) return;
            if (player.isPlaying()) {
                emitNow(false, true);
                main.postDelayed(this, HEARTBEAT_MS);
            }
        }
    };

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
            schedule(false);
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            resetHeartbeat(isPlaying);
            schedule(false);
        }

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            if (playWhenReady) PlaybackClaim.begin(app, SystemClock.elapsedRealtime() - silentSince);
            else silentSince = SystemClock.elapsedRealtime();
            schedule(false);
        }

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            resetHeartbeat(player.isPlaying());
            schedule(false);
        }

        @Override
        public void onPositionDiscontinuity(
            Player.PositionInfo oldPosition, Player.PositionInfo newPosition, int reason) {
            if (reason == Player.DISCONTINUITY_REASON_SEEK
                || reason == Player.DISCONTINUITY_REASON_SEEK_ADJUSTMENT
                || reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION
                || reason == Player.DISCONTINUITY_REASON_SKIP) {
                schedule(false);
            }
        }

        @Override
        public void onTimelineChanged(Timeline timeline, int reason) {
            if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) schedule(false); // kuyruk değişti
        }

        @Override
        public void onShuffleModeEnabledChanged(boolean shuffleModeEnabled) {
            schedule(false);
        }

        @Override
        public void onMediaMetadataChanged(MediaMetadata mediaMetadata) {
            schedule(false);
        }
    };

    /** Telefonun ses tuşları: ses çubuğu bilgisayarda da güncellensin. */
    private final BroadcastReceiver volumeReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            schedule(false);
        }
    };

    PresenceSender(Context ctx, Player player) {
        this.app = ctx.getApplicationContext();
        this.player = player;
        active = this;
        player.addListener(listener);
        ContextCompat.registerReceiver(
            app, volumeReceiver, new IntentFilter("android.media.VOLUME_CHANGED_ACTION"), ContextCompat.RECEIVER_NOT_EXPORTED);
        resetHeartbeat(player.isPlaying());
        // Açılış durumu (kuyruk varsa bildirir; boşsa sessiz başlar)
        main.post(() -> {
            if (!released && player.getMediaItemCount() > 0) emitNow(true, false);
        });
    }

    /** JavaScript userData.trackKey ile birebir aynı biçim: "<sanatçı>\u0001<başlık>" küçük harf (Locale.ROOT). */
    static String trackKey(String artist, String title) {
        String a = artist == null ? "" : artist;
        String t = title == null ? "" : title;
        return (a + "\u0001" + t).toLowerCase(Locale.ROOT);
    }

    /** Müzik sesi 0..1; okunamazsa -1. */
    static double mediaVolume(Context ctx) {
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return -1;
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        int min = Build.VERSION.SDK_INT >= 28 ? am.getStreamMinVolume(AudioManager.STREAM_MUSIC) : 0;
        if (max <= min) return -1;
        return Math.round(100.0 * (am.getStreamVolume(AudioManager.STREAM_MUSIC) - min) / (max - min)) / 100.0;
    }

    /** Bilgisayar daha yeni bir kimlikle çalmaya başladı: telefon çalıyorsa susar (aynı anda iki yerde çalmasın). */
    static void yieldTo(Context ctx, long peerClaim) {
        PresenceSender s = active;
        if (s == null || s.released) return;
        s.main.post(() -> {
            if (!s.released && s.player.getPlayWhenReady() && PlaybackClaim.mustYield(ctx, peerClaim)) s.player.pause();
        });
    }

    /** Sıradaki şarkılar, gerçek çalma sırasıyla (karıştırma dahil). */
    private JSONArray upcoming() throws Exception {
        JSONArray out = new JSONArray();
        Timeline t = player.getCurrentTimeline();
        int i = player.getCurrentMediaItemIndex();
        while (out.length() < QUEUE_MAX && !t.isEmpty()) {
            i = t.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, player.getShuffleModeEnabled());
            if (i == C.INDEX_UNSET) break;
            MediaMetadata md = player.getMediaItemAt(i).mediaMetadata;
            String title = md.title == null ? "" : md.title.toString();
            String artist = md.artist == null ? "" : md.artist.toString();
            out.put(new JSONObject().put("title", title).put("artist", artist).put("key", trackKey(artist, title)));
        }
        return out;
    }

    /** Uzaktan komut, devam ettirme, eşleşme ya da ayar açıldığında mevcut durumu hemen yollar. */
    static void notifyNow() {
        PresenceSender s = active;
        if (s == null || s.released) return;
        s.backoffUntil = 0;
        s.main.post(() -> {
            if (!s.released) {
                s.main.removeCallbacks(s.sendTask);
                s.pendingForce = false;
                s.emitNow(true, false);
                s.resetHeartbeat(s.player.isPlaying());
            }
        });
    }

    /** Arka plan iş parçacığından MediaController üzerinde ana iş parçacığı işlemi çalıştırır. */
    static boolean runWithController(Context ctx, long timeoutMs, Consumer<MediaController> action) {
        final Context appCtx = ctx.getApplicationContext();
        final Handler mainHandler = new Handler(Looper.getMainLooper());
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicBoolean ok = new AtomicBoolean(false);
        mainHandler.post(() -> {
            try {
                SessionToken token = new SessionToken(appCtx, new ComponentName(appCtx, PlaybackService.class));
                ListenableFuture<MediaController> future = new MediaController.Builder(appCtx, token).buildAsync();
                future.addListener(() -> {
                    try {
                        MediaController c = future.get();
                        action.accept(c);
                        ok.set(true);
                    } catch (Exception e) {
                        android.util.Log.w("ViolaPresence", "MediaController komut hatası", e);
                    } finally {
                        latch.countDown();
                        mainHandler.postDelayed(() -> MediaController.releaseFuture(future), 800);
                    }
                }, ContextCompat.getMainExecutor(appCtx));
            } catch (Exception e) {
                android.util.Log.w("ViolaPresence", "MediaController bağlanamadı", e);
                latch.countDown();
            }
        });
        try {
            return latch.await(timeoutMs, TimeUnit.MILLISECONDS) && ok.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private void resetHeartbeat(boolean playing) {
        main.removeCallbacks(heartbeatTask);
        if (!released && playing) main.postDelayed(heartbeatTask, HEARTBEAT_MS);
    }

    private void schedule(boolean force) {
        if (released) return;
        if (force) pendingForce = true;
        main.removeCallbacks(sendTask);
        long elapsed = SystemClock.elapsedRealtime();
        long wait = force ? 0L : Math.max(0L, MIN_INTERVAL_MS - (elapsed - lastSentElapsed));
        if (wait == 0L) main.post(sendTask);
        else main.postDelayed(sendTask, wait);
    }

    private boolean canSend() {
        if (!PhoneixBridge.isPhoneixTransport(app) || !PhoneixBridge.isPresenceEnabled(app)) return false;
        return SystemClock.elapsedRealtime() >= backoffUntil;
    }

    private void emitNow(boolean force, boolean isHeartbeat) {
        if (released || !canSend()) return;
        long nowWall = System.currentTimeMillis();
        long nowElapsed = SystemClock.elapsedRealtime();

        MediaItem item = player.getCurrentMediaItem();
        int state = player.getPlaybackState();
        boolean idle = player.getMediaItemCount() == 0 || item == null || (state == Player.STATE_IDLE && !player.getPlayWhenReady());

        boolean playing = false;
        String title = "";
        String artist = "";
        String key = "";
        long posMs = 0L;
        long durMs = 0L;
        double volume = mediaVolume(app);
        JSONArray queue = new JSONArray();

        if (!idle) {
            playing = player.isPlaying()
                || (player.getPlayWhenReady()
                    && state == Player.STATE_BUFFERING
                    && player.getPlaybackSuppressionReason() == Player.PLAYBACK_SUPPRESSION_REASON_NONE);
            MediaMetadata md = item.mediaMetadata;
            title = md.title == null ? "" : md.title.toString();
            artist = md.artist == null ? "" : md.artist.toString();
            key = trackKey(artist, title);
            posMs = Math.max(0L, player.getCurrentPosition());
            long d = player.getDuration();
            PcStreams.Entry pc = PcStreams.get(item.mediaId);
            durMs = pc != null && pc.durationMs > 0 ? pc.durationMs : (d == C.TIME_UNSET || d < 0) ? 0L : d;
            try {
                queue = upcoming();
            } catch (Exception ignored) {
                // kuyruk yalnız ek bilgi; durum yine yollanır
            }
        }
        String queueText = queue.toString();

        // Aynı durumu art arda yollama (heartbeat veya zorunlu gönderim değilse)
        if (!force && !isHeartbeat && hasSent && idle == lastIdle && playing == lastPlaying
            && key.equals(lastTrackKey) && durMs == lastDurMs && queueText.equals(lastQueue) && volume == lastVolume) {
            if (idle) return;
            if (!playing && Math.abs(posMs - lastPosMs) < 1000L) return;
            if (playing) {
                long expectedPos = lastPosMs + Math.max(0L, nowElapsed - lastSentElapsed);
                if (Math.abs(posMs - expectedPos) < 1500L) return;
            }
        }

        String json;
        try {
            JSONObject o = new JSONObject();
            o.put("type", "presence");
            o.put("v", VERSION);
            o.put("idle", idle);
            o.put("claim", PlaybackClaim.mine(app));
            if (volume >= 0) o.put("volume", volume);
            if (!idle) {
                o.put("queue", queue);
                o.put("playing", playing);
                o.put("title", title);
                o.put("artist", artist);
                o.put("trackKey", key);
                o.put("positionMs", posMs);
                o.put("durationMs", durMs);
            }
            o.put("t", nowWall);
            json = o.toString();
        } catch (Exception e) {
            return;
        }

        hasSent = true;
        lastSentElapsed = nowElapsed;
        lastIdle = idle;
        lastPlaying = playing;
        lastTrackKey = key;
        lastPosMs = posMs;
        lastDurMs = durMs;
        lastQueue = queueText;
        lastVolume = volume;

        dispatch(json);
    }

    private void dispatch(final String json) {
        try {
            io.execute(() -> {
                if (!canSend()) return;
                String token = PhoneixBridge.ensureToken(app);
                if (token == null) {
                    backoffUntil = SystemClock.elapsedRealtime() + BACKOFF_MS;
                    return;
                }
                if (PhoneixBridge.send(app, token, json)) {
                    backoffUntil = 0;
                } else {
                    backoffUntil = SystemClock.elapsedRealtime() + BACKOFF_MS;
                }
            });
        } catch (Exception ignored) {
            // executor kapanmış olabilir
        }
    }

    /** Servis kapanırken dinleyiciyi sök, idle:true bildir ve iş parçacığını kapat. */
    void release() {
        if (released) return;
        released = true;
        if (active == this) active = null;
        player.removeListener(listener);
        app.unregisterReceiver(volumeReceiver);
        main.removeCallbacks(sendTask);
        main.removeCallbacks(heartbeatTask);
        if (canSend()) {
            try {
                String idleJson = new JSONObject()
                    .put("type", "presence")
                    .put("idle", true)
                    .put("t", System.currentTimeMillis())
                    .toString();
                dispatch(idleJson);
            } catch (Exception ignored) {
            }
        }
        io.shutdown();
    }
}
