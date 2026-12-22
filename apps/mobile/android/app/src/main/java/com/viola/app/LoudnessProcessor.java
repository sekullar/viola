package com.viola.app;

import androidx.media3.common.C;
import androidx.media3.common.audio.BaseAudioProcessor;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Sesi değiştirmeden geçirir; çalan şarkının ortalama şiddetini (RMS, dBFS) ölçer. Çok sessiz kısımlar (giriş, boşluk)
 * ölçüme katılmaz. Servis ses seviyesi dengelemesi için şarkı başına kazancı buradan hesaplar.
 */
public class LoudnessProcessor extends BaseAudioProcessor {
    public static final LoudnessProcessor INSTANCE = new LoudnessProcessor();
    private static final double GATE = 0.0032; // ≈ -50 dBFS altı tamponlar sayılmaz

    private volatile double sumSq;
    private volatile long frames;
    private int channels = 2;
    private int rate = 44100;

    private LoudnessProcessor() {}

    public void clearMeasure() {
        sumSq = 0;
        frames = 0;
    }

    /** Ölçülen (kapılanmış) ses süresi, saniye. */
    public float seconds() {
        return frames / (float) Math.max(1, rate);
    }

    /** Ortalama RMS, dBFS (hiç ölçüm yoksa NaN). */
    public float rmsDb() {
        long f = frames;
        if (f == 0) return Float.NaN;
        double ms = sumSq / (f * (double) channels);
        return (float) (10 * Math.log10(Math.max(1e-12, ms)));
    }

    @Override
    protected AudioFormat onConfigure(AudioFormat in) throws UnhandledAudioFormatException {
        if (in.encoding != C.ENCODING_PCM_16BIT) return AudioFormat.NOT_SET; // etkisiz: olduğu gibi geçer
        channels = Math.max(1, in.channelCount);
        rate = in.sampleRate;
        return in;
    }

    @Override
    public void queueInput(ByteBuffer input) {
        int size = input.remaining();
        if (size == 0) return;
        measure(input.duplicate());
        ByteBuffer out = replaceOutputBuffer(size);
        out.put(input);
        out.flip();
    }

    private void measure(ByteBuffer b) {
        b.order(ByteOrder.LITTLE_ENDIAN);
        int n = b.remaining() / 2;
        if (n < channels) return;
        double acc = 0;
        for (int i = 0; i < n; i++) {
            float v = b.getShort() / 32768f;
            acc += v * v;
        }
        double ms = acc / n;
        if (ms < GATE * GATE) return;
        sumSq += acc;
        frames += n / channels;
    }
}
