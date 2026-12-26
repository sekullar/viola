package com.viola.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Bilgisayardan akan sıradaki iki şarkıyı, çalma sürerken geçici önbelleğe (cache/pcstream) indirir; geçişte bekleme olmaz.
 * Çalınan ve geçilen dosyalar silinir. Servis açılıp kapanırken, kuyrukta akış kalmayınca ve ayar kapatılınca önbellek boşalır.
 */
@OptIn(markerClass = UnstableApi.class)
final class PcPreloader {
    private static final String TAG = "ViolaPcStream";
    private static final long RETRY_MS = 15_000;
    private static final int MAX_FAILS = 5;

    private static volatile PcPreloader active;

    private final Context ctx;
    private final ExoPlayer player;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Runnable update = this::update;
    private volatile List<String> wanted = Collections.emptyList();
    private volatile boolean released;
    private boolean network;
    private String failing = ""; // yalnız io iş parçacığında
    private int fails;

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onEvents(Player p, Player.Events events) {
            if (events.containsAny(Player.EVENT_TIMELINE_CHANGED, Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_IS_PLAYING_CHANGED,
                Player.EVENT_SHUFFLE_MODE_ENABLED_CHANGED, Player.EVENT_REPEAT_MODE_CHANGED)) schedule(300);
        }
    };

    PcPreloader(Context ctx, ExoPlayer player) {
        this.ctx = ctx.getApplicationContext();
        this.player = player;
        active = this;
        player.addListener(listener);
        io.execute(() -> clean(null, Collections.emptyList())); // önceki çalışmadan kalanlar
    }

    // ---------------------------------------------------------------- dosyalar

    /** Kalıcı olmayan önbellek klasörü; medya taramasına girmez. */
    static File dir(Context ctx) {
        File d = new File(ctx.getCacheDir(), "pcstream");
        if (d.mkdirs() || d.isDirectory()) {
            try {
                new File(d, ".nomedia").createNewFile();
            } catch (IOException ignored) {
            }
        }
        return d;
    }

    static String name(String id) {
        return id.substring(StreamCachePlan.PREFIX.length());
    }

    /** Tamamı inmiş dosya; yoksa null. */
    static File cached(Context ctx, String id) {
        File f = new File(dir(ctx), name(id) + ".bin");
        return f.isFile() ? f : null;
    }

    private File[] files() {
        File[] all = dir(ctx).listFiles((d, n) -> !n.startsWith("."));
        return all == null ? new File[0] : all;
    }

    private static String idOf(File f) {
        String n = f.getName();
        int dot = n.lastIndexOf('.');
        return StreamCachePlan.PREFIX + (dot < 0 ? n : n.substring(0, dot));
    }

    private void clean(String current, List<String> keep) {
        Set<String> ids = new HashSet<>();
        for (File f : files()) ids.add(idOf(f));
        List<String> stale = StreamCachePlan.stale(ids, current, keep);
        for (File f : files()) if (stale.contains(idOf(f))) f.delete();
    }

    // ---------------------------------------------------------------- izleme (ana iş parçacığı)

    private void schedule(long delayMs) {
        if (released) return;
        main.removeCallbacks(update);
        main.postDelayed(update, delayMs);
    }

    private void update() {
        if (released) return;
        MediaItem now = player.getCurrentMediaItem();
        final String current = now == null ? null : now.mediaId;
        List<String> upcoming = new ArrayList<>();
        Timeline t = player.getCurrentTimeline();
        int repeat = player.getRepeatMode() == Player.REPEAT_MODE_ALL ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF;
        int i = player.getCurrentMediaItemIndex();
        for (int n = 1; n < player.getMediaItemCount() && !t.isEmpty(); n++) {
            i = t.getNextWindowIndex(i, repeat, player.getShuffleModeEnabled());
            if (i == C.INDEX_UNSET) break;
            upcoming.add(player.getMediaItemAt(i).mediaId);
        }
        final List<String> next = StreamCachePlan.wanted(current, upcoming);
        wanted = next;
        boolean streaming = StreamCachePlan.isPc(current) || !next.isEmpty();
        if (streaming != network) { // ekran kapalıyken Wi-Fi uykuya geçmesin
            network = streaming;
            player.setWakeMode(streaming ? C.WAKE_MODE_NETWORK : C.WAKE_MODE_LOCAL);
        }
        final boolean download = player.isPlaying() && PhoneixBridge.isPcStreamEnabled(ctx);
        try {
            io.execute(() -> {
                clean(current, next);
                if (download) for (String id : next) if (!fetch(id)) return;
            });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            // servis kapanıyor
        }
    }

    // ---------------------------------------------------------------- indirme (io iş parçacığı)

    private boolean unwanted(String id) {
        return released || !wanted.contains(id);
    }

    /** false: ağ hatası; biraz sonra yeniden denenir. */
    private boolean fetch(String id) {
        if (unwanted(id) || cached(ctx, id) != null) return true;
        if (id.equals(failing) && fails >= MAX_FAILS) return true;
        try {
            download(id);
            failing = "";
            fails = 0;
            if (!unwanted(id)) PcStreams.cover(ctx, id);
            return true;
        } catch (PcStreams.Refused e) {
            Log.i(TAG, "ön yükleme yapılamadı: " + e.code);
            return true;
        } catch (IOException e) {
            fails = id.equals(failing) ? fails + 1 : 1;
            failing = id;
            main.post(() -> schedule(RETRY_MS));
            return false;
        }
    }

    private void download(String id) throws IOException {
        File part = new File(dir(ctx), name(id) + ".part");
        long have = part.length();
        try (PcHttp.Response r = PcStreams.open(ctx, id, false, have, -1)) {
            if (r.status == 416 || (have > 0 && r.status != 206)) {
                part.delete();
                throw new IOException("Yarım dosya geçersiz");
            }
            long used = 0;
            for (File f : files()) used += f.length();
            if (!StreamCachePlan.fits(used, r.length)) return; // sığmıyor: sırası gelince doğrudan akar
            long left = r.length;
            try (FileOutputStream out = new FileOutputStream(part, true)) {
                byte[] buf = new byte[64 * 1024];
                while (left > 0) {
                    if (unwanted(id)) return; // temizlik bir sonraki turda
                    int n = r.in.read(buf, 0, (int) Math.min(buf.length, left));
                    if (n < 0) throw new IOException("Bağlantı kesildi");
                    out.write(buf, 0, n);
                    left -= n;
                }
            }
        }
        if (!part.renameTo(new File(dir(ctx), name(id) + ".bin"))) throw new IOException("Dosya adlandırılamadı");
    }

    // ---------------------------------------------------------------- kapatma

    /** "Bilgisayardan akış" kapatıldı: akış şarkıları kuyruktan çıkar, önbellek boşalır. */
    static void disable() {
        PcPreloader p = active;
        if (p == null) return;
        p.main.post(() -> {
            if (p.released) return;
            for (int i = p.player.getMediaItemCount() - 1; i >= 0; i--) {
                if (StreamCachePlan.isPc(p.player.getMediaItemAt(i).mediaId)) p.player.removeMediaItem(i);
            }
            p.schedule(0);
        });
    }

    void release() {
        released = true;
        if (active == this) active = null;
        player.removeListener(listener);
        main.removeCallbacks(update);
        io.execute(() -> clean(null, Collections.emptyList()));
        io.shutdown();
    }
}
