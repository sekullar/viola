import { useEffect, useRef, useState } from "react";
import { ViolaPlayer, type VizFrame } from "../player/native";

const MODES = ["Çubuklar", "Halka", "Dalga", "Parçacıklar"] as const;
const MODE_KEY = "viola.viz.mode";

function loadMode() {
  try {
    const n = Number(localStorage.getItem(MODE_KEY));
    return n >= 0 && n < MODES.length ? n : 0;
  } catch {
    return 0;
  }
}

type Particle = { x: number; y: number; vx: number; vy: number; life: number; size: number };

/** Kontrastı artırır: sessiz kısımlar çöker, yüksek kısımlar belirgin zıplar. */
export const VIZ_DELAY_KEY = "viola.viz.delay";
export const VIZ_PUNCH_KEY = "viola.viz.punch";
export function loadVizPunch() {
  try {
    const raw = localStorage.getItem(VIZ_PUNCH_KEY);
    const n = raw === null ? 1 : Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.min(1.5, n)) : 1;
  } catch {
    return 1;
  }
}
export const VIZ_COMP_KEY = "viola.viz.comp";
/** Karşıt renk: görselleştirme, albüm tonunun tam tersi renkte çizilir (varsayılan açık). */
export function loadVizComp() {
  try {
    return localStorage.getItem(VIZ_COMP_KEY) !== "0";
  } catch {
    return true;
  }
}
export const VIZ_BASS_KEY = "viola.viz.bass";
/** Bas vurgusu çarpanı (1 = varsayılan, hafif bas ağırlıklı). */
export function loadVizBass() {
  try {
    const raw = localStorage.getItem(VIZ_BASS_KEY);
    const n = raw === null ? 1 : Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.min(1.5, n)) : 1;
  } catch {
    return 1;
  }
}
/** "#rrggbb" → ton (0..360) ve doygunluk (0..1); çözülemezse null. */
function hueOf(hex: string | null): { h: number; s: number } | null {
  const mm = hex ? /^#?([0-9a-f]{6})$/i.exec(hex.trim()) : null;
  if (!mm) return null;
  const n = parseInt(mm[1], 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return { h: 0, s: 0 };
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  const l = (mx + mn) / 2;
  return { h, s: d / (1 - Math.abs(2 * l - 1)) };
}
export const VIZ_AUTO_KEY = "viola.viz.auto";
export function loadVizAuto() {
  try {
    return localStorage.getItem(VIZ_AUTO_KEY) === "1";
  } catch {
    return false;
  }
}
/** Veri hattı + köprü + çizim gecikmesi payı: ölçülen gecikmeden düşülür. */
const PIPE_MS = 30;
export function loadVizDelay() {
  try {
    const n = Number(localStorage.getItem(VIZ_DELAY_KEY));
    return Number.isFinite(n) && localStorage.getItem(VIZ_DELAY_KEY) !== null ? Math.max(0, Math.min(600, n)) : 220;
  } catch {
    return 220;
  }
}

/** Kapak karesinin altına taşan alan (rem): başlık ve ilerleme çubuğu bölgesine kadar. Alt kısım maskeyle solar. */
const EXTEND_REM = 7.5;
/** Çubuk modunda taban, tuvalin altından bu kadar yukarıdadır (px): çubuklar başlığın arkasından yükselir. */
const BAR_FOOT = 70;

const punch = (v: number) => Math.min(1, Math.pow(Math.max(0, v), 1.7) * 1.35);

/** Kapağın arka yüzü: yerel FFT paketlerini canvas'a çizer. Yalnız bağlıyken analiz açılır (üst katman mount eder). */
export function Visualizer({ tint, free = true, bleed = false }: { tint: string | null; free?: boolean; bleed?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState(loadMode);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const tintRef = useRef(tint);
  tintRef.current = tint;
  const press = useRef<number | undefined>(undefined);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const fit = () => {
      cv.width = cv.clientWidth * dpr;
      cv.height = cv.clientHeight * dpr;
    };
    fit();

    const N = 32;
    const smooth = new Float32Array(N); // anlık yükseklik (hızlı yükselir)
    const peaks = new Float32Array(N); // üstte yavaş düşen tepe işaretleri
    let level = 0; // yumuşatılmış ses şiddeti
    let bass = 0; // bas enerjisi
    let pulse = 0; // vuruşta 1'e çıkar, hızla söner
    let spin = 0;
    let hueShift = 0;
    const B = loadVizBass(); // bas vurgusu
    const comp = loadVizComp();
    let baseHue = comp ? 170 : 300; // yumuşak geçişli ana ton
    const parts: Particle[] = [];
    let alive = true;
    let raf = 0;
    let last = 0;
    let lastBuzz = 0;

    // Ses hattından alınan kare, hoparlöre gitmeden önce okunur (ses tamponu kadar önde). Kareyi gecikmeyle çiz.
    const manual = loadVizDelay();
    const punchK = loadVizPunch(); // kullanıcı: vuruş hareketi 0..1.5
    let calmLvl = 0.3; // ~1 sn ortalama ses şiddeti: sakin şarkıda vuruş hareketi küçülür
    const auto = loadVizAuto();
    const queue: { t: number; f: VizFrame }[] = [];
    let lastT = 0;
    const onIncoming = (f: VizFrame) => {
      const lead = f.lead ?? -1;
      const delay = auto && lead >= 0 ? Math.max(0, lead - PIPE_MS) : manual;
      if (delay <= 0) onFrame(f);
      else {
        const t = Math.max(performance.now() + delay, lastT); // gecikme azalsa da kareler sırasını korur
        lastT = t;
        queue.push({ t, f });
        if (queue.length > 60) queue.splice(0, queue.length - 60);
      }
    };
    const onFrame = (f: VizFrame) => {
      let b = 0;
      for (let i = 0; i < N; i++) {
        const v = Math.min(1, punch(f.bands[i] ?? 0) * (i < 16 ? 1 + 0.2 * B * (1 - i / 16) : 1)); // bas bantlarına hafif ağırlık
        smooth[i] = v > smooth[i] ? smooth[i] + (v - smooth[i]) * 0.85 : smooth[i] * 0.55 + v * 0.45;
        if (smooth[i] > peaks[i]) peaks[i] = smooth[i];
        if (i < 5) b += smooth[i];
      }
      const bt = f.bass !== undefined ? punch(f.bass) : b / 5; // yerel bas zarfı (bin 1-4, kendi kazancı)
      bass = bt > bass ? bass + (bt - bass) * 0.75 : bass * 0.88 + bt * 0.12; // hızlı yükselir, yavaş çöker: ağır his
      level = level * 0.5 + punch(f.level) * 0.5;
      calmLvl = calmLvl * 0.97 + f.level * 0.03;
      if (f.beat) {
        // sert kick büyük, hafif vuruş küçük nabız; sakin şarkıda (düşük ses şiddeti) ve kullanıcı ayarıyla daha da küçük
        const calm = Math.max(0.35, Math.min(1, calmLvl / 0.3));
        pulse = Math.max(pulse, (0.3 + 0.7 * (f.strength ?? 1)) * calm * punchK);
        const w = cv.width, h = cv.height;
        const n = 10 + Math.round(level * 14) + Math.round((f.strength ?? 0.5) * 8 * B * calm);
        for (let k = 0; k < n && parts.length < 220; k++) {
          const a = Math.random() * Math.PI * 2;
          const sp = (2 + Math.random() * 6) * dpr * (0.6 + level);
          parts.push({ x: w / 2, y: h / 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, size: 2 + Math.random() * 4 });
        }
        // Güçlü vuruşta kısa titreşim: sesi parmakla da hissettirir (en fazla ~7 kez/sn).
        const now = performance.now();
        if (level > 0.45 && now - lastBuzz > 140) {
          lastBuzz = now;
          try {
            navigator.vibrate?.(18);
          } catch {
            /* titreşim yok */
          }
        }
      }
      let hi = 0;
      for (let i = 18; i < N; i++) hi += smooth[i];
      hueShift = hueShift * 0.9 + (hi / (N - 18)) * 90 * 0.1;
    };

    let handle: { remove: () => Promise<void> } | undefined;
    ViolaPlayer.addListener("viz", onIncoming).then((h) => {
      if (alive) handle = h;
      else h.remove();
    });

    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 16) return; // ~60 fps; veri 30 Hz gelir, aradaki kareler söner/yumuşar
      last = t;
      const nowMs = performance.now();
      while (queue.length && queue[0].t <= nowMs) onFrame(queue.shift()!.f);
      if (queue.length > 60) queue.splice(0, queue.length - 60);
      const w = cv.width, h = cv.height;
      ctx.clearRect(0, 0, w, h);

      // yaşayan renk: tizlik ve vuruşla kayar, vuruşta parlar
      let hue: number;
      let light: number;
      let bottom: string;
      if (comp) {
        // albüm tonunun tam tersi (hue+180); gri kapaklarda sabit turkuaz. Şarkı değişince ton kısa yoldan kayar.
        const c = hueOf(tintRef.current);
        const th = c && c.s > 0.18 ? (c.h + 180) % 360 : 170;
        const dh = ((th - baseHue + 540) % 360) - 180;
        baseHue = (baseHue + dh * 0.035 + 360) % 360;
        hue = (baseHue + hueShift * 0.25 - bass * 14 + 360) % 360;
        light = 63 + pulse * 16;
        bottom = `hsl(${(hue + 330) % 360} 92% 56%)`;
      } else {
        hue = (300 + hueShift - bass * 40 + 360) % 360;
        light = 62 + pulse * 18;
        bottom = `hsl(${(hue + 40) % 360} 90% 55%)`;
      }
      const top = `hsl(${hue} 95% ${light}%)`;
      const grad = ctx.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, bottom);
      grad.addColorStop(1, top);
      ctx.fillStyle = grad;
      ctx.strokeStyle = grad;
      ctx.shadowBlur = 0;

      // peak işaretleri yavaş iner
      for (let i = 0; i < N; i++) peaks[i] = Math.max(smooth[i], peaks[i] - 0.012);

      const m = modeRef.current;
      // vuruşta tüm çizim bir an büyür (kapağın kalp atışı gibi)
      const cal = Math.max(0.35, Math.min(1, calmLvl / 0.3)); // sakin şarkıda bas hareketi de küçülür
      const kick = 1 + pulse * (0.07 + 0.025 * B) + bass * (0.03 + 0.015 * B) * cal * punchK;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(kick, kick);
      ctx.translate(-w / 2, -h / 2);

      if (m === 0) {
        // Sabit genişlikte çubuklar: stereo ya da vuruş çubukların yerini/genişliğini değiştirmez.
        const gap = 3 * dpr;
        const pad = 6 * dpr;
        const bw = (w - pad * 2 - gap * (N - 1)) / N;
        // taban çizgisinde bas ışıması
        ctx.globalAlpha = Math.min(0.55, 0.12 + bass * 0.45 * B * cal);
        ctx.fillRect(pad, h - (free ? BAR_FOOT : 8) * dpr, w - pad * 2, 3 * dpr + bass * 10 * dpr * B * cal);
        ctx.globalAlpha = 1;
        for (let i = 0; i < N; i++) {
          const x = pad + i * (bw + gap);
          const foot = (free ? BAR_FOOT : 8) * dpr;
          const bh = Math.max(4 * dpr, Math.min(1.08, smooth[i] + pulse * 0.1) * (h - foot) * 0.92);
          ctx.beginPath();
          ctx.roundRect(x, h - foot - bh, bw, bh, bw / 2);
          ctx.fill();
          // tepe işareti
          const py = h - foot - Math.min(1.05, peaks[i]) * (h - foot) * 0.92 - 7 * dpr;
          ctx.globalAlpha = 0.85;
          ctx.fillRect(x, py, bw, 3 * dpr);
          ctx.globalAlpha = 1;
        }
      } else if (m === 1) {
        const cx = w / 2, cy = h / 2, s = Math.min(w, h);
        const r0 = s * (0.2 + bass * (0.1 + 0.08 * B) * cal + pulse * 0.06);
        spin += 0.004 + level * 0.03 + bass * 0.008 * B * cal;
        ctx.lineWidth = 3.2 * dpr;
        ctx.lineCap = "round";
        for (let i = 0; i < 72; i++) {
          const a = (i / 72) * Math.PI * 2 + spin;
          const v = smooth[Math.floor((i < 36 ? i : 71 - i) * (N / 36))];
          const r1 = r0 + 5 * dpr + v * s * 0.3;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
        // iç halka vuruşla nefes alır
        ctx.globalAlpha = 0.35 + pulse * 0.4;
        ctx.beginPath();
        ctx.arc(cx, cy, r0 * (0.55 + bass * 0.35), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (m === 2) {
        // Dolu ve aynalı dalga: ortadan iki yana
        const mid = h / 2;
        ctx.beginPath();
        ctx.moveTo(0, mid);
        for (let i = 0; i < N; i++) {
          const x = (i / (N - 1)) * w;
          const amp = (smooth[i] * 0.85 + pulse * 0.08 + bass * 0.1 * B * cal * (1 - i / (N - 1))) * h * 0.46;
          ctx.lineTo(x, mid - amp * (0.7 + 0.3 * Math.sin(i * 0.9 + t / 160)));
        }
        for (let i = N - 1; i >= 0; i--) {
          const x = (i / (N - 1)) * w;
          const amp = (smooth[i] * 0.85 + pulse * 0.08 + bass * 0.1 * B * cal * (1 - i / (N - 1))) * h * 0.46;
          ctx.lineTo(x, mid + amp * (0.7 + 0.3 * Math.sin(i * 0.9 + t / 160 + 1.3)));
        }
        ctx.closePath();
        ctx.globalAlpha = 0.9;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        for (let i = parts.length - 1; i >= 0; i--) {
          const p = parts[i];
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.985;
          p.vy *= 0.985;
          p.life -= 0.016;
          if (p.life <= 0) {
            parts.splice(i, 1);
            continue;
          }
          ctx.globalAlpha = Math.min(1, p.life * 1.3);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * dpr * (0.5 + p.life) * (0.8 + level), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, Math.min(w, h) * (0.08 + level * 0.16 + pulse * 0.07), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      pulse *= 0.84;
    };
    raf = requestAnimationFrame(draw);
    ViolaPlayer.vizEnable({ enabled: true }).catch(() => {});

    const onVis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(draw);
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("resize", fit);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("resize", fit);
      handle?.remove();
      ViolaPlayer.vizEnable({ enabled: false }).catch(() => {});
    };
  }, []);

  // Basılı tutunca mod değişir ve hatırlanır.
  const start = () => {
    press.current = window.setTimeout(() => {
      const n = (modeRef.current + 1) % MODES.length;
      setMode(n);
      try {
        localStorage.setItem(MODE_KEY, String(n));
      } catch {
        /* yok say */
      }
      press.current = undefined;
    }, 550);
  };
  const stop = () => {
    if (press.current) clearTimeout(press.current);
    press.current = undefined;
  };

  return (
    <div className="absolute inset-0" onPointerDown={start} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}>
      {/* Tuval kare kutudan taşar: altındaki başlık/ilerleme bölgesine uzanır, dokunmaları engellemez ve altta solar. */}
      <canvas
        ref={ref}
        className="pointer-events-none absolute"
        style={
          bleed
            ? {
                // AOD: solda kalır, tam ekran yüksekliğini kullanır, sağa (yazıya) doğru taşar ve kenarında solar
                left: "-1.5rem",
                top: "-1.5rem",
                width: "58vw",
                height: "calc(100% + 3rem)",
                WebkitMaskImage: "linear-gradient(to right, #000 70%, transparent 100%)",
                maskImage: "linear-gradient(to right, #000 70%, transparent 100%)",
              }
            : free
            ? {
                // kenardan kenara: oynatıcının yan boşluğu (1.75rem) kadar sağa-sola taşar
                left: "-1.25rem",
                top: 0,
                width: "calc(100% + 2.5rem)",
                height: `calc(100% + ${EXTEND_REM}rem)`,
                WebkitMaskImage: `linear-gradient(to bottom, #000 calc(100% - ${EXTEND_REM}rem), rgba(0,0,0,.55) calc(100% - 5.5rem), transparent 100%)`,
                maskImage: `linear-gradient(to bottom, #000 calc(100% - ${EXTEND_REM}rem), rgba(0,0,0,.55) calc(100% - 5.5rem), transparent 100%)`,
              }
            : { left: 0, top: 0, width: "100%", height: "100%" }
        }
      />
    </div>
  );
}
