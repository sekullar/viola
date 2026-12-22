package com.viola.app;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;

/**
 * Basit ses parmak izi (Haitsma–Kalker benzeri): 5512 Hz mono PCM, 2048 örnek pencere, 128 örnek adım,
 * 300–2000 Hz arası 17 logaritmik bant; her kare için komşu bant enerji farklarının zamandaki değişim işaretinden 16 bit.
 * Spotify'ın 30 sn önizlemesi adayın içinde kaydırılarak aranır; en düşük bit hata oranı (BER) döner.
 * Ölçüm (PC prototipi): aynı kayıt ~0,04; aynı şarkının slowed/super slowed/orijinal sürümleri ~0,47.
 */
final class AudioPrint {
    static final int SR = 5512;
    private static final int N = 2048, HOP = 128, BANDS = 17;
    private static final int[] BIN = new int[BANDS + 1];
    private static final float[] WIN = new float[N];

    static {
        for (int b = 0; b <= BANDS; b++) {
            double f = 300.0 * Math.pow(2000.0 / 300.0, b / (double) BANDS);
            BIN[b] = (int) Math.round(f * N / SR);
        }
        for (int i = 0; i < N; i++) WIN[i] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
    }

    /** s16le mono PCM dosyasını okur. */
    static float[] readPcm(File f) throws Exception {
        long len = f.length() / 2;
        float[] x = new float[(int) len];
        byte[] buf = new byte[65536];
        int k = 0;
        try (InputStream in = new BufferedInputStream(new FileInputStream(f))) {
            int n, carry = -1;
            while ((n = in.read(buf)) > 0) {
                int i = 0;
                if (carry >= 0 && n > 0) {
                    if (k < x.length) x[k++] = (short) ((buf[0] << 8) | carry);
                    i = 1;
                    carry = -1;
                }
                for (; i + 1 < n; i += 2) if (k < x.length) x[k++] = (short) ((buf[i + 1] << 8) | (buf[i] & 0xff));
                if (i < n) carry = buf[i] & 0xff;
            }
        }
        return x;
    }

    static int[] fingerprint(float[] x) {
        int nf = (x.length - N) / HOP;
        if (nf < 2) return new int[0];
        float[] re = new float[N], im = new float[N];
        double[] prevD = new double[BANDS - 1], d = new double[BANDS - 1];
        double[] e = new double[BANDS];
        int[] out = new int[nf - 1];
        for (int f = 0; f < nf; f++) {
            int o = f * HOP;
            for (int i = 0; i < N; i++) {
                re[i] = x[o + i] * WIN[i];
                im[i] = 0;
            }
            fft(re, im);
            for (int b = 0; b < BANDS; b++) {
                double s = 0;
                for (int i = BIN[b]; i < BIN[b + 1]; i++) s += re[i] * re[i] + im[i] * im[i];
                e[b] = s;
            }
            for (int b = 0; b < BANDS - 1; b++) d[b] = e[b] - e[b + 1];
            if (f > 0) {
                int bits = 0;
                for (int b = 0; b < BANDS - 1; b++) if (d[b] - prevD[b] > 0) bits |= 1 << b;
                out[f - 1] = bits;
            }
            double[] t = prevD;
            prevD = d;
            d = t;
        }
        return out;
    }

    /** {en düşük BER, kayma saniyesi}. */
    static double[] bestBer(int[] p, int[] c) {
        if (c.length < p.length) {
            int[] t = p;
            p = c;
            c = t;
        }
        if (p.length == 0) return new double[] { 1, -1 };
        int best = Integer.MAX_VALUE, at = -1;
        for (int off = 0; off + p.length <= c.length; off++) {
            int err = 0;
            for (int i = 0; i < p.length && err < best; i++) err += Integer.bitCount(p[i] ^ c[off + i]);
            if (err < best) {
                best = err;
                at = off;
            }
        }
        return new double[] { best / (16.0 * p.length), at * HOP / (double) SR };
    }

    /** Yerinde radix-2 FFT (N = 2048). */
    private static void fft(float[] re, float[] im) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                float t = re[i];
                re[i] = re[j];
                re[j] = t;
                t = im[i];
                im[i] = im[j];
                im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double ang = -2 * Math.PI / len;
            float wr = (float) Math.cos(ang), wi = (float) Math.sin(ang);
            for (int i = 0; i < n; i += len) {
                float cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++) {
                    int a = i + k, b = a + len / 2;
                    float xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                    float ncr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = ncr;
                }
            }
        }
    }
}
