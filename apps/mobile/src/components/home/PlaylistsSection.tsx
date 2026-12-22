import type { CSSProperties } from "react";
import { HeartIcon, ListIcon } from "@viola/ui";
import type { DlPlaylist } from "../../player/PlayerProvider";
import { coverSrc } from "../../player/lists";
import { CoverTile } from "./TrackCover";

type Props = {
  staggerIndex: number;
  playlists: DlPlaylist[];
  covers: Record<string, string>;
  userCovers: Record<string, string>;
  onSelect: (name: string) => void;
  onSeeAll: () => void;
  onCreate: () => void;
};

/**
 * "Listelerin": Son çalınanlar ile aynı 128px kapak karo dili, sağda "Tümü".
 */
export function PlaylistsSection({
  staggerIndex,
  playlists,
  covers,
  userCovers,
  onSelect,
  onSeeAll,
  onCreate,
}: Props) {
  return (
    <section
      aria-label="Listelerin"
      className="home-enter mt-8"
      style={{ "--s": staggerIndex } as CSSProperties}
    >
      <div className="mb-3 flex items-center justify-between px-4">
        <h2 className="font-display text-[20px] font-bold leading-tight text-viola-text">Listelerin</h2>
        <button
          type="button"
          aria-label="Tüm listeleri gör"
          onClick={onSeeAll}
          className="home-press -my-2 -mr-1 flex min-h-[44px] items-center px-1 text-[13px] font-medium text-viola-text/60"
        >
          Tümü
        </button>
      </div>

      {playlists.length > 0 ? (
        <div className="viola-scroll-x flex gap-3 overflow-x-auto px-4">
          {playlists.map((p) => {
            const imageSrc = p.kind === "user" ? userCovers[p.name] : coverSrc(covers[p.name]);
            const fallbackUri = !imageSrc ? p.tracks[0]?.uri : undefined;
            const fallbackIcon =
              p.kind === "liked" ? (
                <HeartIcon width={28} height={28} />
              ) : (
                <ListIcon width={28} height={28} />
              );

            return (
              <button
                key={p.name}
                type="button"
                aria-label={`${p.name}, ${p.tracks.length} şarkı`}
                onClick={() => onSelect(p.name)}
                className="home-press flex w-[128px] shrink-0 flex-col text-left"
              >
                <CoverTile
                  imageSrc={imageSrc}
                  uri={fallbackUri}
                  size={256}
                  className="h-[128px] w-[128px] rounded-lg"
                  fallback={fallbackIcon}
                />
                <p className="mt-2 truncate text-[13px] font-medium leading-snug text-viola-text">
                  {p.name}
                </p>
                <p className="mt-0.5 truncate text-[12px] font-normal leading-snug text-viola-text/60">
                  {p.tracks.length} şarkı
                </p>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="px-4">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-viola-surface-2 px-4 py-2">
            <p className="text-[13px] font-normal text-viola-text/60">Henüz listen yok</p>
            <button
              type="button"
              aria-label="Yeni liste oluştur"
              onClick={onCreate}
              className="home-press flex min-h-[44px] shrink-0 items-center px-2 text-[13px] font-semibold text-viola-text"
            >
              Oluştur
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
