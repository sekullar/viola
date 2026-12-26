import { DotsVerticalIcon, HeartIcon, HeartOutlineIcon, PauseIcon, PlayIcon } from "@viola/ui";
import type { LocalTrack } from "../../../../mobile/src/player/native";
import { formatTime, usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import { TrackArt } from "../../../../mobile/src/components/TrackArt";
import { useTrackMenu } from "../../../../mobile/src/components/TrackMenu";
import { StreamBadge } from "../../../../mobile/src/components/StreamBadge";
import { usePeerHas } from "../../../../mobile/src/player/remote/store";
import { EqBars } from "./EqBars";

type Props = {
  tracks: LocalTrack[];
  onPlay: (index: number) => void;
  fromList?: string | ((track: LocalTrack) => string | undefined);
  showAlbum?: boolean;
};

export function TrackTable({ tracks, onPlay, fromList, showAlbum = true }: Props) {
  const { current, playing, toggle, isLiked, toggleLike } = usePlayer();
  const menu = useTrackMenu();
  const peerHas = usePeerHas();

  const resolveFromList = (t: LocalTrack) =>
    typeof fromList === "function" ? fromList(t) : fromList;

  const gridCols = showAlbum
    ? "grid-cols-[32px_minmax(0,1fr)_96px] lg:grid-cols-[32px_minmax(0,1.4fr)_minmax(0,0.9fr)_104px]"
    : "grid-cols-[32px_minmax(0,1fr)_104px]";

  return (
    <div className="w-full">
      <div
        className={`grid items-center gap-3 border-b border-white/[0.06] px-2.5 pb-2 text-[11.5px] font-medium text-[#6f6e78] ${gridCols}`}
      >
        <span aria-hidden />
        <span>Başlık</span>
        {showAlbum && <span className="hidden lg:block">Albüm</span>}
        <span className="pr-8 text-right">Süre</span>
      </div>

      <ul className="mt-1 flex flex-col gap-0.5">
        {tracks.map((track, index) => {
          const active = current?.id === track.id;
          const liked = isLiked(track);
          const listName = resolveFromList(track);
          const streamed = peerHas !== null && !peerHas(track);
          const press = () => (active ? toggle() : onPlay(index));

          return (
            <li
              key={`${track.id}:${index}`}
              onDoubleClick={press}
              onContextMenu={(e) => {
                e.preventDefault();
                menu.open(track, { fromList: listName });
              }}
              className={`group grid items-center gap-3 rounded-lg px-2.5 py-1.5 transition-colors ${gridCols} ${
                active ? "bg-white/[0.055]" : "hover:bg-white/[0.035]"
              }`}
            >
              <div className="flex items-center justify-center">
                <button
                  type="button"
                  aria-label={active && playing ? `${track.title} duraklat` : `${track.title} oynat`}
                  onClick={press}
                  className="viola-press flex h-7 w-7 items-center justify-center rounded-md text-[#8c8a96] hover:text-white"
                >
                  {active ? (
                    <>
                      <span className="group-hover:hidden">
                        <EqBars playing={playing} />
                      </span>
                      <span className="hidden text-[#d55be6] group-hover:inline-flex">
                        {playing ? <PauseIcon width={14} height={14} /> : <PlayIcon width={14} height={14} />}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="viola-tabular text-[12px] text-[#6f6e78] group-hover:hidden">
                        {index + 1}
                      </span>
                      <span className="hidden text-white group-hover:inline-flex">
                        <PlayIcon width={14} height={14} />
                      </span>
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={press}
                className="flex min-w-0 items-center gap-3 text-left"
              >
                <TrackArt uri={track.uri} className="h-9 w-9 rounded-md" />
                <div className="min-w-0 flex-1">
                  <p
                    className={`truncate text-[13.5px] font-medium ${
                      active ? "text-[#e082f0]" : "text-viola-text"
                    }`}
                  >
                    {track.title}
                  </p>
                  <p className="flex min-w-0 items-center gap-1.5 text-[12px] text-[#8c8a96]">
                    <span className="truncate">{track.artist}</span>
                    {streamed && <StreamBadge />}
                  </p>
                </div>
              </button>

              {showAlbum && (
                <p className="hidden truncate text-[12.5px] text-[#7c7a85] lg:block">
                  {track.album || "—"}
                </p>
              )}

              <div className="flex items-center justify-end gap-1">
                <button
                  type="button"
                  aria-label={liked ? "Beğenmekten vazgeç" : "Beğen"}
                  onClick={() => toggleLike(track)}
                  className={`viola-press flex h-7 w-7 items-center justify-center rounded-md transition-opacity ${
                    liked
                      ? "text-[#d55be6] opacity-100"
                      : "text-[#8c8a96] opacity-0 hover:bg-white/[0.07] hover:text-white group-hover:opacity-100 focus:opacity-100"
                  }`}
                >
                  {liked ? <HeartIcon width={15} height={15} /> : <HeartOutlineIcon width={15} height={15} />}
                </button>

                <span className="viola-tabular w-10 text-right text-[12px] text-[#72717b]">
                  {formatTime(track.durationMs)}
                </span>

                <button
                  type="button"
                  aria-label={`${track.title} için menü`}
                  onClick={() => menu.open(track, { fromList: listName })}
                  className="viola-press flex h-7 w-7 items-center justify-center rounded-md text-[#8c8a96] opacity-0 transition-opacity hover:bg-white/[0.07] hover:text-white group-hover:opacity-100 focus:opacity-100"
                >
                  <DotsVerticalIcon width={15} height={15} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
