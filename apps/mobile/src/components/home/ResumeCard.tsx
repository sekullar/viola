import type { CSSProperties } from "react";
import { PlayIcon } from "@viola/ui";
import { formatTime } from "../../player/PlayerProvider";
import type { LocalTrack } from "../../player/native";
import { CoverTile } from "./TrackCover";

type Props = {
  staggerIndex: number;
  track: LocalTrack;
  positionMs: number;
  exiting?: boolean;
  onPlay: () => void;
};

/**
 * "Devam et" satırı: yalnızca mini player'daki şarkıdan farklıysa gösterilir.
 * Kart çerçevesi yok; 64px gerçek kapak, 2px vurgu ilerleme çubuğu, 40px oynat düğmesi.
 */
export function ResumeCard({ staggerIndex, track, positionMs, exiting = false, onPlay }: Props) {
  const durationMs = Math.max(0, track.durationMs);
  const clampedPosMs = durationMs > 0 ? Math.min(Math.max(0, positionMs), durationMs) : 0;
  const ratio = durationMs > 0 ? Math.min(1, Math.max(0, clampedPosMs / durationMs)) : 0;

  return (
    <section
      aria-label="Devam et"
      className={`${exiting ? "home-resume-exit" : "home-enter"} mt-8 px-4`}
      style={{ "--s": staggerIndex } as CSSProperties}
    >
      <h2 className="mb-3 font-display text-[20px] font-bold leading-tight text-viola-text">Devam et</h2>

      <button
        type="button"
        aria-label={`${track.title} — ${track.artist}, devam et`}
        onClick={onPlay}
        className="home-press flex w-full items-center gap-3 rounded-xl bg-viola-surface-2 p-2.5 text-left"
      >
        <CoverTile uri={track.uri} size={192} className="h-16 w-16 rounded-lg" />

        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold leading-snug text-viola-text">{track.title}</p>
          <p className="mt-0.5 truncate text-[12px] font-normal leading-snug text-viola-text/60">{track.artist}</p>

          <div className="mt-2 flex items-center gap-2">
            <div className="h-[2px] flex-1 overflow-hidden rounded-full bg-viola-track">
              <div
                className="home-progress-in h-full w-full origin-left bg-viola-primary"
                style={{ transform: `scaleX(${ratio})` }}
              />
            </div>
            {durationMs > 0 && (
              <span className="shrink-0 tabular-nums text-[11px] font-normal text-viola-text/55">
                {formatTime(clampedPosMs)} / {formatTime(durationMs)}
              </span>
            )}
          </div>
        </div>

        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-viola-primary text-white"
        >
          <PlayIcon width={18} height={18} />
        </span>
      </button>
    </section>
  );
}
