package com.viola.app;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.CRC32;

/**
 * Shazam ses imzası üretici: SongRec (Rust, GPLv3) / shazamio (Python, MIT) algoritmasının Java'ya aktarımı.
 * Girdi: 16 kHz mono 16 bit örnekler (128'lik parçalar halinde işlenir). Çıktı: "data:audio/vnd.shazam.sig;base64,..." için ham ikili imza.
 * Android bağımlılığı yoktur (PC'de de derlenip denenebilir).
 */
final class ShazamSig {
    static final int RATE = 16000;
    private static final int N = 2048, BINS = 1025, RING = 256;

    private static final double[] HANN = new double[N];
    private static final double[] COS = new double[N / 2], SIN = new double[N / 2];
    private static final int[] REV = new int[N];

    static {
        // np.hanning(2050)[1:-1]
        for (int i = 0; i < N; i++) HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 1) / 2049.0);
        for (int i = 0; i < N / 2; i++) {
            COS[i] = Math.cos(-2 * Math.PI * i / N);
            SIN[i] = Math.sin(-2 * Math.PI * i / N);
        }
        int bits = 11;
        for (int i = 0; i < N; i++) REV[i] = Integer.reverse(i) >>> (32 - bits);
    }

    private static final class Peak {
        final int fft, mag, bin;

        Peak(int fft, int mag, int bin) {
            this.fft = fft;
            this.mag = mag;
            this.bin = bin;
        }
    }

    private final short[] ring = new short[N];
    private int ringPos;
    private final double[][] fftOut = new double[RING][BINS];
    private int fftPos, fftWritten;
    private final double[][] spread = new double[RING][BINS];
    private int spreadPos, spreadWritten;
    private final double[] re = new double[N], im = new double[N];
    private long samples;
    @SuppressWarnings("unchecked")
    private final List<Peak>[] bands = new List[] { new ArrayList<Peak>(), new ArrayList<Peak>(), new ArrayList<Peak>(), new ArrayList<Peak>() };

    /** İşlenen örnek sayısı (imzanın süresi = samples / 16000). */
    long samples() {
        return samples;
    }

    int peakCount() {
        int n = 0;
        for (List<Peak> b : bands) n += b.size();
        return n;
    }

    /** Örnekleri ekler; 128'lik tam parçalar işlenir (artan kısım çağıranda tutulmalı: len 128'in katı olmalı). */
    void feed(short[] s, int off, int len) {
        samples += len;
        for (int p = 0; p + 128 <= len; p += 128) {
            doFft(s, off + p);
            doSpreading();
            if (spreadWritten >= 46) doRecognition();
        }
    }

    private void doFft(short[] s, int off) {
        for (int i = 0; i < 128; i++) ring[(ringPos + i) % N] = s[off + i];
        ringPos = (ringPos + 128) % N;
        for (int i = 0; i < N; i++) {
            int j = REV[i];
            re[j] = ring[(ringPos + i) % N] * HANN[i];
            im[j] = 0;
        }
        // Yerinde radix-2 FFT (bit ters sıralı girişle).
        for (int size = 2; size <= N; size <<= 1) {
            int half = size >> 1, step = N / size;
            for (int st = 0; st < N; st += size) {
                for (int k = 0; k < half; k++) {
                    double wr = COS[k * step], wi = SIN[k * step];
                    int a = st + k, b = a + half;
                    double tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                }
            }
        }
        double[] out = fftOut[fftPos];
        for (int i = 0; i < BINS; i++) out[i] = Math.max((re[i] * re[i] + im[i] * im[i]) / (1 << 17), 1e-10);
        fftPos = (fftPos + 1) % RING;
        fftWritten++;
    }

    private void doSpreading() {
        double[] last = fftOut[(fftPos - 1 + RING) % RING];
        double[] sp = spread[spreadPos]; // yazılacak yuva (en eski kayıt; aşağıdaki geçmiş ofsetleri -1,-3,-6 onu kapsamaz)
        System.arraycopy(last, 0, sp, 0, BINS);
        for (int p = 0; p < BINS; p++) {
            if (p < 1023) sp[p] = Math.max(sp[p], Math.max(sp[p + 1], sp[p + 2]));
            double max = sp[p];
            for (int off : new int[] { -1, -3, -6 }) {
                double[] former = spread[((spreadPos + off) % RING + RING) % RING];
                max = Math.max(former[p], max);
                former[p] = max;
            }
        }
        spreadPos = (spreadPos + 1) % RING;
        spreadWritten++;
    }

    private static final int[] NEIGH = { -10, -7, -4, -3, 1, 2, 5, 8 };
    private static final int[] OTHER = { -53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249 };

    private void doRecognition() {
        double[] f46 = fftOut[((fftPos - 46) % RING + RING) % RING];
        double[] s49 = spread[((spreadPos - 49) % RING + RING) % RING];
        for (int b = 10; b < 1015; b++) {
            double v = f46[b];
            if (!(v >= 1.0 / 64 && v >= s49[b - 1])) continue;
            double maxN = 0;
            for (int o : NEIGH) maxN = Math.max(s49[b + o], maxN);
            if (!(v > maxN)) continue;
            double maxO = maxN;
            for (int o : OTHER) maxO = Math.max(spread[((spreadPos + o) % RING + RING) % RING][b - 1], maxO);
            if (!(v > maxO)) continue;
            int fftNumber = spreadWritten - 46;
            double mag = Math.log(Math.max(1.0 / 64, v)) * 1477.3 + 6144;
            double before = Math.log(Math.max(1.0 / 64, f46[b - 1])) * 1477.3 + 6144;
            double after = Math.log(Math.max(1.0 / 64, f46[b + 1])) * 1477.3 + 6144;
            double var1 = mag * 2 - before - after;
            if (!(var1 > 0)) continue;
            double var2 = (after - before) * 32 / var1;
            double corrected = b * 64 + var2;
            double hz = corrected * (RATE / 2.0 / 1024 / 64);
            int band;
            if (hz > 250 && hz < 520) band = 0;
            else if (hz > 520 && hz < 1450) band = 1;
            else if (hz > 1450 && hz < 3500) band = 2;
            else if (hz > 3500 && hz < 5500) band = 3;
            else continue;
            bands[band].add(new Peak(fftNumber, (int) mag, (int) corrected));
        }
    }

    /** Şimdiye kadarki imzayı Shazam ikili biçiminde kodlar (durumu değiştirmez; dinlerken ara denemeler için tekrar çağrılabilir). */
    byte[] encode() {
        ByteArrayOutputStream contents = new ByteArrayOutputStream();
        for (int band = 0; band < 4; band++) {
            List<Peak> peaks = bands[band];
            if (peaks.isEmpty()) continue;
            ByteArrayOutputStream pb = new ByteArrayOutputStream();
            int pass = 0;
            for (Peak p : peaks) {
                if (p.fft - pass >= 255) {
                    pb.write(0xff);
                    le32(pb, p.fft);
                    pass = p.fft;
                }
                pb.write(p.fft - pass);
                le16(pb, p.mag);
                le16(pb, p.bin);
                pass = p.fft;
            }
            byte[] pbytes = pb.toByteArray();
            le32(contents, 0x60030040 + band);
            le32(contents, pbytes.length);
            contents.write(pbytes, 0, pbytes.length);
            for (int i = 0; i < (4 - pbytes.length % 4) % 4; i++) contents.write(0);
        }
        byte[] c = contents.toByteArray();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        le32(out, 0xcafe2580); // magic1
        le32(out, 0); // crc32 (sonra doldurulur)
        le32(out, c.length + 8); // size_minus_header
        le32(out, 0x94119c00); // magic2
        le32(out, 0);
        le32(out, 0);
        le32(out, 0);
        le32(out, 3 << 27); // 16000 Hz kimliği = 3
        le32(out, 0);
        le32(out, 0);
        le32(out, (int) (samples + RATE * 0.24));
        le32(out, (15 << 19) + 0x40000);
        le32(out, 0x40000000);
        le32(out, c.length + 8);
        out.write(c, 0, c.length);
        byte[] all = out.toByteArray();
        CRC32 crc = new CRC32();
        crc.update(all, 8, all.length - 8);
        long v = crc.getValue();
        for (int i = 0; i < 4; i++) all[4 + i] = (byte) (v >>> (8 * i));
        return all;
    }

    private static void le32(ByteArrayOutputStream o, int v) {
        for (int i = 0; i < 4; i++) o.write((v >>> (8 * i)) & 0xff);
    }

    private static void le16(ByteArrayOutputStream o, int v) {
        o.write(v & 0xff);
        o.write((v >>> 8) & 0xff);
    }
}
