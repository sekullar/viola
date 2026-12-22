import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, DownloadIcon, PauseIcon, PlayIcon } from "@viola/ui";
import type { RecognizeResult } from "../../player/discover";
import { AlertCircleIcon, MicIcon, MicOffIcon, MusicNoteIcon, SpinnerIcon, WaveformIcon } from "./icons";
import { useReducedMotion, type RecognizePhase } from "./useDiscover";

type Props = {
  open: boolean;
  phase: RecognizePhase;
  /** 0..1 arası anlık mikrofon seviyesi. */
  level: number;
  result: RecognizeResult | null;
  errorMessage: string | null;
  actionBusy?: "play" | "download" | null;
  actionFeedback?: { kind: "info" | "error"; text: string } | null;
  isPlayingResult?: boolean;
  onStart: () => void;
  onStop: () => void;
  onClose: () => void;
  onPlayResult: (result: RecognizeResult) => void;
  onDownloadResult: (result: RecognizeResult) => void;
};

/**
 * Tam ekran Shazam benzeri şarkı tanıma paneli.
 * Animasyonlarda yalnızca transform ve opacity kullanılır; "Hareketi azalt" tercihinde sadeleşir.
 */
export function RecognizeSheet({
  open,
  phase,
  level,
  result,
  errorMessage,
  actionBusy = null,
  actionFeedback = null,
  isPlayingResult = false,
  onStart,
  onStop,
  onClose,
  onPlayResult,
  onDownloadResult,
}: Props) {
  const reducedMotion = useReducedMotion();
  const [imgFailed, setImgFailed] = useState(false);

  // Yeni sonuç gelince kapak hata bayrağını sıfırla.
  useEffect(() => {
    setImgFailed(false);
  }, [result?.cover, result?.title]);

  // Klavyede Escape ile kapat.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const timing = {
    transitionDuration: open ? "var(--dur-sheet-open), 0ms" : "var(--dur-sheet-close), 0ms",
    transitionDelay: open ? "0ms, 0ms" : "0ms, var(--dur-sheet-close)",
    transitionTimingFunction: open ? "var(--ease-spring), linear" : "var(--ease-out-strong), linear",
  } as const;

  const isListening = phase === "listening";
  const isProcessing = phase === "processing";
  const showMicStage = phase === "idle" || isListening || isProcessing;

  // Seviye (0..1) değerine göre halka ölçeği ve opaklığı; "Hareketi azalt" açıkken yalnızca yumuşak opaklık değişir.
  const r1Scale = isListening && !reducedMotion ? 1 + level * 0.24 : 1;
  const r2Scale = isListening && !reducedMotion ? 1.04 + level * 0.46 : 1.04;
  const r3Scale = isListening && !reducedMotion ? 1.08 + level * 0.72 : 1.08;
  const micScale = isListening && !reducedMotion ? 1 + level * 0.06 : 1;

  const r1Opacity = isListening ? (reducedMotion ? 0.16 + level * 0.2 : 0.24 + level * 0.34) : isProcessing ? 0.22 : 0.14;
  const r2Opacity = isListening ? (reducedMotion ? 0.09 + level * 0.12 : 0.14 + level * 0.28) : isProcessing ? 0.12 : 0.07;
  const r3Opacity = isListening && !reducedMotion ? 0.07 + level * 0.22 : 0;

  const content = (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-[55] bg-black"
        style={{
          opacity: open ? "var(--scrim-opacity, 0.6)" : 0,
          visibility: open ? "visible" : "hidden",
          pointerEvents: open ? "auto" : "none",
          transitionProperty: "opacity, visibility",
          willChange: "opacity",
          ...timing,
        }}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Şarkıyı tanı"
        aria-hidden={!open}
        inert={!open}
        className="viola-sheet fixed inset-x-0 top-0 z-[60] flex flex-col overflow-hidden rounded-t-viola-sheet bg-viola-player-bg"
        style={{
          transform: open ? "translateY(0)" : "translateY(105%)",
          visibility: open ? "visible" : "hidden",
          pointerEvents: open ? "auto" : "none",
          transitionProperty: "transform, visibility",
          ...timing,
        }}
      >
        {/* Statik mor parlama (PlayerSheet ile uyumlu, animasyonsuz). */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: "radial-gradient(ellipse at 50% 40%, rgba(158,0,179,0.24) 0%, transparent 68%)" }}
        />

        <header className="relative z-10 flex items-center justify-between px-5 pb-2 pt-[calc(var(--viola-safe-top)+1.25rem)]">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-viola-primary/20 text-viola-primary">
              <WaveformIcon width={18} height={18} />
            </span>
            <h2 className="font-display text-lg font-bold tracking-tight text-viola-text">Şarkıyı tanı</h2>
          </div>

          <button
            type="button"
            aria-label="Kapat"
            onClick={onClose}
            className="viola-press-soft flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-viola-text"
          >
            <CloseIcon width={20} height={20} />
          </button>
        </header>

        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pb-[calc(var(--viola-safe-bottom)+2.5rem)] pt-4">
          {showMicStage && (
            <div className="my-auto flex w-full max-w-sm flex-col items-center">
              <div className="relative flex h-64 w-64 items-center justify-center">
                {/* Dış halka */}
                <div
                  aria-hidden="true"
                  className="viola-mic-ring pointer-events-none absolute h-52 w-52 rounded-full border border-viola-primary/50 bg-viola-primary/25"
                  style={{
                    transform: `scale(${r3Scale.toFixed(3)})`,
                    opacity: r3Opacity,
                  }}
                />
                {/* Orta halka */}
                <div
                  aria-hidden="true"
                  className="viola-mic-ring pointer-events-none absolute h-44 w-44 rounded-full bg-viola-primary"
                  style={{
                    transform: `scale(${r2Scale.toFixed(3)})`,
                    opacity: r2Opacity,
                  }}
                />
                {/* İç halka */}
                <div
                  aria-hidden="true"
                  className={`viola-mic-ring pointer-events-none absolute h-36 w-36 rounded-full bg-viola-primary ${
                    phase === "idle" && !reducedMotion ? "viola-mic-breathe" : ""
                  }`}
                  style={{
                    transform: `scale(${r1Scale.toFixed(3)})`,
                    opacity: r1Opacity,
                  }}
                />

                {/* Eşleştirme sırasında dönen halka (hareketi azalt açıkken sade statik halka). */}
                {isProcessing && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 160 160"
                    className={`pointer-events-none absolute h-40 w-40 text-viola-primary ${reducedMotion ? "opacity-80" : "viola-spin"}`}
                  >
                    <circle cx="80" cy="80" r="74" fill="none" stroke="currentColor" strokeWidth="3" opacity="0.2" />
                    <path
                      d="M 80 6 A 74 74 0 0 1 154 80"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                    />
                  </svg>
                )}

                {/* Büyük mikrofon düğmesi */}
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => (isListening ? onStop() : onStart())}
                  aria-label={isProcessing ? "Eşleştiriliyor" : isListening ? "Dinlemeyi durdur" : "Şarkıyı dinle"}
                  className="viola-press-soft relative flex h-32 w-32 items-center justify-center rounded-full bg-viola-primary text-white disabled:opacity-90"
                  style={{
                    transform: `scale(${micScale.toFixed(3)})`,
                    transition: reducedMotion ? "none" : "transform 90ms linear, opacity 180ms ease-out",
                    willChange: "transform",
                  }}
                >
                  {isProcessing ? <WaveformIcon width={46} height={46} /> : <MicIcon width={46} height={46} />}
                </button>
              </div>

              <div aria-live="polite" className="mt-8 text-center">
                <p className="font-display text-2xl font-bold tracking-tight text-viola-text">
                  {isListening ? "Dinliyorum…" : isProcessing ? "Eşleştiriyorum…" : "Dinlemek için dokun"}
                </p>
                <p className="mt-2 text-sm text-white/60">
                  {isListening
                    ? "Telefonu çalan müziğe yakın tut"
                    : isProcessing
                      ? "Şarkı parmak izi kontrol ediliyor"
                      : "Mikrofona dokunup etrafındaki şarkıyı bul"}
                </p>
              </div>

              <div className="mt-10 flex min-h-12 items-center justify-center">
                {isListening && (
                  <button
                    type="button"
                    onClick={onStop}
                    aria-label="Dinlemeyi durdur"
                    className="viola-press flex min-h-11 items-center justify-center rounded-full border border-viola-border bg-viola-surface px-6 text-sm font-medium text-viola-text"
                  >
                    Durdur
                  </button>
                )}
              </div>
            </div>
          )}

          {phase === "result" && result && (
            <div className="viola-page my-auto flex w-full max-w-sm flex-col items-center">
              <div className="mb-5 h-52 w-52 overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-viola-art-1 to-viola-art-2">
                {result.cover && !imgFailed ? (
                  <img
                    src={result.cover}
                    alt={`${result.title} kapak görseli`}
                    onError={() => setImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-white/65">
                    <MusicNoteIcon width={52} height={52} />
                  </div>
                )}
              </div>

              <span className="mb-2.5 inline-flex items-center rounded-full bg-viola-primary/20 px-3 py-1 text-xs font-semibold text-viola-primary">
                Eşleşme bulundu
              </span>

              <h3 className="w-full truncate text-center font-display text-2xl font-bold tracking-tight text-viola-text">
                {result.title}
              </h3>
              <p className="mt-1 w-full truncate text-center text-base text-white/75">{result.artist}</p>
              {result.album && <p className="mt-0.5 w-full truncate text-center text-xs text-viola-muted">{result.album}</p>}

              {actionFeedback && (
                <p
                  role="status"
                  className={`mt-4 text-center text-xs font-medium ${
                    actionFeedback.kind === "error" ? "text-red-400" : "text-viola-primary"
                  }`}
                >
                  {actionFeedback.text}
                </p>
              )}

              <div className="mt-7 grid w-full grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={() => onPlayResult(result)}
                  aria-label={isPlayingResult ? `${result.title} duraklat` : `${result.title} oynat`}
                  className="viola-press-soft flex min-h-12 items-center justify-center gap-2 rounded-viola-control bg-viola-primary px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {actionBusy === "play" ? (
                    <SpinnerIcon width={18} height={18} />
                  ) : isPlayingResult ? (
                    <PauseIcon width={18} height={18} />
                  ) : (
                    <PlayIcon width={18} height={18} />
                  )}
                  <span>{isPlayingResult ? "Duraklat" : "Oynat"}</span>
                </button>

                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={() => onDownloadResult(result)}
                  aria-label={`${result.title} indir`}
                  className="viola-press-soft flex min-h-12 items-center justify-center gap-2 rounded-viola-control border border-viola-border bg-viola-surface-2 px-4 py-3 text-sm font-semibold text-viola-text disabled:opacity-60"
                >
                  {actionBusy === "download" ? <SpinnerIcon width={18} height={18} /> : <DownloadIcon width={18} height={18} />}
                  <span>İndir</span>
                </button>
              </div>

              <div className="mt-3 flex w-full items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onStart}
                  aria-label="Yeni şarkı tanı"
                  className="viola-press flex min-h-11 flex-1 items-center justify-center rounded-viola-control border border-viola-border bg-viola-surface px-4 text-sm font-medium text-viola-muted"
                >
                  Tekrar tanı
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Paneli kapat"
                  className="viola-press flex min-h-11 flex-1 items-center justify-center rounded-viola-control border border-viola-border bg-viola-surface px-4 text-sm font-medium text-viola-text"
                >
                  Kapat
                </button>
              </div>
            </div>
          )}

          {phase === "none" && (
            <div className="viola-page my-auto flex w-full max-w-sm flex-col items-center text-center">
              <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-full border border-viola-mini-border bg-viola-mini-bg text-viola-primary">
                <WaveformIcon width={34} height={34} />
              </div>
              <h3 className="font-display text-2xl font-bold tracking-tight text-viola-text">Bulunamadı, tekrar dene</h3>
              <p className="mt-2 text-sm text-white/60">
                Ortam gürültülü olabilir veya çalan şarkı veritabanında eşleşmedi.
              </p>
              <div className="mt-8 flex w-full flex-col gap-3">
                <button
                  type="button"
                  onClick={onStart}
                  aria-label="Tekrar dene"
                  className="viola-press-soft flex min-h-12 w-full items-center justify-center rounded-viola-control bg-viola-primary px-5 py-3 text-base font-semibold text-white"
                >
                  Tekrar dene
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Kapat"
                  className="viola-press flex min-h-11 w-full items-center justify-center rounded-viola-control border border-viola-border bg-viola-surface px-5 text-sm font-medium text-viola-text"
                >
                  Kapat
                </button>
              </div>
            </div>
          )}

          {phase === "denied" && (
            <div className="viola-page my-auto flex w-full max-w-sm flex-col items-center text-center">
              <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-full border border-red-500/30 bg-red-500/10 text-red-400">
                <MicOffIcon width={34} height={34} />
              </div>
              <h3 className="font-display text-2xl font-bold tracking-tight text-viola-text">Mikrofon izni gerekli</h3>
              <p className="mt-2 text-sm text-white/60">
                Şarkıyı tanıyabilmek için mikrofon erişimi reddedildi. Android ayarlarından Viola için mikrofon iznini açıp tekrar dene.
              </p>
              <div className="mt-8 flex w-full flex-col gap-3">
                <button
                  type="button"
                  onClick={onStart}
                  aria-label="Mikrofon iznini tekrar dene"
                  className="viola-press-soft flex min-h-12 w-full items-center justify-center rounded-viola-control bg-viola-primary px-5 py-3 text-base font-semibold text-white"
                >
                  Tekrar dene
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Kapat"
                  className="viola-press flex min-h-11 w-full items-center justify-center rounded-viola-control border border-viola-border bg-viola-surface px-5 text-sm font-medium text-viola-text"
                >
                  Kapat
                </button>
              </div>
            </div>
          )}

          {phase === "error" && (
            <div className="viola-page my-auto flex w-full max-w-sm flex-col items-center text-center">
              <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-full border border-red-500/30 bg-red-500/10 text-red-400">
                <AlertCircleIcon width={34} height={34} />
              </div>
              <h3 className="font-display text-2xl font-bold tracking-tight text-viola-text">Tanıma başarısız</h3>
              <p className="mt-2 text-sm text-white/60">
                {errorMessage || "Bir hata oluştu. İnternet bağlantını kontrol edip tekrar dene."}
              </p>
              <div className="mt-8 flex w-full flex-col gap-3">
                <button
                  type="button"
                  onClick={onStart}
                  aria-label="Tekrar dene"
                  className="viola-press-soft flex min-h-12 w-full items-center justify-center rounded-viola-control bg-viola-primary px-5 py-3 text-base font-semibold text-white"
                >
                  Tekrar dene
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Kapat"
                  className="viola-press flex min-h-11 w-full items-center justify-center rounded-viola-control border border-viola-border bg-viola-surface px-5 text-sm font-medium text-viola-text"
                >
                  Kapat
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
