package com.viola.app;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keşfet akışı (googlevideo adresi) çalarken adres geçersizleşirse yeniden çözer ve AYNI KONUMDAN sürdürür.
 *  - Çalma hatası (403/410, bağlantı vb. IO hataları): bu adres için bir kez yeniden çöz.
 *  - Duraklatıp saatler sonra devam: oynat anında adresin yaşına bak (expire=/5 sa), eskiyse hemen yeniden çöz
 *    (tampondaki ses çalarken arka planda; hata gelirse de aynı iş tamamlanınca konuma dönülür).
 * Yerel content:// dosyalara hiç dokunmaz. Oynatıcı çağrıları ana iş parçacığında.
 */
final class StreamRefresher implements Player.Listener {
    private static final String TAG = "ViolaDiscover";
    private final Context ctx;
    private final ExoPlayer player;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService exec = Executors.newSingleThreadExecutor();
    private boolean refreshing;
    /** Son yenilemeyle koyduğumuz adres ve o adres en az bir kez çalmaya hazır oldu mu (sonsuz döngüye karşı). */
    private String refreshedUri;
    private boolean readySinceRefresh;

    StreamRefresher(Context ctx, ExoPlayer player) {
        this.ctx = ctx.getApplicationContext();
        this.player = player;
        player.addListener(this);
    }

    private MediaItem remoteItem() {
        MediaItem it = player.getCurrentMediaItem();
        if (it == null || it.localConfiguration == null) return null;
        return StreamResolver.isRemote(it.localConfiguration.uri) ? it : null;
    }

    @Override
    public void onPlaybackStateChanged(int state) {
        if (state == Player.STATE_READY) {
            MediaItem it = remoteItem();
            if (it != null && it.localConfiguration.uri.toString().equals(refreshedUri)) readySinceRefresh = true;
        }
    }

    @Override
    public void onPlayerError(PlaybackException error) {
        MediaItem it = remoteItem();
        if (it == null) return;
        int code = error.errorCode;
        boolean io = code >= 2000 && code < 3000; // ERROR_CODE_IO_* (403/410 = IO_BAD_HTTP_STATUS)
        String uri = it.localConfiguration.uri.toString();
        if (!io && !StreamResolver.isStale(uri)) return;
        if (uri.equals(refreshedUri) && !readySinceRefresh) {
            Log.w(TAG, "akış yenilendi ama yine hata (" + error.getErrorCodeName() + "); vazgeçildi");
            return;
        }
        Log.i(TAG, "akış hatası (" + error.getErrorCodeName() + "), adres yeniden çözülüyor");
        refresh(it);
    }

    @Override
    public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
        if (!playWhenReady) return;
        MediaItem it = remoteItem();
        if (it == null) return;
        if (StreamResolver.isStale(it.localConfiguration.uri.toString())) {
            Log.i(TAG, "devam: akış adresi eski, yeniden çözülüyor");
            refresh(it);
        }
    }

    private void refresh(final MediaItem it) {
        if (refreshing) return; // sürmekte olan iş bitince güncel konumu kendisi alır
        final String page = StreamResolver.pageUrl(it.mediaId);
        if (page == null) return;
        refreshing = true;
        final String oldUri = it.localConfiguration.uri.toString();
        final String key = StreamResolver.key(it.mediaId, page);
        exec.execute(() -> {
            long t0 = System.currentTimeMillis();
            StreamResolver.Entry e = null;
            try {
                e = StreamResolver.cached(key);
                if (e == null || e.url.equals(oldUri)) {
                    e = StreamResolver.resolve(ctx, key, page, "viola-refresh-" + key, null);
                }
                Log.i(TAG, "akış adresi yenilendi " + (System.currentTimeMillis() - t0) + " ms");
            } catch (Exception ex) {
                Log.w(TAG, "akış yenileme başarısız: " + ex.getMessage());
            }
            final StreamResolver.Entry fresh = e;
            main.post(() -> apply(it.mediaId, oldUri, fresh));
        });
    }

    private void apply(String mediaId, String oldUri, StreamResolver.Entry fresh) {
        refreshing = false;
        if (fresh == null || released) return;
        MediaItem cur = player.getCurrentMediaItem();
        // Bu arada başka şarkıya geçildiyse ya da adres zaten değiştiyse dokunma.
        if (cur == null || cur.localConfiguration == null || !mediaId.equals(cur.mediaId)
            || !oldUri.equals(cur.localConfiguration.uri.toString())) return;
        int idx = player.getCurrentMediaItemIndex();
        long pos = Math.max(0, player.getCurrentPosition());
        StreamHeaders.set(fresh.headers());
        MediaItem next = cur.buildUpon().setUri(Uri.parse(fresh.url)).build();
        refreshedUri = fresh.url;
        readySinceRefresh = false;
        player.replaceMediaItem(idx, next);
        player.seekTo(idx, pos);
        player.prepare(); // hata (IDLE) durumundaysa yeniden başlat; playWhenReady korunur
        Log.i(TAG, "akış " + pos + " ms konumundan sürdürülüyor");
    }

    private volatile boolean released;

    void release() {
        released = true;
        exec.shutdownNow();
    }
}
