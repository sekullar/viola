/**
 * Wrapped renk motoru: `data.tint` (hex veya hsl) varsa ondan türetir,
 * yoksa Viola'nın imza mor/pembe/fuşya paletini kullanır.
 * Her slayt için uyumlu ama özgün atmosfer renkleri üretir.
 */

export type SlideTheme = {
  bg: string;
  orbA: string;
  orbB: string;
  accent: string;
  accentSoft: string;
};

function parseHue(tint: string | null): number {
  if (!tint) return 292; // Viola moru (#9e00b3 ≈ hsl(293, 100%, 35%))
  const s = tint.trim();

  // hsl(280, 70%, 50%) veya hsl(280 70% 50%)
  const hsl = s.match(/^hsla?\(\s*([\d.]+)/i);
  if (hsl) return ((Number(hsl[1]) % 360) + 360) % 360;

  // #rrggbb veya #rgb
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    if (d === 0) return 292;
    let hue = 0;
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    return ((Math.round(hue * 60) % 360) + 360) % 360;
  }

  return 292;
}

const SLIDE_OFFSETS = [
  0,   // 0: Açılış (ana tema)
  28,  // 1: Toplam dakika (fuşya-mercan)
  0,   // 2: #1 şarkı (tam tint rengi)
  -26, // 3: İlk 5 şarkı (elektrik mor-indigo)
  46,  // 4: İlk 5 sanatçı (sıcak pembe-gül)
  -74, // 5: En yoğun saat (gece mavisi-turkuaz)
  -118,// 6: Haftanın günleri (zümrüt-camgöbeği)
  72,  // 7: Seri & aktif gün (ateş kehribar-mercan)
  -48, // 8: Keşifler (kozmik safir-mor)
  18,  // 9: Dinleme kişiliği (holo-eflatun)
  0,   // 10: Kapanış (ana imza palet)
];

export function getSlideTheme(tint: string | null, slideIndex: number): SlideTheme {
  const baseHue = parseHue(tint);
  const shift = SLIDE_OFFSETS[slideIndex % SLIDE_OFFSETS.length] ?? 0;
  const h1 = ((baseHue + shift) % 360 + 360) % 360;
  const h2 = (h1 + 42) % 360;

  return {
    bg: `linear-gradient(155deg, hsl(${h1}, 58%, 11%) 0%, hsl(${h2}, 52%, 7%) 54%, #07050a 100%)`,
    orbA: `hsl(${h1}, 90%, 54%)`,
    orbB: `hsl(${h2}, 88%, 56%)`,
    accent: `hsl(${h1}, 95%, 72%)`,
    accentSoft: `hsla(${h1}, 90%, 62%, 0.22)`,
  };
}

export function getBaseHue(tint: string | null): number {
  return parseHue(tint);
}
