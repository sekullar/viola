package com.viola.app;

import android.media.audiofx.LoudnessEnhancer;
import java.io.File;
import java.io.FileWriter;

/**
 * Root yardımcısı: uygulama dışındaki bir süreçte (uid 0) LoudnessEnhancer tutar.
 * Kullanım (su ile): CLASSPATH=<apk> app_process /system/bin com.viola.app.RootBoost <oturumId> <kazançMb> <durdurmaDosyası>
 * Hem verilen ses oturumuna hem genel çıkışa (oturum 0) bağlanır; durdurma dosyası görününce kapanır.
 */
public final class RootBoost {
    private static final String LOG = "/data/local/tmp/violaboost.log";

    private static void log(String s) {
        try (FileWriter w = new FileWriter(LOG, true)) {
            w.write(s + "\n");
        } catch (Throwable ignored) {
        }
    }

    public static void main(String[] a) {
        int session = Integer.parseInt(a[0]);
        int gain = Integer.parseInt(a[1]);
        File stop = new File(a[2]);
        new File(LOG).delete();
        LoudnessEnhancer global = make(0, gain, "global");
        LoudnessEnhancer app = session > 0 ? make(session, gain, "oturum " + session) : null;
        if (global == null && app == null) {
            log("hicbiri kurulamadi");
            return;
        }
        log("hazir: global=" + (global != null) + " oturum=" + (app != null) + " kazanc=" + gain);
        while (!stop.exists()) {
            try {
                Thread.sleep(500);
            } catch (InterruptedException e) {
                break;
            }
        }
        try {
            if (global != null) global.release();
            if (app != null) app.release();
        } catch (Throwable ignored) {
        }
        stop.delete();
        log("kapandi");
    }

    private static LoudnessEnhancer make(int session, int gain, String tag) {
        try {
            LoudnessEnhancer e = new LoudnessEnhancer(session);
            e.setTargetGain(gain);
            e.setEnabled(true);
            log(tag + ": acik, hedef=" + e.getTargetGain());
            return e;
        } catch (Throwable t) {
            log(tag + ": HATA " + t);
            return null;
        }
    }
}
