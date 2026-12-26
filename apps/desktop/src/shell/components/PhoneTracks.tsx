import { DotsVerticalIcon, PhoneIcon, QueueIcon } from "@viola/ui";
import { TrackArt } from "../../../../mobile/src/components/TrackArt";
import { useTrackMenu } from "../../../../mobile/src/components/TrackMenu";
import { formatTime, usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import type { PeerTrack } from "../../../../mobile/src/player/remote/logic";
import { addToPeerQueue, useRemote } from "../../../../mobile/src/player/remote/store";
import { peerAsTrack } from "../../../../mobile/src/player/remote/usePeerPlayback";

type Props = {
  tracks: PeerTrack[];
  /** Bu bilgisayardaki kapak adresi; şarkı burada yoksa undefined. */
  artOf: (key: string) => string | undefined;
};

/** Telefonun kütüphanesindeki şarkılar: tıklayınca telefonda çalar; bu bilgisayarda olmaları gerekmez. */
export function PhoneTracks({ tracks, artOf }: Props) {
  const { playOnPeer } = usePlayer();
  const { peer } = useRemote();
  const menu = useTrackMenu();
  const play = (index: number) => void playOnPeer(tracks, index);

  return (
    <ul className="flex flex-col gap-0.5">
      {tracks.map((track, index) => {
        const active = peer?.trackKey === track.key;
        return (
          <li
            key={track.key}
            onContextMenu={(e) => {
              e.preventDefault();
              menu.open(peerAsTrack(track));
            }}
            className={`group flex items-center gap-3 rounded-lg px-2.5 py-1.5 transition-colors ${active ? "bg-white/[0.055]" : "hover:bg-white/[0.035]"}`}
          >
            <button type="button" onClick={() => play(index)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <TrackArt uri={artOf(track.key) ?? ""} className="h-9 w-9 rounded-md" />
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[13.5px] font-medium ${active ? "text-[#e082f0]" : "text-viola-text"}`}>{track.title}</span>
                <span className="block truncate text-[12px] text-[#8c8a96]">{track.artist}</span>
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
              <button
                type="button"
                onClick={() => play(index)}
                className="viola-press flex h-7 items-center gap-1.5 rounded-full bg-viola-primary px-3 text-[11.5px] font-medium text-white"
              >
                <PhoneIcon width={13} height={13} /> Telefonda çal
              </button>
              <button
                type="button"
                onClick={() => void addToPeerQueue(track, false)}
                className="viola-press flex h-7 items-center gap-1.5 rounded-full bg-white/[0.08] px-3 text-[11.5px] font-medium text-viola-text hover:bg-white/[0.14]"
              >
                <QueueIcon width={13} height={13} /> Telefonda sıraya ekle
              </button>
            </div>

            <span className="viola-tabular w-10 shrink-0 text-right text-[12px] text-[#72717b]">{formatTime(track.durationMs)}</span>
            <button
              type="button"
              aria-label={`${track.title} için menü`}
              onClick={() => menu.open(peerAsTrack(track))}
              className="viola-press flex h-7 w-7 items-center justify-center rounded-md text-[#8c8a96] opacity-0 transition-opacity hover:bg-white/[0.07] hover:text-white focus:opacity-100 group-hover:opacity-100"
            >
              <DotsVerticalIcon width={15} height={15} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
