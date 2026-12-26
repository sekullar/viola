package com.viola.app;

import android.content.Intent;
import android.content.SharedPreferences;
import android.media.audiofx.LoudnessEnhancer;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionResult;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

/** Arka planda çalma: ExoPlayer + MediaSession. Bildirim, kilit ekranı ve kulaklık tuşlarını Media3 kendisi yönetir. */
public class PlaybackService extends MediaSessionService {
    public static final String ACTION_BOOSTER = "viola.booster";
    // +6 dB: ölçülü ekstra ses (eski +30 dB cızırtı yapıyordu). Önce rootsuz uygulama içi efekt; kurulamazsa root yardımcısı (RootBoost) devreye girer.
    private static final int BOOST_GAIN_MB = 600;
    private static final int ROOT_GAIN_MB = 600;
    private static final String STOP_FILE = "/data/local/tmp/violaboost.stop";

    private MediaSession session;
    private ExoPlayer player;
    private StreamRefresher refresher;
    private PresenceSender presence;
    private PcPreloader preloader;
    private LoudnessEnhancer enhancer;
    private boolean boosterOn;
    private int audioSessionId = C.AUDIO_SESSION_ID_UNSET;

    // Yumuşak geçiş (crossfade). Biten şarkı ikinci bir oynatıcıda kaldığı yerden devam eder; ana oynatıcı yalnızca ikinci
    // oynatıcının sesi gerçekten başladıktan sonra susturulup sonraki şarkıya geçer (ortada ses boşluğu kalmaz). Sonra
    // sonraki şarkının sesi açılırken biten şarkının sesi kısılır (eşit güç eğrisi); ekran ve bildirim geçiş başında değişir.
    private static final int X_IDLE = 0, X_PREP = 1, X_OVERLAP = 2, X_RAMP = 3;
    private final Handler fadeHandler = new Handler(Looper.getMainLooper());
    private float lastVolume = 1f;
    private ExoPlayer xp; // çıkan şarkı oynatıcısı
    private LoudnessEnhancer xEnh;
    private int xState = X_IDLE;
    private long xT0; // durum başlangıcı (zaman aşımı için)
    private long xTargetPos; // ikinci oynatıcının başlayacağı konum = ana oynatıcı buna gelince çalıştırılır
    private androidx.media3.common.MediaItem xItem;
    // İkinci oynatıcıyı hedef konumdan ne kadar önce başlatacağımız (ses çıkış gecikmesi payı). Her geçişte ölçülen kayma ile
    // ayarlanır ve saklanır; böylece iki kopya hizalanır (kayma duyulursa şarkı bir an tekrar ediyormuş gibi gelir).
    private long leadMs = -1;
    private static final long OVERLAP_MS = 150;
    private boolean xAligned;
    private int xAlignTry;
    private long xAlignT0, xSeekAt, xSeekLat = 60;
    private long xT0Play;
    private long xStart; // eğri başlangıcı (ana oynatıcı çalmaya başlayınca)
    private long xMixMs;
    private final Runnable fadeTick = new Runnable() {
        @Override
        public void run() {
            try {
                fadeStep();
            } catch (Exception e) {
                android.util.Log.w("ViolaFade", "adım hatası", e);
                endMix();
            }
            fadeHandler.postDelayed(this, xState == X_IDLE ? 80 : 30);
        }
    };

    // Ses seviyesi dengeleme: şarkının ilk saniyelerinde ortalama şiddet ölçülür, şarkı başına kazanç saklanır (yalnızca kısma).
    private static final float NORM_TARGET_DB = -16f;
    private String normId;
    private float normTarget = 1f, normCur = 1f, xNorm = 1f;
    private int normStage; // 0: ölçülmedi, 1: 4 sn ölçüldü, 2: 20 sn ölçüldü
    private float fadeVol = 1f;

    private static float gainFor(float db) {
        float g = Math.max(-12f, Math.min(0f, NORM_TARGET_DB - db));
        return (float) Math.pow(10, g / 20.0);
    }

    private void normStep() {
        SharedPreferences prefs = getSharedPreferences("viola", MODE_PRIVATE);
        if (!prefs.getBoolean("normOn", true)) {
            normTarget = 1f;
            normCur = 1f;
            normId = null;
            return;
        }
        androidx.media3.common.MediaItem it = player.getCurrentMediaItem();
        String id = it == null ? null : it.mediaId;
        if (id == null) return;
        SharedPreferences cache = getSharedPreferences("viola_loud", MODE_PRIVATE);
        if (!id.equals(normId)) {
            normId = id;
            LoudnessProcessor.INSTANCE.clearMeasure();
            normStage = 0;
            if (cache.contains(id)) {
                normTarget = gainFor(cache.getFloat(id, NORM_TARGET_DB));
                normCur = normTarget; // bilinen şarkı: baştan doğru seviyede
                normStage = 2;
            } else {
                normTarget = 1f;
                normCur = 1f;
            }
        } else if (normStage < 2 && player.isPlaying()) {
            float sec = LoudnessProcessor.INSTANCE.seconds();
            if ((normStage == 0 && sec >= 4f) || (normStage == 1 && sec >= 20f)) {
                float db = LoudnessProcessor.INSTANCE.rmsDb();
                if (!Float.isNaN(db)) {
                    normTarget = gainFor(db);
                    cache.edit().putFloat(id, db).apply();
                    android.util.Log.d("ViolaNorm", id + " rms=" + db + " dB kazanç=" + normTarget + " süre=" + sec + " sn");
                }
                normStage = normStage == 0 ? 1 : 2;
            }
        }
        normCur += (normTarget - normCur) * 0.08f; // yumuşak geçiş
    }

    // Görselleştirme gecikmesi ölçümü: flush anında (seek/yeni şarkı) konum çapası alınır; sonra
    // gecikme = işlemciden geçen ses süresi - gerçekten çalınan süre. Aynı şarkıda, 1x hızda, karışım dışında örneklenir.
    private int leadEpoch = -1;
    private long leadPos0;
    private String leadMedia;
    private double leadSum;
    private int leadCnt;

    private void leadAnchor() {
        if (player == null) return;
        leadEpoch = VizProcessor.INSTANCE.epoch;
        leadPos0 = player.getCurrentPosition();
        androidx.media3.common.MediaItem it = player.getCurrentMediaItem();
        leadMedia = it == null ? null : it.mediaId;
        leadSum = 0;
        leadCnt = 0;
    }

    private void leadStep() {
        VizProcessor vp = VizProcessor.INSTANCE;
        if (leadEpoch != vp.epoch || xState != X_IDLE || !player.isPlaying() || player.getPlaybackParameters().speed != 1f) return;
        androidx.media3.common.MediaItem it = player.getCurrentMediaItem();
        if (it == null || leadMedia == null || !leadMedia.equals(it.mediaId)) return;
        long played = player.getCurrentPosition() - leadPos0;
        if (played < 500 || played > 6000) return;
        long lead = vp.framesUs / 1000 - played;
        if (lead < 0 || lead > 1500) return;
        leadSum += lead;
        leadCnt++;
        vp.leadMs = (float) (leadSum / leadCnt);
        if (leadCnt == 10) android.util.Log.d("ViolaViz", "gecikme=" + Math.round(vp.leadMs) + " ms (n=10)");
    }

    private void fadeStep() {
        long now = SystemClock.elapsedRealtime();
        normStep();
        leadStep();
        if (xState == X_IDLE) {
            int sec = getSharedPreferences("viola", MODE_PRIVATE).getInt("fadeSec", 0);
            if (sec > 0 && player.isPlaying() && player.getRepeatMode() != Player.REPEAT_MODE_ONE && player.hasNextMediaItem()) {
                long dur = player.getDuration();
                if (dur != C.TIME_UNSET && dur > 0) {
                    long fadeMs = Math.min(sec * 1000L, dur / 2);
                    long rem = dur - player.getCurrentPosition();
                    // Hazırlık için pay: kalan süre sınırı fadeMs'e 600 ms eklenir; pencere çok dar kalırsa karışım yapılmaz.
                    // Pay: hizalama (≤ ~1,5 sn, sessiz) + hazırlık; böylece geçiş yine şarkının sonunda biter.
                    if (rem <= fadeMs + 2300 && rem > 1800) {
                        startMix(Math.min(rem - 700, fadeMs));
                        return;
                    }
                }
            }
            setVol(1f);
            return;
        }
        if (player.getMediaItemCount() == 0) {
            endMix();
            return;
        }
        if (xState == X_PREP) {
            if (xp.getPlayerError() != null || now - xT0 > 2500) { // hazırlanamadı: karışımsız devam
                android.util.Log.w("ViolaFade", "ikinci oynatıcı hazır olmadı, iptal");
                endMix();
                return;
            }
            if (xp.getPlaybackState() == Player.STATE_READY && player.getCurrentPosition() >= xTargetPos - lead()) {
                xp.setVolume(0f);
                xp.play();
                xState = X_OVERLAP;
                xT0 = now;
                xT0Play = 0;
            }
            return;
        }
        if (xState == X_OVERLAP) {
            // Aynı şarkının iki kopyası arasında kısa, doğrusal geçiş (ilişkili sinyalde toplam genlik sabit kalır).
            if (!xAligned) {
                // Kopya hâlâ sessizken (ses 0) iki oynatıcının konum farkını ölç, kaydırarak sıfırla: aynı şarkının iki kopyası arasındaki
                // kayma duyulursa şarkı bir an kendini tekrar ediyormuş gibi gelir. Seek gecikmesi öğrenilip bir sonrakine eklenir.
                if (!xp.isPlaying()) {
                    if (now - xT0 > 1800) { endMix(); return; }
                    return;
                }
                if (xAlignT0 == 0) {
                    xAlignT0 = now;
                    xSeekAt = now;
                }
                if (now - xSeekAt < (xAlignTry == 0 ? 450 : 300)) return; // çalmaya başlama / seek sonrası konum otursun (Bluetooth'ta ses zaman damgası geç gelir; erken ölçüm yanlış kayma verir)
                long dd = xp.getCurrentPosition() - player.getCurrentPosition();
                if (xAlignTry > 0) xSeekLat = Math.max(0, Math.min(400, xSeekLat - dd)); // önceki seek: xp ne kadar geç kaldıysa öğren
                if (Math.abs(dd) <= 15 || xAlignTry >= 4 || now - xAlignT0 > 1900 || Math.abs(dd) > 900) {
                    android.util.Log.d("ViolaFade", "hizalama d=" + dd + " deneme=" + xAlignTry + " lat=" + xSeekLat);
                    if (Math.abs(dd) > 60) { // hizalanamadı: kayık iki kopyayı karıştırmak şarkının sonunu iki kez duyurur; karışımsız devam
                        android.util.Log.w("ViolaFade", "hizalanamadı, karışım iptal d=" + dd);
                        endMix();
                        return;
                    }
                    xAligned = true;
                    return;
                }
                xAlignTry++;
                xSeekAt = now;
                xp.seekTo(Math.max(0, xp.getCurrentPosition() - dd + xSeekLat));
                return;
            }
            if (xT0Play == 0) xT0Play = now;
            float f = Math.min(1f, (now - xT0Play) / (float) OVERLAP_MS);
            setVol(1f - f);
            xp.setVolume(f * xNorm);
            if (f >= 1f) {
                long d = xp.getCurrentPosition() - player.getCurrentPosition(); // + ise ikinci oynatıcı öndeydi: bir dahaki sefere geç başlat
                android.util.Log.d("ViolaFade", "kopya farkı ms=" + d + " lead=" + lead());
                if (Math.abs(d) < 400) {
                    leadMs = Math.max(-150, Math.min(300, lead() - Math.round(d * 0.8f)));
                    getSharedPreferences("viola", MODE_PRIVATE).edit().putLong("fadeLead", leadMs).apply();
                }
                player.seekToNextMediaItem();
                // Geçiş, eski şarkı bitmeden tamamlansın: kopyada kalan süreye göre kısalt.
                long remX = xp.getDuration() == C.TIME_UNSET ? Long.MAX_VALUE : xp.getDuration() - xp.getCurrentPosition();
                xMixMs = Math.max(600, Math.min(xMixMs, remX - 250));
                xState = X_RAMP;
                xT0 = now;
                xStart = 0;
                android.util.Log.d("ViolaFade", "karışım başladı mix=" + xMixMs);
            }
            return;
        }
        // X_RAMP
        xp.setPlayWhenReady(player.getPlayWhenReady()); // duraklatınca ikisi birlikte durur
        if (xStart == 0) {
            if (player.isPlaying()) xStart = now;
            else if (player.getPlayWhenReady() && now - xT0 > 5000) endMix();
            return;
        }
        float t = Math.min(1f, (now - xStart) / (float) xMixMs);
        setVol((float) Math.sin(t * Math.PI / 2));
        xp.setVolume((float) Math.cos(t * Math.PI / 2) * xNorm);
        if (t >= 1f) endMix();
    }

    private long lead() {
        if (leadMs == -1) leadMs = getSharedPreferences("viola", MODE_PRIVATE).getLong("fadeLead", 60);
        return leadMs;
    }

    private void startMix(long mixMs) {
        xItem = player.getCurrentMediaItem();
        if (xItem == null) return;
        xNorm = normCur;
        long oldPos = player.getCurrentPosition();
        try {
            xp = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(StreamHeaders.mediaSources(this))
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), false)
                .setWakeMode(C.WAKE_MODE_LOCAL)
                .build();
            xTargetPos = oldPos + 500; // ikinci oynatıcı burada hazır bekler; ana oynatıcı bu konuma gelince çalıştırılır
            xp.setMediaItem(xItem);
            xp.seekTo(xTargetPos);
            xp.setVolume(0f);
            xp.setPlayWhenReady(false);
            xp.prepare();
            if (boosterOn) {
                try {
                    xEnh = new LoudnessEnhancer(xp.getAudioSessionId());
                    xEnh.setTargetGain(BOOST_GAIN_MB);
                    xEnh.setEnabled(true);
                } catch (Exception ignored) {
                    xEnh = null;
                }
            }
        } catch (Exception e) {
            android.util.Log.w("ViolaFade", "ikinci oynatıcı kurulamadı", e);
            releaseX();
            return; // karışım yok; şarkı kendiliğinden biter
        }
        xMixMs = Math.max(600, mixMs);
        xAligned = false;
        xAlignTry = 0;
        xAlignT0 = 0;
        xState = X_PREP;
        xT0 = SystemClock.elapsedRealtime();
    }

    private void endMix() {
        releaseX();
        setVol(1f);
    }

    private void releaseX() {
        xState = X_IDLE;
        xStart = 0;
        xItem = null;
        if (xEnh != null) {
            try {
                xEnh.release();
            } catch (Exception ignored) {
            }
            xEnh = null;
        }
        if (xp != null) {
            try {
                xp.release();
            } catch (Exception ignored) {
            }
            xp = null;
        }
    }

    private void setVol(float v) {
        fadeVol = v;
        VizProcessor.INSTANCE.gain = v; // görsel, ses açılıp kapanırken onunla birlikte açılıp kapanır
        float out = v * normCur;
        if (out == lastVolume) return;
        lastVolume = out;
        player.setVolume(out);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        // Ses zincirine görselleştirme işlemcisi (sesi değiştirmez, açıkken FFT çıkarır).
        androidx.media3.exoplayer.DefaultRenderersFactory renderers = new androidx.media3.exoplayer.DefaultRenderersFactory(this) {
            @Override
            protected androidx.media3.exoplayer.audio.AudioSink buildAudioSink(
                android.content.Context context, boolean enableFloatOutput, boolean enableAudioTrackPlaybackParams) {
                return new androidx.media3.exoplayer.audio.DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .setAudioProcessors(new androidx.media3.common.audio.AudioProcessor[] { LoudnessProcessor.INSTANCE, VizProcessor.INSTANCE })
                    .build();
            }
        };
        player = new ExoPlayer.Builder(this, renderers)
            // Keşfet akışları (googlevideo) yt-dlp başlıklarıyla istenir; yerel content:// dosyalar eskisi gibi açılır.
            .setMediaSourceFactory(StreamHeaders.mediaSources(this))
            .setAudioAttributes(
                new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true) // ses odağı: arama gelince durur
            .setHandleAudioBecomingNoisy(true) // kulaklık çıkınca durur
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build();

        SharedPreferences prefs = getSharedPreferences("viola", MODE_PRIVATE);
        boosterOn = prefs.getBoolean("booster", false);
        audioSessionId = player.getAudioSessionId();
        applyBooster();
        fadeHandler.post(fadeTick);
        VizProcessor.flushHook = () -> fadeHandler.post(this::leadAnchor);
        refresher = new StreamRefresher(this, player); // Keşfet akışı: süresi dolan adresi yeniden çöz, konumdan sürdür
        presence = new PresenceSender(this, player); // Cihazlar arası oynatma durumu (Phoneix köprüsü)
        preloader = new PcPreloader(this, player); // Bilgisayardan akan sıradaki şarkıları önceden yükler
        player.addListener(new Player.Listener() {
            private int errorStreak;

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_READY) errorStreak = 0;
            }

            @Override
            public void onPlayerError(androidx.media3.common.PlaybackException error) {
                // Bozuk/silinmiş dosya çalmayı durdurmasın: sonraki şarkıya geç. Süresi dolan akış adresleri StreamRefresher'ın işi.
                androidx.media3.common.MediaItem it = player.getCurrentMediaItem();
                if (it != null && it.localConfiguration != null && StreamResolver.isRemote(it.localConfiguration.uri)) {
                    int code = error.errorCode;
                    boolean io = code >= 2000 && code < 3000;
                    if (io || StreamResolver.isStale(it.localConfiguration.uri.toString())) return;
                }
                if (it != null && StreamCachePlan.isPc(it.mediaId)) {
                    String code = PcStreams.errorCode(error);
                    ViolaSyncPlugin.notifyStreamError(code);
                    if (!player.getPlayWhenReady()) return;
                    if (!"streamfile".equals(code)) { // bilgisayara ulaşılamıyor: sıradaki akış şarkıları da çalmaz
                        int next = nextWithoutPc();
                        if (next == C.INDEX_UNSET) return; // konum korunur; Oynat yeniden dener
                        player.seekToDefaultPosition(next);
                        player.prepare();
                        return;
                    }
                }
                if (++errorStreak >= player.getMediaItemCount() || !player.hasNextMediaItem()) return; // hepsi bozuk: dur
                android.util.Log.w("ViolaPlayer", "şarkı çalınamadı, atlanıyor: " + error.getErrorCodeName());
                player.seekToNextMediaItem();
                player.prepare();
                player.play();
            }

            @Override
            public void onAudioSessionIdChanged(int id) {
                audioSessionId = id;
                applyBooster();
            }
        });

        session = new MediaSession.Builder(this, player).setBitmapLoader(new ArtLoader(this)).setCallback(new MediaSession.Callback() {
            @Override
            public MediaSession.ConnectionResult onConnect(MediaSession s, MediaSession.ControllerInfo controller) {
                SessionCommands commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS
                    .buildUpon()
                    .add(new SessionCommand(ACTION_BOOSTER, Bundle.EMPTY))
                    .build();
                return MediaSession.ConnectionResult.accept(commands, MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS);
            }

            @Override
            public ListenableFuture<SessionResult> onCustomCommand(
                MediaSession s, MediaSession.ControllerInfo controller, SessionCommand command, Bundle args) {
                if (ACTION_BOOSTER.equals(command.customAction)) {
                    boosterOn = args.getBoolean("enabled", false);
                    getSharedPreferences("viola", MODE_PRIVATE).edit().putBoolean("booster", boosterOn).apply();
                    applyBooster();
                    return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
                }
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED));
            }
        }).build();
    }

    /** Sırada, bilgisayara bağlanmadan çalınabilecek ilk şarkı (telefondaki ya da önceden yüklenmiş); yoksa INDEX_UNSET. */
    private int nextWithoutPc() {
        androidx.media3.common.Timeline t = player.getCurrentTimeline();
        int i = player.getCurrentMediaItemIndex();
        for (int n = 1; n < player.getMediaItemCount() && !t.isEmpty(); n++) {
            i = t.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, player.getShuffleModeEnabled());
            if (i == C.INDEX_UNSET) break;
            String id = player.getMediaItemAt(i).mediaId;
            if (!StreamCachePlan.isPc(id) || PcPreloader.cached(this, id) != null) return i;
        }
        return C.INDEX_UNSET;
    }

    /** Ses oturumuna bağlı LoudnessEnhancer: açıkken çıkış kazancını artırır. Oturum değişince yeniden kurulur. */
    private void applyBooster() {
        if (enhancer != null) {
            try {
                enhancer.release();
            } catch (Exception ignored) {
            }
            enhancer = null;
        }
        stopRoot();
        if (!boosterOn || audioSessionId == C.AUDIO_SESSION_ID_UNSET || audioSessionId == 0) return;
        try {
            enhancer = new LoudnessEnhancer(audioSessionId);
            enhancer.setTargetGain(BOOST_GAIN_MB);
            enhancer.setEnabled(true);
        } catch (Exception e) {
            android.util.Log.w("ViolaBoost", "LoudnessEnhancer kurulamadı", e);
            enhancer = null;
            startRoot(audioSessionId); // rootsuz olmadı: root ile dene
        }
    }

    private Process rootProc;
    private final java.util.concurrent.ExecutorService rootExec = java.util.concurrent.Executors.newSingleThreadExecutor();

    /** Root ile genel çıkışa + oturuma LoudnessEnhancer bağla (uygulama içi efekt etkisizse bile ses yükselir). */
    private void startRoot(final int sid) {
        rootExec.execute(() -> {
            try {
                String cmd = "rm -f " + STOP_FILE + "; CLASSPATH=" + getPackageCodePath()
                    + " exec app_process /system/bin com.viola.app.RootBoost " + sid + " " + ROOT_GAIN_MB + " " + STOP_FILE;
                synchronized (PlaybackService.this) {
                    rootProc = new ProcessBuilder("su", "-c", cmd).redirectErrorStream(true).start();
                }
            } catch (Exception ignored) { // root yok: yalnızca uygulama içi efekt kalır
            }
        });
    }

    private void stopRoot() {
        rootExec.execute(() -> {
            try {
                synchronized (PlaybackService.this) {
                    if (rootProc == null) return;
                    new ProcessBuilder("su", "-c", "touch " + STOP_FILE).start().waitFor();
                    rootProc = null;
                }
                Thread.sleep(1200); // eski yardımcı kapansın, yenisi dosyayı silmeden
            } catch (Exception ignored) {
            }
        });
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        Player p = session.getPlayer();
        if (!p.getPlayWhenReady() || p.getMediaItemCount() == 0) stopSelf();
    }

    @Override
    public void onDestroy() {
        fadeHandler.removeCallbacks(fadeTick);
        VizProcessor.flushHook = null;
        releaseX();
        if (enhancer != null) enhancer.release();
        if (presence != null) presence.release();
        if (preloader != null) preloader.release();
        if (refresher != null) refresher.release();
        stopRoot();
        session.getPlayer().release();
        session.release();
        super.onDestroy();
    }
}
