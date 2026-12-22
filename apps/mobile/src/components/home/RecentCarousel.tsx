import type { CSSProperties } from "react";
import type { LocalTrack } from "../../player/native";
import type { TrackStat } from "../../player/statsTypes";
import { HomeEqualizer } from "./icons";
import { CoverTile } from "./TrackCover";

type Props = {
  staggerIndex: number;
  items: TrackStat[];
  currentId: string | null;
  mediaId: string;
  playing: boolean;
  onPlayTrack: (track: LocalTrack, allPlayable: LocalTrack[], index: number) => void;
};

/**
 * "Son çalınanlar": yatay kaydırmalı 128px kapak karoları.
 * Kapak üstünde oynat rozeti yok; yalnızca çalan şarkıda küçük ekolayzer görünür.
 */
export function RecentCarousel({ staggerIndex, items, currentId, mediaId, playing, onPlayTrack }: Props) {
  if (items.length === 0) return null;

  const playable = items.map((r) => r.track).filter((t): t is LocalTrack => Boolean(t));

  return (
    <section
      aria-label="Son çalınanlar"
      className="home-enter mt-8"
      style={{ "--s": staggerIndex } as CSSProperties}
    >
      <h2 className="mb-3 px-4 font-display text-[20px] font-bold leading-tight text-viola-text">
        Son çalınanlar
      </h2>

      <div className="viola-scroll-x flex gap-3 overflow-x-auto px-4">
        {items.map((item) => {
          const id = item.track?.id;
          const isActive = Boolean(id && (id === currentId || id === mediaId));
          const canPlay = Boolean(item.track);

          const handleClick = () => {
            if (!item.track) return;
            const idx = Math.max(0, playable.findIndex((t) => t.id === item.track!.id));
            onPlayTrack(item.track, playable, idx);
          };

          return (
            <button
              key={item.key}
              type="button"
              disabled={!canPlay}
              aria-label={canPlay ? `${item.title} — ${item.artist} çal` : `${item.title} — ${item.artist}`}
              onClick={handleClick}
              className={`home-press flex w-[128px] shrink-0 flex-col text-left ${
                canPlay ? "" : "opacity-60"
              }`}
            >
              <div className="relative h-[128px] w-[128px] overflow-hidden rounded-lg">
                <CoverTile uri={item.uri} size={256} className="h-full w-full rounded-lg" />
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="home-badge-in absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-black/75 text-viola-primary"
                  >
                    <HomeEqualizer playing={playing} />
                  </span>
                )}
              </div>

              <p
                className={`mt-2 truncate text-[13px] font-medium leading-snug ${
                  isActive ? "text-viola-primary" : "text-viola-text"
                }`}
              >
                {item.title}
              </p>
              <p className="mt-0.5 truncate text-[12px] font-normal leading-snug text-viola-text/60">
                {item.artist}
              </p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
