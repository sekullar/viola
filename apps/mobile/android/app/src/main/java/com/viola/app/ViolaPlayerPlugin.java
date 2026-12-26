package com.viola.app;

import android.Manifest;
import android.content.ComponentName;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.media.MediaMetadataRetriever;
import android.util.Base64;
import android.util.Size;
import java.io.ByteArrayOutputStream;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionCommand;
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
import java.text.Collator;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONObject;

/** Web arayüzü ile Media3 oynatıcı servisi ve cihazdaki müzik kütüphanesi arasındaki köprü. */
@CapacitorPlugin(
    name = "ViolaPlayer",
    permissions = {
        @Permission(strings = { Manifest.permission.READ_MEDIA_AUDIO }, alias = "audio33"),
        @Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "audioLegacy"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notif")
    }
)
public class ViolaPlayerPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private volatile long sleepAt; // uyku zamanlayıcısı bitişi (epoch ms), 0 = kapalı
    private Runnable sleepTask;
    private MediaController controller;
    private ListenableFuture<MediaController> future;
    private final List<Consumer<MediaController>> pending = new ArrayList<>();

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            emitState();
            if (controller != null && controller.isPlaying()) main.postDelayed(this, 500);
        }
    };

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onEvents(Player player, Player.Events events) {
            emitState();
            main.removeCallbacks(tick);
            if (player.isPlaying()) main.postDelayed(tick, 500);
        }
    };

    @Override
    public void load() {
        withController(c -> emitState()); // servis zaten çalışıyorsa durumu geri yükle
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacks(tick);
        if (future != null) MediaController.releaseFuture(future);
        controller = null;
        future = null;
    }

    // ---- Denetleyici bağlantısı (ana iş parçacığında) ----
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
                    controller.addListener(listener);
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

    private JSObject buildState(MediaController c) {
        JSObject s = new JSObject();
        long d = c.getDuration();
        MediaItem m = c.getCurrentMediaItem();
        s.put("playing", c.isPlaying());
        s.put("positionMs", Math.max(0, c.getCurrentPosition()));
        PcStreams.Entry pc = m == null ? null : PcStreams.get(m.mediaId);
        if (pc != null) s.put("pc", pcInfo(pc));
        s.put("durationMs", pc != null && pc.durationMs > 0 ? pc.durationMs : d == C.TIME_UNSET ? 0 : d);
        s.put("index", c.getCurrentMediaItemIndex());
        s.put("mediaId", m == null ? "" : m.mediaId);
        s.put("hasQueue", c.getMediaItemCount() > 0);
        s.put("shuffle", c.getShuffleModeEnabled());
        s.put("repeat", c.getRepeatMode()); // 0 kapalı, 1 tek şarkı, 2 liste (Player.REPEAT_MODE_*)
        s.put("speed", c.getPlaybackParameters().speed);
        s.put("sleepAt", sleepAt);
        return s;
    }

    /** Bilgisayardan akan şarkının künyesi: kütüphanede olmadığı için arayüz adını ve süresini buradan öğrenir. */
    private static JSObject pcInfo(PcStreams.Entry e) {
        JSObject o = new JSObject();
        o.put("id", e.id);
        o.put("title", e.title);
        o.put("artist", e.artist);
        o.put("durationMs", e.durationMs);
        return o;
    }

    private void emitState() {
        if (controller != null) notifyListeners("state", buildState(controller));
    }

    /** Etiketi eksik ya da bozuk ("NA") dosyalarda sanatçıyı "Sanatçı - Şarkı.ext" dosya adından alır. */
    static String fixArtist(String artist, String fileName) {
        boolean bad = artist == null || artist.isEmpty() || artist.equals("<unknown>") || artist.equals("NA");
        if (!bad) return artist;
        if (fileName != null) {
            int i = fileName.indexOf(" - ");
            if (i > 0) return fileName.substring(0, i).trim();
        }
        return "Bilinmeyen sanatçı";
    }

    // ---- Yerel kütüphane ----
    private String audioAlias() {
        return Build.VERSION.SDK_INT >= 33 ? "audio33" : "audioLegacy";
    }

    @PluginMethod
    public void scanLocal(PluginCall call) {
        if (getPermissionState(audioAlias()) == PermissionState.GRANTED) {
            doScan(call);
            return;
        }
        String[] aliases = Build.VERSION.SDK_INT >= 33 ? new String[] { audioAlias(), "notif" } : new String[] { audioAlias() };
        requestPermissionForAliases(aliases, call, "scanPerm");
    }

    @PermissionCallback
    private void scanPerm(PluginCall call) {
        if (getPermissionState(audioAlias()) == PermissionState.GRANTED) doScan(call);
        else call.reject("Ses dosyalarına erişim izni verilmedi", "PERMISSION_DENIED");
    }

    private void doScan(PluginCall call) {
        io.execute(() -> {
            List<JSObject> rows = new ArrayList<>();
            Uri base = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
            String[] cols = {
                MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE, MediaStore.Audio.Media.ARTIST,
                MediaStore.Audio.Media.ALBUM, MediaStore.Audio.Media.DURATION, MediaStore.Audio.Media.ALBUM_ID,
                Build.VERSION.SDK_INT >= 29 ? MediaStore.Audio.Media.RELATIVE_PATH : MediaStore.Audio.Media.DATA,
                MediaStore.Audio.Media.DATE_ADDED, MediaStore.Audio.Media.DISPLAY_NAME
            };
            String sel = MediaStore.Audio.Media.IS_MUSIC + " != 0 AND " + MediaStore.Audio.Media.DURATION + " >= 30000";
            if (Build.VERSION.SDK_INT >= 29) {
                // WhatsApp ses mesajları, çağrı ve ses kayıtları müzik değildir.
                for (String junk : new String[] { "WhatsApp", "Recordings", "Voice", "Call", "Ringtones", "Notifications", "Alarms" }) {
                    sel += " AND " + MediaStore.Audio.Media.RELATIVE_PATH + " NOT LIKE '%" + junk + "%'";
                }
            }
            try (Cursor c = getContext().getContentResolver().query(base, cols, sel, null, null)) {
                if (c != null) {
                    while (c.moveToNext()) {
                        long id = c.getLong(0);
                        JSObject t = new JSObject();
                        t.put("id", String.valueOf(id));
                        t.put("title", c.getString(1));
                        String artist = c.getString(2);
                        t.put("artist", fixArtist(artist, c.getString(8)));
                        t.put("album", c.getString(3));
                        t.put("durationMs", c.getLong(4));
                        t.put("albumId", c.getLong(5));
                        t.put("path", c.getString(6));
                        t.put("added", c.getLong(7)); // indirme sırası = playlist sırası
                        t.put("uri", ContentUris.withAppendedId(base, id).toString());
                        rows.add(t);
                    }
                }
            } catch (Exception e) {
                call.reject("Müzik taranamadı: " + e.getMessage());
                return;
            }
            final Collator tr = Collator.getInstance(new Locale("tr", "TR"));
            Collections.sort(rows, (a, b) -> tr.compare(a.optString("title"), b.optString("title")));
            JSArray out = new JSArray();
            for (JSObject r : rows) out.put(r);
            JSObject res = new JSObject();
            res.put("tracks", out);
            call.resolve(res);
        });
    }

    // ---- Oynatma ----
    /** Telefondaki şarkılar (id, title, artist, album, durationMs, uri); süzme ve sıralama scanLocal ile aynıdır. İzin yoksa null. */
    static List<JSONObject> scanRows(Context ctx) {
        String perm = Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
        if (ContextCompat.checkSelfPermission(ctx, perm) != android.content.pm.PackageManager.PERMISSION_GRANTED) return null;

        List<JSONObject> rows = new ArrayList<>();
        Uri base = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        String[] cols = {
            MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE, MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM, MediaStore.Audio.Media.DISPLAY_NAME, MediaStore.Audio.Media.DURATION
        };
        String sel = MediaStore.Audio.Media.IS_MUSIC + " != 0 AND " + MediaStore.Audio.Media.DURATION + " >= 30000";
        if (Build.VERSION.SDK_INT >= 29) {
            for (String junk : new String[] { "WhatsApp", "Recordings", "Voice", "Call", "Ringtones", "Notifications", "Alarms" }) {
                sel += " AND " + MediaStore.Audio.Media.RELATIVE_PATH + " NOT LIKE '%" + junk + "%'";
            }
        }
        try (Cursor c = ctx.getContentResolver().query(base, cols, sel, null, null)) {
            if (c == null) return null;
            while (c.moveToNext()) {
                long id = c.getLong(0);
                JSONObject t = new JSONObject();
                t.put("id", String.valueOf(id));
                t.put("title", c.getString(1) == null ? "" : c.getString(1));
                t.put("artist", fixArtist(c.getString(2), c.getString(4)));
                t.put("album", c.getString(3) == null ? "" : c.getString(3));
                t.put("durationMs", c.getLong(5));
                t.put("uri", ContentUris.withAppendedId(base, id).toString());
                rows.add(t);
            }
        } catch (Exception e) {
            return null;
        }
        final Collator tr = Collator.getInstance(new Locale("tr", "TR"));
        Collections.sort(rows, (a, b) -> tr.compare(a.optString("title"), b.optString("title")));
        return rows;
    }

    static MediaItem buildItem(JSONObject t) throws Exception {
        MediaMetadata.Builder md = new MediaMetadata.Builder()
            .setTitle(t.optString("title"))
            .setArtist(t.optString("artist"))
            .setAlbumTitle(t.optString("album"));
        // Kapak ArtLoader tarafından ses dosyasından okunur (eski albumart adresi Android 10+ ta çalışmaz).
        md.setArtworkUri(Uri.parse(t.getString("uri")));
        return new MediaItem.Builder()
            .setMediaId(t.optString("id"))
            .setUri(Uri.parse(t.getString("uri")))
            .setMediaMetadata(md.build())
            .build();
    }

    @PluginMethod
    public void setQueue(PluginCall call) {
        JSArray arr = call.getArray("tracks");
        int index = call.getInt("index", 0);
        long positionMs = call.getData().optLong("positionMs", 0);
        boolean play = Boolean.TRUE.equals(call.getBoolean("play", true));
        if (arr == null) {
            call.reject("tracks gerekli");
            return;
        }
        List<MediaItem> items = new ArrayList<>();
        try {
            for (int i = 0; i < arr.length(); i++) items.add(buildItem(arr.getJSONObject(i)));
        } catch (Exception e) {
            call.reject("Geçersiz şarkı listesi: " + e.getMessage());
            return;
        }
        if (items.isEmpty()) {
            call.reject("Liste boş");
            return;
        }
        withController(c -> {
            c.setMediaItems(items, Math.max(0, Math.min(index, items.size() - 1)), Math.max(0, positionMs));
            c.prepare();
            if (play) c.play();
            call.resolve();
        });
    }

    // ---- Kuyruk ----
    @PluginMethod
    public void getQueue(PluginCall call) {
        withController(c -> {
            JSArray ids = new JSArray();
            JSArray streamed = new JSArray();
            for (int i = 0; i < c.getMediaItemCount(); i++) {
                String id = c.getMediaItemAt(i).mediaId;
                ids.put(id);
                PcStreams.Entry pc = PcStreams.get(id);
                if (pc != null) streamed.put(pcInfo(pc));
            }
            JSObject r = new JSObject();
            r.put("ids", ids);
            r.put("pc", streamed);
            r.put("index", c.getCurrentMediaItemIndex());
            call.resolve(r);
        });
    }

    @PluginMethod
    public void skipTo(PluginCall call) {
        int index = call.getInt("index", 0);
        withController(c -> {
            if (index >= 0 && index < c.getMediaItemCount()) {
                c.seekToDefaultPosition(index);
                c.play();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void moveItem(PluginCall call) {
        int from = call.getInt("from", -1);
        int to = call.getInt("to", -1);
        withController(c -> {
            int n = c.getMediaItemCount();
            if (from >= 0 && to >= 0 && from < n && to < n) c.moveMediaItem(from, to);
            call.resolve();
        });
    }

    @PluginMethod
    public void removeItem(PluginCall call) {
        int index = call.getInt("index", -1);
        withController(c -> {
            if (index >= 0 && index < c.getMediaItemCount()) c.removeMediaItem(index);
            call.resolve();
        });
    }

    /** Kuyruğa ekler. next=true: çalanın hemen sonrasına; false: sona. Kuyruk boşsa tek şarkılık kuyruk kurar (çalmaz). */
    @PluginMethod
    public void addItem(PluginCall call) {
        JSObject t = call.getObject("track");
        boolean next = Boolean.TRUE.equals(call.getBoolean("next", false));
        if (t == null) {
            call.reject("track gerekli");
            return;
        }
        final MediaItem item;
        try {
            item = buildItem(t);
        } catch (Exception e) {
            call.reject("Geçersiz şarkı: " + e.getMessage());
            return;
        }
        withController(c -> {
            insertItem(c, item, next);
            call.resolve();
        });
    }

    /** addItem'in kuyruk mantığı; karşı cihazdan gelen queueAdd / queueNext komutları da bunu kullanır. */
    static void insertItem(MediaController c, MediaItem item, boolean next) {
        int n = c.getMediaItemCount();
        MediaItem entry = item;
        if (next) {
            // "Sıradaki" işareti: art arda eklenenler eklenme sırasıyla çalsın diye (a,b,c → a önce) aşağıda aranır
            android.os.Bundle ex = new android.os.Bundle();
            ex.putBoolean("vnext", true);
            entry = item.buildUpon().setMediaMetadata(item.mediaMetadata.buildUpon().setExtras(ex).build()).build();
        }
        if (n == 0) {
            c.setMediaItem(entry);
            c.prepare();
        } else if (next) {
            // çalanın hemen arkasındaki, daha önce "sıradaki" diye eklenmiş şarkıların sonuna eklenir
            int at = Math.min(n, c.getCurrentMediaItemIndex() + 1);
            while (at < n) {
                android.os.Bundle ex = c.getMediaItemAt(at).mediaMetadata.extras;
                if (ex == null || !ex.getBoolean("vnext", false)) break;
                at++;
            }
            c.addMediaItem(at, entry);
        } else {
            c.addMediaItem(n, entry);
        }
    }

    // ---- Çalma ayarları ----
    @PluginMethod
    public void setShuffle(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        withController(c -> { c.setShuffleModeEnabled(on); call.resolve(); });
    }

    @PluginMethod
    public void setRepeat(PluginCall call) {
        int mode = call.getInt("mode", 0);
        withController(c -> {
            c.setRepeatMode(mode == 1 ? Player.REPEAT_MODE_ONE : mode == 2 ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF);
            call.resolve();
        });
    }

    @PluginMethod
    public void setSpeed(PluginCall call) {
        float speed = call.getFloat("speed", 1f);
        withController(c -> { c.setPlaybackSpeed(Math.max(0.5f, Math.min(2f, speed))); call.resolve(); });
    }

    // ---- Ses görselleştirme: açıkken ~30 Hz "viz" olayı ----
    private boolean vizOn;
    private final Runnable vizTick = new Runnable() {
        @Override
        public void run() {
            if (!vizOn) return;
            boolean playing = controller != null && controller.isPlaying();
            VizProcessor.Snapshot s = VizProcessor.INSTANCE.take();
            if (playing) {
                JSObject o = new JSObject();
                JSArray b = new JSArray();
                for (float v : s.bands) b.put((Object) Double.valueOf(Math.round(v * 100) / 100.0));
                o.put("bands", b);
                o.put("level", s.level);
                o.put("stereo", s.stereo);
                o.put("beat", s.beat);
                o.put("strength", s.strength);
                o.put("bass", s.bass);
                o.put("lead", VizProcessor.INSTANCE.leadMs);
                notifyListeners("viz", o);
            }
            main.postDelayed(this, 25);
        }
    };

    /** AOD modu: yatay yönlendirme, ekran açık kalır, sistem çubukları gizlenir. Kapatınca hepsi eski haline döner. */
    @PluginMethod
    public void aod(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        android.app.Activity a = getActivity();
        if (a == null) {
            call.resolve();
            return;
        }
        a.runOnUiThread(() -> {
            try {
                a.setRequestedOrientation(on ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                android.view.Window w = a.getWindow();
                if (on) w.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else w.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                androidx.core.view.WindowInsetsControllerCompat c = new androidx.core.view.WindowInsetsControllerCompat(w, w.getDecorView());
                c.setSystemBarsBehavior(androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if (on) c.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars());
                else c.show(androidx.core.view.WindowInsetsCompat.Type.systemBars());
            } catch (Exception ignored) {
            }
            call.resolve();
        });
    }

    /** Ölçülen ses çıkış gecikmesi (ms); -1 = henüz ölçülmedi. */
    @PluginMethod
    public void vizLead(PluginCall call) {
        JSObject r = new JSObject();
        r.put("lead", VizProcessor.INSTANCE.leadMs);
        call.resolve(r);
    }

    /** Görselleştirmeyi aç/kapat: kapalıyken FFT hesaplanmaz. */
    @PluginMethod
    public void vizEnable(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        main.post(() -> {
            main.removeCallbacks(vizTick);
            vizOn = on;
            VizProcessor.INSTANCE.enabled = on;
            if (on) main.post(vizTick);
            call.resolve();
        });
    }

    /** Uyku zamanlayıcısı: minutes dakika sonra duraklatır; 0 iptal eder. Durumda "sleepAt" (epoch ms, 0 = kapalı) görünür. */
    @PluginMethod
    public void setSleep(PluginCall call) {
        int minutes = call.getInt("minutes", 0);
        main.post(() -> {
            if (sleepTask != null) main.removeCallbacks(sleepTask);
            sleepTask = null;
            sleepAt = 0;
            if (minutes > 0) {
                sleepAt = System.currentTimeMillis() + minutes * 60_000L;
                sleepTask = () -> {
                    sleepAt = 0;
                    sleepTask = null;
                    if (controller != null) controller.pause();
                    emitState();
                };
                main.postDelayed(sleepTask, minutes * 60_000L);
            }
            emitState();
            call.resolve();
        });
    }

    /** Cihazdan şarkı dosyalarını siler (kendi indirdiklerimiz; başkasının dosyası için sistem izni gerekir ve atlanır). */
    @PluginMethod
    public void deleteTracks(PluginCall call) {
        JSArray uris = call.getArray("uris");
        if (uris == null) {
            call.reject("uris gerekli");
            return;
        }
        io.execute(() -> {
            int n = 0;
            try {
                for (int i = 0; i < uris.length(); i++) {
                    try {
                        n += getContext().getContentResolver().delete(Uri.parse(uris.getString(i)), null, null);
                    } catch (SecurityException e) {
                        // bu dosyayı silme iznimiz yok; kalanlara devam
                    }
                }
            } catch (Exception e) {
                call.reject("Silinemedi: " + e.getMessage());
                return;
            }
            JSObject r = new JSObject();
            r.put("deleted", n);
            call.resolve(r);
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        withController(c -> {
            // Hata sonrası (ör. bilgisayara ulaşılamadı) oynatıcı boşta bekler: kaldığı yerden yeniden dene.
            if (c.getPlaybackState() == Player.STATE_IDLE && c.getMediaItemCount() > 0) c.prepare();
            c.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(c -> { c.pause(); call.resolve(); });
    }

    @PluginMethod
    public void next(PluginCall call) {
        withController(c -> { c.seekToNextMediaItem(); call.resolve(); });
    }

    @PluginMethod
    public void previous(PluginCall call) {
        // Standart davranış: ilk saniyelerden sonra başa sarar, öncesinde önceki şarkıya geçer.
        withController(c -> { c.seekToPrevious(); call.resolve(); });
    }

    @PluginMethod
    public void seek(PluginCall call) {
        double ms = call.getDouble("positionMs", 0.0);
        withController(c -> { c.seekTo((long) ms); call.resolve(); });
    }

    /** Şarkı sonu yumuşak geçiş süresi (sn, 0 = kapalı). Servis değeri doğrudan tercihlerden okur. */
    @PluginMethod
    public void setFade(PluginCall call) {
        int sec = Math.max(0, Math.min(30, call.getInt("seconds", 0)));
        getContext().getSharedPreferences("viola", Context.MODE_PRIVATE).edit().putInt("fadeSec", sec).apply();
        call.resolve();
    }

    private JSObject controlState() {
        android.content.SharedPreferences p = getContext().getSharedPreferences(ControlReceiver.PREFS, Context.MODE_PRIVATE);
        JSObject r = new JSObject();
        r.put("enabled", p.getBoolean("enabled", false));
        r.put("paired", p.getString("token", null) != null);
        return r;
    }

    @PluginMethod
    public void getControl(PluginCall call) {
        call.resolve(controlState());
    }

    @PluginMethod
    public void setControl(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getContext().getSharedPreferences(ControlReceiver.PREFS, Context.MODE_PRIVATE).edit().putBoolean("enabled", on).apply();
        call.resolve(controlState());
    }

    @PluginMethod
    public void resetControl(PluginCall call) {
        getContext().getSharedPreferences(ControlReceiver.PREFS, Context.MODE_PRIVATE).edit()
            .remove("token").putBoolean("enabled", false).apply();
        call.resolve(controlState());
    }

    @PluginMethod
    public void setNormalize(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        getContext().getSharedPreferences("viola", Context.MODE_PRIVATE).edit().putBoolean("normOn", on).apply();
        call.resolve();
    }

    @PluginMethod
    public void setBooster(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        withController(c -> {
            Bundle args = new Bundle();
            args.putBoolean("enabled", enabled);
            c.sendCustomCommand(new SessionCommand(PlaybackService.ACTION_BOOSTER, Bundle.EMPTY), args);
            call.resolve();
        });
    }

    /** Albüm kapağı: önce dosyaya gömülü resim, yoksa MediaStore küçük resmi. Baskın tonla birlikte döner. */
    @PluginMethod
    public void getCover(PluginCall call) {
        final String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("uri gerekli");
            return;
        }
        io.execute(() -> {
            try {
                Uri uri = Uri.parse(uriStr);
                final int max = Math.max(48, Math.min(1000, call.getInt("size", 600)));
                Bitmap bmp = null;
                if (PcStreams.isPc(uri)) {
                    byte[] jpeg = PcStreams.cover(getContext(), PcStreams.idOf(uri));
                    if (jpeg != null) bmp = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
                    if (bmp == null) {
                        call.resolve(new JSObject());
                        return;
                    }
                }
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                if (bmp == null) try {
                    mmr.setDataSource(getContext(), uri);
                    byte[] pic = mmr.getEmbeddedPicture();
                    if (pic != null) {
                        // Listedeki küçük kapaklar için tam boy çözme yerine örnekleyerek çöz (bellek + hız).
                        BitmapFactory.Options o = new BitmapFactory.Options();
                        o.inJustDecodeBounds = true;
                        BitmapFactory.decodeByteArray(pic, 0, pic.length, o);
                        o.inSampleSize = 1;
                        while (Math.max(o.outWidth, o.outHeight) / (o.inSampleSize * 2) >= max) o.inSampleSize *= 2;
                        o.inJustDecodeBounds = false;
                        bmp = BitmapFactory.decodeByteArray(pic, 0, pic.length, o);
                    }
                } catch (Exception ignored) {
                } finally {
                    try { mmr.release(); } catch (Exception ignored) { }
                }
                if (bmp == null && Build.VERSION.SDK_INT >= 29) {
                    try {
                        bmp = getContext().getContentResolver().loadThumbnail(uri, new Size(max, max), null);
                    } catch (Exception ignored) {
                    }
                }
                if (bmp == null) {
                    call.resolve(new JSObject());
                    return;
                }
                float k = Math.min(1f, max / (float) Math.max(bmp.getWidth(), bmp.getHeight()));
                Bitmap sized = k < 1f ? Bitmap.createScaledBitmap(bmp, Math.round(bmp.getWidth() * k), Math.round(bmp.getHeight() * k), true) : bmp;
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                sized.compress(Bitmap.CompressFormat.JPEG, 86, bos);
                JSObject r = new JSObject();
                r.put("cover", "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                r.put("color", dominant(sized));
                if (sized != bmp) sized.recycle();
                bmp.recycle();
                call.resolve(r);
            } catch (Throwable t) {
                call.resolve(new JSObject());
            }
        });
    }

    /** Canlı (doygun, orta parlak) pikselleri öne çıkaran ağırlıklı ortalama; koyu arayüze uyacak şekilde sınırlanır. */
    private static String dominant(Bitmap src) {
        Bitmap b = Bitmap.createScaledBitmap(src, 32, 32, true);
        double r = 0, g = 0, bl = 0, wsum = 0;
        float[] hsv = new float[3];
        for (int y = 0; y < 32; y++) {
            for (int x = 0; x < 32; x++) {
                int px = b.getPixel(x, y);
                Color.colorToHSV(px, hsv);
                double w = 0.05 + hsv[1] * hsv[2] * (hsv[2] > 0.15 ? 1 : 0.2);
                r += Color.red(px) * w;
                g += Color.green(px) * w;
                bl += Color.blue(px) * w;
                wsum += w;
            }
        }
        int avg = Color.rgb((int) (r / wsum), (int) (g / wsum), (int) (bl / wsum));
        Color.colorToHSV(avg, hsv);
        hsv[1] = Math.max(hsv[1], Math.min(0.55f, hsv[1] + 0.12f));
        hsv[2] = Math.max(0.38f, Math.min(0.72f, hsv[2]));
        int out = Color.HSVToColor(hsv);
        return String.format("#%06x", out & 0xFFFFFF);
    }

    @PluginMethod
    public void getState(PluginCall call) {
        withController(c -> call.resolve(buildState(c)));
    }
}
