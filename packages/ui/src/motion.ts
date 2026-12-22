/**
 * Hareket (animasyon) ayarları. CSS değişkenlerine yazılır, bileşenler değişkenleri okur;
 * yani ayar değişince yeniden render gerekmeden animasyonlar güncellenir.
 */
export type MotionSettings = {
  /** Oynatıcı açılış süresi (ms) */
  sheetOpenMs: number;
  /** Oynatıcı kapanış süresi (ms) */
  sheetCloseMs: number;
  /** Butondan elini çekince geri dönüş süresi (ms) */
  pressMs: number;
  /** Sönümleme: düşük = daha çok yaylanır, 1'e yakın = yaylanmaz */
  damping: number;
  /** Sertlik: yüksek = süre içinde daha erken oturur */
  stiffness: number;
  /** Oynatıcı açılınca arka planın kararma miktarı (0 = yok, 1 = tam siyah) */
  scrim: number;
  /** Oynatıcı açılınca arkadaki sayfanın küçülme oranı (0 = küçülmez) */
  bgScale: number;
  /** Sayfa geçişi ve liste girişi süresi (ms) */
  pageMs: number;
};

export const defaultMotion: MotionSettings = {
  sheetOpenMs: 900,
  sheetCloseMs: 520,
  pressMs: 600,
  damping: 0.85,
  stiffness: 11,
  scrim: 0.6,
  bgScale: 0.06,
  pageMs: 450,
};

const POINTS = 44;

/** Sönümlü yay denkleminden CSS linear() noktaları üretir (0 -> 1, 1'i aşabilir). */
export function springPoints(damping: number, stiffness: number): number[] {
  const z = Math.min(0.99, Math.max(0.2, damping));
  const w = Math.max(2, stiffness);
  const wd = w * Math.sqrt(1 - z * z);
  const pts: number[] = [];
  for (let i = 0; i <= POINTS; i++) {
    const t = i / POINTS;
    const x = 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
    pts.push(Number(x.toFixed(4)));
  }
  pts[POINTS] = 1;
  return pts;
}

export function springCss(damping: number, stiffness: number): string {
  return `linear(${springPoints(damping, stiffness).join(", ")})`;
}

/** Eğrinin hedefi ne kadar aştığı (yüzde). */
export function overshootPercent(damping: number, stiffness: number): number {
  return Math.max(0, (Math.max(...springPoints(damping, stiffness)) - 1) * 100);
}

export function applyMotion(m: MotionSettings, root: HTMLElement = document.documentElement) {
  root.style.setProperty("--ease-spring", springCss(m.damping, m.stiffness));
  root.style.setProperty("--dur-sheet-open", `${m.sheetOpenMs}ms`);
  root.style.setProperty("--dur-sheet-close", `${m.sheetCloseMs}ms`);
  root.style.setProperty("--dur-press", `${m.pressMs}ms`);
  root.style.setProperty("--scrim-opacity", String(m.scrim));
  root.style.setProperty("--bg-scale", String(m.bgScale));
  root.style.setProperty("--dur-page", `${m.pageMs}ms`);
}
