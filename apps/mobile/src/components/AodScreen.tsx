import { useEffect, useRef, useState } from "react";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon, SeekBar } from "@viola/ui";
import { ViolaPlayer } from "../player/native";
import { formatTime, usePlayer, usePlayerPosition } from "../player/PlayerProvider";
import { Visualizer } from "./Visualizer";

const VIEW_KEY = "viola.aod.view";

const DIM_KEY = "viola.aod.dim";
const DIMS = [0, 0.4, 0.7]; // siyah örtü yoğunluğu: tam, orta, kısık

function loadDim(): number {
  try {
    const n = Number(localStorage.getItem(DIM_KEY));
    return n >= 0 && n < DIMS.length ? n : 0;
  } catch {
    return 0;
  }
}

function loadView(): "cover" | "viz" {
  try {
    return localStorage.getItem(VIEW_KEY) === "cover" ? "cover" : "viz";
  } catch {
    return "viz";
  }
}

/**
 * AOD modu: tam siyah, yatay. Solda kapak ya da görselleştirici (dokununca değişir), sağda isim, sanatçı, albüm ve ilerleme.
 * Girişte ekran yataya döner ve açık kalır; çıkınca (geri hareketi ya da kapat düğmesi) eski dikey oynatıcıya dönülür.
 */
export function AodScreen({ onClose }: { onClose: () => void }) {
  const p = usePlayer();
  const position = usePlayerPosition();
  const [view, setView] = useState(loadView);
  const [shift, setShift] = useState({ x: 0, y: 0 });
  const [dim, setDim] = useState(loadDim);
  const down = useRef(0);

  // Yönlendirme, ekranı açık tutma ve sistem çubuklarını gizleme yerelde yapılır; kapanınca hepsi geri alınır.
  // Geri hareketi için kendi geçmiş girdisi eklenir: geri tuşu yalnız AOD'u kapatır.
  useEffect(() => {
    void ViolaPlayer.aod({ on: true }).catch(() => {});
    window.history.pushState({ violaAod: true }, "");
    const onPop = () => onClose();
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      void ViolaPlayer.aod({ on: false }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // OLED yanmasına karşı içerik dakikada bir birkaç piksel kayar.
  useEffect(() => {
    const t = setInterval(() => setShift({ x: Math.round((Math.random() - 0.5) * 20), y: Math.round((Math.random() - 0.5) * 16) }), 60000);
    return () => clearInterval(t);
  }, []);

  if (!p.now) return null;
  const progress = p.durationMs > 0 ? Math.min(1, position / p.durationMs) : 0;
  const album = p.current?.album ?? "";

  const toggle = () => {
    if (Date.now() - down.current > 500) return; // uzun basış görselleştirici modunu değiştirir; görünümü değiştirmesin
    const v = view === "viz" ? "cover" : "viz";
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* yok say */
    }
  };

  return (
    <div className="fixed inset-0 z-[80] overflow-hidden bg-black text-white" role="dialog" aria-label="AOD modu">
      <div
        className="flex h-full w-full items-center gap-10 px-12 py-6"
        style={{ transform: `translate(${shift.x}px, ${shift.y}px)`, transition: "transform 2s ease-in-out" }}
      >
        <div
          className={`relative aspect-square h-full max-h-[calc(100vh-3rem)] shrink-0 ${view === "cover" ? "overflow-hidden rounded-2xl bg-neutral-950" : ""}`}
          role="button"
          aria-label={view === "viz" ? "Kapağı göster" : "Görselleştiriciyi göster"}
          onPointerDown={() => (down.current = Date.now())}
          onClick={toggle}
        >
          {view === "cover" ? (
            p.cover ? <img src={p.cover} alt="" draggable={false} className="h-full w-full object-cover" /> : null
          ) : (
            <Visualizer tint={p.tint} free={false} bleed />
          )}
        </div>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-center [text-shadow:0_2px_14px_#000]">
          <p className="truncate font-display text-4xl font-bold tracking-tight">{p.now.title}</p>
          <p className="mt-1 truncate text-xl text-white/70">{p.now.artist}</p>
          {album && <p className="mt-1 truncate text-base text-white/45">{album}</p>}
          <div className="mt-8">
            <SeekBar value={progress} onSeek={p.seek} valueText={`${formatTime(position)} / ${p.duration}`} />
            <div className="mt-3 flex justify-between text-sm tabular-nums text-white/55">
              <span>{formatTime(position)}</span>
              <span>{p.duration}</span>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-center gap-10">
            <button aria-label="Önceki" onClick={p.previous} className="viola-press flex h-12 w-12 items-center justify-center rounded-full text-white/80">
              <PrevIcon width={30} height={30} />
            </button>
            <button
              aria-label={p.now.playing ? "Duraklat" : "Oynat"}
              onClick={p.toggle}
              className="viola-press-soft flex h-16 w-16 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white"
            >
              {p.now.playing ? <PauseIcon width={26} height={26} /> : <PlayIcon width={26} height={26} />}
            </button>
            <button aria-label="Sonraki" onClick={p.next} className="viola-press flex h-12 w-12 items-center justify-center rounded-full text-white/80">
              <NextIcon width={30} height={30} />
            </button>
          </div>
        </div>
      </div>

      <button
        aria-label="Parlaklık"
        onClick={() => {
          const d = (dim + 1) % DIMS.length;
          setDim(d);
          try {
            localStorage.setItem(DIM_KEY, String(d));
          } catch {
            /* yok say */
          }
        }}
        className="absolute right-16 top-4 flex h-11 w-11 items-center justify-center rounded-full text-white/35 active:bg-white/10"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      </button>
      {/* parlaklık örtüsü: düğmelerin üstünde, dokunuşu engellemez */}
      <div className="pointer-events-none absolute inset-0 z-10 bg-black" style={{ opacity: DIMS[dim], transition: "opacity 300ms" }} />
      <button
        aria-label="AOD modundan çık"
        onClick={() => window.history.back()}
        className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full text-white/35 active:bg-white/10"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
