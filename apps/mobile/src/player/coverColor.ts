/**
 * Kapaktan baskın renk (JS tarafı). Yerel dosyası olmayan (akış) şarkılarda native `getCover` çalışmadığı için renk burada çıkarılır.
 * Native `dominant()` ile aynı mantık: doygun ve orta parlak pikselleri öne çıkaran ağırlıklı ortalama.
 * Uzak adreslerde tuval CORS yüzünden kilitlenebilir; o durumda null döner.
 */
export function coverColor(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 32;
        c.height = 32;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, 32, 32);
        const d = ctx.getImageData(0, 0, 32, 32).data;
        let r = 0, g = 0, b = 0, ws = 0;
        for (let i = 0; i < d.length; i += 4) {
          const R = d[i] / 255, G = d[i + 1] / 255, B = d[i + 2] / 255;
          const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
          const s = mx === 0 ? 0 : (mx - mn) / mx;
          const w = 0.05 + s * mx * (mx > 0.15 ? 1 : 0.2);
          r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; ws += w;
        }
        if (ws === 0) return resolve(null);
        const R = r / ws / 255, G = g / ws / 255, B = b / ws / 255;
        const mx = Math.max(R, G, B), mn = Math.min(R, G, B), dl = mx - mn;
        let h = 0;
        if (dl > 0) {
          h = mx === R ? ((G - B) / dl) % 6 : mx === G ? (B - R) / dl + 2 : (R - G) / dl + 4;
          h *= 60;
          if (h < 0) h += 360;
        }
        let s = mx === 0 ? 0 : dl / mx;
        let v = mx;
        s = Math.max(s, Math.min(0.55, s + 0.12));
        v = Math.max(0.38, Math.min(0.72, v));
        // hsv -> rgb
        const cc = v * s, x = cc * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - cc;
        const [rr, gg, bb] = h < 60 ? [cc, x, 0] : h < 120 ? [x, cc, 0] : h < 180 ? [0, cc, x] : h < 240 ? [0, x, cc] : h < 300 ? [x, 0, cc] : [cc, 0, x];
        const hex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
        resolve(`#${hex(rr)}${hex(gg)}${hex(bb)}`);
      } catch {
        resolve(null); // tuval kilitli (CORS)
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
