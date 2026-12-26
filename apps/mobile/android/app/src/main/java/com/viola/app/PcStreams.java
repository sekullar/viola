package com.viola.app;

import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Bilgisayardan akan geçici şarkılar (PRESENCE_SPEC.md bölüm 9). Komutla gelen künye ve jeton yalnız bellekte durur; şarkı
 * MediaStore'a, kütüphaneye ya da eşitleme verisine yazılmaz. Kuyruktaki adres değişmezdir (violapc://track/kimlik): gerçek
 * adres her açılışta buradan bulunur, jetonun süresi dolmuşsa bilgisayardan yenisi istenir.
 */
final class PcStreams {
    private static final String SCHEME = "violapc";
    private static final int MAX_ENTRIES = 1000;
    private static final int MAX_COVER = 2 * 1024 * 1024;

    static final class Entry {
        final String id;
        final String key;
        final String title;
        final String artist;
        final long durationMs;
        volatile String token;
        volatile List<String> bases = Collections.emptyList();

        Entry(String key, String title, String artist, long durationMs) {
            this.id = idFor(key);
            this.key = key;
            this.title = title;
            this.artist = artist;
            this.durationMs = durationMs;
        }
    }

    /** Yeniden denemenin yararı olmayan hata; ExoPlayer FileNotFoundException'ı yeniden denemez. */
    static final class Refused extends FileNotFoundException {
        final String code;

        Refused(String code) {
            super(code);
            this.code = code;
        }
    }

    private static final Map<String, Entry> entries = new LinkedHashMap<String, Entry>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, PcStreams.Entry> e) {
            return size() > MAX_ENTRIES;
        }
    };

    private PcStreams() {}

    // ---------------------------------------------------------------- kimlik ve künye

    private static String idFor(String key) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(StreamCachePlan.PREFIX);
            for (int i = 0; i < 16; i++) sb.append(String.format("%02x", h[i] & 0xff));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static boolean isPc(Uri uri) {
        return uri != null && SCHEME.equals(uri.getScheme());
    }

    static String idOf(Uri uri) {
        return StreamCachePlan.PREFIX + uri.getLastPathSegment();
    }

    /** Akış şarkısının künyesi; akış şarkısı değilse ya da bilinmiyorsa null. */
    static Entry get(String mediaId) {
        if (!StreamCachePlan.isPc(mediaId)) return null;
        synchronized (entries) {
            return entries.get(mediaId);
        }
    }

    private static MediaItem item(Entry e) {
        Uri uri = Uri.parse(SCHEME + "://track/" + e.id.substring(StreamCachePlan.PREFIX.length()));
        return new MediaItem.Builder()
            .setMediaId(e.id)
            .setUri(uri)
            .setMediaMetadata(new MediaMetadata.Builder().setTitle(e.title).setArtist(e.artist).setArtworkUri(uri).build())
            .build();
    }

    // ---------------------------------------------------------------- kurallar

    /** Yalnız Phoneix yerel ağdan ve ölçüsüz bağlıyken; bilinmeyen durum "hayır" sayılır. */
    private static boolean onLan(Context ctx) {
        Bundle r = PhoneixBridge.call(ctx, "status", PhoneixBridge.extras(null, false));
        return r != null && r.getBoolean("pcOnline", false) && "lan".equals(r.getString("via")) && !r.getBoolean("metered", true);
    }

    /** Uzaktan ya da mobil veriyle bağlı. Kısa kopmada (offline) false döner: bağlantı yeniden denenir. */
    private static boolean remoteOrMetered(Context ctx) {
        Bundle r = PhoneixBridge.call(ctx, "status", PhoneixBridge.extras(null, false));
        return r != null && ("tailscale".equals(r.getString("via")) || r.getBoolean("metered", false));
    }

    /** Komut `stream` alanı taşıyor ama akış kullanılamıyorsa hata kodu; sorun yoksa null. */
    static String refusal(Context ctx, JSONObject cmd) {
        if (cmd.optJSONObject("stream") == null) return null;
        if (!PhoneixBridge.isPcStreamEnabled(ctx)) return "streamdisabled";
        return onLan(ctx) ? null : "streamlan";
    }

    /** Komuttaki akış şarkıları: anahtar → kuyruk öğesi. Akış kapalıysa boş (kuyruktaki eksikler atlanır). */
    static Map<String, MediaItem> accept(Context ctx, JSONObject cmd) {
        List<JSONObject> infos = new ArrayList<>();
        if (cmd.optJSONObject("stream") != null) infos.add(cmd.optJSONObject("stream"));
        JSONArray more = cmd.optJSONArray("streams");
        for (int i = 0; more != null && i < Math.min(more.length(), MAX_ENTRIES / 2); i++) {
            if (more.optJSONObject(i) != null) infos.add(more.optJSONObject(i));
        }
        Map<String, MediaItem> out = new HashMap<>();
        if (infos.isEmpty() || !PhoneixBridge.isPcStreamEnabled(ctx) || !onLan(ctx)) return out;
        for (JSONObject o : infos) {
            String title = o.optString("title", ""), artist = o.optString("artist", "");
            if (title.isEmpty() && artist.isEmpty()) continue;
            Entry fresh = new Entry(PresenceSender.trackKey(artist, title), title, artist, Math.max(0, o.optLong("durationMs", 0)));
            synchronized (entries) {
                Entry known = entries.get(fresh.id);
                if (known != null) fresh = known;
                else entries.put(fresh.id, fresh);
            }
            setAddress(fresh, o);
            out.put(fresh.key, item(fresh));
        }
        return out;
    }

    private static boolean setAddress(Entry e, JSONObject o) {
        String url = o.optString("url", "");
        String base = PcHttp.baseOf(url), token = PcHttp.tokenOf(url);
        if (base == null || token == null) return false;
        List<String> bases = new ArrayList<>();
        bases.add(base);
        JSONArray alts = o.optJSONArray("alts");
        for (int i = 0; alts != null && i < Math.min(alts.length(), 4); i++) {
            String alt = PcHttp.baseOf(alts.optString(i, ""));
            if (alt != null && !bases.contains(alt)) bases.add(alt);
        }
        e.bases = bases;
        e.token = token;
        return true;
    }

    // ---------------------------------------------------------------- okuma (arka plan iş parçacıklarında)

    /** Şarkıyı `from` baytından ister. 200, 206 ya da 416 yanıtı döner; jeton geçersizse bir kez yenilenir. */
    static PcHttp.Response open(Context ctx, String id, boolean cover, long from, long to) throws IOException {
        Entry e = get(id);
        if (e == null) throw new Refused("streamfile");
        if (!PhoneixBridge.isPcStreamEnabled(ctx)) throw new Refused("streamdisabled");
        if (remoteOrMetered(ctx)) throw new Refused("streamlan");
        IOException last = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            String token = e.token;
            if (token == null || attempt > 0) {
                refresh(ctx, e, token);
                token = e.token;
            }
            for (String base : e.bases) {
                PcHttp.Response r;
                try {
                    r = PcHttp.get(base, (cover ? "/viola/cover/" : "/viola/stream/") + token, from, to);
                } catch (IOException x) {
                    last = x; // bu adrese ulaşılamadı: sıradaki
                    continue;
                }
                if (r.status == 200 || r.status == 206 || r.status == 416) {
                    if (!base.equals(e.bases.get(0))) promote(e, base);
                    return r;
                }
                r.close();
                if (r.status == 404) throw new Refused("streamfile");
                last = new IOException("HTTP " + r.status);
                if (r.status == 403) break; // jetonun süresi dolmuş
            }
        }
        throw last != null ? last : new IOException("Bilgisayara ulaşılamadı");
    }

    private static void promote(Entry e, String base) {
        List<String> bases = new ArrayList<>(e.bases);
        bases.remove(base);
        bases.add(0, base);
        e.bases = bases;
    }

    /** Bilgisayardan yeni jeton ister; bu arada başka bir iş parçacığı yenilediyse bir şey yapmaz. */
    private static void refresh(Context ctx, Entry e, String seen) throws IOException {
        synchronized (e) {
            if (e.token != null && !e.token.equals(seen)) return;
            String token = PhoneixBridge.ensureToken(ctx);
            Bundle r = null;
            JSONObject reply;
            try {
                String cmd = new JSONObject().put("type", "cmd").put("action", "stream").put("keys", new JSONArray().put(e.key)).toString();
                if (token != null) r = PhoneixBridge.request(ctx, token, cmd, 8000);
                if (r == null || !r.getBoolean("ok", false)) throw new IOException("Bilgisayara ulaşılamadı");
                reply = new JSONObject(r.getString("data", "{}"));
            } catch (org.json.JSONException x) {
                throw new IOException("Geçersiz yanıt", x);
            }
            if (!reply.optBoolean("ok", false)) {
                String code = reply.optString("error", "failed");
                if ("busy".equals(code) || "failed".equals(code)) throw new IOException(code);
                throw new Refused("notfound".equals(code) ? "streamfile" : code);
            }
            JSONArray streams = reply.optJSONArray("streams");
            JSONObject info = streams == null ? null : streams.optJSONObject(0);
            if (info == null || !setAddress(e, info)) throw new Refused("streamfile");
        }
    }

    /** Kapak (JPEG); önbellekte yoksa bilgisayardan alınır. Kapak yoksa ya da ulaşılamazsa null. */
    static byte[] cover(Context ctx, String id) {
        File file = new File(PcPreloader.dir(ctx), PcPreloader.name(id) + ".jpg");
        try {
            if (file.isFile()) {
                try (InputStream in = new FileInputStream(file)) {
                    return readAll(in);
                }
            }
            try (PcHttp.Response r = open(ctx, id, true, 0, -1)) {
                byte[] jpeg = readAll(r.in);
                if (jpeg.length == 0 || (r.length >= 0 && r.length != jpeg.length)) return null;
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(jpeg);
                }
                return jpeg;
            }
        } catch (IOException e) {
            return null;
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        for (int n; (n = in.read(buf)) > 0; ) {
            out.write(buf, 0, n);
            if (out.size() > MAX_COVER) throw new IOException("Kapak çok büyük");
        }
        return out.toByteArray();
    }

    /** Oynatıcı hatasının arayüze bildirilecek kodu (remote/logic.ts peerErrorText). */
    static String errorCode(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) if (t instanceof Refused) return ((Refused) t).code;
        return "pcoffline";
    }
}
