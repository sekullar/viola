import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Visualizer } from "./Visualizer";
import { useLyrics } from "../player/lyrics";
import { usePlayerPosition } from "../player/PlayerProvider";

/** Kapağın arka yüzünde şarkı sözleri. Senkronlu söz varsa çalan satır vurgulanır ve ortalanır. */
export function LyricsPanel({ title, artist, durationMs }: { title: string; artist: string; durationMs: number }) {
  const lyrics = useLyrics(title, artist, durationMs);
  const pos = usePlayerPosition();
  const box = useRef<HTMLDivElement>(null);
  const synced = lyrics !== "loading" && lyrics !== "none" ? lyrics.synced : null;

  const active = useMemo(() => {
    if (!synced) return -1;
    let lo = 0;
    let hi = synced.length - 1;
    let r = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (synced[mid].t <= pos + 250) {
        r = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return r;
  }, [synced, pos]);

  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-i="${active}"]`);
    if (el && box.current) {
      const top = el.offsetTop - box.current.clientHeight / 2 + el.clientHeight / 2;
      box.current.scrollTo({ top, behavior: "smooth" });
    }
  }, [active]);

  let body;
  if (lyrics === "loading") body = <p className="m-auto text-sm text-white/60">Sözler aranıyor…</p>;
  else if (lyrics === "none") body = <p className="m-auto px-6 text-center text-sm text-white/60">Bu şarkı için söz bulunamadı.</p>;
  else if (lyrics.synced)
    body = (
      <>
        <div className="h-[35%] shrink-0" />
        {lyrics.synced.map((l, i) => (
          <p
            key={i}
            data-i={i}
            className="px-5 py-1.5 text-center text-[19px] font-bold leading-snug"
            style={{
              opacity: i === active ? 1 : i < active ? 0.35 : 0.5,
              transform: i === active ? "scale(1.04)" : "scale(1)",
              transition: "opacity 300ms, transform 400ms var(--ease-spring, ease)",
            }}
          >
            {l.text || "♪"}
          </p>
        ))}
        <div className="h-[35%] shrink-0" />
      </>
    );
  else
    body = (
      <p className="whitespace-pre-line px-6 py-6 text-center text-[17px] font-semibold leading-relaxed text-white/90">{lyrics.plain}</p>
    );

  return (
    <div
      ref={box}
      className="absolute inset-0 flex flex-col overflow-y-auto overscroll-contain rounded-[inherit] bg-black/55 text-white backdrop-blur-md"
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {body}
    </div>
  );
}

const LY_KEY = "viola.lyrics.on";

/** Sözler tam ekran: kartın bulunduğu kutudan ekrana doğru yumuşakça genişler (konum, boyut, köşe); geri hareketi yalnız bunu kapatır. */
type Box = { top: number; left: number; width: number; height: number };
function FullLyrics({ title, artist, durationMs, from, onClose }: { title: string; artist: string; durationMs: number; from: Box; onClose: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const w = window as unknown as { __violaFull?: boolean };
    w.__violaFull = true;
    window.history.pushState({ violaFull: true }, "");
    // İlk kare başlangıç kutusunda boyanır, sonra hedefe geçilir (iki kare: tarayıcı başlangıcı görsün)
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setShown(true));
    });
    let t: ReturnType<typeof setTimeout> | undefined;
    const onPop = () => {
      setShown(false); // kutuya geri küçül, sonra kaldır
      t = setTimeout(onClose, 520);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (t) clearTimeout(t);
      window.removeEventListener("popstate", onPop);
      // geri hareketi sonrası bayrak, App'in kendi popstate dinleyicisi çalıştıktan sonra düşsün
      setTimeout(() => {
        w.__violaFull = false;
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ease = "560ms cubic-bezier(0.22, 1, 0.36, 1)";
  // Çevirme kartının 3B dönüşümü "fixed"i kendi kutusuna hapseder; bu yüzden gövdeye taşınır (portal).
  return createPortal(
    <div
      className="fixed z-[75] overflow-hidden text-white backdrop-blur-xl"
      role="dialog"
      aria-label="Sözler"
      style={{
        top: shown ? 0 : from.top,
        left: shown ? 0 : from.left,
        width: shown ? "100vw" : from.width,
        height: shown ? "100dvh" : from.height,
        borderRadius: shown ? 0 : 24,
        backgroundColor: shown ? "rgba(0,0,0,0.92)" : "rgba(0,0,0,0.55)",
        transition: `top ${ease}, left ${ease}, width ${ease}, height ${ease}, border-radius ${ease}, background-color ${ease}`,
      }}
    >
      <div
        className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 px-5 pb-3 pt-[calc(var(--viola-safe-top)+0.75rem)]"
        style={{ opacity: shown ? 1 : 0, transition: shown ? "opacity 300ms ease 260ms" : "opacity 120ms ease" }}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold">{title}</p>
          <p className="truncate text-xs text-white/60">{artist}</p>
        </div>
        <button
          aria-label="Tam ekranı kapat"
          onClick={() => window.history.back()}
          className="viola-press-soft rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-bold"
        >
          Kapat
        </button>
      </div>
      <div
        className="absolute inset-0"
        style={{ paddingTop: shown ? "calc(var(--viola-safe-top) + 3.5rem)" : "0px", transition: `padding-top ${ease}` }}
      >
        <div className="relative h-full w-full">
          <LyricsPanel title={title} artist={artist} durationMs={durationMs} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Kapağın arka yüzü: görselleştirici + "Sözler" anahtarı. */
export function BackFace({ tint, title, artist, durationMs }: { tint: string | null; title: string; artist: string; durationMs: number }) {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(LY_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [full, setFull] = useState<Box | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const flip = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const v = !on;
    setOn(v);
    try {
      localStorage.setItem(LY_KEY, v ? "1" : "0");
    } catch {
      /* yok say */
    }
  };
  return (
    <div ref={wrap} className={`absolute inset-0 rounded-3xl ${on ? "overflow-hidden" : ""}`}>
      {on ? <LyricsPanel title={title} artist={artist} durationMs={durationMs} /> : <Visualizer tint={tint} />}
      <button
        onClick={flip}
        onDoubleClick={(e) => e.stopPropagation()}
        className="viola-press-soft absolute right-3 top-3 z-10 rounded-full bg-black/60 px-3.5 py-1.5 text-xs font-bold text-white backdrop-blur"
      >
        {on ? "Görsel" : "Sözler"}
      </button>
      {on && (
        <button
          aria-label="Sözleri tam ekran yap"
          onClick={(e) => {
            e.stopPropagation();
            const r = wrap.current?.getBoundingClientRect();
            setFull(r ? { top: r.top, left: r.left, width: r.width, height: r.height } : { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight });
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          className="viola-press-soft absolute left-3 top-3 z-10 rounded-full bg-black/60 px-3.5 py-1.5 text-xs font-bold text-white backdrop-blur"
        >
          Tam ekran
        </button>
      )}
      {full && <FullLyrics title={title} artist={artist} durationMs={durationMs} from={full} onClose={() => setFull(null)} />}
    </div>
  );
}
