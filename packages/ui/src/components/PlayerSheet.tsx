import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import {
  BoltIcon,
  ChevronDownIcon,
  DotsVerticalIcon,
  GaugeIcon,
  HeartIcon,
  HeartOutlineIcon,
  MoonIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  ListIcon,
  QueueIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
} from "./icons";
import { Switch } from "./Controls";
import { SeekBar } from "./SeekBar";
import { Swap } from "./Swap";
import type { NowPlaying } from "./MiniPlayer";

type Props = {
  open: boolean;
  track: NowPlaying;
  elapsed: string;
  duration: string;
  /** Şarkı süresi (ms); sürüklerken zaman etiketini hesaplamak için. */
  durationMs?: number;
  onClose: () => void;
  onToggle: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  /** Çubuktan sarma: 0..1 oran. */
  onSeek?: (fraction: number) => void;
  /** Albüm kapağı ve ondan çıkan ton: popup arka planı bu tonu alır, uygulamanın geri kalanı mor kalır. */
  cover?: string | null;
  tint?: string | null;
  boosterOn?: boolean;
  onBoosterChange?: (on: boolean) => void;
  shuffle?: boolean;
  onShuffle?: () => void;
  /** 0 kapalı, 1 tek şarkı, 2 tüm liste. */
  repeat?: 0 | 1 | 2;
  onRepeat?: () => void;
  speed?: number;
  onSpeed?: (speed: number) => void;
  /** Uyku zamanlayıcısı bitişi (epoch ms), 0 = kapalı. */
  sleepAt?: number;
  onSleep?: (minutes: number) => void;
  liked?: boolean;
  onLike?: () => void;
  onQueue?: () => void;
  /** Kapağın arka yüzü (ses görselleştirme); yalnız çevrilmişken ve pop-up açıkken oluşturulur. */
  backFace?: ReactNode;
  /** Arka yüz görünür oldu/kapandı (ses analizini aç/kapat). */
  onFlip?: (visible: boolean) => void;
  /** Menüden AOD moduna geç (yatay, siyah ekran). */
  onAod?: () => void;
  /** Menüden çalan şarkıyı oynatma listesine ekle. */
  onAddToList?: () => void;
  /** Üstte, kapağın hemen önünde duran cihaz seçici. */
  devices?: ReactNode;
  /** Kumandanın altındaki satır (karşı cihazın sesi, çalma devri). */
  footer?: ReactNode;
  /** Karşı cihaz kumanda ediliyor: yalnız bu cihazda çalışan ayarlar (karıştırma, tekrar, hız, uyku, booster) gizlenir. */
  remote?: boolean;
};

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SLEEPS = [15, 30, 45, 60];

function fmt(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(t / 60)}:${(t % 60).toString().padStart(2, "0")}`;
}

/**
 * Tam ekran oynatıcı. Eski sürümdeki FPS sorununun düzeltmesi:
 *  - yalnızca translateY ile açılır/kapanır (border-radius/box-shadow animasyonu yok)
 *  - glow, animasyonsuz statik bir katman
 *  - kapalıyken görünmez + inert, yani boyama maliyeti yok
 */
/** Parmakla sürüklerken değerler CSS değişkenlerine yazılır (React yeniden render etmez, 60/120 fps akar). */
function setDrag(y: number, p: number) {
  const s = document.documentElement.style;
  s.setProperty("--drag-y", `${y}px`);
  s.setProperty("--drag-p", String(p));
}
function setDragging(on: boolean) {
  if (on) document.documentElement.setAttribute("data-dragging", "");
  else document.documentElement.removeAttribute("data-dragging");
}

const START_PX = 6; // sürükleme sayılması için gereken minimum hareket
const CLOSE_FRACTION = 0.22; // ekranın bu kadarı aşağı çekilirse kapanır
const CLOSE_VELOCITY = 0.6; // px/ms: hızlı aşağı fırlatma da kapatır

function AodGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2" y="6" width="20" height="12" rx="2.5" />
      <path d="M6 12h4M6 9.5h2" />
      <circle cx="17" cy="12" r="2" />
    </svg>
  );
}

export function PlayerSheet({
  open,
  track,
  elapsed,
  duration,
  durationMs = 0,
  onClose,
  onToggle,
  onNext,
  onPrev,
  onSeek,
  cover = null,
  tint = null,
  boosterOn = false,
  onBoosterChange,
  shuffle = false,
  onShuffle,
  repeat = 0,
  onRepeat,
  speed = 1,
  onSpeed,
  sleepAt = 0,
  onSleep,
  liked = false,
  onLike,
  onQueue,
  backFace,
  onFlip,
  onAod,
  onAddToList,
  devices,
  footer,
  remote = false,
}: Props) {
  const drag = useRef({ id: -1, startY: 0, y: 0, active: false, samples: [] as { t: number; y: number }[] });
  const justDragged = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);

  // Isınma: kapalıyken sheet "visibility:hidden" olduğundan hiç boyanmaz; ilk açılışta tüm katman, kapak çözümü ve
  // yazı yerleşimi o karede yapılıp takılma yaratır. Boşta, kapak başına bir kez, görünmez (opacity .01) kısa bir CSS
  // animasyonu paneli boyatır. Animasyon bitince kapalı stil geçişsiz geri gelir (animasyon taban stili değiştirmez).
  const [warm, setWarm] = useState(false);
  const warmedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (open || warmedFor.current === cover) return;
    const run = () => {
      warmedFor.current = cover;
      setWarm(true);
    };
    const ric = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const id = ric.requestIdleCallback ? ric.requestIdleCallback(run, { timeout: 3000 }) : (setTimeout(run, 1200) as unknown as number);
    return () => {
      if (ric.requestIdleCallback) ric.cancelIdleCallback?.(id);
      else clearTimeout(id);
    };
  }, [cover, open]);
  const lastTap = useRef(0);
  const onCoverClick = () => {
    const now = Date.now();
    if (now - lastTap.current < 400) {
      lastTap.current = 0;
      setFlipped((f) => !f);
    } else lastTap.current = now;
  };
  // Çalma/duraklatma yalnız aktifken çizim istenir; üst katman buna göre ses analizini açar.
  useEffect(() => {
    onFlip?.(flipped && open);
  }, [flipped, open, onFlip]);
  // Uyku zamanlayıcısı kalan süresi: menü açıkken dakikada bir tazelenir.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!sleepAt) return;
    setClock(Date.now());
    const t = setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(t);
  }, [sleepAt]);
  const sleepLeftMin = sleepAt ? Math.max(1, Math.ceil((sleepAt - clock) / 60000)) : 0;

  // Oynatıcı kapanınca menü de kapanır.
  useEffect(() => {
    if (!open) setMenuOpen(false);
  }, [open]);

  const onPointerDown = (e: RPointerEvent) => {
    justDragged.current = false;
    if (!open || !e.isPrimary) return;
    drag.current = { id: e.pointerId, startY: e.clientY, y: 0, active: false, samples: [{ t: e.timeStamp, y: e.clientY }] };
  };

  const onPointerMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (e.pointerId !== d.id) return;
    const dy = e.clientY - d.startY;
    if (!d.active) {
      if (Math.abs(dy) < START_PX) return;
      d.active = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDragging(true); // geçişleri kapatır; sheet parmağı birebir takip eder
    }
    // Yukarı çekmede lastik gibi direnç.
    d.y = dy < 0 ? dy * 0.15 : dy;
    d.samples.push({ t: e.timeStamp, y: e.clientY });
    if (d.samples.length > 6) d.samples.shift();
    setDrag(d.y, Math.min(1, Math.max(0, d.y / (window.innerHeight * 0.7))));
  };

  const finish = (e: RPointerEvent) => {
    const d = drag.current;
    if (e.pointerId !== d.id) return;
    d.id = -1;
    if (!d.active) return;
    d.active = false;
    justDragged.current = true; // bırakılan butonun click'ini yut
    setTimeout(() => (justDragged.current = false), 0);

    const first = d.samples[0];
    const last = d.samples[d.samples.length - 1];
    const v = last && first && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
    const close = (d.y > window.innerHeight * CLOSE_FRACTION && v > -0.3) || v > CLOSE_VELOCITY;

    // Geçişler geri açılır; sheet bulunduğu yerden ya kapanır ya da yaylanarak yerine döner.
    setDragging(false);
    setDrag(0, 0);
    if (close) onClose();
  };

  // Sheet ile aynı süre ve eğriyi kullanır; böylece karartma sheet'in hareketiyle birlikte
  // yavaş yavaş artar, aşağı inerken yine birlikte aydınlanır. Yalnızca opacity animasyonla değişir.
  const timing = {
    transitionDuration: open ? "var(--dur-sheet-open), 0ms" : "var(--dur-sheet-close), 0ms",
    transitionDelay: open ? "0ms, 0ms" : "0ms, var(--dur-sheet-close)",
    transitionTimingFunction: open ? "var(--ease-spring), linear" : "var(--ease-sheet-close), linear",
  } as const;

  return (
    <>
    <div
      aria-hidden
      className="viola-scrim pointer-events-none fixed inset-0 z-40 bg-black"
      style={{
        opacity: open ? "calc(var(--scrim-opacity, 0.6) * (1 - var(--drag-p, 0)))" : 0,
        visibility: open ? "visible" : "hidden",
        transitionProperty: "opacity, visibility",
        willChange: "opacity",
        ...timing,
      }}
    />
    <div
      className="viola-sheet fixed inset-x-0 top-0 z-50 flex flex-col overflow-hidden rounded-t-viola-sheet bg-viola-player-bg"
      style={{
        transform: open ? "translateY(var(--drag-y, 0px))" : "translateY(105%)",
        visibility: open ? "visible" : "hidden",
        // Kapanırken sheet ekranı örter; dokunuşlar arkadaki mini oynatıcıya geçsin diye hemen kapatılır.
        pointerEvents: open ? "auto" : "none",
        transitionProperty: "transform, visibility",
        touchAction: "none", // tarayıcı kaydırma/yenileme jestlerini devralmasın
        ...timing,
        ...(!open && warm ? { animation: "viola-sheet-warm 200ms linear 1" } : null),
      }}
      onAnimationEnd={(e) => e.animationName === "viola-sheet-warm" && setWarm(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onClickCapture={(e) => {
        if (justDragged.current) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      aria-hidden={!open}
      inert={!open}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(ellipse at 50% 30%, rgba(158,0,179,0.18) 0%, transparent 70%)" }}
      />
      {/* Kapak tonu: yukarıdan aşağı sönen renk; ton değişince yumuşakça geçer. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundColor: tint ?? "transparent",
          opacity: tint ? 0.85 : 0,
          WebkitMaskImage: "linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.55) 45%, transparent 100%)",
          maskImage: "linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.55) 45%, transparent 100%)",
          transitionProperty: "background-color, opacity",
          transitionDuration: "1100ms",
          transitionTimingFunction: "cubic-bezier(0.4, 0, 0.2, 1)",
        }}
      />
      <button
        aria-label="Kapat"
        onClick={onClose}
        className="viola-press relative flex flex-col items-center gap-1.5 pb-2 pt-[calc(var(--viola-safe-top)+1.5rem)]"
      >
        <div className="h-1 w-10 rounded-full bg-viola-track" />
        <ChevronDownIcon className="text-viola-dim" />
      </button>

      {/* Kuyruk: sol üst köşe (üç noktanın simetriği). */}
      <button
        aria-label="Sıradakiler"
        onClick={onQueue}
        className="viola-press-soft absolute left-4 top-[calc(var(--viola-safe-top)+1.1rem)] z-20 flex h-11 w-11 items-center justify-center rounded-full text-viola-muted"
      >
        <QueueIcon width={22} height={22} />
      </button>

      {/* Üç nokta: sağ üst köşe; menü o köşeden büyüyerek açılır (yalnızca transform/opacity). */}
      <button
        aria-label="Menü"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((m) => !m)}
        className="viola-press-soft absolute right-4 top-[calc(var(--viola-safe-top)+1.1rem)] z-20 flex h-11 w-11 items-center justify-center rounded-full text-viola-muted"
      >
        <DotsVerticalIcon width={22} height={22} />
      </button>
      {menuOpen && <button aria-label="Menüyü kapat" className="absolute inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />}
      <div
        role="group"
        aria-label="Oynatıcı menüsü"
        aria-hidden={!menuOpen}
        inert={!menuOpen}
        className="absolute right-4 top-[calc(var(--viola-safe-top)+4rem)] z-20 w-72 origin-top-right rounded-2xl border border-viola-mini-border bg-viola-surface-2 p-1.5 shadow-2xl shadow-black/60"
        style={{
          opacity: menuOpen ? 1 : 0,
          transform: menuOpen ? "scale(1) translateY(0)" : "scale(0.82) translateY(-10px)",
          visibility: menuOpen ? "visible" : "hidden",
          pointerEvents: menuOpen ? "auto" : "none",
          transitionProperty: "transform, opacity, visibility",
          transitionDuration: menuOpen ? "460ms, 140ms, 0ms" : "200ms, 160ms, 0ms",
          transitionDelay: menuOpen ? "0ms" : "0ms, 0ms, 200ms",
          transitionTimingFunction: menuOpen ? "var(--ease-spring), linear, linear" : "var(--ease-out-strong), linear, linear",
          willChange: "transform, opacity",
        }}
      >
        {!remote && <>
        <div className="flex items-center gap-3 rounded-xl px-3 py-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-viola-primary/20 text-viola-primary">
            <BoltIcon width={20} height={20} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">Sound booster</p>
            <p className="text-xs leading-snug text-viola-muted">Sesi güçlendirir. Yüksek seste dikkat.</p>
          </div>
          <Switch label="Sound booster" checked={boosterOn} onChange={(v) => onBoosterChange?.(v)} />
        </div>

        <div className="rounded-xl px-3 py-3">
          <div className="mb-2.5 flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-viola-primary/20 text-viola-primary">
              <GaugeIcon width={20} height={20} />
            </div>
            <p className="text-[15px] font-semibold">Çalma hızı</p>
          </div>
          <div className="flex gap-1.5">
            {SPEEDS.map((v) => (
              <button
                key={v}
                onClick={() => onSpeed?.(v)}
                aria-pressed={speed === v}
                className={`viola-press-soft flex-1 rounded-lg py-2 text-sm font-semibold ${speed === v ? "bg-viola-primary text-white" : "bg-white/5 text-viola-muted"}`}
              >
                {v}x
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl px-3 py-3">
          <div className="mb-2.5 flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-viola-primary/20 text-viola-primary">
              <MoonIcon width={20} height={20} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">Uyku zamanlayıcısı</p>
              <p className="text-xs leading-snug text-viola-muted">{sleepAt ? `${sleepLeftMin} dk sonra duracak` : "Kapalı"}</p>
            </div>
          </div>
          <div className="flex gap-1.5">
            {SLEEPS.map((m) => (
              <button
                key={m}
                onClick={() => onSleep?.(m)}
                className="viola-press-soft flex-1 rounded-lg bg-white/5 py-2 text-sm font-semibold text-viola-muted"
              >
                {m} dk
              </button>
            ))}
            <button
              onClick={() => onSleep?.(0)}
              disabled={!sleepAt}
              className="viola-press-soft flex-1 rounded-lg bg-white/5 py-2 text-sm font-semibold text-viola-muted disabled:opacity-40"
            >
              Kapat
            </button>
          </div>
        </div>
        </>}

        <button
          onClick={() => {
            setMenuOpen(false);
            onAddToList?.();
          }}
          className="viola-press-soft flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-viola-primary/20 text-viola-primary">
            <ListIcon width={20} height={20} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">Oynatma listesine ekle</p>
            <p className="text-xs leading-snug text-viola-muted">Bu şarkıyı bir playlist'e ekle ya da yeni bir tane oluştur.</p>
          </div>
        </button>

        <button
          onClick={() => {
            setMenuOpen(false);
            onAod?.();
          }}
          className="viola-press-soft flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-viola-primary/20 text-viola-primary">
            <AodGlyph />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">AOD modu</p>
            <p className="text-xs leading-snug text-viola-muted">Yatay, tam siyah ekran: kapak ya da görsel, isim ve ilerleme.</p>
          </div>
        </button>
      </div>

      {devices && <div className="relative flex justify-center px-7 pt-1">{devices}</div>}

      <div className={`relative flex flex-1 flex-col justify-center px-7 pt-4 ${devices ? "pb-[calc(var(--viola-safe-bottom)+2rem)]" : "pb-[calc(var(--viola-safe-bottom)+5.5rem)]"}`}>
        {/* Kapağa çift dokunma: 3D döner, arka yüzde canlı ses görselleştirme (backFace). */}
        <div
          className={`viola-flip aspect-square w-full shrink-0 ${devices ? "mb-6 max-h-[38vh]" : "mb-8 max-h-[42vh]"}`}
          onClick={onCoverClick}
          data-flipped={flipped ? "" : undefined}
        >
          <div className="viola-flip-inner">
            <div className="viola-flip-face overflow-hidden rounded-3xl bg-gradient-to-br from-viola-art-1 to-viola-art-2 shadow-2xl shadow-black/40">
              <Swap id={cover ?? ""} kind="cover" className="h-full w-full">
                {cover && <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />}
              </Swap>
            </div>
            <div className="viola-flip-face viola-flip-back">
              {flipped && open && backFace}
            </div>
          </div>
        </div>

        <div className={`relative flex items-center ${devices ? "mb-6" : "mb-8"} justify-between [text-shadow:0_1px_10px_rgba(0,0,0,.5)]`}>
          <Swap id={`${track.title}|${track.artist}`} className="min-w-0 flex-1">
            <p className="truncate font-display text-2xl font-bold tracking-tight">{track.title}</p>
            <p className="mt-1 truncate text-sm text-white/70">{track.artist}</p>
          </Swap>
          {onLike && <button
            aria-label={liked ? "Beğenmekten vazgeç" : "Beğen"}
            aria-pressed={liked}
            onClick={onLike}
            className="viola-press-soft ml-3 shrink-0 p-1.5"
          >
            {liked ? (
              <HeartIcon width={26} height={26} className="text-viola-primary" />
            ) : (
              <HeartOutlineIcon width={26} height={26} className="text-viola-muted" />
            )}
          </button>}
        </div>

        <SeekBar value={track.progress} onSeek={(f) => onSeek?.(f)} onScrub={setScrub} valueText={`${elapsed} / ${duration}`} />
        <div className="relative mt-2 flex justify-between text-xs text-white/60">
          <span className={scrub !== null ? "text-viola-text" : undefined}>
            {scrub !== null && durationMs > 0 ? fmt(scrub * durationMs) : elapsed}
          </span>
          <span>{duration}</span>
        </div>

        {/* Ortalı sıra: play tuşu tam ortada, yan düğmeler eşit mesafede (gap ile yakınlık ayarlanır). */}
        <div className="relative mt-6 flex items-center justify-between">
          <button
            aria-label={shuffle ? "Karıştırmayı kapat" : "Karıştır"}
            aria-pressed={shuffle}
            onClick={onShuffle}
            className={`viola-press p-2 ${remote ? "invisible" : ""} ${shuffle ? "text-viola-primary" : "text-white/60"}`}
          >
            <ShuffleIcon width={24} height={24} />
          </button>
          <button aria-label="Önceki" onClick={onPrev} className="viola-press p-2 text-white/80">
            <PrevIcon width={28} height={28} />
          </button>
          <button
            aria-label={track.playing ? "Duraklat" : "Oynat"}
            onClick={onToggle}
            className="viola-press-soft flex h-16 w-16 items-center justify-center rounded-full bg-viola-primary"
          >
            {track.playing ? <PauseIcon width={24} height={24} /> : <PlayIcon width={24} height={24} />}
          </button>
          <button aria-label="Sonraki" onClick={onNext} className="viola-press p-2 text-white/80">
            <NextIcon width={28} height={28} />
          </button>
          <button
            aria-label={repeat === 0 ? "Tekrar: kapalı" : repeat === 1 ? "Tekrar: tek şarkı" : "Tekrar: tüm liste"}
            onClick={onRepeat}
            className={`viola-press p-2 ${remote ? "invisible" : ""} ${repeat === 0 ? "text-white/60" : "text-viola-primary"}`}
          >
            {repeat === 1 ? <RepeatOneIcon width={24} height={24} /> : <RepeatIcon width={24} height={24} />}
          </button>
        </div>
        {footer && <div className="relative mt-5">{footer}</div>}
      </div>
    </div>
    </>
  );
}
