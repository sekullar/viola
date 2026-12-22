package com.viola.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.google.common.util.concurrent.ListenableFuture;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Dış uygulamanın (Sentinel) Viola'yı komutla yönetmesi için tek giriş noktası.
 * Sözleşme: açık yayın (com.viola.app/.ControlReceiver, action com.viola.app.action.COMMAND), tüm extra'lar String.
 * Yetki: Ayarlar'daki "Dış kontrol" anahtarı + eşleştirmede üretilen token. Eşleştirme kullanıcı onayıyla (bildirim düğmesi) yapılır.
 * Sonuç: resultAction ile yalnızca Sentinel paketine gönderilir.
 */
public class ControlReceiver extends BroadcastReceiver {
    static final String SENTINEL = "com.sekullar.sentinel";
    static final String PREFS = "viola_ctl";
    static final String ACTION_COMMAND = "com.viola.app.action.COMMAND";
    private static final String CHANNEL = "viola_control";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    @Override
    public void onReceive(Context ctx, Intent in) {
        if (!ACTION_COMMAND.equals(in.getAction())) return;
        final Context app = ctx.getApplicationContext();
        final String cmd = str(in, "cmd");
        final String reqId = str(in, "requestId");
        final String resAct = str(in, "resultAction");
        if (cmd == null || resAct == null || !resAct.startsWith(SENTINEL + ".")) return;
        // Yayında gönderen kimliği yalnızca gönderen paylaşırsa gelir; gelirse Sentinel olmak zorunda.
        if (Build.VERSION.SDK_INT >= 34) {
            String from = getSentFromPackage();
            if (from != null && !SENTINEL.equals(from)) return;
        }
        final PendingResult pr = goAsync();
        final Reply r = new Reply(app, resAct, reqId, pr);
        handle(app, cmd, in, r);
    }

    /** Receiver ve ControlActivity ortak komut işleyicisi. */
    static void handle(Context app, String cmd, Intent in, Reply r) {
        android.util.Log.i("ViolaCtl", "komut: " + cmd);
        if ("pair".equals(cmd)) {
            pair(app, r);
            return;
        }
        SharedPreferences p = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!p.getBoolean("enabled", false)) {
            r.fail("disabled");
            return;
        }
        String saved = p.getString("token", null);
        String given = str(in, "token");
        if (saved == null || given == null || !constEq(saved, given)) {
            r.fail("bad_token");
            return;
        }
        final String query = str(in, "query");
        final String playlist = str(in, "playlist");
        try {
            switch (cmd) {
                case "play":
                    play(app, query, playlist, r);
                    break;
                case "search":
                    search(app, query, r);
                    break;
                case "lists":
                    lists(app, r);
                    break;
                case "pause":
                case "resume":
                case "next":
                case "previous":
                case "now":
                    transport(app, cmd, r);
                    break;
                default:
                    r.fail("failed");
            }
        } catch (Exception e) {
            android.util.Log.w("ViolaCtl", "hata", e);
            r.fail("failed");
        }
    }

    // ---- Eşleştirme ----
    private static void pair(Context app, Reply r) {
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || !nm.areNotificationsEnabled()) {
            r.fail("no_permission");
            return;
        }
        app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("pairReq", r.requestId == null ? "" : r.requestId)
            .putString("pairAct", r.action)
            .putLong("pairAt", System.currentTimeMillis())
            .apply();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Dış kontrol izni", NotificationManager.IMPORTANCE_HIGH);
            nm.createNotificationChannel(ch);
        }
        PendingIntent open = PendingIntent.getActivity(app, 0,
            new Intent(app, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(app, CHANNEL) : new Notification.Builder(app);
        b.setSmallIcon(R.drawable.ic_mic)
            .setContentTitle("Sentinel müzik kontrolü istiyor")
            .setContentText("Sentinel'in Viola'yı yönetmesine izin verilsin mi?")
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_CALL)
            .addAction(new Notification.Action.Builder(null, "İzin ver", decision(app, true)).build())
            .addAction(new Notification.Action.Builder(null, "Reddet", decision(app, false)).build());
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH);
        if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(90_000);
        nm.notify(7001, b.build());
        if (r.pr != null) r.pr.finish(); // sonuç kullanıcı karar verince ControlDecisionReceiver'dan gider
    }

    private static PendingIntent decision(Context app, boolean allow) {
        Intent i = new Intent(app, ControlDecisionReceiver.class).setAction("com.viola.app.action.PAIR_DECISION").putExtra("allow", allow);
        return PendingIntent.getBroadcast(app, allow ? 1 : 2, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static String newToken() {
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    // ---- Komutlar ----
    private static void transport(Context app, String cmd, Reply r) {
        withController(app, r, c -> {
            if ("pause".equals(cmd)) c.pause();
            else if ("resume".equals(cmd)) c.play();
            else if ("next".equals(cmd)) {
                if (c.hasNextMediaItem()) c.seekToNextMediaItem();
                c.play();
            } else if ("previous".equals(cmd)) {
                c.seekToPreviousMediaItem();
                c.play();
            }
            MediaItem m = c.getCurrentMediaItem();
            boolean playing = c.getPlayWhenReady() && c.getPlaybackState() != Player.STATE_IDLE && c.getPlaybackState() != Player.STATE_ENDED;
            String status = playing ? "playing" : (c.getMediaItemCount() > 0 ? "paused" : "idle");
            r.ok()
                .put("status", status)
                .put("title", m == null ? "" : String.valueOf(m.mediaMetadata.title == null ? "" : m.mediaMetadata.title))
                .put("artist", m == null ? "" : String.valueOf(m.mediaMetadata.artist == null ? "" : m.mediaMetadata.artist))
                .send();
        });
    }

    private static void lists(Context app, Reply r) {
        IO.execute(() -> {
            if (!hasAudioPermission(app)) {
                r.fail("no_permission");
                return;
            }
            Set<String> names = new LinkedHashSet<>();
            List<Track> all = loadAll(app);
            Collections.sort(all, (a, b) -> a.folder.compareTo(b.folder));
            for (Track t : all) if (!t.folder.isEmpty()) names.add(t.folder);
            r.ok().put("lists", new JSONArray(names).toString()).send();
        });
    }

    private static void search(Context app, String query, Reply r) {
        IO.execute(() -> {
            if (!hasAudioPermission(app)) {
                r.fail("no_permission");
                return;
            }
            List<Track> hits = match(loadAll(app), query);
            if (hits.isEmpty()) {
                r.fail("not_found");
                return;
            }
            JSONArray arr = new JSONArray();
            try {
                for (int i = 0; i < Math.min(5, hits.size()); i++) {
                    arr.put(new JSONObject().put("title", hits.get(i).title).put("artist", hits.get(i).artist));
                }
            } catch (Exception ignored) {
            }
            r.ok().put("matches", arr.toString()).put("count", String.valueOf(hits.size())).send();
        });
    }

    private static void play(Context app, String query, String playlist, Reply r) {
        IO.execute(() -> {
            if (!hasAudioPermission(app)) {
                r.fail("no_permission");
                return;
            }
            List<Track> queue;
            boolean hasQ = query != null && !query.trim().isEmpty();
            boolean hasPl = playlist != null && !playlist.trim().isEmpty();
            if (hasQ || hasPl) {
                List<Track> all = loadAll(app);
                if (hasPl) {
                    String want = fold(playlist.trim());
                    int k = want.indexOf("indirilenler/");
                    if (k >= 0) want = want.substring(k + 13);
                    while (want.endsWith("/")) want = want.substring(0, want.length() - 1);
                    List<Track> exact = new ArrayList<>(), part = new ArrayList<>();
                    for (Track t : all) {
                        if (t.folder.isEmpty()) continue;
                        String f = fold(t.folder);
                        if (f.equals(want)) exact.add(t);
                        else if (f.contains(want)) part.add(t);
                    }
                    queue = exact.isEmpty() ? part : exact;
                    Collections.sort(queue, (a, b) -> Long.compare(a.added, b.added)); // indirme sırası = liste sırası
                    if (hasQ) queue = match(queue, query);
                } else {
                    queue = match(all, query);
                }
                if (queue.isEmpty()) {
                    r.fail("not_found");
                    return;
                }
                if (queue.size() > 300) queue = new ArrayList<>(queue.subList(0, 300));
            } else {
                queue = null; // son kuyruk ya da rastgele
            }
            final List<Track> q = queue;
            final List<Track> shuffled;
            if (q == null) {
                List<Track> all = loadAll(app);
                Collections.shuffle(all);
                shuffled = new ArrayList<>(all.subList(0, Math.min(100, all.size())));
            } else {
                shuffled = null;
            }
            withController(app, r, c -> {
                if (q == null && c.getMediaItemCount() > 0) {
                    c.prepare();
                    c.play();
                    MediaItem m = c.getCurrentMediaItem();
                    r.ok().put("status", "playing")
                        .put("title", m == null || m.mediaMetadata.title == null ? "" : m.mediaMetadata.title.toString())
                        .put("artist", m == null || m.mediaMetadata.artist == null ? "" : m.mediaMetadata.artist.toString())
                        .put("count", String.valueOf(c.getMediaItemCount())).send();
                    return;
                }
                List<Track> src = q != null ? q : shuffled;
                if (src == null || src.isEmpty()) {
                    r.fail("not_found");
                    return;
                }
                List<MediaItem> items = new ArrayList<>();
                for (Track t : src) items.add(t.item());
                c.setMediaItems(items, 0, 0);
                c.prepare();
                c.play();
                r.ok().put("status", "playing").put("title", src.get(0).title).put("artist", src.get(0).artist)
                    .put("count", String.valueOf(src.size())).send();
            });
        });
    }

    // ---- Kütüphane ----
    private static boolean hasAudioPermission(Context c) {
        String p = Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
        return ContextCompat.checkSelfPermission(c, p) == PackageManager.PERMISSION_GRANTED;
    }

    static class Track {
        String id, title, artist, album, uri, folder = "";
        long added;
        String hay, ftitle, fartist;

        MediaItem item() {
            MediaMetadata md = new MediaMetadata.Builder().setTitle(title).setArtist(artist).setAlbumTitle(album)
                .setArtworkUri(Uri.parse(uri)).build();
            return new MediaItem.Builder().setMediaId(id).setUri(Uri.parse(uri)).setMediaMetadata(md).build();
        }
    }

    private static List<Track> loadAll(Context ctx) {
        List<Track> out = new ArrayList<>();
        Uri base = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        String pathCol = Build.VERSION.SDK_INT >= 29 ? MediaStore.Audio.Media.RELATIVE_PATH : MediaStore.Audio.Media.DATA;
        String[] cols = { MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE, MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM, pathCol, MediaStore.Audio.Media.DATE_ADDED, MediaStore.Audio.Media.DISPLAY_NAME };
        String sel = MediaStore.Audio.Media.IS_MUSIC + " != 0 AND " + MediaStore.Audio.Media.DURATION + " >= 30000";
        if (Build.VERSION.SDK_INT >= 29) {
            for (String junk : new String[] { "WhatsApp", "Recordings", "Voice", "Call", "Ringtones", "Notifications", "Alarms" }) {
                sel += " AND " + MediaStore.Audio.Media.RELATIVE_PATH + " NOT LIKE '%" + junk + "%'";
            }
        }
        try (Cursor c = ctx.getContentResolver().query(base, cols, sel, null, null)) {
            if (c == null) return out;
            while (c.moveToNext()) {
                Track t = new Track();
                long id = c.getLong(0);
                t.id = String.valueOf(id);
                t.title = c.getString(1) == null ? "" : c.getString(1);
                t.artist = ViolaPlayerPlugin.fixArtist(c.getString(2), c.getString(6));
                t.album = c.getString(3);
                String path = c.getString(4) == null ? "" : c.getString(4);
                t.added = c.getLong(5);
                t.uri = ContentUris.withAppendedId(base, id).toString();
                String fp = fold(path);
                int k = fp.indexOf("indirilenler/");
                if (k >= 0) {
                    String rest = path.substring(k + 13); // fold uzunluğu korur
                    int e = rest.indexOf('/');
                    t.folder = e >= 0 ? rest.substring(0, e) : rest;
                }
                t.ftitle = fold(t.title);
                t.fartist = fold(t.artist);
                t.hay = t.ftitle + " " + t.fartist;
                out.add(t);
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    /** Sorgudaki tüm sözcükleri (başlık+sanatçıda) içeren şarkılar; en iyi eşleşme katmanı önde. */
    private static List<Track> match(List<Track> all, String query) {
        List<Track> hits = new ArrayList<>();
        if (query == null) return hits;
        String q = fold(query).trim().replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
        if (q.isEmpty()) return hits;
        String[] words = q.split(" ");
        final java.util.Map<Track, Integer> score = new java.util.HashMap<>();
        for (Track t : all) {
            boolean ok = true;
            for (String w : words) {
                if (!t.hay.contains(w)) {
                    ok = false;
                    break;
                }
            }
            if (!ok) continue;
            String ti = t.ftitle.replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
            int s;
            if (ti.equals(q)) s = 100;
            else if (ti.startsWith(q)) s = 60;
            else if (ti.contains(q)) s = 40;
            else if (t.fartist.contains(q)) s = 30;
            else s = 10;
            score.put(t, s);
            hits.add(t);
        }
        Collections.sort(hits, (a, b) -> {
            int d = score.get(b) - score.get(a);
            return d != 0 ? d : a.ftitle.compareTo(b.ftitle);
        });
        if (!hits.isEmpty()) {
            int top = score.get(hits.get(0));
            if (top >= 40) { // başlık eşleşmesi: yalnızca en iyi katman
                List<Track> best = new ArrayList<>();
                for (Track t : hits) if (score.get(t) == top) best.add(t);
                return best;
            }
        }
        return hits;
    }

    /** Türkçe harfleri ve büyük/küçük farkını yok sayar; uzunluk korunur. */
    static String fold(String s) {
        StringBuilder b = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case 'İ': case 'I': case 'ı': case 'î': case 'Î': c = 'i'; break;
                case 'Ş': case 'ş': c = 's'; break;
                case 'Ğ': case 'ğ': c = 'g'; break;
                case 'Ü': case 'ü': case 'û': case 'Û': c = 'u'; break;
                case 'Ö': case 'ö': c = 'o'; break;
                case 'Ç': case 'ç': c = 'c'; break;
                case 'â': case 'Â': c = 'a'; break;
                default: c = Character.toLowerCase(c);
            }
            b.append(c);
        }
        return b.toString();
    }

    // ---- Oynatıcı bağlantısı ----
    private static void withController(Context app, Reply r, Consumer<MediaController> action) {
        MAIN.post(() -> {
            try {
                SessionToken token = new SessionToken(app, new ComponentName(app, PlaybackService.class));
                ListenableFuture<MediaController> f = new MediaController.Builder(app, token).buildAsync();
                f.addListener(() -> {
                    try {
                        MediaController c = f.get();
                        action.accept(c);
                        MAIN.postDelayed(() -> MediaController.releaseFuture(f), 800);
                    } catch (Exception e) {
                        r.fail("failed");
                    }
                }, ContextCompat.getMainExecutor(app));
            } catch (Exception e) {
                r.fail("failed");
            }
        });
    }

    // ---- Yardımcılar ----
    private static String str(Intent in, String k) {
        String v = in.getStringExtra(k);
        return v == null || v.isEmpty() ? null : v;
    }

    private static boolean constEq(String a, String b) {
        return java.security.MessageDigest.isEqual(a.getBytes(), b.getBytes());
    }

    /** Sentinel'e yalnızca paket adıyla sınırlı sonuç yayını. */
    static class Reply {
        final Context ctx;
        final String action, requestId;
        final PendingResult pr;
        private final Intent out = new Intent();
        private boolean done;
        Runnable onDone;

        Reply(Context ctx, String action, String requestId, PendingResult pr) {
            this.ctx = ctx;
            this.action = action;
            this.requestId = requestId;
            this.pr = pr;
            out.setAction(action).setPackage(SENTINEL);
            if (requestId != null) out.putExtra("requestId", requestId);
        }

        Reply ok() {
            out.putExtra("ok", "true");
            return this;
        }

        Reply put(String k, String v) {
            out.putExtra(k, v);
            return this;
        }

        void fail(String reason) {
            out.putExtra("ok", "false").putExtra("reason", reason);
            send();
        }

        synchronized void send() {
            if (done) return;
            done = true;
            android.util.Log.i("ViolaCtl", "sonuç: ok=" + out.getStringExtra("ok") + " reason=" + out.getStringExtra("reason") + " count=" + out.getStringExtra("count"));
            if (onDone != null) MAIN.postDelayed(onDone, 2500);
            try {
                ctx.sendBroadcast(out);
            } catch (Exception ignored) {
            }
            if (pr != null) {
                try {
                    pr.finish();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
