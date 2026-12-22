package com.viola.app;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import java.nio.ByteBuffer;

/**
 * Sesi değiştirmeden geçirir; açıkken PCM'den FFT çıkarır (32 log bant, ses şiddeti, vuruş, stereo farkı).
 * Çalma iş parçacığı yazar, ViolaPlayerPlugin okur (volatile dizi). Kapalıyken yalnızca kopyalar.
 */
public class VizProcessor extends BaseAudioProcessor {
    public static final int BANDS = 32;
    private static final int N = 1024;

    /** Tek örnek: servis ve eklenti aynı süreçte. */
    public static final VizProcessor INSTANCE = new VizProcessor();

    public volatile boolean enabled;
    /** Geçişte (yumuşak geçiş) görselin sesle birlikte açılıp kapanması için 0..1 çarpan. */
    public volatile float gain = 1f;
    /** Flush'tan (seek/yeni şarkı) bu yana işlemciden geçen ses süresi (µs) ve flush sayacı: gecikme ölçümü için. */
    public volatile long framesUs;
    public volatile int epoch;
    /** Ölçülen "işlemciden hoparlöre" gecikme (ms); -1 = henüz ölçülmedi. */
    public volatile float leadMs = -1f;
    /** Flush olunca çağrılır (çalma iş parçacığından). */
    public static volatile Runnable flushHook;
    private long framesTotal;
    private volatile float[] bands = new float[BANDS];
    private volatile float level;
    private volatile float stereo;
    private volatile boolean beat;

    private int channels = 2;
    private int rate = 44100;
    private final float[] re = new float[N];
    private final float[] im = new float[N];
    private final float[] win = new float[N];
    private static final int HOP = 512; // %50 örtüşme: zaman çözünürlüğü ~11 ms
    private final float[] ring = new float[N];
    private int rpos, hop;
    private final float[] prevBin = new float[4];
    private static final int FH = 86; // ~1 sn akı geçmişi
    private final float[] fluxHist = new float[FH];
    private int fh;
    private float sideAcc, midAcc;
    private long lastBeatUs = -1_000_000_000L; // ses zamanında (µs)
    private float bassRef = -50f; // bas için ayrı otomatik kazanç tepesi (eğimsiz)
    private int warm = 3; // flush sonrası ilk adımlarda vuruş arama
    // take() aralığında en yüksek değerler tutulur (86 kare/sn üretilir, ~40 Hz alınır): kısa kick zirveleri kaybolmaz
    private float[] accBands = new float[BANDS], lastBands = new float[BANDS];
    private float accLevel, lastLevel, accStrength, accBass, lastBass;
    private long frames;
    private int[] edges;

    private VizProcessor() {
        for (int i = 0; i < N; i++) win[i] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
    }

    @Override
    protected AudioFormat onConfigure(AudioFormat in) throws UnhandledAudioFormatException {
        if (in.encoding != C.ENCODING_PCM_16BIT) return AudioFormat.NOT_SET; // etkisiz: olduğu gibi geçer
        channels = Math.max(1, in.channelCount);
        rate = in.sampleRate;
        buildEdges();
        rpos = 0; hop = 0;
        return in;
    }

    private void buildEdges() {
        // 40 Hz .. 16 kHz arası logaritmik 32 bant → FFT bin sınırları
        edges = new int[BANDS + 1];
        double lo = 40, hi = Math.min(16000, rate / 2.0 - 1);
        for (int b = 0; b <= BANDS; b++) {
            double f = lo * Math.pow(hi / lo, (double) b / BANDS);
            edges[b] = Math.max(1, (int) Math.round(f * N / rate));
            if (b > 0 && edges[b] <= edges[b - 1]) edges[b] = edges[b - 1] + 1;
        }
    }

    @Override
    public void queueInput(ByteBuffer input) {
        int size = input.remaining();
        if (size == 0) return;
        framesTotal += size / (2L * channels);
        framesUs = framesTotal * 1_000_000L / rate;
        if (enabled && edges != null) analyze(input.duplicate());
        ByteBuffer out = replaceOutputBuffer(size);
        out.put(input);
        out.flip();
    }

    private void analyze(ByteBuffer b) {
        b.order(java.nio.ByteOrder.LITTLE_ENDIAN);
        int ch = channels;
        while (b.remaining() >= 2 * ch) {
            float l = b.getShort() / 32768f;
            float r = ch > 1 ? b.getShort() / 32768f : l;
            for (int k = 2; k < ch; k++) b.getShort();
            float m = (l + r) * 0.5f, s = (l - r) * 0.5f;
            ring[rpos] = m;
            rpos = (rpos + 1) % N;
            midAcc += m * m;
            sideAcc += s * s;
            if (++hop == HOP) {
                hop = 0;
                for (int i = 0; i < N; i++) {
                    re[i] = ring[(rpos + i) % N] * win[i];
                    im[i] = 0;
                }
                fft();
                publish();
                midAcc = 0;
                sideAcc = 0;
            }
        }
    }

    private void fft() {
        for (int i = 1, j = 0; i < N; i++) {
            int bit = N >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                float t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (int len = 2; len <= N; len <<= 1) {
            double ang = -2 * Math.PI / len;
            float wr = (float) Math.cos(ang), wi = (float) Math.sin(ang);
            for (int i = 0; i < N; i += len) {
                float cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++) {
                    int u = i + k, v = i + k + len / 2;
                    float xr = re[v] * cr - im[v] * ci, xi = re[v] * ci + im[v] * cr;
                    re[v] = re[u] - xr; im[v] = im[u] - xi;
                    re[u] += xr; im[u] += xi;
                    float nr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = nr;
                }
            }
        }
    }

    private float ref = -30f; // yavaş düşen otomatik kazanç tepesi (dB)

    private void publish() {
        float[] db = new float[BANDS];
        float[] out = new float[BANDS];
        float frameMax = -200f;
        for (int k = 0; k < BANDS; k++) {
            float sum = 0;
            int a = edges[k], z = Math.min(edges[k + 1], N / 2);
            int n = Math.max(1, z - a);
            for (int i = a; i < z; i++) sum += (float) Math.sqrt(re[i] * re[i] + im[i] * im[i]);
            float mag = sum / n / (N / 4f);
            float d = 20f * (float) Math.log10(mag + 1e-6f);
            // spektral eğim telafisi: müzikte tizler basa göre ~3.5 dB/oktav zayıftır; ekranda sağ tarafı canlandırır
            double fc = Math.sqrt((double) edges[k] * Math.max(edges[k + 1], edges[k] + 1)) * rate / N;
            d += 2.5f * (float) (Math.log(Math.max(fc, 40.0) / 150.0) / Math.log(2));
            db[k] = d;
            if (d > frameMax) frameMax = d;
        }
        // otomatik kazanç: tepe hemen izlenir, ~6 dB/sn ile düşer; sessizlikte körüklenmez
        ref = Math.max(Math.max(ref - 0.07f, -30f), frameMax);
        float g = gain;
        for (int k = 0; k < BANDS; k++) out[k] = g * Math.max(0f, Math.min(1f, (db[k] - (ref - 50f)) / 50f));
        // vuruş: 43-172 Hz binlerindeki dB artışlarının toplamı (spektral akı); son ~1 sn ortalaması + 1.6 sapma üstü
        float flux = 0, bassDb = -200f;
        for (int i = 1; i <= 4; i++) {
            float mg = (float) Math.sqrt(re[i] * re[i] + im[i] * im[i]) / (N / 4f);
            float l = 20f * (float) Math.log10(mg + 1e-5f);
            flux += Math.max(0f, l - prevBin[i - 1]);
            prevBin[i - 1] = l;
            if (l > bassDb) bassDb = l;
        }
        float mean = 0, var = 0;
        for (int i = 0; i < FH; i++) mean += fluxHist[i];
        mean /= FH;
        for (int i = 0; i < FH; i++) var += (fluxHist[i] - mean) * (fluxHist[i] - mean);
        float thr = Math.max(8f, mean + 1.6f * (float) Math.sqrt(var / FH));
        fluxHist[fh] = flux;
        fh = (fh + 1) % FH;
        // bekleme süresi ses zamanında ölçülür (parça parça işlenen ses gerçek zamanlı gelmez); bas için eğimsiz ayrı kazanç
        long audioUs = framesTotal * 1_000_000L / rate;
        bassRef = Math.max(Math.max(bassRef - 0.07f, -50f), bassDb);
        float bn = g * Math.max(0f, Math.min(1f, (bassDb - (bassRef - 40f)) / 40f)); // bas zarfı 0..1 (kendi kazancı)
        boolean hit = warm == 0 && g > 0.3f && flux > thr * 1.1f && bassDb > bassRef - 30f && audioUs - lastBeatUs > 170_000;
        if (warm > 0) warm--;
        float strength = 0f;
        if (hit) {
            lastBeatUs = audioUs;
            strength = Math.min(1f, (flux / thr - 1f) * 1.5f);
        }
        float lv = (float) Math.min(1.0, Math.sqrt(midAcc / HOP) * 3.0 * g);
        float tot = midAcc + sideAcc;
        float st = tot > 1e-9f ? (float) Math.min(1.0, Math.sqrt(sideAcc / tot) * 1.5) : 0f;
        synchronized (this) {
            for (int k = 0; k < BANDS; k++) accBands[k] = Math.max(accBands[k], out[k]);
            accLevel = Math.max(accLevel, lv);
            accBass = Math.max(accBass, bn);
            lastBass = bn;
            lastBands = out;
            lastLevel = lv;
            stereo = st;
            if (hit) {
                beat = true;
                accStrength = Math.max(accStrength, strength);
            }
        }
    }

    /** Eklenti için son çerçeve; vuruş bayrağı okununca sıfırlanır. */
    public synchronized Snapshot take() {
        Snapshot s = new Snapshot(accBands, accLevel, stereo, beat, accStrength, accBass);
        beat = false;
        accStrength = 0f;
        accBands = lastBands.clone(); // bir sonraki aralık son kareden başlar
        accLevel = lastLevel;
        accBass = lastBass;
        return s;
    }

    public static final class Snapshot {
        public final float[] bands;
        public final float level, stereo;
        public final boolean beat;
        public final float strength, bass;

        Snapshot(float[] bands, float level, float stereo, boolean beat, float strength, float bass) {
            this.strength = strength;
            this.bass = bass;
            this.bands = bands;
            this.level = level;
            this.stereo = stereo;
            this.beat = beat;
        }
    }

    @Override
    protected void onFlush() {
        framesTotal = 0;
        framesUs = 0;
        epoch++;
        Runnable h = flushHook;
        if (h != null) h.run();
        rpos = 0; hop = 0;
        java.util.Arrays.fill(ring, 0f);
        java.util.Arrays.fill(fluxHist, 0f);
        midAcc = 0;
        sideAcc = 0;
        synchronized (this) {
            accBands = new float[BANDS];
            lastBands = new float[BANDS];
            accLevel = 0;
            lastLevel = 0;
            accStrength = 0;
            accBass = 0;
            lastBass = 0;
        }
        java.util.Arrays.fill(prevBin, 0f);
        lastBeatUs = -1_000_000_000L;
        warm = 3;
        bassRef = -50f;
        ref = -30f;
    }

    @Override
    protected void onReset() {
        onFlush();
    }
}
