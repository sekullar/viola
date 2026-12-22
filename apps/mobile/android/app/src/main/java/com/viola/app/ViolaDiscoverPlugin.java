package com.viola.app;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import org.json.JSONObject;

/**
 * Keşfet (src/player/discover.ts sözleşmesi):
 *  search      : YouTube Music "şarkılar" (SongMatch innertube araması), sonuç azsa YouTube video araması.
 *  playStream  : yt-dlp ile doğrudan ses akış adresi → PlaybackService'e tek öğeli uzak kuyruk (StreamResolver önbelleğinden anında).
 *  prefetch    : arama sonuçlarının ilk 2'sinin adresini arka planda çözüp önbelleğe alır.
 *  recognize*  : mikrofon (16 kHz mono) → Shazam imzası (ShazamSig) → Shazam'ın gayriresmî tanıma uç noktası.
 */
@CapacitorPlugin(name = "ViolaDiscover", permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "mic") })
public class ViolaDiscoverPlugin extends Plugin {
    private static final String TAG = "ViolaDiscover";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService searchExec = Executors.newCachedThreadPool();
    private final ExecutorService streamExec = Executors.newSingleThreadExecutor();
    private final ExecutorService netExec = Executors.newCachedThreadPool();
    private final AtomicInteger streamGen = new AtomicInteger();
    private final AtomicInteger recGen = new AtomicInteger();
    private final ExecutorService prefetchExec = Executors.newSingleThreadExecutor();
    private final AtomicInteger prefetchGen = new AtomicInteger();
    private static final int PREFETCH_MAX = 2;

    private MediaController controller;
    private ListenableFuture<MediaController> future;
    private final List<Consumer<MediaController>> pending = new ArrayList<>();

    @Override
    protected void handleOnDestroy() {
        recGen.incrementAndGet();
        streamGen.incrementAndGet();
        prefetchGen.incrementAndGet();
        if (future != null) MediaController.releaseFuture(future);
        controller = null;
        future = null;
    }

    // ================================================================== 1) Arama
    @PluginMethod
    public void search(PluginCall call) {
        final String q = call.getString("query", "") == null ? "" : call.getString("query", "").trim();
        final int limit = Math.max(1, Math.min(50, call.getInt("limit", 20)));
        if (q.isEmpty()) {
            JSObject r = new JSObject();
            r.put("results", new JSArray());
            call.resolve(r);
            return;
        }
        searchExec.execute(() -> {
            long t0 = System.currentTimeMillis();
            try {
                List<JSONObject> out = Discover.search(q, limit);
                JSArray arr = new JSArray();
                for (JSONObject o : out) arr.put(o);
                Log.i(TAG, "search '" + q + "' " + out.size() + " sonuç " + (System.currentTimeMillis() - t0) + " ms");
                JSObject r = new JSObject();
                r.put("results", arr);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Arama başarısız (bağlantı?): " + e.getMessage());
            }
        });
    }

    // ================================================================== 2) Akıştan çalma
    @PluginMethod
    public void playStream(PluginCall call) {
        JSObject r = call.getObject("result");
        if (r == null) {
            call.reject("result gerekli");
            return;
        }
        final String id = r.optString("id", "");
        String url = r.optString("url", "");
        if (url.isEmpty() && !id.isEmpty()) url = "https://www.youtube.com/watch?v=" + id;
        if (url.isEmpty()) {
            call.reject("result.url / result.id yok");
            return;
        }
        final String pageUrl = url;
        final String title = r.optString("title", ""), artist = r.optString("artist", ""), cover = r.optString("cover", "");
        final int g = streamGen.incrementAndGet();
        final String key = StreamResolver.key(id, pageUrl);
        streamExec.execute(() -> {
            long t0 = System.currentTimeMillis();
            StreamResolver.Entry stream = StreamResolver.cached(key);
            if (stream != null) {
                Log.i(TAG, "akış adresi önbellekten " + (System.currentTimeMillis() - t0) + " ms (yaş " + (t0 - stream.at) / 1000 + " sn)");
            } else {
                boolean waited = StreamResolver.inflight(key) != null;
                try {
                    stream = StreamResolver.resolve(getContext(), key, pageUrl, "viola-stream-" + g, () -> g != streamGen.get());
                } catch (Exception e) {
                    if (g == streamGen.get()) call.reject("Akış adresi alınamadı: " + e.getMessage());
                    else call.reject("iptal (yeni şarkı istendi)");
                    return;
                }
                Log.i(TAG, "akış adresi " + (System.currentTimeMillis() - t0) + " ms" + (waited ? " (önceden çözme bitmesi beklendi)" : ""));
            }
            if (g != streamGen.get()) {
                call.reject("iptal (yeni şarkı istendi)");
                return;
            }
            StreamHeaders.set(stream.headers());
            MediaMetadata.Builder md = new MediaMetadata.Builder().setTitle(title).setArtist(artist).setDisplayTitle(title);
            if (!cover.isEmpty()) md.setArtworkUri(Uri.parse(cover));
            final MediaItem item = new MediaItem.Builder().setMediaId(id.isEmpty() ? pageUrl : id).setUri(Uri.parse(stream.url)).setMediaMetadata(md.build()).build();
            withController(c -> {
                if (g != streamGen.get()) {
                    call.reject("iptal (yeni şarkı istendi)");
                    return;
                }
                // Uzak şarkı yerel kuyruğun yerine tek öğeli kuyruk olur (web tarafı yerel listeyi setQueue ile yeniden kurar).
                c.setMediaItem(item);
                c.prepare();
                c.play();
                call.resolve();
            });
        });
    }

    /**
     * Önceden çözme: arama sonuçlarının ilk birkaçının akış adresini arka planda çözüp önbelleğe alır (Oynat anında hazır olsun).
     * Tek iş parçacığı (playStream'le birlikte en çok 2 yt-dlp süreci); en çok 2 id; yeni çağrı eski sıradakileri geçersiz kılar;
     * indirme kuyruğu çalışırken hiç başlatmaz (indirmeyi yavaşlatmasın). Hemen döner, sonuç beklenmez.
     */
    /** Wrapped özet görselini (base64 PNG) sistem paylaşım menüsüyle paylaşır. */
    @PluginMethod
    public void shareImage(PluginCall call) {
        String b64 = call.getString("base64");
        String name = call.getString("name", "viola-wrapped.png");
        if (b64 == null || b64.isEmpty()) {
            call.reject("Görsel boş");
            return;
        }
        try {
            byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            java.io.File dir = new java.io.File(getContext().getCacheDir(), "share");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            java.io.File f = new java.io.File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(f)) {
                out.write(bytes);
            }
            Uri uri = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            android.content.Intent send = new android.content.Intent(android.content.Intent.ACTION_SEND);
            send.setType("image/png");
            send.putExtra(android.content.Intent.EXTRA_STREAM, uri);
            send.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
            android.content.Intent chooser = android.content.Intent.createChooser(send, "Viola Wrapped");
            chooser.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Paylaşılamadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void prefetch(PluginCall call) {
        JSArray arr = call.getArray("ids");
        final int pg = prefetchGen.incrementAndGet();
        call.resolve();
        if (arr == null) return;
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < arr.length() && ids.size() < PREFETCH_MAX; i++) {
            String s = arr.optString(i, "").trim();
            if (!s.isEmpty() && !ids.contains(s)) ids.add(s);
        }
        for (final String raw : ids) {
            prefetchExec.execute(() -> {
                if (pg != prefetchGen.get()) return; // daha yeni arama geldi
                if (DownloadService.activeLeft > 0) {
                    Log.i(TAG, "ön çözme atlandı (indirme sürüyor)");
                    return;
                }
                String page = StreamResolver.pageUrl(raw);
                if (page == null) return;
                String key = StreamResolver.key(raw, page);
                if (StreamResolver.cached(key) != null || StreamResolver.inflight(key) != null) return;
                long t0 = System.currentTimeMillis();
                try {
                    StreamResolver.resolve(getContext(), key, page, "viola-prefetch-" + key,
                        () -> pg != prefetchGen.get() || DownloadService.activeLeft > 0);
                    Log.i(TAG, "ön çözme " + key + " " + (System.currentTimeMillis() - t0) + " ms");
                } catch (Exception e) {
                    Log.w(TAG, "ön çözme " + key + " başarısız: " + e.getMessage());
                }
            });
        }
    }

    private void withController(Consumer<MediaController> action) {
        main.post(() -> {
            if (controller != null) {
                action.accept(controller);
                return;
            }
            pending.add(action);
            if (future != null) return;
            Context c = getContext();
            SessionToken token = new SessionToken(c, new ComponentName(c, PlaybackService.class));
            future = new MediaController.Builder(c, token).buildAsync();
            future.addListener(() -> {
                try {
                    controller = future.get();
                    List<Consumer<MediaController>> run = new ArrayList<>(pending);
                    pending.clear();
                    for (Consumer<MediaController> a : run) a.accept(controller);
                } catch (Exception e) {
                    future = null;
                    pending.clear();
                }
            }, ContextCompat.getMainExecutor(c));
        });
    }

    // ================================================================== 3) Tanıma
    private static final int MAX_MS = 12000;
    /** Dinlerken ara denemeler (ms): Shazam çoğu şarkıyı 3-5 sn'de tanır; erken eşleşirse dinleme biter. */
    private static final int[] TRY_AT_MS = { 4000, 8000 };

    /** Widget / Hızlı Ayarlar kutucuğundan gelen rota (bir kez okunur). */
    @PluginMethod
    public void takeRoute(PluginCall call) {
        JSObject o = new JSObject();
        String r = Launch.pending;
        Launch.pending = null;
        if (r != null) o.put("route", r);
        call.resolve(o);
    }

    @PluginMethod
    public void recognizeStart(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) {
            startRecognition();
            call.resolve();
        } else {
            requestPermissionForAlias("mic", call, "micPerm");
        }
    }

    @PermissionCallback
    private void micPerm(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) startRecognition();
        else emitRec(recGen.get(), err("mikrofon izni reddedildi"));
        call.resolve();
    }

    @PluginMethod
    public void recognizeStop(PluginCall call) {
        recGen.incrementAndGet(); // kayıt döngüsü ve bekleyen istekler bu nesli görünce sessizce biter
        call.resolve();
    }

    private void startRecognition() {
        final int g = recGen.incrementAndGet();
        Thread t = new Thread(() -> recognizeLoop(g), "viola-recognize");
        t.start();
    }

    private void recognizeLoop(int g) {
        final AtomicBoolean done = new AtomicBoolean(false);
        AudioRecord rec = null;
        try {
            int min = AudioRecord.getMinBufferSize(ShazamSig.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            try {
                rec = new AudioRecord(MediaRecorder.AudioSource.MIC, ShazamSig.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(min, ShazamSig.RATE)); // ~0,5 sn tampon
            } catch (SecurityException se) {
                emitRec(g, err("mikrofon izni reddedildi"));
                return;
            }
            if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
                emitRec(g, err("mikrofon açılamadı (başka bir uygulama kullanıyor olabilir)"));
                return;
            }
            rec.startRecording();
            if (rec.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                emitRec(g, err("mikrofon açılamadı (başka bir uygulama kullanıyor olabilir)"));
                return;
            }
            ShazamSig sig = new ShazamSig();
            short[] buf = new short[1024]; // 64 ms → ~15,6 Hz seviye olayı; 128'in katı
            int nextTry = 0;
            long maxSamples = (long) ShazamSig.RATE * MAX_MS / 1000;
            while (sig.samples() < maxSamples) {
                if (g != recGen.get() || done.get()) return;
                int got = 0;
                while (got < buf.length) {
                    int n = rec.read(buf, got, buf.length - got);
                    if (n < 0) throw new IllegalStateException("mikrofon okuma hatası " + n);
                    got += n;
                    if (g != recGen.get()) return;
                }
                double sum = 0;
                for (short s : buf) sum += (double) s * s;
                double rms = Math.sqrt(sum / buf.length) / 32768.0;
                double db = 20 * Math.log10(Math.max(rms, 1e-6));
                double level = Math.max(0, Math.min(1, (db + 60) / 50)); // -60 dBFS → 0, -10 dBFS → 1
                JSObject ev = new JSObject();
                ev.put("type", "listening");
                ev.put("level", Math.round(level * 100) / 100.0);
                emitRec(g, ev);
                sig.feed(buf, 0, buf.length);
                if (nextTry < TRY_AT_MS.length && sig.samples() >= (long) ShazamSig.RATE * TRY_AT_MS[nextTry] / 1000) {
                    nextTry++;
                    final byte[] snap = sig.encode();
                    final long ns = sig.samples();
                    netExec.execute(() -> {
                        try {
                            JSONObject r = Discover.shazam(snap, ns);
                            if (r != null && g == recGen.get() && done.compareAndSet(false, true)) emitResult(g, r);
                        } catch (Exception e) {
                            Log.w(TAG, "ara deneme: " + e.getMessage()); // son denemede yeniden sorulur
                        }
                    });
                }
            }
            rec.stop();
            if (g != recGen.get() || done.get()) return;
            JSObject proc = new JSObject();
            proc.put("type", "processing");
            emitRec(g, proc);
            Log.i(TAG, "imza: " + sig.peakCount() + " tepe, " + sig.samples() + " örnek");
            JSONObject r;
            try {
                r = Discover.shazam(sig.encode(), sig.samples());
            } catch (Exception e) {
                if (done.compareAndSet(false, true)) emitRec(g, err("tanıma servisine ulaşılamadı: " + e.getMessage()));
                return;
            }
            if (!done.compareAndSet(false, true)) return;
            if (r != null) emitResult(g, r);
            else {
                JSObject none = new JSObject();
                none.put("type", "none");
                emitRec(g, none);
            }
        } catch (Exception e) {
            if (done.compareAndSet(false, true)) emitRec(g, err("tanıma hatası: " + e.getMessage()));
        } finally {
            if (rec != null) {
                try {
                    if (rec.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) rec.stop();
                } catch (Exception ignored) {
                }
                rec.release();
            }
        }
    }

    private void emitResult(int g, JSONObject result) {
        JSObject ev = new JSObject();
        ev.put("type", "result");
        ev.put("result", result);
        emitRec(g, ev);
    }

    private void emitRec(int g, JSObject ev) {
        if (g != recGen.get()) return; // durdurulmuş / yerine yenisi başlatılmış dinleme
        notifyListeners("recognize", ev);
    }

    private static JSObject err(String m) {
        JSObject o = new JSObject();
        o.put("type", "error");
        o.put("message", m);
        return o;
    }

}
