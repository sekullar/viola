package com.viola.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Phoneix köprüsünden (BRIDGE.md) gelen mesajlar. Phoneix, açık yayınla (eylem app.phoneix.BRIDGE) teslim eder.
 * Yayını herhangi bir uygulama taklit edebilir; bu yüzden her mesaj Phoneix'in kayıt sırasında yalnızca bizim paketimize verdiği
 * belirteçle doğrulanır (belirteci Phoneix'ten, kendi kimliğimizle çağırarak yeniden alırız ve karşılaştırırız).
 */
public class PhoneixReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null || !"app.phoneix.BRIDGE".equals(intent.getAction())) return;
        final String app = intent.getStringExtra("app");
        final String id = intent.getStringExtra("id");
        final String kind = intent.getStringExtra("kind");
        final String data = intent.getStringExtra("data");
        final String token = intent.getStringExtra("token");
        if (!"viola".equals(app) || token == null || data == null) return;
        final PendingResult pr = goAsync();
        final Context app2 = ctx.getApplicationContext();
        new Thread(() -> {
            try {
                Bundle reg = PhoneixBridge.call(app2, "register", PhoneixBridge.extras(null, false));
                if (reg == null || !reg.getBoolean("allowed", false) || !token.equals(reg.getString("token"))) return;
                PhoneixBridge.saveToken(app2, token);
                JSONObject m = new JSONObject(data);
                String type = m.optString("type");
                if ("hello".equals(type)) {
                    ViolaSyncPlugin.onPhoneixHello(app2, m.optString("name", "Bilgisayar"));
                } else if ("presence".equals(type)) {
                    if (PhoneixBridge.isPhoneixTransport(app2) && PhoneixBridge.isPresenceEnabled(app2)) {
                        handlePresence(app2, m);
                    }
                    if ("req".equals(kind) && id != null) {
                        PhoneixBridge.reply(app2, token, id, new JSONObject().put("ok", true).toString());
                    }
                } else if ("cmd".equals(type)) {
                    JSONObject r = handleCmd(app2, m);
                    if ("req".equals(kind) && id != null) PhoneixBridge.reply(app2, token, id, r.toString());
                } else if ("handoff".equals(type)) {
                    JSONObject r = handleHandoff(app2, m);
                    if ("req".equals(kind) && id != null) PhoneixBridge.reply(app2, token, id, r.toString());
                } else if ("req".equals(kind) && id != null) {
                    JSONObject r = new JSONObject();
                    if ("ping".equals(type)) r.put("ok", true); else r.put("ok", false).put("error", "unsupported");
                    PhoneixBridge.reply(app2, token, id, r.toString());
                }
            } catch (Exception ignored) {
                // bozuk mesaj: yok say
            } finally {
                pr.finish();
            }
        }).start();
    }

    private static void handlePresence(Context app, JSONObject m) throws Exception {
        boolean idle = m.optBoolean("idle", false);
        JSONObject norm = new JSONObject();
        norm.put("device", "pc");
        norm.put("idle", idle);
        norm.put("playing", !idle && m.optBoolean("playing", false));
        norm.put("title", idle ? "" : m.optString("title", ""));
        norm.put("artist", idle ? "" : m.optString("artist", ""));
        norm.put("trackKey", idle ? "" : m.optString("trackKey", ""));
        norm.put("positionMs", idle ? 0L : Math.max(0L, m.optLong("positionMs", 0L)));
        norm.put("durationMs", idle ? 0L : Math.max(0L, m.optLong("durationMs", 0L)));
        norm.put("receivedAt", System.currentTimeMillis());
        // v2 alanları (eski masaüstü yollamaz)
        long claim = Math.max(0L, m.optLong("claim", 0L));
        norm.put("v", m.optInt("v", 1));
        norm.put("claim", claim);
        double volume = m.optDouble("volume", Double.NaN);
        if (!Double.isNaN(volume)) norm.put("volume", volume);
        JSONArray queue = idle ? null : m.optJSONArray("queue");
        if (queue != null) norm.put("queue", queue);
        PlaybackClaim.observe(app, claim);
        if (norm.optBoolean("playing", false)) PresenceSender.yieldTo(app, claim);
        ViolaSyncPlugin.onPeerPresence(app, norm);
    }

    private static JSONObject handleCmd(Context app, JSONObject m) throws Exception {
        if (!PhoneixBridge.isPhoneixTransport(app)) return new JSONObject().put("ok", false).put("error", "notpaired");
        if (!PhoneixBridge.isPresenceEnabled(app)) return new JSONObject().put("ok", false).put("error", "disabled");
        final String action = m.optString("action", "");
        if ("volume".equals(action)) {
            if (!m.has("value") || m.isNull("value")) return new JSONObject().put("ok", false).put("error", "badvalue");
            double v = m.optDouble("value", Double.NaN);
            if (Double.isNaN(v)) return new JSONObject().put("ok", false).put("error", "badvalue");
            boolean ok = setMediaVolume(app, v);
            if (ok) PresenceSender.notifyNow();
            return ok ? new JSONObject().put("ok", true) : new JSONObject().put("ok", false).put("error", "failed");
        }
        if ("library".equals(action)) return LibraryShare.reply(app, m.optInt("page", 0), m.optString("since", ""));
        if ("playTrack".equals(action) || "queueAdd".equals(action) || "queueNext".equals(action) || "skipTo".equals(action)) {
            String key = m.optString("key", "").toLowerCase(Locale.ROOT);
            if (key.isEmpty()) return new JSONObject().put("ok", false).put("error", "badvalue");
            if ("playTrack".equals(action)) return startQueue(app, m, key, 0L, true);
            if ("skipTo".equals(action)) return skipTo(app, key, m.optInt("offset", 0));
            return enqueue(app, m, key, "queueNext".equals(action));
        }
        final double seekVal;
        if ("seek".equals(action)) {
            if (!m.has("value") || m.isNull("value")) return new JSONObject().put("ok", false).put("error", "badvalue");
            seekVal = m.optDouble("value", Double.NaN);
            if (Double.isNaN(seekVal)) return new JSONObject().put("ok", false).put("error", "badvalue");
        } else if (!("toggle".equals(action) || "play".equals(action) || "pause".equals(action)
            || "next".equals(action) || "previous".equals(action))) {
            return new JSONObject().put("ok", false).put("error", "unsupported");
        } else {
            seekVal = 0;
        }

        boolean ok = PresenceSender.runWithController(app, 6000L, c -> {
            switch (action) {
                case "toggle":
                    if (c.isPlaying()) c.pause();
                    else {
                        if (c.getPlaybackState() == Player.STATE_IDLE && c.getMediaItemCount() > 0) c.prepare();
                        c.play();
                    }
                    break;
                case "play":
                    if (c.getPlaybackState() == Player.STATE_IDLE && c.getMediaItemCount() > 0) c.prepare();
                    c.play();
                    break;
                case "pause":
                    c.pause();
                    break;
                case "next":
                    if (c.hasNextMediaItem()) c.seekToNextMediaItem();
                    break;
                case "previous":
                    c.seekToPrevious();
                    break;
                case "seek":
                    c.seekTo(Math.max(0L, Math.round(seekVal)));
                    break;
                default:
                    break;
            }
        });
        return done(ok);
    }

    /**
     * PlaybackService.fadeStep oynatıcı sesini (player.setVolume) yumuşak geçiş ve dengeleme için sürekli
     * güncellediğinden uzaktan ses ayarı güvenli biçimde AudioManager STREAM_MUSIC üzerinden uygulanır.
     */
    private static boolean setMediaVolume(Context app, double value) {
        try {
            AudioManager am = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int min = Build.VERSION.SDK_INT >= 28 ? am.getStreamMinVolume(AudioManager.STREAM_MUSIC) : 0;
            float clamped = Math.max(0f, Math.min(1f, (float) value));
            int target = min + Math.round(clamped * (max - min));
            am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static JSONObject handleHandoff(Context app, JSONObject m) throws Exception {
        if (!PhoneixBridge.isPhoneixTransport(app)) return new JSONObject().put("ok", false).put("error", "notpaired");
        if (!PhoneixBridge.isPresenceEnabled(app)) return new JSONObject().put("ok", false).put("error", "disabled");
        String key = m.optString("trackKey", "").toLowerCase(Locale.ROOT);
        long positionMs = Math.max(0L, m.optLong("positionMs", 0L));
        return startQueue(app, m, key, positionMs, m.optBoolean("play", true));
    }

    /**
     * Anahtarla istenen şarkıyı (ve varsa kuyruğu) kurar, konuma sarar ve play ise çalar. Telefonda olmayanlar, komut akış
     * bilgisi taşıyorsa bilgisayardan akar (PcStreams).
     */
    private static JSONObject startQueue(Context app, JSONObject m, String key, long positionMs, boolean play) throws Exception {
        String refusal = PcStreams.refusal(app, m);
        if (refusal != null) return new JSONObject().put("ok", false).put("error", refusal);
        int[] index = new int[] { 0 };
        List<MediaItem> items = key.isEmpty() ? null : LibraryShare.queue(app, key, m.optJSONArray("queue"), PcStreams.accept(app, m), index);
        if (items == null) return notFound("library");
        return done(PresenceSender.runWithController(app, 6000L, c -> {
            c.setMediaItems(items, index[0], positionMs);
            c.prepare();
            if (play) c.play(); else c.pause();
        }));
    }

    private static JSONObject enqueue(Context app, JSONObject m, String key, boolean next) throws Exception {
        String refusal = PcStreams.refusal(app, m);
        if (refusal != null) return new JSONObject().put("ok", false).put("error", refusal);
        MediaItem local = LibraryShare.item(app, key);
        MediaItem item = local != null ? local : PcStreams.accept(app, m).get(key);
        if (item == null) return notFound("library");
        return done(PresenceSender.runWithController(app, 6000L, c -> ViolaPlayerPlugin.insertItem(c, item, next)));
    }

    /** Sıradaki şarkılardan birine atlar. Kuyruk arada değiştiyse `offset` yerine anahtarla aranır. */
    private static JSONObject skipTo(Context app, String key, int offset) throws Exception {
        final boolean[] found = new boolean[] { false };
        boolean ok = PresenceSender.runWithController(app, 6000L, c -> {
            Timeline t = c.getCurrentTimeline();
            int target = C.INDEX_UNSET;
            int i = c.getCurrentMediaItemIndex();
            for (int step = 1; step <= c.getMediaItemCount() && !t.isEmpty(); step++) {
                i = t.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, c.getShuffleModeEnabled());
                if (i == C.INDEX_UNSET) break;
                MediaMetadata md = c.getMediaItemAt(i).mediaMetadata;
                boolean same = key.equals(PresenceSender.trackKey(
                    md.artist == null ? "" : md.artist.toString(), md.title == null ? "" : md.title.toString()));
                if (!same) continue;
                if (target == C.INDEX_UNSET || step == offset) target = i;
                if (step >= offset) break;
            }
            if (target == C.INDEX_UNSET) return;
            found[0] = true;
            c.seekToDefaultPosition(target);
            c.play();
        });
        return ok && !found[0] ? notFound("queue") : done(ok);
    }

    /** reason: "library" (şarkı bu cihazda yok) ya da "queue" (kuyrukta artık yok). */
    private static JSONObject notFound(String reason) throws Exception {
        return new JSONObject().put("ok", false).put("error", "notfound").put("reason", reason);
    }

    private static JSONObject done(boolean ok) throws Exception {
        if (!ok) return new JSONObject().put("ok", false).put("error", "failed");
        PresenceSender.notifyNow();
        return new JSONObject().put("ok", true);
    }
}
