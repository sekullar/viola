import type { CSSProperties } from "react";
import { TrackArt } from "../TrackArt";
import type { WrappedData } from "../../player/statsTypes";
import { MusicNoteIcon, SparklesIcon } from "./icons";
import type { SlideTheme } from "./palette";
import { useCountUp } from "./useCountUp";

export type SlideProps = {
  data: WrappedData;
  theme: SlideTheme;
  paused: boolean;
};

function formatDateTR(ms: number, withYear = false): string {
  if (!ms || ms <= 0) return "";
  return new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(new Date(ms));
}

function periodRange(from: number, to: number): string {
  if (!from || !to) return "";
  const a = formatDateTR(from);
  const b = formatDateTR(to, true);
  return a && b ? `${a} – ${b}` : "";
}

function hourMood(hour: number): { title: string; desc: string } {
  if (hour >= 5 && hour < 10) return { title: "Sabah Enerjisi", desc: "Güne ilk ritmi sen veriyorsun." };
  if (hour >= 10 && hour < 14) return { title: "Gün Ortası Akışı", desc: "Odaklanırken müzik hiç susmuyor." };
  if (hour >= 14 && hour < 18) return { title: "İkindi Frekansı", desc: "Günün temposunu yüksek tutuyorsun." };
  if (hour >= 18 && hour < 22) return { title: "Akşam Sürüşü", desc: "Gün batarken ses açılıyor." };
  return { title: "Gece Kuşu", desc: "Herkes uyurken senin kulaklığın uyanık." };
}

/* ─────────────────────────── SLAYT 1: AÇILIŞ ─────────────────────────── */
export function IntroSlide({ data, theme }: SlideProps) {
  const range = periodRange(data.from, data.to);
  const startedDate = formatDateTR(data.from);

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-7 text-center">
      {/* Dönen kozmik halkalar */}
      <div
        aria-hidden="true"
        className="wr-spin-slow pointer-events-none absolute h-[320px] w-[320px] rounded-full border border-dashed border-white/15"
      />
      <div
        aria-hidden="true"
        className="wr-spin-reverse pointer-events-none absolute h-[230px] w-[230px] rounded-full border border-white/12"
      />

      {/* Beta kısmi veri etiketi */}
      {data.partial && (
        <div
          style={{ "--d": 0 } as CSSProperties}
          className="wr-pop-up mb-5 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-[11px] font-semibold text-white/90 backdrop-blur-sm"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
          <span>{startedDate ? `Beta · kayıt ${startedDate}'de başladı` : "Beta · kısmi veri"}</span>
        </div>
      )}

      <div
        style={{ "--d": 1, color: theme.accent } as CSSProperties}
        className="wr-pop-up inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.22em]"
      >
        <SparklesIcon width={15} height={15} />
        <span>Viola Dinleme Özeti</span>
      </div>

      <h1
        style={{ "--d": 2 } as CSSProperties}
        className="wr-pop-scale mt-4 font-display text-[48px] font-black leading-[1.02] tracking-tight text-white"
      >
        {data.label}
        <span
          className="mt-1 block bg-clip-text text-transparent"
          style={{ backgroundImage: `linear-gradient(90deg, #ffffff 0%, ${theme.accent} 100%)` }}
        >
          Wrapped
        </span>
      </h1>

      {range && (
        <p
          style={{ "--d": 3 } as CSSProperties}
          className="wr-pop-up mt-5 rounded-full border border-white/12 bg-black/25 px-4 py-1.5 text-xs font-semibold text-white/75"
        >
          {range}
        </p>
      )}

      <p
        style={{ "--d": 4 } as CSSProperties}
        className="wr-pop-up mt-8 max-w-[26ch] text-sm font-medium leading-relaxed text-white/65"
      >
        Senin sesin, senin ritmin. Bakalım bu dönem nasıl geçmiş?
      </p>
    </div>
  );
}

/* ─────────────────────────── SLAYT 2: TOPLAM DAKİKA ─────────────────────────── */
export function MinutesSlide({ data, theme, paused }: SlideProps) {
  const totalMinutes = Math.max(0, Math.round(data.totalMs / 60_000));
  const animatedMin = useCountUp(totalMinutes, true, paused, 1200);
  const hours = (totalMinutes / 60).toFixed(1).replace(".", ",");

  const stats = [
    { label: "Çalma", value: data.totalPlays.toLocaleString("tr-TR") },
    { label: "Farklı şarkı", value: data.uniqueTracks.toLocaleString("tr-TR") },
    { label: "Sanatçı", value: data.uniqueArtists.toLocaleString("tr-TR") },
  ];

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-6 text-center">
      {/* Nabız atan ses dalgası halkaları */}
      <div aria-hidden="true" className="pointer-events-none absolute flex items-center justify-center">
        <span
          className="wr-pulse-ring absolute h-56 w-56 rounded-full border"
          style={{ borderColor: `color-mix(in srgb, ${theme.accent} 42%, transparent)`, "--p-delay": "0s" } as CSSProperties}
        />
        <span
          className="wr-pulse-ring absolute h-56 w-56 rounded-full border"
          style={{ borderColor: `color-mix(in srgb, ${theme.accent} 32%, transparent)`, "--p-delay": "1.3s" } as CSSProperties}
        />
      </div>

      <p
        style={{ "--d": 0, color: theme.accent } as CSSProperties}
        className="wr-pop-up text-xs font-extrabold uppercase tracking-[0.2em]"
      >
        Müziğin içinde geçen süre
      </p>

      <div style={{ "--d": 1 } as CSSProperties} className="wr-pop-scale relative mt-3">
        <span className="block font-display text-[76px] font-black leading-none tabular-nums tracking-tight text-white">
          {animatedMin.toLocaleString("tr-TR")}
        </span>
        <span className="mt-1 block font-display text-2xl font-extrabold text-white/80">dakika</span>
      </div>

      {totalMinutes >= 60 && (
        <p
          style={{ "--d": 2 } as CSSProperties}
          className="wr-pop-up mt-3 rounded-full bg-white/10 px-3.5 py-1 text-xs font-semibold text-white/80"
        >
          Yaklaşık {hours} saat kesintisiz ritim
        </p>
      )}

      <div className="mt-10 grid w-full max-w-sm grid-cols-3 gap-2.5">
        {stats.map((s, i) => (
          <div
            key={s.label}
            style={{ "--d": i + 3 } as CSSProperties}
            className="wr-pop-up rounded-2xl border border-white/14 bg-white/[0.07] px-2 py-3.5 backdrop-blur-sm"
          >
            <p className="font-display text-xl font-black tabular-nums text-white">{s.value}</p>
            <p className="mt-0.5 text-[11px] font-medium text-white/65">{s.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─────────────────────────── SLAYT 3: BİR NUMARALI ŞARKI ─────────────────────────── */
export function TopTrackSlide({ data, theme }: SlideProps) {
  const top = data.topTracks[0];
  if (!top) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <p className="font-display text-2xl font-extrabold text-white">Bir numaralı şarkın henüz oluşmadı</p>
      </div>
    );
  }
  const minutes = Math.max(1, Math.round(top.ms / 60_000));

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-7 text-center">
      <span
        style={{ "--d": 0, backgroundColor: theme.accentSoft, color: theme.accent } as CSSProperties}
        className="wr-pop-up rounded-full border border-white/15 px-4 py-1.5 text-xs font-extrabold uppercase tracking-[0.2em]"
      >
        #1 Şarkın
      </span>

      <p style={{ "--d": 1 } as CSSProperties} className="wr-pop-up mt-3 text-sm font-medium text-white/70">
        Tekrar tuşunu aşındırdığın o parça
      </p>

      {/* Büyük kapak + dönen parıltı halesi */}
      <div style={{ "--d": 2 } as CSSProperties} className="wr-pop-scale relative my-7">
        <div
          aria-hidden="true"
          className="wr-spin-slow pointer-events-none absolute -inset-4 rounded-[36px] border border-dashed border-white/20"
        />
        <div className="relative h-56 w-56 overflow-hidden rounded-[28px] border border-white/20 shadow-2xl shadow-black/60">
          {top.uri ? (
            <TrackArt uri={top.uri} size={512} className="h-full w-full !rounded-none" />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center"
              style={{
                background: `linear-gradient(135deg, ${theme.orbA}, ${theme.orbB})`,
              }}
            >
              <MusicNoteIcon width={72} height={72} className="text-white/80" />
            </div>
          )}
        </div>
      </div>

      <h2
        style={{ "--d": 3 } as CSSProperties}
        className="wr-pop-up line-clamp-2 font-display text-[30px] font-black leading-tight tracking-tight text-white"
      >
        {top.title}
      </h2>
      <p style={{ "--d": 4 } as CSSProperties} className="wr-pop-up mt-1 text-base font-semibold text-white/75">
        {top.artist}
      </p>

      <div style={{ "--d": 5 } as CSSProperties} className="wr-pop-up mt-6 flex items-center gap-3">
        <span className="rounded-2xl border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white">
          {top.plays} kez çaldın
        </span>
        <span className="rounded-2xl border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white/85">
          {minutes} dk
        </span>
      </div>
    </div>
  );
}

/* ─────────────────────────── SLAYT 4: İLK 5 ŞARKI ─────────────────────────── */
export function TopTracksSlide({ data, theme }: SlideProps) {
  const tracks = data.topTracks.slice(0, 5);
  const maxPlays = Math.max(1, ...tracks.map((t) => t.plays));

  return (
    <div className="flex h-full w-full flex-col justify-center px-6">
      <p
        style={{ "--d": 0, color: theme.accent } as CSSProperties}
        className="wr-pop-up text-xs font-extrabold uppercase tracking-[0.2em]"
      >
        Dönemin zirvesi
      </p>
      <h2
        style={{ "--d": 1 } as CSSProperties}
        className="wr-pop-up mt-1.5 font-display text-[32px] font-black leading-tight tracking-tight text-white"
      >
        İlk 5 Şarkın
      </h2>

      {tracks.length === 0 ? (
        <p className="mt-6 text-sm text-white/65">Bu dönem için şarkı sıralaması henüz oluşmadı.</p>
      ) : (
        <ol className="mt-6 flex flex-col gap-3">
          {tracks.map((t, i) => {
            const pct = Math.max(0.14, t.plays / maxPlays);
            return (
              <li
                key={t.key}
                style={{ "--d": i } as CSSProperties}
                className="wr-row-in relative overflow-hidden rounded-2xl border border-white/12 bg-white/[0.06] p-3 backdrop-blur-sm"
              >
                {/* Arka planda oransal dolum çubuğu (scaleX) */}
                <div
                  aria-hidden="true"
                  className="wr-bar-right pointer-events-none absolute inset-y-0 left-0 opacity-22"
                  style={{
                    width: `${Math.round(pct * 100)}%`,
                    background: `linear-gradient(90deg, ${theme.orbA}, ${theme.orbB})`,
                    "--d": i,
                  } as CSSProperties}
                />

                <div className="relative z-10 flex items-center gap-3">
                  <span
                    className="w-7 shrink-0 text-center font-display text-lg font-black tabular-nums"
                    style={{ color: i === 0 ? theme.accent : "rgba(255,255,255,0.48)" }}
                  >
                    0{i + 1}
                  </span>

                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-white/10">
                    {t.uri ? (
                      <TrackArt uri={t.uri} size={128} className="h-full w-full !rounded-none" />
                    ) : (
                      <div
                        className="flex h-full w-full items-center justify-center"
                        style={{ background: `linear-gradient(135deg, ${theme.orbA}, #1b0a26)` }}
                      >
                        <MusicNoteIcon width={20} height={20} className="text-white/70" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-[15px] font-extrabold text-white">{t.title}</p>
                    <p className="truncate text-xs font-medium text-white/65">{t.artist}</p>
                  </div>

                  <div className="shrink-0 text-right">
                    <p className="font-display text-sm font-extrabold tabular-nums text-white">{t.plays}</p>
                    <p className="text-[10px] font-medium text-white/55">çalma</p>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/* ─────────────────────────── SLAYT 5: İLK 5 SANATÇI ─────────────────────────── */
const BUBBLE_LAYOUT = [
  { size: 126, top: 8, left: "50%", tx: "-50%", dur: "4.6s", delay: "0s" },
  { size: 92, top: 112, left: "19%", tx: "-50%", dur: "5.2s", delay: "0.4s" },
  { size: 86, top: 118, left: "81%", tx: "-50%", dur: "4.2s", delay: "0.9s" },
  { size: 70, top: 196, left: "36%", tx: "-50%", dur: "5.6s", delay: "0.2s" },
  { size: 64, top: 200, left: "68%", tx: "-50%", dur: "4.9s", delay: "0.7s" },
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function TopArtistsSlide({ data, theme }: SlideProps) {
  const artists = data.topArtists.slice(0, 5);

  return (
    <div className="flex h-full w-full flex-col justify-center px-6">
      <div className="text-center">
        <p
          style={{ "--d": 0, color: theme.accent } as CSSProperties}
          className="wr-pop-up text-xs font-extrabold uppercase tracking-[0.2em]"
        >
          Senin sahnen
        </p>
        <h2
          style={{ "--d": 1 } as CSSProperties}
          className="wr-pop-up mt-1 font-display text-[30px] font-black leading-tight tracking-tight text-white"
        >
          İlk 5 Sanatçın
        </h2>
      </div>

      {/* Büyük/küçük daire takımyıldızı kompozisyonu */}
      <div className="relative mx-auto mt-4 h-[276px] w-full max-w-[330px]">
        {artists.map((a, i) => {
          const slot = BUBBLE_LAYOUT[i];
          if (!slot) return null;
          return (
            <div
              key={a.artist}
              style={{
                top: slot.top,
                left: slot.left,
                transform: `translateX(${slot.tx})`,
                position: "absolute",
              }}
            >
              <div
                className="wr-float"
                style={{ "--f-dur": slot.dur, "--f-delay": slot.delay } as CSSProperties}
              >
                <div
                  className="wr-pop-scale relative flex items-center justify-center overflow-hidden rounded-full border-2 shadow-xl shadow-black/50"
                  style={
                    {
                      width: slot.size,
                      height: slot.size,
                      borderColor: i === 0 ? theme.accent : "rgba(255,255,255,0.22)",
                      "--d": i + 1,
                    } as CSSProperties
                  }
                >
                  {a.trackUri ? (
                    <TrackArt uri={a.trackUri} size={256} className="h-full w-full !rounded-full" />
                  ) : (
                    <div
                      className="flex h-full w-full items-center justify-center font-display font-black text-white"
                      style={{
                        fontSize: i === 0 ? 34 : 20,
                        background:
                          i === 0
                            ? `linear-gradient(135deg, ${theme.orbA}, ${theme.orbB})`
                            : "linear-gradient(135deg, rgba(255,255,255,0.18), rgba(255,255,255,0.05))",
                      }}
                    >
                      {initials(a.artist)}
                    </div>
                  )}
                  <span className="absolute bottom-1.5 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-black text-white">
                    #{i + 1}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Sıralı sanatçı listesi */}
      <ol className="mt-2 flex flex-col gap-1.5">
        {artists.map((a, i) => (
          <li
            key={a.artist}
            style={{ "--d": i + 2 } as CSSProperties}
            className="wr-row-in flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-2"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="font-display text-xs font-black"
                style={{ color: i === 0 ? theme.accent : "rgba(255,255,255,0.5)" }}
              >
                #{i + 1}
              </span>
              <span className="truncate font-display text-sm font-bold text-white">{a.artist}</span>
            </div>
            <span className="shrink-0 text-xs font-semibold tabular-nums text-white/65">
              {a.plays} çalma · {Math.max(1, Math.round(a.ms / 60_000))} dk
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ─────────────────────────── SLAYT 6: EN YOĞUN SAAT (24 SAATLİK SAAT) ─────────────────────────── */
export function PeakHourSlide({ data, theme }: SlideProps) {
  const hours = data.hourMinutes.length === 24 ? data.hourMinutes : new Array<number>(24).fill(0);
  const maxVal = Math.max(1, ...hours);
  const peak = ((data.peakHour % 24) + 24) % 24;
  const mood = hourMood(peak);

  const cx = 130;
  const cy = 130;
  const innerR = 54;
  const maxLen = 58;

  return (
    <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
      <p
        style={{ "--d": 0, color: theme.accent } as CSSProperties}
        className="wr-pop-up text-xs font-extrabold uppercase tracking-[0.2em]"
      >
        Günün zirve saati
      </p>
      <h2
        style={{ "--d": 1 } as CSSProperties}
        className="wr-pop-up mt-1 font-display text-[30px] font-black tracking-tight text-white"
      >
        {mood.title}
      </h2>

      {/* 24 saatlik dairesel saat görseli */}
      <div style={{ "--d": 2 } as CSSProperties} className="wr-pop-scale relative my-5 h-[260px] w-[260px]">
        <svg viewBox="0 0 260 260" className="h-full w-full overflow-visible" aria-hidden="true">
          {/* Referans çemberleri */}
          <circle cx={cx} cy={cy} r={innerR} fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
          <circle cx={cx} cy={cy} r={innerR + maxLen} fill="none" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 5" strokeWidth="1" />

          {/* 24 saat çubuğu */}
          {hours.map((val, h) => {
            const angleDeg = h * 15 - 90;
            const rad = (angleDeg * Math.PI) / 180;
            const norm = val / maxVal;
            const len = 8 + norm * maxLen;
            const isPeak = h === peak;
            const x1 = cx + Math.cos(rad) * (innerR + 4);
            const y1 = cy + Math.sin(rad) * (innerR + 4);
            const x2 = cx + Math.cos(rad) * (innerR + 4 + len);
            const y2 = cy + Math.sin(rad) * (innerR + 4 + len);

            return (
              <g key={h}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={isPeak ? theme.accent : "rgba(255,255,255,0.34)"}
                  strokeWidth={isPeak ? 6.5 : 3.5}
                  strokeLinecap="round"
                  opacity={isPeak ? 1 : 0.35 + norm * 0.55}
                />
                {isPeak && (
                  <circle cx={x2} cy={y2} r="5.5" fill="#ffffff" />
                )}
              </g>
            );
          })}

          {/* Saat yön etiketleri */}
          <text x={cx} y="14" textAnchor="middle" fill="rgba(255,255,255,0.55)" fontSize="11" fontWeight="700">00</text>
          <text x="248" y={cy + 4} textAnchor="middle" fill="rgba(255,255,255,0.55)" fontSize="11" fontWeight="700">06</text>
          <text x={cx} y="254" textAnchor="middle" fill="rgba(255,255,255,0.55)" fontSize="11" fontWeight="700">12</text>
          <text x="12" y={cy + 4} textAnchor="middle" fill="rgba(255,255,255,0.55)" fontSize="11" fontWeight="700">18</text>
        </svg>

        {/* Merkezdeki büyük saat etiketi */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-display text-[26px] font-black tabular-nums text-white">
            {String(peak).padStart(2, "0")}:00
          </span>
          <span className="text-[11px] font-semibold text-white/60">
            {Math.round(hours[peak] ?? 0)} dk
          </span>
        </div>
      </div>

      <p
        style={{ "--d": 3 } as CSSProperties}
        className="wr-pop-up max-w-[28ch] text-sm font-medium leading-relaxed text-white/75"
      >
        {mood.desc}
      </p>
    </div>
  );
}
