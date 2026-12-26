package com.viola.app;

import android.content.Context;
import android.os.SystemClock;
import androidx.media3.common.MediaItem;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.CRC32;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Telefonun kütüphanesinin karşı cihaza açılan yüzü (PRESENCE_SPEC.md bölüm 4): "library" sorgusunu sayfa sayfa yanıtlar ve
 * şarkı anahtarlarını (trackKey) çalınabilir öğelere çevirir. Arayüz kapalıyken de çalışır.
 */
final class LibraryShare {
    private static final int PAGE = 800;
    /** Art arda gelen sayfa ve komutlarda MediaStore yeniden taranmasın. */
    private static final long CACHE_MS = 30_000L;

    private static final class Snapshot {
        final List<JSONObject> rows;
        final Map<String, JSONObject> byKey = new HashMap<>();
        final String rev;
        final long at = SystemClock.elapsedRealtime();

        Snapshot(List<JSONObject> rows) {
            this.rows = rows;
            CRC32 crc = new CRC32();
            for (JSONObject r : rows) {
                String key = PresenceSender.trackKey(r.optString("artist"), r.optString("title"));
                if (!byKey.containsKey(key)) byKey.put(key, r);
                String line = r.optString("artist") + '\u0001' + r.optString("title") + '\u0001' + seconds(r) + '\u0002';
                crc.update(line.getBytes(StandardCharsets.UTF_8));
            }
            rev = rows.size() + "-" + Long.toString(crc.getValue(), 36);
        }
    }

    private static Snapshot cache;

    private LibraryShare() {}

    private static long seconds(JSONObject row) {
        return Math.round(row.optLong("durationMs", 0L) / 1000.0);
    }

    /** Kütüphane; müzik izni yoksa ya da okunamadıysa null. */
    private static synchronized Snapshot snapshot(Context ctx, boolean fresh) {
        if (!fresh && cache != null && SystemClock.elapsedRealtime() - cache.at < CACHE_MS) return cache;
        List<JSONObject> rows = ViolaPlayerPlugin.scanRows(ctx);
        if (rows == null) return null;
        cache = new Snapshot(rows);
        return cache;
    }

    static JSONObject reply(Context ctx, int page, String since) throws Exception {
        Snapshot s = snapshot(ctx, page <= 0);
        if (s == null) return new JSONObject().put("ok", false).put("error", "nopermission");
        JSONObject r = new JSONObject().put("ok", true).put("rev", s.rev);
        if (s.rev.equals(since)) return r.put("same", true);
        int from = Math.max(0, page) * PAGE;
        JSONArray rows = new JSONArray();
        for (int i = from; i < Math.min(s.rows.size(), from + PAGE); i++) {
            JSONObject t = s.rows.get(i);
            rows.put(new JSONArray().put(t.optString("artist")).put(t.optString("title")).put(seconds(t)));
        }
        return r.put("total", s.rows.size()).put("page", page)
            .put("pages", Math.max(1, (s.rows.size() + PAGE - 1) / PAGE)).put("rows", rows);
    }

    /** Anahtarı taşıyan anlık görüntü; önbellekte yoksa (yeni inmiş olabilir) bir kez taranır. Telefonda yoksa null. */
    private static Snapshot withKey(Context ctx, String key) {
        Snapshot s = snapshot(ctx, false);
        if (s != null && s.byKey.containsKey(key)) return s;
        s = snapshot(ctx, true);
        return s != null && s.byKey.containsKey(key) ? s : null;
    }

    /** Tek şarkı; bulunamazsa null. */
    static MediaItem item(Context ctx, String key) throws Exception {
        Snapshot s = withKey(ctx, key);
        return s == null ? null : ViolaPlayerPlugin.buildItem(s.byKey.get(key));
    }

    /**
     * Çalınacak kuyruk: `queue` anahtarlarından telefonda bulunanlar ve bilgisayardan akanlar (`streams`), sırasıyla. Hedef şarkı listede değilse yalnız o şarkı;
     * liste hiç verilmediyse kütüphanede hedefin çevresi. Hedef telefonda yoksa ve akmıyorsa null.
     */
    static List<MediaItem> queue(Context ctx, String key, JSONArray queue, Map<String, MediaItem> streams, int[] outIndex) throws Exception {
        Snapshot s = withKey(ctx, key);
        if (s == null) {
            if (!streams.containsKey(key)) return null;
            s = snapshot(ctx, false); // müzik izni yoksa null: yalnız akanlar çalınır
        }
        Map<String, JSONObject> local = s == null ? new HashMap<>() : s.byKey;
        JSONObject target = local.get(key);
        List<MediaItem> items = new ArrayList<>();
        int index = -1;
        if (queue != null && queue.length() > 0) {
            for (int i = 0; i < queue.length(); i++) {
                String k = queue.optString(i, "").toLowerCase(Locale.ROOT);
                JSONObject row = local.get(k);
                MediaItem item = row != null ? ViolaPlayerPlugin.buildItem(row) : streams.get(k);
                if (item == null) continue;
                if (index < 0 && k.equals(key)) index = items.size();
                items.add(item);
            }
        } else if (target != null) {
            int at = s.rows.indexOf(target);
            int from = Math.max(0, at - 50);
            for (JSONObject r : s.rows.subList(from, Math.min(s.rows.size(), from + 200))) items.add(ViolaPlayerPlugin.buildItem(r));
            index = at - from;
        }
        if (index < 0) {
            items.clear();
            items.add(target != null ? ViolaPlayerPlugin.buildItem(target) : streams.get(key));
            index = 0;
        }
        outIndex[0] = index;
        return items;
    }
}
