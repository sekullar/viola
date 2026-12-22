import { useState, type CSSProperties } from "react";
import { CheckIcon, DownloadIcon, PauseIcon, PlayIcon } from "@viola/ui";
import type { SearchResult } from "../../player/discover";
import { formatTime } from "../../player/PlayerProvider";
import { EqualizerBars, MusicNoteIcon, SpinnerIcon } from "./icons";

export type ResultDownloadState = "queued" | "running" | "done" | "exists" | "error";

type Props = {
  result: SearchResult;
  /** Bu sonuç şu an akıştan aktif şarkı mı? */
  active: boolean;
  /** Akış şu an çalıyor mu (false ise duraklatılmış)? */
  playing: boolean;
  /** Akış başlatılırken bekleme göstergesi. */
  loadingStream?: boolean;
  /** İndirme kuyruğundaki mevcut durum (varsa). */
  downloadState?: ResultDownloadState;
  downloadProgress?: number;
  onPlay: (result: SearchResult) => void;
  onDownload: (result: SearchResult) => void;
  stagger?: number;
};

/** Arama sonucu satırı: kapak, başlık, sanatçı, süre, "Oynat" (akıştan) ve "İndir" eylemleri. */
export function ResultRow({
  result,
  active,
  playing,
  loadingStream = false,
  downloadState,
  downloadProgress = 0,
  onPlay,
  onDownload,
  stagger,
}: Props) {
  const [imgFailed, setImgFailed] = useState(false);

  const isBusyDl = downloadState === "queued" || downloadState === "running";
  const isDoneDl = downloadState === "done" || downloadState === "exists";

  const playLabel = active && playing ? `${result.title} duraklat` : `${result.title} oynat`;
  const dlLabel = isDoneDl
    ? `${result.title} indirildi`
    : isBusyDl
      ? `${result.title} indiriliyor`
      : `${result.title} indir`;

  return (
    <li
      className={stagger !== undefined ? "viola-stagger" : undefined}
      style={stagger !== undefined ? ({ "--i": stagger } as CSSProperties) : undefined}
    >
      <div
        className={`flex items-center gap-2 rounded-viola-card border px-2 py-2 ${
          active ? "border-viola-primary/35 bg-viola-primary/10" : "border-viola-border bg-viola-surface"
        }`}
      >
        <button
          type="button"
          onClick={() => onPlay(result)}
          disabled={loadingStream}
          aria-label={playLabel}
          className="viola-press flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left disabled:opacity-70"
        >
          <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-viola-art-1 to-viola-art-2">
            {result.cover && !imgFailed ? (
              <img
                src={result.cover}
                alt=""
                loading="lazy"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-white/60">
                <MusicNoteIcon width={20} height={20} />
              </div>
            )}
            {active && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-white">
                <EqualizerBars playing={playing} />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className={`truncate text-[15px] font-semibold leading-snug ${active ? "text-viola-primary" : "text-viola-text"}`}>
                {result.title}
              </p>
            </div>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-viola-muted">
              <span className="truncate">{result.artist || "Bilinmeyen sanatçı"}</span>
              {result.durationMs > 0 && (
                <>
                  <span aria-hidden="true" className="text-viola-dim">·</span>
                  <span className="shrink-0 tabular-nums text-viola-dim">{formatTime(result.durationMs)}</span>
                </>
              )}
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onPlay(result)}
            disabled={loadingStream}
            aria-label={playLabel}
            aria-pressed={active && playing}
            title={active && playing ? "Duraklat" : "Oynat"}
            className={`viola-press flex h-11 w-11 items-center justify-center rounded-full ${
              active && playing
                ? "bg-viola-primary text-white"
                : "border border-viola-border bg-viola-surface-2 text-viola-text"
            }`}
          >
            {loadingStream ? (
              <SpinnerIcon width={18} height={18} />
            ) : active && playing ? (
              <PauseIcon width={17} height={17} />
            ) : (
              <PlayIcon width={18} height={18} />
            )}
          </button>

          <button
            type="button"
            onClick={() => onDownload(result)}
            disabled={isBusyDl || isDoneDl}
            aria-label={dlLabel}
            title={isDoneDl ? "İndirildi" : isBusyDl ? "İndiriliyor" : "İndir"}
            className={`viola-press flex h-11 w-11 items-center justify-center rounded-full ${
              isDoneDl
                ? "bg-viola-primary/20 text-viola-primary"
                : isBusyDl
                  ? "bg-viola-primary/15 text-viola-primary"
                  : "border border-viola-border bg-viola-surface-2 text-viola-text"
            }`}
          >
            {downloadState === "running" ? (
              <span className="text-[11px] font-bold tabular-nums">%{Math.round(downloadProgress * 100)}</span>
            ) : downloadState === "queued" ? (
              <SpinnerIcon width={17} height={17} />
            ) : isDoneDl ? (
              <CheckIcon width={18} height={18} />
            ) : (
              <DownloadIcon width={18} height={18} />
            )}
          </button>
        </div>
      </div>
    </li>
  );
}

/** Arama yüklenirken gösterilen iskelet satırı (yalnızca opacity animasyonu). */
export function ResultRowSkeleton() {
  return (
    <li
      aria-hidden="true"
      className="viola-pulse-opacity flex items-center gap-3 rounded-viola-card border border-viola-border bg-viola-surface px-2.5 py-2.5"
    >
      <div className="h-12 w-12 shrink-0 rounded-lg bg-viola-surface-2" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3.5 w-3/4 rounded-full bg-viola-surface-2" />
        <div className="h-3 w-1/2 rounded-full bg-viola-surface-2" />
      </div>
      <div className="flex shrink-0 gap-1.5">
        <div className="h-11 w-11 rounded-full bg-viola-surface-2" />
        <div className="h-11 w-11 rounded-full bg-viola-surface-2" />
      </div>
    </li>
  );
}
