import type { LocalTrack } from "./native";

/**
 * Dinleme geçmişi, Anasayfa verisi ve Wrapped sözleşmesi.
 * Arayüz (agy) bu tiplere göre yazılır; veriyi üreten mantık src/player/stats.ts içindedir. Burayı değiştirme.
 */

export type ArtistStat = { artist: string; plays: number; ms: number; /** O sanatçının en çok çalınan yerel şarkısı (kapak için). */ trackUri?: string };

export type TrackStat = {
  /** "sanatçı\u0001başlık" küçük harf (userData.trackKey ile aynı). */
  key: string;
  title: string;
  artist: string;
  plays: number;
  /** Gerçekten dinlenen toplam süre (ms). */
  ms: number;
  lastPlayed: number;
  /** Yerel dosya varsa <TrackArt uri> için; akış şarkısıysa yok. */
  uri?: string;
  /** Yerel şarkının tamamı (çalmak için); yoksa undefined. */
  track?: LocalTrack;
};

export type Mix = {
  id: "most" | "week" | "forgotten" | "new";
  title: string;
  subtitle: string;
  /** Çalınabilir yerel şarkılar (en fazla 50). Boşsa kart gösterilmez. */
  tracks: LocalTrack[];
};

export type RecognizedItem = { title: string; artist: string; cover?: string; at: number };

export type HomeData = {
  /** Kaldığı yerden devam: son çalınan yerel şarkı ve konumu. Yoksa null. */
  resume: { track: LocalTrack; positionMs: number } | null;
  /** Son çalınanlar (en yeni önce, tekrarsız, en çok 12). */
  recent: TrackStat[];
  /** Hızlı ızgara için sayılar. */
  counts: { liked: number; recentlyAdded: number; downloaded: number };
  /** Son eklenen (en yeni indirilen/eklenen) yerel şarkılar, en çok 20. */
  recentlyAdded: LocalTrack[];
  mixes: Mix[];
  recognized: RecognizedItem[];
  /** En çok dinlenen sanatçı (Keşfet kartı "X'e benzer şarkılar" için). Yoksa null. */
  topArtist: string | null;
  /** Toplam kayıtlı dinleme sayısı; 0 ise arayüz boş durum gösterir. */
  totalPlays: number;
  /** Wrapped için en az bir dönemde veri var mı. */
  wrappedReady: boolean;
};

export type WrappedPeriod = "week" | "month" | "year";

export type WrappedData = {
  period: WrappedPeriod;
  /** "Bu hafta", "Aralık 2026", "2026" gibi. */
  label: string;
  /** Dönem sınırları (ms, epoch). */
  from: number;
  to: number;
  hasData: boolean;
  /** Kaydın başladığı gün (ms) ve dönemin tamamını kapsamıyorsa true: "Beta" etiketi için. */
  partial: boolean;
  totalMs: number;
  totalPlays: number;
  uniqueTracks: number;
  uniqueArtists: number;
  activeDays: number;
  longestStreak: number;
  topTracks: TrackStat[]; // en çok 5
  topArtists: ArtistStat[]; // en çok 5
  /** 24 öğe: saat başına dinlenen dakika. */
  hourMinutes: number[];
  /** 7 öğe, Pazartesi=0: gün başına dinlenen dakika. */
  weekdayMinutes: number[];
  peakHour: number; // 0..23
  peakWeekday: number; // 0=Pazartesi
  /** En çok dinlenen gün. */
  topDay: { date: string; minutes: number } | null;
  /** Dönemde ilk kez dinlenen şarkı sayısı. */
  newDiscoveries: number;
  persona: { title: string; blurb: string };
  /** Üst şarkının kapağından çıkarılacak ana renk (hsl/hex) varsa; yoksa null (arayüz temayı kullanır). */
  tint: string | null;
};
