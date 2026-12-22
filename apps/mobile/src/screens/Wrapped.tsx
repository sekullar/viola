import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CloseIcon } from "@viola/ui";
import { useWrapped } from "../player/stats";
import type { WrappedPeriod } from "../player/statsTypes";
import { SparklesIcon } from "../components/wrapped/icons";
import "../components/wrapped/wrapped.css";
import { getMockWrapped } from "../components/wrapped/mock";
import { getSlideTheme } from "../components/wrapped/palette";
import { renderShareCard, shareBlob } from "../components/wrapped/share";
import { SLIDE_COUNT, WrappedSlide } from "../components/wrapped/slides";

const SLIDE_DURATION_MS = 6000;
const HOLD_DELAY_MS = 180;
const DISMISS_DRAG_PX = 88;

const PARTICLES: { top: string; left: string; size: number; dur: string; delay: string; px: string; py: string }[] = [
  { top: "16%", left: "14%", size: 5, dur: "4.6s", delay: "0s", px: "10px", py: "-18px" },
  { top: "28%", left: "84%", size: 6, dur: "5.4s", delay: "0.8s", px: "-12px", py: "-14px" },
  { top: "64%", left: "12%", size: 4, dur: "4.1s", delay: "1.3s", px: "8px", py: "-20px" },
  { top: "74%", left: "86%", size: 5, dur: "5.8s", delay: "0.4s", px: "-10px", py: "-16px" },
  { top: "44%", left: "90%", size: 4, dur: "4.9s", delay: "2.1s", px: "-8px", py: "-12px" },
  { top: "84%", left: "34%", size: 5, dur: "5.2s", delay: "1.6s", px: "12px", py: "-18px" },
];

const PERIODS: { id: WrappedPeriod; label: string }[] = [
  { id: "week", label: "Haftalık" },
  { id: "month", label: "Aylık" },
  { id: "year", label: "Yıllık" },
];

function PeriodTabs({
  period,
  onSelect,
}: {
  period: WrappedPeriod;
  onSelect: (next: WrappedPeriod) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Wrapped dönemi"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="grid grid-cols-3 rounded-xl bg-black/35 p-1 ring-1 ring-white/15 backdrop-blur-sm"
    >
      {PERIODS.map((p) => {
        const selected = p.id === period;
        return (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={`${p.label} özet`}
            onClick={() => onSelect(p.id)}
            className={`viola-press flex min-h-[44px] items-center justify-center rounded-lg px-2 text-xs font-semibold transition-colors ${
              selected ? "bg-white text-[#12041c]" : "text-white/75"
            }`}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

function parsePeriod(raw: string | null): WrappedPeriod {
  if (raw === "month" || raw === "year") return raw;
  return "week";
}

export function Wrapped() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const period = parsePeriod(searchParams.get("p"));
  const isMock = searchParams.get("mock") === "1";

  const selectPeriod = useCallback(
    (next: WrappedPeriod) => {
      if (next === period) return;
      const params = new URLSearchParams(searchParams);
      params.set("p", next);
      setSearchParams(params, { replace: true });
    },
    [period, searchParams, setSearchParams],
  );

  const realData = useWrapped(period);
  const data = isMock ? getMockWrapped(period) : realData;

  const [slideIndex, setSlideIndex] = useState(0);
  const [direction, setDirection] = useState<"next" | "prev">("next");
  const [holding, setHolding] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [docHidden, setDocHidden] = useState(() => (typeof document !== "undefined" ? document.hidden : false));

  const [sharing, setSharing] = useState(false);
  const [shareMessage, setShareMessage] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const activeBarRef = useRef<HTMLDivElement>(null);
  const elapsedRef = useRef(0);
  const pausedRef = useRef(false);
  const dragYRef = useRef(0);

  const pointerRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    moved: boolean;
    draggingDown: boolean;
    didHold: boolean;
    holdTimer: number | null;
  } | null>(null);

  const closeWrapped = useCallback(() => {
    if (window.history.length > 1) navigate(-1);
    else navigate("/home", { replace: true });
  }, [navigate]);

  // Dönem değişirse ilk slayta sıfırla
  useEffect(() => {
    setSlideIndex(0);
    setDirection("next");
    elapsedRef.current = 0;
    setShareMessage(null);
  }, [period, isMock]);

  // Sekme gizlenince duraklat
  useEffect(() => {
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const paused = holding || dragging || docHidden || sharing;
  pausedRef.current = paused;

  const goNext = useCallback(() => {
    setDirection("next");
    elapsedRef.current = 0;
    setSlideIndex((i) => (i < SLIDE_COUNT - 1 ? i + 1 : i));
  }, []);

  const goPrev = useCallback(() => {
    setDirection("prev");
    elapsedRef.current = 0;
    setSlideIndex((i) => (i > 0 ? i - 1 : 0));
  }, []);

  // Otomatik ilerleme zamanlayıcısı (doğrudan DOM scaleX -> 60fps, sıfır gereksiz re-render)
  useEffect(() => {
    if (!data.hasData) return;

    elapsedRef.current = 0;
    if (activeBarRef.current) {
      activeBarRef.current.style.transform = "scaleX(0)";
    }

    let raf = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;

      if (!pausedRef.current && !document.hidden) {
        elapsedRef.current += dt;
        const progress = Math.min(1, elapsedRef.current / SLIDE_DURATION_MS);
        if (activeBarRef.current) {
          activeBarRef.current.style.transform = `scaleX(${progress.toFixed(4)})`;
        }
        if (progress >= 1) {
          if (slideIndex < SLIDE_COUNT - 1) {
            setDirection("next");
            setSlideIndex((prev) => Math.min(SLIDE_COUNT - 1, prev + 1));
          }
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [slideIndex, data.hasData, period]);

  // Klavye kısayolları (tarayıcı testi ve erişilebilirlik için)
  useEffect(() => {
    if (!data.hasData) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeWrapped();
      else if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [data.hasData, closeWrapped, goNext, goPrev]);

  // Unmount'ta bekleyen hold timer'ı temizle
  useEffect(() => {
    return () => {
      if (pointerRef.current?.holdTimer !== null && pointerRef.current?.holdTimer !== undefined) {
        window.clearTimeout(pointerRef.current.holdTimer);
      }
    };
  }, []);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const holdTimer = window.setTimeout(() => {
      if (pointerRef.current && !pointerRef.current.draggingDown) {
        pointerRef.current.didHold = true;
        setHolding(true);
      }
    }, HOLD_DELAY_MS);

    pointerRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      draggingDown: false,
      didHold: false,
      holdTimer,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = pointerRef.current;
    if (!p || p.id !== e.pointerId) return;

    const dx = e.clientX - p.startX;
    const dy = e.clientY - p.startY;

    if (Math.hypot(dx, dy) > 10) p.moved = true;

    if (!p.draggingDown && dy > 16 && dy > Math.abs(dx) * 1.2) {
      p.draggingDown = true;
      if (p.holdTimer !== null) {
        window.clearTimeout(p.holdTimer);
        p.holdTimer = null;
      }
      setHolding(false);
      setDragging(true);
    }

    if (p.draggingDown) {
      const nextY = Math.max(0, dy);
      dragYRef.current = nextY;
      setDragY(nextY);
    }
  };

  const finishPointer = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const p = pointerRef.current;
    if (!p || p.id !== e.pointerId) return;
    if (p.holdTimer !== null) {
      window.clearTimeout(p.holdTimer);
      p.holdTimer = null;
    }
    pointerRef.current = null;

    if (p.draggingDown) {
      const shouldClose = !cancelled && dragYRef.current > DISMISS_DRAG_PX;
      dragYRef.current = 0;
      setDragging(false);
      setDragY(0);
      if (shouldClose) closeWrapped();
      return;
    }

    if (p.didHold) {
      setHolding(false);
      return;
    }

    if (!cancelled && !p.moved) {
      const rect = stageRef.current?.getBoundingClientRect();
      const midX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
      if (e.clientX >= midX) goNext();
      else goPrev();
    }
  };

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    setShareMessage(null);
    try {
      const blob = await renderShareCard(data);
      const safeLabel = data.label.toLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || period;
      const result = await shareBlob(blob, `viola-wrapped-${safeLabel}.png`);
      if (result === "shared") setShareMessage("Paylaşım hazır!");
      else if (result === "downloaded") setShareMessage("Özet görseli indirildi.");
      else setShareMessage(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bilinmeyen hata";
      setShareMessage(`Paylaşılamadı: ${msg}`);
    } finally {
      setSharing(false);
    }
  };

  /* ─────────────────────────── BOŞ DURUM (hasData=false) ─────────────────────────── */
  if (!data.hasData) {
    const emptyTheme = getSlideTheme(data.tint, 0);
    return (
      <div
        className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-7 text-center"
        style={{ background: emptyTheme.bg }}
      >
        <div
          aria-hidden="true"
          className="wr-bg-a pointer-events-none absolute -left-20 -top-24 h-80 w-80 rounded-full opacity-40"
          style={{ background: emptyTheme.orbA, filter: "blur(56px)" }}
        />
        <div
          aria-hidden="true"
          className="wr-bg-b pointer-events-none absolute -bottom-24 -right-16 h-80 w-80 rounded-full opacity-35"
          style={{ background: emptyTheme.orbB, filter: "blur(56px)" }}
        />

        <div className="absolute inset-x-4 top-[calc(var(--viola-safe-top)+0.75rem)] z-20 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <PeriodTabs period={period} onSelect={selectPeriod} />
          </div>
          <button
            type="button"
            aria-label="Kapat"
            onClick={closeWrapped}
            className="viola-press flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/35 text-white backdrop-blur-sm"
          >
            <CloseIcon width={20} height={20} />
          </button>
        </div>

        <div className="relative z-10 flex max-w-xs flex-col items-center">
          <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-3xl border border-white/20 bg-white/10 text-fuchsia-300">
            <SparklesIcon width={30} height={30} />
          </div>
          <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-fuchsia-300">
            Viola Wrapped · {data.label}
          </span>
          <h1 className="mt-3 font-display text-[26px] font-black leading-tight tracking-tight text-white">
            Henüz yeterli dinleme yok, biraz müzik dinle
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-white/65">
            Şarkı dinledikçe favori parçaların, gece saatlerin ve müzik kişiliğin burada canlanacak.
          </p>

          <button
            type="button"
            aria-label="Geri dön"
            onClick={closeWrapped}
            className="viola-press-soft mt-7 flex min-h-[50px] w-full items-center justify-center rounded-2xl bg-white px-6 font-display text-[15px] font-extrabold text-[#12041c]"
          >
            Geri dön
          </button>
        </div>
      </div>
    );
  }

  /* ─────────────────────────── HİKÂYE DENEYİMİ ─────────────────────────── */
  const theme = getSlideTheme(data.tint, slideIndex);
  const dragScale = dragging ? Math.max(0.88, 1 - dragY / 1100) : 1;
  const dragOpacity = dragging ? Math.max(0.45, 1 - dragY / 520) : 1;

  return (
    <div
      ref={stageRef}
      role="region"
      aria-label={`Viola Wrapped ${data.label} hikâyesi, slayt ${slideIndex + 1} / ${SLIDE_COUNT}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishPointer(e, false)}
      onPointerCancel={(e) => finishPointer(e, true)}
      style={{
        background: theme.bg,
        transform: `translate3d(0, ${dragY}px, 0) scale(${dragScale})`,
        opacity: dragOpacity,
        transition: dragging
          ? "none"
          : "transform 480ms var(--ease-spring), opacity 300ms var(--ease-out-strong)",
      }}
      className={`relative flex h-full w-full select-none flex-col overflow-hidden touch-none ${
        paused ? "wr-paused" : ""
      }`}
    >
      {/* Yavaş kayan statik-blur atmosferik arka plan */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="wr-bg-a absolute -left-24 -top-24 h-96 w-96 rounded-full opacity-45"
          style={{ background: theme.orbA, filter: "blur(64px)" }}
        />
        <div
          className="wr-bg-b absolute -bottom-28 -right-20 h-96 w-96 rounded-full opacity-40"
          style={{ background: theme.orbB, filter: "blur(64px)" }}
        />
        {PARTICLES.map((pt, idx) => (
          <span
            key={idx}
            className="wr-particle absolute rounded-full bg-white"
            style={
              {
                top: pt.top,
                left: pt.left,
                width: pt.size,
                height: pt.size,
                "--dur": pt.dur,
                "--delay": pt.delay,
                "--px": pt.px,
                "--py": pt.py,
              } as CSSProperties
            }
          />
        ))}
      </div>

      {/* Üst HUD: segmentli ilerleme çubukları + başlık & kapat düğmesi */}
      <div
        className="relative z-20 px-4 pt-[calc(var(--viola-safe-top)+0.75rem)] transition-opacity duration-200"
        style={{ opacity: holding ? 0.35 : 1 }}
      >
        <div className="flex gap-1.5" aria-hidden="true">
          {Array.from({ length: SLIDE_COUNT }, (_, i) => (
            <div key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/22">
              {i < slideIndex ? (
                <div className="h-full w-full origin-left bg-white" style={{ transform: "scaleX(1)" }} />
              ) : i === slideIndex ? (
                <div
                  ref={activeBarRef}
                  className="h-full w-full origin-left bg-white will-change-transform"
                  style={{ transform: "scaleX(0)" }}
                />
              ) : (
                <div className="h-full w-full origin-left bg-white" style={{ transform: "scaleX(0)" }} />
              )}
            </div>
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-display text-xs font-extrabold uppercase tracking-[0.16em] text-white/85">
              Wrapped · {data.label}
            </span>
            {holding && (
              <span className="rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-bold text-white/80">
                Duraklatıldı
              </span>
            )}
          </div>

          <button
            type="button"
            aria-label="Wrapped'ı kapat"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              closeWrapped();
            }}
            className="viola-press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/35 text-white ring-1 ring-white/15 backdrop-blur-sm"
          >
            <CloseIcon width={20} height={20} />
          </button>
        </div>

        <div className="mt-2.5">
          <PeriodTabs period={period} onSelect={selectPeriod} />
        </div>
      </div>

      {/* Aktif slayt içeriği (slaytlar arası yaylı yönlü geçiş) */}
      <div
        key={`${period}-${slideIndex}`}
        className={`relative z-10 min-h-0 flex-1 pb-[calc(var(--viola-safe-bottom)+1.5rem)] ${
          direction === "next" ? "wr-slide-next" : "wr-slide-prev"
        }`}
      >
        <WrappedSlide
          index={slideIndex}
          data={data}
          theme={theme}
          paused={paused}
          sharing={sharing}
          shareMessage={shareMessage}
          onShare={handleShare}
          onClose={closeWrapped}
        />
      </div>

      {/* Alt yönlendirme ipucu (yalnızca ilk slaytta) */}
      {slideIndex === 0 && (
        <p
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--viola-safe-bottom)+0.85rem)] z-20 text-center text-[11px] font-medium text-white/45"
        >
          İleri için sağa dokun · duraklatmak için basılı tut · kapatmak için aşağı kaydır
        </p>
      )}
    </div>
  );
}
