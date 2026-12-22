package com.viola.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import java.util.List;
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
        final double seekVal;
        if ("seek".equals(action)) {
            if (!m.has("value") || m.isNull("value")) return new JSONObject().put("ok", false).put("error", "badvalue");
            seekVal = m.optDouble("value", Double.NaN);
            if (Double.isNaN(seekVal)) return new JSONObject().put("ok", false).put("error", "badvalue");
        } else if (!("toggle".equals(action) || "play".equals(action) || "pause".equals(action)
            || "next".equals(action) || "previous".equals(action))) {
            return new JSONObject().put("ok", false).put("error", "badaction");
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
        if (!ok) return new JSONObject().put("ok", false).put("error", "failed");
        PresenceSender.notifyNow();
        return new JSONObject().put("ok", true);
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
        String trackKey = m.optString("trackKey", "");
        long positionMs = Math.max(0L, m.optLong("positionMs", 0L));
        boolean play = m.optBoolean("play", true);
        return executeLocalHandoff(app, trackKey, positionMs, play);
    }

    /** trackKey ile yerel MediaStore kütüphanesinde şarkıyı bulur, kuyruğa alır, konuma sarar ve play ise çalar. */
    static JSONObject executeLocalHandoff(Context app, String trackKey, long positionMs, boolean play) throws Exception {
        int[] index = new int[] { 0 };
        List<MediaItem> items = ViolaPlayerPlugin.findHandoffQueue(app, trackKey, index);
        if (items == null || items.isEmpty()) return new JSONObject().put("ok", false).put("error", "notfound");
        final int startIndex = index[0];
        final long startPos = Math.max(0L, positionMs);
        boolean ok = PresenceSender.runWithController(app, 6000L, c -> {
            c.setMediaItems(items, startIndex, startPos);
            c.prepare();
            if (play) c.play(); else c.pause();
        });
        if (!ok) return new JSONObject().put("ok", false).put("error", "failed");
        PresenceSender.notifyNow();
        return new JSONObject().put("ok", true);
    }
}
