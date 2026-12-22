import type { CSSProperties } from "react";
import { CloseIcon } from "@viola/ui";
import { FlameIcon, SparklesIcon } from "./icons";
import type { SlideProps } from "./slidesPart1";
import { useCountUp } from "./useCountUp";

const WEEKDAYS_SHORT = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
const WEEKDAYS_FULL = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];

/* ─────────────────────────── SLAYT 7: HAFTANIN GÜNLERİ ─────────────────────────── */
export function WeekdaysSlide({ data, theme }: SlideProps) {
  const days = data.weekdayMinutes.length === 7 ? data.weekdayMinutes : new Array<number>(7).fill(0);
  const maxVal = Math.max(1, ...days);
  const peakIdx = Math.min(6, Math.max(0, data.peakWeekday));

  return (
    <div className="flex h-full w-full flex-col justify-center px-6">
      <p
        style={{ "--d": 0, color: theme.accent } as CSSProperties}
        className="wr-pop-up text-xs font-extrabold uppercase tracking-[0.2em]"
      >
        Haftalık ritmin
      </p>
      <h2
        style={{ "--d": 1 } as CSSProperties}
        className="wr-pop-up mt-1.5 font-display text-[32px] font-black leading-tight tracking-tight text-white"
      >
        En çok <span style={{ color: theme.accent }}>{WEEKDAYS_FULL[peakIdx]}</span> dinledin
      </h2>

      {/* 7 sütunlu dikey çubuk grafiği */}
      <div className="mt-8 flex h-56 items-end justify-between gap-2.5 rounded-3xl border border-white/12 bg-white/[0.05] px-4 pb-4 pt-8 backdrop-blur-sm">
        {days.map((min, idx) => {
          const isPeak = idx === peakIdx;
          const pct = Math.max(10, Math.round((min / maxVal) * 100));
          return (
            <div key={WEEKDAYS_SHORT[idx]} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
              <span
                className={`text-[10px] font-bold tabular-nums ${
                  isPeak ? "text-white" : "text-white/45"
                }`}
              >
                {Math.round(min)}
              </span>
              <div className="relative flex w-full flex-1 items-end">
                <div
                  className="wr-bar-up w-full rounded-t-xl"
                  style={
                    {
                      height: `${pct}%`,
                      background: isPeak
                        ? `linear-gradient(180deg, #ffffff 0%, ${theme.accent} 28%, ${theme.orbA} 100%)`
                        : "rgba(255,255,255,0.22)",
                      "--d": idx,
                    } as CSSProperties
                  }
                />
              </div>
              <span
                className={`font-display text-xs font-extrabold ${
                  isPeak ? "text-white" : "text-white/55"
                }`}
              >
                {WEEKDAYS_SHORT[idx]}
              </span>
            </div>
          );
        })}
      </div>

      {/* Zirve gün kartı (topDay) */}
      {data.topDay && (
        <div
          style={{ "--d": 4 } as CSSProperties}
          className="wr-pop-up mt-5 flex items-center justify-between rounded-2xl border border-white/15 bg-white/[0.08] px-4 py-3.5"
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/55">Zirve günün</p>
            <p className="mt-0.5 font-display text-lg font-extrabold text-white">{data.topDay.date}</p>
          </div>
          <span
            className="rounded-xl px-3.5 py-1.5 font-display text-base font-black tabular-nums text-white"
            style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
          >
            {Math.round(data.topDay.minutes)} dk
          </span>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────── SLAYT 8: SERİ VE AKTİF GÜN ─────────────────────────── */
export function StreakSlide({ data, theme, paused }: SlideProps) {
  const animStreak = useCountUp(data.longestStreak, true, paused, 1000);
  const animActive = useCountUp(data.activeDays, true, paused, 1100);

  // 28 hücreli (4x7) takvim ızgarası hissi: aktif günleri ve seriyi vurgular
  const totalCells = 28;
  const ratio =
    data.period === "week"
      ? Math.min(1, data.activeDays / 7)
      : data.period === "month"
        ? Math.min(1, data.activeDays / 30)
        : Math.min(1, data.activeDays / 365);
  const litCells = Math.max(1, Math.min(totalCells, Math.round(ratio * totalCells)));
  const streakCells = Math.max(1, Math.min(litCells, data.longestStreak));

  return (
    <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
      <div
        style={{ "--d": 0, backgroundColor: theme.accentSoft, color: theme.accent } as CSSProperties}
        className="wr-pop-scale flex h-16 w-16 items-center justify-center rounded-3xl border border-white/20"
      >
        <FlameIcon width={34} height={34} />
      </div>

      <p
        style={{ "--d": 1, color: theme.accent } as CSSProperties}
        className="wr-pop-up mt-4 text-xs font-extrabold uppercase tracking-[0.2em]"
      >
        Kesintisiz ritim
      </p>

      <div style={{ "--d": 2 } as CSSProperties} className="wr-pop-scale mt-2 flex items-baseline gap-2">
        <span className="font-display text-[68px] font-black leading-none tabular-nums text-white">
          {animStreak}
        </span>
        <span className="font-display text-2xl font-extrabold text-white/80">gün seri</span>
      </div>

      <p style={{ "--d": 3 } as CSSProperties} className="wr-pop-up mt-2 text-sm font-semibold text-white/70">
        Toplam <span className="font-extrabold text-white">{animActive}</span> aktif günde müzikle buluştun
      </p>

      {/* Takvim ızgarası */}
      <div className="mt-7 w-full max-w-[300px] rounded-3xl border border-white/12 bg-white/[0.05] p-4 backdrop-blur-sm">
        <div className="mb-2.5 grid grid-cols-7 gap-1.5 text-[10px] font-bold text-white/40">
          {WEEKDAYS_SHORT.map((d) => (
            <span key={d}>{d[0]}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-2">
          {Array.from({ length: totalCells }, (_, i) => {
            const isStreak = i >= totalCells - streakCells;
            const isActive = i >= totalCells - litCells;
            return (
              <span
                key={i}
                style={
                  {
                    "--d": i,
                    background: isStreak
                      ? `linear-gradient(135deg, ${theme.accent}, ${theme.orbA})`
                      : isActive
                        ? "rgba(255,255,255,0.28)"
                        : "rgba(255,255,255,0.07)",
                  } as CSSProperties
                }
                className={`wr-cell-pop aspect-square w-full rounded-lg ${
                  isStreak ? "ring-1 ring-white/50" : ""
                }`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────── SLAYT 9: KEŞİFLER ─────────────────────────── */
export function DiscoveriesSlide({ data, theme, paused }: SlideProps) {
  const animCount = useCountUp(data.newDiscoveries, true, paused, 1100);
  const note =
    data.newDiscoveries >= 50
      ? "Tam bir müzik kâşifisin — yeni sesler peşinde sınır tanımıyorsun."
      : data.newDiscoveries >= 15
        ? "Kütüphaneni taze tınılarla beslemeyi iyi biliyorsun."
        : "Seçici bir kulağın var; her yeni şarkı özenle seçilmiş.";

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-7 text-center">
      {/* Süpernova / yıldız yörüngesi dekoru */}
      <div aria-hidden="true" className="pointer-events-none absolute flex items-center justify-center">
        <div className="wr-spin-slow h-72 w-72 rounded-full border border-dashed border-white/15" />
        <div className="wr-spin-reverse absolute h-52 w-52 rounded-full border border-white/12" />
      </div>

      <span
        style={{ "--d": 0, color: theme.accent } as CSSProperties}
        className="wr-pop-up inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.2em]"
      >
        <SparklesIcon width={15} height={15} />
        Yeni Keşifler
      </span>

      <div style={{ "--d": 1 } as CSSProperties} className="wr-pop-scale relative mt-4">
        <span
          className="block bg-clip-text font-display text-[84px] font-black leading-none tabular-nums text-transparent"
          style={{ backgroundImage: `linear-gradient(180deg, #ffffff 15%, ${theme.accent} 100%)` }}
        >
          +{animCount}
        </span>
      </div>

      <h2
        style={{ "--d": 2 } as CSSProperties}
        className="wr-pop-up mt-3 font-display text-2xl font-black tracking-tight text-white"
      >
        yeni şarkı keşfettin
      </h2>

      <p
        style={{ "--d": 3 } as CSSProperties}
        className="wr-pop-up mt-4 max-w-[28ch] text-sm font-medium leading-relaxed text-white/75"
      >
        {note}
      </p>
    </div>
  );
}

/* ─────────────────────────── SLAYT 10: DİNLEME KİŞİLİĞİ ─────────────────────────── */
export function PersonaSlide({ data, theme }: SlideProps) {
  const title = data.persona.title || "Müzik Tutkunu";
  const blurb =
    data.persona.blurb || "Her ruh hâline uygun bir melodiyi mutlaka buluyorsun.";

  return (
    <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
      <p
        style={{ "--d": 0, color: theme.accent } as CSSProperties}
        className="wr-pop-up text-xs font-extrabold uppercase tracking-[0.22em]"
      >
        Dinleme Kişiliğin
      </p>

      {/* Aura / Tarot kartı */}
      <div
        className="wr-card-reveal relative mt-5 w-full max-w-[320px] overflow-hidden rounded-[32px] border border-white/25 p-7"
        style={{
          background: `linear-gradient(150deg, ${theme.accentSoft} 0%, rgba(18, 8, 28, 0.82) 55%, rgba(10, 6, 16, 0.92) 100%)`,
        }}
      >
        <div
          aria-hidden="true"
          className="wr-spin-slow pointer-events-none mx-auto mb-6 flex h-24 w-24 items-center justify-center rounded-full border border-dashed border-white/30"
        >
          <div
            className="flex h-16 w-16 items-center justify-center rounded-full text-white"
            style={{ background: `linear-gradient(135deg, ${theme.orbA}, ${theme.orbB})` }}
          >
            <SparklesIcon width={28} height={28} />
          </div>
        </div>

        <h2 className="font-display text-[34px] font-black leading-[1.08] tracking-tight text-white">
          {title}
        </h2>

        <div
          aria-hidden="true"
          className="mx-auto my-4 h-0.5 w-14 rounded-full"
          style={{ backgroundColor: theme.accent }}
        />

        <p className="text-sm font-medium leading-relaxed text-white/80">{blurb}</p>
      </div>
    </div>
  );
}

/* ─────────────────────────── SLAYT 11: KAPANIŞ & PAYLAŞIM ─────────────────────────── */
type OutroProps = SlideProps & {
  sharing: boolean;
  shareMessage: string | null;
  onShare: () => void;
  onClose: () => void;
};

export function OutroSlide({ data, theme, sharing, shareMessage, onShare, onClose }: OutroProps) {
  const totalMin = Math.max(0, Math.round(data.totalMs / 60_000));
  const topTrack = data.topTracks[0];
  const topArtist = data.topArtists[0];

  return (
    <div className="flex h-full w-full flex-col items-center justify-center px-6">
      {/* Özet kartı */}
      <div
        className="wr-card-reveal relative w-full max-w-[340px] overflow-hidden rounded-[28px] border border-white/20 p-5"
        style={{
          background: `linear-gradient(155deg, ${theme.accentSoft} 0%, rgba(16, 8, 24, 0.88) 55%, rgba(8, 6, 12, 0.96) 100%)`,
        }}
      >
        <div className="flex items-center justify-between">
          <span
            className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.18em] text-white"
          >
            <SparklesIcon width={12} height={12} />
            Viola Wrapped
          </span>
          <span className="text-xs font-bold text-white/70">{data.label}</span>
        </div>

        <div className="mt-4 flex items-baseline gap-2">
          <span className="font-display text-[44px] font-black leading-none tabular-nums text-white">
            {totalMin.toLocaleString("tr-TR")}
          </span>
          <span className="font-display text-base font-bold text-white/70">dakika</span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/50">#1 Şarkı</p>
            <p className="mt-1 truncate font-display text-sm font-extrabold text-white">
              {topTrack?.title ?? "—"}
            </p>
            <p className="truncate text-[11px] text-white/60">{topTrack?.artist ?? ""}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/50">#1 Sanatçı</p>
            <p className="mt-1 truncate font-display text-sm font-extrabold text-white">
              {topArtist?.artist ?? "—"}
            </p>
            <p className="truncate text-[11px] text-white/60">
              {topArtist ? `${topArtist.plays} çalma` : ""}
            </p>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.06] px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/50">Kişiliğin</p>
            <p className="truncate font-display text-sm font-extrabold" style={{ color: theme.accent }}>
              {data.persona.title || "Müzik Tutkunu"}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold text-white/85">
            {data.longestStreak} gün seri
          </span>
        </div>
      </div>

      {/* Paylaşım durum mesajı */}
      {shareMessage && (
        <p
          role="status"
          className="mt-3 rounded-full border border-white/15 bg-black/60 px-4 py-1.5 text-center text-xs font-semibold text-white/90"
        >
          {shareMessage}
        </p>
      )}

      {/* Eylem düğmeleri (hikâye dokunmasını engeller) */}
      <div
        className="mt-5 flex w-full max-w-[340px] flex-col gap-2.5"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          disabled={sharing}
          aria-label="Wrapped özet kartını paylaş"
          onClick={onShare}
          className="viola-press-soft flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-white px-5 font-display text-[15px] font-extrabold text-[#12041c] disabled:opacity-70"
        >
          <svg
            width={18}
            height={18}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3v12M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
          </svg>
          <span>{sharing ? "Kart hazırlanıyor…" : "Paylaş"}</span>
        </button>

        <button
          type="button"
          aria-label="Wrapped ekranını kapat"
          onClick={onClose}
          className="viola-press-soft flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-white/18 bg-white/10 px-5 font-display text-sm font-bold text-white"
        >
          <CloseIcon width={16} height={16} />
          <span>Kapat</span>
        </button>
      </div>
    </div>
  );
}
